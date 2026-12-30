  async function compileCreative() {
    if (!creativeState.project) return;
    const payload = collectCreative(), projectId = payload.project_id, input = creativeContentSnapshot(payload), run = ++creativeCompileRun;
    const [anima, krea2] = await Promise.all(['anima','krea2'].map(profile_id => creativeJson('/api/creative/compile', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload, profile_id})})));
    if (run !== creativeCompileRun || creativeState.project?.project_id !== projectId || input !== creativeContentSnapshot()) return;
    creativeCompiledInput = input; creativeState.outputs = {anima, krea2}; renderOutput(); renderWorkflowMessage();
  }

  function queueCreativeSave() {
    if (!creativeState.project) return;
    creativeState.iterationMessage = ''; creativeState.iterationMessageProjectId = '';
    if(sceneState.projectId===creativeState.project.project_id&&sceneState.plans.length&&sceneState.input!==sceneInputSnapshot()) { $('#scenePlanStatus').textContent='画面内容已经修改；采用前请重新生成方案，避免使用旧建议。'; $('#confirmScenePlan').disabled=true; }
    $('#creativeSaveState').textContent = '等待自动保存…';
    renderOutput();
    clearTimeout(creativeState.saveTimer);
    clearTimeout(creativeState.compileTimer);
    creativeState.saveTimer = setTimeout(() => saveCreative().catch(showCreativeError), 650);
    creativeState.compileTimer = setTimeout(() => compileCreative().catch(showCreativeError), 160);
  }

  function saveCreative() {
    const projectId = creativeState.project?.project_id;
    if (!projectId) return Promise.resolve();
    const operation = creativeSaveQueue.catch(() => {}).then(() => persistCreativeProject(projectId));
    creativeSaveQueue = operation;
    return operation;
  }

  async function persistCreativeProject(projectId) {
    while (creativeState.project?.project_id === projectId) {
      const payload = collectCreative(), input = creativeContentSnapshot(payload);
      $('#creativeSaveState').textContent = '正在保存到本机…';
      const saved = await creativeJson('/api/creative/projects/' + encodeURIComponent(projectId), {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload, expected_revision:payload.revision})});
      const index = creativeState.projects.findIndex(p => p.project_id === projectId);
      if (index >= 0) creativeState.projects[index] = saved; else creativeState.projects.unshift(saved);
      if (creativeState.project?.project_id !== projectId) return saved;
      const current = collectCreative(), changed = input !== creativeContentSnapshot(current);
      // Keep edits made while saving; advance only the server's revision bookkeeping.
      creativeState.project = changed ? {...saved, ...current, revision:saved.revision, updated_at:saved.updated_at} : saved;
      renderCreativeProjects();
      if (changed) continue;
      const saveState = $('#creativeSaveState'); saveState.textContent = `已保存 · R${saved.revision}`;
      window.playPromptHubStatusPulse?.(saveState);
      Promise.all([loadIterationContext(), refreshProjectJourney()]).catch(showCreativeError);
      return saved;
    }
  }

  async function sendWorkflowProfile() {
    if (!creativeState.project?.project_id) throw new Error('请先建立一个创作项目');
    if (creativeSending || sceneState.applying) return;
    creativeSending = true; setCreativeApplyBusy(true);
    const button = $('#sendWorkflow'); button.disabled = true; button.textContent = '正在投递…';
    try {
      clearTimeout(creativeState.saveTimer); clearTimeout(creativeState.compileTimer);
      await saveCreative(); await compileCreative();
      const profileId = $('#workflowProfile').value, output = creativeState.outputs[creativeState.profile];
      if (!profileId) throw new Error('当前模型类型还没有可用的 ComfyUI 工作流');
      if (creativeCompiledInput !== creativeContentSnapshot() || output?.ready !== true) throw new Error(output?.warnings?.join('；') || '当前 Prompt 尚未就绪，请完成英文内容或重新确认画面方案');
      creativeState.workflowMessageProjectId = creativeState.project.project_id;
      creativeState.workflowMessage = `正在保存生成包，并发送到 ${deviceName()}…`; renderWorkflowProfiles();
      const result = await creativeJson(`/api/workflow-profiles/${encodeURIComponent(profileId)}/tasks`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({project_id:creativeState.project.project_id, low_cost:$('#workflowLowCost').checked})});
      creativeState.workflowMessage = `已发送“${result.profile.label}”。请到“设备连接”的任务状态查看进度和回传图片。`; await refreshProjectJourney();
    } catch (error) {
      creativeState.workflowMessage = `投递失败：${error.message}`;
      throw error;
    } finally {
      creativeSending = false; setCreativeApplyBusy(false);
      button.textContent = `发送到 ${deviceName()}`; renderWorkflowProfiles();
    }
  }

  async function createCreativeProject(seed = {}) {
    if(sceneState.applying) throw new Error('正在采用方案，请稍后再建立项目');
    setCreativeApplyBusy(true);
    try {
    clearTimeout(creativeState.saveTimer);
    if (creativeState.project?.project_id) await saveCreative();
    const project = await creativeJson('/api/creative/projects', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...blankProject(), ...seed})});
    creativeState.project = project; creativeState.sourcing = null; creativeState.sourcingProjectId = ''; creativeState.review = null; creativeState.reviewProjectId = ''; creativeState.projects.unshift(project); renderCreativeProject(); $('#creativeSaveState').textContent = '新项目已保存到本机 · R1'; return project;
    } finally { setCreativeApplyBusy(false); }
  }

  async function loadCreativeMeta() {
    const warnings = [], optional = (request, fallback, label) => request.catch(error => { warnings.push(`${label}：${error.message}`); return fallback; });
    const modelCatalog = creativeJson('/api/models').catch(() => creativeJson('/api/local-models'));
    const [projects, recipes, models, workflowProfiles, windowsModels, windowsLoras] = await Promise.all([creativeJson('/api/creative/projects?limit=100'), optional(creativeJson('/api/creative/recipes'), [], '配方读取失败'), optional(modelCatalog, {available:false,models:[]}, '模型服务读取失败'), optional(creativeJson('/api/workflow-profiles'), [], '工作流读取失败'), optional(window.loadPromptHubResourceCatalog('/api/windows-models',{limit:2000,read:creativeJson}), {results:[]}, '底模清单读取失败'), optional(window.loadPromptHubResourceCatalog('/api/windows-loras',{limit:500,read:creativeJson}), {results:[]}, 'LoRA 清单读取失败')]);
    creativeState.projects = projects; creativeState.recipes = recipes; renderCreativeProjects(); renderCreativeRecipes();
    creativeState.workflowProfiles = workflowProfiles; creativeState.windowsModels=windowsModels.results||[]; creativeState.windowsLoras=windowsLoras.results||[]; renderWorkflowProfiles();
    const select = $('#lmModel'), previousModel = select.value; select.innerHTML = models.models.map(model => `<option value="${escapeHtml(model.id)}" data-source="${escapeHtml(model.source || 'local')}">${model.loaded ? '● ' : ''}${escapeHtml(model.name || model.id)}${model.params ? ` · ${escapeHtml(model.params)}` : ''}</option>`).join('');
    const loaded = models.models.find(model => model.loaded);
    const quickFallback = models.models.find(model => model.id.includes('qwen3.5-9b'));
    const preferred = loaded || quickFallback || models.models[0];
    if (preferred) select.value = preferred.id; else select.innerHTML = '<option value="">暂无可用模型</option>';
    if (models.models.some(model => model.id === previousModel)) select.value = previousModel;
    select.disabled = !preferred;
    const visionModels = models.models.filter(model => model.vision); const visionSelect = $('#visionModel'), previousVision = visionSelect.value, taggerSelect=$('#wd14TaggerModel'), previousTagger=taggerSelect.value;
    const visionOptions = visionModels.map(model => `<option value="${escapeHtml(model.id)}" data-source="${escapeHtml(model.source || 'local')}">${model.loaded ? '● ' : ''}${escapeHtml(model.name || model.id)}${model.params ? ` · ${escapeHtml(model.params)}` : ''}</option>`).join('');
    visionSelect.innerHTML = visionOptions;
    taggerSelect.innerHTML = visionOptions || '<option value="">没有可用视觉模型</option>';
    const loadedVision = visionModels.find(model => model.loaded); const visionFallback = visionModels.find(model => model.id.includes('qwen3.5-9b')); const preferredVision = visionFallback || loadedVision || visionModels[0];
    if (preferredVision) visionSelect.value = preferredVision.id;
    if (visionModels.some(model => model.id === previousVision)) visionSelect.value = previousVision;
    if (visionModels.some(model => model.id === previousTagger)) taggerSelect.value = previousTagger; else if (preferredVision) taggerSelect.value = preferredVision.id;
    creativeState.visionAvailable = Boolean(models.available && visionModels.length); visionSelect.disabled = !creativeState.visionAvailable;
    taggerSelect.disabled = !creativeState.visionAvailable; updateVisionHint(); updateWd14TaggerMode();
    const localCount = Number(models.local_count ?? models.models.filter(model => model.source !== 'external').length); const externalCount = Number(models.external_count ?? models.models.filter(model => model.source === 'external').length);
    $('#lmStatus').textContent = models.available ? `可用模型：LM Studio ${localCount} 个，外部 ${externalCount} 个；默认优先已加载的本地模型。` : '当前没有可用模型，手动编辑与双格式输出仍可使用。';
    if ($('#creativeAiSummary')) $('#creativeAiSummary').textContent = models.available ? '可用' : '未连接 · 可手动编辑';
    if (warnings.length) $('#lmStatus').textContent += ` 部分资源暂不可用：${warnings.join('；')}。可以重新读取模型与清单。`;
    $('#assistCreative').disabled = !models.available || !models.models.length;
    $('#generateScenePlans').disabled=!preferred; $('#generateStyleAdvice').disabled=!preferred;
    try { const taggerConfig = await creativeJson('/api/tagger-config'); creativeState.taggerConfig = taggerConfig; $('#wd14Calibration').textContent = `目前模型 ${taggerConfig.model} · 校准值 general ${taggerConfig.general_threshold} / character ${taggerConfig.character_threshold}`; } catch (error) { $('#wd14Calibration').textContent = `打标模型校准值读取失败：${error.message}`; }
    creativeState.loadedMeta = true;
  }

  async function ensureCreativeProject() {
    if (creativeInit) return creativeInit;
    creativeInit = (async () => {
      if (!creativeState.loadedMeta) await loadCreativeMeta();
      if (!creativeState.project) {
        if (creativeState.projects.length) { creativeState.project = creativeState.projects[0]; renderCreativeProject(); }
        else await createCreativeProject();
      }
      await refreshImportedResults(creativeState.project.project_id);
      checkTagCompletionStatus();
    })();
    try { await creativeInit; } finally { creativeInit = null; }
  }
  window.ensureCreativeProject = ensureCreativeProject;
