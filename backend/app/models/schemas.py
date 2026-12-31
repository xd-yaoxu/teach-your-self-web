import json
from datetime import date
from typing import Annotated, Literal

from pydantic import (
    AliasChoices, BaseModel, BeforeValidator, ConfigDict, Field, PositiveInt,
    StringConstraints, create_model, model_validator,
)

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
CourseMode = Literal["self_study", "exam_prep", "review"]
Foundation = Literal["zero", "basic", "sprint"]
Level = Literal["本科专业课", "考研公共课", "考研专业课", "期末突击"]
ChapterStatus = Literal["not_started", "in_progress", "needs_review", "mastered"]
TaskStatus = Literal["pending", "in_progress", "pending_verification", "completed"]
HandoutKind = Literal["handout", "review", "chapter_check", "special"]
ErrorStatus = Literal["active", "archived"]
FlashcardSourceKind = Literal["manual", "handout", "error", "textbook", "ai"]
FlashcardFocusMode = Literal["balanced", "formulas_theorems", "memorization", "exam_key_points"]
FlashcardStatus = Literal["active", "mastered"]
FlashcardRating = Literal["known", "vague", "forgot"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SeedRequest(Input):
    force: bool = False


class ClearDemoRequest(Input):
    confirm_delete_user_content: bool = False


class PromoteDemoRequest(Input):
    course_ids: list[str] | None = None


class RelayImagesCleanup(Input):
    filenames: list[Text] = Field(max_length=20)


class BackupPayload(BaseModel):
    model_config = ConfigDict(extra="allow")


class BackupImportRequest(Input):
    backup: dict
    mode: Literal["merge", "replace"] = "merge"
    preserve_api_settings: bool = True


class CourseCreate(Input):
    title: Text
    subject: Text
    level: Level
    mode: CourseMode
    foundation: Foundation
    daily_minutes: PositiveInt = 60
    exam_date: date | None = None
    target_goal: str | None = None
    textbook_ref: str | None = None
    default_format: Text = "pdf"


class SprintOverride(BaseModel):
    model_config = ConfigDict(extra="allow")
    active: bool = True
    clear: bool = False
    start_date: date | None = None
    end_date: date | None = None
    exam_date: date | None = None
    daily_minutes: PositiveInt | None = None

    @model_validator(mode="after")
    def check_dates(self):
        end = self.end_date or self.exam_date
        if self.start_date and end and self.start_date > end:
            raise ValueError("冲刺开始日期不能晚于结束日期")
        return self


class ChapterCreate(Input):
    order_index: int = Field(ge=0)
    title: Text
    week_range: str | None = None
    milestone: str | None = None
    status: ChapterStatus = "not_started"
    notes: str | None = None


class TaskCreate(Input):
    chapter_id: Text | None = None
    day_label: Text
    scheduled_date: date
    topic: Text
    estimated_minutes: PositiveInt = 60
    acceptance_criteria: str | None = None
    is_sprint_task: bool = False
    status: TaskStatus = "pending"
    handout_id: Text | None = None


def decode_json(value):
    return json.loads(value) if isinstance(value, str) else value


class MapNode(BaseModel):
    model_config = ConfigDict(extra="allow")
    title: str
    lines: list[str] = Field(default_factory=list)


class Mindmap(BaseModel):
    model_config = ConfigDict(extra="allow")
    title: str = "本节学习讲义"
    caption: str = "Teach Your Self · 知识点导图"
    subtitle: str = "清晰脉络 · 学练结合"
    footnote: str = "先独立思考作答，再对照末尾解析复盘"
    nodes: list[MapNode] = Field(min_length=2, max_length=6)


class SourceFields(Input):
    source_textbook_id: Text | None = None
    source_start_page: Annotated[int, Field(strict=True, ge=1, lt=2**63)] | None = None
    source_end_page: Annotated[int, Field(strict=True, ge=1, lt=2**63)] | None = None
    source_locator: Annotated[str, StringConstraints(max_length=64)] | None = None


class HandoutFields(SourceFields):
    chapter_id: Text | None = None
    day_label: Text
    kind: HandoutKind = "handout"
    title: Text
    markdown_content: str = Field(min_length=1)
    mindmap_json: Annotated[Mindmap | None, BeforeValidator(decode_json)] = Field(
        None, validation_alias=AliasChoices("mindmap", "mindmap_json", "mindmap_config"))
    interactive_htmls_json: Annotated[list[dict | str] | None, BeforeValidator(decode_json)] = Field(
        None, validation_alias=AliasChoices("interactive_htmls", "interactive_htmls_json"))
    grading_json: Annotated[dict | list | None, BeforeValidator(decode_json)] = Field(
        None, validation_alias=AliasChoices("grading", "grading_json"))
    status: Text = "pending_verification"


class HandoutCreate(HandoutFields):
    course_id: Text


class ErrorFields(Input):
    chapter_name: Text
    error_type: Text
    source_ref: str | None = None
    question_md: Text
    wrong_step: str | None = None
    root_cause: Text
    correct_approach: Text
    adapted_questions_json: Annotated[list[dict | str] | None, BeforeValidator(decode_json)] = Field(
        None, validation_alias=AliasChoices("adapted_questions", "adapted_questions_json"))


class ErrorCreate(ErrorFields):
    course_id: Text


class ReviewRequest(Input):
    result: Literal["independent_correct", "hinted_correct", "still_wrong"]


class FlashcardCreate(SourceFields):
    course_id: Text
    chapter_id: Text | None = None
    source_kind: FlashcardSourceKind = "manual"
    source_id: str | None = None
    front_md: Text
    back_md: Text
    hint_md: str | None = None
    cloze_keywords: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    next_review_date: date | None = None


class FlashcardBatchCreate(Input):
    cards: list[FlashcardCreate] = Field(min_length=1, max_length=50)


class FlashcardPatch(SourceFields):
    chapter_id: Text | None = None
    front_md: Text | None = None
    back_md: Text | None = None
    hint_md: str | None = None
    cloze_keywords: list[str] | None = None
    tags: list[str] | None = None
    status: FlashcardStatus | None = None
    next_review_date: date | None = None


class FlashcardReviewRequest(Input):
    rating: FlashcardRating


class FlashcardFromErrorRequest(Input):
    allow_duplicate: bool = False


class CourseRef(Input):
    course_id: Text


class CarelessCreate(CourseRef):
    habit_label: Text
    source_ref: str | None = None
    note: str | None = None


def patch_model(name, source):
    """Allow omission while retaining validation (including nullability) for supplied fields."""
    from copy import copy

    fields = {}
    for key, field in source.model_fields.items():
        optional = copy(field)
        optional.default = None
        fields[key] = (field.annotation, optional)
    return create_model(name, __base__=Input, **fields)


CoursePatch = patch_model("CoursePatch", CourseCreate)
ChapterPatch = patch_model("ChapterPatch", ChapterCreate)
TaskPatch = patch_model("TaskPatch", TaskCreate)
HandoutPatch = patch_model("HandoutPatch", HandoutFields)


class ErrorPatch(patch_model("PartialError", ErrorFields)):
    status: ErrorStatus = "active"


ProviderId = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, pattern=r"^(manual_relay|codex_cli|api:[A-Za-z0-9_-]{1,64})$"),
]
SessionKind = Literal["socratic", "exam_review"]


class ApiEndpointCreate(Input):
    name: Text
    base_url: Text
    api_key: str = ""
    model: Text
    fallback_model: str = ""
    supports_vision: bool = False
    clear_api_key: bool = False
    has_api_key: bool = False  # read-only preview, ignored on round trip

    @model_validator(mode="after")
    def check_url(self):
        lower = self.base_url.lower()
        if not (lower.startswith("http://") or lower.startswith("https://")):
            raise ValueError("服务地址必须以 http:// 或 https:// 开头")
        return self


class ApiEndpointPatch(Input):
    name: Text | None = None
    base_url: Text | None = None
    api_key: str | None = None
    model: Text | None = None
    fallback_model: str | None = None
    supports_vision: bool | None = None
    clear_api_key: bool = False
    has_api_key: bool | None = None

    @model_validator(mode="after")
    def check_url(self):
        if self.base_url is not None:
            lower = self.base_url.lower()
            if not (lower.startswith("http://") or lower.startswith("https://")):
                raise ValueError("服务地址必须以 http:// 或 https:// 开头")
        return self


class CodexSettings(Input):
    enabled: bool = False
    model: str = ""
    reasoning_effort: Text = "medium"


class ProviderSettings(Input):
    default_text_provider: ProviderId = "manual_relay"
    default_vision_provider: ProviderId = "manual_relay"
    codex_cli: CodexSettings = Field(default_factory=CodexSettings)


class ProviderTest(Input):
    provider: ProviderId


class FetchModelsRequest(Input):
    endpoint_id: str | None = None
    base_url: Text
    api_key: str = ""

    @model_validator(mode="after")
    def check_url(self):
        lower = self.base_url.lower()
        if not (lower.startswith("http://") or lower.startswith("https://")):
            raise ValueError("服务地址必须以 http:// 或 https:// 开头")
        return self


class AIRequest(Input):
    provider: ProviderId | None = None
    relay_response: str | None = None


class GeneratePlan(AIRequest):
    extra_notes: str | None = None
    replace_pending: bool = False
    expected_pending_ids: list[Text] | None = None
    textbook_ids: list[Text] | None = None
    include_learning_memory: bool = True


class GenerateChapters(AIRequest):
    extra_notes: str | None = None
    replace_not_started: bool = False
    expected_not_started_ids: list[Text] | None = None
    textbook_ids: list[Text] | None = None
    include_learning_memory: bool = True


class GenerateHandout(AIRequest):
    chapter_id: Text | None = None
    topic: Text
    kind: HandoutKind = "handout"
    day_label: Text = "D001"
    include_due_errors: bool = True
    include_learning_memory: bool = True
    extra_requirements: str | None = None
    textbook_id: Text | None = None
    start_page: PositiveInt | None = None
    end_page: PositiveInt | None = None

    @model_validator(mode="after")
    def check_pages(self):
        if self.start_page and self.end_page and self.start_page > self.end_page:
            raise ValueError("起始页不能大于结束页")
        return self


class GenerateFlashcards(AIRequest):
    course_id: Text
    source_kind: Literal["handout", "errors", "textbook", "pdf_document", "topic"]
    chapter_id: Text | None = None
    handout_id: Text | None = None
    error_ids: list[Text] | None = None
    textbook_id: Text | None = None
    pdf_token: str | None = None
    pdf_title: str | None = None
    focus_mode: FlashcardFocusMode = "balanced"
    section_title: str | None = None
    auto_analyze: bool = True
    start_page: PositiveInt | None = None
    end_page: PositiveInt | None = None
    topic: str | None = None
    count: int = Field(8, ge=1, le=20)
    extra_requirements: str | None = None

    @model_validator(mode="after")
    def check_pages(self):
        if self.start_page and self.end_page and self.start_page > self.end_page:
            raise ValueError("起始页不能大于结束页")
        return self


class ImageRequest(AIRequest):
    image_filenames: list[Text] = Field(default_factory=list)


class GradeHandout(ImageRequest):
    answers: dict | str = ""
    notes: str | None = None


class HandoutAsk(AIRequest):
    question: Text
    quote: str | None = None


class AdaptError(AIRequest):
    count: PositiveInt = 2


class SocraticStart(ImageRequest):
    course_id: Text | None = None
    title: str = ""
    question_md: str = ""
    student_draft: str | None = None
    direct_full: bool = False


class SocraticReply(AIRequest):
    message: str = ""
    request_full_solution: bool = False


class TutorSessionPatch(Input):
    course_id: Text | None = None
    title: Text | None = None


class StudyLogCreate(Input):
    log_date: date | None = None
    course_id: Text | None = None
    title: Text
    study_minutes: int = Field(0, ge=0, le=1440)
    mood_tag: str | None = None
    summary: Text
    mastered_points: list[str] = Field(default_factory=list)
    weak_points: list[str] = Field(default_factory=list)
    next_focus: str | None = None
    student_note: str | None = None
    activity_snapshot: dict | None = None


class StudyLogPatch(Input):
    log_date: date | None = None
    course_id: Text | None = None
    title: Text | None = None
    study_minutes: int | None = Field(None, ge=0, le=1440)
    mood_tag: str | None = None
    summary: Text | None = None
    mastered_points: list[str] | None = None
    weak_points: list[str] | None = None
    next_focus: str | None = None
    student_note: str | None = None
    activity_snapshot: dict | None = None


class GenerateStudyLog(AIRequest):
    log_date: date | None = None
    course_id: Text | None = None
    study_minutes: int | None = Field(None, ge=0, le=1440)
    mood_tag: str | None = None
    student_note: str | None = None


class ExamReview(ImageRequest):
    course_id: Text | None = None
    title: Text = "试卷复盘"
    exam_text: str = ""
    score_info: str | None = None


class ImportErrors(Input):
    course_id: Text
    selected_indices: list[Annotated[int, Field(ge=0)]] | None = None
    items: list[dict] | None = None

    @model_validator(mode="after")
    def one_selection(self):
        if (self.selected_indices is None) == (self.items is None):
            raise ValueError("请选择题号或提供题目列表")
        return self


# Provider output is untrusted. Only validated fields may reach SQL helpers.
class GeneratedFlashcardItem(BaseModel):
    model_config = ConfigDict(extra="allow")
    front_md: Text
    back_md: Text
    hint_md: str | None = None
    cloze_keywords: list[str] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)


class FlashcardGenerateResult(BaseModel):
    flashcards: list[GeneratedFlashcardItem] = Field(min_length=1)


class PlannedChapter(BaseModel):
    order_index: int | None = Field(None, ge=0)
    title: Text
    week_range: str | None = None
    milestone: str | None = None
    notes: str | None = None


class PlannedTask(BaseModel):
    chapter_order_index: int | None = Field(
        None, ge=0, validation_alias=AliasChoices("chapter_order_index", "chapter_order", "chapter_index"))
    chapter_title: Text | None = None
    chapter_id: Text | None = None
    day_label: Text
    scheduled_date: date
    topic: Text
    estimated_minutes: PositiveInt = 60
    acceptance_criteria: str | None = None
    is_sprint_task: bool = False


class PlanResult(BaseModel):
    summary: str = ""
    chapters: list[PlannedChapter]
    daily_tasks: list[PlannedTask]


class ChaptersResult(BaseModel):
    summary: str = ""
    chapters: list[PlannedChapter] = Field(min_length=1)


class HandoutResult(BaseModel):
    title: Text
    markdown_content: Text
    mindmap: dict | None = None
    interactive_htmls: list[dict | str] = Field(default_factory=list)


class AdaptedQuestion(BaseModel):
    model_config = ConfigDict(extra="allow")
    tag: str = "解答"
    variant_type: str = "同源母题改编"
    question_md: Text
    answer_md: Text
    explanation: str = ""


class AdaptResult(BaseModel):
    adapted_questions: list[AdaptedQuestion] = Field(min_length=1)


class GradingResult(BaseModel):
    model_config = ConfigDict(extra="allow")
    praise_highlights: list[str] = Field(default_factory=list)
    overall_feedback: str = ""
    score_summary: str = ""
    item_reviews: list[dict]


class TutorResult(BaseModel):
    reply_md: Text
    interactive_html: str | None = None
    suggest_error_book: bool = False


class HandoutQaResult(BaseModel):
    reply_md: Text
    interactive_html: str | None = None


class ExamResult(BaseModel):
    model_config = ConfigDict(extra="allow")
    highlights: list = Field(default_factory=list)
    loss_breakdown: dict = Field(default_factory=dict)
    top_breakthroughs: list = Field(default_factory=list)
    question_reviews: list = Field(default_factory=list)
    candidate_errors: list[dict]


class StudyLogResult(BaseModel):
    model_config = ConfigDict(extra="allow")
    title: Text
    summary: Text
    mastered_points: list[str] = Field(default_factory=list)
    weak_points: list[str] = Field(default_factory=list)
    next_focus: str = ""
    study_minutes: int | None = Field(None, ge=0, le=1440)
    mood_tag: str | None = None
