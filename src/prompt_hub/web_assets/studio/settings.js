  function renderExports(exports) {
    $("#studioExports").innerHTML = exports.map(item => `<p><a href="${escape(item.download_url)}" download>下載交付包 · ${item.image_count} 張圖片</a></p>`).join("");
  }

  function renderSettings() {
    const config = state.bootstrap.connections;
    $("#studioConnectionList").innerHTML = config.providers.map(provider => `<div class="studio-connection"><span><strong data-i18n-ignore>${escape(provider.label)}</strong><br><span data-i18n-ignore>${escape(provider.model)}</span> · <span>${provider.has_api_key ? "已保存憑證" : "未填憑證"}</span></span><div class="studio-connection-actions"><button type="button" data-edit-provider="${escape(provider.id)}">編輯</button><button type="button" data-delete-provider="${escape(provider.id)}">刪除</button></div></div>`).join("") || '<p class="studio-empty">加入已有的圖片 API 連線。</p>';
    $("#studioLocalToolsForm").elements.comfy_root.value = config.comfy_root || "";
    const mappingForm = $("#studioOutputMappingForm");
    mappingForm.elements.comfy_output_root.value = config.comfy_output_root || "";
    mappingForm.elements.comfy_output_url.value = config.comfy_output_url || "http://127.0.0.1:8190";
    const workerForm = $("#studioWorkerForm");
    ["python","pixai_model","detector_model","embedder_model","device"].forEach(name => { workerForm.elements[name].value = config.caption_worker?.[name] || (name === "device" ? "cpu" : ""); });
  }

  function clearProviderModels() {
    state.providerDiscoveryRun++;
    state.providerDiscoveryController?.abort();
    state.providerDiscoveryController = null;
    $("#studioProviderModelSelect").innerHTML = "";
    $("#studioProviderModelSelectField").hidden = true;
    $("#studioDiscoverProviderModels").hidden = $("#studioProviderForm").elements.kind.value !== "openai";
    notice("", false, "#studioProviderModelsStatus");
  }

  window.ensureStudioSettings = async () => {
    await bootstrap();
    renderSettings();
  };
