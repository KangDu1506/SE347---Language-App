(() => {
    class ChatLlmError extends Error {
        constructor(code, message, options = {}) {
            super(message);
            this.name = "ChatLlmError";
            this.code = code;
            const opts = typeof options === "number" ? { status: options } : (options || {});
            this.status = Number(opts.status) || 0;
            this.provider = opts.provider || "";
            this.modelId = opts.modelId || "";
            this.detail = opts.detail || message || "";
            this.retryAfterSeconds = Number.isFinite(opts.retryAfterSeconds) && opts.retryAfterSeconds > 0
                ? Math.ceil(opts.retryAfterSeconds)
                : null;
        }
    }

    const parseRetryDelaySeconds = (value) => {
        if (value == null) return null;
        if (typeof value === "number" && Number.isFinite(value) && value > 0) {
            return Math.ceil(value);
        }
        const str = String(value).trim();
        const match = str.match(/^(\d+(?:\.\d+)?)s?$/i);
        if (!match) return null;
        const parsed = parseFloat(match[1]);
        return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : null;
    };

    const classifyHttpError = async (response, providerName, modelId = "") => {
        let detail = "";
        let errorType = "";
        let retryAfterSeconds = parseRetryDelaySeconds(response.headers?.get?.("retry-after"));
        let hasZeroQuotaViolation = false;

        try {
            const text = await response.text();
            if (text) {
                try {
                    const parsed = JSON.parse(text);
                    const root = Array.isArray(parsed) ? parsed[0] : parsed;
                    const errorObj = root?.error && typeof root.error === "object" ? root.error : root;
                    if (typeof errorObj?.message === "string" && errorObj.message.trim()) {
                        detail = errorObj.message.trim();
                    } else if (typeof root?.message === "string" && root.message.trim()) {
                        detail = root.message.trim();
                    }
                    errorType = String(errorObj?.type || errorObj?.code || errorObj?.status || "").toLowerCase();

                    const detailsList = Array.isArray(errorObj?.details) ? errorObj.details : [];
                    for (const item of detailsList) {
                        if (!item || typeof item !== "object") continue;
                        if (item.retryDelay && !retryAfterSeconds) {
                            retryAfterSeconds = parseRetryDelaySeconds(item.retryDelay);
                        }
                        if (Array.isArray(item.violations)) {
                            for (const v of item.violations) {
                                const desc = String(v?.description || "");
                                if (v?.quotaValue === "0" || v?.quotaValue === 0 || /\blimit:\s*0\b/i.test(desc)) {
                                    hasZeroQuotaViolation = true;
                                }
                            }
                        }
                    }
                } catch {
                    detail = text.trim().slice(0, 320);
                }
            }
        } catch {
            // Ignore body read error
        }

        const status = response.status;
        const meta = {
            status,
            provider: providerName,
            modelId,
            detail: detail || `${providerName} returned HTTP ${status}.`,
            retryAfterSeconds
        };

        let code = "provider_error";
        let fallbackMessage = meta.detail;

        if (status === 401 || status === 403) {
            code = "invalid_key";
            fallbackMessage = detail || `${providerName} rejected the API key.`;
        } else if (status === 404) {
            code = "model_unavailable";
            fallbackMessage = detail || `Model not found on ${providerName}.`;
        } else if (status === 400 && /credit balance is too low|purchase credits|billing/i.test(detail)) {
            code = "billing_quota";
            fallbackMessage = detail;
        } else if (status === 429) {
            const isModelZeroQuota = hasZeroQuotaViolation
                || /\blimit:\s*0\b/i.test(detail)
                || /not available on (?:the )?free tier|does not have access to this model/i.test(detail);
            const isBillingQuota = errorType === "insufficient_quota"
                || /insufficient_quota|check your plan and billing|credit balance/i.test(detail);

            if (isModelZeroQuota) {
                code = "model_quota_zero";
                fallbackMessage = detail || `${modelId || "Selected model"} has zero quota on this API tier.`;
            } else if (isBillingQuota) {
                code = "billing_quota";
                fallbackMessage = detail || `${providerName} billing quota exhausted.`;
            } else {
                code = "rate_limit";
                fallbackMessage = detail || `${providerName} rate limit reached.`;
            }
        }

        if (typeof console !== "undefined" && typeof console.warn === "function") {
            console.warn("[Wordfox Chat] Provider request failed:", {
                provider: providerName,
                modelId,
                status,
                code,
                retryAfterSeconds,
                detail: meta.detail
            });
        }

        return new ChatLlmError(code, fallbackMessage, meta);
    };

    const sanitizeHistory = (messages) => {
        const cleaned = [];
        for (const msg of Array.isArray(messages) ? messages : []) {
            if (!msg || (msg.role !== "user" && msg.role !== "assistant")) continue;
            const content = typeof msg.content === "string" ? msg.content.trim() : "";
            if (!content) continue;
            cleaned.push({ role: msg.role, content });
        }
        return cleaned;
    };

    // Anthropic & Gemini prefer user-first alternating turns; merge adjacent same-role turns cleanly.
    const normalizeAlternatingHistory = (messages) => {
        const merged = [];
        for (const msg of sanitizeHistory(messages)) {
            if (merged.length === 0 && msg.role !== "user") continue;
            const prev = merged[merged.length - 1];
            if (prev && prev.role === msg.role) {
                prev.content = `${prev.content}\n\n${msg.content}`;
            } else {
                merged.push({ role: msg.role, content: msg.content });
            }
        }
        return merged;
    };

    const readSseStream = async (response, onEvent) => {
        if (!response.body || typeof response.body.getReader !== "function") {
            const fullText = await response.text();
            const blocks = fullText.split(/\r?\n\r?\n/);
            for (const block of blocks) {
                dispatchSseBlock(block, onEvent);
            }
            return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        try {
            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });

                let sepIndex;
                while ((sepIndex = buffer.search(/\r?\n\r?\n/)) !== -1) {
                    const block = buffer.slice(0, sepIndex);
                    const match = buffer.slice(sepIndex).match(/^\r?\n\r?\n/);
                    buffer = buffer.slice(sepIndex + (match ? match[0].length : 2));
                    dispatchSseBlock(block, onEvent);
                }
            }
            buffer += decoder.decode();
            if (buffer.trim()) {
                dispatchSseBlock(buffer, onEvent);
            }
        } finally {
            try {
                reader.releaseLock();
            } catch {
                // Already released
            }
        }
    };

    const dispatchSseBlock = (block, onEvent) => {
        if (!block || !block.trim()) return;
        let eventName = "message";
        const dataLines = [];
        for (const rawLine of block.split(/\r?\n/)) {
            if (!rawLine || rawLine.startsWith(":")) continue;
            if (rawLine.startsWith("event:")) {
                eventName = rawLine.slice(6).trim();
            } else if (rawLine.startsWith("data:")) {
                dataLines.push(rawLine.slice(5).trimStart());
            }
        }
        if (dataLines.length === 0) return;
        onEvent(eventName, dataLines.join("\n"));
    };

    const streamOpenAI = async ({ modelId, apiKey, systemPrompt, messages, signal, onToken }) => {
        const payload = {
            model: modelId,
            stream: true,
            messages: [
                { role: "system", content: systemPrompt },
                ...sanitizeHistory(messages)
            ]
        };

        const response = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload),
            signal
        });

        if (!response.ok) throw await classifyHttpError(response, "OpenAI", modelId);

        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("application/json")) {
            const json = await response.json();
            const text = json?.choices?.[0]?.message?.content || "";
            if (text && onToken) onToken(text);
            return text;
        }

        let accumulated = "";
        await readSseStream(response, (_event, data) => {
            if (!data || data === "[DONE]") return;
            let parsed;
            try {
                parsed = JSON.parse(data);
            } catch {
                return;
            }
            if (parsed?.error) {
                throw new ChatLlmError("provider_error", parsed.error.message || "OpenAI stream error.");
            }
            const delta = parsed?.choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
                accumulated += delta;
                if (onToken) onToken(delta);
            }
        });
        return accumulated;
    };

    const streamGemini = async ({ modelId, apiKey, systemPrompt, messages, signal, onToken }) => {
        const normalizedModel = modelId.startsWith("models/") ? modelId : `models/${modelId}`;
        const url = `https://generativelanguage.googleapis.com/v1beta/${normalizedModel}:streamGenerateContent?alt=sse`;
        const contents = normalizeAlternatingHistory(messages).map((msg) => ({
            role: msg.role === "assistant" ? "model" : "user",
            parts: [{ text: msg.content }]
        }));

        const payload = {
            systemInstruction: {
                parts: [{ text: systemPrompt }]
            },
            contents
        };

        const response = await fetch(url, {
            method: "POST",
            headers: {
                "x-goog-api-key": apiKey,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload),
            signal
        });

        if (!response.ok) throw await classifyHttpError(response, "Google Gemini", modelId);

        const extractGeminiChunk = (parsed) => {
            if (!parsed) return "";
            if (parsed?.error) {
                const msg = parsed.error.message || "Google Gemini stream error.";
                const status = Number(parsed.error.code) || 0;
                const code = status === 429
                    ? (/\blimit:\s*0\b/i.test(msg) ? "model_quota_zero" : "rate_limit")
                    : status === 404 ? "model_unavailable"
                    : (status === 401 || status === 403) ? "invalid_key"
                    : "provider_error";
                throw new ChatLlmError(code, msg, { status, provider: "Google Gemini", modelId, detail: msg });
            }
            if (parsed?.promptFeedback?.blockReason) {
                throw new ChatLlmError("safety_blocked", `Blocked: ${parsed.promptFeedback.blockReason}`);
            }
            const candidate = parsed?.candidates?.[0];
            if (!candidate) return "";
            const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
            const chunkText = parts
                .filter((p) => typeof p?.text === "string")
                .map((p) => p.text)
                .join("");
            if (!chunkText && (candidate.finishReason === "SAFETY" || candidate.finishReason === "PROHIBITED_CONTENT")) {
                throw new ChatLlmError("safety_blocked", `Finish reason: ${candidate.finishReason}`);
            }
            return chunkText;
        };

        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("application/json")) {
            const json = await response.json();
            const chunks = Array.isArray(json) ? json : [json];
            let full = "";
            for (const item of chunks) {
                const piece = extractGeminiChunk(item);
                if (piece) {
                    full += piece;
                    if (onToken) onToken(piece);
                }
            }
            return full;
        }

        let accumulated = "";
        await readSseStream(response, (_event, data) => {
            if (!data || data === "[DONE]") return;
            let parsed;
            try {
                parsed = JSON.parse(data);
            } catch {
                return;
            }
            const piece = extractGeminiChunk(parsed);
            if (piece) {
                accumulated += piece;
                if (onToken) onToken(piece);
            }
        });
        return accumulated;
    };

    const streamAnthropic = async ({ modelId, apiKey, systemPrompt, messages, signal, onToken }) => {
        const payload = {
            model: modelId,
            max_tokens: 1024,
            system: systemPrompt,
            messages: normalizeAlternatingHistory(messages),
            stream: true
        };

        const response = await fetch("https://api.anthropic.com/v1/messages", {
            method: "POST",
            headers: {
                "anthropic-version": "2023-06-01",
                "anthropic-dangerous-direct-browser-access": "true",
                "x-api-key": apiKey,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(payload),
            signal
        });

        if (!response.ok) throw await classifyHttpError(response, "Anthropic", modelId);

        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        if (contentType.includes("application/json")) {
            const json = await response.json();
            const text = (Array.isArray(json?.content) ? json.content : [])
                .filter((b) => b?.type === "text" && typeof b.text === "string")
                .map((b) => b.text)
                .join("");
            if (text && onToken) onToken(text);
            return text;
        }

        let accumulated = "";
        await readSseStream(response, (eventName, data) => {
            if (!data) return;
            let parsed;
            try {
                parsed = JSON.parse(data);
            } catch {
                return;
            }
            if (eventName === "error" || parsed?.type === "error") {
                const errType = parsed?.error?.type;
                const code = errType === "rate_limit_error" ? "rate_limit"
                    : errType === "authentication_error" ? "invalid_key"
                    : "provider_error";
                const msg = parsed?.error?.message || "Anthropic stream error.";
                throw new ChatLlmError(code, msg, { provider: "Anthropic", modelId, detail: msg });
            }
            if (parsed?.type === "content_block_delta" && parsed?.delta?.type === "text_delta") {
                const delta = parsed.delta.text;
                if (typeof delta === "string" && delta.length > 0) {
                    accumulated += delta;
                    if (onToken) onToken(delta);
                }
            }
        });
        return accumulated;
    };

    const streamReply = async ({ provider, modelId, apiKey, systemPrompt, messages, signal, onToken }) => {
        if (!provider || !modelId || !apiKey) {
            throw new ChatLlmError("invalid_key", "Missing API configuration.");
        }

        try {
            let text = "";
            if (provider === "openai") {
                text = await streamOpenAI({ modelId, apiKey, systemPrompt, messages, signal, onToken });
            } else if (provider === "gemini") {
                text = await streamGemini({ modelId, apiKey, systemPrompt, messages, signal, onToken });
            } else if (provider === "anthropic") {
                text = await streamAnthropic({ modelId, apiKey, systemPrompt, messages, signal, onToken });
            } else {
                throw new ChatLlmError("provider_error", `Unsupported provider: ${provider}`);
            }
            return { text, aborted: false };
        } catch (error) {
            if (error?.name === "AbortError" || signal?.aborted) {
                return { text: "", aborted: true };
            }
            if (error instanceof ChatLlmError) {
                throw error;
            }
            throw new ChatLlmError("network", error?.message || "Network error contacting AI provider.", {
                provider,
                modelId,
                detail: error?.message || "Network error contacting AI provider."
            });
        }
    };

    window.AppChatLlm = {
        ChatLlmError,
        streamReply
    };
})();
