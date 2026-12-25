// Draws the approvals page. Everything that comes from an invoice is escaped before it reaches the page.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const num = (v, cur) => Number(v || 0).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (v, cur) => (cur === 'INR' ? '₹' : esc(cur) + ' ') + num(v, cur);

// code: [short name, what to do, where it is on the bill, serious]. The order is the order of importance.
const FINDINGS = {
  BANK_CHANGED: ['Bank account changed', 'Call the vendor on a number you already had, not one from this invoice.', 'bank', 1],
  LOOKALIKE_VENDOR: ['Name imitates a vendor', 'Compare the name letter by letter. Reject it unless you know this company.', 'vendor', 1],
  BANK_SHARED: ['Account of another vendor', 'Two companies should not share an account. Ask the vendor for a cancelled cheque.', 'bank', 1],
  DUPLICATE: ['Possible duplicate', 'Look for the earlier invoice. Reject this one if it is the same bill.', 'number', 1],
  GST_MISMATCH: ['Different GSTIN on file', 'Check the GSTIN on the government GST portal before you decide.', 'gstin', 1],
  GST_INVALID: ['GSTIN is not real', 'Search for the vendor on the GST portal and ask for a corrected invoice.', 'gstin', 1],
  WRONG_BUYER: ['Made out to someone else', 'Reject it and ask for an invoice in your company name.', 'buyer', 1],
  HIDDEN_ORDERS: ['Tries to trick the software', 'Open the PDF and read all of it. Honest invoices do not do this.', '', 1],
  EDITED_FILE: ['PDF was edited', 'Ask the vendor to send the original from their billing software.', '', 1],
  SPLIT_BILL: ['Possible split bill', 'Look at this vendor\'s other recent invoices together.', 'total', 1],
  SAME_AMOUNT: ['Same amount billed again', 'Compare it with the earlier invoice before you approve.', 'total'],
  UNKNOWN_VENDOR: ['Vendor not on file', 'Confirm who ordered this. Add the vendor to your list before paying.', 'vendor'],
  AI_FAILED: ['Could not be read', 'Open the PDF. If it does not open, reject it and ask for a new copy.'],
  UNREADABLE: ['No readable text', 'Open the PDF and check every detail yourself.'],
  AI_MISMATCH: ['Reading does not match the PDF', 'Trust the PDF, not the values on this page.', 'total'],
  TOTAL_MISMATCH: ['Total does not add up', 'Ask the vendor for a corrected invoice.', 'total'],
  LINE_MISMATCH: ['A line does not add up', 'Ask the vendor for a corrected invoice.', 'lines'],
  GST_SPLIT: ['GST does not add up', 'Ask for a corrected invoice, or you may not be able to claim the tax back.', 'tax'],
  GST_RATE: ['Tax is too high', 'Check the GST rate for these goods or services.', 'tax'],
  GST_MISSING: ['GST charged without a GSTIN', 'Only a registered vendor may charge GST. Ask for the GSTIN.', 'gstin'],
  IFSC_INVALID: ['IFSC code is wrong', 'Confirm the bank details with the vendor.', 'bank'],
  PO_NOT_FOUND: ['Order not found', 'Ask the person who ordered it for the right order number.', 'po'],
  PO_WRONG_VENDOR: ['Order belongs to another vendor', 'Ask the person who ordered it.', 'po'],
  OVER_PO: ['More than the order allows', 'Ask the person who ordered it whether the extra was agreed.', 'total'],
  CURRENCY_MISMATCH: ['Not the currency of the order', 'Check which currency was agreed.', 'total'],
  UNUSUAL_AMOUNT: ['Unusually large for this vendor', 'Confirm that these goods or services arrived.', 'total'],
  MISSING_FIELD: ['Details missing', 'Look for them in the PDF, or ask for a complete invoice.'],
  BAD_DATE: ['Problem with the date', 'Check the date in the PDF.', 'date'],
  SENIOR_VALUE: ['Needs a senior decision', 'Pass this to the person who may approve amounts this large.', 'total'],
  HIGH_VALUE: ['Large invoice', 'Large is not wrong. Compare it with the order and the delivery.', 'total'],
  FOREIGN_CURRENCY: ['Foreign currency', 'Check the exchange rate and the agreed price.', 'total'],
};

function readRow(r) {
  let d = {}; try { d = JSON.parse(r.details || '{}'); } catch (e) { d = {}; }
  const found = {};
  for (const l of String(r.issues ?? '').split('\n').filter(Boolean)) { const m = l.match(/^([A-Z_]+)\|(.*)$/); if (m) (found[m[1]] ??= []).push(m[2]); }
  const codes = Object.keys(FINDINGS).filter((c) => found[c]);
  const has = (...c) => c.some((x) => found[x]), read = !has('AI_FAILED'), named = r.vendor && !has('UNKNOWN_VENDOR', 'LOOKALIKE_VENDOR'), total = Number(r.total) > 0;
  // A check that could not run is never shown as passed.
  const checks = [
    ['Reading matches the PDF', ['UNREADABLE', 'AI_FAILED', 'AI_MISMATCH'], true],
    ['Nothing hidden in the PDF', ['HIDDEN_ORDERS'], !has('UNREADABLE')],
    ['No sign of editing', ['EDITED_FILE'], !has('UNREADABLE')],
    ['All details are present', ['MISSING_FIELD'], read],
    ['Vendor is on file', ['UNKNOWN_VENDOR', 'LOOKALIKE_VENDOR'], r.vendor],
    ['Bank account is right', ['BANK_CHANGED', 'BANK_SHARED', 'IFSC_INVALID'], named && r.bank_account],
    ['GSTIN is real and on file', ['GST_INVALID', 'GST_MISMATCH', 'GST_MISSING'], named && d.gstin],
    ['Made out to your company', ['WRONG_BUYER'], false],
    ['Purchase order matches', ['PO_NOT_FOUND', 'PO_WRONG_VENDOR', 'CURRENCY_MISMATCH'], r.po_number && r.vendor && d.po_used !== false],
    ['Within the order amount', ['OVER_PO'], r.po_number && total && !has('PO_NOT_FOUND') && d.po_used !== false],
    ['Not received before', ['DUPLICATE', 'SAME_AMOUNT', 'SPLIT_BILL'], r.vendor && r.invoice_number],
    ['Amounts add up', ['TOTAL_MISMATCH', 'LINE_MISMATCH'], read && total && !(found.MISSING_FIELD ?? []).some((t) => /subtotal|tax|total|line/i.test(t))],
    ['GST adds up', ['GST_SPLIT', 'GST_RATE'], read && total && r.currency === 'INR'],
    ['Date is valid', ['BAD_DATE'], r.invoice_date],
    ['Amount is usual', ['SENIOR_VALUE', 'HIGH_VALUE', 'UNUSUAL_AMOUNT', 'FOREIGN_CURRENCY'], total],
  ].filter(([label, c]) => label !== 'Made out to your company' || has(...c)).map(([label, c, ran]) => ({ label, state: has(...c) ? 'fail' : ran ? 'pass' : 'skip' }));
  const risk = codes.some((c) => FINDINGS[c][3]) || r.risk === 'HIGH' ? 'high' : codes.length ? 'medium' : 'low';
  return { r, d, found, codes, checks, risk, open: r.status === 'NEEDS_REVIEW' || r.status === 'READY_FOR_APPROVAL' };
}

const svg = (p) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const ICON = {
  high: svg('<path d="M12 3.5 2.8 19.5h18.4zM12 10v4M12 16.8v.1"/>'), medium: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4.5M12 15.8v.1"/>'), low: svg('<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>'),
  pass: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'), skip: svg('<path d="M6 12h12"/>'), file: svg('<path d="M14 3H6v18h12V7zM14 3v4h4"/>'), add: svg('<path d="M12 5v14M5 12h14"/>'), back: svg('<path d="m14.5 6-6 6 6 6"/>'), find: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'),
};

const CSS = `
:root{color-scheme:light;--ink:#18181a;--soft:#55555a;--mute:#6c6c72;--line:#e4e4e7;--desk:#f1f1f2;--rail:#fafafa;--white:#fff;--hi:#ffe45c;--hi2:#ffb4a3;--bad:#b3261e;--warn:#8a5300;--good:#17703f;--ease:cubic-bezier(.22,1,.36,1)}
*{box-sizing:border-box}[hidden]{display:none!important}::selection{background:var(--hi)}
body{margin:0;height:100dvh;display:grid;grid-template-rows:auto auto 1fr;background:var(--desk);color:var(--ink);font:400 14px/20px Geist,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;caret-color:var(--ink);accent-color:var(--ink);scrollbar-width:thin;scrollbar-color:#c4c4c9 transparent}
h1,h2,h3,p,ul,ol,dl,dd,table{margin:0;padding:0}ul,ol{list-style:none}h1,h2,h3,b,strong{font-weight:500}svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;flex:none}
button,input{font:inherit;color:inherit}button{cursor:pointer}:focus-visible{outline:2px solid var(--ink);outline-offset:2px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 16px;border:1px solid var(--ink);border-radius:8px;background:var(--ink);color:#fff;font-weight:500;text-decoration:none;white-space:nowrap;transition:background-color .15s var(--ease),border-color .15s var(--ease)}.btn:hover{background:#39393d}.btn.quiet{background:var(--white);color:var(--ink);border-color:#d0d0d5}.btn.quiet:hover{background:#f4f4f5;border-color:#a9a9b0}.btn[disabled]{opacity:.5;cursor:progress}
.top{display:flex;align-items:center;gap:16px;min-height:64px;padding:12px 24px;background:var(--white);border-bottom:1px solid var(--line)}.top h1{font-size:17px}.top p{color:var(--soft);margin-right:auto}
.search{position:relative;width:min(280px,30vw)}.search svg{position:absolute;left:12px;top:11px;color:var(--mute)}input:not([type=checkbox],[type=file],[type=hidden]){width:100%;height:40px;padding:0 12px;border:1px solid #d0d0d5;border-radius:8px;background:var(--white);transition:border-color .15s}input:hover{border-color:#a9a9b0}.search input{padding-left:38px}::placeholder{color:var(--mute);opacity:1}
.add{position:relative;display:flex;gap:8px;align-items:center}.js .add input{position:absolute;inset:0;width:100%;opacity:0;cursor:pointer}.js .add button,.add .pick{display:none}.js .add .pick{display:inline-flex}.js .add:hover .pick{background:#39393d}.add input:focus-visible~.pick{outline:2px solid var(--ink);outline-offset:2px}
.note{position:relative;overflow:hidden;padding:12px 24px;background:#18181a;color:#fff}.note.wrong{background:var(--bad)}.note.busy::after{content:"";position:absolute;left:0;bottom:0;width:30%;height:3px;background:var(--hi);animation:run 1.6s linear infinite}@keyframes run{from{transform:translateX(-100%)}to{transform:translateX(440%)}}
main{grid-row:3;display:grid;grid-template-columns:352px minmax(0,1fr);min-height:0}.rail{display:grid;grid-template-rows:auto 1fr;min-height:0;background:var(--rail);border-right:1px solid var(--line)}
.tabs{display:flex;gap:4px;margin:16px 16px 8px;padding:4px;border-radius:10px;background:#ececee}.tabs button{flex:1;min-height:32px;padding:0 4px;border:0;border-radius:6px;background:none;color:var(--soft);white-space:nowrap;transition:background-color .15s,color .15s}.tabs button:hover{color:var(--ink)}.tabs [aria-selected=true]{background:var(--white);color:var(--ink);font-weight:500;box-shadow:0 1px 2px rgb(0 0 0/.08)}
.queue{overflow:auto;padding:0 8px 16px}.queue li+li{margin-top:2px}.queue a{display:grid;grid-template-columns:18px minmax(0,1fr) auto;gap:2px 10px;padding:12px 8px;border-radius:8px;color:inherit;text-decoration:none;transition:background-color .15s}.queue a:hover{background:#f0f0f1}.queue [aria-current=true]{background:#e6e6e8}.queue b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.queue small{grid-column:2;font-size:13px;color:var(--soft)}.queue time{font-size:13px;color:var(--mute);text-align:right}
.high{color:var(--bad)}.medium{color:var(--warn)}.low{color:var(--good)}.none{padding:32px 8px;color:var(--soft)}.none strong{display:block;color:var(--ink)}
.desk{min-height:0;min-width:0}.case{display:grid;grid-template-columns:minmax(0,1fr) 384px;height:100%}.paper{overflow:auto;padding:24px 32px 48px}.tools{display:flex;align-items:center;justify-content:space-between;gap:16px;max-width:720px;margin:0 auto 16px;color:var(--soft)}.tools p{min-width:0;overflow-wrap:anywhere}
.bill{position:relative;max-width:720px;margin:auto;padding:40px 44px 44px;background:var(--white);border-radius:4px;box-shadow:0 1px 2px rgb(0 0 0/.08),0 16px 40px -20px rgb(0 0 0/.22)}.bill h2{font-size:24px;line-height:30px;letter-spacing:-.01em;text-wrap:balance;overflow-wrap:anywhere}.bill header{display:flex;justify-content:space-between;gap:32px;padding-bottom:28px}.bill header>div{min-width:0}.bill header dl{flex:none;width:248px}
dl div{display:flex;justify-content:space-between;gap:16px;padding:4px 0}dt{color:var(--soft)}dd{text-align:right;overflow-wrap:anywhere;min-width:0}.to{color:var(--soft);margin-top:4px}.to span{color:var(--ink)}
table{width:100%;border-collapse:collapse}th{font-weight:400;color:var(--soft);text-align:right;padding:8px 0;border-bottom:1px solid var(--ink)}td{text-align:right;padding:10px 0;border-bottom:1px solid var(--line);vertical-align:top}th:first-child,td:first-child{text-align:left;padding-right:16px}td:nth-child(n+2),th:nth-child(n+2){padding-left:16px;white-space:nowrap}
.sums{width:min(100%,300px);margin:16px 0 28px auto}.sums .all{margin-top:8px;padding-top:12px;border-top:1px solid var(--ink);font-size:20px;line-height:28px;font-weight:500}.sums .all dt{color:var(--ink)}.pay{padding-top:16px;border-top:1px solid var(--line)}.pay div{justify-content:flex-start}.pay dt{width:104px;flex:none}.pay dd{text-align:left}
mark{color:inherit;padding:2px 4px;margin:0 -4px;border-radius:2px;background:linear-gradient(var(--hi),var(--hi)) no-repeat 0 0/100% 100%;-webkit-box-decoration-break:clone;box-decoration-break:clone;animation:swipe .5s var(--ease) both}mark.serious{background-image:linear-gradient(var(--hi2),var(--hi2))}mark.on{outline:2px solid var(--ink);outline-offset:1px}@keyframes swipe{from{background-size:0 100%}}
.n{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:var(--ink);color:#fff;font-size:12px;line-height:18px;font-weight:500}mark .n{margin-left:6px;vertical-align:1px}.unread{max-width:56ch;margin-top:8px;color:var(--soft)}.gap{color:var(--mute)}
.stamp{position:absolute;right:44px;bottom:36px;padding:8px 16px;border:2px solid;border-radius:6px;transform:rotate(-5deg);text-align:center;background:var(--white)}.stamp b{display:block;font-size:22px;line-height:28px;font-weight:600}
.panel{display:grid;grid-template-rows:1fr auto;min-height:0;background:var(--white);border-left:1px solid var(--line)}.why{overflow:auto;padding:24px}.verdict{display:grid;grid-template-columns:24px 1fr;gap:4px 12px;margin-bottom:24px}.verdict svg{width:24px;height:24px}.verdict h3{font-size:18px;line-height:24px;color:var(--ink)}.verdict p{grid-column:2;color:var(--soft)}
.found li{display:grid;grid-template-columns:18px 1fr;gap:4px 12px;padding:16px 0;border-top:1px solid var(--line)}.found .n{margin-top:1px}.found button{padding:0;border:0;background:none;text-align:left;font-weight:500}.found button:hover{text-decoration:underline;text-underline-offset:3px}.found p{grid-column:2;color:var(--soft);overflow-wrap:anywhere}.found .do{color:var(--ink)}.serious.n{background:var(--bad)}
details{border-top:1px solid var(--line);padding:16px 0 0}summary{cursor:pointer;font-weight:500}.checks{margin-top:8px}.checks li{display:flex;gap:12px;padding:4px 0;color:var(--soft)}.checks .pass svg{color:var(--good)}.checks span{margin-left:auto;color:var(--mute)}
.decide{display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:16px 24px 24px;border-top:1px solid var(--line);background:var(--rail)}.decide label{grid-column:1/-1;display:grid;gap:4px;font-weight:500}.decide label input{font-weight:400}.decide .sure{grid-template-columns:18px 1fr;gap:10px;font-weight:400}.sure input{width:18px;height:18px;margin:1px 0 0}.decide p{grid-column:1/-1;color:var(--soft);font-size:13px}.btn.no{color:var(--bad)}
.blank{height:100%;display:grid;place-content:center;justify-items:center;gap:8px;padding:32px;text-align:center;color:var(--soft)}.blank h2{font-size:22px;line-height:28px;color:var(--ink)}.blank p{max-width:44ch;margin-bottom:16px}.blank .btn{cursor:pointer}
.tools .back{display:none}.drop{position:fixed;inset:12px;z-index:9;display:grid;place-items:center;border:2px dashed var(--ink);border-radius:12px;background:rgb(255 255 255/.95);font-size:20px;pointer-events:none}
@media(max-width:1180px){.desk{overflow:auto}.case{display:flex;flex-direction:column;height:auto;background:var(--white)}.panel{display:contents}.why{order:1;overflow:visible;max-width:768px;width:100%;margin:auto}.paper{order:2;overflow:visible;background:var(--desk);padding:24px 24px 32px}.decide{order:3}.decide>*{max-width:560px}}
@media(max-width:780px){.top{flex-wrap:wrap;gap:8px 12px;padding:12px 16px}.top p{order:3;margin:0}.top h1{margin-right:auto}.search{order:4;width:100%}main{grid-template-columns:minmax(0,1fr)}.js .desk{display:none}.js.detail .desk{display:block}.js.detail .rail,.js.detail .search,.js.detail .top p{display:none}html:not(.js) body{height:auto}.queue a{padding:14px 8px}.tabs button{min-height:40px}.why{padding:16px}.decide{padding:16px}.btn{min-height:44px}.paper{padding:16px 8px 24px}.tools{padding:0 8px;flex-wrap:wrap}.bill{padding:24px 16px 28px}.bill header{flex-direction:column;gap:20px}.bill header dl{width:100%}.hide{display:none}.stamp{position:static;width:max-content;margin:24px auto 0}}
html:not(.js) .goback{display:none}.goback{display:inline-flex;align-items:center;gap:4px;min-height:44px;margin:-8px 0 8px -6px;color:var(--ink);font-weight:500;text-decoration:none}
@media(min-width:781px){.goback{display:none}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}`;

function renderPage(rows) {
  const rank = { high: 0, medium: 1, low: 2 };
  const all = rows.map(readRow).sort((a, b) => (a.open && b.open ? rank[a.risk] - rank[b.risk] : 0) || String(b.r.decided_at || b.r.received_at).localeCompare(String(a.r.decided_at || a.r.received_at)));
  const tabs = [
    ['review', 'Review', all.filter((x) => x.r.status === 'NEEDS_REVIEW'), 'Nothing to review', 'Invoices with a problem appear here, the riskiest first.'],
    ['ready', 'Ready', all.filter((x) => x.r.status === 'READY_FOR_APPROVAL'), 'Nothing ready', 'Invoices that pass every check wait here for your approval.'],
    ['done', 'Decided', all.filter((x) => !x.open), 'No decisions yet', 'Approved and rejected invoices are kept here.'],
  ];
  const waiting = all.filter((x) => x.open), sum = waiting.filter((x) => x.r.currency === 'INR').reduce((t, x) => t + Number(x.r.total || 0), 0);
  const words = sum >= 1e7 ? `₹${(sum / 1e7).toFixed(2)} crore` : sum >= 1e5 ? `₹${(sum / 1e5).toFixed(2)} lakh` : `₹${Math.round(sum).toLocaleString('en-IN')}`;
  const time = (v) => `<time datetime="${esc(v)}">${esc(String(v).slice(0, 10))}</time>`;
  const approved = (x) => x.r.status === 'APPROVED';

  const item = (x) => {
    const { r, codes, risk, open } = x, tone = open ? risk : approved(x) ? 'low' : 'high';
    const why = !open ? (approved(x) ? 'Approved' : 'Rejected') + ' by ' + esc(r.decided_by) : codes.length ? FINDINGS[codes[0]][0] + (codes.length > 1 ? ` and ${codes.length - 1} more` : '') : 'All checks passed';
    return `<li data-text="${esc([r.vendor, r.invoice_number, r.file_name, r.po_number, r.total, r.bank_account].join(' ').toLowerCase())}"><a href="#i-${esc(r.invoice_id)}"><span class="${tone}">${ICON[tone]}</span><b>${esc(r.vendor || r.file_name || 'Vendor not read')}</b><span>${Number(r.total) > 0 ? money(r.total, r.currency) : ''}</span><small>${why}</small>${time(open ? r.received_at : r.decided_at)}</a></li>`;
  };

  const view = (x) => {
    const { r, d, found, codes, checks, risk, open } = x, id = esc(r.invoice_id), at = {};
    codes.forEach((c, i) => { const f = FINDINGS[c][2]; if (f) (at[f] ??= []).push([i + 1, FINDINGS[c][3]]); });
    // A value on the bill, highlighted when a finding is about it.
    const show = (value, field) => {
      const html = value ? esc(value) : '<span class="gap">Not found</span>', hits = at[field];
      return hits ? `<mark data-n="${hits.map((h) => h[0]).join(' ')}"${hits.some((h) => h[1]) ? ' class="serious"' : ''}>${html}${hits.map((h) => `<span class="n">${h[0]}</span>`).join(' ')}</mark>` : html;
    };
    const line = (k, v, field) => `<div><dt>${k}</dt><dd>${show(v, field)}</dd></div>`;
    const cash = (v) => (Number(v) > 0 ? num(v, r.currency) : Number(r.total) > 0 ? '0.00' : '');
    const serious = codes.filter((c) => FINDINGS[c][3]).length, passed = checks.filter((c) => c.state === 'pass').length, skipped = checks.filter((c) => c.state === 'skip').length;
    const problems = `${codes.length} ${codes.length === 1 ? 'thing' : 'things'} to check${serious ? `, ${serious} serious` : ''}`;
    const [tone, title, text] = !open ? [approved(x) ? 'low' : 'high', approved(x) ? 'Approved' : 'Rejected', `By ${esc(r.decided_by)}, ${time(r.decided_at)}${r.note ? `<br>${esc(r.note)}` : ''}`]
      : risk === 'high' ? ['high', 'Do not approve yet', `High risk. ${problems}`] : risk === 'medium' ? ['medium', 'Check before you decide', problems] : ['low', 'Ready to approve', `${passed} checks passed${skipped ? `, ${skipped} not used` : ''}. Compare it with the PDF, then decide`];
    const tax = [['CGST', d.cgst], ['SGST', d.sgst], ['IGST', d.igst]].filter((t) => Number(t[1]) > 0);
    const lines = (d.lines ?? []).filter((l) => l.description || l.amount);
    return `<article class="case" id="i-${id}" aria-labelledby="t-${id}" tabindex="-1">
<div class="paper"><div class="tools"><p>Details read from ${esc(r.file_name)}, received ${time(r.received_at)}</p><a class="btn quiet" href="invoice-file?id=${encodeURIComponent(r.invoice_id)}" target="_blank" rel="noopener">${ICON.file}Open PDF</a></div>
<div class="bill">${found.AI_FAILED ? `<h2 id="t-${id}">This file could not be read</h2><p class="unread">There is nothing to compare here. The file may be damaged, or the reader was busy. Open the PDF to see which, then add it again or ask the vendor for a new copy.</p>` : `<header><div><h2 id="t-${id}">${show(r.vendor, 'vendor')}</h2><p class="to">GSTIN <span>${show(d.gstin, 'gstin')}</span></p><p class="to">Bill to <span>${show(d.buyer, 'buyer')}</span></p></div>
<dl>${line('Invoice', r.invoice_number, 'number')}${line('Date', r.invoice_date, 'date')}${line('Order', r.po_number || (d.po_used === false ? 'Not used' : ''), 'po')}</dl></header>
${lines.length ? `<table><thead><tr><th scope="col">${at.lines ? show('Item', 'lines') : 'Item'}</th><th scope="col">Qty</th><th scope="col" class="hide">Rate</th><th scope="col">Amount</th></tr></thead><tbody>${lines.map((l) => `<tr><td>${esc(l.description)}</td><td>${esc(l.quantity)}</td><td class="hide">${num(l.unit_price, r.currency)}</td><td>${num(l.amount, r.currency)}</td></tr>`).join('')}</tbody></table>` : ''}
<dl class="sums">${line('Before tax', cash(r.subtotal))}${tax.map(([k, v]) => line(k, num(v, r.currency), 'tax')).join('') || line('Tax', cash(r.tax), 'tax')}<div class="all"><dt>Total</dt><dd>${at.total || !(Number(r.total) > 0) ? show(Number(r.total) > 0 ? (r.currency === 'INR' ? '₹' : r.currency + ' ') + num(r.total, r.currency) : '', 'total') : money(r.total, r.currency)}</dd></div></dl>
<dl class="pay">${line('Pay to account', r.bank_account, 'bank')}${line('IFSC', d.ifsc)}</dl>`}
${open ? '' : `<div class="stamp ${tone}"><b>${title}</b>${esc(r.decided_by)}, ${time(r.decided_at)}</div>`}</div></div>
<div class="panel"><div class="why"><a class="goback" href="#">${ICON.back}All invoices</a><div class="verdict ${tone}">${ICON[tone]}<h3>${title}</h3><p>${text}</p></div>
${codes.length ? `<ol class="found">${codes.map((c, i) => `<li><span class="n${FINDINGS[c][3] ? ' serious' : ''}">${i + 1}</span><button type="button" data-n="${i + 1}">${FINDINGS[c][0]}</button>${found[c].map((t) => `<p>${esc(t)}</p>`).join('')}${open ? `<p class="do">${FINDINGS[c][1]}</p>` : ''}</li>`).join('')}</ol>` : ''}
<details${codes.length ? '' : ' open'}><summary>${passed} ${passed === 1 ? 'check' : 'checks'} passed${skipped ? `, ${skipped} not checked` : ''}</summary><ul class="checks">${['skip', 'pass'].map((s) => checks.filter((c) => c.state === s).map((c) => `<li class="${s}">${ICON[s]}${c.label}${s === 'skip' ? '<span>Not checked</span>' : ''}</li>`).join('')).join('')}</ul></details></div>
${open ? `<form class="decide" method="post" action="invoice-decision"><input type="hidden" name="id" value="${id}">
<label>Your name<input name="approver" required maxlength="80" autocomplete="name"></label><label>${codes.length ? 'What you checked, or why you reject it' : 'Reason, if you reject it'}<input name="note" maxlength="300" autocomplete="off"${codes.length ? ' required' : ''}></label>
${risk === 'high' ? '<label class="sure"><input type="checkbox" name="confirmed" value="yes">I confirmed this with the vendor or in our records. Needed to approve a high-risk invoice.</label>' : ''}
<button class="btn quiet no" name="decision" value="REJECTED">Reject</button><button class="btn${codes.length ? ' quiet' : ''}" name="decision" value="APPROVED">${codes.length ? 'Approve anyway' : 'Approve'}</button><p>A decision is final and saved with your name.</p></form>` : ''}</div></article>`;
  };

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${waiting.length ? `Invoice approvals, ${waiting.length} waiting` : 'Invoice approvals'}</title><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap"><style>${CSS}</style></head><body>
<header class="top"><h1>Invoice approvals</h1><p>${waiting.length} waiting${sum ? `, ${words}` : ''}</p>${rows.length ? `<label class="search">${ICON.find}<input type="search" placeholder="Search vendor, number, amount" aria-label="Search invoices"></label>` : ''}<form class="add" method="post" action="invoice" enctype="multipart/form-data"><input type="file" id="file" name="file" accept="application/pdf" required aria-label="Add invoice, PDF"><span class="btn pick">${ICON.add}Add invoice</span><button class="btn">Check invoice</button></form></header>
<main><nav class="rail" aria-label="Invoices"><div class="tabs" role="tablist">${tabs.map(([id, name, list]) => `<button type="button" role="tab" id="tab-${id}" aria-controls="${id}" aria-selected="false">${name} ${list.length}</button>`).join('')}</div>
<div class="queue">${tabs.map(([id, , list, a, b]) => `<div id="${id}" role="tabpanel" aria-labelledby="tab-${id}">${list.length ? `<ul>${list.map(item).join('')}</ul>` : ''}<p class="none"${list.length ? ' hidden' : ''}><strong>${list.length ? 'No match' : a}</strong>${list.length ? 'Try another word, or another tab.' : b}</p></div>`).join('')}</div></nav>
<div class="desk">${all.map(view).join('')}<div class="blank" id="blank" hidden>${rows.length ? '<h2>Nothing open</h2><p>Choose an invoice from the list.</p>' : '<h2>Add your first invoice</h2><p>Drop a PDF anywhere on this page. Gemini reads it, fixed rules look for fraud and mistakes, and it waits here for your decision.</p><label class="btn" for="file">Choose a PDF</label>'}</div></div></main>
<script>(() => {
  const root = document.documentElement, $ = (s, e = document) => [...e.querySelectorAll(s)], cases = $('.case'), tabs = $('[role=tab]'), links = $('.queue a');
  root.classList.add('js');
  const target = (a) => a.getAttribute('href').slice(1), today = new Date().toDateString();
  $('time').forEach((t) => { const d = new Date(t.dateTime); if (!isNaN(d)) t.textContent = d.toDateString() === today ? d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); });
  function tab(id) { tabs.forEach((t) => { const on = t.id === 'tab-' + id; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; document.getElementById(t.id.slice(4)).hidden = !on; }); }
  function show(id, focus) {
    cases.forEach((c) => { c.hidden = c.id !== id; });
    links.forEach((a) => a.setAttribute('aria-current', target(a) === id));
    const a = links.find((x) => target(x) === id), c = cases.find((x) => x.id === id);
    if (a) tab(a.closest('[role=tabpanel]').id);
    document.getElementById('blank').hidden = !!c;
    root.classList.toggle('detail', !!c && !!focus);
    if (c && focus) { document.querySelector('.desk').scrollTop = 0; c.focus({ preventScroll: true }); }
  }
  const firstIn = (id) => { const a = $('#' + id + ' li:not([hidden]) a')[0]; return a ? target(a) : ''; };
  links.forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); show(target(a), true); }));
  $('.goback').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); root.classList.remove('detail'); }));
  document.querySelector('.queue').addEventListener('keydown', (e) => { const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], list = links.filter((a) => a.offsetParent), i = list.indexOf(document.activeElement); if (step && list[i + step]) { e.preventDefault(); list[i + step].focus(); } });
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => { const id = t.id.slice(4); show(firstIn(id)); tab(id); });
    t.addEventListener('keydown', (e) => { const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (step) { const n = tabs[(i + step + tabs.length) % tabs.length]; n.click(); n.focus(); } });
  });
  document.querySelector('.search input')?.addEventListener('input', (e) => {
    const words = e.target.value.toLowerCase().replace(/[₹,]/g, '').split(' ').filter(Boolean);
    $('.queue li').forEach((li) => { li.hidden = !words.every((w) => li.dataset.text.includes(w)); });
    $('[role=tabpanel]').forEach((p) => { if (p.querySelector('li')) p.querySelector('.none').hidden = !!firstIn(p.id); });
    const now = tabs.find((t) => t.getAttribute('aria-selected') === 'true').id.slice(4), best = firstIn(now) ? now : ['review', 'ready', 'done'].find(firstIn);
    if (best) tab(best);
  });

  // Pointing at a finding outlines its place on the bill.
  cases.forEach((c) => $('.found button', c).forEach((b) => {
    const marks = $('mark', c).filter((m) => m.dataset.n.split(' ').includes(b.dataset.n)), set = (on) => marks.forEach((m) => m.classList.toggle('on', on));
    b.addEventListener('mouseenter', () => set(true)); b.addEventListener('mouseleave', () => set(false)); b.addEventListener('focus', () => set(true)); b.addEventListener('blur', () => set(false));
    b.addEventListener('click', () => marks[0]?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  }));

  $('.decide').forEach((f) => {
    const note = f.elements.note, always = note.required;
    $('button', f).forEach((b) => b.addEventListener('click', () => { note.required = always || b.value === 'REJECTED'; if (f.elements.confirmed) f.elements.confirmed.required = b.value === 'APPROVED'; }));
    f.addEventListener('submit', () => setTimeout(() => $('button', f).forEach((b) => { b.disabled = true; })));
  });

  function say(text, kind = '') { document.querySelector('.note')?.remove(); const n = document.createElement('div'); n.className = 'note ' + kind; n.setAttribute('role', 'status'); n.textContent = text; document.querySelector('main').before(n); }
  const add = document.querySelector('.add'), input = add.elements.file;
  function send() {
    const file = input.files[0]; if (!file) return;
    if (file.type !== 'application/pdf') { say(file.name + ' is not a PDF. Choose a PDF file.', 'wrong'); input.value = ''; return; }
    say('Reading and checking ' + file.name + '. This usually takes under a minute.', 'busy');
    add.submit(); input.disabled = true; document.querySelector('.pick').style.opacity = .5;
  }
  input.addEventListener('change', send);
  let drop; const clear = () => { drop?.remove(); drop = null; };
  addEventListener('dragover', (e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); if (!drop) { drop = document.createElement('div'); drop.className = 'drop'; drop.textContent = 'Drop the PDF to check it'; document.body.append(drop); } });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) clear(); });
  addEventListener('drop', (e) => { e.preventDefault(); clear(); if (e.dataTransfer.files.length && !input.disabled) { input.files = e.dataTransfer.files; send(); } });

  // After an upload the new invoice opens. After a decision the page says that it was saved.
  const q = new URLSearchParams(location.search), added = 'i-' + q.get('added'), start = ['review', 'ready', 'done'].find(firstIn) || 'review';
  if (cases.some((c) => c.id === added)) { show(added, true); say('Checked. Here is the result.'); }
  else { show(firstIn(start)); tab(start); }
  if (['approved', 'rejected'].includes(q.get('saved'))) say('Invoice ' + q.get('saved') + '. You can find it under Decided.');
})()</script></body></html>`;
}
