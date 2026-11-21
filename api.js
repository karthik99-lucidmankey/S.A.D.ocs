/* Server calls, session and on-device storage. */
(function (root) {
  'use strict';
  const C = root.APP_CONFIG || {};
  const KEY = 'sad.v1.';

  const store = {
    get(k, def) { try { const v = localStorage.getItem(KEY + k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(KEY + k); } catch (e) {} },
    ok() { try { localStorage.setItem(KEY + 't', '1'); localStorage.removeItem(KEY + 't'); return true; } catch (e) { return false; } },
  };

  class ApiError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

  async function call(action, body, opts) {
    opts = opts || {};
    if (!C.API_URL || /PASTE/.test(C.API_URL)) throw new ApiError('CONFIG', 'The app is not connected to its server yet. Add the server URL in config.js.');
    if (!navigator.onLine) throw new ApiError('OFFLINE', 'You are offline. Connect to the internet and try again.');
    const payload = Object.assign({ action }, body || {});
    const s = store.get('session', null);
    if (s && s.token && action !== 'loginGoogle' && action !== 'loginPasscode') payload.token = s.token;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl && ctrl.abort(), opts.timeout || 45000);
    let res;
    try {
      res = await fetch(C.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(payload), redirect: 'follow', signal: ctrl ? ctrl.signal : undefined, cache: 'no-store' });
    } catch (e) {
      throw new ApiError('NETWORK', e && e.name === 'AbortError' ? 'The server took too long to answer. Check your connection and try again.' : 'Could not reach the server. Check your connection and try again.');
    } finally { clearTimeout(timer); }
    let data;
    try { data = await res.json(); } catch (e) { throw new ApiError('NETWORK', 'The server sent an unexpected answer. Try again in a minute.'); }
    if (!data || data.ok !== true) {
      const err = new ApiError((data && data.error) || 'SERVER', (data && data.message) || 'Something went wrong. Nothing was saved.');
      if (err.code === 'SESSION') { store.del('session'); if (root.onSessionExpired) root.onSessionExpired(err.message); }
      throw err;
    }
    return data;
  }

  function b64FromBytes(bytes) {
    let s = ''; const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(s);
  }
  function bytesFromB64(b64) { const s = atob(b64); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
  async function sha256(bytes) {
    const d = await crypto.subtle.digest('SHA-256', bytes);
    return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  root.Api = { call, store, ApiError, b64FromBytes, bytesFromB64, sha256 };
})(self);
