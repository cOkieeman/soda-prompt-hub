  function promptValue() {
    const value = recipe();
    if (!value) return "";
    return state.tab === "negative" ? value.negative : state.tab === "fixed" ? [value.prefix, value.suffix].filter(Boolean).join("\n") : value.body;
  }

  function renderHighlight(textarea) {
    const highlight = textarea.previousElementSibling;
    highlight.innerHTML = window.SodaPromptEditor.markup(textarea.value);
    highlight.scrollTop = textarea.scrollTop;
    if (state.engine === "novelai") {
      textarea.style.height = "auto";
      textarea.style.height = Math.min(480, Math.max(190, textarea.scrollHeight + 2)) + "px";
    }
  }

  function updateTextState() {
    if (!recipe()) return;
    const count = text => text.split(/[,\n]+/).filter(value => value.trim()).length;
    $("#creationPositiveCount").textContent = count(recipe().body);
    $("#creationNegativeCount").textContent = count(recipe().negative);
    $("#creationCharCount").textContent = promptValue().length + " " + translate("字元");
    $("#creationTransparent").setAttribute("aria-pressed", String(recipe().suffix.split(",").some(tag => tag.trim() === "transparent background")));
    ["#studioBody", "#studioNegative"].forEach(selector => renderHighlight($(selector)));
  }

  function selectTab(tab) {
    state.tab = tab;
    document.querySelectorAll("[data-canvas-tab]").forEach(button => {
      const active = button.dataset.canvasTab === tab;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      document.getElementById(button.getAttribute("aria-controls")).hidden = !active;
    });
    localStorage.setItem("soda-canvas-tab-" + state.engine, tab);
    updateTextState();
    renderBodyLock();
  }

  function setFields(fields) { window.SodaStudio.setFields(fields); }

  function fitHeight() {
    if (layout.getBoundingClientRect().height && !$("#workbenchCreation").hidden) {
      layout.style.setProperty("--creation-height", Math.max(260, innerHeight - layout.getBoundingClientRect().top - 12) + "px");
    }
  }

  function modelName() {
    const value = recipe();
    const provider = current().bootstrap?.connections.providers.find(item => item.id === value?.provider_id);
    return value?.model || provider?.model || "";
  }

  function displayModelName(model) {
    if (model === "nai-diffusion-furry-3") return "NAI Diffusion Furry V3";
    return model.replace(/^nai-diffusion-4-5/, "NAI Diffusion V4.5").replace(/^nai-diffusion-([345])/, "NAI Diffusion V$1").replaceAll("-", " ").replace(/\bfull\b/, "Full").replace(/\bcurated\b/, "Curated");
  }

  function updatePresets() {
    const value = recipe();
    const preset = window.SodaNaiPresets;
    if (!value || !preset) return;
    const changes = {};
    if (value.nai_quality && value.nai_quality !== "none") {
      const quality = preset.quality(modelName(), value.nai_quality);
      if (quality !== value.nai_quality_text) {
        changes.suffix = preset.replace(value.suffix, value.nai_quality_text, quality, false);
        changes.nai_quality_text = quality;
      }
    }
    if (value.nai_uc && value.nai_uc !== "none") {
      const negative = preset.negative(modelName(), value.nai_uc);
      if (negative !== value.nai_uc_text) {
        changes.negative = preset.replace(value.negative, value.nai_uc_text, negative, true);
        changes.nai_uc_text = negative;
      }
    }
    if (Object.keys(changes).length) setFields(changes);
  }

  function syncSizePreset(value) {
    const size = `${value.width}x${value.height}`;
    const select = $("#creationSizePreset");
    const v2 = value.wildcard_v2;
    const wide = value.backend === "comfyui" && value.text_mode === "wildcard" && v2?.enabled && v2.layout === "soda" && v2.soda_wide;
    const recommended = wide && current().bootstrap.wildcard_v2_wide_resolutions?.[v2.family];
    let option = select.querySelector("[data-soda-size]");
    if (recommended) {
      if (!option) {
        option = new Option();
        option.dataset.sodaSize = "";
        select.add(option, select.lastElementChild);
      }
      option.value = `${recommended.width}x${recommended.height}`;
      option.textContent = `21:9 · ${recommended.width} × ${recommended.height}`;
    } else option?.remove();
    select.value = [...select.options].some(option => option.value === size) ? size : "custom";
    $("#creationGeometry").dataset.custom = String(select.value === "custom");
  }

  function updateCanvasLabels(value) {
    const {width, height, steps, cfg, seed_mode: seedMode, seed} = value;
    const size = width > 0 && height > 0 ? width + " × " + height : "";
    const empty = $("#workbenchCanvasEmpty");
    empty.dataset.size = size;
    empty.style.setProperty("--canvas-ratio", size ? String(width / height) : "1");
    $("#creationDimensionsLabel").textContent = size;
    $("#creationSeedLabel").textContent = seedMode === "random" ? translate("隨機") : String(seed);
    $("#creationSamplingLabel").textContent = steps + " " + translate("步") + " · CFG " + cfg;
  }

  function restoreSections(engine) {
    document.querySelectorAll(".creation-section, #creationParameters").forEach(details => {
      const saved = localStorage.getItem("soda-canvas-open-" + engine + "-" + details.id);
      details.open = saved === null ? details.id === "creationGeometry" : saved === "true";
    });
  }

  function renderRecipe() {
    const value = recipe();
    if (!value) return;
    const changed = state.engine !== value.backend;
    state.engine = value.backend;
    layout.dataset.engine = value.backend;
    document.querySelectorAll("[data-novelai-only]").forEach(element => { element.hidden = value.backend !== "novelai"; });
    document.querySelectorAll("[data-comfy-only]").forEach(element => { element.hidden = value.backend !== "comfyui"; });
    $("#creationModel").hidden = value.backend !== "novelai";
    $("#creationSampler").hidden = value.backend !== "novelai";
    $("#creationAdvanced").hidden = value.backend !== "novelai";
    $(".creation-prompt-presets").hidden = value.backend !== "novelai";
    $("#creationSeed").value = value.seed_mode === "random" ? "" : String(value.seed);
    $("#creationSeedLock").setAttribute("aria-pressed", String(value.seed_mode === "fixed"));
    $("#creationSeedLock").innerHTML = icon(value.seed_mode === "fixed" ? "lock" : "unlock");
    syncSizePreset(value);
    updateCanvasLabels(value);
    $("#creationImageMode").value = ["img2img", "infill", "outpaint"].includes(value.novelai_mode) ? value.novelai_mode : "img2img";
    if (value.model && ![...modelSelect.options].some(option => option.value === value.model)) {
      const option = document.createElement("option");
      option.value = value.model;
      option.textContent = value.model;
      modelSelect.append(option);
    }
    modelSelect.value = value.model;
    $("#creationQuality").value = value.nai_quality || "";
    $("#creationUc").value = value.nai_uc || "none";
    $("#creationModelLabel").textContent = value.backend === "comfyui" ? "ComfyUI" : displayModelName(modelName()) || translate("連線預設模型");
    if (changed) {
      setCanvasCollapsed(false);
      arrangeEngine(value.backend === "comfyui");
      editor.querySelectorAll(".creation-reference-status").forEach(status => { status.hidden = true; });
      state.cleared = null;
      $("#creationUndoClear").hidden = true;
      const tab = localStorage.getItem("soda-canvas-tab-" + state.engine) || "positive";
      selectTab(["positive", "negative", "fixed"].includes(tab) ? tab : "positive");
      restoreSections(state.engine);
      $("#creationScroll").scrollTop = Number(sessionStorage.getItem("soda-canvas-scroll-" + state.engine) || 0);
    }
    updateTextState();
    renderReferences();
    updatePresets();
    requestAnimationFrame(fitHeight);
  }
