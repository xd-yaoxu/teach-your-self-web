import json
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import config
from backend.app.database import get_connection, init_db
from backend.app.main import app
from backend.app.services import pdf_engine
from backend.app.services.ebbinghaus import apply_review, compute_dashboard_summary, create_schedule
from backend.app.services.seed_demo import CS, MATH, seed_demo_data
from backend.scripts import render_handout_tex as renderer


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TYS_SEED_DEMO", "1")


@pytest.fixture
def client():
    with TestClient(app) as session:
        yield session


def check_pdf(response):
    assert response.status_code == 200, response.text[:3500]
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF-")
    assert response.content.rstrip().endswith(b"%%EOF")


@pytest.mark.parametrize("course_id", [MATH, CS])
def test_dual_pdf_real(client, course_id):
    health = client.get("/api/health").json()
    assert health["latex_compiler"] in ("xelatex", "lualatex")
    lesson, = client.get("/api/handouts", params={"course_id": course_id}).json()
    url = "/api/handouts/" + lesson["id"]
    response = client.post(url + "/export-pdf")
    assert response.status_code == 200, response.text
    meta = response.json()
    assert meta["pdf_available"] and meta["compiler"] == health["latex_compiler"]
    stored = client.get(url).json()
    binaries = []
    for layout in ("compact", "loose"):
        pdf = client.get(url + "/pdf/" + layout)
        check_pdf(pdf)
        path = Path(meta[layout + "_pdf_path"])
        assert path == Path(stored[layout + "_pdf_path"])
        assert path.read_bytes() == pdf.content
        assert len(pdf.content) == meta[layout + "_size"] > 1000
        binaries.append(pdf.content)
        source = path.parent / "source"
        assert (source / "handout.md").read_text(encoding="utf-8") == lesson["markdown_content"]
        assert json.loads((source / "mindmap.json").read_text(encoding="utf-8")) == lesson["mindmap"]
        tex = (source / f"{layout}.tex").read_text(encoding="utf-8")
        assert (r"\LooseQuestion{" in tex) == (layout == "loose")
        if course_id == CS:
            assert tex.count(r"\begin{verbatim}") == 3
            assert '# trace: {"best_value": "$%d" % dp[c]}' in tex
    assert binaries[0] != binaries[1]


def test_real_errorbook(client):
    response = client.get(f"/api/courses/{MATH}/errorbook-pdf")
    check_pdf(response)
    source = config.get_exports_dir() / f"errorbook_{MATH}" / "source"
    questions, answers = (source / "errorbook.md").read_text(encoding="utf-8").split("## 巩固练习参考答案")
    assert "艾宾浩斯待复查速查表" in questions
    assert questions.count("[ ] 独立做对") == 15
    assert questions.count("### 巩固练习") == 3
    assert "E003-1" in answers
    for item in client.get("/api/errors").json():
        answer = item["adapted_questions"][0]["answer_md"]
        assert answer in answers and answer not in questions


def test_ebbinghaus_schedule_and_transitions():
    start = date(2026, 12, 1)
    sched = create_schedule(start)
    assert [n["due_date"] for n in sched] == [
        "2026-12-02", "2026-12-04", "2026-12-08", "2026-12-16", "2026-12-31"
    ]

    # still_wrong inserts an extra +2 day node and resets streak
    r1 = apply_review(sched, "still_wrong", 2, date(2026, 12, 2))
    assert r1["independent_correct_streak"] == 0
    assert r1["status"] == "active"
    assert r1["next_review_date"] == "2026-12-04"
    assert len(r1["schedule"]) == 6
    assert r1["schedule"][1]["is_extra"] is True
    assert r1["schedule"][1]["due_date"] == "2026-12-04"

    # hinted_correct keeps active and resets streak
    r2 = apply_review(r1["schedule"], "hinted_correct", 1, date(2026, 12, 4))
    assert r2["independent_correct_streak"] == 0
    assert r2["status"] == "active"

    # 3 consecutive independent_correct archives the error item
    cur = r2["schedule"]
    streak = 0
    for day_offset in (4, 8, 16):
        res = apply_review(cur, "independent_correct", streak, date(2026, 12, day_offset))
        cur = res["schedule"]
        streak = res["independent_correct_streak"]
    assert streak == 3
    assert res["status"] == "archived"


def test_seed_dashboard_alerts_and_crud(client):
    # Idempotent seed
    r_seed = client.post("/api/system/seed-demo", json={"force": False})
    assert r_seed.status_code == 200
    assert r_seed.json()["seeded"] is False

    dash = client.get("/api/dashboard").json()
    assert len(dash["courses_overview"]) == 2
    assert len(dash["due_errors"]) >= 1
    assert any(a["count"] >= 3 for a in dash["high_frequency_alerts"])
    assert any(a["count"] >= 2 for a in dash["careless_habit_alerts"])

    # Course + Chapter + Task + Sprint Override CRUD
    c = client.post("/api/courses", json={
        "title": "概率论与数理统计",
        "subject": "数学",
        "level": "本科专业课",
        "mode": "self_study",
        "foundation": "basic",
        "daily_minutes": 45,
    }).json()
    cid = c["id"]

    ch = client.post(f"/api/courses/{cid}/chapters", json={
        "order_index": 1, "title": "第1章 随机事件与概率", "status": "in_progress"
    }).json()
    assert ch["title"] == "第1章 随机事件与概率"

    task = client.post(f"/api/courses/{cid}/tasks", json={
        "chapter_id": ch["id"],
        "day_label": "D001",
        "scheduled_date": date.today().isoformat(),
        "topic": "条件概率与全概率公式",
        "estimated_minutes": 45,
    }).json()
    assert task["status"] == "pending"

    sp = client.post(f"/api/courses/{cid}/sprint-override", json={
        "active": True,
        "start_date": date.today().isoformat(),
        "end_date": (date.today() + timedelta(days=5)).isoformat(),
        "daily_minutes": 90,
    }).json()
    assert sp["sprint_override"]["active"] is True

    # Careless log >= 2 alert trigger
    cl1 = client.post("/api/careless-logs", json={
        "course_id": cid, "habit_label": "忘记检验事件互斥性", "source_ref": "D001-Q2"
    }).json()
    assert cl1["habit_count"] == 1 and cl1["alert"] is False
    cl2 = client.post("/api/careless-logs", json={
        "course_id": cid, "habit_label": "忘记检验事件互斥性", "source_ref": "D002-Q1"
    }).json()
    assert cl2["habit_count"] == 2 and cl2["alert"] is True

    # Error create + review
    err = client.post("/api/errors", json={
        "course_id": cid,
        "chapter_name": "第1章 随机事件与概率",
        "error_type": "贝叶斯公式逆概率",
        "question_md": "已知两箱次品率不同，求抽到次品来自甲箱的概率。",
        "root_cause": "分母漏加乙箱支路",
        "correct_approach": "先画完备事件组树状图，再套用全概率公式作分母。",
    }).json()
    assert err["code"] == "E001"
    rev = client.post(f"/api/errors/{err['id']}/review", json={"result": "still_wrong"}).json()
    assert rev["review_count"] == 1
    assert len(rev["ebbinghaus_schedule"]) == 6

    # Clear demo removes reserved courses and stays dismissed across subsequent non-forced seed calls
    cleared = client.post("/api/system/clear-demo")
    assert cleared.status_code == 200 and cleared.json()["cleared"] is True
    assert client.delete(f"/api/courses/{cid}").status_code == 200
    assert client.get("/api/courses").json() == []
    assert client.post("/api/system/seed-demo", json={"force": False}).json()["seeded"] is False
    assert client.get("/api/courses").json() == []
    # Explicit force=True can still restore demo data on demand
    assert client.post("/api/system/seed-demo", json={"force": True}).json()["seeded"] is True
    assert len(client.get("/api/courses").json()) == 2


def test_renderer_university_tags_and_code_blocks(tmp_path):
    assert renderer.infer_space_mm("证明", None) == 88
    assert renderer.infer_space_mm("代码", None) == 72
    assert renderer.infer_space_mm("选择", None) == 28

    md = (
        "# 单元测试讲义\n\n"
        "## 综合练习\n\n"
        "### 三、高分突破\n\n"
        "**【证明】1.** 证明某结论成立。\n\n"
        "**【代码】2.** 写出动态规划转移代码：\n\n"
        "```python\n"
        "dp[i] = max(dp[i-1], dp[i-w] + v)  # 100% safe $a_b\n"
        "```\n"
    )
    tex = renderer.render_body(md, kind="handout", layout="loose", has_map=False, base_dir=tmp_path)
    assert r"\LooseQuestion{【证明】1}{" in tex
    assert "}{88}" in tex
    assert r"\begin{verbatim}" in tex
    assert r"\noindent\rule{0pt}{72mm}" in tex


def test_default_startup_has_no_demo_courses(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path / "clean"))
    monkeypatch.delenv("TYS_SEED_DEMO", raising=False)
    with TestClient(app) as clean_client:
        assert clean_client.get("/api/courses").json() == []
        assert clean_client.post("/api/system/seed-demo", json={"force": True}).json()["seeded"] is True
        assert len(clean_client.get("/api/courses").json()) == 2


