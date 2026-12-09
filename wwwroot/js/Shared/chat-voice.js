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

    const createSpeechController = () => {
        let activeGen = 0;
        let currentAudio = null;
        let currentAudioUrl = null;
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

        const stop = () => {
            activeGen++;
            cleanupAudio();
            emitSpeaking(false);
        };

        const playBlob = (blob, gen) => new Promise((resolve) => {
            if (gen !== activeGen) {
                resolve(false);
                return;
            }
            cleanupAudio();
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

        const speakText = async (rawText, { onStart, onEnd, onError } = {}) => {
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

            const entries = chunks.map((chunk) => ({
                text: chunk,
                blobPromise: fetchGradiumBlob(chunk)
            }));

            try {
                for (const entry of entries) {
                    if (gen !== activeGen) break;
                    const firstResult = await entry.blobPromise;
                    if (gen !== activeGen) break;

                    if (firstResult?.blob) {
                        if (!started) {
                            started = true;
                            emitSpeaking(true);
                            onStart?.();
                        }
                        const played = await playBlob(firstResult.blob, gen);
                        if (played) {
                            playedAny = true;
                        } else if (!reportedError && gen === activeGen) {
                            reportedError = true;
                            onError?.({ code: "tts_playback_failed", status: 0, message: "Audio playback failed." });
                            break;
                        }
                    } else {
                        if (!reportedError && gen === activeGen) {
                            reportedError = true;
                            onError?.(firstResult?.error || { code: "tts_unavailable", status: 0, message: "Gradium TTS unavailable." });
                        }
                        break;
                    }
                }
            } finally {
                if (gen === activeGen) {
                    emitSpeaking(false);
                }
                onEnd?.();
            }
            return playedAny;
        };

        // Incremental sentence-streaming Gradium TTS queue: starts synthesizing completed sentences while LLM streams
        const startStreamingSession = ({ onStart, onEnd, onError } = {}) => {
            stop();
            const gen = activeGen;
            let textBuffer = "";
            const queue = [];
            let finishedInput = false;
            let startedPlayback = false;
            let hadError = false;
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

            const enqueueChunk = (rawChunk) => {
                if (hadError || gen !== activeGen) return;
                const cleaned = stripMarkdownForSpeech(rawChunk);
                if (!cleaned) return;
                for (const sub of splitIntoChunks(cleaned, MAX_GRADIUM_CHUNK)) {
                    queue.push({
                        text: sub,
                        blobPromise: fetchGradiumBlob(sub)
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
                        const result = await entry.blobPromise;
                        if (gen !== activeGen) break;
                        if (result?.blob) {
                            if (!startedPlayback) {
                                startedPlayback = true;
                                emitSpeaking(true);
                                onStart?.();
                            }
                            const played = await playBlob(result.blob, gen);
                            if (!played && gen === activeGen) {
                                hadError = true;
                                queue.length = 0;
                                onError?.({ code: "tts_playback_failed", status: 0, message: "Audio playback failed." });
                                break;
                            }
                        } else {
                            hadError = true;
                            queue.length = 0;
                            onError?.(result?.error || { code: "tts_unavailable", status: 0, message: "Gradium TTS unavailable." });
                            break;
                        }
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
        createSpeechController,
        createRecognizer
    };
})();
