    const $ = (selector) => document.querySelector(selector);
    window.isPromptHubLocal = ['windows_local','linux_local'].includes(document.documentElement.dataset.usageMode);
    const escapeHtml = (value) => String(value ?? "").replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
    const formatNumber = (value) => new Intl.NumberFormat('zh-CN').format(value || 0);
    let currentMode = 'home';
    let currentResults = [];
    let currentCharacters = [];
    let archivePage = 1;
    let archiveTotal = 0;
    let archiveSearchRun = 0, navigationRun = 0;
    let sourceChangeRun = 0;
    const archivePageSize = 24;
    let remoteDeviceName = __PROMPT_HUB_DEVICE_NAME_JSON__;
    let tagDisplayLanguage = 'zh';
    const tagLabelCache = new Map();
    let homeMissingSources = [];
    let sourceDetails = new Map();
    const sourceSetupSkipKey = 'soda-prompt-hub-source-setup-skipped';
    const sourceSyncUi = {busy:false,rebuilding:false,sources:[],jobs:[],job:null,loadSerial:0,localMessage:false,epoch:0};
    const viewLabels = {home:'首页', projects:'資料集生成', studio:'資料集工作臺', settings:'設定', creative:'创作台', prompts:'提示词库', gallery:'画廊', discover:'智能检索', characters:'角色库', datasets:'数据集', tagger:'打标器', lora:'LoRA 项目', comfy:'出图', management:'资料管理', remote:'设备连接'};

    function setPromptHubDeviceName(value) {
      remoteDeviceName = String(value || '').trim() || 'Windows 绘图设备';
      document.querySelectorAll('[data-remote-device-name]').forEach(node => { node.textContent = remoteDeviceName; });
      window.dispatchEvent(new CustomEvent('prompt-hub-device-name-change', {detail:{name:remoteDeviceName}}));
      return remoteDeviceName;
    }
    window.getPromptHubDeviceName = () => remoteDeviceName;
    window.setPromptHubDeviceName = setPromptHubDeviceName;

    function setNavMenu(open) {
      const nav = document.querySelector('.app-nav');
      const toggle = $('#appNavToggle');
      nav.dataset.menuOpen = String(Boolean(open));
      toggle.setAttribute('aria-expanded', String(Boolean(open)));
      toggle.querySelector('small').textContent = open ? '收起菜单' : '打开菜单';
    }

    function setLanguageSettings(open, restoreFocus = false) {
      const panel = $('#languageSettings');
      const toggle = $('#languageSettingsToggle');
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(Boolean(open)));
      if (open) {
        const anchor = toggle.getBoundingClientRect();
        const panelBounds = panel.getBoundingClientRect();
        panel.style.left = `${Math.max(12, Math.min(anchor.right - panelBounds.width, window.innerWidth - panelBounds.width - 12))}px`;
        panel.style.top = `${Math.max(12, Math.min(anchor.bottom + 8, window.innerHeight - panelBounds.height - 12))}px`;
        $('#uiLanguageSelect').focus();
      } else if (restoreFocus) toggle.focus();
    }

    function displayCanonicalTag(tag) {
      const value = String(tag || '').trim();
      const item = tagLabelCache.get(value.toLowerCase());
      if (!item || tagDisplayLanguage === 'en') return value;
      return item.zh ? `${item.zh} (${item.en})` : item.en;
    }

    async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 15000) {
      const controller = new AbortController();
      const abort = () => controller.abort(options.signal?.reason);
      if (options.signal?.aborted) abort();
      else options.signal?.addEventListener('abort', abort, {once:true});
      const timer = setTimeout(() => controller.abort(new Error('请求超时，请重试')), timeoutMs);
      try {
        const response = await fetch(url, {...options, signal:controller.signal});
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(promptHubErrorMessage(payload,response.status));
        return payload;
      } finally {
        clearTimeout(timer);
        options.signal?.removeEventListener('abort', abort);
      }
    }
    window.fetchJsonWithTimeout = fetchJsonWithTimeout;

    function promptHubErrorMessage(payload, status) {
      let detail = typeof payload.detail === 'string' ? payload.detail : Array.isArray(payload.detail) ? payload.detail.map(item => item.msg).filter(Boolean).join('；') : '';
      if (!detail) detail = `请求失败（${status}），请稍后重试`;
      return status === 409 ? `${detail}；当前编辑仍保留，请核对最新项目后再保存` : detail;
    }
    window.promptHubErrorMessage = promptHubErrorMessage;

    async function loadPromptHubResourceCatalog(url, {limit = 500, read = fetchJsonWithTimeout} = {}) {
      const [path, query = ''] = url.split('?'), params = new URLSearchParams(query);
      params.set('limit', String(limit));
      const results = [];
      let offset = 0, snapshotId, page;
      do {
        params.set('offset', String(offset));
        page = await read(`${path}?${params}`);
        if (snapshotId !== undefined && page.snapshot_id !== snapshotId) throw new Error('加载期间资源清单已更新，请重新读取');
        snapshotId = page.snapshot_id;
        const items = page.results || [];
        results.push(...items); offset += items.length;
        // Older Core versions have no total/offset contract: never repeat their first page.
        if (!items.length || !Number.isFinite(page.total) || offset >= page.total) break;
      } while (true);
      return {...page, results, count: results.length};
    }
    window.loadPromptHubResourceCatalog = loadPromptHubResourceCatalog;

    async function ensureTagLabels(tags, options = {}) {
      const values = tags.map(value => String(value || '').trim()).filter(Boolean);
      const canonicalPattern = /^[A-Za-z0-9][A-Za-z0-9_()'./:+\- ]*$/;
      const unique = [...new Map(values.map(value => [value.toLowerCase(),value])).values()];
      const missing = unique.filter(value => canonicalPattern.test(value) && (options.retryUnknown ? !tagLabelCache.get(value.toLowerCase())?.zh : !tagLabelCache.has(value.toLowerCase())));
      const progress = {processed:0,total:missing.length,translated:0,untranslated:0};
      options.onProgress?.({...progress});
      if (!missing.length) return false;
      const batchSize = Math.max(1,Math.min(500,options.batchSize || 500));
      let changed = false;
      for (let index = 0; index < missing.length; index += batchSize) {
        if (options.signal?.aborted) throw options.signal.reason || new Error('已停止');
        const batch = missing.slice(index,index+batchSize);
        const payload = await fetchJsonWithTimeout('/api/tags/localize', {method:'POST', signal:options.signal, headers:{'Content-Type':'application/json'}, body:JSON.stringify({tags:batch, language:'zh',allow_model:options.allowModel !== false})},options.timeoutMs || 65000);
        (payload.items || []).forEach(item => {
          const key = String(item.en).toLowerCase();
          if (item.zh || !tagLabelCache.get(key)?.zh) tagLabelCache.set(key,item);
        });
        const translated = batch.filter(tag => tagLabelCache.get(tag.toLowerCase())?.zh).length;
        progress.processed += batch.length;
        progress.translated += translated;
        progress.untranslated += batch.length-translated;
        options.onProgress?.({...progress});
        changed = true;
      }
      return changed;
    }

    function tagValuesFromItem(item) {
      return item.kind === 'tag' ? [item.title, ...String(item.content || '').split(',')] : [];
    }

    const kindLabels = {style:'画风',prompt:'完整提示词',modifier:'修饰词',wildcard:'通配词',caption:'图片说明',tag:'标签',character_reference:'角色参照',artist_reference:'画师参照',copyright_reference:'作品参照'};
    const safetyLabels = {sfw:'普通',suggestive:'轻度成人向',adult:'成人向','explicit-adult':'明确成人向',unrated:'尚未分级'};
    const modelFamilyLabels = {'danbooru-tags':'Booru 标签',anima:'Anima',krea2:'Krea 2'};
    const categoryLabels = {'web-capture':'网页资料','kisega-tag':'服装与物件标签'};

    function tagCardTitle(item) { return item.kind === 'tag' ? displayCanonicalTag(item.title) : item.title; }
    function tagCardContent(item) {
      if (item.kind !== 'tag') return item.content;
      return tagDisplayLanguage === 'zh' ? `标准英文输出：${item.content}` : item.content;
    }

    function setTagDisplayLanguage(language) {
      tagDisplayLanguage = language === 'en' ? 'en' : 'zh';
      $('#tagLanguageToggle').textContent = tagDisplayLanguage === 'zh' ? '标签：中英' : '标签：仅英文';
      window.dispatchEvent(new CustomEvent('tag-language-change', {detail:{language:tagDisplayLanguage}}));
      if (currentMode === 'prompts') searchPrompts().catch(console.error);
    }

    window.displayCanonicalTag = displayCanonicalTag;
    window.ensureTagLabels = ensureTagLabels;
    window.getTagDisplayLanguage = () => tagDisplayLanguage;
    window.toggleTagDisplayLanguage = () => setTagDisplayLanguage(tagDisplayLanguage === 'zh' ? 'en' : 'zh');

    function visualMarkup(item) {
      if (!item.visuals?.length) return '';
      const multiple = item.visuals.length > 1;
      const cards = item.visuals.map((visual, index) => {
        const rawVisualSafety = visual.safety || item.safety || 'unrated';
        const visualSafety = escapeHtml(rawVisualSafety);
        const openLabel = multiple ? `查看第 ${index + 1} 张 ↗` : '查看大图 ↗';
        return `<a class="visual-frame" href="${escapeHtml(visual.original_url)}" target="_blank" rel="noreferrer" aria-label="查看 ${escapeHtml(item.title)} 参照图 ${index + 1}">
          <img src="${escapeHtml(visual.thumbnail_url)}" alt="${escapeHtml(item.title)} 视觉参照 ${index + 1}" loading="lazy" decoding="async">
          <span class="visual-label">${openLabel}</span><span class="visual-safety ${visualSafety}">${escapeHtml(safetyLabels[rawVisualSafety] || '尚未分级')}</span>
        </a>`;
      }).join('');
      return `<div class="visual-gallery ${multiple ? 'multi' : ''}" style="--visual-count:${item.visuals.length}">${cards}</div>`;
    }

    function personalMarkup(item) {
      const rating = Number(item.user_rating || 0);
      const stars = [1, 2, 3, 4, 5].map(value => `<button class="star-button ${value <= rating ? 'active' : ''}" data-personal-action="rating" data-rating="${value}" aria-label="${value} 星" aria-pressed="${value === rating ? 'true' : 'false'}">★</button>`).join('');
      const note = item.user_note || '';
      return `<div class="personal-tools">
        <button class="favorite-button" data-personal-action="favorite" aria-pressed="${item.favorite ? 'true' : 'false'}">${item.favorite ? '★ 已收藏' : '☆ 收藏'}</button>
        <div class="rating-control" aria-label="个人评分">${stars}</div>
        <button class="note-button ${note ? 'has-note' : ''}" data-personal-action="note-toggle">${note ? '备注 ●' : '写备注'}</button>
      </div>
      ${note ? `<p class="note-preview">${escapeHtml(note)}</p>` : ''}
      <div class="note-editor" hidden><textarea maxlength="1200" placeholder="记录适用模型、构图效果或测试想法…">${escapeHtml(note)}</textarea><button class="save-note-button" data-personal-action="note-save">保存备注</button></div>`;
    }

    function characterCard(item, index) {
      return window.SodaCharacters.card(item, index);
    }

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

    function sourceSetupSignature(sources) {
      return sources.map(item => item.source_id).sort().join('|');
    }

    function sourceLicenseLabel(value) {
      if (value === 'unknown') return '许可证待查';
      if (value === 'MIT (code); community prompt text') return '代码 MIT；提示词按上游说明';
      return value;
    }

    function renderHomeSourceSetup(sources) {
      homeMissingSources = sources.filter(item => item.status === 'missing' && !item.local_only);
      const setup = $('#homeSourceSetup');
      if (!homeMissingSources.length) {
        setup.hidden = true;
        localStorage.removeItem(sourceSetupSkipKey);
        return;
      }
      const signature = sourceSetupSignature(homeMissingSources);
      setup.hidden = localStorage.getItem(sourceSetupSkipKey) === signature;
      $('#homeSourceSetupList').innerHTML = homeMissingSources.map(item => `<span>${escapeHtml(item.name)} · ${escapeHtml(sourceLicenseLabel(item.license))}</span>`).join('');
      $('#homeSourceSetupDescription').textContent = homeMissingSources.some(item => item.source_id === 'kisegaeningyou') ? `还缺 ${homeMissingSources.length} 个推荐资料库。其中视觉参照库图片较多，第一次下载可能需要几分钟。` : `还缺 ${homeMissingSources.length} 个推荐资料库，安装后会自动建立本地检索索引。`;
    }

    function sourceJobActive(job = sourceSyncUi.job) { return ['queued','running'].includes(job?.status); }

    function lockSourceActions() {
      const locked = sourceSyncUi.busy || sourceSyncUi.rebuilding || sourceJobActive();
      document.querySelectorAll('#sourceSyncButton, #importButton, #homeSourceInstall, #sourceMappingSave, [data-map-source], [data-clone-source], [data-update-source]').forEach(button => { button.disabled = locked; });
    }

    function sourceSyncResultMessage(result) {
      const sources = result.sources || [];
      const missing = result.missing ?? sources.filter(item => item.status === 'missing').length;
      const failed = result.failed ?? sources.filter(item => item.status === 'failed').length;
      let message = `检查结束：${result.updated || 0} 个已更新，${result.unchanged || 0} 个已是最新，${result.cloned || 0} 个新安装，${missing} 个未安装，${result.skipped || 0} 个已跳过，${failed} 个失败。`;
      if (missing) message += ' 未安装的资料库需单独“拉取”。';
      if (result.index_failed?.length) message += ` ${result.index_failed.length} 个资料库索引失败，详见下方原因。`;
      return message + unresolvedMarkNotice(result);
    }

    function unresolvedMarkNotice(result) {
      if (!Object.values(result?.unresolved_marks || {}).some(ids => ids.length)) return '';
      const label = '旧词条的收藏、评分或备注已保留，归属待核对。';
      return ' ' + (globalThis.promptHubI18n?.t(label) || label);
    }

    function unresolvedMarkDetails(result) {
      const notice = unresolvedMarkNotice(result);
      if (!notice) return '';
      const items = Object.entries(result.unresolved_marks).filter(([, ids]) => ids.length);
      return `<details data-unresolved-marks><summary>${escapeHtml(notice.trim())}</summary><ul>${items.map(([source, ids]) => `<li><strong>${escapeHtml(source)}</strong> · ${ids.map(id => `<code data-i18n-ignore>${escapeHtml(id)}</code>`).join(', ')}</li>`).join('')}</ul></details>`;
    }

    function renderSourceJob(job) {
      if (!job) return;
      sourceSyncUi.job = job;
      const active = sourceJobActive(job), bar = $('#sourceSyncProgress');
      bar.hidden = !active;
      bar.max = Math.max(Number(job.progress_total) || 1,1);
      bar.value = Math.min(Number(job.progress_current) || 0,bar.max);
      $('#sourceSyncResume').hidden = true;
      const stamp = job.finished_at || job.updated_at || job.created_at;
      const time = stamp ? new Date(stamp).toLocaleString() : '';
      const elapsed = job.started_at ? Math.max(0,Math.floor((Date.now()-Date.parse(job.started_at))/1000)) : 0;
      const message = active ? `${job.progress_message || '等待任务执行…'} · 已完成 ${job.progress_current || 0}/${job.progress_total || '?'} 步${elapsed ? ` · 已用时 ${elapsed} 秒` : ''}（步骤进度，不是下载字节百分比）` : job.status === 'completed' ? `${sourceSyncResultMessage(job.result || {})} ${time}` : `任务${job.status === 'canceled' ? '已取消' : '失败'}：${job.error || job.progress_message || '请重试'} ${time}`;
      $('#sourceSyncMessage').textContent = message;
      $('#sourceSyncMessage').dataset.tone = active ? 'busy' : job.status !== 'completed' || job.result?.failed || job.result?.index_failed?.length ? 'error' : 'success';
      const results = job.result?.sources || [];
      const labels = {skipped_local:'本地资料已复用',updated:'已更新',unchanged:'已是最新',cloned:'已安装',missing:'尚未安装',failed:'更新失败',skipped_dirty:'本地有修改，已跳过',skipped_no_upstream:'没有上游，已跳过',not_git:'不是 Git 仓库，已跳过'};
      const sourceDetails = results.length ? `<details open><summary>本次各资料库结果 · ${results.length} 个</summary><ul>${results.map(item => `<li><strong>${escapeHtml(item.name || item.source_id)}</strong>：${escapeHtml(labels[item.status] || item.status)}${item.message ? ` — ${escapeHtml(item.message)}` : ''}</li>`).join('')}${(job.result?.index_failed || []).map(item => `<li><strong>${escapeHtml(item.name || item.source_id)}</strong>：索引失败 — ${escapeHtml(item.message)}</li>`).join('')}</ul></details>` : '';
      $('#sourceSyncDetails').innerHTML = sourceDetails + unresolvedMarkDetails(job.result);
      lockSourceActions();
    }

    function matchesSourceScope(item, scope) {
      if (scope === 'local') return item.local_only;
      if (scope === 'ready') return item.status === 'ready';
      if (scope === 'attention') return !['local','ready'].includes(item.status);
      return true;
    }

    function filterSourceRows(scope) {
      const sources = sourceSyncUi.sources;
      const buttons = $('#sourceScope').querySelectorAll('button');
      const active = scope || $('#sourceScope [aria-pressed="true"]').dataset.scope;
      buttons.forEach(button => {
        const key = button.dataset.scope;
        button.setAttribute('aria-pressed', String(key === active));
        button.querySelector('b').textContent = formatNumber(sources.filter(item => matchesSourceScope(item, key)).length);
      });
      const rows = $('#sourceSyncList').querySelectorAll('.source-sync-row');
      let shown = 0;
      rows.forEach((row, index) => {
        row.hidden = !matchesSourceScope(sources[index], active);
        if (!row.hidden) shown++;
      });
      $('#sourceScopeEmpty').hidden = shown !== 0;
    }

    const SOURCE_GUIDE = {
      'clio-style-library': {badge:'通用 · 画风', desc:'Clio 精选画风与视觉参考合集，适合挑选笔触、质感与画面氛围。'},
      'krea-open-prompts': {badge:'Krea2 · 提示词', desc:'Krea 开放自然语言提示词库，涵盖写实摄影、空间光影与完整画面描述。'},
      'sd-wildcards': {badge:'SD / 通用 · 词池', desc:'2.9 万条英文 Wildcards 分类词池（服装、场景、动作等），适合抽词组合。'},
      'kisegaeningyou': {badge:'服饰 · 视觉参考', desc:'日式换装与服饰造型图库（带预览图），重点覆盖服装版型、配饰与穿搭。'},
      'animadex': {badge:'Anima · 画师角色', desc:'5.6 万条 Anima 画师与角色视觉索引，支持按作品、发色、瞳色精准筛选。'},
      'neons-style-explorer': {badge:'多底模 · 画风', desc:'Neons 整理的多底模画风浏览索引，方便按媒材与氛围快速挑画风。'},
      'krea2-style-explorer': {badge:'Krea2 · 画风', desc:'Krea2 专用画风探索库，直观对比不同画风词在 Krea2 下的成图质感。'},
      'anima-style-explorer': {badge:'Anima · 画风', desc:'4.2 万条 Anima 画师与画风探索索引，覆盖海量日系插画与二次元画风。'},
      'illustrious-noobai-style-explorer': {badge:'IL / NoobAI · 画风', desc:'Illustrious 与 NoobAI 专用画师串与画风参考库（1.6 万条带预览图）。'},
      'nai-korean': {badge:'NovelAI · 配方', desc:'韩网精选 NovelAI V4.5/V5 画风与角色画师配方，含步数、UC 与多角色串。'},
      'nai-whiteboard': {badge:'NovelAI · 配方', desc:'白板 714 套 NovelAI 原图画风合集，专为 NAI 体系整理，支持参数对照。'},
      'soda-wildcards': {badge:'Anima/Krea2/MOSS', desc:'自建多底模编译场景词库（含通用画幅与 21:9），每条带实跑参考样图。'},
    };
    const sourcePreviewCache = new Map();
    async function loadSourceCardPreviews(sources) {
      for (const item of sources) {
        const sid = item.source_id;
        const slot = document.querySelector(`[data-source-preview="${CSS.escape(sid)}"]`);
        if (!slot) continue;
        if (!sourcePreviewCache.has(sid)) {
          try {
            const data = await fetchJsonWithTimeout(`/api/search?source_id=${encodeURIComponent(sid)}&has_visual=true&limit=3`, {}, 8000);
            const urls = (data.results || []).map(r => r.visuals?.[0]?.thumbnail_url).filter(Boolean).slice(0, 3);
            sourcePreviewCache.set(sid, urls);
          } catch {
            sourcePreviewCache.set(sid, []);
          }
        }
        const urls = sourcePreviewCache.get(sid) || [];
        if (urls.length && slot.isConnected) {
          slot.hidden = false;
          slot.innerHTML = urls.map(u => `<img src="${escapeHtml(u)}" alt="" loading="lazy" decoding="async">`).join('');
        }
      }
    }
    function renderSourceRows() {
      const labels = {local:'本地只读映射',ready:'可检查更新（尚未联网）',dirty:'本地有修改，禁止覆盖',no_upstream:'没有上游',missing:'尚未安装',not_git:'不是 Git 仓库',failed:'本地检查失败'};
      const history = new Map();
      sourceSyncUi.jobs.forEach(job => (job.result?.sources || []).forEach(item => { if(!history.has(item.source_id)) history.set(item.source_id,{...item,time:job.finished_at || job.updated_at}); }));
      const resultLabels = {skipped_local:'本地资料已复用',updated:'已更新',unchanged:'已是最新',cloned:'已安装',failed:'更新失败',missing:'尚未安装',skipped_dirty:'有本地修改，已跳过',skipped_no_upstream:'没有上游，已跳过',not_git:'不是 Git 仓库，已跳过'};
      window.promptHubPresetSourceIds = new Set(sourceSyncUi.sources.map(item=>item.source_id));
      $('#sourceSyncList').innerHTML = sourceSyncUi.sources.map(item => {
        const last = history.get(item.source_id), indexed = (sourceSyncUi.indexed || []).find(source=>source.source_id===item.source_id);
        const guide = SOURCE_GUIDE[item.source_id] || {badge: item.local_only ? '本地词库' : '公共资料', desc: item.message || '本地提示词与参考资料库。'};
        const action = item.local_only && item.status === 'local'
          ? `<button class="source-sync-fetch" data-update-source="${escapeHtml(item.source_id)}">刷新本地资料</button>`
          : !item.local_only && item.status === 'missing' ? `<button class="source-sync-fetch" data-clone-source="${escapeHtml(item.source_id)}">下载资料库</button>` : !item.local_only && item.status === 'ready' ? `<button class="source-sync-fetch" data-update-source="${escapeHtml(item.source_id)}">检查更新</button>` : '';
        const mapping = `<button class="source-sync-fetch" data-map-source="${escapeHtml(item.source_id)}">选择来源</button>`;
        const browse = indexed?.entry_count ? `<button class="source-sync-fetch source-browse-btn" data-browse-source="${escapeHtml(item.source_id)}">浏览词库 →</button>` : '';
        const label = item.local_only && item.status === 'missing' ? '映射目录未连接' : labels[item.status] || item.status;
        const time = indexed?.updated_at ? `<span>最近读取</span> ${escapeHtml(new Date(indexed.updated_at).toLocaleString())}` : '<span>尚未建立索引</span>';
        const link = item.url ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">来源 ↗</a>` : '';
        return `<article class="source-sync-row"><div class="source-card-top"><div class="source-card-title-row"><strong>${escapeHtml(item.name)}</strong><span class="source-family-badge">${escapeHtml(guide.badge)}</span></div><p class="source-card-desc">${escapeHtml(guide.desc)}</p><small>${formatNumber(indexed?.entry_count || 0)} <span>条资料</span> · ${time}</small></div><div class="source-card-thumbs" data-source-preview="${escapeHtml(item.source_id)}" hidden></div><span class="source-sync-status"><span class="source-sync-state ${escapeHtml(item.status)}">${escapeHtml(label)}</span>${browse}${mapping}${action}${link}</span><details class="source-row-details"><summary>路径与详情</summary><code>${escapeHtml(item.path)}</code>${item.data_path?`<code>${escapeHtml(item.data_path)}</code>`:''}<p>${escapeHtml(item.message)}</p>${last?`<small>上次操作：${escapeHtml(resultLabels[last.status]||last.status)}</small>`:''}</details></article>`;
      }).join('');
      filterSourceRows();
      void loadSourceCardPreviews(sourceSyncUi.sources);
      $('#sourceSyncButton').hidden = sourceSyncUi.sources.length > 0 && sourceSyncUi.sources.every(item=>item.local_only);
      const mappingSelect = $('#sourceMappingSource'), oldSelection = mappingSelect.value;
      mappingSelect.innerHTML = sourceSyncUi.sources.map(item=>`<option value="${escapeHtml(item.source_id)}">${escapeHtml(item.name)}</option>`).join('');
      if(oldSelection) mappingSelect.value=oldSelection;
      else fillMappingForm();
      $('#sourceSyncList').querySelectorAll('[data-browse-source]').forEach(button=>button.addEventListener('click',()=>{
        void setView('prompts', {route:{view:'prompts', source:button.dataset.browseSource}});
      }));
      $('#sourceSyncList').querySelectorAll('[data-map-source]').forEach(button=>button.addEventListener('click',()=>{
        mappingSelect.value=button.dataset.mapSource; fillMappingForm(); $('#sourceMappingEditor').open=true;
        ($('#sourceMappingMode').disabled ? $('#sourceMappingPath') : $('#sourceMappingMode')).focus();
      }));
      $('#sourceSyncList').querySelectorAll('[data-clone-source]').forEach(button => button.addEventListener('click',() => cloneSource(button.dataset.cloneSource,button)));
      $('#sourceSyncList').querySelectorAll('[data-update-source]').forEach(button => button.addEventListener('click',() => syncPublicSources(button.dataset.updateSource,button)));
      lockSourceActions();
    }

    function isNaiSource(id) {
      return id === 'nai-whiteboard' || id === 'nai-korean';
    }

    function fillMappingForm() {
      const item=sourceSyncUi.sources.find(source=>source.source_id===$('#sourceMappingSource').value);
      $('#sourceMappingMode').value=item?.local_only?'local':'remote';
      const recipe = isNaiSource(item?.source_id);
      const sibling = recipe && sourceSyncUi.sources.find(s => isNaiSource(s.source_id) && s.mapping_path);
      $('#sourceMappingMode').disabled = recipe || item?.source_id === 'soda-wildcards';
      $('#sourceMappingPath').value=item?.mapping_path || sibling?.mapping_path || (item?.local_only?item.path:'');
      $('#sourceMappingDataPath').value=item?.mapping_data_path || item?.data_path || '';
      $('#sourceMappingUrl').textContent = recipe
        ? '选择 05_nai 或 00_整理索引 目录。两个配方库可共用路径，原图仅按需读取。'
        : item?.source_id === 'soda-wildcards'
        ? '选择包含 dist/review_catalog.json 的 Soda-Wildcards 根目录。' : `GitHub URL：${item?.url || ''}`;
      updateSourceModeFields();
      $('#sourceMappingMessage').textContent='';
    }
    function updateSourceModeFields() {
      const local=$('#sourceMappingMode').value==='local';
      $('#sourceMappingPathWrap').hidden=!local;
      $('#sourceMappingPath').required=local;
      $('#sourceMappingDataWrap').hidden=!local || $('#sourceMappingSource').value!=='animadex';
    }
    async function loadSourceSyncStatus() {
      const serial = ++sourceSyncUi.loadSerial;
      const epoch = sourceSyncUi.epoch;
      $('#sourceSyncRefresh').disabled = true;
      try {
        const [sources,jobs] = await Promise.all([fetchJsonWithTimeout('/api/sources/available/sync-status',{},30000),fetchJsonWithTimeout('/api/sources/sync-jobs')]);
        if(serial !== sourceSyncUi.loadSerial || epoch !== sourceSyncUi.epoch) return;
        sourceSyncUi.sources = sources; sourceSyncUi.jobs = jobs;
        renderHomeSourceSetup(sources);
        renderSourceRows();
        $('#sourceSyncSummary').textContent = '';
        if(!sourceSyncUi.busy && !sourceSyncUi.rebuilding && !sourceSyncUi.localMessage) {
          sourceSyncUi.job = jobs.find(sourceJobActive) || jobs[0] || null;
          renderSourceJob(sourceSyncUi.job);
          if(sourceJobActive()) resumeSourceSync();
        }
      } catch(error) {
        $('#sourceSyncSummary').textContent = `无法读取资料库状态：${error.message}。可点击“刷新状态”重试；现有操作结果保留。`;
      } finally {
        if(serial === sourceSyncUi.loadSerial) $('#sourceSyncRefresh').disabled = false;
        lockSourceActions();
      }
    }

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

    const VIEW_MOTION_SELECTORS = {
      home: '#homePage .home-lead',
      creative: '#creativePage .creative-heading',
      gallery: '#galleryPage .gallery-heading',
      discover: '#discoveryPage .discovery-hero',
      datasets: '#workspacePage .dataset-heading',
      lora: '#loraPage .lora-hero',
      comfy: '#comfyPage .comfy-hero',
      management: '#managementPage .management-sources',
      prompts: '#archiveWorkspace .archive-header',
      characters: '#archiveWorkspace .archive-header',
    };
    let activeViewMotion = null;

    function restartCssMotion(element, className) {
      let secondFrame = 0;
      element.classList.remove(className);
      const firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => {
          element.classList.add(className);
          element.addEventListener('animationend', () => element.classList.remove(className), {once: true});
        });
      });
      return {
        cancel() {
          window.cancelAnimationFrame(firstFrame);
          if (secondFrame) window.cancelAnimationFrame(secondFrame);
          element.classList.remove(className);
        },
      };
    }

    function prefersReducedMotion() {
      return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    }

    function viewMotionTarget(view) {
      if (view === 'remote') {
        const usageMode = document.documentElement.dataset.usageMode || 'mac_remote';
        return document.querySelector(`#remotePage .remote-hero[data-usage-only="${usageMode}"]`);
      }
      const selector = VIEW_MOTION_SELECTORS[view];
      return selector ? document.querySelector(selector) : null;
    }

    function playViewEnter(view, customTarget) {
      if (prefersReducedMotion()) return;
      const target = customTarget || viewMotionTarget(view);
      if (!target) return;
      activeViewMotion?.cancel();
      if (target.animate) {
        activeViewMotion = target.animate(
          [
            {opacity: .92, transform: 'translateY(4px)'},
            {opacity: 1, transform: 'translateY(0)'},
          ],
          {duration: 165, easing: 'cubic-bezier(.22, 1, .36, 1)'},
        );
        return;
      }
      activeViewMotion = restartCssMotion(target, 'prompt-hub-view-enter');
    }
    window.playPromptHubViewEnter = playViewEnter;

    function playPromptHubStatusPulse(element) {
      if (prefersReducedMotion() || !element) return;
      if (!element.animate) {
        restartCssMotion(element, 'prompt-hub-status-pulse');
        return;
      }
      element.animate(
        [
          {opacity: .68, transform: 'translateY(1px)'},
          {opacity: 1, transform: 'translateY(0)'},
        ],
        {duration: 180, easing: 'cubic-bezier(.2, .75, .2, 1)'},
      );
    }
    window.playPromptHubStatusPulse = playPromptHubStatusPulse;

    async function setView(view, options = {}) {
      const run = ++navigationRun;
      if (document.body.dataset.appView === 'characters') window.SodaCharacters?.leave();
      if (window.SodaWorkbench?.handles(view)) { currentMode=view; return window.SodaWorkbench.open(view, options); }
      if (document.body.dataset.appView === 'tagger') {
        if (!await window.SodaWorkbench.saveBeforeNavigation() || run !== navigationRun) return;
      }
      window.SodaWorkbench?.hide();
      if (!Object.hasOwn(viewLabels, view)) throw new Error('这个页面暂不可用');
      const previousView = document.body.dataset.appView || '';
      const activeRoute = window.PromptHubNavigation.current();
      const targetRoute = options.route || {view};
      const sameNonWorkbench = !options.forceReload
        && previousView === view
        && activeRoute?.view === view
        && (view !== 'prompts' || targetRoute.source === undefined || (targetRoute.source || '') === (activeRoute.source || ''))
        && (view !== 'remote' || targetRoute.tab === undefined || (targetRoute.tab || '') === (activeRoute.tab || ''));
      if (sameNonWorkbench) {
        setNavMenu(false);
        document.querySelectorAll('.app-settings-menu').forEach(menu => { menu.open = false; });
        return;
      }
      const route = window.PromptHubNavigation.commit(
        targetRoute, options.historyMode || 'push'
      );
      document.body.dataset.appView = view;
      const navigationView = view === 'studio' ? 'projects' : view;
      setNavMenu(false);
      document.querySelectorAll('.app-settings-menu').forEach(menu => { menu.open = false; });
      $('#appNavCurrent').textContent = `当前：${viewLabels[view] || '首页'}`;
      const archiveMode = view === 'prompts' || view === 'characters';
      $('#homePage').hidden = view !== 'home';
      $('#studioProjectsPage').hidden = view !== 'projects';
      $('#creativePage').hidden = view !== 'creative';
      $('#galleryPage').hidden = view !== 'gallery';
      $('#discoveryPage').hidden = view !== 'discover';
      $('#workspacePage').hidden = view !== 'datasets';
      $('#loraPage').hidden = view !== 'lora';
      $('#comfyPage').hidden = view !== 'comfy';
      $('#remotePage').hidden = view !== 'remote';
      $('#managementPage').hidden = view !== 'management';
      $('#archiveWorkspace').hidden = !archiveMode;
      $('#studioPage').hidden = view !== 'studio';
      $('#studioSettingsPage').hidden = view !== 'settings';
      if (previousView && previousView !== view) playViewEnter(view);
      document.querySelectorAll('[data-view]').forEach(button => {
        if (button.classList.contains('app-nav-button')) {
          button.setAttribute('aria-current', button.dataset.view === navigationView ? 'page' : 'false');
        }
      });
      if (archiveMode) {
        await setMode(view, route.source);
        if (run === navigationRun) $('#query').focus({preventScroll: true});
      } else if (view === 'projects' && window.ensureStudioHome) {
        currentMode = view;
        await window.ensureStudioHome();
      } else if (view === 'studio' && window.ensureDatasetStudio) {
        currentMode = view;
        await window.ensureDatasetStudio(route);
      } else if (view === 'settings' && window.ensureStudioSettings) {
        currentMode = view;
        await window.ensureStudioSettings();
      } else if (view === 'creative' && window.ensureCreativeProject) {
        currentMode = view;
        await window.ensureCreativeProject();
      } else if (view === 'discover' && window.ensureHybridSearch) {
        currentMode = view;
        await window.ensureHybridSearch();
      } else if (view === 'gallery' && window.loadGallery) {
        currentMode = view;
        await window.loadGallery(route.kind || 'all');
      } else if (view === 'datasets' && window.ensureDatasetWorkspace) {
        currentMode = view;
        await window.ensureDatasetWorkspace();
      } else if (view === 'lora' && window.ensureLoraProject) {
        currentMode = view;
        await window.ensureLoraProject();
      } else if (view === 'comfy' && window.ensureComfyResults) {
        currentMode = view;
        await window.ensureComfyResults();
      } else if (view === 'remote' && window.ensureRemoteDevices) {
        currentMode = view;
        await window.ensureRemoteDevices(route);
      } else if (view === 'management') {
        currentMode = view;
        await Promise.all([loadSourceSyncStatus(), window.ensureSourceCenter ? window.ensureSourceCenter() : Promise.resolve()]);
      } else {
        currentMode = view;
      }
      if (run === navigationRun) window.PromptHubNavigation.restore(route);
    }
    window.setPromptHubView = setView;

    function showNavigationError(error) {
      window.PromptHubNavigation.restore(window.PromptHubNavigation.current());
      const targets = {creative:'#creativeSaveState', gallery:'#galleryStatus', datasets:'#datasetReviewToolsResult', remote:'#remoteTaskSummary', comfy:'#comfyStatus'};
      const target = $(targets[currentMode] || '#appNavCurrent');
      target.textContent = `页面读取失败：${error.message}。可以点击导航重试。`;
      console.error(error);
    }

    async function openExample() {
      await setView('prompts');
      $('#query').value = 'victorian military uniform';
      await searchPrompts();
    }

    async function importOcFile() {
      const file = $('#ocFile').files[0];
      if (!file) return;
      const button = $('#ocImportButton');
      button.disabled = true;
      button.textContent = '正在导入…';
      $('#ocImportMessage').textContent = '';
      try {
        const response = await fetch('/api/oc-manager/import?filename=' + encodeURIComponent(file.name), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: file});
        const result = await response.json();
        if (!response.ok) throw new Error(result.detail || `导入失败: ${response.status}`);
        $('#ocImportMessage').textContent = `已导入 ${formatNumber(result.characters_imported)} 个角色 · ${formatNumber(result.worlds_imported)} 个世界`;
        await Promise.all([loadStats(), loadOcWorlds()]);
        await searchCharacters();
      } catch (error) {
        $('#ocImportMessage').textContent = `导入失败：${error.message}`;
      } finally {
        button.disabled = false;
        button.textContent = '导入到本地角色库';
      }
    }

    async function saveMark(item) {
      const response = await fetch('/api/marks', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({source_id: item.source_id, external_id: item.external_id, favorite: Boolean(item.favorite), rating: item.user_rating || null, note: item.user_note || ''})
      });
      if (!response.ok) throw new Error(`保存失败: ${response.status}`);
      Object.assign(item, await response.json());
      $('#status').textContent = '收藏和备注已保存';
      await loadStats();
      await searchPrompts(false);
    }

    async function rebuild() {
      if(sourceSyncUi.busy || sourceSyncUi.rebuilding || sourceJobActive()) return;
      sourceSyncUi.rebuilding = true;
      sourceSyncUi.epoch++;
      sourceSyncUi.localMessage = true;
      lockSourceActions();
      const button = $('#importButton');
      const sourceMessage = $('#sourceSyncMessage');
      $('#sourceSyncDetails').innerHTML = '';
      $('#sourceSyncProgress').hidden = false;
      $('#sourceSyncProgress').removeAttribute('value');
      sourceMessage.dataset.tone = 'busy';
      button.disabled = true;
      button.textContent = '正在重建索引…';
      sourceMessage.textContent = '正在重建本地索引…';
      try {
        const response = await fetch('/api/import', {method: 'POST'});
        const result = await response.json();
        if (!response.ok) throw new Error(result.detail || `请求失败：${response.status}`);
        await refreshSourceViews({search:true});
        const failed = result.failed || [], skipped = result.skipped || [];
        const rebuilt = Object.keys(result.sources || {}).length;
        let message = `索引已更新，共 ${formatNumber(result.stats.entries)} 条资料`;
        if (rebuilt === 0) message = `没有任何来源被重建，现有 ${formatNumber(result.stats.entries)} 条资料保持不变`;
        if (skipped.length) message += `；${skipped.length} 个来源的本地目录不存在（${skipped.map(item => item.name).join('、')}）`;
        if (failed.length) message += `；${failed.length} 个来源本次失败：${failed.map(item => `${item.name} — ${item.message}`).join('；')}`;
        message += unresolvedMarkNotice(result);
        $('#sourceSyncDetails').innerHTML = unresolvedMarkDetails(result);
        sourceMessage.textContent = message;
        sourceMessage.dataset.tone = failed.length ? 'error' : 'success';
        $('#status').textContent = message;
      } catch (error) {
        sourceMessage.textContent = `重建失败：${error.message}`;
        sourceMessage.dataset.tone = 'error';
        $('#status').textContent = `重建失败：${error.message}`;
      } finally {
        button.disabled = false;
        button.textContent = '刷新本地资料';
        sourceSyncUi.rebuilding = false;
        $('#sourceSyncProgress').hidden = true;
        lockSourceActions();
      }
    }

    function sourceSyncError(error) {
      $('#sourceSyncMessage').dataset.tone = 'error';
      const continuing = sourceJobActive();
      $('#sourceSyncMessage').textContent = `${continuing ? '进度连接中断' : '操作未完成'}：${error.message}。${continuing ? '后台任务可能仍在运行，请重新连接进度，不要重复提交。' : '若请求已发出，请先刷新状态确认任务结果，再决定是否重试。'}`;
      $('#sourceSyncResume').hidden = !continuing;
      $('#sourceSyncProgress').hidden = true;
    }

    async function followSourceSyncJob(initialJob, onProgress = () => {}) {
      let job = initialJob;
      for (;;) {
        if(!job?.job_id || !['queued','running','completed','failed','canceled'].includes(job.status)) throw new Error('服务返回了无法识别的任务状态');
        renderSourceJob(job);
        onProgress(job);
        if(!sourceJobActive(job)) break;
        await new Promise(resolve => setTimeout(resolve,500));
        job = await fetchJsonWithTimeout(`/api/jobs/${encodeURIComponent(job.job_id)}`);
      }
      if(job.status !== 'completed') throw new Error(job.error || `资料更新${job.status === 'canceled' ? '已取消' : '失败'}`);
      return job.result || {};
    }

    async function runSourceSyncJob(body, onProgress = () => {}) {
      if(sourceSyncUi.busy || sourceSyncUi.rebuilding || sourceJobActive()) throw new Error('已有资料任务正在执行，请等待当前任务结束');
      sourceSyncUi.busy = true;
      sourceSyncUi.epoch++;
      sourceSyncUi.localMessage = false;
      lockSourceActions();
      $('#sourceSyncMessage').textContent = '正在建立更新任务…';
      $('#sourceSyncMessage').dataset.tone = 'busy';
      $('#sourceSyncDetails').innerHTML = '';
      $('#sourceSyncProgress').hidden = false;
      $('#sourceSyncProgress').removeAttribute('value');
      try {
        const payload = await fetchJsonWithTimeout('/api/sources/sync',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        return await followSourceSyncJob(payload.job,onProgress);
      } catch(error) {
        sourceSyncError(error);
        throw error;
      } finally {
        sourceSyncUi.busy = false;
        lockSourceActions();
      }
    }

    async function resumeSourceSync() {
      if(sourceSyncUi.busy || sourceSyncUi.rebuilding || !sourceJobActive()) return;
      sourceSyncUi.busy = true;
      sourceSyncUi.epoch++;
      sourceSyncUi.localMessage = false;
      lockSourceActions();
      try {
        await followSourceSyncJob(sourceSyncUi.job);
      } catch(error) {
        sourceSyncError(error);
      } finally {
        sourceSyncUi.busy = false;
        lockSourceActions();
      }
      if(!sourceJobActive()) await loadSourceSyncStatus();
    }

    async function refreshSourceViews({search = false} = {}) {
      const updates = [loadStats(),loadSourceSyncStatus()];
      if(search) updates.push(searchPrompts());
      const results = await Promise.allSettled(updates);
      if(results.some(item => item.status === 'rejected')) $('#sourceSyncSummary').textContent = '任务结果已保留，但部分统计或搜索结果未能刷新。请稍后刷新状态，不必重复更新资料库。';
    }

    async function installRecommendedSources() {
      if (!homeMissingSources.length) return;
      const list = homeMissingSources.map(item => `• ${item.name}（${item.license === 'unknown' ? '上游未明确许可证，仅建议个人研究使用' : sourceLicenseLabel(item.license)}）`).join('\n');
      const visualNote = homeMissingSources.some(item => item.source_id === 'kisegaeningyou') ? '\n\n视觉参照库包含较多图片，下载时间和空间占用会更高。' : '';
      if (!confirm(`将以下公开资料下载到本机，并建立检索索引：\n\n${list}${visualNote}\n\n继续安装吗？`)) return;
      const button = $('#homeSourceInstall'), skip = $('#homeSourceSkip'), panel = $('#homeSourceProgress'), bar = $('#homeSourceProgressBar'), message = $('#homeSourceProgressMessage');
      button.disabled = true;
      skip.disabled = true;
      button.textContent = '正在安装…';
      panel.hidden = false;
      message.textContent = '正在建立后台任务…';
      try {
        const sourceIds = homeMissingSources.map(item => item.source_id);
        const result = await runSourceSyncJob({source_ids: sourceIds, clone_missing: true}, job => {
          bar.max = Math.max(Number(job.progress_total) || 1, 1);
          bar.value = Math.min(Number(job.progress_current) || 0, bar.max);
          message.textContent = job.progress_message || '正在准备资料…';
        });
        await refreshSourceViews({search:true});
        const failed = [...(result.sources || []).filter(item => item.status === 'failed'),...(result.index_failed || [])];
        if (failed.length) {
          message.textContent = `${failed.length} 个资料库没有安装成功：${failed.map(item => item.name).join('、')}。可以稍后重试。`;
        } else {
          message.textContent = `资料准备完成：新安装 ${result.cloned || 0} 个资料库，本地索引已经更新。`;
        }
      } catch (error) {
        message.textContent = `安装没有完成：${error.message}。请检查网络后重试。`;
      } finally {
        button.disabled = false;
        skip.disabled = false;
        button.textContent = '安装推荐资料库';
        lockSourceActions();
      }
    }

    function skipRecommendedSources() {
      if (!homeMissingSources.length) return;
      localStorage.setItem(sourceSetupSkipKey, sourceSetupSignature(homeMissingSources));
      $('#homeSourceSetup').hidden = true;
    }

    async function syncPublicSources(sourceId = '', button = $('#sourceSyncButton')) {
      const label = button.textContent;
      button.disabled = true;
      button.textContent = '正在检查资料源…';
      try {
        const result = await runSourceSyncJob({source_ids: sourceId ? [sourceId] : [], clone_missing: false});
        const epoch = sourceSyncUi.epoch;
        await refreshSourceViews();
        if(epoch === sourceSyncUi.epoch) $('#sourceSyncMessage').textContent = sourceSyncResultMessage(result);
      } catch (error) {
        sourceSyncError(error);
      } finally {
        button.disabled = false;
        button.textContent = label;
        lockSourceActions();
      }
    }

    async function cloneSource(sourceId, button) {
      const source = sourceSyncUi.sources.find(item => item.source_id === sourceId);
      if(!confirm(`拉取 ${source?.name || sourceId} 到本机并建立索引？${source?.source_id === 'kisegaeningyou' ? '该资料库含较多图片，可能需要几分钟。' : ''}\n许可证：${sourceLicenseLabel(source?.license || 'unknown')}。不会覆盖已有非空目录。`)) return;
      button.disabled = true;
      button.textContent = '拉取中';
      try {
        const result = await runSourceSyncJob({source_ids: [sourceId], clone_missing: true});
        const epoch = sourceSyncUi.epoch;
        await refreshSourceViews({search:true});
        if(epoch === sourceSyncUi.epoch) $('#sourceSyncMessage').textContent = sourceSyncResultMessage(result);
      } catch (error) {
        sourceSyncError(error);
      } finally {
        button.disabled = false;
        button.textContent = '拉取';
        lockSourceActions();
      }
    }

    $('#searchButton').addEventListener('click', runSearch);
    $('#query').addEventListener('keydown', event => { if (event.key === 'Enter') runSearch(); });
    let artistTimer;
    $('#naiArtist').addEventListener('input', event => {
      clearTimeout(artistTimer);
      if (event.isComposing) return;
      const lastSearch = archiveSearchRun;
      artistTimer = setTimeout(() => {
        if (currentMode === 'prompts' && lastSearch === archiveSearchRun && !$('#naiRecipeFilters').hidden) {
          runSearch().catch(error => { $('#status').textContent = error.message; });
        }
      }, 250);
    });
    $('#naiArtist').addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) {
        clearTimeout(artistTimer);
        runSearch().catch(error => { $('#status').textContent = error.message; });
      }
    });
    $('#naiLowStep').addEventListener('change', searchPrompts);
    $('#kind').addEventListener('change', searchPrompts);
    $('#safety').addEventListener('change', searchPrompts);
    $('#source').addEventListener('change', () => handleSourceChange().catch(error => { $('#status').textContent = error.message; }));
    ['#animadexCopyright', '#animadexHair', '#animadexEyes', '#sodaLine'].forEach(selector => $(selector).addEventListener('change', searchPrompts));
    $('#ocWorld').addEventListener('change', searchCharacters);
    async function turnArchivePage(delta) {
      if (archivePage + delta < 1 || (archivePage + delta - 1) * archivePageSize >= archiveTotal) return;
      archivePage += delta;
      await searchPrompts(false);
      if (!$('#naiRecipeFilters').hidden) window.scrollTo({top:0, behavior:'instant'});
      else $('#archivePagination').scrollIntoView({block:'nearest'});
    }
    $('#archivePreviousPage').addEventListener('click', () => turnArchivePage(-1));
    $('#archiveNextPage').addEventListener('click', () => turnArchivePage(1));
    $('#appNavToggle').addEventListener('click', event => setNavMenu(event.currentTarget.getAttribute('aria-expanded') !== 'true'));
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !$('#languageSettings').hidden || $('#appSettingsMenu').open) return;
      if ($('#appNavToggle').getAttribute('aria-expanded') === 'true') {
        setNavMenu(false);
        $('#appNavToggle').focus();
      }
    });
    $('#sourceScope').querySelectorAll('button').forEach(button =>
      button.addEventListener('click', () => filterSourceRows(button.dataset.scope)));
    document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => setView(button.dataset.view).catch(showNavigationError)));
    document.querySelectorAll('[data-start]').forEach(button => button.addEventListener('click', () => {
      const {start: view, startEngine: engine} = button.dataset;
      setView(view, engine ? {route: {view, engine}} : {}).catch(showNavigationError);
    }));
    $('#exampleButton').addEventListener('click', openExample);
    $('#ocFile').addEventListener('change', event => {
      const file = event.target.files[0];
      $('#ocFileName').textContent = file ? `${file.name} · ${(file.size / 1024).toFixed(1)} KiB` : '尚未选择文件';
      $('#ocImportButton').disabled = !file;
      $('#ocImportMessage').textContent = '';
    });
    $('#ocImportButton').addEventListener('click', importOcFile);
    $('#sourceMappingSource').addEventListener('change',fillMappingForm);
    $('#sourceMappingMode').addEventListener('change',updateSourceModeFields);
    $('#sourceMappingForm').addEventListener('submit',async event=>{
      event.preventDefault();
      if(sourceSyncUi.busy || sourceSyncUi.rebuilding || sourceJobActive()) return;
      const button=$('#sourceMappingSave'), message=$('#sourceMappingMessage'); button.disabled=true;
      try {
        const local=$('#sourceMappingMode').value==='local';
        const payload=local?{path:$('#sourceMappingPath').value,data_path:$('#sourceMappingSource').value==='animadex'?$('#sourceMappingDataPath').value || null:null}:{mode:'remote'};
        await fetchJsonWithTimeout(`/api/sources/${encodeURIComponent($('#sourceMappingSource').value)}/${local?'local-mapping':'source-mode'}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        message.textContent=local?'本地映射已保存。点击“刷新本地资料”读取目录；原文件不会改变。':'已选择 GitHub URL。可下载资料库或检查更新；原映射目录与文件已保留。';
        await loadSourceSyncStatus(); await window.ensureSourceCenter?.();
      } catch(error) { message.textContent=`来源设置未保存：${error.message}`; }
      finally { button.disabled=false; lockSourceActions(); }
    });

    $('#favoritesOnly').addEventListener('click', event => {
      const active = event.currentTarget.getAttribute('aria-pressed') === 'true';
      event.currentTarget.setAttribute('aria-pressed', String(!active));
      event.currentTarget.textContent = active ? '☆ 只看我的收藏' : '★ 正在只看收藏';
      searchPrompts();
    });
    $('#onlyWithVisuals').addEventListener('click', event => {
      const active = event.currentTarget.getAttribute('aria-pressed') === 'true';
      event.currentTarget.setAttribute('aria-pressed', String(!active));
      event.currentTarget.textContent = active ? '▣ 只看有图片的资料' : '▣ 正在只看有图片的资料';
      searchPrompts();
    });
    $('#results').addEventListener('click', async event => {
      const characterButton = event.target.closest('[data-character-action="details"]');
      if (characterButton) {
        const card = characterButton.closest('.character-card');
        const item = currentCharacters[Number(card.dataset.characterIndex)];
        if (currentMode === 'characters' && item) window.SodaCharacters.open(item, card);
        return;
      }
      const actionButton = event.target.closest('[data-personal-action]');
      if (!actionButton) return;
      const card = actionButton.closest('.card');
      const item = currentResults[Number(card.dataset.resultIndex)];
      const action = actionButton.dataset.personalAction;
      if (action === 'note-toggle') {
        const editor = card.querySelector('.note-editor');
        editor.hidden = !editor.hidden;
        if (!editor.hidden) editor.querySelector('textarea').focus();
        return;
      }
      if (action === 'favorite') item.favorite = !item.favorite;
      if (action === 'rating') {
        const selected = Number(actionButton.dataset.rating);
        item.user_rating = item.user_rating === selected ? null : selected;
      }
      if (action === 'note-save') item.user_note = card.querySelector('textarea').value;
      try { await saveMark(item); } catch (error) { $('#status').textContent = '保存失败，请重试'; console.error(error); await searchPrompts(); }
    });
    $('#importButton').addEventListener('click', rebuild);
    $('#sourceSyncButton').addEventListener('click', () => syncPublicSources());
    $('#sourceSyncRefresh').addEventListener('click', () => loadSourceSyncStatus());
    $('#sourceSyncResume').addEventListener('click', resumeSourceSync);
    $('#homeSourceInstall').addEventListener('click', installRecommendedSources);
    $('#homeSourceSkip').addEventListener('click', skipRecommendedSources);
    window.loadPromptHubStats = loadStats;
    window.addEventListener('DOMContentLoaded', () => {
      const route = window.PromptHubNavigation.read();
      setView(route.view, {route, historyMode: 'replace'}).catch(showNavigationError);
    }, {once: true});
    $('#tagLanguageToggle').addEventListener('click', window.toggleTagDisplayLanguage);
    document.addEventListener('click', event => { const menu=$('#appSettingsMenu'); if(menu?.open && !menu.contains(event.target) && !$('#languageSettings').contains(event.target)) menu.open=false; });
    document.addEventListener('keydown', event => { const menu=$('#appSettingsMenu'); if(event.key==='Escape' && menu?.open && $('#languageSettings').hidden) { menu.open=false; menu.querySelector('summary').focus(); } });
    $('#languageSettingsToggle').addEventListener('click', () => setLanguageSettings($('#languageSettings').hidden));
    $('#closeLanguageSettings').addEventListener('click', () => setLanguageSettings(false, true));
    document.addEventListener('pointerdown', event => {
      if (!$('#languageSettings').hidden && !$('#languageSettings').contains(event.target) && !$('#languageSettingsToggle').contains(event.target)) setLanguageSettings(false);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !$('#languageSettings').hidden) {
        event.preventDefault();
        setLanguageSettings(false, true);
      }
    });
    window.addEventListener('resize', () => setLanguageSettings(false));
    const initialStats=loadStats();
    Promise.all([initialStats, loadOcWorlds(), loadSourceSyncStatus()]).catch(error => { $('#status').textContent = '读取失败，请刷新页面'; console.error(error); });
