const { isJidGroup, isJidNewsletter, proto } = require('@whiskeysockets/baileys');
const { normalizeMessageContent } = require('@whiskeysockets/baileys/lib/Utils/messages.js');
const sharp = require('sharp');
const { sharedBulkJobStore } = require('./que');
const { SEND_SAFETY } = require('./runtime-util');
const { recordOutboundMessage } = require('../hub/message-log');

module.exports = function createSendHelpers(deps) {
  const {
    getSessionRuntimeOrDeny,
    resolveAccessRequirement,
    requestValue,
    trimText,
    parseBoolean,
    jsonError,
    sendRouteError,
    sanitizeMentions,
    decodeBase64Buffer,
    toHttpUrl,
    assertContentUrlsPublic,
    buildVcard,
    normalizeContactJid,
    normalizeParticipantList,
    normalizeMediaUploadValue,
    ensureSessionReady,
    readModel,
    hasWhatsappResourceAccess,
    getQuotedMessageForSend,
  } = deps;

  const bulkStore = sharedBulkJobStore;
  const {
    jobs: bulkJobs,
    trimJobs: trimBulkJobs,
    jobOutput: bulkJobOutput,
    touchJob: touchBulkJob,
    createJob: createBulkJob,
  } = bulkStore;

  function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  function extractGroupInviteFromRawMessage(rawMessage) {
    const content = normalizeMessageContent(rawMessage?.message);
    const inviteMessage = content?.groupInviteMessage || null;
    if (!inviteMessage?.groupJid || !inviteMessage?.inviteCode) return null;
    return {
      key: rawMessage?.key || null,
      inviteMessage,
    };
  }

  function normalizeSendType(value) {
    const type = trimText(value).toLowerCase();
    if (!type) return '';
    if (['buttons', 'buttonsmessage', 'quickreplybuttons'].includes(type)) return 'buttons';
    if (['delete', 'revoke'].includes(type)) return 'delete';
    if (['disappearing', 'disappearingmessagesinchat', 'disappearing-messages-in-chat', 'ephemeral'].includes(type)) return 'disappearing';
    if (['edit', 'editmessage', 'edit-message'].includes(type)) return 'edit';
    if (['forward', 'forwardmessage', 'forward-message'].includes(type)) return 'forward';
    if (['limitsharing', 'limit-sharing', 'limit_sharing'].includes(type)) return 'limitSharing';
    if (['list', 'listmessage'].includes(type)) return 'list';
    if (type === 'message') return 'text';
    if (['pollvote', 'poll-vote', 'poll_vote'].includes(type)) return 'pollVote';
    if (['react', 'reaction', 'emoji'].includes(type)) return 'react';
    if (['template', 'templatemessage', 'hydratedtemplate'].includes(type)) return 'template';
    if (type === 'voice') return 'audio';
    if (['buttonreply', 'button-reply', 'button_reply'].includes(type)) return 'buttonReply';
    if (['groupinvite', 'group-invite', 'invite'].includes(type)) return 'groupInvite';
    if (['listreply', 'list-reply', 'list_reply'].includes(type)) return 'listReply';
    if (['sharephonenumber', 'share-phone-number', 'share_phone_number'].includes(type)) return 'sharePhoneNumber';
    if (['requestphonenumber', 'request-phone-number', 'request_phone_number'].includes(type)) return 'requestPhoneNumber';
    if (['videonote', 'video-note', 'video_note', 'ptv'].includes(type)) return 'videoNote';
    return type;
  }

  const MIME_BY_EXTENSION = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    mp4: 'video/mp4',
    m4v: 'video/x-m4v',
    mov: 'video/quicktime',
    '3gp': 'video/3gpp',
    '3g2': 'video/3gpp2',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
    wmv: 'video/x-ms-wmv',
    flv: 'video/x-flv',
    mpg: 'video/mpeg',
    mpeg: 'video/mpeg',
    ts: 'video/mp2t',
  };

  const NATIVE_VIDEO_MIMES = new Set([
    'video/mp4',
    'video/x-m4v',
    'video/3gpp',
    'video/3gpp2',
  ]);

  function fileExtension(filename) {
    const match = String(filename || '').trim().match(/\.([A-Za-z0-9]+)$/);
    return match ? match[1].toLowerCase() : '';
  }

  function normalizeUploadMimeType(value, filename) {
    const raw = trimText(value).toLowerCase();
    if (raw && raw !== 'application/octet-stream') return raw;
    return MIME_BY_EXTENSION[fileExtension(filename)] || raw || 'application/octet-stream';
  }

  function isNativeWhatsappVideoMime(mimeType) {
    return NATIVE_VIDEO_MIMES.has(String(mimeType || '').toLowerCase().split(';')[0]);
  }

  async function normalizeStickerBuffer(buffer) {
    if (!buffer?.length) return null;
    return sharp(buffer, { animated: true })
      .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
      .webp()
      .toBuffer();
  }

  function parseDateInput(value) {
    if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
    if (typeof value === 'number' && Number.isFinite(value)) {
      const ms = value > 1e12 ? value : value * 1000;
      const next = new Date(ms);
      return Number.isNaN(next.getTime()) ? null : next;
    }
    const text = trimText(value);
    if (!text) return null;
    const numeric = Number(text);
    if (Number.isFinite(numeric)) {
      const ms = numeric > 1e12 ? numeric : numeric * 1000;
      const next = new Date(ms);
      return Number.isNaN(next.getTime()) ? null : next;
    }
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  function normalizeInviteExpiration(value) {
    const date = parseDateInput(value);
    if (!date) return 0;
    return Math.max(Math.floor(date.getTime() / 1000), 0);
  }

  function normalizePinAction(value) {
    const text = trimText(value).toLowerCase();
    if (!text || ['pin', 'pin_for_all', 'pinforall'].includes(text)) return { type: 1, time: 86400 };
    if (['unpin', 'unpin_for_all', 'unpinforall'].includes(text)) return { type: 2, time: 0 };
    return null;
  }

  function normalizePinDuration(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return null;
    if ([86400, 604800, 2592000].includes(numeric)) return numeric;
    if (numeric === 1) return 86400;
    if (numeric === 7) return 604800;
    if (numeric === 30) return 2592000;
    return null;
  }

  function buildEventLocation(body) {
    const latitude = Number(requestValue({ body }, 'latitude'));
    const longitude = Number(requestValue({ body }, 'longitude'));
    const hasCoords = Number.isFinite(latitude) && Number.isFinite(longitude);
    const name = trimText(requestValue({ body }, 'locationName', 'locationLabel', 'locationTitle'));
    const address = trimText(requestValue({ body }, 'address'));
    if (!hasCoords && !name && !address) return undefined;
    if (!hasCoords) throw new Error('latitude and longitude are required when sending an event location');
    return {
      degreesLatitude: latitude,
      degreesLongitude: longitude,
      name: name || undefined,
      address: address || undefined,
    };
  }

  function buildPollContentFromRequest(req, res) {
    const question = trimText(req.body?.question || requestValue(req, 'name', 'title'));
    const options = [...new Set((Array.isArray(req.body?.options) ? req.body.options : []).map((item) => trimText(item)).filter(Boolean))];
    const selectableCount = Number(req.body?.selectableCount || 1);
    if (!question) {
      jsonError(res, 400, 'question is required');
      return null;
    }
    if (options.length < 2 || options.length > 12) {
      jsonError(res, 400, 'options must contain between 2 and 12 values');
      return null;
    }
    if (!Number.isFinite(selectableCount) || selectableCount < 1 || selectableCount > options.length) {
      jsonError(res, 400, 'selectableCount is invalid');
      return null;
    }
    return { poll: { name: question, values: options, selectableCount } };
  }

  function buildEventContentFromRequest(req, res) {
    const name = trimText(requestValue(req, 'name', 'title'));
    const startDate = parseDateInput(requestValue(req, 'startDate', 'startTime'));
    const endDate = parseDateInput(requestValue(req, 'endDate', 'endTime'));
    const callType = trimText(requestValue(req, 'callType', 'call')).toLowerCase();
    if (!name) {
      jsonError(res, 400, 'name is required');
      return null;
    }
    if (!startDate) {
      jsonError(res, 400, 'startDate is required');
      return null;
    }
    if (endDate && endDate.getTime() < startDate.getTime()) {
      jsonError(res, 400, 'endDate must be after startDate');
      return null;
    }
    if (callType && !['audio', 'video'].includes(callType)) {
      jsonError(res, 400, 'callType must be audio or video');
      return null;
    }
    return {
      event: {
        name,
        description: trimText(requestValue(req, 'description')) || undefined,
        startDate,
        endDate: endDate || undefined,
        location: buildEventLocation(req.body),
        call: callType || undefined,
        isCancelled: parseBoolean(requestValue(req, 'isCancelled', 'cancelled')),
        isScheduleCall: parseBoolean(requestValue(req, 'isScheduleCall', 'scheduleCall')) || !!callType,
        extraGuestsAllowed: parseBoolean(requestValue(req, 'extraGuestsAllowed')),
      },
    };
  }

  function rawMessageSendType(rawMessage) {
    const root = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
    if (root?.pollCreationMessage || root?.pollCreationMessageV2 || root?.pollCreationMessageV3) return 'poll';
    if (root?.eventMessage) return 'event';
    if (root?.conversation || root?.extendedTextMessage) return 'text';
    return '';
  }

  function buildSendableProduct(req) {
    const productImage = normalizeMediaUploadValue(
      requestValue(req, 'productImage', 'imageData', 'imageUrl', 'image', 'base64'),
      'productImage'
    ) || normalizeMediaUploadValue(req.body?.product?.productImage, 'product.productImage');
    const productId = trimText(requestValue(req, 'productId', 'id'));
    const title = trimText(requestValue(req, 'title', 'name'));
    const description = trimText(requestValue(req, 'description'));
    const currencyCode = trimText(requestValue(req, 'currencyCode', 'currency')).toUpperCase();
    const priceAmount1000Raw = requestValue(req, 'priceAmount1000', 'price');
    const retailerId = trimText(requestValue(req, 'retailerId'));
    const url = trimText(requestValue(req, 'url'));
    const productImageCountRaw = requestValue(req, 'productImageCount');
    const firstImageId = trimText(requestValue(req, 'firstImageId'));
    const salePriceAmount1000Raw = requestValue(req, 'salePriceAmount1000');
    const signedUrl = trimText(requestValue(req, 'signedUrl'));

    const priceAmount1000 = trimText(priceAmount1000Raw) ? Number(priceAmount1000Raw) : null;
    const productImageCount = trimText(productImageCountRaw) ? Number(productImageCountRaw) : null;
    const salePriceAmount1000 = trimText(salePriceAmount1000Raw) ? Number(salePriceAmount1000Raw) : null;

    if (!productImage) throw new Error('productImage is required');
    if (!productId) throw new Error('productId is required');
    if (!title) throw new Error('title is required');
    if (!description) throw new Error('description is required');
    if (!currencyCode) throw new Error('currencyCode is required');
    if (!Number.isFinite(priceAmount1000)) throw new Error('priceAmount1000 is required');

    return {
      productImage,
      productId,
      title,
      description,
      currencyCode,
      priceAmount1000,
      retailerId: retailerId || undefined,
      url: url || undefined,
      productImageCount: Number.isFinite(productImageCount) ? productImageCount : undefined,
      firstImageId: firstImageId || undefined,
      salePriceAmount1000: Number.isFinite(salePriceAmount1000) ? salePriceAmount1000 : undefined,
      signedUrl: signedUrl || undefined,
    };
  }

  function buildListMessageContent(req) {
    const title = trimText(requestValue(req, 'title'));
    const description = trimText(requestValue(req, 'description', 'body', 'text', 'message'));
    const buttonText = trimText(requestValue(req, 'buttonText', 'button', 'cta')) || 'View options';
    const footerText = trimText(requestValue(req, 'footer'));
    const sectionsInput = Array.isArray(req.body?.sections) ? req.body.sections : [];
    const sections = sectionsInput
      .map((section) => {
        const rowsInput = Array.isArray(section?.rows) ? section.rows : [];
        const rows = rowsInput
          .map((row) => {
            const rowId = trimText(row?.rowId || row?.id || row?.value);
            const rowTitle = trimText(row?.title || row?.text || rowId);
            const rowDescription = trimText(row?.description);
            if (!rowId || !rowTitle) return null;
            return { rowId, title: rowTitle, description: rowDescription || undefined };
          })
          .filter(Boolean);
        if (!rows.length) return null;
        const sectionTitle = trimText(section?.title);
        return { title: sectionTitle || undefined, rows };
      })
      .filter(Boolean);

    if (!description) throw new Error('description is required');
    if (!sections.length) throw new Error('sections must contain at least one row');

    return {
      listMessage: {
        title: title || undefined,
        description,
        buttonText,
        listType: proto.Message.ListMessage.ListType.SINGLE_SELECT,
        sections,
        footerText: footerText || undefined,
      },
    };
  }

  function buildButtonsMessageContent(req) {
    const body = trimText(requestValue(req, 'body', 'text', 'message'));
    const footerText = trimText(requestValue(req, 'footer'));
    const headerText = trimText(requestValue(req, 'header', 'title'));
    const buttonsInput = Array.isArray(req.body?.buttons) ? req.body.buttons : [];
    const buttons = buttonsInput
      .map((button, index) => {
        const buttonId = trimText(button?.id || button?.buttonId || `button_${index + 1}`);
        const displayText = trimText(button?.text || button?.displayText || button?.title);
        if (!buttonId || !displayText) return null;
        return {
          buttonId,
          buttonText: { displayText },
          type: proto.Message.ButtonsMessage.Button.Type.RESPONSE,
        };
      })
      .filter(Boolean)
      .slice(0, 3);

    if (!body) throw new Error('body is required');
    if (!buttons.length) throw new Error('buttons must contain at least one entry');

    return {
      buttonsMessage: {
        contentText: body,
        footerText: footerText || undefined,
        headerType: headerText ? proto.Message.ButtonsMessage.HeaderType.TEXT : proto.Message.ButtonsMessage.HeaderType.EMPTY,
        text: headerText || undefined,
        buttons,
      },
    };
  }

  function buildContactMessageCard(contact, index = 0) {
    const name = trimText(contact?.name || contact?.displayName || contact?.fullName);
    const phoneNumber = trimText(contact?.phone || contact?.phoneNumber || contact?.number);
    const vcard = trimText(contact?.vcard);
    if (vcard) {
      return {
        displayName: name || trimText(contact?.displayName) || `Contact ${index + 1}`,
        vcard,
      };
    }
    if (!name || !phoneNumber) return null;
    return {
      displayName: name,
      vcard: buildVcard(name, phoneNumber),
    };
  }

  function buildContactsMessageContent(req) {
    const contactsInput = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    const contacts = contactsInput
      .map((contact, index) => buildContactMessageCard(contact, index))
      .filter(Boolean);
    if (!contacts.length) {
      const singleName = trimText(requestValue(req, 'contactName', 'name'));
      const singlePhone = trimText(requestValue(req, 'contactPhone', 'phone'));
      if (singleName && singlePhone) {
        contacts.push({
          displayName: singleName,
          vcard: buildVcard(singleName, singlePhone),
        });
      }
    }
    if (!contacts.length) throw new Error('contacts must contain at least one valid contact');
    return {
      contacts: {
        displayName: trimText(requestValue(req, 'displayName', 'title')) || (contacts.length === 1 ? contacts[0].displayName : `${contacts.length} contacts`),
        contacts,
      },
    };
  }

  function buildTemplateMessageContent(req) {
    const body = trimText(requestValue(req, 'body', 'text', 'message'));
    const footer = trimText(requestValue(req, 'footer'));
    const title = trimText(requestValue(req, 'title', 'header'));
    const buttonsInput = Array.isArray(req.body?.buttons) ? req.body.buttons : [];
    const hydratedButtons = buttonsInput
      .map((button, index) => {
        const type = trimText(button?.type || button?.buttonType || 'quickReply').toLowerCase();
        const displayText = trimText(button?.text || button?.displayText || button?.title);
        if (!displayText) return null;
        if (['quickreply', 'reply', 'quick'].includes(type)) {
          const id = trimText(button?.id || button?.buttonId || `template_${index + 1}`);
          if (!id) return null;
          return {
            index,
            quickReplyButton: { displayText, id },
          };
        }
        if (type === 'url') {
          const url = trimText(button?.url);
          if (!url) return null;
          return {
            index,
            urlButton: { displayText, url },
          };
        }
        if (['call', 'phone'].includes(type)) {
          const phoneNumber = trimText(button?.phone || button?.phoneNumber);
          if (!phoneNumber) return null;
          return {
            index,
            callButton: { displayText, phoneNumber },
          };
        }
        return null;
      })
      .filter(Boolean)
      .slice(0, 3);

    if (!body) throw new Error('body is required');
    if (!hydratedButtons.length) throw new Error('buttons must contain at least one supported entry');

    return {
      templateMessage: {
        hydratedTemplate: {
          hydratedContentText: body,
          hydratedFooterText: footer || undefined,
          hydratedTitleText: title || undefined,
          hydratedButtons,
        },
      },
    };
  }

  function getQuotedSendOptions(scoped, req, chatId) {
    const quoted = getQuotedMessageForSend(scoped.sessionInfo.sessionId, req.authUser, chatId, req.body?.replyTo);
    return quoted ? { quoted } : {};
  }

  function getPinTargetMessage(scoped, user, chatId, messageId) {
    const targetId = trimText(messageId);
    if (!targetId) return null;
    return readModel.getRawMessageById({
      sessionId: scoped.sessionInfo.sessionId,
      user,
      chatId,
      messageId: targetId,
    });
  }

  function getSendMessageReference(scoped, req, fallbackChatId = '') {
    const messageId = trimText(requestValue(req, 'messageId', 'editMessageId', 'pinMessageId', 'pollMsgId'));
    if (!messageId) return null;
    const messageChatId = trimText(requestValue(req, 'messageChatId', 'sourceChatId', 'fromChatId', 'messageJid')) || fallbackChatId;
    return readModel.getRawMessageById({
      sessionId: scoped.sessionInfo.sessionId,
      user: req.authUser,
      chatId: messageChatId,
      messageId,
    });
  }

  /* ── Central message log (console → Logs) ──────────────────────────────
   * Every outbound CHAT message sent through the instance UI / WhatsApp
   * REST API is recorded in hub_messages with its WhatsApp message id, so
   * the console Logs surface shows ALL sent messages with delivery receipts.
   * Pure actions (react / edit / pin / votes / replies) are not messages and
   * are skipped. Recording must never fail the send itself. */
  const LOGGABLE_SEND_TYPES = new Set([
    'text', 'file', 'image', 'audio', 'document', 'video', 'videoNote', 'gif', 'sticker',
    'location', 'contact', 'contacts', 'template', 'buttons', 'list', 'poll', 'forward',
    'product', 'event', 'groupInvite',
  ]);
  const MEDIA_TYPE_LABELS = {
    file: 'File', image: 'Photo', audio: 'Audio', document: 'Document', video: 'Video',
    videoNote: 'Video note', gif: 'GIF', sticker: 'Sticker', location: 'Location',
    contact: 'Contact', contacts: 'Contacts', poll: 'Poll', forward: 'Forwarded message',
    product: 'Product', event: 'Event', groupInvite: 'Group invite',
    template: 'Template', buttons: 'Buttons message', list: 'List message',
  };

  function instanceSendPreview(type, req) {
    if (type === 'text') return trimText(req.body?.message || req.body?.text) || '';
    const label = MEDIA_TYPE_LABELS[type] || (type ? type.charAt(0).toUpperCase() + type.slice(1) : 'Message');
    const caption = trimText(req.body?.caption || req.body?.text);
    return caption ? `${label} — ${caption}` : label;
  }

  function recordInstanceSend(scoped, req, chatId, type, sendResult, previewOverride) {
    if (!LOGGABLE_SEND_TYPES.has(type)) return null;
    try {
      const messageId = sendResult?.key?.id ? String(sendResult.key.id) : null;
      return recordOutboundMessage({
        sessionId: scoped?.sessionInfo?.sessionId || scoped?.sessionId || null,
        chatId,
        messageId,
        preview: previewOverride !== undefined ? previewOverride : instanceSendPreview(type, req),
        source: 'instance',
        status: 'sent',
      });
    } catch { return null; }
  }

  async function sendChatRoute(req, res, forcedType = '') {
    const type = normalizeSendType(forcedType || req.body?.type);
    const sendCapability = type === 'forward' ? 'forward_messages' : type === 'delete' ? 'delete_messages' : 'send_messages';
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', sendCapability);
    if (!scoped) return;

    const chatId = normalizeContactJid(requestValue(
      req,
      'chatId',
      'receiver',
      'to',
      'phone',
      'toChatId',
      'messageChatId',
      'sourceChatId',
      'fromChatId',
      'messageJid'
    ));
    const caption = String(req.body?.caption || '');
    const mentions = sanitizeMentions(req.body?.mentionedJids);

    if (!chatId) return jsonError(res, 400, 'chatId or receiver is required');
    if (!type) return jsonError(res, 400, 'type is required');
    if (req.authUser?.magicMode && req.authUser?.magicResourceId) {
      const resourceType = isJidNewsletter(chatId) ? 'channel' : (isJidGroup(chatId) ? 'group' : 'contact');
      if (!hasWhatsappResourceAccess?.(null, req.authUser, scoped.sessionInfo.sessionId, resourceType, chatId, 'participant')) {
        return jsonError(res, 403, 'Magic link is restricted to its shared resource');
      }
    }
    try {
      await ensureLiveSession(scoped);
      let content = null;
      let data = null;
      let message = 'Message sent';
      const sendOptions = getQuotedSendOptions(scoped, req, chatId);

      switch (type) {
        case 'text': {
          const text = trimText(req.body?.message || req.body?.text);
          if (!text) return jsonError(res, 400, 'message is required');
          data = await scoped.session.sendTextMessage(chatId, text, { ...sendOptions, mentions });
          break;
        }
        case 'file': {
          const filename = trimText(req.body?.filename) || 'file';
          const mimeType = normalizeUploadMimeType(req.body?.mimeType || req.body?.mimetype, filename);
          const fileBuffer = decodeBase64Buffer(req.body?.fileData);
          if (!fileBuffer?.length) return jsonError(res, 400, 'fileData is required');
          if (mimeType.startsWith('image/')) {
            content = { image: fileBuffer, caption, mimetype: mimeType, viewOnce: !!req.body?.viewOnce };
            message = 'Image sent';
          } else if (mimeType.startsWith('video/') && isNativeWhatsappVideoMime(mimeType)) {
            content = { video: fileBuffer, caption, mimetype: mimeType, viewOnce: !!req.body?.viewOnce };
            message = 'Video sent';
          } else if (mimeType.startsWith('audio/')) {
            content = { audio: fileBuffer, mimetype: mimeType, ptt: !!req.body?.ptt };
            message = req.body?.ptt ? 'Voice note sent' : 'Audio sent';
          } else {
            content = { document: fileBuffer, mimetype: mimeType, fileName: filename, caption, viewOnce: !!req.body?.viewOnce };
            message = 'File sent';
          }
          break;
        }
        case 'image': {
          const imageBuffer = decodeBase64Buffer(requestValue(req, 'imageBase64', 'base64', 'fileData'));
          content = imageBuffer?.length
            ? {
              image: imageBuffer,
              caption,
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || undefined,
              viewOnce: !!req.body?.viewOnce,
            }
            : {
              image: { url: toHttpUrl(req.body?.imageUrl, 'imageUrl') },
              caption,
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || undefined,
              viewOnce: !!req.body?.viewOnce,
            };
          message = 'Image sent';
          break;
        }
        case 'audio': {
          const audioBuffer = decodeBase64Buffer(requestValue(req, 'audioBase64', 'base64', 'fileData'));
          content = audioBuffer?.length
            ? {
              audio: audioBuffer,
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || 'audio/ogg; codecs=opus',
              ptt: !!req.body?.ptt,
            }
            : {
              audio: { url: toHttpUrl(req.body?.audioUrl, 'audioUrl') },
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || 'audio/ogg; codecs=opus',
              ptt: !!req.body?.ptt,
            };
          message = req.body?.ptt ? 'Voice note sent' : 'Audio sent';
          break;
        }
        case 'document': {
          const documentBuffer = decodeBase64Buffer(requestValue(req, 'documentBase64', 'base64', 'fileData'));
          content = documentBuffer?.length
            ? {
              document: documentBuffer,
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || 'application/octet-stream',
              fileName: trimText(req.body?.filename) || 'document',
              caption,
              viewOnce: !!req.body?.viewOnce,
            }
            : {
              document: { url: toHttpUrl(req.body?.documentUrl, 'documentUrl') },
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || 'application/octet-stream',
              fileName: trimText(req.body?.filename) || 'document',
              caption,
              viewOnce: !!req.body?.viewOnce,
            };
          message = 'Document sent';
          break;
        }
        case 'video': {
          const videoBuffer = decodeBase64Buffer(requestValue(req, 'videoBase64', 'base64', 'fileData'));
          content = videoBuffer?.length
            ? {
              video: videoBuffer,
              caption,
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || undefined,
              viewOnce: !!req.body?.viewOnce,
            }
            : {
              video: { url: toHttpUrl(req.body?.videoUrl, 'videoUrl') },
              caption,
              mimetype: trimText(req.body?.mimetype || req.body?.mimeType) || undefined,
              viewOnce: !!req.body?.viewOnce,
            };
          message = 'Video sent';
          break;
        }
        case 'videoNote': {
          const videoBuffer = decodeBase64Buffer(requestValue(req, 'videoBase64', 'fileData'));
          content = videoBuffer?.length
            ? {
              video: videoBuffer,
              mimetype: trimText(requestValue(req, 'mimetype', 'mimeType')) || 'video/mp4',
              ptv: true,
              seconds: Number.isFinite(Number(requestValue(req, 'seconds'))) ? Number(requestValue(req, 'seconds')) : undefined,
              width: Number.isFinite(Number(requestValue(req, 'width'))) ? Number(requestValue(req, 'width')) : undefined,
              height: Number.isFinite(Number(requestValue(req, 'height'))) ? Number(requestValue(req, 'height')) : undefined,
            }
            : {
              video: { url: toHttpUrl(requestValue(req, 'videoUrl'), 'videoUrl') },
              mimetype: trimText(requestValue(req, 'mimetype', 'mimeType')) || 'video/mp4',
              ptv: true,
              seconds: Number.isFinite(Number(requestValue(req, 'seconds'))) ? Number(requestValue(req, 'seconds')) : undefined,
              width: Number.isFinite(Number(requestValue(req, 'width'))) ? Number(requestValue(req, 'width')) : undefined,
              height: Number.isFinite(Number(requestValue(req, 'height'))) ? Number(requestValue(req, 'height')) : undefined,
            };
          message = 'Video note sent';
          break;
        }
        case 'gif': {
          const gifBuffer = decodeBase64Buffer(requestValue(req, 'gifBase64', 'base64', 'fileData'));
          content = gifBuffer?.length
            ? { video: gifBuffer, gifPlayback: true, caption }
            : { video: { url: toHttpUrl(req.body?.gifUrl, 'gifUrl') }, gifPlayback: true, caption };
          message = 'GIF sent';
          break;
        }
        case 'sticker':
          {
            const stickerBuffer = decodeBase64Buffer(requestValue(req, 'stickerBase64', 'mediaBase64', 'fileData'));
            if (stickerBuffer?.length) {
              content = { sticker: await normalizeStickerBuffer(stickerBuffer), mimetype: 'image/webp' };
            } else {
              content = { sticker: { url: toHttpUrl(req.body?.stickerUrl, 'stickerUrl') } };
            }
          }
          message = 'Sticker sent';
          break;
        case 'location': {
          const latitude = Number(req.body?.latitude);
          const longitude = Number(req.body?.longitude);
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return jsonError(res, 400, 'latitude and longitude are required');
          content = { location: { degreesLatitude: latitude, degreesLongitude: longitude, name: trimText(req.body?.name) || undefined } };
          message = 'Location sent';
          break;
        }
        case 'contact': {
          const contactName = trimText(req.body?.contactName);
          const contactPhone = trimText(req.body?.contactPhone);
          if (!contactName || !contactPhone) return jsonError(res, 400, 'contactName and contactPhone are required');
          const vcard = buildVcard(contactName, contactPhone);
          content = { contacts: { displayName: contactName, contacts: [{ displayName: contactName, vcard }] } };
          message = 'Contact sent';
          break;
        }
        case 'contacts':
          content = buildContactsMessageContent(req);
          message = 'Contacts sent';
          break;
        case 'template':
          data = await scoped.session.sendMessageFromContent(chatId, buildTemplateMessageContent(req), sendOptions);
          message = 'Template message sent';
          break;
        case 'buttons':
          data = await scoped.session.sendMessageFromContent(chatId, buildButtonsMessageContent(req), sendOptions);
          message = 'Buttons message sent';
          break;
        case 'list':
          data = await scoped.session.sendMessageFromContent(chatId, buildListMessageContent(req), sendOptions);
          message = 'List message sent';
          break;
        case 'poll': {
          if (!isJidGroup(chatId)) return jsonError(res, 400, 'Polls are available in groups only');
          content = buildPollContentFromRequest(req, res);
          if (!content) return;
          message = 'Poll sent';
          break;
        }
        case 'pollVote': {
          const rawMessage = getSendMessageReference(scoped, req, chatId);
          const selectedOptions = Array.isArray(req.body?.selectedOptions) ? req.body.selectedOptions : [];
          if (!rawMessage?.key?.id) return jsonError(res, 400, 'messageId is required');
          data = await scoped.session.voteInPoll(chatId, rawMessage, selectedOptions);
          message = 'Poll vote sent';
          break;
        }
        case 'forward': {
          const rawMessage = getSendMessageReference(scoped, req);
          if (!rawMessage?.key?.id) return jsonError(res, 400, 'messageId is required');
          data = await scoped.session.forwardMessage(chatId, rawMessage);
          message = 'Message forwarded';
          break;
        }
        case 'react': {
          // Universal-sender alias for reactions so POST /api/send covers the
          // full message surface (equivalent to POST /api/chats/react).
          const rawMessage = getSendMessageReference(scoped, req, chatId);
          if (!rawMessage?.key?.id) return jsonError(res, 400, 'messageId is required');
          const emoji = trimText(requestValue(req, 'emoji', 'reaction', 'text'));
          if (!emoji) return jsonError(res, 400, 'emoji is required');
          data = await scoped.session.sendMessage(chatId, {
            react: {
              key: { remoteJid: chatId, fromMe: !!rawMessage.key.fromMe, id: rawMessage.key.id },
              text: emoji,
            },
          });
          message = 'Reaction sent';
          break;
        }
        case 'edit': {
          const rawMessage = getSendMessageReference(scoped, req, chatId);
          if (!rawMessage?.key?.id) return jsonError(res, 400, 'messageId is required');
          const requestedEditType = normalizeSendType(requestValue(req, 'editType', 'contentType', 'messageType', 'targetType'));
          const editType = requestedEditType && requestedEditType !== 'edit'
            ? requestedEditType
            : rawMessageSendType(rawMessage);
          if (editType === 'poll') {
            if (!isJidGroup(chatId)) return jsonError(res, 400, 'Polls are available in groups only');
            content = buildPollContentFromRequest(req, res);
            if (!content) return;
            data = await scoped.session.editMessageContent(chatId, rawMessage.key, content, sendOptions);
            message = 'Poll edited';
          } else if (editType === 'event') {
            if (!isJidGroup(chatId)) return jsonError(res, 400, 'Events are available in groups only');
            content = buildEventContentFromRequest(req, res);
            if (!content) return;
            data = await scoped.session.editMessageContent(chatId, rawMessage.key, content, sendOptions);
            message = 'Event edited';
          } else {
            const newText = trimText(requestValue(req, 'newText', 'text', 'message'));
            if (!newText) return jsonError(res, 400, 'newText is required');
            data = await scoped.session.editMessage(chatId, rawMessage.key, newText);
            message = 'Message edited';
          }
          break;
        }
        case 'delete': {
          const rawMessage = getSendMessageReference(scoped, req, chatId);
          if (!rawMessage?.key?.id) return jsonError(res, 400, 'messageId is required');
          data = await scoped.session.deleteMessage(chatId, rawMessage.key, rawMessage.messageTimestamp, true);
          message = 'Message deleted';
          break;
        }
        case 'disappearing': {
          const durationRaw = requestValue(req, 'duration');
          const enabled = parseBoolean(requestValue(req, 'enabled', 'on'));
          const duration = trimText(durationRaw) ? Number(durationRaw) : (enabled ? 86400 : 0);
          if (!Number.isFinite(duration) || duration < 0) return jsonError(res, 400, 'duration must be a non-negative number');
          content = { disappearingMessagesInChat: duration };
          message = 'Disappearing message setting updated';
          break;
        }
        case 'limitSharing':
          content = { limitSharing: parseBoolean(requestValue(req, 'enabled', 'value', 'sharingLimited')) };
          message = 'Limit-sharing setting sent';
          break;
        case 'buttonReply': {
          const mode = trimText(requestValue(req, 'replyType', 'mode', 'buttonType')).toLowerCase() || 'plain';
          const displayText = trimText(requestValue(req, 'displayText', 'text', 'title'));
          const id = trimText(requestValue(req, 'id', 'buttonId', 'selectedId'));
          const indexRaw = requestValue(req, 'index', 'selectedIndex');
          const index = trimText(indexRaw) ? Number(indexRaw) : 0;
          if (!['plain', 'template'].includes(mode)) return jsonError(res, 400, 'replyType must be plain or template');
          if (!displayText) return jsonError(res, 400, 'displayText is required');
          if (!id) return jsonError(res, 400, 'id is required');
          if (!Number.isFinite(index) || index < 0) return jsonError(res, 400, 'index is invalid');
          content = { buttonReply: { displayText, id, index }, type: mode };
          message = 'Button reply sent';
          break;
        }
        case 'listReply': {
          const title = trimText(requestValue(req, 'title'));
          const description = trimText(requestValue(req, 'description'));
          const selectedRowId = trimText(requestValue(req, 'selectedRowId', 'rowId', 'id'));
          if (!selectedRowId) return jsonError(res, 400, 'selectedRowId is required');
          content = { listReply: { title: title || undefined, description: description || undefined, listType: 1, singleSelectReply: { selectedRowId } } };
          message = 'List reply sent';
          break;
        }
        case 'product': {
          const product = buildSendableProduct(req);
          const businessOwnerJid = normalizeContactJid(requestValue(req, 'businessOwnerJid', 'ownerJid')) || scoped.session.getSelfJid();
          content = { product, businessOwnerJid, body: trimText(requestValue(req, 'body')) || undefined, footer: trimText(requestValue(req, 'footer')) || undefined };
          message = 'Product sent';
          break;
        }
        case 'event': {
          if (!isJidGroup(chatId)) return jsonError(res, 400, 'Events are available in groups only');
          content = buildEventContentFromRequest(req, res);
          if (!content) return;
          message = 'Event sent';
          break;
        }
        case 'groupInvite': {
          const rawInviteCode = trimText(requestValue(req, 'inviteCode', 'code', 'inviteLink'));
          const inviteCode = rawInviteCode.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i)?.[1]
            || rawInviteCode.replace(/^https?:\/\/[^/]+\//i, '').replace(/^chat\.whatsapp\.com\//i, '').trim();
          let groupJid = normalizeContactJid(requestValue(req, 'groupJid', 'jid', 'inviteGroupJid'));
          let subject = trimText(requestValue(req, 'subject', 'groupName', 'name'));
          if (inviteCode && (!groupJid || !subject)) {
            try {
              const metadata = await scoped.session.getGroupInviteInfo(inviteCode);
              groupJid = groupJid || normalizeContactJid(metadata?.id);
              subject = subject || trimText(metadata?.subject);
            } catch {}
          }
          const inviteExpiration = normalizeInviteExpiration(requestValue(req, 'inviteExpiration', 'expiresAt', 'expiration')) || Math.floor(Date.now() / 1000) + 86400;
          if (!inviteCode) return jsonError(res, 400, 'inviteCode is required');
          if (!groupJid) return jsonError(res, 400, 'groupJid is required');
          if (!subject) return jsonError(res, 400, 'subject is required');
          content = { groupInvite: { inviteCode, inviteExpiration, text: trimText(requestValue(req, 'text', 'caption')) || 'Join my WhatsApp group', jid: groupJid, subject } };
          message = 'Group invite sent';
          break;
        }
        case 'sharePhoneNumber':
          content = { sharePhoneNumber: true };
          message = 'Phone number shared';
          break;
        case 'requestPhoneNumber':
          content = { requestPhoneNumber: true };
          message = 'Phone number request sent';
          break;
        case 'pin': {
          const pinTarget = getPinTargetMessage(scoped, req.authUser, chatId, requestValue(req, 'messageId', 'pinMessageId'));
          if (!pinTarget?.key) return jsonError(res, 404, 'Message not found');
          const pinAction = normalizePinAction(requestValue(req, 'pinAction', 'action', 'pinType'));
          if (!pinAction) return jsonError(res, 400, 'pinAction must be pin or unpin');
          const duration = normalizePinDuration(requestValue(req, 'time', 'duration', 'days'));
          content = { pin: pinTarget.key, type: pinAction.type, time: pinAction.type === 1 ? (duration || pinAction.time) : undefined };
          message = pinAction.type === 1 ? 'Message pinned' : 'Message unpinned';
          break;
        }
        default:
          return jsonError(res, 400, 'Unsupported send type');
      }

      if (!data) {
        // 'file' uploads internally become image/video/audio/document —
        // they must receive mentions exactly like the URL-based variants.
        if (mentions.length && ['image', 'document', 'video', 'gif', 'file', 'sticker', 'audio', 'videoNote', 'location'].includes(type)) content.mentions = mentions;
        // Async SSRF layer: toHttpUrl already rejects private literals at
        // validation time; this DNS-resolves every URL embedded in the
        // content object and rejects hostnames resolving to private ranges
        // before Baileys fetches them.
        await assertContentUrlsPublic(content);
        data = await scoped.session.sendMessage(chatId, content, sendOptions);
      }

      recordInstanceSend(scoped, req, chatId, type, data);
      res.json({ success: true, message, data });
    } catch (error) {
      sendRouteError(res, error);
    }
  }

  async function sendStoryTextRoute(req, res) {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'broadcast');
    if (!scoped) return;
    const text = trimText(requestValue(req, 'text', 'message'));
    const backgroundColor = trimText(requestValue(req, 'backgroundColor'));
    if (!text) return jsonError(res, 400, 'text is required');
    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.sendStoryText(text, { backgroundColor });
      res.json({ success: true, message: 'Status text posted', data });
    } catch (error) {
      sendRouteError(res, error);
    }
  }

  function normalizeStatusType(value) {
    const type = trimText(value).toLowerCase();
    return ['text', 'image', 'video'].includes(type) ? type : '';
  }

  async function sendStatusRoute(req, res, forcedType = '') {
    const type = normalizeStatusType(forcedType || requestValue(req, 'type', 'statusType'));
    if (!type) return jsonError(res, 400, 'type must be text, image, or video');
    if (type === 'text') return sendStoryTextRoute(req, res);

    const normalizedKind = type;
    const caption = String(requestValue(req, 'caption') || '');
    const mediaBuffer = decodeBase64Buffer(requestValue(
      req,
      normalizedKind === 'image' ? 'imageBase64' : 'videoBase64',
      'mediaBase64',
      'fileData'
    ));
    let media = mediaBuffer;
    if (!media) {
      try {
        media = {
          url: toHttpUrl(
            requestValue(req, normalizedKind === 'image' ? 'imageUrl' : 'videoUrl', 'mediaUrl', 'url'),
            normalizedKind === 'image' ? 'imageUrl' : 'videoUrl'
          ),
        };
      } catch (error) {
        return jsonError(res, 400, error.message);
      }
    }

    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'broadcast');
    if (!scoped) return;
    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.sendStoryMedia(normalizedKind, media, {
        caption,
        mimetype: trimText(requestValue(req, 'mimetype', 'mimeType')),
      });
      res.json({ success: true, message: normalizedKind === 'image' ? 'Status image posted' : 'Status video posted', data });
    } catch (error) {
      sendRouteError(res, error);
    }
  }

  function normalizeBulkSendType(value) {
    const type = trimText(value).toLowerCase();
    return ['text', 'image', 'document'].includes(type) ? type : '';
  }

  function getBulkSendSpec(req, forcedType = '') {
    const type = normalizeBulkSendType(forcedType || requestValue(req, 'type'));
    if (!type) throw new Error('type must be text, image, or document');
    if (type === 'text') {
      const text = trimText(requestValue(req, 'message', 'text'));
      if (!text) throw new Error('message is required');
      return { kind: 'text', preview: text, send: (session, chatId) => session.sendTextMessage(chatId, text) };
    }
    if (type === 'image') {
      const caption = String(requestValue(req, 'caption') || '');
      const mediaBuffer = decodeBase64Buffer(requestValue(req, 'imageBase64', 'fileData', 'base64'));
      const content = mediaBuffer
        ? { image: mediaBuffer, caption, mimetype: trimText(requestValue(req, 'mimetype', 'mimeType')) || undefined }
        : { image: { url: toHttpUrl(requestValue(req, 'imageUrl'), 'imageUrl') }, caption };
      return { kind: 'image', preview: caption ? `Photo — ${caption}` : 'Photo', send: (session, chatId) => session.sendMessage(chatId, content) };
    }
    const caption = String(requestValue(req, 'caption') || '');
    const filename = trimText(requestValue(req, 'filename')) || 'document';
    const mimetype = trimText(requestValue(req, 'mimetype', 'mimeType')) || 'application/octet-stream';
    const mediaBuffer = decodeBase64Buffer(requestValue(req, 'documentBase64', 'fileData'));
    const content = mediaBuffer
      ? { document: mediaBuffer, caption, fileName: filename, mimetype }
      : { document: { url: toHttpUrl(requestValue(req, 'documentUrl'), 'documentUrl') }, caption, fileName: filename, mimetype };
    return { kind: 'document', preview: caption ? `Document (${filename}) — ${caption}` : `Document (${filename})`, send: (session, chatId) => session.sendMessage(chatId, content) };
  }

  async function runBulkSendJob(job, scoped, recipients, spec, delayBetweenMessages = 0, typingTime = 0) {
    job.status = 'running';
    touchBulkJob(job);
    // Bulk sends share the session send budget with all other traffic. When
    // the per-minute / per-ten-minute safety budget is exhausted the send
    // throws — previously that recipient was permanently marked failed.
    // Instead: wait for budget to free up and retry (bounded attempts).
    const sendWithBudgetRetry = async (session, chatId) => {
      const MAX_BUDGET_RETRIES = 5;
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await spec.send(session, chatId);
        } catch (error) {
          const message = String(error?.message || '');
          const isSafetyLimit = message.includes('Outbound safety limit')
            || message.includes('sending too quickly')
            || message.includes('Daily send limit reached');
          if (!isSafetyLimit || attempt >= MAX_BUDGET_RETRIES || job.abortRequested) throw error;
          job.waitingForBudget = true;
          touchBulkJob(job);
          await waitMs(30000);
          job.waitingForBudget = false;
          touchBulkJob(job);
        }
      }
    };
    for (let index = 0; index < recipients.length; index += 1) {
      const recipient = recipients[index];
      job.current = recipient;
      touchBulkJob(job);
      // Circuit breaker: stop the broadcast the moment the session dies so a
      // logged-out account does not keep hammering (and burning) recipients.
      const sessionStatus = String(scoped.session?.connectionStatus || '').trim().toLowerCase();
      if (job.abortRequested || ['logged_out', 'conflict'].includes(sessionStatus)) {
        job.status = 'aborted';
        job.error = job.abortRequested
          ? 'Aborted by request'
          : `Aborted: session ${sessionStatus}`;
        job.completedAt = Date.now();
        job.current = null;
        touchBulkJob(job);
        return;
      }
      const betweenDelayMs = delayBetweenMessages > 0 && index > 0
        ? Math.min(Math.max(Number(delayBetweenMessages) || 0, 0), 30000)
        : 0;
      const typingDelayMs = typingTime > 0
        ? Math.min(Math.max(Number(typingTime) || 0, 0), 10000)
        : 0;
      const stopPresence = (betweenDelayMs > 0 || typingDelayMs > 0) && typeof scoped.session?.sendQueuedDelayPresence === 'function'
        ? scoped.session.sendQueuedDelayPresence(recipient, spec.kind)
        : null;
      try {
        if (betweenDelayMs > 0) await waitMs(betweenDelayMs);
        if (typingDelayMs > 0) await waitMs(typingDelayMs);
        const sendResult = await sendWithBudgetRetry(scoped.session, recipient);
        job.sent += 1;
        recordInstanceSend(scoped, null, recipient, spec.kind === 'text' ? 'text' : spec.kind, sendResult, spec.preview);
      } catch (error) {
        job.failed += 1;
        if (job.failures.length < 20) job.failures.push({ recipient, message: error?.message || String(error) });
      } finally {
        if (typeof stopPresence === 'function') await stopPresence();
      }
      const completed = job.sent + job.failed;
      job.progress = job.total ? Math.min(100, Math.round((completed / job.total) * 100)) : 100;
      touchBulkJob(job);
    }
    job.current = null;
    job.status = 'completed';
    job.progress = 100;
    job.completedAt = Date.now();
    touchBulkJob(job);
  }

  async function startBulkSendRoute(req, res, forcedType = '') {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'broadcast');
    if (!scoped) return;
    const recipients = normalizeParticipantList(requestValue(req, 'recipients', 'phones', 'jids'));
    if (!recipients.length) return jsonError(res, 400, 'recipients must contain at least one entry');

    let spec;
    try {
      await ensureLiveSession(scoped);
      spec = getBulkSendSpec(req, forcedType);
    } catch (error) {
      return jsonError(res, 400, error.message);
    }

    // Anti-block caps: broadcasts are the #1 ban trigger. Recipient count is
    // capped (env-tunable, hard ceiling) and a meaningful inter-message delay
    // is enforced even when the caller omits one.
    const hardCap = SEND_SAFETY.bulkHardRecipientLimit;
    const softCap = Math.min(SEND_SAFETY.bulkRecipientLimit, hardCap);
    if (recipients.length > hardCap) {
      return jsonError(res, 400, `Bulk jobs are limited to ${hardCap} recipients per run (BULK_HARD_MAX_RECIPIENTS).`);
    }
    if (recipients.length > softCap) {
      return jsonError(res, 400, `Bulk jobs are limited to ${softCap} recipients per run (BULK_MAX_RECIPIENTS). Raise the env on trusted installs if needed.`);
    }
    const job = createBulkJob(scoped.sessionInfo.sessionId, spec.kind, recipients.length);
    const requestedDelay = Number(requestValue(req, 'delayBetweenMessages', 'delay') ?? SEND_SAFETY.bulkDefaultDelayMs);
    // The delay floor must respect the session send-safety budget: the old
    // 1500ms floor (40 msgs/min) exceeded the default per-minute cap (25),
    // so every recipient past #25 in a rolling minute failed permanently.
    const perMinuteFloorMs = Math.ceil(60000 / Math.max(SEND_SAFETY.sessionPerMinute, 1));
    const perTenMinuteFloorMs = Math.ceil(600000 / Math.max(SEND_SAFETY.sessionPerTenMinutes, 1));
    const safetyFloorMs = Math.max(
      SEND_SAFETY.bulkMinDelayMs,
      Math.min(perMinuteFloorMs, perTenMinuteFloorMs)
    );
    const delayBetweenMessages = Math.min(
      Math.max(Number.isFinite(requestedDelay) ? requestedDelay : SEND_SAFETY.bulkDefaultDelayMs, safetyFloorMs),
      30000
    );
    const typingTime = Number(requestValue(req, 'typingTime') || 0);
    runBulkSendJob(job, scoped, recipients, spec, delayBetweenMessages, typingTime).catch((error) => {
      job.current = null;
      job.status = 'failed';
      job.error = error?.message || String(error);
      job.completedAt = Date.now();
      touchBulkJob(job);
    });

    res.json({ success: true, message: 'Bulk send started', data: { jobId: job.jobId, total: job.total, kind: job.kind, delayBetweenMessages } });
  }

  async function abortBulkJobRoute(req, res) {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'broadcast');
    if (!scoped) return;
    const jobId = trimText(requestValue(req, 'jobId', 'id'));
    if (!jobId) return jsonError(res, 400, 'jobId is required');
    const job = bulkJobs.get(jobId);
    if (!job || job.sessionId !== scoped.sessionInfo.sessionId) {
      return jsonError(res, 404, 'Bulk job not found');
    }
    job.abortRequested = true;
    touchBulkJob(job);
    res.json({ success: true, message: 'Abort requested — job will stop before the next recipient', data: { jobId, status: job.status } });
  }

  async function deleteMessageRoute(req, res) {
    const scoped = getRawMessageOrDeny(req, res, 'participant', 'delete_messages');
    if (!scoped) return;
    const deleteForEveryone = !!(req.body?.deleteForEveryone || req.body?.forEveryone);
    try {
      await ensureLiveSession(scoped);
      await scoped.session.deleteMessage(scoped.chatId || scoped.rawMessage.key.remoteJid, scoped.rawMessage.key, scoped.rawMessage?.messageTimestamp || Date.now(), deleteForEveryone);
      res.json({ success: true, message: 'Message deleted', data: { messageId: scoped.messageId, deleteForEveryone } });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  }

  function getRawMessageOrDeny(req, res, requiredRoleOrOptions = 'participant', capability = '') {
    const access = resolveAccessRequirement(requiredRoleOrOptions, capability);
    const scoped = getSessionRuntimeOrDeny(req, res, access.capability ? { requiredRole: 'viewer', capability: access.capability } : access);
    if (!scoped) return null;
    const chatId = String(req.body?.chatId || req.body?.fromChatId || '').trim();
    const messageId = String(req.body?.messageId || '').trim();
    if (!messageId) {
      jsonError(res, 400, 'messageId is required');
      return null;
    }
    try {
      const rawMessage = readModel.getRawMessageById({
        sessionId: scoped.sessionInfo.sessionId,
        user: req.authUser,
        chatId,
        messageId,
      });
      if (!rawMessage) {
        jsonError(res, 404, 'Message not found');
        return null;
      }
      return { ...scoped, rawMessage, chatId, messageId };
    } catch (error) {
      jsonError(res, /access denied/i.test(error.message) ? 403 : 500, error.message);
      return null;
    }
  }

  function getInviteMessageOrDeny(req, res, kind) {
    const scoped = getRawMessageOrDeny(req, res, 'participant', 'view_groups');
    if (!scoped) return null;
    const invite = extractGroupInviteFromRawMessage(scoped.rawMessage);
    if (!invite) {
      jsonError(res, 400, 'Message does not contain a group invite');
      return null;
    }
    const inviteJid = normalizeContactJid(invite.inviteMessage.groupJid);
    if (!inviteJid) {
      jsonError(res, 400, 'Invite message is missing a target JID');
      return null;
    }
    return { ...scoped, invite, inviteJid, kind };
  }

  return {
    bulkStore,
    bulkJobs,
    trimBulkJobs,
    touchBulkJob,
    bulkJobOutput,
    sendChatRoute,
    sendStatusRoute,
    startBulkSendRoute,
    abortBulkJobRoute,
    deleteMessageRoute,
    getRawMessageOrDeny,
    getInviteMessageOrDeny,
  };
};
