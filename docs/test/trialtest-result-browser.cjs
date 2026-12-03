// Node 22+, running app (APP_URL, default http://localhost:5347), Chrome/Edge with --remote-debugging-port=9347.
// UI contract test for /TrialTest/Result/{id} and /TrialTest/Review/{id} (SCRUM-103/104).
// GET /api/quiz-attempts/* and the Supabase session are isolated fixtures, not an end-to-end auth test.
const assert = require('node:assert/strict');
const base = process.env.APP_URL || 'http://localhost:5347';
const debug = process.env.CHROME_DEBUG_URL || 'http://localhost:9347';

const quiz = (extra = {}) => ({
    id: '11111111-2222-3333-4444-555555555555', slug: 'daily-a2', title: 'Daily English A2', topic: 'Daily life', cefrLevel: 'A2',
    passScore: 60, xpReward: 20, timeLimitSeconds: 900, allowRetake: true, showResultsImmediately: true, showExplanations: true, ...extra
});
const questions = [
    { order: 1, questionKey: '1', type: 'single-choice', question: 'I ___ a coffee, please.', options: ['want', 'wants', 'wanting'], userAnswer: ['want'], correctAnswer: ['want'], isCorrect: true, explanation: 'Use base verb after I.', translation: 'Dùng động từ nguyên mẫu sau I.' },
    { order: 2, questionKey: '2', type: 'multiple-choice', question: 'Pick the fruits.', options: ['apple', 'car', 'banana'], userAnswer: ['apple', 'car'], correctAnswer: ['apple', 'banana'], isCorrect: false, explanation: 'Car is not a fruit.', translation: 'Car không phải trái cây.' },
    { order: 3, questionKey: '3', type: 'true-false', question: 'The sun rises in the west.', options: null, userAnswer: ['false'], correctAnswer: ['false'], isCorrect: true, explanation: null, translation: null },
    { order: 4, questionKey: '4', type: 'fill-in-the-blank', question: 'She <blank> to school and <blank> lunch.', options: null, userAnswer: ['goes', 'ate'], correctAnswer: ['goes', 'eats'], isCorrect: false, explanation: 'Present simple.', translation: 'Thì hiện tại đơn.' },
    { order: 5, questionKey: '5', type: 'single-choice', question: 'Skipped <b>question</b>?', options: ['yes', 'no'], userAnswer: [], correctAnswer: ['yes'], isCorrect: false, explanation: null, translation: null }
];
const hide = list => list.map(q => ({ ...q, correctAnswer: null, isCorrect: null, explanation: null, translation: null }));
const attempt = (id, extra = {}) => ({
    attemptId: id, status: 'submitted', quiz: quiz(), score: 60, correctCount: 2, wrongCount: 2, skippedCount: 1, totalCount: 5,
    passed: true, xpAwarded: 20, startedAt: '2026-12-01T08:00:00Z', submittedAt: '2026-12-01T08:07:05Z', durationSeconds: 425,
    ranking: { rank: 3, totalParticipants: 42, isPublic: true }, questions, ...extra
});
const fixtures = {
    101: { status: 200, body: attempt(101) },
    102: { status: 200, body: attempt(102, { score: 20, passed: false, xpAwarded: 0, quiz: quiz({ allowRetake: false }), ranking: { rank: null, totalParticipants: 42, isPublic: false } }) },
    103: { status: 200, body: attempt(103, { quiz: quiz({ showResultsImmediately: false, showExplanations: false }), questions: hide(questions), correctCount: 0, wrongCount: 0, ranking: null }) },
    104: { status: 200, body: attempt(104, { status: 'in_progress', submittedAt: null, durationSeconds: null }) },
    105: { status: 404, body: { code: 'not_found' } },
    106: { status: 403, body: {} },
    107: { status: 200, body: attempt(107, { status: 'abandoned' }) }
};

(async () => {
    const target = await (await fetch(debug + '/json/new?about:blank', { method: 'PUT' })).json();
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
    let nextId = 0;
    const pending = new Map();
    const errors = [];
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, 20000);
        pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject });
        socket.send(JSON.stringify({ id, method, params }));
    });
    const fulfill = (requestId, status, body, type = 'application/json') => send('Fetch.fulfillRequest', {
        requestId, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: type }],
        body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)).toString('base64')
    });
    socket.addEventListener('message', event => {
        const message = JSON.parse(event.data);
        if (message.id) {
            const item = pending.get(message.id);
            pending.delete(message.id);
            if (item) message.error ? item.reject(message.error) : item.resolve(message.result);
        }
        if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
        if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') errors.push(JSON.stringify(message.params.args));
        if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error' && !/status of (40[34])/.test(message.params.entry.text)) errors.push(message.params.entry.text);
        if (message.method === 'Fetch.requestPaused') {
            const { requestId, request } = message.params;
            let task;
            const attemptMatch = request.url.match(/\/api\/quiz-attempts\/(\d+)/);
            if (attemptMatch) {
                const fixture = fixtures[attemptMatch[1]] || { status: 404, body: {} };
                task = fulfill(requestId, fixture.status, fixture.body);
            } else if (request.url.includes('/api/')) {
                task = fulfill(requestId, 200, {});
            } else if (request.url.includes('/js/supabase-client')) {
                task = fulfill(requestId, 200, `window.sb={auth:{getUser:async()=>({data:{user:{id:'trial-ui-test'}},error:null}),getSession:async()=>({data:{session:{access_token:'t',user:{id:'trial-ui-test'}}}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}})}};`, 'text/javascript');
            } else task = fulfill(requestId, 200, '', request.url.includes('fonts.googleapis') ? 'text/css' : 'text/javascript');
            task?.catch(error => errors.push(String(error)));
        }
    });
    const run = async expression => {
        const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
        return result.result.value;
    };
    const wait = async expression => {
        for (let i = 0; i < 150; i++) {
            if (await run(expression)) return;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error('Timed out: ' + expression);
    };
    const text = selector => run(`document.querySelector(${JSON.stringify(selector)}).textContent.trim()`);
    const visible = view => `!!document.querySelector('[data-view="${view}"]:not([hidden])')`;
    const open = async (page, id, view = 'ready', hash = '') => {
        await send('Page.navigate', { url: `${base}/TrialTest/${page}/${id}${hash}` });
        await wait(`location.pathname === '/TrialTest/${page}/${id}' && ${visible(view)}`);
    };
    const cards = () => run("[...document.querySelectorAll('[data-review-list] > li')].map(li => li.dataset.status)");
    const filterLabels = () => run("[...document.querySelectorAll('[data-filter]')].map(b => b.textContent)");

    try {
        await send('Runtime.enable');
        await send('Page.enable');
        await send('Log.enable');
        await send('Fetch.enable', { patterns: [
            { urlPattern: '*://*/api/*' }, { urlPattern: '*/js/supabase-client*' },
            { urlPattern: 'https://cdn.jsdelivr.net/*' }, { urlPattern: 'https://fonts.googleapis.com/*' }
        ] });

        // Result: passed attempt
        await open('Result', 101);
        assert.equal(await text('[data-score]'), '60');
        assert.equal(await text('[data-result-title]'), 'Đạt');
        assert.equal(await text('[data-stat="correct"]'), '2');
        assert.equal(await text('[data-stat="wrong"]'), '2');
        assert.equal(await text('[data-stat="skipped"]'), '1');
        assert.equal(await text('[data-stat="time"]'), '7:05');
        assert.equal(await text('[data-stat="xp"]'), '+20');
        assert.equal(await text('[data-rank-value]'), '#3');
        assert.equal(await text('[data-rank-label]'), 'Hạng / 42 thí sinh');
        assert((await text('[data-badges]')).includes('Điểm đạt: 60%'));
        assert((await text('[data-badges]')).includes('Nộp lúc'));
        assert.equal(await run("document.querySelector('[data-cta=review]').getAttribute('href')"), '/TrialTest/Review/101');
        assert.equal(await run("document.querySelector('[data-cta=ranking]').getAttribute('href')"), '/TrialTest/daily-a2/Ranking');
        assert.equal(await run("document.querySelector('[data-cta=retake]').getAttribute('href')"), '/TrialTest/daily-a2/Take');
        assert(await run("!document.querySelector('[data-cta=retake]').hidden"));
        assert.equal(await run("document.querySelector('[data-crumb-quiz]').getAttribute('href')"), '/TrialTest/daily-a2');
        assert((await run('document.title')).includes('Daily English A2'));
        console.log('PASS: result page for passed attempt (score, counts, time, XP, rank, CTAs)');

        // Result: failed, no retake, private profile
        await open('Result', 102);
        assert.equal(await text('[data-result-title]'), 'Chưa đạt');
        assert(await run("document.querySelector('[data-cta=retake]').hidden"), 'Làm lại must be hidden when allowRetake=false');
        assert((await text('[data-rank-note]')).includes('Bật hồ sơ công khai'));
        assert.equal(await run("document.querySelector('[data-rank-note] a').getAttribute('href')"), '/Account/Profile');
        await open('Result', 103);
        assert.equal(await text('[data-rank-value]'), '—');
        console.log('PASS: result page failed attempt, no retake, private-profile and no-rank states');

        // Result: message states
        await open('Result', 104, 'message');
        assert.equal(await text('[data-message-title]'), 'Bài làm chưa nộp');
        assert.equal(await run("document.querySelector('[data-message-actions] a').getAttribute('href')"), '/TrialTest/daily-a2/Take');
        assert.equal(await run("document.querySelector('[data-message-actions] a').textContent"), 'Tiếp tục làm bài');
        await open('Result', 107, 'message');
        assert.equal(await run("document.querySelector('[data-message-actions] a').getAttribute('href')"), '/TrialTest/daily-a2');
        await open('Result', 105, 'message');
        assert.equal(await text('[data-message-title]'), 'Không tìm thấy lượt làm bài');
        await open('Result', 106, 'message');
        assert.equal(await text('[data-message-title]'), 'Bạn không có quyền xem');
        console.log('PASS: in_progress, abandoned, 404, 403 message states');

        // Review: full
        await open('Review', 101);
        assert.deepEqual(await filterLabels(), ['Tất cả (5)', 'Đúng (2)', 'Sai (2)', 'Bỏ trống (1)']);
        assert.deepEqual(await cards(), ['correct', 'wrong', 'correct', 'wrong', 'skipped']);
        assert(await run("document.querySelector('[data-hidden-notice]').hidden"));
        assert.equal(await run("document.querySelector('[data-back-result]').getAttribute('href')"), '/TrialTest/Result/101');
        // multiple-choice: picked wrong option and correct ones are labelled with text
        const card2 = await run("document.querySelectorAll('[data-review-list] > li')[1].textContent");
        assert(card2.includes('Bạn chọn') && card2.includes('Đáp án đúng'));
        assert(await run("document.querySelectorAll('[data-review-list] > li')[1].querySelectorAll('.result-option--picked').length === 1"));
        // true-false without options renders True/False
        assert((await run("document.querySelectorAll('[data-review-list] > li')[2].textContent")).includes('True'));
        // fill in the blank: per-position marks and the corrected sentence
        const card4 = await run("document.querySelectorAll('[data-review-list] > li')[3].textContent");
        assert(card4.includes('goes') && card4.includes('ate') && card4.includes('Câu đúng') && card4.includes('eats'));
        assert.equal(await run("document.querySelectorAll('[data-review-list] > li')[3].querySelectorAll('.trial-review-blank--ok, .trial-review-blank--bad').length"), 2);
        // skipped + escaping of markup in question text
        const card5 = await run("document.querySelectorAll('[data-review-list] > li')[4].textContent");
        assert(card5.includes('Bỏ trống') && card5.includes('<b>question</b>'));
        assert.equal(await run("document.querySelectorAll('[data-review-list] b').length"), 0);
        // explanation + translation
        assert((await run("document.querySelectorAll('[data-review-list] > li')[0].textContent")).includes('Dịch nghĩa'));
        assert(!(await run("document.querySelectorAll('[data-review-list] > li')[2].textContent")).includes('Giải thích'));
        console.log('PASS: review all question types, skipped, escaping, explanation/translation');

        // Review: filters + hash
        await run("document.querySelector('[data-filter=wrong]').click()");
        assert.deepEqual(await cards(), ['wrong', 'wrong']);
        assert.equal(await run('location.hash'), '#wrong');
        await run("document.querySelector('[data-filter=skipped]').click()");
        assert.deepEqual(await cards(), ['skipped']);
        await run("document.querySelector('[data-filter=correct]').click()");
        assert.deepEqual(await cards(), ['correct', 'correct']);
        await open('Review', 101, 'ready', '#skipped');
        assert.deepEqual(await cards(), ['skipped']);
        assert.equal(await run("document.querySelector('[data-filter=skipped]').getAttribute('aria-pressed')"), 'true');
        console.log('PASS: review filters and URL hash');

        // Review: hidden answers
        await open('Review', 103, 'ready', '#wrong');
        assert(await run("!document.querySelector('[data-hidden-notice]').hidden"));
        assert(await run("document.querySelector('[data-filter=correct]').disabled && document.querySelector('[data-filter=wrong]').disabled"));
        assert(await run("!document.querySelector('[data-filter=all]').disabled && !document.querySelector('[data-filter=skipped]').disabled"));
        assert.deepEqual(await cards(), ['answered', 'answered', 'answered', 'answered', 'skipped'], 'Disabled hash filter falls back to all');
        assert.equal(await run("document.querySelectorAll('.result-option--correct, .result-option--picked, .trial-review-blank--ok, .trial-review-blank--bad, .result-explain').length"), 0);
        assert(!(await run("document.querySelector('[data-review-list]').textContent")).includes('Đáp án đúng'));
        await run("document.querySelector('[data-filter=skipped]').click()");
        assert.deepEqual(await cards(), ['skipped']);
        console.log('PASS: review hidden answers/explanations, disabled Đúng/Sai filters');

        // Review: message states
        await open('Review', 104, 'message');
        assert.equal(await text('[data-message-title]'), 'Bài làm chưa nộp');
        await open('Review', 105, 'message');
        assert.equal(await text('[data-message-title]'), 'Không tìm thấy lượt làm bài');

        // Mobile: no horizontal scroll
        await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 800, deviceScaleFactor: 1, mobile: false });
        for (const [page, id] of [['Result', 101], ['Review', 101]]) {
            await open(page, id);
            assert(await run('document.documentElement.scrollWidth <= innerWidth'), `${page} overflows at 375px`);
        }
        await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await open('Review', 101);
        await run("AppI18n?.setTheme?.('dark');document.documentElement.setAttribute('data-theme','dark');true");
        assert(await run('document.documentElement.scrollWidth <= innerWidth'));
        console.log('PASS: no horizontal scroll at 375px and 1280px, dark theme renders');

        assert.deepEqual(errors, []);
        console.log('PASS: no console errors');
    } finally {
        socket.close();
        await fetch(debug + '/json/close/' + target.id);
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
