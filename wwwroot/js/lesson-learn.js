// Trang nội dung học của bài (Pages/LessonLearn.cshtml, /Lesson/{id}/Learn).
// Hiển thị từng mục từ vựng/ngữ pháp/nghe hiểu, phát âm thanh/TTS và đánh dấu đã học.
document.addEventListener('DOMContentLoaded', () => {
    const page = document.querySelector('.lesson-page[data-lesson-view="learn"]');
    if (!page || !window.LessonCore) return;

    const core = window.LessonCore.create(page);
    const { state, $, t } = core;

    const speech = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window ? window.speechSynthesis : null;
    const player = new Audio();
    let playingButton = null;

    function resetAudioButton() {
        playingButton?.setAttribute('aria-pressed', 'false');
        playingButton = null;
    }

    function stopAll() {
        player.pause();
        speech?.cancel();
        resetAudioButton();
    }

    function audioError(button) {
        if (playingButton === button) resetAudioButton();
        window.AppToast?.error(t('lesson.audio_error', 'Không phát được âm thanh của mục này.'));
    }

    function englishVoice() {
        const voices = speech.getVoices().filter(voice => /^en[-_]/i.test(voice.lang));
        return voices.find(voice => /^en[-_]US/i.test(voice.lang)) || voices[0] || null;
    }

    function speak(button, text) {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-US';
        utterance.voice = englishVoice();
        utterance.rate = 0.9;
        utterance.onend = () => { if (playingButton === button) resetAudioButton(); };
        utterance.onerror = event => {
            if (event.error === 'canceled' || event.error === 'interrupted') return;
            audioError(button);
        };
        speech.speak(utterance);
    }

    player.addEventListener('ended', resetAudioButton);
    window.addEventListener('pagehide', stopAll);

    function chips(container, words) {
        container.replaceChildren(...words.map(word => {
            const chip = document.createElement('span');
            chip.textContent = word;
            return chip;
        }));
    }

    function renderItem(item, index) {
        const node = $('#lesson-item-template').content.firstElementChild.cloneNode(true);
        const field = name => node.querySelector(`[data-field="${name}"]`);

        const number = String(index + 1).padStart(2, '0');
        node.dataset.contentId = item.id || '';
        field('no').textContent = number;
        field('side').dataset.no = number;
        field('content').textContent = item.content;
        field('definition-vi').textContent = item['definition-vi'];
        field('definition-en').textContent = item['definition-en'];

        const bre = item['pronunciation-bre'];
        const name = item['pronunciation-name'];
        if (bre || name) {
            const ipa = field('ipa');
            const parts = [['UK', bre], ['US', name]].filter(([, value]) => value);
            ipa.replaceChildren(...parts.flatMap(([label, value], i) => {
                const tag = document.createElement('b');
                tag.textContent = label;
                return [...(i ? [document.createTextNode(' · ')] : []), tag, document.createTextNode(value)];
            }));
            ipa.hidden = false;
        }

        const audio = field('audio');
        if (item.audio) {
            audio.dataset.src = item.audio;
            audio.hidden = false;
        } else if (speech) {
            audio.dataset.speak = item.content;
            audio.hidden = false;
        }

        if (item.image) {
            const image = field('image');
            image.src = item.image;
            image.alt = item.content;
            image.hidden = false;
        }

        const examples = item.examples || [];
        if (examples.length) {
            field('examples').replaceChildren(...examples.map(example => {
                const li = document.createElement('li');
                const term = document.createElement('q');
                term.lang = 'en';
                term.textContent = example.term;
                const translation = document.createElement('small');
                translation.textContent = example.translation;
                li.append(term, translation);
                return li;
            }));
            field('examples-wrap').hidden = false;
        }

        const synonyms = item.synonyms || [];
        const antonyms = item.antonyms || [];
        if (synonyms.length) { chips(field('synonyms'), synonyms); field('synonyms-wrap').hidden = false; }
        if (antonyms.length) { chips(field('antonyms'), antonyms); field('antonyms-wrap').hidden = false; }

        const hasOxford = /^https?:\/\//i.test(item['oxford-link'] || '');
        if (hasOxford) {
            const oxford = field('oxford');
            oxford.href = item['oxford-link'];
            oxford.hidden = false;
        }
        field('foot').hidden = !synonyms.length && !antonyms.length && !hasOxford;

        const completeBtn = field('complete-btn');
        if (completeBtn) {
            if (item.id) {
                completeBtn.dataset.contentId = item.id;
            } else {
                field('progress-wrap').hidden = true;
            }
        }

        return node;
    }

    function syncContentButtons() {
        page.querySelectorAll('[data-field="complete-btn"]').forEach(btn => {
            const done = state.completedContentIds.has(btn.dataset.contentId);
            btn.setAttribute('aria-pressed', String(done));
            btn.dataset.i18n = done ? 'lesson.learned' : 'lesson.mark_learned';
            btn.textContent = done
                ? t('lesson.learned', '✓ Đã học')
                : t('lesson.mark_learned', 'Đánh dấu đã học');
        });
        core.updateCompleteLessonWrap();
        core.syncPracticeGate();
        syncNextLessonButton();

        const outro = $('[data-lesson-outro]');
        if (outro && state.lesson) {
            const progressInfo = core.getContentProgress();
            const locked = progressInfo.total > 0 && !progressInfo.complete;
            outro.classList.toggle('is-locked', locked);
            const outroTitle = $('[data-outro-title]');
            const outroText = $('[data-outro-text]');
            if (locked) {
                core.setI18n(outroTitle, 'lesson.outro_locked_title', 'Hoàn thành nội dung để mở Flashcard & Kiểm tra');
                if (outroText) {
                    outroText.removeAttribute('data-i18n');
                    outroText.textContent = core.formatTemplate(
                        t('lesson.outro_locked_text', 'Đánh dấu đã học tất cả các mục phía trên ({done}/{total}) để mở khóa Flashcard và Bài kiểm tra cuối bài.'),
                        progressInfo
                    );
                }
            } else {
                core.setI18n(outroTitle, 'lesson.outro_title', 'Học xong rồi? Ôn ngay cho nhớ lâu!');
                core.setI18n(outroText, 'lesson.review_text', 'Lật thẻ để nhớ từng mục trong bài, rồi làm câu hỏi kiểm tra.');
            }
        }
    }

    let nextLessonTarget = null;

    async function loadNextLesson(id) {
        const nextBtn = $('[data-action="next-lesson"]');
        if (!nextBtn) return;
        nextLessonTarget = null;
        try {
            const paths = await window.AppApi.get('/api/learning-paths');
            if (Array.isArray(paths)) {
                for (const path of paths) {
                    const board = await window.AppApi.get(`/api/learning-paths/${encodeURIComponent(path.id)}/board`);
                    const nodes = Array.isArray(board?.nodes) ? board.nodes : [];
                    const current = nodes.find(node => node.lessonId === id);
                    if (!current) continue;

                    let nextNode = null;
                    if (!current.isBranch) {
                        const mainNodes = nodes.filter(node => !node.isBranch).sort((a, b) => a.column - b.column);
                        const idx = mainNodes.findIndex(node => node.lessonId === id);
                        nextNode = idx >= 0 && idx < mainNodes.length - 1 ? mainNodes[idx + 1] : null;
                    } else {
                        const branchNodes = nodes
                            .filter(node => node.isBranch && node.branchId === current.branchId)
                            .sort((a, b) => a.column - b.column);
                        const idx = branchNodes.findIndex(node => node.lessonId === id);
                        nextNode = idx >= 0 && idx < branchNodes.length - 1 ? branchNodes[idx + 1] : null;
                    }
                    nextLessonTarget = nextNode ? { lessonId: nextNode.lessonId, name: nextNode.name } : null;
                    syncNextLessonButton();
                    return;
                }
            }
        } catch {
            // Bỏ qua nếu không tải được lộ trình
        }
        syncNextLessonButton();
    }

    function syncNextLessonButton() {
        const nextBtn = $('[data-action="next-lesson"]');
        if (!nextBtn) return;
        const unlocked = Boolean(nextLessonTarget && core.isContentComplete());
        nextBtn.hidden = !unlocked;
        if (unlocked) {
            nextBtn.href = core.urls.overviewUrl(nextLessonTarget.lessonId);
            nextBtn.title = nextLessonTarget.name || '';
        }
    }

    function renderLearn(lesson) {
        core.renderBaseHeader(lesson, t('lesson.content_title', 'Nội dung bài học'));

        $('[data-lesson-items]').replaceChildren(...lesson.contents.map(renderItem));
        $('[data-lesson-empty]').hidden = lesson.contents.length > 0;

        const outro = $('[data-lesson-outro]');
        if (outro) outro.hidden = lesson.contents.length === 0;

        const completeWrap = $('[data-lesson-complete-wrap]');
        if (completeWrap) completeWrap.hidden = true;

        syncContentButtons();
        loadNextLesson(lesson.lessonId);
    }

    page.addEventListener('click', async event => {
        const completeBtn = event.target.closest('[data-field="complete-btn"]');
        if (completeBtn && state.lesson && completeBtn.dataset.contentId) {
            const contentId = completeBtn.dataset.contentId;
            if (state.completedContentIds.has(contentId)) return;
            const wasComplete = core.isContentComplete();
            completeBtn.disabled = true;
            try {
                const updated = await window.AppApi.post(
                    `/api/progress/lessons/${encodeURIComponent(state.lesson.lessonId)}/contents/${encodeURIComponent(contentId)}/complete`
                );
                if (updated && Array.isArray(updated.completedContentIds)) {
                    state.progress = updated;
                    state.completedContentIds = new Set(updated.completedContentIds);
                    syncContentButtons();
                    syncNextLessonButton();
                    core.renderProgressBadge();
                    if (!wasComplete && core.isContentComplete()) {
                        window.AppToast?.success(t('lesson.practice_unlocked_toast', 'Đã hoàn thành toàn bộ nội dung bài học! Flashcard, Bài kiểm tra và bài tiếp theo đã được mở khóa.'));
                    } else {
                        window.AppToast?.success(t('lesson.content_saved', 'Đã ghi nhận mục đã học (+5 XP).'));
                    }
                }
            } catch (error) {
                if (error.status !== 401) {
                    window.AppToast?.error(error.message || t('lesson.save_error', 'Không lưu được tiến độ.'));
                }
            } finally {
                completeBtn.disabled = false;
            }
            return;
        }

        const button = event.target.closest('[data-field="audio"]');
        if (!button) return;
        const wasPlaying = playingButton === button;
        stopAll();
        if (wasPlaying) return;

        playingButton = button;
        button.setAttribute('aria-pressed', 'true');
        if (button.dataset.src) {
            player.src = button.dataset.src;
            player.play().catch(error => {
                if (error?.name === 'AbortError') return;
                audioError(button);
            });
        } else {
            speak(button, button.dataset.speak);
        }
    });

    core.bindCompleteLesson();

    const run = () => core.load({
        onLesson: renderLearn,
        onProgress: syncContentButtons
    });

    window.addEventListener('app:languagechange', () => {
        if (state.lesson) syncContentButtons();
    });

    $('[data-action="retry"]')?.addEventListener('click', run);
    run();
});
