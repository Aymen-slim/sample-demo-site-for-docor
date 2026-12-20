import { DatabaseSync } from 'node:sqlite';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const clinic = JSON.parse(readFileSync(new URL('./clinic.json', import.meta.url), 'utf8'));
const defaultFile = fileURLToPath(new URL('./private/appointments.sqlite', import.meta.url));
const localClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: clinic.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const isoDate = /^\d{4}-\d\d-\d\d$/;
const hhmm = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const keyHash = key => createHash('sha256').update(key).digest('hex');
const minutes = time => +time.slice(0, 2) * 60 + +time.slice(3);
const padded = n => String(n).padStart(2, '0');
const timeString = n => padded(Math.floor(n / 60)) + ':' + padded(n % 60);
const dateOffset = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400000)
  .toISOString().slice(0, 10);

const VALID_STATUS = new Set(['pending', 'confirmed', 'completed']);
const VALID_PAY_STATUS = new Set(['unpaid', 'partial', 'paid']);
const VALID_PAY_METHOD = new Set(['', 'cash', 'card', 'cheque', 'cnam']);
const VALID_BLOCK_PERIOD = new Set(['all', 'am', 'pm']);

function checkSchedule() {
  if (!Number.isInteger(clinic.stepMinutes) || clinic.stepMinutes < 5 ||
      !Number.isInteger(clinic.leadMinutes) || clinic.leadMinutes < 0 ||
      !Number.isInteger(clinic.bookingDays) || clinic.bookingDays < 1 || clinic.bookingDays > 365) {
    throw new Error('Check stepMinutes, leadMinutes and bookingDays in clinic.json.');
  }
  for (const ranges of [...Object.values(clinic.hours), ...Object.values(clinic.exceptions)]) {
    let last = -1;
    for (const [start, end] of ranges) {
      if (!hhmm.test(start) || !hhmm.test(end) || end <= start || minutes(start) < last) {
        throw new Error('Check opening hours in clinic.json.');
      }
      last = minutes(end);
    }
  }
}
checkSchedule();

export class RequestError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

export function normalizePhone(raw) {
  if (typeof raw !== 'string') throw new RequestError('phone');
  let phone = raw.trim()
    .replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632)
    .replace(/[۰-۹]/g, d => d.charCodeAt(0) - 1776);
  if (!/^\+?[\d ()\-.]{8,28}$/.test(phone)) throw new RequestError('phone');
  phone = phone.replace(/[ ()\-.]/g, '').replace(/^00(?=[1-9]\d{7,14}$)/, '+');
  if (/^216\d{8}$/.test(phone)) phone = '+' + phone;
  if (phone.startsWith('+216') ? !/^\+216\d{8}$/.test(phone) :
      !/^(?:\d{8}|\+[1-9]\d{7,14})$/.test(phone)) throw new RequestError('phone');
  return phone;
}

export function validateRequest(input) {
  if (!input || typeof input !== 'object') throw new RequestError('invalid');
  const keys = Object.keys(input);
  const allowed = new Set(['name', 'phone', 'date', 'time', 'problem', 'first_visit', 'prefer_earlier']);
  if (!['name', 'phone', 'date', 'time'].every(k => typeof input[k] === 'string') ||
      keys.some(k => !allowed.has(k)) ||
      (input.problem !== undefined && typeof input.problem !== 'string')) {
    throw new RequestError('invalid');
  }
  const name = input.name.normalize('NFC').trim().replace(/ +/g, ' ');
  if (name.length > 80 || !/^[\p{L}\p{M} .’'\-]+$/u.test(name) ||
      (name.match(/\p{L}/gu) || []).length < 2) throw new RequestError('name');
  const phone = normalizePhone(input.phone);
  if (!isoDate.test(input.date)) throw new RequestError('date');
  if (!hhmm.test(input.time)) throw new RequestError('time');
  const out = { name, phone, date: input.date, time: input.time };
  if (input.problem !== undefined) {
    out.problem = input.problem.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 240);
  }
  if (input.first_visit !== undefined) out.first_visit = input.first_visit ? 1 : 0;
  if (input.prefer_earlier !== undefined) out.prefer_earlier = input.prefer_earlier ? 1 : 0;
  return out;
}

// All consultations use the wall clock at the practice, including for visitors abroad.
export function schedule(now = new Date(), blockedMap = null) {
  const [today] = localClock.format(now).split(' ');
  const earliest = (Math.ceil(+now / 60000) + clinic.leadMinutes) * 60000;
  const [firstDate, firstTime] = localClock.format(new Date(earliest)).split(' ');
  const slots = {};
  for (let i = 0; i < clinic.bookingDays; i++) {
    const date = dateOffset(today, i);
    if (date < firstDate) continue;
    const block = blockedMap?.get(date);
    if (block === 'all') continue;
    const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
    const group = weekday === 0 ? 'sunday' : weekday === 6 ? 'saturday' : 'weekdays';
    const times = [];
    for (const [from, to] of clinic.exceptions[date] ?? clinic.hours[group]) {
      const end = minutes(to);
      for (let n = minutes(from); n + clinic.stepMinutes <= end; n += clinic.stepMinutes) {
        const time = timeString(n);
        if (date === firstDate && time < firstTime) continue;
        if (block === 'am' && time < '13:00') continue;
        if (block === 'pm' && time >= '13:00') continue;
        times.push(time);
      }
    }
    if (times.length) slots[date] = times;
  }
  return { today, lastDay: dateOffset(today, clinic.bookingDays - 1), slots };
}

function makeRefCode(db) {
  const check = db.prepare('SELECT id FROM appointments WHERE ref_code = ?');
  for (let i = 0; i < 20; i++) {
    const code = 'NSR-' + randomInt(1000, 9999);
    if (!check.get(code)) return code;
  }
  return 'NSR-' + randomInt(10000, 99999);
}

function migrate(db) {
  const existing = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='appointments'").get();
  if (!existing) {
    db.exec(`
      CREATE TABLE appointments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner TEXT NOT NULL UNIQUE,
        ref_code TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'completed')),
        problem TEXT NOT NULL DEFAULT '',
        first_visit INTEGER NOT NULL DEFAULT 0,
        prefer_earlier INTEGER NOT NULL DEFAULT 0,
        fee_dt INTEGER NOT NULL DEFAULT 60,
        paid_dt INTEGER NOT NULL DEFAULT 0,
        payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
        payment_method TEXT NOT NULL DEFAULT '' CHECK (payment_method IN ('', 'cash', 'card', 'cheque', 'cnam')),
        paid_at TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        diagnosis TEXT NOT NULL DEFAULT '',
        treatment TEXT NOT NULL DEFAULT '',
        follow_up_date TEXT NOT NULL DEFAULT '',
        bp TEXT NOT NULL DEFAULT '',
        weight_kg TEXT NOT NULL DEFAULT '',
        temp_c TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(date, time)
      ) STRICT;
    `);
  } else if (!existing.sql.includes("'completed'")) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`
        CREATE TABLE appointments_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner TEXT NOT NULL UNIQUE,
          ref_code TEXT NOT NULL DEFAULT '',
          name TEXT NOT NULL,
          phone TEXT NOT NULL,
          date TEXT NOT NULL,
          time TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'completed')),
          problem TEXT NOT NULL DEFAULT '',
          first_visit INTEGER NOT NULL DEFAULT 0,
          prefer_earlier INTEGER NOT NULL DEFAULT 0,
          fee_dt INTEGER NOT NULL DEFAULT 60,
          paid_dt INTEGER NOT NULL DEFAULT 0,
          payment_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'partial', 'paid')),
          payment_method TEXT NOT NULL DEFAULT '' CHECK (payment_method IN ('', 'cash', 'card', 'cheque', 'cnam')),
          paid_at TEXT NOT NULL DEFAULT '',
          notes TEXT NOT NULL DEFAULT '',
          diagnosis TEXT NOT NULL DEFAULT '',
          treatment TEXT NOT NULL DEFAULT '',
          follow_up_date TEXT NOT NULL DEFAULT '',
          bp TEXT NOT NULL DEFAULT '',
          weight_kg TEXT NOT NULL DEFAULT '',
          temp_c TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(date, time)
        ) STRICT;
        INSERT INTO appointments_new (id, owner, name, phone, date, time, status, created_at)
        SELECT id, owner, name, phone, date, time, status, created_at FROM appointments;
        DROP TABLE appointments;
        ALTER TABLE appointments_new RENAME TO appointments;
        COMMIT;
      `);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  } else {
    const cols = new Set(db.prepare('PRAGMA table_info(appointments)').all().map(c => c.name));
    const additions = [
      ['ref_code', "TEXT NOT NULL DEFAULT ''"],
      ['problem', "TEXT NOT NULL DEFAULT ''"],
      ['first_visit', 'INTEGER NOT NULL DEFAULT 0'],
      ['prefer_earlier', 'INTEGER NOT NULL DEFAULT 0'],
      ['fee_dt', 'INTEGER NOT NULL DEFAULT 60'],
      ['paid_dt', 'INTEGER NOT NULL DEFAULT 0'],
      ['payment_status', "TEXT NOT NULL DEFAULT 'unpaid'"],
      ['payment_method', "TEXT NOT NULL DEFAULT ''"],
      ['paid_at', "TEXT NOT NULL DEFAULT ''"],
      ['notes', "TEXT NOT NULL DEFAULT ''"],
      ['diagnosis', "TEXT NOT NULL DEFAULT ''"],
      ['treatment', "TEXT NOT NULL DEFAULT ''"],
      ['follow_up_date', "TEXT NOT NULL DEFAULT ''"],
      ['bp', "TEXT NOT NULL DEFAULT ''"],
      ['weight_kg', "TEXT NOT NULL DEFAULT ''"],
      ['temp_c', "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of additions) {
      if (!cols.has(col)) db.exec(`ALTER TABLE appointments ADD COLUMN ${col} ${def}`);
    }
  }

  // Backfill any rows missing a booking reference code.
  for (const row of db.prepare("SELECT id FROM appointments WHERE ref_code = ''").all()) {
    db.prepare('UPDATE appointments SET ref_code = ? WHERE id = ?').run(makeRefCode(db), row.id);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS patients (
      phone TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      allergies TEXT NOT NULL DEFAULT '',
      history TEXT NOT NULL DEFAULT '',
      birth_year TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;

    CREATE TABLE IF NOT EXISTS blocked_dates (
      date TEXT PRIMARY KEY,
      period TEXT NOT NULL DEFAULT 'all' CHECK (period IN ('all', 'am', 'pm')),
      reason TEXT NOT NULL DEFAULT ''
    ) STRICT;
  `);
}

export function openAppointments(file = defaultFile) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA secure_delete = ON;
  `);
  migrate(db);

  const find = db.prepare('SELECT * FROM appointments WHERE owner = ?');
  const findById = db.prepare('SELECT * FROM appointments WHERE id = ?');
  const upsertPatient = db.prepare(`
    INSERT INTO patients (phone, name) VALUES (?, ?)
    ON CONFLICT(phone) DO UPDATE SET name = excluded.name, updated_at = CURRENT_TIMESTAMP
  `);

  const getBlockedMap = () => {
    const rows = db.prepare('SELECT date, period FROM blocked_dates').all();
    return new Map(rows.map(r => [r.date, r.period]));
  };

  const publicReceipt = (row, detailed = false) => detailed ? {
    date: row.date,
    time: row.time,
    status: row.status,
    ref_code: row.ref_code,
    name: row.name,
    problem: row.problem || '',
    first_visit: Boolean(row.first_visit),
    prefer_earlier: Boolean(row.prefer_earlier),
  } : { date: row.date, time: row.time, status: row.status };

  const staffRow = row => ({
    id: row.id,
    ref_code: row.ref_code,
    name: row.name,
    phone: row.phone,
    date: row.date,
    time: row.time,
    status: row.status,
    problem: row.problem || '',
    first_visit: Boolean(row.first_visit),
    prefer_earlier: Boolean(row.prefer_earlier),
    fee_dt: row.fee_dt,
    paid_dt: row.paid_dt,
    payment_status: row.payment_status,
    payment_method: row.payment_method,
    paid_at: row.paid_at,
    notes: row.notes,
    diagnosis: row.diagnosis,
    treatment: row.treatment,
    follow_up_date: row.follow_up_date,
    bp: row.bp || '',
    weight_kg: row.weight_kg || '',
    temp_c: row.temp_c || '',
    created_at: row.created_at,
  });

  function availability(key, now, detailed = false) {
    const calendar = schedule(now, getBlockedMap());
    const booked = db.prepare('SELECT date,time FROM appointments WHERE date BETWEEN ? AND ? AND owner != ?')
      .all(calendar.today, calendar.lastDay, key ? keyHash(key) : '');
    for (const { date, time } of booked) {
      if (!calendar.slots[date]) continue;
      calendar.slots[date] = calendar.slots[date].filter(t => t !== time);
      if (!calendar.slots[date].length) delete calendar.slots[date];
    }
    const current = key && find.get(keyHash(key));
    return { ...calendar, hours: clinic.hours, current: current ? publicReceipt(current, detailed) : null };
  }

  function save(key, input, editing = false, now = new Date(), detailed = false) {
    const data = validateRequest(input);
    const { name, phone, date, time } = data;
    const problem = data.problem ?? '';
    const firstVisit = data.first_visit ?? 0;
    const preferEarlier = data.prefer_earlier ?? 0;
    const owner = keyHash(key);
    db.exec('BEGIN IMMEDIATE');
    try {
      const previous = find.get(owner);
      if (previous && !editing) {
        const same = previous.name === name && previous.phone === phone &&
          previous.date === date && previous.time === time &&
          (input.problem === undefined || previous.problem === problem);
        if (!same) throw new RequestError('exists', 409);
      } else {
        if (editing && !previous) throw new RequestError('missing', 404);
        if (previous && previous.status !== 'pending') throw new RequestError('confirmed', 409);
        const { slots } = schedule(now, getBlockedMap());
        if (!slots[date]) throw new RequestError('date');
        if (!slots[date].includes(time)) throw new RequestError('time');
        if (db.prepare('SELECT id FROM appointments WHERE date=? AND time=? AND owner!=?').get(date, time, owner)) {
          throw new RequestError('occupied', 409);
        }
        if (editing) {
          const nextProblem = input.problem === undefined ? previous.problem : problem;
          const nextFirst = input.first_visit === undefined ? previous.first_visit : firstVisit;
          const nextEarlier = input.prefer_earlier === undefined ? previous.prefer_earlier : preferEarlier;
          db.prepare('UPDATE appointments SET name=?, phone=?, date=?, time=?, problem=?, first_visit=?, prefer_earlier=? WHERE owner=?')
            .run(name, phone, date, time, nextProblem, nextFirst, nextEarlier, owner);
        } else {
          const refCode = makeRefCode(db);
          db.prepare('INSERT INTO appointments (ref_code, name, phone, date, time, problem, first_visit, prefer_earlier, owner) VALUES (?,?,?,?,?,?,?,?,?)')
            .run(refCode, name, phone, date, time, problem, firstVisit, preferEarlier, owner);
        }
        upsertPatient.run(phone, name);
      }
      const result = publicReceipt(find.get(owner), detailed);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function lookup(rawCode, rawPhone) {
    const code = String(rawCode ?? '').trim().toUpperCase().replace(/^#/, '');
    if (!/^NSR-\d{4,5}$/.test(code)) throw new RequestError('not_found', 404);
    let phone;
    try { phone = normalizePhone(String(rawPhone ?? '')); }
    catch { throw new RequestError('not_found', 404); }
    const candidates = [phone];
    if (phone.startsWith('+216')) candidates.push(phone.slice(4));
    else if (/^\d{8}$/.test(phone)) candidates.push('+216' + phone);

    const row = db.prepare('SELECT * FROM appointments WHERE ref_code = ?').get(code);
    if (!row || !candidates.includes(row.phone)) throw new RequestError('not_found', 404);

    if (row.status === 'pending') {
      const freshKey = createHash('sha256').update(randomUUID() + randomUUID()).digest('hex');
      db.prepare('UPDATE appointments SET owner = ? WHERE id = ?').run(keyHash(freshKey), row.id);
      return { appointment: publicReceipt(row, true), requestKey: freshKey };
    }
    return { appointment: publicReceipt(row, true), requestKey: null };
  }

  function staffOverview(now = new Date()) {
    const [today] = localClock.format(now).split(' ');
    const thisMonth = today.slice(0, 7);
    const appointments = db.prepare('SELECT * FROM appointments ORDER BY date DESC, time ASC').all().map(staffRow);
    const patients = db.prepare('SELECT phone, name, allergies, history, birth_year, updated_at FROM patients ORDER BY name ASC').all();
    const blocked = db.prepare('SELECT date, period, reason FROM blocked_dates ORDER BY date ASC').all();
    const todayRows = appointments.filter(a => a.date === today);
    const monthRows = appointments.filter(a => a.date.startsWith(thisMonth));
    const byMethod = { cash: 0, card: 0, cheque: 0, cnam: 0, other: 0 };
    for (const a of appointments) {
      if (!a.paid_dt) continue;
      if (Object.hasOwn(byMethod, a.payment_method)) byMethod[a.payment_method] += a.paid_dt;
      else byMethod.other += a.paid_dt;
    }
    const stats = {
      todayTotal: todayRows.length,
      pendingCount: appointments.filter(a => a.status === 'pending').length,
      confirmedCount: appointments.filter(a => a.status === 'confirmed').length,
      completedCount: appointments.filter(a => a.status === 'completed').length,
      waitlistCount: appointments.filter(a => a.prefer_earlier && a.status !== 'completed').length,
      revenueTodayDt: todayRows.reduce((sum, a) => sum + (a.paid_dt || 0), 0),
      revenueMonthDt: monthRows.reduce((sum, a) => sum + (a.paid_dt || 0), 0),
      revenueTotalDt: appointments.reduce((sum, a) => sum + (a.paid_dt || 0), 0),
      unpaidDt: appointments.reduce((sum, a) => sum + Math.max(0, (a.fee_dt || 0) - (a.paid_dt || 0)), 0),
      byMethod,
    };
    return { today, hours: clinic.hours, stats, appointments, patients, blocked };
  }

  function staffCreate(input) {
    if (!input || typeof input !== 'object') throw new RequestError('invalid');
    const name = String(input.name ?? '').normalize('NFC').trim().replace(/ +/g, ' ');
    if (name.length > 80 || !/^[\p{L}\p{M} .’'\-]+$/u.test(name) || (name.match(/\p{L}/gu) || []).length < 2) {
      throw new RequestError('name');
    }
    const phone = normalizePhone(String(input.phone ?? ''));
    const date = String(input.date ?? '');
    const time = String(input.time ?? '');
    if (!isoDate.test(date)) throw new RequestError('date');
    if (!hhmm.test(time)) throw new RequestError('time');
    const problem = String(input.problem ?? '').replace(/\s+/g, ' ').trim().slice(0, 240);
    const status = VALID_STATUS.has(input.status) ? input.status : 'confirmed';
    const feeDt = Math.max(0, Math.min(5000, Math.round(Number(input.fee_dt ?? 60) || 60)));
    const paidDt = Math.max(0, Math.min(5000, Math.round(Number(input.paid_dt ?? 0) || 0)));
    const payStatus = VALID_PAY_STATUS.has(input.payment_status)
      ? input.payment_status
      : paidDt >= feeDt && feeDt > 0 ? 'paid' : paidDt > 0 ? 'partial' : 'unpaid';
    const payMethod = VALID_PAY_METHOD.has(input.payment_method) ? input.payment_method : '';
    const paidAt = payStatus === 'paid' || payStatus === 'partial' ? String(input.paid_at || date) : '';
    const firstVisit = input.first_visit ? 1 : 0;
    const preferEarlier = input.prefer_earlier ? 1 : 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      if (db.prepare('SELECT id FROM appointments WHERE date=? AND time=?').get(date, time)) {
        throw new RequestError('occupied', 409);
      }
      const owner = 'staff-' + randomUUID();
      const refCode = makeRefCode(db);
      const info = db.prepare(`
        INSERT INTO appointments (owner, ref_code, name, phone, date, time, status, problem, first_visit, prefer_earlier, fee_dt, paid_dt, payment_status, payment_method, paid_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(owner, refCode, name, phone, date, time, status, problem, firstVisit, preferEarlier, feeDt, paidDt, payStatus, payMethod, paidAt);
      upsertPatient.run(phone, name);
      const row = findById.get(info.lastInsertRowid);
      db.exec('COMMIT');
      return staffRow(row);
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function staffUpdate(id, patch) {
    if (!Number.isSafeInteger(id) || id < 1 || !patch || typeof patch !== 'object') {
      throw new RequestError('invalid');
    }
    const existing = findById.get(id);
    if (!existing) throw new RequestError('missing', 404);

    const name = patch.name !== undefined ? String(patch.name).normalize('NFC').trim().replace(/ +/g, ' ') : existing.name;
    if (name.length > 80 || !/^[\p{L}\p{M} .’'\-]+$/u.test(name) || (name.match(/\p{L}/gu) || []).length < 2) {
      throw new RequestError('name');
    }
    const phone = patch.phone !== undefined ? normalizePhone(String(patch.phone)) : existing.phone;
    const date = patch.date !== undefined ? String(patch.date) : existing.date;
    const time = patch.time !== undefined ? String(patch.time) : existing.time;
    if (!isoDate.test(date)) throw new RequestError('date');
    if (!hhmm.test(time)) throw new RequestError('time');

    const status = patch.status !== undefined ? String(patch.status) : existing.status;
    if (!VALID_STATUS.has(status)) throw new RequestError('invalid');

    const problem = patch.problem !== undefined ? String(patch.problem).replace(/\s+/g, ' ').trim().slice(0, 240) : existing.problem;
    const firstVisit = patch.first_visit !== undefined ? (patch.first_visit ? 1 : 0) : existing.first_visit;
    const preferEarlier = patch.prefer_earlier !== undefined ? (patch.prefer_earlier ? 1 : 0) : existing.prefer_earlier;
    const feeDt = patch.fee_dt !== undefined ? Math.max(0, Math.min(5000, Math.round(Number(patch.fee_dt) || 0))) : existing.fee_dt;
    let paidDt = patch.paid_dt !== undefined ? Math.max(0, Math.min(5000, Math.round(Number(patch.paid_dt) || 0))) : existing.paid_dt;
    let payStatus = patch.payment_status !== undefined ? String(patch.payment_status) : existing.payment_status;
    if (!VALID_PAY_STATUS.has(payStatus)) throw new RequestError('invalid');
    if (patch.payment_status === 'paid' && patch.paid_dt === undefined) paidDt = feeDt;
    if (patch.payment_status === 'unpaid' && patch.paid_dt === undefined) paidDt = 0;
    const payMethod = patch.payment_method !== undefined ? String(patch.payment_method) : existing.payment_method;
    if (!VALID_PAY_METHOD.has(payMethod)) throw new RequestError('invalid');
    const paidAt = patch.paid_at !== undefined
      ? String(patch.paid_at).slice(0, 20)
      : (payStatus === 'unpaid' ? '' : (existing.paid_at || date));
    const notes = patch.notes !== undefined ? String(patch.notes).slice(0, 2000) : existing.notes;
    const diagnosis = patch.diagnosis !== undefined ? String(patch.diagnosis).slice(0, 1000) : existing.diagnosis;
    const treatment = patch.treatment !== undefined ? String(patch.treatment).slice(0, 1500) : existing.treatment;
    const followUp = patch.follow_up_date !== undefined ? String(patch.follow_up_date) : existing.follow_up_date;
    if (followUp && !isoDate.test(followUp)) throw new RequestError('date');
    const bp = patch.bp !== undefined ? String(patch.bp).trim().slice(0, 24) : (existing.bp || '');
    const weightKg = patch.weight_kg !== undefined ? String(patch.weight_kg).trim().slice(0, 12) : (existing.weight_kg || '');
    const tempC = patch.temp_c !== undefined ? String(patch.temp_c).trim().slice(0, 12) : (existing.temp_c || '');

    db.exec('BEGIN IMMEDIATE');
    try {
      if ((date !== existing.date || time !== existing.time) &&
          db.prepare('SELECT id FROM appointments WHERE date=? AND time=? AND id!=?').get(date, time, id)) {
        throw new RequestError('occupied', 409);
      }
      db.prepare(`
        UPDATE appointments SET
          name=?, phone=?, date=?, time=?, status=?, problem=?, first_visit=?, prefer_earlier=?,
          fee_dt=?, paid_dt=?, payment_status=?, payment_method=?, paid_at=?,
          notes=?, diagnosis=?, treatment=?, follow_up_date=?, bp=?, weight_kg=?, temp_c=?
        WHERE id=?
      `).run(name, phone, date, time, status, problem, firstVisit, preferEarlier,
        feeDt, paidDt, payStatus, payMethod, paidAt, notes, diagnosis, treatment, followUp, bp, weightKg, tempC, id);
      upsertPatient.run(phone, name);
      const updated = staffRow(findById.get(id));
      db.exec('COMMIT');
      return updated;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function staffSavePatient(input) {
    if (!input || typeof input !== 'object') throw new RequestError('invalid');
    const phone = normalizePhone(String(input.phone ?? ''));
    const name = String(input.name ?? '').normalize('NFC').trim().replace(/ +/g, ' ').slice(0, 80);
    if (!name) throw new RequestError('name');
    const allergies = String(input.allergies ?? '').trim().slice(0, 600);
    const history = String(input.history ?? '').trim().slice(0, 2000);
    const birthYear = String(input.birth_year ?? '').trim().replace(/[^\d]/g, '').slice(0, 4);
    db.prepare(`
      INSERT INTO patients (phone, name, allergies, history, birth_year, updated_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(phone) DO UPDATE SET
        name = excluded.name,
        allergies = excluded.allergies,
        history = excluded.history,
        birth_year = excluded.birth_year,
        updated_at = CURRENT_TIMESTAMP
    `).run(phone, name, allergies, history, birthYear);
    return db.prepare('SELECT phone, name, allergies, history, birth_year, updated_at FROM patients WHERE phone=?').get(phone);
  }

  function addBlocked(input) {
    if (!input || typeof input !== 'object') throw new RequestError('invalid');
    const date = String(input.date ?? '');
    const period = String(input.period ?? 'all');
    const reason = String(input.reason ?? '').trim().slice(0, 120);
    if (!isoDate.test(date) || !VALID_BLOCK_PERIOD.has(period)) throw new RequestError('invalid');
    db.prepare(`
      INSERT INTO blocked_dates (date, period, reason) VALUES (?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET period = excluded.period, reason = excluded.reason
    `).run(date, period, reason);
    return db.prepare('SELECT date, period, reason FROM blocked_dates ORDER BY date ASC').all();
  }

  function removeBlocked(date) {
    if (!isoDate.test(String(date ?? ''))) throw new RequestError('invalid');
    db.prepare('DELETE FROM blocked_dates WHERE date = ?').run(date);
    return db.prepare('SELECT date, period, reason FROM blocked_dates ORDER BY date ASC').all();
  }

  function exportCsv() {
    const rows = db.prepare('SELECT ref_code, date, time, name, phone, status, problem, fee_dt, paid_dt, payment_status, payment_method, bp, weight_kg, temp_c, diagnosis FROM appointments ORDER BY date DESC, time ASC').all();
    const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Reference', 'Date', 'Heure', 'Patient', 'Telephone', 'Statut', 'Probleme', 'Tarif_DT', 'Paye_DT', 'Paiement', 'Methode', 'Tension', 'Poids_kg', 'Temp_C', 'Diagnostic'];
    return '\uFEFF' + [head.join(','), ...rows.map(r => [
      r.ref_code, r.date, r.time, r.name, r.phone, r.status, r.problem,
      r.fee_dt, r.paid_dt, r.payment_status, r.payment_method, r.bp, r.weight_kg, r.temp_c, r.diagnosis
    ].map(cell).join(','))].join('\r\n');
  }

  function seedDemo(now = new Date()) {
    const [today] = localClock.format(now).split(' ');
    const nextDay = offset => {
      let d = dateOffset(today, offset);
      if (new Date(d + 'T12:00:00Z').getUTCDay() === 0) d = dateOffset(d, 1);
      return d;
    };
    const samples = [
      {
        name: 'Salma Ben Ali', phone: '55111222', date: dateOffset(today, -10), time: '09:30',
        status: 'completed', problem: 'Fatigue persistante et vertiges légers', fee_dt: 60, paid_dt: 60,
        payment_status: 'paid', payment_method: 'cash', diagnosis: 'Carence en fer modérée suspectée',
        treatment: 'Bilan NFS + ferritine prescrit, hydratation & repos', follow_up_date: nextDay(1),
        bp: '115/75', weight_kg: '61', temp_c: '36.8', notes: 'Bonne tolérance clinique.',
        allergies: 'Aucune allergie connue', history: 'Anémie légère en 2024', birth_year: '1991',
      },
      {
        name: 'Karim Mansouri', phone: '22333444', date: nextDay(0), time: '09:00',
        status: 'confirmed', problem: 'Suivi tension artérielle trimestriel', fee_dt: 60, paid_dt: 60,
        payment_status: 'paid', payment_method: 'card', bp: '130/82', weight_kg: '79',
        allergies: 'Pénicilline', history: 'HTA suivie depuis 2021', birth_year: '1972',
      },
      {
        name: 'Salma Ben Ali', phone: '55111222', date: nextDay(0), time: '10:30',
        status: 'pending', problem: 'Lecture des résultats sanguins (ferritine)', fee_dt: 60, paid_dt: 0,
        payment_status: 'unpaid', payment_method: '', prefer_earlier: 1,
      },
      {
        name: 'Meriem Gharbi', phone: '98555666', date: nextDay(0), time: '14:30',
        status: 'confirmed', problem: 'Douleurs cervicales depuis 4 jours', fee_dt: 60, paid_dt: 30,
        payment_status: 'partial', payment_method: 'cash', first_visit: 1,
        allergies: 'Aspirine', history: 'Migraines occasionnelles', birth_year: '1988',
      },
      {
        name: 'Youssef Trabelsi', phone: '50777888', date: nextDay(1), time: '11:00',
        status: 'pending', problem: 'Certificat médical sportif annuel', fee_dt: 50, paid_dt: 0,
        payment_status: 'unpaid', payment_method: '', first_visit: 1,
        allergies: '', history: 'Bon état général', birth_year: '1997',
      },
      {
        name: 'Amira Khelifi', phone: '29444333', date: nextDay(2), time: '15:00',
        status: 'confirmed', problem: 'Bilan préventif annuel et tension', fee_dt: 80, paid_dt: 0,
        payment_status: 'unpaid', payment_method: '', prefer_earlier: 1,
        allergies: 'Aucune', history: 'Thyroïde surveillée', birth_year: '1984',
      },
    ];
    let inserted = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const s of samples) {
        const exists = db.prepare('SELECT id FROM appointments WHERE date=? AND time=?').get(s.date, s.time);
        if (exists) continue;
        db.prepare(`
          INSERT INTO appointments (owner, ref_code, name, phone, date, time, status, problem, first_visit, prefer_earlier, fee_dt, paid_dt, payment_status, payment_method, paid_at, notes, diagnosis, treatment, follow_up_date, bp, weight_kg, temp_c)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        `).run(
          'demo-' + randomUUID(), makeRefCode(db), s.name, s.phone, s.date, s.time, s.status, s.problem,
          s.first_visit || 0, s.prefer_earlier || 0, s.fee_dt, s.paid_dt, s.payment_status, s.payment_method,
          s.paid_dt > 0 ? s.date : '', s.notes || '', s.diagnosis || '', s.treatment || '', s.follow_up_date || '',
          s.bp || '', s.weight_kg || '', s.temp_c || ''
        );
        if (s.allergies !== undefined || s.history !== undefined) {
          db.prepare(`
            INSERT INTO patients (phone, name, allergies, history, birth_year)
            VALUES (?,?,?,?,?)
            ON CONFLICT(phone) DO UPDATE SET name=excluded.name, allergies=excluded.allergies, history=excluded.history, birth_year=excluded.birth_year
          `).run(s.phone, s.name, s.allergies || '', s.history || '', s.birth_year || '');
        } else {
          upsertPatient.run(s.phone, s.name);
        }
        inserted++;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return inserted;
  }

  return {
    availability,
    save,
    lookup,
    cancel(key) {
      const owner = keyHash(key);
      const result = db.prepare("DELETE FROM appointments WHERE owner=? AND status='pending'").run(owner);
      if (!result.changes && find.get(owner)) throw new RequestError('confirmed', 409);
    },
    list() {
      return db.prepare('SELECT id, ref_code, date, time, name, phone, problem, status, fee_dt, paid_dt, payment_status FROM appointments ORDER BY date, time').all();
    },
    confirm(id) {
      return db.prepare("UPDATE appointments SET status='confirmed' WHERE id=? AND status='pending'").run(id).changes;
    },
    remove(id) {
      return db.prepare('DELETE FROM appointments WHERE id=?').run(id).changes;
    },
    staffOverview,
    staffCreate,
    staffUpdate,
    staffSavePatient,
    addBlocked,
    removeBlocked,
    exportCsv,
    seedDemo,
    close() { db.close(); },
  };
}
