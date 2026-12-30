import json

import httpx
import pymupdf
import pytest
from fastapi.testclient import TestClient

from backend.app.config import get_textbooks_dir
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


def _make_text_book() -> bytes:
    doc = pymupdf.open()
    contents = [
        "Higher Mathematics Textbook Cover and Preface. Written for undergraduate self-study and postgraduate exams.",
        "Chapter 1 Functions and Limits. Epsilon-delta definition of limits, squeeze theorem, and equivalent infinitesimals in calculus.",
        "Chapter 2 Derivatives and Differentials. Chain rule, implicit differentiation, and higher-order derivatives with worked examples.",
        "Chapter 3 Mean Value Theorems. Rolle theorem, Lagrange mean value theorem, Cauchy mean value theorem and auxiliary function construction.",
        "Chapter 3 Continued. Taylor formula with Peano and Lagrange remainders, error bounds and classic proof techniques.",
    ]
    for text in contents:
        page = doc.new_page(width=500, height=700)
        page.insert_textbox(pymupdf.Rect(40, 60, 460, 640), text * 3, fontsize=11)
    doc.set_toc([
        [1, "Chapter 1 Functions and Limits", 2],
        [1, "Chapter 2 Derivatives and Differentials", 3],
        [1, "Chapter 3 Mean Value Theorems", 4],
    ])
    raw = doc.tobytes()
    doc.close()
    return raw


def _make_scanned_book(pages: int = 3) -> bytes:
    doc = pymupdf.open()
    for _ in range(pages):
        page = doc.new_page(width=400, height=560)
        # Draw geometric shapes without any text layer to simulate scanned PDF pages
        page.draw_rect(pymupdf.Rect(40, 40, 360, 520), color=(0, 0, 0), width=2)
    raw = doc.tobytes()
    doc.close()
    return raw


def test_textbook_upload_plan_auto_locate_handout_and_cleanup(client):
    pdf = _make_text_book()
    up = client.post(
        f"/api/courses/{MATH}/textbooks",
        files={"file": ("同济高数上册.pdf", pdf, "application/pdf")},
        data={"title": "同济高等数学（上）", "notes": "考研核心教材"},
    )
    assert up.status_code == 200, up.text
    book = up.json()
    assert book["title"] == "同济高等数学（上）"
    assert book["page_count"] == 5
    assert book["has_text_layer"] is True
    assert len(book["toc"]) == 3 and book["toc"][2]["page"] == 4

    # Appears in course details and file endpoint serves PDF inline
    course = client.get(f"/api/courses/{MATH}").json()
    assert any(b["id"] == book["id"] for b in course["textbooks"])
    file_resp = client.get(book["file_url"])
    assert file_resp.status_code == 200 and file_resp.content.startswith(b"%PDF-")

    # Excerpt preview works
    excerpt = client.get(f"/api/textbooks/{book['id']}/excerpt", params={"start_page": 4, "end_page": 5}).json()
    assert excerpt["mode"] == "text" and "Lagrange mean value theorem" in excerpt["text"]

    # Plan generation automatically injects textbook TOC outline
    plan_relay = client.post(
        f"/api/ai/courses/{MATH}/generate-plan",
        json={"provider": "manual_relay", "textbook_ids": [book["id"]]},
    ).json()
    assert plan_relay["manual_relay"] is True
    plan_materials = extract_json_block(plan_relay["prompt_bundle"].split("学习材料：", 1)[1])
    assert plan_materials["textbooks"][0]["title"] == "同济高等数学（上）"
    assert "Chapter 3 Mean Value Theorems (P4)" in plan_materials["textbooks"][0]["toc_outline"]

    # Handout generation auto-locates P4-P5 from TOC when start_page/end_page are omitted
    handout_relay = client.post(
        f"/api/ai/courses/{MATH}/generate-handout",
        json={"provider": "manual_relay", "topic": "Mean Value Theorems", "textbook_id": book["id"]},
    ).json()
    assert handout_relay["manual_relay"] is True
    h_materials = extract_json_block(handout_relay["prompt_bundle"].split("学习材料：", 1)[1])
    assert h_materials["textbook_material"]["page_range"] == "P4–P5"
    assert "Taylor formula" in h_materials["textbook_material"]["excerpt"]

    # Cross-course textbook reference rejected with 422
    cross = client.post(
        f"/api/ai/courses/{CS}/generate-handout",
        json={"provider": "manual_relay", "topic": "DP", "textbook_id": book["id"]},
    )
    assert cross.status_code == 422

    # Deleting textbook removes DB row and disk file
    stored_path = get_textbooks_dir() / book["stored_filename"]
    assert stored_path.is_file()
    assert client.delete(f"/api/textbooks/{book['id']}").status_code == 200
    assert not stored_path.exists()
    assert client.get(f"/api/textbooks/{book['id']}").status_code == 404


def test_scanned_textbook_vision_handout_and_limits(client, monkeypatch):
    scanned = _make_scanned_book(pages=10)
    up = client.post(
        f"/api/courses/{MATH}/textbooks",
        files={"file": ("扫描讲义.pdf", scanned, "application/pdf")},
    )
    assert up.status_code == 200
    book = up.json()
    assert book["has_text_layer"] is False and book["page_count"] == 10

    # More than 8 pages on a scanned textbook is rejected cleanly
    too_many = client.post(
        f"/api/ai/courses/{MATH}/generate-handout",
        json={"topic": "导数", "textbook_id": book["id"], "start_page": 1, "end_page": 9},
    )
    assert too_many.status_code == 422

    # <= 8 pages renders JPEG images and sends them to vision provider
    client.patch("/api/settings/endpoints/gemini", json={"api_key": "mock"})
    client.patch("/api/settings", json={"default_vision_provider": "api:gemini"})
    seen_mimes = []

    async def send(self, request, **kwargs):
        parts = json.loads(request.content)["contents"][0]["parts"]
        seen_mimes.extend(p["inlineData"]["mimeType"] for p in parts if "inlineData" in p)
        lesson = {"title": "扫描教材讲义", "markdown_content": "## 综合练习\n**【证明】1.** 证成立。", "mindmap": None, "interactive_htmls": []}
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps(lesson)}]}}]})

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    res = client.post(
        f"/api/ai/courses/{MATH}/generate-handout",
        json={"topic": "导数", "textbook_id": book["id"], "start_page": 2, "end_page": 4},
    )
    assert res.status_code == 200, res.text
    assert seen_mimes == ["image/jpeg", "image/jpeg", "image/jpeg"]
    assert res.json()["handout"]["title"] == "扫描教材讲义"

    # Invalid non-PDF rejected
    assert client.post(
        f"/api/courses/{MATH}/textbooks",
        files={"file": ("bad.txt", b"hello", "text/plain")},
    ).status_code == 400
    assert client.post(
        f"/api/courses/{MATH}/textbooks",
        files={"file": ("fake.pdf", b"not-a-pdf", "application/pdf")},
    ).status_code == 400
