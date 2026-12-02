#!/usr/bin/env node
// Top-anchored buttons (the X on full-screen overlays, the mobile menu controls)
// sit below the status bar / notch via env(safe-area-inset-top) and are at least
// 44x44. Static checks only; the layout was measured with headless screenshots.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }

const html = read('index.html');
const notFound = read('404.html');
const quests = read('quests.js');
const lq = read('learning-quests.js');
const sw = read('sw.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++; }
}

const INSET = 'env(safe-area-inset-top, 0px)';

test('index.html and 404.html stay identical, on SW v2752', function () {
    assert.strictEqual(html, notFound);
    assert.ok(sw.includes("const CACHE_NAME = 'btc-archive-v2752'"));
});

test('the viewport meta keeps viewport-fit=cover so env() is live on iPhones', function () {
    const m = html.match(/<meta name="viewport" content="([^"]*)"/);
    assert.ok(m && m[1].includes('viewport-fit=cover'));
    assert.ok(m[1].includes('width=device-width'));
});

test('the shared top-button rule gives a 44x44 tap target', function () {
    const m = html.match(/\.bq-top-close \{([^}]*)\}/);
    assert.ok(m, 'rule exists');
    assert.ok(/min-width:\s*44px/.test(m[1]));
    assert.ok(/min-height:\s*44px/.test(m[1]));
});

test('the search overlay and its X clear the notch', function () {
    assert.ok(html.includes('#searchOverlay { padding-top: calc(16px + ' + INSET + ') !important; }'));
    assert.ok(/<button class="bq-top-close" aria-label="Close search" onclick="var _so=document\.getElementById\('searchOverlay'\)/.test(html));
});

test('the terms modal adds the inset to its top padding and subtracts it from the box height', function () {
    assert.ok(html.includes('#tosModal.open { padding-top: calc(16px + ' + INSET + '); }'));
    assert.ok(html.includes('max-height: min(calc(100vh - 32px - ' + INSET + '), calc(100dvh - 32px - ' + INSET + '))'));
    assert.ok(/#tosModal \.tos-close \{[^}]*width:44px; height:44px;/.test(html));
});

test('the mobile menu header, X and controls clear the notch with 44px targets', function () {
    const at = html.indexOf('.sidebar-header { padding-top: calc(18px + ' + INSET + '); }');
    assert.ok(at !== -1);
    const tail = html.slice(at, at + 900);
    assert.ok(tail.includes('.mobile-close { top: calc(16px + ' + INSET + '); min-width: 44px; min-height: 44px; }'));
    assert.ok(tail.includes('.theme-toggle, #audioBtn { top: calc(16px + ' + INSET + '); }'));
    assert.ok(tail.includes('#volumeSlider { top: calc(24px + ' + INSET + '); }'));
    assert.ok(tail.includes('.sidebar-header .theme-toggle, .sidebar-header #audioBtn { min-width: 44px; min-height: 44px; }'));
    const before = html.slice(html.lastIndexOf('@media (max-width: 900px) {', at), at);
    assert.ok(!before.includes('}\n    }'), 'rules sit inside the 900px media block');
});

test('the quest hub overlay adds the inset on mobile and its X is 44x44', function () {
    assert.ok(quests.includes("'calc(12px + " + INSET + ") 12px 140px'"));
    assert.ok(quests.includes("'calc(100vh - 140px - " + INSET + ")'"));
    assert.ok(/aria-label="Close" onclick="if\(window\._closeQuestScreen\)window\._closeQuestScreen\(\)" style="[^"]*min-width:44px;min-height:44px;"/.test(quests));
});

test('the learning quests lightbox X sits below the notch at 44x44', function () {
    assert.ok(lq.includes('position:fixed;top:calc(16px + ' + INSET + ');right:16px;'));
    assert.ok(/width:44px;height:44px;cursor:pointer;z-index:100000/.test(lq));
});

test('cache busters moved with the edited files', function () {
    assert.strictEqual((html.match(/quests\.js\?v=20261202_v2752/g) || []).length >= 3, true);
    assert.strictEqual((html.match(/learning-quests\.js\?v=20261202_v2752/g) || []).length, 3);
    assert.ok(read('global-chat.js').includes("'quests.js?v=20261202_v2752'"));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
