(() => {
    const LEGACY_STORAGE_KEY = "se347.ai.apiKeys.v1";
    const API_BASE = "/api/users/me/ai-keys";
    const PROVIDERS = [
        { id: "openai", name: "OpenAI" },
        { id: "gemini", name: "Google Gemini" },
        { id: "anthropic", name: "Anthropic" }
    ];
    const PROVIDER_MAP = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));

    const PROVIDER_GUIDES = {
        openai: {
            keysUrl: "https://platform.openai.com/api-keys",
            usageUrl: "https://platform.openai.com/usage",
            billingUrl: "https://platform.openai.com/settings/organization/billing/overview",
            guideHash: "/ApiKeyGuide#openai",
            isFreeTier: false,
            badgeKey: "settings.api_guide_badge_paid",
            badgeFallback: "Nạp credit API",
            steps: [
                { key: "settings.api_guide_openai_step1", fallback: "Mở OpenAI Platform → mục API keys và đăng nhập." },
                { key: "settings.api_guide_openai_step2", fallback: "Nhấn Create new secret key và sao chép khóa bắt đầu bằng sk-..." },
                { key: "settings.api_guide_openai_step3", fallback: "Nạp credit ở mục Billing (API tính phí riêng với gói ChatGPT Plus)." }
            ]
        },
        gemini: {
            keysUrl: "https://aistudio.google.com/apikey",
            usageUrl: "https://aistudio.google.com/usage",
            billingUrl: "https://ai.google.dev/gemini-api/docs/rate-limits",
            guideHash: "/ApiKeyGuide#gemini",
            isFreeTier: true,
            badgeKey: "settings.api_guide_badge_free",
            badgeFallback: "Có gói miễn phí",
            steps: [
                { key: "settings.api_guide_gemini_step1", fallback: "Đăng nhập Google AI Studio bằng tài khoản Google của bạn." },
                { key: "settings.api_guide_gemini_step2", fallback: "Chọn Get API key → Create API key để tạo khóa (bắt đầu bằng AIza...)." },
                { key: "settings.api_guide_gemini_step3", fallback: "Có thể dùng ngay gói miễn phí (kiểm tra hạn mức theo phút/ngày tại mục Usage)." }
            ]
        },
        anthropic: {
            keysUrl: "https://console.anthropic.com/settings/keys",
            usageUrl: "https://console.anthropic.com/settings/usage",
            billingUrl: "https://console.anthropic.com/settings/billing",
            guideHash: "/ApiKeyGuide#anthropic",
            isFreeTier: false,
            badgeKey: "settings.api_guide_badge_paid",
            badgeFallback: "Nạp credit API",
            steps: [
                { key: "settings.api_guide_anthropic_step1", fallback: "Đăng nhập Claude Console → mở mục API Keys." },
                { key: "settings.api_guide_anthropic_step2", fallback: "Nhấn Create Key và sao chép khóa bắt đầu bằng sk-ant-..." },
                { key: "settings.api_guide_anthropic_step3", fallback: "Thêm credit tại Plans & Billing để kích hoạt gọi API (tách biệt với Claude Pro)." }
            ]
        }
    };

    const POPULAR_MODEL_PREFIXES = {
        openai: [
            "gpt-6-luna", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.3-astra",
            "gpt-6.1-sol", "gpt-6.2-astra",
            "gpt-5.5", "gpt-5.4", "gpt-5.3", "gpt-5.2", "gpt-5.1",
            "gpt-4.1-mini", "gpt-4o-mini", "gpt-4.1", "gpt-4o", "o4-mini"
        ],
        gemini: [
            "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite",
            "gemini-3.6-flash", "gemini-3.1-flash-lite",
            "gemini-4-neon", "gemini-4-argon", "gemini-4-carbon",
            "gemini-3.1-pro-preview",
            "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"
        ],
        anthropic: [
            "claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6",
            "claude-sonnet-5-5", "claude-opus-5-5",
            "claude-haiku-5", "claude-sonnet-5", "claude-opus-5",
            "claude-haiku-4-5", "claude-sonnet-4-6", "claude-opus-4-8"
        ]
    };

    const EXCLUDED_MODEL_TYPES = /agent|deep-research|image|imagen|embed|audio|speech|transcrib|tts|realtime|live|music|lyria|robot|computer|codex|cyber|moderation|fable|mythos|whisper|translate|video|search/i;

    const SVG_NS = "http://www.w3.org/2000/svg";

    const t = (key, fallback, params) => {
        let text = window.AppI18n?.t(key, fallback) || fallback;
        if (params && typeof text === "string") {
            Object.entries(params).forEach(([k, v]) => {
                text = text.replaceAll(`{${k}}`, String(v));
            });
        }
        return text;
    };

    const createIcon = (paths) => {
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        svg.setAttribute("focusable", "false");
        paths.forEach((def) => {
            const el = document.createElementNS(SVG_NS, def.tag || "path");
            Object.entries(def).forEach(([attr, val]) => {
                if (attr !== "tag") el.setAttribute(attr, String(val));
            });
            svg.append(el);
        });
        return svg;
    };

    const makeEyeIcon = (visible) => visible
        ? createIcon([
            { d: "M17.94 17.94A10.94 10.94 0 0 1 12 20c-7 0-10-8-10-8a20.3 20.3 0 0 1 5.06-6.94" },
            { d: "M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 10 8 10 8a20.5 20.5 0 0 1-3.17 4.49" },
            { d: "M14.12 14.12a3 3 0 1 1-4.24-4.24" },
            { d: "M2 2l20 20" }
        ])
        : createIcon([
            { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" },
            { tag: "circle", cx: 12, cy: 12, r: 3 }
        ]);

    const makeCheckIcon = () => createIcon([{ d: "M5 13l4 4L19 7" }]);
    const makeMinusIcon = () => createIcon([{ d: "M5 12h14" }]);
    const makeDiscardIcon = () => createIcon([{ d: "M6 6l12 12M18 6 6 18" }]);

    const normalizeModelId = (modelId) => String(modelId || "").replace(/^models\//i, "").toLowerCase();

    const getModelPriorityRank = (providerId, modelId) => {
        const id = normalizeModelId(modelId);
        const prefixes = POPULAR_MODEL_PREFIXES[providerId] || [];
        let bestRank = Number.MAX_SAFE_INTEGER;
        let bestPrefixLen = -1;

        for (let index = 0; index < prefixes.length; index++) {
            const prefix = prefixes[index];
            if (id === prefix) {
                return index * 2;
            }
            if (id.startsWith(`${prefix}-`) && prefix.length > bestPrefixLen) {
                bestPrefixLen = prefix.length;
                bestRank = index * 2 + 1;
            }
        }
        return bestRank;
    };

    const sortModelsByPriority = (providerId, models) => {
        return models
            .map((model, originalIndex) => ({
                model,
                originalIndex,
                rank: getModelPriorityRank(providerId, model.id)
            }))
            .sort((a, b) => (a.rank - b.rank) || (a.originalIndex - b.originalIndex))
            .map((item) => item.model);
    };

    const getPopularModels = (providerId, models) => {
        const candidates = models.filter((model) => {
            const id = normalizeModelId(model.id);
            return !EXCLUDED_MODEL_TYPES.test(id);
        });
        const ranked = [];
        const prefixes = POPULAR_MODEL_PREFIXES[providerId] || [];

        for (const prefix of prefixes) {
            const exact = candidates.find((candidate) => normalizeModelId(candidate.id) === prefix);
            const fallback = exact || candidates.find((candidate) => {
                const id = normalizeModelId(candidate.id);
                return id.startsWith(`${prefix}-`) && !ranked.some((item) => item.id === candidate.id);
            });
            if (fallback && !ranked.some((item) => item.id === fallback.id)) ranked.push(fallback);
            if (ranked.length === 5) break;
        }
        return ranked.length > 0 ? ranked : candidates.slice(0, 5);
    };

    const readResponse = async (response, providerName) => {
        if (!response.ok) {
            const error = new Error(`${providerName} API returned HTTP ${response.status}.`);
            error.name = response.status === 401 || response.status === 403
                ? "InvalidApiKeyError"
                : "ProviderRequestError";
            throw error;
        }
        try {
            return await response.json();
        } catch {
            throw new Error(`${providerName} API returned an unreadable response.`);
        }
    };

    const fetchModels = async (provider, apiKey) => {
        let response;
        if (provider.id === "openai") {
            response = await fetch("https://api.openai.com/v1/models", {
                headers: { Authorization: `Bearer ${apiKey}` }
            });
            const payload = await readResponse(response, provider.name);
            return (payload.data || []).map((model) => ({
                id: model.id,
                label: model.id
            }));
        }

        if (provider.id === "anthropic") {
            response = await fetch("https://api.anthropic.com/v1/models?limit=1000", {
                headers: {
                    "anthropic-version": "2023-06-01",
                    "anthropic-dangerous-direct-browser-access": "true",
                    "x-api-key": apiKey
                }
            });
            const payload = await readResponse(response, provider.name);
            return (payload.data || []).map((model) => ({
                id: model.id,
                label: model.display_name || model.id
            }));
        }

        response = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
            headers: { "x-goog-api-key": apiKey }
        });
        const payload = await readResponse(response, provider.name);
        return (payload.models || [])
            .filter((model) => !Array.isArray(model.supportedGenerationMethods)
                || model.supportedGenerationMethods.includes("generateContent"))
            .map((model) => ({
                id: model.name,
                label: model.displayName || model.name
            }));
    };

    const normalizeState = (raw) => {
        const seen = new Set();
        const entries = [];
        const rawEntries = Array.isArray(raw?.entries) ? raw.entries : [];

        for (const item of rawEntries) {
            if (!item || typeof item.provider !== "string" || !PROVIDER_MAP[item.provider]) continue;
            if (seen.has(item.provider)) continue;
            const apiKey = typeof item.apiKey === "string" ? item.apiKey.trim() : "";
            if (!apiKey) continue;
            const rawModels = Array.isArray(item.models)
                ? item.models
                    .filter((m) => m && typeof m.id === "string" && m.id && typeof m.label === "string" && m.label)
                    .slice(0, 5)
                    .map((m) => ({ id: m.id, label: m.label }))
                : [];
            const models = sortModelsByPriority(item.provider, rawModels);
            seen.add(item.provider);
            entries.push({ provider: item.provider, apiKey, models });
        }

        let selectedProvider = typeof raw?.selectedProvider === "string" ? raw.selectedProvider : "";
        let selectedModel = typeof raw?.selectedModel === "string" ? raw.selectedModel : "";

        const hasSelected = entries.some(
            (entry) => entry.provider === selectedProvider
                && entry.models.some((model) => model.id === selectedModel)
        );

        if (!hasSelected) {
            const firstWithModels = entries.find((entry) => entry.models.length > 0);
            if (firstWithModels) {
                selectedProvider = firstWithModels.provider;
                selectedModel = firstWithModels.models[0].id;
            } else {
                selectedProvider = "";
                selectedModel = "";
            }
        }

        return { entries, selectedProvider, selectedModel };
    };

    const readLegacyLocalState = () => {
        try {
            const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
            if (!raw) return { found: false, state: null, valid: true };
            const parsed = JSON.parse(raw);
            return { found: true, state: normalizeState(parsed), valid: true };
        } catch {
            return { found: true, state: null, valid: false };
        }
    };

    const removeLegacyLocalKeys = () => {
        try {
            window.localStorage.removeItem(LEGACY_STORAGE_KEY);
        } catch {
            // Storage may be unavailable in restricted contexts.
        }
    };

    const saveRemainingLegacyEntries = (remainingEntries, selectedProvider, selectedModel) => {
        if (!remainingEntries.length) {
            removeLegacyLocalKeys();
            return;
        }
        try {
            window.localStorage.setItem(
                LEGACY_STORAGE_KEY,
                JSON.stringify({
                    entries: remainingEntries,
                    selectedProvider: selectedProvider || "",
                    selectedModel: selectedModel || ""
                })
            );
        } catch {
            // Storage may be unavailable in restricted contexts.
        }
    };

    const getAccessToken = async ({ forceRefresh = false } = {}) => {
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
    };

    const apiRequest = async (method, path, body) => {
        // Do not call auth-protected endpoints on public pages with no Supabase client or API helper
        // (LocalAuthBypass in Development omits window.sb but still includes api.js).
        if (!window.sb && !window.AppApi) {
            return { ok: false, unauthenticated: true, status: 401, code: "unauthenticated", data: null };
        }

        const headers = { Accept: "application/json" };
        let token = null;
        if (window.sb) {
            token = await getAccessToken();
            if (!token) {
                return { ok: false, unauthenticated: true, status: 401, code: "unauthenticated", data: null };
            }
            headers.Authorization = `Bearer ${token}`;
        }

        let requestBody;
        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
            requestBody = JSON.stringify(body);
        }

        let response;
        try {
            response = await fetch(path, {
                method,
                headers,
                body: requestBody,
                cache: "no-store"
            });
        } catch {
            return { ok: false, status: 0, code: "network_error", data: null };
        }

        if (response.status === 401 && window.sb && !window.AppAuthSession?.isExpired?.()) {
            const refreshedToken = await getAccessToken({ forceRefresh: true });
            if (refreshedToken && refreshedToken !== token) {
                headers.Authorization = `Bearer ${refreshedToken}`;
                try {
                    response = await fetch(path, {
                        method,
                        headers,
                        body: requestBody,
                        cache: "no-store"
                    });
                } catch {
                    return { ok: false, status: 0, code: "network_error", data: null };
                }
            }
        }

        const text = await response.text();
        let data = null;
        if (text) {
            try { data = JSON.parse(text); } catch { data = null; }
        }

        if (response.status === 401) {
            return { ok: false, unauthenticated: true, status: 401, code: "unauthenticated", data };
        }

        if (!response.ok) {
            return {
                ok: false,
                status: response.status,
                code: data?.code || "",
                error: data?.error || "",
                data
            };
        }

        return { ok: true, status: response.status, data };
    };

    let state = normalizeState(null);
    let loadStatus = "idle"; // "idle" | "loading" | "ready" | "unauthenticated" | "error"
    let loadErrorCode = "";
    let loadSeq = 0;
    let mutationSeq = 0;
    let migrationPromise = null;
    let authSubscribed = false;
    let drafts = [];
    let nextDraftUid = 1;
    const savedUiMeta = new Map(); // providerId -> { visible: boolean, statusKey?: string, statusState?: string }

    const clearInMemoryState = (nextStatus = "unauthenticated", nextErrorCode = "") => {
        state = normalizeState(null);
        drafts = [];
        savedUiMeta.clear();
        loadStatus = nextStatus;
        loadErrorCode = nextErrorCode;
        renderAllAccordions();
        notifyChange();
    };

    const migrateLegacyLocalKeys = async (currentServerState = null) => {
        if (migrationPromise) return migrationPromise;

        const legacy = readLegacyLocalState();
        if (!legacy.found) return { migrated: 0, remaining: 0 };
        if (!legacy.valid || !legacy.state || legacy.state.entries.length === 0) {
            removeLegacyLocalKeys();
            return { migrated: 0, remaining: 0 };
        }

        migrationPromise = (async () => {
            let serverState = currentServerState;
            if (!serverState) {
                const check = await apiRequest("GET", API_BASE);
                if (!check.ok) {
                    // Keep local keys intact until the user is signed in and the server is ready.
                    return { migrated: 0, remaining: legacy.state.entries.length };
                }
                serverState = normalizeState(check.data);
            }

            const existingProviders = new Set(serverState.entries.map((e) => e.provider));
            const hadExistingSelection = Boolean(serverState.selectedProvider && serverState.selectedModel);
            const remaining = [];
            let migratedCount = 0;
            let stopEarly = false;
            let sawUnauthenticated = false;

            for (const entry of legacy.state.entries) {
                if (stopEarly) {
                    remaining.push(entry);
                    continue;
                }
                if (existingProviders.has(entry.provider)) {
                    // Prefer the key already saved in the database instead of overwriting it.
                    continue;
                }

                const seq = ++mutationSeq;
                const res = await apiRequest("POST", API_BASE, {
                    provider: entry.provider,
                    apiKey: entry.apiKey,
                    models: entry.models
                });

                if (res.ok) {
                    migratedCount += 1;
                    existingProviders.add(entry.provider);
                    serverState = normalizeState(res.data);
                    if (seq === mutationSeq) {
                        state = serverState;
                    }
                    continue;
                }

                if (res.status === 409) {
                    // Another tab/device saved this provider first; treat as already migrated.
                    existingProviders.add(entry.provider);
                    continue;
                }

                if (res.unauthenticated) {
                    remaining.push(entry);
                    stopEarly = true;
                    sawUnauthenticated = true;
                    continue;
                }

                if (res.code === "ai_keys_encryption_not_configured" || res.status === 0 || res.status >= 500) {
                    remaining.push(entry);
                    stopEarly = true;
                    continue;
                }

                // Permanent validation failure (4xx other than 401/409): keep unmigrated entries
                // so the user does not silently lose a key that couldn't be uploaded.
                remaining.push(entry);
            }

            if (remaining.length === 0) {
                removeLegacyLocalKeys();
            } else {
                saveRemainingLegacyEntries(remaining, legacy.state.selectedProvider, legacy.state.selectedModel);
            }

            if (sawUnauthenticated) {
                clearInMemoryState("unauthenticated", "");
                return { migrated: migratedCount, remaining: remaining.length };
            }

            if (migratedCount > 0 && !hadExistingSelection && legacy.state.selectedProvider && legacy.state.selectedModel) {
                const targetEntry = serverState.entries.find((e) => e.provider === legacy.state.selectedProvider);
                const hasModel = targetEntry?.models.some((m) => m.id === legacy.state.selectedModel);
                if (hasModel && (serverState.selectedProvider !== legacy.state.selectedProvider
                    || serverState.selectedModel !== legacy.state.selectedModel)) {
                    const seq = ++mutationSeq;
                    const selRes = await apiRequest("PATCH", `${API_BASE}/selection`, {
                        provider: legacy.state.selectedProvider,
                        modelId: legacy.state.selectedModel
                    });
                    if (selRes.ok && seq === mutationSeq) {
                        serverState = normalizeState(selRes.data);
                        state = serverState;
                    }
                }
            }

            if (migratedCount > 0) {
                loadStatus = "ready";
                loadErrorCode = "";
                const savedSet = new Set(state.entries.map((e) => e.provider));
                drafts = drafts.filter((d) => !savedSet.has(d.provider));
                renderAllAccordions();
                notifyChange();
                window.AppToast?.success?.(t(
                    "settings.api_keys_migrated",
                    "Đã chuyển {count} API key từ trình duyệt lên tài khoản của bạn.",
                    { count: migratedCount }
                ));
            }

            return { migrated: migratedCount, remaining: remaining.length };
        })();

        try {
            return await migrationPromise;
        } finally {
            migrationPromise = null;
        }
    };

    const loadFromServer = async () => {
        const seq = ++loadSeq;
        loadStatus = "loading";
        loadErrorCode = "";
        renderAllAccordions();

        const result = await apiRequest("GET", API_BASE);
        if (seq !== loadSeq) return getSnapshot();

        if (!result.ok) {
            if (result.unauthenticated) {
                clearInMemoryState("unauthenticated", "");
            } else {
                state = normalizeState(null);
                savedUiMeta.clear();
                loadStatus = "error";
                loadErrorCode = result.code || "load_failed";
                renderAllAccordions();
                notifyChange();
            }
            return getSnapshot();
        }

        state = normalizeState(result.data);
        loadStatus = "ready";
        loadErrorCode = "";
        const savedSet = new Set(state.entries.map((e) => e.provider));
        drafts = drafts.filter((d) => !savedSet.has(d.provider));
        renderAllAccordions();
        notifyChange();

        await migrateLegacyLocalKeys(state);
        return getSnapshot();
    };

    const cloneEntries = () => state.entries.map((entry) => ({
        provider: entry.provider,
        apiKey: entry.apiKey,
        models: entry.models.map((m) => ({ id: m.id, label: m.label }))
    }));

    const getSnapshot = () => ({
        entries: cloneEntries(),
        selectedProvider: state.selectedProvider,
        selectedModel: state.selectedModel
    });

    const getSelected = () => {
        if (!state.selectedProvider || !state.selectedModel) return null;
        const entry = state.entries.find((e) => e.provider === state.selectedProvider);
        if (!entry) return null;
        const model = entry.models.find((m) => m.id === state.selectedModel);
        if (!model) return null;
        return {
            provider: entry.provider,
            providerName: PROVIDER_MAP[entry.provider]?.name || entry.provider,
            modelId: model.id,
            modelLabel: model.label,
            apiKey: entry.apiKey
        };
    };

    const notifyChange = () => {
        window.dispatchEvent(new CustomEvent("app:apikeyschange", { detail: getSnapshot() }));
    };

    const setSelectedModel = (providerId, modelId) => {
        const entry = state.entries.find((e) => e.provider === providerId);
        if (!entry || !entry.models.some((m) => m.id === modelId)) return false;
        if (state.selectedProvider === providerId && state.selectedModel === modelId) return true;

        const prevProvider = state.selectedProvider;
        const prevModel = state.selectedModel;
        const seq = ++mutationSeq;
        state.selectedProvider = providerId;
        state.selectedModel = modelId;
        syncSelectedModelPills();
        notifyChange();

        void (async () => {
            const result = await apiRequest("PATCH", `${API_BASE}/selection`, {
                provider: providerId,
                modelId
            });
            if (seq !== mutationSeq) return;

            if (!result.ok) {
                if (result.unauthenticated) {
                    clearInMemoryState("unauthenticated", "");
                    return;
                }
                if (state.selectedProvider === providerId && state.selectedModel === modelId) {
                    state.selectedProvider = prevProvider;
                    state.selectedModel = prevModel;
                    syncSelectedModelPills();
                    notifyChange();
                }
                window.AppToast?.error?.(t(
                    "settings.api_keys_select_failed",
                    "Không thể lưu lựa chọn model."
                ));
                return;
            }

            state = normalizeState(result.data);
            syncSelectedModelPills();
            notifyChange();
        })();

        return true;
    };

    // ---------- Custom sticker-style confirmation <dialog> ----------
    let confirmDialog = null;
    let confirmTitleEl = null;
    let confirmMessageEl = null;
    let confirmCancelBtn = null;
    let confirmOkBtn = null;
    let activeConfirmResolver = null;

    const ensureConfirmDialog = () => {
        if (confirmDialog && document.body.contains(confirmDialog)) return confirmDialog;

        const dialog = document.createElement("dialog");
        dialog.className = "api-key-confirm";
        dialog.setAttribute("data-api-key-confirm-dialog", "");
        dialog.setAttribute("aria-labelledby", "api-key-confirm-title");
        dialog.setAttribute("aria-describedby", "api-key-confirm-desc");

        const card = document.createElement("div");
        card.className = "api-key-confirm__card";

        const title = document.createElement("h3");
        title.className = "api-key-confirm__title";
        title.id = "api-key-confirm-title";

        const message = document.createElement("p");
        message.className = "api-key-confirm__message";
        message.id = "api-key-confirm-desc";

        const actions = document.createElement("div");
        actions.className = "api-key-confirm__actions";

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "api-key-confirm__btn api-key-confirm__btn--cancel";

        const okBtn = document.createElement("button");
        okBtn.type = "button";
        okBtn.className = "api-key-confirm__btn api-key-confirm__btn--confirm";

        actions.append(cancelBtn, okBtn);
        card.append(title, message, actions);
        dialog.append(card);

        const finish = (result) => {
            const resolver = activeConfirmResolver;
            activeConfirmResolver = null;
            if (dialog.open) {
                try {
                    dialog.close();
                } catch {
                    dialog.removeAttribute("open");
                }
            }
            if (resolver) resolver(result);
        };

        cancelBtn.addEventListener("click", () => finish(false));
        okBtn.addEventListener("click", () => finish(true));
        dialog.addEventListener("cancel", (event) => {
            event.preventDefault();
            finish(false);
        });
        dialog.addEventListener("click", (event) => {
            if (event.target === dialog) finish(false);
        });

        document.body.append(dialog);
        confirmDialog = dialog;
        confirmTitleEl = title;
        confirmMessageEl = message;
        confirmCancelBtn = cancelBtn;
        confirmOkBtn = okBtn;
        return dialog;
    };

    const showConfirmDialog = ({ title, message, confirmLabel, cancelLabel, danger = false }) => {
        const dialog = ensureConfirmDialog();
        if (activeConfirmResolver) {
            const prev = activeConfirmResolver;
            activeConfirmResolver = null;
            prev(false);
        }

        confirmTitleEl.textContent = title;
        confirmMessageEl.textContent = message;
        confirmCancelBtn.textContent = cancelLabel || t("settings.api_keys_cancel_action", "Hủy");
        confirmOkBtn.textContent = confirmLabel || t("settings.api_keys_confirm_add_action", "Xác nhận");
        confirmOkBtn.classList.toggle("is-danger", Boolean(danger));

        return new Promise((resolve) => {
            activeConfirmResolver = resolve;
            if (typeof dialog.showModal === "function") {
                if (!dialog.open) dialog.showModal();
            } else {
                dialog.setAttribute("open", "");
            }
            window.requestAnimationFrame(() => {
                (danger ? confirmCancelBtn : confirmOkBtn).focus();
            });
        });
    };

    // ---------- Settings UI wiring ----------
    const getAccordionRoots = () => Array.from(document.querySelectorAll("[data-api-keys-accordion]"));

    const getUsedProviders = (excludeDraftUid = null) => {
        const used = new Set(state.entries.map((e) => e.provider));
        drafts.forEach((d) => {
            if (d.uid !== excludeDraftUid && d.provider) used.add(d.provider);
        });
        return used;
    };

    const getRemainingProviders = () => {
        const used = getUsedProviders();
        return PROVIDERS.filter((p) => !used.has(p.id));
    };

    const syncSelectedModelPills = () => {
        document.querySelectorAll(".api-key-card__model-pill").forEach((pill) => {
            const isSelected = pill.dataset.provider === state.selectedProvider
                && pill.dataset.modelId === state.selectedModel;
            pill.setAttribute("aria-selected", String(isSelected));
        });
    };

    const syncDraftProviderSelects = () => {
        document.querySelectorAll(".api-key-card[data-draft-uid]").forEach((card) => {
            const uid = Number(card.dataset.draftUid);
            const draft = drafts.find((d) => d.uid === uid);
            const select = card.querySelector(".api-key-card__provider");
            if (!draft || !select) return;
            const used = getUsedProviders(uid);
            Array.from(select.options).forEach((option) => {
                if (!option.value) return;
                option.disabled = used.has(option.value) && option.value !== draft.provider;
            });
        });
    };

    const makeGuideLink = ({ href, labelKey, labelFallback, external = true, variant = "" }) => {
        const link = document.createElement("a");
        link.className = variant ? `api-key-card__link api-key-card__link--${variant}` : "api-key-card__link";
        link.href = href;
        if (external) {
            link.target = "_blank";
            link.rel = "noopener noreferrer";
        }
        link.dataset.i18n = labelKey;
        link.textContent = t(labelKey, labelFallback);
        return link;
    };

    const renderDraftGuide = (guideEl, providerId) => {
        if (!guideEl) return;
        const guide = PROVIDER_GUIDES[providerId];
        if (!guide) {
            guideEl.hidden = true;
            guideEl.replaceChildren();
            return;
        }

        const providerName = PROVIDER_MAP[providerId]?.name || providerId;
        guideEl.hidden = false;
        guideEl.dataset.guideProvider = providerId;

        const head = document.createElement("div");
        head.className = "api-key-card__guide-head";

        const title = document.createElement("p");
        title.className = "api-key-card__guide-title";
        title.textContent = t("settings.api_guide_quick_title", "Cách lấy API key {provider}", { provider: providerName });

        const badge = document.createElement("span");
        badge.className = guide.isFreeTier
            ? "api-key-card__guide-badge api-key-card__guide-badge--free"
            : "api-key-card__guide-badge";
        badge.dataset.i18n = guide.badgeKey;
        badge.textContent = t(guide.badgeKey, guide.badgeFallback);

        head.append(title, badge);

        const list = document.createElement("ol");
        list.className = "api-key-card__guide-steps";
        guide.steps.forEach((step) => {
            const li = document.createElement("li");
            li.dataset.i18n = step.key;
            li.textContent = t(step.key, step.fallback);
            list.append(li);
        });

        const links = document.createElement("div");
        links.className = "api-key-card__links";
        links.append(
            makeGuideLink({
                href: guide.keysUrl,
                labelKey: "settings.api_guide_get_key",
                labelFallback: "Lấy API key ↗",
                variant: "primary"
            }),
            makeGuideLink({
                href: guide.usageUrl,
                labelKey: "settings.api_guide_check_quota",
                labelFallback: "Kiểm tra token & quota ↗"
            }),
            makeGuideLink({
                href: guide.billingUrl,
                labelKey: providerId === "gemini" ? "settings.api_guide_rate_limits" : "settings.api_guide_billing",
                labelFallback: providerId === "gemini" ? "Giới hạn gói ↗" : "Billing / Credit ↗"
            }),
            makeGuideLink({
                href: guide.guideHash,
                labelKey: "settings.api_guide_more",
                labelFallback: "Chi tiết →",
                external: false,
                variant: "more"
            })
        );

        guideEl.replaceChildren(head, list, links);
    };

    const buildSavedLinks = (providerId) => {
        const guide = PROVIDER_GUIDES[providerId];
        if (!guide) return null;

        const links = document.createElement("div");
        links.className = "api-key-card__links api-key-card__links--saved";
        links.dataset.savedLinksProvider = providerId;
        links.append(
            makeGuideLink({
                href: guide.usageUrl,
                labelKey: "settings.api_guide_check_quota",
                labelFallback: "Kiểm tra token & quota ↗"
            }),
            makeGuideLink({
                href: guide.keysUrl,
                labelKey: "settings.api_guide_manage_keys",
                labelFallback: "Quản lý key ↗"
            }),
            makeGuideLink({
                href: guide.guideHash,
                labelKey: "settings.api_guide_more",
                labelFallback: "Chi tiết →",
                external: false,
                variant: "more"
            })
        );
        return links;
    };

    const renderStatusText = (statusEl, meta) => {
        if (!statusEl) return;
        if (!meta?.statusKey) {
            statusEl.textContent = "";
            statusEl.hidden = true;
            delete statusEl.dataset.state;
            delete statusEl.dataset.i18n;
            return;
        }
        statusEl.hidden = false;
        statusEl.dataset.state = meta.statusState || "";
        if (meta.statusParams) {
            delete statusEl.dataset.i18n;
            statusEl.textContent = t(meta.statusKey, meta.statusFallback || "", meta.statusParams);
        } else {
            statusEl.dataset.i18n = meta.statusKey;
            statusEl.textContent = t(meta.statusKey, meta.statusFallback || "");
        }
    };

    const buildKeyInputGroup = ({ value, visible, readOnly, disabled, onInput, onEnter, onToggleVisibility }) => {
        const wrap = document.createElement("div");
        wrap.className = "api-key-card__key-wrap";

        const input = document.createElement("input");
        input.className = "api-key-card__key-input";
        input.type = visible ? "text" : "password";
        input.value = value || "";
        input.autocomplete = "off";
        input.spellcheck = false;
        input.readOnly = Boolean(readOnly);
        input.disabled = Boolean(disabled);
        input.setAttribute("data-i18n-placeholder", "settings.api_keys_key_placeholder");
        input.placeholder = t("settings.api_keys_key_placeholder", "Nhập API key...");
        input.setAttribute("data-i18n-aria-label", "settings.api_keys_key_label");
        input.setAttribute("aria-label", t("settings.api_keys_key_label", "API key"));

        if (onInput) {
            input.addEventListener("input", () => onInput(input.value));
        }
        if (onEnter) {
            input.addEventListener("keydown", (event) => {
                if (event.key === "Enter") {
                    event.preventDefault();
                    onEnter();
                }
            });
        }

        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = "api-key-card__eye-btn";
        toggleBtn.disabled = Boolean(disabled);

        const syncEyeButton = (isVisible) => {
            const labelKey = isVisible ? "settings.api_keys_hide_key" : "settings.api_keys_show_key";
            const labelFallback = isVisible ? "Ẩn API key" : "Hiện API key";
            const label = t(labelKey, labelFallback);
            toggleBtn.setAttribute("aria-pressed", String(isVisible));
            toggleBtn.setAttribute("data-i18n-aria-label", labelKey);
            toggleBtn.setAttribute("aria-label", label);
            toggleBtn.setAttribute("data-i18n-title", labelKey);
            toggleBtn.setAttribute("title", label);
            toggleBtn.replaceChildren(makeEyeIcon(isVisible));
        };

        syncEyeButton(Boolean(visible));
        toggleBtn.addEventListener("click", () => {
            const nextVisible = input.type === "password";
            input.type = nextVisible ? "text" : "password";
            syncEyeButton(nextVisible);
            if (onToggleVisibility) onToggleVisibility(nextVisible);
        });

        wrap.append(input, toggleBtn);
        return { wrap, input, toggleBtn };
    };

    const buildSavedCard = (entry) => {
        const meta = savedUiMeta.get(entry.provider) || { visible: false };
        savedUiMeta.set(entry.provider, meta);

        const card = document.createElement("article");
        card.className = "api-key-card api-key-card--saved";
        card.dataset.provider = entry.provider;

        const row = document.createElement("div");
        row.className = "api-key-card__row";

        const fields = document.createElement("div");
        fields.className = "api-key-card__fields";

        const select = document.createElement("select");
        select.className = "api-key-card__provider";
        select.disabled = true;
        select.setAttribute("data-i18n-aria-label", "settings.api_keys_provider_label");
        select.setAttribute("aria-label", t("settings.api_keys_provider_label", "Nhà cung cấp"));

        PROVIDERS.forEach((provider) => {
            const opt = document.createElement("option");
            opt.value = provider.id;
            opt.textContent = provider.name;
            opt.selected = provider.id === entry.provider;
            select.append(opt);
        });

        const { wrap: keyWrap } = buildKeyInputGroup({
            value: entry.apiKey,
            visible: meta.visible,
            readOnly: true,
            disabled: false,
            onToggleVisibility: (nextVisible) => {
                meta.visible = nextVisible;
            }
        });

        fields.append(select, keyWrap);

        const actions = document.createElement("div");
        actions.className = "api-key-card__actions";

        const deleteBtn = document.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "api-key-card__action-btn api-key-card__action-btn--delete";
        deleteBtn.setAttribute("data-card-delete", "");
        const deleteLabel = t("settings.api_keys_delete_btn", "Xóa API key");
        deleteBtn.setAttribute("data-i18n-aria-label", "settings.api_keys_delete_btn");
        deleteBtn.setAttribute("aria-label", deleteLabel);
        deleteBtn.setAttribute("data-i18n-title", "settings.api_keys_delete_btn");
        deleteBtn.setAttribute("title", deleteLabel);
        deleteBtn.append(makeMinusIcon());

        deleteBtn.addEventListener("click", async () => {
            const providerName = PROVIDER_MAP[entry.provider]?.name || entry.provider;
            const confirmed = await showConfirmDialog({
                title: t("settings.api_keys_confirm_delete_title", "Xác nhận xóa API key"),
                message: t(
                    "settings.api_keys_confirm_delete_body",
                    "Bạn có chắc muốn xóa API key của {provider} và danh sách model đi kèm không?",
                    { provider: providerName }
                ),
                confirmLabel: t("settings.api_keys_confirm_delete_action", "Xóa"),
                cancelLabel: t("settings.api_keys_cancel_action", "Hủy"),
                danger: true
            });
            if (!confirmed) {
                deleteBtn.focus();
                return;
            }
            removeSavedProvider(entry.provider);
        });

        actions.append(deleteBtn);
        row.append(fields, actions);
        card.append(row);

        const statusEl = document.createElement("p");
        statusEl.className = "api-key-card__status";
        statusEl.setAttribute("role", "status");
        statusEl.setAttribute("aria-live", "polite");
        renderStatusText(statusEl, meta);
        card.append(statusEl);

        if (entry.models.length > 0) {
            const modelsStrip = document.createElement("div");
            modelsStrip.className = "api-key-card__models";
            modelsStrip.setAttribute("role", "listbox");
            modelsStrip.setAttribute("data-i18n-aria-label", "settings.api_keys_models_label");
            modelsStrip.setAttribute("aria-label", t("settings.api_keys_models_label", "Model khả dụng"));

            entry.models.forEach((model) => {
                const pill = document.createElement("button");
                pill.type = "button";
                pill.className = "api-key-card__model-pill";
                pill.setAttribute("role", "option");
                pill.dataset.provider = entry.provider;
                pill.dataset.modelId = model.id;
                const isSelected = state.selectedProvider === entry.provider && state.selectedModel === model.id;
                pill.setAttribute("aria-selected", String(isSelected));
                pill.title = model.label;
                pill.textContent = model.label;
                pill.addEventListener("click", () => {
                    setSelectedModel(entry.provider, model.id);
                });
                modelsStrip.append(pill);
            });

            card.append(modelsStrip);
        }

        const savedLinks = buildSavedLinks(entry.provider);
        if (savedLinks) card.append(savedLinks);

        return card;
    };

    const buildDraftCard = (draft) => {
        const card = document.createElement("article");
        card.className = "api-key-card api-key-card--draft";
        card.dataset.draftUid = String(draft.uid);
        if (draft.verifying) card.classList.add("is-verifying");

        const row = document.createElement("div");
        row.className = "api-key-card__row";

        const fields = document.createElement("div");
        fields.className = "api-key-card__fields";

        const select = document.createElement("select");
        select.className = "api-key-card__provider";
        select.disabled = Boolean(draft.verifying);
        select.setAttribute("data-i18n-aria-label", "settings.api_keys_provider_label");
        select.setAttribute("aria-label", t("settings.api_keys_provider_label", "Nhà cung cấp"));

        const used = getUsedProviders(draft.uid);
        PROVIDERS.forEach((provider) => {
            const opt = document.createElement("option");
            opt.value = provider.id;
            opt.textContent = provider.name;
            opt.selected = provider.id === draft.provider;
            opt.disabled = used.has(provider.id) && provider.id !== draft.provider;
            select.append(opt);
        });

        select.addEventListener("change", () => {
            draft.provider = select.value;
            draft.statusKey = "";
            draft.statusState = "";
            draft.statusParams = null;
            renderStatusText(statusEl, draft);
            renderDraftGuide(guideEl, draft.provider);
            syncDraftProviderSelects();
        });

        let keyInputRef = null;
        const handleConfirm = async () => {
            if (draft.verifying) return;
            const provider = PROVIDER_MAP[draft.provider];
            if (!provider || state.entries.some((e) => e.provider === provider.id)) {
                draft.statusKey = "settings.api_keys_provider_required";
                draft.statusFallback = "Vui lòng chọn nhà cung cấp.";
                draft.statusState = "error";
                draft.statusParams = null;
                renderStatusText(statusEl, draft);
                select.focus();
                return;
            }

            const apiKey = (draft.apiKey || "").trim();
            if (!apiKey) {
                draft.statusKey = "settings.api_keys_key_required";
                draft.statusFallback = "Vui lòng nhập API key.";
                draft.statusState = "error";
                draft.statusParams = null;
                renderStatusText(statusEl, draft);
                keyInputRef?.focus();
                return;
            }

            const confirmed = await showConfirmDialog({
                title: t("settings.api_keys_confirm_add_title", "Xác nhận thêm API key"),
                message: t(
                    "settings.api_keys_confirm_add_body",
                    "Xác minh và lưu mã hóa API key cho {provider} vào tài khoản của bạn?",
                    { provider: provider.name }
                ),
                confirmLabel: t("settings.api_keys_confirm_add_action", "Xác nhận"),
                cancelLabel: t("settings.api_keys_cancel_action", "Hủy"),
                danger: false
            });

            if (!confirmed) {
                confirmBtn.focus();
                return;
            }

            draft.verifying = true;
            draft.statusKey = "settings.api_keys_verifying";
            draft.statusFallback = "Đang xác minh API key từ {provider}...";
            draft.statusParams = { provider: provider.name };
            draft.statusState = "loading";
            renderAllAccordions();

            try {
                const rawModels = (await fetchModels(provider, apiKey))
                    .filter((m) => m.id && m.label)
                    .sort((left, right) => left.label.localeCompare(right.label));
                const popularModels = getPopularModels(provider.id, rawModels);

                const seq = ++mutationSeq;
                const saved = await apiRequest("PUT", `${API_BASE}/${encodeURIComponent(provider.id)}`, {
                    apiKey,
                    models: popularModels
                });

                if (!saved.ok) {
                    draft.verifying = false;
                    draft.statusParams = null;
                    draft.statusState = "error";
                    if (saved.unauthenticated) {
                        clearInMemoryState("unauthenticated", "");
                        return;
                    }
                    if (saved.code === "ai_keys_encryption_not_configured") {
                        draft.statusKey = "settings.api_keys_server_not_configured";
                        draft.statusFallback = "Máy chủ chưa cấu hình khóa mã hóa cho API key.";
                    } else {
                        draft.statusKey = "settings.api_keys_save_failed";
                        draft.statusFallback = "Không thể lưu API key lên máy chủ.";
                    }
                    renderAllAccordions({ focusDraftUid: draft.uid });
                    return;
                }

                if (seq === mutationSeq) {
                    state = normalizeState(saved.data);
                }
                loadStatus = "ready";
                loadErrorCode = "";
                drafts = drafts.filter((d) => d.uid !== draft.uid);
                savedUiMeta.set(provider.id, {
                    visible: Boolean(draft.visible),
                    statusKey: "chatbot.key_valid",
                    statusFallback: "Key hợp lệ",
                    statusState: "success"
                });
                renderAllAccordions();
                notifyChange();
            } catch (error) {
                draft.verifying = false;
                draft.apiKey = "";
                draft.statusParams = null;
                draft.statusState = "error";
                if (error instanceof Error && error.name === "InvalidApiKeyError") {
                    draft.statusKey = "chatbot.key_invalid";
                    draft.statusFallback = "Key không hợp lệ";
                } else {
                    draft.statusKey = "chatbot.key_check_failed";
                    draft.statusFallback = "Không thể kiểm tra key";
                }
                renderAllAccordions({ focusDraftUid: draft.uid });
            }
        };

        const { wrap: keyWrap, input: keyInput } = buildKeyInputGroup({
            value: draft.apiKey,
            visible: draft.visible,
            readOnly: false,
            disabled: Boolean(draft.verifying),
            onInput: (val) => {
                draft.apiKey = val;
                if (draft.statusState === "error") {
                    draft.statusKey = "";
                    draft.statusState = "";
                    draft.statusParams = null;
                    renderStatusText(statusEl, draft);
                }
            },
            onEnter: handleConfirm,
            onToggleVisibility: (nextVisible) => {
                draft.visible = nextVisible;
            }
        });
        keyInputRef = keyInput;

        fields.append(select, keyWrap);

        const actions = document.createElement("div");
        actions.className = "api-key-card__actions";

        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "api-key-card__action-btn api-key-card__action-btn--confirm";
        confirmBtn.setAttribute("data-card-confirm", "");
        confirmBtn.disabled = Boolean(draft.verifying);
        const confirmLabel = t("settings.api_keys_confirm_btn", "Xác nhận lưu API key");
        confirmBtn.setAttribute("data-i18n-aria-label", "settings.api_keys_confirm_btn");
        confirmBtn.setAttribute("aria-label", confirmLabel);
        confirmBtn.setAttribute("data-i18n-title", "settings.api_keys_confirm_btn");
        confirmBtn.setAttribute("title", confirmLabel);
        confirmBtn.append(makeCheckIcon());
        confirmBtn.addEventListener("click", handleConfirm);

        const discardBtn = document.createElement("button");
        discardBtn.type = "button";
        discardBtn.className = "api-key-card__action-btn api-key-card__action-btn--discard";
        discardBtn.setAttribute("data-card-discard", "");
        discardBtn.disabled = Boolean(draft.verifying);
        const discardLabel = t("settings.api_keys_discard_btn", "Hủy thẻ này");
        discardBtn.setAttribute("data-i18n-aria-label", "settings.api_keys_discard_btn");
        discardBtn.setAttribute("aria-label", discardLabel);
        discardBtn.setAttribute("data-i18n-title", "settings.api_keys_discard_btn");
        discardBtn.setAttribute("title", discardLabel);
        discardBtn.append(makeDiscardIcon());

        discardBtn.addEventListener("click", async () => {
            if (draft.verifying) return;
            if ((draft.apiKey || "").trim()) {
                const confirmed = await showConfirmDialog({
                    title: t("settings.api_keys_confirm_discard_title", "Hủy thẻ chưa lưu"),
                    message: t(
                        "settings.api_keys_confirm_discard_body",
                        "Bạn có chắc muốn hủy thẻ API key chưa lưu này không?"
                    ),
                    confirmLabel: t("settings.api_keys_confirm_discard_action", "Hủy thẻ"),
                    cancelLabel: t("settings.api_keys_cancel_action", "Hủy"),
                    danger: true
                });
                if (!confirmed) {
                    discardBtn.focus();
                    return;
                }
            }
            drafts = drafts.filter((d) => d.uid !== draft.uid);
            renderAllAccordions();
        });

        actions.append(confirmBtn, discardBtn);
        row.append(fields, actions);
        card.append(row);

        const statusEl = document.createElement("p");
        statusEl.className = "api-key-card__status";
        statusEl.setAttribute("role", "status");
        statusEl.setAttribute("aria-live", "polite");
        renderStatusText(statusEl, draft);
        card.append(statusEl);

        const guideEl = document.createElement("div");
        guideEl.className = "api-key-card__guide";
        renderDraftGuide(guideEl, draft.provider);
        card.append(guideEl);

        return card;
    };

    const removeSavedProvider = (providerId) => {
        const seq = ++mutationSeq;
        void (async () => {
            const result = await apiRequest("DELETE", `${API_BASE}/${encodeURIComponent(providerId)}`);
            if (!result.ok) {
                if (result.unauthenticated) {
                    clearInMemoryState("unauthenticated", "");
                    return;
                }
                window.AppToast?.error?.(t(
                    "settings.api_keys_delete_failed",
                    "Không thể xóa API key trên máy chủ."
                ));
                return;
            }
            if (seq !== mutationSeq) return;
            state = normalizeState(result.data);
            savedUiMeta.delete(providerId);
            renderAllAccordions();
            notifyChange();
        })();
    };

    const addDraftCard = () => {
        const remaining = getRemainingProviders();
        if (remaining.length === 0) return;

        const draft = {
            uid: nextDraftUid++,
            provider: remaining[0].id,
            apiKey: "",
            visible: false,
            verifying: false,
            statusKey: "",
            statusFallback: "",
            statusParams: null,
            statusState: ""
        };
        drafts.push(draft);
        renderAllAccordions({ focusDraftUid: draft.uid });
    };

    const renderAccordion = (root, options = {}) => {
        const listEl = root.querySelector("[data-api-keys-list]");
        const emptyEl = root.querySelector("[data-api-keys-empty]");
        const countEl = root.querySelector("[data-api-keys-count]");
        const addBtn = root.querySelector("[data-api-keys-add]");
        const noteEl = root.querySelector("[data-api-keys-note]");
        if (!listEl) return;

        if (countEl) {
            countEl.textContent = `${state.entries.length}/${PROVIDERS.length}`;
        }

        const remaining = getRemainingProviders();
        const isBlockedByServer = loadStatus === "unauthenticated"
            || (loadStatus === "error" && loadErrorCode === "ai_keys_encryption_not_configured");
        if (addBtn) {
            addBtn.disabled = remaining.length === 0 || loadStatus === "loading" || isBlockedByServer;
        }
        if (noteEl) {
            noteEl.hidden = remaining.length > 0 || loadStatus !== "ready";
        }

        const fragment = document.createDocumentFragment();
        state.entries.forEach((entry) => {
            fragment.append(buildSavedCard(entry));
        });
        drafts.forEach((draft) => {
            fragment.append(buildDraftCard(draft));
        });

        listEl.replaceChildren(fragment);

        if (emptyEl) {
            const showEmpty = state.entries.length === 0 && drafts.length === 0;
            emptyEl.hidden = !showEmpty;
            if (showEmpty) {
                let emptyKey = "settings.api_keys_empty";
                let emptyFallback = "Chưa có khóa API nào. Nhấn Thêm để bắt đầu.";
                if (loadStatus === "loading") {
                    emptyKey = "settings.api_keys_loading";
                    emptyFallback = "Đang tải khóa API...";
                } else if (loadStatus === "unauthenticated") {
                    emptyKey = "settings.api_keys_signin_required";
                    emptyFallback = "Đăng nhập để lưu và đồng bộ khóa API.";
                } else if (loadStatus === "error" && loadErrorCode === "ai_keys_encryption_not_configured") {
                    emptyKey = "settings.api_keys_server_not_configured";
                    emptyFallback = "Máy chủ chưa cấu hình khóa mã hóa cho API key.";
                } else if (loadStatus === "error") {
                    emptyKey = "settings.api_keys_load_failed";
                    emptyFallback = "Không thể tải khóa API từ máy chủ.";
                }
                emptyEl.dataset.i18n = emptyKey;
                emptyEl.textContent = t(emptyKey, emptyFallback);
            }
        }

        if (options.focusDraftUid) {
            const targetInput = listEl.querySelector(
                `.api-key-card[data-draft-uid="${options.focusDraftUid}"] .api-key-card__key-input`
            );
            targetInput?.focus();
        }
    };

    const renderAllAccordions = (options = {}) => {
        getAccordionRoots().forEach((root) => renderAccordion(root, options));
    };

    const openSettings = (options = {}) => {
        const { expandAccordion = true, focusAdd = true } = options;
        const menu = document.querySelector("[data-preferences-menu]");
        if (!menu) return false;

        menu.open = true;
        if (loadStatus === "idle" || loadStatus === "error") {
            void loadFromServer();
        }

        const accordion = menu.querySelector("[data-api-keys-accordion]");
        if (accordion && expandAccordion) {
            accordion.open = true;
        }

        window.requestAnimationFrame(() => {
            if (accordion) {
                accordion.scrollIntoView({ block: "nearest", behavior: "smooth" });
            }
            if (focusAdd && accordion) {
                const draftInput = accordion.querySelector(".api-key-card--draft .api-key-card__key-input");
                if (draftInput && !draftInput.disabled) {
                    draftInput.focus();
                    return;
                }
                const addBtn = accordion.querySelector("[data-api-keys-add]");
                if (addBtn && !addBtn.disabled) {
                    addBtn.focus();
                    return;
                }
                accordion.querySelector("summary")?.focus();
            }
        });
        return true;
    };

    const subscribeAuthChanges = () => {
        if (authSubscribed || !window.sb?.auth?.onAuthStateChange) return;
        authSubscribed = true;
        window.sb.auth.onAuthStateChange((event) => {
            if (event === "SIGNED_OUT") {
                ++loadSeq;
                clearInMemoryState("unauthenticated", "");
            } else if (event === "SIGNED_IN") {
                void loadFromServer();
            }
        });
    };

    const bindAccordions = () => {
        subscribeAuthChanges();
        getAccordionRoots().forEach((root) => {
            if (root.dataset.apiKeysBound === "true") return;
            root.dataset.apiKeysBound = "true";
            const addBtn = root.querySelector("[data-api-keys-add]");
            addBtn?.addEventListener("click", addDraftCard);
        });
        renderAllAccordions();
        void loadFromServer();
    };

    window.addEventListener("app:languagechange", () => {
        // Refresh formatted status lines, short provider guides, and dynamic aria labels.
        getAccordionRoots().forEach((root) => {
            root.querySelectorAll(".api-key-card[data-draft-uid]").forEach((card) => {
                const draft = drafts.find((d) => d.uid === Number(card.dataset.draftUid));
                if (draft) {
                    renderStatusText(card.querySelector(".api-key-card__status"), draft);
                    renderDraftGuide(card.querySelector(".api-key-card__guide"), draft.provider);
                }
            });
            root.querySelectorAll(".api-key-card[data-provider]").forEach((card) => {
                const meta = savedUiMeta.get(card.dataset.provider);
                if (meta) renderStatusText(card.querySelector(".api-key-card__status"), meta);
            });
        });
    });

    window.AppApiKeys = {
        PROVIDERS,
        getState: getSnapshot,
        getEntries: cloneEntries,
        hasAnyKey: () => state.entries.length > 0,
        getSelected,
        setSelectedModel,
        openSettings,
        refresh: loadFromServer,
        migrateLegacyKeys: () => migrateLegacyLocalKeys()
    };

    if (document.readyState !== "complete") {
        document.addEventListener("DOMContentLoaded", bindAccordions, { once: true });
    } else {
        bindAccordions();
    }
})();
