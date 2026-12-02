// Sign-out should clear the signed-in UI immediately and bound any
// leftover network cleanup so the player is not left waiting.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const webcrypto = crypto.webcrypto || globalThis.crypto;

const root = path.join(__dirname, '..');
function read(name) {
    return fs.readFileSync(path.join(root, name), 'utf8');
}

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; }
}
async function testAsync(name, fn) {
    try {
        await fn();
        console.log('✅ ' + name);
        passed++;
    } catch (e) {
        console.log('❌ ' + name + ': ' + e.message);
        failed++;
    }
}

const MFA_TOKEN = 'ab'.repeat(32);

function signOutSource() {
    const src = read('ranking.js');
    return src.slice(src.indexOf('var PENDING_DEVICE_REVOKE_KEY'), src.indexOf('window.hideUsernamePrompt'));
}

function makeStore(initial) {
    const store = Object.assign({}, initial || {});
    return {
        raw: store,
        api: {
            getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
            setItem: function (k, v) { store[k] = String(v); },
            removeItem: function (k) { delete store[k]; },
            key: function (i) { return Object.keys(store)[i] || null; },
            get length() { return Object.keys(store).length; }
        }
    };
}

test('sign-out starts device cleanup, then signs the UI out, then caps the wait', function () {
    const src = read('ranking.js');
    const signOut = src.slice(src.indexOf('async function signOutUser'), src.indexOf('window.hideUsernamePrompt'));
    assert.ok(signOut.includes('force !== true'));
    assert.ok(signOut.includes('signOutWarningForAccount'));
    assert.ok(signOut.indexOf('signOutWarningForAccount') < signOut.indexOf("collection('push_tokens')"));
    assert.ok(signOut.includes("collection('devices')"));
    assert.ok(signOut.includes('.delete()'));
    assert.ok(signOut.indexOf('deleteToken') < signOut.indexOf('auth.signOut'));
    const between = signOut.slice(signOut.indexOf('.delete()'), signOut.indexOf('deleteToken'));
    assert.ok(between.includes('catch'), 'token delete and deleteToken are separate tries');
    assert.ok(signOut.indexOf('clearAuthDisplay()') < signOut.indexOf('auth.signOut()'));
    assert.ok(signOut.indexOf('clearTotpVerified()') < signOut.indexOf('auth.signOut()'));
    assert.ok(signOut.indexOf('clearUserLocalStorage') < signOut.indexOf('bqClearTopicDrafts'));
    assert.ok(signOut.indexOf('bqClearTopicDrafts') < signOut.indexOf('auth.signOut'));
    assert.ok(signOut.indexOf('clearAuthDisplay()') < signOut.indexOf('await raceSignOutStep'));
    assert.ok(signOut.indexOf('clearUserLocalStorage()') < signOut.indexOf('await raceSignOutStep'));
    assert.ok(signOut.includes('usernameModal'));
    assert.ok(signOut.includes('raceSignOutStep(cleanup, 1500)'));
    assert.ok(signOut.includes('raceSignOutStep(signedOut, 1500)'));
    assert.ok(!signOut.includes('caches.keys'), 'app and image caches stay so reload is not a cold download');
    assert.ok(src.includes('function raceSignOutStep(promise, ms)'));
    assert.ok(signOut.includes('queuePendingDeviceRevoke'));
    assert.ok(signOut.includes('signOutRevokeKeepalive'));
    assert.ok(src.includes('keepalive: true'));
    assert.ok(signOut.includes("httpsCallable('totpRevokeDevice')"));
    assert.ok(src.includes("'btc_pending_device_revoke'"));
    assert.ok(src.includes('flushPendingDeviceRevokes(user)'));
    assert.ok(src.includes("name !== 'totpRevokeDevice'"));
    assert.ok(read('index.html').includes('ranking.js?v=20261202_v2750m'));
    assert.ok(read('404.html').includes('ranking.js?v=20261202_v2750m'));
});

(async function () {
    await testAsync('raceSignOutStep resolves a hung step at the 1.5s cap', async function () {
        const sandbox = { setTimeout: setTimeout, Promise: Promise, isFinite: isFinite, Date: Date, JSON: JSON, crypto: webcrypto };
        vm.createContext(sandbox);
        const helperSrc = signOutSource().slice(0, signOutSource().indexOf('async function signOutUser'));
        vm.runInContext(helperSrc, sandbox);
        const hung = new Promise(function () { /* never settles */ });
        const t0 = Date.now();
        await sandbox.raceSignOutStep(hung, 1500);
        const elapsed = Date.now() - t0;
        assert.ok(elapsed >= 1400, 'cap should wait about 1.5s, got ' + elapsed + 'ms');
        assert.ok(elapsed < 2200, 'cap should not wait much past 1.5s, got ' + elapsed + 'ms');
        const t1 = Date.now();
        await sandbox.raceSignOutStep(Promise.resolve('ok'), 1500);
        assert.ok(Date.now() - t1 < 200, 'an already-settled step should not wait for the cap');
    });

    await testAsync('pending-revoke marker stays only for its uid and drops when stale', async function () {
        const boxed = makeStore();
        const sandbox = {
            setTimeout: setTimeout,
            Promise: Promise,
            isFinite: isFinite,
            Date: Date,
            JSON: JSON,
            crypto: webcrypto,
            localStorage: boxed.api,
            window: {},
            firebase: {}
        };
        vm.createContext(sandbox);
        const helperSrc = signOutSource().slice(0, signOutSource().indexOf('async function signOutUser'));
        vm.runInContext(helperSrc, sandbox);
        sandbox.queuePendingDeviceRevoke('aliceUid', MFA_TOKEN, '');
        sandbox.queuePendingDeviceRevoke('bobUid', 'cd'.repeat(32), '');
        const alice = sandbox.pendingDeviceRevokesForUser('aliceUid');
        const bob = sandbox.pendingDeviceRevokesForUser('bobUid');
        assert.strictEqual(alice.length, 1);
        assert.strictEqual(alice[0].deviceToken, MFA_TOKEN);
        assert.strictEqual(bob.length, 1);
        assert.strictEqual(sandbox.pendingDeviceRevokesForUser('carolUid').length, 0);
        const hash = crypto.createHash('sha256').update(Buffer.from(MFA_TOKEN, 'hex')).digest('hex');
        const hashed = await sandbox.hashMfaDeviceToken(MFA_TOKEN);
        assert.strictEqual(hashed, hash);
        sandbox.queuePendingDeviceRevoke('aliceUid', '', hash);
        const upgraded = sandbox.pendingDeviceRevokesForUser('aliceUid')[0];
        assert.strictEqual(upgraded.deviceTokenHash, hash);
        assert.strictEqual(upgraded.deviceToken, undefined);
        // A different uid must not send Alice's token.
        const calls = [];
        sandbox.firebase.functions = function () {
            return {
                httpsCallable: function (name) {
                    return function (payload) {
                        calls.push({ name: name, payload: payload });
                        return Promise.resolve({ data: { success: true } });
                    };
                }
            };
        };
        await sandbox.flushPendingDeviceRevokes({ uid: 'bobUid', isAnonymous: false });
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0].name, 'totpRevokeDevice');
        assert.strictEqual(calls[0].payload.deviceToken, 'cd'.repeat(32));
        assert.strictEqual(calls[0].payload.uid, undefined);
        assert.strictEqual(calls[0].payload.targetUid, undefined);
        assert.strictEqual(sandbox.pendingDeviceRevokesForUser('bobUid').length, 0);
        assert.strictEqual(sandbox.pendingDeviceRevokesForUser('aliceUid').length, 1);
        await sandbox.flushPendingDeviceRevokes({ uid: 'aliceUid', isAnonymous: false });
        assert.strictEqual(calls.length, 2);
        assert.strictEqual(calls[1].payload.deviceTokenHash, hash);
        assert.strictEqual(calls[1].payload.uid, undefined);
        assert.strictEqual(sandbox.pendingDeviceRevokesForUser('aliceUid').length, 0);
        // Stale items expire and are not flushed.
        const staleAt = Date.now() - (31 * 24 * 60 * 60 * 1000);
        boxed.api.setItem('btc_pending_device_revoke', JSON.stringify({
            v: 1,
            items: [{ uid: 'aliceUid', deviceToken: MFA_TOKEN, at: staleAt }]
        }));
        assert.strictEqual(sandbox.pendingDeviceRevokesForUser('aliceUid').length, 0);
        await sandbox.flushPendingDeviceRevokes({ uid: 'aliceUid', isAnonymous: false });
        assert.strictEqual(calls.length, 2);
    });

    await testAsync('flush keeps the marker on a network error and drops it on permission-denied', async function () {
        const boxed = makeStore();
        const sandbox = {
            setTimeout: setTimeout,
            Promise: Promise,
            isFinite: isFinite,
            Date: Date,
            JSON: JSON,
            crypto: webcrypto,
            localStorage: boxed.api,
            window: {},
            firebase: {}
        };
        vm.createContext(sandbox);
        const helperSrc = signOutSource().slice(0, signOutSource().indexOf('async function signOutUser'));
        vm.runInContext(helperSrc, sandbox);
        sandbox.queuePendingDeviceRevoke('aliceUid', MFA_TOKEN, '');
        sandbox.firebase.functions = function () {
            return {
                httpsCallable: function () {
                    return function () {
                        const err = new Error('network');
                        err.code = 'functions/unavailable';
                        return Promise.reject(err);
                    };
                }
            };
        };
        await sandbox.flushPendingDeviceRevokes({ uid: 'aliceUid', isAnonymous: false });
        assert.strictEqual(sandbox.pendingDeviceRevokesForUser('aliceUid').length, 1);
        sandbox.window._btcFlushingDeviceRevoke = null;
        sandbox.firebase.functions = function () {
            return {
                httpsCallable: function () {
                    return function () {
                        const err = new Error('Device is not trusted.');
                        err.code = 'functions/permission-denied';
                        return Promise.reject(err);
                    };
                }
            };
        };
        await sandbox.flushPendingDeviceRevokes({ uid: 'aliceUid', isAnonymous: false });
        assert.strictEqual(sandbox.pendingDeviceRevokesForUser('aliceUid').length, 0);
    });

    await testAsync('signOutUser paints signed-out UI before waiting on slow cleanup', async function () {
        const calls = [];
        const fetches = [];
        const settingsModal = {
            classList: { remove: function (name) { calls.push('close:' + name); } },
            style: { zIndex: '9' }
        };
        const store = {
            'btc_push_device': 'deviceTok12',
            'btc_mfa_device_userUid123456': MFA_TOKEN
        };
        const sandbox = {
            setTimeout: setTimeout,
            Promise: Promise,
            isFinite: isFinite,
            Date: Date,
            JSON: JSON,
            crypto: webcrypto,
            console: console,
            clearTotpHold: function () { calls.push('clearTotpHold'); },
            clearTotpVerified: function () { calls.push('clearTotpVerified'); },
            clearAuthDisplay: function () { calls.push('clearAuthDisplay'); },
            clearUserLocalStorage: function () { calls.push('clearUserLocalStorage'); },
            signOutWarningForAccount: function () { return null; },
            presentSignOutLinkWarning: function () { calls.push('warned'); },
            document: {
                getElementById: function (id) {
                    if (id === 'signOutLinkWarning') return null;
                    if (id === 'usernameModal') return settingsModal;
                    return null;
                }
            },
            localStorage: {
                getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
                setItem: function (k, v) { store[k] = String(v); calls.push('set:' + k); },
                removeItem: function (k) { delete store[k]; }
            },
            window: {
                btcAuthDisplay: { hideSigningShell: function () { calls.push('hideSigningShell'); } },
                bqClearTopicDrafts: function () { calls.push('bqClearTopicDrafts'); },
                _btcAppCheckForClaim: function () { return Promise.resolve('app-check-token'); }
            },
            fetch: function (url, opts) {
                fetches.push({ url: url, opts: opts });
                calls.push('fetchKeepalive');
                return new Promise(function () { /* hung */ });
            },
            db: {
                collection: function (name) {
                    calls.push('col:' + name);
                    return {
                        doc: function () {
                            return {
                                collection: function (sub) {
                                    calls.push('col:' + sub);
                                    return {
                                        doc: function () {
                                            return {
                                                delete: function () {
                                                    calls.push('pushDeleteStart');
                                                    return new Promise(function () { /* hung */ });
                                                }
                                            };
                                        }
                                    };
                                }
                            };
                        }
                    };
                }
            },
            firebase: {
                app: function () { return { options: { projectId: 'bitcoin-quest-staging' } }; },
                messaging: function () {
                    return {
                        deleteToken: function () {
                            calls.push('deleteTokenStart');
                            return new Promise(function () { /* hung */ });
                        }
                    };
                },
                functions: function () {
                    return {
                        httpsCallable: function (name) {
                            return function () {
                                calls.push('callable:' + name);
                                return new Promise(function () { /* hung */ });
                            };
                        }
                    };
                }
            },
            auth: {
                currentUser: {
                    uid: 'userUid123456',
                    getIdToken: function () { return Promise.resolve('id-token-abc'); }
                },
                signOut: function () {
                    calls.push('auth.signOut');
                    return Promise.resolve();
                }
            },
            location: { reload: function () { calls.push('reload'); } }
        };
        vm.createContext(sandbox);
        vm.runInContext(signOutSource() + '\nthis.signOutUser = signOutUser;\n', sandbox);
        const t0 = Date.now();
        await sandbox.signOutUser(true);
        const elapsed = Date.now() - t0;
        assert.ok(calls.indexOf('pushDeleteStart') !== -1);
        assert.ok(calls.indexOf('deleteTokenStart') !== -1);
        assert.ok(calls.indexOf('callable:totpRevokeDevice') !== -1);
        assert.ok(calls.indexOf('clearAuthDisplay') !== -1);
        assert.ok(calls.indexOf('clearUserLocalStorage') !== -1);
        assert.ok(calls.indexOf('close:open') !== -1);
        assert.ok(calls.indexOf('clearAuthDisplay') < calls.indexOf('auth.signOut'));
        assert.ok(calls.indexOf('bqClearTopicDrafts') < calls.indexOf('auth.signOut'));
        assert.ok(calls.indexOf('hideSigningShell') !== -1);
        assert.ok(calls.indexOf('auth.signOut') !== -1);
        assert.ok(calls.indexOf('reload') !== -1);
        assert.ok(calls.indexOf('reload') > calls.indexOf('auth.signOut'));
        assert.ok(elapsed < 4000, 'hung cleanup must not stall sign-out, took ' + elapsed + 'ms');
        assert.ok(elapsed >= 1400, 'cleanup cap should still wait up to 1.5s, took ' + elapsed + 'ms');
        assert.strictEqual(store.btc_last_signed_in, '0');
        assert.ok(store.btc_pending_device_revoke, 'pending revoke marker must survive a lost callable');
        const marker = JSON.parse(store.btc_pending_device_revoke);
        assert.strictEqual(marker.v, 1);
        assert.strictEqual(marker.items.length, 1);
        assert.strictEqual(marker.items[0].uid, 'userUid123456');
        const expectedHash = crypto.createHash('sha256').update(Buffer.from(MFA_TOKEN, 'hex')).digest('hex');
        assert.ok(marker.items[0].deviceTokenHash === expectedHash || marker.items[0].deviceToken === MFA_TOKEN);
        assert.ok(calls.indexOf('fetchKeepalive') !== -1);
        assert.strictEqual(fetches.length, 1);
        assert.ok(fetches[0].url.indexOf('us-central1-bitcoin-quest-staging.cloudfunctions.net/totpRevokeDevice') !== -1);
        assert.strictEqual(fetches[0].opts.keepalive, true);
        assert.strictEqual(fetches[0].opts.credentials, 'omit');
        assert.strictEqual(fetches[0].opts.headers.Authorization, 'Bearer id-token-abc');
        assert.strictEqual(fetches[0].opts.headers['X-Firebase-AppCheck'], 'app-check-token');
        const body = JSON.parse(fetches[0].opts.body);
        assert.ok(body.data);
        assert.strictEqual(body.data.uid, undefined);
        assert.strictEqual(body.data.targetUid, undefined);
        assert.ok(body.data.deviceTokenHash === expectedHash || body.data.deviceToken === MFA_TOKEN);
    });

    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed > 0 ? 1 : 0);
})().catch(function (err) {
    console.error(err);
    process.exit(1);
});
