(() => {
  'use strict';
  const pending = new WeakMap();
  const cardItems = new WeakMap();
  let observer, drawer;
  const array = value => Array.isArray(value) ? value.filter(Boolean) : [];
  const text = value => escapeHtml(value);
  const translate = label => window.promptHubI18n?.t(label) || label;

  // Imported OC files may contain arbitrary URLs. Only display embedded or Hub images automatically.
  function imageSource(raw) {
    if (typeof raw !== 'string') return null;
    const src = raw.trim();
    if (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/i.test(src)) return {src};
    if (/^\/(?:media\/[^/]+\/(?:thumbnail|original)\/.+|api\/gallery\/assets\/[^/]+\/media\/(?:thumbnail|original))$/.test(src)
        && !/[\\?#\s]|(?:^|\/)(?:\.|%2e){1,2}(?=\/|$)|%2f|%5c/i.test(src)) return {src};
    if (!/^https?:\/\//i.test(src)) return null;
    try {
      const url = new URL(src);
      if (!url.username && !url.password) return {src: url.href, host: url.host};
    } catch {}
    return null;
  }

  function portraits(item) {
    const pictures = [];
    const seen = new Set();
    for (const entry of [item.avatar, ...array(item.profile?.gallery)]) {
      if (!entry) continue;
      const raw = typeof entry === 'string' ? [entry] : [entry.original_url, entry.url, entry.thumbnail_url];
      const sources = raw.map(imageSource).filter(Boolean);
      const source = sources.find(image => !image.host) || sources[0];
      if (!source || seen.has(source.src)) continue;
      seen.add(source.src);
      pictures.push({...source, caption: entry.caption || ''});
    }
    return pictures;
  }

  function read(item) {
    if (!pending.has(item)) {
      const path = '/api/oc-manager/characters/' + encodeURIComponent(item.character_id);
      pending.set(item, fetchJsonWithTimeout(path).finally(() => pending.delete(item)));
    }
    return pending.get(item);
  }

  function card(item, index) {
    const line = [item.world, item.identity || item.faction || item.race].filter(Boolean).join(' · ');
    const initial = Array.from(item.name || '?')[0];
    return `<article class="card character-card" data-character-index="${index}">
      <button type="button" class="oc-preview" data-character-action="details" aria-haspopup="dialog" title="查看角色资料">
        <span class="oc-portrait">
          <span class="oc-initial" data-i18n-ignore aria-hidden="true">${text(initial)}</span>
          <img decoding="async" hidden alt="">
        </span>
        <span class="oc-caption">
          <strong data-i18n-ignore>${text(item.name)}</strong>
          <span ${line ? 'data-i18n-ignore' : ''}>${text(line || 'OC Manager 本地副本')}</span>
          <span class="oc-counts"><span>提示词</span> ${formatNumber(item.prompt_count)} <span>图片</span> ${formatNumber(item.gallery_count)}</span>
        </span>
      </button>
      <button type="button" class="character-create-button" data-character-create>以此角色开始创作</button>
    </article>`;
  }

  async function fillPortrait(element, item) {
    const img = element.querySelector('img');
    const avatar = imageSource(item.avatar);
    img.onload = () => { img.hidden = false; };
    const fromGallery = async () => {
      img.onerror = null;
      if (!item.gallery_count || !element.isConnected) return;
      try {
        const pictures = portraits(await read(item)).filter(image => !image.host && image.src !== avatar?.src);
        if (element.isConnected && pictures.length) {
          let next = 0;
          img.onerror = () => {
            next++;
            if (next < pictures.length) img.src = pictures[next].src;
            else img.onerror = null;
          };
          img.onload = () => { img.hidden = false; img.onerror = null; };
          img.src = pictures[0].src;
        }
      } catch { /* Keep the monogram. Opening the drawer retries the request. */ }
    };
    if (avatar && !avatar.host) {
      img.onerror = fromGallery;
      img.src = avatar.src;
    } else await fromGallery();
  }

  function attach(root, items) {
    // This observer starts loading each portrait. A second native lazy-load
    // would wait forever for the hidden image to become visible before load.
    observer?.disconnect();
    if (window.IntersectionObserver) {
      observer = new IntersectionObserver(entries => {
        for (const {target, isIntersecting} of entries) {
          if (!isIntersecting || !target.isConnected) continue;
          observer.unobserve(target);
          fillPortrait(target, items[Number(target.dataset.characterIndex)]);
        }
      }, {rootMargin: '200px'});
    }
    root.querySelectorAll('[data-character-index]').forEach(element => {
      const item = items[Number(element.dataset.characterIndex)];
      cardItems.set(element, item);
      if (!item?.avatar && !item?.gallery_count) return;
      if (observer) observer.observe(element);
      else fillPortrait(element, item);
    });
  }

  function prepare() {
    const panel = $('#ocImportPanel');
    if (panel.querySelector('details')) return;
    // Keep existing file controls and their event handlers intact.
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    const label = panel.querySelector('.section-label');
    summary.append(label);
    details.append(summary, ...panel.childNodes);
    panel.append(details);
    $('#searchButton').before($('#ocFilters'));
    const picker = panel.querySelector('.file-picker');
    picker.tabIndex = 0;
    picker.setAttribute('role', 'button');
    picker.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        $('#ocFile').click();
      }
    });
  }

  function profileMarkup(item) {
    const profile = item.profile || {};
    const role = item.sheet_role === 'pc' ? '玩家角色' : item.sheet_role === 'npc' ? '非玩家角色' : item.sheet_role;
    const traits = [item.gender, item.age, item.race, item.identity].filter(Boolean).join(' · ');
    const records = (heading, entries, title, body) => {
      if (!entries.length) return '';
      const rows = entries.map(entry => `<div class="prompt-record" data-i18n-ignore><strong>${text(title(entry))}</strong><p>${text(body(entry))}</p></div>`).join('');
      return `<details><summary>${text(heading)} <span>${formatNumber(entries.length)}</span></summary>${rows}</details>`;
    };
    const prompts = array(item.prompts);
    return `<div class="oc-identity">
      <p data-i18n-ignore>${text([item.world, item.faction, item.affiliation].filter(Boolean).join(' · '))}</p>
      <p data-i18n-ignore>${text(traits)}</p>
      <p>${text(role)} <span data-i18n-ignore>${text(item.player_name)}</span></p>
      <p><span>更新时间</span> ${text((item.source_updated_at || item.imported_at || '').slice(0, 10))}</p>
    </div>
    <div class="character-detail">
      <h4>角色资料</h4>
      <p ${item.story ? 'data-i18n-ignore' : ''}>${text(item.story || '暂无故事内容')}</p>
      ${records('角色提示词', prompts, row => row.label || translate('未命名提示词'), row => row.text)
        || '<h4>角色提示词</h4><p>这个角色还没有保存提示词。</p>'}
      ${records('模块', array(profile.modules), row => row.title, row => row.body)}
      ${records('时间线', array(profile.timeline), row => [row.date, row.title].filter(Boolean).join(' · '), row => row.description)}
      ${records('关系', array(profile.relationships), row => [row.type, row.targetName || row.targetId].filter(Boolean).join(' · '), row => row.note)}
    </div>`;
  }

  function gallery(root, item) {
    const images = portraits(item);
    if (!images.length) return;
    let index = Math.max(0, images.findIndex(image => !image.host));
    const frame = root.querySelector('.oc-gallery');
    const show = (consent = false) => {
      const current = images[index];
      frame.hidden = false;
      frame.innerHTML = `<div class="oc-display"></div>
        <div class="oc-stepper"${images.length > 1 ? '' : ' hidden'}>
          <button type="button" data-step="-1" aria-label="上一张">‹</button>
          <span>${index + 1} / ${images.length}</span>
          <button type="button" data-step="1" aria-label="下一张">›</button>
        </div>
        <p data-i18n-ignore>${text(current.caption)}</p>`;
      const display = frame.querySelector('.oc-display');
      if (current.host && !consent) {
        display.innerHTML = `<button type="button" data-load><span>加载外链立绘</span><small data-i18n-ignore>${text(current.host)}</small></button>`;
      } else {
        const image = document.createElement('img');
        image.alt = item.name;
        image.referrerPolicy = 'no-referrer';
        image.onerror = () => { display.textContent = '暂无预览图'; };
        image.src = current.src;
        display.append(image);
      }
    };
    frame.onclick = event => {
      if (event.target.closest('[data-load]')) show(true);
      const step = event.target.closest('[data-step]');
      if (!step) return;
      index = (index + Number(step.dataset.step) + images.length) % images.length;
      show();
      frame.querySelector('[data-step="' + step.dataset.step + '"]').focus({preventScroll: true});
    };
    show();
  }

  function leave() {
    observer?.disconnect();
    observer = null;
    if (drawer?.open) drawer.close();
  }

  async function open(item, source) {
    if (drawer?.open) drawer.close();
    const dialog = document.createElement('dialog');
    drawer = dialog;
    dialog.className = 'oc-drawer';
    dialog.setAttribute('aria-labelledby', 'ocDrawerTitle');
    dialog.innerHTML = `<div class="oc-drawer-head">
        <button type="button" data-close aria-label="返回角色库" autofocus>×</button>
        <h2 id="ocDrawerTitle" data-i18n-ignore>${text(item.name)}</h2>
        <button type="button" class="character-create-button" data-start-oc>以此角色开始创作</button>
      </div>
      <section class="oc-gallery" hidden></section>
      <div class="oc-data" aria-live="polite">正在读取…</div>`;
    document.body.append(dialog);
    dialog.addEventListener('close', () => {
      if (dialog === drawer) drawer = null;
      dialog.remove();
    }, {once: true});
    dialog.addEventListener('click', event => {
      if (event.target.closest('[data-close]') ||
          (event.target === dialog && event.clientX < dialog.getBoundingClientRect().left)) dialog.close();
      if (event.target.closest('[data-start-oc]')) {
        dialog.close();
        if (source.isConnected) source.querySelector('[data-character-create]').click();
      }
      if (event.target.closest('[data-retry]')) open(item, source);
    });
    dialog.showModal();
    const data = dialog.querySelector('.oc-data');
    try {
      const full = await read(item);
      if (!dialog.open || drawer !== dialog) return;
      data.innerHTML = profileMarkup(full);
      gallery(dialog, full);
    } catch (error) {
      if (!dialog.open) return;
      data.innerHTML = `<p><strong>读取失败:</strong> <span data-i18n-ignore>${text(error.message)}</span></p><button type="button" data-retry>重新读取角色资料</button>`;
    }
  }

  async function preview(card) {
    const item = cardItems.get(card);
    if (!item) return null;
    const full = await read(item);
    return {
      name: full.name || item.name, story: full.story,
      identity: [full.world, full.faction, full.identity || full.race].filter(Boolean).join(' · '),
      portrait: portraits(full).find(image => !image.host)?.src,
      prompts: array(full.prompts).filter(prompt => prompt.text)
    };
  }

  window.SodaCharacters = {card, prepare, attach, open, leave, preview,
    showProfile(card) {
      const item = cardItems.get(card);
      if (item && card.isConnected) return open(item, card);
    }
  };
})();
