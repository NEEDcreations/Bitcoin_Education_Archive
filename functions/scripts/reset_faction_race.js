#!/usr/bin/env node
'use strict';

// Start the next faction race on satoshiFavor/factionTotals so the loser's
// 1.1x head start can take effect. After a race ends, decideRace stores
// headStart.afterRaceId = the race that just finished. The head start stays
// dormant until raceId changes. This script does that step, and zeros the
// two faction scores. It leaves unaffiliated points and the headStart
// object alone. It never reads or writes satoshiFavor/factionMembers.
//
// Dry run by default. --apply is refused on the live project
// (bitcoin-education-archive). Use staging or the emulator only.
// If either faction is within 10% of the race target (9,000+ of 10,000),
// the script refuses unless --force is also passed. --force does not
// bypass the live-project refusal or the "race not decided" check.
//
//   node functions/scripts/reset_faction_race.js
//   node functions/scripts/reset_faction_race.js --apply
//   node functions/scripts/reset_faction_race.js --apply --force
//
// Prints public race scores and race ids only. Not run from CI.
// Not wired to a schedule or to onFactionTotalsWritten.

const LIVE_PROJECT = 'bitcoin-education-archive';
const { planRaceReset } = require('../src/factionBalance');

function projectIdOf(admin) {
    try {
        const app = admin.app();
        return (app && app.options && app.options.projectId)
            || process.env.GCLOUD_PROJECT
            || process.env.GCP_PROJECT
            || process.env.FIREBASE_PROJECT
            || '';
    } catch (e) {
        return process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || process.env.FIREBASE_PROJECT || '';
    }
}

async function main() {
    const APPLY = process.argv.includes('--apply');
    const FORCE = process.argv.includes('--force');
    const admin = require('../src/firebaseAdmin.js');
    if (!admin.apps.length) admin.initializeApp();
    const projectId = String(projectIdOf(admin) || '');
    console.log('mode: ' + (APPLY ? 'APPLY' : 'dry run'));
    console.log('project: ' + (projectId === LIVE_PROJECT ? 'live' : (projectId || 'unknown')));
    if (APPLY && projectId === LIVE_PROJECT) {
        console.error('Refusing --apply on the live project. Run this against staging or the emulator only.');
        process.exit(1);
    }
    const db = admin.firestore();
    const snap = await db.collection('satoshiFavor').doc('factionTotals').get();
    const totals = snap.exists ? (snap.data() || {}) : {};
    const plan = planRaceReset(totals, { force: FORCE });
    console.log('currentRaceId: ' + plan.currentRaceId);
    console.log('nextRaceId: ' + plan.nextRaceId);
    console.log('cyber_hornets: ' + plan.previousTotals.cyber_hornets + ' -> 0');
    console.log('honey_badgers: ' + plan.previousTotals.honey_badgers + ' -> 0');
    console.log('unaffiliated (unchanged): ' + plan.previousTotals.unaffiliated);
    console.log('headStartFaction: ' + (plan.headStartFaction || 'none'));
    console.log('nearTarget: ' + (plan.nearTarget ? 'yes' : 'no'));
    console.log('force: ' + (FORCE ? 'yes' : 'no'));
    if (!plan.ok) {
        console.error(plan.reason);
        process.exit(1);
    }
    if (!APPLY) return;
    const write = Object.assign({}, plan.write, {
        lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
    });
    await db.collection('satoshiFavor').doc('factionTotals').set(write, { merge: true });
    console.log('written raceId ' + plan.nextRaceId);
}

if (require.main === module) {
    main().catch(function (e) {
        console.error(e && e.message);
        process.exit(1);
    });
}

module.exports = { planRaceReset, LIVE_PROJECT };
