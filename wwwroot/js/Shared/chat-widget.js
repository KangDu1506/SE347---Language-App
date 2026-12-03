(() => {
    const widget = document.querySelector(".chat-widget");
    if (!widget) return;

    const launcher = widget.querySelector(".chat-widget__launcher");
    const backdrop = widget.querySelector(".chat-widget__backdrop");
    const dialog = widget.querySelector(".chat-widget__dialog");
    const bodyEl = widget.querySelector(".chat-widget__body");
    const closeButton = widget.querySelector(".chat-widget__close");
    const modelSelect = widget.querySelector(".chat-widget__model-select");
    const missingKeyBox = widget.querySelector(".chat-widget__missing-key");
    const openSettingsBtn = widget.querySelector("[data-chat-open-settings]");
    const composer = widget.querySelector(".chat-widget__composer");
    const messageInput = widget.querySelector(".chat-widget__message-input");
    const sendButton = widget.querySelector(".chat-widget__send");
    const textModeTrigger = widget.querySelector(".chat-widget__text-mode-trigger");
    const micButton = widget.querySelector(".chat-widget__mic");
    const micLabel = widget.querySelector(".chat-widget__mic-label");
    const voiceCanvas = widget.querySelector(".chat-widget__voice-canvas");
    const voiceHint = widget.querySelector(".chat-widget__voice-hint");
    const voicePopover = widget.querySelector(".chat-widget__voice-popover");
    const voiceSwitch = widget.querySelector(".chat-widget__voice-switch");

    const MODEL_VALUE_SEPARATOR = "::";
    let closeTimer;
    let voiceCloseTimer;
    let realtimeVoiceStreamingEnabled = false;

    const providerNames = {
        openai: "OpenAI",
        gemini: "Google Gemini",
        anthropic: "Anthropic"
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

    const setTextMode = (focusInput = true) => {
        stopListening();
        stopWaveLoop();
        smoothedBars.fill(0);
        closeVoicePopover();
        widget.classList.remove("is-voice-mode");
        if (focusInput && !messageInput.disabled) messageInput.focus();
    };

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

        modelSelect.disabled = false;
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

    const openDialog = (focusClose = true) => {
        syncApiKeysState();
        window.clearTimeout(closeTimer);
        widget.classList.remove("is-closing");
        backdrop.hidden = false;
        window.requestAnimationFrame(() => {
            if (!backdrop.hidden) widget.classList.add("is-open");
        });
        if (focusClose) closeButton.focus();
    };

    const closeDialog = (restoreFocus = true) => {
        if (backdrop.hidden) return;
        stopListening();
        stopWaveLoop();
        smoothedBars.fill(0);
        closeVoicePopover();

        widget.classList.remove("is-open");
        widget.classList.add("is-closing");
        window.clearTimeout(closeTimer);
        closeTimer = window.setTimeout(() => {
            backdrop.hidden = true;
            widget.classList.remove("is-closing");
            if (restoreFocus) launcher.focus();
        }, 220);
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
    closeButton.addEventListener("click", () => closeDialog(true));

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
        if (!hasConfiguredModels()) return;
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
        if (event.target === backdrop) closeDialog(true);
    });

    voiceSwitch.setAttribute("aria-checked", String(realtimeVoiceStreamingEnabled));
    window.addEventListener("app:apikeyschange", syncApiKeysState);
    window.addEventListener("app:languagechange", syncApiKeysState);
    syncApiKeysState();

    document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || backdrop.hidden) return;
        if (document.querySelector("[data-api-key-confirm-dialog][open]")) return;
        if (document.querySelector("[data-preferences-menu][open]")) return;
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
        closeDialog(true);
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
            && !isInside(launcher)
            && !event.target.closest("[data-preferences-menu], [data-theme-toggle], [data-language-toggle], [data-api-key-confirm-dialog]")) {
            closeDialog(true);
        }
    });
})();
