#!/usr/bin/env node
/**
 * READ-ONLY. Counts this month's raffle entries held by accounts that the 18+
 * rule bars from the raffle: under 18, Kids / Classroom, review-blocked, and
 * accounts with no age answer. Prints counts only. No uids, usernames or emails
 * are printed, and nothing is written (no refunds, no resets).
 *
 * raffleEntries is reset to 0 by the monthly draw, so a user's current
 * raffleEntries is this month's entries.
 *
 * It reads each user doc with a field mask (the age fields and raffleEntries
 * only) and uses the same check as the sats claims and the raffle itself
 * (functions/src/age18Sats.js), so the groups match what the server enforces.
 *
 * Any flag other than --project=<id> is refused. --project is required
 * (there is no default project).
 *
 *   node scripts/count-raffle-under18.js --project=<id>
 */
'use strict';

const age18Sats = require('../functions/src/age18Sats');

// Only the fields the 18+ check reads, plus the entry count.
const FIELDS = [
    'raffleEntries',
    'over18', 'ageConfirmed18', 'ageUnder18', 'ageConfirmBlocked',
    'isMinor', 'under13', 'kids', 'isKids', 'kidsMode',
    'ageBand', 'age_band', 'accountType', 'planType', 'plan', 'role', 'mode',
];

function parseArgs(argv) {
    let project = '';
    const bad = [];
    (argv || []).forEach(function (a) {
        const p = /^--project=([a-z0-9-]{4,40})$/.exec(String(a));
        if (p) { project = p[1]; return; }
        bad.push(String(a));
    });
    return { project: project, bad: bad };
}

function emptyGroup() { return { accounts: 0, entries: 0 }; }

// docs: [{ data() }]. Returns counts only.
function summarize(docs) {
    const out = {
        withEntries: emptyGroup(),
        under18: emptyGroup(),
        kids: emptyGroup(),
        blocked: emptyGroup(),
        noAnswer: emptyGroup(),
        confirmed18: emptyGroup(),
    };
    const key = {};
    key[age18Sats.REASON.UNDER18] = 'under18';
    key[age18Sats.REASON.KIDS] = 'kids';
    key[age18Sats.REASON.BLOCKED] = 'blocked';
    key[age18Sats.REASON.UNCONFIRMED] = 'noAnswer';
    (docs || []).forEach(function (doc) {
        const d = doc.data() || {};
        const n = Number(d.raffleEntries) || 0;
        if (n <= 0) return;
        out.withEntries.accounts++;
        out.withEntries.entries += n;
        const v = age18Sats.assess(d);
        const g = out[v.ok ? 'confirmed18' : (key[v.reason] || 'noAnswer')];
        g.accounts++;
        g.entries += n;
    });
    out.barredTotal = {
        accounts: out.under18.accounts + out.kids.accounts + out.blocked.accounts + out.noAnswer.accounts,
        entries: out.under18.entries + out.kids.entries + out.blocked.entries + out.noAnswer.entries,
    };
    return out;
}

function ensureFirestore(adminMod, projectId) {
    let already = 0;
    if (adminMod && typeof adminMod.getApps === 'function') {
        already = adminMod.getApps().length;
    } else if (adminMod && adminMod.apps) {
        already = adminMod.apps.length || 0;
    } else {
        try { already = require('firebase-admin/app').getApps().length; } catch (e) { already = 0; }
    }
    if (!already) adminMod.initializeApp({ projectId: projectId });
    return adminMod.firestore();
}

async function main(argv, deps) {
    const args = parseArgs(argv || process.argv.slice(2));
    if (args.bad.length) {
        console.error('Refusing: this script is read-only and takes only --project=<id> (got: '
            + args.bad.map(function (a) { return a.replace(/=.*/, ''); }).join(' ') + ')');
        process.exit(2);
    }
    if (!args.project) {
        console.error('Refusing: pass --project=<id> (there is no default project)');
        process.exit(2);
    }
    const admin = (deps && deps.admin) || require('../functions/src/firebaseAdmin');
    const db = ensureFirestore(admin, args.project);
    // Read only: one query with a field mask. No set / update / delete / batch anywhere in this file.
    const q = db.collection('users').where('raffleEntries', '>', 0);
    const snap = await q.select.apply(q, FIELDS).get();
    const out = { project: args.project, readOnly: true, counts: summarize(snap.docs) };
    console.log(JSON.stringify(out, null, 2));
    return out;
}

module.exports = { FIELDS, parseArgs, summarize, ensureFirestore, main };

if (require.main === module) {
    main().catch(function (e) { console.error('count failed:', e && e.message); process.exit(1); });
}
