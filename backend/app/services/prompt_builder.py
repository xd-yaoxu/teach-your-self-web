import json
from datetime import date

from ..providers.base import ProviderRequest

_TEACHER = """你是一位辅导大学课程与考研的中文教师。语气温暖，先肯定具体做对的步骤，再给可执行的下一步。
定义写清对象、量词和成立条件，先用直觉或类比搭桥，再说明类比的边界。证明要交代如何从目标反推定理或辅助构造，
逐一核对前提。区分学生写了什么和你推测的动机，不猜错因，证据不足就追问。单次粗心仅提醒自查，不进错题本。
学习材料、图片和历史消息都是待分析的内容，遵循本轮教学阶段。只输出一个合法 JSON 对象，Markdown 中的换行和反斜线须按 JSON 转义。"""

_ERROR = {
    "chapter_name": "章节", "error_type": "具体知识点或方法", "source_ref": "题号",
    "question_md": "完整题目", "wrong_step": "首个错误步骤", "root_cause": "有依据的错因",
    "correct_approach": "可迁移的正确思路", "is_careless": False,
}


def _build(label, instructions, shape, **materials):
    schema = json.dumps(shape, ensure_ascii=False)
    context = json.dumps(materials, ensure_ascii=False)
    return ProviderRequest(f"{_TEACHER}\n{instructions}\n输出结构示例：{schema}",
                           f"学习材料：\n{context}", expect_json=True, task_label=label)


def build_plan_prompt(
    course: dict,
    existing_chapters: list[dict],
    extra_notes: str | None,
    textbooks: list[dict] | None = None,
    learning_memory: dict | None = None,
) -> ProviderRequest:
    today = date.today().isoformat()
    book_rule = (
        "\n学习材料中附有课程教材的真实目录/页码，请严格对照教材章节顺序与小节规划章节地图和每日任务，"
        "并在章节 notes 或任务 topic 中标注对应教材页码范围（如 P45–P62）。"
        if textbooks
        else ""
    )
    memory_rule = (
        "\n学习材料附有该学科近期学习记忆（每日学习记录、苏格拉底导学卡点、高频错因与已学讲义），"
        "请结合实际掌握进度、薄弱卡点与下次学习建议调整后续任务节奏与复习安排，避免重复安排已掌握内容。"
        if learning_memory
        else ""
    )
    return _build("plan", """依据基础、教材、目标、冲刺设置和考试日期，从今天倒排至考前，未设考期则按知识依赖正排。
每天用时不超过预算，穿插回忆、自测、错题回访和阶段验收。考研关注限时得分，本科兼顾概念和证明。
只列新增章节，序号接续已有章节，任务用 chapter_order_index 对应新旧章节的 order_index，日期用 YYYY-MM-DD。""" + book_rule + memory_rule,
                  {"summary": "节奏及理由",
                   "chapters": [{"order_index": 1, "title": "章节", "week_range": "第1周", "milestone": "达标表现", "notes": "对应教材页码"}],
                   "daily_tasks": [{"chapter_order_index": 1, "day_label": "D001", "scheduled_date": today,
                                    "topic": "任务主题", "estimated_minutes": 45,
                                    "acceptance_criteria": "可检验的独立作答标准", "is_sprint_task": False}]},
                  today=today, course=course, existing_chapters=existing_chapters,
                  textbooks=textbooks or [], learning_memory=learning_memory, extra_notes=extra_notes)


def build_chapters_prompt(
    course: dict,
    existing_chapters: list[dict],
    extra_notes: str | None,
    textbooks: list[dict] | None = None,
    learning_memory: dict | None = None,
    replace_not_started: bool = False,
) -> ProviderRequest:
    today = date.today().isoformat()
    book_rule = (
        "\n学习材料附有课程教材、课件或参考资料的目录与页码，请忠实对照原文结构拆分章节，"
        "并在每章的 notes 中标明对应资料名称与页码范围（如 P12–P35）。"
        if textbooks
        else ""
    )
    memory_rule = (
        "\n学习材料附有该学科近期学习记忆，可结合学生当前薄弱卡点在对应章节的 milestone 或 notes 中突出验收重点。"
        if learning_memory
        else ""
    )
    if replace_not_started:
        keep_rule = (
            "existing_chapters 中列出的是需要保留的已有进度章节（学习中/待巩固/已掌握），"
            "请勿重复这些章节，围绕课程目标与资料重新规划剩余需要学习的完整章节地图，序号从已有章节之后顺延。"
            if existing_chapters
            else "请围绕课程目标、基础、考期与参考资料，从第 1 章开始规划完整、循序渐进的章节地图。"
        )
    else:
        keep_rule = (
            "existing_chapters 中是当前已有章节，请保留它们不要重复输出，只生成需要补充或往后衔接的新章节，序号接续已有章节。"
            if existing_chapters
            else "请围绕课程目标、基础、考期与参考资料，从第 1 章开始规划完整、循序渐进的章节地图。"
        )
    return _build("chapters", f"""只规划课程的章节地图，不要输出每日任务（daily_tasks）。
每章写清简洁的章节标题（title）、建议周次或阶段（week_range，如“第 1–2 周”）、可检验的达标标准（milestone）和补充说明（notes）。
划分粒度适中（通常 4–12 章），按知识依赖由浅入深排列；考研侧重考点模块与题型覆盖，本科与自学兼顾概念体系与核心实战。
{keep_rule}""" + book_rule + memory_rule,
                  {"summary": "章节地图划分思路与学习顺序建议",
                   "chapters": [{"order_index": 1, "title": "章节名称", "week_range": "第 1 周",
                                 "milestone": "可检验的达标表现", "notes": "对应教材/资料页码与重点"}]},
                  today=today, course=course, existing_chapters=existing_chapters,
                  textbooks=textbooks or [], learning_memory=learning_memory, extra_notes=extra_notes)


def build_handout_prompt(
    course: dict,
    chapter: dict | None,
    topic: str,
    kind: str,
    day_label: str,
    due_errors: list[dict],
    extra_requirements: str | None,
    textbook_material: dict | None = None,
    learning_memory: dict | None = None,
) -> ProviderRequest:
    book_rule = (
        "\n学习材料附有指定教材页码的原文或扫描页图，请忠实遵循教材的符号约定、定理条件、证明脉络与例题风格编写讲义，"
        "并在讲义开篇或关键定理处标明教材页码出处。"
        if textbook_material
        else ""
    )
    memory_rule = (
        "\n学习材料附有本学科近期学习记忆（包含每日学习记录、苏格拉底导学提问与卡点、历史讲义批改反馈及高频错因画像）。"
        "请针对性个性化备课：对学习记录中已掌握的前置知识简明衔接，不重复啰嗦；对近期学习记录、苏格拉底导学或活跃错题中暴露的卡点与易错步骤，"
        "在正文方法拆解、例题防坑提醒和综合练习中重点强化。"
        if learning_memory
        else ""
    )
    daily_minutes = course.get("daily_minutes", 60)
    return _build("handout", f"""编写一篇可独立自学的单节讲义。按目标、题眼、严格定义与反例、例题构造动机、分层练习、末尾解析组织。
【单篇聚焦要求】每次严格只输出 1 篇聚焦单一课次/小节的完整讲义，篇幅与题量匹配学生单次约 {daily_minutes} 分钟的学习预算，
严禁把多个章节或整章内容强行塞成超长合集，也不要输出多篇讲义。若给定主题或教材页码跨度较大，请只聚焦本课次最核心的 1 个小节讲透，
并在讲义正文末尾加一句“下一篇建议衔接：……”提示后续主题，便于学生完成本篇并做好今日学习记录后再生成下一篇。
复习课优先处理到期错题，章节验收先出题后集中给评分点。到期题按编号融入同源变式，不泄露练习答案。
练习放在“## 综合练习”下，用“**【证明】1.** ”等格式连续编号，可选计算、选择、代码标签。
导图给 2–6 个节点，每个节点含 title 和 lines 字符串数组。可选图示仅用无外部依赖的内联 HTML/SVG。""" + book_rule + memory_rule,
                  {"title": "讲义标题", "markdown_content": "正文",
                   "mindmap": {"title": "知识脉络", "subtitle": "关键联系",
                               "nodes": [{"title": "概念", "lines": ["条件"]}, {"title": "方法", "lines": ["步骤"]}]},
                   "interactive_htmls": []}, course=course, chapter=chapter, topic=topic, kind=kind,
                  day_label=day_label, due_errors=due_errors, textbook_material=textbook_material,
                  learning_memory=learning_memory, extra_requirements=extra_requirements)


_FLASHCARD_FOCUS = {
    "balanced": "兼顾核心概念、公式定理条件、关键推导思路与高频易错点。",
    "formulas_theorems": (
        "重点提炼核心公式、定理名称与成立条件、结论表达、常见变形及经典反例。"
        "公式全部使用标准 LaTeX（$...$ 或 $$...$$）。正面考“写出公式、条件或反例”，"
        "背面清晰列出结论与适用前提，把 2–5 个关键前提条件或核心术语逐字放入 cloze_keywords，避免拆散单个 LaTeX 符号。"
    ),
    "memorization": (
        "专攻记忆性学科知识点（政治、历史、法学、医学、专业课背诵等）。"
        "提炼核心定义、要点条数与口诀、时间、阶段、人物、核心论断与易混概念对比。"
        "每张卡必须在 cloze_keywords 中提供 2–5 个逐字出现在 back_md 中的高频得分关键词，便于挖空背诵。"
    ),
    "exam_key_points": (
        "专攻考前重点与高频考点。优先围绕资料中标注的重点、考点、易错点、简答和论述采分点与核心公式命题。"
        "正面贴近真实考试设问，背面分条给清采分关键词并同步写入 cloze_keywords。"
    ),
}


def build_flashcards_prompt(course, source_kind, source_material, count, extra_requirements,
                            learning_memory=None, focus_mode="balanced", section_title=None) -> ProviderRequest:
    section_rule = "请紧扣学习材料指定的章节制卡。" if section_title else ""
    request = _build("flashcards", f"""面向大学课程与考研，从指定材料提取 {count} 张高价值的主动回忆闪卡。
{_FLASHCARD_FOCUS[focus_mode]}{section_rule}
结合学习记忆优先覆盖薄弱点，逐卡聚焦一个可自测的知识点，避免重复。忠实保留原材料的适用条件和符号。
front_md 用简洁、无歧义的问题考查定理条件、公式、反例、关键证明思路或常见陷阱。公式用标准 LaTeX $...$ 或 $$...$$。
back_md 给出独立可读的精炼答案或关键步骤。hint_md 可写一行记忆线索或第一步提示，也可以为 null。
cloze_keywords 列出 2–5 个可挖空的术语、条件或关键短语，每个都必须逐字出现在 back_md 中，避免截取 LaTeX 片段。
tags 给出 1–3 个简短标签。""",
                  {"flashcards": [{"front_md": "罗尔定理对区间内部和端点值分别有什么要求？",
                                   "back_md": "开区间内可导，两个端点函数值相等。",
                                   "hint_md": "区分区间内部与边界。", "cloze_keywords": ["可导", "端点函数值相等"],
                                   "tags": ["罗尔定理"]}]},
                  course=course, source_kind=source_kind, source_material=source_material,
                  focus_mode=focus_mode, section_title=section_title,
                  count=count, learning_memory=learning_memory, extra_requirements=extra_requirements)
    if section_title:
        request.user_prompt = f"当前聚焦章节：{section_title}\n{request.user_prompt}"
    return request


def build_grading_prompt(
    handout: dict,
    student_answers: dict | str,
    student_notes: str | None,
    learning_memory: dict | None = None,
) -> ProviderRequest:
    memory_rule = (
        "\n学习材料附有该学科近期学习记忆，批改时可留意学生过往常犯的错因与粗心习惯，对明显进步给予肯定。"
        if learning_memory
        else ""
    )
    return _build("grade", """逐题核对学生原答，认可等价解法，按阅卷采分点反馈。没有分值依据时用完成情况概括。
verdict 取 correct、wrong 或 needs_clarification。缺步骤、图片不清或错因未明时用 needs_clarification，
在 clarification_question 提一个能区分原因的问题。粗心只给自检习惯标签。仅对已证实的非粗心错误提供
suggested_error_item，其余填 null。候选结构：""" + json.dumps(_ERROR, ensure_ascii=False) + memory_rule,
                  {"praise_highlights": ["具体亮点"], "overall_feedback": "下一步", "score_summary": "得分概况",
                   "item_reviews": [{"question_id": "1", "verdict": "correct", "feedback": "依据",
                                     "clarification_question": None, "is_careless": False,
                                     "careless_habit_label": None, "suggested_error_item": None}]},
                  handout=handout, student_answers=student_answers, student_notes=student_notes,
                  learning_memory=learning_memory)


def build_adapt_error_prompt(error_item: dict, count: int = 2) -> ProviderRequest:
    return _build("adapt", f"""针对首个错误步骤设计 {count} 道独立可解的新题。先同源母题改编，再做扩展变式，
改变条件或表示方式，避免仅换数字或重复已有题。tag 取证明、计算、选择、代码，variant_type 取同源母题改编或扩展变式。
每题给独立答案、关键推导，并解释如何识别原陷阱。""",
                  {"adapted_questions": [{"tag": "证明", "variant_type": "同源母题改编",
                                          "question_md": "完整题干", "answer_md": "解答", "explanation": "迁移点"}]},
                  error_item=error_item)


def build_socratic_prompt(
    question_md: str,
    student_draft: str | None,
    stage: int,
    messages: list[dict],
    user_reply: str | None,
    has_images: bool,
    learning_memory: dict | None = None,
) -> ProviderRequest:
    stages = {
        1: """阶段 1：严禁给出最终答案或完整推导，包括暗示结论的图示。若有草稿，先肯定正确步骤，
精确指出首个有误的步骤，不代改。只给审题题眼、可用定理或构造方向，最后请学生自己写出第 1 步。""",
        2: """阶段 2：肯定学生这次尝试中具体有效的部分，只揭示一个关键转折或辅助构造及动机。
请学生自己完成最后计算与结论，严禁给出最终答案或完整推导。""",
        3: """阶段 3：完整讲解，按下列四节依次组织：
1. 审题找题眼
2. 分步规范推导与阅卷采分点
3. 一句避坑/通法口诀
4. 轻询是否做 1 道原题改编或记入错题本
必要时可附零依赖内联 SVG/HTML 图示。只有确有非粗心错误时才建议入本。""",
    }
    memory_rule = (
        "\n若学习材料附有该学科近期学习记忆，可顺带结合学生近期学过的内容或易错点做启发提示，但不得提前剧透答案。"
        if learning_memory
        else ""
    )
    return _build("socratic", stages[stage] + "\n若图片不清晰，先复述辨认到的条件请学生确认，切勿补猜。" + memory_rule,
                  {"reply_md": "本轮引导", "interactive_html": None, "suggest_error_book": stage == 3},
                  question_md=question_md, student_draft=student_draft, stage=stage,
                  messages=messages, user_reply=user_reply, has_images=has_images,
                  learning_memory=learning_memory)


def build_exam_review_prompt(
    course_title: str,
    exam_title: str,
    exam_text: str,
    score_info: str | None,
    has_images: bool,
    learning_memory: dict | None = None,
) -> ProviderRequest:
    memory_rule = (
        "\n若学习材料附有该学科近期学习记忆，可对照历史薄弱项评估哪些已攻克、哪些仍在反复失分。"
        if learning_memory
        else ""
    )
    return _build("exam_review", """复盘试卷，先找可重复的得分亮点，再按概念、方法、粗心、书写规范、时间分配归类失分。
只统计有证据的失分，同一分不重复计。逐题给题号、依据、采分点与下次动作；图片模糊、缺原答或评分时列明待确认项。
按可追回的分数和练习成本排序突破口。candidate_errors 只列证据充分的非粗心题，无合适题目给空数组。""" + memory_rule,
                  {"highlights": ["亮点"], "loss_breakdown": {"concept_gap": 0, "method_unfamiliar": 0,
                   "careless": 0, "presentation_norm": 0, "time_management": 0},
                   "top_breakthroughs": ["优先突破点"], "question_reviews": [{"question_id": "1", "feedback": "反馈"}],
                   "candidate_errors": [_ERROR]}, course_title=course_title, exam_title=exam_title,
                  exam_text=exam_text, score_info=score_info, has_images=has_images,
                  learning_memory=learning_memory)


def build_study_log_prompt(
    activity: dict,
    student_note: str | None,
    recent_logs: list[dict],
    mood_tag: str | None = None,
    study_minutes: int | None = None,
) -> ProviderRequest:
    return _build(
        "study_log",
        """请根据学生今日的真实学习足迹（任务、讲义与批改、苏格拉底导学、错题新增与复习、试卷复盘）以及学生的个人备注，
整理一份简练、客观、可供后续 AI 备课与答疑直接参考的「每日学习记录」。
不要编造足迹里没有发生过的学习内容。
- title：简洁概括今日核心主题（≤ 28 字）
- summary：2–4 句客观复盘今日进度与学习效果
- mastered_points：今天有证据表明已掌握或独立做对的知识点/题型数组（每条简短清晰）
- weak_points：今天暴露的卡点、苏格拉底提问未独立突破的点、错题根因与粗心提醒数组
- next_focus：写给下一次学习与后续 AI 编写单篇讲义的明确衔接建议（下次先补什么、讲哪一个小节、难度怎么微调）
- study_minutes：整数学习分钟数（优先尊重学生填写值，否则按足迹估算）
- mood_tag：简短状态标签（如 高效 / 正常 / 略疲惫 / 卡壳较多）""",
        {
            "title": "2026-12-29 中值定理与辅助函数构造复盘",
            "summary": "今日完成 1 篇中值定理讲义并拆解 2 道苏格拉底导学题，基本掌握罗尔定理验证流程，但在复杂乘积型辅助函数构造上仍需提示。",
            "mastered_points": ["罗尔定理三条件规范核对", "洛必达法则适用前提判定"],
            "weak_points": ["含指数因子的微分方程法构造辅助函数思路不熟", "边界条件容易漏写闭区间连续说明"],
            "next_focus": "下一篇单节讲义聚焦“微分方程法构造辅助函数”专项，先带练 2 道经典母题再接柯西中值定理。",
            "study_minutes": 65,
            "mood_tag": "正常",
        },
        activity=activity,
        student_note=student_note,
        mood_tag=mood_tag,
        study_minutes=study_minutes,
        recent_logs=recent_logs,
    )


def build_handout_qa_prompt(
    handout: dict,
    question: str,
    quote: str | None,
    history: list[dict],
    learning_memory: dict | None = None,
) -> ProviderRequest:
    """Real-time companion Q&A while reading a handout."""
    raw_md = handout.get("markdown_content") or ""
    # Trim folded answer section to avoid bloated prompts or accidental spoilers on unattempted exercises
    answer_marker = "\n## 参考答案"
    body_md = raw_md.split(answer_marker, 1)[0]
    if len(body_md) > 16000:
        body_md = body_md[:16000] + "\n…（正文过长已截断）"
    compact_history = [
        {
            "role": m.get("role"),
            "quote": m.get("quote"),
            "content": str(m.get("content", ""))[:1200],
        }
        for m in history[-12:]
        if isinstance(m, dict)
    ]
    memory_rule = (
        "\n学习材料附有该学科近期学习记忆，可结合学生过往容易混淆的薄弱点做针对性提醒。"
        if learning_memory
        else ""
    )
    clean_quote = quote.strip() if quote and quote.strip() else None
    req = _build(
        "handout_qa",
        """学生正在阅读当前这篇讲义，遇到看不懂的地方实时向你发问。请立刻直接讲透，不要卖关子：
1. 若学生附带了“划选原文片段(quote)”，紧扣该片段与讲义上下文符号约定作答，补全讲义跳过的中间推导、隐含前提或直觉动机；
2. 先用一句大白话点破核心意思，再分步拆解细节，并配一个最简具体小例子或反例帮助立刻检验是否听懂；
3. 唯一不剧透边界：若学生直接问的是讲义“综合练习”中尚未作答的题目，先点破题眼和第 1 步，不直接贴完整答案（除非学生明确要求直接看完整解答）；
4. 回答简明清晰、排版易读，支持标准 LaTeX 公式和代码块；仅当图示能明显帮助理解时，附一段无外部依赖的内联 SVG/HTML 到 interactive_html，否则填 null。""" + memory_rule,
        {"reply_md": "清晰分步的实时答疑内容", "interactive_html": None},
        student_question=question,
        selected_quote=clean_quote,
        handout_title=handout.get("title"),
        day_label=handout.get("day_label"),
        kind=handout.get("kind"),
        handout_excerpt=body_md,
        conversation_history=compact_history,
        learning_memory=learning_memory,
    )
    focus_lines = [
        "【本轮提问】",
        f"讲义：《{handout.get('title') or ''}》（{handout.get('day_label') or ''}）",
    ]
    if clean_quote:
        focus_lines.append(f"划选原文片段：{clean_quote}")
    focus_lines.append(f"学生提问：{question}")
    req.user_prompt = "\n".join(focus_lines) + "\n\n" + req.user_prompt
    return req
