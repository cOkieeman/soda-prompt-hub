  function renderPrefixRows() {
    const rows = state.project.studio.prefix_rows || [];
    $("#studioPrefixRows").innerHTML = rows.map((row, index) => `<div class="studio-prefix-row">
      <input type="checkbox" data-row-enabled="${index}" aria-label="啟用第 ${index + 1} 行"${row.enabled !== false ? " checked" : ""}>
      <input type="text" data-row-text="${index}" aria-label="第 ${index + 1} 行前綴" value="${escape(row.text)}">
      <button type="button" data-row-up="${index}" aria-label="上移第 ${index + 1} 行"${index === 0 ? " disabled" : ""}>上移</button>
      <button type="button" data-row-delete="${index}">移除</button></div>`).join("") +
      '<button type="button" id="studioAddPrefixRow">加入一行</button>';
  }

  function imageCard(image, reference = false) {
    const missing = image.availability === "missing";
    const preview = missing ? '<div class="studio-empty">圖庫索引已移除</div>' :
      `<button type="button" data-image-preview="${escape(image.item_id)}" aria-label="放大 ${escape(image.title)}"><img src="${escape(image.thumbnail_url)}" alt="${escape(image.title)}" loading="lazy" width="300" height="400"></button>`;
    return `<article class="studio-image">
      ${preview}
      ${missing ? "" : `<p>${escape(image.title)}</p>`}
      ${reference ? `<label class="studio-lock"><input type="checkbox" data-reference-enabled="${image.item_id}"${image.review !== "excluded" ? " checked" : missing ? " disabled" : ""}>參與生成</label><label>用途<select data-image-role="${escape(image.item_id)}">${Object.entries(roles).map(([value,label]) => `<option value="${value}"${image.role === value ? " selected" : ""}>${label}</option>`).join("")}</select></label>` :
        `<div class="studio-image-actions"><button type="button" data-review="approved" data-item="${image.item_id}" aria-pressed="${image.review === "approved"}"${missing ? " disabled" : ""}>採用</button><button type="button" data-review="excluded" data-item="${image.item_id}" aria-pressed="${image.review === "excluded"}">淘汰</button></div><button type="button" data-repair="${image.item_id}"${missing ? " disabled" : ""}>用此圖修正／補圖</button>`}
      </article>`;
  }

  function renderTaggerImageList(images, taggerMode) {
    const filters = $("#taggerImageFilters");
    filters.hidden = !taggerMode;
    const search = $("#taggerImageSearch").value.trim().toLowerCase();
    const captioned = new Set(images.filter(image => Boolean(image.caption?.long || image.caption?.graph || image.caption?.tags?.length || image.caption?.regions?.length)));
    $("#taggerAllCount").textContent = String(images.length);
    $("#taggerCaptionedCount").textContent = String(captioned.size);
    $("#taggerUncaptionedCount").textContent = String(images.length - captioned.size);
    filters.querySelectorAll("[data-graph-filter]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.graphFilter === state.graphFilter)));
    const visible = images.filter(image => {
      const hasCaption = captioned.has(image);
      return (!taggerMode || (state.graphFilter === "all" || (state.graphFilter === "captioned") === hasCaption))
        && (!taggerMode || image.title.toLowerCase().includes(search));
    });
    $("#taggerImageCount").textContent = `${visible.length} / ${images.length}`;
    $("#studioTaggerSelectVisible").disabled = !visible.some(canAutoCaption);
    $("#studioCaptionImages").innerHTML = visible.map(image => {
      const missing = image.availability === "missing";
      const thumbnail = missing ? "" : `<img src="${escape(image.thumbnail_url)}" width="56" height="72" loading="lazy" alt="">`;
      const label = missing ? "<span>圖庫索引已移除</span>" : `<span data-i18n-ignore>${escape(image.title)}</span>`;
      const button = `<button type="button" data-caption-image="${escape(image.item_id)}" aria-pressed="${state.selectedImage === image.item_id}">${thumbnail}<span>${label}<br><span>${image.caption_confirmed ? "已確認" : "待審核"}</span></span></button>`;
      return taggerMode ? `<label class="studio-caption-select"><input type="checkbox" data-caption-select="${escape(image.item_id)}" aria-label="選擇此圖片"${state.captionSelection.has(image.item_id) ? " checked" : ""}${image.caption_confirmed || missing ? " disabled" : ""}>${button}</label>` : button;
    }).join("") || `<p class="studio-empty">${taggerMode ? "先導入圖片或從畫廊加入。" : "在挑圖頁採用圖片後開始標注。"}</p>`;
  }

  function reviewScope(images, filter, query) {
    const search = query.trim().toLowerCase();
    const counts = {all:0, pending:0, approved:0, excluded:0};
    const visible = images.filter(image => {
      if (image.kind !== "candidate" || !String(image.title || "").toLowerCase().includes(search)) return false;
      counts.all++;
      counts[image.review]++;
      return filter === "all" || image.review === filter;
    });
    return {counts, visible, available:visible.filter(image => image.availability !== "missing")};
  }
  function currentReview() {
    return reviewScope(state.images, $("#studioReviewFilter").value, $("#studioReviewSearch").value);
  }
  async function batchAction(button, callback, syncButton) {
    if (button.disabled) return;
    button.ariaBusy = "true";
    try { await action(button, callback); }
    finally {
      button.ariaBusy = "false";
      syncButton();
    }
  }
  function updateApprovalButton(available = currentReview().available) {
    const button = $("#studioApproveVisible");
    button.disabled = button.ariaBusy === "true" || !available.some(image => image.review !== "approved");
  }
  function renderReview() {
    const {counts, visible, available} = currentReview();
    document.querySelectorAll("[data-review-filter]").forEach(button => {
      const key = button.dataset.reviewFilter;
      button.querySelector("b").textContent = counts[key];
      button.setAttribute("aria-pressed", String(key === $("#studioReviewFilter").value));
    });
    updateApprovalButton(available);
    $("#studioCandidates").innerHTML = visible.map(image => imageCard(image)).join("") || '<p class="studio-empty">目前沒有符合條件的圖片。</p>';
  }
  function captionBatchItems(images, taggerMode, selected) {
    return images.filter(image => image.kind === "candidate"
      && (taggerMode ? image.review !== "excluded" : image.review === "approved")
      && canAutoCaption(image)
      && (!taggerMode || !selected.size || selected.has(image.item_id)));
  }
  function renderBatchCount() {
    const taggerMode = document.body.dataset.appView === "tagger";
    const items = captionBatchItems(state.images, taggerMode, state.captionSelection);
    $("#studioBatchCount b").textContent = String(items.length);
    $("#studioTaggerClear").disabled = !state.captionSelection.size;
    const button = $("#studioCaptionBatch");
    button.disabled = button.ariaBusy === "true" || !items.length;
    if (taggerMode) {
      button.textContent = state.captionSelection.size
        ? `开始批量打标（已选 ${items.length} 张）`
        : (items.length ? `开始自动打标（${items.length} 张）` : "开始自动打标");
    } else {
      button.textContent = items.length ? `开始自动打标（${items.length} 张）` : "开始自动打标";
    }
  }

  function renderImages() {
    const candidates = state.images.filter(image => image.kind === "candidate");
    const approved = candidates.filter(image => image.review === "approved");
    const taggerMode = document.body.dataset.appView === "tagger";
    const captionImages = taggerMode ? candidates.filter(image => image.review !== "excluded") : approved;
    $("#studioReferences").innerHTML = state.images.filter(image => image.kind === "reference").map(image => imageCard(image, true)).join("") || '<p class="studio-empty">加入角色、服裝或畫風參考圖。</p>';
    $("#studioRecentImages").innerHTML = candidates.slice(-6).reverse().map(image => imageCard(image)).join("") || '<p class="studio-empty">生成圖片會出現在這裡。</p>';
    renderReview();
    $("#studioImageCounts").textContent = `${candidates.length} 張圖片，${approved.length} 張已採用。`;
    renderTaggerImageList(captionImages, taggerMode);
    $("#studioCaptionBatch").textContent = taggerMode ? "為可打標圖片生成草稿" : "為已採用圖片生成草稿";
    renderBatchCount();
    const confirmed = approved.filter(image => image.caption_confirmed && image.caption.long?.trim()).length;
    $("#studioExportCounts").textContent = `已採用 ${approved.length} 張，其中 ${confirmed} 張標注已確認。`;
    $("#studioExportTarget").textContent = `訓練目標 ${targets[state.project.target_profile]}`;
    $("#studioNativeExportNote").textContent = state.project.target_profile === "moss" ? "原生 GBC 包含 KohakuMossTrainer 資料集及相對路徑設定檔，建立時會回讀核對圖片與描述。" : "";
    if (state.selectedImage && !captionImages.some(image => image.item_id === state.selectedImage)) {
      state.selectedImage = "";
      $("#studioCaptionEditor").innerHTML = `<p class="studio-empty">${taggerMode ? "先選擇一張圖片。" : "先選擇一張已採用的圖片。"}</p>`;
    }
    if (!state.selectedImage) {
      $("#studioCaptionEditor").innerHTML = `<p class="studio-empty">${taggerMode ? "選擇一張可打標圖片。" : "先選擇一張已採用的圖片。"}</p>`;
    }
    window.dispatchEvent(new Event("soda-studio-images"));
  }
