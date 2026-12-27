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

  function renderResultGallery() {
    const assets = creativeState.project?.generation?.result_assets || [];
    const profileLabel = creativeState.datasetProfile === 'anima' ? 'Anima 英文标签' : 'Krea 2 英文自然语言';
    $('#datasetProfile').value = creativeState.datasetProfile;
    $('#resultGallery').innerHTML = assets.length ? assets.map(asset => renderResultCard(asset, profileLabel)).join('') : '<p class="reference-empty">还没有导入结果图。你可以从 Windows、共享目录或下载文件中选择 PNG、JPEG、WebP。</p>';
    const selectedCount = assets.filter(asset => asset.dataset_selected === true).length;
    $('#exportDataset').disabled = selectedCount === 0;
    $('#tagSelectedDataset').disabled = selectedCount === 0 || selectedCount > 24;
    const savedMessage = creativeState.datasetMessageProjectId === creativeState.project?.project_id ? creativeState.datasetMessage : '';
    $('#datasetExportStatus').textContent = savedMessage || (selectedCount > 24 ? `已精选 ${selectedCount} 张；同步 WD14 每次最多 24 张，导出不受影响。` : selectedCount ? `已精选 ${selectedCount} 张；将按 ${profileLabel} 生成同名说明文件。` : '先在上方手动精选结果图；导出不会改动原图。');
    const localeTags = assets.flatMap(asset => { const tagging = asset.wd14_tagging || {}; return [...(tagging.general || []).map(item => item.tag), ...(tagging.characters || []).map(item => item.tag), ...String(tagging.draft_tags || '').split(',')]; }).filter(Boolean);
    if (window.ensureTagLabels && localeTags.length) window.ensureTagLabels(localeTags).then(changed => { if (changed) renderResultGallery(); }).catch(console.error);
  }

  function renderResultCard(asset, profileLabel) {
    const selected = asset.dataset_selected === true; const captions = asset.dataset_captions || {}; const draftKey = `${creativeState.project.project_id}:${asset.asset_id}:${creativeState.datasetProfile}`, caption = resultCaptionDrafts.has(draftKey) ? resultCaptionDrafts.get(draftKey) : captions[creativeState.datasetProfile] || '';
    const taggerLabel=activeTaggerLabel();
    return `<article class="result-card ${selected ? 'is-dataset-selected' : ''}"><a href="${escapeHtml(asset.original_url)}" target="_blank" rel="noreferrer"><img src="${escapeHtml(asset.thumbnail_url)}" alt="${escapeHtml(asset.filename || '本地结果图')}" loading="lazy"></a><div class="result-card-body"><strong>${escapeHtml(asset.filename || '本地结果图')}</strong><span>${Number(asset.width) || '?'} × ${Number(asset.height) || '?'} · ${escapeHtml(safetyLabels[asset.safety] || '尚未分级')}</span><button class="dataset-toggle ${selected ? 'is-selected' : ''}" data-dataset-toggle="${escapeHtml(asset.asset_id)}">${selected ? '✓ 已加入数据集' : '＋ 加入数据集'}</button><button class="wd14-run" data-wd14-tag="${escapeHtml(asset.asset_id)}">${asset.wd14_tagging ? `重新运行 ${taggerLabel}` : `用 ${taggerLabel} 生成标签`}</button>${renderWd14Review(asset)}<details class="dataset-caption"><summary>${profileLabel}说明 · 留空时使用项目输出</summary><textarea data-dataset-caption="${escapeHtml(asset.asset_id)}" maxlength="12000" placeholder="留空时采用当前项目的 ${profileLabel}正向提示词">${escapeHtml(caption)}</textarea><button data-save-caption="${escapeHtml(asset.asset_id)}">保存此图说明</button></details><button data-review-asset="${escapeHtml(asset.asset_id)}" ${creativeState.visionAvailable ? '' : 'disabled'}>${creativeState.visionAvailable ? (creativeState.project?.generation?.scene_plan ? '对照画面方案复盘' : '用所选模型分析图片') : '暂无视觉模型'}</button></div></article>`;
  }

  function renderWd14Review(asset) {
    const tagging = asset.wd14_tagging; if (!tagging) return '';
    const rating = tagging.rating?.tag || 'unknown'; const ratingScore = Number(tagging.rating?.score); const ratingScoreLabel = Number.isFinite(ratingScore) ? Math.round(ratingScore * 100) + '%' : (tagging.tagger === 'model' ? '模型未提供置信度' : '—'); const characters = (tagging.characters || []).map(item => item.tag).filter(Boolean);
    const draft = tagging.draft_tags || ''; const draftValues = draft.split(',').map(value => value.trim()).filter(Boolean); const selectedTags = new Set(draftValues.map(value => value.toLowerCase())); const candidates = [...new Set([...(tagging.general || []).map(item => item.tag).filter(Boolean), ...draftValues])]; const animaCaption = asset.dataset_captions?.anima || ''; const confirmed = Boolean(tagging.confirmed_at) && animaCaption === draft;
    const state = confirmed ? '已用作 Anima 标签' : tagging.confirmed_at ? 'Anima 标签后来又有修改' : '尚未确认';
    const chips = candidates.map(tag => `<button class="wd14-tag-chip ${selectedTags.has(tag.toLowerCase()) ? 'selected' : ''}" data-wd14-chip="${escapeHtml(asset.asset_id)}" data-tag-value="${escapeHtml(tag)}" aria-pressed="${selectedTags.has(tag.toLowerCase())}">${escapeHtml(window.displayCanonicalTag ? window.displayCanonicalTag(tag) : tag)}</button>`).join('');
    const language = window.getTagDisplayLanguage?.() === 'en' ? '只看英文标签' : '查看中英标签';
    const characterLabels = characters.map(tag => window.displayCanonicalTag ? window.displayCanonicalTag(tag) : tag);
    return `<details class="wd14-review" open><summary>${escapeHtml(taggingSourceLabel(tagging))} 草稿 · ${escapeHtml(wd14RatingLabels[rating] || rating)} ${ratingScoreLabel} · ${state}</summary><p>角色候选：${escapeHtml(characterLabels.join(', ') || '无（原创 OC 常见）')}<br>普通标签最低可信度 ${Number(tagging.general_threshold).toFixed(2)} · 角色标签最低可信度 ${Number(tagging.character_threshold).toFixed(2)} · 运行方式 ${escapeHtml(tagging.provider || 'CPU')}</p><div class="wd14-tag-locale"><span>点击标签保留或移除；保存和导出始终使用英文标签。</span><button data-toggle-tag-language>${language}</button></div><div class="wd14-tag-chips">${chips}</div><details class="wd14-advanced"><summary>直接编辑英文标签</summary><textarea data-wd14-draft="${escapeHtml(asset.asset_id)}" maxlength="12000" aria-label="Anima 标签草稿">${escapeHtml(draft)}</textarea></details><div class="wd14-actions"><button data-save-wd14="${escapeHtml(asset.asset_id)}">保存审核草稿</button><button data-confirm-wd14="${escapeHtml(asset.asset_id)}">确认用作 Anima 标签</button></div></details>`;
  }

  function toggleWd14Chip(assetId, tag) {
    const asset = (creativeState.project?.generation?.result_assets || []).find(item => item.asset_id === assetId); if (!asset?.wd14_tagging) return;
    const values = String(asset.wd14_tagging.draft_tags || '').split(',').map(value => value.trim()).filter(Boolean); const key = tag.toLowerCase(); const exists = values.some(value => value.toLowerCase() === key); asset.wd14_tagging.draft_tags = (exists ? values.filter(value => value.toLowerCase() !== key) : [...values, tag]).join(', '); renderResultGallery();
  }

  function updateVisionHint() {
    const select = $('#visionModel'); const option = select.options[select.selectedIndex];
    if (!creativeState.visionAvailable || !option) { $('#resultModelHint').textContent = '暂无可用视觉模型。可以在 LM Studio 加载视觉模型，或连接支持看图的外部模型。'; return; }
    if (option.dataset.source === 'external') { $('#resultModelHint').textContent = '当前选择外部视觉模型；图片会发送到该 API 服务。'; return; }
    const loaded = option.textContent.trim().startsWith('●');
    $('#resultModelHint').textContent = loaded
      ? '● 当前视觉模型已加载，可以直接分析图片。'
      : '○ 当前模型尚未加载。请先在模型服务中加载所选视觉模型；内存不足时卸载其他模型。';
  }

  function updateWd14TaggerMode() {
    const mode=$('#wd14TaggerMode').value, hasVision=creativeState.visionAvailable, option=[...$('#wd14TaggerMode').options].find(item=>item.value==='model');
    if(option) option.disabled=!hasVision;
    if(mode==='model'&&!hasVision) $('#wd14TaggerMode').value='wd14';
    const usingModel=$('#wd14TaggerMode').value==='model';
    $('#wd14Thresholds').hidden=usingModel; $('#wd14TaggerModelWrap').hidden=!usingModel;
    $('#wd14TaggerHint').textContent=usingModel?'模型会生成 Anima Booru 标签草稿；图片会发送到所选模型服务。':hasVision?'默认使用 WD14；也可以改用已连接的视觉模型生成 Booru 标签草稿。':'没有可用视觉模型；“使用模型”已禁用，请先在 LM Studio 加载视觉模型或在模型接入中启用支持看图的模型。';
    renderResultGallery();
  }

  function activeTaggerLabel() { return $('#wd14TaggerMode').value==='model'?'模型':'WD14'; }
  function taggingSourceLabel(tagging) { return tagging?.tagger==='model'?`模型${tagging.model ? ' · ' + tagging.model : ''}`:'WD14'; }

  function renderReviewProposal() {
    const proposal = $('#reviewProposal'); const review = creativeState.review;
    if (!review || creativeState.reviewProjectId !== creativeState.project?.project_id) { proposal.hidden = true; return; }
    proposal.hidden = false; $('#reviewModelName').textContent = review.model || '视觉模型'; $('#reviewSummary').textContent = review.summary_zh || '模型没有提供摘要。';
    const current = collectCreative();
    const hasSuggestions=Object.prototype.hasOwnProperty.call(review,'suggested_slots');
    $('#reviewSlots').innerHTML = Object.entries(slotsMeta).map(([slot, meta]) => { const value = review.observed_slots?.[slot] || ''; const state = hasSuggestions?'实际观察，仅用于对照':current.slot_locks?.[slot] ? '已锁定，不写回' : current.slots?.[slot] ? '已有内容，仅展示' : '空槽位，可确认补充'; return `<article class="review-slot"><strong>${meta[0]}</strong><p>${escapeHtml(value || '未识别到明确内容')}</p><span>${state}</span></article>`; }).join('');
    $('#reviewNextSlots').hidden=!hasSuggestions;
    const nextSlots=Object.entries(slotsMeta).filter(([key])=>review.suggested_slots?.[key]);
    $('#reviewNextSlotList').innerHTML=nextSlots.length?nextSlots.map(([key,meta])=>`<article class="review-next-slot"><strong>${meta[0]}<span>${current.slot_locks?.[key]?'已锁定，建议不写入':current.slots?.[key]?'当前项目已有内容；下一版可采用':'空白项，可确认补充'}</span></strong><div><label>当前内容</label><pre>${escapeHtml(current.slots?.[key]||'—')}</pre></div><div><label>下一版建议</label><pre>${escapeHtml(review.suggested_slots[key])}</pre></div></article>`).join(''):'<p class="scene-status">没有槽位修改建议，可保存复盘备注。</p>';
    $('#applyReviewSlots').textContent=hasSuggestions?'确认补充建议到空槽位':'补充空槽位并写入备注'; $('#branchReview').textContent=hasSuggestions?'按建议创建下一版':'由此创建下一版';
    const checks=Array.isArray(review.scene_checks)?review.scene_checks:[];
    $('#sceneReviewChecks').hidden=!checks.length;
    const checkLabels={matched:'已表达',partial:'部分表达',missing:'未表达',uncertain:'无法判断',pass:'已表达',fail:'未表达'};
    $('#sceneReviewCheckList').innerHTML=checks.map(check=>`<article class="scene-review-check"><strong>${escapeHtml(check.criterion||'画面关系')}<span>${escapeHtml(checkLabels[check.status]||check.status||'待判断')}</span></strong><div><label>原方案</label><p>${escapeHtml(check.planned||'—')}</p></div><div><label>实际观察</label><p>${escapeHtml(check.observed||'无法判断')}</p></div><div class="suggested"><label>下一轮建议</label><p>${escapeHtml(check.suggestion||'暂不调整')}</p></div></article>`).join('');
    const findingMeta = [['strengths','观察到的优点'],['issues','观察到的问题'],['improvements','下一轮建议']];
    $('#reviewFindings').innerHTML = findingMeta.map(([key,label]) => `<section class="review-finding"><strong>${label}</strong><ul>${(review[key] || []).map(item => `<li>${escapeHtml(item)}</li>`).join('') || '<li>无</li>'}</ul></section>`).join('');
    const prompts = review.reconstructed_prompts || {};
    $('#reviewPrompts').textContent = `Anima 正向提示词\n${prompts.anima_positive || ''}\n\nAnima 负面提示词\n${prompts.anima_negative || ''}\n\nKrea 2 正向提示词\n${prompts.krea2_positive || ''}\n\nKrea 2 排除内容\n${prompts.krea2_avoid || ''}`;
    $('#reviewWarning').hidden = !review.safety_warning; $('#reviewWarning').textContent = review.safety_warning ? `安全提示：${review.safety_warning}` : '';
  }

  function referenceKey(item, slot) {
    return `${item.source_id}:${item.external_id}:${slot}`;
  }

  function renderSourcing() {
    const result = creativeState.sourcing;
    const panel = $('#sourcingPanel');
    if (!result || creativeState.sourcingProjectId !== creativeState.project?.project_id) { panel.hidden = true; return; }
    panel.hidden = false;
    const references = collectCreative().references || [];
    const groups = Object.entries(slotsMeta).map(([slot, meta]) => {
      const group = result.slots?.[slot] || {locked:false, queries:[], candidates:[]};
      const queries = (group.queries || []).map(query => `<span class="query-chip">${escapeHtml(query)}</span>`).join('');
      const candidates = (group.candidates || []).map((item, index) => {
        const visual = item.visuals?.[0]; const added = references.some(ref => ref.key === referenceKey(item, slot));
        return `<article class="sourcing-card ${visual ? '' : 'no-image'}">${visual ? `<img src="${escapeHtml(visual.thumbnail_url)}" alt="${escapeHtml(item.title || meta[0])}">` : ''}<div class="sourcing-card-body"><strong class="sourcing-card-title">${escapeHtml(item.title || item.content || '未命名资料')}</strong><p class="sourcing-card-content">${escapeHtml(item.content || item.title || '')}</p><span class="sourcing-card-meta">${escapeHtml(item.match_reason || item.kind || '')}<br>命中：${escapeHtml(item.match_query || '')} · ${escapeHtml(safetyLabels[item.safety] || '尚未分级')}</span><button class="sourcing-add ${added ? 'is-added' : ''}" data-source-slot="${slot}" data-source-index="${index}">${added ? '✓ 已加入，可再次查看' : `＋ 加入${meta[0]}槽位`}</button></div></article>`;
      }).join('');
      const empty = group.locked ? '此槽位已锁定，本轮不检索。' : (group.queries || []).length ? '本轮没有找到足够相关的本地资料。' : '没有识别出这个槽位的检索词；可先手动补充槽位内容。';
      return `<section class="sourcing-group"><div class="sourcing-group-head"><strong>${meta[0]}</strong><span>${group.locked ? '已锁定，不会加入' : `${(group.candidates || []).length} 条可选参考`}</span></div>${queries ? `<div class="sourcing-queries">${queries}</div>` : ''}${candidates ? `<div class="sourcing-candidates">${candidates}</div>` : `<p class="sourcing-empty">${empty}</p>`}</section>`;
    }).join('');
    $('#sourcingGroups').innerHTML = groups;
  }

  function renderCreativeRecipes() {
    $('#creativeRecipeList').innerHTML = creativeState.recipes.length ? creativeState.recipes.map(recipe => { const safety=recipe.snapshot?.project?.safety_mode; return `<button class="recipe-item" data-recipe-id="${escapeHtml(recipe.recipe_id)}"><strong>${escapeHtml(recipe.name)}</strong><span>${escapeHtml((recipe.updated_at || '').slice(0,10))} · ${escapeHtml(safetyLabels[safety] || '尚未分级')}</span></button>`; }).join('') : '<p class="lm-status">还没有保存配方。</p>';
  }

  function renderOutput() {
    const current = creativeState.project && creativeCompiledInput === creativeContentSnapshot();
    const output = current ? creativeState.outputs[creativeState.profile] || {} : {};
    $('#creativePositive').textContent = output.positive || (current ? '先填写一个槽位。' : '正在更新当前 Prompt…');
    $('#creativeNegative').textContent = output.negative || '';
    $('#creativeWarnings').innerHTML = (output.warnings || []).map(w => `<li>${escapeHtml(w)}</li>`).join('');
    updateWorkflowSendState();
    document.querySelectorAll('[data-copy-output]').forEach(button => { button.disabled = !current; });
  }

  function updateWorkflowSendState() {
    const current = creativeState.project && creativeCompiledInput === creativeContentSnapshot();
    const output = creativeState.outputs[creativeState.profile];
    $('#sendWorkflow').disabled = creativeSending || !selectedWorkflowProfile() || !creativeState.project?.project_id || !current || output?.ready !== true;
  }

  function matchingWorkflowProfiles() {
    return creativeState.workflowProfiles.filter(profile => profile.model_family === creativeState.profile);
  }

  const workflowAssetLabels = {diffusion_model:'扩散模型（Diffusion Model）',vae:'VAE',text_encoder:'文本编码器'};

  function selectedWorkflowProfile() { const profiles=matchingWorkflowProfiles(); return profiles.find(profile=>profile.profile_id===$('#workflowProfile').value)||profiles[0]; }

  function storedWorkflowControls(profileId) { const all=creativeState.project?.generation?.workflow_controls; const value=all&&typeof all==='object'?all[profileId]:null; return value&&typeof value==='object'?value:{models:{},loras:[],sampler:'',scheduler:''}; }

  function workflowCompatibleModels(profile, control) { return creativeState.windowsModels.filter(item=>item.asset_type===control.asset_type&&['', 'unknown', profile.model_family].includes(String(item.model_family||'').toLowerCase())); }

  function workflowModelOptions(profile, control, selectedId) { const compatible=workflowCompatibleModels(profile,control),fallback=`使用工作流原设置 · ${control.current||'未记录'}`; return `<option value="">${escapeHtml(fallback)}</option>`+compatible.map(item=>`<option value="${escapeHtml(item.asset_id)}" ${item.asset_id===selectedId?'selected':''}>${escapeHtml(item.name)} · ${escapeHtml(item.relative_path)}</option>`).join(''); }

  function workflowSelectedModel(profile, control, selectedId) { const compatible=workflowCompatibleModels(profile,control); if(selectedId) return compatible.find(item=>item.asset_id===selectedId)||null; const current=String(control.current||'').replaceAll('\\','/').toLowerCase(); return compatible.find(item=>String(item.relative_path||'').toLowerCase()===current)||null; }

  function workflowCivitaiLink(item,label='Civitai / 提示词 ↗') { return item?.source_url?`<a class="workflow-civitai-link" href="${escapeHtml(item.source_url)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>`:''; }

  function workflowModelVisual(item) { if(!item) return '<div class="workflow-model-visual workflow-model-empty">默认底模尚未匹配清单</div>'; const previews=item.preview_urls||[],preview=previews.length?`<a class="workflow-model-preview" href="${escapeHtml(previews[0])}" target="_blank" rel="noreferrer" title="打开底模示例图"><img src="${escapeHtml(previews[0])}" alt="${escapeHtml(item.name)} 底模示例图" loading="lazy"><span>${previews.length} 张</span></a>`:'<div class="workflow-model-empty">尚无同名示例图</div>'; return `<div class="workflow-model-visual">${preview}${workflowCivitaiLink(item)}</div>`; }

  function workflowCompatibleLoras(profile) { return creativeState.windowsLoras.filter(item=>['', 'unknown', profile.model_family].includes(String(item.model_family||'').toLowerCase())); }

  function workflowLoraFolder(item) { const parts=String(item.relative_path||'').split('/').filter(Boolean); return parts.length>1?parts.slice(0,-1).slice(0,2).join('/'):'未分类'; }

  function workflowLoraSearchText(item) { return [item.name,item.relative_path,item.base_model,item.model_family,...(item.trigger_words||[]),...(item.tags||[])].join(' ').toLocaleLowerCase(); }

  function workflowLoraVisual(item, compact=false) { const preview=item?.preview_urls?.[0]; return preview?`<img src="${escapeHtml(preview)}" alt="${escapeHtml(item.name)} LoRA 示例图" loading="lazy">`:`<span class="workflow-lora-no-image">${compact?'L':'无图'}</span>`; }

  function renderWorkflowLoraPicker(profile, selectedIds) { const picker=$('#workflowLoraPicker'),compatible=workflowCompatibleLoras(profile),folders=[...new Set(compatible.map(workflowLoraFolder))].sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true,sensitivity:'base'})); if(!folders.includes(creativeState.workflowLoraFolder)) creativeState.workflowLoraFolder=''; $('#workflowLoraFolder').innerHTML=`<option value="">全部文件夹 · ${compatible.length}</option>`+folders.map(folder=>`<option value="${escapeHtml(folder)}" ${folder===creativeState.workflowLoraFolder?'selected':''}>${escapeHtml(folder)}</option>`).join(''); $('#workflowLoraSearch').value=creativeState.workflowLoraQuery; const needle=creativeState.workflowLoraQuery.trim().toLocaleLowerCase(),matched=compatible.filter(item=>!selectedIds.has(item.lora_id)&&(!creativeState.workflowLoraFolder||workflowLoraFolder(item)===creativeState.workflowLoraFolder)&&(!needle||workflowLoraSearchText(item).includes(needle))),visible=matched.slice(0,60); $('#workflowLoraPickerStatus').textContent=matched.length>visible.length?`找到 ${matched.length} 个，当前显示前 ${visible.length} 个；继续输入可缩小范围。`:`找到 ${matched.length} 个可选 LoRA。`; $('#workflowLoraResults').innerHTML=visible.length?visible.map(item=>`<article class="workflow-lora-result">${workflowLoraVisual(item)}<span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(workflowLoraFolder(item))} · ${escapeHtml(item.relative_path)}</small>${workflowCivitaiLink(item,'查看 Civitai ↗')}</span><button class="workflow-lora-add" type="button" data-workflow-lora-pick="${escapeHtml(item.lora_id)}">添加</button></article>`).join(''):'<div class="workflow-model-empty">当前搜索或文件夹下没有可添加的 LoRA。</div>'; picker.hidden=!creativeState.workflowLoraPickerOpen; }

  function renderWorkflowControls() {
    const profile=selectedWorkflowProfile(),container=$('#workflowControlList');
    container.dataset.projectId=creativeState.project?.project_id||'';
    container.dataset.profileId=profile?.profile_id||'';
    $('#workflowSampler').disabled=!profile; $('#workflowScheduler').disabled=!profile;
    if(!profile||!creativeState.project) {
      container.innerHTML='<p>请先选择一个可用的 ComfyUI 工作流。</p>';
      $('#workflowDefaultLoras').textContent=''; $('#workflowLoraRows').innerHTML='';
      $('#workflowSampler').innerHTML=''; $('#workflowScheduler').innerHTML='';
      $('#workflowSampler').value=''; $('#workflowScheduler').value='';
      $('#workflowAddLora').disabled=true; $('#workflowLoraPicker').hidden=true;
      $('#workflowLoraResults').innerHTML=''; $('#workflowLoraFolder').innerHTML='';
      $('#workflowLoraSearch').value=''; $('#workflowLoraPickerStatus').textContent='';
      $('#workflowControlHint').textContent='请先选择一个可用的 ComfyUI 工作流。';
      creativeState.workflowLoraPickerOpen=false; creativeState.workflowLoraQuery=''; creativeState.workflowLoraFolder='';
      return;
    }
    const stored=storedWorkflowControls(profile.profile_id),schema=profile.controls||{},models=stored.models||{};
    const modelRows=(schema.model_inputs||[]).map(control=>{ const label=escapeHtml(workflowAssetLabels[control.asset_type]||control.asset_type),select=`<label>${label}<select data-workflow-model="${escapeHtml(control.asset_type)}">${workflowModelOptions(profile,control,models[control.asset_type]||'')}</select></label>`; if(!['checkpoint','diffusion_model'].includes(control.asset_type)) return select; return `<div class="workflow-model-card">${select}${workflowModelVisual(workflowSelectedModel(profile,control,models[control.asset_type]||''))}</div>`; }).join('');
    container.innerHTML=modelRows||'<p>这个工作流没有可在这里切换的模型。</p>';
    const defaults=(schema.default_loras||[]).map(item=>`${item.name} @ ${Number(item.strength).toFixed(2)}`).join('、');
    $('#workflowDefaultLoras').textContent=defaults?`工作流会保留这些默认 LoRA：${defaults}`:'这个工作流没有启用默认 LoRA。';
    $('#workflowSampler').innerHTML=`<option value="">默认 · ${escapeHtml(schema.current_sampler||'未记录')}</option>`+(schema.samplers||[]).map(value=>`<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
    $('#workflowScheduler').innerHTML=`<option value="">默认 · ${escapeHtml(schema.current_scheduler||'未记录')}</option>`+(schema.schedulers||[]).map(value=>`<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`).join('');
    $('#workflowSampler').value=stored.sampler||''; $('#workflowScheduler').value=stored.scheduler||'';
    const rows=Array.isArray(stored.loras)?stored.loras:[],selectedIds=new Set(rows.map(item=>item.lora_id));
    $('#workflowLoraRows').innerHTML=rows.map((item,index)=>{ const lora=creativeState.windowsLoras.find(value=>value.lora_id===item.lora_id),name=lora?.name||item.lora_id,path=lora?.relative_path||'清单中已不存在'; return `<div class="workflow-lora-row" data-workflow-lora-row="${index}"><div class="workflow-lora-selected">${workflowLoraVisual(lora,true)}<span><strong>${escapeHtml(name)}</strong><small>${escapeHtml(path)}</small>${workflowCivitaiLink(lora,'查看 Civitai ↗')}<input data-workflow-lora-id type="hidden" value="${escapeHtml(item.lora_id||'')}"></span></div><label>强度<input data-workflow-lora-strength type="number" min="-2" max="2" step="0.05" value="${escapeHtml(item.strength??0.8)}"></label><button type="button" data-workflow-lora-remove="${index}" aria-label="移除 ${escapeHtml(name)}">×</button></div>`; }).join('');
    $('#workflowAddLora').disabled=rows.length>=Number(schema.max_additional_loras||4)||workflowCompatibleLoras(profile).length===0;
    renderWorkflowLoraPicker(profile,selectedIds);
    $('#workflowControlHint').textContent=creativeState.windowsModels.length?`已读取 ${creativeState.windowsModels.length} 个模型和 ${creativeState.windowsLoras.length} 个 LoRA。可以搜索名称或按 Windows 文件夹筛选。`:'还没有同步 Windows 模型清单；仍可使用工作流原来的模型。';
  }

  function saveWorkflowControlsFromForm() { const profile=selectedWorkflowProfile(),owner=$('#workflowControlList').dataset; if(!profile||!creativeState.project||owner.projectId!==creativeState.project.project_id||owner.profileId!==profile.profile_id) return; const models=Object.fromEntries([...document.querySelectorAll('[data-workflow-model]')].map(select=>[select.dataset.workflowModel,select.value]).filter(([,value])=>value)); const loras=[...document.querySelectorAll('[data-workflow-lora-row]')].map(row=>({lora_id:row.querySelector('[data-workflow-lora-id]').value,strength:Number(row.querySelector('[data-workflow-lora-strength]').value)})).filter(item=>item.lora_id); const all={...(creativeState.project.generation?.workflow_controls||{})}; all[profile.profile_id]={models,loras,sampler:$('#workflowSampler').value,scheduler:$('#workflowScheduler').value}; creativeState.project.generation={...(creativeState.project.generation||{}),workflow_controls:all}; queueCreativeSave(); }

  function renderWorkflowProfiles() {
    const select = $('#workflowProfile'); const profiles = matchingWorkflowProfiles(); const previous = select.value;
    select.innerHTML = profiles.map(profile => `<option value="${escapeHtml(profile.profile_id)}">${escapeHtml(profile.label)} · ${profile.node_count} 个节点</option>`).join('');
    if (profiles.some(profile => profile.profile_id === previous)) select.value = previous;
    const selected = profiles.find(profile => profile.profile_id === select.value) || profiles[0];
    if ($('#creativeWorkflowSummary')) $('#creativeWorkflowSummary').textContent = selected ? `当前工作流：${selected.name || selected.profile_id}` : '尚未选择工作流';
    updateWorkflowSendState();
    renderWorkflowControls();
    renderWorkflowMessage(selected);
  }

  function renderWorkflowMessage(selected = selectedWorkflowProfile()) {
    const currentMessage = creativeState.workflowMessageProjectId === creativeState.project?.project_id ? creativeState.workflowMessage : '';
    if (currentMessage) { $('#workflowRunStatus').textContent = currentMessage; return; }
    if (!selected) { $('#workflowRunStatus').textContent = `还没有导入适用于 ${creativeState.profile === 'anima' ? 'Anima' : 'Krea 2'} 的 ComfyUI 工作流。`; return; }
    if (creativeCompiledInput !== creativeContentSnapshot()) { $('#workflowRunStatus').textContent = '正在更新当前 Prompt，请稍后再发送。'; return; }
    if (creativeState.outputs[creativeState.profile]?.ready !== true) { $('#workflowRunStatus').textContent = 'Prompt 尚未就绪；请查看上方提示，完成英文内容或重新确认画面方案。'; return; }
    const omitted = (selected.low_cost_omits || []).join('、');
    $('#workflowRunStatus').textContent = omitted ? `低成本模式会跳过：${omitted}。` : '使用当前项目 Prompt 与生成参数投递。';
  }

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

  async function checkTagCompletionStatus() {
    try {
      creativeState.tagStatus = await creativeJson('/api/tag-completions/status');
    } catch {
      creativeState.tagStatus = null;
    }
    renderTagCompletionBanner();
  }

  function renderTagCompletionBanner() {
    const banner = $('#tagCompletionBanner');
    if (!banner) return;
    if (creativeState.profile !== 'anima') {
      banner.hidden = true;
      return;
    }
    if (creativeState.tagDownloading) {
      banner.hidden = false;
      banner.className = 'tag-completion-banner';
      banner.innerHTML = '<span>正在下载并导入 Danbooru 标签库……</span><button disabled>下载中</button>';
      return;
    }
    if (!creativeState.tagStatus || !creativeState.tagStatus.installed) {
      banner.hidden = false;
      banner.className = 'tag-completion-banner';
      banner.innerHTML = '<span>Danbooru 标签自动补全库未安装（约 1.5MB）。</span><button data-tag-action="download">下载安装标签库</button>';
      return;
    }
    banner.hidden = true;
  }

  async function triggerTagDownload() {
    creativeState.tagDownloading = true;
    renderTagCompletionBanner();
    try {
      await creativeJson('/api/tag-completions/download', {method: 'POST'});
      const poll = setInterval(async () => {
        try {
          const status = await creativeJson('/api/tag-completions/status');
          if (status.installed) {
            clearInterval(poll);
            creativeState.tagStatus = status;
            creativeState.tagDownloading = false;
            const banner = $('#tagCompletionBanner');
            if (banner) {
              banner.className = 'tag-completion-banner is-ready';
              banner.innerHTML = `<span>✓ Danbooru 标签库已就绪（共 ${(status.total_tags || 0).toLocaleString()} 个标签）。</span><button data-tag-action="dismiss">关闭</button>`;
              setTimeout(() => { if (banner && banner.classList.contains('is-ready')) banner.hidden = true; }, 4000);
            }
          }
        } catch {
          // ignore transient poll errors
        }
      }, 1500);
    } catch (err) {
      creativeState.tagDownloading = false;
      showCreativeError(err);
      renderTagCompletionBanner();
    }
  }

  let tagFetchTimer = null;
  let tagAbortController = null;
  let activeTagSlot = null;
  let activeTagInput = null;
  let tagCandidates = [];
  const normalizeTagKey = (value) => String(value || '').replace(/_/g, ' ').trim().toLowerCase();
  let tagSelectedIndex = 0;

  function hideTagDropdown() {
    clearTimeout(tagFetchTimer);
    tagAbortController?.abort();
    tagAbortController = null;
    tagCandidates = [];
    tagSelectedIndex = 0;
    activeTagInput = null;
    activeTagSlot = null;
    const dropdown = $('#tagAutocompleteDropdown');
    if (dropdown) dropdown.hidden = true;
  }

  function getTagTokenAtCursor(textarea) {
    const text = textarea.value;
    const pos = textarea.selectionStart;
    const lastComma = text.lastIndexOf(',', pos - 1);
    const start = lastComma === -1 ? 0 : lastComma + 1;
    const rawToken = text.slice(start, pos);
    if (rawToken.includes('\n')) return null;
    const query = rawToken.trim();
    return { query, start, end: pos };
  }

  function formatTagCount(count) {
    const n = Number(count) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(0) + 'k';
    return String(n);
  }

  function updateTagHighlight() {
    const dropdown = $('#tagAutocompleteDropdown');
    if (!dropdown || dropdown.hidden) return;
    const items = dropdown.querySelectorAll('.tag-autocomplete-item');
    items.forEach((el, idx) => {
      el.classList.toggle('is-selected', idx === tagSelectedIndex);
      if (idx === tagSelectedIndex) {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function renderTagDropdown() {
    const dropdown = $('#tagAutocompleteDropdown');
    if (!dropdown || !activeTagInput || !tagCandidates.length) {
      hideTagDropdown();
      return;
    }

    const currentSlotTags = new Set(
      (activeTagInput.value || '').split(',').map(normalizeTagKey).filter(Boolean)
    );
    const allProjectTags = new Set();
    Object.values(creativeState.project?.slots || {}).forEach(val => {
      (val || '').split(',').forEach(s => {
        const t = normalizeTagKey(s);
        if (t) allProjectTags.add(t);
      });
    });

    const catLabels = {0: '普通', 1: '画师', 3: '作品', 4: '角色', 5: '元标签'};

    dropdown.innerHTML = tagCandidates.map((item, idx) => {
      const tagText = item.display_tag || (item.tag || '').replace(/_/g, ' ');
      const tagLower = normalizeTagKey(tagText);
      const inCurrent = currentSlotTags.has(tagLower);
      const inProject = allProjectTags.has(tagLower);
      const isAdded = inCurrent || inProject;
      const isSelected = idx === tagSelectedIndex;
      const catName = catLabels[item.category] || '标签';
      const zhHtml = item.translation_zh ? `<span class="tag-zh">${escapeHtml(item.translation_zh)}</span>` : '';
      const aliasList = (item.aliases || []).slice(0, 4);
      const aliasHtml = zhHtml + (aliasList.length ? `<span class="tag-alias">别名: ${escapeHtml(aliasList.join('、'))}</span>` : '');
      const addedBadge = inCurrent ? '<span class="tag-added-badge">当前已加</span>' : (inProject ? '<span class="tag-added-badge">已在其他槽</span>' : '');

      return `<div class="tag-autocomplete-item ${isSelected ? 'is-selected' : ''} ${isAdded ? 'is-added' : ''}" data-tag-index="${idx}">` +
        `<span class="tag-cat-badge tag-cat-${item.category}">${catName}</span>` +
        `<span class="tag-name">${escapeHtml(tagText)}</span>` +
        aliasHtml +
        `<span class="tag-count">${formatTagCount(item.post_count)}</span>` +
        addedBadge +
        `</div>`;
    }).join('');

    const rect = activeTagInput.getBoundingClientRect();
    dropdown.style.left = `${rect.left}px`;
    dropdown.style.width = `${Math.max(rect.width, 320)}px`;

    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow < 220 && rect.top > 220) {
      dropdown.style.bottom = `${window.innerHeight - rect.top + 4}px`;
      dropdown.style.top = 'auto';
    } else {
      dropdown.style.top = `${rect.bottom + 4}px`;
      dropdown.style.bottom = 'auto';
    }
    dropdown.hidden = false;
    updateTagHighlight();
  }

  function selectTagCandidate(candidate) {
    if (!activeTagInput || !candidate) return;
    const textarea = activeTagInput;
    const text = textarea.value;
    const pos = textarea.selectionStart;
    const lastComma = text.lastIndexOf(',', pos - 1);
    const start = lastComma === -1 ? 0 : lastComma + 1;
    const nextComma = text.indexOf(',', pos);
    const end = nextComma === -1 ? text.length : nextComma;

    const before = text.slice(0, start);
    const after = text.slice(end);

    const cleanBefore = before.length > 0 && !before.endsWith(' ') ? before + ' ' : before;
    const cleanAfter = after.replace(/^,\s*/, '');
    const insertText = (candidate.display_tag || (candidate.tag || '').replace(/_/g, ' ')) + ', ';

    textarea.value = cleanBefore + insertText + cleanAfter;
    const newCursorPos = cleanBefore.length + insertText.length;
    textarea.setSelectionRange(newCursorPos, newCursorPos);
    textarea.focus();

    hideTagDropdown();
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    renderOutput();
  }

  async function addEntryToCreative(item, slot) {
    await ensureCreativeProject();
    const project = collectCreative(); if (project.slot_locks?.[slot]) throw new Error('这个槽位已锁定，请先解锁再加入资料'); const current = project.slots[slot] || ''; const addition = item.content || item.title || '';
    if (addition && !current.includes(addition)) project.slots[slot] = [current, addition].filter(Boolean).join(', ');
    const key = `${item.source_id}:${item.external_id}:${slot}`;
    if (!project.references.some(ref => ref.key === key)) project.references.push({key, slot, source_id:item.source_id, external_id:item.external_id, title:item.title, kind:item.kind, safety:item.safety, source_url:item.source_url || '', visuals:item.visuals || []});
    creativeState.project = project; renderCreativeProject(); await saveCreative(); await setView('creative');
  }

  function sourcingPayload(queryHints = {}) {
    const project = collectCreative();
    return {brief:project.brief_zh, slots:project.slots, slot_locks:project.slot_locks, safety_mode:project.safety_mode, query_hints:queryHints, limit_per_slot:6};
  }

  function setSourcingStatus(message) {
    $('#sourcingStatus').textContent = message;
    $('#sourcingRailStatus').textContent = message;
  }

  async function expandCreativeSourcing(runId, payload) {
    const model = $('#lmModel').value;
    if (!model || $('#assistCreative').disabled) {
      setSourcingStatus(`本地快速检索完成：${creativeState.sourcing?.candidate_count || 0} 条真实资料。LM Studio 未连接，本轮不做检索词扩展。`);
      return;
    }
    try {
      const expanded = await creativeJson('/api/creative/source/expand', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({brief:payload.brief, slots:payload.slots, slot_locks:payload.slot_locks, model})});
      if (runId !== creativeState.sourcingRun) return;
      setSourcingStatus(`本地结果已可用；${expanded.model || '本地模型'} 已扩展检索词，正在补充候选…`);
      const enriched = await creativeJson('/api/creative/source', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload, query_hints:expanded.queries})});
      if (runId !== creativeState.sourcingRun) return;
      creativeState.sourcing = enriched; renderSourcing();
      setSourcingStatus(`找到 ${enriched.candidate_count} 条本地参考资料。${expanded.model || '本地模型'} 帮您补充了检索词，但没有自动写入画面。`);
    } catch (error) {
      if (runId !== creativeState.sourcingRun) return;
      setSourcingStatus(`本地候选仍可使用；模型扩展未完成：${error.message}`);
    }
  }

  async function runCreativeSourcing() {
    await ensureCreativeProject();
    const payload = sourcingPayload();
    if (!payload.brief) throw new Error('请先写一段中文创作想法');
    const runId = ++creativeState.sourcingRun;
    const button = $('#sourceCreative'); button.disabled = true; button.textContent = '正在检索本地资料…';
    creativeState.sourcingProjectId = creativeState.project.project_id; $('#sourcingPanel').hidden = false; setSourcingStatus('正在按七个槽位检索本机资料库…');
    try {
      const result = await creativeJson('/api/creative/source', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
      if (runId !== creativeState.sourcingRun) return;
      creativeState.sourcing = result; renderSourcing();
      setSourcingStatus(`本地快速检索完成：${result.candidate_count} 条真实资料。正在由已加载模型扩展检索词…`);
      expandCreativeSourcing(runId, payload);
    } finally {
      if (runId === creativeState.sourcingRun) { button.disabled = false; button.textContent = '从提示词库找参考'; }
    }
  }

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

  function closeOcSeed() {
    creativeState.ocSeed = null;
    $('#ocSeedModal').hidden = true;
    document.body.style.overflow = '';
  }

  function selectedOcSeedValue(name, fallback) {
    return document.querySelector(`input[name="${name}"]:checked`)?.value || fallback;
  }

  function selectedOcOutfit(seed) {
    const outfitId = $('#ocSeedOutfit').value;
    return (seed.outfits || []).find(outfit => outfit.id === outfitId) || null;
  }

  function updateOcSeedPreview() {
    const seed = creativeState.ocSeed; if (!seed) return;
    const view = selectedOcSeedValue('ocSeedView', 'front');
    const rating = selectedOcSeedValue('ocSeedRating', 'sfw');
    const parts = [];
    parts.push(mergeSlotValue(seed.basic_character, $('#ocSeedAppearance').checked ? seed.appearance?.[view]?.[rating] : ''));
    const outfit = selectedOcOutfit(seed); if (outfit) parts.push(outfit[view] || outfit.front || '');
    $('#ocSeedPreview').textContent = parts.filter(Boolean).join('\n\n') || '没有可用的分层外观。';
  }

  function renderOcSeed(seed) {
    const hasAppearance = Boolean(seed.appearance?.has_sfw || seed.appearance?.has_nsfw);
    $('#ocSeedSummary').textContent = `${seed.name} · ${seed.world || '未分世界'} · ${seed.outfits.length} 套服装 · ${seed.gallery.length} 张图库图片`;
    $('#ocSeedAppearance').checked = hasAppearance;
    $('#ocSeedAppearance').disabled = !hasAppearance;
    $('#ocSeedNsfw').disabled = !seed.appearance?.has_nsfw;
    document.querySelector('input[name="ocSeedRating"][value="sfw"]').checked = true;
    document.querySelector('input[name="ocSeedView"][value="front"]').checked = true;
    $('#ocSeedOutfit').innerHTML = '<option value="">不引用服装</option>' + seed.outfits.map(outfit => `<option value="${escapeHtml(outfit.id)}">${escapeHtml(outfit.label)}${outfit.name_en && outfit.name_en !== outfit.label ? ` / ${escapeHtml(outfit.name_en)}` : ''}</option>`).join('');
    const preferredOutfit = seed.active_outfit_id || seed.outfits[0]?.id || '';
    if ([...$('#ocSeedOutfit').options].some(option => option.value === preferredOutfit)) $('#ocSeedOutfit').value = preferredOutfit;
    const toggles = [
      ['ocSeedStory', Boolean(seed.story), Boolean(seed.story)],
      ['ocSeedGallery', Boolean(seed.gallery.length), Boolean(seed.gallery.length)],
      ['ocSeedWorld', false, Boolean(seed.world_context?.lore && Object.keys(seed.world_context.lore).length)],
      ['ocSeedRelationships', false, Boolean(seed.relationships.length)],
      ['ocSeedTimeline', false, Boolean(seed.timeline.length)],
    ];
    toggles.forEach(([id, checked, enabled]) => { const input = $('#' + id); input.checked = checked; input.disabled = !enabled; });
    $('#ocSeedPromptList').innerHTML = seed.prompts.length ? seed.prompts.map(prompt => `<label class="oc-seed-prompt"><input type="checkbox" value="${escapeHtml(prompt.id)}"><span><strong>${escapeHtml(prompt.label)}</strong><small>${escapeHtml(prompt.text)}</small></span></label>`).join('') : '<p class="oc-seed-empty">这个角色还没有 Prompt 快照。</p>';
    $('#ocSeedNote').textContent = '确认后将外观与服装追加到创作台正文。已锁定的角色和服装槽位会保留。';
    updateOcSeedPreview();
    window.promptHubI18n?.translateTree($('#ocSeedModal'), {staticText:true});
  }

  let ocSeedRun = 0;
  async function startFromCharacter(item) {
    const run = ++ocSeedRun;
    const seed = await creativeJson('/api/oc-manager/characters/' + encodeURIComponent(item.character_id) + '/creative-seed');
    if (run !== ocSeedRun || document.body.dataset.appView !== 'characters') return;
    creativeState.ocSeed = seed;
    renderOcSeed(seed);
    $('#ocSeedModal').hidden = false;
    document.body.style.overflow = 'hidden';
    queueMicrotask(() => $('.oc-seed-dialog').focus());
  }

  function replaceOcBlock(existing, label, characterId, content) {
    const clean = String(existing || '').replace(/\n?\[OC Manager (?:创作上下文|引用记录) · [^\]]+\][\s\S]*?\[\/OC Manager (?:创作上下文|引用记录)\]\n?/g, '\n').trim();
    if (!content.trim()) return clean;
    const block = `[OC Manager ${label} · ${characterId}]\n${content.trim()}\n[/OC Manager ${label}]`;
    return [clean, block].filter(Boolean).join('\n\n').slice(0, 6000);
  }

  function ocWorldText(seed) {
    const lore = seed.world_context?.lore || {};
    return JSON.stringify(lore, null, 2).slice(0, 2600);
  }

  function ocRelationshipText(seed) {
    return (seed.relationships || []).map(item => `${item.type} → ${item.target_id || '未知角色'}${item.note ? `：${item.note}` : ''}`).join('\n');
  }

  function ocTimelineText(seed) {
    return (seed.timeline || []).map(item => `${item.date ? `${item.date} · ` : ''}${item.title || '未命名事件'}${item.description ? `：${item.description}` : ''}`).join('\n');
  }

  function mergeSlotValue(current, incoming) {
    const left = String(current || '').trim(), right = String(incoming || '').trim();
    if (!right || left.toLowerCase().includes(right.toLowerCase())) return left;
    return [left, right].filter(Boolean).join(', ');
  }

  async function applyOcSeed() {
    const seed = creativeState.ocSeed; if (!seed) return;
    const button = $('#applyOcSeed'); button.disabled = true; button.textContent = '正在准备创作项目…';
    try {
      // The legacy project list also contains Studio drafts and datasets. Never
      // pick its most recent entry as an implicit destination for an OC.
      const active = creativeState.project;
      const separate = !active || active.generation?.studio || (active.character_id && active.character_id !== seed.character_id);
      const project = separate ? blankProject() : collectCreative();
      const view = selectedOcSeedValue('ocSeedView', 'front');
      const rating = selectedOcSeedValue('ocSeedRating', 'sfw');
      const appearanceText = $('#ocSeedAppearance').checked ? seed.appearance?.[view]?.[rating] || '' : '';
      const characterText = mergeSlotValue(seed.basic_character, appearanceText);
      const outfit = selectedOcOutfit(seed);
      const locked = [];
      if (!project.slot_locks?.character) project.slots.character = characterText;
      else locked.push('角色');
      if (outfit) {
        if (!project.slot_locks?.outfit) project.slots.outfit = outfit[view] || outfit.front || '';
        else locked.push('服装');
      }
      if (!project.slot_locks?.composition) project.slots.composition = mergeSlotValue(project.slots.composition, view === 'back' ? 'from behind' : 'front view');
      else locked.push('构图');
      project.title = `${seed.name} · 绘图项目`;
      project.character_id = seed.character_id;
      project.safety_mode = rating === 'nsfw' ? 'adult' : 'sfw';

      const context = [];
      if ($('#ocSeedStory').checked && seed.story) context.push(`[角色背景]\n${seed.story}`);
      if ($('#ocSeedWorld').checked) context.push(`[世界观 · ${seed.world || '未分世界'}]\n${ocWorldText(seed)}`);
      if ($('#ocSeedRelationships').checked) context.push(`[角色关系]\n${ocRelationshipText(seed)}`);
      if ($('#ocSeedTimeline').checked) context.push(`[角色时间线]\n${ocTimelineText(seed)}`);
      project.brief_zh = replaceOcBlock(project.brief_zh, '创作上下文', seed.character_id, context.filter(Boolean).join('\n\n'));

      const selectedPromptIds = new Set([...document.querySelectorAll('#ocSeedPromptList input:checked')].map(input => input.value));
      const records = seed.prompts.filter(prompt => selectedPromptIds.has(prompt.id)).map(prompt => `[Prompt 快照 · ${prompt.label}]\n${prompt.text}`);
      if ($('#ocSeedAppearance').checked && seed.appearance?.negative) records.push(`[角色外观负面词]\n${seed.appearance.negative}`);
      project.test_notes = replaceOcBlock(project.test_notes, '引用记录', seed.character_id, records.join('\n\n'));

      project.references = (project.references || []).filter(ref => !(ref.source_id === 'oc-manager' && ref.kind === 'character'));
      if ($('#ocSeedGallery').checked && seed.gallery.length) project.references.push({key:`oc:${seed.character_id}`, slot:'character', source_id:'oc-manager', external_id:seed.character_id, title:seed.name, kind:'character', visuals:seed.gallery.map(image => ({thumbnail_url:image.thumbnail_url, original_url:image.original_url}))});
      const visual = [
        !project.slot_locks?.character && characterText,
        outfit && !project.slot_locks?.outfit && project.slots.outfit,
      ].filter(Boolean).join('\n');
      if (separate) {
        if (!creativeState.loadedMeta) await loadCreativeMeta();
        if (creativeState.ocSeed !== seed) return;
        await createCreativeProject(project);
      } else {
        creativeState.project = project;
        renderCreativeProject();
        await saveCreative();
      }
      closeOcSeed();
      if (visual && window.SodaWorkbench) {
        await window.SodaWorkbench.applySlots({body:visual}, {manualBody:true});
      } else await setView('creative');
      $('#creativeSaveState').textContent = locked.length ? `已导入 OC；已保护锁定槽位：${[...new Set(locked)].join('、')}` : '已导入 OC 选择并保存';
    } finally {
      button.disabled = false; button.textContent = '确认并进入创作台';
    }
  }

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
