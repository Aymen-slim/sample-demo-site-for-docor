(() => {
  'use strict';

  const statusEl = document.getElementById('clinic-status');
  const statusTextEl = document.getElementById('clinic-status-text');
  const hoursEl = document.getElementById('hours');
  const clockEl = document.getElementById('tunis-clock');
  const liveSlotsEl = document.getElementById('home-live-slots');
  const heroNextText = document.getElementById('hero-next-text');
  const heroNextCard = document.getElementById('hero-next-card');
  if (!statusEl && !hoursEl && !clockEl && !liveSlotsEl) return;

  const fallbackHours = {
    weekdays: [['09:00', '12:30'], ['14:00', '17:30']],
    saturday: [['09:00', '12:30']],
    sunday: [],
  };
  let hours = fallbackHours;
  let lastSlots = null;

  const partsFmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Tunis', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const toMin = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

  function getTunisNow() {
    const parts = Object.fromEntries(partsFmt.formatToParts(new Date()).map(p => [p.type, p.value]));
    const timeStr = `${parts.hour}:${parts.minute}`;
    const day = parts.weekday === 'Sun' ? 'sunday' : parts.weekday === 'Sat' ? 'saturday' : 'weekdays';
    return { day, timeStr, minutes: toMin(timeStr) };
  }

  function shortDay(iso) {
    const lang = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-TN' }[window.locale?.code || 'fr'] || 'fr-FR';
    return new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
      .format(new Date(iso + 'T12:00:00Z'));
  }

  function renderHours() {
    if (!hoursEl) return;
    const t = window.locale?.t ? locale.t : k => k;
    hoursEl.replaceChildren();
    for (const group of ['weekdays', 'saturday', 'sunday']) {
      const ranges = hours[group] || [];
      if (group === 'sunday' && !hoursEl.hasAttribute('data-show-sunday')) continue;
      const row = document.createElement('div');
      const label = document.createElement('span');
      const val = document.createElement('bdi');
      label.textContent = t(group);
      val.textContent = ranges.length ? ranges.map(pair => pair.join(' – ')).join(' · ') : t('closed');
      row.append(label, val);
      hoursEl.append(row);
    }
  }

  function renderLiveSlots() {
    if (!liveSlotsEl && !heroNextText) return;
    const t = window.locale?.t ? locale.t : k => k;
    const picked = [];
    if (lastSlots) {
      for (const [date, times] of Object.entries(lastSlots)) {
        for (const time of times) {
          picked.push({ date, time });
          if (picked.length >= 4) break;
        }
        if (picked.length >= 4) break;
      }
    }
    if (liveSlotsEl) {
      liveSlotsEl.replaceChildren();
      if (!picked.length) {
        const a = document.createElement('a');
        a.className = 'slot-chip';
        a.href = 'rendez-vous.html';
        a.textContent = t('seeTimes');
        liveSlotsEl.append(a);
      } else {
        for (const s of picked) {
          const a = document.createElement('a');
          a.className = 'slot-chip';
          a.href = `rendez-vous.html?date=${encodeURIComponent(s.date)}&time=${encodeURIComponent(s.time)}`;
          const small = document.createElement('small');
          small.textContent = shortDay(s.date);
          const strong = document.createElement('span');
          strong.textContent = s.time;
          a.append(small, strong);
          liveSlotsEl.append(a);
        }
      }
    }
    if (heroNextText && picked[0]) {
      heroNextText.textContent = `${t('nextShort')} : ${shortDay(picked[0].date)} · ${picked[0].time}`;
      if (heroNextCard) heroNextCard.href = `rendez-vous.html?date=${encodeURIComponent(picked[0].date)}&time=${encodeURIComponent(picked[0].time)}`;
    }
  }

  function renderStatus() {
    const { day, timeStr, minutes } = getTunisNow();
    const t = window.locale?.t ? locale.t : k => k;

    if (clockEl) clockEl.textContent = `${t('localTimeLabel')} · ${timeStr}`;
    if (!statusEl || !statusTextEl) return;

    const ranges = hours[day] || [];
    statusEl.classList.remove('is-open', 'is-break');
    const active = ranges.find(([from, to]) => minutes >= toMin(from) && minutes < toMin(to));
    if (active) {
      statusEl.classList.add('is-open');
      statusTextEl.textContent = `${t('statusOpen')} · ${ranges[0][0]} – ${ranges.at(-1)[1]}`;
      return;
    }
    const later = ranges.find(([from]) => minutes < toMin(from));
    if (later && ranges.some(([, to]) => minutes >= toMin(to))) {
      statusEl.classList.add('is-break');
      statusTextEl.textContent = `${t('statusBreak')} · ${t('reopensAt')} ${later[0]}`;
      return;
    }
    if (later) {
      statusTextEl.textContent = `${t('statusClosed')} · ${t('opensTodayAt')} ${later[0]}`;
      return;
    }
    statusTextEl.textContent = t('statusClosed');
  }

  async function syncFromServer() {
    if (location.protocol === 'file:') {
      renderLiveSlots();
      return;
    }
    try {
      const res = await fetch('/api/availability', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.hours) hours = data.hours;
      if (data?.slots) lastSlots = data.slots;
      renderHours();
      renderStatus();
      renderLiveSlots();
    } catch { renderLiveSlots(); }
  }

  renderHours();
  renderStatus();
  syncFromServer();
  setInterval(renderStatus, 60000);
  document.addEventListener('languagechanged', () => {
    renderHours();
    renderStatus();
    renderLiveSlots();
  });
})();
