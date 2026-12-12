import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMessageEdit,
  avatarLetter,
  buildAnimatedGifDataUri,
  buildFallbackGifPage,
  buildGiphyUpstreamUrl,
  canEditMessage,
  clampComposerHeight,
  clampFloatingRect,
  clampGiphyPagination,
  COMPOSER_EMOJIS,
  computePlatformStats,
  createOutgoingMessage,
  CUSTOM_GIF_EMOJIS,
  extractMediaLinksFromText,
  filterGifCatalog,
  findCustomGifEmoji,
  formatAvgDuration,
  formatBioSnippet,
  formatCompactCount,
  formatDuration,
  formatFileSize,
  formatReplySnippet,
  getCopyrightText,
  getMessagePreviewText,
  getReactionSummary,
  getSoundPreset,
  GIF_CATALOG,
  isSafeGifMediaUrl,
  isShortMessageBubble,
  normalizeGiphyApiResponse,
  parseSupportedMediaUrl,
  replaceCustomGifEmojiTokensForPreview,
  sanitizeGiphyQuery,
  shouldExpandComposer,
  SOUND_PRESETS,
  synthesizeChatSound,
  toggleMessageReaction,
  tokenizeCustomGifEmojis,
  validateGuestUsername,
} from './chatLogic.js';

test('validateGuestUsername enforces length and trims whitespace', () => {
  assert.equal(validateGuestUsername('').valid, false);
  assert.equal(validateGuestUsername('ab').valid, false);
  assert.equal(validateGuestUsername('  Bilal   Khan  ').username, 'Bilal Khan');
  assert.equal(validateGuestUsername('  Bilal   Khan  ').valid, true);
  assert.equal(validateGuestUsername('a'.repeat(25)).valid, false);
});

test('sound presets define clean layered Web Audio profiles for send, receive, react, notify', () => {
  for (const kind of ['send', 'receive', 'react', 'notify']) {
    const preset = getSoundPreset(kind);
    assert.ok(preset.cutoffHz >= 2500);
    assert.ok(preset.masterGain > 0 && preset.masterGain <= 0.2);
    assert.ok(Array.isArray(preset.notes) && preset.notes.length >= 1);
    for (const note of preset.notes) {
      assert.ok(note.freqStart > 0 && note.freqEnd > 0);
      assert.ok(note.duration > 0);
    }
  }
  assert.equal(getSoundPreset('unknown'), SOUND_PRESETS.notify);
});

test('synthesizeChatSound schedules nodes cleanly with mock AudioContext', () => {
  let started = 0;
  let stopped = 0;
  const makeParam = () => ({
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  const mockCtx = {
    currentTime: 0,
    destination: {},
    createBiquadFilter() {
      return { type: '', frequency: makeParam(), Q: makeParam(), connect() {} };
    },
    createGain() {
      return { gain: makeParam(), connect() {} };
    },
    createOscillator() {
      return {
        type: '',
        frequency: makeParam(),
        connect() {},
        start() { started++; },
        stop() { stopped++; },
      };
    },
  };
  synthesizeChatSound(mockCtx, 'receive');
  assert.equal(started, SOUND_PRESETS.receive.notes.length);
  assert.equal(stopped, SOUND_PRESETS.receive.notes.length);
});

test('chat helpers format messages, reactions, composer height, and snippets', () => {
  assert.equal(avatarLetter('ayesha'), 'A');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatReplySnippet('   hello   world   ', 64), 'hello world');
  assert.equal(formatBioSnippet('One two three four five six', 5, 40), 'One two three four five…');
  assert.equal(shouldExpandComposer('hi'), true);
  assert.equal(shouldExpandComposer(''), false);
  assert.equal(clampComposerHeight(200, 24, 104), 104);

  const msg = createOutgoingMessage({ sender: 'Ali', text: 'Salam' });
  assert.equal(msg.from, 'me');
  assert.equal(getMessagePreviewText(msg), 'Salam');

  const r1 = toggleMessageReaction({}, '❤️', 'Ali');
  assert.deepEqual(r1, { '❤️': ['Ali'] });
  const r2 = toggleMessageReaction(r1, '❤️', 'Ali');
  assert.deepEqual(r2, {});
});

test('getCopyrightText formats 2026 and auto-expands range in 2027+', () => {
  assert.equal(getCopyrightText(new Date('2026-12-11T12:00:00Z'), 2026), '© 2026 Aqofy. All Rights Reserved.');
  assert.equal(getCopyrightText(new Date('2027-01-01T12:00:00Z'), 2026), '© 2026-2027 Aqofy. All Rights Reserved.');
  assert.equal(getCopyrightText(new Date('2030-06-15T12:00:00Z'), 2026), '© 2026-2030 Aqofy. All Rights Reserved.');
});

test('formatCompactCount and formatAvgDuration format stats cleanly', () => {
  assert.equal(formatCompactCount(999), '999');
  assert.equal(formatCompactCount(1000), '1k');
  assert.equal(formatCompactCount(1250), '1.3k');
  assert.equal(formatCompactCount(4701), '4.7k');
  assert.equal(formatCompactCount(1_000_000), '1M');
  assert.equal(formatCompactCount(2_500_000), '2.5M');

  assert.equal(formatAvgDuration(42), '42s');
  assert.equal(formatAvgDuration(868), '14m 28s');
  assert.equal(formatAvgDuration(3912), '1h 5m 12s');
});

test('computePlatformStats calculates user averages accurately', () => {
  const stats = computePlatformStats({
    totalJoins: 4701,
    totalActiveSeconds: 4701 * 868,
    creationIso: '2026-12-11T00:00:00Z',
    nowDate: new Date('2026-12-11T12:00:00Z'),
  });
  assert.equal(stats.totalUsersText, '4.7k');
  assert.equal(stats.avgTimeText, '14m 28s');
  assert.equal(stats.perDayText, '4.7k');
  assert.equal(stats.perMonthText, '4.7k');
  assert.equal(stats.perYearText, '4.7k');
});

test('isShortMessageBubble detects short text-only bubbles without reply or attachment', () => {
  assert.equal(isShortMessageBubble({ text: 'Ok' }), true);
  assert.equal(isShortMessageBubble({ text: 'Salam' }), true);
  assert.equal(isShortMessageBubble({ text: 'I saw you in Aqofy. Let us talk sometime.' }), false);
  assert.equal(isShortMessageBubble({ text: 'Ok', replyTo: { id: '1', sender: 'Ali', text: 'Hi' } }), false);
  assert.equal(isShortMessageBubble({ text: '', attachment: { kind: 'image', name: 'a.png' } }), false);
});

test('getReactionSummary builds filter tabs, sender attribution, and ownership flags', () => {
  const reactions = {
    '❤️': ['Ayesha Khan', 'Hamza'],
    '👍': ['Bilal Hussain'],
  };

  const allSummary = getReactionSummary(reactions, 'Hamza', 'all');
  assert.equal(allSummary.totalCount, 3);
  assert.equal(allSummary.activeTab, 'all');
  assert.equal(allSummary.tabs.length, 2);
  assert.deepEqual(allSummary.tabs[0], { emoji: '❤️', count: 2, mine: true });
  assert.deepEqual(allSummary.tabs[1], { emoji: '👍', count: 1, mine: false });
  assert.equal(allSummary.entries[0].user, 'Hamza');
  assert.equal(allSummary.entries[0].isMine, true);
  assert.equal(allSummary.entries[1].isMine, false);

  const filtered = getReactionSummary(reactions, 'Hamza', '👍');
  assert.equal(filtered.activeTab, '👍');
  assert.equal(filtered.entries.length, 1);
  assert.deepEqual(filtered.entries[0], { user: 'Bilal Hussain', emoji: '👍', isMine: false });

  const fallback = getReactionSummary(reactions, 'Hamza', '🔥');
  assert.equal(fallback.activeTab, 'all');
  assert.equal(fallback.entries.length, 3);
});

test('parseSupportedMediaUrl produces legal official embeds and protects DRM/spoofed URLs', () => {
  const yt = parseSupportedMediaUrl('https://www.youtube.com/watch?v=jfKfPfyJRdk');
  assert.equal(yt?.platform, 'youtube');
  assert.equal(yt?.canEmbed, true);
  assert.equal(yt?.embedUrl, 'https://www.youtube-nocookie.com/embed/jfKfPfyJRdk?rel=0&playsinline=1');

  const ytShort = parseSupportedMediaUrl('https://youtu.be/dQw4w9WgXcQ?si=abc');
  assert.equal(ytShort?.platform, 'youtube');
  assert.equal(ytShort?.mediaId, 'dQw4w9WgXcQ');
  assert.equal(ytShort?.canEmbed, true);

  const ytMusic = parseSupportedMediaUrl('https://music.youtube.com/watch?v=jfKfPfyJRdk');
  assert.equal(ytMusic?.label, 'YouTube Music');
  assert.equal(ytMusic?.canEmbed, true);

  const dm = parseSupportedMediaUrl('https://dai.ly/x8x9y0z');
  assert.equal(dm?.platform, 'dailymotion');
  assert.equal(dm?.embedUrl, 'https://www.dailymotion.com/embed/video/x8x9y0z');

  const tt = parseSupportedMediaUrl('https://www.tiktok.com/@aqofy/video/7123456789012345678');
  assert.equal(tt?.platform, 'tiktok');
  assert.equal(tt?.embedUrl, 'https://www.tiktok.com/embed/v2/7123456789012345678');

  const ig = parseSupportedMediaUrl('https://www.instagram.com/reels/C8xYzAb1234/');
  assert.equal(ig?.platform, 'instagram');
  assert.equal(ig?.embedUrl, 'https://www.instagram.com/reel/C8xYzAb1234/embed/');

  const fb = parseSupportedMediaUrl('https://www.facebook.com/watch/?v=1234567890');
  assert.equal(fb?.platform, 'facebook');
  assert.equal(fb?.canEmbed, true);
  assert.ok(fb?.embedUrl.startsWith('https://www.facebook.com/plugins/video.php?href='));

  const nf = parseSupportedMediaUrl('https://www.netflix.com/title/80057281');
  assert.equal(nf?.platform, 'netflix');
  assert.equal(nf?.canEmbed, false);
  assert.equal(nf?.drmProtected, true);
  assert.equal(nf?.embedUrl, '');

  assert.equal(parseSupportedMediaUrl('javascript:alert(1)'), null);
  assert.equal(parseSupportedMediaUrl('https://evil.example/youtube.com/watch?v=jfKfPfyJRdk'), null);
  assert.equal(parseSupportedMediaUrl('https://example.com/music.mp3'), null);
});

test('extractMediaLinksFromText deduplicates legal media URLs in chat messages', () => {
  const msg = 'Listen to this https://youtu.be/jfKfPfyJRdk! Also check https://www.netflix.com/title/80057281 and https://youtu.be/jfKfPfyJRdk';
  const links = extractMediaLinksFromText(msg);
  assert.equal(links.length, 2);
  assert.equal(links[0].platform, 'youtube');
  assert.equal(links[1].platform, 'netflix');
});

test('clampFloatingRect keeps draggable mini-player strictly within viewport bounds', () => {
  assert.deepEqual(
    clampFloatingRect({ x: -40, y: 1200, width: 300, height: 220, viewportW: 390, viewportH: 844, margin: 8 }),
    { x: 8, y: 616 }
  );
  assert.deepEqual(
    clampFloatingRect({ x: 1400, y: 100, width: 310, height: 220, viewportW: 1440, viewportH: 900, margin: 10 }),
    { x: 1120, y: 100 }
  );
});

test('canEditMessage and applyMessageEdit validate ownership, blanks, deleted state, and mark edited', () => {
  const ownMsg = createOutgoingMessage({ sender: 'Ali', text: 'Salam' });
  const otherMsg = { id: 'm_them', from: 'them', sender: 'Ayesha', text: 'Hey', time: '10:00 AM', reactions: {} };
  const voiceOnly = { id: 'm_voice', from: 'me', sender: 'Ali', text: '', attachment: { kind: 'voice' }, time: '10:01 AM', reactions: {} };
  const deletedMsg = { ...ownMsg, deleted: true, text: '' };

  assert.equal(canEditMessage(ownMsg, true), true);
  assert.equal(canEditMessage(ownMsg, false), false);
  assert.equal(canEditMessage(otherMsg, false), false);
  assert.equal(canEditMessage(voiceOnly, true), false);
  assert.equal(canEditMessage(deletedMsg, true), false);

  const blankRes = applyMessageEdit(ownMsg, '   ');
  assert.equal(blankRes.updated, false);
  assert.equal(blankRes.reason, 'empty');

  const sameRes = applyMessageEdit(ownMsg, '  Salam  ');
  assert.equal(sameRes.updated, false);
  assert.equal(sameRes.reason, 'unchanged');

  const delRes = applyMessageEdit(deletedMsg, 'Updated');
  assert.equal(delRes.updated, false);
  assert.equal(delRes.reason, 'deleted');

  const okRes = applyMessageEdit(ownMsg, '  Salam everyone!  ');
  assert.equal(okRes.updated, true);
  assert.equal(okRes.message.text, 'Salam everyone!');
  assert.equal(okRes.message.edited, true);
  assert.equal(okRes.message.id, ownMsg.id);
});

test('GIF_CATALOG, filterGifCatalog, buildAnimatedGifDataUri, and GIF previews work cleanly', () => {
  assert.ok(COMPOSER_EMOJIS.length >= 16);
  assert.ok(GIF_CATALOG.length >= 8);
  assert.equal(filterGifCatalog('').length, GIF_CATALOG.length);

  const chaiMatches = filterGifCatalog('chai');
  assert.ok(chaiMatches.some((g) => g.id === 'gif_chai'));

  const noMatches = filterGifCatalog('zzzz-not-found');
  assert.equal(noMatches.length, 0);

  const uri = buildAnimatedGifDataUri(GIF_CATALOG[0]);
  assert.ok(uri.startsWith('data:image/svg+xml;charset=UTF-8,'));
  assert.ok(decodeURIComponent(uri).includes('<animateTransform'));

  const gifMsg = createOutgoingMessage({
    sender: 'Bilal',
    text: '',
    attachment: { kind: 'gif', name: 'Salam Wave', url: uri },
  });
  assert.equal(getMessagePreviewText(gifMsg), 'GIF: Salam Wave');
});

test('Giphy URL builder, sanitization, normalization, and paginated fallback support endless scrolling', () => {
  assert.equal(sanitizeGiphyQuery('  happy   dance  '), 'happy dance');
  assert.equal(sanitizeGiphyQuery('a'.repeat(140)).length, 100);

  assert.deepEqual(clampGiphyPagination({ offset: -10, limit: 999 }), { offset: 0, limit: 30 });
  assert.deepEqual(clampGiphyPagination({ offset: 48, limit: 24 }), { offset: 48, limit: 24 });

  assert.equal(isSafeGifMediaUrl('https://media.giphy.com/media/abc/200w.webp'), true);
  assert.equal(isSafeGifMediaUrl('data:image/svg+xml;charset=UTF-8,%3Csvg%3E%3C/svg%3E'), true);
  assert.equal(isSafeGifMediaUrl('javascript:alert(1)'), false);
  assert.equal(isSafeGifMediaUrl('data:text/html,<script>'), false);

  const trendingUrl = buildGiphyUpstreamUrl({ apiKey: 'test-key-placeholder', query: '', offset: 24, limit: 24 });
  assert.ok(trendingUrl.startsWith('https://api.giphy.com/v1/gifs/trending?'));
  assert.ok(trendingUrl.includes('offset=24'));
  assert.ok(trendingUrl.includes('bundle=messaging_non_clips'));

  const searchUrl = buildGiphyUpstreamUrl({ apiKey: 'test-key-placeholder', query: 'cricket win', offset: 0, limit: 24 });
  assert.ok(searchUrl.startsWith('https://api.giphy.com/v1/gifs/search?'));
  assert.ok(searchUrl.includes('q=cricket+win'));

  const normalized = normalizeGiphyApiResponse(
    {
      data: [
        {
          id: 'g1',
          title: 'Happy Dance GIF',
          images: {
            fixed_width_small: { webp: 'https://media.giphy.com/media/g1/100w.webp', url: 'https://media.giphy.com/media/g1/100w.gif' },
            fixed_width: { webp: 'https://media.giphy.com/media/g1/200w.webp', width: '200', height: '150' },
          },
        },
        {
          id: 'g_unsafe',
          title: 'Bad Entry',
          images: {
            fixed_width_small: { url: 'javascript:alert(1)' },
          },
        },
      ],
      pagination: { total_count: 100, count: 2, offset: 0 },
    },
    { offset: 0, limit: 24 }
  );

  assert.equal(normalized.source, 'giphy');
  assert.equal(normalized.configured, true);
  assert.equal(normalized.items.length, 1);
  assert.equal(normalized.items[0].title, 'Happy Dance');
  assert.equal(normalized.items[0].previewUrl, 'https://media.giphy.com/media/g1/100w.webp');
  assert.equal(normalized.items[0].url, 'https://media.giphy.com/media/g1/200w.webp');
  assert.equal(normalized.hasMore, true);
  assert.equal(normalized.nextOffset, 2);

  const page1 = buildFallbackGifPage({ query: '', offset: 0, limit: 24 });
  const page2 = buildFallbackGifPage({ query: '', offset: page1.nextOffset, limit: 24 });
  assert.equal(page1.items.length, 24);
  assert.equal(page1.hasMore, true);
  assert.equal(page2.items.length, 24);
  assert.notEqual(page1.items[0].id, page2.items[0].id);

  const searchPage = buildFallbackGifPage({ query: 'chai', offset: 0, limit: 24 });
  assert.equal(searchPage.items.length, 1);
  assert.equal(searchPage.hasMore, false);
});

test('CUSTOM_GIF_EMOJIS and inline GIF emoji tokenizer preserve placement inside text messages', () => {
  assert.ok(CUSTOM_GIF_EMOJIS.length >= 1);
  const smiley = findCustomGifEmoji(':smiley:');
  assert.ok(smiley);
  assert.equal(
    smiley.url,
    'https://www.picgifs.com/mini-graphics/mini-graphics/smileys/mini-graphics-smileys-166108.gif'
  );
  assert.equal(findCustomGifEmoji(':missing:'), null);

  const parts = tokenizeCustomGifEmojis('Salam :smiley: kaise ho :smiley:!');
  assert.equal(parts.length, 5);
  assert.deepEqual(parts[0], { type: 'text', value: 'Salam ' });
  assert.equal(parts[1].type, 'gif_emoji');
  if (parts[1].type === 'gif_emoji') {
    assert.equal(parts[1].item?.token, ':smiley:');
  }
  assert.deepEqual(parts[2], { type: 'text', value: ' kaise ho ' });
  assert.equal(parts[3].type, 'gif_emoji');
  assert.deepEqual(parts[4], { type: 'text', value: '!' });

  const solo = tokenizeCustomGifEmojis(':smiley:');
  assert.equal(solo.length, 1);
  assert.equal(solo[0].type, 'gif_emoji');

  assert.equal(replaceCustomGifEmojiTokensForPreview('Salam :smiley: dost'), 'Salam 😊 dost');
});



