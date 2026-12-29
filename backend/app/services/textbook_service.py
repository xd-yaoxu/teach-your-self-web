import base64
import re
from pathlib import Path

import pymupdf
from fastapi import HTTPException

from ..providers.base import ImageAttachment

MAX_TEXTBOOK_SIZE = 150 * 1024 * 1024  # 150 MB
MAX_TOC_ENTRIES = 400
MAX_SCAN_EXCERPT_PAGES = 8
MAX_SCAN_DIM = 1800
MAX_AUTO_TEXT_SPAN = 18


def parse_textbook_pdf(data: bytes) -> dict:
    if not data.startswith(b"%PDF-"):
        raise HTTPException(400, "教材文件不是有效的 PDF，请检查文件格式")
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception:
        raise HTTPException(400, "无法解析这本 PDF，请确认文件没有损坏") from None

    try:
        if doc.needs_pass:
            raise HTTPException(400, "教材 PDF 已加密，请先取消密码保护后再上传")
        page_count = len(doc)
        if page_count == 0:
            raise HTTPException(400, "教材 PDF 不包含任何页面")

        raw_toc = doc.get_toc(simple=True) or []
        toc = []
        for entry in raw_toc[:MAX_TOC_ENTRIES]:
            if len(entry) < 3:
                continue
            level, title, page = entry[0], str(entry[1] or "").strip(), int(entry[2] or 1)
            if title:
                toc.append({
                    "level": max(1, int(level or 1)),
                    "title": title,
                    "page": max(1, min(page_count, page)),
                })

        # Sample up to 12 pages across the book (preferring pages after cover) to detect text layer.
        start_idx = 1 if page_count > 3 else 0
        step = max(1, (page_count - start_idx) // 12)
        sample_chars = 0
        sampled = 0
        for idx in range(start_idx, page_count, step):
            text = doc[idx].get_text("text") or ""
            sample_chars += len(re.sub(r"\s+", "", text))
            sampled += 1
            if sampled >= 12 or sample_chars >= 150:
                break
        has_text_layer = sample_chars >= 80
        return {"page_count": page_count, "toc": toc, "has_text_layer": has_text_layer}
    finally:
        doc.close()


def _normalize_match_text(text: str) -> str:
    return re.sub(r"[\s·•\-—_:：,，.。()（）【】\[\]第章节讲课]+", "", text).lower()


def locate_pages_by_topic(
    toc: list[dict] | None,
    page_count: int,
    topic: str,
    chapter_title: str | None = None,
) -> tuple[int, int] | None:
    if not toc:
        return None
    targets = [_normalize_match_text(t) for t in (topic, chapter_title or "") if t and _normalize_match_text(t)]
    if not targets:
        return None

    best_idx = None
    best_score = 0
    for idx, entry in enumerate(toc):
        title_norm = _normalize_match_text(str(entry.get("title", "")))
        if not title_norm:
            continue
        score = 0
        for target in targets:
            if target == title_norm:
                score = max(score, 100)
            elif target in title_norm or title_norm in target:
                overlap = min(len(target), len(title_norm))
                if overlap >= 2:
                    score = max(score, 50 + overlap)
            else:
                # Token overlap for multi-word titles
                common = sum(1 for ch in set(target) if ch in title_norm)
                ratio = common / max(len(set(target)), 1)
                if ratio >= 0.65 and common >= 3:
                    score = max(score, int(ratio * 40))
        if score > best_score:
            best_score = score
            best_idx = idx

    if best_idx is None or best_score < 28:
        return None

    entry = toc[best_idx]
    start = max(1, int(entry["page"]))
    level = int(entry.get("level", 1))
    end = page_count
    for next_entry in toc[best_idx + 1:]:
        next_page = int(next_entry["page"])
        if int(next_entry.get("level", 1)) <= level and next_page > start:
            end = next_page - 1
            break
    end = max(start, min(end, start + MAX_AUTO_TEXT_SPAN - 1, page_count))
    return start, end


def build_plan_textbook_context(textbooks: list[dict], textbooks_dir: Path, max_chars: int = 12000) -> tuple[list[dict], list[str]]:
    materials = []
    warnings = []
    budget = max_chars
    for book in textbooks:
        toc = book.get("toc") or []
        entry: dict = {
            "title": book["title"],
            "page_count": book["page_count"],
            "has_text_layer": bool(book.get("has_text_layer")),
            "notes": book.get("notes") or "",
        }
        if toc:
            slim_toc = [
                f"{'  ' * (max(1, int(item.get('level', 1))) - 1)}{item['title']} (P{item['page']})"
                for item in toc[:180]
            ]
            toc_text = "\n".join(slim_toc)
            if len(toc_text) > budget:
                toc_text = toc_text[:budget] + "\n…（后续目录已截断）"
            entry["toc_outline"] = toc_text
            budget = max(0, budget - len(toc_text))
        else:
            path = textbooks_dir / book["stored_filename"]
            excerpt = ""
            if book.get("has_text_layer") and path.is_file() and budget > 300:
                excerpt = _read_text_range(path, 1, min(14, book["page_count"]), min(budget, 4000))[0]
                budget = max(0, budget - len(excerpt))
            if excerpt:
                entry["front_pages_text"] = excerpt
            else:
                warnings.append(f"教材《{book['title']}》无内置书签且缺少文字层，排计划仅能参考书名与补充说明。")
        materials.append(entry)
    return materials, warnings


def _read_text_range(path: Path, start_page: int, end_page: int, max_chars: int) -> tuple[str, bool]:
    doc = pymupdf.open(path)
    try:
        total = len(doc)
        start = max(1, min(start_page, total))
        end = max(start, min(end_page, total))
        chunks = []
        used = 0
        truncated = False
        for pno in range(start, end + 1):
            text = (doc[pno - 1].get_text("text") or "").strip()
            if not text:
                continue
            block = f"--- 第 {pno} 页 ---\n{text}"
            if used + len(block) > max_chars:
                remain = max(0, max_chars - used)
                if remain > 100:
                    chunks.append(block[:remain] + "\n…（后文已截断）")
                truncated = True
                break
            chunks.append(block)
            used += len(block)
        return "\n\n".join(chunks), truncated
    finally:
        doc.close()


def extract_textbook_excerpt(
    path: Path,
    title: str,
    start_page: int,
    end_page: int,
    *,
    allow_scan_images: bool = True,
    max_chars: int = 16000,
) -> dict:
    if not path.is_file():
        raise HTTPException(404, f"找不到教材《{title}》的 PDF 文件")
    doc = pymupdf.open(path)
    try:
        total = len(doc)
        if start_page < 1 or end_page < start_page or start_page > total:
            raise HTTPException(422, f"页码范围无效：教材《{title}》共有 {total} 页")
        end_page = min(end_page, total)
        span = end_page - start_page + 1

        chunks = []
        used = 0
        truncated = False
        raw_non_ws = 0
        for pno in range(start_page, end_page + 1):
            text = (doc[pno - 1].get_text("text") or "").strip()
            raw_non_ws += len(re.sub(r"\s+", "", text))
            if not text:
                continue
            block = f"--- 第 {pno} 页 ---\n{text}"
            if used + len(block) > max_chars:
                remain = max(0, max_chars - used)
                if remain > 100:
                    chunks.append(block[:remain] + "\n…（后文已截断）")
                truncated = True
                break
            chunks.append(block)
            used += len(block)

        if raw_non_ws >= 60:
            return {
                "mode": "text",
                "title": title,
                "start_page": start_page,
                "end_page": end_page,
                "page_count": total,
                "text": "\n\n".join(chunks),
                "truncated": truncated,
                "images": [],
            }

        if not allow_scan_images:
            return {
                "mode": "scanned",
                "title": title,
                "start_page": start_page,
                "end_page": end_page,
                "page_count": total,
                "text": "",
                "truncated": False,
                "images": [],
            }

        if span > MAX_SCAN_EXCERPT_PAGES:
            raise HTTPException(
                422,
                f"教材《{title}》P{start_page}-P{end_page} 为扫描版（无文字层），单次生成讲义请控制在 {MAX_SCAN_EXCERPT_PAGES} 页以内。",
            )

        images: list[ImageAttachment] = []
        for pno in range(start_page, end_page + 1):
            page = doc[pno - 1]
            longest = max(page.rect.width, page.rect.height, 1.0)
            scale = min(140.0 / 72.0, MAX_SCAN_DIM / longest)
            pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale), colorspace=pymupdf.csRGB, alpha=False)
            jpeg = pix.tobytes("jpeg", jpg_quality=85)
            images.append(ImageAttachment("image/jpeg", base64.b64encode(jpeg).decode("ascii")))
        return {
            "mode": "images",
            "title": title,
            "start_page": start_page,
            "end_page": end_page,
            "page_count": total,
            "text": "",
            "truncated": False,
            "images": images,
        }
    finally:
        doc.close()
