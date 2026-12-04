#!/usr/bin/env node
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const guardSrc = fs.readFileSync(path.join(root, 'auth-anon-guard.js'), 'utf8');
const ranking = fs.readFileSync(path.join(root, 'ranking.js'), 'utf8');
const authBoot = fs.readFileSync(path.join(root, 'auth-boot.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
    try {
        const r = fn();
        if (r && typeof r.then === 'function') {
            return r.then(function () { console.log('✅ ' + name); passed++; }, function (e) {
                console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++;
            });
        }
        console.log('✅ ' + name); passed++;
    } catch (e) {
        console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++;
    }
}

function loadGuard() {
    const ctx = { console: console, Object: Object, Promise: Promise, Error: Error, setTimeout: setTimeout };
    ctx.window = ctx;
    ctx.global = ctx;
    vm.createContext(ctx);
    vm.runInContext(guardSrc, ctx);
    return ctx;
}

function compatAuth(opts) {
    opts = opts || {};
    const listeners = [];
    const auth = {
        currentUser: opts.currentUser || null,
        _anonImpl: opts.anonImpl || function () {
            const user = { isAnonymous: true, uid: 'anon' };
            auth.currentUser = user;
            listeners.forEach(function (fn) { fn(user); });
            return Promise.resolve({ user: user });
        },
        signInAnonymously: function () { return auth._anonImpl(); },
        signInWithEmailAndPassword: function (email, password) {
            const user = { isAnonymous: false, uid: 'real', email: email };
            auth.currentUser = user;
            listeners.forEach(function (fn) { fn(user); });
            return Promise.resolve({ user: user });
        },
        signInWithEmailLink: function () { return auth.signInWithEmailAndPassword('link@example.com', ''); },
        signInWithCredential: function (cred) {
            const user = { isAnonymous: false, uid: 'real-cred', cred: cred };
            auth.currentUser = user;
            return Promise.resolve({ user: user });
        },
        signInWithCustomToken: function (token) {
            const user = { isAnonymous: false, uid: 'real-token', token: token };
            auth.currentUser = user;
            return Promise.resolve({ user: user });
        },
        signInWithPopup: function () { return auth.signInWithEmailAndPassword('popup@example.com', ''); },
        onAuthStateChanged: function (fn) { listeners.push(fn); return function () {}; }
    };
    // 9.23 compat: no beforeAuthStateChanged
    if (opts.withBefore) {
        auth.beforeAuthStateChanged = function (fn) { auth._before = fn; };
    }
    auth._listeners = listeners;
    return auth;
}

test('index and auth-boot load the guard before auth-boot, without requiring beforeAuthStateChanged', () => {
    assert.ok(indexHtml.includes('auth-anon-guard.js'));
    const guardAt = indexHtml.indexOf('auth-anon-guard.js');
    const bootAt = indexHtml.indexOf('auth-boot.js');
    assert.ok(guardAt >= 0 && bootAt > guardAt, 'auth-anon-guard.js must precede auth-boot.js');
    assert.ok(authBoot.includes('installAnonymousOverwriteGuard(auth)'));
    assert.ok(!/function installAnonymousOverwriteGuard\s*\(/.test(ranking), 'ranking.js must not redeclare the installer');
    assert.ok(ranking.includes('shouldSkipAnonymousSignIn(auth)'));
    assert.ok(ranking.includes('ignoreAnonymousOverwrite(user)'));
    assert.ok(ranking.includes('markRealSignInStarted({ kind: \'emailLink\''));
    assert.ok(ranking.includes('markRealSignInStarted({ kind: \'google\' })'));
});

test('installs on a 9.23 compat auth object that has no beforeAuthStateChanged', () => {
    const g = loadGuard();
    const auth = compatAuth();
    assert.strictEqual(typeof auth.beforeAuthStateChanged, 'undefined');
    g.installAnonymousOverwriteGuard(auth);
    assert.strictEqual(auth._bqAnonOverwriteGuard, true);
    assert.strictEqual(typeof auth.signInWithEmailAndPassword._bqRealSignInWrapped, 'boolean');
    assert.ok(auth.signInAnonymously._bqAnonWrapped);
    g.installAnonymousOverwriteGuard(auth);
    assert.ok(auth._bqAnonOverwriteGuard);
});

test('email, Google/credential and passkey-style methods set the real-sign-in flag', async () => {
    const g = loadGuard();
    const auth = compatAuth();
    g.installAnonymousOverwriteGuard(auth);
    assert.strictEqual(g.realSignInStartedNow(auth), false);
    await auth.signInWithEmailAndPassword('a@example.com', 'secret');
    assert.strictEqual(g.realSignInStartedNow(auth), true);
    assert.strictEqual(g.pendingRealAuthInfo().kind, 'email');
    assert.strictEqual(g.pendingRealAuthInfo().email, 'a@example.com');
    // The password is never on the global object or in the readable info.
    assert.strictEqual(g._bqPendingRealAuth, undefined);
    assert.ok(JSON.stringify(g.pendingRealAuthInfo()).indexOf('secret') === -1);
    assert.ok(Object.keys(g).every(function (k) { try { return JSON.stringify(g[k]) === undefined || JSON.stringify(g[k]).indexOf('secret') === -1; } catch (e) { return true; } }));

    const g2 = loadGuard();
    const auth2 = compatAuth();
    g2.installAnonymousOverwriteGuard(auth2);
    await auth2.signInWithCredential({ providerId: 'google.com' });
    assert.strictEqual(g2.realSignInStartedNow(auth2), true);
    assert.strictEqual(g2.pendingRealAuthInfo().kind, 'credential');

    const g3 = loadGuard();
    const auth3 = compatAuth();
    auth3.signInWithPasskey = function () {
        auth3.currentUser = { isAnonymous: false, uid: 'passkey' };
        return Promise.resolve({ user: auth3.currentUser });
    };
    g3.installAnonymousOverwriteGuard(auth3);
    await auth3.signInWithPasskey();
    assert.strictEqual(g3.realSignInStartedNow(auth3), true);
    assert.strictEqual(g3.pendingRealAuthInfo().kind, 'signInWithPasskey');
});

test('boot signInAnonymously skips (rejects) when the flag is set or a non-anon user exists', async () => {
    const g = loadGuard();
    const auth = compatAuth();
    g.installAnonymousOverwriteGuard(auth);
    g.markRealSignInStarted({ kind: 'email', email: 'a@example.com' });
    let skipped = false;
    try { await auth.signInAnonymously(); } catch (e) {
        skipped = e && e.message === 'blocked-anonymous-overwrite';
    }
    assert.ok(skipped, 'expected blocked-anonymous-overwrite when flag is set');
    assert.strictEqual(auth.currentUser, null);

    const g2 = loadGuard();
    const auth2 = compatAuth({ currentUser: { isAnonymous: false, uid: 'real' } });
    g2.installAnonymousOverwriteGuard(auth2);
    let skipped2 = false;
    try { await auth2.signInAnonymously(); } catch (e) {
        skipped2 = e && e.message === 'blocked-anonymous-overwrite';
    }
    assert.ok(skipped2);
    assert.strictEqual(auth2.currentUser.uid, 'real');
});

test('an in-flight anon result is ignored after a real sign-in has started', async () => {
    const g = loadGuard();
    let finishAnon;
    const pending = new Promise(function (resolve) { finishAnon = resolve; });
    const auth = compatAuth({
        anonImpl: function () {
            return pending.then(function () {
                const user = { isAnonymous: true, uid: 'late-anon' };
                // Simulate the compat SDK committing the anon user first.
                auth.currentUser = user;
                return { user: user };
            });
        }
    });
    g.installAnonymousOverwriteGuard(auth);
    const anonPromise = auth.signInAnonymously();
    await auth.signInWithEmailAndPassword('a@example.com', 'secret');
    assert.strictEqual(auth.currentUser.uid, 'real');
    finishAnon();
    let blocked = false;
    try { await anonPromise; } catch (e) {
        blocked = e && e.message === 'blocked-anonymous-overwrite';
    }
    assert.ok(blocked, 'in-flight anon must be rejected after real sign-in');
});

test('a late guest cannot keep a completed Google popup sign-in', async () => {
    const g = loadGuard();
    let finishAnon;
    const pending = new Promise(function (resolve) { finishAnon = resolve; });
    const auth = compatAuth({
        anonImpl: function () {
            return pending.then(function () {
                const user = { isAnonymous: true, uid: 'late-anon' };
                auth.currentUser = user;
                return { user: user };
            });
        }
    });
    const googleCred = { providerId: 'google.com', idToken: 'google-id-token' };
    auth.signInWithPopup = function () {
        const user = { isAnonymous: false, uid: 'google-user' };
        auth.currentUser = user;
        return Promise.resolve({ user: user, credential: googleCred });
    };
    g.installAnonymousOverwriteGuard(auth);
    const anonPromise = auth.signInAnonymously();
    await auth.signInWithPopup();
    assert.strictEqual(auth.currentUser.uid, 'google-user');
    assert.strictEqual(g.pendingRealAuthInfo().kind, 'credential');
    assert.ok(JSON.stringify(g.pendingRealAuthInfo()).indexOf('google-id-token') === -1);
    finishAnon();
    let blocked = false;
    try { await anonPromise; } catch (e) {
        blocked = e && e.message === 'blocked-anonymous-overwrite';
    }
    assert.ok(blocked, 'in-flight anon must be rejected after Google sign-in');
    assert.strictEqual(auth.currentUser.isAnonymous, false);
    assert.strictEqual(auth.currentUser.uid, 'real-cred');
    assert.strictEqual(auth.currentUser.cred, googleCred);
    assert.strictEqual(g.pendingRealAuthInfo(), null);
});

test('restore leaves a not-yet-replayable popup pending in place', async () => {
    const g = loadGuard();
    const auth = compatAuth();
    g.installAnonymousOverwriteGuard(auth);
    g.markRealSignInStarted({ kind: 'signInWithPopup' });
    auth.currentUser = { isAnonymous: true, uid: 'late-anon' };
    await g.restoreRealSession(auth);
    assert.strictEqual(auth.currentUser.uid, 'late-anon');
    assert.strictEqual(g.pendingRealAuthInfo().kind, 'signInWithPopup');
});

test('restoreRealSession re-auths with the pending email credential after an overwrite', async () => {
    const g = loadGuard();
    const auth = compatAuth();
    g.installAnonymousOverwriteGuard(auth);
    await auth.signInWithEmailAndPassword('a@example.com', 'secret');
    // Overwrite, as 9.23 compat does when a late signInAnonymously lands.
    auth.currentUser = { isAnonymous: true, uid: 'late-anon' };
    await g.restoreRealSession(auth);
    assert.strictEqual(auth.currentUser && auth.currentUser.isAnonymous, false);
    assert.strictEqual(auth.currentUser.email, 'a@example.com');
    // Used once, then gone.
    assert.strictEqual(g.pendingRealAuthInfo(), null);
});

test('a failed real sign-in drops the pending credential right away', async () => {
    const g = loadGuard();
    const auth = compatAuth();
    auth.signInWithEmailAndPassword = function () { return Promise.reject(new Error('auth/wrong-password')); };
    g.installAnonymousOverwriteGuard(auth);
    try { await auth.signInWithEmailAndPassword('a@example.com', 'secret'); } catch (e) {}
    await Promise.resolve();
    assert.strictEqual(g.pendingRealAuthInfo(), null);
    assert.strictEqual(g._bqPendingRealAuth, undefined);
});

test('clearPendingRealAuth clears the closure copy', async () => {
    const g = loadGuard();
    const auth = compatAuth();
    g.installAnonymousOverwriteGuard(auth);
    await auth.signInWithEmailAndPassword('a@example.com', 'secret');
    g.clearPendingRealAuth();
    assert.strictEqual(g.pendingRealAuthInfo(), null);
});

test('a guest update is still blocked when beforeAuthStateChanged exists', () => {
    const g = loadGuard();
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: false, uid: 'real' }, { isAnonymous: true, uid: 'anon' }), true);
    const auth = compatAuth({ withBefore: true, currentUser: { isAnonymous: false, uid: 'real' } });
    g.installAnonymousOverwriteGuard(auth);
    assert.strictEqual(typeof auth.beforeAuthStateChanged, 'function');
    assert.throws(function () { auth._before({ isAnonymous: true, uid: 'anon' }); }, /blocked-anonymous-overwrite/);
});

test('a real sign-in is not blocked, and a guest can still land when signed out', () => {
    const g = loadGuard();
    assert.strictEqual(g.shouldBlockAnonymousAuth(null, { isAnonymous: true }), false);
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: true }, { isAnonymous: true }), false);
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: true }, { isAnonymous: false }), false);
    assert.strictEqual(g.shouldBlockAnonymousAuth({ isAnonymous: false }, { isAnonymous: false }), false);
});

(async function () {
    // drain any pending async tests started without await (the test() helper
    // may return a promise we already chained)
    await new Promise(function (r) { setTimeout(r, 0); });
    console.log('\nanon overwrite guard: ' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
