# Nesrya

A three-page website for a fictional family medicine practice in Les Berges du Lac 1, Tunis. The French, Arabic (RTL) and English versions share one local SQLite appointment calendar. The photographs are AI-generated; replace all placeholder details before public use.

## Pages

| Page | Route | Purpose |
| --- | --- | --- |
| `index.html` | `/` | White & light-blue homepage with live next-4-slots quick-book widget, interactive Care Explorer tabs, biography, pinned patient journey, indicative fees, pauseable Google Business reviews marquee, FAQ & WhatsApp bubble |
| `cabinet.html` | `/cabinet` | Interactive offline-safe SVG map of Les Berges du Lac 1, phone/WhatsApp/email, live Tunis opening status, access info & gallery |
| `rendez-vous.html` | `/rendez-vous` | Fast 2-step booking (`Date & créneau` → `Coordonnées`) with 7-day quick strip, morning/afternoon filter, `#NSR-XXXX` booking code, "Déjà réservé ?" lookup, countdown badge, Google Calendar + `.ics` export & WhatsApp link |
| `agenda.html` | `/agenda` | Staff-only practice dashboard (`Semaine` / `Jour` / `Mois` / `Liste` / `Patients`), one-click Confirm/Paid actions, `Congés & fermetures` date blocker, vitals (BP/weight/temp), printable visit summary/prescription & fee receipt, payment breakdown & CSV export |

## Open the website

1. Requires Node.js 22.13 or newer with zero npm dependencies.
2. On Windows, double-click **Ouvrir Nesrya.cmd** (or **Ouvrir Agenda.cmd** for the doctor/reception dashboard) or run `node server.mjs` from the project folder and open `http://127.0.0.1:4173/`.
3. Press `Ctrl+C` in the terminal to stop the server.

## Practice Agenda (`/agenda`)

- Default local demo PIN: **`2468`** (override with environment variable `NESRYA_STAFF_PIN`).
- Protected by timing-safe verification and an HMAC-signed `HttpOnly; SameSite=Strict` session cookie; public `/api/availability` never exposes other patients' names, problems, payments, or medical notes.
- Supports **Semaine**, **Jour**, **Mois**, **Liste**, and **Patients** views, **Congés & fermetures** (connected live to public booking availability), clinical vitals (`TA`, `poids`, `température`), printable prescriptions/receipts, CSV export (`/api/staff/export.csv`), and a mobile sticky bottom navigation bar.
- Click **Charger des exemples fictifs** when the calendar is empty to populate 6 realistic fictional Tunisian appointments and medical records.

## Try an appointment

Open **Rendez-vous** (`/rendez-vous`), or click any live slot pill directly on the homepage. Use fictional details such as **Essai Local** and **00 000 000**, pick a date and slot from the 7-day strip or inline calendar, and submit once. You immediately receive a `#NSR-XXXX` reference code, personal mini-calendar, countdown badge, Google Calendar link, `.ics` download, and WhatsApp button, and you can retrieve your booking anytime via **« Déjà réservé ? »** with your code + phone number.

## View or confirm a request

| Action | Command |
| --- | --- |
| List requests in order | `node office.mjs list` |
| Confirm request 3 | `node office.mjs confirm 3` |
| Delete request 3 and release its time | `node office.mjs cancel 3` |
| Run automated tests on disposable data | `npm test` |

## Customize details

- **Schedule:** `clinic.json` (`Africa/Tunis`, 30-minute visits, 30-minute notice, 60-day window, `exceptions` overrides).
- **French copy & metadata:** `index.html`, `cabinet.html`, `rendez-vous.html`.
- **Translations (FR / EN / AR):** `language.js`.
- **Map landmarks & directions URL:** `cabinet.html` (`#clinic-map-svg`, Google Maps/OSM links) and `map.js`.
- **Visual design tokens & motion:** `style.css`, `agenda.css`, `motion.js`, `clinic-status.js`.
- **Fonts (bundled locally):** `Manrope`, `Hanken Grotesk`, and `Alexandria` (Arabic) in `assets/fonts/` with OFL licenses.
- **Scroll moments:** `assets/moments/word-highlight/` and `assets/moments/pinned-chapters/`.

## Scope and data

This is a local demo listening on `127.0.0.1` only. Data is saved to `private/appointments.sqlite` (keep `private/` excluded from public deployments and archives). The strict `default-src 'self'` CSP remains active with zero external CDN requests or trackers.

Before public launch, replace **Dr Inès Ben Salem**, **Nesrya**, the address (`14 Rue du Lac Windermere`), phone numbers (`+216 71 000 000`, `+216 98 000 000`), email (`bonjour@nesrya-demo.tn`), credentials, opening hours, map links, and photographs with verified clinic details.
