#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const restore = require('../functions/src/outageStreakRestore');
const script = require('../functions/scripts/apply_outage_streak_restore');
const streakBoard = require('../functions/src/streakBoard');

const root = path.join(__dirname, '..');
function read(name) {
    return fs.readFileSync(path.join(root, name), 'utf8');
}

let passed = 0;
let failed = 0;
function test(name, fn) {
    const run = fn && fn.constructor && fn.constructor.name === 'AsyncFunction'
        ? fn()
        : Promise.resolve().then(fn);
    return run.then(function () {
        console.log('✅ ' + name);
        passed++;
    }).catch(function (e) {
        console.log('❌ ' + name + ': ' + (e && e.message ? e.message : e));
        failed++;
    });
}

const CREATED = '2026-10-01T12:00:00.000Z';
const CURRENT_DAY = '2026-12-02';
const TODAY = '2026-12-03';
const NOW = Date.parse('2026-12-03T16:00:00.000Z');

function snap(extra) {
    return Object.assign({
        streak: 4,
        lastVisit: '2026-11-18',
        bestStreak: 4,
        created: CREATED,
        streakFreezes: 1,
        satsHold: 1700000000000,
        multiAccount: true,
        claimReq: { chatAt: 1 }
    }, extra || {});
}

function cur(extra) {
    return Object.assign({
        streak: 1,
        lastVisit: '2026-12-01',
        bestStreak: 4,
        created: CREATED,
        streakFreezes: 1,
        satsHold: 1700000000000,
        multiAccount: true,
        claimReq: { chatAt: 1 }
    }, extra || {});
}

const queue = [];
function add(name, fn) { queue.push(test(name, fn)); }

add('strict rule qualifies lastVisit Nov 18 or Nov 19 and rejects a miss before the window', function () {
    const ok18 = restore.classifyPair(snap(), cur(), CURRENT_DAY);
    assert.strictEqual(ok18.action, 'qualify');
    assert.strictEqual(ok18.restoredStreak, 4);

    const ok19 = restore.classifyPair(snap({ lastVisit: '2026-11-19', streak: 80 }), cur({ streak: 2, lastVisit: '2026-12-01', bestStreak: 80 }), CURRENT_DAY);
    assert.strictEqual(ok19.action, 'qualify');
    assert.strictEqual(ok19.restoredStreak, 80);

    const missed = restore.classifyPair(snap({ lastVisit: '2026-11-17', streak: 5, streakFreezes: 1 }), cur(), CURRENT_DAY);
    assert.strictEqual(missed.action, 'skip');
    assert.strictEqual(missed.reason, 'missed-before-outage');
});

add('Nov 19 lastVisit counts as unbroken and does not subtract a day', function () {
    assert.strictEqual(restore.snapshotRestoredStreak(snap({ lastVisit: '2026-11-19', streak: 12 })), 12);
});

add('skip-if-longer does not shorten a rebuilt streak', function () {
    const verdict = restore.classifyPair(
        snap({ streak: 4, lastVisit: '2026-11-18' }),
        cur({ streak: 9, lastVisit: '2026-12-02', bestStreak: 9 }),
        CURRENT_DAY
    );
    assert.strictEqual(verdict.action, 'skip');
    assert.strictEqual(verdict.reason, 'current-already-longer');
});

add('deleted accounts are excluded', function () {
    const verdict = restore.classifyPair(snap(), null, CURRENT_DAY);
    assert.strictEqual(verdict.action, 'skip');
    assert.strictEqual(verdict.reason, 'deleted');
});

add('still-unbroken accounts are not restored', function () {
    // Snapshot 4 on Nov 19, current day Dec 2 is 13 days later, expected 17.
    const verdict = restore.classifyPair(
        snap({ lastVisit: '2026-11-19', streak: 4 }),
        cur({ streak: 17, lastVisit: '2026-12-02', bestStreak: 17 }),
        CURRENT_DAY
    );
    assert.strictEqual(verdict.action, 'skip');
    assert.strictEqual(verdict.reason, 'still-unbroken');
});

add('accounts created on or after Nov 19 ET are excluded', function () {
    const verdict = restore.classifyPair(
        snap({ created: '2026-11-19T05:00:00.000Z' }),
        cur({ created: '2026-11-19T05:00:00.000Z' }),
        CURRENT_DAY
    );
    assert.strictEqual(verdict.action, 'skip');
    assert.strictEqual(verdict.reason, 'created-on-or-after-cutoff');
});

add('hold, claim-gate, freeze, and age fields stay untouched on a restore patch', function () {
    const user = cur({ streak: 1, lastVisit: '2026-12-02' });
    const patch = restore.restoreCountPatch(user, 4, NOW);
    assert.ok(patch);
    assert.strictEqual(patch.streak, 4);
    assert.strictEqual(patch.outageStreakRestoredAt, NOW);
    restore.assertPatchSafe(patch);
    const after = Object.assign({}, user, patch);
    assert.ok(restore.holdsUntouched(user, after));
    assert.strictEqual(after.satsHold, user.satsHold);
    assert.strictEqual(after.multiAccount, true);
    assert.deepStrictEqual(after.claimReq, user.claimReq);
    assert.strictEqual(after.streakFreezes, 1);
    assert.strictEqual(after.created, user.created);
});

add('assertPatchSafe rejects a write that would touch a hold or claim field', function () {
    assert.throws(function () {
        restore.assertPatchSafe({ streak: 4, satsHold: 0 });
    });
    assert.throws(function () {
        restore.assertPatchSafe({ streak: 4, multiAccount: false });
    });
    assert.throws(function () {
        restore.assertPatchSafe({ streak: 4, claimReq: {} });
    });
    assert.throws(function () {
        restore.assertPatchSafe({ streak: 4, orangeTickets: 3 });
    });
});

add('restore itself pays no milestone tickets, and a later reward checks prior grant not just the count', function () {
    // Restoring to 7 must not pay, even though the count equals a ticket tier.
    assert.strictEqual(restore.milestoneTickets(7, 7), 0);
    assert.strictEqual(restore.milestoneTickets(7, 80), 0);
    assert.strictEqual(restore.milestoneTickets(30, 80), 0);
    // A real visit that first reaches 7 still pays.
    assert.strictEqual(restore.milestoneTickets(7, 6), 3);
    // An explicit already-granted flag also blocks payment.
    assert.strictEqual(restore.milestoneTickets(7, 3, { 7: true }), 0);
    // No sats are defined on this table.
    assert.strictEqual(restore.milestoneTickets(3, 2), 0);
    assert.strictEqual(restore.milestoneTickets(60, 10), 0);
});

add('visit plan bridges the gap without spending a freeze and then continues today', function () {
    const user = cur({ streak: 1, lastVisit: '2026-11-20', streakFreezes: 2 });
    const qualifier = restore.qualifierDoc(4, NOW);
    const planned = restore.planVisit(user, TODAY, qualifier, NOW);
    assert.strictEqual(planned.restoreApplied, true);
    assert.strictEqual(planned.alreadyVisited, false);
    assert.strictEqual(planned.userForVisit.lastVisit, '2026-12-02');
    assert.strictEqual(planned.userForVisit.streak, 4);
    const step = streakBoard.nextVisitStreak(planned.userForVisit, TODAY);
    assert.strictEqual(step.streak, 5);
    assert.strictEqual(step.usedFreeze, false);
    assert.strictEqual(user.streakFreezes, 2);
    assert.strictEqual(restore.milestoneTickets(step.streak, user.bestStreak), 0);
});

add('already-visited restore writes the count only and fires no rewards', function () {
    const user = cur({ streak: 1, lastVisit: TODAY, bestStreak: 7 });
    const planned = restore.planVisit(user, TODAY, restore.qualifierDoc(7, NOW), NOW);
    assert.strictEqual(planned.restoreApplied, true);
    assert.strictEqual(planned.alreadyVisited, true);
    assert.strictEqual(planned.userForVisit.streak, 7);
    assert.strictEqual(restore.milestoneTickets(7, user.bestStreak), 0);
    const patch = restore.alreadyVisitedRestorePatch(user, 7, NOW);
    assert.strictEqual(patch.streak, 7);
    assert.ok(!Object.prototype.hasOwnProperty.call(patch, 'orangeTickets'));
    assert.ok(restore.holdsUntouched(user, Object.assign({}, user, patch)));
});

add('after the window, or without a qualifier, the visit plan is a no-op', function () {
    const user = cur();
    const late = restore.planVisit(user, '2027-01-01', restore.qualifierDoc(4, NOW), Date.parse('2027-01-01T06:00:00.000Z'));
    assert.strictEqual(late.restoreApplied, false);
    const none = restore.planVisit(user, TODAY, null, NOW);
    assert.strictEqual(none.restoreApplied, false);
    const expired = restore.planVisit(user, TODAY, { restoredStreak: 4, expireAt: Date.parse('2026-12-01T00:00:00.000Z') }, NOW);
    assert.strictEqual(expired.restoreApplied, false);
});

add('parseArgs: dry-run is the default and --apply requires --confirm-phil-ok', function () {
    const dry = restore.parseArgs([]);
    assert.strictEqual(dry.apply, false);
    assert.strictEqual(restore.applyAllowed(dry), false);
    const applyOnly = restore.parseArgs(['--apply']);
    assert.strictEqual(applyOnly.apply, true);
    assert.strictEqual(restore.applyAllowed(applyOnly), false);
    const both = restore.parseArgs(['--apply', '--confirm-phil-ok', '--input', '/tmp/x.json']);
    assert.strictEqual(restore.applyAllowed(both), true);
});

add('planRecords uses the strict rule and reports totals only', function () {
    const snapshotUsers = {
        'ok-a': snap({ streak: 4, lastVisit: '2026-11-18' }),
        'ok-b': snap({ streak: 80, lastVisit: '2026-11-19', bestStreak: 80 }),
        'missed': snap({ streak: 5, lastVisit: '2026-11-17', streakFreezes: 1 }),
        'gone': snap({ streak: 6, lastVisit: '2026-11-18' }),
        'longer': snap({ streak: 3, lastVisit: '2026-11-18' }),
        'unbroken': snap({ streak: 4, lastVisit: '2026-11-19' })
    };
    const currentUsers = {
        'ok-a': cur({ streak: 1, lastVisit: '2026-12-01', bestStreak: 4 }),
        'ok-b': cur({ streak: 2, lastVisit: '2026-12-01', bestStreak: 80 }),
        'missed': cur({ streak: 1, lastVisit: '2026-12-01' }),
        'longer': cur({ streak: 10, lastVisit: '2026-12-02', bestStreak: 10 }),
        'unbroken': cur({ streak: 17, lastVisit: '2026-12-02', bestStreak: 17 })
    };
    const planned = restore.planRecords(snapshotUsers, currentUsers, CURRENT_DAY);
    assert.strictEqual(planned.totals.qualified, 2);
    assert.strictEqual(planned.totals.skippedMissedBefore, 1);
    assert.strictEqual(planned.totals.skippedDeleted, 1);
    assert.strictEqual(planned.totals.skippedLonger, 1);
    assert.strictEqual(planned.totals.skippedUnbroken, 1);
    assert.strictEqual(planned.totals.totalRestoredDays, 84);
    const log = JSON.stringify(restore.totalsForLog(planned.totals, 'dry-run'));
    assert.ok(log.indexOf('ok-a') === -1);
    assert.ok(log.indexOf('ok-b') === -1);
});

add('apply is incremental, idempotent, and leaves holds alone on a re-run', async function () {
    const snapshotUsers = {
        'alive-short': snap({ streak: 4, lastVisit: '2026-11-18' }),
        'not-back': snap({ streak: 8, lastVisit: '2026-11-19', bestStreak: 8 })
    };
    const currentUsers = {
        'alive-short': cur({ streak: 1, lastVisit: '2026-12-02', bestStreak: 4, satsHold: 99, multiAccount: true, streakFreezes: 2, claimReq: { chatAt: 9 } }),
        'not-back': cur({ streak: 8, lastVisit: '2026-11-19', bestStreak: 8, satsHold: 99, multiAccount: true })
    };
    // not-back has a stale lastVisit, so currentStreak is 0 and it qualifies,
    // but the script only writes the qualifier, not the streak, until they visit.
    const planned = restore.planRecords(snapshotUsers, currentUsers, CURRENT_DAY);
    assert.strictEqual(planned.totals.qualified, 2);
    assert.strictEqual(planned.totals.wouldWriteStreaks, 1);
    const db = script.memoryDb(currentUsers);
    const first = await restore.applyPlans(planned, db, NOW, { apply: true, currentDayKey: CURRENT_DAY });
    assert.strictEqual(first.totals.writtenQualifiers, 2);
    assert.strictEqual(first.totals.writtenStreaks, 1);
    assert.strictEqual(db.users['alive-short'].streak, 4);
    assert.strictEqual(db.users['alive-short'].satsHold, 99);
    assert.strictEqual(db.users['alive-short'].multiAccount, true);
    assert.strictEqual(db.users['alive-short'].streakFreezes, 2);
    assert.deepStrictEqual(db.users['alive-short'].claimReq, { chatAt: 9 });
    assert.strictEqual(db.users['not-back'].streak, 8);
    assert.ok(!db.users['not-back'].outageStreakRestoredAt);
    assert.strictEqual(db.qualifiers['not-back'].restoredStreak, 8);
    assert.strictEqual(db.qualifiers['not-back'].expireAt, restore.EXPIRE_AT_MS);

    const second = await restore.applyPlans(planned, db, NOW + 1000, { apply: true, currentDayKey: CURRENT_DAY });
    assert.strictEqual(second.totals.writtenStreaks, 0);
    assert.ok(second.totals.skippedAlreadyWritten >= 1);
    assert.strictEqual(db.users['alive-short'].streak, 4);
    assert.strictEqual(db.users['alive-short'].satsHold, 99);
});

add('CLI dry-run prints totals, writes nothing, and --apply without confirm is refused', async function () {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streak-restore-test-'));
    fs.chmodSync(dir, 0o700);
    const input = path.join(dir, 'records.json');
    const records = {
        currentDay: CURRENT_DAY,
        snapshotUsers: { 'ok-a': snap() },
        currentUsers: { 'ok-a': cur({ lastVisit: '2026-12-02' }) }
    };
    fs.writeFileSync(input, JSON.stringify(records), { mode: 0o600 });
    const dry = await script.main(['--input', input, '--job-dir', dir], { nowMs: NOW });
    assert.strictEqual(dry.mode, 'dry-run');
    assert.strictEqual(dry.totals.qualified, 1);
    assert.ok(!fs.existsSync(path.join(dir, 'rollback.json')));

    const refused = await script.main(['--input', input, '--apply', '--job-dir', dir], { nowMs: NOW });
    assert.strictEqual(refused.ok, false);
    assert.strictEqual(refused.code, 2);
    assert.ok(!fs.existsSync(path.join(dir, 'rollback.json')));

    const db = script.memoryDb(records.currentUsers);
    const applied = await script.main(
        ['--input', input, '--apply', '--confirm-phil-ok', '--job-dir', dir],
        { nowMs: NOW, db: db }
    );
    assert.strictEqual(applied.ok, true);
    assert.strictEqual(applied.mode, 'apply');
    assert.ok(applied.rollbackPath);
    const st = fs.statSync(applied.rollbackPath);
    assert.strictEqual(st.mode & 0o777, 0o600);

    const bin = spawnSync(process.execPath, [
        path.join(root, 'functions/scripts/apply_outage_streak_restore.js'),
        '--input', input
    ], { encoding: 'utf8' });
    assert.strictEqual(bin.status, 0);
    assert.ok(bin.stdout.indexOf('dry-run') !== -1);
    assert.ok(bin.stdout.indexOf('ok-a') === -1);
    assert.ok((bin.stdout + bin.stderr).indexOf('FIREBASE_SA_JSON') === -1);
});

add('recordDailyVisit uses the restore planner and the already-granted ticket guard', function () {
    const index = read('functions/index.js');
    assert.ok(index.indexOf("require('./src/outageStreakRestore')") !== -1);
    assert.ok(index.indexOf('outageStreakRestore.planVisit') !== -1);
    assert.ok(index.indexOf('outageStreakRestore.milestoneTickets') !== -1);
    assert.ok(index.indexOf("if (newStreak === 7) bonusTickets = 3") === -1);
    const src = read('functions/src/outageStreakRestore.js');
    const scriptSrc = read('functions/scripts/apply_outage_streak_restore.js');
    assert.ok(src.indexOf('FIREBASE_SA_JSON') === -1);
    assert.ok(scriptSrc.indexOf('FIREBASE_SA_JSON') !== -1);
    assert.ok(scriptSrc.indexOf('Never prints') !== -1 || scriptSrc.indexOf('never prints') !== -1);
    const rules = read('firestore.rules');
    assert.ok(rules.indexOf('outageStreakRestoredAt') !== -1);
    assert.ok(rules.indexOf('match /streak_restore_qualifiers/{uid}') !== -1);
});

Promise.all(queue).then(function () {
    console.log('Passed: ' + passed + ', Failed: ' + failed);
    process.exit(failed ? 1 : 0);
});
