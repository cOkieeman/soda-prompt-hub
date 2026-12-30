
(() => {
  const deviceName=()=>window.getPromptHubDeviceName?.()||'Windows 绘图设备';
  const defaults=[{node_id:'compute-5060ti',label:deviceName(),role:'compute_5060ti',capabilities:['comfyui_generate','workflow_test','result_metadata','wd14_batch','embedding_batch','vlm_caption_batch','lora_catalog_snapshot','model_catalog_snapshot','lora_train','checkpoint_test']}];
  const savedLoraLayout=(()=>{try{return localStorage.getItem('soda-lora-layout-v1')==='split'?'split':'grid';}catch{return 'grid';}})();
  const state={captionAssist: null, nodes:[],catalog:[],loras:[],modelsCatalog:[],models:[],tasks:[],taskTimer:null,taskLoading:null,endpoints:[],discoveredEndpointModels:[],verifiedEndpointBaseUrl:'',verifiedEndpointApiKey:'',editingEndpointId:'',endpointModelQuery:'',endpointDirty:false,remoteView:'tasks',showAllTasks:false,loraQuery:'',loraRoot:'',loraCategory:'',loraPage:1,loraLayout:savedLoraLayout,modelQuery:'',modelType:'',modelFolder:'',modelPage:1,collapsedLoraRoots:new Set(),collapsedModelTypes:new Set(),loraTreeReady:false,modelTreeReady:false,loraLoaded:false,modelLoaded:false,previewAsset:null,previewKind:'',previewIndex:0};
  const remoteStateLabels={ready:'共享目录已就绪',mount_missing:'共享目录未挂载',mount_ready_bridge_unprepared:'需要创建任务文件夹',bridge_read_only:'共享目录不可写',not_configured:'尚未配置'};
  async function api(url,options={}) {
    const response=await fetch(url,options);
    const payload=await response.json().catch(()=>({}));
    if(!response.ok) {
      const error=new Error(payload.detail||`请求失败: ${response.status}`);
      if(response.status===409) error.retryAfter=Number(response.headers.get('Retry-After'));
      throw error;
    }
    return payload;
  }
  function setRemoteTabCount(view,count) { const target=$(`[data-remote-view="${view}"] .remote-section-tab-count`); if(target) target.textContent=String(count); }
  function setRemoteView(view,{focus=false,syncRoute=true}={}) { if(!['tasks','loras','models','endpoints'].includes(view)) return; state.remoteView=view; if(syncRoute&&window.PromptHubNavigation?.current()?.view==='remote') window.PromptHubNavigation.commit({view:'remote',tab:view},'push',{preserveScroll:true}); document.querySelectorAll('[data-remote-view]').forEach(tab=>{ const active=tab.dataset.remoteView===view; tab.setAttribute('aria-selected',String(active)); tab.tabIndex=active?0:-1; if(active&&focus) tab.focus(); }); document.querySelectorAll('[data-remote-panel]').forEach(panel=>{ panel.hidden=panel.dataset.remotePanel!==view; }); ensureRemoteViewData(view).catch(error=>{ const target=view==='models'?'#remoteModelStatus':view==='loras'?'#remoteLoraStatus':'#remoteTaskSummary'; $(target).textContent=`读取失败：${error.message}，请重新读取或切换页面重试。`; }); if(view==='tasks') scheduleTaskPoll(); }
  window.openModelEndpoints=()=>window.setPromptHubView?.('remote',{route:{view:'remote',tab:'endpoints'}});
  function combinedNodes() { return defaults.map(fallback=>({...fallback,...(state.nodes.find(item=>item.node_id===fallback.node_id)||{})})); }
  function nodeCard(node) { const mountPlaceholder='/Volumes/PromptHub-Windows',roleLabel=node.role==='compute_5060ti'?'Windows 远程设备':node.role,saved=state.nodes.some(item=>item.node_id===node.node_id); return `<article class="remote-card" data-remote-node="${escapeHtml(node.node_id)}"><div class="remote-card-head"><div><span class="section-label">${escapeHtml(roleLabel)}</span><h2>${escapeHtml(node.label)}</h2></div><span class="remote-state" data-remote-state>${saved?'正在检查':'尚未配置'}</span></div><div class="remote-form"><label>主机名或局域网 IP<input data-node-field="host" value="${escapeHtml(node.host||'')}" placeholder="等待填写"></label><label>设备显示名<input data-node-field="label" value="${escapeHtml(node.label)}"></label><label>Windows 共享名称<input data-node-field="smb_share" value="${escapeHtml(node.smb_share||'')}" placeholder="例如 PromptHub-5060Ti"></label><label class="wide">Mac 已连接的 Windows 文件夹<input data-node-field="smb_mount" value="${escapeHtml(node.smb_mount||'')}" placeholder="${mountPlaceholder}"></label><label class="remote-check wide"><input data-node-field="enabled" type="checkbox" ${node.enabled?'checked':''}> 启用这台设备</label></div><div class="remote-actions"><button class="primary" data-remote-action="save">保存设备信息</button><button data-remote-action="diagnose">检查是否连接成功</button><button data-remote-action="prepare">创建任务文件夹</button><button data-remote-action="connect">连接 Windows</button></div><div class="remote-message" data-remote-message>${saved?'正在自动检查共享目录与 Worker 状态…':`尚未配置。先在 Finder 连接 ${escapeHtml(node.label||deviceName())} 的共享文件夹，再填写这里。`}</div><div class="remote-worker-compatibility" data-remote-worker-version>${saved?'正在读取 Worker 版本…':'保存设备后显示 Worker 版本。'}</div></article>`; }
  function renderNodes() { $('#remoteNodeGrid').innerHTML=combinedNodes().map(nodeCard).join(''); }
  function taskTypeInfo() { return {comfyui_generate:{label:'ComfyUI 出图',purpose:`把创作台中的绘图请求交给 ${deviceName()}，生成结果可以导入资料库。`},lora_catalog_snapshot:{label:'更新 LoRA 清单',purpose:'读取 Windows 中的 LoRA 名称、分类、预览图和 Civitai 来源，不复制模型文件。'},model_catalog_snapshot:{label:'更新底模清单',purpose:'读取 Windows 中的底模与组件清单、示例图和 Civitai 来源，不复制模型文件。'},embedding_batch:{label:'建立相似图索引（可选）',purpose:'批量计算以图找图所需的视觉特征，不是打标或训练。'},vlm_caption_batch:{label:'生成 Krea 2 描述草稿（可选）',purpose:'批量看图并生成 Krea 2 英文描述草稿，仍需人工确认。'},wd14_batch:{label:'WD14 批量打标',purpose:'为图片生成 Anima 标签草稿，不直接覆盖人工说明文字。'},lora_train:{label:'LoRA 训练任务（未接入）',purpose:'预留的旧任务类型；当前训练仍由你在 Windows 的 AnimaLoraStudio 中操作。'},checkpoint_test:{label:'模型测试出图',purpose:'使用指定模型生成测试图。'},workflow_test:{label:'工作流测试',purpose:'检查 ComfyUI 工作流能否正常运行。'},result_metadata:{label:'读取图片参数',purpose:'读取生成图片中已有的 ComfyUI 参数。'}}; }
  const catalogTaskTypes=new Set(['lora_catalog_snapshot','model_catalog_snapshot']);
  const taskBusyLabels={integrity:'正在检查文件…',import:'正在接收图片…','import-loras':'正在接收 LoRA…','import-models':'正在接收底模…',retry:'正在重新投递…',cancel:'正在取消…',dismiss:'正在忽略…'};
  function taskNextStep(item) { if(item.status==='recorded') return window.isPromptHubLocal?'本机任务目录暂不可用。请检查本机服务状态，再刷新任务。':'共享目录未连接，状态待确认。重新连接 Windows 文件夹并刷新后，才能判断它是在排队还是已经处理。'; if(item.status==='queued') return window.isPromptHubLocal?'等待本机 Worker 接收。请保持本机服务运行；不再需要时可取消。':'等待 Windows 接收。请保持 Windows 和 Worker 开启；不再需要时可取消。'; if(item.status==='running') return 'Worker 正在处理，可以切换页面继续整理。'; if(item.status==='returned') return 'Worker 已返回结果。请点击卡片下方的接收按钮；如果以前已经接收，可以忽略这条旧记录。'; if(item.status==='completed') return '结果已经接收并保存，不需要继续操作。'; if(item.status==='dismissed') return `这条记录已被忽略，没有导入任何结果；${window.isPromptHubLocal?'Worker':'Windows'} 返回的原文件仍然保留。`; if(item.status==='failed') return '这项任务没有完成。查看失败原因，需要时点击“重新投递”。'; if(item.status==='canceled') return '这项任务已取消；如果还需要，可以点击“重新投递”。'; return '这是旧版本任务状态；展开技术信息可查看原始记录。'; }
  function friendlyTaskError(error) { const raw=String(error||''); if(raw.includes('value_bigger_than_max')&&raw.toLowerCase().includes('seed')) return '随机种子超出 ComfyUI 允许范围。可以点“重新投递”生成新任务。'; if(raw.includes('generation_package 必须出现在已校验的 manifest 中')) return '旧任务包缺少完整性登记，Windows 没有执行。这个旧记录可以忽略，或点击“重新投递”。'; return 'Windows 没能完成这项任务。展开“查看技术信息”可查看原始错误。'; }
  function taskCard(item) { const labels={recorded:'共享目录未连接',queued:'等待 Windows 领取',running:'Windows 正在执行',returned:'等待你接收结果',completed:'已完成',dismissed:'已忽略',failed:'执行失败',canceled:'已取消'}, info=taskTypeInfo()[item.task_type]||{label:'其他系统任务',purpose:'这是系统保留的旧任务类型；通常不需要手动处理。'},retry=['failed','canceled'].includes(item.status)||['failed','canceled'].includes(item.result_status),actions=[]; if(retry) actions.push(`<button data-task-action="retry" data-task-id="${escapeHtml(item.task_id)}" data-task-node="${escapeHtml(item.node_id)}">重新投递</button>`); if(['queued','running'].includes(item.status)) actions.push(`<button data-task-action="cancel" data-task-id="${escapeHtml(item.task_id)}" data-task-node="${escapeHtml(item.node_id)}">取消任务</button>`); if(item.status==='returned') actions.push(`<button data-task-action="integrity" data-task-id="${escapeHtml(item.task_id)}" data-task-node="${escapeHtml(item.node_id)}">检查文件完整性</button>`); if(item.status==='returned'&&item.result_status==='completed'&&item.task_type==='comfyui_generate') actions.push(`<button data-task-action="import" data-task-id="${escapeHtml(item.task_id)}" data-task-node="${escapeHtml(item.node_id)}">接收并导入图片</button>`); if(item.status==='returned'&&item.result_status==='completed'&&item.task_type==='lora_catalog_snapshot') actions.push(`<button data-task-action="import-loras" data-task-id="${escapeHtml(item.task_id)}" data-task-node="${escapeHtml(item.node_id)}">接收 LoRA 清单</button>`); if(item.status==='returned'&&item.result_status==='completed'&&item.task_type==='model_catalog_snapshot') actions.push(`<button data-task-action="import-models" data-task-id="${escapeHtml(item.task_id)}" data-task-node="${escapeHtml(item.node_id)}">接收底模清单</button>`); if(item.status==='returned'&&item.result_status==='completed') actions.push(`<button data-task-action="dismiss" data-task-id="${escapeHtml(item.task_id)}" data-task-node="${escapeHtml(item.node_id)}">忽略这条记录</button>`); const error=item.error?`<p class="remote-task-error"><b>${item.status==='canceled'?'取消原因':'失败原因'}：</b>${escapeHtml(item.status==='canceled'?item.error:friendlyTaskError(item.error))}</p>`:'',finished=item.status==='canceled'&&item.finished_at?`<p class="remote-task-purpose">取消时间：${escapeHtml(item.finished_at)}</p>`:''; return `<article class="remote-task-card" data-task-type="${escapeHtml(item.task_type||'unknown')}"><span class="remote-task-state ${escapeHtml(item.status)}">${escapeHtml(labels[item.status]||item.status)}</span><strong>${escapeHtml(info.label)}</strong><p class="remote-task-purpose">${escapeHtml(info.purpose)}</p><p class="remote-task-next"><b>现在：</b>${escapeHtml(taskNextStep(item))}</p>${finished}${error}<div class="remote-task-actions">${actions.join('')}</div><details class="remote-task-tech"><summary>查看技术信息</summary><span>任务编号：${escapeHtml(item.task_id)}<br>第 ${item.attempt||1} 次投递<br>执行设备：${escapeHtml(item.node_label)}${item.worker_id?`<br>执行程序：${escapeHtml(item.worker_id)}`:''}<br>底层类型：${escapeHtml(item.task_type||'unknown')}${item.error?`<br>原始错误：${escapeHtml(item.error)}`:''}</span></details></article>`; }
  function splitTasks() { const newestCatalog=new Map(); state.tasks.forEach(item=>{ if(catalogTaskTypes.has(item.task_type)&&['returned','completed'].includes(item.status)&&item.result_status==='completed'&&!newestCatalog.has(item.task_type)) newestCatalog.set(item.task_type,item.task_id); }); const current=[],history=[],superseded=[]; state.tasks.forEach(item=>{ const olderCatalog=catalogTaskTypes.has(item.task_type)&&item.status==='returned'&&item.result_status==='completed'&&newestCatalog.get(item.task_type)!==item.task_id; if(olderCatalog) superseded.push(item); else if(['recorded','queued','running','returned'].includes(item.status)) current.push(item); else history.push(item); }); return {current,history,superseded}; }
  function supersededTasks(items) { if(!items.length) return ''; const info=taskTypeInfo(),rows=items.map(item=>`<li>${escapeHtml(info[item.task_type]?.label||'旧清单任务')} · ${escapeHtml(item.finished_at||item.updated_at||item.task_id)}</li>`).join(''); return `<details class="remote-task-archive"><summary><strong>${items.length} 条旧清单任务已收起</strong><span>已被较新的清单取代，无需重复接收</span></summary><ul>${rows}</ul></details>`; }
  function renderTasks() { const {current,history,superseded}=splitTasks(),queued=current.filter(item=>item.status==='queued'),returned=current.filter(item=>item.status==='returned'&&item.result_status==='completed'),recorded=current.filter(item=>item.status==='recorded'),actionableCount=current.length-recorded.length,overflowCount=Math.max(current.length-6,0),visible=state.showAllTasks?current:current.slice(0,6); setRemoteTabCount('tasks',recorded.length===current.length&&current.length?`${current.length} 待确认`:`${current.length} 项`); const historyCount=history.length+superseded.length,summaryParts=[`${actionableCount} 条需要你处理`]; if(recorded.length) summaryParts.push(`${recorded.length} 条等待连接 Windows 后核对`); summaryParts.push(`默认显示最近 ${Math.min(current.length,6)} 条`,`${historyCount} 条历史记录`); $('#remoteTaskSummary').textContent=current.length?summaryParts.join(' · '):`目前没有需要处理的任务 · ${historyCount} 条历史记录`; $('#remoteDismissReturned').hidden=!returned.length; $('#remoteDismissReturned').textContent=returned.length?`忽略全部待接收旧记录（${returned.length}）`:'忽略全部待接收旧记录'; $('#remoteCancelQueued').hidden=!queued.length; $('#remoteCancelQueued').textContent=queued.length?`取消全部等待中的任务（${queued.length}）`:'取消全部等待中的任务'; const currentHtml=current.length?visible.map(taskCard).join(''):'<div class="remote-empty"><strong>现在没有需要处理的任务</strong><span>从创作台发送出图，或从 LoRA、底模页面更新清单后，新任务会显示在这里。</span></div>'; const moreHtml=overflowCount?`<button class="remote-task-more" id="remoteTaskMore" type="button" aria-expanded="${state.showAllTasks}">${state.showAllTasks?`收起较早的 ${overflowCount} 条任务`:`展开剩余 ${overflowCount} 条任务`}</button>`:''; const historyHtml=history.length||superseded.length?history.map(taskCard).join('')+supersededTasks(superseded):'<div class="remote-empty"><strong>还没有历史记录</strong><span>完成、忽略、失败或取消的任务会收在这里。</span></div>'; $('#remoteTaskList').innerHTML=`<h3 class="remote-task-list-title">当前任务</h3>${currentHtml}${moreHtml}<details class="remote-task-history"><summary>历史记录 · ${historyCount} 条</summary><div class="remote-task-history-grid">${historyHtml}</div></details>`; }
  function loraLocation(item) { const parts=String(item.relative_path||'').split('/').filter(Boolean); return {root:parts.length>1?parts[0]:'未分类',category:parts.length>2?parts[1]:'未分类'}; }
  function loraKey(value) { return String(value||'').trim().toLocaleLowerCase(); }
  function catalogPageSize() { return window.innerWidth<=700?12:24; }
  function updateCatalogPagination(kind,page,pageCount,total) { const prefix=kind==='lora'?'remoteLora':'remoteModel',container=$(`#${prefix}Pagination`),buttons=[...container.querySelectorAll('button')]; container.hidden=total<=catalogPageSize(); $(`#${prefix}PageStatus`).textContent=`第 ${page} / ${pageCount} 页`; buttons[0].disabled=page<=1; buttons[1].disabled=page>=pageCount; }
  function loraTreeData() { const roots=new Map(); state.catalog.forEach(item=>{ const location=loraLocation(item),rootKey=loraKey(location.root),categoryKey=loraKey(location.category); if(!roots.has(rootKey)) roots.set(rootKey,{key:rootKey,label:location.root,count:0,categories:new Map()}); const root=roots.get(rootKey); root.count+=1; if(!root.categories.has(categoryKey)) root.categories.set(categoryKey,{key:categoryKey,label:location.category,count:0}); root.categories.get(categoryKey).count+=1; }); return [...roots.values()].sort((a,b)=>a.label.localeCompare(b.label,'zh-CN',{numeric:true,sensitivity:'base'})).map(root=>({...root,categories:[...root.categories.values()].sort((a,b)=>a.label.localeCompare(b.label,'zh-CN',{numeric:true,sensitivity:'base'}))})); }
  function renderLoraTree() { const allActive=!state.loraRoot,tree=loraTreeData(); $('#remoteLoraTree').innerHTML=`<li class="remote-tree-row"><button class="remote-tree-filter remote-tree-all ${allActive?'active':''}" type="button" data-lora-root="" data-lora-category=""><span>全部 LoRA</span><small>${state.catalog.length}</small></button></li>`+tree.map(root=>{ const collapsed=state.collapsedLoraRoots.has(root.key),rootActive=state.loraRoot===root.key&&!state.loraCategory; return `<li class="remote-tree-root"><div class="remote-tree-row"><button class="remote-tree-toggle" type="button" data-lora-tree-toggle="${escapeHtml(root.key)}" aria-label="${collapsed?'展开':'收起'} ${escapeHtml(root.label)}" aria-expanded="${!collapsed}">${collapsed?'＋':'−'}</button><button class="remote-tree-filter ${rootActive?'active':''}" type="button" data-lora-root="${escapeHtml(root.key)}" data-lora-category=""><span>${escapeHtml(root.label)}</span><small>${root.count}</small></button></div><ul class="remote-tree-children" ${collapsed?'hidden':''}>${root.categories.map(category=>`<li><button class="remote-tree-filter ${state.loraRoot===root.key&&state.loraCategory===category.key?'active':''}" type="button" data-lora-root="${escapeHtml(root.key)}" data-lora-category="${escapeHtml(category.key)}"><span>${escapeHtml(category.label)}</span><small>${category.count}</small></button></li>`).join('')}</ul></li>`; }).join(''); }
  function civitaiLink(item) { return item.source_url?`<a class="remote-source-link" href="${escapeHtml(item.source_url)}" target="_blank" rel="noreferrer">查看 Civitai / 提示词 ↗</a>`:''; }
  function loraCard(item) {
    const tags=(item.tags||[]).slice(0,10).map(tag=>window.displayCanonicalTag?.(tag)||tag),location=loraLocation(item),previews=item.preview_urls||[],triggers=(item.trigger_words||[]).filter(Boolean),version=item.metadata?.civitai_version_name||'',sizeText=item.size_bytes?formatModelSize(item.size_bytes):'';
    const visual=previews.length?`<button class="remote-lora-preview" type="button" data-lora-preview="${escapeHtml(item.lora_id)}" aria-label="查看 ${escapeHtml(item.name)} 的详情与 ${previews.length} 张预览"><img src="${escapeHtml(previews[0])}" alt="${escapeHtml(item.name)} 预览图" loading="lazy"><span class="remote-lora-preview-count">${previews.length} 张</span></button>`:`<button class="remote-lora-placeholder" type="button" data-lora-preview="${escapeHtml(item.lora_id)}">暂无预览图 · 查看详情</button>`;
    const triggerChips=triggers.length?`<div class="remote-lora-trigger-list">${triggers.slice(0,8).map(word=>`<span class="remote-lora-trigger-chip" data-i18n-ignore>${escapeHtml(word)}</span>`).join('')}${triggers.length>8?`<span class="remote-lora-trigger-more">+${triggers.length-8}</span>`:''}</div>`:'<span class="remote-lora-muted-inline">无固定触发词</span>';
    const tagChips=tags.length?`<div class="remote-lora-tag-list">${tags.map(tag=>`<span class="remote-lora-tag-chip">${escapeHtml(tag)}</span>`).join('')}</div>`:'';
    return `<article class="remote-lora-card"><div class="remote-lora-media">${visual}</div><div class="remote-lora-info"><div class="remote-lora-top-meta"><span class="remote-lora-breadcrumb">${escapeHtml(location.root)} / ${escapeHtml(location.category)}</span><span class="section-label">${escapeHtml(item.base_model||item.model_family||'未识别')}</span>${sizeText?`<span class="remote-lora-size-badge" data-i18n-ignore>${escapeHtml(sizeText)}</span>`:''}</div><h3 data-lora-preview="${escapeHtml(item.lora_id)}" role="button" tabindex="0">${escapeHtml(item.name)}</h3>${version?`<p class="remote-lora-version-line" data-i18n-ignore>${escapeHtml(version)}</p>`:''}<p class="remote-lora-path-line" data-i18n-ignore title="${escapeHtml(item.relative_path)}">${escapeHtml(item.relative_path)}</p><div class="remote-lora-meta-block"><span class="remote-lora-field-label">触发词</span>${triggerChips}</div>${tagChips?`<div class="remote-lora-meta-block"><span class="remote-lora-field-label">标签</span>${tagChips}</div>`:''}<div class="remote-lora-card-actions"><button type="button" class="remote-lora-use-btn" data-lora-add-workbench="${escapeHtml(item.lora_id)}">+ 挂到创作台</button>${triggers.length?`<button type="button" class="remote-lora-copy-btn" data-lora-copy-trigger="${escapeHtml(item.lora_id)}">复制触发词</button>`:''}<button type="button" class="remote-lora-detail-btn" data-lora-preview="${escapeHtml(item.lora_id)}">详情</button>${civitaiLink(item)}</div></div></article>`;
  }
  function applyLoraLayout(layout) {
    state.loraLayout=layout==='split'?'split':'grid';
    try{localStorage.setItem('soda-lora-layout-v1',state.loraLayout);}catch{}
    const grid=$('#remoteLoraGrid'); if(grid) grid.dataset.layout=state.loraLayout;
    document.querySelectorAll('#remoteLoraViewSwitch [data-lora-layout]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.loraLayout===state.loraLayout)));
  }
  function filterLoras() { const needle=loraKey(state.loraQuery); state.loras=state.catalog.filter(item=>{ const location=loraLocation(item); if(state.loraRoot&&loraKey(location.root)!==state.loraRoot) return false; if(state.loraCategory&&loraKey(location.category)!==state.loraCategory) return false; if(!needle) return true; const searchable=[item.name,item.relative_path,item.base_model,item.model_family,item.source_url,item.metadata?.civitai_model_id,item.metadata?.civitai_version_id,...(item.trigger_words||[]),...(item.tags||[])].join(' ').toLocaleLowerCase(); return searchable.includes(needle); }); }
  function renderLoras(resetPage=false) { applyLoraLayout(state.loraLayout); filterLoras(); renderLoraTree(); if(resetPage) state.loraPage=1; const pageSize=catalogPageSize(),pageCount=Math.max(1,Math.ceil(state.loras.length/pageSize)); state.loraPage=Math.min(Math.max(state.loraPage,1),pageCount); const start=(state.loraPage-1)*pageSize,pageItems=state.loras.slice(start,start+pageSize),tree=loraTreeData(),root=tree.find(item=>item.key===state.loraRoot),category=root?.categories.find(item=>item.key===state.loraCategory),path=[root?.label,category?.label].filter(Boolean).join(' / ')||'全部目录',query=state.loraQuery?` · 搜索“${state.loraQuery}”`:''; $('#remoteLoraResultStatus').textContent=`${path}${query} · ${state.loras.length?`显示 ${start+1}–${start+pageItems.length} / `:''}${state.loras.length} 个`; $('#remoteLoraResetPath').hidden=!state.loraRoot&&!state.loraQuery; updateCatalogPagination('lora',state.loraPage,pageCount,state.loras.length); $('#remoteLoraGrid').innerHTML=pageItems.length?pageItems.map(loraCard).join(''):state.catalog.length?'<div class="remote-empty"><strong>当前筛选没有结果</strong><span>可以切换左侧目录，或清除搜索条件。</span></div>':'<div class="remote-empty"><strong>还没有收到 Windows 的 LoRA 清单</strong><span>保持 Worker 与 ComfyUI 运行，点击“更新清单”；资料库只保存清单，不复制模型文件。</span></div>'; }
  let remoteInit=null;
  async function loadNodes() { state.nodes=await api('/api/remote-nodes'); state.nodesLoaded=true; const primary=state.nodes.find(item=>item.node_id==='compute-5060ti')||state.nodes.find(item=>item.role==='compute_5060ti'); if(primary?.label) window.setPromptHubDeviceName?.(primary.label); renderNodes(); }
  function scheduleTaskPoll() { clearTimeout(state.taskTimer); const active=state.tasks.some(item=>['recorded','queued','running','returned'].includes(item.status)),delay=active?1500:5000; state.taskTimer=setTimeout(()=>{ if(document.hidden||$('#remotePage').hidden||state.remoteView!=='tasks') return scheduleTaskPoll(); loadTasks().catch(error=>{ $('#remoteTaskSummary').textContent=`暂时无法刷新任务：${error.message}；正在重试。`; scheduleTaskPoll(); }); },delay); }
  async function loadTasks() { if(state.taskLoading) return state.taskLoading; state.taskLoading=(async()=>{ const errors=[]; const groups=await Promise.all(state.nodes.map(async node=>{ try { const tasks=await api(`/api/remote-nodes/${encodeURIComponent(node.node_id)}/tasks?limit=100`); return tasks.map(item=>({...item,node_id:node.node_id,node_label:node.label})); } catch(error) { errors.push(`${node.label}：${error.message}`); return []; } })); state.tasks=groups.flat().sort((a,b)=>String(b.updated_at||b.created_at).localeCompare(String(a.updated_at||a.created_at))); renderTasks(); if(errors.length) $('#remoteTaskSummary').textContent=`部分任务未能读取：${errors.join('；')}；正在重试。`; scheduleTaskPoll(); })(); try { await state.taskLoading; } finally { state.taskLoading=null; } }
  async function loadLoras(query=state.loraQuery) {
    if(state.loraLoading) return state.loraLoading;
    const read=window.fetchJsonWithTimeout||api;
    $('#remoteLoraReload').disabled=true;
    $('#remoteLoraStatus').textContent='正在读取已保存的清单…（不扫描模型文件）';
    state.loraLoading=(async()=>{
      try {
        const status=await read('/api/windows-loras/status');
        $('#remoteLoraStatus').textContent='正在加载 LoRA 条目…';
        const result=await window.loadPromptHubResourceCatalog('/api/windows-loras', {limit:500, read});
        state.catalog=result.results||[];
        setRemoteTabCount('loras',state.catalog.length);
        state.loraQuery=query;
        if(!state.loraTreeReady) { loraTreeData().forEach(root=>{ if(root.key!=='anima') state.collapsedLoraRoots.add(root.key); }); state.loraTreeReady=true; }
        renderLoras(true);
        state.loraLoaded=true;
        $('#remoteLoraStatus').textContent=status.available?`已显示 ${state.catalog.length} 个 LoRA · ${status.with_preview_count||0} 个有示例图 · ${status.with_source_count||0} 个有来源链接 · 不复制模型文件`:'还没有清单，请先更新清单；不会复制模型文件。';
        const catalog=state.catalog;
        const labelEpoch=state.loraLabelEpoch=(state.loraLabelEpoch||0)+1;
        if(!state.loraTranslation) $('#remoteLoraTranslationStatus').textContent='清单已显示，正在读取词典与缓存；不会调用 AI…';
        Promise.resolve(window.ensureTagLabels?.(catalog.flatMap(item=>item.tags||[]),{allowModel:false,timeoutMs:10000})).then(()=>{
          if(state.catalog!==catalog) return;
          renderLoras(false);
          if(!state.loraTranslation&&state.loraLabelEpoch===labelEpoch) $('#remoteLoraTranslationStatus').textContent='词典与缓存已读取；未收录的标签保留英文，可手动 AI 翻译当前页。';
        }).catch(error=>{
          if(state.catalog===catalog&&!state.loraTranslation&&state.loraLabelEpoch===labelEpoch) $('#remoteLoraTranslationStatus').textContent=`词典与缓存读取失败：${error.message}；清单仍可浏览，未翻译标签保留英文。`;
        });
        return catalog;
      } catch(error) {
        $('#remoteLoraStatus').textContent=`清单读取失败：${error.message}。点击“重新读取清单”重试。`;
        if(!state.loraLoaded) $('#remoteLoraResultStatus').textContent='清单未能加载，不是在等待翻译。';
        return null;
      } finally {
        $('#remoteLoraReload').disabled=false;
        state.loraLoading=null;
      }
    })();
    return state.loraLoading;
  }
  async function translateLoraPage() {
    if(state.loraTranslation) return;
    state.loraLabelEpoch=(state.loraLabelEpoch||0)+1;
    const controller=new AbortController(),button=$('#remoteLoraTranslate'),stop=$('#remoteLoraTranslateStop'),message=$('#remoteLoraTranslationStatus'),bar=$('#remoteLoraTranslationProgress');
    state.loraTranslation=controller; button.disabled=true;
    bar.hidden=true;
    let timer,progress={processed:0,total:0,translated:0,untranslated:0},label='';
    try {
      message.textContent='正在确认翻译模型…';
      const assist=await window.fetchJsonWithTimeout('/api/caption-assist',{},10000);
      if(!assist.connection_id) { message.textContent='尚未接入翻译模型。请在“模型接入”添加可用模型，并选择翻译助手；当前标签保留英文。'; return; }
      label=assist.label||assist.connection_id;
      const start=(state.loraPage-1)*catalogPageSize(),tags=state.loras.slice(start,start+catalogPageSize()).flatMap(item=>(item.tags||[]).slice(0,12));
      if(!tags.length) { message.textContent='当前页没有需要翻译的标签。'; return; }
      if(!confirm(`使用 ${label} 翻译当前页尚无中文的标签？可能消耗 API 额度。每次只请求一个标签，本轮最多等待 90 秒；不会修改 LoRA 文件。`)) { message.textContent='未开始 AI 翻译，清单可正常浏览。'; return; }
      stop.hidden=false; stop.disabled=false;
      timer=setTimeout(()=>controller.abort(new Error('本轮已达到 90 秒上限')),90000);
      await window.ensureTagLabels(tags,{allowModel:true,retryUnknown:true,batchSize:1,timeoutMs:65000,signal:controller.signal,onProgress:value=>{
        progress=value;
        bar.hidden=!value.total; bar.max=Math.max(value.total,1); bar.value=value.processed;
        message.textContent=`${label} · 已处理 ${value.processed}/${value.total} · 新增中文 ${value.translated} · 保留英文 ${value.untranslated}${value.processed<value.total?' · 正在等待下一个标签（单项最多 65 秒）':''}`;
        renderLoras(false);
      }});
      message.textContent=progress.total?`${label} · 本轮结束：已处理 ${progress.processed}/${progress.total}，新增中文 ${progress.translated}，${progress.untranslated} 个未获得译文、保留英文。`:'当前页标签已有中文，或没有可翻译的英文标签。';
    } catch(error) {
      const reason=controller.signal.aborted?controller.signal.reason?.message||'已停止':error.message;
      message.textContent=`${label} · ${reason} · 已处理 ${progress.processed}/${progress.total}。已有译文保留；未处理标签仍为英文。已发出的服务端请求可能继续完成。`;
    } finally {
      clearTimeout(timer); state.loraTranslation=null; button.disabled=false; stop.hidden=true;
    }
  }
  const modelTypeLabels={checkpoint:'Checkpoint 底模',diffusion_model:'扩散模型 / UNet',vae:'VAE',text_encoder:'文本编码器',upscaler:'放大模型',controlnet:'ControlNet'};
  function modelKey(value) { return String(value||'').trim().toLocaleLowerCase(); }
  function modelLocation(item) { const parts=String(item.relative_path||'').split('/').filter(Boolean); return {type:String(item.asset_type||'unknown'),folder:parts.length>1?parts[0]:'根目录'}; }
  function modelTreeData() { const types=new Map(); state.modelsCatalog.forEach(item=>{ const location=modelLocation(item),typeKey=modelKey(location.type),folderKey=modelKey(location.folder); if(!types.has(typeKey)) types.set(typeKey,{key:typeKey,label:modelTypeLabels[location.type]||location.type,count:0,folders:new Map()}); const type=types.get(typeKey); type.count+=1; if(!type.folders.has(folderKey)) type.folders.set(folderKey,{key:folderKey,label:location.folder,count:0}); type.folders.get(folderKey).count+=1; }); return [...types.values()].sort((a,b)=>a.label.localeCompare(b.label,'zh-CN',{numeric:true,sensitivity:'base'})).map(type=>({...type,folders:[...type.folders.values()].sort((a,b)=>a.label.localeCompare(b.label,'zh-CN',{numeric:true,sensitivity:'base'}))})); }
  function renderModelTree() { const allActive=!state.modelType,tree=modelTreeData(); $('#remoteModelTree').innerHTML=`<li class="remote-tree-row"><button class="remote-tree-filter remote-tree-all ${allActive?'active':''}" type="button" data-model-type="" data-model-folder=""><span>全部模型</span><small>${state.modelsCatalog.length}</small></button></li>`+tree.map(type=>{ const collapsed=state.collapsedModelTypes.has(type.key),typeActive=state.modelType===type.key&&!state.modelFolder; return `<li class="remote-tree-root"><div class="remote-tree-row"><button class="remote-tree-toggle" type="button" data-model-tree-toggle="${escapeHtml(type.key)}" aria-label="${collapsed?'展开':'收起'} ${escapeHtml(type.label)}" aria-expanded="${!collapsed}">${collapsed?'＋':'−'}</button><button class="remote-tree-filter ${typeActive?'active':''}" type="button" data-model-type="${escapeHtml(type.key)}" data-model-folder=""><span>${escapeHtml(type.label)}</span><small>${type.count}</small></button></div><ul class="remote-tree-children" ${collapsed?'hidden':''}>${type.folders.map(folder=>`<li><button class="remote-tree-filter ${state.modelType===type.key&&state.modelFolder===folder.key?'active':''}" type="button" data-model-type="${escapeHtml(type.key)}" data-model-folder="${escapeHtml(folder.key)}"><span>${escapeHtml(folder.label)}</span><small>${folder.count}</small></button></li>`).join('')}</ul></li>`; }).join(''); }
  function formatModelSize(value) { const bytes=Number(value)||0; if(bytes>=1073741824) return `${(bytes/1073741824).toFixed(1)} GiB`; if(bytes>=1048576) return `${(bytes/1048576).toFixed(1)} MiB`; if(bytes>=1024) return `${(bytes/1024).toFixed(1)} KiB`; return `${bytes} B`; }
  function modelCard(item) { const location=modelLocation(item),typeLabel=modelTypeLabels[item.asset_type]||item.asset_type||'未分类模型',previews=item.preview_urls||[],visual=previews.length?`<button class="remote-lora-preview" type="button" data-model-preview="${escapeHtml(item.asset_id)}" aria-label="查看 ${escapeHtml(item.name)} 的 ${previews.length} 张底模示例图"><img src="${escapeHtml(previews[0])}" alt="${escapeHtml(item.name)} 底模示例图" loading="lazy"><span class="remote-lora-preview-count">${previews.length} 张</span></button>`:'<div class="remote-lora-placeholder">暂无底模示例图</div>'; return `<article class="remote-lora-card remote-model-card">${visual}<span class="remote-model-type">${escapeHtml(typeLabel)}</span><span class="remote-model-size">${escapeHtml(formatModelSize(item.size_bytes))}</span><span class="remote-lora-breadcrumb">${escapeHtml(location.folder)} / ${escapeHtml(item.root_id||'未记录位置')}</span><span class="section-label">${escapeHtml(item.model_family||'未标注模型族')}</span><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.relative_path)}<br>修改时间：${escapeHtml(item.modified_at||'未知')}</p>${civitaiLink(item)}</article>`; }
  function filterModels() { const needle=modelKey(state.modelQuery); state.models=state.modelsCatalog.filter(item=>{ const location=modelLocation(item); if(state.modelType&&modelKey(location.type)!==state.modelType) return false; if(state.modelFolder&&modelKey(location.folder)!==state.modelFolder) return false; if(!needle) return true; return [item.name,item.relative_path,item.root_id,item.asset_type,item.model_family,item.source_url,item.metadata?.civitai_model_id,item.metadata?.civitai_version_id].join(' ').toLocaleLowerCase().includes(needle); }); }
  function renderModels(resetPage=false) { filterModels(); renderModelTree(); if(resetPage) state.modelPage=1; const pageSize=catalogPageSize(),pageCount=Math.max(1,Math.ceil(state.models.length/pageSize)); state.modelPage=Math.min(Math.max(state.modelPage,1),pageCount); const start=(state.modelPage-1)*pageSize,pageItems=state.models.slice(start,start+pageSize),tree=modelTreeData(),type=tree.find(item=>item.key===state.modelType),folder=type?.folders.find(item=>item.key===state.modelFolder),path=[type?.label,folder?.label].filter(Boolean).join(' / ')||'全部模型',query=state.modelQuery?` · 搜索“${state.modelQuery}”`:''; $('#remoteModelResultStatus').textContent=`${path}${query} · ${state.models.length?`显示 ${start+1}–${start+pageItems.length} / `:''}${state.models.length} 个`; $('#remoteModelResetPath').hidden=!state.modelType&&!state.modelQuery; updateCatalogPagination('model',state.modelPage,pageCount,state.models.length); $('#remoteModelGrid').innerHTML=pageItems.length?pageItems.map(modelCard).join(''):state.modelsCatalog.length?'<div class="remote-empty"><strong>当前筛选没有模型</strong><span>可以切换左侧类型或文件夹，也可以清除搜索条件。</span></div>':'<div class="remote-empty"><strong>还没有收到 Windows 的模型清单</strong><span>保持 Worker 与 ComfyUI 运行，点击“更新清单”；资料库只保存名称、目录、大小和时间，不复制模型文件。</span></div>'; }
  async function loadModels(query=state.modelQuery) { const status=await api('/api/windows-models/status'); const counts=Object.entries(status.type_counts||{}).map(([key,value])=>`${modelTypeLabels[key]||key} ${value}`).join(' · '); $('#remoteModelStatus').textContent=status.available?`${status.count} 个模型 · ${status.with_preview_count||0} 个有示例图 · ${status.with_source_count||0} 个可以返回 Civitai · 共 ${status.preview_count||0} 张预览 · ${counts||'未分类'} · 不复制模型文件`:'还没有收到清单。保持 ComfyUI 与 Worker 运行，然后点击“更新清单”。'; const result=await window.loadPromptHubResourceCatalog('/api/windows-models', {limit:2000, read:api}); state.modelsCatalog=result.results||[]; state.modelLoaded=true; setRemoteTabCount('models',state.modelsCatalog.length); state.modelQuery=query; if(!state.modelTreeReady) { modelTreeData().forEach(type=>state.collapsedModelTypes.add(type.key)); state.modelTreeReady=true; } renderModels(true); }
  function endpointProviderLabel(value) { return {lm_studio:'LM Studio',openai:'OpenAI',ollama:'Ollama',openai_compatible:'自定义'}[value]||value; }
  function endpointSelectedCount() { return state.discoveredEndpointModels.filter(model=>model.enabled).length; }
  function editingEndpointLabel() {
    const endpoint=state.endpoints.find(item=>item.id===state.editingEndpointId);
    return endpoint?(endpoint.label||endpoint.base_url):'';
  }
  function endpointSaveLabel() {
    // 讲清楚这次会新增还是覆盖哪一个。表单存过一次之后会停在编辑状态。
    // 只写「保存」的话，改成另一个服务的位址再存就会盖掉前一个而毫无提示。
    const editing=editingEndpointLabel();
    const action=editing?`更新「${editing}」`:'新增服务';
    return `${action}与勾选（已选 ${endpointSelectedCount()}）`;
  }
  function endpointConfigurationIsVerified() { return $('#endpointBaseUrl').value.trim()===state.verifiedEndpointBaseUrl&&$('#endpointApiKey').value===state.verifiedEndpointApiKey; }
  function updateEndpointSaveButtons() { const label=endpointSaveLabel(),canSave=state.discoveredEndpointModels.length>0&&endpointSelectedCount()>0&&endpointConfigurationIsVerified(); ['#saveEndpointTop','#saveEndpointBottom'].forEach(selector=>{ const button=$(selector); button.textContent=label; button.disabled=!canSave; button.classList.toggle('dirty',state.endpointDirty); }); $('#endpointModelSelectionCount').textContent=`已选 ${endpointSelectedCount()} / ${state.discoveredEndpointModels.length}`; $('#endpointUnsavedNotice').textContent=state.endpointDirty?'勾选、可看图或别名有未保存修改。点击“保存端点与勾选”后才会进入全站模型下拉列表。':''; }
  function markEndpointDirty(message='勾选设置已修改，尚未保存。') { state.endpointDirty=true; $('#endpointEditorMessage').textContent=message; updateEndpointSaveButtons(); }
  function endpointMatchesQuery(model) { const query=String(state.endpointModelQuery||'').trim().toLocaleLowerCase(); return !query||String(model.name||'').toLocaleLowerCase().includes(query); }
  function updateEndpointModel(name, values) { const model=state.discoveredEndpointModels.find(item=>item.name===name); if(!model) return; Object.assign(model,values); markEndpointDirty(); }
  function renderEndpointModels() { const rows=state.discoveredEndpointModels.filter(endpointMatchesQuery); updateEndpointSaveButtons(); $('#endpointDiscoveredModels').innerHTML=state.discoveredEndpointModels.length?rows.length?rows.map(model=>`<div class="remote-endpoint-model"><label class="remote-endpoint-model-main"><input type="checkbox" data-endpoint-model-enabled="${escapeHtml(model.name)}" ${model.enabled?'checked':''}><span class="remote-endpoint-model-name" data-endpoint-model-name title="${escapeHtml(model.name)}">${escapeHtml(model.name)}</span></label><label class="remote-endpoint-model-vision"><input type="checkbox" data-endpoint-model-vision="${escapeHtml(model.name)}" ${model.supports_vision?'checked':''}> 可看图</label><input type="text" data-endpoint-model-label="${escapeHtml(model.name)}" maxlength="160" placeholder="显示别名（可选）" value="${escapeHtml(model.label||'')}"></div>`).join(''):'<div class="remote-empty"><strong>当前过滤没有模型</strong><span>清除搜索即可看到完整拉取列表，未显示模型的勾选状态仍会保留。</span></div>':'<div class="remote-empty"><strong>尚未拉取模型</strong><span>请确认模型服务已经启动，填写 Base URL 与 API Key，然后点击“拉取模型”。</span></div>'; }
  function clearEndpointForm() { state.editingEndpointId=''; state.discoveredEndpointModels=[]; state.verifiedEndpointBaseUrl=''; state.verifiedEndpointApiKey=''; state.endpointModelQuery=''; state.endpointDirty=false; $('#endpointLabel').value=''; $('#endpointProvider').value='openai_compatible'; $('#endpointBaseUrl').value=''; $('#endpointApiKey').value=''; $('#endpointModelSearch').value=''; $('#cancelEndpointEdit').hidden=true; renderEndpointModels(); document.querySelectorAll('[data-endpoint-preset]').forEach(button=>button.classList.remove('active')); updateEndpointSaveButtons(); }
  function mergeEndpointModels(savedModels) { const savedByName=new Map((savedModels||[]).map(model=>[model.name,model])); state.discoveredEndpointModels=state.discoveredEndpointModels.map(model=>{ const saved=savedByName.get(model.name); return saved?{...model,label:saved.label||'',enabled:Boolean(saved.enabled),supports_vision:Boolean(saved.supports_vision)}:model; }); }
  function renderEndpoints() { setRemoteTabCount('endpoints',state.endpoints.length); $('#endpointList').innerHTML=state.endpoints.length?state.endpoints.map(endpoint=>`<article class="remote-endpoint-row"><strong>${escapeHtml(endpoint.label)}</strong><span>${escapeHtml(endpointProviderLabel(endpoint.provider))} · ${escapeHtml(endpoint.base_url)}<br>已启用 ${endpoint.enabled_model_count||0} 个模型 · ${endpoint.has_api_key?'已存密钥':'未存密钥'}</span><div class="remote-endpoint-row-actions"><button type="button" data-edit-endpoint="${escapeHtml(endpoint.id)}">编辑</button><button type="button" data-delete-endpoint="${escapeHtml(endpoint.id)}">删除</button></div></article>`).join(''):'<div class="remote-empty"><strong>还没有保存模型服务</strong><span>选择 LM Studio、OpenAI、Ollama 或自定义端点后保存。</span></div>'; renderEndpointModels(); }
  async function loadCaptionAssist() {
    const select=$('#captionAssistModel');
    try { state.captionAssist=await api('/api/caption-assist'); }
    catch(error) { $('#captionAssistMessage').textContent=`读取失败：${error.message}`; return; }
    const data=state.captionAssist;
    select.innerHTML=data.options.length
      ? data.options.map(option=>`<option value="${escapeHtml(option.id)}">${escapeHtml(option.name)}</option>`).join('')
      : '<option value="">还没有启用任何模型</option>';
    select.value=data.connection_id || '';
    select.disabled=!data.options.length;
    // 「现在用的是哪个」跟「有没有指定过」是两件事。
    // 没指定时是自动挑第一个——启用顺序一变就会无声换模型。
    $('#captionAssistMessage').textContent=data.options.length
      ? (data.configured?`目前使用 ${data.label}。`:`尚未指定。目前自动使用 ${data.label}——启用顺序改变时它也会跟着变。`)
      : '请先在上面保存一个模型服务并启用模型。';
  }

  async function saveCaptionAssist(connectionId) {
    const button=connectionId?$('#captionAssistSave'):$('#captionAssistClear');
    button.disabled=true;
    try {
      state.captionAssist=await api('/api/caption-assist',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({connection_id:connectionId})});
      await loadCaptionAssist();
    } catch(error) { $('#captionAssistMessage').textContent=`保存失败：${error.message}`; }
    finally { button.disabled=false; }
  }

  async function loadEndpoints() { state.endpoints=await api('/api/model-endpoints'); renderEndpoints(); await loadCaptionAssist(); }
  function editEndpoint(endpointId) { const endpoint=state.endpoints.find(item=>item.id===endpointId); if(!endpoint) return; state.editingEndpointId=endpoint.id; state.discoveredEndpointModels=(endpoint.models||[]).map(model=>({name:model.name,id:model.name,label:model.label||'',enabled:model.enabled,supports_vision:model.supports_vision})); state.verifiedEndpointBaseUrl=endpoint.base_url||''; state.verifiedEndpointApiKey=''; state.endpointModelQuery=''; state.endpointDirty=false; $('#endpointLabel').value=endpoint.label||''; $('#endpointProvider').value=endpoint.provider||'openai_compatible'; $('#endpointBaseUrl').value=endpoint.base_url||''; $('#endpointApiKey').value=''; $('#endpointModelSearch').value=''; $('#cancelEndpointEdit').hidden=false; $('#endpointEditorMessage').textContent='正在编辑已保存端点。API Key 留空会保留原密钥，网页不会读回明文。'; renderEndpointModels(); }
  async function discoverEndpointModels() { const baseUrl=$('#endpointBaseUrl').value.trim(),apiKey=$('#endpointApiKey').value; if(!baseUrl) throw new Error('请先填写 Base URL'); const button=$('#discoverEndpointModels'); button.disabled=true; button.textContent='正在拉取…'; $('#endpointEditorMessage').textContent='正在由本机后端拉取模型列表，API Key 不会返回网页。'; try { const result=await api('/api/model-endpoints/discover',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint_id:state.editingEndpointId,base_url:baseUrl,api_key:apiKey})}),discovered=result.models||[]; if(!discovered.length) throw new Error('服务没有返回模型。请确认服务已启动、Base URL 与 API Key 正确，然后重新拉取。'); const savedByName=new Map((state.editingEndpointId?state.endpoints.find(item=>item.id===state.editingEndpointId)?.models||[]:[]).map(model=>[model.name,model])); state.discoveredEndpointModels=discovered.map(model=>{ const name=model.name||model.id, saved=savedByName.get(name); return {name,id:model.id||name,label:saved?.label||'',enabled:saved?Boolean(saved.enabled):true,supports_vision:saved?Boolean(saved.supports_vision):Boolean(model.supports_vision)}; }); state.verifiedEndpointBaseUrl=baseUrl; state.verifiedEndpointApiKey=apiKey; state.endpointModelQuery=''; $('#endpointModelSearch').value=''; state.endpointDirty=true; renderEndpointModels(); $('#endpointEditorMessage').textContent=`已拉取 ${state.discoveredEndpointModels.length} 个模型；勾选后点击“保存端点与勾选”才会进入全站模型下拉列表。`; } finally { button.disabled=false; button.textContent='拉取模型'; } }
  async function saveEndpoint() { const baseUrl=$('#endpointBaseUrl').value.trim(); if(!baseUrl) throw new Error('请填写 Base URL'); if(!state.discoveredEndpointModels.length) throw new Error('请先成功拉取模型列表，再保存端点'); if(!endpointConfigurationIsVerified()) throw new Error('端点信息有变化，请重新拉取模型后再保存'); if(!endpointSelectedCount()) throw new Error('请至少勾选一个模型，再保存端点'); const buttons=[$('#saveEndpointTop'),$('#saveEndpointBottom')]; buttons.forEach(button=>{ button.disabled=true; button.textContent='正在保存…'; }); try { const endpoint=await api('/api/model-endpoints',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint_id:state.editingEndpointId,label:$('#endpointLabel').value.trim(),provider:$('#endpointProvider').value,base_url:baseUrl,api_key:$('#endpointApiKey').value})}); const models=state.discoveredEndpointModels.map(model=>({name:model.name,label:model.label||'',enabled:Boolean(model.enabled),supports_vision:Boolean(model.supports_vision)})); const saved=await api(`/api/model-endpoints/${encodeURIComponent(endpoint.id)}/models`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({models})}); $('#endpointApiKey').value=''; state.verifiedEndpointBaseUrl=endpoint.base_url; state.verifiedEndpointApiKey=''; state.editingEndpointId=endpoint.id; mergeEndpointModels(saved.models||[]); state.endpointDirty=false; $('#endpointEditorMessage').textContent=`已保存 ${endpoint.label || '模型服务'} 和 ${endpointSelectedCount()} 个启用模型。API Key 输入框已清空。`; await loadEndpoints(); const current=state.endpoints.find(item=>item.id===endpoint.id); if(current) mergeEndpointModels(current.models||[]); renderEndpointModels(); } finally { updateEndpointSaveButtons(); } }
  async function deleteEndpoint(endpointId) { if(!confirm('确定删除这个模型服务端点吗？全站模型下拉列表会移除它启用的模型。')) return; await api(`/api/model-endpoints/${encodeURIComponent(endpointId)}`,{method:'DELETE'}); if(state.editingEndpointId===endpointId) clearEndpointForm(); $('#endpointEditorMessage').textContent='模型服务端点已删除。'; await loadEndpoints(); }
  async function loadCatalogCounts() { const [loras,models]=await Promise.all([api('/api/windows-loras/status'),api('/api/windows-models/status')]); setRemoteTabCount('loras',loras.count||0); setRemoteTabCount('models',models.count||0); }
  async function ensureRemoteViewData(view) { if(view==='tasks') return; if(view==='loras'&&!state.loraLoaded) await loadLoras(); if(view==='models'&&!state.modelLoaded) await loadModels(); }
  function copyPlainText(text, btn) {
    if(!text) return;
    navigator.clipboard.writeText(text).catch(()=>{ const ta=document.createElement('textarea'); ta.value=text; ta.style.position='fixed'; ta.style.opacity='0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); });
    if(btn) { const prev=btn.textContent; btn.textContent='已复制'; btn.dataset.copied='true'; setTimeout(()=>{ if(btn.isConnected){ btn.textContent=prev; delete btn.dataset.copied; } },1100); }
  }
  function renderPreviewStage() {
    const item=state.previewAsset, urls=item?.preview_urls||[];
    const idx=Math.min(Math.max(state.previewIndex,0),Math.max(0,urls.length-1));
    state.previewIndex=idx;
    const gallery=$('#remotePreviewGallery'), thumbs=$('#remotePreviewThumbs'), info=$('#remotePreviewStageInfo'), orig=$('#remotePreviewOriginal');
    if(urls.length) {
      const currentUrl=urls[idx];
      gallery.innerHTML=`<a class="remote-preview-stage-link" href="${escapeHtml(currentUrl)}" target="_blank" rel="noreferrer" title="在新窗口打开原图"><img src="${escapeHtml(currentUrl)}" alt="${escapeHtml(item.name)} 预览 ${idx+1}"></a>`;
      info.textContent=`${urls.length>1?`第 ${idx+1} / ${urls.length} 张 · `:''}${item.preview_relative_paths?.[idx]||item.relative_path||''}`;
      orig.href=currentUrl; orig.hidden=false;
    } else {
      gallery.innerHTML='<div class="remote-preview-stage-empty"><span>暂无本地预览图</span><small>可在右侧查看并复制模型与触发词数据</small></div>';
      info.textContent=item?.relative_path||'';
      orig.hidden=true;
    }
    if(urls.length>1) {
      thumbs.hidden=false;
      thumbs.innerHTML=urls.map((url,i)=>`<button type="button" class="remote-preview-thumb${i===idx?' is-active':''}" data-preview-idx="${i}" aria-label="查看第 ${i+1} 张"><img src="${escapeHtml(url)}" alt=""></button>`).join('');
    } else {
      thumbs.hidden=true;
      thumbs.innerHTML='';
    }
  }
  function openAssetPreviews(item,kind) {
    const dialog=$('#remotePreviewDialog');
    if(!item) return;
    state.previewAsset=item; state.previewKind=kind; state.previewIndex=0;
    const isLora=kind==='lora', meta=item.metadata||{}, triggers=(item.trigger_words||[]).filter(Boolean), tags=(item.tags||[]).map(tag=>window.displayCanonicalTag?.(tag)||tag);
    const modDate=(meta.modified_at||item.modified_at||'').slice(0,10);
    $('#remotePreviewKicker').textContent=isLora?'LORA INSPECTOR':'MODEL INSPECTOR';
    $('#remotePreviewTitle').textContent=item.name;
    $('#remotePreviewMeta').textContent=[meta.civitai_version_name||'', item.relative_path].filter(Boolean).join(' · ');
    renderPreviewStage();
    const specs=[];
    if(isLora) {
      specs.push(['适用底模', item.base_model||item.model_family||'未标注']);
      specs.push(['文件大小', item.size_bytes?formatModelSize(item.size_bytes):'未知']);
      specs.push(['更新日期', modDate||'未知']);
      specs.push(['ComfyUI 可见', meta.comfyui_visible===false?'否':'已就绪']);
      if(meta.civitai_model_id) specs.push(['Civitai ID', `${meta.civitai_model_id}${meta.civitai_version_id?` / v${meta.civitai_version_id}`:''}`]);
      if(item.sha256) specs.push(['SHA256', String(item.sha256).slice(0,12)]);
    } else {
      specs.push(['资产类型', modelTypeLabels[item.asset_type]||item.asset_type||'未分类']);
      specs.push(['模型族', item.model_family||'未标注']);
      specs.push(['文件大小', item.size_bytes?formatModelSize(item.size_bytes):'未知']);
      specs.push(['更新日期', modDate||'未知']);
      if(item.root_id) specs.push(['目录源', item.root_id]);
      if(item.sha256) specs.push(['SHA256', String(item.sha256).slice(0,12)]);
    }
    const specsHtml=`<section class="rp-section"><div class="rp-section-head"><h4>基础参数</h4></div><dl class="rp-spec-grid">${specs.map(([k,v])=>`<div><dt>${escapeHtml(k)}</dt><dd data-i18n-ignore title="${escapeHtml(v)}">${escapeHtml(v)}</dd></div>`).join('')}</dl></section>`;
    const triggersHtml=isLora?`<section class="rp-section"><div class="rp-section-head"><h4>触发词${triggers.length?` (${triggers.length})`:''}</h4>${triggers.length?'<button type="button" class="rp-mini-btn" data-rp-copy-all-triggers>复制全部</button>':''}</div>${triggers.length?`<div class="rp-chip-list">${triggers.map(word=>`<button type="button" class="rp-trigger-pill" data-rp-copy-text="${escapeHtml(word)}" title="点击复制" data-i18n-ignore>${escapeHtml(word)}</button>`).join('')}</div>`:'<p class="rp-muted">此 LoRA 未声明固定触发词，挂载后可直接生图。</p>'}</section>`:'';
    const tagsHtml=tags.length?`<section class="rp-section"><div class="rp-section-head"><h4>标签 (${tags.length})</h4></div><div class="rp-chip-list">${tags.map(tag=>`<span class="rp-tag-pill">${escapeHtml(tag)}</span>`).join('')}</div></section>`:'';
    const notesHtml=item.notes?`<section class="rp-section"><div class="rp-section-head"><h4>说明与备注</h4></div><p class="rp-notes">${escapeHtml(item.notes)}</p></section>`:'';
    const fileHtml=`<section class="rp-section"><div class="rp-section-head"><h4>文件路径</h4><button type="button" class="rp-mini-btn" data-rp-copy-text="${escapeHtml(item.relative_path||'')}">复制路径</button></div><code class="rp-path-box" data-i18n-ignore>${escapeHtml(item.relative_path||'')}</code>${meta.metadata_sidecar_name?`<p class="rp-sidecar-note" data-i18n-ignore>元数据文件：${escapeHtml(meta.metadata_sidecar_name)}</p>`:''}</section>`;
    $('#remotePreviewInspectorBody').innerHTML=specsHtml+triggersHtml+tagsHtml+notesHtml+fileHtml;
    const footActions=[];
    if(isLora) footActions.push(`<button type="button" class="rp-primary-btn" data-rp-add-workbench="${escapeHtml(item.lora_id)}">+ 挂到创作台</button>`);
    if(item.source_url) footActions.push(`<a class="rp-secondary-btn" href="${escapeHtml(item.source_url)}" target="_blank" rel="noreferrer">查看 Civitai ↗</a>`);
    $('#remotePreviewInspectorFoot').innerHTML=footActions.join('');
    dialog.showModal();
  }
  function openLoraPreviews(loraId) { openAssetPreviews(state.catalog.find(value=>value.lora_id===loraId),'lora'); }
  function openModelPreviews(assetId) { openAssetPreviews(state.modelsCatalog.find(value=>value.asset_id===assetId),'model'); }
  function payload(card,node) { return {label:card.querySelector('[data-node-field="label"]').value.trim(),role:node.role,host:card.querySelector('[data-node-field="host"]').value.trim(),smb_mount:card.querySelector('[data-node-field="smb_mount"]').value.trim()||(card.querySelector('[data-node-field="smb_share"]').value.trim()?'/Volumes/'+card.querySelector('[data-node-field="smb_share"]').value.trim():''),smb_share:card.querySelector('[data-node-field="smb_share"]').value.trim(),enabled:card.querySelector('[data-node-field="enabled"]').checked,capabilities:node.capabilities||[],notes:''}; }
  function renderDiagnostic(card,result) { const message=card.querySelector('[data-remote-message]'),badge=card.querySelector('[data-remote-state]'),version=card.querySelector('[data-remote-worker-version]'),compatibility=result.worker_compatibility||{},compatibilityState=compatibility.state||'not_checked'; badge.textContent=compatibilityState==='incompatible'?'Worker 需要更新':result.worker_ready?'已收到设备信息 · 正在确认在线状态':remoteStateLabels[result.state]||'状态待确认'; badge.className=`remote-state ${compatibilityState==='incompatible'?'incompatible':result.state}`; message.textContent=compatibilityState==='incompatible'?'共享目录连接正常，但当前 Worker 无法与本版通信。更新 Worker 后请重新检查。':result.worker_ready?`上次设备检查：Python / ${result.worker_status?.python||'未知'} · 设备 / ${result.worker_status?.hostname||'未知'}`:result.state==='ready'?'任务目录已就绪，等 Worker 自动报告状态。':result.state==='mount_missing'?'Mac 还看不到这个 SMB 目录。请先在 Finder 连接服务器并挂载。':result.state==='mount_ready_bridge_unprepared'?'SMB 已挂载；可以建立五个交付目录。':result.state==='bridge_read_only'?'共享目录当前不可写，请检查 Windows 共享权限。':result.state==='not_configured'?'尚未填写主机地址和 SMB 挂载路径。':'当前状态需要进一步检查。'; version.className=`remote-worker-compatibility ${compatibilityState}`; version.textContent=compatibility.message||'Worker 版本尚未检查。'; }
  async function diagnoseNode(card,nodeId) { const message=card.querySelector('[data-remote-message]'),badge=card.querySelector('[data-remote-state]'); badge.textContent='正在检查'; badge.className='remote-state'; message.textContent='正在检查共享目录与 Windows Worker 状态…'; try { const result=await api(`/api/remote-nodes/${encodeURIComponent(nodeId)}/diagnostics`,{signal:AbortSignal.timeout(15000)}); renderDiagnostic(card,result); return result; } catch(error) { badge.textContent='暂时无法检查'; badge.className='remote-state failed'; message.textContent=`暂时无法检查设备：${['TimeoutError','AbortError'].includes(error.name)?'检查超时，请确认共享目录可访问后重试。':error.message}`; return null; } }
  async function diagnoseSavedNodes() { await Promise.all(state.nodes.map(node=>{ const card=[...document.querySelectorAll('[data-remote-node]')].find(item=>item.dataset.remoteNode===node.node_id); return card?diagnoseNode(card,node.node_id):Promise.resolve(null); })); }
  async function act(card,action) {
    const nodeId=card.dataset.remoteNode,node=combinedNodes().find(item=>item.node_id===nodeId);
    if(action==='connect') {
      const result=await api(`/api/remote-nodes/${encodeURIComponent(nodeId)}/connect`,{method:'POST',signal:AbortSignal.timeout(10000)});
      return {tone:'warning',text:result.message+' 登录后请点击检查连接。'};
    }
    if(action==='save') {
      const saved=await api(`/api/remote-nodes/${encodeURIComponent(nodeId)}`,{method:'PUT',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/json'},body:JSON.stringify(payload(card,node))});
      state.nodes=state.nodes.filter(item=>item.node_id!==nodeId).concat(saved);
      const result=await diagnoseNode(card,nodeId);
      return {tone:result?'success':'warning',text:result?'设备信息已保存。连接检查结果见下方。':'设备信息已保存，但连接检查未完成，请重试检查。'};
    }
    if(action==='diagnose') {
      const result=await diagnoseNode(card,nodeId);
      if(!result) return {tone:'error',text:'检查未完成。请查看下方原因，然后重新检查。'};
      const ready=result.state==='ready'&&result.worker_compatibility?.state!=='incompatible';
      return {tone:ready?'success':'warning',text:ready?'检查完成：共享目录可读写。Worker 状态见下方。':'检查完成：设备仍需处理，请按下方说明操作。'};
    }
    if(action==='prepare') {
      if(!confirm('确认在已挂载的 SMB 目录中建立 prompt-hub/outbox、inbox、processing、completed、failed 五个文件夹？')) return {tone:'warning',text:'已取消，没有创建文件夹。'};
      const result=await api(`/api/remote-nodes/${encodeURIComponent(nodeId)}/prepare`,{method:'POST',signal:AbortSignal.timeout(15000)});
      renderDiagnostic(card,result);
      return {tone:result.state==='ready'?'success':'warning',text:result.state==='ready'?'任务文件夹已就绪。已有目录保留，不会清空任务或重复创建。':'文件夹操作已返回，但共享目录尚未就绪，请检查下方状态。'};
    }
    throw new Error('未知设备操作');
  }
  async function runNodeAction(card,button) {
    if(card.dataset.actionBusy==='true') return;
    const action=button.dataset.remoteAction;
    let feedback=card.querySelector('[data-remote-action-feedback]');
    if(!feedback) {
      feedback=document.createElement('div');
      feedback.className='remote-action-feedback';
      feedback.setAttribute('data-remote-action-feedback','');
      feedback.setAttribute('role','status');
      feedback.setAttribute('aria-live','polite');
      feedback.setAttribute('aria-atomic','true');
      card.querySelector('.remote-actions').after(feedback);
    }
    const controls=[...card.querySelectorAll('[data-remote-action], [data-node-field]')];
    const disabled=controls.map(control=>control.disabled),label=button.textContent;
    card.dataset.actionBusy='true';
    controls.forEach(control=>control.disabled=true);
    button.setAttribute('aria-busy','true');
    button.textContent={save:'正在保存…',diagnose:'正在检查…',prepare:'正在准备…',connect:'正在连接…'}[action];
    feedback.hidden=false;
    feedback.dataset.tone='busy';
    feedback.textContent={save:'正在保存设备信息，请稍候…',diagnose:'正在检查共享目录与 Worker 状态，请稍候…',prepare:'正在准备任务文件夹，请确认系统提示…',connect:'正在打开系统连接窗口…'}[action];
    try {
      const result=await act(card,action);
      feedback.dataset.tone=result.tone;
      feedback.textContent=`${result.text} · ${new Date().toLocaleTimeString()}`;
    } catch(error) {
      feedback.dataset.tone='error';
      const detail=['TimeoutError','AbortError'].includes(error.name)?'等待响应超时。操作可能已在后台完成，请先检查状态再重试。':error.message;
      feedback.textContent=`操作未确认完成：${detail} · ${new Date().toLocaleTimeString()}`;
    } finally {
      delete card.dataset.actionBusy;
      controls.forEach((control,index)=>control.disabled=disabled[index]);
      button.removeAttribute('aria-busy');
      button.textContent=label;
    }
  }
  function applyUsageMode() {
    if(!window.isPromptHubLocal) return;
    const page=$('#remotePage');
    const usageMode=document.documentElement.dataset.usageMode;
    const manager=usageMode==='linux_local' ? 'deploy/linux 安装脚本' : 'Windows 启动器';
    const localHost=usageMode==='linux_local' ? '本机 Linux' : '本机 Windows';
    document.querySelector('[data-view="remote"]').textContent='设备连接';
    page.querySelector('h1').textContent='设备连接';
    page.querySelector('.remote-tasks-head .section-label').textContent='本机计算任务';
    page.querySelectorAll('#remoteNodeGrid .remote-form,#remoteNodeGrid .remote-actions').forEach(element=>element.hidden=true);
    page.querySelectorAll('[data-remote-node]').forEach(card=>{
      card.querySelector('h2').textContent=localHost;
      card.querySelector('.section-label').textContent='本机计算服务';
      card.querySelector('[data-remote-worker-version]').textContent=`本机服务由 ${manager} 管理，无需另外打开 Worker。`;
      card.querySelector('[data-remote-message]').textContent='本机模式无需配对其他设备。Worker 与本机服务一同运行；请在 worker-config.json 中填写本机 ComfyUI 地址。';
    });
    page.dataset.usageMode=usageMode;
  }
  function renderLiveConnection(card,summary) {
    const badge=card.querySelector('[data-remote-state]');
    badge.textContent=summary.label;
    badge.className=`remote-state ${summary.can_compute?'ready':'failed'}`;
    const age=summary.heartbeat_age_seconds;
    card.querySelector('[data-remote-message]').textContent=summary.detail+
      (age==null?'':` · 心跳 ${age} 秒前`);
  }
  let liveConnectionBusy=false;
  async function refreshLiveConnections() {
    if(liveConnectionBusy) return;
    liveConnectionBusy=true;
    try {
      await Promise.all([...document.querySelectorAll('[data-remote-node]')].map(async card=>{
        try {
          const summary=await api(`/api/desktop/connection?node_id=${encodeURIComponent(card.dataset.remoteNode)}`,{signal:AbortSignal.timeout(4000)});
          renderLiveConnection(card,summary);
        } catch(error) {
          renderLiveConnection(card,{label:'连接状态暂时无法确认',detail:'实时检查失败，请检查本机服务与共享目录。',can_compute:false});
        }
      }));
    } finally { liveConnectionBusy=false; }
  }
  async function ensure(route={}) { setRemoteView(route.tab||'tasks',{syncRoute:false}); if(remoteInit) return remoteInit; remoteInit=(async()=>{ applyUsageMode(); if(!state.nodesLoaded) await loadNodes(); applyUsageMode(); await Promise.all([window.isPromptHubLocal?Promise.resolve():diagnoseSavedNodes(),loadCatalogCounts(),loadTasks(),state.endpointDirty?Promise.resolve():loadEndpoints(),refreshLiveConnections()]); })(); try { await remoteInit; } finally { remoteInit=null; } }
  window.addEventListener('prompt-hub-pairing-saved',()=>loadNodes().then(diagnoseSavedNodes).catch(console.error));
  $('#remoteSectionTabs').addEventListener('click',event=>{ const tab=event.target.closest('[data-remote-view]'); if(tab) setRemoteView(tab.dataset.remoteView); });
  $('#remoteSectionTabs').addEventListener('keydown',event=>{ if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return; const tabs=[...document.querySelectorAll('[data-remote-view]')],current=tabs.indexOf(event.target.closest('[data-remote-view]')); if(current<0) return; event.preventDefault(); const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(current+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length; setRemoteView(tabs[next].dataset.remoteView,{focus:true}); });
  $('#remoteNodeGrid').addEventListener('click',event=>{ const button=event.target.closest('[data-remote-action]'); if(!button) return; runNodeAction(button.closest('[data-remote-node]'),button); });
  $('#remoteNodeGrid').addEventListener('input',event=>{ if(event.target.matches('[data-node-field="label"]')) { window.setPromptHubDeviceName?.(event.target.value); renderTasks(); } });
  $('#remoteLoraSearch').addEventListener('submit',event=>{ event.preventDefault(); state.loraQuery=$('#remoteLoraQuery').value.trim(); renderLoras(true); });
  $('#remoteLoraTree').addEventListener('click',event=>{ const toggle=event.target.closest('[data-lora-tree-toggle]'); if(toggle) { const key=toggle.dataset.loraTreeToggle; if(state.collapsedLoraRoots.has(key)) state.collapsedLoraRoots.delete(key); else state.collapsedLoraRoots.add(key); renderLoraTree(); return; } const filter=event.target.closest('[data-lora-root]'); if(!filter) return; state.loraRoot=filter.dataset.loraRoot||''; state.loraCategory=filter.dataset.loraCategory||''; if(state.loraRoot) state.collapsedLoraRoots.delete(state.loraRoot); renderLoras(true); });
  $('#remoteLoraPagination').addEventListener('click',event=>{ const button=event.target.closest('[data-lora-page]'); if(!button) return; state.loraPage+=button.dataset.loraPage==='next'?1:-1; renderLoras(); });
  $('#remoteLoraGrid').addEventListener('click',event=>{
    const add=event.target.closest('[data-lora-add-workbench]');
    if(add) {
      const item=state.catalog.find(row=>row.lora_id===add.dataset.loraAddWorkbench);
      if(item&&window.SodaWorkbench?.addLoraToWorkbench) window.SodaWorkbench.addLoraToWorkbench(item);
      return;
    }
    const copy=event.target.closest('[data-lora-copy-trigger]');
    if(copy) {
      const item=state.catalog.find(row=>row.lora_id===copy.dataset.loraCopyTrigger);
      const text=(item?.trigger_words||[]).join(', ');
      if(text) navigator.clipboard.writeText(text).then(()=>{ const prev=copy.textContent; copy.textContent='已复制'; setTimeout(()=>{ copy.textContent=prev; },1200); }).catch(()=>{});
      return;
    }
    const button=event.target.closest('[data-lora-preview]');
    if(button) openLoraPreviews(button.dataset.loraPreview);
  });
  $('#remoteModelGrid').addEventListener('click',event=>{ const button=event.target.closest('[data-model-preview]'); if(button) openModelPreviews(button.dataset.modelPreview); });
  $('#remoteLoraViewSwitch')?.addEventListener('click',event=>{ const btn=event.target.closest('[data-lora-layout]'); if(btn) applyLoraLayout(btn.dataset.loraLayout); });
  $('#remotePreviewClose').addEventListener('click',()=>$('#remotePreviewDialog').close());
  $('#remotePreviewDialog').addEventListener('click',event=>{
    if(event.target===$('#remotePreviewDialog')) { $('#remotePreviewDialog').close(); return; }
    const thumb=event.target.closest('[data-preview-idx]');
    if(thumb) { state.previewIndex=Number(thumb.dataset.previewIdx)||0; renderPreviewStage(); return; }
    const copyAll=event.target.closest('[data-rp-copy-all-triggers]');
    if(copyAll) { copyPlainText((state.previewAsset?.trigger_words||[]).filter(Boolean).join(', '), copyAll); return; }
    const copyOne=event.target.closest('[data-rp-copy-text]');
    if(copyOne) { copyPlainText(copyOne.dataset.rpCopyText||'', copyOne); return; }
    const addBtn=event.target.closest('[data-rp-add-workbench]');
    if(addBtn&&state.previewAsset&&window.SodaWorkbench?.addLoraToWorkbench) {
      window.SodaWorkbench.addLoraToWorkbench(state.previewAsset);
      $('#remotePreviewDialog').close();
    }
  });
  function clearLoraFilters() { state.loraQuery=''; state.loraRoot=''; state.loraCategory=''; $('#remoteLoraQuery').value=''; renderLoras(true); }
  $('#remoteLoraClear').addEventListener('click',clearLoraFilters);
  $('#remoteLoraResetPath').addEventListener('click',clearLoraFilters);
  async function submitCatalog(syncPath, tracker) {
    // Only a preflight conflict with Retry-After guarantees nothing was enqueued.
    for (let attempt = 0; ; attempt++) {
      try {
        return await api(syncPath, {method: 'POST'});
      } catch (error) {
        if (attempt >= 4 || !(error.retryAfter > 0 && error.retryAfter <= 2)) throw error;
        tracker?.update({detail: '正在等待计算设备就绪…', percent: 15});
        await new Promise(resolve => setTimeout(resolve, error.retryAfter * 1000));
      }
    }
  }
  async function syncCatalogLive(kind, button) {
    const isLora = kind === 'loras';
    const title = isLora ? '同步 LoRA 清单' : '同步底模清单';
    const syncPath = isLora ? '/api/remote-nodes/compute-5060ti/lora-catalog/sync' : '/api/remote-nodes/compute-5060ti/model-catalog/sync';
    const importSuffix = isLora ? 'import-lora-catalog' : 'import-model-catalog';
    const tracker = window.SodaActivity?.start({title, detail: '正在请求同步清单…', percent: 15});
    async function reloadCatalog() {
      if (!isLora) return loadModels($('#remoteModelQuery').value.trim());
      if (state.loraLoading) await state.loraLoading;
      const catalog = await loadLoras($('#remoteLoraQuery').value.trim());
      if (!catalog) throw new Error($('#remoteLoraStatus').textContent);
    }
    button.disabled = true;
    try {
      const created = await submitCatalog(syncPath, tracker);
      const taskId = created?.task_id;
      if (!taskId) {
        throw new Error('同步未返回任务编号，请检查设备连接。');
      }
      tracker?.update({detail: '正在扫描目录，不复制模型文件…', percent: 40});
      const deadline = Date.now() + 75000;
      let readyTask = null;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 1200));
        const task = await api('/api/remote-nodes/compute-5060ti/tasks/'+encodeURIComponent(taskId)).catch(() => null);
        const found = task?.summary;
        if (!found) continue;
        if (['failed','canceled'].includes(found.result_status) || found.status === 'dismissed') {
          throw new Error(found.error || '同步任务失败、取消或已忽略');
        } else if (found.status === 'running') {
          tracker?.update({detail: '正在读取目录与示例图元数据…', percent: 62});
        } else if (found.status === 'returned' || found.status === 'completed') {
          readyTask = found;
          break;
        } else if (found.status === 'failed' || found.status === 'canceled') {
          throw new Error(found.error || '同步任务失败或被取消');
        }
      }
      if (!readyTask) {
        tracker?.fail('等待清单回传超时，请到设备任务中检查并接收结果。');
        return;
      }
      tracker?.update({detail: '正在自动导入最新清单并刷新列表…', percent: 85});
      let countText = '';
      if (readyTask.status === 'returned') {
        const imported = await api(`/api/remote-nodes/compute-5060ti/tasks/${encodeURIComponent(taskId)}/${importSuffix}`, {method: 'POST'});
        countText = `${imported.count || 0} 个${isLora ? ' LoRA' : '模型'}`;
      }
      await reloadCatalog();
      await loadTasks().catch(() => {});
      tracker?.done(countText ? `已同步并更新 ${countText}` : '清单已同步并刷新');
    } catch (error) {
      tracker?.fail(error.message || '同步失败');
    } finally {
      button.disabled = false;
    }
  }
  $('#remoteLoraSync').addEventListener('click', event => { void syncCatalogLive('loras', event.currentTarget); });
  $('#remoteModelSearch').addEventListener('submit',event=>{ event.preventDefault(); state.modelQuery=$('#remoteModelQuery').value.trim(); renderModels(true); });
  $('#remoteModelTree').addEventListener('click',event=>{ const toggle=event.target.closest('[data-model-tree-toggle]'); if(toggle) { const key=toggle.dataset.modelTreeToggle; if(state.collapsedModelTypes.has(key)) state.collapsedModelTypes.delete(key); else state.collapsedModelTypes.add(key); renderModelTree(); return; } const filter=event.target.closest('[data-model-type]'); if(!filter) return; state.modelType=filter.dataset.modelType||''; state.modelFolder=filter.dataset.modelFolder||''; if(state.modelType) state.collapsedModelTypes.delete(state.modelType); renderModels(true); });
  $('#remoteModelPagination').addEventListener('click',event=>{ const button=event.target.closest('[data-model-page]'); if(!button) return; state.modelPage+=button.dataset.modelPage==='next'?1:-1; renderModels(); });
  function clearModelFilters() { state.modelQuery=''; state.modelType=''; state.modelFolder=''; $('#remoteModelQuery').value=''; renderModels(true); }
  $('#remoteModelClear').addEventListener('click',clearModelFilters);
  $('#remoteModelResetPath').addEventListener('click',clearModelFilters);
  $('#remoteModelSync').addEventListener('click', event => { void syncCatalogLive('models', event.currentTarget); });
  $('#remoteEndpointPresets').addEventListener('click',event=>{ const button=event.target.closest('[data-endpoint-preset]'); if(!button) return; clearEndpointForm(); $('#endpointProvider').value=button.dataset.endpointPreset; $('#endpointLabel').value=button.dataset.label; $('#endpointBaseUrl').value=button.dataset.baseUrl; document.querySelectorAll('[data-endpoint-preset]').forEach(item=>item.classList.toggle('active',item===button)); $('#endpointEditorMessage').textContent='已填入预设值；保存前可继续修改，点击拉取模型不会直接保存。'; updateEndpointSaveButtons(); });
  ['#endpointBaseUrl','#endpointApiKey'].forEach(selector=>$(selector).addEventListener('input',()=>{ updateEndpointSaveButtons(); if(state.discoveredEndpointModels.length&&!endpointConfigurationIsVerified()) $('#endpointEditorMessage').textContent='端点信息有变化，请重新拉取模型；当前列表会保留到拉取成功。'; }));
  $('#captionAssistSave').addEventListener('click',()=>saveCaptionAssist($('#captionAssistModel').value));
  $('#captionAssistClear').addEventListener('click',()=>saveCaptionAssist(''));
  $('#discoverEndpointModels').addEventListener('click',()=>discoverEndpointModels().catch(error=>{ $('#endpointEditorMessage').textContent=`拉取失败：${error.message}`; }));
  $('#endpointModelToolbar').addEventListener('click',event=>{ const button=event.target.closest('[data-endpoint-model-select]'); if(!button) return; const enabled=button.dataset.endpointModelSelect==='all'; state.discoveredEndpointModels.filter(endpointMatchesQuery).forEach(model=>{ model.enabled=enabled; }); markEndpointDirty(enabled?'已勾选当前列表中的模型，尚未保存。':'已取消当前列表中的模型，尚未保存。'); renderEndpointModels(); });
  $('#endpointModelSearch').addEventListener('input',event=>{ state.endpointModelQuery=event.target.value; renderEndpointModels(); });
  $('#endpointDiscoveredModels').addEventListener('change',event=>{ const enabled=event.target.closest('[data-endpoint-model-enabled]'); if(enabled) { updateEndpointModel(enabled.dataset.endpointModelEnabled,{enabled:enabled.checked}); return; } const vision=event.target.closest('[data-endpoint-model-vision]'); if(vision) updateEndpointModel(vision.dataset.endpointModelVision,{supports_vision:vision.checked}); });
  $('#endpointDiscoveredModels').addEventListener('input',event=>{ const label=event.target.closest('[data-endpoint-model-label]'); if(label) updateEndpointModel(label.dataset.endpointModelLabel,{label:label.value.trim()}); });
  $('#saveEndpointTop').addEventListener('click',()=>saveEndpoint().catch(error=>{ $('#endpointEditorMessage').textContent=`保存失败：${error.message}`; }));
  $('#saveEndpointBottom').addEventListener('click',()=>saveEndpoint().catch(error=>{ $('#endpointEditorMessage').textContent=`保存失败：${error.message}`; }));
  $('#newEndpoint').addEventListener('click',()=>{ clearEndpointForm(); $('#endpointEditorMessage').textContent='正在新增服务。填写 Base URL 后拉取模型，保存不会动到已有的服务。'; updateEndpointSaveButtons(); });
  $('#cancelEndpointEdit').addEventListener('click',()=>{ clearEndpointForm(); $('#endpointEditorMessage').textContent='已取消编辑。'; });
  $('#endpointList').addEventListener('click',event=>{ const edit=event.target.closest('[data-edit-endpoint]'); if(edit) { editEndpoint(edit.dataset.editEndpoint); return; } const remove=event.target.closest('[data-delete-endpoint]'); if(remove) deleteEndpoint(remove.dataset.deleteEndpoint).catch(error=>{ $('#endpointEditorMessage').textContent=`删除失败：${error.message}`; }); });
  $('#remoteTaskRefresh').addEventListener('click',()=>loadTasks().catch(console.error));
  $('#remoteDismissReturned').addEventListener('click',async event=>{ const returned=state.tasks.filter(item=>item.status==='returned'&&item.result_status==='completed'); if(!returned.length) return; if(!confirm(`忽略 ${returned.length} 条等待接收的旧记录？这不会导入图片或清单，只会把记录移入历史；Windows 返回的原文件仍会保留。`)) return; const button=event.currentTarget,originalLabel=button.textContent; button.disabled=true; button.textContent='正在批量忽略…'; let dismissed=0,failed=0; for(const item of returned) { try { await api(`/api/remote-nodes/${encodeURIComponent(item.node_id)}/tasks/${encodeURIComponent(item.task_id)}/dismiss`,{method:'POST'}); dismissed+=1; } catch(error) { failed+=1; } } await loadTasks(); alert(failed?`已忽略 ${dismissed} 条，另有 ${failed} 条状态已变化或处理失败，请刷新后查看。`:`已忽略 ${dismissed} 条旧记录；没有导入结果，原文件仍保留。`); button.disabled=false; button.textContent=originalLabel; });
  $('#remoteCancelQueued').addEventListener('click',async event=>{ const queued=state.tasks.filter(item=>item.status==='queued'); if(!queued.length) return; if(!confirm(`取消 ${queued.length} 条仍在等待 Windows 领取的任务？正在执行和等待接收的任务不会受影响。`)) return; const button=event.currentTarget,originalLabel=button.textContent; button.disabled=true; button.textContent='正在批量取消…'; let canceled=0,failed=0; for(const item of queued) { try { await api(`/api/remote-nodes/${encodeURIComponent(item.node_id)}/tasks/${encodeURIComponent(item.task_id)}/cancel`,{method:'POST'}); canceled+=1; } catch(error) { failed+=1; } } await loadTasks(); alert(failed?`已取消 ${canceled} 条，另有 ${failed} 条状态已变化或取消失败，请刷新后查看。`:`已取消 ${canceled} 条等待中的任务。`); button.disabled=false; button.textContent=originalLabel; });
  $('#remoteTaskList').addEventListener('click',event=>{ const more=event.target.closest('#remoteTaskMore'); if(more) { state.showAllTasks=!state.showAllTasks; renderTasks(); return; } const button=event.target.closest('[data-task-action]'); if(!button) return; const action=button.dataset.taskAction, taskId=button.dataset.taskId, nodeId=button.dataset.taskNode, base=`/api/remote-nodes/${encodeURIComponent(nodeId)}/tasks/${encodeURIComponent(taskId)}`; if(action==='retry'&&!confirm(`重新投递失败任务 ${taskId}？旧失败记录会保留。`)) return; if(action==='cancel'&&!confirm(`取消任务 ${taskId}？已开始的 ComfyUI 任务会请求中断。`)) return; if(action==='dismiss'&&!confirm('忽略这条等待接收的旧记录？这不会导入图片或清单，只会把记录移入历史；Windows 返回的原文件仍会保留。')) return; const originalLabel=button.textContent; button.disabled=true; button.setAttribute('aria-busy','true'); button.textContent=taskBusyLabels[action]||'正在处理…'; const request=action==='integrity'?api(`${base}/integrity`):action==='import'?api(`/api/workflow-tasks/${encodeURIComponent(taskId)}/import-results`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({node_id:nodeId})}):action==='import-loras'?api(`${base}/import-lora-catalog`,{method:'POST'}):action==='import-models'?api(`${base}/import-model-catalog`,{method:'POST'}):api(`${base}/${action}`,{method:'POST'}); request.then(async result=>{ if(action==='integrity') alert(result.verified?`校验通过：${result.output_count} 个回传文件完整。`:`校验未通过：\n${(result.errors||[]).join('\n')}`); if(action==='import') { window.dispatchEvent(new CustomEvent('prompt-hub-results-imported',{detail:{project_id:result.project_id}})); alert(`已导入 ${result.image_count} 张图片${result.duplicates?`（${result.duplicates} 张已存在）`:''}${result.associated?'，并关联到原创作项目。':'。'}`); } if(action==='import-loras') { alert(`已导入 ${result.count} 个 LoRA 条目，其中 ${result.with_preview_count||0} 个带视觉参照，共 ${result.preview_count||0} 张；权重未复制。`); await loadLoras($('#remoteLoraQuery').value.trim()); } if(action==='import-models') { alert(`已导入 ${result.count} 个模型资产，其中 ${result.with_preview_count||0} 个带示例图，共 ${result.preview_count||0} 张；权重未复制。`); await loadModels($('#remoteModelQuery').value.trim()); } if(action==='dismiss') alert('已移入历史记录；没有导入结果，Windows 返回的原文件仍保留。'); return loadTasks(); }).catch(error=>alert(error.message)).finally(()=>{ button.disabled=false; button.removeAttribute('aria-busy'); button.textContent=originalLabel; }); });
  $('#remoteLoraReload').addEventListener('click',()=>loadLoras());
  $('#remoteLoraTranslate').addEventListener('click',translateLoraPage);
  $('#remoteLoraTranslateStop').addEventListener('click',()=>{
    $('#remoteLoraTranslateStop').disabled=true;
    state.loraTranslation?.abort(new Error('已停止后续翻译'));
  });
  window.addEventListener('tag-language-change',()=>{ if(state.loraLoaded) renderLoras(false); });
  window.ensureRemoteDevices=ensure;
  window.SodaRemoteCatalog={
    ensureLoras:()=>state.loraLoaded?Promise.resolve(state.catalog):loadLoras(),
    ensureModels:()=>state.modelLoaded?Promise.resolve(state.modelsCatalog):loadModels(),
    getLoras:()=>state.catalog,
    lorasLoaded:()=>state.loraLoaded,
    getModels:()=>state.modelsCatalog,
  };
  let loraHubTab='loras';
  const loraPanelHome=document.createComment('remote-loras-home');
  const modelPanelHome=document.createComment('remote-models-home');
  function restoreRemoteCatalogPanels() {
    const lp=$('#remoteLoraPanel'), mp=$('#remoteModelPanel');
    if(loraPanelHome.parentNode&&lp&&lp.parentNode!==loraPanelHome.parentNode) loraPanelHome.after(lp);
    if(modelPanelHome.parentNode&&mp&&mp.parentNode!==modelPanelHome.parentNode) modelPanelHome.after(mp);
  }
  function syncLoraHub(tab=loraHubTab) {
    loraHubTab=tab;
    const host=$('#loraHubCatalogHost'), desk=document.querySelector('#loraPage .lora-desk'), help=$('#loraProjectHelp');
    if(!host||!desk) return;
    const lp=$('#remoteLoraPanel'), mp=$('#remoteModelPanel');
    if(lp&&!loraPanelHome.parentNode) lp.before(loraPanelHome);
    if(mp&&!modelPanelHome.parentNode) mp.before(modelPanelHome);
    document.querySelectorAll('#loraHubTabs [data-lora-hub-tab]').forEach(btn=>btn.setAttribute('aria-selected',String(btn.dataset.loraHubTab===tab)));
    if(tab==='projects') {
      restoreRemoteCatalogPanels();
      host.hidden=true;
      desk.hidden=false;
      if(help) help.hidden=false;
      return;
    }
    desk.hidden=true;
    if(help) help.hidden=true;
    host.hidden=false;
    if(tab==='loras'&&lp) {
      if(mp&&mp.parentNode===host) modelPanelHome.after(mp);
      host.appendChild(lp);
      lp.hidden=false;
      window.SodaRemoteCatalog.ensureLoras().catch(()=>{});
    } else if(tab==='models'&&mp) {
      if(lp&&lp.parentNode===host) loraPanelHome.after(lp);
      host.appendChild(mp);
      mp.hidden=false;
      window.SodaRemoteCatalog.ensureModels().catch(()=>{});
    }
  }
  document.querySelector('#loraHubTabs')?.addEventListener('click',event=>{
    const btn=event.target.closest('[data-lora-hub-tab]');
    if(btn) syncLoraHub(btn.dataset.loraHubTab);
  });
  new MutationObserver(()=>{
    const view=document.body.dataset.appView;
    if(view==='lora') syncLoraHub(loraHubTab);
    else if(view==='remote') restoreRemoteCatalogPanels();
  }).observe(document.body,{attributes:true,attributeFilter:['data-app-view']});
  window.SodaLoraHub={open:tab=>syncLoraHub(tab)};
  setInterval(()=>{ if(!document.hidden && !$('#remotePage').hidden) refreshLiveConnections(); },5000);
})();
