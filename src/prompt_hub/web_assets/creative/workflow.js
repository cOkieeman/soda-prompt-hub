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
