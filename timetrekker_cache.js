// timetrekker_cache.js — Unified cache for Desktop, Mobile, TimeTrekker Intelligence & Report Export

const CACHE_PREFIX = 'timetrekker_user_data_cache_';
const ACTIVE_UID_KEY = 'timetrekker_active_user_id';
const LOGIN_PING_PREFIX = 'timetrekker_last_login_sync_';
const CACHE_VERSION = 2;

const writeTimers = new Map();
const pendingPatches = new Map();

function isSafariOrWebKit() {
    const ua = navigator.userAgent || '';
    const isIPadDesktopUA = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    const isSafari = /^((?!chrome|android|crios|fxios|edgios).)*safari/i.test(ua);
    return isIPadDesktopUA || isSafari;
}

function cacheKey(uid) {
    return `${CACHE_PREFIX}${uid}`;
}

function safeParse(raw) {
    if (!raw) return null;
    try {
        const data = JSON.parse(raw);
        if (!data || data.version !== CACHE_VERSION) return null;
        return data;
    } catch {
        return null;
    }
}

function evictLegacyAndOtherUsers(keepUid) {
    try {
        const keepKey = cacheKey(keepUid);
        for (let i = localStorage.length - 1; i >= 0; i--) {
            const k = localStorage.key(i);
            if (!k) continue;
            if (
                (k.startsWith(CACHE_PREFIX) && k !== keepKey) ||
                k.startsWith('tt_intel_cache_v1_') ||
                k === 'timetrekker_export_cache' ||
                k === 'timetrekker_report_cache'
            ) {
                localStorage.removeItem(k);
            }
        }
    } catch {}
}

function writeNow(uid, data) {
    const key = cacheKey(uid);
    try {
        localStorage.setItem(key, JSON.stringify(data));
        return true;
    } catch {
        evictLegacyAndOtherUsers(uid);
        try {
            localStorage.setItem(key, JSON.stringify(data));
            return true;
        } catch {
            try {
                const trimmed = {
                    ...data,
                    logs: Array.isArray(data.logs) ? data.logs.slice(0, 400) : []
                };
                localStorage.setItem(key, JSON.stringify(trimmed));
                return true;
            } catch {
                return false;
            }
        }
    }
}

export const timetrekkerCache = {
    initFirestore(fbApp, { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache }) {
        // Safari & iPadOS: use memory cache + timetrekker_user_data_cache to prevent WebKit IndexedDB nav freezes
        if (isSafariOrWebKit()) {
            return initializeFirestore(fbApp, {
                localCache: memoryLocalCache()
            });
        }
        try {
            return initializeFirestore(fbApp, {
                localCache: persistentLocalCache({
                    tabManager: persistentMultipleTabManager()
                })
            });
        } catch {
            return initializeFirestore(fbApp, {
                localCache: memoryLocalCache()
            });
        }
    },

    setActiveUid(uid) {
        if (!uid) return;
        try { localStorage.setItem(ACTIVE_UID_KEY, uid); } catch {}
    },

    getActiveUid() {
        try { return localStorage.getItem(ACTIVE_UID_KEY) || null; } catch { return null; }
    },

    load(uid) {
        if (!uid) return null;
        return safeParse(localStorage.getItem(cacheKey(uid)));
    },

    save(uid, partial, { immediate = false } = {}) {
        if (!uid || !partial) return;
        this.setActiveUid(uid);

        const prevPatch = pendingPatches.get(uid) || {};
        pendingPatches.set(uid, { ...prevPatch, ...partial });

        const flush = () => {
            clearTimeout(writeTimers.get(uid));
            writeTimers.delete(uid);

            const patch = pendingPatches.get(uid);
            pendingPatches.delete(uid);
            if (!patch) return;

            const existing = this.load(uid) || {
                version: CACHE_VERSION,
                uid,
                profile: null,
                tasks: [],
                logs: [],
                profileSyncedAt: 0,
                syncedAt: 0
            };

            const now = Date.now();
            const merged = {
                ...existing,
                ...patch,
                version: CACHE_VERSION,
                uid,
                syncedAt: patch.syncedAt ?? now
            };
            if (patch.profile) merged.profileSyncedAt = now;

            writeNow(uid, merged);
        };

        if (immediate) {
            flush();
        } else {
            clearTimeout(writeTimers.get(uid));
            writeTimers.set(uid, setTimeout(flush, 250));
        }
    },

    isFresh(cached, ttlMs = 5 * 60 * 1000) {
        return !!(cached && cached.syncedAt && (Date.now() - cached.syncedAt) < ttlMs);
    },

    isProfileFresh(cached, ttlMs = 24 * 60 * 60 * 1000) {
        return !!(cached && cached.profile && cached.profileSyncedAt && (Date.now() - cached.profileSyncedAt) < ttlMs);
    },

    shouldPingLogin(uid, intervalMs = 6 * 60 * 60 * 1000) {
        try {
            const last = Number(localStorage.getItem(LOGIN_PING_PREFIX + uid) || 0);
            return (Date.now() - last) > intervalMs;
        } catch {
            return true;
        }
    },

    markLoginPinged(uid) {
        try { localStorage.setItem(LOGIN_PING_PREFIX + uid, String(Date.now())); } catch {}
    },

    onExternalUpdate(uid, callback) {
        const key = cacheKey(uid);
        const handler = (e) => {
            if (e.key === key && e.newValue) {
                const parsed = safeParse(e.newValue);
                if (parsed) callback(parsed);
            }
        };
        window.addEventListener('storage', handler);
        return () => window.removeEventListener('storage', handler);
    }
};