// Starts n8n on this PC only. The first run also loads the workflows and creates the tables.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = process.env.INVOICE_ROOT || __dirname;
const flows = process.env.INVOICE_WORKFLOWS || path.join(__dirname, 'workflows');
const port = process.env.N8N_PORT || '5678';
const ready = path.join(root, 'data', 'setup-done');
fs.mkdirSync(path.join(root, 'data'), { recursive: true });

const env = { ...process.env,
  N8N_USER_FOLDER: path.join(root, 'data'), N8N_PORT: port, N8N_HOST: 'localhost',
  N8N_LISTEN_ADDRESS: '127.0.0.1',             // not reachable from other computers
  N8N_CONCURRENCY_PRODUCTION_LIMIT: '1',       // one at a time, so duplicates cannot slip past each other
  N8N_DIAGNOSTICS_ENABLED: 'false', N8N_PERSONALIZATION_ENABLED: 'false',
};
const n8n = path.join(process.env.APPDATA || '', 'npm', 'node_modules', 'n8n', 'bin', 'n8n');
if (!fs.existsSync(n8n)) { console.error('n8n is not installed. Run: npm install -g n8n@2.50.20'); process.exit(1); }
const run = (...args) => {
  const r = spawnSync(process.execPath, [n8n, ...args], { cwd: root, env, encoding: 'utf8' });
  if (r.status !== 0) { console.error(`Setup failed at "n8n ${args[0]}":\n${r.stdout}\n${r.stderr}`); process.exit(1); }
  return r.stdout;
};

const firstRun = !fs.existsSync(ready);
if (firstRun) {
  console.log('First run: loading the workflows. This takes a minute or two.');
  // An empty slot for the Gemini key. You type the key into n8n, which stores it encrypted.
  const slot = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'inv-')), 'slot.json');
  fs.writeFileSync(slot, JSON.stringify([{ id: 'geminiApiKey0001', name: 'Gemini API key', type: 'googlePalmApi',
    data: { host: 'https://generativelanguage.googleapis.com', apiKey: process.env.INVOICE_TEST_KEY || '' } },
    ...(process.env.INVOICE_TEST_LOGIN ? [{ id: 'approvalsLogin01', name: 'Approvals login', type: 'httpBasicAuth', data: { user: 'test', password: process.env.INVOICE_TEST_LOGIN } }] : [])]));
  run('import:credentials', `--input=${slot}`);
  fs.unlinkSync(slot);
  run('import:workflow', '--separate', `--input=${flows}`);
  for (const id of ['invoiceSetup0001', 'invoiceIntake001', 'invoiceApprove01']) run('publish:workflow', `--id=${id}`);
}
const child = spawn(process.execPath, [n8n, 'start'], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (c) => process.exit(c ?? 0));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => child.kill(s));

(async () => {
  const url = `http://localhost:${port}/webhook/`;
  const status = (p, o) => fetch(url + p, o).then((r) => r.status, () => 0);
  if (firstRun) {
    let code = 0, missing = 0;
    for (let i = 0; i < 120 && code !== 200 && missing < 60; i++) { await new Promise((r) => setTimeout(r, 1000)); code = await status('invoice-setup', { method: 'POST' }); if (code >= 400) missing++; }
    if (code !== 200) { console.error(`Creating the tables failed (${code}). Close this window and start again.`); child.kill(); return; }
    fs.writeFileSync(ready, new Date().toISOString());
  } else {
    for (let i = 0; i < 120 && (await status('invoice-approvals')) !== 200; i++) await new Promise((r) => setTimeout(r, 1000));
  }
  console.log(`\nReady.\nn8n editor:     http://localhost:${port}\nApprovals page: http://localhost:${port}/webhook/invoice-approvals\nClose this window to stop.`);
})();
