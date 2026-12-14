document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-trial-list]');
    if (!root) return;

    const tabBar = root.querySelector('[data-trial-mode-tabs]');
    const pill = tabBar?.querySelector('.trial-mode-switch__pill');
    const tabs = tabBar ? Array.from(tabBar.querySelectorAll('[role="tab"]')) : [];
    const panel = root.querySelector('[data-trial-panel]');
    const officialControls = root.querySelector('[data-official-controls]');
    const sortButtons = Array.from(root.querySelectorAll('[data-sort-option]'));
    const viewButtons = Array.from(root.querySelectorAll('[data-view-option]'));
    const form = root.querySelector('[data-filter-form]');
    const resultsHeading = root.querySelector('[data-results-heading]');
    const list = root.querySelector('[data-quiz-list]');
    const loading = root.querySelector('[data-loading]');
    const errorPanel = root.querySelector('[data-error]');
    const errorMessageEl = root.querySelector('[data-error-message]');
    const emptyPanel = root.querySelector('[data-empty]');
    const emptyDescEl = emptyPanel?.querySelector('.trial-state__detail');
    const pagination = root.querySelector('[data-pagination]');
    const count = root.querySelector('[data-result-count]');
    const pageLabel = root.querySelector('[data-page-label]');

    const OFFICIAL_VIEW_STORAGE = 'se347.trial.officialView';
    const COMMUNITY_SCOPES = new Set(['users', 'public', 'mine']);
    const LEVEL_ORDER = { A1: 1, A2: 2, B1: 3, B2: 4, C1: 5, C2: 6 };
    const GENRE_ORDER = { vocabulary: 1, grammar: 2, listening: 3, speaking: 4 };
    const COMMUNITY_PAGE_SIZE = 12;
    const OFFICIAL_PAGE_SIZE = 50;

    let activeTab = 'official';
    let officialSort = 'level';
    let officialView = loadSavedView();
    let activeRequest = 0;
    let lastResult = null;
    let lastError = null;

    const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const t = (key, fallback, params) => {
        let text = window.AppI18n?.t(key, fallback) || fallback;
        if (params && typeof text === 'string') {
            Object.entries(params).forEach(([k, v]) => {
                text = text.replaceAll(`{${k}}`, String(v));
            });
        }
        return text;
    };

    function loadSavedView() {
        try {
            const saved = window.localStorage.getItem(OFFICIAL_VIEW_STORAGE);
            if (saved === 'grid' || saved === 'list') return saved;
        } catch {
            // localStorage unavailable
        }
        return 'grid';
    }

    function saveViewPreference(view) {
        try {
            window.localStorage.setItem(OFFICIAL_VIEW_STORAGE, view);
        } catch {
            // localStorage unavailable
        }
    }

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
            system: ['trial.tab_official', 'Chính thức'],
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

    // ---------- Wide sliding tab bar ----------
    function getActiveTabElement() {
        return tabs.find(tab => tab.dataset.trialTab === activeTab) || tabs[0] || null;
    }

    function movePill(tab, animate) {
        if (!tabBar || !pill || !tab) return;
        const width = tab.offsetWidth;
        if (width <= 0) return;

        const ready = tabBar.classList.contains('is-ready');
        const apply = () => {
            pill.style.transform = `translateX(${tab.offsetLeft}px)`;
            pill.style.width = `${width}px`;
            if (!ready) tabBar.classList.add('is-ready');
        };
        if (animate && ready && !reduceMotion()) {
            apply();
            return;
        }
        pill.style.transition = 'none';
        apply();
        void pill.offsetWidth;
        pill.style.transition = '';
    }

    const syncPill = () => movePill(getActiveTabElement(), false);

    function syncControlsUi({ animatePill = false } = {}) {
        const isOfficial = activeTab === 'official';
        const activeEl = getActiveTabElement();

        tabs.forEach(tab => {
            const selected = tab === activeEl;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
        });

        if (panel && activeEl?.id) {
            panel.setAttribute('aria-labelledby', activeEl.id);
        }

        if (officialControls) officialControls.hidden = !isOfficial;
        if (form) form.hidden = isOfficial;

        if (resultsHeading) {
            const headingKey = isOfficial ? 'trial.official_heading' : 'trial.community_heading';
            const headingFallback = isOfficial ? 'Đề thi chính thức' : 'Đề thi cộng đồng';
            resultsHeading.dataset.i18n = headingKey;
            resultsHeading.textContent = t(headingKey, headingFallback);
        }

        if (emptyDescEl) {
            const emptyKey = isOfficial ? 'trial.empty_official_desc' : 'trial.empty_desc';
            const emptyFallback = isOfficial
                ? 'Hiện chưa có đề thi chính thức nào. Hãy quay lại sau nhé.'
                : 'Thử thay đổi từ khóa hoặc bộ lọc để xem thêm đề thi.';
            emptyDescEl.dataset.i18n = emptyKey;
            emptyDescEl.textContent = t(emptyKey, emptyFallback);
        }

        sortButtons.forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.sortOption === officialSort));
        });

        viewButtons.forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.viewOption === officialView));
        });

        list.classList.toggle('trial-grid--grouped', isOfficial);
        list.classList.remove('trial-grid--list');
        if (isOfficial) {
            list.dataset.activeSort = officialSort;
            list.querySelectorAll('.trial-group__cards').forEach(groupGrid => {
                groupGrid.classList.toggle('trial-grid--list', officialView === 'list');
                groupGrid.dataset.activeSort = officialSort;
            });
        } else {
            delete list.dataset.activeSort;
        }

        movePill(activeEl, animatePill);
    }

    // ---------- URL state sync ----------
    function normalizeCommunityScope(rawScope) {
        const value = String(rawScope || '').trim().toLowerCase();
        return COMMUNITY_SCOPES.has(value) ? value : 'users';
    }

    function setStateFromUrl() {
        const params = new URLSearchParams(window.location.search);
        const rawTab = (params.get('tab') || '').trim().toLowerCase();
        const rawScope = (params.get('scope') || '').trim().toLowerCase();
        const hasCommunityFilter = ['q', 'category', 'level', 'status'].some(k => Boolean(params.get(k)))
            || COMMUNITY_SCOPES.has(rawScope);

        if (rawTab === 'official' || rawTab === 'community') {
            activeTab = rawTab;
        } else if (rawScope === 'system') {
            activeTab = 'official';
        } else if (hasCommunityFilter) {
            activeTab = 'community';
        } else {
            activeTab = 'official';
        }

        const rawSort = (params.get('sort') || '').trim().toLowerCase();
        officialSort = rawSort === 'genre' ? 'genre' : 'level';

        const rawView = (params.get('view') || '').trim().toLowerCase();
        if (rawView === 'grid' || rawView === 'list') {
            officialView = rawView;
            saveViewPreference(rawView);
        } else {
            officialView = loadSavedView();
        }

        if (form) {
            for (const field of form.elements) {
                if (!field.name) continue;
                if (field.name === 'scope') {
                    field.value = normalizeCommunityScope(params.get('scope'));
                } else {
                    field.value = params.has(field.name) ? params.get(field.name) : '';
                }
            }
        }
    }

    function buildApiParams(page) {
        const params = new URLSearchParams();
        if (activeTab === 'official') {
            params.set('scope', 'system');
            params.set('page', String(page));
            params.set('pageSize', String(OFFICIAL_PAGE_SIZE));
            return params;
        }

        if (form) {
            for (const [key, value] of new FormData(form)) {
                const trimmed = String(value).trim();
                if (!trimmed) continue;
                params.set(key, key === 'scope' ? normalizeCommunityScope(trimmed) : trimmed);
            }
        }
        if (!params.has('scope')) params.set('scope', 'users');
        params.set('page', String(page));
        params.set('pageSize', String(COMMUNITY_PAGE_SIZE));
        return params;
    }

    function buildUrlParams(page) {
        const params = new URLSearchParams();
        params.set('tab', activeTab);
        if (activeTab === 'official') {
            params.set('sort', officialSort);
            params.set('view', officialView);
            if (page > 1) params.set('page', String(page));
            return params;
        }

        if (form) {
            for (const [key, value] of new FormData(form)) {
                const trimmed = String(value).trim();
                if (!trimmed) continue;
                params.set(key, key === 'scope' ? normalizeCommunityScope(trimmed) : trimmed);
            }
        }
        if (!params.has('scope')) params.set('scope', 'users');
        if (page > 1) params.set('page', String(page));
        return params;
    }

    // ---------- Sorting for Official tests ----------
    function sortOfficialItems(items) {
        const copy = Array.isArray(items) ? items.slice() : [];
        const levelRank = (lvl) => LEVEL_ORDER[String(lvl || '').toUpperCase()] || 99;
        const genreRank = (cat) => GENRE_ORDER[String(cat || '').toLowerCase()] || 99;
        const compareTitle = (a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' });

        copy.sort((a, b) => {
            if (officialSort === 'genre') {
                return (genreRank(a.category) - genreRank(b.category))
                    || (levelRank(a.cefrLevel) - levelRank(b.cefrLevel))
                    || compareTitle(a, b);
            }
            return (levelRank(a.cefrLevel) - levelRank(b.cefrLevel))
                || (genreRank(a.category) - genreRank(b.category))
                || compareTitle(a, b);
        });
        return copy;
    }

    // ---------- Card rendering ----------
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

        const main = document.createElement('div');
        main.className = 'trial-card__main';

        const top = document.createElement('div');
        top.className = 'trial-card__top';
        const sourceKey = ['system', 'community', 'mine'].includes(quiz.source) ? quiz.source : 'system';
        addText(top, 'span', `tag trial-tag trial-tag--source trial-tag--source-${sourceKey}`, sourceLabel(quiz.source));
        if (quiz.cefrLevel) addText(top, 'span', 'tag trial-tag trial-tag--level', quiz.cefrLevel);
        if (quiz.category) addText(top, 'span', 'tag trial-tag trial-tag--category', categoryLabel(quiz.category));
        main.append(top);

        addText(main, activeTab === 'official' ? 'h4' : 'h3', 'trial-card__title', quiz.title);
        if (quiz.topic) {
            addText(main, 'p', 'trial-card__topic', quiz.topic);
        }
        if (quiz.description) addText(main, 'p', 'trial-card__description', quiz.description);
        card.append(main);

        const side = document.createElement('div');
        side.className = 'trial-card__side';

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
        side.append(meta);

        const footer = document.createElement('div');
        footer.className = 'trial-card__footer';
        const rawStatus = quiz.myStatus || 'none';
        const inSession = rawStatus === 'in_progress' && Boolean(window.TrialTestSession?.get(quiz));
        const statusKey = rawStatus === 'in_progress' && !inSession
            ? (quiz.myBestScore !== null && quiz.myBestScore !== undefined ? 'submitted' : 'none')
            : rawStatus;
        const status = addText(footer, 'span', `trial-status trial-status--${statusKey}`, statusLabel(statusKey));
        if (statusKey === 'submitted' && quiz.myBestScore !== null && quiz.myBestScore !== undefined) {
            status.textContent = t('trial.status_best', 'Đã nộp · cao nhất {score}%', { score: quiz.myBestScore });
        }
        const link = document.createElement('a');
        link.className = 'btn btn--primary btn--sm trial-card__link';
        link.href = `/PracticeTest/${encodeURIComponent(quiz.slug || quiz.id)}`;
        link.textContent = statusKey === 'in_progress'
            ? `${t('trial.action_continue', 'Tiếp tục')} →`
            : `${t('trial.action_view', 'Xem đề')} →`;
        footer.append(link);
        side.append(footer);
        card.append(side);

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

    function groupOfficialItems(sortedItems) {
        const groups = new Map();
        for (const quiz of sortedItems) {
            let key;
            let label;
            if (officialSort === 'genre') {
                key = String(quiz.category || '').trim().toLowerCase() || '__other__';
                label = key === '__other__' ? t('trial.group_other', 'Khác') : categoryLabel(key);
            } else {
                key = String(quiz.cefrLevel || '').trim().toUpperCase() || '__other__';
                label = key === '__other__' ? t('trial.group_other', 'Khác') : key;
            }
            if (!groups.has(key)) {
                groups.set(key, { key, label, items: [] });
            }
            groups.get(key).items.push(quiz);
        }
        return Array.from(groups.values()).filter(g => g.items.length > 0);
    }

    function renderOfficialGroup(group) {
        const section = document.createElement('section');
        section.className = `trial-group trial-group--${officialSort}`;
        section.dataset.trialGroup = group.key;

        const headingId = `trial-group-${officialSort}-${group.key.replace(/[^a-z0-9_-]/gi, '').toLowerCase()}`;
        section.setAttribute('aria-labelledby', headingId);

        const head = document.createElement('header');
        head.className = 'trial-group__head';

        const title = document.createElement('h3');
        title.className = 'trial-group__title';
        title.id = headingId;
        title.textContent = group.label;

        const rule = document.createElement('span');
        rule.className = 'trial-group__rule';
        rule.setAttribute('aria-hidden', 'true');

        const countEl = document.createElement('span');
        countEl.className = 'trial-group__count';
        countEl.textContent = t('trial.results_count', '{count} đề thi', { count: group.items.length });

        head.append(title, rule, countEl);

        const grid = document.createElement('div');
        grid.className = officialView === 'list'
            ? 'trial-group__cards trial-grid trial-grid--list'
            : 'trial-group__cards trial-grid';
        grid.dataset.activeSort = officialSort;
        grid.append(...group.items.map(renderCard));

        section.append(head, grid);
        return section;
    }

    function renderLoadedResult(result) {
        count.textContent = t('trial.results_count', '{count} đề thi', { count: result.total });
        const items = activeTab === 'official' ? sortOfficialItems(result.items) : result.items;

        if (!items.length) {
            emptyPanel.hidden = false;
            pagination.hidden = true;
            list.replaceChildren();
            return;
        }

        emptyPanel.hidden = true;
        if (activeTab === 'official') {
            list.replaceChildren(...groupOfficialItems(items).map(renderOfficialGroup));
        } else {
            list.replaceChildren(...items.map(renderCard));
        }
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
        const apiParams = buildApiParams(page);
        if (updateHistory) {
            const urlParams = buildUrlParams(page);
            history.pushState(null, '', `${window.location.pathname}?${urlParams}`);
        }

        lastResult = null;
        lastError = null;
        count.textContent = '';
        loading.hidden = false;
        errorPanel.hidden = true;
        emptyPanel.hidden = true;
        pagination.hidden = true;
        list.replaceChildren();

        try {
            const result = await AppApi.get(`/api/quizzes?${apiParams}`);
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

    // ---------- Event bindings ----------
    function selectModeTab(tab, { focus = false } = {}) {
        const nextTab = tab?.dataset?.trialTab;
        if (!nextTab) return;
        const changed = nextTab !== activeTab;
        activeTab = nextTab;
        syncControlsUi({ animatePill: true });
        if (focus) tab.focus();
        if (changed || lastError) {
            loadPage(1, true);
        }
    }

    tabs.forEach(tab => tab.addEventListener('click', () => selectModeTab(tab)));

    tabBar?.addEventListener('keydown', event => {
        const index = tabs.indexOf(document.activeElement);
        if (index < 0) return;
        let next = null;
        if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
        else if (event.key === 'ArrowLeft') next = tabs[(index - 1 + tabs.length) % tabs.length];
        else if (event.key === 'Home') next = tabs[0];
        else if (event.key === 'End') next = tabs[tabs.length - 1];
        if (!next) return;
        event.preventDefault();
        selectModeTab(next, { focus: true });
    });

    sortButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const nextSort = btn.dataset.sortOption === 'genre' ? 'genre' : 'level';
            if (nextSort === officialSort) return;
            officialSort = nextSort;
            syncControlsUi({ animatePill: false });
            history.replaceState(null, '', `${window.location.pathname}?${buildUrlParams(lastResult?.page || 1)}`);
            if (lastResult) renderLoadedResult(lastResult);
        });
    });

    viewButtons.forEach(btn => {
        btn.addEventListener('click', () => {
            const nextView = btn.dataset.viewOption === 'list' ? 'list' : 'grid';
            if (nextView === officialView) return;
            officialView = nextView;
            saveViewPreference(nextView);
            syncControlsUi({ animatePill: false });
            history.replaceState(null, '', `${window.location.pathname}?${buildUrlParams(lastResult?.page || 1)}`);
        });
    });

    form?.addEventListener('submit', event => {
        event.preventDefault();
        loadPage(1);
    });

    form?.addEventListener('reset', () => {
        requestAnimationFrame(() => {
            if (form.elements.scope) form.elements.scope.value = 'users';
            loadPage(1);
        });
    });

    root.querySelector('[data-retry]')?.addEventListener('click', () => {
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        loadPage(page, false);
    });
    root.querySelector('[data-page-prev]')?.addEventListener('click', () => {
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        if (page > 1) loadPage(page - 1);
    });
    root.querySelector('[data-page-next]')?.addEventListener('click', () => {
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        loadPage(page + 1);
    });

    window.addEventListener('popstate', () => {
        setStateFromUrl();
        syncControlsUi({ animatePill: true });
        const page = Number(new URLSearchParams(window.location.search).get('page')) || 1;
        loadPage(page, false);
    });

    window.addEventListener('resize', syncPill);
    document.fonts?.ready?.then(syncPill);

    if (typeof ResizeObserver === 'function' && tabBar) {
        const pillResizeObserver = new ResizeObserver(syncPill);
        pillResizeObserver.observe(tabBar);
        tabs.forEach(tab => pillResizeObserver.observe(tab));
    }
    if (typeof MutationObserver === 'function') {
        new MutationObserver(() => {
            if (!root.hidden) requestAnimationFrame(syncPill);
        }).observe(root, { attributes: true, attributeFilter: ['hidden'] });
    }

    window.addEventListener('app:languagechange', () => {
        syncControlsUi({ animatePill: false });
        if (lastResult) renderLoadedResult(lastResult);
        else if (lastError) renderError(lastError);
    });

    // ---------- Create-a-test choice dialog ----------
    const createTrigger = root.querySelector('[data-create-quiz-trigger]');
    const createDialog = root.querySelector('[data-create-quiz-dialog]');
    const createClose = createDialog?.querySelector('[data-create-quiz-close]');

    function openCreateDialog() {
        if (!createDialog) {
            window.location.assign('/CreateQuiz');
            return;
        }
        if (typeof createDialog.showModal === 'function') {
            if (!createDialog.open) createDialog.showModal();
        } else {
            createDialog.setAttribute('open', '');
        }
        createDialog.querySelector('[data-create-option]')?.focus();
    }

    function closeCreateDialog() {
        if (!createDialog) return;
        if (typeof createDialog.close === 'function') {
            if (createDialog.open) createDialog.close();
        } else {
            createDialog.removeAttribute('open');
        }
        createTrigger?.focus();
    }

    createTrigger?.addEventListener('click', (event) => {
        event.preventDefault();
        openCreateDialog();
    });
    createClose?.addEventListener('click', closeCreateDialog);
    createDialog?.addEventListener('click', (event) => {
        if (event.target === createDialog) closeCreateDialog();
    });

    try {
        const importedCount = Number(window.sessionStorage.getItem('se347.importQuizSuccessCount'));
        if (Number.isInteger(importedCount) && importedCount > 0) {
            window.sessionStorage.removeItem('se347.importQuizSuccessCount');
            window.AppToast?.success(t(
                'quiz_import.toast_committed',
                'Đã thêm {count} bài kiểm tra mới thành công!',
                { count: importedCount }
            ));
        }
    } catch {
        // sessionStorage unavailable
    }

    setStateFromUrl();
    syncControlsUi({ animatePill: false });
    loadPage(Number(new URLSearchParams(window.location.search).get('page')) || 1, false);
});
