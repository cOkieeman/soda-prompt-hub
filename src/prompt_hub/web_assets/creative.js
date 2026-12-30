(() => {
  const deviceName = () => window.getPromptHubDeviceName?.() || 'Windows 绘图设备';
  const slotsMeta = {
    character: ['角色', '人物身份、外观、发色、瞳色与稳定特征'], outfit: ['服装', '衣物、材质、配饰与穿着方式'],
    action: ['动作', '姿态、手部动作、表情与互动'], composition: ['构图', '景别、机位、视角与主体位置'],
    scene: ['场景', '地点、环境物件、天气与时间'], lighting: ['灯光', '光向、色温、明暗与氛围'], style: ['画风', '媒介、审美、质感、LoRA 与风格词']
  };
  const safetyLabels = {sfw:'普通',suggestive:'轻度成人向',adult:'成人向','explicit-adult':'明确成人向',unrated:'尚未分级'};
  const wd14RatingLabels = {general:'普通',sensitive:'轻度成人向',questionable:'成人向',explicit:'明确成人向',unknown:'尚未判断'};
  const creativeState = {taggerConfig: null, project: null, projects: [], recipes: [], outputs: {}, profile: 'anima', tagStatus: null, tagDownloading: false, workflowProfiles: [], windowsModels: [], windowsLoras: [], workflowLoraPickerOpen: false, workflowLoraQuery: '', workflowLoraFolder: '', workflowMessage: '', workflowMessageProjectId: '', datasetProfile: 'anima', datasetMessage: '', datasetMessageProjectId: '', journey: null, journeyProjectId: '', journeyRun: 0, suggestion: null, sourcing: null, sourcingProjectId: '', sourcingRun: 0, review: null, reviewAssetId: '', reviewProjectId: '', iteration: null, iterationProjectId: '', iterationRun: 0, iterationMessage: '', iterationMessageProjectId: '', ocSeed: null, visionAvailable: false, saveTimer: null, compileTimer: null, loadedMeta: false};
  const sceneState = {projectId:'', plans:[], selectedPlanId:'', preview:null, input:'', run:0, loading:false, generating:false, applying:false, style:null, styleProjectId:'', styleProfileId:'', stylePreview:null};
  let creativeSaveQueue = Promise.resolve(), creativeInit = null, creativeCompileRun = 0, creativeCompiledInput = '', creativeSending = false;
  const resultCaptionDrafts = new Map();

  function setCreativeStage(stage, focus = false) {
    if (!['design', 'generation', 'review'].includes(stage)) return;
    hideTagDropdown();
    document.querySelectorAll('[data-creative-panel]').forEach(panel => { panel.hidden = panel.dataset.creativePanel !== stage; });
    document.querySelectorAll('[data-creative-stage]').forEach(button => {
      const active = button.dataset.creativeStage === stage;
      button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
      if (active && focus) button.focus();
    });
    $('#creativePage').dataset.stage = stage;
  }
  window.openCreativeStage = stage => setCreativeStage(stage);
  document.querySelectorAll('[data-creative-stage], [data-creative-stage-link]').forEach(button => button.addEventListener('click', () => setCreativeStage(button.dataset.creativeStage || button.dataset.creativeStageLink)));
  document.querySelector('.creative-stage-tabs').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const stages = ['design', 'generation', 'review'], current = stages.indexOf(document.querySelector('[data-creative-stage][aria-selected="true"]').dataset.creativeStage);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (current + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
    setCreativeStage(stages[next], true);
  });
  $('#creativePreviewToggle').addEventListener('click', () => {
    const button = $('#creativePreviewToggle'), expanded = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(expanded)); $('#creativeOutputRail').classList.toggle('is-preview-open', expanded);
  });

  function creativeContentSnapshot(project = collectCreative()) {
    const {revision, expected_revision, created_at, updated_at, ...content} = project;
    const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
    return JSON.stringify(stable(content));
  }

  async function creativeJson(url, options = {}) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(window.promptHubErrorMessage?.(data, response.status) || (typeof data.detail === 'string' ? data.detail : `请求失败（${response.status}）`));
    return data;
  }

  function slotTemplate() {
    return Object.entries(slotsMeta).map(([key, meta]) => `<div class="slot-card" data-slot-card="${key}"><div class="slot-head"><div><label>${meta[0]}</label><small>${meta[1]}</small></div><button class="slot-lock" data-lock-slot="${key}" aria-pressed="false">可以编辑</button></div><textarea data-slot-input="${key}" placeholder="填写 ${meta[0]} 内容…"></textarea></div>`).join('');
  }

  function blankProject() {
    return {title:'未命名绘图项目', brief_zh:'', safety_mode:'sfw', target_profile:'anima', character_id:'', slots:Object.fromEntries(Object.keys(slotsMeta).map(k => [k, ''])), slot_locks:Object.fromEntries(Object.keys(slotsMeta).map(k => [k, false])), references:[], generation:{}, lineage:{}, test_notes:''};
  }

  function iterationOf(project) { const value = Number(project?.lineage?.iteration); return Number.isInteger(value) && value > 0 ? value : 1; }

  /* @include creative/projects.js */

  /* @include creative/result_cards.js */

  /* @include creative/workflow.js */

  /* @include creative/persistence.js */

  /* @include creative/tag_completion.js */

  /* @include creative/sourcing.js */

  /* @include creative/result_actions.js */

  /* @include creative/characters.js */

  /* @include creative/scenes.js */
  function showCreativeError(error) { $('#creativeSaveState').textContent = `操作失败：${error.message}`; console.error(error); }
  function showResultReviewError(error) { setCreativeStage('review'); $('#resultReviewStatus').textContent = `结果图操作失败：${error.message}`; $('#datasetExportStatus').textContent = `操作失败：${error.message}`; showCreativeError(error); }

  $('#creativeSlots').innerHTML = slotTemplate();
  $('#ocSeedModal').addEventListener('change', updateOcSeedPreview);
  $('#ocSeedModal').addEventListener('click', event => { if (event.target.closest('[data-oc-seed-close]')) closeOcSeed(); });
  $('#applyOcSeed').addEventListener('click', () => applyOcSeed().catch(showCreativeError));
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#ocSeedModal').hidden) closeOcSeed(); });
  $('#refreshProjectJourney').addEventListener('click',()=>refreshProjectJourney().catch(showCreativeError));
  $('#projectJourneyGrid').addEventListener('click',event=>{ const button=event.target.closest('[data-journey-action]'); if(!button) return; const stage=button.dataset.journeyAction,view=button.dataset.journeyView,target=button.dataset.journeyTarget; if(stage==='dataset'&&!target) { syncProjectDataset().catch(showCreativeError); return; } window.setPromptHubView?.(view).then(()=>{ if(view==='datasets'&&target) return window.openDatasetWorkspace?.(target,stage==='delivery'?5:0); if(view==='creative') { setCreativeStage(stage==='generation'?'generation':stage==='results'?'review':'design'); if(stage==='prompts') { $('#creativeOutputRail').classList.add('is-preview-open'); $('#creativePreviewToggle').setAttribute('aria-expanded','true'); } } const targets={inspiration:'#creativeBrief',prompts:'.output-rail',generation:'.workflow-dispatch',results:'#creativeResultsSection'}; document.querySelector(targets[stage]||'.creative-editor')?.scrollIntoView({behavior:'smooth',block:'start'}); }).catch(showCreativeError); });
  $('#newCreativeProject').addEventListener('click', () => createCreativeProject().catch(showCreativeError));
  ['creativeTitle','creativeBrief','creativeSafety','creativeNotes','genWidth','genHeight','genSteps','genCfg','genSeed','genResults'].forEach(id => $('#' + id).addEventListener('input', queueCreativeSave));
  $('#creativeSlots').addEventListener('input', queueCreativeSave);
  $('#creativeSlots').addEventListener('input', (event) => {
    const textarea = event.target.closest('[data-slot-input]');
    if (!textarea) return;
    if (creativeState.profile !== 'anima') {
      hideTagDropdown();
      return;
    }
    const token = getTagTokenAtCursor(textarea);
    if (!token || !token.query) {
      hideTagDropdown();
      return;
    }
    activeTagInput = textarea;
    activeTagSlot = textarea.dataset.slotInput;
    clearTimeout(tagFetchTimer);
    tagFetchTimer = setTimeout(async () => {
      tagAbortController?.abort();
      tagAbortController = new AbortController();
      try {
        const data = await creativeJson(`/api/tag-completions?q=${encodeURIComponent(token.query)}&limit=15`, {
          signal: tagAbortController.signal,
        });
        if (!data.installed) {
          creativeState.tagStatus = { installed: false };
          renderTagCompletionBanner();
          hideTagDropdown();
          return;
        }
        if (!data.results || !data.results.length) {
          hideTagDropdown();
          return;
        }
        tagCandidates = data.results;
        tagSelectedIndex = 0;
        renderTagDropdown();
      } catch (err) {
        if (err.name !== 'AbortError') hideTagDropdown();
      }
    }, 120);
  });
  $('#creativeSlots').addEventListener('keydown', (event) => {
    const textarea = event.target.closest('[data-slot-input]');
    if (!textarea || creativeState.profile !== 'anima') return;
    const dropdown = $('#tagAutocompleteDropdown');
    if (!dropdown || dropdown.hidden || !tagCandidates.length) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      tagSelectedIndex = (tagSelectedIndex + 1) % tagCandidates.length;
      updateTagHighlight();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      tagSelectedIndex = (tagSelectedIndex - 1 + tagCandidates.length) % tagCandidates.length;
      updateTagHighlight();
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      const candidate = tagCandidates[tagSelectedIndex];
      if (candidate) selectTagCandidate(candidate);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      hideTagDropdown();
    }
  });
  $('#tagAutocompleteDropdown').addEventListener('mousedown', (event) => {
    event.preventDefault();
    const itemEl = event.target.closest('[data-tag-index]');
    if (!itemEl) return;
    const idx = Number(itemEl.dataset.tagIndex);
    const candidate = tagCandidates[idx];
    if (candidate) selectTagCandidate(candidate);
  });
  $('#tagAutocompleteDropdown').addEventListener('mouseover', (event) => {
    const itemEl = event.target.closest('[data-tag-index]');
    if (!itemEl) return;
    tagSelectedIndex = Number(itemEl.dataset.tagIndex);
    updateTagHighlight();
  });
  $('#tagCompletionBanner').addEventListener('click', (event) => {
    const downloadBtn = event.target.closest('[data-tag-action="download"]');
    if (downloadBtn) {
      triggerTagDownload().catch(showCreativeError);
      return;
    }
    const dismissBtn = event.target.closest('[data-tag-action="dismiss"]');
    if (dismissBtn) {
      $('#tagCompletionBanner').hidden = true;
    }
  });
  document.addEventListener('mousedown', (event) => {
    const dropdown = $('#tagAutocompleteDropdown');
    if (dropdown && !dropdown.hidden && !dropdown.contains(event.target) && event.target !== activeTagInput) {
      hideTagDropdown();
    }
  });
  window.addEventListener('scroll', () => {
    hideTagDropdown();
  }, { passive: true });
  $('#creativeSlots').addEventListener('click', event => { const button = event.target.closest('[data-lock-slot]'); if (!button || !creativeState.project) return; creativeState.project = collectCreative(); const key = button.dataset.lockSlot; creativeState.project.slot_locks[key] = !creativeState.project.slot_locks[key]; renderCreativeProject(); queueCreativeSave(); });
  $('#creativeReferences').addEventListener('click', event => { const button = event.target.closest('[data-remove-reference]'); if (!button) return; creativeState.project.references.splice(Number(button.dataset.removeReference), 1); renderCreativeReferences(); queueCreativeSave(); });
  $('#creativeProjectList').addEventListener('click', event => { const button = event.target.closest('[data-project-id]'); if (button && button.dataset.projectId !== creativeState.project?.project_id) openCreativeProject(button.dataset.projectId).catch(showCreativeError); });
  $('#sourceCreative').addEventListener('click', () => runCreativeSourcing().catch(showCreativeError));
  $('#closeSourcing').addEventListener('click', () => { $('#sourcingPanel').hidden = true; });
  $('#sourcingGroups').addEventListener('click', async event => { const button = event.target.closest('[data-source-slot]'); if (!button || !creativeState.sourcing) return; const group = creativeState.sourcing.slots?.[button.dataset.sourceSlot]; const item = group?.candidates?.[Number(button.dataset.sourceIndex)]; if (!item) return; try { await addEntryToCreative(item, button.dataset.sourceSlot); renderSourcing(); } catch(error) { showCreativeError(error); } });
  $('#creativeBrief').addEventListener('input', () => { if (creativeState.sourcing) $('#sourcingRailStatus').textContent = '创作想法已变化，请重新取材。'; });
  $('#visionModel').addEventListener('change', updateVisionHint);
  $('#wd14TaggerMode').addEventListener('change',updateWd14TaggerMode);
  $('#wd14TaggerModel').addEventListener('change',updateWd14TaggerMode);
  $('#uploadResultImage').addEventListener('click', () => uploadResultImage().catch(showResultReviewError));
  $('#datasetProfile').addEventListener('change', event => { creativeState.datasetProfile = event.target.value; creativeState.datasetMessage = ''; renderResultGallery(); });
  $('#tagSelectedDataset').addEventListener('click', () => tagSelectedDataset().catch(showResultReviewError));
  $('#exportDataset').addEventListener('click', () => exportDataset().catch(showResultReviewError));
  $('#resultGallery').addEventListener('input', event => { const caption = event.target.closest('[data-dataset-caption]'); if (caption && creativeState.project) resultCaptionDrafts.set(`${creativeState.project.project_id}:${caption.dataset.datasetCaption}:${creativeState.datasetProfile}`, caption.value); const input = event.target.closest('[data-wd14-draft]'); if (!input) return; const asset = (creativeState.project?.generation?.result_assets || []).find(item => item.asset_id === input.dataset.wd14Draft); if (asset?.wd14_tagging) asset.wd14_tagging.draft_tags = input.value; });
  $('#resultGallery').addEventListener('click', event => {
    const language = event.target.closest('[data-toggle-tag-language]'); if (language) { window.toggleTagDisplayLanguage?.(); return; }
    const chip = event.target.closest('[data-wd14-chip]'); if (chip) { toggleWd14Chip(chip.dataset.wd14Chip, chip.dataset.tagValue); return; }
    const toggle = event.target.closest('[data-dataset-toggle]'); if (toggle) { toggleDatasetAsset(toggle.dataset.datasetToggle).catch(showResultReviewError); return; }
    const tag = event.target.closest('[data-wd14-tag]'); if (tag) { tagResultAsset(tag.dataset.wd14Tag).catch(showResultReviewError); return; }
    const saveTags = event.target.closest('[data-save-wd14]'); if (saveTags) { saveWd14Review(saveTags.dataset.saveWd14, false).catch(showResultReviewError); return; }
    const confirmTags = event.target.closest('[data-confirm-wd14]'); if (confirmTags) { saveWd14Review(confirmTags.dataset.confirmWd14, true).catch(showResultReviewError); return; }
    const saveCaption = event.target.closest('[data-save-caption]'); if (saveCaption) { saveDatasetCaption(saveCaption.dataset.saveCaption).catch(showResultReviewError); return; }
    const review = event.target.closest('[data-review-asset]'); if (review) analyzeResultAsset(review.dataset.reviewAsset).catch(showResultReviewError);
  });
  window.addEventListener('tag-language-change', renderResultGallery);
  $('#applyReviewSlots').addEventListener('click', () => applyResultReview(true).catch(showResultReviewError));
  $('#applyReviewNotes').addEventListener('click', () => applyResultReview(false).catch(showResultReviewError));
  $('#branchReview').addEventListener('click', () => branchResultReview().catch(showResultReviewError));
  $('#applyIterationSuggestions').addEventListener('click', () => applyIterationSuggestions().catch(showCreativeError));
  $('#closeReview').addEventListener('click', () => { creativeState.review = null; $('#reviewProposal').hidden = true; });
  document.querySelectorAll('[data-profile]').forEach(button => button.addEventListener('click', () => { creativeState.profile = button.dataset.profile; creativeState.project.target_profile = creativeState.profile; document.querySelectorAll('[data-profile]').forEach(b => b.classList.toggle('active', b === button)); hideTagDropdown(); renderTagCompletionBanner(); renderOutput(); renderWorkflowProfiles(); queueCreativeSave(); }));
  $('#workflowProfile').addEventListener('change',()=>{ creativeState.workflowLoraPickerOpen=false; creativeState.workflowLoraQuery=''; creativeState.workflowLoraFolder=''; renderWorkflowProfiles(); });
  $('#workflowLowCost').addEventListener('change', renderWorkflowProfiles);
  $('#workflowControlList').addEventListener('change',()=>{ saveWorkflowControlsFromForm(); renderWorkflowControls(); });
  $('#workflowSampler').addEventListener('change',saveWorkflowControlsFromForm);
  $('#workflowScheduler').addEventListener('change',saveWorkflowControlsFromForm);
  $('#workflowLoraRows').addEventListener('change',saveWorkflowControlsFromForm);
  $('#workflowLoraRows').addEventListener('click',event=>{ const button=event.target.closest('[data-workflow-lora-remove]'); if(!button) return; const profile=selectedWorkflowProfile(); if(!profile) return; const stored=storedWorkflowControls(profile.profile_id),loras=Array.isArray(stored.loras)?stored.loras.slice():[]; loras.splice(Number(button.dataset.workflowLoraRemove),1); const all={...(creativeState.project.generation?.workflow_controls||{})}; all[profile.profile_id]={...stored,loras}; creativeState.project.generation={...(creativeState.project.generation||{}),workflow_controls:all}; renderWorkflowControls(); queueCreativeSave(); });
  $('#workflowAddLora').addEventListener('click',()=>{ creativeState.workflowLoraPickerOpen=!creativeState.workflowLoraPickerOpen; renderWorkflowControls(); if(creativeState.workflowLoraPickerOpen) queueMicrotask(()=>$('#workflowLoraSearch').focus()); });
  $('#workflowLoraPickerClose').addEventListener('click',()=>{ creativeState.workflowLoraPickerOpen=false; $('#workflowLoraPicker').hidden=true; });
  $('#workflowLoraSearch').addEventListener('input',event=>{ creativeState.workflowLoraQuery=event.target.value; const profile=selectedWorkflowProfile(); if(profile) renderWorkflowLoraPicker(profile,new Set((storedWorkflowControls(profile.profile_id).loras||[]).map(item=>item.lora_id))); });
  $('#workflowLoraFolder').addEventListener('change',event=>{ creativeState.workflowLoraFolder=event.target.value; const profile=selectedWorkflowProfile(); if(profile) renderWorkflowLoraPicker(profile,new Set((storedWorkflowControls(profile.profile_id).loras||[]).map(item=>item.lora_id))); });
  $('#workflowLoraResults').addEventListener('click',event=>{ const button=event.target.closest('[data-workflow-lora-pick]'),profile=selectedWorkflowProfile(); if(!button||!profile) return; const stored=storedWorkflowControls(profile.profile_id),loras=Array.isArray(stored.loras)?stored.loras.slice():[],loraId=button.dataset.workflowLoraPick; if(loras.some(item=>item.lora_id===loraId)||loras.length>=Number(profile.controls?.max_additional_loras||4)) return; loras.push({lora_id:loraId,strength:0.8}); const all={...(creativeState.project.generation?.workflow_controls||{})}; all[profile.profile_id]={...stored,loras}; creativeState.project.generation={...(creativeState.project.generation||{}),workflow_controls:all}; renderWorkflowControls(); queueCreativeSave(); });
  $('#sendWorkflow').addEventListener('click', () => sendWorkflowProfile().catch(showCreativeError));
  document.querySelectorAll('[data-copy-output]').forEach(button => button.addEventListener('click', async () => { const text = creativeState.outputs[creativeState.profile]?.[button.dataset.copyOutput] || ''; await navigator.clipboard.writeText(text); button.textContent = '已复制'; setTimeout(() => {button.textContent = '复制';}, 1200); }));
  $('#saveRecipe').addEventListener('click', async () => { try { await saveCreative(); const recipe = await creativeJson('/api/creative/recipes', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({project_id:creativeState.project.project_id, name:$('#recipeName').value.trim()})}); creativeState.recipes.unshift(recipe); renderCreativeRecipes(); $('#recipeName').value=''; $('#creativeSaveState').textContent='配方已保存'; } catch (error) { showCreativeError(error); } });
  $('#creativeRecipeList').addEventListener('click', event => { const button = event.target.closest('[data-recipe-id]'); if (!button) return; const recipe = creativeState.recipes.find(r => r.recipe_id === button.dataset.recipeId); if (!recipe?.snapshot?.project) return; const keep = {project_id:creativeState.project.project_id, created_at:creativeState.project.created_at}; creativeState.project = {...recipe.snapshot.project, ...keep}; renderCreativeProject(); queueCreativeSave(); });
  $('#exportCreative').addEventListener('click', async () => { try { await saveCreative(); const data = await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/export`); const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}); const link = document.createElement('a'); link.href=URL.createObjectURL(blob); link.download=(creativeState.project.title || 'creative-project').replace(/[\\/:*?"<>|]/g,'-') + '.json'; link.click(); URL.revokeObjectURL(link.href); $('#creativeSaveState').textContent='双格式 JSON 已导出'; } catch(error) { showCreativeError(error); } });
  async function assistCreative() {
    const payload = collectCreative(), projectId = payload.project_id, input = creativeContentSnapshot(payload);
    if (!payload.brief_zh) throw new Error('请先写一段中文创作想法');
    const button = $('#assistCreative'); button.disabled = true; button.textContent = '所选模型正在补全…';
    try {
      const suggestion = await creativeJson('/api/creative/assist',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({brief:payload.brief_zh,slots:payload.slots,slot_locks:payload.slot_locks,model:$('#lmModel').value,target_profile:creativeState.profile})});
      if (creativeState.project?.project_id !== projectId) return;
      creativeState.suggestion = {...suggestion, projectId, input};
      $('#assistPreview').textContent = JSON.stringify(suggestion.suggested_slots, null, 2); $('#assistProposal').hidden = false;
    } finally { button.disabled = !$('#lmModel').value; button.textContent = '用所选模型补全空白项'; }
  }
  function applyCreativeAssist() {
    const suggestion = creativeState.suggestion;
    if (!suggestion || suggestion.projectId !== creativeState.project?.project_id) return;
    const project = collectCreative();
    if (suggestion.input !== creativeContentSnapshot(project)) throw new Error('内容已修改，请重新补全后采用；当前编辑已保留');
    for (const key of Object.keys(slotsMeta)) if (!project.slot_locks?.[key] && !project.slots[key] && suggestion.suggested_slots?.[key]) project.slots[key] = suggestion.suggested_slots[key];
    creativeState.project = project; creativeState.suggestion = null; $('#assistProposal').hidden = true;
    renderCreativeProject(); queueCreativeSave();
  }
  $('#assistCreative').addEventListener('click', () => assistCreative().catch(showCreativeError));
  $('#applyAssist').addEventListener('click', () => { try { applyCreativeAssist(); } catch (error) { showCreativeError(error); } });
  $('#cancelAssist').addEventListener('click', () => { creativeState.suggestion=null; $('#assistProposal').hidden=true; });
  $('#openModelEndpointSettings').addEventListener('click', () => { Promise.resolve(window.openModelEndpoints?.()).catch(showCreativeError); });
  $('#reloadCreativeResources').addEventListener('click', async () => {
    if (sceneState.applying) return;
    setCreativeApplyBusy(true);
    try { if (creativeState.project) { saveWorkflowControlsFromForm(); clearTimeout(creativeState.saveTimer); await saveCreative(); } await loadCreativeMeta(); }
    catch (error) { showCreativeError(error); }
    finally { setCreativeApplyBusy(false); }
  });

  $('#results').addEventListener('click', event => {
    const add = event.target.closest('[data-creative-add]'); if (add) { const card=add.closest('[data-result-index]'); const item=currentResults[Number(card.dataset.resultIndex)]; const slot=card.querySelector('[data-creative-slot]').value; addEntryToCreative(item,slot).catch(showCreativeError); return; }
    const fromOc = event.target.closest('[data-character-create]'); if (fromOc) { const card=fromOc.closest('[data-character-index]'); startFromCharacter(currentCharacters[Number(card.dataset.characterIndex)]).catch(showCreativeError); }
  });
})();
