let typingTimeout = null;

// @Mention autocomplete
let _mentionedJids = []; // JIDs selected via @mention for the current message

function _getMentionQuery(inp) {
  // Returns the partial query after the last unresolved @ in the textarea value
  const val = inp.value;
  const caretPos = inp.selectionStart;
  const textBefore = val.slice(0, caretPos);
  const atIdx = textBefore.lastIndexOf('@');
  if (atIdx === -1) return null;
  const fragment = textBefore.slice(atIdx + 1);
  // Only trigger if fragment has no spaces (i.e., still typing the mention)
  if (fragment.includes(' ')) return null;
  return fragment.toLowerCase();
}

function _showMentionDropdown(inp, participants) {
  _hideMentionDropdown();
  if (!participants.length) return;
  const rect = inp.getBoundingClientRect();
  const drop = document.createElement('div');
  drop.id = '_mentionDrop';
  drop.style.cssText = `position:fixed;left:${rect.left}px;bottom:${window.innerHeight - rect.top + 4}px;min-width:220px;max-width:${rect.width}px;max-height:220px;overflow-y:auto;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:10px;z-index:9999;box-shadow:0 4px 20px rgba(0,0,0,.4);`;
  participants.forEach(p => {
    const item = document.createElement('div');
    item.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;cursor:pointer;border-bottom:1px solid var(--bg-3);';
    item.onmouseenter = () => { item.style.background = '#2a3942'; };
    item.onmouseleave = () => { item.style.background = ''; };
    const av = document.createElement('div');
    av.style.cssText = 'width:28px;height:28px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:11px;color:var(--text-1);font-weight:600;flex-shrink:0;';
    av.textContent = p.isAll ? '@' : getInitial(p.name);
    const nm = document.createElement('div');
    nm.style.cssText = 'font-size:13px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    nm.textContent = p.isAll ? '@all' : '@' + p.name;
    if (p.subtitle) {
      const sub = document.createElement('div');
      sub.style.cssText = 'font-size:11px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      sub.textContent = p.subtitle;
      const col = document.createElement('div');
      col.style.cssText = 'min-width:0;display:flex;flex-direction:column;';
      col.appendChild(nm);
      col.appendChild(sub);
      item.appendChild(av); item.appendChild(col);
    } else {
      item.appendChild(av); item.appendChild(nm);
    }
    item.onmousedown = (e) => {
      e.preventDefault();
      // Replace the @fragment with @Name and a space
      const val = inp.value;
      const caretPos = inp.selectionStart;
      const atIdx = val.slice(0, caretPos).lastIndexOf('@');
      const before = val.slice(0, atIdx);
      const after = val.slice(caretPos);
      const token = p.isAll ? 'all' : String((p.name && p.name !== 'Member' ? p.name : '') || p.phone || 'member').trim().replace(/\s+/g, '_');
      inp.value = before + '@' + token + ' ' + after;
      inp.selectionStart = inp.selectionEnd = atIdx + token.length + 2;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      const nextJids = p.isAll ? _getAllMentionTargetJids() : [p.id];
      nextJids.forEach((jid) => {
        if (jid && !_mentionedJids.includes(jid)) _mentionedJids.push(jid);
      });
      _hideMentionDropdown();
      inp.focus();
    };
    drop.appendChild(item);
  });
  document.body.appendChild(drop);
}

function _hideMentionDropdown() {
  const old = document.getElementById('_mentionDrop');
  if (old) old.remove();
}

function _getGroupParticipantsForMention() {
  const chatId = state.activeChatId || '';
  if (!chatId.endsWith('@g.us')) return [];
  const chat = (state.chats || []).find(c => c.id === chatId);
  const activeInfoParticipants = state.activeChatInfo?.id === chatId && Array.isArray(state.activeChatInfo?.participants)
    ? state.activeChatInfo.participants
    : [];
  const participants = activeInfoParticipants.length ? activeInfoParticipants : (chat?.participants || []);
  return participants.map(p => {
    const id = p.id || p.jid || p;
    const identity = typeof getParticipantDisplayIdentity === 'function'
      ? getParticipantDisplayIdentity(typeof p === 'object' ? p : { id })
      : null;
    const name = identity?.name || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(id) : '') || 'Member';
    const jid = _normalizeMentionJid(identity?.jid || id, identity?.phone);
    return { id: jid, raw: p, phone: identity?.phone || '', name };
  }).filter(p => p.id && !p.id.endsWith('@g.us'));
}

function _normalizeMentionJid(value, phone = '') {
  const raw = String(value || '').trim().replace('@c.us', '@s.whatsapp.net');
  if (raw.includes('@')) return raw;
  const digits = String(phone || raw || '').replace(/^\+/, '').replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : '';
}

function _mentionToken(value) {
  return String(value || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[.,!?;:)\]}]+$/g, '')
    .toLowerCase()
    .replace(/\s+/g, '_');
}

function _participantMentionTokens(participant) {
  const tokens = new Set();
  const add = (value) => {
    const token = _mentionToken(value);
    if (token) tokens.add(token);
  };
  add(participant?.name);
  add(participant?.phone);
  add(participant?.id);
  const digits = String(participant?.phone || participant?.id || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
  if (digits) add(digits);
  return tokens;
}

function _ownMentionPhones() {
  const session = (state.sessions || []).find((s) => s.sessionId === state.activeSessionId) || {};
  const phones = new Set();
  const rawPhone = String(session.phoneNumber || session.phone || '').replace(/^\+/, '').replace(/\D/g, '');
  if (rawPhone) phones.add(rawPhone);
  const rawJid = String(session.user?.id || session.me?.id || session.jid || '').replace('@c.us', '@s.whatsapp.net');
  const jidPhone = rawJid && typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(rawJid)
    : rawJid.replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
  if (jidPhone) phones.add(jidPhone);
  return phones;
}

function _isOwnMentionParticipant(participant) {
  const phones = _ownMentionPhones();
  if (!phones.size) return false;
  const phone = String(participant?.phone || participant?.id || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
  return !!phone && phones.has(phone);
}

function _getAllMentionTargetJids() {
  return _getGroupParticipantsForMention()
    .filter((participant) => !_isOwnMentionParticipant(participant))
    .map((participant) => participant.id)
    .filter(Boolean);
}

function _findMentionParticipantByToken(token) {
  const normalized = _mentionToken(token);
  if (!normalized) return null;
  return _getGroupParticipantsForMention().find((participant) => _participantMentionTokens(participant).has(normalized)) || null;
}



// Formatting toolbar - WhatsApp-style floating popup on text selection
// Buttons: B  I  S  <>  quote  bullets  numbered
const _FMT_BTNS = [
  { icon: 'B',  title: 'Bold',          wrap: ['*', '*'],     style: 'font-weight:700;font-size:13px;' },
  { icon: 'I',  title: 'Italic',        wrap: ['_', '_'],     style: 'font-style:italic;font-size:13px;' },
  { icon: '<!--S-->',  title: 'Strikethrough', wrap: ['~', '~'],     style: 'text-decoration:line-through;font-size:13px;', isStrike: true },
  { icon: '<>', title: 'Monospace',     wrap: ['```', '```'], style: 'font-family:monospace;font-size:11px;letter-spacing:-0.5px;' },
  { icon: '"',  title: 'Quote',         prefix: '> ',         style: 'font-size:15px;' },
  { icon: '- ', title: 'Bullet list',   prefix: '- ',         style: 'font-size:11px;letter-spacing:-1px;', isBi: 'bi-list-ul' },
  { icon: '1.', title: 'Numbered list', prefix: '1. ',        style: 'font-size:11px;letter-spacing:-1px;', isBi: 'bi-list-ol' },
];

function _applyFmtAction(inp, btn) {
  const { wrap, prefix } = btn;
  const start = inp.selectionStart, end = inp.selectionEnd;
  const val = inp.value;

  if (wrap) {
    const selected = val.slice(start, end) || 'text';
    const before = val.slice(0, start), after = val.slice(end);
    const [wl, wr] = wrap;
    if (before.endsWith(wl) && after.startsWith(wr)) {
      inp.value = before.slice(0, -wl.length) + selected + after.slice(wr.length);
      inp.selectionStart = start - wl.length;
      inp.selectionEnd = end - wl.length;
    } else {
      inp.value = before + wl + selected + wr + after;
      inp.selectionStart = start + wl.length;
      inp.selectionEnd = end + wl.length;
    }
  } else if (prefix) {
    // Prefix each line in selection
    const lineStart = val.lastIndexOf('\n', start - 1) + 1;
    const lineEnd = val.indexOf('\n', end);
    const endPos = lineEnd === -1 ? val.length : lineEnd;
    const lines = val.slice(lineStart, endPos).split('\n');
    const already = lines.every(l => l.startsWith(prefix));
    const newLines = already ? lines.map(l => l.slice(prefix.length)) : lines.map(l => prefix + l);
    inp.value = val.slice(0, lineStart) + newLines.join('\n') + val.slice(endPos);
    inp.selectionStart = lineStart;
    inp.selectionEnd = lineStart + newLines.join('\n').length;
  }

  inp.dispatchEvent(new Event('input', { bubbles: true }));
  inp.focus();
  _hideFmtPopup();
}

let _fmtPopupEl = null;

function _showFmtPopup(inp) {
  _hideFmtPopup();
  const start = inp.selectionStart, end = inp.selectionEnd;
  if (start === end) return; // no selection

  // Position above the textarea using a hidden span trick
  // We approximate position using textarea's bounding rect
  const rect = inp.getBoundingClientRect();

  const popup = document.createElement('div');
  popup.id = '_composerFmtPopup';
  popup.style.cssText = 'position:fixed;display:flex;align-items:center;gap:1px;padding:5px 6px;background:#233138;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,0.6);z-index:9999;';

  _FMT_BTNS.forEach((def) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = def.title;
    btn.style.cssText = `${def.style}width:32px;height:30px;border:none;border-radius:5px;background:none;color:var(--text-1);cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;`;

    if (def.isBi) {
      btn.innerHTML = `<i class="bi ${def.isBi}" style="font-size:15px;"></i>`;
    } else if (def.isStrike) {
      btn.innerHTML = '<span style="text-decoration:line-through;font-size:13px;font-weight:500;">S</span>';
    } else {
      btn.textContent = def.icon;
    }

    btn.onmouseenter = () => { btn.style.background = '#2a3942'; };
    btn.onmouseleave = () => { btn.style.background = 'none'; };
    btn.onmousedown = (e) => { e.preventDefault(); _applyFmtAction(inp, def); };
    popup.appendChild(btn);

    // Separator after monospace (<>)
    if (def.wrap && def.wrap[0] === '```') {
      const sep = document.createElement('div');
      sep.style.cssText = 'width:1px;height:16px;background:var(--bg-4);margin:0 3px;flex-shrink:0;';
      popup.appendChild(sep);
    }
  });

  document.body.appendChild(popup);
  _fmtPopupEl = popup;

  // Position: centred above textarea, near top of it
  const pw = popup.offsetWidth || 260;
  const left = Math.min(rect.left + (rect.width - pw) / 2, window.innerWidth - pw - 8);
  const top = rect.top - popup.offsetHeight - 8;
  popup.style.left = Math.max(8, left) + 'px';
  popup.style.top = Math.max(8, top) + 'px';

  // Add caret tail
  popup.style.setProperty('--tail-left', (pw / 2) + 'px');
}

function _hideFmtPopup() {
  if (_fmtPopupEl) { _fmtPopupEl.remove(); _fmtPopupEl = null; }
}

function _removeFmtBar() {
  _hideFmtPopup();
}

// â”€â”€ :emoji: inline autocomplete â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
const _EMOJI_MAP = new Map([
  ['smile','\u{1F60A}'],['joy','\u{1F602}'],['heart','\u2764\uFE0F'],['thumbsup','\u{1F44D}'],['thumbsdown','\u{1F44E}'],
  ['+1','\u{1F44D}'],['-1','\u{1F44E}'],['pray','\u{1F64F}'],['fire','\u{1F525}'],['heart_eyes','\u{1F60D}'],
  ['tada','\u{1F389}'],['cry','\u{1F622}'],['thinking','\u{1F914}'],['clap','\u{1F44F}'],['sweat_smile','\u{1F605}'],
  ['raised_hands','\u{1F64C}'],['white_check_mark','\u2705'],['rocket','\u{1F680}'],['100','\u{1F4AF}'],
  ['ok','\u{1F44C}'],['wave','\u{1F44B}'],['eyes','\u{1F440}'],['star','\u2B50'],['party','\u{1F973}'],
  ['cool','\u{1F60E}'],['ok_hand','\u{1F44C}'],['muscle','\u{1F4AA}'],['face_palm','\u{1F926}'],['shrug','\u{1F937}'],
  ['zap','\u26A1'],['boom','\u{1F4A5}'],['sparkles','\u2728'],['trophy','\u{1F3C6}'],['dart','\u{1F3AF}'],
  ['bulb','\u{1F4A1}'],['warning','\u26A0\uFE0F'],['x','\u274C'],['heavy_check_mark','\u2714\uFE0F'],
  ['arrow_right','\u27A1\uFE0F'],['arrow_left','\u2B05\uFE0F'],['point_up','\u261D\uFE0F'],['point_right','\u{1F449}'],
  ['disappointed','\u{1F61E}'],['angry','\u{1F620}'],['sob','\u{1F62D}'],['wink','\u{1F609}'],['kissing','\u{1F618}'],
  ['sunglasses','\u{1F60E}'],['stuck_out_tongue','\u{1F61B}'],['unamused','\u{1F612}'],['grimacing','\u{1F62C}'],
  ['flushed','\u{1F633}'],['scream','\u{1F631}'],['sleeping','\u{1F634}'],['yum','\u{1F60B}'],['nail_care','\u{1F485}'],
  ['ghost','\u{1F47B}'],['skull','\u{1F480}'],['robot','\u{1F916}'],['alien','\u{1F47E}'],['dragon','\u{1F409}'],
  ['pizza','\u{1F355}'],['coffee','\u2615'],['beer','\u{1F37A}'],['wine_glass','\u{1F377}'],['cake','\u{1F382}'],
  ['moneybag','\u{1F4B0}'],['gem','\u{1F48E}'],['lock','\u{1F512}'],['key','\u{1F511}'],['link','\u{1F517}'],
  ['phone','\u{1F4F1}'],['computer','\u{1F4BB}'],['email','\u{1F4E7}'],['calendar','\u{1F4C5}'],['clock','\u{1F550}'],
  ['sunny','\u2600\uFE0F'],['rain','\u{1F327}\uFE0F'],['snowflake','\u2744\uFE0F'],['earth','\u{1F30D}'],['globe','\u{1F310}'],
  ['flag','\u{1F6A9}'],['heart_broken','\u{1F494}'],['new','\u{1F195}'],['free','\u{1F193}'],['sos','\u{1F198}'],
]);

function _getEmojiQuery(inp) {
  const val = inp.value;
  const caretPos = inp.selectionStart;
  const textBefore = val.slice(0, caretPos);
  const colonIdx = textBefore.lastIndexOf(':');
  if (colonIdx === -1) return null;
  const fragment = textBefore.slice(colonIdx + 1);
  // Must be word chars only and at least 1 char
  if (!/^\w+$/.test(fragment) || fragment.length < 1) return null;
  return { query: fragment.toLowerCase(), colonIdx };
}

function _showEmojiQueryDropdown(inp, matches) {
  _hideEmojiQueryDropdown();
  if (!matches.length) return;
  const rect = inp.getBoundingClientRect();
  const drop = document.createElement('div');
  drop.id = '_emojiQueryDrop';
  drop.style.cssText = `position:fixed;left:${rect.left}px;bottom:${window.innerHeight - rect.top + 4}px;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:10px;z-index:9999;padding:4px;display:flex;flex-wrap:wrap;gap:3px;max-width:280px;box-shadow:0 4px 20px rgba(0,0,0,.4);`;
  matches.forEach(([name, emoji]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.title = ':' + name + ':';
    btn.style.cssText = 'border:none;background:none;cursor:pointer;font-size:18px;width:32px;height:32px;border-radius:5px;display:flex;align-items:center;justify-content:center;';
    btn.textContent = emoji;
    btn.onmouseenter = () => { btn.style.background = '#2a3942'; };
    btn.onmouseleave = () => { btn.style.background = ''; };
    btn.onmousedown = (e) => {
      e.preventDefault();
      const info = _getEmojiQuery(inp);
      if (info) {
        const before = inp.value.slice(0, info.colonIdx);
        const after = inp.value.slice(inp.selectionStart);
        inp.value = before + emoji + ' ' + after;
        inp.selectionStart = inp.selectionEnd = info.colonIdx + emoji.length + 1;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
      _hideEmojiQueryDropdown();
      inp.focus();
    };
    drop.appendChild(btn);
  });
  document.body.appendChild(drop);
}

function _hideEmojiQueryDropdown() {
  const old = document.getElementById('_emojiQueryDrop');
  if (old) old.remove();
}

function handleComposeFormatKeydown(e) {
  const inp = e.target;
  // Ctrl+B = bold, Ctrl+I = italic, Ctrl+Shift+X = strikethrough, Ctrl+Shift+M = mono
  if (e.ctrlKey || e.metaKey) {
    let wrap = null;
    if (e.key === 'b') wrap = ['*', '*'];
    else if (e.key === 'i') wrap = ['_', '_'];
    else if (e.shiftKey && e.key === 'X') wrap = ['~', '~'];
    else if (e.shiftKey && e.key === 'M') wrap = ['```', '```'];
    if (!wrap) return;
    e.preventDefault();
    const start = inp.selectionStart, end = inp.selectionEnd;
    const val = inp.value;
    const selected = val.slice(start, end) || 'text';
    const before = val.slice(0, start), after = val.slice(end);
    const [wl, wr] = wrap;
    if (before.endsWith(wl) && after.startsWith(wr)) {
      inp.value = before.slice(0, -wl.length) + selected + after.slice(wr.length);
      inp.selectionStart = start - wl.length;
      inp.selectionEnd = end - wl.length;
    } else {
      inp.value = before + wl + selected + wr + after;
      inp.selectionStart = start + wl.length;
      inp.selectionEnd = end + wl.length;
    }
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function initComposeFormatBar() {
  const inp = document.getElementById('messageInput');
  if (!inp || inp._fmtBarInited) return;
  inp._fmtBarInited = true;

  // Show floating popup when user makes a selection
  inp.addEventListener('mouseup', () => {
    setTimeout(() => {
      if (inp.selectionStart !== inp.selectionEnd) _showFmtPopup(inp);
      else _hideFmtPopup();
    }, 10);
  });
  inp.addEventListener('keyup', (e) => {
    if (e.shiftKey) {
      if (inp.selectionStart !== inp.selectionEnd) _showFmtPopup(inp);
      else _hideFmtPopup();
    } else {
      _hideFmtPopup();
    }
  });
  inp.addEventListener('blur', () => {
    setTimeout(() => {
      if (_fmtPopupEl && !_fmtPopupEl.matches(':hover')) _hideFmtPopup();
    }, 150);
  });
  inp.addEventListener('keydown', handleComposeFormatKeydown);
}

function handleTypingKeydown() {
  if (!state.activeSessionId || !state.activeChatId) return;
  sendPresence('composing');
}

function handleTypingInput() {
  if (!state.activeSessionId || !state.activeChatId) return;
  const inp = document.getElementById('messageInput');
  _updateMicSendToggle();

  // @mention autocomplete for group chats
  const mq = _getMentionQuery(inp);
  if (mq !== null && state.activeChatId?.endsWith('@g.us')) {
    const participants = _getGroupParticipantsForMention();
    const allOption = {
      id: '__all__',
      isAll: true,
      name: 'all',
      phone: '',
      subtitle: `${_getAllMentionTargetJids().length} members`,
    };
    const filteredParticipants = mq === ''
      ? participants.slice(0, 8)
      : participants.filter(p => p.name.toLowerCase().includes(mq) || p.id.includes(mq)).slice(0, 8);
    const filtered = (!mq || 'all'.startsWith(mq) || 'everyone'.startsWith(mq) || 'here'.startsWith(mq))
      ? [allOption, ...filteredParticipants].slice(0, 9)
      : filteredParticipants;
    _showMentionDropdown(inp, filtered);
    _hideEmojiQueryDropdown();
  } else {
    _hideMentionDropdown();
    // :emoji: inline autocomplete
    const eq = _getEmojiQuery(inp);
    if (eq && eq.query.length >= 2) {
      const matches = [..._EMOJI_MAP.entries()].filter(([k]) => k.startsWith(eq.query)).slice(0, 16);
      _showEmojiQueryDropdown(inp, matches);
    } else {
      _hideEmojiQueryDropdown();
    }
  }

  if (typingTimeout) {
    clearTimeout(typingTimeout);
  }
  typingTimeout = setTimeout(() => {
    sendPresence('paused');
    typingTimeout = null;
  }, 2000);
}



async function subscribePresence(chatId) {
  if (!state.activeSessionId || !chatId || !isActiveSessionConnected()) return;
  try {
    const res = await apiFetch('/api/chats/presence-subscribe', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId }),
    });
    const d = await res.json();
    // Apply stored presence immediately so subtitle isn't blank while waiting for a push
    if (d.success && d.data && chatId === state.activeChatId) {
      _applyStoredPresence(chatId, d.data.presenceStatus, d.data.lastSeen);
    }
  } catch { /* ignore */ }
}

function _applyStoredPresence(chatId, presenceStatus, lastSeen) {
  const subtitleEl = document.getElementById('chatSubtitle');
  const infoPresenceEl = document.getElementById('infoPresence');
  if (!subtitleEl) return;
  // Don't override if already showing something from a live presence.update
  const cached = _presenceCache[chatId];
  let text = '';
  let color = '#8696a0';
  if (presenceStatus === 'available') {
    text = 'online'; color = '#00a884';
  } else if (presenceStatus === 'unavailable' || presenceStatus === 'away') {
    delete _presenceCache[chatId];
    if (chatId === state.activeChatId) {
      const identity = typeof getChatIdentity === 'function' ? getChatIdentity(chatId) : { phone: '' };
      subtitleEl.textContent = identity.phone || '';
      subtitleEl.style.color = '';
      if (infoPresenceEl) infoPresenceEl.style.display = 'none';
    }
    return;
  }
  if (!text) return;
  // Cache it so chat switches don't reset to phone number
  _presenceCache[chatId] = { text, color };
  // Only update DOM if this is still the active chat
  if (chatId !== state.activeChatId) return;
  subtitleEl.textContent = text;
  subtitleEl.style.color = color;
  if (infoPresenceEl) {
    infoPresenceEl.textContent = text;
    infoPresenceEl.style.color = color;
    infoPresenceEl.style.display = '';
  }
}

async function sendPresence(presence) {
  try {
    await apiFetch('/api/chats/presence', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        presence,
      }),
    });
  } catch {
    // ignore presence errors
  }
}


function updateInputEnabled() {
  const input = document.getElementById('messageInput');
  const sendBtn = document.getElementById('btnSendMessage');
  const inputRow = document.querySelector('.message-input-row');
  const notice = document.getElementById('messageComposerNotice');
  if (!input || !sendBtn) return;

  const setComposerNotice = (text, warning = false) => {
    if (!notice) return;
    const hasText = !!text;
    notice.textContent = text || '';
    notice.classList.toggle('d-none', !hasText);
    notice.classList.toggle('is-warning', !!warning);
    notice.style.display = hasText ? 'block' : 'none';
  };

  const showComposer = (visible) => {
    if (inputRow) inputRow.style.display = visible ? '' : 'none';
  };

  const magicRole = String(window.MAGIC_ROLE || state.user?.role || 'viewer').trim().toLowerCase();
  const magicReadOnly = !!window.MAGIC_MODE && !['user', 'participant', 'manager', 'group_operator', 'admin'].includes(magicRole);
  // Read-only magic links cannot compose.
  if (magicReadOnly) {
    input.disabled = true;
    input.placeholder = 'View only';
    sendBtn.disabled = true;
    showComposer(false);
    setComposerNotice('This link is view only.');
    return;
  }

  const isNewsletter = state.activeChatId && state.activeChatId.endsWith('@newsletter');
  const activeChat = (state.chats || []).find((chat) => chat.id === state.activeChatId) || null;
  const myPhone = (state.sessions.find((s) => s.sessionId === state.activeSessionId)?.phoneNumber || '').replace(/\D/g, '');
  const participants = Array.isArray(state.activeChatInfo?.participants) ? state.activeChatInfo.participants : [];
  const iAmAdmin = participants.some((p) => {
    const digits = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(p.jid, p.id, p.phone, p.pn)
      : String(p.jid || p.id || p.phone || p.pn || '').replace(/@.*/, '').replace(/\D/g, '');
    const isAdminFlag = p.isAdmin || p.isSuperAdmin || p.admin === 'admin' || p.admin === 'superadmin';
    return digits && digits === myPhone && isAdminFlag;
  }) || !!activeChat?.viewerIsAdmin;
  const isAnnouncementGroup = !!(
    state.activeChatInfo?.isAnnouncement ||
    state.activeChatInfo?.announce ||
    state.communityMap?.[state.activeChatId || '']?.isAnnouncement ||
    activeChat?.isAnnouncement ||
    activeChat?.announce
  );
  // Don't lock composer if chat info hasn't loaded yet â€” wait for _applyChatInfoData to call us again
  const chatInfoLoaded = state.activeChatInfo !== null;
  // `restrict` controls who can edit group info; it must not hide the composer.
  const lacksGroupPermission = chatInfoLoaded && !!state.activeChatId && state.activeChatId.endsWith('@g.us') && isAnnouncementGroup && !iAmAdmin;
  const keepDisabledComposerVisible = state.activeScreen === 'communities';
  if (isNewsletter) {
    if (input) { input.disabled = true; input.placeholder = 'You cannot send messages to this channel'; }
    if (sendBtn) sendBtn.disabled = true;
    showComposer(false);
    setComposerNotice('Only channel admins can send messages here.');
    return;
  }

  if (lacksGroupPermission) {
    input.disabled = true;
    sendBtn.disabled = true;
    showComposer(keepDisabledComposerVisible);
    input.placeholder = 'Only admins can send messages in this chat';
    setComposerNotice('Only admins can send messages in this chat.');
    return;
  }

  const session = state.sessions.find((s) => s.sessionId === state.activeSessionId);
  const connected = !!session && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(session) : session.isConnected);
  const connectionStatus = session && typeof getSessionConnectionStatus === 'function'
    ? getSessionConnectionStatus(session)
    : String(session?.status || session?.connectionStatus || '').trim().toLowerCase();
  const hasChat = !!state.activeChatId;
  const hasRetainedHistory = !connected && !!session && hasActiveSessionData() && (state.chats || []).length > 0;
  const hasRetainedLoggedOutHistory = hasRetainedHistory && connectionStatus === 'logged_out';

  const shouldEnable = connected && hasChat;
  showComposer(true);
  if (hasRetainedLoggedOutHistory) {
    setComposerNotice('Phone link ended on the device. Scan QR to reconnect. Synced history stays available.');
  } else {
    setComposerNotice('');
  }
  input.disabled = !shouldEnable;
  sendBtn.disabled = !shouldEnable;

  if (!session) {
    input.placeholder = 'Create or select a session first';
  } else if (!connected && hasRetainedLoggedOutHistory) {
    input.placeholder = 'Scan QR to relink this phone. Synced history is still available';
  } else if (!connected) {
    input.placeholder = 'Waiting for connection to send messages';
  } else if (!hasChat) {
    input.placeholder = 'Select a chat to start messaging';
  } else {
    input.placeholder = 'Type a message';
  }

  // Wire up the formatting toolbar once the input element exists
  initComposeFormatBar();
  // Sync mic/send toggle based on current input
  _updateMicSendToggle();
  updateComposeAttachmentOptions();
}

function isActiveComposeGroupChat() {
  const chatId = String(state.activeChatId || '');
  if (!chatId) return false;
  const activeChat = (state.chats || []).find((chat) => chat.id === chatId) || null;
  const activeInfo = state.activeChatInfo?.id === chatId ? state.activeChatInfo : null;
  return !!(activeChat?.isGroup || activeInfo?.isGroup || state.communityMap?.[chatId] || chatId.endsWith('@g.us'));
}

function updateComposeAttachmentOptions() {
  const allowGroupOnly = isActiveComposeGroupChat();
  ['actionSendPoll', 'actionSendEvent'].forEach((id) => {
    const item = document.getElementById(id);
    if (!item) return;
    item.hidden = !allowGroupOnly;
    item.disabled = !allowGroupOnly;
    item.setAttribute('aria-hidden', allowGroupOnly ? 'false' : 'true');
  });
}

// Toggle mic button <-> send button based on whether input has text (WhatsApp-style)
function _updateMicSendToggle() {
  const input = document.getElementById('messageInput');
  const sendBtn = document.getElementById('btnSendMessage');
  const micBtn = document.getElementById('btnMic');
  const modeWrap = document.querySelector('.compose-send-mode');
  if (!input || !sendBtn || !micBtn) return;
  const hasText = input.value.trim().length > 0;
  sendBtn.style.display = hasText ? '' : 'none';
  if (modeWrap) modeWrap.style.display = hasText ? 'flex' : 'none';
  micBtn.style.display = hasText ? 'none' : '';
}

function _createOptimisticMessage(message) {
  return {
    id: 'optimistic_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
    chatId: state.activeChatId,
    fromMe: true,
    timestamp: Date.now(),
    ack: null,
    quotedMessage: null,
    reactions: [],
    ...message,
  };
}

function _snapshotActiveChatPreview() {
  const chat = (state.chats || []).find((c) => c.id === state.activeChatId);
  return chat ? {
    id: chat.id,
    lastMessage: chat.lastMessage,
    lastMessageTimestamp: chat.lastMessageTimestamp,
  } : null;
}

function _applyOptimisticMessage(optimisticMsg) {
  if (!optimisticMsg) return null;
  const previousPreview = _snapshotActiveChatPreview();
  state.messages.unshift(optimisticMsg);
  renderMessages();
  state.chats = (state.chats || []).map((c) =>
    c.id === state.activeChatId
      ? { ...c, lastMessage: { ...optimisticMsg }, lastMessageTimestamp: optimisticMsg.timestamp }
      : c
  );
  renderChats();
  return { optimisticId: optimisticMsg.id, previousPreview };
}

function _rollbackOptimisticMessage(context) {
  if (!context?.optimisticId) return;
  state.messages = (state.messages || []).filter((m) => m.id !== context.optimisticId);
  if (context.previousPreview?.id) {
    state.chats = (state.chats || []).map((c) =>
      c.id === context.previousPreview.id
        ? {
            ...c,
            lastMessage: context.previousPreview.lastMessage,
            lastMessageTimestamp: context.previousPreview.lastMessageTimestamp,
          }
        : c
    );
  }
  renderMessages();
  renderChats();
}

function _scheduleOptimisticRefresh(context, delayMs = 5000) {
  if (!context?.optimisticId) return;
  setTimeout(() => {
    if ((state.messages || []).some((m) => m.id === context.optimisticId)) {
      loadMessages();
    }
  }, delayMs);
}

async function _sendPayloadWithOptimistic(payload, optimisticMessage, options = {}) {
  const {
    overlay = null,
    closeOverlayOnStart = false,
    successToast = '',
    failureMessage = 'Failed to send',
  } = options;
  const context = optimisticMessage ? _applyOptimisticMessage(_createOptimisticMessage(optimisticMessage)) : null;
  if (overlay && closeOverlayOnStart) overlay.remove();
  try {
    const res = await apiFetch('/api/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) {
      _rollbackOptimisticMessage(context);
      showToast(data.message || failureMessage);
      return { success: false, data };
    }
    _scheduleOptimisticRefresh(context);
    if (!context) loadMessages();
    if (successToast) showToast(successToast);
    return { success: true, data };
  } catch (err) {
    _rollbackOptimisticMessage(context);
    showToast(err.message || failureMessage);
    return { success: false, error: err };
  }
}

const _UPLOAD_MIME_BY_EXT = {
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
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg; codecs=opus',
  wav: 'audio/wav',
  flac: 'audio/flac',
};

const _WHATSAPP_NATIVE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/x-m4v',
  'video/3gpp',
  'video/3gpp2',
]);

function _fileExtension(file) {
  const name = String(file?.name || '');
  const match = name.match(/\.([A-Za-z0-9]+)$/);
  return match ? match[1].toLowerCase() : '';
}

function _inferUploadMimeType(file) {
  const raw = String(file?.type || '').trim().toLowerCase();
  if (raw && raw !== 'application/octet-stream') return raw;
  return _UPLOAD_MIME_BY_EXT[_fileExtension(file)] || raw || 'application/octet-stream';
}

function _isNativeWhatsappVideoFile(file) {
  return _WHATSAPP_NATIVE_VIDEO_MIMES.has(_inferUploadMimeType(file).split(';')[0]);
}

function _guessOptimisticMediaType(file, fallbackType = 'document') {
  const mime = _inferUploadMimeType(file).toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return _isNativeWhatsappVideoFile(file) ? 'video' : 'document';
  if (mime.startsWith('audio/')) return file?.ptt ? 'ptt' : 'audio';
  if (mime.includes('sticker') || mime.includes('webp')) return 'sticker';
  return fallbackType;
}

function setComposeSendMode(mode) {
  const normalized = mode === 'schedule' ? 'schedule' : 'instant';
  state.composeSendMode = normalized;
  const modeBtn = document.getElementById('btnSendMode');
  const sendBtn = document.getElementById('btnSendMessage');
  const menu = document.getElementById('sendModeMenu');
  document.querySelectorAll('.compose-send-mode-item[data-send-mode]').forEach((item) => {
    item.classList.toggle('active', item.dataset.sendMode === normalized);
  });
  if (modeBtn) {
    modeBtn.classList.toggle('is-schedule', normalized === 'schedule');
    modeBtn.title = normalized === 'schedule' ? 'Send mode: schedule' : 'Send mode: instant';
  }
  const modeWrap = document.querySelector('.compose-send-mode');
  if (modeWrap) modeWrap.classList.toggle('is-schedule', normalized === 'schedule');
  if (sendBtn) {
    sendBtn.title = normalized === 'schedule' ? 'Schedule message' : 'Send';
    sendBtn.classList.toggle('is-schedule', normalized === 'schedule');
  }
  if (menu) menu.classList.remove('open');
  if (modeBtn) modeBtn.setAttribute('aria-expanded', 'false');
}

function closeComposeSendModeMenu() {
  const menu = document.getElementById('sendModeMenu');
  const modeBtn = document.getElementById('btnSendMode');
  if (menu) menu.classList.remove('open');
  if (modeBtn) modeBtn.setAttribute('aria-expanded', 'false');
}

function initComposeSendModeMenu() {
  const modeBtn = document.getElementById('btnSendMode');
  const menu = document.getElementById('sendModeMenu');
  if (!modeBtn || !menu || modeBtn.dataset.bound === '1') return;
  modeBtn.dataset.bound = '1';
  modeBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = !menu.classList.contains('open');
    menu.classList.toggle('open', open);
    modeBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  menu.addEventListener('click', (event) => {
    event.stopPropagation();
    const item = event.target.closest('.compose-send-mode-item');
    if (!item) return;
    const action = item.dataset.sendModeAction;
    if (action === 'manager') {
      closeComposeSendModeMenu();
      if (typeof openScheduledOverlay === 'function') openScheduledOverlay();
      else if (typeof openToolsGroupOverlay === 'function') openToolsGroupOverlay({ tab: 'scheduled' });
      return;
    }
    setComposeSendMode(item.dataset.sendMode);
  });
  document.addEventListener('click', closeComposeSendModeMenu);
  window.addEventListener('resize', _updateMicSendToggle);
  setComposeSendMode(state.composeSendMode || 'instant');
  _updateMicSendToggle();
}

function _defaultScheduleLocalValue() {
  const next = new Date(Date.now() + 15 * 60 * 1000);
  next.setSeconds(0, 0);
  const pad = (value) => String(value).padStart(2, '0');
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}-${pad(next.getDate())}T${pad(next.getHours())}:${pad(next.getMinutes())}`;
}

function _collectMentionedJids(text) {
  const collected = new Set(_mentionedJids.filter(Boolean));
  const tokens = [...String(text || '').matchAll(/@([^\s@]+)/g)].map((match) => _mentionToken(match[1])).filter(Boolean);
  tokens.forEach((token) => {
    if (['all', 'everyone', 'here'].includes(token)) {
      _getAllMentionTargetJids().forEach((jid) => collected.add(jid));
      return;
    }
    if (/^\+?\d{5,20}$/.test(token)) {
      collected.add(token.replace(/^\+/, '').replace(/\D/g, '') + '@s.whatsapp.net');
      return;
    }
    const participant = _findMentionParticipantByToken(token);
    if (participant?.id) collected.add(participant.id);
  });
  return [...collected];
}

async function openComposeScheduleMessage(text) {
  const message = String(text || '').trim();
  if (!message || !state.activeSessionId || !state.activeChatId) return;
  const replyTo = state.replyToMessage ? state.replyToMessage.id : undefined;
  const mentionedJids = _collectMentionedJids(message);
  openSimpleFormOverlay({
    title: replyTo ? 'Schedule reply' : 'Schedule message',
    submitLabel: 'Schedule',
    fields: [
      { name: 'sendAt', label: 'Send at (local time)', type: 'datetime-local', value: _defaultScheduleLocalValue() },
    ],
    onSubmit: async (values, overlay) => {
      if (!message || !values.sendAt) {
        showToast('Message and send time required');
        return;
      }
      const sendAt = new Date(values.sendAt).getTime();
      if (!Number.isFinite(sendAt) || sendAt <= Date.now()) {
        showToast('Choose a future send time');
        return;
      }
      const response = await apiFetch('/api/messages/schedule', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          chatId: state.activeChatId,
          message,
          sendAt,
          replyTo,
          mentionedJids: mentionedJids.length ? mentionedJids : undefined,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        showToast(data.message || 'Failed to schedule message');
        return;
      }
      const input = document.getElementById('messageInput');
      if (input) {
        input.value = '';
        input.dispatchEvent(new Event('input'));
      }
      _mentionedJids = [];
      state.replyToMessage = null;
      updateReplyPreview();
      sendPresence('paused');
      setComposeSendMode('instant');
      overlay.remove();
      showToast(replyTo ? 'Reply scheduled' : 'Message scheduled');
      if (typeof upsertScheduledMessageInTimeline === 'function') {
        upsertScheduledMessageInTimeline({
          ...(data.data || {}),
          sessionId: state.activeSessionId,
          chatId: state.activeChatId,
          message,
          sendAt,
          replyTo,
          mentionedJids,
          status: 'pending',
        });
      }
    },
  });
}

async function sendMessage() {
  if (window.MAGIC_MODE) return;
  const input = document.getElementById('messageInput');
  const text = input.value.trim();
  if (!text || !state.activeSessionId || !state.activeChatId) return;
  if (state.composeSendMode === 'schedule') {
    openComposeScheduleMessage(text);
    return;
  }
  input.value = '';
  input.dispatchEvent(new Event('input')); // trigger mic/send toggle
  handleTypingInput();
  sendPresence('paused');

  const mentionedJids = _collectMentionedJids(text);

  // Optimistic update: add message immediately so the user sees it without waiting for DB
  const optimisticMsg = {
    text,
    type: 'text',
    mentions: mentionedJids,
    quotedMessage: state.replyToMessage ? {
      id: state.replyToMessage.id,
      type: state.replyToMessage.type || 'text',
      text: state.replyToMessage.text || '',
      caption: state.replyToMessage.caption || '',
      sender: state.replyToMessage.sender || null,
      senderName: state.replyToMessage.senderName || null,
      thumbnail: state.replyToMessage.thumbnail || null,
      mediaUrl: state.replyToMessage.mediaUrl || null,
      filename: state.replyToMessage.filename || null,
    } : null
  };
  const optimisticContext = _applyOptimisticMessage(_createOptimisticMessage(optimisticMsg));

  const replyTo = state.replyToMessage ? state.replyToMessage.id : undefined;
  state.replyToMessage = null;
  updateReplyPreview();

  _mentionedJids = []; // reset for next message

  try {
    const res = await apiFetch('/api/send', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        type: 'text',
        message: text,
        replyTo,
        mentionedJids: mentionedJids.length ? mentionedJids : undefined,
      }),
    });
    const data = await res.json();
    if (data.success) {
      // Replace optimistic message with real one once DB is updated (via WS message.sent event)
      // Fallback: if socket event doesn't fire within 5s, reload messages to clear the optimistic entry
      _scheduleOptimisticRefresh(optimisticContext);
    } else {
      // Rollback optimistic update on failure
      _rollbackOptimisticMessage(optimisticContext);
      setError(data.message || 'Failed to send message');
    }
  } catch (err) {
    _rollbackOptimisticMessage(optimisticContext);
    setError(err.message || 'Failed to send message');
  }
}



function updateReplyPreview() {
  const container = document.getElementById('replyPreview');
  const textEl = document.getElementById('replyPreviewText');
  if (!container || !textEl) return;
  if (!state.replyToMessage) {
    container.classList.add('d-none');
    textEl.innerHTML = '';
    // Remove thumbnail if present
    const oldThumb = container.querySelector('.reply-preview-thumb');
    if (oldThumb) oldThumb.remove();
    return;
  }
  const m = state.replyToMessage;
  const prefix = m.senderName ? `${m.senderName}: ` : m.fromMe ? 'You: ' : '';
  let previewText = m.text || m.caption || '';
  if (!previewText) {
    if (m.type === 'image') previewText = '📷 Photo';
    else if (m.type === 'video') previewText = '🎥 Video';
    else if (m.type === 'video_note') previewText = '📹 Video note';
    else if (m.type === 'audio') previewText = '🎵 Audio';
    else if (m.type === 'ptt') previewText = '🎤 Voice message';
    else if (m.type === 'document') previewText = '📄 ' + (m.filename || 'Document');
    else if (m.type === 'sticker') previewText = '🏷️ Sticker';
    else if (m.type === 'location') previewText = '📍 Location';
    else if (m.type === 'poll') previewText = '📊 ' + (m.content?.question || 'Poll');
    else if (m.type === 'contact') previewText = '👤 ' + (m.content?.displayName || 'Contact');
  }
  textEl.textContent = prefix + previewText;

  // Show/hide thumbnail for image/video/sticker
  const oldThumb = container.querySelector('.reply-preview-thumb');
  if (oldThumb) oldThumb.remove();
  const thumbSrc = m.thumbnail || (m.type === 'sticker' ? m.mediaUrl : null);
  if (thumbSrc && (m.type === 'image' || m.type === 'video' || m.type === 'video_note' || m.type === 'sticker')) {
    const thumb = document.createElement('img');
    thumb.className = 'reply-preview-thumb';
    thumb.src = thumbSrc;
    thumb.style.cssText = 'width:44px;height:44px;object-fit:cover;border-radius:4px;flex-shrink:0;';
    thumb.onerror = () => thumb.remove();
    container.querySelector('.message-reply-preview-cancel')?.before(thumb);
  }

  container.classList.remove('d-none');
}


function getStarStorageKey() {
  return `whatsapi_starred_${state.activeSessionId || 'nosession'}_${
    state.activeChatId || 'nochat'
  }`;
}

function loadStarredMessages() {
  try {
    const raw = localStorage.getItem(getStarStorageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStarredMessages(ids) {
  try {
    localStorage.setItem(getStarStorageKey(), JSON.stringify(ids));
  } catch {
    // ignore storage issues
  }
}

function isMessageStarred(message) {
  if (!message || !message.id) return false;
  const ids = loadStarredMessages();
  return ids.includes(message.id);
}

async function toggleStarMessage(message) {
  if (!message || !message.id) return;
  const ids = loadStarredMessages();
  const idx = ids.indexOf(message.id);
  const star = idx < 0;
  if (star) ids.push(message.id);
  else ids.splice(idx, 1);
  saveStarredMessages(ids);
  if (!state.activeSessionId || !state.activeChatId) return;
  try {
    await apiFetch('/api/chats/star', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        messageId: message.id,
        fromMe: message.fromMe,
        star,
      }),
    });
  } catch {
    // silent â€” local state already updated
  }
}


function _getAllStarredAcrossChats() {
  // Scan localStorage for all whatsapi_starred_{sessionId}_* keys for the active session
  const sid = state.activeSessionId || 'nosession';
  const prefix = `whatsapi_starred_${sid}_`;
  const result = []; // [{chatId, msgId}]
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(prefix)) continue;
    const chatId = key.slice(prefix.length);
    try {
      const ids = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(ids)) ids.forEach(msgId => result.push({ chatId, msgId }));
    } catch {}
  }
  return result;
}

function openStarredMessagesOverlay() {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9000;display:flex;align-items:center;justify-content:center;';

  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:480px;max-width:96vw;max-height:88vh;display:flex;flex-direction:column;overflow:hidden;';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:14px 18px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;';
  hdr.innerHTML = '<span style="font-size:14px;font-weight:600;color:var(--text-1);display:flex;align-items:center;gap:7px;"><i class="bi bi-star-fill" style="color:#f59e0b;"></i> Starred Messages</span>';
  const cb = document.createElement('button');
  cb.type = 'button';
  cb.innerHTML = '<i class="bi bi-x-lg"></i>';
  cb.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:17px;padding:0;';
  cb.onclick = () => overlay.remove();
  hdr.appendChild(cb);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:10px 14px;';
  body.innerHTML = '<div style="text-align:center;padding:24px;color:var(--text-2);font-size:13px;"><i class="bi bi-hourglass-split" style="font-size:20px;"></i><div style="margin-top:8px;">Loading...</div></div>';
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  // Gather starred: current chat first, then all others from localStorage
  const allStarred = _getAllStarredAcrossChats();
  const currentChatStarIds = loadStarredMessages(); // already loaded for active chat
  const currentChatId = state.activeChatId || '';

  // Build messages from current state first (fast)
  const currentStarred = (state.messages || []).filter(m => currentChatStarIds.includes(m.id));

  // Group by chatId for display
  const byChatId = {};
  currentStarred.forEach(m => {
    const cid = m.chatId || currentChatId;
    if (!byChatId[cid]) byChatId[cid] = [];
    byChatId[cid].push(m);
  });

  // Add entries from other chats that are not loaded in state.messages
  allStarred.forEach(({ chatId, msgId }) => {
    if (chatId === currentChatId) return; // already handled
    if (!byChatId[chatId]) byChatId[chatId] = [];
    // Mark as stub â€” will show as placeholder until clicked
    if (!byChatId[chatId].find(x => x.id === msgId)) {
      byChatId[chatId].push({ id: msgId, chatId, _stub: true });
    }
  });

  body.innerHTML = '';
  const chatIds = Object.keys(byChatId);
  if (!chatIds.length) {
    body.innerHTML = '<div style="text-align:center;padding:32px 16px;color:var(--text-2);font-size:13px;"><i class="bi bi-star" style="font-size:28px;opacity:0.4;"></i><div style="margin-top:10px;">No starred messages.<br><span style="font-size:11px;">Long-press any message and tap Star.</span></div></div>';
    return;
  }

  chatIds.forEach(chatId => {
    const msgs = byChatId[chatId];
    const chat = (state.chats || []).find(c => c.id === chatId);
    const chatName = chat
      ? resolveChatDisplayName(chat)
      : (typeof identityFallbackLabel === 'function' ? identityFallbackLabel(chatId) : (chatId.replace(/@.*/, '') || chatId));

    // Chat group header
    const groupHdr = document.createElement('div');
    groupHdr.style.cssText = 'font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:.5px;padding:8px 2px 4px;';
    groupHdr.textContent = chatName;
    body.appendChild(groupHdr);

    msgs.forEach(msg => {
      const row = document.createElement('div');
      row.style.cssText = 'background:var(--bg-0);border-radius:8px;padding:10px 12px;margin-bottom:6px;cursor:pointer;border-left:3px solid #f59e0b;';
      row.onmouseenter = () => { row.style.background = '#111b21'; };
      row.onmouseleave = () => { row.style.background = '#0b141a'; };

      if (msg._stub) {
        row.innerHTML = `<div style="font-size:12px;color:var(--text-2);font-style:italic;">Starred message - click to open chat</div>`;
        row.onclick = () => {
          overlay.remove();
          if (typeof openChatById === 'function') openChatById(chatId);
        };
      } else {
        const ts = msg.timestamp ? formatTime(msg.timestamp) : '';
        const text = msg.text || msg.caption || (msg.type ? `[${msg.type}]` : '');
        const sender = msg.fromMe ? 'You' : (msg.senderName || resolveContactDisplayName(msg.sender || '') || '');
        row.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px;">
            <span style="font-size:12px;color:#00a884;font-weight:500;">${escapeHtml(sender)}</span>
            <span style="font-size:11px;color:var(--text-2);">${escapeHtml(ts)}</span>
          </div>
          <div style="font-size:13px;color:var(--text-1);white-space:pre-wrap;word-break:break-word;max-height:60px;overflow:hidden;">${escapeHtml(text)}</div>`;
        row.onclick = () => {
          overlay.remove();
          if (chatId !== state.activeChatId && typeof openChatById === 'function') openChatById(chatId);
          else scrollToMessage(msg.id);
        };
      }
      body.appendChild(row);
    });
  });
}



function scrollToMessage(msgId) {
  const el = document.querySelector(`[data-msg-id="${msgId}"]`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.style.background = 'rgba(0,168,132,0.15)';
    setTimeout(() => { el.style.background = ''; }, 1500);
  }
}



function openForwardOverlay(message) {
  const existing = document.getElementById('forwardOverlay');
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement('div');
  overlay.id = 'forwardOverlay';
  overlay.className = 'overlay';

  const card = document.createElement('div');
  card.className = 'overlay-card new-chat-card';

  const header = document.createElement('div');
  header.className = 'overlay-header';
  const titleEl = document.createElement('div');
  titleEl.textContent = 'Forward message';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(titleEl);
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'overlay-body new-chat-body';

  const phoneWrap = document.createElement('div');
  phoneWrap.className = 'new-chat-phone-wrap';
  phoneWrap.innerHTML = `
    <div class="new-chat-phone-label">Search chats to forward to</div>
    <div class="new-chat-input-wrap">
      <i class="bi bi-search new-chat-search-icon"></i>
      <input type="text" id="forwardSearch" class="new-chat-input" placeholder="Search by name..." autocomplete="off" />
    </div>`;
  body.appendChild(phoneWrap);

  const listEl = document.createElement('div');
  listEl.className = 'new-chat-contacts';
  body.appendChild(listEl);

  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

  async function doForward(toChatId) {
    try {
      const res = await apiFetch('/api/chats/forward', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          fromChatId: state.activeChatId,
          messageId: message.id,
          toChatId,
        }),
      });
      const data = await res.json();
      overlay.remove();
      if (!data.success) setError(data.message || 'Failed to forward');
      else showToast('Message forwarded');
    } catch (err) {
      setError(err.message || 'Failed to forward');
    }
  }

  function renderForwardList(search) {
    listEl.innerHTML = '';
    const filtered = (state.chats || []).filter((c) => {
      const targetJid = c.jid || (typeof c.id === 'string' ? c.id : '');
      const name = ((typeof resolveChatDisplayName === 'function' ? resolveChatDisplayName(c) : '') || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(targetJid) : '') || (window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(c) : '') || c.pn || c.phone || c.jid || c.id || '').toLowerCase();
      return !search || name.includes(search.toLowerCase());
    });
    if (!filtered.length) {
      listEl.innerHTML = '<div class="new-chat-loading">No chats found</div>';
      return;
    }
    filtered.slice(0, 50).forEach((c) => {
      const targetJid = c.jid || (typeof c.id === 'string' ? c.id : '');
      const name = (typeof resolveChatDisplayName === 'function' ? resolveChatDisplayName(c) : '') || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(targetJid) : '') || (window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(c) : '') || c.pn || c.phone || c.jid || c.id || '?';
      const btn = _makeContactBtn(getInitial(name), name, c.pn || c.phone || targetJid, () => doForward(targetJid));
      listEl.appendChild(btn);
    });
  }

  renderForwardList('');

  const searchInput = document.getElementById('forwardSearch');
  if (searchInput) {
    searchInput.focus();
    searchInput.addEventListener('input', () => renderForwardList(searchInput.value.trim()));
  }
}



async function uploadFileAndSend(file) {
  if (!state.activeSessionId || !state.activeChatId) {
    showToast('Open a chat first');
    return;
  }
  const MAX_FILE_MB = 64;
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    showToast(`File too large (max ${MAX_FILE_MB} MB)`);
    return;
  }
  try {
    // Convert first (base64 payload). This is synchronous-ish work; the progress bar
    // covers the network upload part (XHR upload), since the API expects JSON body.
    const arrayBuffer = await file.arrayBuffer();
    const uint8 = new Uint8Array(arrayBuffer);
    let binary = '';
    for (let i = 0; i < uint8.length; i++) binary += String.fromCharCode(uint8[i]);
    const fileData = btoa(binary);

    const overlayId = 'uploadProgressOverlay';
    const existing = document.getElementById(overlayId);
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.style.cssText =
      'position:fixed;inset:auto 0 24px 0;z-index:9800;display:flex;justify-content:center;pointer-events:none;';
    const panel = document.createElement('div');
    panel.style.cssText =
      'min-width:320px;max-width:92vw;background:#1b2830;border:1px solid var(--bg-3);border-radius:12px;padding:12px 14px;box-shadow:0 10px 30px rgba(0,0,0,0.55);';
    const title = document.createElement('div');
    title.style.cssText = 'font-size:12px;color:var(--text-1);margin-bottom:8px;display:flex;justify-content:space-between;gap:12px;align-items:center;';
    const left = document.createElement('div');
    left.textContent = `Uploading ${file.name}`;
    const right = document.createElement('div');
    right.id = overlayId + '_pct';
    right.style.cssText = 'color:#00a884;font-weight:700;font-variant-numeric:tabular-nums;';
    right.textContent = '0%';
    title.appendChild(left);
    title.appendChild(right);
    const barWrap = document.createElement('div');
    barWrap.style.cssText = 'height:8px;border-radius:999px;background:var(--bg-3);overflow:hidden;';
    const bar = document.createElement('div');
    bar.style.cssText = 'height:100%;width:0%;background:#00a884;transition:width 80ms linear;';
    barWrap.appendChild(bar);
    panel.appendChild(title);
    panel.appendChild(barWrap);

    // View-once toggle for images/videos
    let viewOnce = false;
    const uploadMimeType = _inferUploadMimeType(file);
    const isMedia = uploadMimeType.startsWith('image/') || _isNativeWhatsappVideoFile(file);
    if (isMedia) {
      const voRow = document.createElement('div');
      voRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12px;color:var(--text-2);cursor:pointer;pointer-events:auto;';
      const voCheck = document.createElement('input');
      voCheck.type = 'checkbox';
      voCheck.id = overlayId + '_vo';
      voCheck.style.cssText = 'accent-color:#00a884;width:14px;height:14px;cursor:pointer;';
      voCheck.onchange = () => { viewOnce = voCheck.checked; };
      const voLabel = document.createElement('label');
      voLabel.htmlFor = overlayId + '_vo';
      voLabel.style.cssText = 'cursor:pointer;user-select:none;';
      voLabel.textContent = 'View once';
      voRow.appendChild(voCheck);
      voRow.appendChild(voLabel);
      panel.appendChild(voRow);
    }

    // Send button (shown only for media where user may want to toggle view-once)
    let sendResolve;
    if (isMedia) {
      const sendRow = document.createElement('div');
      sendRow.style.cssText = 'display:flex;gap:8px;margin-top:10px;pointer-events:auto;';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.style.cssText = 'flex:1;background:var(--bg-3);border:none;border-radius:6px;padding:6px;color:var(--text-2);font-size:12px;cursor:pointer;';
      cancelBtn.textContent = 'Cancel';
      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.style.cssText = 'flex:2;background:#00a884;border:none;border-radius:6px;padding:6px;color:#fff;font-size:12px;font-weight:600;cursor:pointer;';
      sendBtn.textContent = 'Send';
      sendRow.appendChild(cancelBtn);
      sendRow.appendChild(sendBtn);
      panel.appendChild(sendRow);
      overlay.appendChild(panel);
      document.body.appendChild(overlay);
      await new Promise((resolve, reject) => {
        sendResolve = resolve;
        sendBtn.onclick = resolve;
        cancelBtn.onclick = () => { overlay.remove(); reject(new Error('Cancelled')); };
      });
      // Remove send row and replace with progress
      sendRow.remove();
    } else {
      overlay.appendChild(panel);
      document.body.appendChild(overlay);
    }

    const apiUrl = '/api/send';
    const loginToken = state?.user?.loginToken;

    const resData = await new Promise((resolve, reject) => {
      const optimisticContext = _applyOptimisticMessage(_createOptimisticMessage({
        type: _guessOptimisticMediaType(file),
        text: file.name,
        filename: file.name,
        mimeType: uploadMimeType,
      }));
      const xhr = new XMLHttpRequest();
      xhr.open('POST', apiUrl, true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (loginToken) {
        xhr.setRequestHeader('X-Session-Token', loginToken);
        xhr.setRequestHeader('X-User-Token', loginToken);
      }

      xhr.upload.onprogress = (e) => {
        if (!e) return;
        const pctEl = document.getElementById(overlayId + '_pct');
        if (!pctEl) return;
        if (e.lengthComputable && e.total > 0) {
          const pct = Math.max(0, Math.min(100, Math.round((e.loaded / e.total) * 100)));
          pctEl.textContent = pct + '%';
          bar.style.width = pct + '%';
        }
      };

      xhr.onerror = () => {
        _rollbackOptimisticMessage(optimisticContext);
        reject(new Error('Network error while uploading file'));
      };

      xhr.onreadystatechange = () => {
        if (xhr.readyState !== 4) return;
        try {
          const json = JSON.parse(xhr.responseText || '{}');
          if (!json.success) _rollbackOptimisticMessage(optimisticContext);
          else _scheduleOptimisticRefresh(optimisticContext);
          resolve(json);
        } catch (err) {
          _rollbackOptimisticMessage(optimisticContext);
          reject(new Error('Failed to parse upload response'));
        }
      };

      const payload = {
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        type: 'file',
        fileData,
        mimeType: uploadMimeType,
        filename: file.name,
        caption: '',
        viewOnce,
      };
      xhr.send(JSON.stringify(payload));
    });

    if (!resData.success) throw new Error(resData.message || 'Send failed');

    bar.style.width = '100%';
    const pctEl = document.getElementById(overlayId + '_pct');
    if (pctEl) pctEl.textContent = '100%';

    setTimeout(() => overlay.remove(), 400);
    showToast(`${file.name} sent`);
  } catch (err) {
    const existing = document.getElementById('uploadProgressOverlay');
    if (existing) existing.remove();
    showToast(`Failed to send file: ${err.message}`);
  }
}



function sendImagePrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  openSimpleFormOverlay({
    title: 'Send image',
    submitLabel: 'Send',
    fields: [
      { name: 'imageFile', label: 'Image file (JPG, PNG, GIF, WebP)', type: 'file', placeholder: '' },
      { name: 'imageUrl', label: 'Or image URL (publicly accessible)', type: 'text', placeholder: 'https://...' },
      { name: 'caption', label: 'Caption (optional)', type: 'text', placeholder: '' },
    ],
    onSubmit: async (values, overlay) => {
      if (!values.imageFile && !values.imageUrl) { showToast('Provide a file or URL'); return; }
      if (values.imageFile) {
        const file = values.imageFile;
        const reader = new FileReader();
        reader.onload = async () => {
          const base64 = reader.result.split(',')[1];
          await _sendPayloadWithOptimistic(
            { sessionId: state.activeSessionId, chatId: state.activeChatId, type: 'file', fileData: base64, mimeType: file.type, filename: file.name, caption: values.caption || '' },
            { type: 'image', text: file.name, caption: values.caption || '', filename: file.name, mimeType: file.type || 'image/*' },
            { overlay, closeOverlayOnStart: true, failureMessage: 'Failed to send image' }
          );
        };
        reader.readAsDataURL(file);
      } else {
        const url = String(values.imageUrl).trim();
        if (!/^https?:\/\//i.test(url)) { showToast('URL must start with http:// or https://'); return; }
        await sendImage(url, values.caption || '');
        overlay.remove();
      }
    },
  });
}

async function sendImage(imageUrl, caption) {
  const result = await _sendPayloadWithOptimistic(
    {
      sessionId: state.activeSessionId,
      chatId: state.activeChatId,
      type: 'image',
      imageUrl,
      caption,
    },
    {
      type: 'image',
      text: caption || 'Photo',
      caption: caption || '',
      mediaUrl: imageUrl,
    },
    { failureMessage: 'Failed to send image' }
  );
  if (!result.success) setError((result.data && result.data.message) || result.error?.message || 'Failed to send image');
}

function sendDocumentPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  const url = prompt('Document URL to send (publicly accessible):');
  if (!url) return;
  const filename = prompt('Filename to show in WhatsApp:');
  if (!filename) return;
  const caption = prompt('Optional caption (press Cancel to skip):') || '';
  sendDocument(url, filename, caption);
}

async function sendDocument(documentUrl, filename, caption) {
  const result = await _sendPayloadWithOptimistic(
    {
      sessionId: state.activeSessionId,
      chatId: state.activeChatId,
      type: 'document',
      documentUrl,
      filename,
      caption,
    },
    {
      type: 'document',
      text: filename || 'Document',
      caption: caption || '',
      filename: filename || 'document',
      mediaUrl: documentUrl,
    },
    { failureMessage: 'Failed to send document' }
  );
  if (!result.success) setError((result.data && result.data.message) || result.error?.message || 'Failed to send document');
}

// Location picker overlay (Leaflet.js)
let _leafletLoaded = false;

async function _ensureLeaflet() {
  if (_leafletLoaded || window.L) { _leafletLoaded = true; return; }
  await new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(link);
    const script = document.createElement('script');
    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    script.onload = () => { _leafletLoaded = true; resolve(); };
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

function sendLocationPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  openLocationPickerOverlay();
}

function openLocationPickerOverlay(initialLat, initialLon) {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:10000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:min(520px,95vw);max-height:90vh;display:flex;flex-direction:column;overflow:hidden;';

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--bg-3);';
  header.innerHTML = '<span style="font-weight:600;color:var(--text-1);font-size:15px;"><i class="bi bi-geo-alt-fill" style="margin-right:6px;"></i>Send Location</span>';
  const closeBtn = document.createElement('button');
  closeBtn.innerHTML = '&times;';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:18px;cursor:pointer;line-height:1;padding:2px 6px;border-radius:4px;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(closeBtn);
  card.appendChild(header);

  // Map container
  const mapDiv = document.createElement('div');
  mapDiv.id = '_locationPickerMap';
  mapDiv.style.cssText = 'width:100%;height:300px;background:var(--bg-0);flex-shrink:0;';
  card.appendChild(mapDiv);

  // Controls
  const ctrl = document.createElement('div');
  ctrl.style.cssText = 'padding:14px 18px;display:flex;flex-direction:column;gap:10px;';

  const coordRow = document.createElement('div');
  coordRow.style.cssText = 'display:flex;gap:8px;';
  const latInp = document.createElement('input');
  latInp.placeholder = 'Latitude';
  latInp.style.cssText = 'flex:1;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:13px;';
  const lonInp = document.createElement('input');
  lonInp.placeholder = 'Longitude';
  lonInp.style.cssText = 'flex:1;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:13px;';
  coordRow.appendChild(latInp); coordRow.appendChild(lonInp);
  ctrl.appendChild(coordRow);

  const nameInp = document.createElement('input');
  nameInp.placeholder = 'Location name (optional, e.g. "Office")';
  nameInp.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:13px;';
  ctrl.appendChild(nameInp);

  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:8px;';
  const useMyLocBtn = document.createElement('button');
  useMyLocBtn.textContent = 'Use My Location';
  useMyLocBtn.style.cssText = 'flex:1;padding:9px;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;color:var(--text-1);font-size:13px;cursor:pointer;';
  const sendBtn = document.createElement('button');
  sendBtn.textContent = 'Send Location';
  sendBtn.style.cssText = 'flex:1;padding:9px;background:#00a884;border:none;border-radius:8px;color:#fff;font-size:13px;font-weight:600;cursor:pointer;';
  btnRow.appendChild(useMyLocBtn); btnRow.appendChild(sendBtn);
  ctrl.appendChild(btnRow);
  card.appendChild(ctrl);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });

  let _map = null, _marker = null;
  let _lat = initialLat || 0, _lon = initialLon || 0;

  function updateCoordInputs(lat, lon) {
    _lat = lat; _lon = lon;
    latInp.value = lat.toFixed(6);
    lonInp.value = lon.toFixed(6);
  }

  function moveMarker(lat, lon) {
    if (!_map) return;
    if (_marker) _marker.setLatLng([lat, lon]);
    else _marker = window.L.marker([lat, lon], { draggable: true }).addTo(_map).on('dragend', e => {
      const p = e.target.getLatLng();
      updateCoordInputs(p.lat, p.lng);
    });
    _map.setView([lat, lon], _map.getZoom() || 14);
    updateCoordInputs(lat, lon);
  }

  _ensureLeaflet().then(() => {
    _map = window.L.map('_locationPickerMap').setView([_lat || 20, _lon || 0], _lat ? 14 : 2);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors', maxZoom: 19,
    }).addTo(_map);
    _map.on('click', e => moveMarker(e.latlng.lat, e.latlng.lng));
    if (_lat || _lon) moveMarker(_lat, _lon);
  }).catch(() => {
    mapDiv.innerHTML = '<div style="color:var(--text-2);text-align:center;padding:40px 0;">Map failed to load. Enter coordinates manually.</div>';
  });

  useMyLocBtn.onclick = () => {
    if (!navigator.geolocation) { setError('Geolocation not supported'); return; }
    useMyLocBtn.textContent = 'Getting location...';
    navigator.geolocation.getCurrentPosition(pos => {
      moveMarker(pos.coords.latitude, pos.coords.longitude);
      useMyLocBtn.textContent = 'Use My Location';
    }, () => {
      useMyLocBtn.textContent = 'Use My Location';
      setError('Could not get your location');
    });
  };

  [latInp, lonInp].forEach(inp => inp.addEventListener('change', () => {
    const lat = parseFloat(latInp.value), lon = parseFloat(lonInp.value);
    if (!isNaN(lat) && !isNaN(lon)) moveMarker(lat, lon);
  }));

  sendBtn.onclick = () => {
    const lat = parseFloat(latInp.value), lon = parseFloat(lonInp.value);
    if (isNaN(lat) || isNaN(lon)) { setError('Please pick or enter a valid location'); return; }
    overlay.remove();
    sendLocation(lat, lon, nameInp.value.trim());
  };

  // Resize map after DOM settles
  setTimeout(() => { if (_map) _map.invalidateSize(); }, 200);
}

async function sendLocation(latitude, longitude, name) {
  const result = await _sendPayloadWithOptimistic(
    {
      sessionId: state.activeSessionId,
      chatId: state.activeChatId,
      type: 'location',
      latitude,
      longitude,
      name,
    },
    {
      type: 'location',
      text: name || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
      content: { latitude, longitude, name },
    },
    { failureMessage: 'Failed to send location' }
  );
  if (!result.success) setError((result.data && result.data.message) || result.error?.message || 'Failed to send location');
}

function sendPollPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  if (!isActiveComposeGroupChat()) { showToast('Polls are available in groups only'); return; }
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:380px;max-width:96vw;overflow:hidden;';
  card.innerHTML = `
    <div style="padding:16px 20px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;">
      <span style="font-size:15px;font-weight:600;color:var(--text-1)"><i class="bi bi-bar-chart-fill" style="margin-right:6px;"></i>Create Poll</span>
      <button id="pollOverlayClose" style="background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;"><i class="bi bi-x-lg"></i></button>
    </div>
    <div style="padding:16px 20px;display:flex;flex-direction:column;gap:10px;">
      <input id="pollQuestion" placeholder="Question..." style="background:var(--bg-3);border:none;outline:none;border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:14px;width:100%;" />
      <div id="pollOptions" style="display:flex;flex-direction:column;gap:6px;"></div>
      <button id="pollAddOption" type="button" style="background:transparent;border:1px dashed #3b4a54;border-radius:8px;padding:7px;color:var(--text-2);font-size:12px;cursor:pointer;">+ Add option</button>
      <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-2);cursor:pointer;">
        <input type="checkbox" id="pollMultiSelect" style="accent-color:#00a884;" /> Allow multiple answers
      </label>
      <button id="pollSendBtn" type="button" style="background:#00a884;border:none;border-radius:8px;padding:10px;color:#fff;font-size:14px;font-weight:600;cursor:pointer;width:100%;">Send Poll</button>
    </div>
  `;
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  card.querySelector('#pollOverlayClose').onclick = () => overlay.remove();

  const optionsDiv = card.querySelector('#pollOptions');
  const addOption = (val = '') => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;align-items:center;';
    const inp = document.createElement('input');
    inp.placeholder = `Option ${optionsDiv.children.length + 1}`;
    inp.value = val;
    inp.style.cssText = 'flex:1;background:var(--bg-3);border:none;outline:none;border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:13px;';
    const del = document.createElement('button');
    del.type = 'button'; del.textContent = '×';
    del.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:14px;';
    del.onclick = () => { if (optionsDiv.children.length > 2) row.remove(); };
    row.appendChild(inp); row.appendChild(del);
    optionsDiv.appendChild(row);
  };
  addOption(); addOption(); // start with 2 options

  card.querySelector('#pollAddOption').onclick = () => {
    if (optionsDiv.children.length < 12) addOption();
  };

  card.querySelector('#pollSendBtn').onclick = async () => {
    const question = card.querySelector('#pollQuestion').value.trim();
    const options = [...optionsDiv.querySelectorAll('input')].map(i => i.value.trim()).filter(Boolean);
    const multiSelect = card.querySelector('#pollMultiSelect').checked;
    if (!question || options.length < 2) { showToast('Question and at least 2 options required'); return; }
    if (options.length > 12) { showToast('Maximum 12 poll options allowed'); return; }
    try {
      await _sendPayloadWithOptimistic(
        { sessionId: state.activeSessionId, chatId: state.activeChatId, type: 'poll', question, options, selectableCount: multiSelect ? options.length : 1 },
        { type: 'poll', text: question, content: { name: question, values: options } },
        { overlay, closeOverlayOnStart: true, failureMessage: 'Failed to send poll' }
      );
    } catch { showToast('Failed to send poll'); }
  };
}

async function sendVcfFile(file) {
  if (!state.activeSessionId || !state.activeChatId) { showToast('Open a chat first'); return; }
  try {
    const reader = new FileReader();
    reader.onload = async () => {
      const base64 = reader.result.split(',')[1];
      try {
        const result = await _sendPayloadWithOptimistic(
          { sessionId: state.activeSessionId, chatId: state.activeChatId, type: 'file', fileData: base64, mimeType: 'text/vcard', filename: file.name },
          { type: 'document', text: file.name, filename: file.name, mimeType: 'text/vcard' },
          { successToast: 'VCF sent!', failureMessage: 'Failed to send VCF' }
        );
        if (!result.success) showToast((result.data && result.data.message) || result.error?.message || 'Failed to send VCF');
      } catch (e) { showToast('Failed: ' + e.message); }
    };
    reader.readAsDataURL(file);
  } catch (e) { showToast('Failed: ' + e.message); }
}

function sendContactPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  openContactSharePicker();
}

const CONTACT_SHARE_PAGE_SIZE = 50;

function _normalizeShareContact(raw) {
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(raw?.phone, raw?.pn, raw?.phoneNumber, raw?.pnJid, raw?.jid, raw?.id)
    : String(raw?.phone || raw?.pn || raw?.phoneNumber || raw?.jid || raw?.id || '').replace(/@.*/, '').replace(/\D/g, '');
  const phoneDigits = String(phone || '').replace(/\D/g, '');
  if (!phoneDigits) return null;
  const jid = `${phoneDigits}@s.whatsapp.net`;
  const apiName = window.WhatsApiIdentity?.pickDisplayName
    ? window.WhatsApiIdentity.pickDisplayName(raw)
    : (raw?.displayName || raw?.display_name || raw?.name || raw?.verifiedName || raw?.shortName || raw?.pushName || '');
  const resolvedName = typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(jid) : '';
  const name = String(apiName || resolvedName || phoneDigits).trim();
  return {
    id: jid,
    jid,
    phone: phoneDigits,
    name,
    avatarUrl: raw?.profilePicture || raw?.profilePicUrl || raw?.pictureUrl || null,
    raw,
  };
}

function _renderContactShareSelectedBar(selected, selectedList, sendBtn) {
  const values = [...selected.values()];
  selectedList.innerHTML = '';
  values.forEach((contact) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'contact-share-chip';
    chip.innerHTML = `
      <span class="contact-share-chip-avatar">${escapeHtml(getInitial(contact.name))}</span>
      <span class="contact-share-chip-name">${escapeHtml(contact.name)}</span>
      <i class="bi bi-x"></i>`;
    chip.onclick = () => {
      selected.delete(contact.id);
      document.querySelectorAll('[data-share-contact-id]').forEach((row) => {
        if (row.dataset.shareContactId !== contact.id) return;
        row.classList.remove('is-selected');
        row.querySelector('.contact-share-check i')?.classList.replace('bi-check-circle-fill', 'bi-circle');
      });
      _renderContactShareSelectedBar(selected, selectedList, sendBtn);
    };
    selectedList.appendChild(chip);
  });
  sendBtn.disabled = values.length === 0;
  sendBtn.title = values.length ? `Send ${values.length} contact${values.length === 1 ? '' : 's'}` : 'Select contacts';
}

function _renderContactShareRow(contact, listEl, selected, selectedList, sendBtn) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'new-chat-contact contact-share-row';
  row.dataset.shareContactId = contact.id;
  const checked = selected.has(contact.id);
  if (checked) row.classList.add('is-selected');
  row.innerHTML = `
    <div class="new-chat-contact-avatar contact-share-avatar">${escapeHtml(getInitial(contact.name))}</div>
    <div class="new-chat-contact-info">
      <div class="new-chat-contact-name">${escapeHtml(contact.name)}</div>
      <div class="new-chat-contact-phone">${escapeHtml(contact.phone)}</div>
    </div>
    <span class="contact-share-check"><i class="bi ${checked ? 'bi-check-circle-fill' : 'bi-circle'}"></i></span>`;
  const avatar = row.querySelector('.contact-share-avatar');
  if (avatar && typeof populateAvatarElement === 'function') {
    populateAvatarElement(avatar, {
      displayName: contact.name,
      pictureUrl: contact.avatarUrl,
      target: contact.jid,
      type: 'preview',
    });
  }
  row.onclick = () => {
    if (selected.has(contact.id)) selected.delete(contact.id);
    else selected.set(contact.id, contact);
    row.classList.toggle('is-selected', selected.has(contact.id));
    const icon = row.querySelector('.contact-share-check i');
    if (icon) {
      icon.className = `bi ${selected.has(contact.id) ? 'bi-check-circle-fill' : 'bi-circle'}`;
    }
    _renderContactShareSelectedBar(selected, selectedList, sendBtn);
  };
  listEl.appendChild(row);
}

function openContactSharePicker() {
  const existing = document.getElementById('contactShareOverlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'contactShareOverlay';
  overlay.className = 'overlay contact-share-overlay';
  const card = document.createElement('div');
  card.className = 'overlay-card new-chat-card contact-share-card';

  const header = document.createElement('div');
  header.className = 'overlay-header';
  header.innerHTML = '<span>Send contact</span>';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.type = 'button';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'overlay-body new-chat-body contact-share-body';
  const searchWrap = document.createElement('div');
  searchWrap.className = 'new-chat-phone-wrap';
  searchWrap.innerHTML = `
    <div class="new-chat-input-wrap">
      <i class="bi bi-search new-chat-search-icon"></i>
      <input type="text" id="contactShareSearch" class="new-chat-input" placeholder="Search name or number" autocomplete="off" />
    </div>`;
  const listEl = document.createElement('div');
  listEl.className = 'new-chat-contacts contact-share-list';

  const footer = document.createElement('div');
  footer.className = 'contact-share-footer';
  const selectedList = document.createElement('div');
  selectedList.className = 'contact-share-selected';
  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'contact-share-send';
  sendBtn.disabled = true;
  sendBtn.innerHTML = '<i class="bi bi-send-fill"></i>';
  footer.appendChild(selectedList);
  footer.appendChild(sendBtn);

  body.appendChild(searchWrap);
  body.appendChild(listEl);
  body.appendChild(footer);
  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const selected = new Map();
  const paging = { search: '', offset: 0, hasMore: false, loading: false, token: 0 };

  async function loadContacts({ reset = false } = {}) {
    if (paging.loading && !reset) return;
    if (reset) {
      paging.offset = 0;
      paging.hasMore = false;
      paging.token += 1;
      listEl.innerHTML = '<div class="new-chat-loading">Loading contacts...</div>';
    }
    const token = paging.token;
    const offset = paging.offset;
    paging.loading = true;
    listEl.querySelector('[data-contact-share-sentinel="1"]')?.remove();
    try {
      const res = await apiFetch('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          search: paging.search,
          contactType: 'saved',
          limit: CONTACT_SHARE_PAGE_SIZE,
          offset,
        }),
      });
      const data = await res.json();
      if (token !== paging.token) return;
      if (reset) listEl.innerHTML = '';
      const contacts = (data.data?.contacts || []).map(_normalizeShareContact).filter(Boolean);
      paging.offset = Number(data.data?.offset ?? offset) + (data.data?.contacts || []).length;
      paging.hasMore = !!data.data?.hasMore;
      if (!data.success || (!contacts.length && reset)) {
        const empty = document.createElement('div');
        empty.className = 'new-chat-loading';
        empty.textContent = paging.search ? 'No contacts found' : 'No contacts';
        listEl.appendChild(empty);
        return;
      }
      contacts.forEach((contact) => _renderContactShareRow(contact, listEl, selected, selectedList, sendBtn));
      if (paging.hasMore) {
        const sentinel = document.createElement('div');
        sentinel.className = 'new-chat-loading';
        sentinel.dataset.contactShareSentinel = '1';
        sentinel.textContent = 'Loading more...';
        listEl.appendChild(sentinel);
      }
    } catch (err) {
      if (reset) listEl.innerHTML = '';
      const errorEl = document.createElement('div');
      errorEl.className = 'new-chat-loading';
      errorEl.style.color = '#ef4444';
      errorEl.textContent = 'Failed: ' + err.message;
      listEl.appendChild(errorEl);
    } finally {
      if (token === paging.token) paging.loading = false;
    }
  }

  sendBtn.onclick = async () => {
    const contacts = [...selected.values()];
    if (!contacts.length) return;
    sendBtn.disabled = true;
    try {
      const title = contacts.length === 1 ? contacts[0].name : `${contacts.length} contacts`;
      const result = await _sendPayloadWithOptimistic(
        {
          sessionId: state.activeSessionId,
          chatId: state.activeChatId,
          type: 'contacts',
          contacts: contacts.map((contact) => ({
            displayName: contact.name,
            phoneNumber: contact.phone,
          })),
        },
        {
          type: 'contact',
          text: title,
          content: {
            displayName: title,
            contacts: contacts.map((contact) => ({ displayName: contact.name, phoneNumber: contact.phone })),
          },
        },
        { overlay, closeOverlayOnStart: true, failureMessage: 'Failed to send contact' }
      );
      if (!result.success) sendBtn.disabled = false;
    } catch {
      sendBtn.disabled = false;
      showToast('Failed to send contact');
    }
  };

  const searchInput = searchWrap.querySelector('#contactShareSearch');
  let debounceTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      paging.search = searchInput.value.trim();
      loadContacts({ reset: true });
    }, 250);
  });
  listEl.addEventListener('scroll', () => {
    if (!paging.hasMore || paging.loading) return;
    if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 120) {
      loadContacts({ reset: false });
    }
  });
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
  _renderContactShareSelectedBar(selected, selectedList, sendBtn);
  loadContacts({ reset: true });
  setTimeout(() => searchInput.focus(), 50);
}


function sendVideoPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  openSimpleFormOverlay({
    title: 'Send video',
    submitLabel: 'Send',
    fields: [
      { name: 'videoFile', label: 'Video file', type: 'file', accept: 'video/*,.mp4,.m4v,.mov,.3gp,.3g2,.webm,.mkv,.avi,.wmv,.flv,.mpg,.mpeg,.ts', placeholder: '' },
      { name: 'videoUrl', label: 'Or video URL (publicly accessible)', type: 'text', placeholder: 'https://...' },
      { name: 'caption', label: 'Caption (optional)', type: 'text', placeholder: '' },
    ],
    onSubmit: async (values, overlay) => {
      if (!values.videoFile && !values.videoUrl) { showToast('Provide a file or URL'); return; }
      if (values.videoFile) {
        const file = values.videoFile;
        const reader = new FileReader();
        reader.onload = async () => {
          const base64 = reader.result.split(',')[1];
          await _sendPayloadWithOptimistic(
            { sessionId: state.activeSessionId, chatId: state.activeChatId, type: 'file', fileData: base64, mimeType: _inferUploadMimeType(file), filename: file.name, caption: values.caption || '' },
            { type: _guessOptimisticMediaType(file), text: values.caption || file.name, caption: values.caption || '', filename: file.name, mimeType: _inferUploadMimeType(file) },
            { overlay, closeOverlayOnStart: true, failureMessage: 'Failed to send video' }
          );
        };
        reader.readAsDataURL(file);
      } else {
        const url = String(values.videoUrl).trim();
        if (!/^https?:\/\//i.test(url)) { showToast('URL must start with http:// or https://'); return; }
        await sendVideo(url, values.caption || '');
        overlay.remove();
      }
    },
  });
}

async function sendVideo(videoUrl, caption) {
  const result = await _sendPayloadWithOptimistic(
    { sessionId: state.activeSessionId, chatId: state.activeChatId, type: 'video', videoUrl, caption },
    { type: 'video', text: caption || 'Video', caption: caption || '', mediaUrl: videoUrl },
    { failureMessage: 'Failed to send video' }
  );
  if (!result.success) setError((result.data && result.data.message) || result.error?.message || 'Failed to send video');
}

function sendStickerPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  openSimpleFormOverlay({
    title: 'Send sticker',
    submitLabel: 'Send',
    fields: [
      { name: 'stickerUrl', label: 'Sticker URL (WebP image)', type: 'text', placeholder: 'https://...' },
    ],
    onSubmit: async (values, overlay) => {
      if (!values.stickerUrl) { showToast('Sticker URL is required'); return; }
      const url = String(values.stickerUrl).trim();
      if (!/^https?:\/\//i.test(url)) { showToast('Sticker URL must start with http:// or https://'); return; }
      await sendSticker(url);
      overlay.remove();
    },
  });
}

async function sendSticker(stickerUrl) {
  const result = await _sendPayloadWithOptimistic(
    { sessionId: state.activeSessionId, chatId: state.activeChatId, type: 'sticker', stickerUrl },
    { type: 'sticker', text: 'Sticker', mediaUrl: stickerUrl },
    { failureMessage: 'Failed to send sticker' }
  );
  if (!result.success) setError((result.data && result.data.message) || result.error?.message || 'Failed to send sticker');
}

async function sendStickerFile(file) {
  if (!state.activeSessionId || !state.activeChatId) { showToast('Open a chat first'); return; }
  if (!file) return;
  const MAX_STICKER_MB = 8;
  if (file.size > MAX_STICKER_MB * 1024 * 1024) {
    showToast(`Sticker image must be ${MAX_STICKER_MB} MB or smaller`);
    return;
  }
  try {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64 = String(reader.result || '').split(',')[1] || '';
        const result = await _sendPayloadWithOptimistic(
          {
            sessionId: state.activeSessionId,
            chatId: state.activeChatId,
            type: 'sticker',
            fileData: base64,
            mimeType: _inferUploadMimeType(file),
            filename: file.name,
          },
          { type: 'sticker', text: 'Sticker', filename: file.name, mimeType: 'image/webp' },
          { successToast: 'Sticker sent', failureMessage: 'Failed to send sticker' }
        );
        if (!result.success) showToast((result.data && result.data.message) || result.error?.message || 'Failed to send sticker');
      } catch (e) {
        showToast('Failed: ' + e.message);
      }
    };
    reader.readAsDataURL(file);
  } catch (e) {
    showToast('Failed: ' + e.message);
  }
}

function openCreateEventOverlay() {
  if (!state.activeSessionId || !state.activeChatId) return;
  if (!isActiveComposeGroupChat()) { showToast('Events are available in groups only'); return; }
  const existing = document.getElementById('createEventOverlay');
  if (existing) { existing.remove(); return; }

  const now = new Date();
  const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  const overlay = document.createElement('div');
  overlay.id = 'createEventOverlay';
  overlay.className = 'overlay';
  const card = document.createElement('div');
  card.className = 'overlay-card';
  card.style.maxWidth = '480px';

  const header = document.createElement('div');
  header.className = 'overlay-header';
  header.innerHTML = '<span><i class="bi bi-calendar-event me-2"></i>Event</span>';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.style.cssText = 'padding:16px;display:flex;flex-direction:column;gap:12px;';
  // Default end time = start + 1 hour
  const end = new Date(now.getTime() + 3600000);
  const endIso = new Date(end.getTime() - end.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

  body.innerHTML = `
    <div>
      <label style="font-size:12px;color:var(--text-2);margin-bottom:4px;display:block;">Title *</label>
      <input id="evtTitle" type="text" placeholder="Add title" style="width:100%;background:var(--bg-3);border:none;border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:14px;outline:none;">
    </div>
    <div style="display:flex;gap:8px;">
      <div style="flex:1;">
        <label style="font-size:12px;color:var(--text-2);margin-bottom:4px;display:block;">Start *</label>
        <input id="evtDateTime" type="datetime-local" value="${localIso}" style="width:100%;background:var(--bg-3);border:none;border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:13px;outline:none;">
      </div>
      <div style="flex:1;">
        <label style="font-size:12px;color:var(--text-2);margin-bottom:4px;display:block;">End</label>
        <input id="evtEndDateTime" type="datetime-local" value="${endIso}" style="width:100%;background:var(--bg-3);border:none;border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:13px;outline:none;">
      </div>
    </div>
    <div>
      <label style="font-size:12px;color:var(--text-2);margin-bottom:4px;display:block;">Call</label>
      <select id="evtCallType" style="width:100%;background:var(--bg-3);border:none;border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:14px;outline:none;">
        <option value="">None</option>
        <option value="audio">Audio call</option>
        <option value="video">Video call</option>
      </select>
    </div>
    <div>
      <label style="font-size:12px;color:var(--text-2);margin-bottom:4px;display:block;">Description</label>
      <textarea id="evtDesc" rows="3" placeholder="Add description" style="width:100%;background:var(--bg-3);border:none;border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:14px;outline:none;resize:vertical;"></textarea>
    </div>
    <button id="evtSendBtn" type="button" style="background:#00a884;border:none;color:#fff;border-radius:8px;padding:10px;font-size:14px;font-weight:600;cursor:pointer;"><i class="bi bi-calendar-check me-2"></i>Send</button>
  `;

  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  setTimeout(() => body.querySelector('#evtTitle')?.focus(), 50);

  body.querySelector('#evtSendBtn').onclick = async () => {
    const title = body.querySelector('#evtTitle').value.trim();
    const dt = body.querySelector('#evtDateTime').value;
    const dtEnd = body.querySelector('#evtEndDateTime').value;
    const callType = body.querySelector('#evtCallType').value.trim();
    const desc = body.querySelector('#evtDesc').value.trim();
    if (!title || !dt) { showToast('Title and start date/time are required'); return; }

    try {
      await _sendPayloadWithOptimistic(
        {
          sessionId: state.activeSessionId,
          chatId: state.activeChatId,
          type: 'event',
          name: title,
          startDate: dt,
          endDate: dtEnd || undefined,
          description: desc || undefined,
          callType: callType || undefined,
        },
        {
          type: 'event',
          text: title,
          content: {
            name: title,
            description: desc || undefined,
            startTime: dt,
            endTime: dtEnd || undefined,
            isScheduleCall: !!callType,
          },
        },
        { overlay, closeOverlayOnStart: true, failureMessage: 'Failed to send event' }
      );
    } catch { showToast('Failed to send event'); }
  };
}

// =============================================================
// Voice note recording (MediaRecorder -> PTT send)


let _vnRecorder = null;
let _vnChunks = [];
let _vnTimerInterval = null;
let _vnOverlay = null;

function startVoiceNote() {
  if (!state.activeSessionId || !state.activeChatId) { showToast('Open a chat first'); return; }
  if (_vnRecorder) return; // already recording

  if (!navigator.mediaDevices?.getUserMedia) { showToast('Microphone not supported in this browser'); return; }

  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    _vnChunks = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    _vnRecorder = new MediaRecorder(stream, { mimeType });
    _vnRecorder.ondataavailable = e => { if (e.data.size > 0) _vnChunks.push(e.data); };
    _vnRecorder.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(_vnChunks, { type: mimeType });
      _vnChunks = [];
      _sendVoiceNote(blob, mimeType);
    };
    _vnRecorder.start(250);
    sendPresence('recording').catch(() => {});

    // Build recording overlay
    _vnOverlay = document.createElement('div');
    _vnOverlay.style.cssText = 'position:fixed;bottom:80px;left:50%;transform:translateX(-50%);z-index:9100;background:var(--bg-2);border-radius:28px;padding:10px 20px;display:flex;align-items:center;gap:14px;box-shadow:0 4px 20px rgba(0,0,0,0.5);min-width:260px;';
    let secs = 0;
    const timeEl = document.createElement('span');
    timeEl.style.cssText = 'color:var(--text-1);font-size:14px;font-variant-numeric:tabular-nums;min-width:48px;';
    timeEl.textContent = '0:00';
    const dot = document.createElement('span');
    dot.style.cssText = 'width:10px;height:10px;border-radius:50%;background:#ef4444;animation:vnPulse .8s ease-in-out infinite;flex-shrink:0;';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:22px;cursor:pointer;padding:0;line-height:1;margin-left:auto;';
    cancelBtn.innerHTML = '&times;';
    cancelBtn.onclick = () => { _vnRecorder?.stop(); clearInterval(_vnTimerInterval); _vnOverlay?.remove(); _vnOverlay = null; _vnRecorder = null; _vnChunks = []; sendPresence('paused').catch(() => {}); };
    const sendBtn = document.createElement('button');
    sendBtn.type = 'button';
    sendBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:50%;width:36px;height:36px;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;';
    sendBtn.innerHTML = '<i class="bi bi-send-fill"></i>';
    sendBtn.onclick = () => { _vnRecorder?.stop(); clearInterval(_vnTimerInterval); _vnOverlay?.remove(); _vnOverlay = null; sendPresence('paused').catch(() => {}); };
    _vnOverlay.appendChild(dot);
    _vnOverlay.appendChild(timeEl);
    _vnOverlay.appendChild(cancelBtn);
    _vnOverlay.appendChild(sendBtn);
    document.body.appendChild(_vnOverlay);

    _vnTimerInterval = setInterval(() => {
      secs++;
      timeEl.textContent = Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
      if (secs >= 120) { sendBtn.click(); } // auto-stop at 2 min
    }, 1000);

    // Update mic button
    const micBtn = document.getElementById('btnMic');
    if (micBtn) micBtn.innerHTML = '<i class="bi bi-stop-fill" style="color:#ef4444;"></i>';
  }).catch((err) => {
    // Permission / device errors can happen before MediaRecorder starts.
    _vnRecorder = null;
    _vnChunks = [];
    if (_vnTimerInterval) clearInterval(_vnTimerInterval);
    _vnTimerInterval = null;
    if (_vnOverlay) {
      _vnOverlay.remove();
      _vnOverlay = null;
    }

    const micBtn = document.getElementById('btnMic');
    if (micBtn) micBtn.innerHTML = '<i class="bi bi-mic-fill"></i>';

    const name = err && err.name;
    if (name === 'NotAllowedError') {
      showToast('Microphone access denied');
    } else if (name === 'NotFoundError') {
      showToast('No microphone found');
    } else {
      showToast('Mic error: ' + (err && (err.message || String(err))));
    }
  });
}

async function _sendVoiceNote(blob, mimeType) {
  const micBtn = document.getElementById('btnMic');
  if (micBtn) micBtn.innerHTML = '<i class="bi bi-mic"></i>';
  _vnRecorder = null;
  if (blob.size < 500) { showToast('Recording too short'); return; }
  showToast('Sending voice note...');
  try {
    const ext = mimeType.includes('ogg') ? 'ogg' : 'webm';
    const arrayBuffer = await blob.arrayBuffer();
    const uint8 = new Uint8Array(arrayBuffer);
    let binary = '';
    for (let i = 0; i < uint8.length; i++) binary += String.fromCharCode(uint8[i]);
    const fileData = btoa(binary);
    const filename = `voice_${Date.now()}.${ext}`;
    const result = await _sendPayloadWithOptimistic(
      {
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        type: 'file',
        fileData,
        mimeType: mimeType || 'audio/webm',
        filename,
        ptt: true,
      },
      {
        type: 'ptt',
        text: filename,
        filename,
        mimeType: mimeType || 'audio/webm',
      },
      { successToast: 'Voice note sent', failureMessage: 'Failed to send voice note' }
    );
    if (!result.success) showToast('Failed: ' + ((result.data && result.data.message) || result.error?.message || 'Error'));
  } catch (e) { showToast('Error: ' + e.message); }
}

// =============================================================
// Reaction picker
// =============================================================



// GIF Search Overlay
// Uses Tenor v2 API (public demo key - set TENOR_API_KEY env var for production)
const _TENOR_API_KEY = window._tenorApiKey || 'AIzaSyAyimkuYQYF_FXVALexPzHeEVXbgmDa2GU';
const _TENOR_BASE = 'https://tenor.googleapis.com/v2';
let _gifSearchTerm = '';
let _gifNextPos = '';
let _gifLoading = false;

async function openGifSearchOverlay() {
  if (!state.activeSessionId || !state.activeChatId) return;
  const existing = document.getElementById('gifSearchOverlay');
  if (existing) { existing.remove(); return; }

  const bd = document.createElement('div');
  bd.id = 'gifSearchOverlay';
  bd.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:9100;display:flex;align-items:flex-end;justify-content:center;';

  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:16px 16px 0 0;width:100%;max-width:560px;height:70vh;display:flex;flex-direction:column;overflow:hidden;';

  // Header
  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:12px 14px 8px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  const hdrRow = document.createElement('div');
  hdrRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:8px;';
  const hdrTitle = document.createElement('div');
  hdrTitle.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);flex:1;';
  hdrTitle.textContent = 'GIF';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button'; closeBtn.innerHTML = '&times;';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:22px;cursor:pointer;line-height:1;';
  closeBtn.onclick = () => bd.remove();
  hdrRow.appendChild(hdrTitle); hdrRow.appendChild(closeBtn);

  const searchRow = document.createElement('div');
  searchRow.style.cssText = 'display:flex;gap:8px;align-items:center;';
  const searchInp = document.createElement('input');
  searchInp.type = 'text'; searchInp.placeholder = 'Search GIFs...';
  searchInp.style.cssText = 'flex:1;background:var(--bg-3);border:none;border-radius:8px;padding:7px 12px;color:var(--text-1);font-size:13px;outline:none;';
  const searchBtn = document.createElement('button');
  searchBtn.type = 'button'; searchBtn.innerHTML = '<i class="bi bi-search"></i>';
  searchBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:8px;padding:7px 12px;cursor:pointer;font-size:14px;flex-shrink:0;';
  searchRow.appendChild(searchInp); searchRow.appendChild(searchBtn);
  hdr.appendChild(hdrRow); hdr.appendChild(searchRow);

  // Grid
  const grid = document.createElement('div');
  grid.style.cssText = 'flex:1;overflow-y:auto;display:grid;grid-template-columns:repeat(3,1fr);gap:2px;padding:4px;content-visibility:auto;';

  // Load more sentinel
  const sentinel = document.createElement('div');
  sentinel.style.cssText = 'grid-column:1/-1;height:40px;display:flex;align-items:center;justify-content:center;color:var(--text-2);font-size:12px;';

  card.appendChild(hdr); card.appendChild(grid); card.appendChild(sentinel);
  bd.appendChild(card);
  bd.onclick = (e) => { if (e.target === bd) bd.remove(); };
  document.body.appendChild(bd);

  async function fetchGifs(term, next = '') {
    if (_gifLoading) return;
    _gifLoading = true;
    sentinel.textContent = 'Loading...';
    try {
      const isSearch = term.trim().length > 0;
      const endpoint = isSearch
        ? `${_TENOR_BASE}/search?q=${encodeURIComponent(term)}&key=${_TENOR_API_KEY}&limit=20&media_filter=gif${next ? '&pos=' + next : ''}`
        : `${_TENOR_BASE}/featured?key=${_TENOR_API_KEY}&limit=20&media_filter=gif${next ? '&pos=' + next : ''}`;
      const resp = await fetch(endpoint);
      const json = await resp.json();
      _gifNextPos = json.next || '';
      (json.results || []).forEach(result => {
        const gif = result.media_formats?.gif || result.media_formats?.tinygif || {};
        const preview = result.media_formats?.tinygif || result.media_formats?.gif || {};
        const url = gif.url || '';
        const previewUrl = preview.url || url;
        if (!url) return;
        const item = document.createElement('div');
        item.style.cssText = 'aspect-ratio:1;overflow:hidden;cursor:pointer;border-radius:4px;background:var(--bg-3);position:relative;';
        const img = document.createElement('img');
        img.src = previewUrl; img.loading = 'lazy';
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
        img.onerror = () => { item.style.display = 'none'; };
        item.appendChild(img);
        item.onclick = async () => {
          bd.remove();
          try {
            const result = await _sendPayloadWithOptimistic(
              { sessionId: state.activeSessionId, chatId: state.activeChatId, type: 'gif', gifUrl: url, caption: '' },
              { type: 'gif', text: 'GIF', mediaUrl: previewUrl || url },
              { successToast: 'GIF sent', failureMessage: 'Failed to send GIF' }
            );
            if (!result.success) showToast('Failed: ' + ((result.data && result.data.message) || result.error?.message || 'Error'));
          } catch (e) { showToast('Failed: ' + e.message); }
        };
        grid.insertBefore(item, sentinel);
      });
      sentinel.textContent = _gifNextPos ? 'Scroll for more' : 'No more results';
    } catch (e) {
      sentinel.textContent = 'Search failed';
    } finally {
      _gifLoading = false;
    }
  }

  // Infinite scroll
  const io = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && _gifNextPos) fetchGifs(_gifSearchTerm, _gifNextPos);
  }, { root: grid, threshold: 0.1 });
  io.observe(sentinel);

  const doSearch = () => {
    _gifSearchTerm = searchInp.value.trim();
    _gifNextPos = '';
    grid.innerHTML = '';
    grid.appendChild(sentinel);
    fetchGifs(_gifSearchTerm);
  };

  searchBtn.onclick = doSearch;
  searchInp.onkeydown = (e) => { if (e.key === 'Enter') doSearch(); };

  // Load featured GIFs on open
  fetchGifs('');
  setTimeout(() => searchInp.focus(), 80);
}

// Chat Wallpaper
function _wallpaperKey(chatId) {
  return `whatsapi_wallpaper_${state.activeSessionId}_${chatId}`;
}

function applyWallpaper(chatId) {
  const pane = document.getElementById('messageList');
  if (!pane) return;
  const val = localStorage.getItem(_wallpaperKey(chatId));
  if (!val) {
    // Reset to default pattern
    pane.style.backgroundImage = '';
    pane.style.backgroundSize = '';
    pane.style.backgroundRepeat = '';
    pane.style.backgroundPosition = '';
    pane.style.backgroundColor = '';
    return;
  }
  try {
    const w = JSON.parse(val);
    if (w.type === 'color') {
      pane.style.backgroundImage = 'none';
      pane.style.backgroundColor = w.value;
    } else if (w.type === 'gradient') {
      pane.style.backgroundImage = w.value;
      pane.style.backgroundColor = '';
    } else if (w.type === 'image') {
      pane.style.backgroundImage = `url(${w.value})`;
      pane.style.backgroundSize = 'cover';
      pane.style.backgroundRepeat = 'no-repeat';
      pane.style.backgroundPosition = 'center';
      pane.style.backgroundColor = '';
    }
  } catch {}
}

function openWallpaperPicker() {
  if (!state.activeChatId) return;
  const chatId = state.activeChatId;
  const current = (() => { try { return JSON.parse(localStorage.getItem(_wallpaperKey(chatId))) || {}; } catch { return {}; } })();

  const bd = document.createElement('div');
  bd.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9200;display:flex;align-items:center;justify-content:center;';

  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:380px;max-width:94vw;padding:20px;box-shadow:0 8px 32px rgba(0,0,0,0.5);';

  card.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
      <span style="font-size:15px;font-weight:600;color:var(--text-1);">Chat Wallpaper</span>
      <button id="_wpClose" type="button" style="background:none;border:none;color:var(--text-2);font-size:22px;cursor:pointer;">&times;</button>
    </div>
    <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:16px;" id="_wpPresets"></div>
    <div style="margin-bottom:12px;">
      <label style="font-size:12px;color:var(--text-2);display:block;margin-bottom:4px;">Image URL</label>
      <input id="_wpImgUrl" type="text" placeholder="https://..." value="${current.type === 'image' ? current.value : ''}"
        style="width:100%;box-sizing:border-box;background:var(--bg-3);border:none;border-radius:6px;padding:8px 10px;color:var(--text-1);font-size:13px;outline:none;">
    </div>
    <div style="display:flex;gap:8px;">
      <button id="_wpApply" type="button" style="flex:1;background:#00a884;border:none;border-radius:8px;padding:9px;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">Apply</button>
      <button id="_wpReset" type="button" style="background:var(--bg-3);border:none;border-radius:8px;padding:9px 14px;color:var(--text-2);font-size:13px;cursor:pointer;">Reset</button>
    </div>
  `;

  // Preset swatches
  const presets = [
    { label: 'Default', type: 'color', value: '#0b141a' },
    { label: 'Dark', type: 'color', value: '#111b21' },
    { label: 'Forest', type: 'gradient', value: 'linear-gradient(135deg,#134e4a,#064e3b)' },
    { label: 'Ocean', type: 'gradient', value: 'linear-gradient(135deg,#0c4a6e,#1e3a5f)' },
    { label: 'Dusk', type: 'gradient', value: 'linear-gradient(135deg,#4a044e,#0c0a2e)' },
    { label: 'Warm', type: 'gradient', value: 'linear-gradient(135deg,#451a03,#1c0a00)' },
    { label: 'Slate', type: 'color', value: '#1e293b' },
    { label: 'Charcoal', type: 'color', value: '#212121' },
  ];

  const presetsEl = card.querySelector('#_wpPresets');
  presets.forEach(p => {
    const swatch = document.createElement('div');
    swatch.title = p.label;
    swatch.style.cssText = `height:48px;border-radius:8px;cursor:pointer;border:2px solid ${current.value === p.value ? '#00a884' : 'transparent'};${p.type === 'gradient' ? `background:${p.value}` : `background:${p.value}`};`;
    if (p.type === 'gradient') swatch.style.background = p.value;
    else swatch.style.background = p.value;
    swatch.onclick = () => {
      localStorage.setItem(_wallpaperKey(chatId), JSON.stringify(p));
      applyWallpaper(chatId);
      bd.remove();
    };
    presetsEl.appendChild(swatch);
  });

  card.querySelector('#_wpClose').onclick = () => bd.remove();
  card.querySelector('#_wpReset').onclick = () => {
    localStorage.removeItem(_wallpaperKey(chatId));
    applyWallpaper(chatId);
    bd.remove();
  };
  card.querySelector('#_wpApply').onclick = () => {
    const url = card.querySelector('#_wpImgUrl').value.trim();
    if (url) {
      localStorage.setItem(_wallpaperKey(chatId), JSON.stringify({ type: 'image', value: url }));
      applyWallpaper(chatId);
    }
    bd.remove();
  };

  bd.appendChild(card);
  bd.onclick = (e) => { if (e.target === bd) bd.remove(); };
  document.body.appendChild(bd);
}
