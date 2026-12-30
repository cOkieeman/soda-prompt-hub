  function bindEditorEvents() {
    $("#studioPage").addEventListener("input", event => {
      if (!state.project) return;
      const element = event.target;
      if (element.id === "studioReviewSearch") renderReview();
      if (element.id === "taggerImageSearch") {
        const images = state.images.filter(image => image.kind === "candidate" && (document.body.dataset.appView === "tagger" ? image.review !== "excluded" : image.review === "approved"));
        renderTaggerImageList(images, document.body.dataset.appView === "tagger");
      }
      if (element.id === "taggerObjectSearch") state.graphObjectSearch = element.value.trim().toLowerCase();
      if (element.closest("#studioCaptionForm")) persistCaptionDraft();
      if (element.matches("[data-graph-edge-text]")) {
        const form = $("#studioCaptionForm");
        const caption = JSON.parse(form.elements.json.value);
        setGraphEdgeText(caption, element.dataset.edgeSource, element.dataset.edgeTarget, element.value);
        form.elements.json.value = JSON.stringify(caption, null, 2);
        const vertexButton = Array.from(form.querySelectorAll("[data-graph-vertex]")).find(node => node.dataset.graphVertex === element.dataset.edgeTarget);
        if (vertexButton) {
          const nameNode = vertexButton.matches(".tagger-box") ? vertexButton.querySelector("span") : vertexButton.querySelector("span");
          if (nameNode) nameNode.textContent = element.value;
        }
        persistCaptionDraft();
      }
      if (element.matches("[data-graph-description]")) {
        const caption = JSON.parse($("#studioCaptionForm").elements.json.value);
        const vertex = caption.graph.vertices.find(item => item.vertex_id === state.graphSelection);
        const detail = vertex.descs.find(item => item.label === "detail");
        if (detail) detail.text = element.value;
        else vertex.descs.push({text:element.value,label:"detail",full_label:"detail-entity"});
        $("#studioCaptionForm").elements.json.value = JSON.stringify(caption, null, 2);
        persistCaptionDraft();
      }
      if (element.matches("[data-recipe]")) {
        const recipe = state.project.studio;
        const field = element.dataset.recipe;
        const wasV2 = wildcardV2Active(recipe);
        recipe[field] = element.type === "number" ? Number(element.value) : element.value;
        if (field === "prefix") recipe.prefix_rows = [];
        if (Object.hasOwn(recipe.locked_values, field)) delete recipe.locked_values[field];
        if (["backend", "text_mode"].includes(field)) {
          const active = wildcardV2Active(recipe);
          if (wasV2 !== active) {
            state.lastDraw = null;
            if (active && recipe.wildcard_v2_sampling_family !== recipe.wildcard_v2.family) applyWildcardV2SamplingPreset(recipe);
            populateRecipe();
          } else renderWildcardV2(recipe);
        }
        if (field === "text_seed" && wasV2) state.lastDraw = null;
        markChanged();
      }
      if (element.matches("[data-v2-setting]")) {
        const key = element.dataset.v2Setting;
        setWildcardV2Value(key, element.type === "checkbox" ? element.checked : element.value);
      }
      if (element.matches("[data-row-text]")) {
        state.project.studio.prefix_rows[Number(element.dataset.rowText)].text = element.value;
        markChanged();
      }
      if (element.matches("[data-override]")) {
        const numeric = element.type === "number" || element.type === "range";
        const value = element.type === "checkbox" ? element.checked : numeric ? Number(element.value) : element.value;
        state.project.studio.overrides[element.dataset.override] = value;
        if (numeric) {
          element.closest("[data-workflow-control]")?.querySelectorAll('input[type="number"],input[type="range"]').forEach(input => {
            if (input !== element) input.value = element.value;
          });
        }
        markChanged();
      }
      if (element.matches("[data-raffle]")) {
        state.project.studio.raffle[element.dataset.raffle] = element.type === "checkbox" ? element.checked : element.value;
        markChanged();
      }
    });
    $("#studioPage").addEventListener("pointerdown", event => {
      const overlay = event.target.closest(".tagger-box");
      const imageWrap = event.target.closest(".tagger-image-wrap");
      if (state.graphDrawMode && imageWrap && !overlay && event.button === 0) {
        const layer = imageWrap.querySelector(".tagger-box-layer");
        const bounds = layer.getBoundingClientRect();
        const startX = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
        const startY = Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
        const preview = document.createElement("div");
        preview.className = "tagger-draw-preview";
        layer.append(preview);
        layer.setPointerCapture(event.pointerId);
        const move = current => {
          const x = Math.max(0, Math.min(1, (current.clientX - bounds.left) / bounds.width));
          const y = Math.max(0, Math.min(1, (current.clientY - bounds.top) / bounds.height));
          Object.assign(preview.style, {left:`${Math.min(startX,x)*100}%`,top:`${Math.min(startY,y)*100}%`,width:`${Math.abs(x-startX)*100}%`,height:`${Math.abs(y-startY)*100}%`});
        };
        const finish = current => {
          layer.removeEventListener("pointermove", move);
          layer.removeEventListener("pointerup", finish);
          layer.removeEventListener("pointercancel", cancel);
          const x = Math.max(0, Math.min(1, (current.clientX - bounds.left) / bounds.width));
          const y = Math.max(0, Math.min(1, (current.clientY - bounds.top) / bounds.height));
          preview.remove();
          state.graphDrawMode = false;
          const addButton = $("#taggerAddBox");
          addButton?.setAttribute("aria-pressed", "false");
          if (current.type === "pointerup" && Math.abs(x-startX) > 0.01 && Math.abs(y-startY) > 0.01) {
            addGraphVertex({left:Math.min(startX,x),top:Math.min(startY,y),right:Math.max(startX,x),bottom:Math.max(startY,y)});
          }
        };
        const cancel = current => finish(current);
        layer.addEventListener("pointermove", move);
        layer.addEventListener("pointerup", finish);
        layer.addEventListener("pointercancel", cancel);
        event.preventDefault();
        return;
      }
      if (!overlay || event.button !== 0) return;
      const layer = overlay.parentElement;
      const bounds = layer.getBoundingClientRect();
      const caption = JSON.parse($("#studioCaptionForm").elements.json.value);
      const vertex = caption.graph.vertices.find(item => item.vertex_id === overlay.dataset.graphVertex);
      const original = {...vertex.bbox};
      const startX = event.clientX, startY = event.clientY;
      const resize = Boolean(event.target.closest("[data-graph-resize]"));
      let box = original;
      overlay.setPointerCapture(event.pointerId);
      selectGraphVertex(overlay.dataset.graphVertex);
      const move = current => {
        const dx = (current.clientX - startX) / bounds.width;
        const dy = (current.clientY - startY) / bounds.height;
        if (resize) {
          box = {...original, right:Math.max(original.left + 0.01, Math.min(1, original.right + dx)), bottom:Math.max(original.top + 0.01, Math.min(1, original.bottom + dy))};
        } else {
          const x = Math.max(-original.left, Math.min(1 - original.right, dx));
          const y = Math.max(-original.top, Math.min(1 - original.bottom, dy));
          box = {...original, left:original.left + x, right:original.right + x, top:original.top + y, bottom:original.bottom + y};
        }
        Object.assign(overlay.style, {left:`${box.left * 100}%`,top:`${box.top * 100}%`,width:`${(box.right-box.left) * 100}%`,height:`${(box.bottom-box.top) * 100}%`});
      };
      const finish = current => {
        overlay.removeEventListener("pointermove", move);
        overlay.removeEventListener("pointerup", finish);
        overlay.removeEventListener("pointercancel", cancel);
        const id = overlay.dataset.graphVertex;
        updateGraphBox(id, current.type === "pointerup" ? box : original);
        if (current.type === "pointerup") renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
        selectGraphVertex(id);
      };
      const cancel = current => finish(current);
      overlay.addEventListener("pointermove", move);
      overlay.addEventListener("pointerup", finish);
      overlay.addEventListener("pointercancel", cancel);
      event.preventDefault();
    });
    $("#studioPage").addEventListener("change", event => {
      const element = event.target;
      const recipe = state.project?.studio;
      if (!recipe) return;
      if (element.id === "taggerShowBoxes") document.querySelectorAll(".tagger-box-layer").forEach(layer => { layer.hidden = !element.checked; });
      if (element.id === "taggerShowNames") document.querySelectorAll(".tagger-box-layer").forEach(layer => layer.classList.toggle("hide-names", !element.checked));
      if (element.matches("[data-graph-kind]")) {
        state.graphKinds[element.dataset.graphKind] = element.checked;
        if (element.dataset.graphKind === "image") $(".tagger-caption-section").hidden = !element.checked;
        renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
      }
      if (element.id === "taggerConfidence") {
        state.graphMinConfidence = Number(element.value);
        $("#taggerConfidenceValue").textContent = `${state.graphMinConfidence}%`;
        renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
      }
      if (element.id === "taggerIncludeUnscored") {
        state.graphIncludeUnscored = element.checked;
        renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
      }
      if (element.id === "taggerObjectSearch") {
        state.graphObjectSearch = element.value.trim().toLowerCase();
        renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
      }
      if (element.matches("[data-graph-coordinate]")) {
        const form = $("#studioCaptionForm");
        try {
          const caption = JSON.parse(form.elements.json.value);
          const vertex = caption.graph.vertices.find(item => item.vertex_id === state.graphSelection);
          const value = Number(element.value);
          if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error("座標必須介於 0 和 1。");
          const box = {...vertex.bbox, [element.dataset.graphCoordinate]:value};
          if (box.left >= box.right || box.top >= box.bottom) throw new Error("框線座標無效。");
          updateGraphBox(state.graphSelection, box);
          renderGraphEditor(state.images.find(item => item.item_id === state.selectedImage));
        } catch (error) { notice(error.message, true); selectGraphVertex(state.graphSelection); }
      }
      if (element.matches("[data-lock]")) {
        const name = element.dataset.lock;
        recipe.locks[name] = element.checked;
        if (element.checked && state.lastDraw) recipe.locked_values[name] = state.lastDraw[name];
        else delete recipe.locked_values[name];
        markChanged();
      }
      if (element.matches("[data-binding-choice]")) {
        const row = element.closest(".studio-workflow-binding");
        const selected = Array.from(row.querySelectorAll("[data-binding-choice]:checked"));
        recipe.bindings[element.dataset.bindingChoice] = selected.map(option => option.value);
        const labels = selected.map(option => option.closest("label").querySelector("span").textContent);
        const summary = row.querySelector("[data-binding-summary]");
        summary.textContent = labels.length ?
          `${labels.slice(0, 2).join(" · ")}${labels.length > 2 ? ` +${labels.length - 2}` : ""}` :
          translated("使用工作流預設");
        markChanged();
      }
      if (element.matches("[data-reference-binding]")) { recipe.reference_bindings[element.dataset.referenceBinding] = element.value; markChanged(); }
      if (element.matches("[data-branch]")) { recipe.branches[element.dataset.branch] = element.checked; markChanged(); }
      if (element.matches("[data-row-enabled]")) { recipe.prefix_rows[Number(element.dataset.rowEnabled)].enabled = element.checked; markChanged(); }
      if (element.id === "studioBackend") {
        if (recipe.backend === "openai" && ![[1024,1024],[1024,1536],[1536,1024]].some(([w,h]) => w === recipe.width && h === recipe.height)) {
          recipe.width = 1024; recipe.height = 1536; populateRecipe(); markChanged();
        }
        populateProviders();
      }
      if (element.id === "studioCharacters") {
        try { recipe.characters = JSON.parse(element.value.trim() || "[]"); markChanged(); }
        catch { notice("角色提示 JSON 有誤，請修正後保存。",true); }
      }
      if (element.dataset.recipe === "text_mode") { $("#studioRaffleSettings").hidden = recipe.text_mode !== "raffle"; populateProviders(); }
      if (element.id === "studioWorkflow") {
        bindStudioWorkflow(recipe, selectedWorkflow());
        populateRecipe();
        markChanged();
      }
      if (element.id === "studioWordlistInsert" && element.value) {
        const body = $("#studioBody");
        const insertion = `__${element.value}__`;
        body.setRangeText(insertion, body.selectionStart, body.selectionEnd, "end");
        recipe.body = body.value;
        markChanged();
        element.value = "";
      }
      if (element.id === "studioReferenceFiles" || element.id === "studioCandidateFiles") {
        const files = Array.from(element.files);
        element.value = "";
        importFiles(files, element.id === "studioReferenceFiles" ? "reference" : "candidate").catch(error => notice(error.message, true));
      }
      if (element.id === "studioReviewFilter") renderReview();
      if (element.matches("[data-caption-select]")) {
        if (element.checked) state.captionSelection.add(element.dataset.captionSelect);
        else state.captionSelection.delete(element.dataset.captionSelect);
        renderBatchCount();
      }
      if (element.matches("[data-image-role]")) {
        api(`/projects/${state.project.project_id}/images/${element.dataset.imageRole}`, {method:"PUT",body:{role:element.value}}).then(refreshImages).catch(error => notice(error.message,true));
      }
      if (element.matches("[data-reference-enabled]")) {
        api(`/projects/${state.project.project_id}/images/${element.dataset.referenceEnabled}`, {method:"PUT",body:{review:element.checked ? "pending" : "excluded"}}).then(refreshImages).catch(error => notice(error.message,true));
      }
      if (element.id === "studioCaptionMethod" || element.id === "studioCaptionModel") {
        $("#studioCaptionModelField").hidden = ["wd14","pixai"].includes($("#studioCaptionMethod").value);
        localStorage.setItem("studio-caption-options-" + state.project.project_id, JSON.stringify({method:$("#studioCaptionMethod").value,model:$("#studioCaptionModel").value}));
      }
    });
  }

  function bindWildcardEvents() {
    $("#studioWildcardV2").addEventListener("focusin", event => {
      if (event.target.matches("[data-v2-pool]")) void loadWildcardV2Pools();
    });
    $("#studioWildcardV2").addEventListener("focusout", event => {
      if (event.target.matches("[data-v2-short]")) {
        queueMicrotask(() => { if (state.project) renderWildcardV2(state.project.studio); });
      }
    });
    $("#studioWildcardV2").addEventListener("paste", event => {
      const short = event.target;
      if (!short.matches("[data-v2-short]")) return;
      const text = event.clipboardData?.getData("text/plain").replace(/\r\n?/g, "\n") || "";
      if (!text.includes("\n")) return;
      event.preventDefault();
      const [start, end] = [short.selectionStart, short.selectionEnd];
      const slot = short.closest("[data-v2-category]");
      const editor = slot.querySelector("[data-v2-long]");
      state.v2Editor = slot.dataset.v2Category;
      renderWildcardV2(state.project.studio);
      editor.setRangeText(text.slice(0, editor.maxLength - editor.value.length + end - start), start, end, "end");
      setWildcardV2Value(short.dataset.v2Setting, editor.value);
      editor.focus();
    });
  }
