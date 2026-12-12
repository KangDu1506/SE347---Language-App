// Lưu trạng thái lượt làm bài thi thử trong phạm vi phiên trình duyệt hiện tại (sessionStorage).
// Đóng tab / mở phiên mới sẽ tự động xóa, giúp các lượt tạm dừng chỉ tồn tại trong phiên làm việc hiện tại.
(() => {
    const STORAGE_KEY = 'wordfox.trialtest.sessionAttempts';

    function normalizeKey(value) {
        return String(value ?? '').trim().toLowerCase();
    }

    function keysFor(quizOrKey) {
        if (!quizOrKey) return [];
        if (typeof quizOrKey === 'string') {
            const k = normalizeKey(quizOrKey);
            return k ? [k] : [];
        }
        const keys = [];
        const id = normalizeKey(quizOrKey.id);
        const slug = normalizeKey(quizOrKey.slug);
        if (id) keys.push(id);
        if (slug && slug !== id) keys.push(slug);
        return keys;
    }

    function readStore() {
        try {
            const raw = window.sessionStorage.getItem(STORAGE_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    function writeStore(store) {
        try {
            window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(store));
        } catch {
            // sessionStorage may be disabled in private contexts
        }
    }

    function register(quizOrKey, attemptId, { paused = false } = {}) {
        const numericId = Number(attemptId);
        const keys = keysFor(quizOrKey);
        if (!Number.isFinite(numericId) || numericId <= 0 || !keys.length) return;
        const store = readStore();
        const entry = { attemptId: numericId, paused: Boolean(paused), updatedAt: Date.now() };
        for (const key of keys) {
            store[key] = entry;
        }
        writeStore(store);
    }

    function markPaused(quizOrKey, attemptId) {
        register(quizOrKey, attemptId, { paused: true });
    }

    function get(quizOrKey) {
        const keys = keysFor(quizOrKey);
        if (!keys.length) return null;
        const store = readStore();
        for (const key of keys) {
            const entry = store[key];
            if (entry && Number.isFinite(Number(entry.attemptId))) {
                return {
                    attemptId: Number(entry.attemptId),
                    paused: Boolean(entry.paused),
                    updatedAt: Number(entry.updatedAt) || 0
                };
            }
        }
        return null;
    }

    function hasAttempt(quizOrKey, attemptId) {
        const entry = get(quizOrKey);
        if (!entry) return false;
        return entry.attemptId === Number(attemptId);
    }

    function isPaused(quizOrKey, attemptId) {
        const entry = get(quizOrKey);
        if (!entry) return false;
        return entry.attemptId === Number(attemptId) && entry.paused;
    }

    function clear(quizOrKey, attemptId = null) {
        const keys = keysFor(quizOrKey);
        const numericId = attemptId !== null && attemptId !== undefined ? Number(attemptId) : null;
        const store = readStore();
        let changed = false;

        for (const key of keys) {
            if (Object.prototype.hasOwnProperty.call(store, key)) {
                delete store[key];
                changed = true;
            }
        }

        if (numericId !== null && Number.isFinite(numericId)) {
            for (const [key, entry] of Object.entries(store)) {
                if (Number(entry?.attemptId) === numericId) {
                    delete store[key];
                    changed = true;
                }
            }
        }

        if (changed) writeStore(store);
    }

    window.TrialTestSession = {
        register,
        markPaused,
        get,
        hasAttempt,
        isPaused,
        clear
    };
})();
