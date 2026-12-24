// Đọc nhanh session token trên trang giới thiệu (/) mà không tải bundle Supabase cho khách vãng lai.
// Không chuyển hướng người dùng đã đăng nhập khỏi /; thay vào đó chuyển các nút Đăng nhập/Đăng ký
// sang nút "Quay lại bảng điều khiển" (/Index) trước khi trang kịp vẽ để tránh nháy giao diện.
(() => {
    const DASHBOARD_PATH = '/Index';
    const REMEMBER_KEY = 'wordfox.auth.remember';
    const EXPIRES_AT_KEY = 'wordfox.auth.expiresAt';
    const RECOVERY_SESSION_KEY = 'wordfox.auth.recoverySession';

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

    function safeRemove(store, key) {
        if (!store) return;
        try {
            store.removeItem(key);
        } catch {
            // Bỏ qua khi trình duyệt chặn storage
        }
    }

    function findSupabaseAuthKeys(store) {
        if (!store) return [];
        const keys = [];
        try {
            for (let i = 0; i < store.length; i++) {
                const k = store.key(i);
                if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) {
                    keys.push(k);
                }
            }
        } catch {
            return [];
        }
        return keys;
    }

    function purgeStore(store) {
        if (!store) return;
        findSupabaseAuthKeys(store).forEach((k) => safeRemove(store, k));
        safeRemove(store, REMEMBER_KEY);
        safeRemove(store, EXPIRES_AT_KEY);
        safeRemove(store, RECOVERY_SESSION_KEY);
    }

    function hasValidSessionPayload(raw) {
        if (!raw || typeof raw !== 'string') return false;
        try {
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') return false;
            if (parsed.refresh_token) return true;
            if (!parsed.access_token) return false;
            if (typeof parsed.expires_at === 'number' && parsed.expires_at > 0) {
                return parsed.expires_at * 1000 > Date.now();
            }
            return true;
        } catch {
            return false;
        }
    }

    function hasActiveSessionInStore(store) {
        if (!store) return false;

        const expiresRaw = safeGet(store, EXPIRES_AT_KEY);
        if (expiresRaw !== null) {
            const expiresAt = Number(expiresRaw);
            if (Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() >= expiresAt) {
                purgeStore(store);
                return false;
            }
        }

        const authKeys = findSupabaseAuthKeys(store);
        return authKeys.some((k) => hasValidSessionPayload(safeGet(store, k)));
    }

    function hasDevelopmentBypassSession(sess) {
        const isDevelopment = document.querySelector('meta[name="app-environment"]')?.content === 'development';
        if (!isDevelopment) return false;
        const localAuthBypassEnabled = document.querySelector('meta[name="local-auth-bypass"]')?.content === 'true';
        if (localAuthBypassEnabled) return true;
        return safeGet(sess, 'userToken') === 'authenticated';
    }

    function isAuthenticated() {
        const sess = getNativeStorage('sessionStorage');
        const loc = getNativeStorage('localStorage');

        if (safeGet(sess, RECOVERY_SESSION_KEY) === '1') {
            return false;
        }

        if (hasDevelopmentBypassSession(sess)) {
            return true;
        }

        return hasActiveSessionInStore(sess) || hasActiveSessionInStore(loc);
    }

    function applyAuthState() {
        const authenticated = isAuthenticated();
        document.documentElement.hidden = false;
        document.documentElement.dataset.introAuth = authenticated ? 'authenticated' : 'guest';

        document.querySelectorAll('[data-intro-guest]').forEach((el) => {
            el.hidden = authenticated;
        });

        document.querySelectorAll('[data-intro-auth]').forEach((el) => {
            el.hidden = !authenticated;
            if (el.tagName === 'A') {
                if (authenticated) {
                    el.setAttribute('href', DASHBOARD_PATH);
                } else {
                    el.removeAttribute('href');
                }
            }
        });
    }

    // Gắn trạng thái lên <html> ngay trong <head> trước khi vẽ body để tránh nháy nút Đăng nhập/Đăng ký.
    applyAuthState();

    document.addEventListener('DOMContentLoaded', applyAuthState);

    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            applyAuthState();
        }
    });

    window.addEventListener('storage', applyAuthState);
})();
