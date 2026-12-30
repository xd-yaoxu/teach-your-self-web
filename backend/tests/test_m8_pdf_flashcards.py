import json
import re

import pymupdf
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.routers import flashcards
from backend.app.services import settings_service
from backend.app.services.pdf_flashcard_analyzer import (
    MAX_SECTIONS, analyze_pdf_for_flashcards, extract_smart_pdf_material,
)

UPLOAD = "/api/flashcards/pdf/upload-analyze"
GENERATE = "/api/ai/flashcards/generate"
MATH = "中值定理与公式，函数在闭区间连续，在开区间内可导。\nlim sin x dx ∫ f'(x)=2x\n" * 4
HISTORY = "历史背景与意义，基本原则与特征，阶段划分和基本观点。\n" * 5
EXAM = "高频考点：必背简答题，注意采分点与易错点。\n" * 5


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
def cid(client):
    return client.post("/api/courses", json={
        "title": "数学", "subject": "数学", "level": "本科专业课", "mode": "self_study", "foundation": "basic",
    }).json()["id"]


def text_pdf(pages, toc=None, **options):
    with pymupdf.open() as doc:
        for text in pages:
            page = doc.new_page()
            page.insert_text((30, 40), text, fontname="china-s", fontsize=10)
        if toc:
            doc.set_toc(toc)
        return doc.tobytes(**options)


def scanned_pdf(count):
    with pymupdf.open() as doc:
        page = doc.new_page(width=180, height=240)
        page.insert_text((20, 45), "Scanned notes")
        image = page.get_pixmap().tobytes("png")
        doc.delete_page(0)
        for _ in range(count):
            page = doc.new_page(width=180, height=240)
            page.insert_image(page.rect, stream=image)
        return doc.tobytes()


def upload(client, data, title="", url=UPLOAD):
    response = client.post(url, files={"file": ("notes.PDF", data, "application/pdf")}, data={"title": title})
    assert response.status_code == 200, response.text
    return response.json()


def generate(client, cid, status=200, **args):
    body = {"course_id": cid, "source_kind": "pdf_document", "provider": "manual_relay", **args}
    response = client.post(GENERATE, json=body)
    assert response.status_code == status, response.text
    return response.json()


def test_pdf_upload_analyze_formulas_and_memorization_detection(client, tmp_path):
    data = text_pdf(["第一章 函数\n" + MATH, MATH, "第二章 导数\n" + MATH])
    math = upload(client, data, "  高数  ")
    token = math["pdf_token"]
    assert re.fullmatch(r"[a-f0-9]{32}\.pdf", token)
    path = tmp_path / "flashcard_pdfs" / token
    assert path.read_bytes() == data
    assert math["title"] == "高数" and math["original_filename"] == "notes.PDF"
    assert math["file_size"] == len(data) and math["page_count"] == 3
    assert math["has_text_layer"] is True and math["suggested_focus"] == "formulas_theorems"
    assert math["key_signals"]["formula_hits"] > 0 and math["key_signals"]["theorem_hits"] > 0
    assert [(s["start_page"], s["end_page"]) for s in math["sections"]] == [(1, 2), (3, 3)]
    section = math["sections"][0]
    assert section["page_span"] == 2 and section["index"] == 0 and section["char_count"] > 80
    assert section["detected_focus"] == "formulas_theorems" and 0 < section["priority_score"] <= 100
    assert 0 < len(section["highlights"]) <= 4 and 0 < len(section["preview"]) <= 100

    history = upload(client, text_pdf(["一、近代史\n" + HISTORY, "二、现代史\n" + HISTORY]))
    assert history["toc"] == [] and history["suggested_focus"] == "memorization"
    assert [s["title"] for s in history["sections"]] == ["一、近代史", "二、现代史"]
    exam = upload(client, text_pdf([EXAM] * 2))
    assert exam["suggested_focus"] == "exam_key_points" and exam["suggested_focus_reason"]
    assert exam["sections"][0]["title"] == "全文内容"

    url = "/api/flashcards/pdf/"
    assert client.delete(url + "%2E%2E%2Fevil.pdf").status_code in (400, 422)
    assert client.delete(url + token).json() == {"deleted": True, "pdf_token": token}
    assert not path.exists() and client.delete(url + token).json()["deleted"] is False


def test_analyze_existing_course_textbook(client, cid, tmp_path):
    toc = [[1, "历史沿革", 1], [2, "重要阶段", 3], [3, "背景", 4], [1, "制度演变", 5]]
    data = text_pdf([HISTORY] * 11 + ["最后一页\n" + HISTORY], toc)
    book = upload(client, data, "历史教材", f"/api/courses/{cid}/textbooks")
    url = f"/api/flashcards/textbooks/{book['id']}/analyze"
    response = client.get(url)
    assert response.status_code == 200
    analysis = response.json()
    assert analysis["course_id"] == cid and analysis["textbook_id"] == book["id"]
    assert analysis["suggested_focus"] == "memorization" and analysis["recommended_count"] == 8
    assert [(s["title"], s["end_page"]) for s in analysis["sections"]] == [
        ("历史沿革", 2), ("重要阶段", 4), ("制度演变", 12)]
    path = tmp_path / "textbooks" / book["stored_filename"]
    assert analyze_pdf_for_flashcards(path, "历史教材")["toc"] == analysis["toc"]
    args = {"source_kind": "textbook", "textbook_id": book["id"], "focus_mode": "memorization"}
    prompt = generate(client, cid, **args)["prompt_bundle"]
    assert "最后一页" in prompt and "高频得分关键词" in prompt
    assert "最后一页" not in generate(client, cid, **args, auto_analyze=False)["prompt_bundle"]
    path.unlink()
    assert client.get(url).status_code == 404


def test_ai_generate_flashcards_from_uploaded_pdf_and_focus_modes(client, cid):
    pdf = upload(client, text_pdf(["导数的几何意义\n" + MATH, MATH]))
    args = dict(pdf_token=pdf["pdf_token"], pdf_title="高数", focus_mode="formulas_theorems", section_title="中值定理")
    relay = generate(client, cid, **args)
    assert relay["manual_relay"] is True
    prompt = relay["prompt_bundle"]
    assert "当前聚焦章节：中值定理" in prompt and "导数的几何意义" in prompt
    assert "核心公式" in prompt and "经典反例" in prompt and "LaTeX" in prompt
    assert '"focus_mode": "formulas_theorems"' in prompt and '"section_title": "中值定理"' in prompt
    items = [{"front_md": "条件？", "back_md": "闭区间连续，开区间可导。", "tags": tags}
             for tags in (["导数"], ["中值定理"], ["一", "二", "三"])]
    saved = generate(client, cid, **args, relay_response=json.dumps({"flashcards": items}))["flashcards"]
    assert [c["tags"] for c in saved] == [["中值定理", "导数"], ["中值定理"], ["一", "二", "三"]]
    assert all(c["source_kind"] == "textbook" and c["source_id"] is None for c in saved)
    assert {c["id"] for c in client.get("/api/flashcards").json()} == {c["id"] for c in saved}

    filler = "abcdefghijklmnopqrstuvwxy" * 2 + "\n"
    pages = [f"Page {i}\n" + filler * 35 for i in range(1, 17)]
    pages += ["末尾定理\n" + MATH * 3, "末尾考点\n" + EXAM * 3]
    long_pdf = upload(client, text_pdf(pages))
    assert long_pdf["total_chars"] > 25000 and long_pdf["recommended_count"] == 20
    result = generate(client, cid, pdf_token=long_pdf["pdf_token"], focus_mode="exam_key_points",
                      start_page=None, end_page=None)
    prompt = result["prompt_bundle"]
    assert "贴近真实考试设问" in prompt and "末尾考点" in prompt and "末尾定理" in prompt
    assert "第 16 页" not in prompt
    assert prompt.index("第 1 页") < prompt.index("第 17 页") < prompt.index("第 18 页")
    assert "按重点密度自动选取" in result["warnings"][0] and "P18" in result["warnings"][0]
    partial = generate(client, cid, pdf_token=long_pdf["pdf_token"], start_page=1, end_page=16)
    assert "截取" in partial["warnings"][0] and "末尾考点" not in partial["prompt_bundle"]


def test_scanned_pdf_auto_analyze_under_and_over_8_pages(client, cid):
    small = scanned_pdf(2)
    analysis = upload(client, small)
    assert analysis["has_text_layer"] is False and analysis["suggested_focus"] == "balanced"
    assert "识图引擎" in analysis["suggested_focus_reason"]
    relay = generate(client, cid, pdf_token=analysis["pdf_token"])
    assert relay["manual_relay"] and "共 2 张" in relay["prompt_bundle"]
    assert "全部 2 页图像" in relay["warnings"][0]
    book = upload(client, small, url=f"/api/courses/{cid}/textbooks")
    assert "共 2 张" in generate(client, cid, source_kind="textbook", textbook_id=book["id"])["prompt_bundle"]

    large_data = scanned_pdf(10)
    large = upload(client, large_data)
    assert [(s["start_page"], s["end_page"]) for s in large["sections"]] == [(1, 6), (7, 10)]
    args = {"pdf_token": large["pdf_token"]}
    error = generate(client, cid, 422, **args)
    assert "共 10 页" in error["detail"] and "≤ 8 页" in error["detail"]
    generate(client, cid, 422, **args, start_page=1, end_page=9)
    generate(client, cid, 422, **args, start_page=11)
    assert "共 3 张" in generate(client, cid, **args, start_page=1, end_page=3)["prompt_bundle"]
    assert "共 8 张" in generate(client, cid, **args, start_page=3, end_page=15)["prompt_bundle"]
    book = upload(client, large_data, url=f"/api/courses/{cid}/textbooks")
    generate(client, cid, 422, source_kind="textbook", textbook_id=book["id"])


def test_sparse_pdf_uses_images_and_text_range_keeps_legacy_threshold(tmp_path):
    path = tmp_path / "sparse.pdf"
    path.write_bytes(text_pdf(["a" * 35, "b" * 35]))
    assert not analyze_pdf_for_flashcards(path, "页眉")["has_text_layer"]
    material, images, warnings = extract_smart_pdf_material(path, "页眉")
    assert material["mode"] == "images" and len(images) == 2 and warnings
    material, images, warnings = extract_smart_pdf_material(path, "页眉", start_page=1)
    assert material["mode"] == "text" and not images and not warnings
    assert material["end_page"] == 2 and not material["truncated"]


def test_pdf_validation_and_cleanup(client, cid, tmp_path, monkeypatch):
    encrypted = text_pdf([MATH], encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="secret", owner_pw="owner")
    for name, data in [("invalid.txt", text_pdf([MATH])), ("bad.pdf", b"%PDF-damaged"),
                       ("empty.pdf", b""), ("protected.pdf", encrypted)]:
        assert client.post(UPLOAD, files={"file": (name, data)}).status_code == 400
    with monkeypatch.context() as patch:
        patch.setattr(flashcards, "MAX_FLASHCARD_PDF_SIZE", 100)
        assert client.post(UPLOAD, files={"file": ("big.pdf", b"x" * 101)}).status_code == 413

    def reject(*args):
        raise HTTPException(400, "分析失败")

    monkeypatch.setattr(flashcards, "analyze_pdf_for_flashcards", reject)
    assert client.post(UPLOAD, files={"file": ("valid.pdf", text_pdf([MATH]))}).status_code == 400
    assert not list((tmp_path / "flashcard_pdfs").iterdir())
    assert "请先上传" in generate(client, cid, 422)["detail"]
    assert "标识无效" in generate(client, cid, 400, pdf_token="../evil.pdf")["detail"]
    generate(client, cid, 404, pdf_token="a" * 32 + ".pdf")
    generate(client, cid, 422, focus_mode="unknown")


def test_pdf_sampling_and_focus_selection(tmp_path):
    path = tmp_path / "reference.pdf"
    path.write_bytes(text_pdf(["sample text\n"] * 240 + ["考点\n"]))
    analysis = analyze_pdf_for_flashcards(path, "资料")
    assert analysis["total_chars"] == 79 * len("sampletext") + 2
    assert analysis["key_signals"]["exam_point_hits"] == 1
    assert len(analysis["sections"]) == MAX_SECTIONS
    path.write_bytes(text_pdf([MATH, HISTORY, EXAM]))
    for focus, number in [("formulas_theorems", 1), ("memorization", 2), ("exam_key_points", 3)]:
        material, images, warnings = extract_smart_pdf_material(path, "资料", focus_mode=focus, max_chars=90)
        assert not images and warnings and material["truncated"]
        assert material["start_page"] == material["end_page"] == number
        assert len(material["text"]) == 90
