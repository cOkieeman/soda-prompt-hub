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

    /* @include shell/tags_cards.js */

    /* @include shell/stats_filters.js */

    /* @include shell/source_panel.js */

    /* @include shell/archive_search.js */

    /* @include shell/navigation.js */

    /* @include shell/imports_marks.js */

    /* @include shell/source_sync.js */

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
