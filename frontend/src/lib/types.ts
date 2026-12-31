export type ProviderName = 'manual_relay' | 'codex_cli' | `api:${string}`;
export type VisionProviderName = 'manual_relay' | `api:${string}`;

export interface ApiEndpoint {
  id: string;
  name: string;
  base_url: string;
  api_key: string;
  has_api_key: boolean;
  model: string;
  fallback_model: string;
  supports_vision: boolean;
}

export type CourseMode = 'self_study' | 'exam_prep' | 'review';
export type Foundation = 'zero' | 'basic' | 'sprint';
export type Level = '本科专业课' | '考研公共课' | '考研专业课' | '期末突击';
export type ChapterStatus = 'not_started' | 'in_progress' | 'needs_review' | 'mastered';
export type TaskStatus = 'pending' | 'in_progress' | 'pending_verification' | 'completed';
export type HandoutKind = 'handout' | 'review' | 'chapter_check' | 'special';
export type ReviewResult = 'independent_correct' | 'hinted_correct' | 'still_wrong';

export interface SprintOverride {
  active?: boolean;
  start_date?: string;
  end_date?: string;
  exam_date?: string;
  daily_minutes?: number;
}

export interface Course {
  id: string;
  title: string;
  subject: string;
  level: Level;
  mode: CourseMode;
  foundation: Foundation;
  daily_minutes: number;
  exam_date: string | null;
  target_goal: string | null;
  textbook_ref: string | null;
  sprint_override: SprintOverride | null;
  created_at: string;
  updated_at: string;
}

export interface Chapter {
  id: string;
  course_id: string;
  order_index: number;
  title: string;
  week_range: string | null;
  milestone: string | null;
  status: ChapterStatus;
  notes: string | null;
}

export interface Task {
  id: string;
  course_id: string;
  chapter_id: string | null;
  day_label: string;
  scheduled_date: string;
  topic: string;
  estimated_minutes: number;
  acceptance_criteria: string | null;
  is_sprint_task: boolean;
  status: TaskStatus;
  handout_id: string | null;
  course_title?: string;
}

export interface TextbookTocItem {
  level: number;
  title: string;
  page: number;
}

export type MaterialFileType = 'pdf' | 'pptx' | 'docx' | 'markdown' | 'text' | 'code';

export interface Textbook {
  id: string;
  course_id: string;
  title: string;
  original_filename: string;
  stored_filename: string;
  file_size: number;
  page_count: number;
  toc: TextbookTocItem[] | null;
  has_text_layer: boolean;
  notes: string | null;
  file_url: string;
  file_type?: MaterialFileType;
  /** With the dot, such as ".pptx". */
  file_ext?: string;
  can_inline_preview?: boolean;
  created_at: string;
}

/** Extracted text of some pages. Every page starts with its own "--- 第 N 页 ---" line, and pages without text are left out. */
export interface MaterialExcerpt {
  mode: 'text' | 'scanned';
  title: string;
  start_page: number;
  end_page: number;
  page_count: number;
  text: string;
  truncated: boolean;
}

/** Where a handout or a card came from. Only there while the material still exists. */
export interface SourceRefInfo {
  textbook_id: string;
  title: string;
  file_type: MaterialFileType;
  can_inline_preview: boolean;
  page_count: number;
  start_page: number | null;
  end_page: number | null;
  /** How the pages were found: "manual", "toc", "section", "auto_pages" or "fallback" for the first few pages. */
  locator: string | null;
}

interface SourceFields {
  source_textbook_id?: string | null;
  source_start_page?: number | null;
  source_end_page?: number | null;
  source_locator?: string | null;
  source_ref_info?: SourceRefInfo | null;
}

/** Which pages the backend would pick for a topic when none are given. */
export interface SourceLocateResult {
  matched: boolean;
  start_page: number | null;
  end_page: number | null;
  locator: 'toc' | 'fallback' | 'scan_required' | 'unsupported';
  message: string;
}

export interface MemorySummary {
  study_log_count: number;
  socratic_count: number;
  active_error_count: number;
  recent_handout_count: number;
  exam_review_count: number;
}

export interface SocraticPreview {
  id: string;
  course_id: string | null;
  kind: 'socratic';
  title: string;
  stage: number;
  question_md: string;
  created_at: string;
  updated_at: string;
}

export interface DayActivityCounts {
  tasks_completed: number;
  tasks_total: number;
  handouts: number;
  socratic: number;
  exam_reviews: number;
  errors_added: number;
  errors_reviewed: number;
  careless: number;
  chapters_updated: number;
  /** Every rating counts, also several for one card. */
  flashcards_attempts?: number;
}

export interface DayActivity {
  log_date: string;
  course_id: string | null;
  course_title: string;
  estimated_minutes: number;
  counts: DayActivityCounts;
  tasks_today: { id: string; course_id: string; course_title: string; day_label: string; topic: string; estimated_minutes: number; status: string }[];
  handouts_touched: { id: string; course_id: string; course_title: string; day_label: string; kind: string; title: string; status: string; score_summary: string | null; overall_feedback: string | null }[];
  socratic_sessions: { id: string; course_id: string | null; course_title: string; title: string; stage: number; question_preview: string; draft_preview: string; last_reply_preview: string }[];
  exam_reviews: { id: string; course_id: string | null; course_title: string; title: string; top_breakthroughs: string[] }[];
  errors_added: { id: string; code: string; course_id: string; course_title: string; chapter_name: string; error_type: string; root_cause: string }[];
  errors_reviewed: { id: string; code: string; course_id: string; course_title: string; error_type: string; result: string }[];
  careless_logged: { id: string; course_id: string; course_title: string; habit_label: string; note: string }[];
  chapters_updated: { id: string; course_id: string; course_title: string; title: string; status: string }[];
}

export interface StudyLog {
  id: string;
  log_date: string;
  course_id: string | null;
  course_title?: string;
  title: string;
  study_minutes: number;
  mood_tag: string | null;
  summary: string;
  mastered_points: string[] | null;
  weak_points: string[] | null;
  next_focus: string | null;
  student_note: string | null;
  activity_snapshot?: DayActivity | null;
  created_at: string;
  updated_at?: string;
}

export interface TodayActivityResponse {
  activity: DayActivity;
  draft: {
    log_date: string;
    course_id: string | null;
    title: string;
    study_minutes: number;
    mood_tag: string;
    summary: string;
    mastered_points: string[];
    weak_points: string[];
    next_focus: string;
  };
  existing_logs: StudyLog[];
}

export interface CourseDetail extends Course {
  chapters: Chapter[];
  tasks: Task[];
  textbooks?: Textbook[];
  memory_summary?: MemorySummary;
  recent_socratic?: SocraticPreview[];
  recent_study_logs?: StudyLog[];
}

export interface StudyTimelinePoint {
  date: string;
  minutes: number;
  log_count: number;
  activity_count: number;
}

export interface StudyMilestone {
  kind: 'study_log' | 'handout' | 'socratic' | 'exam_review' | 'error';
  id: string;
  date: string;
  title: string;
  detail: string;
  badge: string;
}

export interface CourseStudyOverview {
  course_id: string;
  course_title: string;
  subject: string;
  level: Level;
  daily_minutes: number;
  exam_date: string | null;
  days_to_exam: number | null;
  generated_at: string;
  stats: {
    total_chapters: number;
    mastered_chapters: number;
    in_progress_chapters: number;
    needs_review_chapters: number;
    progress_percent: number;
    total_tasks: number;
    completed_tasks: number;
    pending_tasks: number;
    total_handouts: number;
    graded_handouts: number;
    total_study_logs: number;
    total_study_minutes: number;
    logged_days: number;
    current_streak_days: number;
    last_study_date: string | null;
    active_errors: number;
    archived_errors: number;
    total_errors: number;
    due_errors_today: number;
    socratic_count: number;
    exam_review_count: number;
    careless_count: number;
  };
  recent_14d_timeline: StudyTimelinePoint[];
  knowledge_snapshot: {
    mastered_points: string[];
    persistent_weak_points: { point: string; mentions: number }[];
    top_error_types: { error_type: string; active: number; archived: number; total: number }[];
    frequent_careless_habits: { habit: string; count: number }[];
    latest_next_focus: { log_id: string; log_date: string; log_title: string; text: string } | null;
    latest_exam_breakthroughs: string[];
  };
  recent_milestones: StudyMilestone[];
}

export interface AllCoursesOverview {
  generated_at: string;
  totals: {
    course_count: number;
    total_study_logs: number;
    total_study_minutes: number;
    logged_days: number;
    current_streak_days: number;
    total_handouts: number;
    total_socratic: number;
    total_active_errors: number;
    total_archived_errors: number;
  };
  courses: CourseStudyOverview[];
}

export interface MindmapNode {
  title: string;
  lines: string[];
}

export interface Mindmap {
  title?: string;
  caption?: string;
  subtitle?: string;
  footnote?: string;
  nodes: MindmapNode[];
}

export type InteractiveHtml = string | { title?: string; html?: string; [key: string]: unknown };

/** Loose on purpose: grading and candidate errors come from a model. */
export type RawErrorItem = Record<string, unknown>;

export interface ItemReview {
  question_id?: string | number;
  verdict?: string;
  feedback?: string;
  clarification_question?: string | null;
  is_careless?: boolean;
  careless_habit_label?: string | null;
  suggested_error_item?: RawErrorItem | null;
  [key: string]: unknown;
}

export interface Grading {
  praise_highlights?: string[];
  overall_feedback?: string;
  score_summary?: string;
  item_reviews?: ItemReview[];
}

export interface Submission {
  answers?: Record<string, unknown> | string;
  notes?: string | null;
  image_filenames?: string[];
  submitted_at?: string;
}

export interface Handout extends SourceFields {
  id: string;
  course_id: string;
  chapter_id: string | null;
  day_label: string;
  kind: HandoutKind;
  title: string;
  markdown_content: string;
  mindmap: Mindmap | null;
  interactive_htmls: InteractiveHtml[] | null;
  submissions: Submission[] | null;
  grading: Grading | unknown[] | null;
  compact_pdf_path: string | null;
  loose_pdf_path: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface PdfExport {
  pdf_available: boolean;
  compiler?: string;
  fallback?: string;
  message?: string;
  compact_pdf_path?: string;
  loose_pdf_path?: string;
}

export interface ScheduleNode {
  step: number;
  due_date: string;
  result: ReviewResult | null;
  reviewed_at: string | null;
  is_extra: boolean;
}

export type AdaptedQuestion =
  | string
  | {
      tag?: string;
      variant_type?: string;
      question_md?: string;
      answer_md?: string;
      explanation?: string;
      [key: string]: unknown;
    };

export interface ErrorItem {
  id: string;
  code: string;
  course_id: string;
  chapter_name: string;
  error_type: string;
  source_ref: string | null;
  question_md: string;
  wrong_step: string | null;
  root_cause: string;
  correct_approach: string;
  adapted_questions: AdaptedQuestion[] | null;
  ebbinghaus_schedule: ScheduleNode[];
  next_review_date: string | null;
  review_count: number;
  independent_correct_streak: number;
  status: 'active' | 'archived';
  created_at: string;
  course_title?: string;
  overdue_days?: number;
}

export interface ReviewResponse extends ErrorItem {
  schedule: ScheduleNode[];
  message: string;
}

export interface CarelessLog {
  id: string;
  course_id: string;
  habit_label: string;
  source_ref: string | null;
  note: string | null;
  created_at: string;
}

export interface CarelessLogCreated extends CarelessLog {
  habit_count: number;
  alert: boolean;
}

export interface CourseOverview extends Course {
  course_id: string;
  total_chapters: number;
  mastered_chapters: number;
  in_progress_chapters: number;
  active_error_count: number;
  progress_percent: number;
  days_to_exam: number | null;
  sprint_active: boolean;
}

export type FlashcardSource = 'manual' | 'handout' | 'error' | 'textbook' | 'ai';
export type FlashcardRating = 'known' | 'vague' | 'forgot';
export type FlashcardFocusMode = 'balanced' | 'formulas_theorems' | 'memorization' | 'exam_key_points';

export interface PdfSection {
  index: number;
  title: string;
  start_page: number;
  end_page: number;
  page_span: number;
  char_count: number;
  /** 0 to 100, relative to the densest section of the same file. */
  priority_score: number;
  detected_focus: FlashcardFocusMode;
  highlights: string[];
  preview: string;
}

/** Despite the name it covers every material format. The routes kept their old paths. */
export interface PdfAnalysis {
  file_type?: MaterialFileType;
  title: string;
  page_count: number;
  has_text_layer: boolean;
  toc: TextbookTocItem[];
  suggested_focus: FlashcardFocusMode;
  suggested_focus_reason: string;
  recommended_count: number;
  total_chars: number;
  key_signals: { formula_hits: number; theorem_hits: number; exam_point_hits: number; concept_hits: number };
  sections: PdfSection[];
}

export interface PdfUploadAnalysis extends PdfAnalysis {
  pdf_token: string;
  original_filename: string;
  file_size: number;
}

export interface TextbookAnalysis extends PdfAnalysis {
  textbook_id: string;
  course_id: string;
}

export interface Flashcard extends SourceFields {
  id: string;
  course_id: string;
  chapter_id: string | null;
  course_title: string;
  chapter_title: string | null;
  source_kind: FlashcardSource;
  source_id: string | null;
  front_md: string;
  back_md: string;
  hint_md: string | null;
  cloze_keywords: string[];
  tags: string[];
  ease_level: number;
  review_count: number;
  lapse_count: number;
  streak: number;
  next_review_date: string | null;
  last_reviewed_at: string | null;
  status: 'active' | 'mastered';
  is_due: boolean;
  created_at: string;
  updated_at: string;
}

export interface FlashcardReview extends Flashcard {
  rating: FlashcardRating;
  /** How many places further back the card returns in this round. null when it is done for today. */
  requeue_after: number | null;
  message: string;
}

export interface FlashcardStats {
  total: number;
  active: number;
  mastered: number;
  due_today: number;
  reviewed_today: number;
  by_course: { course_id: string; course_title: string; total: number; active: number; mastered: number; due_today: number }[];
}

export type SearchKind = 'course' | 'handout' | 'error' | 'flashcard' | 'socratic' | 'exam_review' | 'study_log' | 'textbook';

export interface SearchItem {
  type: SearchKind;
  id: string;
  title: string;
  subtitle: string;
  snippet: string;
  course_id: string | null;
  course_title: string | null;
  badge: string;
  route: string;
  updated_at: string | null;
}

export interface SearchResponse {
  query: string;
  recent: boolean;
  total: number;
  counts: Record<string, number>;
  items: SearchItem[];
}

export interface NextAction {
  kind: string;
  urgency: 'high' | 'normal' | 'low';
  badge: string;
  title: string;
  reason: string;
  cta_label: string;
  route: string;
  course_id: string | null;
  course_title: string | null;
  estimated_minutes: number;
}

export interface BackupPreview {
  valid: boolean;
  exported_at: string | null;
  sanitized: boolean;
  counts: Record<string, number>;
  current_counts: Record<string, number>;
  warnings: string[];
}

export interface BackupImportResult {
  mode: 'merge' | 'replace';
  imported: Record<string, number>;
  skipped: Record<string, number>;
  total_imported: number;
  total_skipped: number;
  warnings: string[];
}

export interface Dashboard {
  today: string;
  is_sunday: boolean;
  weekly_review_prompt: string | null;
  due_errors: ErrorItem[];
  high_frequency_alerts: { course_id: string; course_title: string; error_type: string; count: number }[];
  careless_habit_alerts: { course_id: string; course_title: string; habit_label: string; count: number }[];
  chapter_check_suggestions: {
    course_id: string;
    course_title: string;
    chapter_id: string;
    chapter_title: string;
    status: ChapterStatus;
  }[];
  courses_overview: CourseOverview[];
  /** At most 15. The counts below cover all tasks. */
  upcoming_tasks: Task[];
  /** Pending and in progress. */
  today_tasks_count?: number;
  today_tasks_minutes?: number;
  today_completed_tasks_count?: number;
  /** Every task of today, whatever its state. */
  today_total_tasks_count?: number;
  overdue_tasks_count?: number;
  in_progress_tasks_count?: number;
  due_flashcards_count: number;
  due_flashcards_by_course: { course_id: string; course_title: string; count: number }[];
  next_action: NextAction | null;
  /** The best three, next_action first. */
  action_queue: NextAction[];
}

export interface TutorMessage {
  role: 'user' | 'assistant';
  content: string;
  stage: number;
  interactive_html?: string | null;
  suggest_error_book?: boolean;
}

export interface ExamAnalysis {
  highlights?: unknown[];
  loss_breakdown?: Record<string, unknown>;
  top_breakthroughs?: unknown[];
  question_reviews?: unknown[];
  candidate_errors?: RawErrorItem[];
}

export interface TutorSession {
  id: string;
  course_id: string | null;
  kind: 'socratic' | 'exam_review';
  title: string;
  stage: number;
  question_md: string;
  student_draft: string | null;
  image_paths: string[] | null;
  messages: TutorMessage[];
  exam_analysis: ExamAnalysis | null;
  created_at: string;
  updated_at: string;
}

export interface UploadedImage {
  filename: string;
  url: string;
  mime_type: string;
  size: number;
  page?: number;
  source_name?: string;
}

export interface UploadResponse extends UploadedImage {
  source_type?: 'image' | 'pdf';
  page_count?: number;
  pages?: UploadedImage[];
}

export interface Settings {
  default_text_provider: ProviderName;
  default_vision_provider: VisionProviderName;
  api_endpoints: ApiEndpoint[];
  codex_cli: { enabled: boolean; model: string; reasoning_effort: string };
  availability: { codex_installed: boolean };
}

export interface Health {
  status: string;
  latex_compiler: string | null;
  db_path: string;
}

export interface DemoStatus {
  has_demo_courses: boolean;
  demo_course_ids: string[];
  /** What the student added to the demo courses. */
  user_content_counts: {
    textbooks: number;
    flashcards: number;
    study_logs: number;
    tutor_sessions: number;
    custom_handouts: number;
    custom_errors: number;
    total: number;
  };
}

/** A scanned page as a picture, kept on the server while a manual relay is open. */
export interface RelayImage {
  filename: string;
  url: string;
  label: string;
  page: number;
}

export interface AiMeta {
  manual_relay: boolean;
  provider: string;
  prompt_bundle?: string | null;
  warnings?: string[];
  relay_images?: RelayImage[];
  replace_snapshot_ids?: string[];
}

export type PlanResponse = AiMeta & { summary: string; chapters: Chapter[]; daily_tasks: Task[] };
export type ChaptersGenerateResponse = AiMeta & { summary: string; chapters: Chapter[]; replaced_count?: number };
export type HandoutResponse = AiMeta & { handout: Handout };
export type GradeResponse = AiMeta & { grading: Grading; handout: Handout };
export type FlashcardsResponse = AiMeta & { flashcards: Flashcard[]; count: number };
export type AdaptResponse = AiMeta & { error_item: ErrorItem; adapted_questions: AdaptedQuestion[] };
export type SocraticResponse = AiMeta & { session: TutorSession };
export type ExamResponse = AiMeta & { session: TutorSession; analysis: ExamAnalysis };
export interface HandoutQaMessage {
  role: 'user' | 'assistant';
  content: string;
  quote?: string | null;
  interactive_html?: string | null;
  created_at?: string;
}

export interface HandoutQa {
  id: string | null;
  handout_id: string;
  course_id: string;
  messages: HandoutQaMessage[];
  created_at: string | null;
  updated_at: string | null;
}

export type StudyLogResponse = AiMeta & { study_log: StudyLog; activity: DayActivity };
export type HandoutAskResponse = AiMeta & {
  qa: HandoutQa;
  reply: { reply_md: string; interactive_html?: string | null };
};
