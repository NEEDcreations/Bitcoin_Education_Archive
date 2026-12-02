#!/usr/bin/env node
'use strict';
// Raffle is for confirmed 18+ players (fix/raffle-18plus-1202).
// Server: spendTickets refuses raffle entries for under-18, Kids, review-blocked
// and no-answer accounts with the same age_18_required code the sats claims use,
// and monthlyRaffleDraw leaves those accounts out of the pool.
// Client: the Nook shop shows the claim copy instead of the Enter buttons.
// The real handler source is cut out of functions/index.js and run against an
// in-memory db, so a change to the handler is what gets tested.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = function (p) { return fs.readFileSync(path.join(root, p), 'utf8'); };
const age18Sats = require(path.join(root, 'functions/src/age18Sats'));
const raffleAge = require(path.join(root, 'functions/src/raffleAge'));
const nookShop = require(path.join(root, 'functions/src/nookShop'));
const indexSrc = read('functions/index.js');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) {
    queue.push(Promise.resolve().then(fn).then(function () {
        passed++;
        console.log('  ok  ' + name);
    }).catch(function (e) {
        failed++;
        console.log('  FAIL ' + name + ': ' + (e && e.stack ? e.stack : e));
    }));
}

const MSG_UNDER18 = 'Sats are for players 18 and older.';
const MSG_NO_ANSWER = "Confirm you're 18+ to earn sats.";

const ADULT = { over18: true, ageConfirmed18: true, username: 'adult', orangeTickets: 500, raffleEntries: 1 };
const TEEN = { ageUnder18: true, guardianOk: true, username: 'teen', orangeTickets: 500, raffleEntries: 1000 };
const BLANK = { username: 'blank', orangeTickets: 500, raffleEntries: 1000 };
const KID = { isMinor: true, over18: true, username: 'kid', orangeTickets: 500, raffleEntries: 1000 };
const BLOCKED = { over18: true, ageConfirmBlocked: true, username: 'blocked', orangeTickets: 500, raffleEntries: 1000 };

// ---------- in-memory firestore ----------
const FieldValue = {
    increment: function (n) { return { __inc: n }; },
    serverTimestamp: function () { return { __ts: true }; },
    arrayUnion: function (v) { return { __union: v }; },
};
function mergeInto(prev, data, merge) {
    const base = merge ? Object.assign({}, prev) : Object.assign({}, prev);
    Object.keys(data).forEach(function (k) {
        const v = data[k];
        if (v && typeof v === 'object' && v.__inc !== undefined) base[k] = (Number(base[k]) || 0) + v.__inc;
        else if (v && typeof v === 'object' && v.__union !== undefined) base[k] = (base[k] || []).concat([v.__union]);
        else base[k] = v;
    });
    return base;
}
function makeDb(initial) {
    const store = new Map();
    Object.keys(initial || {}).forEach(function (k) { store.set(k, Object.assign({}, initial[k])); });
    let auto = 0;
    function ref(p) {
        const r = {
            path: p, id: p.split('/').pop(),
            get: async function () {
                // A previous month's raffle snapshot always exists, so the 1st-of-month hold never trips this test.
                const has = store.has(p);
                return { exists: has, id: r.id, data: function () { return has ? Object.assign({}, store.get(p)) : undefined; } };
            },
            set: async function (d, o) { store.set(p, mergeInto(o && o.merge ? (store.get(p) || {}) : {}, d)); },
            update: async function (d) { store.set(p, mergeInto(store.get(p) || {}, d)); },
            collection: function (name) { return coll(p + '/' + name); },
        };
        return r;
    }
    function coll(p) {
        return {
            doc: function (id) { return ref(p + '/' + (id || ('auto' + (++auto)))); },
            add: async function (d) { const r = ref(p + '/' + ('auto' + (++auto))); await r.set(d); return r; },
            where: function (f, op, v) {
                return {
                    get: async function () {
                        const docs = [];
                        store.forEach(function (data, key) {
                            const parts = key.split('/');
                            if (parts.length !== 2 || parts[0] !== p) return;
                            if (op === '>' && !(data[f] > v)) return;
                            docs.push({ id: parts[1], ref: ref(key), data: function () { return Object.assign({}, data); } });
                        });
                        return { empty: !docs.length, size: docs.length, docs: docs, forEach: function (fn) { docs.forEach(fn); } };
                    },
                };
            },
        };
    }
    const db = {
        store: store,
        collection: coll,
        runTransaction: async function (fn) {
            const writes = [];
            const tx = {
                get: function (r) { return r.get(); },
                update: function (r, d) { writes.push(function () { return r.update(d); }); },
                set: function (r, d, o) { writes.push(function () { return r.set(d, o); }); },
            };
            const out = await fn(tx);
            for (let i = 0; i < writes.length; i++) await writes[i]();
            return out;
        },
        batch: function () {
            const writes = [];
            return {
                update: function (r, d) { writes.push(function () { return r.update(d); }); },
                set: function (r, d, o) { writes.push(function () { return r.set(d, o); }); },
                commit: async function () { for (let i = 0; i < writes.length; i++) await writes[i](); },
            };
        },
    };
    return db;
}
function HttpsError(code, message, details) { const e = new Error(message); e.code = code; e.details = details; return e; }

function localRequire(p) {
    if (p === './src/badgeCredit') return { grantIds: async function () {} };
    if (p.indexOf('./') === 0) return require(path.join(root, 'functions', p));
    return require(p);
}

// ---------- real spendTickets handler ----------
function loadSpendTickets(db) {
    const start = indexSrc.indexOf('exports.spendTickets = ');
    const end = indexSrc.indexOf('exports.convertPointsToTickets');
    assert.ok(start > 0 && end > start, 'spendTickets source found');
    const src = indexSrc.slice(start, end);
    const exportsObj = {};
    const fn = new Function('exports', 'functionsV1', 'secondFactor', 'db', 'admin', 'nookShop', 'doubleXp', 'rewardNotify', 'raffleAge', 'age18Sats', 'familyFor', 'require', src);
    fn(
        exportsObj,
        { https: { HttpsError: HttpsError, onCall: function (f) { return f; } } },
        { requireSecondFactor: async function () {}, stamp: function () { return {}; } },
        db,
        { firestore: { FieldValue: FieldValue } },
        nookShop,
        require(path.join(root, 'functions/src/doubleXp')),
        { plan: function (x) { return x; }, apply: function () {} },
        raffleAge,
        age18Sats,
        function () { return []; },
        localRequire
    );
    return exportsObj.spendTickets;
}
function ctxFor(uid) { return { auth: { uid: uid, token: { firebase: { sign_in_provider: 'password' } } } }; }

async function buy(userDoc, itemId, qty) {
    const db = makeDb({ 'users/u1': userDoc });
    const spend = loadSpendTickets(db);
    let result = null;
    let error = null;
    try { result = await spend({ itemId: itemId, quantity: qty || 1 }, ctxFor('u1')); } catch (e) { error = e; }
    return { db: db, result: result, error: error, user: db.store.get('users/u1') };
}
function purchases(db) {
    let n = 0;
    db.store.forEach(function (v, k) { if (k.indexOf('/shop_purchases/') !== -1) n++; });
    return n;
}

test('server: a confirmed 18+ player can still buy raffle entries', async function () {
    const r = await buy(ADULT, 'raffle_entry', 2);
    assert.strictEqual(r.error, null);
    assert.strictEqual(r.result.success, true);
    assert.strictEqual(r.user.raffleEntries, 3);
    assert.strictEqual(r.user.orangeTickets, 480);
    const bundle = await buy(ADULT, 'raffle_entry_10', 1);
    assert.strictEqual(bundle.error, null);
    assert.strictEqual(bundle.user.raffleEntries, 11);
});

function refused(r, reason, message) {
    assert.ok(r.error, 'expected a refusal');
    assert.strictEqual(r.error.code, 'failed-precondition');
    assert.strictEqual(r.error.message, message);
    assert.strictEqual(r.error.details.code, 'age_18_required');
    assert.strictEqual(r.error.details.reason, reason);
    assert.strictEqual(r.result, null);
}

test('server: under 18 is refused with the sats-claim code and copy, and nothing is charged', async function () {
    for (const item of ['raffle_entry', 'raffle_entry_10']) {
        const r = await buy(TEEN, item, 3);
        refused(r, 'under18', MSG_UNDER18);
        assert.strictEqual(r.user.orangeTickets, 500, 'tickets untouched');
        assert.strictEqual(r.user.raffleEntries, 1000, 'entries untouched');
        assert.strictEqual(purchases(r.db), 0, 'no purchase row');
        assert.strictEqual(r.db.store.has('stats/raffle_' + new Date().toISOString().slice(0, 7)), false, 'no community total bump');
    }
});

test('server: no age answer is refused with the confirm-your-age prompt', async function () {
    const r = await buy(BLANK, 'raffle_entry', 1);
    refused(r, 'unconfirmed', MSG_NO_ANSWER);
    assert.strictEqual(r.user.orangeTickets, 500);
    assert.strictEqual(r.user.raffleEntries, 1000);
    const empty = await buy({ orangeTickets: 500 }, 'raffle_entry', 1);
    refused(empty, 'unconfirmed', MSG_NO_ANSWER);
});

test('server: Kids and review-blocked accounts are refused too (same helper as sats claims)', async function () {
    refused(await buy(KID, 'raffle_entry', 1), 'kids', MSG_UNDER18);
    refused(await buy(BLOCKED, 'raffle_entry', 1), 'blocked', 'Your age confirmation needs a review. Contact support to earn sats.');
    // A saved under-18 answer wins over a stale confirm flag.
    refused(await buy({ over18: true, ageConfirmed18: true, ageUnder18: true, orangeTickets: 500 }, 'raffle_entry', 1), 'under18', MSG_UNDER18);
});

test('server: other shop items are not age-gated', async function () {
    for (const u of [TEEN, BLANK]) {
        const r = await buy(u, 'hint_token', 1);
        assert.strictEqual(r.error, null);
        assert.strictEqual(r.result.success, true);
        assert.strictEqual(r.user.orangeTickets, 500 - nookShop.ITEMS.hint_token.cost);
    }
});

test('server: the refusal is the shared helper, not a copy of the strings', function () {
    const v = raffleAge.entryVerdict({ ageUnder18: true });
    assert.deepStrictEqual(v, age18Sats.assess({ ageUnder18: true }));
    assert.deepStrictEqual(raffleAge.entryVerdict({ over18: true }), { ok: true });
    const body = indexSrc.slice(indexSrc.indexOf('exports.spendTickets = '), indexSrc.indexOf('exports.convertPointsToTickets'));
    assert.ok(body.indexOf("item.type === 'raffle'") !== -1 && body.indexOf('raffleAge.entryVerdict(userData)') !== -1);
    assert.ok(body.indexOf('age18Sats.errorFor(functionsV1.https.HttpsError, raffleAgeVerdict)') !== -1);
    // The age check runs before the plan (price, caps) and before any write.
    assert.ok(body.indexOf('raffleAge.entryVerdict(userData)') < body.indexOf('nookShop.plan('));
    assert.ok(body.indexOf('raffleAge.entryVerdict(userData)') < body.indexOf('tx.update(userRef'));
});

test('server: no other code path writes raffleEntries', function () {
    const writers = [];
    ['functions/index.js'].concat(fs.readdirSync(path.join(root, 'functions/src')).filter(function (f) { return /\.js$/.test(f); }).map(function (f) { return 'functions/src/' + f; })).forEach(function (f) {
        const lines = read(f).split('\n');
        lines.forEach(function (l, i) {
            if (/raffleEntries\s*:/.test(l) && /(update|set|increment|batch)/.test(l)) writers.push(f + ':' + (i + 1));
        });
    });
    // The monthly reset to 0 is the only direct write; purchases go through nookShop (item.field).
    assert.deepStrictEqual(writers.map(function (w) { return w.split(':')[0]; }), ['functions/index.js']);
    assert.strictEqual(nookShop.ITEMS.raffle_entry.field, 'raffleEntries');
});

// ---------- real monthlyRaffleDraw handler ----------
function loadDraw(db, sent) {
    const start = indexSrc.indexOf('exports.monthlyRaffleDraw = ');
    const end = indexSrc.indexOf('// Count topic comments that are still visible');
    assert.ok(start > 0 && end > start, 'monthlyRaffleDraw source found');
    const src = indexSrc.slice(start, end);
    const exportsObj = {};
    const fn = new Function('exports', 'onSchedule', 'db', 'admin', 'rewardNotify', 'raffleAge', 'sendUserPush', 'familyFor', 'require', src);
    fn(
        exportsObj,
        function (opts, f) { return f; },
        db,
        { firestore: { FieldValue: FieldValue } },
        { safeCommit: async function () {}, plan: function (x) { return x; }, apply: function () {} },
        raffleAge,
        async function (uid) { sent.push(uid); },
        function () { return []; },
        localRequire
    );
    return exportsObj.monthlyRaffleDraw;
}
function drawMonthKey() {
    const now = new Date();
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return prev.getFullYear() + '-' + String(prev.getMonth() + 1).padStart(2, '0');
}

test('draw: under-18, Kids, blocked and no-answer accounts cannot win, even with most of the entries', async function () {
    const db = makeDb({
        'users/adult': ADULT, 'users/teen': TEEN, 'users/blank': BLANK, 'users/kid': KID, 'users/blocked': BLOCKED,
    });
    const sent = [];
    await loadDraw(db, sent)({});
    const snap = db.store.get('stats/raffle_' + drawMonthKey() + '_snapshot');
    assert.ok(snap, 'a draw was recorded');
    assert.strictEqual(snap.winner, 'adult');
    assert.strictEqual(snap.eligibleEntrants, 1);
    assert.strictEqual(snap.totalEligibleEntries, 1);
    assert.deepStrictEqual(sent, ['adult']);
    // The archive marks the excluded accounts.
    assert.strictEqual(snap.allEntrants.adult.excluded, false);
    ['teen', 'blank', 'kid', 'blocked'].forEach(function (k) { assert.strictEqual(snap.allEntrants[k].excluded, true, k); });
});

test('draw: when only ineligible accounts hold entries there is no winner and no snapshot', async function () {
    const db = makeDb({ 'users/teen': TEEN, 'users/blank': BLANK });
    const sent = [];
    await loadDraw(db, sent)({});
    assert.strictEqual(db.store.has('stats/raffle_' + drawMonthKey() + '_snapshot'), false);
    assert.deepStrictEqual(sent, []);
    // Nothing is touched: no refund, no entry change.
    assert.strictEqual(db.store.get('users/teen').raffleEntries, 1000);
    assert.strictEqual(db.store.get('users/teen').orangeTickets, 500);
});

test('draw: the existing hold and ban exclusions still apply', function () {
    const mk = function (id, d) { return { id: id, data: function () { return d; } }; };
    const pool = raffleAge.buildPool([
        mk('a', Object.assign({}, ADULT)),
        mk('b', Object.assign({}, ADULT, { withdrawalsDisabled: true })),
        mk('c', Object.assign({}, ADULT, { banned: true })),
        mk('d', Object.assign({}, ADULT, { ban_reason: 'x' })),
        mk('e', Object.assign({}, ADULT, { satsDisabled: true })),
        mk('f', Object.assign({}, ADULT, { username: undefined, raffleEntries: 7 })),
    ]);
    assert.deepStrictEqual(pool.map(function (p) { return p.uid; }), ['a', 'f']);
    assert.strictEqual(pool[1].username, 'Unknown');
    assert.strictEqual(pool[1].entries, 7);
});

// ---------- client ----------
test('client: the Enter buttons are replaced by the claim copy for blocked and no-answer players', function () {
    const quests = read('quests.js');
    const age = read('age-confirm.js');
    assert.ok(age.indexOf('root.bqSatsAgeBlock = satsBlock;') !== -1);
    assert.ok(quests.indexOf("window.bqSatsAgeBlock(u)") !== -1);
    assert.ok(quests.indexOf('(_raffleBlock ? _raffleAgeLineHtml(_raffleBlock) :') !== -1);
    // Cut the real helper and run it against the real satsBlock copy.
    const m = /function _raffleAgeLineHtml\(block\) \{[\s\S]*?\n\}\n/.exec(quests);
    assert.ok(m, 'helper found');
    const ctx = {};
    vm.createContext(ctx);
    vm.runInContext(m[0] + '\nthis._f = _raffleAgeLineHtml;', ctx);
    const under = ctx._f({ reason: 'under18', canConfirm: false, message: MSG_UNDER18 });
    assert.ok(under.indexOf(MSG_UNDER18) !== -1);
    assert.ok(under.indexOf('raffleConfirmAgeBtn') === -1, 'no confirm button for under 18');
    assert.ok(under.indexOf('raffleEnterBtn') === -1);
    const none = ctx._f({ reason: 'unconfirmed', canConfirm: true, message: MSG_NO_ANSWER });
    assert.ok(none.indexOf(MSG_NO_ANSWER) !== -1);
    assert.ok(none.indexOf('window._raffleConfirmAge()') !== -1, 'no-answer players get the age prompt path');
    assert.ok(none.indexOf('min-height:44px') !== -1);
    // Copy is the same string the claims use.
    assert.ok(age.indexOf("satsUnder18: '" + MSG_UNDER18 + "'") !== -1);
    assert.ok(age.indexOf('satsRequired: "' + MSG_NO_ANSWER + '"') !== -1);
});

test('client: a server age refusal on a raffle buy shows the age prompt, not a raw error toast', function () {
    const quests = read('quests.js');
    const i = quests.indexOf('function _nookBuyItem(');
    const body = quests.slice(i, quests.indexOf('function _nookConvertXP', i));
    assert.ok(body.indexOf('window.bqSatsAge18Handle(err,') !== -1);
    assert.ok(body.indexOf("if (!_ageAsked && typeof showToast === 'function') showToast('❌ ' + msg);") !== -1);
    // The button is restored either way.
    assert.ok(body.indexOf('btnEl.disabled = false;', body.indexOf('_ageAsked')) !== -1);
});

test('client: raffle copy and pins moved together (SW v2758)', function () {
    const sw = read('sw.js');
    assert.ok(sw.indexOf("const CACHE_NAME = 'btc-archive-v2758'") !== -1);
    const html = read('index.html');
    assert.strictEqual(html, read('404.html'));
    assert.ok(html.indexOf('quests.js?v=20261202_v2758') !== -1);
    assert.ok(html.indexOf('age-confirm.js?v=20261202_v2758') !== -1);
    assert.ok(html.indexOf('global-chat.js?v=20261202_v2758') !== -1);
    assert.ok(read('global-chat.js').indexOf("s.src = 'quests.js?v=20261202_v2758'") !== -1);
    assert.ok(html.indexOf('quests.js?v=20261128_v2746') === -1);
    assert.ok(html.indexOf('age-confirm.js?v=20261128_v2746') === -1);
});

test('rules file is unchanged by this fix', function () {
    const crypto = require('crypto');
    const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'firestore.rules'))).digest('hex');
    assert.strictEqual(sha, '998d757031fa9215f28e586bca2f31ada99b162e845788a3370cae88c9675fb8');
});

Promise.all(queue).then(function () {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
});
