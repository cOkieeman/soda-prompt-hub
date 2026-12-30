  const familyNames = {anima:"Anima", krea2:"Krea2", moss:"MOSS"};
  function editions(item) {
    if (item.source_id !== "soda-wildcards") return [];
    const compiled = item.metadata?.compiled || {};
    return Object.entries(compiled).flatMap(([family, variants]) =>
      ["flex", "wide_21x9"].filter(variant => variants?.[variant]).map(variant => ({
        key: family + "/" + variant, family, text: variants[variant],
        name: (familyNames[family] || family) + " · " + (variant === "flex" ? (window.t?.("通用画幅") || "通用画幅") : "21:9"),
      }))
    );
  }
  function defaultEdition(available) {
    const recipe = window.SodaStudio?.current().project?.studio;
    const family = recipe?.backend === "comfyui" && recipe.wildcard_v2?.family;
    return available.find(edition => edition.family === family)
      || available.find(edition => edition.family === "krea2") || available[0];
  }
  function editionFor(item, available = editions(item)) {
    if (!available.length) return undefined;
    const itemKey = key(item);
    const selected = selection.find(entry => key(entry) === itemKey);
    const choice = editionChoices.get(itemKey) || selected?.editionKey;
    return available.find(edition => edition.key === choice)
      || (selected && available.find(edition => edition.text === item.content))
      || defaultEdition(available);
  }
  async function sendEdition(edition, button, onError = notice) {
    if (!edition || button.disabled) return;
    button.disabled = true;
    try {
      await window.SodaWorkbench.applySlots({body:edition.text}, {engine:"comfyui", replace:true, manualBody:true});
    } catch (error) { onError(error.message); }
    finally { button.disabled = false; }
  }
  function fillSodaLines(select, facets, selected) {
    select.replaceChildren(new Option(window.t?.("全部主线") || "全部主线", ""));
    for (const line of facets.lines) {
      const group = document.createElement("optgroup");
      group.label = facets.labels[line] || line;
      group.append(new Option(group.label, line));
      for (const key of facets.categories.filter(key => key.startsWith(line + "/"))) {
        group.append(new Option(facets.labels[key] || key, key));
      }
      select.append(group);
    }
    select.value = Array.from(select.options).some(option => option.value === selected) ? selected : "";
  }
  function recipeParameters(item) {
    const meta = item.metadata;
    return [
      ["negative", "替换 UC 并关闭原 UC 预设", item.negative_content],
      ["steps", "步数", meta.steps, Number.isInteger(meta.steps) && meta.steps > 0 && meta.steps <= 200],
      ["sampler", "采样器", meta.sampler],
      ["cfg", "CFG", meta.scale, Number.isFinite(meta.scale) && meta.scale >= 0 && meta.scale <= 30],
      ["noise_schedule", "噪声调度", meta.noise_schedule],
      ["cfg_rescale", "CFG Rescale", meta.cfg_rescale, Number.isFinite(meta.cfg_rescale) && meta.cfg_rescale >= 0 && meta.cfg_rescale <= 1],
    ].filter(([, , value]) => value != null && value !== "").map(([key, label, value, valid = true]) => {
      if (key === "sampler" || key === "noise_schedule") {
        valid = Array.from(document.querySelector(`select[data-recipe="${key}"]`).options).some(option => option.value === value);
      }
      return {key, label, value, valid};
    });
  }
  function recipeBadge(item) {
    const {steps, is_low_step_style: low, character_artist_strings: roles} = item.metadata;
    const badges = [];
    if (steps) {
      const sample = item.source_id === "nai-korean" ? "<span>样图</span> " : "";
      badges.push(sample + (low ? "<b>低步数</b> " : "") + escape(steps) + " <span>步</span>");
    }
    if (item.negative_content) badges.push("<span>独立 UC</span>");
    if (roles?.length) badges.push("<span>含角色画师</span>");
    return badges.join(" · ");
  }
  function recipeControls(item) {
    const meta = item.metadata;
    const options = recipeParameters(item).map(({key, label, value, valid}) =>
      `<label class="nai-check"><input type="checkbox" data-nai-sync="${key}" ${valid ? "" : "disabled"}>
        <span>${escape(label)}</span>${key === "negative" ? "" : `<code>${escape(value)}</code>`}
        ${valid ? "" : "<span>仅供查看</span>"}</label>`
    ).join("");
    const roles = (meta.character_artist_strings || []).map(role =>
      `<details><summary>Character ${escape(role.slot)}</summary><pre data-i18n-ignore>${escape(role.artist_string)}</pre></details>`
    ).join("");
    return `<section class="library-nai">
      <div class="nai-badges">${recipeBadge(item)}</div>
      <small data-i18n-ignore>${escape(meta.source_model)}</small>
      ${roles ? "<span>角色画师追加到对应角色栏。</span>" + roles : ""}
      ${options ? '<fieldset><legend>同步到草稿（可选）</legend>' + options + '</fieldset>' : ""}
      <small>质量词和 UC 会影响 NAI5 画风。未勾选的设置保持不变。</small>
      <button class="library-apply" type="button" data-library-nai>应用到 NovelAI 创作台</button>
    </section>`;
  }
  function appendStyle(existing, style) {
    const current = (existing || "").trimEnd();
    if (!current) return style;
    if (current === style || current.endsWith("\n" + style)) return current;
    return current + (current.endsWith(",") ? "\n" : ",\n") + style;
  }
  function recipeUpdates(recipe, item, parameters) {
    const meta = item.metadata;
    const updates = {...parameters};
    const base = item.source_id === "nai-korean" ? meta.artist_string : item.content;
    if (base) updates.body = appendStyle(recipe.body, base);
    if (meta.character_artist_strings?.length) {
      const characters = [...recipe.characters];
      const roles = [...meta.character_artist_strings].sort((a, b) => a.slot - b.slot);
      for (const {slot, artist_string: style} of roles) {
        if (!Number.isInteger(slot) || slot < 1 || slot > 6) throw Error("角色编号须为 1 至 6。");
        while (characters.length < slot) {
          const number = characters.length + 1;
          characters.push({id:crypto.randomUUID(), name:"Character " + number, prompt:"", negative:"",
            enabled:number === slot, x:.5, y:.5});
        }
        const previous = characters[slot - 1];
        characters[slot - 1] = {...previous, prompt:appendStyle(previous.prompt, style)};
      }
      updates.characters = characters;
    }
    return updates;
  }
  function combineRecipes(items, syntax) {
    const styles = new Map();
    function add(slot, text, weight) {
      if (!text) return;
      const style = syntax === "novelai" && weight !== 1 ? weight + "::" + text + "::" : text;
      styles.set(slot, appendStyle(styles.get(slot), style));
    }
    for (const item of items) {
      const weight = Number(item.weight ?? 1);
      add(0, item.source_id === "nai-korean" ? item.metadata.artist_string : item.content, weight);
      for (const role of item.metadata?.character_artist_strings || []) add(role.slot, role.artist_string, weight);
    }
    const characters = Array.from(styles, ([slot, artist_string]) => ({slot, artist_string})).filter(role => role.slot);
    return {content:styles.get(0) || "", metadata:{character_artist_strings:characters}};
  }
  async function applyRecipeMix(button) {
    if (button.disabled) return;
    const items = selection.slice();
    const mix = combineRecipes(items,find("#librarySyntax").value);
    button.disabled = true;
    try {
      const ok = await window.SodaWorkbench.applyPromptFields("novelai", recipe => recipeUpdates(recipe, mix, {}),
        {manualBody:false, notice:"已追加画风组合，保留现有 UC 和参数。"});
      if (ok) await Promise.all(items.map(item => recipes.history.record(item)));
    } catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  }
  async function sendRecipe(item, button, detail, review = false) {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const parameters = {};
      if (detail) {
        for (const {key, value, valid} of recipeParameters(item)) {
          if (valid && detail.querySelector(`[data-nai-sync="${key}"]`).checked) parameters[key] = value;
        }
      }
      const t = text => window.promptHubI18n?.t(text) || text;
      const sample = item.source_id === "nai-korean" ? t("样图") + " " : "";
      const low = item.metadata.is_low_step_style ? ` · ${sample}${t("低步数")} ${item.metadata.steps} ${t("步")}` : "";
      const status = t("已应用画风") + low + " · " + t("质量词和 UC 会影响 NAI5 画风。未勾选的设置保持不变。");
      const applied = await window.SodaWorkbench.applyPromptFields("novelai", recipe => recipeUpdates(recipe, item, parameters),
        {manualBody:false, notice:status, review});
      if (applied) void window.SodaPromptLibrary?.history.record(item);
    } catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  }
