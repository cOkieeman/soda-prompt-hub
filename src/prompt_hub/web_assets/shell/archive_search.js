    async function loadOcWorlds() {
      const selectedWorld = $('#ocWorld').value;
      const worlds = await fetchJsonWithTimeout('/api/oc-manager/worlds');
      $('#ocWorld').innerHTML = '<option value="">全部世界</option>' + worlds.map(world => `<option data-i18n-ignore value="${escapeHtml(world.world_name)}">${escapeHtml(world.world_name)} · ${formatNumber(world.character_count)}</option>`).join('');
      if ([...$('#ocWorld').options].some(option => option.value === selectedWorld)) $('#ocWorld').value = selectedWorld;
    }

    function renderPromptPage() {
      const pageCount = Math.max(1, Math.ceil(archiveTotal / archivePageSize));
      archivePage = Math.min(Math.max(archivePage, 1), pageCount);
      $('#archivePagination').hidden = archiveTotal <= archivePageSize;
      $('#archivePageStatus').textContent = `第 ${archivePage} / ${pageCount} 页 · 每页 ${archivePageSize} 条`;
      $('#archivePreviousPage').disabled = archivePage <= 1;
      $('#archiveNextPage').disabled = archivePage >= pageCount;
      if (window.SodaPromptLibrary && currentMode === 'prompts') {
        window.SodaPromptLibrary.render(currentResults);
        return;
      }
      $('#results').innerHTML = currentResults.map((item, index) => `
        <article class="card ${item.favorite ? 'is-favorite' : ''}" data-result-index="${index}" style="animation-delay:${Math.min(index * 25, 250)}ms">
          ${visualMarkup(item)}
          <div class="card-meta">
            <span class="badge signal">${escapeHtml(kindLabels[item.kind] || '资料')}</span>
            <span class="badge">${escapeHtml(safetyLabels[item.safety] || '尚未分级')}</span>
            ${item.model_family ? `<span class="badge soft">${escapeHtml(modelFamilyLabels[item.model_family] || item.model_family)}</span>` : ''}
          </div>
          <h3>${escapeHtml(tagCardTitle(item))}</h3>
          <p class="content">${escapeHtml(tagCardContent(item))}</p>
          <div class="archive-add-tools"><select data-creative-slot aria-label="选择创作槽位"><option value="character">角色</option><option value="outfit">服装</option><option value="action">动作</option><option value="composition">构图</option><option value="scene">场景</option><option value="lighting">灯光</option><option value="style" ${item.kind === 'style' ? 'selected' : ''}>画风</option></select><button class="archive-add-button" data-creative-add>加入创作</button></div>
          ${personalMarkup(item)}
          <footer><span>${escapeHtml(item.source_name)} · ${escapeHtml(categoryLabels[item.category] || item.category || '未分类')}</span>${item.source_url ? `<a href="${escapeHtml(item.source_url)}" target="_blank" rel="noreferrer">查看来源 ↗</a>` : ''}</footer>
        </article>`).join('');
    }

    async function searchPrompts(resetPage = true) {
      const run = ++archiveSearchRun;
      const selectedSource = sourceDetails.get($('#source').value);
      if (selectedSource?.source_id.endsWith('-style-explorer')) $('#archiveNotice').innerHTML = `<strong>${escapeHtml(selectedSource.name)}：</strong>${escapeHtml(selectedSource.notes)}`;
      else $('#archiveNotice').innerHTML = '<strong>提示词与视觉资料库：</strong>输入服装、动作、构图、场景或画风关键词。找到合适内容后可以收藏并记录实测备注。';
      $('#status').textContent = '正在查找…';
      $('#results').classList.remove('character-results');
      if (resetPage) archivePage = 1;
      if(currentMode==='prompts') {
        const filters = {favorite:$('#favoritesOnly').getAttribute('aria-pressed'), visual:$('#onlyWithVisuals').getAttribute('aria-pressed'), page:archivePage};
        for (const id of ['query','kind','safety','source','sodaLine','animadexCopyright','animadexHair','animadexEyes','naiArtist']) filters[id] = $('#'+id).value;
        filters.naiLowStep = Boolean($('#naiLowStep').checked);
        try { sessionStorage.setItem('soda-prompt-filters', JSON.stringify(filters)); } catch {}
      }
      const params = new URLSearchParams({query: $('#query').value, kind: $('#kind').value, safety: $('#safety').value, source_id: $('#source').value, favorites_only: $('#favoritesOnly').getAttribute('aria-pressed'), has_visual: $('#onlyWithVisuals').getAttribute('aria-pressed'), category: $('#animadexCopyright').value, hair_color: $('#animadexHair').value, eye_color: $('#animadexEyes').value, limit: String(archivePageSize), offset: String((archivePage - 1) * archivePageSize)});
      if ($('#source').value === 'soda-wildcards') params.set('category', $('#sodaLine').value);
      if (!$('#naiRecipeFilters').hidden) {
        globalThis.SodaPromptLibrary?.history.addParams(params);
        if ($('#naiArtist').value.trim()) params.set('artist', $('#naiArtist').value.trim());
        if ($('#naiLowStep').checked) params.set('low_step_only', 'true');
      }
      const data = await fetchJsonWithTimeout('/api/search?' + params);
      if (run !== archiveSearchRun || currentMode === 'characters') return;
      currentResults = data.results;
      archiveTotal = data.total ?? data.count;
      const pageCount = Math.max(1, Math.ceil(archiveTotal / archivePageSize));
      if (archivePage > pageCount) {
        archivePage = pageCount;
        return searchPrompts(false);
      }
      await ensureTagLabels(data.results.flatMap(tagValuesFromItem));
      if (run !== archiveSearchRun || currentMode === 'characters') return;
      $('#status').textContent = `找到 ${archiveTotal} 条`;
      if (!data.results.length) {
        $('#archivePagination').hidden = true;
        $('#results').innerHTML = '<div class="empty"><strong>没有找到对应资料</strong><span>换一个词，或放宽类型与内容分级。</span></div>';
        return;
      }
      renderPromptPage();
    }

    async function searchCharacters() {
      if (currentMode !== 'characters') return;
      const run = ++archiveSearchRun;
      $('#status').textContent = '正在查找角色…';
      $('#results').classList.add('character-results');
      $('#archivePagination').hidden = true;
      const params = new URLSearchParams({query: $('#query').value, world: $('#ocWorld').value, limit: '50'});
      let data;
      try {
        data = await fetchJsonWithTimeout('/api/oc-manager/characters?' + params);
      } catch (error) {
        if (run === archiveSearchRun && currentMode === 'characters') {
          $('#status').textContent = error.message;
          $('#results').innerHTML = '';
          currentCharacters = [];
        }
        return;
      }
      if (run !== archiveSearchRun || currentMode !== 'characters') return;
      currentCharacters = data.results;
      $('#status').textContent = data.count === 50 ? '仅显示前 50 个角色，请缩小查找范围。' : `找到 ${data.count} 个角色`;
      if (!data.results.length) {
        $('#results').innerHTML = '<div class="empty"><strong>还没有找到角色</strong><span>可以换一个关键词，或选择 OC Manager 导出的 JSON 文件进行导入。</span></div>';
        return;
      }
      $('#results').innerHTML = data.results.map(characterCard).join('');
      window.SodaCharacters.attach($('#results'), data.results);
    }

    function runSearch() {
      return currentMode === 'characters' ? searchCharacters() : searchPrompts();
    }

    async function setMode(mode, requestedSource) {
      const run = navigationRun;
      currentMode = mode;
      const characterMode = mode === 'characters';
      $('#promptFilters').hidden = characterMode;
      if (characterMode) globalThis.SodaPromptLibrary?.setRecipeMode('');
      $('#naiRecipeFilters').hidden = true;
      $('#ocFilters').hidden = !characterMode;
      $('#favoritesOnly').hidden = characterMode;
      $('#onlyWithVisuals').hidden = characterMode;
      $('#sourceQuickFilters').hidden = characterMode;
      $('#ocImportPanel').hidden = !characterMode;
      $('#resultsTitle').textContent = characterMode ? '角色结果' : '提示词结果';
      $('#query').placeholder = characterMode ? '角色名、世界、故事或外观' : '例如：哥特连衣裙、兔耳、逆光';
      $('#query').setAttribute('aria-label', characterMode ? '输入角色名、世界、故事或外观' : '输入提示词关键词');
      $('#searchButton').textContent = characterMode ? '查找角色' : '查找提示词';
      $('#searchLabel').textContent = characterMode ? '查找角色' : '查找提示词和视觉参考';
      $('#archiveNotice').innerHTML = characterMode ? '<strong>OC 角色库：</strong>导入 OC Manager JSON 后，可以按角色名、世界、故事和外观查找角色。' : '<strong>提示词与视觉资料库：</strong>输入服装、动作、构图、场景或画风关键词。找到合适内容后可以收藏并记录实测备注。';
      $('#query').value = '';
      if (!characterMode) {
        const sourceRun = sourceChangeRun;
        await initialStats;
        if (run !== navigationRun || sourceRun !== sourceChangeRun) return;
        let saved = {};
        try { saved = JSON.parse(sessionStorage.getItem('soda-prompt-filters') || '{}') || {}; } catch {}
        if (requestedSource !== undefined && requestedSource !== saved.source) {
          const available = [...$('#source').options].some(option => option.value === requestedSource);
          saved = {source:available ? requestedSource : '', query:'', kind:'', safety:saved.safety || '',
            favorite:'false', visual:'false', naiArtist:'', naiLowStep:false, sodaLine:'',
            animadexCopyright:'', animadexHair:'', animadexEyes:''};
        }
        for (const id of ['query','kind','safety','source']) if (saved[id] !== undefined) $('#'+id).value = saved[id];
        for (const [id,key] of [['favoritesOnly','favorite'],['onlyWithVisuals','visual']]) if (saved[key] !== undefined) $('#'+id).setAttribute('aria-pressed',saved[key]);
        archivePage = Number.isInteger(saved.page) && saved.page > 0 ? saved.page : 1;
        await handleSourceChange(false, saved);
      }
      if (characterMode) {
        window.SodaCharacters.prepare();
        $('#results').innerHTML = '';
        $('#archivePagination').hidden = true;
        $('#status').textContent = '正在查找角色…';
        await loadOcWorlds();
      }
      if (run !== navigationRun) return;
      if (characterMode) await runSearch();
    }
