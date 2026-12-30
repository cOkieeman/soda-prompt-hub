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
