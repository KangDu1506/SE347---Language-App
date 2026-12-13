// Tổng quan bài học (Pages/Lesson.cshtml): hiển thị metadata, tiến độ và thẻ dẫn tới
// các trang riêng: /Lesson/{id}/Learn, /Flashcard/{id}, /Lesson/{id}/Quiz và /Result/{id}.
document.addEventListener('DOMContentLoaded', () => {
    const page = document.querySelector('.lesson-page[data-lesson-view="overview"]');
    if (!page || !window.LessonCore) return;

    const core = window.LessonCore.create(page);
    const { state, $, t, setI18n, setText, urls } = core;

    // Giữ tương thích với bookmark/link cũ trỏ tới /Lesson/{id}?quiz=1, ?retry=1 hoặc #lesson-quiz
    const searchParams = new URLSearchParams(window.location.search);
    const forceRetry = searchParams.get('retry') === '1';
    const wantsQuiz = forceRetry || searchParams.get('quiz') === '1' || window.location.hash === '#lesson-quiz';
    if (wantsQuiz && window.LessonCore.LESSON_ID_PATTERN.test(state.lessonId)) {
        const target = `${urls.quizUrl(state.lessonId)}${forceRetry ? '?retry=1' : ''}`;
        window.location.replace(target);
        return;
    }

    function renderOverview(lesson) {
        core.renderBaseHeader(lesson);

        setText('[data-lesson-minutes]', lesson.estimatedMinutes);
        setText('[data-lesson-count]', lesson.contents.length);
        setText('[data-lesson-quiz]', lesson.quiz.length);
        const quizStat = $('[data-lesson-quiz-wrap]');
        if (quizStat) quizStat.hidden = lesson.quiz.length === 0;

        const hasContent = lesson.contents.length > 0;
        const hasQuiz = lesson.quiz.length > 0;

        const primaryCta = $('[data-action="primary-cta"]');
        if (primaryCta) {
            if (hasContent) {
                primaryCta.href = urls.learnUrl(lesson.lessonId);
                setI18n(primaryCta, 'lesson.start_learn', 'Bắt đầu học →');
                primaryCta.hidden = false;
            } else if (hasQuiz) {
                primaryCta.href = urls.quizUrl(lesson.lessonId);
                setI18n(primaryCta, 'lesson.open_quiz', 'Làm bài kiểm tra →');
                primaryCta.hidden = false;
            } else {
                primaryCta.hidden = true;
            }
        }

        const learnCard = $('[data-module="learn"]');
        const flashcardCard = $('[data-module="flashcard"]');
        const quizCard = $('[data-module="quiz"]');
        if (learnCard) learnCard.hidden = !hasContent;
        if (flashcardCard) flashcardCard.hidden = !hasContent;
        if (quizCard) quizCard.hidden = !hasQuiz;

        const empty = $('[data-lesson-empty]');
        if (empty) empty.hidden = hasContent || hasQuiz;

        const completeWrap = $('[data-lesson-complete-wrap]');
        if (completeWrap) completeWrap.hidden = true;

        renderModuleMeta();
    }

    function renderModuleMeta() {
        const lesson = state.lesson;
        if (!lesson) return;

        const progress = state.progress;
        const progressInfo = core.getContentProgress();
        const totalItems = progressInfo.total;
        const learnedCount = progressInfo.done;
        const practiceLocked = totalItems > 0 && !progressInfo.complete;

        const learnMeta = $('[data-module-learn-meta]');
        if (learnMeta && totalItems > 0) {
            learnMeta.textContent = progress
                ? `${learnedCount}/${totalItems} ${t('lesson.items', 'mục')}`
                : `${totalItems} ${t('lesson.items', 'mục')}`;
            learnMeta.classList.toggle('is-completed', progressInfo.complete && totalItems > 0);
        }

        const flashcardMeta = $('[data-module-flashcard-meta]');
        if (flashcardMeta && totalItems > 0) {
            flashcardMeta.textContent = `${totalItems} ${t('lesson.cards_unit', 'thẻ')}`;
        }

        const quizMeta = $('[data-module-quiz-meta]');
        const resultLink = $('[data-action="view-result"]');
        if (quizMeta && lesson.quiz.length > 0) {
            const parts = [`${lesson.quiz.length} ${t('lesson.questions', 'câu hỏi')}`];
            if (typeof progress?.bestQuizScore === 'number') {
                parts.push(`${t('lesson.best_score', 'Cao nhất')}: ${progress.bestQuizScore}%`);
            }
            quizMeta.textContent = parts.join(' · ');
            quizMeta.classList.toggle('is-completed', typeof progress?.bestQuizScore === 'number' && progress.bestQuizScore >= 60);
        }

        const lockBadgeText = core.formatTemplate(
            t('lesson.practice_locked_badge', 'Hoàn thành nội dung bài học ({done}/{total}) để mở khóa'),
            progressInfo
        );
        ['flashcard', 'quiz'].forEach(kind => {
            const card = $(`[data-module="${kind}"]`);
            if (!card) return;
            card.classList.toggle('is-locked', practiceLocked);
            const hint = card.querySelector('[data-module-lock-hint]');
            if (hint) {
                hint.hidden = !practiceLocked;
                hint.textContent = practiceLocked ? lockBadgeText : '';
            }
        });

        if (resultLink) {
            const hasAttempts = Boolean(progress && progress.quizAttempts > 0);
            resultLink.hidden = !hasAttempts;
            if (hasAttempts) resultLink.href = urls.resultUrl(lesson.lessonId);
        }

        core.syncPracticeGate();
    }

    function setPagerLink(link, lesson) {
        if (!link) return;
        if (!lesson) {
            link.hidden = true;
            return;
        }
        link.href = urls.overviewUrl(lesson.lessonId);
        const nameEl = link.querySelector('[data-pager-name]');
        if (nameEl) nameEl.textContent = lesson.name;
        link.hidden = false;
    }

    function applyPager(prevLesson, nextLesson, isNextLocked) {
        setPagerLink($('[data-lesson-prev]'), prevLesson);
        const nextLink = $('[data-lesson-next]');
        setPagerLink(nextLink, nextLesson);
        if (nextLesson && nextLink) {
            if (isNextLocked) {
                nextLink.setAttribute('aria-disabled', 'true');
                nextLink.title = t('lesson.next_locked', 'Hoàn thành nội dung bài hiện tại để mở bài tiếp theo.');
                nextLink.classList.add('is-locked');
            } else {
                nextLink.removeAttribute('aria-disabled');
                nextLink.removeAttribute('title');
                nextLink.classList.remove('is-locked');
            }
        }
    }

    async function loadPager(id) {
        try {
            const paths = await window.AppApi.get('/api/learning-paths');
            if (Array.isArray(paths)) {
                for (const path of paths) {
                    const board = await window.AppApi.get(`/api/learning-paths/${encodeURIComponent(path.id)}/board`);
                    const nodes = Array.isArray(board?.nodes) ? board.nodes : [];
                    const current = nodes.find(node => node.lessonId === id);
                    if (!current) continue;

                    let prevNode = null;
                    let nextNode = null;
                    if (!current.isBranch) {
                        const mainNodes = nodes.filter(node => !node.isBranch).sort((a, b) => a.column - b.column);
                        const idx = mainNodes.findIndex(node => node.lessonId === id);
                        prevNode = idx > 0 ? mainNodes[idx - 1] : null;
                        nextNode = idx >= 0 && idx < mainNodes.length - 1 ? mainNodes[idx + 1] : null;
                    } else {
                        const branchNodes = nodes
                            .filter(node => node.isBranch && node.branchId === current.branchId)
                            .sort((a, b) => a.column - b.column);
                        const idx = branchNodes.findIndex(node => node.lessonId === id);
                        prevNode = idx > 0
                            ? branchNodes[idx - 1]
                            : nodes.find(node => current.prerequisites?.includes(node.lessonId)) || null;
                        nextNode = idx >= 0 && idx < branchNodes.length - 1 ? branchNodes[idx + 1] : null;
                    }

                    applyPager(prevNode, nextNode, nextNode?.state === 'locked');
                    return;
                }
            }

            const lessons = await window.AppApi.get('/api/lessons');
            const index = lessons.findIndex(lesson => lesson.lessonId === id);
            if (index < 0) return;
            const nextLesson = lessons[index + 1];
            applyPager(lessons[index - 1], nextLesson, Boolean(nextLesson?.isLocked));
        } catch {
            // Không có danh sách thì ẩn điều hướng, trang bài vẫn dùng bình thường
        }
    }

    $('[data-lesson-next]')?.addEventListener('click', event => {
        if (event.currentTarget.getAttribute('aria-disabled') === 'true') event.preventDefault();
    });

    core.bindCompleteLesson(() => {
        renderModuleMeta();
        if (state.lesson) loadPager(state.lesson.lessonId);
    });

    const run = () => core.load({
        onLesson: lesson => {
            renderOverview(lesson);
            loadPager(lesson.lessonId);
        },
        onProgress: progress => {
            renderModuleMeta();
            if (state.lesson && progress?.status === 'completed') {
                loadPager(state.lesson.lessonId);
            }
        }
    });

    window.addEventListener('app:languagechange', () => {
        if (state.lesson) renderModuleMeta();
    });

    $('[data-action="retry"]')?.addEventListener('click', run);
    run();
});
