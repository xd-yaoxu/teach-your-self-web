import json

import pytest
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services import settings_service


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path))
    monkeypatch.setattr(settings_service, "REPO_ROOT", tmp_path)
    for key in settings_service._ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    with TestClient(app) as session:
        assert session.post("/api/system/clear-demo").is_success
        yield session


@pytest.fixture
def course_id(client):
    return client.post("/api/courses", json={
        "title": "数据结构与算法",
        "subject": "计算机",
        "level": "本科专业课",
        "mode": "self_study",
        "foundation": "basic",
    }).json()["id"]


def test_generate_chapters_append_and_manual_relay(client, course_id):
    ch1 = client.post(f"/api/courses/{course_id}/chapters", json={
        "order_index": 1, "title": "时间复杂度分析", "status": "mastered",
    }).json()
    task = client.post(f"/api/courses/{course_id}/tasks", json={
        "day_label": "D001", "scheduled_date": "2026-12-30", "topic": "刷 5 道复杂度题",
        "chapter_id": ch1["id"], "estimated_minutes": 45,
    }).json()

    # Step 1: manual_relay prompt generation
    r1 = client.post(f"/api/ai/courses/{course_id}/generate-chapters", json={
        "provider": "manual_relay",
        "extra_notes": "重点涵盖树与图",
    })
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["manual_relay"] is True
    assert "时间复杂度分析" in body1["prompt_bundle"]
    assert "不要输出每日任务" in body1["prompt_bundle"]

    # Step 2: submit relay JSON with intentionally colliding order_index=1
    relay_payload = json.dumps({
        "summary": "在复杂度分析后衔接线性表与二叉树。",
        "chapters": [
            {"order_index": 1, "title": "线性表与链表", "week_range": "第 2 周", "milestone": "手写单链表反转", "notes": "P15–P40"},
            {"order_index": 3, "title": "二叉树遍历", "week_range": "第 3 周", "milestone": "递归与非递归遍历", "notes": "P41–P75"},
        ],
    }, ensure_ascii=False)
    r2 = client.post(f"/api/ai/courses/{course_id}/generate-chapters", json={
        "provider": "manual_relay",
        "relay_response": relay_payload,
    })
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["replaced_count"] == 0
    assert len(body2["chapters"]) == 2
    # Colliding order_index=1 must be bumped to 2 to avoid conflict with existing chapter 1
    assert [c["order_index"] for c in body2["chapters"]] == [2, 3]

    # Existing task must remain untouched
    detail = client.get(f"/api/courses/{course_id}").json()
    assert len(detail["chapters"]) == 3
    assert [t["id"] for t in detail["tasks"]] == [task["id"]]


def test_generate_chapters_replace_not_started_preserves_progress_and_tasks(client, course_id):
    kept = client.post(f"/api/courses/{course_id}/chapters", json={
        "order_index": 1, "title": "已学：数组与指针", "status": "in_progress",
    }).json()
    stale = client.post(f"/api/courses/{course_id}/chapters", json={
        "order_index": 2, "title": "旧未开始章节", "status": "not_started",
    }).json()
    linked_task = client.post(f"/api/courses/{course_id}/tasks", json={
        "day_label": "D002", "scheduled_date": "2026-12-31", "topic": "预习任务",
        "chapter_id": stale["id"], "estimated_minutes": 40,
    }).json()

    # Empty chapters payload must fail 422 without deleting existing not_started chapter
    bad = client.post(f"/api/ai/courses/{course_id}/generate-chapters", json={
        "provider": "manual_relay",
        "replace_not_started": True,
        "relay_response": json.dumps({"summary": "empty", "chapters": []}),
    })
    assert bad.status_code == 422
    assert len(client.get(f"/api/courses/{course_id}").json()["chapters"]) == 2

    # Valid replace_not_started keeps in_progress, deletes not_started, preserves linked task (chapter_id -> None)
    ok = client.post(f"/api/ai/courses/{course_id}/generate-chapters", json={
        "provider": "manual_relay",
        "replace_not_started": True,
        "relay_response": json.dumps({
            "summary": "重构后续章节",
            "chapters": [
                {"order_index": 2, "title": "新：栈与队列", "week_range": "第 2 周", "milestone": "手写循环队列"},
                {"order_index": 3, "title": "新：图与最短路", "week_range": "第 3 周", "milestone": "实现 Dijkstra"},
            ],
        }, ensure_ascii=False),
    })
    assert ok.status_code == 200
    data = ok.json()
    assert data["replaced_count"] == 1
    assert len(data["chapters"]) == 2

    detail = client.get(f"/api/courses/{course_id}").json()
    titles = [c["title"] for c in detail["chapters"]]
    assert titles == ["已学：数组与指针", "新：栈与队列", "新：图与最短路"]
    assert detail["chapters"][0]["id"] == kept["id"]
    tasks_by_id = {t["id"]: t for t in detail["tasks"]}
    assert linked_task["id"] in tasks_by_id
    assert tasks_by_id[linked_task["id"]]["chapter_id"] is None


def test_generate_chapters_rejects_foreign_textbook(client, course_id):
    other = client.post("/api/courses", json={
        "title": "其他课", "subject": "数学", "level": "本科专业课", "mode": "self_study", "foundation": "basic",
    }).json()["id"]
    uploaded = client.post(
        f"/api/courses/{other}/textbooks",
        files={"file": ("notes.md", b"# Chapter 1\n\nSome markdown notes for testing.", "text/markdown")},
    )
    assert uploaded.status_code == 200
    foreign_book_id = uploaded.json()["id"]

    res = client.post(f"/api/ai/courses/{course_id}/generate-chapters", json={
        "provider": "manual_relay",
        "textbook_ids": [foreign_book_id],
    })
    assert res.status_code == 422
