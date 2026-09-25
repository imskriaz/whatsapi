// Standalone SSRF guard — shared by route helpers (send/media URL
// validation) and the runtime (webhook POST delivery). Kept dependency-free
// so any module can require it without wiring or circular-import risk.
//
// Two layers:
//   - Sync: literal private/loopback/link-local/metadata hostnames are
//     rejected at request-validation time (toHttpUrl in helpers.js).
//   - Async: DNS resolution guard for hostnames that look public but
//     resolve into private ranges (assertPublicHttpUrl).
//
// Escape hatch for self-hosted LAN deployments: ALLOW_PRIVATE_MEDIA_FETCH=true.

const dnsPromises = require('dns').promises;

const ALLOW_PRIVATE_FETCH = String(process.env.ALLOW_PRIVATE_MEDIA_FETCH || '').trim().toLowerCase() === 'true';

function isPrivateHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host === '::1' || host === '0.0.0.0' || host === '::') return true;
  if (host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127) return true;                 // this-host, private, loopback
    if (a === 172 && b >= 16 && b <= 31) return true;                  // 172.16/12
    if (a === 192 && b === 168) return true;                           // 192.168/16
    if (a === 169 && b === 254) return true;                           // link-local + cloud metadata
    if (a === 100 && b >= 64 && b <= 127) return true;                 // CGNAT 100.64/10
    return false;
  }
  if (host.includes(':')) {
    if (/^f[cd][0-9a-f]{2}:/.test(host)) return true;                  // fc00::/7 unique-local
    if (/^fe[89ab][0-9a-f]:/.test(host)) return true;                  // fe80::/10 link-local
  }
  return false;
}

function hostnameOf(url) {
  try {
    return new URL(String(url || '').trim()).hostname;
  } catch {
    return null;
  }
}

function isPrivateHttpUrl(url) {
  if (ALLOW_PRIVATE_FETCH) return false;
  const host = hostnameOf(url);
  if (host === null) return true; // not a parsable URL — treat as unsafe
  return isPrivateHostname(host);
}

// Async layer: resolves the hostname and rejects when any record lands in
// a private range. DNS failure is permissive (the fetch itself will fail
// with a clearer error). Returns the URL text on success.
async function assertPublicHttpUrl(value, fieldName = 'url') {
  const text = String(value || '').trim();
  if (ALLOW_PRIVATE_FETCH) return text;
  const host = hostnameOf(text);
  if (host === null) {
    throw new Error(`${fieldName} must be a valid http or https URL`);
  }
  if (isPrivateHostname(host)) {
    throw new Error(`${fieldName} must not target loopback, private, link-local, or metadata addresses`);
  }
  let records;
  try {
    records = await dnsPromises.lookup(host, { all: true });
  } catch {
    return text;
  }
  for (const record of records || []) {
    if (isPrivateHostname(record?.address)) {
      throw new Error(`${fieldName} resolves to a private address (${record.address})`);
    }
  }
  return text;
}

module.exports = {
  allowsPrivateFetch: () => ALLOW_PRIVATE_FETCH,
  isPrivateHostname,
  isPrivateHttpUrl,
  assertPublicHttpUrl,
};
