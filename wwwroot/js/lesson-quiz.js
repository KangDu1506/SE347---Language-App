// Bài kiểm tra cuối bài (Pages/LessonQuiz.cshtml, /Lesson/{id}/Quiz).
// Hỗ trợ từng bước, kiểm tra tức thì (/quiz/check), lưu nháp phiên, nộp chấm điểm ở server (/quiz)
// và liên kết sang trang kết quả chi tiết (/Result/{id}).
document.addEventListener('DOMContentLoaded', () => {
    const page = document.querySelector('.lesson-page[data-lesson-view="quiz"]');
    if (!page || !window.LessonCore) return;

    const core = window.LessonCore.create(page);
    const { state, $, t } = core;

    const searchParams = new URLSearchParams(window.location.search);
    let forceQuizRetry = searchParams.get('retry') === '1';

    let renderedQuizQuestions = [];
    let suppressDraftSave = false;
    let activeQuestionIndex = 0;
    let quizStartedAt = 0;
    const checkedAnswers = new Map();

    const draftKey = id => `wordfox:quiz-draft:${state.userScope}:${id}`;

    function quizSignature() {
        return JSON.stringify((state.lesson?.quiz || []).map(q => [q.id, q.type, q.question, q.options]));
    }

    function shuffleCopy(list) {
        const arr = [...list];
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    }

    function collectQuizAnswers() {
        return renderedQuizQuestions.map(q => {
            const itemEl = page.querySelector(`.lesson-quiz__item[data-question-id="${CSS.escape(q.id)}"]`);
            if (!itemEl) return { questionId: q.id, answer: [] };
            if (q.type === 'fill-in-the-blank') {
                const blanks = [...itemEl.querySelectorAll('.lesson-quiz__blank')];
                return { questionId: q.id, answer: blanks.map(input => input.value.trim()) };
            }
            const checked = [...itemEl.querySelectorAll('input:checked')].map(input => input.value);
            return { questionId: q.id, answer: checked };
        });
    }

    function saveQuizDraft() {
        if (!state.lesson || suppressDraftSave) return;
        try {
            const answers = collectQuizAnswers();
            if (answers.every(item => item.answer.every(value => !value))) {
                sessionStorage.removeItem(draftKey(state.lesson.lessonId));
                return;
            }
            sessionStorage.setItem(draftKey(state.lesson.lessonId), JSON.stringify({
                savedAt: Date.now(),
                quizSignature: quizSignature(),
                activeQuestionIndex,
                answers,
                checkedAnswers: [...checkedAnswers.entries()]
            }));
        } catch { /* Browser storage may be unavailable. */ }
    }

    function restoreQuizDraft() {
        if (!state.lesson) return;
        try {
            const key = draftKey(state.lesson.lessonId);
            const draft = JSON.parse(sessionStorage.getItem(key) || 'null');
            if (!draft) return;
            if (!Array.isArray(draft.answers) || Date.now() - draft.savedAt > 7 * 24 * 60 * 60 * 1000 || draft.quizSignature !== quizSignature()) {
                sessionStorage.removeItem(key);
                return;
            }
            suppressDraftSave = true;
            for (const item of draft.answers) {
                const row = page.querySelector(`.lesson-quiz__item[data-question-id="${CSS.escape(item.questionId)}"]`);
                if (!row || !Array.isArray(item.answer)) continue;
                const inputs = [...row.querySelectorAll('input')];
                if (row.dataset.questionType === 'fill-in-the-blank') inputs.forEach((input, i) => { input.value = item.answer[i] || ''; });
                else inputs.forEach(input => { input.checked = item.answer.includes(input.value); });
            }
            if (Array.isArray(draft.checkedAnswers)) {
                for (const [questionId, checked] of draft.checkedAnswers) {
                    if (!checked?.result || !Array.isArray(checked.answer)) continue;
                    checkedAnswers.set(questionId, checked);
                    renderInstantFeedback(checked.result);
                }
            }
            if (Number.isInteger(draft.activeQuestionIndex)) {
                activeQuestionIndex = Math.max(0, Math.min(draft.activeQuestionIndex, renderedQuizQuestions.length - 1));
            }
        } catch {
            try { sessionStorage.removeItem(draftKey(state.lesson.lessonId)); } catch { /* Ignore unavailable storage. */ }
        } finally { suppressDraftSave = false; }
    }

    function isQuestionAnswered(index = activeQuestionIndex) {
        const question = renderedQuizQuestions[index];
        if (!question) return false;
        const row = page.querySelector(`.lesson-quiz__item[data-question-id="${CSS.escape(question.id)}"]`);
        if (!row) return false;
        if (question.type === 'fill-in-the-blank') {
            const blanks = [...row.querySelectorAll('.lesson-quiz__blank')];
            return blanks.length > 0 && blanks.every(input => input.value.trim().length > 0);
        }
        return row.querySelectorAll('input:checked').length > 0;
    }

    function getQuestionAnswer(index = activeQuestionIndex) {
        const question = renderedQuizQuestions[index];
        if (!question) return { questionId: '', answer: [] };
        const row = page.querySelector(`.lesson-quiz__item[data-question-id="${CSS.escape(question.id)}"]`);
        if (!row) return { questionId: question.id, answer: [] };
        const answer = question.type === 'fill-in-the-blank'
            ? [...row.querySelectorAll('.lesson-quiz__blank')].map(input => input.value.trim())
            : [...row.querySelectorAll('input:checked')].map(input => input.value);
        return { questionId: question.id, answer };
    }

    function answersEqual(question, left, right) {
        if (!question || !Array.isArray(left) || !Array.isArray(right)) return false;
        if (question.type === 'multiple-choice') {
            const normalizedLeft = [...left].sort();
            const normalizedRight = [...right].sort();
            return normalizedLeft.length === normalizedRight.length
                && normalizedLeft.every((value, index) => value === normalizedRight[index]);
        }
        return JSON.stringify(left) === JSON.stringify(right);
    }

    function isCurrentAnswerChecked() {
        const current = getQuestionAnswer();
        const checked = checkedAnswers.get(current.questionId);
        return Boolean(checked && answersEqual(renderedQuizQuestions[activeQuestionIndex], checked.answer, current.answer));
    }

    function clearStaleCheck() {
        const current = getQuestionAnswer();
        const checked = checkedAnswers.get(current.questionId);
        if (!checked || answersEqual(renderedQuizQuestions[activeQuestionIndex], checked.answer, current.answer)) return;
        checkedAnswers.delete(current.questionId);
        const row = page.querySelector(`.lesson-quiz__item[data-question-id="${CSS.escape(current.questionId)}"]`);
        const feedback = row?.querySelector('[data-instant-feedback]');
        if (feedback) {
            feedback.hidden = true;
            feedback.replaceChildren();
        }
    }

    function renderInstantFeedback(result) {
        const row = page.querySelector(`.lesson-quiz__item[data-question-id="${CSS.escape(result.questionId)}"]`);
        if (!row) return;
        const feedback = row.querySelector('[data-instant-feedback]');
        if (!feedback) return;
        feedback.classList.toggle('is-wrong', !result.isCorrect);
        const title = document.createElement('strong');
        title.textContent = result.isCorrect
            ? t('lesson.fb_correct', '✓ Chính xác')
            : t('lesson.fb_wrong', '✕ Chưa đúng');
        feedback.replaceChildren(title);
        if (!result.isCorrect && result.correctAnswer?.length) {
            const correct = document.createElement('p');
            correct.textContent = `${t('lesson.fb_correct_answer', 'Đáp án đúng')}: ${result.correctAnswer.join(', ')}`;
            feedback.appendChild(correct);
        }
        if (result.explanation) {
            const explanation = document.createElement('p');
            explanation.textContent = `${t('lesson.fb_explanation', 'Giải thích')}: ${result.explanation}`;
            feedback.appendChild(explanation);
        }
        if (result.translation) {
            const translation = document.createElement('p');
            translation.textContent = `${t('lesson.fb_translation', 'Dịch')}: ${result.translation}`;
            feedback.appendChild(translation);
        }
        feedback.hidden = false;
    }

    async function checkCurrentAnswer() {
        if (!state.lesson || !isQuestionAnswered()) {
            const firstInput = page.querySelector(`.lesson-quiz__item[data-question-id="${CSS.escape(renderedQuizQuestions[activeQuestionIndex]?.id || '')}"] input`);
            window.AppToast?.error(t('lesson.answer_required', 'Hãy trả lời câu này trước khi tiếp tục.'));
            firstInput?.focus();
            return false;
        }
        clearStaleCheck();
        if (isCurrentAnswerChecked()) return true;
        const answer = getQuestionAnswer();
        const button = $('[data-action="check-answer"]');
        if (button) button.disabled = true;
        try {
            const result = await window.AppApi.post(
                `/api/progress/lessons/${encodeURIComponent(state.lesson.lessonId)}/quiz/check`,
                answer
            );
            checkedAnswers.set(answer.questionId, { answer: answer.answer, result });
            renderInstantFeedback(result);
            updateGameStep();
            return true;
        } catch (error) {
            if (error.status === 409 && error.body?.code === 'contents_incomplete') {
                core.showContentsBlocked('quiz');
                return false;
            }
            if (error.status !== 401) window.AppToast?.error(error.message || t('lesson.quiz_submit_error', 'Không kiểm tra được đáp án.'));
            return false;
        } finally {
            if (button) button.disabled = false;
        }
    }

    function updateGameStep() {
        const rows = [...page.querySelectorAll('[data-quiz-questions] > .lesson-quiz__item')];
        const count = renderedQuizQuestions.length;
        const progress = $('[data-game-progress]');
        const progressLabel = $('[data-game-progress-label]');
        const progressBar = $('[data-game-progressbar]');
        const progressFill = $('[data-game-progress-fill]');
        const previous = $('[data-action="previous-question"]');
        const next = $('[data-action="next-question"]');
        const submit = $('[data-action="submit-quiz"]');
        if (!count) return;

        rows.forEach((row, index) => {
            const isCurrent = index === activeQuestionIndex;
            row.dataset.gameStepHidden = String(!isCurrent);
            if (isCurrent) row.removeAttribute('aria-hidden');
            else row.setAttribute('aria-hidden', 'true');
        });
        const correctSoFar = [...checkedAnswers.entries()].filter(([questionId, checked]) => {
            const index = renderedQuizQuestions.findIndex(q => q.id === questionId);
            return index >= 0 && checked.result?.isCorrect
                && answersEqual(renderedQuizQuestions[index], checked.answer, getQuestionAnswer(index).answer);
        }).length;
        const currentChecked = isCurrentAnswerChecked();
        const provisionalScore = Math.round((correctSoFar / count) * 100);
        if (progress) progress.hidden = false;
        if (progressLabel) progressLabel.textContent = `${t('ui.question', 'Câu hỏi')} ${activeQuestionIndex + 1} / ${count} · ${t('lesson.provisional_score', 'Điểm tạm tính')} ${provisionalScore}% (${correctSoFar}/${count})`;
        if (progressBar) {
            progressBar.setAttribute('aria-valuemax', String(count));
            progressBar.setAttribute('aria-valuenow', String(activeQuestionIndex + 1));
        }
        if (progressFill) progressFill.style.width = `${((activeQuestionIndex + 1) / count) * 100}%`;
        if (previous) previous.hidden = count < 2 || activeQuestionIndex === 0;
        if (next) next.hidden = count < 2 || activeQuestionIndex === count - 1 || !currentChecked;
        if (submit) submit.hidden = activeQuestionIndex !== count - 1 || !currentChecked;
        const check = $('[data-action="check-answer"]');
        if (check) check.hidden = currentChecked;
    }

    function moveQuestion(step) {
        if (step > 0 && !isCurrentAnswerChecked()) {
            window.AppToast?.error(t('lesson.check_before_continue', 'Hãy kiểm tra đáp án câu này trước khi tiếp tục.'));
            return false;
        }
        const nextIndex = activeQuestionIndex + step;
        if (nextIndex < 0 || nextIndex >= renderedQuizQuestions.length) return false;
        activeQuestionIndex = nextIndex;
        saveQuizDraft();
        updateGameStep();
        page.querySelector('[data-quiz-questions] > .lesson-quiz__item:not([data-game-step-hidden="true"])')?.querySelector('input')?.focus({ preventScroll: true });
        return true;
    }

    function renderQuizQuestions(lesson, restoreDraft = true) {
        quizStartedAt = Date.now();
        const listEl = $('[data-quiz-questions]');
        const formEl = $('[data-quiz-form]');
        const resultEl = $('[data-quiz-result]');
        const completeWrap = $('[data-lesson-complete-wrap]');
        if (!listEl || !formEl || !resultEl || !completeWrap) return;

        const resultLink = $('[data-quiz-result-link]');
        if (resultLink) resultLink.hidden = true;

        const hasQuiz = lesson.quiz.length > 0;
        const hasContent = lesson.contents.length > 0;

        if (!hasQuiz) {
            formEl.hidden = true;
            resultEl.hidden = true;
            const gameProgress = $('[data-game-progress]');
            if (gameProgress) gameProgress.hidden = true;
            completeWrap.hidden = !hasContent;
            const subtitle = $('[data-quiz-subtitle]');
            if (subtitle) {
                subtitle.dataset.i18n = 'lesson.complete_subtitle';
                subtitle.textContent = t('lesson.complete_subtitle', 'Bài học này không có trắc nghiệm. Hoàn thành hết các mục nội dung để mở khóa bài kế tiếp.');
            }
            core.updateCompleteLessonWrap();
            return;
        }

        completeWrap.hidden = true;
        resultEl.hidden = true;
        formEl.hidden = false;

        const settings = lesson.quizSettings || {};
        const shouldShuffleQ = Boolean(settings['shuffle-questions'] || settings['randomize-questions']);
        const shouldShuffleA = Boolean(settings['shuffle-answers']);
        renderedQuizQuestions = shouldShuffleQ ? shuffleCopy(lesson.quiz) : [...lesson.quiz];
        activeQuestionIndex = 0;
        checkedAnswers.clear();

        const typeLabels = {
            'single-choice': t('lesson.q_type_single', 'Chọn 1 đáp án'),
            'multiple-choice': t('lesson.q_type_multi', 'Chọn nhiều đáp án'),
            'true-false': t('lesson.q_type_tf', 'Đúng / Sai'),
            'fill-in-the-blank': t('lesson.q_type_blank', 'Điền vào chỗ trống')
        };

        listEl.replaceChildren(...renderedQuizQuestions.map((q, idx) => {
            const li = document.createElement('li');
            li.className = 'lesson-quiz__item';
            li.dataset.questionId = q.id;
            li.dataset.questionType = q.type;

            const head = document.createElement('div');
            head.className = 'lesson-quiz__q-head';
            const no = document.createElement('span');
            no.className = 'lesson-quiz__q-no';
            no.textContent = `${t('ui.question', 'Câu hỏi')} ${String(idx + 1).padStart(2, '0')}`;
            const kind = document.createElement('span');
            kind.className = 'lesson-quiz__q-type';
            kind.textContent = typeLabels[q.type] || q.type;
            head.append(no, kind);
            li.appendChild(head);

            if (q.audio || q.image) {
                const media = document.createElement('div');
                media.className = 'lesson-quiz__media';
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
                    img.alt = `${t('ui.question', 'Câu hỏi')} ${idx + 1}`;
                    img.loading = 'lazy';
                    media.appendChild(img);
                }
                li.appendChild(media);
            }

            if (q.text) {
                const pre = document.createElement('pre');
                pre.className = 'lesson-quiz__reading';
                pre.textContent = t('lesson.loading_reading', 'Đang tải đoạn đọc...');
                li.appendChild(pre);
                fetch(q.text)
                    .then(r => (r.ok ? r.text() : Promise.reject()))
                    .then(txt => { pre.textContent = txt; })
                    .catch(() => { pre.hidden = true; });
            }

            const prompt = document.createElement('p');
            prompt.className = 'lesson-quiz__prompt';
            prompt.lang = 'en';

            if (q.type === 'fill-in-the-blank') {
                const parts = String(q.question || '').split('<blank>');
                if (parts.length > 1) {
                    parts.forEach((part, partIdx) => {
                        if (part) prompt.appendChild(document.createTextNode(part));
                        if (partIdx < parts.length - 1) {
                            const input = document.createElement('input');
                            input.type = 'text';
                            input.className = 'lesson-quiz__blank';
                            input.autocomplete = 'off';
                            input.dataset.blankIndex = String(partIdx);
                            input.setAttribute('aria-label', `${t('ui.question', 'Câu hỏi')} ${idx + 1} (${partIdx + 1})`);
                            prompt.appendChild(input);
                        }
                    });
                    li.appendChild(prompt);
                } else {
                    prompt.textContent = q.question;
                    li.appendChild(prompt);
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.className = 'lesson-quiz__blank';
                    input.autocomplete = 'off';
                    input.dataset.blankIndex = '0';
                    input.setAttribute('aria-label', `${t('ui.question', 'Câu hỏi')} ${idx + 1}`);
                    li.appendChild(input);
                }
            } else {
                prompt.textContent = q.question;
                li.appendChild(prompt);

                const optionsWrap = document.createElement('div');
                optionsWrap.className = 'lesson-quiz__options';
                const inputType = q.type === 'multiple-choice' ? 'checkbox' : 'radio';
                const choices = q.type === 'true-false'
                    ? [
                        { value: 'true', label: t('lesson.tf_true', 'Đúng (True)') },
                        { value: 'false', label: t('lesson.tf_false', 'Sai (False)') }
                    ]
                    : (shouldShuffleA ? shuffleCopy(q.options || []) : (q.options || [])).map(opt => ({ value: opt, label: opt }));

                choices.forEach(choice => {
                    const label = document.createElement('label');
                    label.className = 'lesson-quiz__option';
                    const input = document.createElement('input');
                    input.type = inputType;
                    input.name = `quiz-q-${q.id}`;
                    input.value = choice.value;
                    const text = document.createElement('span');
                    text.textContent = choice.label;
                    label.append(input, text);
                    optionsWrap.appendChild(label);
                });
                li.appendChild(optionsWrap);
            }

            const feedback = document.createElement('div');
            feedback.className = 'lesson-quiz__instant-feedback';
            feedback.dataset.instantFeedback = '';
            feedback.hidden = true;
            feedback.setAttribute('aria-live', 'polite');
            li.appendChild(feedback);

            return li;
        }));
        if (restoreDraft) restoreQuizDraft();
        updateGameStep();
    }

    function renderQuizResult(submission) {
        const formEl = $('[data-quiz-form]');
        const resultEl = $('[data-quiz-result]');
        const scoreCard = resultEl?.querySelector('.lesson-quiz__score-card');
        const scoreEl = $('[data-quiz-score]');
        const titleEl = $('[data-quiz-result-title]');
        const metaEl = $('[data-quiz-result-meta]');
        const feedbackEl = $('[data-quiz-feedback]');
        if (!formEl || !resultEl || !feedbackEl) return;

        const attempt = submission.attempt;
        const subtitle = $('[data-quiz-subtitle]');
        if (subtitle) subtitle.textContent = t('lesson.quiz_subtitle', 'Hoàn thành từ 60% số câu trở lên để mở khóa bài tiếp theo.');
        const passed = attempt.score >= 60;
        try { sessionStorage.setItem(`${draftKey(state.lesson.lessonId)}:result`, JSON.stringify({ quizSignature: quizSignature(), submission })); } catch { /* Result is still visible for this page. */ }
        formEl.hidden = true;
        resultEl.hidden = false;
        try { sessionStorage.removeItem(draftKey(state.lesson.lessonId)); } catch { /* Ignore unavailable storage. */ }

        scoreCard?.classList.toggle('is-pass', passed);
        if (scoreEl) scoreEl.textContent = `${attempt.score}%`;
        if (titleEl) {
            titleEl.textContent = passed
                ? t('lesson.quiz_pass_title', 'Chúc mừng! Bạn đã đạt bài kiểm tra')
                : t('lesson.quiz_fail_title', 'Chưa đạt — hãy thử lại nhé');
        }
        if (metaEl) {
            metaEl.textContent = `${attempt.correctCount}/${attempt.totalCount} ${t('lesson.quiz_correct_unit', 'câu đúng')} · +${attempt.xpAwarded} XP`;
        }

        const qPromptMap = new Map(renderedQuizQuestions.map(q => [q.id, q.question]));
        feedbackEl.replaceChildren(...(submission.questions || []).map((res, idx) => {
            const li = document.createElement('li');
            li.className = `lesson-quiz__fb-item ${res.isCorrect ? 'is-correct' : 'is-wrong'}`;

            const head = document.createElement('div');
            head.className = 'lesson-quiz__fb-head';
            const title = document.createElement('span');
            title.textContent = `${String(idx + 1).padStart(2, '0')}. ${qPromptMap.get(res.questionId) || ''}`;
            const badge = document.createElement('span');
            badge.textContent = res.isCorrect
                ? t('lesson.fb_correct', '✓ Chính xác')
                : t('lesson.fb_wrong', '✕ Chưa đúng');
            head.append(title, badge);
            li.appendChild(head);

            const yourAns = document.createElement('p');
            yourAns.textContent = `${t('lesson.fb_your_answer', 'Bạn chọn')}: ${(res.userAnswer && res.userAnswer.length) ? res.userAnswer.join(', ') : t('lesson.fb_empty', '(bỏ trống)')}`;
            li.appendChild(yourAns);

            if (!res.isCorrect && res.correctAnswer?.length) {
                const rightAns = document.createElement('p');
                rightAns.textContent = `${t('lesson.fb_correct_answer', 'Đáp án đúng')}: ${res.correctAnswer.join(', ')}`;
                li.appendChild(rightAns);
            }
            if (res.translation) {
                const trans = document.createElement('p');
                trans.textContent = `${t('lesson.fb_translation', 'Dịch')}: ${res.translation}`;
                li.appendChild(trans);
            }
            if (res.explanation) {
                const exp = document.createElement('p');
                exp.textContent = `${t('lesson.fb_explanation', 'Giải thích')}: ${res.explanation}`;
                li.appendChild(exp);
            }
            return li;
        }));

        if (attempt.progress) {
            state.progress = attempt.progress;
            if (Array.isArray(attempt.progress.completedContentIds)) {
                state.completedContentIds = new Set(attempt.progress.completedContentIds);
            }
            core.renderProgressBadge();
            core.updateCompleteLessonWrap();
        }
    }

    async function linkResultPage(lessonId, submission, durationMs = null) {
        const link = $('[data-quiz-result-link]');
        if (!link || !window.QuizResult) return;
        const resolvedDurationMs = durationMs ?? (quizStartedAt ? Math.max(0, Date.now() - quizStartedAt) : null);
        await window.QuizResult.save(lessonId, submission, { durationMs: resolvedDurationMs });
        link.href = window.QuizResult.resultUrl(lessonId);
        link.hidden = false;
    }

    function restoreLatestQuizState(progress) {
        if (forceQuizRetry || !state.lesson || !state.lesson.quiz.length || progress.quizAttempts < 1 || !Number.isInteger(progress.lastQuizScore)) return;
        const resultLink = $('[data-quiz-result-link]');
        try {
            if (sessionStorage.getItem(draftKey(state.lesson.lessonId))) return;
            const saved = JSON.parse(sessionStorage.getItem(`${draftKey(state.lesson.lessonId)}:result`) || 'null');
            if (saved?.quizSignature === quizSignature()
                && saved.submission?.attempt?.score === progress.lastQuizScore
                && saved.submission.attempt?.progress?.quizAttempts === progress.quizAttempts
                && Array.isArray(saved.submission.questions)) {
                renderQuizResult(saved.submission);
                if (resultLink && window.QuizResult) {
                    resultLink.href = window.QuizResult.resultUrl(state.lesson.lessonId);
                    resultLink.hidden = false;
                }
                return;
            }
        } catch { /* Use server progress summary if cached result is unavailable. */ }

        const form = $('[data-quiz-form]');
        const result = $('[data-quiz-result]');
        if (!form || !result) return;
        form.hidden = true;
        result.hidden = false;
        if (resultLink && window.QuizResult) {
            resultLink.href = window.QuizResult.resultUrl(state.lesson.lessonId);
            resultLink.hidden = false;
        }
        const lastScore = progress.lastQuizScore ?? 0;
        const score = $('[data-quiz-score]');
        const title = $('[data-quiz-result-title]');
        const meta = $('[data-quiz-result-meta]');
        result.querySelector('.lesson-quiz__score-card')?.classList.toggle('is-pass', lastScore >= 60);
        if (score) score.textContent = `${lastScore}%`;
        if (title) title.textContent = lastScore >= 60
            ? t('lesson.quiz_pass_title', 'Chúc mừng! Bạn đã đạt bài kiểm tra')
            : t('lesson.quiz_fail_title', 'Chưa đạt — hãy thử lại nhé');
        if (meta) meta.textContent = `${t('lesson.restored_attempt', 'Đã khôi phục kết quả gần nhất')} · ${progress.quizAttempts} ${t('lesson.attempts', 'lần làm')}`;
        const retry = $('[data-action="retry-quiz"]');
        if (retry) retry.hidden = false;
        const subtitle = $('[data-quiz-subtitle]');
        if (subtitle) subtitle.textContent = t('lesson.restored_feedback_note', 'Phản hồi chi tiết từng câu chỉ hiển thị ngay sau khi nộp bài.');
    }

    $('[data-quiz-form]')?.addEventListener('submit', async event => {
        event.preventDefault();
        if (!state.lesson || renderedQuizQuestions.length === 0) return;
        if (activeQuestionIndex < renderedQuizQuestions.length - 1) {
            moveQuestion(1);
            return;
        }
        if (!isCurrentAnswerChecked()) {
            await checkCurrentAnswer();
            return;
        }
        const submitBtn = $('[data-action="submit-quiz"]');
        if (submitBtn) submitBtn.disabled = true;
        const form = $('[data-quiz-form]');
        if (form) form.querySelectorAll('input').forEach(input => { input.disabled = true; });
        try {
            const answers = collectQuizAnswers();
            const elapsedMs = quizStartedAt > 0 ? Math.max(0, Date.now() - quizStartedAt) : null;
            const durationSeconds = elapsedMs !== null ? Math.min(86400, Math.round(elapsedMs / 1000)) : null;
            const payload = durationSeconds === null ? { answers } : { answers, durationSeconds };
            const submission = await window.AppApi.post(
                `/api/progress/lessons/${encodeURIComponent(state.lesson.lessonId)}/quiz`,
                payload
            );
            forceQuizRetry = false;
            renderQuizResult(submission);
            await linkResultPage(state.lesson.lessonId, submission, elapsedMs);
            if (submission.attempt?.xpAwarded > 0) {
                window.AppToast?.success(`+${submission.attempt.xpAwarded} XP!`);
            }
        } catch (error) {
            if (error.status === 409 && error.body?.code === 'contents_incomplete') {
                core.showContentsBlocked('quiz');
                return;
            }
            if (error.status !== 401) {
                window.AppToast?.error(error.message || t('lesson.quiz_submit_error', 'Không nộp được bài kiểm tra.'));
            }
        } finally {
            if (submitBtn) submitBtn.disabled = false;
            const activeForm = $('[data-quiz-form]');
            if (activeForm && !activeForm.hidden) activeForm.querySelectorAll('input').forEach(input => { input.disabled = false; });
        }
    });

    $('[data-action="retry-quiz"]')?.addEventListener('click', async () => {
        if (!state.lesson) return;
        try {
            const latestQuiz = await window.AppApi.get(`/api/lessons/${encodeURIComponent(state.lesson.lessonId)}/quiz`);
            if (Array.isArray(latestQuiz)) {
                state.lesson.quiz = latestQuiz;
            }
        } catch { /* Giữ danh sách câu hỏi hiện có nếu lỗi mạng */ }
        const form = $('[data-quiz-form]');
        const result = $('[data-quiz-result]');
        if (result) result.hidden = true;
        if (form) form.hidden = false;
        if (form) form.querySelectorAll('input').forEach(input => { input.disabled = false; });
        try { sessionStorage.removeItem(draftKey(state.lesson.lessonId)); } catch { /* Ignore unavailable storage. */ }
        renderQuizQuestions(state.lesson, false);
    });

    $('[data-action="check-answer"]')?.addEventListener('click', checkCurrentAnswer);
    $('[data-action="previous-question"]')?.addEventListener('click', () => moveQuestion(-1));
    $('[data-action="next-question"]')?.addEventListener('click', () => moveQuestion(1));
    $('[data-quiz-form]')?.addEventListener('input', () => {
        clearStaleCheck();
        saveQuizDraft();
        updateGameStep();
    });
    $('[data-quiz-form]')?.addEventListener('change', () => {
        clearStaleCheck();
        saveQuizDraft();
        updateGameStep();
    });

    core.bindCompleteLesson();

    const run = () => core.load({
        requireProgress: true,
        onLesson: lesson => {
            core.renderBaseHeader(lesson, t('lesson.quiz_title', 'Bài kiểm tra cuối bài'));
            if (!core.isContentComplete()) {
                core.showContentsBlocked('quiz');
                return false;
            }
            if (forceQuizRetry) {
                try {
                    sessionStorage.removeItem(draftKey(lesson.lessonId));
                    const cleanUrl = new URL(window.location.href);
                    if (cleanUrl.searchParams.has('retry')) {
                        cleanUrl.searchParams.delete('retry');
                        window.history.replaceState(null, '', `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}`);
                    }
                } catch { /* Ignore unavailable history or storage. */ }
            }
            renderQuizQuestions(lesson);
        },
        onProgress: restoreLatestQuizState
    });

    $('[data-action="retry"]')?.addEventListener('click', run);
    run();
});
