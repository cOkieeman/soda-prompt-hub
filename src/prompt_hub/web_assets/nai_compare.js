(() => {
  "use strict";
  const key = item => item.source_id + "/" + item.external_id;
  const t = text => window.promptHubI18n?.t(text) || text;
  const artistName = name => name.replace(/^artist:\s*/i, "").trim();

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text != null) element.textContent = text;
    return element;
  }
  function literal(tag, text) {
    const element = node(tag, "", text);
    element.dataset.i18nIgnore = "";
    return element;
  }
  function button(label, action, className) {
    const element = node("button", className, label);
    element.type = "button";
    element.addEventListener("click", () => action(element));
    return element;
  }

  // Apply one zoom factor to the fitted originals. Pan as a fraction of each
  // image's available travel, so letterboxed images never drift out of frame.
  function magnifier(dialog) {
    let zoom = 1, x = .5, y = .5;
    const controls = node("div", "nai-compare-zoom");
    controls.setAttribute("role", "group");
    controls.setAttribute("aria-label", t("同步缩放"));
    const levels = [1, 2, 4].map(value => {
      const control = button(value === 1 ? "适应画框" : value + "×", () => setZoom(value));
      controls.append(control);
      return {value, control};
    });
    function travel(image) {
      const width = image.clientWidth, height = image.clientHeight;
      const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight);
      return [Math.max(0, image.naturalWidth * fit * zoom - width),
              Math.max(0, image.naturalHeight * fit * zoom - height)];
    }
    function pan(horizontal, vertical) {
      x = Math.max(0, Math.min(1, horizontal));
      y = Math.max(0, Math.min(1, vertical));
      for (const image of dialog.querySelectorAll("img")) {
        if (!image.naturalWidth) continue;
        const [dx, dy] = travel(image);
        image.style.transform = "translate(" + ((.5 - x) * dx) + "px," + ((.5 - y) * dy) + "px) scale(" + zoom + ")";
      }
    }
    function setZoom(value) {
      zoom = value;
      dialog.dataset.zoom = String(value);
      for (const level of levels) level.control.setAttribute("aria-pressed", String(level.value === zoom));
      if (zoom === 1) pan(.5, .5);
      else pan(x, y);
    }
    const resize = new ResizeObserver(() => pan(x, y));
    dialog.addEventListener("close", () => resize.disconnect(), {once:true});
    setZoom(1);

    function picture(item) {
      const url = item.visuals?.[0]?.original_url;
      const frame = node("div", "nai-compare-photo");
      // Even an imported title, artist or media reference must stay local and inert.
      const local = /^\/media\/(nai-korean|nai-whiteboard)\/original\/([\w%-]+)\.(?:png|webp|jpe?g)$/.exec(url);
      if (!local || local[1] !== item.source_id || local[2] !== encodeURIComponent(item.external_id)) {
        frame.textContent = "暂无预览";
        return frame;
      }
      const image = literal("img");
      image.alt = item.title;
      image.draggable = false;
      image.decoding = "async";
      image.addEventListener("load", () => resize.observe(image), {once:true});
      image.addEventListener("error", () => {
        frame.textContent = "原图不可用";
        frame.removeAttribute("tabindex");
        frame.removeAttribute("role");
      }, {once:true});
      frame.setAttribute("role", "group");
      frame.tabIndex = 0;
      frame.append(image);
      image.src = url;
      let drag;
      frame.addEventListener("pointerdown", event => {
        if (zoom === 1 || event.button !== 0 || !image.naturalWidth) return;
        drag = {id:event.pointerId, x, y, left:event.clientX, top:event.clientY};
        frame.setPointerCapture(event.pointerId);
      });
      frame.addEventListener("lostpointercapture", () => { drag = null; });
      frame.addEventListener("pointermove", event => {
        if (event.pointerId !== drag?.id) return;
        const [dx, dy] = travel(image);
        pan(dx ? drag.x + (drag.left - event.clientX) / dx : x,
            dy ? drag.y + (drag.top - event.clientY) / dy : y);
      });
      frame.addEventListener("keydown", event => {
        if (zoom === 1) return;
        const delta = {ArrowLeft:[-.1, 0], ArrowRight:[.1, 0], ArrowUp:[0, -.1], ArrowDown:[0, .1]}[event.key];
        if (!delta) return;
        event.preventDefault();
        pan(x + delta[0], y + delta[1]);
      });
      return frame;
    }
    return {controls, picture};
  }

  function parameters(item) {
    const meta = item.metadata;
    const section = node("div", "nai-compare-settings");
    const heading = node("strong");
    if (item.source_id === "nai-korean") heading.append(node("span", "", "样图"), " · ");
    heading.append(literal("span", meta.source_model || "NovelAI"));
    if (meta.is_low_step_style) heading.append(node("b", "", "低步数"));
    const values = node("dl");
    for (const [label, value] of [["步数", meta.steps], ["采样器", meta.sampler], ["CFG", meta.scale],
                                  ["CFG Rescale", meta.cfg_rescale], ["噪声调度", meta.noise_schedule]]) {
      values.append(node("dt", "", label), literal("dd", value === "" || value == null ? "—" : value));
    }
    section.append(heading, values);
    return section;
  }

  function prompt(item) {
    const section = node("div", "nai-compare-prompt");
    const base = item.source_id === "nai-korean" ? item.metadata.artist_string : item.content;
    if (base) section.append(node("strong", "", "Base Prompt"), literal("pre", base));
    for (const role of item.metadata.character_artist_strings || []) {
      section.append(literal("strong", "Character " + role.slot), literal("pre", role.artist_string));
    }
    if (item.negative_content) {
      const uc = node("details");
      uc.append(node("summary", "", "UC"), literal("pre", item.negative_content));
      section.append(uc);
    }
    return section;
  }

  function create({onChange, onSend, onArtist, onInspect, notice}) {
    const selection = new Map();
    const has = item => selection.has(key(item));
    let dialog, refresh;
    function changed() {
      if (dialog?.open) {
        if (selection.size < 2) dialog.close();
        else refresh();
      }
      onChange();
    }
    function clear() {
      selection.clear();
      changed();
    }
    function toggle(item) {
      if (!["nai-whiteboard", "nai-korean"].includes(item?.source_id) || !item.external_id) return;
      if (has(item)) selection.delete(key(item));
      else if (selection.size === 4) return notice(t("已有 4 张，请先移除一张。"));
      else selection.set(key(item), item);
      changed();
    }
    function open() {
      if (selection.size < 2) return notice(t("请选择 2 至 4 张画风进行对比。"));
      if (dialog?.open) return;
      const view = node("dialog", "nai-compare");
      dialog = view;
      view.setAttribute("aria-label", t("画风对比"));
      const {controls, picture} = magnifier(view);
      const header = node("div", "nai-compare-head");
      const count = node("output");
      header.append(node("h2", "", "画风对比"), count, controls,
        node("small", "", "拖动任一图片查看相同位置。"), button("清空", clear),
        button("关闭", () => view.close()));
      const grid = node("div", "nai-compare-grid");
      const leave = callback => control => {
        view.close();
        callback(control);
      };
      function recipeColumn(item) {
        const column = node("section", "nai-compare-column");
        column.dataset.recipe = key(item);
        const title = node("div", "nai-compare-title");
        title.append(literal("strong", item.title), button("移除", () => toggle(item)));
        const actions = node("div", "nai-compare-actions");
        actions.append(button("追加到 NovelAI", leave(control => onSend(item, control)), "nai-compare-send"),
          button("查看详情", leave(() => onInspect(item))));
        const artists = node("div", "nai-compare-artists");
        artists.append(node("strong", "", "画师"));
        const names = [...new Set((item.metadata.artists || []).map(artistName).filter(Boolean))];
        if (!names.length) artists.append(node("span", "", "未记录"));
        for (const name of names) {
          const artist = button(name, leave(() => onArtist(name)));
          artist.dataset.i18nIgnore = "";
          artist.title = t("查同画师");
          artists.append(artist);
        }
        column.append(title, picture(item), actions, parameters(item), artists, prompt(item));
        return column;
      }
      view.append(header, grid);
      // Keep the remaining originals mounted, including zoom and opened UC sections.
      refresh = () => {
        count.textContent = selection.size + " / 4";
        grid.style.setProperty("--compare-count", String(selection.size));
        const shown = new Set();
        for (const column of Array.from(grid.children)) {
          if (selection.has(column.dataset.recipe)) shown.add(column.dataset.recipe);
          else column.remove();
        }
        for (const [id, item] of selection) if (!shown.has(id)) grid.append(recipeColumn(item));
      };
      refresh();
      view.addEventListener("close", () => {
        view.remove();
        if (dialog === view) {
          dialog = null;
          refresh = null;
        }
      }, {once:true});
      document.body.append(view);
      view.showModal();
    }
    // Keep the same live object for the grid and compare actions after a new search.
    function reconcile(items) {
      for (const item of items) if (has(item)) selection.set(key(item),item);
    }
    return {toggle, has, open, count:() => selection.size, clear, reconcile};
  }
  window.SodaNaiCompare = {create};
})();
