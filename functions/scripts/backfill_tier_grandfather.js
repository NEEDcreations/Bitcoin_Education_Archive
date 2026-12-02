#!/usr/bin/env node
/**
 * Grandfather backfill for 5-tier badges (badgeTiers ACTIVE + STAGED families).
 * Idempotent: an existing award doc is never touched (create() only), so a
 * second run writes nothing. Run it before CONSOLIDATION_PHASE goes to 1.
 *
 * For every player, each tier they ALREADY qualify for when this runs is
 * written to the once-per-user award record users/{uid}/badge_awards/{id}
 * with xp 0, tickets 0 and grandfathered: true. awardBadge treats an existing
 * award doc as "already", so those tiers can never pay later. Tiers reached
 * after this run pay normally.
 *
 * Qualifies = the server-side counter (e.g. users.tctvLifetimeSeconds) meets
 * the tier threshold, OR the profile already shows the tier id, OR it shows
 * an older one-off badge for the same milestone (LEGACY_MAP).
 *
 * Default is a READ-ONLY dry run (counts only, uids truncated, no emails).
 * Writing needs BOTH --apply and --confirm=GRANDFATHER, and Phil's OK.
 *
 *   node functions/scripts/backfill_tier_grandfather.js
 *   node functions/scripts/backfill_tier_grandfather.js --apply --confirm=GRANDFATHER
 */
'use strict';

const path = require('path');
const badgeTiers = require('../src/badgeTiers');
const { profileHoldsBadge } = require('../src/badgeProfile');

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'bitcoin-education-archive';
const PAGE = 300;

// Older one-off badges that mark the same milestone as a tier.
// tctv_watch keeps its hand map; consolidated families (Nov 20) derive theirs
// from badgeTierFamilies.js: a held older badge proves the highest tier whose
// threshold is at or below the older badge's threshold.
const LEGACY_MAP = {
    tctv_watch: { 1: ['tctv_tuned_in'], 2: ['tctv_binge_watcher'], 3: ['tctv_satellite'] },
};
(function addConsolidated() {
    const idx = require('../src/badgeTierFamilies').legacyIndex();
    Object.keys(idx).forEach(function (old) {
        const hit = idx[old];
        if (hit.family === 'tctv_watch' || !hit.n || !badgeTiers.STAGED[hit.family]) return;
        LEGACY_MAP[hit.family] = LEGACY_MAP[hit.family] || {};
        (LEGACY_MAP[hit.family][hit.n] = LEGACY_MAP[hit.family][hit.n] || []).push(old);
    });
})();

// Families this run covers: the staged ones only, so the backfill can run
// BEFORE the phase-1 flip and no existing player is paid twice. Families that
// already pay live (Timechain TV Watcher, Spark Citizen) are left alone: their
// own server path pays each tier once, and a 0-XP record here could take away
// XP a player is still owed.
const LIVE_FAMILIES = ['tctv_watch', 'spark_citizen'];
function backfillFamilies() {
    return Object.keys(badgeTiers.STAGED).filter(function (f) { return LIVE_FAMILIES.indexOf(f) === -1; });
}

function shortUid(uid) {
    return String(uid || '').slice(0, 6) + '…';
}

function parseArgs(argv) {
    const apply = argv.indexOf('--apply') !== -1;
    const confirm = argv.some(function (a) { return a === '--confirm=GRANDFATHER'; });
    return { apply: apply && confirm, applyRequested: apply, confirm: confirm };
}

// Pure: which tier ids a user doc qualifies for, and why.
// `families` defaults to the staged families; tests and a deliberate
// one-family run can pass a list (e.g. ['tctv_watch']).
function qualifyingTiers(user, families) {
    const out = [];
    (families || backfillFamilies()).forEach(function (family) {
        const prog = badgeTiers.progress(family, user) || { tier: 0 };
        const legacy = LEGACY_MAP[family] || {};
        badgeTiers.stagedFamilyIds(family).forEach(function (id) {
            const info = badgeTiers.stagedTierInfo(id);
            let reason = null;
            if (prog.tier >= info.n) reason = 'counter';
            else if (profileHoldsBadge(user, id)) reason = 'profile';
            else if ([info.n, info.n + 1, info.n + 2, info.n + 3, info.n + 4].some(function (k) {
                return (legacy[k] || []).some(function (old) { return profileHoldsBadge(user, old); });
            })) reason = 'legacy_badge';
            if (reason) out.push({ id: id, family: family, n: info.n, reason: reason });
        });
    });
    return out;
}

function grandfatherRecord(adminSdk, id, reason, day) {
    return {
        awardedAt: adminSdk.firestore.FieldValue.serverTimestamp(),
        badge: id,
        xp: 0,
        requestedXp: 0,
        tickets: 0,
        day: day,
        source: 'grandfather',
        grandfathered: true,
        ggSkip: true, // no global-chat GG burst for grandfathered records (badgeGg.skipBadgeGg)
        grandfatherReason: reason,
    };
}

function loadAdmin() {
    try { return require('../src/firebaseAdmin.js'); } catch (e) { return require(path.join(__dirname, '..', 'node_modules', 'firebase-admin')); }
}

// Aggregates only: no uids, contact details or usernames are ever printed or saved
// (Phil's rule). Older badges below Bronze and badges of families that are
// still display-only are counted too, so the plan can show nobody loses one.
function summarize(counts, extra) {
    const fams = {};
    Object.keys(counts).forEach(function (id) {
        const info = badgeTiers.stagedTierInfo(id);
        const f = fams[info.family] = fams[info.family] || { tiers: {}, qualify: 0, toWrite: 0, alreadyRecorded: 0 };
        f.tiers[info.tierName] = counts[id];
        f.qualify += counts[id].qualify; f.toWrite += counts[id].toWrite; f.alreadyRecorded += counts[id].alreadyRecorded;
    });
    return Object.assign({ families: fams }, extra);
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.applyRequested && !args.confirm) {
        console.error('--apply also needs --confirm=GRANDFATHER. Nothing written.');
        process.exit(2);
    }
    // Live writes need a third, explicit switch on top of Phil's OK.
    if (args.apply && PROJECT_ID === 'bitcoin-education-archive' && process.env.BQ_GRANDFATHER_LIVE_OK !== 'yes') {
        console.error('Refusing to write to live without BQ_GRANDFATHER_LIVE_OK=yes (Phil\'s OK). Nothing written.');
        process.exit(2);
    }
    const outIdx = process.argv.indexOf('--out');
    const outFile = outIdx !== -1 ? process.argv[outIdx + 1] : null;
    const admin = loadAdmin();
    const init = { projectId: PROJECT_ID };
    if (process.env.FIREBASE_SA_JSON) init.credential = admin.credential.cert(JSON.parse(process.env.FIREBASE_SA_JSON));
    admin.initializeApp(init);
    const db = admin.firestore();
    const day = require('../src/offsetDay').offsetDateKey(Date.now());
    const legacyIdx = require('../src/badgeTierFamilies').legacyIndex();

    console.log('mode', args.apply ? 'APPLY' : 'DRY RUN (read-only)', 'project', PROJECT_ID);
    const counts = {};
    backfillFamilies().forEach(function (f) { badgeTiers.stagedFamilyIds(f).forEach(function (id) { counts[id] = { qualify: 0, alreadyRecorded: 0, toWrite: 0, counter: 0, profile: 0, legacy_badge: 0 }; }); });
    const extra = {
        usersScanned: 0, usersWithAnyTier: 0, usersWithAnyWrite: 0, awardReads: 0,
        olderBadgesHeld: 0, olderBelowBronzeHeld: 0, olderDisplayOnlyHeld: 0, usersWithDisplayOnlyOlder: 0,
    };
    let written = 0; let last = null;
    const activeOrStaged = new Set(backfillFamilies());
    for (;;) {
        let q = db.collection('users').orderBy(admin.firestore.FieldPath.documentId()).limit(PAGE);
        if (last) q = q.startAfter(last);
        const snap = await q.get();
        if (snap.empty) break;
        for (const doc of snap.docs) {
            extra.usersScanned += 1;
            const user = doc.data() || {};
            let displayOnly = false;
            Object.keys(legacyIdx).forEach(function (old) {
                if (!profileHoldsBadge(user, old)) return;
                extra.olderBadgesHeld += 1;
                if (!legacyIdx[old].n) extra.olderBelowBronzeHeld += 1;
                if (!activeOrStaged.has(legacyIdx[old].family)) { extra.olderDisplayOnlyHeld += 1; displayOnly = true; }
            });
            if (displayOnly) extra.usersWithDisplayOnlyOlder += 1;
            const tiers = qualifyingTiers(user);
            if (!tiers.length) continue;
            extra.usersWithAnyTier += 1;
            const refs = tiers.map(function (t) { return doc.ref.collection('badge_awards').doc(t.id); }); // collection('badge_awards').doc(t.id)
            const snaps = await db.getAll.apply(db, refs);
            extra.awardReads += refs.length;
            let wroteAny = false;
            for (let i = 0; i < tiers.length; i++) {
                const t = tiers[i];
                const c = counts[t.id];
                c.qualify += 1; c[t.reason] += 1;
                const ref = refs[i];
                if (snaps[i].exists) { c.alreadyRecorded += 1; continue; }
                c.toWrite += 1; wroteAny = true;
                if (args.apply) {
                    // create() fails if a real award landed meanwhile; never overwrite.
                    try { await ref.create(grandfatherRecord(admin, t.id, t.reason, day)); written += 1; } catch (e) { c.toWrite -= 1; c.alreadyRecorded += 1; }
                }
            }
            if (wroteAny) extra.usersWithAnyWrite += 1;
        }
        last = snap.docs[snap.docs.length - 1];
        if (snap.size < PAGE) break;
    }
    const summary = summarize(counts, extra);
    summary.mode = args.apply ? 'apply' : 'dry-run';
    summary.phase = badgeTiers.CONSOLIDATION_PHASE;
    summary.finishedAt = new Date().toISOString();
    console.log('users scanned', extra.usersScanned);
    Object.keys(counts).forEach(function (id) {
        const c = counts[id]; const info = badgeTiers.stagedTierInfo(id);
        if (!c.qualify) return;
        console.log(id, info.tierName, 'qualify', c.qualify, '(counter', c.counter + ', profile', c.profile + ', legacy', c.legacy_badge + ')', 'already', c.alreadyRecorded, args.apply ? 'written' : 'would write', c.toWrite);
    });
    console.log('totals', JSON.stringify(extra));
    if (outFile) require('fs').writeFileSync(outFile, JSON.stringify(summary, null, 2));
    console.log(args.apply ? ('written ' + written) : 'No writes made.');
}

module.exports = { LIVE_FAMILIES: LIVE_FAMILIES, summarize: summarize, backfillFamilies: backfillFamilies, qualifyingTiers: qualifyingTiers, grandfatherRecord: grandfatherRecord, parseArgs: parseArgs, shortUid: shortUid, LEGACY_MAP: LEGACY_MAP };

if (require.main === module) {
    main().catch(function (e) { console.error('failed:', e && e.message); process.exit(1); });
}
