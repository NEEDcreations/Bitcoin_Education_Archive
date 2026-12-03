#!/usr/bin/env node
'use strict';

// One-time daily-streak restore apply (RLDA-92).
// Dry-run is the default. --apply, --cleanup, --rollback, and --shred each require
// --confirm-phil-ok to write or delete. Prints totals only. Never prints
// uids, names, emails, or secrets. Does not read or print FIREBASE_SA_JSON.
// Auth is Application Default Credentials via functions/src/firebaseAdmin.js
// when a confirmed write or cleanup runs.
//
// The qualified list is written server-side (streak_restore_qualifiers)
// with expireAt at Jan 1, 2027, 05:00 UTC. It is not committed to this repo.
// A uid-bearing rollback file is written under --job-dir (default
// /tmp/streak-restore-apply), directory mode 700, file mode 600. It is
// not shredded automatically. It stays until a post-apply check passes
// (only streak and outageStreakRestoredAt on returned accounts; the
// changed-doc count can be under the qualified total, because accounts
// that have not come back yet are updated on their first visit). Then
// --shred --confirm-phil-ok removes the rollback file and any --input
// JSON that lives under /tmp, with shred -u.
//
// --cleanup lists (or, with --confirm-phil-ok, deletes) qualifier docs
// whose expireAt has passed. A Firestore TTL policy on expireAt is a
// separate config change and is not set by this script.
//
// --rollback reads the rollback file and, by default, only lists counts
// of user docs it would restore and qualifier docs it would delete.
// With --confirm-phil-ok it restores each entry's prior streak and
// outageStreakRestoredAt, then deletes the covered qualifier docs so a
// rolled-back player is not restored again on their next visit. The
// rollback file also stores qualifierIds written at apply time, including
// late returners who only got a qualifier doc. Prints totals only.
//
//   node functions/scripts/apply_outage_streak_restore.js --input /tmp/job/records.json
//   node functions/scripts/apply_outage_streak_restore.js --input /tmp/job/records.json --apply --confirm-phil-ok
//   node functions/scripts/apply_outage_streak_restore.js --cleanup
//   node functions/scripts/apply_outage_streak_restore.js --cleanup --confirm-phil-ok
//   node functions/scripts/apply_outage_streak_restore.js --rollback --job-dir /tmp/job
//   node functions/scripts/apply_outage_streak_restore.js --rollback --job-dir /tmp/job --confirm-phil-ok
//   node functions/scripts/apply_outage_streak_restore.js --shred --job-dir /tmp/job --input /tmp/job/records.json
//   node functions/scripts/apply_outage_streak_restore.js --shred --job-dir /tmp/job --input /tmp/job/records.json --confirm-phil-ok
//
// Input is a JSON object: { currentDay, snapshotUsers, currentUsers }.
// Keys are account ids. Do not place that file in the repo.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const restore = require('../src/outageStreakRestore');

const DEFAULT_JOB_DIR = '/tmp/streak-restore-apply';

function usage() {
    console.log('Usage:');
    console.log('  node functions/scripts/apply_outage_streak_restore.js --input <records.json> [--current-day YYYY-MM-DD] [--job-dir /tmp/...]');
    console.log('  node functions/scripts/apply_outage_streak_restore.js --cleanup [--job-dir /tmp/...]');
    console.log('  node functions/scripts/apply_outage_streak_restore.js --rollback --job-dir /tmp/...');
    console.log('  node functions/scripts/apply_outage_streak_restore.js --shred --job-dir /tmp/... [--input /tmp/.../records.json]');
    console.log('Dry-run is the default. --apply, --cleanup, --rollback, and --shred each require --confirm-phil-ok to change anything.');
    console.log('The rollback file is not shredded after apply. --shred is a separate step.');
    console.log('--rollback restores prior user streaks and deletes the covered qualifier docs.');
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

function writeRollback(jobDir, rollback, qualifierIds) {
    const entries = Array.isArray(rollback) ? rollback.slice() : [];
    const ids = Array.isArray(qualifierIds) ? qualifierIds.slice() : [];
    const file = path.join(jobDir, 'rollback.json');
    if (fs.existsSync(file)) {
        try {
            const prev = JSON.parse(fs.readFileSync(file, 'utf8'));
            const seenUid = Object.create(null);
            entries.forEach(function (entry) {
                if (entry && entry.uid) seenUid[entry.uid] = true;
            });
            ((prev && prev.entries) || []).forEach(function (entry) {
                if (entry && entry.uid && !seenUid[entry.uid]) entries.push(entry);
            });
            const seenQ = Object.create(null);
            ids.forEach(function (id) { if (id) seenQ[id] = true; });
            ((prev && prev.qualifierIds) || []).forEach(function (id) {
                if (id && !seenQ[id]) {
                    ids.push(id);
                    seenQ[id] = true;
                }
            });
        } catch (err) {
            // Keep the new payload if the existing file cannot be read.
        }
    }
    if (!entries.length && !ids.length) return '';
    fs.writeFileSync(file, JSON.stringify({
        writtenAt: Date.now(),
        entries: entries,
        qualifierIds: ids
    }, null, 2), {
        encoding: 'utf8',
        mode: 0o600
    });
    fs.chmodSync(file, 0o600);
    return file;
}

function loadRollback(jobDir) {
    const file = path.join(jobDir || DEFAULT_JOB_DIR, 'rollback.json');
    if (!fs.existsSync(file)) throw new Error('missing rollback file');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.entries)) {
        throw new Error('rollback file must be an object with an entries array');
    }
    if (data.qualifierIds != null && !Array.isArray(data.qualifierIds)) {
        throw new Error('rollback file qualifierIds must be an array when present');
    }
    return data;
}

function isSymlink(file) {
    try {
        return fs.lstatSync(file).isSymbolicLink();
    } catch (err) {
        return false;
    }
}

function isUnderTmpRoot(realPath, root) {
    const resolved = path.resolve(realPath);
    return resolved === root || resolved.indexOf(root + '/') === 0;
}

// Resolve the target and its parent with realpath. Refuse the path if it
// is a symlink, or if its parent is a symlink other than /tmp itself, or
// if either real path sits outside the real /tmp tree.
function underTmp(file) {
    if (!file) return false;
    let root;
    try {
        root = fs.realpathSync('/tmp');
    } catch (err) {
        return false;
    }
    const resolved = path.resolve(file);
    if (isSymlink(resolved)) return false;
    const parent = path.dirname(resolved);
    if (parent !== '/tmp' && isSymlink(parent)) return false;
    let realParent;
    let realTarget;
    try {
        realParent = fs.realpathSync(parent);
        if (fs.existsSync(resolved) && !isSymlink(resolved)) {
            realTarget = fs.realpathSync(resolved);
        } else if (fs.existsSync(resolved) && isSymlink(resolved)) {
            return false;
        } else {
            realTarget = path.join(realParent, path.basename(resolved));
        }
    } catch (err) {
        return false;
    }
    return isUnderTmpRoot(realTarget, root) && isUnderTmpRoot(realParent, root);
}

function shredTargets(jobDir, inputPath) {
    const paths = [];
    if (jobDir) {
        const rollback = path.join(jobDir, 'rollback.json');
        if (fs.existsSync(rollback)) paths.push(rollback);
    }
    if (inputPath && fs.existsSync(inputPath)) paths.push(inputPath);
    return paths;
}

function shredFile(file) {
    const resolved = path.resolve(file);
    if (!underTmp(resolved)) {
        throw new Error('refusing to shred a path outside /tmp');
    }
    const out = spawnSync('shred', ['-u', resolved], { encoding: 'utf8' });
    if (out.status !== 0) {
        throw new Error('shred failed');
    }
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
            if (patch && Object.prototype.hasOwnProperty.call(patch, 'outageStreakRestoredAt') && patch.outageStreakRestoredAt === null) {
                delete next.outageStreakRestoredAt;
            }
            users[id] = next;
        },
        getQualifier: async function (id) {
            return Object.prototype.hasOwnProperty.call(qualifiers, id) ? qualifiers[id] : null;
        },
        setQualifier: async function (id, doc) {
            qualifiers[id] = Object.assign({}, doc);
        },
        listQualifiers: async function () {
            return Object.keys(qualifiers).map(function (id) {
                return { id: id, data: qualifiers[id] };
            });
        },
        deleteQualifier: async function (id) {
            delete qualifiers[id];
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
            if (write.outageStreakRestoredAt === null) {
                write.outageStreakRestoredAt = admin.firestore.FieldValue.delete();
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
        },
        listQualifiers: async function () {
            const snap = await db.collection(col).get();
            const rows = [];
            snap.forEach(function (doc) {
                rows.push({ id: doc.id, data: doc.data() || {} });
            });
            return rows;
        },
        deleteQualifier: async function (id) {
            await db.collection(col).doc(id).delete();
        }
    };
}

function liveDb() {
    const admin = require('../src/firebaseAdmin.js');
    if (!admin.apps.length) admin.initializeApp();
    return firestoreDb(admin, admin.firestore());
}

function exclusiveModes(args) {
    const modes = [args.apply, args.cleanup, args.shred, args.rollback].filter(Boolean).length;
    return modes > 1;
}

async function main(argv, hooks) {
    const args = restore.parseArgs(argv || process.argv.slice(2));
    if (args.help) {
        usage();
        return { ok: true, help: true };
    }
    if (exclusiveModes(args)) {
        console.error('Use only one of --apply, --cleanup, --rollback, or --shred.');
        return { ok: false, code: 2 };
    }
    if (args.apply && !args.confirmPhilOk) {
        console.error('Refusing --apply without --confirm-phil-ok.');
        return { ok: false, code: 2 };
    }
    const nowMs = (hooks && hooks.nowMs) || Date.now();

    if (args.shred) {
        const jobDir = args.jobDir || DEFAULT_JOB_DIR;
        const targets = shredTargets(jobDir, args.input);
        const outside = targets.filter(function (file) { return !underTmp(file); });
        if (outside.length) {
            console.error('Refusing to shred a path outside /tmp.');
            return { ok: false, code: 2 };
        }
        const mode = restore.shredAllowed(args) ? 'shred' : 'dry-run';
        if (mode !== 'shred') {
            console.log(JSON.stringify({
                mode: mode,
                wouldShred: targets.length,
                shredded: 0
            }));
            console.log('dry-run only. Re-run with --shred --confirm-phil-ok after the post-apply check to shred /tmp files.');
            return { ok: true, mode: mode, wouldShred: targets.length, shredded: 0, targets: targets };
        }
        let shredded = 0;
        const shredFn = (hooks && hooks.shredFile) || shredFile;
        for (let i = 0; i < targets.length; i++) {
            shredFn(targets[i]);
            shredded++;
        }
        console.log(JSON.stringify({ mode: mode, wouldShred: targets.length, shredded: shredded }));
        return { ok: true, mode: mode, wouldShred: targets.length, shredded: shredded };
    }

    if (args.cleanup) {
        const mode = restore.cleanupAllowed(args) ? 'cleanup' : 'dry-run';
        let db;
        if (hooks && hooks.db) db = hooks.db;
        else db = liveDb();
        const result = await restore.cleanupExpired(db, nowMs, { apply: mode === 'cleanup' });
        const totals = Object.assign({ mode: mode }, result);
        console.log(JSON.stringify(totals));
        if (mode !== 'cleanup') {
            console.log('dry-run only. Re-run with --cleanup --confirm-phil-ok to delete expired qualifier docs.');
        }
        return { ok: true, mode: mode, totals: totals, result: result };
    }

    if (args.rollback) {
        const jobDir = args.jobDir || DEFAULT_JOB_DIR;
        let payload;
        try {
            payload = loadRollback(jobDir);
        } catch (err) {
            console.error(err && err.message ? err.message : 'missing rollback file');
            return { ok: false, code: 2 };
        }
        const mode = restore.rollbackAllowed(args) ? 'rollback' : 'dry-run';
        if (mode !== 'rollback') {
            const listed = await restore.applyRollback(payload, null, { apply: false });
            const totals = {
                mode: mode,
                wouldRestoreUsers: listed.wouldRestoreUsers,
                wouldDeleteQualifiers: listed.wouldDeleteQualifiers,
                restoredUsers: 0,
                deletedQualifiers: 0
            };
            console.log(JSON.stringify(totals));
            console.log('dry-run only. Re-run with --rollback --confirm-phil-ok to restore prior streaks and delete covered qualifier docs.');
            return { ok: true, mode: mode, totals: totals, result: listed };
        }
        let db;
        if (hooks && hooks.db) db = hooks.db;
        else db = liveDb();
        const result = await restore.applyRollback(payload, db, { apply: true });
        const totals = {
            mode: mode,
            wouldRestoreUsers: result.wouldRestoreUsers,
            wouldDeleteQualifiers: result.wouldDeleteQualifiers,
            restoredUsers: result.restoredUsers,
            deletedQualifiers: result.deletedQualifiers,
            skippedMissingUsers: result.skippedMissingUsers,
            skippedMissingQualifiers: result.skippedMissingQualifiers
        };
        console.log(JSON.stringify(totals));
        return { ok: true, mode: mode, totals: totals, result: result };
    }

    const input = loadInput(args.input);
    const currentDay = args.currentDay || input.currentDay;
    if (!currentDay) throw new Error('missing current day');
    const plans = restore.planRecords(input.snapshotUsers, input.currentUsers, currentDay, { outageEndUsers: input.outageEndUsers || null });
    const mode = restore.applyAllowed(args) ? 'apply' : 'dry-run';
    let db;
    if (mode === 'apply') {
        if (hooks && hooks.db) db = hooks.db;
        else db = liveDb();
    } else {
        db = (hooks && hooks.db) || memoryDb(input.currentUsers);
    }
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
    const rollbackPath = writeRollback(jobDir, result.rollback, result.qualifierIds);
    console.log(JSON.stringify({
        rollbackWritten: rollbackPath ? true : false,
        rollbackEntries: result.rollback.length,
        jobDirMode: 448,
        shredded: false
    }));
    return { ok: true, mode: mode, totals: totals, result: result, jobDir: jobDir, rollbackPath: rollbackPath, shredded: false };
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
    underTmp: underTmp,
    shredTargets: shredTargets,
    shredFile: shredFile,
    loadRollback: loadRollback,
    writeRollback: writeRollback,
    DEFAULT_JOB_DIR: DEFAULT_JOB_DIR
};
