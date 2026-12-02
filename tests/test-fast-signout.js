// Sign-out should clear the signed-in UI immediately and bound any
// leftover network cleanup so the player is not left waiting.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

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

function signOutSource() {
    const src = read('ranking.js');
    return src.slice(src.indexOf('function raceSignOutStep'), src.indexOf('window.hideUsernamePrompt'));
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
    assert.ok(read('index.html').includes('ranking.js?v=20261202_v2750'));
    assert.ok(read('404.html').includes('ranking.js?v=20261202_v2750'));
});

(async function () {
    await testAsync('raceSignOutStep resolves a hung step at the 1.5s cap', async function () {
        const sandbox = { setTimeout: setTimeout, Promise: Promise, isFinite: isFinite };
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

    await testAsync('signOutUser paints signed-out UI before waiting on slow cleanup', async function () {
        const calls = [];
        const settingsModal = {
            classList: { remove: function (name) { calls.push('close:' + name); } },
            style: { zIndex: '9' }
        };
        const store = {
            'btc_push_device': 'deviceTok12',
            'btc_mfa_device_userUid123456': 'mfaTok'
        };
        const sandbox = {
            setTimeout: setTimeout,
            Promise: Promise,
            isFinite: isFinite,
            Date: Date,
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
                bqClearTopicDrafts: function () { calls.push('bqClearTopicDrafts'); }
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
                currentUser: { uid: 'userUid123456' },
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
    });

    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed > 0 ? 1 : 0);
})().catch(function (err) {
    console.error(err);
    process.exit(1);
});
