#!/usr/bin/env node
'use strict';
// A missing authenticator session prompts once for every failing callable,
// then each call retries once. Cancelling tells the player why rewards stopped.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const ranking = fs.readFileSync(path.join(root, 'ranking.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const secondFactorSrc = fs.readFileSync(path.join(root, 'functions', 'src', 'secondFactor.js'), 'utf8');

let passed = 0;
let failed = 0;
const pending = [];

function test(name, fn) {
    try {
        const done = fn();
        if (done && typeof done.then === 'function') {
            pending.push(done.then(function () {
                console.log('  ok  ' + name);
                passed++;
            }, function (e) {
                console.log('  FAIL ' + name);
                console.log('       ' + (e && e.stack ? e.stack : e));
                failed++;
            }));
            return;
        }
        console.log('  ok  ' + name);
        passed++;
    } catch (e) {
        console.log('  FAIL ' + name);
        console.log('       ' + (e && e.stack ? e.stack : e));
        failed++;
    }
}

function extractBetween(src, startMark, endMark) {
    const start = src.indexOf(startMark);
    const end = src.indexOf(endMark, start + startMark.length);
    if (start < 0 || end < 0) throw new Error('missing markers');
    return src.slice(start, end);
}

function sessionError() {
    const err = new Error('Authenticator session required');
    err.code = 'functions/failed-precondition';
    return err;
}

function hexId() {
    return 'ab'.repeat(32);
}

function load() {
    const store = {};
    const sandbox = {
        console: console,
        Promise: Promise,
        Date: Date,
        Number: Number,
        String: String,
        Object: Object,
        Array: Array,
        isFinite: isFinite,
        setTimeout: function (fn) { sandbox.timers.push(fn); return sandbox.timers.length; },
        clearTimeout: function () {},
        localStorage: {
            getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
            setItem: function (k, v) { store[k] = String(v); },
            removeItem: function (k) { delete store[k]; }
        },
        document: {
            getElementById: function (id) { return sandbox.overlay && sandbox.overlay.id === id ? sandbox.overlay : null; },
            addEventListener: function () {},
            visibilityState: 'visible'
        },
        auth: { currentUser: { uid: 'player', isAnonymous: false } },
        currentUser: { totpEnabled: true },
        calls: [],
        prompts: [],
        toasts: [],
        timers: [],
        overlay: null,
        failMode: 'once',
        sid: '',
        APP_CHECK_CALLABLES: {}
    };
    sandbox.window = sandbox;
    sandbox.showToast = function (msg) { sandbox.toasts.push(msg); };
    sandbox._mfaSessionId = function () { return sandbox.sid || ''; };
    sandbox._showTotpSignInChallenge = function (opts) {
        sandbox.prompts.push(opts || {});
        sandbox.overlay = { id: 'totpSignInOverlay' };
        if (sandbox.autoCancel && typeof sandbox._mfaRefreshReject === 'function') sandbox._mfaRefreshReject();
    };
    sandbox._serverTotpAllows = async function () { return sandbox.serverAllows === true; };
    function FunctionsClient() {}
    FunctionsClient.prototype.httpsCallable = function (name) {
        return function (data) {
            const snap = {};
            if (data && typeof data === 'object') {
                Object.keys(data).forEach(function (k) { snap[k] = data[k]; });
            }
            sandbox.calls.push({ name: name, data: snap });
            const prior = sandbox.calls.filter(function (c) { return c.name === name; }).length;
            if (sandbox.failMode === 'always' || (sandbox.failMode === 'once' && prior === 1)) {
                return Promise.reject(sessionError());
            }
            if (sandbox.failMode === 'other' && prior === 1) {
                return Promise.reject(Object.assign(new Error('Already spun today'), { code: 'already-exists' }));
            }
            return Promise.resolve({ data: { ok: true, name: name } });
        };
    };
    sandbox.firebase = { functions: function () { return new FunctionsClient(); } };
    const prelude = extractBetween(ranking, 'function mfaSessionKey(uid)', 'function mfaDeviceKey(uid)');
    const body = extractBetween(ranking, '// MFA_SESSION_REFRESH_START', '// MFA_SESSION_REFRESH_END');
    vm.createContext(sandbox);
    vm.runInContext(prelude + '\n' + body, sandbox, { filename: 'mfa-session-refresh.js' });
    sandbox.installMfaCallablePatch();
    sandbox.store = store;
    return sandbox;
}

test('server session lifetime is unchanged', function () {
    assert.ok(secondFactorSrc.indexOf('const SESSION_TTL_MS = 12 * 60 * 60 * 1000;') !== -1);
    assert.ok(secondFactorSrc.indexOf("throw httpError('failed-precondition', 'Authenticator session required')") !== -1);
    assert.ok(secondFactorSrc.indexOf('SESSION_TTL_MS: SESSION_TTL_MS') !== -1);
});

test('a stored session is fresh only until the server expiry', function () {
    const s = load();
    assert.strictEqual(s.mfaStoredSessionFresh('player', 1000), false);
    s.localStorage.setItem('btc_mfa_session_player', hexId());
    assert.strictEqual(s.mfaStoredSessionFresh('player', 1000), true);
    s.localStorage.setItem('btc_mfa_session_exp_player', '5000');
    assert.strictEqual(s.mfaStoredSessionFresh('player', 4999), true);
    assert.strictEqual(s.mfaStoredSessionFresh('player', 5000), false);
    assert.strictEqual(s.mfaIsAuthenticatorSessionError(sessionError()), true);
    assert.strictEqual(s.mfaIsAuthenticatorSessionError(new Error('Sign in again so your phone verification applies.')), false);
    assert.strictEqual(s.mfaIsAuthenticatorSessionError(null), false);
});

test('concurrent reward calls share one prompt and each retry once', async function () {
    const s = load();
    s.failMode = 'once';
    const spin = s.firebase.functions().httpsCallable('dailySpin');
    const award = s.firebase.functions().httpsCallable('awardPoints');
    const raid = s.firebase.functions().httpsCallable('contributeRaid');
    const flair = s.firebase.functions().httpsCallable('titleFlair');
    const pendingCalls = [spin({}), award({ pts: 10 }), raid({ amount: 1 }), flair({ action: 'equip' })];
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(s.prompts.length, 1);
    assert.strictEqual(s.prompts[0].purpose, 'refresh');
    assert.strictEqual(s.calls.length, 4);
    s.sid = hexId();
    s.overlay = null;
    s._mfaRefreshResolve();
    const results = await Promise.all(pendingCalls);
    assert.strictEqual(results.length, 4);
    assert.strictEqual(s.prompts.length, 1);
    assert.strictEqual(s.calls.length, 8);
    s.calls.slice(4).forEach(function (call) {
        assert.strictEqual(call.data.mfaSessionId, s.sid);
    });
    assert.deepStrictEqual(s.toasts, []);
});

test('cancelling the prompt fails every waiter once with a clear message', async function () {
    const s = load();
    s.failMode = 'once';
    const spin = s.firebase.functions().httpsCallable('dailySpin');
    const award = s.firebase.functions().httpsCallable('awardPoints');
    const pendingCalls = [spin({}), award({ pts: 5 })];
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(s.prompts.length, 1);
    s._mfaRefreshReject();
    const errors = await Promise.all(pendingCalls.map(function (p) {
        return p.then(function () { return null; }, function (err) { return err; });
    }));
    assert.strictEqual(errors[0].message, 'Enter your authenticator code to keep earning rewards');
    assert.strictEqual(errors[1].message, errors[0].message);
    assert.strictEqual(errors[0].mfaCancelled, true);
    assert.strictEqual(s.calls.length, 2);
    assert.deepStrictEqual(s.toasts, ['Enter your authenticator code to keep earning rewards']);
});

test('a retry that still lacks a session does not prompt again', async function () {
    const s = load();
    s.failMode = 'always';
    const call = s.firebase.functions().httpsCallable('dailySpin')({});
    await Promise.resolve();
    await Promise.resolve();
    assert.strictEqual(s.prompts.length, 1);
    s.sid = hexId();
    s._mfaRefreshResolve();
    const err = await call.then(function () { return null; }, function (e) { return e; });
    assert.strictEqual(err.message, 'Authenticator session required');
    assert.strictEqual(s.prompts.length, 1);
    assert.strictEqual(s.calls.length, 2);
});

test('authenticator setup calls and other errors are not intercepted', async function () {
    const s = load();
    s.failMode = 'always';
    const check = await s.firebase.functions().httpsCallable('totpCheck')({ code: '000000' })
        .then(function () { return null; }, function (e) { return e; });
    assert.strictEqual(check.message, 'Authenticator session required');
    assert.strictEqual(s.prompts.length, 0);
    s.failMode = 'other';
    const other = await s.firebase.functions().httpsCallable('dailySpin')({})
        .then(function () { return null; }, function (e) { return e; });
    assert.strictEqual(other.message, 'Already spun today');
    assert.strictEqual(s.prompts.length, 0);
});

test('a stale local session prompts on load without waiting for a reward failure', async function () {
    const s = load();
    s.autoCancel = true;
    s.serverAllows = false;
    s.localStorage.setItem('btc_mfa_session_player', hexId());
    s.localStorage.setItem('btc_mfa_session_exp_player', '1');
    const open = await s._promptAuthenticatorIfStale();
    assert.strictEqual(open, false);
    assert.strictEqual(s.prompts.length, 1);
    assert.strictEqual(s._mfaRefreshDeclined, true);
    const again = await s._promptAuthenticatorIfStale();
    assert.strictEqual(again, false);
    assert.strictEqual(s.prompts.length, 1);
});

test('a fresh local session does not prompt', async function () {
    const s = load();
    s.serverAllows = false;
    s.localStorage.setItem('btc_mfa_session_player', hexId());
    s.localStorage.setItem('btc_mfa_session_exp_player', String(Date.now() + 60000));
    const open = await s._promptAuthenticatorIfStale();
    assert.strictEqual(open, true);
    assert.strictEqual(s.prompts.length, 0);
});

test('the sign-in code dialog is reused and the wheel waits while it is open', function () {
    const showAt = ranking.indexOf('window._showTotpSignInChallenge = function');
    const submitAt = ranking.indexOf('window._submitTotpSignIn = async function');
    const show = ranking.slice(showAt, submitAt);
    assert.ok(show.indexOf("purpose === 'refresh'") !== -1);
    assert.ok(show.indexOf('Cancel (Sign out)') !== -1);
    assert.ok(show.indexOf('onclick="signOutUser(true)"') !== -1);
    assert.ok(show.indexOf('window._cancelTotpRefresh()') !== -1);
    assert.ok(ranking.indexOf('Enter your authenticator code to keep earning rewards') !== -1);
    assert.ok(ranking.indexOf('window._promptAuthenticatorIfStale') !== -1);
    assert.ok(ranking.indexOf('installAuthenticatorSessionWatch()') !== -1);
    const handlerStart = app.indexOf("spinBtn.addEventListener('click'");
    const handler = app.slice(handlerStart, app.indexOf('modal.addEventListener', handlerStart));
    assert.ok(handler.indexOf('SPIN_SERVER_TIMEOUT_MS = 15000') !== -1);
    assert.ok(handler.indexOf('window._mfaPromptOpen') !== -1);
    assert.ok(handler.indexOf('Enter your authenticator code to keep earning rewards') !== -1);
    assert.ok(readSw().indexOf("const CACHE_NAME = 'btc-archive-v2802'") !== -1);
});

function readSw() {
    return fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
}

Promise.all(pending).then(function () {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    if (failed) process.exit(1);
});
