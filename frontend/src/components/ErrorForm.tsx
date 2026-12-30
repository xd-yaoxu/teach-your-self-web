import { useEffect, useId, useState } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import type { ErrorDraft } from '../lib/format';
import type { CourseDetail, ErrorItem } from '../lib/types';
import { Markdown } from './Markdown';
import { Syntax } from './Syntax';
import { Button, Checkbox, Modal, Notice, Select, TextArea, TextInput } from './ui';

export const errorPayload = (draft: ErrorDraft) => ({
  chapter_name: draft.chapter_name,
  error_type: draft.error_type,
  source_ref: draft.source_ref || null,
  question_md: draft.question_md,
  wrong_step: draft.wrong_step || null,
  root_cause: draft.root_cause,
  correct_approach: draft.correct_approach,
});

export function ErrorForm({
  item, draft, courseId, lockCourse, note, onClose, onSaved,
}: {
  /** Set when editing an existing entry. */
  item?: ErrorItem;
  draft?: ErrorDraft;
  courseId?: string | null;
  lockCourse?: boolean;
  note?: string;
  onClose: () => void;
  onSaved: (item: ErrorItem) => void;
}) {
  const { courses } = useAppData();
  const { toast, fail } = useFeedback();
  const [course, setCourse] = useState(item?.course_id ?? courseId ?? courses[0]?.id ?? '');
  const [values, setValues] = useState<ErrorDraft>(() =>
    item
      ? {
          chapter_name: item.chapter_name,
          error_type: item.error_type,
          source_ref: item.source_ref ?? '',
          question_md: item.question_md,
          wrong_step: item.wrong_step ?? '',
          root_cause: item.root_cause,
          correct_approach: item.correct_approach,
        }
      : { ...draft },
  );
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chapters, setChapters] = useState<string[]>([]);
  const [types, setTypes] = useState<string[]>([]);
  const listId = useId();
  const set = (field: keyof ErrorDraft) => (value: string) => setValues((current) => ({ ...current, [field]: value }));

  useEffect(() => {
    if (!course) return;
    let live = true;
    // Suggestions only. The form works without them.
    api.get<CourseDetail>(`/courses/${course}`).then((detail) => live && setChapters(detail.chapters.map((chapter) => chapter.title)), () => undefined);
    api.get<ErrorItem[]>('/errors', { course_id: course }).then((items) => live && setTypes([...new Set(items.map((entry) => entry.error_type))]), () => undefined);
    return () => {
      live = false;
    };
  }, [course]);

  const save = async () => {
    setBusy(true);
    try {
      const saved = item
        ? await api.patch<ErrorItem>(`/errors/${item.id}`, errorPayload(values))
        : await api.post<ErrorItem>('/errors', { ...errorPayload(values), course_id: course });
      toast({ title: item ? `${saved.code} 已更新` : `已收录为 ${saved.code}`, body: item ? undefined : '明天开始第一次复习。' });
      onSaved(saved);
      onClose();
    } catch (error) {
      fail(error, '错题没有保存');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={item ? `编辑 ${item.code}` : '收录错题'}
      size="lg"
      sticky
      onClose={onClose}
      footer={
        <>
          <Checkbox checked={preview} onChange={setPreview} className="mr-auto">预览公式</Checkbox>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" form={`${listId}-form`} busy={busy} disabled={!course}>
            {item ? '保存修改' : '收录'}
          </Button>
        </>
      }
    >
      <form
        id={`${listId}-form`}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="space-y-4"
      >
        {note && <Notice tone="pen">{note}</Notice>}
        {!courses.length && <Notice tone="warn">还没有课程。请先到「课程」页新建一门，再来收录错题。</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="课程"
            required
            value={course}
            disabled={Boolean(item) || lockCourse}
            onChange={setCourse}
            options={courses.map((entry) => [entry.id, entry.title] as const)}
          />
          <TextInput label="出处" value={values.source_ref ?? ''} onChange={set('source_ref')} placeholder="2024 真题第 18 题" />
          <TextInput label="所在章节" required list={`${listId}-chapters`} value={values.chapter_name ?? ''} onChange={set('chapter_name')} />
          <TextInput
            label="错题类型"
            required
            list={`${listId}-types`}
            value={values.error_type ?? ''}
            onChange={set('error_type')}
            hint="写具体的知识点或方法。同类满 3 道会提示专项突破。"
          />
          <datalist id={`${listId}-chapters`}>{chapters.map((name) => <option key={name} value={name} />)}</datalist>
          <datalist id={`${listId}-types`}>{types.map((name) => <option key={name} value={name} />)}</datalist>
        </div>
        <TextArea label="题干" required rows={4} value={values.question_md ?? ''} onChange={set('question_md')} hint={<>支持 Markdown，公式写成<Syntax>$x^2$</Syntax>。</>} />
        {preview && values.question_md && <Preview text={values.question_md} />}
        <TextArea label="我的错步" draft rows={3} value={values.wrong_step ?? ''} onChange={set('wrong_step')} />
        {preview && values.wrong_step && <Preview text={values.wrong_step} />}
        <TextArea label="错因" required rows={2} value={values.root_cause ?? ''} onChange={set('root_cause')} />
        <TextArea label="正确思路" required rows={4} value={values.correct_approach ?? ''} onChange={set('correct_approach')} />
        {preview && values.correct_approach && <Preview text={values.correct_approach} />}
      </form>
    </Modal>
  );
}

const Preview = ({ text }: { text: string }) => (
  <div className="rounded-ctl bg-well px-4 py-3">
    <Markdown>{text}</Markdown>
  </div>
);
