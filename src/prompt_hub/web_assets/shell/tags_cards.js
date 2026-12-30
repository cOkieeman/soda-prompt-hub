    async function ensureTagLabels(tags, options = {}) {
      const values = tags.map(value => String(value || '').trim()).filter(Boolean);
      const canonicalPattern = /^[A-Za-z0-9][A-Za-z0-9_()'./:+\- ]*$/;
      const unique = [...new Map(values.map(value => [value.toLowerCase(),value])).values()];
      const missing = unique.filter(value => canonicalPattern.test(value) && (options.retryUnknown ? !tagLabelCache.get(value.toLowerCase())?.zh : !tagLabelCache.has(value.toLowerCase())));
      const progress = {processed:0,total:missing.length,translated:0,untranslated:0};
      options.onProgress?.({...progress});
      if (!missing.length) return false;
      const batchSize = Math.max(1,Math.min(500,options.batchSize || 500));
      let changed = false;
      for (let index = 0; index < missing.length; index += batchSize) {
        if (options.signal?.aborted) throw options.signal.reason || new Error('已停止');
        const batch = missing.slice(index,index+batchSize);
        const payload = await fetchJsonWithTimeout('/api/tags/localize', {method:'POST', signal:options.signal, headers:{'Content-Type':'application/json'}, body:JSON.stringify({tags:batch, language:'zh',allow_model:options.allowModel !== false})},options.timeoutMs || 65000);
        (payload.items || []).forEach(item => {
          const key = String(item.en).toLowerCase();
          if (item.zh || !tagLabelCache.get(key)?.zh) tagLabelCache.set(key,item);
        });
        const translated = batch.filter(tag => tagLabelCache.get(tag.toLowerCase())?.zh).length;
        progress.processed += batch.length;
        progress.translated += translated;
        progress.untranslated += batch.length-translated;
        options.onProgress?.({...progress});
        changed = true;
      }
      return changed;
    }

    function tagValuesFromItem(item) {
      return item.kind === 'tag' ? [item.title, ...String(item.content || '').split(',')] : [];
    }

    const kindLabels = {style:'画风',prompt:'完整提示词',modifier:'修饰词',wildcard:'通配词',caption:'图片说明',tag:'标签',character_reference:'角色参照',artist_reference:'画师参照',copyright_reference:'作品参照'};
    const safetyLabels = {sfw:'普通',suggestive:'轻度成人向',adult:'成人向','explicit-adult':'明确成人向',unrated:'尚未分级'};
    const modelFamilyLabels = {'danbooru-tags':'Booru 标签',anima:'Anima',krea2:'Krea 2'};
    const categoryLabels = {'web-capture':'网页资料','kisega-tag':'服装与物件标签'};

    function tagCardTitle(item) { return item.kind === 'tag' ? displayCanonicalTag(item.title) : item.title; }
    function tagCardContent(item) {
      if (item.kind !== 'tag') return item.content;
      return tagDisplayLanguage === 'zh' ? `标准英文输出：${item.content}` : item.content;
    }

    function setTagDisplayLanguage(language) {
      tagDisplayLanguage = language === 'en' ? 'en' : 'zh';
      $('#tagLanguageToggle').textContent = tagDisplayLanguage === 'zh' ? '标签：中英' : '标签：仅英文';
      window.dispatchEvent(new CustomEvent('tag-language-change', {detail:{language:tagDisplayLanguage}}));
      if (currentMode === 'prompts') searchPrompts().catch(console.error);
    }

    window.displayCanonicalTag = displayCanonicalTag;
    window.ensureTagLabels = ensureTagLabels;
    window.getTagDisplayLanguage = () => tagDisplayLanguage;
    window.toggleTagDisplayLanguage = () => setTagDisplayLanguage(tagDisplayLanguage === 'zh' ? 'en' : 'zh');

    function visualMarkup(item) {
      if (!item.visuals?.length) return '';
      const multiple = item.visuals.length > 1;
      const cards = item.visuals.map((visual, index) => {
        const rawVisualSafety = visual.safety || item.safety || 'unrated';
        const visualSafety = escapeHtml(rawVisualSafety);
        const openLabel = multiple ? `查看第 ${index + 1} 张 ↗` : '查看大图 ↗';
        return `<a class="visual-frame" href="${escapeHtml(visual.original_url)}" target="_blank" rel="noreferrer" aria-label="查看 ${escapeHtml(item.title)} 参照图 ${index + 1}">
          <img src="${escapeHtml(visual.thumbnail_url)}" alt="${escapeHtml(item.title)} 视觉参照 ${index + 1}" loading="lazy" decoding="async">
          <span class="visual-label">${openLabel}</span><span class="visual-safety ${visualSafety}">${escapeHtml(safetyLabels[rawVisualSafety] || '尚未分级')}</span>
        </a>`;
      }).join('');
      return `<div class="visual-gallery ${multiple ? 'multi' : ''}" style="--visual-count:${item.visuals.length}">${cards}</div>`;
    }

    function personalMarkup(item) {
      const rating = Number(item.user_rating || 0);
      const stars = [1, 2, 3, 4, 5].map(value => `<button class="star-button ${value <= rating ? 'active' : ''}" data-personal-action="rating" data-rating="${value}" aria-label="${value} 星" aria-pressed="${value === rating ? 'true' : 'false'}">★</button>`).join('');
      const note = item.user_note || '';
      return `<div class="personal-tools">
        <button class="favorite-button" data-personal-action="favorite" aria-pressed="${item.favorite ? 'true' : 'false'}">${item.favorite ? '★ 已收藏' : '☆ 收藏'}</button>
        <div class="rating-control" aria-label="个人评分">${stars}</div>
        <button class="note-button ${note ? 'has-note' : ''}" data-personal-action="note-toggle">${note ? '备注 ●' : '写备注'}</button>
      </div>
      ${note ? `<p class="note-preview">${escapeHtml(note)}</p>` : ''}
      <div class="note-editor" hidden><textarea maxlength="1200" placeholder="记录适用模型、构图效果或测试想法…">${escapeHtml(note)}</textarea><button class="save-note-button" data-personal-action="note-save">保存备注</button></div>`;
    }

    function characterCard(item, index) {
      return window.SodaCharacters.card(item, index);
    }
