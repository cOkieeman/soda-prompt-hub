(() => {
  "use strict";
  const t = text => window.promptHubI18n?.t(text) || text;
  const isRecipe = item => ["nai-whiteboard", "nai-korean"].includes(item?.source_id);
  const sources = new Set(["nai-recipes", "nai-whiteboard", "nai-korean"]);
  const endpoint = "/api/nai-recipes/";

  async function write(action, item, fields = {}) {
    const response = await fetch(endpoint + action, {
      method: action === "use" ? "POST" : "PUT",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({source_id:item.source_id, external_id:item.external_id, ...fields}),
    });
    if (!response.ok) throw Error(String(response.status));
    return response.json();
  }

  function create({host, onFilter, notice}) {
    let source = "", recent = false, group = null, request = 0;
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "shelf-filter";
    toggle.textContent = t("最近使用");
    const label = document.createElement("label");
    label.textContent = t("收藏分组");
    const select = document.createElement("select");
    label.append(select);
    const options = document.createElement("datalist");
    options.id = "naiSavedGroups";
    host.replaceChildren(toggle, label, options);

    function reset() {
      group = null;
      recent = false;
      toggle.setAttribute("aria-pressed", "false");
      select.value = "";
    }
    function render(groups) {
      select.replaceChildren(new Option(t("不限分组"), ""));
      options.replaceChildren();
      for (const {name, count} of groups) {
        const option = new Option((name || t("未分组收藏")) + " · " + count, "group:" + name);
        if (name) {
          option.dataset.i18nIgnore = "";
          options.append(new Option(name, name));
        }
        select.append(option);
      }
      select.value = group === null ? "" : "group:" + group;
    }
    render([]);
    reset();
    toggle.addEventListener("click", () => {
      recent = !recent;
      toggle.setAttribute("aria-pressed", String(recent));
      onFilter();
    });
    select.addEventListener("change", () => {
      group = select.value ? select.value.slice("group:".length) : null;
      onFilter();
    });

    async function refresh(next) {
      const afterEdit = next === undefined;
      if (afterEdit) next = source;
      const run = ++request;
      if (next !== source) {
        source = next;
        reset();
        render([]);
      }
      if (!sources.has(source)) return;
      try {
        const response = await fetch(endpoint + "groups?source_id=" + encodeURIComponent(source));
        if (!response.ok) throw Error();
        const groups = await response.json();
        if (request !== run) return;
        const removed = group !== null && !groups.some(entry => entry.name === group);
        if (removed) group = null;
        render(groups);
        if (removed || (afterEdit && group !== null)) onFilter();
      } catch {
        if (request === run) notice(t("暂时无法读取收藏分组"));
      }
    }

    function addParams(params) {
      if (!sources.has(source) || params.get("source_id") !== source) return;
      if (recent) params.set("nai_recent", "true");
      if (group !== null) params.set("nai_group", group);
    }

    async function record(item) {
      if (!isRecipe(item)) return;
      try { await write("use", item); }
      catch { notice(t("画风已应用，最近使用记录未保存")); }
    }

    function mountGroup(container, item) {
      if (!container) return;
      container.replaceChildren();
      if (!isRecipe(item)) return;
      if (!item.favorite) {
        container.textContent = t("请先收藏再设置分组");
        return;
      }
      const field = document.createElement("label");
      field.textContent = t("收藏分组");
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 40;
      input.placeholder = t("分组名，留空移出");
      input.value = item.nai_group || "";
      input.setAttribute("list", options.id);
      field.append(input);
      const save = document.createElement("button");
      save.type = "button";
      save.textContent = t("保存分组");
      container.append(field, save);
      save.addEventListener("click", async () => {
        if (save.disabled) return;
        save.disabled = input.disabled = true;
        try {
          const result = await write("group", item, {group:input.value.trim()});
          if (item.favorite) item.nai_group = input.value = result.nai_group;
          if (container.contains(save)) notice(t("已保存分组"));
          await refresh();
        } catch {
          if (container.contains(save)) notice(t("分组保存失败，请重试"));
        } finally {
          save.disabled = input.disabled = false;
        }
      });
      input.addEventListener("keydown", event => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        save.click();
      });
    }
    return {addParams, record, mountGroup, refresh, reset};
  }
  window.SodaNaiHistory = {create};
})();
