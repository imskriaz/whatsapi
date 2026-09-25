const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const {
  closeCachedReadonlyDatabase,
  configureSqlite,
} = require('../core/sqlite');
const {
  identityPhone,
  isBusinessCategoryIdentityLabel,
  isPhoneLikeIdentityLabel: identityIsPhoneLikeLabel,
  isProfileDescriptionIdentityLabel,
  isWeakIdentityLabel,
  pickIdentityDisplayName,
  pickIdentityNameText,
} = require('./identity');

const LOCAL_CONTACT_CACHE_IDLE_MS = Math.max(Number(process.env.LOCAL_CONTACT_CACHE_IDLE_MS || 180000) || 180000, 30000);
const LOCAL_CONTACT_CACHE_MAX = Math.max(Number(process.env.LOCAL_CONTACT_CACHE_MAX || 32) || 32, 4);
const LIVE_API_RESPONSE_CACHE_TTL_MS = Math.max(Number(process.env.LIVE_API_RESPONSE_CACHE_TTL_MS || 15000) || 15000, 3000);
const LIVE_API_RESPONSE_CACHE_REFRESH_MS = Math.max(Number(process.env.LIVE_API_RESPONSE_CACHE_REFRESH_MS || 5000) || 5000, 1000);
const LIVE_API_RESPONSE_CACHE_MAX = Math.max(Number(process.env.LIVE_API_RESPONSE_CACHE_MAX || 256) || 256, 32);

module.exports = function createWhatsappState(deps) {
  const {
    getDb,
    normalizeContactJid,
    digitsOnly,
    trimText,
    pickContactName,
  } = deps;

  const localContactCache = new Map();
  const liveApiResponseCache = new Map();

  function sessionSqlitePath(sessionId) {
    return path.join(process.cwd(), 'data', 'sessions', String(sessionId || ''), 'session.sqlite');
  }

  function contactUidFromIdentity(identity = {}) {
    const lidJid = normalizeContactJid(identity.lid || (String(identity.id || identity.jid || '').endsWith('@lid') ? identity.id || identity.jid : ''));
    const jid = normalizeContactJid(identity.jid || identity.id || '');
    const lidUser = lidJid ? lidJid.replace(/@.*/, '') : '';
    const source = String(identity?.source || identity?.nameSource || identity?.identitySource || '').trim().toLowerCase();
    const directJidFrom = (...values) => {
      for (const value of values) {
        const raw = String(value || '').trim();
        if (!raw) continue;
        const normalized = normalizeContactJid(raw);
        if (!normalized) continue;
        if (normalized.endsWith('@lid') || normalized.endsWith('@g.us') || normalized.endsWith('@newsletter') || normalized.endsWith('@broadcast') || normalized === 'status@broadcast') continue;
        const phoneDigits = identityPhone(normalized || raw) || digitsOnly(raw);
        if (!phoneDigits) continue;
        if (lidUser && phoneDigits === lidUser && (source === 'browser-cache' || !/@s\.whatsapp\.net$/i.test(raw))) continue;
        return normalized.includes('@') ? normalized : `${phoneDigits}@s.whatsapp.net`;
      }
      return '';
    };
    const pnJid = directJidFrom(identity.pnJid, identity.pn);
    const directJid = pnJid || directJidFrom(identity.phoneNumber, identity.phone, jid);
    const phone = identityPhone(directJid) || '';
    return {
      contactUid: directJid || lidJid || (phone ? `phone:${phone}` : ''),
      canonicalJid: directJid || null,
      pnJid: directJid || null,
      lidJid: lidJid || null,
      phone: phone || null,
    };
  }

  function isPhoneLikeIdentityLabel(value) {
    return identityIsPhoneLikeLabel(value);
  }

  function meaningfulIdentityName(...values) {
    return pickIdentityNameText(...values);
  }

  function secondaryBrowserIdentityName(identity = {}) {
    const source = String(identity?.source || identity?.nameSource || identity?.identitySource || '').trim().toLowerCase();
    if (source !== 'browser-cache') return null;
    const text = trimText(identity?.display_name || identity?.displayName || identity?.name);
    return text.startsWith('~') ? meaningfulIdentityName(text.slice(1).trim()) : null;
  }

  function identityDisplayNameRank(identity = {}) {
    const source = String(identity?.source || '').trim().toLowerCase();
    if (['contact-sync', 'saved-contact', 'phone-contact', 'local-contact', 'dashboard-contact'].includes(source)) return 100;
    return 0;
  }

  function isBrowserWeakOnlyIdentityEvidence(identity = {}, displayName = '') {
    const source = String(identity?.source || identity?.nameSource || identity?.identitySource || '').trim().toLowerCase();
    if (source !== 'browser-cache') return false;
    if (
      !isWeakIdentityLabel(displayName)
      && !isBusinessCategoryIdentityLabel(displayName)
      && !isProfileDescriptionIdentityLabel(displayName)
    ) return false;
    return !meaningfulIdentityName(
      identity?.verifiedName,
      identity?.verified_name,
      identity?.pushName,
      identity?.push_name,
      identity?.shortName,
      identity?.short_name,
      identity?.notify,
      identity?.notify_name
    );
  }

  function persistIdentityEvidence(sessionId, identities = []) {
    const normalizedSessionId = String(sessionId || '').trim();
    const file = sessionSqlitePath(normalizedSessionId);
    if (!normalizedSessionId || !fs.existsSync(file)) return { upserted: 0, eventId: null };
    closeCachedReadonlyDatabase(file);
    const db = configureSqlite(new Database(file, { fileMustExist: true }));
    try {
      try {
        db.exec('ALTER TABLE proj_contact_unified ADD COLUMN display_name_rank INTEGER NOT NULL DEFAULT 0');
      } catch {}
      const rows = (Array.isArray(identities) ? identities : [])
        .map((identity) => {
          // Placeholder guard: "LID <digits>" is a display fallback, not a
          // real name — persisting it would squat push_name and block the
          // genuine name when it arrives.
          const isPlaceholderIdentityLabel = (value) => /^LID\s+\d+$/i.test(String(value || '').trim());
          const meaningfulNonPlaceholder = (...values) => {
            const name = meaningfulIdentityName(...values);
            return isPlaceholderIdentityLabel(name) ? null : name;
          };
          const secondaryName = secondaryBrowserIdentityName(identity);
          const displayName = secondaryName ? null : meaningfulNonPlaceholder(identity?.display_name, identity?.displayName, identity?.name);
          const shortName = meaningfulNonPlaceholder(identity?.shortName, identity?.short_name);
          const pushName = secondaryName || meaningfulNonPlaceholder(identity?.pushName, identity?.push_name, identity?.notify);
          const verifiedName = meaningfulNonPlaceholder(identity?.verifiedName, identity?.verified_name);
          if (!secondaryName && isBrowserWeakOnlyIdentityEvidence(identity, displayName)) return null;
          const rawDisplayLabel = secondaryName ? null : pickIdentityDisplayName(identity);
          const displayLabel = isPlaceholderIdentityLabel(rawDisplayLabel) ? null : rawDisplayLabel;
          if (!displayLabel && !displayName && !shortName && !pushName && !verifiedName) return null;
          const ids = contactUidFromIdentity(identity);
          if (!ids.contactUid) return null;
          const rank = identityDisplayNameRank(identity);
          const isSavedDisplayName = rank >= 100;
          return {
            ...ids,
            displayName: isSavedDisplayName ? (displayName || null) : null,
            displayNameRank: isSavedDisplayName ? rank : 0,
            shortName: shortName || null,
            pushName: pushName || (!isSavedDisplayName ? displayName : null) || null,
            verifiedName: verifiedName || null,
            profilePicture: trimText(identity?.profilePicture || identity?.profilePicUrl || identity?.profile_picture) || null,
            groupJid: normalizeContactJid(identity?.groupJid || identity?.chatId || identity?.groupId || ''),
            participantJid: normalizeContactJid(identity?.id || identity?.jid || identity?.lid || identity?.pnJid || identity?.phoneNumber || identity?.phone || ''),
          };
        })
        .filter(Boolean);
      if (!rows.length) return { upserted: 0, eventId: null };

      const tx = db.transaction((items) => {
        const eventInfo = db.prepare(`
          INSERT INTO ingest_events (event_type, payload, created_at)
          VALUES (?, ?, ?)
        `).run('contacts.identity.evidence', JSON.stringify({
          source: 'dashboard',
          identities,
          receivedAt: Date.now(),
        }), Date.now());
        const eventId = Number(eventInfo?.lastInsertRowid || 0) || null;

        const upsertContact = db.prepare(`
          INSERT INTO proj_contact_unified (
            contact_uid,
            canonical_jid,
            pn_jid,
            lid_jid,
            phone,
            display_name,
            short_name,
            push_name,
            verified_name,
            display_name_rank,
            profile_picture
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(contact_uid) DO UPDATE SET
            canonical_jid = COALESCE(excluded.canonical_jid, proj_contact_unified.canonical_jid),
            pn_jid = COALESCE(excluded.pn_jid, proj_contact_unified.pn_jid),
            lid_jid = COALESCE(excluded.lid_jid, proj_contact_unified.lid_jid),
            phone = COALESCE(excluded.phone, proj_contact_unified.phone),
            display_name = CASE
              WHEN excluded.display_name IS NOT NULL
               AND (
                 proj_contact_unified.display_name IS NULL
                 OR COALESCE(excluded.display_name_rank, 0) >= 100
                 OR (
                   COALESCE(excluded.display_name_rank, 0) > 0
                   AND COALESCE(excluded.display_name_rank, 0) >= COALESCE(proj_contact_unified.display_name_rank, 0)
                 )
               )
                THEN excluded.display_name
              ELSE proj_contact_unified.display_name
            END,
            display_name_rank = CASE
              WHEN excluded.display_name IS NOT NULL
               AND (
                 proj_contact_unified.display_name IS NULL
                 OR COALESCE(excluded.display_name_rank, 0) >= 100
                 OR (
                   COALESCE(excluded.display_name_rank, 0) > 0
                   AND COALESCE(excluded.display_name_rank, 0) >= COALESCE(proj_contact_unified.display_name_rank, 0)
                 )
               )
                THEN COALESCE(excluded.display_name_rank, 0)
              ELSE COALESCE(proj_contact_unified.display_name_rank, 0)
            END,
            short_name = COALESCE(excluded.short_name, proj_contact_unified.short_name),
            push_name = COALESCE(excluded.push_name, proj_contact_unified.push_name),
            verified_name = COALESCE(excluded.verified_name, proj_contact_unified.verified_name),
            profile_picture = COALESCE(excluded.profile_picture, proj_contact_unified.profile_picture)
        `);
        const upsertParticipant = db.prepare(`
          INSERT INTO proj_group_participant (
            group_jid,
            participant_jid,
            participant_lid,
            participant_pn_jid,
            participant_phone,
            display_name,
            notify,
            verified_name,
            profile_picture,
            is_admin,
            is_super_admin,
            rank
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0)
          ON CONFLICT(group_jid, participant_jid) DO UPDATE SET
            participant_lid = COALESCE(excluded.participant_lid, proj_group_participant.participant_lid),
            participant_pn_jid = COALESCE(excluded.participant_pn_jid, proj_group_participant.participant_pn_jid),
            participant_phone = COALESCE(excluded.participant_phone, proj_group_participant.participant_phone),
            display_name = COALESCE(excluded.display_name, proj_group_participant.display_name),
            notify = COALESCE(excluded.notify, proj_group_participant.notify),
            verified_name = COALESCE(excluded.verified_name, proj_group_participant.verified_name),
            profile_picture = COALESCE(excluded.profile_picture, proj_group_participant.profile_picture)
        `);

        let upserted = 0;
        for (const item of items) {
          upsertContact.run(
            item.contactUid,
            item.canonicalJid,
            item.pnJid,
            item.lidJid,
            item.phone,
            item.displayName,
            item.shortName,
            item.pushName,
            item.verifiedName,
            item.displayNameRank,
            item.profilePicture
          );
          upserted += 1;
          if (item.groupJid && item.participantJid) {
            upsertParticipant.run(
              item.groupJid,
              item.participantJid,
              item.lidJid,
              item.pnJid,
              item.phone,
              item.displayName,
              item.pushName,
              item.verifiedName,
              item.profilePicture
            );
          }
        }
        return { upserted, eventId };
      });
      return tx(rows);
    } finally {
      try { db.close(); } catch {}
    }
  }

  function localContactCacheKey(req, sessionId) {
    if (!req?.authUser?.id || !req?.loginSessionId || !sessionId) return '';
    return `${req.authUser.id}:${req.loginSessionId}:${sessionId}`;
  }

  function trimLocalContactCache(now = Date.now(), preserveKey = '') {
    for (const [key, entry] of localContactCache.entries()) {
      if (key === preserveKey) continue;
      if (!entry || (now - Number(entry.lastAccessedAt || 0)) >= LOCAL_CONTACT_CACHE_IDLE_MS) {
        localContactCache.delete(key);
      }
    }

    while (localContactCache.size > LOCAL_CONTACT_CACHE_MAX) {
      const oldest = [...localContactCache.entries()]
        .filter(([key]) => key !== preserveKey)
        .sort((a, b) => Number(a[1]?.lastAccessedAt || 0) - Number(b[1]?.lastAccessedAt || 0))[0];
      if (!oldest) break;
      localContactCache.delete(oldest[0]);
    }
  }

  function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
    if (!value || typeof value !== 'object') return JSON.stringify(value);
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }

  function trimLiveApiResponseCache(now = Date.now(), preserveKey = '') {
    for (const [key, entry] of liveApiResponseCache.entries()) {
      if (key === preserveKey) continue;
      if (!entry || (now - Number(entry.cachedAt || 0)) >= LIVE_API_RESPONSE_CACHE_TTL_MS) {
        liveApiResponseCache.delete(key);
      }
    }

    while (liveApiResponseCache.size > LIVE_API_RESPONSE_CACHE_MAX) {
      const oldest = [...liveApiResponseCache.entries()]
        .filter(([key]) => key !== preserveKey)
        .sort((a, b) => Number(a[1]?.cachedAt || 0) - Number(b[1]?.cachedAt || 0))[0];
      if (!oldest) break;
      liveApiResponseCache.delete(oldest[0]);
    }
  }

  function liveApiResponseCacheKey(req, sessionId, routeKey) {
    return stableStringify({
      routeKey,
      sessionId: String(sessionId || ''),
      userId: String(req?.authUser?.id || ''),
      loginSessionId: String(req?.loginSessionId || ''),
      magicMode: !!req?.authUser?.magicMode,
      magicLinkToken: req?.authUser?.magicMode ? String(req.authUser.magicLinkToken || '') : '',
      magicRole: req?.authUser?.magicMode ? String(req.authUser.role || '') : '',
      magicResourceType: req?.authUser?.magicMode ? String(req.authUser.magicResourceType || '') : '',
      magicResourceId: req?.authUser?.magicMode ? String(req.authUser.magicResourceId || '') : '',
      body: req?.body || {},
      query: req?.query || {},
      params: req?.params || {},
    });
  }

  function getCachedLiveApiResponse(key) {
    const entry = liveApiResponseCache.get(key);
    if (!entry) return null;
    if ((Date.now() - Number(entry.cachedAt || 0)) >= LIVE_API_RESPONSE_CACHE_TTL_MS) {
      liveApiResponseCache.delete(key);
      return null;
    }
    return entry;
  }

  function setCachedLiveApiResponse(key, sessionId, routeKey, payload) {
    const entry = {
      payload,
      sessionId: String(sessionId || ''),
      routeKey: String(routeKey || ''),
      cachedAt: Date.now(),
      refreshing: false,
    };
    liveApiResponseCache.set(key, entry);
    trimLiveApiResponseCache(entry.cachedAt, key);
    return entry;
  }

  function shouldBypassLiveApiResponseCache(req) {
    const cacheControl = String(req?.headers?.['cache-control'] || '').toLowerCase();
    const pragma = String(req?.headers?.pragma || '').toLowerCase();
    return !!(
      req?.body?._refresh
      || req?.body?._cacheBust
      || req?.query?._refresh
      || req?.query?._cacheBust
      || cacheControl.includes('no-cache')
      || cacheControl.includes('no-store')
      || pragma.includes('no-cache')
    );
  }

  function invalidateLiveApiResponseCache(sessionId, routePrefixes = []) {
    const normalizedSessionId = String(sessionId || '').trim();
    const prefixes = [...new Set((Array.isArray(routePrefixes) ? routePrefixes : [routePrefixes]).map((value) => String(value || '').trim()).filter(Boolean))];
    if (!normalizedSessionId || !prefixes.length) return;

    for (const [key, entry] of liveApiResponseCache.entries()) {
      if (String(entry?.sessionId || '').trim() !== normalizedSessionId) continue;
      const routeKey = String(entry?.routeKey || '').trim();
      if (!prefixes.some((prefix) => routeKey === prefix || routeKey.startsWith(prefix))) continue;
      liveApiResponseCache.delete(key);
    }
  }

  function refreshLiveApiResponseCache(cacheKey, sessionId, routeKey, loader, entry) {
    if (entry) entry.refreshing = true;
    Promise.resolve()
      .then(async () => {
        const payload = await loader();
        setCachedLiveApiResponse(cacheKey, sessionId, routeKey, payload);
      })
      .catch(() => {})
      .finally(() => {
        const next = liveApiResponseCache.get(cacheKey);
        if (next) next.refreshing = false;
      });
  }

  async function respondCachedThenRefresh(req, res, sessionId, routeKey, loader, options = {}) {
    const cacheKey = liveApiResponseCacheKey(req, sessionId, routeKey);
    const bypassCache = shouldBypassLiveApiResponseCache(req);
    const cached = bypassCache ? null : getCachedLiveApiResponse(cacheKey);
    if (cached?.payload) {
      const age = Date.now() - Number(cached.cachedAt || 0);
      if (!cached.refreshing && age >= LIVE_API_RESPONSE_CACHE_REFRESH_MS) {
        refreshLiveApiResponseCache(cacheKey, sessionId, routeKey, loader, cached);
      }
      return res.json(cached.payload);
    }

    if (!bypassCache && Object.prototype.hasOwnProperty.call(options || {}, 'immediatePayload')) {
      const immediatePayload = typeof options.immediatePayload === 'function'
        ? await options.immediatePayload()
        : options.immediatePayload;
      if (immediatePayload) {
        const entry = setCachedLiveApiResponse(cacheKey, sessionId, routeKey, immediatePayload);
        refreshLiveApiResponseCache(cacheKey, sessionId, routeKey, loader, entry);
        return res.json(immediatePayload);
      }
    }

    const payload = await loader();
    if (!bypassCache) setCachedLiveApiResponse(cacheKey, sessionId, routeKey, payload);
    return res.json(payload);
  }

  function invalidateProfileReadCaches(sessionId) {
    invalidateLiveApiResponseCache(sessionId, ['profile:', 'privacy:', 'contacts:profile', 'chats:profile-picture']);
  }

  function invalidateGroupReadCaches(sessionId) {
    invalidateLiveApiResponseCache(sessionId, ['groups:', 'sync:participating', 'invites:info', 'chats:profile-picture']);
  }

  function invalidateCommunityReadCaches(sessionId) {
    invalidateLiveApiResponseCache(sessionId, ['communities:', 'sync:participating', 'invites:info']);
  }

  function invalidateNewsletterReadCaches(sessionId) {
    invalidateLiveApiResponseCache(sessionId, ['newsletters:']);
  }

  function invalidateBusinessReadCaches(sessionId) {
    invalidateLiveApiResponseCache(sessionId, ['business:']);
  }

  function invalidateContactReadCaches(sessionId) {
    invalidateLiveApiResponseCache(sessionId, ['contacts:profile', 'chats:check-number', 'chats:profile-picture', 'groups:', 'communities:', 'newsletters:']);
  }

  function invalidateBlocklistReadCaches(sessionId) {
    invalidateLiveApiResponseCache(sessionId, ['blocklist:']);
  }

  function clearSessionCaches(sessionId) {
    const normalizedSessionId = String(sessionId || '').trim();
    if (!normalizedSessionId) return;

    for (const [key, entry] of liveApiResponseCache.entries()) {
      if (String(entry?.sessionId || '').trim() !== normalizedSessionId) continue;
      liveApiResponseCache.delete(key);
    }

    for (const [key] of localContactCache.entries()) {
      if (!String(key || '').endsWith(`:${normalizedSessionId}`)) continue;
      localContactCache.delete(key);
    }
  }

  function invalidateLocalContactCache(req, sessionId) {
    const key = localContactCacheKey(req, sessionId);
    if (!key) return;
    localContactCache.delete(key);
  }

  function contactMatchesView(contact, search, contactType, showHidden) {
    const q = trimText(search).toLowerCase();
    const saved = (Number(contact.displayNameRank || contact.display_name_rank || 0) || 0) >= 100
      && !!trimText(contact.name);
    if (!showHidden && contact.isHidden) return false;
    if (contactType === 'saved' && !saved) return false;
    if (contactType === 'unknown' && saved) return false;
    if (contactType === 'business' && !contact.isBusiness) return false;
    if (contactType === 'personal' && contact.isBusiness) return false;
    if (!q) return true;
    return [
      contact.name,
      contact.phone,
      contact.pn,
      contact.jid,
      contact.about,
      contact.verifiedName,
    ].some((candidate) => String(candidate || '').toLowerCase().includes(q));
  }

  function collectContactAliases(value) {
    const source = value && typeof value === 'object' ? value : { jid: value };
    const aliases = new Set();
    [
      source.canonicalJid,
      source.canonical_jid,
      source.jid,
      source.id,
      source.lid,
      source.lidJid,
      source.lid_jid,
      source.pnJid,
      source.pn_jid,
    ].forEach((entry) => {
      const normalized = normalizeContactJid(entry);
      if (!normalized) return;
      aliases.add(normalized);
    });
    [
      source.phone,
      source.pn,
      source.phoneNumber,
    ].forEach((entry) => {
      const digits = digitsOnly(entry);
      if (!digits) return;
      aliases.add(digits);
      aliases.add(normalizeContactJid(digits));
    });
    return [...aliases];
  }

  function contactScore(contact = {}) {
    let score = 0;
    const rank = Number(contact.displayNameRank || contact.display_name_rank || 0) || 0;
    score += Math.min(rank, 100) * 10;
    if (trimText(contact.displayName || contact.display_name)) score += 500;
    if (trimText(contact.verifiedName || contact.verified_name)) score += 120;
    if (trimText(contact.pushName || contact.push_name || contact.shortName || contact.short_name || contact.notify)) score += 60;
    if (trimText(contact.profilePicture || contact.profilePicUrl || contact.profile_picture)) score += 20;
    if (digitsOnly(contact.phone || contact.pn || contact.phoneNumber || contact.pnJid || contact.pn_jid)) score += 10;
    const primary = normalizeContactJid(contact.jid || contact.id || contact.canonicalJid || contact.pnJid || '');
    if (primary && !primary.endsWith('@lid')) score += 5;
    return score;
  }

  function preferredContactJid(contact = {}) {
    const candidates = [
      contact.canonicalJid,
      contact.canonical_jid,
      contact.pnJid,
      contact.pn_jid,
      contact.jid,
      contact.id,
    ];
    for (const candidate of candidates) {
      const normalized = normalizeContactJid(candidate);
      if (normalized && !normalized.endsWith('@lid')) return normalized;
    }
    return normalizeContactJid(contact.lid || contact.lidJid || contact.lid_jid || contact.jid || contact.id || contact.phone || contact.pn);
  }

  function mergeContactRecords(a = {}, b = {}) {
    const first = contactScore(a) >= contactScore(b) ? a : b;
    const second = first === a ? b : a;
    const rank = Math.max(Number(a.displayNameRank || a.display_name_rank || 0) || 0, Number(b.displayNameRank || b.display_name_rank || 0) || 0);
    const displayName = rank >= 100
      ? trimText(first.displayName || first.display_name || first.name || second.displayName || second.display_name || second.name)
      : '';
    const phone = digitsOnly(first.phone || first.pn || first.phoneNumber || first.pnJid || second.phone || second.pn || second.phoneNumber || second.pnJid);
    const lid = normalizeContactJid(first.lid || first.lidJid || first.lid_jid || second.lid || second.lidJid || second.lid_jid || '');
    const pnJid = normalizeContactJid(first.pnJid || first.pn_jid || second.pnJid || second.pn_jid || (phone ? `${phone}@s.whatsapp.net` : ''));
    const merged = {
      ...second,
      ...first,
      lid: lid || first.lid || second.lid || null,
      lidJid: lid || first.lidJid || second.lidJid || null,
      pnJid,
      pn_jid: pnJid,
      phone: phone || null,
      pn: phone || null,
      phoneNumber: phone || null,
      displayNameRank: rank,
      display_name_rank: rank,
      displayName: displayName || null,
      display_name: displayName || null,
      name: displayName
        || trimText(first.name || second.name)
        || trimText(first.verifiedName || first.verified_name || second.verifiedName || second.verified_name)
        || trimText(first.pushName || first.push_name || second.pushName || second.push_name || first.shortName || first.short_name || second.shortName || second.short_name)
        || (phone ? `+${phone}` : null),
      verifiedName: trimText(first.verifiedName || first.verified_name || second.verifiedName || second.verified_name) || null,
      verified_name: trimText(first.verified_name || first.verifiedName || second.verified_name || second.verifiedName) || null,
      pushName: trimText(first.pushName || first.push_name || second.pushName || second.push_name) || null,
      push_name: trimText(first.push_name || first.pushName || second.push_name || second.pushName) || null,
      shortName: trimText(first.shortName || first.short_name || second.shortName || second.short_name) || null,
      short_name: trimText(first.short_name || first.shortName || second.short_name || second.shortName) || null,
      profilePicture: trimText(first.profilePicture || first.profilePicUrl || first.profile_picture || second.profilePicture || second.profilePicUrl || second.profile_picture) || null,
      profilePicUrl: trimText(first.profilePicUrl || first.profilePicture || first.profile_picture || second.profilePicUrl || second.profilePicture || second.profile_picture) || null,
      isHidden: !!(a.isHidden || b.isHidden),
      isBusiness: !!(a.isBusiness || b.isBusiness),
    };
    const jid = preferredContactJid(merged);
    merged.jid = jid || merged.jid || merged.id || null;
    merged.id = merged.jid;
    return merged;
  }

  function loadScopedLocalContacts(req, sessionId) {
    const db = getDb();
    if (!db || !req.authUser?.id || !req.loginSessionId || !sessionId) return [];
    const key = localContactCacheKey(req, sessionId);
    const now = Date.now();
    const cached = key ? localContactCache.get(key) : null;
    if (cached?.rows) {
      cached.lastAccessedAt = now;
      trimLocalContactCache(now, key);
      return cached.rows;
    }
    try {
      const rows = db.prepare(
        `SELECT jid, phone, name, deleted_at
         FROM login_session_contacts
         WHERE user_id = ? AND login_session_id = ? AND session_id = ?`
      ).all(req.authUser.id, req.loginSessionId, sessionId);
      if (key) {
        localContactCache.set(key, { rows, lastAccessedAt: now });
        trimLocalContactCache(now, key);
      }
      return rows;
    } catch {
      return [];
    }
  }

  function mergeContactsWithLocalState(req, sessionId, contacts, { search = '', showHidden = false, contactType = 'saved', limit = 100, offset = 0 } = {}) {
    const rows = Array.isArray(contacts) ? contacts.map((contact) => ({ ...contact })) : [];
    const localRows = loadScopedLocalContacts(req, sessionId);
    const byAlias = new Map();
    const mergedContacts = [];
    const mergedIndexByContact = new Map(); // contact object -> index in mergedContacts (O(1) lookup)

    const indexContact = (contact) => {
      for (const alias of collectContactAliases(contact)) {
        if (!alias) continue;
        byAlias.set(alias, contact);
      }
    };

    const upsertMergedContact = (contact) => {
      const aliases = collectContactAliases(contact);
      const existing = aliases.map((alias) => byAlias.get(alias)).find(Boolean) || null;
      if (!existing) {
        mergedIndexByContact.set(contact, mergedContacts.length);
        mergedContacts.push(contact);
        indexContact(contact);
        return contact;
      }
      const merged = mergeContactRecords(existing, contact);
      const index = mergedIndexByContact.get(existing) ?? -1;
      if (index >= 0) {
        mergedContacts[index] = merged;
        mergedIndexByContact.delete(existing);
        mergedIndexByContact.set(merged, index);
      } else {
        mergedIndexByContact.set(merged, mergedContacts.length);
        mergedContacts.push(merged);
      }
      indexContact(merged);
      return merged;
    };

    for (const contact of rows) {
      const normalizedJid = normalizeContactJid(contact.jid || contact.id || contact.lid || contact.phone || contact.pn);
      const normalizedPhone = String(normalizedJid || '').endsWith('@lid')
        ? digitsOnly(contact.phone || contact.pn || contact.phoneNumber || contact.pnJid || '')
        : digitsOnly(contact.phone || contact.pn || normalizedJid);
      contact.jid = normalizedJid || contact.jid || contact.id;
      contact.id = contact.jid;
      contact.phone = normalizedPhone || contact.phone || contact.pn || null;
      contact.pn = normalizedPhone || contact.pn || contact.phone || null;
      contact.isHidden = false;
      upsertMergedContact(contact);
    }

    for (const local of localRows) {
      const normalizedJid = normalizeContactJid(local.jid || local.phone);
      const normalizedPhone = digitsOnly(local.phone || normalizedJid);
      const existing = byAlias.get(normalizedJid) || byAlias.get(normalizedPhone) || null;
      if (existing) {
        if (trimText(local.name)) {
          existing.name = trimText(local.name);
          existing.display_name = trimText(local.name);
          existing.displayName = trimText(local.name);
          existing.displayNameRank = 100;
          existing.display_name_rank = 100;
          existing.nameSource = existing.nameSource || 'local-contact';
        }
        existing.phone = normalizedPhone || existing.phone || existing.pn || null;
        existing.pn = normalizedPhone || existing.pn || existing.phone || null;
        existing.isHidden = !!local.deleted_at;
        upsertMergedContact({ ...existing, jid: normalizedJid, phone: normalizedPhone });
        continue;
      }
      if (!normalizedJid) continue;
      const next = {
        jid: normalizedJid,
        id: normalizedJid,
        phone: normalizedPhone || null,
        pn: normalizedPhone || null,
        lid: null,
        name: trimText(local.name) || normalizedPhone || normalizedJid.replace(/@.*/, ''),
        displayName: trimText(local.name) || null,
        display_name: trimText(local.name) || null,
        displayNameRank: trimText(local.name) ? 100 : 0,
        display_name_rank: trimText(local.name) ? 100 : 0,
        nameSource: trimText(local.name) ? 'local-contact' : '',
        shortName: null,
        verifiedName: null,
        about: '',
        profilePicture: null,
        profilePicUrl: null,
        isBusiness: false,
        isHidden: !!local.deleted_at,
      };
      upsertMergedContact(next);
    }

    const byPreferredJid = new Map();
    for (const contact of mergedContacts) {
      const key = preferredContactJid(contact);
      if (!key) continue;
      byPreferredJid.set(key, mergeContactRecords(byPreferredJid.get(key) || {}, contact));
    }

    const filtered = [...byPreferredJid.values()]
      .filter((contact) => contactMatchesView(contact, search, contactType, showHidden))
      .sort((a, b) => pickContactName(a).localeCompare(pickContactName(b)));
    return {
      contacts: filtered.slice(offset, offset + limit),
      hasMore: offset + limit < filtered.length,
      offset,
      limit,
    };
  }

  function persistLocalContact(req, sessionId, { jid, phone, name, hidden = false }) {
    const db = getDb();
    if (!db || !req.authUser?.id || !req.loginSessionId || !sessionId || !jid) return;
    const now = Date.now();
    try {
      db.prepare(
        `INSERT INTO login_session_contacts (user_id, login_session_id, session_id, jid, phone, name, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(login_session_id, session_id, jid) DO UPDATE SET
           phone = excluded.phone,
           name = COALESCE(excluded.name, login_session_contacts.name),
           deleted_at = excluded.deleted_at`
      ).run(
        req.authUser.id,
        req.loginSessionId,
        sessionId,
        jid,
        phone || null,
        trimText(name) || null,
        hidden ? now : null
      );
      invalidateLocalContactCache(req, sessionId);
    } catch {}
  }

  function removeLocalContact(req, sessionId, jid) {
    const db = getDb();
    if (!db || !req.authUser?.id || !req.loginSessionId || !sessionId || !jid) return;
    try {
      const aliases = collectContactAliases(jid);
      const jidAliases = aliases.filter((value) => value.includes('@'));
      const phoneAliases = aliases.filter((value) => !value.includes('@'));
      const clauses = [];
      const params = [req.authUser.id, req.loginSessionId, sessionId];
      if (jidAliases.length) {
        clauses.push(`jid IN (${jidAliases.map(() => '?').join(',')})`);
        params.push(...jidAliases);
      }
      if (phoneAliases.length) {
        clauses.push(`phone IN (${phoneAliases.map(() => '?').join(',')})`);
        params.push(...phoneAliases);
      }
      if (!clauses.length) return;
      db.prepare(
        `DELETE FROM login_session_contacts
         WHERE user_id = ? AND login_session_id = ? AND session_id = ?
           AND (${clauses.join(' OR ')})`
      ).run(...params);
      invalidateLocalContactCache(req, sessionId);
    } catch {}
  }

  return {
    respondCachedThenRefresh,
    clearSessionCaches,
    invalidateProfileReadCaches,
    invalidateGroupReadCaches,
    invalidateCommunityReadCaches,
    invalidateNewsletterReadCaches,
    invalidateBusinessReadCaches,
    invalidateContactReadCaches,
    persistIdentityEvidence,
    invalidateBlocklistReadCaches,
    mergeContactsWithLocalState,
    persistLocalContact,
    removeLocalContact,
  };
};
