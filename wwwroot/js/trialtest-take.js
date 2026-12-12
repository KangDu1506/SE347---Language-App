// Trang làm bài thi thử độc lập (Pages/TrialTest/Take.cshtml).
// Vòng đời:
//   POST /api/quizzes/{idOrSlug}/attempts       bắt đầu hoặc khôi phục lượt đang làm
//   PUT  /api/quiz-attempts/{attemptId}/answers  lưu nháp tự động
//   POST /api/quiz-attempts/{attemptId}/submit   nộp bài & chấm điểm ở server -> /PracticeTest/Result/{attemptId}
document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-trial-take]');
    if (!root) return;

    const quizKey = (root.dataset.quizKey || '').trim();
    const $ = selector => root.querySelector(selector);
    const views = [...root.querySelectorAll('[data-take-view]')];

    const t = (key, fallback, vars) => {
        let text = window.AppI18n?.t?.(key, fallback) || fallback;
        if (vars && typeof text === 'string') {
            for (const [name, value] of Object.entries(vars)) {
                text = text.replaceAll(`{${name}}`, String(value));
            }
        }
        return text;
    };

    const state = {
        session: null,
        activeIndex: 0,
        flagged: new Set(),
        deadlineMs: null,
        timerId: 0,
        saveTimerId: 0,
        dirty: false,
        saving: false,
        submitting: false,
        submitted: false,
        leaving: false,
        pendingExitUrl: null
    };

    const categoryLabels = {
        vocabulary: () => t('study.cat_vocabulary', 'Từ vựng'),
        grammar: () => t('study.cat_grammar', 'Ngữ pháp'),
        listening: () => t('study.cat_listening', 'Nghe'),
        speaking: () => t('study.cat_speaking', 'Nói')
    };

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function linkBtn(className, text, href) {
        const node = el('a', className, text);
        node.href = href;
        return node;
    }

    function showView(name) {
        views.forEach(node => { node.hidden = node.dataset.takeView !== name; });
        const loading = $('[data-take-view="loading"]');
        if (loading) loading.setAttribute('aria-busy', String(name === 'loading'));
    }

    function quizDetailUrl(quiz) {
        const key = quiz?.slug || quiz?.id || quizKey;
        return key ? `/PracticeTest/${encodeURIComponent(key)}` : '/PracticeTest';
    }

    function resultUrl(attemptId) {
        return `/PracticeTest/Result/${encodeURIComponent(attemptId)}`;
    }

    function formatClock(totalSeconds) {
        const safe = Math.max(0, Math.ceil(totalSeconds));
        const hours = Math.floor(safe / 3600);
        const minutes = Math.floor((safe % 3600) / 60);
        const seconds = String(safe % 60).padStart(2, '0');
        return hours > 0
            ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
            : `${String(minutes).padStart(2, '0')}:${seconds}`;
    }

    function setBanner(text, variant = 'info') {
        const banner = $('[data-take-banner]');
        if (!banner) return;
        if (!text) {
            banner.hidden = true;
            banner.textContent = '';
            banner.dataset.variant = '';
            return;
        }
        banner.textContent = text;
        banner.dataset.variant = variant;
        banner.hidden = false;
    }

    function setSaveStatus(status) {
        const wrap = $('[data-take-save-status]');
        const text = $('[data-take-save-text]');
        if (!wrap || !text) return;
        wrap.dataset.status = status;
        const map = {
            saved: ['trial_take.draft_saved', 'Đã lưu nháp'],
            saving: ['trial_take.draft_saving', 'Đang lưu...'],
            unsaved: ['trial_take.draft_unsaved', 'Chưa lưu'],
            error: ['trial_take.draft_error', 'Lỗi lưu nháp']
        };
        const [key, fallback] = map[status] || map.saved;
        text.textContent = t(key, fallback);
    }

    function showError(title, message, actions, foxy = 'foxy-sad') {
        stopTimer();
        $('[data-take-error-title]').textContent = title;
        $('[data-take-error-message]').textContent = message;
        $('[data-take-error-foxy]').setAttribute('href', `/images/mascot/foxy.svg#${foxy}`);
        $('[data-take-error-actions]').replaceChildren(...actions);
        showView('error');
    }

    function getQuestionItemEl(questionId) {
        return root.querySelector(`.trial-take-q[data-question-id="${CSS.escape(questionId)}"]`);
    }

    function getQuestionAnswer(question) {
        const row = getQuestionItemEl(question.questionId);
        if (!row) return [];
        if (question.type === 'fill-in-the-blank') {
            return [...row.querySelectorAll('.trial-take-blank')].map(input => input.value.trim());
        }
        return [...row.querySelectorAll('input:checked')].map(input => input.value);
    }

    function collectAnswers() {
        const questions = state.session?.questions || [];
        return questions.map(q => ({
            questionId: q.questionId,
            answer: getQuestionAnswer(q)
        }));
    }

    function isQuestionAnswered(question) {
        const answer = getQuestionAnswer(question);
        if (question.type === 'fill-in-the-blank') {
            return answer.length > 0 && answer.every(v => v.length > 0);
        }
        return answer.some(v => v.length > 0);
    }

    function updateProgressAndPalette() {
        const questions = state.session?.questions || [];
        const total = questions.length;
        let answeredCount = 0;

        questions.forEach((q, idx) => {
            const answered = isQuestionAnswered(q);
            if (answered) answeredCount += 1;

            const btn = root.querySelector(`.trial-take-palette__btn[data-index="${idx}"]`);
            if (btn) {
                btn.classList.toggle('is-current', idx === state.activeIndex);
                btn.classList.toggle('is-answered', answered);
                btn.classList.toggle('is-flagged', state.flagged.has(q.questionId));
                if (idx === state.activeIndex) btn.setAttribute('aria-current', 'step');
                else btn.removeAttribute('aria-current');
            }
        });

        const progressText = $('[data-take-progress-text]');
        if (progressText) {
            progressText.textContent = t('trial_take.answered_progress', 'Đã trả lời {done}/{total}', {
                done: answeredCount,
                total
            });
        }
        const sidebarCount = $('[data-take-sidebar-count]');
        if (sidebarCount) sidebarCount.textContent = `${answeredCount}/${total}`;

        const fill = $('[data-take-progress-fill]');
        if (fill) {
            const pct = total > 0 ? Math.round((answeredCount / total) * 100) : 0;
            fill.style.width = `${pct}%`;
        }

        const progressbar = $('[data-take-progressbar]');
        if (progressbar) {
            progressbar.setAttribute('aria-valuemax', String(Math.max(1, total)));
            progressbar.setAttribute('aria-valuenow', String(answeredCount));
        }
    }

    function setActiveQuestion(index, { focus = false } = {}) {
        const questions = state.session?.questions || [];
        if (!questions.length) return;
        const clamped = Math.max(0, Math.min(index, questions.length - 1));
        state.activeIndex = clamped;

        const items = [...root.querySelectorAll('.trial-take-q')];
        items.forEach((item, idx) => {
            item.hidden = idx !== clamped;
        });

        const prevBtn = $('[data-take-prev]');
        const nextBtn = $('[data-take-next]');
        const navSubmitBtn = $('[data-take-nav-submit]');
        const isLast = clamped === questions.length - 1;
        if (prevBtn) prevBtn.disabled = clamped === 0 || state.submitting;
        if (nextBtn) {
            nextBtn.hidden = isLast;
            nextBtn.disabled = state.submitting;
        }
        if (navSubmitBtn) {
            navSubmitBtn.hidden = !isLast;
            navSubmitBtn.disabled = state.submitting;
        }

        const currentQuestion = questions[clamped];
        const flagBtn = $('[data-take-flag]');
        if (flagBtn && currentQuestion) {
            const flagged = state.flagged.has(currentQuestion.questionId);
            flagBtn.classList.toggle('is-flagged', flagged);
            flagBtn.setAttribute('aria-pressed', String(flagged));
            flagBtn.textContent = flagged
                ? t('trial_take.flag_remove', 'Bỏ đánh dấu')
                : t('trial_take.flag_add', 'Đánh dấu xem lại');
        }

        updateProgressAndPalette();

        if (focus) {
            const activeItem = items[clamped];
            const firstInput = activeItem?.querySelector('input');
            firstInput?.focus({ preventScroll: true });
        }
    }

    function stopTimer() {
        if (state.timerId) {
            window.clearInterval(state.timerId);
            state.timerId = 0;
        }
    }

    function syncTimerFromRemaining(remainingSeconds) {
        const timerEl = $('[data-take-timer]');
        const valueEl = $('[data-take-timer-value]');
        const labelEl = $('[data-take-timer-label]');
        if (!timerEl || !valueEl) return;

        if (remainingSeconds === null || remainingSeconds === undefined) {
            stopTimer();
            state.deadlineMs = null;
            timerEl.classList.remove('is-warning', 'is-urgent');
            if (labelEl) labelEl.textContent = t('trial_take.time_left', 'Thời gian còn lại');
            valueEl.textContent = t('trial_take.no_limit', 'Không giới hạn');
            return;
        }

        state.deadlineMs = Date.now() + Math.max(0, remainingSeconds) * 1000;
        renderTimerTick();
        if (!state.timerId && !state.submitted) {
            state.timerId = window.setInterval(renderTimerTick, 500);
        }
    }

    function renderTimerTick() {
        if (state.deadlineMs === null || state.submitted) return;
        const timerEl = $('[data-take-timer]');
        const valueEl = $('[data-take-timer-value]');
        const leftSeconds = Math.max(0, Math.ceil((state.deadlineMs - Date.now()) / 1000));

        if (valueEl) valueEl.textContent = formatClock(leftSeconds);
        if (timerEl) {
            timerEl.classList.toggle('is-warning', leftSeconds <= 60 && leftSeconds > 15);
            timerEl.classList.toggle('is-urgent', leftSeconds <= 15);
        }

        if (leftSeconds <= 0) {
            stopTimer();
            if (!state.submitting && !state.submitted) {
                setBanner(t('trial_take.expired_notice', 'Đã hết thời gian làm bài. Hệ thống đang tự động nộp kết quả...'), 'warning');
                submitAttempt({ auto: true });
            }
        }
    }

    function scheduleAutosave(delayMs = 450) {
        if (state.submitting || state.submitted || !state.session) return;
        state.dirty = true;
        setSaveStatus('unsaved');
        if (state.saveTimerId) window.clearTimeout(state.saveTimerId);
        state.saveTimerId = window.setTimeout(() => {
            state.saveTimerId = 0;
            flushDraft();
        }, delayMs);
    }

    async function flushDraft() {
        if (!state.session || state.submitting || state.submitted || !state.dirty) return;
        if (state.saving) return;

        const attemptId = state.session.attemptId;
        const payload = { answers: collectAnswers() };
        state.saving = true;
        state.dirty = false;
        setSaveStatus('saving');

        try {
            const res = await window.AppApi.put(`/api/quiz-attempts/${encodeURIComponent(attemptId)}/answers`, payload);
            if (state.submitting || state.submitted) return;
            if (typeof res?.remainingSeconds === 'number') {
                syncTimerFromRemaining(res.remainingSeconds);
            }
            if (state.dirty) {
                setSaveStatus('unsaved');
                scheduleAutosave(350);
            } else {
                setSaveStatus('saved');
            }
        } catch (error) {
            if (error?.status === 401 || state.submitting || state.submitted) return;
            const code = error?.body?.code;
            if (code === 'attempt_expired') {
                setBanner(t('trial_take.expired_notice', 'Đã hết thời gian làm bài. Hệ thống đang tự động nộp kết quả...'), 'warning');
                submitAttempt({ auto: true });
                return;
            }
            if (code === 'attempt_not_in_progress') {
                state.submitted = true;
                window.location.replace(resultUrl(attemptId));
                return;
            }
            state.dirty = true;
            setSaveStatus('error');
        } finally {
            state.saving = false;
        }
    }

    function openConfirmDialog() {
        if (!state.session || state.submitting || state.submitted) return;
        const dialog = $('[data-take-confirm-dialog]');
        if (!dialog) {
            submitAttempt({ auto: false });
            return;
        }

        const questions = state.session.questions || [];
        const total = questions.length;
        const done = questions.filter(isQuestionAnswered).length;
        const unanswered = Math.max(0, total - done);
        const flaggedCount = state.flagged.size;

        $('[data-take-confirm-summary]').textContent = t('trial_take.confirm_summary', 'Bạn đã trả lời {done}/{total} câu hỏi.', { done, total });

        const note = $('[data-take-confirm-note]');
        if (unanswered > 0) {
            note.textContent = t('trial_take.confirm_unanswered', 'Còn {count} câu chưa trả lời. Câu bỏ trống sẽ tính 0 điểm.', { count: unanswered });
            note.classList.add('is-warning');
        } else {
            note.textContent = t('trial_take.confirm_all_done', 'Tất cả câu hỏi đều đã được trả lời. Bạn sẵn sàng nộp bài chưa?');
            note.classList.remove('is-warning');
        }
        note.hidden = false;

        const flaggedNote = $('[data-take-confirm-flagged]');
        if (flaggedCount > 0) {
            flaggedNote.textContent = t('trial_take.confirm_flagged', 'Bạn đang đánh dấu {count} câu cần xem lại.', { count: flaggedCount });
            flaggedNote.hidden = false;
        } else {
            flaggedNote.hidden = true;
        }

        if (typeof dialog.showModal === 'function') dialog.showModal();
        else submitAttempt({ auto: false });
    }

    function setSubmittingUi(busy) {
        root.querySelectorAll('[data-take-open-submit], [data-take-confirm-submit], [data-take-prev], [data-take-next], [data-take-flag]').forEach(btn => {
            btn.disabled = busy;
        });
        root.querySelectorAll('.trial-take-q input').forEach(input => {
            input.disabled = busy;
        });
        const label = busy
            ? t('trial_take.submitting', 'Đang nộp bài...')
            : t('trial_take.submit', 'Nộp bài');
        root.querySelectorAll('[data-take-open-submit]').forEach(btn => {
            btn.textContent = label;
            if (busy) btn.setAttribute('aria-busy', 'true');
            else btn.removeAttribute('aria-busy');
        });
        const confirmSubmit = $('[data-take-confirm-submit]');
        if (confirmSubmit) {
            if (busy) confirmSubmit.setAttribute('aria-busy', 'true');
            else confirmSubmit.removeAttribute('aria-busy');
        }
    }

    async function submitAttempt({ auto = false } = {}) {
        if (!state.session || state.submitting || state.submitted) return;
        state.submitting = true;
        if (state.saveTimerId) {
            window.clearTimeout(state.saveTimerId);
            state.saveTimerId = 0;
        }
        stopTimer();

        const dialog = $('[data-take-confirm-dialog]');
        if (dialog?.open) dialog.close();
        setSubmittingUi(true);

        const attemptId = state.session.attemptId;
        const payload = { answers: collectAnswers() };

        try {
            const result = await window.AppApi.post(`/api/quiz-attempts/${encodeURIComponent(attemptId)}/submit`, payload);
            state.submitted = true;
            state.dirty = false;
            state.leaving = true;
            window.TrialTestSession?.clear(state.session.quiz, attemptId);
            window.location.assign(resultUrl(result?.attemptId ?? attemptId));
        } catch (error) {
            if (error?.status === 401) return;
            const code = error?.body?.code;
            if (code === 'attempt_not_in_progress') {
                state.submitted = true;
                state.dirty = false;
                state.leaving = true;
                window.TrialTestSession?.clear(state.session.quiz, attemptId);
                window.location.replace(resultUrl(attemptId));
                return;
            }
            state.submitting = false;
            setSubmittingUi(false);
            if (state.deadlineMs !== null && state.deadlineMs > Date.now()) {
                state.timerId = window.setInterval(renderTimerTick, 500);
            }
            const msg = error?.status === 0
                ? t('trial_take.network_error', 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.')
                : error?.message || t('trial_take.error_default', 'Vui lòng thử lại sau.');
            window.AppToast?.error(msg);
            if (auto) setBanner(msg, 'error');
        }
    }

    function renderQuestionCard(q, index, total, savedMap) {
        const li = el('li', 'sticker trial-take-q');
        li.dataset.questionId = q.questionId;
        li.dataset.questionType = q.type;
        li.hidden = index !== 0;

        const typeLabels = {
            'single-choice': t('lesson.q_type_single', 'Chọn 1 đáp án'),
            'multiple-choice': t('lesson.q_type_multi', 'Chọn nhiều đáp án'),
            'true-false': t('lesson.q_type_tf', 'Đúng / Sai'),
            'fill-in-the-blank': t('lesson.q_type_blank', 'Điền vào chỗ trống')
        };

        const head = el('div', 'trial-take-q__head');
        head.append(
            el('span', 'tag trial-take-q__no', t('trial_take.question_label', 'Câu {order}/{total}', { order: index + 1, total })),
            el('span', 'trial-take-q__type', typeLabels[q.type] || q.type)
        );
        li.appendChild(head);

        if (q.audio || q.image) {
            const media = el('div', 'trial-take-q__media');
            if (q.audio) {
                const audio = document.createElement('audio');
                audio.controls = true;
                audio.preload = 'none';
                audio.src = q.audio;
                media.appendChild(audio);
            }
            if (q.image) {
                const img = document.createElement('img');
                img.src = q.image;
                img.alt = t('trial_take.question_label', 'Câu {order}/{total}', { order: index + 1, total });
                img.loading = 'lazy';
                media.appendChild(img);
            }
            li.appendChild(media);
        }

        if (q.text) {
            const pre = el('pre', 'trial-take-q__reading');
            if (/^(https?:\/\/|\/)/i.test(q.text.trim())) {
                pre.textContent = t('trial_take.loading_passage', 'Đang tải đoạn đọc...');
                fetch(q.text.trim())
                    .then(r => (r.ok ? r.text() : Promise.reject()))
                    .then(txt => { pre.textContent = txt; })
                    .catch(() => { pre.hidden = true; });
            } else {
                pre.textContent = q.text;
            }
            li.appendChild(pre);
        }

        const savedValues = savedMap.get(q.questionId) || [];
        const prompt = el('p', 'trial-take-q__prompt');

        if (q.type === 'fill-in-the-blank') {
            const parts = String(q.question || '').split('<blank>');
            if (parts.length > 1) {
                parts.forEach((part, partIdx) => {
                    if (part) prompt.appendChild(document.createTextNode(part));
                    if (partIdx < parts.length - 1) {
                        const input = document.createElement('input');
                        input.type = 'text';
                        input.className = 'input trial-take-blank';
                        input.autocomplete = 'off';
                        input.spellcheck = false;
                        input.placeholder = t('trial_take.blank_placeholder', 'Nhập đáp án...');
                        input.value = savedValues[partIdx] || '';
                        input.setAttribute('aria-label', `${t('ui.question', 'Câu hỏi')} ${index + 1} (${partIdx + 1})`);
                        input.addEventListener('input', () => {
                            updateProgressAndPalette();
                            scheduleAutosave(700);
                        });
                        prompt.appendChild(input);
                    }
                });
                li.appendChild(prompt);
            } else {
                prompt.textContent = q.question || '';
                li.appendChild(prompt);
                const blankTotal = Math.max(1, Number(q.blankCount) || 1);
                const blanksWrap = el('div', 'trial-take-blanks');
                for (let b = 0; b < blankTotal; b++) {
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.className = 'input trial-take-blank trial-take-blank--block';
                    input.autocomplete = 'off';
                    input.spellcheck = false;
                    input.placeholder = t('trial_take.blank_placeholder', 'Nhập đáp án...');
                    input.value = savedValues[b] || '';
                    input.setAttribute('aria-label', `${t('ui.question', 'Câu hỏi')} ${index + 1} (${b + 1})`);
                    input.addEventListener('input', () => {
                        updateProgressAndPalette();
                        scheduleAutosave(700);
                    });
                    blanksWrap.appendChild(input);
                }
                li.appendChild(blanksWrap);
            }
        } else {
            prompt.textContent = q.question || '';
            li.appendChild(prompt);

            if (q.type === 'multiple-choice') {
                li.appendChild(el('p', 'trial-take-q__hint', t('trial_take.multi_hint', 'Có thể chọn nhiều đáp án.')));
            }

            const optionsWrap = el('div', 'trial-take-options');
            const inputType = q.type === 'multiple-choice' ? 'checkbox' : 'radio';
            const choices = q.type === 'true-false'
                ? [
                    { value: 'true', label: t('lesson.tf_true', 'Đúng (True)'), keycap: 'T' },
                    { value: 'false', label: t('lesson.tf_false', 'Sai (False)'), keycap: 'F' }
                ]
                : (q.options || []).map((opt, optIdx) => ({
                    value: opt,
                    label: opt,
                    keycap: String.fromCharCode(65 + (optIdx % 26))
                }));

            const normalizedSaved = savedValues.map(v => String(v || '').trim().toLowerCase());

            choices.forEach(choice => {
                const label = el('label', 'trial-take-option');
                const input = document.createElement('input');
                input.type = inputType;
                input.name = `take-q-${q.questionId}`;
                input.value = choice.value;
                input.checked = q.type === 'true-false'
                    ? normalizedSaved.includes(choice.value.toLowerCase())
                    : savedValues.includes(choice.value);

                input.addEventListener('change', () => {
                    updateProgressAndPalette();
                    scheduleAutosave(350);
                });

                const keycap = el('span', 'trial-take-option__key', choice.keycap);
                keycap.setAttribute('aria-hidden', 'true');
                const text = el('span', 'trial-take-option__text', choice.label);
                label.append(input, keycap, text);
                optionsWrap.appendChild(label);
            });

            li.appendChild(optionsWrap);
        }

        return li;
    }

    function renderSession(session) {
        state.session = session;
        state.flagged.clear();
        state.dirty = false;
        state.submitting = false;
        state.submitted = false;

        const quiz = session.quiz || {};
        const questions = Array.isArray(session.questions) ? session.questions : [];
        const detailHref = quizDetailUrl(quiz);

        const crumb = $('[data-take-crumb-quiz]');
        if (crumb) {
            crumb.href = detailHref;
            crumb.textContent = quiz.title || t('trial_take.back_detail', 'Thông tin đề');
        }

        const tags = $('[data-take-tags]');
        if (tags) {
            tags.replaceChildren();
            if (quiz.cefrLevel) tags.append(el('span', 'tag trial-tag', quiz.cefrLevel));
            if (quiz.category) {
                const label = categoryLabels[quiz.category]?.() || quiz.category;
                tags.append(el('span', 'tag trial-tag trial-tag--source', label));
            }
            if (Number.isFinite(quiz.passScore)) {
                tags.append(el('span', 'tag trial-tag', `${quiz.passScore}%`));
            }
        }

        $('[data-take-title]').textContent = quiz.title || t('trial_take.page_title', 'Làm bài thi thử');
        document.title = `${quiz.title || t('trial_take.page_title', 'Làm bài thi thử')} · Wordfox`;

        try {
            const url = new URL(window.location.href);
            url.searchParams.delete('restart');
            url.searchParams.set('attemptId', String(session.attemptId));
            window.history.replaceState(null, '', url.toString());
        } catch { /* Ignore history restrictions */ }

        window.TrialTestSession?.register(quiz, session.attemptId, { paused: false });
        window.TrialTestSession?.register(quizKey, session.attemptId, { paused: false });

        const savedMap = new Map();
        for (const item of (session.answers || [])) {
            if (item?.questionId && Array.isArray(item.answer)) {
                savedMap.set(item.questionId, item.answer.map(v => (v == null ? '' : String(v))));
            }
        }

        const listEl = $('[data-take-questions]');
        listEl.replaceChildren(...questions.map((q, idx) => renderQuestionCard(q, idx, questions.length, savedMap)));

        const paletteEl = $('[data-take-palette]');
        paletteEl.replaceChildren(...questions.map((q, idx) => {
            const btn = el('button', 'trial-take-palette__btn', String(idx + 1));
            btn.type = 'button';
            btn.dataset.index = String(idx);
            btn.setAttribute('aria-label', t('trial_take.question_label', 'Câu {order}/{total}', { order: idx + 1, total: questions.length }));
            btn.addEventListener('click', () => setActiveQuestion(idx, { focus: true }));
            return btn;
        }));

        setSaveStatus('saved');
        setBanner(session.resumed
            ? t('trial_take.resumed_notice', 'Đã khôi phục lượt làm dở cùng các đáp án đã lưu.')
            : '', 'info');

        // Nếu quay lại làm dở, nhảy tới câu đầu tiên chưa trả lời (hoặc câu 1 nếu đã trả lời hết)
        const firstUnanswered = session.resumed
            ? questions.findIndex(q => !isQuestionAnswered(q))
            : 0;
        setActiveQuestion(firstUnanswered >= 0 ? firstUnanswered : 0);

        showView('ready');
        syncTimerFromRemaining(session.remainingSeconds);
    }

    async function start() {
        if (!quizKey) {
            showError(
                t('trial_take.not_found_title', 'Không tìm thấy đề thi.'),
                t('trial_take.not_found_msg', 'Đề thi không tồn tại, chưa được xuất bản hoặc bạn không có quyền truy cập.'),
                [linkBtn('btn btn--ink', t('trial_take.back_list', 'Về danh sách đề'), '/PracticeTest')]
            );
            return;
        }

        showView('loading');
        try {
            const search = new URLSearchParams(window.location.search);
            const wantsRestart = search.get('restart') === '1';
            const existingInSession = window.TrialTestSession?.get(quizKey);
            // Chỉ giữ lượt làm bài trong phạm vi phiên trình duyệt hiện tại:
            // nếu người dùng chọn Bắt đầu lại hoặc mở ở phiên mới (không có trong sessionStorage), tạo lượt mới.
            const shouldRestart = wantsRestart || !existingInSession;
            const endpoint = `/api/quizzes/${encodeURIComponent(quizKey)}/attempts${shouldRestart ? '?restart=true' : ''}`;
            const session = await window.AppApi.post(endpoint);
            renderSession(session);
        } catch (error) {
            if (error?.status === 401) return;
            const code = error?.body?.code;
            const detailHref = quizDetailUrl(null);
            const listLink = linkBtn('btn', t('trial_take.back_list', 'Về danh sách đề'), '/PracticeTest');
            const detailLink = linkBtn('btn btn--ink', t('trial_take.back_detail', 'Về thông tin đề'), detailHref);

            if (error?.status === 404 || code === 'quiz_not_found') {
                showError(
                    t('trial_take.not_found_title', 'Không tìm thấy đề thi.'),
                    t('trial_take.not_found_msg', 'Đề thi không tồn tại, chưa được xuất bản hoặc bạn không có quyền truy cập.'),
                    [linkBtn('btn btn--ink', t('trial_take.back_list', 'Về danh sách đề'), '/PracticeTest')]
                );
                return;
            }
            if (code === 'retake_not_allowed') {
                showError(
                    t('trial_take.retake_blocked_title', 'Bạn đã hoàn thành đề thi này.'),
                    t('trial_take.retake_blocked_msg', 'Đề thi này không cho phép làm lại. Bạn có thể xem lại lịch sử và kết quả ở trang thông tin đề.'),
                    [detailLink, listLink],
                    'foxy-wave'
                );
                return;
            }
            if (code === 'quiz_empty') {
                showError(
                    t('trial_take.empty_title', 'Đề thi chưa có câu hỏi.'),
                    t('trial_take.empty_msg', 'Hãy quay lại sau khi tác giả bổ sung câu hỏi cho đề này.'),
                    [detailLink, listLink]
                );
                return;
            }

            const retryBtn = el('button', 'btn btn--ink', t('trial_take.retry', 'Thử lại'));
            retryBtn.type = 'button';
            retryBtn.addEventListener('click', start);
            showError(
                t('trial_take.error_title', 'Chưa bắt đầu được bài thi.'),
                error?.status === 0
                    ? t('trial_take.network_error', 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.')
                    : error?.message || t('trial_take.error_default', 'Vui lòng thử lại sau.'),
                [retryBtn, linkBtn('btn', t('trial_take.back_detail', 'Về thông tin đề'), detailHref)]
            );
        }
    }

    function openExitDialog(targetUrl) {
        if (!state.session || state.submitting || state.submitted || state.leaving) return;
        const dialog = $('[data-take-exit-dialog]');
        const fallbackUrl = quizDetailUrl(state.session.quiz);
        state.pendingExitUrl = targetUrl || fallbackUrl;
        if (!dialog || typeof dialog.showModal !== 'function') {
            handleExitAction('pause');
            return;
        }

        const questions = state.session.questions || [];
        const total = questions.length;
        const done = questions.filter(isQuestionAnswered).length;
        const summaryEl = $('[data-take-exit-summary]');
        if (summaryEl) {
            summaryEl.textContent = t('trial_take.exit_summary', 'Bạn đã trả lời {done}/{total} câu hỏi. Bạn muốn xử lý lượt thi này thế nào?', { done, total });
        }
        const timerNote = $('[data-take-exit-timer-note]');
        if (timerNote) timerNote.hidden = state.deadlineMs === null;

        dialog.showModal();
    }

    function setExitDialogBusy(busy, activeAction) {
        const dialog = $('[data-take-exit-dialog]');
        if (!dialog) return;
        dialog.querySelectorAll('button').forEach(btn => {
            btn.disabled = busy;
            btn.removeAttribute('aria-busy');
        });
        if (busy && activeAction) {
            const target = dialog.querySelector(`[data-take-exit-${activeAction}]`);
            target?.setAttribute('aria-busy', 'true');
        }
    }

    async function handleExitAction(action) {
        const dialog = $('[data-take-exit-dialog]');
        if (action === 'continue') {
            state.pendingExitUrl = null;
            dialog?.close();
            return;
        }

        if (!state.session || state.leaving) return;
        const destination = state.pendingExitUrl || quizDetailUrl(state.session.quiz);
        const attemptId = state.session.attemptId;
        const quiz = state.session.quiz;

        if (state.saveTimerId) {
            window.clearTimeout(state.saveTimerId);
            state.saveTimerId = 0;
        }

        setExitDialogBusy(true, action);

        if (action === 'pause') {
            try {
                await window.AppApi.put(`/api/quiz-attempts/${encodeURIComponent(attemptId)}/answers`, {
                    answers: collectAnswers()
                });
            } catch (error) {
                if (error?.status === 401) return;
                const code = error?.body?.code;
                if (code === 'attempt_expired') {
                    setExitDialogBusy(false);
                    dialog?.close();
                    setBanner(t('trial_take.expired_notice', 'Đã hết thời gian làm bài. Hệ thống đang tự động nộp kết quả...'), 'warning');
                    submitAttempt({ auto: true });
                    return;
                }
                if (code === 'attempt_not_in_progress') {
                    state.leaving = true;
                    state.submitted = true;
                    window.TrialTestSession?.clear(quiz, attemptId);
                    window.TrialTestSession?.clear(quizKey, attemptId);
                    window.location.replace(resultUrl(attemptId));
                    return;
                }
            }

            window.TrialTestSession?.markPaused(quiz, attemptId);
            window.TrialTestSession?.markPaused(quizKey, attemptId);
            state.leaving = true;
            state.dirty = false;
            stopTimer();
            dialog?.close();
            window.location.assign(destination);
            return;
        }

        if (action === 'terminate') {
            try {
                await window.AppApi.post(`/api/quiz-attempts/${encodeURIComponent(attemptId)}/abandon`);
            } catch (error) {
                if (error?.status === 401) return;
                const code = error?.body?.code;
                if (code !== 'attempt_not_in_progress') {
                    setExitDialogBusy(false);
                    window.AppToast?.error(error?.message || t('trial_take.exit_terminate_failed', 'Không thể hủy lượt thi lúc này. Vui lòng thử lại.'));
                    return;
                }
            }

            window.TrialTestSession?.clear(quiz, attemptId);
            window.TrialTestSession?.clear(quizKey, attemptId);
            state.leaving = true;
            state.dirty = false;
            stopTimer();
            dialog?.close();
            window.location.assign(destination);
        }
    }

    $('[data-take-prev]')?.addEventListener('click', () => setActiveQuestion(state.activeIndex - 1, { focus: true }));
    $('[data-take-next]')?.addEventListener('click', () => setActiveQuestion(state.activeIndex + 1, { focus: true }));
    $('[data-take-flag]')?.addEventListener('click', () => {
        const q = state.session?.questions?.[state.activeIndex];
        if (!q) return;
        if (state.flagged.has(q.questionId)) state.flagged.delete(q.questionId);
        else state.flagged.add(q.questionId);
        setActiveQuestion(state.activeIndex);
    });

    root.querySelectorAll('[data-take-open-submit]').forEach(btn => {
        btn.addEventListener('click', openConfirmDialog);
    });
    $('[data-take-confirm-cancel]')?.addEventListener('click', () => {
        $('[data-take-confirm-dialog]')?.close();
    });
    $('[data-take-confirm-submit]')?.addEventListener('click', () => submitAttempt({ auto: false }));

    const confirmDialog = $('[data-take-confirm-dialog]');
    confirmDialog?.addEventListener('click', event => {
        if (event.target === confirmDialog) confirmDialog.close();
    });

    const exitDialog = $('[data-take-exit-dialog]');
    $('[data-take-open-exit]')?.addEventListener('click', () => openExitDialog(quizDetailUrl(state.session?.quiz)));
    $('[data-take-exit-continue]')?.addEventListener('click', () => handleExitAction('continue'));
    $('[data-take-exit-pause]')?.addEventListener('click', () => handleExitAction('pause'));
    $('[data-take-exit-terminate]')?.addEventListener('click', () => handleExitAction('terminate'));
    exitDialog?.addEventListener('click', event => {
        if (event.target === exitDialog && !state.leaving) handleExitAction('continue');
    });

    // Chặn các liên kết chuyển trang trong ứng dụng (header, breadcrumb, logo...) khi đang làm bài để hiện hộp thoại 3 lựa chọn
    document.addEventListener('click', event => {
        if (!state.session || state.submitting || state.submitted || state.leaving) return;
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
        if (!anchor) return;
        if (anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) return;
        const rawHref = anchor.getAttribute('href') || '';
        if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:') || rawHref.startsWith('javascript:')) return;

        let targetUrl;
        try {
            targetUrl = new URL(anchor.href, window.location.href);
        } catch {
            return;
        }
        if (targetUrl.pathname === window.location.pathname && targetUrl.search === window.location.search) return;

        event.preventDefault();
        openExitDialog(targetUrl.href);
    }, true);

    document.addEventListener('keydown', event => {
        if (!state.session || state.submitting || state.submitted) return;
        if (confirmDialog?.open || exitDialog?.open) return;
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            setActiveQuestion(state.activeIndex - 1);
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            setActiveQuestion(state.activeIndex + 1);
        }
    });

    window.addEventListener('beforeunload', event => {
        if (state.session && !state.submitted && !state.submitting && !state.leaving) {
            event.preventDefault();
            event.returnValue = '';
        }
    });

    start();
});
