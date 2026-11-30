(() => {
    const widget = document.querySelector(".chat-widget");
    if (!widget) return;

    const launcher = widget.querySelector(".chat-widget__launcher");
    const backdrop = widget.querySelector(".chat-widget__backdrop");
    const dialog = widget.querySelector(".chat-widget__dialog");
    const closeButton = widget.querySelector(".chat-widget__close");
    const composer = widget.querySelector(".chat-widget__composer");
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
    const modelSelect = widget.querySelector("#chat-widget-model");

    let closeTimer;
    let settingsCloseTimer;
    let voiceCloseTimer;
    let configuredApiKey = "";
    let configuredProvider = "";
    let selectedModel = "";
    let availableModels = [];
    let selectedVoiceMode = "input";
    const providers = {
        openai: { id: "openai", name: "OpenAI" },
        gemini: { id: "gemini", name: "Google Gemini" },
        anthropic: { id: "anthropic", name: "Anthropic" }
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
        voiceChoices.forEach((choice) => {
            const isSelected = choice.dataset.voiceMode === selectedVoiceMode;
            choice.classList.toggle("is-selected", isSelected);
            choice.setAttribute("aria-pressed", String(isSelected));
        });
        voiceSwitch.setAttribute("aria-checked", String(selectedVoiceMode === "streaming"));
        micButton.querySelector(".chat-widget__mic-label").textContent =
            selectedVoiceMode === "streaming" ? "Voice streaming" : "Voice input";
    };

    const readResponse = async (response, providerName, apiKey) => {
        let payload;
        try {
            payload = await response.json();
        } catch {
            if (!response.ok) {
                throw new Error(`${providerName} API returned HTTP ${response.status}.`);
            }
            throw new Error(`${providerName} API returned an unreadable response.`);
        }

        if (!response.ok) {
            const apiMessage = payload?.error?.message || payload?.message;
            const safeMessage = typeof apiMessage === "string"
                ? apiMessage.replaceAll(apiKey, "[redacted]")
                : `HTTP ${response.status}`;
            throw new Error(`${providerName} API: ${safeMessage}`);
        }
        return payload;
    };

    const fetchModels = async (provider, apiKey) => {
        let response;
        if (provider.id === "openai") {
            response = await fetch("https://api.openai.com/v1/models", {
                headers: { Authorization: `Bearer ${apiKey}` }
            });
            const payload = await readResponse(response, provider.name, apiKey);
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
            const payload = await readResponse(response, provider.name, apiKey);
            return (payload.data || []).map((model) => ({
                id: model.id,
                label: model.display_name ? `${model.display_name} (${model.id})` : model.id
            }));
        }

        response = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", {
            headers: { "x-goog-api-key": apiKey }
        });
        const payload = await readResponse(response, provider.name, apiKey);
        return (payload.models || [])
            .filter((model) => !Array.isArray(model.supportedGenerationMethods)
                || model.supportedGenerationMethods.includes("generateContent"))
            .map((model) => ({
                id: model.name,
                label: model.displayName ? `${model.displayName} (${model.name})` : model.name
            }));
    };

    const renderModels = () => {
        const query = modelSearch.value.trim().toLocaleLowerCase();
        const filteredModels = availableModels.filter((model) =>
            `${model.label} ${model.id}`.toLocaleLowerCase().includes(query));

        modelSelect.replaceChildren();
        filteredModels.forEach((model) => {
            const option = document.createElement("option");
            option.value = model.id;
            option.textContent = model.label;
            option.selected = model.id === selectedModel;
            modelSelect.append(option);
        });

        if (!filteredModels.some((model) => model.id === selectedModel)) {
            modelSelect.selectedIndex = -1;
        }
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
        selectVoiceMode(selectedVoiceMode === "streaming" ? "input" : "streaming");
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
        modelSearch.value = "";
        status.textContent = "";
        delete status.dataset.state;
    });

    setupForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const apiKey = apiKeyInput.value.trim();
        const provider = providers[providerSelect.value];

        if (!provider) {
            status.dataset.state = "error";
            status.textContent = "Vui lòng chọn hãng cung cấp API.";
            providerSelect.focus();
            return;
        }

        confirmButton.disabled = true;
        status.dataset.state = "loading";
        status.textContent = `Đang xác minh API key và tải danh sách model từ ${provider.name}...`;

        try {
            const models = (await fetchModels(provider, apiKey))
                .filter((model) => model.id && model.label)
                .sort((left, right) => left.label.localeCompare(right.label));
            if (models.length === 0) {
                throw new Error(`${provider.name} không trả về model khả dụng cho chatbot.`);
            }

            const providerChanged = configuredProvider && configuredProvider !== provider.id;
            configuredApiKey = apiKey;
            configuredProvider = provider.id;
            availableModels = models;
            if (providerChanged || !availableModels.some((model) => model.id === selectedModel)) {
                selectedModel = "";
            }

            apiKeyInput.value = "";
            modelPicker.hidden = false;
            renderModels();
            status.dataset.state = "success";
            status.textContent = `${provider.name}: đã tải ${availableModels.length} model. Key chỉ được giữ trong phiên trang này.`;
        } catch (error) {
            status.dataset.state = "error";
            status.textContent = error instanceof Error
                ? error.message
                : "Không thể xác minh API key hoặc tải danh sách model.";
        } finally {
            confirmButton.disabled = false;
        }
    });

    modelSearch.addEventListener("input", renderModels);
    modelSelect.addEventListener("change", () => {
        selectedModel = modelSelect.value;
        status.dataset.state = "success";
        status.textContent = `${configuredProvider}: đã chọn model ${selectedModel}.`;
    });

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
