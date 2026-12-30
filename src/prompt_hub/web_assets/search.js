
(() => {
  const state={indexes:[],payload:null,visualStatus:null,visualFile:null,visualJob:null,downloadJob:null,detectedModel:null,mode:'text'};
  let resultRun = 0;
  let previewURL = '';
  const modeHints = {
    text: '输入关键词后会查找本地提示词。图片检索需要先建立本机图片索引。',
    visual: '选择一张参考图后，系统会在本机图片索引中查找相似画面。',
    clusters: '点击“开始分组浏览”，无需输入关键词也能查看相近画面。'
  };
  const assetTypeLabels={gallery_image:'画廊图片',comfy_result:'Windows 出图',dataset_image:'数据集图片',lora_preview:'LoRA 示例图',model_preview:'底模示例图',prompt_visual:'提示词视觉参考',result_image:'创作结果',web_visual:'网页视觉资料'};
  const safetyLabels={sfw:'普通',suggestive:'轻度成人向',adult:'成人向','explicit-adult':'明确成人向',unrated:'尚未分级'};
  async function api(url,options={}) { const response=await fetch(url,options); const payload=await response.json().catch(()=>({})); if(!response.ok) throw new Error(payload.detail||`请求失败: ${response.status}`); return payload; }
  function localMedia(path) {
    return typeof path === 'string' && /^\/(?:media|result-media|dataset-workspaces|comfy-results|api\/(?:gallery\/assets|windows-loras\/previews|windows-models\/previews|web-captures|local-styles\/media))\//.test(path)
      && !/[\\\r\n]|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path) ? path : '';
  }
  function visual(item) {
    const ref = item.visuals?.[0] || {}, meta = item.metadata || {};
    const thumbnail = localMedia(ref.thumbnail_url) || localMedia(item.thumbnail_url) || localMedia(meta.media_url);
    const original = localMedia(ref.original_url) || localMedia(item.original_url) || localMedia(meta.original_url);
    if (!thumbnail) return '';
    const alt = item.title || meta.title || item.asset_id || '视觉参考';
    const image = `<img src="${escapeHtml(thumbnail)}" alt="${escapeHtml(alt)}" data-i18n-ignore loading="lazy" decoding="async">`;
    return original ? `<a class="discovery-visual" href="${escapeHtml(original)}" target="_blank" rel="noopener noreferrer">${image}</a>`
      : `<div class="discovery-visual">${image}</div>`;
  }
  function card(item) {
    const meta = item.metadata || {};
    const content = item.content || meta.caption || '';
    const source = item.source_name || meta.source_label || item.source_id || item.worker_id || item.generated_by || '本机资料库';
    const title = item.kind === 'tag' ? (window.displayCanonicalTag?.(item.title) || item.title)
      : (item.title || meta.title || item.asset_id || '未命名资料');
    const canonical = item.kind === 'tag' && window.getTagDisplayLanguage?.() === 'zh' ? '<span>标准英文输出：</span>' : '';
    const score = Number.isFinite(item.score) ? `<strong>相似度 ${Math.round(item.score * 100)}%</strong><br>` : '';
    const reason = item.match_reason ? `<span data-i18n-ignore>${escapeHtml(item.match_reason)}</span><br>` : '';
    const rating = item.visuals?.[0]?.safety || meta.safety || item.safety;
    return `<article class="discovery-card">${visual(item)}<div class="discovery-card-body">
      <h3 data-i18n-ignore>${escapeHtml(title)}</h3>
      ${content ? `<p>${canonical}<span data-i18n-ignore>${escapeHtml(content)}</span></p>` : ''}
      <span class="discovery-meta">${score}${reason}<span>来源：</span><span data-i18n-ignore>${escapeHtml(source)}</span> · <span>${escapeHtml(safetyLabels[rating] || '尚未分级')}</span></span>
    </div></article>`;
  }
  async function prepareTagLabels(payload) { const values=(payload.groups||[]).flatMap(group=>(group.results||[]).flatMap(item=>item.kind==='tag'?[item.title,...String(item.content||'').split(',')]:item.tags||[])); return window.ensureTagLabels?.(values, {allowModel:false, timeoutMs:4000}); }
  function render(payload) {
    state.payload = payload;
    const groups = payload.groups || [];
    // Keyword search also puts visual entries in a second group. Keep each entry only once.
    const key = item => item.source_id && item.external_id ? JSON.stringify([item.source_id, item.external_id]) : '';
    const seen = new Set((groups.find(group => group.key === 'prompt_library')?.results || []).map(key).filter(Boolean));
    const markup = groups.map(group => {
      const rows = (group.results || []).filter(item => group.key !== 'visual_references' || !seen.has(key(item)));
      if (!rows.length) return '';
      return `<section class="discovery-group">
        <div class="discovery-group-head"><h2>${escapeHtml(group.label)}</h2><span>${formatNumber(rows.length)}</span></div>
        <div class="discovery-grid">${rows.map(card).join('')}</div>
      </section>`;
    }).join('');
    $('#discoveryGroups').innerHTML = markup || '<div class="discovery-empty"><div><strong>当前没有结果</strong><span>调整条件后再试。</span></div></div>';
    const semantic = payload.semantic || {};
    $('#discoveryStatus').classList.toggle('active', semantic.status === 'active');
    $('#discoveryStatus').textContent = semantic.message || '检索完成。';
  }
  function renderSimilar(payload, message) {
    const groups = [...(payload.groups || [])];
    // Older indexes may return matches of a newer type, e.g. gallery_image, without a group.
    const grouped = new Set(groups.map(group => group.key));
    const extra = new Map();
    for (const match of payload.matches || []) {
      const type = match.asset_type;
      if (!type || grouped.has(type)) continue;
      if (!extra.has(type)) extra.set(type, {key:type, label:assetTypeLabels[type] || '其他图片', results:[]});
      extra.get(type).results.push(match);
    }
    render({semantic:{status:'active', message}, groups:[...groups, ...extra.values()]});
  }
  function resetResults(message) {
    state.payload = null;
    $('#discoveryGroups').innerHTML = '';
    $('#discoveryStatus').classList.remove('active');
    $('#discoveryStatus').textContent = message;
    return ++resultRun;
  }
  function reportError(error, run) {
    if (run !== resultRun) return;
    $('#discoveryStatus').textContent = error.message;
    if (state.mode !== 'text' && !state.visualStatus?.model?.available) $('#discoverySettings').open = true;
  }
  async function preview() {
    const run = resultRun;
    try {
      const payload = await api('/api/search?has_visual=true&safety=sfw&limit=12');
      if (run !== resultRun || state.mode !== 'text') return;
      const results = (payload.results || []).filter(item => item.safety === 'sfw' &&
        item.visuals?.[0]?.safety === 'sfw' && localMedia(item.visuals[0].thumbnail_url));
      if (results.length) render({semantic:{message:modeHints.text}, groups:[{key:'visual_references', label:'视觉参考', results}]});
    } catch { /* Optional previews must not block a search on an empty or unready library. */ }
  }
  async function loadIndexes() { state.visualStatus=await api('/api/visual-index/status'); state.indexes=state.visualStatus.indexes||[]; const model=state.visualStatus.model||{}, current=state.visualStatus.current_index, counts=state.visualStatus.type_counts||{}; const mode=state.visualStatus.mode||'bundled', custom=state.visualStatus.custom||null; $('#visualBuildButton').disabled=!model.available; $('#visualDownloadButton').hidden=model.available||mode==='custom'; $('#visualRestoreBundledButton').hidden=mode!=='custom'; $('#visualCustomToggle').textContent=mode==='custom'?'更换自定义视觉模型':'使用自定义视觉模型'; $('#discoveryModelActions').hidden=false; renderVisualDownloadJob(state.visualStatus.download_job||null); const modelLine=mode==='custom'&&custom?`当前模型：自定义 · ${escapeHtml(custom.model_id)}@${escapeHtml(custom.model_revision)} · ${custom.dimension} 维`:`当前模型：官方 · ${escapeHtml(model.model_id||'未知')}@${escapeHtml(String(model.model_revision||'').slice(0,10))} · ${model.dimension} 维`; const indexLine=current?`当前索引：${formatNumber(current.item_count)} 张，属于 ${escapeHtml(current.model_id||'')}`:state.indexes.length?`现有索引属于其他模型，需要重新建立索引`:`还没有建立图片索引`; const metaLines=[modelLine,indexLine].map(line=>`<div class="discovery-index-item">${line}</div>`).join(''); if(!model.available) { $('#discoveryIndexTitle').textContent='图片检索暂不可用'; $('#discoveryIndexMessage').textContent=mode==='custom'?'自定义视觉模型文件不存在，目前仍可使用文字检索。':'本机还没有安装所需的视觉模型，目前仍可使用文字检索。'; $('#discoveryIndexList').innerHTML=metaLines; $('#visualIndexNote').textContent=mode==='custom'?'自定义模型文件不存在：可以更换模型，或切回官方模型再拉取。':'点击“拉取视觉模型”即可安装，下载进度会在这里显示。'; return; } if(!current) { $('#discoveryIndexTitle').textContent='视觉模型已安装'; $('#discoveryIndexMessage').textContent='还没有建立图片索引。点击“建立 / 更新本地索引”即可开始。'; $('#discoveryIndexList').innerHTML=metaLines; $('#visualIndexNote').textContent='首次建立可以暂停；继续时会跳过已经完成的图片。'; return; } $('#discoveryIndexTitle').textContent=`已经索引 ${formatNumber(current.item_count)} 张图片`; $('#discoveryIndexMessage').textContent='索引在本机生成，图片不会上传。'; $('#discoveryIndexList').innerHTML=metaLines+Object.entries(counts).map(([key,value])=>`<div class="discovery-index-item">${escapeHtml(assetTypeLabels[key]||'其他图片')} · ${formatNumber(value)} 张</div>`).join(''); $('#visualIndexNote').textContent=`再次更新时，只处理新增或已经变化的图片。`; }
  async function search(event) {
    event.preventDefault();
    const query = $('#discoveryQuery').value.trim();
    if (!query) return;
    const run = resetResults('正在检索本机资料……');
    try {
      const payload = await api('/api/hybrid-search', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({query, safety:$('#discoverySafety').value, limit:24})
      });
      if (run !== resultRun) return;
      render(payload);
      prepareTagLabels(payload).then(changed => { if (changed && run === resultRun) render(payload); }).catch(() => {});
    } catch (error) { reportError(error, run); }
  }
  function switchMode(mode) {
    if (mode === state.mode) return;
    state.mode = mode;
    document.querySelectorAll('[data-discovery-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.discoveryMode === mode)));
    $('#discoverySearchForm').hidden = mode !== 'text';
    $('#visualSearchPanel').hidden = mode !== 'visual';
    $('#visualClusterPanel').hidden = mode !== 'clusters';
    resetResults(modeHints[mode]);
    $('#visualQueryButton').disabled = !state.visualFile;
    if (mode === 'visual') loadScopes();
    if (mode === 'text') $('#discoveryQuery').focus({preventScroll:true});
  }
  async function loadScopes() {
    const [projects, workspaces] = await Promise.all([
      api('/api/creative/projects').catch(() => []),
      api('/api/dataset-workspaces').catch(() => [])
    ]);
    const select = $('#visualScope'), previous = select.value;
    select.innerHTML = '<option value="">全部项目和数据集</option>'
      + projects.map(item => `<option value="${escapeHtml(item.project_id)}">创作 · ${escapeHtml(item.title)}</option>`).join('')
      + workspaces.map(item => `<option value="${escapeHtml(item.workspace_id)}">数据集 · ${escapeHtml(item.name)}</option>`).join('');
    if (previous && [...select.options].some(option => option.value === previous)) select.value = previous;
  }
  function selectVisualFile(file) {
    const preview = $('#visualQueryPreview');
    $('#visualQueryFile').value = '';
    if (file && (!/^image\/(?:png|jpeg|webp)$/i.test(file.type) || file.size > 25 * 1024 * 1024 || !file.size)) {
      $('#discoveryStatus').textContent = 'PNG / JPEG / WebP，最多 25 MiB';
      return;
    }
    if (previewURL) URL.revokeObjectURL(previewURL);
    previewURL = file ? URL.createObjectURL(file) : '';
    state.visualFile = file;
    $('#visualQueryButton').disabled = !file;
    $('#visualClearButton').hidden = !file;
    $('#visualDropCopy').hidden = Boolean(file);
    preview.hidden = !file;
    if (file) preview.src = previewURL;
    else preview.removeAttribute('src');
    resetResults(file ? `已选择 ${file.name}，点击“查找相似图片”。` : modeHints.visual);
  }
  async function queryVisual() {
    if (!state.visualFile) return;
    $('#visualQueryButton').disabled = true;
    const run = resetResults('正在分析参考图并查找相似图片……');
    const params = new URLSearchParams({asset_types:$('#visualAssetType').value, safety:$('#visualSafety').value, scope_id:$('#visualScope').value, limit:'48'});
    try {
      const payload = await api('/api/visual-search/query?' + params, {method:'POST', headers:{'Content-Type':state.visualFile.type}, body:state.visualFile});
      if (run === resultRun) renderSimilar(payload, `找到 ${payload.matches?.length || 0} 张真实相似图片；相似程度由本机视觉模型计算。`);
    } catch (error) { reportError(error, run); }
    finally { if (run === resultRun) $('#visualQueryButton').disabled = !state.visualFile; }
  }
  function renderVisualJob(job) { state.visualJob=job; const active=['queued','running'].includes(job.status),paused=['canceled','failed'].includes(job.status); $('#visualJob').hidden=!paused; $('#visualJobTitle').textContent=job.status==='completed'?'本地索引已完成':paused?'本地索引已暂停':'正在建立本机视觉索引'; $('#visualJobProgress').max=Math.max(job.progress_total||1,1); $('#visualJobProgress').value=job.progress_current||0; $('#visualJobProgress').hidden=true; $('#visualJobMessage').textContent=job.progress_message||job.error||'等待处理'; $('#visualJobPause').hidden=!active; $('#visualJobResume').hidden=!paused; }
  async function pollVisualJob(job) { window.SodaActivity?.poll(); renderVisualJob(job); while(['queued','running'].includes(job.status)){await new Promise(resolve=>setTimeout(resolve,600));job=await api(`/api/jobs/${encodeURIComponent(job.job_id)}`);renderVisualJob(job);} if(job.status==='completed'){const result=job.result||{}; $('#discoveryStatus').textContent=`本地索引完成：新增或更新 ${result.indexed||0} 张，跳过 ${result.skipped_unchanged||0} 张未变化图片，失败 ${result.failed||0} 张。`; await loadIndexes();} return job; }
  async function startVisualBuild() { $('#visualBuildButton').disabled=true; try { const result=await api('/api/visual-index/build',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"asset_types":[],"max_items":0}'}); window.SodaActivity?.poll(); await pollVisualJob(result.job); } finally { $('#visualBuildButton').disabled=!(state.visualStatus?.model?.available); } }
  async function pauseVisualJob() { if(!state.visualJob)return; const job=await api(`/api/jobs/${encodeURIComponent(state.visualJob.job_id)}/cancel`,{method:'POST'}); renderVisualJob(job); window.SodaActivity?.poll(); $('#discoveryStatus').textContent='已请求暂停。已经写入的向量会保留，点击“继续”时只补剩余图片。'; }
  async function resumeVisualJob() { if(!state.visualJob)return; const job=await api(`/api/jobs/${encodeURIComponent(state.visualJob.job_id)}/retry`,{method:'POST'}); window.SodaActivity?.poll(); await pollVisualJob(job); }
  function renderVisualDownloadJob(job) { state.downloadJob=job||null; if(!job){$('#visualDownloadJob').hidden=true;return;} const active=['queued','running'].includes(job.status), failed=job.status==='failed', canceled=job.status==='canceled'; $('#visualDownloadJob').hidden=!(failed||canceled); $('#visualDownloadJobTitle').textContent=job.status==='completed'?'视觉模型已安装':failed?'视觉模型下载失败':canceled?'视觉模型下载已取消':active?'正在拉取视觉模型':'视觉模型下载任务'; $('#visualDownloadJobProgress').max=Math.max(job.progress_total||1,1); $('#visualDownloadJobProgress').value=job.progress_current||0; $('#visualDownloadJobProgress').hidden=true; $('#visualDownloadJobMessage').textContent=job.status==='completed'?'模型校验通过，可以建立图片索引。':job.progress_message||job.error||'等待处理'; $('#visualDownloadPause').hidden=!active; $('#visualDownloadRetry').hidden=!(failed||canceled); }
  async function pollVisualDownloadJob(job) { window.SodaActivity?.poll(); renderVisualDownloadJob(job); while(['queued','running'].includes(job.status)){await new Promise(resolve=>setTimeout(resolve,800));job=await api(`/api/jobs/${encodeURIComponent(job.job_id)}`);renderVisualDownloadJob(job);} if(job.status==='completed'){await loadIndexes(); $('#discoveryStatus').textContent='视觉模型已安装并校验通过，可以建立图片索引。';} else if(job.status==='failed'){ $('#discoveryStatus').textContent=`模型下载失败：${job.error||'未知错误'}。可以点击重试，已下载的部分会续传。`; } return job; }
  async function startVisualDownload() { await window.openOptionalModels('clip-vit-base-patch32'); }
  async function cancelVisualDownload() { if(!state.downloadJob)return; const job=await api(`/api/jobs/${encodeURIComponent(state.downloadJob.job_id)}/cancel`,{method:'POST'}); renderVisualDownloadJob(job); $('#discoveryStatus').textContent='已取消下载。已经下载的部分会保留，重试时断点续传。'; }
  async function retryVisualDownload() { if(!state.downloadJob)return; const job=await api(`/api/jobs/${encodeURIComponent(state.downloadJob.job_id)}/retry`,{method:'POST'}); await pollVisualDownloadJob(job); }
  function formatSize(b){if(b>=1073741824)return`${(b/1073741824).toFixed(1)} GiB`;if(b>=1048576)return`${(b/1048576).toFixed(1)} MiB`;if(b>=1024)return`${(b/1024).toFixed(0)} KiB`;return`${b} B`;}
  async function toggleVisualCustomForm() { const form=$('#visualCustomForm'); form.hidden=!form.hidden; if(!form.hidden) await loadOnnxCandidates(); }
  async function loadOnnxCandidates() { try { const data=await api('/api/visual-index/model/candidates'); const select=$('#visualCustomSelect'); const candidates=data.candidates||[]; select.innerHTML=`<option value="">-- ${candidates.length?`${candidates.length} 个 .onnx 文件`:'没有找到 .onnx 文件'} --</option>`+candidates.map(c=>`<option value="${escapeHtml(c.path)}">${escapeHtml(c.filename)} · ${formatSize(c.size_bytes)} · ${escapeHtml(c.directory)}</option>`).join(''); } catch(error) { $('#visualCustomSelect').innerHTML=`<option value="">扫描失败：${escapeHtml(error.message)}</option>`; } }
  function getCustomPath() { return $('#visualCustomSelect').value || $('#visualCustomPath').value.trim(); }
  async function detectVisualCustom() { const path=getCustomPath(); if(!path){$('#discoveryStatus').textContent='请从下拉列表选择模型，或在路径输入框填写绝对路径。';return;} $('#visualCustomDetect').disabled=true; $('#visualCustomResult').hidden=true; $('#discoveryStatus').textContent='正在用 onnxruntime 实跑验证模型，请稍候……'; try { state.detectedModel=await api('/api/visual-index/model/detect',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path})}); const d=state.detectedModel; const fallbackNote=d.input_size_fallback?'（兜底值，模型未声明固定输入尺寸）':'（从模型输入推断）'; $('#visualCustomResultText').textContent=`检测结果：输出维度 ${d.dimension} · 输入边长 ${d.input_size}${fallbackNote} · SHA-256 ${d.sha256.slice(0,12)}… · 文件大小 ${formatSize(d.size_bytes)}`; $('#visualCustomResult').hidden=false; $('#discoveryStatus').textContent='检测完成，请确认结果后点击『确认启用』。换模型后需要重新建立索引。'; } catch(error) { $('#discoveryStatus').textContent=error.message; state.detectedModel=null; } finally { $('#visualCustomDetect').disabled=false; } }
  async function enableVisualCustom() { const d=state.detectedModel; if(!d){$('#discoveryStatus').textContent='请先点击『检测模型』。';return;} const label=$('#visualCustomLabel').value.trim(); $('#visualCustomEnable').disabled=true; try { await api('/api/visual-index/model/enable-detected',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({path:d.path,model_id:label||d.model_id,model_revision:d.model_revision,dimension:d.dimension,input_size:d.input_size,sha256:d.sha256})}); $('#visualCustomForm').hidden=true; $('#visualCustomResult').hidden=true; state.detectedModel=null; await loadIndexes(); $('#discoveryStatus').textContent='自定义视觉模型已启用。模型已变化，需要重新建立索引。'; } catch(error) { $('#discoveryStatus').textContent=error.message; } finally { $('#visualCustomEnable').disabled=false; } }
  async function restoreBundledVisualModel() { try { const payload=await api('/api/visual-index/model/custom',{method:'DELETE'}); $('#visualCustomForm').hidden=true; $('#visualCustomResult').hidden=true; state.detectedModel=null; await loadIndexes(); $('#discoveryStatus').textContent='已切回官方视觉模型。模型已变化，需要重新建立索引。'; } catch(error) { $('#discoveryStatus').textContent=error.message; } }
  async function loadClusters() {
    const current = state.visualStatus?.current_index;
    if (!current) {
      if (state.visualStatus?.model?.available) switchMode('visual');
      else $('#discoverySettings').open = true;
      $('#discoveryStatus').textContent = '还没有图片索引，请先建立索引';
      return;
    }
    const run = resetResults('正在整理相似画面……');
    try {
      const payload = await api(`/api/visual-index/${encodeURIComponent(current.index_id)}/clusters?limit=240&threshold=0.84`);
      if (run !== resultRun) return;
      const groups = (payload.clusters || []).slice(0,24).map((cluster,index) => ({
        key:cluster.cluster_id, label:`相似画面组 ${String(index + 1).padStart(2,'0')}`, results:cluster.items || []
      }));
      render({semantic:{status:'active', message:`已从最多 240 张近期素材中整理出 ${payload.clusters?.length || 0} 个相似画面组。`}, groups});
    } catch (error) { reportError(error, run); }
  }
  async function openSimilar(sourceSha, label = '当前图片') {
    await window.setPromptHubView?.('discover');
    if ($('#discoveryPage').hidden) return;
    switchMode('visual');
    selectVisualFile(null);
    const run = resetResults(`正在查找与 ${label} 相似的本机图片……`);
    try {
      const payload = await api('/api/visual-search/by-source', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source_sha256:sourceSha, asset_types:[], safety:'', scope_id:'', limit:40})
      });
      if (run === resultRun) renderSimilar(payload, `已找到 ${payload.matches?.length || 0} 张真实相似图片。`);
    } catch (error) { reportError(error, run); }
  }
  function ensure() {
    if (state.mode === 'text' && !state.payload && !$('#discoveryQuery').value) preview();
    if (state.mode === 'visual') loadScopes();
    return loadIndexes().catch(() => {
      state.visualStatus = null;
      $('#visualBuildButton').disabled = true;
      $('#discoveryIndexTitle').textContent = '暂时无法读取图片索引';
      $('#discoveryIndexMessage').textContent = '图片检索需要本机视觉模型和已经建立的图片索引。';
      $('#discoveryIndexList').innerHTML = '';
      $('#visualIndexNote').textContent = '暂时无法读取图片索引';
    });
  }
  $('#discoverySearchForm').addEventListener('submit', search);
  document.querySelectorAll('[data-discovery-mode]').forEach(button => button.addEventListener('click', () => switchMode(button.dataset.discoveryMode)));
  $('#visualQueryFile').addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (file) selectVisualFile(file);
  });
  const drop = $('#visualDropZone');
  drop.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      $('#visualQueryFile').click();
    }
  });
  drop.addEventListener('dragover', event => {
    event.preventDefault();
    drop.classList.add('is-dragging');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-dragging'));
  drop.addEventListener('drop', event => {
    event.preventDefault();
    drop.classList.remove('is-dragging');
    if (event.dataTransfer?.files?.length) selectVisualFile(event.dataTransfer.files[0]);
  });
  $('#visualClearButton').addEventListener('click', () => selectVisualFile(null));
  $('#visualQueryButton').addEventListener('click', queryVisual);
  $('#visualBuildButton').addEventListener('click',()=>startVisualBuild().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualJobPause').addEventListener('click',()=>pauseVisualJob().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualJobResume').addEventListener('click',()=>resumeVisualJob().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualDownloadButton').addEventListener('click',()=>startVisualDownload().catch(error=>$('#discoveryStatus').textContent=error.message));
  window.addEventListener('optional-models-changed',()=>{ if(!$('#discoveryPage').hidden) loadIndexes().catch(error=>$('#discoveryStatus').textContent=error.message); });
  $('#visualDownloadPause').addEventListener('click',()=>cancelVisualDownload().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualDownloadRetry').addEventListener('click',()=>retryVisualDownload().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualCustomToggle').addEventListener('click',()=>toggleVisualCustomForm().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualCustomDetect').addEventListener('click',()=>detectVisualCustom().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualCustomEnable').addEventListener('click',()=>enableVisualCustom().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualRestoreBundledButton').addEventListener('click',()=>restoreBundledVisualModel().catch(error=>$('#discoveryStatus').textContent=error.message));
  $('#visualClusterButton').addEventListener('click',()=>loadClusters().catch(error=>$('#discoveryStatus').textContent=error.message));
  window.addEventListener('tag-language-change',()=>{ if(state.payload) render(state.payload); });
  window.ensureHybridSearch=ensure;
  window.openSimilarImage=openSimilar;
})();
