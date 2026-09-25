function normalizeNewsletterAction(value, trimText) {
  const text = trimText(value);
  if (!text) return '';
  const compact = text.replace(/[\s_-]+/g, '').toLowerCase();
  const aliases = {
    follow: 'follow',
    unfollow: 'unfollow',
    mute: 'mute',
    notifications: 'mute',
    react: 'react',
    reaction: 'react',
    updates: 'updates',
    subscribeupdates: 'updates',
    owner: 'owner',
    changeowner: 'owner',
    demote: 'demote',
    delete: 'delete',
    remove: 'delete',
  };
  return aliases[compact] || '';
}

async function buildNewsletterData(scoped, metadata, fallback, helpers) {
  const { readModel, normalizeNewsletterMetadata } = helpers;
  const newsletterJid = metadata?.id || fallback?.id || fallback?.jid || '';
  let subscribers = null;
  try {
    subscribers = newsletterJid ? await scoped.session.getNewsletterSubscribers(newsletterJid) : null;
  } catch {}
  const subscriberValue = subscribers?.subscribers
    ?? subscribers?.subscribers_count
    ?? subscribers?.subscribersCount
    ?? subscribers?.count
    ?? (typeof subscribers === 'number' ? subscribers : null);
  const subscriberCount = subscribers == null
    ? null
    : (subscriberValue == null ? null : (Number(subscriberValue) || 0));
  const fallbackSubscriberCount = Number(
    fallback?.subscribers
    ?? fallback?.subscribersCount
    ?? fallback?.followers
    ?? fallback?.participantCount
    ?? fallback?.participantsCount
    ?? 0
  ) || 0;
  const metadataSubscriberCount = Number(metadata?.subscribers ?? metadata?.thread_metadata?.subscribers_count ?? 0) || 0;
  const effectiveSubscriberCount = subscriberCount === 0 && fallbackSubscriberCount > 0 && !metadataSubscriberCount
    ? null
    : subscriberCount;
  let adminCount = null;
  try {
    adminCount = newsletterJid ? await scoped.session.getNewsletterAdminCount(newsletterJid) : 0;
  } catch {}
  let observedParticipants = [];
  try {
    observedParticipants = newsletterJid
      ? readModel.listObservedNewsletterParticipants({
        sessionId: scoped.sessionInfo.sessionId,
        channelJid: newsletterJid,
      })
      : [];
  } catch {}
  return normalizeNewsletterMetadata(metadata, fallback, {
    subscribers: effectiveSubscriberCount,
    adminCount,
    observedParticipants,
  });
}

module.exports = {
  normalizeNewsletterAction,
  buildNewsletterData,
};
