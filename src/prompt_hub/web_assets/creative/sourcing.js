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
