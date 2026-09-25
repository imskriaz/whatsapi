/* WhatsAPI Connect — settings + API layer.
   In WordPress: window.WHATSAPI provides the stored settings + REST bridge.
   In the live preview harness: the same globals are injected manually. */

'use strict';

const W = (typeof window !== 'undefined' ? window.WHATSAPI : null) || {};

export const settings = {
  apiUrl: W.settings?.api_url || localStorage.getItem('wa_api_url') || '',
  apiKey: W.settings?.api_key || localStorage.getItem('wa_api_key') || '',
  canManage: W.canManage !== false,
  restUrl: W.restUrl || '',
  restNonce: W.restNonce || '',
  siteName: W.siteName || 'WordPress',
  detected: W.detected || {},
  version: W.version || '1.3.0',
};

export function saveLocalConfig(apiUrl, apiKey) {
  localStorage.setItem('wa_api_url', apiUrl);
  localStorage.setItem('wa_api_key', apiKey);
  settings.apiUrl = apiUrl;
  settings.apiKey = apiKey;
}

/** Direct call to the WhatsAPI server (CORS-enabled, Bearer/X-API-Key auth). */
export async function api(path, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.body) { headers['Content-Type'] = 'application/json'; opts = { ...opts, body: JSON.stringify(opts.body) }; }
  if (settings.apiKey) headers['X-API-Key'] = settings.apiKey;
  let res;
  try {
    res = await fetch(settings.apiUrl.replace(/\/$/, '') + path, { ...opts, headers });
  } catch (err) {
    return { ok: false, status: 0, data: null, error: 'Cannot reach the WhatsAPI server — check the API URL and that the server allows CORS.' };
  }
  let json = null;
  try { json = await res.json(); } catch {}
  return { ok: res.ok && json?.success !== false, status: res.status, data: json?.data ?? null, error: json?.message || null };
}

/** Save settings through WordPress REST (only in the WP context). */
export async function saveWpSettings(patch) {
  if (!settings.restUrl) return { ok: false, error: 'not_wp' };
  const res = await fetch(settings.restUrl + 'settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': settings.restNonce },
    body: JSON.stringify(patch),
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { ok: res.ok, data: json };
}

export async function wpPing() {
  if (!settings.restUrl) return { ok: false, error: 'not_wp' };
  const res = await fetch(settings.restUrl + 'ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': settings.restNonce },
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { ok: res.ok && json?.ok, data: json };
}
