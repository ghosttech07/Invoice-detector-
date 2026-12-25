// Sends the sample invoices to the live automation and checks the answers. Started by test-online.ps1, which asks for the login.
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.INVOICE_URL;
if (!base) { console.log('Give the address: .\\test-online.ps1 https://<your n8n address>/webhook/'); process.exit(1); }
const headers = { Authorization: 'Basic ' + Buffer.from(`${process.env.INVOICE_USER}:${process.env.INVOICE_PASS}`).toString('base64') };
const samples = path.join(__dirname, '../samples');
const expected = JSON.parse(fs.readFileSync(path.join(samples, 'expected.json')));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const get = (u) => fetch(base + u, { headers });

(async () => {
  const first = await get('invoice-approvals');
  if (first.status === 401) { console.log('The user name or password was not accepted. Run the test again.'); process.exit(1); }
  ok(first.status === 200, 'the approvals page opens with your login');
  let good;
  const send = async (e) => {
    const f = new FormData();
    f.append('file', new Blob([fs.readFileSync(path.join(samples, e.file))], { type: 'application/pdf' }), e.file);
    try {
      const r = await fetch(base + 'invoice', { method: 'POST', headers, body: f }), t = await r.text();
      let j = {}; try { j = JSON.parse(t); } catch { /* not JSON: shown below */ }
      if (e.file.startsWith('01')) good = j.invoice_id;
      const right = j.status === e.status && (!e.code || (j.issue_codes ?? '').split(', ').includes(e.code));
      ok(right, `${e.file}: ${j.status ?? 'HTTP ' + r.status} ${j.issue_codes ?? ''}${right ? '' : `\n     expected ${e.status} ${e.code ?? ''}\n     ${j.issues ?? t.slice(0, 200)}`}`);
    } catch (x) { ok(false, `${e.file}: ${x.message}`); }
  };
  // The duplicate and over-order samples need the first one saved. The rest go three at a time, within Gemini's free limit.
  const queue = [...expected];
  await send(queue.shift());
  await Promise.all([1, 2, 3].map(async () => { while (queue.length) await send(queue.shift()); }));
  const page = await (await get('invoice-approvals')).text();
  ok(good && page.includes(good), 'the invoices show on the page');
  const pdf = Buffer.from(await (await get('invoice-file?id=' + good)).arrayBuffer());
  ok(pdf.equals(fs.readFileSync(path.join(samples, '01_good.pdf'))), 'the original PDF opens unchanged');
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED');
  process.exitCode = fails ? 1 : 0;
})();
