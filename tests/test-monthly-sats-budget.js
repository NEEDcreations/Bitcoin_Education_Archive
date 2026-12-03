// Hard monthly sats budget (100,000 sats per ET month) and the claimable-XP
// backfill. Dry run only: nothing here touches live data.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const budget = require('../functions/src/monthlySatsBudget');
const alerts = require('../functions/src/payoutAlerts');
const { releaseFailedClaim } = require('../functions/src/faucetRelease');
const guard = require('../functions/src/faucetGuard');
const backfill = require('../functions/scripts/backfill_claimable_xp');
const { makeAdmin, makeDb } = require('./helpers-fake-firestore');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push({ name: name, fn: fn }); }

const NOW = Date.UTC(2026, 11, 10, 15, 0); // Dec 10 2026, 10 AM ET
const MONTH = '2026-12';

// A faucet-style reserve, the same steps claimSats takes in its transaction.
async function reserve(fake, amount, other, seed) {
    const pre = { monthKey: MONTH, seedSats: seed == null ? null : seed, otherSats: other || 0 };
    return fake.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake.db, MONTH));
        const d = budget.reserveIn(t, fake.db, pre, snap, amount);
        if (d.ok) d.write();
        return d;
    });
}
function committed(fake) { return (fake.db.store['payout_budget_monthly/' + MONTH] || {}).committedSats; }

test('the cap is the 100,000 sats monthly budget', function () {
    assert.strictEqual(budget.CAP_SATS, 100000);
    assert.strictEqual(budget.CAP_SATS, alerts.MONTHLY_BUDGET_SATS);
    assert.strictEqual(budget.monthKeyOf(Date.UTC(2026, 11, 1, 4, 30)), '2026-11', 'ET month: 11:30 PM Nov 30 is still November');
    assert.strictEqual(budget.monthKeyOf(Date.UTC(2026, 11, 1, 5, 30)), '2026-12');
});

test('plan: exactly 100,000 fits, one sat more is refused with a friendly message', function () {
    assert.strictEqual(budget.plan(99800, 200, 0).ok, true);
    assert.strictEqual(budget.plan(99800, 200, 0).committed, 100000);
    const over = budget.plan(99801, 200, 0);
    assert.strictEqual(over.ok, false);
    assert.strictEqual(over.error, budget.CAP_MESSAGE);
    assert.strictEqual(over.remaining, 199, 'leftover room is reported, not silently paid');
    assert.ok(/used up/.test(budget.CAP_MESSAGE) && /enough left/.test(budget.CAP_MESSAGE) && /XP is safe/.test(budget.CAP_MESSAGE));
    assert.ok(!/error|exception|transaction/i.test(budget.CAP_MESSAGE));
    assert.strictEqual(budget.plan(0, 0, 0).ok, false, 'a zero claim is not a reserve');
});

test('plan: cipher and faction sats paid outside the counter use up room too', function () {
    assert.strictEqual(budget.plan(90000, 200, 9800).ok, true);
    assert.strictEqual(budget.plan(90000, 200, 9801).ok, false);
});

test('release gives sats back and never goes below zero', function () {
    assert.strictEqual(budget.release(1000, 200), 800);
    assert.strictEqual(budget.release(100, 200), 0);
    assert.strictEqual(budget.release(undefined, 5), 0);
});

test('reserve counts before paying: a full month refuses the next claim and the counter does not move', async function () {
    const fake = makeDb();
    for (let i = 0; i < 500; i++) assert.ok((await reserve(fake, 200)).ok, 'claim ' + i);
    assert.strictEqual(committed(fake), 100000);
    const next = await reserve(fake, 100);
    assert.strictEqual(next.ok, false);
    assert.strictEqual(next.error, budget.CAP_MESSAGE);
    assert.strictEqual(committed(fake), 100000);
});

test('races: 30 simultaneous 200-sat claims against 1,000 sats of room let exactly 5 through', async function () {
    const fake = makeDb({ ['payout_budget_monthly/' + MONTH]: { committedSats: 99000 } });
    const results = await Promise.all(Array.from({ length: 30 }, function () { return reserve(fake, 200); }));
    assert.strictEqual(results.filter(function (r) { return r.ok; }).length, 5);
    assert.strictEqual(committed(fake), 100000);
});

test('a missing month doc is seeded from the ledger, so a mid-month start does not begin at zero', async function () {
    const fake = makeDb();
    const first = await reserve(fake, 200, 0, 99900);
    assert.strictEqual(first.ok, false, '99,900 already spent this month');
    const ok = await reserve(fake, 100, 0, 99900);
    assert.strictEqual(ok.ok, true);
    assert.strictEqual(committed(fake), 100000);
    assert.strictEqual(fake.db.store['payout_budget_monthly/' + MONTH].seededSats, 99900);
    // Once the doc exists the seed is ignored.
    const again = await reserve(fake, 1, 0, 0);
    assert.strictEqual(again.ok, false);
});

test('monthToDate: counts faucet and regular Favor payouts, leaves out catch-up, failed claims, other months and cipher mirrors', async function () {
    const inDec = NOW - 3600000;
    const inNov = Date.UTC(2026, 10, 20);
    const rows = {
        faucet_invoices: [
            { id: 'a', data: { status: 'used', amount: 200, tsMs: inDec } },
            { id: 'b', data: { status: 'pending', amount: 150, tsMs: inDec } },
            { id: 'c', data: { status: 'unknown', amount: 100, tsMs: inDec } },
            { id: 'd', data: { status: 'failed', amount: 200, tsMs: inDec } },
            { id: 'e', data: { status: 'used', amount: 200, tsMs: inNov } },
            { id: 'cipher_x', data: { status: 'used', amount: 500, tsMs: inDec } },
            { id: 'f', data: { status: 'used', amount: 500, winId: 'w1', tsMs: inDec } },
        ],
        sf_block_payouts: [
            { id: 'p1', data: { amount: 4200, budget: 'month', paidAtMs: inDec } },
            { id: 'p2', data: { amount: 4200, budget: 'catchUp', paidAtMs: inDec } },
            { id: 'p3', data: { amount: 4200, budget: 'month', paidAtMs: inNov } },
            { id: 'p4', data: { amount: 4200, epoch: 3, paidAtMs: inDec } }, // catch-up, no budget field
        ],
        sf_block_claims: [
            { id: 'paying-month', data: { amount: 4200, status: 'paying', budget: 'month', payingAtMs: inDec } },
            { id: 'paying-catchup', data: { amount: 4200, status: 'paying', epoch: 2, payingAtMs: inDec } },
            { id: 'unknown-month', data: { amount: 2100, status: 'unknown', budget: 'month', payingAtMs: inDec } },
            { id: 'paid-claim', data: { amount: 4200, status: 'paid', budget: 'month', paidAtMs: inDec } }, // counted via payouts, not here
        ],
        cipher_sats_payouts: [
            { id: 'c1', data: { status: 'paid', amount: 1000, paidAtMs: inDec } },
            { id: 'c2', data: { status: 'restored', amount: 1000, paidAtMs: inDec } },
            { id: 'c3', data: { status: 'reserved', amount: 200, createdAt: new Date(inDec) } },
            { id: 'c4', data: { status: 'paying', amount: 150, payingAtMs: inDec } },
        ],
        cipher_wins: [
            { id: 'w1', data: { status: 'paid', amount: 500, paidAtMs: inDec } },
            { id: 'w2', data: { status: 'unknown', amount: 100, payingAtMs: inDec } },
            { id: 'w3', data: { status: 'held_budget', amount: 8000, payingAtMs: inDec } },
            { id: 'w4', data: { status: 'claimable', amount: 500, payingAtMs: inDec } },
        ],
    };
    const mtd = await budget.monthToDate({}, NOW, async function (db, name) { return rows[name] || []; });
    assert.strictEqual(mtd.monthKey, MONTH);
    assert.strictEqual(mtd.seedSats, 200 + 150 + 100 + 4200 + 4200 + 2100, 'faucet + regular payout + in-flight Favor; catch-up and pre-budget epoch 3 excluded');
    assert.strictEqual(mtd.otherSats, 1000 + 200 + 150 + 500 + 100, 'paid and in-flight cipher; held_budget and claimable left out');
});

test('a failed claim gives the month reservation back (faucet release), once', async function () {
    const fake = makeDb({
        ['payout_budget_monthly/' + MONTH]: { committedSats: 1200 },
        'users/u1': { pointsClaimed: 2000, satsWithdrawn: 200, _pendingClaim: true },
        'faucet_ledger/u1': { satsWithdrawn: 200, claimCount: 1 },
        'faucet_invoices/i1': { uid: 'u1', amount: 200, status: 'pending', etDay: '2026-12-10', budgetMonth: MONTH, address: 'a@b.example' },
    });
    const info = { uid: 'u1', amount: 200, address: 'a@b.example', invoiceRef: fake.ref('faucet_invoices/i1'), userRef: fake.ref('users/u1') };
    const rateRef = fake.ref('faucet_ln_ratelimit/x');
    const deps = { db: fake.db, admin: makeAdmin(), pointsPerSat: 10, supportError: guard.supportError };
    await releaseFailedClaim(deps, info, '2026-12-10', rateRef, 'ours');
    assert.strictEqual(committed(fake), 1000);
    await releaseFailedClaim(deps, info, '2026-12-10', rateRef, 'ours');
    assert.strictEqual(committed(fake), 1000, 'a second release does nothing');
});

test('claimSats wiring: ledger read first (fails closed), reserve before the invoice write, friendly code', function () {
    const src = read('functions/index.js');
    const pre = src.indexOf('monthlyBudget.prepare(db, Date.now())');
    const tx = src.indexOf('monthlyBudget.reserveIn(t, db, budgetPre, budgetDoc, amount)');
    const write = src.indexOf('budgetPlan.write()');
    const invoice = src.indexOf("budgetMonth: budgetPre.monthKey", write);
    const pay = src.indexOf('nwc.payInvoice({ invoice: invoice })');
    assert.ok(pre > 0 && tx > pre && write > tx && invoice > write && pay > invoice, 'order: prepare, check, write, invoice record, pay');
    assert.ok(/Sats claims are paused for a moment/.test(src.slice(pre, pre + 400)), 'unreadable ledger refuses the claim');
    assert.ok(src.includes('monthlyBudget.CAP_CODE'));
});

test('Favor wiring: regular claims reserve in the shared budget, catch-up never does, both release paths give it back', function () {
    const src = read('functions/src/favorBlockClaims.js');
    assert.ok(/if \(!catchUp\) \{\s*try \{ budgetPre = await monthlyBudget\.prepare/.test(src), 'prepare only for non-catch-up');
    assert.ok(/budgetPre \? monthlyBudget\.reserveIn/.test(src));
    assert.strictEqual((src.match(/monthlyBudget\.releaseIn/g) || []).length, 2, 'claim release and admin release');
    assert.ok(/monthly_budget:/.test(src));
});

test('unverified awardPoints grants no longer write unclaimableXp; the unverified flag and pool stay', function () {
    const idx = read('functions/index.js');
    const acts = read('functions/src/awardActions.js');
    assert.ok(!/userUpdate\.unclaimableXp/.test(idx));
    assert.ok(!/user\.unclaimableXp\s*=/.test(acts));
    assert.ok(/unverified: true/.test(acts) && /daily\.unverified = usedU \+ awardedU/.test(acts));
    assert.ok(/UNVERIFIED_DAILY_CAP\s*=\s*100/.test(read('functions/src/awardEvidence.js')));
});

test('guest linking is unchanged: post-cutoff guest XP stays locked', function () {
    const src = read('functions/src/onboardingApi.js');
    assert.ok(/unclaimableXp: beforeCutoff \? 0 : xp,/.test(src));
    assert.ok(/guestUnclaimableXp: beforeCutoff \? 0 : xp,/.test(src));
});

// ---- backfill ----
test('backfill planUser: new unclaimableXp is guestUnclaimableXp or 0, and only ever goes down', function () {
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 120 }), { current: 120, next: 0, unlocked: 120, skipped: false });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 400, guestUnclaimableXp: 300 }), { current: 400, next: 300, unlocked: 100, skipped: false });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 300, guestUnclaimableXp: 300 }), { current: 300, next: 300, unlocked: 0, skipped: false });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 50, guestUnclaimableXp: 300 }), { current: 50, next: 50, unlocked: 0, skipped: false }, 'never raised');
    assert.deepStrictEqual(backfill.planUser({}), { current: 0, next: 0, unlocked: 0, skipped: false });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: -5, guestUnclaimableXp: 'x' }), { current: 0, next: 0, unlocked: 0, skipped: false });
});

test('backfill summary: counts, XP unlocked and sats (XP / 10), with no ids', function () {
    const s = backfill.summarize([
        backfill.planUser({ unclaimableXp: 100 }),
        backfill.planUser({ unclaimableXp: 95 }),
        backfill.planUser({ unclaimableXp: 300, guestUnclaimableXp: 300 }),
        backfill.planUser({}),
    ]);
    assert.strictEqual(s.usersScanned, 4);
    assert.strictEqual(s.usersWithLockedXp, 3);
    assert.strictEqual(s.usersChanged, 2);
    assert.strictEqual(s.usersKeepingGuestLock, 1);
    assert.strictEqual(s.totalXpUnlocked, 195);
    assert.strictEqual(s.satsEquivalent, 19);
    assert.strictEqual(s.satsEquivalentPerUser, 10 + 9);
    assert.strictEqual(s.usersSkipped, 0);
    assert.strictEqual(s.totalXpSkipped, 0);
    assert.strictEqual(s.maxUnlockedXp, 100);
    assert.strictEqual(s.maxUnlockedSats, 10);
    assert.strictEqual(s.usersOver200Sats, 0);
    const big = backfill.summarize([
        backfill.planUser({ unclaimableXp: 2500 }),
        backfill.planUser({ unclaimableXp: 2010 }),
        backfill.planUser({ unclaimableXp: 2000 }),
    ]);
    assert.strictEqual(big.maxUnlockedXp, 2500);
    assert.strictEqual(big.maxUnlockedSats, 250);
    assert.strictEqual(big.usersOver200Sats, 2, '2000 XP is exactly 200 sats, not over');
    assert.ok(!/uid|id/i.test(Object.keys(s).join(',').replace(/usersWith|users/gi, '')));
});

// A tiny users collection with the paging calls the script uses.
function fakeUsers(users, log, hooks) {
    const ids = Object.keys(users).sort();
    const h = hooks || {};
    let batchN = 0;
    return {
        collection: function (name) {
            if (name === 'faucet_ledger') {
                return {
                    doc: function (id) {
                        return {
                            get: async function () {
                                const d = h.ledger && h.ledger[id];
                                return { id: id, exists: !!d, data: function () { return d || {}; } };
                            },
                        };
                    },
                };
            }
            return {
                orderBy: function () {
                    let after = null; let lim = 500;
                    const q = {
                        limit: function (n) { lim = n; return q; },
                        select: function () { return q; },
                        startAfter: function (d) { after = d.id; return q; },
                        get: async function () {
                            const page = ids.filter(function (id) { return after == null || id > after; }).slice(0, lim);
                            const docs = page.map(function (id) {
                                return { id: id, updateTime: 't1', data: function () { return users[id]; },
                                    ref: { id: id, update: async function (p, pre) {
                                        if (h.failUpdate && h.failUpdate[id]) throw h.failUpdate[id];
                                        log.push(['update', id, p, pre]);
                                        users[id] = Object.assign({}, users[id], p);
                                    } } };
                            });
                            return { docs: docs, empty: !docs.length, size: docs.length };
                        },
                    };
                    return q;
                },
                doc: function () { throw new Error('unexpected'); },
            };
        },
        batch: function () {
            const ops = [];
            return {
                update: function (ref, p, pre) { ops.push([ref, p, pre]); },
                commit: async function () {
                    batchN++;
                    if (h.failBatch) {
                        const err = h.failBatch(batchN, ops);
                        if (err) throw (err === true ? new Error('batch failed') : err);
                    }
                    ops.forEach(function (o) {
                        log.push(['batch', o[1], o[2]]);
                        if (o[0] && o[0].id) users[o[0].id] = Object.assign({}, users[o[0].id], o[1]);
                    });
                },
            };
        },
    };
}
const FP = { documentId: function () { return '__name__'; } };

test('backfill dry run writes nothing and reports counts only', async function () {
    const users = { u1: { unclaimableXp: 100 }, u2: { unclaimableXp: 500, guestUnclaimableXp: 200 }, u3: {} };
    const log = [];
    const out = await backfill.run(fakeUsers(users, log), { apply: false, FieldPath: FP });
    assert.strictEqual(log.length, 0, 'no writes in a dry run');
    assert.strictEqual(out.summary.totalXpUnlocked, 100 + 300);
    assert.strictEqual(out.summary.satsEquivalent, 40);
    assert.strictEqual(out.summary.usersChanged, 2);
    assert.strictEqual(users.u1.unclaimableXp, 100, 'data untouched');
    assert.ok(!/u1|u2|u3/.test(JSON.stringify(out.summary)));
    assert.strictEqual(out.rollback.length, 0);
});

test('backfill apply (fake data only) lowers unclaimableXp, guards each write, and keeps a rollback list', async function () {
    const users = { u1: { unclaimableXp: 100 }, u2: { unclaimableXp: 500, guestUnclaimableXp: 200 }, u3: {} };
    const log = [];
    const out = await backfill.run(fakeUsers(users, log), { apply: true, FieldPath: FP });
    assert.strictEqual(out.applied, 2);
    assert.deepStrictEqual(log.map(function (l) { return l[1]; }), [{ unclaimableXp: 0 }, { unclaimableXp: 200 }]);
    assert.ok(log.every(function (l) { return l[2] && l[2].lastUpdateTime === 't1'; }), 'each write carries the lastUpdateTime guard');
    assert.deepStrictEqual(out.rollback, [{ uid: 'u1', previous: 100, next: 0 }, { uid: 'u2', previous: 500, next: 200 }]);
});

test('backfill script refuses --apply without --confirm-phil-ok and never touches points', function () {
    const src = read('functions/scripts/backfill_claimable_xp.js');
    assert.ok(/Refusing --apply without --confirm-phil-ok/.test(src));
    assert.ok(!/points\s*:/.test(src.replace(/\/\*[\s\S]*?\*\//, '')), 'no points write');
    assert.strictEqual(backfill.parseArgs([]).apply, false);
    assert.strictEqual(backfill.parseArgs(['--apply']).confirm, false);
});


function listCol(handlers) {
    return {
        collection: function (name) {
            if (name === budget.COLLECTION) {
                return { doc: function () { return { get: async function () { return { exists: false, data: function () { return undefined; } }; } }; } };
            }
            const h = handlers[name] || {};
            return {
                where: function (field) {
                    return {
                        get: async function () {
                            if (typeof h[field] === 'function') return h[field]();
                            if (h[field] && h[field].then) return h[field];
                            const err = h[field];
                            if (err) throw err;
                            const e = new Error('missing index for ' + field);
                            e.code = 9;
                            throw e;
                        },
                    };
                },
                get: async function () {
                    if (typeof h.all === 'function') return h.all();
                    return { docs: [] };
                },
            };
        },
    };
}

test('M1: a real query error fails closed even when another field already resolved', async function () {
    const down = new Error('unavailable');
    down.code = 14;
    const db = listCol({
        faucet_invoices: {
            paidAtMs: async function () { return { docs: [{ id: 'a', data: function () { return { status: 'used', amount: 200, paidAtMs: NOW }; } }] }; },
            ts: Promise.reject(down),
        },
    });
    await assert.rejects(function () { return budget.listCollectionWindowed(db, 'faucet_invoices', NOW - 86400000); }, function (e) { return e && e.code === 14; });
    await assert.rejects(function () { return budget.prepare(db, NOW); }, function (e) { return e && e.code === 14; });
});

test('M1: a missing-index error on every field falls back to a full get, and isMissingIndex is tight', async function () {
    const miss = new Error('FAILED_PRECONDITION: no index');
    miss.code = 9;
    let full = 0;
    const db = listCol({
        faucet_invoices: {
            paidAtMs: miss, tsMs: miss, payingAtMs: miss, ts: miss, paidAt: miss, payingAt: miss,
            all: async function () { full++; return { docs: [{ id: 'z', data: function () { return { status: 'used', amount: 50, tsMs: NOW }; } }] }; },
        },
    });
    const rows = await budget.listCollectionWindowed(db, 'faucet_invoices', NOW - 86400000);
    assert.strictEqual(full, 1);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].id, 'z');
    assert.strictEqual(budget.isMissingIndex({ code: 9 }), true);
    assert.strictEqual(budget.isMissingIndex({ code: 14 }), false);
    assert.strictEqual(budget.isMissingIndex({ message: 'timeout' }), false);
});

test('M4: once the month doc exists, prepare does not re-read the ledger', async function () {
    const fake = makeDb();
    let lists = 0;
    function listFn() { lists++; return []; }
    const first = await budget.prepare(fake.db, NOW, listFn);
    assert.strictEqual(first.seedSats, 0);
    assert.ok(lists >= 1, 'a missing month doc seeds from the ledger');
    const seeded = lists;
    await reserve(fake, 200, first.otherSats, first.seedSats);
    assert.ok(fake.db.store['payout_budget_monthly/' + MONTH]);
    lists = 0;
    const again = await budget.prepare(fake.db, NOW, listFn);
    assert.strictEqual(lists, 0, 'no ledger read after seed');
    assert.strictEqual(again.seedSats, null);
    assert.strictEqual(again.otherSats, 0);
    // Cipher paid at seed is stored on the doc and reused, still without a ledger read.
    const fake2 = makeDb();
    const pre = { monthKey: MONTH, seedSats: 1000, otherSats: 500 };
    await fake2.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake2.db, MONTH));
        const d = budget.reserveIn(t, fake2.db, pre, snap, 200);
        assert.ok(d.ok);
        d.write();
    });
    assert.strictEqual(fake2.db.store['payout_budget_monthly/' + MONTH].otherSats, 500);
    assert.strictEqual(fake2.db.store['payout_budget_monthly/' + MONTH].seededSats, 1000);
    lists = 0;
    const reused = await budget.prepare(fake2.db, NOW, listFn);
    assert.strictEqual(lists, 0);
    assert.strictEqual(reused.otherSats, 500);
});

test('backfill apply writes the rollback file incrementally and omits skipped docs (M3, L5)', async function () {
    const users = {
        u1: { unclaimableXp: 100 },
        u2: { unclaimableXp: 200 },
        u3: { unclaimableXp: 300 },
        u4: { unclaimableXp: 400 },
    };
    const log = [];
    const skipErr = new Error('the document was modified, lastUpdateTime mismatch');
    skipErr.code = 9;
    const netErr = new Error('UNAVAILABLE');
    netErr.code = 14;
    const hooks = {
        failBatch: function (n) { return n === 2 ? new Error('batch exploded') : false; },
        failUpdate: { u4: skipErr, u3: null },
    };
    // u3 should succeed on retry; override after defining — failUpdate.u3 unset means success
    delete hooks.failUpdate.u3;
    const dir = fs.mkdtempSync(path.join(os.tmpdir ? os.tmpdir() : require('os').tmpdir(), 'bq-rollback-'));
    const file = path.join(dir, 'rollback.jsonl');
    const out = await backfill.run(fakeUsers(users, log, hooks), {
        apply: true, FieldPath: FP, pageSize: 2, rollbackPath: file,
    });
    assert.strictEqual(out.applied, 3, 'u1 u2 from page 1, u3 retried');
    assert.strictEqual(out.skippedChanged, 1, 'u4 precondition');
    assert.strictEqual(out.errors, 0);
    assert.ok(fs.existsSync(file), 'file exists after a later page fails');
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map(function (l) { return JSON.parse(l); });
    const ids = lines.map(function (r) { return r.uid; });
    assert.deepStrictEqual(ids, ['u1', 'u2', 'u3']);
    assert.ok(ids.indexOf('u4') === -1, 'skipped docs are not in the file');
    assert.deepStrictEqual(out.rollback.map(function (r) { return r.uid; }), ['u1', 'u2', 'u3']);
    fs.rmSync(dir, { recursive: true, force: true });
});

test('backfill counts non-precondition write failures as errors, not as changed-since-scan', async function () {
    const users = { u1: { unclaimableXp: 100 }, u2: { unclaimableXp: 200 } };
    const log = [];
    const netErr = new Error('UNAVAILABLE');
    netErr.code = 14;
    const hooks = {
        failBatch: function () { return new Error('batch exploded'); },
        failUpdate: { u1: netErr },
    };
    const out = await backfill.run(fakeUsers(users, log, hooks), { apply: true, FieldPath: FP, pageSize: 10 });
    assert.strictEqual(out.errors, 1);
    assert.strictEqual(out.skippedChanged, 0);
    assert.strictEqual(out.applied, 1);
    assert.strictEqual(out.rollback.length, 1);
    assert.strictEqual(out.rollback[0].uid, 'u2');
    assert.strictEqual(backfill.isPreconditionError({ code: 9 }), true);
    assert.strictEqual(backfill.isPreconditionError(netErr), false);
});



test('backfill isHeldOrFlagged: each skip field, including ledger banned and an active satsHold', function () {
    const now = Date.UTC(2026, 11, 3, 23, 0);
    assert.strictEqual(backfill.isHeldOrFlagged({ unclaimableXp: 100 }, {}, now), false);
    assert.strictEqual(backfill.isHeldOrFlagged({ satsDisabled: true }, {}, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({}, { banned: true }, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({ banned: true }, {}, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({ satsHold: now + 60000 }, {}, now), true, 'active hold');
    assert.strictEqual(backfill.isHeldOrFlagged({ satsHold: now - 60000 }, {}, now), false, 'expired hold');
    assert.strictEqual(backfill.isHeldOrFlagged({ withdrawalsDisabled: true }, {}, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({ withdrawals_disabled: true }, {}, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({ ban_reason: 'cluster' }, {}, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({}, { ban_reason: 'ledger' }, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({ flagged: true }, {}, now), true);
    assert.strictEqual(backfill.isHeldOrFlagged({ satsDisabled: false, flagged: false }, {}, now), false);
    assert.strictEqual(backfill.planUser({ unclaimableXp: 500, satsDisabled: true }, null, now).skipped, true);
    assert.strictEqual(backfill.planUser({ unclaimableXp: 500, satsDisabled: true }, null, now).unlocked, 500);
    assert.strictEqual(backfill.planUser({ unclaimableXp: 0, satsDisabled: true }, null, now).skipped, false, 'nothing to skip');
});

test('backfill summary: skipped held accounts are not in usersChanged or unlocked totals', function () {
    const now = Date.UTC(2026, 11, 3, 23, 0);
    const s = backfill.summarize([
        backfill.planUser({ unclaimableXp: 1000 }),
        backfill.planUser({ unclaimableXp: 2124, satsDisabled: true }, null, now),
        backfill.planUser({ unclaimableXp: 50 }),
        backfill.planUser({}),
    ]);
    assert.strictEqual(s.usersScanned, 4);
    assert.strictEqual(s.usersWithLockedXp, 3);
    assert.strictEqual(s.usersChanged, 2);
    assert.strictEqual(s.usersSkipped, 1);
    assert.strictEqual(s.totalXpUnlocked, 1050);
    assert.strictEqual(s.totalXpSkipped, 2124);
    assert.strictEqual(s.maxUnlockedXp, 1000, 'max is among the applied set, not the skipped account');
    assert.strictEqual(s.satsEquivalent, 105);
});

test('backfill dry run skips held and ledger-banned users and does not write them', async function () {
    const now = Date.UTC(2026, 11, 3, 23, 0);
    const users = {
        a: { unclaimableXp: 100 },
        b: { unclaimableXp: 40, satsDisabled: true, satsHold: now + 1000, withdrawalsDisabled: true },
        c: { unclaimableXp: 25 },
        d: { unclaimableXp: 8 },
    };
    const log = [];
    const out = await backfill.run(fakeUsers(users, log, { ledger: { d: { banned: true } } }), { apply: false, FieldPath: FP, now: now });
    assert.strictEqual(out.summary.usersChanged, 2);
    assert.strictEqual(out.summary.usersSkipped, 2);
    assert.strictEqual(out.summary.totalXpUnlocked, 125);
    assert.strictEqual(out.summary.totalXpSkipped, 48);
    assert.strictEqual(out.applied, 0);
    assert.deepStrictEqual(log, []);
});

test('backfill apply leaves skipped accounts locked; a second dry run shows them in usersSkipped, not usersChanged', async function () {
    const now = Date.UTC(2026, 11, 3, 23, 0);
    const users = {
        ok1: { unclaimableXp: 100 },
        held: { unclaimableXp: 40, satsDisabled: true, satsHold: now + 1000 },
        ok2: { unclaimableXp: 20 },
        ledgerBanned: { unclaimableXp: 8 },
    };
    const hooks = { ledger: { ledgerBanned: { banned: true } } };
    const log = [];
    const first = await backfill.run(fakeUsers(users, log, hooks), { apply: true, FieldPath: FP, now: now });
    assert.strictEqual(first.summary.usersChanged, 2);
    assert.strictEqual(first.summary.usersSkipped, 2);
    assert.strictEqual(first.applied, 2);
    assert.strictEqual(users.ok1.unclaimableXp, 0);
    assert.strictEqual(users.ok2.unclaimableXp, 0);
    assert.strictEqual(users.held.unclaimableXp, 40, 'held account stays locked');
    assert.strictEqual(users.ledgerBanned.unclaimableXp, 8, 'ledger-banned account stays locked');
    const secondLog = [];
    const second = await backfill.run(fakeUsers(users, secondLog, hooks), { apply: false, FieldPath: FP, now: now });
    assert.strictEqual(second.summary.usersChanged, 0, 'applied rows are done');
    assert.strictEqual(second.summary.usersSkipped, 2, 'the skipped ones still remain');
    assert.strictEqual(second.summary.usersWithLockedXp, 2);
    assert.strictEqual(second.summary.totalXpUnlocked, 0);
    assert.strictEqual(second.summary.totalXpSkipped, 48);
    assert.deepStrictEqual(secondLog, []);
});

test('planCipherPayout: a cipher win is refused at the cap; a faction pot is held, never half-paid', function () {
    const ok = budget.plan(0, 500, 0);
    assert.strictEqual(budget.planCipherPayout(false, ok).action, 'reserve');
    assert.strictEqual(budget.planCipherPayout(true, ok).action, 'reserve');
    const tight = budget.plan(99900, 200, 0);
    assert.strictEqual(tight.ok, false);
    assert.strictEqual(tight.remaining, 100);
    const cipher = budget.planCipherPayout(false, tight);
    assert.strictEqual(cipher.action, 'refuse');
    assert.strictEqual(cipher.code, budget.CAP_CODE);
    assert.strictEqual(cipher.error, budget.PRIZE_CAP_MESSAGE);
    assert.ok(/still waiting/.test(cipher.error));
    const pot = budget.planCipherPayout(true, tight);
    assert.strictEqual(pot.action, 'hold');
    assert.strictEqual(pot.status, budget.FACTION_HOLD_STATUS);
    assert.strictEqual(pot.error, budget.FACTION_HOLD_MESSAGE);
    assert.ok(/saved/.test(pot.error) && /after the 1st/.test(pot.error));
    const patch = budget.factionHoldPatch('2026-12');
    assert.strictEqual(patch.status, 'held_budget');
    assert.strictEqual(patch.budgetHoldMonth, '2026-12');
    assert.strictEqual(budget.factionHoldIsReady(patch, '2026-12'), false, 'same month stays held');
    assert.strictEqual(budget.factionHoldIsReady(patch, '2027-01'), true, 'next month can be claimed');
    assert.strictEqual(budget.factionHoldIsReady({ status: 'claimable' }, '2027-01'), false);
});

test('addCommittedIn records an already-paid prize even when the month is at the cap', async function () {
    const fake = makeDb({ ['payout_budget_monthly/' + MONTH]: { committedSats: 100000, otherSats: 0 } });
    await fake.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake.db, MONTH));
        const refused = budget.reserveIn(t, fake.db, { monthKey: MONTH }, snap, 500);
        assert.strictEqual(refused.ok, false);
        budget.addCommittedIn(t, fake.db, { monthKey: MONTH }, snap, 500);
    });
    assert.strictEqual(committed(fake), 100500);
});

test('cipher / faction wiring: reserve before the wallet, release only on a definite failure, faction pots are held whole', function () {
    const src = read('functions/src/gifting.js');
    const win = src.slice(src.indexOf('const claimCipherWin = '), src.indexOf('function winForUser'));
    const pre = win.indexOf('monthlyBudget.prepare(db, Date.now())');
    const tx = win.indexOf('monthlyBudget.decideCipherWinBudget(budgetState, t, db, budgetPre, budgetDoc, amount, isFactionPrize)');
    const write = win.indexOf('decided.budgetPlan.write()');
    const pay = win.indexOf('nwc.payInvoice({ invoice: invoice })');
    assert.ok(pre > 0 && tx > pre && write > tx && pay > write, 'order: prepare, decide, write, pay');
    assert.ok(/budgetState\.factionHeld = false/.test(win), 'M1: reset at the top of the txn callback');
    assert.ok(/budgetState\.refused = null/.test(win));
    assert.ok(/factionHoldPatch/.test(win));
    assert.ok(/if \(budgetState\.factionHeld\) \{/.test(win));
    assert.ok(/if \(budgetState\.refused\) \{/.test(win), 'L2: refuse returns success:false, does not throw');
    assert.ok(!/httpsError\('resource-exhausted'/.test(win));
    assert.ok(/releaseCipherWinReservation/.test(win));
    assert.ok(/Sats claims are paused for a moment/.test(win));
    const helper = src.slice(src.indexOf('async function releaseCipherWinReservation'), src.indexOf('const claimCipherWin = '));
    assert.ok(/monthlyBudget\.releaseIn/.test(helper));
    assert.ok(/status \|\| ''\) === 'paying'/.test(helper));
    const sats = src.slice(src.indexOf('const claimCipherSats = '), src.indexOf('const adminResolveCipherSatsClaim'));
    const sPre = sats.indexOf('monthlyBudget.prepare(db, Date.now())');
    const sTx = sats.indexOf('monthlyBudget.reserveIn(t, db, budgetPre, budgetDoc, plan.amount, null, { releaseFirst: releaseFirst })');
    const sWrite = sats.indexOf('budgetPlan.write()');
    const sPay = src.indexOf('async function payCipherBalanceInvoice');
    assert.ok(sPre > 0 && sTx > sPre && sWrite > sTx);
    assert.ok(/sharedBudgetMonth: budgetPre.monthKey/.test(sats));
    assert.ok(/denial = monthlyBudget.PRIZE_CAP_MESSAGE/.test(sats));
    assert.ok(/denialCode = monthlyBudget.CAP_CODE/.test(sats));
    assert.ok(/normalizeClaimState/.test(sats));
    assert.ok(/releaseFirst/.test(sats));
    assert.ok(/abandonMonth !== budgetPre.monthKey/.test(sats));
    // The wallet helper sits above claimCipherSats, so the reserve in the
    // claim body must still happen before that helper is called.
    assert.ok(sats.indexOf('payCipherBalanceInvoice(') > sWrite);
    const fin = src.slice(src.indexOf('async function finishCipherClaim'), src.indexOf('async function beginCipherPay'));
    assert.ok(/outcome === 'paid'/.test(fin) && /outcome !== 'hold'/.test(fin));
    assert.ok(/restoreCipherClaim/.test(fin));
    assert.ok(fin.indexOf('monthlyBudget.releaseIn') === -1, 'paid and hold do not release; restore does it in restoreCipherClaim');
    const admin = src.slice(src.indexOf('const adminResolveCipherSatsClaim = '), src.indexOf('module.exports'));
    assert.ok(/resolution === 'paid'/.test(admin));
    assert.ok(/monthlyBudget\.releaseIn/.test(admin));
    const mark = src.slice(src.indexOf('const adminMarkCipherWinPaid = '), src.indexOf('const ackCipherShare = '));
    assert.ok(/addCommittedIn/.test(mark));
    assert.ok(/FACTION_HOLD_STATUS/.test(mark));
    const rel = read('functions/src/cipherSatsRelease.js');
    assert.ok(/monthlyBudget\.releaseIn/.test(rel));
    assert.ok(!/per-player monthly|playerMonth|monthlyLimitPerPlayer/.test(src), 'M5: no per-player monthly cap');
});


test('M1: a retried faction hold that later fits reserves and does not return held', async function () {
    const fake = makeDb({
        ['payout_budget_monthly/' + MONTH]: { committedSats: 100000, otherSats: 0, cipherCaughtUp: true },
        'cipher_wins/w1': { status: 'claimable', amount: 500, source: 'faction_race', adminApproved: true },
    });
    const state = { factionHeld: false, refused: null };
    const pre = { monthKey: MONTH, seedSats: null, otherSats: 0, cipherCatchUpSats: 0 };
    const winRef = fake.ref('cipher_wins/w1');
    // First attempt: no room, would hold the pot.
    await fake.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake.db, MONTH));
        const decided = budget.decideCipherWinBudget(state, t, fake.db, pre, snap, 500, true);
        assert.strictEqual(decided.payout.action, 'hold');
        assert.strictEqual(state.factionHeld, true);
        t.update(winRef, budget.factionHoldPatch(MONTH));
        // Discarded: Firestore retries and only the last attempt commits.
        throw new Error('__retry__');
    }).catch(function (e) {
        if (!e || e.message !== '__retry__') throw e;
    });
    assert.strictEqual(fake.db.store['cipher_wins/w1'].status, 'claimable', 'first attempt must not commit');
    assert.strictEqual(state.factionHeld, true, 'stale flag as it was after the failed attempt');
    // Room opens (another reservation released). Second attempt must clear the flag.
    fake.db.store['payout_budget_monthly/' + MONTH].committedSats = 0;
    await fake.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake.db, MONTH));
        const decided = budget.decideCipherWinBudget(state, t, fake.db, pre, snap, 500, true);
        assert.strictEqual(decided.payout.action, 'reserve');
        assert.strictEqual(state.factionHeld, false);
        assert.strictEqual(state.refused, null);
        t.update(winRef, { status: 'paying', sharedBudgetMonth: MONTH });
        decided.budgetPlan.write();
    });
    assert.strictEqual(fake.db.store['cipher_wins/w1'].status, 'paying');
    assert.strictEqual(committed(fake), 500);
    assert.strictEqual(state.factionHeld, false, 'caller must not return the hold payload');
});

test('M2: abandoning a stale reserved claim releases its month reservation before the new reserve', async function () {
    const fake = makeDb({
        ['payout_budget_monthly/' + MONTH]: { committedSats: 100000, otherSats: 0, cipherCaughtUp: true },
        'cipher_sats_payouts/old1': { uid: 'u', amount: 200, status: 'reserved', sharedBudgetMonth: MONTH, claimId: 'old1' },
    });
    const pre = { monthKey: MONTH, seedSats: null, otherSats: 0, cipherCatchUpSats: 0 };
    const without = budget.plan(100000, 200, 0);
    assert.strictEqual(without.ok, false, 'cap is full if the abandoned 200 stays counted');
    await fake.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake.db, MONTH));
        const oldSnap = await t.get(fake.ref('cipher_sats_payouts/old1'));
        const old = oldSnap.data();
        const decided = budget.reserveIn(t, fake.db, pre, snap, 200, null, { releaseFirst: old.amount });
        assert.strictEqual(decided.ok, true, 'the abandoned 200 comes back before the cap check');
        t.set(fake.ref('cipher_sats_payouts/old1'), { status: 'restored' }, { merge: true });
        decided.write();
    });
    assert.strictEqual(committed(fake), 100000, 'old 200 out, new 200 in');
    assert.strictEqual(fake.db.store['cipher_sats_payouts/old1'].status, 'restored');
});

test('M3: an existing pre-M2 month doc catches up cipher and faction payouts once, fail-closed', async function () {
    const inDec = NOW - 3600000;
    const rows = {
        cipher_sats_payouts: [],
        cipher_wins: [{ id: 'w1', data: { status: 'paid', amount: 1000, paidAtMs: inDec } }],
        faucet_invoices: [],
        sf_block_payouts: [],
        sf_block_claims: [],
    };
    const listed = [];
    async function listFn(db, name) {
        listed.push(name);
        return rows[name] || [];
    }
    const fake = makeDb({
        ['payout_budget_monthly/' + MONTH]: { committedSats: 99900, otherSats: 0 },
    });
    const pre = await budget.prepare(fake.db, NOW, listFn);
    assert.strictEqual(pre.cipherCatchUpSats, 1000);
    assert.ok(listed.indexOf('cipher_wins') !== -1);
    assert.ok(listed.indexOf('faucet_invoices') === -1, 'catch-up rereads only cipher / faction');
    let reserved;
    await fake.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake.db, MONTH));
        reserved = budget.reserveIn(t, fake.db, pre, snap, 200);
        if (reserved.ok) reserved.write();
    });
    assert.strictEqual(reserved.ok, false, 'the pre-M2 1000 cipher win uses up the remaining 100');
    assert.strictEqual(fake.db.store['payout_budget_monthly/' + MONTH].otherSats, 1000);
    assert.strictEqual(fake.db.store['payout_budget_monthly/' + MONTH].cipherCaughtUp, true);
    assert.strictEqual(committed(fake), 99900, 'a refused reserve still stamps the catch-up, not a new reservation');
    listed.length = 0;
    const again = await budget.prepare(fake.db, NOW, listFn);
    assert.strictEqual(listed.length, 0, 'idempotent: no ledger read after the catch-up flag');
    assert.strictEqual(again.cipherCatchUpSats, 0);
    assert.strictEqual(again.otherSats, 1000);
    const second = await fake.db.runTransaction(async function (t) {
        const snap = await t.get(budget.budgetRef(fake.db, MONTH));
        const d = budget.reserveIn(t, fake.db, again, snap, 200);
        if (d.ok) d.write();
        return d;
    });
    assert.strictEqual(second.ok, false, 'does not add the 1000 a second time');
    assert.strictEqual(fake.db.store['payout_budget_monthly/' + MONTH].otherSats, 1000);
    let threw = false;
    try {
        await budget.prepare(makeDb({
            ['payout_budget_monthly/' + MONTH]: { committedSats: 100, otherSats: 0 },
        }).db, NOW, async function () { throw new Error('UNAVAILABLE'); });
    } catch (e) {
        threw = e && e.message === 'UNAVAILABLE';
    }
    assert.ok(threw, 'a catch-up ledger error fails closed');
});

test('L3: a faction pot larger than the 100k cap stays held, even in a fresh month', function () {
    const over = budget.plan(0, 100001, 0);
    assert.strictEqual(over.ok, false);
    const pot = budget.planCipherPayout(true, over);
    assert.strictEqual(pot.action, 'hold');
    const nextMonth = budget.plan(0, 100001, 0);
    assert.strictEqual(budget.planCipherPayout(true, nextMonth).action, 'hold');
});

(async function main() {
    for (const t of queue) {
        try { await t.fn(); console.log('\u2705 ' + t.name); passed++; }
        catch (e) { console.log('\u274c ' + t.name + ': ' + (e && e.stack || e)); failed++; }
    }
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
