#!/usr/bin/env node
'use strict';
// Premium-only sats claims (feat/premium-only-sats-claims-1202).
// Server: one shared check (functions/src/premiumGate.js) in claimSats,
// claimFavorBlock, claimCipherWin and claimCipherSats, after the 18+ check and
// before any reservation or wallet call. Flag config/premiumOnlySatsClaims
// (PREMIUM_ONLY_SATS_CLAIMS) defaults OFF. Client: a friendly Premium upsell
// instead of an error, at every call site of the four callables.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const gate = require(path.join(root, 'functions/src/premiumGate'));
const read = function (p) { return fs.readFileSync(path.join(root, p), 'utf8'); };

let passed = 0;
let failed = 0;
const queue = [];
// Serial: the gate keeps a short module-level flag cache, so tests must not interleave.
function test(name, fn) { queue.push({ name: name, fn: fn }); }

const NOW = Date.UTC(2027, 0, 10, 12, 0, 0);
const DAY = 86400000;

// Fake Firestore: a path map, a read log, and optional per-path failures.
function fakeDb(docs, failPaths) {
    const store = new Map(Object.keys(docs || {}).map(function (k) { return [k, Object.assign({}, docs[k])]; }));
    const reads = [];
    const fail = new Set(failPaths || []);
    return {
        reads: reads,
        store: store,
        collection: function (c) {
            return {
                doc: function (id) {
                    const p = c + '/' + id;
                    return {
                        get: async function () {
                            reads.push(p);
                            if (fail.has(p)) throw new Error('boom');
                            const v = store.get(p);
                            return { exists: v !== undefined, data: function () { return v && Object.assign({}, v); } };
                        },
                    };
                },
            };
        },
    };
}
const FLAG = 'config/premiumOnlySatsClaims';
const ENT = function (uid) { return 'premium_entitlements/' + uid; };
function flagOn(extra) { const d = {}; d[FLAG] = { enabled: true }; return Object.assign(d, extra || {}); }

// ---------- entitlement semantics (same as premium.js summarize().active) ----------
test('active: card subscription or prepaid time in the future, or Founders (lifetime)', function () {
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW + DAY }, NOW), true);
    assert.strictEqual(gate.isEntitlementActive({ prepaidUntilMs: NOW + DAY }, NOW), true);
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW - DAY, prepaidUntilMs: NOW + DAY }, NOW), true);
    assert.strictEqual(gate.isEntitlementActive({ founders: true }, NOW), true);
});

test('expired entitlement is not active (the expiry instant itself is already over)', function () {
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW - 1 }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ prepaidUntilMs: NOW - DAY, subscriptionUntilMs: NOW - 2 * DAY }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW + 1 }, NOW), true);
});

test('revoked, frozen, not yet started, empty and junk entitlements are not active', function () {
    assert.strictEqual(gate.isEntitlementActive({ founders: true, revoked: true }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ founders: true, frozen: true }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW + DAY, revoked: true }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW + DAY, frozen: true }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW + 30 * DAY, startsAtMs: NOW + DAY }, NOW), false);
    assert.strictEqual(gate.isEntitlementActive({ subscriptionUntilMs: NOW + 30 * DAY, startsAtMs: NOW - DAY }, NOW), true);
    [null, undefined, {}, 'x', 5, { subscriptionUntilMs: 'soon' }, { founders: 'true' }, { subscriptionUntilMs: NaN }].forEach(function (e) {
        assert.strictEqual(gate.isEntitlementActive(e, NOW), false);
    });
});

// ---------- flag off: unchanged ----------
test('flag off (no doc): allowed, only the flag doc is read, no entitlement read', async function () {
    gate.resetCache();
    const db = fakeDb({});
    const v = await gate.check(db, 'u1', NOW);
    assert.deepStrictEqual(v, { ok: true, enforced: false });
    assert.deepStrictEqual(db.reads, [FLAG]);
});

test('flag off (enabled false, string "true", number 1, other fields): still off', async function () {
    for (const body of [{ enabled: false }, { enabled: 'true' }, { enabled: 1 }, { PREMIUM_ONLY_SATS_CLAIMS: true }, {}]) {
        gate.resetCache();
        const d = {}; d[FLAG] = body;
        const db = fakeDb(d);
        const v = await gate.check(db, 'u1', NOW);
        assert.deepStrictEqual(v, { ok: true, enforced: false }, JSON.stringify(body));
        assert.deepStrictEqual(db.reads, [FLAG]);
    }
});

test('flag off: a non-Premium player is allowed exactly as before', async function () {
    gate.resetCache();
    const db = fakeDb({ [ENT('u1')]: { subscriptionUntilMs: NOW - DAY } });
    assert.strictEqual((await gate.check(db, 'u1', NOW)).ok, true);
});

// ---------- flag on ----------
test('flag on + active Premium (card, prepaid Lightning, Founders): allowed', async function () {
    const cases = [{ subscriptionUntilMs: NOW + DAY }, { prepaidUntilMs: NOW + DAY }, { founders: true }];
    for (const ent of cases) {
        gate.resetCache();
        const db = fakeDb(flagOn({ [ENT('u1')]: ent }));
        const v = await gate.check(db, 'u1', NOW);
        assert.deepStrictEqual(v, { ok: true, enforced: true });
        assert.deepStrictEqual(db.reads, [FLAG, ENT('u1')]);
    }
});

test('flag on + no entitlement doc: blocked with premium_required (not an error)', async function () {
    gate.resetCache();
    const v = await gate.check(fakeDb(flagOn()), 'u1', NOW);
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.code, 'premium_required');
    assert.strictEqual(v.reason, 'premium_required');
    assert.strictEqual(v.retryable, false);
    assert.strictEqual(v.url, '/premium');
});

test('flag on + expired entitlement: blocked with premium_required', async function () {
    gate.resetCache();
    const v = await gate.check(fakeDb(flagOn({ [ENT('u1')]: { subscriptionUntilMs: NOW - 1, autoRenew: true } })), 'u1', NOW);
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.code, 'premium_required');
});

test('flag on: only that player\'s own entitlement counts', async function () {
    gate.resetCache();
    const db = fakeDb(flagOn({ [ENT('someone')]: { founders: true } }));
    assert.strictEqual((await gate.check(db, 'u1', NOW)).code, 'premium_required');
    assert.deepStrictEqual(db.reads, [FLAG, ENT('u1')]);
});

test('flag on: an empty uid or a uid with a slash is blocked without reading a path', async function () {
    for (const uid of ['', null, undefined, 'a/b']) {
        gate.resetCache();
        const db = fakeDb(flagOn({ [ENT('a')]: { founders: true } }));
        const v = await gate.check(db, uid, NOW);
        assert.strictEqual(v.code, 'premium_required');
        assert.deepStrictEqual(db.reads, [FLAG]);
    }
});

// ---------- fail closed ----------
test('flag on + entitlement read fails: refused, retryable, not "not Premium" and not allowed', async function () {
    gate.resetCache();
    const v = await gate.check(fakeDb(flagOn({ [ENT('u1')]: { founders: true } }), [ENT('u1')]), 'u1', NOW);
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.code, 'premium_check_unavailable');
    assert.strictEqual(v.retryable, true);
});

test('flag read fails: refused, retryable (never treated as flag off)', async function () {
    gate.resetCache();
    const v = await gate.check(fakeDb({ [ENT('u1')]: { founders: true } }, [FLAG]), 'u1', NOW);
    assert.strictEqual(v.ok, false);
    assert.strictEqual(v.code, 'premium_check_unavailable');
    assert.strictEqual(v.retryable, true);
});

test('a failed flag read is not cached; a good read is cached for under 30 seconds only', async function () {
    gate.resetCache();
    const bad = fakeDb({}, [FLAG]);
    assert.strictEqual((await gate.check(bad, 'u1', NOW)).ok, false);
    const good = fakeDb({});
    assert.strictEqual((await gate.check(good, 'u1', NOW + 1)).ok, true);
    assert.strictEqual(good.reads.length, 1);
    await gate.check(good, 'u1', NOW + 29000);
    assert.strictEqual(good.reads.length, 1, 'cached inside 30s');
    await gate.check(good, 'u1', NOW + 31000);
    assert.strictEqual(good.reads.length, 2, 'refreshed after 30s');
    // A flipped flag is picked up after the window.
    good.store.set(FLAG, { enabled: true });
    assert.strictEqual((await gate.check(good, 'u1', NOW + 62000)).code, 'premium_required');
});

test('entitlements are never cached: expiry and revoke take effect on the next claim', async function () {
    gate.resetCache();
    const db = fakeDb(flagOn({ [ENT('u1')]: { subscriptionUntilMs: NOW + 1000 } }));
    assert.strictEqual((await gate.check(db, 'u1', NOW)).ok, true);
    assert.strictEqual((await gate.check(db, 'u1', NOW + 2000)).code, 'premium_required');
    db.store.set(ENT('u1'), { subscriptionUntilMs: NOW + DAY, revoked: true });
    assert.strictEqual((await gate.check(db, 'u1', NOW + 3000)).code, 'premium_required');
});

// ---------- answer shapes ----------
test('responseFor / errorFor carry the code the client turns into the upsell, nothing sensitive', function () {
    const req = { ok: false, code: 'premium_required', reason: 'premium_required', error: gate.MESSAGE, retryable: false, url: '/premium' };
    assert.deepStrictEqual(gate.responseFor(req), { success: false, code: 'premium_required', reason: 'premium_required', error: gate.MESSAGE, url: '/premium' });
    function HttpsError(code, message, details) { const e = new Error(message); e.code = code; e.details = details; return e; }
    const err = gate.errorFor(HttpsError, req);
    assert.strictEqual(err.code, 'failed-precondition');
    assert.strictEqual(err.details.code, 'premium_required');
    assert.strictEqual(err.details.reason, 'premium_required');
    const down = { ok: false, code: 'premium_check_unavailable', reason: 'premium_check_unavailable', error: gate.MESSAGE_UNAVAILABLE, retryable: true };
    assert.deepStrictEqual(gate.responseFor(down), { success: false, code: 'premium_check_unavailable', reason: 'premium_check_unavailable', error: gate.MESSAGE_UNAVAILABLE, retryable: true });
    const derr = gate.errorFor(HttpsError, down);
    assert.strictEqual(derr.code, 'unavailable', 'retryable for the client');
    assert.strictEqual(derr.details.code, 'premium_check_unavailable');
    assert.ok(!/uid|entitlement|doc|config/i.test(gate.MESSAGE + gate.MESSAGE_UNAVAILABLE));
});

test('helper matches the entitlement storage on feat/premium-checkout (collection and fields)', function () {
    assert.strictEqual(gate.ENTITLEMENT_COLLECTION, 'premium_entitlements');
    assert.strictEqual(gate.FLAG_NAME, 'PREMIUM_ONLY_SATS_CLAIMS');
    assert.strictEqual(gate.FLAG_COLLECTION + '/' + gate.FLAG_DOC_ID, FLAG);
    const src = read('functions/src/premiumGate.js');
    ['founders', 'subscriptionUntilMs', 'prepaidUntilMs', 'revoked', 'frozen', 'startsAtMs'].forEach(function (f) {
        assert.ok(src.includes('e.' + f), f);
    });
});

// ---------- server wiring (order: 18+ first, then Premium, then everything else) ----------
test('claimSats: Premium check after the 18+ check, before Turnstile, LNURL and the wallet', function () {
    const src = read('functions/index.js');
    assert.ok(src.includes("const premiumGate = require('./src/premiumGate');"));
    const start = src.indexOf('exports.claimSats = ');
    const body = src.slice(start, src.indexOf('exports.', start + 20));
    const at = body.indexOf('premiumGate.check(db, uid, Date.now())');
    assert.ok(at > 0);
    assert.ok(body.indexOf('preAge18') < at, 'after 18+');
    assert.ok(at < body.indexOf('verifyTurnstile'));
    assert.ok(at < body.indexOf('resolveLnurlInvoice'));
    assert.ok(at < body.indexOf('payInvoice'));
    assert.ok(body.includes('return premiumGate.responseFor(premiumVerdict);'));
});

test('claimCipherWin and claimCipherSats: Premium check after the 18+ precheck, before the wallet', function () {
    const src = read('functions/src/gifting.js');
    assert.ok(src.includes("const premiumGate = require('./premiumGate');"));
    const w = src.indexOf('const claimCipherWin = ');
    const win = src.slice(w, src.indexOf('const listMyCipherWins', w));
    const wAt = win.indexOf('premiumGate.check(db, uid, Date.now())');
    assert.ok(wAt > win.indexOf('age18Precheck(uid)'));
    assert.ok(wAt < win.indexOf('if (!nwcUrl())'));
    assert.ok(wAt < win.indexOf("status: 'paying'"));
    assert.ok(win.includes('throw premiumGate.errorFor(functionsV1.https.HttpsError, premiumVerdict);'));
    const c = src.indexOf('const claimCipherSats = ');
    const sats = src.slice(c, src.indexOf('const adminResolveCipherSatsClaim', c));
    const cAt = sats.indexOf('premiumGate.check(db, uid, Date.now())');
    assert.ok(cAt > sats.indexOf('age18Precheck(uid)'));
    assert.ok(cAt < sats.indexOf('if (!nwcUrl())'));
    assert.ok(cAt < sats.indexOf('t.set(rateRef'));
    assert.ok(cAt < sats.indexOf("phase: 'reserved'"));
    assert.ok(sats.includes('return premiumGate.responseFor(premiumVerdict);'));
});

test('claimFavorBlock: account gate checks Premium after 18+ and before any hold, reservation or payout', function () {
    const fns = read('functions/src/favorBlockClaimsFns.js');
    const core = read('functions/src/favorBlockClaims.js');
    const ageAt = fns.indexOf("require('./age18Sats').assess(u)");
    const premAt = fns.indexOf("require('./premiumGate').check(db, uid, Date.now())");
    assert.ok(ageAt > 0 && premAt > ageAt);
    assert.ok(premAt < fns.indexOf('emailChange.beginPayout'));
    assert.ok(core.includes("refuse('premium_required'"));
    assert.ok(core.indexOf("refuse('premium_required'") < core.indexOf('reserveSpendMsat'));
    assert.ok(/premium_required: 'Sats claims are a Premium perk\./.test(core));
});

test('payout audit: every payInvoice file is wired to the gate; no other file sends sats', function () {
    const files = ['functions/index.js', 'functions/src/gifting.js', 'functions/src/favorBlockClaims.js', 'functions/tctv-drip.js', 'functions/src/tipService.js'];
    const hits = [];
    files.forEach(function (f) {
        const src = read(f);
        let i = -1;
        while ((i = src.indexOf('.payInvoice(', i + 1)) !== -1) hits.push(f);
    });
    assert.deepStrictEqual(hits.sort(), ['functions/index.js', 'functions/src/favorBlockClaims.js', 'functions/src/gifting.js', 'functions/src/gifting.js'].sort());
    assert.ok(read('functions/index.js').includes('premiumGate.check'));
    assert.ok(read('functions/src/gifting.js').split('premiumGate.check').length - 1 === 2);
    assert.ok(read('functions/src/favorBlockClaimsFns.js').includes('premiumGate'));
    // The only wallet client in the other files is read-only (balance and lookups).
    ['functions/src/tipService.js', 'functions/tctv-drip.js'].forEach(function (f) {
        assert.ok(!/payInvoice|payKeysend|sendPayment|makeInvoice/.test(read(f)), f);
    });
});

test('premium gate never touches rules and adds no client-readable data', function () {
    const crypto = require('crypto');
    assert.strictEqual(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'firestore.rules'))).digest('hex'),
        '998d757031fa9215f28e586bca2f31ada99b162e845788a3370cae88c9675fb8');
    assert.ok(/match \/config\/\{docId\} \{[\s\S]{0,400}allow write: if false;/.test(read('firestore.rules')));
});

// ---------- claimFavorBlock account gate (real accountGate) ----------
function favorGateHarness(users, docs) {
    const db = fakeDb(docs);
    const store = db.store;
    const baseCollection = db.collection;
    db.collection = function (c) {
        const col = baseCollection(c);
        const baseDoc = col.doc;
        col.doc = function (id) {
            const d = baseDoc(id);
            const p = c + '/' + id;
            d.set = async function (data, o) { const prev = store.get(p) || {}; store.set(p, o && o.merge ? Object.assign({}, prev, data) : Object.assign({}, data)); };
            d.delete = async function () { store.delete(p); };
            return d;
        };
        col.where = function () { return { limit: function () { return this; }, get: async function () { return { forEach: function () {}, docs: [], empty: true }; } }; };
        return col;
    };
    db.getAll = async function () { return Promise.all(Array.prototype.slice.call(arguments).map(function (r) { return r.get(); })); };
    const authApi = {
        getUser: async function (uid) { if (!users[uid]) { const e = new Error('nf'); e.code = 'auth/user-not-found'; throw e; } return users[uid]; },
        getUserByEmail: async function (email) {
            const hit = Object.keys(users).map(function (k) { return users[k]; }).find(function (u) { return u.email === email; });
            if (!hit) { const e = new Error('nf'); e.code = 'auth/user-not-found'; throw e; }
            return hit;
        },
        revokeRefreshTokens: async function () {},
    };
    function HttpsError(code, msg) { const e = new Error(msg); e.code = code; return e; }
    const onCall = function (fn) { return fn; };
    const functionsV1 = { https: { HttpsError: HttpsError, onCall: onCall }, runWith: function () { return { https: { onCall: onCall } }; } };
    const fns = require(path.join(root, 'functions/src/favorBlockClaimsFns.js')).factory(functionsV1, { db: db, admin: { auth: function () { return authApi; } } });
    return { db: db, gate: fns.accountGate };
}
function authUser(uid, createdMs) {
    return {
        uid: uid, email: uid + '@example.com', emailVerified: true, disabled: false,
        providerData: [{ providerId: 'password', uid: uid + '@example.com' }],
        metadata: { creationTime: new Date(createdMs).toUTCString() },
    };
}
async function withHmacSecret(fn) {
    const prev = process.env.DELETION_HMAC_SECRET;
    process.env.DELETION_HMAC_SECRET = 'unit-deletion-secret-0123456789';
    try { return await fn(); } finally { if (prev === undefined) delete process.env.DELETION_HMAC_SECRET; else process.env.DELETION_HMAC_SECRET = prev; }
}

function favorSetup(flag, ents) {
    const tomb = require(path.join(root, 'functions/src/accountTombstone.js'));
    const now = Date.now();
    const uids = ['prem', 'free', 'old', 'minor'];
    const users = {};
    const docs = {};
    uids.forEach(function (u) {
        users[u] = authUser(u, now - 30 * 86400000);
        docs['users/' + u] = { emailHash: tomb.emailHmac(users[u].email), over18: true, ageConfirmed18: true };
    });
    docs['users/minor'] = Object.assign({}, docs['users/minor'], { over18: false, ageConfirmed18: false, ageUnder18: true, guardianOk: true });
    docs['config/ageGateHeld'] = { uids: [], groups: {} };
    if (flag) docs[FLAG] = { enabled: true };
    Object.keys(ents || {}).forEach(function (u) { docs[ENT(u)] = ents[u]; });
    require(path.join(root, 'functions/src/ageGateHeld')).resetCache();
    gate.resetCache();
    return favorGateHarness(users, docs);
}
const ctxOf = function (uid) { return { auth: { uid: uid, token: { email: uid + '@example.com', email_verified: true } } }; };

test('favor account gate, flag off: a non-Premium adult passes exactly as before', async function () {
    await withHmacSecret(async function () {
        const h = favorSetup(false, {});
        assert.deepStrictEqual(await h.gate('free', ctxOf('free')), { ok: true });
    });
});

test('favor account gate, flag on: Premium passes; not Premium and expired get premium_required', async function () {
    await withHmacSecret(async function () {
        const h = favorSetup(true, { prem: { subscriptionUntilMs: Date.now() + DAY }, old: { subscriptionUntilMs: Date.now() - DAY } });
        assert.deepStrictEqual(await h.gate('prem', ctxOf('prem')), { ok: true });
        const free = await h.gate('free', ctxOf('free'));
        assert.strictEqual(free.ok, false);
        assert.strictEqual(free.code, 'premium_required');
        assert.strictEqual(free.reason, 'premium_required');
        const old = await h.gate('old', ctxOf('old'));
        assert.strictEqual(old.code, 'premium_required');
    });
});

test('favor account gate, flag on: an under-18 player gets the age answer, never the Premium upsell', async function () {
    await withHmacSecret(async function () {
        const h = favorSetup(true, {});
        const minor = await h.gate('minor', ctxOf('minor'));
        assert.strictEqual(minor.code, 'age_18_required');
        assert.strictEqual(minor.reason, 'under18');
        assert.ok(!h.db.reads.includes(FLAG), 'Premium is not even read for them');
    });
});

test('favor account gate, flag on: entitlement or flag read failure is retryable unavailable', async function () {
    await withHmacSecret(async function () {
        const h = favorSetup(true, { prem: { founders: true } });
        const orig = h.db.collection;
        h.db.collection = function (c) {
            const col = orig(c);
            const d = col.doc;
            col.doc = function (id) {
                if (c === 'premium_entitlements') return { get: async function () { throw new Error('boom'); } };
                return d(id);
            };
            return col;
        };
        assert.deepStrictEqual(await h.gate('prem', ctxOf('prem')), { ok: false, code: 'unavailable' });
        gate.resetCache();
        const h2 = favorSetup(true, { prem: { founders: true } });
        const orig2 = h2.db.collection;
        h2.db.collection = function (c) {
            const col = orig2(c);
            const d = col.doc;
            col.doc = function (id) {
                if (c === 'config' && id === 'premiumOnlySatsClaims') return { get: async function () { throw new Error('boom'); } };
                return d(id);
            };
            return col;
        };
        assert.deepStrictEqual(await h2.gate('prem', ctxOf('prem')), { ok: false, code: 'unavailable' });
    });
});

// ---------- client ----------
function el(tag) {
    const e = {
        tagName: String(tag).toUpperCase(), id: '', children: [], attributes: {}, textContent: '', innerHTML: '', parentNode: null,
        setAttribute: function (k, v) { e.attributes[k] = v; },
        getAttribute: function (k) { return e.attributes[k]; },
        addEventListener: function (type, fn) { e._events = e._events || {}; (e._events[type] = e._events[type] || []).push(fn); },
        appendChild: function (c) { e.children.push(c); c.parentNode = e; return c; },
        removeChild: function (c) { const i = e.children.indexOf(c); if (i >= 0) e.children.splice(i, 1); c.parentNode = null; },
        querySelector: function () { return null; },
        focus: function () {},
        click: function () { ((e._events && e._events.click) || []).forEach(function (fn) { fn({ target: e }); }); },
    };
    Object.defineProperty(e, 'style', { value: { cssText: '' }, writable: true, configurable: true });
    return e;
}
function bootClient() {
    const bodyKids = [];
    const toasts = [];
    const keys = [];
    const document = {
        readyState: 'complete',
        body: {
            appendChild: function (n) { n.parentNode = document.body; bodyKids.push(n); return n; },
            removeChild: function (n) { const i = bodyKids.indexOf(n); if (i >= 0) bodyKids.splice(i, 1); n.parentNode = null; },
        },
        addEventListener: function (type, fn) { if (type === 'keydown') keys.push(fn); },
        removeEventListener: function (type, fn) { const i = keys.indexOf(fn); if (i >= 0) keys.splice(i, 1); },
        createElement: el,
        getElementById: function (id) {
            function find(n) {
                if (!n) return null;
                if (n.id === id) return n;
                for (let i = 0; i < (n.children || []).length; i++) { const hit = find(n.children[i]); if (hit) return hit; }
                return null;
            }
            for (let i = 0; i < bodyKids.length; i++) { const hit = find(bodyKids[i]); if (hit) return hit; }
            return null;
        },
    };
    const store = {};
    const sandbox = {
        console: console,
        setTimeout: function (fn) { return setTimeout(fn, 0); },
        clearTimeout: clearTimeout,
        setInterval: function () { return 0; },
        clearInterval: function () {},
        document: document,
        sessionStorage: {
            getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
            setItem: function (k, v) { store[k] = String(v); },
            removeItem: function (k) { delete store[k]; },
        },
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
    sandbox._keys = keys;
    sandbox._bodyKids = bodyKids;
    return sandbox;
}
const upsellOf = function (env) { return env.document.getElementById('premiumSatsOverlay'); };
function findTag(n, tag) {
    if (!n) return null;
    if (n.tagName === tag) return n;
    for (let i = 0; i < n.children.length; i++) { const hit = findTag(n.children[i], tag); if (hit) return hit; }
    return null;
}

test('client: a returned premium_required body shows the upsell and is reported as handled', function () {
    const env = bootClient();
    assert.strictEqual(env.bqSatsPremiumHandle({ success: false, code: 'premium_required', reason: 'premium_required', error: 'x' }), true);
    const o = upsellOf(env);
    assert.ok(o);
    assert.strictEqual(o.attributes.role, 'dialog');
    const link = findTag(o, 'A');
    assert.strictEqual(link.attributes.href, '/premium');
    assert.ok(/Premium/.test(link.textContent));
    assert.ok(findTag(o, 'BUTTON'), 'has a Not now button');
    assert.strictEqual(env._toasts.length, 0, 'no error toast');
});

test('client: a thrown HttpsError (details.code, or data.code) shows the upsell too', function () {
    const a = bootClient();
    assert.strictEqual(a.bqSatsPremiumHandle({ code: 'functions/failed-precondition', message: 'm', details: { code: 'premium_required', reason: 'premium_required' } }), true);
    assert.ok(upsellOf(a));
    const b = bootClient();
    assert.strictEqual(b.bqSatsPremiumHandle({ data: { code: 'premium_required' } }), true);
    assert.ok(upsellOf(b));
});

test('client: other answers (age, retryable check failure, caps, junk) are not handled and show nothing', function () {
    const env = bootClient();
    [null, undefined, 'premium_required', 5, {}, { code: 'age_18_required' }, { code: 'premium_check_unavailable' },
        { details: { code: 'age_18_required' } }, { success: true }, { code: 'payment_failed' }].forEach(function (x) {
        assert.strictEqual(env.bqSatsPremiumHandle(x), false);
        assert.strictEqual(env.bqIsPremiumRequired(x), false);
    });
    assert.strictEqual(upsellOf(env), null);
});

test('client: the upsell opens once, closes with Not now or Escape, and can open again', function () {
    const env = bootClient();
    env.bqSatsPremiumHandle({ code: 'premium_required' });
    env.bqSatsPremiumHandle({ code: 'premium_required' });
    assert.strictEqual(env._bodyKids.length, 1, 'one overlay only');
    const o = upsellOf(env);
    findTag(o, 'BUTTON').click();
    assert.strictEqual(upsellOf(env), null);
    env.bqSatsPremiumHandle({ code: 'premium_required' });
    assert.ok(upsellOf(env));
    env._keys.slice().forEach(function (fn) { fn({ key: 'Escape', stopPropagation: function () {} }); });
    assert.strictEqual(upsellOf(env), null);
    assert.strictEqual(env._keys.length, 0, 'key listener removed');
});

test('client: the Premium helper and the age helper stay separate (age answer is never an upsell)', function () {
    const env = bootClient();
    assert.strictEqual(env.bqIsAge18Required({ code: 'age_18_required' }), true);
    assert.strictEqual(env.bqIsPremiumRequired({ code: 'age_18_required' }), false);
    assert.strictEqual(env.bqIsAge18Required({ code: 'premium_required' }), false);
});

test('client wiring: all four sats call sites show the upsell instead of an error', function () {
    const ranking = read('ranking.js');
    const quests = read('quests.js');
    const gifting = read('gifting.js');
    // claimCipherSats (returned body and thrown error)
    assert.ok(/window\.claimCipherSats = async function\(\) \{[\s\S]*?bqSatsPremiumHandle\(d\)[\s\S]*?bqSatsPremiumHandle\(e\)/.test(ranking));
    // claimSats (returned body and thrown error), also closing the claim sheet
    assert.ok(ranking.includes('bqSatsPremiumHandle(result.data)'));
    assert.ok(/bqSatsPremiumHandle\(e\)\) \{\s*var _pmEl2 = document\.getElementById\('satsClaimOverlay'\)/.test(ranking));
    // claimFavorBlock
    assert.ok(/function _sfDoClaim\([^)]*\) \{[\s\S]*?bqSatsPremiumHandle\(d\)/.test(quests));
    // claimCipherWin (returned body and thrown error)
    assert.ok(/window\.showCipherClaim = function\(win\) \{[\s\S]*?bqSatsPremiumHandle\(d\)[\s\S]*?bqSatsPremiumHandle\(e\)/.test(gifting));
    // Exactly the call sites of the four callables, no more, no fewer.
    assert.strictEqual(ranking.split('bqSatsPremiumHandle(').length - 1, 4);
    assert.strictEqual(quests.split('bqSatsPremiumHandle(').length - 1, 1);
    assert.strictEqual(gifting.split('bqSatsPremiumHandle(').length - 1, 2);
});

test('client: the four callables are only called from the wired call sites', function () {
    const hits = [];
    fs.readdirSync(root).filter(function (f) { return /\.js$/.test(f) && !/^bundle|\.min\.js$/.test(f); }).forEach(function (f) {
        const src = read(f);
        ['claimSats', 'claimFavorBlock', 'claimCipherWin', 'claimCipherSats'].forEach(function (n) {
            const re = new RegExp("httpsCallable\\('" + n + "'\\)|_callCF\\('" + n + "'", 'g');
            const m = src.match(re);
            if (m) hits.push(f + ':' + n + ':' + m.length);
        });
    });
    assert.deepStrictEqual(hits.sort(), [
        'gifting.js:claimCipherWin:1',
        'quests.js:claimFavorBlock:1',
        'ranking.js:claimCipherSats:1',
        'ranking.js:claimSats:1',
    ]);
});

test('service worker is v2753 and the changed files carry the new cache buster', function () {
    const html = read('index.html');
    assert.strictEqual(html, read('404.html'));
    assert.ok(read('sw.js').includes("const CACHE_NAME = 'btc-archive-v2753'"));
    assert.ok(html.includes('src="/age-confirm.js?v=20261202_v2753"'));
    assert.ok(html.includes('src="/ranking.js?v=20261202_v2753"'));
    assert.ok(html.includes("'quests.js?v=20261202_v2753'"));
    assert.ok(html.includes("'gifting.js?v=20261202_v2753'"));
    assert.ok(read('patch-notes.html').includes('data-sw-cache="v2753"'));
});

(async function main() {
    for (const t of queue) {
        try { await t.fn(); passed++; console.log('  ok  ' + t.name); }
        catch (e) { failed++; console.log('  FAIL ' + t.name + ': ' + (e && e.stack ? e.stack : e)); }
    }
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
