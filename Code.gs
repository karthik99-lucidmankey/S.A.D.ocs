/**
 * Studio Adrah Documents – server (Google Apps Script, runs in the Studio Adrah Google account).
 * Holds the register, contacts and settings in a Google Sheet, files issued PDFs in Drive,
 * assigns reference numbers under a lock, and checks every request's sign-in.
 *
 * One-time setup: fill SETUP below, run setup() from the editor, deploy as a web app
 * (Execute as: Me; Who has access: Anyone). See SETUP.md.
 */

var SETUP = {
  // Google sign-in client ID (from Google Cloud console, OAuth client of type "Web application")
  GOOGLE_CLIENT_ID: 'PASTE_CLIENT_ID.apps.googleusercontent.com',
  // Google accounts allowed to sign in (lower case)
  ALLOWLIST: ['studioadrah@gmail.com', 'RAHUL_GOOGLE_EMAIL', 'KARTHIK_GOOGLE_EMAIL'],
};

var APP_VERSION = '1.0.0';
var TZ = 'Asia/Kolkata';
var ROOT_NAME = 'Studio Adrah – Issued Documents';
var SESSION_DAYS = 7;
var RES_MINUTES = 10;
var MAX_PDF_BYTES = 8 * 1024 * 1024;

var TYPES = {
  RC: { dir: 'E', code: 'RC', folder: 'RC – Receipts', signed: false },
  FP: { dir: 'E', code: 'FP', folder: 'FP – Fee Proposals', signed: true },
  LT_E: { dir: 'E', code: 'LT', folder: 'LT – Letters', signed: true },
  QT: { dir: 'E', code: 'QT', folder: 'QT – Quotations', signed: false, noPdf: true },
  OL: { dir: 'I', code: 'OL', folder: 'OL – Offer Letters', signed: true },
  IL: { dir: 'I', code: 'IL', folder: 'IL – Internship Letters', signed: true },
  IC: { dir: 'I', code: 'IC', folder: 'IC – Internship Certificates', signed: true },
  PC: { dir: 'I', code: 'PC', folder: 'PC – Probation Confirmations', signed: true },
  XL: { dir: 'I', code: 'XL', folder: 'XL – Experience & Relieving Letters', signed: true },
  CR: { dir: 'I', code: 'CR', folder: 'CR – Circulars', signed: false },
  LT_I: { dir: 'I', code: 'LT', folder: 'LT – Letters', signed: true },
};
var DIR_FOLDER = { E: 'E – External', I: 'I – Internal' };
var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

var COLS = {
  Register: ['id', 'ref', 'typeKey', 'dir', 'type', 'fy', 'serial', 'rev', 'issuedAt', 'docDate', 'recipient', 'clientId', 'projectId', 'personId', 'amount', 'status', 'statusAt', 'issuedBy', 'fileId', 'fileName', 'signedFileId', 'sha256', 'signedSha256', 'cancelReason', 'supersedes', 'supersededBy', 'data'],
  People: ['id', 'name', 'address', 'phone', 'email', 'designation', 'kind', 'joiningDate', 'probationMonths', 'isManager', 'isSignatory', 'coaNo', 'active', 'updatedAt'],
  Clients: ['id', 'name', 'address', 'phone', 'email', 'updatedAt'],
  Projects: ['id', 'clientId', 'name', 'location', 'totalAgreed', 'updatedAt'],
  Settings: ['key', 'value'],
  Users: ['username', 'displayName', 'salt', 'hash', 'version', 'active', 'updatedAt'],
  Allow: ['email', 'active'],
  Log: ['at', 'who', 'action', 'detail'],
};

/* ====================== entry points ====================== */

function doGet() {
  return json_({ ok: true, app: 'Studio Adrah Documents', version: APP_VERSION });
}

function doPost(e) {
  var out;
  _cache = {};
  try {
    var raw = e && e.postData && e.postData.contents;
    if (!raw || raw.length > 12 * 1024 * 1024) throw err_('BAD_REQUEST', 'Request is empty or too large.');
    var req;
    try { req = JSON.parse(raw); } catch (x) { throw err_('BAD_REQUEST', 'Request could not be read.'); }
    if (!req || typeof req.action !== 'string') throw err_('BAD_REQUEST', 'Unknown request.');
    out = route_(req);
    out.ok = true;
  } catch (x) {
    if (x && x.appCode) out = { ok: false, error: x.appCode, message: x.message };
    else { out = { ok: false, error: 'SERVER', message: 'Something went wrong on the server. Nothing was saved.' }; try { console.error(x && x.stack || x); } catch (y) {} }
  }
  return json_(out);
}

function route_(req) {
  var a = req.action;
  if (a === 'loginGoogle') return loginGoogle_(req);
  if (a === 'loginPasscode') return loginPasscode_(req);
  var me = auth_(req.token);
  switch (a) {
    case 'bootstrap': return bootstrap_(me);
    case 'prepare': return prepare_(me, req);
    case 'commit': return commit_(me, req);
    case 'release': return release_(me, req);
    case 'download': return download_(me, req);
    case 'uploadSigned': return uploadSigned_(me, req);
    case 'setStatus': return setStatus_(me, req);
    case 'cancel': return cancel_(me, req);
    case 'verify': return verify_(me, req);
    case 'saveClient': return saveEntity_(me, 'Clients', req.entity);
    case 'saveProject': return saveEntity_(me, 'Projects', req.entity);
    case 'savePerson': return saveEntity_(me, 'People', req.entity);
    case 'saveSettings': return saveSettings_(me, req.settings);
    case 'setUser': return setUser_(me, req);
    case 'setAllowlist': return setAllowlist_(me, req);
    case 'signOutEverywhere': return signOutEverywhere_(me);
    default: throw err_('BAD_REQUEST', 'Unknown request.');
  }
}

/* ====================== setup ====================== */

function setup() {
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var rootId = props.getProperty('ROOT_FOLDER_ID');
    var root = rootId ? DriveApp.getFolderById(rootId) : DriveApp.createFolder(ROOT_NAME);
    props.setProperty('ROOT_FOLDER_ID', root.getId());
    var regFolder = child_(root, '00 Register');
    child_(root, DIR_FOLDER.E); child_(root, DIR_FOLDER.I);
    var sheetId = props.getProperty('SHEET_ID');
    var ss;
    if (sheetId) ss = SpreadsheetApp.openById(sheetId);
    else {
      ss = SpreadsheetApp.create('Studio Adrah – Register');
      var f = DriveApp.getFileById(ss.getId()); regFolder.addFile(f); DriveApp.getRootFolder().removeFile(f);
      props.setProperty('SHEET_ID', ss.getId());
    }
    Object.keys(COLS).forEach(function (name) {
      var sh = ss.getSheetByName(name) || ss.insertSheet(name);
      sh.getRange(1, 1, 1, COLS[name].length).setValues([COLS[name]]);
      sh.getRange(1, 1, Math.max(sh.getMaxRows(), 1000), COLS[name].length).setNumberFormat('@');
      sh.setFrozenRows(1);
      var prot = sh.protect().setDescription('Written by the Studio Adrah Documents app');
      prot.setWarningOnly(true);
    });
    var def = ss.getSheetByName('Sheet1'); if (def && ss.getSheets().length > 1) ss.deleteSheet(def);
    if (!props.getProperty('SECRET')) props.setProperty('SECRET', Utilities.getUuid() + Utilities.getUuid());
    if (!props.getProperty('EPOCH')) props.setProperty('EPOCH', '1');
    props.setProperty('GOOGLE_CLIENT_ID', SETUP.GOOGLE_CLIENT_ID);
    var allow = sheet_('Allow');
    if (allow.getLastRow() < 2) {
      SETUP.ALLOWLIST.forEach(function (em) { em = String(em).trim().toLowerCase(); if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) appendObj_('Allow', { email: em, active: 'true' }); });
    }
    var st = readSettings_();
    var seed = { proprietor: 'Rahul Ch', firmName: 'Studio Adrah', phone: '+91 7207261076', email: 'studioadrah@gmail.com',
      address: 'H. No. 6-9, Anupuram Colony, Dr. AS Rao Nagar, Kapra, Hyderabad 500062', udyamNo: '', nextProjectNumber: '46', defaults: '{}' };
    Object.keys(seed).forEach(function (k) { if (st[k] == null) writeSetting_(k, seed[k]); });
    if (rows_('People').length === 0) {
      appendObj_('People', { id: 'SA-01', name: 'Rahul Ch', designation: 'Founder and Principal Architect', kind: 'employee', isManager: 'true', isSignatory: 'true', coaNo: '', active: 'true', updatedAt: nowIso_() });
    }
    installBackupTrigger_();
  } finally { lock.releaseLock(); }
  Logger.log('Setup complete. Root folder: ' + ROOT_NAME);
}

function installBackupTrigger_() {
  var exists = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'monthlyBackup'; });
  if (!exists) ScriptApp.newTrigger('monthlyBackup').timeBased().onMonthDay(1).atHour(3).create();
}

function monthlyBackup() {
  var props = PropertiesService.getScriptProperties();
  var root = DriveApp.getFolderById(props.getProperty('ROOT_FOLDER_ID'));
  var backups = child_(child_(root, '00 Register'), 'Backups');
  DriveApp.getFileById(props.getProperty('SHEET_ID')).makeCopy('Register backup ' + today_(), backups);
}

/* ====================== auth ====================== */

function loginGoogle_(req) {
  rateLimit_('login');
  var idToken = String(req.idToken || '');
  if (!idToken || idToken.length > 4096) throw err_('AUTH', 'Google sign-in failed. Try again.');
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw err_('AUTH', 'Google sign-in failed. Try again.');
  var info = JSON.parse(res.getContentText());
  var clientId = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
  var okIss = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  if (info.aud !== clientId || !okIss || String(info.email_verified) !== 'true' || +info.exp * 1000 < Date.now()) throw err_('AUTH', 'Google sign-in failed. Try again.');
  var email = String(info.email || '').toLowerCase();
  if (!isAllowed_(email)) { log_(email, 'login-denied', ''); throw err_('NOT_ALLOWED', 'This Google account doesn\'t have access. Ask Karthik to add it.'); }
  log_(email, 'login', 'google');
  return { token: makeToken_({ k: 'g', u: email, n: info.name || email }), me: { id: email, kind: 'google', name: info.name || email } };
}

function loginPasscode_(req) {
  rateLimit_('login');
  var u = normUser_(req.username);
  var pass = String(req.passcode || '');
  var cache = CacheService.getScriptCache();
  var lockKey = 'lock_' + (u || '_');
  var lk = JSON.parse(cache.get(lockKey) || 'null');
  if (lk && lk.until > Date.now()) throw err_('LOCKED', 'Too many wrong tries. Passcode sign-in is locked for ' + Math.ceil((lk.until - Date.now()) / 60000) + ' more minutes.');
  var user = u ? findRow_('Users', 'username', u) : null;
  var ok = !!(user && user.active === 'true' && pass.length >= 1 && pass.length <= 200 && safeEq_(hashPass_(pass, user.salt), user.hash));
  if (!ok) {
    var n = (lk ? lk.n : 0) + 1;
    var left = 5 - n;
    if (n >= 5) { cache.put(lockKey, JSON.stringify({ n: 0, until: Date.now() + 30 * 60000 }), 1800); log_(u, 'login-locked', ''); throw err_('LOCKED', 'Too many wrong tries. Passcode sign-in is locked for 30 minutes.'); }
    cache.put(lockKey, JSON.stringify({ n: n, until: 0 }), 1800);
    throw err_('AUTH', 'Username or passcode didn\'t match. ' + left + (left === 1 ? ' try' : ' tries') + ' left.');
  }
  cache.remove(lockKey);
  log_(u, 'login', 'passcode');
  return { token: makeToken_({ k: 'p', u: u, v: user.version, n: user.displayName || u }), me: { id: u, kind: 'passcode', name: user.displayName || u } };
}

function auth_(token) {
  if (!token || typeof token !== 'string' || token.length > 2048) throw err_('SESSION', 'Please sign in again.');
  var parts = token.split('.');
  if (parts.length !== 2) throw err_('SESSION', 'Please sign in again.');
  if (!safeEq_(sign_(parts[0]), parts[1])) throw err_('SESSION', 'Please sign in again.');
  var p;
  try { p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()); } catch (x) { throw err_('SESSION', 'Please sign in again.'); }
  var props = PropertiesService.getScriptProperties();
  if (!p || p.e < Date.now() || String(p.ep) !== String(props.getProperty('EPOCH'))) throw err_('SESSION', 'Your sign-in has expired. Please sign in again.');
  if (p.k === 'g') { if (!isAllowed_(p.u)) throw err_('SESSION', 'This account no longer has access.'); }
  else if (p.k === 'p') { var user = findRow_('Users', 'username', p.u); if (!user || user.active !== 'true' || String(user.version) !== String(p.v)) throw err_('SESSION', 'Please sign in again.'); }
  else throw err_('SESSION', 'Please sign in again.');
  return { id: p.u, kind: p.k === 'g' ? 'google' : 'passcode', name: p.n };
}

function makeToken_(o) {
  var props = PropertiesService.getScriptProperties();
  o.e = Date.now() + SESSION_DAYS * 86400000; o.ep = props.getProperty('EPOCH');
  var payload = Utilities.base64EncodeWebSafe(JSON.stringify(o)).replace(/=+$/, '');
  return payload + '.' + sign_(payload);
}
function sign_(s) {
  var secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret)).replace(/=+$/, '');
}
function safeEq_(a, b) {
  a = String(a || ''); b = String(b || '');
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  return diff === 0 && a.length > 0;
}
function hashPass_(pass, salt) {
  var h = salt + '|' + pass;
  for (var i = 0; i < 2000; i++) h = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + '|' + salt, Utilities.Charset.UTF_8));
  return h;
}
function hex_(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) { var b = (bytes[i] + 256) % 256; s += (b < 16 ? '0' : '') + b.toString(16); } return s; }
function normUser_(u) { u = String(u || '').trim().toLowerCase(); return /^[a-z0-9._-]{3,32}$/.test(u) ? u : ''; }
function isAllowed_(email) { email = String(email || '').toLowerCase(); return rows_('Allow').some(function (r) { return r.email === email && r.active === 'true'; }); }
function rateLimit_(bucket) {
  var cache = CacheService.getScriptCache(); var key = 'rl_' + bucket + '_' + Math.floor(Date.now() / 60000);
  var n = +(cache.get(key) || 0) + 1; cache.put(key, String(n), 120);
  if (n > 30) throw err_('BUSY', 'Too many sign-in attempts. Wait a minute and try again.');
}
function requireGoogle_(me) { if (me.kind !== 'google') throw err_('FORBIDDEN', 'Only a Google-signed admin can change this.'); }

/* ====================== data ====================== */

function bootstrap_(me) {
  var users = rows_('Users').map(function (u) { return { username: u.username, displayName: u.displayName, active: u.active === 'true' }; });
  return {
    me: me, serverToday: today_(), version: APP_VERSION,
    settings: publicSettings_(), people: rows_('People').map(person_), clients: rows_('Clients').map(plain_), projects: rows_('Projects').map(project_),
    register: rows_('Register').map(reg_), users: users,
    allowlist: me.kind === 'google' ? rows_('Allow').filter(function (r) { return r.active === 'true'; }).map(function (r) { return r.email; }) : [],
  };
}
function publicSettings_() {
  var s = readSettings_(); var d = {};
  try { d = JSON.parse(s.defaults || '{}'); } catch (x) {}
  return { firmName: s.firmName, proprietor: s.proprietor, phone: s.phone, email: s.email, address: s.address, udyamNo: s.udyamNo, nextProjectNumber: +s.nextProjectNumber || 1, defaults: d };
}
function person_(r) { return { id: r.id, name: r.name, address: r.address, phone: r.phone, email: r.email, designation: r.designation, kind: r.kind, joiningDate: r.joiningDate, probationMonths: r.probationMonths ? +r.probationMonths : null, isManager: r.isManager === 'true', isSignatory: r.isSignatory === 'true', coaNo: r.coaNo, active: r.active !== 'false' }; }
function project_(r) { return { id: r.id, clientId: r.clientId, name: r.name, location: r.location, totalAgreed: r.totalAgreed ? +r.totalAgreed : null }; }
function plain_(r) { var o = {}; Object.keys(r).forEach(function (k) { if (k !== '_row') o[k] = r[k]; }); return o; }
function reg_(r) {
  var o = plain_(r); o.serial = +r.serial || 0; o.rev = +r.rev || 0; o.amount = r.amount === '' ? null : +r.amount;
  try { o.data = r.data ? JSON.parse(r.data) : {}; } catch (x) { o.data = {}; }
  return o;
}

var ENTITY_FIELDS = {
  Clients: { name: 120, address: 300, phone: 30, email: 120 },
  Projects: { clientId: 20, name: 120, location: 120, totalAgreed: 20 },
  People: { name: 120, address: 300, phone: 30, email: 120, designation: 80, kind: 20, joiningDate: 10, probationMonths: 3, isManager: 5, isSignatory: 5, coaNo: 40, active: 5 },
};
function cleanEntity_(sheet, e) {
  if (!e || typeof e !== 'object') throw err_('BAD_REQUEST', 'Missing details.');
  var spec = ENTITY_FIELDS[sheet]; var o = {};
  Object.keys(spec).forEach(function (k) { if (e[k] != null) o[k] = clip_(e[k], spec[k]); });
  if ('name' in spec && !String(o.name || e.name || '').trim() && !e.id) throw err_('BAD_REQUEST', 'A name is required.');
  if (sheet === 'People') {
    if (o.kind && ['employee', 'intern', 'candidate'].indexOf(o.kind) < 0) o.kind = 'employee';
    ['isManager', 'isSignatory', 'active'].forEach(function (k) { if (k in o) o[k] = String(o[k] === 'true' || e[k] === true); });
    if (o.joiningDate && !/^\d{4}-\d{2}-\d{2}$/.test(o.joiningDate)) delete o.joiningDate;
  }
  if (sheet === 'Projects' && 'totalAgreed' in o) { var v = String(e.totalAgreed == null ? '' : e.totalAgreed); o.totalAgreed = /^\d{1,13}$/.test(v) ? v : ''; }
  return o;
}
function saveEntity_(me, sheet, e) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { var r = upsertEntity_(me, sheet, e); return { entity: sheet === 'People' ? person_(r) : sheet === 'Projects' ? project_(r) : plain_(r) }; }
  finally { lock.releaseLock(); }
}
function upsertEntity_(me, sheet, e) {
  var o = cleanEntity_(sheet, e);
  o.updatedAt = nowIso_();
  if (e.id && !/^tmp-/.test(e.id)) {
    var row = findRow_(sheet, 'id', String(e.id));
    if (!row) throw err_('NOT_FOUND', 'That record no longer exists.');
    updateRow_(sheet, row._row, o); log_(me.id, 'edit-' + sheet, e.id);
    return Object.assign(row, o);
  }
  if (sheet === 'Projects' && (!o.clientId || !findRow_('Clients', 'id', o.clientId))) throw err_('BAD_REQUEST', 'The project needs a client.');
  o.id = nextId_(sheet);
  if (sheet === 'People') { if (o.active == null) o.active = 'true'; if (!o.kind) o.kind = 'employee'; }
  appendObj_(sheet, o); log_(me.id, 'add-' + sheet, o.id);
  return o;
}
function nextId_(sheet) {
  var ids = rows_(sheet).map(function (r) { return r.id; });
  if (sheet === 'Clients') return 'C' + pad_(maxNum_(ids, /^C(\d+)$/) + 1, 3);
  if (sheet === 'People') return 'SA-' + pad_(maxNum_(ids, /^SA-(\d+)$/) + 1, 2);
  if (sheet === 'Projects') {
    var s = readSettings_(); var n = Math.max(+s.nextProjectNumber || 1, maxNum_(ids, /^P(\d+)$/) + 1);
    writeSetting_('nextProjectNumber', String(n + 1));
    return 'P' + pad_(n, 3);
  }
}
function maxNum_(ids, re) { var m = 0; ids.forEach(function (id) { var x = re.exec(id || ''); if (x) m = Math.max(m, +x[1]); }); return m; }

function saveSettings_(me, s) {
  if (!s || typeof s !== 'object') throw err_('BAD_REQUEST', 'Missing settings.');
  var allowed = { firmName: 80, proprietor: 80, phone: 40, email: 120, address: 300, udyamNo: 40, nextProjectNumber: 6 };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    Object.keys(allowed).forEach(function (k) {
      if (s[k] == null) return;
      var v = clip_(s[k], allowed[k]);
      if (k === 'nextProjectNumber') { if (!/^\d{1,5}$/.test(v)) throw err_('BAD_REQUEST', 'Next Project ID must be a number.'); var used = maxNum_(rows_('Projects').map(function (r) { return r.id; }), /^P(\d+)$/); if (+v <= used) throw err_('BAD_REQUEST', 'Project P' + pad_(used, 3) + ' already exists. Use a higher number.'); }
      writeSetting_(k, v);
    });
    if (s.defaults && typeof s.defaults === 'object') {
      var d = {}; Object.keys(s.defaults).slice(0, 40).forEach(function (k) { if (/^[a-zA-Z]{1,30}$/.test(k)) d[k] = clip_(s.defaults[k], 200); });
      var cur = {}; try { cur = JSON.parse(readSettings_().defaults || '{}'); } catch (x) {}
      writeSetting_('defaults', JSON.stringify(Object.assign(cur, d)));
    }
    log_(me.id, 'settings', Object.keys(s).join(','));
  } finally { lock.releaseLock(); }
  return { settings: publicSettings_() };
}

function setUser_(me, req) {
  requireGoogle_(me);
  var u = normUser_(req.username); if (!u) throw err_('BAD_REQUEST', 'Username: 3–32 characters, letters, digits, dot, dash or underscore.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var row = findRow_('Users', 'username', u);
    var o = { displayName: clip_(req.displayName || (row && row.displayName) || u, 60), active: String(req.active !== false), updatedAt: nowIso_() };
    if (req.passcode != null) {
      var p = String(req.passcode);
      if (p.length < 12 || p.length > 128) throw err_('BAD_REQUEST', 'Passcode must be 12 to 128 characters.');
      o.salt = Utilities.getUuid(); o.hash = hashPass_(p, o.salt);
      o.version = String((row ? +row.version || 0 : 0) + 1);
    } else if (!row) throw err_('BAD_REQUEST', 'Set a passcode for the new user.');
    else if (req.active === false) o.version = String((+row.version || 0) + 1);
    if (row) updateRow_('Users', row._row, o); else { o.username = u; appendObj_('Users', o); }
    log_(me.id, 'user', u + (req.passcode != null ? ' passcode' : '') + (req.active === false ? ' disabled' : ''));
  } finally { lock.releaseLock(); }
  return { users: rows_('Users').map(function (x) { return { username: x.username, displayName: x.displayName, active: x.active === 'true' }; }) };
}

function setAllowlist_(me, req) {
  requireGoogle_(me);
  var list = (req.emails || []).map(function (e) { return String(e).trim().toLowerCase(); }).filter(function (e) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e); });
  list = list.filter(function (e, i) { return list.indexOf(e) === i; }).slice(0, 20);
  if (list.indexOf(me.id) < 0) throw err_('BAD_REQUEST', 'You can\'t remove your own account.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var sh = sheet_('Allow'); var last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, 2).clearContent();
    if (list.length) sh.getRange(2, 1, list.length, 2).setValues(list.map(function (e) { return [e, 'true']; }));
    cacheBust_('Allow');
    log_(me.id, 'allowlist', list.join(' '));
  } finally { lock.releaseLock(); }
  return { allowlist: list };
}

function signOutEverywhere_(me) {
  requireGoogle_(me);
  var props = PropertiesService.getScriptProperties();
  props.setProperty('EPOCH', String((+props.getProperty('EPOCH') || 1) + 1));
  log_(me.id, 'signout-all', '');
  return {};
}

/* ====================== numbering and issue ====================== */

function prepare_(me, req) {
  var t = TYPES[req.typeKey]; if (!t) throw err_('BAD_REQUEST', 'Unknown document type.');
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    // create new contacts first, so their IDs can be printed on the document
    var ids = {};
    var ne = req.newEntities || {};
    if (ne.client) { var c = upsertEntity_(me, 'Clients', ne.client); ids.client = { tmp: ne.client.id, id: c.id }; }
    if (ne.project) { var pr = Object.assign({}, ne.project); if (ids.client && pr.clientId === ids.client.tmp) pr.clientId = ids.client.id; var p = upsertEntity_(me, 'Projects', pr); ids.project = { tmp: ne.project.id, id: p.id }; }
    if (ne.person) { var pe = upsertEntity_(me, 'People', ne.person); ids.person = { tmp: ne.person.id, id: pe.id }; }

    var today = today_(); var fy = fyOf_(today);
    var regs = rows_('Register');
    var cache = CacheService.getScriptCache();
    var res, ref, serial, rev = 0;
    if (req.supersedes) {
      var orig = regs.filter(function (r) { return r.id === req.supersedes; })[0];
      if (!orig) throw err_('NOT_FOUND', 'The document to correct no longer exists.');
      if (orig.status === 'Cancelled' || orig.status === 'Superseded') throw err_('BAD_REQUEST', 'That document is ' + orig.status.toLowerCase() + ' and can\'t be corrected.');
      if (orig.typeKey !== req.typeKey) throw err_('BAD_REQUEST', 'A correction must be the same document type.');
      var base = orig.ref.replace(/-R\d+$/, '');
      var key = 'resr_' + base; var list = liveRes_(cache, key);
      rev = Math.max(maxRev_(regs, base), list.reduce(function (m, x) { return Math.max(m, x.s); }, 0)) + 1;
      fy = orig.fy; serial = +orig.serial; ref = base + '-R' + rev;
      res = { id: Utilities.getUuid(), s: rev, exp: Date.now() + RES_MINUTES * 60000, u: me.id, ref: ref, typeKey: req.typeKey, fy: fy, serial: serial, rev: rev, supersedes: orig.id, date: today };
      list.push(res); cache.put(key, JSON.stringify(list), 21600);
    } else {
      var k2 = 'res_' + req.typeKey.replace('_I', '').replace('_E', '') + '_' + t.dir + '_' + fy; var l2 = liveRes_(cache, k2);
      var maxReg = regs.filter(function (r) { return r.dir === t.dir && r.type === t.code && r.fy === fy; }).reduce(function (m, r) { return Math.max(m, +r.serial || 0); }, 0);
      serial = Math.max(maxReg, l2.reduce(function (m, x) { return Math.max(m, x.s); }, 0)) + 1;
      ref = 'SA/' + t.dir + '/' + t.code + '/' + fy + '/' + pad_(serial, 3);
      res = { id: Utilities.getUuid(), s: serial, exp: Date.now() + RES_MINUTES * 60000, u: me.id, ref: ref, typeKey: req.typeKey, fy: fy, serial: serial, rev: 0, date: today };
      l2.push(res); cache.put(k2, JSON.stringify(l2), 21600);
    }
    cache.put('resid_' + res.id, JSON.stringify(res), RES_MINUTES * 60 + 120);
    return { reservation: { id: res.id, ref: ref, date: today, fy: fy, expiresAt: res.exp }, ids: ids,
      people: ids.person ? rows_('People').map(person_) : undefined, clients: ids.client ? rows_('Clients').map(plain_) : undefined, projects: (ids.project || ids.client) ? rows_('Projects').map(project_) : undefined,
      settings: ids.project ? publicSettings_() : undefined };
  } finally { lock.releaseLock(); }
}
function liveRes_(cache, key) { var l = []; try { l = JSON.parse(cache.get(key) || '[]'); } catch (x) {} return l.filter(function (x) { return x.exp > Date.now(); }); }
function maxRev_(regs, base) { return regs.reduce(function (m, r) { if (r.ref === base || r.ref.indexOf(base + '-R') === 0) { var x = /-R(\d+)$/.exec(r.ref); return Math.max(m, x ? +x[1] : 0); } return m; }, 0); }

function release_(me, req) {
  var cache = CacheService.getScriptCache(); var res = JSON.parse(cache.get('resid_' + String(req.reservationId || '')) || 'null');
  if (!res || res.u !== me.id) return {};
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var t = TYPES[res.typeKey];
    var key = res.rev ? 'resr_' + res.ref.replace(/-R\d+$/, '') : 'res_' + res.typeKey.replace('_I', '').replace('_E', '') + '_' + t.dir + '_' + res.fy;
    cache.put(key, JSON.stringify(liveRes_(cache, key).filter(function (x) { return x.id !== res.id; })), 21600);
    cache.remove('resid_' + res.id);
  } finally { lock.releaseLock(); }
  return {};
}

function commit_(me, req) {
  var cache = CacheService.getScriptCache();
  var res = JSON.parse(cache.get('resid_' + String(req.reservationId || '')) || 'null');
  if (!res || res.u !== me.id || res.exp < Date.now()) throw err_('RESERVATION', 'The number reservation expired. Tap Issue again.');
  var t = TYPES[res.typeKey];
  var meta = req.meta || {};
  var bytes = null, sha = '';
  if (!t.noPdf) {
    if (typeof req.pdf !== 'string' || req.pdf.length < 100) throw err_('BAD_REQUEST', 'The PDF is missing.');
    try { bytes = Utilities.base64Decode(req.pdf); } catch (x) { throw err_('BAD_REQUEST', 'The PDF could not be read.'); }
    if (bytes.length > MAX_PDF_BYTES) throw err_('BAD_REQUEST', 'The PDF is too large.');
    if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) !== '%PDF-') throw err_('BAD_REQUEST', 'That is not a PDF.');
    sha = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  }
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var regs = rows_('Register');
    if (regs.some(function (r) { return r.ref === res.ref; })) throw err_('NUMBER_TAKEN', 'That number was just used by someone else. Tap Issue again.');
    var dataStr = '{}';
    try { dataStr = JSON.stringify(meta.data || {}); } catch (x) {}
    if (dataStr.length > 45000) throw err_('BAD_REQUEST', 'The document details are too long.');
    var recipient = clip_(meta.recipient || '', 160);
    var fileId = '', fileName = '';
    if (!t.noPdf) {
      fileName = res.ref.replace(/\//g, '-') + '_' + shortName_(recipient) + (meta.projectId ? '_' + clip_(meta.projectId, 10).replace(/[^A-Za-z0-9]/g, '') : '') + '.pdf';
      var folder = typeFolder_(t, res.date);
      var file = folder.createFile(Utilities.newBlob(bytes, 'application/pdf', fileName));
      file.setDescription(res.ref + ' · issued ' + res.date + ' by ' + me.name);
      fileId = file.getId();
    }
    var row = {
      id: Utilities.getUuid(), ref: res.ref, typeKey: res.typeKey, dir: t.dir, type: t.code, fy: res.fy, serial: String(res.serial), rev: String(res.rev || 0),
      issuedAt: nowIso_(), docDate: res.date, recipient: recipient, clientId: clip_(meta.clientId || '', 20), projectId: clip_(meta.projectId || '', 20), personId: clip_(meta.personId || '', 20),
      amount: meta.amount != null && /^\d{1,13}$/.test(String(meta.amount)) ? String(meta.amount) : '', status: 'Issued', statusAt: nowIso_(), issuedBy: me.name || me.id,
      fileId: fileId, fileName: fileName, signedFileId: '', sha256: sha, signedSha256: '', cancelReason: '', supersedes: res.supersedes || '', supersededBy: '', data: dataStr,
    };
    try { appendObj_('Register', row); }
    catch (x) { if (fileId) { try { DriveApp.getFileById(fileId).setTrashed(true); } catch (y) {} } throw x; }
    if (res.supersedes) {
      var orig = findRow_('Register', 'id', res.supersedes);
      if (orig) updateRow_('Register', orig._row, { status: 'Superseded', statusAt: nowIso_(), supersededBy: row.id });
    }
    // remember last-used terms as defaults
    if (meta.rememberDefaults && typeof meta.rememberDefaults === 'object') {
      var cur = {}; try { cur = JSON.parse(readSettings_().defaults || '{}'); } catch (x) {}
      Object.keys(meta.rememberDefaults).slice(0, 20).forEach(function (k) { if (/^[a-zA-Z]{1,30}$/.test(k)) cur[k] = clip_(meta.rememberDefaults[k], 200); });
      writeSetting_('defaults', JSON.stringify(cur));
    }
    // drop the reservation
    var key = res.rev ? 'resr_' + res.ref.replace(/-R\d+$/, '') : 'res_' + res.typeKey.replace('_I', '').replace('_E', '') + '_' + t.dir + '_' + res.fy;
    cache.put(key, JSON.stringify(liveRes_(cache, key).filter(function (x) { return x.id !== res.id; })), 21600);
    cache.remove('resid_' + res.id);
    log_(me.id, 'issue', res.ref);
    return { row: reg_(row), superseded: res.supersedes || null, folderPath: t.noPdf ? '' : folderPath_(t, res.date) };
  } finally { lock.releaseLock(); }
}

function typeFolder_(t, date) {
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID'));
  var f = child_(child_(root, DIR_FOLDER[t.dir]), t.folder);
  if (t.dir === 'E') f = child_(child_(f, fyOf_(date)), monthFolder_(date));
  return f;
}
function folderPath_(t, date) { var p = [DIR_FOLDER[t.dir], t.folder]; if (t.dir === 'E') p.push(fyOf_(date), monthFolder_(date)); return p.join(' › '); }
function signedFolder_(t) {
  var root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID'));
  return child_(child_(child_(root, DIR_FOLDER[t.dir]), t.folder), 'Signed Copies');
}

/* ====================== register actions ====================== */

function getRow_(id) { var r = findRow_('Register', 'id', String(id || '')); if (!r) throw err_('NOT_FOUND', 'That document is not in the register.'); return r; }

function download_(me, req) {
  var r = getRow_(req.rowId);
  var id = req.which === 'signed' ? r.signedFileId : r.fileId;
  if (!id) throw err_('NOT_FOUND', 'No file is stored for that document.');
  var f = DriveApp.getFileById(id);
  return { name: r.fileName, pdf: Utilities.base64Encode(f.getBlob().getBytes()) };
}

function uploadSigned_(me, req) {
  var r = getRow_(req.rowId); var t = TYPES[r.typeKey];
  if (!t || !t.signed) throw err_('BAD_REQUEST', 'This document type doesn\'t need a signature.');
  if (r.status === 'Cancelled' || r.status === 'Superseded') throw err_('BAD_REQUEST', 'This document is ' + r.status.toLowerCase() + '.');
  var bytes; try { bytes = Utilities.base64Decode(String(req.pdf || '')); } catch (x) { throw err_('BAD_REQUEST', 'The file could not be read.'); }
  if (!bytes || bytes.length < 100 || bytes.length > 15 * 1024 * 1024) throw err_('BAD_REQUEST', 'Choose a PDF under 15 MB.');
  if (String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) !== '%PDF-') throw err_('BAD_REQUEST', 'That file is not a PDF.');
  var sha = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes));
  var lock = LockService.getScriptLock(); lock.waitLock(25000);
  try {
    var file = signedFolder_(t).createFile(Utilities.newBlob(bytes, 'application/pdf', r.fileName));
    file.setDescription(r.ref + ' · signed copy uploaded ' + today_() + ' by ' + me.name);
    if (r.signedFileId) { try { DriveApp.getFileById(r.signedFileId).setTrashed(true); } catch (x) {} }
    var upd = { signedFileId: file.getId(), signedSha256: sha };
    if (r.status === 'Issued' || r.status === 'Sent') { upd.status = 'Signed'; upd.statusAt = nowIso_(); }
    updateRow_('Register', r._row, upd);
    log_(me.id, 'signed-copy', r.ref);
    return { row: reg_(Object.assign(r, upd)) };
  } finally { lock.releaseLock(); }
}

var STATUSES = ['Issued', 'Sent', 'Signed', 'Accepted', 'Declined'];
function setStatus_(me, req) {
  if (STATUSES.indexOf(req.status) < 0) throw err_('BAD_REQUEST', 'Unknown status.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var r = getRow_(req.rowId);
    if (r.status === 'Cancelled' || r.status === 'Superseded') throw err_('BAD_REQUEST', 'This document is ' + r.status.toLowerCase() + '.');
    var upd = { status: req.status, statusAt: nowIso_() };
    updateRow_('Register', r._row, upd); log_(me.id, 'status', r.ref + ' ' + req.status);
    return { row: reg_(Object.assign(r, upd)) };
  } finally { lock.releaseLock(); }
}

function cancel_(me, req) {
  var reason = clip_(req.reason || '', 200).trim();
  if (reason.length < 3) throw err_('BAD_REQUEST', 'Give a short reason for cancelling.');
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var r = getRow_(req.rowId);
    if (r.status === 'Cancelled' || r.status === 'Superseded') throw err_('BAD_REQUEST', 'This document is already ' + r.status.toLowerCase() + '.');
    var upd = { status: 'Cancelled', statusAt: nowIso_(), cancelReason: reason };
    updateRow_('Register', r._row, upd);
    if (r.fileId) { try { var f = DriveApp.getFileById(r.fileId); f.setDescription((f.getDescription() || '') + ' · CANCELLED ' + today_() + ': ' + reason); } catch (x) {} }
    log_(me.id, 'cancel', r.ref + ' ' + reason);
    return { row: reg_(Object.assign(r, upd)) };
  } finally { lock.releaseLock(); }
}

function verify_(me, req) {
  var h = String(req.sha256 || '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(h)) throw err_('BAD_REQUEST', 'Could not read that file.');
  var r = rows_('Register').filter(function (x) { return x.sha256 === h || x.signedSha256 === h; })[0];
  return r ? { match: true, which: r.sha256 === h ? 'issued' : 'signed', row: reg_(r) } : { match: false };
}

/* ====================== sheet helpers ====================== */

var _cache = {};
function ss_() { if (!_cache.ss) _cache.ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID')); return _cache.ss; }
function sheet_(name) { var sh = ss_().getSheetByName(name); if (!sh) throw err_('SETUP', 'The register is not set up. Run setup() in the script editor.'); return sh; }
function cacheBust_(name) { delete _cache['rows_' + name]; }
function rows_(name) {
  if (_cache['rows_' + name]) return _cache['rows_' + name];
  var sh = sheet_(name); var cols = COLS[name]; var last = sh.getLastRow();
  var out = [];
  if (last >= 2) {
    var vals = sh.getRange(2, 1, last - 1, cols.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (vals[i].every(function (v) { return v === '' || v == null; })) continue;
      var o = { _row: i + 2 };
      for (var j = 0; j < cols.length; j++) o[cols[j]] = vals[i][j] == null ? '' : String(vals[i][j]);
      out.push(o);
    }
  }
  _cache['rows_' + name] = out;
  return out;
}
function findRow_(name, key, val) { var r = rows_(name); for (var i = 0; i < r.length; i++) if (r[i][key] === val) return r[i]; return null; }
function safeCell_(v) { v = v == null ? '' : String(v); return /^[=+\-@\t\r]/.test(v) ? "'" + v : v; }
function appendObj_(name, o) {
  var cols = COLS[name]; var sh = sheet_(name);
  var row = cols.map(function (c) { return safeCell_(o[c]); });
  var r = sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, cols.length).setNumberFormat('@').setValues([row]);
  cacheBust_(name);
}
function updateRow_(name, rowNum, o) {
  var cols = COLS[name]; var sh = sheet_(name);
  var cur = sh.getRange(rowNum, 1, 1, cols.length).getValues()[0];
  cols.forEach(function (c, i) { if (c in o) cur[i] = safeCell_(o[c]); });
  sh.getRange(rowNum, 1, 1, cols.length).setValues([cur]);
  cacheBust_(name);
}
function unsafe_(v) { v = String(v == null ? '' : v); return /^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v; }
function readSettings_() { var o = {}; rows_('Settings').forEach(function (r) { o[r.key] = unsafe_(r.value); }); return o; }
function writeSetting_(k, v) {
  var row = findRow_('Settings', 'key', k);
  if (row) updateRow_('Settings', row._row, { value: v }); else appendObj_('Settings', { key: k, value: v });
}
function log_(who, action, detail) { try { appendObj_('Log', { at: nowIso_(), who: who, action: action, detail: clip_(detail, 300) }); } catch (x) {} }

/* ====================== small helpers ====================== */

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function err_(code, msg) { var e = new Error(msg); e.appCode = code; return e; }
function clip_(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').slice(0, n); }
function pad_(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function nowIso_() { return new Date().toISOString(); }
function fyOf_(d) { var y = +d.slice(0, 4), m = +d.slice(5, 7); var end = m >= 4 ? y + 1 : y; return 'FY' + pad_(end % 100, 2); }
function monthFolder_(d) { var m = +d.slice(5, 7); return pad_(((m - 4 + 12) % 12) + 1, 2) + ' ' + MONTHS[m - 1]; }
function child_(parent, name) { var it = parent.getFoldersByName(name); return it.hasNext() ? it.next() : parent.createFolder(name); }
function shortName_(name) {
  var words = String(name || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').split(/[\s._,\/\\]+/)
    .filter(function (w) { return w && !/^(mr|mrs|ms|miss|dr|shri|smt|sri|prof|er|ar)\.?$/i.test(w); })
    .map(function (w) { return w.replace(/[^A-Za-z0-9-]/g, ''); }).filter(Boolean);
  var s = words.map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join('-').replace(/-+/g, '-');
  if (s.length > 40) s = s.slice(0, 40).replace(/-[^-]*$/, '') || s.slice(0, 40);
  return s || 'Recipient';
}

/**
 * Run from the editor ONLY after test runs, before real use: clears the register if every row
 * is cancelled (or it has 10 rows or fewer that you have cancelled), and moves their files to Trash.
 * Contacts and settings are kept. Refuses if any document is still live.
 */
function clearTestDocuments() {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var regs = rows_('Register');
    if (regs.length > 10) throw new Error('More than 10 documents: this is not a test register. Nothing was changed.');
    var live = regs.filter(function (r) { return r.status !== 'Cancelled' && r.status !== 'Superseded'; });
    if (live.length) throw new Error('Cancel these first in the app: ' + live.map(function (r) { return r.ref; }).join(', ') + '. Nothing was changed.');
    regs.forEach(function (r) { [r.fileId, r.signedFileId].forEach(function (id) { if (id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (x) {} } }); });
    var sh = sheet_('Register'); var last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, COLS.Register.length).clearContent();
    cacheBust_('Register');
    log_('editor', 'clear-test-documents', regs.length + ' rows');
    Logger.log('Cleared ' + regs.length + ' test documents. Numbering starts again at 001.');
  } finally { lock.releaseLock(); }
}
