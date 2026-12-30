    const VIEW_MOTION_SELECTORS = {
      home: '#homePage .home-lead',
      creative: '#creativePage .creative-heading',
      gallery: '#galleryPage .gallery-heading',
      discover: '#discoveryPage .discovery-hero',
      datasets: '#workspacePage .dataset-heading',
      lora: '#loraPage .lora-hero',
      comfy: '#comfyPage .comfy-hero',
      management: '#managementPage .management-sources',
      prompts: '#archiveWorkspace .archive-header',
      characters: '#archiveWorkspace .archive-header',
    };
    let activeViewMotion = null;

    function restartCssMotion(element, className) {
      let secondFrame = 0;
      element.classList.remove(className);
      const firstFrame = window.requestAnimationFrame(() => {
        secondFrame = window.requestAnimationFrame(() => {
          element.classList.add(className);
          element.addEventListener('animationend', () => element.classList.remove(className), {once: true});
        });
      });
      return {
        cancel() {
          window.cancelAnimationFrame(firstFrame);
          if (secondFrame) window.cancelAnimationFrame(secondFrame);
          element.classList.remove(className);
        },
      };
    }

    function prefersReducedMotion() {
      return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    }

    function viewMotionTarget(view) {
      if (view === 'remote') {
        const usageMode = document.documentElement.dataset.usageMode || 'mac_remote';
        return document.querySelector(`#remotePage .remote-hero[data-usage-only="${usageMode}"]`);
      }
      const selector = VIEW_MOTION_SELECTORS[view];
      return selector ? document.querySelector(selector) : null;
    }

    function playViewEnter(view, customTarget) {
      if (prefersReducedMotion()) return;
      const target = customTarget || viewMotionTarget(view);
      if (!target) return;
      activeViewMotion?.cancel();
      if (target.animate) {
        activeViewMotion = target.animate(
          [
            {opacity: .92, transform: 'translateY(4px)'},
            {opacity: 1, transform: 'translateY(0)'},
          ],
          {duration: 165, easing: 'cubic-bezier(.22, 1, .36, 1)'},
        );
        return;
      }
      activeViewMotion = restartCssMotion(target, 'prompt-hub-view-enter');
    }
    window.playPromptHubViewEnter = playViewEnter;

    function playPromptHubStatusPulse(element) {
      if (prefersReducedMotion() || !element) return;
      if (!element.animate) {
        restartCssMotion(element, 'prompt-hub-status-pulse');
        return;
      }
      element.animate(
        [
          {opacity: .68, transform: 'translateY(1px)'},
          {opacity: 1, transform: 'translateY(0)'},
        ],
        {duration: 180, easing: 'cubic-bezier(.2, .75, .2, 1)'},
      );
    }
    window.playPromptHubStatusPulse = playPromptHubStatusPulse;

    async function setView(view, options = {}) {
      const run = ++navigationRun;
      if (document.body.dataset.appView === 'characters') window.SodaCharacters?.leave();
      if (window.SodaWorkbench?.handles(view)) { currentMode=view; return window.SodaWorkbench.open(view, options); }
      if (document.body.dataset.appView === 'tagger') {
        if (!await window.SodaWorkbench.saveBeforeNavigation() || run !== navigationRun) return;
      }
      window.SodaWorkbench?.hide();
      if (!Object.hasOwn(viewLabels, view)) throw new Error('这个页面暂不可用');
      const previousView = document.body.dataset.appView || '';
      const activeRoute = window.PromptHubNavigation.current();
      const targetRoute = options.route || {view};
      const sameNonWorkbench = !options.forceReload
        && previousView === view
        && activeRoute?.view === view
        && (view !== 'prompts' || targetRoute.source === undefined || (targetRoute.source || '') === (activeRoute.source || ''))
        && (view !== 'remote' || targetRoute.tab === undefined || (targetRoute.tab || '') === (activeRoute.tab || ''));
      if (sameNonWorkbench) {
        setNavMenu(false);
        document.querySelectorAll('.app-settings-menu').forEach(menu => { menu.open = false; });
        return;
      }
      const route = window.PromptHubNavigation.commit(
        targetRoute, options.historyMode || 'push'
      );
      document.body.dataset.appView = view;
      const navigationView = view === 'studio' ? 'projects' : view;
      setNavMenu(false);
      document.querySelectorAll('.app-settings-menu').forEach(menu => { menu.open = false; });
      $('#appNavCurrent').textContent = `当前：${viewLabels[view] || '首页'}`;
      const archiveMode = view === 'prompts' || view === 'characters';
      $('#homePage').hidden = view !== 'home';
      $('#studioProjectsPage').hidden = view !== 'projects';
      $('#creativePage').hidden = view !== 'creative';
      $('#galleryPage').hidden = view !== 'gallery';
      $('#discoveryPage').hidden = view !== 'discover';
      $('#workspacePage').hidden = view !== 'datasets';
      $('#loraPage').hidden = view !== 'lora';
      $('#comfyPage').hidden = view !== 'comfy';
      $('#remotePage').hidden = view !== 'remote';
      $('#managementPage').hidden = view !== 'management';
      $('#archiveWorkspace').hidden = !archiveMode;
      $('#studioPage').hidden = view !== 'studio';
      $('#studioSettingsPage').hidden = view !== 'settings';
      if (previousView && previousView !== view) playViewEnter(view);
      document.querySelectorAll('[data-view]').forEach(button => {
        if (button.classList.contains('app-nav-button')) {
          button.setAttribute('aria-current', button.dataset.view === navigationView ? 'page' : 'false');
        }
      });
      if (archiveMode) {
        await setMode(view, route.source);
        if (run === navigationRun) $('#query').focus({preventScroll: true});
      } else if (view === 'projects' && window.ensureStudioHome) {
        currentMode = view;
        await window.ensureStudioHome();
      } else if (view === 'studio' && window.ensureDatasetStudio) {
        currentMode = view;
        await window.ensureDatasetStudio(route);
      } else if (view === 'settings' && window.ensureStudioSettings) {
        currentMode = view;
        await window.ensureStudioSettings();
      } else if (view === 'creative' && window.ensureCreativeProject) {
        currentMode = view;
        await window.ensureCreativeProject();
      } else if (view === 'discover' && window.ensureHybridSearch) {
        currentMode = view;
        await window.ensureHybridSearch();
      } else if (view === 'gallery' && window.loadGallery) {
        currentMode = view;
        await window.loadGallery(route.kind || 'all');
      } else if (view === 'datasets' && window.ensureDatasetWorkspace) {
        currentMode = view;
        await window.ensureDatasetWorkspace();
      } else if (view === 'lora' && window.ensureLoraProject) {
        currentMode = view;
        await window.ensureLoraProject();
      } else if (view === 'comfy' && window.ensureComfyResults) {
        currentMode = view;
        await window.ensureComfyResults();
      } else if (view === 'remote' && window.ensureRemoteDevices) {
        currentMode = view;
        await window.ensureRemoteDevices(route);
      } else if (view === 'management') {
        currentMode = view;
        await Promise.all([loadSourceSyncStatus(), window.ensureSourceCenter ? window.ensureSourceCenter() : Promise.resolve()]);
      } else {
        currentMode = view;
      }
      if (run === navigationRun) window.PromptHubNavigation.restore(route);
    }
    window.setPromptHubView = setView;

    function showNavigationError(error) {
      window.PromptHubNavigation.restore(window.PromptHubNavigation.current());
      const targets = {creative:'#creativeSaveState', gallery:'#galleryStatus', datasets:'#datasetReviewToolsResult', remote:'#remoteTaskSummary', comfy:'#comfyStatus'};
      const target = $(targets[currentMode] || '#appNavCurrent');
      target.textContent = `页面读取失败：${error.message}。可以点击导航重试。`;
      console.error(error);
    }
