  function bindProviderEvents() {
    $("#studioProviderForm").addEventListener("submit", event => {
      event.preventDefault();
      const form = event.target;
      action(event.submitter || form.querySelector('[type="submit"]'), async () => {
        const run = state.providerFormRun;
        const provider = Object.fromEntries(new FormData(form));
        provider.capabilities = {references:form.elements.references.checked};
        const result = await api("/settings", {method:"PUT",body:{provider}});
        if (run === state.providerFormRun) {
          form.elements.id.value = result.saved_provider_id;
          if (form.elements.api_key.value === provider.api_key) form.elements.api_key.value = "";
        }
        await bootstrap();
        renderSettings();
        if (state.project) populateRecipe();
        if (run !== state.providerFormRun) return;
        notice("圖片連線已保存。", false, "#studioSettingsStatus");
      });
    });
    $("#studioNewProvider").addEventListener("click", () => {
      state.providerFormRun++;
      $("#studioProviderForm").reset();
      $("#studioProviderForm").elements.id.value = "";
      clearProviderModels();
    });
    $("#studioConnectionList").addEventListener("click", event => {
      const button = event.target.closest("[data-edit-provider],[data-delete-provider]");
      if (!button) return;
      const id = button.dataset.editProvider || button.dataset.deleteProvider;
      const provider = state.bootstrap.connections.providers.find(item => item.id === id);
      if (!provider) return;
      if (button.dataset.deleteProvider) {
        state.deletingProviderId = id;
        $("#studioDeleteProviderName").textContent = provider.label;
        $("#studioDeleteProviderDialog").showModal();
        return;
      }
      state.providerFormRun++;
      const form = $("#studioProviderForm");
      ["id","label","kind","base_url","model"].forEach(name => { form.elements[name].value = provider[name]; });
      form.elements.api_key.value = "";
      form.elements.references.checked = provider.capabilities?.references !== false;
      clearProviderModels();
    });
    $("#studioConfirmDeleteProvider").addEventListener("click", event => action(event.currentTarget, async () => {
      const id = state.deletingProviderId;
      if (!id) return;
      await api("/providers/" + encodeURIComponent(id), {method:"DELETE"});
      const form = $("#studioProviderForm");
      if (form.elements.id.value === id) {
        state.providerFormRun++;
        form.reset();
        form.elements.id.value = "";
        clearProviderModels();
      }
      await bootstrap();
      renderSettings();
      if (state.project) populateRecipe();
      if (state.deletingProviderId === id) {
        state.deletingProviderId = "";
        $("#studioDeleteProviderDialog").close();
      }
      notice("圖片連線已刪除。", false, "#studioSettingsStatus");
    }));
    $("#studioProviderForm").addEventListener("input", event => {
      if (["base_url", "api_key"].includes(event.target.name)) clearProviderModels();
    });
    $("#studioProviderForm").elements.kind.addEventListener("change", clearProviderModels);
    $("#studioDiscoverProviderModels").addEventListener("click", event => action(event.currentTarget, async () => {
      const form = $("#studioProviderForm");
      if (!form.elements.base_url.reportValidity()) return;
      clearProviderModels();
      const run = state.providerDiscoveryRun;
      const controller = new AbortController();
      state.providerDiscoveryController = controller;
      notice("正在抓取模型…", false, "#studioProviderModelsStatus");
      try {
        const result = await api("/providers/models", {method:"POST", body:Object.fromEntries(new FormData(form)), signal:controller.signal});
        if (run !== state.providerDiscoveryRun) return;
        const models = result.models;
        $("#studioProviderModelSelect").innerHTML = '<option value="">' + (window.t?.("選擇抓取的模型") || "選擇抓取的模型") + '</option>' + models.map(model => `<option value="${escape(model.id)}" data-i18n-ignore>${escape(model.name)}</option>`).join("");
        $("#studioProviderModelSelect").value = models.some(model => model.id === form.elements.model.value) ? form.elements.model.value : "";
        $("#studioProviderModelSelectField").hidden = !models.length;
        notice(models.length ? (window.t?.("已抓取模型") || "已抓取模型") + " " + models.length : "模型清單為空，可手動填寫。", false, "#studioProviderModelsStatus");
      } catch (error) {
        if (run === state.providerDiscoveryRun) {
          const http = error.message.match(/HTTP (\d+)/);
          const message = http ? (window.t?.("模型清單請求失敗，HTTP") || "模型清單請求失敗，HTTP") + " " + http[1] : (window.t?.(error.message) || error.message);
          notice(message, true, "#studioProviderModelsStatus");
        }
      } finally {
        if (run === state.providerDiscoveryRun) state.providerDiscoveryController = null;
      }
    }));
    $("#studioProviderModelSelect").addEventListener("change", event => {
      if (event.target.value) $("#studioProviderForm").elements.model.value = event.target.value;
    });
    $("#studioManageChatModels").addEventListener("click", () => window.openModelEndpoints());
  }

  function bindToolEvents() {
    $("#studioLocalToolsForm").addEventListener("submit", event => {
      event.preventDefault();
      const form = event.target;
      action(event.submitter || form.querySelector('[type="submit"]'), async () => {
        await api("/settings", {method:"PUT",body:{comfy_root:form.elements.comfy_root.value}});
        await state.sodaPoolsRequest;
        state.sodaFamilies = null;
        state.sodaPoolsFailed = false;
        notice("本機工具目錄已保存。", false, "#studioSettingsStatus");
      });
    });
    $("#studioWorkerForm").addEventListener("submit", event => {
      event.preventDefault();
      const form = event.target;
      action(event.submitter || form.querySelector('[type="submit"]'), async () => {
        await api("/settings", {method:"PUT",body:{caption_worker:Object.fromEntries(new FormData(form))}});
        notice("標注工作器設定已保存。", false, "#studioSettingsStatus");
      });
    });
    $("#studioOpenModels").addEventListener("click", () => {
      if (window.openOptionalModels) window.openOptionalModels();
      else window.setPromptHubView("creative");
    });
    $("#studioOutputMappingForm").addEventListener("submit", event => {
      event.preventDefault();
      const form = event.target;
      action(event.submitter || form.querySelector('[type="submit"]'), async () => {
        await api("/settings", {method:"PUT",body:Object.fromEntries(new FormData(form))});
        notice("輸出目錄映射已保存。", false, "#studioSettingsStatus");
      });
    });
  }
