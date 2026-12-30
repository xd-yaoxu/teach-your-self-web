const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const ANSWER_HEADING = /参考答案|答案与解析|答案解析|答案及解析|参考解答|参考解析/;

/** Walks lines and reports which ones sit inside a fenced code block. */
function* scan(markdown: string): Generator<{ line: string; code: boolean }> {
  let fence: string | null = null;
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      const closes = mark && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark;
      yield { line, code: true };
      if (closes) fence = null;
    } else if (mark) {
      fence = mark;
      yield { line, code: true };
    } else {
      yield { line, code: false };
    }
  }
}

/** Accepts \(…\), \[…\] and one-line $$…$$, which models emit but remark-math does not treat as display math. */
export function normalizeMath(markdown: string): string {
  const output: string[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (!prose.length) return;
    const text = prose
      .join('\n')
      .split(/(`+[^`]*`+)/)
      .map((part, index) =>
        index % 2
          ? part
          : part
              .replace(/(?<!\\)\\\[([\s\S]+?)\\\]/g, (_, body: string) => ['', '$$', body.trim(), '$$', ''].join('\n'))
              .replace(/(?<!\\)\\\(([\s\S]+?)\\\)/g, (_, body: string) => `$${body.trim()}$`),
      )
      .join('')
      .replace(/^([ \t]*)\$\$[ \t]*([^$\n]+?)[ \t]*\$\$[ \t]*$/gm, (_, pad: string, body: string) =>
        [`${pad}$$`, `${pad}${body}`, `${pad}$$`].join('\n'),
      );
    output.push(text);
    prose = [];
  };
  for (const { line, code } of scan(markdown)) {
    if (code) {
      flush();
      output.push(line);
    } else {
      prose.push(line);
    }
  }
  flush();
  return output.join('\n');
}

/** One line for lists: blocks are flattened, formulas stay readable. */
export function oneLine(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(?:```|$)/g, ' [代码] ')
    .replace(/\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/g, (_, bracket?: string, dollar?: string) => ` $${(bracket ?? dollar ?? '').trim()}$ `)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Segment {
  answer: boolean;
  heading: string;
  markdown: string;
}

/** Splits off answer sections so they can stay folded. A later heading of the same rank ends the section. */
export function splitAnswers(markdown: string): Segment[] {
  const segments: Segment[] = [];
  let lines: string[] = [];
  let current: { answer: boolean; heading: string; level: number } = { answer: false, heading: '', level: 0 };
  const push = () => {
    const text = lines.join('\n').trim();
    if (text || current.answer) segments.push({ answer: current.answer, heading: current.heading, markdown: text });
    lines = [];
  };
  for (const { line, code } of scan(markdown)) {
    const match = code ? null : /^\s{0,3}(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (match) {
      const level = match[1].length;
      const isAnswer = ANSWER_HEADING.test(match[2]);
      if (!current.answer && isAnswer) {
        push();
        current = { answer: true, heading: match[2].replace(/[*_`]/g, ''), level };
        continue;
      }
      if (current.answer && level <= current.level) {
        push();
        current = isAnswer
          ? { answer: true, heading: match[2].replace(/[*_`]/g, ''), level }
          : { answer: false, heading: '', level: 0 };
        if (isAnswer) continue;
      }
    }
    lines.push(line);
  }
  push();
  return segments;
}

export interface Question {
  id: string;
  tag: string;
  stem: string;
  fullText: string;
  answerText?: string;
  options: string[];
}

const QUESTION = /^\s{0,3}\*\*【([^】]+)】\s*([^*]+?)\s*[.．、:：]?\s*\*\*\s*(.*)$/;
const ANSWER_ITEM = /^\s{0,3}\*\*(?:【[^】]+】\s*)?([A-Za-z0-9_-]+)\s*[.．、:：]?\s*\*\*\s*(.*)$/;

function extractAnswerMap(markdown: string): Map<string, string> {
  const map = new Map<string, string>();
  let currentId: string | null = null;
  let lines: string[] = [];
  const flush = () => {
    if (currentId) {
      const text = lines.join('\n').trim();
      if (text && !map.has(currentId)) map.set(currentId, text);
    }
    currentId = null;
    lines = [];
  };
  for (const segment of splitAnswers(markdown)) {
    if (!segment.answer) continue;
    for (const { line, code } of scan(segment.markdown)) {
      if (code) {
        if (currentId) lines.push(line);
        continue;
      }
      const match = ANSWER_ITEM.exec(line);
      if (match) {
        flush();
        currentId = match[1].trim();
        if (match[2]) lines.push(match[2]);
      } else if (/^\s{0,3}#{1,6}\s/.test(line)) {
        flush();
      } else if (currentId) {
        lines.push(line);
      }
    }
    flush();
  }
  return map;
}

/** Finds "**【选择】1.** …" items in the visible part of a handout to build the answer sheet and error import. */
export function findQuestions(markdown: string): Question[] {
  const answerMap = extractAnswerMap(markdown);
  const found: Question[] = [];
  let open: { question: Question; text: string[] } | null = null;
  const close = () => {
    if (!open) return;
    const body = open.text.join('\n').trim();
    open.question.fullText = body || open.question.stem;
    open.question.answerText = answerMap.get(open.question.id);
    if (/选择|单选|多选/.test(open.question.tag)) {
      const letters = [...body.matchAll(/(?:^|[\s　])([A-H])\s*[.．、)）]/g)].map((match) => match[1]);
      const unique = [...new Set(letters)];
      if (unique.length >= 2) open.question.options = unique;
    }
    found.push(open.question);
    open = null;
  };
  for (const segment of splitAnswers(markdown)) {
    if (segment.answer) continue;
    for (const { line, code } of scan(segment.markdown)) {
      if (code) {
        open?.text.push(line);
        continue;
      }
      const match = QUESTION.exec(line);
      if (match) {
        close();
        open = {
          question: { id: match[2].trim(), tag: match[1], stem: match[3], fullText: match[3], options: [] },
          text: [match[3]],
        };
      } else if (/^\s{0,3}#{1,6}\s/.test(line)) {
        close();
      } else {
        open?.text.push(line);
      }
    }
    close();
  }
  const seen = new Set<string>();
  return found.filter((question) => !seen.has(question.id) && seen.add(question.id));
}
