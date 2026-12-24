(() => {
    const widget = document.querySelector(".chat-widget");
    if (!widget) return;

    const launcher = widget.querySelector(".chat-widget__launcher");
    const backdrop = widget.querySelector(".chat-widget__backdrop");
    const dialog = widget.querySelector(".chat-widget__dialog");
    const bodyEl = widget.querySelector(".chat-widget__body");
    const clearButton = widget.querySelector(".chat-widget__clear");
    const dockButton = widget.querySelector("[data-chat-dock-toggle]");
    const closeButton = widget.querySelector(".chat-widget__close");
    const modelSelect = widget.querySelector(".chat-widget__model-select");
    const missingKeyBox = widget.querySelector(".chat-widget__missing-key");
    const openSettingsBtn = widget.querySelector("[data-chat-open-settings]");
    const composer = widget.querySelector(".chat-widget__composer");
    const messageInput = widget.querySelector(".chat-widget__message-input");
    const sendButton = widget.querySelector(".chat-widget__send");
    const stopButton = widget.querySelector(".chat-widget__stop");
    const textModeTrigger = widget.querySelector(".chat-widget__text-mode-trigger");
    const micButton = widget.querySelector(".chat-widget__mic");
    const micLabel = widget.querySelector(".chat-widget__mic-label");
    const voiceCanvas = widget.querySelector(".chat-widget__voice-canvas");
    const voiceTranscriptEl = widget.querySelector(".chat-widget__voice-transcript");
    const voiceHint = widget.querySelector(".chat-widget__voice-hint");
    const voicePopover = widget.querySelector(".chat-widget__voice-popover");
    const voiceSwitch = widget.querySelector(".chat-widget__voice-switch");
    const voiceLangButtons = Array.from(widget.querySelectorAll("[data-voice-lang]"));

    const HISTORY_STORAGE_KEY = "se347.chat.history.v1";
    const LAYOUT_STORAGE_KEY = "se347.chat.layout.v1";
    const SIDEBAR_OPEN_STORAGE_KEY = "se347.chat.sidebarOpen.v1";
    const MAX_STORED_MESSAGES = 40;
    const MODEL_VALUE_SEPARATOR = "::";
    const SVG_NS = "http://www.w3.org/2000/svg";
    const isPageMode = widget.classList.contains("is-page") || widget.dataset.chatPage === "true";
    const desktopQuery = window.matchMedia("(min-width: 761px)");

    const providerNames = {
        openai: "OpenAI",
        gemini: "Google Gemini",
        anthropic: "Anthropic"
    };

    let closeTimer;
    let voiceCloseTimer;
    let autoResumeTimer;
    let realtimeVoiceStreamingEnabled = false;
    let voiceRecognitionLang = "en-US";
    let history = [];
    let isStreaming = false;
    let activeAbortController = null;
    let activeRevealer = null;
    let activeStreamingTts = null;
    let speakingMessageId = null;

    // Trạng thái thu âm micro và vẽ sóng âm thanh đối xứng trên dưới
    const MIC_IDLE_FALLBACK = "Nhấn để nghe";
    const MIC_LISTENING_FALLBACK = "Đang nghe ...";
    const WAVE_BAR_COUNT = 44;
    const smoothedBars = new Float32Array(WAVE_BAR_COUNT);
    let isListening = false;
    let isSpeakingAudio = false;
    let isSimulatedMic = false;
    let listenAttemptId = 0;
    let preferredLayout = (() => {
        try {
            return window.localStorage.getItem(LAYOUT_STORAGE_KEY) === "sidebar" ? "sidebar" : "popup";
        } catch {
            return "popup";
        }
    })();
    let audioContext = null;
    let mediaStream = null;
    let analyserNode = null;
    let freqData = null;
    let timeData = null;
    let waveFrameId = 0;
    const failedModelKeys = new Set();
    let lastEntriesKeySignature = "";
    const toModelKey = (provider, modelId) => `${provider}${MODEL_VALUE_SEPARATOR}${modelId}`;

    const speechController = window.AppChatVoice?.createSpeechController() || null;
    speechController?.onSpeakingChange((speaking) => {
        isSpeakingAudio = speaking;
        widget.classList.toggle("is-speaking", speaking);
        if (speaking && widget.classList.contains("is-voice-mode")) {
            ensureWaveLoop();
        }
        if (!speaking) {
            speakingMessageId = null;
            syncMessageSpeakButtons();
        }
    });

    const translateText = (key, fallback, params) => {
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

    const makeSpeakerIcon = (active) => active
        ? createIcon([{ tag: "rect", x: 7, y: 7, width: 10, height: 10, rx: 2, fill: "currentColor", stroke: "none" }])
        : createIcon([
            { d: "M11 5 6 9H3v6h3l5 4V5Z" },
            { d: "M15.5 8.5a5 5 0 0 1 0 7" },
            { d: "M18.5 6a8.5 8.5 0 0 1 0 12" }
        ]);

    const makeCopyIcon = (copied) => copied
        ? createIcon([{ d: "M5 13l4 4L19 7" }])
        : createIcon([
            { tag: "rect", x: 9, y: 9, width: 11, height: 11, rx: 2 },
            { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }
        ]);

    // ---------- Session history persistence ----------
    const loadHistory = () => {
        try {
            const raw = window.sessionStorage.getItem(HISTORY_STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed
                .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
                .slice(-MAX_STORED_MESSAGES)
                .map((m, idx) => ({
                    id: typeof m.id === "string" ? m.id : `m-${idx}-${Date.now()}`,
                    role: m.role,
                    content: m.content
                }));
        } catch {
            return [];
        }
    };

    const saveHistory = () => {
        try {
            window.sessionStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(-MAX_STORED_MESSAGES)));
        } catch {
            // sessionStorage unavailable
        }
    };

    // ---------- Safe DOM Markdown renderer (zero innerHTML) ----------
    const appendInlineMarkdown = (parent, line) => {
        const tokenPattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
        let lastIndex = 0;
        let match;
        while ((match = tokenPattern.exec(line)) !== null) {
            if (match.index > lastIndex) {
                parent.append(document.createTextNode(line.slice(lastIndex, match.index)));
            }
            const token = match[0];
            if (token.startsWith("`") && token.endsWith("`")) {
                const code = document.createElement("code");
                code.textContent = token.slice(1, -1);
                parent.append(code);
            } else if (token.startsWith("**") && token.endsWith("**")) {
                const strong = document.createElement("strong");
                strong.textContent = token.slice(2, -2);
                parent.append(strong);
            } else if (token.startsWith("*") && token.endsWith("*")) {
                const em = document.createElement("em");
                em.textContent = token.slice(1, -1);
                parent.append(em);
            } else {
                parent.append(document.createTextNode(token));
            }
            lastIndex = tokenPattern.lastIndex;
        }
        if (lastIndex < line.length) {
            parent.append(document.createTextNode(line.slice(lastIndex)));
        }
    };

    const renderMarkdownInto = (container, rawText) => {
        container.replaceChildren();
        const text = String(rawText || "").replace(/\r\n/g, "\n").trim();
        if (!text) return;

        const lines = text.split("\n");
        let listEl = null;
        let listType = null;
        let paraLines = [];

        const flushParagraph = () => {
            if (paraLines.length === 0) return;
            const p = document.createElement("p");
            paraLines.forEach((line, idx) => {
                if (idx > 0) p.append(document.createElement("br"));
                appendInlineMarkdown(p, line);
            });
            container.append(p);
            paraLines = [];
        };

        const flushList = () => {
            if (listEl) {
                container.append(listEl);
                listEl = null;
                listType = null;
            }
        };

        for (const rawLine of lines) {
            const trimmed = rawLine.trim();
            if (!trimmed) {
                flushParagraph();
                flushList();
                continue;
            }

            const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
            const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
            if (ulMatch) {
                flushParagraph();
                if (listType !== "ul") {
                    flushList();
                    listEl = document.createElement("ul");
                    listType = "ul";
                }
                const li = document.createElement("li");
                appendInlineMarkdown(li, ulMatch[1]);
                listEl.append(li);
                continue;
            }
            if (olMatch) {
                flushParagraph();
                if (listType !== "ol") {
                    flushList();
                    listEl = document.createElement("ol");
                    listType = "ol";
                }
                const li = document.createElement("li");
                appendInlineMarkdown(li, olMatch[1]);
                listEl.append(li);
                continue;
            }

            flushList();
            const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
            if (headingMatch) {
                flushParagraph();
                const p = document.createElement("p");
                const strong = document.createElement("strong");
                strong.textContent = headingMatch[1];
                p.append(strong);
                container.append(p);
                continue;
            }

            paraLines.push(trimmed);
        }

        flushParagraph();
        flushList();
    };

    // ---------- Message DOM helpers ----------
    const isNearBottom = () => {
        if (!bodyEl) return true;
        return (bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight) <= 56;
    };

    const scrollToBottom = () => {
        if (bodyEl) bodyEl.scrollTop = bodyEl.scrollHeight;
    };

    const handleTtsFallback = (ttsError, { fromVoice = false } = {}) => {
        const isRateLimited = ttsError?.code === "tts_rate_limited" || ttsError?.status === 429;
        const key = isRateLimited ? "chatbot.voice_tts_fallback_rate_limited" : "chatbot.voice_tts_fallback_browser";
        const fallback = isRateLimited
            ? "Giọng đọc Gradium đang tạm giới hạn lượt gọi — đang dùng giọng trình duyệt."
            : "Giọng đọc Gradium tạm không khả dụng — đang dùng giọng trình duyệt.";

        if (fromVoice) {
            setVoiceHint(key, fallback);
        } else {
            window.AppToast?.info?.(translateText(key, fallback));
        }
    };

    const handleTtsError = (ttsError, { fromVoice = false } = {}) => {
        const isRateLimited = ttsError?.code === "tts_rate_limited" || ttsError?.status === 429;
        const isBrowserUnsupported = ttsError?.code === "tts_browser_unsupported";
        const key = isRateLimited
            ? "chatbot.voice_tts_rate_limited"
            : isBrowserUnsupported
                ? "chatbot.voice_tts_vi_unsupported"
                : "chatbot.voice_tts_unavailable";
        const fallback = isRateLimited
            ? "Giọng đọc Gradium đang tạm giới hạn lượt gọi. Vui lòng thử lại sau ít phút."
            : isBrowserUnsupported
                ? "Trình duyệt này chưa hỗ trợ đọc giọng tiếng Việt."
                : "Giọng đọc Gradium hiện chưa khả dụng trên máy chủ này.";

        if (fromVoice) {
            setVoiceHint(key, fallback);
        } else {
            window.AppToast?.warning?.(translateText(key, fallback));
        }
    };

    // Progressive top-to-bottom reveal so answers stream smoothly even when providers send large chunks
    const createProgressiveRevealer = ({ bubble, contentEl, onUpdate }) => {
        const prefersReducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
        let targetText = "";
        let revealedLen = 0;
        let streamDone = false;
        let stopped = false;
        let rafId = 0;
        let lastTs = 0;
        let finishResolvers = [];

        const resolveFinish = () => {
            const list = finishResolvers;
            finishResolvers = [];
            list.forEach((fn) => fn());
        };

        const renderSlice = (slice) => {
            const shouldFollow = isNearBottom();
            if (contentEl) {
                renderMarkdownInto(contentEl, slice);
            }
            onUpdate?.(slice);
            if (shouldFollow) scrollToBottom();
        };

        const step = (now) => {
            rafId = 0;
            if (stopped) {
                bubble?.classList.remove("is-streaming-reply");
                resolveFinish();
                return;
            }

            const dt = lastTs ? Math.min(48, Math.max(8, now - lastTs)) : 16;
            lastTs = now;
            const remaining = targetText.length - revealedLen;

            if (remaining > 0) {
                if (prefersReducedMotion) {
                    revealedLen = targetText.length;
                } else {
                    const charsPerSec = remaining > 320 ? 340
                        : remaining > 160 ? 220
                        : remaining > 70 ? 155
                        : 115;
                    const deltaChars = Math.max(1, Math.round((charsPerSec * dt) / 1000));
                    let nextLen = Math.min(targetText.length, revealedLen + deltaChars);

                    // Do not split UTF-16 surrogate pairs (emoji)
                    if (nextLen < targetText.length) {
                        const code = targetText.charCodeAt(nextLen - 1);
                        if (code >= 0xd800 && code <= 0xdbff) nextLen += 1;
                    }
                    // Avoid flickering half of **bold** marker on a single frame
                    if (nextLen < targetText.length && targetText[nextLen - 1] === "*" && targetText[nextLen] === "*") {
                        nextLen += 1;
                    }
                    revealedLen = nextLen;
                }

                bubble?.classList.add("is-streaming-reply");
                renderSlice(targetText.slice(0, revealedLen));
            }

            if (revealedLen < targetText.length || !streamDone) {
                rafId = window.requestAnimationFrame(step);
            } else {
                bubble?.classList.remove("is-streaming-reply");
                resolveFinish();
            }
        };

        const schedule = () => {
            if (stopped || rafId) return;
            lastTs = 0;
            rafId = window.requestAnimationFrame(step);
        };

        return {
            push(nextText) {
                if (stopped) return;
                targetText = typeof nextText === "string" ? nextText : "";
                if (!targetText) return;
                schedule();
            },
            waitUntilFinished(finalFullText) {
                if (typeof finalFullText === "string" && finalFullText.length >= targetText.length) {
                    targetText = finalFullText;
                }
                streamDone = true;
                if (stopped) {
                    bubble?.classList.remove("is-streaming-reply");
                    return Promise.resolve(targetText.slice(0, revealedLen));
                }
                if (prefersReducedMotion || revealedLen >= targetText.length) {
                    if (rafId) {
                        window.cancelAnimationFrame(rafId);
                        rafId = 0;
                    }
                    if (targetText && revealedLen < targetText.length) {
                        revealedLen = targetText.length;
                        renderSlice(targetText);
                    }
                    bubble?.classList.remove("is-streaming-reply");
                    return Promise.resolve(targetText);
                }
                return new Promise((resolve) => {
                    finishResolvers.push(() => resolve(targetText.slice(0, revealedLen)));
                    schedule();
                });
            },
            stop() {
                stopped = true;
                streamDone = true;
                if (rafId) {
                    window.cancelAnimationFrame(rafId);
                    rafId = 0;
                }
                bubble?.classList.remove("is-streaming-reply");
                resolveFinish();
                return targetText.slice(0, revealedLen);
            },
            getRevealedText: () => targetText.slice(0, revealedLen)
        };
    };

    const syncClearButton = () => {
        if (!clearButton) return;
        clearButton.hidden = history.length === 0 && !bodyEl?.querySelector(".chat-msg");
        clearButton.disabled = isStreaming;
    };

    const syncMessageSpeakButtons = () => {
        bodyEl?.querySelectorAll("[data-msg-speak]").forEach((btn) => {
            const active = speakingMessageId !== null && btn.dataset.msgId === speakingMessageId;
            const key = active ? "chatbot.stop_speaking" : "chatbot.speak_reply";
            const label = translateText(key, active ? "Dừng đọc" : "Nghe phản hồi");
            btn.setAttribute("aria-pressed", String(active));
            btn.setAttribute("aria-label", label);
            btn.setAttribute("title", label);
            btn.replaceChildren(makeSpeakerIcon(active));
        });
    };

    const attachBotActions = (bubble, msgId, text) => {
        const existing = bubble.querySelector(".chat-msg__actions");
        if (existing) existing.remove();
        if (!text || !text.trim()) return;

        const bar = document.createElement("div");
        bar.className = "chat-msg__actions";

        if (speechController) {
            const speakBtn = document.createElement("button");
            speakBtn.type = "button";
            speakBtn.className = "chat-msg__action-btn";
            speakBtn.dataset.msgSpeak = "true";
            speakBtn.dataset.msgId = msgId;
            const label = translateText("chatbot.speak_reply", "Nghe phản hồi");
            speakBtn.setAttribute("aria-pressed", "false");
            speakBtn.setAttribute("aria-label", label);
            speakBtn.setAttribute("title", label);
            speakBtn.append(makeSpeakerIcon(false));
            speakBtn.addEventListener("click", () => {
                if (speakingMessageId === msgId && speechController.isSpeaking()) {
                    speechController.stop();
                    return;
                }
                speakingMessageId = msgId;
                syncMessageSpeakButtons();
                void speechController.speakText(text, {
                    onStart: () => {
                        speakingMessageId = msgId;
                        syncMessageSpeakButtons();
                    },
                    onFallback: (ttsError) => {
                        handleTtsFallback(ttsError, { fromVoice: false });
                    },
                    onError: (ttsError) => {
                        if (speakingMessageId === msgId) {
                            speakingMessageId = null;
                            syncMessageSpeakButtons();
                        }
                        handleTtsError(ttsError, { fromVoice: false });
                    },
                    onEnd: () => {
                        if (speakingMessageId === msgId) {
                            speakingMessageId = null;
                            syncMessageSpeakButtons();
                        }
                    }
                });
            });
            bar.append(speakBtn);
        }

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "chat-msg__action-btn";
        const copyLabel = translateText("chatbot.copy_reply", "Sao chép");
        copyBtn.setAttribute("aria-label", copyLabel);
        copyBtn.setAttribute("title", copyLabel);
        copyBtn.append(makeCopyIcon(false));
        copyBtn.addEventListener("click", async () => {
            try {
                await navigator.clipboard?.writeText(text);
                const copiedLabel = translateText("chatbot.copied", "Đã chép");
                copyBtn.setAttribute("aria-label", copiedLabel);
                copyBtn.setAttribute("title", copiedLabel);
                copyBtn.replaceChildren(makeCopyIcon(true));
                window.setTimeout(() => {
                    const resetLabel = translateText("chatbot.copy_reply", "Sao chép");
                    copyBtn.setAttribute("aria-label", resetLabel);
                    copyBtn.setAttribute("title", resetLabel);
                    copyBtn.replaceChildren(makeCopyIcon(false));
                }, 1400);
            } catch {
                // Clipboard unavailable
            }
        });
        bar.append(copyBtn);

        bubble.append(bar);
    };

    const createMessageBubble = ({ id, role, content, streaming = false }) => {
        const bubble = document.createElement("div");
        bubble.className = role === "user" ? "chat-msg chat-msg--user" : "chat-msg chat-msg--bot";
        bubble.dataset.msgId = id;

        if (role === "user") {
            bubble.textContent = content;
            return bubble;
        }

        const contentEl = document.createElement("div");
        contentEl.className = "chat-msg__content";
        bubble.append(contentEl);

        if (streaming && !content) {
            const typing = document.createElement("span");
            typing.className = "chat-typing";
            typing.setAttribute("role", "status");
            typing.setAttribute("aria-label", translateText("chatbot.thinking", "Foxy đang suy nghĩ..."));

            const label = document.createElement("span");
            label.className = "chat-typing__label";
            label.dataset.i18n = "chatbot.thinking_label";
            label.textContent = translateText("chatbot.thinking_label", "Đang suy nghĩ");

            const dots = document.createElement("span");
            dots.className = "chat-typing__dots";
            dots.setAttribute("aria-hidden", "true");
            dots.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));

            typing.append(label, dots);
            contentEl.append(typing);
        } else {
            renderMarkdownInto(contentEl, content);
            if (!streaming) attachBotActions(bubble, id, content);
        }

        return bubble;
    };

    const createErrorBubble = (errorKey, errorFallback, {
        params = null,
        onRetry = null,
        alternativeModel = null,
        onTryAlternative = null,
        rawDetail = "",
        showSettingsShortcut = false
    } = {}) => {
        const bubble = document.createElement("div");
        bubble.className = "chat-msg chat-msg--error";
        bubble.setAttribute("role", "alert");

        const msg = document.createElement("p");
        msg.className = "chat-msg__error-text";
        if (!params) msg.dataset.i18n = errorKey;
        msg.textContent = translateText(errorKey, errorFallback, params || undefined);
        bubble.append(msg);

        const actions = document.createElement("div");
        actions.className = "chat-msg__error-actions";

        if (alternativeModel && onTryAlternative) {
            const altBtn = document.createElement("button");
            altBtn.type = "button";
            altBtn.className = "chat-msg__inline-btn chat-msg__inline-btn--accent";
            altBtn.dataset.tryAlternativeModel = toModelKey(alternativeModel.provider, alternativeModel.modelId);
            altBtn.textContent = translateText("chatbot.try_model", "Thử {model}", { model: alternativeModel.label });
            altBtn.addEventListener("click", () => {
                bubble.remove();
                onTryAlternative(alternativeModel);
            });
            actions.append(altBtn);
        }

        if (onRetry) {
            const retryBtn = document.createElement("button");
            retryBtn.type = "button";
            retryBtn.className = "chat-msg__inline-btn";
            retryBtn.dataset.i18n = "chatbot.retry";
            retryBtn.textContent = translateText("chatbot.retry", "Thử lại");
            retryBtn.addEventListener("click", () => {
                bubble.remove();
                onRetry();
            });
            actions.append(retryBtn);
        }

        if (showSettingsShortcut) {
            const settingsBtn = document.createElement("button");
            settingsBtn.type = "button";
            settingsBtn.className = "chat-msg__inline-btn chat-msg__inline-btn--accent";
            settingsBtn.setAttribute("data-chat-open-settings", "");
            settingsBtn.dataset.i18n = "chatbot.open_settings";
            settingsBtn.textContent = translateText("chatbot.open_settings", "Mở cài đặt");
            settingsBtn.addEventListener("click", () => {
                if (window.matchMedia("(max-width: 760px)").matches) {
                    closeDialog(false);
                }
                window.AppApiKeys?.openSettings({ expandAccordion: true, focusAdd: true });
            });
            actions.append(settingsBtn);
        }

        if (actions.childElementCount > 0) bubble.append(actions);

        if (rawDetail) {
            const details = document.createElement("details");
            details.className = "chat-msg__details";

            const summary = document.createElement("summary");
            summary.dataset.i18n = "chatbot.error_details_toggle";
            summary.textContent = translateText("chatbot.error_details_toggle", "Chi tiết lỗi");

            const pre = document.createElement("pre");
            pre.className = "chat-msg__details-pre";
            pre.textContent = rawDetail;

            details.append(summary, pre);
            bubble.append(details);
        }

        return bubble;
    };

    const renderWelcome = () => {
        if (!bodyEl) return;
        const wrap = document.createElement("div");
        wrap.className = "chat-welcome";

        const badge = document.createElement("div");
        badge.className = "chat-welcome__fox";
        badge.setAttribute("aria-hidden", "true");
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", "0 0 64 64");
        const use = document.createElementNS(SVG_NS, "use");
        use.setAttribute("href", "/images/mascot/foxy.svg#foxy-head");
        svg.append(use);
        badge.append(svg);

        const title = document.createElement("h3");
        title.className = "chat-welcome__title";
        title.dataset.i18n = "chatbot.welcome_title";
        title.textContent = translateText("chatbot.welcome_title", "Xin chào! Mình là Foxy");

        const desc = document.createElement("p");
        desc.className = "chat-welcome__desc";
        desc.dataset.i18n = "chatbot.welcome_desc";
        desc.textContent = translateText(
            "chatbot.welcome_desc",
            "Mình có thể luyện hội thoại, giải thích ngữ pháp, từ vựng và góp ý cách diễn đạt tiếng Anh cho bạn."
        );

        const chips = document.createElement("div");
        chips.className = "chat-welcome__starters";

        const starters = window.AppChatPrompt?.getStarterPrompts() || [];
        starters.forEach((starter) => {
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "chat-starter-chip";
            chip.dataset.i18n = starter.key;
            chip.textContent = translateText(starter.key, starter.fallback);
            chip.addEventListener("click", () => {
                if (isStreaming || !hasConfiguredModels()) return;
                void sendMessage(chip.textContent, { fromVoice: false });
            });
            chips.append(chip);
        });

        wrap.append(badge, title, desc, chips);
        bodyEl.replaceChildren(wrap);
    };

    const renderHistory = () => {
        if (!bodyEl) return;
        if (history.length === 0) {
            renderWelcome();
        } else {
            const frag = document.createDocumentFragment();
            history.forEach((msg) => {
                frag.append(createMessageBubble(msg));
            });
            bodyEl.replaceChildren(frag);
            scrollToBottom();
        }
        syncClearButton();
    };

    // ---------- Voice canvas & audio visualization ----------
    const setMicLabelState = (listening) => {
        const key = listening ? "chatbot.mic_listening" : "chatbot.mic_idle";
        const fallback = listening ? MIC_LISTENING_FALLBACK : MIC_IDLE_FALLBACK;
        const label = translateText(key, fallback);
        if (micLabel) {
            micLabel.dataset.i18n = key;
            micLabel.textContent = label;
        }
        micButton.setAttribute("data-i18n-aria-label", key);
        micButton.setAttribute("aria-label", label);
    };

    const setVoiceTranscript = (text) => {
        if (!voiceTranscriptEl) return;
        voiceTranscriptEl.textContent = text || "";
    };

    const setVoiceHint = (key, fallback, rawOverride = null) => {
        if (!voiceHint) return;
        if (rawOverride !== null) {
            delete voiceHint.dataset.i18n;
            voiceHint.textContent = rawOverride;
            return;
        }
        if (!key) {
            delete voiceHint.dataset.i18n;
            voiceHint.textContent = "";
            return;
        }
        voiceHint.dataset.i18n = key;
        voiceHint.textContent = translateText(key, fallback);
    };

    const syncVoiceCanvasSize = () => {
        if (!voiceCanvas) return;
        const rect = voiceCanvas.getBoundingClientRect();
        const width = Math.max(1, Math.floor(rect.width));
        const height = Math.max(1, Math.floor(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const scaledW = Math.floor(width * dpr);
        const scaledH = Math.floor(height * dpr);

        if (voiceCanvas.width !== scaledW || voiceCanvas.height !== scaledH) {
            voiceCanvas.width = scaledW;
            voiceCanvas.height = scaledH;
        }
        const ctx = voiceCanvas.getContext("2d");
        if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const stopWaveLoop = () => {
        if (waveFrameId) {
            window.cancelAnimationFrame(waveFrameId);
            waveFrameId = 0;
        }
    };

    const drawVoiceWaveform = (timestamp) => {
        if (!voiceCanvas || !widget.classList.contains("is-voice-mode")) {
            waveFrameId = 0;
            return;
        }

        syncVoiceCanvasSize();
        const ctx = voiceCanvas.getContext("2d");
        if (!ctx) return;

        const rect = voiceCanvas.getBoundingClientRect();
        const width = Math.max(1, rect.width);
        const height = Math.max(1, rect.height);
        const midY = height / 2;
        const padX = 16;
        const usableW = Math.max(20, width - padX * 2);
        const maxHalfH = height * 0.41;

        const styles = window.getComputedStyle(document.documentElement);
        const listenColor = styles.getPropertyValue("--surface-orange-deep").trim()
            || styles.getPropertyValue("--surface-orange").trim()
            || "#ff6b2c";
        const speakColor = styles.getPropertyValue("--color-secondary").trim() || "#6d4cf5";
        const accentColor = isSpeakingAudio && !isListening ? speakColor : listenColor;
        const borderColor = styles.getPropertyValue("--border-strong").trim() || "#d9c5a7";

        ctx.clearRect(0, 0, width, height);

        let rms = 0;
        if (isListening && analyserNode && freqData && timeData) {
            analyserNode.getByteFrequencyData(freqData);
            analyserNode.getByteTimeDomainData(timeData);
            let sumSq = 0;
            for (let i = 0; i < timeData.length; i++) {
                const normalized = (timeData[i] - 128) / 128;
                sumSq += normalized * normalized;
            }
            rms = Math.sqrt(sumSq / timeData.length);
        }

        const t = timestamp * 0.001;
        let hasActiveEnergy = false;

        for (let i = 0; i < WAVE_BAR_COUNT; i++) {
            const norm = i / (WAVE_BAR_COUNT - 1);
            const edgeEnvelope = Math.pow(Math.sin(Math.PI * norm), 0.85);
            let target = 0;

            if (isListening) {
                if (analyserNode && freqData && !isSimulatedMic) {
                    const distFromCenter = Math.abs(norm - 0.5) * 2;
                    const binIndex = Math.min(freqData.length - 1, 2 + Math.floor(distFromCenter * 26));
                    const freqVal = freqData[binIndex] / 255;
                    const idleRipple = 0.045 + 0.025 * Math.sin(t * 4.5 + i * 0.45);
                    const voiceEnergy = Math.min(1, freqVal * 0.85 + rms * 2.1);
                    target = Math.min(1, Math.max(idleRipple, voiceEnergy)) * edgeEnvelope;
                } else {
                    const speechGate = 0.35 + 0.65 * Math.max(0, Math.sin(t * 2.3) * 0.6 + Math.sin(t * 5.7) * 0.4 + 0.25);
                    const harmonic = Math.abs(
                        Math.sin(t * 7.2 + i * 0.38) * 0.5 +
                        Math.sin(t * 11.4 - i * 0.62) * 0.32 +
                        Math.cos(t * 4.1 + i * 0.22) * 0.18
                    );
                    target = Math.min(1, 0.08 + harmonic * 0.88 * speechGate) * edgeEnvelope;
                }
            } else if (isSpeakingAudio) {
                const cadence = 0.4 + 0.6 * Math.max(0, Math.sin(t * 3.1) * 0.55 + Math.sin(t * 6.4) * 0.45 + 0.2);
                const wave = Math.abs(Math.sin(t * 6.0 + i * 0.34) * 0.6 + Math.cos(t * 9.2 - i * 0.48) * 0.4);
                target = Math.min(0.88, 0.09 + wave * 0.72 * cadence) * edgeEnvelope;
            }

            const smoothing = target > smoothedBars[i] ? 0.38 : 0.16;
            smoothedBars[i] += (target - smoothedBars[i]) * smoothing;
            if (smoothedBars[i] > 0.004) hasActiveEnergy = true;
        }

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(padX, midY);
        ctx.lineTo(width - padX, midY);
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.strokeStyle = (isListening || isSpeakingAudio) ? accentColor : borderColor;
        ctx.globalAlpha = (isListening || isSpeakingAudio) ? 0.55 : 0.9;
        ctx.stroke();
        ctx.restore();

        if (hasActiveEnergy) {
            const stepX = usableW / (WAVE_BAR_COUNT - 1);

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(padX, midY);
            for (let i = 0; i < WAVE_BAR_COUNT; i++) {
                ctx.lineTo(padX + i * stepX, midY - smoothedBars[i] * maxHalfH);
            }
            for (let i = WAVE_BAR_COUNT - 1; i >= 0; i--) {
                ctx.lineTo(padX + i * stepX, midY + smoothedBars[i] * maxHalfH);
            }
            ctx.closePath();
            ctx.fillStyle = accentColor;
            ctx.globalAlpha = 0.14;
            ctx.fill();
            ctx.restore();

            ctx.save();
            ctx.strokeStyle = accentColor;
            ctx.lineWidth = Math.max(2.5, Math.min(4, stepX * 0.48));
            ctx.lineCap = "round";
            for (let i = 0; i < WAVE_BAR_COUNT; i++) {
                const h = smoothedBars[i] * maxHalfH;
                if (h < 1) continue;
                const x = padX + i * stepX;
                ctx.beginPath();
                ctx.moveTo(x, midY - h);
                ctx.lineTo(x, midY + h);
                ctx.stroke();
            }
            ctx.restore();
        }

        if (isListening || isSpeakingAudio || hasActiveEnergy) {
            waveFrameId = window.requestAnimationFrame(drawVoiceWaveform);
        } else {
            waveFrameId = 0;
        }
    };

    const ensureWaveLoop = () => {
        if (!waveFrameId && widget.classList.contains("is-voice-mode")) {
            waveFrameId = window.requestAnimationFrame(drawVoiceWaveform);
        }
    };

    const releaseMicrophone = () => {
        if (mediaStream) {
            mediaStream.getTracks().forEach((track) => track.stop());
            mediaStream = null;
        }
        if (audioContext) {
            audioContext.close().catch(() => {});
            audioContext = null;
        }
        analyserNode = null;
        freqData = null;
        timeData = null;
    };

    const closeVoicePopover = () => {
        if (voicePopover.hidden) return;
        widget.classList.remove("is-voice-open");
        micButton.setAttribute("aria-expanded", "false");
        window.clearTimeout(voiceCloseTimer);
        voiceCloseTimer = window.setTimeout(() => {
            voicePopover.hidden = true;
        }, 160);
    };

    const clearConnectingHint = () => {
        if (voiceHint?.dataset.i18n === "chatbot.mic_connecting") {
            setVoiceHint("", "");
        }
    };

    // ---------- Speech recognition wiring ----------
    const recognizer = window.AppChatVoice?.createRecognizer({
        onInterim: (preview) => {
            setVoiceTranscript(preview);
        },
        onFinal: (transcript) => {
            setVoiceTranscript(transcript);
            if (!transcript || !hasConfiguredModels()) return;
            void sendMessage(transcript, { fromVoice: true });
        },
        onError: (errCode) => {
            if (errCode === "not-allowed" || errCode === "service-not-allowed") {
                setVoiceHint("chatbot.voice_permission_denied", "Không có quyền truy cập micro — kiểm tra cài đặt trình duyệt.");
            } else if (errCode === "aborted") {
                clearConnectingHint();
            } else {
                setVoiceHint("chatbot.voice_no_speech", "Chưa nghe rõ giọng nói, hãy nhấn micro và thử lại.");
            }
        },
        onEnd: ({ aborted, hasTranscript }) => {
            listenAttemptId += 1;
            isListening = false;
            isSimulatedMic = false;
            releaseMicrophone();
            widget.classList.remove("is-listening");
            setMicLabelState(false);
            clearConnectingHint();
            if (!aborted && !hasTranscript && !isStreaming && !isSpeakingAudio) {
                if (!voiceHint.textContent) {
                    setVoiceHint("chatbot.voice_no_speech", "Chưa nghe rõ giọng nói, hãy nhấn micro và thử lại.");
                }
            }
            if (widget.classList.contains("is-voice-mode")) {
                ensureWaveLoop();
            }
        }
    }) || null;

    const stopListening = ({ abortRecognition = true } = {}) => {
        listenAttemptId += 1;
        window.clearTimeout(autoResumeTimer);
        if (abortRecognition) {
            recognizer?.abort();
        } else {
            recognizer?.stop();
        }
        isListening = false;
        isSimulatedMic = false;
        releaseMicrophone();
        widget.classList.remove("is-listening");
        setMicLabelState(false);
        clearConnectingHint();
        if (widget.classList.contains("is-voice-mode")) {
            ensureWaveLoop();
        }
    };

    const startListening = async () => {
        if (isListening || !hasConfiguredModels()) return;
        window.clearTimeout(autoResumeTimer);
        closeVoicePopover();

        if (!recognizer?.isSupported) {
            setVoiceHint("chatbot.voice_unsupported", "Trình duyệt không hỗ trợ nhận diện giọng nói — hãy chuyển sang nhập chữ.");
            return;
        }

        // Barge-in: stop active TTS or streaming generation before listening
        stopGeneration();
        speechController?.stop();

        const attemptId = ++listenAttemptId;
        isListening = true;
        isSimulatedMic = false;
        widget.classList.add("is-listening");
        setMicLabelState(true);
        setVoiceTranscript("");
        setVoiceHint("chatbot.mic_connecting", "Đang kết nối micro...");
        ensureWaveLoop();

        const startedRec = recognizer.start(voiceRecognitionLang);
        if (!startedRec) {
            stopListening({ abortRecognition: true });
            return;
        }

        try {
            if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                throw new Error("Microphone API not supported");
            }
            const stream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true
                }
            });

            if (attemptId !== listenAttemptId || !isListening || !widget.classList.contains("is-voice-mode")) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }

            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            const ctx = new AudioCtx();
            if (ctx.state === "suspended") {
                await ctx.resume();
            }

            if (attemptId !== listenAttemptId || !isListening || !widget.classList.contains("is-voice-mode")) {
                stream.getTracks().forEach((track) => track.stop());
                ctx.close().catch(() => {});
                return;
            }

            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.78;
            source.connect(analyser);

            mediaStream = stream;
            audioContext = ctx;
            analyserNode = analyser;
            freqData = new Uint8Array(analyser.frequencyBinCount);
            timeData = new Uint8Array(analyser.fftSize);
            setVoiceHint("chatbot.mic_live", "Micro đang thu âm thanh trực tiếp");
        } catch {
            if (attemptId !== listenAttemptId || !isListening) return;
            isSimulatedMic = true;
            setVoiceHint("chatbot.mic_simulated", "Không truy cập được micro — đang mô phỏng sóng âm");
        }
    };

    const setTextMode = (focusInput = true) => {
        stopListening({ abortRecognition: true });
        stopWaveLoop();
        smoothedBars.fill(0);
        closeVoicePopover();
        setVoiceTranscript("");
        setVoiceHint("", "");
        widget.classList.remove("is-voice-mode");
        if (focusInput && !messageInput.disabled) messageInput.focus();
    };

    // ---------- Streaming & Stop controls ----------
    const setStreamingState = (streaming) => {
        isStreaming = streaming;
        widget.classList.toggle("is-streaming", streaming);
        if (sendButton) sendButton.hidden = streaming;
        if (stopButton) stopButton.hidden = !streaming;
        messageInput.readOnly = streaming;
        if (modelSelect && hasConfiguredModels()) modelSelect.disabled = streaming;
        syncClearButton();
    };

    const stopGeneration = () => {
        window.clearTimeout(autoResumeTimer);
        if (activeAbortController) {
            activeAbortController.abort();
            activeAbortController = null;
        }
        if (activeRevealer) {
            activeRevealer.stop();
            activeRevealer = null;
        }
        if (activeStreamingTts) {
            activeStreamingTts.stop();
            activeStreamingTts = null;
        }
        speechController?.stop();
    };

    const findAlternativeModel = (currentProvider, currentModelId, { otherProviderOnly = false } = {}) => {
        const entries = window.AppApiKeys?.getEntries?.() || [];
        const currentKey = toModelKey(currentProvider, currentModelId);
        const pickFromEntries = (list) => {
            for (const entry of list) {
                if (!entry || !Array.isArray(entry.models)) continue;
                for (const model of entry.models) {
                    const candidateKey = toModelKey(entry.provider, model.id);
                    if (candidateKey === currentKey) continue;
                    if (failedModelKeys.has(candidateKey)) continue;
                    return {
                        provider: entry.provider,
                        modelId: model.id,
                        label: model.label || model.id
                    };
                }
            }
            return null;
        };

        if (!otherProviderOnly) {
            const sameProvider = entries.filter((entry) => entry.provider === currentProvider);
            const match = pickFromEntries(sameProvider);
            if (match) return match;
        }

        const otherProviders = entries.filter((entry) => entry.provider !== currentProvider);
        return pickFromEntries(otherProviders);
    };

    const formatErrorDiagnostic = (error, selected) => {
        if (!error) return "";
        const statusPart = error.status ? `HTTP ${error.status}` : (error.code || "error");
        const modelPart = error.modelId || selected?.modelId || "";
        const header = modelPart ? `${statusPart} · ${modelPart}` : statusPart;
        let detail = String(error.detail || error.message || "").trim();
        if (selected?.apiKey && detail.includes(selected.apiKey)) {
            detail = detail.replaceAll(selected.apiKey, "[REDACTED]");
        }
        if (detail.length > 500) {
            detail = `${detail.slice(0, 500)}…`;
        }
        return detail ? `${header}\n${detail}` : header;
    };

    const mapLlmError = (error) => {
        const code = error?.code || "provider_error";
        if (code === "invalid_key") {
            return {
                key: "chatbot.error_invalid_key",
                fallback: "API key không hợp lệ hoặc đã hết hạn. Vui lòng kiểm tra lại trong Cài đặt.",
                showSettingsShortcut: true
            };
        }
        if (code === "model_quota_zero") {
            return {
                key: "chatbot.error_model_quota_zero",
                fallback: "Model này không có hạn mức trên gói API hiện tại của bạn. Hãy thử chuyển sang model khác.",
                suggestAlternative: true,
                markModelFailed: true
            };
        }
        if (code === "billing_quota") {
            return {
                key: "chatbot.error_billing_quota",
                fallback: "Tài khoản API của nhà cung cấp đã hết hạn mức thanh toán (billing quota). Hãy kiểm tra gói hoặc chuyển sang nhà cung cấp khác.",
                suggestAlternative: true,
                otherProviderOnly: true,
                showSettingsShortcut: true
            };
        }
        if (code === "rate_limit") {
            if (error?.retryAfterSeconds) {
                return {
                    key: "chatbot.error_rate_limit_wait",
                    fallback: "Nhà cung cấp AI đang giới hạn tốc độ gọi. Hãy thử lại sau khoảng {seconds} giây hoặc chọn model khác.",
                    params: { seconds: error.retryAfterSeconds },
                    suggestAlternative: true,
                    markModelFailed: true
                };
            }
            return {
                key: "chatbot.error_rate_limit",
                fallback: "Nhà cung cấp AI đang giới hạn lượt gọi hoặc hết hạn mức. Vui lòng thử lại sau ít phút.",
                suggestAlternative: true,
                markModelFailed: true
            };
        }
        if (code === "model_unavailable") {
            return {
                key: "chatbot.error_model_unavailable",
                fallback: "Model đã chọn hiện không khả dụng. Hãy chọn model khác.",
                suggestAlternative: true,
                markModelFailed: true
            };
        }
        if (code === "safety_blocked") {
            return {
                key: "chatbot.error_safety_blocked",
                fallback: "Phản hồi bị bộ lọc an toàn chặn. Hãy diễn đạt lại câu hỏi theo hướng học tiếng Anh nhé."
            };
        }
        if (code === "network") {
            return {
                key: "chatbot.error_network",
                fallback: "Không kết nối được tới nhà cung cấp AI. Kiểm tra mạng rồi thử lại."
            };
        }
        return {
            key: "chatbot.error_generic",
            fallback: "Đã xảy ra lỗi khi gọi AI. Vui lòng thử lại."
        };
    };

    const scheduleVoiceAutoResume = () => {
        window.clearTimeout(autoResumeTimer);
        if (!realtimeVoiceStreamingEnabled
            || !widget.classList.contains("is-voice-mode")
            || backdrop.hidden
            || isListening
            || isStreaming) {
            return;
        }
        autoResumeTimer = window.setTimeout(() => {
            if (realtimeVoiceStreamingEnabled
                && widget.classList.contains("is-voice-mode")
                && !backdrop.hidden
                && !isListening
                && !isStreaming
                && !isSpeakingAudio) {
                void startListening();
            }
        }, 380);
    };

    const sendMessage = async (rawText, { fromVoice = false, isRetry = false } = {}) => {
        if (isStreaming) return;
        const selected = window.AppApiKeys?.getSelected();
        if (!selected) {
            syncApiKeysState();
            return;
        }

        const validation = window.AppChatPrompt
            ? window.AppChatPrompt.validateUserInput(rawText)
            : { ok: Boolean(String(rawText || "").trim()), text: String(rawText || "").trim() };

        if (!validation.ok) {
            if (validation.empty) return;
            if (bodyEl) {
                bodyEl.querySelector(".chat-welcome")?.remove();
                const refusalText = translateText(validation.reasonKey, validation.reasonFallback, validation.params);
                const refusalId = `guard-${Date.now()}`;
                const refusalBubble = createMessageBubble({ id: refusalId, role: "assistant", content: refusalText });
                bodyEl.append(refusalBubble);
                scrollToBottom();
                syncClearButton();
                if (fromVoice) {
                    setVoiceTranscript(refusalText);
                    void speechController?.speakText(refusalText, {
                        onFallback: (ttsError) => handleTtsFallback(ttsError, { fromVoice: true }),
                        onError: (ttsError) => handleTtsError(ttsError, { fromVoice: true })
                    });
                }
            }
            return;
        }

        const userText = validation.text;
        bodyEl?.querySelector(".chat-welcome")?.remove();

        if (!isRetry) {
            const userMsg = { id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, role: "user", content: userText };
            history.push(userMsg);
            if (history.length > MAX_STORED_MESSAGES) history = history.slice(-MAX_STORED_MESSAGES);
            saveHistory();
            bodyEl?.append(createMessageBubble(userMsg));
            scrollToBottom();
        }

        const botMsgId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const botBubble = createMessageBubble({ id: botMsgId, role: "assistant", content: "", streaming: true });
        const botContentEl = botBubble.querySelector(".chat-msg__content");
        bodyEl?.append(botBubble);
        scrollToBottom();

        const abortController = new AbortController();
        activeAbortController = abortController;
        setStreamingState(true);

        if (fromVoice) {
            setVoiceHint("chatbot.voice_thinking", "Foxy đang chuẩn bị câu trả lời...");
        }

        const windowSize = window.AppChatPrompt?.MAX_CONTEXT_MESSAGES || 16;
        const contextMessages = history.slice(-windowSize).map((m) => ({ role: m.role, content: m.content }));
        const systemPrompt = window.AppChatPrompt
            ? window.AppChatPrompt.buildSystemPrompt({ mode: fromVoice ? "voice" : "text" })
            : "You are Foxy, a helpful English learning tutor for Wordfox.";

        let accumulated = "";
        const revealer = createProgressiveRevealer({
            bubble: botBubble,
            contentEl: botContentEl,
            onUpdate: (visible) => {
                if (fromVoice && visible) {
                    setVoiceTranscript(window.AppChatVoice?.stripMarkdownForSpeech(visible) || visible);
                }
            }
        });
        activeRevealer = revealer;

        let streamTts = null;
        let streamTtsHadError = false;
        let shouldAutoResumeVoice = false;
        if (fromVoice && realtimeVoiceStreamingEnabled && speechController) {
            streamTts = speechController.startStreamingSession({
                onStart: () => {
                    speakingMessageId = botMsgId;
                    setVoiceHint("chatbot.voice_tap_interrupt", "Nhấn micro để ngắt và nói tiếp");
                },
                onFallback: (ttsError) => {
                    handleTtsFallback(ttsError, { fromVoice: true });
                },
                onError: (ttsError) => {
                    streamTtsHadError = true;
                    if (speakingMessageId === botMsgId) speakingMessageId = null;
                    handleTtsError(ttsError, { fromVoice: true });
                },
                onEnd: () => {
                    if (speakingMessageId === botMsgId) speakingMessageId = null;
                    if (!streamTtsHadError && !isListening && widget.classList.contains("is-voice-mode")) {
                        setVoiceHint("", "");
                    }
                }
            });
            activeStreamingTts = streamTts;
        }

        try {
            const result = await window.AppChatLlm.streamReply({
                provider: selected.provider,
                modelId: selected.modelId,
                apiKey: selected.apiKey,
                systemPrompt,
                messages: contextMessages,
                signal: abortController.signal,
                onToken: (delta) => {
                    accumulated += delta;
                    revealer.push(accumulated);
                    streamTts?.pushDelta(delta);
                }
            });

            const finalText = (result.text || accumulated).trim();

            if (result.aborted) {
                const revealedPartial = revealer.stop().trim();
                const keptText = revealedPartial || finalText;
                streamTts?.stop();
                if (keptText) {
                    failedModelKeys.delete(toModelKey(selected.provider, selected.modelId));
                    renderMarkdownInto(botContentEl, keptText);
                    attachBotActions(botBubble, botMsgId, keptText);
                    history.push({ id: botMsgId, role: "assistant", content: keptText });
                    saveHistory();
                } else {
                    botBubble.remove();
                }
                if (fromVoice) setVoiceHint("chatbot.stopped", "Đã dừng phản hồi.");
                return;
            }

            if (!finalText) {
                revealer.stop();
                botBubble.remove();
                streamTts?.stop();
                const errInfo = mapLlmError({ code: "provider_error" });
                bodyEl?.append(createErrorBubble(errInfo.key, errInfo.fallback, {
                    onRetry: () => void sendMessage(userText, { fromVoice, isRetry: true })
                }));
                scrollToBottom();
                return;
            }

            failedModelKeys.delete(toModelKey(selected.provider, selected.modelId));
            const revealedText = await revealer.waitUntilFinished(finalText);
            const stoppedDuringReveal = abortController.signal.aborted;
            const committedText = (stoppedDuringReveal ? (revealedText.trim() || finalText) : finalText).trim();

            renderMarkdownInto(botContentEl, committedText);
            attachBotActions(botBubble, botMsgId, committedText);
            history.push({ id: botMsgId, role: "assistant", content: committedText });
            if (history.length > MAX_STORED_MESSAGES) history = history.slice(-MAX_STORED_MESSAGES);
            saveHistory();
            if (isNearBottom()) scrollToBottom();

            if (stoppedDuringReveal) {
                streamTts?.stop();
                if (fromVoice) setVoiceHint("chatbot.stopped", "Đã dừng phản hồi.");
                return;
            }

            if (fromVoice) {
                const spokenPreview = window.AppChatVoice?.stripMarkdownForSpeech(committedText) || committedText;
                setVoiceTranscript(spokenPreview);
                if (streamTts) {
                    const playedOk = await streamTts.finish();
                    if (playedOk && !streamTtsHadError && !abortController.signal.aborted) {
                        shouldAutoResumeVoice = true;
                    }
                } else if (speechController) {
                    let singleTtsHadError = false;
                    setVoiceHint("chatbot.voice_speaking", "Foxy đang đọc phản hồi...");
                    speakingMessageId = botMsgId;
                    syncMessageSpeakButtons();
                    await speechController.speakText(committedText, {
                        onStart: () => {
                            speakingMessageId = botMsgId;
                            syncMessageSpeakButtons();
                        },
                        onFallback: (ttsError) => {
                            handleTtsFallback(ttsError, { fromVoice: true });
                        },
                        onError: (ttsError) => {
                            singleTtsHadError = true;
                            if (speakingMessageId === botMsgId) {
                                speakingMessageId = null;
                                syncMessageSpeakButtons();
                            }
                            handleTtsError(ttsError, { fromVoice: true });
                        },
                        onEnd: () => {
                            if (speakingMessageId === botMsgId) {
                                speakingMessageId = null;
                                syncMessageSpeakButtons();
                            }
                            if (!singleTtsHadError && !isListening && widget.classList.contains("is-voice-mode")) {
                                setVoiceHint("", "");
                            }
                        }
                    });
                }
            }
        } catch (error) {
            revealer.stop();
            botBubble.remove();
            streamTts?.stop();
            const errInfo = mapLlmError(error);
            if (errInfo.markModelFailed) {
                failedModelKeys.add(toModelKey(selected.provider, selected.modelId));
            }
            const alternativeModel = errInfo.suggestAlternative
                ? findAlternativeModel(selected.provider, selected.modelId, {
                    otherProviderOnly: Boolean(errInfo.otherProviderOnly)
                })
                : null;
            bodyEl?.append(createErrorBubble(errInfo.key, errInfo.fallback, {
                params: errInfo.params || null,
                alternativeModel,
                onTryAlternative: alternativeModel
                    ? (alt) => {
                        window.AppApiKeys?.setSelectedModel?.(alt.provider, alt.modelId);
                        syncApiKeysState();
                        void sendMessage(userText, { fromVoice, isRetry: true });
                    }
                    : null,
                rawDetail: formatErrorDiagnostic(error, selected),
                showSettingsShortcut: errInfo.showSettingsShortcut,
                onRetry: () => void sendMessage(userText, { fromVoice, isRetry: true })
            }));
            scrollToBottom();
            if (fromVoice) {
                setVoiceHint(
                    errInfo.key,
                    errInfo.fallback,
                    errInfo.params ? translateText(errInfo.key, errInfo.fallback, errInfo.params) : null
                );
            }
        } finally {
            if (activeAbortController === abortController) activeAbortController = null;
            if (activeRevealer === revealer) activeRevealer = null;
            if (activeStreamingTts === streamTts) activeStreamingTts = null;
            setStreamingState(false);
            if (shouldAutoResumeVoice) {
                scheduleVoiceAutoResume();
            } else if (!fromVoice && !backdrop.hidden && !messageInput.disabled) {
                messageInput.focus();
            }
        }
    };

    // ---------- API key & model select sync ----------
    const hasConfiguredModels = () => {
        const snapshot = window.AppApiKeys?.getState();
        return Boolean(snapshot?.entries?.some((entry) => entry.models.length > 0));
    };

    const syncApiKeysState = () => {
        const snapshot = window.AppApiKeys?.getState() || {
            entries: [],
            selectedProvider: "",
            selectedModel: ""
        };
        const entriesKeySignature = snapshot.entries.map((entry) => `${entry.provider}:${entry.apiKey}`).join("|");
        if (entriesKeySignature !== lastEntriesKeySignature) {
            failedModelKeys.clear();
            lastEntriesKeySignature = entriesKeySignature;
        }
        const entriesWithModels = snapshot.entries.filter((entry) => entry.models.length > 0);
        const hasModels = entriesWithModels.length > 0;

        widget.classList.toggle("is-missing-key", !hasModels);
        if (missingKeyBox) missingKeyBox.hidden = hasModels;

        messageInput.disabled = !hasModels;
        if (sendButton) sendButton.disabled = !hasModels;
        micButton.disabled = !hasModels;

        if (!hasModels && widget.classList.contains("is-voice-mode")) {
            setTextMode(false);
        }

        if (!modelSelect) return;
        modelSelect.replaceChildren();

        if (!hasModels) {
            modelSelect.disabled = true;
            const placeholderOpt = document.createElement("option");
            placeholderOpt.value = "";
            placeholderOpt.dataset.i18n = "chatbot.no_key_option";
            placeholderOpt.textContent = translateText("chatbot.no_key_option", "Chưa có key");
            modelSelect.append(placeholderOpt);
            return;
        }

        modelSelect.disabled = isStreaming;
        entriesWithModels.forEach((entry) => {
            const group = document.createElement("optgroup");
            group.label = providerNames[entry.provider] || entry.provider;
            entry.models.forEach((model) => {
                const opt = document.createElement("option");
                opt.value = `${entry.provider}${MODEL_VALUE_SEPARATOR}${model.id}`;
                opt.textContent = model.label;
                group.append(opt);
            });
            modelSelect.append(group);
        });

        const selectedValue = snapshot.selectedProvider && snapshot.selectedModel
            ? `${snapshot.selectedProvider}${MODEL_VALUE_SEPARATOR}${snapshot.selectedModel}`
            : "";
        if (selectedValue && Array.from(modelSelect.options).some((opt) => opt.value === selectedValue)) {
            modelSelect.value = selectedValue;
        } else if (modelSelect.options.length > 0) {
            modelSelect.selectedIndex = 0;
        }
    };

    const isSidebarActive = () => !isPageMode && desktopQuery.matches && preferredLayout === "sidebar";

    const saveSidebarOpenState = (open) => {
        if (isPageMode) return;
        try {
            window.sessionStorage.setItem(SIDEBAR_OPEN_STORAGE_KEY, open ? "1" : "0");
        } catch {
            // sessionStorage unavailable
        }
    };

    const syncLayoutState = () => {
        const sidebarActive = isSidebarActive();
        widget.classList.toggle("is-sidebar", sidebarActive);
        if (!isPageMode) {
            document.body.classList.toggle("has-chat-sidebar", sidebarActive && !backdrop.hidden);
        }
        if (dockButton) {
            const key = preferredLayout === "sidebar" ? "chatbot.undock_popup" : "chatbot.dock_sidebar";
            const fallback = preferredLayout === "sidebar" ? "Thu về cửa sổ nổi" : "Ghim thành thanh bên";
            const label = translateText(key, fallback);
            dockButton.setAttribute("aria-pressed", String(preferredLayout === "sidebar"));
            dockButton.setAttribute("data-i18n-aria-label", key);
            dockButton.setAttribute("data-i18n-title", key);
            dockButton.setAttribute("aria-label", label);
            dockButton.setAttribute("title", label);
        }
    };

    const openDialog = (focusClose = true) => {
        syncApiKeysState();
        if (history.length === 0) renderWelcome();
        window.clearTimeout(closeTimer);
        widget.classList.remove("is-closing");
        backdrop.hidden = false;
        syncLayoutState();
        if (preferredLayout === "sidebar") saveSidebarOpenState(true);
        window.requestAnimationFrame(() => {
            if (!backdrop.hidden) {
                widget.classList.add("is-open");
                scrollToBottom();
            }
        });
        if (focusClose) {
            const fallbackTarget = closeButton || messageInput;
            (hasConfiguredModels() && !messageInput.disabled ? messageInput : fallbackTarget)?.focus();
        }
    };

    const closeDialog = (restoreFocus = true) => {
        if (isPageMode || backdrop.hidden) return;
        stopGeneration();
        stopListening({ abortRecognition: true });
        stopWaveLoop();
        smoothedBars.fill(0);
        closeVoicePopover();

        saveSidebarOpenState(false);
        widget.classList.remove("is-open");
        widget.classList.add("is-closing");
        document.body.classList.remove("has-chat-sidebar");
        window.clearTimeout(closeTimer);
        closeTimer = window.setTimeout(() => {
            backdrop.hidden = true;
            widget.classList.remove("is-closing");
            if (restoreFocus) launcher?.focus();
        }, 220);
    };

    const clearChat = () => {
        if (isStreaming) stopGeneration();
        speechController?.stop();
        history = [];
        saveHistory();
        setVoiceTranscript("");
        setVoiceHint("", "");
        renderHistory();
        if (!messageInput.disabled) messageInput.focus();
    };

    // ---------- Event listeners ----------
    window.addEventListener("resize", () => {
        if (widget.classList.contains("is-voice-mode")) ensureWaveLoop();
    });

    new MutationObserver(() => {
        if (widget.classList.contains("is-voice-mode")) ensureWaveLoop();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    launcher?.addEventListener("click", () => openDialog(true));
    closeButton?.addEventListener("click", () => closeDialog(true));
    clearButton?.addEventListener("click", clearChat);
    stopButton?.addEventListener("click", () => stopGeneration());
    dockButton?.addEventListener("click", () => {
        preferredLayout = preferredLayout === "sidebar" ? "popup" : "sidebar";
        try {
            window.localStorage.setItem(LAYOUT_STORAGE_KEY, preferredLayout);
        } catch {
            // localStorage unavailable
        }
        saveSidebarOpenState(preferredLayout === "sidebar" && !backdrop.hidden);
        syncLayoutState();
        if (widget.classList.contains("is-voice-mode")) ensureWaveLoop();
    });

    const onViewportChange = () => {
        syncLayoutState();
        if (widget.classList.contains("is-voice-mode")) ensureWaveLoop();
    };
    if (typeof desktopQuery.addEventListener === "function") {
        desktopQuery.addEventListener("change", onViewportChange);
    } else if (typeof desktopQuery.addListener === "function") {
        desktopQuery.addListener(onViewportChange);
    }

    modelSelect?.addEventListener("change", () => {
        const value = modelSelect.value;
        const sepIdx = value.indexOf(MODEL_VALUE_SEPARATOR);
        if (sepIdx <= 0) return;
        const provider = value.slice(0, sepIdx);
        const modelId = value.slice(sepIdx + MODEL_VALUE_SEPARATOR.length);
        window.AppApiKeys?.setSelectedModel(provider, modelId);
    });

    openSettingsBtn?.addEventListener("click", () => {
        if (window.matchMedia("(max-width: 760px)").matches) {
            closeDialog(false);
        }
        window.AppApiKeys?.openSettings({ expandAccordion: true, focusAdd: true });
    });

    composer.addEventListener("submit", (event) => {
        event.preventDefault();
        if (!hasConfiguredModels() || isStreaming) return;
        const text = messageInput.value;
        if (!text.trim()) return;
        messageInput.value = "";
        void sendMessage(text, { fromVoice: false });
    });

    textModeTrigger.addEventListener("click", () => setTextMode(true));

    micButton.addEventListener("click", () => {
        if (!hasConfiguredModels()) return;
        if (!widget.classList.contains("is-voice-mode")) {
            widget.classList.add("is-voice-mode");
            setMicLabelState(false);
            ensureWaveLoop();

            window.clearTimeout(voiceCloseTimer);
            voicePopover.hidden = false;
            micButton.setAttribute("aria-expanded", "true");
            window.requestAnimationFrame(() => {
                if (!voicePopover.hidden) widget.classList.add("is-voice-open");
            });
            return;
        }

        if (isListening) {
            stopListening({ abortRecognition: false });
        } else {
            void startListening();
        }
    });

    voiceSwitch.addEventListener("click", () => {
        realtimeVoiceStreamingEnabled = !realtimeVoiceStreamingEnabled;
        voiceSwitch.setAttribute("aria-checked", String(realtimeVoiceStreamingEnabled));
        if (!realtimeVoiceStreamingEnabled) {
            window.clearTimeout(autoResumeTimer);
        }
    });

    voiceLangButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
            const lang = btn.dataset.voiceLang;
            if (!lang) return;
            voiceRecognitionLang = lang;
            voiceLangButtons.forEach((other) => {
                other.setAttribute("aria-pressed", String(other === btn));
            });
        });
    });

    backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) closeDialog(true);
    });

    voiceSwitch.setAttribute("aria-checked", String(realtimeVoiceStreamingEnabled));
    history = loadHistory();
    renderHistory();
    syncApiKeysState();
    syncLayoutState();

    if (isPageMode) {
        backdrop.hidden = false;
        widget.classList.add("is-open");
        scrollToBottom();
    } else if (desktopQuery.matches && preferredLayout === "sidebar") {
        let shouldRestoreOpen = false;
        try {
            shouldRestoreOpen = window.sessionStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY) === "1";
        } catch {
            shouldRestoreOpen = false;
        }
        if (shouldRestoreOpen) {
            openDialog(false);
        }
    }

    window.addEventListener("app:apikeyschange", syncApiKeysState);
    window.addEventListener("app:languagechange", () => {
        syncApiKeysState();
        syncLayoutState();
        syncMessageSpeakButtons();
        if (history.length === 0) renderWelcome();
    });

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || backdrop.hidden) return;
        if (document.querySelector("[data-api-key-confirm-dialog][open]")) return;
        if (document.querySelector("[data-preferences-menu][open]")) return;
        if (isListening) {
            stopListening({ abortRecognition: true });
            micButton.focus();
            return;
        }
        if (isStreaming || isSpeakingAudio) {
            stopGeneration();
            return;
        }
        if (!voicePopover.hidden) {
            closeVoicePopover();
            micButton.focus();
            return;
        }
        if (!isPageMode) {
            closeDialog(true);
        }
    });

    document.addEventListener("click", (event) => {
        const path = typeof event.composedPath === "function" ? event.composedPath() : [];
        const isInside = (el) => Boolean(el && (el.contains(event.target) || path.includes(el)));

        if (!voicePopover.hidden && !isInside(voicePopover) && !isInside(micButton)) {
            closeVoicePopover();
        }

        if (!isPageMode
            && !isSidebarActive()
            && !backdrop.hidden
            && desktopQuery.matches
            && !isInside(dialog)
            && !isInside(launcher)
            && !event.target.closest("[data-preferences-menu], [data-theme-toggle], [data-language-toggle], [data-api-key-confirm-dialog]")) {
            closeDialog(true);
        }
    });
})();
