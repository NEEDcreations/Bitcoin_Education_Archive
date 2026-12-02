'use strict';

// The monthly sats raffle is for confirmed 18+ players (raffle-rules.html:
// "Accounts for players under 18 and Classroom accounts can't enter or win").
// This reuses the same check the sats payout paths use (age18Sats), so the
// meaning of "confirmed 18+" is identical: over18 or ageConfirmed18 is true,
// and a saved under-18 answer, an admin age review block, or a Kids account
// all refuse. No answer yet refuses too, with the same prompt-to-confirm copy.
//
// Used by spendTickets (raffle items only) and monthlyRaffleDraw.
// Earned tickets and existing entries are never changed here.

const age18Sats = require('./age18Sats');

// Verdict for buying a raffle entry. { ok: true } or the age18Sats refusal.
function entryVerdict(user) {
    return age18Sats.assess(user);
}

// True when a user doc is barred from the draw for an age reason.
function ageExcluded(user) {
    return !age18Sats.assess(user).ok;
}

// The existing draw exclusions (not age): payout holds and bans.
function holdExcluded(user) {
    const d = user || {};
    return !!(d.withdrawalsDisabled || d.banned === true || d.ban_reason || d.satsDisabled === true);
}

// Build the draw pool from user docs ({ id, data() }). Skips the existing
// hold/ban exclusions and anyone who is not a confirmed 18+ player.
function buildPool(docs) {
    const pool = [];
    (docs || []).forEach(function (doc) {
        const d = doc.data() || {};
        if (holdExcluded(d)) return;
        if (ageExcluded(d)) return;
        pool.push({ uid: doc.id, username: d.username || 'Unknown', entries: d.raffleEntries || 0 });
    });
    return pool;
}

module.exports = {
    entryVerdict: entryVerdict,
    ageExcluded: ageExcluded,
    holdExcluded: holdExcluded,
    buildPool: buildPool,
};
