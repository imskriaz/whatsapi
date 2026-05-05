const {
  identityDirectFallbackLabel,
  identityPhone,
  pickIdentityNameText,
} = require('./identity');

function joinRequestPhone(value, helpers) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (raw.includes('@')) return identityPhone(raw);
  return helpers.digitsOnly(raw) || null;
}

function pickJoinRequestDisplayName(...records) {
  const list = records.filter((record) => record && typeof record === 'object');
  const fieldGroups = [
    ['display_name', 'displayName', 'name'],
    ['verified_name', 'verifiedName'],
    ['short_name', 'shortName'],
    ['push_name', 'pushName'],
    ['notify_name', 'notify'],
  ];
  for (const fields of fieldGroups) {
    for (const record of list) {
      const name = pickIdentityNameText(...fields.map((field) => record[field]));
      if (name) return name;
    }
  }
  return null;
}

function joinRequestAliases(item, normalized, helpers) {
  const { normalizeContactJid, trimText } = helpers;
  const aliases = new Set();
  const addJid = (value) => {
    const normalizedJid = normalizeContactJid(value);
    if (!normalizedJid) return;
    aliases.add(normalizedJid);
    const phone = identityPhone(normalizedJid);
    if (phone) aliases.add(phone);
  };
  const addPhone = (value) => {
    const digits = joinRequestPhone(value, helpers);
    if (!digits) return;
    aliases.add(digits);
    aliases.add(normalizeContactJid(`${digits}@s.whatsapp.net`));
  };
  [
    item?.jid,
    item?.id,
    item?.participant,
    item?.participantJid,
    item?.participant_jid,
    item?.user,
    item?.requester,
    item?.requesterJid,
    item?.lid,
    item?.lidJid,
    item?.participant_lid,
    item?.pnJid,
    item?.pn_jid,
    item?.participant_pn_jid,
    normalized?.jid,
    normalized?.lid,
    normalized?.pnJid,
  ].forEach(addJid);
  [
    item?.phone,
    item?.phoneNumber,
    item?.phone_number,
    item?.waId,
    item?.pn,
    normalized?.phone,
  ].forEach(addPhone);
  return [...aliases].filter((value) => trimText(value));
}

function findJoinRequestContact(directory, aliases, helpers) {
  const byJid = directory?.byJid instanceof Map ? directory.byJid : new Map();
  const byPhone = directory?.byPhone instanceof Map ? directory.byPhone : new Map();
  for (const alias of aliases) {
    if (String(alias || '').includes('@')) {
      const match = byJid.get(alias);
      if (match) return match;
      const phone = joinRequestPhone(alias, helpers);
      if (phone && byPhone.get(phone)) return byPhone.get(phone);
      continue;
    }
    const match = byPhone.get(alias);
    if (match) return match;
  }
  return null;
}

function normalizeJoinRequests(value, helpers) {
  const { normalizeContactJid, trimText, readModel, sessionId } = helpers;
  let directory = { byJid: new Map(), byPhone: new Map() };
  if (readModel && typeof readModel.getContactDirectoryForSession === 'function' && sessionId) {
    try {
      directory = readModel.getContactDirectoryForSession(sessionId) || directory;
    } catch {
      directory = { byJid: new Map(), byPhone: new Map() };
    }
  }
  return (Array.isArray(value) ? value : []).map((item) => {
    const source = item && typeof item === 'object' ? item : { jid: item };
    const participantJid = normalizeContactJid(source?.jid || source?.id || source?.participant || source?.participantJid);
    const lid = normalizeContactJid(source?.lid || source?.lidJid || source?.participant_lid || (String(participantJid || '').endsWith('@lid') ? participantJid : ''));
    const pnJid = normalizeContactJid(source?.pnJid || source?.pn_jid || source?.participant_pn_jid || source?.pn || source?.phoneNumber || '');
    const phone = [
      source?.phone,
      source?.phoneNumber,
      source?.phone_number,
      source?.waId,
      source?.pn,
      pnJid,
      participantJid,
    ].map((entry) => joinRequestPhone(entry, helpers)).find(Boolean) || null;
    const normalized = {
      jid: participantJid,
      lid,
      pnJid,
      phone,
    };
    const aliases = joinRequestAliases(source, normalized, helpers);
    const contact = findJoinRequestContact(directory, aliases, helpers);
    const name = pickJoinRequestDisplayName(contact, source);
    const targetJid = normalizeContactJid(contact?.jid || contact?.id || participantJid || pnJid || lid || (phone ? `${phone}@s.whatsapp.net` : ''));
    const displayName = name || (phone ? `+${phone}` : identityDirectFallbackLabel(targetJid || lid || participantJid || ''));
    const profilePicture = trimText(contact?.profilePicture || contact?.profilePicUrl || source?.profilePicture || source?.profilePicUrl || source?.profile_picture || source?.imgUrl) || null;
    return {
      ...source,
      id: targetJid || participantJid,
      jid: targetJid || participantJid,
      requestJid: participantJid || targetJid,
      lid: lid || contact?.lid || contact?.lidJid || null,
      pnJid: pnJid || contact?.pnJid || (phone ? normalizeContactJid(`${phone}@s.whatsapp.net`) : null),
      pn: phone || contact?.pn || null,
      phone,
      phoneNumber: phone,
      name: displayName,
      displayName,
      verifiedName: contact?.verifiedName || contact?.verified_name || source?.verifiedName || source?.verified_name || null,
      shortName: contact?.shortName || contact?.short_name || source?.shortName || source?.short_name || null,
      pushName: contact?.pushName || contact?.push_name || source?.pushName || source?.push_name || null,
      profilePicture,
      profilePicUrl: profilePicture,
      requestMethod: trimText(source?.request_method || source?.requestMethod) || null,
      timestamp: Number(source?.t || source?.timestamp || 0) || null,
    };
  });
}

async function buildCommunityData(scoped, req, communityRef, linkedData, helpers) {
  const { normalizeCommunityMetadata } = helpers;
  const metadata = communityRef && typeof communityRef === 'object' && communityRef.id
    ? communityRef
    : await scoped.session.getCommunityMetadata(communityRef);
  let linked = linkedData;
  if (!linked) {
    try {
      linked = await scoped.session.getCommunityLinkedGroups(metadata?.id || communityRef);
    } catch {
      linked = null;
    }
  }
  const linkedGroups = Array.isArray(linked?.linkedGroups) ? linked.linkedGroups : [];
  return normalizeCommunityMetadata(scoped.sessionInfo, req.authUser, metadata, linkedGroups);
}

module.exports = {
  normalizeJoinRequests,
  buildCommunityData,
};
