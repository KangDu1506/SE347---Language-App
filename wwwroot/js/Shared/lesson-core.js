// Shared loader, state, and UI helpers for Lesson Overview (/Lesson/{id}),
// Study Content (/Lesson/{id}/Learn), and In-Lesson Quiz (/Lesson/{id}/Quiz).
(function () {
    const LESSON_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
    const CATEGORY_KEYS = {
        vocabulary: 'ui.vocabulary',
        grammar: 'ui.grammar',
        listening: 'ui.listening',
        speaking: 'study.cat_speaking'
    };

    const MESSAGES = {
        not_found: ['lesson.not_found_title', 'Không tìm thấy bài học', 'lesson.not_found_text', 'Bài học này không tồn tại hoặc đã bị gỡ. Hãy chọn bài khác ở trang Học tập.'],
        locked: ['lesson.locked_title', 'Bài học đang khóa', 'lesson.locked_text', 'Hoàn thành các bài trước trong lộ trình để mở bài này.'],
        inactive: ['lesson.inactive_title', 'Tài khoản không hoạt động', 'lesson.inactive_text', 'Tài khoản của bạn đang bị khóa hoặc đã xóa nên không mở được bài học.'],
        network: ['lesson.error_title', 'Không tải được bài học', 'lesson.network_text', 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.'],
        error: ['lesson.error_title', 'Không tải được bài học', 'lesson.error_text', 'Máy chủ đang gặp sự cố. Thử lại sau ít phút.']
    };

    const overviewUrl = id => `/Lesson/${encodeURIComponent(id)}`;
    const learnUrl = id => `/Lesson/${encodeURIComponent(id)}/Learn`;
    const flashcardUrl = id => `/Flashcard/${encodeURIComponent(id)}`;
    const quizUrl = id => `/Lesson/${encodeURIComponent(id)}/Quiz`;
    const resultUrl = id => `/Result/${encodeURIComponent(id)}`;

    function create(page) {
        const lessonId = page.dataset.lessonId || '';
        const $ = (selector, root = page) => root.querySelector(selector);
        const t = (key, fallback) => window.AppI18n?.t(key, fallback) || fallback;

        const state = {
            lessonId,
            lesson: null,
            progress: null,
            completedContentIds: new Set(),
            userScope: 'anonymous'
        };

        function setI18n(element, key, fallback) {
            if (!element) return;
            element.dataset.i18n = key;
            element.textContent = t(key, fallback);
        }

        function setText(selector, value) {
            const element = $(selector);
            if (element) element.textContent = value ?? '';
        }

        function show(viewState) {
            page.querySelectorAll('[data-state]').forEach(section => {
                section.hidden = section.dataset.state !== viewState;
            });
            $('[data-state="loading"]')?.setAttribute('aria-busy', String(viewState === 'loading'));
        }

        function showMessage(kind) {
            const [titleKey, title, textKey, text] = MESSAGES[kind] || MESSAGES.error;
            setI18n($('[data-message-title]'), titleKey, title);
            setI18n($('[data-message-text]'), textKey, text);
            const retryBtn = $('[data-action="retry"]');
            if (retryBtn) retryBtn.hidden = kind !== 'network' && kind !== 'error';
            show('message');
        }

        function renderBaseHeader(lesson, titlePrefix = null) {
            setText('[data-lesson-crumb]', lesson.name);
            setText('[data-lesson-name]', lesson.name);
            setText('[data-lesson-description]', lesson.description);
            setText('[data-lesson-level]', lesson.level);
            setText('[data-lesson-topic]', lesson.topic);

            const category = $('[data-lesson-category]');
            if (category) {
                const categoryKey = CATEGORY_KEYS[lesson.category];
                if (categoryKey) setI18n(category, categoryKey, lesson.category);
                else category.textContent = lesson.category;
            }

            const hasContent = lesson.contents.length > 0;
            const hasQuiz = lesson.quiz.length > 0;

            page.querySelectorAll('[data-back-to-lesson]').forEach(link => {
                link.href = overviewUrl(lesson.lessonId);
            });
            page.querySelectorAll('[data-action="open-learn"]').forEach(link => {
                link.href = learnUrl(lesson.lessonId);
                link.hidden = !hasContent;
            });
            page.querySelectorAll('[data-action="review"]').forEach(link => {
                link.href = flashcardUrl(lesson.lessonId);
                link.hidden = !hasContent;
            });
            page.querySelectorAll('[data-action="open-quiz"]').forEach(link => {
                link.href = quizUrl(lesson.lessonId);
                link.hidden = !hasQuiz;
            });

            const title = document.querySelector('title');
            title?.removeAttribute('data-i18n');
            document.title = titlePrefix ? `${titlePrefix} · ${lesson.name} · Wordfox` : `${lesson.name} · Wordfox`;
        }

        function renderProgressBadge() {
            const badge = $('[data-lesson-progress-badge]');
            if (!badge || !state.lesson) return;
            if (!state.progress) {
                badge.hidden = true;
                return;
            }
            const parts = [];
            if (state.progress.status === 'completed') {
                parts.push(t('lesson.status_completed', 'Đã hoàn thành'));
                badge.classList.add('is-completed');
            } else if (state.progress.status === 'in_progress') {
                parts.push(t('lesson.status_in_progress', 'Đang học'));
                badge.classList.remove('is-completed');
            } else {
                parts.push(t('lesson.status_not_started', 'Chưa bắt đầu'));
                badge.classList.remove('is-completed');
            }
            if (state.lesson.contents.length > 0) {
                parts.push(`${state.completedContentIds.size}/${state.lesson.contents.length} ${t('lesson.items', 'mục')}`);
            }
            if (typeof state.progress.bestQuizScore === 'number') {
                parts.push(`${t('lesson.best_score', 'Cao nhất')}: ${state.progress.bestQuizScore}%`);
            }
            badge.textContent = parts.join(' · ');
            badge.hidden = false;
        }

        function updateCompleteLessonWrap() {
            const completeBtn = $('[data-action="complete-lesson"]');
            const hint = $('[data-lesson-complete-hint]');
            if (!completeBtn || !state.lesson) return;
            const alreadyCompleted = state.progress?.status === 'completed';
            const allLearned = state.lesson.contents.length === 0
                || state.lesson.contents.every(item => state.completedContentIds.has(item.id));
            if (alreadyCompleted) {
                completeBtn.disabled = true;
                completeBtn.textContent = t('lesson.completed_btn', 'Đã hoàn thành bài học');
                if (hint) hint.textContent = t('lesson.completed_hint', 'Bạn đã hoàn thành toàn bộ nội dung bài học này.');
            } else {
                completeBtn.disabled = !allLearned;
                completeBtn.textContent = t('lesson.complete_btn', 'Hoàn thành bài học (+20 XP)');
                if (hint) {
                    hint.textContent = allLearned
                        ? t('lesson.complete_ready_hint', 'Bạn đã học hết các mục nội dung. Bấm để hoàn thành và nhận +20 XP!')
                        : `${t('lesson.complete_hint', 'Đánh dấu đã học hết các mục nội dung để hoàn thành bài học này.')} (${state.completedContentIds.size}/${state.lesson.contents.length})`;
                }
            }
        }

        function bindCompleteLesson(onCompleted) {
            $('[data-action="complete-lesson"]')?.addEventListener('click', async () => {
                if (!state.lesson) return;
                const btn = $('[data-action="complete-lesson"]');
                if (btn) btn.disabled = true;
                try {
                    const updated = await window.AppApi.post(`/api/progress/lessons/${encodeURIComponent(state.lesson.lessonId)}/complete`);
                    if (updated) {
                        state.progress = updated;
                        if (Array.isArray(updated.completedContentIds)) {
                            state.completedContentIds = new Set(updated.completedContentIds);
                        }
                        renderProgressBadge();
                        updateCompleteLessonWrap();
                        onCompleted?.(updated);
                        window.AppToast?.success(t('lesson.completed_toast', 'Đã hoàn thành bài học (+20 XP)!'));
                    }
                } catch (error) {
                    if (error.status !== 401) {
                        window.AppToast?.error(error.message || t('lesson.complete_error', 'Chưa thể hoàn thành bài học.'));
                    }
                    updateCompleteLessonWrap();
                }
            });
        }

        async function load({ onLesson, onProgress, markOpened = true } = {}) {
            if (!LESSON_ID_PATTERN.test(lessonId)) {
                showMessage('not_found');
                return;
            }
            if (!window.AppApi) {
                showMessage('error');
                return;
            }

            show('loading');
            try {
                try {
                    const { data } = await window.sb?.auth.getSession();
                    state.userScope = data?.session?.user?.id || 'anonymous';
                } catch { /* Local development can run without an authenticated Supabase session. */ }

                const lesson = await window.AppApi.get(`/api/lessons/${encodeURIComponent(lessonId)}`);
                lesson.contents = lesson.contents || [];
                lesson.quiz = lesson.quiz || [];
                state.lesson = lesson;
                state.progress = null;
                state.completedContentIds = new Set();

                await onLesson?.(lesson);
                renderProgressBadge();
                updateCompleteLessonWrap();
                show('ready');

                if (markOpened) {
                    window.AppApi.post(`/api/progress/lessons/${encodeURIComponent(lesson.lessonId)}/open`).catch(() => {});
                }

                try {
                    const progress = await window.AppApi.get(`/api/progress/lessons/${encodeURIComponent(lesson.lessonId)}`);
                    if (progress && Array.isArray(progress.completedContentIds)) {
                        state.progress = progress;
                        state.completedContentIds = new Set(progress.completedContentIds);
                        renderProgressBadge();
                        updateCompleteLessonWrap();
                        onProgress?.(progress);
                    }
                } catch {
                    // Bỏ qua nếu không tải được tiến độ; trang vẫn hoạt động bình thường
                }
            } catch (error) {
                if (error.status === 401) return;
                if (error.status === 404 || error.status === 400) showMessage('not_found');
                else if (error.status === 403) showMessage(error.body?.code === 'lesson_locked' ? 'locked' : 'inactive');
                else showMessage(error.status === 0 ? 'network' : 'error');
            }
        }

        return {
            state,
            $,
            t,
            setI18n,
            setText,
            show,
            showMessage,
            renderBaseHeader,
            renderProgressBadge,
            updateCompleteLessonWrap,
            bindCompleteLesson,
            load,
            urls: { overviewUrl, learnUrl, flashcardUrl, quizUrl, resultUrl }
        };
    }

    window.LessonCore = Object.freeze({
        LESSON_ID_PATTERN,
        overviewUrl,
        learnUrl,
        flashcardUrl,
        quizUrl,
        resultUrl,
        create
    });
})();
