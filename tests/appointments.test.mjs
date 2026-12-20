import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { createApp } from '../server.mjs';
import { clinic, schedule, openAppointments, validateRequest } from '../appointments.mjs';

const mon = '2026-12-21';
const clock = () => new Date(mon + 'T07:00Z');  // 08:00 Tunis
const visitorA = 'a'.repeat(64), visitorB = 'b'.repeat(64);
const example = {name: 'Test Démo', phone: '00 000 000', date: mon, time: '09:00'};

async function fixture(t, file = ':memory:') {
  const app = createApp({file,clock});
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise(resolve => app.close(resolve)));
  const url = 'http://127.0.0.1:' + app.address().port;
  const request = (method, key, data, path, headers = {}) => {
    const target = path ?? (method === 'GET' ? '/api/availability' : '/api/appointments');
    return fetch(url + target, {
      method,
      headers: {
        ...(key ? {'X-Request-Key':key} : {}),
        ...(data ? {'Content-Type':'application/json'} : {}),
        ...headers,
      },
      body: data && JSON.stringify(data),
    });
  };
  return {url, request, calendar: async key => (await request('GET',key)).json()};
}

test('schedule respects the local clock, booking window, lunch and weekend', () => {
  const {today, lastDay, slots} = schedule(clock());
  assert.equal(today, mon);
  assert.equal(lastDay, '2027-02-18');
  assert.equal(slots[mon].length, 14);
  assert.equal(slots[mon].at(0),'09:00');
  assert.equal(slots[mon].at(-1),'17:00');
  assert.equal(slots[mon][6],'12:00');
  assert.equal(slots[mon][7],'14:00');
  assert.equal(slots['2026-12-26'].at(-1),'12:00');
  assert.equal(slots['2026-12-27'], undefined);
  assert.equal(slots['2027-02-19'], undefined);
  assert.equal(schedule(new Date(mon + 'T23:00Z')).today, '2026-12-22');
  assert.equal(schedule(new Date(mon + 'T07:30Z')).slots[mon][0], '09:00');
  assert.equal(schedule(new Date(mon + 'T07:30:01Z')).slots[mon][0], '09:30');
  assert.equal(schedule(new Date(mon + 'T15:31Z')).slots[mon], undefined);
});

test('individual date overrides open or close the office', () => {
  const overrides = clinic.exceptions;
  try {
    clinic.exceptions = { [mon]:[], '2026-12-27':[['10:00','11:15']] };
    const {slots} = schedule(clock());
    assert.equal(slots[mon], undefined);
    assert.deepEqual(slots['2026-12-27'], ['10:00', '10:30']);
  } finally {clinic.exceptions = overrides;}
});

test('only four fields, including names and phone numbers in Arabic', () => {
  assert.deepEqual(validateRequest({...example, name:'  آية   بن سالم ',phone:'+٢١٦ ٠٠ ٠٠٠ ٠٠٠'}),
    {...example,name:'آية بن سالم',phone:'+21600000000'});
  assert.equal(validateRequest({...example, name:'J. D’Amour',phone:'00216 00 000 000'}).phone,'+21600000000');
  assert.equal(validateRequest({...example,phone:'216 00 000 000'}).phone,'+21600000000');
  assert.equal(validateRequest({...example,phone:'+33 1 23 45 67 89'}).phone,'+33123456789');
  for (const patch of [{name:' '},{name:'A-'},{name:'2Test'},{name:'Z'.repeat(81)},
    {phone:'999'},{phone:'test'},{phone:'+216 12345'},{date:'invalid'},{time:'25:30'},{email:''}]) {
    assert.throws(()=>validateRequest({...example,...patch}));
  }
});

test('simultaneous requests reserve a time once and return only appointment details', async t => {
  const {request,calendar} = await fixture(t);
  const keys = [visitorA,visitorB];
  const pair = await Promise.all(keys.map(k => request('POST',k,example)));
  const winner = pair.findIndex(r => r.status === 201);
  assert.ok(winner >= 0);
  assert.equal(pair[1-winner].status,409);
  assert.deepEqual(await pair[1-winner].json(),{error:'occupied'});
  const receipt = {date:mon,time:'09:00',status:'pending'};
  assert.deepEqual(await pair[winner].json(), receipt);
  assert.deepEqual((await calendar(keys[winner])).current,receipt);
  const publicCalendar = await calendar();
  assert.equal(publicCalendar.current,null);
  assert.ok(!publicCalendar.slots[mon].includes('09:00'));
  assert.ok(!(await calendar(keys[1-winner])).slots[mon].includes('09:00'));
  assert.ok((await calendar(keys[winner])).slots[mon].includes('09:00'));
  assert.doesNotMatch(JSON.stringify(publicCalendar), /Test Démo|00000000|owner/);
});

test('retry, atomic rescheduling and cancellation leave the correct slots free', async t => {
  const {request, calendar} = await fixture(t);
  const later = {...example,time:'09:30'};
  assert.equal((await request('POST',visitorA,example)).status,201);
  assert.equal((await request('POST',visitorA,example)).status,201);
  assert.equal((await request('POST',visitorA,later)).status,409);
  assert.equal((await request('PUT',visitorB,example)).status,404);
  assert.equal((await request('POST',visitorB,later)).status,201);
  assert.equal((await request('PUT',visitorA,later)).status,409);
  assert.equal((await calendar(visitorA)).current.time,'09:00');
  assert.equal((await request('PUT',visitorA,{...example,time:'10:00'})).status,200);
  assert.equal((await calendar(visitorA)).current.time,'10:00');
  const slots = (await calendar()).slots[mon];
  assert.ok(slots.includes('09:00') && !slots.includes('10:00') && !slots.includes('09:30'));
  for (let i=0;i<2;i++) assert.equal((await request('DELETE',visitorA)).status,200);
  assert.equal((await calendar(visitorA)).current,null);
  assert.ok((await calendar()).slots[mon].includes('10:00'));
  assert.equal((await calendar(visitorB)).current.time,'09:30');
});

test('invalid requests do not reserve a time', async t => {
  const {request,calendar} = await fixture(t);
  for (const patch of [{date:'2026-12-27'},{date:'2026-02-31'},{date:'2026-12-20'},{date:'2027-05-21'},
    {time:'09:05'},{time:'13:00'},{time:'17:30'},{phone:'2'},{name:'Hi\nbye'},{other:1}]) {
    assert.equal((await request('POST',visitorA,{...example,...patch})).status,400);
  }
  assert.equal((await request('POST',visitorA,{...example,name:'X'.repeat(2048)})).status,413);
  assert.equal((await request('POST',visitorA,example,null,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await request('POST',null,example)).status,400);
  assert.equal((await request('POST','incorrect',example)).status,400);
  assert.equal((await calendar(visitorA)).current,null);
});

test('API is same origin, the private store and maintenance commands are not downloadable', async t => {
  const {url,request} = await fixture(t);
  assert.equal((await fetch(url)).status,200);
  assert.equal((await request('GET',null,null,'/api/appointments')).status,405);
  assert.equal((await request('POST',visitorA,example,null,{Origin:'https://example.org'})).status,403);
  assert.equal((await request('GET')).headers.get('Cache-Control'),'no-store');
  for (const path of ['/clinic.json','/office.mjs','/server.mjs','/private/appointments.sqlite','/api/list','/.env']) {
    assert.equal((await fetch(url + path)).status,404);
  }
});

test('reopening the database preserves requests, confirmation locks them, office removal frees the time', t => {
  const dir = mkdtempSync(join(tmpdir(),'nesrya-'));
  const path = join(dir,'local.sqlite');
  let store = openAppointments(path);
  t.after(() => { store.close(); unlinkSync(path); rmdirSync(dir); });
  store.save(visitorA,example,false,clock());
  store.close();
  store = openAppointments(path);
  const [row] = store.list();
  assert.equal(row.phone,'00000000');
  assert.equal(row.name,example.name);
  assert.equal(row.status,'pending');
  assert.equal(store.confirm(row.id),1);
  assert.equal(store.availability(visitorA,clock()).current.status,'confirmed');
  assert.throws(()=>store.cancel(visitorA),/confirmed/);
  assert.throws(()=>store.save(visitorA,{...example,time:'11:30'},true,clock()),/confirmed/);
  assert.equal(store.remove(row.id),1);
  assert.deepEqual(store.list(),[]);
  assert.ok(store.availability(null,clock()).slots[mon].includes(example.time));
});
