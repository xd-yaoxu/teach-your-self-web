from datetime import date, timedelta

from ..database import rows
from .learning_memory import collect_day_activity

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
    if result == "hinted_correct" and next_due is None:
        follow_up = _node(current["step"] + 1, today + timedelta(days=2), extra=True)
        schedule.append(follow_up)
        next_due = follow_up["due_date"]
        message = "本轮所有节点均借助了提示，尚未独立做对。已自动在两天后加练一次检验独立作答；若确认已掌握，也可手动归档。"
    archived = streak >= 3 or next_due is None
    return dict(schedule=schedule, next_review_date=next_due, independent_correct_streak=streak,
                status="archived" if archived else "active",
                message=message + (" 这道题已归档，复盘时仍可查阅。" if archived else ""))


def reopen_schedule(schedule: list[dict], today: date) -> tuple[list[dict], str]:
    schedule = [node.copy() for node in schedule]
    pending = min((n for n in schedule if n["result"] is None), key=lambda n: n["due_date"], default=None)
    if pending is None:
        pending = _node(max((n["step"] for n in schedule), default=0) + 1, today, extra=True)
        schedule.append(pending)
    else:
        pending["due_date"] = min(pending["due_date"], today.isoformat())
    return schedule, pending["due_date"]


def sprint_active(override: dict | None, today: date) -> bool:
    if not override or not override.get("active", True):
        return False
    start = override.get("start_date")
    end = override.get("end_date") or override.get("exam_date")
    return (not start or start <= today.isoformat()) and (not end or end >= today.isoformat())


def _action_queue(conn, iso, due, flashcards, card_count, overview):
    queue = []
    seen = set()

    def add(kind, urgency, badge, title, reason, cta, route, minutes, source=None):
        if len(queue) >= 3 or (kind, route) in seen:
            return
        seen.add((kind, route))
        queue.append(dict(kind=kind, urgency=urgency, badge=badge, title=title, reason=reason,
                          cta_label=cta, route=route, estimated_minutes=minutes,
                          course_id=source["course_id"] if source else None,
                          course_title=source["course_title"] if source else None))

    def add_task(status):
        task = conn.execute("""
            SELECT t.*, c.title AS course_title FROM daily_tasks t JOIN courses c ON c.id=t.course_id
            WHERE t.status=? AND t.scheduled_date<=?
            ORDER BY CASE WHEN t.scheduled_date=? THEN 0 ELSE 1 END, t.scheduled_date, t.created_at, t.id
            LIMIT 1""", (status, iso, iso)).fetchone()
        if not task:
            return
        route = (f"#/handouts/{task['handout_id']}" if task["handout_id"]
                 else f"#/courses/{task['course_id']}")
        if status == "in_progress":
            add("task_in_progress", "high", "进行中任务", task["topic"], "接着上次的进度完成本节任务。",
                "继续完成", route, task["estimated_minutes"], task)
        else:
            late = task["scheduled_date"] < iso
            add("task_due", "high" if late else "normal", "逾期任务" if late else "今日任务",
                task["topic"], f"原计划于 {task['scheduled_date']} 完成。" if late else "这是今天的学习计划。",
                "去开始", route, task["estimated_minutes"], task)

    add_task("in_progress")
    if due:
        e = due[0]
        overdue = f"，这道题已逾期 {e['overdue_days']} 天" if e["overdue_days"] else ""
        add("due_error", "high", "到期错题", f"复习 {e['code']} · {e['error_type']}",
            f"共有 {len(due)} 道错题到期{overdue}。", "立刻复习", f"#/errors/{e['id']}",
            min(30, max(5, len(due) * 5)), e)
    if card_count:
        top = flashcards[0]
        add("due_flashcard", "high" if card_count >= 5 else "normal", "记忆闪卡",
            f"翻完今日 {card_count} 张到期闪卡", f"先从「{top['course_title']}」的 {top['count']} 张开始。",
            "开始翻卡", "#/flashcards?mode=due", min(20, max(3, card_count)), top)
    add_task("pending")
    if len(queue) < 3:
        handout = conn.execute("""
            SELECT h.id, h.title, h.course_id, c.title AS course_title
            FROM handouts h JOIN courses c ON c.id=h.course_id
            WHERE h.status='pending_verification' ORDER BY h.updated_at DESC, h.created_at DESC LIMIT 1
        """).fetchone()
        if handout:
            add("handout_pending", "normal", "待核验讲义", handout["title"], "对照讲义检查本节练习。",
                "打开讲义", f"#/handouts/{handout['id']}", 20, handout)
    if len(queue) < 3:
        session = conn.execute("""
            SELECT s.id, s.title, s.course_id, c.title AS course_title
            FROM tutor_sessions s LEFT JOIN courses c ON c.id=s.course_id
            WHERE s.kind='socratic' AND s.stage<3 ORDER BY s.updated_at DESC, s.created_at DESC LIMIT 1
        """).fetchone()
        if session:
            add("socratic_open", "normal", "未完导学", session["title"], "上次的推导还有步骤待完成。",
                "继续推导", f"#/socratic/{session['id']}", 10, session)
    if len(queue) < 3 and not conn.execute("SELECT 1 FROM study_logs WHERE log_date=?", (iso,)).fetchone():
        counts = collect_day_activity(conn, iso)["counts"]
        if any(value for key, value in counts.items() if key != "tasks_total"):
            add("write_study_log", "low", "每日收尾", "写今日学习记录",
                "把今天的进展与卡点沉淀下来，下次 AI 备课更懂你。", "生成记录", "#/logs?new=1", 3)
    if not queue and overview:
        course = overview[0]
        add("plan_course", "low", "开始学习", f"为「{course['title']}」推进下一节",
            "选定下一节的学习目标。", "进入课程", f"#/courses/{course['id']}", course["daily_minutes"],
            {"course_id": course["id"], "course_title": course["title"]})
    return queue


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
    task_counts = conn.execute("""
        SELECT COUNT(*) FILTER (WHERE scheduled_date=:day AND status IN ('pending','in_progress')) AS today_tasks_count,
               COALESCE(SUM(estimated_minutes) FILTER (
                   WHERE scheduled_date=:day AND status IN ('pending','in_progress')), 0) AS today_tasks_minutes,
               COUNT(*) FILTER (WHERE scheduled_date=:day AND status='completed') AS today_completed_tasks_count,
               COUNT(*) FILTER (WHERE scheduled_date=:day) AS today_total_tasks_count,
               COUNT(*) FILTER (WHERE scheduled_date<:day AND status IN ('pending','in_progress')) AS overdue_tasks_count,
               COUNT(*) FILTER (WHERE status='in_progress') AS in_progress_tasks_count
        FROM daily_tasks""", {"day": iso}).fetchone()
    tasks = rows(conn, """
        SELECT t.*, c.title AS course_title FROM daily_tasks t JOIN courses c ON c.id=t.course_id
        WHERE t.status IN ('pending','in_progress')
        ORDER BY CASE WHEN t.status='in_progress' AND t.scheduled_date<=:day THEN 0
                      WHEN t.scheduled_date=:day THEN 1 WHEN t.scheduled_date<:day THEN 2 ELSE 3 END,
                 t.scheduled_date, t.created_at, t.id LIMIT 15""", {"day": iso})
    flashcards = rows(conn, """
        SELECT f.course_id, c.title AS course_title, COUNT(*) AS count
        FROM flashcards f JOIN courses c ON c.id=f.course_id
        WHERE f.status='active' AND (f.next_review_date IS NULL OR f.next_review_date<=?)
        GROUP BY f.course_id ORDER BY count DESC, f.course_id""", (iso,))
    card_count = sum(item["count"] for item in flashcards)
    queue = _action_queue(conn, iso, due, flashcards, card_count, overview)
    return dict(task_counts, today=iso, is_sunday=sunday, weekly_review_prompt=prompt, due_errors=due,
                due_flashcards_count=card_count, due_flashcards_by_course=flashcards,
                next_action=queue[0] if queue else None, action_queue=queue,
                high_frequency_alerts=frequent, careless_habit_alerts=habits,
                chapter_check_suggestions=suggestions, courses_overview=overview, upcoming_tasks=tasks)
