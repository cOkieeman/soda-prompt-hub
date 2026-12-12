(() => {
  "use strict";
  const host = document.querySelector("#archiveWorkspace");
  const grid = document.querySelector("#results");
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const key = item => item.source_id + "/" + item.external_id;
  let selection = [];
  let results = [];
  let inspected = null;
  const noteDrafts = new Map();
  const pendingMarks = new Set();
  let visualIndex = 0;
  const editionChoices = new Map();
  let dragged = "";
  try { selection = JSON.parse(localStorage.getItem("soda-library-selection-v1") || "[]"); }
  catch { selection = []; }
  const toolbar = document.createElement("div");
  toolbar.className = "library-toolbar";
  toolbar.innerHTML = '<label>卡片密度<select id="libraryDensity"><option value="compact">紧凑</option><option value="regular">适中</option></select></label><button type="button" id="libraryRefreshLocal">同步本地画风预览</button><span id="libraryLocalStatus" role="status"></span>';
  host.querySelector("main").prepend(toolbar);
  const tabs = document.createElement("div");
  tabs.className = "library-tabs";
  tabs.innerHTML = '<button type="button" data-library-kind="" aria-pressed="true">全部</button><button type="button" data-library-kind="style">画风</button><button type="button" data-library-kind="character_reference">角色</button><button type="button" data-library-kind="tag">服饰与标签</button><button type="button" data-library-kind="prompt">完整提示词</button><button type="button" data-library-kind="modifier">修饰词</button>';
  host.querySelector("main").prepend(tabs);
  const side = document.createElement("aside");
  side.className = "library-selection";
  side.innerHTML = '<h2>当前组合 <span id="librarySelectionCount"></span></h2><div id="librarySelectionList"></div><section id="libraryDetail" class="library-detail" hidden></section><section class="library-compose"><h3>合并预览</h3><label>目标语法<select id="librarySyntax"><option value="plain">原文</option><option value="novelai">NovelAI 权重</option><option value="sd">SD 权重</option></select></label><textarea id="libraryCombined" rows="5" aria-label="组合提示词" readonly></textarea><label>插入字段<select id="librarySlot"><option value="prefix">主题／风格</option><option value="body">正文</option><option value="negative">负面</option><option value="suffix">后缀／署名</option></select></label><button type="button" id="libraryApply" class="library-apply">应用到创作台</button></section><p id="libraryStatus" role="status" aria-live="polite"></p>';
  host.appendChild(side);
  const dialog = document.createElement("dialog");
  dialog.className = "library-image-dialog";
  dialog.setAttribute("aria-labelledby", "libraryImageTitle");
  dialog.innerHTML = '<header><strong id="libraryImageTitle"></strong><button type="button" id="libraryImageClose">关闭</button></header><img id="libraryLargeImage" alt="">';
  document.body.appendChild(dialog);
  const find = selector => side.querySelector(selector);
  const notice = text => {
    if (recipes.active) recipes.notify(text);
    else find("#libraryStatus").textContent = text;
  };
  const recipes = window.SodaNaiBrowser.create({host, toolbar, side, inspect, sendRecipe, notice});
  function save() {
    try { localStorage.setItem("soda-library-selection-v1", JSON.stringify(selection)); }
    catch { notice("组合暂存空间已满，请先复制提示词。"); }
  }
  function combined() {
    const syntax = find("#librarySyntax").value;
    if (selection.length && selection.every(item => item.model_family === "novelai" && isNaiSource(item.source_id))) {
      const recipe = combineRecipes(selection, syntax);
      return [recipe.content, ...recipe.metadata.character_artist_strings.map(
        role => "Character " + role.slot + "\n" + role.artist_string)].filter(Boolean).join("\n\n");
    }
    return selection.map(item => {
      const weight = Number(item.weight ?? 1);
      const content = editions(item).find(edition => edition.key === item.editionKey)?.text || item.content;
      if (weight === 1 || syntax === "plain") return content;
      return syntax === "novelai" ? weight + "::" + content + "::" : "(" + content + ":" + weight + ")";
    }).join("\n\n");
  }
  function renderSelection() {
    recipes.count(selection.length);
    const novel = selection.length && selection.every(item => isNaiSource(item.source_id));
    const syntax = find("#librarySyntax");
    syntax.querySelector('option[value="sd"]').disabled = Boolean(novel);
    if (novel && syntax.value === "sd") syntax.value = "novelai";
    find("#librarySlot").closest("label").hidden = Boolean(novel);
    find("#libraryApply").textContent = novel ? "只追加画风到 NovelAI" : "应用到创作台";
    find("#librarySelectionCount").textContent = String(selection.length);
    find("#librarySelectionList").innerHTML = selection.map((item,index) => '<div class="library-selection-row" data-selection-key="' + escape(key(item)) + '"><button type="button" class="library-drag" draggable="true" aria-label="拖动排序">⋮⋮</button><span>' + escape(item.title) + '</span><input type="number" min="0" max="20" step="0.05" value="' + Number(item.weight ?? 1) + '" data-library-weight aria-label="' + escape(item.title) + ' 权重"' + (find("#librarySyntax").value === "plain" ? ' disabled' : '') + '><button type="button" data-library-move="-1" aria-label="上移"' + (!index ? ' disabled' : '') + '>↑</button><button type="button" data-library-remove aria-label="移除">×</button></div>').join("") || "<p>点击素材卡片加入组合，可以选择多项。</p>";
    find("#libraryCombined").value = combined();
    find("#libraryApply").disabled = !selection.length;
    grid.querySelectorAll("[data-library-key]").forEach(card => card.setAttribute("aria-pressed", String(selection.some(item => key(item) === card.dataset.libraryKey))));
    save();
  }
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
      for (const role of item.metadata.character_artist_strings || []) add(role.slot, role.artist_string, weight);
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
  function inspect(item) {
    const available = editions(item);
    if (inspected !== item) {
      visualIndex = 0;
    }
    inspected = item;
    const detail = find("#libraryDetail");
    detail.hidden = false;
    const visual = item.visuals?.[visualIndex];
    detail.innerHTML = '<h3>' + escape(item.title) + '</h3>' + (visual ? '<img src="' + escape(visual.thumbnail_url) + '" alt="' + escape(item.title) + '"><button type="button" data-library-enlarge>查看大图</button>' : '<p>此条目暂未提供预览。</p>') + '<p>' + escape(item.source_name || item.source_id) + ' · ' + escape(item.model_family || "未标注模型") + '</p><pre>' + escape(item.content) + '</pre><details data-library-negative><summary>负面与来源记录</summary><pre>' + escape(item.negative_content || "") + '</pre><p>' + escape(item.category || "") + '</p>' + (item.source_url ? '<a href="' + escape(item.source_url) + '" target="_blank" rel="noreferrer">查看来源</a>' : '') + '</details><div class="library-toolbar"><button type="button" data-library-favorite>' + (item.favorite ? "已收藏" : "收藏") + '</button><button type="button" data-library-copy>复制原文</button></div><label>备注<textarea id="libraryNote" maxlength="1200" rows="3"></textarea></label><button type="button" data-library-note>保存备注</button>';
    find("#libraryNote").value = noteDrafts.get(key(item)) ?? item.user_note ?? "";
    updateMarkButtons();
    if (item.model_family === "novelai" && isNaiSource(item.source_id)) {
      const prompt = detail.querySelector("pre");
      prompt.insertAdjacentHTML("beforebegin", recipeControls(item));
      recipes.setupDetail(item, detail);
      if (item.metadata.raw_prompt) {
        prompt.insertAdjacentHTML("afterend", '<details><summary>原始提示词</summary><pre data-i18n-ignore>' + escape(item.metadata.raw_prompt) + '</pre></details>');
      }
    }
    if (available.length) {
      const metadata = item.metadata;
      const prompt = detail.querySelector("pre");
      const families = Object.keys(metadata.compiled).map(family => familyNames[family] || family);
      prompt.previousElementSibling.textContent = [item.source_name || item.source_id, families.join(" / ")].join(" · ");
      const previewFamily = metadata.image_refs?.[visualIndex]?.model_family;
      if (visual && metadata.image_refs?.length) {
        const caption = document.createElement("small");
        caption.dataset.libraryShotFamily = "";
        caption.textContent = familyNames[previewFamily] || previewFamily || "";
        detail.querySelector("img").after(caption);
      }
      const info = document.createElement("p");
      info.textContent = [metadata.line_label || metadata.line, metadata.subline_label || metadata.subline,
        metadata.aspect_hint, metadata.verify_criteria].filter(Boolean).join(" · ");
      const label = document.createElement("label");
      label.textContent = "模型与画幅";
      const select = document.createElement("select");
      select.id = "libraryEdition";
      select.append(...available.map(edition => new Option(edition.name, edition.key)));
      const edition = editionFor(item, available);
      select.value = edition.key;
      label.append(select);
      const send = document.createElement("button");
      send.type = "button";
      send.dataset.librarySendEdition = "";
      send.textContent = "用作创作台正文";
      prompt.before(info, label);
      prompt.textContent = edition.text;
      prompt.after(send);
    }
    if(item.visuals?.length>1){const controls=document.createElement("div");controls.className="library-toolbar";controls.innerHTML='<button type="button" data-library-shot="-1">上一張</button><span data-library-shot-count>'+String(visualIndex+1)+' / '+item.visuals.length+'</span><button type="button" data-library-shot="1">下一張</button>';detail.querySelector("img").after(controls);}
  }
  async function request(path, values) {
    const response = await fetch(path, {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(values || {})});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === "string" ? data.detail : "请求失败");
    return data;
  }
  function enlarge() {
    if (!inspected?.visuals?.length) return;
    dialog.querySelector("#libraryImageTitle").textContent = inspected.title;
    const image = dialog.querySelector("#libraryLargeImage");
    image.src = inspected.visuals[visualIndex].original_url;
    image.alt = inspected.title;
    dialog.showModal();
  }
  function render(items) {
    results = items;
    recipes.reconcile(items);
    selection = selection.map(selected => ({...selected,...(items.find(item => key(item) === key(selected)) || {})}));
    grid.innerHTML = items.map((item,index) => {
      const visual = item.visuals?.[0];
      const edition = editionFor(item);
      const send = isNaiSource(item.source_id)
        ? `<div class="nai-badges">${recipeBadge(item)}</div><button type="button" class="library-inspect library-nai-send" data-library-send="${index}">追加到 NovelAI</button>`
        : edition ? `<button type="button" class="library-inspect" data-library-send="${index}"><span>用作创作台正文</span> · <span data-library-edition-name>${escape(edition.name)}</span></button>` : "";
      return '<article class="library-card" data-library-key="' + escape(key(item)) + '" aria-pressed="' + selection.some(selected => key(selected) === key(item)) + '"><button type="button" class="library-card-select" data-library-index="' + index + '">' + (visual ? '<img src="' + escape(visual.thumbnail_url) + '" alt="' + escape(item.title) + '" loading="lazy" decoding="async">' : '<span class="library-no-image">暂无预览</span>') + '<strong>' + escape(item.title) + '</strong><small>' + escape(item.model_family || item.kind) + ' · ' + escape(item.source_name || item.source_id) + '</small></button><button type="button" class="library-inspect" data-library-inspect="' + index + '">查看详情</button>' + send + '</article>';
    }).join("");
    for (const card of grid.querySelectorAll("[data-library-key]")) {
      const item = items[Number(card.querySelector("[data-library-index]").dataset.libraryIndex)];
      if (!isNaiSource(item.source_id)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "nai-compare-toggle";
      recipes.compareToggle(item, button);
      card.appendChild(button);
      if (recipes.active && item.metadata.artists?.length) {
        const artists = document.createElement("div");
        artists.className = "nai-artists";
        const title = card.querySelector("strong");
        title.textContent = item.title.split(" · ")[0];
        recipes.artists(item, artists, 2);
        card.querySelector(".library-card-select").after(artists);
      }
    }
    tabs.querySelectorAll("[data-library-kind]").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.libraryKind === document.querySelector("#kind").value)));
    renderSelection();
  }
  grid.addEventListener("click", async event => {
    const send = event.target.closest("[data-library-send]");
    if (send) {
      const item = results[Number(send.dataset.librarySend)];
      if (isNaiSource(item.source_id)) await sendRecipe(item, send);
      else await sendEdition(editionFor(item), send);
      return;
    }
    const button = event.target.closest("[data-library-index],[data-library-inspect]");
    if (!button) return;
    const item = results[Number(button.dataset.libraryIndex ?? button.dataset.libraryInspect)];
    if (item.model_family === "novelai" && recipes.active) {
      if (button.hasAttribute("data-library-inspect")) {
        inspect(item);
        recipes.open("detail", button);
        return;
      }
    } else inspect(item);
    if (button.hasAttribute("data-library-inspect")) {
      const heading = find("#libraryDetail h3");
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      heading.scrollIntoView({block:"center", behavior:"instant"});
      return;
    }
    if (button.hasAttribute("data-library-index")) {
      const index = selection.findIndex(selected => key(selected) === key(item));
      if (index < 0) selection.push({...item,weight:1,editionKey:editionFor(item)?.key});
      else selection.splice(index,1);
      renderSelection();
    }
  });
  tabs.addEventListener("click", event => {
    const button = event.target.closest("[data-library-kind]");
    if (button) { document.querySelector("#kind").value = button.dataset.libraryKind; document.querySelector("#searchButton").click(); }
  });
  function updateMarkButtons() {
    const busy = pendingMarks.has(key(inspected));
    const favorite = find("[data-library-favorite]");
    favorite.textContent = inspected.favorite ? "已收藏" : "收藏";
    favorite.disabled = busy;
    find("[data-library-note]").disabled = busy;
  }
  side.addEventListener("input", event => {
    if (event.target.matches?.("[data-library-weight]")) {
      const input = event.target;
      const invalid = !input.validity.valid || input.value === "";
      input.setAttribute("aria-invalid",String(invalid));
      find("#libraryApply").disabled = Boolean(find('[data-library-weight][aria-invalid="true"]'));
      if (!invalid) {
        const row = input.closest("[data-selection-key]");
        selection.find(item => key(item) === row.dataset.selectionKey).weight = Number(input.value);
        find("#libraryCombined").value = combined();
        save();
      }
    }
    if (event.target.id === "libraryNote" && inspected) {
      const id = key(inspected);
      if (!pendingMarks.has(id) && event.target.value === (inspected.user_note || "")) noteDrafts.delete(id);
      else noteDrafts.set(id, event.target.value);
      notice("");
    }
  });
  async function saveInspectedMark(saveNote) {
    const item = inspected, id = key(item);
    if (pendingMarks.has(id)) return;
    const note = saveNote ? find("#libraryNote").value : item.user_note || "";
    const values = {source_id:item.source_id, external_id:item.external_id, note,
      favorite:saveNote ? Boolean(item.favorite) : !item.favorite, rating:item.user_rating ?? null};
    pendingMarks.add(id);
    updateMarkButtons();
    try {
      const response = await fetch("/api/marks", {method:"PUT", headers:{"Content-Type":"application/json"}, body:JSON.stringify(values)});
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "保存失败");
      const mark = {favorite:result.favorite, user_note:result.user_note, user_rating:result.user_rating};
      for (const entry of [item, inspected, ...results, ...selection]) {
        if (entry && key(entry) === id) Object.assign(entry, mark);
      }
      if (!saveNote && item.model_family === "novelai" && isNaiSource(item.source_id)) {
        if (!mark.favorite) {
          for (const entry of [item, inspected, ...results, ...selection]) {
            if (entry && key(entry) === id) entry.nai_group = "";
          }
        }
        if (inspected && key(inspected) === id) recipes.history.mountGroup(find(".nai-group-editor"), inspected);
        recipes.history.refresh();
      }
      if (saveNote && noteDrafts.get(id) === note) noteDrafts.delete(id);
      if (inspected && key(inspected) === id) {
        if (saveNote && find("#libraryNote").value === note) find("#libraryNote").value = mark.user_note;
        if (!saveNote || !noteDrafts.has(id)) notice("已保存");
      }
    } catch (error) {
      if (inspected && key(inspected) === id) notice(error.message);
    } finally {
      pendingMarks.delete(id);
      if (inspected && key(inspected) === id) updateMarkButtons();
    }
  }
  side.addEventListener("change", event => {
    if (event.target.id === "libraryEdition") {
      const itemKey = key(inspected);
      editionChoices.set(itemKey, event.target.value);
      const edition = editionFor(inspected);
      find("#libraryDetail pre").textContent = edition.text;
      const row = results.findIndex(item => key(item) === itemKey);
      const cardLabel = grid.querySelector(`[data-library-send="${row}"] [data-library-edition-name]`);
      if (cardLabel) cardLabel.textContent = edition.name;
      const selected = selection.find(item => key(item) === itemKey);
      if (selected) {
        selected.editionKey = edition.key;
        renderSelection();
      }
    }
    if (event.target.id === "librarySyntax") renderSelection();
  });
  side.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button) return;
    const row = button.closest("[data-selection-key]");
    if (row) {
      const index = selection.findIndex(item => key(item) === row.dataset.selectionKey);
      if (button.hasAttribute("data-library-remove")) selection.splice(index,1);
      if (button.hasAttribute("data-library-move") && index > 0) selection.splice(index-1,0,selection.splice(index,1)[0]);
      renderSelection();
    }
    if (button.hasAttribute("data-library-enlarge")) enlarge();
    if (button.hasAttribute("data-library-shot")) {
      const count = inspected.visuals.length;
      visualIndex = (visualIndex + Number(button.dataset.libraryShot) + count) % count;
      find("#libraryDetail img").src = inspected.visuals[visualIndex].thumbnail_url;
      find("[data-library-shot-count]").textContent = (visualIndex + 1) + " / " + count;
      const caption = find("[data-library-shot-family]");
      if (caption) {
        const family = inspected.metadata?.image_refs?.[visualIndex]?.model_family;
        caption.textContent = familyNames[family] || family || "";
      }
    }
    if (button.hasAttribute("data-library-copy")) navigator.clipboard.writeText(editionFor(inspected)?.text || inspected.content).catch(error => notice(error.message));
    if (button.hasAttribute("data-library-send-edition")) await sendEdition(editionFor(inspected), button);
    if (button.hasAttribute("data-library-nai")) await sendRecipe(inspected, button, find("#libraryDetail"));
    if (button.hasAttribute("data-library-favorite") || button.hasAttribute("data-library-note")) {
      await saveInspectedMark(button.hasAttribute("data-library-note"));
    }
    if (button.id === "libraryApply") {
      if (selection.length && selection.every(item => item.model_family === "novelai" && isNaiSource(item.source_id))) {
        await applyRecipeMix(button);
        return;
      }
      if (selection.some(item => item.metadata?.character_artist_strings?.length)) {
        notice("含角色画师的配方请单独与 NovelAI 画风组合，以保留角色栏。");
        return;
      }
      const slot = find("#librarySlot").value;
      const manualBody = slot === "body" && selection.some(item => item.source_id === "soda-wildcards");
      if (window.SodaWorkbench) await window.SodaWorkbench.applySlots({[slot]:combined()}, {manualBody});
      else notice("创作台正在载入，请稍后重试。");
    }
  });
  side.addEventListener("dragstart", event => {
    if (!event.target.matches(".library-drag")) return;
    dragged = event.target.closest("[data-selection-key]").dataset.selectionKey;
    event.dataTransfer.setData("text/plain",dragged);
  });
  side.addEventListener("dragover", event => { if (dragged && event.target.closest("[data-selection-key]")) event.preventDefault(); });
  side.addEventListener("drop", event => {
    const row = event.target.closest("[data-selection-key]");
    if (!row || !dragged) return;
    event.preventDefault();
    const from = selection.findIndex(item => key(item) === dragged);
    const to = selection.findIndex(item => key(item) === row.dataset.selectionKey);
    if (from >= 0 && to >= 0) selection.splice(to,0,selection.splice(from,1)[0]);
    dragged = ""; renderSelection();
  });
  side.addEventListener("dragend", () => { dragged = ""; });
  dialog.querySelector("#libraryImageClose").addEventListener("click", () => dialog.close());
  toolbar.querySelector("#libraryDensity").addEventListener("change", event => { grid.dataset.density = event.target.value; localStorage.setItem("soda-library-density",event.target.value); });
  grid.dataset.density = localStorage.getItem("soda-library-density") || "compact";
  toolbar.querySelector("#libraryDensity").value = grid.dataset.density;
  toolbar.querySelector("#libraryRefreshLocal").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try { const result = await request("/api/local-styles/sync"); toolbar.querySelector("#libraryLocalStatus").textContent = "已同步 " + result.entries + " 条"; await window.loadPromptHubStats(); document.querySelector("#searchButton").click(); }
    catch(error) { toolbar.querySelector("#libraryLocalStatus").textContent = error.message; }
    finally { button.disabled = false; }
  });
  renderSelection();
  window.SodaPromptLibrary = {render, editions, defaultEdition, sendEdition, fillSodaLines,
    history:recipes.history, setRecipeMode:recipes.setRecipeMode, closeDetail:recipes.close};
})();
