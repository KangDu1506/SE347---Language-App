// Kiểm tra nhanh phiên đã lưu trên trang giới thiệu (/) mà không tải bundle Supabase cho khách vãng lai.
// Nếu người dùng đã bật "Ghi nhớ đăng nhập" (localStorage) hoặc đang có phiên hợp lệ trong tab,
// chuyển thẳng sang /Index để auth-guard xác thực và mở bảng điều khiển.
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
            return Boolean(parsed && typeof parsed === 'object' && (parsed.refresh_token || parsed.access_token));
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

    function redirectIfRememberedOrActive() {
        const sess = getNativeStorage('sessionStorage');
        const loc = getNativeStorage('localStorage');

        if (safeGet(sess, RECOVERY_SESSION_KEY) === '1') {
            return;
        }

        if (hasActiveSessionInStore(sess) || hasActiveSessionInStore(loc)) {
            window.location.replace(DASHBOARD_PATH);
        }
    }

    redirectIfRememberedOrActive();

    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            redirectIfRememberedOrActive();
        }
    });
})();
