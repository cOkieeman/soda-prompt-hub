    async function openExample() {
      await setView('prompts');
      $('#query').value = 'victorian military uniform';
      await searchPrompts();
    }

    async function importOcFile() {
      const file = $('#ocFile').files[0];
      if (!file) return;
      const button = $('#ocImportButton');
      button.disabled = true;
      button.textContent = '正在导入…';
      $('#ocImportMessage').textContent = '';
      try {
        const response = await fetch('/api/oc-manager/import?filename=' + encodeURIComponent(file.name), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: file});
        const result = await response.json();
        if (!response.ok) throw new Error(result.detail || `导入失败: ${response.status}`);
        $('#ocImportMessage').textContent = `已导入 ${formatNumber(result.characters_imported)} 个角色 · ${formatNumber(result.worlds_imported)} 个世界`;
        await Promise.all([loadStats(), loadOcWorlds()]);
        await searchCharacters();
      } catch (error) {
        $('#ocImportMessage').textContent = `导入失败：${error.message}`;
      } finally {
        button.disabled = false;
        button.textContent = '导入到本地角色库';
      }
    }

    async function saveMark(item) {
      const response = await fetch('/api/marks', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({source_id: item.source_id, external_id: item.external_id, favorite: Boolean(item.favorite), rating: item.user_rating || null, note: item.user_note || ''})
      });
      if (!response.ok) throw new Error(`保存失败: ${response.status}`);
      Object.assign(item, await response.json());
      $('#status').textContent = '收藏和备注已保存';
      await loadStats();
      await searchPrompts(false);
    }
