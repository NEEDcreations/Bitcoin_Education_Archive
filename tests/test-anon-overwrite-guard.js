#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const ranking = fs.readFileSync(path.join(root, 'ranking.js'), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++; }
}

function loadGuard() {
    const start = ranking.indexOf('function shouldBlockAnonymousAuth(currentUser, incomingUser)');
    const end = ranking.indexOf('function startAnonymousSession()');
    assert.ok(start >= 0 && end > start, 'guard helpers missing from ranking.js');
    const ctx = { window: {}, console: console };
    ctx.window = ctx;
    vm.runInNewContext(ranking.slice(start, end), ctx);
    return ctx;
}

test('ranking.js installs a beforeAuthStateChanged guard at boot', () => {
    assert.ok(ranking.includes('installAnonymousOverwriteGuard(auth);'));
    assert.ok(ranking.includes('beforeAuthStateChanged'));
    assert.ok(ranking.includes("throw new Error('blocked-anonymous-overwrite')"));
    assert.ok(ranking.includes("if (err && err.message === 'blocked-anonymous-overwrite') return"));
});

test('a guest update is blocked when a real user is already signed in', () => {
    const g = loadGuard();
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: false, uid: 'real' }, { isAnonymous: true, uid: 'anon' }), true);
});

test('a real sign-in is not blocked, and a guest can still land when signed out', () => {
    const g = loadGuard();
    assert.strictEqual(g.shouldBlockAnonymousAuth(null, { isAnonymous: true }), false);
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: true }, { isAnonymous: true }), false);
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: true }, { isAnonymous: false }), false);
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: false }, { isAnonymous: false }), false);
});

test('installAnonymousOverwriteGuard registers once and throws on overwrite', () => {
    const g = loadGuard();
    const hooks = [];
    const auth = {
        currentUser: { isAnonymous: false, uid: 'real' },
        beforeAuthStateChanged: function (fn) { hooks.push(fn); }
    };
    g.installAnonymousOverwriteGuard(auth);
    g.installAnonymousOverwriteGuard(auth);
    assert.strictEqual(hooks.length, 1);
    assert.throws(function () { hooks[0]({ isAnonymous: true, uid: 'anon' }); }, /blocked-anonymous-overwrite/);
    // A later real user is allowed
    hooks[0]({ isAnonymous: false, uid: 'other' });
});

console.log('\nanon overwrite guard: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
