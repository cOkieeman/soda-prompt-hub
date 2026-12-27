/* The editor, canvas and results are shared with the existing project and draft
   controllers. Dock the live elements only while the creation view is on screen. */
(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const generation = $("#workbenchGenerationHost");
  const agent = $("#workbenchAgentHost");
  const layout = $("#studioPage .studio-generation-layout");
  const editor = layout.querySelector(".studio-editor");
  const canvas = layout.querySelector(".workbench-canvas");
  const history = layout.querySelector(".studio-results");
  const historyFold = canvas.querySelector(".creation-result-details");
  const footer = $("#creationFooter");
  const backdrop = $(".creation-parameter-backdrop");
  const desktop = matchMedia("(min-width: 901px)");
  const compactComfy = matchMedia("(max-width: 1100px)");
  let current = "", controller = null;
  const label = (cn, tw, en) => () => ({"zh-TW":tw, en})[document.documentElement.lang] || cn;

  function visibleEngine() {
    if (!desktop.matches || document.body.dataset.appView !== "creative") return "";
    if (!agent.hidden) return "agent";
    if (generation.hidden || !generation.contains(layout)) return "";
    return layout.dataset.engine || "";
  }

  function place(parent, node) {
    if (node.parentElement !== parent) parent.append(node);
  }

  function dock(active) {
    // Return both the job list and the generation controls to their original
    // mobile containers when a narrow window or a different page takes over.
    const comfy = layout.dataset.engine === "comfyui";
    place(active || (comfy && !compactComfy.matches) ? layout : historyFold, history);
    place(active || comfy ? layout : editor, footer);
    place(active ? layout : editor, backdrop);
  }

  function sync() {
    const engine = visibleEngine();
    if (current !== engine) {
      controller?.destroy();
      if (current && current !== "agent") dock(false);
      controller = null;
      current = engine;
    }
    if (!engine) return;
    if (engine !== "agent") {
      if (layout.classList.contains("creation-collapsed")) $("#creationCollapse").click();
      dock(true);
    }
    if (controller) return;
    if (engine === "agent") {
      controller = window.SodaColumns.mount({
        key:"creative.agent", root:agent.querySelector(".agent-layout"),
        left:agent.querySelector(".agent-sidebar"), center:agent.querySelector(".agent-conversation"),
        right:agent.querySelector(".agent-right-panel"),
        widths:[224, 300], min:[166, 230], centerMin:410, collapse:"right",
        labels:[label("会话","會話","Chats"), label("工具","工具","Tools")]
      });
    } else {
      controller = window.SodaColumns.mount({
        key:"creative." + engine, root:layout, left:editor, center:canvas, right:history,
        widths:engine === "novelai" ? [450, 235] : [420, 220],
        min:[335, 180], centerMin:520, collapse:"right",
        labels:[label("编辑","編輯","Editor"), label("历史","歷史","History")]
      });
    }
  }

  // Reuse the canvas shortcut. Narrow screens retain the existing mobile view.
  $("#creationCollapse").addEventListener("click", event => {
    if (!controller || current === "agent") return;
    event.stopImmediatePropagation();
    $("#creationParameters").open = false;
    controller.toggleFocus();
  }, true);

  const changes = new MutationObserver(sync);
  changes.observe(document.body, {attributes:true, attributeFilter:["data-app-view"]});
  for (const host of [generation, agent]) {
    changes.observe(host, {attributes:true, attributeFilter:["hidden"]});
  }
  desktop.addEventListener("change", sync);
  compactComfy.addEventListener("change", sync);
  window.addEventListener("soda-creation-ready", sync);
  sync();
})();
