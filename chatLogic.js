export const MULTI_REACT_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏', '🔥', '👏', '🎉', '😍', '🤔', '💯'];
export const COMPOSER_EMOJIS = [
  '😀', '😂', '🥹', '😍', '🤩', '😎', '🤔', '😅',
  '😭', '😡', '🥳', '🤯', '👍', '👏', '🙏', '🙌',
  '❤️', '💔', '🔥', '💯', '✨', '🎉', '☕', '🇵🇰',
];

export const CUSTOM_GIF_EMOJIS = [
  {
    id: 'smiley_166108',
    token: ':smiley:',
    label: 'Smiley GIF',
    url: 'https://www.picgifs.com/mini-graphics/mini-graphics/smileys/mini-graphics-smileys-166108.gif',
    fallbackEmoji: '😊',
  },
];

const CUSTOM_GIF_EMOJI_MAP = new Map(CUSTOM_GIF_EMOJIS.map((item) => [item.token, item]));

export function findCustomGifEmoji(token) {
  return CUSTOM_GIF_EMOJI_MAP.get(String(token || '')) || null;
}

export function tokenizeCustomGifEmojis(text) {
  const input = String(text || '');
  if (!input || !CUSTOM_GIF_EMOJIS.length) {
    return input ? [{ type: 'text', value: input }] : [];
  }
  const escapedTokens = CUSTOM_GIF_EMOJIS.map((item) =>
    item.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  );
  const tokenRegex = new RegExp(`(${escapedTokens.join('|')})`, 'g');
  const parts = [];
  let lastIdx = 0;
  let match;
  while ((match = tokenRegex.exec(input)) !== null) {
    if (match.index > lastIdx) {
      parts.push({ type: 'text', value: input.slice(lastIdx, match.index) });
    }
    const item = CUSTOM_GIF_EMOJI_MAP.get(match[0]);
    if (item) {
      parts.push({ type: 'gif_emoji', item });
    } else {
      parts.push({ type: 'text', value: match[0] });
    }
    lastIdx = tokenRegex.lastIndex;
  }
  if (lastIdx < input.length) {
    parts.push({ type: 'text', value: input.slice(lastIdx) });
  }
  return parts;
}

export function replaceCustomGifEmojiTokensForPreview(text) {
  const input = String(text || '');
  if (!input) return '';
  return tokenizeCustomGifEmojis(input)
    .map((part) => (part.type === 'gif_emoji' ? part.item.fallbackEmoji : part.value))
    .join('');
}

export const GIF_CATALOG = [
  {
    id: 'gif_salam',
    title: 'Salam Wave',
    keywords: 'salam hello hi wave welcome hey',
    bg1: '#0f172a',
    bg2: '#1d4ed8',
    accent: '#60a5fa',
    symbol: '👋',
    caption: 'Assalam-o-Alaikum!',
    anim: 'wave',
  },
  {
    id: 'gif_lol',
    title: 'Laughing LOL',
    keywords: 'lol haha funny laugh comedy',
    bg1: '#451a03',
    bg2: '#d97706',
    accent: '#fde68a',
    symbol: '😂',
    caption: 'HAHA LOL',
    anim: 'bounce',
  },
  {
    id: 'gif_love',
    title: 'Heart Love',
    keywords: 'love heart crush sweet dil',
    bg1: '#4c0519',
    bg2: '#e11d48',
    accent: '#fda4af',
    symbol: '❤️',
    caption: 'Sending Love',
    anim: 'pulse',
  },
  {
    id: 'gif_fire',
    title: 'Lit Fire',
    keywords: 'fire lit awesome zabardast cool',
    bg1: '#431407',
    bg2: '#ea580c',
    accent: '#fdba74',
    symbol: '🔥',
    caption: 'SO FIRE!',
    anim: 'pulse',
  },
  {
    id: 'gif_clap',
    title: 'Bravo Clap',
    keywords: 'clap bravo congrats wah shabash',
    bg1: '#064e3b',
    bg2: '#059669',
    accent: '#6ee7b7',
    symbol: '👏',
    caption: 'Well Done!',
    anim: 'bounce',
  },
  {
    id: 'gif_party',
    title: 'Celebrate',
    keywords: 'party celebrate mubarak congrats win',
    bg1: '#2e1065',
    bg2: '#7c3aed',
    accent: '#ddd6fe',
    symbol: '🎉',
    caption: 'Mubarak!',
    anim: 'spin',
  },
  {
    id: 'gif_chai',
    title: 'Chai Time',
    keywords: 'chai tea coffee break evening',
    bg1: '#1e293b',
    bg2: '#0f766e',
    accent: '#99f6e4',
    symbol: '☕',
    caption: 'Chai Time?',
    anim: 'float',
  },
  {
    id: 'gif_thumbs',
    title: 'Big Thumbs Up',
    keywords: 'ok yes good agree done thumbs up',
    bg1: '#172554',
    bg2: '#1877f2',
    accent: '#bfdbfe',
    symbol: '👍',
    caption: '100% Agreed',
    anim: 'bounce',
  },
  {
    id: 'gif_wow',
    title: 'Mind Blown',
    keywords: 'wow omg shocked amazed crazy',
    bg1: '#312e81',
    bg2: '#4f46e5',
    accent: '#c7d2fe',
    symbol: '🤯',
    caption: 'NO WAY!',
    anim: 'pulse',
  },
  {
    id: 'gif_think',
    title: 'Thinking',
    keywords: 'hmm think maybe wonder',
    bg1: '#18181b',
    bg2: '#3f3f46',
    accent: '#e4e4e7',
    symbol: '🤔',
    caption: 'Let me think…',
    anim: 'float',
  },
  {
    id: 'gif_cool',
    title: 'Super Cool',
    keywords: 'cool swag chill boss hero',
    bg1: '#0c4a6e',
    bg2: '#0284c7',
    accent: '#bae6fd',
    symbol: '😎',
    caption: 'Stay Cool',
    anim: 'float',
  },
  {
    id: 'gif_sad',
    title: 'Aww Sad',
    keywords: 'sad cry sorry emotional',
    bg1: '#1e1b4b',
    bg2: '#3730a3',
    accent: '#c7d2fe',
    symbol: '😢',
    caption: 'Aww no…',
    anim: 'float',
  },
];

function escapeXmlText(str) {
  return String(str || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch] || ch));
}

export function buildAnimatedGifDataUri(gif) {
  if (!gif) return '';
  const id = String(gif.id || 'gif').replace(/[^a-zA-Z0-9_-]/g, '');
  const bg1 = gif.bg1 || '#0f172a';
  const bg2 = gif.bg2 || '#1877f2';
  const accent = gif.accent || '#bfdbfe';
  const symbol = escapeXmlText(gif.symbol || '✨');
  const caption = escapeXmlText(gif.caption || gif.title || 'GIF');

  let animTag =
    '<animateTransform attributeName="transform" type="scale" values="1;1.14;1" dur="1.2s" repeatCount="indefinite"/>';
  if (gif.anim === 'wave') {
    animTag =
      '<animateTransform attributeName="transform" type="rotate" values="-12;16;-12" dur="1.1s" repeatCount="indefinite"/>';
  } else if (gif.anim === 'bounce') {
    animTag =
      '<animateTransform attributeName="transform" type="translate" values="0 0;0 -8;0 0" dur="0.9s" repeatCount="indefinite"/>';
  } else if (gif.anim === 'float') {
    animTag =
      '<animateTransform attributeName="transform" type="translate" values="0 3;0 -5;0 3" dur="1.6s" repeatCount="indefinite"/>';
  } else if (gif.anim === 'spin') {
    animTag =
      '<animateTransform attributeName="transform" type="rotate" values="-8;8;-8" dur="0.85s" repeatCount="indefinite"/>';
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="140" viewBox="0 0 220 140">` +
    `<defs>` +
    `<linearGradient id="g_${id}" x1="0%" y1="0%" x2="100%" y2="100%">` +
    `<stop offset="0%" stop-color="${bg1}"/>` +
    `<stop offset="100%" stop-color="${bg2}"/>` +
    `</linearGradient>` +
    `</defs>` +
    `<rect width="220" height="140" rx="14" fill="url(#g_${id})"/>` +
    `<circle cx="42" cy="30" r="18" fill="${accent}" opacity="0.16">` +
    `<animate attributeName="r" values="14;22;14" dur="2.2s" repeatCount="indefinite"/>` +
    `</circle>` +
    `<circle cx="182" cy="108" r="24" fill="${accent}" opacity="0.14">` +
    `<animate attributeName="r" values="20;28;20" dur="2.6s" repeatCount="indefinite"/>` +
    `</circle>` +
    `<g transform="translate(110 56)">` +
    `<g>` +
    animTag +
    `<text x="0" y="15" text-anchor="middle" font-size="44" font-family="Apple Color Emoji,Segoe UI Emoji,Noto Color Emoji,sans-serif">${symbol}</text>` +
    `</g>` +
    `</g>` +
    `<text x="110" y="114" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="800" font-family="system-ui,-apple-system,Segoe UI,sans-serif" letter-spacing="0.3">${caption}</text>` +
    `</svg>`;

  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

export function filterGifCatalog(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return GIF_CATALOG;
  return GIF_CATALOG.filter(
    (g) =>
      g.title.toLowerCase().includes(q) ||
      g.caption.toLowerCase().includes(q) ||
      g.keywords.toLowerCase().includes(q)
  );
}

export function sanitizeGiphyQuery(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

export function clampGiphyPagination(opts = {}) {
  const rawOffset = Number(opts && opts.offset);
  const rawLimit = Number(opts && opts.limit);
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.min(4999, Math.floor(rawOffset))) : 0;
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.max(1, Math.min(30, Math.floor(rawLimit))) : 24;
  return { offset, limit };
}

export function isSafeGifMediaUrl(raw) {
  const val = String(raw || '').trim();
  if (!val) return false;
  if (val.startsWith('data:image/svg+xml;charset=UTF-8,')) return true;
  try {
    const parsed = new URL(val);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function buildGiphyUpstreamUrl({ apiKey, query = '', offset = 0, limit = 24 }) {
  const cleanQuery = sanitizeGiphyQuery(query);
  const page = clampGiphyPagination({ offset, limit });
  const endpoint = cleanQuery
    ? 'https://api.giphy.com/v1/gifs/search'
    : 'https://api.giphy.com/v1/gifs/trending';
  const params = new URLSearchParams({
    api_key: String(apiKey || ''),
    limit: String(page.limit),
    offset: String(page.offset),
    rating: 'pg-13',
    bundle: 'messaging_non_clips',
  });
  if (cleanQuery) {
    params.set('q', cleanQuery);
    params.set('lang', 'en');
  }
  return `${endpoint}?${params.toString()}`;
}

export function normalizeGiphyApiResponse(payload, opts = {}) {
  const page = clampGiphyPagination(opts);
  const rawData = Array.isArray(payload && payload.data) ? payload.data : [];
  const items = [];
  for (const entry of rawData) {
    if (!entry || typeof entry !== 'object') continue;
    const imgs = entry.images || {};
    const previewCandidates = [
      imgs.fixed_width_small && imgs.fixed_width_small.webp,
      imgs.fixed_width_small && imgs.fixed_width_small.url,
      imgs.fixed_width && imgs.fixed_width.webp,
      imgs.fixed_width && imgs.fixed_width.url,
      imgs.fixed_height_small && imgs.fixed_height_small.webp,
      imgs.downsized && imgs.downsized.url,
      imgs.original && imgs.original.webp,
      imgs.original && imgs.original.url,
    ];
    const fullCandidates = [
      imgs.fixed_width && imgs.fixed_width.webp,
      imgs.downsized_medium && imgs.downsized_medium.url,
      imgs.fixed_width && imgs.fixed_width.url,
      imgs.downsized && imgs.downsized.url,
      imgs.original && imgs.original.webp,
      imgs.original && imgs.original.url,
      ...previewCandidates,
    ];
    const previewUrl = previewCandidates.find((u) => isSafeGifMediaUrl(u)) || '';
    const url = fullCandidates.find((u) => isSafeGifMediaUrl(u)) || previewUrl;
    if (!previewUrl || !url) continue;

    const width = Number((imgs.fixed_width && imgs.fixed_width.width) || (imgs.original && imgs.original.width) || 200) || 200;
    const height = Number((imgs.fixed_width && imgs.fixed_width.height) || (imgs.original && imgs.original.height) || 140) || 140;
    const title = String(entry.title || 'GIF').replace(/\s+GIF\s*$/i, '').trim() || 'GIF';
    items.push({
      id: String(entry.id || `giphy_${items.length}_${page.offset}`),
      title: title.slice(0, 64),
      previewUrl,
      url,
      width,
      height,
      source: 'giphy',
    });
  }

  const totalCount = Number(payload && payload.pagination && payload.pagination.total_count);
  const safeTotal = Number.isFinite(totalCount) && totalCount > 0 ? Math.min(totalCount, 4999) : page.offset + rawData.length;
  const nextOffset = page.offset + rawData.length;
  const hasMore = rawData.length > 0 && nextOffset < safeTotal;
  return {
    source: 'giphy',
    configured: true,
    items,
    nextOffset,
    hasMore,
    totalCount: safeTotal,
  };
}

export function buildFallbackGifPage({ query = '', offset = 0, limit = 24 } = {}) {
  const cleanQuery = sanitizeGiphyQuery(query);
  const page = clampGiphyPagination({ offset, limit });
  const matches = filterGifCatalog(cleanQuery);
  if (cleanQuery) {
    const sliced = matches.slice(page.offset, page.offset + page.limit).map((g) => {
      const uri = buildAnimatedGifDataUri(g);
      return {
        id: g.id,
        title: g.title,
        previewUrl: uri,
        url: uri,
        width: 220,
        height: 140,
        source: 'fallback',
      };
    });
    const nextOffset = page.offset + sliced.length;
    return {
      source: 'fallback',
      configured: false,
      items: sliced,
      nextOffset,
      hasMore: nextOffset < matches.length,
      totalCount: matches.length,
    };
  }

  const maxFallbackTotal = 120;
  if (page.offset >= maxFallbackTotal || !GIF_CATALOG.length) {
    return {
      source: 'fallback',
      configured: false,
      items: [],
      nextOffset: page.offset,
      hasMore: false,
      totalCount: maxFallbackTotal,
    };
  }

  const count = Math.min(page.limit, maxFallbackTotal - page.offset);
  const items = [];
  for (let i = 0; i < count; i++) {
    const absIdx = page.offset + i;
    const base = GIF_CATALOG[absIdx % GIF_CATALOG.length];
    const cycle = Math.floor(absIdx / GIF_CATALOG.length);
    const uri = buildAnimatedGifDataUri(base);
    items.push({
      id: cycle === 0 ? base.id : `${base.id}_p${cycle}`,
      title: base.title,
      previewUrl: uri,
      url: uri,
      width: 220,
      height: 140,
      source: 'fallback',
    });
  }
  const nextOffset = page.offset + items.length;
  return {
    source: 'fallback',
    configured: false,
    items,
    nextOffset,
    hasMore: nextOffset < maxFallbackTotal,
    totalCount: maxFallbackTotal,
  };
}

export const SOUND_PRESETS = {
  send: {
    cutoffHz: 3200,
    masterGain: 0.11,
    notes: [
      { type: 'sine', freqStart: 480, freqEnd: 940, delay: 0, attack: 0.004, duration: 0.068, gain: 0.85 },
      { type: 'triangle', freqStart: 1320, freqEnd: 1840, delay: 0.004, attack: 0.002, duration: 0.032, gain: 0.22 },
    ],
  },
  receive: {
    cutoffHz: 3800,
    masterGain: 0.12,
    notes: [
      { type: 'sine', freqStart: 659.25, freqEnd: 659.25, delay: 0, attack: 0.005, duration: 0.11, gain: 0.72 },
      { type: 'sine', freqStart: 1318.5, freqEnd: 1318.5, delay: 0, attack: 0.004, duration: 0.075, gain: 0.16 },
      { type: 'sine', freqStart: 987.77, freqEnd: 987.77, delay: 0.072, attack: 0.005, duration: 0.185, gain: 0.82 },
      { type: 'sine', freqStart: 1975.5, freqEnd: 1975.5, delay: 0.072, attack: 0.004, duration: 0.11, gain: 0.14 },
    ],
  },
  react: {
    cutoffHz: 3000,
    masterGain: 0.09,
    notes: [
      { type: 'sine', freqStart: 620, freqEnd: 1120, delay: 0, attack: 0.003, duration: 0.052, gain: 0.85 },
    ],
  },
  notify: {
    cutoffHz: 4000,
    masterGain: 0.11,
    notes: [
      { type: 'sine', freqStart: 783.99, freqEnd: 783.99, delay: 0, attack: 0.005, duration: 0.095, gain: 0.7 },
      { type: 'sine', freqStart: 1046.5, freqEnd: 1046.5, delay: 0.068, attack: 0.005, duration: 0.21, gain: 0.85 },
      { type: 'sine', freqStart: 2093.0, freqEnd: 2093.0, delay: 0.068, attack: 0.004, duration: 0.12, gain: 0.12 },
    ],
  },
};

export function getSoundPreset(kind) {
  return SOUND_PRESETS[kind] || SOUND_PRESETS.notify;
}

export function synthesizeChatSound(ctx, kind) {
  if (!ctx) return;
  const preset = getSoundPreset(kind);
  const now = ctx.currentTime;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(preset.cutoffHz, now);
  filter.Q.setValueAtTime(0.7, now);

  const master = ctx.createGain();
  master.gain.setValueAtTime(preset.masterGain, now);

  filter.connect(master);
  master.connect(ctx.destination);

  preset.notes.forEach((n) => {
    const start = now + (n.delay || 0);
    const attackEnd = start + (n.attack || 0.004);
    const stopAt = start + n.duration;

    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = n.type || 'sine';
    osc.frequency.setValueAtTime(n.freqStart, start);
    if (n.freqEnd !== n.freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, n.freqEnd), stopAt);
    }

    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(n.gain, attackEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, stopAt);

    osc.connect(env);
    env.connect(filter);

    osc.start(start);
    osc.stop(stopAt + 0.015);
  });
}

export function makeMsgId() {
  return 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
}

export function timeNow(date = new Date()) {
  let h = date.getHours();
  const m = String(date.getMinutes()).padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}

export function avatarLetter(name) {
  return String(name || 'A').trim().charAt(0).toUpperCase() || 'A';
}

export function validateGuestUsername(raw) {
  const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return { valid: false, username: '', error: 'Please enter a username to continue.' };
  }
  if (cleaned.length < 3) {
    return { valid: false, username: cleaned, error: 'Username must be at least 3 characters.' };
  }
  if (cleaned.length > 24) {
    return { valid: false, username: cleaned, error: 'Username must be 24 characters or fewer.' };
  }
  return { valid: true, username: cleaned };
}

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function formatReplySnippet(text, maxLen = 64) {
  const cleaned = String(text || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'Attachment';
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

export function formatBioSnippet(bio, maxWords = 5, maxLen = 34) {
  const cleaned = String(bio || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const words = cleaned.split(' ');
  const slicedByWords = words.slice(0, Math.max(1, maxWords)).join(' ');
  const wasWordTrimmed = words.length > maxWords;
  if (slicedByWords.length <= maxLen) {
    return wasWordTrimmed ? `${slicedByWords}…` : slicedByWords;
  }
  return slicedByWords.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

export function toggleMessageReaction(reactions, emoji, actorKey) {
  const next = { ...(reactions || {}) };
  const existing = Array.isArray(next[emoji]) ? [...next[emoji]] : [];
  const idx = existing.indexOf(actorKey);
  if (idx >= 0) {
    existing.splice(idx, 1);
  } else {
    existing.push(actorKey);
  }
  if (existing.length === 0) {
    delete next[emoji];
  } else {
    next[emoji] = existing;
  }
  return next;
}

export function normalizeMessageList(list) {
  let changed = false;
  const out = (list || []).map((m, i) => {
    if (!m.id || !m.reactions) changed = true;
    return {
      ...m,
      id: m.id || `seed_${i}_${String(m.time || '').replace(/\W/g, '')}`,
      reactions: m.reactions && typeof m.reactions === 'object' ? m.reactions : {},
    };
  });
  return { list: out, changed };
}

export function createOutgoingMessage(params) {
  /** @type {{ id: string; from: string; sender: string; text: string; time: string; reactions: Record<string, string[]>; replyTo?: any; attachment?: any; deleted?: boolean; edited?: boolean; }} */
  const msg = {
    id: makeMsgId(),
    from: 'me',
    sender: params.sender,
    text: String(params.text || '').trim(),
    time: params.time || timeNow(),
    reactions: {},
  };
  if (params.replyTo) {
    msg.replyTo = { ...params.replyTo };
  }
  if (params.attachment) {
    msg.attachment = params.attachment;
  }
  return msg;
}

export function canEditMessage(msg, isMe) {
  return Boolean(isMe && msg && !msg.deleted && String(msg.text || '').trim().length > 0);
}

export function applyMessageEdit(msg, nextText) {
  if (!msg || msg.deleted) {
    return { updated: false, reason: 'deleted', message: msg };
  }
  const trimmed = String(nextText || '').trim();
  if (!trimmed) {
    return { updated: false, reason: 'empty', message: msg };
  }
  const prev = String(msg.text || '').trim();
  if (trimmed === prev) {
    return { updated: false, reason: 'unchanged', message: msg };
  }
  return {
    updated: true,
    reason: 'edited',
    message: {
      ...msg,
      text: trimmed,
      edited: true,
    },
  };
}

export function getMessagePreviewText(msg) {
  if (msg.deleted) return 'This message was deleted';
  if (msg.attachment && msg.attachment.kind === 'gif') {
    return msg.text ? `GIF: ${msg.text}` : `GIF: ${msg.attachment.name || 'Reaction'}`;
  }
  if (msg.attachment && msg.attachment.kind === 'image') {
    return msg.text ? `📷 ${msg.text}` : `📷 Photo (${msg.attachment.name})`;
  }
  if (msg.attachment && msg.attachment.kind === 'file') {
    return msg.text ? `📎 ${msg.text}` : `📎 ${msg.attachment.name}`;
  }
  if (msg.attachment && msg.attachment.kind === 'voice') {
    return `🎤 Voice message (${formatDuration(msg.attachment.durationSec || 0)})`;
  }
  return msg.text || '';
}

export function shouldExpandComposer(text) {
  return String(text || '').length > 0;
}

export function clampComposerHeight(scrollHeight, minHeight = 24, maxHeight = 104) {
  if (!Number.isFinite(scrollHeight) || scrollHeight <= minHeight) return minHeight;
  return Math.min(maxHeight, Math.ceil(scrollHeight));
}

export function getCopyrightText(nowDate = new Date(), startYear = 2026) {
  const year = nowDate.getFullYear();
  const range = year > startYear ? `${startYear}-${year}` : `${startYear}`;
  return `© ${range} Aqofy. All Rights Reserved.`;
}

export function formatCompactCount(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n < 1000) {
    return String(Math.round(n));
  }
  if (n < 1_000_000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  }
  if (n < 1_000_000_000) {
    return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
}

export function formatAvgDuration(totalSeconds) {
  const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (hours > 0) return `${hours}h ${mins}m ${remSec}s`;
  if (mins > 0) return `${mins}m ${remSec}s`;
  return `${remSec}s`;
}

export function computePlatformStats({
  totalJoins = 0,
  totalActiveSeconds = 0,
  creationIso = '2026-12-11T00:00:00Z',
  nowDate = new Date(),
} = {}) {
  const safeJoins = Math.max(0, Math.round(Number(totalJoins) || 0));
  const safeActive = Math.max(0, Math.round(Number(totalActiveSeconds) || 0));
  const msPerDay = 86_400_000;
  const startMs = new Date(creationIso).getTime();
  const elapsedDays = Math.max(1, Math.floor((nowDate.getTime() - startMs) / msPerDay) + 1);
  const elapsedMonths = Math.max(1, elapsedDays / 30.4375);
  const elapsedYears = Math.max(1, elapsedDays / 365.25);

  const avgUserSeconds = safeJoins > 0 ? Math.round(safeActive / safeJoins) : 0;
  const perDay = safeJoins / elapsedDays;
  const perMonth = safeJoins / elapsedMonths;
  const perYear = safeJoins / elapsedYears;

  return {
    totalUsersText: formatCompactCount(safeJoins),
    avgTimeText: formatAvgDuration(avgUserSeconds),
    perDayText: formatCompactCount(perDay),
    perMonthText: formatCompactCount(perMonth),
    perYearText: formatCompactCount(perYear),
  };
}

export function isShortMessageBubble(msg) {
  if (!msg || msg.attachment || msg.replyTo) return false;
  return String(msg.text || '').trim().length < 18;
}

export function getReactionSummary(reactions, meKey, filterEmoji = 'all') {
  const safeMap = reactions && typeof reactions === 'object' ? reactions : {};
  const tabs = [];
  let totalCount = 0;

  for (const [emoji, rawUsers] of Object.entries(safeMap)) {
    if (!Array.isArray(rawUsers) || rawUsers.length === 0) continue;
    const users = rawUsers.filter((u) => typeof u === 'string' && u.trim().length > 0);
    if (!users.length) continue;
    totalCount += users.length;
    tabs.push({
      emoji,
      count: users.length,
      mine: users.includes(meKey),
      users,
    });
  }

  const hasFilter = filterEmoji !== 'all' && tabs.some((t) => t.emoji === filterEmoji);
  const activeTab = hasFilter ? filterEmoji : 'all';

  const entries = [];
  for (const tab of tabs) {
    if (activeTab !== 'all' && tab.emoji !== activeTab) continue;
    for (const user of tab.users) {
      entries.push({
        user,
        emoji: tab.emoji,
        isMine: Boolean(meKey && user === meKey),
      });
    }
  }

  entries.sort((a, b) => Number(b.isMine) - Number(a.isMine));

  return {
    totalCount,
    activeTab,
    tabs: tabs.map(({ emoji, count, mine }) => ({ emoji, count, mine })),
    entries,
  };
}

function hostMatches(hostname, rootDomain) {
  const h = String(hostname || '').toLowerCase();
  return h === rootDomain || h.endsWith('.' + rootDomain);
}

function sanitizeMediaId(raw, pattern = /^[A-Za-z0-9_-]{4,32}$/) {
  const val = String(raw || '').trim();
  return pattern.test(val) ? val : '';
}

export function parseSupportedMediaUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;

  let parsed;
  try {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : /^(?:www\.)?(?:youtube\.com|youtu\.be|music\.youtube\.com|instagram\.com|facebook\.com|fb\.watch|tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com|dailymotion\.com|dai\.ly|netflix\.com)\//i.test(trimmed)
      ? 'https://' + trimmed
      : '';
    if (!withProto) return null;
    parsed = new URL(withProto);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const segments = parsed.pathname.split('/').filter(Boolean);
  const canonicalUrl = parsed.href;

  // 1. YouTube & YouTube Music (Official youtube-nocookie IFrame embed)
  if (hostMatches(host, 'youtu.be')) {
    const vid = sanitizeMediaId(segments[0], /^[A-Za-z0-9_-]{6,15}$/);
    if (!vid) return null;
    return {
      platform: 'youtube',
      label: host === 'music.youtube.com' ? 'YouTube Music' : 'YouTube',
      mediaId: vid,
      url: canonicalUrl,
      embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?rel=0&playsinline=1`,
      canEmbed: true,
      drmProtected: false,
      legalNote: 'Official YouTube embed',
    };
  }
  if (hostMatches(host, 'youtube.com') || hostMatches(host, 'youtube-nocookie.com')) {
    let vid = '';
    if (segments[0] === 'watch' || parsed.pathname === '/watch') {
      vid = sanitizeMediaId(parsed.searchParams.get('v'), /^[A-Za-z0-9_-]{6,15}$/);
    } else if (['shorts', 'live', 'embed', 'v'].includes(segments[0])) {
      vid = sanitizeMediaId(segments[1], /^[A-Za-z0-9_-]{6,15}$/);
    }
    if (!vid) {
      return {
        platform: 'youtube',
        label: host === 'music.youtube.com' ? 'YouTube Music' : 'YouTube',
        mediaId: '',
        url: canonicalUrl,
        embedUrl: '',
        canEmbed: false,
        drmProtected: false,
        legalNote: 'Official YouTube link',
      };
    }
    return {
      platform: 'youtube',
      label: host === 'music.youtube.com' ? 'YouTube Music' : 'YouTube',
      mediaId: vid,
      url: canonicalUrl,
      embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(vid)}?rel=0&playsinline=1`,
      canEmbed: true,
      drmProtected: false,
      legalNote: 'Official YouTube embed',
    };
  }

  // 2. Dailymotion (Official embed)
  if (hostMatches(host, 'dai.ly')) {
    const did = sanitizeMediaId(segments[0], /^[A-Za-z0-9]+$/);
    if (!did) return null;
    return {
      platform: 'dailymotion',
      label: 'Dailymotion',
      mediaId: did,
      url: canonicalUrl,
      embedUrl: `https://www.dailymotion.com/embed/video/${encodeURIComponent(did)}`,
      canEmbed: true,
      drmProtected: false,
      legalNote: 'Official Dailymotion embed',
    };
  }
  if (hostMatches(host, 'dailymotion.com')) {
    const videoIdx = segments.indexOf('video');
    const did = videoIdx >= 0 ? sanitizeMediaId(segments[videoIdx + 1], /^[A-Za-z0-9]+$/) : '';
    return {
      platform: 'dailymotion',
      label: 'Dailymotion',
      mediaId: did,
      url: canonicalUrl,
      embedUrl: did ? `https://www.dailymotion.com/embed/video/${encodeURIComponent(did)}` : '',
      canEmbed: Boolean(did),
      drmProtected: false,
      legalNote: did ? 'Official Dailymotion embed' : 'Official Dailymotion link',
    };
  }

  // 3. TikTok (Official embed v2 when numeric video ID is present)
  if (hostMatches(host, 'tiktok.com')) {
    const vidIdx = segments.indexOf('video');
    let tid = vidIdx >= 0 ? sanitizeMediaId(segments[vidIdx + 1], /^\d{8,24}$/) : '';
    if (!tid && segments[0] === 'v') {
      tid = sanitizeMediaId(String(segments[1] || '').replace(/\.html$/i, ''), /^\d{8,24}$/);
    }
    return {
      platform: 'tiktok',
      label: 'TikTok',
      mediaId: tid,
      url: canonicalUrl,
      embedUrl: tid ? `https://www.tiktok.com/embed/v2/${encodeURIComponent(tid)}` : '',
      canEmbed: Boolean(tid),
      drmProtected: false,
      legalNote: tid ? 'Official TikTok embed' : 'Official TikTok link',
    };
  }

  // 4. Instagram (Official post / reel / tv embed)
  if (hostMatches(host, 'instagram.com')) {
    const kindSeg = segments[0];
    if (['p', 'reel', 'reels', 'tv'].includes(kindSeg)) {
      const code = sanitizeMediaId(segments[1], /^[A-Za-z0-9_-]{4,40}$/);
      if (code) {
        const normKind = kindSeg === 'reels' ? 'reel' : kindSeg;
        return {
          platform: 'instagram',
          label: 'Instagram',
          mediaId: code,
          url: canonicalUrl,
          embedUrl: `https://www.instagram.com/${normKind}/${encodeURIComponent(code)}/embed/`,
          canEmbed: true,
          drmProtected: false,
          legalNote: 'Official Instagram embed',
        };
      }
    }
    return {
      platform: 'instagram',
      label: 'Instagram',
      mediaId: '',
      url: canonicalUrl,
      embedUrl: '',
      canEmbed: false,
      drmProtected: false,
      legalNote: 'Official Instagram link',
    };
  }

  // 5. Facebook (Official Facebook Video Plugin)
  if (hostMatches(host, 'fb.watch') || hostMatches(host, 'facebook.com')) {
    const isVideoUrl =
      hostMatches(host, 'fb.watch') ||
      segments.includes('videos') ||
      segments[0] === 'watch' ||
      segments[0] === 'reel' ||
      segments[0] === 'video.php' ||
      (segments[0] === 'share' && (segments[1] === 'v' || segments[1] === 'r'));
    const fbId = parsed.searchParams.get('v') || segments[segments.length - 1] || '';
    return {
      platform: 'facebook',
      label: 'Facebook',
      mediaId: sanitizeMediaId(fbId, /^[A-Za-z0-9._-]{3,40}$/),
      url: canonicalUrl,
      embedUrl: isVideoUrl
        ? `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(canonicalUrl)}&show_text=false&width=560`
        : '',
      canEmbed: Boolean(isVideoUrl),
      drmProtected: false,
      legalNote: isVideoUrl ? 'Official Facebook video plugin' : 'Official Facebook link',
    };
  }

  // 6. Netflix (DRM-protected: strictly legal official link, never stripped or proxied)
  if (hostMatches(host, 'netflix.com')) {
    const titleIdx = segments.findIndex((s) => s === 'title' || s === 'watch');
    const nid = titleIdx >= 0 ? sanitizeMediaId(segments[titleIdx + 1], /^\d{4,16}$/) : '';
    return {
      platform: 'netflix',
      label: 'Netflix',
      mediaId: nid,
      url: canonicalUrl,
      embedUrl: '',
      canEmbed: false,
      drmProtected: true,
      legalNote: 'DRM-protected — opens legally on official Netflix',
    };
  }

  return null;
}

export function extractMediaLinksFromText(text) {
  const input = String(text || '');
  if (!input) return [];
  const matches = input.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/gi) || [];
  const seen = new Set();
  const out = [];

  for (const raw of matches) {
    const cleaned = raw.replace(/[),.;!?]+$/, '');
    const parsed = parseSupportedMediaUrl(cleaned);
    if (!parsed) continue;
    if (seen.has(parsed.url)) continue;
    seen.add(parsed.url);
    out.push(parsed);
  }
  return out;
}

export function clampFloatingRect({
  x = 16,
  y = 72,
  width = 310,
  height = 220,
  viewportW = 1280,
  viewportH = 800,
  margin = 8,
} = {}) {
  const safeMargin = Math.max(0, Number(margin) || 0);
  const maxW = Math.max(120, Number(viewportW) || 320);
  const maxH = Math.max(80, Number(viewportH) || 480);
  const maxLeft = Math.max(safeMargin, maxW - Number(width || 0) - safeMargin);
  const maxTop = Math.max(safeMargin, maxH - Number(height || 0) - safeMargin);

  return {
    x: Math.round(Math.min(Math.max(safeMargin, Number(x) || 0), maxLeft)),
    y: Math.round(Math.min(Math.max(safeMargin, Number(y) || 0), maxTop)),
  };
}


