'use strict';

// Hard monthly sats budget (America/New_York calendar month).
//
// One counter doc per month, payout_budget_monthly/{YYYY-MM}, holds
// committedSats: gross sats reserved, paid or held by the faucet (claimSats)
// and by Satoshi's Favor non-catch-up claims. A claim reserves its amount in
// the same transaction that checks the cap, before any wallet call. A definite
// failure gives the amount back. Paid and unknown payments stay counted.
//
// A missing month doc is seeded from the ledger month-to-date (faucet + Favor
// regular payouts, plus cipher/faction sats already paid) inside the
// transaction that creates it, so deploying mid-month does not start the
// count at zero. Once that doc exists, later claims use only the counter
// (plus otherSats stored at seed). They do not re-read the month's ledger.
// Cipher and faction pots are not reserved here after seed (a later change).
//
// Favor catch-up epochs 1-8 are outside the cap (Phil, Nov 14): they never
// reserve here and their payouts are left out of the seed.
//
// Ledger reads fail closed: a real query error (timeout, unavailable, quota)
// throws, and callers refuse the claim. A missing-index error falls back to
// a full collection get. Partial results are never used as a seed.

const alerts = require('./payoutAlerts');
const reconcile = require('./payoutReconcile');

const COLLECTION = 'payout_budget_monthly';
const CAP_SATS = alerts.MONTHLY_BUDGET_SATS;
const CAP_MESSAGE = 'This month\'s sats payouts are all used up, or there isn\'t enough left for this claim. Try a smaller amount, or wait until the 1st. Your XP is safe and still counts.';
const CAP_CODE = 'monthly-budget';
const CATCH_UP_FIRST_EPOCH = 1;
const CATCH_UP_LAST_EPOCH = 8;

function whole(n) {
    const v = Math.floor(Number(n) || 0);
    return v > 0 ? v : 0;
}

function monthKeyOf(nowMs) {
    return alerts.etMonthKey(nowMs != null ? nowMs : Date.now());
}

function budgetRef(db, monthKey) {
    return db.collection(COLLECTION).doc(String(monthKey));
}

function committedOf(snap, seedSats) {
    if (snap && snap.exists) return whole((snap.data() || {}).committedSats);
    return whole(seedSats);
}

function otherOf(snap, fallback) {
    if (snap && snap.exists) return whole((snap.data() || {}).otherSats);
    return whole(fallback);
}

function isCatchUpEpoch(epoch) {
    const n = Number(epoch);
    return Number.isInteger(n) && n >= CATCH_UP_FIRST_EPOCH && n <= CATCH_UP_LAST_EPOCH;
}

// Catch-up payouts and claims stay outside the monthly cap, even when an
// older row has no budget field.
function isCatchUpRow(data) {
    const d = data || {};
    if (d.budget && d.budget !== 'month') return true;
    return isCatchUpEpoch(d.epoch);
}

// Pure cap check. committed: sats already counted. other: cipher/faction sats
// recorded on the month doc at seed (0 on later claims that only use the
// counter). amount: the gross claim being reserved.
// A claim is all-or-nothing: leftover room smaller than the claim is refused
// rather than partially paid.
function plan(committed, amount, other, cap) {
    const c = whole(committed);
    const a = whole(amount);
    const o = whole(other);
    const limit = cap != null ? whole(cap) : CAP_SATS;
    const used = c + o;
    if (a <= 0 || used + a > limit) {
        return { ok: false, code: CAP_CODE, error: CAP_MESSAGE, committed: c, other: o, cap: limit, remaining: Math.max(0, limit - used) };
    }
    return { ok: true, committed: c + a, other: o, cap: limit, remaining: limit - used - a };
}

// Give back a reservation after a definite failure. Never below zero.
function release(committed, amount) {
    return Math.max(0, whole(committed) - whole(amount));
}

function grossOf(data) {
    const d = data || {};
    const amount = whole(d.amount);
    if (amount) return amount;
    const n = Number(d.walletSpentSats || d.netSats || d.net_sent || d.sats);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

// When the payout landed, or when an in-flight Favor claim reserved.
function activityMs(data) {
    const paid = reconcile.paidAtMsOf(data);
    if (paid) return paid;
    const d = data || {};
    const extra = ['payingAtMs', 'payingAt'];
    for (let i = 0; i < extra.length; i++) {
        const n = reconcile.toMs(d[extra[i]]);
        if (n) return n;
    }
    return 0;
}

function inSeedMonth(data, monthKey) {
    const at = activityMs(data);
    return !!at && alerts.etMonthKey(at) === monthKey;
}

// Month-to-date from the ledger, by source. Only used to seed a missing
// month doc. Read outside the transaction.
// seedSats: faucet (paid, pending, unknown) + Favor regular payouts and
// in-flight regular claims (paying/unknown).
// otherSats: cipher sats and cipher wins that are already paid.
async function monthToDate(db, nowMs, listFn) {
    const monthKey = monthKeyOf(nowMs);
    const since = reconcile.monthStartMs(monthKey);
    const list = listFn || async function (database, name) {
        return listCollectionWindowed(database, name, since);
    };
    let faucet = 0;
    let favor = 0;
    let cipher = 0;
    const fRows = await list(db, 'faucet_invoices');
    fRows.forEach(function (row) {
        const d = row.data || {};
        const status = String(d.status || '').toLowerCase();
        if (d.winId || String(row.id || '').indexOf('cipher_') === 0) return; // cipher mirror
        if (['used', 'pending', 'unknown'].indexOf(status) === -1) return;
        if (!inSeedMonth(d, monthKey)) return;
        faucet += grossOf(d);
    });
    const pRows = await list(db, 'sf_block_payouts');
    pRows.forEach(function (row) {
        const d = row.data || {};
        if (!inSeedMonth(d, monthKey)) return;
        if (isCatchUpRow(d)) return;
        favor += grossOf(d);
    });
    const cRows = await list(db, 'sf_block_claims');
    cRows.forEach(function (row) {
        const d = row.data || {};
        const status = String(d.status || '').toLowerCase();
        if (status !== 'paying' && status !== 'unknown') return;
        if (!inSeedMonth(d, monthKey)) return;
        if (isCatchUpRow(d)) return;
        favor += grossOf(d);
    });
    const cipherSources = ['cipher_sats_payouts', 'cipher_wins'];
    for (let i = 0; i < cipherSources.length; i++) {
        const rows = await list(db, cipherSources[i]);
        rows.forEach(function (row) {
            const d = row.data || {};
            if (String(d.status || '').toLowerCase() !== 'paid') return;
            if (!inSeedMonth(d, monthKey)) return;
            cipher += grossOf(d);
        });
    }
    return { monthKey: monthKey, seedSats: faucet + favor, otherSats: cipher };
}

// A missing Firestore index is FAILED_PRECONDITION (9). Any other rejection
// (timeout, unavailable, quota) must throw so the seed cannot undercount.
function isMissingIndex(err) {
    const code = err && (err.code !== undefined && err.code !== null ? err.code : err.status);
    if (code === 9 || code === '9') return true;
    const s = String(code || '').toLowerCase();
    if (s === 'failed-precondition' || s === 'failed_precondition') return true;
    return /failed.?precondition/i.test(String((err && err.message) || ''));
}

async function listCollectionWindowed(db, name, sinceMs) {
    const col = db.collection(name);
    const byId = Object.create(null);
    function absorb(snap) {
        (snap.docs || []).forEach(function (d) {
            byId[d.id] = { id: d.id, data: (typeof d.data === 'function' ? d.data() : d.data) || {} };
        });
    }
    if (typeof col.where !== 'function') {
        absorb(await col.get());
        return Object.keys(byId).map(function (k) { return byId[k]; });
    }
    // Only fields that activityMs / paidAtMsOf actually use. createdAt is
    // skipped so a doc with only a create time is not fetched and then dropped.
    const fields = [
        ['paidAtMs', sinceMs], ['tsMs', sinceMs], ['payingAtMs', sinceMs],
        ['ts', new Date(sinceMs)], ['paidAt', new Date(sinceMs)], ['payingAt', new Date(sinceMs)],
    ];
    let bounded = false;
    for (let i = 0; i < fields.length; i++) {
        try {
            absorb(await col.where(fields[i][0], '>=', fields[i][1]).get());
            bounded = true;
        } catch (e) {
            if (isMissingIndex(e)) continue;
            throw e;
        }
    }
    if (!bounded) absorb(await col.get());
    return Object.keys(byId).map(function (k) { return byId[k]; });
}

// Read-only prep before the transaction. Throws if a needed ledger read
// cannot complete: callers must fail closed (no payout) in that case.
// When the month doc already exists, this is a single doc get. The ledger
// is read only to seed a missing month.
async function prepare(db, nowMs, listFn) {
    const monthKey = monthKeyOf(nowMs);
    const snap = await budgetRef(db, monthKey).get();
    if (snap && snap.exists) {
        return {
            monthKey: monthKey,
            seedSats: null,
            otherSats: otherOf(snap, 0),
        };
    }
    const mtd = await monthToDate(db, nowMs, listFn);
    return {
        monthKey: monthKey,
        seedSats: mtd.seedSats,
        otherSats: mtd.otherSats,
    };
}

// Inside a transaction. Returns { ok, ... , write } where write() stores the
// reservation. snap must come from t.get(budgetRef(...)) before any write.
function reserveIn(t, db, pre, snap, amount, cap) {
    const base = committedOf(snap, pre && pre.seedSats);
    const other = snap && snap.exists ? otherOf(snap, 0) : whole(pre && pre.otherSats);
    const decision = plan(base, amount, other, cap);
    decision.monthKey = pre.monthKey;
    decision.write = function () {
        const row = { month: pre.monthKey, committedSats: decision.committed, updatedAtMs: Date.now() };
        if (!(snap && snap.exists)) {
            row.seededSats = whole(pre && pre.seedSats);
            row.otherSats = whole(pre && pre.otherSats);
        }
        t.set(budgetRef(db, pre.monthKey), row, { merge: true });
    };
    return decision;
}

// Inside a transaction. snap read earlier. Never goes below zero.
function releaseIn(t, db, monthKey, snap, amount) {
    if (!snap || !snap.exists) return 0;
    const next = release(committedOf(snap), amount);
    t.set(budgetRef(db, monthKey), { month: monthKey, committedSats: next, updatedAtMs: Date.now() }, { merge: true });
    return next;
}

module.exports = {
    COLLECTION: COLLECTION,
    CAP_SATS: CAP_SATS,
    CAP_MESSAGE: CAP_MESSAGE,
    CAP_CODE: CAP_CODE,
    CATCH_UP_FIRST_EPOCH: CATCH_UP_FIRST_EPOCH,
    CATCH_UP_LAST_EPOCH: CATCH_UP_LAST_EPOCH,
    monthKeyOf: monthKeyOf,
    budgetRef: budgetRef,
    committedOf: committedOf,
    isCatchUpEpoch: isCatchUpEpoch,
    isCatchUpRow: isCatchUpRow,
    isMissingIndex: isMissingIndex,
    plan: plan,
    release: release,
    grossOf: grossOf,
    monthToDate: monthToDate,
    listCollectionWindowed: listCollectionWindowed,
    prepare: prepare,
    reserveIn: reserveIn,
    releaseIn: releaseIn,
};
