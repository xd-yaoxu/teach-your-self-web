# Teach Your Self Web

面向**大学专业课与考研备考**的本地优先（Local-First）智能自学、双版讲义排版与艾宾浩斯复盘工作台。

由开源学习导师技能 `teach-your-self` 升级而来，保留完整教学法闭环，并演进为可长期日常使用的响应式 **PWA Web 应用**（FastAPI + SQLite WAL + XeLaTeX 双版 PDF 引擎 + React 19 / Tailwind CSS v4 / KaTeX）。

---

## 核心特性

### 1. 大学与考研专属教学闭环
- **学习看板（Dashboard）**：试卷得分栏风格 KPI、今日到期错题直接 `✓ / △ / ✗` 打卡、高频薄弱点（同类错题 ≥ 3 触发专项突破）、粗心习惯（≥ 2 次提醒自查且不污染错题本）、章节验收建议与周日复盘提示。
- **课程、教科书存放区与滚动计划（Courses & Textbooks）**：支持 `本科专业课 / 考研公共课 / 考研专业课 / 期末突击`，每门课可存放多本电子版教科书 PDF（单本 ≤ 150 MB，自动提取书签目录与检测文字层），支持浏览器内联阅读、对照教材真实目录生成章节地图与滚动计划、以及点选目录章节按原书页码写讲义（文字版自动抽原文，扫描版自动转图识图），并支持**考前临时冲刺模式（Sprint Override）**。
- **讲义工坊（Handout Studio）**：
  - 演算纸（浅色）与暖炭黑书房（深色）双主题阅读体验，完整支持 KaTeX 数学公式、代码块高亮复制、结构化知识点导图、以及沙盒隔离的**交互式教学图**（内置高数中值定理动态割线/切线实验、408 0-1 背包逐格 DP 推演表）。
  - **防剧透机制与一键收录错题**：自动折叠 `## 参考答案与解析`，支持可涂选答题卡、文字/照片/**手写作业扫描 PDF**（≤ 25 MB / 20 页自动高清按页转图）在线交卷批改；同时在讲义顶栏与答题卡每道题旁均提供「记入错题」入口，自动预填完整题干、答题卡草稿与对应参考解析，1 秒手动导入错题本。
  - **双版专业 PDF 导出**：内置 XeLaTeX/LuaLaTeX 排版脚本，一键生成 **紧凑省纸版** 与 **留白做题版**（针对 `【证明】/【推导】` 与 `【算法】/【代码】/【简答】` 自动预留充足大留白，代码块自动独立 verbatim 排版不报错）；无本地 LaTeX 环境时自动平滑回落为浏览器打印专用排版。
- **艾宾浩斯错题本（Error Book）**：标准 `+1 / +3 / +7 / +15 / +30` 天五步遗忘曲线可视化，`仍不会` 自动追加 `+2` 天加练，连续 `3` 次独立做对自动归档；支持 AI 举一反三变式改编、课程错题本 PDF 导出及独立「粗心习惯自查」页签。
- **三阶段苏格拉底导学（Socratic Tutor）**：严格执行 `阶段 1 审题找题眼 -> 阶段 2 关键一步推进 -> 阶段 3 完整规范解析` 防剧透辅导，支持上传题目/草稿图片，并保留「直接查看完整讲解」快捷入口。
- **试卷复盘（Exam Review）**：支持上传多张试卷照片或文字，输出得分亮点、5 维失分归因柱状图（概念漏洞 / 方法不熟 / 审题粗心 / 书写规范 / 时间分配）、优先突破口，并可勾选候选错题一键批量导入错题本。

### 2. 混合 AI 引擎架构（零门槛可用）
在「引擎与设置」页面可随时切换默认文字引擎与识图引擎，且每次生成任务均支持单次覆盖：
1. **集成多配置 API 接口（`api:<id>`）**：统一通过 `名称 + Base URL + API 密钥 + 主/备模型 + 识图开关` 管理多组服务（内置 DeepSeek、Google Gemini、OpenRouter、本地 Ollama 与自定义中转快捷预设）。后端自动识别 Google Gemini 原生地址与标准 OpenAI 兼容协议，支持 `429` 限流自动降级到备用模型，本地 Ollama 自动免密钥直连。
2. **本地 Codex CLI（`codex_cli`，可选）**：唯一保留的本地 CLI 引擎，通过 OS 级串行锁与只读空沙盒调用本机 `codex exec`，强制校验 ChatGPT 登录态并剥离 `OPENAI_API_KEY`。
3. **手工中转（`manual_relay`，默认开箱即用）**：零 API 费用、免密钥全功能可用。点击生成后一键复制结构化提示词发给任意 AI 网页/终端，粘贴 JSON 回复即可自动落库并校验（内置 LaTeX 反斜杠转义提示与 422 内容保留重交）。

---

## 快速开始

### 环境要求
- **Python 3.11+**（推荐 3.12+）
- **Node.js 20+**（用于构建前端静态包）
- **可选：MiKTeX / TeX Live（`xelatex` 或 `lualatex`）**，用于生成双版印刷级 PDF；若未安装，应用会自动启用浏览器打印兜底，所有其余功能不受影响。

### 1. 初始化依赖
```powershell
# 后端虚拟环境
python -m venv backend\.venv
.\backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt

# 前端依赖与生产构建
cd frontend
npm install
npm run build
cd ..
```

### 2. 一键启动（单端口模式）
```powershell
.\start.ps1
```
启动后在浏览器访问 `http://127.0.0.1:8000` 即可使用（首次启动会自动填充「高等数学（上）」与「数据结构与算法 408」两门开箱即用的演示课程）。

可选参数：
- `.\start.ps1 -RebuildFrontend`：先重新编译前端再启动；
- `.\start.ps1 -Port 8080`：自定义监听端口；
- `.\start.ps1 -OpenBrowser`：启动后自动使用系统默认浏览器打开。

### 3. 前后端分离开发模式
```powershell
# 终端 1：启动后端热重载
.\backend\.venv\Scripts\python.exe -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --reload

# 终端 2：启动 Vite 前端（自动代理 /api -> 127.0.0.1:8000）
cd frontend
npm run dev
```
开发地址：`http://127.0.0.1:5173`。

### 4. 配置本地环境变量（可选）
可复制 `.env.example` 为 `.env` 预置初始配置，或直接在网页端「引擎与设置」中配置（持久化于 `data/teach_your_self.db`，界面与响应仅展示遮罩，绝不回传明文密钥）。

---

## 运行测试

```powershell
# 后端全量测试（核心 CRUD、真实双版 PDF 引擎、AI 工作流与单端口托管）
.\backend\.venv\Scripts\python.exe -m pytest backend/tests -v

# 前端类型检查与生产构建
cd frontend
npm run build
```

---

## 项目结构

```text
teach-your-self-web/
├── start.ps1                     # Windows 一键构建与单端口启动脚本
├── .env.example                  # 环境变量配置模板（不含任何真实密钥）
├── backend/
│   ├── requirements.txt
│   ├── scripts/
│   │   ├── render_handout_tex.py # 大学/考研 Markdown -> XeLaTeX 双版渲染器
│   │   └── compile_pdf.py        # 跨平台 XeLaTeX/LuaLaTeX 编译封装
│   ├── app/
│   │   ├── main.py               # FastAPI 入口 + 单端口安全静态托管
│   │   ├── config.py / database.py
│   │   ├── models/schemas.py     # Pydantic v2 严格输入输出校验
│   │   ├── providers/            # 5 种混合 AI Provider 与串行沙盒防护
│   │   ├── services/             # 艾宾浩斯引擎、双版 PDF、演示数据、Prompt 构造
│   │   └── routers/              # 看板/课程/讲义/错题/设置/AI 工作流/导学路由
│   └── tests/                    # M1/M2/M4 自动化回归测试套件
└── frontend/
    ├── public/                   # PWA manifest、Service Worker 外壳、应用图标
    └── src/
        ├── app/                  # 手工中转弹窗、Toast/确认框、主题与共享状态
        ├── components/           # Markdown/KaTeX、沙盒互动图、答题卡、遗忘曲线等
        ├── lib/                  # API 客户端、类型、路由、讲义解析与打印
        └── views/                # 7 大核心功能视图（按需懒加载）
```

## 安全与隐私设计
- **本地优先存储**：所有学习记录、上传图片与配置默认仅保存在本地 `data/` 目录（已被 `.gitignore` 忽略）。
- **防 XSS 与沙盒隔离**：Markdown 渲染禁用 raw HTML 且 KaTeX 强制 `trust: false`；AI 生成的互动 HTML 运行在无 `allow-same-origin` 的 `<iframe sandbox="allow-scripts">` 中，无法访问主站数据与接口。
- **凭证保护**：所有 API 密钥在服务端落库并返回掩码，`422` 校验异常不回显凭证字段，前端 `localStorage` 不保存任何密钥。
- **Service Worker 隔离**：PWA 离线外壳严格绕过 `/api/*`，确保学习数据与配置始终与本地后端实时同步。
