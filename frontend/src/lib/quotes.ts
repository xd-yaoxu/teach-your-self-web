/** How far today has got: nothing done yet, something done with more waiting, or everything cleared. */
export type Stage = 'start' | 'going' | 'done';

/** Sidebar lines. Add or change them freely. They break after ，so keep each half within 12 characters. */
export const QUOTES: Record<Stage, string[]> = {
  start: [
    '先做一道最小的题，手热了就好办了。',
    '打开讲义就算开始，后面的会慢慢跟上。',
    '今天不用学完，往前挪一点就行。',
    '昨天卡住的地方，今天可能就松动了。',
    '先坐下来五分钟，剩下的交给惯性。',
  ],
  going: [
    '手感来了，接着往下做。',
    '卡住的那一步，正是要长进的那一步。',
    '错过的题肯再做一遍，就没有白错。',
    '慢一点没关系，把每一步都写清楚。',
    '想不出来就先写已知条件，路常藏在里面。',
    '比起翻开书之前，你已经多会一点了。',
  ],
  done: [
    '今天的题都清空了，漂亮。',
    '该做的都做了，剩下的交给睡眠去巩固。',
    '今天这一页写满了，明天翻新的一页。',
    '收工前，给今天的自己打个勾。',
  ],
};

export function pickQuote(stage: Stage, except?: string): string {
  const others = QUOTES[stage].filter((line) => line !== except);
  return others[Math.floor(Math.random() * others.length)] ?? except ?? '';
}
