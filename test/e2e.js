// Runs the real workflows in a throwaway n8n against a stand-in for Gemini. Usage: node test/e2e.js <emptyDir>
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const root = path.resolve(process.argv[2]), here = path.join(__dirname, '..');
const PORT = 5688, MOCK = 5689, base = `http://localhost:${PORT}/webhook/`;
const expected = JSON.parse(fs.readFileSync(path.join(here, 'samples/expected.json')));
const pdf = (f) => fs.readFileSync(path.join(here, 'samples', f));
const hash = (b) => crypto.createHash('sha256').update(b).digest('hex');
const byHash = Object.fromEntries(expected.map((e) => [hash(pdf(e.file)), e]));
let fails = 0; const calls = {};
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const mock = http.createServer((q, s) => {
  let d = ''; q.on('data', (c) => (d += c)); q.on('end', () => {
    const body = JSON.parse(d), e = byHash[hash(Buffer.from(body.input[0].data, 'base64'))];
    const n = (calls[e.file] = (calls[e.file] || 0) + 1);
    const send = (code, o) => { s.writeHead(code, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(o)); };
    if (new URL(q.url, 'http://x').searchParams.get('key') !== 'test-key') return send(403, { error: { message: 'bad key' } });
    if (body.store !== false || !body.response_format.schema.required.includes('total')) return send(400, { error: { message: 'bad body' } });
    if (e.file.startsWith('02') && n <= 3) return send(429, { error: { message: 'Resource exhausted' } }); // all 3 quick tries fail, the later try works
    if (e.file.startsWith('12')) return send(400, { error: { message: 'The document has no pages.' } });
    send(200, { status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: JSON.stringify(e.reading ?? { vendor: '', line_items: [] }) }] }] });
  });
}).listen(MOCK, '127.0.0.1');

const plain = globalThis.fetch;
const fetch = (u, o = {}) => plain(u, { ...o, headers: { ...o.headers, Authorization: 'Basic ' + Buffer.from('test:test-pass').toString('base64') } });
const post = async (file, type = 'application/pdf') => {
  const f = new FormData(); f.append('file', new Blob([pdf(file)], { type }), file);
  const r = await fetch(base + 'invoice', { method: 'POST', body: f });
  const t = await r.text(); try { return { code: r.status, ...JSON.parse(t) }; } catch { return { code: r.status, raw: t }; }
};
const decide = (o) => fetch(base + 'invoice-decision', { method: 'POST', redirect: 'manual', body: new URLSearchParams(o) });

(async () => {
  fs.mkdirSync(path.join(root, 'wf'), { recursive: true });
  spawnSync(process.execPath, [path.join(here, 'build.js'), path.join(root, 'wf'), `http://127.0.0.1:${MOCK}/v1beta/interactions`, '2', 'login'], { stdio: 'inherit' });
  const log = fs.openSync(path.join(root, 'n8n.log'), 'w');
  const app = spawn(process.execPath, [path.join(here, 'start.js')], { stdio: ['ignore', log, log],
    env: { ...process.env, INVOICE_ROOT: root, INVOICE_WORKFLOWS: path.join(root, 'wf'), INVOICE_TEST_KEY: 'test-key', INVOICE_TEST_LOGIN: 'test-pass', N8N_PORT: String(PORT), N8N_RUNNERS_BROKER_PORT: '5690' } });
  const stop = () => spawnSync('taskkill', ['/PID', String(app.pid), '/T', '/F']);
  try {
    let up = false;
    for (let i = 0; i < 240 && !up && app.exitCode === null; i++) { await sleep(1000); up = fs.existsSync(path.join(root, 'data/setup-done')); }
    console.log(`ready after ${Math.round(process.uptime())}s`);
    if (!up) throw new Error('n8n did not start, see n8n.log');
    const got = {};
    for (const e of expected) {
      const r = (got[e.file] = await post(e.file));
      const right = r.status === e.status && (!e.code || r.issue_codes.split(', ').includes(e.code));
      ok(right, `${e.file}: ${r.status} ${r.issue_codes ?? ''}${right ? '' : ' expected ' + e.status + ' ' + (e.code ?? '') + ' ' + JSON.stringify(r)}`);
    }
    ok(calls['02_good_other_layout.pdf'] === 4, 'rate limit: waited and tried again');
    const refused = await post('01_good.pdf', 'text/plain');
    ok(refused.code === 400, 'a file that is not a PDF is refused');
    for (const [m, u] of [['GET', 'invoice-approvals'], ['GET', 'invoice-file?id=x'], ['POST', 'invoice'], ['POST', 'invoice-decision']]) ok((await plain(base + u, { method: m })).status === 401, `${m} ${u} needs the login`);
    const a = got['01_good.pdf'].invoice_id, b = got['07_changed_bank.pdf'].invoice_id;
    ok((await decide({ id: b, decision: 'APPROVED', approver: 'Test', note: '' })).status === 400, 'flagged invoice needs a reason');
    const landed = async (r, query) => { const to = new URL(r.headers.get('location') ?? 'x:', r.url); return r.status === 303 && to.href.startsWith(base + 'invoice-approvals?' + query) && (await fetch(to)).status === 200; };
    ok(got['07_changed_bank.pdf'].risk === 'HIGH' && got['10_large.pdf'].risk === 'MEDIUM' && got['01_good.pdf'].risk === 'LOW', 'risk levels');
    ok((await decide({ id: b, decision: 'APPROVED', approver: 'Test', note: 'fine' })).status === 400, 'high risk cannot be approved without confirming');
    ok(await landed(await decide({ id: b, decision: 'APPROVED', approver: 'Test', note: 'Called them', confirmed: 'yes' }), 'saved=approved'), 'high risk can be approved after confirming');
    ok((await decide({ id: a, decision: 'APPROVED', approver: '', note: '' })).status === 400, 'approver name is required');
    ok(await landed(await decide({ id: a, decision: 'APPROVED', approver: 'Asha <script>x</script>', note: '' }), 'saved=approved'), 'clean invoice can be approved, and the page comes back');
    ok((await decide({ id: a, decision: 'REJECTED', approver: 'Test', note: 'x' })).status === 400, 'a decision cannot be changed afterwards');
    ok((await decide({ id: 'nope', decision: 'APPROVED', approver: 'Test', note: 'x' })).status === 400, 'unknown invoice is refused');
    const form = new FormData(); form.append('file', new Blob([pdf('04_wrong_total.pdf')], { type: 'application/pdf' }), 'x.pdf');
    ok(await landed(await fetch(base + 'invoice', { method: 'POST', redirect: 'manual', headers: { Accept: 'text/html' }, body: form }), 'added='), 'upload from the page returns to the page');
    const page = await (await fetch(base + 'invoice-approvals')).text();
    ok(page.includes('17 waiting') && page.includes('Do not approve yet') && page.includes('Asha') && !page.includes('<script>x'), 'page shows the decision and escapes text');
    const f = await fetch(base + 'invoice-file?id=' + a);
    ok(hash(Buffer.from(await f.arrayBuffer())) === hash(pdf('01_good.pdf')), 'the original PDF opens unchanged');
    ok((await fetch(base + 'invoice-file?id=../../x')).status === 404, 'made-up file ids are refused');
  } catch (e) { ok(false, String(e.message)); }
  if (process.argv[3] === '--keep') { console.log('left running, pid', app.pid); return; }
  stop(); mock.close();
  console.log(`took ${Math.round(process.uptime())}s`);
  console.log(fails ? `${fails} FAILED` : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})();
