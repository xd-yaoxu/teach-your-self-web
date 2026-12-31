import json
from contextlib import closing
from copy import deepcopy
from datetime import date, timedelta

import pymupdf
import pytest
from fastapi.testclient import TestClient

from backend.app.database import get_connection, insert
from backend.app.main import app
from backend.app.services import settings_service
from backend.app.services.seed_demo import is_demo_dismissed


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(settings_service, "REPO_ROOT", tmp_path)
    for name in settings_service._ENV_KEYS:
        monkeypatch.delenv(name, raising=False)
    with TestClient(app) as session:
        assert session.post("/api/system/clear-demo").status_code == 200
        yield session


def post(client, path, expected_status=200, **body):
    response = client.post("/api/" + path, json=body)
    assert response.status_code == expected_status, response.text
    return response.json()


def course(client, title="微积分"):
    return post(client, "courses", title=title, subject="数学", level="本科专业课",
                mode="self_study", foundation="basic")["id"]


def chapter(client, cid):
    return post(client, f"courses/{cid}/chapters", title="连续性", order_index=1)["id"]


def error(client, cid):
    return post(client, "errors", course_id=cid, chapter_name="连续性", error_type="介值定理",
                question_md="如何证明函数有零点？", wrong_step="直接求导",
                root_cause="忽略连续性", correct_approach=r"先验证闭区间连续，再检查 $f(a)\cdot f(b)<0$。")


def handout(client, cid, chid=None):
    return post(client, "handouts", course_id=cid, chapter_id=chid, day_label="D001",
                title="介值定理讲义", markdown_content="用二分法定位零点")


def card(client, cid):
    return post(client, "flashcards", 201, course_id=cid, front_md="需要什么条件？",
                back_md="闭区间连续", tags=["介值定理", "100%_ok"])


def study_log(client, cid):
    return post(client, "study-logs", course_id=cid, title="学习笔记",
                summary="今日总结", weak_points=["介值定理的应用"])


def test_flashcards_crud_review_requeue_and_from_error(client):
    cid = course(client)
    chid = chapter(client, cid)
    e = error(client, cid)
    url = f"flashcards/from-error/{e['id']}"
    result = post(client, url, 201)
    saved = result["flashcard"]
    assert result["already_exists"] is False
    assert saved["front_md"].startswith("[错题 E001 · 介值定理]") and e["question_md"] in saved["front_md"]
    assert e["correct_approach"] in saved["back_md"] and saved["hint_md"] == e["wrong_step"]
    assert saved["tags"] == ["连续性", "介值定理"] and saved["is_due"]
    assert saved["cloze_keywords"] and "cdot" not in saved["cloze_keywords"]
    assert post(client, url) == {"flashcard": saved, "already_exists": True}
    assert client.get("/api/flashcards/stats").json()["due_today"] == 1
    path = "flashcards/" + saved["id"]
    review = path + "/review"
    today = date.today()
    first = post(client, review, rating="forgot")
    assert first["lapse_count"] == 1 and first["requeue_after"] == 3
    assert first["next_review_date"] == today.isoformat() and first["is_due"]
    second = post(client, review, rating="vague")
    assert second["requeue_after"] == 5 and second["ease_level"] == 1
    assert second["next_review_date"] == (today + timedelta(days=1)).isoformat()
    for i, days in enumerate((3, 7, 15, 30), 1):
        known = post(client, review, rating="known")
        assert known["streak"] == i and known["review_count"] == i + 2
        assert known["requeue_after"] is None and known["lapse_count"] == 1
        assert known["next_review_date"] == (today + timedelta(days=days)).isoformat()
        assert known["status"] == ("mastered" if i == 4 else "active")
    stats = client.get("/api/flashcards/stats", params={"course_id": cid}).json()
    assert stats["reviewed_today"] == stats["mastered"] == 1 and stats["due_today"] == 0
    assert stats["by_course"][0]["course_title"] == "微积分"
    active = client.patch("/api/" + path, json={"status": "active", "chapter_id": chid,
                                               "tags": [" 提示 ", "", "提示"], "cloze_keywords": None}).json()
    assert active["is_due"] and active["chapter_title"] == "连续性"
    assert active["tags"] == ["提示"] and active["cloze_keywords"] == []
    overview = client.get(f"/api/courses/{cid}/study-overview").json()["stats"]
    assert overview["total_flashcards"] == overview["due_flashcards_today"] == 1
    activity = client.get("/api/study-logs/today-activity", params={"course_id": cid}).json()
    assert activity["activity"]["counts"]["flashcards_reviewed"] == 1
    assert "复习 1 张闪卡" in activity["draft"]["summary"]

    data = dict(course_id=cid, front_md="Q", back_md="A", chapter_id=chid)
    foreign = course(client, "物理")
    post(client, "flashcards/batch", 422, cards=[data, {**data, "course_id": foreign}])
    assert len(client.get("/api/flashcards").json()) == 1
    batch = post(client, "flashcards/batch", 201, cards=[data, {**data, "tags": ["TEST"]}])
    assert batch["count"] == 2 and batch["flashcards"][1]["tags"] == ["TEST"]
    assert client.get("/api/flashcards?q=test&due_only=true").json() == batch["flashcards"][1:]
    assert post(client, url, 201, allow_duplicate=True)["flashcard"]["id"] != saved["id"]
    assert client.delete("/api/" + path).json()["deleted"]
    assert client.get("/api/" + path).status_code == 404


def test_flashcards_ai_generate_handout_and_manual_relay(client):
    cid = course(client)
    chid = chapter(client, cid)
    lesson = handout(client, cid, chid)
    study_log(client, cid)
    args = dict(course_id=cid, source_kind="handout", handout_id=lesson["id"], provider="manual_relay")
    path = "ai/flashcards/generate"
    relay = post(client, path, **args)
    assert relay["manual_relay"] and lesson["markdown_content"] in relay["prompt_bundle"]
    assert "cloze_keywords" in relay["prompt_bundle"] and "今日总结" in relay["prompt_bundle"]
    post(client, path, 422, **args, relay_response='{"flashcards":[{"front_md":"Q"}]}')
    assert client.get("/api/flashcards").json() == []
    item = dict(front_md="零点如何定位？", back_md="使用二分法缩小区间", cloze_keywords=["二分法", "区间"],
                tags=["数值方法"], course_id="ignored", status="mastered")
    result = post(client, path, **args, relay_response=json.dumps({"flashcards": [item, item]}))
    assert result["count"] == 2 and not result["manual_relay"]
    for saved in result["flashcards"]:
        assert saved["source_kind"] == "handout" and saved["source_id"] == lesson["id"]
        assert saved["chapter_id"] == chid and saved["course_id"] == cid and saved["is_due"]
        assert saved["cloze_keywords"] == item["cloze_keywords"]
        assert client.get("/api/flashcards/" + saved["id"]).json() == saved


def test_flashcard_sources_and_validation(client):
    cid = course(client)
    path = "ai/flashcards/generate"
    args = dict(course_id=cid, provider="manual_relay")
    answer = json.dumps({"flashcards": [{"front_md": "Q", "back_md": "A"}]})
    for kind in ("topic", "errors", "handout", "textbook"):
        post(client, path, 422, **args, source_kind=kind)
    other = course(client)
    post(client, path, 422, **args, source_kind="errors", error_ids=[error(client, other)["id"]])
    post(client, path, 422, **args, source_kind="handout", handout_id=handout(client, other)["id"])
    e = error(client, cid)
    assert e["question_md"] in post(client, path, **args, source_kind="errors")["prompt_bundle"]
    for kind, source, options in (("topic", "ai", {"topic": "中值定理"}),
                                  ("errors", "error", {"error_ids": [e["id"]]})):
        result = post(client, path, **args, source_kind=kind, **options, relay_response=answer)
        saved = result["flashcards"][0]
        assert saved["source_kind"] == source
        assert saved["source_id"] == (e["id"] if source == "error" else None)
    for scanned in (False, True):
        with pymupdf.open() as doc:
            page = doc.new_page()
            if not scanned:
                page.insert_text((40, 60), "Intermediate value theorem and continuity on closed intervals. " * 2)
            pdf = doc.tobytes()
        book = client.post(f"/api/courses/{cid}/textbooks", files={"file": ("notes.pdf", pdf)}).json()
        source_args = dict(**args, source_kind="textbook", textbook_id=book["id"])
        post(client, path, 422, **source_args, start_page=2, end_page=1)
        if scanned:
            post(client, path, 422, **source_args)
            source_args.update(start_page=1, end_page=1)
        prompt = post(client, path, **source_args)["prompt_bundle"]
        assert ("共 1 张" if scanned else "Intermediate value theorem") in prompt
        saved = post(client, path, **source_args, relay_response=answer)["flashcards"][0]
        assert saved["source_id"] == book["id"] and saved["source_kind"] == "textbook"


def test_global_search_across_entities_and_textbook_toc(client):
    cid = course(client, "介值定理专题")
    lesson = handout(client, cid)
    error(client, cid)
    card(client, cid)
    study_log(client, cid)
    post(client, "tutor/socratic/start", course_id=cid, provider="manual_relay", question_md="怎么证明？",
         relay_response=json.dumps({"reply_md": "试用介值定理。"}))
    post(client, "tutor/exam-review", course_id=cid, provider="manual_relay", exam_text="第 1 题",
         relay_response=json.dumps({"candidate_errors": [], "highlights": ["介值定理运用正确"]}))
    with closing(get_connection()) as conn, conn:
        insert(conn, "textbooks", course_id=cid, title="数学教材", original_filename="Book.pdf",
               stored_filename="book.pdf", file_size=50, page_count=55,
               toc_json=[{"title": "第二节 介值定理", "page": 23}])
    recent = client.get("/api/search?q=").json()
    assert recent["recent"] and len(recent["items"]) == 6
    times = [r["updated_at"] for r in recent["items"]]
    assert times == sorted(times, reverse=True)
    result = client.get("/api/search", params={"q": " 介值定理 "}).json()
    assert not result["recent"] and result["total"] == 8 and set(result["counts"].values()) == {1}
    assert {item["type"] for item in result["items"][:2]} == {"course", "handout"}
    items = {item["type"]: item for item in result["items"]}
    assert items["handout"]["route"] == f"#/handouts/{lesson['id']}"
    assert items["textbook"]["snippet"] == "目录命中：第二节 介值定理 (P23)"
    assert items["textbook"]["route"] == f"#/courses/{cid}"
    assert client.get("/api/search", params={"q": "%_OK"}).json()["total"] == 1
    assert client.get("/api/search?q=book.PDF").json()["items"][0]["type"] == "textbook"
    other = course(client, "介值定理")
    filtered = client.get("/api/search", params={"q": "介值定理", "types": "course,handout",
                                                  "course_id": other}).json()
    assert filtered["total"] == 1 and filtered["items"][0]["id"] == other
    assert client.get("/api/search", params={"course_id": cid, "types": "textbook"}).json()["items"] == []


def test_dashboard_next_action_priority_and_due_flashcards(client):
    def check(*kinds):
        data = client.get("/api/dashboard").json()
        queue = data["action_queue"]
        assert [a["kind"] for a in queue] == list(kinds)
        assert data["next_action"] == (queue[0] if queue else None)
        for a in queue:
            assert set(a) == {"kind", "urgency", "badge", "title", "reason", "cta_label", "route",
                              "course_id", "course_title", "estimated_minutes"}
        return data

    check()
    cid = course(client)
    check("plan_course")
    saved = card(client, cid)
    data = check("due_flashcard")
    assert data["due_flashcards_count"] == 1
    assert data["due_flashcards_by_course"] == [{"course_id": cid, "course_title": "微积分", "count": 1}]
    assert data["next_action"]["route"] == "#/flashcards?mode=due"
    post(client, f"flashcards/{saved['id']}/review", rating="known")
    check("write_study_log")
    activity = client.get("/api/study-logs/today-activity").json()["activity"]
    assert activity["estimated_minutes"] == 2
    saved = card(client, cid)
    e = error(client, cid)
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    with closing(get_connection()) as conn, conn:
        conn.execute("UPDATE error_items SET next_review_date=?", (yesterday,))
    tasks = f"courses/{cid}/tasks"
    pending = post(client, tasks, day_label="D001", topic="求导", scheduled_date=yesterday)
    running = post(client, tasks, day_label="D002", topic="积分", scheduled_date=date.today().isoformat(),
                   status="in_progress")
    data = check("task_in_progress", "due_error", "due_flashcard")
    assert "逾期 1 天" in data["action_queue"][1]["reason"]
    assert client.patch(f"/api/tasks/{running['id']}", json={"status": "completed"}).is_success
    check("due_error", "due_flashcard", "task_due")
    post(client, f"errors/{e['id']}/review", result="independent_correct")
    check("due_flashcard", "task_due", "write_study_log")
    post(client, f"flashcards/{saved['id']}/review", rating="vague")
    assert check("task_due", "write_study_log")["next_action"]["urgency"] == "high"
    assert client.delete(f"/api/tasks/{pending['id']}").is_success
    check("write_study_log")
    handout(client, cid)
    post(client, "tutor/socratic/start", course_id=cid, provider="manual_relay", question_md="怎么证明？",
         relay_response=json.dumps({"reply_md": "先看条件。"}))
    check("handout_pending", "socratic_open", "write_study_log")
    study_log(client, cid)
    check("handout_pending", "socratic_open")


def test_backup_export_sanitizes_keys_preview_merge_and_replace(client):
    secret = "sk-super-secret-9999"
    assert client.patch("/api/settings/endpoints/gemini", json={"api_key": secret}).is_success
    cid = course(client)
    chid = chapter(client, cid)
    h = handout(client, cid, chid)
    post(client, f"courses/{cid}/tasks", day_label="D1", scheduled_date=date.today().isoformat(),
         topic="证明", chapter_id=chid, handout_id=h["id"])
    error(client, cid)
    saved = card(client, cid)
    post(client, f"flashcards/{saved['id']}/review", rating="known")
    study_log(client, cid)
    with closing(get_connection()) as conn, conn:
        insert(conn, "textbooks", course_id=cid, title="微积分", original_filename="math.pdf",
               stored_filename="math.pdf", page_count=4, file_size=123, toc_json=[])
        insert(conn, "handout_qa", course_id=cid, handout_id=h["id"], messages_json=[])
        insert(conn, "careless_logs", course_id=cid, habit_label="漏负号")
        insert(conn, "tutor_sessions", course_id=cid, title="验证", kind="socratic",
               question_md="如何验证", messages_json=[])
        conn.execute("INSERT INTO app_settings(key,value_json) VALUES (?,?)",
                     ("legacy", json.dumps({"nested": [{"GEMINI_API_KEY": secret, "token": secret}]})))

    url = "/api/system/backup/export"
    response = client.get(url + "?download=true")
    assert response.headers["content-disposition"].startswith('attachment; filename="teach-your-self-backup-')
    assert secret not in response.text and "has_api_key" not in response.text
    backup = response.json()
    assert backup["sanitized"] and backup["schema_version"] == 1
    assert backup["format"] == "teach-your-self-backup"
    assert all(n == 1 for key, n in backup["counts"].items() if key != "app_settings")
    assert client.get(url + "?include_settings=false").json()["tables"]["app_settings"] == []
    providers = next(r for r in backup["tables"]["app_settings"] if r["key"] == "ai_providers")
    assert all(ep["api_key"] == "" for ep in json.loads(providers["value_json"])["api_endpoints"])
    for payload in (backup, {"backup": backup}):
        preview = post(client, "system/backup/preview", **payload)
        assert preview["valid"] and preview["counts"] == backup["counts"] == preview["current_counts"]
        assert "PDF" in preview["warnings"][0]
    merged = post(client, "system/backup/import", backup=backup)
    assert merged["total_imported"] == 0 and merged["skipped"] == backup["counts"]
    assert merged["total_skipped"] == sum(backup["counts"].values())
    with closing(get_connection()) as conn:
        assert settings_service.get_settings(conn)["api_endpoints"][0]["api_key"] == secret

    assert client.delete(f"/api/flashcards/{saved['id']}").is_success
    assert client.patch(f"/api/courses/{cid}", json={"title": "已修改"}).is_success
    course(client, "多余课程")
    restored = post(client, "system/backup/import", backup=backup, mode="replace", preserve_api_settings=True)
    assert restored["imported"]["flashcards"] == 1 and restored["skipped"]["app_settings"] == 1
    actual = client.get(url).json()["tables"]
    for table, data in backup["tables"].items():
        if table != "app_settings":
            assert actual[table] == data
    with closing(get_connection()) as conn:
        assert is_demo_dismissed(conn)
        assert settings_service.get_settings(conn)["api_endpoints"][0]["api_key"] == secret

    for change in ({"course_id": "missing"}, {"status": "invalid"}):
        broken = deepcopy(backup)
        broken["tables"]["courses"][0]["title"] = "不应覆盖"
        broken["tables"]["flashcards"][0].update(change)
        post(client, "system/backup/import", 422, mode="replace", backup=broken, preserve_api_settings=False)
        assert client.get(url).json()["tables"] == actual
        with closing(get_connection()) as conn:
            assert settings_service.get_settings(conn)["api_endpoints"][0]["api_key"] == secret

    config = json.loads(providers["value_json"])
    config["api_endpoints"][0].update(api_key="incoming-secret", has_api_key=True)
    providers["value_json"] = json.dumps(config)
    post(client, "system/backup/import", mode="replace", backup=backup, preserve_api_settings=False)
    with closing(get_connection()) as conn:
        endpoint = settings_service.get_settings(conn)["api_endpoints"][0]
        assert endpoint["api_key"] == "" and "has_api_key" not in endpoint


def test_backup_validation_and_unique_conflict(client):
    cid = course(client)
    error(client, cid)
    original = client.get("/api/system/backup/export").json()
    for change in ({"schema_version": True}, {"format": "unknown"}, {"tables": []},
                   {"tables": {"unknown": []}}, {"tables": {"courses": {}}},
                   {"tables": {"app_settings": [{"key": "ai_providers",
                                                 "value_json": '{"api_endpoints":[{"id":[]}]}'}]}},
                   {"tables": {"textbooks": [{"id": "b", "course_id": cid, "title": "book",
                                              "original_filename": "a.pdf", "stored_filename": "../a.pdf",
                                              "file_size": 1, "page_count": 1}]}},
                   {"tables": {"courses": ["bad"]}}, {"tables": {"courses": [{}] * 20001}}):
        bad = {**original, **change}
        post(client, "system/backup/preview", 422, backup=bad)
        post(client, "system/backup/import", 422, backup=bad, mode="replace")
    conflict = deepcopy(original)
    conflict["tables"]["error_items"][0].update(id="new-id", extra_unknown="ignore")
    report = post(client, "system/backup/import", backup=conflict)
    assert report["skipped"]["error_items"] == 1 and report["total_imported"] == 0
    assert client.get("/api/system/backup/export").json()["tables"] == original["tables"]
