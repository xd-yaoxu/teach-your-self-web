import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { api } from '../lib/api';
import { entries, KIND_LABEL } from '../lib/format';
import { useLoad } from '../lib/hooks';
import type { CourseDetail, Handout, HandoutKind, InteractiveHtml, Mindmap } from '../lib/types';
import { InteractiveFrame, readInteractive } from './InteractiveFrame';
import { Markdown } from './Markdown';
import { Syntax } from './Syntax';
import { Button, IconButton, Modal, Notice, Select, Tabs, TextArea, TextInput } from './ui';

const TEMPLATE = `## 本节目标

## 知识点

## 综合练习

**【计算】1.** 

## 参考答案与解析

**1.** `;

const mapToText = (map: Mindmap | null | undefined) => map?.nodes.map((node) => `${node.title}：${(node.lines ?? []).join('；')}`).join('\n') ?? '';

function textToNodes(text: string) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [, title, rest = ''] = /^(.+?)(?:[：:](.*))?$/.exec(line) ?? [];
      return { title: (title ?? line).trim(), lines: rest.split(/[；;]/).map((part) => part.trim()).filter(Boolean) };
    });
}

interface FigureDraft {
  /** Unknown extra keys on the original entry survive an edit. */
  source: InteractiveHtml | null;
  title: string;
  html: string;
}

export function HandoutEditor({ handout, courseId, onClose, onSaved }: {
  handout?: Handout;
  courseId?: string | null;
  onClose: () => void;
  onSaved: (handout: Handout) => void;
}) {
  const { courses } = useAppData();
  const { toast, fail } = useFeedback();
  const [tab, setTab] = useState<'text' | 'preview' | 'extras'>('text');
  const [course, setCourse] = useState(handout?.course_id ?? courseId ?? courses[0]?.id ?? '');
  const [title, setTitle] = useState(handout?.title ?? '');
  const [label, setLabel] = useState(handout?.day_label ?? 'D001');
  const [kind, setKind] = useState<HandoutKind>(handout?.kind ?? 'handout');
  const [chapter, setChapter] = useState(handout?.chapter_id ?? '');
  const [markdown, setMarkdown] = useState(handout?.markdown_content ?? TEMPLATE);
  const originalMap = mapToText(handout?.mindmap);
  const [map, setMap] = useState(originalMap);
  const [figures, setFigures] = useState<FigureDraft[]>(() =>
    (handout?.interactive_htmls ?? []).map((source, index) => {
      const read = readInteractive(source, index);
      return { source, title: read?.title ?? '', html: read?.html ?? '' };
    }),
  );
  const [figuresTouched, setFiguresTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const detail = useLoad(course || null, () => api.get<CourseDetail>(`/courses/${course}`));

  const nodes = textToNodes(map);
  const mapError = nodes.length > 0 && (nodes.length < 2 || nodes.length > 6) ? `导图需要 2 到 6 个节点，现在有 ${nodes.length} 个。` : null;
  const editFigures = (next: FigureDraft[]) => {
    setFigures(next);
    setFiguresTouched(true);
  };

  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = {};
      const put = (key: string, value: unknown, before: unknown) => {
        // Sending an unchanged title or text would throw away PDFs that are still valid.
        if (!handout || value !== before) body[key] = value;
      };
      put('title', title.trim(), handout?.title);
      put('day_label', label.trim(), handout?.day_label);
      put('kind', kind, handout?.kind);
      put('chapter_id', chapter || null, handout?.chapter_id ?? null);
      put('markdown_content', markdown, handout?.markdown_content);
      if (map !== originalMap) body.mindmap = nodes.length ? { ...handout?.mindmap, title: handout?.mindmap?.title ?? title.trim(), nodes } : null;
      if (figuresTouched) {
        body.interactive_htmls = figures
          .filter((figure) => figure.html.trim())
          .map((figure) => ({ ...(typeof figure.source === 'object' ? figure.source : null), title: figure.title.trim() || title.trim(), html: figure.html }));
      }
      const saved = handout
        ? await api.patch<Handout>(`/handouts/${handout.id}`, body)
        : await api.post<Handout>('/handouts', { ...body, course_id: course });
      toast({ title: handout ? '讲义已更新' : '讲义已创建', body: saved.title });
      onSaved(saved);
      onClose();
    } catch (error) {
      fail(error, '讲义没有保存');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={handout ? '编辑讲义' : '新建讲义'}
      size="lg"
      sticky
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" busy={busy} disabled={!course || !title.trim() || !label.trim() || !markdown.trim() || Boolean(mapError)} onClick={save}>
            {handout ? '保存修改' : '创建讲义'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!courses.length && <Notice tone="warn">还没有课程。请先到「课程」页新建一门。</Notice>}
        <TextInput label="标题" required autoFocus={!handout} value={title} onChange={setTitle} />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Select
            label="课程"
            value={course}
            disabled={Boolean(handout)}
            onChange={(value) => {
              setCourse(value);
              setChapter('');
            }}
            options={courses.map((item) => [item.id, item.title] as const)}
          />
          <Select label="关联章节" value={chapter} onChange={setChapter} options={[['', '不关联'], ...(detail.data?.chapters ?? []).map((item) => [item.id, `${item.order_index}. ${item.title}`] as const)]} />
          <Select label="类型" value={kind} onChange={setKind} options={entries(KIND_LABEL)} />
          <TextInput label="课次编号" required value={label} onChange={setLabel} />
        </div>
        <Tabs label="编辑内容" value={tab} onChange={setTab} options={[['text', '正文'], ['preview', '预览'], ['extras', '导图与互动图']]} />
        {tab === 'text' && (
          <TextArea
            label="Markdown 正文"
            rows={16}
            value={markdown}
            onChange={setMarkdown}
            className="[&_textarea]:font-mono [&_textarea]:!text-[14px]"
            hint={
              <>
                公式写成<Syntax>$x^2$</Syntax>，单独占一行的写成<Syntax>$$x^2$$</Syntax>。题号写成<Syntax>**【计算】1.**</Syntax>，这道题会自动出现在答题卡上。
                <Syntax>## 参考答案与解析</Syntax>之后的内容默认折叠。
              </>
            }
          />
        )}
        {tab === 'preview' && <div className="min-h-64 rounded-ctl border border-line p-5"><Markdown>{markdown}</Markdown></div>}
        {tab === 'extras' && (
          <div className="space-y-5">
            <TextArea
              label="知识点导图"
              rows={5}
              value={map}
              onChange={setMap}
              aria-invalid={mapError ? true : undefined}
              placeholder={'条件核验：闭区间连续；开区间可导\n逆向构造：把待证等式移到一边'}
              hint={mapError ?? '每行一个节点，写成「标题：要点；要点」，共 2 到 6 行。留空则不显示导图。'}
            />
            {figures.map((figure, index) => (
              <div key={index} className="space-y-3 border-t border-line pt-4">
                <div className="flex items-end gap-2">
                  <TextInput label={`互动图 ${index + 1} 标题`} className="flex-1" value={figure.title} onChange={(value) => editFigures(figures.map((item, at) => (at === index ? { ...item, title: value } : item)))} />
                  <IconButton label={`删除互动图 ${index + 1}`} onClick={() => editFigures(figures.filter((_, at) => at !== index))}><Trash2 size={16} /></IconButton>
                </div>
                <TextArea label="HTML" rows={6} className="[&_textarea]:font-mono [&_textarea]:!text-[13px]" value={figure.html} onChange={(value) => editFigures(figures.map((item, at) => (at === index ? { ...item, html: value } : item)))} />
                {figure.html.trim() && <InteractiveFrame title={figure.title || '预览'} html={figure.html} />}
              </div>
            ))}
            <Button icon={<Plus size={16} />} onClick={() => editFigures([...figures, { source: null, title: '', html: '' }])}>添加互动图</Button>
            <p className="text-xs leading-relaxed text-faint">互动图在隔离沙盒里运行，读不到应用数据。请使用不依赖外部资源的单页 HTML。</p>
          </div>
        )}
      </div>
    </Modal>
  );
}
