import json
import os
from contextlib import closing
from datetime import date, timedelta
from uuid import UUID

import pytest
from fastapi.testclient import TestClient

from backend.app.database import get_connection, init_db, insert
from backend.app.main import app
from backend.app.providers.base import ProviderResponse
from backend.app.routers import ai_workflows, flashcards
from backend.app.services import backup_service, settings_service
from backend.app.services.seed_demo import CS, MATH, is_demo_dismissed
from .test_m5_textbooks import _make_scanned_book, _make_text_book

BACKUP = "/api/system/backup"
GENERATE = "/api/ai/flashcards/generate"
RELAY = {"provider": "manual_relay"}
CARD = {"front_md": "问题", "back_md": "答案"}
LESSON = {"title": "讲义", "markdown_content": "证明步骤"}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TYS_SEED_DEMO", "0")
    monkeypatch.setattr(settings_service, "REPO_ROOT", tmp_path)
    for key in settings_service._ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    with TestClient(app) as session:
        yield session


def ok(response):
    assert response.status_code in (200, 201), response.text[:500]
    return response.json()


@pytest.fixture
def cid(client):
    return ok(client.post("/api/courses", json={
        "title": "微积分", "subject": "数学", "level": "本科专业课",
        "mode": "self_study", "foundation": "basic",
    }))["id"]


def upload(client, cid, pdf=None):
    return ok(client.post(f"/api/courses/{cid}/textbooks",
                          files={"file": ("math.pdf", pdf or _make_text_book(), "application/pdf")}))


def task(topic, offset=0, status="pending"):
    return dict(day_label="D1", scheduled_date=(date.today() + timedelta(days=offset)).isoformat(),
                estimated_minutes=45, topic=topic, status=status)


def test_empty_replacement_and_dashboard_counts(client, cid):
    course = f"/api/courses/{cid}"
    for i in range(10):
        ok(client.post(course + "/tasks", json=task(str(i), -1)))
    active = ok(client.post(course + "/tasks", json=task("继续学习", status="in_progress")))
    before = ok(client.get(course))["tasks"]
    bad = client.post(f"/api/ai/courses/{cid}/generate-plan", json={
        **RELAY, "replace_pending": True, "relay_response": json.dumps({"chapters": [], "daily_tasks": []})})
    assert bad.status_code == 422 and "已保留原有待开始任务" in bad.json()["detail"]
    assert len(before) == 11 and ok(client.get(course))["tasks"] == before
    dashboard = ok(client.get("/api/dashboard"))
    assert dashboard["today_tasks_count"] == dashboard["today_total_tasks_count"] == 1
    assert dashboard["today_completed_tasks_count"] == 0
    assert dashboard["today_tasks_minutes"] == 45
    assert dashboard["in_progress_tasks_count"] == 1 and dashboard["overdue_tasks_count"] == 10
    assert dashboard["next_action"]["kind"] == "task_in_progress"
    assert active["id"] in {row["id"] for row in dashboard["upcoming_tasks"]}
    with closing(get_connection()) as conn, conn:
        for i in range(20):
            insert(conn, "daily_tasks", course_id=cid, **task(f"今天{i}"))
        insert(conn, "daily_tasks", course_id=cid, **task("完成", status="completed"))
        insert(conn, "daily_tasks", course_id=cid, **task("核验", status="pending_verification"))
    dashboard = ok(client.get("/api/dashboard"))
    assert len(dashboard["upcoming_tasks"]) == 15
    assert dashboard["today_total_tasks_count"] == 23 and dashboard["today_completed_tasks_count"] == 1
    assert dashboard["today_tasks_count"] == 21 and dashboard["today_tasks_minutes"] == 21 * 45
    assert dashboard["action_queue"][1]["title"].startswith("今天")


@pytest.mark.parametrize("chapters", [False, True])
@pytest.mark.parametrize("mode", ["explicit", "implicit", "direct"])
def test_replacement_snapshot(client, cid, monkeypatch, chapters, mode):
    path = "chapters" if chapters else "tasks"
    endpoint = "generate-chapters" if chapters else "generate-plan"
    url = f"/api/ai/courses/{cid}/{endpoint}"
    flag = "replace_not_started" if chapters else "replace_pending"
    expected = "expected_not_started_ids" if chapters else "expected_pending_ids"
    table = "chapters" if chapters else "daily_tasks"
    body = {flag: True}
    payload = ({"chapters": [{"title": "新章节", "order_index": 3}]} if chapters else
               {"chapters": [], "daily_tasks": [task("新任务")]})

    def add(name, index):
        with closing(get_connection()) as conn, conn:
            fields = dict(title=name, order_index=index) if chapters else task(name)
            return insert(conn, table, course_id=cid, **fields)["id"]

    old = add("待替换", 1)
    started = add("即将开始", 2)
    late = []

    def concurrent_edit():
        late.append(add("手动新增", 3))
        with closing(get_connection()) as conn, conn:
            conn.execute(f"UPDATE {table} SET status='in_progress' WHERE id=?", (started,))

    if mode == "direct":
        async def invoke(*args):
            concurrent_edit()
            return ProviderResponse("test", "test", "", parsed_json=payload)
        monkeypatch.setattr(ai_workflows, "invoke_ai", invoke)
    else:
        body.update(RELAY)
        prompt = ok(client.post(url, json=body))
        assert set(prompt["replace_snapshot_ids"]) == {old, started}
        concurrent_edit()
        if mode == "explicit":
            # A second prompt has a newer server snapshot. Explicit IDs must still win.
            ok(client.post(url, json=body))
            body[expected] = prompt["replace_snapshot_ids"]
        body["relay_response"] = json.dumps(payload)

    result = ok(client.post(url, json=body))
    assert any("保留" in warning and "1" in warning for warning in result["warnings"])
    after = ok(client.get(f"/api/courses/{cid}"))[path]
    assert {r["id"] for r in after} == {started, late[0], result[table][0]["id"]}
    if chapters:
        assert result["replaced_count"] == 1 and len({r["order_index"] for r in after}) == 3
    if mode == "explicit":
        # Completing the newer prompt implicitly must not erase the first response's new item.
        del body[expected]
        second = ok(client.post(url, json=body))
        ids = {r["id"] for r in ok(client.get(f"/api/courses/{cid}"))[path]}
        assert ids == {started, result[table][0]["id"], second[table][0]["id"]}


def linked_content(client, cid):
    book = upload(client, cid)
    fields = dict(course_id=cid, source_textbook_id=book["id"], source_start_page=2,
                  source_end_page=3, source_locator="manual")
    lesson = ok(client.post("/api/handouts", json=dict(**fields, day_label="D1", **LESSON)))
    card = ok(client.post("/api/flashcards", json=dict(**fields, **CARD)))
    ok(client.post(f"/api/flashcards/{card['id']}/review", json={"rating": "known"}))
    return book, lesson, card


@pytest.mark.parametrize("size", [19_999, 20_000, 20_006, 200_000])
def test_large_backup_round_trip(client, cid, size):
    book, lesson, card = linked_content(client, cid)
    with closing(get_connection()) as conn, conn:
        conn.executemany("INSERT INTO careless_logs(id,course_id,habit_label) VALUES (?,?,?)",
                         ((str(i), cid, "符号") for i in range(size - 5)))
    backup = ok(client.get(BACKUP + "/export?include_settings=false"))
    counts = backup["counts"]
    assert sum(counts.values()) == size and counts["flashcard_reviews"] == 1
    assert ok(client.post(BACKUP + "/preview", json={"backup": backup}))["counts"] == counts
    report = ok(client.post(BACKUP + "/import", json={"backup": backup, "mode": "replace"}))
    assert report["imported"] == counts and report["total_skipped"] == 0
    restored = ok(client.get(BACKUP + "/export?include_settings=false"))
    assert restored["counts"] == counts
    assert restored["tables"]["flashcard_reviews"] == backup["tables"]["flashcard_reviews"]
    if size == 200_000:
        # Including local settings would now exceed the limit.
        assert client.get(BACKUP + "/export").status_code == 422
    for table, row in (("handouts", lesson), ("flashcards", card)):
        saved = ok(client.get(f"/api/{table}/{row['id']}"))
        assert saved["source_textbook_id"] == book["id"] and saved["source_ref_info"]["start_page"] == 2


def test_legacy_backup_limits_and_atomic_rollback(client, cid, monkeypatch):
    linked_content(client, cid)
    url = BACKUP + "/export?include_settings=false"
    backup = ok(client.get(url))
    with monkeypatch.context() as patch:
        patch.setattr(backup_service, "MAX_ROWS", 4)
        assert client.get(url).status_code == 422
        for action in ("preview", "import"):
            assert client.post(f"{BACKUP}/{action}", json={"backup": backup}).status_code == 422
    tables = backup["tables"]
    tables["careless_logs"] = [dict(id=str(i), course_id=cid, habit_label="检查") for i in range(2001)]
    tables["careless_logs"][-1]["course_id"] = "missing"
    assert client.post(BACKUP + "/import", json={"backup": backup, "mode": "replace"}).status_code == 422
    tables["careless_logs"] = []
    assert ok(client.get(url))["tables"] == tables
    for field, value in (("source_start_page", 0), ("source_start_page", 4), ("source_end_page", True),
                         ("source_locator", "x" * 65), ("source_locator", 42)):
        row = tables["handouts"][0]
        old, row[field] = row[field], value
        assert client.post(BACKUP + "/preview", json=backup).status_code == 422
        assert client.post(BACKUP + "/import", json={"backup": backup, "mode": "replace"}).status_code == 422
        row[field] = old
    del tables["flashcard_reviews"]
    for table in ("handouts", "flashcards"):
        for key in ("source_textbook_id", "source_start_page", "source_end_page", "source_locator"):
            del tables[table][0][key]
    assert ok(client.post(BACKUP + "/preview", json=backup))["counts"]["flashcard_reviews"] == 0
    ok(client.post(BACKUP + "/import", json={"backup": backup, "mode": "replace"}))
    for table in ("handouts", "flashcards"):
        assert ok(client.get(f"/api/{table}"))[0]["source_ref_info"] is None
    assert ok(client.get("/api/flashcards/stats"))["reviewed_today"] == 1


def test_legacy_database_migration(client, cid):
    linked_content(client, cid)
    with closing(get_connection()) as conn, conn:
        conn.execute("DROP TABLE flashcard_reviews")
        for table in ("handouts", "flashcards"):
            for name in ("source_textbook_id", "source_start_page", "source_end_page", "source_locator"):
                conn.execute(f"ALTER TABLE {table} DROP COLUMN {name}")
    init_db()
    init_db()
    for table in ("handouts", "flashcards"):
        row, = ok(client.get(f"/api/{table}"))
        assert row["source_textbook_id"] is None and row["source_ref_info"] is None
    assert ok(client.get("/api/flashcards/stats"))["reviewed_today"] == 1


def test_protect_promote_and_reseed(client, tmp_path):
    seed = "/api/system/seed-demo"
    status = "/api/system/demo-status"
    clear = "/api/system/clear-demo"
    ok(client.post(seed))
    assert ok(client.get(status))["user_content_counts"]["total"] == 0
    book = upload(client, MATH)
    lesson_id = f"{MATH}-lesson"
    card = ok(client.post("/api/flashcards", json=dict(
        **CARD, course_id=MATH, source_kind="handout", source_id=lesson_id,
        chapter_id=f"{MATH}-3", source_textbook_id=book["id"])))
    card_url = f"/api/flashcards/{card['id']}"
    ok(client.post(card_url + "/review", json={"rating": "known"}))
    state = ok(client.get(status))
    assert state["demo_course_ids"] == [MATH, CS] and state["has_demo_courses"]
    counts = state["user_content_counts"]
    assert counts["total"] == 2 and counts["textbooks"] == counts["flashcards"] == 1
    blocked = client.post(clear)
    assert blocked.status_code == 409 and "2" in blocked.json()["detail"]
    assert ok(client.get(card_url))["course_id"] == MATH
    original = tmp_path / "textbooks" / book["stored_filename"]
    assert original.is_file()
    exports = tmp_path / "exports"
    old_handout = exports / f"handout_{lesson_id}"
    errors = exports / f"errorbook_{MATH}"
    old_handout.mkdir()
    errors.mkdir()
    (errors / "errorbook.pdf").write_bytes(b"errors")
    for layout in ("compact", "loose"):
        (old_handout / f"{layout}.pdf").write_bytes(b"handout")
    with closing(get_connection()) as conn, conn:
        conn.execute("UPDATE handouts SET compact_pdf_path=?, loose_pdf_path=? WHERE id=?",
                     (str(old_handout / "compact.pdf"), str(old_handout / "loose.pdf"), lesson_id))
        insert(conn, "handout_qa", handout_id=lesson_id, course_id=MATH, messages_json=[])
        insert(conn, "tutor_sessions", course_id=MATH, kind="socratic", title="问题", question_md="?", messages_json=[])
    ok(client.post("/api/study-logs", json=dict(course_id=MATH, title="记录", summary="练习")))
    assert ok(client.get(status))["user_content_counts"]["total"] == 4
    before = ok(client.get(f"/api/courses/{MATH}"))
    result = ok(client.post("/api/system/demo/promote"))
    assert result["count"] == 2 and not ok(client.get(status))["has_demo_courses"]
    new_id = next(item["new_id"] for item in result["promoted"] if item["old_id"] == MATH)
    assert UUID(new_id).hex == new_id
    after = ok(client.get(f"/api/courses/{new_id}"))
    assert {r["id"] for r in before["tasks"]} == {r["id"] for r in after["tasks"]}
    assert [r["title"] for r in before["chapters"]] == [r["title"] for r in after["chapters"]]
    assert all(not ch["id"].startswith("demo-") for ch in after["chapters"])
    assert after["textbooks"][0]["id"] == book["id"] and original.is_file()
    assert after["recent_socratic"] and after["recent_study_logs"]
    saved = ok(client.get(card_url))
    lesson = ok(client.get("/api/handouts/" + saved["source_id"]))
    assert lesson["chapter_id"] == saved["chapter_id"] == after["chapters"][2]["id"]
    assert lesson["course_id"] == new_id == saved["course_id"]
    assert any(t["handout_id"] == lesson["id"] for t in after["tasks"])
    assert ok(client.get(f"/api/handouts/{lesson['id']}/qa"))["course_id"] == new_id
    assert not old_handout.exists() and not errors.exists()
    assert (exports / f"errorbook_{new_id}" / "errorbook.pdf").read_bytes() == b"errors"
    for layout in ("compact", "loose"):
        path = exports / f"handout_{lesson['id']}" / f"{layout}.pdf"
        assert lesson[f"{layout}_pdf_path"] == str(path) and path.read_bytes() == b"handout"
    with closing(get_connection()) as conn:
        assert is_demo_dismissed(conn)
        assert not conn.execute("PRAGMA foreign_key_check").fetchall()
        assert conn.execute("SELECT course_id FROM flashcard_reviews").fetchone()[0] == new_id
    assert ok(client.post(seed, json={"force": True}))["seeded"]
    fresh = upload(client, CS)
    ok(client.post("/api/flashcards", json=dict(**CARD, course_id=CS)))
    assert ok(client.post(clear, json={"confirm_delete_user_content": True}))["removed_courses"] == 2
    assert not (tmp_path / "textbooks" / fresh["stored_filename"]).exists()
    assert original.is_file() and ok(client.get(card_url))["source_ref_info"]["textbook_id"] == book["id"]
    assert len(ok(client.get("/api/flashcards"))) == 1


def test_partial_promotion_and_file_rollback(client, tmp_path, monkeypatch):
    ok(client.post("/api/system/seed-demo"))
    path = tmp_path / "exports" / f"handout_{MATH}-lesson"
    path.mkdir()
    (tmp_path / "exports" / f"errorbook_{MATH}").mkdir()
    url = "/api/system/demo/promote"
    original = type(path).rename

    def rename(self, target):
        if self.name.startswith("errorbook_"):
            raise PermissionError
        return original(self, target)

    with monkeypatch.context() as patch:
        patch.setattr(type(path), "rename", rename)
        assert client.post(url).status_code == 409
    assert path.exists() and ok(client.get("/api/system/demo-status"))["demo_course_ids"] == [MATH, CS]
    assert ok(client.post(url, json={"course_ids": [MATH]}))["count"] == 1
    assert ok(client.get("/api/system/demo-status"))["demo_course_ids"] == [CS]
    assert ok(client.post("/api/system/clear-demo"))["removed_courses"] == 1


def test_review_history_by_local_day(client, cid, monkeypatch):
    card = ok(client.post("/api/flashcards", json=dict(**CARD, course_id=cid)))
    review = f"/api/flashcards/{card['id']}/review"
    today = date.today()
    yesterday = today - timedelta(days=1)

    def counts(day):
        return ok(client.get("/api/study-logs/today-activity", params={
            "course_id": cid, "log_date": day.isoformat()}))["activity"]["counts"]

    class Yesterday(date):
        @classmethod
        def today(cls):
            return yesterday

    with monkeypatch.context() as patch:
        patch.setattr(flashcards, "date", Yesterday)
        patch.setattr(flashcards, "now", lambda: yesterday.isoformat() + "T12:00:00")
        ok(client.post(review, json={"rating": "forgot"}))
    assert counts(yesterday)["flashcards_reviewed"] == 1
    assert ok(client.get("/api/flashcards/stats"))["reviewed_today"] == 0
    for rating in ("vague", "known"):
        saved = ok(client.post(review, json={"rating": rating}))
    assert counts(yesterday)["flashcards_reviewed"] == counts(today)["flashcards_reviewed"] == 1
    assert counts(yesterday)["flashcards_attempts"] == 1 and counts(today)["flashcards_attempts"] == 2
    assert ok(client.get("/api/flashcards/stats", params={"course_id": cid}))["reviewed_today"] == 1
    with closing(get_connection()) as conn:
        assert conn.execute("SELECT created_at FROM flashcard_reviews WHERE rating='known'").fetchone()[0] == saved["last_reviewed_at"]
        assert not conn.execute("PRAGMA foreign_key_check").fetchall()


def test_hinted_round_and_reopen(client, cid):
    item = ok(client.post("/api/errors", json=dict(course_id=cid, chapter_name="导数", error_type="概念",
                                                   question_md="题", root_cause="漏条件", correct_approach="验证")))
    url = "/api/errors/" + item["id"]
    for _ in range(5):
        item = ok(client.post(url + "/review", json={"result": "hinted_correct"}))
    assert item["status"] == "active" and item["independent_correct_streak"] == 0
    assert item["next_review_date"] == (date.today() + timedelta(days=2)).isoformat()
    assert len(item["schedule"]) == 6 and item["schedule"][-1]["is_extra"] and "独立" in item["message"]
    ok(client.patch(url, json={"status": "archived"}))
    reopened = ok(client.post(url + "/reopen"))
    assert len(reopened["ebbinghaus_schedule"]) == 6 and reopened["next_review_date"] == date.today().isoformat()
    for method in ("post", "patch"):
        archived = ok(client.post(url + "/review", json={"result": "independent_correct"}))
        assert archived["status"] == "archived" and archived["next_review_date"] is None
        if method == "post":
            reopened = ok(client.post(url + "/reopen"))
        else:
            reopened = ok(client.patch(url, json={"status": "active"}))
        assert reopened["ebbinghaus_schedule"][:-1] == archived["schedule"]
        node = reopened["ebbinghaus_schedule"][-1]
        assert node["is_extra"] and node["result"] is None
        assert node["due_date"] == reopened["next_review_date"] == date.today().isoformat()
        assert reopened["independent_correct_streak"] == 0 and reopened["status"] == "active"


@pytest.mark.parametrize("kind", ["handout", "textbook", "pdf_document"])
def test_scanned_relay_images(client, cid, tmp_path, kind):
    pdf = _make_scanned_book(3)
    body = dict(**RELAY, start_page=2, end_page=3)
    url = GENERATE
    if kind == "pdf_document":
        uploaded = ok(client.post("/api/flashcards/pdf/upload-analyze",
                                  files={"file": ("math.pdf", pdf, "application/pdf")}))
        body.update(course_id=cid, source_kind=kind, pdf_token=uploaded["pdf_token"], pdf_title="math")
    else:
        book = upload(client, cid, pdf)
        body.update(textbook_id=book["id"])
        location = ok(client.get(f"/api/textbooks/{book['id']}/locate?topic=unknown"))
        assert not location["matched"] and location["locator"] == "scan_required" and location["start_page"] is None
        if kind == "handout":
            url = f"/api/ai/courses/{cid}/generate-handout"
            body.update(topic="例题")
        else:
            body.update(course_id=cid, source_kind=kind)
    directory = tmp_path / "relay_images"
    stale = directory / ("a" * 32 + ".png")
    stale.write_bytes(b"old")
    os.utime(stale, (100000, 100000))
    result = ok(client.post(url, json=body))
    assert not stale.exists() and "共 2 张" in result["prompt_bundle"]
    images = result["relay_images"]
    assert [img["page"] for img in images] == [2, 3]
    for image in images:
        assert image["label"] == f"《math》第 {image['page']} 页"
        for suffix in ("", "?download=1"):
            response = client.get(image["url"] + suffix)
            assert response.status_code == 200 and response.headers["content-type"] == "image/png"
            assert response.content.startswith(b"\x89PNG\r\n\x1a\n")
            assert ("attachment" in response.headers.get("content-disposition", "")) == bool(suffix)
    cleanup = "/api/ai/relay-images/cleanup"
    names = [image["filename"] for image in images]
    assert client.post(cleanup, json={"filenames": names + ["../file.png"]}).status_code == 400
    assert client.post(cleanup, json={"filenames": names * 11}).status_code == 422
    assert client.get("/api/ai/relay-images/bad.png").status_code == 400
    assert ok(client.post(cleanup, json={"filenames": names})) == {"deleted": 2}
    assert all(client.get(img["url"]).status_code == 404 for img in images)
    assert ok(client.post(cleanup, json={"filenames": names})) == {"deleted": 0}


def test_back_to_source_generation_and_deletion(client, cid):
    book = upload(client, cid)
    url = f"/api/textbooks/{book['id']}"
    topic = "Mean Value Theorems"
    match = ok(client.get(url + "/locate", params={"topic": topic}))
    assert match == dict(matched=True, start_page=4, end_page=5, locator="toc", message="将按目录自动参考 P4–P5")
    fallback = ok(client.get(url + "/locate", params={"topic": "无匹配内容"}))
    assert not fallback["matched"] and fallback["locator"] == "fallback"
    assert (fallback["start_page"], fallback["end_page"]) == (1, 5)
    chapter = ok(client.post(f"/api/courses/{cid}/chapters", json=dict(order_index=1, title=topic)))
    assert ok(client.get(url + "/locate", params={"chapter_id": chapter["id"]})) == match

    def check(item, start, end, locator):
        assert item["source_textbook_id"] == book["id"] and item["source_locator"] == locator
        assert item["source_start_page"] == start and item["source_end_page"] == end
        assert item["source_ref_info"] == dict(textbook_id=book["id"], title="math", file_type="pdf",
                                               can_inline_preview=True, page_count=5,
                                               start_page=start, end_page=end, locator=locator)

    for params, expected in [({}, (4, 5, "toc")), ({"start_page": 2, "end_page": 3}, (2, 3, "manual"))]:
        lesson = ok(client.post(f"/api/ai/courses/{cid}/generate-handout", json=dict(
            **RELAY, topic=topic, textbook_id=book["id"], relay_response=json.dumps(LESSON), **params)))["handout"]
        check(lesson, *expected)
        check(ok(client.get("/api/handouts/" + lesson["id"])), *expected)
    for params, expected in [
        ({"source_kind": "handout", "handout_id": lesson["id"]}, (2, 3, "manual")),
        ({"source_kind": "textbook", "start_page": 3, "end_page": 4}, (3, 4, "manual")),
        ({"source_kind": "textbook"}, (1, 5, "auto_pages")),
        ({"source_kind": "textbook", "section_title": topic}, (1, 5, "section")),
        ({"source_kind": "textbook", "auto_analyze": False}, (1, 5, "fallback")),
    ]:
        if params["source_kind"] == "textbook":
            params["textbook_id"] = book["id"]
        generated = ok(client.post(GENERATE, json=dict(
            **RELAY, **params, course_id=cid, relay_response=json.dumps({"flashcards": [CARD, CARD]}))))
        assert generated["count"] == 2
        for card in generated["flashcards"]:
            check(card, *expected)
            check(ok(client.get("/api/flashcards/" + card["id"])), *expected)
    for table in ("handouts", "flashcards"):
        assert all(r["source_ref_info"] for r in ok(client.get("/api/" + table)))
    ok(client.delete(url))
    for table in ("handouts", "flashcards"):
        items = ok(client.get("/api/" + table))
        assert items and all(r["source_ref_info"] is None and r["source_textbook_id"] is None for r in items)


def test_source_link_validation(client, cid):
    book, lesson, card = linked_content(client, cid)
    ok(client.post("/api/system/seed-demo", json={"force": True}))
    other = upload(client, CS)
    for table, item in (("handouts", lesson), ("flashcards", card)):
        assert item["source_ref_info"]["title"] == book["title"]
        url = f"/api/{table}/{item['id']}"
        for bad in ({"source_textbook_id": other["id"]}, {"source_start_page": 4}, {"source_end_page": 1},
                    {"source_start_page": 0}, {"source_locator": "x" * 65}):
            assert client.patch(url, json=bad).status_code == 422
        assert ok(client.patch(url, json={"source_end_page": 4}))["source_ref_info"]["end_page"] == 4
        assert ok(client.patch(url, json={"source_textbook_id": None}))["source_ref_info"] is None
    response = client.post("/api/flashcards/batch", json={"cards": [
        dict(**CARD, course_id=cid, source_textbook_id=book["id"]),
        dict(**CARD, course_id=cid, source_textbook_id=other["id"]),
    ]})
    assert response.status_code == 422 and len(ok(client.get("/api/flashcards"))) == 1


def test_unsupported_scan_location(client, cid):
    with closing(get_connection()) as conn, conn:
        book = insert(conn, "textbooks", course_id=cid, title="扫描课件", original_filename="slides.pptx",
                      stored_filename="slides.pptx", page_count=3, file_size=100, has_text_layer=0)
    location = ok(client.get(f"/api/textbooks/{book['id']}/locate", params={"topic": "无目录"}))
    assert location["locator"] == "unsupported" and "导出为 PDF" in location["message"]
    assert location["start_page"] is None and location["end_page"] is None
