document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('[data-import-quiz]');
    if (!root) return;

    const DRAFTS_STORAGE_KEY = 'se347.importQuizDrafts';
    const SUCCESS_COUNT_KEY = 'se347.importQuizSuccessCount';
    const allowXlsx = root.dataset.allowXlsx === 'true';
    const ALLOWED_EXTENSIONS = allowXlsx ? new Set(['.json', '.md', '.xlsx']) : new Set(['.json', '.md']);
    const MAX_FILE_BYTES = 2 * 1024 * 1024;
    const MAX_FILES_PER_BATCH = 20;

    const templatesPanel = root.querySelector('[data-templates-panel]');
    const templateTabs = Array.from(root.querySelectorAll('[data-template-tab]'));
    const templatePanels = Array.from(root.querySelectorAll('[data-template-panel]'));
    const toggleTemplatesBtn = root.querySelector('[data-toggle-templates]');
    const dropzone = root.querySelector('[data-upload-dropzone]');
    const fileInput = root.querySelector('[data-file-input]');
    const uploadTrigger = root.querySelector('[data-upload-trigger]');
    const uploadLoading = root.querySelector('[data-upload-loading]');
    const errorsPanel = root.querySelector('[data-import-errors]');
    const errorsList = root.querySelector('[data-import-errors-list]');
    const dismissErrorsBtn = root.querySelector('[data-dismiss-errors]');
    const stagedSection = root.querySelector('[data-staged-section]');
    const stagedCount = root.querySelector('[data-staged-count]');
    const stagedList = root.querySelector('[data-staged-list]');
    const cardTemplate = root.querySelector('[data-staged-card-template]');
    const commitErrorPanel = root.querySelector('[data-commit-error]');
    const commitErrorMessage = root.querySelector('[data-commit-error-message]');
    const footer = root.querySelector('[data-import-footer]');
    const footerSummary = root.querySelector('[data-footer-summary]');
    const cancelRemoveAllBtn = root.querySelector('[data-cancel-remove-all]');
    const confirmAddBtn = root.querySelector('[data-confirm-add]');

    let stagedDrafts = loadDrafts();
    let lastErrors = [];
    let uploading = false;
    let committing = false;
    let templatesCollapsed = false;
    let highlightedDraftId = '';

    const t = (key, fallback, params) => {
        let text = window.AppI18n?.t(key, fallback) || fallback;
        if (params && typeof text === 'string') {
            Object.entries(params).forEach(([k, v]) => {
                text = text.replaceAll(`{${k}}`, String(v));
            });
        }
        return text;
    };

    function createDraftId() {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID();
        }
        return 'draft-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    }

    function loadDrafts() {
        try {
            const raw = window.sessionStorage.getItem(DRAFTS_STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed.filter(item => item && typeof item.draftId === 'string' && item.quiz && typeof item.quiz === 'object');
        } catch {
            return [];
        }
    }

    function saveDrafts() {
        try {
            if (stagedDrafts.length === 0) {
                window.sessionStorage.removeItem(DRAFTS_STORAGE_KEY);
            } else {
                window.sessionStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(stagedDrafts));
            }
        } catch {
            // sessionStorage unavailable
        }
    }

    function getExtension(fileName) {
        const dot = String(fileName || '').lastIndexOf('.');
        return dot >= 0 ? String(fileName).slice(dot).toLowerCase() : '';
    }

    function formatCategory(category) {
        const map = {
            vocabulary: ['ui.vocabulary', 'Từ vựng'],
            grammar: ['ui.grammar', 'Ngữ pháp'],
            listening: ['ui.listening', 'Nghe hiểu'],
            speaking: ['quiz_authoring.speaking', 'Nói']
        };
        const entry = map[String(category || '').toLowerCase()];
        return entry ? t(entry[0], entry[1]) : '';
    }

    function formatVisibility(visibility) {
        const map = {
            private: ['quiz_authoring.private', 'Riêng tư'],
            unlisted: ['quiz_authoring.unlisted', 'Ai có liên kết'],
            public: ['quiz_authoring.public', 'Công khai']
        };
        const entry = map[String(visibility || 'private').toLowerCase()] || map.private;
        return t(entry[0], entry[1]);
    }

    function formatTimeLimit(seconds) {
        if (!Number.isFinite(seconds) || seconds <= 0) {
            return t('trial_take.no_limit', 'Không giới hạn');
        }
        if (seconds < 60) {
            return t('quiz_import.duration_sec', '{sec} giây', { sec: seconds });
        }
        const totalMin = Math.round(seconds / 60);
        const hours = Math.floor(totalMin / 60);
        const mins = totalMin % 60;
        if (hours > 0 && mins > 0) {
            return t('trial.duration_hour_min', '{hour} giờ {min} phút', { hour: hours, min: mins });
        }
        if (hours > 0) {
            return t('trial.duration_hour', '{hour} giờ', { hour: hours });
        }
        return t('trial.duration_min', '{min} phút', { min: totalMin });
    }

    function syncTemplatesCollapse() {
        const hasStaged = stagedDrafts.length > 0;
        if (toggleTemplatesBtn) {
            toggleTemplatesBtn.hidden = !hasStaged;
            toggleTemplatesBtn.setAttribute('aria-expanded', String(!templatesCollapsed));
            toggleTemplatesBtn.textContent = templatesCollapsed
                ? t('quiz_import.show_templates', 'Hiện 3 mẫu tệp')
                : t('quiz_import.hide_templates', 'Thu gọn mẫu');
        }
        if (templatesPanel) {
            templatesPanel.hidden = templatesCollapsed;
        }
    }

    function activateTemplateTab(format, moveFocus = false) {
        if (!templateTabs.some(tab => tab.dataset.templateTab === format)) return;
        templateTabs.forEach(tab => {
            const active = tab.dataset.templateTab === format;
            tab.setAttribute('aria-selected', String(active));
            tab.tabIndex = active ? 0 : -1;
            if (active && moveFocus) tab.focus();
        });
        templatePanels.forEach(panel => {
            panel.hidden = panel.dataset.templatePanel !== format;
        });
    }

    function renderErrors() {
        errorsList.replaceChildren();
        errorsPanel.hidden = lastErrors.length === 0;
        if (lastErrors.length === 0) return;

        for (const err of lastErrors) {
            const li = document.createElement('li');
            li.className = 'import-errors__item';

            const nameEl = document.createElement('strong');
            nameEl.textContent = err.fileName || t('quiz_import.unnamed_file', 'Tệp không tên');
            li.append(nameEl, ': ', err.message || t('quiz_import.invalid_file_generic', 'Tệp không hợp lệ.'));

            const fieldEntries = Object.entries(err.fieldErrors || {});
            if (fieldEntries.length > 0) {
                const sub = document.createElement('ul');
                sub.className = 'import-errors__details';
                for (const [field, messages] of fieldEntries) {
                    const list = Array.isArray(messages) ? messages : [messages];
                    for (const msg of list) {
                        const subItem = document.createElement('li');
                        const qMatch = field.match(/^questions\[(\d+)\](?:\.(.+))?$/);
                        if (qMatch) {
                            const qNum = Number(qMatch[1]) + 1;
                            const suffix = qMatch[2] ? ` (${qMatch[2]})` : '';
                            subItem.textContent = `${t('ui.question', 'Câu hỏi')} ${qNum}${suffix}: ${msg}`;
                        } else {
                            subItem.textContent = `${field}: ${msg}`;
                        }
                        sub.append(subItem);
                    }
                }
                li.append(sub);
            }

            errorsList.append(li);
        }
    }

    function makeMetaPill(text, variant = '') {
        const pill = document.createElement('span');
        pill.className = variant ? `import-meta-pill import-meta-pill--${variant}` : 'import-meta-pill';
        pill.textContent = text;
        return pill;
    }

    function renderStaged() {
        const count = stagedDrafts.length;
        const hasStaged = count > 0;
        stagedSection.hidden = !hasStaged;
        footer.hidden = !hasStaged;
        commitErrorPanel.hidden = true;
        syncTemplatesCollapse();

        if (!hasStaged) {
            stagedList.replaceChildren();
            return;
        }

        stagedCount.textContent = t('quiz_import.staged_count', '{count} bài kiểm tra', { count });
        footerSummary.textContent = t('quiz_import.footer_summary', 'Sẵn sàng thêm {count} bài kiểm tra vào thư viện của bạn.', { count });
        confirmAddBtn.textContent = t('quiz_import.confirm_add_count', 'Xác nhận thêm ({count})', { count });
        cancelRemoveAllBtn.textContent = t('quiz_import.cancel_remove_all', 'Hủy & xóa tất cả');

        const fragment = document.createDocumentFragment();
        for (const item of stagedDrafts) {
            const card = cardTemplate.content.firstElementChild.cloneNode(true);
            card.dataset.draftId = item.draftId;
            if (highlightedDraftId && item.draftId === highlightedDraftId) {
                card.classList.add('is-highlighted');
            }

            const format = String(item.sourceFormat || 'json').toLowerCase();
            const formatBadge = card.querySelector('[data-card-format]');
            formatBadge.textContent = `.${format.toUpperCase()}`;
            formatBadge.classList.add(`import-format-badge--${format}`);

            card.querySelector('[data-card-file]').textContent = item.sourceFileName || '';
            card.querySelector('[data-card-title]').textContent = item.quiz.title || '';

            const descEl = card.querySelector('[data-card-desc]');
            const desc = String(item.quiz.description || '').trim();
            if (desc) {
                descEl.textContent = desc;
                descEl.hidden = false;
            } else {
                descEl.hidden = true;
            }

            const meta = card.querySelector('[data-card-meta]');
            const qCount = Array.isArray(item.quiz.questions) ? item.quiz.questions.length : 0;
            meta.append(makeMetaPill(t('quiz_import.question_count', '{count} câu hỏi', { count: qCount }), 'questions'));

            if (item.quiz.cefrLevel) {
                meta.append(makeMetaPill(`CEFR ${item.quiz.cefrLevel}`, 'level'));
            }

            const categoryText = formatCategory(item.quiz.category);
            if (categoryText) {
                meta.append(makeMetaPill(categoryText, 'accent'));
            }

            if (item.quiz.topic) {
                meta.append(makeMetaPill(item.quiz.topic));
            }

            meta.append(makeMetaPill(formatTimeLimit(item.quiz.timeLimitSeconds)));
            meta.append(makeMetaPill(t('quiz_import.pass_score_pill', 'Đạt {score}%', { score: item.quiz.passScore ?? 60 })));
            meta.append(makeMetaPill(formatVisibility(item.quiz.visibility)));

            const editBtn = card.querySelector('[data-card-edit]');
            editBtn.addEventListener('click', () => {
                saveDrafts();
                window.location.assign('/CreateQuiz?importDraft=' + encodeURIComponent(item.draftId));
            });

            const removeBtn = card.querySelector('[data-card-remove]');
            removeBtn.addEventListener('click', () => {
                stagedDrafts = stagedDrafts.filter(entry => entry.draftId !== item.draftId);
                if (stagedDrafts.length === 0) templatesCollapsed = false;
                saveDrafts();
                renderStaged();
                window.AppToast?.info(t('quiz_import.toast_removed_one', 'Đã gỡ bài kiểm tra khỏi danh sách chờ.'));
            });

            window.AppI18n?.translate(card);
            fragment.append(card);
        }

        stagedList.replaceChildren(fragment);
    }

    function setBusyState() {
        const busy = uploading || committing;
        uploadTrigger.disabled = busy;
        uploadTrigger.setAttribute('aria-busy', String(uploading));
        uploadLoading.hidden = !uploading;
        confirmAddBtn.disabled = busy || stagedDrafts.length === 0;
        confirmAddBtn.setAttribute('aria-busy', String(committing));
        cancelRemoveAllBtn.disabled = busy;
    }

    async function handleSelectedFiles(fileList) {
        if (uploading || committing) return;
        const files = Array.from(fileList || []);
        if (files.length === 0) return;

        const localErrors = [];
        const allowedFiles = [];

        if (files.length > MAX_FILES_PER_BATCH) {
            localErrors.push({
                fileName: t('quiz_import.batch_label', 'Tải lên'),
                code: 'too_many_files',
                message: t('quiz_import.err_too_many_files', 'Mỗi lần chỉ tải lên tối đa {max} tệp.', { max: MAX_FILES_PER_BATCH })
            });
        }

        for (const file of files.slice(0, MAX_FILES_PER_BATCH)) {
            const ext = getExtension(file.name);
            if (ext === '.xlsx' && !allowXlsx) {
                localErrors.push({
                    fileName: file.name,
                    code: 'format_temporarily_locked',
                    message: t('quiz_import.err_xlsx_locked', 'Định dạng .xlsx đang tạm khóa (sắp ra mắt). Hiện chỉ chấp nhận tệp .json hoặc .md.')
                });
                continue;
            }
            if (!ALLOWED_EXTENSIONS.has(ext)) {
                localErrors.push({
                    fileName: file.name,
                    code: 'unsupported_file_type',
                    message: allowXlsx
                        ? t('quiz_import.err_unsupported_type', 'Định dạng không được hỗ trợ. Chỉ chấp nhận tệp .json, .md hoặc .xlsx.')
                        : t('quiz_import.err_unsupported_type_json_md', 'Định dạng không được hỗ trợ. Hiện chỉ chấp nhận tệp .json hoặc .md.')
                });
                continue;
            }
            if (file.size <= 0) {
                localErrors.push({
                    fileName: file.name,
                    code: 'empty_file',
                    message: t('quiz_import.err_empty_file', 'Tệp đang rỗng, không có dữ liệu đề thi.')
                });
                continue;
            }
            if (file.size > MAX_FILE_BYTES) {
                localErrors.push({
                    fileName: file.name,
                    code: 'file_too_large',
                    message: t('quiz_import.err_file_too_large', 'Tệp vượt quá dung lượng tối đa 2 MB.')
                });
                continue;
            }
            allowedFiles.push(file);
        }

        if (allowedFiles.length === 0) {
            lastErrors = localErrors;
            renderErrors();
            errorsPanel.focus();
            window.AppToast?.error(allowXlsx
                ? t('quiz_import.toast_blocked_files', 'Tệp không hợp lệ đã bị chặn. Chỉ chấp nhận .json, .md, .xlsx.')
                : t('quiz_import.toast_blocked_files_json_md', 'Tệp không hợp lệ đã bị chặn. Hiện chỉ chấp nhận .json và .md.'));
            return;
        }

        uploading = true;
        commitErrorPanel.hidden = true;
        setBusyState();

        try {
            const formData = new FormData();
            for (const file of allowedFiles) {
                formData.append('files', file, file.name);
            }

            const result = await window.AppApi.post('/api/quizzes/import/parse', formData);
            const serverErrors = Array.isArray(result?.errors) ? result.errors : [];
            const validItems = Array.isArray(result?.items) ? result.items : [];

            lastErrors = [...localErrors, ...serverErrors];
            renderErrors();

            if (validItems.length > 0) {
                const newlyAdded = validItems.map(item => ({
                    draftId: createDraftId(),
                    sourceFileName: item.sourceFileName,
                    sourceFormat: item.sourceFormat,
                    quiz: item.quiz
                }));
                stagedDrafts = [...stagedDrafts, ...newlyAdded];
                highlightedDraftId = newlyAdded[0].draftId;
                saveDrafts();
                renderStaged();

                window.AppToast?.success(t(
                    'quiz_import.toast_parsed_valid',
                    'Đã kiểm tra hợp lệ {count} bài kiểm tra.',
                    { count: newlyAdded.length }
                ));

                // Prioritize showing the newly rendered test title cards right below the upload button.
                requestAnimationFrame(() => {
                    stagedSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
            } else if (lastErrors.length > 0) {
                errorsPanel.focus();
                window.AppToast?.error(t('quiz_import.toast_no_valid', 'Không có tệp nào đạt yêu cầu dữ liệu đề thi.'));
            }
        } catch (error) {
            if (error?.status === 401) return;
            lastErrors = [
                ...localErrors,
                {
                    fileName: t('quiz_import.batch_label', 'Tải lên'),
                    code: 'upload_failed',
                    message: error?.message || t('quiz_import.err_upload_failed', 'Chưa kiểm tra được tệp. Vui lòng thử lại.')
                }
            ];
            renderErrors();
            errorsPanel.focus();
        } finally {
            uploading = false;
            setBusyState();
        }
    }

    async function downloadTemplate(format, button) {
        const validFormats = allowXlsx ? ['json', 'md', 'xlsx'] : ['json', 'md'];
        if (!validFormats.includes(format)) return;
        button.disabled = true;
        button.setAttribute('aria-busy', 'true');
        try {
            const blob = await window.AppApi.fetchBlob('/api/quizzes/import/templates/' + encodeURIComponent(format));
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `wordfox-quiz-template.${format}`;
            document.body.append(link);
            link.click();
            link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (error) {
            if (error?.status === 401) return;
            window.AppToast?.error(t('quiz_import.err_download_template', 'Chưa tải được tệp mẫu. Vui lòng thử lại.'));
        } finally {
            button.disabled = false;
            button.removeAttribute('aria-busy');
        }
    }

    async function copyTemplate(format) {
        const codeEl = root.querySelector(`[data-template-code="${CSS.escape(format)}"]`);
        const content = codeEl?.textContent || '';
        if (!content) return;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(content);
            } else {
                const area = document.createElement('textarea');
                area.value = content;
                area.setAttribute('readonly', '');
                area.style.position = 'fixed';
                area.style.opacity = '0';
                document.body.append(area);
                area.select();
                document.execCommand('copy');
                area.remove();
            }
            window.AppToast?.success(t('quiz_import.toast_template_copied', 'Đã sao chép mẫu .{ext} vào bộ nhớ tạm.', { ext: format }));
        } catch {
            window.AppToast?.error(t('quiz_import.err_copy_template', 'Chưa sao chép được mẫu. Bạn có thể mở phần xem trước hoặc tải tệp về.'));
        }
    }

    async function confirmAddAll() {
        if (committing || uploading || stagedDrafts.length === 0) return;
        committing = true;
        commitErrorPanel.hidden = true;
        setBusyState();

        try {
            const result = await window.AppApi.post('/api/quizzes/import/commit', {
                quizzes: stagedDrafts.map(item => item.quiz)
            });
            const createdCount = Number(result?.createdCount) || stagedDrafts.length;
            stagedDrafts = [];
            saveDrafts();
            try {
                window.sessionStorage.setItem(SUCCESS_COUNT_KEY, String(createdCount));
            } catch {
                // ignore storage failure
            }
            window.location.assign('/PracticeTest?tab=community&scope=mine');
        } catch (error) {
            if (error?.status === 401) return;
            commitErrorMessage.textContent = error?.body?.error
                || error?.message
                || t('quiz_import.err_commit_failed', 'Chưa lưu được danh sách bài kiểm tra. Vui lòng kiểm tra lại và thử lại.');
            commitErrorPanel.hidden = false;
            commitErrorPanel.focus();
        } finally {
            committing = false;
            setBusyState();
        }
    }

    // ---------- Wire events ----------
    root.querySelectorAll('[data-download-template]').forEach(btn => {
        btn.addEventListener('click', () => downloadTemplate(btn.dataset.downloadTemplate, btn));
    });

    root.querySelectorAll('[data-copy-template]').forEach(btn => {
        btn.addEventListener('click', () => copyTemplate(btn.dataset.copyTemplate));
    });

    templateTabs.forEach((tab, index) => {
        tab.addEventListener('click', () => activateTemplateTab(tab.dataset.templateTab));
        tab.addEventListener('keydown', (event) => {
            if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            let nextIndex = index;
            if (event.key === 'ArrowRight') nextIndex = (index + 1) % templateTabs.length;
            else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + templateTabs.length) % templateTabs.length;
            else if (event.key === 'Home') nextIndex = 0;
            else if (event.key === 'End') nextIndex = templateTabs.length - 1;
            activateTemplateTab(templateTabs[nextIndex].dataset.templateTab, true);
        });
    });

    root.querySelectorAll('[data-switch-tab]').forEach(btn => {
        btn.addEventListener('click', () => activateTemplateTab(btn.dataset.switchTab, true));
    });

    toggleTemplatesBtn?.addEventListener('click', () => {
        templatesCollapsed = !templatesCollapsed;
        syncTemplatesCollapse();
    });

    uploadTrigger?.addEventListener('click', () => fileInput?.click());

    fileInput?.addEventListener('change', () => {
        const selected = fileInput.files ? Array.from(fileInput.files) : [];
        fileInput.value = '';
        handleSelectedFiles(selected);
    });

    if (dropzone) {
        const stop = (event) => {
            event.preventDefault();
            event.stopPropagation();
        };
        ['dragenter', 'dragover'].forEach(evt => {
            dropzone.addEventListener(evt, (event) => {
                stop(event);
                dropzone.classList.add('is-dragover');
            });
        });
        ['dragleave', 'dragend', 'drop'].forEach(evt => {
            dropzone.addEventListener(evt, (event) => {
                stop(event);
                dropzone.classList.remove('is-dragover');
            });
        });
        dropzone.addEventListener('drop', (event) => {
            const dropped = event.dataTransfer?.files;
            if (dropped && dropped.length > 0) {
                handleSelectedFiles(dropped);
            }
        });
    }

    dismissErrorsBtn?.addEventListener('click', () => {
        lastErrors = [];
        renderErrors();
    });

    cancelRemoveAllBtn?.addEventListener('click', () => {
        if (committing || uploading) return;
        stagedDrafts = [];
        lastErrors = [];
        highlightedDraftId = '';
        templatesCollapsed = false;
        saveDrafts();
        renderErrors();
        renderStaged();
        setBusyState();
        window.AppToast?.info(t('quiz_import.toast_cancelled_all', 'Đã hủy và xóa tất cả bài kiểm tra chờ thêm.'));
    });

    confirmAddBtn?.addEventListener('click', confirmAddAll);

    window.addEventListener('app:languagechange', () => {
        renderErrors();
        renderStaged();
    });

    // Restore edited draft highlight when coming back from /CreateQuiz?importDraft=<id>
    const params = new URLSearchParams(window.location.search);
    const editedId = params.get('edited');
    if (editedId) {
        highlightedDraftId = editedId;
        window.history.replaceState(null, '', '/CreateQuiz/Import');
    }

    renderErrors();
    renderStaged();
    setBusyState();

    if (editedId && stagedDrafts.some(d => d.draftId === editedId)) {
        window.AppToast?.success(t('quiz_import.toast_draft_updated', 'Đã cập nhật bài kiểm tra nháp.'));
        requestAnimationFrame(() => {
            const target = stagedList.querySelector(`[data-draft-id="${CSS.escape(editedId)}"]`) || stagedSection;
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
    }
});
