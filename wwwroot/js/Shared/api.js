// Gọi API backend (/api/*) kèm Bearer token của phiên Supabase (window.sb, tạo bởi js/supabase-client.js).
// Nạp SAU _SupabaseClient và TRƯỚC script của trang (cùng defer). Hướng dẫn: docs/frontend/API_CLIENT.md
//
//     const lesson = await AppApi.get(`/api/lessons/${id}`);
//     await AppApi.post(`/api/progress/lessons/${id}/open`);
//
// Lỗi được ném ra dạng AppApi.ApiError { status, message, body }:
//   status 0   = mất mạng / không gọi được server
//   status 401 = phiên hết hạn: tự chuyển về trang đăng nhập
//   còn lại    = mã HTTP; message lấy từ { error } trong response nếu có
(() => {
    class ApiError extends Error {
        constructor(status, message, body = null) {
            super(message);
            this.name = 'ApiError';
            this.status = status;
            this.body = body;
        }
    }

    async function getAccessToken({ forceRefresh = false } = {}) {
        if (!window.sb) return null;
        try {
            if (window.AppAuthSession?.getAccessToken) {
                return await window.AppAuthSession.getAccessToken({ forceRefresh });
            }
            if (forceRefresh) {
                const { data } = await window.sb.auth.refreshSession();
                return data?.session?.access_token ?? null;
            }
            const { data } = await window.sb.auth.getSession();
            return data?.session?.access_token ?? null;
        } catch {
            return null;
        }
    }

    function isJsonBody(body) {
        return body === null || (body !== undefined
            && typeof body === 'object'
            && !(typeof Blob !== 'undefined' && body instanceof Blob)
            && !(typeof FormData !== 'undefined' && body instanceof FormData)
            && !(body instanceof ArrayBuffer)
            && !ArrayBuffer.isView(body));
    }

    async function request(method, path, body, responseType = 'json') {
        const headers = { Accept: responseType === 'blob' ? 'audio/*, application/octet-stream' : 'application/json' };
        const token = await getAccessToken();
        if (token) headers.Authorization = `Bearer ${token}`;

        let requestBody = body;
        if (isJsonBody(body)) {
            headers['Content-Type'] = 'application/json';
            requestBody = JSON.stringify(body);
        } else if (typeof Blob !== 'undefined' && body instanceof Blob && body.type) {
            headers['Content-Type'] = body.type;
        }

        let response;
        try {
            response = await fetch(path, {
                method,
                headers,
                body: requestBody
            });
        } catch {
            throw new ApiError(0, 'Network error');
        }

        if (response.status === 401 && window.sb && !window.AppAuthSession?.isExpired?.()) {
            const refreshedToken = await getAccessToken({ forceRefresh: true });
            if (refreshedToken && refreshedToken !== token) {
                headers.Authorization = `Bearer ${refreshedToken}`;
                try {
                    response = await fetch(path, {
                        method,
                        headers,
                        body: requestBody
                    });
                } catch {
                    throw new ApiError(0, 'Network error');
                }
            }
        }

        if (response.status === 401) {
            window.AppAuthSession?.clearSession();
            window.location.assign('/Account/Login');
            throw new ApiError(401, 'Unauthorized');
        }

        if (response.ok && responseType === 'blob') return response.blob();

        const text = await response.text();
        let data = null;
        if (text) {
            try { data = JSON.parse(text); } catch { data = null; }
        }

        if (!response.ok) {
            throw new ApiError(response.status, data?.error || response.statusText || `HTTP ${response.status}`, data);
        }
        return data;
    }

    window.AppApi = {
        get: path => request('GET', path),
        post: (path, body) => request('POST', path, body),
        put: (path, body) => request('PUT', path, body),
        patch: (path, body) => request('PATCH', path, body),
        delete: path => request('DELETE', path),
        postBlob: (path, body) => request('POST', path, body, 'blob'),
        fetchBlob: path => request('GET', path, undefined, 'blob'),
        ApiError
    };
})();
