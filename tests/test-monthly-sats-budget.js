// Hard monthly sats budget (100,000 sats per ET month) and the claimable-XP
// backfill. Dry run only: nothing here touches live data.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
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
    assert.ok(/used up/.test(budget.CAP_MESSAGE) && /XP is safe/.test(budget.CAP_MESSAGE));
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
        ],
        cipher_sats_payouts: [{ id: 'c1', data: { status: 'paid', amount: 1000, paidAtMs: inDec } }, { id: 'c2', data: { status: 'restored', amount: 1000, paidAtMs: inDec } }],
        cipher_wins: [{ id: 'w1', data: { status: 'paid', amount: 500, paidAtMs: inDec } }],
    };
    const mtd = await budget.monthToDate({}, NOW, async function (db, name) { return rows[name] || []; });
    assert.strictEqual(mtd.monthKey, MONTH);
    assert.strictEqual(mtd.seedSats, 200 + 150 + 100 + 4200);
    assert.strictEqual(mtd.otherSats, 1000 + 500);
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
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 120 }), { current: 120, next: 0, unlocked: 120 });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 400, guestUnclaimableXp: 300 }), { current: 400, next: 300, unlocked: 100 });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 300, guestUnclaimableXp: 300 }), { current: 300, next: 300, unlocked: 0 });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: 50, guestUnclaimableXp: 300 }), { current: 50, next: 50, unlocked: 0 }, 'never raised');
    assert.deepStrictEqual(backfill.planUser({}), { current: 0, next: 0, unlocked: 0 });
    assert.deepStrictEqual(backfill.planUser({ unclaimableXp: -5, guestUnclaimableXp: 'x' }), { current: 0, next: 0, unlocked: 0 });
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
    assert.ok(!/uid|id/i.test(Object.keys(s).join(',').replace(/usersWith|users/gi, '')));
});

// A tiny users collection with the paging calls the script uses.
function fakeUsers(users, log) {
    const ids = Object.keys(users).sort();
    return {
        collection: function () {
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
                                    ref: { update: async function (p, pre) { log.push(['update', id, p, pre]); users[id] = Object.assign({}, users[id], p); } } };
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
                commit: async function () { ops.forEach(function (o) { log.push(['batch', o[1], o[2]]); }); },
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

(async function main() {
    for (const t of queue) {
        try { await t.fn(); console.log('\u2705 ' + t.name); passed++; }
        catch (e) { console.log('\u274c ' + t.name + ': ' + (e && e.stack || e)); failed++; }
    }
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
