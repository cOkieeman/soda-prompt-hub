  function openMaterialPicker(onSelect) {
    state.materialSelection = onSelect || null;
    $("#studioMaterialDialog h2").textContent = onSelect ? "從詞庫加入角色" : "從素材庫選詞";
    $("#studioMaterialField").closest("label").hidden = Boolean(onSelect);
    $("#studioMaterialDialog").showModal();
  }

  window.SodaStudio = {
    current: () => state,
    save: saveCurrent,
    chooseMaterial: openMaterialPicker,
    addLora: addStudioLora,
    openLoraPicker,
    reloadConnections: async () => {
      await bootstrap();
      if (state.project) populateRecipe();
      renderSettings();
    },
    setFields: fields => {
      if (!state.project) return;
      const recipe = state.project.studio;
      const wasV2 = wildcardV2Active(recipe);
      Object.assign(recipe, fields);
      if (!wasV2 && wildcardV2Active(recipe) && recipe.wildcard_v2_sampling_family !== recipe.wildcard_v2.family) {
        applyWildcardV2SamplingPreset(recipe);
      }
      populateRecipe();
      markChanged();
    },
    refresh: refreshImages,
  };

  function recipeFieldsFromPreview(row) {
    const recipe = state.project.studio;
    ["prefix","body","negative","suffix"].forEach(name => { recipe[name] = row[name]; });
    recipe.prefix_rows = [];
    recipe.text_mode = "manual";
    recipe.locks.body = true;
    populateRecipe();
    markChanged();
    notice("已將抽取結果填入欄位並鎖定。");
  }
