(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const dialog = byId("galleryViewerDialog");
  const stage = byId("galleryViewerStage");
  const mount = byId("galleryViewerImageMount");
  const title = byId("galleryViewerTitle");
  const message = byId("galleryViewerMessage");
  const note = byId("galleryViewerNote");
  const previous = byId("galleryViewerPrevious");
  const next = byId("galleryViewerNext");
  const translate = value => window.promptHubI18n?.t(value) || value;
  let items = [];
  let index = -1;
  let opener = null;
  let swipeStart = null;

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
    const image = document.createElement("img");
    image.id = "galleryViewerImage";
    image.hidden = true;
    image.alt = title.textContent;
    image.setAttribute("data-i18n-ignore", "");
    let usingThumbnail = !original;
    image.onload = () => {
      if (!mount.contains(image)) return;
      image.hidden = false;
      message.textContent = "";
      note.textContent = usingThumbnail ? translate(offline ? "原图离线，正在展示缩略图。" : "原图暂不可用，正在展示缩略图。") : "";
    };
    image.onerror = () => {
      if (!mount.contains(image)) return;
      if (!usingThumbnail && thumbnail && thumbnail !== original) {
        usingThumbnail = true;
        image.src = thumbnail;
        return;
      }
      image.remove();
      note.textContent = "";
      message.textContent = unavailable;
    };
    mount.append(image);
    image.src = original || thumbnail;
  }

  function show(indexToShow) {
    if (indexToShow < 0 || indexToShow >= items.length) return;
    index = indexToShow;
    const asset = items[index];
    title.textContent = asset.title || asset.filename || translate("未命名作品");
    byId("galleryViewerCount").textContent = (index + 1) + " / " + items.length;
    byId("galleryViewerNav").hidden = items.length < 2;
    const focused = document.activeElement;
    previous.disabled = index === 0;
    next.disabled = index === items.length - 1;
    if (focused === next && next.disabled && !previous.disabled) previous.focus();
    if (focused === previous && previous.disabled && !next.disabled) next.focus();
    showImage(asset);
  }

  function close(restoreFocus = true) {
    const id = items[index]?.asset_id;
    const card = document.querySelector('#galleryGrid [data-gallery-open="' + CSS.escape(String(id)) + '"]');
    const manage = byId("galleryManage");
    const fallback = manage.hidden ? byId("galleryRefresh") : manage;
    const target = card || (opener?.isConnected ? opener : fallback);
    dialog.close();
    mount.replaceChildren();
    items = [];
    index = -1;
    opener = null;
    swipeStart = null;
    if (restoreFocus) target?.focus();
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
  previous.addEventListener("click", () => show(index - 1));
  next.addEventListener("click", () => show(index + 1));
  dialog.addEventListener("keydown", event => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    show(index + (event.key === "ArrowLeft" ? -1 : 1));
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
    if (Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.5) show(index + (dx < 0 ? 1 : -1));
  }, {passive: true});
  byId("galleryViewerDetails").addEventListener("click", async () => {
    const assetId = items[index].asset_id;
    const target = close();
    try {
      await window.SodaGallery.open(assetId, target);
    } catch (error) {
      const detail = byId("galleryDetailDialog").open;
      byId(detail ? "galleryDetailStatus" : "galleryStatus").textContent = error.message;
    }
  });

  window.SodaGalleryViewer = {
    open(pageItems, assetId, trigger) {
      const start = pageItems.findIndex(asset => asset.asset_id === assetId);
      if (start === -1) return;
      items = pageItems.slice();
      opener = trigger || document.activeElement;
      show(start);
      if (!dialog.open) dialog.showModal();
    },
  };
})();
