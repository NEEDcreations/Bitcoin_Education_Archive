#!/usr/bin/env node
// Pre-age sats promises get a short 18+ qualifier. Lists each changed string.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log('✅ ' + name);
        passed++;
    } catch (e) {
        console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e));
        failed++;
    }
}

// before/after for every pre-age sats promise this branch changes.
const CHANGES = [
    {
        files: ['index.html', '404.html'],
        before: 'Sign up free and earn sats',
        after: 'Sign up free. Earn sats (18+).'
    },
    {
        files: ['index.html', '404.html'],
        before: 'aria-label="Lightning address for receiving sats"',
        after: 'aria-label="Lightning address for receiving sats (18+)"'
    },
    {
        files: ['index.html', '404.html'],
        before: 'You need a Lightning address to withdraw sats from this app.',
        after: 'You need a Lightning address to withdraw sats (18+) from this app.'
    },
    {
        files: ['index.html', '404.html'],
        before: 'Other users can also tip you sats directly to your Lightning address!',
        after: 'Other users can also tip you sats (18+) directly to your Lightning address!'
    },
    {
        files: ['onboarding.js.src', 'onboarding.js'],
        before: 'learn topics/quests and earn real sats.',
        after: 'learn topics/quests and earn real sats (18+).'
    },
    {
        files: ['onboarding.js.src', 'onboarding.js'],
        before: 'earn real sats as you go.',
        after: 'earn real sats (18+) as you go.'
    },
    {
        files: ['lightning-prompt.js.src', 'lightning-prompt.js'],
        before: 'so other users can tip you sats! It only takes a few seconds.',
        after: 'so other users can tip you sats (18+)! It only takes a few seconds.'
    },
    {
        files: ['features.registry.js'],
        before: 'earn real sats (bitcoin) by learning',
        after: 'earn real sats (18+) by learning'
    },
    {
        files: ['features.registry.js'],
        before: 'claim earned sats to your wallet.',
        after: 'claim earned sats (18+) to your wallet.'
    },
    {
        files: ['features.registry.js'],
        before: 'The sats you earn are real bitcoin.',
        after: 'The sats (18+) you earn are real bitcoin.'
    },
    {
        files: ['features.registry.js'],
        before: 'Redeem points for sats via Lightning. Learn, earn, stack.',
        after: 'Redeem points for sats (18+) via Lightning. Learn, earn, stack.'
    },
    {
        files: ['features.registry.js'],
        before: "desc: 'Add a Lightning address to receive and send sats.', tagClass: 'tag-earn', tagText: 'Receive sats'",
        after: "desc: 'Add a Lightning address to receive and send sats (18+).', tagClass: 'tag-earn', tagText: 'Receive sats (18+)'"
    }
];

test('index.html and 404.html stay identical', function () {
    assert.strictEqual(read('index.html'), read('404.html'));
});

CHANGES.forEach(function (change) {
    change.files.forEach(function (file) {
        test(file + ': ' + change.after, function () {
            const text = read(file);
            assert.ok(text.indexOf(change.after) !== -1, 'missing new string in ' + file);
            assert.ok(text.indexOf(change.before) === -1, 'old string still in ' + file);
        });
    });
});

test('SW cache pin is v2761', function () {
    const sw = read('sw.js');
    assert.ok(sw.includes("const CACHE_NAME = 'btc-archive-v2761'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2748'"));
    const notes = read('patch-notes.html');
    assert.ok(notes.includes('data-sw-cache="v2761"'));
    assert.ok(notes.includes('id="pnAppVersionNum">v2761</span>'));
});

test('changed client files use the 20261202_v2761 buster', function () {
    const html = read('index.html');
    assert.ok(html.includes('src="/features.registry.js?v=20261202_v2761"'));
    assert.ok(html.includes('src="/onboarding.js?v=20261202_v2761"'));
    assert.ok(html.includes("'lightning-prompt.js?v=20261202_v2761'"));
    assert.ok(!html.includes('features.registry.js?v=20261128_v2744'));
    assert.ok(!html.includes('onboarding.js?v=20261128_v2744'));
    assert.ok(!html.includes('lightning-prompt.js?v=20260307'));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
