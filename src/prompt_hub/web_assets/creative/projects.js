  function renderProjectJourney() {
    const journey=creativeState.journeyProjectId===creativeState.project?.project_id?creativeState.journey:null, grid=$('#projectJourneyGrid');
    if(!journey) { grid.innerHTML='<p class="project-journey-empty">正在汇总这个项目的进度……</p>'; return; }
    grid.innerHTML=(journey.stages||[]).map((stage,index)=>`<article class="project-journey-card ${stage.state==='ready'?'ready':'pending'}"><div><span class="journey-number">0${index+1} · ${stage.state==='ready'?'已有进展':'等待继续'}</span><strong>${escapeHtml(stage.label)}</strong><span class="journey-count">${Number(stage.count)||0}</span><small>${escapeHtml(stage.detail||stage.status)}</small><small>${escapeHtml(stage.status)}</small></div><button type="button" data-journey-action="${escapeHtml(stage.stage_id)}" data-journey-view="${escapeHtml(stage.action?.view||'creative')}" data-journey-target="${escapeHtml(stage.action?.target_id||'')}">${escapeHtml(stage.action?.label||'继续')}</button></article>`).join('');
    $('#projectJourneyNote').textContent=`已汇总 ${journey.summary?.result_count||0} 张结果、${journey.summary?.selected_count||0} 张精选、${journey.summary?.workspace_count||0} 个关联工作区、${journey.summary?.delivery_count||0} 个交付版本。这里只读状态，不会自动审核。`;
    if ($('#creativeJourneySummary')) $('#creativeJourneySummary').textContent = `项目进度 · ${journey.summary?.result_count||0} 张结果 · ${journey.summary?.selected_count||0} 张精选`;
  }

  async function refreshProjectJourney() {
    const projectId=creativeState.project?.project_id, runId=++creativeState.journeyRun; if(!projectId) return;
    const journey=await creativeJson(`/api/creative/projects/${encodeURIComponent(projectId)}/journey`);
    if(runId!==creativeState.journeyRun||creativeState.project?.project_id!==projectId) return;
    creativeState.journey=journey; creativeState.journeyProjectId=projectId; renderProjectJourney();
  }

  async function refreshImportedResults(projectId) {
    if (!projectId) return;
    const fresh=await creativeJson(`/api/creative/projects/${encodeURIComponent(projectId)}`);
    const index=creativeState.projects.findIndex(project=>project.project_id===projectId);
    if(index>=0) creativeState.projects[index]=fresh;
    if(creativeState.project?.project_id!==projectId) return;
    // Only merge results: never repaint or replace the user's unsaved prompt/controls.
    const local=creativeState.project.generation?.result_assets || [];
    const existing=new Map(local.map(asset=>[asset.asset_id,asset]));
    creativeState.project.generation={...creativeState.project.generation,
      result_assets:(fresh.generation?.result_assets || []).map(asset=>existing.get(asset.asset_id)||asset)};
    renderResultGallery(); await refreshProjectJourney();
  }
  window.addEventListener('prompt-hub-results-imported',event=>{
    refreshImportedResults(event.detail?.project_id).catch(showCreativeError);
  });

  async function syncProjectDataset() {
    if(!creativeState.project?.project_id) return;
    await saveCreative(); $('#projectJourneyNote').textContent='正在复制已手动精选的图片并建立来源档案；不会改变审核状态……';
    const result=await creativeJson(`/api/creative/projects/${encodeURIComponent(creativeState.project.project_id)}/dataset-workspace`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({profile_id:creativeState.datasetProfile, expected_revision:creativeState.project.revision})});
    await refreshProjectJourney();
    $('#projectJourneyNote').textContent=`已新增 ${result.synced} 张、复用 ${result.existing} 张；扫描在后台进行，图片仍是未审核状态。`;
    await window.setPromptHubView?.('datasets');
    await window.openDatasetWorkspace?.(result.workspace.workspace_id,2);
  }

  async function openCreativeProject(projectId) {
    if(sceneState.applying) throw new Error('正在采用方案，请稍后再切换项目');
    await ensureCreativeProject();
    if(sceneState.applying) throw new Error('正在保存更改，请稍后再切换项目');
    if(creativeState.project?.project_id!==projectId) {
      setCreativeApplyBusy(true);
      try {
      clearTimeout(creativeState.saveTimer); await saveCreative();
      const project=await creativeJson(`/api/creative/projects/${encodeURIComponent(projectId)}`);
      creativeState.review=null; creativeState.reviewProjectId=''; acceptCreativeProject(project);
      } finally { setCreativeApplyBusy(false); }
    }
    await window.setPromptHubView?.('creative');
  }
  window.openCreativeProject=openCreativeProject;

  function collectCreative() {
    if (!creativeState.project) return blankProject();
    const generation = {...(creativeState.project.generation || {}),
      width: Number($('#genWidth').value) || null, height: Number($('#genHeight').value) || null, steps: Number($('#genSteps').value) || null, cfg: Number($('#genCfg').value) || null, seed: $('#genSeed').value.trim(),
      result_images: $('#genResults').value.split('\n').map(v => v.trim()).filter(Boolean)
    };
    return {...creativeState.project, title:$('#creativeTitle').value.trim() || '未命名绘图项目', brief_zh:$('#creativeBrief').value.trim(), safety_mode:$('#creativeSafety').value, target_profile:creativeState.profile, slots:Object.fromEntries([...document.querySelectorAll('[data-slot-input]')].map(el => [el.dataset.slotInput, el.value.trim()])), generation, test_notes:$('#creativeNotes').value.trim()};
  }

  function renderCreativeProject() {
    const project = creativeState.project;
    if (!project) return;
    $('#creativeTitle').value = project.title || '';
    $('#creativeBrief').value = project.brief_zh || '';
    $('#creativeSafety').value = project.safety_mode || 'sfw';
    $('#creativeNotes').value = project.test_notes || '';
    $('#genWidth').value = project.generation?.width ?? '';
    $('#genHeight').value = project.generation?.height ?? '';
    $('#genSteps').value = project.generation?.steps ?? '';
    $('#genCfg').value = project.generation?.cfg ?? '';
    $('#genSeed').value = project.generation?.seed ?? '';
    $('#genResults').value = (project.generation?.result_images || []).join('\n');
    Object.keys(slotsMeta).forEach(key => {
      const input = document.querySelector(`[data-slot-input="${key}"]`); const card = document.querySelector(`[data-slot-card="${key}"]`); const lock = document.querySelector(`[data-lock-slot="${key}"]`);
      input.value = project.slots?.[key] || ''; const locked = Boolean(project.slot_locks?.[key]); card.classList.toggle('is-locked', locked); lock.setAttribute('aria-pressed', String(locked)); lock.textContent = locked ? '已锁定' : '可以编辑';
    });
    creativeState.profile = project.target_profile || creativeState.profile;
    document.querySelectorAll('[data-profile]').forEach(button => button.classList.toggle('active', button.dataset.profile === creativeState.profile));
    renderCreativeReferences(); renderCreativeProjects(); renderLineageNotice(); renderIterationPanel(); renderSourcing(); renderResultGallery(); renderReviewProposal(); renderOutput(); renderWorkflowProfiles(); renderProjectJourney(); renderScenePlans(); renderStyleAdvice(); loadScenePlans().catch(showSceneError); $('#creativeSaveState').textContent = `项目已加载 · 第 ${iterationOf(project)} 版 · 修订 ${project.revision || 1}`; compileCreative().catch(showCreativeError); loadIterationContext().catch(showCreativeError); refreshProjectJourney().catch(showCreativeError);
  }

  function renderCreativeProjects() {
    $('#creativeProjectList').innerHTML = creativeState.projects.length ? creativeState.projects.map(project => { const iteration = iterationOf(project); const parent = Number(project.lineage?.parent_iteration); const origin = parent > 0 ? ` · 来自第 ${parent} 版` : ''; return `<button class="project-item ${creativeState.project?.project_id === project.project_id ? 'active' : ''}" data-project-id="${escapeHtml(project.project_id)}"><strong>${escapeHtml(project.title)}</strong><span>第 ${iteration} 版 · 修订 ${project.revision}${origin}<br>${escapeHtml((project.updated_at || '').slice(0,16).replace('T',' '))}</span></button>`; }).join('') : '<p class="lm-status">还没有项目。</p>';
  }

  function renderLineageNotice() {
    const notice = $('#lineageNotice'); const project = creativeState.project; const lineage = project?.lineage || {}; const iteration = iterationOf(project);
    if (iteration <= 1 || !lineage.parent_project_id) { notice.hidden = true; notice.textContent = ''; return; }
    const source = lineage.source_asset_filename || '上一轮结果图'; const parent = Number(lineage.parent_iteration) || iteration - 1;
    const sourceUrl = lineage.source_asset_id ? `/result-media/${encodeURIComponent(lineage.parent_project_id)}/original/${encodeURIComponent(lineage.source_asset_id)}` : '';
    if(lineage.created_from==='scene-plan') { notice.hidden=false; notice.innerHTML=`<strong>第 ${iteration} 版</strong> · 由第 ${parent} 版的已确认场景方案创建。旧项目和旧结果图保持不变。`; return; }
    notice.hidden = false; notice.innerHTML = `<strong>第 ${iteration} 版</strong> · 基于第 ${parent} 版的 ${escapeHtml(source)} 创建。旧项目和旧结果图保持不变。${sourceUrl ? `<a href="${sourceUrl}" target="_blank" rel="noreferrer">查看来源图</a>` : ''}`;
  }

  function renderIterationPanel() {
    const panel = $('#iterationPanel'); const project = creativeState.project; const iteration = iterationOf(project);
    if (iteration <= 1 || !project?.lineage?.parent_project_id) { panel.hidden = true; return; }
    panel.hidden = false; $('#iterationVersion').textContent = `第 ${Number(project.lineage.parent_iteration) || iteration - 1} 版 → 第 ${iteration} 版`;
    const context = creativeState.iterationProjectId === project.project_id ? creativeState.iteration : null;
    if(project.lineage.created_from==='scene-plan'&&!project.lineage.source_asset_id&&!project.lineage.source_result_asset_id) { $('#iterationSummary').textContent='本版本由已确认场景方案创建，可以继续编辑或对照新结果复盘。'; $('#iterationSuggestions').hidden=true; $('#iterationChanges').innerHTML=''; $('#iterationStatus').textContent='此版本没有来源结果图；旧项目仍保留在最近项目中。'; $('#applyIterationSuggestions').disabled=true; $('#applyIterationSuggestions').textContent='暂无可应用建议'; return; }
    $('#iterationSuggestions').hidden=false;
    if (!context) { $('#iterationSummary').textContent = '正在读取上一版与图片分析建议…'; $('#iterationSuggestions').innerHTML = ''; $('#iterationChanges').innerHTML = ''; $('#iterationStatus').textContent = '正在建立版本对照…'; $('#applyIterationSuggestions').disabled = true; $('#applyIterationSuggestions').textContent = '暂无可应用建议'; return; }
    const review = context.review || {}; $('#iterationSummary').textContent = review.summary_zh || '这一轮没有保存图片分析摘要。';
    $('#iterationSuggestions').innerHTML = (review.improvements || []).map(item => `<li>${escapeHtml(item)}</li>`).join('') || '<li>这一轮没有结构化改进建议。</li>';
    const visibleChanges = (context.changes || []).filter(item => item.status !== 'unchanged' || (item.suggested && item.suggested !== item.current));
    const statusLabels = {changed:'已修改',added:'本轮新增',removed:'本轮留空',unchanged:'尚未修改',unknown:'上一版不可用'};
    $('#iterationChanges').innerHTML = visibleChanges.length ? visibleChanges.map(item => { const meta = slotsMeta[item.slot] || [item.slot]; const state = item.locked ? ' · 已锁定' : item.applicable ? ' · 可填入建议' : ''; return `<article class="iteration-change"><strong>${escapeHtml(meta[0])}<br>${escapeHtml(statusLabels[item.status] || item.status)}${state}</strong><div><label>上一版</label><p>${escapeHtml(item.previous || '—')}</p></div><div><label>当前版</label><p>${escapeHtml(item.current || '—')}</p></div><div class="suggested"><label>图片分析建议</label><p>${escapeHtml(item.suggested || '—')}</p></div></article>`; }).join('') : '<p class="reference-empty" style="background:var(--paper-deep);margin:0;padding:14px 16px">当前内容与上一版一致，也没有新的修改建议。</p>';
    const count = (context.applicable_slots || []).length; const button = $('#applyIterationSuggestions'); button.disabled = count === 0; button.textContent = count ? `确认填入 ${count} 个空槽位` : '没有可直接填入的建议';
    const savedMessage = creativeState.iterationMessageProjectId === project.project_id ? creativeState.iterationMessage : '';
    $('#iterationStatus').textContent = savedMessage || (context.parent_available ? '只会填入空白且未锁定的部分，已有内容不会被替换。' : '上一版项目不可用；仍可查看已经保存的图片分析建议。');
  }

  async function loadIterationContext() {
    const project = creativeState.project; const runId = ++creativeState.iterationRun;
    if (!project?.project_id || iterationOf(project) <= 1 || !project.lineage?.parent_project_id) { creativeState.iteration = null; creativeState.iterationProjectId = ''; renderIterationPanel(); return; }
    const context = await creativeJson(`/api/creative/projects/${encodeURIComponent(project.project_id)}/iteration`);
    if (runId !== creativeState.iterationRun || creativeState.project?.project_id !== project.project_id) return;
    creativeState.iteration = context; creativeState.iterationProjectId = project.project_id; renderIterationPanel();
  }

  function renderCreativeReferences() {
    const refs = creativeState.project?.references || [];
    $('#creativeReferences').innerHTML = refs.length ? refs.map((ref, index) => { const visual = ref.visuals?.[0]||(ref.thumbnail_url?{thumbnail_url:ref.thumbnail_url}:null),type=ref.purpose==='all'?'整体参考':slotsMeta[ref.slot]?.[0]||'参考资料'; return `<article class="reference-card">${visual ? `<img src="${escapeHtml(visual.thumbnail_url)}" alt="${escapeHtml(ref.title)}">` : ''}<div><button class="reference-remove" data-remove-reference="${index}">移除</button><strong>${escapeHtml(ref.title || '未命名参考')}</strong><span>${escapeHtml(type)}</span></div></article>`; }).join('') : '<p class="reference-empty">还没有参考资料。去“提示词库”或“画廊”选取图片，再按用途加入创作。</p>';
  }
