(() => {
  "use strict";
  const host = document.querySelector("#archiveWorkspace");
  const grid = document.querySelector("#results");
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const key = item => item.source_id + "/" + item.external_id;
  let selection = [];
  let results = [];
  let inspected = null;
  const noteDrafts = new Map();
  const pendingMarks = new Set();
  let visualIndex = 0;
  const editionChoices = new Map();
  let dragged = "";
  const SLOT_DEFS = [
    {id:"prefix", label:"① 前缀 · 画风 / 质量", mode:"multi", empty:"空槽 · 点画风卡片「+ 前缀」填入"},
    {id:"body", label:"② 正文 · 场景 / 构图", mode:"single", empty:"空槽 · 点场景 / Wildcard 设为正文占位（单选替换）"},
    {id:"suffix", label:"③ 角色 / 服饰 / 修饰", mode:"multi", empty:"空槽 · 点角色 / 服饰 / 修饰卡片填入"},
    {id:"negative", label:"④ 负面词", mode:"multi", empty:"空槽 · 可将任意条目切到此槽"},
  ];
  let assemblyTrack = "comfyui";
  let naiCharCount = 1;
  let applyMode = (() => {
    try {
      const saved = localStorage.getItem("soda-library-apply-mode-v1");
      return saved === "replace" ? "replace" : "append";
    } catch { return "append"; }
  })();
  let naiSelection = [];
  function naiSlotDefs() {
    const chars = [];
    for (let i = 1; i <= naiCharCount; i++) {
      chars.push({id:"char_" + i, label:`Character ${i}`, mode:"multi", isChar:true, slotIndex:i, empty:`空槽 · 放入角色 ${i} 提示词或画师`});
    }
    return [
      {id:"base", label:"① Base 正面 · 画风 / 画师", mode:"multi", empty:"空槽 · 点 NAI 画风/配方「+ Base」填入"},
      ...chars,
      {id:"negative", label:"负面词 / UC", mode:"multi", empty:"空槽 · 独立负面 / UC 词条"},
    ];
  }
  function activeTrackDefs() {
    return assemblyTrack === "novelai" ? naiSlotDefs() : SLOT_DEFS;
  }
  function activeTrackList() {
    return assemblyTrack === "novelai" ? naiSelection : selection;
  }
  function itemTrackFor(item) {
    return (item && (isNaiSource(item.source_id) || item.model_family === "novelai")) ? "novelai" : "comfyui";
  }
  function defaultSlotFor(item, track = itemTrackFor(item)) {
    if (!item) return track === "novelai" ? "base" : "prefix";
    if (track === "novelai") {
      if (item.kind === "character_reference") return "char_1";
      return "base";
    }
    if (item.source_id === "soda-wildcards" || item.kind === "wildcard" || item.kind === "prompt") return "body";
    if (item.kind === "style") return "prefix";
    if (item.kind === "character_reference" || item.kind === "tag" || item.kind === "modifier") return "suffix";
    return "prefix";
  }
  function slotShortLabel(slotId) {
    if (slotId && slotId.startsWith("char_")) return "角色 " + slotId.slice(5);
    return ({prefix:"前缀", body:"正文", suffix:"修饰", negative:"负面", base:"Base"})[slotId] || "装配";
  }
  function cardMixLabel(item, selectedEntry) {
    const track = itemTrackFor(item);
    const slot = selectedEntry?.slot || defaultSlotFor(item, track);
    if (selectedEntry) return selectedEntry.enabled === false ? "○ " + slotShortLabel(slot) : "✓ " + slotShortLabel(slot);
    return slot === "body" ? "设为正文" : "+ " + slotShortLabel(slot);
  }
  function normalizeSelection(list, track = "comfyui") {
    const defs = track === "novelai" ? naiSlotDefs() : SLOT_DEFS;
    return (Array.isArray(list) ? list : []).map(item => ({
      ...item,
      slot: (item.slot && (defs.some(s => s.id === item.slot) || (track === "novelai" && /^char_[1-6]$/.test(item.slot))))
        ? item.slot : defaultSlotFor(item, track),
      enabled: item.enabled !== false,
    }));
  }
  try { selection = normalizeSelection(JSON.parse(localStorage.getItem("soda-library-selection-v1") || "[]"), "comfyui"); }
  catch { selection = []; }
  try {
    const rawNai = JSON.parse(localStorage.getItem("soda-library-nai-selection-v1") || "[]");
    const maxChar = (Array.isArray(rawNai) ? rawNai : []).reduce((m, item) => {
      const match = String(item?.slot || "").match(/^char_([1-6])$/);
      return match ? Math.max(m, Number(match[1])) : m;
    }, 1);
    naiCharCount = Math.max(1, maxChar);
    naiSelection = normalizeSelection(rawNai, "novelai");
  } catch { naiSelection = []; }
  const toolbar = document.createElement("div");
  toolbar.className = "library-toolbar";
  toolbar.innerHTML = '<label>卡片密度<select id="libraryDensity"><option value="compact">紧凑</option><option value="regular">适中</option></select></label><button type="button" id="libraryRefreshLocal">同步本地画风预览</button><span id="libraryLocalStatus" role="status"></span>';
  host.querySelector("main").prepend(toolbar);
  const tabs = document.createElement("div");
  tabs.className = "library-tabs";
  tabs.innerHTML = '<button type="button" data-library-kind="" aria-pressed="true">全部</button><button type="button" data-library-kind="style">画风</button><button type="button" data-library-kind="character_reference">角色</button><button type="button" data-library-kind="tag">服饰与标签</button><button type="button" data-library-kind="prompt">完整提示词</button><button type="button" data-library-kind="modifier">修饰词</button>';
  host.querySelector("main").prepend(tabs);
  const side = document.createElement("aside");
  side.className = "library-selection";
  side.innerHTML = '<div class="library-track-switch" role="tablist" aria-label="装配目标引擎"><button type="button" role="tab" data-assembly-track="comfyui" aria-selected="true">通用 / ComfyUI</button><button type="button" role="tab" data-assembly-track="novelai" aria-selected="false">NovelAI</button></div><div class="library-selection-head"><h2>提示词装配 <span id="librarySelectionCount"></span></h2><button type="button" id="libraryClearSelection" class="library-clear-btn" hidden>清空</button></div><div id="librarySelectionList" class="library-slot-board"></div><button type="button" id="libraryAddNaiChar" class="library-add-char-btn" hidden>+ 新增角色槽 (Character)</button><section class="library-compose"><h3>分槽合并预览</h3><label>目标语法<select id="librarySyntax"><option value="plain">原文</option><option value="novelai">NovelAI 权重</option><option value="sd">SD 权重</option></select></label><textarea id="libraryCombined" rows="5" aria-label="组合提示词" readonly></textarea><label class="sr-only">插入字段<select id="librarySlot"><option value="prefix">主题／风格</option><option value="body">正文</option><option value="negative">负面</option><option value="suffix">后缀／署名</option></select></label><div class="library-apply-mode" role="group" aria-label="写入方式"><span>写入方式</span><div class="library-apply-mode-btns"><button type="button" data-library-apply-mode="append" aria-pressed="true">追加</button><button type="button" data-library-apply-mode="replace" aria-pressed="false">替换</button></div></div><p id="libraryApplyHint" class="library-apply-hint"></p><button type="button" id="libraryApply" class="library-apply">按槽位应用到 ComfyUI 创作台</button></section><p id="libraryStatus" role="status" aria-live="polite"></p>';
  host.appendChild(side);
  const dialog = document.createElement("dialog");
  dialog.className = "library-image-dialog library-detail-modal";
  dialog.setAttribute("aria-labelledby", "libraryDetailTitle");
  dialog.innerHTML = '<section id="libraryDetail" class="library-detail" hidden></section>';
  document.body.appendChild(dialog);
  let detailTrigger = null;
  const find = selector => side.querySelector(selector) || dialog.querySelector(selector);
  const notice = text => {
    const modalStatus = dialog.open && dialog.querySelector("#libraryModalStatus");
    if (modalStatus) modalStatus.textContent = text;
    if (recipes.active) recipes.notify(text);
    else find("#libraryStatus").textContent = text;
  };
  const recipes = window.SodaNaiBrowser.create({host, toolbar, side, inspect: item => openDetail(item), sendRecipe, notice, closeModal: closeDetail});
  function save() {
    try {
      localStorage.setItem("soda-library-selection-v1", JSON.stringify(selection));
      localStorage.setItem("soda-library-nai-selection-v1", JSON.stringify(naiSelection));
    } catch { notice("组合暂存空间已满，请先复制提示词。"); }
  }
  /* @include library/selection.js */
  /* @include library/recipes.js */
  /* @include library/details.js */
  side.addEventListener("change", event => {
    if (event.target.id === "libraryEdition") {
      const itemKey = key(inspected);
      editionChoices.set(itemKey, event.target.value);
      const edition = editionFor(inspected);
      find("#libraryDetail pre").textContent = edition.text;
      const row = results.findIndex(item => key(item) === itemKey);
      const cardLabel = grid.querySelector(`[data-library-send="${row}"] [data-library-edition-name]`);
      if (cardLabel) cardLabel.textContent = edition.name;
      const selected = selection.find(item => key(item) === itemKey);
      if (selected) {
        selected.editionKey = edition.key;
        renderSelection();
      }
    }
    if (event.target.matches?.("[data-library-item-slot]")) {
      const list = activeTrackList();
      const defs = activeTrackDefs();
      const row = event.target.closest("[data-selection-key]");
      const item = row && list.find(entry => key(entry) === row.dataset.selectionKey);
      if (item) {
        const nextSlot = event.target.value;
        const def = defs.find(s => s.id === nextSlot);
        if (def?.mode === "single") {
          for (let i = list.length - 1; i >= 0; i--) {
            if (list[i] !== item && (list[i].slot || defaultSlotFor(list[i], assemblyTrack)) === nextSlot) {
              list.splice(i, 1);
            }
          }
        }
        item.slot = nextSlot;
        renderSelection();
      }
    }
    if (event.target.id === "librarySyntax") renderSelection();
  });
  side.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.hasAttribute("data-assembly-track")) {
      setAssemblyTrack(button.dataset.assemblyTrack);
      return;
    }
    if (button.hasAttribute("data-library-apply-mode")) {
      applyMode = button.dataset.libraryApplyMode === "replace" ? "replace" : "append";
      try { localStorage.setItem("soda-library-apply-mode-v1", applyMode); } catch {}
      updateApplyModeUI();
      return;
    }
    if (button.id === "libraryAddNaiChar") {
      if (naiCharCount < 6) {
        naiCharCount++;
        renderSelection();
      }
      return;
    }
    if (button.id === "libraryClearSelection") {
      activeTrackList().length = 0;
      renderSelection();
      notice("已清空当前引擎槽位");
      return;
    }
    const list = typeof activeTrackList === "function" ? activeTrackList() : (typeof selection !== "undefined" ? selection : []);
    const row = button.closest("[data-selection-key]");
    if (row) {
      const index = list.findIndex(item => key(item) === row.dataset.selectionKey);
      if (button.hasAttribute("data-library-toggle-enabled") && index >= 0) {
        list[index].enabled = list[index].enabled === false;
      }
      if (button.hasAttribute("data-library-remove") && index >= 0) list.splice(index,1);
      if (button.hasAttribute("data-library-move") && index > 0) {
        const slot = list[index].slot;
        let prev = index - 1;
        while (prev >= 0 && slot && list[prev].slot !== slot) prev--;
        if (prev >= 0) list.splice(prev, 0, list.splice(index, 1)[0]);
      }
      renderSelection();
    }
    if (button.hasAttribute("data-library-enlarge")) enlarge();
    if (button.hasAttribute("data-library-shot")) {
      const count = inspected.visuals.length;
      visualIndex = (visualIndex + Number(button.dataset.libraryShot) + count) % count;
      const shot = inspected.visuals[visualIndex];
      const img = find("#libraryDetail img");
      if (img) {
        img.src = shot.original_url || shot.thumbnail_url;
        if (img.dataset) img.dataset.fallback = shot.thumbnail_url || "";
      }
      find("[data-library-shot-count]").textContent = (visualIndex + 1) + " / " + count;
      const link = find("[data-library-original-link]");
      if (link) link.href = shot.original_url || shot.thumbnail_url || "";
      const caption = find("[data-library-shot-family]");
      if (caption) {
        const family = inspected.metadata?.image_refs?.[visualIndex]?.model_family;
        caption.textContent = familyNames[family] || family || "";
        caption.hidden = !caption.textContent;
      }
    }
    if (button.hasAttribute("data-library-copy")) navigator.clipboard.writeText(editionFor(inspected)?.text || inspected.content).catch(error => notice(error.message));
    if (button.hasAttribute("data-library-send-edition")) await sendEdition(editionFor(inspected), button);
    if (button.hasAttribute("data-library-nai")) await sendRecipe(inspected, button, find("#libraryDetail"));
    if (button.hasAttribute("data-library-favorite") || button.hasAttribute("data-library-note")) {
      await saveInspectedMark(button.hasAttribute("data-library-note"));
    }
    if (button.id === "libraryApply") {
      const isNaiTrack = typeof assemblyTrack === "string" && assemblyTrack === "novelai";
      const trackItems = (typeof activeTrackList === "function" ? activeTrackList() : selection).filter(item => item.enabled !== false);
      if (isNaiTrack) {
        if (!trackItems.length) return;
        const syntax = find("#librarySyntax").value;
        const baseItems = trackItems.filter(item => (item.slot || "base") === "base");
        const negItems = trackItems.filter(item => item.slot === "negative");
        const charItems = trackItems.filter(item => String(item.slot || "").startsWith("char_"));
        const mix = baseItems.some(item => isNaiSource(item.source_id))
          ? combineRecipes(baseItems, syntax)
          : {content: baseItems.length ? combined(baseItems) : "", metadata: {character_artist_strings: []}};
        for (const item of charItems) {
          const slotNum = Number(String(item.slot).slice(5)) || 1;
          const text = combined([item]);
          if (text) mix.metadata.character_artist_strings.push({slot: slotNum, artist_string: text});
        }
        const negText = negItems.length ? combined(negItems) : "";
        button.disabled = true;
        try {
          const replaceAll = applyMode === "replace";
          const ok = await window.SodaWorkbench.applyPromptFields("novelai", recipe => {
            if (!replaceAll) {
              const updates = recipeUpdates(recipe, mix, {});
              if (negText) updates.negative = appendStyle(recipe.negative, negText);
              return updates;
            }
            const updates = {};
            const base = mix.source_id === "nai-korean" ? mix.metadata?.artist_string : mix.content;
            if (base) updates.body = base;
            if (mix.metadata?.character_artist_strings?.length) {
              const characters = [...recipe.characters];
              for (const {slot, artist_string: style} of [...mix.metadata.character_artist_strings].sort((a, b) => a.slot - b.slot)) {
                while (characters.length < slot) {
                  const number = characters.length + 1;
                  characters.push({id:`char-${number}`, name:`角色 ${number}`, prompt:"", uc:"", x:0.5, y:0.5});
                }
                characters[slot - 1] = {...characters[slot - 1], prompt: style};
              }
              updates.characters = characters;
            }
            if (negText) updates.negative = negText;
            return updates;
          }, {manualBody:false, notice: replaceAll ? "已按分栏替换到 NovelAI 创作台。" : "已按分栏追加到 NovelAI 创作台。"});
          if (ok) await Promise.all(trackItems.filter(item => isNaiSource(item.source_id)).map(item => recipes.history.record(item)));
        } catch (error) { notice(error.message); }
        finally { button.disabled = false; }
        return;
      }
      if (trackItems.length && trackItems.every(item => item.model_family === "novelai" && isNaiSource(item.source_id))) {
        await applyRecipeMix(button);
        return;
      }
      if (trackItems.some(item => item.metadata?.character_artist_strings?.length)) {
        notice("含角色画师的配方请切到 NovelAI 装配模式，以保留角色栏。");
        return;
      }
      const hasTypedSlots = typeof SLOT_DEFS !== "undefined" && trackItems.some(item => item.slot);
      if (hasTypedSlots) {
        const fields = {};
        for (const def of SLOT_DEFS) {
          const items = trackItems.filter(item => (item.slot || defaultSlotFor(item, "comfyui")) === def.id);
          if (items.length) fields[def.id] = combined(items);
        }
        const manualBody = Boolean(fields.body && trackItems.some(item => (item.slot || defaultSlotFor(item, "comfyui")) === "body" && item.source_id === "soda-wildcards"));
        const replaceAll = applyMode === "replace";
        if (!window.SodaWorkbench) return notice("创作台正在载入，请稍后重试。");
        button.disabled = true;
        try {
          await window.SodaWorkbench.applySlots(fields, {engine:"comfyui", manualBody, replace:replaceAll, replaceBody:replaceAll || manualBody});
        } catch (error) { notice(error.message); }
        finally { button.disabled = false; }
        return;
      }
      const slot = find("#librarySlot").value;
      const manualBody = slot === "body" && selection.some(item => item.source_id === "soda-wildcards");
      if (window.SodaWorkbench) await window.SodaWorkbench.applySlots({[slot]:combined()}, {manualBody});
      else notice("创作台正在载入，请稍后重试。");
    }
  });
  side.addEventListener("dragstart", event => {
    if (!event.target.matches(".library-drag")) return;
    dragged = event.target.closest("[data-selection-key]").dataset.selectionKey;
    event.dataTransfer.setData("text/plain",dragged);
  });
  side.addEventListener("dragover", event => { if (dragged && event.target.closest("[data-selection-key]")) event.preventDefault(); });
  side.addEventListener("drop", event => {
    const row = event.target.closest("[data-selection-key]");
    if (!row || !dragged) return;
    event.preventDefault();
    const list = activeTrackList();
    const from = list.findIndex(item => key(item) === dragged);
    const to = list.findIndex(item => key(item) === row.dataset.selectionKey);
    if (from >= 0 && to >= 0 && list[from].slot === list[to].slot) list.splice(to,0,list.splice(from,1)[0]);
    dragged = ""; renderSelection();
  });
  side.addEventListener("dragend", () => { dragged = ""; });
  dialog.addEventListener("input", event => {
    if (event.target.id === "libraryNote" && inspected) {
      const id = key(inspected);
      if (!pendingMarks.has(id) && event.target.value === (inspected.user_note || "")) noteDrafts.delete(id);
      else noteDrafts.set(id, event.target.value);
      notice("");
    }
  });
  dialog.addEventListener("change", event => {
    if (event.target.id === "libraryEdition" && inspected) {
      const itemKey = key(inspected);
      editionChoices.set(itemKey, event.target.value);
      const edition = editionFor(inspected);
      find("#libraryDetail pre").textContent = edition.text;
      const row = results.findIndex(item => key(item) === itemKey);
      const cardLabel = grid.querySelector(`[data-library-send="${row}"] [data-library-edition-name]`);
      if (cardLabel) cardLabel.textContent = edition.name;
      const selected = selection.find(item => key(item) === itemKey);
      if (selected) {
        selected.editionKey = edition.key;
        renderSelection();
      }
    }
  });
  dialog.addEventListener("click", async event => {
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
        closeDetail();
      }
      return;
    }
    if (event.target.closest("[data-library-zoom], [data-library-zoom-btn]")) {
      dialog.querySelector(".library-modal-stage-viewport")?.classList.toggle("is-zoomed");
      return;
    }
    const button = event.target.closest("button");
    if (!button) return;
    if (button.id === "libraryImageClose") { closeDetail(); return; }
    if (button.hasAttribute("data-library-item-step") && inspected) {
      const pos = results.findIndex(entry => key(entry) === key(inspected));
      const next = results[pos + Number(button.dataset.libraryItemStep)];
      if (next) openDetail(next, detailTrigger);
      return;
    }
    if (button.hasAttribute("data-library-toggle-mix") && inspected) {
      const res = toggleSelectionItem(inspected);
      const label = slotShortLabel(res.slot);
      notice(res.action === "replaced" ? `已替换「${label}」槽占位` : res.action === "added" ? `已放入「${label}」槽` : `已从「${label}」槽移除`);
      return;
    }
    if (button.hasAttribute("data-library-shot") && inspected?.visuals?.length) {
      const count = inspected.visuals.length;
      visualIndex = (visualIndex + Number(button.dataset.libraryShot) + count) % count;
      const shot = inspected.visuals[visualIndex];
      const img = find("#libraryDetail img");
      if (img) {
        img.src = shot.original_url || shot.thumbnail_url;
        img.dataset.fallback = shot.thumbnail_url || "";
      }
      const counter = find("[data-library-shot-count]");
      if (counter) counter.textContent = (visualIndex + 1) + " / " + count;
      const link = find("[data-library-original-link]");
      if (link) link.href = shot.original_url || shot.thumbnail_url || "";
      const caption = find("[data-library-shot-family]");
      if (caption) {
        const family = inspected.metadata?.image_refs?.[visualIndex]?.model_family;
        caption.textContent = familyNames[family] || family || "";
        caption.hidden = !caption.textContent;
      }
      return;
    }
    if (button.hasAttribute("data-library-copy") && inspected) {
      navigator.clipboard.writeText(editionFor(inspected)?.text || inspected.content)
        .then(() => notice("已复制原文"))
        .catch(error => notice(error.message));
      return;
    }
    if (button.hasAttribute("data-library-send-edition") && inspected) {
      await sendEdition(editionFor(inspected), button);
      return;
    }
    if (button.hasAttribute("data-library-nai") && inspected) {
      await sendRecipe(inspected, button, find("#libraryDetail"));
      return;
    }
    if ((button.hasAttribute("data-library-favorite") || button.hasAttribute("data-library-note")) && inspected) {
      await saveInspectedMark(button.hasAttribute("data-library-note"));
    }
  });
  dialog.addEventListener("cancel", event => { event.preventDefault(); closeDetail(); });
  dialog.addEventListener("keydown", event => {
    if (!dialog.open || !inspected) return;
    if (event.target.matches?.("input, textarea, select")) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const delta = event.key === "ArrowLeft" ? -1 : 1;
      const pos = results.findIndex(entry => key(entry) === key(inspected));
      const next = results[pos + delta];
      if (next) openDetail(next, detailTrigger);
    }
  });
  toolbar.querySelector("#libraryDensity").addEventListener("change", event => { grid.dataset.density = event.target.value; localStorage.setItem("soda-library-density",event.target.value); });
  grid.dataset.density = localStorage.getItem("soda-library-density") || "compact";
  toolbar.querySelector("#libraryDensity").value = grid.dataset.density;
  toolbar.querySelector("#libraryRefreshLocal").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { const result = await request("/api/local-styles/sync"); toolbar.querySelector("#libraryLocalStatus").textContent = "已同步 " + result.entries + " 条"; await window.loadPromptHubStats(); document.querySelector("#searchButton").click(); }
    catch(error) { toolbar.querySelector("#libraryLocalStatus").textContent = error.message; }
    finally { button.disabled = false; }
  });
  renderSelection();
  window.SodaPromptLibrary = {render, editions, defaultEdition, sendEdition, fillSodaLines, setAssemblyTrack,
    history:recipes.history, setRecipeMode:recipes.setRecipeMode, closeDetail:() => { closeDetail(); recipes.close(); }};
})();
