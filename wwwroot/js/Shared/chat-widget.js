(() => {
    const widget = document.querySelector(".chat-widget");
    if (!widget) return;

    const launcher = widget.querySelector(".chat-widget__launcher");
    const backdrop = widget.querySelector(".chat-widget__backdrop");
    const dialog = widget.querySelector(".chat-widget__dialog");
    const bodyEl = widget.querySelector(".chat-widget__body");
    const closeButton = widget.querySelector(".chat-widget__close");
    const composer = widget.querySelector(".chat-widget__composer");
    const messageInput = widget.querySelector(".chat-widget__message-input");
    const textModeTrigger = widget.querySelector(".chat-widget__text-mode-trigger");
    const micButton = widget.querySelector(".chat-widget__mic");
    const micLabel = widget.querySelector(".chat-widget__mic-label");
    const voiceCanvas = widget.querySelector(".chat-widget__voice-canvas");
    const voiceHint = widget.querySelector(".chat-widget__voice-hint");
    const voicePopover = widget.querySelector(".chat-widget__voice-popover");
    const voiceSwitch = widget.querySelector(".chat-widget__voice-switch");
    const settingsTrigger = widget.querySelector(".chat-widget__settings-trigger");
    const settings = widget.querySelector(".chat-widget__settings");
    const settingsClose = widget.querySelector(".chat-widget__settings-close");
    const setupForm = widget.querySelector(".chat-widget__setup-form");
    const providerSelect = widget.querySelector("#chat-widget-provider");
    const apiKeyInput = widget.querySelector("#chat-widget-api-key");
    const confirmButton = widget.querySelector(".chat-widget__confirm");
    const status = widget.querySelector(".chat-widget__status");
    const modelPicker = widget.querySelector(".chat-widget__model-picker");
    const modelSearch = widget.querySelector(".chat-widget__model-search");
    const modelCards = widget.querySelector(".chat-widget__model-cards");
    const modelsEmpty = widget.querySelector(".chat-widget__models-empty");

    let closeTimer;
    let settingsCloseTimer;
    let voiceCloseTimer;
    let configuredApiKey = "";
    let configuredProvider = "";
    let selectedModel = "";
    let availableModels = [];
    let realtimeVoiceStreamingEnabled = false;

    const providers = {
        openai: { id: "openai", name: "OpenAI" },
        gemini: { id: "gemini", name: "Google Gemini" },
        anthropic: { id: "anthropic", name: "Anthropic" }
    };
    const popularModelPrefixes = {
        openai: [
            "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna",
            "gpt-5.5", "gpt-5.4", "gpt-5.3", "gpt-5.2", "gpt-5.1",
            "gpt-5", "gpt-4.1", "gpt-4o", "o4-mini", "o3"
        ],
        gemini: [
            "gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-argon",
            "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite",
            "gemini-2.5-pro", "gemini-2.5-flash"
        ],
        anthropic: [
            "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5",
            "claude-opus-5", "claude-sonnet-5", "claude-haiku-5",
            "claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5"
        ]
    };

    // Trạng thái thu âm micro và vẽ sóng âm thanh đối xứng trên dưới
    const MIC_IDLE_FALLBACK = "Nhấn để nghe";
    const MIC_LISTENING_FALLBACK = "Đang nghe ...";
    const WAVE_BAR_COUNT = 44;
    const smoothedBars = new Float32Array(WAVE_BAR_COUNT);
    let isListening = false;
    let isSimulatedMic = false;
    let audioContext = null;
    let mediaStream = null;
    let analyserNode = null;
    let freqData = null;
    let timeData = null;
    let waveFrameId = 0;

    const translateText = (key, fallback) => window.AppI18n?.t(key, fallback) || fallback;

    const setStatus = (key, fallback, state) => {
        status.dataset.state = state;
        status.dataset.i18n = key;
        status.textContent = translateText(key, fallback);
        window.AppI18n?.translate(status);
    };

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

    const setVoiceHint = (key, fallback) => {
        if (!voiceHint) return;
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
        const accentColor = styles.getPropertyValue("--surface-orange-deep").trim()
            || styles.getPropertyValue("--surface-orange").trim()
            || "#ff6b2c";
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
                    const binIndex = Math.min(
                        freqData.length - 1,
                        2 + Math.floor(distFromCenter * 26)
                    );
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
            }

            const smoothing = target > smoothedBars[i] ? 0.38 : 0.16;
            smoothedBars[i] += (target - smoothedBars[i]) * smoothing;
            if (smoothedBars[i] > 0.004) hasActiveEnergy = true;
        }

        // 1. Vẽ lằng ngang chuẩn ở giữa ô chat
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(padX, midY);
        ctx.lineTo(width - padX, midY);
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.strokeStyle = isListening ? accentColor : borderColor;
        ctx.globalAlpha = isListening ? 0.55 : 0.9;
        ctx.stroke();
        ctx.restore();

        // 2. Vẽ dải nền và các vạch sóng đối xứng trên dưới
        if (hasActiveEnergy) {
            const stepX = usableW / (WAVE_BAR_COUNT - 1);

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(padX, midY);
            for (let i = 0; i < WAVE_BAR_COUNT; i++) {
                const x = padX + i * stepX;
                const h = smoothedBars[i] * maxHalfH;
                ctx.lineTo(x, midY - h);
            }
            for (let i = WAVE_BAR_COUNT - 1; i >= 0; i--) {
                const x = padX + i * stepX;
                const h = smoothedBars[i] * maxHalfH;
                ctx.lineTo(x, midY + h);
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

        if (isListening || hasActiveEnergy) {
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

    const stopListening = () => {
        isListening = false;
        isSimulatedMic = false;
        releaseMicrophone();
        widget.classList.remove("is-listening");
        setMicLabelState(false);
        setVoiceHint("", "");
        if (widget.classList.contains("is-voice-mode")) {
            ensureWaveLoop();
        }
    };

    const startListening = async () => {
        if (isListening) return;
        closeVoicePopover();
        isListening = true;
        isSimulatedMic = false;
        widget.classList.add("is-listening");
        setMicLabelState(true);
        setVoiceHint("chatbot.mic_connecting", "Đang kết nối micro...");
        ensureWaveLoop();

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

            if (!isListening || !widget.classList.contains("is-voice-mode")) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }

            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            const ctx = new AudioCtx();
            if (ctx.state === "suspended") {
                await ctx.resume();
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
            if (!isListening) return;
            isSimulatedMic = true;
            setVoiceHint("chatbot.mic_simulated", "Không truy cập được micro — đang mô phỏng sóng âm");
        }
    };

    const closeSettings = (restoreFocus = true) => {
        if (settings.hidden) return;
        widget.classList.remove("is-settings-open");
        settingsTrigger.setAttribute("aria-expanded", "false");
        dialog.removeAttribute("aria-hidden");

        window.clearTimeout(settingsCloseTimer);
        settingsCloseTimer = window.setTimeout(() => {
            settings.hidden = true;
            if (restoreFocus && !backdrop.hidden) settingsTrigger.focus();
        }, 220);
    };

    const openDialog = (focusClose = true) => {
        window.clearTimeout(closeTimer);
        widget.classList.remove("is-closing");
        backdrop.hidden = false;
        window.requestAnimationFrame(() => {
            if (!backdrop.hidden) widget.classList.add("is-open");
        });
        if (focusClose) closeButton.focus();
    };

    const openSettings = () => {
        if (backdrop.hidden) openDialog(false);
        stopListening();
        closeVoicePopover();
        window.clearTimeout(settingsCloseTimer);
        settings.hidden = false;
        dialog.setAttribute("aria-hidden", "true");
        settingsTrigger.setAttribute("aria-expanded", "true");
        window.requestAnimationFrame(() => {
            if (!settings.hidden) widget.classList.add("is-settings-open");
        });
        apiKeyInput.focus();
    };

    const closeDialog = () => {
        if (backdrop.hidden) return;
        stopListening();
        stopWaveLoop();
        smoothedBars.fill(0);
        closeVoicePopover();
        if (!settings.hidden) {
            window.clearTimeout(settingsCloseTimer);
            settings.hidden = true;
            widget.classList.remove("is-settings-open");
            settingsTrigger.setAttribute("aria-expanded", "false");
            dialog.removeAttribute("aria-hidden");
        }

        widget.classList.remove("is-open");
        widget.classList.add("is-closing");
        window.clearTimeout(closeTimer);
        closeTimer = window.setTimeout(() => {
            backdrop.hidden = true;
            widget.classList.remove("is-closing");
            launcher.focus();
        }, 220);
    };

    const getPopularModels = (providerId, models) => {
        const excludedModelTypes = /agent|deep-research|image|imagen|embed|audio|speech|transcrib|tts|realtime|live|music|lyria|robot|computer|codex|cyber|moderation|fable|mythos|whisper|translate|video|search/i;
        const candidates = models.filter((model) => {
            const id = model.id.replace(/^models\//i, "").toLowerCase();
            return !excludedModelTypes.test(id);
        });
        const ranked = [];

        for (const prefix of popularModelPrefixes[providerId]) {
            const model = candidates.find((candidate) => {
                const id = candidate.id.replace(/^models\//i, "").toLowerCase();
                return id === prefix || id.startsWith(`${prefix}-`);
            });
            if (model && !ranked.some((item) => item.id === model.id)) ranked.push(model);
            if (ranked.length === 5) break;
        }
        return ranked;
    };

    const setTextMode = () => {
        stopListening();
        stopWaveLoop();
        smoothedBars.fill(0);
        closeVoicePopover();
        widget.classList.remove("is-voice-mode");
        messageInput.focus();
    };

    const renderModels = () => {
        const query = modelSearch.value.trim().toLocaleLowerCase();
        const filteredModels = availableModels.filter((model) =>
            `${model.label} ${model.id}`.toLocaleLowerCase().includes(query));

        modelCards.replaceChildren();
        filteredModels.forEach((model) => {
            const card = document.createElement("button");
            const name = document.createElement("span");
            const isSelected = model.id === selectedModel;

            card.className = "chat-widget__model-card";
            card.type = "button";
            card.setAttribute("role", "option");
            card.setAttribute("aria-selected", String(isSelected));
            name.className = "chat-widget__model-card-name";
            name.textContent = model.label;
            card.append(name);
            card.addEventListener("click", () => {
                selectedModel = model.id;
                renderModels();
            });
            modelCards.append(card);
        });
        modelsEmpty.hidden = filteredModels.length > 0;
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

    window.addEventListener("resize", () => {
        if (widget.classList.contains("is-voice-mode")) {
            ensureWaveLoop();
        }
    });

    new MutationObserver(() => {
        if (widget.classList.contains("is-voice-mode")) {
            ensureWaveLoop();
        }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    launcher.addEventListener("click", () => openDialog(true));
    closeButton.addEventListener("click", closeDialog);

    composer.addEventListener("submit", (event) => {
        event.preventDefault();
        const text = messageInput.value.trim();
        if (!text) return;
        if (bodyEl) {
            const userBubble = document.createElement("div");
            userBubble.className = "chat-msg chat-msg--user";
            userBubble.textContent = text;
            bodyEl.append(userBubble);
            bodyEl.scrollTop = bodyEl.scrollHeight;
        }
        messageInput.value = "";
    });

    textModeTrigger.addEventListener("click", setTextMode);

    micButton.addEventListener("click", () => {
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
            stopListening();
        } else {
            startListening();
        }
    });

    voiceSwitch.addEventListener("click", () => {
        realtimeVoiceStreamingEnabled = !realtimeVoiceStreamingEnabled;
        voiceSwitch.setAttribute("aria-checked", String(realtimeVoiceStreamingEnabled));
    });

    backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) closeDialog();
    });

    settingsTrigger.addEventListener("click", openSettings);
    settingsClose.addEventListener("click", () => closeSettings());
    providerSelect.addEventListener("change", () => {
        availableModels = [];
        selectedModel = "";
        modelPicker.hidden = true;
        modelCards.replaceChildren();
        modelSearch.value = "";
        status.textContent = "";
        delete status.dataset.state;
        delete status.dataset.i18n;
    });

    setupForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const apiKey = apiKeyInput.value.trim();
        const provider = providers[providerSelect.value];

        if (!provider) {
            setStatus("chatbot.key_check_failed", "Couldn't check API key", "error");
            providerSelect.focus();
            return;
        }

        confirmButton.disabled = true;
        status.dataset.state = "loading";
        delete status.dataset.i18n;
        status.textContent = `Đang xác minh API key và tải danh sách model từ ${provider.name}...`;

        try {
            const models = (await fetchModels(provider, apiKey))
                .filter((model) => model.id && model.label)
                .sort((left, right) => left.label.localeCompare(right.label));

            const providerChanged = configuredProvider && configuredProvider !== provider.id;
            configuredApiKey = apiKey;
            configuredProvider = provider.id;
            availableModels = getPopularModels(provider.id, models);
            if (providerChanged || !availableModels.some((model) => model.id === selectedModel)) {
                selectedModel = "";
            }

            apiKeyInput.value = "";
            modelPicker.hidden = false;
            renderModels();
            setStatus("chatbot.key_valid", "API key valid", "success");
        } catch (error) {
            if (error instanceof Error && error.name === "InvalidApiKeyError") {
                setStatus("chatbot.key_invalid", "Invalid API key", "error");
            } else {
                setStatus("chatbot.key_check_failed", "Couldn't check API key", "error");
            }
        } finally {
            confirmButton.disabled = false;
        }
    });

    modelSearch.addEventListener("input", renderModels);
    voiceSwitch.setAttribute("aria-checked", String(realtimeVoiceStreamingEnabled));

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || backdrop.hidden) return;
        if (isListening) {
            stopListening();
            micButton.focus();
            return;
        }
        if (!voicePopover.hidden) {
            closeVoicePopover();
            micButton.focus();
            return;
        }
        if (!settings.hidden) {
            closeSettings();
            return;
        }
        closeDialog();
    });

    document.addEventListener("click", (event) => {
        const path = typeof event.composedPath === "function" ? event.composedPath() : [];
        const isInside = (el) => Boolean(el && (el.contains(event.target) || path.includes(el)));

        if (!voicePopover.hidden && !isInside(voicePopover) && !isInside(micButton)) {
            closeVoicePopover();
        }

        if (!backdrop.hidden
            && window.matchMedia("(min-width: 761px)").matches
            && !isInside(dialog)
            && !isInside(settings)
            && !isInside(launcher)
            && !event.target.closest("[data-preferences-menu], [data-theme-toggle], [data-language-toggle]")) {
            closeDialog();
        }
    });
})();
