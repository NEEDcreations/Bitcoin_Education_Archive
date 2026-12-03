#!/usr/bin/env node
'use strict';
// Badge/profile UI fixes for the Dec 3 live baseline: tier sheet stacking,
// badge catalog first paint, Silver contrast, and 12px / 44px chrome.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }

const index = read('index.html');
const ranking = read('ranking.js');
const badges = read('badges.js');
const mobile = read('mobile-ux.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++; }
}

function contrast(fg, bg) {
    function lum(hex) {
        const n = parseInt(hex.slice(1), 16);
        const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(function (c) {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    }
    const L1 = lum(fg), L2 = lum(bg);
    const hi = Math.max(L1, L2), lo = Math.min(L1, L2);
    return (hi + 0.05) / (lo + 0.05);
}

test('index.html and 404.html stay identical', function () {
    assert.strictEqual(index, read('404.html'));
});

test('the tier sheet stacks above #leaderboard and hides the board while open', function () {
    assert.ok(index.includes('#leaderboard {') && index.includes('z-index: 300000'));
    assert.ok(index.includes('#badgeTierModal { z-index: 310000 !important; }'));
    assert.ok(index.includes('body.bq-tier-modal-open #leaderboard { visibility: hidden !important; pointer-events: none !important; }'));
    assert.ok(badges.includes("open.style.zIndex = '310000'"));
    assert.ok(badges.includes("classList.add('bq-tier-modal-open')"));
    assert.ok(badges.includes("classList.remove('bq-tier-modal-open')"));
});

test('Silver label text is darkened on light cards to at least 4.5:1, medal colour unchanged', function () {
    assert.ok(badges.includes("{ name: 'Silver', color: '#c0c7d1'"));
    assert.ok(index.includes('[data-theme="light"] #badgeTierModal .btm-row:nth-child(2) .btm-name { color: #4b5563; }'));
    assert.ok(badges.includes("names[i].style.color = '#4b5563'"));
    const ratio = contrast('#4b5563', '#ffffff');
    assert.ok(ratio >= 4.5, 'contrast was ' + ratio);
    // Medal colour is still the silver metal, not the dark text.
    assert.ok(!badges.includes("{ name: 'Silver', color: '#4b5563'"));
});

test('the badge catalog paints before the auth wait, and a failed wait does not wipe it', function () {
    const fnStart = ranking.indexOf('async function toggleLeaderboard()');
    const auth = ranking.indexOf('await _lbAuthReady(15000)', fnStart);
    const firstShell = ranking.indexOf('_lbBadgeShellHtml()', fnStart);
    assert.ok(fnStart > 0 && auth > 0 && firstShell > 0);
    assert.ok(firstShell < auth, 'catalog / skeleton is in the first paint, before _lbAuthReady');
    assert.ok(ranking.includes('function _lbBadgeShellHtml()'));
    assert.ok(ranking.includes('id="lbBadgesSlot"'));
    assert.ok(ranking.includes('class="badges-grid"'));
    const fail = ranking.indexOf('Sign-in is still finishing', fnStart);
    assert.ok(fail > auth);
    const failBlock = ranking.slice(auth, auth + 1800);
    assert.ok(failBlock.includes('_lbWaitList.innerHTML') || failBlock.includes("getElementById('lbXpList')"));
    assert.ok(!failBlock.includes("lb.innerHTML = '<div style=\"padding:20px;text-align:center;color:#f97316;\">Sign-in is still finishing"));
});

test('HOME brand and bottom-nav labels are 12px, theme and Topics are 44px targets', function () {
    assert.ok(index.includes('.mobile-bar .mobile-brand-home { font-size:12px;'));
    assert.ok(!/\.mobile-brand-home \{ font-size:0\.55rem;/.test(index));
    assert.ok(mobile.includes(".bnav-label{font-size:12px;"));
    assert.ok(!/bnav-label" style="line-height:1.1;font-size:0\.55rem;"/.test(mobile));
    assert.ok(index.includes('id="mobileThemeBtn"') && index.includes('width:44px;height:44px;min-width:44px;min-height:44px;'));
    assert.ok(!/id="mobileThemeBtn"[^>]*width:36px;height:36px;/.test(index));
    assert.ok(index.includes('☰ Topics</button>'));
    const topics = index.slice(index.lastIndexOf('<button onclick="toggleMenu()"'), index.indexOf('☰ Topics</button>'));
    assert.ok(topics.includes('min-height:44px') && topics.includes('min-width:44px'));
    assert.ok(index.includes('.mobile-bar .mobile-tools button { min-width:44px; min-height:44px;'));
});

test('the stacking hook raises z-index and hides #leaderboard when the sheet is in the DOM', function () {
    const start = badges.indexOf('// Stack the 5-tier sheet above #leaderboard');
    assert.ok(start > 0);
    const hook = badges.slice(start);
    const body = { className: '', getAttribute: function () { return 'light'; }, classList: null };
    body.classList = {
        add: function (c) { if ((' ' + body.className + ' ').indexOf(' ' + c + ' ') === -1) body.className += (body.className ? ' ' : '') + c; },
        remove: function (c) { body.className = body.className.split(/\s+/).filter(function (x) { return x && x !== c; }).join(' '); }
    };
    const silver = { textContent: 'Silver', style: {} };
    const bronze = { textContent: 'Bronze', style: {} };
    const modal = { style: {}, querySelectorAll: function () { return [bronze, silver]; } };
    let modalPresent = true;
    const sandbox = {
        document: {
            body: body,
            documentElement: { getAttribute: function () { return 'light'; } },
            getElementById: function (id) { return (id === 'badgeTierModal' && modalPresent) ? modal : null; }
        },
        window: {},
        setTimeout: function (fn) { fn(); return 0; },
        MutationObserver: function () { this.observe = function () {}; }
    };
    sandbox.window = sandbox;
    sandbox.document.documentElement = sandbox.document.documentElement;
    vm.createContext(sandbox);
    vm.runInContext(hook + '\nwindow._bqSyncTierModalStack();', sandbox);
    assert.strictEqual(modal.style.zIndex, '310000');
    assert.ok((' ' + body.className + ' ').indexOf(' bq-tier-modal-open ') !== -1);
    assert.strictEqual(silver.style.color, '#4b5563');
    assert.ok(!bronze.style.color, 'only Silver text is darkened');
    modalPresent = false;
    sandbox._bqSyncTierModalStack();
    assert.ok((' ' + body.className + ' ').indexOf(' bq-tier-modal-open ') === -1);
});

if (failed) {
    console.log(failed + ' failed, ' + passed + ' passed');
    process.exit(1);
}
console.log(passed + ' passed, 0 failed');
