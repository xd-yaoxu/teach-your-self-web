"""Render UTF-8 study material with the existing CLI tools."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Lock

from ..config import SCRIPTS_DIR, get_exports_dir
from .ebbinghaus import REVIEW_LABELS

_export_lock = Lock()


class ExportError(RuntimeError):
    pass


def detect_latex_compiler() -> str | None:
    return next((name for name in ("xelatex", "lualatex") if shutil.which(name)), None)


def _run(script: str, *args) -> None:
    cmd = (
        [sys.executable, "--run-script", script, *map(str, args)]
        if getattr(sys, "frozen", False)
        else [sys.executable, str(SCRIPTS_DIR / script), *map(str, args)]
    )
    extra = {"creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0)} if os.name == "nt" else {}
    try:
        subprocess.run(
            cmd,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8",
            errors="replace", timeout=180, check=True, **extra,
        )
    except subprocess.CalledProcessError as exc:
        raise ExportError(f"{script} 运行失败\n{exc.stdout[-3000:]}") from exc
    except subprocess.TimeoutExpired as exc:
        raise ExportError(f"{script} 运行超时") from exc


def _export(directory: Path, markdown: str, kind: str, mindmap: dict | None = None) -> dict:
    book = kind == "errorbook"
    layouts = {"errorbook": "loose"} if book else {"compact": "compact", "loose": "loose"}
    source = directory / "source"
    source.mkdir(parents=True, exist_ok=True)
    md = source / ("errorbook.md" if book else "handout.md")
    md.write_text(markdown.lstrip("\ufeff"), encoding="utf-8", newline="\n")
    config = source / "mindmap.json"
    map_args = []
    if mindmap:
        config.write_text(json.dumps(mindmap, ensure_ascii=False, indent=2), encoding="utf-8")
        map_args = ["--map-config", config]
    else:
        config.unlink(missing_ok=True)

    for name, layout in layouts.items():
        _run("render_handout_tex.py", md, source / f"{name}.tex",
             "--kind", kind, "--layout", layout, *map_args)
    compiler = detect_latex_compiler()
    if not compiler:
        return dict(pdf_available=False, fallback="browser_print",
                    message="已生成排版源文件。未检测到 XeLaTeX 或 LuaLaTeX，请使用浏览器打印。")

    metadata = dict(pdf_available=True, compiler=compiler)
    # Finish all passes for both layouts before replacing any previously valid PDF.
    with TemporaryDirectory(dir=directory) as staging:
        for name in layouts:
            _run("compile_pdf.py", source / f"{name}.tex", Path(staging) / f"{name}.pdf",
                 "--compiler", compiler)
        for name in layouts:
            pdf = directory / f"{name}.pdf"
            (Path(staging) / pdf.name).replace(pdf)
            metadata[f"{name}_pdf_path"] = str(pdf)
            metadata[f"{name}_size"] = pdf.stat().st_size
    return metadata


def export_handout_pdfs(handout_id, title, markdown_content, mindmap_config, kind="handout") -> dict:
    directory = get_exports_dir() / f"handout_{handout_id}"
    if isinstance(mindmap_config, str):
        mindmap_config = json.loads(mindmap_config)
    md = markdown_content.lstrip("\ufeff")
    if not md.lstrip().startswith("# "):
        md = f"# {title}\n\n{md}"
    cli_kind = "review" if kind == "review" else "handout"
    with _export_lock:
        return _export(directory, md, cli_kind, mindmap_config)


def _list_field(item: dict, key: str) -> list:
    value = item.get(key) or item.get(key + "_json") or []
    return json.loads(value) if isinstance(value, str) else value


def _errorbook_markdown(course_title: str, items: list[dict]) -> str:
    active = [item for item in items if item.get("status", "active") == "active"]
    lines = [f"# {course_title} · 错题本", "", "## 艾宾浩斯待复查速查表", "",
             "| 错题编号 | 所在章节 | 所属错题类型 | 下次复查日 | 当前状态 |",
             "| :--- | :--- | :--- | :---: | :--- |"]
    for item in active:
        cells = [item["code"], item["chapter_name"], item["error_type"],
                 item.get("next_review_date") or "待安排", f"待第{item.get('review_count', 0)+1}次复查"]
        lines.append("| " + " | ".join(c.replace("|", "｜").replace("\n", " ") for c in cells) + " |")

    answers = []
    for item in active:
        code = item["code"]
        lines.extend([
            "", f"## {code} · {item['chapter_name']}", "",
            f"**出处与收录日期**　{item.get('source_ref') or '自主整理'}　{(item.get('created_at') or '')[:10]}", "",
            f"**所属错题类型**　{item['error_type']}", "",
            "### 原题题干", "", item["question_md"], "",
            "### 我的错步与错因", "", item.get("wrong_step") or "未记录具体错步", "", item["root_cause"], "",
            "### 正确思路与关键步骤", "", item["correct_approach"], "",
            "### 艾宾浩斯复习表", "",
        ])
        for i, node in enumerate(_list_field(item, "ebbinghaus_schedule"), 1):
            checks = "　".join(("[x] " if node.get("result") == key else "[ ] ") + label
                              for key, label in REVIEW_LABELS.items())
            extra = "加练" if node.get("is_extra") else ""
            lines.append(f"- 第 {i} 次{extra}（{node['due_date']}）　{checks}")
        questions = _list_field(item, "adapted_questions")
        if questions:
            lines.extend(["", "### 巩固练习", ""])
        for i, question in enumerate(questions, 1):
            q = {"question_md": question} if isinstance(question, str) else question
            prompt = q.get("question_md") or q.get("question") or q.get("prompt", "")
            solution = q.get("answer_md") or q.get("answer") or q.get("solution", "")
            explanation = q.get("explanation", "")
            lines.extend([f"**【{q.get('tag', '解答')}】{code}-{i}.** {prompt}", ""])
            answers.extend([f"**{code}-{i}.** {solution or '待补充'}", "", explanation, ""])
    return "\n".join([*lines, "", "## 巩固练习参考答案", "", *answers])


def export_errorbook_pdf(course_id, course_title, error_items: list[dict]) -> dict:
    directory = get_exports_dir() / f"errorbook_{course_id}"
    with _export_lock:
        return _export(directory, _errorbook_markdown(course_title, error_items), "errorbook")
