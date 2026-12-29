from datetime import date, timedelta

from ..database import rows

EBBINGHAUS_OFFSETS = (1, 3, 7, 15, 30)
REVIEW_LABELS = {
    "independent_correct": "独立做对",
    "hinted_correct": "看提示做对",
    "still_wrong": "仍不会",
}


def _node(step: int, due: date, extra: bool = False) -> dict:
    return dict(step=step, due_date=due.isoformat(), result=None, reviewed_at=None, is_extra=extra)


def create_schedule(start_date: date) -> list[dict]:
    return [_node(i, start_date + timedelta(days=days))
            for i, days in enumerate(EBBINGHAUS_OFFSETS, 1)]


def apply_review(schedule: list[dict], result: str, streak: int, today: date) -> dict:
    if result not in REVIEW_LABELS:
        raise ValueError("未知的复习结果")
    schedule = [node.copy() for node in schedule]
    pending = [(node["due_date"], i) for i, node in enumerate(schedule) if node["result"] is None]
    if not pending:
        raise ValueError("全部复习节点已完成")
    _, index = min(pending)
    current = schedule[index]
    current.update(result=result, reviewed_at=today.isoformat())
    if result == "independent_correct":
        streak += 1
        message = f"这次独立做对了！已连续答对 {streak} 次，试着用一句话概括解题关键。"
    elif result == "hinted_correct":
        streak = 0
        message = "借助提示走通了！下次先遮住提示，试着自己写出第一步。"
    else:
        streak = 0
        schedule.insert(index + 1, _node(current["step"], today + timedelta(days=2), True))
        message = "已经找到需要再练的地方，两天后加练一次。今天先把卡住的那一步拆开写。"
    next_due = min((n["due_date"] for n in schedule if n["result"] is None), default=None)
    archived = streak >= 3 or next_due is None
    return dict(schedule=schedule, next_review_date=next_due, independent_correct_streak=streak,
                status="archived" if archived else "active",
                message=message + (" 这道题已归档，复盘时仍可查阅。" if archived else ""))


def sprint_active(override: dict | None, today: date) -> bool:
    if not override or not override.get("active", True):
        return False
    start = override.get("start_date")
    end = override.get("end_date") or override.get("exam_date")
    return (not start or start <= today.isoformat()) and (not end or end >= today.isoformat())


def compute_dashboard_summary(conn, today: date) -> dict:
    iso = today.isoformat()
    sunday = today.weekday() == 6
    due = rows(conn, """
        SELECT e.*, c.title AS course_title FROM error_items e JOIN courses c ON c.id=e.course_id
        WHERE e.status='active' AND e.next_review_date <= ?
        ORDER BY e.next_review_date, e.course_id, e.code""", (iso,))
    for item in due:
        item["overdue_days"] = (today - date.fromisoformat(item["next_review_date"])).days

    frequent = rows(conn, """
        SELECT e.course_id, c.title AS course_title, e.error_type, COUNT(*) AS count
        FROM error_items e JOIN courses c ON c.id=e.course_id WHERE e.status='active'
        GROUP BY e.course_id, e.error_type HAVING COUNT(*) >= 3 ORDER BY count DESC, e.course_id""")
    habits = rows(conn, """
        SELECT l.course_id, c.title AS course_title, l.habit_label, COUNT(*) AS count
        FROM careless_logs l JOIN courses c ON c.id=l.course_id
        GROUP BY l.course_id, l.habit_label HAVING COUNT(*) >= 2 ORDER BY count DESC, l.course_id""")
    suggestions = rows(conn, """
        SELECT ch.course_id, c.title AS course_title, ch.id AS chapter_id, ch.title AS chapter_title, ch.status
        FROM chapters ch JOIN courses c ON c.id=ch.course_id
        WHERE ch.status IN ('mastered','needs_review') AND NOT EXISTS (
            SELECT 1 FROM handouts h WHERE h.course_id=ch.course_id AND h.chapter_id=ch.id
            AND h.kind='chapter_check')
        ORDER BY ch.course_id, ch.order_index""")
    overview = rows(conn, """
        SELECT c.*, COUNT(ch.id) AS total_chapters,
            COUNT(CASE WHEN ch.status='mastered' THEN 1 END) AS mastered_chapters,
            COUNT(CASE WHEN ch.status='in_progress' THEN 1 END) AS in_progress_chapters,
            (SELECT COUNT(*) FROM error_items e WHERE e.course_id=c.id AND e.status='active') AS active_error_count
        FROM courses c LEFT JOIN chapters ch ON ch.course_id=c.id
        GROUP BY c.id ORDER BY c.created_at, c.id""")
    for course in overview:
        exam = course["exam_date"]
        course.update(
            course_id=course["id"],
            progress_percent=round(100 * course["mastered_chapters"] / (course["total_chapters"] or 1), 1),
            days_to_exam=(date.fromisoformat(exam) - today).days if exam else None,
            sprint_active=sprint_active(course["sprint_override"], today),
        )
    prompt = None
    if sunday and any(c["mode"] == "self_study" for c in overview):
        prompt = "今天是周日，花十分钟回顾本周学会的内容，再为下周选一个小目标吧！"
    tasks = rows(conn, """
        SELECT t.*, c.title AS course_title FROM daily_tasks t JOIN courses c ON c.id=t.course_id
        WHERE t.status IN ('pending','in_progress') ORDER BY t.scheduled_date, t.created_at, t.id LIMIT 10""")
    return dict(today=iso, is_sunday=sunday, weekly_review_prompt=prompt, due_errors=due,
                high_frequency_alerts=frequent, careless_habit_alerts=habits,
                chapter_check_suggestions=suggestions, courses_overview=overview, upcoming_tasks=tasks)
