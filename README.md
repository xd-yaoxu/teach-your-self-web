# Teach Your Self Web

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

面向**大学课程、考研备考与编程语言自学**的本地优先（Local-First）智能学习、多格式资料解析、3D 记忆闪卡与艾宾浩斯复盘工作台。

由自学导师技能 [teach-your-self](https://github.com/xd-yaoxu/teach-your-self) 演进而来，提供 **Windows 免安装独立桌面版**（约 45 MB，双击即用、无需 Python / Node.js）与 **本地响应式 PWA Web 版**（FastAPI + SQLite WAL + React 19 + Tailwind CSS v4 + KaTeX + 可选 XeLaTeX 双版 PDF 引擎）。

> 默认以**干净空白的学习库**启动，不预置演示课；如需参考排版或体验完整数据，可随时在「引擎与设置 → 演示数据」中一键载入或撤除。

---

## 界面预览

> 以下截图均使用系统内置演示课程数据拍摄（支持**浅色演算纸**与**暖炭黑书房深色**双主题一键切换）。

### 1. 零决策学习看板（今日下一项行动卡 + 试卷得分栏 + 到期打卡）
![学习看板](docs/screenshots/dashboard.png)

### 2. 多格式教材与参考资料、AI 章节地图与滚动任务
![课程资料与章节地图](docs/screenshots/course-materials.png)

### 3. 讲义工坊（结构化导图 + 沙盒互动教学图 + 实时答疑 + 双版 PDF）
![讲义工坊](docs/screenshots/handout-studio.png)

### 4. 3D 记忆闪卡与挖空背诵（暖炭黑深色主题）
![3D 记忆闪卡与挖空背诵](docs/screenshots/flashcards-dark.png)

### 5. 艾宾浩斯错题本（五步遗忘曲线 + 错因拆解 + 一键转闪卡）
![艾宾浩斯错题本](docs/screenshots/errorbook.png)

---

## 核心特性

### 1. 零决策看板与全局检索
- **今日下一项行动卡**：综合到期错题、到期闪卡、进行中与今日任务，自动给出下一步最优先行动并支持备选一键切换。
- **全局 `Ctrl + K` 快捷搜索**：横跨课程、章节、资料目录、讲义、错题、闪卡、苏格拉底导学与学习记录 8 类实体，支持 KaTeX 公式摘要渲染与中文输入法防误触发。
- **实时学科总览与学习记忆**：每日记录掌握点、薄弱卡点与下次衔接建议，AI 在后续生成讲义、排计划、导学和批改时自动衔接历史记忆。

### 2. 多格式课程资料（零额外依赖原生解析）
每门课程支持一次批量上传或拖入多种参考资料，所有非 PDF 格式均支持**在线分片预览与目录跳转**：

| 文件类别 | 支持后缀 | 解析亮点 |
|---|---|---|
| 电子书 / 讲义 | `.pdf` | 自动提取书签目录、文字层检测、内联阅读；扫描版自动转高清页图走识图引擎 |
| 演示文稿 | `.pptx` | 按真实放映顺序读取正文、群组形状、Markdown 表格与独立「演讲者备注」 |
| 文档提纲 | `.docx` | 识别 Word 标题层级（含中文大纲）、表格及 OMML 公式文本，自动逻辑分页 |
| 笔记与纯文本 | `.md` / `.markdown` / `.txt` | 自动识别 UTF-8 与 GB18030 中文编码，保留标题目录与代码块围栏 |
| 编程语言源码 | `.py` `.js` `.ts` `.tsx` `.jsx` `.c` `.h` `.cpp` `.hpp` `.cc` `.java` `.go` `.rs` `.sql` `.sh` `.ps1` `.html` `.css` `.json` `.yaml` `.yml` | 按行号与函数/类符号建立目录，结合讲义工坊和闪卡直接辅助编程语言学习 |

> 内置防 XXE 与 ZIP 炸弹体积上限保护；误选旧版二进制 `.ppt` / `.doc` / `.xls` 时自动提示转换方式。

### 3. 课程规划、AI 章节地图与滚动任务
- **独立「AI 生成章节」**：可单独基于课程资料目录生成章节地图，支持追加或安全「重排未开始章节」（自动保留进行中/待巩固/已掌握进度与关联内容）。
- **防误删倒排计划与考前冲刺**：依据每日学习预算与考期自动倒排；重排时强制拦截空计划并启用快照保护（等待中转期间新增的任务/章节自动保留）；看板统计与积压逾期任务解耦，展开已完成任务时独立归入未完成任务下方。

### 4. 讲义工坊、回到原文与双版专业 PDF 导出
- **单篇聚焦讲义与「回到原文」**：结合 KaTeX 数学公式、代码高亮、结构化知识点导图及沙盒隔离的**交互式教学图**；自动记录所参考的教材与页码区间（生成前可实时预览目录定位），在讲义标题下方与闪卡背面均可一键跳回 PDF 原页或非 PDF 资料预览对应页。
- **看不懂实时发问**：支持划选讲义任意片段触发右侧「问讲义」实时答疑，紧扣讲义上下文补全中间推导。
- **手写作业批改与错题直录**：支持文字、照片或**手写扫描 PDF**（≤ 25 MB / 20 页自动按页转图）在线批改；支持一键将错题收录进错题本或提炼为闪卡。
- **双版 PDF 导出**：检测到本机 XeLaTeX / LuaLaTeX 时一键生成**紧凑阅读版**与**留白做题版** PDF；无 LaTeX 环境时自动使用内置打印样式平滑兜底。

### 5. 3D 记忆闪卡与挖空背诵
- **智能复习队列与历史流水**：3D 翻转卡片，支持键盘快捷键（空格翻面、`1/2/3` 评分、`←/→` 翻页）与移动端滑动；评为「不会」3 张后重插、「模糊」5 张后重插；独立记录跨日复习历史流水，复刷不覆写前一日活动统计。
- **0-Token 资料聚焦分析与回到原文**：直接上传重点资料或分析课程资料，先在本地 0-token 扫描公式、定理、考点标记与章节结构，推荐聚焦模式再调 AI 制卡；由课程资料或讲义生成的闪卡自带「回到原文」页码直达。
- **挖空背诵（Active Recall）**：闪卡背面、错题解析与讲义阅读器均支持关键词点击揭晓挖空，且保证不拆散 LaTeX 公式。

### 6. 艾宾浩斯错题本、苏格拉底导学与试卷复盘
- **艾宾浩斯五步曲线**：`+1 / +3 / +7 / +15 / +30` 天可视化回升曲线，末轮若全程借助提示则自动加练独立复检而不误归档，归档错题随时支持「重开复习」；错题支持 0-token 一键转为闪卡及 AI 举一反三改编；粗心错误独立归入「粗心习惯自查」不污染错题本。
- **三阶段苏格拉底导学**：严格按 `找题眼 → 关键一步 → 完整规范解析` 防剧透引导，支持传图提问并自动归档至所属学科记忆。
- **试卷复盘与 20 万条脱敏备份**：上传试卷生成失分归因与候选错题批量入库；设置页支持最高 **20 万条记录** 的一键脱敏 JSON 备份导出、分块预览与原子合并/覆盖恢复（同时保护演示课中自建内容并支持「转为我的课程」）。

### 7. 混合 AI 引擎（零门槛开箱可用）
1. **集成多配置 API 端点**：统一配置 `Base URL + 密钥 + 主/备模型 + 识图开关`，自动兼容 Google Gemini 原生与 OpenAI 兼容协议（DeepSeek、OpenRouter、本地免密钥 Ollama、自定义中转），支持一键拉取模型列表与 `429` 自动降级备用模型。
2. **本地 Codex CLI（可选）**：通过文件锁与只读空沙盒串行调用本机 `codex exec`。
3. **手工中转（默认零费用）**：无需任何 API 密钥即可使用全套功能，一键复制结构化提示词发给任意 AI 网页，扫描版教材自动在弹窗提供高清页图预览与按页下载（关闭后自动清理），粘贴 JSON 回复即可自动校验落库。

---

## 快速开始

### 方式一：Windows 独立桌面版（推荐，免装环境）
1. 前往本仓库 [Releases](https://github.com/xd-yaoxu/teach-your-self-web/releases) 页面下载最新的 **`TeachYourSelf-win64.zip`**（约 45 MB）。
2. 解压后直接双击 **`TeachYourSelf.exe`** 即可打开原生独立桌面窗口（需 Windows 10/11 系统自带的 Edge WebView2 Runtime）。
3. 数据默认持久化在 `%LOCALAPPDATA%\TeachYourSelf\data`（升级覆盖程序目录不丢数据）；如需 U 盘便携模式，在 `TeachYourSelf.exe` 同级目录新建一个空 `data` 文件夹即可。

### 方式二：从源码运行（Windows / macOS / Linux）

#### 环境要求
- **Python 3.11+**（支持 3.12–3.14）
- **Node.js 20+**
- **可选**：MiKTeX / TeX Live（`xelatex` 或 `lualatex`，仅用于双版印刷级 PDF；未安装不影响其余功能）

#### 安装依赖与构建前端
```powershell
# 1. 创建后端虚拟环境并安装依赖
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 2. 安装前端依赖并编译静态资源
cd frontend
npm install
npm run build
cd ..
```

#### 启动服务
```powershell
# Windows 一键启动（单端口模式）
.\start.ps1
```
或在任意平台直接运行：
```bash
uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```
打开浏览器访问 `http://127.0.0.1:8000` 即可使用（若想在启动时自动载入内置演示课程，可设置环境变量 `TYS_SEED_DEMO=1`，或在网页「引擎与设置 → 演示数据」中手动一键载入）。

#### 自行打包 Windows 桌面版
```powershell
.\backend\.venv\Scripts\python.exe -m pip install -r desktop\requirements-desktop.txt
.\backend\.venv\Scripts\python.exe desktop\build_windows.py
```
构建产物位于 `dist-desktop/TeachYourSelf/` 与 `dist-desktop/TeachYourSelf-win64.zip`。

---

## 运行测试

```powershell
# 后端全量测试（85 项：核心 CRUD、双版 PDF、AI 工作流、多格式资料、闪卡、数据保护与回到原文）
.\backend\.venv\Scripts\python.exe -m pytest backend/tests -v

# 前端 TypeScript 类型检查与生产构建
cd frontend
npm run typecheck
npm run build
```

---

## 项目结构

```text
teach-your-self-web/
├── start.ps1 / start.bat              # Windows 本地源码一键启动脚本
├── .env.example                       # 环境变量模板（不含真实密钥）
├── docs/screenshots/                  # README 功能演示截图
├── desktop/
│   ├── launcher.py                    # Windows 独立桌面入口（内置后端 + Edge WebView2）
│   ├── build_windows.py               # 一键生成图标、PyInstaller 打包、瘦身与压缩脚本
│   └── requirements-desktop.txt       # 桌面打包专用可选依赖
├── backend/
│   ├── requirements.txt
│   ├── scripts/                       # XeLaTeX 双版讲义渲染与编译脚本
│   ├── app/
│   │   ├── main.py                    # FastAPI 入口 + 单端口静态资源托管
│   │   ├── config.py / database.py    # 源码与冻结双模式路径配置 + SQLite WAL
│   │   ├── models/schemas.py          # Pydantic v2 严格数据契约
│   │   ├── providers/                 # 集成多配置 API / Codex CLI / 手工中转
│   │   ├── services/                  # 多格式解析、0-token 闪卡分析、艾宾浩斯、脱敏备份等
│   │   └── routers/                   # 看板/课程/讲义/错题/闪卡/搜索/备份/导学/学习记录路由
│   └── tests/                         # 85 项端到端自动化回归测试
└── frontend/
    ├── public/                        # PWA manifest、Service Worker 与多尺寸图标
    └── src/
        ├── app/                       # 手工中转弹窗、Toast/确认框、主题与共享数据
        ├── components/                # Markdown/KaTeX、挖空背诵、资料预览、闪卡弹窗、遗忘曲线等
        ├── lib/                       # API 客户端、类型契约、路由、格式与打印工具
        └── views/                     # 9 大功能视图（按需代码分割懒加载）
```

---

## 安全与隐私设计
- **本地优先存储**：所有课程、资料、错题与密钥均保存在本地数据库（`data/` 已被 `.gitignore` 忽略），备份导出自动递归脱敏。
- **防 XSS 与沙盒隔离**：Markdown 禁用原始 HTML，KaTeX 强制 `trust: false`；AI 生成的交互式教学图运行在无 `allow-same-origin` 的 `<iframe sandbox="allow-scripts">` 中。
- **多格式文档解析防护**：OpenXML XML 流式读取严禁 DTD/外部实体，并对单条目与累计解压字节设置严格上限，防止 XXE 与 ZIP 炸弹攻击。

---

## 开源协议

本项目基于 **[GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE)** 开源（因后端 PDF 解析与渲染依赖 [PyMuPDF](https://github.com/pymupdf/PyMuPDF) 的 AGPL-3.0 协议，整仓与桌面分发包统一遵循 AGPL-3.0）。

主要第三方开源依赖与许可清单见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
