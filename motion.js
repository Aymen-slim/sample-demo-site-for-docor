(() => {
  'use strict';

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  const header = document.getElementById('header');
  const progressBar = header?.querySelector('.nav__progress');

  // --- Copy-to-clipboard with crisp tactile feedback ---
  const copyLive = document.getElementById('copy-status');
  for (const btn of document.querySelectorAll('[data-copy]')) {
    const labelEl = btn.querySelector('[data-copy-label]');
    let resetTimer = 0;
    btn.addEventListener('click', async () => {
      const value = btn.dataset.copy;
      let ok = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(value);
          ok = true;
        }
      } catch { /* Fallback below for HTTP/file contexts. */ }
      if (!ok) {
        const helper = document.createElement('textarea');
        helper.value = value;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.append(helper);
        helper.select();
        try { ok = document.execCommand('copy'); } catch { ok = false; }
        helper.remove();
      }
      if (!ok) return;
      const doneText = window.locale?.t ? locale.t('copied') : 'Copié';
      btn.classList.add('is-copied');
      if (labelEl) {
        const originalKey = labelEl.dataset.t;
        labelEl.textContent = doneText;
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          btn.classList.remove('is-copied');
          labelEl.textContent = originalKey && window.locale?.t ? locale.t(originalKey) : labelEl.textContent;
        }, 1800);
      } else {
        const originalAria = btn.getAttribute('aria-label');
        btn.setAttribute('aria-label', doneText);
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          btn.classList.remove('is-copied');
          if (originalAria) btn.setAttribute('aria-label', originalAria);
        }, 1800);
      }
      if (copyLive) copyLive.textContent = doneText + ' : ' + value;
    });
  }

  let targets = [];
  let sweepVisible = () => {};

  // --- Reading progress & header border depth (always calm) ---
  let scrollQueued = false;
  function updateChrome() {
    scrollQueued = false;
    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
    header?.classList.toggle('is-scrolled', window.scrollY > 12);
    if (progressBar && !reduced.matches) {
      progressBar.style.transform = `scaleX(${ratio.toFixed(4)})`;
    } else if (progressBar) {
      progressBar.style.transform = 'scaleX(0)';
    }
    sweepVisible();
  }
  function scheduleChrome() {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(updateChrome);
  }
  window.addEventListener('scroll', scheduleChrome, { passive: true });
  window.addEventListener('resize', scheduleChrome, { passive: true });
  updateChrome();

  // --- Scroll-triggered reveals & subtle parallax ---
  if (reduced.matches || !('IntersectionObserver' in window)) return;
  root.classList.add('js-motion');

  targets = [...document.querySelectorAll('[data-reveal], [data-curtain], [data-rule]')];
  const show = el => {
    el.classList.add('is-visible');
    io.unobserve(el);
  };

  // Assign gentle sibling stagger inside [data-stagger] groups
  for (const group of document.querySelectorAll('[data-stagger]')) {
    const step = Number(group.dataset.stagger) || 65;
    group.querySelectorAll(':scope > [data-reveal], :scope > * > [data-reveal]').forEach((el, i) => {
      if (!el.style.getPropertyValue('--delay')) {
        el.style.setProperty('--delay', Math.min(i * step, 260) + 'ms');
      }
    });
  }

  const io = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) show(entry.target);
    }
  }, { threshold: 0.01, rootMargin: '0px 0px 60px 0px' });

  for (const el of targets) io.observe(el);

  // Immediately reveal elements above or entering the viewport so jump scrolls
  // and scrollIntoView() never leave sections blank.
  sweepVisible = () => {
    const vh = window.innerHeight || 800;
    for (const el of targets) {
      if (el.classList.contains('is-visible')) continue;
      const r = el.getBoundingClientRect();
      if (r.top < vh * 1.04) show(el);
    }
  };
  requestAnimationFrame(sweepVisible);
  window.addEventListener('load', sweepVisible, { once: true });
  window.addEventListener('hashchange', () => requestAnimationFrame(sweepVisible));
  setTimeout(sweepVisible, 900);

  // Gentle desktop-only vertical parallax inside clipped image frames
  const parallaxItems = [...document.querySelectorAll('[data-parallax]')];
  const desktop = window.matchMedia('(min-width: 900px)');
  let pQueued = false;
  function updateParallax() {
    pQueued = false;
    if (!desktop.matches || reduced.matches) {
      for (const img of parallaxItems) img.style.transform = '';
      return;
    }
    const vh = window.innerHeight || 800;
    for (const img of parallaxItems) {
      const host = img.parentElement;
      if (!host) continue;
      const r = host.getBoundingClientRect();
      if (r.bottom < -120 || r.top > vh + 120) continue;
      const amp = Number(img.dataset.parallax) || 18;
      const center = r.top + r.height * 0.5;
      const progress = Math.max(-1, Math.min(1, (center - vh * 0.5) / (vh * 0.65)));
      img.style.transform = `translate3d(0, ${(progress * amp).toFixed(2)}px, 0)`;
    }
  }
  function scheduleParallax() {
    if (pQueued) return;
    pQueued = true;
    requestAnimationFrame(updateParallax);
  }
  if (parallaxItems.length) {
    window.addEventListener('scroll', scheduleParallax, { passive: true });
    window.addEventListener('resize', scheduleParallax, { passive: true });
    updateParallax();
  }

  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      root.classList.remove('js-motion');
      for (const el of targets) el.classList.add('is-visible');
      for (const img of parallaxItems) img.style.transform = '';
    }
    updateChrome();
  });
})();
