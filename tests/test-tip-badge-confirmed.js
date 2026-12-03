'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }

const badges = read('badges.js');
const notifs = read('notifications.js');
const ranking = read('ranking.js');
const sw = read('sw.js');
const html = read('index.html');
const html404 = read('404.html');

let pass = 0;
function t(name, fn) { fn(); pass++; console.log('ok', name); }

function loadTipsReceivedCount(currentUser) {
    const ctx = { window: {}, currentUser: currentUser, isFinite: isFinite };
    vm.createContext(ctx);
    const m = badges.match(/function tipsReceivedCount\(\) \{[\s\S]*?\nwindow\.tipsReceivedCount = tipsReceivedCount;/);
    assert.ok(m, 'tipsReceivedCount helper missing');
    vm.runInContext(m[0], ctx);
    return ctx.tipsReceivedCount;
}

t('counts only currentUser.tipsReceived, not localStorage', () => {
    const fn = loadTipsReceivedCount({ tipsReceived: 2 });
    assert.strictEqual(fn(), 2);
    const zero = loadTipsReceivedCount({ tipsReceived: 0 });
    assert.strictEqual(zero(), 0);
    const missing = loadTipsReceivedCount({});
    assert.strictEqual(missing(), 0);
    const none = loadTipsReceivedCount(null);
    assert.strictEqual(none(), 0);
    // Inflated localStorage must not count.
    const ctx = { window: {}, currentUser: {}, isFinite: isFinite, localStorage: { getItem: function () { return '10'; } } };
    vm.createContext(ctx);
    const m = badges.match(/function tipsReceivedCount\(\) \{[\s\S]*?\nwindow\.tipsReceivedCount = tipsReceivedCount;/);
    vm.runInContext(m[0], ctx);
    assert.strictEqual(ctx.tipsReceivedCount(), 0);
});

t('tip received badges and titles use tipsReceivedCount, not localStorage', () => {
    assert.ok(badges.includes('check: () => tipsReceivedCount() >= 10'));
    assert.ok(badges.includes('check: () => tipsReceivedCount() >= 1'));
    assert.ok(badges.includes('check: () => tipsReceivedCount() >= 50'));
    assert.ok(!badges.includes("localStorage.getItem('btc_tips_received')"));
    assert.ok(badges.includes("requiredBadge: 'tip_magnet'"));
    assert.ok(badges.includes("requiredBadge: 'tip_received_50'"));
});

t('notification listener does not increment btc_tips_received on type=tip', () => {
    assert.ok(!/type === 'tip'[\s\S]{0,250}btc_tips_received/.test(notifs));
    assert.ok(notifs.includes("if (nd.type === 'tip')"));
    assert.ok(notifs.includes('no local counter increment'));
});

t('ranking syncs localStorage from users.tipsReceived and does not write back a max-merge', () => {
    assert.ok(!ranking.includes("_syncNum('btc_tips_received'"));
    assert.ok(ranking.includes('parseInt(currentUser.tipsReceived, 10)'));
    assert.ok(ranking.includes("localStorage.setItem('btc_tips_received', String(_tipsRecv))"));
    assert.ok(ranking.includes('tipsReceivedCount()'));
});

t('placeholder SW is v2755 and changed-file cache busters moved', () => {
    assert.ok(sw.includes("const CACHE_NAME = 'btc-archive-v2755'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2748'"));
    assert.ok(html.includes('ranking.js?v=20261209_v2792'));
    assert.ok(html.includes('notifications.js?v=20261209_v2792'));
    assert.ok(html.includes('bundle.min.js?v=20261209_v2792'));
    assert.ok(!html.includes('ranking.js?v=20261128_v2746'));
    assert.ok(!html.includes('notifications.js?v=20261106_v2512'));
    assert.ok(!html.includes('bundle.min.js?v=20261128_v2744'));
    assert.strictEqual(html, html404);
});

console.log('passed', pass);
