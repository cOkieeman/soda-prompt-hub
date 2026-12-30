  function bindLoraEvents() {
    $("#studioLoraCollapseToggle")?.addEventListener("click", () => {
      loraPanelCollapsed = !loraPanelCollapsed;
      try { localStorage.setItem("soda-studio-lora-collapsed-v1", loraPanelCollapsed ? "1" : "0"); } catch {}
      renderStudioLoras();
    });
    $("#studioOpenLoraPicker")?.addEventListener("click", () => { void openLoraPicker(); });
    $("#studioOpenLoraHub")?.addEventListener("click", () => {
      window.SodaLoraHub?.open("loras");
      window.setPromptHubView?.("lora");
    });
    $("#studioLoraList")?.addEventListener("click", event => {
      if (!state.project) return;
      const loras = state.project.studio.loras || [];
      const expand = event.target.closest("[data-studio-lora-expand]");
      if (expand) {
        const item = loras[Number(expand.dataset.studioLoraExpand)];
        if (item) {
          const key = studioLoraKey(item, Number(expand.dataset.studioLoraExpand));
          expandedLoraKey = expandedLoraKey === key ? null : key;
          renderStudioLoras();
        }
        return;
      }
      const toggle = event.target.closest("[data-studio-lora-toggle]");
      if (toggle) {
        const item = loras[Number(toggle.dataset.studioLoraToggle)];
        if (item) { item.enabled = item.enabled === false; renderStudioLoras(); markChanged(); }
        return;
      }
      const remove = event.target.closest("[data-studio-lora-remove]");
      if (remove) {
        loras.splice(Number(remove.dataset.studioLoraRemove), 1);
        renderStudioLoras(); markChanged();
        return;
      }
      const groupToggle = event.target.closest("[data-studio-lora-group-mode]");
      if (groupToggle) {
        const item = loras[Number(groupToggle.dataset.studioLoraGroupMode)];
        if (!item) return;
        const groups = normalizeTriggerGroups(item.trigger_groups ?? item.trigger_words ?? []);
        const wasGroup = item.group_mode !== false;
        const nextGroup = !wasGroup;
        if (wasGroup && !nextGroup) {
          // Group -> Word mode: expand currently active groups into individual words
          item.active_triggers = splitTriggerWords(item.active_triggers ?? groups);
        } else if (!wasGroup && nextGroup) {
          // Word -> Group mode: keep any group that has at least one active word
          const activeWordSet = new Set(splitTriggerWords(item.active_triggers || []).map(w => w.toLowerCase()));
          item.active_triggers = groups.filter(g => splitTriggerWords([g]).some(w => activeWordSet.has(w.toLowerCase())));
        }
        item.trigger_groups = groups;
        item.group_mode = nextGroup;
        renderStudioLoras(); markChanged();
        return;
      }
      const trig = event.target.closest("[data-studio-lora-trigger]");
      if (trig) {
        const item = loras[Number(trig.dataset.studioLoraTrigger)];
        if (!item) return;
        const groupMode = item.group_mode !== false;
        const groups = normalizeTriggerGroups(item.trigger_groups ?? item.trigger_words ?? []);
        const units = groupMode ? groups : splitTriggerWords(groups);
        const target = units[Number(trig.dataset.triggerIndex)];
        if (!target) return;
        const current = groupMode
          ? normalizeTriggerGroups(item.active_triggers ?? groups)
          : splitTriggerWords(item.active_triggers ?? units);
        const pos = current.findIndex(w => w.toLowerCase() === target.toLowerCase());
        if (pos >= 0) current.splice(pos, 1);
        else current.push(target);
        item.active_triggers = current;
        renderStudioLoras(); markChanged();
        return;
      }
      const allBtn = event.target.closest("[data-studio-lora-triggers-all]");
      if (allBtn) {
        const item = loras[Number(allBtn.dataset.studioLoraTriggersAll)];
        if (item) {
          const groups = normalizeTriggerGroups(item.trigger_groups ?? item.trigger_words ?? []);
          item.active_triggers = item.group_mode !== false ? [...groups] : splitTriggerWords(groups);
          renderStudioLoras(); markChanged();
        }
        return;
      }
      const noneBtn = event.target.closest("[data-studio-lora-triggers-none]");
      if (noneBtn) {
        const item = loras[Number(noneBtn.dataset.studioLoraTriggersNone)];
        if (item) { item.active_triggers = []; renderStudioLoras(); markChanged(); }
      }
    });
    $("#studioLoraList")?.addEventListener("change", event => {
      const input = event.target?.closest?.("[data-studio-lora-strength]");
      if (!input || !state.project) return;
      const item = (state.project.studio.loras || [])[Number(input.dataset.studioLoraStrength)];
      if (item && Number.isFinite(Number(input.value))) {
        item.strength = Math.max(-2, Math.min(2, Number(input.value)));
        item.clip_strength = item.strength;
        input.value = String(item.strength);
        markChanged();
      }
    });
  }
