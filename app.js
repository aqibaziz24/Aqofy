import {
  applyMessageEdit,
  avatarLetter,
  buildFallbackGifPage,
  canEditMessage,
  clampComposerHeight,
  clampFloatingRect,
  COMPOSER_EMOJIS,
  computePlatformStats,
  CUSTOM_GIF_EMOJIS,
  extractMediaLinksFromText,
  formatBioSnippet,
  formatDuration,
  formatFileSize,
  formatReplySnippet,
  getCopyrightText,
  getMessagePreviewText,
  getReactionSummary,
  isSafeGifMediaUrl,
  isShortMessageBubble,
  makeMsgId,
  MULTI_REACT_EMOJIS,
  parseSupportedMediaUrl,
  replaceCustomGifEmojiTokensForPreview,
  sanitizeGiphyQuery,
  shouldExpandComposer,
  synthesizeChatSound,
  timeNow,
  toggleMessageReaction,
  tokenizeCustomGifEmojis,
  validateGuestUsername,
} from './chatLogic.js';
import {
  acceptFriendRequest,
  addPlatformActiveSeconds,
  blockUserRelationship,
  buildConversationKey,
  clearAppwriteClientCaches,
  completePasswordRecovery,
  defaultUserSettings,
  editGroupMessage,
  editPrivateMessage,
  fetchGiphyViaAppwriteFunction,
  getAppwriteErrorMessage,
  getCurrentUser,
  getPlatformStatsRemote,
  getUserProfile,
  getUserSettings,
  initAppwriteConfig,
  listAllMyPrivateMessages,
  listConversationWithReactions,
  listGroupMessagesWithReactions,
  listMyFriendships,
  listProfiles,
  loginAsGuest,
  loginWithEmail,
  logoutSession,
  mapMessageRow,
  removeFriendship,
  saveUserProfile,
  saveUserSettings,
  searchProfiles,
  sendFriendRequest,
  sendGroupMessage,
  sendPasswordRecoveryEmail,
  sendPrivateMessage,
  signUpWithEmail,
  softDeleteGroupMessage,
  softDeletePrivateMessage,
  subscribeTableChanges,
  TABLES,
  toggleMessageReactionRemote,
  updateAccountDisplayName,
  updatePresenceHeartbeat,
  updateTypingStatus,
  uploadChatAttachment,
} from './appwriteService.js';

(() => {
  const $ = (id) => document.getElementById(id);

  // Only non-sensitive UI theme preference is cached locally to avoid flash on reload
  const THEME_CACHE_KEY = 'aqofy_theme_v1';
  const CREATION_DATE_ISO = '2026-12-11T00:00:00Z';

  // Bandwidth & request-reduction intervals / cache TTLs
  const MAX_CHAT_MESSAGES = 30;
  const PROFILES_TTL_MS = 180_000;
  const PROFILE_PHOTOS_TTL_MS = 300_000;
  const FRIENDSHIPS_TTL_MS = 180_000;
  const INBOX_TTL_MS = 180_000;
  const HEARTBEAT_INTERVAL_MS = 180_000;
  const ACTIVE_FLUSH_INTERVAL_MS = 30 * 60_000;
  const AUTH_STATS_REFRESH_MS = 30 * 60_000;
  const ONLINE_TIMEOUT_MS = 300_000;
  const PRESENCE_SWEEP_INTERVAL_MS = 30_000;
  const HIDDEN_RESYNC_MS = 120_000;
  const TYPING_THROTTLE_MS = 4500;
  const TYPING_TTL_MS = 6500;

  let mode = 'login';
  let loadingStarted = false;
  let loadingTimers = [];
  let pendingSettings = {};
  let modalMode = 'settings';
  let earnTypingTimer = null;

  let currentUser = null;
  let myProfile = { userId: '', name: 'Guest', bio: '', age: '', gender: '', country: '', photo: '', online: true, isGuest: false };
  let mySettings = defaultUserSettings();
  let sessionActive = false;

  /** @type {Map<string, any>} */
  const profilesById = new Map();
  /** @type {any[]} */
  let cachedFriendships = [];
  /** @type {any[]} */
  let cachedInboxConversations = [];
  /** @type {any[]} */
  let currentPmMessages = [];
  /** @type {Map<string, any[]>} */
  const pmMessagesByPeer = new Map();
  /** @type {Record<string, any[]>} */
  const cachedGroupMessages = {
    'Pakistan Chat': [],
    'Global Chat': [],
  };

  let lastProfilesFetchAt = 0;
  let lastProfilePhotosFetchAt = 0;
  let lastFriendshipsFetchAt = 0;
  let lastInboxFetchAt = 0;
  let lastHeartbeatSentAt = 0;
  const loadedGroupRooms = new Set();
  const loadedPmPeers = new Set();

  let heartbeatTimer = null;
  let presenceSweepTimer = null;
  let activeSecondsTimer = null;
  let activeTickTimer = null;
  let authStatsTimer = null;
  let pendingActiveSeconds = 0;
  let lastHiddenAt = 0;
  let unsubGlobalRealtime = null;
  let recoveryParams = null;

  /** @type {Map<string, { userId: string, name: string, scope: string, targetKey: string, expiresAt: number, timerId: any }>} */
  const typingPeersMap = new Map();
  /** @type {Map<string, string>} */
  const seenTypingTokens = new Map();
  let lastTypingSentAt = 0;
  let lastTypingKey = '';

  function show(id) {
    const el = $(id);
    if (el) el.classList.remove('hidden');
  }
  function hide(id) {
    const el = $(id);
    if (el) el.classList.add('hidden');
  }

  const ALL_SCREENS = [
    'authScreen',
    'loadingScreen',
    'hubScreen',
    'roomsScreen',
    'friendsScreen',
    'profileScreen',
    'inboxScreen',
    'chatScreen',
    'groupChatScreen',
  ];

  function hideAllScreens() {
    ALL_SCREENS.forEach(hide);
  }

  function showMainScreen(id) {
    hideAllScreens();
    show(id);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function isSafeMediaOrDataUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return false;
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(val)) return true;
    if (/^data:audio\/(webm|ogg|mp4|mpeg|wav);base64,/i.test(val)) return true;
    if (/^data:application\/pdf;base64,/i.test(val)) return true;
    if (/^data:text\/plain;base64,/i.test(val)) return true;
    try {
      const parsed = new URL(val);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  }

  function clearLoadingTimers() {
    loadingTimers.forEach((t) => {
      clearInterval(t);
      clearTimeout(t);
    });
    loadingTimers = [];
    loadingStarted = false;
  }

  // ---------- Auth & Guest Username Modal ----------
  function setMode(next) {
    mode = next;
    const isSignup = mode === 'signup';
    $('loginTab').classList.toggle('active', !isSignup);
    $('signupTab').classList.toggle('active', isSignup);
    $('usernameField').classList.toggle('hidden', !isSignup);
    $('confirmPasswordField').classList.toggle('hidden', !isSignup);
    /** @type {HTMLInputElement} */ ($('username')).required = isSignup;
    /** @type {HTMLInputElement} */ ($('confirmPassword')).required = isSignup;
    $('emailLabel').textContent = 'Email address';
    /** @type {HTMLInputElement} */ ($('email')).type = 'email';
    /** @type {HTMLInputElement} */ ($('email')).autocomplete = 'email';
    /** @type {HTMLInputElement} */ ($('email')).placeholder = 'you@example.com';
    $('submitAuth').textContent = isSignup ? 'Create Account' : 'Login';
    /** @type {HTMLInputElement} */ ($('password')).autocomplete = isSignup ? 'new-password' : 'current-password';
    $('authMessage').textContent = '';
    $('forgotLink').classList.toggle('hidden', isSignup);
  }

  let latestPlatformStats = {
    totalJoins: 0,
    totalActiveSeconds: 0,
    creationIso: CREATION_DATE_ISO,
  };

  async function refreshAuthInsights() {
    const now = new Date();
    if ($('authCopyright')) {
      $('authCopyright').textContent = getCopyrightText(now, 2026);
    }
    const remote = await getPlatformStatsRemote();
    if (remote) {
      latestPlatformStats = remote;
    }
    const view = computePlatformStats({
      totalJoins: latestPlatformStats.totalJoins,
      totalActiveSeconds: latestPlatformStats.totalActiveSeconds,
      creationIso: latestPlatformStats.creationIso || CREATION_DATE_ISO,
      nowDate: now,
    });
    if ($('statTotalUsers')) $('statTotalUsers').textContent = view.totalUsersText;
    if ($('statAvgTime')) $('statAvgTime').textContent = view.avgTimeText;
    if ($('statPerDay')) $('statPerDay').textContent = view.perDayText;
    if ($('statPerMonth')) $('statPerMonth').textContent = view.perMonthText;
    if ($('statPerYear')) $('statPerYear').textContent = view.perYearText;
  }

  function isProfileCurrentlyOnline(profile) {
    if (!profile) return false;
    if (currentUser && profile.userId === currentUser.$id) return true;
    if (!profile.online) return false;
    if (!profile.lastSeen) return true;
    const ms = Date.parse(profile.lastSeen);
    if (!Number.isFinite(ms)) return Boolean(profile.online);
    return Date.now() - ms < ONLINE_TIMEOUT_MS;
  }

  function mergeProfileIntoDirectory(doc) {
    if (!doc || !doc.userId) return;
    const prev = profilesById.get(doc.userId);
    profilesById.set(doc.userId, prev ? { ...prev, ...doc, photo: doc.photo !== undefined ? doc.photo : prev.photo } : doc);
  }

  async function refreshProfilesDirectory({ maxAgeMs = 0, includePhoto = false } = {}) {
    if (!currentUser) return;
    const now = Date.now();
    if (includePhoto) {
      if (maxAgeMs > 0 && lastProfilePhotosFetchAt > 0 && now - lastProfilePhotosFetchAt < maxAgeMs) {
        return;
      }
    } else if (maxAgeMs > 0 && lastProfilesFetchAt > 0 && now - lastProfilesFetchAt < maxAgeMs) {
      return;
    }

    try {
      const list = await listProfiles(60, { includePhoto });
      if (includePhoto) {
        lastProfilePhotosFetchAt = Date.now();
      }
      lastProfilesFetchAt = Date.now();
      list.forEach((p) => mergeProfileIntoDirectory(p));
      if (myProfile && myProfile.userId && !profilesById.has(myProfile.userId)) {
        profilesById.set(myProfile.userId, myProfile);
      }
      renderOnline();
      if (!$('groupChatScreen').classList.contains('hidden')) {
        const roster = getGroupRoster(currentGroupName);
        if ($('groupMembersCount')) $('groupMembersCount').textContent = String(roster.length);
        if (!$('groupMembersBackdrop').classList.contains('hidden')) renderGroupMembersList();
      }
    } catch {
      // Ignore if table not yet created
    }
  }

  function flushPendingActiveSeconds() {
    if (pendingActiveSeconds < 15) return;
    const secs = pendingActiveSeconds;
    pendingActiveSeconds = 0;
    addPlatformActiveSeconds(secs);
  }

  function trimToLastMessages(list, max = MAX_CHAT_MESSAGES) {
    if (!Array.isArray(list)) return list;
    if (list.length > max) {
      list.splice(0, list.length - max);
    }
    return list;
  }

  function refreshLivePresenceViews() {
    renderOnline();
    if (!$('groupChatScreen').classList.contains('hidden')) {
      const roster = getGroupRoster(currentGroupName);
      if ($('groupMembersCount')) $('groupMembersCount').textContent = String(roster.length);
      if (!$('groupMembersBackdrop').classList.contains('hidden')) renderGroupMembersList();
    }
    if (!$('chatScreen').classList.contains('hidden') && currentChatPeerId) {
      const isOnline = isProfileCurrentlyOnline(profilesById.get(currentChatPeerId));
      $('chatStatus').innerHTML = isOnline ? '<span class="dot"></span><span>Active now</span>' : '<span>Recently active</span>';
    }
    if (!$('friendsScreen').classList.contains('hidden')) {
      renderFriends();
    }
    if (!$('inboxScreen').classList.contains('hidden')) {
      renderInboxList();
    }
  }

  function clearPeerTypingState(userId, scope = '', targetKey = '') {
    if (!userId) return;
    let changed = false;
    for (const [k, entry] of typingPeersMap.entries()) {
      if (entry.userId !== userId) continue;
      if (scope && entry.scope !== scope) continue;
      if (targetKey && entry.targetKey !== targetKey) continue;
      if (entry.timerId) clearTimeout(entry.timerId);
      typingPeersMap.delete(k);
      changed = true;
    }
    if (changed) renderTypingIndicators();
  }

  function clearAllTypingStates() {
    for (const entry of typingPeersMap.values()) {
      if (entry.timerId) clearTimeout(entry.timerId);
    }
    typingPeersMap.clear();
    seenTypingTokens.clear();
    lastTypingSentAt = 0;
    lastTypingKey = '';
    hide('pmTypingRow');
    hide('groupTypingRow');
  }

  function renderTypingIndicators() {
    const now = Date.now();
    for (const [k, entry] of typingPeersMap.entries()) {
      if (entry.expiresAt <= now) {
        if (entry.timerId) clearTimeout(entry.timerId);
        typingPeersMap.delete(k);
      }
    }

    if (!$('chatScreen').classList.contains('hidden') && currentChatPeerId && currentUser) {
      let peerTyping = null;
      for (const entry of typingPeersMap.values()) {
        if (
          entry.scope === 'pm' &&
          entry.targetKey === currentUser.$id &&
          entry.userId === currentChatPeerId
        ) {
          peerTyping = entry;
          break;
        }
      }
      if (peerTyping) {
        if ($('pmTypingName')) {
          $('pmTypingName').textContent = (peerTyping.name || currentChatName || 'User') + ' is typing';
        }
        show('pmTypingRow');
      } else {
        hide('pmTypingRow');
      }
    } else {
      hide('pmTypingRow');
    }

    if (!$('groupChatScreen').classList.contains('hidden') && currentGroupName) {
      const typers = [];
      for (const entry of typingPeersMap.values()) {
        if (
          entry.scope === 'group' &&
          entry.targetKey === currentGroupName &&
          (!currentUser || entry.userId !== currentUser.$id)
        ) {
          typers.push(entry.name || 'Member');
        }
      }
      if (typers.length > 0) {
        let label = `${typers[0]} is typing`;
        if (typers.length === 2) {
          label = `${typers[0]} and ${typers[1]} are typing`;
        } else if (typers.length > 2) {
          label = `${typers[0]}, ${typers[1]} +${typers.length - 2} are typing`;
        }
        if ($('groupTypingName')) $('groupTypingName').textContent = label;
        show('groupTypingRow');
      } else {
        hide('groupTypingRow');
      }
    } else {
      hide('groupTypingRow');
    }
  }

  function ingestRemoteTypingStatus(profile) {
    if (!profile || !profile.userId) return;
    if (currentUser && profile.userId === currentUser.$id) return;
    if (profile.online === false) {
      clearPeerTypingState(profile.userId);
      return;
    }
    const raw = String(profile.typingStatus || '').trim();
    if (!raw) {
      clearPeerTypingState(profile.userId);
      return;
    }
    const prevRaw = seenTypingTokens.get(profile.userId);
    if (raw === prevRaw) return;
    seenTypingTokens.set(profile.userId, raw);

    const parts = raw.split('|');
    if (parts.length < 3) return;
    const scope = parts[0];
    const expiresAt = Number(parts[parts.length - 1]);
    const targetKey = parts.slice(1, -1).join('|');
    if ((scope !== 'group' && scope !== 'pm') || !targetKey || !Number.isFinite(expiresAt)) return;
    // Ignore stale tokens left over from an older session
    if (expiresAt < Date.now() - 60_000) return;

    clearPeerTypingState(profile.userId);
    const mapKey = `${scope}|${targetKey}|${profile.userId}`;
    const localExpiresAt = Date.now() + TYPING_TTL_MS;
    const timerId = setTimeout(() => {
      typingPeersMap.delete(mapKey);
      renderTypingIndicators();
    }, TYPING_TTL_MS + 100);

    typingPeersMap.set(mapKey, {
      userId: profile.userId,
      name: profile.name || 'Member',
      scope,
      targetKey,
      expiresAt: localExpiresAt,
      timerId,
    });
    renderTypingIndicators();
  }

  function notifyTypingActivity(scope, targetKey, hasText) {
    if (!sessionActive || !currentUser || !hasText || !scope || !targetKey) return;
    const now = Date.now();
    const key = `${scope}|${targetKey}`;
    if (lastTypingKey === key && now - lastTypingSentAt < TYPING_THROTTLE_MS) {
      return;
    }
    lastTypingKey = key;
    lastTypingSentAt = now;
    const token = `${scope}|${targetKey}|${now + TYPING_TTL_MS}`;
    updateTypingStatus(currentUser.$id, token).then((ok) => {
      if (ok) lastHeartbeatSentAt = Date.now();
    });
  }

  function upsertMsgInList(list, incomingRow, myId) {
    if (!Array.isArray(list) || !incomingRow || !incomingRow.$id) return { changed: false, isNew: false };
    const existingIdx = list.findIndex((m) => m.id === incomingRow.$id);
    const mapped = mapMessageRow(incomingRow, myId, []);
    if (existingIdx >= 0) {
      const prev = list[existingIdx];
      list[existingIdx] = {
        ...mapped,
        reactions: prev.reactions || mapped.reactions || {},
      };
      return { changed: true, isNew: false };
    }

    // Reconcile optimistic message if Realtime arrives before HTTP response
    const optIdx = list.findIndex(
      (m) =>
        m._optimistic &&
        m.senderId === incomingRow.senderId &&
        String(m.text || '') === String(mapped.text || '') &&
        ((!mapped.attachment && !m.attachment) ||
          (mapped.attachment && m.attachment && mapped.attachment.kind === m.attachment.kind))
    );
    if (optIdx >= 0) {
      const prev = list[optIdx];
      list[optIdx] = {
        ...mapped,
        reactions: prev.reactions || {},
      };
      trimToLastMessages(list);
      return { changed: true, isNew: false };
    }

    list.push(mapped);
    trimToLastMessages(list);
    return { changed: true, isNew: true, message: mapped };
  }

  function applyReactionEventToList(list, payload, isDelete) {
    if (!Array.isArray(list) || !payload || !payload.messageId || !payload.emoji) return false;
    const target = list.find((m) => m.id === payload.messageId);
    if (!target) return false;
    const actor = payload.userName || 'User';
    const next = { ...(target.reactions || {}) };
    const arr = Array.isArray(next[payload.emoji]) ? [...next[payload.emoji]] : [];
    const idx = arr.indexOf(actor);
    if (isDelete) {
      if (idx >= 0) arr.splice(idx, 1);
    } else if (idx < 0) {
      arr.push(actor);
    }
    if (arr.length === 0) delete next[payload.emoji];
    else next[payload.emoji] = arr;
    target.reactions = next;
    return true;
  }

  function syncInboxWithPrivateRow(row, isDelete) {
    if (!currentUser || !row || !row.$id) return { isNewIncoming: false, peerId: '' };
    const myId = currentUser.$id;
    if (row.senderId !== myId && row.receiverId !== myId) return { isNewIncoming: false, peerId: '' };

    const iAmSender = row.senderId === myId;
    const peerId = iAmSender ? row.receiverId : row.senderId;
    const peerProfile = profilesById.get(peerId);
    const peerName = (peerProfile && peerProfile.name) || (iAmSender ? row.receiverName : row.senderName) || 'User';

    let conv = cachedInboxConversations.find((c) => c.peerId === peerId);
    if (!conv && !isDelete) {
      conv = { peerId, name: peerName, unread: 0, messages: [] };
      cachedInboxConversations.push(conv);
    }
    if (!conv) return { isNewIncoming: false, peerId };

    let isNewIncoming = false;
    if (isDelete) {
      conv.messages = conv.messages.filter((m) => m.id !== row.$id);
    } else {
      const res = upsertMsgInList(conv.messages, row, myId);
      if (res.isNew && !iAmSender && currentChatPeerId !== peerId) {
        const readMap = getDmReadMap();
        const lastReadIso = readMap[peerId] || '';
        if (!lastReadIso || String(row.$createdAt || '') > lastReadIso) {
          conv.unread = (conv.unread || 0) + 1;
          isNewIncoming = true;
        }
      }
    }

    cachedInboxConversations.sort((a, b) => {
      const lastA = a.messages[a.messages.length - 1];
      const lastB = b.messages[b.messages.length - 1];
      return String((lastB && lastB.createdAt) || '').localeCompare(String((lastA && lastA.createdAt) || ''));
    });
    updateInboxBadge();
    if (!$('inboxScreen').classList.contains('hidden')) {
      renderInboxList();
    }
    return { isNewIncoming, peerId };
  }

  function handleRealtimeEvent(event) {
    if (!sessionActive || !currentUser || !event) return;
    const myId = currentUser.$id;
    const channels = Array.isArray(event.channels) ? event.channels.join('|') : '';
    const eventsStr = Array.isArray(event.events) ? event.events.join('|') : '';
    const isDelete = eventsStr.includes('.delete');
    const payload = event.payload;

    if (channels.includes(TABLES.PROFILES) && payload && payload.userId) {
      if (isDelete) {
        profilesById.delete(payload.userId);
        clearPeerTypingState(payload.userId);
      } else {
        mergeProfileIntoDirectory(payload);
        ingestRemoteTypingStatus(payload);
      }
      refreshLivePresenceViews();
      return;
    }

    if (channels.includes(TABLES.FRIENDSHIPS) && payload && payload.$id) {
      if (payload.fromUserId !== myId && payload.toUserId !== myId) return;
      if (isDelete) {
        cachedFriendships = cachedFriendships.filter((r) => r.$id !== payload.$id);
      } else {
        const idx = cachedFriendships.findIndex((r) => r.$id === payload.$id);
        if (idx >= 0) cachedFriendships[idx] = payload;
        else cachedFriendships.push(payload);
      }
      if (!$('friendsScreen').classList.contains('hidden')) renderFriends();
      if (!$('inboxScreen').classList.contains('hidden')) renderInboxList();
      return;
    }

    if (channels.includes(TABLES.GROUP_MESSAGES) && payload && payload.roomName) {
      const room = payload.roomName;
      if (!isDelete && payload.senderId && payload.senderId !== myId) {
        clearPeerTypingState(payload.senderId, 'group', room);
      }
      if (!loadedGroupRooms.has(room) && $('groupChatScreen').classList.contains('hidden')) return;
      const list = cachedGroupMessages[room] || (cachedGroupMessages[room] = []);
      let res = { changed: false, isNew: false };
      if (isDelete) {
        const nextList = list.filter((m) => m.id !== payload.$id);
        if (nextList.length !== list.length) {
          cachedGroupMessages[room] = nextList;
          res = { changed: true, isNew: false };
        }
      } else {
        res = upsertMsgInList(list, payload, myId);
      }
      if (res.changed && !$('groupChatScreen').classList.contains('hidden') && currentGroupName === room) {
        const isNewIncoming = Boolean(res.isNew && payload.senderId !== myId);
        if (isNewIncoming) playChatSound('receive');
        renderGroupChat({ scrollBottom: isNewIncoming });
      }
      return;
    }

    if (channels.includes(TABLES.PRIVATE_MESSAGES) && payload && payload.$id) {
      if (payload.senderId !== myId && payload.receiverId !== myId) return;
      const iAmSender = payload.senderId === myId;
      const peerId = iAmSender ? payload.receiverId : payload.senderId;
      if (!isDelete && !iAmSender) {
        clearPeerTypingState(peerId, 'pm', myId);
      }

      const { isNewIncoming } = syncInboxWithPrivateRow(payload, isDelete);

      const peerCache = pmMessagesByPeer.get(peerId);
      let pmRes = { changed: false, isNew: false };
      if (peerCache) {
        if (isDelete) {
          const filtered = peerCache.filter((m) => m.id !== payload.$id);
          if (filtered.length !== peerCache.length) {
            pmMessagesByPeer.set(peerId, filtered);
            if (currentChatPeerId === peerId) currentPmMessages = filtered;
            pmRes = { changed: true, isNew: false };
          }
        } else {
          pmRes = upsertMsgInList(peerCache, payload, myId);
        }
      } else if (currentChatPeerId === peerId) {
        pmRes = isDelete
          ? { changed: false, isNew: false }
          : upsertMsgInList(currentPmMessages, payload, myId);
      }

      if (!$('chatScreen').classList.contains('hidden') && currentChatPeerId === peerId) {
        if (pmRes.changed) {
          const incomingNow = Boolean(pmRes.isNew && !iAmSender);
          if (incomingNow) {
            playChatSound('receive');
            markConversationRead(peerId, { forceWrite: true });
          }
          renderChat({ scrollBottom: incomingNow });
        }
      } else if (isNewIncoming) {
        playChatSound('notify');
      }
      return;
    }

    if (channels.includes(TABLES.REACTIONS) && payload && payload.messageId) {
      if (payload.scope === 'group') {
        const list = cachedGroupMessages[payload.channelKey];
        if (applyReactionEventToList(list, payload, isDelete)) {
          if (!$('groupChatScreen').classList.contains('hidden') && currentGroupName === payload.channelKey) {
            renderGroupChat({ scrollBottom: false });
          }
        }
      } else if (payload.scope === 'pm') {
        let updated = applyReactionEventToList(currentPmMessages, payload, isDelete);
        for (const [peerId, msgs] of pmMessagesByPeer.entries()) {
          if (buildConversationKey(myId, peerId) === payload.channelKey) {
            if (msgs !== currentPmMessages) {
              updated = applyReactionEventToList(msgs, payload, isDelete) || updated;
            }
          }
        }
        if (updated && !$('chatScreen').classList.contains('hidden') && currentChatPeerId) {
          if (buildConversationKey(myId, currentChatPeerId) === payload.channelKey) {
            renderChat({ scrollBottom: false });
          }
        }
      }
    }
  }

  function startRealtimeAndPresence() {
    stopRealtimeAndPresence();
    if (!currentUser) return;

    const now = Date.now();
    if (now - lastHeartbeatSentAt > 30_000) {
      lastHeartbeatSentAt = now;
      updatePresenceHeartbeat(currentUser.$id);
    }

    heartbeatTimer = setInterval(() => {
      if (sessionActive && currentUser && document.visibilityState === 'visible') {
        lastHeartbeatSentAt = Date.now();
        updatePresenceHeartbeat(currentUser.$id);
      }
    }, HEARTBEAT_INTERVAL_MS);

    // Local-only 30s sweep so users flip from Online to Offline after 5 min with 0 Appwrite reads
    presenceSweepTimer = setInterval(() => {
      if (sessionActive && document.visibilityState === 'visible') {
        refreshLivePresenceViews();
      }
    }, PRESENCE_SWEEP_INTERVAL_MS);

    activeTickTimer = setInterval(() => {
      if (sessionActive && document.visibilityState === 'visible') {
        pendingActiveSeconds += 15;
      }
    }, 15_000);

    activeSecondsTimer = setInterval(() => {
      if (sessionActive) {
        flushPendingActiveSeconds();
      }
    }, ACTIVE_FLUSH_INTERVAL_MS);

    unsubGlobalRealtime = subscribeTableChanges(
      [
        TABLES.GROUP_MESSAGES,
        TABLES.PRIVATE_MESSAGES,
        TABLES.REACTIONS,
        TABLES.FRIENDSHIPS,
        TABLES.PROFILES,
      ],
      handleRealtimeEvent
    );
  }

  function stopRealtimeAndPresence() {
    clearInterval(heartbeatTimer);
    clearInterval(presenceSweepTimer);
    clearInterval(activeSecondsTimer);
    clearInterval(activeTickTimer);
    heartbeatTimer = null;
    presenceSweepTimer = null;
    activeSecondsTimer = null;
    activeTickTimer = null;
    clearAllTypingStates();
    flushPendingActiveSeconds();
    if (typeof unsubGlobalRealtime === 'function') {
      unsubGlobalRealtime();
      unsubGlobalRealtime = null;
    }
  }

  async function hydrateUserSessionState(user) {
    currentUser = user;
    const [profileDoc, settingsDoc] = await Promise.all([
      getUserProfile(user.$id),
      getUserSettings(user.$id),
    ]);

    myProfile = profileDoc
      ? {
          userId: user.$id,
          name: profileDoc.name || user.name || 'Aqofy User',
          bio: profileDoc.bio || '',
          age: profileDoc.age || '',
          gender: profileDoc.gender || '',
          country: profileDoc.country || '',
          photo: isSafeMediaOrDataUrl(profileDoc.photo) ? profileDoc.photo : '',
          online: true,
          isGuest: Boolean(profileDoc.isGuest),
        }
      : {
          userId: user.$id,
          name: user.name || 'Aqofy User',
          bio: '',
          age: '',
          gender: '',
          country: '',
          photo: '',
          online: true,
          isGuest: false,
        };

    mySettings = { ...defaultUserSettings(), ...(settingsDoc || {}) };
    applySettings(mySettings);

    await Promise.all([
      refreshProfilesDirectory(),
      loadFriendships(),
      loadInbox({ silent: true }),
    ]);
  }

  async function enterApp(user) {
    sessionActive = true;
    currentUser = user;
    const displayName = user.name || user.email || 'Guest';
    $('userName').textContent = displayName;
    if ($('hubUserName')) $('hubUserName').textContent = displayName;
    if ($('drawerProfileName')) $('drawerProfileName').textContent = displayName;

    hideAllScreens();
    show('loadingScreen');
    runLoading(async () => {
      await hydrateUserSessionState(user);
      refreshProfileUI();
      updateInboxBadge();
      startRealtimeAndPresence();
    });
  }

  async function performLogout() {
    const uid = currentUser ? currentUser.$id : '';
    sessionActive = false;
    stopRealtimeAndPresence();
    clearAppwriteClientCaches();
    await logoutSession(uid);

    currentUser = null;
    myProfile = { userId: '', name: 'Guest', bio: '', age: '', gender: '', country: '', photo: '', online: true, isGuest: false };
    mySettings = defaultUserSettings();
    cachedFriendships = [];
    cachedInboxConversations = [];
    currentPmMessages = [];
    pmMessagesByPeer.clear();
    cachedGroupMessages['Pakistan Chat'] = [];
    cachedGroupMessages['Global Chat'] = [];
    loadedGroupRooms.clear();
    loadedPmPeers.clear();
    lastProfilesFetchAt = 0;
    lastProfilePhotosFetchAt = 0;
    lastFriendshipsFetchAt = 0;
    lastInboxFetchAt = 0;
    lastHeartbeatSentAt = 0;
    profilesById.clear();

    clearLoadingTimers();
    if (typeof setPmEditTarget === 'function') setPmEditTarget(null);
    if (typeof setGroupEditTarget === 'function') setGroupEditTarget(null);
    closeEarnModal();
    closeComingSoonModal();
    closeMediaShareModal();
    closeMiniMediaPlayer();
    closeDrawer();
    hideAllScreens();
    show('authScreen');
    /** @type {HTMLFormElement} */ ($('authForm')).reset();
    setMode('login');
    refreshAuthInsights();
  }

  function runLoading(onHydrate) {
    clearLoadingTimers();
    loadingStarted = true;
    $('progressNumber').textContent = '0';
    $('progressBar').style.width = '0%';
    $('loadingStatus').textContent = 'Connecting to Aqofy…';

    let hydrated = false;
    const hydratePromise = Promise.resolve(onHydrate ? onHydrate() : null)
      .catch(() => {})
      .finally(() => {
        hydrated = true;
      });

    const stages = [
      [28, 'Checking Appwrite session…'],
      [58, 'Loading profile & friends…'],
      [84, 'Syncing live chat rooms…'],
      [100, 'Welcome to Aqofy!'],
    ];
    let current = 0;
    let value = 0;

    function step() {
      if (!loadingStarted) return;
      const [target, label] = stages[current];
      $('loadingStatus').textContent = label;
      const timer = setInterval(() => {
        if (!loadingStarted) {
          clearInterval(timer);
          return;
        }
        if (current === stages.length - 1 && !hydrated && value >= 94) {
          return;
        }
        value = Math.min(value + 3, target);
        $('progressNumber').textContent = String(value);
        $('progressBar').style.width = value + '%';
        if (value >= target) {
          clearInterval(timer);
          current++;
          if (current < stages.length) {
            const nextT = setTimeout(step, 30);
            loadingTimers.push(nextT);
          } else {
            hydratePromise.then(() => {
              const doneT = setTimeout(() => {
                clearLoadingTimers();
                showMainScreen('hubScreen');
              }, 160);
              loadingTimers.push(doneT);
            });
          }
        }
      }, 12);
      loadingTimers.push(timer);
    }
    step();
  }

  $('loginTab').addEventListener('click', () => setMode('login'));
  $('signupTab').addEventListener('click', () => setMode('signup'));

  let authBusy = false;
  $('authForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (authBusy) return;

    const emailVal = /** @type {HTMLInputElement} */ ($('email')).value.trim().toLowerCase();
    const password = /** @type {HTMLInputElement} */ ($('password')).value;
    const submitBtn = /** @type {HTMLButtonElement} */ ($('submitAuth'));

    if (mode === 'signup') {
      const username = /** @type {HTMLInputElement} */ ($('username')).value.trim();
      const confirmPassword = /** @type {HTMLInputElement} */ ($('confirmPassword')).value;
      const unameCheck = validateGuestUsername(username);
      if (!unameCheck.valid) {
        $('authMessage').textContent = unameCheck.error || 'Please choose a valid username.';
        return;
      }
      if (!emailVal || !emailVal.includes('@')) {
        $('authMessage').textContent = 'Please enter a valid email address.';
        return;
      }
      if (password.length < 8) {
        $('authMessage').textContent = 'Password must be at least 8 characters.';
        return;
      }
      if (password !== confirmPassword) {
        $('authMessage').textContent = 'Passwords do not match.';
        return;
      }

      authBusy = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating account…';
      $('authMessage').textContent = '';
      try {
        const user = await signUpWithEmail({ username: unameCheck.username, email: emailVal, password });
        await enterApp(user);
      } catch (err) {
        $('authMessage').textContent = getAppwriteErrorMessage(err, 'Unable to create account.');
      } finally {
        authBusy = false;
        submitBtn.disabled = false;
        if (mode === 'signup') submitBtn.textContent = 'Create Account';
      }
    } else {
      if (!emailVal || !emailVal.includes('@')) {
        $('authMessage').textContent = 'Please enter your registered email address.';
        return;
      }
      if (!password) {
        $('authMessage').textContent = 'Please enter your password.';
        return;
      }

      authBusy = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Logging in…';
      $('authMessage').textContent = '';
      try {
        const user = await loginWithEmail({ email: emailVal, password });
        await enterApp(user);
      } catch (err) {
        $('authMessage').textContent = getAppwriteErrorMessage(err, 'Invalid email or password.');
      } finally {
        authBusy = false;
        submitBtn.disabled = false;
        if (mode === 'login') submitBtn.textContent = 'Login';
      }
    }
  });

  // Guest Username Login Modal (Appwrite Anonymous Session)
  function openGuestModal() {
    /** @type {HTMLInputElement} */ ($('guestUsernameInput')).value = '';
    $('guestError').textContent = '';
    show('guestModalBackdrop');
    setTimeout(() => $('guestUsernameInput').focus(), 40);
  }
  function closeGuestModal() {
    hide('guestModalBackdrop');
  }
  $('guestLink').addEventListener('click', (e) => {
    e.preventDefault();
    openGuestModal();
  });
  $('guestCloseBtn').addEventListener('click', closeGuestModal);
  $('guestCancelBtn').addEventListener('click', closeGuestModal);
  $('guestModalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('guestModalBackdrop')) closeGuestModal();
  });
  $('guestUsernameInput').addEventListener('input', () => {
    if ($('guestError').textContent) $('guestError').textContent = '';
  });

  let guestBusy = false;
  $('guestForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (guestBusy) return;
    const res = validateGuestUsername(/** @type {HTMLInputElement} */ ($('guestUsernameInput')).value);
    if (!res.valid) {
      $('guestError').textContent = res.error || 'Please enter a valid username.';
      return;
    }
    guestBusy = true;
    try {
      const user = await loginAsGuest(res.username);
      closeGuestModal();
      await enterApp(user);
    } catch (err) {
      $('guestError').textContent = getAppwriteErrorMessage(err, 'Guest login failed. Check Appwrite Anonymous Auth settings.');
    } finally {
      guestBusy = false;
    }
  });

  // ---------- Coming Soon Modal ----------
  const ICON_CLOCK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>';
  const ICON_GAME =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="6" y1="11" x2="10" y2="11"/><line x1="8" y1="9" x2="8" y2="13"/><line x1="15" y1="12" x2="15.01" y2="12"/><line x1="18" y1="10" x2="18.01" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/></svg>';
  const ICON_CAMERA =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>';

  function openComingSoonModal(kind, customTitle, customHeadline, customDesc) {
    const iconBox = $('comingSoonIconBox');
    iconBox.className = 'cs-icon-box';
    if (kind === 'game') {
      iconBox.classList.add('game');
      iconBox.innerHTML = ICON_GAME;
      $('comingSoonTitle').textContent = 'Game Hub';
      $('comingSoonHeadline').textContent = 'Coming soon in a week!';
      $('comingSoonDesc').textContent = 'Play mini-games with friends right inside Aqofy. Launching within 7 days.';
    } else if (kind === 'picshare') {
      iconBox.classList.add('picshare');
      iconBox.innerHTML = ICON_CAMERA;
      $('comingSoonTitle').textContent = 'PicShare';
      $('comingSoonHeadline').textContent = 'Coming soon in a week!';
      $('comingSoonDesc').textContent = 'Share photos, stories, and moments with your community. Launching within 7 days.';
    } else {
      iconBox.innerHTML = ICON_CLOCK;
      $('comingSoonTitle').textContent = customTitle || 'Coming Soon';
      $('comingSoonHeadline').textContent = customHeadline || 'Feature coming soon';
      $('comingSoonDesc').textContent = customDesc || 'Stay tuned — this feature is currently under development on Aqofy.';
    }
    show('comingSoonBackdrop');
  }
  function closeComingSoonModal() {
    hide('comingSoonBackdrop');
  }
  $('comingSoonCloseX').addEventListener('click', closeComingSoonModal);
  $('comingSoonOkBtn').addEventListener('click', closeComingSoonModal);
  $('comingSoonBackdrop').addEventListener('click', (e) => {
    if (e.target === $('comingSoonBackdrop')) closeComingSoonModal();
  });

  // ---------- General Modals (Settings, Info, Forgot Password, Member Actions) ----------
  function openModal(title, body, options = {}) {
    modalMode = options.mode || 'info';
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = body;
    $('modalSave').textContent = options.saveText || 'Save';
    $('modalSave').classList.toggle('hidden', options.hideSave === true);
    show('modalBackdrop');
  }

  function showInfoModal(title, message) {
    openModal(title, '<p style="font-size:14px">' + escapeHtml(message) + '</p>', { mode: 'info', hideSave: true });
  }

  $('forgotLink').addEventListener('click', () => {
    openModal(
      'Reset Password',
      `
      <p>Enter your registered email address to receive a password reset link.</p>
      <div class="field"><label for="resetEmailInput">Email address</label><input id="resetEmailInput" type="email" placeholder="you@example.com"></div>
      <div id="resetMessage" class="message" role="status"></div>
    `,
      { mode: 'forgot', saveText: 'Send Reset Link' }
    );
  });

  function openRecoveryCompleteModal() {
    openModal(
      'Set New Password',
      `
      <p>Choose a strong new password for your Aqofy account.</p>
      <div class="field"><label for="recoveryNewPassword">New Password</label><input id="recoveryNewPassword" type="password" placeholder="At least 8 characters" minlength="8"></div>
      <div class="field"><label for="recoveryConfirmPassword">Confirm New Password</label><input id="recoveryConfirmPassword" type="password" placeholder="Re-enter new password" minlength="8"></div>
      <div id="recoveryMessage" class="message" role="status"></div>
    `,
      { mode: 'recovery-complete', saveText: 'Update Password' }
    );
  }

  // Hub 4 Boxes
  $('joinChatZone').addEventListener('click', () => {
    showMainScreen('roomsScreen');
    refreshProfilesDirectory({ maxAgeMs: PROFILES_TTL_MS });
  });
  $('joinGameHub').addEventListener('click', () => openComingSoonModal('game'));
  $('joinPicShare').addEventListener('click', () => openComingSoonModal('picshare'));
  if ($('hubLogoutBtn')) $('hubLogoutBtn').addEventListener('click', performLogout);

  // Earn Hub Typewriter
  function startEarnTypewriter() {
    stopEarnTypewriter();
    const text = 'Coming Soon 2027-2028';
    const target = $('earnTypedText');
    let index = 0;
    let deleting = false;
    target.textContent = '';

    function tick() {
      if ($('earnModalBackdrop').classList.contains('hidden')) return;
      if (!deleting) {
        index++;
        target.textContent = text.slice(0, index);
        if (index >= text.length) {
          deleting = true;
          earnTypingTimer = setTimeout(tick, 1400);
          return;
        }
        earnTypingTimer = setTimeout(tick, 95);
      } else {
        index--;
        target.textContent = text.slice(0, index);
        if (index <= 0) {
          deleting = false;
          earnTypingTimer = setTimeout(tick, 350);
          return;
        }
        earnTypingTimer = setTimeout(tick, 45);
      }
    }
    earnTypingTimer = setTimeout(tick, 180);
  }
  function stopEarnTypewriter() {
    if (earnTypingTimer) {
      clearTimeout(earnTypingTimer);
      earnTypingTimer = null;
    }
  }
  function closeEarnModal() {
    stopEarnTypewriter();
    hide('earnModalBackdrop');
  }
  $('joinEarnHub').addEventListener('click', () => {
    show('earnModalBackdrop');
    startEarnTypewriter();
  });
  $('earnCloseX').addEventListener('click', closeEarnModal);
  $('earnCloseBtn').addEventListener('click', closeEarnModal);
  $('earnModalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('earnModalBackdrop')) closeEarnModal();
  });

  // Drawer
  function openDrawer() {
    show('drawerBackdrop');
    $('drawer').classList.add('open');
  }
  function closeDrawer() {
    hide('drawerBackdrop');
    $('drawer').classList.remove('open');
  }
  document.querySelectorAll('[data-open-menu]').forEach((btn) => btn.addEventListener('click', openDrawer));
  $('closeMenu').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);
  $('logoutButton').addEventListener('click', performLogout);

  document.querySelectorAll('[data-menu]').forEach((button) =>
    button.addEventListener('click', () => {
      const item = /** @type {HTMLElement} */ (button).dataset.menu;
      closeDrawer();
      if (item === 'Groups') {
        showMainScreen('roomsScreen');
        refreshProfilesDirectory({ maxAgeMs: PROFILES_TTL_MS });
        return;
      }
      if (item === 'Friends') {
        openFriendsPage();
        return;
      }
      if (item === 'Inbox') {
        openInboxPage();
        return;
      }
      if (item === 'My Profile') {
        openProfilePage();
        return;
      }
      openComingSoonModal('feature', item, 'Coming soon', item + ' is coming soon on Aqofy.');
    })
  );

  document.querySelectorAll('[data-drawer-hub]').forEach((button) =>
    button.addEventListener('click', () => {
      const hub = /** @type {HTMLElement} */ (button).dataset.drawerHub;
      closeDrawer();
      if (hub === 'game') {
        openComingSoonModal('game');
      } else if (hub === 'picshare') {
        openComingSoonModal('picshare');
      } else if (hub === 'earn') {
        show('earnModalBackdrop');
        startEarnTypewriter();
      }
    })
  );

  document.querySelectorAll('[data-room]').forEach((button) =>
    button.addEventListener('click', () => {
      openGroupChatPage(/** @type {HTMLElement} */ (button).dataset.room);
    })
  );

  // Settings & Professional Web Audio Chat Sounds
  function getSettings() {
    return { ...defaultUserSettings(), ...mySettings };
  }
  function applySettings(settings) {
    const isDark = settings.theme === 'dark';
    document.body.classList.toggle('dark', isDark);
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#121212' : '#ffffff');
    try {
      localStorage.setItem(THEME_CACHE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }

  let audioCtx = null;
  let toastTimer = null;
  function showToast(msg) {
    const el = $('toastPill');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function playChatSound(kind) {
    try {
      if (getSettings().sounds === false) return;
      const win = /** @type {any} */ (window);
      const Ctx = win.AudioContext || win.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().then(() => synthesizeChatSound(audioCtx, kind)).catch(() => {});
        return;
      }
      synthesizeChatSound(audioCtx, kind);
    } catch {
      // Ignore audio blocks
    }
  }

  function openSettingsModal() {
    const settings = getSettings();
    pendingSettings = { ...settings };
    openModal(
      'Settings',
      `
      <p>Customize your Aqofy appearance and privacy preferences.</p>
      <div class="field"><label for="themeChoice">Appearance</label>
      <select id="themeChoice" style="width:100%;padding:12px;border-radius:8px;background:#fff;color:#1c1e21;border:1px solid #dddfe2">
        <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Light Theme</option>
        <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Dark Theme</option>
      </select></div>
      <label style="display:flex;gap:10px;align-items:center;color:var(--text);font-size:14px;cursor:pointer"><input id="notifyChoice" type="checkbox" ${settings.notifications ? 'checked' : ''}> Enable browser notifications</label>
      <div class="switch-row"><span>Message Sounds<small>Play crisp chat chimes for sending, receiving, and reactions.</small></span><label class="switch"><input id="soundsChoice" type="checkbox" ${settings.sounds ? 'checked' : ''}><span class="track"></span></label></div>
      <div class="switch-row"><span>PMs / DMs<small>Allow other users to send you private messages.</small></span><label class="switch"><input id="pmsChoice" type="checkbox" ${settings.pms ? 'checked' : ''}><span class="track"></span></label></div>
      <div class="switch-row"><span>Users Can Add You<small>Allow other users to send you friend requests.</small></span><label class="switch"><input id="canAddChoice" type="checkbox" ${settings.canAdd ? 'checked' : ''}><span class="track"></span></label></div>`,
      { mode: 'settings', saveText: 'Save' }
    );
  }
  document.querySelectorAll('[data-open-settings]').forEach((btn) => btn.addEventListener('click', openSettingsModal));

  $('modalClose').addEventListener('click', () => hide('modalBackdrop'));
  $('modalBackdrop').addEventListener('click', (event) => {
    if (event.target === $('modalBackdrop')) hide('modalBackdrop');
  });
  $('modalSave').addEventListener('click', async () => {
    if (modalMode === 'settings' && $('themeChoice')) {
      const prevSounds = getSettings().sounds;
      pendingSettings.theme = /** @type {HTMLSelectElement} */ ($('themeChoice')).value;
      pendingSettings.notifications = /** @type {HTMLInputElement} */ ($('notifyChoice')).checked;
      if ($('soundsChoice')) pendingSettings.sounds = /** @type {HTMLInputElement} */ ($('soundsChoice')).checked;
      if ($('pmsChoice')) pendingSettings.pms = /** @type {HTMLInputElement} */ ($('pmsChoice')).checked;
      if ($('canAddChoice')) pendingSettings.canAdd = /** @type {HTMLInputElement} */ ($('canAddChoice')).checked;
      mySettings = { ...mySettings, ...pendingSettings };
      applySettings(mySettings);
      if (mySettings.sounds && !prevSounds) playChatSound('notify');
      hide('modalBackdrop');
      if (currentUser) {
        saveUserSettings(currentUser.$id, mySettings).catch((err) => {
          showToast(getAppwriteErrorMessage(err, 'Could not sync settings.'));
        });
      }
      renderFriends();
      return;
    }
    if (modalMode === 'forgot') {
      const emailVal = ((/** @type {HTMLInputElement} */ ($('resetEmailInput')) && /** @type {HTMLInputElement} */ ($('resetEmailInput')).value) || '').trim().toLowerCase();
      if (!emailVal || !emailVal.includes('@')) {
        $('resetMessage').textContent = 'Please enter a valid email address.';
        return;
      }
      try {
        await sendPasswordRecoveryEmail(emailVal);
        hide('modalBackdrop');
        showInfoModal(
          'Check Your Email',
          'If an account exists for that email address, a password reset link has been sent.'
        );
      } catch (err) {
        $('resetMessage').textContent = getAppwriteErrorMessage(err, 'Could not send reset email.');
      }
      return;
    }
    if (modalMode === 'recovery-complete' && recoveryParams) {
      const nextPass = (/** @type {HTMLInputElement} */ ($('recoveryNewPassword')) && /** @type {HTMLInputElement} */ ($('recoveryNewPassword')).value) || '';
      const nextConfirm = (/** @type {HTMLInputElement} */ ($('recoveryConfirmPassword')) && /** @type {HTMLInputElement} */ ($('recoveryConfirmPassword')).value) || '';
      if (nextPass.length < 8) {
        $('recoveryMessage').textContent = 'Password must be at least 8 characters.';
        return;
      }
      if (nextPass !== nextConfirm) {
        $('recoveryMessage').textContent = 'Passwords do not match.';
        return;
      }
      try {
        await completePasswordRecovery({
          userId: recoveryParams.userId,
          secret: recoveryParams.secret,
          password: nextPass,
        });
        recoveryParams = null;
        hide('modalBackdrop');
        showInfoModal('Password Updated', 'Your password has been updated. You can now log in.');
      } catch (err) {
        $('recoveryMessage').textContent = getAppwriteErrorMessage(err, 'Password reset link expired or invalid.');
      }
      return;
    }
    hide('modalBackdrop');
  });

  // Apply cached theme right away before Appwrite loads
  try {
    const cachedTheme = localStorage.getItem(THEME_CACHE_KEY);
    if (cachedTheme === 'dark' || cachedTheme === 'light') {
      applySettings({ ...defaultUserSettings(), theme: cachedTheme });
    }
  } catch {
    // ignore
  }

  // ---------- Lightbox ----------
  function openLightbox(url, name) {
    if (!isSafeMediaOrDataUrl(url) && !isSafeGifMediaUrl(url)) return;
    /** @type {HTMLImageElement} */ ($('lightboxImg')).src = url;
    /** @type {HTMLImageElement} */ ($('lightboxImg')).alt = name || 'Preview';
    show('lightboxBackdrop');
  }
  function closeLightbox() {
    hide('lightboxBackdrop');
    /** @type {HTMLImageElement} */ ($('lightboxImg')).src = '';
  }
  $('lightboxClose').addEventListener('click', closeLightbox);
  $('lightboxBackdrop').addEventListener('click', (e) => {
    if (e.target === $('lightboxBackdrop')) closeLightbox();
  });

  // ---------- Friends page (Appwrite Live) ----------
  let friendsTab = 'friends';
  let friendQuery = '';
  /** @type {any[]} */
  let addSearchResults = [];

  async function loadFriendships({ maxAgeMs = 0 } = {}) {
    if (!currentUser) return [];
    const now = Date.now();
    if (maxAgeMs > 0 && lastFriendshipsFetchAt > 0 && now - lastFriendshipsFetchAt < maxAgeMs) {
      return cachedFriendships;
    }
    try {
      cachedFriendships = await listMyFriendships(currentUser.$id);
      lastFriendshipsFetchAt = Date.now();
      return cachedFriendships;
    } catch {
      return cachedFriendships;
    }
  }

  function buildFriendsViewData() {
    const me = currentUser ? currentUser.$id : '';
    const friends = [];
    const requests = [];
    const blocked = [];
    const connectedIds = new Set([me]);

    for (const row of cachedFriendships) {
      const iAmSender = row.fromUserId === me;
      const peerId = iAmSender ? row.toUserId : row.fromUserId;
      const peerProfile = profilesById.get(peerId);
      const peerName = (peerProfile && peerProfile.name) || (iAmSender ? row.toName : row.fromName) || 'Aqofy User';
      const peerOnline = isProfileCurrentlyOnline(peerProfile);
      connectedIds.add(peerId);

      if (row.status === 'accepted') {
        friends.push({
          rowId: row.$id,
          userId: peerId,
          name: peerName,
          status: peerOnline ? 'Online now' : 'Offline',
          online: peerOnline,
        });
      } else if (row.status === 'pending') {
        requests.push({
          rowId: row.$id,
          userId: peerId,
          name: peerName,
          incoming: !iAmSender,
          status: iAmSender ? 'Request sent (pending)' : 'Sent you a friend request',
          online: peerOnline,
        });
      } else if (row.status === 'blocked' && iAmSender) {
        blocked.push({
          rowId: row.$id,
          userId: peerId,
          name: peerName,
          status: 'Blocked',
          online: false,
        });
      }
    }

    const suggestions = addSearchResults
      .filter((p) => p && p.userId && !connectedIds.has(p.userId))
      .map((p) => ({
        userId: p.userId,
        name: p.name || 'Aqofy User',
        status: p.country ? `From ${p.country}` : p.bio ? formatBioSnippet(p.bio) : 'Aqofy Member',
        online: isProfileCurrentlyOnline(p),
      }));

    return { friends, requests, blocked, suggestions };
  }

  let lastAddSearchKey = '';
  async function refreshAddSearch() {
    if (!currentUser) return;
    const cleanQ = String(friendQuery || '').trim().toLowerCase();
    if (!cleanQ && profilesById.size > 0 && lastAddSearchKey === '' && Date.now() - lastProfilesFetchAt < PROFILES_TTL_MS) {
      addSearchResults = Array.from(profilesById.values());
      if (!$('friendsScreen').classList.contains('hidden')) renderFriends();
      return;
    }
    try {
      addSearchResults = await searchProfiles(friendQuery, 30);
      lastAddSearchKey = cleanQ;
    } catch {
      addSearchResults = Array.from(profilesById.values());
    }
    if (!$('friendsScreen').classList.contains('hidden')) {
      renderFriends();
    }
  }

  async function refreshFriendshipsAndInboxUI() {
    await loadFriendships();
    if (!$('friendsScreen').classList.contains('hidden')) renderFriends();
    if (!$('inboxScreen').classList.contains('hidden')) renderInboxList();
  }

  function renderFriends() {
    const data = buildFriendsViewData();
    const list = $('friendsList');
    $('friendsSearchWrap').classList.toggle('hidden', friendsTab !== 'add');
    document.querySelectorAll('[data-friends-tab]').forEach((b) =>
      b.classList.toggle('active', /** @type {HTMLElement} */ (b).dataset.friendsTab === friendsTab)
    );
    let items = [];
    const actions = friendsTab;
    if (friendsTab === 'friends') items = data.friends;
    else if (friendsTab === 'requests') items = data.requests;
    else if (friendsTab === 'blocked') items = data.blocked;
    else items = data.suggestions;

    const mySt = getSettings();
    if (friendsTab === 'add' && !mySt.canAdd) {
      list.innerHTML = '<div class="empty-state">Users Can Add You is turned off. To allow friend requests, enable it in Settings.</div>';
      return;
    }
    if (!items.length) {
      const emptyText =
        friendsTab === 'friends'
          ? 'No friends yet. Add real users from the Add tab.'
          : friendsTab === 'requests'
          ? 'No friend requests right now.'
          : friendsTab === 'blocked'
          ? 'No blocked users.'
          : 'No matching users found yet.';
      list.innerHTML = '<div class="empty-state">' + emptyText + '</div>';
      return;
    }
    list.innerHTML = items
      .map((person, i) => {
        let btns = '';
        if (actions === 'friends') {
          btns =
            '<button class="mini-btn primary" data-action="chat" data-index="' + i + '" type="button">Chat</button>' +
            '<button class="mini-btn gray" data-action="unfriend" data-index="' + i + '" type="button">Unfriend</button>' +
            '<button class="mini-btn red" data-action="block" data-index="' + i + '" type="button">Block</button>';
        }
        if (actions === 'requests') {
          if (person.incoming) {
            btns =
              '<button class="mini-btn primary" data-action="accept" data-index="' + i + '" type="button">Accept</button>' +
              '<button class="mini-btn gray" data-action="decline" data-index="' + i + '" type="button">Decline</button>';
          } else {
            btns = '<button class="mini-btn gray" data-action="cancel" data-index="' + i + '" type="button">Cancel</button>';
          }
        }
        if (actions === 'blocked') {
          btns = '<button class="mini-btn primary" data-action="unblock" data-index="' + i + '" type="button">Unblock</button>';
        }
        if (actions === 'add') {
          btns = '<button class="mini-btn primary" data-action="add" data-index="' + i + '" type="button">Add Friend</button>';
        }
        return (
          '<div class="person-card"><span class="person-avatar ' +
          (person.online ? 'online' : '') +
          '">' +
          escapeHtml(avatarLetter(person.name)) +
          '</span><div class="person-info"><strong>' +
          escapeHtml(person.name) +
          '</strong><small>' +
          escapeHtml(person.status) +
          '</small></div><div class="person-actions">' +
          btns +
          '</div></div>'
        );
      })
      .join('');

    function askConfirm(title, msg, okText, isDanger, onOk) {
      $('confirmTitle').textContent = title;
      $('confirmMsg').textContent = msg;
      const okBtn = $('confirmOk');
      okBtn.textContent = okText || 'Okay';
      okBtn.classList.toggle('danger', !!isDanger);
      show('confirmBackdrop');
      const close = () => hide('confirmBackdrop');
      $('confirmCancel').onclick = close;
      $('confirmBackdrop').onclick = (e) => {
        if (/** @type {HTMLElement} */ (e.target).id === 'confirmBackdrop') close();
      };
      okBtn.onclick = () => {
        close();
        onOk();
      };
    }

    async function doFriendAction(action, person) {
      if (!currentUser || !person) return;
      const snapshot = [...cachedFriendships];

      // Optimistic local update for instant 0ms response
      if (action === 'accept') {
        cachedFriendships = cachedFriendships.map((r) =>
          r.$id === person.rowId ? { ...r, status: 'accepted' } : r
        );
        showToast('Friend request accepted');
      } else if (action === 'decline' || action === 'cancel' || action === 'unfriend' || action === 'unblock') {
        cachedFriendships = cachedFriendships.filter((r) => r.$id !== person.rowId);
        showToast(action === 'unblock' ? 'User unblocked' : 'Updated');
      } else if (action === 'block') {
        cachedFriendships = cachedFriendships.filter((r) => r.$id !== person.rowId);
        const optId = 'opt_blk_' + Date.now();
        cachedFriendships.push({
          $id: optId,
          fromUserId: currentUser.$id,
          fromName: myProfile.name || 'Aqofy User',
          toUserId: person.userId,
          toName: person.name,
          status: 'blocked',
        });
        showToast('User blocked');
      } else if (action === 'add') {
        const optId = 'opt_req_' + Date.now();
        cachedFriendships.push({
          $id: optId,
          fromUserId: currentUser.$id,
          fromName: myProfile.name || 'Aqofy User',
          toUserId: person.userId,
          toName: person.name,
          status: 'pending',
        });
        showToast('Friend request sent');
      }
      renderFriends();

      try {
        if (action === 'accept') {
          await acceptFriendRequest(person.rowId);
        } else if (action === 'decline' || action === 'cancel' || action === 'unfriend' || action === 'unblock') {
          await removeFriendship(person.rowId);
        } else if (action === 'block') {
          const created = await blockUserRelationship({
            fromUserId: currentUser.$id,
            fromName: myProfile.name || 'Aqofy User',
            toUserId: person.userId,
            toName: person.name,
            existingRowId: person.rowId,
          });
          cachedFriendships = cachedFriendships.map((r) =>
            String(r.$id || '').startsWith('opt_blk_') && r.toUserId === person.userId ? created : r
          );
        } else if (action === 'add') {
          const created = await sendFriendRequest({
            fromUserId: currentUser.$id,
            fromName: myProfile.name || 'Aqofy User',
            toUserId: person.userId,
            toName: person.name,
          });
          cachedFriendships = cachedFriendships.map((r) =>
            String(r.$id || '').startsWith('opt_req_') && r.toUserId === person.userId ? created : r
          );
        }
      } catch (err) {
        cachedFriendships = snapshot;
        renderFriends();
        showToast(getAppwriteErrorMessage(err, 'Unable to update friend status.'));
      }
    }

    list.querySelectorAll('[data-action]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const el = /** @type {HTMLElement} */ (btn);
        const action = el.dataset.action;
        const idx = Number(el.dataset.index);
        const person = items[idx];
        if (!person) return;
        if (action === 'chat') {
          if (!getSettings().pms) {
            showInfoModal('PMs Turned Off', 'PMs / DMs are turned off. Please enable PMs in Settings to start a chat.');
            return;
          }
          openChatPage({ userId: person.userId, name: person.name });
          return;
        }
        const map = {
          add: ['Add Friend?', 'Send a friend request to ' + person.name + '?', 'Send', false],
          accept: ['Accept Request?', 'Do you want to accept the friend request from ' + person.name + '?', 'Accept', false],
          decline: ['Decline Request?', 'Do you want to decline the friend request from ' + person.name + '?', 'Decline', false],
          cancel: ['Cancel Request?', 'Cancel your friend request to ' + person.name + '?', 'Cancel', false],
          unfriend: ['Remove Friend?', 'Do you want to remove ' + person.name + ' from your friends?', 'Remove', true],
          block: ['Block User?', 'Do you want to block ' + person.name + '? This user will no longer be able to message you.', 'Block', true],
          unblock: ['Unblock User?', 'Do you want to unblock ' + person.name + '?', 'Unblock', false],
        };
        const c = map[action];
        if (!c) return;
        askConfirm(c[0], c[1], c[2], c[3], () => doFriendAction(action, person));
      })
    );
  }

  async function openFriendsPage() {
    hideAllScreens();
    show('friendsScreen');
    renderFriends();
    const tasks = [];
    if (!lastFriendshipsFetchAt || Date.now() - lastFriendshipsFetchAt >= FRIENDSHIPS_TTL_MS) {
      tasks.push(loadFriendships({ maxAgeMs: FRIENDSHIPS_TTL_MS }));
    }
    if (!lastProfilesFetchAt || Date.now() - lastProfilesFetchAt >= PROFILES_TTL_MS) {
      tasks.push(refreshProfilesDirectory({ maxAgeMs: PROFILES_TTL_MS }));
    }
    if (tasks.length) {
      await Promise.all(tasks);
      if (friendsTab === 'add') await refreshAddSearch();
      renderFriends();
    } else if (friendsTab === 'add') {
      await refreshAddSearch();
    }
  }

  document.querySelectorAll('[data-friends-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      friendsTab = /** @type {HTMLElement} */ (b).dataset.friendsTab;
      if (friendsTab === 'add') {
        refreshAddSearch();
      } else {
        renderFriends();
      }
    })
  );
  let friendSearchTimer = null;
  $('friendSearchBtn').addEventListener('click', () => {
    friendQuery = /** @type {HTMLInputElement} */ ($('friendSearch')).value;
    refreshAddSearch();
  });
  $('friendSearch').addEventListener('input', () => {
    friendQuery = /** @type {HTMLInputElement} */ ($('friendSearch')).value;
    clearTimeout(friendSearchTimer);
    friendSearchTimer = setTimeout(refreshAddSearch, 240);
  });

  // ---------- Legal Media Share & Draggable Mini Media Player ----------
  let miniMediaState = {
    open: false,
    minimized: false,
    x: 0,
    y: 0,
    positioned: false,
    media: null,
  };
  let activeMediaShareCallback = null;

  function platformBadgeLabel(platform) {
    switch (platform) {
      case 'youtube':
        return 'YT';
      case 'instagram':
        return 'IG';
      case 'facebook':
        return 'FB';
      case 'tiktok':
        return 'TT';
      case 'dailymotion':
        return 'DM';
      case 'netflix':
        return 'NF';
      default:
        return 'MV';
    }
  }

  function applyMiniMediaPosition() {
    const player = $('miniMediaPlayer');
    if (!player || player.classList.contains('hidden')) return;
    const rect = player.getBoundingClientRect();
    const width = rect.width || (window.innerWidth <= 480 ? Math.min(286, window.innerWidth - 16) : 316);
    const height = rect.height || (miniMediaState.minimized ? 96 : 248);

    if (!miniMediaState.positioned) {
      miniMediaState.x = Math.max(8, window.innerWidth - width - 14);
      miniMediaState.y = window.innerWidth <= 650 ? 64 : 74;
      miniMediaState.positioned = true;
    }

    const clamped = clampFloatingRect({
      x: miniMediaState.x,
      y: miniMediaState.y,
      width,
      height,
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      margin: 8,
    });
    miniMediaState.x = clamped.x;
    miniMediaState.y = clamped.y;
    player.style.left = clamped.x + 'px';
    player.style.top = clamped.y + 'px';
  }

  function setMiniMediaMinimized(minimized) {
    miniMediaState.minimized = Boolean(minimized);
    const player = $('miniMediaPlayer');
    const minBtn = $('miniMediaMinimizeBtn');
    const audioBar = $('miniMediaAudioBar');
    if (!player) return;

    player.classList.toggle('minimized', miniMediaState.minimized);
    if (audioBar) audioBar.classList.toggle('hidden', !miniMediaState.minimized);
    if (minBtn) {
      minBtn.setAttribute('aria-label', miniMediaState.minimized ? 'Expand mini player' : 'Minimize mini player');
      minBtn.setAttribute('title', miniMediaState.minimized ? 'Expand player' : 'Minimize / Audio bar');
    }
    requestAnimationFrame(applyMiniMediaPosition);
  }

  function closeMiniMediaPlayer() {
    miniMediaState.open = false;
    miniMediaState.media = null;
    const player = $('miniMediaPlayer');
    const wrap = $('miniMediaFrameWrap');
    if (wrap) wrap.innerHTML = '';
    if (player) {
      player.classList.add('hidden');
      player.classList.remove('minimized');
    }
  }

  function openMiniMediaPlayer(media) {
    if (!media) return;
    const player = $('miniMediaPlayer');
    const wrap = $('miniMediaFrameWrap');
    const legalCard = $('miniMediaLegalCard');
    const footerBar = $('miniMediaFooterBar');
    if (!player || !wrap || !legalCard) return;

    miniMediaState.open = true;
    miniMediaState.media = media;

    $('miniMediaTitle').textContent = media.label + ' Player';
    $('miniMediaSubtitle').textContent = media.canEmbed ? media.legalNote || 'Official Embed' : 'Official Platform Link';
    /** @type {HTMLAnchorElement} */ ($('miniMediaExternalLink')).href = media.url;
    /** @type {HTMLAnchorElement} */ ($('miniMediaFooterOpen')).href = media.url;
    $('miniMediaFooterNote').textContent = 'Official ' + media.label + ' embed';
    $('miniAudioBarText').textContent = media.label + ' · Audio / Mini Mode';

    player.dataset.platform = media.platform || 'youtube';
    wrap.innerHTML = '';

    if (media.canEmbed && media.embedUrl) {
      wrap.classList.remove('hidden');
      legalCard.classList.add('hidden');
      if (footerBar) footerBar.classList.remove('hidden');

      const placeholder = document.createElement('div');
      placeholder.className = 'mini-frame-placeholder';
      placeholder.innerHTML =
        '<span class="media-platform-mark ' +
        escapeHtml(media.platform) +
        '">' +
        escapeHtml(platformBadgeLabel(media.platform)) +
        '</span><span>Loading official ' +
        escapeHtml(media.label) +
        ' player…</span>';
      wrap.appendChild(placeholder);

      const iframe = document.createElement('iframe');
      iframe.className = 'mini-media-iframe';
      iframe.src = media.embedUrl;
      iframe.title = media.label + ' official media player';
      iframe.loading = 'lazy';
      iframe.allow = 'autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen';
      iframe.referrerPolicy = 'strict-origin-when-cross-origin';
      wrap.appendChild(iframe);
    } else {
      wrap.classList.add('hidden');
      legalCard.classList.remove('hidden');
      if (footerBar) footerBar.classList.add('hidden');
      const mark = $('miniLegalMark');
      if (mark) {
        mark.className = 'media-platform-mark ' + (media.platform || 'netflix');
        mark.textContent = platformBadgeLabel(media.platform);
      }
      $('miniLegalPlatform').textContent = media.label;
      $('miniLegalDesc').textContent = media.drmProtected
        ? 'Netflix streams are protected by official DRM and cannot be embedded outside Netflix. Open safely on the official Netflix app or site.'
        : 'This ' + media.label + ' link cannot play inside a third-party frame. Open it directly on ' + media.label + '.';
      const openBtn = /** @type {HTMLAnchorElement} */ ($('miniLegalOpenBtn'));
      openBtn.href = media.url;
      openBtn.textContent = 'Open on ' + media.label;
    }

    player.classList.remove('hidden');
    setMiniMediaMinimized(false);
    requestAnimationFrame(applyMiniMediaPosition);
  }

  function setupMiniMediaDrag() {
    const player = $('miniMediaPlayer');
    const dragBar = $('miniMediaDragBar');
    if (!player || !dragBar) return;

    let dragging = false;
    let pointerId = null;
    let startClientX = 0;
    let startClientY = 0;
    let startX = 0;
    let startY = 0;

    dragBar.addEventListener('pointerdown', (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      if (target.closest('button') || target.closest('a')) return;
      dragging = true;
      pointerId = e.pointerId;
      startClientX = e.clientX;
      startClientY = e.clientY;
      startX = miniMediaState.x;
      startY = miniMediaState.y;
      player.classList.add('dragging');
      if (dragBar.setPointerCapture) {
        try {
          dragBar.setPointerCapture(pointerId);
        } catch {
          // ignore
        }
      }
      e.preventDefault();
    });

    dragBar.addEventListener('pointermove', (e) => {
      if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
      const rect = player.getBoundingClientRect();
      const clamped = clampFloatingRect({
        x: startX + (e.clientX - startClientX),
        y: startY + (e.clientY - startClientY),
        width: rect.width || 310,
        height: rect.height || 220,
        viewportW: window.innerWidth,
        viewportH: window.innerHeight,
        margin: 8,
      });
      miniMediaState.x = clamped.x;
      miniMediaState.y = clamped.y;
      player.style.left = clamped.x + 'px';
      player.style.top = clamped.y + 'px';
    });

    function endDrag(e) {
      if (!dragging) return;
      if (pointerId !== null && e.pointerId !== pointerId) return;
      dragging = false;
      player.classList.remove('dragging');
      if (dragBar.releasePointerCapture && pointerId !== null) {
        try {
          dragBar.releasePointerCapture(pointerId);
        } catch {
          // ignore
        }
      }
      pointerId = null;
    }

    dragBar.addEventListener('pointerup', endDrag);
    dragBar.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', () => {
      if (miniMediaState.open) applyMiniMediaPosition();
    });
  }

  setupMiniMediaDrag();
  $('miniMediaMinimizeBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    setMiniMediaMinimized(!miniMediaState.minimized);
  });
  $('miniMediaExpandBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    setMiniMediaMinimized(false);
  });
  $('miniMediaCloseBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    closeMiniMediaPlayer();
  });

  function openMediaShareModal(onSubmitCb) {
    activeMediaShareCallback = onSubmitCb;
    /** @type {HTMLInputElement} */ ($('mediaLinkInput')).value = '';
    /** @type {HTMLInputElement} */ ($('mediaCaptionInput')).value = '';
    $('mediaShareError').textContent = '';
    show('mediaShareBackdrop');
    setTimeout(() => $('mediaLinkInput').focus(), 40);
  }

  function closeMediaShareModal() {
    activeMediaShareCallback = null;
    hide('mediaShareBackdrop');
  }

  $('mediaShareCloseX').addEventListener('click', closeMediaShareModal);
  $('mediaShareCancelBtn').addEventListener('click', closeMediaShareModal);
  $('mediaShareBackdrop').addEventListener('click', (e) => {
    if (e.target === $('mediaShareBackdrop')) closeMediaShareModal();
  });
  $('mediaLinkInput').addEventListener('input', () => {
    if ($('mediaShareError').textContent) $('mediaShareError').textContent = '';
  });
  $('mediaShareForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const rawUrl = /** @type {HTMLInputElement} */ ($('mediaLinkInput')).value.trim();
    const caption = /** @type {HTMLInputElement} */ ($('mediaCaptionInput')).value.trim();
    const parsed = parseSupportedMediaUrl(rawUrl);
    if (!parsed) {
      $('mediaShareError').textContent = 'Enter a valid official YouTube, Instagram, Facebook, TikTok, Dailymotion, or Netflix link.';
      return;
    }
    const text = caption ? caption + '\n' + parsed.url : parsed.url;
    const cb = activeMediaShareCallback;
    closeMediaShareModal();
    if (cb) cb(text);
  });

  function renderTextSegmentWithGifEmojisHtml(segment, imgClass = 'inline-gif-emoji') {
    const parts = tokenizeCustomGifEmojis(segment);
    if (!parts.length) return '';
    return parts
      .map((part) => {
        if (part.type !== 'gif_emoji') {
          return escapeHtml(part.value);
        }
        const item = part.item;
        return (
          '<img class="' +
          imgClass +
          '" src="' +
          escapeHtml(item.url) +
          '" alt="' +
          escapeHtml(item.token) +
          '" title="' +
          escapeHtml(item.label) +
          '" loading="eager" decoding="async" referrerpolicy="no-referrer">'
        );
      })
      .join('');
  }

  function formatMessageTextHtml(text) {
    const raw = String(text || '');
    if (!raw) return '';
    const urlRegex = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;
    let out = '';
    let lastIdx = 0;
    let match;
    while ((match = urlRegex.exec(raw)) !== null) {
      if (match.index > lastIdx) {
        out += renderTextSegmentWithGifEmojisHtml(raw.slice(lastIdx, match.index));
      }
      const token = match[0];
      const cleaned = token.replace(/[),.;!?]+$/, '');
      const trailing = token.slice(cleaned.length);
      if (/^https?:\/\//i.test(cleaned)) {
        out +=
          '<a class="bubble-link" href="' +
          escapeHtml(cleaned) +
          '" target="_blank" rel="noopener noreferrer">' +
          escapeHtml(cleaned) +
          '</a>' +
          renderTextSegmentWithGifEmojisHtml(trailing);
      } else {
        out += renderTextSegmentWithGifEmojisHtml(token);
      }
      lastIdx = urlRegex.lastIndex;
    }
    if (lastIdx < raw.length) {
      out += renderTextSegmentWithGifEmojisHtml(raw.slice(lastIdx));
    }
    return '<div class="bubble-text">' + out.replace(/\n/g, '<br>') + '</div>';
  }

  function renderMediaShareCardsHtml(msg) {
    if (!msg || msg.deleted || !msg.text) return '';
    const links = extractMediaLinksFromText(msg.text);
    if (!links.length) return '';
    const playSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
    const extSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';

    return links
      .map((media) => {
        const actionLabel = media.canEmbed ? 'Mini Player' : 'Open Card';
        return (
          '<div class="media-share-card" data-platform="' +
          escapeHtml(media.platform) +
          '">' +
          '<div class="media-share-top">' +
          '<span class="media-platform-mark ' +
          escapeHtml(media.platform) +
          '">' +
          escapeHtml(platformBadgeLabel(media.platform)) +
          '</span>' +
          '<div class="media-share-meta">' +
          '<strong>' +
          escapeHtml(media.label) +
          '</strong>' +
          '<small>' +
          escapeHtml(media.legalNote) +
          '</small>' +
          '</div>' +
          '</div>' +
          '<div class="media-share-actions">' +
          '<button type="button" class="media-play-btn" data-open-media-player="' +
          escapeHtml(media.url) +
          '" aria-label="Open ' +
          escapeHtml(media.label) +
          ' in mini player">' +
          playSvg +
          '<span>' +
          actionLabel +
          '</span></button>' +
          '<a class="media-ext-btn" href="' +
          escapeHtml(media.url) +
          '" target="_blank" rel="noopener noreferrer" aria-label="Open on ' +
          escapeHtml(media.label) +
          '" title="Open official site">' +
          extSvg +
          '</a>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');
  }

  // ---------- Shared Chat Rendering ----------
  let activeMsgKey = '';
  let emojiPickerKey = '';
  let openMenuKey = '';
  let reactBoxKey = '';
  let reactBoxTab = 'all';
  let currentVoiceAudio = null;
  let currentVoiceBtn = null;

  function renderAttachmentHtml(att) {
    if (!att) return '';
    if (att.kind === 'gif') {
      const safeUrl = isSafeGifMediaUrl(att.url) ? att.url : '';
      if (!safeUrl) return '<div class="chat-gif-caption"><span>GIF unavailable</span></div>';
      const expandSvg =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
      return (
        '<div class="chat-gif-wrap">' +
        '<img class="chat-gif-attach" src="' +
        escapeHtml(safeUrl) +
        '" alt="' +
        escapeHtml(att.name || 'GIF') +
        '" loading="lazy" decoding="async" referrerpolicy="no-referrer">' +
        '<span class="chat-gif-badge">GIF</span>' +
        '<button type="button" class="chat-gif-zoom-btn" data-lightbox-url="' +
        escapeHtml(safeUrl) +
        '" data-lightbox-name="' +
        escapeHtml(att.name || 'GIF') +
        '" aria-label="Expand ' +
        escapeHtml(att.name || 'GIF') +
        '">' +
        expandSvg +
        '</button>' +
        '</div>' +
        (att.name ? '<div class="chat-gif-caption"><span>' + escapeHtml(att.name) + '</span></div>' : '')
      );
    }
    if (att.kind === 'image') {
      if (!isSafeMediaOrDataUrl(att.url)) return '<div class="chat-gif-caption"><span>Image unavailable</span></div>';
      return (
        '<img class="chat-img-attach" src="' +
        escapeHtml(att.url) +
        '" alt="' +
        escapeHtml(att.name || 'Image') +
        '" data-lightbox-url="' +
        escapeHtml(att.url) +
        '" data-lightbox-name="' +
        escapeHtml(att.name || 'Image') +
        '">'
      );
    }
    if (att.kind === 'file') {
      const safeFileUrl = isSafeMediaOrDataUrl(att.url) ? att.url : '#';
      const fileSvg =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>';
      const dlSvg =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
      return (
        '<div class="chat-file-card">' +
        '<div class="chat-file-icon">' +
        fileSvg +
        '</div>' +
        '<div class="chat-file-meta"><strong>' +
        escapeHtml(att.name || 'File') +
        '</strong><small>' +
        escapeHtml(formatFileSize(att.size)) +
        '</small></div>' +
        '<a class="chat-file-dl" href="' +
        escapeHtml(safeFileUrl) +
        '" download="' +
        escapeHtml(att.name || 'file') +
        '" target="_blank" rel="noopener noreferrer" aria-label="Download ' +
        escapeHtml(att.name || 'file') +
        '">' +
        dlSvg +
        '</a>' +
        '</div>'
      );
    }
    if (att.kind === 'voice') {
      const safeVoiceUrl = att.url === 'simulated-voice' || isSafeMediaOrDataUrl(att.url) ? att.url : 'simulated-voice';
      const playSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
      const heights = [8, 13, 10, 15, 11, 7, 14, 10, 12, 8, 11, 9];
      const bars = heights.map((h) => '<span style="height:' + h + 'px"></span>').join('');
      return (
        '<div class="voice-note-card" data-voice-card>' +
        '<button type="button" class="voice-play-btn" data-play-voice="' +
        escapeHtml(safeVoiceUrl) +
        '" data-voice-dur="' +
        Number(att.durationSec || 2) +
        '" aria-label="Play voice message">' +
        playSvg +
        '</button>' +
        '<div class="voice-note-bars" aria-hidden="true">' +
        bars +
        '</div>' +
        '<span class="voice-note-dur">' +
        escapeHtml(formatDuration(att.durationSec || 0)) +
        '</span>' +
        '</div>'
      );
    }
    return '';
  }

  function renderReactionsHtml(reactions, msgId, meKey, scope) {
    const entries = Object.entries(reactions || {}).filter(([, arr]) => Array.isArray(arr) && arr.length > 0);
    if (!entries.length) return '';
    const key = scope + '_' + msgId;
    return (
      '<div class="msg-reactions">' +
      entries
        .map(([emoji, arr]) => {
          const mine = arr.includes(meKey);
          const active = reactBoxKey === key && reactBoxTab === emoji;
          return (
            '<button type="button" class="react-pill' +
            (mine ? ' mine' : '') +
            (active ? ' open' : '') +
            '" data-open-react-box="' +
            escapeHtml(key) +
            '" data-tab-emoji="' +
            escapeHtml(emoji) +
            '" aria-label="View who reacted ' +
            escapeHtml(emoji) +
            '"><span>' +
            escapeHtml(emoji) +
            '</span><span>' +
            arr.length +
            '</span></button>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  function renderReactionDetailsBoxHtml(m, meKey, scope) {
    if (m.deleted) return '';
    const key = scope + '_' + m.id;
    if (reactBoxKey !== key) return '';
    const summary = getReactionSummary(m.reactions, meKey, reactBoxTab);
    if (!summary.totalCount) return '';

    const tabsHtml =
      '<button type="button" class="react-tab-btn' +
      (summary.activeTab === 'all' ? ' active' : '') +
      '" data-react-tab-box="' +
      escapeHtml(key) +
      '" data-tab-val="all">All <span>' +
      summary.totalCount +
      '</span></button>' +
      summary.tabs
        .map(
          (t) =>
            '<button type="button" class="react-tab-btn' +
            (summary.activeTab === t.emoji ? ' active' : '') +
            '" data-react-tab-box="' +
            escapeHtml(key) +
            '" data-tab-val="' +
            escapeHtml(t.emoji) +
            '"><span>' +
            escapeHtml(t.emoji) +
            '</span><span>' +
            t.count +
            '</span></button>'
        )
        .join('');

    const rowsHtml = summary.entries
      .map(
        (entry) =>
          '<div class="react-detail-row' +
          (entry.isMine ? ' mine' : '') +
          '">' +
          '<span class="react-detail-avatar">' +
          escapeHtml(avatarLetter(entry.user)) +
          '</span>' +
          '<span class="react-detail-name">' +
          escapeHtml(entry.user) +
          (entry.isMine ? ' <small>(You)</small>' : '') +
          '</span>' +
          '<span class="react-detail-emoji">' +
          escapeHtml(entry.emoji) +
          '</span>' +
          (entry.isMine
            ? '<button type="button" class="react-remove-btn" data-chat-scope="' +
              scope +
              '" data-react-id="' +
              escapeHtml(m.id) +
              '" data-react-emoji="' +
              escapeHtml(entry.emoji) +
              '" aria-label="Remove your reaction">Remove</button>'
            : '') +
          '</div>'
      )
      .join('');

    return (
      '<div class="react-details-box" data-react-box="' +
      escapeHtml(key) +
      '">' +
      '<div class="react-details-tabs">' +
      '<div class="react-tabs-scroll">' +
      tabsHtml +
      '</div>' +
      '<button type="button" class="react-box-close" data-close-react-box="' +
      escapeHtml(key) +
      '" aria-label="Close reactions">&times;</button>' +
      '</div>' +
      '<div class="react-details-list">' +
      rowsHtml +
      '</div>' +
      '</div>'
    );
  }

  function renderEmojiPickerHtml(m, meKey, scope) {
    if (m.deleted) return '';
    const key = scope + '_' + m.id;
    const pickerOpen = activeMsgKey === key && emojiPickerKey === key;
    const emojiButtons = MULTI_REACT_EMOJIS.map((em) => {
      const arr = (m.reactions && m.reactions[em]) || [];
      const mine = Array.isArray(arr) && arr.includes(meKey);
      return (
        '<button type="button" class="ig-emoji-opt' +
        (mine ? ' mine' : '') +
        '" data-chat-scope="' +
        scope +
        '" data-react-id="' +
        escapeHtml(m.id) +
        '" data-react-emoji="' +
        em +
        '" aria-label="React ' +
        em +
        '">' +
        em +
        '</button>'
      );
    }).join('');
    return (
      '<div class="ig-emoji-picker' +
      (pickerOpen ? '' : ' hidden') +
      '" data-emoji-picker="' +
      escapeHtml(key) +
      '">' +
      emojiButtons +
      '</div>'
    );
  }

  function renderMessageMenuHtml(m, isMe, senderName, scope) {
    if (m.deleted) return '';
    const key = scope + '_' + m.id;
    const open = openMenuKey === key;
    const copySvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const editSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>';
    const reportSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>';
    const trashSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
    const copyItem = m.text
      ? '<button type="button" class="msg-menu-item" data-copy-msg="' + escapeHtml(m.text) + '">' + copySvg + '<span>Copy message</span></button>'
      : '';
    const editItem = canEditMessage(m, isMe)
      ? '<button type="button" class="msg-menu-item" data-edit-msg="' + escapeHtml(m.id) + '">' + editSvg + '<span>Edit message</span></button>'
      : '';
    const previewTarget = m.text || (m.attachment && m.attachment.name) || '';
    const actionItem = isMe
      ? '<button type="button" class="msg-menu-item danger" data-delete-msg="' + escapeHtml(m.id) + '">' + trashSvg + '<span>Delete</span></button>'
      : '<button type="button" class="msg-menu-item" data-report-msg="1" data-report-sender="' +
        escapeHtml(senderName) +
        '" data-report-text="' +
        escapeHtml(previewTarget) +
        '">' +
        reportSvg +
        '<span>Report</span></button>';
    return (
      '<div class="msg-menu-popover' +
      (open ? '' : ' hidden') +
      '" data-menu-for="' +
      escapeHtml(key) +
      '">' +
      copyItem +
      editItem +
      actionItem +
      '</div>'
    );
  }

  function renderBubbleRowHtml(m, isMe, senderName, roleBadge, meKey, scope) {
    const moreSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>';
    const deletedSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>';
    const avatarClass = scope === 'group' ? 'msg-avatar' : 'msg-avatar online';
    const key = scope + '_' + m.id;
    const isMenuOpen = openMenuKey === key;
    const showTapMeta = activeMsgKey === key || isMenuOpen;

    if (m.deleted) {
      return (
        '<div class="msg-row ' +
        (isMe ? 'me' : 'them') +
        '" data-msg-id="' +
        escapeHtml(m.id) +
        '">' +
        (!isMe ? '<span class="' + avatarClass + '">' + escapeHtml(avatarLetter(senderName)) + '</span>' : '') +
        '<div class="msg-col">' +
        (!isMe && roleBadge !== undefined ? '<div class="msg-sender"><span>' + escapeHtml(senderName) + '</span>' + roleBadge + '</div>' : '') +
        '<div class="bubble deleted"><span class="deleted-msg">' +
        deletedSvg +
        '<span>This message was deleted</span></span></div>' +
        '</div>' +
        '</div>'
      );
    }

    const reactSvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>';
    const replySvg =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/></svg>';
    const isShort = isShortMessageBubble(m);
    const pickerOpen = activeMsgKey === key && emojiPickerKey === key;

    const quote = m.replyTo
      ? '<div class="bubble-quote"><strong>' +
        escapeHtml(m.replyTo.sender) +
        '</strong><span>' +
        renderTextSegmentWithGifEmojisHtml(formatReplySnippet(m.replyTo.text, 56), 'inline-gif-emoji inline-gif-emoji-sm') +
        '</span></div>'
      : '';
    const attachmentHtml = renderAttachmentHtml(m.attachment);
    const textHtml = formatMessageTextHtml(m.text);
    const mediaCardsHtml = renderMediaShareCardsHtml(m);
    const editedTagHtml = m.edited ? '<span class="msg-edited-tag">edited</span>' : '';

    return (
      '<div class="msg-row ' +
      (isMe ? 'me' : 'them') +
      '" data-msg-id="' +
      escapeHtml(m.id) +
      '">' +
      (!isMe ? '<span class="' + avatarClass + '">' + escapeHtml(avatarLetter(senderName)) + '</span>' : '') +
      '<div class="msg-col">' +
      (!isMe && roleBadge !== undefined ? '<div class="msg-sender"><span>' + escapeHtml(senderName) + '</span>' + roleBadge + '</div>' : '') +
      '<div class="bubble-wrap">' +
      '<div class="bubble ' +
      (isMe ? 'me' : 'them') +
      '" data-tap-msg="' +
      escapeHtml(m.id) +
      '">' +
      quote +
      attachmentHtml +
      textHtml +
      mediaCardsHtml +
      editedTagHtml +
      '</div>' +
      '</div>' +
      '<div class="msg-tap-meta' +
      (isShort ? ' short-msg' : '') +
      (showTapMeta ? '' : ' hidden') +
      '" data-tap-meta="' +
      escapeHtml(key) +
      '">' +
      '<span class="msg-tap-time">' +
      escapeHtml(m.time) +
      '</span>' +
      '<button type="button" class="msg-more-btn' +
      (isMenuOpen ? ' open' : '') +
      '" data-more-msg="' +
      escapeHtml(m.id) +
      '" aria-label="Message options">' +
      moreSvg +
      '</button>' +
      '<span class="msg-tap-actions">' +
      '<button type="button" class="msg-tap-btn' +
      (pickerOpen ? ' active' : '') +
      '" data-open-react-picker="' +
      escapeHtml(key) +
      '" aria-label="Choose reaction" title="React">' +
      reactSvg +
      '</button>' +
      '<button type="button" class="msg-tap-btn" data-reply-msg="' +
      escapeHtml(m.id) +
      '" aria-label="Reply to message" title="Reply">' +
      replySvg +
      '</button>' +
      '</span>' +
      '</div>' +
      renderReactionsHtml(m.reactions, m.id, meKey, scope) +
      renderReactionDetailsBoxHtml(m, meKey, scope) +
      renderEmojiPickerHtml(m, meKey, scope) +
      renderMessageMenuHtml(m, isMe, senderName, scope) +
      '</div>' +
      '</div>'
    );
  }

  function syncBubbleControls(box) {
    box.querySelectorAll('[data-tap-meta]').forEach((el) => {
      const k = /** @type {HTMLElement} */ (el).dataset.tapMeta;
      el.classList.toggle('hidden', k !== activeMsgKey && k !== openMenuKey);
    });
    box.querySelectorAll('[data-open-react-picker]').forEach((btn) => {
      const k = /** @type {HTMLElement} */ (btn).dataset.openReactPicker;
      btn.classList.toggle('active', Boolean(activeMsgKey && activeMsgKey === k && emojiPickerKey === k));
    });
    box.querySelectorAll('[data-emoji-picker]').forEach((el) => {
      const k = /** @type {HTMLElement} */ (el).dataset.emojiPicker;
      el.classList.toggle('hidden', !(activeMsgKey === k && emojiPickerKey === k));
    });
    box.querySelectorAll('[data-menu-for]').forEach((el) => {
      el.classList.toggle('hidden', /** @type {HTMLElement} */ (el).dataset.menuFor !== openMenuKey);
    });
    box.querySelectorAll('[data-more-msg]').forEach((btn) => {
      const row = btn.closest('.msg-row');
      const menuEl = row ? /** @type {HTMLElement | null} */ (row.querySelector('[data-menu-for]')) : null;
      const rowScope = menuEl ? menuEl.dataset.menuFor : '';
      btn.classList.toggle('open', Boolean(openMenuKey && rowScope === openMenuKey));
    });
    box.querySelectorAll('[data-react-box]').forEach((el) => {
      if (/** @type {HTMLElement} */ (el).dataset.reactBox !== reactBoxKey) el.remove();
    });
    box.querySelectorAll('[data-open-react-box]').forEach((btn) => {
      const el = /** @type {HTMLElement} */ (btn);
      el.classList.toggle('open', Boolean(reactBoxKey && el.dataset.openReactBox === reactBoxKey && el.dataset.tabEmoji === reactBoxTab));
    });
  }

  function bindMessageActions(box, scope) {
    box.querySelectorAll('[data-lightbox-url]').forEach((img) =>
      img.addEventListener('click', (e) => {
        e.stopPropagation();
        const el = /** @type {HTMLElement} */ (img);
        openLightbox(el.dataset.lightboxUrl, el.dataset.lightboxName);
      })
    );
    box.querySelectorAll('.chat-file-dl, .bubble-link, .media-ext-btn').forEach((a) =>
      a.addEventListener('click', (e) => {
        e.stopPropagation();
      })
    );
    box.querySelectorAll('.media-share-card').forEach((card) =>
      card.addEventListener('click', (e) => {
        e.stopPropagation();
      })
    );
    box.querySelectorAll('[data-open-media-player]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const url = /** @type {HTMLElement} */ (btn).dataset.openMediaPlayer || '';
        const parsed = parseSupportedMediaUrl(url);
        if (parsed) openMiniMediaPlayer(parsed);
      })
    );
    box.querySelectorAll('[data-play-voice]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const el = /** @type {HTMLElement} */ (btn);
        const card = el.closest('[data-voice-card]');
        const playSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><polygon points="6 3 20 12 6 21 6 3"/></svg>';
        const pauseSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';

        if (currentVoiceBtn === btn && card.classList.contains('playing')) {
          if (currentVoiceAudio) currentVoiceAudio.pause();
          card.classList.remove('playing');
          btn.innerHTML = playSvg;
          btn.setAttribute('aria-label', 'Play voice message');
          return;
        }
        if (currentVoiceAudio) {
          currentVoiceAudio.pause();
          currentVoiceAudio = null;
        }
        if (currentVoiceBtn) {
          const prevCard = currentVoiceBtn.closest('[data-voice-card]');
          if (prevCard) prevCard.classList.remove('playing');
          currentVoiceBtn.innerHTML = playSvg;
          currentVoiceBtn.setAttribute('aria-label', 'Play voice message');
        }

        const url = el.dataset.playVoice;
        const dur = Number(el.dataset.voiceDur || 2);
        currentVoiceBtn = btn;
        card.classList.add('playing');
        btn.innerHTML = pauseSvg;
        btn.setAttribute('aria-label', 'Pause voice message');

        const stopVisual = () => {
          card.classList.remove('playing');
          btn.innerHTML = playSvg;
          btn.setAttribute('aria-label', 'Play voice message');
        };

        if (url && url !== 'simulated-voice') {
          currentVoiceAudio = new Audio(url);
          currentVoiceAudio.onended = stopVisual;
          currentVoiceAudio.play().catch(() => {
            setTimeout(stopVisual, Math.max(1500, dur * 1000));
          });
        } else {
          setTimeout(stopVisual, Math.max(1500, dur * 1000));
        }
      })
    );

    box.querySelectorAll('[data-tap-msg]').forEach((bubble) =>
      bubble.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = scope + '_' + /** @type {HTMLElement} */ (bubble).dataset.tapMsg;
        openMenuKey = '';
        emojiPickerKey = '';
        reactBoxKey = '';
        activeMsgKey = activeMsgKey === key ? '' : key;
        syncBubbleControls(box);
        if (activeMsgKey === key) {
          const meta = box.querySelector('[data-tap-meta="' + key + '"]');
          if (meta && meta.scrollIntoView) meta.scrollIntoView({ block: 'nearest' });
        }
      })
    );
    box.querySelectorAll('[data-open-react-picker]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = /** @type {HTMLElement} */ (btn).dataset.openReactPicker;
        openMenuKey = '';
        reactBoxKey = '';
        activeMsgKey = key;
        emojiPickerKey = emojiPickerKey === key ? '' : key;
        syncBubbleControls(box);
        if (emojiPickerKey === key) {
          const picker = box.querySelector('[data-emoji-picker="' + key + '"]');
          if (picker && picker.scrollIntoView) picker.scrollIntoView({ block: 'nearest' });
        }
      })
    );
    box.querySelectorAll('[data-more-msg]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = scope + '_' + /** @type {HTMLElement} */ (btn).dataset.moreMsg;
        activeMsgKey = '';
        emojiPickerKey = '';
        reactBoxKey = '';
        openMenuKey = openMenuKey === key ? '' : key;
        syncBubbleControls(box);
        if (openMenuKey === key) {
          const menu = box.querySelector('[data-menu-for="' + key + '"]');
          if (menu && menu.scrollIntoView) menu.scrollIntoView({ block: 'nearest' });
        }
      })
    );
    box.querySelectorAll('[data-open-react-box]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const el = /** @type {HTMLElement} */ (btn);
        const key = el.dataset.openReactBox || '';
        const emoji = el.dataset.tabEmoji || 'all';
        activeMsgKey = '';
        emojiPickerKey = '';
        openMenuKey = '';
        if (reactBoxKey === key && reactBoxTab === emoji) {
          reactBoxKey = '';
          reactBoxTab = 'all';
        } else {
          reactBoxKey = key;
          reactBoxTab = emoji;
        }
        if (scope === 'pm') renderChat({ scrollBottom: false });
        else renderGroupChat({ scrollBottom: false });
        if (reactBoxKey === key) {
          const rbox = box.querySelector('[data-react-box="' + key + '"]');
          if (rbox && rbox.scrollIntoView) rbox.scrollIntoView({ block: 'nearest' });
        }
      })
    );
    box.querySelectorAll('[data-react-tab-box]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const el = /** @type {HTMLElement} */ (btn);
        reactBoxKey = el.dataset.reactTabBox || '';
        reactBoxTab = el.dataset.tabVal || 'all';
        if (scope === 'pm') renderChat({ scrollBottom: false });
        else renderGroupChat({ scrollBottom: false });
      })
    );
    box.querySelectorAll('[data-close-react-box]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        reactBoxKey = '';
        reactBoxTab = 'all';
        syncBubbleControls(box);
      })
    );
    box.querySelectorAll('[data-react-id]').forEach((btn) =>
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!currentUser) return;
        const el = /** @type {HTMLElement} */ (btn);
        const msgId = el.dataset.reactId;
        const emoji = el.dataset.reactEmoji;
        const fromDetailsBox = Boolean(el.closest('[data-react-box]'));
        const meName = myProfile.name || 'You';

        activeMsgKey = '';
        emojiPickerKey = '';
        openMenuKey = '';
        if (!fromDetailsBox) {
          reactBoxKey = '';
          reactBoxTab = 'all';
        }
        playChatSound('react');

        const targetList = scope === 'pm' ? currentPmMessages : cachedGroupMessages[currentGroupName] || [];
        const targetMsg = targetList.find((m) => m.id === msgId);
        if (!targetMsg || targetMsg.deleted || targetMsg._optimistic) return;

        const prevReactions = targetMsg.reactions;
        const hadReaction = Boolean(
          Array.isArray(prevReactions?.[emoji]) && prevReactions[emoji].includes(meName)
        );
        targetMsg.reactions = toggleMessageReaction(prevReactions, emoji, meName);
        if (scope === 'pm') renderChat({ scrollBottom: false });
        else renderGroupChat({ scrollBottom: false });

        try {
          if (scope === 'pm' && currentChatPeerId) {
            const convKey = buildConversationKey(currentUser.$id, currentChatPeerId);
            await toggleMessageReactionRemote({
              scope: 'pm',
              channelKey: convKey,
              messageId: msgId,
              emoji,
              userId: currentUser.$id,
              userName: meName,
              peerId: currentChatPeerId,
              knownHadReaction: hadReaction,
            });
          } else {
            await toggleMessageReactionRemote({
              scope: 'group',
              channelKey: currentGroupName,
              messageId: msgId,
              emoji,
              userId: currentUser.$id,
              userName: meName,
              knownHadReaction: hadReaction,
            });
          }
        } catch (err) {
          targetMsg.reactions = prevReactions;
          if (scope === 'pm') renderChat({ scrollBottom: false });
          else renderGroupChat({ scrollBottom: false });
          showToast(getAppwriteErrorMessage(err, 'Could not update reaction.'));
        }
      })
    );
    box.querySelectorAll('[data-reply-msg]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const msgId = /** @type {HTMLElement} */ (btn).dataset.replyMsg;
        activeMsgKey = '';
        emojiPickerKey = '';
        openMenuKey = '';
        reactBoxKey = '';
        syncBubbleControls(box);
        if (scope === 'pm') {
          const msg = currentPmMessages.find((m) => m.id === msgId);
          if (!msg || msg.deleted) return;
          const preview = msg.text || (msg.attachment && msg.attachment.name) || 'Attachment';
          setPmReply({ id: msg.id, sender: msg.from === 'me' ? 'You' : currentChatName, text: preview });
        } else {
          const list = cachedGroupMessages[currentGroupName] || [];
          const msg = list.find((m) => m.id === msgId);
          if (!msg || msg.deleted) return;
          const preview = msg.text || (msg.attachment && msg.attachment.name) || 'Attachment';
          setGroupReply({ id: msg.id, sender: msg.from === 'me' ? 'You' : msg.sender, text: preview });
        }
      })
    );
    box.querySelectorAll('[data-copy-msg]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const txt = /** @type {HTMLElement} */ (btn).dataset.copyMsg || '';
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).catch(() => {});
        openMenuKey = '';
        syncBubbleControls(box);
        showToast('Message copied');
      })
    );
    box.querySelectorAll('[data-edit-msg]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const msgId = /** @type {HTMLElement} */ (btn).dataset.editMsg;
        activeMsgKey = '';
        emojiPickerKey = '';
        openMenuKey = '';
        reactBoxKey = '';
        reactBoxTab = 'all';
        syncBubbleControls(box);
        if (scope === 'pm') {
          const msg = currentPmMessages.find((m) => m.id === msgId);
          if (!canEditMessage(msg, msg && msg.from === 'me')) return;
          setPmEditTarget(msg);
        } else {
          const list = cachedGroupMessages[currentGroupName] || [];
          const msg = list.find((m) => m.id === msgId);
          if (!canEditMessage(msg, msg && msg.from === 'me')) return;
          setGroupEditTarget(msg);
        }
      })
    );
    box.querySelectorAll('[data-delete-msg]').forEach((btn) =>
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const msgId = /** @type {HTMLElement} */ (btn).dataset.deleteMsg;
        activeMsgKey = '';
        emojiPickerKey = '';
        openMenuKey = '';
        reactBoxKey = '';
        reactBoxTab = 'all';

        const targetList = scope === 'pm' ? currentPmMessages : cachedGroupMessages[currentGroupName] || [];
        const targetMsg = targetList.find((m) => m.id === msgId);
        if (!targetMsg || targetMsg._optimistic) return;
        const snapshot = { ...targetMsg };

        // Optimistic soft-delete in UI immediately
        targetMsg.deleted = true;
        targetMsg.text = '';
        targetMsg.replyTo = undefined;
        targetMsg.attachment = undefined;
        targetMsg.edited = false;

        if (scope === 'pm') {
          if (pmEditTargetId === msgId) setPmEditTarget(null);
          renderChat({ scrollBottom: false });
          const conv = cachedInboxConversations.find((c) => c.peerId === currentChatPeerId);
          const convMsg = conv && conv.messages.find((m) => m.id === msgId);
          if (convMsg) Object.assign(convMsg, { deleted: true, text: '', replyTo: undefined, attachment: undefined, edited: false });
        } else {
          if (groupEditTargetId === msgId) setGroupEditTarget(null);
          renderGroupChat({ scrollBottom: false });
        }
        showToast('Message deleted');

        try {
          if (scope === 'pm') {
            await softDeletePrivateMessage(msgId);
          } else {
            await softDeleteGroupMessage(msgId);
          }
        } catch (err) {
          Object.assign(targetMsg, snapshot);
          if (scope === 'pm') renderChat({ scrollBottom: false });
          else renderGroupChat({ scrollBottom: false });
          showToast(getAppwriteErrorMessage(err, 'Unable to delete message.'));
        }
      })
    );
    box.querySelectorAll('[data-report-msg]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        activeMsgKey = '';
        emojiPickerKey = '';
        openMenuKey = '';
        syncBubbleControls(box);
        openComingSoonModal(
          'feature',
          'Help & Support',
          'Coming soon',
          'Message reporting and Help & Support are coming soon on Aqofy.'
        );
      })
    );
  }

  document.addEventListener('click', (e) => {
    const target = /** @type {HTMLElement} */ (e.target);
    if (!target.closest('[data-attach-popover]') && !target.closest('[data-attach-trigger]')) {
      hide('groupAttachMenu');
      hide('pmAttachMenu');
    }
    if (
      !target.closest('.emoji-tray') &&
      !target.closest('#pmEmojiBtn') &&
      !target.closest('#chatEmojiBtn')
    ) {
      hide('pmEmojiTray');
      hide('groupEmojiTray');
      $('pmEmojiBtn')?.classList.remove('active');
      $('chatEmojiBtn')?.classList.remove('active');
    }
    if (!activeMsgKey && !emojiPickerKey && !openMenuKey && !reactBoxKey) return;
    if (
      target.closest('.bubble') ||
      target.closest('.msg-tap-meta') ||
      target.closest('.msg-reactions') ||
      target.closest('.react-details-box') ||
      target.closest('.ig-emoji-picker') ||
      target.closest('.msg-more-btn') ||
      target.closest('.msg-menu-popover') ||
      target.closest('#miniMediaPlayer')
    ) {
      return;
    }
    activeMsgKey = '';
    emojiPickerKey = '';
    openMenuKey = '';
    reactBoxKey = '';
    reactBoxTab = 'all';
    if (!$('chatScreen').classList.contains('hidden')) syncBubbleControls($('chatBox'));
    if (!$('groupChatScreen').classList.contains('hidden')) syncBubbleControls($('groupChatBox'));
  });

  // ---------- Shared Giphy Page Cache & Fetcher ----------
  const GIF_PAGE_SIZE = 24;
  const giphyClientCache = new Map();
  const giphyInflight = new Map();

  async function fetchGiphyPage({ query = '', offset = 0, limit = GIF_PAGE_SIZE, signal = undefined }) {
    const cleanQ = sanitizeGiphyQuery(query);
    const cacheKey = `${cleanQ.toLowerCase()}|${offset}|${limit}`;
    const cached = giphyClientCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.data;
    }

    if (giphyInflight.has(cacheKey) && !signal) {
      return giphyInflight.get(cacheKey);
    }

    const params = new URLSearchParams({
      offset: String(offset),
      limit: String(limit),
    });
    if (cleanQ) params.set('q', cleanQ);

    const normalizeGiphyBody = (body) => {
      const safeItems = body.items.filter((item) => item && isSafeGifMediaUrl(item.previewUrl) && isSafeGifMediaUrl(item.url));
      const normalized = {
        source: body.source === 'giphy' ? 'giphy' : 'fallback',
        configured: Boolean(body.configured),
        items: safeItems,
        nextOffset: Number.isFinite(Number(body.nextOffset)) ? Number(body.nextOffset) : offset + safeItems.length,
        hasMore: Boolean(body.hasMore),
      };
      if (normalized.source === 'giphy') {
        if (giphyClientCache.size >= 80) {
          const firstKey = giphyClientCache.keys().next().value;
          if (firstKey !== undefined) giphyClientCache.delete(firstKey);
        }
        giphyClientCache.set(cacheKey, {
          expiresAt: Date.now() + 300_000,
          data: normalized,
        });
      }
      return normalized;
    };

    const tryAppwriteOrFallback = async (existingFallback = null) => {
      if (signal && signal.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const fnBody = await fetchGiphyViaAppwriteFunction({ query: cleanQ, offset, limit }).catch(() => null);
      if (fnBody && Array.isArray(fnBody.items)) {
        return normalizeGiphyBody(fnBody);
      }
      return existingFallback || buildFallbackGifPage({ query: cleanQ, offset, limit });
    };

    const reqPromise = fetch(`/api/giphy?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal,
    })
      .then(async (res) => {
        const contentType = String(res.headers.get('content-type') || '');
        if (!res.ok || !contentType.includes('application/json')) {
          return tryAppwriteOrFallback();
        }
        const body = await res.json().catch(() => null);
        if (!body || !Array.isArray(body.items)) {
          return tryAppwriteOrFallback();
        }
        const normalized = normalizeGiphyBody(body);
        if (normalized.source !== 'giphy') {
          return tryAppwriteOrFallback(normalized);
        }
        return normalized;
      })
      .catch((err) => {
        if (err && err.name === 'AbortError') throw err;
        return tryAppwriteOrFallback();
      })
      .finally(() => {
        giphyInflight.delete(cacheKey);
      });

    if (!signal) {
      giphyInflight.set(cacheKey, reqPromise);
    }
    return reqPromise;
  }

  // ---------- Composer Shared Wiring ----------
  function setupComposer({
    inputId,
    formId,
    emojiBtnId,
    emojiTrayId,
    cameraBtnId,
    micBtnId,
    attachMenuId,
    uploadImagesBtnId,
    uploadFilesBtnId,
    shareMediaBtnId,
    imageInputId,
    fileInputId,
    recordBarId,
    recordTimeId,
    recordCancelId,
    recordSendId,
    isEditingFn,
    onCancelEdit,
    getPeerIdFn,
    onTypingInput,
    onSendPayload,
  }) {
    const inputEl = /** @type {HTMLTextAreaElement} */ ($(inputId));
    const formEl = $(formId);
    const emojiBtn = $(emojiBtnId);
    const emojiTray = $(emojiTrayId);
    const cameraBtn = $(cameraBtnId);
    const micBtn = $(micBtnId);
    const attachMenu = $(attachMenuId);
    const imageInput = /** @type {HTMLInputElement} */ ($(imageInputId));
    const fileInput = /** @type {HTMLInputElement} */ ($(fileInputId));
    const recordBar = $(recordBarId);
    const recordTime = $(recordTimeId);

    let mediaRecorder = null;
    let recordChunks = [];
    let recordTimer = null;
    let recordStream = null;
    let recordSeconds = 0;

    function syncComposerLayout() {
      const val = inputEl.value || '';
      const editingNow = Boolean(isEditingFn && isEditingFn());
      const typing = editingNow || shouldExpandComposer(val);
      cameraBtn.classList.toggle('hidden', typing);
      micBtn.classList.toggle('hidden', typing);
      if (typing) attachMenu.classList.add('hidden');

      inputEl.style.height = '24px';
      const nextH = clampComposerHeight(inputEl.scrollHeight, 24, 104);
      inputEl.style.height = nextH + 'px';
      inputEl.style.overflowY = inputEl.scrollHeight > 104 ? 'auto' : 'hidden';
    }

    let activeTrayTab = 'emojis';

    emojiTray.innerHTML =
      '<div class="composer-tray-head">' +
      '<div class="composer-tray-tabs" role="tablist" aria-label="Emojis and GIFs">' +
      '<button type="button" class="composer-tray-tab active" role="tab" aria-selected="true" data-tray-tab="emojis">Emojis</button>' +
      '<button type="button" class="composer-tray-tab" role="tab" aria-selected="false" data-tray-tab="gifs">GIFs</button>' +
      '</div>' +
      '<button type="button" class="composer-tray-close" data-tray-close aria-label="Close Emojis and GIFs">✕</button>' +
      '</div>' +
      '<div class="emoji-grid" data-tray-panel="emojis">' +
      CUSTOM_GIF_EMOJIS.map(
        (item) =>
          '<button type="button" class="emoji-opt-btn emoji-gif-opt-btn" data-insert-emoji="' +
          escapeHtml(item.token) +
          '" title="' +
          escapeHtml(item.label) +
          '" aria-label="Insert ' +
          escapeHtml(item.label) +
          '"><img class="tray-gif-emoji" src="' +
          escapeHtml(item.url) +
          '" alt="' +
          escapeHtml(item.label) +
          '" loading="eager" decoding="async" referrerpolicy="no-referrer"></button>'
      ).join('') +
      COMPOSER_EMOJIS.map(
        (em) => '<button type="button" class="emoji-opt-btn" data-insert-emoji="' + em + '" aria-label="Insert emoji ' + em + '">' + em + '</button>'
      ).join('') +
      '</div>' +
      '<div class="gif-panel hidden" data-tray-panel="gifs">' +
      '<div class="gif-search-row">' +
      '<input type="search" class="gif-search-input" data-gif-search placeholder="Search Giphy GIFs..." autocomplete="off" aria-label="Search Giphy GIFs">' +
      '<button type="button" class="gif-search-clear hidden" data-gif-clear aria-label="Clear GIF search">✕</button>' +
      '</div>' +
      '<div class="gif-status-bar" data-gif-status>Trending GIFs · Powered by GIPHY</div>' +
      '<div class="gif-grid" data-gif-grid></div>' +
      '</div>';

    const emojisPanel = /** @type {HTMLElement} */ (emojiTray.querySelector('[data-tray-panel="emojis"]'));
    const gifsPanel = /** @type {HTMLElement} */ (emojiTray.querySelector('[data-tray-panel="gifs"]'));
    const gifSearchInput = /** @type {HTMLInputElement} */ (emojiTray.querySelector('[data-gif-search]'));
    const gifSearchClear = /** @type {HTMLButtonElement} */ (emojiTray.querySelector('[data-gif-clear]'));
    const gifStatusBar = /** @type {HTMLElement} */ (emojiTray.querySelector('[data-gif-status]'));
    const gifGrid = /** @type {HTMLElement} */ (emojiTray.querySelector('[data-gif-grid]'));

    let gifItems = [];
    const gifSeenIds = new Set();
    let gifOffset = 0;
    let gifHasMore = true;
    let gifLoading = false;
    let gifConfigured = true;
    let gifError = '';
    let gifActiveQuery = '';
    let gifDebounceTimer = null;
    let gifAbortCtrl = null;
    let gifRequestSeq = 0;

    function closeEmojiTray() {
      emojiTray.classList.add('hidden');
      emojiBtn.classList.remove('active');
    }

    function updateGifStatusBar() {
      const q = sanitizeGiphyQuery(gifActiveQuery);
      if (!gifConfigured) {
        gifStatusBar.textContent = q ? `GIF results for "${q}"` : 'Featured GIFs';
        return;
      }
      gifStatusBar.textContent = q
        ? `Search: "${q}" · Powered by GIPHY`
        : 'Trending GIFs · Powered by GIPHY';
    }

    function renderGifFooterHtml() {
      if (gifError) {
        return (
          '<div class="gif-load-more">' +
          '<span>' + escapeHtml(gifError) + '</span> ' +
          '<button type="button" class="gif-retry-btn" data-gif-retry>Retry</button>' +
          '</div>'
        );
      }
      if (gifLoading && gifItems.length > 0) {
        return '<div class="gif-load-more">Loading more GIFs…</div>';
      }
      if (!gifHasMore && gifItems.length > 0) {
        return '<div class="gif-load-more">End of results</div>';
      }
      return '';
    }

    function buildGifCardHtml(gif, eager = false) {
      return (
        '<button type="button" class="gif-opt-btn" data-send-gif="' +
        escapeHtml(gif.id) +
        '" aria-label="Send ' +
        escapeHtml(gif.title) +
        ' GIF">' +
        '<img src="' +
        escapeHtml(gif.previewUrl) +
        '" alt="' +
        escapeHtml(gif.title) +
        '" loading="' +
        (eager ? 'eager' : 'lazy') +
        '" decoding="async" referrerpolicy="no-referrer">' +
        '<span class="gif-opt-tag">GIF</span>' +
        '</button>'
      );
    }

    function syncGifGridFooter() {
      gifGrid.querySelectorAll('.gif-load-more, .gif-sentinel').forEach((el) => el.remove());
      const footerHtml = renderGifFooterHtml();
      if (footerHtml) {
        gifGrid.insertAdjacentHTML('beforeend', footerHtml);
      }
      if (gifHasMore && !gifError) {
        const sentinel = document.createElement('div');
        sentinel.className = 'gif-sentinel';
        sentinel.dataset.gifSentinel = '1';
        sentinel.setAttribute('aria-hidden', 'true');
        gifGrid.appendChild(sentinel);
        gifSentinelObserver?.observe(sentinel);
      }
    }

    function renderInitialGifGrid() {
      gifSentinelObserver?.disconnect();
      if (gifLoading && gifItems.length === 0) {
        gifGrid.innerHTML = Array.from({ length: 6 }, () => '<div class="gif-skeleton" aria-hidden="true"></div>').join('');
        return;
      }
      if (gifError && gifItems.length === 0) {
        gifGrid.innerHTML =
          '<div class="gif-empty-msg">' +
          escapeHtml(gifError) +
          '<div class="gif-empty-retry"><button type="button" class="gif-retry-btn" data-gif-retry>Try Again</button></div>' +
          '</div>';
        return;
      }
      if (!gifItems.length) {
        gifGrid.innerHTML = '<div class="gif-empty-msg">No matching GIFs found.</div>';
        return;
      }
      gifGrid.innerHTML = gifItems.map((gif, idx) => buildGifCardHtml(gif, idx < 6)).join('');
      syncGifGridFooter();
    }

    function appendGifCards(newItems) {
      if (!newItems.length) {
        syncGifGridFooter();
        return;
      }
      gifGrid.querySelectorAll('.gif-load-more, .gif-sentinel').forEach((el) => el.remove());
      gifGrid.insertAdjacentHTML(
        'beforeend',
        newItems.map((gif) => buildGifCardHtml(gif, false)).join('')
      );
      syncGifGridFooter();
    }

    async function loadGifPage({ reset = false } = {}) {
      if (reset) {
        if (gifAbortCtrl) {
          gifAbortCtrl.abort();
          gifAbortCtrl = null;
        }
        gifItems = [];
        gifSeenIds.clear();
        gifOffset = 0;
        gifHasMore = true;
        gifError = '';
        gifLoading = true;
        gifGrid.scrollTop = 0;
        updateGifStatusBar();
        renderInitialGifGrid();
      } else {
        if (gifLoading || !gifHasMore) return;
        gifError = '';
        gifLoading = true;
        syncGifGridFooter();
      }

      const seq = ++gifRequestSeq;
      const controller = new AbortController();
      gifAbortCtrl = controller;
      const queryToLoad = gifActiveQuery;
      const offsetToLoad = gifOffset;

      try {
        const res = await fetchGiphyPage({
          query: queryToLoad,
          offset: offsetToLoad,
          limit: GIF_PAGE_SIZE,
          signal: controller.signal,
        });
        if (seq !== gifRequestSeq) return;

        gifConfigured = res.configured;
        gifHasMore = res.hasMore;
        gifOffset = res.nextOffset;
        gifLoading = false;
        gifError = '';

        const freshItems = [];
        for (const item of res.items) {
          if (gifSeenIds.has(item.id)) continue;
          gifSeenIds.add(item.id);
          gifItems.push(item);
          freshItems.push(item);
        }

        updateGifStatusBar();
        if (reset) {
          renderInitialGifGrid();
        } else {
          appendGifCards(freshItems);
        }

        if (
          activeTrayTab === 'gifs' &&
          !emojiTray.classList.contains('hidden') &&
          gifHasMore &&
          gifGrid.scrollHeight <= gifGrid.clientHeight + 24 &&
          freshItems.length > 0
        ) {
          loadGifPage({ reset: false });
        }
      } catch (err) {
        if (controller.signal.aborted || seq !== gifRequestSeq) return;
        gifLoading = false;
        gifError = err instanceof Error && err.message ? err.message : 'Unable to load GIFs';
        if (reset && gifItems.length === 0) {
          renderInitialGifGrid();
        } else {
          syncGifGridFooter();
        }
      }
    }

    const gifSentinelObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              if (
                activeTrayTab === 'gifs' &&
                !emojiTray.classList.contains('hidden') &&
                entries.some((entry) => entry.isIntersecting) &&
                !gifLoading &&
                gifHasMore &&
                !gifError
              ) {
                loadGifPage({ reset: false });
              }
            },
            { root: gifGrid, rootMargin: '140px 0px' }
          )
        : null;

    gifGrid.addEventListener('scroll', () => {
      if (
        activeTrayTab === 'gifs' &&
        !emojiTray.classList.contains('hidden') &&
        !gifLoading &&
        gifHasMore &&
        !gifError &&
        gifGrid.scrollTop + gifGrid.clientHeight >= gifGrid.scrollHeight - 140
      ) {
        loadGifPage({ reset: false });
      }
    });

    function setTrayTab(nextTab) {
      activeTrayTab = nextTab === 'gifs' ? 'gifs' : 'emojis';
      emojiTray.querySelectorAll('[data-tray-tab]').forEach((tabBtn) => {
        const isCurrent = /** @type {HTMLElement} */ (tabBtn).dataset.trayTab === activeTrayTab;
        tabBtn.classList.toggle('active', isCurrent);
        tabBtn.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
      });
      emojisPanel.classList.toggle('hidden', activeTrayTab !== 'emojis');
      gifsPanel.classList.toggle('hidden', activeTrayTab !== 'gifs');
      if (activeTrayTab === 'gifs') {
        const nextQuery = sanitizeGiphyQuery(gifSearchInput.value);
        gifSearchClear.classList.toggle('hidden', !nextQuery);
        if (gifItems.length === 0 || nextQuery !== gifActiveQuery) {
          gifActiveQuery = nextQuery;
          loadGifPage({ reset: true });
        }
      }
    }

    emojiTray.querySelectorAll('[data-tray-tab]').forEach((tabBtn) =>
      tabBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setTrayTab(/** @type {HTMLElement} */ (tabBtn).dataset.trayTab);
      })
    );

    const trayCloseBtn = emojiTray.querySelector('[data-tray-close]');
    if (trayCloseBtn) {
      trayCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeEmojiTray();
      });
    }

    gifSearchInput.addEventListener('input', () => {
      const cleanQ = sanitizeGiphyQuery(gifSearchInput.value);
      gifSearchClear.classList.toggle('hidden', !gifSearchInput.value);
      clearTimeout(gifDebounceTimer);
      gifDebounceTimer = setTimeout(() => {
        if (cleanQ === gifActiveQuery && (gifItems.length > 0 || gifLoading)) return;
        gifActiveQuery = cleanQ;
        loadGifPage({ reset: true });
      }, 260);
    });

    gifSearchClear.addEventListener('click', (e) => {
      e.stopPropagation();
      gifSearchInput.value = '';
      gifSearchClear.classList.add('hidden');
      clearTimeout(gifDebounceTimer);
      if (gifActiveQuery !== '' || gifItems.length === 0) {
        gifActiveQuery = '';
        loadGifPage({ reset: true });
      }
      gifSearchInput.focus();
    });

    gifGrid.addEventListener('click', (e) => {
      const retryBtn = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-gif-retry]'));
      if (retryBtn) {
        e.stopPropagation();
        loadGifPage({ reset: gifItems.length === 0 });
        return;
      }

      const btn = /** @type {HTMLElement | null} */ (/** @type {HTMLElement} */ (e.target).closest('[data-send-gif]'));
      if (!btn) return;
      e.stopPropagation();
      if (isEditingFn && isEditingFn()) {
        showToast('Finish or cancel editing first');
        return;
      }
      const gifId = btn.dataset.sendGif;
      const gif = gifItems.find((g) => g.id === gifId);
      if (!gif || !isSafeGifMediaUrl(gif.url)) return;
      onSendPayload({
        text: '',
        attachment: {
          kind: 'gif',
          id: gif.id,
          name: gif.title,
          url: gif.url,
          previewUrl: gif.previewUrl,
          width: gif.width,
          height: gif.height,
        },
      });
      if (gifSearchInput.value) {
        gifSearchInput.value = '';
        gifSearchClear.classList.add('hidden');
        gifActiveQuery = '';
        gifItems = [];
        gifSeenIds.clear();
        gifOffset = 0;
        gifHasMore = true;
      }
      closeEmojiTray();
    });

    emojiTray.querySelectorAll('[data-insert-emoji]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const snippet = /** @type {HTMLElement} */ (btn).dataset.insertEmoji || '';
        if (!snippet) return;
        const val = inputEl.value || '';
        const start = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : val.length;
        const end = typeof inputEl.selectionEnd === 'number' ? inputEl.selectionEnd : start;
        inputEl.value = val.slice(0, start) + snippet + val.slice(end);
        const nextPos = start + snippet.length;
        syncComposerLayout();
        if (onTypingInput) {
          const hasText = Boolean(inputEl.value.trim()) && !(isEditingFn && isEditingFn());
          onTypingInput(hasText);
        }
        closeEmojiTray();
        inputEl.focus();
        try {
          inputEl.setSelectionRange(nextPos, nextPos);
        } catch {
          // ignore
        }
      })
    );

    emojiBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      attachMenu.classList.add('hidden');
      const willOpen = emojiTray.classList.contains('hidden');
      if (willOpen) {
        setTrayTab('emojis');
        emojiTray.classList.remove('hidden');
        emojiBtn.classList.add('active');
      } else {
        closeEmojiTray();
      }
    });

    cameraBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeEmojiTray();
      attachMenu.classList.toggle('hidden');
    });

    $(uploadImagesBtnId).addEventListener('click', () => imageInput.click());
    $(uploadFilesBtnId).addEventListener('click', () => fileInput.click());
    if (shareMediaBtnId && $(shareMediaBtnId)) {
      $(shareMediaBtnId).addEventListener('click', () => {
        attachMenu.classList.add('hidden');
        openMediaShareModal((mediaText) => {
          onSendPayload({ text: mediaText, attachment: undefined });
        });
      });
    }

    async function handleFiles(files, expectedKind) {
      if (!files || !files.length || !currentUser) return;
      attachMenu.classList.add('hidden');
      const peerId = getPeerIdFn ? getPeerIdFn() : '';
      for (const file of Array.from(files)) {
        const isImage = expectedKind === 'image' || file.type.startsWith('image/');
        try {
          const attachment = await uploadChatAttachment({
            file,
            kind: isImage ? 'image' : 'file',
            senderId: currentUser.$id,
            peerId,
          });
          await onSendPayload({ text: '', attachment });
        } catch (err) {
          showToast(getAppwriteErrorMessage(err, 'Unable to upload attachment.'));
        }
      }
    }

    imageInput.addEventListener('change', (e) => {
      handleFiles(/** @type {HTMLInputElement} */ (e.target).files, 'image');
      /** @type {HTMLInputElement} */ (e.target).value = '';
    });
    fileInput.addEventListener('change', (e) => {
      handleFiles(/** @type {HTMLInputElement} */ (e.target).files, 'file');
      /** @type {HTMLInputElement} */ (e.target).value = '';
    });

    function stopHardware() {
      if (recordTimer) {
        clearInterval(recordTimer);
        recordTimer = null;
      }
      if (recordStream) {
        recordStream.getTracks().forEach((t) => t.stop());
        recordStream = null;
      }
    }

    micBtn.addEventListener('click', async () => {
      attachMenu.classList.add('hidden');
      closeEmojiTray();
      recordSeconds = 0;
      recordTime.textContent = '0:00';
      recordChunks = [];
      formEl.classList.add('hidden');
      recordBar.classList.remove('hidden');

      recordTimer = setInterval(() => {
        recordSeconds += 1;
        recordTime.textContent = formatDuration(recordSeconds);
      }, 1000);

      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          recordStream = stream;
          const recorder = new MediaRecorder(stream);
          mediaRecorder = recorder;
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) recordChunks.push(ev.data);
          };
          recorder.start();
        }
      } catch {
        mediaRecorder = null;
      }
    });

    $(recordCancelId).addEventListener('click', () => {
      if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        try {
          mediaRecorder.stop();
        } catch {
          // ignore
        }
      }
      mediaRecorder = null;
      stopHardware();
      recordBar.classList.add('hidden');
      formEl.classList.remove('hidden');
    });

    $(recordSendId).addEventListener('click', () => {
      const duration = Math.max(1, recordSeconds || 1);
      const recorder = mediaRecorder;
      const peerId = getPeerIdFn ? getPeerIdFn() : '';

      const finalizeVoice = async (blob, mimeType) => {
        recordBar.classList.add('hidden');
        formEl.classList.remove('hidden');
        if (!currentUser) return;
        if (blob && blob.size > 0) {
          try {
            const voiceFile = new File([blob], `voice-${Date.now()}.webm`, { type: mimeType });
            const uploaded = await uploadChatAttachment({
              file: voiceFile,
              kind: 'voice',
              senderId: currentUser.$id,
              peerId,
            });
            uploaded.name = 'Voice note (' + formatDuration(duration) + ')';
            uploaded.durationSec = duration;
            await onSendPayload({ text: '', attachment: uploaded });
            return;
          } catch (err) {
            showToast(getAppwriteErrorMessage(err, 'Voice upload failed.'));
            return;
          }
        }
        await onSendPayload({
          text: '',
          attachment: {
            kind: 'voice',
            name: 'Voice note (' + formatDuration(duration) + ')',
            mimeType: 'audio/webm',
            size: duration * 1600,
            url: 'simulated-voice',
            durationSec: duration,
          },
        });
      };

      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = () => {
          const mimeType = recorder.mimeType || 'audio/webm';
          const blob = new Blob(recordChunks, { type: mimeType });
          stopHardware();
          mediaRecorder = null;
          finalizeVoice(blob, mimeType);
        };
        try {
          recorder.stop();
        } catch {
          stopHardware();
          mediaRecorder = null;
          finalizeVoice(null, 'audio/webm');
        }
      } else {
        stopHardware();
        mediaRecorder = null;
        finalizeVoice(null, 'audio/webm');
      }
    });

    function submitText() {
      const trimmed = inputEl.value.trim();
      if (!trimmed) {
        if (isEditingFn && isEditingFn()) showToast('Message cannot be empty');
        return;
      }
      inputEl.value = '';
      closeEmojiTray();
      attachMenu.classList.add('hidden');
      syncComposerLayout();
      onSendPayload({ text: trimmed, attachment: undefined });
    }

    inputEl.addEventListener('input', () => {
      syncComposerLayout();
      if (onTypingInput) {
        const hasText = Boolean(inputEl.value.trim()) && !(isEditingFn && isEditingFn());
        onTypingInput(hasText);
      }
    });
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && isEditingFn && isEditingFn()) {
        e.preventDefault();
        if (onCancelEdit) onCancelEdit();
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submitText();
      }
    });
    formEl.addEventListener('submit', (e) => {
      e.preventDefault();
      submitText();
    });

    return {
      reset: () => {
        closeEmojiTray();
        syncComposerLayout();
      },
    };
  }

  const SEND_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';
  const SAVE_EDIT_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

  function syncEditSendButton(btnId, editing, defaultLabel) {
    const btn = $(btnId);
    if (!btn) return;
    btn.classList.toggle('editing', editing);
    btn.innerHTML = editing ? SAVE_EDIT_ICON_SVG : SEND_ICON_SVG;
    btn.setAttribute('aria-label', editing ? 'Save edited message' : defaultLabel);
  }

  // ---------- Inbox & Private Messages (Appwrite Live) ----------
  let currentChatPeerId = '';
  let currentChatName = '';
  let pmReplyTarget = null;
  let pmEditTargetId = '';

  function getDmReadMap() {
    try {
      const parsed = JSON.parse(mySettings.dmReadJson || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  async function markConversationRead(peerUserId, { forceWrite = false } = {}) {
    if (!currentUser || !peerUserId) return;
    const conv = cachedInboxConversations.find((c) => c.peerId === peerUserId);
    const hadUnread = Boolean(conv && conv.unread > 0);
    if (conv) conv.unread = 0;
    updateInboxBadge();
    if (!hadUnread && !forceWrite) return;

    const map = getDmReadMap();
    map[peerUserId] = new Date().toISOString();
    mySettings.dmReadJson = JSON.stringify(map);
    saveUserSettings(currentUser.$id, mySettings).catch(() => {});
  }

  async function loadInbox({ silent = false, maxAgeMs = 0 } = {}) {
    if (!currentUser) return [];
    const now = Date.now();
    if (maxAgeMs > 0 && lastInboxFetchAt > 0 && now - lastInboxFetchAt < maxAgeMs) {
      if (!silent && !$('inboxScreen').classList.contains('hidden')) renderInboxList();
      return cachedInboxConversations;
    }
    try {
      const rows = await listAllMyPrivateMessages(currentUser.$id, MAX_CHAT_MESSAGES);
      lastInboxFetchAt = Date.now();
      const readMap = getDmReadMap();
      const convMap = new Map();

      for (const row of rows) {
        const iAmSender = row.senderId === currentUser.$id;
        const peerId = iAmSender ? row.receiverId : row.senderId;
        const peerProfile = profilesById.get(peerId);
        const peerName = (peerProfile && peerProfile.name) || (iAmSender ? row.receiverName : row.senderName) || 'User';

        if (!convMap.has(peerId)) {
          convMap.set(peerId, {
            peerId,
            name: peerName,
            unread: 0,
            messages: [],
          });
        }
        const conv = convMap.get(peerId);
        const mapped = mapMessageRow(row, currentUser.$id, []);
        conv.messages.push(mapped);
        trimToLastMessages(conv.messages);

        if (!iAmSender && currentChatPeerId !== peerId) {
          const lastReadIso = readMap[peerId] || '';
          if (!lastReadIso || String(row.$createdAt || '') > lastReadIso) {
            conv.unread += 1;
          }
        }
      }

      cachedInboxConversations = Array.from(convMap.values()).sort((a, b) => {
        const lastA = a.messages[a.messages.length - 1];
        const lastB = b.messages[b.messages.length - 1];
        return String((lastB && lastB.createdAt) || '').localeCompare(String((lastA && lastA.createdAt) || ''));
      });
      updateInboxBadge();
      if (!silent && !$('inboxScreen').classList.contains('hidden')) {
        renderInboxList();
      }
      return cachedInboxConversations;
    } catch {
      return cachedInboxConversations;
    }
  }

  function updateInboxBadge() {
    const total = cachedInboxConversations.reduce((n, c) => n + (c.unread || 0), 0);
    if ($('inboxBadge')) {
      $('inboxBadge').textContent = String(total);
      $('inboxBadge').style.display = total ? 'grid' : 'none';
    }
  }

  function renderInboxList() {
    const st = getSettings();
    const list = $('inboxList');
    if (!st.pms) {
      list.innerHTML = '<div class="empty-state">PMs / DMs are turned off. To receive and open private messages, enable PMs in Settings.</div>';
      return;
    }
    const chats = cachedInboxConversations
      .filter((c) => c.messages.length > 0)
      .sort((a, b) => (b.unread || 0) - (a.unread || 0));
    if (!chats.length) {
      list.innerHTML = '<div class="empty-state">No private messages yet. Add friends or tap a member in Chat Zone to start a conversation.</div>';
      return;
    }
    list.innerHTML = chats
      .map((c, i) => {
        const last = c.messages[c.messages.length - 1];
        const person = profilesById.get(c.peerId);
        const isOnline = isProfileCurrentlyOnline(person);
        const preview = (last.from === 'me' && !last.deleted ? 'You: ' : '') + getMessagePreviewText(last);
        return (
          '<button class="inbox-card" data-inbox="' +
          i +
          '" type="button"><span class="person-avatar ' +
          (isOnline ? 'online' : '') +
          '">' +
          escapeHtml(avatarLetter(c.name)) +
          '</span><span class="inbox-info"><strong>' +
          escapeHtml(c.name) +
          '</strong><small>' +
          renderTextSegmentWithGifEmojisHtml(preview, 'inline-gif-emoji inline-gif-emoji-sm') +
          '</small></span><span class="inbox-meta"><small>' +
          escapeHtml(last.time) +
          '</small>' +
          (c.unread ? '<span class="unread-dot">' + c.unread + '</span>' : '') +
          '</span></button>'
        );
      })
      .join('');
    list.querySelectorAll('[data-inbox]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const c = chats[Number(/** @type {HTMLElement} */ (btn).dataset.inbox)];
        if (c) openChatPage({ userId: c.peerId, name: c.name });
      })
    );
  }

  async function openInboxPage() {
    hideAllScreens();
    show('inboxScreen');
    renderInboxList();
    loadInbox({ silent: false, maxAgeMs: INBOX_TTL_MS });
  }

  function setPmReply(target) {
    if (target && pmEditTargetId) setPmEditTarget(null);
    pmReplyTarget = target;
    if (!target) {
      hide('pmReplyBar');
      return;
    }
    $('pmReplySender').textContent = 'Replying to ' + target.sender;
    $('pmReplyText').textContent = formatReplySnippet(replaceCustomGifEmojiTokensForPreview(target.text), 72);
    show('pmReplyBar');
    $('chatInput').focus();
  }
  $('pmReplyCancel').addEventListener('click', () => setPmReply(null));

  function setPmEditTarget(msg) {
    if (!msg) {
      const wasEditing = Boolean(pmEditTargetId);
      pmEditTargetId = '';
      hide('pmEditBar');
      syncEditSendButton('pmSendBtn', false, 'Send message');
      if (wasEditing) {
        /** @type {HTMLTextAreaElement} */ ($('chatInput')).value = '';
        if (typeof pmComposer !== 'undefined') pmComposer.reset();
      }
      return;
    }
    setPmReply(null);
    pmEditTargetId = msg.id;
    $('pmEditPreview').textContent = formatReplySnippet(replaceCustomGifEmojiTokensForPreview(msg.text), 72);
    show('pmEditBar');
    syncEditSendButton('pmSendBtn', true, 'Send message');
    const input = /** @type {HTMLTextAreaElement} */ ($('chatInput'));
    input.value = msg.text || '';
    if (typeof pmComposer !== 'undefined') pmComposer.reset();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  $('pmEditCancel').addEventListener('click', () => setPmEditTarget(null));

  const pmComposer = setupComposer({
    inputId: 'chatInput',
    formId: 'chatForm',
    emojiBtnId: 'pmEmojiBtn',
    emojiTrayId: 'pmEmojiTray',
    cameraBtnId: 'pmCameraBtn',
    micBtnId: 'pmMicBtn',
    attachMenuId: 'pmAttachMenu',
    uploadImagesBtnId: 'pmUploadImagesBtn',
    uploadFilesBtnId: 'pmUploadFilesBtn',
    shareMediaBtnId: 'pmShareMediaBtn',
    imageInputId: 'pmImageInput',
    fileInputId: 'pmFileInput',
    recordBarId: 'pmRecordBar',
    recordTimeId: 'pmRecordTime',
    recordCancelId: 'pmRecordCancel',
    recordSendId: 'pmRecordSend',
    isEditingFn: () => Boolean(pmEditTargetId),
    onCancelEdit: () => setPmEditTarget(null),
    getPeerIdFn: () => currentChatPeerId,
    onTypingInput: (hasText) => {
      if (currentChatPeerId) notifyTypingActivity('pm', currentChatPeerId, hasText);
    },
    onSendPayload: async ({ text, attachment }) => {
      if (!currentUser || !currentChatPeerId) return;
      const peerId = currentChatPeerId;
      const peerName = currentChatName;

      if (pmEditTargetId && !attachment) {
        const targetMsg = currentPmMessages.find((m) => m.id === pmEditTargetId);
        if (targetMsg && canEditMessage(targetMsg, targetMsg.from === 'me')) {
          const res = applyMessageEdit(targetMsg, text);
          setPmEditTarget(null);
          activeMsgKey = '';
          emojiPickerKey = '';
          openMenuKey = '';
          if (res.updated) {
            const prevText = targetMsg.text;
            const prevEdited = targetMsg.edited;
            targetMsg.text = res.message.text;
            targetMsg.edited = true;
            playChatSound('send');
            renderChat({ scrollBottom: false });
            showToast('Message edited');
            try {
              await editPrivateMessage(targetMsg.id, res.message.text);
            } catch (err) {
              targetMsg.text = prevText;
              targetMsg.edited = prevEdited;
              renderChat({ scrollBottom: false });
              showToast(getAppwriteErrorMessage(err, 'Could not edit message.'));
            }
          }
          return;
        }
        setPmEditTarget(null);
      }

      const replySnapshot = pmReplyTarget ? { ...pmReplyTarget } : null;
      setPmReply(null);
      activeMsgKey = '';
      emojiPickerKey = '';
      openMenuKey = '';

      const timeLabel = timeNow();
      const optId = 'opt_' + makeMsgId();
      const optMsg = {
        id: optId,
        createdAt: new Date().toISOString(),
        from: 'me',
        senderId: currentUser.$id,
        sender: 'You',
        receiverId: peerId,
        receiverName: peerName,
        conversationKey: buildConversationKey(currentUser.$id, peerId),
        text: String(text || '').trim(),
        time: timeLabel,
        replyTo: replySnapshot || undefined,
        attachment,
        edited: false,
        deleted: false,
        reactions: {},
        _optimistic: true,
      };
      currentPmMessages.push(optMsg);
      trimToLastMessages(currentPmMessages);
      pmMessagesByPeer.set(peerId, currentPmMessages);
      playChatSound('send');
      renderChat({ scrollBottom: true });

      try {
        const created = await sendPrivateMessage({
          senderId: currentUser.$id,
          senderName: myProfile.name || 'You',
          receiverId: peerId,
          receiverName: peerName,
          text,
          timeLabel,
          replyTo: replySnapshot,
          attachment,
        });
        if (created && created.$id) {
          const dupIdx = currentPmMessages.findIndex((m) => m.id === created.$id);
          if (dupIdx >= 0) {
            const cleaned = currentPmMessages.filter((m) => m.id !== optId);
            currentPmMessages.length = 0;
            currentPmMessages.push(...cleaned);
          } else {
            const idx = currentPmMessages.findIndex((m) => m.id === optId);
            if (idx >= 0) {
              currentPmMessages[idx] = mapMessageRow(created, currentUser.$id, []);
            }
          }
          trimToLastMessages(currentPmMessages);
          if (currentChatPeerId === peerId && !$('chatScreen').classList.contains('hidden')) {
            renderChat({ scrollBottom: false });
          }
          syncInboxWithPrivateRow(created, false);
        }
      } catch (err) {
        const cleaned = currentPmMessages.filter((m) => m.id !== optId);
        currentPmMessages.length = 0;
        currentPmMessages.push(...cleaned);
        if (currentChatPeerId === peerId && !$('chatScreen').classList.contains('hidden')) {
          renderChat({ scrollBottom: false });
        }
        showToast(getAppwriteErrorMessage(err, 'Failed to send message.'));
      }
    },
  });

  async function loadAndRenderPmChat(peerUserId, opts = { scrollBottom: true, playSoundOnNew: false }) {
    if (!currentUser || !peerUserId) return;
    const prevLastId = currentPmMessages.length ? currentPmMessages[currentPmMessages.length - 1].id : '';
    try {
      const msgs = trimToLastMessages(await listConversationWithReactions(currentUser.$id, peerUserId, MAX_CHAT_MESSAGES));
      loadedPmPeers.add(peerUserId);
      pmMessagesByPeer.set(peerUserId, msgs);
      if (currentChatPeerId === peerUserId) {
        currentPmMessages = msgs;
      }
      const newLast = msgs.length ? msgs[msgs.length - 1] : null;
      const hasNewIncoming = Boolean(
        opts.playSoundOnNew && newLast && newLast.id !== prevLastId && newLast.from === 'them'
      );
      if (hasNewIncoming) {
        playChatSound('receive');
        markConversationRead(peerUserId, { forceWrite: true });
      }
      if (currentChatPeerId === peerUserId) {
        renderChat({ scrollBottom: opts.scrollBottom || hasNewIncoming });
      }
    } catch {
      if (currentChatPeerId === peerUserId) {
        renderChat({ scrollBottom: opts.scrollBottom });
      }
    }
  }

  function renderChat(opts = { scrollBottom: true }) {
    const scrollBottom = opts.scrollBottom !== false;
    $('chatTitle').textContent = currentChatName;
    const peerProfile = profilesById.get(currentChatPeerId);
    const isOnline = isProfileCurrentlyOnline(peerProfile);
    $('chatStatus').innerHTML = isOnline ? '<span class="dot"></span><span>Active now</span>' : '<span>Recently active</span>';
    const box = $('chatBox');
    const prevScroll = box.scrollTop;
    if (!currentPmMessages.length) {
      box.innerHTML = '<div class="empty-state">No messages yet. Say hi to ' + escapeHtml(currentChatName) + '.</div>';
      return;
    }
    const meKey = myProfile.name || 'You';
    box.innerHTML = currentPmMessages
      .map((m) => {
        const isMe = m.from === 'me';
        const senderName = isMe ? 'You' : currentChatName;
        return renderBubbleRowHtml(m, isMe, senderName, '', meKey, 'pm');
      })
      .join('');
    bindMessageActions(box, 'pm');
    box.scrollTop = scrollBottom ? box.scrollHeight : prevScroll;
  }

  async function openChatPage(peerOrName) {
    if (!getSettings().pms) {
      showInfoModal('PMs Turned Off', 'PMs / DMs are turned off. Please enable PMs in Settings to start a chat.');
      return;
    }
    let peerId = '';
    let peerName = '';
    if (typeof peerOrName === 'string') {
      peerName = peerOrName;
      for (const p of profilesById.values()) {
        if ((p.name || '').toLowerCase() === peerName.toLowerCase()) {
          peerId = p.userId;
          break;
        }
      }
    } else if (peerOrName && typeof peerOrName === 'object') {
      peerId = peerOrName.userId || '';
      peerName = peerOrName.name || 'User';
    }
    if (!peerId) {
      showToast('User profile not found.');
      return;
    }

    currentChatPeerId = peerId;
    currentChatName = peerName;
    activeMsgKey = '';
    emojiPickerKey = '';
    openMenuKey = '';
    reactBoxKey = '';
    reactBoxTab = 'all';
    setPmReply(null);
    setPmEditTarget(null);
    /** @type {HTMLTextAreaElement} */ ($('chatInput')).value = '';
    pmComposer.reset();
    hide('pmEmojiTray');
    hide('pmAttachMenu');
    hide('pmTypingRow');

    const conv = cachedInboxConversations.find((c) => c.peerId === peerId);
    const cachedMsgs = trimToLastMessages(
      pmMessagesByPeer.get(peerId) || (conv && conv.messages ? [...conv.messages] : [])
    );
    currentPmMessages = cachedMsgs;
    if (!pmMessagesByPeer.has(peerId)) {
      pmMessagesByPeer.set(peerId, currentPmMessages);
    }

    markConversationRead(peerId);

    hideAllScreens();
    show('chatScreen');
    $('chatTitle').textContent = currentChatName;
    renderTypingIndicators();

    if (loadedPmPeers.has(peerId)) {
      renderChat({ scrollBottom: true });
      return;
    }
    if (currentPmMessages.length > 0) {
      renderChat({ scrollBottom: true });
    } else {
      $('chatBox').innerHTML = '<div class="empty-state">Loading conversation…</div>';
    }
    loadAndRenderPmChat(peerId, { scrollBottom: true });
  }

  $('chatBack').addEventListener('click', () => {
    hide('pmTypingRow');
    currentChatPeerId = '';
    currentChatName = '';
    currentPmMessages = [];
    activeMsgKey = '';
    emojiPickerKey = '';
    openMenuKey = '';
    reactBoxKey = '';
    reactBoxTab = 'all';
    setPmReply(null);
    setPmEditTarget(null);
    hide('chatScreen');
    show('inboxScreen');
    renderInboxList();
  });

  // ---------- Group Chat Rooms & Members List (Appwrite Live) ----------
  let currentGroupName = 'Pakistan Chat';
  let groupReplyTarget = null;
  let groupEditTargetId = '';

  function setGroupReply(target) {
    if (target && groupEditTargetId) setGroupEditTarget(null);
    groupReplyTarget = target;
    if (!target) {
      hide('groupReplyBar');
      return;
    }
    $('groupReplySender').textContent = 'Replying to ' + target.sender;
    $('groupReplyText').textContent = formatReplySnippet(replaceCustomGifEmojiTokensForPreview(target.text), 72);
    show('groupReplyBar');
    $('groupChatInput').focus();
  }
  $('groupReplyCancel').addEventListener('click', () => setGroupReply(null));

  function setGroupEditTarget(msg) {
    if (!msg) {
      const wasEditing = Boolean(groupEditTargetId);
      groupEditTargetId = '';
      hide('groupEditBar');
      syncEditSendButton('groupSendBtn', false, 'Send group message');
      if (wasEditing) {
        /** @type {HTMLTextAreaElement} */ ($('groupChatInput')).value = '';
        if (typeof groupComposer !== 'undefined') groupComposer.reset();
      }
      return;
    }
    setGroupReply(null);
    groupEditTargetId = msg.id;
    $('groupEditPreview').textContent = formatReplySnippet(replaceCustomGifEmojiTokensForPreview(msg.text), 72);
    show('groupEditBar');
    syncEditSendButton('groupSendBtn', true, 'Send group message');
    const input = /** @type {HTMLTextAreaElement} */ ($('groupChatInput'));
    input.value = msg.text || '';
    if (typeof groupComposer !== 'undefined') groupComposer.reset();
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }
  $('groupEditCancel').addEventListener('click', () => setGroupEditTarget(null));

  function getGroupRoster(_roomName) {
    const profile = getProfile();
    const meId = currentUser ? currentUser.$id : '';
    const selfEntry = {
      userId: meId,
      name: profile.name || 'You',
      role: 'Member',
      bio: profile.bio || 'Using Aqofy.',
      photo: profile.photo || '',
      online: true,
      isSelf: true,
    };

    const others = [];
    for (const p of profilesById.values()) {
      if (!p || p.userId === meId) continue;
      others.push({
        userId: p.userId,
        name: p.name || 'Member',
        role: 'Member',
        bio: p.bio || 'Using Aqofy.',
        photo: isSafeMediaOrDataUrl(p.photo) ? p.photo : '',
        online: isProfileCurrentlyOnline(p),
        isSelf: false,
      });
    }
    others.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    return [selfEntry, ...others];
  }

  function roleBadgeHtml(_role) {
    return '';
  }

  const groupComposer = setupComposer({
    inputId: 'groupChatInput',
    formId: 'groupChatForm',
    emojiBtnId: 'chatEmojiBtn',
    emojiTrayId: 'groupEmojiTray',
    cameraBtnId: 'chatCameraBtn',
    micBtnId: 'chatMicBtn',
    attachMenuId: 'groupAttachMenu',
    uploadImagesBtnId: 'groupUploadImagesBtn',
    uploadFilesBtnId: 'groupUploadFilesBtn',
    shareMediaBtnId: 'groupShareMediaBtn',
    imageInputId: 'groupImageInput',
    fileInputId: 'groupFileInput',
    recordBarId: 'groupRecordBar',
    recordTimeId: 'groupRecordTime',
    recordCancelId: 'groupRecordCancel',
    recordSendId: 'groupRecordSend',
    isEditingFn: () => Boolean(groupEditTargetId),
    onCancelEdit: () => setGroupEditTarget(null),
    getPeerIdFn: () => '',
    onTypingInput: (hasText) => {
      if (currentGroupName) notifyTypingActivity('group', currentGroupName, hasText);
    },
    onSendPayload: async ({ text, attachment }) => {
      if (!currentUser) return;
      const room = currentGroupName;
      const list = cachedGroupMessages[room] || (cachedGroupMessages[room] = []);

      if (groupEditTargetId && !attachment) {
        const targetMsg = list.find((m) => m.id === groupEditTargetId);
        if (targetMsg && canEditMessage(targetMsg, targetMsg.from === 'me')) {
          const res = applyMessageEdit(targetMsg, text);
          setGroupEditTarget(null);
          activeMsgKey = '';
          emojiPickerKey = '';
          openMenuKey = '';
          if (res.updated) {
            const prevText = targetMsg.text;
            const prevEdited = targetMsg.edited;
            targetMsg.text = res.message.text;
            targetMsg.edited = true;
            playChatSound('send');
            renderGroupChat({ scrollBottom: false });
            showToast('Message edited');
            try {
              await editGroupMessage(targetMsg.id, res.message.text);
            } catch (err) {
              targetMsg.text = prevText;
              targetMsg.edited = prevEdited;
              renderGroupChat({ scrollBottom: false });
              showToast(getAppwriteErrorMessage(err, 'Unable to edit message.'));
            }
          }
          return;
        }
        setGroupEditTarget(null);
      }

      const replySnapshot = groupReplyTarget ? { ...groupReplyTarget } : null;
      setGroupReply(null);
      activeMsgKey = '';
      emojiPickerKey = '';
      openMenuKey = '';

      const timeLabel = timeNow();
      const optId = 'opt_' + makeMsgId();
      const optMsg = {
        id: optId,
        createdAt: new Date().toISOString(),
        from: 'me',
        senderId: currentUser.$id,
        sender: myProfile.name || 'You',
        role: 'Member',
        text: String(text || '').trim(),
        time: timeLabel,
        replyTo: replySnapshot || undefined,
        attachment,
        edited: false,
        deleted: false,
        reactions: {},
        _optimistic: true,
      };
      list.push(optMsg);
      trimToLastMessages(list);
      playChatSound('send');
      renderGroupChat({ scrollBottom: true });

      try {
        const created = await sendGroupMessage({
          roomName: room,
          senderId: currentUser.$id,
          senderName: myProfile.name || 'You',
          text,
          timeLabel,
          replyTo: replySnapshot,
          attachment,
        });
        if (created && created.$id) {
          const dupIdx = list.findIndex((m) => m.id === created.$id);
          if (dupIdx >= 0) {
            cachedGroupMessages[room] = trimToLastMessages(list.filter((m) => m.id !== optId));
          } else {
            const idx = list.findIndex((m) => m.id === optId);
            if (idx >= 0) {
              list[idx] = mapMessageRow(created, currentUser.$id, []);
            }
            trimToLastMessages(list);
          }
          if (!$('groupChatScreen').classList.contains('hidden') && currentGroupName === room) {
            renderGroupChat({ scrollBottom: false });
          }
        }
      } catch (err) {
        cachedGroupMessages[room] = list.filter((m) => m.id !== optId);
        if (!$('groupChatScreen').classList.contains('hidden') && currentGroupName === room) {
          renderGroupChat({ scrollBottom: false });
        }
        showToast(getAppwriteErrorMessage(err, 'Failed to send message.'));
      }
    },
  });

  async function loadAndRenderGroupChat(roomName, opts = { scrollBottom: true, playSoundOnNew: false }) {
    if (!currentUser) return;
    const prevList = cachedGroupMessages[roomName] || [];
    const prevLastId = prevList.length ? prevList[prevList.length - 1].id : '';
    try {
      const msgs = trimToLastMessages(
        await listGroupMessagesWithReactions(roomName, currentUser.$id, MAX_CHAT_MESSAGES)
      );
      loadedGroupRooms.add(roomName);
      cachedGroupMessages[roomName] = msgs;
      const newLast = msgs.length ? msgs[msgs.length - 1] : null;
      const hasNewIncoming = Boolean(
        opts.playSoundOnNew && newLast && newLast.id !== prevLastId && newLast.from === 'them'
      );
      if (hasNewIncoming) {
        playChatSound('receive');
      }
      if (currentGroupName === roomName && !$('groupChatScreen').classList.contains('hidden')) {
        renderGroupChat({ scrollBottom: opts.scrollBottom || hasNewIncoming });
      }
    } catch {
      if (currentGroupName === roomName && !$('groupChatScreen').classList.contains('hidden')) {
        renderGroupChat({ scrollBottom: opts.scrollBottom });
      }
    }
  }

  function renderGroupChat(opts = { scrollBottom: true }) {
    const scrollBottom = opts.scrollBottom !== false;
    const msgs = cachedGroupMessages[currentGroupName] || [];
    const roster = getGroupRoster(currentGroupName);
    $('groupTitle').textContent = currentGroupName;
    $('groupMembersCount').textContent = String(roster.length);
    const box = $('groupChatBox');
    const prevScroll = box.scrollTop;
    if (!msgs.length) {
      box.innerHTML = '<div class="empty-state">No messages yet in ' + escapeHtml(currentGroupName) + '. Start the conversation!</div>';
      return;
    }
    const meKey = myProfile.name || 'You';
    box.innerHTML = msgs
      .map((m) => {
        const isMe = m.from === 'me';
        const sender = isMe ? meKey : m.sender || 'Member';
        return renderBubbleRowHtml(m, isMe, sender, roleBadgeHtml(m.role), meKey, 'group');
      })
      .join('');
    bindMessageActions(box, 'group');
    box.scrollTop = scrollBottom ? box.scrollHeight : prevScroll;
  }

  async function openGroupChatPage(roomName) {
    currentGroupName = roomName || 'Pakistan Chat';
    activeMsgKey = '';
    emojiPickerKey = '';
    openMenuKey = '';
    reactBoxKey = '';
    reactBoxTab = 'all';
    setGroupReply(null);
    setGroupEditTarget(null);
    /** @type {HTMLTextAreaElement} */ ($('groupChatInput')).value = '';
    groupComposer.reset();
    hide('groupEmojiTray');
    hide('groupAttachMenu');
    hide('groupTypingRow');
    hideAllScreens();
    show('groupChatScreen');
    $('groupTitle').textContent = currentGroupName;
    renderTypingIndicators();

    if (loadedGroupRooms.has(currentGroupName)) {
      renderGroupChat({ scrollBottom: true });
      refreshProfilesDirectory({ maxAgeMs: PROFILES_TTL_MS });
      return;
    }

    $('groupChatBox').innerHTML = '<div class="empty-state">Loading room messages…</div>';
    refreshProfilesDirectory({ maxAgeMs: PROFILES_TTL_MS });
    loadAndRenderGroupChat(currentGroupName, { scrollBottom: true });
  }

  $('groupBack').addEventListener('click', () => {
    hide('groupTypingRow');
    activeMsgKey = '';
    emojiPickerKey = '';
    openMenuKey = '';
    reactBoxKey = '';
    reactBoxTab = 'all';
    setGroupReply(null);
    setGroupEditTarget(null);
    showMainScreen('roomsScreen');
  });

  // ---------- Group Members Modal ----------
  function memberToneIndex(name) {
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
      hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
    }
    return hash % 6;
  }

  function renderGroupMembersList() {
    const query = (/** @type {HTMLInputElement} */ ($('membersSearchInput')).value || '').trim().toLowerCase();
    const roster = getGroupRoster(currentGroupName);
    const filtered = roster.filter((m) => !query || m.name.toLowerCase().includes(query) || (m.bio || '').toLowerCase().includes(query));
    const onlineCnt = roster.filter((m) => m.online).length;
    $('membersModalTitle').textContent = currentGroupName + ' Members';
    $('membersModalSub').textContent = onlineCnt + ' online · ' + roster.length + ' members';
    if (!filtered.length) {
      $('membersModalList').innerHTML = '<div class="empty-state">No matching members found.</div>';
      return;
    }
    const dotsSvg = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
    $('membersModalList').innerHTML = filtered
      .map((m) => {
        const snippet = formatBioSnippet(m.bio) || 'Using Aqofy';
        const tone = memberToneIndex(m.name);
        const dpInner = m.photo && isSafeMediaOrDataUrl(m.photo)
          ? '<img src="' + escapeHtml(m.photo) + '" alt="' + escapeHtml(m.name) + '">'
          : escapeHtml(avatarLetter(m.name));
        const dotClass = m.online ? 'online' : 'offline';
        const dotTitle = m.online ? 'Online' : 'Offline';
        return (
          '<div class="member-row">' +
          '<div class="member-dp tone-' +
          tone +
          '">' +
          dpInner +
          '<span class="member-status-dot ' +
          dotClass +
          '" title="' +
          dotTitle +
          '" aria-label="' +
          dotTitle +
          '"></span></div>' +
          '<div class="member-info"><div class="member-name">' +
          escapeHtml(m.name) +
          (m.isSelf ? ' <small>(You)</small>' : '') +
          '</div><div class="member-bio">' +
          escapeHtml(snippet) +
          '</div></div>' +
          (!m.isSelf
            ? '<button type="button" class="member-dots-btn" data-member-id="' +
              escapeHtml(m.userId) +
              '" data-member-menu="' +
              escapeHtml(m.name) +
              '" aria-label="Member options for ' +
              escapeHtml(m.name) +
              '">' +
              dotsSvg +
              '</button>'
            : '') +
          '</div>'
        );
      })
      .join('');

    $('membersModalList')
      .querySelectorAll('[data-member-menu]')
      .forEach((btn) =>
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const el = /** @type {HTMLElement} */ (btn);
          const memberId = el.dataset.memberId || '';
          const memberName = el.dataset.memberMenu || 'Member';
          hide('groupMembersBackdrop');
          openModal(
            memberName,
            `
            <p>Connect with <strong>${escapeHtml(memberName)}</strong></p>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">
              <button type="button" id="memberQuickPmBtn" class="btn" style="flex:1;min-width:130px">Send Private Message</button>
              <button type="button" id="memberQuickAddBtn" class="btn secondary" style="flex:1;min-width:130px">Add Friend</button>
            </div>
            `,
            { mode: 'info', hideSave: true }
          );
          const pmBtn = $('memberQuickPmBtn');
          const addBtn = $('memberQuickAddBtn');
          if (pmBtn) {
            pmBtn.addEventListener('click', () => {
              hide('modalBackdrop');
              openChatPage({ userId: memberId, name: memberName });
            });
          }
          if (addBtn) {
            addBtn.addEventListener('click', async () => {
              if (!currentUser || !memberId) return;
              try {
                await sendFriendRequest({
                  fromUserId: currentUser.$id,
                  fromName: myProfile.name || 'Aqofy User',
                  toUserId: memberId,
                  toName: memberName,
                });
                hide('modalBackdrop');
                await loadFriendships();
                showToast('Friend request sent to ' + memberName);
              } catch (err) {
                showToast(getAppwriteErrorMessage(err, 'Could not send friend request.'));
              }
            });
          }
        })
      );
  }
  $('groupMembersBtn').addEventListener('click', () => {
    /** @type {HTMLInputElement} */ ($('membersSearchInput')).value = '';
    renderGroupMembersList();
    show('groupMembersBackdrop');
    refreshProfilesDirectory({ maxAgeMs: PROFILE_PHOTOS_TTL_MS, includePhoto: true });
  });
  $('membersSearchInput').addEventListener('input', renderGroupMembersList);
  $('membersCloseBtn').addEventListener('click', () => hide('groupMembersBackdrop'));
  $('groupMembersBackdrop').addEventListener('click', (e) => {
    if (e.target === $('groupMembersBackdrop')) hide('groupMembersBackdrop');
  });

  // ---------- Profile (Appwrite Live) ----------
  function getProfile() {
    return myProfile;
  }

  function refreshProfileUI() {
    const profile = getProfile();
    const letter = avatarLetter(profile.name);
    const safePhoto = isSafeMediaOrDataUrl(profile.photo) ? profile.photo : '';
    const drawerAvatar = $('drawerAvatar');
    if (drawerAvatar) {
      drawerAvatar.innerHTML = safePhoto
        ? '<img src="' + escapeHtml(safePhoto) + '" alt="">'
        : escapeHtml(letter);
    }
    if ($('drawerProfileName')) $('drawerProfileName').textContent = profile.name;
    if ($('userName')) $('userName').textContent = profile.name;
    if ($('hubUserName')) $('hubUserName').textContent = profile.name;
    const dp = $('profileDp');
    if (dp) {
      dp.innerHTML = safePhoto
        ? '<img src="' + escapeHtml(safePhoto) + '" alt="">'
        : escapeHtml(letter);
    }
    if ($('profileName')) $('profileName').textContent = profile.name;
    if ($('profileBio')) $('profileBio').textContent = profile.bio ? profile.bio : 'No bio yet.';
    if ($('profileAgeChip')) $('profileAgeChip').textContent = profile.age ? 'Age: ' + profile.age : 'Age: Not set';
    if ($('profileGenderChip')) $('profileGenderChip').textContent = profile.gender ? 'Gender: ' + profile.gender : 'Gender: Not set';
    if ($('profileCountryChip')) $('profileCountryChip').textContent = profile.country ? 'Country: ' + profile.country : 'Country: Not set';
    if ($('editName')) /** @type {HTMLInputElement} */ ($('editName')).value = profile.name;
    if ($('editBio')) /** @type {HTMLTextAreaElement} */ ($('editBio')).value = profile.bio || '';
    if ($('editAge')) /** @type {HTMLInputElement} */ ($('editAge')).value = profile.age || '';
    if ($('editGender')) /** @type {HTMLSelectElement} */ ($('editGender')).value = profile.gender || '';
    if ($('editCountry')) /** @type {HTMLSelectElement} */ ($('editCountry')).value = profile.country || '';
  }

  function openProfilePage() {
    hideAllScreens();
    show('profileScreen');
    refreshProfileUI();
  }
  $('profileEditBtn').addEventListener('click', () => {
    $('profileEditCard').scrollIntoView({ behavior: 'smooth' });
    $('editName').focus();
  });
  $('dpCameraBtn').addEventListener('click', () => $('dpInput').click());
  $('dpInput').addEventListener('change', (event) => {
    const input = /** @type {HTMLInputElement} */ (event.target);
    const file = input.files && input.files[0];
    if (!file || !currentUser) return;
    if (!file.type.startsWith('image/')) {
      showInfoModal('Invalid File', 'Please choose an image file.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = async () => {
        const size = 200;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const side = Math.min(img.width, img.height);
        const sx = (img.width - side) / 2;
        const sy = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        myProfile.photo = dataUrl;
        refreshProfileUI();
        try {
          await saveUserProfile(currentUser.$id, myProfile);
          profilesById.set(currentUser.$id, { ...myProfile });
          showToast('Profile photo updated');
        } catch (err) {
          showToast(getAppwriteErrorMessage(err, 'Could not save profile photo.'));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    input.value = '';
  });
  $('profileRemovePhoto').addEventListener('click', async () => {
    if (!currentUser) return;
    myProfile.photo = '';
    refreshProfileUI();
    try {
      await saveUserProfile(currentUser.$id, myProfile);
      profilesById.set(currentUser.$id, { ...myProfile });
      showToast('Photo removed');
    } catch (err) {
      showToast(getAppwriteErrorMessage(err, 'Could not remove photo.'));
    }
  });
  $('profileForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!currentUser) return;
    const name = /** @type {HTMLInputElement} */ ($('editName')).value.trim();
    const check = validateGuestUsername(name);
    if (!check.valid) {
      $('profileMessage').textContent = check.error || 'Please enter a valid username.';
      return;
    }
    const age = /** @type {HTMLInputElement} */ ($('editAge')).value.trim();
    if (age && (Number(age) < 13 || Number(age) > 100)) {
      $('profileMessage').textContent = 'Age must be between 13 and 100.';
      return;
    }

    myProfile.name = check.username;
    myProfile.bio = /** @type {HTMLTextAreaElement} */ ($('editBio')).value.trim();
    myProfile.age = age;
    myProfile.gender = /** @type {HTMLSelectElement} */ ($('editGender')).value;
    myProfile.country = /** @type {HTMLSelectElement} */ ($('editCountry')).value;

    try {
      await Promise.all([
        saveUserProfile(currentUser.$id, myProfile),
        updateAccountDisplayName(myProfile.name).catch(() => {}),
      ]);
      profilesById.set(currentUser.$id, { ...myProfile });
      refreshProfileUI();
      $('profileMessage').style.color = 'var(--green)';
      $('profileMessage').textContent = 'Profile saved to Appwrite.';
      setTimeout(() => {
        $('profileMessage').textContent = '';
        $('profileMessage').style.color = '';
      }, 2500);
    } catch (err) {
      $('profileMessage').style.color = '';
      $('profileMessage').textContent = getAppwriteErrorMessage(err, 'Unable to save profile.');
    }
  });

  // ---------- Live Online Counter (Derived from Appwrite Profiles) ----------
  function formatCount(n) {
    return Number(n || 0).toLocaleString('en-US');
  }
  function renderOnline() {
    let onlineUsers = 0;
    for (const p of profilesById.values()) {
      if (isProfileCurrentlyOnline(p)) onlineUsers += 1;
    }
    if (sessionActive && onlineUsers === 0) onlineUsers = 1;

    document.querySelectorAll('[data-online]').forEach((el) => {
      el.textContent = formatCount(onlineUsers);
    });
    if ($('totalOnline')) $('totalOnline').textContent = formatCount(onlineUsers);
    if ($('hubTotalOnline')) $('hubTotalOnline').textContent = formatCount(onlineUsers);
  }

  renderOnline();
  setMode('login');

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      lastHiddenAt = Date.now();
      flushPendingActiveSeconds();
      return;
    }
    if (!sessionActive || !currentUser) return;
    if (lastHiddenAt && Date.now() - lastHiddenAt > HIDDEN_RESYNC_MS) {
      lastHiddenAt = 0;
      lastHeartbeatSentAt = Date.now();
      updatePresenceHeartbeat(currentUser.$id);
      if (!$('groupChatScreen').classList.contains('hidden')) {
        loadAndRenderGroupChat(currentGroupName, { scrollBottom: false, playSoundOnNew: false });
      } else if (!$('chatScreen').classList.contains('hidden') && currentChatPeerId) {
        loadAndRenderPmChat(currentChatPeerId, { scrollBottom: false, playSoundOnNew: false });
      } else if (!$('inboxScreen').classList.contains('hidden')) {
        loadInbox({ silent: false, maxAgeMs: 30_000 });
      } else if (!$('friendsScreen').classList.contains('hidden')) {
        loadFriendships({ maxAgeMs: 30_000 }).then(renderFriends);
      }
    }
  });

  window.addEventListener('pagehide', () => {
    if (sessionActive) flushPendingActiveSeconds();
  });

  // ---------- Boot: Check Password Recovery Params & Existing Appwrite Session ----------
  (async () => {
    await initAppwriteConfig();
    const urlParams = new URLSearchParams(window.location.search);
    const recUserId = urlParams.get('userId');
    const recSecret = urlParams.get('secret');
    if (recUserId && recSecret) {
      recoveryParams = { userId: recUserId, secret: recSecret };
      try {
        window.history.replaceState({}, document.title, window.location.pathname);
      } catch {
        // ignore
      }
      openRecoveryCompleteModal();
      return;
    }

    const user = await getCurrentUser();
    if (user) {
      await enterApp(user);
    } else {
      refreshAuthInsights();
    }

    if (!authStatsTimer) {
      authStatsTimer = setInterval(() => {
        if (!sessionActive && document.visibilityState === 'visible') {
          refreshAuthInsights();
        }
      }, AUTH_STATS_REFRESH_MS);
    }
  })();
})();
