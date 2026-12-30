  function sceneInputSnapshot() {
    const p=collectCreative();
    return JSON.stringify({brief:p.brief_zh,slots:p.slots,locks:p.slot_locks,references:p.references,width:p.generation.width,height:p.generation.height,profile:p.target_profile});
  }
  function galleryReferenceIds() { return [...new Set((creativeState.project?.references||[]).map(ref=>ref.gallery_asset_id||((ref.source_id==='local-gallery'||ref.source_id==='gallery')?(ref.asset_id||ref.external_id):'')).filter(Boolean))]; }
  function sceneRequest(url,body) { return creativeJson(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); }
  function showSceneError(error) { $('#scenePlanStatus').textContent=`场景方案暂未完成：${error.message}`; }
  function showStyleError(error) { $('#styleAdviceStatus').textContent=`搭配建议暂未完成：${error.message}`; }
  function canvasDescription(canvas) { return canvas?`${canvas.ratio||''} · ${Number(canvas.width)||'?'} × ${Number(canvas.height)||'?'}`:'尚未提供画幅建议'; }
  function sceneDetails(plan) {
    const parts=[['这一瞬间',plan.moment_zh],['表达什么',plan.intent_zh],['镜头位置',plan.camera_zh],['空间安排',plan.space_zh],['光线',plan.lighting_zh]];
    return `<dl class="scene-detail-list">${parts.filter(([,value])=>value).map(([label,value])=>`<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>${plan.clues_zh?.length?`<p class="scene-clues"><strong>故事线索</strong> ${plan.clues_zh.map(escapeHtml).join(' · ')}</p>`:''}`;
  }
  function renderScenePlans() {
    const same=sceneState.projectId===creativeState.project?.project_id;
    $('#sceneApplyPreview').hidden=!same||!sceneState.preview;
    const plans=same?sceneState.plans:[];
    $('#scenePlanCards').innerHTML=plans.length?plans.map((plan,index)=>`<article class="scene-plan-card ${plan.plan_id===sceneState.selectedPlanId?'is-selected':''}"><span class="scene-card-index">方案 ${index+1}${plan.plan_id===sceneState.selectedPlanId?' · 已采用':''}${plan.stale?' · 已过期':''}</span><h3>${escapeHtml(plan.title_zh||'场景方案')}</h3><p class="scene-event">${escapeHtml(plan.event_zh||plan.moment_zh||'')}</p>${sceneDetails(plan)}<div class="scene-canvas"><strong>建议画幅 · ${escapeHtml(canvasDescription(plan.canvas))}</strong><p>${escapeHtml(plan.canvas?.reason_zh||'')}</p>${plan.canvas?.alternatives?.length?`<details><summary>备选画幅</summary>${plan.canvas.alternatives.map(canvas=>`<p><strong>${escapeHtml(canvasDescription(canvas))}</strong><br>${escapeHtml(canvas.reason_zh||'')}</p>`).join('')}</details>`:''}</div>${plan.warnings?.length?`<p class="scene-caution">${plan.warnings.map(escapeHtml).join('；')}</p>`:''}${plan.stale?'<p class="scene-caution">画面或工作流已经变化，请按同一事件重新设计并确认。</p>':''}<button type="button" data-scene-preview="${escapeHtml(plan.plan_id)}" ${plan.stale?'disabled':''}>${plan.stale?'请重新设计后采用':'查看采用内容 →'}</button></article>`).join(''):'<p class="scene-empty">这里会出现 2～3 个有不同事件与镜头的方案。AI 建议先展示，确认后才进入项目。</p>';
    if(!same) { $('#scenePlanStatus').textContent='先写一点想法，点击“帮我设计场景”；也可以加入画廊参考。'; $('#sceneApplyPreview').hidden=true; }
  }
  async function loadScenePlans(force=false) {
    const projectId=creativeState.project?.project_id;
    if(!projectId||(!force&&sceneState.projectId===projectId)) return;
    const run=++sceneState.run;
    const result=await creativeJson(`/api/creative/projects/${encodeURIComponent(projectId)}/scene-plans`);
    if(run!==sceneState.run||creativeState.project?.project_id!==projectId) return;
    sceneState.projectId=projectId; sceneState.plans=result.plans||[]; sceneState.selectedPlanId=result.selected_plan_id||''; sceneState.preview=null; sceneState.input=sceneInputSnapshot();
    renderScenePlans(); $('#scenePlanStatus').textContent=sceneState.plans.length?'已读取方案；点击卡片预览采用内容。':'先写一点想法，点击“帮我设计场景”；也可以加入画廊参考。';
  }
  async function generateScenePlans() {
    if ($('#sceneDesignOptions')) $('#sceneDesignOptions').open = true;
    if(sceneState.generating) return;
    if(!creativeState.project) await ensureCreativeProject(); const model=$('#lmModel').value;
    if(!model) throw new Error('请先在左侧选择一个可用模型');
    if(!$('#creativeBrief').value.trim()) throw new Error('请先写一点人物、事件或情绪想法');
    sceneState.generating=true; const button=$('#generateScenePlans'); button.disabled=true;
    $('#scenePlanStatus').textContent='正在设计不同的场景、镜头和画幅；返回后先预览。';
    try {
      clearTimeout(creativeState.saveTimer); await saveCreative();
      const projectId=creativeState.project.project_id,input=sceneInputSnapshot(),run=++sceneState.run;
      const direction={landscape:'请按横幅设计事件与空间。',portrait:'请按竖幅设计事件与空间。',square:'请按方形画幅设计事件与空间。'}[$('#sceneCanvasDirection').value]||'';
      const result=await sceneRequest(`/api/creative/projects/${encodeURIComponent(projectId)}/scene-plans`,{model,instruction:[$('#sceneInstruction').value.trim(),direction].filter(Boolean).join('\n'),reference_asset_ids:galleryReferenceIds(),canvas_locked:$('#sceneCanvasLocked').checked,width:Number($('#genWidth').value)||1024,height:Number($('#genHeight').value)||1024});
      if(run!==sceneState.run||creativeState.project?.project_id!==projectId) return;
      sceneState.projectId=projectId; sceneState.plans=result.plans||[]; sceneState.selectedPlanId=''; sceneState.preview=null; sceneState.input=input;
      renderScenePlans(); $('#scenePlanStatus').textContent=input!==sceneInputSnapshot()?'生成期间内容已改变；请重新生成后采用。':(result.warnings||[]).join('；')||`已设计 ${sceneState.plans.length} 个方案；先选喜欢的事件，再查看采用内容。`;
    } finally { sceneState.generating=false; button.disabled=!$('#lmModel').value; }
  }
  function scenePreviewImpact() {
    const plan=sceneState.preview; if(!plan) return;
    const p=collectCreative(),branch=document.querySelector('input[name="sceneApplyMode"]:checked')?.value==='branch';
    const updates=Object.keys(slotsMeta).filter(key=>plan.slots?.[key]&&!p.slot_locks?.[key]&&(branch||!p.slots?.[key]));
    const kept=Object.keys(slotsMeta).filter(key=>p.slot_locks?.[key]||(!branch&&p.slots?.[key]));
    const resolution=$('#sceneApplyResolution').checked?`生成宽高改为 ${canvasDescription(plan.canvas)}。`:'保留当前生成宽高。';
    $('#sceneApplyImpact').textContent=`${branch?'创建下一版；当前项目保留。':'写入当前项目。'}${updates.length?`将填写：${updates.map(key=>slotsMeta[key][0]).join('、')}。`:'没有可填写的槽位。'}${kept.length?`保留：${kept.map(key=>slotsMeta[key][0]).join('、')}。`:''}${resolution}`;
  }
  function previewScenePlan(planId) {
    if(sceneState.projectId!==creativeState.project?.project_id) return;
    const plan=sceneState.plans.find(item=>item.plan_id===planId); if(!plan||plan.stale) return;
    sceneState.preview=plan; $('#sceneApplyTitle').textContent=`采用“${plan.title_zh||'场景方案'}”`;
    $('#sceneApplyContent').innerHTML=`<p class="scene-event">${escapeHtml(plan.event_zh||'')}</p>${sceneDetails(plan)}<p class="scene-canvas"><strong>基础生成尺寸：${escapeHtml(canvasDescription(plan.canvas))}</strong><br>${escapeHtml(plan.canvas?.reason_zh||'')}</p><details><summary>查看七个槽位与生成 Prompt</summary><dl class="scene-detail-list">${Object.entries(slotsMeta).map(([key,meta])=>`<div><dt>${meta[0]}${creativeState.project.slot_locks?.[key]?' · 已锁定':''}</dt><dd>${escapeHtml(plan.slots?.[key]||'留空')}</dd></div>`).join('')}</dl><pre>${escapeHtml(JSON.stringify(plan.prompts||{},null,2))}</pre></details>`;
    const hasContent=Object.values(collectCreative().slots).some(value=>Boolean(value));
    document.querySelector(`input[name="sceneApplyMode"][value="${hasContent?'branch':'empty'}"]`).checked=true;
    $('#sceneApplyResolution').checked=!$('#sceneCanvasLocked').checked; $('#confirmScenePlan').disabled=sceneState.input!==sceneInputSnapshot();
    $('#sceneApplyPreview').hidden=false; scenePreviewImpact(); $('#sceneApplyPreview').scrollIntoView({behavior:'smooth',block:'nearest'});
  }
  function acceptCreativeProject(project) {
    const index=creativeState.projects.findIndex(item=>item.project_id===project.project_id);
    if(index>=0) creativeState.projects[index]=project; else creativeState.projects.unshift(project);
    creativeState.project=project; renderCreativeProject();
  }
  function setCreativeApplyBusy(busy) {
    sceneState.applying=busy;
    document.querySelector('#creativePage .creative-layout').inert=busy;
    if (document.querySelector('#creativePage .creative-toolbar')) document.querySelector('#creativePage .creative-toolbar').inert=busy;
    $('#creativePage').setAttribute('aria-busy',String(busy));
  }
  async function applyScenePlan() {
    const plan=sceneState.preview,projectId=creativeState.project?.project_id;
    if(!plan||sceneState.projectId!==projectId) return;
    if(sceneState.input!==sceneInputSnapshot()) throw new Error('内容已修改，请重新生成场景方案后采用');
    if(sceneState.applying) return;
    const button=$('#confirmScenePlan'); button.disabled=true; setCreativeApplyBusy(true);
    try {
      clearTimeout(creativeState.saveTimer); await saveCreative(); const branch=document.querySelector('input[name="sceneApplyMode"]:checked')?.value==='branch';
      const result=await sceneRequest(`/api/creative/projects/${encodeURIComponent(projectId)}/scene-plans/${encodeURIComponent(plan.plan_id)}/apply`,{apply_resolution:$('#sceneApplyResolution').checked,replace_slots:branch,branch,expected_revision:creativeState.project.revision});
      if(creativeState.project?.project_id!==projectId) return;
      sceneState.preview=null; sceneState.selectedPlanId=plan.plan_id; sceneState.input=''; acceptCreativeProject(result.project);
      sceneState.input=sceneInputSnapshot(); $('#sceneApplyPreview').hidden=true; await loadScenePlans(true); $('#scenePlanStatus').textContent=(result.warnings||[]).join('；')||(branch?'已创建下一版并采用场景；旧项目已保留。':'已采用场景，锁定项和已有内容按预览保留。');
    } finally { setCreativeApplyBusy(false); button.disabled=false; }
  }
  function styleSuggestionDetails(suggestion) {
    const loras=Array.isArray(suggestion.loras)?suggestion.loras:[];
    const roleLabels={character:'角色',outfit:'服装',style:'整体画风',effect:'视觉效果',unknown:'用途待确认'};
    return `<p>${escapeHtml(suggestion.reason_zh||'')}</p><ul class="style-lora-list">${loras.map(item=>{ const local=creativeState.windowsLoras.find(lora=>lora.lora_id===item.lora_id); return `<li><strong>${escapeHtml(local?.name||item.name||'未匹配的 LoRA')}</strong><span>${escapeHtml(roleLabels[item.role]||'用途待确认')} · 权重 ${Number.isFinite(Number(item.weight))?Number(item.weight):'待定'}</span><p>${escapeHtml(item.reason_zh||'')}</p><small>${escapeHtml(item.weight_basis||'权重待测试')}${local?` · ${escapeHtml(local.relative_path||'本地已有')}`:' · 本地清单未找到，不能直接采用'}</small></li>`; }).join('')||'<li>沿用当前工作流，不增加 LoRA。</li>'}</ul>${suggestion.notes_zh?.length?`<ul class="style-notes">${suggestion.notes_zh.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul>`:''}${suggestion.unknowns_zh?.length?`<div class="scene-caution"><strong>仍需确认 / 测试</strong><ul>${suggestion.unknowns_zh.map(item=>`<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`:''}`;
  }
  function renderStyleAdvice() {
    const same=sceneState.styleProjectId===creativeState.project?.project_id;
    $('#styleApplyPreview').hidden=!same||!sceneState.stylePreview;
    $('#styleAdviceCards').innerHTML=same&&sceneState.style?.suggestions?.length?sceneState.style.suggestions.map(suggestion=>`<article class="style-advice-card"><h3>${escapeHtml(suggestion.title_zh||'画风搭配')}</h3>${styleSuggestionDetails(suggestion)}<button type="button" data-style-preview="${escapeHtml(suggestion.suggestion_id)}">查看并确认搭配 →</button></article>`).join(''):'<p class="scene-empty">AI 会根据视觉目标与当前工作流给出少量搭配，并说明推荐依据和待测试的部分。</p>';
  }
  async function generateStyleAdvice() {
    if ($('#styleAdviceOptions')) $('#styleAdviceOptions').open = true;
    if(!creativeState.project) await ensureCreativeProject(); const model=$('#lmModel').value,profile=selectedWorkflowProfile();
    if(!model) throw new Error('请先选择一个可用模型');
    if(!profile) throw new Error('请先选择对应的 ComfyUI 工作流');
    const button=$('#generateStyleAdvice'); button.disabled=true; $('#styleAdviceStatus').textContent='正在结合当前工作流、本地 LoRA 和视觉目标设计搭配；结果先预览。';
    try {
      clearTimeout(creativeState.saveTimer); await saveCreative(); const projectId=creativeState.project.project_id;
      const result=await sceneRequest(`/api/creative/projects/${encodeURIComponent(projectId)}/style-advice`,{model,goal_zh:$('#styleGoal').value.trim(),reference_asset_ids:galleryReferenceIds(),candidate_lora_ids:[],workflow_profile_id:profile.profile_id});
      if(creativeState.project?.project_id!==projectId) return;
      sceneState.style=result; sceneState.styleProjectId=projectId; sceneState.styleProfileId=profile.profile_id; sceneState.stylePreview=null; renderStyleAdvice();
      $('#styleAdviceStatus').textContent=(result.warnings||[]).join('；')||`工作流：${profile.label||profile.profile_id}。建议权重需要实测，先选一组查看。`;
    } finally { button.disabled=!$('#lmModel').value; }
  }
  function previewStyleAdvice(suggestionId) {
    const suggestion=sceneState.style?.suggestions?.find(item=>item.suggestion_id===suggestionId);
    if(!suggestion||sceneState.styleProjectId!==creativeState.project?.project_id) return;
    sceneState.stylePreview=suggestion; $('#styleApplyContent').innerHTML=`<h4>${escapeHtml(suggestion.title_zh||'画风搭配')}</h4>${styleSuggestionDetails(suggestion)}`;
    $('#styleApplyPreview').hidden=false; $('#styleApplyPreview').scrollIntoView({behavior:'smooth',block:'nearest'});
  }
  async function applyStyleAdvice() {
    const projectId=creativeState.project?.project_id,profile=selectedWorkflowProfile(),suggestion=sceneState.stylePreview;
    if(!suggestion||sceneState.styleProjectId!==projectId) return;
    if(profile?.profile_id!==sceneState.styleProfileId) throw new Error('工作流已经切换，请为当前工作流重新获取搭配建议');
    if(sceneState.applying) return;
    const button=$('#confirmStyleAdvice'); button.disabled=true; setCreativeApplyBusy(true);
    try {
      clearTimeout(creativeState.saveTimer); await saveCreative();
      const result=await sceneRequest(`/api/creative/projects/${encodeURIComponent(projectId)}/style-advice/${encodeURIComponent(sceneState.style.advice_id)}/apply`,{suggestion_id:suggestion.suggestion_id,workflow_profile_id:profile.profile_id,expected_revision:creativeState.project.revision});
      if(creativeState.project?.project_id!==projectId) return;
      sceneState.stylePreview=null; sceneState.projectId=''; acceptCreativeProject(result.project); $('#styleApplyPreview').hidden=true;
      $('#styleAdviceStatus').textContent=[...(result.warnings||[]),'已采用到当前工作流。请先做低成本测试；画面方案需按新搭配重新设计并确认。'].join('；');
    } finally { setCreativeApplyBusy(false); button.disabled=false; }
  }
  window.addGalleryReference=async function(assetId,purpose='all',projectId='') {
    if(sceneState.applying) throw new Error('正在采用方案，请稍后再加入参考');
    if(!creativeState.project) await ensureCreativeProject();
    if(sceneState.applying) throw new Error('正在保存更改，请稍后再加入参考');
    setCreativeApplyBusy(true);
    try {
    clearTimeout(creativeState.saveTimer); await saveCreative(); const targetId=projectId||creativeState.project.project_id;
    const updated=await sceneRequest(`/api/gallery/assets/${encodeURIComponent(assetId)}/reference/${encodeURIComponent(targetId)}`,{purpose});
    const index=creativeState.projects.findIndex(item=>item.project_id===updated.project_id);
    if(index>=0) creativeState.projects[index]=updated; else creativeState.projects.unshift(updated);
    if(creativeState.project?.project_id===targetId) { sceneState.projectId=''; acceptCreativeProject(updated); }
    return updated;
    } finally { setCreativeApplyBusy(false); }
  };
  window.getCreativeProjectId=()=>creativeState.project?.project_id||'';
  $('#generateScenePlans').addEventListener('click',()=>generateScenePlans().catch(showSceneError));
  $('#scenePlanCards').addEventListener('click',event=>{ const button=event.target.closest('[data-scene-preview]'); if(button) previewScenePlan(button.dataset.scenePreview); });
  $('#sceneApplyPreview').addEventListener('change',scenePreviewImpact);
  $('#closeScenePreview').addEventListener('click',()=>{ sceneState.preview=null; $('#sceneApplyPreview').hidden=true; });
  $('#confirmScenePlan').addEventListener('click',()=>applyScenePlan().catch(showSceneError));
  $('#generateStyleAdvice').addEventListener('click',()=>generateStyleAdvice().catch(showStyleError));
  $('#styleAdviceCards').addEventListener('click',event=>{ const button=event.target.closest('[data-style-preview]'); if(button) previewStyleAdvice(button.dataset.stylePreview); });
  $('#closeStylePreview').addEventListener('click',()=>{ sceneState.stylePreview=null; $('#styleApplyPreview').hidden=true; });
  $('#confirmStyleAdvice').addEventListener('click',()=>applyStyleAdvice().catch(showStyleError));
