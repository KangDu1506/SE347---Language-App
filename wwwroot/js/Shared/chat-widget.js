(() => {
    const widget = document.querySelector(".chat-widget");
    if (!widget) return;

    const launcher = widget.querySelector(".chat-widget__launcher");
    const backdrop = widget.querySelector(".chat-widget__backdrop");
    const dialog = widget.querySelector(".chat-widget__dialog");
    const closeButton = widget.querySelector(".chat-widget__close");
    const composer = widget.querySelector(".chat-widget__composer");
    const messageInput = widget.querySelector(".chat-widget__message-input");
    const textModeTrigger = widget.querySelector(".chat-widget__text-mode-trigger");
    const micButton = widget.querySelector(".chat-widget__mic");
    const voicePopover = widget.querySelector(".chat-widget__voice-popover");
    const voiceSwitch = widget.querySelector(".chat-widget__voice-switch");
    const voiceChoices = [...widget.querySelectorAll("[data-voice-mode]")];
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
    let selectedVoiceMode = "input";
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

    const setStatus = (key, fallback, state) => {
        status.dataset.state = state;
        status.dataset.i18n = key;
        status.textContent = fallback;
        window.AppI18n?.translate(status);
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

    const closeDialog = () => {
        if (backdrop.hidden) return;
        closeVoicePopover();
        if (!settings.hidden) {
            window.clearTimeout(settingsCloseTimer);
            settings.hidden = true;
            widget.classList.remove("is-settings-open");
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

    const closeVoicePopover = () => {
        if (voicePopover.hidden) return;
        widget.classList.remove("is-voice-open");
        micButton.setAttribute("aria-expanded", "false");
        window.clearTimeout(voiceCloseTimer);
        voiceCloseTimer = window.setTimeout(() => {
            voicePopover.hidden = true;
        }, 160);
    };

    const selectVoiceMode = (mode) => {
        selectedVoiceMode = mode;
        widget.classList.add("is-voice-mode");
        voiceChoices.forEach((choice) => {
            const isSelected = choice.dataset.voiceMode === selectedVoiceMode;
            choice.classList.toggle("is-selected", isSelected);
            choice.setAttribute("aria-pressed", String(isSelected));
        });
        micButton.querySelector(".chat-widget__mic-label").textContent =
            selectedVoiceMode === "streaming" ? "Voice streaming" : "Voice input";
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
            const identifier = document.createElement("small");
            const isSelected = model.id === selectedModel;

            card.className = "chat-widget__model-card";
            card.type = "button";
            card.setAttribute("role", "option");
            card.setAttribute("aria-selected", String(isSelected));
            name.className = "chat-widget__model-card-name";
            name.textContent = model.label;
            identifier.className = "chat-widget__model-card-id";
            identifier.textContent = model.id;
            card.append(name, identifier);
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

    launcher.addEventListener("click", () => {
        window.clearTimeout(closeTimer);
        widget.classList.remove("is-closing");
        backdrop.hidden = false;
        window.requestAnimationFrame(() => {
            if (!backdrop.hidden) widget.classList.add("is-open");
        });
        closeButton.focus();
    });

    closeButton.addEventListener("click", closeDialog);
    composer.addEventListener("submit", (event) => event.preventDefault());
    textModeTrigger.addEventListener("click", setTextMode);
    micButton.addEventListener("click", () => {
        if (!voicePopover.hidden) {
            closeVoicePopover();
            return;
        }

        window.clearTimeout(voiceCloseTimer);
        voicePopover.hidden = false;
        micButton.setAttribute("aria-expanded", "true");
        window.requestAnimationFrame(() => {
            if (!voicePopover.hidden) widget.classList.add("is-voice-open");
        });
    });
    voiceChoices.forEach((choice) => {
        choice.addEventListener("click", () => selectVoiceMode(choice.dataset.voiceMode));
    });
    voiceSwitch.addEventListener("click", () => {
        realtimeVoiceStreamingEnabled = !realtimeVoiceStreamingEnabled;
        voiceSwitch.setAttribute("aria-checked", String(realtimeVoiceStreamingEnabled));
    });

    backdrop.addEventListener("click", (event) => {
        if (event.target === backdrop) closeDialog();
    });

    settingsTrigger.addEventListener("click", () => {
        closeVoicePopover();
        window.clearTimeout(settingsCloseTimer);
        settings.hidden = false;
        dialog.setAttribute("aria-hidden", "true");
        settingsTrigger.setAttribute("aria-expanded", "true");
        window.requestAnimationFrame(() => {
            if (!settings.hidden) widget.classList.add("is-settings-open");
        });
        apiKeyInput.focus();
    });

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
        if (voicePopover.hidden
            || voicePopover.contains(event.target)
            || micButton.contains(event.target)) return;
        closeVoicePopover();
    });
})();
