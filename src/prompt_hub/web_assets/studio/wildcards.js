  function mountWildcardV2Slots(container, slots = v2Slots) {
    container.innerHTML = slots.map(([key, label, modes]) => {
      const nameId = `studioV2-${key}-label`;
      const editorId = `studioV2-${key}-editor`;
      const textKey = key === "layout" ? "layout_text" : key;
      const poolList = v2PairedPoolLists[key] || "studioWildcardV2Pools";
      const theme = key === "lighting" ?
        '<div class="studio-wildcard-v2-theme" data-v2-theme><span>主題包 · 服裝、動作、場景</span><span>整組隨機</span></div>' : "";
      return `${theme}<div class="studio-wildcard-v2-slot" data-v2-category="${key}">
        <span class="studio-wildcard-v2-name" id="${nameId}">${label}</span>
        <div class="studio-wildcard-v2-entry">
          <input type="text" data-v2-setting="${textKey}" data-v2-short maxlength="4000" spellcheck="false" autocomplete="off" aria-labelledby="${nameId}" hidden>
          <span data-v2-summary hidden></span>
          <input type="text" data-v2-setting="${key}_pool" data-v2-pool list="${poolList}" maxlength="4000" spellcheck="false" autocomplete="off" aria-labelledby="${nameId}" hidden>
          <span data-v2-workflow hidden>沿用工作流</span>
          <button type="button" data-v2-expand="${key}" aria-controls="${editorId}" aria-expanded="false" hidden>展開</button>
        </div>
        <div class="studio-wildcard-v2-modes" role="group" aria-labelledby="${nameId}">
          ${modes.map(([value, text, tip]) => `<button type="button" data-v2-mode="${value}" aria-label="${tip || text}" aria-pressed="false">${text}</button>`).join("")}
        </div>
        <div id="${editorId}" class="studio-wildcard-v2-editor" hidden>
          <textarea rows="5" data-v2-setting="${textKey}" data-v2-long maxlength="4000" spellcheck="false" aria-labelledby="${nameId}"></textarea>
          <span data-v2-length aria-hidden="true"></span>
        </div>
      </div>`;
    }).join("");
  }

  function renderWildcardV2Slot(slot, settings, defaults) {
    const key = slot.dataset.v2Category;
    const soda = settings.layout === "soda";
    const storedMode = settings[`${key}_mode`] ?? (key === "style" ? "none" : slot.querySelector("[data-v2-mode]").dataset.v2Mode);
    const mode = soda && ["random", "wildcard"].includes(storedMode) ? "none" : storedMode;
    const editingCharacter = key === "character" && state.v2CharacterEditing && !soda;
    const fixed = mode === "fixed" || editingCharacter;
    const text = settings[key === "layout" ? "layout_text" : key] || "";
    const expanded = fixed && state.v2Editor === key;
    const short = slot.querySelector("[data-v2-short]");
    const editor = slot.querySelector("[data-v2-long]");
    const summary = slot.querySelector("[data-v2-summary]");
    const expand = slot.querySelector("[data-v2-expand]");
    const pool = slot.querySelector("[data-v2-pool]");
    const long = /[\r\n]/.test(text) || text.length > 50;
    const showSummary = expanded || (long && document.activeElement !== short);

    slot.querySelectorAll("[data-v2-mode]").forEach(button => {
      button.hidden = soda && ["random", "wildcard"].includes(button.dataset.v2Mode);
      button.setAttribute("aria-pressed", String(button.dataset.v2Mode === mode));
    });
    short.hidden = !fixed || showSummary;
    short.placeholder = translated(key === "character" ? "輸入角色名或 OC 觸發詞" : "輸入固定詞");
    if (!showSummary && short.value !== text) short.value = text;
    summary.hidden = !fixed || !showSummary;
    summary.textContent = expanded ? translated("編輯中") : text;
    pool.hidden = fixed || !["random", "wildcard"].includes(mode);
    const defaultPools = defaults[key] || [];
    pool.placeholder = defaultPools.length === 1 ? defaultPools[0].split("/").at(-1).replace(/__$/, "") :
      translated(key === "style" ? "選擇詞池" : "預設詞池");
    const poolText = settings[`${key}_pool`] ?? (key === "style" && mode === "wildcard" ? settings.style : "") ?? "";
    if (pool.value !== poolText) pool.value = poolText;
    pool.title = poolText || defaultPools.join("\n");
    const omitted = slot.querySelector("[data-v2-workflow]");
    omitted.hidden = mode !== "none" && mode !== "preset";
    omitted.textContent = mode === "preset" ? selectedWorkflow()?.label || translated("沿用工作流") : translated("留空");
    omitted.title = omitted.textContent;
    expand.hidden = !fixed || (!long && !expanded);
    expand.textContent = translated(expanded ? "收起" : "展開");
    expand.setAttribute("aria-expanded", String(expanded));
    editor.parentElement.hidden = !expanded;
    if (editor.value !== text) editor.value = text;
    slot.querySelector("[data-v2-length]").textContent = `${text.length} ${translated("字元")}`;
  }

  function renderWildcardV2PairOptions(familyDefaults) {
    for (const [slot, listId] of Object.entries(v2PairedPoolLists)) {
      const pools = [...new Set(["design", "world"].flatMap(preset => familyDefaults[preset]?.[slot] || []))];
      replaceWildcardV2PoolOptions($("#" + listId), pools);
    }
  }

  function renderSodaPoolOptions(select, pools, selected) {
    const keys = Object.keys(pools).sort();
    const missing = !Object.hasOwn(pools, selected);
    const signature = JSON.stringify([keys, missing ? selected : ""]);
    if (select.dataset.catalogue !== signature) {
      const locale = window.promptHubI18n?.getLocale() || "zh-CN";
      const label = key => window.promptHubStudioI18n.sodaPoolName(key, locale);
      const groups = new Map();
      select.replaceChildren();
      if (missing && keys.length) {
        const option = new Option(selected, selected);
        option.disabled = true;
        select.add(option);
      }
      for (const key of keys) {
        const parts = key.split("/");
        const leaf = parts.pop();
        const path = parts.join("/");
        if (path && !groups.has(path)) {
          const group = document.createElement("optgroup");
          group.label = parts.map(label).join(" / ");
          select.appendChild(group);
          groups.set(path, group);
        }
        const group = groups.get(path);
        const name = leaf === "all" && group ? group.label + " · " + label(leaf) : label(leaf);
        const option = new Option(name, key);
        option.title = key;
        (group || select).appendChild(option);
      }
      select.dataset.catalogue = signature;
    }
    select.value = selected;
    select.disabled = !keys.length;
  }

  function renderSodaPools(settings) {
    const panel = $("#studioSodaPools");
    const family = settings.family || "anima";
    const pools = state.sodaFamilies?.[family] || {};
    const selected = settings.soda_pool || "all_pure_2d";
    const variants = pools[selected];
    const wide = panel.querySelector('[data-v2-setting="soda_wide"]');
    wide.checked = Boolean(settings.soda_wide);
    wide.disabled = !(wide.checked ? variants?.flex : variants?.wide);
    const resolution = variants?.wide && state.bootstrap.wildcard_v2_wide_resolutions?.[family];
    $("#studioSodaResolution").textContent = resolution ? `(${resolution.width} × ${resolution.height})` : "";
    renderSodaPoolOptions(panel.querySelector("select"), pools, selected);
    panel.querySelector('[data-v2-setting="soda_expansion"]').value = settings.soda_expansion || "impact";
    $("#studioRefreshSodaPools").disabled = Boolean(state.sodaPoolsRequest);
    const status = $("#studioSodaPoolStatus");
    let message = "";
    if (state.sodaPoolsFailed) message = "無法讀取 Soda-Wildcards 詞池，請檢查 ComfyUI 根目錄後重新掃描。";
    else if (!state.sodaFamilies) message = "正在讀取詞池…";
    else if (!Object.keys(pools).length) message = "目前模型沒有 Soda-Wildcards 詞池。";
    else if (!variants) message = "已保存的詞池不存在，請選擇其他詞池。";
    else if (!(wide.checked ? variants.wide : variants.flex)) message = "已保存的畫幅變體不存在，請切換畫幅或詞池。";
    status.textContent = translated(message);
    status.hidden = !message;
  }

  async function loadSodaPools() {
    if (state.sodaPoolsRequest) return state.sodaPoolsRequest;
    state.sodaPoolsFailed = false;
    $("#studioRefreshSodaPools").disabled = true;
    state.sodaPoolsRequest = api("/wildcard-v2/soda-pools").then(data => {
      state.sodaFamilies = data.families;
      const recipe = state.sodaPendingFamily;
      if (recipe && recipe === state.project?.studio && wildcardV2Active(recipe) && recipe.wildcard_v2.layout === "soda") {
        const options = recipe.wildcard_v2;
        const next = {...options};
        matchSodaPool(next, true);
        if (next.soda_pool !== options.soda_pool || next.soda_wide !== options.soda_wide) {
          recipe.wildcard_v2 = next;
          if (next.soda_wide !== options.soda_wide) applySodaResolution(recipe, sodaResolution(options));
          populateRecipe();
          markChanged();
        }
      }
    }).catch(() => {
      state.sodaPoolsFailed = true;
    }).finally(() => {
      state.sodaPendingFamily = null;
      state.sodaPoolsRequest = null;
      const settings = state.project?.studio.wildcard_v2;
      if (settings?.layout === "soda") renderSodaPools(settings);
    });
    return state.sodaPoolsRequest;
  }

  function renderWildcardV2(recipe) {
    const panel = $("#studioWildcardV2");
    if (!panel) return;
    const settings = recipe.wildcard_v2 || {};
    const active = wildcardV2Active(recipe);
    panel.hidden = recipe.backend !== "comfyui" || recipe.text_mode !== "wildcard";
    $("#studioPage").dataset.v2Active = String(active);
    $("#studioWildcardV2Fields").hidden = !active;
    $("#studioWildcardV2Edit").hidden = !active;
    const queueLabel = $("#studioQueueBatch").querySelector("span");
    if (queueLabel) queueLabel.textContent = translated(active ? "隨機出圖" : "生成");
    panel.querySelector('[data-v2-setting="enabled"]').checked = Boolean(settings.enabled);
    panel.querySelector('[data-v2-setting="family"]').value = settings.family || "anima";
    const slots = $("#studioWildcardV2Slots");
    if (!slots.childElementCount) mountWildcardV2Slots(slots);
    const soda = settings.layout === "soda";
    const bundled = !soda && settings.layout !== "independent";
    const preset = soda ? "soda" : bundled ? "bundled" : settings.scene_preset || "design";
    $("#studioSodaPools").hidden = !soda;
    if (soda && active) {
      renderSodaPools(settings);
      if (!state.sodaFamilies && !state.sodaPoolsFailed) void loadSodaPools();
    }
    const familyDefaults = state.bootstrap.wildcard_v2_default_pools?.[settings.family || "anima"] || {};
    const defaults = familyDefaults[preset] || {};
    if (!soda && !bundled) renderWildcardV2PairOptions(familyDefaults);
    panel.querySelectorAll("[data-v2-preset], [data-v2-layout]").forEach(button => {
      button.setAttribute("aria-pressed", String((button.dataset.v2Preset || button.dataset.v2Layout) === preset));
    });
    panel.querySelector("[data-v2-theme]").hidden = !bundled;
    slots.querySelectorAll("[data-v2-category]").forEach(slot => {
      const key = slot.dataset.v2Category;
      slot.hidden = soda ? !["style", "character"].includes(key) : bundled ? !v2BundledSlots.has(key) : key === "lighting";
      renderWildcardV2Slot(slot, settings, defaults);
      if (key === "scene_light") {
        const paused = v2TestLightActive(settings);
        slot.setAttribute("aria-disabled", String(paused));
        slot.querySelectorAll("input, textarea, button").forEach(control => { control.disabled = paused; });
      }
    });
    $("#studioWildcardV2TestLight").hidden = bundled || soda;
    if (soda) {
      $("#studioWildcardV2TagFilters").hidden = true;
      $("#studioWildcardV2PoolStatus").hidden = true;
      return;
    }
    const testLight = $("#studioWildcardV2TestLightSlot");
    if (!testLight.childElementCount) mountWildcardV2Slots(testLight, v2TestLightingSlot);
    renderWildcardV2Slot(testLight.firstElementChild, settings, defaults);
    renderWildcardV2TagFilters(settings, preset, defaults);
  }

  function applyWildcardV2SamplingPreset(recipe) {
    const family = recipe.wildcard_v2.family || "anima";
    const preset = state.bootstrap.wildcard_v2_sampling_presets?.[family];
    if (!preset) return false;
    Object.assign(recipe, preset, {wildcard_v2_sampling_family:family});
    if (recipe.wildcard_v2.layout === "soda" && recipe.wildcard_v2.soda_wide) applySodaResolution(recipe);
    delete recipe.locked_values?.negative;
    return true;
  }

  function hasSpecificWildcardV2Character(text) {
    const genericTags = state.bootstrap.wildcard_v2_generic_character_tags || [];
    return (text || "").toLowerCase().split(/[,，.。\r\n]+/).some(part => {
      const tag = part.replace(/_/g, " ").replace(/\s+/g, " ").trim();
      return tag && !genericTags.includes(tag);
    });
  }

  function sodaResolution(settings) {
    const wide = settings.layout === "soda" && settings.soda_wide;
    const presets = wide ? state.bootstrap.wildcard_v2_wide_resolutions : state.bootstrap.wildcard_v2_sampling_presets;
    return presets?.[settings.family || "anima"];
  }

  function applySodaResolution(recipe, previousPreset) {
    const size = sodaResolution(recipe.wildcard_v2);
    if (!size) return;
    for (const edge of ["width", "height"]) {
      if (!previousPreset || previousPreset[edge] === recipe[edge]) recipe[edge] = size[edge];
    }
  }

  function matchSodaPool(options, allowFallback) {
    const pools = state.sodaFamilies?.[options.family || "anima"] || {};
    options.soda_pool ||= "all_pure_2d";
    if (!Object.hasOwn(pools, options.soda_pool)) {
      const fallback = Object.hasOwn(pools, "all_pure_2d") ? "all_pure_2d" : Object.keys(pools).sort()[0];
      if (!allowFallback || !fallback) return;
      options.soda_pool = fallback;
    }
    const variants = pools[options.soda_pool];
    if (!variants.flex || !variants.wide) options.soda_wide = variants.wide;
  }

  function setWildcardV2Preset(preset) {
    const recipe = state.project.studio;
    const settings = recipe.wildcard_v2;
    if (preset === "bundled") {
      setWildcardV2Value("layout", "bundled");
      return;
    }
    recipe.wildcard_v2 = {...settings, layout:"independent", scene_preset:preset,
      layout_mode:"random", layout_pool:"", scene_light_mode:"random", scene_light_pool:""};
    state.lastDraw = null;
    state.v2Editor = "";
    if (settings.layout === "soda") {
      if (settings.soda_wide) applySodaResolution(recipe);
      populateRecipe();
    } else renderWildcardV2(recipe);
    markChanged();
  }

  function wildcardV2TagChoices(settings, preset, tagsByPool, defaults) {
    const pools = [...(defaults.theme || [])];
    for (const slot of [...v2Slots, ...v2TestLightingSlot]) {
      const [key] = slot;
      if (preset === "bundled" ? !v2BundledSlots.has(key) : key === "lighting") continue;
      if (key === "scene_light" && v2TestLightActive(settings)) continue;
      const mode = settings[`${key}_mode`] ?? slot[2][0][0];
      if (mode !== "random" && mode !== "wildcard") continue;
      const pool = (settings[`${key}_pool`] || "").trim();
      pools.push(...(pool ? [pool] : defaults[key] || []));
    }
    return Object.fromEntries(v2TagGroups.map(([key]) => {
      const tags = new Set(settings.tag_filters?.[key] || []);
      for (const pool of pools) {
        for (const tag of tagsByPool[pool]?.[key] || []) tags.add(tag);
      }
      return [key, [...tags].sort()];
    }));
  }

  function renderWildcardV2TagFilters(settings, preset, defaults) {
    const container = $("#studioWildcardV2TagFilters");
    container.hidden = !state.v2PoolData;
    if (container.hidden) return;
    const groups = wildcardV2TagChoices(settings, preset, state.v2PoolData.tags_by_pool || {}, defaults);
    const catalogue = JSON.stringify(groups);
    if (container.dataset.v2Catalogue !== catalogue) {
      container.dataset.v2Catalogue = catalogue;
      const controls = v2TagGroups.filter(([key]) => groups[key].length).map(([key, label]) =>
        `<div class="studio-wildcard-v2-tag-group" role="group" aria-label="${escape(translated(label))}">
          <span>${escape(translated(label))}</span>
          ${groups[key].map(tag => `<button type="button" data-v2-tag-group="${key}" data-v2-tag="${escape(tag)}" aria-pressed="false">${escape(tag)}</button>`).join("")}
        </div>`).join("");
      container.innerHTML = `<h4>${escape(translated("詞庫標籤"))}</h4>${controls || `<p>${escape(translated("目前詞池沒有可用標籤。"))}</p>`}`;
    }
    container.querySelectorAll("[data-v2-tag]").forEach(button => {
      const selected = settings.tag_filters?.[button.dataset.v2TagGroup] || [];
      button.setAttribute("aria-pressed", String(selected.includes(button.dataset.v2Tag)));
    });
  }

  function setWildcardV2Value(key, value) {
    const recipe = state.project.studio;
    const settings = recipe.wildcard_v2 || {};
    const next = {...settings, [key]:value};
    const soda = next.layout === "soda";
    if (soda && ["family", "layout", "soda_pool"].includes(key)) {
      if (key === "family" && settings.family !== value && (!state.sodaFamilies || state.sodaPoolsRequest)) {
        state.sodaPendingFamily = recipe;
        state.sodaPoolsFailed = false;
      } else matchSodaPool(next, key === "family");
    }
    if (key === "character_mode") state.v2CharacterEditing = value === "fixed";
    if (!soda && (key === "character" || (key === "character_mode" && state.v2CharacterEditing))) {
      state.v2CharacterEditing = true;
      next.character_mode = hasSpecificWildcardV2Character(next.character) ? "fixed" : "random";
    }
    if (next[key] === settings[key] && next.character_mode === settings.character_mode) {
      if (key === "character_mode") renderWildcardV2(recipe);
      return;
    }
    recipe.wildcard_v2 = next;
    if (["enabled", "family", "layout", "soda_pool", "soda_wide", "soda_expansion"].includes(key)) {
      state.lastDraw = null;
      state.v2Editor = "";
    }
    if (key === "layout" || (key === "enabled" && !value)) state.v2CharacterEditing = false;
    if (["enabled", "family"].includes(key) && wildcardV2Active(recipe) && applyWildcardV2SamplingPreset(recipe)) {
      populateRecipe();
    } else if (Boolean(soda && next.soda_wide) !== Boolean(settings.layout === "soda" && settings.soda_wide)) {
      applySodaResolution(recipe);
      populateRecipe();
    } else if ((key === "layout" || key === "enabled") && settings.layout === "soda") populateRecipe();
    else renderWildcardV2(recipe);
    markChanged();
  }

  function replaceWildcardV2PoolOptions(list, pools) {
    if (list.options.length === pools.length && pools.every((value, index) => list.options[index].value === value)) return;
    list.replaceChildren(...pools.map(value => {
      const option = document.createElement("option");
      option.value = value;
      return option;
    }));
  }

  async function loadWildcardV2Pools() {
    if (state.v2PoolsRequest) return state.v2PoolsRequest;
    const status = $("#studioWildcardV2PoolStatus");
    status.hidden = true;
    state.v2PoolsRequest = api("/wildcard-v2/pools").then(data => {
      const {scene_pools} = data;
      replaceWildcardV2PoolOptions($("#studioWildcardV2Pools"), scene_pools);
      state.v2PoolData = data;
      if (state.project && wildcardV2Active(state.project.studio)) renderWildcardV2(state.project.studio);
    }).catch(() => {
      state.v2PoolsRequest = null;
      status.textContent = translated("詞池清單暫時無法載入，可直接輸入已知的 Wildcard 引用。");
      status.hidden = state.project?.studio.wildcard_v2?.layout === "soda";
    });
    return state.v2PoolsRequest;
  }
