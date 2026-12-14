document.addEventListener('DOMContentLoaded', () => {
    const page = document.querySelector('.create-quiz-page');
    if (!page) return;

    const maxQuestions = 100;
    const maxChoices = 10;
    const blankMarker = '<blank>';
    const textFields = ['title', 'description', 'category', 'topic', 'cefrLevel', 'visibility'];
    const numberFields = ['timeLimitSeconds', 'passScore'];
    const flags = ['allowRetake', 'showExplanations', 'shuffleQuestions', 'shuffleAnswers', 'showResultsImmediately', 'isPublished'];

    const form = page.querySelector('form');
    const fields = page.querySelector('.quiz-builder__fields');
    const questionList = page.querySelector('[data-question-list]');
    const questionTemplate = page.querySelector('[data-question-template]');
    const addQuestionButton = page.querySelector('[data-add-question]');
    const saveButton = page.querySelector('[data-save-button]');
    const saveStatus = page.querySelector('[data-save-status]');
    const saveError = page.querySelector('[data-save-error]');
    const validationErrors = page.querySelector('[data-validation-errors]');
    const share = page.querySelector('[data-share]');
    const shareUrl = page.querySelector('[data-share-url]');
    const copyStatus = page.querySelector('[data-copy-status]');
    const loading = page.querySelector('[data-loading]');
    const loadError = page.querySelector('[data-load-error]');
    const loadRetry = page.querySelector('[data-load-retry]');

    let quizId = page.dataset.quizId || '';
    const importDraftId = !quizId ? (new URLSearchParams(window.location.search).get('importDraft') || '') : '';
    const DRAFTS_STORAGE_KEY = 'se347.importQuizDrafts';
    let saving = false;
    let savedPayload = null;

    function label(element, key, fallback) {
        element.dataset.i18n = key;
        element.textContent = window.AppI18n?.t(key, fallback) || fallback;
        return element;
    }

    function text(key, fallback) {
        return label(document.createElement('span'), 'quiz_authoring.' + key, fallback);
    }

    function button(key, fallback) {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = 'quiz-button';
        return label(element, 'quiz_authoring.' + key, fallback);
    }

    function setSaveStatus(key, fallback) {
        if (saveStatus.dataset.i18n !== key) label(saveStatus, key, fallback);
    }

    function updateSaveStatus() {
        if (saving) {
            setSaveStatus('quiz_authoring.saving', 'Đang lưu bài kiểm tra…');
        } else if (savedPayload !== null && JSON.stringify(payload()) === savedPayload) {
            setSaveStatus('quiz_authoring.saved', 'Đã lưu bài kiểm tra.');
        } else {
            setSaveStatus('ui.unsaved', 'Chưa lưu');
        }
    }

    function setEditHeading() {
        const heading = page.querySelector('[data-quiz-heading]');
        label(heading, 'quiz_authoring.edit_title', 'Sửa bài kiểm tra');
        const title = document.querySelector('title');
        title.dataset.i18n = 'quiz_authoring.edit_title';
        title.textContent = heading.textContent + ' · Wordfox';
    }

    function inputText(value, maxLength, required = false) {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = value;
        input.maxLength = maxLength;
        input.required = required;
        return input;
    }

    function numberedLabel(key, fallback, number, input) {
        const element = document.createElement('label');
        const caption = document.createElement('span');
        caption.append(text(key, fallback), ' ' + number);
        element.append(caption, input);
        return element;
    }

    function createChoiceEditor(values, answers, type, id) {
        const list = document.createElement('div');
        list.className = 'quiz-answer-list';
        const add = button('add_choice', 'Thêm lựa chọn');
        const rows = [];
        const isChoice = type === 'single-choice' || type === 'multiple-choice';
        const selected = new Set(answers.map(answer => answer.toLowerCase()));

        function refresh() {
            rows.forEach(({ row, remove }, index) => {
                row.querySelector('[data-choice-number]').textContent = ' ' + (index + 1);
                remove.disabled = rows.length <= 2;
            });
            add.disabled = rows.length >= maxChoices;
        }

        function appendChoice(value, checked) {
            const row = document.createElement('div');
            row.className = 'quiz-choice';

            const caption = document.createElement('label');
            const number = document.createElement('span');
            number.dataset.choiceNumber = '';
            const input = inputText(value, 300, true);
            caption.append(text('choice', 'Lựa chọn'), number, input);
            row.append(caption);

            let correct;
            if (isChoice) {
                const correctLabel = document.createElement('label');
                correctLabel.className = 'quiz-choice__correct';
                correct = document.createElement('input');
                correct.type = type === 'single-choice' ? 'radio' : 'checkbox';
                if (correct.type === 'radio') {
                    correct.name = 'correct-' + id;
                    correct.required = true;
                }
                correct.checked = checked;
                correctLabel.append(correct, text('correct', 'Đáp án đúng'));
                row.append(correctLabel);
            }

            const remove = button('remove_choice', 'Xóa lựa chọn');
            remove.classList.add('quiz-button--danger');
            const item = { row, input, correct, remove };
            remove.addEventListener('click', () => {
                const index = rows.indexOf(item);
                rows.splice(index, 1);
                row.remove();
                refresh();
                updateSaveStatus();
                rows[Math.min(index, rows.length - 1)].input.focus();
            });
            row.append(remove);
            list.append(row);
            rows.push(item);
            return input;
        }

        const initial = values.length >= 2 ? values : [...values, ...Array(2 - values.length).fill('')];
        let singleSelected = false;
        for (const value of initial) {
            const checked = selected.has(value.toLowerCase()) && (type !== 'single-choice' || !singleSelected);
            appendChoice(value, checked);
            singleSelected ||= checked;
        }
        add.addEventListener('click', () => {
            const input = appendChoice('', false);
            refresh();
            updateSaveStatus();
            input.focus();
        });
        refresh();

        return {
            list,
            add,
            read: () => ({
                options: rows.map(({ input }) => input.value.trim()),
                answer: rows.filter(({ correct }) => correct?.checked).map(({ input }) => input.value.trim())
            })
        };
    }

    function renderAnswers(container, prompt, type, id, initial) {
        container.replaceChildren();
        if (type === 'true-false') {
            const field = document.createElement('label');
            const select = document.createElement('select');
            select.required = true;
            for (const [value, key, fallback] of [
                ['', 'choose_answer', 'Chọn đáp án đúng'],
                ['true', 'true', 'Đúng'],
                ['false', 'false', 'Sai']
            ]) {
                const option = document.createElement('option');
                option.value = value;
                select.append(label(option, 'quiz_authoring.' + key, fallback));
            }
            select.value = initial.answer[0] || '';
            field.append(text('correct', 'Đáp án đúng'), select);
            container.append(field);
            return { read: () => ({ options: null, answer: select.value ? [select.value] : [] }) };
        }

        if (type !== 'fill-in-the-blank') {
            const choices = createChoiceEditor(initial.options ?? [], initial.answer, type, id);
            container.append(choices.list, choices.add);
            return choices;
        }

        container.append(text('blank_hint', 'Dùng <blank> trong câu hỏi. Nhập một đáp án cho mỗi chỗ trống theo thứ tự.'));
        const list = document.createElement('div');
        list.className = 'quiz-answer-list';
        const inputs = [];
        const bankToggle = document.createElement('label');
        bankToggle.className = 'quiz-choice__correct';
        const toggle = document.createElement('input');
        toggle.type = 'checkbox';
        toggle.checked = !!initial.options?.length;
        bankToggle.append(toggle, text('use_word_bank', 'Thêm ngân hàng từ'));

        const bank = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.append(text('word_bank', 'Ngân hàng từ'));
        const choices = createChoiceEditor(initial.options ?? [], [], 'word-bank', id);
        bank.append(legend, choices.list, choices.add);

        function updateBank() {
            bank.hidden = !toggle.checked;
            bank.disabled = !toggle.checked;
        }

        function syncBlankInputs() {
            const count = prompt.value.split(blankMarker).length - 1;
            for (let i = inputs.length; i < count; i++) {
                const input = inputText(initial.answer[i] ?? '', 300, true);
                inputs.push(input);
                list.append(numberedLabel('blank_answer', 'Đáp án chỗ trống', i + 1, input));
            }
            inputs.forEach((input, index) => {
                input.disabled = index >= count;
                input.parentElement.hidden = input.disabled;
            });
        }

        container.append(list, bankToggle, bank);
        updateBank();
        toggle.addEventListener('change', updateBank);
        syncBlankInputs();
        prompt.addEventListener('input', syncBlankInputs);

        return {
            dispose: () => prompt.removeEventListener('input', syncBlankInputs),
            read: () => ({
                options: toggle.checked ? choices.read().options : null,
                answer: inputs.filter(input => !input.disabled).map(input => input.value.trim())
            })
        };
    }

    function updateQuestionOrder() {
        const cards = Array.from(questionList.children);
        cards.forEach((card, index) => {
            card.querySelector('[data-question-position]').textContent = index + 1;
            card.querySelector('[data-move-up]').disabled = index === 0;
            card.querySelector('[data-move-down]').disabled = index === cards.length - 1;
            card.querySelector('[data-remove-question]').disabled = cards.length === 1;
        });
        page.querySelector('[data-question-count]').textContent = cards.length + ' / ' + maxQuestions;
        addQuestionButton.disabled = cards.length >= maxQuestions;
    }

    const readQuestion = new WeakMap();
    function addQuestion(question = {}, focus = false) {
        const usedIds = new Set(Array.from(questionList.children, card => card.dataset.questionId));
        let nextId = 1;
        while (usedIds.has(String(nextId))) nextId++;
        const id = question.id || String(nextId);
        const card = questionTemplate.content.firstElementChild.cloneNode(true);
        card.dataset.questionId = id;
        const type = card.querySelector('[data-question-type]');
        const prompt = card.querySelector('[data-question-prompt]');
        const explanation = card.querySelector('[data-question-explanation]');
        const translation = card.querySelector('[data-question-translation]');
        const container = card.querySelector('[data-answer-editor]');

        type.value = question.type || 'single-choice';
        prompt.value = question.question || '';
        explanation.value = question.explanation || '';
        translation.value = question.translation || '';
        let previousType = type.value;
        let editor = renderAnswers(container, prompt, previousType, id, {
            options: question.options,
            answer: question.answer ?? []
        });

        type.addEventListener('change', () => {
            const bothChoiceTypes = previousType.endsWith('-choice') && type.value.endsWith('-choice');
            const initial = bothChoiceTypes ? editor.read() : { options: null, answer: [] };
            editor.dispose?.();
            previousType = type.value;
            editor = renderAnswers(container, prompt, previousType, id, initial);
        });
        readQuestion.set(card, () => ({
            id,
            type: type.value,
            question: prompt.value.trim(),
            explanation: explanation.value.trim(),
            translation: translation.value.trim(),
            ...editor.read()
        }));

        const up = card.querySelector('[data-move-up]');
        const down = card.querySelector('[data-move-down]');
        up.addEventListener('click', () => {
            questionList.insertBefore(card, card.previousElementSibling);
            updateQuestionOrder();
            updateSaveStatus();
            (up.disabled ? down : up).focus();
        });
        down.addEventListener('click', () => {
            questionList.insertBefore(card.nextElementSibling, card);
            updateQuestionOrder();
            updateSaveStatus();
            (down.disabled ? up : down).focus();
        });
        card.querySelector('[data-remove-question]').addEventListener('click', () => {
            const neighbor = card.nextElementSibling || card.previousElementSibling;
            card.remove();
            updateQuestionOrder();
            updateSaveStatus();
            neighbor?.querySelector('[data-question-prompt]').focus();
        });
        questionList.append(card);
        window.AppI18n?.translate(card);
        if (focus) prompt.focus();
    }

    function populate(quiz) {
        for (const name of [...textFields, ...numberFields]) form.elements[name].value = quiz[name] ?? '';
        for (const name of flags) form.elements[name].checked = quiz[name] === true;
        questionList.replaceChildren();
        for (const question of quiz.questions) addQuestion(question);
        if (!quiz.questions.length) addQuestion();
        updateQuestionOrder();
        updateShare(quiz);
    }

    function payload() {
        const request = {};
        for (const name of textFields) request[name] = form.elements[name].value.trim();
        for (const name of numberFields) {
            const value = form.elements[name].value;
            request[name] = value === '' ? null : Number(value);
        }
        for (const name of flags) request[name] = form.elements[name].checked;
        request.questions = Array.from(questionList.children, card => readQuestion.get(card)());
        return request;
    }

    function updateShare(quiz) {
        copyStatus.hidden = true;
        const quizKey = quiz.slug || quiz.id;
        share.hidden = !(quiz.isPublished && ['unlisted', 'public'].includes(quiz.visibility) && quizKey);
        if (share.hidden) {
            shareUrl.value = '';
            return;
        }

        const path = encodeURIComponent(quizKey);
        shareUrl.value = new URL('/TrialTest/' + path, window.location.origin).href;
        page.querySelector('[data-open-test]').href = '/PracticeTest/' + path;
    }

    function showError(message, error, action) {
        if (error.status === 403) {
            label(message, 'quiz_authoring.forbidden', 'Bạn không có quyền chỉnh sửa bài kiểm tra này.');
        } else if (error.status === 404) {
            label(message, 'quiz_authoring.not_found', 'Không tìm thấy bài kiểm tra hoặc bạn không có quyền xem.');
        } else if (action === 'load') {
            label(message, 'quiz_authoring.load_failed', 'Chưa tải được bài kiểm tra. Vui lòng thử lại.');
        } else {
            label(message, 'quiz_authoring.save_failed', 'Chưa lưu được bài kiểm tra. Vui lòng thử lại.');
        }
    }

    function showSaveError(error) {
        const message = page.querySelector('[data-save-message]');
        const details = Object.entries(error.body?.errors ?? {});
        validationErrors.replaceChildren();
        validationErrors.hidden = details.length === 0;
        if (details.length) {
            label(message, 'quiz_authoring.validation_failed', 'Kiểm tra lại các mục sau trước khi lưu.');
            for (const [field, errors] of details) {
                const index = field.match(/^questions\[(\d+)\]/)?.[1];
                for (const description of errors) {
                    const item = document.createElement('li');
                    if (index !== undefined) {
                        item.append(label(document.createElement('span'), 'ui.question', 'Câu hỏi'), ' ' + (Number(index) + 1) + ' · ');
                    }
                    item.append(description);
                    validationErrors.append(item);
                }
            }
        } else {
            showError(message, error, 'save');
        }
        saveError.hidden = false;
        saveError.focus();
    }

    async function loadQuiz() {
        form.hidden = true;
        loadError.hidden = true;
        loading.hidden = false;
        try {
            const quiz = await window.AppApi.get('/api/quizzes/' + encodeURIComponent(quizId) + '/edit');
            populate(quiz);
            savedPayload = JSON.stringify(payload());
            updateSaveStatus();
            form.hidden = false;
        } catch (error) {
            if (error.status === 401) return;
            showError(page.querySelector('[data-load-message]'), error, 'load');
            loadRetry.hidden = error.status === 403 || error.status === 404;
            loadError.hidden = false;
        } finally {
            loading.hidden = true;
        }
    }

    function loadImportDrafts() {
        try {
            const raw = window.sessionStorage.getItem(DRAFTS_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed : [];
        } catch {
            return [];
        }
    }

    function setImportDraftUi() {
        const heading = page.querySelector('[data-quiz-heading]');
        label(heading, 'quiz_import.edit_draft_title', 'Sửa bài kiểm tra đã nhập');
        const title = document.querySelector('title');
        title.dataset.i18n = 'quiz_import.edit_draft_title';
        title.textContent = heading.textContent + ' · Wordfox';

        const backLink = page.querySelector('.create-quiz-back');
        if (backLink) {
            backLink.href = '/CreateQuiz/Import';
            label(backLink, 'quiz_import.back_to_import', 'Về danh sách nhập');
        }
        const cancelLink = page.querySelector('.quiz-builder__actions a');
        if (cancelLink) {
            cancelLink.href = '/CreateQuiz/Import';
        }
        label(saveButton, 'quiz_import.save_draft_btn', 'Lưu thay đổi nháp');
        share.hidden = true;
    }

    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (saving) return;
        const request = payload();
        saving = true;
        fields.disabled = true;
        saveButton.disabled = true;
        saveError.hidden = true;
        updateSaveStatus();

        try {
            if (importDraftId) {
                const validated = await window.AppApi.post('/api/quizzes/import/validate', request);
                const drafts = loadImportDrafts();
                const idx = drafts.findIndex(item => item && item.draftId === importDraftId);
                if (idx === -1) {
                    throw new window.AppApi.ApiError(404, 'Draft not found');
                }
                drafts[idx] = { ...drafts[idx], quiz: validated };
                window.sessionStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(drafts));
                window.location.assign('/CreateQuiz/Import?edited=' + encodeURIComponent(importDraftId));
                return;
            }

            const quiz = quizId
                ? await window.AppApi.put('/api/quizzes/' + encodeURIComponent(quizId), request)
                : await window.AppApi.post('/api/quizzes', request);
            savedPayload = JSON.stringify(request);
            if (!quizId) {
                quizId = quiz.id;
                window.history.replaceState(null, '', '/CreateQuiz/' + encodeURIComponent(quizId));
                setEditHeading();
            }
            updateShare(quiz);
        } catch (error) {
            if (error.status !== 401) showSaveError(error);
        } finally {
            saving = false;
            saveButton.disabled = false;
            fields.disabled = false;
            updateSaveStatus();
        }
    });

    page.querySelector('[data-share-copy]').addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(shareUrl.value);
            label(copyStatus, 'quiz_authoring.copied', 'Đã sao chép liên kết.');
        } catch {
            shareUrl.focus();
            shareUrl.select();
            label(copyStatus, 'quiz_authoring.copy_failed', 'Chưa sao chép được. Hãy sao chép liên kết đã chọn.');
        }
        copyStatus.hidden = false;
    });

    fields.addEventListener('input', updateSaveStatus);
    fields.addEventListener('change', updateSaveStatus);
    addQuestionButton.addEventListener('click', () => {
        addQuestion({}, true);
        updateQuestionOrder();
        updateSaveStatus();
    });
    loadRetry.addEventListener('click', loadQuiz);

    if (quizId) {
        setEditHeading();
        loadQuiz();
    } else if (importDraftId) {
        setImportDraftUi();
        const draft = loadImportDrafts().find(item => item && item.draftId === importDraftId);
        if (!draft?.quiz) {
            label(page.querySelector('[data-load-message]'), 'quiz_import.draft_not_found', 'Không tìm thấy bài kiểm tra nháp. Vui lòng quay lại trang nhập tệp.');
            loadRetry.hidden = true;
            loadError.hidden = false;
        } else {
            populate(draft.quiz);
            share.hidden = true;
            savedPayload = JSON.stringify(payload());
            updateSaveStatus();
            form.hidden = false;
        }
    } else {
        addQuestion();
        updateQuestionOrder();
        form.hidden = false;
    }
});
