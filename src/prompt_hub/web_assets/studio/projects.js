  async function bootstrap() {
    state.bootstrap = await api("/bootstrap");
    return state.bootstrap;
  }

  function openProject(projectId, step) {
    return window.setPromptHubView("studio", {
      route:{view:"studio", project:projectId, step:step || "generate"},
    });
  }

  function renderHome() {
    const projects = state.bootstrap.projects;
    $("#studioProjectList").innerHTML = projects.length ? projects.map(project => `
      <article class="studio-project-row">
        <div><h2>${escape(project.title)}</h2><p>${escape(targets[project.target_profile] || project.target_profile)} · ${project.image_count} 張圖片 · ${project.approved_count} 張已採用</p></div>
        <span>${escape(stepLabels[project.last_step] || "生圖")}</span>
        <time datetime="${escape(project.updated_at)}">${escape(new Date(project.updated_at).toLocaleDateString(window.promptHubI18n?.getLocale() || "zh-CN"))}</time>
        <button type="button" data-studio-project="${escape(project.project_id)}" data-project-step="${escape(project.last_step)}">繼續處理</button>
      </article>`).join("") : '<p class="studio-empty">建立第一個資料集，可以從已有圖片或參考素材開始。</p>';
  }

  window.ensureStudioHome = async () => {
    await bootstrap();
    renderHome();
  };
