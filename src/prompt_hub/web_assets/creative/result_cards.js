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
