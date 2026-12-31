# Third-Party Licenses

Teach Your Self Web is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** (see [LICENSE](LICENSE)).

This project builds upon the following open-source libraries and tools:

## Backend (`backend/requirements.txt`)

| Component | License | Notes |
|---|---|---|
| [FastAPI](https://github.com/fastapi/fastapi) | MIT | Web framework |
| [Uvicorn](https://github.com/encode/uvicorn) | BSD-3-Clause | ASGI server |
| [Pydantic](https://github.com/pydantic/pydantic) | MIT | Data validation & schemas |
| [HTTPX](https://github.com/encode/httpx) | BSD-3-Clause | HTTP client for AI providers |
| [python-multipart](https://github.com/Kludex/python-multipart) | Apache-2.0 | Multipart form/file uploads |
| [PyMuPDF](https://github.com/pymupdf/PyMuPDF) (MuPDF) | GNU AGPL-3.0 (or Artifex Commercial License) | PDF parsing, TOC extraction, and page rendering |
| [pytest](https://github.com/pytest-dev/pytest) | MIT | Test suite (development only) |

## Frontend (`frontend/package.json`)

| Component | License | Notes |
|---|---|---|
| [React / React DOM](https://github.com/facebook/react) | MIT | UI library |
| [KaTeX](https://github.com/KaTeX/KaTeX) | MIT | Math typesetting |
| [react-markdown](https://github.com/remarkjs/react-markdown) | MIT | Safe Markdown rendering |
| [remark-gfm](https://github.com/remarkjs/remark-gfm) / [remark-math](https://github.com/remarkjs/remark-math) | MIT | Markdown & math syntax plugins |
| [rehype-katex](https://github.com/remarkjs/remark-math) / [rehype-highlight](https://github.com/rehypejs/rehype-highlight) | MIT | KaTeX & code highlight plugins |
| [highlight.js](https://github.com/highlightjs/highlight.js) | BSD-3-Clause | Syntax highlighting |
| [lucide-react](https://github.com/lucide-icons/lucide) | ISC | UI icons |
| [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss) | MIT | Styling framework (build-time) |
| [Vite](https://github.com/vitejs/vite) | MIT | Frontend bundler (build-time) |
| [TypeScript](https://github.com/microsoft/TypeScript) | Apache-2.0 | Type checking (build-time) |

## Windows Desktop Packaging (`desktop/requirements-desktop.txt`)

| Component | License | Notes |
|---|---|---|
| [pywebview](https://github.com/r0x0r/pywebview) | BSD-3-Clause | Native Edge WebView2 window host |
| [pythonnet](https://github.com/pythonnet/pythonnet) | MIT | .NET / WinForms bridge used by pywebview on Windows |
| [PyInstaller](https://github.com/pyinstaller/pyinstaller) | GPL-2.0-or-later with Bootloader Exception | Standalone executable bundler |

> All transitive dependencies remain subject to their respective upstream licenses.
