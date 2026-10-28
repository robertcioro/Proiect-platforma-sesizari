// Pornește aplicațiile exact ca pentru testele în browser (porturile 4000–4002, baza sesizo_test)
// și le lasă pornite, pentru scanarea de securitate ZAP din CI. Se oprește cu Ctrl+C.
//   pnpm --filter @sesizo/e2e serve
import { spawn, type ChildProcess } from 'node:child_process';
import config from './playwright.config.ts';

const servers = [config.webServer ?? []].flat();
const children: ChildProcess[] = [];

for (const s of servers) {
  children.push(
    spawn(s.command, {
      cwd: new URL(`${s.cwd ?? '.'}/`, import.meta.url),
      env: { ...process.env, ...s.env },
      shell: true,
      stdio: 'inherit',
    }),
  );
}

const stop = () => {
  for (const c of children) c.kill('SIGTERM');
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

// Așteaptă până răspund toate (compilarea durează câteva minute).
const deadline = Date.now() + 10 * 60_000;
for (const s of servers) {
  for (;;) {
    const ok = await fetch(s.url!)
      .then((r) => r.status < 500)
      .catch(() => false);
    if (ok) break;
    if (Date.now() > deadline) {
      console.error(`Nu a pornit: ${s.url}`);
      stop();
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}
console.log('Aplicațiile sunt pornite.');
