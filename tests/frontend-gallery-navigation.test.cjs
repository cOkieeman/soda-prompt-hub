const test = require("node:test");
const assert = require("node:assert/strict");

module.exports = function registerNavigationTests(artworkViewer, galleryWallBrowser) {
  test("viewer shows only the matching decoded wall thumbnail, then waits for the original to decode", async () => {
    const v = artworkViewer();
    const items = ["first", "second"].map(id => ({asset_id: id, original_url: "/original/" + id, thumbnail_url: "/thumb/" + id}));
    const thumbnail = {complete:true, naturalWidth:320, naturalHeight:480, getAttribute:() => "/thumb/first"};
    v.node("first").thumbnail = v.node("second").thumbnail = thumbnail;
    v.open(items);
    const [preview, image] = v.mount.children;
    assert.equal(preview.drawn, thumbnail);
    assert.equal(preview.width, 320);
    assert.equal(preview.height, 480);
    assert.equal(image.hidden, true);
    let decode;
    image.decode = () => new Promise(resolve => { decode = resolve; });
    image.onload();
    assert(v.mount.contains(preview));
    decode();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(v.mount.children.length, 1);
    assert.equal(v.mount.image, image);
    assert.equal(image.hidden, false);
    await v.node("galleryViewerNext").handlers.click();
    assert.equal(v.mount.children.length, 1, "the other artwork's thumbnail is never shown");
    assert.equal(v.mount.image.hidden, true);
    assert.match(v.node("galleryViewerMessage").textContent, /正在载入/);
    thumbnail.complete = false;
    await v.node("galleryViewerPrevious").handlers.click();
    assert.equal(v.mount.children.length, 1, "an unfinished thumbnail is left alone");
  });

  test("a late original decode cannot replace a new work or the cached preview of a failed original", async () => {
    const v = artworkViewer();
    const work = {asset_id:"art", title:"Art", original_url:"/original", thumbnail_url:"/thumb"};
    v.node("art").thumbnail = {complete:true, naturalWidth:90, naturalHeight:60, getAttribute:() => "/thumb"};
    v.open([work]);
    const original = v.mount.image;
    let reject;
    original.decode = () => new Promise((_, fail) => { reject = fail; });
    original.onload();
    v.node("galleryViewerClose").handlers.click();
    v.open([work]);
    const [preview, replacement] = v.mount.children;
    replacement.onerror();
    assert.equal(replacement.src, "/thumb");
    replacement.onerror();
    assert.equal(v.mount.image, null);
    assert(v.mount.contains(preview));
    assert.match(v.node("galleryViewerNote").textContent, /正在展示缩略图/);
    reject(new Error("late decode"));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(v.mount.children, [preview]);
  });

  function collectionViewer(offset = 0, start = 1) {
    const viewer = artworkViewer();
    const requests = [], restored = [];
    const assets = Array.from({length: 6}, (_, index) => ({
      asset_id: String(index + 1), title: "Artwork " + (index + 1), original_url: "/original/" + (index + 1),
    }));
    const collection = {
      offset, limit: 2, total: assets.length,
      loadPage(offset, signal) {
        return new Promise((resolve, reject) => requests.push({offset, signal, resolve, reject}));
      },
      restorePage(page, id) {
        viewer.renderCards(page.items);
        restored.push({offset: page.offset, id});
      },
    };
    viewer.open(assets.slice(offset, offset + 2), start, collection);
    const respond = (request, total = assets.length) => request.resolve({
      total, items: assets.slice(request.offset, Math.min(total, request.offset + 2)),
    });
    const click = suffix => viewer.node("galleryViewer" + suffix).handlers.click();
    const count = () => viewer.node("galleryViewerCount").textContent;
    const status = () => viewer.node("galleryViewerPageStatus").textContent;
    return {...viewer, requests, restored, respond, click, count, status};
  }

  test("viewer combines fast turns into one page request and restores the displayed artwork on the wall", async () => {
    const v = collectionViewer();
    assert.equal(v.count(), "2 / 6");
    const page = v.click("Next");
    await v.click("Next");
    assert.equal(v.requests.length, 1);
    assert.equal(v.requests[0].offset, 2);
    assert.equal(v.count(), "2 / 6");
    assert.equal(v.mount.image.src, "/original/2");
    assert.match(v.status(), /正在翻页/);
    v.respond(v.requests[0]);
    await page;
    assert.equal(v.count(), "4 / 6");
    assert.equal(v.status(), "");
    assert.equal(v.mount.image.src, "/original/4");
    v.node("galleryViewerDialog").handlers.cancel({preventDefault() {}});
    assert.deepEqual(v.restored, [{offset: 2, id: "4"}]);
    assert.equal(v.document.activeElement, v.node("4"));
  });

  test("viewer opens on later pages, retries failed backward navigation, and opens current artwork details", async () => {
    const v = collectionViewer(4, 0);
    assert.equal(v.count(), "5 / 6");
    const failed = v.click("Previous");
    v.requests[0].reject(new Error("unavailable"));
    await failed;
    assert.equal(v.count(), "5 / 6");
    assert.match(v.status(), /再试一次/);
    const retry = v.click("Previous");
    assert.equal(v.requests[1].offset, 2);
    v.respond(v.requests[1]);
    await retry;
    assert.equal(v.count(), "4 / 6");
    await v.click("Details");
    assert.deepEqual(v.restored, [{offset: 2, id: "4"}]);
    assert.deepEqual(v.details, [{id: "4", target: v.node("4")}]);
  });

  test("reversing, using browser back, or reopening ignores a pending page response", async () => {
    const v = collectionViewer();
    const first = v.click("Next");
    await v.click("Previous");
    assert.equal(v.requests[0].signal.aborted, true);
    v.respond(v.requests[0]);
    await first;
    assert.equal(v.count(), "2 / 6");
    assert.equal(v.status(), "");
    const second = v.click("Next");
    v.node("window").handlers.popstate();
    assert.equal(v.requests[1].signal.aborted, true);
    assert.deepEqual(v.restored, []);
    v.open([{asset_id: "new", title: "New collection"}]);
    v.respond(v.requests[1]);
    await second;
    assert.equal(v.count(), "1 / 1");
    assert.equal(v.node("galleryViewerTitle").textContent, "New collection");
  });

  test("concurrent deletion of the following page leaves the last surviving artwork open", async () => {
    const v = collectionViewer();
    const pending = v.click("Next");
    v.respond(v.requests[0], 2);
    await pending;
    assert.equal(v.count(), "2 / 2");
    assert.equal(v.node("galleryViewerNext").disabled, true);
    assert.equal(v.node("galleryViewerPrevious").disabled, false);
    assert.equal(v.status(), "");
    v.click("Close");
    assert.deepEqual(v.restored, [{offset: 0, id: "2"}]);
  });

  test("viewer finds a new last page after concurrent removals and exits to a fully empty wall", async () => {
    const v = collectionViewer(4, 0);
    const pending = v.click("Previous");
    v.respond(v.requests[0], 1);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(v.requests[1].offset, 0);
    v.respond(v.requests[1], 1);
    await pending;
    assert.equal(v.count(), "1 / 1");
    assert.equal(v.node("galleryViewerTitle").textContent, "Artwork 1");
    const empty = collectionViewer();
    const emptyTurn = empty.click("Next");
    empty.respond(empty.requests[0], 0);
    await emptyTurn;
    assert.equal(empty.node("galleryViewerDialog").open, false);
    assert.deepEqual(empty.restored, [{offset: 0, id: undefined}]);
    assert.equal(empty.document.activeElement, empty.node("galleryManage"));
  });

  test("gallery page turns reuse applied filters, restore the wall without refetch, and focus manual pagination", async () => {
    const {element, requests, context, clickTab, settled} = galleryWallBrowser();
    element("#galleryQuery").value = "雪";
    element("#galleryAlbum").value = "林翩翩";
    element("#galleryModelFilter").value = "Anima";
    element("#galleryLoraFilter").value = "character";
    element("#galleryFavoriteOnly").checked = true;
    const first = clickTab("work");
    const grid = element("#galleryGrid");
    assert.equal(grid["aria-busy"], "true");
    const assets = Array.from({length: 45}, (_, i) => ({asset_id: String(i + 1), kind: "work"}));
    const respond = (req, offset) => req.resolve({ok: true, json: async () => ({
      items: assets.slice(offset, offset + 36), total: assets.length,
    })});
    respond(first, 0);
    await settled();
    assert.equal(grid["aria-busy"], "false");
    const applied = new URL(first.url, "http://localhost").searchParams;
    assert.equal(applied.get("view"), "card");
    element("#galleryQuery").value = "尚未提交";
    let collection;
    context.window.SodaGalleryViewer = {open(items, id, card, source) { collection = source; }};
    grid.closest = selector => selector === "[data-gallery-open]" ? {dataset: {galleryOpen: "36"}} : null;
    grid.dispatchEvent(new Event("click"));
    const signal = new AbortController().signal;
    const turn = collection.loadPage(36, signal);
    const request = requests.shift();
    assert.equal(request.options.signal, signal);
    const params = new URL(request.url, "http://localhost").searchParams;
    assert.equal(params.get("offset"), "36");
    params.set("offset", "0");
    assert.equal(params.toString(), applied.toString());
    respond(request, 36);
    collection.restorePage({...(await turn), offset: 36}, "37");
    assert.match(grid.innerHTML, /data-gallery-open="37"/);
    assert.match(element("#galleryPageCount").textContent, /37–45/);
    assert.equal(element("#galleryPrevious").disabled, false);
    assert.equal(element("#galleryNext").disabled, true);
    assert.equal(requests.length, 0);
    element("#galleryPrevious").dispatchEvent(new Event("click"));
    assert.equal(grid["aria-busy"], "true");
    assert.equal(grid.dataset.singlePage, "false");
    const pagingStatus = element("#galleryPagingStatus");
    assert.equal(pagingStatus.textContent, "正在翻页…");
    requests.shift().reject(new Error("Temporary failure"));
    await settled();
    assert.equal(grid["aria-busy"], "false");
    assert.equal(element("#galleryPrevious").disabled, false);
    assert.equal(pagingStatus.textContent, "翻页失败，请再试一次。");
    element("#galleryPrevious").dispatchEvent(new Event("click"));
    const previous = requests.shift();
    respond(previous, 0);
    await settled();
    assert.equal(grid["aria-busy"], "false");
    assert.equal(pagingStatus.textContent, "");
    const firstButton = element("#galleryGrid .gallery-image-button");
    assert.equal(context.document.activeElement, firstButton);
    assert.equal(firstButton.scrolled, true);
  });
};
