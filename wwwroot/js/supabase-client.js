// Tạo Supabase client dùng chung (window.sb) từ thẻ meta do Pages/Shared/_SupabaseClient.cshtml render.
// Quản lý chế độ "Ghi nhớ đăng nhập" (localStorage vs sessionStorage), thời hạn phiên 5 ngày,
// và gom/chống trùng yêu cầu làm mới access token giữa các script trên trang.
(() => {
    const SESSION_DURATION_DAYS = 5;
    const SESSION_DURATION_MS = SESSION_DURATION_DAYS * 24 * 60 * 60 * 1000;
    const REFRESH_BUFFER_MS = 60 * 1000;
    const MAX_TIMER_SLICE_MS = 60 * 60 * 1000;
    const REMEMBER_KEY = 'wordfox.auth.remember';
    const EXPIRES_AT_KEY = 'wordfox.auth.expiresAt';
    const RECOVERY_SESSION_KEY = 'wordfox.auth.recoverySession';

    const memoryStore = new Map();

    function getNativeStorage(kind) {
        try {
            return window[kind] || null;
        } catch {
            return null;
        }
    }

    function safeGet(store, key) {
        if (!store) return null;
        try {
            return store.getItem(key);
        } catch {
            return null;
        }
    }

    function safeSet(store, key, value) {
        if (!store) return false;
        try {
            store.setItem(key, value);
            return true;
        } catch {
            return false;
        }
    }

    function safeRemove(store, key) {
        if (!store) return;
        try {
            store.removeItem(key);
        } catch {
            // Bỏ qua khi trình duyệt chặn storage
        }
    }

    function removeSupabaseAuthKeys(store) {
        if (!store) return;
        try {
            const keys = [];
            for (let i = 0; i < store.length; i++) {
                const k = store.key(i);
                if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) keys.push(k);
            }
            keys.forEach((k) => store.removeItem(k));
        } catch {
            // Bỏ qua khi trình duyệt chặn storage
        }
    }

    const url = document.querySelector('meta[name="supabase-url"]')?.content;
    const key = document.querySelector('meta[name="supabase-publishable-key"]')?.content;

    let defaultAuthKey = null;
    if (url) {
        try {
            defaultAuthKey = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;
        } catch {
            defaultAuthKey = null;
        }
    }

    const isMainSessionKey = (k) =>
        Boolean(k) && (k === defaultAuthKey || (k.startsWith('sb-') && k.endsWith('-auth-token')));

    function findMainSessionKey(store) {
        if (!store) {
            if (defaultAuthKey && memoryStore.has(defaultAuthKey)) return defaultAuthKey;
            for (const k of memoryStore.keys()) {
                if (isMainSessionKey(k)) return k;
            }
            return null;
        }
        if (defaultAuthKey && safeGet(store, defaultAuthKey) !== null) return defaultAuthKey;
        try {
            for (let i = 0; i < store.length; i++) {
                const k = store.key(i);
                if (isMainSessionKey(k)) return k;
            }
        } catch {
            return null;
        }
        return null;
    }

    function hasValidSessionPayload(raw) {
        if (!raw || typeof raw !== 'string') return false;
        try {
            const parsed = JSON.parse(raw);
            return Boolean(parsed && typeof parsed === 'object' && (parsed.refresh_token || parsed.access_token));
        } catch {
            return false;
        }
    }

    function isRecoverySession() {
        return safeGet(getNativeStorage('sessionStorage'), RECOVERY_SESSION_KEY) === '1'
            || memoryStore.get(RECOVERY_SESSION_KEY) === '1';
    }

    function markRecoverySession() {
        const sess = getNativeStorage('sessionStorage');
        if (!safeSet(sess, RECOVERY_SESSION_KEY, '1')) {
            memoryStore.set(RECOVERY_SESSION_KEY, '1');
        }
    }

    function clearRecoverySession() {
        safeRemove(getNativeStorage('sessionStorage'), RECOVERY_SESSION_KEY);
        memoryStore.delete(RECOVERY_SESSION_KEY);
    }

    let pendingLogin = null;
    let rememberMode = false;
    let refreshPromise = null;
    let lastRefreshError = null;
    let expiryTimer = null;
    let expiryNotified = false;

    function readExpiresAt(store) {
        const raw = store ? safeGet(store, EXPIRES_AT_KEY) : (memoryStore.get(EXPIRES_AT_KEY) ?? null);
        if (!raw) return null;
        const parsed = Number(raw);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }

    function purgeStore(store, authKey = defaultAuthKey) {
        if (store) {
            if (authKey) safeRemove(store, authKey);
            removeSupabaseAuthKeys(store);
            safeRemove(store, REMEMBER_KEY);
            safeRemove(store, EXPIRES_AT_KEY);
            safeRemove(store, RECOVERY_SESSION_KEY);
        } else {
            if (authKey) memoryStore.delete(authKey);
            for (const k of Array.from(memoryStore.keys())) {
                if (isMainSessionKey(k)) memoryStore.delete(k);
            }
            memoryStore.delete(REMEMBER_KEY);
            memoryStore.delete(EXPIRES_AT_KEY);
            memoryStore.delete(RECOVERY_SESSION_KEY);
        }
    }

    function clearAllSessionData(authKey = defaultAuthKey) {
        purgeStore(getNativeStorage('localStorage'), authKey);
        purgeStore(getNativeStorage('sessionStorage'), authKey);
        purgeStore(null, authKey);
    }

    function detectInitialRememberMode() {
        const sess = getNativeStorage('sessionStorage');
        const loc = getNativeStorage('localStorage');
        if (safeGet(sess, REMEMBER_KEY) === '0' || Boolean(findMainSessionKey(sess))) {
            return false;
        }
        if (safeGet(loc, REMEMBER_KEY) === '1' || Boolean(findMainSessionKey(loc))) {
            return true;
        }
        return false;
    }

    function getActiveStoreForRead(storageKey) {
        const sess = getNativeStorage('sessionStorage');
        const loc = getNativeStorage('localStorage');
        if (safeGet(sess, storageKey) !== null) return { store: sess, remembered: false };
        if (safeGet(loc, storageKey) !== null) return { store: loc, remembered: true };
        if (memoryStore.has(storageKey)) return { store: null, remembered: rememberMode };
        return null;
    }

    function getActiveExpiresAt() {
        const sess = getNativeStorage('sessionStorage');
        const loc = getNativeStorage('localStorage');
        if (safeGet(sess, EXPIRES_AT_KEY) !== null || Boolean(findMainSessionKey(sess))) {
            return readExpiresAt(sess);
        }
        if (safeGet(loc, EXPIRES_AT_KEY) !== null || Boolean(findMainSessionKey(loc))) {
            return readExpiresAt(loc);
        }
        if (memoryStore.has(EXPIRES_AT_KEY) || Boolean(findMainSessionKey(null))) {
            return readExpiresAt(null);
        }
        return null;
    }

    function hasStoredSession({ rememberedOnly = false, includeRecovery = false } = {}) {
        if (isSessionExpired()) {
            clearAllSessionData();
            return false;
        }
        if (!includeRecovery && isRecoverySession()) {
            return false;
        }

        const sess = getNativeStorage('sessionStorage');
        if (!rememberedOnly && sess) {
            const sessKey = findMainSessionKey(sess);
            if (sessKey && hasValidSessionPayload(safeGet(sess, sessKey))) {
                return true;
            }
        }

        const loc = getNativeStorage('localStorage');
        if (loc) {
            const locKey = findMainSessionKey(loc);
            if (locKey && hasValidSessionPayload(safeGet(loc, locKey))) {
                return true;
            }
        }

        if (!rememberedOnly || rememberMode) {
            const memKey = findMainSessionKey(null);
            if (memKey && hasValidSessionPayload(memoryStore.get(memKey))) {
                return true;
            }
        }

        return false;
    }

    function isSessionExpired() {
        const expiresAt = getActiveExpiresAt();
        return expiresAt !== null && Date.now() >= expiresAt;
    }

    function clearExpiryTimer() {
        if (expiryTimer !== null) {
            window.clearTimeout(expiryTimer);
            expiryTimer = null;
        }
    }

    const customStorage = {
        getItem(storageKey) {
            const located = getActiveStoreForRead(storageKey);
            if (!located) return null;

            const { store, remembered } = located;
            if (isMainSessionKey(storageKey)) {
                const expiresAt = readExpiresAt(store);
                if (expiresAt !== null && Date.now() >= expiresAt) {
                    purgeStore(store, storageKey);
                    return null;
                }
                if (expiresAt === null) {
                    const seededExpiry = String(Date.now() + SESSION_DURATION_MS);
                    if (store) {
                        safeSet(store, EXPIRES_AT_KEY, seededExpiry);
                        safeSet(store, REMEMBER_KEY, remembered ? '1' : '0');
                    } else {
                        memoryStore.set(EXPIRES_AT_KEY, seededExpiry);
                        memoryStore.set(REMEMBER_KEY, remembered ? '1' : '0');
                    }
                }
                rememberMode = remembered;
            }

            return store ? safeGet(store, storageKey) : (memoryStore.get(storageKey) ?? null);
        },

        setItem(storageKey, value) {
            const loc = getNativeStorage('localStorage');
            const sess = getNativeStorage('sessionStorage');

            if (isMainSessionKey(storageKey)) {
                expiryNotified = false;
                let expiresAt;

                if (pendingLogin) {
                    rememberMode = pendingLogin.remember;
                    expiresAt = pendingLogin.expiresAt;
                    pendingLogin = null;
                } else {
                    const existingStore = rememberMode ? loc : sess;
                    const existingExpiry = readExpiresAt(existingStore) ?? readExpiresAt(null);
                    if (existingExpiry !== null && Date.now() >= existingExpiry) {
                        clearAllSessionData(storageKey);
                        return;
                    }
                    expiresAt = existingExpiry ?? (Date.now() + SESSION_DURATION_MS);
                }

                const target = rememberMode ? loc : sess;
                const other = rememberMode ? sess : loc;
                const rememberFlag = rememberMode ? '1' : '0';
                const wrote = safeSet(target, storageKey, value);

                if (wrote) {
                    safeSet(target, REMEMBER_KEY, rememberFlag);
                    safeSet(target, EXPIRES_AT_KEY, String(expiresAt));
                    purgeStore(other, storageKey);
                    purgeStore(null, storageKey);
                } else {
                    memoryStore.set(storageKey, value);
                    memoryStore.set(REMEMBER_KEY, rememberFlag);
                    memoryStore.set(EXPIRES_AT_KEY, String(expiresAt));
                }

                scheduleExpiryCheck();
                return;
            }

            const activeRemember = pendingLogin ? pendingLogin.remember : rememberMode;
            const target = activeRemember ? loc : sess;
            const other = activeRemember ? sess : loc;
            if (!safeSet(target, storageKey, value)) {
                memoryStore.set(storageKey, value);
            }
            safeRemove(other, storageKey);
        },

        removeItem(storageKey) {
            const loc = getNativeStorage('localStorage');
            const sess = getNativeStorage('sessionStorage');
            safeRemove(loc, storageKey);
            safeRemove(sess, storageKey);
            memoryStore.delete(storageKey);

            if (isMainSessionKey(storageKey) && !pendingLogin) {
                safeRemove(loc, REMEMBER_KEY);
                safeRemove(loc, EXPIRES_AT_KEY);
                safeRemove(sess, REMEMBER_KEY);
                safeRemove(sess, EXPIRES_AT_KEY);
                memoryStore.delete(REMEMBER_KEY);
                memoryStore.delete(EXPIRES_AT_KEY);
                clearRecoverySession();
                clearExpiryTimer();
            }
        }
    };

    rememberMode = detectInitialRememberMode();

    // Dọn sớm phiên quá hạn 5 ngày ngay khi tải trang trước khi Supabase khởi tạo client
    if (isSessionExpired()) {
        clearAllSessionData();
    }

    async function enforceExpiry({ notify = true } = {}) {
        if (!isSessionExpired()) return false;
        clearExpiryTimer();
        clearAllSessionData();
        if (window.sb) {
            try {
                await window.sb.auth.signOut({ scope: 'local' });
            } catch {
                // Bỏ qua nếu phiên đã bị xóa cục bộ
            }
        }
        if (notify && !expiryNotified) {
            expiryNotified = true;
            window.dispatchEvent(new CustomEvent('wordfox:session-expired'));
        }
        return true;
    }

    function scheduleExpiryCheck() {
        clearExpiryTimer();
        const expiresAt = getActiveExpiresAt();
        if (expiresAt === null) return;

        const remaining = expiresAt - Date.now();
        if (remaining <= 0) {
            enforceExpiry();
            return;
        }

        const waitMs = Math.min(remaining, MAX_TIMER_SLICE_MS);
        expiryTimer = window.setTimeout(() => {
            if (isSessionExpired()) {
                enforceExpiry();
            } else {
                scheduleExpiryCheck();
            }
        }, waitMs);
    }

    function isTransientAuthError(error) {
        if (!error) return false;
        return error.status === 0
            || error.status >= 500
            || error.name === 'AuthRetryableFetchError'
            || error.name === 'TypeError';
    }

    async function refreshSession() {
        if (!window.sb) return null;
        if (await enforceExpiry()) return null;

        if (!refreshPromise) {
            refreshPromise = (async () => {
                lastRefreshError = null;
                try {
                    const { data, error } = await window.sb.auth.refreshSession();
                    if (error || !data?.session) {
                        lastRefreshError = error ?? null;
                        return null;
                    }
                    if (await enforceExpiry()) return null;
                    lastRefreshError = null;
                    return data.session;
                } catch (err) {
                    lastRefreshError = err;
                    return null;
                } finally {
                    refreshPromise = null;
                }
            })();
        }

        return refreshPromise;
    }

    async function ensureValidSession() {
        if (!window.sb) return null;
        if (await enforceExpiry()) return null;

        lastRefreshError = null;
        let session = null;
        try {
            const { data, error } = await window.sb.auth.getSession();
            if (error) lastRefreshError = error;
            session = data?.session ?? null;
        } catch (err) {
            lastRefreshError = err;
            return null;
        }

        if (!session) return null;

        const jwtExpiresAtMs = Number(session.expires_at) * 1000;
        if (Number.isFinite(jwtExpiresAtMs) && jwtExpiresAtMs <= Date.now() + REFRESH_BUFFER_MS) {
            const refreshed = await refreshSession();
            if (refreshed) return refreshed;
            if (jwtExpiresAtMs <= Date.now()) return null;
        }

        scheduleExpiryCheck();
        return session;
    }

    async function getAccessToken({ forceRefresh = false } = {}) {
        if (!window.sb) return null;
        if (await enforceExpiry()) return null;
        if (forceRefresh) {
            const refreshed = await refreshSession();
            return refreshed?.access_token ?? null;
        }
        const session = await ensureValidSession();
        return session?.access_token ?? null;
    }

    async function verifyUser() {
        if (!window.sb) return { user: null, error: new Error('Supabase client unavailable') };

        const session = await ensureValidSession();
        if (!session) return { user: null, error: lastRefreshError };

        try {
            let { data, error } = await window.sb.auth.getUser();
            if (!error && data?.user) {
                return { user: data.user, error: null };
            }

            if (isTransientAuthError(error)) {
                const jwtExpiresAtMs = Number(session.expires_at) * 1000;
                if (session.user && (!Number.isFinite(jwtExpiresAtMs) || jwtExpiresAtMs > Date.now())) {
                    return { user: session.user, error: null };
                }
                return { user: null, error };
            }

            // Token vừa hết hạn hoặc bị lệch đồng hồ: thử làm mới một lần trước khi đẩy về trang đăng nhập
            const refreshed = await refreshSession();
            if (!refreshed) return { user: null, error };

            ({ data, error } = await window.sb.auth.getUser());
            if (!error && data?.user) {
                return { user: data.user, error: null };
            }

            return { user: null, error };
        } catch (err) {
            return { user: null, error: err };
        }
    }

    window.AppAuthSession = {
        SESSION_DURATION_DAYS,
        SESSION_DURATION_MS,
        prepareLogin(remember) {
            expiryNotified = false;
            clearRecoverySession();
            pendingLogin = {
                remember: Boolean(remember),
                expiresAt: Date.now() + SESSION_DURATION_MS
            };
        },
        cancelPendingLogin() {
            pendingLogin = null;
        },
        clearSession() {
            pendingLogin = null;
            clearExpiryTimer();
            clearAllSessionData();
        },
        isRemembered() {
            return rememberMode;
        },
        hasStoredSession,
        isRecoverySession,
        markRecoverySession,
        clearRecoverySession,
        isTransientAuthError,
        getExpiresAt() {
            return getActiveExpiresAt();
        },
        isExpired: isSessionExpired,
        enforceExpiry,
        refreshSession,
        ensureValidSession,
        getAccessToken,
        verifyUser
    };

    if (!url || !key || !window.supabase) {
        console.error('Chưa cấu hình Supabase:Url / Supabase:PublishableKey hoặc không tải được supabase-js.');
        return;
    }

    window.sb = window.supabase.createClient(url, key, {
        auth: {
            storage: customStorage,
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true
        }
    });

    scheduleExpiryCheck();

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            enforceExpiry();
        }
    });

    window.addEventListener('focus', () => {
        enforceExpiry();
    });
})();
