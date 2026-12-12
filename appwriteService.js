import {
  Account,
  AppwriteException,
  Channel,
  Client,
  Databases,
  ExecutionMethod,
  Functions,
  ID,
  Permission,
  Query,
  Realtime,
  Role,
  Storage,
  TablesDB,
} from 'appwrite';

const env = /** @type {any} */ (import.meta).env || {};

export const APPWRITE_CONFIG = {
  endpoint: String(env.VITE_APPWRITE_ENDPOINT || 'https://sgp.cloud.appwrite.io/v1').trim(),
  projectId: String(env.VITE_APPWRITE_PROJECT_ID || '6b1b7ed400381f742162').trim(),
  databaseId: String(env.VITE_APPWRITE_DATABASE_ID || '6b1b7f3c00269055dff8').trim(),
  bucketId: String(env.VITE_APPWRITE_BUCKET_ID || 'aqofy_media').trim(),
  giphyFunctionId: String(env.VITE_APPWRITE_GIPHY_FUNCTION_ID || 'giphy_proxy').trim(),
};

export const TABLES = {
  PROFILES: 'profiles',
  SETTINGS: 'user_settings',
  FRIENDSHIPS: 'friendships',
  GROUP_MESSAGES: 'group_messages',
  PRIVATE_MESSAGES: 'private_messages',
  REACTIONS: 'message_reactions',
  STATS: 'platform_stats',
};

const client = new Client()
  .setEndpoint(APPWRITE_CONFIG.endpoint)
  .setProject(APPWRITE_CONFIG.projectId);

const account = new Account(client);
const tablesDB = new TablesDB(client);
const databases = new Databases(client);
const storage = new Storage(client);
const realtime = new Realtime(client);
const functions = new Functions(client);

let configHydrated = false;
let giphyFunctionAvailable = true;
const DB_MODE_STORAGE_KEY = 'aqofy_db_mode_v1';
let dbModeConfirmed = false;
/** @type {'tablesdb' | 'databases'} */
let dbMode = (() => {
  try {
    const saved = localStorage.getItem(DB_MODE_STORAGE_KEY);
    if (saved === 'tablesdb' || saved === 'databases') {
      dbModeConfirmed = true;
      return saved;
    }
  } catch {
    // ignore
  }
  return 'tablesdb';
})();

let selectSupported = true;
let typingColumnSupported = true;
const STATS_CACHE_TTL_MS = 30 * 60_000;
const PLATFORM_STATS_STORAGE_KEY = 'aqofy_platform_stats_v1';
const inflightReads = new Map();
const sessionProfileCache = new Map();
const sessionSettingsCache = new Map();
const myReactionIdCache = new Map();
let platformStatsCache = null;

function setConfirmedDbMode(nextMode) {
  dbMode = nextMode;
  dbModeConfirmed = true;
  try {
    localStorage.setItem(DB_MODE_STORAGE_KEY, nextMode);
  } catch {
    // ignore
  }
}

function dedupeRead(key, fn) {
  if (inflightReads.has(key)) return inflightReads.get(key);
  const p = Promise.resolve()
    .then(fn)
    .finally(() => {
      inflightReads.delete(key);
    });
  inflightReads.set(key, p);
  return p;
}

export function clearAppwriteClientCaches() {
  sessionProfileCache.clear();
  sessionSettingsCache.clear();
  myReactionIdCache.clear();
  inflightReads.clear();
}

export async function initAppwriteConfig() {
  if (configHydrated) return APPWRITE_CONFIG;
  configHydrated = true;
  try {
    const res = await fetch('/api/config', { headers: { Accept: 'application/json' } });
    if (res.ok) {
      const cfg = await res.json();
      if (cfg && typeof cfg === 'object') {
        if (cfg.appwriteEndpoint) APPWRITE_CONFIG.endpoint = String(cfg.appwriteEndpoint).trim();
        if (cfg.appwriteProjectId) APPWRITE_CONFIG.projectId = String(cfg.appwriteProjectId).trim();
        if (cfg.appwriteDatabaseId) APPWRITE_CONFIG.databaseId = String(cfg.appwriteDatabaseId).trim();
        if (cfg.appwriteBucketId) APPWRITE_CONFIG.bucketId = String(cfg.appwriteBucketId).trim();
        if (cfg.appwriteGiphyFunctionId) APPWRITE_CONFIG.giphyFunctionId = String(cfg.appwriteGiphyFunctionId).trim();
        client.setEndpoint(APPWRITE_CONFIG.endpoint).setProject(APPWRITE_CONFIG.projectId);
      }
    }
  } catch {
    // Use build-time / default public config when static or offline
  }
  return APPWRITE_CONFIG;
}

export function getAppwriteErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (err instanceof AppwriteException) {
    if (err.code === 401) {
      const t = String(err.type || '').toLowerCase();
      const m = String(err.message || '').toLowerCase();
      if (t.includes('session') || t.includes('credentials') || m.includes('invalid credentials')) {
        return 'Session expired or invalid credentials. Please log in again.';
      }
      return err.message || 'Authorization error. Check Appwrite table permissions or login session.';
    }
    if (err.code === 403) return 'You do not have permission to perform this action.';
    if (err.code === 404) return 'Requested record or data store was not found.';
    if (err.code === 409) return 'This record already exists.';
    if (err.code === 429) return 'Too many requests. Please wait a moment and try again.';
    return err.message || fallback;
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function isNotFoundError(err) {
  return err instanceof AppwriteException && err.code === 404;
}

export function isConflictError(err) {
  return err instanceof AppwriteException && err.code === 409;
}

function isSessionActiveConflict(err) {
  if (!(err instanceof AppwriteException)) return false;
  const t = String(err.type || '').toLowerCase();
  const m = String(err.message || '').toLowerCase();
  return err.code === 409 || t.includes('session_already_exists') || m.includes('session is active');
}

function shouldFallbackToDatabases(err) {
  if (!(err instanceof AppwriteException)) return false;
  const type = String(err.type || '');
  const msg = String(err.message || '').toLowerCase();
  return (
    err.code === 404 &&
    (type.includes('table') ||
      type.includes('route') ||
      msg.includes('table') ||
      msg.includes('route'))
  );
}

// ---------- Dual TablesDB / Databases Adapter ----------

async function listItems(tableId, queries = []) {
  const databaseId = APPWRITE_CONFIG.databaseId;
  if (dbMode === 'tablesdb') {
    try {
      const res = await tablesDB.listRows({ databaseId, tableId, queries });
      if (!dbModeConfirmed) setConfirmedDbMode('tablesdb');
      return { items: res.rows || [], total: Number(res.total || 0) };
    } catch (err) {
      if (shouldFallbackToDatabases(err)) {
        const res2 = await databases.listDocuments({ databaseId, collectionId: tableId, queries });
        setConfirmedDbMode('databases');
        return { items: res2.documents || [], total: Number(res2.total || 0) };
      }
      throw err;
    }
  }
  const res = await databases.listDocuments({ databaseId, collectionId: tableId, queries });
  if (!dbModeConfirmed) setConfirmedDbMode('databases');
  return { items: res.documents || [], total: Number(res.total || 0) };
}

async function listItemsProjected(tableId, baseQueries = [], selectFields = []) {
  if (!selectSupported || !selectFields.length) {
    return listItems(tableId, baseQueries);
  }
  try {
    return await listItems(tableId, [...baseQueries, Query.select(selectFields)]);
  } catch (err) {
    if (err instanceof AppwriteException && err.code === 400) {
      selectSupported = false;
      return listItems(tableId, baseQueries);
    }
    throw err;
  }
}

async function getItem(tableId, rowId) {
  const databaseId = APPWRITE_CONFIG.databaseId;
  if (dbMode === 'tablesdb') {
    try {
      const row = await tablesDB.getRow({ databaseId, tableId, rowId });
      if (!dbModeConfirmed) setConfirmedDbMode('tablesdb');
      return row;
    } catch (err) {
      if (shouldFallbackToDatabases(err)) {
        const doc = await databases.getDocument({ databaseId, collectionId: tableId, documentId: rowId });
        setConfirmedDbMode('databases');
        return doc;
      }
      throw err;
    }
  }
  const doc = await databases.getDocument({ databaseId, collectionId: tableId, documentId: rowId });
  if (!dbModeConfirmed) setConfirmedDbMode('databases');
  return doc;
}

async function createItem(tableId, rowId, data, permissions) {
  const databaseId = APPWRITE_CONFIG.databaseId;
  if (dbMode === 'tablesdb') {
    try {
      const row = await tablesDB.createRow({ databaseId, tableId, rowId, data, permissions });
      if (!dbModeConfirmed) setConfirmedDbMode('tablesdb');
      return row;
    } catch (err) {
      if (shouldFallbackToDatabases(err)) {
        const doc = await databases.createDocument({
          databaseId,
          collectionId: tableId,
          documentId: rowId,
          data,
          permissions,
        });
        setConfirmedDbMode('databases');
        return doc;
      }
      throw err;
    }
  }
  return databases.createDocument({
    databaseId,
    collectionId: tableId,
    documentId: rowId,
    data,
    permissions,
  });
}

async function updateItem(tableId, rowId, data, permissions = undefined) {
  const databaseId = APPWRITE_CONFIG.databaseId;
  if (dbMode === 'tablesdb') {
    try {
      const row = await tablesDB.updateRow({ databaseId, tableId, rowId, data, permissions });
      if (!dbModeConfirmed) setConfirmedDbMode('tablesdb');
      return row;
    } catch (err) {
      if (shouldFallbackToDatabases(err)) {
        const doc = await databases.updateDocument({
          databaseId,
          collectionId: tableId,
          documentId: rowId,
          data,
          permissions,
        });
        setConfirmedDbMode('databases');
        return doc;
      }
      throw err;
    }
  }
  return databases.updateDocument({
    databaseId,
    collectionId: tableId,
    documentId: rowId,
    data,
    permissions,
  });
}

async function deleteItem(tableId, rowId) {
  const databaseId = APPWRITE_CONFIG.databaseId;
  if (dbMode === 'tablesdb') {
    try {
      const res = await tablesDB.deleteRow({ databaseId, tableId, rowId });
      if (!dbModeConfirmed) setConfirmedDbMode('tablesdb');
      return res;
    } catch (err) {
      if (shouldFallbackToDatabases(err)) {
        const res = await databases.deleteDocument({ databaseId, collectionId: tableId, documentId: rowId });
        setConfirmedDbMode('databases');
        return res;
      }
      throw err;
    }
  }
  return databases.deleteDocument({ databaseId, collectionId: tableId, documentId: rowId });
}

// ---------- Auth ----------

export async function getCurrentUser() {
  await initAppwriteConfig();
  try {
    return await account.get();
  } catch {
    return null;
  }
}

async function createSessionWithConflictRetry(createFn) {
  try {
    return await createFn();
  } catch (err) {
    if (isSessionActiveConflict(err)) {
      await account.deleteSession({ sessionId: 'current' }).catch(() => {});
      return createFn();
    }
    throw err;
  }
}

export async function signUpWithEmail({ username, email, password }) {
  await initAppwriteConfig();
  const cleanName = String(username || '').trim().slice(0, 40);
  const cleanEmail = String(email || '').trim().toLowerCase();

  await account.create({
    userId: ID.unique(),
    email: cleanEmail,
    password,
    name: cleanName,
  });

  await createSessionWithConflictRetry(() =>
    account.createEmailPasswordSession({ email: cleanEmail, password })
  );
  const user = await account.get();

  await Promise.all([
    ensureUserProfile(user, { name: cleanName, isGuest: false }),
    ensureUserSettings(user.$id),
  ]);
  incrementPlatformJoin().catch(() => {});

  return user;
}

export async function loginWithEmail({ email, password }) {
  await initAppwriteConfig();
  const cleanEmail = String(email || '').trim().toLowerCase();

  await createSessionWithConflictRetry(() =>
    account.createEmailPasswordSession({ email: cleanEmail, password })
  );
  const user = await account.get();
  await Promise.all([
    ensureUserProfile(user, { name: user.name || cleanEmail.split('@')[0], isGuest: false }),
    ensureUserSettings(user.$id),
  ]);
  return user;
}

export async function loginAsGuest(username) {
  await initAppwriteConfig();
  const cleanName = String(username || '').trim().slice(0, 40);

  await createSessionWithConflictRetry(() => account.createAnonymousSession());
  await account.updateName({ name: cleanName });
  const user = await account.get();

  await Promise.all([
    ensureUserProfile(user, { name: cleanName, isGuest: true }),
    ensureUserSettings(user.$id),
  ]);
  incrementPlatformJoin().catch(() => {});

  return user;
}

export async function logoutSession(userId) {
  await initAppwriteConfig();
  clearAppwriteClientCaches();
  if (userId) {
    try {
      await updateItem(TABLES.PROFILES, userId, {
        online: false,
        lastSeen: new Date().toISOString(),
      });
    } catch {
      // best effort
    }
  }
  try {
    await account.deleteSession({ sessionId: 'current' });
  } catch {
    // ignore if already logged out
  }
}

export async function updateAccountDisplayName(name) {
  const clean = String(name || '').trim().slice(0, 40);
  if (!clean) return;
  await account.updateName({ name: clean });
}

export async function sendPasswordRecoveryEmail(email) {
  await initAppwriteConfig();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const redirectUrl = `${window.location.origin}/`;
  await account.createRecovery({ email: cleanEmail, url: redirectUrl });
}

export async function completePasswordRecovery({ userId, secret, password }) {
  await initAppwriteConfig();
  await account.updateRecovery({ userId, secret, password });
}

// ---------- Profiles & Presence ----------

function profilePermissions(userId) {
  return [
    Permission.read(Role.users()),
    Permission.update(Role.user(userId)),
    Permission.delete(Role.user(userId)),
  ];
}

const PROFILE_DIRECTORY_FIELDS = [
  '$id',
  'userId',
  'name',
  'nameLower',
  'bio',
  'country',
  'online',
  'isGuest',
  'lastSeen',
];

export async function ensureUserProfile(user, overrides = {}) {
  const userId = user.$id;
  const fallbackName = String(overrides.name || user.name || 'Aqofy User').trim().slice(0, 40) || 'Aqofy User';
  const nowIso = new Date().toISOString();

  try {
    const existing = await getItem(TABLES.PROFILES, userId);
    const updated = await updateItem(TABLES.PROFILES, userId, {
      online: true,
      lastSeen: nowIso,
    }).catch(() => existing);
    const merged = { ...existing, ...updated, online: true, lastSeen: nowIso };
    sessionProfileCache.set(userId, { doc: merged, at: Date.now() });
    return merged;
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }

  const payload = {
    userId,
    name: fallbackName,
    nameLower: fallbackName.toLowerCase(),
    bio: '',
    age: '',
    gender: '',
    country: '',
    photo: '',
    online: true,
    isGuest: Boolean(overrides.isGuest),
    lastSeen: nowIso,
  };

  const created = await createItem(TABLES.PROFILES, userId, payload, profilePermissions(userId));
  sessionProfileCache.set(userId, { doc: created, at: Date.now() });
  return created;
}

export async function getUserProfile(userId) {
  const cached = sessionProfileCache.get(userId);
  if (cached && Date.now() - cached.at < 60_000) {
    return cached.doc;
  }
  return dedupeRead(`profile:${userId}`, async () => {
    try {
      const doc = await getItem(TABLES.PROFILES, userId);
      sessionProfileCache.set(userId, { doc, at: Date.now() });
      return doc;
    } catch {
      return null;
    }
  });
}

export async function saveUserProfile(userId, fields) {
  const cleanName = String(fields.name || '').trim().slice(0, 40);
  const payload = {
    name: cleanName,
    nameLower: cleanName.toLowerCase(),
    bio: String(fields.bio || '').trim().slice(0, 160),
    age: String(fields.age || '').trim().slice(0, 8),
    gender: String(fields.gender || '').trim().slice(0, 32),
    country: String(fields.country || '').trim().slice(0, 64),
    photo: String(fields.photo || '').slice(0, 65000),
    lastSeen: new Date().toISOString(),
  };

  try {
    const saved = await updateItem(TABLES.PROFILES, userId, payload);
    sessionProfileCache.set(userId, { doc: saved, at: Date.now() });
    return saved;
  } catch (err) {
    if (isNotFoundError(err)) {
      const created = await createItem(
        TABLES.PROFILES,
        userId,
        {
          userId,
          ...payload,
          online: true,
          isGuest: false,
        },
        profilePermissions(userId)
      );
      sessionProfileCache.set(userId, { doc: created, at: Date.now() });
      return created;
    }
    throw err;
  }
}

export async function updatePresenceHeartbeat(userId) {
  if (!userId) return;
  try {
    await updateItem(TABLES.PROFILES, userId, {
      online: true,
      lastSeen: new Date().toISOString(),
    });
  } catch {
    // ignore transient network errors
  }
}

export async function updateTypingStatus(userId, typingStatus) {
  if (!userId || !typingColumnSupported) return false;
  try {
    await updateItem(TABLES.PROFILES, userId, {
      typingStatus: String(typingStatus || '').slice(0, 160),
      online: true,
      lastSeen: new Date().toISOString(),
    });
    return true;
  } catch (err) {
    if (err instanceof AppwriteException && err.code === 400) {
      typingColumnSupported = false;
    }
    return false;
  }
}

export async function listProfiles(limit = 50, { includePhoto = false } = {}) {
  const capped = Math.min(100, Math.max(1, limit));
  const key = `profiles:${capped}:${includePhoto ? 'full' : 'lite'}`;
  return dedupeRead(key, async () => {
    const queries = [Query.orderDesc('online'), Query.limit(capped)];
    const res = includePhoto
      ? await listItems(TABLES.PROFILES, queries)
      : await listItemsProjected(TABLES.PROFILES, queries, PROFILE_DIRECTORY_FIELDS);
    return res.items;
  });
}

export async function searchProfiles(queryText = '', limit = 30) {
  const clean = String(queryText || '').trim().toLowerCase().slice(0, 40);
  const capped = Math.min(100, Math.max(1, limit));
  const queries = [Query.limit(capped)];
  if (clean) {
    queries.unshift(Query.startsWith('nameLower', clean));
  } else {
    queries.unshift(Query.orderDesc('$updatedAt'));
  }
  const res = await listItemsProjected(TABLES.PROFILES, queries, PROFILE_DIRECTORY_FIELDS);
  if (clean && res.items.length === 0) {
    const allRes = await listItemsProjected(
      TABLES.PROFILES,
      [Query.limit(50)],
      PROFILE_DIRECTORY_FIELDS
    );
    return allRes.items.filter((p) => String(p.nameLower || '').includes(clean));
  }
  return res.items;
}

// ---------- User Settings (Private to owner) ----------

function settingsPermissions(userId) {
  return [
    Permission.read(Role.user(userId)),
    Permission.update(Role.user(userId)),
    Permission.delete(Role.user(userId)),
  ];
}

export function defaultUserSettings() {
  return {
    theme: 'light',
    notifications: true,
    pms: true,
    canAdd: true,
    sounds: true,
    dmReadJson: '{}',
  };
}

export async function ensureUserSettings(userId) {
  try {
    const existing = await getItem(TABLES.SETTINGS, userId);
    sessionSettingsCache.set(userId, { doc: existing, at: Date.now() });
    return existing;
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
  }
  const defaults = defaultUserSettings();
  const created = await createItem(
    TABLES.SETTINGS,
    userId,
    { userId, ...defaults },
    settingsPermissions(userId)
  );
  sessionSettingsCache.set(userId, { doc: created, at: Date.now() });
  return created;
}

export async function getUserSettings(userId) {
  const cached = sessionSettingsCache.get(userId);
  if (cached && Date.now() - cached.at < 60_000) {
    return { ...defaultUserSettings(), ...cached.doc };
  }
  return dedupeRead(`settings:${userId}`, async () => {
    try {
      const row = await getItem(TABLES.SETTINGS, userId);
      sessionSettingsCache.set(userId, { doc: row, at: Date.now() });
      return { ...defaultUserSettings(), ...row };
    } catch {
      return defaultUserSettings();
    }
  });
}

export async function saveUserSettings(userId, nextSettings) {
  const payload = {
    theme: nextSettings.theme === 'dark' ? 'dark' : 'light',
    notifications: Boolean(nextSettings.notifications),
    pms: Boolean(nextSettings.pms),
    canAdd: Boolean(nextSettings.canAdd),
    sounds: Boolean(nextSettings.sounds),
    dmReadJson: String(nextSettings.dmReadJson || '{}').slice(0, 10000),
  };

  try {
    const saved = await updateItem(TABLES.SETTINGS, userId, payload);
    sessionSettingsCache.set(userId, { doc: saved, at: Date.now() });
    return saved;
  } catch (err) {
    if (isNotFoundError(err)) {
      const created = await createItem(
        TABLES.SETTINGS,
        userId,
        { userId, ...payload },
        settingsPermissions(userId)
      );
      sessionSettingsCache.set(userId, { doc: created, at: Date.now() });
      return created;
    }
    throw err;
  }
}

// ---------- Friendships ----------

function sortedPair(a, b) {
  return a < b ? `${a}__${b}` : `${b}__${a}`;
}

export async function listMyFriendships(myUserId) {
  const [outgoing, incoming] = await Promise.all([
    listItems(TABLES.FRIENDSHIPS, [Query.equal('fromUserId', myUserId), Query.limit(100)]),
    listItems(TABLES.FRIENDSHIPS, [Query.equal('toUserId', myUserId), Query.limit(100)]),
  ]);

  const byId = new Map();
  [...outgoing.items, ...incoming.items].forEach((row) => {
    if (row && row.$id) byId.set(row.$id, row);
  });
  return Array.from(byId.values());
}

export async function sendFriendRequest({ fromUserId, fromName, toUserId, toName }) {
  if (!fromUserId || !toUserId || fromUserId === toUserId) {
    throw new Error('Cannot add yourself.');
  }
  const pairKey = sortedPair(fromUserId, toUserId);
  const permissions = [
    Permission.read(Role.users()),
    Permission.update(Role.users()),
    Permission.delete(Role.users()),
  ];

  return createItem(
    TABLES.FRIENDSHIPS,
    ID.unique(),
    {
      fromUserId,
      fromName: String(fromName || '').slice(0, 40),
      toUserId,
      toName: String(toName || '').slice(0, 40),
      status: 'pending',
      pairKey,
    },
    permissions
  );
}

export async function acceptFriendRequest(rowId) {
  return updateItem(TABLES.FRIENDSHIPS, rowId, { status: 'accepted' });
}

export async function removeFriendship(rowId) {
  return deleteItem(TABLES.FRIENDSHIPS, rowId);
}

export async function blockUserRelationship({ fromUserId, fromName, toUserId, toName, existingRowId = '' }) {
  if (existingRowId) {
    await deleteItem(TABLES.FRIENDSHIPS, existingRowId).catch(() => {});
  }
  const pairKey = `blk_${fromUserId}_${toUserId}`.slice(0, 128);
  // Only the blocker can update/delete this block record!
  const permissions = [
    Permission.read(Role.users()),
    Permission.update(Role.user(fromUserId)),
    Permission.delete(Role.user(fromUserId)),
  ];
  return createItem(
    TABLES.FRIENDSHIPS,
    ID.unique(),
    {
      fromUserId,
      fromName: String(fromName || '').slice(0, 40),
      toUserId,
      toName: String(toName || '').slice(0, 40),
      status: 'blocked',
      pairKey,
    },
    permissions
  );
}

// ---------- Serialization Helpers ----------

function safeParseJson(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function mapMessageRow(row, currentUserId, reactionRows = []) {
  const reactions = {};
  for (const r of reactionRows) {
    if (r.messageId !== row.$id) continue;
    if (!reactions[r.emoji]) reactions[r.emoji] = [];
    if (!reactions[r.emoji].includes(r.userName)) {
      reactions[r.emoji].push(r.userName);
    }
  }

  return {
    id: row.$id,
    createdAt: row.$createdAt || '',
    from: row.senderId === currentUserId ? 'me' : 'them',
    senderId: row.senderId,
    sender: row.senderName || 'Member',
    receiverId: row.receiverId || '',
    receiverName: row.receiverName || '',
    conversationKey: row.conversationKey || '',
    role: row.role || 'Member',
    text: row.deleted ? '' : String(row.text || ''),
    time: row.timeLabel || '',
    replyTo: row.deleted ? undefined : safeParseJson(row.replyToJson, undefined),
    attachment: row.deleted ? undefined : safeParseJson(row.attachmentJson, undefined),
    edited: Boolean(row.edited) && !row.deleted,
    deleted: Boolean(row.deleted),
    reactions,
  };
}

// ---------- Group Messages ----------

function groupMessagePermissions(senderId) {
  return [
    Permission.read(Role.users()),
    Permission.update(Role.user(senderId)),
    Permission.delete(Role.user(senderId)),
  ];
}

function cacheReactionIds(reactionRows) {
  for (const r of reactionRows || []) {
    if (r && r.reactionKey && r.$id) {
      myReactionIdCache.set(r.reactionKey, r.$id);
    }
  }
}

export async function listGroupMessagesWithReactions(roomName, currentUserId, limit = 30) {
  return dedupeRead(`group:${roomName}:${limit}`, async () => {
    const [msgRes, reactRes] = await Promise.all([
      listItems(TABLES.GROUP_MESSAGES, [
        Query.equal('roomName', roomName),
        Query.orderDesc('$createdAt'),
        Query.limit(limit),
      ]),
      listItems(TABLES.REACTIONS, [
        Query.equal('scope', 'group'),
        Query.equal('channelKey', roomName),
        Query.limit(90),
      ]).catch(() => ({ items: [] })),
    ]);

    cacheReactionIds(reactRes.items);
    const ordered = [...msgRes.items].reverse();
    return ordered.map((row) => mapMessageRow(row, currentUserId, reactRes.items));
  });
}

export async function sendGroupMessage({ roomName, senderId, senderName, text, timeLabel, replyTo, attachment }) {
  const replyToJson = replyTo ? JSON.stringify(replyTo).slice(0, 1000) : '';
  const attachmentJson = attachment ? JSON.stringify(attachment) : '';
  if (attachmentJson.length > 65000) {
    throw new Error('Attachment is too large. Configure Appwrite Storage bucket "aqofy_media" or use a smaller file.');
  }

  return createItem(
    TABLES.GROUP_MESSAGES,
    ID.unique(),
    {
      roomName: String(roomName).slice(0, 64),
      senderId,
      senderName: String(senderName || 'Member').slice(0, 40),
      role: 'Member',
      text: String(text || '').slice(0, 4000),
      timeLabel: String(timeLabel || '').slice(0, 32),
      replyToJson,
      attachmentJson,
      edited: false,
      deleted: false,
    },
    groupMessagePermissions(senderId)
  );
}

export async function editGroupMessage(messageId, nextText) {
  return updateItem(TABLES.GROUP_MESSAGES, messageId, {
    text: String(nextText || '').trim().slice(0, 4000),
    edited: true,
  });
}

export async function softDeleteGroupMessage(messageId) {
  return updateItem(TABLES.GROUP_MESSAGES, messageId, {
    text: '',
    replyToJson: '',
    attachmentJson: '',
    edited: false,
    deleted: true,
  });
}

// ---------- Private Messages (DMs) ----------

export function buildConversationKey(userIdA, userIdB) {
  return sortedPair(String(userIdA), String(userIdB));
}

function privateMessagePermissions(senderId) {
  return [
    Permission.read(Role.users()),
    Permission.update(Role.user(senderId)),
    Permission.delete(Role.user(senderId)),
  ];
}

const INBOX_PM_FIELDS = [
  '$id',
  '$createdAt',
  'conversationKey',
  'senderId',
  'senderName',
  'receiverId',
  'receiverName',
  'text',
  'timeLabel',
  'attachmentJson',
  'edited',
  'deleted',
];

export async function listAllMyPrivateMessages(myUserId, limit = 30) {
  return dedupeRead(`inbox:${myUserId}:${limit}`, async () => {
    const [sentRes, recvRes] = await Promise.all([
      listItemsProjected(
        TABLES.PRIVATE_MESSAGES,
        [Query.equal('senderId', myUserId), Query.orderDesc('$createdAt'), Query.limit(limit)],
        INBOX_PM_FIELDS
      ),
      listItemsProjected(
        TABLES.PRIVATE_MESSAGES,
        [Query.equal('receiverId', myUserId), Query.orderDesc('$createdAt'), Query.limit(limit)],
        INBOX_PM_FIELDS
      ),
    ]);

    const byId = new Map();
    [...sentRes.items, ...recvRes.items].forEach((row) => {
      if (row && row.$id) byId.set(row.$id, row);
    });
    return Array.from(byId.values()).sort((a, b) =>
      String(a.$createdAt || '').localeCompare(String(b.$createdAt || ''))
    );
  });
}

export async function listConversationWithReactions(myUserId, peerUserId, limit = 30) {
  const convKey = buildConversationKey(myUserId, peerUserId);
  return dedupeRead(`pm:${convKey}:${limit}`, async () => {
    const [msgRes, reactRes] = await Promise.all([
      listItems(TABLES.PRIVATE_MESSAGES, [
        Query.equal('conversationKey', convKey),
        Query.orderDesc('$createdAt'),
        Query.limit(limit),
      ]),
      listItems(TABLES.REACTIONS, [
        Query.equal('scope', 'pm'),
        Query.equal('channelKey', convKey),
        Query.limit(90),
      ]).catch(() => ({ items: [] })),
    ]);

    cacheReactionIds(reactRes.items);
    const ordered = [...msgRes.items].reverse();
    return ordered.map((row) => mapMessageRow(row, myUserId, reactRes.items));
  });
}

export async function sendPrivateMessage({
  senderId,
  senderName,
  receiverId,
  receiverName,
  text,
  timeLabel,
  replyTo,
  attachment,
}) {
  const conversationKey = buildConversationKey(senderId, receiverId);
  const replyToJson = replyTo ? JSON.stringify(replyTo).slice(0, 1000) : '';
  const attachmentJson = attachment ? JSON.stringify(attachment) : '';
  if (attachmentJson.length > 65000) {
    throw new Error('Attachment is too large. Configure Appwrite Storage bucket "aqofy_media" or use a smaller file.');
  }

  return createItem(
    TABLES.PRIVATE_MESSAGES,
    ID.unique(),
    {
      conversationKey,
      senderId,
      senderName: String(senderName || 'You').slice(0, 40),
      receiverId,
      receiverName: String(receiverName || 'User').slice(0, 40),
      text: String(text || '').slice(0, 4000),
      timeLabel: String(timeLabel || '').slice(0, 32),
      replyToJson,
      attachmentJson,
      edited: false,
      deleted: false,
    },
    privateMessagePermissions(senderId)
  );
}

export async function editPrivateMessage(messageId, nextText) {
  return updateItem(TABLES.PRIVATE_MESSAGES, messageId, {
    text: String(nextText || '').trim().slice(0, 4000),
    edited: true,
  });
}

export async function softDeletePrivateMessage(messageId) {
  return updateItem(TABLES.PRIVATE_MESSAGES, messageId, {
    text: '',
    replyToJson: '',
    attachmentJson: '',
    edited: false,
    deleted: true,
  });
}

// ---------- Reactions ----------

export async function toggleMessageReactionRemote({
  scope,
  channelKey,
  messageId,
  emoji,
  userId,
  userName,
  peerId = '',
  knownHadReaction = undefined,
}) {
  const reactionKey = `${scope}_${messageId}_${userId}_${emoji}`.slice(0, 160);
  const cachedRowId = myReactionIdCache.get(reactionKey);

  if (cachedRowId) {
    try {
      await deleteItem(TABLES.REACTIONS, cachedRowId);
      myReactionIdCache.delete(reactionKey);
      return { action: 'removed' };
    } catch (err) {
      myReactionIdCache.delete(reactionKey);
      if (!isNotFoundError(err)) throw err;
    }
  }

  // If caller already knows user didn't have this reaction, skip the lookup read
  if (knownHadReaction !== false) {
    const existing = await listItems(TABLES.REACTIONS, [
      Query.equal('reactionKey', reactionKey),
      Query.limit(1),
    ]);

    if (existing.items.length > 0) {
      await deleteItem(TABLES.REACTIONS, existing.items[0].$id);
      myReactionIdCache.delete(reactionKey);
      return { action: 'removed' };
    }
  }

  const permissions = [
    Permission.read(Role.users()),
    Permission.update(Role.user(userId)),
    Permission.delete(Role.user(userId)),
  ];

  try {
    const created = await createItem(
      TABLES.REACTIONS,
      ID.unique(),
      {
        reactionKey,
        scope,
        channelKey: String(channelKey).slice(0, 130),
        messageId,
        emoji: String(emoji).slice(0, 16),
        userId,
        userName: String(userName || 'User').slice(0, 40),
      },
      permissions
    );
    if (created && created.$id) {
      myReactionIdCache.set(reactionKey, created.$id);
    }
    return { action: 'added', row: created };
  } catch (err) {
    if (isConflictError(err)) {
      const existing = await listItems(TABLES.REACTIONS, [
        Query.equal('reactionKey', reactionKey),
        Query.limit(1),
      ]);
      if (existing.items.length > 0) {
        await deleteItem(TABLES.REACTIONS, existing.items[0].$id);
        myReactionIdCache.delete(reactionKey);
        return { action: 'removed' };
      }
    }
    throw err;
  }
}

// ---------- Platform Stats ----------

export async function getPlatformStatsRemote() {
  const now = Date.now();
  if (platformStatsCache && now - platformStatsCache.at < STATS_CACHE_TTL_MS) {
    return platformStatsCache.data;
  }
  try {
    const raw = localStorage.getItem(PLATFORM_STATS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.data && Number.isFinite(parsed.at) && now - parsed.at < STATS_CACHE_TTL_MS) {
        platformStatsCache = { data: parsed.data, at: parsed.at };
        return parsed.data;
      }
    }
  } catch {
    // ignore storage errors
  }

  return dedupeRead('platform_stats:global', async () => {
    try {
      const doc = await getItem(TABLES.STATS, 'global');
      const data = {
        totalJoins: Number(doc.totalJoins || 0),
        totalActiveSeconds: Number(doc.totalActiveSeconds || 0),
        creationIso: doc.creationIso || '2026-12-11T00:00:00Z',
      };
      const fetchedAt = Date.now();
      platformStatsCache = { data, at: fetchedAt };
      try {
        localStorage.setItem(PLATFORM_STATS_STORAGE_KEY, JSON.stringify({ data, at: fetchedAt }));
      } catch {
        // ignore storage errors
      }
      return data;
    } catch {
      return null;
    }
  });
}

export async function incrementPlatformJoin() {
  try {
    const doc = await getItem(TABLES.STATS, 'global');
    await updateItem(TABLES.STATS, 'global', {
      totalJoins: Number(doc.totalJoins || 0) + 1,
    });
  } catch (err) {
    if (isNotFoundError(err)) {
      await createItem(
        TABLES.STATS,
        'global',
        {
          totalJoins: 1,
          totalActiveSeconds: 0,
          creationIso: '2026-12-11T00:00:00Z',
        },
        [Permission.read(Role.any()), Permission.update(Role.users())]
      ).catch(() => {});
    }
  }
}

export async function addPlatformActiveSeconds(seconds = 15) {
  try {
    const doc = await getItem(TABLES.STATS, 'global');
    await updateItem(TABLES.STATS, 'global', {
      totalActiveSeconds: Number(doc.totalActiveSeconds || 0) + Math.max(1, Math.round(seconds)),
    });
  } catch {
    // ignore if stats table is not created yet
  }
}

// ---------- File & Media Upload (Appwrite Storage + Safe Compression Fallback) ----------

function compressImageToDataUrl(file, maxDim = 800, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Invalid image'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('Unable to read image'));
    reader.readAsDataURL(file);
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read file'));
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, b64] = dataUrl.split(',');
  const mimeMatch = /data:([^;]+);/i.exec(header || '');
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function uploadChatAttachment({ file, kind, senderId, peerId = '' }) {
  const bucketId = APPWRITE_CONFIG.bucketId;
  const maxBytes = 5 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error('File must be 5 MB or smaller.');
  }

  // Pre-compress large non-GIF images before upload to save Storage & chat bandwidth
  let uploadFile = file;
  let compressedDataUrl = '';
  if (kind === 'image' && file.type !== 'image/gif' && file.size > 160 * 1024) {
    try {
      compressedDataUrl = await compressImageToDataUrl(file, 1280, 0.78);
      const blob = dataUrlToBlob(compressedDataUrl);
      if (blob.size > 0 && blob.size < file.size) {
        const cleanName = (file.name || 'image.jpg').replace(/\.[^.]+$/, '') + '.jpg';
        uploadFile = new File([blob], cleanName, { type: 'image/jpeg' });
      }
    } catch {
      // fallback to original file
    }
  }

  // Try Appwrite Storage Bucket first if configured
  if (bucketId) {
    try {
      const permissions = [
        Permission.read(Role.users()),
        Permission.update(Role.user(senderId)),
        Permission.delete(Role.user(senderId)),
      ];

      const uploaded = await storage.createFile({
        bucketId,
        fileId: ID.unique(),
        file: uploadFile,
        permissions,
      });

      const viewUrl =
        kind === 'file'
          ? storage.getFileDownload({ bucketId, fileId: uploaded.$id })
          : storage.getFileView({ bucketId, fileId: uploaded.$id });

      return {
        kind,
        name: uploadFile.name,
        mimeType: uploadFile.type || 'application/octet-stream',
        size: uploadFile.size,
        url: String(viewUrl),
        storageFileId: uploaded.$id,
      };
    } catch {
      // Fallback below if Storage bucket hasn't been created in Appwrite Console yet
    }
  }

  if (kind === 'image') {
    const compressed = await compressImageToDataUrl(file, 760, 0.7);
    if (compressed.length > 60000) {
      throw new Error('Image too large without Storage bucket "aqofy_media". Create the bucket in Appwrite Console.');
    }
    return {
      kind: 'image',
      name: file.name,
      mimeType: 'image/jpeg',
      size: compressed.length,
      url: compressed,
    };
  }

  const dataUrl = await readFileAsDataUrl(file);
  if (dataUrl.length > 60000) {
    throw new Error('File exceeds inline limit (45 KB). Create Appwrite Storage bucket "aqofy_media" for larger files.');
  }
  return {
    kind,
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    url: dataUrl,
  };
}

// ---------- Realtime Subscriptions ----------

export function subscribeTableChanges(tableIds, onEvent) {
  const dbId = APPWRITE_CONFIG.databaseId;
  const channels = [];
  for (const tid of tableIds) {
    if (!dbModeConfirmed || dbMode === 'tablesdb') {
      channels.push(Channel.tablesdb(dbId).table(tid).row().toString());
    }
    if (!dbModeConfirmed || dbMode === 'databases') {
      channels.push(Channel.database(dbId).collection(tid).document().toString());
    }
  }

  let closed = false;
  let subObj = null;

  const subPromise = realtime
    .subscribe(channels, (event) => {
      if (!closed) onEvent(event);
    })
    .then((sub) => {
      subObj = sub;
      if (closed && subObj && typeof subObj.close === 'function') {
        subObj.close().catch(() => {});
      }
      return sub;
    })
    .catch(() => null);

  return () => {
    closed = true;
    if (subObj && typeof subObj.close === 'function') {
      subObj.close().catch(() => {});
    } else {
      subPromise.then((s) => {
        if (s && typeof s.close === 'function') s.close().catch(() => {});
      });
    }
  };
}

// ---------- Appwrite Function Giphy Proxy (for Static Hosts like GitHub Pages) ----------

export async function fetchGiphyViaAppwriteFunction({ query = '', offset = 0, limit = 24 } = {}) {
  const functionId = APPWRITE_CONFIG.giphyFunctionId;
  if (!functionId || !giphyFunctionAvailable) return null;

  await initAppwriteConfig();
  try {
    const exec = await functions.createExecution({
      functionId,
      body: JSON.stringify({ q: String(query || ''), offset: Number(offset) || 0, limit: Number(limit) || 24 }),
      async: false,
      method: ExecutionMethod.POST,
    });
    if (!exec || exec.status !== 'completed' || exec.responseStatusCode < 200 || exec.responseStatusCode >= 300 || !exec.responseBody) {
      return null;
    }
    const parsed = JSON.parse(exec.responseBody);
    if (parsed && Array.isArray(parsed.items) && parsed.source === 'giphy') {
      return parsed;
    }
    return null;
  } catch (err) {
    if (err instanceof AppwriteException && err.code === 404) {
      giphyFunctionAvailable = false;
    }
    return null;
  }
}
