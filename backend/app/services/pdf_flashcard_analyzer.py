"""Local material analysis and page selection for flashcard generation."""

import re
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

import pymupdf
from fastapi import HTTPException

from ..providers.base import ImageAttachment
from .document_parser import (
    ALLOWED_MATERIAL_EXTENSIONS, PPTX_SCAN_HINT, TEXT_HEADING, classify_extension,
    extract_material_excerpt, is_allowed_stored_filename, parse_material_path,
)
from .textbook_service import (
    MAX_SCAN_EXCERPT_PAGES, MIN_EXCERPT_TEXT_CHARS, extract_textbook_excerpt, read_pdf_toc,
)

MAX_FLASHCARD_PDF_SIZE = 50 * 1024 * 1024
MATERIAL_TOKEN_PATTERN = re.compile(r"^[a-f0-9]{32}\.[a-z0-9]{1,10}$")
PDF_TOKEN_PATTERN = MATERIAL_TOKEN_PATTERN
MAX_SECTIONS = 40
_MIN_TEXT_CHARS = 80
_PATTERNS = {
    "formula_hits": re.compile(
        r"[=∫∑∏∂∇≤≥≠≈∞∀∃∈→⇒√]|\b(?:lim|sin|cos|tan|ln|log|exp|max|min|det|rank|dx|dy|dt)\b"
        r"|[A-Za-z]'?\([A-Za-z]\)", re.I),
    "theorem_hits": re.compile(
        r"定理|定义|推论|引理|公式|性质|法则|定律|方程|判别法|公理|命题|Theorem|Definition|Lemma|Formula", re.I),
    "exam_point_hits": re.compile(r"考点|重点|必背|高频|真题|易错|采分点|简答|论述|名词解释|考纲|必考|常考|题型|押题"),
    "concept_hits": re.compile(
        r"原则|意义|特征|特点|本质|阶段|历史|时期|主要内容|基本观点|区别|联系|制度|机制|分类|作用|背景|影响|原因|条件|构成|表现|基本路线|思想|理论"),
}
_REASONS = {
    "formulas_theorems": "公式和定理比较集中，建议一起练习结论、成立条件和常见变形。",
    "memorization": "材料里有不少概念和分条要点，适合用关键词挖空来巩固记忆。",
    "exam_key_points": "发现了多处考点标记，建议优先练习高频设问、采分点和易错点。",
    "balanced": "建议兼顾核心概念、解题思路和易错点，先建立整体理解。",
}


def is_valid_material_token(token: str) -> bool:
    return bool(MATERIAL_TOKEN_PATTERN.fullmatch(token) and Path(token).suffix.lower() in ALLOWED_MATERIAL_EXTENSIONS)


def resolve_pdf_path(directory: Path, filename: str) -> Path:
    root = directory.resolve()
    path = root / filename
    if not is_allowed_stored_filename(filename) or path.is_symlink() or not path.resolve().is_relative_to(root):
        raise HTTPException(404, "找不到指定的资料文件")
    return path


@contextmanager
def _open_pdf(path: Path):
    if not path.is_file():
        raise HTTPException(404, "找不到指定的 PDF 文件")
    try:
        with pymupdf.open(path) as doc:
            if not doc.is_pdf or doc.needs_pass or not len(doc):
                raise HTTPException(400, "请提供未加密且包含页面的有效 PDF 文件")
            yield doc
    except (RuntimeError, ValueError, IndexError):
        raise HTTPException(400, "无法解析 PDF，请确认文件没有损坏") from None


@dataclass
class _Page:
    number: int
    text: str
    chars: int
    signals: dict[str, int]


def _read_page_text(number: int, text: str) -> _Page:
    text = text.strip()
    signals = {key: sum(1 for _ in pattern.finditer(text)) for key, pattern in _PATTERNS.items()}
    return _Page(number, text, len("".join(text.split())), signals)


def _signals(pages: list[_Page]) -> dict[str, int]:
    return {key: sum(page.signals[key] for page in pages) for key in _PATTERNS}


def _focus(formula_hits, theorem_hits, exam_point_hits, concept_hits) -> str:
    if exam_point_hits >= 4 and exam_point_hits * 2 >= theorem_hits and exam_point_hits * 3 >= formula_hits:
        return "exam_key_points"
    if (formula_hits + theorem_hits * 3 >= max(8, concept_hits * 2)
            and (theorem_hits >= 2 or formula_hits >= 6)):
        return "formulas_theorems"
    if concept_hits >= max(4, theorem_hits * 2) and concept_hits >= formula_hits:
        return "memorization"
    return "balanced"


def _ranges(toc, pages, count, has_text):
    entries = [entry for entry in toc if entry.get("level", 1) <= 2] or toc
    starts = [(max(1, min(count, entry["page"])), entry["title"].strip())
              for entry in entries if entry.get("title", "").strip()]
    if not starts and has_text:
        seen = set()
        for page in pages:
            for line in page.text.splitlines()[:18]:
                match = TEXT_HEADING.match(line.strip())
                if match and (heading := match.group().strip()) not in seen:
                    starts.append((page.number, heading))
                    seen.add(heading)
                    break
        if len(starts) < 2:
            starts = []
    if starts:
        starts.sort(key=lambda item: item[0])
        for i, (start, title) in enumerate(starts[:MAX_SECTIONS]):
            next_page = next((p for p, _ in starts[i + 1:] if p > start), count + 1)
            yield title, start, next_page - 1
    elif count <= MAX_SCAN_EXCERPT_PAGES:
        yield "全文内容", 1, count
    else:
        for start in range(1, min(count, 6 * MAX_SECTIONS) + 1, 6):
            end = min(start + 5, count)
            yield f"第 {start}–{end} 页", start, end


def _highlights(pages):
    phrases = []
    for page in pages:
        for phrase in re.split(r"[\n。；，,;！？]+", page.text):
            phrase = " ".join(phrase.split())
            if len(phrase) < 2 or not any(pattern.search(phrase) for pattern in _PATTERNS.values()):
                continue
            if phrase[:32] not in phrases:
                phrases.append(phrase[:32])
                if len(phrases) == 4:
                    return phrases
    return phrases


def _sections(toc, pages, count, has_text):
    sections = []
    for index, (title, start, end) in enumerate(_ranges(toc, pages, count, has_text)):
        subset = [page for page in pages if start <= page.number <= end]
        chars = sum(page.chars for page in subset)
        signals = _signals(subset)
        density = sum(signals.values()) / max(_MIN_TEXT_CHARS, chars)
        preview = " ".join(p.text[:150] for p in subset if p.text)
        sections.append({
            "index": index, "title": title, "start_page": start, "end_page": end,
            "page_span": end - start + 1, "char_count": chars, "priority_score": density,
            "detected_focus": _focus(**signals) if has_text else "balanced",
            "highlights": _highlights(subset), "preview": " ".join(preview.split())[:100],
        })
    peak = max(section["priority_score"] for section in sections) or 1
    for section in sections:
        section["priority_score"] = round(100 * section["priority_score"] / peak)
    return sections


def _recommended_count(chars, pages):
    if chars < 2500 or pages <= 4:
        return 8
    if chars < 8000 or pages <= 12:
        return 12
    return 15 if chars < 20000 else 20


def analyze_pdf_for_flashcards(path: Path, title: str, toc: list[dict] | None = None) -> dict:
    _, file_type, _ = classify_extension(path.name)
    if file_type == "pdf":
        with _open_pdf(path) as doc:
            count = len(doc)
            if toc is None:
                toc = read_pdf_toc(doc)
            numbers = range(1, count + 1) if count <= 120 else [1 + round(i * (count - 1) / 79) for i in range(80)]
            pages = [_read_page_text(n, doc[n - 1].get_text("text") or "") for n in numbers]
        has_text = sum(page.chars for page in pages) >= _MIN_TEXT_CHARS
    else:
        parsed = parse_material_path(path, title)
        count = parsed["page_count"]
        has_text = parsed["has_text_layer"]
        if toc is None:
            toc = parsed["toc"]
        pages = [_read_page_text(p["number"], p["text"]) for p in parsed["pages"]]

    chars = sum(page.chars for page in pages)
    signals = _signals(pages)
    focus = _focus(**signals) if has_text else "balanced"
    reason = _REASONS[focus]
    if not has_text:
        reason = PPTX_SCAN_HINT if file_type == "pptx" else (
            f"这是扫描版 PDF，将渲染为高清图片交给识图引擎提炼，每次最多处理 {MAX_SCAN_EXCERPT_PAGES} 页。")
    return {
        "file_type": file_type,
        "title": title, "page_count": count, "has_text_layer": has_text, "toc": toc,
        "suggested_focus": focus, "suggested_focus_reason": reason,
        "recommended_count": _recommended_count(chars, count), "total_chars": chars,
        "key_signals": signals, "sections": _sections(toc, pages, count, has_text),
    }


def _density(page: _Page, focus_mode: str) -> float:
    hits = page.signals
    if focus_mode == "formulas_theorems":
        score = hits["theorem_hits"] * 4 + hits["formula_hits"] * 2
    elif focus_mode == "memorization":
        score = hits["concept_hits"] * 4 + hits["exam_point_hits"] * 2
    elif focus_mode == "exam_key_points":
        score = hits["exam_point_hits"] * 5 + hits["theorem_hits"] * 2 + hits["concept_hits"] * 2
    else:
        score = sum(hits.values())
    return score / max(page.chars, _MIN_TEXT_CHARS)


def _auto_text_from_pages(count, read_text, title, focus_mode, max_chars, min_chars):
    # Keep just scores and page numbers once the document outgrows the prompt.
    ranking = []
    blocks = {}
    used = chars = 0
    for number in range(1, count + 1):
        page = _read_page_text(number, read_text(number))
        if not page.chars:
            continue
        chars += page.chars
        ranking.append((_density(page, focus_mode), number))
        if used <= max_chars:
            block = f"--- 第 {number} 页 ---\n{page.text}"
            used += len(block) + (2 if blocks else 0)
            if used <= max_chars:
                blocks[number] = block
    if chars < min_chars:
        return None

    warnings = []
    truncated = used > max_chars
    start, end = 1, count
    if truncated:
        blocks.clear()
        remaining = max_chars
        for _, number in sorted(ranking, key=lambda item: -item[0]):
            header = f"--- 第 {number} 页 ---\n"
            if blocks:
                remaining -= 2
            if remaining <= len(header):
                break
            text = read_text(number).strip()
            blocks[number] = (header + text)[:remaining]
            remaining -= len(blocks[number])
        if not blocks:
            raise HTTPException(422, "摘录字数上限太小，无法容纳页码和正文。")
        start, end = min(blocks), max(blocks)
        warnings.append(f"《{title}》共 {count} 页，已按重点密度自动选取 {len(blocks)} 页高价值内容"
                        f"（覆盖 P{start}–P{end}）。")
    return {
        "mode": "text", "title": title, "page_count": count, "start_page": start, "end_page": end,
        "text": "\n\n".join(blocks[n] for n in sorted(blocks)), "truncated": truncated,
        "selected_pages": sorted(blocks),
    }, [], warnings


def extract_smart_pdf_material(
    path: Path, title: str, *, start_page: int | None = None, end_page: int | None = None,
    focus_mode: str = "balanced", section_title: str | None = None, max_chars: int = 18000,
) -> tuple[dict, list[ImageAttachment], list[str]]:
    context = {"focus_mode": focus_mode, "section_title": section_title}
    auto = start_page is None and end_page is None
    if path.suffix.lower() != ".pdf":
        if auto:
            parsed = parse_material_path(path, title)
            if not parsed["has_text_layer"]:
                raise HTTPException(422, PPTX_SCAN_HINT)
            material, images, warnings = _auto_text_from_pages(
                parsed["page_count"], lambda n: parsed["pages"][n - 1]["text"],
                title, focus_mode, max_chars, min_chars=1,
            )
        else:
            start = start_page if start_page is not None else max(1, end_page - 7)
            end = end_page if end_page is not None else start + 7
            material = extract_material_excerpt(path, title, start, end, max_chars=max_chars)
            images = material.pop("images")
            warnings = [f"《{title}》所选页码内容较长，已截取部分内容生成闪卡。"] if material["truncated"] else []
        return {**material, **context}, images, warnings

    with _open_pdf(path) as doc:
        count = len(doc)
        if auto:
            result = _auto_text_from_pages(
                count, lambda n: doc[n - 1].get_text("text") or "",
                title, focus_mode, max_chars, min_chars=_MIN_TEXT_CHARS,
            )
            if result is not None:
                material, images, warnings = result
                return {**material, **context}, images, warnings
            if count > MAX_SCAN_EXCERPT_PAGES:
                raise HTTPException(422, f"扫描版 PDF 共 {count} 页，请先选择一个 ≤ {MAX_SCAN_EXCERPT_PAGES} 页的章节或手动填写页码范围。")
            context["has_page_content"] = any(page.get_contents() for page in doc)
            start_page, end_page = 1, count
        elif start_page is None:
            start_page = max(1, min(end_page, count) - MAX_SCAN_EXCERPT_PAGES + 1)
        elif end_page is None:
            end_page = min(count, start_page + MAX_SCAN_EXCERPT_PAGES - 1)

    material = extract_textbook_excerpt(
        path, title, start_page, end_page, allow_scan_images=True, max_chars=max_chars,
        min_text_chars=_MIN_TEXT_CHARS if auto else MIN_EXCERPT_TEXT_CHARS,
    )
    images = material.pop("images")
    warnings = []
    if auto:
        warnings.append(f"已自动读取扫描版《{title}》全部 {count} 页图像交由识图引擎提炼。")
    elif material["truncated"]:
        warnings.append(f"《{title}》所选页码内容较长，已截取部分内容生成闪卡。")
    return {**material, **context}, images, warnings
