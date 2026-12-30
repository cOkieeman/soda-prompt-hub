  function normalizeTriggerGroups(raw) {
    const list = (Array.isArray(raw) ? raw : [raw])
      .map(entry => String(entry || "").trim())
      .filter(Boolean);
    const seen = new Set();
    return list.filter(item => {
      const k = item.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  function splitTriggerWords(raw) {
    const parts = (Array.isArray(raw) ? raw : [raw]).flatMap(entry =>
      String(entry || "").split(/[,，\n]+/).map(s => s.trim()).filter(Boolean)
    );
    const seen = new Set();
    return parts.filter(item => {
      const k = item.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  function studioLoraEntry(item) {
    const groups = normalizeTriggerGroups(item.trigger_groups ?? item.trigger_words ?? []);
    const groupMode = item.group_mode !== false;
    const triggers = splitTriggerWords(groups);
    const active = Array.isArray(item.active_triggers)
      ? (groupMode ? normalizeTriggerGroups(item.active_triggers) : splitTriggerWords(item.active_triggers))
      : (groupMode ? [...groups] : [...triggers]);
    return {
      lora_id: String(item.lora_id || item.relative_path || item.name || ""),
      name: String(item.name || item.relative_path || ""),
      relative_path: String(item.relative_path || item.name || ""),
      strength: Number.isFinite(Number(item.strength)) ? Number(item.strength) : 0.8,
      clip_strength: Number.isFinite(Number(item.clip_strength)) ? Number(item.clip_strength) : (Number.isFinite(Number(item.strength)) ? Number(item.strength) : 0.8),
      enabled: item.enabled !== false,
      preview_url: String(item.preview_url || item.preview_urls?.[0] || ""),
      group_mode: groupMode,
      trigger_groups: groups,
      trigger_words: triggers,
      active_triggers: active,
    };
  }
  let expandedLoraKey = null;
  let loraPanelCollapsed = (() => { try { return localStorage.getItem("soda-studio-lora-collapsed-v1") === "1"; } catch { return false; } })();
  function studioLoraKey(item, idx) {
    return String(item?.lora_id || item?.relative_path || item?.name || idx);
  }
  function renderStudioLoras() {
    const panel = $("#studioLoraPanel");
    if (!panel || !state.project) return;
    const recipe = state.project.studio;
    const isComfy = recipe.backend === "comfyui";
    panel.hidden = !isComfy;
    if (!isComfy) return;
    const loras = Array.isArray(recipe.loras) ? recipe.loras : [];
    const activeCount = loras.filter(item => item.enabled !== false).length;
    const countEl = $("#studioLoraCount");
    if (countEl) countEl.textContent = loras.length === activeCount ? String(loras.length) : `${activeCount}/${loras.length}`;
    const collapseBtn = $("#studioLoraCollapseToggle");
    if (collapseBtn) collapseBtn.setAttribute("aria-expanded", String(!loraPanelCollapsed));
    panel.classList.toggle("is-collapsed", loraPanelCollapsed);
    const listEl = $("#studioLoraList");
    if (!listEl) return;
    listEl.hidden = loraPanelCollapsed;
    if (loraPanelCollapsed) return;
    if (!loras.length) {
      listEl.innerHTML = '<p class="studio-lora-empty">尚未挂载附加 LoRA（不限数量）。点「+ 挑选 LoRA」或从「模型与 LoRA」库一键挂入。</p>';
      return;
    }
    listEl.innerHTML = loras.map((item, idx) => {
      const on = item.enabled !== false;
      const key = studioLoraKey(item, idx);
      const groupMode = item.group_mode !== false;
      const groups = normalizeTriggerGroups(item.trigger_groups ?? item.trigger_words ?? []);
      const words = splitTriggerWords(groups);
      const units = groupMode ? groups : words;
      const activeSet = new Set(
        (groupMode ? normalizeTriggerGroups(item.active_triggers ?? groups) : splitTriggerWords(item.active_triggers ?? words))
          .map(t => t.toLowerCase())
      );
      const activeUnitCount = units.filter(u => activeSet.has(u.toLowerCase())).length;
      const isExpanded = Boolean(units.length) && expandedLoraKey === key;
      const thumb = item.preview_url
        ? `<img class="studio-lora-thumb" src="${escape(item.preview_url)}" alt="" loading="lazy">`
        : '<span class="studio-lora-thumb is-placeholder">L</span>';
      const hasMultiWordGroup = groups.some(g => /[,，\n]/.test(g));
      const tipText = item.relative_path && item.relative_path !== item.name ? `${item.name}\n${item.relative_path}` : item.name;
      const trigBtn = units.length
        ? `<button type="button" class="studio-lora-trig-toggle${activeUnitCount < units.length ? ' is-filtered' : ''}" data-studio-lora-expand="${idx}" aria-expanded="${isExpanded}" title="点击展开或收起触发词开关">词 ${activeUnitCount}/${units.length}<i aria-hidden="true"></i></button>`
        : '<span class="studio-lora-no-trig">无触发词</span>';
      const triggerChips = isExpanded
        ? `<div class="studio-lora-triggers${groupMode ? ' is-group-mode' : ''}">
            <div class="studio-lora-triggers-head">
              <span class="studio-lora-triggers-label">触发词开关</span>
              ${hasMultiWordGroup ? `<button type="button" class="studio-trigger-mode-btn" data-studio-lora-group-mode="${idx}" aria-pressed="${groupMode}" title="分组模式按套一键启停，关闭后拆成单词微调">分组 ${groupMode ? '开' : '关'}</button>` : ''}
              ${units.length >= 2 ? `<button type="button" class="studio-trigger-bulk" data-studio-lora-triggers-all="${idx}">全开</button><button type="button" class="studio-trigger-bulk" data-studio-lora-triggers-none="${idx}">全关</button>` : ''}
            </div>
            <div class="studio-lora-triggers-body">
              ${units.map((unit, tIdx) => {
                const active = activeSet.has(unit.toLowerCase());
                return `<button type="button" class="studio-trigger-chip${groupMode && unit.includes(',') ? ' is-group-pill' : ''}" data-studio-lora-trigger="${idx}" data-trigger-index="${tIdx}" aria-pressed="${active}" title="${escape(unit)}"><span>${active ? '✓' : '○'}</span><b data-i18n-ignore>${escape(unit)}</b></button>`;
              }).join("")}
            </div>
          </div>`
        : '';
      return `<article class="studio-lora-item${on ? '' : ' is-muted'}${isExpanded ? ' is-expanded' : ''}" data-studio-lora-index="${idx}">
        <div class="studio-lora-main">
          ${thumb}
          <div class="studio-lora-top">
            <strong class="studio-lora-name"${units.length ? ` data-studio-lora-expand="${idx}" role="button" tabindex="0"` : ''} data-i18n-ignore title="${escape(tipText)}">${escape(item.name)}</strong>
            <button type="button" class="studio-lora-toggle" data-studio-lora-toggle="${idx}" aria-pressed="${on}" title="${on ? '暂不启用此 LoRA' : '启用此 LoRA'}">${on ? '✓' : '○'}</button>
            <button type="button" class="studio-lora-remove" data-studio-lora-remove="${idx}" aria-label="移除 LoRA" title="移除 LoRA">×</button>
          </div>
          <div class="studio-lora-sub">
            <input type="number" class="studio-lora-strength-input" min="-2" max="2" step="0.05" value="${escape(item.strength ?? 0.8)}" data-studio-lora-strength="${idx}" aria-label="LoRA 强度" title="LoRA 强度">
            ${trigBtn}
          </div>
        </div>
        ${triggerChips}
      </article>`;
    }).join("");
  }
  function addStudioLora(item) {
    if (!state.project) return;
    const recipe = state.project.studio;
    if (!Array.isArray(recipe.loras)) recipe.loras = [];
    const entry = studioLoraEntry(item);
    const exists = recipe.loras.find(row => (row.lora_id && row.lora_id === entry.lora_id) || row.relative_path === entry.relative_path);
    loraPanelCollapsed = false;
    try { localStorage.setItem("soda-studio-lora-collapsed-v1", "0"); } catch {}
    if (exists) {
      exists.enabled = true;
      if ((exists.trigger_groups?.length || exists.trigger_words?.length)) expandedLoraKey = studioLoraKey(exists, 0);
      notice(`已启用 LoRA：${exists.name}`);
    } else {
      recipe.loras.push(entry);
      if (entry.trigger_groups.length) expandedLoraKey = studioLoraKey(entry, recipe.loras.length - 1);
      notice(`已挂载 LoRA：${entry.name}${entry.trigger_words.length ? `（已默认开启 ${entry.trigger_words.length} 个触发词，可点按关闭不需要的词）` : ''}`);
    }
    renderStudioLoras();
    markChanged();
  }
  let loraPickerCatalog = null;
  let loraPickerFolder = "";
  let loraPickerQuery = "";
  let loraPickerDialog = null;
  function detectWorkflowFamily() {
    const recipe = state.project?.studio;
    const wf = (state.bootstrap?.workflows || []).find(w => w.profile_id === recipe?.workflow_id);
    const hint = `${wf?.label || ''} ${wf?.profile_id || ''} ${recipe?.wildcard_v2?.family || ''}`.toLowerCase();
    for (const key of ["anima", "krea2", "moss", "illustrious", "noobai", "flux", "sdxl"]) {
      if (hint.includes(key)) return key;
    }
    return "";
  }
  function ensureLoraPickerDialog() {
    if (loraPickerDialog) return loraPickerDialog;
    loraPickerDialog = document.createElement("dialog");
    loraPickerDialog.id = "studioLoraPickerDialog";
    loraPickerDialog.className = "studio-lora-picker-dialog";
    loraPickerDialog.innerHTML = `<header class="studio-lora-picker-head"><div><h2>挑选附加 LoRA</h2><p id="studioLoraPickerMeta">不限数量；挂载后触发词默认开启，可逐个点按关闭多余服装词。</p></div><button type="button" id="studioLoraPickerClose" aria-label="关闭">✕</button></header>
      <div class="studio-lora-picker-controls"><input type="search" id="studioLoraPickerSearch" placeholder="搜索 LoRA 名称、触发词、路径或标签…"><div id="studioLoraPickerFolders" class="studio-lora-picker-folders"></div></div>
      <div id="studioLoraPickerGrid" class="studio-lora-picker-grid"></div>`;
    document.body.appendChild(loraPickerDialog);
    loraPickerDialog.addEventListener("click", event => {
      if (event.target === loraPickerDialog) {
        const r = loraPickerDialog.getBoundingClientRect();
        if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) loraPickerDialog.close();
        return;
      }
      if (event.target.closest("#studioLoraPickerClose")) { loraPickerDialog.close(); return; }
      const folderBtn = event.target.closest("[data-picker-folder]");
      if (folderBtn) {
        loraPickerFolder = folderBtn.dataset.pickerFolder || "";
        renderLoraPickerGrid();
        return;
      }
      const pickBtn = event.target.closest("[data-picker-lora-id]");
      if (pickBtn && loraPickerCatalog) {
        const id = pickBtn.dataset.pickerLoraId;
        const item = loraPickerCatalog.find(row => String(row.lora_id || row.relative_path) === id);
        if (!item || !state.project) return;
        const recipe = state.project.studio;
        if (!Array.isArray(recipe.loras)) recipe.loras = [];
        const existingIdx = recipe.loras.findIndex(row => (row.lora_id && row.lora_id === id) || row.relative_path === item.relative_path);
        if (existingIdx >= 0) {
          recipe.loras.splice(existingIdx, 1);
          renderStudioLoras();
          markChanged();
        } else {
          addStudioLora(item);
        }
        renderLoraPickerGrid();
      }
    });
    loraPickerDialog.querySelector("#studioLoraPickerSearch").addEventListener("input", event => {
      loraPickerQuery = event.target.value;
      renderLoraPickerGrid();
    });
    return loraPickerDialog;
  }
  function renderLoraPickerGrid() {
    if (!loraPickerDialog || !loraPickerCatalog) return;
    const foldersMap = new Map();
    for (const item of loraPickerCatalog) {
      const root = String(item.relative_path || "").replaceAll("\\", "/").split("/")[0] || "未分类";
      foldersMap.set(root, (foldersMap.get(root) || 0) + 1);
    }
    const folders = [...foldersMap.entries()].sort((a, b) => a[0].localeCompare(b[0], "zh-CN"));
    loraPickerDialog.querySelector("#studioLoraPickerFolders").innerHTML =
      `<button type="button" data-picker-folder="" aria-pressed="${!loraPickerFolder}">全部 (${loraPickerCatalog.length})</button>` +
      folders.map(([name, count]) => `<button type="button" data-picker-folder="${escape(name)}" aria-pressed="${loraPickerFolder === name}" data-i18n-ignore>${escape(name)} (${count})</button>`).join("");
    const needle = loraPickerQuery.trim().toLowerCase();
    const matched = loraPickerCatalog.filter(item => {
      const root = String(item.relative_path || "").replaceAll("\\", "/").split("/")[0] || "未分类";
      if (loraPickerFolder && root !== loraPickerFolder) return false;
      if (!needle) return true;
      return [item.name, item.relative_path, item.base_model, item.model_family, ...(item.trigger_words || []), ...(item.tags || [])].join(" ").toLowerCase().includes(needle);
    });
    const selectedKeys = new Set((state.project?.studio?.loras || []).map(r => r.lora_id || r.relative_path));
    const visible = matched.slice(0, 60);
    loraPickerDialog.querySelector("#studioLoraPickerMeta").textContent =
      `共匹配 ${matched.length} 个 LoRA${matched.length > visible.length ? `（当前显示前 ${visible.length} 个，输入关键词可继续缩小）` : ''} · 已挂载 ${selectedKeys.size} 个（不限数量）`;
    loraPickerDialog.querySelector("#studioLoraPickerGrid").innerHTML = visible.length
      ? visible.map(item => {
          const id = String(item.lora_id || item.relative_path);
          const picked = selectedKeys.has(id) || selectedKeys.has(item.relative_path);
          const preview = item.preview_urls?.[0];
          const triggers = splitTriggerWords(item.trigger_words || []);
          return `<article class="studio-lora-pick-card${picked ? ' is-picked' : ''}">
            ${preview ? `<img src="${escape(preview)}" alt="" loading="lazy">` : '<div class="studio-lora-pick-empty">暂无预览</div>'}
            <div class="studio-lora-pick-body">
              <strong data-i18n-ignore>${escape(item.name)}</strong>
              <small data-i18n-ignore>${escape(item.relative_path || '')}</small>
              ${triggers.length ? `<span class="studio-lora-pick-trig" data-i18n-ignore>触发词：${escape(triggers.slice(0, 4).join(', '))}${triggers.length > 4 ? ` +${triggers.length - 4}` : ''}</span>` : ''}
            </div>
            <button type="button" data-picker-lora-id="${escape(id)}" aria-pressed="${picked}">${picked ? '✓ 已挂（点此移除）' : '+ 挂载'}</button>
          </article>`;
        }).join("")
      : '<p class="studio-lora-empty">当前筛选下没有匹配的 LoRA。</p>';
  }
  async function openLoraPicker() {
    const dlg = ensureLoraPickerDialog();
    dlg.showModal();
    const cached = window.SodaRemoteCatalog?.getLoras?.();
    if (cached?.length || window.SodaRemoteCatalog?.lorasLoaded?.()) {
      if (loraPickerCatalog !== cached) loraPickerFolder = "";
      loraPickerCatalog = cached;
    } else if (!loraPickerCatalog?.length) {
      dlg.querySelector("#studioLoraPickerMeta").textContent = "正在读取本地 LoRA 清单…";
      try {
        const res = await window.loadPromptHubResourceCatalog("/api/windows-loras", {limit: 500});
        loraPickerCatalog = res.results || [];
      } catch (err) {
        dlg.querySelector("#studioLoraPickerMeta").textContent = `读取 LoRA 清单失败：${err.message}`;
        return;
      }
    }
    const family = detectWorkflowFamily();
    if (family && !loraPickerFolder) {
      const folderNames = [...new Set(loraPickerCatalog.map(i => String(i.relative_path || "").replaceAll("\\", "/").split("/")[0] || "").filter(Boolean))];
      const matchFolder = folderNames.find(f => f.toLowerCase() === family)
        || folderNames.find(f => f.toLowerCase().startsWith(family + "_") || f.toLowerCase().startsWith(family + "-"))
        || folderNames.find(f => f.toLowerCase().includes(family));
      if (matchFolder) loraPickerFolder = matchFolder;
    }
    renderLoraPickerGrid();
  }
