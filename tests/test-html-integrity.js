// =============================================
// HTML INTEGRITY TESTS  
// Ensures critical elements and script references exist
// Run: node tests/test-html-integrity.js
// =============================================
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
let passed = 0, failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`✅ ${name}`);
        passed++;
    } catch (e) {
        console.log(`❌ ${name}: ${e.message}`);
        failed++;
    }
}

// Critical DOM elements
test('usernameModal exists', () => assert(html.includes('id="usernameModal"')));
test('username-box exists inside modal', () => assert(html.includes('class="username-box')));
test('hero section exists', () => assert(html.includes('id="hero"')));
test('sidebar exists', () => assert(html.includes('id="sidebar"')));
test('main content area exists', () => assert(html.includes('id="msgs"')));
test('leaderboard element exists', () => assert(html.includes('id="leaderboard"')));
test('forumContainer exists', () => assert(html.includes('id="forumContainer"')));
test('questModal exists', () => assert(html.includes('id="questModal"')));

// Critical script references
test('bundle.min.js referenced', () => assert(html.match(/src="\/?bundle\.min\.js\?v=[\w]+"/)));
// app.js is now in bundle.js
// nacho-qa.js is now in bundle.js
// nacho.js is now in bundle.js
// channel_index.js is now in bundle.js
// messaging.js is now in bundle.js
// forum.js is now in bundle.js
// marketplace.js is now in bundle.js
// engagement.js is now in bundle.js
// mobile-ux.js is now in bundle.js

// All scripts should be deferred (except inline)
test('all external scripts are deferred', () => {
    const scriptTags = html.match(/<script src="[^"]*"[^>]*>/g) || [];
    // auth-display.js is intentionally blocking. It only paints a display-only
    // signed-in class during HTML parse, before first paint. It grants nothing.
    // twa-mode.js is also blocking: in the Android app it must hide Premium and
    // Kids entry points before first paint and before the deferred app runs.
    const nonDeferred = scriptTags.filter(s => !s.includes('defer') && !s.includes('async') && !s.includes('gstatic') && !s.includes('security-patches') && !s.includes('beats-censor.js') && !s.includes('auth-display.js') && !s.includes('/twa-mode.js?'));
    assert(nonDeferred.length === 0, `Non-deferred scripts: ${nonDeferred.join(', ')}`);
    const blockingDisplay = scriptTags.filter(s => s.includes('auth-display.js'));
    assert(blockingDisplay.length === 1, 'auth-display.js should be the one blocking local painter');
    assert(!blockingDisplay[0].includes('defer') && !blockingDisplay[0].includes('async'), 'auth-display.js stays parser-blocking so the class is set before first paint');
    const blockingTwa = scriptTags.filter(s => s.includes('/twa-mode.js?'));
    assert(blockingTwa.length === 1 && !blockingTwa[0].includes('defer') && !blockingTwa[0].includes('async'), 'twa-mode.js stays parser-blocking');
});

// Firebase SDK loaded
test('Firebase app SDK loaded', () => assert(html.includes('firebase-app-compat.js')));
test('Firebase auth SDK loaded', () => assert(html.includes('firebase-auth-compat.js')));
test('Firebase firestore SDK loaded', () => assert(html.includes('firebase-firestore-compat.js')));

// 404.html matches index.html
test('404.html matches index.html', () => {
    const html404 = fs.readFileSync(path.join(__dirname, '..', '404.html'), 'utf8');
    assert(html === html404, '404.html differs from index.html');
});

// Service worker precaches critical files
test('SW does not precache bundle (intentional - keeps install fast)', () => {
    const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
    assert(!sw.includes("'./bundle"), 'bundle should not be in SW PRE_CACHE');
});
// ranking.js is now in bundle.js

// Official Rules contact email (Phil, Nov 30: must be info.603btc@gmail.com)
test('raffle Official Rules use info.603btc@gmail.com, not info@603btc.com', () => {
    const rules = fs.readFileSync(path.join(__dirname, '..', 'raffle-rules.html'), 'utf8');
    assert(!rules.includes('info@603btc.com'), 'raffle-rules.html still has info@603btc.com');
    assert(rules.includes('mailto:info.603btc@gmail.com'), 'raffle-rules.html missing mailto:info.603btc@gmail.com');
    const hits = rules.split('info.603btc@gmail.com').length - 1;
    assert(hits === 6, `expected 6 occurrences (3 mailto hrefs + 3 visible addresses), got ${hits}`);
});

// Forum post admin alert (Phil, Dec 2: switch to info.603btc@gmail.com)
test('onForumPost alerts go to info.603btc@gmail.com, not needcreations@gmail.com', () => {
    const fn = fs.readFileSync(path.join(__dirname, '..', 'functions/index.js'), 'utf8');
    const start = fn.indexOf('exports.onForumPost =');
    assert(start >= 0, 'exports.onForumPost is missing');
    const next = fn.indexOf('\nexports.', start + 1);
    const body = next === -1 ? fn.slice(start) : fn.slice(start, next);
    assert(body.includes("subject: '🗣️ New Forum Post:"), 'onForumPost is not the forum alert mailer');
    assert(body.includes("to: 'info.603btc@gmail.com'"), 'onForumPost must email info.603btc@gmail.com');
    assert(!body.includes('needcreations@gmail.com'), 'onForumPost must not email needcreations@gmail.com');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);

// Direct link routes — ensure hash routes are handled in app.js
test('direct link: #nacho route handled', () => {
    const bundle = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
    assert(bundle.includes("h === 'nacho'"), '#nacho direct link not handled');
});
test('direct link: #forum route handled', () => {
    const bundle = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
    assert(bundle.includes("h === 'forum'"), '#forum direct link not handled');
});
test('direct link: #marketplace route handled', () => {
    const bundle = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
    assert(bundle.includes("h === 'marketplace'"), '#marketplace direct link not handled');
});
test('direct link: #irl-sync route handled', () => {
    const bundle = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
    assert(bundle.includes("h === 'irl-sync'"), '#irl-sync direct link not handled');
});
test('direct link: #bitcoin-beats route handled', () => {
    const bundle = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
    assert(bundle.includes("h === 'bitcoin-beats'"), '#bitcoin-beats direct link not handled');
});
test('direct link: #dms route handled', () => {
    const bundle = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
    assert(bundle.includes("h === 'dms'"), '#dms direct link not handled');
});
