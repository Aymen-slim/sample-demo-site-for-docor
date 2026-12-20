// Inline calendar + 7-day quick availability strip + morning/afternoon filter.
export function createCalendar(onSelect) {
  const $ = selector => document.querySelector(selector);
  const dateGrid = $('.slot-dates');
  const hours = $('.hours-list');
  const dayStrip = $('#day-strip');
  const periodBtns = [...document.querySelectorAll('[data-period]')];
  const formDay = $('#date');
  const formTime = $('#time');
  const earlier = $('#earlier');
  const later = $('#later');
  const dateOf = iso => new Date(iso + 'T12:00:00Z');
  const isoOf = date => date.toISOString().slice(0, 10);

  let calendar;
  let dates = [], months = [];
  let selected;
  let periodFilter = 'all';
  const formats = new Map();

  function format(value, options) {
    const language = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-TN' }[locale.code] || 'fr-FR';
    const key = language + JSON.stringify(options);
    if (!formats.has(key)) {
      formats.set(key, new Intl.DateTimeFormat(language, {
        timeZone: 'Africa/Tunis', calendar: 'gregory', ...options
      }));
    }
    return formats.get(key).format(dateOf(value));
  }

  function dayLabel(value, short = false) {
    const size = short ? 'short' : 'long';
    return format(value, { weekday: size, day: 'numeric', month: size });
  }

  function drawDayStrip() {
    if (!dayStrip || !calendar) return;
    dayStrip.replaceChildren();
    const slice = dates.slice(0, 7);
    for (const iso of slice) {
      const count = calendar.slots[iso]?.length || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-pill';
      btn.setAttribute('aria-pressed', String(iso === selected));
      const strong = document.createElement('strong');
      strong.textContent = format(iso, { weekday: 'short', day: 'numeric' }).replace('.', '');
      const small = document.createElement('small');
      small.textContent = `${count} ${locale.t('slotsFree')}`;
      btn.append(strong, small);
      btn.addEventListener('click', () => chooseDay(iso, false));
      dayStrip.append(btn);
    }
  }

  function drawHours() {
    if (!hours) return;
    if (!selected || !calendar?.slots[selected]?.length) {
      $('#selected-date').textContent = '';
      hours.replaceChildren();
      const empty = document.createElement('p');
      empty.className = 'cal-empty';
      empty.textContent = locale.t('empty');
      hours.append(empty);
      return;
    }
    $('#selected-date').textContent = dayLabel(selected);
    hours.replaceChildren();
    const parts = periodFilter === 'all' ? ['am', 'pm'] : [periodFilter];
    let rendered = 0;
    for (const part of parts) {
      const values = calendar.slots[selected].filter(value => (value < '12:30' ? 'am' : 'pm') === part);
      if (!values.length) continue;
      rendered += values.length;
      const group = document.createElement('div');
      group.className = 'time-group';
      const label = document.createElement('p');
      label.textContent = locale.t(part);
      group.append(label);
      for (const value of values) {
        const choice = document.createElement('button');
        choice.textContent = value;
        choice.dir = 'ltr';
        choice.type = 'button';
        choice.setAttribute('aria-pressed', String(selected === formDay.value && value === formTime.value));
        choice.addEventListener('click', () => {
          onSelect(selected, value);
          drawHours();
        });
        group.append(choice);
      }
      hours.append(group);
    }
    if (!rendered) {
      const empty = document.createElement('p');
      empty.className = 'cal-empty';
      empty.textContent = locale.t('noPeriodSlots');
      hours.append(empty);
    }
  }

  for (const btn of periodBtns) {
    btn.addEventListener('click', () => {
      periodFilter = btn.dataset.period;
      for (const b of periodBtns) b.setAttribute('aria-pressed', String(b === btn));
      drawHours();
    });
  }

  function dayFocus() {
    dateGrid?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  function chooseDay(iso, shouldFocus = false) {
    if (!calendar?.slots[iso]?.length) return;
    selected = iso;
    draw();
    if (shouldFocus) dayFocus();
  }

  function draw() {
    if (!dateGrid || !calendar) return;
    if (!dates.length) {
      $('#month').textContent = '';
      earlier.disabled = true;
      later.disabled = true;
      $('.slot-week').replaceChildren();
      dateGrid.replaceChildren();
      dayStrip?.replaceChildren();
      drawHours();
      return;
    }
    const month = selected.slice(0, 7);
    $('#month').textContent = format(selected, { month: 'long', year: 'numeric' });
    earlier.disabled = month === months[0];
    later.disabled = month === months.at(-1);

    const week = $('.slot-week');
    week.replaceChildren();
    for (let i = 1; i <= 7; i++) {
      const label = document.createElement('span');
      label.textContent = format('2024-01-0' + i, { weekday: locale.code === 'ar' ? 'narrow' : 'short' }).replace('.', '');
      week.append(label);
    }

    const cursor = dateOf(month + '-01');
    const pad = (cursor.getUTCDay() + 6) % 7;
    dateGrid.replaceChildren();
    while (isoOf(cursor).startsWith(month)) {
      const iso = isoOf(cursor);
      const day = document.createElement('button');
      const active = iso === selected;
      day.type = 'button';
      day.textContent = cursor.getUTCDate();
      day.setAttribute('aria-label', dayLabel(iso));
      day.setAttribute('aria-pressed', String(active));
      if (iso === calendar.today) day.setAttribute('aria-current', 'date');
      day.disabled = !calendar.slots[iso]?.length;
      day.tabIndex = active ? 0 : -1;
      if (cursor.getUTCDate() === 1) day.style.gridColumnStart = pad + 1;
      day.addEventListener('click', () => chooseDay(iso, false));
      dateGrid.append(day);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    drawDayStrip();
    drawHours();
  }

  function changeMonth(step, fromKeyboard = false) {
    const month = months[months.indexOf(selected.slice(0, 7)) + step];
    if (!month) return;
    selected = dates.find(date => date.startsWith(month));
    draw();
    if (fromKeyboard || document.activeElement?.disabled) dayFocus();
  }

  earlier?.addEventListener('click', () => changeMonth(-1));
  later?.addEventListener('click', () => changeMonth(1));

  dateGrid?.addEventListener('keydown', e => {
    const next = locale.code === 'ar' ? -1 : 1;
    const offset = { ArrowLeft: -next, ArrowRight: next, ArrowUp: -7, ArrowDown: 7 };
    if (Object.hasOwn(offset, e.key)) {
      e.preventDefault();
      const delta = offset[e.key];
      const target = dateOf(selected);
      target.setUTCDate(target.getUTCDate() + delta);
      const iso = isoOf(target);
      const hit = delta < 0 ? dates.findLast(d => d <= iso) : dates.find(d => d >= iso);
      if (hit) chooseDay(hit, true);
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const month = dates.filter(d => d.startsWith(selected.slice(0, 7)));
      chooseDay(e.key === 'Home' ? month[0] : month.at(-1), true);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      changeMonth(e.key === 'PageDown' ? 1 : -1, true);
    }
  });

  function setCalendar(value) {
    calendar = value;
    dates = Object.keys(value.slots);
    months = [...new Set(dates.map(day => day.slice(0, 7)))];
    if (!dates.length) { selected = null; draw(); return; }
    if (formDay.value && value.slots[formDay.value]?.length) selected = formDay.value;
    else if (!selected || !value.slots[selected]?.length) selected = dates[0];
    draw();
  }

  function highlight(dateValue) {
    if (!calendar?.slots[dateValue]?.length) return;
    selected = dateValue;
    draw();
  }

  return { setCalendar, highlight, dayLabel };
}
