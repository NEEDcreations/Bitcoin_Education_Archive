#!/usr/bin/env node
/**
 * Grandfather / back-pay for 5-tier badges (STAGED families only).
 * Idempotent: an existing award doc is never touched (create() only), so a
 * second run writes nothing. Run it before CONSOLIDATION_PHASE goes to 1.
 *
 * Phil (Dec 2, 4:00 PM ET): "They should be paid for what they earned."
 *   - Counter-only credits (passed the new threshold, never earned the
 *     matching older badge) are written at the tier's normal XP and
 *     OrangeTix, and the user's lifetime points / ticket balance go up.
 *   - Credits proved by an older badge or an existing tier on the profile
 *     stay 0 XP / 0 tickets (already paid). A counter that also has an
 *     older badge at that tier or higher is treated as already paid.
 *   - Each player who is actually paid gets ONE in-app notification
 *     (notifications/tier_backpay_v1_{uid}) summarizing the tiers, the
 *     XP and OrangeTix paid, and a one-line explanation. create() only,
 *     so a re-run cannot duplicate it.
 *   - Accounts that look abusive are not paid: held, banned, alt-flagged,
 *     in an abuse-monitor or live device/wallet/ln_conflict cluster, guests
 *     (Auth lookup, fail closed; ln:/nostr: uids count as signed in),
 *     satsHold, linkedBanned, merged accounts, younger than 7 days (oldest
 *     of Auth creationTime and the profile's dates; no known age = held), and
 *     Explorer Platinum/Diamond payees (explorer_review), payable players
 *     above p99 of a counter per account-day (alt_pattern_p99), and still-
 *     payable members of same-day, same-signature groups of 3+ (alt_pattern_sameday).
 *     Their would-be
 *     paying records are written at 0 XP and tagged excludedPendingReview,
 *     so the flip cannot pay them automatically. Review can delete those docs
 *     and repay later. Badge, ban and held flags are re-read inside the tx.
 *   - Badge Collector is not back-paid (its count includes back-pay docs).
 *   - A failed player tx is counted, printed, and the run exits 1.
 *
 * Live families (Timechain TV Watcher, Spark Citizen) are not in this run.
 *
 * Default is a READ-ONLY dry run (aggregates only: no uids, emails or
 * usernames are ever printed or saved). Writing needs all three:
 *   --apply --confirm=GRANDFATHER  and  BQ_GRANDFATHER_LIVE_OK=yes
 *
 *   node functions/scripts/backfill_tier_grandfather.js
 *   node functions/scripts/backfill_tier_grandfather.js --out /tmp/dry.json
 *   node functions/scripts/backfill_tier_grandfather.js --apply --confirm=GRANDFATHER
 */
'use strict';

const path = require('path');
const badgeTiers = require('../src/badgeTiers');
const { profileHoldsBadge } = require('../src/badgeProfile');
const ageGateHeld = require('../src/ageGateHeld');
const guestGate = require('../src/guestGate');
const holds = require('../src/backpayHolds');
const crypto = require('crypto');

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT || 'bitcoin-education-archive';
const PAGE = 300;
const NEW_ACCOUNT_DAYS = 7;
const TOP_N = 10;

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

const LIVE_FAMILIES = ['tctv_watch', 'spark_citizen'];
// Badge Collector counts paying award docs, and back-pay itself adds docs, so a
// re-run would pay more collector tiers (Red Team F1). It earns through the
// normal server path after phase 1, from real paid docs only (see badgeProfile).
const EXCLUDED_FAMILIES = ['badge_collector'];
function backfillFamilies() {
    return Object.keys(badgeTiers.STAGED).filter(function (f) { return LIVE_FAMILIES.indexOf(f) === -1 && EXCLUDED_FAMILIES.indexOf(f) === -1; });
}

function shortUid(uid) {
    return String(uid || '').slice(0, 6) + '…';
}

function parseArgs(argv) {
    const apply = argv.indexOf('--apply') !== -1;
    const confirm = argv.some(function (a) { return a === '--confirm=GRANDFATHER'; });
    return { apply: apply && confirm, applyRequested: apply, confirm: confirm };
}

function holdsLegacyAtOrAbove(user, legacy, n) {
    for (let k = n; k <= 5; k++) {
        const ids = legacy[k] || [];
        for (let i = 0; i < ids.length; i++) if (profileHoldsBadge(user, ids[i])) return true;
    }
    return false;
}

// An older badge or a tier already on the profile means this milestone was
// already paid (or shown as held). Those win over a counter match, so we
// never double-pay.
function alreadyPaidReason(user, id, n, legacy) {
    if (holdsLegacyAtOrAbove(user, legacy, n)) return 'legacy_badge';
    if (profileHoldsBadge(user, id)) return 'profile';
    return null;
}

function qualifyingTiers(user, families) {
    const out = [];
    (families || backfillFamilies()).forEach(function (family) {
        const prog = badgeTiers.progress(family, user) || { tier: 0 };
        const legacy = LEGACY_MAP[family] || {};
        badgeTiers.stagedFamilyIds(family).forEach(function (id) {
            const info = badgeTiers.stagedTierInfo(id);
            const paid = alreadyPaidReason(user, id, info.n, legacy);
            let reason = null;
            if (paid) reason = paid;
            else if (prog.tier >= info.n) reason = 'counter';
            if (reason) out.push({ id: id, family: family, n: info.n, reason: reason, pay: reason === 'counter' });
        });
    });
    return out;
}

function rewardFor(id, reason, excluded) {
    if (reason !== 'counter' || excluded) return { xp: 0, tickets: 0, pay: false };
    const info = badgeTiers.stagedTierInfo(id) || {};
    return { xp: Number(info.xp) || 0, tickets: Number(info.tickets) || 0, pay: true };
}

function grandfatherRecord(adminSdk, id, reason, day, opts) {
    const excluded = !!(opts && opts.excluded);
    const r = rewardFor(id, reason, excluded);
    const rec = {
        awardedAt: adminSdk.firestore.FieldValue.serverTimestamp(),
        badge: id,
        xp: r.xp,
        requestedXp: r.xp,
        tickets: r.tickets,
        day: day,
        source: r.pay ? 'grandfather-backpay' : 'grandfather',
        grandfathered: !r.pay,
        ggSkip: true, // no global-chat GG burst (badgeGg.skipBadgeGg)
        grandfatherReason: reason,
        backfill: true,
        dailyCapBypass: r.pay,
        favorPoint: false,
    };
    if (excluded) rec.excludedPendingReview = true;
    return rec;
}


const NOTICE_PREFIX = 'tier_backpay_v1_';
const NOTICE_EXPLAIN = "Badges now have 5 tiers. We're paying you for milestones you'd already reached.";
const NOTICE_MAX = 180;

// Hashed, not stripped: ln:/nostr: uids keep a unique id, the id is always
// 16 + 32 chars (under the client's 64-char notifSafeId limit), and a uid can
// no longer be read off the notice id.
function backpayNoticeId(uid) {
    return NOTICE_PREFIX + crypto.createHash('sha256').update('tier_backpay_v1|' + String(uid || '')).digest('hex').slice(0, 32);
}
function familyLabel(family) {
    const fam = (badgeTiers.ACTIVE && badgeTiers.ACTIVE[family]) || (badgeTiers.STAGED && badgeTiers.STAGED[family]) || {};
    return fam.label || family;
}
function backpayNoticeItems(paidTiers) {
    return (paidTiers || []).map(function (t) {
        const info = badgeTiers.stagedTierInfo(t.id) || {};
        return { id: t.id, family: t.family, n: t.n || info.n, label: familyLabel(t.family), tierName: info.tierName || '' };
    }).sort(function (a, b) { return (b.n || 0) - (a.n || 0) || String(a.label).localeCompare(String(b.label)); });
}
function backpayNoticeText(items, xp, tickets) {
    const xpN = Math.round(Number(xp) || 0);
    const otN = Math.round(Number(tickets) || 0);
    let rewards = '+' + xpN.toLocaleString('en-US') + ' XP';
    if (otN > 0) rewards += ' and +' + otN.toLocaleString('en-US') + ' OrangeTix';
    const names = (items || []).map(function (it) {
        return String(it.label || it.id || '') + (it.tierName ? ' ' + it.tierName : '');
    }).filter(Boolean);
    const head = NOTICE_EXPLAIN + ' ' + rewards + '. You earned: ';
    if (!names.length) return (NOTICE_EXPLAIN + ' ' + rewards + '.').slice(0, NOTICE_MAX);
    let list = '';
    let shown = 0;
    for (let i = 0; i < names.length; i++) {
        const rest = names.length - (i + 1);
        const candidate = (list ? list + ', ' : '') + names[i];
        const end = rest > 0 ? ' +' + rest + ' more.' : '.';
        if ((head + candidate + end).length <= NOTICE_MAX) {
            list = candidate;
            shown += 1;
            continue;
        }
        if (shown === 0) {
            return (head + names.length + ' badge tier' + (names.length === 1 ? '' : 's') + '.').slice(0, NOTICE_MAX);
        }
        return (head + list + ' +' + (names.length - shown) + ' more.').slice(0, NOTICE_MAX);
    }
    return (head + list + '.').slice(0, NOTICE_MAX);
}
function backpayNoticeData(uid, paidTiers, xp, tickets, timestamp) {
    const list = backpayNoticeItems(paidTiers);
    return {
        recipientId: uid,
        senderId: 'system',
        senderName: 'Bitcoin Quest',
        type: 'reward',
        message: backpayNoticeText(list, xp, tickets),
        targetType: 'badges',
        targetId: 'collection',
        read: false,
        source: 'tier_backpay',
        xp: Math.round(Number(xp) || 0),
        tickets: Math.round(Number(tickets) || 0),
        sats: 0,
        freezes: 0,
        count: list.length,
        icon: '🏅',
        badgeId: null,
        badgeName: null,
        createdAt: timestamp,
        updatedAt: timestamp,
        backpay: true,
        tierIds: list.map(function (it) { return it.id; }),
    };
}

function accountCreatedMs(user) {
    const raw = user && (user.realAccountAt || user.createdAt || user.joinedAt || user.createdAtMs || user.joinDate || user.created);
    if (!raw && raw !== 0) return 0;
    if (typeof raw.toMillis === 'function') return raw.toMillis();
    if (typeof raw === 'number' && raw > 0) return raw < 1e12 ? raw * 1000 : raw;
    if (typeof raw === 'string') {
        const n = Date.parse(raw);
        return Number.isFinite(n) ? n : 0;
    }
    if (raw && typeof raw.seconds === 'number') return raw.seconds * 1000;
    return 0;
}

// Every age the profile and Auth can give us, oldest wins (L1): a wrong or
// missing doc field cannot make an account look newer or older than its Auth
// record by itself. 0 means no known age.
function accountAgeMs(user, authCreatedMs) {
    const u = user || {};
    const found = [];
    ['realAccountAt', 'createdAt', 'joinedAt', 'createdAtMs', 'joinDate', 'created'].forEach(function (k) {
        const ms = accountCreatedMs((function () { const o = {}; o[k] = u[k]; return o; })());
        if (ms > 0) found.push(ms);
    });
    if (Number(authCreatedMs) > 0) found.push(Number(authCreatedMs));
    return found.length ? Math.min.apply(null, found) : 0;
}

// Aggregate signals only. Pure, so tests can cover it without Firestore.
// opts: held, ledgerBanned, now, authCreatedMs, requireAge (no known age = hold),
// guest, monitorHit, liveClusterHit, explorerReview.
function abuseFlags(user, opts) {
    const o = opts || {};
    const u = user || {};
    const now = o.now || Date.now();
    const flags = [];
    if (u.banned === true || u.ban_reason || u.satsDisabled === true || o.ledgerBanned === true) flags.push('banned');
    if (o.held === true) flags.push('held');
    if (u.flagged === true || u.multiAccount === true) flags.push('alt_flagged');
    if (o.monitorHit === true) flags.push('abuse_cluster');
    if (o.liveClusterHit === true) flags.push('abuse_cluster_live');
    if (o.guest === true) flags.push('guest');
    if ((Number(u.satsHold) || 0) > now) flags.push('sats_hold');
    if (u.linkedBanned === true) flags.push('linked_banned');
    if (u.mergedInto || u.mergedFromGuest === true) flags.push('merged');
    const age = accountAgeMs(u, o.authCreatedMs);
    if (age && (now - age) < NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000) flags.push('very_new');
    else if (!age && o.requireAge === true) flags.push('age_unknown');
    if (o.explorerReview === true) flags.push('explorer_review');
    if (o.altPatternP99 === true) flags.push('alt_pattern_p99');
    if (o.altPatternSameday === true) flags.push('alt_pattern_sameday');
    return flags;
}

function loadAdmin() {
    try { return require('../src/firebaseAdmin.js'); } catch (e) { return require(path.join(__dirname, '..', 'node_modules', 'firebase-admin')); }
}

function emptyPayByTier() {
    return {
        Bronze: { records: 0, xp: 0, tickets: 0 },
        Silver: { records: 0, xp: 0, tickets: 0 },
        Gold: { records: 0, xp: 0, tickets: 0 },
        Platinum: { records: 0, xp: 0, tickets: 0 },
        Diamond: { records: 0, xp: 0, tickets: 0 },
    };
}

function summarize(counts, extra) {
    const fams = {};
    Object.keys(counts).forEach(function (id) {
        const info = badgeTiers.stagedTierInfo(id);
        const f = fams[info.family] = fams[info.family] || { tiers: {}, qualify: 0, toWrite: 0, alreadyRecorded: 0, payRecords: 0, payXp: 0, payTickets: 0 };
        f.tiers[info.tierName] = counts[id];
        f.qualify += counts[id].qualify; f.toWrite += counts[id].toWrite; f.alreadyRecorded += counts[id].alreadyRecorded;
        f.payRecords += counts[id].payRecords || 0;
        f.payXp += counts[id].payXp || 0;
        f.payTickets += counts[id].payTickets || 0;
    });
    return Object.assign({ families: fams }, extra);
}

function recordTop(top, amount) {
    top.push(amount);
    top.sort(function (a, b) { return b.xp - a.xp || b.tickets - a.tickets || b.paidTiers - a.paidTiers; });
    if (top.length > TOP_N) top.length = TOP_N;
}

const AUTH_BATCH = 100;

// Auth lookups for payers only. Read-only. Any API failure throws (fail closed).
async function lookupAuth(admin, uids) {
    const out = new Map();
    for (let i = 0; i < uids.length; i += AUTH_BATCH) {
        const chunk = uids.slice(i, i + AUTH_BATCH);
        const res = await admin.auth().getUsers(chunk.map(function (uid) { return { uid: uid }; }));
        res.users.forEach(function (rec) {
            const ms = rec && rec.metadata && rec.metadata.creationTime ? Date.parse(rec.metadata.creationTime) : 0;
            out.set(rec.uid, { found: true, createdMs: Number.isFinite(ms) ? ms : 0, realProvider: guestGate.hasRealProvider(rec) });
        });
    }
    return out;
}

function failCode(e) {
    const c = e && (e.code || e.errorInfo && e.errorInfo.code);
    return String(c == null ? 'error' : c).replace(/[^A-Za-z0-9_./-]/g, '').slice(0, 40) || 'error';
}

function opsFor(row, tiers, snaps, excluded) {
    const ops = [];
    for (let i = 0; i < tiers.length; i++) {
        const t = tiers[i];
        const wouldExclude = t.pay && excluded;
        const r = rewardFor(t.id, t.reason, wouldExclude);
        const op = { ref: row.doc.ref.collection('badge_awards').doc(t.id), t: t, r: r, wouldExclude: wouldExclude, exists: !!(snaps && snaps[i] && snaps[i].exists) };
        if (r.pay) op.item = { id: t.id, family: t.family, n: t.n };
        ops.push(op);
    }
    return ops;
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    if (args.applyRequested && !args.confirm) {
        console.error('--apply also needs --confirm=GRANDFATHER. Nothing written.');
        process.exit(2);
    }
    if (args.apply && PROJECT_ID === 'bitcoin-education-archive' && process.env.BQ_GRANDFATHER_LIVE_OK !== 'yes') {
        console.error('Refusing to write to live without BQ_GRANDFATHER_LIVE_OK=yes (Phil\'s OK). Nothing written.');
        process.exit(2);
    }
    const argOf = function (name) { const i = process.argv.indexOf(name); return i !== -1 ? process.argv[i + 1] : null; };
    const outFile = argOf('--out');
    const admin = loadAdmin();
    const init = { projectId: PROJECT_ID };
    if (process.env.FIREBASE_SA_JSON) init.credential = admin.credential.cert(JSON.parse(process.env.FIREBASE_SA_JSON));
    admin.initializeApp(init);
    const db = admin.firestore();
    const day = require('../src/offsetDay').offsetDateKey(Date.now());
    const legacyIdx = require('../src/badgeTierFamilies').legacyIndex();
    const now = Date.now();

    const held = await ageGateHeld.loadHeld(db);
    if (!held || held.ok !== true) {
        console.error('Held-account list could not be read (' + ((held && held.reason) || 'unreadable') + '). Nothing written. Fail closed.');
        process.exit(1);
    }
    // C2: abuse-monitor clusters (every run file, so earlier members stay held) plus live links. Fail closed.
    let monitor, live;
    try {
        monitor = holds.loadMonitorClusters({ runsDir: argOf('--cluster-runs') || undefined, saltPath: argOf('--cluster-salt') || undefined });
    } catch (e) {
        console.error('Abuse-monitor cluster files could not be read (' + failCode(e) + '). Nothing written. Fail closed.');
        process.exit(1);
    }
    try {
        live = await holds.loadLiveClusters(db);
    } catch (e) {
        console.error('Live cluster collections could not be read (' + failCode(e) + '). Nothing written. Fail closed.');
        process.exit(1);
    }

    console.log('mode', args.apply ? 'APPLY' : 'DRY RUN (read-only)', 'project', PROJECT_ID, 'policy', 'M1-backpay-counter-only');
    console.log('clusters: monitor runs', monitor.files.length, 'newest', monitor.newest, 'newest groups', monitor.groups, 'members (all runs)', monitor.members, '| live clusters', live.clusters, 'live members', live.members.size, JSON.stringify(live.reads));
    const counts = {};
    backfillFamilies().forEach(function (f) {
        badgeTiers.stagedFamilyIds(f).forEach(function (id) {
            counts[id] = { qualify: 0, alreadyRecorded: 0, toWrite: 0, counter: 0, profile: 0, legacy_badge: 0, payRecords: 0, payXp: 0, payTickets: 0, excluded: 0 };
        });
    });
    const zeroBy = function () { const o = {}; holds.HOLD_REASONS.forEach(function (r) { o[r] = 0; }); return o; };
    const extra = {
        usersScanned: 0, usersWithAnyTier: 0, usersWithAnyWrite: 0, awardReads: 0, ledgerReads: 0, authReads: 0, explorerClaimReads: 0,
        olderBadgesHeld: 0, olderBelowBronzeHeld: 0, olderDisplayOnlyHeld: 0, usersWithDisplayOnlyOlder: 0,
        wouldPayRecords: 0, wouldPayXp: 0, wouldPayTickets: 0, wouldZeroRecords: 0,
        excludedUsers: 0, excludedRecords: 0, excludedXp: 0, excludedTickets: 0,
        excludedBy: zeroBy(),
        excludedPrimary: zeroBy(),
        payByTier: emptyPayByTier(),
        topPlayers: [],
        newAccountDays: NEW_ACCOUNT_DAYS,
        policy: 'M1-backpay-counter-only',
        excludedFamilies: EXCLUDED_FAMILIES,
        wouldNotify: 0,
        notes: 'Lifetime points only (not weekly/monthly XP). No Favor. No GG. Badge Collector is not back-paid. Award docs and the one notice per player are create-only (a squatted notice id is overwritten).',
        clusterMatches: { monitorAnyRun: 0, monitorNewestRun: 0, monitorByHid: 0, monitorByPfx: 0, live: 0, liveOnly: 0 },
        explorer: { payees: 0, alreadyHeldOther: 0, newlyHeld: 0, withTiming: 0, noTimingData: 0, burst: 0, normal: 0, maxIn10Buckets: { 'lt10': 0, '10to24': 0, '25to59': 0, '60plus': 0 }, burstWindowMin: holds.EXPLORER_BURST_WINDOW_MS / 60000, burstCount: holds.EXPLORER_BURST_COUNT },
        txFailures: 0, txFailureCodes: {}, noticeOverwritten: 0, heldAtTx: 0,
    };
    let written = 0; let last = null;
    const activeOrStaged = new Set(backfillFamilies());
    const top = [];
    const fams = backfillFamilies();
    const popRatios = {}; fams.forEach(function (f) { popRatios[f] = []; });
    const cands = [];
    const pendingWrites = [];
    for (;;) {
        let q = db.collection('users').orderBy(admin.firestore.FieldPath.documentId()).limit(PAGE);
        if (last) q = q.startAfter(last);
        const snap = await q.get();
        if (snap.empty) break;
        const pageRows = [];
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
            // Population ratios for the p99 check (doc age only, floor 1 day).
            const docAge = accountAgeMs(user, 0);
            if (docAge) {
                const ageDays = Math.max(1, (now - docAge) / 86400000);
                fams.forEach(function (f) {
                    const p = badgeTiers.progress(f, user);
                    if (p && p.value > 0) popRatios[f].push(p.value / ageDays);
                });
            }
            const tiers = qualifyingTiers(user);
            if (!tiers.length) continue;
            extra.usersWithAnyTier += 1;
            pageRows.push({ doc: doc, user: user, tiers: tiers });
        }
        // Award docs first: only players with an unrecorded paying tier need the extra reads.
        for (const row of pageRows) {
            const refs = row.tiers.map(function (t) { return row.doc.ref.collection('badge_awards').doc(t.id); });
            row.snaps = await db.getAll.apply(db, refs);
            extra.awardReads += refs.length;
            row.payRow = row.tiers.some(function (t, i) { return t.pay && !row.snaps[i].exists; });
        }
        const payRows = pageRows.filter(function (row) { return row.payRow; });
        const ledgerSnaps = {};
        let authMap = new Map();
        if (payRows.length) {
            const lrefs = payRows.map(function (row) { return db.collection('faucet_ledger').doc(row.doc.id); });
            const lsnaps = await db.getAll.apply(db, lrefs);
            extra.ledgerReads += lrefs.length;
            payRows.forEach(function (row, i) { ledgerSnaps[row.doc.id] = lsnaps[i]; });
            try {
                authMap = await lookupAuth(admin, payRows.map(function (row) { return row.doc.id; }));
            } catch (e) {
                console.error('Auth lookup failed (' + failCode(e) + '). Nothing more written. Fail closed.');
                process.exit(1);
            }
            extra.authReads += payRows.length;
        }
        for (const row of pageRows) {
            const tiers = row.tiers;
            const snaps = row.snaps;
            const uid = row.doc.id;
            let flags = [];
            let explorerPayee = false;
            if (row.payRow) {
                const auth = authMap.get(uid) || { found: false, createdMs: 0, realProvider: false };
                const guest = !guestGate.isCustomTokenUid(uid) && !(auth.found && auth.realProvider);
                const mh = holds.matchMonitorCluster(monitor, uid);
                const liveHit = live.members.has(uid);
                const ledger = ledgerSnaps[uid];
                const ledgerBanned = !!(ledger && ledger.exists && ledger.data() && ledger.data().banned === true);
                const baseOpts = {
                    held: ageGateHeld.isHeldUid(uid, held),
                    ledgerBanned: ledgerBanned,
                    now: now,
                    authCreatedMs: auth.createdMs,
                    requireAge: true,
                    guest: guest,
                    monitorHit: mh.any,
                    liveClusterHit: liveHit,
                };
                flags = abuseFlags(row.user, baseOpts);
                row.authCreatedMs = auth.createdMs;
                row.baseOpts = baseOpts;
                if (mh.any) { extra.clusterMatches.monitorAnyRun += 1; if (mh.newest) extra.clusterMatches.monitorNewestRun += 1; if (mh.byHid) extra.clusterMatches.monitorByHid += 1; if (mh.byPfx) extra.clusterMatches.monitorByPfx += 1; }
                if (liveHit) { extra.clusterMatches.live += 1; if (!mh.any) extra.clusterMatches.liveOnly += 1; }
                // C1: Explorer Platinum / Diamond payees go to manual review.
                explorerPayee = tiers.some(function (t, i) { return t.pay && t.family === 'explorer' && t.n >= 4 && !snaps[i].exists; });
                if (explorerPayee) {
                    extra.explorer.payees += 1;
                    if (flags.length) extra.explorer.alreadyHeldOther += 1; else extra.explorer.newlyHeld += 1;
                    const times = await holds.explorerClaimTimes(db, uid);
                    extra.explorerClaimReads += 1;
                    const st = holds.explorerTiming(times);
                    if (st.class === 'no_timing_data') extra.explorer.noTimingData += 1;
                    else {
                        extra.explorer.withTiming += 1;
                        if (st.class === 'burst') extra.explorer.burst += 1; else extra.explorer.normal += 1;
                        const b = extra.explorer.maxIn10Buckets;
                        if (st.maxIn10 >= 60) b['60plus'] += 1; else if (st.maxIn10 >= 25) b['25to59'] += 1; else if (st.maxIn10 >= 10) b['10to24'] += 1; else b.lt10 += 1;
                    }
                    flags = abuseFlags(row.user, Object.assign({}, baseOpts, { explorerReview: true }));
                    row.baseOpts = Object.assign({}, baseOpts, { explorerReview: true });
                }
            }
            const excluded = flags.length > 0;
            let wroteAny = false;
            let playerXp = 0, playerTickets = 0, playerPaid = 0, playerZero = 0;
            let potXp = 0, potTickets = 0, potTiers = 0;
            const diamondFams = [];
            let countedExcludeUser = false;
            const planOps = [];
            for (let i = 0; i < tiers.length; i++) {
                const t = tiers[i];
                const c = counts[t.id];
                c.qualify += 1; c[t.reason] += 1;
                if (snaps[i].exists) { c.alreadyRecorded += 1; continue; }
                c.toWrite += 1; wroteAny = true;
                const wouldExclude = t.pay && excluded;
                const r = rewardFor(t.id, t.reason, wouldExclude);
                if (t.pay) {
                    const full = rewardFor(t.id, t.reason, false);
                    potXp += full.xp; potTickets += full.tickets; potTiers += 1;
                    if (t.n === 5) diamondFams.push(t.family);
                }
                if (r.pay) {
                    c.payRecords += 1; c.payXp += r.xp; c.payTickets += r.tickets;
                    extra.wouldPayRecords += 1; extra.wouldPayXp += r.xp; extra.wouldPayTickets += r.tickets;
                    const info = badgeTiers.stagedTierInfo(t.id);
                    const bucket = extra.payByTier[info.tierName];
                    bucket.records += 1; bucket.xp += r.xp; bucket.tickets += r.tickets;
                    playerXp += r.xp; playerTickets += r.tickets; playerPaid += 1;
                } else {
                    extra.wouldZeroRecords += 1;
                    playerZero += 1;
                    if (wouldExclude) {
                        c.excluded += 1;
                        extra.excludedRecords += 1;
                        const withheld = rewardFor(t.id, t.reason, false);
                        extra.excludedXp += withheld.xp; extra.excludedTickets += withheld.tickets;
                        if (!countedExcludeUser) {
                            extra.excludedUsers += 1;
                            countedExcludeUser = true;
                            flags.forEach(function (f) { extra.excludedBy[f] += 1; });
                            extra.excludedPrimary[holds.HOLD_REASONS.find(function (f) { return flags.indexOf(f) !== -1; })] += 1;
                        }
                    }
                }
                planOps.push({ t: t, r: r });
            }
            if (playerPaid > 0) {
                extra.wouldNotify += 1;
                recordTop(top, { xp: playerXp, tickets: playerTickets, paidTiers: playerPaid, zeroTiers: playerZero });
            }
            let cand = null;
            if (potTiers > 0) {
                const best = accountAgeMs(row.user, row.authCreatedMs || 0);
                const ageDays = best ? Math.max(1, (now - best) / 86400000) : 0;
                const ratios = {};
                if (ageDays) fams.forEach(function (f) { const p = badgeTiers.progress(f, row.user); if (p && p.value > 0) ratios[f] = p.value / ageDays; });
                const paid = planOps.filter(function (op) { return op.r.pay; }).map(function (op) {
                    const info = badgeTiers.stagedTierInfo(op.t.id) || {};
                    return { id: op.t.id, xp: op.r.xp, tickets: op.r.tickets, tierName: info.tierName };
                });
                cand = { sig: potXp + '|' + potTickets + '|' + potTiers, xp: potXp, day: best ? Math.floor(best / 86400000) : null, dia: diamondFams, payable: !excluded && playerPaid > 0, ratios: ratios, paid: paid, playerXp: playerXp, playerTickets: playerTickets, playerPaid: playerPaid, playerZero: playerZero };
                cands.push(cand);
            }
            if (wroteAny) extra.usersWithAnyWrite += 1;
            if (planOps.length) pendingWrites.push({ row: row, tiers: tiers, excluded: excluded, baseOpts: row.baseOpts, planOps: planOps, cand: cand });
        }
        last = snap.docs[snap.docs.length - 1];
        if (snap.size < PAGE) break;
    }
    extra.topPlayers = top.map(function (p, i) { return { rank: i + 1, xp: p.xp, tickets: p.tickets, paidTiers: p.paidTiers, zeroTiers: p.zeroTiers }; });
    extra.candidateReport = candidateReport(cands, popRatios);
    extra.patternHolds = applyAltPatternHolds(extra, counts, cands);
    pendingWrites.forEach(function (pw) {
        const c = pw.cand;
        if (!c || !c.patternFlags || !c.patternFlags.length) return;
        pw.excluded = true;
        pw.baseOpts = Object.assign({}, pw.baseOpts || {}, {
            altPatternP99: c.patternFlags.indexOf('alt_pattern_p99') !== -1,
            altPatternSameday: c.patternFlags.indexOf('alt_pattern_sameday') !== -1,
        });
        if (pw.row) pw.row.baseOpts = pw.baseOpts;
        // Recompute pay vs lock now that the player is held.
        pw.planOps = opsFor(pw.row, pw.tiers, null, true).map(function (op) { return { t: op.t, r: op.r, wouldExclude: op.wouldExclude }; });
    });
    if (args.apply) {
        for (const pw of pendingWrites) {
            const row = pw.row; const tiers = pw.tiers; const excluded = pw.excluded; const planOps = pw.planOps; const uid = row.doc.id;
            try {
                    const res = await db.runTransaction(async function (tx) {
                        // Re-read everything the hold decision depends on, inside the tx (F9).
                        const freshUserSnap = await tx.get(row.doc.ref);
                        const freshLedgerSnap = await tx.get(db.collection('faucet_ledger').doc(uid));
                        const freshHeldSnap = await tx.get(db.collection(ageGateHeld.DOC_COLLECTION).doc(ageGateHeld.DOC_ID));
                        const freshHeld = ageGateHeld.parseHeldDoc(freshHeldSnap.exists ? freshHeldSnap.data() : null);
                        if (!freshHeld.ok) throw Object.assign(new Error('held list unreadable'), { code: 'held-unreadable' });
                        const freshUser = freshUserSnap.exists ? (freshUserSnap.data() || {}) : {};
                        const freshLedgerBanned = !!(freshLedgerSnap.exists && freshLedgerSnap.data() && freshLedgerSnap.data().banned === true);
                        const freshFlags = abuseFlags(freshUser, Object.assign({}, pw.baseOpts || {}, {
                            held: ageGateHeld.isHeldUid(uid, freshHeld) || (pw.baseOpts && pw.baseOpts.held === true),
                            ledgerBanned: freshLedgerBanned || (pw.baseOpts && pw.baseOpts.ledgerBanned === true),
                            now: Date.now(),
                        }));
                        const txExcluded = excluded || freshFlags.length > 0;
                        const allOps = opsFor(row, tiers, null, txExcluded);
                        const awardSnaps = [];
                        for (let i = 0; i < allOps.length; i++) awardSnaps.push(await tx.get(allOps[i].ref));
                        const hasPay = allOps.some(function (op, i) { return op.r.pay && !awardSnaps[i].exists; });
                        const noticeRef = hasPay ? db.collection('notifications').doc(backpayNoticeId(uid)) : null;
                        const noticeSnap = noticeRef ? await tx.get(noticeRef) : null;
                        let xp = 0, tickets = 0, nCreated = 0;
                        const paidIds = [];
                        const paidItems = [];
                        for (let i = 0; i < allOps.length; i++) {
                            if (awardSnaps[i].exists) continue;
                            const op = allOps[i];
                            tx.create(op.ref, grandfatherRecord(admin, op.t.id, op.t.reason, day, { excluded: op.wouldExclude }));
                            nCreated += 1;
                            if (op.r.pay) {
                                xp += op.r.xp; tickets += op.r.tickets;
                                paidIds.push(op.t.id);
                                paidItems.push(op.item);
                            }
                        }
                        let overwritten = 0;
                        if (paidIds.length) {
                            const upd = {
                                points: admin.firestore.FieldValue.increment(xp),
                                payingBadgeCount: admin.firestore.FieldValue.increment(paidIds.length),
                                visibleBadges: admin.firestore.FieldValue.arrayUnion.apply(null, paidIds),
                            };
                            if (tickets > 0) upd.orangeTickets = admin.firestore.FieldValue.increment(tickets);
                            tx.update(row.doc.ref, upd);
                            if (noticeRef && noticeSnap) {
                                const ts = admin.firestore.FieldValue.serverTimestamp();
                                const data = backpayNoticeData(uid, paidItems, xp, tickets, ts);
                                if (!noticeSnap.exists) tx.create(noticeRef, data);
                                else if ((noticeSnap.data() || {}).source !== 'tier_backpay') { tx.set(noticeRef, data); overwritten = 1; }
                            }
                        }
                        return { created: nCreated, overwritten: overwritten, heldAtTx: (!excluded && txExcluded) ? 1 : 0 };
                    });
                    written += res.created;
                    extra.noticeOverwritten += res.overwritten;
                    extra.heldAtTx += res.heldAtTx;
                } catch (e) {
                    extra.txFailures += 1;
                    const code = failCode(e);
                    extra.txFailureCodes[code] = (extra.txFailureCodes[code] || 0) + 1;
                    planOps.forEach(function (op) {
                        const c = counts[op.t.id];
                        c.toWrite -= 1; c.alreadyRecorded += 1;
                        if (op.r.pay) { c.payRecords -= 1; c.payXp -= op.r.xp; c.payTickets -= op.r.tickets; }
                    });
                }
        }
    }
    const summary = summarize(counts, extra);
    summary.mode = args.apply ? 'apply' : 'dry-run';
    summary.phase = badgeTiers.CONSOLIDATION_PHASE;
    summary.finishedAt = new Date().toISOString();
    console.log('users scanned', extra.usersScanned);
    Object.keys(counts).forEach(function (id) {
        const c = counts[id]; const info = badgeTiers.stagedTierInfo(id);
        if (!c.qualify) return;
        console.log(id, info.tierName, 'qualify', c.qualify, '(counter', c.counter + ', profile', c.profile + ', legacy', c.legacy_badge + ')', 'already', c.alreadyRecorded, args.apply ? 'written' : 'would write', c.toWrite, 'pay', c.payRecords, 'xp', c.payXp, 'ot', c.payTickets, 'excluded', c.excluded);
    });
    const publicTotals = {
        usersScanned: extra.usersScanned,
        usersWithAnyTier: extra.usersWithAnyTier,
        wouldPayRecords: extra.wouldPayRecords,
        wouldPayXp: extra.wouldPayXp,
        wouldPayTickets: extra.wouldPayTickets,
        wouldZeroRecords: extra.wouldZeroRecords,
        excludedUsers: extra.excludedUsers,
        excludedRecords: extra.excludedRecords,
        excludedXp: extra.excludedXp,
        excludedTickets: extra.excludedTickets,
        excludedBy: extra.excludedBy,
        excludedPrimary: extra.excludedPrimary,
        payByTier: extra.payByTier,
        topPlayers: extra.topPlayers,
        olderBadgesHeld: extra.olderBadgesHeld,
        olderBelowBronzeHeld: extra.olderBelowBronzeHeld,
        olderDisplayOnlyHeld: extra.olderDisplayOnlyHeld,
        usersWithDisplayOnlyOlder: extra.usersWithDisplayOnlyOlder,
        awardReads: extra.awardReads,
        ledgerReads: extra.ledgerReads,
        authReads: extra.authReads,
        explorerClaimReads: extra.explorerClaimReads,
        wouldNotify: extra.wouldNotify,
        clusterMatches: extra.clusterMatches,
        explorer: extra.explorer,
        candidateReport: extra.candidateReport,
        patternHolds: extra.patternHolds,
        txFailures: extra.txFailures,
        txFailureCodes: extra.txFailureCodes,
        noticeOverwritten: extra.noticeOverwritten,
        heldAtTx: extra.heldAtTx,
    };
    console.log('totals', JSON.stringify(publicTotals));
    if (outFile) require('fs').writeFileSync(outFile, JSON.stringify(summary, null, 2), { mode: 0o600 });
    console.log(args.apply ? ('written ' + written) : 'No writes made.');
    console.log('tx failures', extra.txFailures);
    if (extra.txFailures > 0) {
        console.error('FAILED: ' + extra.txFailures + ' player transaction(s) did not complete. Re-run is safe (create-only); nothing was retried.');
        process.exitCode = 1;
    }
}

// Count-only reports on the would-pay candidates (no uids). Red Team / Spam C1.
// Assign alt_pattern_p99 / alt_pattern_sameday to still-payable candidates.
// sameSignature3plus alone is not a hold. Mutates c.patternFlags only (not c.payable).
function assignPatternHolds(cands, popRatios) {
    const pop = popRatios || {};
    const p99 = {};
    Object.keys(pop).forEach(function (f) { p99[f] = holds.percentile(pop[f].slice().sort(function (a, b) { return a - b; }), 0.99); });
    const dayGroups = {};
    (cands || []).forEach(function (c) {
        c.patternFlags = [];
        if (c.day != null) (dayGroups[c.day + '#' + c.sig] = dayGroups[c.day + '#' + c.sig] || []).push(c);
    });
    (cands || []).forEach(function (c) {
        if (!c.payable) return;
        let above = false;
        Object.keys(c.ratios || {}).forEach(function (f) {
            if (pop[f] && pop[f].length >= 20 && c.ratios[f] > p99[f]) above = true;
        });
        if (above) c.patternFlags.push('alt_pattern_p99');
    });
    Object.keys(dayGroups).forEach(function (k) {
        if (dayGroups[k].length < 3) return;
        dayGroups[k].forEach(function (c) {
            if (!c.payable) return;
            if (c.patternFlags.indexOf('alt_pattern_sameday') === -1) c.patternFlags.push('alt_pattern_sameday');
        });
    });
    return p99;
}

function candidateReport(cands, popRatios) {
    assignPatternHolds(cands, popRatios);
    const totalXp = cands.reduce(function (s, c) { return s + c.xp; }, 0);
    const bySig = {};
    cands.forEach(function (c) { (bySig[c.sig] = bySig[c.sig] || []).push(c); });
    const sig3 = Object.keys(bySig).filter(function (k) { return bySig[k].length >= 3; });
    const sig3Players = sig3.reduce(function (s, k) { return s + bySig[k].length; }, 0);
    const sig3Xp = sig3.reduce(function (s, k) { return s + bySig[k].reduce(function (a, c) { return a + c.xp; }, 0); }, 0);
    const sig3Payable = sig3.reduce(function (s, k) { return s + bySig[k].filter(function (c) { return c.payable; }).length; }, 0);
    const dayGroups = {};
    cands.forEach(function (c) { if (c.day != null) (dayGroups[c.day + '#' + c.sig] = dayGroups[c.day + '#' + c.sig] || []).push(c); });
    const d2 = Object.keys(dayGroups).filter(function (k) { return dayGroups[k].length >= 2; });
    const d3 = Object.keys(dayGroups).filter(function (k) { return dayGroups[k].length >= 3; });
    const d3Cands = d3.reduce(function (a, k) { return a.concat(dayGroups[k]); }, []);
    const d3Payable = d3Cands.filter(function (c) { return c.payable; }).length;
    const d3PayableAfter = d3Cands.filter(function (c) { return c.payable && !(c.patternFlags && c.patternFlags.length); }).length;
    const p99 = {};
    Object.keys(popRatios || {}).forEach(function (f) { p99[f] = holds.percentile((popRatios[f] || []).slice().sort(function (a, b) { return a - b; }), 0.99); });
    const above = {}; let aboveAny = 0; let aboveAnyPayable = 0; let aboveAnyPayableAfter = 0;
    cands.forEach(function (c) {
        let any = false;
        Object.keys(c.ratios || {}).forEach(function (f) {
            if (popRatios[f] && popRatios[f].length >= 20 && c.ratios[f] > p99[f]) { above[f] = (above[f] || 0) + 1; any = true; }
        });
        if (any) {
            aboveAny += 1;
            if (c.payable) {
                aboveAnyPayable += 1;
                if (!(c.patternFlags && c.patternFlags.length)) aboveAnyPayableAfter += 1;
            }
        }
    });
    const dia = {};
    cands.forEach(function (c) { (c.dia || []).forEach(function (f) { dia[f] = (dia[f] || 0) + 1; }); });
    const diaShared = {}; Object.keys(dia).forEach(function (f) { if (dia[f] >= 2) diaShared[f] = dia[f]; });
    const p99Held = cands.filter(function (c) { return c.payable && c.patternFlags && c.patternFlags.indexOf('alt_pattern_p99') !== -1; }).length;
    const dayHeld = cands.filter(function (c) { return c.payable && c.patternFlags && c.patternFlags.indexOf('alt_pattern_sameday') !== -1; }).length;
    const eitherHeld = cands.filter(function (c) { return c.payable && c.patternFlags && c.patternFlags.length; }).length;
    return {
        candidates: cands.length,
        payableAfterHolds: cands.filter(function (c) { return c.payable; }).length,
        payableAfterPatternHolds: cands.filter(function (c) { return c.payable && !(c.patternFlags && c.patternFlags.length); }).length,
        sameSignature3plus: { signatures: sig3.length, players: sig3Players, payableAfterHolds: sig3Payable, xpShare: totalXp ? Math.round(1000 * sig3Xp / totalXp) / 10 : 0 },
        sameDayAndSignature: {
            groups2plus: d2.length,
            players2plus: d2.reduce(function (s, k) { return s + dayGroups[k].length; }, 0),
            groups3plus: d3.length,
            players3plus: d3.reduce(function (s, k) { return s + dayGroups[k].length; }, 0),
            payableAfterHolds: d3Payable,
            payableAfterPatternHolds: d3PayableAfter,
        },
        aboveP99PerAge: { playersAboveAnyCounter: aboveAny, ofWhichPayableAfterHolds: aboveAnyPayable, ofWhichPayableAfterPatternHolds: aboveAnyPayableAfter, byFamily: above },
        diamondFamilyShared: diaShared,
        patternHoldTargets: { alt_pattern_p99: p99Held, alt_pattern_sameday: dayHeld, either: eitherHeld },
    };
}

// Move still-payable pattern-hold targets from would-pay into excluded (whole-player lock).
// Call after candidateReport so the "payable before this change" counts are already recorded.
function applyAltPatternHolds(extra, counts, cands) {
    const newly = { users: 0, records: 0, xp: 0, tickets: 0, alt_pattern_p99: 0, alt_pattern_sameday: 0, both: 0 };
    (cands || []).forEach(function (c) {
        if (!c.payable || !c.patternFlags || !c.patternFlags.length) return;
        const hasP = c.patternFlags.indexOf('alt_pattern_p99') !== -1;
        const hasD = c.patternFlags.indexOf('alt_pattern_sameday') !== -1;
        if (hasP) newly.alt_pattern_p99 += 1;
        if (hasD) newly.alt_pattern_sameday += 1;
        if (hasP && hasD) newly.both += 1;
        c.payable = false;
        newly.users += 1;
        extra.excludedUsers += 1;
        extra.wouldNotify -= 1;
        c.patternFlags.forEach(function (f) { extra.excludedBy[f] = (extra.excludedBy[f] || 0) + 1; });
        const primary = holds.HOLD_REASONS.find(function (f) { return c.patternFlags.indexOf(f) !== -1; });
        if (primary) extra.excludedPrimary[primary] = (extra.excludedPrimary[primary] || 0) + 1;
        (c.paid || []).forEach(function (p) {
            const ct = counts[p.id];
            if (ct) {
                ct.payRecords -= 1; ct.payXp -= p.xp; ct.payTickets -= p.tickets;
                ct.excluded += 1;
            }
            extra.wouldPayRecords -= 1; extra.wouldPayXp -= p.xp; extra.wouldPayTickets -= p.tickets;
            extra.wouldZeroRecords += 1;
            extra.excludedRecords += 1;
            extra.excludedXp += p.xp; extra.excludedTickets += p.tickets;
            const bucket = extra.payByTier && extra.payByTier[p.tierName];
            if (bucket) { bucket.records -= 1; bucket.xp -= p.xp; bucket.tickets -= p.tickets; }
            newly.records += 1; newly.xp += p.xp; newly.tickets += p.tickets;
        });
    });
    const newTop = [];
    (cands || []).forEach(function (c) {
        if (c.payable && c.playerPaid > 0) recordTop(newTop, { xp: c.playerXp, tickets: c.playerTickets, paidTiers: c.playerPaid, zeroTiers: c.playerZero });
    });
    extra.topPlayers = newTop.map(function (p, i) { return { rank: i + 1, xp: p.xp, tickets: p.tickets, paidTiers: p.paidTiers, zeroTiers: p.zeroTiers }; });
    return newly;
}

module.exports = {
    LIVE_FAMILIES: LIVE_FAMILIES,
    NEW_ACCOUNT_DAYS: NEW_ACCOUNT_DAYS,
    summarize: summarize,
    backfillFamilies: backfillFamilies,
    qualifyingTiers: qualifyingTiers,
    alreadyPaidReason: alreadyPaidReason,
    rewardFor: rewardFor,
    grandfatherRecord: grandfatherRecord,
    abuseFlags: abuseFlags,
    accountCreatedMs: accountCreatedMs,
    accountAgeMs: accountAgeMs,
    EXCLUDED_FAMILIES: EXCLUDED_FAMILIES,
    opsFor: opsFor,
    candidateReport: candidateReport,
    assignPatternHolds: assignPatternHolds,
    applyAltPatternHolds: applyAltPatternHolds,
    parseArgs: parseArgs,
    shortUid: shortUid,
    LEGACY_MAP: LEGACY_MAP,
    NOTICE_EXPLAIN: NOTICE_EXPLAIN,
    NOTICE_MAX: NOTICE_MAX,
    backpayNoticeId: backpayNoticeId,
    backpayNoticeText: backpayNoticeText,
    backpayNoticeData: backpayNoticeData,
    backpayNoticeItems: backpayNoticeItems,
};

if (require.main === module) {
    main().catch(function (e) { console.error('failed:', e && e.message); process.exit(1); });
}
