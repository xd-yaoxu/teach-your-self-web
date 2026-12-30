import json
import os
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

import pymupdf
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.providers.base import extract_json_block
from backend.app.services import document_parser as parser, settings_service
from backend.app.services.pdf_flashcard_analyzer import extract_smart_pdf_material

UPLOAD = "/api/flashcards/pdf/upload-analyze"
GENERATE = "/api/ai/flashcards/generate"
OFFICE = "http://schemas.openxmlformats.org"
REL = f"{OFFICE}/officeDocument/2006/relationships"
PPT = f'xmlns:p="{OFFICE}/presentationml/2006/main" xmlns:a="{OFFICE}/drawingml/2006/main" xmlns:r="{REL}"'
WORD = f'xmlns:w="{OFFICE}/wordprocessingml/2006/main" xmlns:m="{OFFICE}/officeDocument/2006/math"'
PPT_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
DOC_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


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
        "title": "微积分", "subject": "数学", "level": "本科专业课", "mode": "self_study", "foundation": "basic",
    }).json()["id"]


def archive(parts):
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED) as package:
        for name, data in parts.items():
            package.writestr(name, data)
    return output.getvalue()


def relationships(*links):
    items = "".join(f'<Relationship Id="{rid}" Type="{REL}/{kind}" Target="{target}"/>'
                    for rid, kind, target in links)
    return f'<Relationships xmlns="{OFFICE}/package/2006/relationships">{items}</Relationships>'


def office_file(parts, main, mime):
    parts["_rels/.rels"] = relationships(("rId1", "officeDocument", main))
    types = {main: mime + ".main+xml"}
    for name in parts:
        if name.startswith("ppt/slides/slide"):
            types[name] = PPT_MIME.removesuffix("presentation") + "slide+xml"
        elif name.startswith("ppt/notesSlides/notesSlide"):
            types[name] = PPT_MIME.removesuffix("presentation") + "notesSlide+xml"
        elif name == "word/styles.xml":
            types[name] = DOC_MIME.removesuffix("document") + "styles+xml"
    overrides = "".join(f'<Override PartName="/{name}" ContentType="{value}"/>' for name, value in types.items())
    parts["[Content_Types].xml"] = (
        f'<Types xmlns="{OFFICE}/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        f'<Default Extension="xml" ContentType="application/xml"/>{overrides}</Types>')
    return archive(parts)


def shape(text, kind="body"):
    return f"""<p:sp><p:nvSpPr><p:nvPr><p:ph type="{kind}"/></p:nvPr></p:nvSpPr>
      <p:txBody><a:p><a:r><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>"""


def pptx():
    order = (3, 1, 2)
    ids = "".join(f'<p:sldId id="{256 + i}" r:id="ref{i}"/>' for i in order)
    parts = {
        "ppt/presentation.xml": f'<p:presentation {PPT}><p:sldIdLst>{ids}</p:sldIdLst></p:presentation>',
        "ppt/_rels/presentation.xml.rels": relationships(
            *((f"ref{i}", "slide", f"slides/slide{i}.xml") for i in (1, 2, 3))),
        "ppt/slides/_rels/slide3.xml.rels": relationships(("n", "notesSlide", "../notesSlides/notesSlide7.xml")),
        "ppt/notesSlides/notesSlide7.xml": f"""<p:notes {PPT}><p:cSld><p:spTree>
          {shape("注意极限存在的条件")}{shape("999", "sldNum")}</p:spTree></p:cSld></p:notes>""",
    }
    table = """<p:graphicFrame><a:graphic><a:graphicData><a:tbl>
      <a:tr><a:tc><a:txBody><a:p><a:r><a:t>变量</a:t></a:r></a:p></a:txBody></a:tc>
      <a:tc><a:txBody><a:p><a:r><a:t>取值</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
      <a:tr><a:tc><a:txBody><a:p><a:r><a:t>x</a:t></a:r></a:p></a:txBody></a:tc>
      <a:tc><a:txBody><a:p><a:r><a:t>42</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
      </a:tbl></a:graphicData></a:graphic></p:graphicFrame>"""
    bullet = """<p:grpSp><p:grpSp><p:sp><p:txBody><a:p><a:pPr><a:buChar char="•"/></a:pPr>
      <a:r><a:t>左右</a:t></a:r><a:r><a:t>极限</a:t></a:r><a:br/><a:r><a:t>必须相等</a:t></a:r>
      </a:p></p:txBody></p:sp></p:grpSp></p:grpSp>"""
    for i, content in enumerate([
        shape("连续性判别", "title") + shape("高频考点：必背简答题，注意采分点与易错点。" * 6),
        shape("课后习题", "subTitle") + shape("独立完成练习"),
        shape("课程提纲", "subTitle") + shape("极限运算", "ctrTitle") + bullet + table,
    ], 1):
        parts[f"ppt/slides/slide{i}.xml"] = f'<p:sld {PPT}><p:cSld><p:spTree>{content}</p:spTree></p:cSld></p:sld>'
    return office_file(parts, "ppt/presentation.xml", PPT_MIME)


def docx():
    styles = f"""<w:styles {WORD}>
      <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
      <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>
      <w:style w:type="paragraph" w:styleId="local"><w:name w:val="标题 3"/></w:style>
    </w:styles>"""
    document = f"""<w:document {WORD}><w:body>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>微分学</w:t></w:r></w:p>
      <w:p><w:r><w:t>微分的定义</w:t><w:tab/><w:t>性质</w:t><w:br/><w:t>几何解释</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>求导法则</w:t></w:r></w:p>
      <w:p><w:r><w:t>{"中值定理与公式，函数在闭区间连续，在开区间内可导。" * 5}</w:t></w:r>
        <m:oMath><m:r><m:t>f'(x)=2x</m:t></m:r></m:oMath></w:p>
      <w:tbl><w:tr><w:tc><w:p><w:r><w:t>函数</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>导数</w:t></w:r></w:p></w:tc></w:tr>
      <w:tr><w:tc><w:p><w:r><w:t>x²</w:t></w:r></w:p></w:tc>
      <w:tc><w:p><w:r><w:t>2x</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
      <w:p><w:pPr><w:pStyle w:val="local"/></w:pPr><w:r><w:t>例题</w:t></w:r></w:p>
    </w:body></w:document>"""
    return office_file({"word/styles.xml": styles, "word/document.xml": document}, "word/document.xml", DOC_MIME)


def upload(client, cid, name, data, status=200):
    url = f"/api/courses/{cid}/textbooks" if cid else UPLOAD
    response = client.post(url, files={"file": (name, data, "application/octet-stream")})
    assert response.status_code == status, response.text
    return response.json()


def excerpt(client, book, start=1, end=99, status=200):
    result = client.get(f"/api/textbooks/{book['id']}/excerpt", params={"start_page": start, "end_page": end})
    assert result.status_code == status, result.text
    return result.json()


def relay(client, url, **params):
    response = client.post(url, json={"provider": "manual_relay", **params})
    assert response.is_success, response.text
    return response.json()["prompt_bundle"]


def test_upload_and_parse_pptx_with_order_tables_and_notes(client, cid):
    data = pptx()
    book = upload(client, cid, "课件.PPTX", data)
    assert book["file_type"] == "pptx" and book["file_ext"] == ".pptx"
    assert book["page_count"] == 3 and book["has_text_layer"] is True and not book["can_inline_preview"]
    assert [(t["title"], t["page"]) for t in book["toc"]] == [("极限运算", 1), ("连续性判别", 2), ("课后习题", 3)]
    text = excerpt(client, book, 1, 1)["text"]
    assert "左右极限\n必须相等" in text and text.count("极限运算") == 1
    assert "| 变量 | 取值 |\n| --- | --- |\n| x | 42 |" in text
    assert "[演讲者备注]\n注意极限存在的条件" in text and "999" not in text
    assert "连续性判别" not in text and "课程提纲" in text
    response = client.get(book["file_url"])
    assert response.content == data and response.headers["content-type"] == PPT_MIME
    assert response.headers["content-disposition"].startswith("attachment")
    assert client.get(f"/api/courses/{cid}").json()["textbooks"][0] == book
    excerpt(client, book, 4, 5, 422)


def test_upload_and_parse_docx_headings_omml_and_tables(client, cid):
    book = upload(client, cid, "讲义.docx", docx())
    assert book["file_type"] == "docx" and book["page_count"] == 2
    assert [(t["title"], t["level"], t["page"]) for t in book["toc"]] == [
        ("微分学", 1, 1), ("求导法则", 2, 2), ("例题", 3, 2)]
    assert "微分的定义\t性质\n几何解释" in excerpt(client, book, 1, 1)["text"]
    result = excerpt(client, book, 2)
    assert result["end_page"] == 2 and not result["truncated"]
    text = result["text"]
    assert text.index("f'(x)=2x") < text.index("| 函数 | 导数 |\n| --- | --- |\n| x² | 2x |") < text.index("例题")
    assert client.get(book["file_url"]).headers["content-type"] == DOC_MIME


def test_upload_markdown_gb18030_txt_code_and_reject_legacy_office(client, cid):
    md = "# 开场\n```python\n# 假标题\n```\n## 实验\n~~~\n## 普通代码\n~~~\n### 小结"
    book = upload(client, cid, "笔记.md", md.encode("utf-8-sig"))
    assert book["file_type"] == "markdown"
    assert [(t["title"], t["page"]) for t in book["toc"]] == [("开场", 1), ("实验", 2), ("小结", 2)]
    assert client.get(book["file_url"]).headers["content-type"] == "text/markdown; charset=utf-8"
    txt = "第一章 历史\n复习资料\n一、背景\n考点2：起因\nChapter 3 Overview"
    book = upload(client, cid, "提纲.txt", txt.encode("gb18030"))
    assert book["file_type"] == "text" and len(book["toc"]) == 4
    assert "复习资料" in excerpt(client, book)["text"]
    code = "def solve():\n    def nested(): pass\n" + "# filler\n" * 118 + "class Model:\n    pass\n"
    book = upload(client, cid, "example.py", code.encode())
    assert book["file_type"] == "code" and book["page_count"] == 2
    assert [(t["title"], t["page"]) for t in book["toc"]] == [("def solve():", 1), ("class Model:", 2)]
    text = excerpt(client, book)["text"]
    assert "L1–L120\n```python\ndef solve()" in text and "L121–L122\n```python\nclass Model:" in text
    for ext in (".ppt", ".DOC", ".xls"):
        assert "另存为" in upload(client, cid, "old" + ext, b"bad", 400)["detail"]
    for name, data in [("x.exe", b"bad"), ("x.pptx", b"PK\x03\x04damaged"), ("x.js", b"bad\x00data"),
                       ("x.docx", archive({})), ("x.pptx", archive({"ppt/presentation.xml": "<bad>"}))]:
        upload(client, cid, name, data, 400)


def test_ai_plan_handout_flashcards_and_search_with_pptx_and_docx(client, cid, tmp_path):
    cases = [
        ("pptx", pptx(), "连续性判别", "注意采分点", "exam_key_points"),
        ("docx", docx(), "求导法则", "f'(x)=2x", "formulas_theorems"),
    ]
    prefix = f"/api/ai/courses/{cid}"
    saved = []
    for kind, data, topic, phrase, focus in cases:
        name = f"资料.{kind}"
        book = upload(client, cid, name, data)
        prompt = relay(client, prefix + "/generate-handout", textbook_id=book["id"], topic=topic)
        material = extract_json_block(prompt.split("学习材料：", 1)[1])["textbook_material"]
        assert material["page_range"] == "P2–P2" and phrase in material["excerpt"]
        analysis = client.get(f"/api/flashcards/textbooks/{book['id']}/analyze").json()
        assert analysis["file_type"] == kind and analysis["suggested_focus"] == focus
        assert analysis["sections"][1]["title"] == topic and analysis["sections"][1]["start_page"] == 2
        args = dict(course_id=cid, source_kind="textbook", textbook_id=book["id"])
        assert phrase in relay(client, GENERATE, **args)
        assert phrase in relay(client, GENERATE, **args, auto_analyze=False, start_page=2, end_page=2)
        direct = upload(client, None, name, data)
        for key in ("file_type", "sections", "key_signals", "suggested_focus", "total_chars", "recommended_count"):
            assert direct[key] == analysis[key]
        token = direct["pdf_token"]
        assert token.endswith("." + kind) and (tmp_path / "flashcard_pdfs" / token).is_file()
        args = dict(course_id=cid, source_kind="pdf_document", pdf_token=token, focus_mode=focus)
        assert phrase in relay(client, GENERATE, **args)
        assert phrase not in relay(client, GENERATE, **args, start_page=1, end_page=1)
        answer = {"flashcards": [{"front_md": topic, "back_md": phrase}]}
        response = client.post(GENERATE, json={**args, "provider": "manual_relay", "relay_response": json.dumps(answer)})
        assert response.is_success, response.text
        saved.append(response.json()["flashcards"][0]["id"])
        assert client.delete("/api/flashcards/pdf/" + token).json()["deleted"]
        assert not (tmp_path / "flashcard_pdfs" / token).exists()
    assert {card["id"] for card in client.get("/api/flashcards").json()} == set(saved)
    upload(client, cid, "补充.txt", "没有目录的补充学习材料".encode())
    prompt = relay(client, prefix + "/generate-plan")
    assert "连续性判别 (P2)" in prompt and "求导法则 (P2)" in prompt and "没有目录的补充学习材料" in prompt
    items = client.get("/api/search", params={"q": "连续性判别", "types": "textbook"}).json()["items"]
    assert items[0]["snippet"] == "目录命中：连续性判别 (P2)"


def test_backup_roundtrip_with_pptx_and_docx_materials_and_zip_bomb_guard(client, cid):
    books = [upload(client, cid, "slides.pptx", pptx()), upload(client, cid, "notes.docx", docx())]
    url = "/api/system/backup/"
    backup = client.get(url + "export").json()
    assert backup["counts"]["textbooks"] == 2
    assert client.post(url + "preview", json={"backup": backup}).json()["valid"]
    payload = {"backup": backup, "mode": "replace"}
    restored = client.post(url + "import", json=payload).json()
    assert restored["imported"]["textbooks"] == 2
    assert all(excerpt(client, book)["text"] for book in books)
    for unsafe in ("bad.exe", "../escape.md", r"..\escape.txt", ".hidden.py", "x:stream.pdf", "a\x00.docx"):
        backup["tables"]["textbooks"][0]["stored_filename"] = unsafe
        assert client.post(url + "preview", json={"backup": backup}).status_code == 422
        assert client.post(url + "import", json=payload).status_code == 422
    oversized = archive({"word/document.xml": b" " * (parser.MAX_XML_ENTRY_BYTES + 1)})
    assert upload(client, cid, "large.docx", oversized, 400)["detail"] == "文件内容异常或过大，无法解析"


def test_xml_stream_limit_cumulative_budget_and_invalid_documents(monkeypatch):
    styles = f"<w:styles {WORD}/>"
    empty = f"<w:document {WORD}><w:body/></w:document>"
    parts = {"word/styles.xml": styles, "word/document.xml": empty}
    with pytest.raises(HTTPException, match="Word 文档不包含"):
        parser.parse_material_bytes(archive(parts), "empty.docx")
    with monkeypatch.context() as patch:
        patch.setattr(parser, "MAX_TOTAL_XML_BYTES", len(styles) + len(empty) - 1)
        with pytest.raises(HTTPException, match="异常或过大"):
            parser.parse_material_bytes(archive(parts), "large.docx")

    archive_data = archive(parts)

    def oversized_stream(self, info, *args, **kwargs):
        return BytesIO(b" " * 256)

    with monkeypatch.context() as patch:
        patch.setattr(parser, "MAX_XML_ENTRY_BYTES", 255)
        patch.setattr(ZipFile, "open", oversized_stream)
        with pytest.raises(HTTPException, match="异常或过大"):
            parser.parse_material_bytes(archive_data, "large.docx")

    xml = '<!DOCTYPE document [<!ENTITY x "test">]>' + empty
    with pytest.raises(HTTPException, match="异常或过大"):
        parser.parse_material_bytes(archive({"word/document.xml": xml.encode("utf-16")}), "bad.docx")
    with pytest.raises(HTTPException, match="无效的 PPTX"):
        parser.parse_material_bytes(archive({"ppt/presentation.xml": "<presentation/>"}), "empty.pptx")


def test_image_only_pptx_numeric_fallback_and_token_cleanup(client, cid, tmp_path):
    parts = {"ppt/presentation.xml": f"<p:presentation {PPT}/>",
             "ppt/slides/slide10.xml": f"<p:sld {PPT}>{shape('末尾', 'title')}</p:sld>",
             "ppt/slides/slide2.xml": f"<p:sld {PPT}><p:pic/></p:sld>"}
    data = archive(parts)
    book = upload(client, cid, "扫描.pptx", data)
    assert book["has_text_layer"] is False and book["toc"][0]["page"] == 2
    assert "导出为 PDF" in excerpt(client, book, 1, 1, 422)["detail"]
    directory = tmp_path / "flashcard_pdfs"
    stale = directory / ("a" * 32 + ".docx")
    stale.write_bytes(b"old")
    os.utime(stale, (1, 1))
    direct = upload(client, None, "image.pptx", data)
    assert not stale.exists()
    assert "导出为 PDF" in direct["suggested_focus_reason"]
    for args in ({}, {"start_page": 1, "end_page": 1}):
        result = client.post(GENERATE, json={"course_id": cid, "source_kind": "pdf_document",
                                              "pdf_token": direct["pdf_token"], **args})
        assert result.status_code == 422 and "导出为 PDF" in result.json()["detail"]
    for token in ("a" * 32 + ".exe", "%2E%2E%2Fevil.pdf"):
        assert client.delete("/api/flashcards/pdf/" + token).status_code == 400


def test_pagination_density_and_supported_code_extensions(tmp_path):
    for ext, lang in parser.CODE_EXTENSIONS.items():
        assert parser.classify_extension(ext.upper()) == (ext, "code", "text/plain; charset=utf-8")
        parsed = parser.parse_material_bytes(b"example", "file" + ext)
        assert f"```{lang}\nexample\n```" in parsed["pages"][0]["text"]
    path = tmp_path / "long.markdown"
    path.write_text("# 引言\n" + "a" * 4100 + "\n## 考点\n高频考点必考易错重点", encoding="utf-8")
    parsed = parser.parse_material_path(path, "测试")
    assert parsed["toc"][-1]["page"] == parsed["page_count"] and parsed["page_count"] >= 4
    result, images, warnings = extract_smart_pdf_material(path, "测试", focus_mode="exam_key_points", max_chars=25)
    assert result["truncated"] and warnings and not images and "考点" in result["text"]
    assert len(result["text"]) <= 25
    excerpt_result = parser.extract_material_excerpt(path, "测试", 1, 99, max_chars=40)
    assert len(excerpt_result["text"]) == 40 and excerpt_result["truncated"]
    path.write_text("\n".join(f"# Title {n}" for n in range(25)), encoding="utf-8")
    assert parser.extract_material_excerpt(path, "测试", 21, 99)["end_page"] == 25


def test_pdf_download_and_text_material_routes(client, cid):
    with pymupdf.open() as doc:
        doc.new_page()
        book = upload(client, cid, "review.pdf", doc.tobytes())
    assert book["can_inline_preview"] and book["file_ext"] == ".pdf" and book["file_type"] == "pdf"
    assert client.get(book["file_url"]).headers["content-disposition"].startswith("inline")
    assert client.get(book["file_url"] + "?download=true").headers["content-disposition"].startswith("attachment")
    md = "\n".join(f"# Section {i}\nLesson {i}" for i in range(1, 26)).encode()
    book = upload(client, cid, "book.markdown", md)
    result = excerpt(client, book, 2, 25)
    assert result["end_page"] == 21 and "Lesson 21" in result["text"] and "Lesson 22" not in result["text"]
    for name, data, phrase in [("notes.markdown", md, "Lesson 25"),
                               ("data.txt", "中文资料".encode("gb18030"), "中文资料"),
                               ("app.ts", b"export function add() {}", "function add")]:
        info = upload(client, None, name, data)
        prompt = relay(client, GENERATE, course_id=cid, source_kind="pdf_document", pdf_token=info["pdf_token"])
        assert phrase in prompt
        assert client.delete("/api/flashcards/pdf/" + info["pdf_token"]).json()["deleted"]


def test_word_outline_styles_and_long_paragraphs():
    parts = {
        "word/styles.xml": f"""<w:styles {WORD}><w:style w:styleId="custom">
          <w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style></w:styles>""",
        "word/document.xml": f"""<w:document {WORD}><w:body>
          <w:p><w:r><w:t>{"甲" * 3601}</w:t></w:r></w:p>
          <w:p><w:pPr><w:pStyle w:val="custom"/></w:pPr><w:r><w:t>第二部分</w:t></w:r></w:p>
          <w:p><w:pPr><w:outlineLvl w:val="2"/></w:pPr><w:r><w:t>小标题</w:t></w:r></w:p>
          <w:p><m:oMathPara><m:oMath><m:r><m:t>y=3x</m:t></m:r></m:oMath></m:oMathPara></w:p>
          <w:p><w:pPr><w:pStyle w:val="1"/></w:pPr><w:r><w:t>下一章</w:t></w:r></w:p>
        </w:body></w:document>""",
    }
    parsed = parser.parse_material_bytes(archive(parts), "notes.docx")
    assert [(t["level"], t["page"]) for t in parsed["toc"]] == [(2, 4), (3, 4), (1, 5)]
    assert "y=3x" in parsed["pages"][3]["text"]
