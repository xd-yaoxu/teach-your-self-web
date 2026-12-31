from __future__ import annotations

import json
from datetime import date, datetime, timedelta


def _clip(text: str | None, limit: int) -> str:
    if not text:
        return ""
    cleaned = " ".join(str(text).split())
    if len(cleaned) <= limit:
        return cleaned
    return cleaned[: limit - 1].rstrip() + "…"


def _local_day(ts: str | None) -> str | None:
    if not ts:
        return None
    raw = str(ts).strip()
    if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
        return raw
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if dt.tzinfo is not None:
            dt = dt.astimezone()
        return dt.date().isoformat()
    except ValueError:
        return raw[:10] if len(raw) >= 10 else None


def _course_titles(conn) -> dict[str, str]:
    return {
        row["id"]: row["title"]
        for row in conn.execute("SELECT id, title FROM courses").fetchall()
    }


def flashcard_activity(conn, day: str, course_id: str | None = None) -> tuple[int, int]:
    clause = "AND course_id=?" if course_id is not None else ""
    args = (course_id,) if clause else ()
    reviewed, attempts = conn.execute(f"""
        SELECT COUNT(DISTINCT card_id), COUNT(*) FROM flashcard_reviews
        WHERE reviewed_date=? {clause}""", (day, *args)).fetchone()
    # Only cards without any history can contribute a legacy timestamp.
    legacy = conn.execute(f"""
        SELECT last_reviewed_at FROM flashcards f WHERE last_reviewed_at IS NOT NULL {clause}
        AND NOT EXISTS (SELECT 1 FROM flashcard_reviews r WHERE r.card_id=f.id)""", args)
    reviewed += sum(_local_day(row[0]) == day for row in legacy)
    return reviewed, max(attempts, reviewed)


def collect_day_activity(conn, log_date: str | None = None, course_id: str | None = None) -> dict:
    """Gather objective learning activities on a local calendar day for a course or all courses."""
    target_day = log_date or date.today().isoformat()
    titles = _course_titles(conn)
    course_clause = "AND course_id = ?" if course_id else ""
    course_params = (course_id,) if course_id else ()

    # 1. Daily tasks scheduled today or completed/in_progress today
    tasks_rows = conn.execute(
        f"""SELECT id, course_id, day_label, scheduled_date, topic, estimated_minutes, status
            FROM daily_tasks
            WHERE (scheduled_date = ? OR status IN ('completed', 'in_progress', 'pending_verification'))
            {course_clause}
            ORDER BY scheduled_date DESC, day_label""",
        (target_day, *course_params),
    ).fetchall()
    tasks_today = [
        {
            "id": r["id"],
            "course_id": r["course_id"],
            "course_title": titles.get(r["course_id"], ""),
            "day_label": r["day_label"],
            "topic": r["topic"],
            "estimated_minutes": r["estimated_minutes"],
            "status": r["status"],
        }
        for r in tasks_rows
        if r["scheduled_date"] == target_day
    ]

    # 2. Handouts created, submitted, or graded on target_day
    handout_rows = conn.execute(
        f"""SELECT id, course_id, day_label, kind, title, status, grading_json, submissions_json, created_at, updated_at
            FROM handouts WHERE 1=1 {course_clause}
            ORDER BY updated_at DESC LIMIT 80""",
        course_params,
    ).fetchall()

    handouts_touched = []
    for r in handout_rows:
        touched = _local_day(r["created_at"]) == target_day or _local_day(r["updated_at"]) == target_day
        submissions = json.loads(r["submissions_json"]) if r["submissions_json"] else []
        if not touched and submissions:
            touched = any(_local_day(s.get("submitted_at")) == target_day for s in submissions if isinstance(s, dict))
        if not touched:
            continue
        grading = json.loads(r["grading_json"]) if r["grading_json"] else None
        score_summary = grading.get("score_summary") if isinstance(grading, dict) else None
        overall_feedback = grading.get("overall_feedback") if isinstance(grading, dict) else None
        handouts_touched.append(
            {
                "id": r["id"],
                "course_id": r["course_id"],
                "course_title": titles.get(r["course_id"], ""),
                "day_label": r["day_label"],
                "kind": r["kind"],
                "title": r["title"],
                "status": r["status"],
                "score_summary": _clip(score_summary, 80) if score_summary else None,
                "overall_feedback": _clip(overall_feedback, 140) if overall_feedback else None,
            }
        )

    # 3. Socratic sessions & exam reviews updated on target_day
    session_rows = conn.execute(
        f"""SELECT id, course_id, kind, title, stage, question_md, student_draft, messages_json,
                   exam_analysis_json, created_at, updated_at
            FROM tutor_sessions WHERE 1=1 {course_clause}
            ORDER BY updated_at DESC LIMIT 80""",
        course_params,
    ).fetchall()
    socratic_sessions = []
    exam_reviews = []
    for r in session_rows:
        if _local_day(r["created_at"]) != target_day and _local_day(r["updated_at"]) != target_day:
            continue
        if r["kind"] == "socratic":
            messages = json.loads(r["messages_json"]) if r["messages_json"] else []
            assistant_msgs = [m.get("content", "") for m in messages if isinstance(m, dict) and m.get("role") == "assistant"]
            socratic_sessions.append(
                {
                    "id": r["id"],
                    "course_id": r["course_id"],
                    "course_title": titles.get(r["course_id"], "未关联课程"),
                    "title": r["title"],
                    "stage": r["stage"],
                    "question_preview": _clip(r["question_md"], 140),
                    "draft_preview": _clip(r["student_draft"], 100),
                    "last_reply_preview": _clip(assistant_msgs[-1] if assistant_msgs else "", 140),
                }
            )
        elif r["kind"] == "exam_review":
            analysis = json.loads(r["exam_analysis_json"]) if r["exam_analysis_json"] else {}
            breakthroughs = analysis.get("top_breakthroughs", []) if isinstance(analysis, dict) else []
            exam_reviews.append(
                {
                    "id": r["id"],
                    "course_id": r["course_id"],
                    "course_title": titles.get(r["course_id"], "未关联课程"),
                    "title": r["title"],
                    "top_breakthroughs": [_clip(str(b), 100) for b in breakthroughs[:3]],
                }
            )

    # 4. Errors added & errors reviewed on target_day
    error_rows = conn.execute(
        f"""SELECT id, code, course_id, chapter_name, error_type, root_cause,
                   ebbinghaus_schedule_json, created_at
            FROM error_items WHERE 1=1 {course_clause}
            ORDER BY updated_at DESC LIMIT 200""",
        course_params,
    ).fetchall()
    errors_added = []
    errors_reviewed = []
    for r in error_rows:
        if _local_day(r["created_at"]) == target_day:
            errors_added.append(
                {
                    "id": r["id"],
                    "code": r["code"],
                    "course_id": r["course_id"],
                    "course_title": titles.get(r["course_id"], ""),
                    "chapter_name": r["chapter_name"],
                    "error_type": r["error_type"],
                    "root_cause": _clip(r["root_cause"], 100),
                }
            )
        schedule = json.loads(r["ebbinghaus_schedule_json"]) if r["ebbinghaus_schedule_json"] else []
        for node in schedule:
            if isinstance(node, dict) and node.get("result") and _local_day(node.get("reviewed_at")) == target_day:
                errors_reviewed.append(
                    {
                        "id": r["id"],
                        "code": r["code"],
                        "course_id": r["course_id"],
                        "course_title": titles.get(r["course_id"], ""),
                        "error_type": r["error_type"],
                        "result": node["result"],
                    }
                )

    # 5. Careless habits logged today
    careless_rows = conn.execute(
        f"""SELECT id, course_id, habit_label, note, created_at
            FROM careless_logs WHERE 1=1 {course_clause}
            ORDER BY created_at DESC LIMIT 50""",
        course_params,
    ).fetchall()
    careless_logged = [
        {
            "id": r["id"],
            "course_id": r["course_id"],
            "course_title": titles.get(r["course_id"], ""),
            "habit_label": r["habit_label"],
            "note": _clip(r["note"], 80),
        }
        for r in careless_rows
        if _local_day(r["created_at"]) == target_day
    ]

    # 6. Chapters updated today
    chapter_rows = conn.execute(
        f"""SELECT id, course_id, order_index, title, status, updated_at
            FROM chapters WHERE 1=1 {course_clause}
            ORDER BY updated_at DESC LIMIT 50""",
        course_params,
    ).fetchall()
    chapters_updated = [
        {
            "id": r["id"],
            "course_id": r["course_id"],
            "course_title": titles.get(r["course_id"], ""),
            "title": r["title"],
            "status": r["status"],
        }
        for r in chapter_rows
        if _local_day(r["updated_at"]) == target_day
    ]

    # 7. Real-time Q&A questions asked while reading handouts today
    qa_course_clause = "AND q.course_id = ?" if course_id else ""
    qa_rows = conn.execute(
        f"""SELECT q.handout_id, q.course_id, q.messages_json, q.updated_at, h.title AS handout_title
            FROM handout_qa q
            JOIN handouts h ON h.id = q.handout_id
            WHERE 1=1 {qa_course_clause}
            ORDER BY q.updated_at DESC LIMIT 40""",
        course_params,
    ).fetchall()
    handout_questions = []
    for r in qa_rows:
        msgs = json.loads(r["messages_json"]) if r["messages_json"] else []
        for m in msgs:
            if not isinstance(m, dict) or m.get("role") != "user":
                continue
            msg_day = _local_day(m.get("created_at")) or _local_day(r["updated_at"])
            if msg_day == target_day:
                handout_questions.append(
                    {
                        "handout_id": r["handout_id"],
                        "handout_title": r["handout_title"],
                        "course_id": r["course_id"],
                        "course_title": titles.get(r["course_id"], ""),
                        "question": _clip(m.get("content"), 120),
                        "quote": _clip(m.get("quote"), 100) if m.get("quote") else None,
                    }
                )

    flashcards_reviewed, flashcards_attempts = flashcard_activity(conn, target_day, course_id)

    # Estimate study minutes from completed tasks or observed actions
    completed_task_minutes = sum(t["estimated_minutes"] for t in tasks_today if t["status"] == "completed")
    if completed_task_minutes > 0:
        estimated_minutes = completed_task_minutes
    else:
        estimated_minutes = (
            len(handouts_touched) * 35
            + len(socratic_sessions) * 15
            + len(handout_questions) * 5
            + len(exam_reviews) * 30
            + len(errors_reviewed) * 5
            + flashcards_reviewed * 2
            + len(errors_added) * 5
        )

    counts = {
        "tasks_completed": sum(1 for t in tasks_today if t["status"] == "completed"),
        "tasks_total": len(tasks_today),
        "handouts": len(handouts_touched),
        "handout_qa": len(handout_questions),
        "socratic": len(socratic_sessions),
        "exam_reviews": len(exam_reviews),
        "errors_added": len(errors_added),
        "errors_reviewed": len(errors_reviewed),
        "flashcards_reviewed": flashcards_reviewed,
        "flashcards_attempts": flashcards_attempts,
        "careless": len(careless_logged),
        "chapters_updated": len(chapters_updated),
    }

    return {
        "log_date": target_day,
        "course_id": course_id,
        "course_title": titles.get(course_id, "全部课程") if course_id else "全部课程",
        "estimated_minutes": estimated_minutes,
        "counts": counts,
        "tasks_today": tasks_today,
        "handouts_touched": handouts_touched,
        "handout_questions": handout_questions,
        "socratic_sessions": socratic_sessions,
        "exam_reviews": exam_reviews,
        "errors_added": errors_added,
        "errors_reviewed": errors_reviewed,
        "careless_logged": careless_logged,
        "chapters_updated": chapters_updated,
    }


def build_draft_from_activity(activity: dict) -> dict:
    """Create a clean zero-AI daily study log draft from today's objective activity snapshot."""
    day = activity["log_date"]
    scope = activity["course_title"]
    counts = activity["counts"]
    title = f"{day} {scope}学习记录" if activity["course_id"] else f"{day} 每日学习记录"

    parts = []
    if counts["tasks_completed"]:
        parts.append(f"完成 {counts['tasks_completed']} 项计划任务")
    if counts["handouts"]:
        parts.append(f"学习/批改 {counts['handouts']} 篇讲义")
    if counts.get("handout_qa"):
        parts.append(f"阅读讲义实时发问 {counts['handout_qa']} 次")
    if counts["socratic"]:
        parts.append(f"苏格拉底导学拆解 {counts['socratic']} 道题")
    if counts["errors_reviewed"]:
        parts.append(f"复习 {counts['errors_reviewed']} 道错题")
    if counts.get("flashcards_reviewed"):
        parts.append(f"复习 {counts['flashcards_reviewed']} 张闪卡")
    if counts["errors_added"]:
        parts.append(f"新收录 {counts['errors_added']} 道错题")
    if counts["exam_reviews"]:
        parts.append(f"复盘 {counts['exam_reviews']} 份试卷")

    summary = (
        f"今日（{day}）围绕「{scope}」" + "，".join(parts) + "。"
        if parts
        else f"今日（{day}）完成「{scope}」阶段学习，可在此补充学习内容、卡点与下次计划。"
    )

    mastered: list[str] = []
    for ch in activity["chapters_updated"]:
        if ch["status"] == "mastered":
            mastered.append(f"章节已掌握：{ch['title']}")
    for h in activity["handouts_touched"]:
        if h["status"] == "graded":
            suffix = f"（{h['score_summary']}）" if h.get("score_summary") else ""
            mastered.append(f"完成讲义《{h['title']}》{suffix}")
    independent_ok = [e["error_type"] for e in activity["errors_reviewed"] if e["result"] == "independent_correct"]
    if independent_ok:
        unique_ok = list(dict.fromkeys(independent_ok))[:3]
        mastered.append("独立复现错题：" + "、".join(unique_ok))

    weak: list[str] = []
    for q in activity.get("handout_questions", [])[:4]:
        weak.append(f"讲义疑问（{q['handout_title']}）：{q['question']}")
    for s in activity["socratic_sessions"]:
        weak.append(f"导学卡点：{s['title']}")
    for e in activity["errors_added"]:
        weak.append(f"新增错题【{e['error_type']}】：{e['root_cause']}")
    still_wrong = [e["error_type"] for e in activity["errors_reviewed"] if e["result"] != "independent_correct"]
    if still_wrong:
        unique_wrong = list(dict.fromkeys(still_wrong))[:3]
        weak.append("复习仍需巩固：" + "、".join(unique_wrong))
    for c in activity["careless_logged"]:
        weak.append(f"粗心提醒：{c['habit_label']}")
    for ex in activity["exam_reviews"]:
        for bp in ex.get("top_breakthroughs", [])[:2]:
            weak.append(f"试卷突破口：{bp}")

    next_focus = (
        f"下次学习优先针对「{weak[0]}」做同源练习与针对性讲义，再推进后续小节。"
        if weak
        else "保持当前节奏，每次推进 1 篇聚焦小节的讲义并及时完成配套自测。"
    )

    return {
        "log_date": day,
        "course_id": activity["course_id"],
        "title": title,
        "study_minutes": activity["estimated_minutes"],
        "mood_tag": "正常",
        "summary": summary,
        "mastered_points": mastered[:8],
        "weak_points": weak[:8],
        "next_focus": next_focus,
    }


def summarize_memory_counts(conn, course_id: str) -> dict:
    """Quick counts of course learning memory items for transparent UI display."""
    study_log_count = conn.execute(
        "SELECT COUNT(*) FROM study_logs WHERE course_id = ? OR course_id IS NULL",
        (course_id,),
    ).fetchone()[0]
    socratic_count = conn.execute(
        "SELECT COUNT(*) FROM tutor_sessions WHERE kind = 'socratic' AND course_id = ?",
        (course_id,),
    ).fetchone()[0]
    active_error_count = conn.execute(
        "SELECT COUNT(*) FROM error_items WHERE course_id = ? AND status = 'active'",
        (course_id,),
    ).fetchone()[0]
    recent_handout_count = conn.execute(
        "SELECT COUNT(*) FROM handouts WHERE course_id = ?",
        (course_id,),
    ).fetchone()[0]
    exam_review_count = conn.execute(
        "SELECT COUNT(*) FROM tutor_sessions WHERE kind = 'exam_review' AND course_id = ?",
        (course_id,),
    ).fetchone()[0]
    return {
        "study_log_count": study_log_count,
        "socratic_count": socratic_count,
        "active_error_count": active_error_count,
        "recent_handout_count": recent_handout_count,
        "exam_review_count": exam_review_count,
    }


def build_course_memory(
    conn,
    course_id: str | None,
    *,
    include_logs: bool = True,
    include_socratic: bool = True,
    exclude_handout_id: str | None = None,
    exclude_session_id: str | None = None,
) -> dict | None:
    """Build a compact, token-budgeted learning memory payload for downstream AI workflows."""
    if not course_id:
        return None

    memory: dict = {}

    if include_logs:
        log_rows = conn.execute(
            """SELECT log_date, course_id, title, study_minutes, mood_tag, summary,
                      mastered_points_json, weak_points_json, next_focus, student_note
               FROM study_logs
               WHERE course_id = ? OR course_id IS NULL
               ORDER BY log_date DESC, created_at DESC LIMIT 6""",
            (course_id,),
        ).fetchall()
        logs = []
        for r in log_rows:
            logs.append(
                {
                    "log_date": r["log_date"],
                    "scope": "本课程" if r["course_id"] == course_id else "全学科综合",
                    "title": r["title"],
                    "study_minutes": r["study_minutes"],
                    "mood_tag": r["mood_tag"],
                    "summary": _clip(r["summary"], 220),
                    "mastered_points": (json.loads(r["mastered_points_json"]) if r["mastered_points_json"] else [])[:5],
                    "weak_points": (json.loads(r["weak_points_json"]) if r["weak_points_json"] else [])[:5],
                    "next_focus": _clip(r["next_focus"], 180) if r["next_focus"] else None,
                    "student_note": _clip(r["student_note"], 140) if r["student_note"] else None,
                }
            )
        if logs:
            memory["recent_study_logs"] = logs

    if include_socratic:
        socratic_rows = conn.execute(
            """SELECT id, title, stage, question_md, student_draft, messages_json, updated_at
               FROM tutor_sessions
               WHERE kind = 'socratic' AND course_id = ?
               ORDER BY updated_at DESC LIMIT 7""",
            (course_id,),
        ).fetchall()
        socratics = []
        for r in socratic_rows:
            if exclude_session_id and r["id"] == exclude_session_id:
                continue
            messages = json.loads(r["messages_json"]) if r["messages_json"] else []
            assistant_msgs = [m.get("content", "") for m in messages if isinstance(m, dict) and m.get("role") == "assistant"]
            socratics.append(
                {
                    "title": r["title"],
                    "stage": r["stage"],
                    "question": _clip(r["question_md"], 200),
                    "student_draft": _clip(r["student_draft"], 140) if r["student_draft"] else None,
                    "key_takeaway": _clip(assistant_msgs[-1] if assistant_msgs else "", 200),
                    "date": _local_day(r["updated_at"]),
                }
            )
            if len(socratics) >= 6:
                break
        if socratics:
            memory["recent_socratic_questions"] = socratics

    # Recent handouts & grading outcomes (avoid repeating mastered content, bridge smoothly)
    handout_rows = conn.execute(
        """SELECT id, day_label, kind, title, status, grading_json, created_at
           FROM handouts WHERE course_id = ?
           ORDER BY created_at DESC LIMIT 6""",
        (course_id,),
    ).fetchall()
    recent_handouts = []
    for r in handout_rows:
        if exclude_handout_id and r["id"] == exclude_handout_id:
            continue
        grading = json.loads(r["grading_json"]) if r["grading_json"] else None
        recent_handouts.append(
            {
                "day_label": r["day_label"],
                "title": r["title"],
                "kind": r["kind"],
                "status": r["status"],
                "score_summary": _clip(grading.get("score_summary"), 80) if isinstance(grading, dict) and grading.get("score_summary") else None,
                "overall_feedback": _clip(grading.get("overall_feedback"), 140) if isinstance(grading, dict) and grading.get("overall_feedback") else None,
            }
        )
        if len(recent_handouts) >= 5:
            break
    if recent_handouts:
        memory["recent_handouts"] = recent_handouts

    # Active error profile & frequent careless habits
    top_types = conn.execute(
        """SELECT error_type, COUNT(*) AS cnt
           FROM error_items WHERE course_id = ? AND status = 'active'
           GROUP BY error_type ORDER BY cnt DESC LIMIT 6""",
        (course_id,),
    ).fetchall()
    recent_errors = conn.execute(
        """SELECT code, chapter_name, error_type, wrong_step, root_cause
           FROM error_items WHERE course_id = ? AND status = 'active'
           ORDER BY updated_at DESC LIMIT 6""",
        (course_id,),
    ).fetchall()
    careless = conn.execute(
        """SELECT habit_label, COUNT(*) AS cnt
           FROM careless_logs WHERE course_id = ?
           GROUP BY habit_label ORDER BY cnt DESC LIMIT 5""",
        (course_id,),
    ).fetchall()
    if top_types or recent_errors or careless:
        memory["error_profile"] = {
            "top_error_types": [{"error_type": r["error_type"], "count": r["cnt"]} for r in top_types],
            "recent_active_errors": [
                {
                    "code": r["code"],
                    "chapter_name": r["chapter_name"],
                    "error_type": r["error_type"],
                    "wrong_step": _clip(r["wrong_step"], 100) if r["wrong_step"] else None,
                    "root_cause": _clip(r["root_cause"], 120),
                }
                for r in recent_errors
            ],
            "frequent_careless_habits": [{"habit": r["habit_label"], "count": r["cnt"]} for r in careless],
        }

    # Recent exam reviews
    exam_rows = conn.execute(
        """SELECT title, exam_analysis_json, updated_at
           FROM tutor_sessions WHERE kind = 'exam_review' AND course_id = ?
           ORDER BY updated_at DESC LIMIT 2""",
        (course_id,),
    ).fetchall()
    exams = []
    for r in exam_rows:
        analysis = json.loads(r["exam_analysis_json"]) if r["exam_analysis_json"] else {}
        if not isinstance(analysis, dict):
            continue
        exams.append(
            {
                "title": r["title"],
                "date": _local_day(r["updated_at"]),
                "top_breakthroughs": [_clip(str(b), 110) for b in analysis.get("top_breakthroughs", [])[:3]],
                "loss_breakdown": analysis.get("loss_breakdown") or {},
            }
        )
    if exams:
        memory["recent_exam_reviews"] = exams

    # Recent real-time handout reading Q&A questions so future handouts clarify prior confusion points
    qa_rows = conn.execute(
        """SELECT q.handout_id, q.messages_json, q.updated_at, h.title AS handout_title
           FROM handout_qa q
           JOIN handouts h ON h.id = q.handout_id
           WHERE q.course_id = ?
           ORDER BY q.updated_at DESC LIMIT 6""",
        (course_id,),
    ).fetchall()
    qa_items = []
    for r in qa_rows:
        if exclude_handout_id and r["handout_id"] == exclude_handout_id:
            continue
        msgs = json.loads(r["messages_json"]) if r["messages_json"] else []
        user_qs = [m for m in msgs if isinstance(m, dict) and m.get("role") == "user"]
        for m in reversed(user_qs[-2:]):
            qa_items.append(
                {
                    "handout_title": r["handout_title"],
                    "quote": _clip(m.get("quote"), 100) if m.get("quote") else None,
                    "question": _clip(m.get("content"), 140),
                    "date": _local_day(m.get("created_at")) or _local_day(r["updated_at"]),
                }
            )
            if len(qa_items) >= 6:
                break
        if len(qa_items) >= 6:
            break
    if qa_items:
        memory["recent_handout_questions"] = qa_items

    # Compact live course progress stats so AI sees overall trajectory at a glance
    ch_rows = conn.execute(
        "SELECT status FROM chapters WHERE course_id = ?", (course_id,)
    ).fetchall()
    log_agg = conn.execute(
        """SELECT COUNT(*) AS cnt, COALESCE(SUM(study_minutes), 0) AS mins,
                  COUNT(DISTINCT log_date) AS days
           FROM study_logs WHERE course_id = ?""",
        (course_id,),
    ).fetchone()
    archived_errors = conn.execute(
        "SELECT COUNT(*) FROM error_items WHERE course_id = ? AND status = 'archived'",
        (course_id,),
    ).fetchone()[0]
    if ch_rows or (log_agg and log_agg["cnt"]) or archived_errors:
        memory["course_progress"] = {
            "total_chapters": len(ch_rows),
            "mastered_chapters": sum(1 for r in ch_rows if r["status"] == "mastered"),
            "logged_days": log_agg["days"] if log_agg else 0,
            "total_study_minutes": log_agg["mins"] if log_agg else 0,
            "archived_error_count": archived_errors,
        }

    return memory or None


def _compute_streak(sorted_days_desc: list[str], today_d: date) -> int:
    if not sorted_days_desc:
        return 0
    day_set = set(sorted_days_desc)
    cursor = today_d if today_d.isoformat() in day_set else today_d - timedelta(days=1)
    if cursor.isoformat() not in day_set:
        return 0
    streak = 0
    while cursor.isoformat() in day_set:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def build_course_study_overview(conn, course_id: str) -> dict:
    """Compute a live, up-to-the-second study record overview for a single course."""
    today_d = date.today()
    today_str = today_d.isoformat()

    total_flashcards, due_flashcards = conn.execute("""
        SELECT COUNT(*), COUNT(CASE WHEN status='active' AND
            (next_review_date IS NULL OR next_review_date <= ?) THEN 1 END)
        FROM flashcards WHERE course_id=?""", (today_str, course_id)).fetchone()

    course = conn.execute(
        "SELECT id, title, subject, level, mode, daily_minutes, exam_date, target_goal FROM courses WHERE id = ?",
        (course_id,),
    ).fetchone()
    if not course:
        return {}

    # Chapters
    ch_rows = conn.execute(
        "SELECT id, order_index, title, status, updated_at FROM chapters WHERE course_id = ? ORDER BY order_index",
        (course_id,),
    ).fetchall()
    total_chapters = len(ch_rows)
    mastered_chapters = sum(1 for r in ch_rows if r["status"] == "mastered")
    in_progress_chapters = sum(1 for r in ch_rows if r["status"] == "in_progress")
    needs_review_chapters = sum(1 for r in ch_rows if r["status"] == "needs_review")
    progress_percent = round(mastered_chapters / total_chapters * 100, 1) if total_chapters else 0.0

    # Tasks
    task_rows = conn.execute(
        "SELECT id, day_label, topic, status, scheduled_date, estimated_minutes FROM daily_tasks WHERE course_id = ?",
        (course_id,),
    ).fetchall()
    total_tasks = len(task_rows)
    completed_tasks = sum(1 for r in task_rows if r["status"] == "completed")
    pending_tasks = total_tasks - completed_tasks

    # Handouts
    handout_rows = conn.execute(
        """SELECT id, day_label, kind, title, status, grading_json, created_at, updated_at
           FROM handouts WHERE course_id = ? ORDER BY updated_at DESC""",
        (course_id,),
    ).fetchall()
    total_handouts = len(handout_rows)
    graded_handouts = sum(1 for r in handout_rows if r["status"] == "graded")

    # Errors
    error_rows = conn.execute(
        """SELECT id, code, chapter_name, error_type, root_cause, status, next_review_date, created_at, updated_at
           FROM error_items WHERE course_id = ? ORDER BY updated_at DESC""",
        (course_id,),
    ).fetchall()
    active_errors = sum(1 for r in error_rows if r["status"] == "active")
    archived_errors = sum(1 for r in error_rows if r["status"] == "archived")
    due_errors_today = sum(
        1 for r in error_rows
        if r["status"] == "active" and r["next_review_date"] and r["next_review_date"] <= today_str
    )
    error_type_map: dict[str, dict] = {}
    for r in error_rows:
        et = r["error_type"]
        bucket = error_type_map.setdefault(et, {"error_type": et, "active": 0, "archived": 0, "total": 0})
        bucket["total"] += 1
        if r["status"] == "active":
            bucket["active"] += 1
        else:
            bucket["archived"] += 1
    top_error_types = sorted(
        error_type_map.values(),
        key=lambda x: (-x["active"], -x["total"], x["error_type"]),
    )[:8]

    # Careless habits
    careless_rows = conn.execute(
        """SELECT habit_label, COUNT(*) AS cnt FROM careless_logs
           WHERE course_id = ? GROUP BY habit_label ORDER BY cnt DESC LIMIT 6""",
        (course_id,),
    ).fetchall()
    careless_count = sum(r["cnt"] for r in careless_rows)
    frequent_careless_habits = [{"habit": r["habit_label"], "count": r["cnt"]} for r in careless_rows]

    # Tutor sessions (Socratic + exam review)
    tutor_rows = conn.execute(
        """SELECT id, kind, title, stage, exam_analysis_json, created_at, updated_at
           FROM tutor_sessions WHERE course_id = ? ORDER BY updated_at DESC""",
        (course_id,),
    ).fetchall()
    socratic_rows = [r for r in tutor_rows if r["kind"] == "socratic"]
    exam_rows = [r for r in tutor_rows if r["kind"] == "exam_review"]
    latest_exam_breakthroughs: list[str] = []
    if exam_rows:
        analysis = json.loads(exam_rows[0]["exam_analysis_json"]) if exam_rows[0]["exam_analysis_json"] else {}
        if isinstance(analysis, dict):
            latest_exam_breakthroughs = [_clip(str(b), 120) for b in analysis.get("top_breakthroughs", [])[:4]]

    # Study logs (course-specific logs for accurate minutes/days; global logs also visible in notes if needed)
    log_rows = conn.execute(
        """SELECT id, log_date, course_id, title, study_minutes, mood_tag, summary,
                  mastered_points_json, weak_points_json, next_focus, created_at, updated_at
           FROM study_logs WHERE course_id = ?
           ORDER BY log_date DESC, created_at DESC""",
        (course_id,),
    ).fetchall()
    total_study_logs = len(log_rows)
    total_study_minutes = sum(int(r["study_minutes"] or 0) for r in log_rows)
    distinct_days = sorted({r["log_date"] for r in log_rows}, reverse=True)
    logged_days = len(distinct_days)
    last_study_date = distinct_days[0] if distinct_days else None
    current_streak_days = _compute_streak(distinct_days, today_d)

    # 14-day study timeline (minutes & log count per day, also mark activity from handouts/socratic)
    day_minutes: dict[str, int] = {}
    day_logs: dict[str, int] = {}
    day_actions: dict[str, int] = {}
    for r in log_rows:
        d = r["log_date"]
        day_minutes[d] = day_minutes.get(d, 0) + int(r["study_minutes"] or 0)
        day_logs[d] = day_logs.get(d, 0) + 1
    for r in handout_rows:
        d = _local_day(r["updated_at"]) or _local_day(r["created_at"])
        if d:
            day_actions[d] = day_actions.get(d, 0) + 1
    for r in tutor_rows:
        d = _local_day(r["updated_at"]) or _local_day(r["created_at"])
        if d:
            day_actions[d] = day_actions.get(d, 0) + 1
    for r in error_rows:
        d = _local_day(r["created_at"])
        if d:
            day_actions[d] = day_actions.get(d, 0) + 1

    recent_14d_timeline = []
    for offset in range(13, -1, -1):
        d = (today_d - timedelta(days=offset)).isoformat()
        recent_14d_timeline.append(
            {
                "date": d,
                "minutes": day_minutes.get(d, 0),
                "log_count": day_logs.get(d, 0),
                "activity_count": day_actions.get(d, 0),
            }
        )

    # Aggregate mastered & weak points from study logs + mastered chapters
    mastered_points: list[str] = []
    seen_m: set[str] = set()
    for r in log_rows:
        pts = json.loads(r["mastered_points_json"]) if r["mastered_points_json"] else []
        for p in pts:
            cleaned = _clip(str(p), 90)
            if cleaned and cleaned not in seen_m:
                seen_m.add(cleaned)
                mastered_points.append(cleaned)
            if len(mastered_points) >= 12:
                break
        if len(mastered_points) >= 12:
            break
    for ch in ch_rows:
        if ch["status"] == "mastered":
            label = f"已掌握章节：{ch['title']}"
            if label not in seen_m and len(mastered_points) < 12:
                seen_m.add(label)
                mastered_points.append(label)

    weak_counts: dict[str, int] = {}
    weak_order: list[str] = []
    for r in log_rows[:20]:
        pts = json.loads(r["weak_points_json"]) if r["weak_points_json"] else []
        for p in pts:
            cleaned = _clip(str(p), 100)
            if not cleaned:
                continue
            if cleaned not in weak_counts:
                weak_order.append(cleaned)
                weak_counts[cleaned] = 1
            else:
                weak_counts[cleaned] += 1
    persistent_weak_points = [
        {"point": pt, "mentions": weak_counts[pt]}
        for pt in sorted(weak_order, key=lambda x: (-weak_counts[x], weak_order.index(x)))[:10]
    ]

    latest_next_focus = None
    for r in log_rows:
        if r["next_focus"] and str(r["next_focus"]).strip():
            latest_next_focus = {
                "log_id": r["id"],
                "log_date": r["log_date"],
                "log_title": r["title"],
                "text": str(r["next_focus"]).strip(),
            }
            break

    # Cross-module live recent milestones (top 10)
    milestones: list[dict] = []
    for r in log_rows[:6]:
        milestones.append(
            {
                "kind": "study_log",
                "id": r["id"],
                "date": r["log_date"],
                "sort_key": r["created_at"] or r["log_date"],
                "title": r["title"],
                "detail": _clip(r["summary"], 90),
                "badge": f"{r['study_minutes']} 分钟" if r["study_minutes"] else (r["mood_tag"] or "学习记录"),
            }
        )
    for r in handout_rows[:6]:
        grading = json.loads(r["grading_json"]) if r["grading_json"] else None
        score = grading.get("score_summary") if isinstance(grading, dict) else None
        milestones.append(
            {
                "kind": "handout",
                "id": r["id"],
                "date": _local_day(r["updated_at"]) or _local_day(r["created_at"]) or today_str,
                "sort_key": r["updated_at"] or r["created_at"] or "",
                "title": f"{r['day_label']} {r['title']}",
                "detail": _clip(score, 80) if score else ("已批改" if r["status"] == "graded" else "讲义已生成"),
                "badge": "已批改" if r["status"] == "graded" else "讲义",
            }
        )
    for r in socratic_rows[:6]:
        milestones.append(
            {
                "kind": "socratic",
                "id": r["id"],
                "date": _local_day(r["updated_at"]) or _local_day(r["created_at"]) or today_str,
                "sort_key": r["updated_at"] or r["created_at"] or "",
                "title": r["title"],
                "detail": f"苏格拉底导学 · 推进至第 {r['stage']}/3 阶段",
                "badge": f"导学 {r['stage']}/3",
            }
        )
    for r in exam_rows[:3]:
        milestones.append(
            {
                "kind": "exam_review",
                "id": r["id"],
                "date": _local_day(r["updated_at"]) or _local_day(r["created_at"]) or today_str,
                "sort_key": r["updated_at"] or r["created_at"] or "",
                "title": r["title"],
                "detail": "试卷复盘与失分诊断",
                "badge": "试卷复盘",
            }
        )
    for r in error_rows[:5]:
        milestones.append(
            {
                "kind": "error",
                "id": r["id"],
                "date": _local_day(r["updated_at"]) or _local_day(r["created_at"]) or today_str,
                "sort_key": r["updated_at"] or r["created_at"] or "",
                "title": f"{r['code']} · {r['error_type']}",
                "detail": _clip(r["root_cause"], 80),
                "badge": "已掌握归档" if r["status"] == "archived" else "错题本",
            }
        )
    milestones.sort(key=lambda item: item["sort_key"], reverse=True)
    recent_milestones = [
        {k: v for k, v in item.items() if k != "sort_key"}
        for item in milestones[:10]
    ]

    days_to_exam = None
    if course["exam_date"]:
        try:
            days_to_exam = (date.fromisoformat(course["exam_date"]) - today_d).days
        except ValueError:
            days_to_exam = None

    return {
        "course_id": course["id"],
        "course_title": course["title"],
        "subject": course["subject"],
        "level": course["level"],
        "daily_minutes": course["daily_minutes"],
        "exam_date": course["exam_date"],
        "days_to_exam": days_to_exam,
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "stats": {
            "total_chapters": total_chapters,
            "mastered_chapters": mastered_chapters,
            "in_progress_chapters": in_progress_chapters,
            "needs_review_chapters": needs_review_chapters,
            "progress_percent": progress_percent,
            "total_tasks": total_tasks,
            "completed_tasks": completed_tasks,
            "pending_tasks": pending_tasks,
            "total_handouts": total_handouts,
            "graded_handouts": graded_handouts,
            "total_study_logs": total_study_logs,
            "total_study_minutes": total_study_minutes,
            "logged_days": logged_days,
            "current_streak_days": current_streak_days,
            "last_study_date": last_study_date,
            "active_errors": active_errors,
            "archived_errors": archived_errors,
            "total_errors": active_errors + archived_errors,
            "due_errors_today": due_errors_today,
            "total_flashcards": total_flashcards,
            "due_flashcards_today": due_flashcards,
            "socratic_count": len(socratic_rows),
            "exam_review_count": len(exam_rows),
            "careless_count": careless_count,
        },
        "recent_14d_timeline": recent_14d_timeline,
        "knowledge_snapshot": {
            "mastered_points": mastered_points,
            "persistent_weak_points": persistent_weak_points,
            "top_error_types": top_error_types,
            "frequent_careless_habits": frequent_careless_habits,
            "latest_next_focus": latest_next_focus,
            "latest_exam_breakthroughs": latest_exam_breakthroughs,
        },
        "recent_milestones": recent_milestones,
    }


def build_all_courses_overview(conn) -> dict:
    """Compute live study record overview across all courses plus global study logs summary."""
    course_ids = [
        row["id"]
        for row in conn.execute("SELECT id FROM courses ORDER BY created_at, id").fetchall()
    ]
    courses_list = [build_course_study_overview(conn, cid) for cid in course_ids]
    global_agg = conn.execute(
        """SELECT COUNT(*) AS total_logs, COALESCE(SUM(study_minutes), 0) AS total_minutes,
                  COUNT(DISTINCT log_date) AS logged_days
           FROM study_logs"""
    ).fetchone()
    all_days = [
        row["log_date"]
        for row in conn.execute("SELECT DISTINCT log_date FROM study_logs ORDER BY log_date DESC").fetchall()
    ]
    return {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "totals": {
            "course_count": len(courses_list),
            "total_study_logs": global_agg["total_logs"] if global_agg else 0,
            "total_study_minutes": global_agg["total_minutes"] if global_agg else 0,
            "logged_days": global_agg["logged_days"] if global_agg else 0,
            "current_streak_days": _compute_streak(all_days, date.today()),
            "total_handouts": sum(c["stats"]["total_handouts"] for c in courses_list),
            "total_socratic": sum(c["stats"]["socratic_count"] for c in courses_list),
            "total_active_errors": sum(c["stats"]["active_errors"] for c in courses_list),
            "total_archived_errors": sum(c["stats"]["archived_errors"] for c in courses_list),
        },
        "courses": courses_list,
    }
