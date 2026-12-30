  function bindJobEvents() {
    // The dataset jobs tab moves this list outside #studioPage.
    $("#studioJobs").addEventListener("click", event => {
      const button = event.target.closest("[data-job-cancel],[data-job-retry]");
      if (!button) return;
      const id = button.dataset.jobCancel || button.dataset.jobRetry;
      const operation = button.dataset.jobCancel ? "cancel" : "retry";
      action(button, async () => {
        await api('/jobs/' + encodeURIComponent(id) + '/' + operation, {method:"POST"});
        await refreshImages();
      });
    });
  }

  function bindActionEvents() {
    $("#studioPage").addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.id === "studioRefreshSodaPools") {
        void loadSodaPools();
        return;
      }
      if (button.dataset.v2Layout) {
        setWildcardV2Value("layout", button.dataset.v2Layout);
        return;
      }
      if (button.dataset.v2Preset) {
        setWildcardV2Preset(button.dataset.v2Preset);
        return;
      }
      if (button.dataset.v2Tag) {
        const {v2TagGroup:key, v2Tag:tag} = button.dataset;
        const filters = state.project.studio.wildcard_v2.tag_filters || {};
        const selected = filters[key] || [];
        setWildcardV2Value("tag_filters", {...filters,
          [key]:selected.includes(tag) ? selected.filter(value => value !== tag) : [...selected, tag]});
        return;
      }
      if (button.dataset.v2Mode) {
        const slot = button.closest("[data-v2-category]");
        const key = slot.dataset.v2Category;
        if (button.dataset.v2Mode !== "fixed" && state.v2Editor === key) state.v2Editor = "";
        setWildcardV2Value(`${key}_mode`, button.dataset.v2Mode);
        if (button.dataset.v2Mode === "fixed") {
          const input = slot.querySelector("[data-v2-short]");
          if (!input.hidden && (key === "character" || !input.value)) input.focus();
        } else if (button.dataset.v2Mode === "wildcard") {
          slot.querySelector("[data-v2-pool]").focus();
        }
        return;
      }
      if (button.dataset.v2Expand) {
        const key = button.dataset.v2Expand;
        state.v2Editor = state.v2Editor === key ? "" : key;
        renderWildcardV2(state.project.studio);
        if (state.v2Editor) button.closest("[data-v2-category]").querySelector("[data-v2-long]").focus();
        return;
      }
      if (button.dataset.graphFilter) {
        state.graphFilter = button.dataset.graphFilter;
        renderTaggerImageList(state.images.filter(image => image.kind === "candidate" && image.review !== "excluded"), true);
      }
      if (button.dataset.captionMode) {
        persistCaptionDraft();
        state.graphCaptionMode = button.dataset.captionMode;
        renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
      }
      if (button.id === "taggerAddBox") {
        state.graphDrawMode = !state.graphDrawMode;
        button.setAttribute("aria-pressed", String(state.graphDrawMode));
        notice(state.graphDrawMode ? "在圖片上拖曳以新增物件框線。" : "已取消新增框線。");
      }
      if (button.id === "taggerFitCanvas") {
        state.graphZoom = 100;
        resizeGraphCanvas();
        $("#taggerZoomValue").textContent = "100%";
        $(".tagger-canvas-scroll").scrollTo({top:0,left:0,behavior:"smooth"});
      }
      if (button.id === "taggerExportPng") action(button, exportGraphPng);
      if (button.id === "taggerAddTag") {
        const tag = $("#taggerNewTag").value.trim();
        if (tag) updateGraphTags(tags => tags.includes(tag) ? tags : [...tags, tag]);
      }
      if (button.hasAttribute("data-graph-remove-tag")) updateGraphTags(tags => tags.filter(tag => tag !== button.dataset.graphRemoveTag));
      if (button.id === "taggerAddRelation") action(button, async () => addGraphRelation());
      if (button.hasAttribute("data-delete-relation-source")) removeGraphRelation(button.dataset.deleteRelationSource, button.dataset.deleteRelationTarget);
      if (button.hasAttribute("data-delete-vertex")) removeGraphVertex(button.dataset.deleteVertex);
      if (button.dataset.studioStep) return action(button, async () => {
        await saveCurrent();
        await openProject(state.project.project_id, button.dataset.studioStep);
      });
      if (button.dataset.imagePreview) {
        const image = state.images.find(item => item.item_id === button.dataset.imagePreview);
        $("#studioLargeImageMount").innerHTML = `<img src="${escape(image.image_url)}" alt="${escape(image.title)}">`;
        $("#studioImageProvenance").textContent = JSON.stringify(image.provenance, null, 2);
        $("#studioImageDialog").showModal();
      }
      if (button.dataset.review) action(button, async () => {
        await api(`/projects/${state.project.project_id}/images/${button.dataset.item}`, {method:"PUT",body:{review:button.dataset.review}});
        await refreshImages();
      });
      if (button.dataset.repair) action(button, async () => {
        await saveCurrent();
        if(window.SodaWorkbench){const image=state.images.find(item=>item.item_id===button.dataset.repair);await window.SodaWorkbench.repair(image.asset_id);return;}
        await api(`/projects/${state.project.project_id}/images/${button.dataset.repair}/repair`, {method:"POST"});
        const identifier = state.project.project_id;
        state.project = null;
        await openProject(identifier, "generate");
        notice("已將圖片加入參考素材，可修改提示詞並生成修正版。ComfyUI 請設定參考圖輸入。");
      });
      if (button.id === "studioFindDuplicates") action(button, async () => {
        const result = await api(`/projects/${state.project.project_id}/duplicates`, {method:"POST"});
        const imageById = id => state.images.find(item => item.item_id === id);
        $("#studioDuplicateResults").innerHTML = result.groups.length ? result.groups.slice(0,100).map(group => `<article class="studio-duplicate-pair"><p>相似度距離 ${group.distance}，請比較後挑選。</p><div class="studio-image-grid">${[group.left_files[0],group.right_files[0]].map(id => imageCard(imageById(id))).join("")}</div></article>`).join("") : "<p>沒有找到近似圖片。</p>";
      });
      if (button.dataset.captionImage) renderCaptionEditor(button.dataset.captionImage);
      if (button.hasAttribute("data-graph-vertex")) selectGraphVertex(button.dataset.graphVertex);
      if (button.hasAttribute("data-graph-zoom")) {
        state.graphZoom = Math.max(30, Math.min(200, state.graphZoom + Number(button.dataset.graphZoom)));
        resizeGraphCanvas();
        $("#taggerZoomValue").textContent = `${state.graphZoom}%`;
      }
      if (button.id === "studioPreviewBatch" || button.id === "studioDrawOnce") action(button, () => previewBatch(button.id === "studioDrawOnce" ? 1 : undefined));
      if (button.id === "studioQueueBatch") action(button, queueBatch);
      if (button.id === "studioLockDraw") {
        if (!state.preview?.rows?.length) return notice("先點抽一次，再鎖定抽取結果。", true);
        recipeFieldsFromPreview(state.preview.rows[0]);
      }
      if (button.id === "studioImportWorkflow") $("#studioWorkflowFile").click();
      if (button.id === "studioToggleRows") {
        const container = $("#studioPrefixRows");
        if (!state.project.studio.prefix_rows.length) {
          state.project.studio.prefix_rows = state.project.studio.prefix.split(/\n/).filter(Boolean).map(text => ({text,enabled:true}));
          renderPrefixRows();
          markChanged();
        }
        container.hidden = !container.hidden;
      }
      if (button.id === "studioAddPrefixRow") { state.project.studio.prefix_rows.push({text:"",enabled:true}); renderPrefixRows(); markChanged(); }
      if (button.hasAttribute("data-row-delete")) { state.project.studio.prefix_rows.splice(Number(button.dataset.rowDelete), 1); renderPrefixRows(); markChanged(); }
      if (button.hasAttribute("data-row-up")) {
        const index = Number(button.dataset.rowUp);
        const rows = state.project.studio.prefix_rows;
        if (index > 0) [rows[index - 1],rows[index]] = [rows[index],rows[index - 1]];
        renderPrefixRows(); markChanged();
      }
      if (button.id === "studioOpenWordlists") $("#studioWordlistDialog").showModal();
      if (button.id === "studioChooseMaterial") openMaterialPicker();
      if (button.dataset.reviewFilter) {
        $("#studioReviewFilter").value = button.dataset.reviewFilter;
        renderReview();
      }
      if (button.id === "studioApproveVisible") batchAction(button, async () => {
        const images = currentReview().available.filter(image => image.review !== "approved");
        for (const image of images) await api(`/projects/${state.project.project_id}/images/${image.item_id}`, {method:"PUT",body:{review:"approved"}});
        await refreshImages();
      }, updateApprovalButton);
      if (button.id === "studioApplyCaptionJson") {
        try {
          const form = $("#studioCaptionForm");
          const value = JSON.parse(form.elements.json.value);
          ["long","medium","short"].forEach(name => { form.elements[name].value = value[name] || ""; });
          form.elements.confirmed.checked = false;
          persistCaptionDraft();
        } catch { notice("標注 JSON 格式有誤，請檢查括號與引號。", true); }
      }
      if (button.id === "studioUndoCaption") {
        action(button, undoLastCaptionSave);
        return;
      }
      if (button.id === "taggerRunSingle") {
        batchAction(button, async () => {
          const project = state.project;
          const imageId = state.selectedImage;
          if (!project || !imageId) return notice("请先选择一张图片。", true);
          const method = $("#studioCaptionMethod").value, model = $("#studioCaptionModel").value;
          if (window.ensureCaptionModels && !await window.ensureCaptionModels(method)) return;
          if (state.project !== project) return;
          await api(`/projects/${project.project_id}/caption`, {method:"POST", body:{item_ids:[imageId], model, method}});
          await refreshImages();
          notice("已启动当前图片自动打标任务。");
        });
        return;
      }
      if (button.id === "studioCaptionBatch") batchAction(button, async () => {
        const project = state.project;
        const method = $("#studioCaptionMethod").value, model = $("#studioCaptionModel").value;
        const taggerMode = document.body.dataset.appView === "tagger";
        const items = captionBatchItems(state.images, taggerMode, state.captionSelection).map(image => image.item_id);
        if (!items.length) return notice("目前沒有可打標的圖片。", true);
        if (window.ensureCaptionModels && !await window.ensureCaptionModels(method)) return;
        if (state.project !== project) return;
        for (let index=0; index<items.length; index+=200) {
          await api(`/projects/${project.project_id}/caption`, {method:"POST",body:{item_ids:items.slice(index,index+200), model, method}});
        }
        if (state.project !== project) return;
        notice("標注任務已加入佇列。");
        await refreshImages();
      }, renderBatchCount);
      if (button.id === "studioTaggerSelectVisible") {
        const inputs = document.querySelectorAll("#studioCaptionImages [data-caption-select]:enabled");
        state.captionSelection = new Set(Array.from(inputs, input => input.dataset.captionSelect));
        renderImages();
      }
      if (button.id === "studioTaggerSelectAll") {
        state.captionSelection = new Set(state.images.filter(image => image.kind === "candidate" && image.review !== "excluded" && canAutoCaption(image)).map(image => image.item_id));
        renderImages();
      }
      if (button.id === "studioTaggerClear") { state.captionSelection.clear(); renderImages(); }
      if (button.id === "studioExport") action(button, async () => {
        await saveCurrent();
        const result = await api(`/projects/${state.project.project_id}/exports`, {method:"POST",body:{format:$("#studioExportFormat").value}});
        const link = document.createElement("a");
        link.href = result.download_url;
        link.textContent = `下載交付包 · ${result.image_count} 張圖片`;
        link.download = "";
        const paragraph = document.createElement("p");
        paragraph.append(link);
        $("#studioExports").prepend(paragraph);
        notice("交付包已建立。");
      });
    });
  }

  function startJobPolling() {
    setInterval(async () => {
      if (!["studio","creative","datasets","tagger"].includes(window.PromptHubNavigation.current()?.view) || !state.project) return;
      try {
        const project = state.project;
        const jobs = await api(`/projects/${project.project_id}/jobs`);
        if (project !== state.project) return;
        const changed = JSON.stringify(jobs) !== JSON.stringify(state.jobs);
        state.jobs = jobs;
        if (changed) { renderJobs(); await refreshImages(); }
      } catch { }
    }, 4000);
  }
