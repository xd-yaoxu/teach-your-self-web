import {
  ArrowLeft, ArrowRight, Check, CornerDownRight, FileUp, FlipHorizontal2, GraduationCap, Layers, Lightbulb, Pencil, Play, Plus, RotateCcw, Sparkles, Trash2, Triangle, X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref, type TouchEvent } from 'react';
import { useAppData } from '../app/data';
import { useFeedback } from '../app/feedback';
import { ClozeSwitch, useCloze, type Cloze } from '../components/Cloze';
import { FlashcardEditor } from '../components/FlashcardEditor';
import { FlashcardGenerateModal, type FlashcardPreset } from '../components/FlashcardGenerateModal';
import { Kbd } from '../components/Kbd';
import { Markdown } from '../components/Markdown';
import { SourceRefLink } from '../components/SourceRefLink';
import { Button, Checkbox, Empty, IconButton, LinkButton, Loading, LoadError, MiniSelect, PageHeader, SearchBox, SectionTitle, Stat, Tag } from '../components/ui';
import { api } from '../lib/api';
import { CARD_SOURCE, cx, dueText, entries, RATING_LABEL, today } from '../lib/format';
import { useLoad, useStored } from '../lib/hooks';
import { oneLine } from '../lib/markdown';
import { href, navigate, useRoute } from '../lib/router';
import type { Flashcard, FlashcardRating, FlashcardReview, FlashcardSource, FlashcardStats } from '../lib/types';

type Mode = 'due' | 'all';

export default function FlashcardsView() {
  const { id, query } = useRoute();
  const mode = query.get('mode');
  const course = query.get('course') ?? '';
  // No key here: turning to the next card keeps the list that is already loaded.
  if (id) return <Single id={id} query={query} />;
  if (mode === 'due' || mode === 'all') return <Round key={`${mode}|${course}`} mode={mode} course={course} />;
  return <Deck />;
}

/** Five boxes, one for each step the interval has grown. */
function Ease({ level }: { level: number }) {
  return (
    <span className="inline-flex shrink-0 gap-0.5" role="img" aria-label={`熟悉度 ${level}，满分 5`} title={`熟悉度 ${level} / 5`}>
      {[1, 2, 3, 4, 5].map((step) => <span key={step} className={cx('h-2.5 w-1.5 rounded-[2px]', level >= step ? 'bg-pen' : 'bg-line-strong/60')} />)}
    </span>
  );
}

function CardDue({ card }: { card: Flashcard }) {
  if (card.status === 'mastered') return <Tag tone="ok">已掌握</Tag>;
  const late = card.next_review_date !== null && card.next_review_date < today();
  return (
    <span className={cx('shrink-0 text-xs whitespace-nowrap', late ? 'font-semibold text-mark' : card.is_due ? 'font-semibold text-pen' : 'text-faint')}>
      {card.next_review_date ? dueText(card.next_review_date) : '今天到期'}
    </span>
  );
}

// ───────────────────────────── Deck: overview, filters and upkeep

type StatusFilter = '' | 'due' | 'active' | 'mastered';
const STATUS_FILTERS: readonly (readonly [StatusFilter, string])[] = [['', '全部状态'], ['due', '今日到期'], ['active', '学习中'], ['mastered', '已掌握']];
const PAGE = 30;
const LIMIT = 500;
/** Stands for "every course" in the address of a card. Without a course there, its own one is meant. */
const EVERY_COURSE = 'all';

const fetchCards = (course: string, status: StatusFilter, source: FlashcardSource | '') =>
  api.get<Flashcard[]>('/flashcards', {
    course_id: course, source_kind: source, limit: String(LIMIT),
    due_only: status === 'due', status: status === 'due' ? null : status,
  });

function matches(card: Flashcard, chapter: string, search: string): boolean {
  const needle = search.trim().toLowerCase();
  return (
    (!chapter || card.chapter_id === chapter) &&
    (!needle || [card.front_md, card.back_md, card.hint_md, ...card.tags, ...card.cloze_keywords].join(' ').toLowerCase().includes(needle))
  );
}

function Deck() {
  const { courses } = useAppData();
  const { toast, fail, confirm } = useFeedback();
  const [stored, setCourse] = useStored('tys.flashcards.course', '');
  const course = courses.some((item) => item.id === stored) ? stored : '';
  const [status, setStatus] = useState<StatusFilter>('');
  const [source, setSource] = useState<FlashcardSource | ''>('');
  const [chapter, setChapter] = useState('');
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(PAGE);
  const [generating, setGenerating] = useState<FlashcardPreset | null>(null);
  const [editing, setEditing] = useState<Flashcard | 'new' | null>(null);

  const stats = useLoad('flashcard-stats', () => api.get<FlashcardStats>('/flashcards/stats'));
  const list = useLoad(`flashcards|${course}|${status}|${source}`, () => fetchCards(course, status, source));
  const refresh = () => {
    void stats.reload();
    void list.reload();
  };

  const chapters = useMemo(
    () => [...new Map((list.data ?? []).filter((card) => card.chapter_id).map((card) => [card.chapter_id!, card.chapter_title ?? '未命名章节']))],
    [list.data],
  );
  const chapterFilter = chapters.some(([id]) => id === chapter) ? chapter : '';
  const needle = search.trim();
  const shown = list.data?.filter((card) => matches(card, chapterFilter, needle));
  // The filters travel along, so paging on the card's own page follows this very list.
  const cardHref = (card: Flashcard) => href('flashcards', card.id, { course: course || EVERY_COURSE, status, source, chapter: chapterFilter, q: needle });
  const importFile = () => setGenerating({ courseId: course || null, source: 'pdf_document' });
  const extract = () => setGenerating({ courseId: course || null });
  useEffect(() => setVisible(PAGE), [course, status, source, chapterFilter, needle]);

  const setCardStatus = async (card: Flashcard, next: Flashcard['status']) => {
    try {
      await api.patch(`/flashcards/${card.id}`, { status: next });
      toast({ title: next === 'mastered' ? '已标为掌握' : '重新开始复习', body: next === 'mastered' ? '它不会再出现在每日复习里。' : '已经排进今天。' });
      refresh();
    } catch (error) {
      fail(error);
    }
  };
  const remove = async (card: Flashcard) => {
    if (!(await confirm({ title: '删除这张闪卡？', body: '复习记录会一起删除，无法恢复。', confirmLabel: '删除闪卡', danger: true }))) return;
    try {
      await api.remove(`/flashcards/${card.id}`);
      toast({ title: '闪卡已删除' });
      refresh();
    } catch (error) {
      fail(error);
    }
  };

  const empty = stats.data?.total === 0;
  return (
    <>
      <PageHeader
        title="记忆闪卡"
        actions={
          <>
            <Button icon={<Plus size={16} />} onClick={() => setEditing('new')}>手动新建</Button>
            <Button icon={<FileUp size={16} />} onClick={importFile}>导入资料提炼</Button>
            <Button variant="primary" icon={<Sparkles size={16} />} onClick={extract}>AI 提炼闪卡</Button>
          </>
        }
      >
        先回想，再翻面。不会的卡往后插 3 张，当场再考一次。
      </PageHeader>

      {empty ? (
        <div className="sheet">
          <Empty
            title="还没有闪卡"
            action={
              <>
                <Button variant="primary" icon={<FileUp size={16} />} onClick={importFile}>导入资料提炼</Button>
                <Button icon={<Sparkles size={16} />} onClick={extract}>从讲义或错题提炼</Button>
                <Button onClick={() => setEditing('new')}>自己写一张</Button>
              </>
            }
          >
            适合放定理条件、公式和容易混的概念。有课件、考纲或笔记就直接导入，做错的题也能在错题本里一键转成闪卡。
          </Empty>
        </div>
      ) : (
        <>
          <Today stats={stats.data} />
          <div className="mb-3 grid grid-cols-2 gap-2.5 lg:grid-cols-[minmax(0,1.3fr)_8.5rem_9rem_minmax(0,1fr)_minmax(0,1.2fr)]">
            <MiniSelect label="按课程筛选" className="max-lg:col-span-2" value={course} onChange={setCourse} options={[['', '全部课程'], ...courses.map((item) => [item.id, item.title] as const)]} />
            <MiniSelect<StatusFilter> label="按状态筛选" value={status} onChange={setStatus} options={STATUS_FILTERS} />
            <MiniSelect<FlashcardSource | ''> label="按来源筛选" value={source} onChange={setSource} options={[['', '全部来源'], ...entries(CARD_SOURCE)]} />
            <MiniSelect label="按章节筛选" className="max-lg:col-span-2" value={chapterFilter} onChange={setChapter} disabled={!chapters.length} options={[['', '全部章节'], ...chapters]} />
            <div className="max-lg:col-span-2"><SearchBox value={search} onChange={setSearch} label="搜卡面、标签" /></div>
          </div>

          {list.error ? (
            <LoadError message={list.error} onRetry={list.reload} />
          ) : !shown ? (
            <div className="sheet"><Loading rows={4} /></div>
          ) : !shown.length ? (
            <div className="sheet">
              <Empty title={status === 'due' && !needle ? '今天没有到期的闪卡' : '没有符合条件的闪卡'}>换个课程、状态或关键词试试。</Empty>
            </div>
          ) : (
            <>
              <ul className="sheet divide-y divide-line">
                {shown.slice(0, visible).map((card) => (
                  <li key={card.id} className="flex items-stretch transition-colors hover:bg-well max-sm:flex-wrap">
                    <a href={cardHref(card)} className="min-w-0 flex-1 py-3.5 pr-3 pl-4 max-sm:basis-full max-sm:pb-1 sm:pl-6">
                      <Markdown inline className="line-clamp-2 font-semibold">{oneLine(card.front_md)}</Markdown>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted">
                        <Ease level={card.ease_level} />
                        <span>{[card.course_title, card.chapter_title].filter(Boolean).join('，')}</span>
                        {card.tags.slice(0, 3).map((tag) => <Tag key={tag} className="max-w-40 !inline-block truncate">{tag}</Tag>)}
                      </span>
                    </a>
                    <div className="flex shrink-0 items-center gap-0.5 pr-2 max-sm:w-full max-sm:pb-1 max-sm:pl-4 sm:pr-3">
                      <span className="mr-auto sm:mr-2"><CardDue card={card} /></span>
                      {card.status === 'active'
                        ? <IconButton label="标为已掌握" onClick={() => setCardStatus(card, 'mastered')}><GraduationCap size={16} /></IconButton>
                        : <IconButton label="重新复习" onClick={() => setCardStatus(card, 'active')}><RotateCcw size={15} /></IconButton>}
                      <IconButton label="编辑闪卡" onClick={() => setEditing(card)}><Pencil size={15} /></IconButton>
                      <IconButton label="删除闪卡" onClick={() => remove(card)}><Trash2 size={15} /></IconButton>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-3 text-[13px] text-muted">
                {shown.length > visible && <Button size="sm" onClick={() => setVisible(visible + PAGE)}>再显示 {Math.min(PAGE, shown.length - visible)} 张</Button>}
                <span>共 {shown.length} 张{list.data?.length === LIMIT && `，只列出前 ${LIMIT} 张，可用筛选缩小范围`}</span>
              </div>
            </>
          )}
        </>
      )}

      {generating && <FlashcardGenerateModal preset={generating} onClose={() => setGenerating(null)} onDone={refresh} />}
      {editing && (
        <FlashcardEditor
          card={editing === 'new' ? undefined : editing}
          courseId={course || null}
          onClose={() => setEditing(null)}
          onSaved={refresh}
        />
      )}
    </>
  );
}

function Today({ stats }: { stats: FlashcardStats | null }) {
  if (!stats) return <div className="sheet mb-6"><Loading rows={2} /></div>;
  const waiting = stats.by_course.filter((item) => item.due_today > 0);
  return (
    <section aria-label="今日闪卡" className="sheet mb-6 grid lg:grid-cols-[minmax(0,1fr)_auto]">
      <div className="px-5 py-5 sm:px-7">
        <h2 className="font-title text-[22px] leading-snug font-bold">
          {stats.due_today ? <>今天有 <span className="marker px-1 font-num text-[26px]">{stats.due_today}</span> 张等你翻</> : '今天的闪卡都翻完了'}
        </h2>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          {stats.due_today > 0
            ? <LinkButton variant="primary" href={href('flashcards', null, { mode: 'due' })}><Play size={16} />开始翻卡</LinkButton>
            : stats.active > 0 && <LinkButton href={href('flashcards', null, { mode: 'all' })}><Layers size={16} />不等到期，先翻一遍</LinkButton>}
          {waiting.length > 1 && waiting.slice(0, 4).map((item) => (
            <LinkButton key={item.course_id} href={href('flashcards', null, { mode: 'due', course: item.course_id })} className="max-w-full">
              <span className="truncate">只翻{item.course_title}</span>
              <span className="font-num text-base text-pen">{item.due_today}</span>
            </LinkButton>
          ))}
        </div>
      </div>
      <dl className="score-box grid-cols-2 border-t border-line sm:grid-cols-4 lg:grid-cols-[repeat(4,6.75rem)] lg:border-t-0 lg:border-l">
        <Stat label="今日到期" value={`${stats.due_today} 张`} circled={stats.due_today > 0} />
        <Stat label="今日已翻" value={`${stats.reviewed_today} 张`} />
        <Stat label="学习中" value={`${stats.active} 张`} />
        <Stat label="已掌握" value={`${stats.mastered} 张`} />
      </dl>
    </section>
  );
}

// ───────────────────────────── Loading a round

const BackLink = () => (
  <a href="#/flashcards" className="inline-flex min-h-9 items-center text-sm text-muted underline-offset-4 hover:text-pen hover:underline">返回全部闪卡</a>
);

function Round({ mode, course }: { mode: Mode; course: string }) {
  const { courseTitle } = useAppData();
  const { data, error, reload } = useLoad('round', () =>
    api.get<Flashcard[]>('/flashcards', { course_id: course, due_only: mode === 'due', status: 'active', limit: String(LIMIT) }));
  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return <div className="sheet mx-auto max-w-[46rem]"><Loading rows={6} /></div>;
  if (!data.length) {
    return (
      <div className="sheet mx-auto max-w-[46rem]">
        <Empty
          title={mode === 'due' ? '没有到期的闪卡了' : '没有正在学习的闪卡'}
          action={
            <>
              {mode === 'due' && <LinkButton href={href('flashcards', null, { mode: 'all', course })}>不等到期，先翻一遍</LinkButton>}
              <LinkButton variant="primary" href="#/flashcards">返回全部闪卡</LinkButton>
            </>
          }
        >
          {mode === 'due' ? '下一批会在到期当天自动出现。' : '新建几张，或者把已掌握的卡改回复习。'}
        </Empty>
      </div>
    );
  }
  return <Session initial={data} title={[mode === 'due' ? '今日到期' : '全部学习中', course && courseTitle(course)].filter(Boolean).join('，')} />;
}

/** One card from the deck, with the list it was opened from around it. */
function Single({ id, query }: { id: string; query: URLSearchParams }) {
  const course = query.get('course') ?? '';
  const status = STATUS_FILTERS.find(([value]) => value === query.get('status'))?.[0] ?? '';
  const source = entries(CARD_SOURCE).find(([value]) => value === query.get('source'))?.[0] ?? '';
  const chapter = query.get('chapter') ?? '';
  const search = query.get('q') ?? '';

  // The list is fetched once around the card that was opened. Reviews move cards on the server, and paging must not jump with them.
  const [anchor, setAnchor] = useState(id);
  const { data, error, reload, setData } = useLoad(`${anchor}|${query}`, async () => {
    const opened = api.get<Flashcard>(`/flashcards/${encodeURIComponent(anchor)}`);
    const from = course ? Promise.resolve(course === EVERY_COURSE ? '' : course) : opened.then((card) => card.course_id);
    const [card, list] = await Promise.all([opened, from.then((value) => fetchCards(value, status, source))]);
    const cards = list.filter((item) => matches(item, chapter, search));
    return cards.some((item) => item.id === card.id) ? cards : [card, ...cards];
  });
  const card = data?.find((item) => item.id === id);
  // Opened from outside this list, by the global search for example.
  if (!card && anchor !== id) setAnchor(id);

  if (error) return <div className="mx-auto max-w-[46rem]"><BackLink /><LoadError message={error} onRetry={reload} /></div>;
  if (!data || !card) return <div className="sheet mx-auto max-w-[46rem]"><Loading rows={6} /></div>;
  const title = [
    course === EVERY_COURSE ? '全部课程' : card.course_title,
    chapter && card.chapter_title,
    status && STATUS_FILTERS.find(([value]) => value === status)?.[1],
    source && CARD_SOURCE[source],
    search && `搜「${search}」`,
  ].filter(Boolean).join('，');
  return (
    <Browse
      cards={data}
      card={card}
      title={title}
      onOpen={(next) => navigate(href('flashcards', next, Object.fromEntries(query)), true)}
      onChange={setData}
    />
  );
}

function Browse({ cards, card, title, onOpen, onChange }: {
  cards: Flashcard[];
  card: Flashcard;
  title: string;
  onOpen: (id: string) => void;
  onChange: (cards: Flashcard[]) => void;
}) {
  const { toast, fail, confirm } = useFeedback();
  const [outcomes, setOutcomes] = useState<Record<string, Outcome | undefined>>({});
  const [busy, setBusy] = useState<FlashcardRating | null>(null);
  /** Counts the fresh starts, so the same card can be dealt again. */
  const [round, setRound] = useState(0);
  const locked = useRef(false);
  const latest = useRef(cards);
  latest.current = cards;

  const at = cards.indexOf(card);
  const outcome = outcomes[card.id] ?? null;
  const replace = (updated: Flashcard) => onChange(latest.current.map((item) => (item.id === updated.id ? updated : item)));
  const turn = (step: number) => {
    const next = cards[at + step];
    if (next && !locked.current) onOpen(next.id);
  };
  const retake = () => {
    setOutcomes((current) => ({ ...current, [card.id]: undefined }));
    setRound((value) => value + 1);
  };

  const rate = async (rating: FlashcardRating) => {
    if (locked.current || outcome) return;
    locked.current = true;
    setBusy(rating);
    try {
      const updated = await api.post<FlashcardReview>(`/flashcards/${card.id}/review`, { rating });
      replace(updated);
      const result = rating === 'known' ? remembered(updated) : { headline: dueText(updated.next_review_date), detail: '可以马上再翻一次。' };
      setOutcomes((current) => ({ ...current, [card.id]: { rating, ...result } }));
    } catch (error) {
      fail(error, '这次评分没有保存');
    } finally {
      locked.current = false;
      setBusy(null);
    }
  };
  const setStatus = async (status: Flashcard['status']) => {
    try {
      replace(await api.patch<Flashcard>(`/flashcards/${card.id}`, { status }));
      if (status === 'active') retake();
      toast({ title: status === 'mastered' ? '已标为掌握' : '重新开始复习' });
    } catch (error) {
      fail(error);
    }
  };
  const remove = async () => {
    if (!(await confirm({ title: '删除这张闪卡？', body: '复习记录会一起删除，无法恢复。', confirmLabel: '删除闪卡', danger: true }))) return;
    try {
      await api.remove(`/flashcards/${card.id}`);
      toast({ title: '闪卡已删除' });
      const rest = latest.current.filter((item) => item.id !== card.id);
      const next = rest[Math.min(at, rest.length - 1)];
      if (!next) return navigate('#/flashcards', true);
      // The address goes first: the list must never miss the card it points at.
      onOpen(next.id);
      onChange(rest);
    } catch (error) {
      fail(error);
    }
  };

  return (
    <Stage
      title={title}
      at={at}
      count={cards.length}
      card={card}
      dealKey={`${card.id}:${round}`}
      rated={outcome?.rating ?? null}
      busy={busy}
      last={outcome}
      lastLabel="这次"
      onTurn={turn}
      onRate={(rating) => void rate(rating)}
      onRetake={retake}
      onSaved={replace}
    >
      <Details card={card} onStatus={setStatus} onRemove={remove} />
    </Stage>
  );
}

// ───────────────────────────── The round itself

interface Slot {
  key: number;
  id: string;
  /** Put back after a miss. */
  again: boolean;
  rating: FlashcardRating | null;
}

/** What a rating led to, told right after it. */
interface Outcome {
  rating: FlashcardRating;
  headline: string;
  detail: string;
}

const MARKS: Record<FlashcardRating, { icon: typeof Check; text: string; fill: string; button: string; note: string; key: string }> = {
  forgot: { icon: X, text: 'text-mark', fill: 'bg-mark', button: 'border-mark/50 bg-mark-soft/70 hover:border-mark hover:bg-mark-soft', note: '3 张后再考', key: '1' },
  vague: { icon: Triangle, text: 'text-hl-ink', fill: 'bg-hl', button: 'border-hl-ink/50 bg-hl-soft/70 hover:border-hl-ink hover:bg-hl-soft', note: '5 张后抽查', key: '2' },
  known: { icon: Check, text: 'text-ok', fill: 'bg-ok', button: 'border-ok/50 bg-ok-soft/70 hover:border-ok hover:bg-ok-soft', note: '拉长间隔', key: '3' },
};
const RATINGS = Object.keys(MARKS) as FlashcardRating[];

const deal = (cards: Flashcard[], firstKey = 0): Slot[] => cards.map((card, index) => ({ key: firstKey + index, id: card.id, again: false, rating: null }));

const remembered = (card: Flashcard) =>
  card.status === 'mastered'
    ? { headline: '这张已经掌握', detail: '以后不再排复习。' }
    : { headline: `已连续记住 ${card.streak} 次`, detail: `${dueText(card.next_review_date)}。` };

/**
 * Where a missed card goes so that it is the nth one to come, or the end of the queue when fewer are left.
 * Cards already rated do not count: they are behind the student even if they sit further along.
 */
function returnIndex(slots: Slot[], at: number, after: number): number {
  let between = after - 1;
  for (let index = at + 1; index < slots.length; index++) {
    if (between <= 0) return index;
    if (!slots[index].rating) between--;
  }
  return slots.length;
}

function Session({ initial, title }: { initial: Flashcard[]; title: string }) {
  const { fail } = useFeedback();
  const [cards, setCards] = useState(() => new Map(initial.map((card) => [card.id, card])));
  const [slots, setSlots] = useState(() => deal(initial));
  const [at, setAt] = useState(0);
  const [finished, setFinished] = useState(false);
  const [last, setLast] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState<FlashcardRating | null>(null);
  const nextKey = useRef(initial.length);
  // State arrives a render too late to stop a key that repeats quickly.
  const locked = useRef(false);

  const slot = slots[at];
  const card = slot && cards.get(slot.id);
  const store = (updated: Flashcard) => setCards((current) => new Map(current).set(updated.id, updated));

  const turn = (step: number) => {
    const index = at + step;
    if (locked.current || index < 0 || index >= slots.length) return;
    setLast(null);
    setAt(index);
  };
  const restart = (again: Flashcard[]) => {
    setSlots(deal(again, nextKey.current));
    nextKey.current += again.length;
    setFinished(false);
    setLast(null);
    setAt(0);
  };

  const rate = async (rating: FlashcardRating) => {
    if (locked.current || !card || slot.rating) return;
    locked.current = true;
    setBusy(rating);
    try {
      const { requeue_after: after, ...updated } = await api.post<FlashcardReview>(`/flashcards/${card.id}/review`, { rating });
      store(updated);
      const queue = slots.map((item, index) => (index === at ? { ...item, rating } : item));
      if (after) {
        const target = returnIndex(queue, at, after);
        const distance = queue.slice(at + 1, target).filter((item) => !item.rating).length + 1;
        queue.splice(target, 0, { key: nextKey.current++, id: card.id, again: true, rating: null });
        setLast({ rating, headline: distance > 1 ? `${distance} 张后再考一次` : '马上再考一次', detail: rating === 'forgot' ? '这张先放回队列。' : '有印象了，明天还会再巩固。' });
      } else {
        setLast({ rating, ...remembered(updated) });
      }
      setSlots(queue);
      const ahead = queue.findIndex((item, index) => index > at && !item.rating);
      const next = ahead >= 0 ? ahead : queue.findIndex((item) => !item.rating);
      if (next >= 0) setAt(next);
      else setFinished(true);
    } catch (error) {
      fail(error, '这次评分没有保存');
    } finally {
      locked.current = false;
      setBusy(null);
    }
  };

  if (finished || !card) {
    const open = slots.findIndex((item) => !item.rating);
    return <Summary slots={slots} cards={cards} onResume={open >= 0 ? () => { setAt(open); setFinished(false); } : undefined} onRestart={restart} />;
  }

  return (
    <Stage
      title={title}
      at={at}
      count={slots.length}
      card={card}
      dealKey={slot.key}
      again={slot.again}
      rated={slot.rating}
      busy={busy}
      last={last}
      lastLabel="上一张"
      tools={<Button size="sm" variant="ghost" onClick={() => (slots.some((item) => item.rating) ? setFinished(true) : navigate('#/flashcards'))}>结束本轮</Button>}
      tally={slots.length > 1 && <Tally slots={slots} />}
      strip={slots.length > 1 && <Queue slots={slots} at={at} />}
      onTurn={turn}
      onRate={(rating) => void rate(rating)}
      onSaved={store}
    />
  );
}

// ───────────────────────────── One card on the table: shared by the rounds and the card's own page

function Stage({ title, at, count, card, dealKey, again = false, rated, busy, last, lastLabel, tools, tally, strip, onTurn, onRate, onRetake, onSaved, children }: {
  title: string;
  at: number;
  count: number;
  card: Flashcard;
  /** Changes with every card dealt, also when the same card comes up again. */
  dealKey: string | number;
  again?: boolean;
  /** Set once this card has been rated, which then can only be looked at. */
  rated: FlashcardRating | null;
  busy: FlashcardRating | null;
  last: Outcome | null;
  /** Which card `last` talks about. */
  lastLabel: string;
  tools?: ReactNode;
  tally?: ReactNode;
  strip?: ReactNode;
  onTurn: (step: number) => void;
  onRate: (rating: FlashcardRating) => void;
  onRetake?: () => void;
  onSaved: (card: Flashcard) => void;
  children?: ReactNode;
}) {
  const [flipped, setFlipped] = useState(false);
  const [editing, setEditing] = useState(false);
  const [blanks, setBlanks] = useStored('tys.flashcards.cloze', true);
  const cloze = useCloze(blanks);
  const [dealt, setDealt] = useState(dealKey);
  // Every card starts on its question, with its words covered again.
  if (dealt !== dealKey) {
    setDealt(dealKey);
    setFlipped(false);
    cloze.setOn(blanks);
  }

  const onKey = useRef<(event: KeyboardEvent) => void>(() => undefined);
  onKey.current = (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target instanceof Element ? event.target : document.body;
    if (target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]') || document.querySelector('[aria-modal="true"]')) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      onTurn(event.key === 'ArrowLeft' ? -1 : 1);
    } else if (event.key === ' ') {
      // A control reached with Tab keeps its own Space.
      if (target.closest('button, a, input, summary, [role="button"]')) return;
      event.preventDefault();
      if (!event.repeat) setFlipped(!flipped);
    } else if (['1', '2', '3'].includes(event.key) && !event.repeat) {
      event.preventDefault();
      // The answer comes first: on the question side a rating key only turns the card.
      if (flipped) onRate(RATINGS[Number(event.key) - 1]);
      else setFlipped(true);
    }
  };
  useEffect(() => {
    const listen = (event: KeyboardEvent) => onKey.current(event);
    document.addEventListener('keydown', listen);
    return () => document.removeEventListener('keydown', listen);
  }, []);

  const paged = count > 1;
  const place = (
    <>
      <span aria-hidden>{at + 1} / {count}</span>
      <span className="sr-only">第 {at + 1} 张，共 {count} 张</span>
    </>
  );
  const pageKey = 'w-full !text-[15px] sm:!min-h-14 sm:w-26';

  return (
    <>
      <div
        className="mx-auto max-w-[46rem]"
        // Mouse clicks leave the focus alone, so Space keeps turning the card instead of repeating the last button.
        onMouseDown={(event) => {
          if ((event.target as Element).closest('button, label')) event.preventDefault();
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <BackLink />
          <div className="flex items-center gap-1">
            <IconButton label="编辑这张闪卡" onClick={() => setEditing(true)}><Pencil size={16} /></IconButton>
            {tools}
          </div>
        </div>
        <div className="flex min-h-8 items-center gap-4">
          <h1 className="min-w-0 flex-1 truncate font-title text-[22px] leading-tight font-bold sm:text-[28px]" title={title}>{title}</h1>
          {paged && <span className="shrink-0 font-num text-xl max-sm:hidden">{place}</span>}
          {tally}
        </div>
        {strip}

        <p role="status" className="my-2 flex min-h-9 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
          {last ? (
            <span key={dealKey} className="flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ animation: 'rise 0.25s ease-out' }}>
              <CornerDownRight size={16} className={cx('shrink-0', MARKS[last.rating].text)} aria-hidden />
              <span className="text-muted">{lastLabel}{RATING_LABEL[last.rating]}</span>
              <strong className={cx('font-title text-base', last.rating !== 'known' && 'marker px-1')}>{last.headline}</strong>
              <span className="text-muted">{last.detail}</span>
            </span>
          ) : rated ? (
            <span className="text-muted">这张已记为<strong className={cx('ml-1', MARKS[rated].text)}>{RATING_LABEL[rated]}</strong></span>
          ) : (
            <span className="text-muted">{again ? '这张刚才没记牢，再想一次。' : '先在心里说出答案，再翻面。'}</span>
          )}
        </p>

        <FlipCard key={dealKey} card={card} again={again} flipped={flipped} cloze={cloze} onFlip={() => setFlipped(!flipped)} onSwipe={onTurn} />

        {/* Phones: paging right under the card, the main keys below it. Wider screens: all in one row, paging on the outside. */}
        <div className={cx('mt-3 grid gap-2 sm:mt-4', paged && 'grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:grid-cols-[auto_minmax(0,1fr)_auto]')}>
          {paged && (
            <>
              <Button className={pageKey} icon={<ArrowLeft size={18} />} disabled={at <= 0} title={at <= 0 ? '已经是第一张' : '上一张（←）'} onClick={() => onTurn(-1)}>上一张</Button>
              <span className="min-w-20 self-center text-center font-num text-lg sm:hidden">{place}</span>
              <Button className={cx(pageKey, 'sm:order-last')} disabled={at >= count - 1} title={at >= count - 1 ? '已经是最后一张' : '下一张（→）'} onClick={() => onTurn(1)}>
                下一张
                <ArrowRight size={18} aria-hidden />
              </Button>
            </>
          )}
          <div className={cx('min-w-0', paged && 'max-sm:col-span-3')}>
            {rated ? (
              <div className="flex gap-2">
                <Button className="!min-h-14 min-w-0 flex-1 !text-base" icon={<FlipHorizontal2 size={18} />} onClick={() => setFlipped(!flipped)}>{flipped ? '看问题' : '看答案'}</Button>
                {onRetake && <Button className="!min-h-14 min-w-0 flex-1 !text-base" icon={<RotateCcw size={17} />} onClick={onRetake}>再翻一次</Button>}
              </div>
            ) : flipped ? (
              <div className="grid grid-cols-3 gap-2" role="group" aria-label="记得怎么样">
                {RATINGS.map((rating) => {
                  const { icon: Icon, text, button, note, key } = MARKS[rating];
                  return (
                    <button
                      key={rating}
                      type="button"
                      disabled={busy !== null}
                      onClick={() => onRate(rating)}
                      className={cx('flex min-h-14 flex-col items-center justify-center rounded-ctl border px-1 py-1.5 transition-colors disabled:opacity-60', button)}
                    >
                      <span className="flex items-center gap-1.5 text-[15px] font-semibold whitespace-nowrap">
                        {busy === rating ? <span className="spinner" /> : <Icon size={17} strokeWidth={2.75} className={cx('shrink-0', text)} />}
                        {RATING_LABEL[rating]}
                        <Kbd className="ml-0.5 opacity-70 max-sm:hidden">{key}</Kbd>
                      </span>
                      {/* Only a round has a queue to put the card back into. */}
                      {!onRetake && <span className="text-xs text-muted">{note}</span>}
                    </button>
                  );
                })}
              </div>
            ) : (
              <Button variant="primary" className="!min-h-14 w-full !text-base" icon={<FlipHorizontal2 size={18} />} onClick={() => setFlipped(true)}>
                翻面看答案
                <Kbd className="ml-1 opacity-80 max-sm:hidden">Space</Kbd>
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-1 text-[13px] text-muted">
          <Checkbox
            checked={blanks}
            className="!text-[13px]"
            onChange={(value) => {
              setBlanks(value);
              cloze.setOn(value);
            }}
          >
            翻面后先挖空关键词
          </Checkbox>
          <span className="pointer-coarse:hidden">空格翻面，翻面后按 1、2、3 评分{paged && '，← → 翻页'}</span>
          <span className="hidden pointer-coarse:inline">点卡片翻面{paged && '，左右滑动翻页'}</span>
        </div>

        {children}
      </div>
      {editing && <FlashcardEditor card={card} onClose={() => setEditing(false)} onSaved={onSaved} />}
    </>
  );
}

function Tally({ slots }: { slots: Slot[] }) {
  return (
    <span className="flex shrink-0 items-center gap-3 text-muted">
      {RATINGS.map((rating) => {
        const { icon: Icon, text } = MARKS[rating];
        return (
          <span key={rating} className="flex items-center gap-1" title={RATING_LABEL[rating]}>
            <Icon size={14} strokeWidth={3} className={text} aria-label={RATING_LABEL[rating]} />
            <span className="font-num text-base">{slots.filter((item) => item.rating === rating).length}</span>
          </span>
        );
      })}
    </span>
  );
}

/** The whole round at a glance. A card that was put back shows up as a new outlined piece further along. */
function Queue({ slots, at }: { slots: Slot[]; at: number }) {
  return (
    <div className={cx('mt-1 flex h-4 items-center', slots.length <= 60 && 'gap-0.5')} aria-hidden>
      {slots.map((slot, index) => (
        <span
          key={slot.key}
          className={cx(
            'min-w-0 flex-1 rounded-[2px] transition-[height] duration-200',
            index === at ? 'h-4' : 'h-2',
            slot.rating ? MARKS[slot.rating].fill : index === at ? 'bg-pen' : slot.again ? 'border border-pen bg-pen-soft' : 'bg-line-strong/55',
          )}
          style={slot.again ? { animation: 'appear 0.5s ease-out' } : undefined}
        />
      ))}
    </div>
  );
}

/** True when the touch began on something that scrolls sideways itself, such as a long formula. */
function scrollsSideways(target: EventTarget, root: Element): boolean {
  for (let element = target instanceof Element ? target : null; element && element !== root; element = element.parentElement) {
    if (element.scrollWidth > element.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(element).overflowX)) return true;
  }
  return false;
}

function FlipCard({ card, again, flipped, cloze, onFlip, onSwipe }: {
  card: Flashcard;
  again: boolean;
  flipped: boolean;
  cloze: Cloze;
  onFlip: () => void;
  onSwipe: (step: number) => void;
}) {
  const [hint, setHint] = useState(false);
  const front = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  // The visible side takes the focus: arrow keys scroll it and screen readers go on reading there.
  useEffect(() => {
    if (document.querySelector('[aria-modal="true"]')) return;
    (flipped ? back : front).current?.focus({ preventScroll: true });
  }, [flipped]);

  const onTouchEnd = (event: TouchEvent) => {
    const from = touch.current;
    touch.current = null;
    if (!from || window.getSelection()?.isCollapsed === false) return;
    const { clientX, clientY } = event.changedTouches[0];
    const [dx, dy] = [clientX - from.x, clientY - from.y];
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.8) onSwipe(dx < 0 ? 1 : -1);
  };

  const place = [card.course_title, card.chapter_title].filter(Boolean).join('，');
  return (
    <div
      className="flip h-[clamp(14.5rem,40dvh,22rem)] cursor-pointer sm:h-[clamp(18rem,52dvh,34rem)]"
      style={{ animation: 'appear 0.2s ease-out' }}
      onClick={(event) => {
        if ((event.target as Element).closest('button, a, [role="button"]') || window.getSelection()?.isCollapsed === false) return;
        onFlip();
      }}
      onTouchStart={(event) => {
        const { clientX: x, clientY: y } = event.touches[0];
        touch.current = event.touches.length === 1 && !scrollsSideways(event.target, event.currentTarget) ? { x, y } : null;
      }}
      onTouchEnd={onTouchEnd}
    >
      <div className="flip-card" data-flipped={flipped}>
        <Face
          ref={front}
          stamp="问"
          stampClass="bg-pen-soft text-pen"
          label={place}
          aside={again && <Tag tone="warn">再考一次</Tag>}
          hidden={flipped}
          foot={
            card.hint_md && !hint
              ? <Button size="sm" variant="ghost" className="!text-hl-ink" icon={<Lightbulb size={15} />} onClick={() => setHint(true)}>显示提示</Button>
              : null
          }
        >
          <Markdown className="text-[17px] sm:text-[19px]">{card.front_md}</Markdown>
          {hint && card.hint_md && (
            <div className="mt-5 flex gap-2.5 rounded-ctl bg-hl-soft px-4 py-3 text-sm" style={{ animation: 'rise 0.2s ease-out' }}>
              <Lightbulb size={16} className="mt-1 shrink-0 text-hl-ink" aria-label="提示" />
              <Markdown className="flex-1">{card.hint_md}</Markdown>
            </div>
          )}
        </Face>
        <Face
          ref={back}
          className="flip-back group/cloze"
          stamp="答"
          stampClass="bg-ok-soft text-ok"
          label={<Markdown inline className="truncate">{oneLine(card.front_md)}</Markdown>}
          // Up here it takes no height from the answer. The foot is full on a phone.
          aside={card.source_ref_info && <SourceRefLink compact source={card.source_ref_info} courseId={card.course_id} />}
          hidden={!flipped}
          foot={<ClozeSwitch cloze={cloze} emptyNote="这张卡没有可挖的词，编辑时可以补上。" />}
        >
          <Markdown className="text-[16px] sm:text-[17px]" {...cloze.props} clozeKeywords={card.cloze_keywords}>{card.back_md}</Markdown>
        </Face>
      </div>
    </div>
  );
}

function Face({ ref, className, stamp, stampClass, label, aside, hidden, foot, children }: {
  ref: Ref<HTMLDivElement>;
  className?: string;
  stamp: string;
  stampClass: string;
  label: ReactNode;
  aside?: ReactNode;
  /** Turned away: out of reach for clicks, Tab and screen readers. */
  hidden: boolean;
  foot: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={cx('sheet flip-face flex flex-col', className)} inert={hidden}>
      <header className="flex items-center gap-2.5 border-b border-line py-2 pr-3 pl-4 text-[13px] text-muted sm:pl-5">
        <span className={cx('flex size-7 shrink-0 items-center justify-center rounded-chip font-title text-base font-bold', stampClass)}>{stamp}</span>
        <div className="min-w-0 flex-1 truncate">{label}</div>
        {aside}
      </header>
      <div ref={ref} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 outline-none sm:px-8">
        <div className="mx-auto flex min-h-full max-w-[38rem] flex-col justify-center">{children}</div>
      </div>
      <footer className="flex min-h-12 items-center border-t border-line px-3 py-1.5 empty:hidden sm:px-4">{foot}</footer>
    </section>
  );
}

function Details({ card, onStatus, onRemove }: { card: Flashcard; onStatus: (status: Flashcard['status']) => void; onRemove: () => void }) {
  const origin = card.source_id && (card.source_kind === 'error' ? href('errors', card.source_id) : card.source_kind === 'handout' ? href('handouts', card.source_id) : null);
  const rows: [string, ReactNode][] = [
    ['来源', origin ? <a href={origin} className="font-medium text-pen underline-offset-4 hover:underline">{CARD_SOURCE[card.source_kind]}</a> : CARD_SOURCE[card.source_kind]],
    ...(card.source_ref_info ? [['参考原文', <SourceRefLink source={card.source_ref_info} courseId={card.course_id} />] satisfies [string, ReactNode]] : []),
    ['下次复习', <CardDue card={card} />],
    ['熟悉度', <Ease level={card.ease_level} />],
    ['记录', card.review_count ? `翻过 ${card.review_count} 次，忘了 ${card.lapse_count} 次，连续记住 ${card.streak} 次` : '还没有翻过'],
    ['标签', card.tags.length ? <span className="flex flex-wrap justify-end gap-1.5">{card.tags.map((tag) => <Tag key={tag} className="max-w-full !whitespace-normal">{tag}</Tag>)}</span> : '没有'],
  ];
  return (
    <section className="mt-8">
      <SectionTitle
        aside={
          <span className="flex gap-1">
            {card.status === 'active'
              ? <Button size="sm" icon={<GraduationCap size={15} />} onClick={() => onStatus('mastered')}>标为已掌握</Button>
              : <Button size="sm" icon={<RotateCcw size={14} />} onClick={() => onStatus('active')}>重新复习</Button>}
            <Button size="sm" className="!text-mark" icon={<Trash2 size={14} />} onClick={onRemove}>删除</Button>
          </span>
        }
      >
        这张卡
      </SectionTitle>
      <dl className="sheet divide-y divide-line text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-5 px-5 py-3">
            <dt className="shrink-0 text-muted">{label}</dt>
            <dd className="min-w-0 text-right">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Summary({ slots, cards, onResume, onRestart }: {
  slots: Slot[];
  cards: Map<string, Flashcard>;
  /** Set when the round was ended with cards left. */
  onResume?: () => void;
  onRestart: (cards: Flashcard[]) => void;
}) {
  const count = (rating: FlashcardRating) => slots.filter((slot) => slot.rating === rating).length;
  const rated = slots.filter((slot) => slot.rating);
  const seen = new Set(rated.map((slot) => slot.id)).size;
  const weak = [...new Set(rated.filter((slot) => slot.rating !== 'known').map((slot) => slot.id))].flatMap((id) => cards.get(id) ?? []);
  return (
    <div className="mx-auto max-w-[46rem]">
      <section className="sheet" style={{ animation: 'rise 0.25s ease-out' }}>
        <div className="px-5 py-7 text-center sm:px-7">
          <h1 className="font-title text-[26px] leading-tight font-bold"><span className="marker px-1.5">{onResume ? '先翻到这里' : '这一轮翻完了'}</span></h1>
          <p className="mt-2.5 text-pretty text-muted">
            {onResume
              ? `翻了 ${seen} 张，还有 ${new Set(slots.filter((slot) => !slot.rating).map((slot) => slot.id)).size} 张没翻。`
              : weak.length ? `${seen} 张里有 ${weak.length} 张没有一次想起来，都列在下面。` : `${seen} 张全都一次想起来了，漂亮。`}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2.5">
            {onResume
              ? <Button variant="primary" icon={<Play size={16} />} onClick={onResume}>接着翻</Button>
              : weak.length > 0 && <Button icon={<RotateCcw size={15} />} onClick={() => onRestart(weak)}>没记牢的再翻一轮</Button>}
            <LinkButton href="#/flashcards">返回全部闪卡</LinkButton>
            {!onResume && <LinkButton variant="primary" href="#/dashboard">看今日下一项<ArrowRight size={16} /></LinkButton>}
          </div>
        </div>
        <dl className="score-box grid-cols-3 border-t border-line">
          <Stat label="记住了" value={`${count('known')} 次`} />
          <Stat label="模糊" value={`${count('vague')} 次`} />
          <Stat label="不会" value={`${count('forgot')} 次`} alert={count('forgot') > 0} />
        </dl>
      </section>
      {weak.length > 0 && (
        <section className="mt-7">
          <SectionTitle>没记牢的卡</SectionTitle>
          <ul className="sheet divide-y divide-line">
            {weak.map((card) => (
              <li key={card.id}>
                <a href={href('flashcards', card.id)} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-well">
                  <Markdown inline className="line-clamp-2 flex-1">{oneLine(card.front_md)}</Markdown>
                  <CardDue card={card} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
