(() => {
  'use strict';

  const viewport = document.getElementById('map-viewport');
  const svg = document.getElementById('clinic-map-svg');
  if (!viewport || !svg) return;

  const zoomInBtn = document.getElementById('map-zoom-in');
  const zoomOutBtn = document.getElementById('map-zoom-out');
  const resetBtn = document.getElementById('map-reset');
  const tooltip = document.getElementById('map-tooltip');
  const tipTitle = document.getElementById('map-tip-title');
  const tipText = document.getElementById('map-tip-text');
  const tipClose = document.getElementById('map-tip-close');

  const MIN = 1;
  const MAX = 2.2;
  const STEP = 0.35;
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let activeKey = '';

  function clampPan() {
    const r = viewport.getBoundingClientRect();
    const maxX = Math.max(0, (r.width * (scale - 1)) / 2);
    const maxY = Math.max(0, (r.height * (scale - 1)) / 2);
    tx = Math.min(maxX, Math.max(-maxX, tx));
    ty = Math.min(maxY, Math.max(-maxY, ty));
  }

  function applyTransform() {
    clampPan();
    svg.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${scale.toFixed(2)})`;
    viewport.classList.toggle('is-zoomed', scale > 1.01);
    zoomInBtn.disabled = scale >= MAX - 0.01;
    zoomOutBtn.disabled = scale <= MIN + 0.01;
    resetBtn.disabled = scale <= MIN + 0.01 && Math.abs(tx) < 1 && Math.abs(ty) < 1;
  }

  function setScale(next) {
    scale = Math.min(MAX, Math.max(MIN, next));
    if (scale === MIN) { tx = 0; ty = 0; }
    applyTransform();
  }

  zoomInBtn?.addEventListener('click', () => setScale(scale + STEP));
  zoomOutBtn?.addEventListener('click', () => setScale(scale - STEP));
  resetBtn?.addEventListener('click', () => {
    scale = 1; tx = 0; ty = 0;
    applyTransform();
  });

  // Pointer drag panning only when zoomed in so vertical page scrolling stays effortless.
  let dragging = false;
  let startX = 0, startY = 0, baseX = 0, baseY = 0;
  viewport.addEventListener('pointerdown', e => {
    if (scale <= 1.01 || e.target.closest('button, .map-tooltip')) return;
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    baseX = tx;
    baseY = ty;
    viewport.classList.add('is-dragging');
    viewport.setPointerCapture?.(e.pointerId);
  });
  viewport.addEventListener('pointermove', e => {
    if (!dragging) return;
    tx = baseX + (e.clientX - startX);
    ty = baseY + (e.clientY - startY);
    applyTransform();
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    viewport.classList.remove('is-dragging');
  };
  viewport.addEventListener('pointerup', endDrag);
  viewport.addEventListener('pointercancel', endDrag);

  // Ctrl/Cmd + wheel zoom without hijacking normal scroll.
  viewport.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setScale(scale + (e.deltaY < 0 ? 0.2 : -0.2));
  }, { passive: false });

  function renderTip() {
    if (!activeKey || !tooltip) return;
    const t = window.locale?.t ? locale.t : k => k;
    tipTitle.textContent = t(activeKey + 'Title');
    tipText.textContent = t(activeKey + 'Desc');
    tooltip.hidden = false;
  }

  for (const marker of svg.querySelectorAll('[data-landmark]')) {
    const open = () => {
      activeKey = marker.dataset.landmark;
      renderTip();
    };
    marker.addEventListener('click', open);
    marker.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
  }

  tipClose?.addEventListener('click', () => {
    activeKey = '';
    tooltip.hidden = true;
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && tooltip && !tooltip.hidden) {
      activeKey = '';
      tooltip.hidden = true;
    }
  });
  document.addEventListener('languagechanged', renderTip);
  window.addEventListener('resize', applyTransform, { passive: true });
  applyTransform();
})();
