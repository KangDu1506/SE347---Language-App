document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-trial-detail]');
    if (!root) return;

    const quizKey = root.dataset.quizKey;
    const loading = root.querySelector('[data-detail-loading]');
    const errorPanel = root.querySelector('[data-detail-error]');
    const content = root.querySelector('[data-detail-content]');
    const sourceLabels = { system: 'Hệ thống', community: 'Cộng đồng', mine: 'Của tôi' };
    const categoryLabels = { vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', listening: 'Nghe', speaking: 'Nói' };
    const t = (key, fallback) => window.AppI18n?.t?.(key, fallback) || fallback;

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function formatDuration(seconds) {
        if (seconds === null || seconds === undefined) return 'Không giới hạn';
        const minutes = Math.ceil(seconds / 60);
        if (minutes < 60) return `${minutes} phút`;
        const hours = Math.floor(minutes / 60);
        const remainingMinutes = minutes % 60;
        return remainingMinutes ? `${hours} giờ ${remainingMinutes} phút` : `${hours} giờ`;
    }

    function formatDate(value) {
        if (!value) return 'Không rõ';
        return new Intl.DateTimeFormat('vi-VN', {
            dateStyle: 'medium',
            timeStyle: 'short'
        }).format(new Date(value));
    }

    function formatElapsed(seconds) {
        if (seconds === null || seconds === undefined) return '—';
        const minutes = Math.floor(seconds / 60);
        const remainder = seconds % 60;
        return minutes ? `${minutes} phút ${remainder} giây` : `${remainder} giây`;
    }

    function appendPolicy(list, label, value, enabled) {
        const item = element('li');
        const mark = element('span', enabled ? 'trial-policy-mark is-enabled' : 'trial-policy-mark', enabled ? '✓' : '–');
        mark.setAttribute('aria-hidden', 'true');
        item.append(mark, element('span', '', `${label}: ${value}`));
        list.append(item);
    }

    function setError(title, message) {
        loading.hidden = true;
        content.hidden = true;
        errorPanel.hidden = false;
        root.querySelector('[data-detail-error-title]').textContent = title;
        root.querySelector('[data-detail-error-message]').textContent = message;
    }

    function renderActions(quiz) {
        const actions = root.querySelector('[data-detail-actions]');
        const quizPath = `/PracticeTest/${encodeURIComponent(quiz.slug || quiz.id)}`;
        actions.replaceChildren();

        const rankingLink = root.querySelector('[data-ranking-link]');
        rankingLink.href = `${quizPath}/Ranking`;

        if (quiz.isCreator) {
            const edit = element('a', 'btn btn--secondary trial-edit-link', 'Sửa đề');
            edit.href = `/CreateQuiz/${encodeURIComponent(quiz.id)}`;
            edit.setAttribute('aria-label', `Sửa đề ${quiz.title}`);
            actions.append(edit);
        }

        if (quiz.inProgress) {
            const resumeGroup = element('div', 'trial-detail-actions__resume');
            const resume = element('a', 'btn btn--ink btn--lg trial-primary-action', t('trial_take.detail_continue', 'Tiếp tục làm bài'));
            const query = new URLSearchParams({ attemptId: String(quiz.inProgress.attemptId) });
            resume.href = `${quizPath}/Take?${query}`;

            const restart = element('a', 'btn btn--secondary trial-restart-action', t('trial_take.detail_restart', 'Bắt đầu lại'));
            restart.href = `${quizPath}/Take?restart=1`;

            resumeGroup.append(resume, restart);
            actions.append(resumeGroup);
            return;
        }

        if (quiz.attemptsMe.length && !quiz.allowRetake) {
            const unavailable = element('span', 'btn btn--lg trial-primary-action is-disabled', 'Đã hoàn thành');
            unavailable.setAttribute('aria-disabled', 'true');
            actions.append(unavailable);
            return;
        }

        const start = element('a', 'btn btn--ink btn--lg trial-primary-action', quiz.attemptsMe.length ? 'Làm lại bài' : 'Bắt đầu làm bài');
        start.href = `${quizPath}/Take`;
        actions.append(start);
    }

    function renderHistory(quiz) {
        const body = root.querySelector('[data-history-list]');
        const historyWrap = root.querySelector('[data-history-wrap]');
        const empty = root.querySelector('[data-history-empty]');
        const attempts = quiz.attemptsMe || [];
        body.replaceChildren();
        root.querySelector('[data-attempt-count]').textContent = `${attempts.length} lượt đã nộp`;
        historyWrap.hidden = attempts.length === 0;
        empty.hidden = attempts.length > 0;

        for (const [index, attempt] of attempts.entries()) {
            const row = element('tr');
            row.append(element('td', 'trial-history-date', formatDate(attempt.submittedAt)));
            row.append(element('td', 'trial-history-score', `${attempt.score}%`));

            const result = element('td');
            result.append(element('span', attempt.passed ? 'trial-result-pill is-passed' : 'trial-result-pill is-failed',
                attempt.passed ? 'Đạt' : 'Chưa đạt'));
            result.append(element('span', 'trial-history-correct', `${attempt.correctCount}/${attempt.totalCount} câu đúng`));
            row.append(result);
            row.append(element('td', '', formatElapsed(attempt.durationSeconds)));
            row.append(element('td', '', `+${attempt.xpAwarded} XP`));

            const links = element('td', 'trial-history-links');
            const resultLink = element('a', '', 'Kết quả');
            resultLink.href = `/PracticeTest/Result/${encodeURIComponent(attempt.attemptId)}`;
            resultLink.setAttribute('aria-label', `Xem kết quả lượt ${index + 1}`);
            const reviewLink = element('a', '', 'Xem lại');
            reviewLink.href = `/PracticeTest/Review/${encodeURIComponent(attempt.attemptId)}`;
            reviewLink.setAttribute('aria-label', `Xem lại lượt ${index + 1}`);
            links.append(resultLink, reviewLink);
            row.append(links);
            body.append(row);
        }
    }

    function renderRanking(quiz) {
        const ranking = quiz.ranking;
        const summary = root.querySelector('[data-ranking-summary]');
        const topList = root.querySelector('[data-ranking-top]');
        topList.replaceChildren();

        if (!ranking || ranking.totalParticipants === 0) {
            summary.textContent = 'Chưa có thí sinh công khai trên bảng xếp hạng.';
            return;
        }

        const current = ranking.currentUser;
        summary.textContent = current?.rank
            ? `Bạn đang xếp hạng #${current.rank} với ${current.bestScore}% điểm.`
            : `${ranking.totalParticipants} thí sinh đã có kết quả công khai.`;

        for (const entry of (ranking.items || []).slice(0, 3)) {
            const item = element('li');
            item.append(element('span', 'trial-rank-number', `#${entry.rank}`));
            item.append(element('span', 'trial-rank-name', entry.displayName));
            item.append(element('strong', 'trial-rank-score', `${entry.bestScore}%`));
            topList.append(item);
        }
    }

    function render(quiz) {
        const tags = root.querySelector('[data-detail-tags]');
        tags.replaceChildren();
        tags.append(element('span', 'tag trial-tag trial-tag--source', sourceLabels[quiz.source] || 'Đề thi'));
        if (quiz.cefrLevel) tags.append(element('span', 'tag trial-tag', quiz.cefrLevel));
        if (quiz.visibility !== 'public') tags.append(element('span', 'tag trial-tag', quiz.isPublished ? quiz.visibility : 'Bản nháp'));

        root.querySelector('[data-detail-title]').textContent = quiz.title;
        const topic = [quiz.topic, categoryLabels[quiz.category] || quiz.category].filter(Boolean).join(' · ');
        const topicElement = root.querySelector('[data-detail-topic]');
        topicElement.textContent = topic;
        topicElement.hidden = !topic;
        const description = root.querySelector('[data-detail-description]');
        description.textContent = quiz.description || 'Đề thi chưa có mô tả.';

        const author = root.querySelector('[data-detail-author]');
        author.textContent = quiz.creator
            ? `Tác giả: ${quiz.creator.displayName} · @${quiz.creator.username}`
            : 'Tác giả: Wordfox';

        root.querySelector('[data-detail-question-count]').textContent = `${quiz.questionCount} câu`;
        root.querySelector('[data-detail-time-limit]').textContent = formatDuration(quiz.timeLimitSeconds);
        root.querySelector('[data-detail-pass-score]').textContent = `${quiz.passScore}%`;
        root.querySelector('[data-detail-xp]').textContent = `+${quiz.xpReward} XP`;

        const policy = root.querySelector('[data-detail-policy]');
        policy.replaceChildren();
        appendPolicy(policy, 'Làm lại', quiz.allowRetake ? 'Được phép' : 'Không cho phép', quiz.allowRetake);
        appendPolicy(policy, 'Trộn câu hỏi', quiz.shuffleQuestions ? 'Có' : 'Không', quiz.shuffleQuestions);
        appendPolicy(policy, 'Xem kết quả ngay', quiz.showResultsImmediately ? 'Có' : 'Không', quiz.showResultsImmediately);
        appendPolicy(policy, 'Xem giải thích', quiz.showExplanations ? 'Có' : 'Không', quiz.showExplanations);

        const resumeNotice = root.querySelector('[data-in-progress-notice]');
        if (quiz.inProgress) {
            const remaining = quiz.inProgress.remainingSeconds;
            resumeNotice.textContent = remaining === 0
                ? 'Lượt làm trước đã hết giờ và đang chờ được chốt. Hãy tiếp tục để xem trạng thái lượt thi.'
                : `Bạn có một lượt làm đang tạm dừng trong phiên này, bắt đầu lúc ${formatDate(quiz.inProgress.startedAt)}${remaining ? ` · còn khoảng ${formatDuration(remaining)}` : ''}.`;
            resumeNotice.hidden = false;
        } else {
            resumeNotice.hidden = true;
        }

        renderActions(quiz);
        renderHistory(quiz);
        renderRanking(quiz);
        document.title = `${quiz.title} · Wordfox`;
        loading.hidden = true;
        errorPanel.hidden = true;
        content.hidden = false;
    }

    async function load() {
        loading.hidden = false;
        errorPanel.hidden = true;
        content.hidden = true;

        try {
            const quiz = await AppApi.get(`/api/quizzes/${encodeURIComponent(quizKey)}`);
            // Chỉ giữ lượt làm bài trong phạm vi phiên hiện tại:
            // nếu lượt in_progress trên server không thuộc phiên trình duyệt này, tự hủy để bắt đầu sạch.
            if (quiz.inProgress && !window.TrialTestSession?.hasAttempt(quiz, quiz.inProgress.attemptId)) {
                try {
                    await AppApi.post(`/api/quiz-attempts/${encodeURIComponent(quiz.inProgress.attemptId)}/abandon`);
                } catch {
                    // Nếu không hủy được vẫn ẩn khỏi UI phiên mới; /Take?restart=true sẽ xử lý khi bắt đầu lại
                }
                window.TrialTestSession?.clear(quiz, quiz.inProgress.attemptId);
                quiz.inProgress = null;
            }
            render(quiz);
        } catch (error) {
            if (error.status === 401) return;
            if (error.status === 404) {
                setError('Không tìm thấy đề thi.', 'Đề có thể đã bị xóa, chưa được xuất bản hoặc bạn không có quyền truy cập.');
                return;
            }
            setError('Chưa tải được thông tin bài thi.', error.status === 0
                ? 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.'
                : error.message || 'Đã xảy ra lỗi khi tải đề thi.');
        }
    }

    root.querySelector('[data-detail-retry]').addEventListener('click', load);
    load();
});