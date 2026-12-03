// Computed Chess Flex square size at phone widths 360, 390 and 430.
// Uses headless Chrome so the measurement is a real layout, not a string check.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawn } = require('child_process');
const root = path.join(__dirname, '..');

function read(name) {
    return fs.readFileSync(path.join(root, name), 'utf8');
}

function extractConcatString(src, startNeedle, endNeedle) {
    const start = src.indexOf(startNeedle);
    if (start < 0) throw new Error('missing start: ' + startNeedle);
    const end = src.indexOf(endNeedle, start);
    if (end < 0) throw new Error('missing end: ' + endNeedle);
    const block = src.slice(start + startNeedle.length, end);
    const parts = [];
    const re = /'((?:\\'|[^'])*)'/g;
    let m;
    while ((m = re.exec(block))) {
        parts.push(m[1].replace(/\\'/g, "'"));
    }
    if (!parts.length) throw new Error('no string parts in ' + startNeedle);
    return parts.join('');
}

function pageHtml() {
    const quests = read('quests.js');
    const responsive = extractConcatString(
        quests,
        "qhCss.textContent =",
        "document.head.appendChild(qhCss);"
    );
    const chessCss = extractConcatString(
        quests,
        "st.id = 'chessFlexCss';\n    st.textContent =",
        "document.head.appendChild(st);"
    );
    const flexCss = extractConcatString(
        quests,
        "var html = '<style>' +",
        "'</style>';"
    );
    const squares = Array.from({ length: 64 }, function (_, i) {
        const dark = ((Math.floor(i / 8) + (i % 8)) % 2 === 0);
        return '<button type="button" class="cf-sq ' + (dark ? 'cf-d' : 'cf-l') + '"><span class="cf-pc cf-w" style="font-variant-emoji:text">&#9812;&#xfe0e;</span></button>';
    }).join('');
    return '<!doctype html><html><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width, initial-scale=1">' +
        '<style>html,body{margin:0;padding:0;background:#111;}</style>' +
        '<style>' + responsive + '</style>' +
        '<style>' + chessCss + '</style>' +
        '<style>' + flexCss + '</style>' +
        '</head><body>' +
        '<div id="questHubOverlay" style="position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.88);z-index:100000;display:flex;align-items:flex-start;justify-content:center;padding:12px 12px 140px;box-sizing:border-box;overflow-y:auto;">' +
        '<div id="questHubModal" style="background:#141425;border:1px solid #444;width:100%;max-width:520px;border-radius:24px;overflow:hidden;display:flex;flex-direction:column;position:relative;box-sizing:border-box;">' +
        '<div id="questHubHeader" style="padding:16px 12px 0;flex-shrink:0;"><div style="display:flex;justify-content:space-between;align-items:center;"><h2 style="margin:0;">Daily Flex</h2><button type="button" id="questHubClose" aria-label="Close" style="background:none;border:none;color:#aaa;font-size:1.5rem;cursor:pointer;padding:4px;min-width:44px;min-height:44px;">✕</button></div></div>' +
        '<div id="questHubBody" style="padding:0 0 16px;overflow-y:auto;flex:1;box-sizing:border-box;">' +
        '<div class="flex-card" id="flex-card-lightning">' +
        '<div><div class="flex-card-name">Spend via Lightning</div><div class="flex-card-desc">Solve the daily mate.</div></div>' +
        '<div id="chess-wrap-lightning" class="cf-wrap">' +
        '<div id="chess-board-lightning" class="cf-board" role="grid">' + squares + '</div>' +
        '<div class="cf-row"><button type="button" class="flex-btn" id="chess-flip-lightning">Flip board</button></div>' +
        '</div></div></div></div>' +
        '<button type="button" id="questHubShare" data-mini-share="quests" style="min-width:44px;min-height:44px;padding:8px 12px;border-radius:10px;border:1px solid rgba(247,147,26,0.55);background:#1a120b;color:#fff;font-weight:700;cursor:pointer;font-family:inherit;flex-shrink:0;">Share</button>' +
        '</div>' +
        '<script>document.getElementById("questHubShare").addEventListener("click",function(e){e.preventDefault();e.stopPropagation();window.__shareClicked=(window.__shareClicked||0)+1;});</script>' +
        '</body></html>';
}

function chromePath() {
    const candidates = [process.env.CHROME_PATH, '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/local/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
    for (let i = 0; i < candidates.length; i++) {
        if (candidates[i] && fs.existsSync(candidates[i])) return candidates[i];
    }
    throw new Error('Chrome is not installed');
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function openDevtoolsSocket(url) {
    let ws, pkg;
    try { pkg = require('ws'); } catch (e) { pkg = null; }
    if (pkg) {
        ws = new pkg(url);
    } else if (typeof WebSocket !== 'undefined') {
        ws = new WebSocket(url);
    } else {
        return null;
    }
    return {
        send: function (data) { ws.send(data); },
        ready: new Promise(function (resolve, reject) {
            const fail = function (err) { reject(err); };
            if (typeof ws.addEventListener === 'function') {
                ws.addEventListener('open', function () { resolve(); });
                ws.addEventListener('error', fail);
                return;
            }
            ws.on('open', function () { resolve(); });
            ws.on('error', fail);
        }),
        onMessage: function (fn) {
            function text(data) { return typeof data === 'string' ? data : String(data); }
            if (!pkg && typeof ws.addEventListener === 'function') {
                ws.addEventListener('message', function (ev) { fn(text(ev && ev.data)); });
                return;
            }
            ws.on('message', function (data) { fn(text(data)); });
        },
        close: function () { try { ws.close(); } catch (e) {} }
    };
}


async function startChrome(debugPort, userDir) {
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
        const child = spawn(chromePath(), [
            '--headless=new',
            '--disable-gpu',
            '--no-sandbox',
            '--disable-dev-shm-usage',
            '--hide-scrollbars',
            '--remote-debugging-port=' + debugPort,
            '--user-data-dir=' + userDir,
            'about:blank',
        ], { stdio: 'ignore' });
        let version = null;
        for (let i = 0; i < 80; i++) {
            try {
                const res = await fetch('http://127.0.0.1:' + debugPort + '/json/version');
                if (res.ok) { version = await res.json(); break; }
            } catch (e) { /* starting */ }
            // Chrome may have died immediately
            if (child.exitCode != null) break;
            await sleep(100);
        }
        if (version) return { child: child, version: version };
        try { child.kill('SIGKILL'); } catch (e) {}
        lastErr = new Error('chrome did not open a debugging port');
        await sleep(400);
        debugPort = 40000 + Math.floor(Math.random() * 20000);
    }
    throw lastErr || new Error('chrome did not open a debugging port');
}

async function measureAt(width, html) {
    const dir = fs.mkdtempSync(path.join('/tmp', 'chess-flex-layout-'));
    const page = path.join(dir, 'index.html');
    fs.writeFileSync(page, html);
    const net = http.createServer(function (req, res) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
    });
    await new Promise(function (resolve) { net.listen(0, '127.0.0.1', resolve); });
    const portHttp = net.address().port;
    let debugPort = 40000 + Math.floor(Math.random() * 20000);
    const started = await startChrome(debugPort, path.join(dir, 'chrome'));
    const child = started.child;
    debugPort = started.version.webSocketDebuggerUrl ? debugPort : debugPort;
    // Prefer the port we actually connected on: recover from the version websocket if needed
    try {
        const u = new URL(started.version.webSocketDebuggerUrl);
        if (u.port) debugPort = parseInt(u.port, 10);
    } catch (e) {}
    let ws;
    try {
        let target = null;
        for (let i = 0; i < 20 && !target; i++) {
            const list = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
            target = list.find(function (item) { return item.type === 'page' && item.webSocketDebuggerUrl; });
            if (!target) await sleep(100);
        }
        if (!target || !target.webSocketDebuggerUrl) throw new Error('no chrome page target');
        ws = openDevtoolsSocket(target.webSocketDebuggerUrl);
        if (!ws) throw new Error('WebSocket is not defined and require("ws") failed');
        await ws.ready;
        let nextId = 0;
        const pending = new Map();
        ws.onMessage(function (data) {
            const msg = JSON.parse(data);
            if (!msg.id || !pending.has(msg.id)) return;
            const waiter = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
            else waiter.resolve(msg.result);
        });
        function send(method, params) {
            const id = ++nextId;
            return new Promise(function (resolve, reject) {
                pending.set(id, { resolve: resolve, reject: reject });
                ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
            });
        }
        await send('Page.enable');
        await send('Runtime.enable');
        await send('Emulation.setDeviceMetricsOverride', {
            width: width,
            height: 800,
            deviceScaleFactor: 1,
            mobile: true,
        });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + portHttp + '/' });
        let m = null;
        for (let i = 0; i < 50; i++) {
            await sleep(100);
            const evaled = await send('Runtime.evaluate', {
                expression: "document.querySelector('.cf-sq') ? 'READY' : 'PENDING'",
                returnByValue: true
            });
            const text = evaled && evaled.result && evaled.result.value;
            if (text === 'READY') break;
        }
        const evaled = await send('Runtime.evaluate', {
            expression: `(() => {
                const board = document.querySelector('.cf-board');
                const wrap = document.querySelector('.cf-wrap');
                const modal = document.getElementById('questHubModal');
                const flip = document.getElementById('chess-flip-lightning');
                const share = document.getElementById('questHubShare');
                const close = document.getElementById('questHubClose');
                const sqs = [...document.querySelectorAll('.cf-sq')].map((e) => {
                    const r = e.getBoundingClientRect();
                    return { w: r.width, h: r.height };
                });
                function box(el) { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, t: r.top, r: r.right, b: r.bottom, l: r.left }; }
                function overlap(a, b) { return a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t; }
                const br = board.getBoundingClientRect();
                const wr = wrap.getBoundingClientRect();
                const mr = modal.getBoundingClientRect();
                const fr = flip.getBoundingClientRect();
                const sr = box(share);
                const cr = box(close);
                const brb = box(board);
                const glyph = document.querySelector('.cf-pc');
                const gs = glyph ? getComputedStyle(glyph) : null;
                const cs = getComputedStyle(document.getElementById('questHubOverlay'));
                return {
                    viewport: window.innerWidth,
                    modalW: mr.width,
                    wrapW: wr.width,
                    boardW: br.width,
                    boardH: br.height,
                    sq: sqs[0],
                    sqMin: Math.min(...sqs.map((s) => Math.min(s.w, s.h))),
                    sqMax: Math.max(...sqs.map((s) => Math.max(s.w, s.h))),
                    sqCount: sqs.length,
                    flipH: fr.height,
                    shareW: sr.w,
                    shareH: sr.h,
                    sharePos: cs && getComputedStyle(share).position,
                    overlayDir: cs && cs.flexDirection,
                    shareOverlapsClose: overlap(sr, cr),
                    shareOverlapsBoard: overlap(sr, brb),
                    glyphFamily: gs && gs.fontFamily,
                    glyphVariant: gs && gs.fontVariantEmoji
                };
            })()`,
            returnByValue: true,
            awaitPromise: false,
        });
        return evaled.result.value;
    } finally {
        if (ws) ws.close();
        try { child.kill('SIGKILL'); } catch (e) {}
        try { net.close(); } catch (e) {}
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e2) {}
    }
}

async function clickShareAt(width, html) {
    // Reuse measureAt's chrome session by a slimmer helper that clicks Share.
    const net = http.createServer(function (req, res) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
    });
    await new Promise(function (resolve) { net.listen(0, '127.0.0.1', resolve); });
    const portHttp = net.address().port;
    const dir = fs.mkdtempSync(path.join('/tmp', 'chess-flex-share-'));
    let debugPort = 40000 + Math.floor(Math.random() * 20000);
    const started = await startChrome(debugPort, path.join(dir, 'chrome'));
    const child = started.child;
    try {
        const u = new URL(started.version.webSocketDebuggerUrl);
        if (u.port) debugPort = parseInt(u.port, 10);
    } catch (e) {}
    let ws;
    try {
        let target = null;
        for (let i = 0; i < 20 && !target; i++) {
            const list = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
            target = list.find(function (item) { return item.type === 'page' && item.webSocketDebuggerUrl; });
            if (!target) await sleep(100);
        }
        if (!target) throw new Error('no chrome page target');
        ws = openDevtoolsSocket(target.webSocketDebuggerUrl);
        await ws.ready;
        let nextId = 0;
        const pending = new Map();
        ws.onMessage(function (data) {
            const msg = JSON.parse(data);
            if (!msg.id || !pending.has(msg.id)) return;
            const waiter = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) waiter.reject(new Error(JSON.stringify(msg.error)));
            else waiter.resolve(msg.result);
        });
        function send(method, params) {
            const id = ++nextId;
            return new Promise(function (resolve, reject) {
                pending.set(id, { resolve: resolve, reject: reject });
                ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
            });
        }
        await send('Page.enable');
        await send('Runtime.enable');
        await send('Emulation.setDeviceMetricsOverride', { width: width, height: 800, deviceScaleFactor: 1, mobile: true });
        await send('Page.navigate', { url: 'http://127.0.0.1:' + portHttp + '/' });
        for (let i = 0; i < 50; i++) {
            await sleep(100);
            const ev = await send('Runtime.evaluate', { expression: "document.getElementById('questHubShare') ? 'READY' : 'PENDING'", returnByValue: true });
            if (ev && ev.result && ev.result.value === 'READY') break;
        }
        const box = await send('Runtime.evaluate', {
            expression: "(() => { const r = document.getElementById('questHubShare').getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 }; })()",
            returnByValue: true
        });
        const pt = box.result.value;
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
        await sleep(100);
        const ev = await send('Runtime.evaluate', { expression: "window.__shareClicked || 0", returnByValue: true });
        return ev.result.value;
    } finally {
        if (ws) ws.close();
        try { child.kill('SIGKILL'); } catch (e) {}
        try { net.close(); } catch (e) {}
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e2) {}
    }
}

async function main() {

    const html = pageHtml();
    assert.ok(html.includes('@media (max-width:430px)'), 'harness is missing the phone CSS');
    assert.ok(html.includes('min-height:44px'), 'harness is missing the 44px Flip rule');
    const widths = [360, 390, 430];
    for (const width of widths) {
        const m = await measureAt(width, html);
        assert.strictEqual(m.viewport, width, 'viewport at ' + width);
        assert.strictEqual(m.sqCount, 64, '64 squares at ' + width);
        assert.ok(m.sqMin >= 40, 'squares too small at ' + width + 'px: ' + m.sqMin);
        assert.ok(m.sqMax - m.sqMin < 1.5, 'uneven squares at ' + width + ': ' + m.sqMin + '-' + m.sqMax);
        assert.ok(m.flipH >= 44, 'Flip button shorter than 44px at ' + width + ': ' + m.flipH);
        assert.ok(m.shareW >= 44 && m.shareH >= 44, 'Share button smaller than 44px at ' + width + ': ' + m.shareW + 'x' + m.shareH);
        assert.strictEqual(m.sharePos, 'absolute', 'Share should be out of flow at ' + width + ', got ' + m.sharePos);
        assert.strictEqual(m.overlayDir, 'column', 'overlay should be a column at ' + width + ', got ' + m.overlayDir);
        assert.ok(!m.shareOverlapsClose, 'Share overlaps the close X at ' + width);
        assert.ok(!m.shareOverlapsBoard, 'Share overlaps the board at ' + width);
        // Full phone width minus 12px padding on each side, minus the 1px modal border.
        const expectedModal = width - 24;
        assert.ok(Math.abs(m.modalW - expectedModal) <= 2, 'modal width ' + m.modalW + ' at ' + width + ', expected about ' + expectedModal);
        if (width === 360) {
            assert.ok(m.boardW >= 330 && m.boardW <= 338, 'board width at 360 should be about 336, got ' + m.boardW);
            assert.ok(m.sq.w >= 40 && m.sq.w <= 44, 'square size at 360 should be about 42, got ' + m.sq.w);
        }
        console.log('OK  ' + width + 'px: modal=' + m.modalW.toFixed(1) + ' board=' + m.boardW.toFixed(1) + ' sq=' + m.sq.w.toFixed(1) + 'x' + m.sq.h.toFixed(1) + ' flip=' + m.flipH.toFixed(1) + ' share=' + m.shareW.toFixed(1) + 'x' + m.shareH.toFixed(1) + ' pos=' + m.sharePos);
    }

    // Desktop: Share may stay in-flow to the right of the 520px modal.
    const desk = await measureAt(800, html);
    assert.ok(desk.modalW <= 522, 'desktop modal should keep max-width 520, got ' + desk.modalW);
    assert.ok(desk.modalW >= 500, 'desktop modal unexpectedly narrow: ' + desk.modalW);
    assert.ok(desk.shareW >= 44 && desk.shareH >= 44, 'desktop Share smaller than 44px');
    assert.ok(desk.overlayDir !== 'column', 'desktop overlay should not be forced to a column, got ' + desk.overlayDir);
    assert.ok(!desk.shareOverlapsClose, 'desktop Share overlaps the close X');
    assert.ok(!desk.shareOverlapsBoard, 'desktop Share overlaps the board');
    console.log('OK  800px desktop: modal=' + desk.modalW.toFixed(1) + ' share pos=' + desk.sharePos + ' dir=' + desk.overlayDir);

    // Click Share at 360 and confirm the handler fires (still tappable).
    const click = await clickShareAt(360, html);
    assert.strictEqual(click, 1, 'Share click did not fire, got ' + click);
    console.log('OK  Share click at 360 fired');
}


main().catch(function (err) {
    console.error(err && err.stack || err);
    process.exit(1);
});
