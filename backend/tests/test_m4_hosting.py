from fastapi.testclient import TestClient

from backend.app import main as app_main


def test_single_port_frontend_hosting_and_api_isolation(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path / "data"))
    dist = tmp_path / "dist"
    assets = dist / "assets"
    assets.mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><html><body>TYS_SPA</body></html>", encoding="utf-8")
    (dist / "sw.js").write_text("self.addEventListener('fetch', () => {});", encoding="utf-8")
    (dist / "manifest.webmanifest").write_text('{"name":"TYS"}', encoding="utf-8")
    (assets / "app-abc123.js").write_text("console.log('ok');", encoding="utf-8")
    monkeypatch.setattr(app_main, "get_frontend_dist_dir", lambda: dist.resolve())

    with TestClient(app_main.app) as client:
        root = client.get("/")
        assert root.status_code == 200 and "TYS_SPA" in root.text
        assert root.headers.get("cache-control") == "no-cache"

        asset = client.get("/assets/app-abc123.js")
        assert asset.status_code == 200 and "console.log" in asset.text
        assert "immutable" in (asset.headers.get("cache-control") or "")

        sw = client.get("/sw.js")
        assert sw.status_code == 200 and sw.headers.get("cache-control") == "no-cache"

        manifest = client.get("/manifest.webmanifest")
        assert manifest.status_code == 200 and '"TYS"' in manifest.text

        # Non-API virtual route falls back to SPA index.html
        spa = client.get("/courses/demo-calculus")
        assert spa.status_code == 200 and "TYS_SPA" in spa.text

        # Missing assets and unknown API paths must stay strict 404 (never return HTML)
        assert client.get("/assets/missing.js").status_code == 404
        missing_api = client.get("/api/does-not-exist")
        assert missing_api.status_code == 404 and "detail" in missing_api.json()

        # Traversal outside dist must be rejected
        assert client.get("/%2e%2e/data/teach_your_self.db").status_code == 404


def test_missing_frontend_build_returns_503(tmp_path, monkeypatch):
    monkeypatch.setenv("TYS_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setattr(app_main, "get_frontend_dist_dir", lambda: (tmp_path / "absent").resolve())
    with TestClient(app_main.app) as client:
        resp = client.get("/")
        assert resp.status_code == 503 and resp.json()["code"] == "FRONTEND_NOT_BUILT"
        assert client.get("/api/health").status_code == 200
