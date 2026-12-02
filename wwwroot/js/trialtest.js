document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-trial-list]');
    if (!root) return;

    const form = root.querySelector('[data-filter-form]');
    const list = root.querySelector('[data-quiz-list]');
    const loading = root.querySelector('[data-loading]');
    const errorPanel = root.querySelector('[data-error]');
    const emptyPanel = root.querySelector('[data-empty]');
    const pagination = root.querySelector('[data-pagination]');
    const count = root.querySelector('[data-result-count]');
    const pageLabel = root.querySelector('[data-page-label]');
    const pageSize = 12;
    let activeRequest = 0;

    const labels = {
        categories: { vocabulary: 'Từ vựng', grammar: 'Ngữ pháp', listening: 'Nghe', speaking: 'Nói' },
        sources: { system: 'Hệ thống', community: 'Cộng đồng', mine: 'Của tôi' },
        statuses: { none: 'Chưa làm', in_progress: 'Đang làm dở', submitted: 'Đã nộp' }
    };

    function setFormFromUrl() {
        const params = new URLSearchParams(window.location.search);
        for (const field of form.elements) {
            if (field.name && params.has(field.name)) field.value = params.get(field.name);
        }
    }

    function buildParams(page) {
        const params = new URLSearchParams();
        for (const [key, value] of new FormData(form)) {
            if (String(value).trim()) params.set(key, String(value).trim());
        }
        params.set('page', String(page));
        params.set('pageSize', String(pageSize));
        return params;
    }

    function addText(parent, tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        node.textContent = text;
        parent.append(node);
        return node;
    }

    function renderCard(quiz) {
        const card = document.createElement('article');
        card.className = 'trial-card';

        const top = document.createElement('div');
        top.className = 'trial-card__top';
        const source = labels.sources[quiz.source] || 'Đề thi';
        addText(top, 'span', 'trial-tag trial-tag--source', source);
        if (quiz.cefrLevel) addText(top, 'span', 'trial-tag', quiz.cefrLevel);
        card.append(top);

        addText(card, 'h3', 'trial-card__title', quiz.title);
        if (quiz.topic || quiz.category) {
            addText(card, 'p', 'trial-card__topic', [quiz.topic, labels.categories[quiz.category] || quiz.category]
                .filter(Boolean).join(' · '));
        }
        if (quiz.description) addText(card, 'p', 'trial-card__description', quiz.description);

        const meta = document.createElement('dl');
        meta.className = 'trial-card__meta';
        const details = [
            ['Câu hỏi', `${quiz.questionCount} câu`],
            ['Thời gian', quiz.timeLimitSeconds ? formatDuration(quiz.timeLimitSeconds) : 'Không giới hạn'],
            ['Điểm đạt', `${quiz.passScore}%`]
        ];
        for (const [term, value] of details) {
            const pair = document.createElement('div');
            addText(pair, 'dt', '', term);
            addText(pair, 'dd', '', value);
            meta.append(pair);
        }
        card.append(meta);

        const footer = document.createElement('div');
        footer.className = 'trial-card__footer';
        const statusText = labels.statuses[quiz.myStatus] || labels.statuses.none;
        const status = addText(footer, 'span', `trial-status trial-status--${quiz.myStatus}`, statusText);
        if (quiz.myStatus === 'submitted' && quiz.myBestScore !== null) {
            status.textContent = `Đã nộp · cao nhất ${quiz.myBestScore}%`;
        }
        const link = document.createElement('a');
        link.className = 'trial-card__link';
        link.href = `/TrialTest/${encodeURIComponent(quiz.slug || quiz.id)}`;
        link.textContent = quiz.myStatus === 'in_progress' ? 'Tiếp tục' : 'Xem đề';
        footer.append(link);
        card.append(footer);
        return card;
    }

    function formatDuration(seconds) {
        const minutes = Math.round(seconds / 60);
        if (minutes < 60) return `${minutes} phút`;
        const hours = Math.floor(minutes / 60);
        const remainingMinutes = minutes % 60;
        return remainingMinutes ? `${hours} giờ ${remainingMinutes} phút` : `${hours} giờ`;
    }

    async function loadPage(page = 1, updateHistory = true) {
        const requestId = ++activeRequest;
        const params = buildParams(page);
        if (updateHistory) history.pushState(null, '', `${window.location.pathname}?${params}`);

        loading.hidden = false;
        errorPanel.hidden = true;
        emptyPanel.hidden = true;
        pagination.hidden = true;
        list.replaceChildren();

        try {
            const result = await AppApi.get(`/api/quizzes?${params}`);
            if (requestId !== activeRequest) return;

            loading.hidden = true;
            count.textContent = `${result.total} đề thi`;
            if (!result.items.length) {
                emptyPanel.hidden = false;
                return;
            }

            list.replaceChildren(...result.items.map(renderCard));
            const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));
            if (pageCount > 1) {
                pagination.hidden = false;
                pageLabel.textContent = `Trang ${result.page} / ${pageCount}`;
                root.querySelector('[data-page-prev]').disabled = result.page <= 1;
                root.querySelector('[data-page-next]').disabled = result.page >= pageCount;
            }
        } catch (requestError) {
            if (requestId !== activeRequest || requestError.status === 401) return;
            loading.hidden = true;
            errorPanel.hidden = false;
            root.querySelector('[data-error-message]').textContent = requestError.status === 0
                ? 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.'
                : requestError.message || 'Đã xảy ra lỗi khi tải đề thi.';
        }
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        loadPage(1);
    });
    form.addEventListener('reset', () => {
        requestAnimationFrame(() => {
            form.elements.scope.value = 'all';
            loadPage(1);
        });
    });
    root.querySelector('[data-retry]').addEventListener('click', () => {
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        loadPage(page, false);
    });
    root.querySelector('[data-page-prev]').addEventListener('click', () => {
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        if (page > 1) loadPage(page - 1);
    });
    root.querySelector('[data-page-next]').addEventListener('click', () => {
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        loadPage(page + 1);
    });
    window.addEventListener('popstate', () => {
        setFormFromUrl();
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        loadPage(page, false);
    });

    setFormFromUrl();
    loadPage(Number(new URLSearchParams(window.location.search).get('page')) || 1, false);
});
