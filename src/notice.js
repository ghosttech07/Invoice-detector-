// Shown when a decision cannot be saved. The message is always one of our own texts.
const noticePage = (message) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Decision not saved</title><style>
body{margin:0;min-height:100dvh;display:grid;place-content:center;gap:14px;padding:24px;background:#f1f1f2;color:#18181a;font:15px/1.5 Geist,"Segoe UI",system-ui,sans-serif}h1,p{margin:0}h1{font-size:24px;font-weight:500}a{display:inline-block;padding:9px 18px;border-radius:8px;background:#18181a;color:#fff;font-weight:500;text-decoration:none}
</style></head><body><h1>Decision not saved</h1><p>${message}</p><p><a href="invoice-approvals">Back to invoices</a></p></body></html>`;
