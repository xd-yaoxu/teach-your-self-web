"""Local study material parsing. Office packages are read in memory, never extracted."""

import posixpath
import re
import zipfile
import zlib
from contextlib import contextmanager
from io import BytesIO, StringIO
from itertools import islice
from pathlib import Path
from xml.etree import ElementTree as ET

from fastapi import HTTPException

CODE_EXTENSIONS = {
    ".py": "python", ".c": "c", ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp",
    ".h": "c", ".hpp": "cpp", ".java": "java", ".js": "javascript", ".jsx": "jsx",
    ".ts": "typescript", ".tsx": "tsx", ".go": "go", ".rs": "rust",
    ".sql": "sql", ".json": "json", ".yaml": "yaml", ".yml": "yaml",
    ".sh": "bash", ".css": "css", ".html": "html",
}
LEGACY_OFFICE_EXTENSIONS = {".ppt", ".doc", ".xls"}
_PLAIN = "text/plain; charset=utf-8"
_FORMATS = {
    ".pdf": ("pdf", "application/pdf"),
    ".pptx": ("pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    ".docx": ("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    ".md": ("markdown", "text/markdown; charset=utf-8"),
    ".markdown": ("markdown", "text/markdown; charset=utf-8"),
    ".txt": ("text", _PLAIN),
    **{ext: ("code", _PLAIN) for ext in CODE_EXTENSIONS},
}
ALLOWED_MATERIAL_EXTENSIONS = set(_FORMATS)
MAX_XML_ENTRY_BYTES = 20 * 1024 * 1024
MAX_TOTAL_XML_BYTES = 50 * 1024 * 1024
_XML_ERROR = "文件内容异常或过大，无法解析"
PPTX_SCAN_HINT = "这份 PPTX 所选页面几乎没有文字层（可能全是截图），建议在 Office/WPS 中导出为 PDF 后上传以启用识图功能。"
TEXT_HEADING = re.compile(
    r"^(?:第[一二三四五六七八九十百0-9]+(?:单元|[章节讲篇课])\s*.{0,40}"
    r"|[一二三四五六七八九十]+[、.．]\s*.{1,36}"
    r"|(?:考点|专题|模块|部分|Part|Chapter)\s*[一二三四五六七八九十0-9]+[:：、.\s-]*.{0,36})", re.I)


def classify_extension(filename_or_ext: str) -> tuple[str, str, str]:
    name = filename_or_ext.lower()
    ext = name if name.startswith(".") and name.count(".") == 1 else Path(name).suffix
    if ext in LEGACY_OFFICE_EXTENSIONS:
        raise HTTPException(400, "暂不支持旧版二进制 Office 文件（.ppt/.doc），请在 WPS 或 Office 中另存为 .pptx / .docx 或 PDF 后再上传。")
    if ext not in _FORMATS:
        raise HTTPException(400, "暂不支持该文件格式。支持 PDF、PPTX、DOCX、Markdown、TXT 及常见代码文件。")
    return ext, *_FORMATS[ext]


def is_allowed_stored_filename(filename: str) -> bool:
    return (isinstance(filename, str) and not filename.startswith(".")
            and not re.search(r"[/\\:\x00]", filename)
            and Path(filename).suffix.lower() in ALLOWED_MATERIAL_EXTENSIONS)


def _document(kind, pages, toc, has_text=True):
    return {"file_type": kind, "page_count": len(pages), "pages": pages,
            "toc": toc, "has_text_layer": has_text}


class _NoDTD(ET.TreeBuilder):
    def doctype(self, name, pubid, system):
        raise ET.ParseError("DOCTYPE is not allowed")


class _Package:
    def __init__(self, archive: zipfile.ZipFile):
        self.archive = archive
        self.remaining = MAX_TOTAL_XML_BYTES

    def xml(self, name: str) -> ET.Element:
        info = self.archive.getinfo(name)
        limit = min(MAX_XML_ENTRY_BYTES, self.remaining)
        if info.file_size > limit or info.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
            raise HTTPException(400, _XML_ERROR)
        with self.archive.open(info) as stream:
            data = stream.read(limit + 1)
        if len(data) > limit:
            raise HTTPException(400, _XML_ERROR)
        self.remaining -= len(data)
        return ET.fromstring(data, parser=ET.XMLParser(target=_NoDTD()))

    def relationships(self, part: str) -> dict[str, tuple[str, str]] | None:
        directory, name = posixpath.split(part)
        rels = f"{directory}/_rels/{name}.rels"
        if rels not in self.archive.NameToInfo:
            return None
        links = {}
        for rel in self.xml(rels).findall("{*}Relationship"):
            if rel.get("TargetMode") == "External":
                continue
            # Resolve package-relative names only. No filesystem or URL access.
            target = posixpath.normpath(posixpath.join(directory, rel.attrib["Target"])).lstrip("/")
            links[rel.attrib["Id"]] = (target, rel.get("Type", ""))
        return links


@contextmanager
def _package(data_or_path, required: str, kind: str):
    source = BytesIO(data_or_path) if isinstance(data_or_path, bytes) else data_or_path
    try:
        if not zipfile.is_zipfile(source):
            raise HTTPException(400, _XML_ERROR)
        with zipfile.ZipFile(source) as archive:
            if required not in archive.NameToInfo:
                raise HTTPException(400, f"无效的 {kind} 文件")
            yield _Package(archive)
    except (zipfile.BadZipFile, ET.ParseError, zlib.error, ValueError,
            EOFError, RuntimeError, LookupError, OSError):
        raise HTTPException(400, _XML_ERROR) from None


def _table(table: ET.Element) -> str:
    rows = []
    for row in table.findall("{*}tr"):
        cells = [" ".join(_paragraph_text(cell).split()).replace("|", r"\|") for cell in row.findall("{*}tc")]
        if any(cells):
            rows.append(cells)
    if not rows:
        return ""
    rows.insert(1, ["---"] * len(rows[0]))
    return "\n".join("| " + " | ".join(row) + " |" for row in rows)


def _paragraph_text(node: ET.Element) -> str:
    # Both DrawingML and WordprocessingML use t/br. Include OMML math runs as well.
    parts = []
    for item in node.iter():
        tag = item.tag.rsplit("}", 1)[-1]
        if tag == "t":
            parts.append(item.text or "")
        elif tag in ("br", "cr", "p"):
            parts.append("\n")
        elif tag == "tab" and not item.attrib:
            parts.append("\t")
    return "".join(parts).strip()


def _slide_order(package: _Package) -> list[str]:
    presentation = "ppt/presentation.xml"
    root = package.xml(presentation)
    links = package.relationships(presentation)
    if links is None:
        slides = [(int(m[1]), name) for name in package.archive.namelist()
                  if (m := re.fullmatch(r"ppt/slides/slide(\d+)\.xml", name))]
        return [name for _, name in sorted(slides)]
    order = []
    for slide in root.findall("{*}sldIdLst/{*}sldId"):
        rid = next((v for k, v in slide.attrib.items() if k.endswith("}id")), None)
        target, _ = links[rid]
        if not target.startswith("ppt/slides/") or not target.endswith(".xml"):
            raise HTTPException(400, "无效的 PPTX 文件")
        order.append(target)
    return order


def _slide_content(root: ET.Element, *, notes=False) -> tuple[str, str]:
    blocks = []
    title = subtitle = ""
    # Walk groups in document order. A table is one block, not another set of paragraphs.
    pending = [root]
    while pending:
        node = pending.pop()
        tag = node.tag.rsplit("}", 1)[-1]
        if tag == "tbl":
            text = _table(node)
        elif tag in ("sp", "cxnSp"):
            ph = node.find("{*}nvSpPr/{*}nvPr/{*}ph")
            kind = ph.get("type") if ph is not None else None
            if notes and kind == "sldNum":
                continue
            text = _paragraph_text(node)
            if kind in ("title", "ctrTitle") and not title:
                title = text
            elif kind == "subTitle" and not subtitle:
                subtitle = text
        elif tag == "p":
            text = _paragraph_text(node)
        else:
            pending.extend(reversed(node))
            continue
        if text:
            blocks.append(text)
    title = title or subtitle
    if title and not notes:
        blocks = [title, *(block for block in blocks if block != title)]
    return title[:60], "\n".join(blocks)


def _parse_pptx(data_or_path) -> dict:
    pages, toc = [], []
    with _package(data_or_path, "ppt/presentation.xml", "PPTX") as package:
        for number, name in enumerate(_slide_order(package), 1):
            title, text = _slide_content(package.xml(name))
            for target, kind in (package.relationships(name) or {}).values():
                if kind.endswith("/notesSlide") and target.startswith("ppt/notesSlides/"):
                    _, notes = _slide_content(package.xml(target), notes=True)
                    if notes:
                        text = f"{text}\n[演讲者备注]\n{notes}".strip()
                    break
            if title:
                toc.append({"level": 1, "title": title, "page": number})
            pages.append({"number": number, "title": title, "text": text})
    if not pages:
        raise HTTPException(400, "无效的 PPTX 文件")
    chars = sum(len("".join(page["text"].split())) for page in pages)
    return _document("pptx", pages, toc, chars >= 20)


def _paginate(blocks, kind: str, target: int) -> dict:
    """Blocks carry (text, heading level, heading title). Assign TOC pages after breaks."""
    pages, toc = [], []
    lines = []
    used = 0
    title = ""

    def flush():
        nonlocal used, title
        text = "\n".join(lines).strip("\n")
        if text.strip():
            pages.append({"number": len(pages) + 1, "title": title, "text": text})
        lines.clear()
        used, title = 0, ""

    for text, level, heading in blocks:
        if not text.strip() and not lines:
            continue
        if lines and (level in (1, 2) or used + len(text) > target):
            flush()
        if level and heading:
            title = title or heading[:60]
            toc.append({"level": level, "title": heading[:60], "page": len(pages) + 1})
        # Also bound a single unbroken paragraph, e.g. a text export without newlines.
        for offset in range(0, max(1, len(text)), target):
            if offset:
                flush()
            part = text[offset:offset + target]
            lines.append(part)
            used += len(part) + 1
    flush()
    if not pages:
        raise HTTPException(400, "Word 文档不包含可读取的文字内容" if kind == "docx" else "文件不是有效的文本资料")
    return _document(kind, pages, toc)


def _attribute(node, key: str = "val") -> str:
    if node is None:
        return ""
    return next((v for k, v in node.attrib.items() if k.rsplit("}", 1)[-1] == key), "")


def _outline(node):
    value = _attribute(node.find("{*}pPr/{*}outlineLvl"))
    return int(value) + 1 if value in ("0", "1", "2") else None


def _heading_style(name: str):
    match = re.fullmatch(r"(?:(?:heading|标题)\s*)?([123])", name.strip(), re.I)
    return int(match[1]) if match else None


def _word_blocks(body, styles):
    for node in body:
        tag = node.tag.rsplit("}", 1)[-1]
        if tag == "p":
            text = _paragraph_text(node)
            style = _attribute(node.find("{*}pPr/{*}pStyle"))
            level = _outline(node) or styles.get(style) or _heading_style(style)
            if text:
                yield text, level, text
        elif tag == "tbl":
            table = _table(node)
            if table:
                yield table, None, ""


def _parse_docx(data_or_path) -> dict:
    with _package(data_or_path, "word/document.xml", "DOCX") as package:
        styles = {}
        if "word/styles.xml" in package.archive.NameToInfo:
            for style in package.xml("word/styles.xml").findall("{*}style"):
                sid = _attribute(style, "styleId")
                level = _outline(style) or _heading_style(_attribute(style.find("{*}name"))) or _heading_style(sid)
                if sid and level:
                    styles[sid] = level
        body = package.xml("word/document.xml").find("{*}body")
        if body is None:
            raise HTTPException(400, "无效的 DOCX 文件")
        return _paginate(_word_blocks(body, styles), "docx", 1800)


def _decode(data: bytes) -> str:
    if b"\x00" not in data and not data.startswith(b"%PDF-"):
        for encoding in ("utf-8-sig", "utf-8", "gb18030"):
            try:
                text = data.decode(encoding)
                if text.strip():
                    return text
                break
            except UnicodeDecodeError:
                continue
    raise HTTPException(400, "文件不是有效的文本资料")


def _text_blocks(lines, markdown: bool):
    fence = ""
    for raw in lines:
        line = raw.rstrip("\n")
        stripped = line.strip()
        if not markdown:
            match = TEXT_HEADING.match(stripped)
            if match:
                yield line, 1, match.group().strip()
                continue
        elif fence:
            if stripped.startswith(fence) and not stripped.strip(fence[0]):
                fence = ""
        elif marker := re.match(r"^(```+|~~~+)", stripped):
            fence = marker[1]
        elif match := re.match(r"^(#{1,3})[ \t]+(.+)", stripped):
            yield line, len(match[1]), re.sub(r"\s+#+$", "", match[2]).strip()
            continue
        yield line, None, ""


_DECLARATION = re.compile(
    r"^(?:(?:export|default|public|private|protected|static|abstract|final|async|pub|unsafe)\s+)*"
    r"(?:def|class|function|struct|fn|func|interface|impl)\s+\S+")


def _parse_code(lines, language: str) -> dict:
    pages, toc = [], []
    while batch := list(islice(lines, 120)):
        number = len(pages) + 1
        start = len(pages) * 120 + 1
        label = f"L{start}–L{start + len(batch) - 1}"
        for line in batch:
            if _DECLARATION.match(line):
                toc.append({"level": 1, "title": line.strip()[:60], "page": number})
        source = "".join(batch).removesuffix("\n")
        fence = "`" * max(3, 1 + max((len(m[0]) for m in re.finditer(r"`{3,}", source)), default=0))
        text = f"{label}\n{fence}{language}\n{source}\n{fence}"
        pages.append({"number": number, "title": label, "text": text})
    return _document("code", pages, toc)


def _parse(data_or_path, ext, kind):
    if kind == "pptx":
        return _parse_pptx(data_or_path)
    if kind == "docx":
        return _parse_docx(data_or_path)
    data = data_or_path if isinstance(data_or_path, bytes) else data_or_path.read_bytes()
    if kind == "pdf":
        from .textbook_service import parse_textbook_pdf
        return {"file_type": kind, **parse_textbook_pdf(data)}
    with StringIO(_decode(data), newline=None) as lines:
        if kind == "code":
            return _parse_code(lines, CODE_EXTENSIONS[ext])
        markdown = kind == "markdown"
        return _paginate(_text_blocks(lines, markdown), kind, 2000 if markdown else 1800)


def parse_material_bytes(data: bytes, original_name: str) -> dict:
    ext, kind, _ = classify_extension(original_name)
    return _parse(data, ext, kind)


def parse_material_path(path: Path, title: str) -> dict:
    if not path.is_file():
        raise HTTPException(404, f"找不到教材《{title}》的文件")
    ext, kind, _ = classify_extension(path.name)
    return _parse(path, ext, kind)


def extract_material_excerpt(
    path: Path, title: str, start_page: int, end_page: int, *,
    allow_scan_images: bool = True, max_chars: int = 16000, min_text_chars: int = 60,
) -> dict:
    if path.suffix.lower() == ".pdf":
        from .textbook_service import extract_pdf_excerpt
        return extract_pdf_excerpt(path, title, start_page, end_page, allow_scan_images=allow_scan_images,
                                   max_chars=max_chars, min_text_chars=min_text_chars)

    doc = parse_material_path(path, title)
    total = doc["page_count"]
    if not 1 <= start_page <= end_page or start_page > total:
        raise HTTPException(422, f"页码范围无效：教材《{title}》共有 {total} 页")
    end_page = min(end_page, total)
    pages = doc["pages"][start_page - 1:end_page]
    if doc["file_type"] == "pptx" and (not doc["has_text_layer"] or not any(p["text"] for p in pages)):
        raise HTTPException(422, PPTX_SCAN_HINT)
    chunks = []
    truncated = False
    remaining = max_chars
    for page in pages:
        text = page["text"]
        if not text:
            continue
        heading = page["title"]
        suffix = f" · {heading}" if heading and heading not in text else ""
        block = f"--- 第 {page['number']} 页{suffix} ---\n{text}"
        remaining -= 2 if chunks else 0
        if len(block) > remaining:
            if remaining > 0:
                chunks.append(block[:remaining])
            truncated = True
            break
        chunks.append(block)
        remaining -= len(block)
    return {
        "mode": "text", "title": title, "start_page": start_page, "end_page": end_page,
        "page_count": total, "text": "\n\n".join(chunks), "truncated": truncated, "images": [],
    }
