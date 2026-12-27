/* Leave Studio's live forms in place. Only move existing control groups while
   their workspace is visible, then restore their original slots on exit. */
(() => {
  "use strict";
  const $ = (selector, parent = document) => parent.querySelector(selector);
  const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)];
  const desktop = matchMedia("(min-width:801px)");
  const t = (cn, tw, en) => ({"zh-TW":tw, en})[document.documentElement.lang] || cn;
  const project = () => t("项目", "專案", "Projects");
  const details = () => t("详情", "詳情", "Details");
  const stage = () => t("步骤", "步驟", "Steps");
  function element(tag, className = "", text = "") {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  }
  const title = text => element("h3", "wf-title", text);
  const note = text => element("p", "wf-note", text);
  const side = () => element("aside", "wf-rail");
  function action(text, fn) {
    const button = element("button", "wf-action", text);
    button.type = "button";
    button.addEventListener("click", fn);
    return button;
  }
  function info(labels) {
    const stats = element("dl", "wf-stats");
    for (const [name, value] of labels) {
      stats.append(element("dt", "", name), element("dd", "", String(value)));
    }
    return stats;
  }
  function lifecycle() {
    const cleanup = [];
    function move(node, dest) {
      const slot = document.createComment("workspace column slot");
      node.before(slot);
      dest.append(node);
      cleanup.push(() => slot.replaceWith(node));
    }
    function watch(node, fn, options = {childList:true}) {
      const observer = new MutationObserver(fn);
      observer.observe(node, options);
      cleanup.push(() => observer.disconnect());
    }
    function grid(anchor, left, center, right) {
      const root = element("div","wf-grid");
      anchor.before(root);
      cleanup.push(() => root.remove());
      for (const pane of [left,center,right]) {
        if (pane.isConnected) move(pane, root);
        else root.append(pane);
      }
      return root;
    }
    function mount(key, root, left, center, right, labels, options = {}) {
      root.classList.add("wf-columns");
      const api = window.SodaColumns.mount({
        key,root,left,center,right,labels,widths:[212,284],min:[166,228],
        centerMin:492,collapse:"right",...options
      });
      cleanup.push(() => {
        api.destroy();
        root.classList.remove("wf-columns");
      });
      return api;
    }
    return {move,watch,grid,mount,add:fn=>cleanup.push(fn),close:()=>cleanup.reverse().forEach(fn=>fn())};
  }

  function projectList(life, tagger) {
    const list = $(tagger ? "#workbenchTaggerList" : "#workbenchDatasetList");
    const query = $(tagger ? "#taggerProjectQuery" : "#datasetProjectQuery");
    const search = query.closest(".dataset-project-search");
    const create = $(tagger ? "#workbenchTaggerNew" : "#workbenchNewDataset");
    const target = $(tagger ? "#workbenchTaggerCreate" : "#workbenchCreateDataset").elements.target;
    const names = new Map([...target.options].map(option=>[option.value,option.textContent.split(" · ")[0]]));
    function begin(value) {
      create.click();
      if (names.has(value)) {
        target.value=value;
        target.dispatchEvent(new Event("change",{bubbles:true}));
      }
    }
    const left = side(), center = element("div","wf-list"), right = side();
    const root = life.grid(search, left, center, right);
    life.move(search, center);
    life.move(list, center);
    const groupTitle = t("训练目标","訓練目標","Training target");
    left.append(title(groupTitle));
    const groups = element("div", "wf-filters");
    left.append(groups);
    let filter = "", selected = null;
    const rows = () => $$(".workbench-dataset-row",list);
    const getName = row => $("h2",row).textContent;
    const count = row => Number($("p span",row)?.textContent || 0);
    const group = row => $('[data-dataset-kind="directory"]',row)
      ? t("本地目录","本機目錄","Local folders")
      : $("p span:last-child",row)?.textContent || t("未分类","未分類","Other");
    function present(row, shown) {
      selected?.classList.remove("wf-selected");
      selected = row;
      row?.classList.add("wf-selected");
      right.replaceChildren(title(t("当前范围","目前範圍","In this view")),info([
        [project(),shown.length],
        [t("图片","圖片","Images"),shown.reduce((sum,item)=>sum+count(item),0)]
      ]));
      if (!row) {
        const label=names.get(filter);
        const start=label ? t("新建 "+label+" 项目","建立 "+label+" 專案","New "+label+" project") : create.textContent;
        right.append(note(t("新建项目后，可从画廊选图或直接导入。","建立專案後，可從畫廊選圖或直接匯入。","Create a project to add images from the gallery or import files.")),
          action(start,()=>begin(filter)));
        if (!tagger) right.append(action($("#workbenchImportDataset").textContent,()=>$("#workbenchImportDataset").click()));
        return;
      }
      const name = title(getName(row));
      name.dataset.i18nIgnore = "";
      const metadata = note($("p",row).textContent);
      metadata.dataset.i18nIgnore = "";
      const open = $("[data-workbench-dataset],[data-workbench-tagger]",row);
      right.append(element("hr"), name, metadata, action(open.textContent,()=>open.click()));
    }
    function apply() {
      const items = rows(), shown = [];
      for (const row of items) {
        row.hidden = !row.firstElementChild.textContent.toLowerCase().includes(query.value.trim().toLowerCase()) ||
          Boolean(filter && filter !== group(row));
        if (!row.hidden) shown.push(row);
      }
      query.nextElementSibling.textContent = shown.length+" / "+items.length;
      const empty = $("[data-no-project-match]", list);
      if (empty) empty.hidden = !items.length || Boolean(shown.length);
      for (const button of $$("button",groups)) button.setAttribute("aria-pressed",String(button.value === filter));
      present(shown.includes(selected) ? selected : shown[0],shown);
    }
    function refresh() {
      const all = rows();
      const categories = [...new Set([...names.keys(),...all.map(group)])];
      if (!categories.includes(filter)) filter = "";
      groups.replaceChildren(...["",...categories].map(value=>{
        const button = action(names.get(value) || value || t("全部","全部","All"),()=>{filter=value;apply()});
        button.value = value;
        button.append(element("span","",String(value ? all.filter(row=>group(row)===value).length : all.length)));
        return button;
      }));
      apply();
    }
    function pick(event) {
      const row = event.target.closest(".workbench-dataset-row");
      if (row && row !== selected) present(row,rows().filter(item=>!item.hidden));
    }
    query.addEventListener("input",apply);
    list.addEventListener("focusin",pick);
    list.addEventListener("click",pick);
    life.add(()=>{
      query.removeEventListener("input",apply);
      list.removeEventListener("focusin",pick);
      list.removeEventListener("click",pick);
      selected?.classList.remove("wf-selected");
      query.dispatchEvent(new Event("input"));
    });
    life.watch(list,refresh);
    refresh();
    life.mount(tagger?"tagger.projects":"datasets.projects",root,left,center,right,[groupTitle,details()]);
  }

  function directory(life) {
    const root = $("#workspacePage .dataset-layout");
    const left = $(".dataset-sidebar",root), center = $(".dataset-main",root), right = side();
    root.append(right);
    life.add(()=>right.remove());
    const stats = $("#datasetStats"), desk = $("#datasetDesk");
    const heading = title(t("检查结果","檢查結果","Checks"));
    right.append(heading);
    life.move(stats,right);
    life.move($(".dataset-sidebar-head",left),right);
    life.move($("#datasetWorkspaceList"),right);
    const empty = note(t("读取文件夹后，这里会列出最近使用的目录。","讀取資料夾後，這裡會列出最近使用的目錄。","Recent folders appear after importing a dataset."));
    right.append(empty);
    function sync() {
      heading.hidden = stats.hidden = desk.hidden;
      empty.hidden = Boolean($("#datasetWorkspaceList").children.length);
    }
    life.add(()=>{stats.hidden=false});
    life.watch(desk,sync,{attributes:true,attributeFilter:["hidden"]});
    life.watch($("#datasetWorkspaceList"),sync);
    sync();
    life.mount("datasets.directory",root,left,center,right,
      [t("导入","匯入","Import"),t("工作区","工作區","Workspaces")],
      {widths:[260,265],min:[218,220],centerMin:570});
  }

  function review(life) {
    const bar = $(".dataset-review-bar");
    const list = $("#studioCandidates");
    const left = side(), center = element("div","wf-wall"), right = side();
    const root = life.grid(bar,left,center,right);
    const filter = t("筛选","篩選","Filters");
    left.append(title(filter));
    life.move(bar,left);
    life.move($("#studioDuplicateResults"),center);
    life.move(list,center);
    let current;
    const cards = () => $$(".studio-image",list);
    function select(card) {
      current?.classList.remove("wf-selected");
      current = card;
      current?.classList.add("wf-selected");
      right.replaceChildren(title(t("图片详情","圖片詳情","Image details")));
      if (!card) {
        right.append(note(t("导入图片后，点选缩略图可查看原图。","匯入圖片後，點選縮圖可查看原圖。","Import images to preview the original.")));
        return;
      }
      const image = $("img",card), preview = $("[data-image-preview]",card);
      if (image && preview) {
        const thumb = action("",()=>preview.click());
        thumb.classList.add("wf-thumb");
        const img = document.createElement("img");
        img.src = image.src;
        img.alt = image.alt;
        thumb.append(img);
        const name = note(image.alt);
        name.dataset.i18nIgnore = "";
        right.append(thumb,name);
      } else right.append(note(t("原图不可用","原圖無法使用","Image unavailable")));
      const buttons = element("div","wf-review-actions");
      for (const source of $$("[data-review],[data-repair]",card)) {
        const button = action(source.textContent,()=>source.click());
        button.disabled = source.disabled;
        if (source.hasAttribute("aria-pressed")) button.setAttribute("aria-pressed",source.getAttribute("aria-pressed"));
        buttons.append(button);
      }
      right.append(buttons);
    }
    function inspect(event) {
      const card = event.target.closest(".studio-image");
      if (card && current !== card) select(card);
    }
    function refresh() {
      const id = current && $("[data-item]",current)?.dataset.item;
      select(cards().find(card=> $("[data-item]",card)?.dataset.item === id) || cards()[0]);
    }
    list.addEventListener("focusin",inspect);
    list.addEventListener("click",inspect);
    life.add(()=>{
      list.removeEventListener("focusin",inspect);
      list.removeEventListener("click",inspect);
      current?.classList.remove("wf-selected");
    });
    life.watch(list,refresh);
    refresh();
    life.mount("datasets.review",root,left,center,right,[filter,details()],{widths:[206,294],centerMin:454});
  }
  function caption(life, tagger) {
    const root = $(".studio-caption-layout");
    const left = $(".tagger-image-column",root), editor = $("#studioCaptionEditor");
    const summary = side();
    summary.classList.add("wf-empty-editor");
    root.append(summary);
    life.add(()=>summary.remove());
    function counts() {
      summary.replaceChildren(title(t("标注进度","標註進度","Caption progress")),info([
        [t("总计","總計","Total"),$("#taggerAllCount").textContent],
        [t("已有标注","已有標註","Captioned"),$("#taggerCaptionedCount").textContent],
        [t("待标注","待標註","Remaining"),$("#taggerUncaptionedCount").textContent]
      ]));
      const target = tagger ? "#workbenchTaggerGallery" : '[data-dataset-section="review"]';
      summary.append(action($(target).textContent,()=>$(target).click()));
    }
    life.watch($("#taggerAllCount"),counts);
    life.watch($("#taggerCaptionedCount"),counts);
    counts();
    // Studio replaces the form on each image switch. Preserve the form and its
    // draft listeners, and let the nested grid track the outer divider.
    life.mount(tagger?"tagger.editor":"datasets.caption",root,left,editor,
      ()=>$(".tagger-inspector,.studio-caption-fields",editor) || summary,
      [t("图片","圖片","Images"),t("标注","標註","Captions")],
      {widths:tagger?[244,365]:[226,372],min:tagger?[205,300]:[160,272],centerMin:tagger?470:396,collapse:"left"});
  }

  function delivery(life,jobs) {
    const panel = jobs ? $("#workbenchDatasetJobs") : $(".studio-export-layout");
    const left=side(), center=element("div","wf-delivery"), right=side();
    const root=life.grid(panel,left,center,right);
    left.append(title(stage()));
    life.move($("#workbenchDatasetTools .workbench-switches"),left);
    if (jobs) {
      life.move(panel,center);
      function summary() {
        const head = title($("#studioProjectTitle").textContent);
        head.dataset.i18nIgnore="";
        right.replaceChildren(head,note($("#studioExportTarget").textContent),note($("#studioExportCounts").textContent));
      }
      life.watch($("#studioExportCounts"),summary);
      summary();
    } else {
      const [form,description] = panel.children;
      life.move(form,center);
      life.move(description,right);
      life.move($("#studioExportCounts"),right);
      panel.hidden=true;
      life.add(()=>{panel.hidden=false});
    }
    life.mount(jobs?"datasets.jobs":"datasets.export",root,left,center,right,
      [stage(),t("交付","交付","Delivery")],{widths:[200,285],centerMin:420});
  }

  function lora(life) {
    const root=$(".lora-desk"), left=$(".lora-sidebar",root), center=$(".lora-main",root);
    const right=side(), detail=$("#loraProjectDetail");
    const summary=element("div","wf-readiness");
    const status = t("准备情况","準備情況","Readiness");
    const setup=element("div");
    const journey=$("#loraJourney");
    for (const step of $$("button", journey)) setup.append(note($("span",step).textContent+"　"+$("strong",step).textContent));
    right.append(title(status),setup,summary);
    root.append(right);
    life.add(()=>right.remove());
    life.move($("#loraStats"),summary);
    life.move($(".lora-preparation"),summary);
    life.move(journey,left);
    function sync() {
      setup.hidden=!detail.hidden;
      summary.hidden=journey.hidden=detail.hidden;
    }
    life.watch(detail,sync,{attributes:true,attributeFilter:["hidden"]});
    life.add(()=>{journey.hidden=false});
    sync();
    const api=life.mount("lora",root,left,center,right,[project(),status],
      {widths:[253,284],min:[204,218],centerMin:560});
    const start=action($("#loraCreatePanel summary").textContent,()=>{
      if (api.isClosed("left")) api.setClosed("left",false);
      $("#loraCreatePanel").open=true;
      $("#loraCreateName").focus();
    });
    $("#loraEmpty > div").append(start);
    life.add(()=>start.remove());
  }

  function screen() {
    if (!desktop.matches || !window.SodaColumns) return "";
    switch (document.body.dataset.appView) {
      case "lora": return $("#loraPage").hidden ? "" : "lora";
      case "tagger": return $("#workbenchTaggerProjects").hidden ? "taggerEditor" : "taggerList";
      case "datasets":
        if (!$("#workbenchDirectoryHost").hidden) return "directory";
        if (!$("#workbenchDatasetList").hidden) return "datasets";
        if (!$("#workbenchDatasetJobs").hidden) return "jobs";
        return $('#workbenchDatasetHost [data-studio-panel]:not([hidden])')?.dataset.studioPanel || "";
      default: return "";
    }
  }
  const routes = {
    datasets:life=>projectList(life,false),taggerList:life=>projectList(life,true),
    taggerEditor:life=>caption(life,true),caption:life=>caption(life,false),
    jobs:life=>delivery(life,true),export:life=>delivery(life,false),directory,lora,review
  };
  let current=null, frame=0;
  function sync() {
    frame=0;
    const key=screen()+":"+document.documentElement.lang;
    if (current?.key === key) return;
    current?.close();
    current=null;
    const build=routes[screen()];
    if (!build) return;
    current=lifecycle();
    current.key=key;
    build(current);
  }
  const schedule=()=>{if (!frame) frame=requestAnimationFrame(sync)};
  const observer=new MutationObserver(schedule);
  observer.observe(document.body,{attributes:true,attributeFilter:["data-app-view"]});
  observer.observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});
  for (const el of $$("#loraPage,#workbenchDatasetList,#workbenchDirectoryHost,#workbenchDatasetJobs,#workbenchTaggerProjects,[data-studio-panel]")) {
    observer.observe(el,{attributes:true,attributeFilter:["hidden"]});
  }
  desktop.addEventListener("change",schedule);
  window.addEventListener("DOMContentLoaded",schedule,{once:true});
  schedule();
})();

