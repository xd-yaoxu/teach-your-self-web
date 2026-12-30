import asyncio
import base64
import json
import shutil
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app.database import get_connection
from backend.app.main import app
from backend.app.providers.base import extract_json_block, serial_cli
from backend.app.services import settings_service
from backend.app.services.seed_demo import CS, MATH

SETTINGS = "/api/settings"
ENDPOINTS = SETTINGS + "/endpoints"
FETCH_MODELS = SETTINGS + "/fetch-models"
PING = SETTINGS + "/test-provider"
START = "/api/tutor/socratic/start"
SESSIONS = "/api/tutor/sessions"
EXAM = "/api/tutor/exam-review"
UPLOAD = "/api/tutor/uploads"
PLAN = f"/api/ai/courses/{MATH}/generate-plan"
LESSON = f"/api/ai/courses/{MATH}/generate-handout"
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
REPLY = {"reply_md": "先找区间端点。", "interactive_html": None, "suggest_error_book": False}


@pytest.fixture(autouse=True)
def offline(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("TYS_SEED_DEMO", "1")
    monkeypatch.setattr(settings_service, "REPO_ROOT", tmp_path)
    for name in settings_service._ENV_KEYS:
        monkeypatch.delenv(name, raising=False)

    async def unexpected(*args, **kwargs):
        pytest.fail("unexpected external request or CLI invocation")

    monkeypatch.setattr(asyncio, "create_subprocess_exec", unexpected)
    monkeypatch.setattr(httpx.AsyncClient, "send", unexpected)


@pytest.fixture
def client():
    with TestClient(app) as session:
        yield session


def post(client, url, **body):
    response = client.post(url, json=body)
    assert response.status_code == 200, response.text
    return response.json()


def relay(client, url, output, **body):
    first = post(client, url, provider="manual_relay", **body)
    assert first["manual_relay"] and first["provider"] == "manual_relay"
    assert "JSON" in first["prompt_bundle"]
    fence = chr(96) * 3
    copied = f"模型回复：\n{fence}json\n{json.dumps(output, ensure_ascii=False)}\n{fence}"
    saved = post(client, url, relay_response=copied, **body)
    assert not saved["manual_relay"] and saved["provider"] == "manual_relay"
    assert saved["warnings"] == []
    return saved


def _by_id(data: dict, ep_id: str) -> dict:
    return next(ep for ep in data["api_endpoints"] if ep["id"] == ep_id)


def test_settings_seed_endpoints_mask_crud_and_migration(tmp_path, monkeypatch):
    key = "sk-never-return-this-1234"
    (tmp_path / ".env").write_text(
        "GEMINI_API_KEY=abc\nOPENAI_COMPAT_API_KEY=file\nCODEX_MODEL=local\nENABLE_CODEX_CLI=\n"
    )
    monkeypatch.setenv("OPENAI_COMPAT_API_KEY", key)
    with TestClient(app) as client:
        data = client.get(SETTINGS).json()
        assert data["default_text_provider"] == "manual_relay"
        assert data["default_vision_provider"] == "api:gemini"
        assert data["codex_cli"]["model"] == "local"
        assert "claude_cli" not in data
        assert "claude_installed" not in data["availability"]
        gem = _by_id(data, "gemini")
        ds = _by_id(data, "deepseek")
        assert gem["api_key"] == "****" and gem["has_api_key"]
        assert ds["api_key"] == "sk-****1234" and ds["has_api_key"]
        assert key not in str(data)

        # Invalid payload must never echo raw keys back
        invalid = client.post(ENDPOINTS, json={"name": "bad", "base_url": "ftp://bad", "api_key": key, "model": "m"})
        assert invalid.status_code == 422 and key not in invalid.text

        # Patching without changing key or passing mask preserves stored secret
        for patch in ({"model": "changed"}, {"api_key": ""}, {"api_key": "sk-****0000"},
                      {"api_key": "****"}, {"api_key": key}):
            res = client.patch(f"{ENDPOINTS}/deepseek", json=patch)
            assert res.status_code == 200 and key not in res.text and "availability" in res.json()
            with closing(get_connection()) as db:
                stored = _by_id(settings_service.get_settings(db), "deepseek")
                assert stored["api_key"] == key and stored["model"] == "changed"

        # Add a custom endpoint, set it as default, then delete and verify fallback to manual_relay
        created = client.post(ENDPOINTS, json={
            "name": "我的中转站",
            "base_url": "https://relay.example.test/v1/",
            "api_key": "sk-custom-secret-9999",
            "model": "gpt-4o",
            "fallback_model": "gpt-4o-mini",
            "supports_vision": True,
        }).json()
        cid = created["created_id"]
        assert "sk-custom-secret-9999" not in str(created)
        assert _by_id(created, cid)["base_url"] == "https://relay.example.test/v1"
        assert _by_id(created, cid)["api_key"] == "sk-****9999"

        switched = client.patch(SETTINGS, json={
            "default_text_provider": f"api:{cid}",
            "default_vision_provider": f"api:{cid}",
        }).json()
        assert switched["default_text_provider"] == f"api:{cid}"
        assert switched["default_vision_provider"] == f"api:{cid}"

        deleted = client.delete(f"{ENDPOINTS}/{cid}").json()
        assert deleted["default_text_provider"] == "manual_relay"
        assert deleted["default_vision_provider"] == "manual_relay"
        assert all(ep["id"] != cid for ep in deleted["api_endpoints"])

        # Clear key and check API_KEY_MISSING error
        cleared = client.patch(f"{ENDPOINTS}/deepseek", json={"clear_api_key": True}).json()
        assert not _by_id(cleared, "deepseek")["has_api_key"]
        assert post(client, PING, provider="manual_relay")["ok"]
        missing = client.post(PING, json={"provider": "api:deepseek"})
        assert missing.status_code == 400 and missing.json()["code"] == "API_KEY_MISSING"

        # Claude CLI is completely removed and rejected
        assert client.post(PING, json={"provider": "claude_cli"}).status_code == 422


def test_legacy_settings_auto_migration(client):
    legacy = {
        "default_text_provider": "claude_cli",
        "default_vision_provider": "gemini_api",
        "openai_compat": {"base_url": "https://legacy.test/v1", "api_key": "sk-legacy-5678", "model": "m-old"},
        "gemini_api": {"api_key": "gem-secret-9876", "primary_model": "g1", "fallback_model": "g2"},
        "codex_cli": {"enabled": True, "model": "c1", "reasoning_effort": "high"},
        "claude_cli": {"enabled": True, "acknowledged_risk": True},
    }
    with closing(get_connection()) as db, db:
        db.execute("UPDATE app_settings SET value_json=? WHERE key='ai_providers'", (json.dumps(legacy),))
    migrated = client.get(SETTINGS).json()
    assert migrated["default_text_provider"] == "manual_relay"
    assert migrated["default_vision_provider"] == "api:gemini"
    assert "claude_cli" not in migrated
    assert _by_id(migrated, "gemini")["model"] == "g1"
    assert _by_id(migrated, "gemini")["fallback_model"] == "g2"
    assert _by_id(migrated, "gemini")["has_api_key"]
    assert _by_id(migrated, "deepseek")["base_url"] == "https://legacy.test/v1"
    assert _by_id(migrated, "deepseek")["api_key"] == "sk-****5678"
    assert migrated["codex_cli"]["enabled"] is True


def test_json_extraction():
    assert extract_json_block('before [bad] {"foo":["}", {"bar":2}]} after') == {"foo": ["}", {"bar": 2}]}
    assert extract_json_block('文字 [1, 2] 尾注') == [1, 2]
    assert extract_json_block("无结果") is None
    lesson = {"markdown_content": chr(96) * 3 + "json\n[1]\n" + chr(96) * 3}
    assert extract_json_block(json.dumps(lesson)) == lesson


def test_cli_locks_serialize_and_release():
    async def check():
        entered = []
        lock = asyncio.Lock()

        async def second(gate):
            async with serial_cli(gate, "codex"):
                entered.append(gate)

        for gate in (lock, asyncio.Lock()):
            async with serial_cli(lock, "codex"):
                task = asyncio.create_task(second(gate))
                await asyncio.sleep(0)
                assert not entered and not task.done()
            await asyncio.wait_for(task, timeout=2)
            assert entered.pop() is gate

    asyncio.run(check())


def upload_png(client):
    response = client.post(UPLOAD, files={"file": ("题目.PNG", PNG, "image/png")})
    assert response.status_code == 200
    return response.json()


def test_gemini_vision_fallback(client, monkeypatch):
    calls = []

    async def send(self, request, **kwargs):
        calls.append(request)
        if len(calls) == 1:
            return httpx.Response(429)
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps(REPLY)}]}}]})

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    client.patch(f"{ENDPOINTS}/gemini", json={"api_key": "private", "model": "m1", "fallback_model": "m2"})
    client.patch(SETTINGS, json={"default_vision_provider": "api:gemini"})
    result = post(client, START, image_filenames=[upload_png(client)["filename"]])
    assert result["provider"] == "api:gemini" and result["reply"] == REPLY
    assert "429" in result["warnings"][0] and "m2" in result["warnings"][0]
    assert [r.url.path.split("/")[-1] for r in calls] == ["m1:generateContent", "m2:generateContent"]
    for request in calls:
        assert request.headers["x-goog-api-key"] == "private" and "private" not in str(request.url)
        data = json.loads(request.content)
        assert data["systemInstruction"]["parts"][0]["text"]
        assert data["contents"][0]["parts"][1]["inlineData"] == {
            "mimeType": "image/png", "data": base64.b64encode(PNG).decode()}


@pytest.mark.parametrize("status,fallback,attempts", [(429, "m1", 1), (429, "", 1), (429, "m2", 2), (403, "m2", 1)])
def test_gemini_retry_boundary(client, monkeypatch, status, fallback, attempts):
    calls = []

    async def send(self, request, **kwargs):
        calls.append(request)
        return httpx.Response(status, text="private")

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    client.patch(f"{ENDPOINTS}/gemini", json={"api_key": "private", "model": "m1", "fallback_model": fallback})
    error = client.post(PING, json={"provider": "api:gemini"})
    assert len(calls) == attempts and error.status_code == status and "private" not in error.text


def test_openai_vision_fallback_and_local_ollama_keyless(client, monkeypatch):
    requests = []

    async def send(self, request, **kwargs):
        requests.append(request)
        body = json.loads(request.content)
        if body["model"] == "m-rate-limited":
            return httpx.Response(429)
        if body["model"] == "m-unauth":
            return httpx.Response(401, text="sk-private")
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(REPLY)}}]})

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    client.patch(f"{ENDPOINTS}/deepseek", json={
        "api_key": "sk-private",
        "base_url": "https://example.test/v1/",
        "model": "m-rate-limited",
        "fallback_model": "m-backup",
        "supports_vision": True,
    })
    reply = post(client, START, provider="api:deepseek", image_filenames=[upload_png(client)["filename"]])
    assert reply["reply"] == REPLY and "429" in reply["warnings"][0] and "m-backup" in reply["warnings"][0]
    assert str(requests[0].url) == "https://example.test/v1/chat/completions"
    assert requests[0].headers["authorization"] == "Bearer sk-private"
    parts = json.loads(requests[0].content)["messages"][1]["content"]
    assert parts[1]["image_url"]["url"] == "data:image/png;base64," + base64.b64encode(PNG).decode()

    client.patch(f"{ENDPOINTS}/deepseek", json={"model": "m-unauth", "fallback_model": ""})
    error = client.post(PING, json={"provider": "api:deepseek"})
    assert error.status_code == 401 and "sk-private" not in error.text

    # Local Ollama endpoint works without an API key
    ollama = client.post(ENDPOINTS, json={
        "name": "Ollama",
        "base_url": "http://127.0.0.1:11434/v1",
        "model": "qwen3:8b",
        "supports_vision": False,
    }).json()["created_id"]
    assert post(client, PING, provider=f"api:{ollama}")["ok"]
    # Vision blocked when supports_vision=False
    blocked = client.post(START, json={"provider": f"api:{ollama}", "image_filenames": [upload_png(client)["filename"]]})
    assert blocked.status_code == 400 and blocked.json()["code"] == "VISION_UNSUPPORTED"


def test_fetch_models_openai_gemini_and_stored_key(client, monkeypatch):
    seen = []

    async def send(self, request, **kwargs):
        seen.append(request)
        if "generativelanguage.googleapis.com" in str(request.url):
            assert request.headers["x-goog-api-key"] == "gem-stored-secret"
            return httpx.Response(200, json={"models": [
                {"name": "models/gemini-4-hydrogen", "supportedGenerationMethods": ["generateContent"]},
                {"name": "models/embedding-001", "supportedGenerationMethods": ["embedContent"]},
                {"name": "models/gemini-helium", "supportedGenerationMethods": ["generateContent"]},
            ]})
        if "bad-auth.test" in str(request.url):
            return httpx.Response(401, text="sk-never-leak")
        assert request.headers["authorization"] in ("Bearer sk-live-key", "Bearer local")
        return httpx.Response(200, json={"data": [{"id": "deepseek-reasoner"}, {"id": "deepseek-chat"}]})

    monkeypatch.setattr(httpx.AsyncClient, "send", send)

    # 1) OpenAI-compatible with inline key
    oai = post(client, FETCH_MODELS, base_url="https://api.deepseek.com/v1/", api_key="sk-live-key")
    assert oai == {"models": ["deepseek-chat", "deepseek-reasoner"], "count": 2}
    assert str(seen[-1].url) == "https://api.deepseek.com/v1/models"

    # 2) Local Ollama without key
    local = post(client, FETCH_MODELS, base_url="http://127.0.0.1:11434/v1")
    assert local["count"] == 2

    # 3) Gemini native reusing stored DB key when api_key is omitted
    client.patch(f"{ENDPOINTS}/gemini", json={"api_key": "gem-stored-secret"})
    gem = post(client, FETCH_MODELS, endpoint_id="gemini",
               base_url="https://generativelanguage.googleapis.com/v1beta")
    assert gem == {"models": ["gemini-4-hydrogen", "gemini-helium"], "count": 2}

    # 4) Missing key on remote endpoint returns 400; 401 never echoes raw secret
    assert client.post(FETCH_MODELS, json={"base_url": "https://api.deepseek.com/v1"}).status_code == 400
    err = client.post(FETCH_MODELS, json={"base_url": "https://bad-auth.test/v1", "api_key": "sk-never-leak"})
    assert err.status_code == 401 and "sk-never-leak" not in err.text


@pytest.fixture
def cli(monkeypatch, tmp_path):
    calls = []
    state = dict(login=b"Logged in using ChatGPT", calls=calls)

    async def spawn(*args, cwd, env, **kwargs):
        assert Path(cwd) == tmp_path / "cli_sandbox" and not list(Path(cwd).iterdir())
        assert "OPENAI_API_KEY" not in env
        calls.append(args)

        class Process:
            returncode = 0

            async def communicate(self, stdin):
                if args == ("codex", "login", "status"):
                    return b"", state["login"]
                assert not stdin.startswith(b"\xef\xbb\xbf") and "题目" in stdin.decode("utf-8")
                Path(args[args.index("-o") + 1]).write_text(json.dumps(REPLY), encoding="utf-8")
                return b"", b""

        return Process()

    monkeypatch.setenv("OPENAI_API_KEY", "secret")
    monkeypatch.setattr(shutil, "which", lambda name: name)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", spawn)
    return state


def test_codex_login_and_exec(client, cli, tmp_path):
    body = dict(provider="codex_cli", question_md="题目")
    assert client.post(START, json=body).status_code == 403
    client.patch(SETTINGS, json={"codex_cli": {"enabled": True, "model": "test"}})
    cli["login"] = b"Logged in using API key"
    assert client.post(START, json=body).status_code == 403
    assert cli["calls"] == [("codex", "login", "status")]
    cli["login"] = b"Logged in using ChatGPT"
    assert post(client, PING, provider="codex_cli")["ok"]
    assert post(client, START, **body)["reply"] == REPLY
    args = cli["calls"][-1]
    assert args[:9] == ("codex", "exec", "-C", str(tmp_path / "cli_sandbox"), "-s", "read-only",
                        "-c", 'model_reasoning_effort="medium"', "-o")
    assert args[-3:] == ("-m", "test", "-") and not Path(args[9]).exists()
    assert (tmp_path / "cli_codex.lock").is_file()


def test_codex_models_cache_read(client, tmp_path, monkeypatch):
    codex_dir = tmp_path / "codex_home"
    codex_dir.mkdir()
    monkeypatch.setenv("CODEX_HOME", str(codex_dir))

    # Missing cache returns graceful empty payload
    empty = client.get(SETTINGS + "/codex-models").json()
    assert empty["models"] == [] and empty["message"]

    (codex_dir / "config.toml").write_text('model = "gpt-6.3-astra"\n', encoding="utf-8")
    (codex_dir / "models_cache.json").write_text(json.dumps({
        "fetched_at": "2026-12-29T00:00:00Z",
        "identity": {"email": "never-leak@example.test"},
        "models": [
            {
                "slug": "gpt-6.3-astra",
                "display_name": "GPT-6.3-Astra",
                "description": "Flagship",
                "visibility": "list",
                "default_reasoning_level": "low",
                "supported_reasoning_levels": [{"effort": "low"}, {"effort": "high"}, {"effort": "ultra"}],
            },
            {
                "slug": "gpt-reserve",
                "visibility": "hide",
                "supported_reasoning_levels": [{"effort": "medium"}],
            },
        ],
    }), encoding="utf-8")

    resp = client.get(SETTINGS + "/codex-models")
    assert resp.status_code == 200 and "never-leak" not in resp.text
    data = resp.json()
    assert data["default_model"] == "gpt-6.3-astra"
    assert len(data["models"]) == 1
    assert data["models"][0]["id"] == "gpt-6.3-astra"
    assert data["models"][0]["efforts"] == ["low", "high", "ultra"]


def test_relay_workflows_and_persistence(client):
    course_url = f"/api/courses/{MATH}"
    before = client.get(course_url).json()
    assert post(client, PLAN)["manual_relay"]
    assert client.get(course_url).json() == before
    plan = {"summary": "每周复盘", "chapters": [{"order_index": 6, "title": "多元函数"}],
            "daily_tasks": [{"day_label": "D006", "scheduled_date": date.today().isoformat(),
                             "topic": "偏导", "chapter_order_index": 6}]}
    saved = relay(client, PLAN, plan, replace_pending=True)
    chapter = saved["chapters"][0]
    assert saved["daily_tasks"][0]["chapter_id"] == chapter["id"]
    after = client.get(course_url).json()
    assert chapter in after["chapters"] and saved["daily_tasks"][0] in after["tasks"]
    assert {t["id"] for t in after["tasks"]} == (
        {t["id"] for t in before["tasks"] if t["status"] != "pending"} | {saved["daily_tasks"][0]["id"]})

    error = client.get("/api/errors", params={"course_id": MATH, "due_only": True}).json()[0]
    spec = dict(chapter_id=chapter["id"], topic="偏导", day_label="D006")

    def due_material(**options):
        bundle = post(client, LESSON, **spec, **options)["prompt_bundle"]
        return extract_json_block(bundle.split("学习材料：", 1)[1])["due_errors"]

    assert [e["question_md"] for e in due_material()] == [error["question_md"]]
    assert due_material(include_due_errors=False) == []
    handout = {"title": "偏导", "markdown_content": "## 综合练习\n求偏导",
               "mindmap": {"title": "偏导", "subtitle": "定义", "nodes": [{"title": "x"}, {"title": "y"}]},
               "interactive_htmls": ["<svg></svg>"]}
    lesson = relay(client, LESSON, handout, **spec)["handout"]
    url = "/api/handouts/" + lesson["id"]
    assert client.get(url).json()["mindmap"] == handout["mindmap"]
    grade = dict(praise_highlights=["方向正确"], overall_feedback="核对条件", score_summary="2/3",
                 item_reviews=[dict(question_id="1", verdict="wrong", feedback="检查符号", is_careless=True,
                                    suggested_error_item={"question_md": "不应入本"})])
    graded = relay(client, "/api/ai/handouts/" + lesson["id"] + "/grade", grade, answers={"1": "0"}, notes="不确定")
    stored = client.get(url).json()
    assert stored["status"] == "graded" and stored["grading"] == graded["grading"]
    assert stored["grading"]["item_reviews"][0]["suggested_error_item"] is None
    assert len(stored["submissions"]) == 1 and stored["submissions"][0]["answers"] == {"1": "0"}
    questions = [{"tag": "计算", "variant_type": "扩展变式", "question_md": "求导", "answer_md": "0",
                  "explanation": "常数"}]
    adapted = relay(client, "/api/ai/errors/" + error["id"] + "/adapt", {"adapted_questions": questions}, count=1)
    latest = client.get("/api/errors/" + error["id"]).json()
    assert latest == adapted["error_item"]
    assert latest["adapted_questions"] == error["adapted_questions"] + questions


def test_invalid_plan_rolls_back_and_links_checked(client):
    url = f"/api/courses/{MATH}"
    before = client.get(url).json()
    bad_plan = {"chapters": [{"title": "不应保存"}], "daily_tasks": [
        {"day_label": "D1", "scheduled_date": date.today().isoformat(), "topic": "复习", "chapter_order_index": 99}]}
    for reply in ("invalid", json.dumps(bad_plan)):
        response = client.post(PLAN, json={"relay_response": reply, "replace_pending": True})
        assert response.status_code == 422
        assert client.get(url).json() == before
    chapter = client.get(f"/api/courses/{CS}").json()["chapters"][0]
    assert client.post(LESSON, json={"topic": "偏导", "chapter_id": chapter["id"]}).status_code == 422


def test_handout_bad_map_and_vision_grading(client, monkeypatch):
    lesson = {"title": "图论", "markdown_content": "画出一棵树", "mindmap": {"nodes": []}}
    data = post(client, LESSON, topic="图论", relay_response=json.dumps(lesson))
    assert data["warnings"] and data["handout"]["mindmap"] is None
    assert data["handout"]["markdown_content"] == lesson["markdown_content"]
    url = "/api/ai/handouts/" + data["handout"]["id"] + "/grade"
    client.patch(f"{ENDPOINTS}/gemini", json={"api_key": "mock"})
    client.patch(SETTINGS, json={"default_vision_provider": "api:gemini"})

    async def send(self, request, **kwargs):
        image = json.loads(request.content)["contents"][0]["parts"][1]["inlineData"]
        assert base64.b64decode(image["data"]) == PNG
        part = {"text": json.dumps({"item_reviews": []})}
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [part]}}]})

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    filename = upload_png(client)["filename"]
    graded = post(client, url, image_filenames=[filename])
    assert graded["provider"] == "api:gemini"
    assert graded["handout"]["submissions"][0]["image_filenames"] == [filename]


def test_socratic_state_machine_and_sessions(client):
    body = {"course_id": MATH, "question_md": "证明中值定理", "student_draft": "试用罗尔定理"}
    first = post(client, START, **body)
    assert "严禁给出最终答案" in first["prompt_bundle"] and client.get(SESSIONS).json() == []
    session = relay(client, START, REPLY, **body)["session"]
    assert session["stage"] == 1 and len(session["messages"]) == 2
    sid = session["id"]
    url = f"/api/tutor/socratic/{sid}/reply"
    for stage in (2, 3, 3):
        prompt = post(client, url, message="构造辅助函数")["prompt_bundle"]
        assert f"阶段 {stage}" in prompt and "试用罗尔定理" in prompt
        assert client.get(SESSIONS + "/" + sid).json() == session
        updated = relay(client, url, REPLY, message="构造辅助函数")["session"]
        assert updated["stage"] == stage and len(updated["messages"]) == len(session["messages"]) + 2
        session = updated
    assert client.get(SESSIONS, params={"kind": "socratic", "course_id": MATH}).json() == [session]
    assert client.get(SESSIONS, params={"kind": "exam_review"}).json() == []
    assert client.delete(SESSIONS + "/" + sid).json()["deleted"]
    assert client.get(SESSIONS + "/" + sid).status_code == 404
    assert relay(client, START, REPLY, direct_full=True, **body)["session"]["stage"] == 3
    other = relay(client, START, REPLY, **body)["session"]
    url = f"/api/tutor/socratic/{other['id']}/reply"
    assert relay(client, url, REPLY, request_full_solution=True)["session"]["stage"] == 3


def test_exam_review_relay_and_import(client):
    candidate = dict(chapter_name="树", error_type="遍历", question_md="写出遍历序列", wrong_step="先输出根",
                     root_cause="混淆中序与先序", correct_approach="左根右")
    analysis = dict(highlights=["基础扎实"], loss_breakdown={"concept_gap": 5}, top_breakthroughs=["画树"],
                    question_reviews=[], candidate_errors=[candidate, {"is_careless": True},
                                                             dict(candidate, question_md="还原二叉树")])
    body = dict(course_id=CS, exam_text="试卷", title="期末卷", score_info="95/100")
    assert post(client, EXAM, **body)["manual_relay"]
    assert client.get(SESSIONS).json() == []
    result = relay(client, EXAM, analysis, **body)
    sid = result["session"]["id"]
    session = client.get(SESSIONS + "/" + sid).json()
    assert session["kind"] == "exam_review" and session["exam_analysis"] == result["analysis"] == analysis
    url = EXAM + "/" + sid + "/import-errors"
    assert client.post(url, json={"course_id": CS, "selected_indices": [0, 5]}).status_code == 422
    assert client.post(url, json={"course_id": CS, "items": [candidate, {}]}).status_code == 422
    saved = post(client, url, course_id=CS, selected_indices=[0, 1, 2])["created"]
    saved += post(client, url, course_id=CS, items=[candidate, {"error_type": "粗心"}])["created"]
    assert [e["code"] for e in saved] == ["E001", "E002", "E003"]
    assert client.get("/api/errors", params={"course_id": CS}).json() == saved
    for item in saved:
        assert [n["due_date"] for n in item["ebbinghaus_schedule"]] == [
            (date.today() + timedelta(days=offset)).isoformat() for offset in (1, 3, 7, 15, 30)]
        assert item["next_review_date"] == item["ebbinghaus_schedule"][0]["due_date"]


def test_upload_security(client):
    data = upload_png(client)
    assert data["mime_type"] == "image/png" and data["size"] == len(PNG)
    assert client.get(data["url"]).content == PNG
    for filename in ("test.exe", "test.html", "fake.png"):
        assert client.post(UPLOAD, files={"file": (filename, b"<html>", "image/png")}).status_code == 400
    huge = PNG + bytes(10 * 1024 * 1024)
    assert client.post(UPLOAD, files={"file": ("large.png", huge, "image/png")}).status_code == 413
    for name in ("../secret.png", "..%2Fsecret.png", "%2e%2e%5csecret.png", "a..b.png"):
        assert client.get(UPLOAD + "/" + name).status_code in (400, 404)
    assert client.post(START, json={"image_filenames": ["../file.png"]}).status_code == 400


def test_upload_scanned_pdf_and_grade(client, monkeypatch):
    import pymupdf

    # 1) Valid 2-page PDF converts cleanly into 2 JPEG pages and grades via vision endpoint
    doc = pymupdf.open()
    for i in range(1, 3):
        page = doc.new_page(width=400, height=560)
        page.insert_text((40, 80), f"Handwritten Homework Page {i}")
    pdf_bytes = doc.tobytes()
    doc.close()

    res = client.post(UPLOAD, files={"file": ("手写作业.pdf", pdf_bytes, "application/pdf")})
    assert res.status_code == 200, res.text
    payload = res.json()
    assert payload["source_type"] == "pdf" and payload["page_count"] == 2 and len(payload["pages"]) == 2
    for idx, page_info in enumerate(payload["pages"], 1):
        assert page_info["page"] == idx and page_info["mime_type"] == "image/jpeg"
        img_resp = client.get(page_info["url"])
        assert img_resp.status_code == 200 and img_resp.content.startswith(b"\xff\xd8\xff")

    # Feed all rendered PDF pages straight into handout grading
    client.patch(f"{ENDPOINTS}/gemini", json={"api_key": "mock"})
    client.patch(SETTINGS, json={"default_vision_provider": "api:gemini"})
    seen_images = []

    async def send(self, request, **kwargs):
        parts = json.loads(request.content)["contents"][0]["parts"]
        seen_images.extend(p["inlineData"]["mimeType"] for p in parts if "inlineData" in p)
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [
            {"text": json.dumps({"praise_highlights": ["书写工整"], "item_reviews": []})}
        ]}}]})

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    handout_id = client.get("/api/handouts", params={"course_id": MATH}).json()[0]["id"]
    graded = post(client, f"/api/ai/handouts/{handout_id}/grade",
                  image_filenames=[p["filename"] for p in payload["pages"]])
    assert seen_images == ["image/jpeg", "image/jpeg"]
    assert graded["handout"]["submissions"][-1]["image_filenames"] == [p["filename"] for p in payload["pages"]]

    # 2) Fake PDF header rejected with 400
    assert client.post(UPLOAD, files={"file": ("fake.pdf", b"not-a-pdf", "application/pdf")}).status_code == 400

    # 3) PDF exceeding 20 pages rejected with 413
    big_doc = pymupdf.open()
    for _ in range(21):
        big_doc.new_page()
    big_bytes = big_doc.tobytes()
    big_doc.close()
    assert client.post(UPLOAD, files={"file": ("too-long.pdf", big_bytes, "application/pdf")}).status_code == 413
