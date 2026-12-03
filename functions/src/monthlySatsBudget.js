'use strict';

// Hard monthly sats budget (America/New_York calendar month).
//
// One counter doc per month, payout_budget_monthly/{YYYY-MM}, holds
// committedSats: gross sats reserved, paid or held by the faucet (claimSats)
// and by Satoshi's Favor non-catch-up claims. A claim reserves its amount in
// the same transaction that checks the cap, before any wallet call. A definite
// failure gives the amount back. Paid and unknown payments stay counted.
//
// Cipher prizes and faction pots are paid by other flows. They are read from
// the ledger (month to date) and counted against the same cap, so they use up
// room even though they are not refused here.
//
// Favor catch-up epochs 1-8 are outside the cap (Phil, Nov 14): they never
// reserve here and their payouts are left out of the seed.
//
// A missing month doc is seeded from the ledger month-to-date (faucet + Favor
// regular payouts) inside the transaction that creates it, so deploying
// mid-month does not start the count at zero.

const alerts = require('./payoutAlerts');
const reconcile = require('./payoutReconcile');

const COLLECTION = 'payout_budget_monthly';
const CAP_SATS = alerts.MONTHLY_BUDGET_SATS;
const CAP_MESSAGE = 'This month\'s sats payouts are all used up, so claims are paused until the 1st. Your XP is safe and still counts.';
const CAP_CODE = 'monthly-budget';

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

// Pure cap check. committed: sats already counted. other: cipher/faction sats
// paid this month outside the counter. amount: the gross claim being reserved.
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

function inMonth(data, monthKey) {
    const at = reconcile.paidAtMsOf(data);
    return !!at && alerts.etMonthKey(at) === monthKey;
}

// Month-to-date from the ledger, by source. Read outside the transaction.
// seedSats: faucet (paid, pending, unknown) + Favor non-catch-up payouts.
// otherSats: cipher sats and cipher wins that are paid.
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
        if (!inMonth(d, monthKey)) return;
        faucet += grossOf(d);
    });
    const pRows = await list(db, 'sf_block_payouts');
    pRows.forEach(function (row) {
        const d = row.data || {};
        if (!inMonth(d, monthKey)) return;
        if (d.budget && d.budget !== 'month') return; // catch-up epochs are outside the cap
        favor += grossOf(d);
    });
    const cipherSources = ['cipher_sats_payouts', 'cipher_wins'];
    for (let i = 0; i < cipherSources.length; i++) {
        const rows = await list(db, cipherSources[i]);
        rows.forEach(function (row) {
            const d = row.data || {};
            if (String(d.status || '').toLowerCase() !== 'paid') return;
            if (!inMonth(d, monthKey)) return;
            cipher += grossOf(d);
        });
    }
    return { monthKey: monthKey, seedSats: faucet + favor, otherSats: cipher };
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
    const fields = [
        ['paidAtMs', sinceMs], ['tsMs', sinceMs], ['createdAtMs', sinceMs],
        ['ts', new Date(sinceMs)], ['paidAt', new Date(sinceMs)], ['createdAt', new Date(sinceMs)],
    ];
    let bounded = false;
    for (let i = 0; i < fields.length; i++) {
        try { absorb(await col.where(fields[i][0], '>=', fields[i][1]).get()); bounded = true; } catch (e) { /* field may not exist on this collection */ }
    }
    if (!bounded) absorb(await col.get());
    return Object.keys(byId).map(function (k) { return byId[k]; });
}

// Read-only prep before the transaction. Throws if the ledger cannot be read:
// callers must fail closed (no payout) in that case.
async function prepare(db, nowMs, listFn) {
    const monthKey = monthKeyOf(nowMs);
    const snap = await budgetRef(db, monthKey).get();
    const mtd = await monthToDate(db, nowMs, listFn);
    return {
        monthKey: monthKey,
        // Only used when the month doc does not exist yet.
        seedSats: snap && snap.exists ? null : mtd.seedSats,
        otherSats: mtd.otherSats,
    };
}

// Inside a transaction. Returns { ok, ... , write } where write() stores the
// reservation. snap must come from t.get(budgetRef(...)) before any write.
function reserveIn(t, db, pre, snap, amount, cap) {
    const base = committedOf(snap, pre && pre.seedSats);
    const decision = plan(base, amount, pre && pre.otherSats, cap);
    decision.monthKey = pre.monthKey;
    decision.write = function () {
        const row = { month: pre.monthKey, committedSats: decision.committed, updatedAtMs: Date.now() };
        if (!(snap && snap.exists)) row.seededSats = whole(pre && pre.seedSats);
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
    monthKeyOf: monthKeyOf,
    budgetRef: budgetRef,
    committedOf: committedOf,
    plan: plan,
    release: release,
    grossOf: grossOf,
    monthToDate: monthToDate,
    prepare: prepare,
    reserveIn: reserveIn,
    releaseIn: releaseIn,
};
