from __future__ import annotations

import hashlib
import json
import time
from io import BytesIO
from types import SimpleNamespace

from fastapi.testclient import TestClient
from PIL import Image, PngImagePlugin

from prompt_hub import artist_pipeline as ap
from prompt_hub.api import create_app
from prompt_hub.artist_screening import classify, inspect_image, screen
from prompt_hub.dataset_curation import (
    DEFAULT_CONFLICT_RULES,
    DatasetCurationStore,
    _matched_conflict,
)
from prompt_hub.dataset_workspace import DatasetWorkspaceStore
from prompt_hub.model_connections import ModelConnection, ModelConnectionStore


def task(client, action, **args):
    response = client.post("/api/artist-pipeline", json={"action": action, **args})
    assert response.is_success, response.text
    key = response.json()["job_id"]
    for _ in range(200):
        job = client.get("/api/jobs/" + key).json()
        if job["status"] == "completed":
            return key, job["result"]
        assert job["status"] in {"running", "queued"}, job
        time.sleep(0.05)
    msg = "timeout"
    raise AssertionError(msg)


def test_pipeline(settings, monkeypatch, tmp_path):
    png = BytesIO()
    meta = PngImagePlugin.PngInfo()
    meta.add_text("parameters", "test prompt")
    Image.new("RGBA", (80, 90), (40, 50, 60, 80)).save(png, format="PNG", pnginfo=meta)
    data = png.getvalue()
    digest = hashlib.sha256(data).hexdigest()
    folder = tmp_path / "v2_balanced6"
    folder.mkdir()

    (folder / "sample.npz").write_bytes(b"test")
    files = {"sample.npz": hashlib.sha256(b"test").hexdigest()}
    (folder / "manifest.json").write_text(
        json.dumps({"models": ap.SIX, "version": 2, "files": files})
    )
    monkeypatch.setenv("HUB_BOORU_BUNDLES", str(tmp_path))

    def fake(_name, action, *args):
        if action == "probe":
            assert "--training-ready" in args
            return [
                {
                    "items": [
                        {
                            "source": "danbooru",
                            "id": str(i),
                            "source_url": "https://example.org/post",
                            "image_url": "https://example.org/image",
                            "width": 80 if i != 2 else 35,
                        }
                        for i in range(4)
                    ]
                }
            ]
        if action == "models":
            return [{"models": [{"model_id": m, "cached": True} for m in ap.SIX]}]
        assert action == "tag"
        assert "--compact" in args
        assert "balanced_f1" in args
        return [
            {
                "image": args[-1],
                "tags": {"general": {"solo": 0.93}, "character": {"test": 0.81}},
                "rating": {"general": 0.98},
                "caption": "solo",
                "decision_profile": "balanced_f1",
            }
        ]

    monkeypatch.setattr(ap, "cli", fake)
    monkeypatch.setattr(ap, "fetch_bytes", lambda *_: data)
    with TestClient(create_app(settings)) as client:
        key, _ = task(client, "probe", targets={"danbooru": "test"})
        _, result = task(client, "collect", probe=key, indices=[0, 1, 2])
        assert result["unique"] == 1
        assert result["failed"] == [2]
        wid = result["workspace_id"]
        ws = DatasetWorkspaceStore(settings)
        path = ws.resolve_source_image(wid, digest + ".png")
        assert path.read_bytes() == data
        assert len(list((path.parent / ".sources").glob("*.json"))) == 2
        cur = DatasetCurationStore(settings, ws)
        cur.update_caption(wid, path.name, profile_id="krea2", caption="Existing natural language.")
        before = cur.read_state(wid)
        key, result = task(client, "tag", workspace_id=wid, paths=[path.name])
        assert len(result["rows"][0]["sources"]) == 2
        assert result["rows"][0]["tags"]["character"]["test"] == 0.81
        assert cur.read_state(wid) == before
        check_review(client, monkeypatch, key, digest)
        assert cur.read_state(wid) == before
        body = {"job_id": key, "index": 0, "caption": "solo, test"}
        url = "/api/artist-pipeline/approve"
        assert client.post(url, json=body).is_success
        assert client.post(url, json=body).status_code == 409
        captions = cur.read_state(wid)["items"][path.name]["captions"]
        assert captions["krea2"] == before["items"][path.name]["captions"]["krea2"]
        assert captions["anima"]["status"] == "draft"
        assert not path.with_suffix(".txt").exists()
        assert path.read_bytes() == data


def test_incomplete_bundle(tmp_path):
    files = {"weights.npz": hashlib.sha256(b"complete").hexdigest()}
    assert not ap.bundle_verified(tmp_path, files)
    (tmp_path / "weights.npz").write_bytes(b"partial")
    assert not ap.bundle_verified(tmp_path, files)
    (tmp_path / "weights.npz").write_bytes(b"complete")
    assert ap.bundle_verified(tmp_path, files)


def test_swin_features(tmp_path):
    rows = [{"name": "wd14_swinv2_v3", "cached": True}]
    parts = [["wd14_swinv2_v3", 1024]]
    ap.check_features(parts, rows, str(tmp_path))
    assert not rows[0]["feature_cached"]
    file = (
        tmp_path
        / "models--deepghs--wd14_tagger_with_embeddings/snapshots/test"
        / "SmilingWolf/wd-swinv2-tagger-v3/model.onnx"
    )
    file.parent.mkdir(parents=True)
    file.touch()
    ap.check_features(parts, rows, str(tmp_path))
    assert rows[0]["feature_cached"]


def test_missing(settings, monkeypatch):
    monkeypatch.setattr(ap, "executable", lambda _: "")
    with TestClient(create_app(settings)) as client:
        for name, count in zip(ap.GROUPS, [4, 6, 13], strict=True):
            _, info = task(client, "models", bundle=name)
            assert len(info["models"]) == count
            assert not info["ready"]
            assert info["error"]
        assert client.post("/api/artist-pipeline", json={"action": "tag"}).status_code == 422
        assert client.get("/api/artist-pipeline").json()["artfetch"] is False


def check_review(client, monkeypatch, key, digest):
    model = ModelConnection(
        "test", "demo", "openai", "https://example.org/v1", "", "test-model", supports_vision=True
    )
    monkeypatch.setattr(ModelConnectionStore, "get_caption_assist", lambda _: model)
    sent = []

    def review(_connection, payload):
        sent.append(payload)
        return {"choices": [{"message": {"content": "建议"}}]}

    monkeypatch.setattr(ap, "_post_chat_completion", review)
    review_url = "/api/artist-pipeline/review"
    request = {"job_id": key, "index": 0, "mode": "text", "destination": "wrong"}
    assert client.post(review_url, json=request).status_code == 409
    assert not sent
    request["destination"] = "test-model @ example.org"
    assert client.post(review_url, json=request).json()["advice"] == "建议"
    assert "image_url" not in json.dumps(sent)
    assert digest not in json.dumps(sent)
    monkeypatch.setattr(ap, "_external_vision_completion", lambda **kw: kw["image_data_url"][:15])
    request["mode"] = "vision"
    assert client.post(review_url, json=request).json()["advice"] == "data:image/jpeg"


def test_subject_aware_conflicts():

    hair = {"black_hair", "white_hair"}
    for group in ({"3girls"}, {"multiple_boys"}, {"6+girls"}, {"1girl", "1boy"}):
        assert not any(
            len(_matched_conflict(rule, hair | group)) > 1 for rule in DEFAULT_CONFLICT_RULES
        )
        assert _matched_conflict(DEFAULT_CONFLICT_RULES[-1], group | {"solo"})[0] == "solo"
    assert set(_matched_conflict(DEFAULT_CONFLICT_RULES[1], hair | {"solo"})) == hair
    custom = {"rule_id": "custom", "tags": sorted(hair)}
    assert set(_matched_conflict(custom, hair | {"3boys"})) == hair


def test_screening_preserves_variants(tmp_path):

    previews, rows, images = {}, [], []
    for name, color in (("a.jpg", "red"), ("b.png", "red"), ("c.png", "green")):
        path = tmp_path / name
        Image.new("RGB", (100, 100), color).save(path)
        features, previews[name] = inspect_image(path)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        rows.append({"features": features, "tags": {}, "sha256": digest, "path": name})
        images.append({"sha256": digest, "relative_path": name, "phash": "same"})
    screen(rows, {"images": images}, previews)
    assert [row["recommendation"] for row in rows] == ["alternate", "keep", "keep"]
    assert rows[0]["preferred"] == "b.png"
    assert rows[1]["alternates"] == ["a.jpg"]
    for row in rows:
        assert hashlib.sha256((tmp_path / row["path"]).read_bytes()).hexdigest() == row["sha256"]
    layout = {"edge_density": 0.19, "flat_share": 0.21}
    assert classify({"meta": {"photo_(medium)": 0.78}}, layout)
    promo = {"meta": {"promotional_art": 0.45}}
    assert classify(promo, layout)
    assert not classify({**promo, "general": {"solo": 0.95}}, layout)
    assert not classify(promo, {**layout, "edge_density": 0.01})


def test_partial_tag_batch(tmp_path, monkeypatch):

    paths = [str(i) + ".png" for i in range(5)]
    for path in paths:
        Image.new("RGB", (8, 8)).save(tmp_path / path)
    req = ap.Request(action="tag", workspace_id="demo", paths=paths)
    ctx = SimpleNamespace(update=lambda *_: None)
    ws = SimpleNamespace(
        resolve_source_image=lambda _, name: tmp_path / name, read_current_report=lambda _: {}
    )
    cur = SimpleNamespace(read_state=lambda _: {}, _conflicts_for_changes=lambda *_: [])
    monkeypatch.setattr(ap, "inventory", lambda *_: {"ready": True, "folder": "", "cache_args": []})
    monkeypatch.setattr(ap, "provenance", lambda *_: {})

    def predict(*args):
        if args[-1].endswith(paths[-1]):
            msg = "interrupted"
            raise ValueError(msg)
        return [
            {
                "image": file,
                "decision_profile": req.profile,
                "caption": "",
                "rating": {},
                "tags": {},
            }
            for file in args[-4:]
        ]

    monkeypatch.setattr(ap, "cli", predict)
    result = ap.tag(req, ctx, ws, cur)
    assert [r["path"] for r in result["rows"]] == paths[:4]
    assert result["failed_paths"] == paths[4:]


def test_probe_reports_missing_tools_without_echoing_stderr(monkeypatch):
    def missing(args, **_kwargs):
        reason = b"gallery-dl not found" if "pixiv" in args else b"twitter CLI not found"
        return SimpleNamespace(returncode=1, stdout=b"", stderr=b"private " + reason)

    monkeypatch.setattr(ap, "executable", lambda _: "artfetch")
    monkeypatch.setattr(ap.subprocess, "run", missing)
    req = ap.Request(action="probe", targets={"pixiv": "123", "twitter": "demo"})
    result = ap.probe(req, SimpleNamespace(update=lambda *_: None))
    assert result["reasons"] == {
        "pixiv": "缺少 gallery-dl，尚未验证登录",
        "twitter": "缺少 twitter CLI，尚未验证登录",
    }
    assert "private" not in str(result)


def test_low_memory_discovery(monkeypatch):
    monkeypatch.delenv("HUB_BOORU_CONSENSUS", raising=False)
    monkeypatch.setattr(ap.shutil, "which", lambda name: name)
    assert ap.executable("booru-consensus") == "booru-lowmem"
    monkeypatch.setenv("HUB_BOORU_CONSENSUS", "custom")
    assert ap.executable("booru-consensus") == "custom"


def test_browser_media_and_public_pixiv(monkeypatch):
    ref = {"handle": "demo", "post": "123", "photo": 1, "media": "Abcde", "fmt": "jpg"}
    req = ap.Request(
        action="probe",
        web=True,
        targets={"twitter": "demo", "pixiv": "83739"},
        media=[ref, ref],
        limit=2,
    )

    def fetch(url):
        if url.endswith("/all"):
            return {"body": {"illusts": {"10": {}, "11": {}, "12": {}}}}
        key = url.split("/")[-1]
        return {
            "body": {
                "userId": "other" if key == "10" else "83739",
                "xRestrict": int(key == "11"),
                "urls": {"original": f"https://i.pximg.net/img-original/img/2026/01/{key}_p0.png"},
            }
        }

    monkeypatch.setattr("prompt_hub.artist_web.fetch_json", fetch)
    ctx = SimpleNamespace(update=lambda *_: None)
    result = ap.probe(req, ctx)
    assert [r["id"] for r in result["items"]] == ["123_1", "12"]
    assert (
        result["items"][0]["image_url"] == "https://pbs.twimg.com/media/Abcde?format=jpg&name=orig"
    )
    req.targets["twitter"] = "someone_else"
    assert ap.probe(req, ctx)["failed"] == ["twitter"]


def test_local_source_binding(tmp_path, settings):
    ws = SimpleNamespace(settings=settings, get=lambda _: {"source_path": str(tmp_path)})
    folder = tmp_path / ".sources"
    folder.mkdir()
    file = tmp_path / "demo.png"
    file.write_bytes(b"original")
    digest = hashlib.sha256(file.read_bytes()).hexdigest()
    data = {
        "source": "pixiv",
        "source_url": "https://www.pixiv.net/artworks/1",
        "id": "1",
        "relative_path": file.name,
        "sha256": digest,
    }
    path = folder / "demo.json"
    path.write_text(json.dumps(data))
    assert ap.provenance(ws, "demo")[digest][0]["id"] == "1"
    file.write_bytes(b"replacement")
    assert not ap.provenance(ws, "demo")
    file.write_bytes(b"original")
    path.write_text(json.dumps({**data, "source_url": "https://unrelated.example/1"}))
    assert not ap.provenance(ws, "demo")


def test_franchises_and_artist_aliases():
    tags = {
        "copyright": {"fate_(series)": 0.99, "fate/grand_order": 0.98},
        "character": {"jeanne_d'arc_alter_(fate)": 0.98},
        "artist": {"artist:lack": 0.72},
        "style": {"lack": 0.91},
    }
    assert ap.semantic_review(tags) == ({"lack": 0.91}, [])
    tags["copyright"] = {"touken_ranbu": 0.75, "fate/grand_order": 0.4}
    assert ap.semantic_review(tags)[1][0]["rule_id"] == "multiple-franchises"
    tags["copyright"] = {"touken_ranbu": 0.75}
    assert ap.semantic_review(tags)[1][0]["rule_id"] == "character-franchise"


def test_browser_sessions_and_reference(settings, monkeypatch):
    hits = []
    calls = []

    def state(_self, site, *, login=False):
        calls.append((site, login))
        return "waiting" if login else "connected"

    def media(_self, site, target, limit):
        assert (site, target, limit) == ("twitter", "demo", 2)
        return [
            {
                "source": "twitter",
                "id": "10_1",
                "source_url": "https://x.com/demo/status/10",
                "image_url": "https://pbs.twimg.com/media/test.png",
                "md5": None,
                "width": 12,
                "height": 10,
            }
        ]

    buf = BytesIO()
    Image.new("RGBA", (12, 10), (255, 0, 0, 100)).save(buf, format="PNG")

    def fetch(url, _limit):
        hits.append(url)
        return buf.getvalue()

    monkeypatch.setattr(ap.ArtistBrowser, "state", state)
    monkeypatch.setattr(ap.ArtistBrowser, "read", media)
    monkeypatch.setattr(ap, "fetch_bytes", fetch)
    root = "/api/artist-pipeline"
    with TestClient(
        create_app(settings), base_url="http://127.0.0.1", client=("127.0.0.1", 4321)
    ) as client:
        endpoint = root + "/sites/twitter"
        assert (
            client.post(
                endpoint + "/login", headers={"origin": "https://unrelated.example"}
            ).status_code
            == 403
        )
        assert client.post(endpoint + "/login").json() == {"state": "waiting"}
        assert client.get(endpoint).json() == {"state": "connected"}
        assert calls == [("twitter", True), ("twitter", False)]
        key, _ = task(client, "probe", targets={"twitter": "demo"}, web=True, limit=2)
        assert client.get(f"{root}/preview/{key}/-1").status_code == 404
        assert client.get(f"{root}/preview/{key}/0").content == buf.getvalue()
        result = client.post(root + "/reference", json={"probe": key, "index": 0})
        assert result.json()["asset_id"]
        _, saved = task(client, "collect", probe=key, indices=[0])
        assert saved["unique"] == 1
        assert len(hits) == 1
        assert saved["saved"][0]["sha256"] == hashlib.sha256(buf.getvalue()).hexdigest()


def test_browser_rejects_remote_launch(settings):
    with TestClient(
        create_app(settings), base_url="http://127.0.0.1", client=("192.0.2.1", 4567)
    ) as client:
        assert client.post("/api/artist-pipeline/sites/pixiv/login").status_code == 403
        assert (
            client.post(
                "/api/artist-pipeline",
                json={"action": "probe", "targets": {"pixiv": "1"}, "web": True},
            ).status_code
            == 403
        )


def test_site_restart_restores_home_without_login(tmp_path):
    visited = []
    profile = tmp_path / "twitter" / "Default"
    profile.mkdir(parents=True)
    page = SimpleNamespace(
        url="about:blank",
        is_closed=lambda: False,
        wait_for_timeout=lambda _: None,
        bring_to_front=lambda: None,
        locator=lambda _: SimpleNamespace(first=SimpleNamespace(is_visible=lambda: True)),
    )

    def navigate(url, **_kwargs):
        page.url = url
        visited.append(url)

    page.goto = navigate
    context = SimpleNamespace(pages=[page], on=lambda *_: None, close=lambda: None)

    def launch():
        page.is_closed = lambda: False
        return context

    browser = ap.ArtistBrowser(tmp_path)
    browser.driver = SimpleNamespace(
        chromium=SimpleNamespace(launch_persistent_context=lambda *_args, **_kwargs: launch()),
        stop=lambda: None,
    )
    try:
        assert browser.state("twitter", login=True) == "connected"
        assert visited == ["https://x.com/home"]
        page.url = "https://unrelated.example/home"
        assert browser.state("twitter") == "waiting"
        page.is_closed = lambda: True
        assert browser.state("twitter", login=True) == "connected"
        assert visited == ["https://x.com/home", "https://x.com/home"]
    finally:
        browser.close()


def test_x_limited_does_not_retry_login(tmp_path):
    page = SimpleNamespace(
        url="https://x.com/i/flow/login",
        wait_for_timeout=lambda _: None,
        is_closed=lambda: False,
        locator=lambda _: SimpleNamespace(first=SimpleNamespace(is_visible=lambda: False)),
        get_by_text=lambda pattern: SimpleNamespace(
            first=SimpleNamespace(
                is_visible=lambda: bool(pattern.search("我们已临时限制你的登录。请稍后重试。"))
            )
        ),
    )
    browser = ap.ArtistBrowser(tmp_path)
    browser.sessions["twitter"] = SimpleNamespace(pages=[page], close=lambda: None)
    try:
        assert browser.state("twitter") == "limited"
        assert browser.state("twitter", login=True) == "limited"
        page.url = "https://example.org/login"
        assert browser.state("twitter") == "waiting"
    finally:
        browser.close()


def test_private_site_accounts(settings, monkeypatch):
    base = "/api/artist-pipeline/accounts"
    opts = {"base_url": "http://127.0.0.1", "client": ("127.0.0.1", 4532)}
    headers = {"X-Hub-Site": "local"}
    dummy = {
        "pixiv": {"PHPSESSID": "fixture-111111"},
        "twitter": {"auth_token": "fixture-aaaaaa", "ct0": "fixture-bbbbbb"},
    }
    monkeypatch.setattr(
        ap.ArtistBrowser,
        "verify",
        lambda self, site: "connected" if self.vault.read(site) == dummy[site] else "unverified",
    )
    with TestClient(create_app(settings), **opts) as c:
        assert c.get(base).is_success
        if not c.get(base + "/pixiv").json()["supported"]:
            assert (
                c.post(base + "/pixiv/save", headers=headers, json=dummy["pixiv"]).status_code
                == 503
            )
            return
        for site, fields in dummy.items():
            path = base + "/" + site
            assert c.post(path + "/save", json=fields).status_code == 403
            assert (
                c.post(
                    path + "/save",
                    json=fields,
                    headers={**headers, "origin": "https://example.com"},
                ).status_code
                == 403
            )
            response = c.post(path + "/save", json=fields, headers=headers)
            assert response.is_success
            assert "fixture" not in response.text
            bad = c.post(path + "/save", json={"extra": "fixture-sensitive"}, headers=headers)
            assert bad.status_code == 400
            assert "fixture" not in bad.text
    files = list((settings.library_root / "private/site-credentials").glob("*.dpapi"))
    assert len(files) == 2
    assert all(b"fixture" not in p.read_bytes() for p in files)
    with TestClient(create_app(settings), **opts) as c:
        for site in dummy:
            path = base + "/" + site
            assert c.get(path).json()["configured"]
            assert c.post(path + "/verify", json={}, headers=headers).json()["state"] == "connected"
            assert c.post(path + "/clear", json={}, headers=headers).json()["state"] == "cleared"
            assert not c.get(path).json()["configured"]


def test_pixiv_public_reuse_without_opening_old_profile(tmp_path, monkeypatch):
    (tmp_path / "pixiv" / "Default").mkdir(parents=True)
    browser = ap.ArtistBrowser(tmp_path)
    monkeypatch.setattr("prompt_hub.artist_browser.pixiv_public", lambda uid, _limit: [{"id": uid}])

    def unexpected(*_args):
        msg = "Public browsing should not reopen a stale browser profile"
        raise AssertionError(msg)

    monkeypatch.setattr(browser, "_open", unexpected)
    try:
        assert browser.read("pixiv", "83739", 2) == [{"id": "83739"}]
    finally:
        browser.close()
