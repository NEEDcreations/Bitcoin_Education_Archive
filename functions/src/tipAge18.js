'use strict';

// 18+ gate for sats tips. Reuses age18Sats.assess so no-answer, under-18,
// blocked, and Kids accounts match the sats claim rules.
//
// Sender messages are the claim messages (unconfirmed: "Confirm you're 18+
// to earn sats."). Recipient refusals use one short line so the sender is
// not told why the other player was refused.

const age18Sats = require('./age18Sats');

const RECIPIENT_MESSAGE = "This player can't receive sats tips.";
const RECIPIENT_PREFIX = 'recipient_';

function assessSender(user) {
    return age18Sats.assess(user);
}

function assessRecipient(user) {
    const verdict = age18Sats.assess(user);
    if (verdict.ok) return verdict;
    return {
        ok: false,
        code: age18Sats.CODE,
        reason: RECIPIENT_PREFIX + verdict.reason,
        error: RECIPIENT_MESSAGE,
        canConfirm: false,
    };
}

function assertSender(HttpsError, user) {
    const verdict = assessSender(user);
    if (!verdict.ok) throw age18Sats.errorFor(HttpsError, verdict);
}

function assertRecipient(HttpsError, user) {
    const verdict = assessRecipient(user);
    if (!verdict.ok) throw age18Sats.errorFor(HttpsError, verdict);
}

function assertPair(HttpsError, sender, recipient) {
    assertSender(HttpsError, sender);
    assertRecipient(HttpsError, recipient);
}

module.exports = {
    RECIPIENT_MESSAGE: RECIPIENT_MESSAGE,
    RECIPIENT_PREFIX: RECIPIENT_PREFIX,
    assessSender: assessSender,
    assessRecipient: assessRecipient,
    assertSender: assertSender,
    assertRecipient: assertRecipient,
    assertPair: assertPair,
};
