(function () {
  const body = document.body;
  const panel = document.querySelector('[data-panel]');
  const leaveDialog = document.getElementById('leave-dialog');
  const leaveDest = leaveDialog?.querySelector('[data-leave-dest]');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const PANEL_FADE_MS = 120;

  const allowedLeave = new Set(
    [body.dataset.githubUrl, body.dataset.linkedinUrl].filter(Boolean)
  );

  let pendingLeaveUrl = null;
  let mermaidLoadPromise = null;
  let scrollSpyRoot = null;
  let lastScrollSection = null;
  let panelPeekTimer = null;
  const PANEL_PEEK_MS = 180;

  function isSameOriginNavLink(anchor) {
    if (!anchor.href || anchor.hasAttribute('data-leave-link')) return false;
    if (anchor.target === '_blank' || anchor.hasAttribute('download')) return false;
    try {
      const u = new URL(anchor.href, location.href);
      if (u.origin !== location.origin) return false;
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      return true;
    } catch {
      return false;
    }
  }

  function panelHasMermaid(root) {
    return Boolean(root?.querySelector('pre.mermaid, .mermaid'));
  }

  function updateRail(sectionId) {
    document.querySelectorAll('[data-section-link]').forEach((a) => {
      const on = a.dataset.sectionId === sectionId;
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  function wait(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const abs = new URL(src, location.href).href;
      if ([...document.scripts].some((s) => s.src === abs)) {
        resolve();
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.body.appendChild(s);
    });
  }

  function ensureMermaid() {
    if (typeof mermaid !== 'undefined' && window.__runMermaid) {
      return Promise.resolve(window.__runMermaid());
    }
    const lib = body.dataset.mermaidLib;
    const init = body.dataset.mermaidInit;
    if (!lib || !init) return Promise.resolve();
    if (!mermaidLoadPromise) {
      mermaidLoadPromise = loadScript(lib)
        .then(() => loadScript(init))
        .then(() => window.__runMermaid?.());
    }
    return mermaidLoadPromise;
  }

  async function fetchPanelDoc(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return null;
    const html = await res.text();
    return new DOMParser().parseFromString(html, 'text/html');
  }

  async function navigate(url, { push = true } = {}) {
    const docPromise = fetchPanelDoc(url);
    const fadeMs = reducedMotion ? 0 : PANEL_FADE_MS;
    if (!reducedMotion) panel.classList.add('panel-exit');

    const doc = await Promise.all([docPromise, fadeMs ? wait(fadeMs) : null]).then(
      ([d]) => d
    );

    if (!doc) {
      location.href = url;
      return;
    }

    const nextPanel = doc.querySelector('[data-panel]');
    if (!nextPanel) {
      location.href = url;
      return;
    }

    panel.classList.remove('panel-exit');
    panel.innerHTML = nextPanel.innerHTML;

    if (!reducedMotion) {
      panel.classList.add('panel-enter');
      requestAnimationFrame(() => panel.classList.remove('panel-enter'));
    }

    document.title = doc.title;
    if (push) {
      const next = new URL(url, location.href);
      history.pushState({ url: next.href }, '', next.pathname + next.search + next.hash);
    }

    const sectionLink = doc.querySelector('[data-section-link][aria-current="page"]');
    if (sectionLink?.dataset.sectionId) updateRail(sectionLink.dataset.sectionId);

    bindPanelWidgets();
    bindFrameScroll();
    if (panelHasMermaid(panel)) {
      await ensureMermaid();
    }
  }

  function showLeaveDialog(name, url) {
    if (!leaveDialog) return;
    pendingLeaveUrl = url;
    if (leaveDest) {
      leaveDest.textContent = `Continue to ${name}: ${url}`;
    }
    leaveDialog.showModal();
  }

  function bindLeaveLinks(root) {
    root.querySelectorAll('[data-leave-link]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        const url = a.href;
        if (!allowedLeave.has(url)) return;
        showLeaveDialog(a.dataset.leaveName || 'external site', url);
      });
    });
  }

  function bindPanelWidgets() {
    bindLeaveLinks(panel);
    bindResumePicker();
    bindDiagramControls();
  }

  function bindResumePicker() {
    const select = panel.querySelector('[data-resume-select]');
    const frame = panel.querySelector('[data-resume-frame]');
    const download = panel.querySelector('[data-resume-download]');
    if (!select || !frame) return;
    const sync = () => {
      const src = select.value;
      frame.src = src;
      if (download) {
        download.href = src;
        download.setAttribute('download', src.split('/').pop() || 'resume.pdf');
      }
    };
    select.addEventListener('change', sync);
    sync();
  }

  function bindDiagramControls() {
    panel.querySelectorAll('[data-diagram-source-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const block = btn.closest('[data-diagram-block]');
        const src = block?.querySelector('.diagram-source');
        const view = block?.querySelector('.diagram-view');
        if (!src || !view) return;
        const show = src.hasAttribute('hidden');
        src.toggleAttribute('hidden', !show);
        view.toggleAttribute('hidden', show);
      });
    });
    const expandDlg = document.querySelector('[data-diagram-expand]');
    const expandBody = document.querySelector('[data-diagram-expand-body]');
    panel.querySelectorAll('[data-diagram-expand-trigger]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const block = btn.closest('[data-diagram-block]');
        const svg = block?.querySelector('.diagram-view svg');
        if (!expandDlg || !expandBody || !svg) return;
        expandBody.innerHTML = '';
        expandBody.appendChild(svg.cloneNode(true));
        expandDlg.showModal();
      });
    });
    document.querySelector('[data-diagram-expand-close]')?.addEventListener('click', () => {
      expandDlg?.close();
    });
  }

  function frameScrollContainer() {
    return panel.querySelector('.panel-scroll--frames');
  }

  function loadResumeFramePreview(active) {
    if (active !== 'resume') return;
    const root = frameScrollContainer();
    if (!root) return;
    const iframe = root.querySelector('[data-frame="resume"] [data-resume-frame][data-src]');
    if (!iframe || iframe.dataset.resumePreviewLoaded) return;
    const dataSrc = iframe.getAttribute('data-src');
    if (!dataSrc) return;
    iframe.src = dataSrc;
    iframe.dataset.resumePreviewLoaded = '1';
  }

  function pulsePanelPeek() {
    if (reducedMotion || !panel) return;
    clearTimeout(panelPeekTimer);
    panel.classList.add('panel-peek');
    panelPeekTimer = setTimeout(() => {
      panel.classList.remove('panel-peek');
      panelPeekTimer = null;
    }, PANEL_PEEK_MS);
  }

  function syncScrollSpy() {
    const root = frameScrollContainer();
    if (!root) return;
    const frames = [...root.querySelectorAll('[data-frame]')];
    if (!frames.length) return;
    const mid = root.scrollTop + root.clientHeight / 2;
    let active = frames[0].dataset.frame;
    for (const frame of frames) {
      const top = frame.offsetTop;
      if (top <= mid) active = frame.dataset.frame;
    }
    if (lastScrollSection !== null && active !== lastScrollSection) {
      pulsePanelPeek();
    }
    lastScrollSection = active;
    updateRail(active);
    loadResumeFramePreview(active);
  }

  function bindFrameScroll() {
    const prev = scrollSpyRoot;
    if (prev) prev.removeEventListener('scroll', syncScrollSpy);

    const root = frameScrollContainer();
    scrollSpyRoot = root;
    if (!root) return;

    root.addEventListener('scroll', syncScrollSpy, { passive: true });
    lastScrollSection = null;
    syncScrollSpy();
  }

  function scrollToFrame(sectionId) {
    const root = frameScrollContainer();
    const frame = root?.querySelector(`[data-frame="${sectionId}"]`);
    if (!root || !frame) return false;
    pulsePanelPeek();
    root.scrollTo({ top: frame.offsetTop, behavior: reducedMotion ? 'auto' : 'smooth' });
    updateRail(sectionId);
    lastScrollSection = sectionId;
    loadResumeFramePreview(sectionId);
    return true;
  }

  document.addEventListener('click', async (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    if (a.hasAttribute('data-leave-link')) return;
    if (!isSameOriginNavLink(a)) return;

    if (a.hasAttribute('data-section-link') && frameScrollContainer()) {
      const id = a.dataset.sectionId;
      if (id && scrollToFrame(id)) {
        e.preventDefault();
        return;
      }
    }

    if (a.href === location.href) {
      e.preventDefault();
      return;
    }
    e.preventDefault();
    try {
      await navigate(a.href, { push: true });
    } catch {
      location.href = a.href;
    }
  });

  leaveDialog?.querySelector('[data-leave-stay]')?.addEventListener('click', () => {
    pendingLeaveUrl = null;
    leaveDialog.close();
  });

  leaveDialog?.querySelector('[data-leave-continue]')?.addEventListener('click', () => {
    const url = pendingLeaveUrl;
    leaveDialog.close();
    if (url && allowedLeave.has(url)) location.href = url;
    pendingLeaveUrl = null;
  });

  leaveDialog?.addEventListener('cancel', (e) => {
    e.preventDefault();
    pendingLeaveUrl = null;
    leaveDialog.close();
  });

  window.addEventListener('popstate', (e) => {
    const url = e.state?.url || location.href;
    navigate(url, { push: false }).catch(() => location.reload());
  });

  history.replaceState({ url: location.href }, '', location.href);

  bindLeaveLinks(document);
  bindPanelWidgets();
  bindFrameScroll();
  if (panelHasMermaid(panel)) {
    ensureMermaid().catch(() => {});
  }
})();