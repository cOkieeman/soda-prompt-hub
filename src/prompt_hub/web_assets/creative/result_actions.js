  async function uploadResultImage() {
    await ensureCreativeProject(); const file = $('#resultImageFile').files?.[0];
    if (!file) throw new Error('请先选择一张 PNG、JPEG 或 WebP 结果图');
    if (file.size > 25 * 1024 * 1024) throw new Error('结果图不能超过 25 MiB');
    await saveCreative(); const button = $('#uploadResultImage'); button.disabled = true; button.textContent = '正在导入…'; $('#resultReviewStatus').textContent = '正在校验图片并生成本地缩略图…';
    try {
      const response = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/results?filename=${encodeURIComponent(file.name)}&expected_revision=${creativeState.project.revision}`, {method:'POST', headers:{'Content-Type':file.type || 'application/octet-stream'}, body:file});
      if (!mergeCreativeResultProject(response.project)) return;
      $('#resultImageFile').value = ''; renderResultGallery(); $('#resultReviewStatus').textContent = `已导入 ${response.asset.filename}；图片只保存在本机。`;
    } finally { button.disabled = false; button.textContent = '导入结果图'; }
  }

  async function updateDatasetAsset(assetId, values, message) {
    await saveCreative();
    const response = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/results/${encodeURIComponent(assetId)}/dataset`, {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({profile_id:creativeState.datasetProfile, ...values, expected_revision:creativeState.project.revision})});
    if (!mergeCreativeResultProject(response.project)) return;
    creativeState.datasetMessageProjectId = response.project.project_id; creativeState.datasetMessage = message; renderResultGallery(); renderCreativeProjects(); await refreshProjectJourney();
  }

  async function toggleDatasetAsset(assetId) {
    const asset = (creativeState.project?.generation?.result_assets || []).find(item => item.asset_id === assetId); if (!asset) return;
    const selected = asset.dataset_selected !== true;
    await updateDatasetAsset(assetId, {selected}, selected ? '已加入精选；导出时会包含原图与说明文件。' : '已移出精选；原始结果图仍保留在项目中。');
  }

  async function saveDatasetCaption(assetId) {
    const input = document.querySelector(`[data-dataset-caption="${CSS.escape(assetId)}"]`); if (!input) return;
    const caption = input.value, hasCaption = Boolean(caption.trim()), key = `${creativeState.project.project_id}:${assetId}:${creativeState.datasetProfile}`;
    await updateDatasetAsset(assetId, {caption_override:caption}, hasCaption ? '已保存这张图当前格式的说明文字。' : '已清除单图修改；导出时使用项目生成的说明文字。');
    if (resultCaptionDrafts.get(key) === caption) resultCaptionDrafts.delete(key);
  }

  function wd14Payload() {
    const tagger=$('#wd14TaggerMode').value, model=$('#wd14TaggerModel').value;
    if(tagger==='model' && !model) throw new Error('请先选择用于打标的视觉模型');
    return {tagger, model, limit:80};
  }

  function applyDatasetProject(project, message) {
    if (!mergeCreativeResultProject(project)) return;
    creativeState.datasetMessageProjectId = project.project_id; creativeState.datasetMessage = message; renderResultGallery(); renderCreativeProjects();
  }

  function mergeCreativeResultProject(project) {
    const index = creativeState.projects.findIndex(item => item.project_id === project.project_id);
    if (index >= 0) creativeState.projects[index] = project; else creativeState.projects.unshift(project);
    if (creativeState.project?.project_id !== project.project_id) return false;
    // Image operations update result records, never the active prompt or controls.
    creativeState.project.generation = {...creativeState.project.generation, result_assets:project.generation?.result_assets || []};
    creativeState.project.revision = Math.max(creativeState.project.revision || 0, project.revision || 0);
    return true;
  }

  async function tagResultAsset(assetId) {
    const payload=wd14Payload(), label=payload.tagger==='model'?'模型':'WD14';
    if (payload.tagger === 'wd14' && !(await window.ensureLocalTagger(creativeState.taggerConfig?.id))) return;
    await saveCreative(); const button = document.querySelector(`[data-wd14-tag="${CSS.escape(assetId)}"]`); if (button) { button.disabled = true; button.textContent = `${label} 打标中…`; }
    creativeState.datasetMessageProjectId = creativeState.project.project_id; creativeState.datasetMessage = payload.tagger==='model'?`正在使用 ${payload.model} 生成标签草稿…`:'正在本机使用 WD14 分析图片…'; $('#datasetExportStatus').textContent = creativeState.datasetMessage;
    try {
      const response = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/results/${encodeURIComponent(assetId)}/tag`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload, expected_revision:creativeState.project.revision})});
      applyDatasetProject(response.project, `${label} 已生成 ${response.asset.wd14_tagging?.general?.length || 0} 个 general 标签；请审核后确认。`);
    } finally { if (button) { button.disabled = false; button.textContent = `用 ${label} 生成标签`; } }
  }

  async function tagSelectedDataset() {
    const payload=wd14Payload(), label=payload.tagger==='model'?'模型':'WD14';
    if (payload.tagger === 'wd14' && !(await window.ensureLocalTagger(creativeState.taggerConfig?.id))) return;
    await saveCreative(); const button = $('#tagSelectedDataset'); button.disabled = true; button.textContent = '精选图片打标中…';
    creativeState.datasetMessageProjectId = creativeState.project.project_id; creativeState.datasetMessage = '正在逐张处理精选图片，请保持页面打开…'; $('#datasetExportStatus').textContent = creativeState.datasetMessage;
    try {
      const response = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/dataset-tag`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload, expected_revision:creativeState.project.revision})});
      const suffix = response.failed_count ? `；${response.failed_count} 张失败，可单独重试` : '';
      applyDatasetProject(response.project, `${label} 已完成 ${response.tagged_count}/${response.selected_count} 张${suffix}。`);
    } finally { button.textContent = '打标全部精选'; renderResultGallery(); }
  }

  async function saveWd14Review(assetId, confirmAnima) {
    const input = document.querySelector(`[data-wd14-draft="${CSS.escape(assetId)}"]`); if (!input) return;
    await saveCreative(); const response = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/results/${encodeURIComponent(assetId)}/tag-review`, {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({draft_tags:input.value, confirm_anima:confirmAnima, expected_revision:creativeState.project.revision})});
    applyDatasetProject(response.project, confirmAnima ? '已确认写入此图的 Anima 标签；Krea 2 图片说明没有变化。' : '已保存 WD14 审核草稿，尚未改变导出时使用的标签。');
  }

  async function exportDataset() {
    await saveCreative(); const button = $('#exportDataset'); button.disabled = true; button.textContent = '正在打包…';
    try {
      const response = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/dataset-export`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({profile_id:creativeState.datasetProfile, expected_revision:creativeState.project.revision})});
      creativeState.datasetMessageProjectId = creativeState.project.project_id; creativeState.datasetMessage = `已导出 ${response.item_count} 张，文件保存在本机 exports/datasets。`; renderResultGallery();
      const link = document.createElement('a'); link.href = response.download_url; link.download = response.filename; document.body.appendChild(link); link.click(); link.remove();
    } finally { button.textContent = '导出精选数据集 ZIP'; renderResultGallery(); }
  }

  async function analyzeResultAsset(assetId) {
    const model = $('#visionModel').value; if (!model) throw new Error('没有可用的本地视觉模型');
    const buttons = [...document.querySelectorAll('[data-review-asset]')]; buttons.forEach(button => { button.disabled = true; });
    $('#resultReviewStatus').textContent = `正在由 ${model} 分析图片；本地大模型通常需要约 1–3 分钟，外部模型通常更快…`;
    try {
      clearTimeout(creativeState.saveTimer); await saveCreative(); const projectId=creativeState.project.project_id;
      const endpoint=creativeState.project.generation?.scene_plan?`/api/creative/projects/${encodeURIComponent(projectId)}/scene-review/${encodeURIComponent(assetId)}`:`/api/creative/projects/${encodeURIComponent(projectId)}/results/${encodeURIComponent(assetId)}/analyze`;
      const review=await creativeJson(endpoint, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({model})});
      if(creativeState.project?.project_id!==projectId) return;
      creativeState.review=review; creativeState.reviewAssetId = assetId; creativeState.reviewProjectId = projectId; renderReviewProposal(); $('#resultReviewStatus').textContent = '图片分析已经完成，当前只是预览；请确认是否保存到项目。';
    } finally { buttons.forEach(button => { button.disabled = false; }); }
  }

  async function applyResultReview(fillEmptySlots) {
    if (!creativeState.review || !creativeState.reviewAssetId || creativeState.reviewProjectId !== creativeState.project?.project_id || sceneState.applying) return;
    setCreativeApplyBusy(true);
    try {
      clearTimeout(creativeState.saveTimer); await saveCreative();
      const updated = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/results/${encodeURIComponent(creativeState.reviewAssetId)}/apply`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({analysis:creativeState.review, fill_empty_slots:fillEmptySlots, expected_revision:creativeState.project.revision})});
      acceptCreativeProject(updated); $('#resultReviewStatus').textContent = fillEmptySlots ? '已补充空白且未锁定的部分，并写入实测备注。' : '已把图片分析写入实测备注；画面设置没有变化。';
    } finally { setCreativeApplyBusy(false); }
  }

  async function branchResultReview() {
    if (!creativeState.review || !creativeState.reviewAssetId || creativeState.reviewProjectId !== creativeState.project?.project_id || sceneState.applying) return;
    setCreativeApplyBusy(true);
    try {
    await saveCreative(); const parentProjectId = creativeState.project.project_id;
    $('#resultReviewStatus').textContent = '正在创建下一版项目；旧项目不会改变…';
    const nextProject = await creativeJson(`/api/creative/projects/${encodeURIComponent(parentProjectId)}/results/${encodeURIComponent(creativeState.reviewAssetId)}/branch`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({analysis:creativeState.review, expected_revision:creativeState.project.revision})});
    creativeState.projects.unshift(nextProject); creativeState.project = nextProject; creativeState.review = null; creativeState.reviewAssetId = ''; creativeState.reviewProjectId = ''; creativeState.sourcing = null; creativeState.sourcingProjectId = ''; renderCreativeProject(); $('#resultReviewStatus').textContent = `已创建第 ${iterationOf(nextProject)} 版；旧结果图没有复制，请根据修改说明开始调整。`;
    } finally { setCreativeApplyBusy(false); }
  }

  async function applyIterationSuggestions() {
    if (!creativeState.project?.project_id || sceneState.applying) return;
    setCreativeApplyBusy(true);
    try {
    await saveCreative(); const button = $('#applyIterationSuggestions'); button.disabled = true; button.textContent = '正在填入…';
    const response = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/iteration/apply`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({expected_revision:creativeState.project.revision})});
    creativeState.project = response.project; creativeState.iteration = response.iteration; creativeState.iterationProjectId = response.project.project_id; creativeState.iterationMessageProjectId = response.project.project_id; creativeState.iterationMessage = response.applied_slots.length ? `已填入：${response.applied_slots.map(slot => slotsMeta[slot]?.[0] || slot).join('、')}。` : '没有可填入的槽位；锁定和已有内容均保持不变。';
    const index = creativeState.projects.findIndex(project => project.project_id === response.project.project_id); if (index >= 0) creativeState.projects[index] = response.project;
    renderCreativeProject();
    } finally { setCreativeApplyBusy(false); renderIterationPanel(); }
  }
