'use strict';

// One-time daily-streak restore for eligible returning players (RLDA-92).
// Restores the stored streak count only. Pays nothing for restored days.
// Pure helpers plus a small apply planner. No network I/O lives here.

const { currentStreak, nextVisitStreak, applyStreakUpdate, shiftDateKey, dayDiff } = require('./streakBoard');

const SNAPSHOT_DAY = '2026-11-18';
const UNBROKEN_VISIT = '2026-11-19';
const WINDOW_START = '2026-12-03';
const WINDOW_END = '2026-12-31';
const OUTAGE_LAST_DAY = '2026-12-02';
// End of the Dec 31 ET reward day (5 AM UTC on Jan 1).
const EXPIRE_AT_MS = Date.parse('2027-01-01T05:00:00.000Z');
// Accounts created on or after Nov 19, 00:00 ET do not qualify.
const CREATED_CUTOFF_MS = Date.parse('2026-11-19T05:00:00.000Z');
const MIN_STREAK = 2;
const QUALIFIER_COLLECTION = 'streak_restore_qualifiers';
const RESTORED_AT_FIELD = 'outageStreakRestoredAt';

const MILESTONE_TICKETS = {
    7: 3,
    30: 10,
    100: 25,
    365: 50
};

// Fields the restore must never write, clear, extend, or reset.
const PROTECTED_FIELDS = [
    'satsHold', 'multiAccount', 'banned', 'ban_reason', 'flagged', 'flag_reason',
    'claimReq', 'created', 'createdAt', 'streakFreezes', 'streakFreezesUsed',
    'sats', 'satsEarned', 'satsWithdrawn', 'satsDisabled', 'pendingOverflow',
    'orangeTickets', 'tickets', 'points', 'xp', 'weeklyXP', 'monthlyXP',
    'premium', 'isAdmin', 'role', 'admin', 'email', 'known_ips', 'fingerprint',
    'withdrawals_disabled', 'fraudScore', 'lastSatsClaim', '_pendingClaim',
    'pointsClaimed', 'pointsExchanged'
];

const ALLOWED_RESTORE_FIELDS = [
    'streak', RESTORED_AT_FIELD
];

function whole(value) {
    const n = Math.floor(Number(value) || 0);
    return n > 0 ? n : 0;
}

function stampMillis(value) {
    if (value == null || value === '') return 0;
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return value < 1e12 ? Math.floor(value * 1000) : Math.floor(value);
    }
    if (typeof value === 'string') {
        const parsed = Date.parse(value);
        return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    }
    if (typeof value.toMillis === 'function') {
        const ms = value.toMillis();
        return Number.isFinite(ms) && ms > 0 ? ms : 0;
    }
    if (typeof value === 'object') {
        const seconds = value._seconds != null ? value._seconds : value.seconds;
        if (typeof seconds === 'number' && seconds > 0) {
            const nanos = value._nanoseconds || value.nanoseconds || 0;
            return seconds * 1000 + Math.floor(Number(nanos) / 1e6);
        }
    }
    return 0;
}

function createdMs(user) {
    if (!user || typeof user !== 'object') return 0;
    const fromCreated = stampMillis(user.created);
    if (fromCreated) return fromCreated;
    return stampMillis(user.createdAt);
}

function lastVisitKey(user) {
    return user && user.lastVisit ? String(user.lastVisit).slice(0, 10) : '';
}

function isGuestAccount(user) {
    if (!user || typeof user !== 'object') return true;
    if (user.isAnonymous === true || user.guest === true || user.anonymous === true) return true;
    return false;
}

function inRestoreWindow(todayKey) {
    const day = String(todayKey || '');
    return day >= WINDOW_START && day <= WINDOW_END;
}

function qualifierExpired(qualifier, nowMs) {
    if (!qualifier) return true;
    const exp = stampMillis(qualifier.expireAt);
    if (!exp) return true;
    return (Number(nowMs) || Date.now()) >= exp;
}

// Strict snapshot rule: lastVisit is Nov 18 or Nov 19, or Nov 17 with a freeze.
function snapshotVisitAllowed(snapshotUser) {
    const visit = lastVisitKey(snapshotUser);
    if (visit === SNAPSHOT_DAY || visit === UNBROKEN_VISIT) return true;
    if (visit === '2026-11-17' && whole(snapshotUser && snapshotUser.streakFreezes) > 0) return true;
    return false;
}

function snapshotRestoredStreak(snapshotUser) {
    if (!snapshotVisitAllowed(snapshotUser)) return 0;
    const stored = whole(snapshotUser && snapshotUser.streak);
    if (stored < MIN_STREAK) return 0;
    const visit = lastVisitKey(snapshotUser);
    if (visit === UNBROKEN_VISIT) return stored;
    if (currentStreak(snapshotUser, SNAPSHOT_DAY) < MIN_STREAK) return 0;
    return stored;
}

// Skip accounts that kept the snapshot streak going with a check-in on or
// after Nov 19 (they got through the start of the outage, then later lapsed).
// A later lastVisit with a short stored streak is a return after a break, not
// a survived-outage skip. lastVisit is the recorded check-in on the user doc.
function recordedVisitKey(user) {
    return lastVisitKey(user);
}

function continuedThroughOutageStart(snapshotUser, user) {
    if (!user) return false;
    const restored = snapshotRestoredStreak(snapshotUser);
    if (restored < MIN_STREAK) return false;
    const visit = recordedVisitKey(user);
    const snapVisit = lastVisitKey(snapshotUser);
    // A check-in on or after Nov 19, after the snapshot's last counted day,
    // that still holds at least the snapshot streak: they got through the
    // start of the outage and only later lapsed.
    if (!visit || visit < UNBROKEN_VISIT) return false;
    if (!snapVisit || visit <= snapVisit) return false;
    return whole(user.streak) >= restored;
}

function survivedOutage(snapshotUser, currentUser, outageEndUser) {
    return continuedThroughOutageStart(snapshotUser, currentUser)
        || continuedThroughOutageStart(snapshotUser, outageEndUser);
}

function createdBeforeCutoff(user) {
    const ms = createdMs(user);
    return ms > 0 && ms < CREATED_CUTOFF_MS;
}

function expectedUnbrokenStreak(snapshotUser, currentDayKey) {
    const restored = snapshotRestoredStreak(snapshotUser);
    if (!restored) return 0;
    const visit = lastVisitKey(snapshotUser);
    const diff = dayDiff(visit, currentDayKey);
    if (diff == null || diff < 0) return restored;
    return restored + diff;
}

function stillUnbroken(snapshotUser, currentUser, currentDayKey) {
    const actual = currentStreak(currentUser, currentDayKey);
    if (actual <= 0) return false;
    return actual >= expectedUnbrokenStreak(snapshotUser, currentDayKey);
}

function alreadyRestored(currentUser) {
    return !!(currentUser && stampMillis(currentUser[RESTORED_AT_FIELD]));
}

// Strict rule: snapshot lastVisit must be Nov 18 or Nov 19, or Nov 17 with a freeze.
// lastVisit of Nov 19 is unbroken; outage days are not added.
// Skip deleted (no current record), already-restored, still-unbroken,
// anyone who continued the snapshot streak through a check-in on or after
// Nov 19 (survived the outage, then later lapsed), and anyone whose
// effective current streak is already >= the restored value.
function classifyPair(snapshotUser, currentUser, currentDayKey, opts) {
    const options = opts || {};
    if (!snapshotUser) return { action: 'skip', reason: 'no-snapshot' };
    if (isGuestAccount(snapshotUser) || (currentUser && isGuestAccount(currentUser))) {
        return { action: 'skip', reason: 'guest' };
    }
    if (!createdBeforeCutoff(snapshotUser) && !(currentUser && createdBeforeCutoff(currentUser))) {
        if (!createdMs(snapshotUser) && !(currentUser && createdMs(currentUser))) {
            return { action: 'skip', reason: 'no-created' };
        }
        return { action: 'skip', reason: 'created-on-or-after-cutoff' };
    }
    if (!snapshotVisitAllowed(snapshotUser)) {
        return { action: 'skip', reason: 'missed-before-outage' };
    }
    const restored = snapshotRestoredStreak(snapshotUser);
    if (restored < MIN_STREAK) return { action: 'skip', reason: 'streak-too-small' };
    if (!currentUser) return { action: 'skip', reason: 'deleted' };
    if (alreadyRestored(currentUser) && !options.allowAlreadyFlagged) {
        return { action: 'skip', reason: 'already-restored' };
    }
    if (stillUnbroken(snapshotUser, currentUser, currentDayKey)) {
        return { action: 'skip', reason: 'still-unbroken' };
    }
    const live = currentStreak(currentUser, currentDayKey);
    if (live >= restored) return { action: 'skip', reason: 'current-already-longer' };
    if (survivedOutage(snapshotUser, currentUser, options.outageEndUser)) {
        return { action: 'skip', reason: 'survived-outage' };
    }
    const currentAlive = live > 0;
    return {
        action: 'qualify',
        reason: currentAlive ? 'broken-returned-shorter' : 'broken-not-returned-or-lapsed',
        restoredStreak: restored,
        currentStreak: live,
        currentAlive: currentAlive
    };
}

function assertPatchSafe(patch, extraAllowed) {
    const allowed = {};
    ALLOWED_RESTORE_FIELDS.concat(extraAllowed || []).forEach(function (k) { allowed[k] = true; });
    Object.keys(patch || {}).forEach(function (key) {
        if (PROTECTED_FIELDS.indexOf(key) !== -1) {
            throw new Error('restore patch must not touch protected field');
        }
        if (!allowed[key]) {
            throw new Error('restore patch has unexpected field');
        }
    });
    return patch;
}

// Script-time write for an already-alive shorter streak. Does not spend a
// freeze, does not pay rewards, and does not change lastVisit.
function restoreCountPatch(currentUser, restoredStreak, nowMs) {
    const restored = whole(restoredStreak);
    if (!currentUser || restored < MIN_STREAK) return null;
    if (alreadyRestored(currentUser)) return null;
    const live = whole(currentUser.streak);
    const patch = {};
    if (live < restored) patch.streak = restored;
    // Only streak and the once-flag. bestStreak and bestStreakAt are left
    // to the normal visit path and are never written here.
    patch[RESTORED_AT_FIELD] = Number(nowMs) || Date.now();
    return assertPatchSafe(patch);
}

function qualifierDoc(restoredStreak, nowMs) {
    return {
        restoredStreak: whole(restoredStreak),
        expireAt: EXPIRE_AT_MS,
        windowStart: WINDOW_START,
        windowEnd: WINDOW_END,
        writtenAt: Number(nowMs) || Date.now()
    };
}

function readQualifierStreak(qualifier, nowMs) {
    if (!qualifier || qualifierExpired(qualifier, nowMs)) return 0;
    return whole(qualifier.restoredStreak);
}

// Milestone Orange Tickets. For everyone except accounts restored by this
// path, payment matches gh-pages today: if the new count equals a ticket
// tier, pay it, even if the player has reached that tier before.
// Restored accounts (outageStreakRestoredAt set, or restored: true for the
// visit that applies the restore) also check whether the tier was already
// granted, via prior bestStreak or an explicit granted map. A first-time
// reach on a real visit still pays. This path never grants sats; sats stay
// behind the existing paid-only claim gates.
function isRestoredAccount(userOrOpts) {
    const opts = userOrOpts || {};
    if (opts.restored === true) return true;
    if (stampMillis(opts.outageStreakRestoredAt) > 0) return true;
    if (stampMillis(opts[RESTORED_AT_FIELD]) > 0) return true;
    return false;
}

function milestoneTickets(newStreak, priorBestStreak, opts) {
    const streak = whole(newStreak);
    const amount = MILESTONE_TICKETS[streak];
    if (!amount) return 0;
    if (!isRestoredAccount(opts)) return amount;
    if (whole(priorBestStreak) >= streak) return 0;
    if (opts && opts.alreadyGranted && opts.alreadyGranted[streak]) return 0;
    return amount;
}

function planVisit(user, todayKey, qualifier, nowMs) {
    const today = String(todayKey || '');
    const base = user || {};
    const result = {
        restoreApplied: false,
        alreadyVisited: lastVisitKey(base) === today,
        userForVisit: base,
        restoredStreak: 0,
        notice: null
    };
    if (!inRestoreWindow(today)) return result;
    if (alreadyRestored(base)) return result;
    const restored = readQualifierStreak(qualifier, nowMs);
    if (restored < MIN_STREAK) return result;
    const live = currentStreak(base, today);
    if (live >= restored) return result;

    if (result.alreadyVisited) {
        result.restoreApplied = true;
        result.restoredStreak = restored;
        result.userForVisit = Object.assign({}, base, { streak: restored });
        result.notice = 'Your streak is back. Sorry about the sign-in trouble.';
        return result;
    }

    // Bridge the gap in memory only: pretends the last counted day was
    // yesterday so today's visit continues the restored count and does not
    // spend a freeze on outage days.
    const bridged = Object.assign({}, base, {
        streak: restored,
        lastVisit: shiftDateKey(today, -1)
    });
    result.restoreApplied = true;
    result.restoredStreak = restored;
    result.userForVisit = bridged;
    result.notice = 'Your streak is back. Sorry about the sign-in trouble.';
    return result;
}

function visitRestoreFields(nowMs) {
    const patch = {};
    patch[RESTORED_AT_FIELD] = Number(nowMs) || Date.now();
    return assertPatchSafe(patch, [RESTORED_AT_FIELD]);
}

function alreadyVisitedRestorePatch(currentUser, restoredStreak, nowMs) {
    const restored = whole(restoredStreak);
    if (restored < MIN_STREAK) return null;
    const patch = restoreCountPatch(currentUser, restored, nowMs);
    return patch;
}

function holdsUntouched(before, after) {
    const left = before || {};
    const right = after || {};
    for (let i = 0; i < PROTECTED_FIELDS.length; i++) {
        const key = PROTECTED_FIELDS[i];
        if (JSON.stringify(left[key]) !== JSON.stringify(right[key])) return false;
    }
    return true;
}

function parseArgs(argv) {
    const args = {
        apply: false,
        cleanup: false,
        shred: false,
        rollback: false,
        confirmPhilOk: false,
        help: false,
        input: '',
        jobDir: '',
        currentDay: '',
        project: ''
    };
    const list = argv || [];
    for (let i = 0; i < list.length; i++) {
        const arg = list[i];
        if (arg === '--apply') args.apply = true;
        else if (arg === '--cleanup') args.cleanup = true;
        else if (arg === '--shred') args.shred = true;
        else if (arg === '--rollback') args.rollback = true;
        else if (arg === '--confirm-phil-ok') args.confirmPhilOk = true;
        else if (arg === '--help' || arg === '-h') args.help = true;
        else if (arg === '--input' && list[i + 1]) { args.input = list[++i]; }
        else if (arg.indexOf('--input=') === 0) args.input = arg.slice(8);
        else if (arg === '--job-dir' && list[i + 1]) { args.jobDir = list[++i]; }
        else if (arg.indexOf('--job-dir=') === 0) args.jobDir = arg.slice(10);
        else if (arg === '--current-day' && list[i + 1]) { args.currentDay = list[++i]; }
        else if (arg.indexOf('--current-day=') === 0) args.currentDay = arg.slice(14);
        else if (arg === '--project' && list[i + 1]) { args.project = list[++i]; }
        else if (arg.indexOf('--project=') === 0) args.project = arg.slice(10);
    }
    return args;
}

function applyAllowed(args) {
    return !!(args && args.apply && args.confirmPhilOk);
}

function cleanupAllowed(args) {
    return !!(args && args.cleanup && args.confirmPhilOk);
}

function shredAllowed(args) {
    return !!(args && args.shred && args.confirmPhilOk);
}

function rollbackAllowed(args) {
    return !!(args && args.rollback && args.confirmPhilOk);
}

// Qualifier ids covered by a rollback file: explicit qualifierIds, plus
// every uid in entries. Never prints the ids; callers log counts only.
function rollbackQualifierIds(payload) {
    const ids = [];
    const seen = Object.create(null);
    function add(id) {
        if (!id || seen[id]) return;
        seen[id] = true;
        ids.push(id);
    }
    const data = payload || {};
    (data.qualifierIds || []).forEach(add);
    (data.entries || []).forEach(function (entry) {
        add(entry && entry.uid);
    });
    return ids;
}

function rollbackUserPatch(entry) {
    const prior = (entry && entry.prior) || {};
    const patch = { streak: prior.streak };
    patch[RESTORED_AT_FIELD] = prior.outageStreakRestoredAt == null
        ? null
        : prior.outageStreakRestoredAt;
    return patch;
}

// Dry-run lists counts (and, for tests, the covered ids). Apply restores
// each entry's prior streak and flag, then deletes the covered qualifier docs.
async function applyRollback(payload, db, opts) {
    const apply = !!(opts && opts.apply);
    const entries = ((payload && payload.entries) || []).filter(function (entry) {
        return !!(entry && entry.uid);
    });
    const qualifierIds = rollbackQualifierIds(payload);
    const result = {
        wouldRestoreUsers: entries.length,
        wouldDeleteQualifiers: qualifierIds.length,
        restoredUsers: 0,
        deletedQualifiers: 0,
        skippedMissingUsers: 0,
        skippedMissingQualifiers: 0,
        qualifierIds: qualifierIds.slice()
    };
    if (!apply) return result;
    if (!db) throw new Error('missing db');
    for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const current = await db.getUser(entry.uid);
        if (!current) {
            result.skippedMissingUsers++;
            continue;
        }
        await db.setUser(entry.uid, rollbackUserPatch(entry));
        result.restoredUsers++;
    }
    for (let i = 0; i < qualifierIds.length; i++) {
        const id = qualifierIds[i];
        const existing = await db.getQualifier(id);
        if (!existing) {
            result.skippedMissingQualifiers++;
            continue;
        }
        await db.deleteQualifier(id);
        result.deletedQualifiers++;
    }
    return result;
}

async function cleanupExpired(db, nowMs, opts) {
    const options = opts || {};
    const apply = options.apply === true;
    const now = Number(nowMs) || Date.now();
    const rows = await db.listQualifiers();
    let expired = 0;
    let kept = 0;
    const toDelete = [];
    (rows || []).forEach(function (row) {
        if (qualifierExpired(row && row.data, now)) {
            expired++;
            if (row && row.id) toDelete.push(row.id);
        } else {
            kept++;
        }
    });
    let deleted = 0;
    if (apply) {
        for (let i = 0; i < toDelete.length; i++) {
            await db.deleteQualifier(toDelete[i]);
            deleted++;
        }
    }
    return {
        scanned: (rows || []).length,
        expired: expired,
        kept: kept,
        wouldDelete: expired,
        deleted: deleted
    };
}

function emptyTotals() {
    return {
        scannedSnapshot: 0,
        qualified: 0,
        skippedDeleted: 0,
        skippedMissedBefore: 0,
        skippedLonger: 0,
        skippedUnbroken: 0,
        skippedSurvivedOutage: 0,
        skippedOther: 0,
        wouldWriteQualifiers: 0,
        wouldWriteStreaks: 0,
        writtenQualifiers: 0,
        writtenStreaks: 0,
        skippedAlreadyWritten: 0,
        totalRestoredDays: 0
    };
}

function planRecords(snapshotUsers, currentUsers, currentDayKey, opts) {
    const options = opts || {};
    const outageEndUsers = options.outageEndUsers || null;
    const totals = emptyTotals();
    const qualified = [];
    const ids = Object.keys(snapshotUsers || {});
    totals.scannedSnapshot = ids.length;
    ids.forEach(function (id) {
        const snap = snapshotUsers[id];
        const current = Object.prototype.hasOwnProperty.call(currentUsers || {}, id)
            ? currentUsers[id]
            : null;
        const outageEndUser = outageEndUsers && Object.prototype.hasOwnProperty.call(outageEndUsers, id)
            ? outageEndUsers[id]
            : null;
        const verdict = classifyPair(snap, current, currentDayKey, { outageEndUser: outageEndUser });
        if (verdict.action !== 'qualify') {
            if (verdict.reason === 'deleted') totals.skippedDeleted++;
            else if (verdict.reason === 'missed-before-outage') totals.skippedMissedBefore++;
            else if (verdict.reason === 'current-already-longer') totals.skippedLonger++;
            else if (verdict.reason === 'still-unbroken') totals.skippedUnbroken++;
            else if (verdict.reason === 'survived-outage') totals.skippedSurvivedOutage++;
            else totals.skippedOther++;
            return;
        }
        totals.qualified++;
        totals.totalRestoredDays += verdict.restoredStreak;
        totals.wouldWriteQualifiers++;
        const writeStreakNow = verdict.currentAlive === true;
        if (writeStreakNow) totals.wouldWriteStreaks++;
        qualified.push({
            id: id,
            restoredStreak: verdict.restoredStreak,
            currentStreak: verdict.currentStreak,
            writeStreakNow: writeStreakNow,
            reason: verdict.reason
        });
    });
    return { totals: totals, qualified: qualified };
}

// Incremental, idempotent application against a fake or real db-like object:
// db.getUser(id), db.setUser(id, patch), db.getQualifier(id), db.setQualifier(id, doc)
async function applyPlans(plans, db, nowMs, opts) {
    const options = opts || {};
    const apply = options.apply === true;
    const totals = Object.assign(emptyTotals(), plans.totals || {});
    const rollback = [];
    const writtenIds = [];
    const qualifierIds = [];
    const rows = plans.qualified || [];
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const current = await db.getUser(row.id);
        if (!current) {
            totals.skippedDeleted++;
            totals.wouldWriteQualifiers = Math.max(0, totals.wouldWriteQualifiers - 1);
            if (row.writeStreakNow) totals.wouldWriteStreaks = Math.max(0, totals.wouldWriteStreaks - 1);
            totals.qualified = Math.max(0, totals.qualified - 1);
            continue;
        }
        const existingQ = await db.getQualifier(row.id);
        const qSame = existingQ
            && whole(existingQ.restoredStreak) === whole(row.restoredStreak)
            && stampMillis(existingQ.expireAt) === EXPIRE_AT_MS;
        const alreadyFlag = alreadyRestored(current);
        const live = currentStreak(current, options.currentDayKey || '');
        if (live >= row.restoredStreak) {
            if (qSame && (alreadyFlag || !row.writeStreakNow)) {
                totals.skippedAlreadyWritten++;
                continue;
            }
        }
        const prior = {
            streak: current.streak,
            bestStreak: current.bestStreak,
            bestStreakAt: current.bestStreakAt == null ? null : current.bestStreakAt,
            outageStreakRestoredAt: current[RESTORED_AT_FIELD] == null ? null : current[RESTORED_AT_FIELD],
            satsHold: current.satsHold,
            multiAccount: current.multiAccount,
            claimReq: current.claimReq,
            streakFreezes: current.streakFreezes
        };
        if (!apply) continue;
        if (!qSame) {
            await db.setQualifier(row.id, qualifierDoc(row.restoredStreak, nowMs));
            totals.writtenQualifiers++;
            qualifierIds.push(row.id);
        } else {
            totals.skippedAlreadyWritten++;
        }
        if (row.writeStreakNow && !alreadyFlag && live < row.restoredStreak && live > 0) {
            const patch = restoreCountPatch(current, row.restoredStreak, nowMs);
            if (patch) {
                rollback.push({ uid: row.id, prior: prior, next: patch });
                await db.setUser(row.id, patch);
                totals.writtenStreaks++;
                writtenIds.push(row.id);
            }
        }
    }
    return { totals: totals, rollback: rollback, written: writtenIds.length, qualifierIds: qualifierIds };
}

function totalsForLog(totals, mode) {
    return {
        mode: mode,
        scannedSnapshot: totals.scannedSnapshot,
        qualified: totals.qualified,
        skippedDeleted: totals.skippedDeleted,
        skippedMissedBefore: totals.skippedMissedBefore,
        skippedLonger: totals.skippedLonger,
        skippedUnbroken: totals.skippedUnbroken,
        skippedSurvivedOutage: totals.skippedSurvivedOutage,
        skippedOther: totals.skippedOther,
        wouldWriteQualifiers: totals.wouldWriteQualifiers,
        wouldWriteStreaks: totals.wouldWriteStreaks,
        writtenQualifiers: totals.writtenQualifiers,
        writtenStreaks: totals.writtenStreaks,
        skippedAlreadyWritten: totals.skippedAlreadyWritten,
        totalRestoredDays: totals.totalRestoredDays
    };
}

module.exports = {
    SNAPSHOT_DAY: SNAPSHOT_DAY,
    UNBROKEN_VISIT: UNBROKEN_VISIT,
    WINDOW_START: WINDOW_START,
    WINDOW_END: WINDOW_END,
    OUTAGE_LAST_DAY: OUTAGE_LAST_DAY,
    EXPIRE_AT_MS: EXPIRE_AT_MS,
    CREATED_CUTOFF_MS: CREATED_CUTOFF_MS,
    MIN_STREAK: MIN_STREAK,
    QUALIFIER_COLLECTION: QUALIFIER_COLLECTION,
    RESTORED_AT_FIELD: RESTORED_AT_FIELD,
    MILESTONE_TICKETS: MILESTONE_TICKETS,
    PROTECTED_FIELDS: PROTECTED_FIELDS,
    whole: whole,
    stampMillis: stampMillis,
    createdMs: createdMs,
    inRestoreWindow: inRestoreWindow,
    qualifierExpired: qualifierExpired,
    snapshotVisitAllowed: snapshotVisitAllowed,
    snapshotRestoredStreak: snapshotRestoredStreak,
    survivedOutage: survivedOutage,
    classifyPair: classifyPair,
    assertPatchSafe: assertPatchSafe,
    restoreCountPatch: restoreCountPatch,
    qualifierDoc: qualifierDoc,
    milestoneTickets: milestoneTickets,
    planVisit: planVisit,
    visitRestoreFields: visitRestoreFields,
    alreadyVisitedRestorePatch: alreadyVisitedRestorePatch,
    holdsUntouched: holdsUntouched,
    parseArgs: parseArgs,
    applyAllowed: applyAllowed,
    cleanupAllowed: cleanupAllowed,
    shredAllowed: shredAllowed,
    rollbackAllowed: rollbackAllowed,
    rollbackQualifierIds: rollbackQualifierIds,
    rollbackUserPatch: rollbackUserPatch,
    applyRollback: applyRollback,
    cleanupExpired: cleanupExpired,
    isRestoredAccount: isRestoredAccount,
    planRecords: planRecords,
    applyPlans: applyPlans,
    totalsForLog: totalsForLog,
    applyStreakUpdate: applyStreakUpdate,
    nextVisitStreak: nextVisitStreak
};
