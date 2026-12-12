(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const dialog = byId("galleryViewerDialog");
  const stage = byId("galleryViewerStage");
  const mount = byId("galleryViewerImageMount");
  const title = byId("galleryViewerTitle");
  const message = byId("galleryViewerMessage");
  const note = byId("galleryViewerNote");
  const pageStatus = byId("galleryViewerPageStatus");
  const previous = byId("galleryViewerPrevious");
  const next = byId("galleryViewerNext");
  const translate = value => window.promptHubI18n?.t(value) || value;
  let page = null;
  let collection = null;
  let pending = null;
  let index = -1;
  let wanted = -1;
  let opener = null;
  let swipeStart = null;

  function paintWallThumbnail(asset) {
    const card = '#galleryGrid [data-gallery-open="' + CSS.escape(String(asset.asset_id)) + '"]';
    const thumbnail = document.querySelector(card + " img");
    if (!thumbnail?.complete || !thumbnail.naturalWidth || !thumbnail.naturalHeight ||
        thumbnail.getAttribute("src") !== asset.thumbnail_url) return null;
    // Reuse the pixels already shown on the wall, including when the server disables HTTP caching.
    const preview = document.createElement("canvas");
    preview.width = thumbnail.naturalWidth;
    preview.height = thumbnail.naturalHeight;
    const context = preview.getContext("2d");
    if (!context) return null;
    context.drawImage(thumbnail, 0, 0);
    preview.setAttribute("role", "img");
    preview.setAttribute("data-i18n-ignore", "");
    preview.setAttribute("aria-label", title.textContent);
    mount.append(preview);
    return preview;
  }

  function showImage(asset) {
    mount.replaceChildren();
    const offline = asset.availability === "offline" || asset.offline === true;
    const original = offline ? "" : asset.original_url;
    const thumbnail = asset.thumbnail_url;
    const unavailable = translate(offline ? "原图离线，暂无预览。" : "这件作品暂无可用图像。");
    note.textContent = "";
    if (!original && !thumbnail) {
      message.textContent = unavailable;
      return;
    }
    message.textContent = translate("正在载入作品…");
    const preview = original && thumbnail && original !== thumbnail ? paintWallThumbnail(asset) : null;
    const image = document.createElement("img");
    image.id = "galleryViewerImage";
    image.hidden = true;
    image.alt = title.textContent;
    image.setAttribute("data-i18n-ignore", "");
    let usingThumbnail = !original;
    const thumbnailNote = () => translate(offline ? "原图离线，正在展示缩略图。" : "原图暂不可用，正在展示缩略图。");
    function reveal() {
      if (!mount.contains(image)) return;
      preview?.remove();
      image.hidden = false;
      message.textContent = "";
      note.textContent = usingThumbnail ? thumbnailNote() : "";
    }
    image.onload = () => {
      if (!mount.contains(image)) return;
      if (preview && image.decode) {
        const src = image.src;
        image.decode().then(() => { if (image.src === src) reveal(); }, () => {
          if (image.src === src) image.onerror();
        });
      } else {
        reveal();
      }
    };
    image.onerror = () => {
      if (!mount.contains(image)) return;
      if (!usingThumbnail && thumbnail && thumbnail !== original) {
        usingThumbnail = true;
        image.src = thumbnail;
        return;
      }
      image.remove();
      note.textContent = preview ? thumbnailNote() : "";
      message.textContent = preview ? "" : unavailable;
    };
    mount.append(image);
    image.src = original || thumbnail;
  }

  function show(indexToShow) {
    index = wanted = indexToShow;
    const asset = page.items[index - page.offset];
    pageStatus.textContent = "";
    title.textContent = window.SodaGallery?.artworkTitle?.(asset) || asset.title || asset.filename || translate("未命名作品");
    title.title = asset.title || asset.filename || "";
    byId("galleryViewerCount").textContent = (index + 1) + " / " + page.total;
    byId("galleryViewerNav").hidden = page.total < 2;
    const focused = document.activeElement;
    previous.disabled = index === 0;
    next.disabled = index === page.total - 1;
    if (focused === next && next.disabled && !previous.disabled) previous.focus();
    if (focused === previous && previous.disabled && !next.disabled) next.focus();
    showImage(asset);
  }

  function cancelPending() {
    if (pending) pending.controller.abort();
    pending = null;
    pageStatus.textContent = "";
  }

  async function move(delta) {
    const target = Math.max(0, Math.min(wanted + delta, page.total - 1));
    if (target === wanted) return;
    wanted = target;
    if (page.items[target - page.offset]) {
      cancelPending();
      if (index !== target) show(target);
      return;
    }
    const offset = Math.floor(target / collection.limit) * collection.limit;
    if (pending?.offset === offset) return;
    cancelPending();
    const request = {offset, controller: new AbortController()};
    pending = request;
    pageStatus.textContent = translate("正在翻页…");
    try {
      // If another tab removed the last artworks, find the new end of this same collection.
      while (pending === request) {
        const result = await collection.loadPage(request.offset, request.controller.signal);
        if (pending !== request) return;
        if (!Array.isArray(result.items) || !Number.isSafeInteger(result.total) || result.total < 0) {
          throw new Error("Invalid gallery page");
        }
        if (result.total === 0) {
          page = {offset: 0, total: 0, items: []};
          close();
          return;
        }
        if (result.items.length) {
          page = {offset: request.offset, total: result.total, items: result.items};
          show(Math.min(wanted, page.offset + page.items.length - 1));
          return;
        }
        if (request.offset < result.total) throw new Error("Missing gallery page");
        const last = result.total - 1;
        if (page.items[last - page.offset]) {
          page.total = result.total;
          page.items = page.items.slice(0, last - page.offset + 1);
          show(Math.min(index, last));
          return;
        }
        request.offset = Math.floor(last / collection.limit) * collection.limit;
        wanted = last;
      }
    } catch {
      if (pending !== request) return;
      wanted = index;
      pageStatus.textContent = translate("翻页失败，请再试一次。");
    } finally {
      if (pending === request) pending = null;
    }
  }

  function close(restoreFocus = true) {
    cancelPending();
    const id = page.items[index - page.offset]?.asset_id;
    if (restoreFocus) collection?.restorePage(page, id);
    const card = document.querySelector('#galleryGrid [data-gallery-open="' + CSS.escape(String(id)) + '"]');
    const manage = byId("galleryManage");
    const fallback = manage.hidden ? byId("galleryRefresh") : manage;
    const target = card || (opener?.isConnected ? opener : fallback);
    dialog.close();
    mount.replaceChildren();
    collection = page = null;
    index = wanted = -1;
    opener = null;
    swipeStart = null;
    if (restoreFocus) {
      target?.focus({preventScroll: true});
      target?.scrollIntoView?.({block: "nearest", inline: "nearest", behavior: "instant"});
    }
    return target;
  }

  byId("galleryViewerClose").addEventListener("click", () => close());
  window.addEventListener("popstate", () => {
    if (dialog.open) close(false);
  });
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    close();
  });
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  dialog.addEventListener("keydown", event => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    move(event.key === "ArrowLeft" ? -1 : 1);
  });
  stage.addEventListener("touchstart", event => {
    swipeStart = event.touches.length === 1 ? event.touches[0] : null;
  }, {passive: true});
  stage.addEventListener("touchcancel", () => { swipeStart = null; }, {passive: true});
  stage.addEventListener("touchend", event => {
    if (!swipeStart) return;
    const end = event.changedTouches[0];
    const dx = end.clientX - swipeStart.clientX;
    const dy = end.clientY - swipeStart.clientY;
    swipeStart = null;
    if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1);
  }, {passive: true});
  byId("galleryViewerDetails").addEventListener("click", async () => {
    const assetId = page.items[index - page.offset].asset_id;
    const target = close();
    try {
      await window.SodaGallery.open(assetId, target);
    } catch (error) {
      const detail = byId("galleryDetailDialog").open;
      byId(detail ? "galleryDetailStatus" : "galleryStatus").textContent = error.message;
    }
  });

  window.SodaGalleryViewer = {
    open(pageItems, assetId, trigger, source = null) {
      const start = pageItems.findIndex(asset => asset.asset_id === assetId);
      if (start === -1) return;
      cancelPending();
      collection = source;
      page = {items: pageItems.slice(), offset: source?.offset || 0, total: source?.total ?? pageItems.length};
      opener = trigger || document.activeElement;
      show(page.offset + start);
      if (!dialog.open) dialog.showModal();
    },
  };
})();
