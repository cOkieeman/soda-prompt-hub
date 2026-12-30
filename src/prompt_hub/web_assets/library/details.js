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
