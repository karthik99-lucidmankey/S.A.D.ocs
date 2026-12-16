# Studio Adrah · Documents (POORI: Paper Out, On Record, Instantly) — backlog

## v1.2.0 (10 Dec 2026)
1. Payslips (I/PS): system-generated; one fixed component plus an optional second one (Bonus by default); no deductions; paid on, paid by and optional reference; net pay in words. Salary and month fill from the last payslip, else the confirmation or offer letter. Duplicate month and salary changes are flagged. Issue similar starts next month. Person page nudges when last month's payslip is missing.
2. Email any issued document to the address saved in Contacts (Register › Email, or right after issuing). Sent from the Google account that owns the server; replies go to the firm's email; marks the document Sent; logged.
3. A correction no longer counts the document it replaces (receipt balance on corrections).
4. Tests: document rules 38, attack 61 (6 new for email), payslip browser flow 7.

## v1.1.0 (22 Nov 2026)
1. View any issued document (and its signed copy) inside the app: Register › tap › View. Cancelled or replaced documents show a warning and can't be shared.
2. Security audit fixes (see the audit record): one document per double tap on Issue; formula guard kept when sheet rows are edited; built-in names refused as document types; reservation flooding capped; same hashing work for unknown usernames; easy passcodes refused; direction-override characters removed; impossible dates refused; replaced signed copies kept in Drive.
3. Phone data: records wiped when the sign-in ends or expires; drafts belong to the person who started them; signing out deletes drafts after a warning.
4. Roles: firm details, users, access list, sign-out-everywhere and activity need Google sign-in.
5. Recent activity (Settings › Tools): sign-ins, wrong passcodes, issues, downloads, changes.
6. The app refuses to run inside another website's frame.
7. setup() keeps the saved Google client ID if run again with the placeholder.
8. New guides: SECURITY.md (roles, release checklist, monthly checks), MIGRATION.md (move to Studio Adrah's accounts, restore drill).

## v1.0.1 (21 Nov 2026)
1. A dropped connection while issuing can no longer create a second number: the server remembers each completed issue for 6 hours and returns the same document if asked again.
2. If the app can't confirm a save, it says "Not confirmed" and Try again reuses the same number.
3. Offer letter: clearer pay labels ("Salary in probation", "Salary after").
4. Large requests are rejected cleanly; signed copies up to 15 MB.
5. Name expansion: Paper Out, On Record, Instantly.

## v1.0.0 (20 Nov 2026)
Documents: receipt, fee proposal, letter (client and team), offer letter, internship letter, internship certificate, probation confirmation, experience and relieving letter, circular, quotation number.
Register with statuses, share/download again, signed copies, issue similar, correct and reissue (R1), cancel, verify a copy. Contacts with person and client pages, next-document prompts, project balances. Google and passcode sign-in, Drive filing by direction / type / FY / month.

## Pending
1. Quotation sheet: separate discussion once v1 is signed off.
2. Standard client terms: discuss with Rahul after the prototype demo, then add to fee proposals.
3. CoA and Udyam numbers: Settings and Rahul's person record, after the demo.
4. DigiLocker test with Rahul: confirm on-screen step labels and the visible signature position.

## Later
Payment request, change order, handover certificate, probation extension letter.

## Known limits
- Text in scripts other than Latin (Telugu, Hindi) prints as "?"; the preview warns first.
- Issuing needs internet; drafts and previews work offline.
- Phones signed in to several Google accounts must choose the right one at sign-in.
- Numbering depends on the Apps Script server; if Google is down, issue later.
