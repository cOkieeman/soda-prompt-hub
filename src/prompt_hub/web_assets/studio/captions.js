  function captionFormValues(form) {
    const value = {confirmed:form.elements.confirmed.checked};
    ["long","medium","short","json"].forEach(name => { value[name] = form.elements[name].value; });
    return value;
  }

  function persistCaptionDraft() {
    const form = $("#studioCaptionForm");
    if (!form || !state.selectedImage) return;
    const image = state.images.find(item => item.item_id === state.selectedImage);
    const value = {updated_at:image.updated_at, ...captionFormValues(form)};
    try {
      localStorage.setItem(captionKey(state.selectedImage), JSON.stringify(value));
      $("#studioCaptionSaveState").textContent = "標注草稿已保留，完成審核後點保存";
    } catch { notice("標注草稿空間不足，請點保存標注。", true); }
  }

  const captionUndoHistory = new Map();
  function captionUndoStack(itemId) {
    return captionUndoHistory.get(captionKey(itemId)) || [];
  }
  function pushCaptionUndo(imageId) {
    const existing = state.images.find(item => item.item_id === imageId);
    if (!existing) return;
    const key = captionKey(imageId);
    const stack = captionUndoHistory.get(key) || [];
    stack.push({
      caption: JSON.parse(JSON.stringify(existing.caption || {})),
      caption_confirmed: Boolean(existing.caption_confirmed),
    });
    if (stack.length > 10) stack.shift();
    captionUndoHistory.set(key, stack);
  }
  async function undoLastCaptionSave() {
    if (!state.project || !state.selectedImage) return;
    const projectId = state.project.project_id;
    const imageId = state.selectedImage;
    const key = captionKey(imageId);
    const stack = captionUndoHistory.get(key) || [];
    const snapshot = stack.pop();
    if (!snapshot) return notice("当前图片还没有可撤销的保存记录。", true);
    try {
      await api(`/projects/${projectId}/images/${imageId}`, {method:"PUT", body:snapshot});
      try { localStorage.removeItem(key); } catch {}
      await refreshImages();
      if (state.project?.project_id === projectId && state.selectedImage === imageId) {
        const refreshed = state.images.find(item => item.item_id === imageId);
        if (refreshed) {
          if (document.body.dataset.appView === "tagger") renderGraphEditor(refreshed);
          else renderCaptionEditor(imageId);
        }
        const statusEl = $("#studioCaptionSaveState");
        if (statusEl) statusEl.textContent = "已撤销至上次保存的标注";
      }
    } catch (error) {
      stack.push(snapshot);
      throw error;
    }
  }
  async function saveCaption(form) {
    const projectId = state.project.project_id;
    const imageId = state.selectedImage;
    const key = captionKey(imageId);
    pushCaptionUndo(imageId);
    const values = captionFormValues(form);
    const caption = JSON.parse(values.json || "{}");
    ["long","medium","short"].forEach(name => { caption[name] = values[name]; });
    if (caption.graph) {
      caption.graph.detail_caption = caption.long;
      caption.graph.short_caption = caption.short;
      const root = caption.graph.vertices?.find(vertex => vertex.label === "image");
      if (root) (root.descs || []).forEach(description => {
        if (description.label === "detail") description.text = caption.long;
        if (description.label === "short") description.text = caption.short;
      });
    }
    const body = {caption, caption_confirmed:values.confirmed};
    const submit = () => api(`/projects/${projectId}/images/${imageId}`, {method:"PUT", body});
    const previous = captionSaves.get(key);
    const request = previous ? previous.then(submit, submit) : submit();
    captionSaves.set(key, request);
    try {
      await request;
    } finally {
      if (captionSaves.get(key) === request) captionSaves.delete(key);
    }
    if (captionSaves.has(key)) return;
    try {
      const draft = JSON.parse(localStorage.getItem(key) || "null");
      if (draft && Object.keys(values).every(name => draft[name] === values[name])) localStorage.removeItem(key);
    } catch { /* The server save also works without browser storage. */ }
    const currentForm = $("#studioCaptionForm");
    if (state.project?.project_id === projectId && state.selectedImage === imageId && currentForm
        && JSON.stringify(captionFormValues(currentForm)) === JSON.stringify(values)) {
      $("#studioCaptionSaveState").textContent = "標注已保存";
      const undoBtn = $("#studioUndoCaption");
      if (undoBtn) undoBtn.disabled = !captionUndoStack(imageId).length;
    }
    if (state.project?.project_id === projectId) await refreshImages();
  }
