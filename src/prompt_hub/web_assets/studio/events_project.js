  function bindProjectEvents() {
    bindOtherDrafts();
    $("#studioNewProject").addEventListener("click", () => {
      $("#studioCreateForm").hidden = false;
      $("#studioCreateForm").elements.title.focus({preventScroll:true});
    });
    $("#studioCancelCreate").addEventListener("click", () => { $("#studioCreateForm").hidden = true; });
    $("#studioCreateForm").addEventListener("submit", event => {
      event.preventDefault();
      const form = event.currentTarget;
      action(event.submitter || form.querySelector('[type="submit"]'), async () => {
        const project = await api("/projects", {method:"POST", body:{title:form.elements.title.value, target:form.elements.target.value}});
        form.reset();
        form.hidden = true;
        await openProject(project.project_id, "references");
      });
    });
    $("#studioProjectList").addEventListener("click", event => {
      const button = event.target.closest("[data-studio-project]");
      if (button) action(button, () => openProject(button.dataset.studioProject, button.dataset.projectStep));
    });
    $("#studioBackProjects").addEventListener("click", event => action(event.currentTarget, async () => { await saveCurrent(); await window.setPromptHubView("projects"); }));
    $("#studioWorkflowParametersToggle").addEventListener("click", event => {
      const button = event.currentTarget;
      const expanded = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(expanded));
      $("#studioWorkflowParameters").hidden = !expanded;
    });
    $("#studioWorkflowControls").addEventListener("click", event => {
      const button = event.target.closest("[data-override-choice]");
      if (!button || !state.project) return;
      const value = button.dataset.value === "true";
      const group = button.closest('[role="group"]');
      group.querySelectorAll("[data-override-choice]").forEach(choice =>
        choice.setAttribute("aria-pressed", String(choice.dataset.value === String(value))));
      state.project.studio.overrides[button.dataset.overrideChoice] = value;
      markChanged();
    });
  }

  function bindDraftEvents() {
    $("#studioRestoreDraft").addEventListener("click", async () => {
      await action($("#studioRestoreDraft"), () => resolveDraft(true));
    });
    $("#studioDiscardDraft").addEventListener("click", () => {
      action($("#studioDiscardDraft"), () => resolveDraft(false));
    });
  }
