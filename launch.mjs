import { spawn } from 'node:child_process';
import { createApp } from './server.mjs';

const url = 'http://127.0.0.1:4173/';
const launch = () => {
  console.log('Nesrya   ' + url);
  if (process.platform === 'win32') {
    spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' }).unref();
  }
};
const server = createApp();
server.on('error', async err => {
  if (err.code !== 'EADDRINUSE') throw err;
  const response = await fetch(url + 'api/availability').catch(() => null);
  if (response?.ok && (await response.json().catch(() => null))?.slots) launch();
  else { console.error('Port 4173 indisponible.'); process.exitCode = 1; }
});
server.listen(4173, '127.0.0.1', () => {
  console.log('Gardez cette fenêtre ouverte. Pour arrêter le serveur, appuyez sur Ctrl+C.');
  launch();
});
