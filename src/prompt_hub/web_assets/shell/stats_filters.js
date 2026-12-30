    async function loadStats() {
      const [stats, sources, version] = await Promise.all([fetch('/api/stats').then(r => r.json()), fetch('/api/sources').then(r => r.json()), fetch('/api/system/version').then(r => r.json())]);
      const selectedSource = $('#source').value;
      sourceDetails = new Map(sources.map(source => [source.source_id, source]));
      $('#entryCount').textContent = formatNumber(stats.entries);
      $('#sourceCount').textContent = formatNumber(stats.sources);
      $('#styleCount').textContent = formatNumber(stats.kinds?.style);
      $('#tagCount').textContent = formatNumber(stats.kinds?.tag);
      $('#favoriteCount').textContent = formatNumber(stats.personal?.favorites);
      $('#ocCount').textContent = formatNumber(stats.oc_manager?.characters);
      $('#homeEntryCount').textContent = formatNumber(stats.entries);
      $('#homeSourceCount').textContent = formatNumber(stats.sources);
      $('#homeOcCount').textContent = formatNumber(stats.oc_manager?.characters);
      const product = version.product || {};
      $('#homeProgramVersion').textContent = `${product.version || '无法识别'} · ${product.release_channel_label || '版本未知'}`;
      $('#homeReleaseIdentity').textContent = `Soda Prompt Hub ${product.version || ''}（${product.release_channel_label || '版本未知'}）：`;
      const recipes = sources.filter(item => isNaiSource(item.source_id));
      const localGroups = sources.filter(item => item.source_id.startsWith('neons-local-'));
      const choices = [
        ...(recipes.length > 1 ? [{source_id:'nai-recipes', name:'全部 NAI 配方',
          entry_count:recipes.reduce((sum,item) => sum + item.entry_count, 0)}] : []),
        ...recipes,
        ...sources.filter(item => item.source_id === 'soda-wildcards'),
        ...localGroups,
        ...sources.filter(item => !isNaiSource(item.source_id) && item.source_id !== 'soda-wildcards' && !localGroups.includes(item)),
      ];
      $('#source').innerHTML = '<option value="">全部来源</option>' + choices.map(s => `<option value="${escapeHtml(s.source_id)}">${escapeHtml(s.name)}</option>`).join('');
      if ([...$('#source').options].some(option => option.value === selectedSource)) $('#source').value = selectedSource;
      renderSourceQuickFilters(choices, stats.entries);
      sourceSyncUi.indexed = sources;
      if(sourceSyncUi.sources.length) renderSourceRows();
      $('#sourceList').innerHTML = '<p class="section-label">资料来源</p>' + sources.map(s => `<div class="source-row"><span>${escapeHtml(s.name)}</span><span>${formatNumber(s.entry_count)}</span></div>`).join('');
    }

    function renderSourceQuickFilters(sources, total) {
      // The character view hides this shared sidebar. Populate it even if the
      // initial stats arrive while that view is active.
      const selected = $('#source').value;
      const isNaiGroup = id => ['nai-recipes', 'nai-whiteboard', 'nai-korean'].includes(id);
      const naiSources = sources.filter(item => isNaiGroup(item.source_id));
      const generalSources = sources.filter(item => !isNaiGroup(item.source_id));
      const renderBtn = item => `<button type="button" class="source-quick-filter" data-source-quick="${escapeHtml(item.source_id)}" aria-pressed="${String(selected === item.source_id)}"><span>${escapeHtml(item.name)}</span><small data-i18n-ignore>${formatNumber(item.entry_count)}</small></button>`;
      $('#sourceQuickFilters').innerHTML = [
        renderBtn({source_id:'', name:'全部来源', entry_count:total}),
        naiSources.length ? `<div class="source-group-heading">NovelAI 专属库</div>${naiSources.map(renderBtn).join('')}` : '',
        generalSources.length ? `<div class="source-group-heading">ComfyUI / 通用词库</div>${generalSources.map(renderBtn).join('')}` : '',
      ].join('');
      $('#sourceQuickFilters').querySelectorAll('[data-source-quick]').forEach(button => button.addEventListener('click', async () => {
        $('#source').value = button.dataset.sourceQuick;
        await handleSourceChange();
      }));
    }

    function fillAnimadexFacets(facets, saved) {
      const optionLabel = value => String(value || '').replaceAll('_', ' ');
      const fill = (selector, label, values) => {
        const selected = saved[selector.slice(1)] ?? $(selector).value;
        $(selector).innerHTML = `<option value="">${label}</option>` + (values || []).map(value => `<option value="${escapeHtml(value)}">${escapeHtml(optionLabel(value))}</option>`).join('');
        if ([...$(selector).options].some(option => option.value === selected)) $(selector).value = selected;
      };
      fill('#animadexCopyright', '全部作品', facets.categories);
      fill('#animadexHair', '全部发色', facets.hair_colors);
      fill('#animadexEyes', '全部瞳色', facets.eye_colors);
    }

    async function handleSourceChange(resetPage = true, saved = {}) {
      const run = ++sourceChangeRun, navigation = navigationRun, source = $('#source').value;
      const current = () => run === sourceChangeRun && navigation === navigationRun && source === $('#source').value;
      ++archiveSearchRun;
      if (resetPage) archivePage = 1;
      const isAnimadex = source === 'animadex', isSoda = source === 'soda-wildcards';
      const isRecipe = ['nai-whiteboard', 'nai-korean', 'nai-recipes'].includes(source);
      const sourceKind = isRecipe ? 'style' : isSoda ? 'wildcard' : '';
      if (sourceKind && $('#kind').value !== sourceKind) $('#kind').value = '';
      $('#naiRecipeFilters').hidden = !isRecipe;
      $('#resultsTitle').textContent = isRecipe ? '画风配方' : '提示词结果';
      $('#query').placeholder = isRecipe ? '查编号、画风词或模型' : '例如：哥特连衣裙、兔耳、逆光';
      globalThis.SodaPromptLibrary?.setRecipeMode(isRecipe ? source : '');
      if (isRecipe) globalThis.SodaPromptLibrary?.setAssemblyTrack?.('novelai');
      else if (source) globalThis.SodaPromptLibrary?.setAssemblyTrack?.('comfyui');
      $('#naiArtist').value = isRecipe ? saved.naiArtist ?? $('#naiArtist').value : '';
      $('#naiLowStep').checked = isRecipe && (saved.naiLowStep ?? $('#naiLowStep').checked);
      $('#sodaLineFilter').hidden = !isSoda;
      if (!isSoda) $('#sodaLine').value = '';
      $('#animadexFilters').hidden = !isAnimadex;
      if (!isAnimadex) {
        $('#animadexCopyright').value = '';
        $('#animadexHair').value = '';
        $('#animadexEyes').value = '';
      }
      document.querySelectorAll('[data-source-quick]').forEach(button => {
        const active = button.dataset.sourceQuick === source;
        button.setAttribute('aria-pressed', String(active));
        if (active && button.offsetHeight) {
          const list = button.parentElement;
          const top = button.offsetTop - list.scrollTop;
          if (top < 0 || top + button.offsetHeight > list.clientHeight) list.scrollTop = button.offsetTop;
        }
      });
      if (resetPage && globalThis.PromptHubNavigation?.current()?.view === 'prompts') {
        globalThis.PromptHubNavigation.commit({view:'prompts', source}, 'replace', {preserveScroll:true});
      }
      if (isSoda || isAnimadex) {
        // The catalog can still be searched when only its list of filter choices is offline.
        const facets = await fetchJsonWithTimeout('/api/sources/' + source + '/facets').catch(() => null);
        if (!current()) return;
        if (facets) {
          if (isSoda) window.SodaPromptLibrary.fillSodaLines($('#sodaLine'), facets, saved.sodaLine ?? $('#sodaLine').value);
          else fillAnimadexFacets(facets, saved);
        } else {
          for (const id of isSoda ? ['sodaLine'] : ['animadexCopyright','animadexHair','animadexEyes']) {
            const value = saved[id], select = $('#'+id);
            if (!value || select.value) continue;
            if (![...select.options].some(option => option.value === value)) select.add(new Option(value, value));
            select.value = value;
          }
        }
      }
      const search = searchPrompts(false), searchRun = archiveSearchRun;
      try {
        await search;
      } catch (error) {
        if (current() && searchRun === archiveSearchRun) $('#status').textContent = error.message;
      }
    }
