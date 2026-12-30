  function renderPreview() {
    const rows = state.preview?.rows || [];
    $("#studioPromptPreview").innerHTML = rows.length ? rows.slice(0, 12).map((row, index) => `<article class="studio-prompt-preview"><strong>第 ${index + 1} 張</strong><p>${escape(row.positive)}</p><small>抽詞種子 ${row.text_seed}${state.project.studio.backend === "openai" ? "" : `　出圖種子 ${row.seed}`}</small>${row.debug ? `<details><summary>Raffle 抽取紀錄</summary><p>${escape(row.debug)}</p></details>` : ""}</article>`).join("") + (rows.length > 12 ? `<p>本批共 ${rows.length} 張，顯示前 12 組。</p>` : "") : '<p class="studio-empty">填好提示詞後，預覽抽取結果。</p>';
  }

  function usePreview(preview) {
    state.preview = preview;
    state.lastDraw = wildcardV2Active(state.project.studio) ? preview.rows.at(-1) : preview.rows[0];
  }

  function previewBatch(count) {
    const request = {project:state.project};
    state.previewRequest = request;
    request.promise = drawPreview(count, request).catch(error => {
      if (state.previewRequest === request && state.project === request.project) throw error;
      return null;
    }).finally(() => {
      if (state.previewRequest === request) state.previewRequest = null;
    });
    return request.promise;
  }

  async function drawPreview(count, request) {
    const project = state.project;
    if (state.sodaPendingFamily === project.studio) {
      await state.sodaPoolsRequest;
      if (project !== state.project) throw new Error(translated("抽詞設定已變更，請重新抽詞。"));
    }
    const v2 = wildcardV2Active(project.studio);
    if (state.previewRequest !== request || state.project !== project) return null;
    if (state.lastDraw && (v2 || (count === 1 && project.studio.text_seed_mode === "increment"))) {
      project.studio.text_seed = (state.lastDraw.text_seed + 1) % (2 ** 53);
      const input = document.querySelector('[data-recipe="text_seed"]');
      input.value = project.studio.text_seed;
      markChanged();
    }
    const snapshot = JSON.stringify(project.studio);
    await saveCurrent();
    if (state.previewRequest !== request || project !== state.project) return null;
    if (snapshot !== JSON.stringify(project.studio)) throw new Error(translated("抽詞設定已變更，請重新抽詞。"));
    const result = await api(`/projects/${project.project_id}/preview`, {
      method:"POST", body:{expected_revision:project.revision, count:count === 1 ? 1 : undefined},
    });
    if (state.previewRequest !== request || project !== state.project) return null;
    if (snapshot !== JSON.stringify(project.studio)) {
      throw new Error(translated("抽詞設定已變更，請重新抽詞。"));
    }
    usePreview(result);
    try { localStorage.setItem(previewKey(state.project.project_id), JSON.stringify({recipe:JSON.stringify(state.project.studio),value:result})); } catch { }
    renderPreview();
    notice(`已準備 ${result.rows.length} 組提示詞。`);
    return result;
  }

  async function queueBatch() {
    const project = state.project;
    const pending = state.previewRequest;
    if (pending?.project === project && !await pending.promise) return;
    await saveCurrent();
    if (state.project !== project || state.previewRequest?.project === project) return;
    const v2 = wildcardV2Active(project.studio);
    let preview = state.preview;
    if (!preview || preview.rows.length !== project.studio.count || (v2 && preview.queued)) {
      preview = await previewBatch();
    }
    if (!preview || state.project !== project || state.preview !== preview) return;
    const projectId = project.project_id;
    const result = await api(`/projects/${projectId}/generate`, {
      method:"POST",body:{preview_id:preview.preview_id,expected_revision:project.revision},
    });
    if (v2) {
      if (state.preview?.preview_id === preview.preview_id) state.preview.queued = true;
      try {
        const key = previewKey(projectId);
        const saved = JSON.parse(localStorage.getItem(key));
        if (saved?.value?.preview_id === preview.preview_id) {
          saved.value.queued = true;
          localStorage.setItem(key, JSON.stringify(saved));
        }
      } catch { }
    }
    sessionStorage.setItem("studio-generation-jobs-" + projectId, JSON.stringify(result.job_ids));
    if (state.project !== project) return;
    state.generationJobIds = result.job_ids;
    notice(`已加入 ${result.job_ids.length} 個任務。`);
    await refreshImages();
  }

  async function importFiles(files, kind) {
    if (!files.length) return;
    if (state.uploadBusy) return notice("已有圖片正在匯入，請完成後再選擇檔案。", true);
    state.uploadBusy = true;
    const projectId = state.project.project_id;
    const tracker = window.SodaActivity?.start({title:kind === "reference" ? "导入参考图" : "导入候选图", percent:0});
    let imported = 0;
    try {
      for (let index = 0; index < files.length; index++) {
        if (state.project?.project_id === projectId) notice(`正在匯入 ${index + 1} / ${files.length}`);
        const query = new URLSearchParams({filename:files[index].name, kind, role:"identity"});
        await api(`/projects/${projectId}/images?${query}`, {method:"POST", body:files[index]});
        imported++;
        tracker?.update({percent:Math.round(100 * imported / files.length), detail:`${imported} / ${files.length}`});
      }
      tracker?.done(`已处理 ${imported} 张图片，相同文件会合并。`);
    } catch (error) {
      tracker?.fail(`已处理 ${imported} / ${files.length}，${error.message}`);
      if (state.project?.project_id === projectId) notice(error.message, true);
    } finally { state.uploadBusy = false; }
    if (imported && state.project?.project_id === projectId) {
      await refreshImages();
      if (state.project?.project_id !== projectId) return;
      renderWorkflow();
      if (imported === files.length) notice(`已匯入 ${files.length} 張圖片，相同檔案會合併。`);
    }
  }
