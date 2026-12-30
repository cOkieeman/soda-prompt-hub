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
