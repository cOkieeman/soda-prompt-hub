  function bindImportEvents() {
    $("#studioPage").addEventListener("submit", event => {
      if (event.target.id !== "studioCaptionForm") return;
      event.preventDefault();
      const form = event.target;
      action(event.submitter || form.querySelector('[type="submit"]'), () => saveCaption(form));
    });
    $("#studioWorkflowFile").addEventListener("change", event => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      action($("#studioImportWorkflow"), async () => {
        const parameters = new URLSearchParams({filename:file.name,label:file.name.replace(/\.json$/i,""),target:state.project.target_profile});
        const workflow = await api(`/workflows?${parameters}`, {method:"POST",body:file}).catch(error => {
          const detail = error.status ? `HTTP ${error.status} · ${error.message}` : error.message;
          window.SodaActivity?.start({title:"导入工作流"}).fail(detail);
          throw error;
        });
        await bootstrap();
        bindStudioWorkflow(state.project.studio, workflow);
        populateRecipe();
        markChanged();
        await saveCurrent();
        notice(workflow.import_format === "comfyui_ui"
          ? `已轉換畫布，匯入 ${workflow.node_count} 個執行節點。請核對欄位與輸出節點。`
          : `已匯入 ${workflow.node_count} 個節點，可調整欄位對應。`);
      });
    });
    $("#studioAnnotationFiles").addEventListener("change", async event => {
      const files = Array.from(event.target.files);
      event.target.value = "";
      try {
        const records = [];
        for (const file of files) {
          const text = await file.text();
          records.push({filename:file.name,annotation:file.name.toLowerCase().endsWith(".txt") ? {long:text} : JSON.parse(text)});
        }
        const result = await api(`/projects/${state.project.project_id}/annotations/import`, {method:"POST",body:{records}});
        await refreshImages();
        if (state.selectedImage) renderCaptionEditor(state.selectedImage);
        notice(`已匯入 ${result.item_ids.length} 份標注。${result.errors.map(item => item.filename + " " + item.error).join("；")}`, Boolean(result.errors.length));
      } catch(error) { notice(error.message, true); }
    });
    document.addEventListener("click", event => {
      const close = event.target.closest("[data-studio-close]");
      if (close) document.getElementById(close.dataset.studioClose).close();
    });
    $("#studioWordlistSelect").addEventListener("change", event => {
      const item = state.bootstrap.wordlists.find(item => item.name === event.target.value);
      const form = $("#studioWordlistForm");
      form.elements.name.value = item?.name || "";
      form.elements.content.value = item?.content || "";
    });
    $("#studioWordlistForm").addEventListener("submit", event => {
      event.preventDefault();
      const form = event.target;
      action(event.submitter || form.querySelector('[type="submit"]'), async () => {
        await api("/wordlists", {method:"PUT",body:{name:form.elements.name.value,content:form.elements.content.value}});
        await bootstrap();
        renderWordlists();
        $("#studioWordlistStatus").textContent = "詞庫已保存";
      });
    });
    $("#studioMaterialSearch").addEventListener("submit", async event => {
      event.preventDefault();
      const query = event.target.elements.query.value;
      try {
        const response = await fetch("/api/search?" + new URLSearchParams({query,limit:"20"}));
        const result = await response.json();
        if (!response.ok) throw new Error("素材搜尋失敗");
        const items = result.results || result.items || [];
        $("#studioMaterialResults").innerHTML = items.map((item,index) => `<article class="studio-material-result"><strong>${escape(item.title || item.name || "")}</strong><p>${escape(item.prompt || item.text || item.content || "")}</p><button type="button" data-material-index="${index}">${state.materialSelection ? "加入角色" : "加入所選欄位"}</button></article>`).join("") || "<p>沒有找到符合的素材。</p>";
        $("#studioMaterialResults").onclick = click => {
          const button = click.target.closest("[data-material-index]");
          if (!button) return;
          const item = items[Number(button.dataset.materialIndex)];
          if (state.materialSelection) {
            if (state.materialSelection(item) === false) return;
            button.textContent = "已加入";
            button.disabled = true;
            return;
          }
          const name = $("#studioMaterialField").value;
          const text = item.prompt || item.text || item.content || "";
          state.project.studio[name] = [state.project.studio[name],text].filter(Boolean).join("\n");
          populateRecipe();
          markChanged();
          button.textContent = "已加入";
          button.disabled = true;
        };
      } catch (error) { $("#studioMaterialResults").textContent = error.message; }
    });
  }
