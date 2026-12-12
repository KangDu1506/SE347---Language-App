// Trang xem lại bài thi thử (SCRUM-104). Dữ liệu: GET /api/quiz-attempts/{attemptId}.
document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-trial-review]');
    if (!root) return;

    const attemptId = root.dataset.attemptId;
    const BLANK = '<blank>';
    const FILTERS = ['all', 'correct', 'wrong', 'skipped'];
    const $ = selector => root.querySelector(selector);
    const views = [...root.querySelectorAll('[data-view]')];
    const state = { data: null, questions: [], hidden: false, showExplanations: true, filter: 'all' };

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
    const norm = value => String(value ?? '').trim().toLowerCase();
    const answers = value => Array.isArray(value) ? value : [];
    const isSkipped = question => !answers(question.userAnswer).some(hasText);
    const quizPath = quiz => `/PracticeTest/${encodeURIComponent(quiz?.slug || quiz?.id || '')}`;

    function show(view) {
        views.forEach(node => { node.hidden = node.dataset.view !== view; });
        $('[data-view="loading"]').setAttribute('aria-busy', String(view === 'loading'));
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

    function setCrumb(quiz) {
        const crumb = $('[data-crumb-quiz]');
        if (quiz?.id || quiz?.slug) crumb.href = quizPath(quiz);
        crumb.textContent = quiz?.title || 'Đề thi';
    }

    // Trạng thái hiển thị của một câu: skipped | correct | wrong | answered (đáp án đúng bị ẩn).
    function statusOf(question) {
        if (isSkipped(question)) return 'skipped';
        if (state.hidden || question.isCorrect === null || question.isCorrect === undefined) return 'answered';
        return question.isCorrect ? 'correct' : 'wrong';
    }

    function typeLabel(type) {
        return {
            'single-choice': 'Chọn một đáp án',
            'multiple-choice': 'Chọn nhiều đáp án',
            'true-false': 'Đúng hay sai',
            'fill-in-the-blank': 'Điền từ'
        }[type] || '';
    }

    const STATUS_TEXT = { correct: 'Đúng', wrong: 'Sai', skipped: 'Bỏ trống', answered: 'Đã trả lời' };

    function tagged(text, label) {
        const tag = element('span', 'trial-review-tag', label);
        return [text, tag];
    }

    function optionsFor(question) {
        const given = answers(question.options).filter(hasText);
        if (given.length) return given;
        return question.type === 'true-false' ? ['True', 'False'] : [];
    }

    function optionList(question, known) {
        const correct = new Set(answers(question.correctAnswer).map(norm));
        const picked = new Set(answers(question.userAnswer).map(norm));
        const list = element('ul', 'result-options');
        for (const option of optionsFor(question)) {
            const key = norm(option);
            const isCorrect = known && correct.has(key);
            const isPicked = picked.has(key);
            const item = element('li', 'result-option');
            item.lang = 'en';
            item.append(element('span', 'trial-review-option-text', option));
            let mark = '';
            if (isCorrect) { item.classList.add('trial-review-option--ok'); mark = '✓'; }
            else if (isPicked && known) { item.classList.add('trial-review-option--bad'); mark = '✗'; }
            else if (isPicked) item.classList.add('trial-review-option--chosen');
            if (mark) {
                const icon = element('span', 'trial-review-mark', mark);
                icon.setAttribute('aria-hidden', 'true');
                item.append(icon);
                item.append(element('span', 'visually-hidden', isCorrect ? (isPicked ? 'Bạn chọn, đúng' : 'Đáp án đúng') : 'Bạn chọn, sai'));
            }
            list.append(item);
        }
        return list;
    }

    function blankSentence(question, known) {
        const pieces = String(question.question ?? '').split(BLANK);
        const user = answers(question.userAnswer);
        const correct = answers(question.correctAnswer);
        const sentence = element('p', 'result-item__question trial-review-sentence');
        sentence.lang = 'en';
        const fixed = element('p', 'result-item__question trial-review-sentence trial-review-sentence--fix');
        fixed.lang = 'en';
        let anyWrong = false;
        pieces.forEach((piece, index) => {
            sentence.append(document.createTextNode(piece));
            fixed.append(document.createTextNode(piece));
            if (index === pieces.length - 1) return;
            const given = user[index];
            const filled = hasText(given);
            const match = known && filled && norm(given) === norm(correct[index]);
            const node = element('span', 'result-blank', filled ? given : '___');
            if (!filled) node.classList.add('result-blank--empty');
            if (known && filled) {
                node.classList.add(match ? 'trial-review-blank--ok' : 'trial-review-blank--bad');
                node.append(element('span', 'visually-hidden', match ? ' (đúng)' : ' (sai)'));
            }
            if (!match) anyWrong = true;
            sentence.append(node);
            fixed.append(hasText(correct[index]) ? element('mark', 'result-blank', correct[index]) : element('span', 'result-blank result-blank--empty', '___'));
        });
        return { sentence, fixed: known && anyWrong ? fixed : null };
    }

    function questionCard(question, number) {
        const status = statusOf(question);
        const known = status === 'correct' || status === 'wrong' || (status === 'skipped' && !state.hidden && Array.isArray(question.correctAnswer));
        const card = element('li', `sticker result-item trial-review-item trial-review-item--${status}`);
        card.dataset.status = status;
        if (status === 'correct') card.classList.add('result-item--correct');

        const head = element('div', 'result-item__head');
        head.append(element('span', 'result-item__number', `Câu ${number}`));
        if (typeLabel(question.type)) head.append(element('span', 'result-item__type', typeLabel(question.type)));
        head.append(element('span', `tag result-item__status trial-review-status--${status}`, STATUS_TEXT[status]));
        card.append(head);

        if (question.type === 'fill-in-the-blank') {
            const { sentence, fixed } = blankSentence(question, known);
            card.append(sentence);
            if (fixed) {
                card.append(element('p', 'trial-review-label', 'Câu đúng'));
                card.append(fixed);
            }
        } else {
            const text = element('p', 'result-item__question', String(question.question ?? '').replaceAll(BLANK, '___'));
            text.lang = 'en';
            card.append(text);
            const options = optionsFor(question);
            if (options.length) {
                card.append(optionList(question, known));
            } else {
                const list = element('dl', 'result-answers');
                const row = element('div', 'result-answer');
                row.append(element('dt', null, 'Bạn trả lời'), element('dd', null, answers(question.userAnswer).filter(hasText).join(', ') || 'Bỏ trống'));
                list.append(row);
                if (known) {
                    const fix = element('div', 'result-answer result-answer--fix');
                    fix.append(element('dt', null, 'Đáp án đúng'), element('dd', null, answers(question.correctAnswer).join(', ')));
                    list.append(fix);
                }
                card.append(list);
            }
            if (status === 'skipped') card.append(element('p', 'result-item__skipped', 'Bạn bỏ trống câu này.'));
        }

        if (state.showExplanations && (hasText(question.explanation) || hasText(question.translation))) {
            const box = element('div', 'result-explain');
            if (hasText(question.explanation)) {
                box.append(element('p', 'result-explain__label', 'Giải thích'));
                const en = element('p', 'result-explain__en', question.explanation.replaceAll(BLANK, '___'));
                en.lang = 'en';
                box.append(en);
            }
            if (hasText(question.translation)) {
                box.append(element('p', 'result-explain__label trial-review-translation-label', 'Dịch nghĩa'));
                box.append(element('p', 'result-explain__vi', question.translation.replaceAll(BLANK, '___')));
            }
            card.append(box);
        }
        return card;
    }

    function filterCounts() {
        const result = { all: state.questions.length, correct: 0, wrong: 0, skipped: 0 };
        state.questions.forEach(q => {
            const status = statusOf(q);
            if (status === 'correct' || status === 'wrong' || status === 'skipped') result[status] += 1;
        });
        return result;
    }

    function renderList() {
        const counts = filterCounts();
        const labels = { all: 'Tất cả', correct: 'Đúng', wrong: 'Sai', skipped: 'Bỏ trống' };
        root.querySelectorAll('[data-filter]').forEach(button => {
            const filter = button.dataset.filter;
            button.textContent = `${labels[filter]} (${counts[filter]})`;
            button.setAttribute('aria-pressed', String(filter === state.filter));
            button.disabled = state.hidden && (filter === 'correct' || filter === 'wrong');
        });

        const items = state.questions
            .map((question, index) => ({ question, number: Number.isFinite(question.order) ? question.order : index + 1 }))
            .filter(({ question }) => state.filter === 'all' || statusOf(question) === state.filter)
            .map(({ question, number }) => questionCard(question, number));
        $('[data-review-list]').replaceChildren(...items);

        const empty = $('[data-review-empty]');
        empty.hidden = items.length > 0;
        empty.textContent = {
            all: 'Đề này chưa có câu hỏi nào.',
            correct: 'Chưa có câu nào đúng. Làm lại một lượt nhé!',
            wrong: 'Không có câu nào sai. Tuyệt vời!',
            skipped: 'Bạn không bỏ trống câu nào.'
        }[state.filter];
    }

    function setFilter(filter) {
        if (!FILTERS.includes(filter)) filter = 'all';
        if (state.hidden && (filter === 'correct' || filter === 'wrong')) filter = 'all';
        state.filter = filter;
        const hash = filter === 'all' ? '' : `#${filter}`;
        try {
            history.replaceState(null, '', location.pathname + location.search + hash);
        } catch { /* URL hash là phần phụ, bỏ qua nếu trình duyệt chặn. */ }
        renderList();
    }

    function render(data) {
        const quiz = data.quiz || {};
        const questions = answers(data.questions).filter(q => q && typeof q === 'object')
            .slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        state.data = data;
        state.questions = questions;
        state.hidden = quiz.showResultsImmediately === false
            || (questions.length > 0 && questions.every(q => q.isCorrect === null || q.isCorrect === undefined));
        state.showExplanations = quiz.showExplanations !== false;

        setCrumb(quiz);
        $('[data-quiz-heading]').textContent = quiz.title || 'Bài thi thử';
        const parts = [];
        if (Number.isFinite(data.score)) parts.push(`Điểm ${data.score}%`);
        if (typeof data.passed === 'boolean') parts.push(data.passed ? 'Đạt' : 'Chưa đạt');
        parts.push(`${questions.length} câu`);
        $('[data-review-summary]').textContent = parts.join(' · ');
        $('[data-back-result]').href = `/PracticeTest/Result/${encodeURIComponent(data.attemptId ?? attemptId)}`;
        $('[data-hidden-notice]').hidden = !state.hidden;

        document.title = `Xem lại · ${quiz.title || 'Thi thử'} · Wordfox`;
        show('ready');
        setFilter(location.hash.replace('#', ''));
    }

    async function load() {
        show('loading');
        try {
            const data = await AppApi.get(`/api/quiz-attempts/${encodeURIComponent(attemptId)}`);
            if (!data || typeof data !== 'object') throw new Error('Dữ liệu bài làm không hợp lệ.');
            const quiz = data.quiz || {};
            setCrumb(quiz);
            if (data.status === 'in_progress') {
                setMessage('Bài làm chưa nộp', 'Bạn cần nộp bài trước khi xem lại.',
                    [link('btn btn--ink', 'Tiếp tục làm bài', `${quizPath(quiz)}/Take`), link('btn', 'Về danh sách', '/PracticeTest')], 'foxy-wave');
                return;
            }
            if (data.status === 'abandoned') {
                window.TrialTestSession?.clear(quiz, data.attemptId ?? attemptId);
                setMessage('Lượt làm bài đã bị hủy', 'Lượt này không có bài làm để xem lại.',
                    [link('btn btn--ink', 'Về trang đề thi', quizPath(quiz)), link('btn', 'Về danh sách', '/PracticeTest')]);
                return;
            }
            window.TrialTestSession?.clear(quiz, data.attemptId ?? attemptId);
            render(data);
        } catch (error) {
            if (error.status === 401) return;
            const back = link('btn', 'Về danh sách', '/PracticeTest');
            if (error.status === 404) setMessage('Không tìm thấy lượt làm bài', 'Lượt làm bài này không tồn tại hoặc đã bị xóa.', [back]);
            else if (error.status === 403) setMessage('Bạn không có quyền xem', 'Lượt làm bài này thuộc về tài khoản khác.', [back]);
            else if (error.status === 0) setMessage('Chưa tải được bài làm', 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.', [retryButton(), back]);
            else setMessage('Chưa tải được bài làm', error.message || 'Đã xảy ra lỗi khi tải bài làm.', [retryButton(), back]);
        }
    }

    root.addEventListener('click', event => {
        const button = event.target.closest('[data-filter]');
        if (!button || button.disabled || !state.data) return;
        setFilter(button.dataset.filter);
    });
    window.addEventListener('hashchange', () => { if (state.data) setFilter(location.hash.replace('#', '')); });

    load();
});
