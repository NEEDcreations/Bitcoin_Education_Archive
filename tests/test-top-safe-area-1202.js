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

const lq2 = read('learning-quests.js');
const msg = read('messaging.js');
const pop = read('proof-of-play.js');
const app = read('app.js');

test('learning quests pages add the inset to their 56px top padding and the X buttons are 44x44', function () {
    const pads = lq2.match(/padding:calc\(56px \+ env\(safe-area-inset-top, 0px\)\) 16px 40px/g) || [];
    assert.strictEqual(pads.length, 5);
    assert.ok(!lq2.includes('padding:56px 16px 40px'));
    assert.ok(/<button class="bq-top-close" onclick="document\.getElementById\(\\'lqHub\\'\)\.remove\(\);/.test(lq2));
    assert.ok(/<button class="bq-top-close" onclick="document\.getElementById\(\\'lqLesson\\'\)\.remove\(\)"/.test(lq2));
    assert.ok(/<button class="bq-top-close" onclick="document\.getElementById\(\\'lqDigDeeper\\'\)\.remove\(\)"/.test(lq2));
});

test('the top-flush user profile modal adds the inset and its X is 44x44', function () {
    assert.ok(msg.includes('align-items:flex-start;justify-content:center;padding:calc(20px + ' + INSET + ') 0 20px;overflow-y:auto;'));
    assert.ok(msg.includes('<button class="bq-top-close" aria-label="Close" onclick="event.stopPropagation();document.getElementById(\\\'userProfileModal\\\').remove()" style="float:right;'));
    assert.ok(!msg.includes('flex-start;justify-content:center;padding:20px 0;overflow-y:auto;'));
});

test('Proof of Play header clears the notch and its back button is 44x44', function () {
    assert.ok(/padding: 10px 16px;\n\s+padding-top: calc\(10px \+ env\(safe-area-inset-top, 0px\)\);/.test(pop));
    assert.ok(pop.includes('<button class="bq-top-close" onclick="exitProofOfPlay()"'));
    assert.ok(app.includes("'proof-of-play.js?v=20261202_v2752'"));
    assert.ok(html.includes('proof-of-play.js?v=20261202_v2752'));
});

test('the rebuilt bundle carries the profile modal change and the new buster', function () {
    const src = read('bundle.src.js');
    assert.ok(src.includes('padding:calc(20px + ' + INSET + ') 0 20px;overflow-y:auto;'));
    assert.ok(src.includes('class="bq-top-close" aria-label="Close" onclick="event.stopPropagation();document.getElementById(\\\'userProfileModal\\\').remove()"'));
    assert.strictEqual(read('bundle.js'), read('bundle.min.js'));
    assert.ok(read('bundle.min.js').includes('class="bq-top-close" aria-label="Close"'));
    assert.ok(html.includes('/bundle.min.js?v=20261202_v2752b" as="script"'));
    assert.ok(html.includes('src="/bundle.min.js?v=20261202_v2752b" defer fetchpriority="high"'));
});

test('the five 20px+40px overlays now add the inset and their X buttons use .bq-top-close', function () {
    const pad = 'padding:calc(20px + ' + INSET + ') 20px 20px';
    const dash = read('bitcoin-dashboard.js');
    assert.ok(dash.includes('justify-content:center;' + pad + ';overflow-y:auto;'));
    assert.ok(dash.includes('<button class="bq-top-close" aria-label="Close" onclick="closeDashboard()"'));
    const meet = read('meetup-builder.js');
    assert.strictEqual((meet.match(/align-items:flex-start;justify-content:center;padding:calc\(20px \+ env\(safe-area-inset-top, 0px\)\) 20px 20px;/g) || []).length, 2);
    assert.ok(meet.includes('<button class="bq-top-close" aria-label="Close" onclick="document.getElementById(\\\'meetupBuilderOverlay\\\').remove()"'));
    assert.ok(meet.includes('<button class="bq-top-close" aria-label="Close" onclick="document.getElementById(\\\'meetupBuilderSubmitOverlay\\\').remove()"'));
    const notif = read('notifications.js');
    assert.ok(notif.includes('justify-content:center;' + pad + ';overflow-y:auto;'));
    assert.ok(notif.includes('<button class="bq-top-close" aria-label="Close" onclick="document.getElementById(\\\'notifOverlay\\\').remove()"'));
    const rank = read('ranking.js');
    assert.ok(rank.includes("' + artistZ + ';background:rgba(0,0,0,0.85);") || rank.includes('artistZ + '));
    assert.ok(rank.includes('justify-content:center;' + pad + ';overflow-y:auto;-webkit-overflow-scrolling:touch;'));
    assert.ok(rank.includes('<button class="bq-top-close" aria-label="Close" onclick="document.getElementById(\\\'artistProfileModal\\\').remove()"'));
    assert.ok(app.includes('z-index:260000;display:flex;align-items:flex-start;justify-content:center;background:rgba(2,6,23,0.9);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);' + pad + ';overflow-y:auto;'));
    assert.ok(app.includes('<button class="bq-top-close" aria-label="Close" onclick="window._closeDonateModal()"'));
    // features.js stays as it was: no top X, card still has a 40px top margin
    assert.ok(read('features.js').includes('max-width:500px;width:100%;margin:40px auto'));
});

test('cache busters for the five overlays moved with the edited files', function () {
    assert.ok(html.includes('src="/ranking.js?v=20261202_v2752"'));
    assert.ok(html.includes('notifications.js?v=20261202_v2752'));
    assert.ok(html.includes('meetup-builder.js?v=20261202_v2752'));
    assert.ok(!html.includes('ranking.js?v=20261128_v2746'));
    assert.ok(!html.includes('notifications.js?v=20261106_v2512'));
    assert.ok(!html.includes('meetup-builder.js?v=20260713'));
    const src = read('bundle.src.js');
    assert.ok(src.includes('padding:calc(20px + ' + INSET + ') 20px 20px;overflow-y:auto;-webkit-overflow-scrolling:touch;opacity:0;'));
    assert.ok(read('ranking.js').includes("s.src = 'notifications.js?v=20261202_v2752'"));
    assert.ok(read('reset-reminder-ui.js').includes("s.src = '/notifications.js?v=20261202_v2752'"));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
