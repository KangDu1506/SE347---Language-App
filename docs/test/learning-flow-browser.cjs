// Kiểm thử end-to-end luồng học (S2-FE-08 · SCRUM-65): Study → Lesson → nộp quiz → Kết quả,
// trạng thái loading / lỗi / khóa / rỗng, đọc lại kết quả từ DB và hồi quy trang tài khoản.
//
// Chạy: app ở APP_URL (mặc định http://localhost:5347) + Chrome mở remote debugging ở CHROME_DEBUG_URL
// (mặc định http://localhost:9347), ví dụ:
//   "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9347 --user-data-dir=/tmp/se347-e2e
//   node docs/test/learning-flow-browser.cjs
// Supabase được giả lập trong trang; mọi request /api/* bị chặn và trả dữ liệu dựng từ Storage/LessonTemplate
// (giống dashboard-browser.cjs) nên không cần tài khoản / DB thật và không ghi dữ liệu thật.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const base = process.env.APP_URL || 'http://localhost:5347';
const debug = process.env.CHROME_DEBUG_URL || 'http://localhost:9347';
const templateRoot = path.join(__dirname, '../../Storage/LessonTemplate');
const pathRoot = path.join(templateRoot, 'ProgressiveLearning-A');
let nextId = 0;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function connect() {
    const target = await (await fetch(debug + '/json/new?about:blank', { method: 'PUT' })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    const pending = new Map();
    const handlers = new Map();
    const errors = [];
    socket.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.id) {
            const p = pending.get(message.id);
            pending.delete(message.id);
            if (p) message.error ? p.reject(message.error) : p.resolve(message.result);
        }
        if (message.method === 'Runtime.exceptionThrown') {
            errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
        }
        handlers.get(message.method)?.(message.params);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 15000);
        pending.set(id, {
            resolve: value => { clearTimeout(timer); resolve(value); },
            reject: error => { clearTimeout(timer); reject(error); }
        });
        socket.send(JSON.stringify({ id, method, params }));
    });
    const run = async expression => {
        const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
        return result.result.value;
    };
    await send('Runtime.enable');
    await send('Page.enable');
    await send('Network.enable');
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    return {
        send, run, errors,
        on: (method, handler) => handlers.set(method, handler),
        close: async () => { socket.close(); await fetch(debug + '/json/close/' + target.id); }
    };
}

// ── Dữ liệu mock dựng từ Storage/LessonTemplate (cùng shape với API) ──────────
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const learningPath = readJson(path.join(pathRoot, 'LearningPath.json'));

function lessonDetail(lessonId) {
    const folder = path.join(pathRoot, lessonId);
    const config = readJson(path.join(folder, 'config.json'));
    const contents = readJson(path.join(folder, 'content.json'));
    const quizFile = path.join(folder, 'quiz.json');
    const quiz = fs.existsSync(quizFile) ? readJson(quizFile) : [];
    return {
        detail: {
            lessonId, name: config.name, description: config.description, category: config.category, topic: config.topic,
            level: config.level, order: config.order, estimatedMinutes: config['estimated-minutes'] ?? config.estimatedMinutes ?? 10,
            image: null, contents,
            // Server bỏ answer / explanation / translation trước khi trả quiz
            quiz: quiz.map(q => ({ id: q.id, type: q.type, question: q.question, audio: null, image: null, text: null, options: q.options || [] })),
            quizSettings: {}
        },
        answers: quiz
    };
}

function summary(lessonId) {
    const { detail } = lessonDetail(lessonId);
    return {
        lessonId, name: detail.name, description: detail.description, category: detail.category, topic: detail.topic,
        level: detail.level, order: detail.order, estimatedMinutes: detail.estimatedMinutes, image: null,
        contentCount: detail.contents.length, questionCount: detail.quiz.length, isLocked: false, progressStatus: 'not_started'
    };
}

const progressItem = (lessonId, status) => ({
    lessonId, status, firstOpenedAt: '2026-11-01T08:00:00Z', lastStudiedAt: '2026-11-02T08:00:00Z',
    completedAt: status === 'completed' ? '2026-11-02T08:00:00Z' : null, completedContentIds: [],
    quizAttempts: 0, bestQuizScore: null, lastQuizScore: null, xpEarned: 0
});

const main = learningPath.lessons.slice().sort((a, b) => a.order - b.order).map(l => l.lessonId);
const [firstId, secondId] = main;
const overview = {
    stats: { totalXp: 120, currentStreak: 2, longestStreak: 4, lastActivityDate: '2026-11-02', todayXp: 10, lessonsCompleted: 1, lessonsInProgress: 1 },
    lessons: [progressItem(secondId, 'in_progress'), progressItem(firstId, 'completed')]
};

function board() {
    const nodes = [];
    main.forEach((lessonId, index) => nodes.push({ lessonId, isBranch: false, column: index + 1, row: 1 }));
    learningPath.branches.forEach(branch => branch.lessons.forEach(l => nodes.push({ lessonId: l.lessonId, isBranch: true, column: 0, row: 0 })));
    return {
        id: learningPath.id, title: learningPath.title, description: learningPath.description, version: 1,
        lessonCount: nodes.length, completedCount: 1, currentLessonId: secondId,
        nodes: nodes.map(n => {
            const s = summary(n.lessonId);
            const state = n.lessonId === firstId ? 'done' : n.lessonId === secondId ? 'current' : 'locked';
            return {
                itemId: `lesson-${n.lessonId}`, lessonId: n.lessonId, name: s.name, description: s.description, category: s.category,
                topic: s.topic, level: s.level, estimatedMinutes: s.estimatedMinutes, image: null, contentCount: s.contentCount,
                questionCount: s.questionCount, maxXp: 70, isBranch: n.isBranch, branchId: null, branchTitle: null, branchRequired: true,
                column: n.column, row: n.row, prerequisites: [], state,
                progressStatus: state === 'done' ? 'completed' : state === 'current' ? 'in_progress' : 'not_started'
            };
        })
    };
}

function submissionFor(lessonId) {
    const { answers } = lessonDetail(lessonId);
    const questions = answers.map((q, index) => ({
        questionId: q.id, type: q.type, isCorrect: index !== 1,
        userAnswer: index !== 1 ? q.answer : ['wrong'], correctAnswer: q.answer,
        explanation: q.explanation || '', translation: q.translation || ''
    }));
    const correct = questions.filter(q => q.isCorrect).length;
    return {
        attempt: {
            attemptId: 42, correctCount: correct, totalCount: questions.length, score: Math.round(correct * 100 / questions.length),
            xpAwarded: 0, lessonCompletedNow: false, progress: progressItem(lessonId, 'in_progress')
        },
        questions
    };
}

(async () => {
    const user = { id: 'e2e11111-1111-1111-1111-111111111111', email: 'learner@example.com', user_metadata: { display_name: 'Học viên E2E' } };
    const boot = `(() => {
        localStorage.setItem('se347.language', 'vi');
        localStorage.setItem('se347.theme', 'light');
        const user = ${JSON.stringify(user)};
        window.supabase = {
            createClient: () => ({
                auth: {
                    getUser: async () => ({ data: { user }, error: null }),
                    getSession: async () => ({ data: { session: { access_token: 'e2e-token', user } }, error: null }),
                    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
                    signOut: async () => ({})
                },
                from: () => ({ select: () => ({ limit: async () => ({ data: [], error: null }) }) })
            })
        };
    })();`;

    const c = await connect();
    const { send, run, on, errors } = c;
    await send('Storage.clearDataForOrigin', { origin: base, storageTypes: 'local_storage,session_storage' });
    await send('Network.setBlockedURLs', { urls: ['*cdn.jsdelivr.net*', '*supabase-js*'] });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: boot });
    await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Network.setCookie', { name: 'userToken', value: 'authenticated', url: base, path: '/' });

    // Bảng route giả lập: key "METHOD /path" (path không gồm query) -> { status, body } hoặc hàm (url) => { status, body }
    let routes = {};
    const calls = [];
    const json = (status, body) => ({ status, body });
    function defaultRoutes() {
        routes = {
            'GET /api/progress': json(200, overview),
            'GET /api/lessons': json(200, main.slice(0, 6).map(summary)),
            [`GET /api/learning-paths/${learningPath.id}/board`]: json(200, board()),
            'GET /api/lessons/recommendations': url => url.includes('scope=outside_path')
                ? json(200, ['present-simple-tense', 'at-the-coffee-shop'].filter(id => fs.existsSync(path.join(templateRoot, id)))
                    .map(id => ({ lesson: { ...summaryStandalone(id) }, reason: 'outside_path', progressStatus: 'not_started', maxXp: 60, learningPathId: null })))
                : json(200, []),
            [`GET /api/lessons/${firstId}`]: json(200, lessonDetail(firstId).detail),
            [`GET /api/progress/lessons/${firstId}`]: json(200, progressItem(firstId, 'in_progress')),
            [`POST /api/progress/lessons/${firstId}/open`]: json(200, progressItem(firstId, 'in_progress')),
            [`POST /api/progress/lessons/${firstId}/quiz`]: json(200, submissionFor(firstId)),
            // Mini-game (SCRUM-59) chấm từng câu trước khi nộp
            [`POST /api/progress/lessons/${firstId}/quiz/check`]: (url, body) => {
                const answer = JSON.parse(body || '{}');
                const question = lessonDetail(firstId).answers.find(q => q.id === answer.questionId);
                return json(200, { questionId: answer.questionId, type: question?.type, isCorrect: true, userAnswer: answer.answer || [],
                    correctAnswer: question?.answer || [], explanation: question?.explanation || '', translation: question?.translation || '' });
            },
            [`GET /api/progress/lessons/${firstId}/quiz/latest`]: json(404, { error: 'none', code: 'quiz_attempt_not_found' }),
            [`GET /api/lessons/${secondId}`]: json(403, { error: 'locked', code: 'lesson_locked' }),
            [`GET /api/progress/lessons/${secondId}`]: json(200, progressItem(secondId, 'not_started'))
        };
    }

    function summaryStandalone(id) {
        const config = readJson(path.join(templateRoot, id, 'config.json'));
        const contents = readJson(path.join(templateRoot, id, 'content.json'));
        return { lessonId: id, name: config.name, description: config.description, category: config.category, topic: config.topic,
            level: config.level, order: config.order, estimatedMinutes: config['estimated-minutes'] ?? 10, image: null,
            contentCount: contents.length, questionCount: 0 };
    }

    on('Fetch.requestPaused', async params => {
        const url = new URL(params.request.url);
        const key = `${params.request.method} ${url.pathname}`;
        calls.push(key + url.search);
        const route = routes[key];
        const response = typeof route === 'function' ? route(url.toString(), params.request.postData) : route || json(404, { error: 'not mocked: ' + key });
        try {
            await send('Fetch.fulfillRequest', {
                requestId: params.requestId,
                responseCode: response.status,
                responseHeaders: [{ name: 'Content-Type', value: 'application/json; charset=utf-8' }],
                body: Buffer.from(JSON.stringify(response.body)).toString('base64')
            });
        } catch { /* trang đã điều hướng đi */ }
    });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });

    async function waitFor(expression, timeout = 8000) {
        const started = Date.now();
        while (Date.now() - started < timeout) {
            if (await run(expression).catch(() => false)) return;
            await delay(50);
        }
        throw new Error('Timed out waiting for: ' + expression);
    }

    async function open(pathname, readyExpression) {
        const previous = await run('performance.timeOrigin').catch(() => 0);
        await send('Page.navigate', { url: base + pathname });
        await waitFor(`performance.timeOrigin !== ${previous} && document.readyState === 'complete' && !!window.AppI18n`);
        await run('AppI18n.ready');
        if (readyExpression) await waitFor(readyExpression);
    }

    const text = selector => run(`document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, ' ').trim() ?? null`);
    const visible = selector => run(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && !el.hidden && el.getClientRects().length > 0; })()`);

    // ── 1. Trang Study: bàn cờ từ /board, gợi ý ngoài lộ trình, header ────────
    defaultRoutes();
    await open('/Study', `document.getElementById('study-board-canvas')?.getAttribute('aria-busy') === 'false'`);
    const study = await run(`(() => ({
        done: [...document.querySelectorAll('.study-node--done')].map(n => n.dataset.nodeId),
        current: [...document.querySelectorAll('.study-node--current')].map(n => n.dataset.nodeId),
        locked: document.querySelectorAll('.study-node--locked').length,
        token: document.querySelector('.study-node__token')?.closest('.study-node')?.dataset.nodeId,
        completed: [...document.querySelectorAll('[data-board-completed]')].map(e => e.textContent),
        level: document.querySelector('[data-board-level]')?.textContent,
        boardStateHidden: document.getElementById('study-board-state')?.hidden,
        currentLink: document.querySelector('#node-${secondId} .study-node__btn')?.getAttribute('href')
    }))()`);
    assert.deepEqual(study.done, [firstId]);
    assert.deepEqual(study.current, [secondId]);
    assert.ok(study.locked > 0, 'các bài còn lại phải khóa');
    assert.equal(study.token, secondId, 'cáo đứng ở bài đang học');
    assert.deepEqual(study.completed, ['1', '1']);
    assert.equal(study.boardStateHidden, true);
    assert.equal(study.currentLink, `/Lesson/${secondId}`);
    assert.ok(calls.includes(`GET /api/learning-paths/${learningPath.id}/board`));

    await waitFor(`document.querySelectorAll('#study-rec-grid .study-rec').length > 0`);
    const recs = await run(`[...document.querySelectorAll('#study-rec-grid .study-rec')].map(c => ({ href: c.querySelector('a')?.getAttribute('href'), text: c.innerText }))`);
    assert.ok(recs.length >= 1);
    assert.ok(recs.every(r => r.href.startsWith('/Lesson/')));
    assert.ok(recs.every(r => /\+60 XP/.test(r.text)), 'XP gợi ý lấy từ maxXp của API');

    // Lỗi bàn cờ → thông báo + Thử lại → tải lại thành công
    routes[`GET /api/learning-paths/${learningPath.id}/board`] = json(500, { error: 'boom' });
    await open('/Study', `document.getElementById('study-board-state')?.dataset.state === 'error'`);
    assert.equal(await visible('#study-board-retry'), true);
    routes[`GET /api/learning-paths/${learningPath.id}/board`] = json(200, board());
    await run(`document.getElementById('study-board-retry').click()`);
    await waitFor(`document.getElementById('study-board-state').hidden === true && document.querySelectorAll('.study-node--current').length === 1`);
    assert.equal(await visible('#study-board-retry'), false);

    // ── 2. Trang bài học: nội dung, quiz, nộp bài → nút sang trang Kết quả ────
    const first = lessonDetail(firstId);
    await open(`/Lesson/${firstId}`, `document.querySelectorAll('[data-quiz-questions] > li').length === ${first.detail.quiz.length}`);
    assert.equal(await run(`document.title.includes(${JSON.stringify(first.detail.name)})`), true);
    assert.ok(calls.includes(`POST /api/progress/lessons/${firstId}/open`), 'mở bài ghi nhận tiến độ');
    assert.equal(await visible('[data-quiz-result-link]'), false);
    // Trả lời mọi câu (chọn lựa chọn đầu / điền "x"), rồi bấm nộp lặp lại: kiểm câu → sang câu kế → ... → nộp bài
    await run(`document.querySelectorAll('[data-quiz-questions] > li').forEach(row => {
        const choice = row.querySelector('input[type="radio"], input[type="checkbox"]');
        if (choice) { choice.checked = true; choice.dispatchEvent(new Event('change', { bubbles: true })); }
        row.querySelectorAll('.lesson-quiz__blank, input[type="text"]').forEach(input => { input.value = 'x'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    })`);
    for (let i = 0; i < first.detail.quiz.length * 4 && !(await visible('[data-quiz-result-link]')); i++) {
        // Mỗi câu: bấm "Kiểm tra" (POST .../quiz/check) rồi nộp form để sang câu kế; câu cuối nộp cả bài
        await run(`document.querySelector('[data-action="check-answer"]')?.click()`);
        await delay(250);
        await run(`document.querySelector('[data-quiz-form]').requestSubmit()`);
        await delay(250);
    }
    if (process.env.E2E_DEBUG) console.log(JSON.stringify(await run(`({ label: document.querySelector('[data-game-progress-label]')?.textContent, resultHidden: document.querySelector('[data-quiz-result]')?.hidden, linkHidden: document.querySelector('[data-quiz-result-link]')?.hidden, rows: [...document.querySelectorAll('[data-quiz-questions] > li')].map(r => r.dataset.gameStepHidden + ':' + [...r.querySelectorAll('input')].map(i => i.type + (i.checked ? '*' : '') + i.value).join('|')), toast: document.body.innerText.slice(-200) })`), null, 1), calls.filter(c => c.includes('quiz')));
    await waitFor(`!document.querySelector('[data-quiz-result]').hidden && !document.querySelector('[data-quiz-result-link]').hidden`);
    assert.ok(calls.some(c => c.startsWith(`POST /api/progress/lessons/${firstId}/quiz/check`)), 'mini-game chấm từng câu');
    assert.ok(calls.includes(`POST /api/progress/lessons/${firstId}/quiz`), 'nộp bài');
    const expected = submissionFor(firstId).attempt;
    assert.equal(await text('[data-quiz-score]'), `${expected.score}%`);
    assert.equal(await run(`document.querySelector('[data-quiz-result-link]').getAttribute('href')`), `/Result/${firstId}`);

    // ── 3. Trang Kết quả đọc từ sessionStorage (vừa nộp) ──────────────────────
    await open(`/Result/${firstId}`, `[...document.querySelectorAll('[data-view]')].some(v => !v.hidden && v.dataset.view === 'ready')`);
    assert.match(await run(`document.querySelector('[data-view="ready"]').innerText`), new RegExp(`${expected.correctCount}`));
    const playLinks = await run(`[...document.querySelectorAll('[data-play]')].map(a => a.getAttribute('href'))`);
    assert.ok(playLinks.length > 0 && playLinks.every(href => href.startsWith(`/Lesson/${firstId}`) && href.endsWith('#lesson-quiz')),
        'Làm lại về quiz trong trang bài học, không còn /MiniGame: ' + playLinks.join(', '));

    // ── 4. Đóng tab (sessionStorage trống) → đọc lại từ DB qua /quiz/latest ────
    await run('sessionStorage.clear()');
    routes[`GET /api/progress/lessons/${firstId}/quiz/latest`] = json(200, submissionFor(firstId));
    await open(`/Result/${firstId}`, `[...document.querySelectorAll('[data-view]')].some(v => !v.hidden && v.dataset.view === 'ready')`);
    assert.ok(calls.includes(`GET /api/progress/lessons/${firstId}/quiz/latest`));

    await run('sessionStorage.clear()');
    routes[`GET /api/progress/lessons/${firstId}/quiz/latest`] = json(404, { error: 'none', code: 'quiz_attempt_not_found' });
    await open(`/Result/${firstId}`, `[...document.querySelectorAll('[data-view]')].some(v => !v.hidden && v.dataset.view === 'empty')`);

    // ── 5. Bài đang khóa → màn "Bài học đang khóa" ─────────────────────────────
    await open(`/Lesson/${secondId}`, `document.body.innerText.includes('Bài học đang khóa')`);

    // ── 6. Trang cũ /LessonDetail chuyển hướng sang /Lesson ───────────────────
    await send('Page.navigate', { url: `${base}/LessonDetail/${firstId}` });
    await waitFor(`location.pathname === '/Lesson/${firstId}'`);

    // ── 7. Hồi quy trang tài khoản ───────────────────────────────────────────
    for (const page of ['/Account/Login', '/Account/Signup', '/Account/ForgetPassword']) {
        await open(page, `!!document.querySelector('form')`);
        assert.equal(await run(`!!document.querySelector('input[type="password"], input[type="email"], input[name="email"], #email')`), true, page);
    }

    assert.deepEqual(errors, [], 'không có lỗi JavaScript');
    await c.close();
    console.log('PASS: Study board/recs/error-retry, Lesson content + quiz submit → Result link, Result from session + DB fallback + empty, locked lesson, LessonDetail redirect, account pages.');
})().catch(error => {
    console.error(error);
    process.exit(1);
});
