// 18+ gate for sats tips: sender and recipient, XP paths left alone.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const tipAge18 = require(path.join(root, 'functions/src/tipAge18'));
const age18Sats = require(path.join(root, 'functions/src/age18Sats'));

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        const out = fn();
        if (out && typeof out.then === 'function') {
            return out.then(function () {
                console.log('✅ ' + name);
                passed++;
            }).catch(function (e) {
                console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e));
                failed++;
            });
        }
        console.log('✅ ' + name);
        passed++;
        return Promise.resolve();
    } catch (e) {
        console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e));
        failed++;
        return Promise.resolve();
    }
}

function read(rel) {
    return fs.readFileSync(path.join(root, rel), 'utf8');
}

const adult = { over18: true, ageConfirmed18: true };
const under = { ageUnder18: true, guardianOk: true };
const unanswered = { points: 10 };
const blocked = { ageConfirmBlocked: true };

function FakeHttpsError(code, message, details) {
    this.code = code;
    this.message = message;
    this.details = details || {};
}

test('sender under-18 is blocked with the claim under-18 message', function () {
    const v = tipAge18.assessSender(under);
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.code, 'age_18_required');
    assert.strictEqual(v.reason, 'under18');
    assert.strictEqual(v.error, 'Sats are for players 18 and older.');
    assert.throws(function () { tipAge18.assertSender(FakeHttpsError, under); }, function (err) {
        assert.strictEqual(err.message, 'Sats are for players 18 and older.');
        assert.deepStrictEqual(err.details, { code: 'age_18_required', reason: 'under18' });
        return true;
    });
});

test('recipient under-18 is blocked before a pair is allowed, with the short sender line', function () {
    const v = tipAge18.assessRecipient(under);
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.code, 'age_18_required');
    assert.strictEqual(v.reason, 'recipient_under18');
    assert.strictEqual(v.error, "This player can't receive sats tips.");
    assert.throws(function () { tipAge18.assertPair(FakeHttpsError, adult, under); }, function (err) {
        assert.strictEqual(err.message, "This player can't receive sats tips.");
        assert.strictEqual(err.details.reason, 'recipient_under18');
        return true;
    });
});

test('18+ sender and 18+ recipient are allowed', function () {
    assert.deepStrictEqual(tipAge18.assessSender(adult), { ok: true });
    assert.deepStrictEqual(tipAge18.assessRecipient(adult), { ok: true });
    tipAge18.assertPair(FakeHttpsError, adult, adult);
});

test('no-answer accounts follow the same claim semantics', function () {
    const sender = tipAge18.assessSender(unanswered);
    assert.strictEqual(sender.ok, false);
    assert.strictEqual(sender.reason, 'unconfirmed');
    assert.strictEqual(sender.error, "Confirm you're 18+ to earn sats.");
    assert.strictEqual(sender.canConfirm, true);
    assert.deepStrictEqual(sender, age18Sats.assess(unanswered));

    const recip = tipAge18.assessRecipient(unanswered);
    assert.strictEqual(recip.ok, false);
    assert.strictEqual(recip.reason, 'recipient_unconfirmed');
    assert.strictEqual(recip.error, "This player can't receive sats tips.");
    assert.strictEqual(recip.canConfirm, false);

    const blockedSender = tipAge18.assessSender(blocked);
    assert.strictEqual(blockedSender.reason, 'blocked');
    assert.strictEqual(blockedSender.error, age18Sats.MESSAGE_BLOCKED);
    assert.strictEqual(tipAge18.assessRecipient(blocked).reason, 'recipient_blocked');
    assert.strictEqual(tipAge18.assessRecipient(null).reason, 'recipient_unconfirmed');
});

test('XP and other non-sats paths do not use the tip age gate', function () {
    const donate = read('functions/index.js');
    const start = donate.indexOf('exports.donatePoints');
    assert.ok(start > 0);
    const body = donate.slice(start, donate.indexOf('\nexports.', start + 1));
    assert.ok(!body.includes('tipAge18'));
    assert.ok(!body.includes('age18Sats'));
    const award = read('functions/src/applyDailyXp.js');
    assert.ok(!award.includes('tipAge18'));
    assert.ok(!award.includes('age18Sats'));
});

test('requestTipInvoice and confirmTipSent gate age before any invoice or verify work', function () {
    const src = read('functions/src/tipService.js');
    assert.ok(src.includes("const tipAge18 = require('./tipAge18');"));
    const request = src.slice(src.indexOf('async function requestTipInvoice'));
    const pairAt = request.indexOf('tipAge18.assertPair');
    assert.ok(pairAt > 0);
    assert.ok(pairAt < request.indexOf('takeTipInvoiceRate'));
    assert.ok(pairAt < request.indexOf('fetchLnurlInvoice'));
    const confirm = src.slice(src.indexOf('async function confirmTipSent'), src.indexOf('async function requestTipInvoice'));
    const sendAt = confirm.indexOf('tipAge18.assertSender');
    const recipAt = confirm.indexOf('tipAge18.assertRecipient');
    assert.ok(sendAt > 0);
    assert.ok(recipAt > sendAt);
    assert.ok(recipAt < confirm.indexOf('takeTipRate'));
    assert.ok(recipAt < confirm.indexOf('verifyPayment'));
    // 18+ confirmed tips can still record tip-day XP.
    assert.ok(confirm.includes('applyDailyXp'));
});

test('v4vSplitRelay refuses an under-18 sender before it fetches invoices', function () {
    const index = read('functions/index.js');
    assert.ok(index.includes("const tipAge18 = require('./src/tipAge18');"));
    const start = index.indexOf('exports.v4vSplitRelay');
    const body = index.slice(start, index.indexOf('async function fetchLnurlInvoice', start));
    const ageAt = body.indexOf('tipAge18.assertSender');
    assert.ok(ageAt > 0);
    assert.ok(ageAt < body.indexOf('rate_limits'));
    assert.ok(ageAt < body.indexOf('await fetchLnurlInvoice'));
});

function bootAgeClient() {
    const toasts = [];
    const document = {
        getElementById: function () { return null; },
        addEventListener: function () {},
        readyState: 'complete',
        body: { appendChild: function () {} },
        documentElement: { style: {} },
        createElement: function () {
            return { style: {}, setAttribute: function () {}, appendChild: function () {}, addEventListener: function () {}, children: [] };
        },
    };
    const sandbox = {
        console: { log: function () {}, warn: function () {} },
        setTimeout: function (fn) { return 0; },
        clearTimeout: function () {},
        setInterval: function () { return 0; },
        clearInterval: function () {},
        document: document,
        sessionStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
        localStorage: { getItem: function () { return null; }, setItem: function () {} },
        CustomEvent: function (name, init) { this.type = name; this.detail = init && init.detail; },
        dispatchEvent: function () {},
        showToast: function (m) { toasts.push(m); },
        btcSheet: { setCloser: function () {}, sync: function () {} },
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(read('age-confirm.js'), sandbox, { filename: 'age-confirm.js' });
    sandbox._toasts = toasts;
    return sandbox;
}

test('client: sender under-18 sees the under-18 message, recipient under-18 sees the short line', function () {
    const env = bootAgeClient();
    assert.strictEqual(env.bqSatsAge18Check(under), false);
    assert.deepStrictEqual(env._toasts, ['Sats are for players 18 and older.']);
    assert.strictEqual(env.bqSatsAge18Message(under), 'Sats are for players 18 and older.');
    assert.strictEqual(env.bqSatsAge18Check(adult), true);
    const recipErr = { code: 'functions/failed-precondition', details: { code: 'age_18_required', reason: 'recipient_under18' } };
    env._toasts.length = 0;
    assert.strictEqual(env.bqTipsAge18Handle(recipErr, adult), true);
    assert.deepStrictEqual(env._toasts, ["This player can't receive sats tips."]);
    assert.strictEqual(env.bqTipsAge18Text(recipErr), "This player can't receive sats tips.");
    const senderErr = { code: 'functions/failed-precondition', details: { code: 'age_18_required', reason: 'under18' } };
    env._toasts.length = 0;
    assert.strictEqual(env.bqTipsAge18Handle(senderErr, under), true);
    assert.deepStrictEqual(env._toasts, ['Sats are for players 18 and older.']);
    const other = { code: 'functions/failed-precondition', message: 'Wallet returned an unexpected invoice' };
    assert.strictEqual(env.bqTipsAge18Handle(other, adult), false);
});

async function runTipPay(file, opt) {
    opt = opt || {};
    const els = {};
    const mk = function (id) {
        els[id] = els[id] || { id: id, innerHTML: '', textContent: '', disabled: false, value: '', style: {}, querySelector: function () { return null; } };
        return els[id];
    };
    const paid = [];
    const calls = [];
    const serverCalls = [];
    const toasts = [];
    const extra = {
        currentUser: opt.currentUser || null,
        showToast: function (m) { toasts.push(m); },
        firebase: {
            functions: function () {
                return {
                    httpsCallable: function (name) {
                        return async function () {
                            serverCalls.push(name);
                            if (typeof opt.serverError !== 'undefined') throw opt.serverError;
                            return { data: { invoice: opt.serverInvoice || '', paymentHash: 'ab'.repeat(32) } };
                        };
                    },
                };
            },
        },
        document: { addEventListener: function () {}, getElementById: function (id) { return id === 'tipOverlay' ? null : mk(id); } },
        localStorage: { getItem: function () { return JSON.stringify({ method: 'nwc', nwcRelay: 'wss://relay.example' }); } },
        fetch: async function (url) { calls.push(url); return { ok: true, json: async function () { return { callback: 'https://example.com/cb', pr: 'lnbc' }; } }; },
        setTimeout: function () { return 0; },
        escapeHtml: function (s) { return String(s).replace(/[&<>"']/g, ''); },
        console: { log: function () {}, warn: function () {} },
    };
    if (opt.ageClient) {
        Object.keys(opt.ageClient).forEach(function (k) {
            if (k !== 'window' && k !== 'document') extra[k] = opt.ageClient[k];
        });
        extra.showToast = function (m) { toasts.push(m); opt.ageClient._toasts.push(m); };
    }
    const win = {};
    extra.window = win;
    Object.keys(extra).forEach(function (k) { if (k !== 'window') win[k] = extra[k]; });
    const sb = Object.assign({ window: win }, extra);
    sb.window = win;
    vm.createContext(sb);
    vm.runInContext(read(file), sb);
    if (opt.ageClient) {
        win.bqSatsAge18Check = opt.ageClient.bqSatsAge18Check;
        win.bqSatsAge18Message = opt.ageClient.bqSatsAge18Message;
        win.bqTipsAge18Handle = opt.ageClient.bqTipsAge18Handle;
        win.bqTipsAge18Text = opt.ageClient.bqTipsAge18Text;
        sb.bqSatsAge18Check = win.bqSatsAge18Check;
        sb.bqSatsAge18Message = win.bqSatsAge18Message;
        sb.bqTipsAge18Handle = win.bqTipsAge18Handle;
        sb.bqTipsAge18Text = win.bqTipsAge18Text;
    }
    win.lnSendPaymentDirect = async function (inv) { paid.push(inv); };
    win.lnIsConnected = function () { return true; };
    win.lnGetMethod = function () { return 'nwc'; };
    win._tipOpts = opt.tipOpts || { recipientUid: 'recipient1', lightningAddress: 'alice@example.com', fixedAmount: true, suggestedAmount: 1000 };
    win.currentUser = opt.currentUser || null;
    sb.currentUser = win.currentUser;
    await win.executeTip();
    if (win._tipConfirmAmt) await win.executeTip();
    return { paid: paid, res: mk('tipResult').innerHTML, calls: calls, serverCalls: serverCalls, toasts: toasts };
}

const pending = [];
['lightning-tips.js.src', 'lightning-tips.js'].forEach(function (file) {
    pending.push(test(file + ': under-18 sender is stopped before a server or LNURL request', async function () {
        const ageClient = bootAgeClient();
        const out = await runTipPay(file, { currentUser: under, ageClient: ageClient });
        assert.deepStrictEqual(out.paid, []);
        assert.deepStrictEqual(out.serverCalls, []);
        assert.deepStrictEqual(out.calls, []);
        assert.ok(out.res.includes('Sats are for players 18 and older.'));
        assert.ok(ageClient._toasts.indexOf('Sats are for players 18 and older.') !== -1);
    }));

    pending.push(test(file + ': recipient under-18 server refusal is shown and does not fall back to LNURL', async function () {
        const ageClient = bootAgeClient();
        const err = new Error("This player can't receive sats tips.");
        err.code = 'functions/failed-precondition';
        err.details = { code: 'age_18_required', reason: 'recipient_under18' };
        const out = await runTipPay(file, {
            currentUser: adult,
            ageClient: ageClient,
            serverError: err,
            tipOpts: { recipientUid: 'teen1', lightningAddress: 'teen@example.com', fixedAmount: true, suggestedAmount: 1000 },
        });
        assert.deepStrictEqual(out.paid, []);
        assert.deepStrictEqual(out.serverCalls, ['requestTipInvoice']);
        assert.deepStrictEqual(out.calls, []);
        assert.ok(/This player can(?:'|&(?:#39|apos);)?t receive sats tips\./.test(out.res) || out.res.includes("This player cant receive sats tips."), out.res);
        assert.ok(!out.res.includes('functions/failed-precondition'));
        assert.ok(ageClient._toasts.indexOf("This player can't receive sats tips.") !== -1);
    }));
});

test('beats V4V and the tip overlay both show the friendly line instead of a raw error', function () {
    const beats = read('beats.js');
    const v4v = beats.slice(beats.indexOf('window.beatsExecuteV4VTip'), beats.indexOf('function _v4vRow'));
    assert.ok(v4v.includes('bqSatsAge18Check'));
    assert.ok(v4v.includes('bqTipsAge18Handle'));
    assert.ok(v4v.indexOf('bqSatsAge18Check') < v4v.indexOf("httpsCallable('v4vSplitRelay')"));
    const tips = read('lightning-tips.js.src');
    assert.ok(tips.includes('_tipHandleAgeError(serverErr'));
    assert.ok(tips.includes('_tipSenderAgeBlocked'));
    const shipped = read('lightning-tips.js');
    assert.ok(shipped.includes('requestTipInvoice'));
    assert.ok(shipped.includes('bqTipsAge18Handle') || shipped.includes('bqTipsAge18'));
});

Promise.all(pending).then(function () {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed > 0 ? 1 : 0);
});
