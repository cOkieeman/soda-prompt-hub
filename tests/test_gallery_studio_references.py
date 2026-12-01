from __future__ import annotations

from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from prompt_hub.api import create_app
from prompt_hub.studio_store import StudioError


def png(color):
    output = BytesIO()
    Image.new("RGB", (12, 8), color).save(output, format="PNG")
    return output.getvalue()


def new_project(client, title):
    response = client.post("/api/studio/projects", json={"title": title, "target": "moss"})
    assert response.status_code == 201
    return "/api/studio/projects/" + response.json()["project_id"]


def test_gallery_delete_preserves_studio_items_and_names_all_using_projects(settings):
    red, blue = png("red"), png("blue")
    with TestClient(create_app(settings)) as client:
        first = new_project(client, "候选集合")
        second = new_project(client, "参考集合")
        candidate = client.post(first + "/images", content=red).json()
        reference = client.post(second + "/images?kind=reference", content=red).json()
        other = client.post(first + "/images", content=blue).json()
        assert reference["asset_id"] == candidate["asset_id"]
        asset_id = candidate["asset_id"]
        url = f"/api/gallery/assets/{asset_id}"
        before = client.get(url).json()
        refused = client.delete(url)
        assert refused.status_code == 409
        assert all(title in refused.json()["detail"] for title in ("候选集合", "参考集合"))
        assert client.get(url).json() == before
        assert client.get(url + "/media/original").content == red
        with client.app.state.studio.store.gallery.connect() as connection:
            assert not connection.execute(
                "SELECT 1 FROM gallery_exclusions WHERE sha256=?", (candidate["sha256"],)
            ).fetchone()
        assert {item["item_id"] for item in client.get(first).json()["images"]} == {
            candidate["item_id"],
            other["item_id"],
        }
        assert client.get(second).json()["images"][0]["availability"] == "online"


def test_historical_missing_asset_leaves_project_and_annotations_accessible(settings):
    with TestClient(create_app(settings)) as client:
        url = new_project(client, "旧项目")
        project_id = url.rsplit("/", 1)[-1]
        store = client.app.state.studio.store
        missing = store.add_image(
            project_id, png("red"), "candidate.png", provenance={"job_id": "old"}
        )
        kept = client.post(url + "/images?kind=reference", content=png("blue")).json()
        item_url = url + "/images/" + missing["item_id"]
        edited = client.put(
            item_url, json={"review": "approved", "caption": {"long": "保留的标注"}}
        ).json()
        # Simulate an index deleted by an older release.
        with store.gallery.connect() as connection:
            connection.execute(
                "DELETE FROM gallery_origins WHERE asset_id=?", (missing["asset_id"],)
            )
            connection.execute(
                "DELETE FROM gallery_assets WHERE asset_id=?", (missing["asset_id"],)
            )
            connection.commit()

    with TestClient(create_app(settings)) as reopened:
        response = reopened.get(url)
        assert response.status_code == 200
        images = {image["item_id"]: image for image in response.json()["images"]}
        placeholder = images[missing["item_id"]]
        assert placeholder["availability"] == "missing"
        assert not any(placeholder[key] for key in ("image_url", "thumbnail_url", "sha256"))
        for key in ("asset_id", "kind", "review", "caption", "provenance", "updated_at"):
            assert placeholder[key] == edited[key]
        assert reopened.get(images[kept["item_id"]]["image_url"]).content == png("blue")
        assert reopened.put(item_url, json={"review": "excluded"}).json()["review"] == "excluded"
        with pytest.raises(StudioError, match="原圖暫時無法讀取"):
            reopened.app.state.studio.store.image_path(project_id, missing["item_id"])


@pytest.mark.parametrize("provenance", [None, {"job_id": "old"}])
def test_attachment_checks_again_if_gallery_deletion_commits_first(
    settings, monkeypatch, provenance
):
    with TestClient(create_app(settings)) as client:
        project = new_project(client, "race")
        store = client.app.state.studio.store
        import_bytes = store.gallery.import_bytes

        def delete_before_attachment(*args, **kwargs):
            asset = import_bytes(*args, **kwargs)
            store.gallery.delete_asset(asset["asset_id"])
            return asset

        monkeypatch.setattr(store.gallery, "import_bytes", delete_before_attachment)
        with pytest.raises(StudioError, match="圖庫圖片已移除"):
            store.add_image(
                project.rsplit("/", 1)[-1],
                png("red"),
                "race.png",
                provenance=provenance,
            )
        assert client.get(project).json()["images"] == []
