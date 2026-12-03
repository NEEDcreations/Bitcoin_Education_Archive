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
 * DRY RUN IS THE DEFAULT AND WRITES NOTHING. It prints counts and totals only:
 * no uids, usernames, or per-user rows.
 *
 *   FIREBASE_SA_JSON=... node functions/scripts/backfill_claimable_xp.js
 *
 * --apply needs Phil's OK, and also --confirm-phil-ok. Each write is guarded
 * by the document's lastUpdateTime, so a user whose doc changed after the scan
 * is skipped, not overwritten. An apply writes one private rollback file
 * (uid -> previous unclaimableXp, mode 0600) and prints only counts.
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
    const out = { usersScanned: 0, usersWithLockedXp: 0, usersChanged: 0, usersKeepingGuestLock: 0, totalXpUnlocked: 0, satsEquivalent: 0, satsEquivalentPerUser: 0 };
    plans.forEach(function (p) {
        out.usersScanned++;
        if (p.current > 0) out.usersWithLockedXp++;
        if (p.next > 0) out.usersKeepingGuestLock++;
        if (p.unlocked > 0) {
            out.usersChanged++;
            out.totalXpUnlocked += p.unlocked;
            out.satsEquivalentPerUser += Math.floor(p.unlocked / POINTS_PER_SAT);
        }
    });
    out.satsEquivalent = Math.floor(out.totalXpUnlocked / POINTS_PER_SAT);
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

// db is a Firestore. Pages by document id so memory stays flat.
async function run(db, opts) {
    const o = opts || {};
    const apply = o.apply === true;
    const plans = [];
    const rollback = [];
    let applied = 0;
    let skippedChanged = 0;
    let last = null;
    const FieldPath = o.FieldPath;
    for (;;) {
        let q = db.collection('users').orderBy(FieldPath.documentId()).limit(PAGE);
        q = q.select('unclaimableXp', 'guestUnclaimableXp');
        if (last) q = q.startAfter(last);
        const snap = await q.get();
        if (snap.empty) break;
        const batch = apply ? db.batch() : null;
        let batchOps = 0;
        snap.docs.forEach(function (doc) {
            const plan = planUser(doc.data());
            plans.push(plan);
            if (apply && plan.unlocked > 0) {
                rollback.push({ uid: doc.id, previous: plan.current, next: plan.next });
                batch.update(doc.ref, { unclaimableXp: plan.next }, { lastUpdateTime: doc.updateTime });
                batchOps++;
            }
            last = doc;
        });
        if (apply && batchOps) {
            try { await batch.commit(); applied += batchOps; }
            catch (e) {
                // A precondition failure fails the whole batch. Redo it one by one.
                for (let i = 0; i < snap.docs.length; i++) {
                    const doc = snap.docs[i];
                    const plan = planUser(doc.data());
                    if (plan.unlocked <= 0) continue;
                    try { await doc.ref.update({ unclaimableXp: plan.next }, { lastUpdateTime: doc.updateTime }); applied++; }
                    catch (e2) { skippedChanged++; }
                }
            }
        }
        if (snap.size < PAGE) break;
    }
    return { summary: summarize(plans), applied: applied, skippedChanged: skippedChanged, rollback: rollback };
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
        const result = await run(db, { apply: args.apply, FieldPath: admin.firestore.FieldPath });
        let file = '';
        if (args.apply && result.rollback.length) {
            const dir = args.out || '/workspace/private/claimable-xp-backfill-1202';
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            file = path.join(dir, 'rollback-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
            fs.writeFileSync(file, JSON.stringify(result.rollback), { mode: 0o600, flag: 'wx' });
        }
        console.log(JSON.stringify({
            mode: args.apply ? 'APPLY' : 'DRY RUN (nothing written)',
            project: 'bitcoin-education-archive',
            takenAt: new Date().toISOString(),
            summary: result.summary,
            applied: args.apply ? result.applied : undefined,
            skippedBecauseChanged: args.apply ? result.skippedChanged : undefined,
            rollbackFile: file || undefined,
        }, null, 1));
    } finally {
        if (tmp) { try { fs.unlinkSync(tmp); } catch (e) { /* ignore */ } }
    }
}

module.exports = { planUser: planUser, summarize: summarize, run: run, parseArgs: parseArgs, POINTS_PER_SAT: POINTS_PER_SAT };

if (require.main === module) {
    main().catch(function (e) { console.error('backfill failed:', e && e.message); process.exit(1); });
}
