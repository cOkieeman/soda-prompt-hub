/* The prompt library and OC browser share the same DOM. Only their layout
   preferences and inspectors are distinct. Keep the original forms, dialogs,
   selection arrays, model-specific handlers and the compact mobile layouts. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const archive = $("#archiveWorkspace"), discovery = $("#discoveryPage");
  const results = $("#results"), groups = $("#discoveryGroups"), filters = $("#naiRecipeFilters");
  const mix = archive.querySelector(".library-selection");
  const wide = matchMedia("(min-width: 801px)");
  const text = (cn, tw, en) => ({"zh-TW": tw, en})[document.documentElement.lang] || cn;
  let active, key, chosen, sequence = 0;
  const el = (tag, name, value) => {
    const node = document.createElement(tag);
    if (name) node.className = name;
    if (value != null) node.textContent = value;
    return node;
  };
  const raw = (tag, name, value) => {
    const node = el(tag, name, value);
    node.dataset.i18nIgnore = "";
    return node;
  };
  const button = (label, action, primary = false) => {
    const node = el("button", primary ? "shelf-action primary" : "shelf-action", label);
    node.type = "button";
    if (action) node.onclick = action;
    return node;
  };
  const left = el("div", "shelf-scope");
  const center = el("div", "shelf-matches");
  const detail = el("div", "shelf-inspector");
  const character = el("div", "shelf-inspector");
  detail.id = "shelfMatchDetail";
  character.id = "shelfCharacterDetail";
  const discoveryDialog = document.createElement("dialog");
  discoveryDialog.id = "discoveryDetailDialog";
  discoveryDialog.className = "library-image-dialog library-detail-modal";
  discoveryDialog.innerHTML = '<section class="library-detail" id="discoveryDetailContent"></section>';
  document.body.appendChild(discoveryDialog);
  let discoveryTrigger = null;
  function closeDiscoveryDialog() {
    if (!discoveryDialog.open) return;
    discoveryDialog.close();
    if (discoveryTrigger?.isConnected) discoveryTrigger.focus({preventScroll:true});
    discoveryTrigger = null;
  }
  discoveryDialog.addEventListener("cancel", event => { event.preventDefault(); closeDiscoveryDialog(); });
  discoveryDialog.addEventListener("click", event => {
    if (event.target === discoveryDialog) {
      const rect = discoveryDialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
        closeDiscoveryDialog();
      }
      return;
    }
    if (event.target.closest("[data-library-zoom], [data-library-zoom-btn]")) {
      discoveryDialog.querySelector(".library-modal-stage-viewport")?.classList.toggle("is-zoomed");
      return;
    }
    if (event.target.closest("[data-discovery-close]")) closeDiscoveryDialog();
  });
  function openDiscoveryModal(card, trigger) {
    if (!card) return;
    const cards = Array.from(groups.querySelectorAll(".discovery-card"));
    const pos = cards.indexOf(card);
    discoveryTrigger = trigger || card;
    const host = discoveryDialog.querySelector("#discoveryDetailContent");
    host.replaceChildren();
    const media = card.querySelector(".discovery-visual");
    const img = media?.querySelector("img");
    const imgSrc = media?.getAttribute("href") || img?.getAttribute("src") || "";
    const hasVisual = Boolean(imgSrc);
    discoveryDialog.dataset.hasVisual = String(hasVisual);
    host.dataset.hasVisual = String(hasVisual);
    if (hasVisual) {
      const stage = el("div", "library-modal-stage");
      const viewport = el("div", "library-modal-stage-viewport");
      const large = document.createElement("img");
      large.src = imgSrc;
      large.alt = card.querySelector("h3")?.textContent || "";
      large.dataset.libraryZoom = "";
      if (img?.src && img.src !== imgSrc) {
        large.onerror = () => { large.onerror = null; large.src = img.src; };
      }
      viewport.append(large);
      const bar = el("div", "library-modal-stage-bar");
      const tools = el("div", "library-stage-tools");
      const zoomBtn = button(text("放大 / 还原", "放大 / 還原", "Zoom"));
      zoomBtn.dataset.libraryZoomBtn = "";
      tools.append(zoomBtn);
      if (media?.href) {
        const orig = document.createElement("a");
        orig.className = "library-original-link";
        orig.href = media.href;
        orig.target = "_blank";
        orig.rel = "noreferrer";
        orig.textContent = text("原图 ↗", "原圖 ↗", "Original ↗");
        tools.append(orig);
      }
      bar.append(tools);
      stage.append(viewport, bar);
      host.append(stage);
    }
    const info = el("div", "library-modal-info");
    const head = el("header", "library-modal-head");
    const copy = el("div", "library-modal-head-copy");
    const heading = card.querySelector("h3")?.cloneNode(true) || el("h3", "", "");
    const meta = card.querySelector(".discovery-meta")?.cloneNode(true);
    if (meta) meta.classList.add("library-modal-meta");
    copy.append(heading, ...(meta ? [meta] : []));
    const headActions = el("div", "library-modal-head-actions");
    if (cards.length > 1 && pos >= 0) {
      const prev = button("←", () => { if (cards[pos - 1]) { showResult(cards[pos - 1]); openDiscoveryModal(cards[pos - 1], discoveryTrigger); } });
      prev.disabled = pos <= 0;
      prev.title = text("上一条", "上一筆", "Previous");
      const next = button("→", () => { if (cards[pos + 1]) { showResult(cards[pos + 1]); openDiscoveryModal(cards[pos + 1], discoveryTrigger); } });
      next.disabled = pos >= cards.length - 1;
      next.title = text("下一条", "下一筆", "Next");
      headActions.append(prev, next);
    }
    const closeBtn = button("✕", closeDiscoveryDialog);
    closeBtn.className = "library-modal-close";
    closeBtn.dataset.discoveryClose = "";
    closeBtn.setAttribute("aria-label", text("关闭", "關閉", "Close"));
    headActions.append(closeBtn);
    head.append(copy, headActions);
    const body = el("div", "library-modal-body");
    const content = card.querySelector(".discovery-card-body p [data-i18n-ignore]")?.textContent
      || card.querySelector(".discovery-card-body p")?.textContent || "";
    if (content) {
      body.append(raw("pre", "", content));
      appendActions(body, content);
    }
    info.append(head, body);
    host.append(info);
    if (!discoveryDialog.open) discoveryDialog.showModal();
    closeBtn.focus({preventScroll:true});
  }
  discoveryDialog.addEventListener("keydown", event => {
    if (!discoveryDialog.open || !chosen) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const cards = Array.from(groups.querySelectorAll(".discovery-card"));
    const next = cards[cards.indexOf(chosen) + (event.key === "ArrowLeft" ? -1 : 1)];
    if (next) { showResult(next); openDiscoveryModal(next, discoveryTrigger); }
  });
  const discoveryChildren = [...discovery.children];
  const title = () => key === "characters"
    ? text("角色速览","角色速覽","Character preview")
    : text("匹配详情","配對詳情","Match details");
  function highlight(card, panel) {
    if (chosen) chosen.removeAttribute("data-previewing");
    chosen = card;
    if (card) card.dataset.previewing = "";
    panel.replaceChildren(el("h2", "", title()));
    panel.scrollTop = 0;
    return ++sequence;
  }
  function appendActions(host, prompt) {
    const status = el("small", "shelf-status");
    status.setAttribute("role", "status");
    const actions = el("div", "shelf-actions");
    actions.append(button(text("复制原文","複製原文","Copy"), async () => {
      try {
        await navigator.clipboard.writeText(prompt);
        status.textContent = text("已复制","已複製","Copied");
      } catch {
        status.textContent = text("请选中文字手动复制","請選取文字手動複製","Select the text to copy it manually.");
      }
    }), button(text("追加到创作台","追加到創作台","Append to prompt"), async event => {
      const source = event.currentTarget;
      source.disabled = true;
      try { await window.SodaWorkbench.applySlots({body: prompt}, {manualBody:true}); }
      catch (error) { status.textContent = error.message; }
      finally { source.disabled = false; }
    }, true));
    host.append(actions, status);
  }
  async function showCharacter(card) {
    const token = highlight(card, character);
    if (!card) {
      character.append(el("p", "shelf-muted", text("选择角色查看资料和已保存的提示词。","選擇角色查看資料和已儲存的提示詞。","Select a character to preview their profile and prompts.")));
      return;
    }
    const profile = button(text("完整档案","完整檔案","Full profile"), () => window.SodaCharacters.showProfile(card));
    const create = button(text("以此角色创作","以此角色創作","Create"), () => card.querySelector("[data-character-create]")?.click(), true);
    const actions = el("div", "shelf-actions");
    actions.append(profile, create);
    const info = el("div");
    info.append(el("p", "shelf-muted", text("正在读取…","正在讀取…","Loading…")));
    character.append(info, actions);
    try {
      const data = await window.SodaCharacters.preview(card);
      if (!data || sequence !== token || !card.isConnected) return;
      info.replaceChildren();
      if (data.portrait) {
        const portrait = el("img", "shelf-portrait");
        portrait.alt = "";
        portrait.src = data.portrait;
        portrait.onerror = () => portrait.remove();
        info.append(portrait);
      }
      info.append(raw("h3", "", data.name));
      if (data.identity) info.append(raw("p", "shelf-muted", data.identity));
      if (data.story) character.append(raw("p", "shelf-story", data.story));
      if (data.prompts.length) {
        const label = el("label", "shelf-label", text("角色提示词","角色提示詞","Character prompts"));
        const pick = el("select");
        data.prompts.forEach((entry, i) => pick.append(raw("option", "", entry.label || ("#"+(i+1)))));
        label.append(pick);
        const content = el("div");
        pick.onchange = () => {
          const prompt = data.prompts[pick.selectedIndex].text;
          content.replaceChildren(raw("pre", "shelf-excerpt", prompt));
          appendActions(content, prompt);
        };
        pick.onchange();
        character.append(label, content);
      }
    } catch (error) {
      if (sequence === token) info.replaceChildren(raw("p", "shelf-muted", error.message));
    }
  }
  function showResult(card) {
    highlight(card, detail);
    if (!card) {
      detail.append(el("p", "shelf-muted", text("选择结果查看来源、相似度和完整内容。","選擇結果查看來源、相似度和完整內容。","Choose a result to see its source, score and full text.")));
      return;
    }
    // Reuse the source-filtered local media markup. Never fetch a raw result URL.
    const media = card.querySelector(".discovery-visual");
    if (media) {
      const preview = media.cloneNode(true);
      preview.classList.add("shelf-image");
      detail.append(preview);
      if (preview.href) {
        const original = preview.cloneNode(false);
        original.className = "shelf-original";
        original.textContent = text("查看原图 ↗","查看原圖 ↗","Open original ↗");
        detail.append(original);
      }
    }
    detail.append(card.querySelector("h3").cloneNode(true), card.querySelector(".discovery-meta").cloneNode(true));
    const content = card.querySelector(".discovery-card-body p [data-i18n-ignore]")?.textContent;
    if (content) {
      detail.append(raw("pre", "shelf-excerpt", content));
      appendActions(detail, content);
    }
  }
  function updateCards() {
    if (key === "discover") {
      showResult(groups.querySelector(".discovery-card"));
    } else if (key === "characters") {
      showCharacter(results.querySelector(".character-card"));
    }
  }
  function openRight() {
    if (active.isClosed("right")) active.setClosed("right", false);
  }
  // Clicking a character card opens its full profile directly while keeping the side preview synced.
  results.addEventListener("click", event => {
    if (!active) return;
    if (key === "characters" && event.target.closest(".oc-preview")) {
      showCharacter(event.target.closest(".character-card"));
    }
  }, true);
  groups.addEventListener("click", event => {
    const card = event.target.closest(".discovery-card");
    if (key !== "discover" || !card || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (window.getSelection()?.type === "Range" && card.contains(window.getSelection().anchorNode)) return;
    if (event.target.closest("a")) {
      if (!event.detail) return;
      event.preventDefault();
    }
    showResult(card);
    openDiscoveryModal(card, event.target.closest("a, button") || card);
  });
  window.SodaLibraryColumns = {
    showRecipe(which) {
      if (key !== "prompts.nai") return false;
      openRight();
      mix.dataset.recipeView = which;
      const target = mix.querySelector(which === "detail" ? "#libraryDetail h3" : "h2");
      if (!target) return false;
      target.tabIndex = -1;
      target.focus({preventScroll:true});
      target.scrollIntoView({block:"nearest", behavior:"instant"});
      return true;
    }
  };
  const watch = new MutationObserver(updateCards);
  function teardown() {
    watch.disconnect();
    ++sequence;
    chosen?.removeAttribute("data-previewing");
    chosen = null;
    active?.destroy();
    active = null;
    if (key === "prompts.nai") delete mix.dataset.recipeView;
    if (key === "discover") {
      closeDiscoveryDialog();
      discovery.append(...discoveryChildren);
      left.remove(); center.remove(); detail.remove();
      detail.replaceChildren();
    }
    if (key === "characters") {
      character.remove();
      character.replaceChildren();
      results.querySelectorAll(".oc-preview").forEach(control => {
        control.setAttribute("aria-haspopup", "dialog");
        control.removeAttribute("aria-controls");
        control.title = text("查看角色资料","查看角色資料","View character");
      });
    }
  }
  function sync() {
    const view = document.body.dataset.appView;
    const isArchive = (view === "characters" || view === "prompts") && !archive.hidden;
    const next = !wide.matches ? null
      : isArchive ? (view === "prompts" && !filters.hidden ? "prompts.nai" : view)
      : view === "discover" && !discovery.hidden ? "discover" : null;
    if (next === key) return;
    teardown();
    key = next;
    if (!key) return;
    if (key === "discover") {
      left.append(discovery.querySelector(".discovery-hero"), $("#visualSearchPanel"), $("#discoverySettings"));
      center.append($("#discoverySearchForm"), $("#visualClusterPanel"), $("#discoveryStatus"), groups);
      discovery.append(left, center, detail);
      active = window.SodaColumns.mount({
        key, root:discovery, left, center, right:detail, widths:[245,310], min:[192,230],
        centerMin:490, collapse:"right", labels:[() => text("检索条件","檢索條件","Filters"),title]
      });
      watch.observe(groups, {childList:true});
    } else {
      const oc = key === "characters";
      if (oc) {
        archive.append(character);
        watch.observe(results, {childList:true});
      }
      if (key === "prompts.nai") window.SodaPromptLibrary.closeDetail();
      active = window.SodaColumns.mount({
        key, root:archive, left:archive.querySelector("aside"), center:archive.querySelector("main"),
        right:oc ? character : mix, widths:oc ? [212,315] : [225,310], min:[172,246],
        centerMin:oc ? 450 : 510, collapse:oc ? "right" : "left",
        labels:[() => text("分类与筛选","分類與篩選","Filters"),oc ? title : () => text("当前组合","目前組合","Selection")]
      });
    }
    updateCards();
  }
  const changes = new MutationObserver(sync);
  changes.observe(document.body, {attributes:true, attributeFilter:["data-app-view"]});
  for (const node of [archive,discovery,filters]) changes.observe(node, {attributes:true, attributeFilter:["hidden"]});
  wide.addEventListener("change", sync);
  sync();
})();
