  function renderJobs() {
    const labels = {queued:"等待執行", running:"執行中", completed:"已完成", failed:"執行失敗", canceled:"已取消"};
    $("#studioJobs").innerHTML = state.jobs.slice(0, 20).map(job => `<article class="studio-job">
      <strong>${escape(labels[job.status] || job.status)}</strong><p>${escape(job.progress_message || "")}</p>
      ${job.job_type === "studio_caption" && job.status === "running" ? `<progress aria-label="標注任務進度" max="${Math.max(1,Number(job.progress_total) || 1)}"${job.progress_total ? ` value="${Math.max(0,Number(job.progress_current) || 0)}"` : ""}></progress>` : ""}
      ${job.error ? `<p class="studio-job-error">${escape(job.error)}</p>` : ""}
      ${["queued","running"].includes(job.status) ? `<button type="button" data-job-cancel="${job.job_id}">${job.status === "running" ? "停止等待" : "取消排隊"}</button>` : ""}
      ${job.status === "canceled" && job.job_type === "studio_generate" ? "<p>服務端已開始的任務可在重試時接收結果。</p>" : ""}
      ${["failed","canceled"].includes(job.status) ? `<button type="button" data-job-retry="${job.job_id}">重試</button>` : ""}
      </article>`).join("") || '<p class="studio-empty">目前沒有生成或標注任務。</p>';
    const taggerJobs = $("#studioTaggerJobs");
    if (taggerJobs) {
      const hasActive = state.jobs.some(job => job.job_type === "studio_caption" && ["queued", "running", "failed"].includes(job.status));
      taggerJobs.dataset.hasActive = String(hasActive);
    }
    renderGenerationProgress();
  }

  function generationProgress(jobs) {
    if (!jobs.length) return null;
    const total = jobs.length;
    const completed = jobs.filter(job => job.status === "completed").length;
    const failed = jobs.filter(job => job.status === "failed").length;
    const canceled = jobs.filter(job => job.status === "canceled").length;
    const running = jobs.find(job => job.status === "running");
    const queued = jobs.some(job => job.status === "queued");

    if (running || queued) {
      const label = running ? "正在出圖" : "排隊中，尚未出圖";
      const value = completed > 0 ? Math.round(completed / total * 100) : running ? null : 0;
      const message = running?.progress_message || (running ? "等待圖片服務回傳" : `${completed} / ${total}`);
      return {state: running ? "running" : "queued", label, value, message};
    }
    if (failed || canceled) {
      const stateName = failed ? "failed" : "canceled";
      const label = failed ? "出圖失敗" : "生成已取消";
      const message = jobs.find(job => job.error)?.error || `${completed} / ${total}`;
      return {state: stateName, label, value: Math.round(completed / total * 100), message};
    }
    return {state: "completed", label: "已出圖，圖片已加入畫廊", value: 100, message: `${completed} / ${total}`};
  }

  function renderGenerationProgress() {
    const container = $("#creationGenerationProgress");
    if (!container) return;
    const generated = state.jobs.filter(job => job.job_type === "studio_generate");
    const selected = state.generationJobIds.map(id => generated.find(job => job.job_id === id)).filter(Boolean);
    const active = generated.filter(job => ["queued", "running"].includes(job.status));
    const jobs = selected.length ? selected : active.length ? active : generated.slice(0, 1);
    const progress = generationProgress(jobs);
    container.hidden = !progress;
    if (!progress) return;
    container.dataset.state = progress.state;
    const bar = $("#creationGenerationBar");
    if (progress.value === null) bar.removeAttribute("value");
    else bar.value = progress.value;
    bar.setAttribute("aria-valuetext", progress.label);
    const locale = window.promptHubI18n?.getLocale?.() || "zh-CN";
    $("#creationGenerationLabel").textContent = window.promptHubStudioI18n?.translate(progress.label, locale) || progress.label;
    $("#creationGenerationMessage").textContent = progress.message;
  }

  async function refreshImages() {
    if (!state.project) return;
    const id = state.project.project_id;
    const result = await api(`/projects/${id}`);
    if (state.project?.project_id !== id) return;
    state.images = result.images;
    state.jobs = result.jobs;
    renderImages();
    renderJobs();
  }

  window.ensureDatasetStudio = async route => {
    if (!route.project) return window.setPromptHubView("projects");
    if (state.project?.project_id !== route.project) {
      await saveCurrent();
      state.captionSelection.clear();
      $("#studioReviewSearch").value = "";
      $("#studioReviewFilter").value = "all";
      $("#taggerImageSearch").value = "";
      state.graphFilter = "all";
      $("#studioDuplicateResults").replaceChildren();
      const [result] = await Promise.all([api(`/projects/${encodeURIComponent(route.project)}`), bootstrap()]);
      if (window.PromptHubNavigation.current()?.project !== route.project) return;
      state.project = result.project;
      state.images = result.images;
      state.jobs = result.jobs;
      state.graphSelection = "";
      state.graphDrawMode = false;
      state.graphObjectSearch = "";
      try {
        const savedJobIds = JSON.parse(sessionStorage.getItem("studio-generation-jobs-" + route.project) || "[]");
        state.generationJobIds = Array.isArray(savedJobIds) ? savedJobIds.filter(id => typeof id === "string") : [];
      } catch { state.generationJobIds = []; }
      state.preview = null;
      state.lastDraw = null;
      state.v2Editor = "";
      state.v2CharacterEditing = false;
      state.dirty = false;
      state.pendingDraft = null;
      state.recoveredBackup = null;
      $("#studioDraftRecovery").hidden = true;
      $("#studioOtherDrafts").open = false;
      syncOtherDrafts();
      try { loadDraft(state.project); } catch { }
      try {
        const preview = JSON.parse(localStorage.getItem(previewKey(route.project)) || "null");
        if (preview && preview.recipe === JSON.stringify(state.project.studio)) {
          usePreview(preview.value);
        }
      } catch { }
      state.selectedImage = sessionStorage.getItem("studio-selected-" + route.project) || "";
      $("#studioProjectTitle").textContent = state.project.title;
      $("#studioTargetLabel").textContent = targets[state.project.target_profile];
      $("#studioSaveState").textContent = state.pendingDraft ? "請選擇草稿版本" : state.dirty ? "已恢復本機草稿" : "已保存";
      populateRecipe();
      renderImages();
      renderJobs();
      renderPreview();
      renderExports(result.exports || []);
      const models = state.bootstrap.vision_models;
      $("#studioCaptionModel").innerHTML = models.length ? models.map(model => `<option value="${escape(model.id)}">${escape(model.name)}</option>`).join("") : '<option value="">請先接入視覺模型</option>';
      const nativeOption = $("#studioExportFormat option[value='gbc']");
      nativeOption.hidden = state.project.target_profile !== "moss";
      $("#studioExportFormat").value = state.project.target_profile === "moss" ? "gbc" : "both";
      const method = $("#studioCaptionMethod"), model = $("#studioCaptionModel");
      method.value = document.body.dataset.appView === "tagger" ? "pixai_gbc" : "vision";
      try {
        const options = JSON.parse(localStorage.getItem("studio-caption-options-" + route.project) || "{}");
        if (options.method && [...method.options].some(option => option.value === options.method)) method.value = options.method;
        if (options.model && models.some(item => item.id === options.model)) model.value = options.model;
      } catch { }
      $("#studioCaptionModelField").hidden = ["wd14","pixai"].includes($("#studioCaptionMethod").value);
    }
    if (!state.pendingDraft) await saveCurrent();
    if (window.PromptHubNavigation.current()?.project !== route.project) return;
    state.step = route.step;
    renderImages();
    if (route.step === "caption") {
      const selectedId = state.selectedImage || sessionStorage.getItem("studio-selected-" + route.project);
      const taggerMode = document.body.dataset.appView === "tagger";
      const eligible = image => image.kind === "candidate"
        && (taggerMode ? image.review !== "excluded" : image.review === "approved");
      const selected = state.images.find(image => image.item_id === selectedId && eligible(image))
        || state.images.find(image => eligible(image) && image.availability !== "missing");
      if (selected) renderCaptionEditor(selected.item_id);
    }
    document.querySelectorAll("[data-studio-panel]").forEach(element => { element.hidden = element.dataset.studioPanel !== route.step; });
    document.querySelectorAll("[data-studio-step]").forEach(element => { element.setAttribute("aria-current", element.dataset.studioStep === route.step ? "step" : "false"); });
    if (!state.pendingDraft && state.project.generation.studio_step !== route.step) {
      state.project.generation.studio_step = route.step;
      state.dirty = true;
      persistDraft();
      await saveCurrent();
    }
  };
