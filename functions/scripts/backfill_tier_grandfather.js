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
 *   - Accounts that look abusive (held, banned, alt-flagged, or younger
 *     than 7 days) are not paid. Their would-be paying records are written
 *     at 0 XP and tagged excludedPendingReview, so the flip cannot pay
 *     them automatically. Review can delete those docs and repay later.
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

function noticeSafeId(uid) {
    return String(uid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
}
function backpayNoticeId(uid) {
    return NOTICE_PREFIX + noticeSafeId(uid);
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

// Aggregate signals only. Pure, so tests can cover it without Firestore.
function abuseFlags(user, opts) {
    const o = opts || {};
    const u = user || {};
    const flags = [];
    if (u.banned === true || u.ban_reason || u.satsDisabled === true || o.ledgerBanned === true) flags.push('banned');
    if (o.held === true) flags.push('held');
    if (u.flagged === true || u.multiAccount === true) flags.push('alt_flagged');
    const created = accountCreatedMs(u);
    const now = o.now || Date.now();
    if (created && (now - created) < NEW_ACCOUNT_DAYS * 24 * 60 * 60 * 1000) flags.push('very_new');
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
    const outIdx = process.argv.indexOf('--out');
    const outFile = outIdx !== -1 ? process.argv[outIdx + 1] : null;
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

    console.log('mode', args.apply ? 'APPLY' : 'DRY RUN (read-only)', 'project', PROJECT_ID, 'policy', 'M1-backpay-counter-only');
    const counts = {};
    backfillFamilies().forEach(function (f) {
        badgeTiers.stagedFamilyIds(f).forEach(function (id) {
            counts[id] = { qualify: 0, alreadyRecorded: 0, toWrite: 0, counter: 0, profile: 0, legacy_badge: 0, payRecords: 0, payXp: 0, payTickets: 0, excluded: 0 };
        });
    });
    const extra = {
        usersScanned: 0, usersWithAnyTier: 0, usersWithAnyWrite: 0, awardReads: 0, ledgerReads: 0,
        olderBadgesHeld: 0, olderBelowBronzeHeld: 0, olderDisplayOnlyHeld: 0, usersWithDisplayOnlyOlder: 0,
        wouldPayRecords: 0, wouldPayXp: 0, wouldPayTickets: 0, wouldZeroRecords: 0,
        excludedUsers: 0, excludedRecords: 0, excludedXp: 0, excludedTickets: 0,
        excludedBy: { banned: 0, held: 0, alt_flagged: 0, very_new: 0 },
        payByTier: emptyPayByTier(),
        topPlayers: [],
        newAccountDays: NEW_ACCOUNT_DAYS,
        policy: 'M1-backpay-counter-only',
        wouldNotify: 0,
        notes: 'Lifetime points only (not weekly/monthly XP). No Favor. No GG. Award docs and the one notice per player are create-only.',
    };
    let written = 0; let last = null;
    const activeOrStaged = new Set(backfillFamilies());
    const top = [];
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
            const tiers = qualifyingTiers(user);
            if (!tiers.length) continue;
            extra.usersWithAnyTier += 1;
            pageRows.push({ doc: doc, user: user, tiers: tiers });
        }
        const maybePay = pageRows.filter(function (row) { return row.tiers.some(function (t) { return t.pay; }); });
        const ledgerSnaps = {};
        if (maybePay.length) {
            const lrefs = maybePay.map(function (row) { return db.collection('faucet_ledger').doc(row.doc.id); });
            const lsnaps = await db.getAll.apply(db, lrefs);
            extra.ledgerReads += lrefs.length;
            maybePay.forEach(function (row, i) { ledgerSnaps[row.doc.id] = lsnaps[i]; });
        }
        for (const row of pageRows) {
            const tiers = row.tiers;
            const refs = tiers.map(function (t) { return row.doc.ref.collection('badge_awards').doc(t.id); }); // collection('badge_awards').doc(t.id)
            const snaps = await db.getAll.apply(db, refs);
            extra.awardReads += refs.length;
            const ledger = ledgerSnaps[row.doc.id];
            const ledgerBanned = !!(ledger && ledger.exists && ledger.data() && ledger.data().banned === true);
            const flags = abuseFlags(row.user, {
                held: ageGateHeld.isHeldUid(row.doc.id, held),
                ledgerBanned: ledgerBanned,
                now: now,
            });
            const excluded = flags.length > 0;
            let wroteAny = false;
            let playerXp = 0, playerTickets = 0, playerPaid = 0, playerZero = 0;
            let countedExcludeUser = false;
            const paidOps = []; const zeroOps = [];
            for (let i = 0; i < tiers.length; i++) {
                const t = tiers[i];
                const c = counts[t.id];
                c.qualify += 1; c[t.reason] += 1;
                const ref = refs[i];
                if (snaps[i].exists) { c.alreadyRecorded += 1; continue; }
                c.toWrite += 1; wroteAny = true;
                const wouldExclude = t.pay && excluded;
                const r = rewardFor(t.id, t.reason, wouldExclude);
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
                        }
                    }
                }
                const op = { ref: ref, t: t, r: r, wouldExclude: wouldExclude };
                if (r.pay) paidOps.push(Object.assign({ item: { id: t.id, family: t.family, n: t.n } }, op));
                else zeroOps.push(op);
            }
            if (playerPaid > 0) {
                extra.wouldNotify += 1;
                recordTop(top, { xp: playerXp, tickets: playerTickets, paidTiers: playerPaid, zeroTiers: playerZero });
            }
            if (wroteAny) extra.usersWithAnyWrite += 1;
            if (args.apply && (paidOps.length || zeroOps.length)) {
                const allOps = paidOps.concat(zeroOps);
                try {
                    const created = await db.runTransaction(async function (tx) {
                        const awardSnaps = [];
                        for (let i = 0; i < allOps.length; i++) awardSnaps.push(await tx.get(allOps[i].ref));
                        const noticeRef = paidOps.length ? db.collection('notifications').doc(backpayNoticeId(row.doc.id)) : null;
                        const noticeSnap = noticeRef ? await tx.get(noticeRef) : null;
                        let xp = 0, tickets = 0;
                        const paidIds = [];
                        const paidItems = [];
                        let nCreated = 0;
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
                        if (paidIds.length) {
                            const upd = {
                                points: admin.firestore.FieldValue.increment(xp),
                                payingBadgeCount: admin.firestore.FieldValue.increment(paidIds.length),
                                visibleBadges: admin.firestore.FieldValue.arrayUnion.apply(null, paidIds),
                            };
                            if (tickets > 0) upd.orangeTickets = admin.firestore.FieldValue.increment(tickets);
                            tx.update(row.doc.ref, upd);
                            if (noticeRef && noticeSnap && !noticeSnap.exists) {
                                const ts = admin.firestore.FieldValue.serverTimestamp();
                                tx.create(noticeRef, backpayNoticeData(row.doc.id, paidItems, xp, tickets, ts));
                            }
                        }
                        return nCreated;
                    });
                    written += created;
                } catch (e) {
                    allOps.forEach(function (op) {
                        const c = counts[op.t.id];
                        c.toWrite -= 1; c.alreadyRecorded += 1;
                        if (op.r.pay) { c.payRecords -= 1; c.payXp -= op.r.xp; c.payTickets -= op.r.tickets; }
                    });
                }
            }
        }
        last = snap.docs[snap.docs.length - 1];
        if (snap.size < PAGE) break;
    }
    extra.topPlayers = top.map(function (p, i) { return { rank: i + 1, xp: p.xp, tickets: p.tickets, paidTiers: p.paidTiers, zeroTiers: p.zeroTiers }; });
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
        payByTier: extra.payByTier,
        topPlayers: extra.topPlayers,
        olderBadgesHeld: extra.olderBadgesHeld,
        olderBelowBronzeHeld: extra.olderBelowBronzeHeld,
        olderDisplayOnlyHeld: extra.olderDisplayOnlyHeld,
        usersWithDisplayOnlyOlder: extra.usersWithDisplayOnlyOlder,
        awardReads: extra.awardReads,
        ledgerReads: extra.ledgerReads,
        wouldNotify: extra.wouldNotify,
    };
    console.log('totals', JSON.stringify(publicTotals));
    if (outFile) require('fs').writeFileSync(outFile, JSON.stringify(summary, null, 2));
    console.log(args.apply ? ('written ' + written) : 'No writes made.');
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
