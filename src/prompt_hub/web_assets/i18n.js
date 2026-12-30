    (() => {
      'use strict';

      const STORAGE_KEY = 'soda-prompt-hub-ui-language';
      const SUPPORTED = new Set(['zh-CN', 'zh-TW', 'en']);
      const saved = localStorage.getItem(STORAGE_KEY);
      const browserLanguage = String(navigator.language || '').toLowerCase();
      const initial = SUPPORTED.has(saved) ? saved : browserLanguage.startsWith('zh-tw') || browserLanguage.startsWith('zh-hk') ? 'zh-TW' : 'zh-CN';
      let locale = initial;

      /* @include locale/english_common.js */

      /* @include locale/english_tools.js */

      /* @include locale/english_gallery.js */

      /* @include locale/english_patterns.js */


      /* @include locale/chinese_variants.js */

      function translate(value, {staticText = false} = {}) {
        if (typeof value !== 'string') return value;
        const trimmed = value.trim();
        if (!trimmed) return value;
        const studioTranslation = window.promptHubStudioI18n?.translate(trimmed, locale);
        if (studioTranslation !== undefined) return preserveWhitespace(value, studioTranslation);
        if (locale === 'zh-CN') {
          const simplified = toSimplified(trimmed);
          return simplified === trimmed ? value : preserveWhitespace(value, simplified);
        }
        const translated = locale === 'zh-TW'
          ? translateTraditional(trimmed, staticText)
          : translateEnglish(trimmed, staticText);
        return translated === trimmed ? value : preserveWhitespace(value, translated);
      }

      const protectedContentSelectors = [
        '#studioProjectTitle', '.studio-project-row h2', '.studio-image > p',
        '#studioCaptionEditor h2', '#studioCaptionImages [data-i18n-ignore]',
        '.studio-material-result > strong', '.studio-material-result > p',
        '#studioPromptPreview .studio-prompt-preview > p',
        '#studioWorkflow option:not([value=""])', '#studioProvider option:not([value=""])',
        '#studioCaptionModel option:not([value=""])',
        '#studioWorkflowBindings option', '#studioReferenceBindings option:not([value=""])',
        '.studio-image img', '#studioLargeImageMount img',
        '[data-i18n-ignore]', '#galleryDetailTitle', '#galleryDetailImage',
        '.project-item strong', '.recipe-item strong', '.card h3', '.card .content', '.note-preview', '.character-detail p', '.prompt-record strong',
        '.workflow-lora-selected strong', '.workflow-lora-selected small', '.workflow-lora-result strong', '.workflow-lora-result small',
        '#workflowProfile option', '[data-workflow-model] option:not([value=""])', '#workflowLoraFolder option:not([value=""])',
        '#lmModel option:not([value=""])', '#visionModel option:not([value=""])', '#wd14TaggerModel option:not([value=""])',
        '#ocSeedOutfit option:not([value=""])', '.oc-seed-prompt strong', '.oc-seed-prompt small',
        '.dataset-workspace-item strong', '.dataset-workspace-item span:last-child', '#datasetActiveName', '#datasetActivePath', '#datasetDetailName',
        '#datasetContinueName', '.dataset-card-body strong', '.dataset-picked-path',
        '#comfyProject option:not([value=""])', '.comfy-card-title strong', '.comfy-origin',
        '#loraCreateOc option:not([value=""])', '#loraWorkspaceSelect option:not([value=""])',
        '#galleryAlbum option:not([value=""])', '.remote-lora-card h3', '.remote-lora-breadcrumb', '.remote-card-head h2',
        '.gallery-image-button img', '.gallery-card-body > strong', '.gallery-root strong',
        '#galleryAssetProject option:not([value=""])', '#galleryReferenceProject option:not([value=""])',
        '.scene-plan-card h3', '.scene-event', '.scene-detail-list dd',
        '.style-advice-card h3', '.style-advice-card > p', '.style-lora-list strong', '.style-lora-list p',
        '#styleApplyContent > h4', '#styleApplyContent > p', '.style-notes li',
        '.style-advice-card .scene-caution li', '#styleApplyContent .scene-caution li',
        '#galleryAnalysisContent section p', '#galleryAnalysisContent section li',
        '.scene-review-check p', '.review-slot p', '.review-finding li', '.review-summary',
        '.reference-card strong',
      ].join(', ');

      function preserveContent(element, attribute = false) {
        if (!element || element.closest(protectedContentSelectors)) return true;
        if (!attribute && element.closest('script, style, pre, code, textarea')) return true;
        return Boolean(element.closest('.scene-clues') && !element.closest('.scene-clues strong'));
      }

      function translateTree(root, {staticText = false} = {}) {
        if (!root) return;
        const nodes = [];
        if (root.nodeType === Node.TEXT_NODE) {
          if (preserveContent(root.parentElement)) return;
          nodes.push(root);
        }
        else if (root.nodeType === Node.ELEMENT_NODE || root.nodeType === Node.DOCUMENT_NODE) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode(node) {
              const parent = node.parentElement;
              if (preserveContent(parent)) return NodeFilter.FILTER_REJECT;
              return node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
            }
          });
          while (walker.nextNode()) nodes.push(walker.currentNode);
        }
        nodes.forEach(node => { node.textContent = translate(node.textContent, {staticText}); });
        if (root.querySelectorAll) {
          root.querySelectorAll('[placeholder], [aria-label], [title], [alt]').forEach(element => {
            if (preserveContent(element, true)) return;
            for (const attribute of ['placeholder', 'aria-label', 'title', 'alt']) {
              if (element.hasAttribute(attribute)) element.setAttribute(attribute, translate(element.getAttribute(attribute), {staticText}));
            }
          });
        }
      }

      function setLocale(next) {
        if (!SUPPORTED.has(next)) return;
        localStorage.setItem(STORAGE_KEY, next);
        if (next !== locale) window.location.reload();
      }

      function formatLocalizedNumber(value) {
        return new Intl.NumberFormat(locale).format(value || 0);
      }

      window.promptHubI18n = {
        getLocale: () => locale,
        setLocale,
        t: (value, options) => translate(value, options),
        translateTree,
        formatNumber: formatLocalizedNumber,
      };
      window.t = (value, options) => translate(value, options);

      document.documentElement.lang = locale;
      document.addEventListener('DOMContentLoaded', () => {
        translateTree(document.body, {staticText:true});
        const select = document.querySelector('#uiLanguageSelect');
        if (select) {
          select.value = locale;
          select.addEventListener('change', event => setLocale(event.currentTarget.value));
        }
        const observer = new MutationObserver(records => {
          records.forEach(record => {
            if (record.type === 'attributes') {
              if (preserveContent(record.target, true)) return;
              const attribute = record.attributeName;
              const current = record.target.getAttribute(attribute);
              const translated = translate(current);
              if (translated !== current) record.target.setAttribute(attribute, translated);
              return;
            }
            if (record.type === 'characterData') {
              if (preserveContent(record.target.parentElement)) return;
              const translated = translate(record.target.textContent);
              if (translated !== record.target.textContent) record.target.textContent = translated;
              return;
            }
            record.addedNodes.forEach(node => translateTree(node));
          });
        });
        observer.observe(document.body, {
          childList:true,
          subtree:true,
          characterData:true,
          attributes:true,
          attributeFilter:['placeholder', 'aria-label', 'title', 'alt'],
        });
        window.dispatchEvent(new CustomEvent('prompt-hub-language-ready', {detail:{locale}}));
      });
    })();
