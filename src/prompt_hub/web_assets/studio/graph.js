  function renderCaptionEditor(itemId) {
    const image = state.images.find(item => item.item_id === itemId);
    if (!image) return;
    state.selectedImage = itemId;
    sessionStorage.setItem("studio-selected-" + state.project.project_id, itemId);
    const missing = image.availability === "missing";
    if (document.body.dataset.appView === "tagger" && !missing) {
      renderGraphEditor(image);
      return;
    }
    $("#studioCaptionEditor").innerHTML = `<form id="studioCaptionForm" class="studio-caption-form">
      ${missing ? '<p class="studio-empty">圖庫索引已移除</p>' : `<img src="${escape(image.image_url)}" alt="${escape(image.title)}">`}
      <div class="studio-caption-fields">${missing ? "" : `<h2>${escape(image.title)}</h2>`}
      <label>完整描述<textarea name="long" rows="8" required>${escape(image.caption.long || "")}</textarea></label>
      <label>中等長度描述<textarea name="medium" rows="3">${escape(image.caption.medium || "")}</textarea></label>
      <label>簡短描述<textarea name="short" rows="2">${escape(image.caption.short || "")}</textarea></label>
      <details><summary>完整 JSON 與區域資料</summary><label>結構化標注<textarea name="json" rows="10">${escape(JSON.stringify(image.caption, null, 2))}</textarea></label><button type="button" id="studioApplyCaptionJson">將 JSON 描述填入欄位</button></details>
      <label class="studio-lock"><input type="checkbox" name="confirmed"${image.caption_confirmed ? " checked" : ""}>已逐圖審核並確認</label>
      <div class="tagger-save-actions"><button type="submit" class="studio-primary">保存標注</button><button type="button" id="studioUndoCaption" class="studio-secondary" ${captionUndoStack(image.item_id).length ? "" : "disabled"}>撤销上次保存</button><button type="button" id="taggerRunSingle" class="studio-secondary" ${image.availability === "missing" ? "disabled" : ""}>自动打标此图</button></div><p id="studioCaptionSaveState" role="status"></p></div></form>`;
    try {
      const draft = JSON.parse(localStorage.getItem(captionKey(itemId)) || "null");
      if (draft) {
        const form = $("#studioCaptionForm");
        ["long","medium","short","json"].forEach(name => { form.elements[name].value = draft[name] || ""; });
        form.elements.confirmed.checked = Boolean(draft.confirmed);
        $("#studioCaptionSaveState").textContent = draft.updated_at === image.updated_at ? "已恢復未保存的標注草稿" : "已恢復本機草稿，服務端標注另有更新，請核對後保存";
      }
    } catch { }
    document.querySelectorAll("[data-caption-image]").forEach(element => element.setAttribute("aria-pressed", String(element.dataset.captionImage === itemId)));
  }

  let graphCanvasObserver;

  function canAutoCaption(image) {
    return !image.caption_confirmed && image.availability !== "missing";
  }

  function resizeGraphCanvas() {
    const canvas = $(".tagger-canvas-scroll");
    const image = canvas?.querySelector("img");
    if (!image) return;
    const style = getComputedStyle(canvas);
    const height = canvas.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    image.style.maxHeight = `${Math.max(1, height) * state.graphZoom / 100}px`;
  }

  function renderGraphEditor(image) {
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(captionKey(image.item_id)) || "null"); } catch { }
    let caption = image.caption || {};
    try { if (draft?.json) caption = JSON.parse(draft.json); } catch { }
    const graph = caption.graph || {};
    const allVertices = graph.vertices || [];
    const vertices = allVertices.filter(vertex => vertex.label !== "image" && vertex.bbox);
    const root = allVertices.find(vertex => vertex.label === "image");
    const colors = ["#59a8df", "#a68ad5", "#49b494", "#e59c55", "#e67699", "#53b4bc"];
    const label = vertex => (vertex.in_edges || [])[0]?.text || vertex.vertex_id || "物件";
    const edgeCount = allVertices.reduce((sum, vertex) => sum + (vertex.out_edges || []).length, 0);
    const descriptions = allVertices.reduce((sum, vertex) => sum + (vertex.descs || []).length, 0);
    const tags = Array.isArray(caption.tags) ? caption.tags : Object.keys(root?.tags || {});
    const edgeLines = vertices.flatMap(source => (source.out_edges || []).map(edge => {
      const target = vertices.find(vertex => vertex.vertex_id === edge.target);
      if (!target || !source.bbox || !target.bbox) return "";
      const x1 = (source.bbox.left + source.bbox.right) * 500;
      const y1 = (source.bbox.top + source.bbox.bottom) * 500;
      const x2 = (target.bbox.left + target.bbox.right) * 500;
      const y2 = (target.bbox.top + target.bbox.bottom) * 500;
      return `<g><path d="M ${x1} ${y1} L ${x2} ${y2}"/><text x="${(x1+x2)/2}" y="${(y1+y2)/2}">${escape(edge.text || "")}</text></g>`;
    })).join("");
    const boxes = vertices.map((vertex, index) => {
      const box = vertex.bbox;
      return `<button type="button" class="tagger-box" data-graph-vertex="${escape(vertex.vertex_id)}" aria-label="${escape(label(vertex))}" style="--box-color:${colors[index % colors.length]};left:${box.left * 100}%;top:${box.top * 100}%;width:${(box.right - box.left) * 100}%;height:${(box.bottom - box.top) * 100}%"><span>${escape(label(vertex))}</span><i class="tagger-resize-handle" data-graph-resize></i></button>`;
    }).join("");
    const kinds = ["entity", "group", "relation"];
    const visibleVertices = vertices.filter(vertex => state.graphKinds[vertex.label] !== false
      && (state.graphIncludeUnscored || vertex.bbox.confidence != null)
      && (vertex.bbox.confidence == null || vertex.bbox.confidence * 100 >= state.graphMinConfidence)
      && label(vertex).toLowerCase().includes(state.graphObjectSearch || ""));
    const visibleEdges = vertices.flatMap(source => (source.out_edges || []).map(edge => ({source, edge})))
      .filter(({edge}) => (state.graphKinds.relation !== false)
        && `${label(vertices.find(vertex => vertex.vertex_id === edge.target) || {})} ${edge.text || ""}`.toLowerCase().includes(state.graphObjectSearch || ""));
    const captionMode = state.graphCaptionMode;
    const linkOptions = vertices.filter(vertex => vertex.vertex_id !== state.graphSelection)
      .map(vertex => `<option value="${escape(vertex.vertex_id)}">${escape(label(vertex))}</option>`).join("");
    $("#studioCaptionEditor").innerHTML = `<form id="studioCaptionForm" class="tagger-graph-form">
      <div class="tagger-canvas-column"><div class="tagger-canvas-toolbar">
        <button type="button" data-graph-zoom="-10" aria-label="縮小">−</button><span id="taggerZoomValue">${state.graphZoom}%</span><button type="button" data-graph-zoom="10" aria-label="放大">+</button>
        <button type="button" id="taggerFitCanvas">適合視窗</button><button type="button" id="taggerAddBox" aria-pressed="${state.graphDrawMode}">新增框線</button><button type="button" id="taggerExportPng">匯出標註 PNG</button>
        <label><input type="checkbox" id="taggerShowBoxes" checked>框線</label><label><input type="checkbox" id="taggerShowNames" checked>名稱</label>
      </div><div class="tagger-canvas-scroll"><div class="tagger-image-wrap"><img style="max-height:${state.graphZoom * 0.70}vh" src="${escape(image.image_url)}" alt="${escape(image.title)}"><div class="tagger-box-layer"><svg class="tagger-edge-layer" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">${edgeLines}</svg>${boxes}</div></div></div></div>
      <aside class="tagger-inspector"><h2>SCENE GRAPH</h2><div class="tagger-metrics"><span><strong>${vertices.length}</strong>物件</span><span><strong>${edgeCount}</strong>連線</span><span><strong>${descriptions}</strong>描述</span></div>
        <section class="tagger-caption-section"${state.graphKinds.image === false ? " hidden" : ""}><div class="tagger-section-heading"><h3>全圖描述</h3><div class="tagger-segmented"><button type="button" data-caption-mode="detail" aria-pressed="${captionMode === "detail"}">詳細描述</button><button type="button" data-caption-mode="simple" aria-pressed="${captionMode === "simple"}">簡短描述</button></div></div>
          <label class="tagger-caption-editor-label" data-caption-field="detail"${captionMode === "detail" ? "" : " hidden"}><span>詳細描述</span><textarea name="long" data-graph-caption rows="5" required>${escape(draft?.long ?? caption.long ?? "")}</textarea></label>
          <label class="tagger-caption-editor-label" data-caption-field="simple"${captionMode === "simple" ? "" : " hidden"}><span>簡短描述</span><textarea name="short" data-graph-caption rows="3">${escape(draft?.short ?? caption.short ?? "")}</textarea></label>
          <details><summary>中等描述與完整資料</summary><label>中等描述<textarea name="medium" rows="3">${escape(draft?.medium ?? caption.medium ?? "")}</textarea></label><label>結構化標注<textarea name="json" rows="10">${escape(draft?.json ?? JSON.stringify(caption, null, 2))}</textarea></label><button type="button" id="studioApplyCaptionJson">套用 JSON 描述</button></details>
        </section>
        <section class="tagger-tags-section"><h3>全圖 tags (${tags.length})</h3><div class="tagger-tags">${tags.map(tag => `<button type="button" data-graph-remove-tag="${escape(tag)}">${escape(tag)} <span aria-hidden="true">×</span></button>`).join("")}</div><div class="tagger-add-tag"><input id="taggerNewTag" type="text" placeholder="新增 tag"><button type="button" id="taggerAddTag">新增</button></div></section>
        <label class="studio-lock tagger-confirm"><input type="checkbox" name="confirmed"${(draft ? draft.confirmed : image.caption_confirmed) ? " checked" : ""}>已逐圖審核並確認</label><div class="tagger-save-actions"><button type="submit" class="studio-primary">保存標注</button><button type="button" id="studioUndoCaption" class="studio-secondary" ${captionUndoStack(image.item_id).length ? "" : "disabled"}>撤销上次保存</button><button type="button" id="taggerRunSingle" class="studio-secondary" ${image.availability === "missing" ? "disabled" : ""}>自动打标此图</button></div><p id="studioCaptionSaveState" role="status"></p>
        <section class="tagger-objects-section"><div class="tagger-section-heading"><h3>物件與關係</h3><span>${vertices.length} 個物件</span></div>
          <input id="taggerObjectSearch" type="search" placeholder="搜尋名稱或關係" value="${escape(state.graphObjectSearch || "")}">
          <div class="tagger-graph-filters">${kinds.map(kind => `<label><input type="checkbox" data-graph-kind="${kind}"${state.graphKinds[kind] !== false ? " checked" : ""}>${kind === "entity" ? "物件" : kind === "group" ? "組合" : "關係"}</label>`).join("")}<label><input type="checkbox" data-graph-kind="image"${state.graphKinds.image !== false ? " checked" : ""}>全圖</label></div>
          <label class="tagger-confidence">最低信心值 <output id="taggerConfidenceValue">${state.graphMinConfidence}%</output><input id="taggerConfidence" type="range" min="0" max="100" step="1" value="${state.graphMinConfidence}"></label><label class="tagger-include-unscored"><input type="checkbox" id="taggerIncludeUnscored"${state.graphIncludeUnscored ? " checked" : ""}>含未提供信心值</label>
          <div id="taggerGraphObjects" class="tagger-object-list">${visibleVertices.map((vertex, index) => `<button type="button" data-graph-vertex="${escape(vertex.vertex_id)}" aria-pressed="${state.graphSelection === vertex.vertex_id}"><i style="background:${colors[index % colors.length]}"></i><span>${escape(label(vertex))}</span><small>${vertex.bbox.confidence == null ? "未提供" : `${Math.round(vertex.bbox.confidence * 100)}%`}</small></button>`).join("") || '<p>此圖片尚無符合條件的物件。</p>'}</div>
          <h4>關係</h4><div id="taggerGraphRelations" class="tagger-relation-list">${visibleEdges.map(({source,edge}) => `<button type="button" data-graph-vertex="${escape(source.vertex_id)}"><span>${escape(edge.text || "關係")}</span><small>${escape(label(vertices.find(vertex => vertex.vertex_id === edge.target) || {vertex_id:edge.target}))}</small></button>`).join("") || '<p>尚無關係連線。</p>'}</div><div id="taggerVertexDetails"></div>
        </section>
      </aside></form>`;
    document.querySelectorAll("[data-caption-image]").forEach(element => element.setAttribute("aria-pressed", String(element.dataset.captionImage === image.item_id)));
    if (draft) $("#studioCaptionSaveState").textContent = "已恢復未保存的標注草稿";
    if (state.graphSelection) selectGraphVertex(state.graphSelection);
    graphCanvasObserver?.disconnect();
    graphCanvasObserver = new ResizeObserver(resizeGraphCanvas);
    graphCanvasObserver.observe($(".tagger-canvas-scroll"));
    resizeGraphCanvas();
  }

  function selectGraphVertex(id) {
    const form = $("#studioCaptionForm");
    let caption;
    try { caption = JSON.parse(form.elements.json.value); } catch { return; }
    const label = item => (item.in_edges || [])[0]?.text || item.vertex_id || "物件";
    const vertex = caption.graph?.vertices?.find(item => item.vertex_id === id);
    if (!vertex?.bbox) return;
    state.graphSelection = id;
    form.querySelectorAll("[data-graph-vertex]").forEach(element => {
      element.classList.toggle("selected", element.dataset.graphVertex === id);
      if (element.matches("button[data-graph-vertex]")) element.setAttribute("aria-pressed", String(element.dataset.graphVertex === id));
    });
    const box = vertex.bbox;
    const parent = (vertex.in_edges || [])[0];
    const detail = (vertex.descs || []).find(item => item.label === "detail")?.text || "";
    const targets = (caption.graph.vertices || []).filter(item => item.label !== "image" && item.vertex_id !== id);
    $("#taggerVertexDetails").innerHTML = `<h4>${escape(parent?.text || id)}</h4><label>物件名稱<input type="text" data-graph-edge-text data-edge-source="${escape(parent?.source || "")}" data-edge-target="${escape(id)}" value="${escape(parent?.text || id)}"></label><label>區域描述<textarea data-graph-description rows="3">${escape(detail)}</textarea></label><div class="tagger-box-fields">${["left","top","right","bottom"].map(key => `<label>${key}<input type="number" data-graph-coordinate="${key}" min="0" max="1" step="any" value="${box[key]}"></label>`).join("")}</div>
      <div class="tagger-link-editor"><label>新增關係<select id="taggerRelationTarget"><option value="">選擇物件</option>${targets.map(target => `<option value="${escape(target.vertex_id)}">${escape(label(target))}</option>`).join("")}</select></label><input id="taggerRelationText" type="text" placeholder="關係描述"><button type="button" id="taggerAddRelation">新增關係</button></div>
      <div class="tagger-outgoing-relations">${(vertex.out_edges || []).map(edge => `<div><span>${escape(edge.text || "關係")}</span><small>${escape(label(targets.find(item => item.vertex_id === edge.target) || {vertex_id:edge.target}))}</small><button type="button" data-delete-relation-source="${escape(id)}" data-delete-relation-target="${escape(edge.target)}" aria-label="刪除關係">×</button></div>`).join("")}</div>
      <button type="button" class="tagger-delete-object" data-delete-vertex="${escape(id)}">刪除此物件</button>`;
  }

  function updateGraphBox(id, box) {
    const form = $("#studioCaptionForm");
    const caption = JSON.parse(form.elements.json.value);
    const vertex = caption.graph.vertices.find(item => item.vertex_id === id);
    vertex.bbox = {...vertex.bbox, ...box};
    const region = (caption.regions || []).find(item => item.name === id);
    if (region) region.bbox = [box.left, box.top, box.right, box.bottom];
    form.elements.json.value = JSON.stringify(caption, null, 2);
    const overlay = Array.from(form.querySelectorAll(".tagger-box")).find(item => item.dataset.graphVertex === id);
    if (overlay) Object.assign(overlay.style, {left:`${box.left * 100}%`,top:`${box.top * 100}%`,width:`${(box.right-box.left) * 100}%`,height:`${(box.bottom-box.top) * 100}%`});
    persistCaptionDraft();
  }

  function saveGraphCaption(caption) {
    $("#studioCaptionForm").elements.json.value = JSON.stringify(caption, null, 2);
    persistCaptionDraft();
  }

  function setGraphEdgeText(caption, sourceId, targetId, text) {
    const source = caption.graph.vertices.find(vertex => vertex.vertex_id === sourceId);
    const target = caption.graph.vertices.find(vertex => vertex.vertex_id === targetId);
    source?.out_edges?.filter(edge => edge.target === targetId).forEach(edge => { edge.text = text; });
    target?.in_edges?.filter(edge => edge.source === sourceId).forEach(edge => { edge.text = text; });
  }

  function addGraphVertex(box) {
    const form = $("#studioCaptionForm");
    const caption = JSON.parse(form.elements.json.value || "{}");
    const image = state.images.find(item => item.item_id === state.selectedImage);
    if (!caption.graph) {
      const long = form.elements.long.value;
      const short = form.elements.short.value;
      caption.graph = {vertices:[
        {vertex_id:"",label:"image",bbox:{left:0,top:0,right:1,bottom:1,confidence:null},descs:[{text:long,label:"detail",full_label:"detail-image"},{text:short,label:"short",full_label:"short-image"}],in_edges:[],out_edges:[],sub_masks:[],super_masks:[],tags:{}},
      ],detail_caption:long,short_caption:short,img_path:image.title,img_size:[],mask_inside_threshold:0.85};
    }
    const graph = caption.graph;
    const root = graph.vertices.find(vertex => vertex.label === "image");
    let number = graph.vertices.length;
    while (graph.vertices.some(vertex => vertex.vertex_id === `region_${number}`)) number += 1;
    const id = `region_${number}`;
    const edge = {source:root.vertex_id || "",target:id,text:"object"};
    root.out_edges ||= [];
    root.sub_masks ||= [];
    root.out_edges.push(edge);
    root.sub_masks.push(id);
    graph.vertices.push({vertex_id:id,label:"entity",bbox:{...box,confidence:null},descs:[{text:"",label:"detail",full_label:"detail-entity"}],in_edges:[{...edge}],out_edges:[],sub_masks:[],super_masks:[root.vertex_id || ""]});
    caption.regions ||= [];
    caption.regions.push({name:id,caption:"",bbox:[box.left,box.top,box.right,box.bottom]});
    saveGraphCaption(caption);
    state.graphSelection = id;
    renderGraphEditor(image);
    selectGraphVertex(id);
  }

  function addGraphRelation() {
    const targetId = $("#taggerRelationTarget").value;
    const text = $("#taggerRelationText").value.trim();
    if (!state.graphSelection || !targetId || !text) return notice("選擇關聯物件並填寫關係描述。", true);
    const form = $("#studioCaptionForm");
    const caption = JSON.parse(form.elements.json.value);
    const source = caption.graph.vertices.find(vertex => vertex.vertex_id === state.graphSelection);
    const target = caption.graph.vertices.find(vertex => vertex.vertex_id === targetId);
    if (!source || !target || source.out_edges.some(edge => edge.target === targetId && edge.text === text)) return;
    const edge = {source:source.vertex_id,target:target.vertex_id,text};
    source.out_edges ||= [];
    target.in_edges ||= [];
    source.out_edges.push(edge);
    target.in_edges.push({...edge});
    saveGraphCaption(caption);
    const image = state.images.find(item => item.item_id === state.selectedImage);
    renderGraphEditor(image);
    selectGraphVertex(state.graphSelection);
  }

  function removeGraphRelation(sourceId, targetId) {
    const form = $("#studioCaptionForm");
    const caption = JSON.parse(form.elements.json.value);
    const source = caption.graph.vertices.find(vertex => vertex.vertex_id === sourceId);
    const target = caption.graph.vertices.find(vertex => vertex.vertex_id === targetId);
    source.out_edges = (source.out_edges || []).filter(edge => edge.target !== targetId);
    target.in_edges = (target.in_edges || []).filter(edge => edge.source !== sourceId);
    saveGraphCaption(caption);
    const image = state.images.find(item => item.item_id === state.selectedImage);
    renderGraphEditor(image);
    selectGraphVertex(sourceId);
  }

  function removeGraphVertex(id) {
    const form = $("#studioCaptionForm");
    const caption = JSON.parse(form.elements.json.value);
    const graph = caption.graph;
    graph.vertices = graph.vertices.filter(vertex => vertex.vertex_id !== id);
    graph.vertices.forEach(vertex => {
      vertex.out_edges = (vertex.out_edges || []).filter(edge => edge.target !== id);
      vertex.in_edges = (vertex.in_edges || []).filter(edge => edge.source !== id);
      vertex.sub_masks = (vertex.sub_masks || []).filter(child => child !== id);
      vertex.super_masks = (vertex.super_masks || []).filter(parent => parent !== id);
    });
    caption.regions = (caption.regions || []).filter(region => region.name !== id);
    state.graphSelection = "";
    saveGraphCaption(caption);
    renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
  }

  function updateGraphTags(transform) {
    const form = $("#studioCaptionForm");
    const caption = JSON.parse(form.elements.json.value || "{}");
    const root = caption.graph?.vertices?.find(vertex => vertex.label === "image");
    const scores = root?.tags && !Array.isArray(root.tags) ? root.tags : {};
    const tags = Array.isArray(caption.tags) ? [...caption.tags] : Object.keys(scores);
    caption.tags = transform(tags);
    if (root) root.tags = Object.fromEntries(caption.tags.map(tag => [tag, scores[tag] ?? 1]));
    saveGraphCaption(caption);
    renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
  }

  async function exportGraphPng() {
    const form = $("#studioCaptionForm");
    const caption = JSON.parse(form.elements.json.value || "{}");
    const imageElement = form.querySelector(".tagger-image-wrap img");
    await imageElement.decode();
    const canvas = document.createElement("canvas");
    canvas.width = imageElement.naturalWidth;
    canvas.height = imageElement.naturalHeight;
    const context = canvas.getContext("2d");
    context.drawImage(imageElement, 0, 0);
    const vertices = (caption.graph?.vertices || []).filter(vertex => vertex.label !== "image" && vertex.bbox);
    vertices.forEach((vertex, index) => {
      const box = vertex.bbox;
      const left = box.left * canvas.width, top = box.top * canvas.height;
      const width = (box.right - box.left) * canvas.width, height = (box.bottom - box.top) * canvas.height;
      const color = ["#59a8df", "#a68ad5", "#49b494", "#e59c55", "#e67699", "#53b4bc"][index % 6];
      context.strokeStyle = color;
      context.lineWidth = Math.max(2, canvas.width / 500);
      context.strokeRect(left, top, width, height);
      const text = (vertex.in_edges || [])[0]?.text || vertex.vertex_id;
      context.font = `600 ${Math.max(12, canvas.width / 45)}px sans-serif`;
      const labelWidth = context.measureText(text).width + 12;
      context.fillStyle = color;
      context.fillRect(left, Math.max(0, top - canvas.width / 22), labelWidth, canvas.width / 22);
      context.fillStyle = "#101010";
      context.fillText(text, left + 6, Math.max(canvas.width / 50, top - canvas.width / 90));
    });
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("標註 PNG 匯出失敗。");
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = state.images.find(item => item.item_id === state.selectedImage).title + "-annotations.png";
    anchor.click();
    URL.revokeObjectURL(anchor.href);
  }
