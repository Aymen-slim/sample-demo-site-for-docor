import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server.mjs';

const PAGES = ['', 'cabinet.html', 'rendez-vous.html', 'agenda.html'];
const CLEAN_ROUTES = ['cabinet', 'rendez-vous', 'accueil', 'agenda'];

async function localSite(t) {
  const server = createApp({ file: ':memory:', staffPin: '9999', clock: () => new Date('2026-12-21T07:00Z') });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  return (path, init) => fetch(origin + '/' + path, init);
}

test('all pages have unique ids, valid anchors and aria targets, and booking has clean fields', async t => {
  const request = await localSite(t);
  for (const pagePath of PAGES) {
    const res = await request(pagePath);
    assert.equal(res.status, 200, pagePath || '/');
    const html = await res.text();
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(match => match[1]);
    assert.equal(new Set(ids).size, ids.length, `duplicate id on ${pagePath || '/'}`);
    for (const [, ref] of html.matchAll(/(?:href="#|data-dialog="|aria-controls="|aria-labelledby="|aria-describedby="|for=")([^"]+)"/g)) {
      for (const id of ref.split(' ')) {
        assert.ok(ids.includes(id), `missing target #${id} on ${pagePath || '/'}`);
      }
    }
    if (pagePath === 'rendez-vous.html') {
      const form = html.match(/<form id="booking-form"[^>]*>([\s\S]+?)<\/form>/)[1];
      const names = [...form.matchAll(/ name="([^"]+)"/g)].map(match => match[1]);
      assert.deepEqual(names, ['date', 'time', 'name', 'phone', 'problem', 'first_visit', 'prefer_earlier']);
    }
  }
  for (const route of CLEAN_ROUTES) {
    const res = await request(route);
    assert.equal(res.status, 200, route);
  }
});

test('all packaged images, styles, fonts, scripts and social preview are served cleanly', async t => {
  const request = await localSite(t);
  const paths = new Set([
    'share.jpg', 'calendar.js', 'booking.js', 'agenda.js', 'agenda.css',
    'assets/moments/moments.js', 'assets/moments/lib.js',
    'assets/moments/word-highlight/moment.js',
    'assets/moments/pinned-chapters/moment.js', 'assets/moments/pinned-chapters/moment.css',
    'assets/fonts/manrope.woff2', 'assets/fonts/hanken.woff2', 'assets/fonts/alexandria-arabic.woff2',
  ]);
  for (const pagePath of PAGES) {
    const page = await request(pagePath, { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(page.headers.get('Content-Encoding'), 'gzip', pagePath || '/');
    const html = await page.text();
    for (const [, path] of html.matchAll(/(?:src|href)="(?!#|https?:|tel:|mailto:)([^"?]+)(?:\?[^"]*)?"/g)) {
      if (!path.startsWith('/api/')) paths.add(path);
    }
    for (const [, group] of html.matchAll(/srcset="([^"]+)"/g)) {
      for (const entry of group.split(', ')) paths.add(entry.split(' ')[0]);
    }
  }
  for (const path of paths) {
    const asset = await request(path, { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } });
    assert.equal(asset.status, 200, path);
    assert.ok(Number(asset.headers.get('Content-Length')) > 0, path);
    assert.equal(asset.headers.get('Content-Encoding'), null, path);
  }
  assert.equal((await request('', { headers: { 'Accept-Encoding': 'gzip;q=0' } })).headers.get('Content-Encoding'), null);
});

test('v2 booking returns ref_code, lookup restores securely, and staff blocks/vitals/CSV work', async t => {
  const request = await localSite(t);
  const key = 'c'.repeat(64);
  // Book with v2 header
  const created = await request('api/appointments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Request-Key': key, 'X-Client-Format': 'v2' },
    body: JSON.stringify({ name: 'Nadia Test', phone: '55112233', date: '2026-12-21', time: '09:00', problem: 'Toux', first_visit: true, prefer_earlier: true }),
  });
  assert.equal(created.status, 201);
  const receipt = await created.json();
  assert.match(receipt.ref_code, /^NSR-\d{4,5}$/);
  assert.equal(receipt.name, 'Nadia Test');
  assert.equal(receipt.first_visit, true);

  // Lookup rejects wrong phone
  assert.equal((await request('api/appointments/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref_code: receipt.ref_code, phone: '99999999' }),
  })).status, 404);

  // Lookup succeeds with matching code + phone
  const found = await request('api/appointments/lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref_code: receipt.ref_code, phone: '55112233' }),
  });
  assert.equal(found.status, 200);
  const lookupData = await found.json();
  assert.equal(lookupData.appointment.ref_code, receipt.ref_code);
  assert.ok(lookupData.requestKey);

  // Staff auth, blocked dates, vitals & CSV export
  assert.equal((await request('api/staff/export.csv')).status, 401);
  const login = await request('api/staff/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '9999' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];

  // Block 2026-12-22 morning -> AM slots disappear from availability, PM stays
  const blk = await request('api/staff/blocked', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: '2026-12-22', period: 'am', reason: 'Congrès' }),
  });
  assert.equal(blk.status, 200);
  const avail = await (await request('api/availability')).json();
  assert.ok(!avail.slots['2026-12-22'].includes('09:00'));
  assert.ok(avail.slots['2026-12-22'].includes('14:00'));

  // Save vitals & export CSV
  const overview = await (await request('api/staff/appointments', { headers: { Cookie: cookie } })).json();
  const id = overview.appointments[0].id;
  const upd = await request('api/staff/appointments/' + id, {
    method: 'PATCH',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bp: '120/80', weight_kg: '64', temp_c: '36.9', payment_status: 'paid', payment_method: 'card', fee_dt: 60 }),
  });
  assert.equal(upd.status, 200);
  const csvRes = await request('api/staff/export.csv', { headers: { Cookie: cookie } });
  assert.equal(csvRes.status, 200);
  const csv = await csvRes.text();
  assert.match(csv, /Nadia Test/);
  assert.match(csv, /120\/80/);
});
