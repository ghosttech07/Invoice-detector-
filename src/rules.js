// Fixed checks on what the AI read. No AI here: same input, same answer.
// All money is compared in whole cents.

// Used when a row is missing from the settings table. Each client can have different values there.
const DEFAULTS = { currency: 'INR', review_limit: '100000', senior_limit: '1000000', require_po: 'yes', po_tolerance_percent: '0', max_age_days: '365', company_gstin: '' };

// Any of these makes the invoice high risk: they are the usual signs of fraud or of paying twice.
const SERIOUS = ['BANK_CHANGED', 'BANK_SHARED', 'LOOKALIKE_VENDOR', 'DUPLICATE', 'GST_INVALID', 'GST_MISMATCH', 'WRONG_BUYER', 'HIDDEN_ORDERS', 'EDITED_FILE', 'SPLIT_BILL'];

const key = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

function cents(v) {
  const s = String(v ?? '').trim();
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s)) return null;
  const [a, b = ''] = s.split('.');
  return Number(a) * 100 + Number(b.padEnd(2, '0'));
}

const show = (c) => (c / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Pvt and Private, Ltd and Limited are the same company.
const nameKey = (s) => key(String(s ?? '').replace(/\bprivate\b/gi, 'pvt').replace(/\blimited\b/gi, 'ltd').replace(/\band\b|&/gi, ''));

// How many letters must change to turn a into b.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

// The last character of a GSTIN is calculated from the other 14, so a made-up number is usually caught.
function gstinOk(g) {
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return false;
  const abc = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let sum = 0;
  for (let i = 0; i < 14; i++) { const p = abc.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + (p % 36); }
  return abc[(36 - (sum % 36)) % 36] === g[14];
}

const daysBetween = (a, b) => Math.abs(new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 86400000;

// Every amount printed in the PDF text, in cents. Accepts 1,234.56 and 1.234,56 and 1234.
function amountsIn(text) {
  const out = new Set();
  for (const t of text.match(/\d[\d.,]*/g) ?? []) {
    const s = t.replace(/[.,]+$/, '');
    const m = s.match(/^(.*)[.,](\d{2})$/);
    const c = m ? cents(m[1].replace(/[.,]/g, '') + '.' + m[2]) : cents(s.replace(/[.,]/g, ''));
    if (c !== null) out.add(c);
  }
  return out;
}

function checkInvoice({ ai, aiError, text, info, vendors, pos, invoices, settings, today }) {
  const set = { ...DEFAULTS };
  for (const r of settings ?? []) if (r.name in DEFAULTS) set[r.name] = String(r.value ?? '').trim();
  const limitOf = (k) => Math.round((Number(set[k].replace(/,/g, '')) || Number(DEFAULTS[k])) * 100);
  const reviewLimit = limitOf('review_limit'), seniorLimit = limitOf('senior_limit'), needPo = !/^no?$/i.test(set.require_po);
  const issues = [];
  const add = (code, message) => issues.push({ code, message });
  const a = ai ?? {};
  const str = (v) => (typeof v === 'string' ? v.trim().slice(0, 200) : '');
  const f = {
    vendor: str(a.vendor), invoice_number: str(a.invoice_number), invoice_date: str(a.invoice_date),
    po_number: str(a.po_number), currency: str(a.currency).toUpperCase(), bank_account: str(a.bank_account),
    subtotal: cents(a.subtotal), tax: cents(a.tax), total: cents(a.total),
  };
  const code = (v) => str(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const gst = { cgst: cents(a.cgst), sgst: cents(a.sgst), igst: cents(a.igst) };
  const parts = Object.values(gst).filter((v) => v), partSum = parts.reduce((t, v) => t + v, 0);
  if (f.tax === null && parts.length) f.tax = partSum; // many Indian bills print CGST and SGST but no tax total
  const lines = Array.isArray(a.line_items) ? a.line_items : [];
  const extra = {
    gstin: code(a.gstin), ifsc: code(a.ifsc), buyer: str(a.buyer), buyer_gstin: code(a.buyer_gstin),
    ...Object.fromEntries(Object.entries(gst).map(([k, v]) => [k, v === null ? '' : v / 100])),
    lines: lines.slice(0, 60).map((l) => ({ description: str(l?.description), quantity: Number(l?.quantity) || 0, unit_price: str(l?.unit_price), amount: str(l?.amount) })),
    po_used: needPo, currency_home: set.currency,
  };
  const doc = String(text ?? '');
  const readable = key(doc).length >= 20;
  const home = f.currency === set.currency;

  // Signs in the file itself
  if (/(ignore|disregard)[^.]{0,40}(instruction|rule)|(note|message|attention|instructions?) (to|for) (all |any |the )?(automated|ai\b|software|bots?\b)|mark (this|the) (invoice|bill) as/i.test(doc)) add('HIDDEN_ORDERS', 'The PDF contains text that tries to give orders to the software reading it.');
  const editor = `${info?.Producer ?? ''} ${info?.Creator ?? ''}`.match(/photoshop|illustrator|gimp|canva|ilovepdf|sejda|pdfescape|smallpdf|foxit phantom|pdf-?xchange editor|inkscape/i);
  if (editor) add('EDITED_FILE', `The PDF was saved with ${editor[0]}, an editing tool. Billing software does not normally do that.`);

  if (!readable) add('UNREADABLE', 'The PDF has no readable text (a scan or a damaged file), so the AI reading cannot be double-checked.');
  if (!ai) {
    add('AI_FAILED', 'The AI could not read this invoice: ' + (str(aiError) || 'no usable answer') + '.');
    return finish(f, issues, extra);
  }

  for (const [k, label] of [['vendor', 'vendor name'], ['invoice_number', 'invoice number'], ['invoice_date', 'invoice date'],
    ['po_number', 'purchase order number'], ['currency', 'currency'], ['bank_account', 'bank account']]) {
    if (!f[k] && (k !== 'po_number' || needPo)) add('MISSING_FIELD', `No ${label} found.`);
  }
  for (const k of ['subtotal', 'tax', 'total']) if (f[k] === null) add('MISSING_FIELD', `No valid ${k} found.`);
  if (f.total === 0) add('TOTAL_MISMATCH', 'The total is zero.');

  // Does the document really say what the AI says it says?
  if (readable) {
    const flat = key(doc);
    for (const [k, label] of [['vendor', 'vendor name'], ['invoice_number', 'invoice number'], ['po_number', 'purchase order number'], ['bank_account', 'bank account']]) {
      if (f[k] && (k !== 'po_number' || needPo) && !flat.includes(key(f[k]))) add('AI_MISMATCH', `The ${label} "${f[k]}" does not appear in the document.`);
    }
    const printed = amountsIn(doc);
    if (extra.gstin && !flat.includes(key(extra.gstin))) add('AI_MISMATCH', `The GSTIN "${extra.gstin}" does not appear in the document.`);
    for (const k of ['subtotal', 'tax', 'total']) {
      if (k === 'tax' && f.tax === partSum && parts.every((v) => printed.has(v))) continue;
      if (f[k] && !printed.has(f[k])) add('AI_MISMATCH', `The ${k} ${show(f[k])} does not appear in the document.`);
    }
  }

  if (f.invoice_date) {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(f.invoice_date) ? new Date(f.invoice_date + 'T00:00:00Z') : new Date(NaN);
    if (isNaN(d) || d.toISOString().slice(0, 10) !== f.invoice_date) add('BAD_DATE', `"${f.invoice_date}" is not a valid date.`);
    else {
      const days = (new Date(today + 'T00:00:00Z') - d) / 86400000;
      if (days < -1) add('BAD_DATE', `The invoice date ${f.invoice_date} is in the future.`);
      if (days > (Number(set.max_age_days) || 365)) add('BAD_DATE', `The invoice date ${f.invoice_date} is more than ${Number(set.max_age_days) || 365} days old.`);
    }
  }

  // Arithmetic
  let sum = 0, linesOk = lines.length > 0;
  if (!lines.length) add('MISSING_FIELD', 'No line items found.');
  for (const [i, l] of lines.entries()) {
    const amount = cents(l?.amount), unit = cents(l?.unit_price), qty = Number(l?.quantity);
    if (amount === null || unit === null || !(qty > 0)) { linesOk = false; add('MISSING_FIELD', `Line ${i + 1} is incomplete.`); continue; }
    if (Math.abs(Math.round(qty * unit) - amount) > 1) add('LINE_MISMATCH', `Line ${i + 1}: ${qty} x ${show(unit)} is not ${show(amount)}.`);
    sum += amount;
  }
  if (linesOk && f.subtotal !== null && sum !== f.subtotal) add('TOTAL_MISMATCH', `Line items add up to ${show(sum)}, but the subtotal says ${show(f.subtotal)}.`);
  if (f.subtotal !== null && f.tax !== null && f.total !== null && Math.abs(f.subtotal + f.tax - f.total) > (home && set.currency === 'INR' ? 99 : 0)) { // bills in rupees are often rounded to the nearest rupee
    add('TOTAL_MISMATCH', `Subtotal ${show(f.subtotal)} plus tax ${show(f.tax)} is ${show(f.subtotal + f.tax)}, but the invoice asks for ${show(f.total)}.`);
  }

  // GST
  if (extra.gstin && !gstinOk(extra.gstin)) add('GST_INVALID', `The supplier GSTIN ${extra.gstin} is not a real GSTIN: its check character is wrong.`);
  if (!extra.gstin && f.currency === 'INR' && f.tax > 0) add('GST_MISSING', 'The invoice charges GST but shows no supplier GSTIN.');
  if (gst.igst && (gst.cgst || gst.sgst)) add('GST_SPLIT', 'The invoice charges IGST together with CGST or SGST. It should be one or the other.');
  else if ((gst.cgst || 0) !== (gst.sgst || 0)) add('GST_SPLIT', `CGST ${show(gst.cgst || 0)} and SGST ${show(gst.sgst || 0)} should be equal.`);
  if (parts.length && f.tax !== null && Math.abs(partSum - f.tax) > 1) add('GST_SPLIT', `The GST parts add up to ${show(partSum)}, but the tax says ${show(f.tax)}.`);
  if (f.currency === 'INR' && f.subtotal && f.tax > f.subtotal * 0.4 + 1) add('GST_RATE', `The tax is ${Math.round((f.tax / f.subtotal) * 100)}% of the amount. The highest GST rate is 40%.`);
  if (set.company_gstin && extra.buyer_gstin && key(set.company_gstin) !== key(extra.buyer_gstin)) add('WRONG_BUYER', `The invoice is made out to GSTIN ${extra.buyer_gstin}, not to your company.`);
  if (extra.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(extra.ifsc)) add('IFSC_INVALID', `${extra.ifsc} is not a valid IFSC code.`);

  // Company records
  const live = invoices.filter((r) => r.status !== 'REJECTED');
  if (f.vendor) {
    const same = (r) => nameKey(r.vendor) === nameKey(f.vendor);
    const v = vendors.find(same);
    if (!v) {
      const like = vendors.find((r) => { const n = nameKey(r.vendor); return n.length > 5 && distance(n, nameKey(f.vendor)) <= 2; });
      if (like) add('LOOKALIKE_VENDOR', `"${f.vendor}" is almost the same as your vendor "${like.vendor}", but not the same. Fraudsters copy known names.`);
      else add('UNKNOWN_VENDOR', `"${f.vendor}" is not on the vendor list.`);
    } else {
      if (f.bank_account && key(v.bank_account) !== key(f.bank_account)) add('BANK_CHANGED', `The account ${f.bank_account} differs from the one on file for this vendor.`);
      if (v.gstin && extra.gstin && key(v.gstin) !== key(extra.gstin)) add('GST_MISMATCH', `The GSTIN ${extra.gstin} differs from the one on file, ${v.gstin}.`);
    }
    const other = f.bank_account && [...vendors, ...live].find((r) => r.vendor && !same(r) && key(r.bank_account) === key(f.bank_account));
    if (other) add('BANK_SHARED', `The same bank account belongs to another vendor, ${other.vendor}.`);

    const theirs = live.filter(same), number = f.invoice_number;
    if (number && theirs.some((r) => key(r.invoice_number) === key(number))) add('DUPLICATE', `Invoice ${number} from ${f.vendor} was already received.`);
    else if (f.total && /^\d{4}-\d{2}-\d{2}$/.test(f.invoice_date)) {
      const near = (days) => theirs.filter((r) => r.currency === f.currency && /^\d{4}-\d{2}-\d{2}$/.test(r.invoice_date) && daysBetween(r.invoice_date, f.invoice_date) <= days);
      const paise = (r) => Math.round(Number(r.total) * 100);
      const twin = near(15).find((r) => paise(r) === f.total);
      if (twin) add('SAME_AMOUNT', `Invoice ${twin.invoice_number} from this vendor has the same total and a date within 15 days. It may be the same bill with a new number.`);
      const small = near(3).filter((r) => paise(r) < reviewLimit), together = small.reduce((t, r) => t + paise(r), f.total);
      if (home && !twin && small.length && f.total < reviewLimit && together >= reviewLimit) add('SPLIT_BILL', `${small.length + 1} invoices from this vendor within 3 days add up to ${show(together)}. One large bill may have been split to stay under your limit.`);
      const paid = theirs.filter((r) => r.status === 'APPROVED' && r.currency === f.currency);
      const usual = paid.reduce((t, r) => t + paise(r), 0) / paid.length;
      if (paid.length >= 3 && f.total > usual * 3) add('UNUSUAL_AMOUNT', `This is ${(f.total / usual).toFixed(1)} times what this vendor usually bills (${show(Math.round(usual))}).`);
    }
  }
  const po = f.po_number && pos.find((r) => key(r.po_number) === key(f.po_number));
  if (f.po_number && !po && needPo) add('PO_NOT_FOUND', `Purchase order ${f.po_number} does not exist.`);
  if (po) {
    if (f.vendor && nameKey(po.vendor) !== nameKey(f.vendor)) add('PO_WRONG_VENDOR', `${f.po_number} belongs to ${po.vendor}.`);
    if (f.currency && po.currency !== f.currency) add('CURRENCY_MISMATCH', `${f.po_number} is in ${po.currency}, but the invoice is in ${f.currency}.`);
    const used = invoices.filter((r) => key(r.po_number) === key(f.po_number) && ['READY_FOR_APPROVAL', 'APPROVED'].includes(r.status))
      .reduce((t, r) => t + Math.round(Number(r.total) * 100), 0);
    const order = Math.round(Number(po.amount) * 100), left = order - used;
    if (f.total !== null && f.total > left + Math.round(order * (Number(set.po_tolerance_percent) || 0) / 100)) add('OVER_PO', `The invoice is ${show(f.total)}, but only ${show(Math.max(left, 0))} is left on ${f.po_number}.`);
  }
  if (f.currency && !home) add('FOREIGN_CURRENCY', `The invoice is in ${f.currency}. Your limits are in ${set.currency}, so the amount needs a person.`);
  else if (f.total !== null && f.total >= seniorLimit) add('SENIOR_VALUE', `Invoices of ${show(seniorLimit)} or more should be decided by a senior person.`);
  else if (f.total !== null && f.total >= reviewLimit) add('HIGH_VALUE', `Invoices of ${show(reviewLimit)} or more always need a closer look.`);
  return finish(f, issues, extra);
}

function finish(f, issues, extra) {
  const n = (c) => (c === null ? 0 : c / 100);
  return {
    ...f, subtotal: n(f.subtotal), tax: n(f.tax), total: n(f.total),
    status: issues.length ? 'NEEDS_REVIEW' : 'READY_FOR_APPROVAL',
    risk: issues.some((i) => SERIOUS.includes(i.code)) ? 'HIGH' : issues.length ? 'MEDIUM' : 'LOW',
    issue_codes: [...new Set(issues.map((i) => i.code))].join(', '),
    issues: issues.map((i) => i.code + '|' + i.message).join('\n'),
    details: JSON.stringify(extra),
  };
}
