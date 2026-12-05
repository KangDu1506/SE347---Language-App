document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-trial-list]');
    if (!root) return;

    const form = root.querySelector('[data-filter-form]');
    const list = root.querySelector('[data-quiz-list]');
    const loading = root.querySelector('[data-loading]');
    const errorPanel = root.querySelector('[data-error]');
    const errorMessageEl = root.querySelector('[data-error-message]');
    const emptyPanel = root.querySelector('[data-empty]');
    const pagination = root.querySelector('[data-pagination]');
    const count = root.querySelector('[data-result-count]');
    const pageLabel = root.querySelector('[data-page-label]');
    const pageSize = 12;
    let activeRequest = 0;
    let lastResult = null;
    let lastError = null;

    const t = (key, fallback, params) => {
        let text = window.AppI18n?.t(key, fallback) || fallback;
        if (params && typeof text === 'string') {
            Object.entries(params).forEach(([k, v]) => {
                text = text.replaceAll(`{${k}}`, String(v));
            });
        }
        return text;
    };

    const categoryLabel = (category) => {
        const map = {
            vocabulary: ['trial.category_vocabulary', 'Từ vựng'],
            grammar: ['trial.category_grammar', 'Ngữ pháp'],
            listening: ['trial.category_listening', 'Nghe'],
            speaking: ['trial.category_speaking', 'Nói']
        };
        const entry = map[category];
        return entry ? t(entry[0], entry[1]) : category;
    };

    const sourceLabel = (source) => {
        const map = {
            system: ['trial.scope_system', 'Hệ thống'],
            community: ['trial.scope_public', 'Cộng đồng'],
            mine: ['trial.scope_mine', 'Của tôi']
        };
        const entry = map[source];
        return entry ? t(entry[0], entry[1]) : t('trial.results_heading', 'Đề thi');
    };

    const statusLabel = (status) => {
        const map = {
            none: ['trial.status_none', 'Chưa làm'],
            in_progress: ['trial.status_in_progress', 'Đang làm dở'],
            submitted: ['trial.status_submitted', 'Đã nộp']
        };
        const entry = map[status] || map.none;
        return t(entry[0], entry[1]);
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
        card.className = 'sticker trial-card';

        const top = document.createElement('div');
        top.className = 'trial-card__top';
        const sourceKey = ['system', 'community', 'mine'].includes(quiz.source) ? quiz.source : 'system';
        addText(top, 'span', `trial-tag trial-tag--source trial-tag--source-${sourceKey}`, sourceLabel(quiz.source));
        if (quiz.cefrLevel) addText(top, 'span', 'trial-tag trial-tag--level', quiz.cefrLevel);
        if (quiz.category) addText(top, 'span', 'trial-tag trial-tag--category', categoryLabel(quiz.category));
        card.append(top);

        addText(card, 'h3', 'trial-card__title', quiz.title);
        if (quiz.topic) {
            addText(card, 'p', 'trial-card__topic', quiz.topic);
        }
        if (quiz.description) addText(card, 'p', 'trial-card__description', quiz.description);

        const meta = document.createElement('dl');
        meta.className = 'trial-card__meta';
        const details = [
            [t('trial.meta_questions', 'Câu hỏi'), t('trial.meta_questions_value', '{count} câu', { count: quiz.questionCount })],
            [t('trial.meta_time', 'Thời gian'), quiz.timeLimitSeconds ? formatDuration(quiz.timeLimitSeconds) : t('trial.meta_unlimited', 'Không giới hạn')],
            [t('trial.meta_pass', 'Điểm đạt'), `${quiz.passScore}%`]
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
        const statusKey = quiz.myStatus || 'none';
        const status = addText(footer, 'span', `trial-status trial-status--${statusKey}`, statusLabel(statusKey));
        if (statusKey === 'submitted' && quiz.myBestScore !== null && quiz.myBestScore !== undefined) {
            status.textContent = t('trial.status_best', 'Đã nộp · cao nhất {score}%', { score: quiz.myBestScore });
        }
        const link = document.createElement('a');
        link.className = 'trial-card__link';
        link.href = `/TrialTest/${encodeURIComponent(quiz.slug || quiz.id)}`;
        link.textContent = statusKey === 'in_progress'
            ? `${t('trial.action_continue', 'Tiếp tục')} →`
            : `${t('trial.action_view', 'Xem đề')} →`;
        footer.append(link);
        card.append(footer);
        return card;
    }

    function formatDuration(seconds) {
        const minutes = Math.round(seconds / 60);
        if (minutes < 60) return t('trial.duration_min', '{min} phút', { min: minutes });
        const hours = Math.floor(minutes / 60);
        const remainingMinutes = minutes % 60;
        return remainingMinutes
            ? t('trial.duration_hour_min', '{hour} giờ {min} phút', { hour: hours, min: remainingMinutes })
            : t('trial.duration_hour', '{hour} giờ', { hour: hours });
    }

    function renderLoadedResult(result) {
        count.textContent = t('trial.results_count', '{count} đề thi', { count: result.total });
        if (!result.items.length) {
            emptyPanel.hidden = false;
            pagination.hidden = true;
            list.replaceChildren();
            return;
        }

        emptyPanel.hidden = true;
        list.replaceChildren(...result.items.map(renderCard));
        const pageCount = Math.max(1, Math.ceil(result.total / result.pageSize));
        if (pageCount > 1) {
            pagination.hidden = false;
            pageLabel.textContent = t('trial.page_label', 'Trang {page} / {total}', { page: result.page, total: pageCount });
            root.querySelector('[data-page-prev]').disabled = result.page <= 1;
            root.querySelector('[data-page-next]').disabled = result.page >= pageCount;
        } else {
            pagination.hidden = true;
        }
    }

    function renderError(requestError) {
        if (!errorMessageEl) return;
        delete errorMessageEl.dataset.i18n;
        errorMessageEl.textContent = requestError.status === 0
            ? t('trial.error_network', 'Không thể kết nối máy chủ. Kiểm tra mạng rồi thử lại.')
            : requestError.message || t('trial.error_generic', 'Đã xảy ra lỗi khi tải đề thi.');
    }

    async function loadPage(page = 1, updateHistory = true) {
        const requestId = ++activeRequest;
        const params = buildParams(page);
        if (updateHistory) history.pushState(null, '', `${window.location.pathname}?${params}`);

        lastResult = null;
        lastError = null;
        count.textContent = '';
        loading.hidden = false;
        errorPanel.hidden = true;
        emptyPanel.hidden = true;
        pagination.hidden = true;
        list.replaceChildren();

        try {
            const result = await AppApi.get(`/api/quizzes?${params}`);
            if (requestId !== activeRequest) return;

            loading.hidden = true;
            lastResult = result;
            renderLoadedResult(result);
        } catch (requestError) {
            if (requestId !== activeRequest || requestError.status === 401) return;
            loading.hidden = true;
            errorPanel.hidden = false;
            lastError = requestError;
            renderError(requestError);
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
    window.addEventListener('app:languagechange', () => {
        if (lastResult) renderLoadedResult(lastResult);
        else if (lastError) renderError(lastError);
    });

    setFormFromUrl();
    loadPage(Number(new URLSearchParams(window.location.search).get('page')) || 1, false);
});
