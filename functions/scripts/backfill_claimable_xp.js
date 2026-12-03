#!/usr/bin/env node
/**
 * Unlock XP that was held back as "unclaimable" before Dec 2 2026.
 *
 * Phil's rule: all earned XP is claimable for sats, except XP a guest session
 * moved onto an account after the Nov 19 2026 cutoff. That XP is tracked in
 * guestUnclaimableXp, so each user's new unclaimableXp is guestUnclaimableXp
 * (or 0). The value is only ever lowered, never raised, and points are never
 * touched.
 *
 * Deploy order: ship the awardPoints change first (so unverified XP stops
 * writing unclaimableXp), then dry run, then Phil's OK, then apply, then a
 * second dry run that should show usersChanged 0.
 *
 * DRY RUN IS THE DEFAULT AND WRITES NOTHING. It prints counts and totals only:
 * no uids, usernames, or per-user rows. Totals include the largest unlock and
 * how many users are over 200 sats, still with no ids.
 *
 *   FIREBASE_SA_JSON=... node functions/scripts/backfill_claimable_xp.js
 *
 * --apply needs Phil's OK, and also --confirm-phil-ok. Each write is guarded
 * by the document's lastUpdateTime, so a user whose doc changed after the scan
 * is skipped, not overwritten. Committed rows are appended to a private
 * JSONL rollback file (mode 0600, fsync) after each successful page, so a
 * crash mid-run still leaves a usable file. Skipped docs are not listed.
 *
 *   node functions/scripts/backfill_claimable_xp.js --apply --confirm-phil-ok [--out DIR]
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const PAGE = 500;
const POINTS_PER_SAT = 10;

function num(v) {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n > 0 ? n : 0;
}

// Pure. One user's change: unclaimableXp becomes guestUnclaimableXp (or 0),
// and only when that lowers it.
function planUser(data) {
    const d = data || {};
    const current = num(d.unclaimableXp);
    const keep = num(d.guestUnclaimableXp);
    const next = Math.min(current, keep);
    return { current: current, next: next, unlocked: current - next };
}

// Pure. Totals for a list of per-user plans. No ids in the result.
function summarize(plans) {
    const out = { usersScanned: 0, usersWithLockedXp: 0, usersChanged: 0, usersKeepingGuestLock: 0, totalXpUnlocked: 0, satsEquivalent: 0, satsEquivalentPerUser: 0, maxUnlockedXp: 0, maxUnlockedSats: 0, usersOver200Sats: 0 };
    plans.forEach(function (p) {
        out.usersScanned++;
        if (p.current > 0) out.usersWithLockedXp++;
        if (p.next > 0) out.usersKeepingGuestLock++;
        if (p.unlocked > 0) {
            out.usersChanged++;
            out.totalXpUnlocked += p.unlocked;
            const sats = Math.floor(p.unlocked / POINTS_PER_SAT);
            out.satsEquivalentPerUser += sats;
            if (p.unlocked > out.maxUnlockedXp) out.maxUnlockedXp = p.unlocked;
            if (sats > 200) out.usersOver200Sats++;
        }
    });
    out.satsEquivalent = Math.floor(out.totalXpUnlocked / POINTS_PER_SAT);
    out.maxUnlockedSats = Math.floor(out.maxUnlockedXp / POINTS_PER_SAT);
    return out;
}

function parseArgs(argv) {
    const i = argv.indexOf('--out');
    return {
        help: argv.indexOf('--help') !== -1 || argv.indexOf('-h') !== -1,
        apply: argv.indexOf('--apply') !== -1,
        confirm: argv.indexOf('--confirm-phil-ok') !== -1,
        out: i !== -1 && argv[i + 1] ? argv[i + 1] : '',
    };
}

function isPreconditionError(err) {
    const code = err && (err.code !== undefined && err.code !== null ? err.code : err.status);
    if (code === 9 || code === '9') return true;
    const s = String(code || '').toLowerCase();
    if (s === 'failed-precondition' || s === 'failed_precondition') return true;
    return /FAILED_PRECONDITION|lastUpdateTime/i.test(String((err && err.message) || ''));
}

// Create a new mode-0600 JSONL file (fails if it already exists) and append
// only rows that actually committed, fsync after each page.
function openRollbackFile(filePath) {
    const fd = fs.openSync(filePath, 'wx', 0o600);
    return {
        path: filePath,
        appendCommitted: function (rows) {
            if (!rows || !rows.length) return;
            const line = rows.map(function (r) { return JSON.stringify(r); }).join('\n') + '\n';
            fs.writeSync(fd, line);
            fs.fsyncSync(fd);
        },
        close: function () {
            try { fs.fsyncSync(fd); } catch (e) { /* still close */ }
            try { fs.closeSync(fd); } catch (e) { /* already closed */ }
        },
    };
}

// db is a Firestore. Pages by document id so memory stays flat.
// opts.pageSize is for tests; production uses PAGE.
// opts.rollbackPath, when apply is true, is opened before the first write.
async function run(db, opts) {
    const o = opts || {};
    const apply = o.apply === true;
    const pageSize = Math.max(1, Number(o.pageSize) || PAGE);
    const plans = [];
    const rollback = [];
    let applied = 0;
    let skippedChanged = 0;
    let errors = 0;
    let last = null;
    const FieldPath = o.FieldPath;
    const log = apply && o.rollbackPath ? openRollbackFile(o.rollbackPath) : null;
    try {
        for (;;) {
            let q = db.collection('users').orderBy(FieldPath.documentId()).limit(pageSize);
            q = q.select('unclaimableXp', 'guestUnclaimableXp');
            if (last) q = q.startAfter(last);
            const snap = await q.get();
            if (snap.empty) break;
            const batch = apply ? db.batch() : null;
            const pending = [];
            let batchOps = 0;
            snap.docs.forEach(function (doc) {
                const plan = planUser(doc.data());
                plans.push(plan);
                if (apply && plan.unlocked > 0) {
                    pending.push({ uid: doc.id, previous: plan.current, next: plan.next, doc: doc });
                    batch.update(doc.ref, { unclaimableXp: plan.next }, { lastUpdateTime: doc.updateTime });
                    batchOps++;
                }
                last = doc;
            });
            if (apply && batchOps) {
                try {
                    await batch.commit();
                    applied += batchOps;
                    const rows = pending.map(function (r) { return { uid: r.uid, previous: r.previous, next: r.next }; });
                    rows.forEach(function (r) { rollback.push(r); });
                    if (log) log.appendCommitted(rows);
                } catch (e) {
                    // A precondition failure fails the whole batch. Redo it one by one.
                    // Only docs that actually commit are appended to the rollback file.
                    for (let i = 0; i < pending.length; i++) {
                        const row = pending[i];
                        try {
                            await row.doc.ref.update({ unclaimableXp: row.next }, { lastUpdateTime: row.doc.updateTime });
                            applied++;
                            const rec = { uid: row.uid, previous: row.previous, next: row.next };
                            rollback.push(rec);
                            if (log) log.appendCommitted([rec]);
                        } catch (e2) {
                            if (isPreconditionError(e2)) skippedChanged++;
                            else errors++;
                        }
                    }
                }
            }
            if (snap.size < pageSize) break;
        }
    } finally {
        if (log) log.close();
    }
    return { summary: summarize(plans), applied: applied, skippedChanged: skippedChanged, errors: errors, rollback: rollback, rollbackPath: log ? log.path : '' };
}

function loadCreds() {
    if (process.env.GOOGLE_APPLICATION_CREDENTIALS) return null;
    const raw = process.env.FIREBASE_SA_JSON;
    if (!raw) throw new Error('Set GOOGLE_APPLICATION_CREDENTIALS or FIREBASE_SA_JSON');
    const tmp = path.join(os.tmpdir(), 'bq-claimable-xp-' + process.pid + '.json');
    fs.writeFileSync(tmp, raw, { mode: 0o600 });
    process.env.GOOGLE_APPLICATION_CREDENTIALS = tmp;
    return tmp;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.help) {
        console.log('Usage: node functions/scripts/backfill_claimable_xp.js [--apply --confirm-phil-ok] [--out DIR]\nDry run by default. Prints counts only.');
        return;
    }
    if (args.apply && !args.confirm) {
        console.error('Refusing --apply without --confirm-phil-ok (needs Phil\'s OK).');
        process.exit(2);
    }
    const tmp = loadCreds();
    try {
        const admin = require('../src/firebaseAdmin.js');
        if (!admin.apps.length) {
            admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: 'bitcoin-education-archive' });
        }
        const db = admin.firestore();
        let rollbackPath = '';
        if (args.apply) {
            const dir = args.out || '/workspace/private/claimable-xp-backfill-1202';
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            rollbackPath = path.join(dir, 'rollback-' + new Date().toISOString().replace(/[:.]/g, '-') + '.jsonl');
        }
        const result = await run(db, { apply: args.apply, FieldPath: admin.firestore.FieldPath, rollbackPath: rollbackPath || undefined });
        console.log(JSON.stringify({
            mode: args.apply ? 'APPLY' : 'DRY RUN (nothing written)',
            project: 'bitcoin-education-archive',
            takenAt: new Date().toISOString(),
            summary: result.summary,
            applied: args.apply ? result.applied : undefined,
            skippedBecauseChanged: args.apply ? result.skippedChanged : undefined,
            errors: args.apply ? result.errors : undefined,
            rollbackFile: rollbackPath || undefined,
        }, null, 1));
        if (result.errors) process.exit(1);
    } finally {
        if (tmp) { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } }
    }
}

module.exports = {
    planUser: planUser,
    summarize: summarize,
    run: run,
    parseArgs: parseArgs,
    isPreconditionError: isPreconditionError,
    openRollbackFile: openRollbackFile,
    POINTS_PER_SAT: POINTS_PER_SAT,
    PAGE: PAGE,
};

if (require.main === module) {
    main().catch(function (e) { console.error('backfill failed:', e && e.message); process.exit(1); });
}
