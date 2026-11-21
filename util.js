/* Shared helpers: formats, numbering, names. Used by the app, the PDF engine and tests. */
(function (root) {
  'use strict';

  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MON = MONTHS.map(m => m.slice(0, 3));

  /* Dates are handled as 'YYYY-MM-DD' strings in local time. */
  function todayISO(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function parseISO(s) {
    if (typeof s !== 'string') return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return { y, m: mo, d };
  }
  function fmtDate(s) { /* 20 November 2026 */
    const p = parseISO(s); if (!p) return '';
    return p.d + ' ' + MONTHS[p.m - 1] + ' ' + p.y;
  }
  function fmtDateShort(s) { /* 20 Nov 2026 */
    const p = parseISO(s); if (!p) return '';
    return String(p.d).padStart(2, '0') + ' ' + MON[p.m - 1] + ' ' + p.y;
  }
  function addDays(s, n) {
    const p = parseISO(s); if (!p) return '';
    const d = new Date(p.y, p.m - 1, p.d + n);
    return todayISO(d);
  }
  function addMonths(s, n) {
    const p = parseISO(s); if (!p) return '';
    const target = new Date(p.y, p.m - 1 + n, 1);
    const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(p.d, last));
    return todayISO(target);
  }
  function cmpISO(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  /* Financial year (Indian convention): named by the year it ends. FY27 = Apr 2026 – Mar 2027. */
  function fyOf(s) {
    const p = parseISO(s); if (!p) return null;
    const end = p.m >= 4 ? p.y + 1 : p.y;
    return 'FY' + String(end % 100).padStart(2, '0');
  }
  function monthFolder(s) { /* 01 April … 12 March */
    const p = parseISO(s); if (!p) return null;
    const idx = ((p.m - 4 + 12) % 12) + 1;
    return String(idx).padStart(2, '0') + ' ' + MONTHS[p.m - 1];
  }

  /* Money */
  function toPaise(v) {
    if (typeof v === 'number') { if (!isFinite(v)) return null; return Math.round(v * 100); }
    if (typeof v !== 'string') return null;
    const s = v.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    const [r, p = ''] = s.split('.');
    return parseInt(r, 10) * 100 + parseInt((p + '00').slice(0, 2), 10);
  }
  function inr(paise, opts) { /* ₹1,00,000 or ₹1,00,000.50 */
    if (paise == null || !isFinite(paise)) return '';
    const neg = paise < 0; paise = Math.abs(Math.round(paise));
    const r = Math.floor(paise / 100), p = paise % 100;
    let s = String(r);
    if (s.length > 3) {
      const last3 = s.slice(-3); let rest = s.slice(0, -3);
      rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
      s = rest + ',' + last3;
    }
    const sym = (opts && opts.noSymbol) ? '' : '₹';
    return (neg ? '−' : '') + sym + s + (p ? '.' + String(p).padStart(2, '0') : '');
  }
  const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  function below100(n) { return n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''); }
  function below1000(n) {
    const h = Math.floor(n / 100), r = n % 100;
    return (h ? ONES[h] + ' Hundred' + (r ? ' ' : '') : '') + (r ? below100(r) : '');
  }
  function intWords(n) { /* Indian system: crore, lakh, thousand */
    if (n === 0) return 'Zero';
    const parts = [];
    const crore = Math.floor(n / 1e7); n %= 1e7;
    const lakh = Math.floor(n / 1e5); n %= 1e5;
    const thou = Math.floor(n / 1e3); n %= 1e3;
    if (crore) parts.push((crore >= 1000 ? intWords(crore) : below1000(crore)) + ' Crore');
    if (lakh) parts.push(below100(lakh) + ' Lakh');
    if (thou) parts.push(below100(thou) + ' Thousand');
    if (n) parts.push(below1000(n));
    return parts.join(' ');
  }
  function amountWords(paise) { /* "Forty Thousand" or "Ten and Fifty Paise" */
    if (paise == null || !isFinite(paise) || paise < 0) return '';
    paise = Math.round(paise);
    const r = Math.floor(paise / 100), p = paise % 100;
    if (r === 0 && p) return below100(p) + ' Paise';
    return intWords(r) + (p ? ' and ' + below100(p) + ' Paise' : '');
  }
  function rupeesLine(paise) { return paise == null ? '' : 'Rupees ' + amountWords(paise) + ' only'; }

  /* References and names */
  function refString(dir, type, fy, serial, rev) {
    return 'SA/' + dir + '/' + type + '/' + fy + '/' + String(serial).padStart(3, '0') + (rev ? '-R' + rev : '');
  }
  const HONORIFICS = /^(mr|mrs|ms|miss|dr|shri|smt|sri|prof|er|ar)\.?$/i;
  function shortName(name) {
    if (!name) return 'Recipient';
    const words = String(name).normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .split(/[\s._,/\\]+/).filter(w => w && !HONORIFICS.test(w))
      .map(w => w.replace(/[^A-Za-z0-9-]/g, '')).filter(Boolean);
    let s = words.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('-').replace(/-+/g, '-');
    if (s.length > 40) s = s.slice(0, 40).replace(/-[^-]*$/, '') || s.slice(0, 40);
    return s || 'Recipient';
  }
  function fileName(ref, recipient, projectId) {
    return ref.replace(/\//g, '-') + '_' + shortName(recipient) + (projectId ? '_' + projectId : '') + '.pdf';
  }
  function projectIdOf(n) { return 'P' + String(n).padStart(3, '0'); }
  function firstName(full) {
    const w = String(full || '').trim().split(/\s+/).filter(x => !HONORIFICS.test(x));
    return w[0] || String(full || '').trim();
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function cleanText(s, max) {
    s = String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    return max ? s.slice(0, max) : s;
  }

  const api = { MONTHS, todayISO, parseISO, fmtDate, fmtDateShort, addDays, addMonths, cmpISO, fyOf, monthFolder,
    toPaise, inr, amountWords, rupeesLine, refString, shortName, fileName, projectIdOf, firstName, escapeHtml, cleanText };
  root.U = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
