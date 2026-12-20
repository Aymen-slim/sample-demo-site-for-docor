// Run on the computer hosting the practice database, never in a browser.
import { openAppointments } from './appointments.mjs';

const [action = 'list', rawId] = process.argv.slice(2);
const id = Number(rawId);
const store = openAppointments();
try {
  if (action === 'list') {
    const rows = store.list();
    if (!rows.length) console.log('Aucune demande enregistrée.');
    else console.table(rows);
  } else if (['confirm', 'cancel'].includes(action) && Number.isSafeInteger(id) && id > 0) {
    const confirmed = action === 'confirm';
    const changed = confirmed ? store.confirm(id) : store.remove(id);
    if (changed) console.log(confirmed ? 'Rendez-vous confirmé.' : 'Demande supprimée et créneau libéré.');
    else { console.error('Aucune demande à modifier pour cet identifiant.'); process.exitCode = 1; }
  } else {
    console.error('Usage: node office.mjs [list | confirm ID | cancel ID]');
    process.exitCode = 1;
  }
} finally {
  store.close();
}
