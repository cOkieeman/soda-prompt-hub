
(() => {
  const state = {results: [], projects: [], settings: {default_directory:''}, scanJob: null, scanTimer: null, scanBusy: false};
  const labels = {unreviewed:'未审核', candidate:'数据集候选', failed_test:'失败测试', reference:'已关联'};
  const sourceLabels = {directory_scan:'目录扫描',worker_return:'Worker 回传',manual_upload:'手动导入',legacy_import:'历史导入'};
  const api = async (url, options={}) => { const response=await fetch(url,options); const payload=await response.json().catch(()=>({})); if(!response.ok) throw new Error(payload.detail||`请求失败：${response.status}`); return payload; };
  const jsonOptions = payload => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
  const value = (metadata, key, fallback='—') => metadata?.[key] ?? fallback;
  function displayPrompts(metadata) {
    const positive=(metadata.positive_prompts||[]).map(String).filter(item=>item.trim());
    const negative=new Set((metadata.negative_prompts||[]).map(item=>String(item).trim()));
    const text=(metadata.text_prompts||[]).map(String).filter(item=>item.trim()&&!negative.has(item.trim()));
    const longestPositive=positive.reduce((best,item)=>item.length>best.length?item:best,'');
    const richerText=text.reduce((best,item)=>item.length>best.length?item:best,'');
    return positive.length&&longestPositive.length<12&&richerText.length>longestPositive.length?[richerText]:(positive.length?positive:text);
  }
  function metadataMarkup(result) {
    const metadata=result.metadata||{};
    if(!result.metadata_present) return '<div class="comfy-meta-summary comfy-no-meta"><strong>图片里没有保存生成参数</strong><br>仍然可以保留并关联项目，但这里不会猜测参数。</div>';
    const loras=(metadata.loras||[]).map(item=>`${item.name} @ ${item.strength_model??'?'}`).join(' · ')||'无';
    const prompts=displayPrompts(metadata);
    return `<div class="comfy-meta-summary"><strong>${escapeHtml(metadata.checkpoint||'未识别模型')}</strong><br>随机种子 ${escapeHtml(value(metadata,'seed'))} · 步数 ${escapeHtml(value(metadata,'steps'))} · CFG ${escapeHtml(value(metadata,'cfg'))}<br>采样器 ${escapeHtml(metadata.sampler||'未识别')} · 调度器 ${escapeHtml(metadata.scheduler||'未识别')}<br>LoRA：${escapeHtml(loras)}${prompts.length?`<p class="comfy-prompt">${escapeHtml(prompts.join('\n'))}</p>`:''}</div>`;
  }
  function card(result) {
    const associated=(result.associations||[]).map(item=>item.id).join(' · ');
    const source=sourceLabels[result.source_kind]||'历史导入', sourcePath=result.source_root||result.source_path||'旧版本未记录完整路径', batch=result.import_batch_id?` · 批次 ${result.import_batch_id}`:'';
    const remove=associated?'<button class="comfy-button secondary" disabled title="已关联项目的图片不能移出结果库">已关联，不能移出</button>':'<button class="comfy-button secondary" data-comfy-action="remove">移出结果库</button>';
    return `<article class="comfy-card" data-comfy-result="${escapeHtml(result.result_id)}"><a class="comfy-card-image" href="${escapeHtml(result.original_url)}" target="_blank" rel="noopener"><img src="${escapeHtml(result.thumbnail_url)}" alt="${escapeHtml(result.filename)}"><span class="comfy-disposition">${escapeHtml(labels[result.disposition]||result.disposition)}</span></a><div class="comfy-card-body"><div class="comfy-card-title"><strong>${escapeHtml(result.filename)}</strong><span>${result.width}×${result.height}</span></div><div class="comfy-origin"><strong>${escapeHtml(source)}</strong> · ${escapeHtml(new Date(result.created_at).toLocaleString('zh-CN'))}<br>${escapeHtml(sourcePath)}${escapeHtml(batch)}</div>${metadataMarkup(result)}${associated?`<p>已关联：${escapeHtml(associated)}</p>`:''}<details class="comfy-details"><summary>查看图片中的原始技术信息</summary><pre>${escapeHtml(JSON.stringify(result.metadata||{},null,2))}</pre></details><div class="comfy-actions"><button class="comfy-button secondary" data-comfy-action="attach">只作为项目参考</button><button class="comfy-button signal" data-comfy-action="candidate">加入数据集候选</button><button class="comfy-button secondary" data-comfy-action="failed">记录为失败测试</button><button class="comfy-button" data-comfy-action="branch">用这张图建立下一版</button>${remove}</div></div></article>`;
  }
  function render() { const filter=$('#comfyFilter').value,source=$('#comfySourceFilter').value; const items=state.results.filter(item=>(!filter||item.disposition===filter)&&(!source||item.source_kind===source)); $('#comfyGrid').innerHTML=items.length?items.map(card).join(''):'<div class="comfy-empty"><div><strong>这里还没有对应的图片</strong><p>调整筛选，或导入新的图片。</p></div></div>'; }
  function status(message) { $('#comfyStatus').textContent=message; }
  async function load() { [state.results,state.projects,state.settings]=await Promise.all([api('/api/comfy-results?limit=300'),api('/api/creative/projects?limit=100'),api('/api/comfy-results/settings')]); const selected=$('#comfyProject').value; $('#comfyProject').innerHTML='<option value="">请选择项目</option>'+state.projects.map(item=>`<option value="${escapeHtml(item.project_id)}">第 ${item.lineage?.iteration||1} 版 · ${escapeHtml(item.title)}</option>`).join(''); if(state.projects.some(item=>item.project_id===selected)) $('#comfyProject').value=selected; if(!$('#comfyDirectory').value.trim()&&state.settings.default_directory) $('#comfyDirectory').value=state.settings.default_directory; render(); }
  async function importFile(event) { event.preventDefault(); const file=$('#comfyFile').files[0]; if(!file) return status('请先选择一张图片。'); status(`正在读取 ${file.name}…`); const outcome=await api('/api/comfy-results/import?filename='+encodeURIComponent(file.name),{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file}); await load(); status(outcome.duplicate?'这张图已经在回流库中，未重复建立记录。':`已导入 ${file.name}；请核对参数并选择处理方式。`); }
  const scanApi = (url, options={}) => api(url, {...options, signal:AbortSignal.timeout(15000)});
  function scanControls(busy) {
    state.scanBusy=busy;
    $('#comfyScanStart').disabled=busy;
    $('#comfyScanStart').textContent=busy?'扫描任务进行中…':'扫描这个文件夹';
    $('#comfyDirectory').readOnly=busy;
    $('#comfyScanCancel').hidden=!busy||!state.scanJob;
    $('#comfyDirectoryForm').setAttribute('aria-busy',String(busy));
  }
  function renderScan(job) {
    state.scanJob=job;
    const busy=['queued','running'].includes(job.status), bar=$('#comfyScanProgress');
    scanControls(busy);
    $('#comfyScanCancel').disabled=Boolean(job.cancel_requested);
    $('#comfyScanCancel').textContent=job.cancel_requested?'正在取消…':'取消扫描';
    bar.hidden=!busy;
    if(job.progress_total>0) { bar.max=job.progress_total; bar.value=job.progress_current; }
    else bar.removeAttribute('value');
    let message=job.progress_message||'正在准备扫描';
    if(job.status==='queued') message='已进入后台队列，等待前面的任务结束。';
    if(job.status==='running'&&job.progress_total) message=`已处理 ${job.progress_current} / ${job.progress_total} 张 · ${message}`;
    if(job.cancel_requested&&busy) message='已请求取消；当前文件处理结束后停止，已导入图片保留。';
    if(job.status==='completed') {
      const r=job.result;
      message=`扫描完成：${r.scanned} 张，新增 ${r.imported}，重复 ${r.duplicates}，失败 ${(r.failed||[]).length}。`;
      if(r.failed?.length) message+=' '+r.failed.slice(0,3).map(item=>`${item.path}：${item.error}`).join('；');
    }
    if(job.status==='failed') message=`扫描失败：${job.error}。已导入的图片保留，排除问题后可重新扫描。`;
    if(job.status==='canceled') message='扫描已取消；已导入的图片保留，再次扫描会跳过重复图片。';
    $('#comfyScanStatus').textContent=message;
    $('#comfyScanStatus').dataset.tone=job.status==='failed'?'error':'';
    $('#comfyScanDetail').textContent=`目录：${job.payload.source_path} · ${job.job_id} · 状态确认于 ${new Date().toLocaleTimeString()}`;
    return busy;
  }
  function scheduleScanPoll() {
    clearTimeout(state.scanTimer);
    state.scanTimer=setTimeout(()=>refreshScan().catch(showScanConnectionError),1000);
  }
  function showScanConnectionError(error) {
    $('#comfyScanStatus').textContent=`暂时无法确认扫描状态：${error.message}。后台可能仍在处理，请勿重复提交；正在重连…`;
    $('#comfyScanStatus').dataset.tone='error';
    scanControls(true);
    clearTimeout(state.scanTimer);
    state.scanTimer=setTimeout(()=>refreshScan().catch(showScanConnectionError),3000);
  }
  async function refreshScan() {
    clearTimeout(state.scanTimer);
    const job=await scanApi('/api/comfy-results/scan-jobs/latest');
    if(!job) { state.scanJob=null; scanControls(false); $('#comfyScanStatus').textContent='尚未开始扫描。'; return; }
    const previous=state.scanJob;
    if(renderScan(job)) scheduleScanPoll();
    else if(!previous||previous.status!==job.status) {
      load().catch(error=>status(`扫描状态已更新，但结果列表刷新失败：${error.message}`));
    }
  }
  async function importDirectory(event) {
    event.preventDefault(); if(state.scanBusy) return;
    const path=$('#comfyDirectory').value.trim();
    if(!path) { $('#comfyScanStatus').textContent='请填写结果文件夹路径。'; $('#comfyDirectory').focus(); return; }
    scanControls(true); $('#comfyScanStatus').textContent='正在提交后台扫描任务…';
    try { const job=await scanApi('/api/comfy-results/scan-jobs',jsonOptions({source_path:path,remember:$('#comfyRememberDirectory').checked})); renderScan(job); scheduleScanPoll(); }
    catch(error) { showScanConnectionError(error); }
  }
  async function cancelScan() {
    if(!state.scanJob) return;
    $('#comfyScanCancel').disabled=true;
    try { renderScan(await scanApi(`/api/jobs/${encodeURIComponent(state.scanJob.job_id)}/cancel`,{method:'POST'})); scheduleScanPoll(); }
    catch(error) { showScanConnectionError(error); }
  }
  async function act(resultId, action) { const projectId=$('#comfyProject').value; if(action==='remove') { if(!confirm('把这张图移出 Prompt Hub 结果库？\n\n源目录里的原图不会删除；Prompt Hub 管理副本会进入内部回收区。')) return; await api(`/api/comfy-results/${encodeURIComponent(resultId)}`,{method:'DELETE'}); status('已移出结果库；源图片未删除，管理副本已进入内部回收区。'); }
    else if(action!=='failed'&&!projectId) return status('请先在上方选择这张图所属的创作项目。'); else if(action==='failed') { await api(`/api/comfy-results/${encodeURIComponent(resultId)}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({disposition:'failed_test'})}); status('已记录为失败测试；图片没有进入任何训练集。'); }
    else if(action==='branch') { const child=await api(`/api/comfy-results/${encodeURIComponent(resultId)}/branch/${encodeURIComponent(projectId)}`,{method:'POST'}); status(`已建立 ${child.title}；来源工作流和参数已经保存在版本记录中。`); }
    else { const endpoint=action==='candidate'?'candidate':'attach'; await api(`/api/comfy-results/${encodeURIComponent(resultId)}/${endpoint}/${encodeURIComponent(projectId)}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expected_revision:state.projects.find(project=>project.project_id===projectId)?.revision})}); status(action==='candidate'?'已关联并加入数据集候选；仍需在创作台确认图片说明。':'已关联项目；图片尚未进入数据集。'); }
    await load(); }
  $('#comfyFile').addEventListener('change',event=>{ const file=event.target.files[0]; $('#comfyFileName').textContent=file?`${file.name} · ${(file.size/1024/1024).toFixed(2)} MiB`:'尚未选择图片'; });
  $('#comfyFileForm').addEventListener('submit',event=>importFile(event).catch(error=>status(error.message)));
  $('#comfyDirectoryForm').addEventListener('submit',event=>importDirectory(event).catch(error=>status(error.message)));
  $('#comfyScanCancel').addEventListener('click',cancelScan);
  $('#comfyRefresh').addEventListener('click',()=>load().then(()=>status('结果列表已刷新。')).catch(error=>status(error.message)));
  $('#comfyFilter').addEventListener('change',render);
  $('#comfySourceFilter').addEventListener('change',render);
  $('#comfyGrid').addEventListener('click',event=>{ const button=event.target.closest('[data-comfy-action]'); if(!button) return; const card=button.closest('[data-comfy-result]'); button.disabled=true; act(card.dataset.comfyResult,button.dataset.comfyAction).catch(error=>status(error.message)).finally(()=>button.disabled=false); });
  window.ensureComfyResults=async()=>{ refreshScan().catch(showScanConnectionError); await load(); };
})();
