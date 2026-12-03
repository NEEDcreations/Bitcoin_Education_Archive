#!/usr/bin/env node
'use strict';

// One-time daily-streak restore apply (RLDA-92).
// Dry-run is the default. --apply requires --confirm-phil-ok.
// Prints totals only. Never prints uids, names, emails, or secrets.
// Does not read or print FIREBASE_SA_JSON. Auth is Application Default
// Credentials via functions/src/firebaseAdmin.js when --apply is used.
//
// The qualified list is written server-side (streak_restore_qualifiers)
// with expireAt after Dec 31, 2026. It is not committed to this repo.
// A uid-bearing rollback file is written under --job-dir (default
// /tmp/streak-restore-apply), directory mode 700, file mode 600.
//
//   node functions/scripts/apply_outage_streak_restore.js --input /tmp/job/records.json
//   node functions/scripts/apply_outage_streak_restore.js --input /tmp/job/records.json --apply --confirm-phil-ok
//
// Input is a JSON object: { currentDay, snapshotUsers, currentUsers }.
// Keys are account ids. Do not place that file in the repo.

const fs = require('fs');
const path = require('path');
const restore = require('../src/outageStreakRestore');

const DEFAULT_JOB_DIR = '/tmp/streak-restore-apply';

function usage() {
    console.log('Usage: node functions/scripts/apply_outage_streak_restore.js --input <records.json> [--current-day YYYY-MM-DD] [--job-dir /tmp/...]');
    console.log('Dry-run is the default. --apply requires --confirm-phil-ok.');
    console.log('Prints totals only. Never prints account ids or secrets.');
}

function loadInput(file) {
    if (!file) throw new Error('missing --input');
    const raw = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        throw new Error('input must be a JSON object');
    }
    return {
        currentDay: data.currentDay || '',
        snapshotUsers: data.snapshotUsers || {},
        currentUsers: data.currentUsers || {}
    };
}

function ensureJobDir(dir) {
    const jobDir = dir || DEFAULT_JOB_DIR;
    fs.mkdirSync(jobDir, { recursive: true, mode: 0o700 });
    fs.chmodSync(jobDir, 0o700);
    return jobDir;
}

function writeRollback(jobDir, rollback) {
    if (!rollback || !rollback.length) return '';
    const file = path.join(jobDir, 'rollback.json');
    fs.writeFileSync(file, JSON.stringify({ writtenAt: Date.now(), entries: rollback }, null, 2), {
        encoding: 'utf8',
        mode: 0o600
    });
    fs.chmodSync(file, 0o600);
    return file;
}

function memoryDb(currentUsers, qualifierSeed) {
    const users = {};
    Object.keys(currentUsers || {}).forEach(function (id) {
        users[id] = Object.assign({}, currentUsers[id]);
    });
    const qualifiers = Object.assign({}, qualifierSeed || {});
    return {
        users: users,
        qualifiers: qualifiers,
        getUser: async function (id) {
            return Object.prototype.hasOwnProperty.call(users, id) ? users[id] : null;
        },
        setUser: async function (id, patch) {
            if (!Object.prototype.hasOwnProperty.call(users, id)) throw new Error('missing user');
            const next = Object.assign({}, users[id], patch);
            if (patch && Object.prototype.hasOwnProperty.call(patch, 'bestStreakAt') && patch.bestStreakAt === null) {
                delete next.bestStreakAt;
            }
            users[id] = next;
        },
        getQualifier: async function (id) {
            return Object.prototype.hasOwnProperty.call(qualifiers, id) ? qualifiers[id] : null;
        },
        setQualifier: async function (id, doc) {
            qualifiers[id] = Object.assign({}, doc);
        }
    };
}

function firestoreDb(admin, db) {
    const col = restore.QUALIFIER_COLLECTION;
    return {
        getUser: async function (id) {
            const snap = await db.collection('users').doc(id).get();
            return snap.exists ? (snap.data() || {}) : null;
        },
        setUser: async function (id, patch) {
            const write = Object.assign({}, patch);
            if (write.bestStreakAt === null) {
                write.bestStreakAt = admin.firestore.FieldValue.delete();
            }
            await db.collection('users').doc(id).update(write);
        },
        getQualifier: async function (id) {
            const snap = await db.collection(col).doc(id).get();
            return snap.exists ? (snap.data() || {}) : null;
        },
        setQualifier: async function (id, doc) {
            const expireAt = admin.firestore.Timestamp.fromMillis(restore.EXPIRE_AT_MS);
            await db.collection(col).doc(id).set(Object.assign({}, doc, { expireAt: expireAt }), { merge: true });
        }
    };
}

async function main(argv, hooks) {
    const args = restore.parseArgs(argv || process.argv.slice(2));
    if (args.help) {
        usage();
        return { ok: true, help: true };
    }
    if (args.apply && !args.confirmPhilOk) {
        console.error('Refusing --apply without --confirm-phil-ok.');
        return { ok: false, code: 2 };
    }
    const input = loadInput(args.input);
    const currentDay = args.currentDay || input.currentDay;
    if (!currentDay) throw new Error('missing current day');
    const plans = restore.planRecords(input.snapshotUsers, input.currentUsers, currentDay);
    const mode = restore.applyAllowed(args) ? 'apply' : 'dry-run';
    let db;
    if (mode === 'apply') {
        if (hooks && hooks.db) {
            db = hooks.db;
        } else {
            // Live writes only when the operator passes both flags. This
            // file is not run from CI or a deploy hook.
            const admin = require('../src/firebaseAdmin.js');
            if (!admin.apps.length) admin.initializeApp();
            db = firestoreDb(admin, admin.firestore());
        }
    } else {
        db = (hooks && hooks.db) || memoryDb(input.currentUsers);
    }
    const nowMs = (hooks && hooks.nowMs) || Date.now();
    const result = await restore.applyPlans(plans, db, nowMs, {
        apply: mode === 'apply',
        currentDayKey: currentDay
    });
    const totals = restore.totalsForLog(result.totals, mode);
    console.log(JSON.stringify(totals));
    if (mode !== 'apply') {
        console.log('dry-run only. Re-run with --apply --confirm-phil-ok to write.');
        return { ok: true, mode: mode, totals: totals, result: result };
    }
    const jobDir = ensureJobDir(args.jobDir);
    const rollbackPath = writeRollback(jobDir, result.rollback);
    console.log(JSON.stringify({
        rollbackWritten: rollbackPath ? true : false,
        rollbackEntries: result.rollback.length,
        jobDirMode: 448
    }));
    return { ok: true, mode: mode, totals: totals, result: result, jobDir: jobDir, rollbackPath: rollbackPath };
}

if (require.main === module) {
    main().then(function (out) {
        if (out && out.ok === false) process.exit(out.code || 1);
    }).catch(function (err) {
        console.error(err && err.message ? err.message : 'apply failed');
        process.exit(1);
    });
}

module.exports = {
    main: main,
    loadInput: loadInput,
    memoryDb: memoryDb,
    usage: usage,
    DEFAULT_JOB_DIR: DEFAULT_JOB_DIR
};
