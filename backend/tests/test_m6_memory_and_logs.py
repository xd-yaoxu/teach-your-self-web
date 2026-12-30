import json
from datetime import date

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.providers.base import extract_json_block
from backend.app.services import settings_service
from backend.app.services.seed_demo import CS, MATH


@pytest.fixture(autouse=True)
def isolated_env(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TYS_SEED_DEMO", "1")
    monkeypatch.setattr(settings_service, "REPO_ROOT", tmp_path)
    for name in settings_service._ENV_KEYS:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def client():
    with TestClient(app) as session:
        yield session


def test_study_logs_crud_today_activity_and_ai_summarize(client):
    today = date.today().isoformat()

    # 1. Create a Socratic session initially unlinked, then bind it to MATH via PATCH
    relay_reply = json.dumps({
        "reply_md": "先观察区间端点值，想一想能否构造 $g(x)=e^x f(x)$。",
        "interactive_html": None,
        "suggest_error_book": False,
    })
    started = client.post(
        "/api/tutor/socratic/start",
        json={
            "provider": "manual_relay",
            "title": "乘积型辅助函数构造卡点",
            "question_md": "证明存在 $\\xi \\in (0,1)$ 使得 $f'(\\xi)+f(\\xi)=0$。",
            "student_draft": "我直接用了拉格朗日中值定理但消不掉 $f(\\xi)$。",
            "relay_response": relay_reply,
        },
    )
    assert started.status_code == 200, started.text
    session = started.json()["session"]
    assert session["course_id"] is None

    patched = client.patch(f"/api/tutor/sessions/{session['id']}", json={"course_id": MATH})
    assert patched.status_code == 200, patched.text
    assert patched.json()["course_id"] == MATH

    # 2. Check today-activity captures the newly bound Socratic session and builds a zero-AI draft
    act = client.get("/api/study-logs/today-activity", params={"log_date": today, "course_id": MATH})
    assert act.status_code == 200, act.text
    body = act.json()
    assert body["activity"]["counts"]["socratic"] >= 1
    assert any(s["title"] == "乘积型辅助函数构造卡点" for s in body["activity"]["socratic_sessions"])
    assert any("乘积型辅助函数构造卡点" in w for w in body["draft"]["weak_points"])

    # 3. Manual study log create -> edit -> list -> delete
    created = client.post(
        "/api/study-logs",
        json={
            "log_date": today,
            "course_id": MATH,
            "title": "中值定理手写总结",
            "study_minutes": 55,
            "mood_tag": "正常",
            "summary": "掌握了罗尔定理前提检查，但乘积型辅助函数构造还容易卡壳。",
            "mastered_points": ["罗尔定理三条件验证"],
            "weak_points": ["含指数因子辅助函数构造"],
            "next_focus": "下一篇讲义重点讲微分方程法构造辅助函数，不要一次讲整章。",
            "student_note": "晚上思路有点慢",
        },
    )
    assert created.status_code == 200, created.text
    log = created.json()
    assert log["course_id"] == MATH and log["study_minutes"] == 55

    edited = client.patch(f"/api/study-logs/{log['id']}", json={"mood_tag": "高效", "study_minutes": 70})
    assert edited.status_code == 200
    assert edited.json()["mood_tag"] == "高效" and edited.json()["study_minutes"] == 70

    # 4. AI summarize study log via manual_relay two-step flow
    step1 = client.post(
        "/api/ai/study-logs/summarize",
        json={"provider": "manual_relay", "log_date": today, "course_id": MATH, "student_note": "辅助函数构造卡壳"},
    )
    assert step1.status_code == 200
    assert step1.json()["manual_relay"] is True
    assert "乘积型辅助函数构造卡点" in step1.json()["prompt_bundle"]

    ai_json = json.dumps({
        "title": f"{today} 高数中值定理复盘",
        "summary": "完成导学拆解并定位了辅助函数构造卡点。",
        "mastered_points": ["罗尔定理端点核对"],
        "weak_points": ["乘积型辅助函数构造不熟"],
        "next_focus": "下篇单节讲义聚焦微分方程法构造辅助函数，配 2 道母题。",
        "study_minutes": 65,
        "mood_tag": "正常",
    })
    step2 = client.post(
        "/api/ai/study-logs/summarize",
        json={
            "provider": "manual_relay",
            "log_date": today,
            "course_id": MATH,
            "student_note": "辅助函数构造卡壳",
            "relay_response": ai_json,
        },
    )
    assert step2.status_code == 200, step2.text
    ai_log = step2.json()["study_log"]
    assert ai_log["title"] == f"{today} 高数中值定理复盘"
    assert ai_log["next_focus"].startswith("下篇单节讲义聚焦")

    # 5. Course detail exposes memory_summary, recent_socratic, recent_study_logs
    course_detail = client.get(f"/api/courses/{MATH}").json()
    assert course_detail["memory_summary"]["study_log_count"] >= 2
    assert course_detail["memory_summary"]["socratic_count"] >= 1
    assert any(s["id"] == session["id"] for s in course_detail["recent_socratic"])
    assert any(l["id"] == ai_log["id"] for l in course_detail["recent_study_logs"])

    # 6. Delete works cleanly
    assert client.delete(f"/api/study-logs/{log['id']}").status_code == 200
    remaining = client.get("/api/study-logs", params={"course_id": MATH}).json()
    assert all(item["id"] != log["id"] for item in remaining)


def test_ai_handout_plan_and_socratic_inject_learning_memory_and_single_handout_rule(client):
    today = date.today().isoformat()
    # Seed a course-linked Socratic session and a daily study log
    client.post(
        "/api/tutor/socratic/start",
        json={
            "provider": "manual_relay",
            "course_id": MATH,
            "title": "柯西中值定理比值构造卡点",
            "question_md": "设 $f,g$ 连续可导，证明存在 $\\xi$ 满足比值恒等式。",
            "student_draft": "不知道怎么把分母凑成 $g'(\\xi)$。",
            "relay_response": json.dumps({"reply_md": "观察左右两边的分母结构。", "interactive_html": None, "suggest_error_book": False}),
        },
    )
    client.post(
        "/api/study-logs",
        json={
            "log_date": today,
            "course_id": MATH,
            "title": "今日中值定理学习记录",
            "study_minutes": 60,
            "summary": "罗尔定理已经掌握，柯西比值型证明仍不熟练。",
            "mastered_points": ["罗尔定理"],
            "weak_points": ["柯西比值型构造"],
            "next_focus": "下一篇讲义直接切入柯西中值定理的比值构造技巧。",
        },
    )

    # 1. Handout generation with include_learning_memory=True injects logs + socratic + single-handout rule
    handout_relay = client.post(
        f"/api/ai/courses/{MATH}/generate-handout",
        json={"provider": "manual_relay", "topic": "柯西中值定理与比值极限"},
    )
    assert handout_relay.status_code == 200, handout_relay.text
    bundle = handout_relay.json()["prompt_bundle"]
    assert "【单篇聚焦要求】每次严格只输出 1 篇聚焦单一课次/小节的完整讲义" in bundle
    materials = extract_json_block(bundle.split("学习材料：", 1)[1])
    mem = materials["learning_memory"]
    assert mem is not None
    assert any("今日中值定理学习记录" in item["title"] for item in mem["recent_study_logs"])
    assert any("柯西中值定理比值构造卡点" in item["title"] for item in mem["recent_socratic_questions"])
    assert "error_profile" in mem

    # 2. Handout generation with include_learning_memory=False omits learning_memory
    handout_off = client.post(
        f"/api/ai/courses/{MATH}/generate-handout",
        json={"provider": "manual_relay", "topic": "泰勒公式", "include_learning_memory": False},
    ).json()
    materials_off = extract_json_block(handout_off["prompt_bundle"].split("学习材料：", 1)[1])
    assert materials_off["learning_memory"] is None

    # 3. Plan generation also receives learning_memory
    plan_relay = client.post(
        f"/api/ai/courses/{MATH}/generate-plan",
        json={"provider": "manual_relay"},
    ).json()
    plan_materials = extract_json_block(plan_relay["prompt_bundle"].split("学习材料：", 1)[1])
    assert any("柯西比值型构造" in str(item["weak_points"]) for item in plan_materials["learning_memory"]["recent_study_logs"])

    # 4. Subsequent Socratic question in the same course also receives learning_memory (but CS course doesn't get MATH's private logs)
    socratic_relay = client.post(
        "/api/tutor/socratic/start",
        json={"provider": "manual_relay", "course_id": MATH, "question_md": "再问一道柯西中值定理题"},
    ).json()
    soc_materials = extract_json_block(socratic_relay["prompt_bundle"].split("学习材料：", 1)[1])
    assert any("柯西中值定理比值构造卡点" in item["title"] for item in soc_materials["learning_memory"]["recent_socratic_questions"])

    cs_relay = client.post(
        f"/api/ai/courses/{CS}/generate-handout",
        json={"provider": "manual_relay", "topic": "动态规划状态转移"},
    ).json()
    cs_materials = extract_json_block(cs_relay["prompt_bundle"].split("学习材料：", 1)[1])
    cs_logs = (cs_materials.get("learning_memory") or {}).get("recent_study_logs", [])
    assert all("今日中值定理学习记录" not in item["title"] for item in cs_logs)


def test_course_and_all_courses_live_study_overview(client):
    today = date.today().isoformat()

    # Initial live overview before new logs
    before = client.get(f"/api/courses/{MATH}/study-overview").json()
    assert before["course_id"] == MATH
    assert len(before["recent_14d_timeline"]) == 14
    initial_minutes = before["stats"]["total_study_minutes"]
    initial_socratic = before["stats"]["socratic_count"]

    # Add two study logs (with a repeated weak point) + one Socratic session
    client.post(
        "/api/study-logs",
        json={
            "log_date": today,
            "course_id": MATH,
            "title": "上午导数复盘",
            "study_minutes": 45,
            "mood_tag": "高效",
            "summary": "梳理了求导法则。",
            "mastered_points": ["隐函数求导"],
            "weak_points": ["辅助函数构造", "边界条件漏写"],
            "next_focus": "先练 2 道构造题。",
        },
    )
    client.post(
        "/api/study-logs",
        json={
            "log_date": today,
            "course_id": MATH,
            "title": "晚间中值定理复盘",
            "study_minutes": 35,
            "mood_tag": "正常",
            "summary": "巩固了罗尔定理。",
            "mastered_points": ["罗尔定理三条件"],
            "weak_points": ["辅助函数构造"],
            "next_focus": "下篇单节讲义聚焦微分方程法构造辅助函数。",
        },
    )
    client.post(
        "/api/tutor/socratic/start",
        json={
            "provider": "manual_relay",
            "course_id": MATH,
            "title": "拉格朗日证明题",
            "question_md": "证明存在中值点",
            "relay_response": json.dumps({"reply_md": "先找端点值。", "interactive_html": None, "suggest_error_book": False}),
        },
    )

    # Immediately reflected in single-course live overview
    after = client.get(f"/api/courses/{MATH}/study-overview").json()
    assert after["stats"]["total_study_minutes"] == initial_minutes + 80
    assert after["stats"]["total_study_logs"] >= 2
    assert after["stats"]["current_streak_days"] >= 1
    assert after["stats"]["socratic_count"] == initial_socratic + 1
    assert after["recent_14d_timeline"][-1]["date"] == today
    assert after["recent_14d_timeline"][-1]["minutes"] == 80
    weak_list = after["knowledge_snapshot"]["persistent_weak_points"]
    assert weak_list[0]["point"] == "辅助函数构造" and weak_list[0]["mentions"] == 2
    assert "隐函数求导" in after["knowledge_snapshot"]["mastered_points"]
    assert after["knowledge_snapshot"]["latest_next_focus"]["text"].startswith("下篇单节讲义聚焦")
    assert any(m["kind"] == "socratic" and m["title"] == "拉格朗日证明题" for m in after["recent_milestones"])

    # Also reflected in all-courses overview
    all_ov = client.get("/api/study-logs/overview").json()
    assert all_ov["totals"]["total_study_minutes"] >= 80
    assert any(c["course_id"] == MATH and c["stats"]["total_study_minutes"] == initial_minutes + 80 for c in all_ov["courses"])

    # Unknown course returns 404
    assert client.get("/api/courses/nonexistent-course/study-overview").status_code == 404


def test_handout_realtime_qa_persistence_memory_and_clear(client):
    today = date.today().isoformat()
    lesson = client.get("/api/handouts", params={"course_id": MATH}).json()[0]
    hid = lesson["id"]

    # Initially empty QA history
    initial = client.get(f"/api/handouts/{hid}/qa")
    assert initial.status_code == 200 and initial.json()["messages"] == []

    # Step 1: manual relay bundles handout body (excluding folded answers) + selected quote
    step1 = client.post(
        f"/api/ai/handouts/{hid}/ask",
        json={
            "provider": "manual_relay",
            "quote": "$F(x)=f(x)-f(a)-k(x-a)$",
            "question": "为什么这里要把割线减掉才能用罗尔定理？",
        },
    )
    assert step1.status_code == 200, step1.text
    bundle = step1.json()["prompt_bundle"]
    assert step1.json()["manual_relay"] is True
    assert "为什么这里要把割线减掉才能用罗尔定理" in bundle
    materials = extract_json_block(bundle.split("学习材料：", 1)[1])
    assert materials["selected_quote"] == "$F(x)=f(x)-f(a)-k(x-a)$"
    assert "综合练习解析" not in materials["handout_excerpt"]

    # Step 2: submit answer and persist multi-turn conversation
    step2 = client.post(
        f"/api/ai/handouts/{hid}/ask",
        json={
            "provider": "manual_relay",
            "quote": "$F(x)=f(x)-f(a)-k(x-a)$",
            "question": "为什么这里要把割线减掉才能用罗尔定理？",
            "relay_response": json.dumps({
                "reply_md": "因为罗尔定理要求两端点高度相等。减去割线就是把倾斜的端点拉平到 0。",
                "interactive_html": None,
            }),
        },
    )
    assert step2.status_code == 200, step2.text
    qa = step2.json()["qa"]
    assert len(qa["messages"]) == 2
    assert qa["messages"][0]["quote"] == "$F(x)=f(x)-f(a)-k(x-a)$"

    # Follow-up question keeps history and shows up in today's activity & subsequent handout memory
    step3 = client.post(
        f"/api/ai/handouts/{hid}/ask",
        json={
            "provider": "manual_relay",
            "question": "那如果区间开端点不可导呢？",
            "relay_response": "开区间内任意一点不可导都可能破坏罗尔定理，比如 $|x|$ 在 $[-1,1]$。",
        },
    )
    assert step3.status_code == 200, step3.text
    assert len(step3.json()["qa"]["messages"]) == 4

    act = client.get("/api/study-logs/today-activity", params={"log_date": today, "course_id": MATH}).json()
    assert act["activity"]["counts"]["handout_qa"] == 2
    assert any("为什么这里要把割线减掉" in q["question"] for q in act["activity"]["handout_questions"])

    next_handout = client.post(
        f"/api/ai/courses/{MATH}/generate-handout",
        json={"provider": "manual_relay", "topic": "柯西中值定理"},
    ).json()
    next_materials = extract_json_block(next_handout["prompt_bundle"].split("学习材料：", 1)[1])
    assert any("为什么这里要把割线减掉" in item["question"] for item in next_materials["learning_memory"]["recent_handout_questions"])

    # Clear QA history
    assert client.delete(f"/api/handouts/{hid}/qa").status_code == 200
    assert client.get(f"/api/handouts/{hid}/qa").json()["messages"] == []
