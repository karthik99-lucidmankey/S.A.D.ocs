/* Studio Adrah · Documents — app shell, screens and flows. */
(function () {
  'use strict';
  const { h, icon, sheet, closeSheet, toast } = self.UI;
  const U = self.U, D = self.Docs, A = self.Api, CFG = self.APP_CONFIG || {};
  const V = '1.2.0';
  const $app = document.getElementById('app');
  // never run inside another site's frame (it could trick a tap or read nothing, but must not show records)
  if (window.top !== window.self) { $app.replaceChildren(h('div', { class: 'boot' }, h('p', { text: 'Studio Adrah Documents can only be opened directly, not inside another website.' }))); return; }

  /* ====================== state ====================== */
  const S = {
    session: A.store.get('session', null),
    data: A.store.get('data', null) || { settings: {}, people: [], clients: [], projects: [], register: [], users: [], allowlist: [] },
    drafts: A.store.get('drafts', {}) || {},
    online: navigator.onLine,
    loading: false,
    expanded: {},
    regFilter: { q: '', side: 'all', fy: '', type: '', status: '' },
    contactsTab: 'team',
    lastIssued: null, // { row, bytes }
  };
  const persistData = () => A.store.set('data', S.data);
  const persistDrafts = () => A.store.set('drafts', S.drafts);
  const EMPTY = () => ({ settings: {}, people: [], clients: [], projects: [], register: [], users: [], allowlist: [] });
  function tokenExp(t) {
    try { const p = String(t).split('.')[0].replace(/-/g, '+').replace(/_/g, '/'); return +JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4))).e || 0; } catch (e) { return 0; }
  }
  // records cached on the phone go as soon as the sign-in ends; drafts stay for the same person only
  function wipeRecords() { S.session = null; A.store.del('session'); A.store.del('data'); S.data = EMPTY(); S.lastIssued = null; viewCache.clear(); }
  function myDrafts() { const me = S.session && S.session.me && S.session.me.id; return Object.values(S.drafts).filter(d => T(d.typeKey) && d.owner === me); }
  function claimDrafts() {
    const me = S.session && S.session.me && S.session.me.id; if (!me) return;
    let changed = false;
    for (const id in S.drafts) { const d = S.drafts[id]; if (!d.owner) { d.owner = me; changed = true; } else if (d.owner !== me) { delete S.drafts[id]; changed = true; } }
    if (changed) persistDrafts();
  }
  function sessionLive() { if (S.session && tokenExp(S.session.token) > Date.now()) return true; if (S.session) wipeRecords(); return false; }
  self.onSessionExpired = msg => {
    // the server ended a sign-in that hadn't run out yet (sign out everywhere, passcode reset, access removed): drafts go too
    const revoked = S.session && tokenExp(S.session.token) > Date.now();
    wipeRecords(); if (revoked) { S.drafts = {}; A.store.del('drafts'); }
    toast(msg || 'Please sign in again.', 'warn'); go('#/signin');
  };

  const LABEL = { RC: 'Receipt', FP: 'Fee proposal', LT: 'Letter', QT: 'Quotation no.', OL: 'Offer letter', IL: 'Internship letter', IC: 'Internship certificate', PC: 'Confirmation', XL: 'Experience letter', CR: 'Circular', PS: 'Payslip' };
  const typeKeyOf = r => r.typeKey || (r.type === 'LT' ? 'LT_' + r.dir : r.type);
  const T = k => D.T[k];
  const live = r => D.LIVE(r.status);

  /* ====================== assets ====================== */
  let assetsP = null, pdfjsP = null;
  const viewCache = new Map(); // opened PDFs, in memory only
  function loadAssets() {
    if (!assetsP) {
      const get = u => fetch(u + '?v=' + V).then(r => { if (!r.ok) throw new Error('asset ' + u); return r.arrayBuffer(); }).then(b => new Uint8Array(b));
      assetsP = Promise.all(['Montserrat-400.ttf', 'Montserrat-500.ttf', 'Montserrat-600.ttf', 'logo.png', 'watermark.png'].map(get))
        .then(([a, b, c, l, w]) => ({ metrics: self.FONT_METRICS, fonts: { 400: a, 500: b, 600: c }, logo: l, watermark: w }))
        .catch(e => { assetsP = null; throw e; });
    }
    return assetsP;
  }
  function pdfjs() {
    if (!pdfjsP) pdfjsP = import('./pdf.min.js?v=' + V).then(m => { m.GlobalWorkerOptions.workerSrc = './pdf.worker.min.js?v=' + V; return m; }).catch(e => { pdfjsP = null; throw e; });
    return pdfjsP;
  }

  /* ====================== routing ====================== */
  function go(hash, replace) { if (location.hash === hash) render(); else if (replace) location.replace(hash); else location.hash = hash; }
  window.addEventListener('hashchange', () => { closeSheet(); render(); });
  window.addEventListener('online', () => { S.online = true; banner(); if (S.session) refresh(true); });
  window.addEventListener('offline', () => { S.online = false; banner(); });

  function render() {
    const hash = location.hash || '#/';
    if (!sessionLive() && hash !== '#/signin') return go('#/signin', true);
    const parts = hash.slice(2).split('/');
    const r = parts[0] || '';
    let view;
    try {
      if (r === 'signin') view = vSignIn();
      else if (r === '' || r === 'home') view = vHome();
      else if (r === 'new') view = vNew(parts[1], parts[2]);
      else if (r === 'draft') view = vForm(parts[1]);
      else if (r === 'preview') view = vPreview(parts[1]);
      else if (r === 'register') view = vRegister();
      else if (r === 'sign') view = vSign(parts[1]);
      else if (r === 'view') view = vView(parts[1], parts[2]);
      else if (r === 'contacts') view = vContacts();
      else if (r === 'person') view = vPerson(parts[1]);
      else if (r === 'client') view = vClient(parts[1]);
      else if (r === 'settings') view = vSettings();
      else view = vHome();
    } catch (e) { console.error(e); view = vError(e); }
    if (!view) return;
    $app.replaceChildren(view);
    banner();
    window.scrollTo(0, 0);
  }

  function shell(active, title, body, opts) {
    opts = opts || {};
    const nav = [['New', 'plus', '#/'], ['Register', 'list', '#/register'], ['Contacts', 'users', '#/contacts'], ['Settings', 'settings', '#/settings']];
    const tabs = h('nav', { class: 'tabs', 'aria-label': 'Main' }, nav.map(([n, ic, href]) => h('a', { href, class: 'tab' + (active === n ? ' on' : ''), 'aria-current': active === n ? 'page' : false }, icon(ic, 24), h('span', { text: n }))));
    const rail = h('nav', { class: 'rail', 'aria-label': 'Main' }, h('div', { class: 'rail-brand' }, h('img', { src: 'logo.png?v=' + V, alt: 'Studio Adrah', width: 112, height: 45 })),
      nav.map(([n, ic, href]) => h('a', { href, class: 'rail-item' + (active === n ? ' on' : ''), 'aria-current': active === n ? 'page' : false }, icon(ic, 22), h('span', { text: n }))));
    const head = h('header', { class: 'bar' }, opts.back ? h('a', { href: opts.back, class: 'iconbtn back', 'aria-label': 'Back' }, icon('back', 24)) : null,
      h('h1', { class: 'title', text: title }), opts.right || null);
    return h('div', { class: 'layout' + (opts.wide ? ' wide' : '') }, rail, h('div', { class: 'main' }, head, h('main', { class: 'content', id: 'content' }, body), opts.footer || null), opts.noTabs ? null : tabs);
  }
  function banner() {
    let b = document.getElementById('offline');
    if (S.online) { if (b) b.remove(); return; }
    if (!b) { b = h('div', { id: 'offline', role: 'status' }, icon('cloudoff', 18), h('span', { text: 'Offline. You can fill in and preview; issuing needs internet.' })); document.body.prepend(b); }
  }
  function vError(e) { return shell('', 'Something went wrong', h('div', { class: 'stack' }, h('p', { class: 'muted', text: 'This screen could not be shown. Your drafts are safe.' }), h('a', { href: '#/', class: 'btn', text: 'Go to New document' }))); }

  /* ====================== data ====================== */
  async function refresh(silent) {
    if (!S.session || S.loading) return;
    S.loading = true;
    try {
      const r = await A.call('bootstrap');
      S.data = { settings: r.settings, people: r.people, clients: r.clients, projects: r.projects, register: r.register, users: r.users, allowlist: r.allowlist, serverToday: r.serverToday };
      persistData();
      const h0 = location.hash; const quiet = /^#\/(draft|preview|new|sign|view)/.test(h0);
      if (!document.querySelector('.sheet-wrap') && !quiet) render();
    } catch (e) { if (!silent && e.code !== 'SESSION') toast(e.message, 'warn'); }
    finally { S.loading = false; }
  }
  function isEditing() { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && location.hash.startsWith('#/draft'); }
  function upsertRow(row) { const i = S.data.register.findIndex(r => r.id === row.id); if (i >= 0) S.data.register[i] = row; else S.data.register.push(row); persistData(); }
  function ctxBase(now) { const d = S.data; return { people: d.people || [], clients: d.clients || [], projects: d.projects || [], register: d.register || [], settings: d.settings || {}, now: now || new Date() }; }
  const pad = (n, w) => String(n).padStart(w, '0');
  function maxNum(list, re) { return (list || []).reduce((m, x) => { const k = re.exec(x.id || ''); return k ? Math.max(m, +k[1]) : m; }, 0); }
  function predictIds() {
    const d = S.data;
    return { client: 'C' + pad(maxNum(d.clients, /^C(\d+)$/) + 1, 3), person: 'SA-' + pad(maxNum(d.people, /^SA-(\d+)$/) + 1, 2),
      project: 'P' + pad(Math.max(+(d.settings && d.settings.nextProjectNumber) || 1, maxNum(d.projects, /^P(\d+)$/) + 1), 3) };
  }
  /* Context with draft's new contacts merged in (with predicted IDs) and data remapped */
  function draftCtx(dr, now) {
    const ctx = ctxBase(now); const ne = dr.newEntities || {}; const map = {}; const pid = predictIds();
    ctx.clients = ctx.clients.slice(); ctx.projects = ctx.projects.slice(); ctx.people = ctx.people.slice();
    if (ne.client) { map[ne.client.id] = pid.client; ctx.clients.push(Object.assign({}, ne.client, { id: pid.client })); }
    if (ne.project) { map[ne.project.id] = pid.project; ctx.projects.push(Object.assign({}, ne.project, { id: pid.project, clientId: map[ne.project.clientId] || ne.project.clientId, totalAgreed: U.toPaise(ne.project.totalAgreed) || null })); }
    if (ne.person) { map[ne.person.id] = pid.person; ctx.people.push(Object.assign({}, ne.person, { id: pid.person })); }
    const data = remap(dr.data, map); if (dr.supersedes) data._editingRowId = dr.supersedes; // a correction doesn't count the document it replaces
    return { ctx, data, map };
  }
  function remap(obj, map) { const o = {}; for (const k in obj) o[k] = typeof obj[k] === 'string' && map[obj[k]] ? map[obj[k]] : obj[k]; return o; }

  /* ====================== drafts ====================== */
  function newDraft(typeKey, preset, extra) {
    const t = T(typeKey); if (!t) return null;
    const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    let data = Object.assign({}, t.defaults(ctxBase()), preset || {});
    // a correction keeps the original's details exactly; anything else is filled from the records
    if (t.prefill && (data.personId || data.projectId) && !(extra && extra.supersedes)) data = t.prefill(data, ctxBase());
    S.drafts[id] = Object.assign({ id, typeKey, data, newEntities: {}, updatedAt: Date.now(), owner: S.session && S.session.me && S.session.me.id }, extra || {});
    persistDrafts();
    return id;
  }
  let saveTimer = null;
  function touch(dr) { dr.updatedAt = Date.now(); clearTimeout(saveTimer); saveTimer = setTimeout(() => { persistDrafts(); const el = document.getElementById('saved'); if (el) { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 600); } }, 300); }
  function dropDraft(id) { delete S.drafts[id]; persistDrafts(); }
  function draftTitle(dr) {
    const t = T(dr.typeKey); const { ctx, data } = draftCtx(dr);
    const who = data.clientId ? (D.byId(ctx.clients, data.clientId) || {}).name : data.personId ? (D.byId(ctx.people, data.personId) || {}).name : data.recipient || data.title;
    return t.label + (who ? ' for ' + who : '');
  }
  function ago(ms) { const m = Math.round((Date.now() - ms) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const hr = Math.round(m / 60); if (hr < 24) return hr + ' h ago'; return Math.round(hr / 24) + ' d ago'; }

  /* ====================== sign in ====================== */
  function vSignIn() {
    if (S.session) { go('#/', true); return null; }
    const err = h('p', { class: 'err', role: 'alert' });
    const gbox = h('div', { class: 'gbtn' });
    const pass = h('form', { class: 'stack hidden', autocomplete: 'on', onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      const btn = pass.querySelector('button'); btn.disabled = true; btn.textContent = 'Signing in…';
      try { const r = await A.call('loginPasscode', { username: pass.username.value, passcode: pass.passcode.value }); signedIn(r); }
      catch (x) { err.textContent = x.message; btn.disabled = false; btn.textContent = 'Sign in'; pass.passcode.value = ''; pass.passcode.focus(); }
    } },
      field('Username', h('input', { name: 'username', id: 'su', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', required: true, maxlength: 32 }), 'su'),
      field('Passcode', h('input', { name: 'passcode', id: 'sp', type: 'password', autocomplete: 'current-password', required: true, maxlength: 128 }), 'sp'),
      h('button', { class: 'btn primary', type: 'submit', text: 'Sign in' }));
    const toggle = h('button', { class: 'btn', type: 'button', text: 'Use username and passcode', onclick: () => { pass.classList.toggle('hidden'); toggle.classList.toggle('hidden'); pass.username.focus(); } });
    const view = h('div', { class: 'signin' },
      h('div', { class: 'signin-card' },
        h('img', { src: 'logo.png?v=' + V, alt: 'Studio Adrah', class: 'signin-logo', width: 220, height: 88 }),
        h('p', { class: 'tagline', text: 'ARCHITECTURE | INTERIORS' }),
        h('h1', { class: 'signin-title', text: 'Documents' }),
        h('p', { class: 'muted center', text: 'Letters, receipts and proposals, issued and filed in one place.' }),
        h('div', { class: 'stack' }, gbox, toggle, pass, err),
        h('p', { class: 'fine center', text: 'Access is limited to Studio Adrah admins.' })),
      h('footer', { class: 'signin-foot', text: 'POORI · v' + V }));
    setupGoogle(gbox, err);
    return view;
  }
  function setupGoogle(box, err) {
    if (!CFG.GOOGLE_CLIENT_ID || /PASTE/.test(CFG.GOOGLE_CLIENT_ID)) { box.appendChild(h('p', { class: 'fine', text: 'Google sign-in is not set up yet.' })); return; }
    const init = () => {
      try {
        google.accounts.id.initialize({ client_id: CFG.GOOGLE_CLIENT_ID, ux_mode: 'popup', auto_select: false, cancel_on_tap_outside: true,
          callback: async resp => { err.textContent = ''; try { const r = await A.call('loginGoogle', { idToken: resp.credential }); signedIn(r); } catch (x) { err.textContent = x.message; } } });
        google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', shape: 'rectangular', text: 'signin_with', logo_alignment: 'left', width: Math.min(360, box.clientWidth || 320) });
      } catch (e) { box.textContent = 'Google sign-in could not load. Use username and passcode.'; }
    };
    if (self.google && google.accounts) return setTimeout(init);
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = init;
    s.onerror = () => { box.textContent = 'Google sign-in could not load. Check the connection, or use username and passcode.'; };
    document.head.appendChild(s);
  }
  function signedIn(r) {
    S.session = { token: r.token, me: r.me }; A.store.set('session', S.session);
    if (S.data && S.data._owner && S.data._owner !== r.me.id) S.data = EMPTY();
    claimDrafts();
    go('#/', true); refresh().then(() => { S.data._owner = r.me.id; persistData(); });
  }

  /* ====================== home ====================== */
  function vHome() {
    const drafts = myDrafts().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
    const tile = k => { const t = T(k); return h('a', { href: '#/new/' + k, class: 'tile' }, icon(t.icon, 24), h('span', { class: 'tile-l', text: t.label }), t.hint ? h('span', { class: 'tile-h', text: t.hint }) : null); };
    const row = k => { const t = T(k); return h('a', { href: '#/new/' + k, class: 'rtile' }, icon(t.icon, 20), h('span', { text: t.label })); };
    const recent = (S.data.register || []).filter(r => r.type !== 'QT').sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt))).slice(0, 3);
    const body = h('div', { class: 'stack lg' },
      drafts.length ? h('section', { class: 'stack sm' }, drafts.map(d => h('div', { class: 'draft' },
        h('a', { href: '#/draft/' + d.id, class: 'draft-main' }, icon('clock', 22), h('span', { class: 'col' }, h('b', { text: 'Continue draft' }), h('span', { class: 'muted', text: draftTitle(d) + ' · ' + ago(d.updatedAt) })), icon('chev', 20)),
        h('button', { class: 'iconbtn', type: 'button', 'aria-label': 'Discard draft', onclick: () => confirmSheet('Discard this draft?', draftTitle(d), 'Discard', () => { dropDraft(d.id); render(); }, true) }, icon('x', 20))))) : null,
      sec('For a client', h('div', { class: 'grid3' }, D.ORDER.client.map(tile))),
      sec('For the team', h('div', { class: 'grid2' }, D.ORDER.team.map(row))),
      recent.length ? sec('Recently issued', h('div', { class: 'card list' }, recent.map(r => h('div', { class: 'li' },
        h('button', { class: 'li-main', type: 'button', onclick: () => rowActions(r) }, h('b', { text: rowTitle(r) }), h('span', { class: 'muted small', text: r.ref + ' · ' + U.fmtDateShort(r.docDate) })),
        live(r) ? h('button', { class: 'link', type: 'button', text: 'Issue similar', onclick: () => issueSimilar(r) }) : null))), h('a', { href: '#/register', class: 'link', text: 'View all' })) : null);
    return shell('New', 'New document', body, { right: h('span', { class: 'who', text: (S.session.me && S.session.me.name) || '' }) });
  }
  function sec(title, inner, right) { return h('section', { class: 'stack sm' }, h('div', { class: 'sec-h' }, h('h2', { text: title }), right || null), inner); }
  function rowTitle(r) { const a = r.amount != null && r.amount !== '' && ['RC', 'FP', 'QT'].includes(r.type) ? ' · ' + U.inr(+r.amount) : ''; return (LABEL[r.type] || r.type) + ' · ' + (r.recipient || '—') + a; }

  /* ====================== new / form ====================== */
  function vNew(k, preset) {
    if (!T(k)) { go('#/', true); return null; }
    let p = {};
    // a link may pre-select a person, client or project by ID, nothing else
    if (preset) { try { const raw = JSON.parse(decodeURIComponent(preset)); ['personId', 'clientId', 'projectId'].forEach(k => { if (typeof raw[k] === 'string' && /^(SA-\d{2,4}|C\d{3,5}|P\d{3,5})$/.test(raw[k])) p[k] = raw[k]; }); } catch (e) {} }
    const id = newDraft(k, p);
    go('#/draft/' + id, true); return null;
  }

  function vForm(id) {
    const dr = S.drafts[id];
    if (!dr || !T(dr.typeKey) || dr.owner !== S.session.me.id) { toast('That draft no longer exists.'); go('#/', true); return null; }
    const t = T(dr.typeKey);
    const errs = dr.showErrors ? t.validate(draftCtx(dr).data, draftCtx(dr).ctx) : {};
    const updaters = [];
    const ctxNow = () => draftCtx(dr);
    const onChange = (structural) => { touch(dr); if (structural) rerender(); else updaters.forEach(f => f()); schedulePreview(); };
    const rerender = () => { const y = window.scrollY; const act = document.activeElement && document.activeElement.id; render(); window.scrollTo(0, y); if (act) { const el = document.getElementById(act); if (el) el.focus({ preventScroll: true }); } };
    const F = { dr, errs, onChange, updaters, ctxNow };

    const sections = t.sections.map((s, si) => {
      const fields = s.fields.filter(f => !f.showIf || f.showIf(dr.data));
      const key = dr.id + ':' + si;
      const collapsed = s.collapsed && !S.expanded[key] && !fields.some(f => errs[f.k]);
      if (collapsed) {
        const summary = fields.map(f => summaryOf(f, dr, ctxNow())).filter(Boolean);
        return h('section', { class: 'fsec' }, h('button', { type: 'button', class: 'fsec-c', 'aria-expanded': 'false', onclick: () => { S.expanded[key] = true; rerender(); } },
          h('span', { class: 'col' }, h('span', { class: 'fsec-t', text: s.title }), h('span', { class: 'muted small', text: summary.join(' · ') || 'Tap to set' })), icon('down', 20)));
      }
      const halfGroup = []; const out = [];
      const flush = () => { if (halfGroup.length) { out.push(h('div', { class: 'row2' }, halfGroup.splice(0))); } };
      fields.forEach(f => { const el = fieldEl(f, F); if (f.half) { halfGroup.push(el); if (halfGroup.length === 2) flush(); } else { flush(); out.push(el); } });
      flush();
      return h('section', { class: 'fsec' }, h('div', { class: 'sec-h' }, h('h2', { text: s.title }), s.collapsed ? h('button', { type: 'button', class: 'link small', text: 'Done', onclick: () => { S.expanded[key] = false; rerender(); } }) : null), h('div', { class: 'stack' }, out));
    });
    const warns = (t.warnings ? t.warnings(ctxNow().data, ctxNow().ctx) : []);
    const corr = dr.supersedes ? (S.data.register.find(r => r.id === dr.supersedes) || {}) : null;
    const body = h('div', { class: 'form stack lg' },
      corr ? h('div', { class: 'note warn' }, icon('redo', 20), h('span', { text: 'Correcting ' + corr.ref + '. The original will be marked Superseded and this one issued as the next revision.' })) : null,
      sections,
      warns.length ? h('div', { class: 'note warn' }, icon('alert', 20), h('div', { class: 'col' }, warns.map(w => h('span', { text: w })))) : null,
      Object.keys(errs).length ? h('p', { class: 'err', role: 'alert', text: 'Fix the highlighted fields to continue.' }) : null);
    const footer = h('div', { class: 'bottombar' }, h('button', { class: 'btn primary block', type: 'button', text: t.noPdf ? 'Review' : 'Preview', onclick: () => toPreview(dr) }));
    const right = h('span', { id: 'saved', class: 'saved' }, icon('cloud', 16), 'Draft saved');
    const view = shell('New', (dr.supersedes ? 'Correct ' : '') + t.label, body, { back: '#/', right, footer, noTabs: true, wide: true });
    // live preview pane on large screens
    const pane = h('aside', { class: 'livepane', 'aria-label': 'Live preview' }, h('div', { class: 'muted small', text: 'Live preview' }), h('div', { id: 'livepages', class: 'pages' }));
    view.querySelector('.main').appendChild(pane);
    setTimeout(schedulePreview, 50);
    return view;

    function schedulePreview() {
      if (!window.matchMedia('(min-width: 1100px)').matches || t.noPdf) return;
      clearTimeout(vForm._pt); vForm._pt = setTimeout(async () => {
        const host = document.getElementById('livepages'); if (!host) return;
        try { const { bytes } = await buildPdf(dr, null, null); await drawPages(bytes, host, 1); } catch (e) { /* incomplete draft */ }
      }, 700);
    }
  }

  function summaryOf(f, dr, cx) {
    const v = dr.data[f.k]; if (v == null || v === '') return '';
    if (f.type === 'signatory' || f.type === 'manager') { const p = D.byId(cx.ctx.people, cx.data[f.k]); return p ? (f.type === 'signatory' ? 'Signed by ' : 'Reports to ') + p.name : ''; }
    if (f.type === 'toggle') return v ? f.label : '';
    if (f.type === 'date') return f.label + ' ' + U.fmtDateShort(v);
    if (f.type === 'money') return f.label + ' ' + U.inr(U.toPaise(v));
    if (f.type === 'int') return f.label.replace(/\(.*\)/, '').trim() + ' ' + v;
    if (typeof v === 'string') return v.length > 40 ? v.slice(0, 40) + '…' : v;
    return '';
  }

  /* ---------- field components ---------- */
  let fid = 0;
  function field(label, control, id, opts) {
    opts = opts || {};
    return h('div', { class: 'field' + (opts.err ? ' has-err' : '') },
      h('div', { class: 'f-top' }, h('label', { for: id, text: label }), opts.tag ? h('span', { class: 'f-tag', text: opts.tag }) : null),
      control, opts.help ? h('span', { class: 'help', text: opts.help }) : null, opts.err ? h('span', { class: 'f-err', text: opts.err }) : null, opts.extra || null);
  }
  function tagOf(f) { return f.required ? 'Required' : (f.optional || /optional/i.test(f.label || '')) ? '' : ''; }

  function fieldEl(f, F) {
    const { dr, errs, onChange } = F; const d = dr.data; const id = 'f-' + f.k + '-' + (++fid);
    const err = errs[f.k];
    const set = (v, structural) => { d[f.k] = v; onChange(structural); };
    switch (f.type) {
      case 'text': {
        const inp = h('input', { id, value: d[f.k] || '', maxlength: f.max || 200, placeholder: f.placeholder || '', autocomplete: 'off', 'aria-invalid': err ? 'true' : false,
          oninput: e => set(U.cleanText(e.target.value, f.max)) });
        const sug = f.suggest ? h('div', { class: 'chips small' }, f.suggest.map(s => h('button', { type: 'button', class: 'chip', text: s, onclick: () => { inp.value = s; set(s); } }))) : null;
        return field(f.label, inp, id, { err, tag: tagOf(f), extra: sug });
      }
      case 'textarea': {
        const ta = h('textarea', { id, rows: f.rows || 3, maxlength: f.max || 2000, 'aria-invalid': err ? 'true' : false, oninput: e => set(U.cleanText(e.target.value, f.max)) });
        ta.value = d[f.k] || '';
        return field(f.label, ta, id, { err, tag: tagOf(f), help: f.help });
      }
      case 'date': {
        const inp = h('input', { id, type: 'date', value: d[f.k] || '', 'aria-invalid': err ? 'true' : false, onchange: e => set(e.target.value), oninput: e => { d[f.k] = e.target.value; touch(dr); } });
        return field(f.label, inp, id, { err, tag: tagOf(f) });
      }
      case 'int': {
        const inp = h('input', { id, inputmode: 'numeric', pattern: '[0-9]*', value: d[f.k] == null ? '' : d[f.k], maxlength: 3, 'aria-invalid': err ? 'true' : false,
          oninput: e => { const v = e.target.value.replace(/\D/g, ''); e.target.value = v; set(v === '' ? '' : +v); } });
        return field(f.label, inp, id, { err, tag: tagOf(f) });
      }
      case 'money': {
        const words = h('span', { class: 'words' });
        const upd = () => { const p = U.toPaise(d[f.k]); words.textContent = p != null && p > 0 ? U.rupeesLine(p) : (d[f.k] ? 'Check the amount' : ''); };
        const inp = h('input', { id, inputmode: 'decimal', value: d[f.k] || '', maxlength: 16, autocomplete: 'off', class: f.k === 'amount' ? 'big' : '', 'aria-invalid': err ? 'true' : false,
          oninput: e => { const v = e.target.value.replace(/[^0-9.,]/g, ''); if (v !== e.target.value) e.target.value = v; set(v); } });
        F.updaters.push(upd); upd();
        return field(f.label, h('div', { class: 'money' }, h('span', { class: 'cur', text: '₹' }), inp, f.suffix ? h('span', { class: 'suffix', text: f.suffix }) : null), id, { err, tag: tagOf(f), extra: f.words !== false ? words : null });
      }
      case 'chips': {
        const opts = f.options.slice(); const cur = d[f.k];
        const other = f.allowOther && cur && !opts.includes(cur);
        const grp = h('div', { class: 'chips', role: 'radiogroup', 'aria-labelledby': id },
          opts.map(o => chip(o, cur === o, () => set(o, true))),
          f.allowOther ? chip('Other', other, () => set(other ? cur : ' ', true)) : null);
        const otherInp = other ? h('input', { value: cur.trim(), maxlength: 60, 'aria-label': f.label + ' (other)', placeholder: 'Type the ' + f.label.toLowerCase(), oninput: e => set(U.cleanText(e.target.value, 60) || ' ') }) : null;
        return h('div', { class: 'field' + (err ? ' has-err' : '') }, h('div', { class: 'f-top' }, h('span', { class: 'lbl', id, text: f.label }), f.required ? h('span', { class: 'f-tag', text: 'Required' }) : null), grp, otherInp, err ? h('span', { class: 'f-err', text: err }) : null);
      }
      case 'toggle': {
        const on = !!d[f.k];
        return h('button', { type: 'button', class: 'switch-row', role: 'switch', 'aria-checked': on ? 'true' : 'false', onclick: () => set(!on, true) }, h('span', { text: f.label }), h('span', { class: 'switch' + (on ? ' on' : '') }));
      }
      case 'checklist': return checklistEl(f, F, err);
      case 'feeRows': return feeRowsEl(f, F, err);
      case 'client': return clientEl(f, F, err);
      case 'project': return projectEl(f, F, err);
      case 'person': return personEl(f, F, err);
      case 'signatory': case 'manager': {
        const ppl = (S.data.people || []).filter(p => p.active !== false && (f.type === 'signatory' ? p.isSignatory : (p.isManager || p.isSignatory)));
        if (!ppl.length) return h('p', { class: 'muted small', text: 'No ' + (f.type === 'signatory' ? 'signatories' : 'managers') + ' set. Add one in Contacts.' });
        return h('div', { class: 'field' }, h('div', { class: 'f-top' }, h('span', { class: 'lbl', text: f.label })), h('div', { class: 'chips' }, ppl.map(p => chip(p.name, d[f.k] === p.id, () => set(p.id, true)))));
      }
      case 'towards': {
        const cx = F.ctxNow(); const fin = cx.data.projectId ? D.projectFinance(cx.ctx, cx.data.projectId) : null;
        const sugg = (fin && fin.stages.length ? fin.stages.map((s, i) => 'Stage ' + (i + 1) + ' – ' + s.stage) : []).concat(['Advance', 'Part payment', 'Final payment']);
        const inp = h('input', { id, value: d[f.k] || '', maxlength: f.max || 120, autocomplete: 'off', 'aria-invalid': err ? 'true' : false, oninput: e => set(U.cleanText(e.target.value, f.max)) });
        return field(f.label, inp, id, { err, tag: 'Required', extra: h('div', { class: 'chips small' }, sugg.map(s => chip(s, d[f.k] === s, () => { set(s, true); }))) });
      }
      case 'month': {
        // the current month and the 12 before it, newest first
        const now = U.todayISO(new Date()).slice(0, 7); const opts = []; for (let i = 0; i <= 12; i++) opts.push(D.monthShift(now, -i));
        if (D.isMonth(d[f.k]) && !opts.includes(d[f.k])) opts.push(d[f.k]);
        const sel = h('select', { id, 'aria-invalid': err ? 'true' : false, onchange: e => set(e.target.value, true) }, opts.map(m => h('option', { value: m, text: D.monthLabel(m), selected: d[f.k] === m })));
        return field(f.label, sel, id, { err, tag: tagOf(f) });
      }
      case 'netpay': {
        const box = h('div', { class: 'balance' });
        const upd = () => { const a = U.toPaise(d.fixed) || 0, b = U.toPaise(d.otherAmount) || 0; box.replaceChildren(h('div', { class: 'kv b' }, h('span', { text: 'Net pay' }), h('span', { text: U.inr(a + b) })), a + b > 0 ? h('span', { class: 'muted small', text: U.rupeesLine(a + b) }) : null); };
        F.updaters.push(upd); upd(); return box;
      }
      case 'balance': {
        const box = h('div', { class: 'balance' });
        const upd = () => {
          const cx = F.ctxNow(); box.replaceChildren();
          if (!cx.data.projectId) { box.appendChild(h('span', { class: 'muted small', text: 'Pick a project to see its balance.' })); return; }
          const fin = D.projectFinance(cx.ctx, cx.data.projectId); const a = U.toPaise(d.amount) || 0; const after = fin.received + a;
          const kv = (k, v, b) => h('div', { class: 'kv' + (b ? ' b' : '') }, h('span', { text: k }), h('span', { text: v }));
          if (fin.agreed != null) box.append(kv('Agreed total', U.inr(fin.agreed)), kv('Received so far', U.inr(fin.received)), kv('Balance after this', U.inr(Math.max(0, fin.agreed - after)), true));
          else box.append(kv('Received so far', U.inr(fin.received)), kv('After this', U.inr(after), true), h('span', { class: 'muted small', text: 'No agreed total for this project yet. Add one on the client page, or issue a fee proposal.' }));
        };
        F.updaters.push(upd); upd(); return box;
      }
    }
    return h('div');
  }
  function chip(label, on, onclick) { return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), role: 'radio', 'aria-checked': on ? 'true' : 'false', onclick }, on ? icon('check', 16) : null, h('span', { text: label })); }

  function checklistEl(f, F, err) {
    const d = F.dr.data; if (!Array.isArray(d[f.k])) d[f.k] = [];
    const list = d[f.k];
    const rows = list.map((it, i) => h('div', { class: 'checkrow' },
      h('input', { type: 'checkbox', checked: it.on ? true : false, 'aria-label': 'Include item ' + (i + 1), onchange: e => { it.on = e.target.checked; F.onChange(); } }),
      h('textarea', { rows: 2, maxlength: 240, 'aria-label': 'Item ' + (i + 1), oninput: e => { it.text = U.cleanText(e.target.value, 240); F.onChange(); } }, it.text || ''),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove item ' + (i + 1), onclick: () => { list.splice(i, 1); F.onChange(true); } }, icon('x', 18))));
    return h('div', { class: 'field' + (err ? ' has-err' : '') }, h('div', { class: 'f-top' }, h('span', { class: 'lbl', text: f.label }), h('span', { class: 'f-tag', text: 'Required' })),
      h('div', { class: 'stack sm' }, rows), list.length < 20 ? h('button', { type: 'button', class: 'btn ghost', onclick: () => { list.push({ text: '', on: true }); F.onChange(true); } }, icon('plus', 18), 'Add item') : null,
      err ? h('span', { class: 'f-err', text: err }) : null);
  }
  function feeRowsEl(f, F, err) {
    const d = F.dr.data; if (!Array.isArray(d[f.k])) d[f.k] = [];
    const list = d[f.k];
    const total = h('div', { class: 'kv b total' });
    const upd = () => { const t = list.reduce((a, r) => a + (U.toPaise(r.amount) || 0), 0); total.replaceChildren(h('span', { text: 'Total' }), h('span', { text: U.inr(t) + (t ? ' · ' + U.rupeesLine(t) : '') })); };
    F.updaters.push(upd); upd();
    const rows = list.map((r, i) => h('div', { class: 'feerow' },
      h('div', { class: 'feerow-h' }, h('span', { class: 'muted small', text: 'Stage ' + (i + 1) }), h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove stage ' + (i + 1), onclick: () => { list.splice(i, 1); F.onChange(true); } }, icon('x', 18))),
      h('input', { value: r.stage || '', maxlength: 80, placeholder: 'Stage name', 'aria-label': 'Stage ' + (i + 1) + ' name', oninput: e => { r.stage = U.cleanText(e.target.value, 80); F.onChange(); } }),
      h('div', { class: 'row2' },
        h('input', { value: r.payable || '', maxlength: 80, placeholder: 'Payable when', 'aria-label': 'Stage ' + (i + 1) + ' payable when', oninput: e => { r.payable = U.cleanText(e.target.value, 80); F.onChange(); } }),
        h('div', { class: 'money' }, h('span', { class: 'cur', text: '₹' }), h('input', { value: r.amount || '', inputmode: 'decimal', maxlength: 14, 'aria-label': 'Stage ' + (i + 1) + ' amount', oninput: e => { const v = e.target.value.replace(/[^0-9.,]/g, ''); e.target.value = v; r.amount = v; F.onChange(); } })))));
    return h('div', { class: 'field' + (err ? ' has-err' : '') }, h('div', { class: 'f-top' }, h('span', { class: 'lbl', text: f.label }), h('span', { class: 'f-tag', text: 'Required' })),
      h('div', { class: 'stack sm' }, rows), list.length < 15 ? h('button', { type: 'button', class: 'btn ghost', onclick: () => { list.push({ stage: '', payable: '', amount: '' }); F.onChange(true); } }, icon('plus', 18), 'Add stage') : null, total,
      err ? h('span', { class: 'f-err', text: err }) : null);
  }

  /* Pick-or-add components */
  function picker(opts) {
    // opts: { label, selectedCard, items:[{id,name,sub}], onPick(id), onNew(name), newLabel, emptyText, err, req }
    if (opts.selectedCard) return h('div', { class: 'field' + (opts.err ? ' has-err' : '') }, opts.label ? h('div', { class: 'f-top' }, h('span', { class: 'lbl', text: opts.label })) : null, opts.selectedCard, opts.err ? h('span', { class: 'f-err', text: opts.err }) : null);
    const id = 'pk' + (++fid);
    const list = h('div', { class: 'picklist', role: 'listbox' });
    const inp = h('input', { id, placeholder: opts.placeholder || 'Type a name', autocomplete: 'off', maxlength: 120, 'aria-invalid': opts.err ? 'true' : false, oninput: () => fill() });
    const fill = () => {
      const q = inp.value.trim().toLowerCase();
      const items = opts.items.filter(x => !q || (x.name + ' ' + (x.sub || '') + ' ' + x.id).toLowerCase().includes(q)).slice(0, 8);
      list.replaceChildren(...items.map(x => h('button', { type: 'button', class: 'pick', role: 'option', onclick: () => opts.onPick(x.id) }, h('b', { text: x.name }), x.sub ? h('span', { class: 'muted small', text: x.sub }) : null)));
      if (opts.onNew) list.appendChild(h('button', { type: 'button', class: 'pick add' }, icon('plus', 18), h('span', { text: q ? 'Add "' + inp.value.trim() + '" as ' + opts.newLabel : 'Add ' + opts.newLabel })));
      const addBtn = list.querySelector('.pick.add'); if (addBtn) addBtn.addEventListener('click', () => opts.onNew(inp.value.trim()));
      if (!items.length && !opts.onNew) list.appendChild(h('p', { class: 'muted small', text: opts.emptyText || 'No matches.' }));
    };
    fill();
    return field(opts.label || '', h('div', { class: 'picker' }, h('div', { class: 'search' }, icon('search', 18), inp), list), id, { err: opts.err, tag: opts.req ? 'Required' : '' });
  }
  function selCard(title, sub, onChange, isNew) {
    return h('div', { class: 'selcard' }, h('span', { class: 'avatar', text: (title || '?').replace(/^(mr|mrs|ms|dr)\.?\s+/i, '').charAt(0).toUpperCase() }),
      h('span', { class: 'col grow' }, h('b', { text: title }), sub ? h('span', { class: 'muted small', text: sub }) : null), isNew ? h('span', { class: 'pill', text: 'New' }) : null,
      h('button', { type: 'button', class: 'link', text: 'Change', onclick: onChange }));
  }
  function miniForm(title, fields, values, onSave, onCancel) {
    // values is kept on the draft, so a re-render never loses what was typed
    const els = {};
    const err = h('p', { class: 'err', role: 'alert' });
    const box = h('div', { class: 'mini stack' }, h('div', { class: 'sec-h' }, h('h3', { text: title })),
      fields.map(([k, label, type, req]) => { const id = 'mf' + (++fid);
        const ctl = type === 'textarea' ? h('textarea', { id, rows: 2, maxlength: 300 }) : h('input', { id, maxlength: type === 'money' ? 16 : 120, inputmode: type === 'money' ? 'decimal' : type === 'tel' ? 'tel' : null, type: type === 'email' ? 'email' : 'text' });
        ctl.value = values[k] || ''; ctl.addEventListener('input', () => { values[k] = ctl.value; });
        els[k] = ctl;
        return field(label, ctl, id, { tag: req ? 'Required' : '' }); }),
      err,
      h('div', { class: 'row2' }, h('button', { type: 'button', class: 'btn', text: 'Cancel', onclick: onCancel }), h('button', { type: 'button', class: 'btn primary', text: 'Use', onclick: () => {
        const o = {}; for (const [k, , type, req] of fields) { o[k] = U.cleanText(els[k].value, 300).trim(); if (req && !o[k]) { err.textContent = 'Fill in the required fields.'; return; }
          if (type === 'money' && o[k] && U.toPaise(o[k]) == null) { err.textContent = 'Check the amount.'; return; }
          if (type === 'email' && o[k] && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(o[k])) { err.textContent = 'Check the email address.'; return; } }
        onSave(o); } })));
    if (!values.__focused) { values.__focused = true; setTimeout(() => { const first = els[fields[0][0]]; if (first && document.contains(first)) first.focus(); }, 30); }
    return box;
  }
  function clientEl(f, F, err) {
    const dr = F.dr, d = dr.data, ne = dr.newEntities;
    if (F.dr._addingClient != null) return miniForm('New client', [['name', 'Client name', 'text', true], ['address', 'Address', 'textarea'], ['phone', 'Phone', 'tel'], ['email', 'Email', 'email']], F.dr._addingClient,
      o => { ne.client = Object.assign({ id: 'tmp-c' }, o); d[f.k] = 'tmp-c'; delete ne.project; if (d.projectId && /^tmp-/.test(d.projectId)) d.projectId = ''; delete F.dr._addingClient; F.onChange(true); },
      () => { delete F.dr._addingClient; F.onChange(true); });
    if (d[f.k]) {
      const isNew = d[f.k] === 'tmp-c'; const c = isNew ? ne.client : D.byId(S.data.clients, d[f.k]);
      if (c) return picker({ label: f.label, err, selectedCard: selCard(c.name, c.address, () => { d[f.k] = ''; d.projectId = ''; delete ne.client; delete ne.project; F.onChange(true); }, isNew) });
    }
    return picker({ label: f.label, err, req: f.required, items: (S.data.clients || []).map(c => ({ id: c.id, name: c.name, sub: c.address })), placeholder: 'Search clients',
      onPick: id => { d[f.k] = id; d.projectId = ''; delete ne.project; F.onChange(true); }, onNew: name => { F.dr._addingClient = { name }; F.onChange(true); }, newLabel: 'a new client' });
  }
  function projectEl(f, F, err) {
    const dr = F.dr, d = dr.data, ne = dr.newEntities;
    if (!d.clientId) return h('p', { class: 'muted small', text: 'Pick the client first.' });
    if (F.dr._addingProject) return miniForm('New project', [['name', 'Project name', 'text', true], ['location', 'Location', 'text'], ['totalAgreed', 'Agreed total (optional)', 'money']], F.dr._addingProject,
      o => { ne.project = Object.assign({ id: 'tmp-p', clientId: d.clientId }, o); d[f.k] = 'tmp-p'; delete F.dr._addingProject; F.onChange(true); },
      () => { delete F.dr._addingProject; F.onChange(true); });
    const projs = (S.data.projects || []).filter(p => p.clientId === d.clientId);
    const nid = predictIds().project;
    return h('div', { class: 'field' + (err ? ' has-err' : '') }, h('div', { class: 'f-top' }, h('span', { class: 'lbl', text: f.label || 'Project' }), h('span', { class: 'f-tag', text: 'Required' })),
      h('div', { class: 'chips' }, projs.map(p => chip(p.id + ' · ' + p.name, d[f.k] === p.id, () => { d[f.k] = p.id; F.onChange(true); })),
        ne.project ? chip(nid + ' · ' + ne.project.name + ' (new)', d[f.k] === 'tmp-p', () => { d[f.k] = 'tmp-p'; F.onChange(true); }) : null,
        h('button', { type: 'button', class: 'chip dashed', onclick: () => { F.dr._addingProject = {}; F.onChange(true); } }, icon('plus', 16), h('span', { text: 'New project' }))),
      err ? h('span', { class: 'f-err', text: err }) : null);
  }
  function personEl(f, F, err) {
    const dr = F.dr, d = dr.data, ne = dr.newEntities; const t = T(dr.typeKey);
    if (F.dr._addingPerson != null) return miniForm('New ' + (f.newKind || 'person'), [['name', 'Full name', 'text', true], ['address', 'Address', 'textarea'], ['phone', 'Phone', 'tel'], ['email', 'Email', 'email']], F.dr._addingPerson,
      o => { ne.person = Object.assign({ id: 'tmp-x', kind: f.newKind || 'employee' }, o); d[f.k] = 'tmp-x'; delete F.dr._addingPerson; F.onChange(true); },
      () => { delete F.dr._addingPerson; F.onChange(true); });
    if (d[f.k]) {
      const isNew = d[f.k] === 'tmp-x'; const p = isNew ? ne.person : D.byId(S.data.people, d[f.k]);
      if (p) return picker({ label: f.label, err, selectedCard: selCard(p.name, isNew ? 'New ' + (p.kind || '') : [p.id, p.designation || p.kind].filter(Boolean).join(' · '), () => { d[f.k] = ''; delete ne.person; F.onChange(true); }, isNew) });
    }
    const kinds = f.kinds || ['employee', 'intern', 'candidate'];
    return picker({ label: f.label, err, req: f.required, placeholder: 'Search the team', items: (S.data.people || []).filter(p => p.active !== false && kinds.includes(p.kind)).map(p => ({ id: p.id, name: p.name, sub: [p.id, p.designation || p.kind].filter(Boolean).join(' · ') })),
      onPick: id => { d[f.k] = id; if (t.prefill) Object.assign(d, t.prefill(Object.assign({}, d), ctxBase())); F.onChange(true); },
      onNew: f.allowNew ? name => { F.dr._addingPerson = { name }; F.onChange(true); } : null, newLabel: 'a new ' + (f.newKind || 'person'), emptyText: 'No one here yet. Add them in Contacts.' });
  }

  /* ====================== preview & issue ====================== */
  async function buildPdf(dr, issue, now) {
    const { ctx, data } = draftCtx(dr, now);
    const t = T(dr.typeKey);
    const b = t.build(data, ctx);
    if (t.noPdf) return { b, ctx, data };
    const assets = await loadAssets();
    const doc = { ref: issue ? issue.ref : null, dateText: U.fmtDate(issue ? issue.date : U.todayISO(now || new Date())), blocks: b.blocks, firm: D.firm(ctx), footer: D.footer(ctx), title: b.title,
      pdfTitle: b.title + (issue ? ' – ' + issue.ref : ''), created: new Date() };
    const r = await self.PdfEngine.render(doc, assets);
    return { bytes: r.bytes, pages: r.pages, missing: r.missing, b, ctx, data };
  }

  function toPreview(dr) {
    const t = T(dr.typeKey); const { ctx, data } = draftCtx(dr);
    const errs = t.validate(data, ctx);
    if (Object.keys(errs).length) {
      dr.showErrors = true; touch(dr); render();
      setTimeout(() => { const el = document.querySelector('.has-err, .err'); if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); const i = el.querySelector('input,textarea,button'); if (i) i.focus({ preventScroll: true }); } }, 60);
      return;
    }
    dr.showErrors = false; touch(dr);
    go('#/preview/' + dr.id);
  }

  function vPreview(id) {
    const dr = S.drafts[id];
    if (!dr) { go('#/', true); return null; }
    const t = T(dr.typeKey);
    const { ctx, data } = draftCtx(dr);
    if (Object.keys(t.validate(data, ctx)).length) { go('#/draft/' + id, true); return null; }
    const b = t.build(data, ctx);
    const warns = (t.warnings ? t.warnings(data, ctx) : []);
    const signNote = t.sign === 'system' ? 'System-generated, no signature' : t.sign === 'sign' ? 'Needs signature after issue' : 'Number only, no PDF';
    const pages = h('div', { class: 'pages', id: 'pages' }, h('div', { class: 'loading', text: 'Preparing preview…' }));
    const zoom = { v: 1 };
    const zbar = t.noPdf ? null : h('div', { class: 'zoombar' },
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Zoom out', onclick: () => { zoom.v = Math.max(1, zoom.v - 0.5); redraw(); } }, icon('zoomout', 20)),
      h('span', { class: 'muted small', id: 'pinfo', text: '' }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Zoom in', onclick: () => { zoom.v = Math.min(3, zoom.v + 0.5); redraw(); } }, icon('zoomin', 20)));
    let bytes = null;
    const redraw = () => bytes && drawPages(bytes, pages, zoom.v);
    const body = h('div', { class: 'stack lg' },
      h('div', { class: 'card summary' }, h('div', { class: 'sum-h' }, h('b', { text: t.label }), h('span', { class: 'pill', text: signNote })),
        b.summary.filter(r => r[1]).map(([k, v]) => h('div', { class: 'kv' + (k ? '' : ' sub') }, h('span', { text: k }), h('span', { text: v }))),
        h('div', { class: 'kv' }, h('span', { text: 'Reference' }), h('span', { text: dr.supersedes ? 'Next revision, on issue' : 'Assigned on issue' }))),
      warns.length ? h('div', { class: 'note warn' }, icon('alert', 20), h('div', { class: 'col' }, warns.map(w => h('span', { text: w })))) : null,
      h('div', { id: 'missing' }),
      t.noPdf ? h('p', { class: 'muted', text: 'This records the quotation number in the register. Put the number on your quotation sheet.' }) : h('div', { class: 'stack sm' }, zbar, pages));
    const footer = h('div', { class: 'bottombar' }, h('a', { class: 'btn', href: '#/draft/' + id, text: 'Edit' }),
      h('button', { class: 'btn primary grow', type: 'button', id: 'issueBtn', disabled: !S.online, text: S.online ? (t.noPdf ? 'Get number' : 'Issue ' + t.label.toLowerCase()) : 'Issuing needs internet', onclick: () => confirmIssue(dr) }));
    const view = shell('New', 'Preview', body, { back: '#/draft/' + id, footer, noTabs: true });
    if (!t.noPdf) {
      buildPdf(dr, null, null).then(r => {
        bytes = r.bytes; const pi = document.getElementById('pinfo'); if (pi) pi.textContent = r.pages + (r.pages === 1 ? ' page' : ' pages');
        if (r.missing.length) { const m = document.getElementById('missing'); if (m) m.replaceChildren(h('div', { class: 'note warn' }, icon('alert', 20), h('span', { text: 'Some characters can\'t be printed in this font and show as "?": ' + r.missing.join(' ') + '. Use English letters for names and text.' }))); }
        return drawPages(bytes, pages, zoom.v);
      }).catch(e => { console.error(e); pages.replaceChildren(h('p', { class: 'err', text: 'The preview could not be built. ' + (e && e.message ? e.message : '') })); });
    }
    return view;
  }

  async function drawPages(bytes, host, zoom) {
    const lib = await pdfjs();
    const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false }); const doc = await task.promise;
    const w = Math.max(280, (host.clientWidth || 360)) * (zoom || 1);
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const canv = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 }); const scale = w / base.width;
      const vp = page.getViewport({ scale: scale * dpr });
      const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      c.style.width = Math.floor(w) + 'px'; c.style.height = Math.floor(w * base.height / base.width) + 'px';
      c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Page ' + i + ' of ' + doc.numPages);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      canv.push(h('div', { class: 'page' }, c));
    }
    host.replaceChildren(...canv);
    host.classList.toggle('zoomed', (zoom || 1) > 1);
    try { task.destroy(); } catch (e) {}
  }

  function confirmIssue(dr) {
    const t = T(dr.typeKey); const { ctx, data } = draftCtx(dr); const b = t.build(data, ctx);
    sheet(api => h('div', { class: 'stack' },
      h('h2', { class: 'sheet-t', text: t.noPdf ? 'Get a quotation number?' : 'Issue this ' + t.label.toLowerCase() + '?' }),
      h('p', { class: 'muted', text: [b.recipient, b.amount ? U.inr(b.amount) : ''].filter(Boolean).join(' · ') }),
      h('p', { text: t.noPdf ? 'The next quotation number will be recorded in the register.' : 'It gets the next reference number, is saved to Drive and can\'t be edited afterwards. Mistakes are fixed by cancelling or correcting it.' }),
      h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Not yet', onclick: api.close }), h('button', { class: 'btn primary', type: 'button', autofocus: true, text: t.noPdf ? 'Get number' : 'Issue', onclick: e => { e.currentTarget.disabled = true; issue(dr); } }))), { label: 'Confirm issue' });
  }

  const issuing = new Set();
  async function issue(dr) {
    // one issue at a time per draft: a double tap must not reserve two numbers
    if (issuing.has(dr.id)) return;
    issuing.add(dr.id);
    try { await issueOnce(dr); } finally { issuing.delete(dr.id); }
  }
  async function issueOnce(dr) {
    const t = T(dr.typeKey);
    const steps = [['reserve', 'Reserving the number'], ['build', 'Building the PDF'], ['save', t.noPdf ? 'Recording in the register' : 'Saving to Drive and the register']];
    if (t.noPdf) steps.splice(1, 1);
    const stepEls = {};
    const status = h('div', { class: 'stack' }, steps.map(([k, l]) => { stepEls[k] = h('div', { class: 'step' }, h('span', { class: 'dot' }), h('span', { text: l })); return stepEls[k]; }));
    const errBox = h('div');
    const sh = sheet(() => h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: t.noPdf ? 'Getting the number…' : 'Issuing…' }), status, errBox), { locked: true, label: 'Issuing' });
    const mark = (k, st) => { if (stepEls[k]) stepEls[k].className = 'step ' + st; };
    let reservation = null;
    let pending = dr.pending && dr.pending.reservation && dr.pending.reservation.expiresAt > Date.now() + 20000 ? dr.pending : null;
    const fail = (e, released) => {
      sh.setLocked(false);
      Object.values(stepEls).forEach(el => { if (el.classList.contains('busy')) el.className = 'step fail'; });
      const unsure = e && e.code === 'UNCONFIRMED';
      if (!unsure) { if (reservation && !released) A.call('release', { reservationId: reservation.id }).catch(() => {}); if (dr.pending) { delete dr.pending; persistDrafts(); } }
      errBox.replaceChildren(h('div', { class: 'note bad' }, icon('alert', 20), h('div', { class: 'col' },
          h('b', { text: unsure ? 'Not confirmed' : 'Not issued' }), h('span', { text: (e && e.message) || 'Something went wrong.' }),
          h('span', { class: 'muted small', text: unsure ? 'Tap Try again when the connection is back. It will not create a second number.' : 'No number was used. Your draft is kept.' }))),
        h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Close', onclick: closeSheet }), h('button', { class: 'btn primary', type: 'button', text: 'Try again', onclick: () => issue(dr) })));
    };
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        mark('reserve', 'busy');
        if (pending) { reservation = pending.reservation; }
        else {
          const ne = {}; for (const k of ['client', 'project', 'person']) if (dr.newEntities[k]) ne[k] = dr.newEntities[k];
          // only send new contacts that the document actually uses
          if (ne.client && dr.data.clientId !== ne.client.id) delete ne.client;
          if (ne.project && dr.data.projectId !== ne.project.id) delete ne.project;
          if (ne.person && dr.data.personId !== ne.person.id) delete ne.person;
          if (ne.project) ne.project = Object.assign({}, ne.project, { totalAgreed: ne.project.totalAgreed ? String(U.toPaise(ne.project.totalAgreed) || '') : '' });
          const pr = await A.call('prepare', { typeKey: dr.typeKey, newEntities: ne, supersedes: dr.supersedes || null });
          reservation = pr.reservation;
          // swap temporary IDs for the real ones
          if (pr.people) S.data.people = pr.people; if (pr.clients) S.data.clients = pr.clients; if (pr.projects) S.data.projects = pr.projects; if (pr.settings) S.data.settings = pr.settings;
          for (const k of ['client', 'project', 'person']) { const m = pr.ids && pr.ids[k]; if (m) { for (const f in dr.data) if (dr.data[f] === m.tmp) dr.data[f] = m.id; delete dr.newEntities[k]; } }
          persistData(); persistDrafts();
        }
        mark('reserve', 'done');
        let bytes = null, built;
        if (!t.noPdf) {
          mark('build', 'busy');
          const p = U.parseISO(reservation.date); const now = p ? new Date(p.y, p.m - 1, p.d, 12) : new Date();
          built = await buildPdf(dr, reservation, now); bytes = built.bytes;
          mark('build', 'done');
        } else built = { b: t.build(draftCtx(dr).data, draftCtx(dr).ctx) };
        mark('save', 'busy');
        const meta = { recipient: built.b.recipient || '', clientId: built.b.clientId || '', projectId: built.b.projectId || '', personId: built.b.personId || '', amount: built.b.amount != null ? built.b.amount : null,
          data: Object.assign({}, dr.data), rememberDefaults: remember(dr) };
        const body = { reservationId: reservation.id, pdf: bytes ? A.b64FromBytes(bytes) : undefined, meta };
        let res;
        try { res = await A.call('commit', body, { timeout: 90000 }); }
        catch (e) {
          if ((e.code === 'NUMBER_TAKEN' || e.code === 'RESERVATION') && attempt === 0) { reservation = null; pending = null; delete dr.pending; persistDrafts(); continue; }
          if (e.code !== 'NETWORK') throw e;
          // the save may or may not have reached the server: retry with the same reservation (the server never saves it twice)
          try { res = await A.call('commit', body, { timeout: 90000 }); }
          catch (e2) {
            if (e2.code !== 'NETWORK') throw e2;
            dr.pending = { reservation }; persistDrafts();
            const u = new A.ApiError('UNCONFIRMED', 'The connection dropped while saving, so it is not clear whether it was saved.'); throw u;
          }
        }
        mark('save', 'done');
        upsertRow(res.row);
        if (res.superseded) { const o = S.data.register.find(r => r.id === res.superseded); if (o) { o.status = 'Superseded'; o.supersededBy = res.row.id; persistData(); } }
        if (meta.rememberDefaults) S.data.settings.defaults = Object.assign({}, S.data.settings.defaults || {}, meta.rememberDefaults);
        dropDraft(dr.id);
        S.lastIssued = { row: res.row, bytes };
        sh.setLocked(false);
        showIssued(res, bytes, t);
        return;
      }
      fail(new Error('The number could not be reserved. Try again.'), true);
    } catch (e) { if (!(e instanceof A.ApiError)) console.error(e); fail(e, e && e.code === 'RESERVATION'); }
  }
  function remember(dr) {
    const d = dr.data;
    if (dr.typeKey === 'OL') return { noticeProbation: d.noticeProbation, noticeConfirmed: d.noticeConfirmed, elTerms: d.elTerms, slTerms: d.slTerms, officeHours: d.officeHours, wfhDays: String(d.wfhDays), probationMonths: String(d.probationMonths), probationExtMax: String(d.probationExtMax) };
    if (dr.typeKey === 'FP') return { meetingPlan: d.meetingPlan, visitInterval: d.visitInterval, visitCap: String(d.visitCap) };
    return null;
  }
  function showIssued(res, bytes, t) {
    const row = res.row;
    closeSheet();
    sheet(api => h('div', { class: 'stack' },
      h('div', { class: 'done-h' }, h('span', { class: 'okmark' }, icon('check', 22)), h('div', { class: 'col' }, h('h2', { class: 'sheet-t', text: t.noPdf ? 'Number recorded' : t.label + ' issued' }), h('span', { class: 'muted', text: row.recipient + (row.amount ? ' · ' + U.inr(row.amount) : '') }))),
      h('div', { class: 'card list' },
        h('div', { class: 'kv' }, h('span', { text: 'Reference' }), h('b', { class: 'mono', text: row.ref })),
        res.folderPath ? h('div', { class: 'kv' }, h('span', { text: 'Saved to' }), h('span', { text: res.folderPath })) : null,
        row.fileName ? h('div', { class: 'kv' }, h('span', { text: 'File' }), h('span', { class: 'mono small', text: row.fileName })) : null),
      bytes ? (t.sign === 'sign'
        ? h('div', { class: 'stack sm' }, h('button', { class: 'btn primary block', type: 'button', autofocus: true, onclick: async () => { await shareOrDownload(bytes, row.fileName, true); api.close(); go('#/sign/' + row.id); } }, icon('download', 20), 'Download and sign'),
            h('button', { class: 'btn block', type: 'button', text: 'Later', onclick: () => { api.close(); go('#/register'); } }))
        : h('div', { class: 'stack sm' }, emailOf(row) ? h('button', { class: 'btn block', type: 'button', onclick: () => { api.close(); go('#/register'); setTimeout(() => emailDoc(row), 350); } }, icon('mail', 20), 'Email to ' + emailOf(row).email) : null,
            h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Done', onclick: () => { api.close(); go('#/'); } }), h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => shareOrDownload(bytes, row.fileName) }, icon('share', 20), 'Share'))))
        : h('button', { class: 'btn primary block', type: 'button', text: 'Done', onclick: () => { api.close(); go('#/register'); } })), { label: 'Issued', onClose: () => { if (location.hash.startsWith('#/preview')) go('#/', true); } });
  }

  /* email a document from the firm's Google account to the address saved for the person or client */
  function emailOf(row) {
    const who = row.personId ? D.byId(S.data.people, row.personId) : row.clientId ? D.byId(S.data.clients, row.clientId) : null;
    const em = who && String(who.email || '').trim();
    return em && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em) ? { email: em, name: who.name } : null;
  }
  function emailDoc(row) {
    const to = emailOf(row); if (!to) return;
    sheet(api => {
      const btn = h('button', { class: 'btn primary', type: 'button', onclick: async () => {
        btn.disabled = true; btn.textContent = 'Sending…';
        try { const r = await A.call('emailDoc', { rowId: row.id }, { timeout: 60000 }); upsertRow(r.row); api.close(); toast('Emailed to ' + r.to + '.'); render(); }
        catch (e) { btn.disabled = false; btn.textContent = 'Send'; toast(e.message, 'warn'); }
      } }, 'Send');
      return h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: 'Email this ' + (LABEL[row.type] || 'document').toLowerCase() + '?' }),
        h('div', { class: 'card list' }, h('div', { class: 'kv' }, h('span', { text: 'To' }), h('b', { text: to.name + ' · ' + to.email })), h('div', { class: 'kv' }, h('span', { text: 'Attachment' }), h('span', { class: 'mono small', text: row.fileName }))),
        h('p', { class: 'muted small', text: 'Sent from the firm\'s Google account, with replies going to the firm\'s email. To change the address, edit the contact first.' }),
        h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Not now', onclick: api.close }), btn));
    }, { label: 'Email document' });
  }

  async function shareOrDownload(bytes, name, downloadOnly) {
    const file = new File([bytes], name, { type: 'application/pdf' });
    const touchDevice = window.matchMedia('(pointer: coarse)').matches;
    if (!downloadOnly && touchDevice && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
    }
    const url = URL.createObjectURL(file);
    const a = h('a', { href: url, download: name, style: { display: 'none' } }); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast('Saved to Downloads.');
    return 'downloaded';
  }
  async function fetchFile(row, which) {
    if (which !== 'signed' && S.lastIssued && S.lastIssued.row.id === row.id && S.lastIssued.bytes) return S.lastIssued.bytes;
    toast('Getting the file…');
    const r = await A.call('download', { rowId: row.id, which: which || 'issued' }, { timeout: 60000 });
    return A.bytesFromB64(r.pdf);
  }

  /* ====================== sign steps ====================== */
  /* ====================== view an issued document ====================== */
  function vView(rowId, which) {
    const row = (S.data.register || []).find(r => r.id === rowId);
    const signed = which === 'signed';
    if (!row || !(signed ? row.signedFileId : row.fileId)) { go('#/register', true); return null; }
    const zoom = { v: 1 }; let bytes = null;
    const pages = h('div', { class: 'pages', id: 'pages' }, h('div', { class: 'loading', text: 'Opening the document…' }));
    const info = h('span', { class: 'muted small', text: '' });
    const redraw = () => bytes && drawPages(bytes, pages, zoom.v);
    const zbar = h('div', { class: 'zoombar' },
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Zoom out', onclick: () => { zoom.v = Math.max(1, zoom.v - 0.5); redraw(); } }, icon('zoomout', 20)), info,
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Zoom in', onclick: () => { zoom.v = Math.min(3, zoom.v + 0.5); redraw(); } }, icon('zoomin', 20)));
    const gone = row.status === 'Cancelled' || row.status === 'Superseded';
    const body = h('div', { class: 'stack' },
      h('div', { class: 'card view-h' }, h('div', { class: 'col grow' }, h('b', { text: rowTitle(row) }), h('span', { class: 'muted small mono', text: row.ref + (signed ? ' · signed copy' : '') })), statusPill(row.status)),
      gone ? h('div', { class: 'note bad' }, icon('alert', 20), h('span', { text: row.status === 'Cancelled' ? 'This document was cancelled' + (row.cancelReason ? ': ' + row.cancelReason : '.') + ' Don\'t send it.' : 'This document was replaced by a correction. Don\'t send it.' })) : null,
      zbar, pages);
    const footer = h('div', { class: 'bottombar' },
      h('button', { class: 'btn', type: 'button', onclick: () => bytes && shareOrDownload(bytes, row.fileName, true) }, icon('download', 20), 'Download'),
      h('button', { class: 'btn primary grow', type: 'button', disabled: gone, onclick: () => bytes && shareOrDownload(bytes, row.fileName) }, icon('share', 20), 'Share'));
    const key = row.id + (signed ? ':s' : '');
    const load = viewCache.has(key) ? Promise.resolve(viewCache.get(key)) : fetchFile(row, signed ? 'signed' : 'issued').then(b => { viewCache.set(key, b); return b; });
    load.then(b => { bytes = b; return drawPages(b, pages, zoom.v).then(() => { const n = pages.querySelectorAll('canvas').length; info.textContent = n + (n === 1 ? ' page' : ' pages'); }); })
      .catch(e => { pages.replaceChildren(h('p', { class: 'err', text: (e && e.message) || 'The document could not be opened.' })); });
    return shell('Register', LABEL[row.type] || 'Document', body, { back: '#/register', footer, noTabs: true });
  }

  function vSign(rowId) {
    const row = (S.data.register || []).find(r => r.id === rowId);
    if (!row) { go('#/register', true); return null; }
    const uses = A.store.get('signUses', 0); A.store.set('signUses', uses + 1);
    const short = A.store.get('signShort', false);
    const steps = short ? [['Open DigiLocker › Drive › Upload', 'Pick ' + row.fileName], ['⋮ › eSign › Aadhaar + OTP', ''], ['Download the signed PDF and share it', '']] : [
      ['Open DigiLocker and sign in', 'The DigiLocker app, or digilocker.gov.in'],
      ['Go to Drive and tap Upload', 'Choose ' + row.fileName + ' from Downloads.'],
      ['Tap ⋮ next to the file and choose eSign', ''],
      ['Enter your Aadhaar number and the OTP', 'The OTP goes to the Aadhaar-linked mobile.'],
      ['Download the signed PDF', ''],
      ['Share the signed file', 'Optional: upload it here to file a signed copy.']];
    const signer = D.byId(S.data.people, row.data && row.data.signatoryId);
    const body = h('div', { class: 'stack lg' },
      h('div', { class: 'stack sm' }, h('b', { class: 'lead', text: rowTitle(row) + ' · needs signature' }), h('span', { class: 'muted', text: (signer ? signer.name : 'The signatory') + ' signs with their own Aadhaar. About a minute.' })),
      h('div', { class: 'filechip' }, icon('doc', 20), h('div', { class: 'col' }, h('span', { class: 'mono small', text: row.fileName }), h('span', { class: 'muted small', text: 'In Downloads. ' }, h('button', { type: 'button', class: 'link small', text: 'Download again', onclick: async () => { try { await shareOrDownload(await fetchFile(row), row.fileName, true); } catch (e) { toast(e.message, 'warn'); } } })))),
      h('ol', { class: 'steps' }, steps.map(([a, b], i) => h('li', null, h('span', { class: 'num', text: String(i + 1) }), h('span', { class: 'col' }, h('b', { text: a }), b ? h('span', { class: 'muted small', text: b }) : null)))),
      uses >= 3 ? h('button', { type: 'button', class: 'switch-row', role: 'switch', 'aria-checked': short ? 'true' : 'false', onclick: () => { A.store.set('signShort', !short); render(); } }, h('span', { text: 'Short version of these steps' }), h('span', { class: 'switch' + (short ? ' on' : '') })) : null,
      h('button', { type: 'button', class: 'btn block', onclick: () => uploadSigned(row) }, icon('upload', 20), 'Upload signed copy'));
    const footer = h('div', { class: 'bottombar' }, h('a', { class: 'btn', href: '#/register', text: 'Later' }),
      h('a', { class: 'btn primary grow', href: 'https://www.digilocker.gov.in/', target: '_blank', rel: 'noopener noreferrer' }, icon('external', 20), 'Open DigiLocker'));
    return shell('Register', 'Sign with DigiLocker', body, { back: '#/register', footer, noTabs: true });
  }

  function pickFile(accept) {
    return new Promise(resolve => {
      const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
      inp.addEventListener('change', () => { resolve(inp.files && inp.files[0] || null); inp.remove(); });
      document.body.appendChild(inp); inp.click();
    });
  }
  async function uploadSigned(row) {
    const f = await pickFile('application/pdf,.pdf'); if (!f) return;
    if (f.size > 15 * 1024 * 1024) return toast('Choose a PDF under 15 MB.', 'warn');
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (String.fromCharCode(...bytes.slice(0, 5)) !== '%PDF-') return toast('That file is not a PDF.', 'warn');
    if (row.sha256 && (await A.sha256(bytes)) === row.sha256) return toast('That is the unsigned file. Upload the signed PDF from DigiLocker.', 'warn');
    toast('Uploading…');
    try { const r = await A.call('uploadSigned', { rowId: row.id, pdf: A.b64FromBytes(bytes) }, { timeout: 90000 }); upsertRow(r.row); toast('Signed copy filed in Signed Copies.'); render(); }
    catch (e) { toast(e.message, 'warn'); }
  }

  /* ====================== register ====================== */
  function vRegister() {
    const F = S.regFilter;
    const all = (S.data.register || []).slice().sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt)));
    const list = h('div', { class: 'reglist', id: 'reglist' });
    const fill = () => {
      const q = F.q.trim().toLowerCase(); const qd = q.replace(/[₹,\s]/g, '');
      const rows = all.filter(r => (F.side === 'all' || (F.side === 'client' ? r.dir === 'E' : r.dir === 'I')) && (!F.fy || r.fy === F.fy) && (!F.type || r.type === F.type) && (!F.status || r.status === F.status)
        && (!q || [r.ref, r.recipient, r.projectId, r.personId, LABEL[r.type]].join(' ').toLowerCase().includes(q) || (qd && /^\d+$/.test(qd) && r.amount != null && String(Math.round(+r.amount / 100)).includes(qd))));
      const groups = []; let cur = null;
      rows.forEach(r => { const p = U.parseISO(r.docDate); const k = p ? U.MONTHS[p.m - 1] + ' ' + p.y : 'Undated'; if (!cur || cur.k !== k) { cur = { k, rows: [] }; groups.push(cur); } cur.rows.push(r); });
      list.replaceChildren(...(groups.length ? groups.map(g => h('section', null, h('h2', { class: 'month', text: g.k }), g.rows.map(regRow))) : [h('p', { class: 'muted empty', text: all.length ? 'Nothing matches.' : 'Nothing issued yet. Documents appear here once issued.' })]));
    };
    const nFilters = [F.fy, F.type, F.status].filter(Boolean).length;
    const body = h('div', { class: 'stack' },
      h('div', { class: 'search' }, icon('search', 20), h('input', { type: 'search', 'aria-label': 'Search the register', placeholder: 'Name, ref, project or amount', value: F.q, oninput: e => { F.q = e.target.value; fill(); } })),
      h('div', { class: 'toolbar' }, h('div', { class: 'seg', role: 'tablist' }, [['all', 'All'], ['client', 'Clients'], ['team', 'Team']].map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': F.side === k ? 'true' : 'false', class: F.side === k ? 'on' : '', text: l, onclick: () => { F.side = k; render(); } }))),
        h('button', { type: 'button', class: 'chip' + (nFilters ? ' on' : ''), onclick: filterSheet }, icon('settings', 16), h('span', { text: nFilters ? 'Filters · ' + nFilters : 'Filters' }))),
      list);
    fill();
    return shell('Register', 'Register', body, { right: h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Verify a copy', title: 'Verify a copy', onclick: verifyCopy }, icon('shield', 22)) });
  }
  function regRow(r) {
    return h('button', { type: 'button', class: 'regrow', onclick: () => rowActions(r) },
      h('span', { class: 'col grow' }, h('b', { text: rowTitle(r) }), h('span', { class: 'muted small mono', text: r.ref + ' · ' + U.fmtDateShort(r.docDate) })), statusPill(r.status));
  }
  function statusPill(s) { return h('span', { class: 'status s-' + String(s || '').toLowerCase(), text: s }); }
  function filterSheet() {
    const F = S.regFilter; const reg = S.data.register || [];
    const fys = [...new Set(reg.map(r => r.fy).filter(Boolean))].sort().reverse();
    const types = [...new Set(reg.map(r => r.type))];
    const stats = ['Issued', 'Sent', 'Signed', 'Accepted', 'Declined', 'Cancelled', 'Superseded'];
    const grp = (label, opts, key) => h('div', { class: 'field' }, h('span', { class: 'lbl', text: label }), h('div', { class: 'chips' }, chip('Any', !F[key], () => { F[key] = ''; filterSheet(); }), opts.map(([v, l]) => chip(l, F[key] === v, () => { F[key] = v; filterSheet(); }))));
    sheet(api => h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: 'Filters' }),
      grp('Financial year', fys.map(x => [x, x]), 'fy'), grp('Type', types.map(x => [x, LABEL[x] || x]), 'type'), grp('Status', stats.map(x => [x, x]), 'status'),
      h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Clear', onclick: () => { F.fy = F.type = F.status = ''; api.close(); render(); } }), h('button', { class: 'btn primary', type: 'button', text: 'Show', onclick: () => { api.close(); render(); } }))), { label: 'Filters', onClose: () => { if (location.hash === '#/register') render(); } });
  }

  function rowActions(r) {
    const t = T(typeKeyOf(r)) || {};
    const isLive = live(r); const signType = t.sign === 'sign';
    const act = (ic, label, fn, cls) => h('button', { type: 'button', class: 'act' + (cls ? ' ' + cls : ''), onclick: fn }, icon(ic, 22), h('span', { text: label }));
    const run = fn => async () => { try { await fn(); } catch (e) { toast(e.message, 'warn'); } };
    const setSt = st => run(async () => { const x = await A.call('setStatus', { rowId: r.id, status: st }); upsertRow(x.row); closeSheet(); toast('Marked ' + st.toLowerCase() + '.'); render(); });
    sheet(api => h('div', { class: 'stack sm' },
      h('div', { class: 'act-h' }, h('div', { class: 'col grow' }, h('b', { text: rowTitle(r) }), h('span', { class: 'muted small mono', text: r.ref }), h('span', { class: 'muted small', text: 'Issued ' + U.fmtDateShort(r.docDate) + (r.issuedBy ? ' by ' + r.issuedBy : '') })), statusPill(r.status)),
      r.status === 'Cancelled' && r.cancelReason ? h('p', { class: 'muted small', text: 'Cancelled: ' + r.cancelReason }) : null,
      r.fileId ? act('doc', 'View', () => { api.close(); go('#/view/' + r.id); }) : null,
      r.signedFileId ? act('doc', 'View signed copy', () => { api.close(); go('#/view/' + r.id + '/signed'); }) : null,
      r.fileId ? act('share', 'Share again', run(async () => { const b = await fetchFile(r); await shareOrDownload(b, r.fileName); })) : null,
      r.fileId ? act('download', 'Download', run(async () => { const b = await fetchFile(r); await shareOrDownload(b, r.fileName, true); })) : null,
      isLive && r.fileId && emailOf(r) ? act('mail', 'Email to ' + emailOf(r).email, () => { api.close(); emailDoc(r); }) : null,
      r.signedFileId ? act('download', 'Download signed copy', run(async () => { const b = await fetchFile(r, 'signed'); await shareOrDownload(b, r.fileName, true); })) : null,
      isLive && signType && r.fileId ? act('edit', 'Sign with DigiLocker', () => { api.close(); go('#/sign/' + r.id); }) : null,
      isLive && signType ? act('upload', r.signedFileId ? 'Replace signed copy' : 'Upload signed copy', () => { api.close(); uploadSigned(r); }) : null,
      isLive && r.status === 'Issued' && r.type !== 'QT' ? act('send', 'Mark as sent', setSt('Sent')) : null,
      isLive && ['OL', 'IL', 'FP'].includes(r.type) && r.status !== 'Accepted' ? act('thumb', 'Mark as accepted', setSt('Accepted')) : null,
      isLive && ['OL', 'IL', 'FP'].includes(r.type) && r.status !== 'Declined' ? act('xcircle', 'Mark as declined', setSt('Declined')) : null,
      T(typeKeyOf(r)) ? act('copy', 'Issue similar', () => { api.close(); issueSimilar(r); }) : null,
      isLive && T(typeKeyOf(r)) && r.type !== 'QT' ? act('redo', 'Correct and reissue', () => { api.close(); correct(r); }) : null,
      isLive ? h('div', { class: 'sep' }) : null,
      isLive ? act('trash', 'Cancel document…', () => cancelDoc(r), 'danger') : null), { label: 'Document actions' });
  }
  const CLEAR = { RC: ['amount', 'txnRef', 'towards', 'paidOn'], FP: ['projectId', 'validUntil'], OL: ['personId', 'joiningDate', 'acceptBy'], IL: ['personId', 'startDate', 'endDate', 'acceptBy'], IC: ['personId', 'startDate', 'endDate', 'workSummary', 'performanceLine', 'endedEarly'],
    PC: ['personId', 'confirmationDate', 'olRef', 'olDate', 'appreciationLine', 'newDesignation'], XL: ['personId', 'lastWorkingDay', 'joiningDate', 'workSummary', 'conductLine', 'duesSettled'], CR: ['effective'], LT_E: [], LT_I: ['personId'], QT: ['amount', 'note'], PS: [] };
  function issueSimilar(r) {
    const k = typeKeyOf(r); const t = T(k); if (!t) return;
    const data = Object.assign({}, r.data || {}); (CLEAR[k] || []).forEach(f => delete data[f]);
    const fresh = t.defaults(ctxBase()); for (const f of CLEAR[k] || []) if (fresh[f] != null) data[f] = fresh[f];
    if (t.similar) Object.assign(data, t.similar(data, ctxBase()));
    const id = newDraft(k, data); go('#/draft/' + id);
  }
  function correct(r) {
    const k = typeKeyOf(r); const id = newDraft(k, Object.assign({}, r.data || {}), { supersedes: r.id }); go('#/draft/' + id);
  }
  function cancelDoc(r) {
    sheet(api => {
      const inp = h('input', { id: 'cr', maxlength: 200, autofocus: true, placeholder: 'e.g. Raised twice by mistake' });
      const err = h('p', { class: 'err', role: 'alert' });
      return h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: 'Cancel ' + r.ref + '?' }),
        h('p', { class: 'muted', text: 'The number stays used and the file stays in Drive, marked cancelled. This can\'t be undone.' }),
        field('Reason', inp, 'cr', { tag: 'Required' }), err,
        h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Keep it', onclick: api.close }), h('button', { class: 'btn danger', type: 'button', text: 'Cancel document', onclick: async e => {
          if (inp.value.trim().length < 3) { err.textContent = 'Give a short reason.'; return; }
          e.target.disabled = true;
          try { const x = await A.call('cancel', { rowId: r.id, reason: inp.value.trim() }); upsertRow(x.row); api.close(); toast(r.ref + ' cancelled.'); render(); }
          catch (x) { err.textContent = x.message; e.target.disabled = false; } } })));
    }, { label: 'Cancel document' });
  }
  async function verifyCopy() {
    const f = await pickFile('application/pdf,.pdf'); if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer()); const sha = await A.sha256(bytes);
    try {
      const r = await A.call('verify', { sha256: sha });
      sheet(api => h('div', { class: 'stack' }, r.match
        ? [h('div', { class: 'done-h' }, h('span', { class: 'okmark' }, icon('check', 22)), h('h2', { class: 'sheet-t', text: 'Genuine and unchanged' })), h('p', { text: 'Matches ' + r.row.ref + (r.which === 'signed' ? ' (signed copy)' : '') + ', issued ' + U.fmtDate(r.row.docDate) + ' to ' + r.row.recipient + '. Status: ' + r.row.status + '.' }),
          r.which === 'signed' ? h('p', { class: 'muted small', text: 'This is the file uploaded to the register as the signed copy. It proves the file hasn\'t changed since upload; check the signature itself in Adobe Acrobat Reader.' }) : null]
        : [h('div', { class: 'done-h' }, h('span', { class: 'okmark bad' }, icon('x', 22)), h('h2', { class: 'sheet-t', text: 'No match' })), h('p', { text: 'This file does not match any document issued by the app. It may have been edited, or it was made elsewhere. A signed copy matches only if it was uploaded here.' })],
        h('button', { class: 'btn block', type: 'button', text: 'Close', onclick: api.close })), { label: 'Verify result' });
    } catch (e) { toast(e.message, 'warn'); }
  }

  /* ====================== contacts ====================== */
  function vContacts() {
    const tab = S.contactsTab;
    const seg = h('div', { class: 'seg', role: 'tablist' }, [['team', 'Team'], ['clients', 'Clients']].map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': tab === k ? 'true' : 'false', class: tab === k ? 'on' : '', text: l, onclick: () => { S.contactsTab = k; render(); } })));
    let body;
    if (tab === 'team') {
      const ppl = (S.data.people || []).slice().sort((a, b) => a.name.localeCompare(b.name));
      const grp = (label, list) => list.length ? sec(label, h('div', { class: 'card list' }, list.map(p => { const nx = D.nextFor(ctxBase(), p);
        return h('a', { href: '#/person/' + p.id, class: 'li' }, h('span', { class: 'col grow' }, h('b', { text: p.name }), h('span', { class: 'muted small', text: [p.id, p.designation].filter(Boolean).join(' · ') })), nx.length ? h('span', { class: 'status s-sent', text: 'Due' }) : null, icon('chev', 18)); }))) : null;
      body = h('div', { class: 'stack lg' }, h('div', { class: 'toolbar' }, seg, h('button', { type: 'button', class: 'btn small', onclick: () => editPerson(null) }, icon('plus', 18), 'Add')),
        grp('Employees', ppl.filter(p => p.kind === 'employee' && p.active !== false)), grp('Interns', ppl.filter(p => p.kind === 'intern' && p.active !== false)),
        grp('Candidates', ppl.filter(p => p.kind === 'candidate' && p.active !== false)), grp('Past', ppl.filter(p => p.active === false)),
        ppl.length ? null : h('p', { class: 'muted empty', text: 'No one yet.' }));
    } else {
      const cl = (S.data.clients || []).slice().sort((a, b) => a.name.localeCompare(b.name));
      body = h('div', { class: 'stack lg' }, h('div', { class: 'toolbar' }, seg, h('button', { type: 'button', class: 'btn small', onclick: () => editClient(null) }, icon('plus', 18), 'Add')),
        cl.length ? h('div', { class: 'card list' }, cl.map(c => { const n = (S.data.projects || []).filter(p => p.clientId === c.id).length;
          return h('a', { href: '#/client/' + c.id, class: 'li' }, h('span', { class: 'col grow' }, h('b', { text: c.name }), h('span', { class: 'muted small', text: c.id + ' · ' + n + (n === 1 ? ' project' : ' projects') })), icon('chev', 18)); }))
          : h('p', { class: 'muted empty', text: 'No clients yet. They are added when you issue a document.' }));
    }
    return shell('Contacts', 'Contacts', body);
  }
  function startFor(type, preset) { const id = newDraft(type, preset); go('#/draft/' + id); }
  function docsList(rows) { return rows.length ? h('div', { class: 'card list' }, rows.sort((a, b) => String(b.issuedAt).localeCompare(String(a.issuedAt))).map(r => h('button', { type: 'button', class: 'li', onclick: () => rowActions(r) },
    h('span', { class: 'col grow' }, h('b', { text: LABEL[r.type] + (r.amount && ['RC', 'FP', 'QT'].includes(r.type) ? ' · ' + U.inr(+r.amount) : '') }), h('span', { class: 'muted small mono', text: r.ref + ' · ' + U.fmtDateShort(r.docDate) })), statusPill(r.status)))) : h('p', { class: 'muted', text: 'No documents yet.' }); }
  function vPerson(id) {
    const p = D.byId(S.data.people, id); if (!p) { go('#/contacts', true); return null; }
    const nx = D.nextFor(ctxBase(), p);
    const rows = (S.data.register || []).filter(r => r.personId === id);
    const kinds = { employee: ['OL', 'PC', 'XL', 'LT_I'], intern: ['IL', 'IC', 'LT_I'], candidate: ['OL', 'LT_I'] }[p.kind] || ['LT_I'];
    const body = h('div', { class: 'stack lg' },
      h('div', { class: 'stack sm' }, h('span', { class: 'muted', text: [p.id, p.designation || p.kind].filter(Boolean).join(' · ') }), p.joiningDate ? h('span', { class: 'muted', text: 'Joined ' + U.fmtDate(p.joiningDate) }) : null,
        h('div', { class: 'chips' }, p.isManager ? h('span', { class: 'pill', text: 'Manager' }) : null, p.isSignatory ? h('span', { class: 'pill', text: 'Signatory' }) : null)),
      nx.map(n => h('div', { class: 'card nextcard stack sm' }, h('span', { class: 'eyebrow', text: 'Next' }), h('b', { class: 'lead', text: n.text }), h('button', { type: 'button', class: 'btn primary', text: n.cta, onclick: () => startFor(n.type, { personId: id }) }))),
      sec('Documents', docsList(rows)),
      sec('New document', h('div', { class: 'chips' }, kinds.map(k => h('button', { type: 'button', class: 'chip', text: T(k).label, onclick: () => startFor(k, { personId: id }) })))));
    return shell('Contacts', p.name, body, { back: '#/contacts', right: h('button', { type: 'button', class: 'link', text: 'Edit', onclick: () => editPerson(p) }) });
  }
  function vClient(id) {
    const c = D.byId(S.data.clients, id); if (!c) { go('#/contacts', true); return null; }
    const projs = (S.data.projects || []).filter(p => p.clientId === id);
    const body = h('div', { class: 'stack lg' },
      h('div', { class: 'stack sm' }, c.address ? h('span', { class: 'muted pre', text: c.address }) : null, h('span', { class: 'muted', text: [c.phone, c.email].filter(Boolean).join(' · ') })),
      sec('Projects', projs.length ? h('div', { class: 'stack' }, projs.map(p => { const f = D.projectFinance(ctxBase(), p.id);
        return h('div', { class: 'card stack sm' }, h('div', { class: 'sum-h' }, h('b', { text: p.id + ' · ' + p.name }), h('button', { type: 'button', class: 'link small', text: 'Edit', onclick: () => editProject(p) })),
          p.location ? h('span', { class: 'muted small', text: p.location }) : null,
          h('div', { class: 'kv' }, h('span', { text: 'Agreed' }), h('span', { text: f.agreed != null ? U.inr(f.agreed) : 'Not set' })), h('div', { class: 'kv' }, h('span', { text: 'Received' }), h('span', { text: U.inr(f.received) })),
          f.agreed != null ? h('div', { class: 'kv b' }, h('span', { text: 'Balance' }), h('span', { text: U.inr(Math.max(0, f.agreed - f.received)) })) : null,
          h('div', { class: 'chips' }, h('button', { type: 'button', class: 'chip', text: 'Receipt', onclick: () => startFor('RC', { clientId: id, projectId: p.id }) }), h('button', { type: 'button', class: 'chip', text: 'Fee proposal', onclick: () => startFor('FP', { clientId: id, projectId: p.id }) }), h('button', { type: 'button', class: 'chip', text: 'Quotation no.', onclick: () => startFor('QT', { clientId: id, projectId: p.id }) })));
      })) : h('p', { class: 'muted', text: 'No projects yet.' }), h('button', { type: 'button', class: 'link', text: 'Add project', onclick: () => editProject({ clientId: id }) })),
      sec('Documents', docsList((S.data.register || []).filter(r => r.clientId === id))));
    return shell('Contacts', c.name, body, { back: '#/contacts', right: h('button', { type: 'button', class: 'link', text: 'Edit', onclick: () => editClient(c) }) });
  }
  function entitySheet(title, fields, values, save) {
    sheet(api => {
      const ids = {}; const err = h('p', { class: 'err', role: 'alert' });
      const ctl = fields.map(([k, label, type, extra]) => {
        const id = 'es' + (++fid); ids[k] = id;
        if (type === 'toggle') { const b = h('button', { type: 'button', class: 'switch-row', id, role: 'switch', 'aria-checked': values[k] ? 'true' : 'false', onclick: () => { const on = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', on ? 'true' : 'false'); b.lastChild.className = 'switch' + (on ? ' on' : ''); } }, h('span', { text: label }), h('span', { class: 'switch' + (values[k] ? ' on' : '') })); return b; }
        if (type === 'select') { const s = h('select', { id }, extra.map(([v, l]) => h('option', { value: v, selected: values[k] === v ? true : false, text: l }))); return field(label, s, id); }
        const el = type === 'textarea' ? h('textarea', { id, rows: 2, maxlength: 300 }) : h('input', { id, type: type === 'date' ? 'date' : 'text', inputmode: type === 'money' ? 'decimal' : null, maxlength: 120 });
        el.value = values[k] == null ? '' : (type === 'money' && values[k] ? String(values[k] / 100) : values[k]);
        return field(label, el, id, { tag: extra === 'req' ? 'Required' : '' });
      });
      return h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: title }), ctl, err,
        h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: api.close }), h('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: async e => {
          const o = {}; for (const [k, , type, extra] of fields) { const el = document.getElementById(ids[k]);
            if (type === 'toggle') o[k] = el.getAttribute('aria-checked') === 'true';
            else if (type === 'money') { const v = el.value.trim(); if (v && U.toPaise(v) == null) { err.textContent = 'Check the amount.'; return; } o[k] = v ? String(U.toPaise(v)) : ''; }
            else o[k] = U.cleanText(el.value, 300).trim();
            if (extra === 'req' && !o[k]) { err.textContent = 'Fill in the required fields.'; return; } }
          e.target.disabled = true;
          try { await save(o); api.close(); render(); } catch (x) { err.textContent = x.message; e.target.disabled = false; } } })));
    }, { label: title });
  }
  function editPerson(p) {
    const v = p || { kind: 'employee', active: true };
    entitySheet(p ? 'Edit ' + p.name : 'Add person', [['name', 'Full name', 'text', 'req'], ['kind', 'Type', 'select', [['employee', 'Employee'], ['intern', 'Intern'], ['candidate', 'Candidate']]], ['designation', 'Designation', 'text'], ['address', 'Address', 'textarea'],
      ['phone', 'Phone', 'text'], ['email', 'Email', 'text'], ['joiningDate', 'Joining date', 'date'], ['isManager', 'Can be a reporting manager', 'toggle'], ['isSignatory', 'Authorised signatory', 'toggle'], ['coaNo', 'Council of Architecture no. (if any)', 'text'], ['active', 'Active', 'toggle']], v,
      async o => { const r = await A.call('savePerson', { entity: Object.assign({ id: p && p.id }, o) }); const i = S.data.people.findIndex(x => x.id === r.entity.id); if (i >= 0) S.data.people[i] = r.entity; else S.data.people.push(r.entity); persistData(); toast('Saved.'); });
  }
  function editClient(c) {
    entitySheet(c ? 'Edit ' + c.name : 'Add client', [['name', 'Client name', 'text', 'req'], ['address', 'Address', 'textarea'], ['phone', 'Phone', 'text'], ['email', 'Email', 'text']], c || {},
      async o => { const r = await A.call('saveClient', { entity: Object.assign({ id: c && c.id }, o) }); const i = S.data.clients.findIndex(x => x.id === r.entity.id); if (i >= 0) S.data.clients[i] = r.entity; else S.data.clients.push(r.entity); persistData(); toast('Saved.'); });
  }
  function editProject(p) {
    entitySheet(p.id ? 'Edit ' + p.id : 'Add project', [['name', 'Project name', 'text', 'req'], ['location', 'Location', 'text'], ['totalAgreed', 'Agreed total (optional)', 'money']], p,
      async o => { const r = await A.call('saveProject', { entity: Object.assign({ id: p.id, clientId: p.clientId }, o) }); const i = S.data.projects.findIndex(x => x.id === r.entity.id); if (i >= 0) S.data.projects[i] = r.entity; else S.data.projects.push(r.entity); persistData(); toast('Saved.'); });
  }

  /* ====================== settings ====================== */
  function vSettings() {
    const st = S.data.settings || {}; const me = (S.session && S.session.me) || {}; const g = me.kind === 'google';
    const inp = (k, label, val, opt) => { const id = 'st-' + k; const el = (opt && opt.area) ? h('textarea', { id, rows: 2, maxlength: 300 }) : h('input', { id, maxlength: 120, inputmode: opt && opt.num ? 'numeric' : null }); el.value = val == null ? '' : val; return field(label, el, id); };
    const saveFirm = async e => {
      const g2 = k => document.getElementById('st-' + k).value.trim();
      e.target.disabled = true;
      try { const r = await A.call('saveSettings', { settings: { proprietor: g2('proprietor'), phone: g2('phone'), email: g2('email'), address: g2('address'), udyamNo: g2('udyamNo'), nextProjectNumber: g2('nextProjectNumber') } }); S.data.settings = r.settings; persistData(); toast('Saved.'); }
      catch (x) { toast(x.message, 'warn'); } finally { e.target.disabled = false; }
    };
    const body = h('div', { class: 'stack lg' },
      sec('Signed in', h('div', { class: 'card stack sm' }, h('div', { class: 'kv' }, h('span', { text: me.name || me.id }), h('span', { class: 'muted small', text: g ? 'Google account' : 'Username and passcode' })),
        h('button', { type: 'button', class: 'btn', text: 'Sign out', onclick: askSignOut }))),
      g ? sec('Firm details', h('div', { class: 'stack' }, inp('proprietor', 'Proprietor', st.proprietor), inp('phone', 'Phone', st.phone), inp('email', 'Email', st.email), inp('address', 'Address', st.address, { area: 1 }), inp('udyamNo', 'Udyam Reg. No.', st.udyamNo),
        inp('nextProjectNumber', 'Next Project ID number', st.nextProjectNumber, { num: 1 }), h('p', { class: 'help', text: 'Printed on every document from now on. Next project will be P' + pad(st.nextProjectNumber || 1, 3) + '.' }),
        h('button', { type: 'button', class: 'btn primary', text: 'Save firm details', onclick: saveFirm })))
        : sec('Firm details', h('div', { class: 'card list' }, [['Proprietor', st.proprietor], ['Phone', st.phone], ['Email', st.email], ['Address', st.address], ['Udyam Reg. No.', st.udyamNo || '—'], ['Next Project ID', 'P' + pad(st.nextProjectNumber || 1, 3)]].map(([k, v]) => h('div', { class: 'kv' }, h('span', { text: k }), h('span', { text: v || '' }))),
          h('p', { class: 'muted small', text: 'These are printed on every document, so they can be changed only after signing in with an approved Google account.' }))),
      sec('Signatories and managers', h('p', { class: 'muted', text: 'Set who can sign documents and who can be a reporting manager on each person in Contacts › Team. The Council of Architecture number is stored on the person.' }), h('a', { href: '#/contacts', class: 'link', text: 'Open Team' })),
      g ? accessSection() : sec('Access', h('p', { class: 'muted', text: 'Access settings can be changed only after signing in with an approved Google account.' })),
      sec('Tools', h('div', { class: 'stack sm' }, h('button', { type: 'button', class: 'btn', onclick: verifyCopy }, icon('shield', 20), 'Verify a copy'), g ? h('button', { type: 'button', class: 'btn', onclick: showActivity }, icon('clock', 20), 'Recent activity') : null, h('button', { type: 'button', class: 'btn', onclick: () => { refresh().then(() => toast('Up to date.')); } }, icon('redo', 20), 'Reload data'))),
      sec('About', h('div', { class: 'card stack sm' }, h('b', { text: 'POORI' }), h('span', { class: 'muted small', text: 'Paper Out, On Record, Instantly · version ' + V }), h('span', { class: 'muted small', text: 'Montserrat (SIL Open Font License), pdf-lib (MIT), PDF.js (Apache 2.0).' }))));
    return shell('Settings', 'Settings', body);
  }
  const ACT = { login: 'Signed in', 'login-fail': 'Wrong passcode', 'login-locked': 'Passcode sign-in locked', 'login-denied': 'Google account refused', issue: 'Issued', download: 'Downloaded', cancel: 'Cancelled', status: 'Status changed', 'signed-copy': 'Signed copy uploaded', settings: 'Firm details changed', user: 'User changed', allowlist: 'Access list changed', 'signout-all': 'Signed out everywhere', 'add-Clients': 'Client added', 'edit-Clients': 'Client edited', 'add-People': 'Person added', 'edit-People': 'Person edited', 'add-Projects': 'Project added', 'edit-Projects': 'Project edited' };
  async function showActivity() {
    let r; try { r = await A.call('activity'); } catch (e) { toast(e.message, 'warn'); return; }
    sheet(api => h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: 'Recent activity' }), h('p', { class: 'muted small', text: 'Last 200 events, newest first. Passcodes and document contents are never recorded.' }),
      h('div', { class: 'card list activity' }, r.items.length ? r.items.map(x => h('div', { class: 'li' }, h('span', { class: 'col grow' }, h('b', { text: (ACT[x.action] || x.action) + (x.detail ? ' · ' + ({ google: 'Google', passcode: 'passcode' }[x.detail] || x.detail) : '') }), h('span', { class: 'muted small', text: x.who + ' · ' + new Date(x.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) })),
        /fail|locked|denied|signout-all/.test(x.action) ? h('span', { class: 'status s-declined', text: '!' }) : null)) : h('p', { class: 'muted', text: 'Nothing yet.' })),
      h('button', { class: 'btn block', type: 'button', text: 'Close', onclick: api.close })), { label: 'Recent activity' });
  }
  function accessSection() {
    const emails = (S.data.allowlist || []).slice();
    const box = h('div', { class: 'stack sm' });
    const fill = () => box.replaceChildren(...emails.map((e, i) => h('div', { class: 'li' }, h('span', { class: 'grow', text: e }), e === S.session.me.id ? h('span', { class: 'muted small', text: 'You' }) : h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove ' + e, onclick: () => { emails.splice(i, 1); fill(); } }, icon('x', 18)))));
    fill();
    const add = h('input', { type: 'email', placeholder: 'name@gmail.com', 'aria-label': 'Add a Google account', maxlength: 120 });
    const users = S.data.users || [];
    return h('div', { class: 'stack lg' },
      sec('Google accounts with access', h('div', { class: 'card stack sm' }, box, h('div', { class: 'row2' }, add, h('button', { type: 'button', class: 'btn', text: 'Add', onclick: () => { const v = add.value.trim().toLowerCase(); if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) && !emails.includes(v)) { emails.push(v); add.value = ''; fill(); } else toast('Enter a valid email address.', 'warn'); } })),
        h('button', { type: 'button', class: 'btn primary', text: 'Save access list', onclick: async () => { try { const r = await A.call('setAllowlist', { emails }); S.data.allowlist = r.allowlist; persistData(); toast('Access list saved.'); } catch (e) { toast(e.message, 'warn'); } } }))),
      sec('Username and passcode', h('div', { class: 'card stack sm' }, users.length ? users.map(u => h('div', { class: 'li' }, h('span', { class: 'col grow' }, h('b', { text: u.displayName || u.username }), h('span', { class: 'muted small mono', text: u.username + (u.active ? '' : ' · disabled') })),
          h('button', { type: 'button', class: 'link small', text: 'Reset', onclick: () => userSheet(u) }), u.active ? h('button', { type: 'button', class: 'link small danger', text: 'Disable', onclick: async () => { try { const r = await A.call('setUser', { username: u.username, active: false }); S.data.users = r.users; persistData(); render(); } catch (e) { toast(e.message, 'warn'); } } }) : null))
          : h('p', { class: 'muted small', text: 'No passcode users yet.' }),
        h('button', { type: 'button', class: 'btn', onclick: () => userSheet(null) }, icon('plus', 18), 'Add user'))),
      sec('Sessions', h('div', { class: 'card stack sm' }, h('p', { class: 'muted small', text: 'Signs out every device, including this one. Use it if a phone is lost or a passcode was shared.' }),
        h('button', { type: 'button', class: 'btn danger', text: 'Sign out everywhere', onclick: () => confirmSheet('Sign out every device?', 'Everyone will need to sign in again.', 'Sign out everywhere', async () => { try { await A.call('signOutEverywhere'); } catch (e) {} signOut(); }, true) }))));
  }
  function userSheet(u) {
    sheet(api => {
      const un = h('input', { id: 'uu', maxlength: 32, autocapitalize: 'none', value: u ? u.username : '', disabled: u ? true : false });
      const dn = h('input', { id: 'ud', maxlength: 60, value: u ? u.displayName || '' : '' });
      const pc = h('input', { id: 'up', type: 'password', maxlength: 128, autocomplete: 'new-password' });
      const err = h('p', { class: 'err', role: 'alert' });
      return h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: u ? 'Reset passcode for ' + u.username : 'Add user' }),
        field('Username', un, 'uu', { help: '3–32 characters: letters, digits, dot, dash, underscore. Avoid first names: a username that is easy to guess lets anyone lock it for 30 minutes.' }), field('Name', dn, 'ud'), field('New passcode', pc, 'up', { help: 'At least 12 characters, e.g. four unrelated words. Not the username, the firm name or 123456. Share it in person, not by message.' }), err,
        h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: api.close }), h('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: async () => {
          if (pc.value.length < 12) { err.textContent = 'Passcode must be at least 12 characters.'; return; }
          try { const r = await A.call('setUser', { username: un.value, displayName: dn.value, passcode: pc.value, active: true }); S.data.users = r.users; persistData(); api.close(); toast('Saved. Other devices using this username are signed out.'); render(); }
          catch (e) { err.textContent = e.message; } } })));
    }, { label: 'User' });
  }
  function askSignOut() {
    const n = myDrafts().length;
    if (!n) return signOut();
    confirmSheet('Sign out?', n + (n === 1 ? ' unfinished draft' : ' unfinished drafts') + ' on this phone will be deleted, along with the saved records.', 'Sign out', signOut, true);
  }
  function signOut() {
    wipeRecords(); S.drafts = {}; A.store.del('drafts');
    try { if (self.google && google.accounts) google.accounts.id.disableAutoSelect(); } catch (e) {}
    go('#/signin', true);
  }
  function confirmSheet(title, text, cta, fn, danger) {
    sheet(api => h('div', { class: 'stack' }, h('h2', { class: 'sheet-t', text: title }), text ? h('p', { class: 'muted', text }) : null,
      h('div', { class: 'row2' }, h('button', { class: 'btn', type: 'button', text: 'Cancel', onclick: api.close }), h('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), type: 'button', text: cta, onclick: () => { api.close(); fn(); } }))), { label: title });
  }

  /* ====================== boot ====================== */
  if (!A.store.ok()) document.body.prepend(h('div', { id: 'offline', class: 'bad' }, h('span', { text: 'This browser is blocking storage (private mode?). Drafts and sign-in won\'t be kept.' })));
  if (sessionLive()) claimDrafts();
  render();
  if (S.session) refresh(true);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js?v=' + V).catch(() => {});
  self.__app = { S, render, go, buildPdf, draftCtx }; // test hook
})();
