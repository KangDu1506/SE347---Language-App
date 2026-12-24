document.addEventListener('DOMContentLoaded', () => {
    const page = document.querySelector('[data-trial-ranking]');
    if (!page) return;

    const quizKey = page.dataset.quizKey;
    const $ = selector => page.querySelector(selector);
    const t = (key, fallback) => window.AppI18n?.t(key, fallback) || fallback;
    const loading = $('[data-ranking-loading]');
    const errorPanel = $('[data-ranking-error]');
    const emptyPanel = $('[data-ranking-empty]');
    const content = $('[data-ranking-content]');
    const detailLink = $('[data-ranking-detail-link]');
    let latestData = null;

    detailLink.href = `/PracticeTest/${encodeURIComponent(quizKey)}`;

    function element(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function formatDuration(seconds) {
        if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) {
            return t('trial_ranking.no_time', 'Không rõ');
        }
        const total = Math.max(0, Math.floor(Number(seconds)));
        const minutes = Math.floor(total / 60);
        const remainder = total % 60;
        return minutes
            ? t('trial_ranking.duration_format', '{minutes} phút {seconds} giây')
                .replace('{minutes}', String(minutes)).replace('{seconds}', String(remainder))
            : t('trial_ranking.seconds_format', '{seconds} giây').replace('{seconds}', String(remainder));
    }

    function sortEntries(entries) {
        return [...entries].sort((left, right) => {
            const scoreDifference = Number(right.bestScore) - Number(left.bestScore);
            if (scoreDifference) return scoreDifference;
            const leftDuration = left.durationSeconds == null ? Number.POSITIVE_INFINITY : Number(left.durationSeconds);
            const rightDuration = right.durationSeconds == null ? Number.POSITIVE_INFINITY : Number(right.durationSeconds);
            if (leftDuration !== rightDuration) return leftDuration - rightDuration;
            return 0; // Preserve the API's submittedAt tie-break order.
        });
    }

    function showError(error) {
        loading.hidden = true;
        content.hidden = true;
        emptyPanel.hidden = true;
        errorPanel.hidden = false;
        const notFound = error?.status === 404;
        $('[data-ranking-error-title]').textContent = notFound
            ? t('trial_ranking.not_found_title', 'Không tìm thấy bài thi.')
            : t('trial_ranking.error_title', 'Chưa tải được bảng xếp hạng.');
        $('[data-ranking-error-message]').textContent = notFound
            ? t('trial_ranking.not_found_message', 'Bài thi không tồn tại hoặc bạn không có quyền xem.')
            : error?.status === 0
                ? t('trial_ranking.network_error', 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.')
                : (error?.message || t('trial_ranking.error_message', 'Vui lòng thử lại sau.'));
    }

    function renderCurrentUser(currentUser, totalParticipants) {
        const card = $('[data-ranking-me]');
        const rank = $('[data-ranking-me-rank]');
        const scoreBadge = $('[data-ranking-me-score]');
        const summary = $('[data-ranking-me-summary]');
        if (!currentUser) {
            card.hidden = true;
            return;
        }

        card.hidden = false;
        if (!currentUser.isPublic) {
            card.dataset.state = 'private';
            rank.textContent = t('trial_ranking.private', 'Riêng tư');
            scoreBadge.hidden = true;
            summary.textContent = t('trial_ranking.private_message', 'Hồ sơ của bạn đang để riêng tư nên không xuất hiện trong danh sách công khai.');
        } else if (currentUser.rank != null) {
            card.dataset.state = 'ranked';
            rank.textContent = `#${currentUser.rank}`;
            if (currentUser.bestScore != null) {
                scoreBadge.textContent = `${currentUser.bestScore}%`;
                scoreBadge.hidden = false;
            } else {
                scoreBadge.hidden = true;
            }
            const formattedTotal = Number.isFinite(Number(totalParticipants)) && Number(totalParticipants) > 0
                ? new Intl.NumberFormat(window.AppI18n?.language === 'en' ? 'en-US' : 'vi-VN').format(Number(totalParticipants))
                : '';
            summary.textContent = formattedTotal
                ? t('trial_ranking.of_total', 'Trên {total} thí sinh công khai').replace('{total}', formattedTotal)
                : t('trial_ranking.current_user_message', 'Thứ hạng hiện tại của bạn');
        } else {
            card.dataset.state = 'unranked';
            rank.textContent = '—';
            scoreBadge.hidden = true;
            summary.textContent = t('trial_ranking.unranked', 'Bạn chưa có lượt nộp được xếp hạng công khai.');
        }
    }

    function render(data) {
        const entries = sortEntries(Array.isArray(data?.items) ? data.items : []);
        const total = Number(data?.totalParticipants ?? entries.length);
        const currentUser = data?.currentUser;
        const rows = $('[data-ranking-rows]');
        rows.replaceChildren();

        if (total === 0 || entries.length === 0) {
            loading.hidden = true;
            errorPanel.hidden = true;
            content.hidden = true;
            emptyPanel.hidden = false;
            renderCurrentUser(currentUser, total);
            return;
        }

        renderCurrentUser(currentUser, total);
        $('[data-ranking-count]').textContent = t('trial_ranking.participant_count', '{count} thí sinh công khai')
            .replace('{count}', new Intl.NumberFormat(window.AppI18n?.language === 'en' ? 'en-US' : 'vi-VN').format(total));

        entries.forEach((entry, index) => {
            const displayedRank = index + 1;
            const isCurrentUser = currentUser?.isPublic === true && currentUser.rank != null
                && Number(currentUser.rank) === Number(entry.rank ?? displayedRank);
            const row = element('tr', isCurrentUser ? 'trial-ranking-row is-current-user' : 'trial-ranking-row');
            if (isCurrentUser) row.setAttribute('aria-current', 'true');
            row.append(element('td', 'trial-ranking-row__rank', `#${entry.rank ?? displayedRank}`));

            const nameCell = element('td', 'trial-ranking-row__name');
            nameCell.append(element('span', '', entry.displayName || entry.username || t('trial_ranking.learner', 'Thí sinh')));
            if (isCurrentUser) nameCell.append(element('span', 'trial-ranking-you', t('trial_ranking.you', 'Bạn')));
            row.append(nameCell);
            row.append(element('td', 'trial-ranking-row__score', `${entry.bestScore}%`));
            row.append(element('td', 'trial-ranking-row__duration', formatDuration(entry.durationSeconds)));
            rows.append(row);
        });

        emptyPanel.hidden = true;
        errorPanel.hidden = true;
        loading.hidden = true;
        content.hidden = false;
        document.title = `${t('trial_ranking.title', 'Bảng xếp hạng')} · Wordfox`;
    }

    async function load() {
        loading.hidden = false;
        errorPanel.hidden = true;
        emptyPanel.hidden = true;
        content.hidden = true;
        $('[data-ranking-me]').hidden = true;
        try {
            const data = await AppApi.get(`/api/quizzes/${encodeURIComponent(quizKey)}/ranking?limit=50`);
            latestData = data;
            render(data);
        } catch (error) {
            if (error?.status === 401) return;
            showError(error);
        }
    }

    $('[data-ranking-retry]').addEventListener('click', load);
    window.addEventListener?.('app:languagechange', () => {
        if (latestData) render(latestData);
    });
    load();
});
