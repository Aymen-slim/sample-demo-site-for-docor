(() => {
  'use strict';

  const yearEl = document.querySelector('#year');
  if (yearEl) yearEl.textContent = new Date().getFullYear();

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const menuTrigger = document.querySelector('.nav__toggle');
  const menu = document.getElementById('mobile-menu');

  // Native dialogs
  for (const trigger of document.querySelectorAll('[data-dialog]')) {
    trigger.addEventListener('click', () => {
      const dialog = document.getElementById(trigger.dataset.dialog);
      if (!dialog) return;
      if (dialog === menu && menuTrigger) menuTrigger.setAttribute('aria-expanded', 'true');
      dialog.showModal();
    });
  }
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', e => {
      if (e.target.closest('[data-close], a[href]')) { dialog.close(); return; }
      if (e.target !== dialog) return;
      const b = dialog.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dialog.close();
    });
  }
  menu?.addEventListener('close', () => menuTrigger?.setAttribute('aria-expanded', 'false'));
  matchMedia('(min-width:1000px)').addEventListener('change', e => {
    if (e.matches && menu?.open) menu.close();
  });

  // Interactive Care Explorer Tabs on Homepage
  const careTabs = [...document.querySelectorAll('.care-tab')];
  if (careTabs.length) {
    const careData = {
      general: { img: 'web/03-consultation.webp', durKey: 'c1Dur', fee: '60 DT', titleKey: 'c1Title', descKey: 'c1Detail', b: ['care_g1', 'care_g2', 'care_g3'] },
      bilan: { img: 'web/04-checkup-wide.webp', durKey: 'c2Dur', fee: '80 DT', titleKey: 'c2Title', descKey: 'c2Detail', b: ['care_b1', 'care_b2', 'care_b3'] },
      prevention: { img: 'web/02-portrait.webp', durKey: 'c3Dur', fee: '80 DT', titleKey: 'c3Title', descKey: 'c3Detail', b: ['care_p1', 'care_p2', 'care_p3'] },
      certificat: { img: 'web/05-clinic.webp', durKey: 'c4Dur', fee: '50 DT', titleKey: 'c4Title', descKey: 'c4Detail', b: ['care_c1', 'care_c2', 'care_c3'] },
    };
    let activeCare = 'general';
    const renderCare = key => {
      activeCare = key;
      const item = careData[key] || careData.general;
      const t = window.locale?.t ? locale.t : k => k;
      for (const tab of careTabs) tab.setAttribute('aria-selected', String(tab.dataset.care === key));
      const img = document.getElementById('care-img');
      if (img && !img.src.endsWith(item.img)) img.src = item.img;
      document.getElementById('care-dur').textContent = t(item.durKey);
      document.getElementById('care-fee').textContent = item.fee;
      document.getElementById('care-heading').textContent = t(item.titleKey);
      document.getElementById('care-desc').textContent = t(item.descKey);
      const list = document.getElementById('care-bullets');
      list.replaceChildren();
      for (const bk of item.b) {
        const li = document.createElement('li');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'icon');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('viewBox', '0 0 24 24');
        const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
        use.setAttribute('href', '#i-check');
        svg.append(use);
        const span = document.createElement('span');
        span.textContent = t(bk);
        li.append(svg, span);
        list.append(li);
      }
    };
    for (const tab of careTabs) tab.addEventListener('click', () => renderCare(tab.dataset.care));
    document.addEventListener('languagechanged', () => renderCare(activeCare));
    renderCare(activeCare);
  }

  // Reviews Marquee Play/Pause toggle
  const marquee = document.getElementById('reviews-marquee');
  const marqueeBtn = document.getElementById('marquee-toggle');
  if (marquee && marqueeBtn) {
    marqueeBtn.addEventListener('click', () => {
      const paused = marquee.classList.toggle('is-paused');
      marqueeBtn.setAttribute('aria-pressed', String(paused));
    });
  }

  // Smooth native <details> accordion animation
  for (const details of document.querySelectorAll('.accordion details')) {
    const summary = details.querySelector('summary');
    if (!summary) continue;
    let transition;
    let wantOpen = details.open;
    summary.addEventListener('click', e => {
      if (reduced.matches || !details.animate || e.detail === 0) {
        transition?.cancel(); transition = null; details.style.overflow = ''; return;
      }
      e.preventDefault();
      const h = details.getBoundingClientRect().height;
      wantOpen = transition ? !wantOpen : !details.open;
      transition?.cancel();
      details.open = true;
      details.style.overflow = 'hidden';
      const next = wantOpen ? details.offsetHeight : summary.offsetHeight;
      transition = details.animate([{ height: h + 'px' }, { height: next + 'px' }], {
        duration: 240,
        easing: getComputedStyle(document.documentElement).getPropertyValue('--ease-out').trim() || 'ease-out',
      });
      transition.onfinish = () => { details.open = wantOpen; transition = null; details.style.overflow = ''; };
    });
  }

  // Load booking module only on rendez-vous.html
  if (document.getElementById('booking-form')) {
    const fileMode = location.protocol === 'file:';
    function bookingFallback() {
      const alert = document.querySelector('#booking-error');
      const retry = document.querySelector('#retry');
      if (!alert || !retry) return;
      function translateAlert() {
        alert.querySelector('span').textContent = locale.t(fileMode ? 'offline' : 'loadError');
        retry.textContent = locale.t(fileMode ? 'open' : 'retry');
      }
      const first = document.querySelector('#first-slot');
      if (first) first.hidden = true;
      translateAlert();
      document.addEventListener('languagechanged', translateAlert);
      alert.hidden = false;
      retry.addEventListener('click', () => {
        if (fileMode) location.href = 'http://127.0.0.1:4173/rendez-vous.html';
        else location.reload();
      });
    }
    if (fileMode) bookingFallback();
    else import('./booking.js').catch(bookingFallback);
  }

  // Scroll moments (word-highlight & pinned-chapters)
  const whHost = document.querySelector('[data-moment="word-highlight"]');
  const whStatement = whHost?.querySelector('.mo-wh__text');
  function resetWords() {
    if (!whHost || !whStatement) return;
    whHost.classList.remove('mo-wh', 'is-done');
    whStatement.removeAttribute('aria-label');
    for (const node of whStatement.querySelectorAll('[data-t]')) node.textContent = locale.t(node.dataset.t);
  }

  async function loadMoments() {
    if (!document.querySelector('[data-moment]') || location.protocol === 'file:' || !('IntersectionObserver' in window)) return;
    window.__momentsManual = true;
    const { mountAll, unmountAll } = await import('./assets/moments/moments.js');
    const refresh = async () => {
      unmountAll();
      resetWords();
      if (!reduced.matches) await mountAll();
    };
    await refresh();
    document.addEventListener('languagechanged', refresh);
    reduced.addEventListener('change', refresh);
  }

  loadMoments().catch(resetWords).finally(() => { document.documentElement.dataset.ready = '1'; });
})();
