(() => {
    const GRADIUM_TTS_ENDPOINT = "/api/speaking/tts";
    const MAX_GRADIUM_CHUNK = 900;
    const STREAM_MIN_CHUNK = 70;
    const STREAM_TARGET_CHUNK = 180;

    const VIETNAMESE_DIACRITICS = /[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;

    let gradiumBackoffUntil = 0;
    let gradiumBackoffCode = "";

    const stripMarkdownForSpeech = (rawText) => {
        if (!rawText || typeof rawText !== "string") return "";
        return rawText
            .replace(/```[\s\S]*?```/g, " ")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
            .replace(/https?:\/\/\S+/g, "")
            .replace(/^#{1,6}\s+/gm, "")
            .replace(/^\s*[-*•+]\s+/gm, "")
            .replace(/^\s*\d+\.\s+/gm, "")
            .replace(/\*\*([^*]+)\*\*/g, "$1")
            .replace(/__([^_]+)__/g, "$1")
            .replace(/\*([^*]+)\*/g, "$1")
            .replace(/_([^_]+)_/g, "$1")
            .replace(/[|<>~]/g, " ")
            .replace(/\s+/g, " ")
            .trim();
    };

    const detectSpeechLang = (text, fallback = "en-US") => {
        if (VIETNAMESE_DIACRITICS.test(text)) return "vi-VN";
        return fallback;
    };

    const splitIntoChunks = (plainText, maxLen = MAX_GRADIUM_CHUNK) => {
        const text = stripMarkdownForSpeech(plainText);
        if (!text) return [];
        if (text.length <= maxLen) return [text];

        const chunks = [];
        let remaining = text;
        while (remaining.length > maxLen) {
            const slice = remaining.slice(0, maxLen);
            let cut = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "), slice.lastIndexOf("; "));
            if (cut < maxLen * 0.4) cut = slice.lastIndexOf(", ");
            if (cut < maxLen * 0.4) cut = slice.lastIndexOf(" ");
            if (cut <= 0) cut = maxLen;
            else cut += 1;
            chunks.push(remaining.slice(0, cut).trim());
            remaining = remaining.slice(cut).trim();
        }
        if (remaining) chunks.push(remaining);
        return chunks.filter(Boolean);
    };

    const fetchGradiumBlob = async (text) => {
        if (!window.AppApi?.postBlob) {
            return { blob: null, error: { code: "tts_unavailable", status: 0, message: "AppApi client unavailable." } };
        }
        if (Date.now() < gradiumBackoffUntil) {
            return {
                blob: null,
                error: {
                    code: gradiumBackoffCode || "tts_unavailable",
                    status: gradiumBackoffCode === "tts_rate_limited" ? 429 : 503,
                    message: "Gradium TTS temporarily backing off."
                }
            };
        }
        try {
            const blob = await window.AppApi.postBlob(GRADIUM_TTS_ENDPOINT, { text });
            if (blob && blob.size > 0) {
                return { blob, error: null };
            }
            return { blob: null, error: { code: "tts_upstream_error", status: 502, message: "Empty audio from Gradium." } };
        } catch (err) {
            const status = Number(err?.status) || 0;
            const serverCode = err?.body?.code;
            const code = serverCode
                || (status === 503 ? "tts_not_configured"
                    : status === 429 ? "tts_rate_limited"
                    : status >= 500 ? "tts_upstream_error"
                    : "tts_unavailable");

            if (code === "tts_rate_limited" || status === 429) {
                gradiumBackoffCode = "tts_rate_limited";
                gradiumBackoffUntil = Date.now() + 60_000;
            } else if (code === "tts_not_configured" || status === 503) {
                gradiumBackoffCode = "tts_not_configured";
                gradiumBackoffUntil = Date.now() + 15_000;
            }

            if (typeof console !== "undefined" && typeof console.warn === "function") {
                console.warn("[Wordfox Voice] Gradium TTS request failed:", {
                    endpoint: GRADIUM_TTS_ENDPOINT,
                    status,
                    code,
                    message: err?.message || ""
                });
            }

            return {
                blob: null,
                error: { code, status, message: err?.message || "Gradium TTS unavailable." }
            };
        }
    };

    const BROWSER_FALLBACK_CODES = new Set([
        "tts_rate_limited",
        "tts_not_configured",
        "tts_upstream_error",
        "tts_unavailable"
    ]);

    const shouldFallbackToBrowser = (error) => {
        if (!error) return true;
        const status = Number(error.status) || 0;
        if (error.code === "tts_playback_failed") return false;
        if (status === 400) return false;
        if (BROWSER_FALLBACK_CODES.has(error.code)) return true;
        return status === 429 || status === 503 || status === 502 || status >= 500 || status === 0;
    };

    const getBrowserSpeechSynthesis = () => {
        try {
            if (typeof window !== "undefined" && window.speechSynthesis && typeof window.SpeechSynthesisUtterance === "function") {
                return window.speechSynthesis;
            }
        } catch {
            // ignore
        }
        return null;
    };

    const pickBrowserVoice = (synth, lang) => {
        try {
            const voices = synth.getVoices?.() || [];
            if (!voices.length) return null;
            const lower = lang.toLowerCase();
            const prefix = lower.slice(0, 2);
            return voices.find((v) => String(v.lang || "").toLowerCase() === lower)
                || voices.find((v) => String(v.lang || "").toLowerCase().startsWith(prefix))
                || null;
        } catch {
            return null;
        }
    };

    const createSpeechController = () => {
        let activeGen = 0;
        let currentAudio = null;
        let currentAudioUrl = null;
        let currentUtterance = null;
        let cancelCurrentUtterance = null;
        let isSpeakingNow = false;
        let stateListeners = new Set();

        const emitSpeaking = (speaking) => {
            if (isSpeakingNow === speaking) return;
            isSpeakingNow = speaking;
            stateListeners.forEach((cb) => {
                try { cb(speaking); } catch { /* ignore */ }
            });
        };

        const cleanupAudio = () => {
            if (currentAudio) {
                try {
                    currentAudio.onended = null;
                    currentAudio.onerror = null;
                    currentAudio.pause();
                    currentAudio.src = "";
                } catch { /* ignore */ }
                currentAudio = null;
            }
            if (currentAudioUrl) {
                try { URL.revokeObjectURL(currentAudioUrl); } catch { /* ignore */ }
                currentAudioUrl = null;
            }
        };

        const cleanupBrowserSpeech = () => {
            if (!currentUtterance && !cancelCurrentUtterance) return;
            const resolver = cancelCurrentUtterance;
            cancelCurrentUtterance = null;
            if (currentUtterance) {
                currentUtterance.onstart = null;
                currentUtterance.onend = null;
                currentUtterance.onerror = null;
                currentUtterance = null;
            }
            try {
                getBrowserSpeechSynthesis()?.cancel?.();
            } catch { /* ignore */ }
            resolver?.();
        };

        const stop = () => {
            activeGen++;
            cleanupAudio();
            cleanupBrowserSpeech();
            emitSpeaking(false);
        };

        const speakWithBrowser = (text, gen, onFirstStart) => new Promise((resolve) => {
            const synth = getBrowserSpeechSynthesis();
            const cleaned = stripMarkdownForSpeech(text);
            if (!synth || !cleaned || gen !== activeGen) {
                resolve({ ok: false, supported: Boolean(synth) });
                return;
            }

            cleanupAudio();
            cleanupBrowserSpeech();

            let settled = false;
            const utterance = new window.SpeechSynthesisUtterance(cleaned);
            const lang = detectSpeechLang(cleaned, "en-US");
            utterance.lang = lang;
            const voice = pickBrowserVoice(synth, lang);
            if (voice) utterance.voice = voice;

            const finish = (ok) => {
                if (settled) return;
                settled = true;
                if (currentUtterance === utterance) {
                    currentUtterance.onstart = null;
                    currentUtterance.onend = null;
                    currentUtterance.onerror = null;
                    currentUtterance = null;
                    cancelCurrentUtterance = null;
                }
                resolve({ ok, supported: true });
            };

            utterance.onstart = () => {
                if (gen !== activeGen) {
                    finish(false);
                    return;
                }
                onFirstStart?.();
            };
            utterance.onend = () => finish(true);
            utterance.onerror = () => finish(false);

            currentUtterance = utterance;
            cancelCurrentUtterance = () => finish(false);
            try {
                synth.speak(utterance);
                // Some browsers do not fire onstart reliably; ensure UI state flips when speaking begins.
                if (gen === activeGen) onFirstStart?.();
            } catch {
                finish(false);
            }
        });

        const playBlob = (blob, gen) => new Promise((resolve) => {
            if (gen !== activeGen) {
                resolve(false);
                return;
            }
            cleanupAudio();
            cleanupBrowserSpeech();
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            currentAudio = audio;
            currentAudioUrl = url;

            const finish = (ok) => {
                if (currentAudio === audio) cleanupAudio();
                resolve(ok);
            };
            audio.onended = () => finish(true);
            audio.onerror = () => finish(false);
            const playPromise = audio.play();
            if (playPromise && typeof playPromise.catch === "function") {
                playPromise.catch(() => finish(false));
            }
        });

        const speakText = async (rawText, { onStart, onEnd, onError, onFallback } = {}) => {
            stop();
            const chunks = splitIntoChunks(rawText, MAX_GRADIUM_CHUNK);
            if (chunks.length === 0) {
                onEnd?.();
                return false;
            }

            const gen = activeGen;
            let started = false;
            let playedAny = false;
            let reportedError = false;

            const markStarted = () => {
                if (!started) {
                    started = true;
                    emitSpeaking(true);
                    onStart?.();
                }
            };

            try {
                for (let i = 0; i < chunks.length; i++) {
                    if (gen !== activeGen) break;
                    const chunk = chunks[i];
                    if (detectSpeechLang(chunk, "en-US") === "vi-VN") {
                        // Gradium does not support Vietnamese: use browser speechSynthesis directly without calling Gradium or triggering error fallback UI.
                        if (!getBrowserSpeechSynthesis()) {
                            if (!reportedError && gen === activeGen) {
                                reportedError = true;
                                onError?.({ code: "tts_browser_unsupported", status: 0, message: "Browser does not support Vietnamese speech synthesis." });
                            }
                            break;
                        }
                        const viResult = await speakWithBrowser(chunk, gen, markStarted);
                        if (viResult.ok) {
                            playedAny = true;
                        } else if (!reportedError && gen === activeGen) {
                            reportedError = true;
                            onError?.({ code: "tts_playback_failed", status: 0, message: "Browser speech playback failed." });
                            break;
                        }
                        continue;
                    }

                    const result = await fetchGradiumBlob(chunk);
                    if (gen !== activeGen) break;

                    if (result?.blob) {
                        markStarted();
                        const played = await playBlob(result.blob, gen);
                        if (played) {
                            playedAny = true;
                        } else if (!reportedError && gen === activeGen) {
                            reportedError = true;
                            onError?.({ code: "tts_playback_failed", status: 0, message: "Audio playback failed." });
                            break;
                        }
                        continue;
                    }

                    const err = result?.error || { code: "tts_unavailable", status: 0, message: "Gradium TTS unavailable." };
                    if (shouldFallbackToBrowser(err) && getBrowserSpeechSynthesis()) {
                        onFallback?.(err);
                        const remainingText = chunks.slice(i).join(" ");
                        const fallbackResult = await speakWithBrowser(remainingText, gen, markStarted);
                        if (fallbackResult.ok) {
                            playedAny = true;
                        } else if (!reportedError && gen === activeGen) {
                            reportedError = true;
                            onError?.(err);
                        }
                        break;
                    }

                    if (!reportedError && gen === activeGen) {
                        reportedError = true;
                        onError?.(err);
                    }
                    break;
                }
            } finally {
                if (gen === activeGen) {
                    emitSpeaking(false);
                }
                onEnd?.();
            }
            return playedAny;
        };

        // Gradium TTS is always tried first; if it hits 429/503/502/network errors, switch this reply to browser speechSynthesis.
        const startStreamingSession = ({ onStart, onEnd, onError, onFallback } = {}) => {
            stop();
            const gen = activeGen;
            let textBuffer = "";
            const queue = [];
            let finishedInput = false;
            let startedPlayback = false;
            let hadError = false;
            let usingBrowserFallback = false;
            let fallbackNotified = false;
            let draining = false;
            let endCalled = false;
            let doneResolvers = [];

            const emitEnd = () => {
                if (endCalled) return;
                endCalled = true;
                onEnd?.();
            };

            const resolveDone = () => {
                const list = doneResolvers;
                doneResolvers = [];
                list.forEach((r) => r(!hadError));
            };

            const markStarted = () => {
                if (!startedPlayback) {
                    startedPlayback = true;
                    emitSpeaking(true);
                    onStart?.();
                }
            };

            const enqueueChunk = (rawChunk) => {
                if (hadError || gen !== activeGen) return;
                const cleaned = stripMarkdownForSpeech(rawChunk);
                if (!cleaned) return;
                for (const sub of splitIntoChunks(cleaned, MAX_GRADIUM_CHUNK)) {
                    const isVietnamese = detectSpeechLang(sub, "en-US") === "vi-VN";
                    queue.push({
                        text: sub,
                        isVietnamese,
                        blobPromise: (isVietnamese || usingBrowserFallback) ? null : fetchGradiumBlob(sub)
                    });
                }
                void drain();
            };

            const drain = async () => {
                if (draining) return;
                draining = true;
                try {
                    while (queue.length > 0 && gen === activeGen && !hadError) {
                        const entry = queue.shift();
                        if (entry.isVietnamese) {
                            // Route Vietnamese sentences directly to browser voice without tripping Gradium fallback state.
                            if (!getBrowserSpeechSynthesis()) {
                                hadError = true;
                                queue.length = 0;
                                onError?.({ code: "tts_browser_unsupported", status: 0, message: "Browser does not support Vietnamese speech synthesis." });
                                break;
                            }
                            const viResult = await speakWithBrowser(entry.text, gen, markStarted);
                            if (!viResult.ok && gen === activeGen) {
                                hadError = true;
                                queue.length = 0;
                                onError?.({ code: "tts_playback_failed", status: 0, message: "Browser speech playback failed." });
                                break;
                            }
                            continue;
                        }

                        if (usingBrowserFallback) {
                            const fallbackResult = await speakWithBrowser(entry.text, gen, markStarted);
                            if (!fallbackResult.ok && gen === activeGen) {
                                hadError = true;
                                queue.length = 0;
                                onError?.({ code: "tts_playback_failed", status: 0, message: "Browser speech playback failed." });
                                break;
                            }
                            continue;
                        }

                        const result = await entry.blobPromise;
                        if (gen !== activeGen) break;
                        if (result?.blob) {
                            markStarted();
                            const played = await playBlob(result.blob, gen);
                            if (!played && gen === activeGen) {
                                hadError = true;
                                queue.length = 0;
                                onError?.({ code: "tts_playback_failed", status: 0, message: "Audio playback failed." });
                                break;
                            }
                            continue;
                        }

                        const err = result?.error || { code: "tts_unavailable", status: 0, message: "Gradium TTS unavailable." };
                        if (shouldFallbackToBrowser(err) && getBrowserSpeechSynthesis()) {
                            usingBrowserFallback = true;
                            if (!fallbackNotified) {
                                fallbackNotified = true;
                                onFallback?.(err);
                            }
                            const fallbackResult = await speakWithBrowser(entry.text, gen, markStarted);
                            if (!fallbackResult.ok && gen === activeGen) {
                                hadError = true;
                                queue.length = 0;
                                onError?.(err);
                                break;
                            }
                            continue;
                        }

                        hadError = true;
                        queue.length = 0;
                        onError?.(err);
                        break;
                    }
                } finally {
                    draining = false;
                    if (gen !== activeGen) {
                        resolveDone();
                        emitEnd();
                    } else if (queue.length > 0 && !hadError) {
                        void drain();
                    } else if (finishedInput || hadError) {
                        if (startedPlayback) emitSpeaking(false);
                        resolveDone();
                        emitEnd();
                    }
                }
            };

            const flushReadySentences = () => {
                while (textBuffer.length >= STREAM_MIN_CHUNK) {
                    const match = textBuffer.match(/^(.*?[.!?。！？\n])(?:\s+|$)([\s\S]*)$/);
                    if (match && match[1].trim().length >= 35) {
                        enqueueChunk(match[1]);
                        textBuffer = match[2] || "";
                        continue;
                    }
                    if (textBuffer.length >= STREAM_TARGET_CHUNK) {
                        const slice = textBuffer.slice(0, STREAM_TARGET_CHUNK);
                        const comma = slice.lastIndexOf(", ");
                        const space = slice.lastIndexOf(" ");
                        const cut = comma > 60 ? comma + 1 : (space > 60 ? space + 1 : STREAM_TARGET_CHUNK);
                        enqueueChunk(textBuffer.slice(0, cut));
                        textBuffer = textBuffer.slice(cut).trimStart();
                        continue;
                    }
                    break;
                }
            };

            return {
                pushDelta(delta) {
                    if (gen !== activeGen || finishedInput || typeof delta !== "string") return;
                    textBuffer += delta;
                    flushReadySentences();
                },
                finish() {
                    if (gen !== activeGen) return Promise.resolve(false);
                    finishedInput = true;
                    if (!hadError && textBuffer.trim()) {
                        enqueueChunk(textBuffer);
                        textBuffer = "";
                    }
                    if (!draining && queue.length === 0) {
                        if (startedPlayback) emitSpeaking(false);
                        emitEnd();
                        return Promise.resolve(!hadError);
                    }
                    return new Promise((resolve) => {
                        doneResolvers.push(resolve);
                        void drain();
                    });
                },
                stop() {
                    if (gen === activeGen) stop();
                    resolveDone();
                    emitEnd();
                }
            };
        };

        return {
            speakText,
            startStreamingSession,
            stop,
            isSpeaking: () => isSpeakingNow,
            onSpeakingChange: (cb) => {
                stateListeners.add(cb);
                return () => stateListeners.delete(cb);
            }
        };
    };

    const createRecognizer = ({ onInterim, onFinal, onError, onEnd } = {}) => {
        const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRec) {
            return {
                isSupported: false,
                start: () => false,
                stop: () => {},
                abort: () => {}
            };
        }

        let recognition = null;
        let finalTranscript = "";
        let latestInterim = "";
        let active = false;
        let aborted = false;

        const start = (lang = "en-US") => {
            abort();
            finalTranscript = "";
            latestInterim = "";
            aborted = false;
            active = true;

            try {
                const rec = new SpeechRec();
                rec.lang = lang;
                rec.continuous = false;
                rec.interimResults = true;
                rec.maxAlternatives = 1;

                rec.onresult = (event) => {
                    let interim = "";
                    for (let i = event.resultIndex; i < event.results.length; i++) {
                        const result = event.results[i];
                        const piece = result?.[0]?.transcript || "";
                        if (result.isFinal) {
                            finalTranscript = `${finalTranscript} ${piece}`.trim();
                        } else {
                            interim += piece;
                        }
                    }
                    latestInterim = interim.trim();
                    const preview = `${finalTranscript} ${latestInterim}`.trim();
                    if (preview) onInterim?.(preview);
                };

                rec.onerror = (event) => {
                    if (aborted) return;
                    onError?.(event?.error || "unknown");
                };

                rec.onend = () => {
                    if (recognition !== rec) return;
                    const wasAborted = aborted;
                    const transcript = (finalTranscript || latestInterim).trim();
                    active = false;
                    recognition = null;
                    if (!wasAborted && transcript) {
                        onFinal?.(transcript);
                    }
                    onEnd?.({ aborted: wasAborted, hasTranscript: Boolean(transcript) });
                };

                recognition = rec;
                rec.start();
                return true;
            } catch {
                active = false;
                recognition = null;
                onError?.("start-failed");
                return false;
            }
        };

        const stop = () => {
            if (!recognition || !active) return;
            try { recognition.stop(); } catch { /* ignore */ }
        };

        const abort = () => {
            aborted = true;
            active = false;
            if (!recognition) return;
            const rec = recognition;
            recognition = null;
            try { rec.abort(); } catch { /* ignore */ }
        };

        return {
            isSupported: true,
            start,
            stop,
            abort
        };
    };

    window.AppChatVoice = {
        GRADIUM_TTS_ENDPOINT,
        stripMarkdownForSpeech,
        detectSpeechLang,
        splitIntoChunks,
        shouldFallbackToBrowser,
        createSpeechController,
        createRecognizer
    };
})();
