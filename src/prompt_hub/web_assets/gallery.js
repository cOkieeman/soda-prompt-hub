(() => {
  const q=selector=>document.querySelector(selector);
  const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const savedFolder=(()=>{try{return JSON.parse(localStorage.getItem('soda-gallery-folder-v1')||'{}')||{};}catch{return {};}})();
  const state={
    kind:'all', offset:0, renderedKind:'all', renderedOffset:0, renderedQuery:'', loading:false, managing:false, filtered:false,
    rootId:String(savedFolder.rootId||''), folder:String(savedFolder.folder||''), availability:'online', offlineCount:0,
    limit:20,total:0,items:[],roots:[],jobs:[],projects:[],models:[],albums:[],facets:{models:[],loras:[]},
    active:null,analysis:null,evidence:null,run:0,detailRun:0,jobTimer:null,opener:null,deleteTarget:null,deleteBusy:false,
  };
  function saveFolderPref() {
    try { localStorage.setItem('soda-gallery-folder-v1', JSON.stringify({rootId:state.rootId, folder:state.folder})); } catch {}
  }
  const kindLabel=kind=>kind==='work'?'我的作品':'收集参考';
  const assetOffline=asset=>asset?.availability==='offline'||asset?.offline===true;
  const activeJob=job=>['queued','running'].includes(job.status);

  async function api(url,options={}) {
    const response=await fetch(url,options),data=await response.json().catch(()=>({}));
    if(response.status===409 && options.method==='DELETE' && typeof data.detail==='string') throw new Error(data.detail);
    if(!response.ok) throw new Error(window.promptHubErrorMessage?.(data,response.status)||(typeof data.detail==='string'?data.detail:`操作失败（${response.status}）`));
    return data;
  }
  function send(url,body,method='POST') { return api(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}); }
  function message(text,detail=false) { q(detail?'#galleryDetailStatus':'#galleryStatus').textContent=text; }
  function error(error,detail=false) { message(error.message,detail); }
  function safeLink(value) { const text=String(value||'').trim(); if(!text) return ''; try { const url=new URL(text); return ['https:','http:'].includes(url.protocol)?url.href:''; } catch { return ''; } }
  function commaList(value) { return [...new Set(String(value||'').split(/[,，\n]/).map(item=>item.trim()).filter(Boolean))]; }
  function records(value) { return Array.isArray(value)?value:typeof value==='object'&&value!==null?[value]:value?[value]:[]; }
  function promptRecordText(evidence,kind) {
    const text=evidence?.prompts?.[kind]?.text;
    return typeof text==='string'?text:null;
  }
  function resourceName(item) { return typeof item==='string'?item:String(item?.name||item?.model_name||item?.ckpt_name||item?.lora_name||item?.filename||''); }
  function groupLoraRecords(items) {
    const groups=new Map();
    for(const item of items) { const name=resourceName(item); if(!groups.has(name)) groups.set(name,{name,records:[]}); groups.get(name).records.push(item); }
    return [...groups.values()];
  }
  function generationEvidence(asset) {
    const metadata=asset.metadata||{},record=metadata.generation_evidence;
    const structured=Boolean(record&&typeof record==='object'&&!Array.isArray(record)),data=structured?record:{};
    const final=data.extractor_version>=3&&data.final_generation&&typeof data.final_generation==='object'&&!Array.isArray(data.final_generation)?data.final_generation:{};
    const confirmed=['resolved','partial'].includes(final.status);
    const loraSource=data.extractor_version>=4&&final.lora_source?.kind==='saved_image_metadata'?final.lora_source:{};
    const loraSourceStatus=loraSource.status||'missing';
    const models=confirmed?records(final.models).filter(resourceName):[],loras=['recorded','partial'].includes(loraSourceStatus)?records(final.loras).filter(resourceName):[];
    const prompts=Object.fromEntries(['positive','negative'].map(kind=>{
      const generation = asset.hub_generation;
      if (generation) {
        const request = generation.request || {};
        const submitted = kind === 'positive'
          ? (generation.backend === 'novelai' ? request.input : request.prompt)
          : request.parameters?.uc;
        if (typeof submitted === 'string') return [kind,{text:submitted,submitted:true}];
        const assembled = generation.prompt?.[kind];
        if (typeof assembled === 'string') return [kind,{text:assembled,assembled:true}];
      }
      const exact=final[kind],saved=final.saved_export_prompts?.[kind];
      if(exact?.status==='exact'&&typeof exact.text==='string') return [kind,{text:exact.text,savedExport:false}];
      if(saved?.status==='saved_export'&&typeof saved.text==='string') return [kind,{text:saved.text,savedExport:true}];
      return [kind,{text:null,savedExport:false}];
    }));
    const sampling=confirmed&&final.sampler&&typeof final.sampler==='object'&&!Array.isArray(final.sampler)?[final.sampler]:[];
    return {structured,status:final.status||'unavailable',scope:data.scope||'',models,loras,prompts,sampling,loraSourceStatus,
      unconfirmed:!['recorded','recorded_empty','partial'].includes(loraSourceStatus)};
  }
  function compactEvidence(asset) {
    const evidence=generationEvidence(asset),model=evidence.models.find(item=>['checkpoint','diffusion','unet','diffusion_model'].includes(item.kind||item.asset_type||item.type||item.role)),loras=groupLoraRecords(evidence.loras),lora=loras[0];
    if(!model&&!lora) return '';
    const basename=value=>resourceName(value).replaceAll('\\','/').split('/').pop();
    return `<div class="gallery-card-evidence">${model?`<span title="${esc(resourceName(model))}" data-i18n-ignore>${esc(basename(model))}</span>`:''}${lora?`<span title="${esc(resourceName(lora))}" data-i18n-ignore>LoRA · ${esc(basename(lora))}${loras.length>1?` +${loras.length-1}`:''}</span>`:''}</div>`;
  }
  function renderGeneration(asset) {
    const evidence=generationEvidence(asset); state.evidence=evidence;
    q('#galleryEvidenceScope').textContent='Prompt 只显示主生成阶段；LoRA 来自图片保存的记录。';
    const modelTypeLabels={checkpoint:'底模',diffusion:'扩散底模',diffusion_model:'扩散底模',unet:'扩散底模',text_encoder:'文本编码器',clip:'文本编码器',vae:'VAE',upscaler:'放大模型',upscale_model:'放大模型'};
    const modelHtml=evidence.models.length?`<ul class="gallery-resource-list">${evidence.models.map(item=>`<li><span>${esc(modelTypeLabels[item.kind||item.asset_type||item.type||item.role]||'模型记录')}</span><strong data-i18n-ignore>${esc(resourceName(item))}</strong></li>`).join('')}</ul>`:'<p class="gallery-note">未记录</p>';
    const valueMarkup=value=>value===null||value===undefined||value===''?'<span>未记录</span>':`<b data-i18n-ignore>${esc(value)}</b>`;
    const loraWeights=item=>{
      const model=item.strength_model??item.model_strength??item.strength??item.weight,clip=item.strength_clip??item.clip_strength;
      if([model,clip].every(value=>value===null||value===undefined||value==='')) return '';
      if(clip===null||clip===undefined||clip===''||clip===model) return `<span class="gallery-lora-weight">${valueMarkup(model)}</span>`;
      return `<span class="gallery-lora-weight">Model ${valueMarkup(model)} · CLIP ${valueMarkup(clip)}</span>`;
    };
    const loraHtml=evidence.loras.length?`<ul class="gallery-resource-list gallery-lora-table">${groupLoraRecords(evidence.loras).map(group=>`<li><strong data-i18n-ignore>${esc(group.name)}</strong>${group.records.length===1?loraWeights(group.records[0]):''}</li>`).join('')}</ul>`:`<p class="gallery-note">${evidence.loraSourceStatus==='recorded_empty'?'图片保存的记录为空，未记录使用 LoRA。':'无法确认已使用的 LoRA'}</p>`;
    const loraNotice=evidence.loraSourceStatus==='partial'?'<p class="gallery-note">保存记录不完整，仅展示已识别的 LoRA。</p>':'';
    const promptHtml=Object.entries({positive:'最终正向 Prompt',negative:'最终负向 Prompt'}).map(([kind,label])=>{
      const prompt=evidence.prompts[kind],text=prompt.text;
      const content=text===null?'<p class="gallery-note">无法确认最终 Prompt</p>':text===''?'<p class="gallery-note">已记录为空</p>':`<pre>${esc(text)}</pre>`;
      const title = prompt.submitted ? (kind === 'positive' ? '提交的正向 Prompt' : '提交的负向 Prompt')
        : prompt.assembled ? (kind === 'positive' ? '组合的正向 Prompt' : '组合的负向 Prompt') : label;
      return `<section class="gallery-prompt-record${text===null?' is-empty':''}"><div><h4>${title}</h4><button type="button" data-gallery-copy-prompt="${kind}" ${text===null?'disabled':''}>复制</button></div>${prompt.savedExport?'<p class="gallery-note">图片保存的 Prompt（无法核对编码输入）</p>':''}${content}</section>`;
    }).join('');
    const sampleFields=[['steps','STEPS'],['sampler','SAMPLER'],['cfg','CFG SCALE'],['seed','SEED'],['scheduler','SCHEDULER'],['denoise','DENOISE']];
    const samplingHtml=evidence.sampling.length?evidence.sampling.map((sample,index)=>{
      const sizeVal=sample.width&&sample.height?`${sample.width}×${sample.height}`:null;
      const tiles=sampleFields.map(([key,label])=>[label,sample[key]??(key==='sampler'?sample.sampler_name:undefined)]).filter(([,v])=>v!==null&&v!==undefined&&v!=='');
      if(sizeVal) tiles.push(['SIZE',sizeVal]);
      return `<article class="gallery-sampling-record">${evidence.sampling.length>1?`<h4>采样记录 ${index+1}</h4>`:''}<dl class="gallery-param-tiles">${tiles.map(([label,val])=>`<div><dt>${label}</dt><dd>${valueMarkup(val)}</dd></div>`).join('')}</dl></article>`;
    }).join(''):'<p class="gallery-note">未记录采样参数</p>';
    q('#galleryGenerationContent').innerHTML=`${evidence.models.length?`<section class="gallery-gen-block"><h4>模型</h4>${modelHtml}</section>`:''}<section class="gallery-gen-block"><h4>已使用 LoRA</h4><p class="gallery-note gallery-lora-caption">图片保存的 LoRA 记录</p>${loraNotice}${loraHtml}</section>${evidence.sampling.length?`<section class="gallery-gen-block"><h4>参数</h4>${samplingHtml}</section>`:''}${promptHtml}`;
    q('#galleryEvidenceWarnings').innerHTML='';
    q('#galleryEvidenceWarnings').hidden=true;
    const snapshot=asset.project_snapshot||asset.metadata?.project_snapshot;
    q('#galleryProjectSnapshot').hidden=!snapshot||!Object.keys(snapshot).length; q('#galleryProjectSnapshotData').textContent=snapshot?JSON.stringify(snapshot,null,2):'';
  }

  function renderGrid() {
    const grid = q('#galleryGrid');
    const work = state.renderedKind === 'work';
    const wall = work && !state.managing;
    const host = q('#galleryLocalHost');
    if (host) host.dataset.workView = work ? (wall ? 'wall' : 'manage') : '';
    q('#galleryManage').hidden = !work;
    q('#galleryManage').textContent = wall ? '整理作品' : '返回作品墙';
    q('#galleryManage').setAttribute('aria-pressed', String(work && state.managing));
    q('#galleryClearFilters').hidden = !state.filtered;
    const count = q('#galleryWorkCount [data-work-count]');
    if (count) count.textContent = String(state.total);
    const heading = q('.gallery-work-title');
    if (heading) {
      const album = new URLSearchParams(state.renderedQuery).get('album') || '';
      heading.toggleAttribute?.('data-i18n-ignore', Boolean(album));
      heading.textContent = album || window.t?.('我的作品') || '我的作品';
    }
    if (state.items.length) {
      grid.innerHTML = state.items.map((asset, index) => galleryCard(asset, wall, index)).join('');
    } else if (work) {
      grid.innerHTML = state.filtered
        ? '<div class="gallery-empty"><h2>没有符合筛选条件的作品</h2></div>'
        : '<div class="gallery-empty"><h2>尚无作品</h2><p>在「整理作品」中添加图片或映射作品目录。</p></div>';
    } else if (state.filtered) {
      grid.innerHTML = '<div class="gallery-empty"><h2>没有符合筛选条件的图片</h2></div>';
    } else {
      grid.innerHTML = '<div class="gallery-empty"><h2>画廊暂无图片</h2><p>展开「添加图片与目录」映射本地图库或直接导入图片。</p><button type="button" data-gallery-add>添加图片与目录</button></div>';
    }
    layoutWall();
    const from=state.total?state.renderedOffset+1:0,to=Math.min(state.renderedOffset+state.items.length,state.total);
    q('#galleryPageCount').textContent=`${from}–${to} / ${state.total} 张`;
    setGridBusy(state.loading);
    document.querySelectorAll('[data-gallery-kind]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.galleryKind===state.renderedKind)));
    window.dispatchEvent(new CustomEvent('soda-gallery-rendered',{detail:{items:state.items,kind:state.renderedKind}}));
  }
  function artworkTitle(asset) {
    const stem = (asset.filename || '').replace(/\.(?:png|jpe?g|webp)$/i, '');
    if (asset.title && asset.title !== stem) return asset.title;
    // Only format automatically derived file titles. The editable title and filename stay intact.
    const series = stem.match(/^(.+?)__(\d{1,3})_(.+)$/);
    if (series) return series[1] + ' · ' + series[2] + ' ' + series[3].replaceAll('_', ' ');
    const capture = stem.match(/^(.+?)__(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})(?:_|$)/);
    if (capture) return `${capture[1]} · ${capture[2]} ${capture[3]}:${capture[4]}:${capture[5]}`;
    const parts = stem.split('_');
    if (/^\d{1,3}$/.test(parts[0]) && parts.length >= 3 && asset.albums?.includes(parts[1])) {
      // Keep descriptive segments, stripping export specifications only from the end.
      const exportSpec = /^(?:\d{3,5}[x×]\d{3,5}|\d+k(?:静态桌面壁纸)?|seedvr2|无字纯净版)$/i;
      while (parts.length > 3 && exportSpec.test(parts.at(-1))) parts.pop();
      return parts.slice(1).join(' · ');
    }
    return asset.title || stem;
  }
  function galleryCard(asset, wall, index) {
    const id = esc(asset.asset_id);
    const title = esc(asset.title || asset.filename || window.t?.('未命名图片') || '未命名图片');
    const offline = assetOffline(asset);
    const display = wall ? esc(artworkTitle(asset)) || title : title;
    const caption = `<strong id="gallery-caption-${id}" data-i18n-ignore title="${title}">${display}</strong>`;
    const frame = ` style="--art-ratio:${window.SodaGalleryWallLayout.aspectRatio(asset)}"`;
    const preview = asset.thumbnail_url
      ? `<img src="${esc(asset.thumbnail_url)}" alt="${display}" loading="${index === 0 ? 'eager' : 'lazy'}" decoding="async">`
      : '<span class="gallery-no-image">暂无缩略图</span>';
    return `<article class="gallery-card${offline ? ' is-offline' : ''}"${frame}>
      <button type="button" class="gallery-image-button" data-gallery-open="${id}" aria-labelledby="gallery-caption-${id}"
        ${offline ? `aria-describedby="gallery-scan-${id}"` : ''}>
        ${preview}${offline ? `<span class="gallery-offline-badge" id="gallery-scan-${id}">上次扫描未找到原图</span>` : ''}
      </button>
      <div class="gallery-card-body">
        ${wall ? caption : managementFields(asset, id, caption)}
      </div></article>`;
  }
  function managementFields(asset, id, caption) {
    const favoriteLabel = asset.favorite ? '取消收藏' : '收藏';
    return `<details class="gallery-card-details">
      <summary title="图片信息与操作">
        ${caption}<span class="sr-only">图片信息与操作</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>
      </summary>
      <div class="gallery-card-meta"><span>${kindLabel(asset.kind)} · ${Number(asset.width) || '?'} × ${Number(asset.height) || '?'}</span>
      ${compactEvidence(asset)}${asset.albums?.length ? `<small>${asset.albums.map(esc).join(' · ')}</small>` : ''}
      <div class="gallery-card-actions">
        <button type="button" data-gallery-favorite="${id}" aria-pressed="${Boolean(asset.favorite)}" title="${favoriteLabel}" aria-label="${favoriteLabel}"><span aria-hidden="true">${asset.favorite ? '♥' : '♡'}</span></button>
        <button type="button" data-gallery-open="${id}">查看</button>
        <button type="button" class="gallery-card-delete" data-gallery-delete="${id}" aria-label="删除图片" title="删除图片">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7"/></svg>
        </button></div></div></details>`;
  }
  function layoutWall() {
    const grid = q('#galleryGrid');
    if (!grid.clientWidth) return;
    const style = getComputedStyle(grid);
    // clientWidth rounds up fractional track widths. Keep the fraction until
    // layout rounds down or the final image can wrap onto a separate line.
    const widths = window.SodaGalleryWallLayout(state.items, parseFloat(style.width) || grid.clientWidth,
      parseFloat(style.columnGap), Number(style.getPropertyValue('--wall-height')),
      state.renderedKind === 'work' && !state.managing ? 0 : 144);
    widths.forEach((width, index) => { grid.children[index].style.width = width + 'px'; });
  }
  function setGridBusy(busy) {
    state.loading = busy;
    q('#galleryGrid').setAttribute('aria-busy', String(busy));
    q('#galleryGrid').dataset.singlePage = String(state.total <= state.limit);
    q('#galleryPrevious').disabled = busy || state.renderedOffset === 0;
    q('#galleryNext').disabled = busy || state.renderedOffset + state.limit >= state.total;
  }
  function applyPage(result, params) {
    const kind = params.get('kind');
    if (state.renderedKind !== kind) state.managing = false;
    state.kind = state.renderedKind = kind;
    state.offset = state.renderedOffset = Number(params.get('offset'));
    state.items = result.items || [];
    state.total = Number(result.total) || 0;
    if (result.offline_count !== undefined) state.offlineCount = Number(result.offline_count) || 0;
    state.renderedQuery = params.toString();
    state.filtered = params.get('favorite') === 'true' ||
      ['q', 'album', 'model', 'lora', 'backend', 'root_id', 'folder'].some(key => Boolean(params.get(key))) ||
      params.get('availability') === 'offline';
    renderGrid();
    renderFolderTree();
    message('');
  }
  async function loadAssets({focusFirst = false} = {}) {
    const run=++state.run;
    const pagingTrigger = focusFirst ? document.activeElement : null;
    const pagingStatus = q('#galleryPagingStatus');
    pagingStatus.textContent = focusFirst ? '正在翻页…' : '';
    const params=new URLSearchParams({kind:state.kind,q:q('#galleryQuery').value.trim(),album:q('#galleryAlbum').value,model:q('#galleryModelFilter').value,lora:q('#galleryLoraFilter').value,favorite:String(q('#galleryFavoriteOnly').checked),offset:String(state.offset),limit:String(state.limit)});
    params.set('backend',q('#galleryBackend')?.value || '');
    params.set('availability', state.availability || 'online');
    if (state.rootId && state.availability !== 'offline') {
      params.set('root_id', state.rootId);
      if (state.folder) params.set('folder', state.folder);
    }
    params.set('view', 'card');
    setGridBusy(true);
    try {
      const result = await api(`/api/gallery/assets?${params}`);
      if (run !== state.run) return;
      if (state.offset >= result.total && state.offset > 0) {
        state.offset = Math.floor(Math.max(0, result.total - 1) / state.limit) * state.limit;
        return loadAssets({focusFirst});
      }
      applyPage(result, params);
      pagingStatus.textContent = '';
      if (focusFirst) {
        const first = q('#galleryGrid .gallery-image-button');
        if (first) {
          first.focus({preventScroll:true});
          first.scrollIntoView({block:'start', behavior:'instant'});
        }
      }
    } catch (err) {
      if (run !== state.run) return;
      state.kind = state.renderedKind;
      state.offset = state.renderedOffset;
      setGridBusy(false);
      if (focusFirst) pagingStatus.textContent = '翻页失败，请再试一次。';
      if (pagingTrigger && document.activeElement === document.body && !pagingTrigger.disabled) {
        pagingTrigger.focus({preventScroll:true});
      }
      throw err;
    } finally {
      if (run === state.run) setGridBusy(false);
    }
  }
  function viewerCollection() {
    const query = state.renderedQuery;
    const pageParams = offset => {
      const params = new URLSearchParams(query);
      params.set('offset', String(offset));
      return params;
    };
    return {
      offset:state.renderedOffset, limit:state.limit, total:state.total,
      loadPage:(offset, signal) => api(`/api/gallery/assets?${pageParams(offset)}`, {signal}),
      restorePage(page, id) {
        if (state.managing || state.renderedQuery !== query) return;
        if (state.renderedOffset === page.offset && state.total === page.total &&
            state.items.some(item => item.asset_id === id)) return;
        // Return directly to the page already seen in the viewer, even if the network is offline.
        state.run++;
        setGridBusy(false);
        applyPage(page, pageParams(page.offset));
      },
    };
  }
  async function loadAlbums() {
    const albums=await api('/api/gallery/albums');
    state.albums=Array.isArray(albums)?albums:[];
    const select=q('#galleryAlbum'), current=select.dataset.restoreValue || select.value;
    select.innerHTML='<option value="">全部图集</option>'+state.albums.map(album=>`<option data-i18n-ignore value="${esc(album)}">${esc(album)}</option>`).join('');
    if(state.albums.includes(current)) select.value=current;
    delete select.dataset.restoreValue;
    renderAlbumQuickPicks();
  }
  async function loadFacets() {
    state.facets=await api('/api/gallery/facets');
    for(const [key,selector,label] of [['models','#galleryModelFilter','全部底模'],['loras','#galleryLoraFilter','全部 LoRA']]) {
      const select=q(selector),current=select.dataset.restoreValue || select.value,items=state.facets[key]||[];
      select.innerHTML=`<option value="">${label}</option>`+items.map(item=>{ const name=typeof item==='string'?item:item.name||item.value||''; return `<option value="${esc(name)}" data-i18n-ignore>${esc(name)}${item.count?` (${Number(item.count)})`:''}</option>`; }).join('');
      if([...select.options].some(option=>option.value===current)) select.value=current;
      delete select.dataset.restoreValue;
    }
  }
  function ensureFolderTreeHost() {
    let host = q('#galleryFolderTree');
    if (!host) {
      host = document.createElement('section');
      host.id = 'galleryFolderTree';
      host.className = 'gallery-folder-tree';
      const tabs = q('#galleryPage .gallery-kind-tabs');
      if (tabs) tabs.after(host);
    }
    return host;
  }
  function renderFolderTree() {
    const host = ensureFolderTreeHost();
    if (!host) return;
    const allActive = state.availability !== 'offline' && !state.rootId;
    const rootItems = state.roots.map(root => {
      const busy = state.jobs.some(job => job.payload?.root_id === root.root_id && activeJob(job));
      const rootSelected = state.availability !== 'offline' && state.rootId === root.root_id && !state.folder;
      const subfolders = (root.subfolders || []).map(sub => {
        const subSelected = state.availability !== 'offline' && state.rootId === root.root_id && state.folder === sub.folder;
        return `<button type="button" class="gallery-folder-item is-sub" data-gallery-folder-root="${esc(root.root_id)}" data-gallery-folder-sub="${esc(sub.folder)}" aria-pressed="${subSelected}"><span data-i18n-ignore>${esc(sub.name)}</span><small data-i18n-ignore>${Number(sub.count)||0}</small></button>`;
      }).join('');
      return `<div class="gallery-folder-group">
        <div class="gallery-folder-row">
          <button type="button" class="gallery-folder-item" data-gallery-folder-root="${esc(root.root_id)}" data-gallery-folder-sub="" aria-pressed="${rootSelected}" title="${esc(root.path)}"><span data-i18n-ignore>${esc(root.label || root.path)}</span><small data-i18n-ignore>${Number(root.online_count)||0}</small></button>
          <button type="button" class="gallery-folder-rescan" data-gallery-scan="${esc(root.root_id)}" title="同步扫描此目录并清理已删除原图" ${busy?'disabled':''}>${busy?'…':'↻'}</button>
        </div>
        ${subfolders ? `<div class="gallery-folder-children">${subfolders}</div>` : ''}
      </div>`;
    }).join('');
    const offlineRow = state.offlineCount > 0
      ? `<div class="gallery-offline-row">
          <button type="button" class="gallery-folder-item is-offline-tab" data-gallery-offline-only aria-pressed="${state.availability === 'offline'}"><span>已失联原图</span><small data-i18n-ignore>${state.offlineCount}</small></button>
          <button type="button" class="gallery-prune-btn" data-gallery-prune-offline title="清理已删除原图的离线记录">清理</button>
        </div>`
      : '';
    host.innerHTML = `<div class="gallery-folder-head"><span>映射目录</span><button type="button" id="gallerySyncAllBtn" class="gallery-sync-inline" title="重扫全部目录并清理硬盘已删的幽灵图">同步</button></div>
      <button type="button" class="gallery-folder-item" data-gallery-folder-root="" data-gallery-folder-sub="" aria-pressed="${allActive}"><span>全部目录</span></button>
      ${rootItems}${offlineRow}`;
  }
  function renderRoots() {
    q('#galleryRoots').innerHTML=state.roots.length?`<h3>已登记的目录</h3>${state.roots.map(root=>{ const busy=state.jobs.some(job=>job.payload?.root_id===root.root_id&&activeJob(job)); return `<article class="gallery-root"><div><strong>${esc(root.label||root.path)}</strong><small>${esc(root.path)} · ${kindLabel(root.kind)}${root.recursive?' · 含子目录':''}</small></div><button type="button" data-gallery-scan="${esc(root.root_id)}" ${busy?'disabled':''}>${busy?'扫描中…':'重新扫描'}</button></article>`; }).join('')}`:'';
    renderFolderTree();
  }
  function renderJobs() {
    const labels={queued:'等待扫描',running:'正在扫描',completed:'已完成',failed:'扫描失败',canceled:'已暂停',cancelled:'已暂停'};
    q('#galleryJobs').innerHTML=state.jobs.slice(0,6).map(job=>{ const progress=job.progress||{},current=Number(progress.current??job.progress_current)||0,total=Number(progress.total??job.progress_total)||0,result=job.result||{}; return `<article class="gallery-job"><div><strong>${esc(labels[job.status]||job.status)}</strong><p>${esc(job.message||progress.message||job.progress_message||'')}${total?` · ${current} / ${total}`:''}</p>${job.status==='completed'?`<p>新增或更新 ${Number(result.indexed??result.imported??result.scanned)||0} 张${result.pruned_offline?`，已清理 ${Number(result.pruned_offline)} 张已删除原图`:''}${result.skipped_unchanged?`，复用 ${Number(result.skipped_unchanged)} 张`:''}</p>`:''}${job.error?`<p>${esc(job.error)}</p>`:''}</div>${activeJob(job)?`<button type="button" data-gallery-job="cancel" data-job-id="${esc(job.job_id)}">暂停</button>`:['failed','canceled','cancelled'].includes(job.status)?`<button type="button" data-gallery-job="retry" data-job-id="${esc(job.job_id)}">继续</button>`:''}</article>`; }).join('');
    renderRoots();
  }
  async function loadRoots() {
    state.roots=await api('/api/gallery/roots');
    if (state.rootId) {
      const root = state.roots.find(r => r.root_id === state.rootId);
      if (!root || (state.folder && !root.subfolders?.some(sub => sub.folder === state.folder))) {
        if (!root) state.rootId = '';
        state.folder = ''; state.offset = 0; saveFolderPref();
      }
    }
    renderRoots();
  }
  function scheduleJobs(delay=1200) {
    clearTimeout(state.jobTimer);
    if(q('#galleryPage').hidden) return;
    state.jobTimer=setTimeout(()=>refreshJobs().catch(err=>{ message(`扫描状态暂时不可用：${err.message}`); scheduleJobs(3000); }),delay);
  }
  async function refreshJobs() {
    const previous=state.jobs;
    state.jobs=(await api('/api/jobs?limit=100')).filter(job=>job.job_type==='gallery_scan'); renderJobs();
    if(state.jobs.some(job=>job.status==='completed'&&previous.some(old=>old.job_id===job.job_id&&activeJob(old)))) await Promise.all([loadRoots().then(()=>loadAssets()),loadAlbums(),loadFacets()]);
    if(state.jobs.some(activeJob)) scheduleJobs(); else clearTimeout(state.jobTimer);
  }
  async function scanRoot(rootId) {
    const job=await send(`/api/gallery/roots/${encodeURIComponent(rootId)}/scan?prune_unmarked=true`,{});
    state.jobs=[job,...state.jobs.filter(old=>old.job_id!==job.job_id)]; renderJobs(); scheduleJobs();
    message('目录同步扫描已开始，硬盘已删的无标记图片会自动清理。');
  }
  async function syncAllRoots() {
    const onlineRoots=state.roots.filter(r=>r.availability!=='offline');
    if(!onlineRoots.length){ message('暂无可扫描的在线目录，请先在「添加图片与目录」映射目录。'); return; }
    for(const root of onlineRoots) await scanRoot(root.root_id);
  }
  async function pruneOfflineRecords() {
    if (!confirm('清理全部目录的失联记录？收藏、备注、分析和生成记录也会一并移除。项目仍在引用的图片会保留，原图不会删除。')) return;
    const res=await send('/api/gallery/prune-offline?include_marked=true',{});
    if(state.availability==='offline') state.availability='online';
    await Promise.all([loadRoots().then(()=>loadAssets()),loadAlbums(),loadFacets()]);
    message(`已清理 ${Number(res.deleted)||0} 条失联记录，保留 ${Number(res.kept_marked)||0} 条项目引用。`);
  }
  async function loadModelsAndProjects() {
    const results=await Promise.allSettled([api('/api/creative/projects'),api('/api/models')]);
    if(results[0].status==='fulfilled') state.projects=results[0].value;
    if(results[1].status==='fulfilled') state.models=(results[1].value.models||[]).filter(model=>model.vision);
    const previous=q('#galleryVisionModel').value,preferred=state.models.find(model=>model.loaded)||state.models[0];
    q('#galleryVisionModel').innerHTML=state.models.length?state.models.map(model=>`<option value="${esc(model.id)}">${esc(model.name||model.id)}${model.loaded?' · 已加载':''}</option>`).join(''):'<option value="">暂无可用看图模型</option>';
    if(state.models.some(model=>model.id===previous)) q('#galleryVisionModel').value=previous; else if(preferred) q('#galleryVisionModel').value=preferred.id;
    q('#galleryVisionModel').disabled=!state.models.length; q('#galleryAnalyze').disabled=!state.models.length||assetOffline(state.active);
    const options=state.projects.map(project=>`<option value="${esc(project.project_id)}">${esc(project.title)} · 第 ${Number(project.lineage?.iteration)||1} 版</option>`).join('');
    q('#galleryAssetProject').innerHTML='<option value="">暂不关联</option>'+options;
    q('#galleryReferenceProject').innerHTML=options||'<option value="">先在绘图创作建立项目</option>';
    const current=state.active?.project_id||window.getCreativeProjectId?.();
    if(state.projects.some(project=>project.project_id===state.active?.project_id)) q('#galleryAssetProject').value=state.active.project_id;
    q('#galleryAssetProject').dataset.savedValue=q('#galleryAssetProject').value;
    if(state.projects.some(project=>project.project_id===current)) q('#galleryReferenceProject').value=current;
    q('#galleryAddReference').disabled=!state.projects.length||assetOffline(state.active); q('#galleryOpenProject').disabled=!state.projects.length;
  }
  const analysisLabels={summary_zh:'画面摘要',style_zh:'画风',composition_zh:'镜头与构图',camera_zh:'镜头位置',action_zh:'动作与互动',lighting_zh:'光线',scene_zh:'场景与空间',intent_zh:'情绪与主题',clues_zh:'故事线索',visual_clues:'视觉线索',strengths:'值得保留',issues:'观察到的问题',improvements:'可尝试的变化',warnings:'需要注意',notes_zh:'分析说明',observed_slots:'实际观察',suggested_slots:'参考建议',character:'角色',outfit:'服装',action:'动作',composition:'构图',scene:'场景',lighting:'光线',style:'画风',model:'分析模型',purpose:'参考用途',safety_warning:'内容提示'};
  function analysisMarkup(value,depth=0) {
    if(value===null||value===undefined) return '';
    if(typeof value!=='object') return `<p>${esc(value)}</p>`;
    if(depth>3) return `<pre>${esc(JSON.stringify(value,null,2))}</pre>`;
    if(Array.isArray(value)) return `<ul>${value.map(item=>`<li>${analysisMarkup(item,depth+1)}</li>`).join('')}</ul>`;
    return Object.entries(value).filter(([key])=>!['image_path','created_at','asset_id','raw_response'].includes(key)).map(([key,item])=>`<section><strong>${esc(analysisLabels[key]||key)}</strong>${analysisMarkup(item,depth+1)}</section>`).join('');
  }
  function renderAnalysis(analysis,pending=false) {
    const exists=analysis&&Object.keys(analysis).length>0;
    const purposeLabels={style:'画风',composition:'镜头与构图',action:'动作与互动',lighting:'光线',scene:'场景与空间',all:'整体参考'};
    const visible=exists?Object.fromEntries(['summary_zh','observed_slots','strengths','issues','improvements','warnings'].filter(key=>analysis[key]!==undefined).map(key=>[key,analysis[key]])):{};
    if(exists&&analysis.safety_warning) visible.safety_warning=analysis.safety_warning;
    const prompts=exists?analysis.reconstructed_prompts:null;
    q('#galleryAnalysisContent').innerHTML=exists?`<p class="gallery-analysis-state">${pending?'分析预览 · 尚未保存':analysis.stale?'已保存的分析已过期，请连接原目录后重新分析':'已确认的分析'}</p><div class="gallery-analysis-meta">${analysis.purpose?`<span>${esc(purposeLabels[analysis.purpose]||'参考用途')}</span>`:''}${analysis.model?`<span data-i18n-ignore>${esc(analysis.model)}</span>`:''}</div>${analysisMarkup(visible)}${prompts&&Object.keys(prompts).length?`<details><summary>反推的 Prompt（模型建议）</summary><pre>${esc(JSON.stringify(prompts,null,2))}</pre></details>`:''}<details><summary>原始分析记录</summary><pre>${esc(JSON.stringify(analysis,null,2))}</pre></details>`:'<p class="gallery-note">还没有保存分析。先选参考用途，再按需拆解。</p>';
    q('#gallerySaveAnalysis').hidden=!pending;
  }
  const assetFormControls = {
    title:'Title', kind:'Kind', favorite:'Favorite', author:'Author', source_url:'Source',
    tags:'Tags', albums:'Albums', note:'Note', project_id:'Project'
  };
  function readAssetForm() {
    const values = {};
    for (const [field, suffix] of Object.entries(assetFormControls)) {
      const control = q('#galleryAsset'+suffix);
      values[field] = field === 'favorite' ? control.checked : control.value;
    }
    return values;
  }
  function renderChipBox(boxSelector, inputSelector, hiddenSelector, kind) {
    const box=q(boxSelector), textInput=q(inputSelector), hidden=q(hiddenSelector);
    if(!box||typeof box.querySelectorAll!=='function'||typeof document==='undefined'||!textInput||!hidden) return;
    const values=commaList(hidden.value);
    box.querySelectorAll('.gallery-edit-chip').forEach(node=>node.remove());
    for(const val of values) {
      const chip=document.createElement('span');
      chip.className='gallery-edit-chip';
      chip.innerHTML=`<span data-i18n-ignore>${esc(val)}</span><button type="button" data-chip-remove="${kind}" data-chip-value="${esc(val)}" aria-label="移除 ${esc(val)}">×</button>`;
      textInput.before(chip);
    }
  }
  function renderAlbumQuickPicks() {
    const host=q('#galleryAlbumQuickPicks'), hidden=q('#galleryAssetAlbums');
    if(!host||typeof host.querySelectorAll!=='function'||typeof state==='undefined'||!hidden) return;
    const selected=new Set(commaList(hidden.value));
    const list=[...new Set([...(state.albums||[]), ...selected])].filter(Boolean);
    host.hidden=!list.length;
    if(!list.length) { host.innerHTML=''; return; }
    host.innerHTML='<span class="gallery-quick-pick-label">已有图集</span>'+list.slice(0,24).map(album=>`<button type="button" class="gallery-album-pick-btn" data-album-toggle="${esc(album)}" aria-pressed="${selected.has(album)}" data-i18n-ignore>${esc(album)}</button>`).join('');
  }
  function renderChipEditors() {
    renderChipBox('#galleryTagsChipBox','#galleryTagChipInput','#galleryAssetTags','tags');
    renderChipBox('#galleryAlbumsChipBox','#galleryAlbumChipInput','#galleryAssetAlbums','albums');
    renderAlbumQuickPicks();
  }
  function setChipValues(hiddenSelector, list) {
    const hidden=q(hiddenSelector);
    if(!hidden) return;
    hidden.value=[...new Set(list.map(v=>String(v||'').trim()).filter(Boolean))].join('，');
    renderChipEditors();
  }
  function addChipValues(hiddenSelector, rawText) {
    const incoming=commaList(rawText);
    if(!incoming.length) return;
    const hidden=q(hiddenSelector);
    if(!hidden) return;
    setChipValues(hiddenSelector, [...commaList(hidden.value), ...incoming]);
  }
  function commitPendingChipInputs() {
    for(const [inputSel, hiddenSel] of [['#galleryTagChipInput','#galleryAssetTags'],['#galleryAlbumChipInput','#galleryAssetAlbums']]) {
      const input=q(inputSel);
      if(input&&input.value.trim()) {
        addChipValues(hiddenSel, input.value);
        input.value='';
      }
    }
  }
  function bindChipEditor(boxSelector, inputSelector, hiddenSelector) {
    const box=q(boxSelector), input=q(inputSelector);
    if(!box||!input) return;
    box.addEventListener('click', event => {
      const rm=event.target.closest('[data-chip-remove]');
      if(rm) {
        const targetVal=rm.dataset.chipValue;
        const hidden=q(hiddenSelector);
        setChipValues(hiddenSelector, commaList(hidden?.value||'').filter(v=>v!==targetVal));
        return;
      }
      if(event.target===box) input.focus();
    });
    input.addEventListener('keydown', event => {
      if(event.key==='Enter'||event.key===','||event.key==='，') {
        if(input.value.trim()) {
          event.preventDefault();
          addChipValues(hiddenSelector, input.value);
          input.value='';
        } else if(event.key==='Enter') {
          event.preventDefault();
        }
      } else if(event.key==='Backspace'&&!input.value) {
        const hidden=q(hiddenSelector);
        const vals=commaList(hidden?.value||'');
        if(vals.length) { vals.pop(); setChipValues(hiddenSelector, vals); }
      }
    });
    input.addEventListener('paste', event => {
      const text=event.clipboardData?.getData('text')||'';
      if(/[,，\n]/.test(text)) {
        event.preventDefault();
        addChipValues(hiddenSelector, (input.value?input.value+'，':'')+text);
        input.value='';
      }
    });
    input.addEventListener('blur', () => {
      if(input.value.trim()) {
        addChipValues(hiddenSelector, input.value);
        input.value='';
      }
    });
  }
  function fillAssetForm(asset, submitted) {
    const display = {...asset, title:asset.title || asset.filename || '', favorite:Boolean(asset.favorite),
      source_url:safeLink(asset.source_url), tags:(asset.tags || []).join('，'), albums:(asset.albums || []).join('，')};
    for (const [field, suffix] of Object.entries(assetFormControls)) {
      const control = q('#galleryAsset'+suffix);
      const property = field === 'favorite' ? 'checked' : 'value';
      const value = display[field] ?? '';
      if (!submitted || control[property] === submitted[field]) {
        control[property] = value;
        control.dataset.savedValue = String(control[property]);
      } else {
        control.dataset.savedValue = String(value);
      }
    }
    if(q('#galleryTagChipInput')) q('#galleryTagChipInput').value='';
    if(q('#galleryAlbumChipInput')) q('#galleryAlbumChipInput').value='';
    renderChipEditors();
  }
  function changedAssetFields(values) {
    const changes = {};
    for (const [field, suffix] of Object.entries(assetFormControls)) {
      const value = values[field];
      if (String(value) === q('#galleryAsset'+suffix).dataset.savedValue) continue;
      if (field === 'tags' || field === 'albums') changes[field] = commaList(value);
      else if (field === 'source_url') {
        changes[field] = safeLink(value);
        if (value.trim() && !changes[field]) throw new Error('来源链接请填写完整的 http:// 或 https:// 地址');
      } else changes[field] = typeof value === 'string' ? value.trim() : value;
    }
    return changes;
  }
  function syncDetailMeta(asset) {
    const chips=q('#galleryDetailChips');
    if(chips) {
      const items=[];
      if(asset.width&&asset.height) items.push(`<span class="gallery-chip is-spec" data-i18n-ignore>${Number(asset.width)} × ${Number(asset.height)}</span>`);
      for(const album of (asset.albums||[]).slice(0,4)) items.push(`<span class="gallery-chip" data-i18n-ignore>${esc(album)}</span>`);
      for(const tag of (asset.tags||[]).slice(0,8)) items.push(`<span class="gallery-chip" data-i18n-ignore>${esc(tag)}</span>`);
      chips.innerHTML=items.join('');
      chips.hidden=!items.length;
    }
    const notePreview=q('#galleryDetailNotePreview');
    if(notePreview) {
      notePreview.textContent=asset.user_note||'';
      notePreview.hidden=!asset.user_note;
    }
    const favBtn=q('#galleryQuickFavorite');
    if(favBtn) {
      favBtn.setAttribute('aria-pressed',String(Boolean(asset.favorite)));
      favBtn.textContent=asset.favorite?'♥ 已收藏':'♡ 收藏';
    }
  }
  async function openAsset(assetId,opener) {
    const run=++state.detailRun; state.opener=opener||document.activeElement;
    let asset;
    try { asset=await api(`/api/gallery/assets/${encodeURIComponent(assetId)}`); }
    catch(err) { if(run===state.detailRun) message(`读取图片详情失败：${err.message}`); throw err; }
    if(run!==state.detailRun) return;
    state.active=asset; state.analysis=null;
    q('#galleryDetailTitle').textContent=artworkTitle(asset)||asset.title||asset.filename||'图片详情'; q('#galleryDetailKind').textContent=kindLabel(asset.kind);
    q('#galleryDetailImage').dataset.fallbackUsed=assetOffline(asset)?'true':'';
    q('#galleryDetailImage').src=(assetOffline(asset)?asset.thumbnail_url:asset.original_url)||asset.thumbnail_url||''; q('#galleryDetailImage').alt=asset.title||asset.filename||'画廊图片';
    q('.gallery-detail-stage')?.classList.remove('is-zoomed');
    q('#galleryDetailAvailability').textContent=assetOffline(asset)?'当前无法读取原图，显示的是已保存的缩略图。请检查原文件和目录，必要时重新扫描。':`${Number(asset.width)||'?'} × ${Number(asset.height)||'?'} · ${asset.filename||''}`;
    q('#galleryOpenOriginal').href=asset.original_url||''; q('#galleryOpenOriginal').hidden=!asset.original_url||assetOffline(asset);
    fillAssetForm(asset);
    syncDetailMeta(asset);
    if(q('#galleryEditAccordion')) q('#galleryEditAccordion').open=false;
    if(q('#galleryRefAnalysisAccordion')) q('#galleryRefAnalysisAccordion').open=false;
    const metadata=asset.metadata||{}; q('#galleryMetadata').textContent=Object.keys(metadata).length?JSON.stringify(metadata,null,2):'无生成元数据。'; renderGeneration(asset);
    renderAnalysis(asset.analysis); message(asset.analysis_stale||asset.analysis?.stale?'旧分析已过期，不会用于 AI 场景与画风建议。请连接原目录，重新分析并确认保存。':'',true);
    if(!q('#galleryDetailDialog').open) q('#galleryDetailDialog').showModal();
    q('#galleryDetailClose')?.focus({preventScroll:true});
    window.dispatchEvent(new CustomEvent('soda-gallery-opened',{detail:asset})); await loadModelsAndProjects();
  }
  function closeAsset() {
    if (state.deleteBusy) return;
    cancelDelete();
    state.detailRun++;
    state.active=null; state.analysis=null;
    q('#galleryDetailDialog').close();
    const id = state.opener?.dataset?.galleryOpen;
    const target = state.opener?.isConnected ? state.opener :
      id && q('#galleryGrid [data-gallery-open="' + CSS.escape(id) + '"]');
    (target || galleryFocusFallback()).focus({preventScroll:true});
    window.dispatchEvent(new Event('soda-gallery-closed'));
  }
  function galleryFocusFallback() {
    return q(state.renderedKind === 'work' && !state.managing ? '#galleryManage' : '#galleryRefresh');
  }
  function requestDelete(asset=state.active,opener=null) {
    if(!asset?.asset_id||state.deleteBusy) return;
    state.deleteTarget=asset.asset_id; state.deleteOpener=opener;
    state.deleteDetailRun=asset===state.active?state.detailRun:null;
    q('#galleryDeleteName').textContent=asset.title||asset.filename||'';
    q('#galleryDeleteStatus').textContent='';
    q('#galleryDeleteDialog').showModal();
  }
  function cancelDelete() {
    if(state.deleteBusy) return;
    state.deleteTarget=null; q('#galleryDeleteDialog').close();
    if(state.deleteOpener?.isConnected) state.deleteOpener.focus();
    state.deleteOpener=null;
  }
  async function confirmDelete() {
    const assetId=state.deleteTarget;
    if(!assetId||state.deleteBusy) return;
    if(state.deleteDetailRun!==null&&(state.active?.asset_id!==assetId||state.detailRun!==state.deleteDetailRun)) return;
    state.deleteBusy=true;
    q('#galleryDeleteConfirm').disabled=true; q('#galleryDeleteCancel').disabled=true;
    try {
      await api(`/api/gallery/assets/${encodeURIComponent(assetId)}`,{method:'DELETE'});
    } catch(err) {
      q('#galleryDeleteStatus').textContent=err.message; return;
    } finally {
      state.deleteBusy=false;
      q('#galleryDeleteConfirm').disabled=false; q('#galleryDeleteCancel').disabled=false;
    }
    window.dispatchEvent(new CustomEvent('soda-gallery-deleted', {detail:{assetId}}));
    if(state.active?.asset_id===assetId) closeAsset(); else cancelDelete();
    try { await Promise.all([loadAlbums(),loadFacets()]); await loadAssets(); message('已从 Hub 删除图片，源文件保留。'); galleryFocusFallback().focus(); }
    catch(err) { message(`图片已从 Hub 删除，刷新列表失败：${err.message}`); }
  }
  async function updateActive(body) {
    const assetId=state.active?.asset_id; if(!assetId) return;
    const asset=await send(`/api/gallery/assets/${encodeURIComponent(assetId)}`,body,'PUT');
    const index=state.items.findIndex(item=>item.asset_id===assetId); if(index>=0) state.items[index]={...asset,availability:state.items[index].availability};
    if(state.active?.asset_id===assetId) state.active=asset;
    if (state.filtered || (state.renderedKind !== 'all' && asset.kind !== state.renderedKind)) {
      await loadAssets();
    } else {
      renderGrid();
    }
    return asset;
  }
  async function analyzeActive() {
    const assetId=state.active?.asset_id,model=q('#galleryVisionModel').value;
    if(!assetId||!model) throw new Error('请先选择可用的看图模型');
    const run=state.detailRun,button=q('#galleryAnalyze'); button.disabled=true;
    message('正在分析画面；本地模型可能需要几分钟，分析返回后先预览。',true);
    try {
      const result=await send(`/api/gallery/assets/${encodeURIComponent(assetId)}/analyze`,{model,purpose:q('#galleryReferencePurpose').value});
      if(run!==state.detailRun||state.active?.asset_id!==assetId) return;
      state.analysis=result.analysis||result; renderAnalysis(state.analysis,true); message('分析已返回。请检查内容，再确认是否保存。',true);
    } finally { button.disabled=!state.models.length||assetOffline(state.active); }
  }
  async function saveAnalysis() {
    const assetId=state.active?.asset_id,analysis=state.analysis; if(!assetId||!analysis) return;
    const run=state.detailRun;
    const result=await send(`/api/gallery/assets/${encodeURIComponent(assetId)}/analysis`,{analysis},'PUT');
    if(state.active?.asset_id!==assetId||run!==state.detailRun||state.analysis!==analysis) return;
    state.active.analysis=result.analysis||analysis; state.analysis=null; renderAnalysis(state.active.analysis); message('分析已保存，可用于场景设计与画风搭配。',true);
  }
  async function addReference() {
    const assetId=state.active?.asset_id,projectId=q('#galleryReferenceProject').value;
    if(!assetId||!projectId) throw new Error('请先选择一个绘图项目');
    if(assetOffline(state.active)) throw new Error('请先重新连接原目录，再把图片加入创作参考');
    const run=state.detailRun;
    if(window.addGalleryReference) await window.addGalleryReference(assetId,q('#galleryReferencePurpose').value,projectId);
    else await send(`/api/gallery/assets/${encodeURIComponent(assetId)}/reference/${encodeURIComponent(projectId)}`,{purpose:q('#galleryReferencePurpose').value});
    if(run!==state.detailRun||state.active?.asset_id!==assetId) return;
    message(state.active?.analysis_stale||state.active?.analysis?.stale?'图片已加入参考；旧分析已过期，不会用于 AI 建议，请重新分析并确认保存。':state.active?.analysis&&Object.keys(state.active.analysis).length?'已按所选用途加入参考；可以进入项目继续设计场景。':'图片已加入参考。尚未确认图像分析，AI 设计时先参考备注与标签；可在这里分析并保存。',true);
  }
  window.loadGallery=async function(kind) {
    if (['all', 'work', 'reference'].includes(kind) && kind !== state.kind) {
      state.kind = kind;
      state.offset = 0;
    }
    const waitForOptions = ['#galleryAlbum','#galleryModelFilter','#galleryLoraFilter'].some(id => {
      const select = q(id);
      return select.value || select.dataset.restoreValue;
    });
    const options = Promise.all([loadAlbums(),loadFacets()]);
    const roots = loadRoots();
    const page = Promise.all([waitForOptions && options, state.rootId && roots]).then(() => loadAssets());
    await Promise.all([page,options,roots,refreshJobs()]);
  };
  window.SodaGallery={open:openAsset,close:closeAsset,items:()=>state.items,renderGeneration,artworkTitle};
  const appNav = q('.app-nav');
  if (appNav) new ResizeObserver(() => {
    const sticky = ['sticky', 'fixed'].includes(getComputedStyle(appNav).position);
    q('#galleryGrid').style.setProperty('--gallery-nav-height', (sticky ? appNav.offsetHeight : 0) + 'px');
  }).observe(appNav);
  let wallWidth;
  new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === wallWidth) return;
    wallWidth = entry.contentRect.width;
    layoutWall();
  }).observe(q('#galleryGrid'));
  q('#galleryManage').addEventListener('click', () => {
    state.managing = !state.managing;
    setFiltersOpen(state.managing);
    renderGrid();
  });
  function setFiltersOpen(open) {
    q('#galleryLocalHost').dataset.filtersOpen = String(open);
    q('#galleryFilterToggle').setAttribute('aria-expanded', String(open));
  }
  q('#galleryFilterToggle').addEventListener('click', () => {
    setFiltersOpen(q('#galleryLocalHost').dataset.filtersOpen !== 'true');
  });
  q('#galleryClearFilters').addEventListener('click', () => {
    for (const select of q('#gallerySearchForm').querySelectorAll('select')) delete select.dataset.restoreValue;
    state.rootId = ''; state.folder = ''; state.availability = 'online'; saveFolderPref();
    q('#gallerySearchForm').reset();
    q('#galleryFilterToggle').focus();
    q('#gallerySearchForm').requestSubmit();
  });
  const refreshBtn = q('#galleryRefresh');
  if (refreshBtn && !q('#gallerySyncRoots')) {
    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.id = 'gallerySyncRoots';
    syncBtn.textContent = '同步目录';
    syncBtn.title = '重新扫描全部已映射目录，并自动清理硬盘上已删除的无标记图片';
    refreshBtn.before(syncBtn);
    syncBtn.addEventListener('click', () => syncAllRoots().catch(error));
  }
  // Mount before the columns module records the original positions for mobile.
  ensureFolderTreeHost();
  q('#galleryPage')?.addEventListener('click', event => {
    if (event.target.closest('#gallerySyncAllBtn')) { syncAllRoots().catch(error); return; }
    const prune = event.target.closest('[data-gallery-prune-offline]');
    if (prune) { pruneOfflineRecords().catch(error); return; }
    const scanBtn = event.target.closest('#galleryFolderTree [data-gallery-scan]');
    if (scanBtn) { scanRoot(scanBtn.dataset.galleryScan).catch(error); return; }
    if (event.target.closest('[data-gallery-offline-only]')) {
      state.availability = state.availability === 'offline' ? 'online' : 'offline';
      state.offset = 0;
      loadAssets().catch(error);
      return;
    }
    const folderBtn = event.target.closest('[data-gallery-folder-root]');
    if (folderBtn) {
      state.availability = 'online';
      state.rootId = folderBtn.dataset.galleryFolderRoot || '';
      state.folder = folderBtn.dataset.galleryFolderSub || '';
      saveFolderPref();
      state.offset = 0;
      loadAssets().catch(error);
    }
  });

  q('#gallerySearchForm').addEventListener('submit',event=>{ event.preventDefault(); state.offset=0; loadAssets().catch(error); });
  q('#galleryAlbum').addEventListener('change',()=>{ state.offset=0; loadAssets().catch(error); });
  q('#galleryModelFilter').addEventListener('change',()=>{ state.offset=0; loadAssets().catch(error); });
  q('#galleryLoraFilter').addEventListener('change',()=>{ state.offset=0; loadAssets().catch(error); });
  q('#galleryFavoriteOnly').addEventListener('change',()=>{ state.offset=0; loadAssets().catch(error); });
  q('#galleryRefresh').addEventListener('click',()=>window.loadGallery().catch(error));
  document.querySelectorAll('[data-gallery-kind]').forEach(button=>button.addEventListener('click',()=>{ state.kind=button.dataset.galleryKind; state.offset=0; loadAssets().catch(error); }));
  q('#galleryPrevious').addEventListener('click',()=>{ state.offset=Math.max(0,state.renderedOffset-state.limit); loadAssets({focusFirst:true}).catch(error); });
  q('#galleryNext').addEventListener('click',()=>{ state.offset=state.renderedOffset+state.limit; loadAssets({focusFirst:true}).catch(error); });
  q('#galleryGrid').addEventListener('error', event => {
    const image = event.target;
    if (!image.matches?.('.gallery-image-button img')) return;
    const placeholder = document.createElement('span');
    placeholder.className = 'gallery-no-image';
    placeholder.textContent = window.t?.('暂无缩略图') || '暂无缩略图';
    image.replaceWith(placeholder);
  }, true);
  q('#galleryGrid').addEventListener('click',async event=>{
    if (event.target.closest('[data-gallery-add]')) {
      const panel = q('#galleryImportPanel');
      panel.open = true;
      panel.querySelector('summary').focus({preventScroll: true});
      panel.scrollIntoView({block: 'start'});
      return;
    }
    const remove=event.target.closest('[data-gallery-delete]'); if(remove) { const asset=state.items.find(item=>item.asset_id===remove.dataset.galleryDelete); if(asset) requestDelete(asset,remove); return; }
    const open=event.target.closest('[data-gallery-open]');
    if (open) {
      if (state.renderedKind === 'work' && !state.managing) {
        window.SodaGalleryViewer.open(state.items, open.dataset.galleryOpen, open, viewerCollection());
      } else {
        openAsset(open.dataset.galleryOpen,open).catch(err=>error(err,true));
      }
      return;
    }
    const favorite=event.target.closest('[data-gallery-favorite]'); if(!favorite) return;
    const asset=state.items.find(item=>item.asset_id===favorite.dataset.galleryFavorite); if(!asset) return;
    const kind = state.renderedKind;
    favorite.disabled = true;
    try {
      await send(`/api/gallery/assets/${encodeURIComponent(asset.asset_id)}`, {favorite:!asset.favorite}, 'PUT');
      const restore = favorite.isConnected && (document.activeElement === favorite || document.activeElement === document.body);
      await loadAssets();
      if (restore && !favorite.isConnected && state.renderedKind === kind && document.activeElement === document.body) {
        const replacement = q('#galleryGrid [data-gallery-favorite="' + CSS.escape(asset.asset_id) + '"]');
        if (replacement) replacement.closest('details').open = true;
        (replacement || galleryFocusFallback()).focus({preventScroll:true});
      }
    } catch(err) { error(err); } finally { favorite.disabled=false; }
  });
  q('#galleryRootForm').addEventListener('submit',async event=>{
    event.preventDefault(); const button=event.currentTarget.querySelector('button'); button.disabled=true;
    try { const root=await send('/api/gallery/roots',{path:q('#galleryRootPath').value.trim(),label:q('#galleryRootLabel').value.trim(),kind:q('#galleryRootKind').value,recursive:q('#galleryRootRecursive').checked}); await loadRoots(); await scanRoot(root.root_id); } catch(err) { error(err); } finally { button.disabled=false; }
  });
  q('#galleryRoots').addEventListener('click',event=>{ const button=event.target.closest('[data-gallery-scan]'); if(button) scanRoot(button.dataset.galleryScan).catch(error); });
  q('#galleryJobs').addEventListener('click',async event=>{ const button=event.target.closest('[data-gallery-job]'); if(!button) return; button.disabled=true; try { await api(`/api/jobs/${encodeURIComponent(button.dataset.jobId)}/${button.dataset.galleryJob}`,{method:'POST'}); await refreshJobs(); } catch(err) { error(err); button.disabled=false; } });
  q('#galleryUploadForm').addEventListener('submit',async event=>{
    event.preventDefault(); const files=[...q('#galleryUploadFiles').files],kind=q('#galleryUploadKind').value,button=event.currentTarget.querySelector('button'); button.disabled=true;
    try { for(let index=0;index<files.length;index++) { const file=files[index]; message(`正在添加 ${index+1} / ${files.length}：${file.name}`); await api(`/api/gallery/import?${new URLSearchParams({filename:file.name,kind})}`,{method:'POST',headers:{'Content-Type':file.type||'application/octet-stream'},body:file}); } q('#galleryUploadFiles').value=''; state.offset=0; await Promise.all([loadAssets(),loadFacets()]); } catch(err) { error(err); } finally { button.disabled=false; }
  });
  q('#galleryDetailClose').addEventListener('click',closeAsset);
  q('#galleryDetailImage')?.addEventListener('click',()=>q('.gallery-detail-stage')?.classList.toggle('is-zoomed'));
  q('#galleryQuickEdit')?.addEventListener('click',()=>{ const acc=q('#galleryEditAccordion'); if(acc){ acc.open=true; acc.scrollIntoView({block:'nearest',behavior:'smooth'}); q('#galleryAssetTitle')?.focus({preventScroll:true}); } });
  q('#galleryQuickAnalyze')?.addEventListener('click',()=>{ const acc=q('#galleryRefAnalysisAccordion'); if(acc){ acc.open=true; acc.scrollIntoView({block:'nearest',behavior:'smooth'}); } });
  q('#galleryQuickFavorite')?.addEventListener('click',async event=>{
    const button=event.currentTarget;
    if(!state.active||button.disabled) return;
    button.disabled=true;
    try {
      const updated=await updateActive({favorite:!state.active.favorite});
      if(updated){ fillAssetForm(updated); syncDetailMeta(updated); message(updated.favorite?'已收藏这张作品。':'已取消收藏。',true); }
    } catch(err){ error(err,true); } finally { button.disabled=false; }
  });
  q('#galleryDelete').addEventListener('click',()=>requestDelete());
  q('#galleryDeleteCancel').addEventListener('click',cancelDelete);
  q('#galleryDeleteConfirm').addEventListener('click',confirmDelete);
  q('#galleryDeleteDialog').addEventListener('cancel',event=>{ event.preventDefault(); cancelDelete(); });
  q('#galleryDetailImage').addEventListener('error',event=>{ const image=event.currentTarget; if(!image.dataset.fallbackUsed&&state.active?.thumbnail_url) { image.dataset.fallbackUsed='true'; image.src=state.active.thumbnail_url; q('#galleryDetailAvailability').textContent='原图暂时无法读取，这里展示已保存的缩略图。请检查原目录连接。'; } });
  q('#galleryDetailDialog').addEventListener('cancel',event=>{ event.preventDefault(); closeAsset(); });
  q('#galleryDetailDialog').addEventListener('click',event=>{ if(event.target===q('#galleryDetailDialog')) { const rect=event.target.getBoundingClientRect(); if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom) closeAsset(); } });
  bindChipEditor('#galleryTagsChipBox','#galleryTagChipInput','#galleryAssetTags');
  bindChipEditor('#galleryAlbumsChipBox','#galleryAlbumChipInput','#galleryAssetAlbums');
  q('#galleryAlbumQuickPicks')?.addEventListener('click', event => {
    const btn=event.target.closest('[data-album-toggle]');
    if(!btn) return;
    const album=btn.dataset.albumToggle, hidden=q('#galleryAssetAlbums');
    const list=commaList(hidden?.value||'');
    const next=list.includes(album)?list.filter(item=>item!==album):[...list,album];
    setChipValues('#galleryAssetAlbums', next);
  });
  q('#galleryAssetForm').addEventListener('submit',async event=>{
    event.preventDefault(); commitPendingChipInputs();
    const button=event.currentTarget.querySelector('button[type="submit"]'); if(button) button.disabled=true;
    const run=state.detailRun;
    try {
      const submitted=readAssetForm();
      const asset=await updateActive(changedAssetFields(submitted));
      if(run!==state.detailRun) return;
      fillAssetForm(asset,submitted);
      syncDetailMeta(asset);
      q('#galleryDetailTitle').textContent=artworkTitle(asset)||asset.title||asset.filename;
      await loadAlbums();
      if(run===state.detailRun) message('整理已保存。',true);
    } catch(err) { if(run===state.detailRun) error(err,true); } finally { if(button) button.disabled=false; }
  });
  q('#galleryAnalyze').addEventListener('click',()=>analyzeActive().catch(err=>error(err,true)));
  q('#galleryGenerationContent').addEventListener('click',async event=>{ const button=event.target.closest('[data-gallery-copy-prompt]'); if(!button) return; const text=promptRecordText(state.evidence,button.dataset.galleryCopyPrompt); if(text===null) return; try { await navigator.clipboard.writeText(text); message('Prompt 已复制。',true); } catch(err) { error(err,true); } });
  q('#gallerySaveAnalysis').addEventListener('click',()=>saveAnalysis().catch(err=>error(err,true)));
  q('#galleryAddReference').addEventListener('click',()=>addReference().catch(err=>error(err,true)));
  q('#galleryOpenProject').addEventListener('click',()=>{ const projectId=q('#galleryReferenceProject').value; if(!projectId) return; closeAsset(); window.openCreativeProject?.(projectId).catch(error); });
})();
