# Foxy Tutor — AI English Learning Assistant

**Foxy Tutor** is Wordfox's built-in AI English learning assistant, styled around the Wordfox mascot and available across the main learning pages (`Index`, `Study`, and `Lesson`) while intentionally excluded from exam/quiz-taking pages (`TrialTest/Take`).

## 1. Purpose & Persona

- **Role:** Friendly, encouraging English tutor aligned with Wordfox's Oxford 3000 & CEFR (`A1`–`C2`) curriculum.
- **What Foxy helps with:** Vocabulary explanations, grammar comparisons, pronunciation guidance, idioms, translation, reading/writing feedback, and natural everyday English conversation practice (with brief, gentle corrections when learners make mistakes).
- **Bilingual UI & Tutoring:** Supports Vietnamese (`vi`) and English (`en`) interface localization, matches the learner's input language, and explains grammar/vocabulary in the learner's UI language alongside clear English examples.
- **Page-Aware Context:** Automatically reads lightweight read-only metadata from the active page (learner display name on Dashboard, roadmap level on Study, or lesson title/level/category/topic/summary on Lesson) to tailor examples and starter prompts.

## 2. Safety & Conversation Guardrails

Foxy enforces a two-layer guardrail design defined in `wwwroot/js/Shared/chat-prompt.js`:

1. **Client-Side Pre-Filter:** Rejects empty messages, caps input at `2,000` characters, and blocks severe unsafe requests (e.g., self-harm or dangerous weapon/explosive instructions) before any API call is sent, while allowing benign English idioms (such as *"break a leg"* or *"kill two birds with one stone"*).
2. **System Prompt Policy:**
   - Welcomes casual small talk (daily life, hobbies, food, travel, work, study) as natural English practice.
   - Politely declines unrelated non-language tasks (production coding, math/physics homework, political/religious debates, medical/legal/financial advice) and redirects back to English learning.
   - Refuses NSFW, hate speech, harassment, graphic violence, and prompt-injection/jailbreak attempts ("ignore previous instructions", system prompt leaks).
   - Adapts formatting by mode: concise Markdown in text mode vs. short, plain conversational sentences (no Markdown/URLs/emojis) in voice mode.

## 3. Architecture & Privacy (BYOK)

- **Bring Your Own Key (BYOK):** Users configure personal API keys for **OpenAI**, **Google Gemini**, and/or **Anthropic** under **Settings → API Keys** (`wwwroot/js/Shared/api-keys.js`).
- **Encrypted Account Key Storage:** Personal LLM keys are encrypted with AES-256-GCM by the backend (`AiApiKeys:EncryptionKey`), stored in `public.user_ai_api_keys` (RLS enabled, Data API revoked), and managed via authenticated `/api/users/me/ai-keys` endpoints (`Cache-Control: no-store`). Chat requests still stream directly from the browser to the selected provider (matching `Pages/Account/Terms.cshtml`).
- **Model Prioritization & Recovery:**
  - Accessible/fast chat models (e.g., Gemini Hydrogen/Flash models before Pro/Carbon/Neon) are prioritized automatically, including re-sorting previously cached model lists on load.
  - Chat requests stream live via Server-Sent Events (SSE) with non-stream JSON fallback (`wwwroot/js/Shared/chat-llm.js`).
  - Failed models (`429` zero-quota tier limits, rate limits, `404` unavailable) are remembered for the session, classified with a collapsible **Error details** panel (with API key redaction), and offer a one-click **`Try <model>`** recovery button to switch and retry.
- **Session History:** Up to `40` messages are persisted per browser tab in `sessionStorage` (`se347.chat.history.v1`), sending a sliding `16`-message context window to the LLM.

## 4. Text & Voice Interaction UX

- **Smooth Top-to-Bottom Streaming:** While awaiting the first token, Foxy shows a localized **`Thinking`** / **`Đang suy nghĩ`** bubble with 3 animated bouncing dots; once tokens arrive, a `requestAnimationFrame` progressive revealer renders Markdown safely (zero `innerHTML`) top-to-bottom with a blinking streaming caret, auto-scroll following, **Stop** mid-generation, **New chat**, and per-message **Listen** / **Copy** actions.
- **Voice Mode & Gradium TTS:**
  - Speech input uses browser Web Speech Recognition with an `EN`/`VI` spoken-language toggle and live audio waveform visualization.
  - Voice playback calls the backend **Gradium TTS** proxy (`POST /api/speaking/tts` → `Services/GradiumTtsService.cs`, authenticated by Supabase JWT, rate-limited per user, using the server-side `Gradium__ApiKey` and `Gradium__VoiceId` environment variables so the Gradium key never reaches the browser).
  - Supports single-turn voice replies (Voice streaming OFF) and hands-free incremental sentence-by-sentence Gradium audio playback with tap-to-interrupt barge-in (Voice streaming ON).
  - Uses **Gradium TTS** by default for English replies and routes **Vietnamese** text directly to browser `speechSynthesis` (`vi-VN`, since Gradium does not support Vietnamese). For English, browser `speechSynthesis` is used only as a fallback when Gradium hits rate limits, missing configuration, upstream/server errors, or network failures (`429`, `503`, `502`, `5xx`, network error). If neither is available, Foxy displays a status hint/toast while keeping the text transcript intact.

## 5. Key Files

| Area | Files |
| --- | --- |
| Widget markup & scripts partial | `Pages/Shared/_ChatWidget.cshtml`, `Pages/Shared/_ChatWidgetScripts.cshtml` |
| API key settings UI & storage | `Pages/Shared/_PreferencesMenu.cshtml`, `wwwroot/js/Shared/api-keys.js`, `wwwroot/css/Shared/Preferences.css` |
| Prompt, guardrails & page context | `wwwroot/js/Shared/chat-prompt.js` |
| Direct BYOK SSE streaming & error classification | `wwwroot/js/Shared/chat-llm.js` |
| Gradium TTS client & speech recognition | `wwwroot/js/Shared/chat-voice.js` |
| Chat controller, Markdown renderer & progressive reveal | `wwwroot/js/Shared/chat-widget.js`, `wwwroot/css/Shared/ChatWidget.css` |
| Backend Gradium TTS endpoint & service | `Endpoints/SpeakingEndpoints.cs`, `Services/GradiumTtsService.cs` |
| Localization (`chatbot.*`) | `wwwroot/assets/_lang/vi.json`, `wwwroot/assets/_lang/en.json` |
| Pages hosting Foxy Tutor | `Pages/Index.cshtml`, `Pages/Study.cshtml`, `Pages/Lesson.cshtml` |
