// Daily spin (and other 2FA-gated XP actions) should prompt for an
// authenticator session instead of a generic failure toast.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let passed = 0;
let failed = 0;
const pending = [];
function test(name, fn) {
    try {
        const done = fn();
        if (done && typeof done.then === 'function') {
            pending.push(done.then(function () { console.log('✅ ' + name); passed++; }, function (e) {
                console.log('❌ ' + name + ': ' + (e && e.stack || e));
                failed++;
            }));
            return;
        }
        console.log('✅ ' + name);
        passed++;
    } catch (e) {
        console.log('❌ ' + name + ': ' + (e && e.stack || e));
        failed++;
    }
}

const root = path.join(__dirname, '..');
function read(name) {
    return fs.readFileSync(path.join(root, name), 'utf8');
}

const ranking = read('ranking.js');
const app = read('app.js');
const gifting = read('gifting.js');
const quests = read('quests.js');

function loadHelpers() {
    const start = ranking.indexOf('function _isAuthenticatorSessionError(e) {');
    const end = ranking.indexOf('window._serverTotpAllows = async function');
    assert.ok(start > 0 && end > start, 'helper markers');
    const sandbox = {
        window: { _authSessionWaiters: [] },
        currentUser: null,
        auth: { currentUser: { uid: 'u1', isAnonymous: false } },
        showToast: function () { sandbox._toasts.push(Array.prototype.slice.call(arguments)); },
        document: {
            getElementById: function () { return sandbox._overlay || null; },
            body: { addEventListener: function () {}, removeEventListener: function () {} }
        },
        MutationObserver: function () { this.observe = function () {}; this.disconnect = function () {}; },
        _toasts: [],
        _overlay: { id: 'totpSignInOverlay' },
        console: console
    };
    sandbox.window._mfaSessionId = function () { return sandbox._sessionId || ''; };
    sandbox.window._showTotpSignInChallenge = function () { sandbox._prompted = true; };
    sandbox.window._serverTotpAllows = sandbox._serverTotpAllowsImpl;
    vm.runInNewContext(
        ranking.slice(start, end) + '\nthis.api = { _isAuthenticatorSessionError: _isAuthenticatorSessionError, _totpEnabledOnClient: _totpEnabledOnClient, _flushAuthSessionWaiters: _flushAuthSessionWaiters, _queueAuthSessionWaiter: _queueAuthSessionWaiter };',
        sandbox,
        { filename: 'mfa-spin-helpers.js' }
    );
    return sandbox;
}

test('session-error helper matches only the authenticator miss', function () {
    const s = loadHelpers();
    const fn = s.api._isAuthenticatorSessionError;
    assert.strictEqual(fn({ message: 'Authenticator session required' }), true);
    assert.strictEqual(fn({ message: 'Firebase: Authenticator session required (functions/failed-precondition)' }), true);
    assert.strictEqual(fn({ code: 'failed-precondition', message: 'Sign in again so your phone verification applies.' }), false);
    assert.strictEqual(fn({ message: 'Already spun today' }), false);
    assert.strictEqual(fn({ message: 'timeout' }), false);
    assert.strictEqual(fn(null), false);
});

test('handleAuthenticatorBlock toasts, opens the existing modal, and retries once', function () {
    const s = loadHelpers();
    const err = new Error('Authenticator session required');
    let retries = 0;
    const handled = s.window._handleAuthenticatorBlock(err, {
        toast: 'Enter your authenticator code to spin.',
        retry: function () { retries++; }
    });
    assert.strictEqual(handled, true);
    assert.strictEqual(s._prompted, true);
    assert.strictEqual(s._toasts.length, 1);
    assert.strictEqual(s._toasts[0][0], 'Enter your authenticator code to spin.');
    assert.strictEqual(retries, 0);
    s.api._flushAuthSessionWaiters(true);
    assert.strictEqual(retries, 1);
    s.api._flushAuthSessionWaiters(true);
    assert.strictEqual(retries, 1);
    assert.strictEqual(s.window._handleAuthenticatorBlock({ message: 'Already spun today' }), false);
});

test('prepareAuthenticatorSession skips the prompt when a session already exists', async function () {
    const s = loadHelpers();
    s.currentUser = { totpEnabled: true };
    s._sessionId = 'abc';
    const ok = await s.window._prepareAuthenticatorSession();
    assert.strictEqual(ok, true);
    assert.ok(!s._prompted);
});

test('prepareAuthenticatorSession prompts when TOTP is on and resume fails', async function () {
    const s = loadHelpers();
    s.currentUser = { totpEnabled: true };
    s._sessionId = '';
    s.window._serverTotpAllows = async function () { return false; };
    // The prompt helper resolves when the modal is dismissed. Stub it.
    s.window._promptAuthenticatorSession = async function () {
        s._prompted = true;
        return false;
    };
    const ok = await s.window._prepareAuthenticatorSession();
    assert.strictEqual(ok, false);
    assert.strictEqual(s._prompted, true);
});

test('prepareAuthenticatorSession is a no-op when TOTP is off', async function () {
    const s = loadHelpers();
    s.currentUser = { totpEnabled: false };
    s.window._mfaStatus = { enabled: false };
    s.window._serverTotpAllows = async function () { throw new Error('should not call'); };
    const ok = await s.window._prepareAuthenticatorSession();
    assert.strictEqual(ok, true);
    assert.ok(!s._prompted);
});

test('daily spin click prepares a session and replaces the generic toast', function () {
    const handlerStart = app.indexOf("spinBtn.addEventListener('click'");
    const handlerEnd = app.indexOf('modal.addEventListener', handlerStart);
    const handler = app.slice(handlerStart, handlerEnd);
    assert.ok(handler.includes("httpsCallable('dailySpin')"));
    assert.ok(handler.includes('beginDailySpin'));
    assert.ok(handler.includes('_prepareAuthenticatorSession'));
    assert.ok(handler.includes('_handleAuthenticatorBlock'));
    assert.ok(handler.includes('Enter your authenticator code to spin.'));
    assert.ok(handler.includes('_dailySpinMfaRetried'));
    assert.ok(handler.includes("spinBtn.click()"));
    assert.ok(handler.includes('❌ Spin failed — try again.'));
});

test('gifts, shop buys and claims use the shared helper', function () {
    assert.ok(gifting.includes('_handleAuthenticatorBlock'));
    assert.ok(gifting.includes("_callCF('openGift'"));
    assert.ok(gifting.includes("_callCF('decryptCipher'"));
    assert.ok(gifting.includes("_callCF('claimCipherWin'"));
    assert.ok(gifting.includes("_callCF('sendKeys'"));
    assert.ok(quests.includes("_handleAuthenticatorBlock"));
    assert.ok(quests.includes("httpsCallable('spendTickets')"));
    assert.ok(quests.includes("httpsCallable('convertPointsToTickets')"));
    assert.ok(quests.includes("httpsCallable('activateHashBooster')"));
    assert.ok(quests.includes("httpsCallable('activateSpamHasher')"));
    assert.ok(quests.includes("httpsCallable('activateDoubleXP')"));
    assert.ok(quests.includes("httpsCallable('useHintToken')"));
    assert.ok(quests.includes("httpsCallable('useBonusSpin')"));
    assert.ok(quests.includes("httpsCallable('donatePoints')"));
    assert.ok(quests.includes("httpsCallable('contributeRaid')"));
    assert.ok(ranking.includes("httpsCallable('claimSats')"));
    assert.ok(ranking.includes("httpsCallable('claimCipherSats')"));
    assert.ok(ranking.includes("httpsCallable('spendTicketsForFreeze')"));
    assert.ok(ranking.includes("httpsCallable('donatePoints')"));
    const claimStart = ranking.indexOf("httpsCallable('claimSats')");
    const claimSlice = ranking.slice(claimStart, claimStart + 9000);
    assert.ok(claimSlice.includes('_handleAuthenticatorBlock'));
    assert.ok(claimSlice.includes('Sats claim error:'));
});

test('server dailySpin still requires the second factor and is unchanged in gate order', function () {
    const src = read('functions/index.js');
    const start = src.indexOf('exports.dailySpin = functionsV1.https.onCall');
    const end = src.indexOf('exports.pvpStoreAnswerKey', start);
    const spin = src.slice(start, end);
    assert.ok(spin.indexOf('requireSecondFactor') < spin.indexOf('Already spun today'));
    assert.ok(spin.includes("secondFactor.requireSecondFactor(secondFactor.stamp(data, context))"));
    assert.ok(spin.includes("throw new functionsV1.https.HttpsError('already-exists', 'Already spun today')"));
});

Promise.all(pending).then(function () {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    if (failed) process.exit(1);
});
