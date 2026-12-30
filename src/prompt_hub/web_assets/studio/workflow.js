  function populateRecipe() {
    const recipe = state.project.studio;
    document.querySelectorAll("#studioPage [data-recipe]").forEach(element => {
      element.value = recipe[element.dataset.recipe] ?? "";
    });
    document.querySelectorAll("#studioPage [data-lock]").forEach(element => {
      element.checked = Boolean(recipe.locks[element.dataset.lock]);
    });
    document.querySelectorAll("#studioPage [data-raffle]").forEach(element => {
      const value = recipe.raffle[element.dataset.raffle];
      if (element.type === "checkbox") element.checked = Boolean(value);
      else element.value = value || "";
    });
    $("#studioWorkflow").innerHTML = '<option value="">請匯入工作流</option>' +
      state.bootstrap.workflows.map(workflow =>
        `<option value="${escape(workflow.profile_id)}">${escape(workflow.label)}</option>`).join("");
    $("#studioWorkflow").value = recipe.workflow_id;
    populateProviders();
    renderWordlists();
    renderWorkflow();
    renderPrefixRows();
    renderStudioLoras();
    $("#studioRaffleSettings").hidden = recipe.text_mode !== "raffle";
    renderWildcardV2(recipe);
    if (wildcardV2Active(recipe) && recipe.wildcard_v2.layout !== "soda") void loadWildcardV2Pools();
    window.dispatchEvent(new Event("soda-studio-populated"));
  }

  function populateProviders() {
    const recipe = state.project.studio;
    const isComfy = recipe.backend === "comfyui";
    $("#studioWorkflowField").hidden = !isComfy;
    $("#studioComfyUrlField").hidden = !isComfy && recipe.text_mode !== "raffle";
    $("#studioImportWorkflow").hidden = !isComfy;
    $("#studioWorkflowControls").hidden = !isComfy;
    ["#studioReferenceBindings","#studioPostprocess"].forEach(selector => {
      $(selector).closest("details").hidden = !isComfy;
    });
    ["steps","cfg"].forEach(name => {
      document.querySelector(`[data-recipe="${name}"]`).closest("label").hidden = recipe.backend === "openai";
    });
    $("#studioProviderField").hidden = isComfy;
    const providers = state.bootstrap.connections.providers.filter(provider => provider.kind === recipe.backend);
    $("#studioProvider").innerHTML = '<option value="">請選擇圖片連線</option>' +
      providers.map(provider => `<option value="${escape(provider.id)}">${escape(provider.label)} · ${escape(provider.model)}</option>`).join("");
    $("#studioProvider").value = recipe.provider_id;
    $("#studioNovelaiSettings").hidden = recipe.backend !== "novelai";
    $("#studioSeedNote").textContent = recipe.backend === "openai" ? "GPT 圖片 API 依服務能力生成，出圖種子不會送出。" : "";
    document.querySelectorAll('[data-recipe="seed"],[data-recipe="seed_mode"]').forEach(element => { element.disabled = recipe.backend === "openai"; });
    $("#studioCharacters").value = JSON.stringify(recipe.characters, null, 2);
  }

  function renderWordlists() {
    const options = state.bootstrap.wordlists.map(item =>
      `<option value="${escape(item.name)}">${escape(item.name)} · ${item.count} 條</option>`).join("");
    $("#studioWordlistInsert").innerHTML = '<option value="">選擇詞庫</option>' + options;
    $("#studioWordlistSelect").innerHTML = '<option value="">建立新詞庫</option>' + options;
  }

  function selectedWorkflow() {
    return state.bootstrap.workflows.find(item => item.profile_id === state.project.studio.workflow_id);
  }

  function bindStudioWorkflow(recipe, workflow) {
    recipe.workflow_id = workflow?.profile_id || "";
    recipe.bindings = structuredClone(workflow?.bindings || {});
    recipe.comfy_output_node = "";
    recipe.overrides = {};
    recipe.branches = {};
    recipe.reference_bindings = {};
    if (!workflow) return;
    const v2 = wildcardV2Active(recipe);
    for (const [name, value] of Object.entries(workflow.source_values || {})) {
      if (v2 && v2SamplingFields.has(name)) continue;
      if (recipe[name] === "" || (name !== "negative" && v2SamplingFields.has(name))) recipe[name] = value;
    }
  }

  function translated(message) {
    return window.t?.(message) || message;
  }

  function workflowControlLabel(field) {
    const control = field.control || {};
    const storedLabel = String(control.label || "").trim();
    if (storedLabel && !/^value[_\s-]?\d+$/i.test(storedLabel)) return storedLabel;

    const targets = control.targets || [];
    const branch = targets.find(target => target.class_type === "ComfySwitchNode" &&
      ["on_true", "on_false"].includes(target.input));
    if (branch) {
      const metric = /cfg/i.test(branch.title) ? translated("CFG") :
        /steps|步數|步数/i.test(branch.title) ? translated("步數") : translated("工作流參數");
      const mode = branch.mode === "turbo" ?
        (branch.input === "on_true" ? translated("Turbo") : translated("標準")) :
        (branch.input === "on_true" ? translated("模式開啟") : translated("模式關閉"));
      return `${mode} · ${metric}`;
    }

    if (control.kind === "toggle") {
      return targets.some(target => /turbo/i.test(target.title)) ?
        translated("Turbo 模式") : translated("工作流模式");
    }
    if (control.kind === "combo") {
      if (targets.some(target => target.input === "sampler_name")) return translated("採樣器");
      if (targets.some(target => target.input === "scheduler")) return translated("調度器");
    }
    return storedLabel || `${translated("工作流控制項")} ${String(field.input).replace("value_", "")}`;
  }

  function workflowFieldLabel(field) {
    return field.control ? workflowControlLabel(field) : `${field.title} / ${field.input}`;
  }

  function renderWorkflowControl(field, recipe) {
    const control = field.control || {};
    const label = workflowControlLabel(field);
    const safeLabel = escape(label);
    const key = escape(field.key);
    const value = Object.hasOwn(recipe.overrides, field.key) ? recipe.overrides[field.key] : field.value;

    if (control.kind === "toggle" || field.type === "boolean") {
      const enabled = typeof value === "boolean" ? value : Number(value) !== 0;
      const turbo = /turbo/i.test(label);
      const onLabel = control.on_label || translated(turbo ? "Turbo" : "開啟");
      const offLabel = control.off_label || translated(turbo ? "標準" : "關閉");
      return `<div class="studio-workflow-param" data-workflow-control><span class="studio-workflow-param-label" data-i18n-ignore>${safeLabel}</span><div class="studio-workflow-choice" role="group" aria-label="${safeLabel}"><button type="button" data-override-choice="${key}" data-value="false" aria-pressed="${!enabled}">${escape(offLabel)}</button><button type="button" data-override-choice="${key}" data-value="true" aria-pressed="${enabled}">${escape(onLabel)}</button></div></div>`;
    }

    if (control.kind === "combo" && Array.isArray(control.options) && control.options.length) {
      const options = [...control.options];
      if (typeof value === "string" && !options.includes(value)) options.unshift(value);
      return `<label class="studio-workflow-param" data-workflow-control><span class="studio-workflow-param-label" data-i18n-ignore>${safeLabel}</span><select data-override="${key}">${options.map(option => `<option value="${escape(option)}"${option === value ? " selected" : ""}>${escape(option)}</option>`).join("")}</select></label>`;
    }

    const minimum = Number(control.min);
    const maximum = Number(control.max);
    const increment = Number(control.step);
    const hasRange = ["int", "float"].includes(control.kind) &&
      Number.isFinite(minimum) && Number.isFinite(maximum) && maximum > minimum &&
      Number.isFinite(increment) && increment > 0;
    if (hasRange) {
      const numericValue = Number(value);
      const safeValue = Number.isFinite(numericValue) ? numericValue : minimum;
      const numberStep = control.kind === "int" ? "1" : String(increment);
      return `<div class="studio-workflow-param" data-workflow-control><span class="studio-workflow-param-label" data-i18n-ignore>${safeLabel}</span><div class="studio-workflow-range"><input type="range" data-override="${key}" min="${minimum}" max="${maximum}" step="${increment}" value="${safeValue}" aria-label="${safeLabel}"><input type="number" data-override="${key}" min="${minimum}" max="${maximum}" step="${numberStep}" value="${safeValue}" aria-label="${escape(translated("數值"))} ${safeLabel}"></div></div>`;
    }

    const inputType = field.type === "number" ? "number" : "text";
    const step = inputType === "number" ? ' step="any"' : "";
    return `<label class="studio-workflow-param" data-workflow-control><span class="studio-workflow-param-label" data-i18n-ignore>${safeLabel}</span><input data-override="${key}" type="${inputType}"${step} value="${escape(value)}"></label>`;
  }

  function renderWorkflow() {
    const recipe = state.project.studio;
    const workflow = selectedWorkflow();
    const fields = workflow?.fields || [];
    const internalStateNames = new Set(["SeedState", "SizesState", "SlidersState"]);
    const bindingValues = Object.values(recipe.bindings || {}).flatMap(value =>
      Array.isArray(value) ? value : value ? [value] : []);
    const boundKeys = new Set(bindingValues);
    if (wildcardV2Active(recipe)) {
      const samplingKeys = new Set([...v2SamplingFields].flatMap(name =>
        recipe.bindings?.[name] ?? workflow?.bindings?.[name] ?? []));
      for (const field of fields) {
        if (!samplingKeys.has(field.key)) continue;
        boundKeys.add(field.key);
        if (field.source_key) boundKeys.add(field.source_key);
      }
    }
    const connectedControls = fields.filter(field => field.control?.connected && !boundKeys.has(field.key));
    const primaryControls = connectedControls.filter(field =>
      field.control.kind === "toggle");
    const secondaryControls = connectedControls.filter(field =>
      field.control.kind !== "toggle");
    const unconnectedControls = fields.filter(field => field.control && !field.control.connected);
    const imageFields = fields.filter(field => field.type === "text" && /image|file|path/i.test(field.input));
    const fieldOptions = '<option value="">使用原工作流設定</option>' + imageFields.map(field =>
      `<option value="${escape(field.key)}">${escape(workflowFieldLabel(field))}</option>`).join("");
    const names = {prefix:"主題與風格", body:"正文", positive:"完整正向", negative:"負面詞", suffix:"後綴與簽名", seed:"出圖種子", text_seed:"抽詞種子", width:"寬", height:"高", steps:"步數", cfg:"CFG"};
    $("#studioWorkflowControls").hidden = !workflow;
    const outputSelect = $("#studioOutputNode");
    outputSelect.innerHTML = `<option value="">${escape(translated("自動選擇成圖"))}</option>` +
      (workflow?.image_outputs || []).map(node =>
        `<option value="${escape(node.node_id)}">${escape(node.label)} · #${escape(node.node_id)}</option>`
      ).join("");
    outputSelect.value = recipe.comfy_output_node || "";
    const parameterButton = $("#studioWorkflowParametersToggle");
    const parameterPanel = $("#studioWorkflowParameters");
    parameterButton.hidden = !connectedControls.length;
    parameterButton.textContent = `${translated("工作流常用參數")} · ${connectedControls.length}`;
    parameterButton.setAttribute("aria-expanded", "false");
    parameterPanel.hidden = true;
    parameterPanel.innerHTML = connectedControls.length ?
      `<div class="studio-workflow-quick-controls">${primaryControls.map(field => renderWorkflowControl(field, recipe)).join("")}</div>` +
      (secondaryControls.length ? `<details class="studio-workflow-branches"><summary>${escape(translated("其他工作流參數"))} · ${secondaryControls.length}</summary><div class="studio-workflow-quick-controls">${secondaryControls.map(field => renderWorkflowControl(field, recipe)).join("")}</div></details>` : "") : "";

    $("#studioWorkflowBindings").innerHTML = workflow ? Object.entries(names).map(([name, rawLabel]) => {
      const label = translated(rawLabel);
      const current = Array.isArray(recipe.bindings[name]) ? recipe.bindings[name] :
        recipe.bindings[name] ? [recipe.bindings[name]] : [];
      const numeric = ["seed","text_seed","width","height","steps","cfg"].includes(name);
      const choices = fields.filter(field => field.type === (numeric ? "number" : "text") &&
        !internalStateNames.has(field.input));
      const selected = choices.filter(field => current.includes(field.key)).map(workflowFieldLabel);
      const summary = selected.length ?
        `${selected.slice(0, 2).join(" · ")}${selected.length > 2 ? ` +${selected.length - 2}` : ""}` :
        translated("使用工作流預設");
      return `<details class="studio-workflow-binding"><summary><span class="studio-workflow-binding-title">${escape(label)}</span><span class="studio-workflow-binding-summary" data-binding-summary>${escape(summary)}</span></summary><div class="studio-workflow-binding-options">${choices.map(field => `<label class="studio-workflow-binding-option"><input type="checkbox" data-binding-choice="${name}" value="${escape(field.key)}"${current.includes(field.key) ? " checked" : ""}><span data-i18n-ignore>${escape(workflowFieldLabel(field))}</span></label>`).join("") || `<p>${escape(translated("沒有相容的工作流欄位"))}</p>`}</div></details>`;
    }).join("") : "";

    const unboundFields = fields.filter(field => !boundKeys.has(field.key) &&
      !field.control && !internalStateNames.has(field.input));
    $("#studioWorkflowOverrides").innerHTML = unboundFields.length ? unboundFields.map(field => {
      const value = Object.hasOwn(recipe.overrides, field.key) ? recipe.overrides[field.key] : field.value;
      const label = `${field.title} / ${field.input}`;
      if (field.type === "boolean") return `<label class="studio-lock"><input type="checkbox" data-override="${escape(field.key)}"${value ? " checked" : ""}><span data-i18n-ignore>${escape(label)}</span></label>`;
      return `<label><span data-i18n-ignore>${escape(label)}</span><input data-override="${escape(field.key)}" type="${field.type === "number" ? "number" : "text"}"${field.type === "number" ? ' step="any"' : ""} value="${escape(value)}"></label>`;
    }).join("") : `<p class="studio-empty">${escape(translated("沒有其他節點參數"))}</p>`;

    const rawStateFields = fields.filter(field => !boundKeys.has(field.key) &&
      internalStateNames.has(field.input));
    $("#studioWorkflowStateOverrides").innerHTML = rawStateFields.length ? rawStateFields.map(field => {
      const value = Object.hasOwn(recipe.overrides, field.key) ? recipe.overrides[field.key] : field.value;
      const label = `${field.title} / ${field.input}`;
      return `<label><span data-i18n-ignore>${escape(label)}</span><input data-override="${escape(field.key)}" type="text" value="${escape(value)}"></label>`;
    }).join("") : `<p class="studio-empty">${escape(translated("沒有底層狀態資料"))}</p>`;
    $("#studioWorkflowUnconnected").hidden = !unconnectedControls.length;
    $("#studioWorkflowUnconnected").textContent = unconnectedControls.length ?
      `${unconnectedControls.length} ${translated("個未連接控制項已收起，對生成結果沒有影響。")}` : "";

    $("#studioPostprocess").innerHTML = workflow?.postprocess?.length ? workflow.postprocess.map(item =>
      `<label class="studio-lock"><input type="checkbox" data-branch="${escape(item.node_id)}"${recipe.branches[item.node_id] !== false ? " checked" : ""}>${escape(item.label)}</label>`).join("") : '<p>此工作流按匯入時的後處理路徑執行。可以另存工作流變體供切換。</p>';
    $("#studioReferenceBindings").innerHTML = state.images.filter(image => image.kind === "reference").map(image =>
      `<label><span>${escape(roles[image.role])}</span><span data-i18n-ignore>${escape(image.title)}</span><select data-reference-binding="${escape(image.item_id)}">${fieldOptions}</select></label>`).join("") || "<p>在參考素材頁加入圖片後設定輸入。</p>";
    document.querySelectorAll("[data-reference-binding]").forEach(element => {
      element.value = recipe.reference_bindings[element.dataset.referenceBinding] || "";
    });
  }
