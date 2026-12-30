  function referenceKind(image) {
    const value = recipe();
    if (image.role === "mask" || ["img2img", "infill", "outpaint"].includes(value.novelai_mode)) return "img2img";
    return value.reference_modes[image.item_id]?.mode || (value.novelai_mode === "precise" ? "precise" : "vibe");
  }

  function renderReferences() {
    const value = recipe();
    if (!value) return;

    const images = current().images.filter(image => image.kind === "reference");
    const readable = images.filter(image => image.availability !== "missing");
    const selectedReverse = $("#creationReverseImage").value;
    $("#creationReverseImage").innerHTML = '<option value="">選擇圖片</option>' + readable.map(image => `<option value="${escape(image.item_id)}">${escape(image.title)}</option>`).join("");
    if (readable.some(image => image.item_id === selectedReverse)) $("#creationReverseImage").value = selectedReverse;
    const models = current().bootstrap?.reverse_models || [];
    const selectedModel = $("#creationReverseModel").value;
    $("#creationReverseModel").innerHTML = '<option value="">選擇視覺模型</option>' + models.map(model => `<option value="${escape(model.id || model.value)}">${escape(model.label || model.name || model.model)}</option>`).join("");
    if (models.some(m=>(m.id || m.value)===selectedModel)) vision.value=selectedModel;
    else if (models.length===1) vision.selectedIndex=1;
    if (selectedReverse && !primary.value) imageChanged();
    refreshReverse();
    for (const kind of ["img2img", "vibe", "precise"]) {
      const rows = images.filter(image => image.review !== "excluded" && referenceKind(image) === kind);
      $(`[data-reference-count="${kind}"]`).textContent = rows.length || "";
      $(`[data-reference-mount="${kind}"]`).innerHTML = rows.map(image => {
        const options = value.reference_modes[image.item_id] || {};
        const missing = image.availability === "missing";
        const thumbnail = missing ? "" : `<img src="${escape(image.thumbnail_url || image.image_url)}" alt="${escape(image.title)}">`;
        return `<article class="creation-reference-card">${thumbnail}<div><span>${missing ? "圖庫索引已移除" : escape(image.title)}</span><button type="button" data-canvas-remove-reference="${escape(image.item_id)}" aria-label="移除參考圖">${icon("x")}</button></div>${missing || kind === "img2img" ? "" : `<label>${kind === "precise" ? "保真度" : "強度"}<input type="range" min="0" max="1" step="0.05" value="${Number(options[kind === "precise" ? "fidelity" : "strength"] ?? .6)}" data-canvas-ref="${escape(image.item_id)}" data-canvas-ref-field="${kind === "precise" ? "fidelity" : "strength"}"></label>`}</article>`;
      }).join("");
    }
    updateReferenceInputs();
  }

  function updateReferenceInputs() {
    const model = modelName();
    const kinds = new Set();
    if (recipe()?.novelai_mode === "mixed") {
      for (const image of current().images) {
        if (image.kind === "reference" && image.review !== "excluded") kinds.add(referenceKind(image));
      }
    }
    const mixed = kinds.has("precise") && kinds.has("vibe");
    for (const input of referenceInputs) {
      const kind = input.dataset.canvasReference;
      const note = $(`[data-reference-capability="${kind}"]`);
      const unsupported = kind === "precise" ? Boolean(model && !model.startsWith("nai-diffusion-4-5")) :
        kind === "vibe" && model.startsWith("nai-diffusion-5");
      if (note) {
        note.hidden = !unsupported && !mixed;
        note.textContent = translate(unsupported ? "目前模型不支援此參考方式，請在參數中選擇 V4.5。" :
          "NovelAI 無法同時使用 Vibe 與 Precise，請選用一種參考方式後再生成。");
      }
      input.disabled = state.referenceImporting || unsupported;
    }
  }

  async function api(path, options = {}) {
    const response = await fetch(path, options);
    const result = await response.json();
    if (!response.ok) throw Error(result.detail || translate("請求失敗"));
    return result;
  }

  function showError(error) {
    $("#studioStatus").textContent = error.message;
    $("#studioStatus").dataset.error = "true";
  }

  async function importReference(input, status) {
    const kind = input.dataset.canvasReference;
    const files = [...input.files];
    input.value = "";
    const project = current().project;
    if (!files.length || !project || state.referenceImporting) return;
    const projectId = project.project_id;
    const role = {vibe: "style", precise: "identity", img2img: "composition", reverse: "identity"}[kind];
    const mode = kind === "img2img" ? $("#creationImageMode").value : "mixed";
    if (kind === "reverse") cancelReverse();
    const imported = {};
    let reverseImage = "";
    let uploadError;
    state.referenceImporting = true;
    status.hidden = false;
    status.dataset.error = "false";
    status.textContent = translate("正在加入圖片…");
    updateReferenceInputs();
    try {
      await window.SodaStudio.save();
      for (const file of files) {
        if (current().project !== project) return;
        try {
          const image = await api(`/api/studio/projects/${projectId}/images?kind=reference&role=${role}&reverse_only=${kind === "reverse"}&filename=${encodeURIComponent(file.name)}`, {method: "POST", headers: {"Content-Type": file.type}, body: file});
          const changes = {};
          if (kind !== "reverse") {
            if (image.review === "excluded") changes.review = "pending";
            if (image.role !== role) changes.role = role;
          }
          if (Object.keys(changes).length) {
            await api(`/api/studio/projects/${projectId}/images/${image.item_id}`, {
              method: "PUT",
              headers: {"Content-Type": "application/json"},
              body: JSON.stringify({...changes, expected_updated_at: image.updated_at}),
            });
          }
          if (kind === "reverse") reverseImage = image.item_id;
          else imported[image.item_id] = {mode: kind === "precise" ? "precise" : "vibe", strength: .6, information: 1, fidelity: .6};
        } catch (error) {
          uploadError = error;
          break;
        }
      }
      if (current().project !== project) return;
      if (Object.keys(imported).length) {
        setFields({reference_modes: {...recipe().reference_modes, ...imported}, novelai_mode: mode});
        await window.SodaStudio.refresh();
        await window.SodaStudio.save();
      }
      if (reverseImage) {
        await window.SodaStudio.refresh();
        if (current().project === project) { primary.value = reverseImage; imageChanged(); }
      }
      if (uploadError) throw uploadError;
      status.textContent = translate("已加入圖片");
    } catch (error) {
      status.dataset.error = "true";
      status.textContent = translate("加入圖片失敗") + " · " + error.message;
    } finally {
      if (current().project !== project) status.hidden = true;
      state.referenceImporting = false;
      updateReferenceInputs();
    }
  }
