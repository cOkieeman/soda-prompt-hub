
(() => {
  const $ = selector => document.querySelector(selector), dialog = $('#pairingDialog');
  let step = 0, busy = false, saved = null, loaded = false, nodeId = 'compute-5060ti', returnFocus;
  const defaultCapabilities=['comfyui_generate','workflow_test','result_metadata','wd14_batch','embedding_batch','vlm_caption_batch','lora_catalog_snapshot','model_catalog_snapshot','lora_train','checkpoint_test'];
  async function api(path, options={}) {
    const response = await fetch(path, {...options, signal:AbortSignal.timeout(15000)});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail==='string'?data.detail:'操作未完成，请检查连接后重试。');
    return data;
  }
  function showStep(value) {
    step = value;
    dialog.querySelectorAll('[data-pairing-step]').forEach(el=>el.hidden=Number(el.dataset.pairingStep)!==step);
    dialog.querySelectorAll('.pairing-track li').forEach((el,index)=>{if(index===step)el.setAttribute('aria-current','step');else el.removeAttribute('aria-current');});
    $('#pairingBack').hidden=step===0;
    dialog.querySelector(`[data-pairing-step="${step}"] h3`)?.focus();
  }
  async function run(action) {
    if(busy)return;
    busy=true;
    const controls=[...dialog.querySelectorAll('button,input')];
    controls.forEach(el=>el.disabled=true);
    $('#pairingNotice').textContent='正在处理，请稍候…';
    try { await action(); }
    catch(error) { $('#pairingNotice').textContent=['TimeoutError','AbortError'].includes(error.name)?'请求超时。保存或目录创建可能已完成，请重新检查；不要反复提交。':error.message; }
    finally { busy=false;controls.forEach(el=>el.disabled=false); }
  }
  async function openGuide() {
    loaded=false;
    returnFocus=document.activeElement;dialog.showModal();showStep(0);
    await run(async()=>{
      const nodes=await api('/api/remote-nodes');
      saved=nodes.find(n=>n.node_id==='compute-5060ti')||nodes.find(n=>n.role==='compute_5060ti')||null;
      loaded=true;
      nodeId=saved?.node_id||'compute-5060ti';
      const share=saved?.smb_share||saved?.smb_mount?.split('/').at(-1)||'';
      $('#pairingUrl').value=saved?.host&&share?`smb://${saved.host}/${encodeURIComponent(share)}`:'';
      $('#pairingLabel').value=saved?.label||'';$('#pairingMount').value=saved?.smb_mount||'';
      $('#pairingEnabled').checked=saved?.enabled??true;
      $('#pairingExisting').textContent=saved?'正在编辑已有设备；只有点击保存才会更新，其他配置保留。':'新设备：先从 Windows Worker 复制连接地址。';
      $('#pairingNotice').textContent='准备好连接信息后继续；密码只在系统窗口输入。';
    });
  }
  function parseAddress(value) {
    if(!/^smb:\/\/[^/]+\/[^/]+$/i.test(value.trim()))throw new Error('连接地址只能包含主机和一个共享名称，不能包含子文件夹。');
    const url=new URL(value.trim());
    const share=decodeURIComponent(url.pathname.slice(1));
    if(url.protocol!=='smb:'||url.username||url.password||url.port||url.search||url.hash||! /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/.test(url.hostname)||!share||share==='.'||share==='..'||/[\/\\\x00]/.test(share)) throw new Error('请填写 smb://主机/共享名称，不要包含账号、密码或子文件夹。');
    return {host:url.hostname,smb_share:share};
  }
  async function verify() {
    showStep(2);$('#pairingDone').hidden=true;$('#pairingPrepare').hidden=true;
    $('#pairingChecks').textContent='正在读取实时状态…';
    const base=`/api/remote-nodes/${encodeURIComponent(nodeId)}`;
    const [diagnostic,summary]=await Promise.all([api(base+'/diagnostics'),api(base+'/connection')]);
    const checks=[['共享文件夹',diagnostic.mount_exists,'尚未挂载'],['任务目录读写',diagnostic.bridge_prepared&&diagnostic.bridge_writable,'需要准备或授权'],['Windows Worker',summary.worker_online,'等待实时心跳'],['ComfyUI',summary.can_compute,'尚未就绪']];
    $('#pairingChecks').replaceChildren(...checks.map(([name,ok,waiting])=>{const row=document.createElement('li'),label=document.createElement('span'),status=document.createElement('strong');label.textContent=name;status.textContent=ok?'已通过':waiting;row.dataset.ok=String(Boolean(ok));row.append(label,status);return row;}));
    $('#pairingPrepare').hidden=diagnostic.state!=='mount_ready_bridge_unprepared';
    const ready=checks.every(([,ok])=>ok);
    $('#pairingDone').hidden=!ready;
    $('#pairingAdvice').textContent=summary.detail;
    $('#pairingNotice').textContent=ready?'全部检查通过，可以开始使用。':`检查完成 · ${summary.label}。修复后点击重新检查。`;
  }
  $('#pairingOpen').addEventListener('click',openGuide);
  $('#pairingClose').addEventListener('click',()=>dialog.close());
  dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  dialog.addEventListener('close',()=>returnFocus?.focus());
  $('#pairingBack').addEventListener('click',()=>showStep(step-1));
  $('#pairingForm').addEventListener('submit',event=>{event.preventDefault();run(async()=>{
    if(!loaded)throw new Error('未能读取已有设备，暂不保存。请关闭并重新打开向导后重试。');
    const address=parseAddress($('#pairingUrl').value), mount=$('#pairingMount').value.trim()||`/Volumes/${address.smb_share}`;
    if(!mount.startsWith('/'))throw new Error('Mac 挂载路径需要以 / 开头。');
    const fields={label:$('#pairingLabel').value.trim()||'我的 Windows',role:'compute_5060ti',host:address.host,smb_share:address.smb_share,smb_mount:mount,enabled:$('#pairingEnabled').checked,capabilities:saved?.capabilities||defaultCapabilities,notes:saved?.notes||''};
    saved=await api(`/api/remote-nodes/${encodeURIComponent(nodeId)}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(fields)});
    window.dispatchEvent(new Event('prompt-hub-pairing-saved'));showStep(1);$('#pairingNotice').textContent='设备信息已保存，尚未确认连接。';
  });});
  $('#pairingConnect').addEventListener('click',()=>run(async()=>{const result=await api(`/api/remote-nodes/${encodeURIComponent(nodeId)}/connect`,{method:'POST'});$('#pairingNotice').textContent=result.message;}));
  $('#pairingVerify').addEventListener('click',()=>run(verify));
  $('#pairingRecheck').addEventListener('click',()=>run(verify));
  $('#pairingPrepare').addEventListener('click',()=>run(async()=>{await api(`/api/remote-nodes/${encodeURIComponent(nodeId)}/prepare`,{method:'POST'});await verify();}));
  $('#pairingDone').addEventListener('click',()=>dialog.close());
  $('#pairingUrl').addEventListener('input',()=>{$('#pairingMount').value='';$('#pairingNotice').textContent='连接地址已修改，挂载路径将按新共享名生成；自定义路径可在高级选项中填写。';});
  api('/api/desktop/connection').then(summary=>{ $('#pairingEntry').hidden=['windows_local','linux_local'].includes(summary.mode); }).catch(()=>{});
})();
