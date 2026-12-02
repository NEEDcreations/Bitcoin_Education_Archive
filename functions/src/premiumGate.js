'use strict';

// Premium-only sats claims (flag-gated, default OFF).
//
// One shared check for every server-side sats payout path: claimSats,
// claimFavorBlock, claimCipherWin, claimCipherSats. Each path calls
// premiumGate.check() once, after the 18+ check and before any reservation,
// wallet call or Turnstile solve.
//
// Flag: Firestore doc config/premiumOnlySatsClaims, field enabled === true
// (the flag name is PREMIUM_ONLY_SATS_CLAIMS). Same pattern as config/killSwitch
// and config/ageGateHeld: Admin SDK only (config/{docId} is closed to clients
// in firestore.rules), so it flips without a deploy. A missing doc, or any
// value other than enabled === true, means OFF and nothing changes.
//
// Entitlement: premium_entitlements/{uid}, written only by src/premium.js
// (PR #322). "Active" is exactly premium.js summarize().active:
//   founders === true                              lifetime, no expiry
//   else max(subscriptionUntilMs, prepaidUntilMs) > now
//   and revoked !== true and frozen !== true
//   and (no startsAtMs, or now >= startsAtMs)
// A missing entitlement doc is "not Premium", not an error.
//
// Fail-closed: when the flag or the entitlement cannot be read, the claim is
// refused with a retryable 'unavailable' answer. A failed read is never treated
// as "flag off" or as "Premium". Successful flag reads are cached for at most
// 30 seconds; failures and entitlements are never cached.
//
// Like the 18+ gate, only the payout step is refused. Balances keep accruing.

const FLAG_COLLECTION = 'config';
const FLAG_DOC_ID = 'premiumOnlySatsClaims';
const ENTITLEMENT_COLLECTION = 'premium_entitlements';
const FLAG_CACHE_MS = 30 * 1000;

const CODE = 'premium_required';
const UNAVAILABLE_CODE = 'premium_check_unavailable';
const MESSAGE = 'Sats claims are a Premium perk. Join Premium to claim your sats.';
const MESSAGE_UNAVAILABLE = 'Could not check Premium right now. Try again in a minute.';
const PREMIUM_PATH = '/premium';

let flagCache = { at: 0, value: null };

function resetCache() {
    flagCache = { at: 0, value: null };
}

// Mirrors premium.js summarize(ent, nowMs).active.
function isEntitlementActive(ent, nowMs) {
    const e = (ent && typeof ent === 'object') ? ent : {};
    const now = Number(nowMs);
    const founders = e.founders === true;
    const sub = Number(e.subscriptionUntilMs) || 0;
    const pre = Number(e.prepaidUntilMs) || 0;
    const expiresAtMs = founders ? null : (Math.max(sub, pre) || null);
    const covered = e.revoked !== true && e.frozen !== true &&
        (founders || (expiresAtMs != null && expiresAtMs > now));
    const startsAtMs = Number(e.startsAtMs) || null;
    const started = !startsAtMs || now >= startsAtMs;
    return covered && started;
}

// Resolves true / false for the flag. Throws when the read fails.
async function flagEnabled(db, nowMs) {
    const now = Number(nowMs) || Date.now();
    if (flagCache.value !== null && now - flagCache.at >= 0 && now - flagCache.at < FLAG_CACHE_MS) {
        return flagCache.value;
    }
    const snap = await db.collection(FLAG_COLLECTION).doc(FLAG_DOC_ID).get();
    const data = snap && snap.exists && typeof snap.data === 'function' ? snap.data() : null;
    const on = !!data && typeof data === 'object' && data.enabled === true;
    flagCache = { at: now, value: on };
    return on;
}

// Returns one of:
//   { ok: true, enforced: false }                          flag off, nothing read but the flag
//   { ok: true, enforced: true }                           flag on and Premium is active
//   { ok: false, code: 'premium_required', ... }           flag on, not Premium
//   { ok: false, code: 'premium_check_unavailable', ... }  a read failed (retryable)
async function check(db, uid, nowMs) {
    const now = Number(nowMs) || Date.now();
    let on;
    try {
        on = await flagEnabled(db, now);
    } catch (e) {
        return unavailableVerdict();
    }
    if (!on) return { ok: true, enforced: false };
    const id = String(uid || '');
    if (!id || id.indexOf('/') !== -1) return requiredVerdict();
    let snap;
    try {
        snap = await db.collection(ENTITLEMENT_COLLECTION).doc(id).get();
    } catch (e) {
        return unavailableVerdict();
    }
    const ent = snap && snap.exists && typeof snap.data === 'function' ? snap.data() : null;
    if (ent && isEntitlementActive(ent, now)) return { ok: true, enforced: true };
    return requiredVerdict();
}

function requiredVerdict() {
    return { ok: false, code: CODE, reason: CODE, error: MESSAGE, retryable: false, url: PREMIUM_PATH };
}

function unavailableVerdict() {
    return { ok: false, code: UNAVAILABLE_CODE, reason: UNAVAILABLE_CODE, error: MESSAGE_UNAVAILABLE, retryable: true };
}

// Shape for callables that return { success: false, error } instead of throwing.
function responseFor(verdict) {
    const out = { success: false, code: verdict.code, reason: verdict.reason, error: verdict.error };
    if (verdict.code === CODE) out.url = verdict.url || PREMIUM_PATH;
    if (verdict.retryable) out.retryable = true;
    return out;
}

// HttpsError for callables that throw. The client reads details.code.
// A required verdict is failed-precondition; a failed read is unavailable (retryable).
function errorFor(HttpsError, verdict) {
    const details = { code: verdict.code, reason: verdict.reason };
    if (verdict.code === CODE) details.url = verdict.url || PREMIUM_PATH;
    return new HttpsError(verdict.code === CODE ? 'failed-precondition' : 'unavailable', verdict.error, details);
}

module.exports = {
    FLAG_NAME: 'PREMIUM_ONLY_SATS_CLAIMS',
    FLAG_COLLECTION: FLAG_COLLECTION,
    FLAG_DOC_ID: FLAG_DOC_ID,
    ENTITLEMENT_COLLECTION: ENTITLEMENT_COLLECTION,
    CODE: CODE,
    UNAVAILABLE_CODE: UNAVAILABLE_CODE,
    MESSAGE: MESSAGE,
    MESSAGE_UNAVAILABLE: MESSAGE_UNAVAILABLE,
    PREMIUM_PATH: PREMIUM_PATH,
    isEntitlementActive: isEntitlementActive,
    check: check,
    responseFor: responseFor,
    errorFor: errorFor,
    resetCache: resetCache,
};
