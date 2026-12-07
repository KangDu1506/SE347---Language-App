// Tự động chuyển người dùng đã đăng nhập (kể cả phiên "Ghi nhớ đăng nhập" trong localStorage)
// sang /Index nếu truy cập lại các trang tài khoản khách như /Account/Login, /Account/Signup, ...
(() => {
    const DASHBOARD_PATH = '/Index';

    function safeSessionGet(key) {
        try {
            return window.sessionStorage?.getItem(key) ?? null;
        } catch {
            return null;
        }
    }

    function shouldSkipRedirect() {
        const pathname = window.location.pathname.replace(/\/+$/, '').toLowerCase();
        const params = new URLSearchParams(window.location.search);

        if (pathname === '/account/login') {
            if (params.get('logout') === '1'
                || params.get('verified') === '1'
                || params.get('deactivated') === '1'
                || Boolean(safeSessionGet('passwordResetDone'))) {
                return true;
            }
        }

        if (pathname === '/account/resetpassword') {
            if (window.AppAuthSession?.isRecoverySession?.()) {
                return true;
            }
            const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
            if (params.get('type') === 'recovery'
                || hashParams.get('type') === 'recovery'
                || params.has('code')
                || params.has('token_hash')
                || hashParams.has('access_token')) {
                return true;
            }
        }

        return false;
    }

    let inFlight = false;

    async function redirectIfAuthenticated() {
        if (inFlight) return;
        if (!window.sb || !window.AppAuthSession?.hasStoredSession || !window.AppAuthSession?.verifyUser) {
            return;
        }
        if (shouldSkipRedirect()) return;
        if (!window.AppAuthSession.hasStoredSession()) return;

        inFlight = true;
        const accountPage = document.querySelector('.account-page');
        if (accountPage) {
            accountPage.hidden = true;
        }

        try {
            const { user, error } = await window.AppAuthSession.verifyUser();
            if (user) {
                window.location.replace(DASHBOARD_PATH);
                return;
            }

            if (!window.AppAuthSession.isTransientAuthError?.(error)) {
                window.AppAuthSession.clearSession?.();
            }
            if (accountPage) {
                accountPage.hidden = false;
            }
        } catch {
            if (accountPage) {
                accountPage.hidden = false;
            }
        } finally {
            inFlight = false;
        }
    }

    redirectIfAuthenticated();

    window.addEventListener('pageshow', (event) => {
        if (event.persisted) {
            redirectIfAuthenticated();
        }
    });
})();
