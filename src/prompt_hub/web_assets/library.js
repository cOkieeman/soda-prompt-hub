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
  function combined() {
    const items = arguments[0] || selection;
    const active = items.filter(item => item.enabled !== false);
    const syntax = find("#librarySyntax").value;
    if (active.some(item => item.model_family === "novelai" && isNaiSource(item.source_id))) {
      const recipe = combineRecipes(active, syntax);
      return [recipe.content, ...recipe.metadata.character_artist_strings.map(
        role => "Character " + role.slot + "\n" + role.artist_string)].filter(Boolean).join("\n\n");
    }
    return active.map(item => {
      const weight = Number(item.weight ?? 1);
      const content = editions(item).find(edition => edition.key === item.editionKey)?.text || item.content;
      if (weight === 1 || syntax === "plain") return content;
      return syntax === "novelai" ? weight + "::" + content + "::" : "(" + content + ":" + weight + ")";
    }).join("\n\n");
  }
  function renderSelection() {
    const isNaiTrack = assemblyTrack === "novelai";
    const list = activeTrackList();
    const defs = activeTrackDefs();
    const activeItems = list.filter(item => item.enabled !== false);
    recipes.count(naiSelection.filter(item => item.enabled !== false).length);
    side.querySelectorAll("[data-assembly-track]").forEach(btn => btn.setAttribute("aria-selected", String(btn.dataset.assemblyTrack === assemblyTrack)));
    const syntax = find("#librarySyntax");
    syntax.querySelector('option[value="sd"]').disabled = isNaiTrack;
    syntax.querySelector('option[value="novelai"]').disabled = !isNaiTrack;
    if (isNaiTrack && syntax.value === "sd") syntax.value = "novelai";
    if (!isNaiTrack && syntax.value === "novelai") syntax.value = "plain";
    find("#libraryApply").textContent = isNaiTrack ? "按分栏发到 NovelAI 创作台" : "按槽位发到 ComfyUI 创作台";
    const occupiedSlots = defs.filter(slot => activeItems.some(item => (item.slot || defaultSlotFor(item, assemblyTrack)) === slot.id));
    find("#librarySelectionCount").textContent = occupiedSlots.length ? `${occupiedSlots.length} 槽 · ${activeItems.length} 项` : "0";
    const clearBtn = find("#libraryClearSelection");
    if (clearBtn) clearBtn.hidden = !list.length;
    const addCharBtn = find("#libraryAddNaiChar");
    if (addCharBtn) addCharBtn.hidden = !isNaiTrack || naiCharCount >= 6;
    const syntaxPlain = syntax.value === "plain";
    find("#librarySelectionList").innerHTML = defs.map(slot => {
      const rows = list.filter(item => (item.slot || defaultSlotFor(item, assemblyTrack)) === slot.id);
      const enabledCount = rows.filter(item => item.enabled !== false).length;
      const occupied = enabledCount > 0;
      const badge = occupied
        ? (slot.mode === "single" ? '<span class="library-slot-badge is-occupied">已占位</span>' : `<span class="library-slot-badge is-occupied">已选 ${enabledCount}</span>`)
        : '<span class="library-slot-badge">空槽</span>';
      const body = rows.length
        ? rows.map((item, idx) => {
            const on = item.enabled !== false;
            const slotOpts = defs.map(s => `<option value="${s.id}"${s.id === slot.id ? ' selected' : ''}>${escape(slotShortLabel(s.id))}</option>`).join("");
            return `<div class="library-selection-row${on ? '' : ' is-muted'}" data-selection-key="${escape(key(item))}">
              <button type="button" class="library-slot-toggle" data-library-toggle-enabled aria-pressed="${on}" title="${on ? '点击暂不启用' : '点击启用'}">${on ? '✓' : '○'}</button>
              <div class="library-selection-meta">
                <span class="library-selection-title" title="${escape(item.title)}">${escape(item.title)}</span>
                <div class="library-selection-controls">
                  <select class="library-slot-move" data-library-item-slot aria-label="目标槽位">${slotOpts}</select>
                  ${slot.mode === "multi" ? `<input type="number" min="0" max="20" step="0.05" value="${Number(item.weight ?? 1)}" data-library-weight aria-label="${escape(item.title)} 权重"${syntaxPlain ? ' disabled' : ''}>` : ''}
                  ${rows.length > 1 ? `<button type="button" data-library-move="-1" aria-label="上移"${!idx ? ' disabled' : ''}>↑</button>` : ''}
                  <button type="button" data-library-remove aria-label="移除">×</button>
                </div>
              </div>
            </div>`;
          }).join("")
        : `<p class="library-slot-empty">${escape(slot.empty)}</p>`;
      const compactEmpty = slot.id === "negative" && !rows.length;
      return `<section class="library-slot-card${occupied ? ' is-occupied' : ''}${compactEmpty ? ' is-compact-empty' : ''}" data-slot-card="${slot.id}">
        <header class="library-slot-head"><strong>${escape(slot.label)}</strong>${badge}</header>
        <div class="library-slot-body">${body}</div>
      </section>`;
    }).join("");
    updatePreview();
    find("#libraryApply").disabled = !activeItems.length;
    grid.querySelectorAll("[data-library-key]").forEach(card => {
      const item = results.find(row => key(row) === card.dataset.libraryKey);
      const trackList = item && itemTrackFor(item) === "novelai" ? naiSelection : selection;
      const entry = trackList.find(row => key(row) === card.dataset.libraryKey);
      const selected = Boolean(entry);
      card.setAttribute("aria-pressed", String(selected && entry.enabled !== false));
      const mixBtn = card.querySelector("[data-library-index]");
      if (mixBtn && item) {
        mixBtn.setAttribute("aria-pressed", String(selected && entry.enabled !== false));
        mixBtn.textContent = cardMixLabel(item, entry);
      }
    });
    const modalMix = dialog.querySelector("[data-library-toggle-mix]");
    if (modalMix && inspected) {
      const track = itemTrackFor(inspected);
      const trackList = track === "novelai" ? naiSelection : selection;
      const entry = trackList.find(item => key(item) === key(inspected));
      const targetSlot = entry?.slot || defaultSlotFor(inspected, track);
      modalMix.setAttribute("aria-pressed", String(Boolean(entry)));
      modalMix.textContent = entry
        ? `✓ 已在「${slotShortLabel(targetSlot)}」槽`
        : (targetSlot === "body" ? "设为「正文」占位" : `+ 放入「${slotShortLabel(targetSlot)}」槽`);
    }
    save();
  }
  function updateApplyModeUI() {
    side.querySelectorAll("[data-library-apply-mode]").forEach(btn => {
      btn.setAttribute("aria-pressed", String(btn.dataset.libraryApplyMode === applyMode));
    });
    const hint = find("#libraryApplyHint");
    if (!hint) return;
    const active = activeTrackList().filter(item => item.enabled !== false);
    if (!active.length) {
      hint.textContent = applyMode === "replace"
        ? "替换模式：将覆盖创作台对应槽位的现有内容。"
        : "追加模式：保留创作台现有词，在末尾追加（Soda-Wildcards 正文除外）。";
      return;
    }
    const defs = activeTrackDefs();
    const occupied = defs.filter(slot => active.some(item => (item.slot || defaultSlotFor(item, assemblyTrack)) === slot.id));
    if (assemblyTrack === "novelai") {
      const labels = occupied.map(s => slotShortLabel(s.id)).join(" / ");
      hint.textContent = applyMode === "replace"
        ? `将替换 NovelAI 创作台的：${labels}`
        : `将追加到 NovelAI 创作台的：${labels}`;
      return;
    }
    if (applyMode === "replace") {
      hint.textContent = `将替换 ComfyUI 创作台的：${occupied.map(s => slotShortLabel(s.id)).join(" / ")}`;
      return;
    }
    const hasWildcardBody = active.some(item => (item.slot || defaultSlotFor(item, "comfyui")) === "body" && item.source_id === "soda-wildcards");
    const replacedLabels = hasWildcardBody ? ["正文"] : [];
    const appendedLabels = occupied.filter(s => !(hasWildcardBody && s.id === "body")).map(s => slotShortLabel(s.id));
    const parts = [];
    if (replacedLabels.length) parts.push(`替换${replacedLabels.join("/")}`);
    if (appendedLabels.length) parts.push(`追加${appendedLabels.join("/")}`);
    hint.textContent = parts.length ? `点击后将：${parts.join("，")}` : "";
  }
  function updatePreview() {
    const active = activeTrackList().filter(item => item.enabled !== false);
    find("#libraryCombined").value = activeTrackDefs().map(slot => {
      const items = active.filter(item => (item.slot || defaultSlotFor(item, assemblyTrack)) === slot.id);
      return items.length ? `[${slot.label}]\n${combined(items)}` : "";
    }).filter(Boolean).join("\n\n");
    updateApplyModeUI();
  }
  function setAssemblyTrack(track) {
    if (!track || (track !== "comfyui" && track !== "novelai") || track === assemblyTrack) return;
    assemblyTrack = track;
    renderSelection();
  }
  function toggleSelectionItem(item) {
    const track = itemTrackFor(item);
    const switched = track !== assemblyTrack;
    if (switched) assemblyTrack = track;
    const list = activeTrackList();
    const defs = activeTrackDefs();
    const itemKey = key(item);
    const existingIndex = list.findIndex(selected => key(selected) === itemKey);
    if (existingIndex >= 0) {
      const removed = list.splice(existingIndex, 1)[0];
      renderSelection();
      return {action:"removed", slot:removed.slot || defaultSlotFor(item, track), track, switched};
    }
    const slot = defaultSlotFor(item, track);
    const def = defs.find(s => s.id === slot);
    let replaced = false;
    if (def?.mode === "single") {
      const prevIdx = list.findIndex(selected => (selected.slot || defaultSlotFor(selected, track)) === slot);
      if (prevIdx >= 0) {
        list.splice(prevIdx, 1);
        replaced = true;
      }
    }
    list.push({...item, weight:1, editionKey:editionFor(item)?.key, slot, enabled:true});
    renderSelection();
    return {action:replaced ? "replaced" : "added", slot, track, switched};
  }
  const familyNames = {anima:"Anima", krea2:"Krea2", moss:"MOSS"};
  function editions(item) {
    if (item.source_id !== "soda-wildcards") return [];
    const compiled = item.metadata?.compiled || {};
    return Object.entries(compiled).flatMap(([family, variants]) =>
      ["flex", "wide_21x9"].filter(variant => variants?.[variant]).map(variant => ({
        key: family + "/" + variant, family, text: variants[variant],
        name: (familyNames[family] || family) + " · " + (variant === "flex" ? (window.t?.("通用画幅") || "通用画幅") : "21:9"),
      }))
    );
  }
  function defaultEdition(available) {
    const recipe = window.SodaStudio?.current().project?.studio;
    const family = recipe?.backend === "comfyui" && recipe.wildcard_v2?.family;
    return available.find(edition => edition.family === family)
      || available.find(edition => edition.family === "krea2") || available[0];
  }
  function editionFor(item, available = editions(item)) {
    if (!available.length) return undefined;
    const itemKey = key(item);
    const selected = selection.find(entry => key(entry) === itemKey);
    const choice = editionChoices.get(itemKey) || selected?.editionKey;
    return available.find(edition => edition.key === choice)
      || (selected && available.find(edition => edition.text === item.content))
      || defaultEdition(available);
  }
  async function sendEdition(edition, button, onError = notice) {
    if (!edition || button.disabled) return;
    button.disabled = true;
    try {
      await window.SodaWorkbench.applySlots({body:edition.text}, {engine:"comfyui", replace:true, manualBody:true});
    } catch (error) { onError(error.message); }
    finally { button.disabled = false; }
  }
  function fillSodaLines(select, facets, selected) {
    select.replaceChildren(new Option(window.t?.("全部主线") || "全部主线", ""));
    for (const line of facets.lines) {
      const group = document.createElement("optgroup");
      group.label = facets.labels[line] || line;
      group.append(new Option(group.label, line));
      for (const key of facets.categories.filter(key => key.startsWith(line + "/"))) {
        group.append(new Option(facets.labels[key] || key, key));
      }
      select.append(group);
    }
    select.value = Array.from(select.options).some(option => option.value === selected) ? selected : "";
  }
  function recipeParameters(item) {
    const meta = item.metadata;
    return [
      ["negative", "替换 UC 并关闭原 UC 预设", item.negative_content],
      ["steps", "步数", meta.steps, Number.isInteger(meta.steps) && meta.steps > 0 && meta.steps <= 200],
      ["sampler", "采样器", meta.sampler],
      ["cfg", "CFG", meta.scale, Number.isFinite(meta.scale) && meta.scale >= 0 && meta.scale <= 30],
      ["noise_schedule", "噪声调度", meta.noise_schedule],
      ["cfg_rescale", "CFG Rescale", meta.cfg_rescale, Number.isFinite(meta.cfg_rescale) && meta.cfg_rescale >= 0 && meta.cfg_rescale <= 1],
    ].filter(([, , value]) => value != null && value !== "").map(([key, label, value, valid = true]) => {
      if (key === "sampler" || key === "noise_schedule") {
        valid = Array.from(document.querySelector(`select[data-recipe="${key}"]`).options).some(option => option.value === value);
      }
      return {key, label, value, valid};
    });
  }
  function recipeBadge(item) {
    const {steps, is_low_step_style: low, character_artist_strings: roles} = item.metadata;
    const badges = [];
    if (steps) {
      const sample = item.source_id === "nai-korean" ? "<span>样图</span> " : "";
      badges.push(sample + (low ? "<b>低步数</b> " : "") + escape(steps) + " <span>步</span>");
    }
    if (item.negative_content) badges.push("<span>独立 UC</span>");
    if (roles?.length) badges.push("<span>含角色画师</span>");
    return badges.join(" · ");
  }
  function recipeControls(item) {
    const meta = item.metadata;
    const options = recipeParameters(item).map(({key, label, value, valid}) =>
      `<label class="nai-check"><input type="checkbox" data-nai-sync="${key}" ${valid ? "" : "disabled"}>
        <span>${escape(label)}</span>${key === "negative" ? "" : `<code>${escape(value)}</code>`}
        ${valid ? "" : "<span>仅供查看</span>"}</label>`
    ).join("");
    const roles = (meta.character_artist_strings || []).map(role =>
      `<details><summary>Character ${escape(role.slot)}</summary><pre data-i18n-ignore>${escape(role.artist_string)}</pre></details>`
    ).join("");
    return `<section class="library-nai">
      <div class="nai-badges">${recipeBadge(item)}</div>
      <small data-i18n-ignore>${escape(meta.source_model)}</small>
      ${roles ? "<span>角色画师追加到对应角色栏。</span>" + roles : ""}
      ${options ? '<fieldset><legend>同步到草稿（可选）</legend>' + options + '</fieldset>' : ""}
      <small>质量词和 UC 会影响 NAI5 画风。未勾选的设置保持不变。</small>
      <button class="library-apply" type="button" data-library-nai>应用到 NovelAI 创作台</button>
    </section>`;
  }
  function appendStyle(existing, style) {
    const current = (existing || "").trimEnd();
    if (!current) return style;
    if (current === style || current.endsWith("\n" + style)) return current;
    return current + (current.endsWith(",") ? "\n" : ",\n") + style;
  }
  function recipeUpdates(recipe, item, parameters) {
    const meta = item.metadata;
    const updates = {...parameters};
    const base = item.source_id === "nai-korean" ? meta.artist_string : item.content;
    if (base) updates.body = appendStyle(recipe.body, base);
    if (meta.character_artist_strings?.length) {
      const characters = [...recipe.characters];
      const roles = [...meta.character_artist_strings].sort((a, b) => a.slot - b.slot);
      for (const {slot, artist_string: style} of roles) {
        if (!Number.isInteger(slot) || slot < 1 || slot > 6) throw Error("角色编号须为 1 至 6。");
        while (characters.length < slot) {
          const number = characters.length + 1;
          characters.push({id:crypto.randomUUID(), name:"Character " + number, prompt:"", negative:"",
            enabled:number === slot, x:.5, y:.5});
        }
        const previous = characters[slot - 1];
        characters[slot - 1] = {...previous, prompt:appendStyle(previous.prompt, style)};
      }
      updates.characters = characters;
    }
    return updates;
  }
  function combineRecipes(items, syntax) {
    const styles = new Map();
    function add(slot, text, weight) {
      if (!text) return;
      const style = syntax === "novelai" && weight !== 1 ? weight + "::" + text + "::" : text;
      styles.set(slot, appendStyle(styles.get(slot), style));
    }
    for (const item of items) {
      const weight = Number(item.weight ?? 1);
      add(0, item.source_id === "nai-korean" ? item.metadata.artist_string : item.content, weight);
      for (const role of item.metadata?.character_artist_strings || []) add(role.slot, role.artist_string, weight);
    }
    const characters = Array.from(styles, ([slot, artist_string]) => ({slot, artist_string})).filter(role => role.slot);
    return {content:styles.get(0) || "", metadata:{character_artist_strings:characters}};
  }
  async function applyRecipeMix(button) {
    if (button.disabled) return;
    const items = selection.slice();
    const mix = combineRecipes(items,find("#librarySyntax").value);
    button.disabled = true;
    try {
      const ok = await window.SodaWorkbench.applyPromptFields("novelai", recipe => recipeUpdates(recipe, mix, {}),
        {manualBody:false, notice:"已追加画风组合，保留现有 UC 和参数。"});
      if (ok) await Promise.all(items.map(item => recipes.history.record(item)));
    } catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  }
  async function sendRecipe(item, button, detail, review = false) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const parameters = {};
      if (detail) {
        for (const {key, value, valid} of recipeParameters(item)) {
          if (valid && detail.querySelector(`[data-nai-sync="${key}"]`).checked) parameters[key] = value;
        }
      }
      const t = text => window.promptHubI18n?.t(text) || text;
      const sample = item.source_id === "nai-korean" ? t("样图") + " " : "";
      const low = item.metadata.is_low_step_style ? ` · ${sample}${t("低步数")} ${item.metadata.steps} ${t("步")}` : "";
      const status = t("已应用画风") + low + " · " + t("质量词和 UC 会影响 NAI5 画风。未勾选的设置保持不变。");
      const applied = await window.SodaWorkbench.applyPromptFields("novelai", recipe => recipeUpdates(recipe, item, parameters),
        {manualBody:false, notice:status, review});
      if (applied) void window.SodaPromptLibrary?.history.record(item);
    } catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  }
  function inspect(item) {
    const available = editions(item);
    if (inspected !== item) {
      visualIndex = 0;
    }
    inspected = item;
    const detail = find("#libraryDetail");
    detail.hidden = false;
    const visual = item.visuals?.[visualIndex];
    const selectedEntry = (itemTrackFor(item) === "novelai" ? naiSelection : selection)
      .find(selected => key(selected) === key(item));
    const inMix = Boolean(selectedEntry);
    const targetSlot = selectedEntry?.slot || (typeof defaultSlotFor === "function" ? defaultSlotFor(item) : "prefix");
    const targetSlotName = typeof slotShortLabel === "function" ? slotShortLabel(targetSlot) : "组合";
    const mixButtonLabel = inMix
      ? `✓ 已在「${targetSlotName}」槽`
      : (targetSlot === "body" ? "设为「正文」占位" : `+ 放入「${targetSlotName}」槽`);
    const itemPos = results.findIndex(entry => key(entry) === key(item));
    const canStep = results.length > 1 && itemPos >= 0;
    const stageHtml = visual
      ? '<div class="library-modal-stage"><div class="library-modal-stage-viewport"><img src="' + escape(visual.original_url || visual.thumbnail_url) + '" data-fallback="' + escape(visual.thumbnail_url || "") + '" alt="' + escape(item.title) + '" data-library-zoom></div><div class="library-modal-stage-bar">' + (item.visuals.length > 1 ? '<div class="library-shot-nav"><button type="button" data-library-shot="-1">← 上一张</button><span data-library-shot-count>' + String(visualIndex + 1) + ' / ' + item.visuals.length + '</span><button type="button" data-library-shot="1">下一张 →</button></div>' : '') + '<span class="library-shot-family" data-library-shot-family hidden></span><div class="library-stage-tools"><button type="button" data-library-zoom-btn>放大 / 还原</button><a class="library-original-link" data-library-original-link href="' + escape(visual.original_url || visual.thumbnail_url) + '" target="_blank" rel="noreferrer">原图 ↗</a></div></div></div>'
      : '';
    detail.innerHTML = stageHtml + '<div class="library-modal-info"><header class="library-modal-head"><div class="library-modal-head-copy"><h3 id="libraryDetailTitle">' + escape(item.title) + '</h3><p class="library-modal-meta">' + escape(item.source_name || item.source_id) + ' · ' + escape(item.model_family || "未标注模型") + '</p></div><div class="library-modal-head-actions">' + (canStep ? '<button type="button" data-library-item-step="-1" title="上一条"' + (itemPos <= 0 ? ' disabled' : '') + '>←</button><button type="button" data-library-item-step="1" title="下一条"' + (itemPos >= results.length - 1 ? ' disabled' : '') + '>→</button>' : '') + '<button type="button" id="libraryImageClose" class="library-modal-close" aria-label="关闭">✕</button></div></header><div class="library-modal-body"><div class="library-modal-actions"><button type="button" data-library-toggle-mix aria-pressed="' + String(inMix) + '">' + escape(mixButtonLabel) + '</button><button type="button" data-library-favorite>' + (item.favorite ? "已收藏" : "收藏") + '</button><button type="button" data-library-copy>复制原文</button></div><pre>' + escape(item.content) + '</pre><details data-library-negative><summary>负面与来源记录</summary><pre>' + escape(item.negative_content || "") + '</pre><p>' + escape(item.category || "") + '</p>' + (item.source_url ? '<a href="' + escape(item.source_url) + '" target="_blank" rel="noreferrer">查看来源</a>' : '') + '</details><label class="library-note-field">备注<textarea id="libraryNote" maxlength="1200" rows="3"></textarea></label><div class="library-note-actions"><button type="button" data-library-note>保存备注</button><span id="libraryModalStatus" class="library-modal-status" role="status" aria-live="polite"></span></div></div></div>';
    if (detail.dataset) detail.dataset.hasVisual = String(Boolean(visual));
    const stageImg = detail.querySelector?.(".library-modal-stage img");
    if (stageImg) {
      stageImg.addEventListener("error", () => {
        if (stageImg.dataset.fallback && stageImg.src !== stageImg.dataset.fallback) {
          stageImg.src = stageImg.dataset.fallback;
          stageImg.dataset.fallback = "";
        }
      });
    }
    find("#libraryNote").value = noteDrafts.get(key(item)) ?? item.user_note ?? "";
    updateMarkButtons();
    if (item.model_family === "novelai" && isNaiSource(item.source_id)) {
      const prompt = detail.querySelector("pre");
      prompt.insertAdjacentHTML("beforebegin", recipeControls(item));
      recipes.setupDetail(item, detail);
      if (item.metadata.raw_prompt) {
        prompt.insertAdjacentHTML("afterend", '<details><summary>原始提示词</summary><pre data-i18n-ignore>' + escape(item.metadata.raw_prompt) + '</pre></details>');
      }
    }
    if (available.length) {
      const metadata = item.metadata;
      const prompt = detail.querySelector("pre");
      const families = Object.keys(metadata.compiled).map(family => familyNames[family] || family);
      const metaLine = detail.querySelector(".library-modal-meta");
      if (metaLine) metaLine.textContent = [item.source_name || item.source_id, families.join(" / ")].join(" · ");
      const previewFamily = metadata.image_refs?.[visualIndex]?.model_family;
      const caption = detail.querySelector("[data-library-shot-family]");
      if (caption && visual && metadata.image_refs?.length) {
        caption.textContent = familyNames[previewFamily] || previewFamily || "";
        caption.hidden = !caption.textContent;
      }
      const info = document.createElement("p");
      info.className = "library-edition-info";
      info.textContent = [metadata.line_label || metadata.line, metadata.subline_label || metadata.subline,
        metadata.aspect_hint, metadata.verify_criteria].filter(Boolean).join(" · ");
      const label = document.createElement("label");
      label.className = "library-edition-field";
      label.textContent = "模型与画幅";
      const select = document.createElement("select");
      select.id = "libraryEdition";
      select.append(...available.map(edition => new Option(edition.name, edition.key)));
      const edition = editionFor(item, available);
      select.value = edition.key;
      label.append(select);
      const send = document.createElement("button");
      send.type = "button";
      send.className = "library-apply";
      send.dataset.librarySendEdition = "";
      send.textContent = "用作创作台正文";
      prompt.before(info, label);
      prompt.textContent = edition.text;
      prompt.after(send);
    }
  }
  function openDetail(item, trigger) {
    if (!item) return;
    detailTrigger = trigger || document.activeElement;
    inspect(item);
    dialog.dataset.hasVisual = String(Boolean(item.visuals?.length));
    if (!dialog.open) dialog.showModal();
    const closeBtn = dialog.querySelector("#libraryImageClose");
    closeBtn?.focus({preventScroll: true});
  }
  function closeDetail() {
    if (!dialog.open) return;
    dialog.close();
    if (detailTrigger?.isConnected) detailTrigger.focus({preventScroll: true});
    detailTrigger = null;
  }
  async function request(path, values) {
    const response = await fetch(path, {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(values || {})});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "请求失败");
    return data;
  }
  function enlarge() {
    if (inspected) openDetail(inspected);
  }
  function render(items) {
    results = items;
    recipes.reconcile(items);
    const fresh = new Map(items.map(item => [key(item), item]));
    const reconcile = selected => ({...selected, ...fresh.get(key(selected)), slot:selected.slot,
      enabled:selected.enabled, weight:selected.weight, editionKey:selected.editionKey});
    selection = selection.map(reconcile);
    naiSelection = naiSelection.map(reconcile);
    grid.innerHTML = items.map((item,index) => {
      const visual = item.visuals?.[0];
      const edition = editionFor(item);
      const entry = (itemTrackFor(item) === "novelai" ? naiSelection : selection)
        .find(selected => key(selected) === key(item));
      const selected = Boolean(entry && entry.enabled !== false);
      const send = isNaiSource(item.source_id)
        ? `<div class="nai-badges">${recipeBadge(item)}</div><button type="button" class="library-inspect library-nai-send" data-library-send="${index}">追加到 NovelAI</button>`
        : edition ? `<button type="button" class="library-inspect" data-library-send="${index}"><span>用作创作台正文</span> · <span data-library-edition-name>${escape(edition.name)}</span></button>` : "";
      return '<article class="library-card" data-library-key="' + escape(key(item)) + '" aria-pressed="' + selected + '"><button type="button" class="library-card-mix" data-library-index="' + index + '" aria-pressed="' + selected + '" title="自动放入对应槽位或取消占位">' + escape(cardMixLabel(item, entry)) + '</button><button type="button" class="library-card-select" data-library-inspect="' + index + '">' + (visual ? '<img src="' + escape(visual.thumbnail_url) + '" alt="' + escape(item.title) + '" loading="lazy" decoding="async">' : '<span class="library-no-image">暂无预览</span>') + '<strong>' + escape(item.title) + '</strong><small>' + escape(item.model_family || item.kind) + ' · ' + escape(item.source_name || item.source_id) + '</small></button>' + send + '</article>';
    }).join("");
    for (const card of grid.querySelectorAll("[data-library-key]")) {
      const item = items[Number(card.querySelector("[data-library-inspect]").dataset.libraryInspect)];
      if (!isNaiSource(item.source_id)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nai-compare-toggle";
      recipes.compareToggle(item, button);
      card.appendChild(button);
      if (recipes.active && item.metadata.artists?.length) {
        const artists = document.createElement("div");
        artists.className = "nai-artists";
        const title = card.querySelector("strong");
        title.textContent = item.title.split(" · ")[0];
        recipes.artists(item, artists, 2);
        card.querySelector(".library-card-select").after(artists);
      }
    }
    tabs.querySelectorAll("[data-library-kind]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.libraryKind === document.querySelector("#kind").value)));
    renderSelection();
  }
  grid.addEventListener("click", async event => {
    const send = event.target.closest("[data-library-send]");
    if (send) {
      const item = results[Number(send.dataset.librarySend)];
      if (isNaiSource(item.source_id)) await sendRecipe(item, send);
      else await sendEdition(editionFor(item), send);
      return;
    }
    const button = event.target.closest("[data-library-index],[data-library-inspect]");
    if (!button) return;
    const item = results[Number(button.dataset.libraryIndex ?? button.dataset.libraryInspect)];
    if (button.hasAttribute("data-library-index")) {
      if (typeof toggleSelectionItem === "function") {
        const res = toggleSelectionItem(item);
        const label = slotShortLabel(res.slot);
        notice(res.action === "replaced" ? `已替换「${label}」槽占位` : res.action === "added" ? `已放入「${label}」槽` : `已从「${label}」槽移除`);
      } else {
        const index = selection.findIndex(selected => key(selected) === key(item));
        if (index < 0) selection.push({...item,weight:1,editionKey:editionFor(item)?.key});
        else selection.splice(index,1);
        renderSelection();
      }
      return;
    }
    if (button.hasAttribute("data-library-inspect")) {
      if (typeof openDetail === "function") openDetail(item, button);
      else inspect(item);
      const heading = find("#libraryDetail h3");
      if (heading) {
        heading.tabIndex = -1;
        heading.focus({preventScroll:true});
      }
    }
  });
  tabs.addEventListener("click", event => {
    const button = event.target.closest("[data-library-kind]");
    if (button) { document.querySelector("#kind").value = button.dataset.libraryKind; document.querySelector("#searchButton").click(); }
  });
  function updateMarkButtons() {
    const busy = pendingMarks.has(key(inspected));
    const favorite = find("[data-library-favorite]");
    favorite.textContent = inspected.favorite ? "已收藏" : "收藏";
    favorite.disabled = busy;
    find("[data-library-note]").disabled = busy;
  }
  side.addEventListener("input", event => {
    const list = typeof activeTrackList === "function" ? activeTrackList() : selection;
    if (event.target.matches?.("[data-library-weight]")) {
      const input = event.target;
      const invalid = !input.validity.valid || input.value === "";
      input.setAttribute("aria-invalid",String(invalid));
      find("#libraryApply").disabled = !list.some(item => item.enabled !== false) || Boolean(find('[data-library-weight][aria-invalid="true"]'));
      if (!invalid) {
        const row = input.closest("[data-selection-key]");
        const target = list.find(item => key(item) === row.dataset.selectionKey);
        if (target) target.weight = Number(input.value);
        save();
        updatePreview();
      }
    }
    if (event.target.id === "libraryNote" && inspected) {
      const id = key(inspected);
      if (!pendingMarks.has(id) && event.target.value === (inspected.user_note || "")) noteDrafts.delete(id);
      else noteDrafts.set(id, event.target.value);
      notice("");
    }
  });
  async function saveInspectedMark(saveNote) {
    const item = inspected, id = key(item);
    if (pendingMarks.has(id)) return;
    const note = saveNote ? find("#libraryNote").value : item.user_note || "";
    const values = {source_id:item.source_id, external_id:item.external_id, note,
      favorite:saveNote ? Boolean(item.favorite) : !item.favorite, rating:item.user_rating ?? null};
    pendingMarks.add(id);
    updateMarkButtons();
    try {
      const response = await fetch("/api/marks", {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify(values)});
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "保存失败");
      const mark = {favorite:result.favorite, user_note:result.user_note, user_rating:result.user_rating};
      for (const entry of [item, inspected, ...results, ...selection]) {
        if (entry && key(entry) === id) Object.assign(entry, mark);
      }
      if (!saveNote && item.model_family === "novelai" && isNaiSource(item.source_id)) {
        if (!mark.favorite) {
          for (const entry of [item, inspected, ...results, ...selection]) {
            if (entry && key(entry) === id) entry.nai_group = "";
          }
        }
        if (inspected && key(inspected) === id) recipes.history.mountGroup(find(".nai-group-editor"), inspected);
        recipes.history.refresh();
      }
      if (saveNote && noteDrafts.get(id) === note) noteDrafts.delete(id);
      if (inspected && key(inspected) === id) {
        if (saveNote && find("#libraryNote").value === note) find("#libraryNote").value = mark.user_note;
        if (!saveNote || !noteDrafts.has(id)) notice("已保存");
      }
    } catch (error) {
      if (inspected && key(inspected) === id) notice(error.message);
    } finally {
      pendingMarks.delete(id);
      if (inspected && key(inspected) === id) updateMarkButtons();
    }
  }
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
