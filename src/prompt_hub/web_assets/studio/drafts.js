  function tabDraft(key) {
    try { return sessionStorage.getItem(key); } catch { return null; }
  }

  function writeDraft(key, draft) {
    const raw = JSON.stringify({...draft, editor:editorId, updated:Date.now(), version:newEditorId()});
    let stored = false;
    try { sessionStorage.setItem(key, raw); stored = true; } catch { /* Try the persistent backup. */ }
    try { localStorage.setItem(key + ":" + editorId, raw); stored = true; } catch { /* The tab copy is independent. */ }
    if (!stored) notice("瀏覽器草稿空間已滿，請使用保存狀態確認資料已寫入本機。", true);
    return stored ? raw : null;
  }

  function persistDraft(unresolved = Boolean(state.pendingDraft)) {
    if (state.project) return writeDraft(draftKey(state.project.project_id), {
      revision:state.project.revision, studio:state.project.studio, step:state.step, unresolved,
      recovered:state.recoveredBackup || undefined,
    });
  }

  function clearDraft(key, raw) {
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (draft.editor && draft.editor !== editorId) return;
    if (tabDraft(key) === raw) sessionStorage.removeItem(key);
    const backup = draft.editor ? key + ":" + draft.editor : key;
    try { if (localStorage.getItem(backup) === raw) localStorage.removeItem(backup); } catch { /* Storage may be unavailable. */ }
  }

  function otherDrafts(project) {
    const key = draftKey(project.project_id) + ":";
    const records = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const name = localStorage.key(i);
        if (!name?.startsWith(key) || name === key + editorId) continue;
        const raw = localStorage.getItem(name);
        let draft;
        try { draft = JSON.parse(raw); } catch { continue; }
        if (draft?.studio && name === key + draft.editor && localStorage.getItem("used-" + name) !== draft.version
            && JSON.stringify(draft.studio) !== JSON.stringify(project.studio)) records.push({raw, draft});
      }
    } catch { /* No persistent storage to browse. */ }
    return records.sort((a,b) => b.draft.updated - a.draft.updated);
  }

  function showDraftChoice(raw, owned) {
    state.pendingDraft = {raw, owned};
    $("#studioDraftRecovery p").textContent = owned
      ? "服務端配方已更新。保留本頁草稿會取代已保存的配方，也可以改用已保存版本。"
      : "恢復所選草稿會取代已保存的配方，也可以繼續使用已保存版本。";
    $("#studioDraftRecovery").hidden = false;
    $("#studioSaveState").textContent = "請選擇草稿版本";
  }

  function loadDraft(project) {
    const key = draftKey(project.project_id);
    const local = tabDraft(key);
    let raw = local;
    if (!raw) raw = localStorage.getItem(key + ":" + editorId) || localStorage.getItem(key);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (!draft?.studio) return;
    // window.open and browser duplication can copy a live tab's sessionStorage.
    // Its snapshot is available in the explicit recovery list, never auto-submitted.
    if (draft.editor && draft.editor !== editorId) return;
    if (JSON.stringify(draft.studio) === JSON.stringify(project.studio)) {
      clearDraft(key, raw);
      return;
    }
    project.studio = draft.studio;
    state.recoveredBackup = draft.recovered || null;
    if (draft.editor !== editorId) {
      const migrated = writeDraft(key, draft);
      if (!draft.editor && migrated) clearDraft(key, raw);
      raw = migrated;
    }
    if (!draft.unresolved && draft.revision === project.revision) state.dirty = true;
    else showDraftChoice(raw, true);
  }

  function markChanged() {
    if (state.pendingDraft && !state.pendingDraft.owned) {
      // Editing the visible recipe cancels an unconfirmed choice from another tab.
      state.pendingDraft = null;
      $("#studioDraftRecovery").hidden = true;
    }
    state.preview = null;
    try { if (state.project) localStorage.removeItem(previewKey(state.project.project_id)); } catch { /* In-memory preview was cleared. */ }
    renderPreview();
    state.dirty = true;
    const raw = persistDraft();
    if (state.pendingDraft) {
      state.pendingDraft = {raw, owned:true};
      return;
    }
    $("#studioSaveState").textContent = "正在保存";
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => saveCurrent().catch(error => {
      $("#studioSaveState").textContent = state.pendingDraft ? "請選擇草稿版本" : "保存失敗，本機草稿已保留";
      notice(error.message, true);
    }), 450);
  }

  async function saveCurrent() {
    if (state.sodaPendingFamily && state.sodaPendingFamily === state.project?.studio) await state.sodaPoolsRequest;
    clearTimeout(state.saveTimer);
    if (state.saving) {
      await state.saving;
      if (state.dirty) return saveCurrent();
      return;
    }
    if (state.pendingDraft?.owned) throw new Error(translated("請先選擇要保存的草稿版本。"));
    if (!state.project || !state.dirty) return;
    const project = state.project;
    const key = draftKey(project.project_id);
    const submittedDraft = tabDraft(key) || persistDraft();
    const recovered = state.recoveredBackup;
    const snapshot = structuredClone(project.studio);
    const serialized = JSON.stringify(snapshot);
    state.dirty = false;
    state.saving = api(`/projects/${encodeURIComponent(project.project_id)}`, {
      method:"PUT", body:{expected_revision:project.revision, studio:snapshot, step:state.step},
    }).then(saved => {
      project.revision = saved.revision;
      if (recovered) {
        try { localStorage.setItem("used-" + key + ":" + recovered.editor, recovered.version); } catch { /* API save succeeded. */ }
        if (state.project === project && state.recoveredBackup === recovered) state.recoveredBackup = null;
      }
      if (JSON.stringify(project.studio) === serialized) clearDraft(key, submittedDraft);
      else persistDraft();
      if (state.project === project) $("#studioSaveState").textContent = "已保存";
    }).catch(error => {
      state.dirty = true;
      if (error.status === 409 && state.project === project) {
        showDraftChoice(persistDraft(true), true);
      }
      throw error;
    }).finally(() => { state.saving = null; });
    await state.saving;
    if (state.dirty) return saveCurrent();
  }

  async function resolveDraft(keepDraft) {
    const project = state.project;
    const pending = state.pendingDraft;
    if (!project || !pending) return;
    const key = draftKey(project.project_id);
    const {project:latest} = await api(`/projects/${encodeURIComponent(project.project_id)}`);
    if (state.project !== project || state.pendingDraft !== pending) return;
    state.pendingDraft = null;
    $("#studioDraftRecovery").hidden = true;
    project.revision = latest.revision;
    if (keepDraft) {
      if (!pending.owned) {
        const draft = JSON.parse(pending.raw);
        state.recoveredBackup = {editor:draft.editor, version:draft.version};
        project.studio = draft.studio;
        populateRecipe();
      }
      markChanged();
      await saveCurrent();
    } else {
      clearTimeout(state.saveTimer);
      if (pending.owned) clearDraft(key, pending.raw);
      project.studio = latest.studio;
      state.recoveredBackup = null;
      state.preview = null;
      state.lastDraw = null;
      state.dirty = false;
      $("#studioSaveState").textContent = "已保存";
      renderPreview();
    }
    notice("");
    populateRecipe();
  }

  function syncOtherDrafts() {
    const panel = $("#studioOtherDrafts");
    if (!panel) return;
    const hasOther = Boolean(state.project && otherDrafts(state.project).length > 0);
    panel.hidden = !hasOther;
    if (!hasOther) panel.open = false;
  }

  function bindOtherDrafts() {
    const panel = document.createElement("details");
    panel.id = "studioOtherDrafts";
    panel.hidden = true;
    panel.innerHTML = '<summary>找回其他標籤頁的草稿</summary><label>本機草稿<select></select></label><button type="button">選擇這份草稿</button>';
    $("#studioDraftRecovery").after(panel);
    const select = panel.querySelector("select"), button = panel.querySelector("button");
    let records = [], projectId = "";
    panel.addEventListener("toggle", () => {
      if (!panel.open || !state.project) return;
      projectId = state.project.project_id;
      records = otherDrafts(state.project);
      select.replaceChildren(...records.map(({draft}, i) => new Option(
        new Date(draft.updated).toLocaleString() + " · " + (draft.studio.body || draft.studio.prefix || draft.studio.backend || "").slice(0,80), String(i)
      )));
      if (!records.length) select.add(new Option(translated("沒有其他本機草稿"), ""));
      select.disabled = button.disabled = !records.length;
    });
    button.addEventListener("click", () => action(button, async () => {
      const record = records[Number(select.value)], project = state.project;
      if (!panel.open || !record || project?.project_id !== projectId) return;
      await saveCurrent();
      if (!panel.open || state.project !== project || project.project_id !== projectId) return;
      panel.open = false;
      showDraftChoice(record.raw, false);
      $("#studioRestoreDraft").focus();
    }));
    window.addEventListener?.("storage", () => syncOtherDrafts());
    syncOtherDrafts();
  }
