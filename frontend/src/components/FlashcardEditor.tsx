import { useEffect, useId, useState } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import type { Chapter, CourseDetail, Flashcard } from '../lib/types';
import { Markdown } from './Markdown';
import { Syntax } from './Syntax';
import { Button, Checkbox, Modal, Notice, Select, TextArea, TextInput } from './ui';

const split = (text: string, separator: RegExp) => [...new Set(text.split(separator).map((part) => part.trim()).filter(Boolean))];

export function FlashcardEditor({ card, courseId, onClose, onSaved }: {
  /** Set when editing an existing card. */
  card?: Flashcard;
  courseId?: string | null;
  onClose: () => void;
  onSaved: (card: Flashcard) => void;
}) {
  const { courses } = useAppData();
  const { toast, fail } = useFeedback();
  const [course, setCourse] = useState(card?.course_id || courseId || courses[0]?.id || '');
  const [chapter, setChapter] = useState(card?.chapter_id ?? '');
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [front, setFront] = useState(card?.front_md ?? '');
  const [back, setBack] = useState(card?.back_md ?? '');
  const [hint, setHint] = useState(card?.hint_md ?? '');
  const [words, setWords] = useState(card?.cloze_keywords.join('\n') ?? '');
  const [tags, setTags] = useState(card?.tags.join('、') ?? '');
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const formId = useId();

  useEffect(() => {
    if (!course) return;
    let live = true;
    // The card saves without a chapter, so a failed request only leaves the list short.
    api.get<CourseDetail>(`/courses/${course}`).then((detail) => live && setChapters(detail.chapters), () => undefined);
    return () => {
      live = false;
    };
  }, [course]);

  const keywords = split(words, /\n/);
  const strays = keywords.filter((word) => !back.includes(word));
  // The current chapter stays selectable while the list is loading.
  const known = chapters.some((item) => item.id === chapter);

  const save = async () => {
    setBusy(true);
    const fields = {
      chapter_id: chapter || null,
      front_md: front.trim(),
      back_md: back.trim(),
      hint_md: hint.trim() || null,
      cloze_keywords: keywords,
      tags: split(tags, /[、,，;；\n]/),
    };
    try {
      const saved = card
        ? await api.patch<Flashcard>(`/flashcards/${card.id}`, fields)
        : await api.post<Flashcard>('/flashcards', { ...fields, course_id: course });
      toast({ title: card ? '闪卡已更新' : '闪卡已加入', body: card ? undefined : '已经排进今天，可以马上翻一遍。' });
      onSaved(saved);
      onClose();
    } catch (error) {
      fail(error, '闪卡没有保存');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={card ? '编辑闪卡' : '新建闪卡'}
      size="lg"
      sticky
      onClose={onClose}
      footer={
        <>
          <Checkbox checked={preview} onChange={setPreview} className="mr-auto">预览公式</Checkbox>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" type="submit" form={formId} busy={busy} disabled={!course || !front.trim() || !back.trim()}>
            {card ? '保存修改' : '加入闪卡'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        autoComplete="off"
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {!courses.length && <Notice tone="warn">还没有课程。请先到「课程」页新建一门，再来做闪卡。</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="课程"
            required
            value={course}
            disabled={Boolean(card)}
            onChange={(value) => {
              setCourse(value);
              setChapter('');
              setChapters([]);
            }}
            options={courses.map((item) => [item.id, item.title] as const)}
          />
          <Select
            label="章节"
            value={chapter}
            onChange={setChapter}
            options={[
              ['', '不关联'],
              ...(chapter && !known ? [[chapter, card?.chapter_title ?? '当前章节'] as const] : []),
              ...chapters.map((item) => [item.id, `${item.order_index}. ${item.title}`] as const),
            ]}
          />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <TextArea label="正面（问题）" required rows={5} autoComplete="off" value={front} onChange={setFront} placeholder="罗尔定理的三个条件分别是什么？" hint={<>支持 Markdown，公式写成<Syntax>$x^2$</Syntax>。</>} />
            {preview && front && <Preview text={front} />}
          </div>
          <div>
            <TextArea label="背面（答案）" required rows={5} autoComplete="off" value={back} onChange={setBack} placeholder="闭区间连续，开区间可导，两端点函数值相等。" hint="加粗的词也能用来挖空。" />
            {preview && back && <Preview text={back} />}
          </div>
        </div>
        <TextArea label="提示" rows={2} autoComplete="off" value={hint} onChange={setHint} placeholder="想想每个条件管的是区间的哪一部分" hint="翻面之前可以先看它，只给线索，不给答案。" />
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <TextArea label="挖空词" rows={3} autoComplete="off" value={words} onChange={setWords} placeholder={'闭区间连续\n开区间可导'} hint="一行一个，要和背面的文字完全一致。留空时挖加粗的词。" />
            {strays.length > 0 && <p className="mt-1 text-[13px] text-mark">背面没有找到：{strays.join('、')}</p>}
          </div>
          <TextInput label="标签" value={tags} onChange={setTags} placeholder="中值定理、定理条件" hint="用顿号或逗号隔开。" />
        </div>
      </form>
    </Modal>
  );
}

const Preview = ({ text }: { text: string }) => (
  <div className="mt-2 rounded-ctl bg-well px-4 py-3">
    <Markdown>{text}</Markdown>
  </div>
);
