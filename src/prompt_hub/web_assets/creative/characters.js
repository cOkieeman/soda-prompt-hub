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
