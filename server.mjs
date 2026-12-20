import { createServer } from 'node:http';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openAppointments, RequestError } from './appointments.mjs';
const compress = promisify(gzip);

// An allowlist keeps SQLite, logs and office tools out of the public site.
const files = new Set([
  'index.html', 'cabinet.html', 'rendez-vous.html', 'agenda.html',
  'style.css', 'agenda.css', 'site.js', 'language.js', 'booking.js', 'calendar.js',
  'map.js', 'motion.js', 'clinic-status.js', 'agenda.js', 'favicon.svg', 'share.jpg',
  'web/01-hero.webp', 'web/01-hero-800.webp', 'web/01-hero-1280.webp', 'web/02-portrait-192.webp',
  'web/02-portrait.webp',
  'web/03-consultation.webp', 'web/03-consultation-160.webp', 'web/03-consultation-360.webp', 'web/03-consultation-640.webp', 'web/03-consultation-880.webp',
  'web/04-checkup-wide.webp', 'web/04-checkup-wide-640.webp', 'web/04-checkup-wide-880.webp',
  'web/05-clinic.webp', 'web/05-clinic-160.webp', 'web/05-clinic-360.webp', 'web/05-clinic-640.webp', 'web/05-clinic-1100.webp',
  'assets/fonts/manrope.woff2', 'assets/fonts/alexandria-arabic.woff2',
  'assets/fonts/hanken.woff2', 'assets/fonts/newsreader.woff2', 'assets/fonts/newsreader-italic.woff2',
  'assets/moments/moments.js', 'assets/moments/lib.js',
  'assets/moments/word-highlight/moment.js', 'assets/moments/word-highlight/moment.css',
  'assets/moments/pinned-chapters/moment.js', 'assets/moments/pinned-chapters/moment.css',
]);
const routes = new Map([
  ['/', 'index.html'],
  ['/accueil', 'index.html'],
  ['/cabinet', 'cabinet.html'],
  ['/cabinet/', 'cabinet.html'],
  ['/rendez-vous', 'rendez-vous.html'],
  ['/rendez-vous/', 'rendez-vous.html'],
  ['/agenda', 'agenda.html'],
  ['/agenda/', 'agenda.html'],
]);
const types = {
  '.js': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.jpg': 'image/jpeg',
};

const sha256 = v => createHash('sha256').update(String(v)).digest();

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function json(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

async function readBody(req, limit = 2048) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
    throw new RequestError('invalid', 415);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new RequestError('invalid', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError('invalid'); }
}

export function createApp({ file, clock = () => new Date(), staffPin = process.env.NESRYA_STAFF_PIN || '2468' } = {}) {
  const store = openAppointments(file);
  const secret = randomBytes(32);
  const expectedPinHash = sha256(staffPin);
  let failedLogins = [];
  let lookupAttempts = [];

  const signToken = () => {
    const exp = Date.now() + 12 * 3600 * 1000;
    const payload = String(exp);
    const sig = createHmac('sha256', secret).update(payload).digest('hex');
    return `${payload}.${sig}`;
  };

  const isStaff = req => {
    const token = parseCookies(req.headers.cookie).nesrya_staff;
    if (!token) return false;
    const [payload, sig] = token.split('.');
    if (!payload || !sig || !/^\d+$/.test(payload) || Number(payload) < Date.now()) return false;
    const expected = createHmac('sha256', secret).update(payload).digest('hex');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'");
    try {
      const host = req.headers.host ?? '';
      if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(host)) throw new RequestError('origin', 403);
      const path = req.url.split('?')[0];

      if (path.startsWith('/api/')) {
        if (req.headers.origin && req.headers.origin !== 'http://' + host) throw new RequestError('origin', 403);

        // Staff / Doctor Dashboard API (session-cookie protected)
        if (path.startsWith('/api/staff/')) {
          if (path === '/api/staff/session' && req.method === 'GET') {
            return json(res, 200, { authenticated: isStaff(req) });
          }
          if (path === '/api/staff/login' && req.method === 'POST') {
            const nowMs = Date.now();
            failedLogins = failedLogins.filter(t => nowMs - t < 60000);
            if (failedLogins.length >= 10) throw new RequestError('locked', 429);
            const data = await readBody(req, 512);
            const candidate = sha256(String(data?.pin ?? ''));
            if (!timingSafeEqual(candidate, expectedPinHash)) {
              failedLogins.push(nowMs);
              throw new RequestError('unauthorized', 401);
            }
            failedLogins = [];
            return json(res, 200, { authenticated: true }, {
              'Set-Cookie': `nesrya_staff=${signToken()}; HttpOnly; SameSite=Strict; Path=/api/staff`,
            });
          }
          if (path === '/api/staff/logout' && req.method === 'POST') {
            return json(res, 200, { authenticated: false }, {
              'Set-Cookie': 'nesrya_staff=; HttpOnly; SameSite=Strict; Path=/api/staff; Max-Age=0',
            });
          }
          if (!isStaff(req)) throw new RequestError('unauthorized', 401);

          if (path === '/api/staff/appointments' && req.method === 'GET') {
            return json(res, 200, store.staffOverview(clock()));
          }
          if (path === '/api/staff/appointments' && req.method === 'POST') {
            const data = await readBody(req, 8192);
            return json(res, 201, store.staffCreate(data));
          }
          const idMatch = /^\/api\/staff\/appointments\/(\d+)$/.exec(path);
          if (idMatch) {
            const id = Number(idMatch[1]);
            if (req.method === 'PATCH') {
              const data = await readBody(req, 16384);
              return json(res, 200, store.staffUpdate(id, data));
            }
            if (req.method === 'DELETE') {
              const removed = store.remove(id);
              if (!removed) throw new RequestError('missing', 404);
              return json(res, 200, { cancelled: true });
            }
            throw new RequestError('method', 405);
          }
          if (path === '/api/staff/patients' && req.method === 'PUT') {
            const data = await readBody(req, 8192);
            return json(res, 200, store.staffSavePatient(data));
          }
          if (path === '/api/staff/blocked') {
            if (req.method === 'POST') {
              const data = await readBody(req, 1024);
              return json(res, 200, { blocked: store.addBlocked(data) });
            }
            if (req.method === 'DELETE') {
              const data = await readBody(req, 512);
              return json(res, 200, { blocked: store.removeBlocked(data?.date) });
            }
            throw new RequestError('method', 405);
          }
          if (path === '/api/staff/export.csv' && req.method === 'GET') {
            const csv = store.exportCsv();
            res.writeHead(200, {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': 'attachment; filename="nesrya-agenda.csv"',
              'Cache-Control': 'no-store',
            });
            return res.end(csv);
          }
          if (path === '/api/staff/seed-demo' && req.method === 'POST') {
            return json(res, 200, { inserted: store.seedDemo(clock()) });
          }
          throw new RequestError('missing', 404);
        }

        // Public Patient Booking API
        const detailed = req.headers['x-client-format'] === 'v2';
        if (path === '/api/appointments/lookup') {
          if (req.method !== 'POST') throw new RequestError('method', 405);
          const nowMs = Date.now();
          lookupAttempts = lookupAttempts.filter(t => nowMs - t < 60000);
          if (lookupAttempts.length >= 12) throw new RequestError('locked', 429);
          lookupAttempts.push(nowMs);
          const data = await readBody(req, 512);
          return json(res, 200, store.lookup(data?.ref_code, data?.phone));
        }
        const key = req.headers['x-request-key'];
        if (key !== undefined && !/^[0-9a-f]{64}$/.test(key)) throw new RequestError('invalid');
        if (path === '/api/availability' && req.method === 'GET') {
          return json(res, 200, store.availability(key, clock(), detailed));
        }
        if (path !== '/api/appointments') throw new RequestError('missing', 404);
        if (!['POST', 'PUT', 'DELETE'].includes(req.method)) throw new RequestError('method', 405);
        if (!key) throw new RequestError('invalid');
        if (req.method === 'DELETE') {
          store.cancel(key);
          return json(res, 200, { cancelled: true });
        }
        const data = await readBody(req);
        const editing = req.method === 'PUT';
        return json(res, editing ? 200 : 201, store.save(key, data, editing, clock(), detailed));
      }

      const filename = routes.get(path) ?? path.slice(1);
      if (!files.has(filename)) throw new RequestError('missing', 404);
      if (!['GET', 'HEAD'].includes(req.method)) throw new RequestError('method', 405);
      const source = await readFile(new URL('./' + filename, import.meta.url));
      const ext = extname(filename);
      const textAsset = ['.js', '.css', '.html', '.svg'].includes(ext);
      const useGzip = textAsset && source.length > 1024 && (req.headers['accept-encoding'] || '')
        .split(',').some(value => /^gzip(?:\s*;\s*q=(?!0(?:\.0*)?$)[\d.]+)?$/i.test(value.trim()));
      const body = useGzip ? await compress(source) : source;
      res.writeHead(200, {
        'Content-Type': types[ext],
        'Content-Length': body.length,
        ...(useGzip ? { 'Content-Encoding': 'gzip' } : {}),
        ...(textAsset ? { Vary: 'Accept-Encoding' } : {}),
        'Cache-Control': ['.woff2', '.webp'].includes(ext) ? 'public, max-age=2592000' : 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (err) {
      if (err instanceof RequestError) return json(res, err.status, { error: err.message });
      if (err.code === 'ENOENT') return json(res, 404, { error: 'missing' });
      // Never include contact details or submitted fields in server logs.
      console.error('Request failed:', err.code || err.name);
      json(res, 500, { error: 'server' });
    }
  });
  server.on('close', () => store.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4173);
  const server = createApp();
  server.once('error', error => {
    if (error.code === 'EADDRINUSE') {
      console.error('Port ' + port + ' is in use. Check http://127.0.0.1:' + port + '/ or choose another PORT.');
    } else console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('Nesrya  http://127.0.0.1:' + server.address().port + '/');
    console.log('Agenda  http://127.0.0.1:' + server.address().port + '/agenda  (demo PIN: ' + (process.env.NESRYA_STAFF_PIN || '2468') + ')');
    console.log('Leave this window open while using the site. Press Ctrl+C to stop.');
  });
  for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => server.close());
}
