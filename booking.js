import { createCalendar } from './calendar.js';

(() => {
  'use strict';
  const { t } = locale;
  const $ = selector => document.querySelector(selector);
  const form = $('#booking-form');
  if (!form) return;

  const day = $('#date');
  const time = $('#time');
  const problemInput = $('#problem');
  const firstVisitInput = $('#first-visit');
  const preferEarlierInput = $('#prefer-earlier');
  const submit = $('#submit');
  const firstSlot = $('#first-slot');
  const receipt = $('#receipt');
  const status = $('#form-status');
  const errorBox = $('#booking-error');
  const retry = $('#retry');
  const downloadIcs = $('#download-ics');
  const lookupForm = $('#lookup-form');
  const lookupBox = $('#lookup-box');

  const fieldFor = id => (id === 'date' || id === 'time') ? $('#first-slot') : form.elements[id];
  const picker = createCalendar(selectSlot);
  const keyName = 'nesrya.request';
  const errors = new Map();

  const urlParams = new URLSearchParams(location.search);
  let pendingPrefill = { date: urlParams.get('date'), time: urlParams.get('time') };

  let key;
  try { key = sessionStorage.getItem(keyName); } catch { /* In-memory only. */ }
  let available, current, submitted;
  let editing = false;
  let saving = false;
  let loadId = 0;
  let alertKey = '';
  let receiptKey = 'pending';

  function rememberKey(value) {
    key = value;
    try {
      if (key) sessionStorage.setItem(keyName, key);
      else sessionStorage.removeItem(keyName);
    } catch { /* In-memory only. */ }
  }

  function newKey() {
    return Array.from(crypto.getRandomValues(new Uint8Array(32)),
      n => n.toString(16).padStart(2, '0')).join('');
  }

  async function api(method, payload, endpoint) {
    const headers = { Accept: 'application/json', 'X-Client-Format': 'v2' };
    if (key && !endpoint) headers['X-Request-Key'] = key;
    if (payload) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    const target = endpoint || (method === 'GET' ? '/api/availability' : '/api/appointments');
    try {
      const response = await fetch(target, {
        method, headers, signal: controller.signal, credentials: 'same-origin',
        body: payload ? JSON.stringify(payload) : undefined, cache: 'no-store'
      });
      if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('unavailable');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'unavailable');
      return result;
    } finally { clearTimeout(timeout); }
  }

  const atTime = (date, hour) => picker.dayLabel(date) + ' · ' + hour;

  function renderSummaryDate() {
    const shownDate = (!editing && current) ? current.date : day.value;
    const shownTime = (!editing && current) ? current.time : time.value;
    $('#summary-date').textContent = shownDate && available ? picker.dayLabel(shownDate, true) : t('summaryDash');
    $('#summary-time').textContent = shownTime ? `${shownTime} (${t('timezone')})` : t('summaryDash');
  }

  function countdownLabel(dateIso) {
    if (!available?.today || !dateIso) return '';
    const diff = Math.round((Date.parse(dateIso + 'T00:00:00Z') - Date.parse(available.today + 'T00:00:00Z')) / 86400000);
    if (diff <= 0) return t('today');
    if (diff === 1) return t('tomorrow');
    return `${t('inDaysPrefix')} ${diff} ${t('inDaysSuffix')}`;
  }

  function drawReceiptCalendar(dateIso) {
    const grid = $('#receipt-grid');
    const week = $('.mini-cal-week');
    const head = $('#receipt-month');
    if (!grid || !week || !head || !dateIso) return;
    const lang = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-TN' }[locale.code] || 'fr-FR';
    const dateOf = iso => new Date(iso + 'T12:00:00Z');
    const monthStr = dateIso.slice(0, 7);
    head.textContent = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(dateOf(dateIso));
    week.replaceChildren();
    for (let i = 1; i <= 7; i++) {
      const s = document.createElement('span');
      s.textContent = new Intl.DateTimeFormat(lang, { weekday: 'narrow', timeZone: 'UTC' }).format(dateOf('2024-01-0' + i));
      week.append(s);
    }
    const cursor = dateOf(monthStr + '-01');
    const pad = (cursor.getUTCDay() + 6) % 7;
    grid.replaceChildren();
    while (cursor.toISOString().slice(0, 7) === monthStr) {
      const iso = cursor.toISOString().slice(0, 10);
      const cell = document.createElement('span');
      cell.textContent = cursor.getUTCDate();
      if (cursor.getUTCDate() === 1) cell.style.gridColumnStart = pad + 1;
      if (iso === dateIso) cell.className = 'is-booked';
      else if (available?.today === iso) cell.className = 'is-today';
      grid.append(cell);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  }

  function buildUtcPair(dateIso, timeStr) {
    const pad = n => String(n).padStart(2, '0');
    const toUtc = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00Z`;
    const [y, m, d] = dateIso.split('-').map(Number);
    const [hh, mm] = timeStr.split(':').map(Number);
    const startUtc = new Date(Date.UTC(y, m - 1, d, hh - 1, mm));
    const endUtc = new Date(startUtc.getTime() + 30 * 60000);
    return { start: toUtc(startUtc), end: toUtc(endUtc), stamp: toUtc(new Date()) };
  }

  function alertUser(message = '', showRetry = false) {
    alertKey = message;
    if (!available) firstSlot.hidden = Boolean(message);
    errorBox.hidden = !message;
    retry.hidden = !showRetry;
    retry.textContent = t('retry');
    errorBox.querySelector('span').textContent = message ? t(message) : '';
  }

  function fieldError(id, message = '') {
    const field = fieldFor(id);
    const error = $('#' + id + '-error');
    if (error) { error.textContent = message ? t(message) : ''; error.hidden = !message; }
    if (message) { field?.setAttribute('aria-invalid', 'true'); errors.set(id, message); }
    else { field?.removeAttribute('aria-invalid'); errors.delete(id); }
  }

  function clearErrors() {
    for (const id of errors.keys()) fieldError(id);
    alertUser();
    status.classList.add('sr-only');
    status.textContent = '';
  }

  function renderTimes() {
    if (day.value && time.value && !available?.slots[day.value]?.includes(time.value)) {
      time.value = '';
      if (!available?.slots[day.value]) { day.value = ''; fieldError('date', 'noSlots'); }
      else fieldError('time', 'occupied');
    }
    renderSummaryDate();
  }

  function renderFirst() {
    const firstDay = Object.keys(available?.slots || {})[0];
    firstSlot.hidden = !firstDay;
    if (!firstDay) return;
    const firstTime = available.slots[firstDay][0];
    firstSlot.querySelector('span').textContent =
      t('next') + ' · ' + picker.dayLabel(firstDay, true) + ' · ' + firstTime;
  }

  function renderReceipt() {
    if (!current) return;
    const confirmed = current.status === 'confirmed';
    const completed = current.status === 'completed';
    $('#receipt-badge').textContent = t(completed ? 'badgeCompleted' : confirmed ? 'badgeConfirmed' : 'badgePending');
    $('#receipt-ref').textContent = current.ref_code ? `#${current.ref_code}` : '';
    $('#receipt-ref').hidden = !current.ref_code;
    $('#receipt-title').textContent = t(confirmed || completed ? 'confirmed' : receiptKey);
    $('#receipt-date').textContent = atTime(current.date, current.time) + ' (' + t('timezone') + ')';
    $('#receipt-countdown').textContent = countdownLabel(current.date);
    $('#receipt-text').textContent = t(confirmed || completed ? 'confirmedText' : 'saved');
    const displayName = current.name || submitted?.name || t('summaryDash');
    const displayProblem = current.problem || submitted?.problem || t('problemNone');
    $('#receipt-patient').textContent = displayName;
    $('#receipt-problem').textContent = displayProblem;
    drawReceiptCalendar(current.date);

    const { start, end } = buildUtcPair(current.date, current.time);
    const gcal = $('#receipt-gcal');
    if (gcal) {
      gcal.href = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(t('icsSummary'))}&dates=${start}/${end}&location=${encodeURIComponent(t('icsLocation'))}&details=${encodeURIComponent(displayProblem)}`;
    }
    const waBtn = $('#receipt-wa');
    if (waBtn) {
      const refPart = current.ref_code ? ` (${current.ref_code})` : '';
      const msg = encodeURIComponent(`Bonjour Cabinet Nesrya, je confirme mon rendez-vous${refPart} : ${displayName}, le ${current.date} à ${current.time}.`);
      waBtn.href = `https://wa.me/21698000000?text=${msg}`;
    }
    $('#modify').hidden = confirmed || completed || !key;
    $('#cancel').hidden = confirmed || completed || !key;
  }

  function render() {
    const viewing = Boolean(current && !editing);
    form.hidden = viewing;
    receipt.hidden = !viewing;
    if (lookupBox) lookupBox.hidden = viewing;
    $('#stop-edit').hidden = !editing;
    const hasTimes = Boolean(available && Object.keys(available.slots).length);
    submit.disabled = saving || !hasTimes;
    submit.querySelector('span').textContent = t(saving ? 'sending' : editing ? 'update' : 'send');
    submit.setAttribute('aria-busy', String(saving));
    for (const el of [form.elements.name, form.elements.phone, problemInput, firstVisitInput, preferEarlierInput, firstSlot, $('#stop-edit'), $('#modify'), $('#cancel')]) {
      if (el) el.disabled = saving;
    }
    firstSlot.disabled = submit.disabled;
    if (available) {
      picker.setCalendar(available);
      renderFirst();
      if (!hasTimes && !viewing) alertUser('empty', true);
    }
    renderTimes();
    renderReceipt();
  }

  async function loadCalendar() {
    if (saving) return;
    const id = ++loadId;
    try {
      const next = await api('GET');
      if (id !== loadId) return;
      if (!next?.slots || !next.hours) throw new Error('unavailable');
      if (alertKey === 'unavailable' || alertKey === 'empty' || alertKey === 'failed') alertUser();
      if (current && !next.current && key) {
        editing = false; submitted = null; rememberKey(null); form.reset(); alertUser('missing');
      }
      if (next.current && next.current.status !== 'pending') editing = false;
      if (next.current) current = next.current;
      available = next;

      // Apply URL prefill (?date=...&time=...) from homepage live slot click
      if (pendingPrefill?.date && pendingPrefill?.time && !current) {
        if (available.slots[pendingPrefill.date]?.includes(pendingPrefill.time)) {
          day.value = pendingPrefill.date;
          time.value = pendingPrefill.time;
        }
        pendingPrefill = null;
      }
      render();
    } catch {
      if (id !== loadId) return;
      alertUser('unavailable', true);
    }
  }

  function selectSlot(dateValue, timeValue) {
    day.value = dateValue;
    time.value = timeValue;
    fieldError('date');
    fieldError('time');
    picker.highlight(dateValue);
    renderSummaryDate();
    status.classList.add('sr-only');
    status.textContent = atTime(day.value, time.value);
  }

  firstSlot.addEventListener('click', () => {
    const first = Object.keys(available?.slots || {})[0];
    if (first) selectSlot(first, available.slots[first][0]);
  });

  // Lookup existing booking by Reference Code + Phone
  lookupForm?.addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#lookup-error');
    err.hidden = true;
    try {
      const res = await api('POST', {
        ref_code: $('#lookup-code').value.trim(),
        phone: $('#lookup-phone').value.trim(),
      }, '/api/appointments/lookup');
      if (res.requestKey) rememberKey(res.requestKey);
      else rememberKey(null);
      current = res.appointment;
      editing = false;
      lookupBox.open = false;
      showReceipt();
      loadCalendar();
    } catch (error) {
      err.textContent = t(error.message === 'locked' ? 'lookupLocked' : 'lookupNotFound');
      err.hidden = false;
    }
  });

  for (const field of form.querySelectorAll('input[type=text],input[type=tel]')) {
    field.addEventListener('input', () => fieldError(field.name));
  }
  form.addEventListener('reset', () => { day.value = time.value = ''; });

  function validate(input) {
    clearErrors();
    if (!/^[\p{L}\p{M} .’'\-]+$/u.test(input.name) || (input.name.match(/\p{L}/gu) || []).length < 2) {
      fieldError('name', 'nameError');
    }
    const phone = input.phone.trim()
      .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632)
      .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 1776)
      .replace(/[ ()\-.]/g, '')
      .replace(/^00(?=[1-9]\d{7,14}$)/, '+');
    if (phone.startsWith('+216') ? !/^\+216\d{8}$/.test(phone) : !/^(?:(?:216)?\d{8}|\+[1-9]\d{7,14})$/.test(phone)) {
      fieldError('phone', 'phoneError');
    }
    if (!available.slots[input.date]?.length) fieldError('date', input.date ? 'noSlots' : 'dateError');
    else if (!available.slots[input.date].includes(input.time)) fieldError('time', 'timeError');
    if (errors.size) {
      const firstId = errors.keys().next().value;
      fieldFor(firstId)?.focus();
      status.textContent = t(errors.get(firstId));
    }
    return errors.size === 0;
  }

  function showReceipt() {
    render();
    $('#receipt-title').focus({ preventScroll: true });
    receipt.scrollIntoView({ block: 'nearest' });
  }

  function recover(error) {
    const code = error.message;
    if (['name', 'phone', 'date', 'time', 'occupied'].includes(code)) {
      const id = code === 'occupied' ? 'time' : code;
      if (id === 'time') time.value = '';
      const message = code === 'occupied' ? code : code + 'Error';
      fieldError(id, message);
      status.textContent = t(message);
      fieldFor(id)?.focus();
      if (id === 'date' || id === 'time') loadCalendar();
    } else if (['confirmed', 'missing', 'exists'].includes(code)) {
      loadCalendar().then(() => { if (current && !editing) showReceipt(); });
    } else {
      alertUser('failed', true);
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saving || !available) return;
    const raw = new FormData(form);
    const problemText = String(raw.get('problem') ?? '').trim();
    const data = {
      name: String(raw.get('name') ?? ''),
      phone: String(raw.get('phone') ?? ''),
      date: String(raw.get('date') ?? ''),
      time: String(raw.get('time') ?? ''),
    };
    if (problemText) data.problem = problemText;
    if (firstVisitInput?.checked) data.first_visit = true;
    if (preferEarlierInput?.checked) data.prefer_earlier = true;
    if (!validate(data)) return;
    if (!key) rememberKey(newKey());
    ++loadId;
    saving = true;
    render();
    try {
      current = await api(editing ? 'PUT' : 'POST', data);
      submitted = data;
      receiptKey = editing ? 'updated' : 'pending';
      editing = false;
    } catch (error) {
      saving = false; render(); recover(error); return;
    }
    saving = false;
    form.reset();
    showReceipt();
    loadCalendar();
  });

  $('#modify').addEventListener('click', () => {
    if (saving || !current) return;
    clearErrors();
    editing = true;
    form.elements.name.value = submitted?.name || current.name || '';
    form.elements.phone.value = submitted?.phone || '';
    if (problemInput) problemInput.value = submitted?.problem || current.problem || '';
    if (firstVisitInput) firstVisitInput.checked = Boolean(current.first_visit);
    if (preferEarlierInput) preferEarlierInput.checked = Boolean(current.prefer_earlier);
    if (available.slots[current.date]?.includes(current.time)) selectSlot(current.date, current.time);
    else fieldError('date', 'dateError');
    render();
    (submitted ? firstSlot : form.elements.name).focus();
  });

  $('#stop-edit').addEventListener('click', () => {
    if (saving) return;
    clearErrors(); editing = false; form.reset(); showReceipt();
  });

  $('#confirm-cancel').addEventListener('click', async () => {
    $('#cancel-dialog').close();
    if (saving || !current || !key) return;
    clearErrors(); ++loadId; saving = true; render();
    try { await api('DELETE'); }
    catch (error) { saving = false; render(); recover(error); return; }
    saving = false; current = submitted = null; editing = false; rememberKey(null);
    form.reset(); render();
    status.textContent = t('removed');
    status.classList.remove('sr-only');
    form.elements.name.focus();
    loadCalendar();
  });

  downloadIcs?.addEventListener('click', () => {
    if (!current) return;
    const { start, end, stamp } = buildUtcPair(current.date, current.time);
    const lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nesrya//Rendez-vous//FR',
      'BEGIN:VEVENT',
      `UID:nesrya-${current.ref_code || current.date}@nesrya-demo.tn`,
      `DTSTAMP:${stamp}`, `DTSTART:${start}`, `DTEND:${end}`,
      `SUMMARY:${t('icsSummary')}`,
      `LOCATION:${t('icsLocation')}`,
      `DESCRIPTION:${(current.problem || submitted?.problem || t('icsDesc')).replace(/\n/g, ' ')}`,
      'END:VEVENT', 'END:VCALENDAR',
    ];
    const blob = new Blob([lines.join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `rendez-vous-nesrya-${current.date}.ics`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  form.addEventListener('input', () => {
    if (!status.classList.contains('sr-only')) { status.textContent = ''; status.classList.add('sr-only'); }
  });

  retry.addEventListener('click', async () => {
    retry.disabled = true; await loadCalendar(); retry.disabled = false;
    if (current && !editing) showReceipt();
  });

  document.addEventListener('languagechanged', () => {
    for (const [field, message] of errors) fieldError(field, message);
    if (alertKey) alertUser(alertKey, !retry.hidden);
    if (!status.classList.contains('sr-only')) status.textContent = t('removed');
    render();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && current) loadCalendar(); });
  addEventListener('online', loadCalendar);

  loadCalendar();
})();
