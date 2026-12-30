  async function checkTagCompletionStatus() {
    try {
      creativeState.tagStatus = await creativeJson('/api/tag-completions/status');
    } catch {
      creativeState.tagStatus = null;
    }
    renderTagCompletionBanner();
  }

  function renderTagCompletionBanner() {
    const banner = $('#tagCompletionBanner');
    if (!banner) return;
    if (creativeState.profile !== 'anima') {
      banner.hidden = true;
      return;
    }
    if (creativeState.tagDownloading) {
      banner.hidden = false;
      banner.className = 'tag-completion-banner';
      banner.innerHTML = '<span>正在下载并导入 Danbooru 标签库……</span><button disabled>下载中</button>';
      return;
    }
    if (!creativeState.tagStatus || !creativeState.tagStatus.installed) {
      banner.hidden = false;
      banner.className = 'tag-completion-banner';
      banner.innerHTML = '<span>Danbooru 标签自动补全库未安装（约 1.5MB）。</span><button data-tag-action="download">下载安装标签库</button>';
      return;
    }
    banner.hidden = true;
  }

  async function triggerTagDownload() {
    creativeState.tagDownloading = true;
    renderTagCompletionBanner();
    try {
      await creativeJson('/api/tag-completions/download', {method: 'POST'});
      const poll = setInterval(async () => {
        try {
          const status = await creativeJson('/api/tag-completions/status');
          if (status.installed) {
            clearInterval(poll);
            creativeState.tagStatus = status;
            creativeState.tagDownloading = false;
            const banner = $('#tagCompletionBanner');
            if (banner) {
              banner.className = 'tag-completion-banner is-ready';
              banner.innerHTML = `<span>✓ Danbooru 标签库已就绪（共 ${(status.total_tags || 0).toLocaleString()} 个标签）。</span><button data-tag-action="dismiss">关闭</button>`;
              setTimeout(() => { if (banner && banner.classList.contains('is-ready')) banner.hidden = true; }, 4000);
            }
          }
        } catch {
          // ignore transient poll errors
        }
      }, 1500);
    } catch (err) {
      creativeState.tagDownloading = false;
      showCreativeError(err);
      renderTagCompletionBanner();
    }
  }

  let tagFetchTimer = null;
  let tagAbortController = null;
  let activeTagSlot = null;
  let activeTagInput = null;
  let tagCandidates = [];
  const normalizeTagKey = (value) => String(value || '').replace(/_/g, ' ').trim().toLowerCase();
  let tagSelectedIndex = 0;

  function hideTagDropdown() {
    clearTimeout(tagFetchTimer);
    tagAbortController?.abort();
    tagAbortController = null;
    tagCandidates = [];
    tagSelectedIndex = 0;
    activeTagInput = null;
    activeTagSlot = null;
    const dropdown = $('#tagAutocompleteDropdown');
    if (dropdown) dropdown.hidden = true;
  }

  function getTagTokenAtCursor(textarea) {
    const text = textarea.value;
    const pos = textarea.selectionStart;
    const lastComma = text.lastIndexOf(',', pos - 1);
    const start = lastComma === -1 ? 0 : lastComma + 1;
    const rawToken = text.slice(start, pos);
    if (rawToken.includes('\n')) return null;
    const query = rawToken.trim();
    return { query, start, end: pos };
  }

  function formatTagCount(count) {
    const n = Number(count) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
    if (n >= 1000) return (n / 1000).toFixed(0) + 'k';
    return String(n);
  }

  function updateTagHighlight() {
    const dropdown = $('#tagAutocompleteDropdown');
    if (!dropdown || dropdown.hidden) return;
    const items = dropdown.querySelectorAll('.tag-autocomplete-item');
    items.forEach((el, idx) => {
      el.classList.toggle('is-selected', idx === tagSelectedIndex);
      if (idx === tagSelectedIndex) {
        el.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function renderTagDropdown() {
    const dropdown = $('#tagAutocompleteDropdown');
    if (!dropdown || !activeTagInput || !tagCandidates.length) {
      hideTagDropdown();
      return;
    }

    const currentSlotTags = new Set(
      (activeTagInput.value || '').split(',').map(normalizeTagKey).filter(Boolean)
    );
    const allProjectTags = new Set();
    Object.values(creativeState.project?.slots || {}).forEach(val => {
      (val || '').split(',').forEach(s => {
        const t = normalizeTagKey(s);
        if (t) allProjectTags.add(t);
      });
    });

    const catLabels = {0: '普通', 1: '画师', 3: '作品', 4: '角色', 5: '元标签'};

    dropdown.innerHTML = tagCandidates.map((item, idx) => {
      const tagText = item.display_tag || (item.tag || '').replace(/_/g, ' ');
      const tagLower = normalizeTagKey(tagText);
      const inCurrent = currentSlotTags.has(tagLower);
      const inProject = allProjectTags.has(tagLower);
      const isAdded = inCurrent || inProject;
      const isSelected = idx === tagSelectedIndex;
      const catName = catLabels[item.category] || '标签';
      const zhHtml = item.translation_zh ? `<span class="tag-zh">${escapeHtml(item.translation_zh)}</span>` : '';
      const aliasList = (item.aliases || []).slice(0, 4);
      const aliasHtml = zhHtml + (aliasList.length ? `<span class="tag-alias">别名: ${escapeHtml(aliasList.join('、'))}</span>` : '');
      const addedBadge = inCurrent ? '<span class="tag-added-badge">当前已加</span>' : (inProject ? '<span class="tag-added-badge">已在其他槽</span>' : '');

      return `<div class="tag-autocomplete-item ${isSelected ? 'is-selected' : ''} ${isAdded ? 'is-added' : ''}" data-tag-index="${idx}">` +
        `<span class="tag-cat-badge tag-cat-${item.category}">${catName}</span>` +
        `<span class="tag-name">${escapeHtml(tagText)}</span>` +
        aliasHtml +
        `<span class="tag-count">${formatTagCount(item.post_count)}</span>` +
        addedBadge +
        `</div>`;
    }).join('');

    const rect = activeTagInput.getBoundingClientRect();
    dropdown.style.left = `${rect.left}px`;
    dropdown.style.width = `${Math.max(rect.width, 320)}px`;

    const spaceBelow = window.innerHeight - rect.bottom;
    if (spaceBelow < 220 && rect.top > 220) {
      dropdown.style.bottom = `${window.innerHeight - rect.top + 4}px`;
      dropdown.style.top = 'auto';
    } else {
      dropdown.style.top = `${rect.bottom + 4}px`;
      dropdown.style.bottom = 'auto';
    }
    dropdown.hidden = false;
    updateTagHighlight();
  }

  function selectTagCandidate(candidate) {
    if (!activeTagInput || !candidate) return;
    const textarea = activeTagInput;
    const text = textarea.value;
    const pos = textarea.selectionStart;
    const lastComma = text.lastIndexOf(',', pos - 1);
    const start = lastComma === -1 ? 0 : lastComma + 1;
    const nextComma = text.indexOf(',', pos);
    const end = nextComma === -1 ? text.length : nextComma;

    const before = text.slice(0, start);
    const after = text.slice(end);

    const cleanBefore = before.length > 0 && !before.endsWith(' ') ? before + ' ' : before;
    const cleanAfter = after.replace(/^,\s*/, '');
    const insertText = (candidate.display_tag || (candidate.tag || '').replace(/_/g, ' ')) + ', ';

    textarea.value = cleanBefore + insertText + cleanAfter;
    const newCursorPos = cleanBefore.length + insertText.length;
    textarea.setSelectionRange(newCursorPos, newCursorPos);
    textarea.focus();

    hideTagDropdown();
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    renderOutput();
  }
