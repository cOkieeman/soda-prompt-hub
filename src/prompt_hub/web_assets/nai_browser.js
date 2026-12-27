(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const t = text => window.promptHubI18n?.t(text) || text;

  // Pass only the recipe itself. No image, private path, negative or unrelated gallery metadata.
  function agentDraft(item) {
    const meta = item.metadata;
    const base = item.source_id === "nai-korean" ? meta.artist_string : item.content;
    const fields = [];
    if (base) fields.push("Base Prompt · " + base);
    for (const role of meta.character_artist_strings || []) {
      fields.push("Character " + role.slot + " · " + role.artist_string);
    }
    if (!fields.length) throw Error(t("这条配方没有可用的画风词。"));
    if (meta.is_low_step_style) fields.push("参考样图为 " + meta.steps + " 步，保留低步数画风。");
    return ["请用下面的 NovelAI 画风配方构思三个画面。保留画师、权重和所属栏位，选定方案后再分栏写词。", ...fields].join("\n");
  }

  function create({host, toolbar, side, inspect, sendRecipe, notice, closeModal}) {
    const more = $("#naiOpenFilters"), historyHost = $("#naiHistory");
    const filters = $("#naiRecipeFilters");
    const tools = document.createElement("div");
    tools.className = "nai-browser-tools";
    tools.innerHTML = '<button type="button" id="naiCompareOpen"><span>对比</span> <b>0</b></button>'
      + '<button type="button" id="naiMix"><span>组合</span> <b>0</b></button>';
    toolbar.appendChild(tools);
    const compareButton = $("#naiCompareOpen"), mix = $("#naiMix");
    const drawer = document.createElement("dialog");
    drawer.className = "nai-drawer";
    drawer.setAttribute("aria-labelledby", "naiDrawerTitle");
    drawer.innerHTML = '<header><button type="button" id="naiBack">← 返回画风库</button><strong id="naiDrawerTitle"></strong></header>';
    host.appendChild(drawer);
    const status = document.createElement("p");
    status.className = "nai-browser-status";
    status.setAttribute("role", "status");
    host.appendChild(status);
    let timer, focusFrom;

    function alertUser(text) {
      const target = drawer.open ? $("#libraryStatus") : status;
      target.textContent = text;
      clearTimeout(timer);
      timer = setTimeout(() => { target.textContent = ""; }, 4500);
    }
    function close() {
      closeModal?.();
      if (!drawer.open) return;
      drawer.close();
      host.insertBefore(side, drawer);
      focusFrom?.focus({preventScroll:true});
      focusFrom = null;
    }
    function open(which, trigger) {
      if (filters.hidden) return;
      if (window.SodaLibraryColumns?.showRecipe(which)) return;
      focusFrom = trigger || document.activeElement;
      drawer.dataset.panel = which;
      $("#naiDrawerTitle").textContent = t(which === "detail" ? "画风详情" : "当前组合");
      drawer.appendChild(side);
      if (!drawer.open) drawer.showModal();
      drawer.scrollTop = 0;
      $("#naiBack").focus({preventScroll:true});
    }
    drawer.addEventListener("cancel", event => { event.preventDefault(); close(); });
    drawer.addEventListener("click", event => {
      if (event.target === drawer && event.clientX < drawer.getBoundingClientRect().left) close();
    });
    $("#naiBack").addEventListener("click", close);
    mix.addEventListener("click", () => open("mix", mix));
    more.addEventListener("click", () => {
      const expanded = more.parentElement.classList.toggle("nai-extra");
      more.setAttribute("aria-expanded", String(expanded));
      more.textContent = t(expanded ? "收起" : "筛选");
    });

    const history = window.SodaNaiHistory.create({
      host: historyHost, notice: alertUser,
      onFilter: () => $("#searchButton").click(),
    });
    function byArtist(name) {
      close();
      // A recipe ID, old group or step limit would silently hide this artist's other works.
      history.reset();
      const source = $("#source");
      if (source.querySelector('option[value="nai-recipes"]')) source.value = "nai-recipes";
      else if (!source.value) source.value = source.querySelector('option[value^="nai-"]')?.value || "";
      $("#query").value = "";
      $("#naiArtist").value = name.replace(/^artist:\s*/i,"");
      $("#naiLowStep").checked = false;
      $("#favoritesOnly").setAttribute("aria-pressed","false");
      $("#onlyWithVisuals").setAttribute("aria-pressed","false");
      source.dispatchEvent(new Event("change"));
      $("#naiArtist").focus({preventScroll:true});
      $("#naiRecipeFilters").scrollIntoView({block:"start",behavior:"instant"});
    }
    const compare = window.SodaNaiCompare.create({
      onChange() {
        compareButton.querySelector("b").textContent = compare.count();
        compareButton.dataset.ready = String(compare.count() >= 2);
        host.querySelectorAll("[data-compare-key]").forEach(button => {
          const selected = compare.has(JSON.parse(button.dataset.compareKey));
          button.setAttribute("aria-pressed", String(selected));
          button.textContent = t(selected ? "已选对比" : "对比");
        });
      },
      onArtist: byArtist, notice: alertUser, onSend: sendRecipe,
      onInspect(item) {
        inspect(item);
      },
    });
    compareButton.addEventListener("click", () => compare.open());

    function compareToggle(item, button) {
      button.dataset.compareKey = JSON.stringify({source_id:item.source_id, external_id:item.external_id});
      const selected = compare.has(item);
      button.setAttribute("aria-pressed", String(selected));
      button.textContent = t(selected ? "已选对比" : "对比");
      button.addEventListener("click", () => compare.toggle(item));
    }
    function artists(item, container, limit) {
      const names = [...new Set(item.metadata.artists || [])];
      for (const name of names.slice(0,limit)) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = name.replace(/^artist:\s*/i, "");
        button.dataset.i18nIgnore = "";
        button.title = t("查同画师") + " · " + name;
        button.addEventListener("click", () => byArtist(name));
        container.appendChild(button);
      }
    }
    function setupDetail(item, detail) {
      const controls = detail.querySelector(".library-nai");
      const artistRow = document.createElement("div");
      artistRow.className = "nai-artists";
      artists(item, artistRow);
      controls.before(artistRow);
      const actions = document.createElement("div");
      actions.className = "nai-detail-actions";
      actions.innerHTML = '<button type="button" data-nai-compare></button>'
        + '<button type="button" data-draft-style>带到 Agent</button>'
        + '<button type="button" data-review-style>应用前对照</button>';
      const compareAction = actions.querySelector("[data-nai-compare]");
      compareToggle(item, compareAction);
      actions.querySelector("[data-draft-style]").addEventListener("click", async event => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          const draft = agentDraft(item);
          close();
          if (!await window.SodaWorkbench.open("creative",{route:{view:"creative",engine:"agent"}})) return;
          await window.SodaAgent.draftRecipe(draft);
        } catch (error) { notice(error.message); }
        finally { button.disabled = false; }
      });
      actions.querySelector("[data-review-style]").addEventListener("click", event => sendRecipe(item, event.currentTarget, detail, true));
      controls.after(actions);
      const checkbox = controls.querySelector('[data-nai-sync="negative"]');
      if (checkbox) {
        const uc = detail.querySelector("[data-library-negative]");
        uc.querySelector("summary").textContent = t("预览将要写入的 UC");
        checkbox.closest("label").after(uc);
        checkbox.addEventListener("change", () => { uc.open = checkbox.checked; });
      }
      const caption = () => {
        const count = controls.querySelectorAll("[data-nai-sync]:checked").length;
        const apply = controls.querySelector("[data-library-nai]");
        apply.textContent = count ? t("追加画风并同步 {n} 项设置").replace("{n}",count) : t("只追加画风到 NovelAI");
      };
      controls.addEventListener("change", caption);
      caption();
      const group = document.createElement("div");
      group.className = "nai-group-editor";
      (detail.querySelector(".library-toolbar") || detail.querySelector(".library-modal-actions") || controls).after(group);
      history.mountGroup(group, item);
    }
    function setRecipeMode(source) {
      close();
      historyHost.hidden = more.hidden = !source;
      history.refresh(source);
      if (source) {
        const active = $("#sourceQuickFilters [aria-pressed=true]");
        if (active) active.parentNode.scrollLeft = active.offsetLeft - active.parentNode.offsetLeft;
      }
    }
    return {compareToggle, reconcile:compare.reconcile, artists, history, setRecipeMode, setupDetail, open, close,
      notify:alertUser, get active(){return !filters.hidden;}, get isOpen(){return drawer.open;},
      count(value) {mix.querySelector("b").textContent = String(value);}};
  }
  window.SodaNaiBrowser = {create};
})();
