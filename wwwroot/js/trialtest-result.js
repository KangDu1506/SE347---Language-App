// Trang kết quả bài thi thử (SCRUM-103). Dữ liệu: GET /api/quiz-attempts/{attemptId}.
document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-trial-result]');
    if (!root) return;

    const attemptId = root.dataset.attemptId;
    const $ = selector => root.querySelector(selector);
    const views = [...root.querySelectorAll('[data-view]')];

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function link(className, text, href) {
        const node = element('a', className, text);
        node.href = href;
        return node;
    }

    const hasText = value => typeof value === 'string' && value.trim().length > 0;
    const isSkipped = question => !Array.isArray(question?.userAnswer) || !question.userAnswer.some(hasText);

    function show(view) {
        views.forEach(node => { node.hidden = node.dataset.view !== view; });
        $('[data-view="loading"]').setAttribute('aria-busy', String(view === 'loading'));
    }

    function formatDate(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';
        return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
    }

    function formatClock(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) return '—';
        const total = Math.round(seconds);
        const hours = Math.floor(total / 3600);
        const minutes = Math.floor((total % 3600) / 60);
        const rest = String(total % 60).padStart(2, '0');
        return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
    }

    function formatElapsed(seconds) {
        if (!Number.isFinite(seconds) || seconds < 0) return '';
        const total = Math.round(seconds);
        const minutes = Math.floor(total / 60);
        const rest = total % 60;
        return minutes ? `${minutes} phút ${rest} giây` : `${rest} giây`;
    }

    function counts(data) {
        const questions = Array.isArray(data.questions) ? data.questions : [];
        const number = (value, fallback) => Number.isFinite(value) ? value : fallback;
        return {
            correct: number(data.correctCount, questions.filter(q => q.isCorrect === true).length),
            wrong: number(data.wrongCount, questions.filter(q => q.isCorrect === false && !isSkipped(q)).length),
            skipped: number(data.skippedCount, questions.filter(isSkipped).length),
            total: number(data.totalCount, questions.length)
        };
    }

    function setMessage(title, text, actions, foxy = 'foxy-sad') {
        $('[data-message-title]').textContent = title;
        $('[data-message-text]').textContent = text;
        $('[data-message-foxy]').setAttribute('href', `/images/mascot/foxy.svg#${foxy}`);
        $('[data-message-actions]').replaceChildren(...actions);
        show('message');
    }

    function retryButton() {
        const button = element('button', 'btn btn--ink', 'Thử lại');
        button.type = 'button';
        button.addEventListener('click', load);
        return button;
    }

    const quizPath = quiz => `/PracticeTest/${encodeURIComponent(quiz?.slug || quiz?.id || '')}`;

    function setCrumb(quiz) {
        const crumb = $('[data-crumb-quiz]');
        if (quiz?.id || quiz?.slug) crumb.href = quizPath(quiz);
        crumb.textContent = quiz?.title || 'Đề thi';
    }

    function renderRank(ranking) {
        const value = $('[data-rank-value]');
        const label = $('[data-rank-label]');
        const note = $('[data-rank-note]');
        const total = ranking && Number.isFinite(ranking.totalParticipants) ? ranking.totalParticipants : null;
        note.replaceChildren();
        label.textContent = total !== null ? `Hạng / ${total} thí sinh` : 'Hạng trên BXH';
        if (ranking && ranking.isPublic === false) {
            value.textContent = '—';
            note.append('Hồ sơ của bạn đang ẩn nên chưa lên BXH. ',
                link('trial-inline-link', 'Bật hồ sơ công khai', '/Account/Profile'));
        } else if (ranking && Number.isFinite(ranking.rank)) {
            value.textContent = `#${ranking.rank}`;
        } else {
            value.textContent = '—';
        }
    }

    function render(data) {
        const quiz = data.quiz || {};
        const path = quizPath(quiz);
        const c = counts(data);
        const score = Number.isFinite(data.score) ? data.score : (c.total ? Math.round(c.correct / c.total * 100) : 0);
        const passScore = Number.isFinite(quiz.passScore) ? quiz.passScore : null;
        const passed = typeof data.passed === 'boolean' ? data.passed : (passScore !== null ? score >= passScore : false);

        setCrumb(quiz);
        const hero = $('.result-hero');
        hero.dataset.passed = String(passed);
        hero.style.setProperty('--score', score);
        $('[data-score]').textContent = score;
        $('[data-score-ring]').setAttribute('aria-label', `${score} trên 100 phần trăm`);
        $('[data-foxy]').setAttribute('href', `/images/mascot/foxy.svg#${passed ? 'foxy-wave' : 'foxy-sad'}`);
        $('[data-quiz-heading]').textContent = quiz.title || 'Bài thi thử';
        $('[data-result-title]').textContent = passed ? 'Đạt' : 'Chưa đạt';
        $('[data-result-summary]').textContent = `Bạn trả lời đúng ${c.correct}/${c.total} câu.`;

        const badges = [];
        if (passScore !== null) {
            badges.push(element('li', passed ? 'result-badge result-badge--done' : 'result-badge', `Điểm đạt: ${passScore}%`));
        }
        const submitted = formatDate(data.submittedAt);
        if (submitted) badges.push(element('li', 'result-badge', `Nộp lúc ${submitted}`));
        $('[data-badges]').replaceChildren(...badges);

        $('[data-stat="correct"]').textContent = c.correct;
        $('[data-stat="wrong"]').textContent = c.wrong;
        $('[data-stat="skipped"]').textContent = c.skipped;
        const timeNode = $('[data-stat="time"]');
        timeNode.textContent = formatClock(data.durationSeconds);
        timeNode.title = formatElapsed(data.durationSeconds);
        $('[data-stat="xp"]').textContent = `+${Number.isFinite(data.xpAwarded) ? data.xpAwarded : 0}`;

        renderRank(data.ranking);

        $('[data-cta="review"]').href = `/PracticeTest/Review/${encodeURIComponent(data.attemptId ?? attemptId)}`;
        $('[data-cta="ranking"]').href = `${path}/Ranking`;
        const retake = $('[data-cta="retake"]');
        retake.href = `${path}/Take`;
        retake.hidden = quiz.allowRetake !== true;

        document.title = `Kết quả · ${quiz.title || 'Thi thử'} · Wordfox`;
        show('ready');
    }

    function renderError(error) {
        if (error.status === 401) return;
        const back = link('btn', 'Về danh sách', '/PracticeTest');
        if (error.status === 404) {
            setMessage('Không tìm thấy lượt làm bài', 'Lượt làm bài này không tồn tại hoặc đã bị xóa.', [back]);
        } else if (error.status === 403) {
            setMessage('Bạn không có quyền xem', 'Lượt làm bài này thuộc về tài khoản khác.', [back]);
        } else if (error.status === 0) {
            setMessage('Chưa tải được kết quả', 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.', [retryButton(), back]);
        } else {
            setMessage('Chưa tải được kết quả', error.message || 'Đã xảy ra lỗi khi tải kết quả.', [retryButton(), back]);
        }
    }

    async function load() {
        show('loading');
        try {
            const data = await AppApi.get(`/api/quiz-attempts/${encodeURIComponent(attemptId)}`);
            if (!data || typeof data !== 'object') throw new Error('Dữ liệu kết quả không hợp lệ.');
            const quiz = data.quiz || {};
            setCrumb(quiz);
            if (data.status === 'in_progress') {
                setMessage('Bài làm chưa nộp', 'Bạn chưa nộp bài này nên chưa có kết quả.',
                    [link('btn btn--ink', 'Tiếp tục làm bài', `${quizPath(quiz)}/Take`), link('btn', 'Về danh sách', '/PracticeTest')], 'foxy-wave');
                return;
            }
            if (data.status === 'abandoned') {
                window.TrialTestSession?.clear(quiz, data.attemptId ?? attemptId);
                setMessage('Lượt làm bài đã bị hủy', 'Lượt này không được chấm điểm.',
                    [link('btn btn--ink', 'Về trang đề thi', quizPath(quiz)), link('btn', 'Về danh sách', '/PracticeTest')]);
                return;
            }
            window.TrialTestSession?.clear(quiz, data.attemptId ?? attemptId);
            render(data);
        } catch (error) {
            renderError(error);
        }
    }

    load();
});
