# Invoice fraud checker (n8n + Gemini)

A PDF invoice comes in, Gemini reads it, fixed rules check it, and a person approves or rejects it.
Nothing is approved automatically.

## Use it online (your n8n account)

The account holds two workflows, **Invoice 1 - Read and check** and **Invoice 2 - Approvals**, and five data tables.
Both are connected and switched on. The page is at `https://<your n8n address>/webhook/invoice-approvals`.

To set it up again in another account:

1. Get a free Gemini key at https://aistudio.google.com/apikey. Use a project without billing turned on, so it cannot cost money.
2. In n8n, choose **Credentials > Create credential > Google Gemini(PaLM) Api**. Paste the key in **API Key** and save.
3. Create a second credential of type **Basic Auth**. Choose a user name and a long password. This is the login for the approvals page.
4. In **Invoice 1**, select the Gemini credential in `Gemini reads invoice` and `Gemini, second try`, and the login in `Invoice arrives`.
5. In **Invoice 2**, select the login in `Open approvals page`, `Decision made` and `Open original`.
6. Publish both workflows, then open `https://<your n8n address>/webhook/invoice-approvals`.

`workflows-online` holds copies of both workflows for import into another n8n.

## Or run it on this PC

1. Double-click `start.cmd`. The first run takes a minute or two.
2. Open http://localhost:5678 and create your n8n owner account. It is free and stays on this PC.
3. In n8n, open **Credentials > Gemini API key**, paste the key and save.
4. Open http://localhost:5678/webhook/invoice-approvals and add a PDF from the `samples` folder.

## What gets checked

**Signs of fraud (high risk).** To approve one of these, a person must also tick a box saying they confirmed it.

- The bank account differs from the one on file, or belongs to another vendor.
- The vendor name is almost, but not exactly, a known vendor's name.
- The GSTIN is not real (its check character is wrong), or is not the one on file.
- The invoice was already received, or a large bill looks split to stay under your limit.
- The PDF was saved with an editing tool, or contains hidden orders to the software.
- The invoice is made out to another company.

**Mistakes and things to look at (medium risk).**

- Lines, tax and total do not add up, CGST and SGST differ, or the tax is above 40%.
- The vendor is unknown, a detail is missing, the date is wrong, or the IFSC code is not valid.
- The purchase order is missing, unknown, belongs to someone else, or has too little left.
- The same amount was billed again within 15 days, or is over 3 times what the vendor usually bills.
- What the AI read does not appear in the PDF.
- The amount is 1 lakh or more (closer look), or 10 lakh or more (senior person).

Approving a flagged invoice requires a written reason. A low risk result means no check failed. It does not prove that a bill is genuine.

## Set it up for a client

In n8n, open **Data tables**. In `settings`, change the `value` column:

| name | sample value | what it does |
| --- | --- | --- |
| `currency` | INR | Invoices in another currency go to a person |
| `review_limit` | 100000 | From this amount, a closer look |
| `senior_limit` | 1000000 | From this amount, a senior person |
| `require_po` | yes | `no` for clients without purchase orders |
| `po_tolerance_percent` | 0 | How far an invoice may go over its order |
| `max_age_days` | 365 | Older invoices go to a person |
| `company_gstin` | (empty) | Flags invoices made out to someone else |

Then replace the sample rows in `vendors` and `purchase_orders`. The sample companies are made up. Every decision is recorded in `audit_log`.

## Limits

- **GSTIN:** the check is calculation only. It does not look the number up on the government portal.
- **Senior approval:** the page asks for a senior person but cannot tell who is deciding, because everyone shares one login.
- **Editing tools:** a careful fraudster can remove the trace an editor leaves in a PDF.
- **Cost online:** n8n's online service has a free trial, then paid plans. If a trial ends without an upgrade, n8n deletes the account's data. The version on this PC has no such limit.
- **Privacy:** on the free tier, Google may use what you send to improve its products. Use sample invoices only. Real company invoices need the paid tier or the company's own approved AI.
- **Scans:** a scanned PDF without text always goes to a person, because the AI's reading cannot be cross-checked.
- **Access:** online, everyone shares one login, and the approver types their name. On this PC there is no login, and the pages open only on this PC. A company would need a separate sign-in for each person.
- **Storage:** PDFs are kept inside the `invoices` table, which suits a demo, not thousands of invoices.
- **Same moment:** two copies of one invoice uploaded at the same second online could both pass the duplicate check.
- **n8n version on this PC:** this uses n8n 2.50.20 from npm, which now only gets security fixes. n8n recommends its Docker install for newer versions, so move to that before relying on it long term.
- **Free limits:** Google limits requests per minute and per day. The automation waits and retries, then sends the invoice to a person.

## Change and test

Edit `src/rules.js` for the rules, `src/page.js` for the page, and `build.js` for the workflow steps.

    node --test src/rules.test.js
    node test/e2e.js C:\Temp\invoice-test

To test the live online version, run `powershell -ExecutionPolicy Bypass -File .\test-online.ps1 https://<your n8n address>/webhook/`. It asks for the page login, then sends the 18 samples. Empty the `invoices` table first, or earlier samples will be flagged as duplicates.

Run `node build.js` to write new workflow files for this PC. For the online version, run:

    node build.js workflows-online https://generativelanguage.googleapis.com/v1beta/interactions 45 login
