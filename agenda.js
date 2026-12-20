(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const gate = $('#auth-gate');
  const dash = $('#dashboard');
  const workspace = $('#workspace');
  const emptyState = $('#empty-state');
  const drawer = $('#detail-drawer');
  const newModal = $('#new-modal');
  const blocksModal = $('#blocks-modal');

  let state = { today: '', appointments: [], patients: [], blocked: [], stats: {} };
  let view = 'week';
  let filter = 'all';
  let query = '';
  let anchorDate = '';
  let activeId = null;

  const STATUS_LABEL = { pending: 'En attente', confirmed: 'Confirmé', completed: 'Terminé' };
  const PAY_LABEL = { unpaid: 'Non payé', partial: 'Partiel', paid: 'Payé' };
  const METHOD_LABEL = { '': 'Non précisé', cash: 'Espèces', card: 'Carte', cheque: 'Chèque', cnam: 'CNAM / Assurance' };
  const PERIOD_LABEL = { all: 'Journée entière', am: 'Matin fermé', pm: 'Après-midi fermé' };

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const mondayOf = iso => addDays(iso, -((new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7));
  const fmtDate = (iso, opts) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', ...opts }).format(new Date(iso + 'T12:00:00Z'));

  async function api(path, method = 'GET', body) {
    const res = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'server');
    return data;
  }

  function showGate() {
    gate.hidden = false;
    dash.hidden = true;
    $('#staff-pin').value = '';
    $('#staff-pin').focus();
  }

  async function loadAll() {
    try {
      const data = await api('/api/staff/appointments');
      state = data;
      if (!anchorDate) {
        const d = new Date(data.today + 'T12:00:00Z');
        anchorDate = d.getUTCDay() === 0 ? addDays(data.today, 1) : data.today;
      }
      gate.hidden = true;
      dash.hidden = false;
      render();
      renderBlockedList();
    } catch (err) {
      if (err.message === 'unauthorized') showGate();
    }
  }

  function matches(a) {
    if (filter === 'unpaid' && a.payment_status === 'paid') return false;
    if (filter === 'waitlist' && !a.prefer_earlier) return false;
    if (['pending', 'confirmed', 'completed'].includes(filter) && a.status !== filter) return false;
    if (query) {
      const hay = `${a.ref_code} ${a.name} ${a.phone} ${a.problem} ${a.diagnosis} ${a.date}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  }

  function renderKPIs() {
    const s = state.stats || {};
    $('#kpi-today').textContent = s.todayTotal ?? 0;
    $('#kpi-waitlist').textContent = `${s.waitlistCount ?? 0} demande(s) créneau + tôt`;
    $('#kpi-pending').textContent = s.pendingCount ?? 0;
    $('#kpi-rev-month').textContent = `${s.revenueMonthDt ?? 0} DT`;
    $('#kpi-rev-total').textContent = `Jour : ${s.revenueTodayDt ?? 0} DT · Total : ${s.revenueTotalDt ?? 0} DT`;
    $('#kpi-unpaid').textContent = `${s.unpaidDt ?? 0} DT`;
    const m = s.byMethod || {};
    $('#method-breakdown').innerHTML = `
      <span>Espèces : <strong>${m.cash ?? 0} DT</strong></span>
      <span>Carte : <strong>${m.card ?? 0} DT</strong></span>
      <span>Chèque : <strong>${m.cheque ?? 0} DT</strong></span>
      <span>CNAM : <strong>${m.cnam ?? 0} DT</strong></span>
    `;
    $('#blocks-count').textContent = (state.blocked || []).length;
  }

  function cardHtml(a) {
    const payTxt = a.payment_status === 'paid'
      ? `Payé · ${a.paid_dt} DT`
      : a.payment_status === 'partial'
        ? `Partiel · ${a.paid_dt}/${a.fee_dt} DT`
        : `${a.fee_dt} DT`;
    const quickConfirm = a.status === 'pending'
      ? `<button type="button" class="qbtn" data-qconfirm="${a.id}">✓ Confirmer</button>` : '';
    const quickPaid = a.payment_status !== 'paid'
      ? `<button type="button" class="qbtn" data-qpaid="${a.id}" data-qfee="${a.fee_dt}">✓ Payé</button>` : '';
    return `
      <article class="appt-card st-${esc(a.status)}">
        <button type="button" class="appt-card__main" data-open="${a.id}">
          <span class="appt-card__top">
            <span class="appt-card__time">${esc(a.time)}</span>
            <span class="badge badge--${esc(a.status)}">${esc(STATUS_LABEL[a.status] || a.status)}</span>
          </span>
          <span class="appt-card__name">${esc(a.name)}</span>
          <span class="appt-card__problem">${esc(a.problem || 'Aucun détail précisé')}</span>
          <span class="appt-card__meta">
            <span class="badge badge--${esc(a.payment_status)}">${esc(payTxt)}</span>
            ${a.first_visit ? '<span class="badge badge--tag">1re visite</span>' : ''}
            ${a.prefer_earlier ? '<span class="badge badge--tag">Créneau + tôt</span>' : ''}
          </span>
        </button>
        ${(quickConfirm || quickPaid) ? `<div class="appt-card__quick">${quickConfirm}${quickPaid}</div>` : ''}
      </article>
    `;
  }

  function renderWeek(items) {
    const mon = mondayOf(anchorDate);
    const sat = addDays(mon, 5);
    const blockedMap = new Map((state.blocked || []).map(b => [b.date, b]));
    $('#period-label').textContent = `${fmtDate(mon, { day: 'numeric', month: 'short' })} – ${fmtDate(sat, { day: 'numeric', month: 'short', year: 'numeric' })}`;
    const cols = [];
    for (let i = 0; i < 6; i++) {
      const iso = addDays(mon, i);
      const dayItems = items.filter(a => a.date === iso).sort((x, y) => x.time.localeCompare(y.time));
      const isToday = iso === state.today;
      const blk = blockedMap.get(iso);
      cols.push(`
        <div class="day-col ${isToday ? 'is-today' : ''} ${blk?.period === 'all' ? 'is-blocked' : ''}">
          <div class="day-col__head">
            <span class="day-col__name">${esc(fmtDate(iso, { weekday: 'short' }).replace('.', ''))}</span>
            <span class="day-col__num">${esc(fmtDate(iso, { day: 'numeric' }))}</span>
          </div>
          <div class="day-col__body">
            ${blk ? `<div class="block-banner">${esc(PERIOD_LABEL[blk.period])}${blk.reason ? ' · ' + esc(blk.reason) : ''}</div>` : ''}
            ${dayItems.length ? dayItems.map(cardHtml).join('') : '<p class="day-col__empty">Libre</p>'}
          </div>
        </div>
      `);
    }
    workspace.innerHTML = `<div class="week-grid">${cols.join('')}</div>`;
  }

  function renderMonth(items) {
    const monthStr = anchorDate.slice(0, 7);
    const blockedMap = new Map((state.blocked || []).map(b => [b.date, b]));
    $('#period-label').textContent = fmtDate(monthStr + '-01', { month: 'long', year: 'numeric' });
    const first = new Date(monthStr + '-01T12:00:00Z');
    const pad = (first.getUTCDay() + 6) % 7;
    const cells = [];
    for (let i = 0; i < pad; i++) cells.push('<div class="m-cell is-off"></div>');
    const cur = new Date(first);
    while (cur.toISOString().slice(0, 7) === monthStr) {
      const iso = cur.toISOString().slice(0, 10);
      const dayItems = items.filter(a => a.date === iso).sort((x, y) => x.time.localeCompare(y.time));
      const blk = blockedMap.get(iso);
      const isSun = cur.getUTCDay() === 0;
      const chips = dayItems.slice(0, 3).map(a =>
        `<span class="m-chip st-${esc(a.status)}">${esc(a.time)} ${esc(a.name)}</span>`
      ).join('');
      const more = dayItems.length > 3 ? `<span class="m-chip">+${dayItems.length - 3} autres</span>` : '';
      cells.push(`
        <button type="button" class="m-cell ${iso === state.today ? 'is-today' : ''} ${isSun || blk?.period === 'all' ? 'is-off' : ''}" data-jump-day="${iso}">
          <div class="m-cell__num">
            <span>${cur.getUTCDate()}</span>
            ${dayItems.length ? `<span class="badge">${dayItems.length}</span>` : ''}
          </div>
          ${blk ? `<span class="block-banner" style="padding:2px 4px;font-size:10px">${esc(blk.reason || 'Fermé')}</span>` : ''}
          ${chips}${more}
        </button>
      `);
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    workspace.innerHTML = `
      <div class="month-grid-wrap">
        <div class="month-week-head"><span>Lun</span><span>Mar</span><span>Mer</span><span>Jeu</span><span>Ven</span><span>Sam</span><span>Dim</span></div>
        <div class="month-cells">${cells.join('')}</div>
      </div>
    `;
  }

  function renderDay(items) {
    $('#period-label').textContent = fmtDate(anchorDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const dayItems = items.filter(a => a.date === anchorDate).sort((x, y) => x.time.localeCompare(y.time));
    if (!dayItems.length) {
      workspace.innerHTML = `<div class="empty-card"><p style="margin:0">Aucun rendez-vous ce jour-là.</p></div>`;
      return;
    }
    workspace.innerHTML = `<div class="day-list">${dayItems.map(a => `
      <button type="button" class="day-row" data-open="${a.id}">
        <span class="day-row__time">${esc(a.time)}</span>
        <span class="day-row__patient"><strong>${esc(a.name)}</strong><span>${esc(a.phone)}${a.ref_code ? ' · #' + esc(a.ref_code) : ''}</span></span>
        <span class="day-row__problem">${esc(a.problem || 'Aucun détail précisé')}</span>
        <span class="day-row__badges">
          <span class="badge badge--${esc(a.status)}">${esc(STATUS_LABEL[a.status])}</span>
          <span class="badge badge--${esc(a.payment_status)}">${esc(a.paid_dt)}/${esc(a.fee_dt)} DT</span>
        </span>
      </button>
    `).join('')}</div>`;
  }

  function renderList(items) {
    $('#period-label').textContent = `${items.length} rendez-vous`;
    if (!items.length) {
      workspace.innerHTML = `<div class="empty-card"><p style="margin:0">Aucun résultat pour ce filtre.</p></div>`;
      return;
    }
    workspace.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Réf.</th><th>Date</th><th>Heure</th><th>Patient</th><th>Problème</th><th>Statut</th><th>Paiement</th></tr></thead>
          <tbody>
            ${items.map(a => `
              <tr data-open="${a.id}">
                <td class="tabular"><small style="color:var(--accent);font-weight:700">${a.ref_code ? '#' + esc(a.ref_code) : '—'}</small></td>
                <td class="tabular" style="white-space:nowrap">${esc(fmtDate(a.date, { day: '2-digit', month: 'short', year: 'numeric' }))}</td>
                <td class="tabular"><strong>${esc(a.time)}</strong></td>
                <td><strong>${esc(a.name)}</strong><br><small style="color:var(--soft)">${esc(a.phone)}</small></td>
                <td>${esc(a.problem || '—')}</td>
                <td><span class="badge badge--${esc(a.status)}">${esc(STATUS_LABEL[a.status])}</span></td>
                <td><span class="badge badge--${esc(a.payment_status)}">${esc(PAY_LABEL[a.payment_status])} · ${esc(a.paid_dt)}/${esc(a.fee_dt)} DT</span></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderPatients() {
    const q = query;
    const rows = state.patients.filter(p => !q || `${p.name} ${p.phone} ${p.allergies} ${p.history}`.toLowerCase().includes(q));
    $('#period-label').textContent = `${rows.length} dossiers`;
    if (!rows.length) {
      workspace.innerHTML = `<div class="empty-card"><p style="margin:0">Aucun dossier patient enregistré.</p></div>`;
      return;
    }
    workspace.innerHTML = `
      <div class="table-wrap">
        <table>
          <thead><tr><th>Patient</th><th>Téléphone</th><th>Allergies / Antécédents</th><th>Visites</th><th>Dernière date</th></tr></thead>
          <tbody>
            ${rows.map(p => {
              const visits = state.appointments.filter(a => a.phone === p.phone);
              const latest = visits[0];
              return `
                <tr data-open="${latest ? latest.id : ''}">
                  <td><strong>${esc(p.name)}</strong>${p.birth_year ? `<br><small style="color:var(--soft)">Né(e) ${esc(p.birth_year)}</small>` : ''}</td>
                  <td class="tabular">${esc(p.phone)}</td>
                  <td>${esc([p.allergies, p.history].filter(Boolean).join(' · ') || '—')}</td>
                  <td class="tabular">${visits.length}</td>
                  <td class="tabular">${latest ? esc(latest.date) : '—'}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function syncViewButtons() {
    for (const b of document.querySelectorAll('.view-tabs button')) b.setAttribute('aria-selected', String(b.dataset.view === view));
    for (const b of document.querySelectorAll('[data-mview]')) b.classList.toggle('is-active', b.dataset.mview === view);
  }

  function render() {
    renderKPIs();
    syncViewButtons();
    const hasAny = state.appointments.length > 0;
    emptyState.hidden = hasAny || view === 'month';
    $('#date-nav').hidden = view === 'list' || view === 'patients';
    $('#filter-bar').hidden = view === 'patients';
    const filtered = state.appointments.filter(matches);
    if (!hasAny && view !== 'month') {
      workspace.innerHTML = '';
      $('#period-label').textContent = '';
      return;
    }
    if (view === 'week') renderWeek(filtered);
    else if (view === 'day') renderDay(filtered);
    else if (view === 'month') renderMonth(filtered);
    else if (view === 'list') renderList(filtered);
    else renderPatients();

    for (const btn of workspace.querySelectorAll('[data-qconfirm]')) {
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        await api(`/api/staff/appointments/${Number(btn.dataset.qconfirm)}`, 'PATCH', { status: 'confirmed' });
        await loadAll();
      });
    }
    for (const btn of workspace.querySelectorAll('[data-qpaid]')) {
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        const fee = Number(btn.dataset.qfee || 60);
        await api(`/api/staff/appointments/${Number(btn.dataset.qpaid)}`, 'PATCH', {
          payment_status: 'paid', fee_dt: fee, paid_dt: fee, payment_method: 'cash', paid_at: state.today,
        });
        await loadAll();
      });
    }
    for (const el of workspace.querySelectorAll('[data-open]')) {
      const open = () => { const id = Number(el.dataset.open); if (id) openDrawer(id); };
      el.addEventListener('click', open);
      if (el.tagName !== 'BUTTON') {
        el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
      }
    }
    for (const cell of workspace.querySelectorAll('[data-jump-day]')) {
      cell.addEventListener('click', () => {
        anchorDate = cell.dataset.jumpDay;
        view = 'day';
        render();
      });
    }
  }

  function renderBlockedList() {
    const box = $('#blocked-list');
    if (!box) return;
    const list = state.blocked || [];
    if (!list.length) {
      box.innerHTML = '<p style="font-size:13px;color:var(--soft);margin-top:8px">Aucune fermeture programmée.</p>';
      return;
    }
    box.innerHTML = list.map(b => `
      <div class="blocked-item">
        <div>
          <strong class="tabular">${esc(b.date)}</strong> · <span>${esc(PERIOD_LABEL[b.period])}</span>
          ${b.reason ? `<div style="font-size:12px;color:var(--soft)">${esc(b.reason)}</div>` : ''}
        </div>
        <button type="button" class="btn btn--danger btn--sm" data-unblock="${esc(b.date)}">Rouvrir</button>
      </div>
    `).join('');
    for (const btn of box.querySelectorAll('[data-unblock]')) {
      btn.addEventListener('click', async () => {
        await api('/api/staff/blocked', 'DELETE', { date: btn.dataset.unblock });
        await loadAll();
      });
    }
  }

  function setDrawerTab(name) {
    for (const btn of drawer.querySelectorAll('[data-tab]')) btn.setAttribute('aria-selected', String(btn.dataset.tab === name));
    for (const pane of drawer.querySelectorAll('[data-pane]')) pane.hidden = pane.dataset.pane !== name;
  }

  function updatePaySummary() {
    const fee = Number($('#d-fee').value || 0);
    const paid = Number($('#d-paid').value || 0);
    const rest = Math.max(0, fee - paid);
    $('#pay-summary').innerHTML = `
      <div><strong>Reste à régler :</strong> <span class="tabular">${rest} DT</span></div>
      <span class="badge badge--${esc($('#d-pay-status').value)}">${esc(PAY_LABEL[$('#d-pay-status').value])}</span>
    `;
  }

  function setStatusButtons(st) {
    for (const b of drawer.querySelectorAll('[data-set-status]')) b.setAttribute('aria-pressed', String(b.dataset.setStatus === st));
    const badge = $('#drawer-status-badge');
    badge.className = `badge badge--${st}`;
    badge.textContent = STATUS_LABEL[st] || st;
  }

  function openDrawer(id) {
    const a = state.appointments.find(x => x.id === id);
    if (!a) return;
    activeId = id;
    const patient = state.patients.find(p => p.phone === a.phone) || { allergies: '', history: '', birth_year: '' };

    $('#drawer-name').textContent = a.name;
    $('#drawer-ref').textContent = a.ref_code ? `#${a.ref_code}` : '';
    $('#drawer-ref').hidden = !a.ref_code;
    $('#drawer-tel').textContent = a.phone;
    $('#drawer-tel').href = `tel:${a.phone}`;
    const waDigits = a.phone.replace(/[^\d]/g, '').replace(/^(\d{8})$/, '216$1');
    const waText = encodeURIComponent(`Bonjour ${a.name}, le cabinet Nesrya vous confirme votre rendez-vous le ${a.date} à ${a.time}.`);
    $('#drawer-wa').href = `https://wa.me/${waDigits}?text=${waText}`;

    setStatusButtons(a.status);
    $('#d-date').value = a.date;
    $('#d-time').value = a.time;
    $('#d-name').value = a.name;
    $('#d-phone').value = a.phone;
    $('#d-problem').value = a.problem || '';
    $('#d-fee').value = a.fee_dt ?? 60;
    $('#d-paid').value = a.paid_dt ?? 0;
    $('#d-pay-status').value = a.payment_status || 'unpaid';
    $('#d-pay-method').value = a.payment_method || '';
    $('#d-paid-at').value = a.paid_at || '';
    $('#p-birth').value = patient.birth_year || '';
    $('#p-allergies').value = patient.allergies || '';
    $('#p-history').value = patient.history || '';
    $('#d-bp').value = a.bp || '';
    $('#d-weight').value = a.weight_kg || '';
    $('#d-temp').value = a.temp_c || '';
    $('#d-diagnosis').value = a.diagnosis || '';
    $('#d-treatment').value = a.treatment || '';
    $('#d-followup').value = a.follow_up_date || '';
    $('#d-notes').value = a.notes || '';
    $('#drawer-feedback').hidden = true;
    updatePaySummary();

    const historyRows = state.appointments
      .filter(x => x.phone === a.phone)
      .sort((x, y) => `${y.date} ${y.time}`.localeCompare(`${x.date} ${x.time}`));
    $('#patient-timeline').innerHTML = historyRows.map(v => `
      <div class="timeline-item">
        <div class="timeline-item__top">
          <span class="tabular">${esc(v.date)} · ${esc(v.time)}</span>
          <span class="badge badge--${esc(v.status)}">${esc(STATUS_LABEL[v.status])}</span>
        </div>
        <div>${esc(v.problem || 'Aucun détail')}</div>
        ${(v.bp || v.weight_kg || v.temp_c) ? `<div style="margin-top:4px;font-size:12px;color:var(--soft)">${[v.bp && 'TA ' + v.bp, v.weight_kg && v.weight_kg + ' kg', v.temp_c && v.temp_c + ' °C'].filter(Boolean).map(esc).join(' · ')}</div>` : ''}
        ${v.diagnosis ? `<div style="margin-top:4px;color:var(--accent)"><strong>Observation :</strong> ${esc(v.diagnosis)}</div>` : ''}
        ${v.follow_up_date ? `<div style="margin-top:2px;color:var(--soft)">Suivi prévu : ${esc(v.follow_up_date)}</div>` : ''}
      </div>
    `).join('');

    setDrawerTab('visit');
    drawer.showModal();
  }

  // Events
  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#login-error');
    err.hidden = true;
    try {
      await api('/api/staff/login', 'POST', { pin: $('#staff-pin').value.trim() });
      await loadAll();
    } catch (error) {
      err.textContent = error.message === 'locked' ? 'Trop de tentatives. Patientez une minute.' : 'Code incorrect.';
      err.hidden = false;
    }
  });
  $('#logout-btn').addEventListener('click', async () => { await api('/api/staff/logout', 'POST'); showGate(); });

  for (const btn of document.querySelectorAll('.view-tabs button')) {
    btn.addEventListener('click', () => { view = btn.dataset.view; render(); });
  }
  for (const btn of document.querySelectorAll('[data-mview]')) {
    btn.addEventListener('click', () => { view = btn.dataset.mview; render(); });
  }
  for (const chip of document.querySelectorAll('.chip')) {
    chip.addEventListener('click', () => {
      filter = chip.dataset.filter;
      for (const c of document.querySelectorAll('.chip')) c.setAttribute('aria-pressed', String(c === chip));
      render();
    });
  }
  $('#prev-period').addEventListener('click', () => {
    if (view === 'month') {
      const d = new Date(anchorDate.slice(0, 7) + '-15T12:00:00Z');
      d.setUTCMonth(d.getUTCMonth() - 1);
      anchorDate = d.toISOString().slice(0, 10);
    } else anchorDate = addDays(anchorDate, view === 'week' ? -7 : -1);
    render();
  });
  $('#next-period').addEventListener('click', () => {
    if (view === 'month') {
      const d = new Date(anchorDate.slice(0, 7) + '-15T12:00:00Z');
      d.setUTCMonth(d.getUTCMonth() + 1);
      anchorDate = d.toISOString().slice(0, 10);
    } else anchorDate = addDays(anchorDate, view === 'week' ? 7 : 1);
    render();
  });
  $('#today-btn').addEventListener('click', () => { anchorDate = state.today; render(); });
  $('#search-input').addEventListener('input', e => { query = e.target.value.trim().toLowerCase(); render(); });

  // Drawer & Modal backdrop dismissal
  $('#drawer-close').addEventListener('click', () => drawer.close());
  for (const dlg of [drawer, newModal, blocksModal]) {
    dlg.addEventListener('click', e => {
      if (e.target !== dlg) return;
      const b = dlg.getBoundingClientRect();
      if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dlg.close();
    });
  }
  for (const btn of drawer.querySelectorAll('[data-tab]')) btn.addEventListener('click', () => setDrawerTab(btn.dataset.tab));
  for (const btn of drawer.querySelectorAll('[data-set-status]')) btn.addEventListener('click', () => setStatusButtons(btn.dataset.setStatus));
  ['#d-fee', '#d-paid', '#d-pay-status'].forEach(sel => $(sel).addEventListener('input', updatePaySummary));
  $('#mark-paid-btn').addEventListener('click', () => {
    $('#d-paid').value = $('#d-fee').value || 60;
    $('#d-pay-status').value = 'paid';
    if (!$('#d-paid-at').value) $('#d-paid-at').value = state.today;
    updatePaySummary();
  });

  $('#print-receipt-btn').addEventListener('click', () => {
    $('#print-receipt').innerHTML = `
      <div class="rcp-box">
        <h1>Cabinet Nesrya · Reçu d’honoraires</h1>
        <p>Dr Inès Ben Salem · Médecine générale · Tunis (démo)</p>
        <hr>
        <div class="rcp-row"><span>Patient</span><strong>${esc($('#d-name').value)}</strong></div>
        <div class="rcp-row"><span>Date</span><span>${esc($('#d-date').value)} · ${esc($('#d-time').value)}</span></div>
        <div class="rcp-row"><span>Montant total</span><span>${esc($('#d-fee').value || 0)} DT</span></div>
        <div class="rcp-row"><span>Montant réglé</span><strong>${esc($('#d-paid').value || 0)} DT</strong></div>
        <div class="rcp-row"><span>Mode</span><span>${esc(METHOD_LABEL[$('#d-pay-method').value])}</span></div>
        <hr><p style="font-size:12px;color:#555">Reçu généré localement — document de démonstration.</p>
      </div>
    `;
    window.print();
  });

  $('#print-summary-btn').addEventListener('click', () => {
    $('#print-receipt').innerHTML = `
      <div class="rcp-box">
        <h1>Cabinet Nesrya · Compte rendu / Ordonnance</h1>
        <p>Dr Inès Ben Salem · Médecine générale · Tunis (démo)</p>
        <hr>
        <div class="rcp-row"><span>Patient</span><strong>${esc($('#d-name').value)}</strong></div>
        <div class="rcp-row"><span>Date</span><span>${esc($('#d-date').value)}</span></div>
        ${$('#d-bp').value ? `<div class="rcp-row"><span>Tension artérielle</span><span>${esc($('#d-bp').value)} mmHg</span></div>` : ''}
        ${$('#d-weight').value ? `<div class="rcp-row"><span>Poids</span><span>${esc($('#d-weight').value)} kg</span></div>` : ''}
        ${$('#d-temp').value ? `<div class="rcp-row"><span>Température</span><span>${esc($('#d-temp').value)} °C</span></div>` : ''}
        <hr>
        <p><strong>Observation :</strong><br>${esc($('#d-diagnosis').value || '—')}</p>
        <p style="margin-top:12px"><strong>Traitement / Conduite à tenir :</strong><br>${esc($('#d-treatment').value || '—')}</p>
        ${$('#d-followup').value ? `<p style="margin-top:12px"><strong>Suivi conseillé :</strong> ${esc($('#d-followup').value)}</p>` : ''}
        <hr><p style="font-size:12px;color:#555">Document de démonstration généré localement.</p>
      </div>
    `;
    window.print();
  });

  $('#detail-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (!activeId) return;
    const activeBtn = drawer.querySelector('[data-set-status][aria-pressed="true"]');
    const status = activeBtn ? activeBtn.dataset.setStatus : 'pending';
    const fb = $('#drawer-feedback');
    try {
      await api(`/api/staff/appointments/${activeId}`, 'PATCH', {
        name: $('#d-name').value, phone: $('#d-phone').value,
        date: $('#d-date').value, time: $('#d-time').value,
        status, problem: $('#d-problem').value,
        fee_dt: Number($('#d-fee').value || 0), paid_dt: Number($('#d-paid').value || 0),
        payment_status: $('#d-pay-status').value, payment_method: $('#d-pay-method').value,
        paid_at: $('#d-paid-at').value,
        bp: $('#d-bp').value, weight_kg: $('#d-weight').value, temp_c: $('#d-temp').value,
        diagnosis: $('#d-diagnosis').value, treatment: $('#d-treatment').value,
        follow_up_date: $('#d-followup').value, notes: $('#d-notes').value,
      });
      await api('/api/staff/patients', 'PUT', {
        phone: $('#d-phone').value, name: $('#d-name').value,
        birth_year: $('#p-birth').value, allergies: $('#p-allergies').value, history: $('#p-history').value,
      });
      await loadAll();
      fb.style.color = 'var(--ok)';
      fb.textContent = 'Enregistré avec succès.';
      fb.hidden = false;
      setTimeout(() => { fb.hidden = true; }, 2200);
    } catch (err) {
      fb.style.color = 'var(--danger)';
      fb.textContent = err.message === 'occupied' ? 'Ce créneau est déjà occupé.' : 'Erreur de validation — vérifiez les champs.';
      fb.hidden = false;
    }
  });

  $('#delete-appt-btn').addEventListener('click', async () => {
    if (!activeId || !confirm('Annuler ce rendez-vous et libérer le créneau ?')) return;
    await api(`/api/staff/appointments/${activeId}`, 'DELETE');
    drawer.close();
    await loadAll();
  });

  $('#followup-btn').addEventListener('click', () => {
    $('#n-name').value = $('#d-name').value;
    $('#n-phone').value = $('#d-phone').value;
    $('#n-date').value = $('#d-followup').value || addDays(state.today, 7);
    $('#n-time').value = '10:00';
    $('#n-problem').value = 'Suivi : ' + ($('#d-problem').value || '').slice(0, 60);
    drawer.close();
    newModal.showModal();
  });

  // New Appointment Modal
  const openNew = () => {
    $('#n-date').value = anchorDate || state.today;
    $('#new-error').hidden = true;
    newModal.showModal();
  };
  $('#new-appt-btn').addEventListener('click', openNew);
  $('#m-new-btn').addEventListener('click', openNew);
  $('#empty-add-btn').addEventListener('click', openNew);
  $('#new-close').addEventListener('click', () => newModal.close());
  $('#new-cancel').addEventListener('click', () => newModal.close());

  $('#new-form').addEventListener('submit', async e => {
    e.preventDefault();
    const err = $('#new-error');
    err.hidden = true;
    try {
      await api('/api/staff/appointments', 'POST', {
        name: $('#n-name').value, phone: $('#n-phone').value,
        date: $('#n-date').value, time: $('#n-time').value,
        problem: $('#n-problem').value, fee_dt: Number($('#n-fee').value || 60),
        status: $('#n-status').value,
      });
      newModal.close();
      $('#new-form').reset();
      await loadAll();
    } catch (error) {
      err.textContent = error.message === 'occupied' ? 'Ce créneau est déjà pris.' : 'Vérifiez le nom, le téléphone, la date et l’heure.';
      err.hidden = false;
    }
  });

  // Blocked Dates Modal
  const openBlocks = () => {
    $('#b-date').value = anchorDate || state.today;
    renderBlockedList();
    blocksModal.showModal();
  };
  $('#blocks-btn')?.addEventListener('click', openBlocks);
  $('#blocks-btn-bar')?.addEventListener('click', openBlocks);
  $('#blocks-close')?.addEventListener('click', () => blocksModal.close());
  $('#blocks-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    await api('/api/staff/blocked', 'POST', {
      date: $('#b-date').value, period: $('#b-period').value, reason: $('#b-reason').value,
    });
    $('#b-reason').value = '';
    await loadAll();
  });

  $('#seed-demo-btn').addEventListener('click', async () => {
    await api('/api/staff/seed-demo', 'POST');
    await loadAll();
  });

  api('/api/staff/session').then(s => (s.authenticated ? loadAll() : showGate())).catch(showGate);
})();
