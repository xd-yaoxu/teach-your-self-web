"""Self-contained course examples. Only the two reserved demo courses are reset on force."""

import json
import shutil
from contextlib import ExitStack
from datetime import date, timedelta
from uuid import uuid4

from fastapi import HTTPException

from ..config import get_exports_dir, get_textbooks_dir
from ..database import insert, now
from .ebbinghaus import create_schedule

MATH = "demo-calculus"
CS = "demo-408"
DEMO_DISMISSED_KEY = "demo_dismissed"
MATH_TITLE = "中值定理与辅助函数构造"
CS_TITLE = "动态规划状态转移与 0-1 背包"

MATH_MD = r"""# 中值定理与辅助函数构造

> 高等数学（上） · D003 · 建议 75 分钟。目标是从结论倒推辅助函数，并写全定理的使用条件。

## 上节回顾

导数是切线斜率。先算 $f(x)=x^2$ 在 $[-1,3]$ 上的割线斜率，再找一条平行切线。两端的函数值分别为 1 和 9，割线斜率为 2，解 $2x=2$ 得 $x=1$。

## 本节知识点导图

- 查条件：闭区间连续、开区间可导。端点值相等时优先考虑罗尔定理。
- 看结论：导数等于常数就减去直线，出现导数与原函数之和就尝试乘积求导。
- 验端点：把辅助函数的两个端点值实际算出来。

## 单元 1　把斜率问题转化为零点问题

### 严谨定义与条件

设 $a<b$，函数 $f$ 在 $[a,b]$ 连续，在 $(a,b)$ 可导。拉格朗日中值定理保证存在 $\xi\in(a,b)$，使
$$
f'(\xi)=\frac{f(b)-f(a)}{b-a}=k.
$$
若 $f(a)=f(b)$，则 $k=0$，这就是罗尔定理的情形。

### 大白话与构造

把割线从曲线上减掉，得到竖直距离的有符号函数 $F(x)=f(x)-f(a)-k(x-a)$。两端距离都是零，罗尔定理便给出 $F'(\xi)=0$。打开交互图，移动右端点，观察割线和切线怎样一起转动。

### 常见易错点与踩分点

中值点必须位于开区间。定理保证存在，不能据此断言唯一。写出辅助函数后，还要说明它的连续性、可导性与端点关系。

### 典型例题

**例题 1.** 设 $f$ 在 $[0,1]$ 连续，在 $(0,1)$ 可导，且 $f(0)=0$、$f(1)=2$。证明存在 $\xi\in(0,1)$ 使 $f'(\xi)=4\xi$。

**思路**　把目标改写为 $f'(\xi)-4\xi=0$。由于 $(2x^2)'=4x$，取 $F(x)=f(x)-2x^2$。

**验证**　$F$ 在闭区间连续、开区间可导，且 $F(0)=F(1)=0$。由罗尔定理，存在 $\xi\in(0,1)$ 使 $F'(\xi)=f'(\xi)-4\xi=0$，即得结论。

### 即时巩固

**【选择】Q1-1.** 以下哪个函数在 $[-1,1]$ 上满足罗尔定理的全部条件？

A. $|x|$　 B. $x^2$　 C. $x$　 D. $1/x$

**【填空】Q1-2.** 对 $f(x)=x^2$ 在 $[1,5]$ 使用拉格朗日中值定理，中值点为 ___。

**【计算】Q1-3.** 若例题中改为 $f(1)=3$，要证 $f'(\xi)=9\xi^2$，写出辅助函数并验证。

## 综合练习

### 一、基础理解

**【选择】1.** 若 $f$ 满足拉格朗日中值定理的条件且 $f(a)=f(b)$，必有哪项成立？

A. $f$ 为常数　 B. $f'(a)=0$　 C. 某个内点导数为零　 D. 内点导数均为零

**【填空】2.** 函数 $\ln x$ 在 $[1,e]$ 上的割线斜率为 ___，中值点为 ___。

**【计算】3.** 求 $f(x)=x^3-3x$ 在 $[-\sqrt{3},\sqrt{3}]$ 上全部满足罗尔定理结论的点。

### 二、进阶应用

**【证明】4.** 对任意 $x>0$，证明 $\frac{x}{1+x}<\ln(1+x)<x$。

**【计算】5.** 用中值定理估计 $\sqrt{101}-10$，给出严格的上下界。

### 三、高分突破

**【证明】6.** 设 $f$ 在 $[0,1]$ 连续，在 $(0,1)$ 可导，$f(0)=f(1)=0$。证明存在内点 $\xi$ 使 $f'(\xi)+2f(\xi)=0$。

**【证明】7.** 设 $f$ 在 $[0,2]$ 连续，在 $(0,2)$ 二阶可导，且 $f(0)=0,f(1)=1,f(2)=4$。证明存在 $\eta\in(0,2)$ 使 $f''(\eta)=2$。

## 参考答案与解析

### 即时巩固解析

**Q1-1.** 选 B。平方函数处处可导且两端值相等。A 在零点不可导，C 两端值不同，D 在零点无定义。

**Q1-2.** 割线斜率为 $(25-1)/4=6$，由 $2\xi=6$ 得 $\xi=3$。

**Q1-3.** 取 $F(x)=f(x)-3x^3$，两端值均为零，连续性与可导性由已知条件保证。罗尔定理给出 $f'(\xi)-9\xi^2=0$。

### 综合练习解析

**1.** 选 C。端点值相等时直接应用罗尔定理。端点导数未必存在，平方函数在对称区间上的例子可排除 A、D。

**2.** 斜率为 $1/(e-1)$，解 $1/\xi=1/(e-1)$ 得 $\xi=e-1\in(1,e)$。

**3.** 多项式连续可导，两端值均为零。解 $3x^2-3=0$ 得 $x=\pm1$，二者均为内点。

**4.** 对 $\ln t$ 在 $[1,1+x]$ 使用拉格朗日中值定理，得 $\ln(1+x)=x/\xi$。由 $1<\xi<1+x$ 及 $x>0$，取倒数再乘以 $x$ 即得两边严格不等式。

**5.** 对 $\sqrt t$ 在 $[100,101]$ 使用中值定理，差值为 $1/(2\sqrt{\xi})$。因此 $1/(2\sqrt{101})<\sqrt{101}-10<1/20$。

**6.** 乘以 $e^{2x}$ 可凑出乘积的导数。令 $F(x)=e^{2x}f(x)$，它在闭区间连续、开区间可导，两端同为零。故某内点满足 $F'(\xi)=e^{2\xi}(f'(\xi)+2f(\xi))=0$。指数因子恒正，故结论成立。

**7.** 令 $F(x)=f(x)-x^2$，它在 0、1、2 三点均为零。分别在左右两个闭区间用罗尔定理，得 $F'(u)=F'(v)=0$，其中 $0<u<1<v<2$。由二阶可导知 $F'$ 在 $[u,v]$ 连续、内部可导，再用罗尔定理得 $F''(\eta)=f''(\eta)-2=0$。
"""

CS_MD = r"""# 动态规划状态转移与 0-1 背包

> 408 数据结构与算法 · D002 · 建议 60 分钟。把一次选择写成状态转移，并能用反例解释循环方向。

## 上节回顾

递归搜索每件物品的取舍会产生大量重复子问题。若两条搜索路径剩余的物品和可用容量都相同，后续可获得的最大价值也相同。

## 本节知识点导图

- 用物品前缀长度和容量标记子问题。
- 比较跳过与装入两条路径，先写二维表，再压缩到一行。
- 用单件物品检查是否发生重复使用。

## 单元 1　一次决策只读上一行

### 严谨定义与条件

物品重量为正整数，每件至多选一次。$D(i,c)$ 表示只用前 $i$ 件、总重量不超过 $c$ 的最大价值。允许空集，因此 $D(0,c)=0$。第 $i$ 件重 $w_i$、价值 $v_i$。
$$
D(i,c)=\begin{cases}
D(i-1,c),&c<w_i,\\
\max\{D(i-1,c),D(i-1,c-w_i)+v_i\},&c\ge w_i.
\end{cases}
$$

### 大白话与实现

上一行保存尚未考虑当前物品时的答案。压缩成一行后，从大容量向小容量写，较小容量处的旧答案仍然可读。

```python
def knapsack(items, capacity):
    best_value = [0] * (capacity + 1)
    for w, v in items:
        for c in range(capacity, w - 1, -1):
            best_value[c] = max(best_value[c], best_value[c-w] + v)
    return best_value[capacity]
```

### 常见易错点

如果要求恰好装满，只有容量零可以初始化为零，其余容量应标记为不可达。两种题目的初值不能混用。

### 典型例题

物品的（重量，价值）依次为 $(2,3),(3,4),(4,5)$，容量 5。前两件可同时放入，价值 7。考虑第三件时，剩余容量 1 装不下前两件中的任何一件，选它只能得到 5。因此保留 7。打开步进表逐格核验这次比较。

### 即时巩固

**【填空】Q1-1.** 例题中 $D(2,4)=$ ___。

**【计算】Q1-2.** 写出处理第一件物品后容量 0 至 5 的整行。

**【简答】Q1-3.** 二维表按行填充时，行内容量一定要倒序吗？

## 综合练习

### 基础理解

**【选择】1.** 二维表有 $n$ 件物品、容量 $W$，时间复杂度为哪一项（$n,W\ge1$）？

A. $O(n+W)$　 B. $\Theta(nW)$　 C. $\Theta(n^2W)$

**【计算】2.** 将例题容量改为 6，求最优价值和物品组合。

### 进阶应用

**【代码】3.** 找出下列循环的错误。用一件重 2、价值 3 的物品和容量 4 展示错误结果，并改正。

```python
dp = [0] * (capacity + 1)
for w, v in items:
    for c in range(w, capacity + 1):
        dp[c] = max(dp[c], dp[c-w] + v)
        # trace: {"best_value": "$%d" % dp[c]}
```

**【设计】4.** 给定完整二维表，如何还原一组最优选择？

### 高分突破

**【证明】5.** 用循环不变式证明一维倒序更新和二维转移等价。

## 参考答案与解析

**Q1-1.** 4。容量 4 装不下前两件之和，单选第二件更优。

**Q1-2.** 依次是 0、0、3、3、3、3。容量增加不允许重复选择第一件。

**Q1-3.** 不必。整行仅依赖已经完成的上一行，同一行内各格可按任意顺序计算。

**1.** 选 B。每个格子至多进行一次加法和一次比较，共有 $(n+1)(W+1)$ 个格子。

**2.** 第一件加第三件重 6、价值 8。第二件加第三件超重，前两件价值 7，单件最多 5。

**3.** 正序更新到容量 4 时读取了本轮刚写入的 `dp[2]`，得到 6，正确值为 3。将内层循环替换为：

```python
for c in range(capacity, w - 1, -1):
    dp[c] = max(dp[c], dp[c-w] + v)
```

**4.** 从 $(n,W)$ 开始，若本格等于上方则跳过当前物品，否则记录它并从容量扣除其重量。每步都把物品下标减一。平局时选择跳过仍可保留最优值。

**5.** 初始全零表示第零行。假设处理第 $i$ 件前数组表示第 $i-1$ 行。更新容量 $c$ 前，大于 $c$ 的格子已表示第 $i$ 行，其余格子仍是上一行。由于 $w_i>0$，读取的 $c$ 与 $c-w_i$ 都未被覆盖，所以写入值与二维转移相同。不足该物品重量的格子无需更新。归纳得证。
"""

HTML_HEAD = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}body{font:16px/1.6 system-ui;color:#17324a;background:#f6f8fb;
max-width:680px;margin:auto;padding:20px}h2{margin:4px 0 12px}svg,table{width:100%;background:white;
border-radius:12px;margin:12px 0}button,input{accent-color:#006957;cursor:pointer}
button{padding:8px 16px;border-radius:8px;border:0;background:#006957;color:white;font:inherit}
button:disabled{opacity:.4}output{display:block;padding:12px;background:#e0f2ec;border-radius:8px}
td,th{text-align:center;padding:8px 2px}td.read{background:#ffdfab}td.focus{background:#006957;color:white}
</style>"""

MATH_HTML = HTML_HEAD + """<title>中值点实验</title>
<h2>割线与切线何时平行？</h2>
<div>曲线 y = x²，固定左端点 a = −1。<strong style="color:#b44c09">橙色为割线</strong>，
<strong style="color:#006957">绿色为平行切线</strong>。</div>
<svg viewBox="0 0 500 315" role="img" aria-label="抛物线上的割线与平行切线">
<path stroke="#bdc9d4" d="M20 248H480 M175 14V300"/>
<path fill="none" stroke="#27486a" stroke-width="3" d="M25 194 Q265 366.8 505 -13.36"/>
<g id="plot"></g></svg>
<label>右端点 b <input id="right" type="range" min="-0.5" max="3" step="0.1" value="2"></label>
<button id="rolle">令两端等高</button><p><output id="result" aria-live="polite"></output></p>
<script>
const $ = id => document.getElementById(id);
const X=x=>175+100*x,Y=y=>248-24*y;
function draw(){
  const b=Number($('right').value), m=b-1, t=m/2;
  const line=(x,y,u,v,color)=>`<line x1="${X(x)}" y1="${Y(y)}" x2="${X(u)}" y2="${Y(v)}" stroke="${color}" stroke-width="3"/>`;
  $('plot').innerHTML=line(-1,1,b,b*b,'#b44c09')+line(t-1.4,t*t-1.4*m,t+1.4,t*t+1.4*m,'#006957')
    +[-1,b,t].map((x,i)=>`<circle cx="${X(x)}" cy="${Y(x*x)}" r="5" fill="${i===2?"#006957":"#b44c09"}"/>`).join('');
  $('result').textContent=`b = ${b.toFixed(1)}，割线斜率 b − 1 = ${m.toFixed(1)}，切点 ξ = ${t.toFixed(2)}，切线斜率 2ξ = ${m.toFixed(1)}。`
    +(m===0?'两端等高，罗尔定理给出水平切线。':'改变 b，观察两条线的斜率始终相等。');
}
$('right').oninput=draw;
$('rolle').onclick=()=>{$('right').value=1;draw()};
draw();
</script></html>"""

CS_HTML = HTML_HEAD + """<title>背包逐格推演</title>
<h2>0-1 背包 · 逐格推演</h2>
物品（重量，价值）依次为 (2,3)、(3,4)、(4,5)。容量上限为 5。
<table id="grid" aria-label="行是物品数，列是容量"></table>
<output id="why" aria-live="polite"></output>
<p><button id="prev">上一步</button> <button id="next">下一步</button>
<button id="reset">重置</button> <span id="count"></span></p>
<script>
const $=id=>document.getElementById(id),items=[[2,3],[3,4],[4,5]];
let step=0;
function draw(){
  const d=[Array(6).fill(0)],read=new Set();
  let why='第 0 行：没有物品，各容量的最优价值均为 0。';
  for(let k=0;k<step;k++){
    const i=1+Math.floor(k/6),c=k%6,[w,v]=items[i-1],skip=d[i-1][c];
    if(!d[i]) d[i]=[];
    const take=c>=w?d[i-1][c-w]+v:-1;
    d[i][c]=Math.max(skip,take);
    if(k===step-1){
      read.add(k);
      if(c>=w)read.add(k-w);
      why=`第 ${i} 件，容量 ${c}。`+(c<w?`放不下，沿用上一行的 ${skip}。`:
        `跳过得 ${skip}，选入得 ${take-v} + ${v} = ${take}，取较大值 ${d[i][c]}。`);
    }
  }
  let html='<tr><th>件数 / 容量</th>'+[0,1,2,3,4,5].map(c=>'<th>'+c+'</th>').join('')+'</tr>';
  for(let i=0;i<=3;i++){
    html+='<tr><th>'+i+'</th>';
    for(let c=0;c<6;c++){
      const n=i*6+c,cls=step&&n===step+5?'focus':read.has(n)?'read':'';
      html+='<td class="'+cls+'">'+(d[i]?.[c]??'·')+'</td>';
    }
    html+='</tr>';
  }
  $('grid').innerHTML=html;
  $('count').textContent=step+' / 18';
  $('why').textContent=why+(step===18?' 最优组合是前两件，总价值 7。':'');
  $('prev').disabled=step===0;
  $('next').disabled=step===18;
}
$('next').onclick=()=>{step++;draw()};
$('prev').onclick=()=>{step--;draw()};
$('reset').onclick=()=>{step=0;draw()};
draw();
</script></html>"""

ERRORS = [
    (r"设 $f$ 在 $[0,1]$ 连续、内部可导，$f(0)=0,f(1)=1$。证某内点满足 $f'(\xi)=2\xi$。",
     r"令 $F(x)=f(x)-2x$，两端无法配平。", "把目标导数直接当成要减去的函数。",
     r"取 $F(x)=f(x)-x^2$。两端同为零，连续性与可导性满足罗尔定理，故某内点有 $F'(\xi)=0$。",
     r"保持题设条件，证明某内点有 $f'(\xi)=3\xi^2$。",
     r"取 $F(x)=f(x)-x^3$。由 $F(0)=F(1)=0$ 及罗尔定理得证。"),
    (r"设 $f$ 在 $[0,1]$ 连续、内部可导且两端值均为零。证某内点有 $f'(\xi)=f(\xi)$。",
     r"尝试直接对 $f$ 使用罗尔定理，只得到导数为零。", "未把导数与原函数的差识别为乘积求导。",
     r"令 $F(x)=e^{-x}f(x)$，它满足罗尔定理条件，故某内点使 $e^{-\xi}(f'(\xi)-f(\xi))=0$。",
     r"同样条件下，证明某内点有 $f'(\xi)=3f(\xi)$。",
     r"取 $F(x)=e^{-3x}f(x)$，两端均为零，应用罗尔定理后约去正的指数因子。"),
    (r"设 $f$ 在 $[1,2]$ 连续、内部可导且 $f(2)=2f(1)$。证某内点有 $\xi f'(\xi)=f(\xi)$。",
     r"取 $xf(x)$ 后求导，得到的两项同号。", "未结合端点比例判断应使用商法则。",
     r"设 $F(x)=f(x)/x$，分母不为零且端点值相等。罗尔定理给出 $(\xi f'(\xi)-f(\xi))/\xi^2=0$。",
     r"将条件改为 $f(2)=4f(1)$，证明某内点有 $\xi f'(\xi)=2f(\xi)$。",
     r"对 $F(x)=f(x)/x^2$ 用罗尔定理，由 $F'(\xi)=(\xi f'(\xi)-2f(\xi))/\xi^3=0$ 得证。"),
]


def _chapters(conn, course_id, chapters):
    for i, (title, milestone, status) in enumerate(chapters, 1):
        insert(conn, "chapters", id=f"{course_id}-{i}", course_id=course_id, title=title,
               order_index=i, week_range=f"第 {i} 周", milestone=milestone, status=status)


def _lesson(conn, course_id, chapter, label, title, md, html, nodes):
    mindmap = dict(title=title, subtitle="先读学习路线，再尝试独立推导",
                   nodes=[dict(title=name, lines=[line]) for name, line in nodes])
    insert(conn, "handouts", id=f"{course_id}-lesson", course_id=course_id,
           chapter_id=f"{course_id}-{chapter}", day_label=label, title=title, markdown_content=md,
           mindmap_json=mindmap, interactive_htmls_json=[dict(title=title, html=html)])


def _tasks(conn, course_id, today, tasks):
    for offset, day, chapter, topic, minutes, criteria, status in tasks:
        insert(conn, "daily_tasks", course_id=course_id, chapter_id=f"{course_id}-{chapter}",
               day_label=day, scheduled_date=(today + timedelta(days=offset)).isoformat(),
               topic=topic, estimated_minutes=minutes, acceptance_criteria=criteria, status=status,
               handout_id=f"{course_id}-lesson" if offset == 0 else None)


def is_demo_dismissed(conn) -> bool:
    row = conn.execute("SELECT value_json FROM app_settings WHERE key=?", (DEMO_DISMISSED_KEY,)).fetchone()
    if not row:
        return False
    try:
        return bool(json.loads(row["value_json"]).get("dismissed"))
    except Exception:
        return False


def mark_demo_dismissed(conn, dismissed: bool = True) -> None:
    conn.execute(
        """INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at""",
        (DEMO_DISMISSED_KEY, json.dumps({"dismissed": dismissed}), now()),
    )


def get_demo_status(conn) -> dict:
    ids = [cid for cid in (MATH, CS) if conn.execute("SELECT 1 FROM courses WHERE id=?", (cid,)).fetchone()]
    counts = {
        table: conn.execute(f"SELECT COUNT(*) FROM {table} WHERE course_id IN (?,?)", (MATH, CS)).fetchone()[0]
        for table in ("textbooks", "flashcards", "study_logs", "tutor_sessions")
    }
    counts["custom_handouts"] = conn.execute("""
        SELECT COUNT(*) FROM handouts WHERE course_id IN (?,?) AND id NOT IN (?,?)""",
        (MATH, CS, f"{MATH}-lesson", f"{CS}-lesson")).fetchone()[0]
    counts["custom_errors"] = conn.execute("""
        SELECT COUNT(*) FROM error_items WHERE (course_id=? AND code NOT IN ('E001','E002','E003'))
        OR course_id=?""", (MATH, CS)).fetchone()[0]
    counts["total"] = sum(counts.values())
    return dict(has_demo_courses=bool(ids), demo_course_ids=ids, user_content_counts=counts)


def _move_export(undo, prefix, old_id, new_id):
    root = get_exports_dir().resolve()
    old, new = root / f"{prefix}_{old_id}", root / f"{prefix}_{new_id}"
    if old.parent != root or old.is_symlink() or old.resolve().parent != root:
        raise HTTPException(409, "示例课程导出目录无效，已取消转为个人课程。")
    if old.is_dir():
        old.rename(new)
        undo.callback(new.rename, old)
    return new


def _rekey_lessons(conn, course_id, undo):
    chapters = conn.execute("SELECT id FROM chapters WHERE course_id=? AND id GLOB 'demo-*'",
                            (course_id,)).fetchall()
    for (old,) in chapters:
        new = uuid4().hex
        conn.execute("UPDATE chapters SET id=? WHERE id=?", (new, old))
        for table in ("daily_tasks", "handouts", "flashcards"):
            conn.execute(f"UPDATE {table} SET chapter_id=? WHERE chapter_id=?", (new, old))
    lessons = conn.execute("SELECT id FROM handouts WHERE course_id=? AND id GLOB 'demo-*'",
                           (course_id,)).fetchall()
    for (old,) in lessons:
        new = uuid4().hex
        directory = _move_export(undo, "handout", old, new)
        conn.execute("""UPDATE handouts SET id=?,
            compact_pdf_path=CASE WHEN compact_pdf_path IS NOT NULL THEN ? END,
            loose_pdf_path=CASE WHEN loose_pdf_path IS NOT NULL THEN ? END WHERE id=?""",
            (new, str(directory / "compact.pdf"), str(directory / "loose.pdf"), old))
        for table in ("daily_tasks", "handout_qa"):
            conn.execute(f"UPDATE {table} SET handout_id=? WHERE handout_id=?", (new, old))
        conn.execute("UPDATE flashcards SET source_id=? WHERE source_kind='handout' AND source_id=?", (new, old))


def promote_demo_courses(conn, course_ids=None) -> dict:
    promoted = []
    children = ("chapters", "daily_tasks", "handouts", "error_items", "careless_logs", "tutor_sessions",
                "textbooks", "study_logs", "handout_qa", "flashcards", "flashcard_reviews")
    # Keep file moves reversible until SQLite has checked all references and committed.
    with ExitStack() as undo:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.execute("PRAGMA defer_foreign_keys=ON")
            for old in (MATH, CS):
                if course_ids is not None and old not in course_ids:
                    continue
                course = conn.execute("SELECT * FROM courses WHERE id=?", (old,)).fetchone()
                if course is None:
                    continue
                new = uuid4().hex
                clone = {**course, "id": new}
                conn.execute(f"INSERT INTO courses VALUES ({','.join('?' for _ in clone)})", tuple(clone.values()))
                for table in children:
                    conn.execute(f"UPDATE {table} SET course_id=? WHERE course_id=?", (new, old))
                _rekey_lessons(conn, new, undo)
                _move_export(undo, "errorbook", old, new)
                conn.execute("DELETE FROM courses WHERE id=?", (old,))
                promoted.append(dict(old_id=old, new_id=new, title=course["title"]))
            mark_demo_dismissed(conn, True)
        undo.pop_all()
    return dict(promoted=promoted, count=len(promoted))


def clear_demo_data(conn) -> dict:
    """Remove the two reserved demo courses and persist dismissal so restarts stay clean."""
    with conn:
        if not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        books = conn.execute(
            "SELECT stored_filename FROM textbooks WHERE course_id IN (?,?)", (MATH, CS)
        ).fetchall()
        handouts = conn.execute(
            "SELECT id FROM handouts WHERE course_id IN (?,?)", (MATH, CS)
        ).fetchall()
        conn.execute("DELETE FROM tutor_sessions WHERE course_id IN (?,?)", (MATH, CS))
        removed = conn.execute("DELETE FROM courses WHERE id IN (?,?)", (MATH, CS)).rowcount
        mark_demo_dismissed(conn, True)

    base_books = get_textbooks_dir().resolve()
    for row in books:
        path = base_books / row["stored_filename"]
        if path.parent == base_books and not path.is_symlink() and path.is_file():
            path.unlink(missing_ok=True)
    exports_dir = get_exports_dir().resolve()
    folders = [f"errorbook_{cid}" for cid in (MATH, CS)]
    folders.extend(f"handout_{row['id']}" for row in handouts)
    for folder in folders:
        target = exports_dir / folder
        if target.parent == exports_dir and not target.is_symlink() and target.resolve().parent == exports_dir:
            shutil.rmtree(target, ignore_errors=True)
    return {"cleared": True, "removed_courses": removed}


def seed_demo_data(conn, force: bool = False) -> dict:
    today = date.today()
    with conn:
        if not conn.in_transaction:
            conn.execute("BEGIN IMMEDIATE")
        if not force and (is_demo_dismissed(conn) or conn.execute("SELECT 1 FROM courses LIMIT 1").fetchone()):
            return {"seeded": False}
        if force:
            conn.execute("DELETE FROM courses WHERE id IN (?,?)", (MATH, CS))
            mark_demo_dismissed(conn, False)

        insert(conn, "courses", id=MATH, title="高等数学（上）· 期末与考研夯实", subject="高等数学",
               level="考研公共课", mode="exam_prep", foundation="basic", daily_minutes=75,
               exam_date=(today + timedelta(days=45)).isoformat(), target_goal="期末 90 分，独立完成中值定理证明",
               textbook_ref="同济版《高等数学》上册")
        _chapters(conn, MATH, [
            ("函数与极限", "辨析等价无穷小替换的适用范围", "mastered"),
            ("导数与微分", "复合函数和隐函数求导", "needs_review"),
            ("微分中值定理", "从目标导数反推辅助函数", "in_progress"),
            ("不定积分", "区分换元法与分部积分", "not_started"),
            ("定积分及应用", "建立面积、体积的积分表达式", "not_started"),
        ])
        _lesson(conn, MATH, 3, "D003", MATH_TITLE, MATH_MD, MATH_HTML, [
            ("条件核验", "闭区间连续，开区间可导，再比较端点值。"),
            ("几何直觉", "观察割线斜率，寻找与它平行的切线。"),
            ("逆向构造", "把待证等式移到一边，再识别原函数。"),
            ("书面证明", "验证辅助函数的端点关系，写清中值点所在区间。"),
        ])
        _tasks(conn, MATH, today, [
            (-1, "D002", 2, "复合函数求导复盘", 40, "逐层圈出内层导数", "completed"),
            (0, "D003", 3, MATH_TITLE, 75, "写完三道即时题，独立构造两种辅助函数", "in_progress"),
            (1, "D004", 3, "柯西中值定理与比值极限", 60, "说明分母条件并完成三道极限题", "pending"),
            (2, "D005", 3, "泰勒公式与余项估计", 75, "选择展开点并给出误差上界", "pending"),
        ])
        for i, (question, step, cause, approach, prompt, answer) in enumerate(ERRORS, 1):
            start = today - timedelta(days=int(i == 1))
            schedule = create_schedule(start)
            insert(conn, "error_items", course_id=MATH, code=f"E{i:03d}", chapter_name="微分中值定理",
                   error_type="辅助函数构造", source_ref=f"中值定理预习自测第 {i} 题",
                   question_md=question, wrong_step=step, root_cause=cause, correct_approach=approach,
                   adapted_questions_json=[dict(tag="证明", question_md=prompt, answer_md=answer)],
                   created_at=f"{start.isoformat()}T00:00:00", ebbinghaus_schedule_json=schedule,
                   next_review_date=schedule[0]["due_date"])
        for ref, note in [("D002 第 2 题", "对正弦函数求导时漏乘 2x"),
                          ("D002 第 5 题", "对指数函数求导时漏乘指数的导数")]:
            insert(conn, "careless_logs", course_id=MATH, habit_label="求导漏乘链式法则内层导数",
                   source_ref=ref, note=note)

        insert(conn, "courses", id=CS, title="数据结构与算法（408 考研精学）", subject="数据结构与算法",
               level="考研专业课", mode="self_study", foundation="basic",
               target_goal="能独立写出核心算法并证明时空复杂度", textbook_ref="408 数据结构复习笔记")
        _chapters(conn, CS, [
            ("线性表与栈队列", "分析入栈出栈序列", "mastered"),
            ("递归与动态规划", "从状态定义推导背包递推式", "in_progress"),
            ("树与图", "比较两种遍历并分析复杂度", "not_started"),
            ("查找与排序", "按稳定性和空间限制选算法", "not_started"),
        ])
        _lesson(conn, CS, 2, "D002", CS_TITLE, CS_MD, CS_HTML, [
            ("定义状态", "限定物品前缀和容量，明确允许空集。"),
            ("写出转移", "比较跳过和装入的收益，逐格检查来源。"),
            ("压缩空间", "倒序扫描容量，确保当前物品只被选一次。"),
        ])
        _tasks(conn, CS, today, [
            (-1, "D001", 1, "用栈模拟递归", 40, "画出完整的栈帧变化", "completed"),
            (0, "D002", 2, CS_TITLE, 60, "手填二维表并写出一维实现", "pending"),
            (1, "D003", 2, "完全背包的循环方向", 50, "用单件物品解释两种背包的差别", "pending"),
        ])
    return {"seeded": True, "course_ids": [MATH, CS]}
