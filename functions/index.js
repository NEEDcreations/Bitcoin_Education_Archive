const functions = require('firebase-functions');
const functionsV1 = require('firebase-functions/v1');
const { defineSecret } = require('firebase-functions/params');
const referralIpSecret = defineSecret('REFERRAL_IP_HMAC_SECRET');
const deletionHmacSecret = defineSecret('DELETION_HMAC_SECRET');
// Payout wallet: Secret Manager, bound only to the functions that use it.
const { nwcUrlSecret, nwcUrl } = require('./src/nwcSecret');
// Other credentials: Secret Manager, bound only on the functions that read them.
const {
    adminTokenSecret,
    adminToken,
    hotTopicSecrets,
    stravaClientSecretParam,
    stravaClientSecret,
    tgBotTokenSecret,
    turnstileSecret,
    turnstileSecretKey,
} = require('./src/sensitiveSecrets');
const { runtimeSa } = require('./src/runtimeServiceAccounts');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { onDocumentCreated, onDocumentUpdated, onDocumentWritten, onDocumentDeleted } = require('firebase-functions/v2/firestore');
const admin = require('./src/firebaseAdmin.js');
const { authenticator } = require("otplib");
const QRCode = require('qrcode');
const fetch = require('node-fetch');

admin.initializeApp();
const db = admin.firestore();
// REST instead of a gRPC channel. The gRPC handshake is a large part of a
// gen1 cold start. settings() throws if it runs twice or after any other
// Firestore method, so it has to happen here — before any collection read and
// before src modules that capture admin.firestore() at load — and only once
// per process.
//
// index.js is the shared gen1 entry, but Cloud Functions deploys each
// function as its own revision. Only a function deployed after this change
// picks it up. The first deploy is managePeer; every other function keeps
// its previous bundle (and gRPC) until that function is deployed again.
//
// @google-cloud/firestore 7.11.6 (firebase-admin 12.7.0): preferRest stays
// on HTTP/1.1 until something needs gRPC. The only such API is a snapshot
// listener (DocumentReference/CollectionReference/Query onSnapshot). Calling
// one loads gRPC and the client uses gRPC from then on, which drops the
// cold-start win for the rest of that instance. There are no listeners in
// functions/ today, so this is safe for every function that later deploys
// this file. Triggers (onDocumentCreated and the rest) are event deliveries,
// not client listeners, and are unaffected.
const _preferRestGlobal = typeof globalThis !== 'undefined' ? globalThis : global;
if (!_preferRestGlobal.__btcFirestorePreferRest) {
    db.settings({ preferRest: true });
    _preferRestGlobal.__btcFirestorePreferRest = true;
}
const { beatsCensor } = require('./src/beats-censor.js');
const v4vAlloc = require('./src/v4vAlloc');
const { sendUserPush, broadcastCategory, cleanStaleTokens, releaseTokenFromOthers, capUserDevices } = require('./src/push');
const { testPushTargetAllowed } = require('./src/pushPrefs');
const { createPredictionJobs } = require('./src/predictionJobs');
const predictionJobs = createPredictionJobs(db, admin, { sendPush: sendUserPush });
const streakBoard = require('./src/streakBoard');
const outageStreakRestore = require('./src/outageStreakRestore');
const questBoard = require('./src/questBoard');
const bipBreakthrough = require('./src/bipBreakthrough');
const lbPrizes = require('./src/lbPrizes');
const boardSnapshots = require('./src/boardSnapshots');
const profileTags = require('./src/profileTags');
const leaderboardIdentity = require('./src/leaderboardIdentity');
const leaderboardRank = require('./src/leaderboardRank');
const joinDate = require('./src/joinDate');
// Daily key with 5-hour UTC offset — matches client getDailyKey() (resets at 5 AM UTC)
// Prevents server/client day mismatch that lets users double-complete daily challenges
function getOffsetDateKey() {
    const RESET_HOUR_UTC = 5;
    const shifted = new Date(Date.now() - RESET_HOUR_UTC * 3600 * 1000);
    return shifted.toISOString().split('T')[0];
}


// HTML escape for server-side email/notification content
function _escHtml(s) { return (s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

// ── Admin auth helper ────────────────────────────────────────────
// Reads ADMIN_TOKEN from the bound secret at call time; constant-time compare.
// Accepts the header only. Query-string tokens leak into access logs.
// Allowed origins for CORS
const ALLOWED_ORIGINS = [
    'https://bitcoineducation.quest',
    'https://btcedu.app',
    'https://btcedu.quest',
];

// Set CORS headers, allowing only known origins.
// Returns true if origin is allowed (or if request is non-browser/direct).
function setCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.includes(origin)) {
        res.set('Access-Control-Allow-Origin', origin);
        res.set('Vary', 'Origin');
    }
    res.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.set('Access-Control-Allow-Headers', 'Content-Type, x-admin-token');
    res.set('Access-Control-Max-Age', '86400');
    // Handle preflight
    if (req.method === 'OPTIONS') {
        res.status(204).send('');
        return false; // caller should return after this
    }
    return true;
}

// Returns true and sets CORS + auth header if valid; sends 403 and returns false if not.
function requireAdmin(req, res) {
    if (!setCorsHeaders(req, res)) return false;
    const expected = adminToken();
    if (!expected) {
        console.error('[requireAdmin] ADMIN_TOKEN is not configured');
        res.status(500).json({ error: 'server misconfiguration' });
        return false;
    }
    const provided = String(req.headers['x-admin-token'] || '');
    // Constant-time comparison to prevent timing attacks
    const expectedBuf = Buffer.from(expected);
    const providedBuf = Buffer.alloc(expectedBuf.length);
    Buffer.from(provided).copy(providedBuf);
    const match = provided.length === expected.length &&
        require('crypto').timingSafeEqual(expectedBuf, providedBuf);
    if (!match) {
        res.status(403).json({ error: 'forbidden' });
        return false;
    }
    return true;
}

// ── Admin audit log — writes to admin_audit_log collection ──────────────────
// Called after requireAdmin passes. Records caller IP, action, and params.
async function logAdminAction(req, action, params) {
    try {
        const ip = (req.headers['x-forwarded-for'] || req.connection.remoteAddress || 'unknown').split(',')[0].trim();
        await db.collection('admin_audit_log').add({
            action,
            params: JSON.stringify(params || {}).substring(0, 500),
            callerIp: ip,
            userAgent: (req.headers['user-agent'] || '').substring(0, 200),
            ts: admin.firestore.FieldValue.serverTimestamp()
        });
    } catch (e) {
        console.error('[logAdminAction] failed to write audit log:', e.message);
    }
}

const { NWCClient } = require('@getalby/sdk');

// ── Cloudflare Turnstile verification ───────────────────────────────────────
async function verifyTurnstile(token, remoteip) {
    if (!token) return false;
    const secret = turnstileSecretKey();
    if (!secret) {
        console.error('[Turnstile] TURNSTILE_SECRET_KEY is not configured — failing closed');
        return false;
    }
    try {
        const params = new URLSearchParams({ secret, response: token });
        if (remoteip) params.append('remoteip', remoteip);
        const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: params.toString(),
        });
        const result = await res.json();
        console.log('[Turnstile] verify result:', result.success, result['error-codes']);
        return result.success === true;
    } catch (e) {
        console.error('[Turnstile] verify error:', e.message);
        return false;
    }
}
const bolt11 = require('bolt11');
const dns = require('dns').promises;
const faucetGuard = require('./src/faucetGuard');
const age18Sats = require('./src/age18Sats');
const sitewideCaps = require('./src/sitewideCaps');
const payFailGuard = require('./src/payFailGuard');
const rewardNotify = require('./src/rewardNotify');
const rankReached = require('./src/rankReached');
const awardActions = require('./src/awardActions');
const awardEvidence = require('./src/awardEvidence');
const ticketGrants = require('./src/ticketGrants');
const { grantServerTickets, claimNachoChat } = require('./src/grantServerTickets');
const doubleXp = require('./src/doubleXp');
const { planXpGrant } = require('./src/grantXp');
const referralService = require('./src/referralService');
const referralDecisions = require('./src/referrals');
const claimReqs = require('./src/claimReqs');
const tipService = require('./src/tipService');
// DNS check shared with confirmTipSent. String-only host checks are not enough.
const { assertPublicHost } = require('./src/publicHost');
const { resolveLnurlInvoice, normalizeLnAddress, RESOLVE_ERROR } = require('./src/lnurlResolve');
const pvpFlow = require('./src/pvpFlow');
const pvpPairLock = require('./src/pvpPairLock');
const guestPolicy = require('./src/guestPolicy');
const badgeRules = require('./src/badgeRules');
const { grantFamily, familyFor } = require('./src/grantBadge');
const { awardBadge } = require('./src/awardBadge');
const dailyFive = require('./src/dailyFive');
const { createPollVote } = require('./src/pollVote');
const { createSvbVote } = require('./src/svbPoll');
const nachoAnalytics = require('./src/nachoAnalytics');
const { countMarketplaceMessage, countMarketplaceSale } = require('./src/marketMessages');
const activityCounters = require('./src/activityCounters');
const { refreshBadgeDistribution } = require('./src/badgeDistribution');
const progressBadges = require('./src/progressBadges');
const chessFlex = require('./src/chessFlex');

// ===== VALID CHANNEL CATALOG (server-authoritative) =====
// Extracted from channel_index.js — used to reject fake channelId values
// that would otherwise inflate visitedChannelsList and forge faucet eligibility.
// Update this Set whenever channel_index.js gains new channels.
const VALID_CHANNEL_IDS = new Set(["0_mining__hashing","100_sats","1_first_principles","2__solved_technical_problems","analogies","apps-tools","art-inspiration","articles-threads","austrian_school_of_economics","bip119","bitcoin_exam","bitcoin_vs_real_estate","bitvm","block_time-block-size","blockchain-timechain","books","burn_bitcoin","byzantine_generals__problem","charts","chaumian-mints","chaumian_e-cash_and_blind_signatures","coin_mixing_coinjoin_coin_control_utxo","consensus","core-source-code","cryptography","ctv-covenants","curriculum","cyles","decentralized","derivation_path","developers","difficulty-adjustment","discrete_log_contracts__dlcs","dollar-bitcoin_milkshake_theory","dominant","dust","elevator_pitches","energy","environment___energy","evidence-against-alts","extension-blocks","faith___religion","faq-glossary","fedi-ark","fedimints","feedback_loops","free_and_open_source_software__foss","fun-facts","game_theory","games","geopolitics___macroeconomics","giga-chad","governance","graphics","ham_radio","hardware","health","history","human_rights__social_justice_and_freedo","improved_incentive_structure","informational-sites","international","investment-strategy","jobs-earn","laws_of_thermodynamics","layer-2-lightning","layer-3-sidechains","lightning_node","lindy_effect","market_cap","math","mathematics","maximalism","memes-funny","mev","mining","misconceptions-fud","money","movies-tv","music","network_effects","news-adoption","nodes","nostr","one-stop-shop","op-codes","open_source","oracle","orange-pilling","ordinals","ordinals__nfts_on_bitcoin__and_block_spa","organic","peace_and_anti-war","peaceful","philosophy","podcasts","poems-stories","politics","pow-vs-pos","predictions","privacy-nonkyc","problems-of-money","programmable","projects-diy","public_key_vs_private_key","rbf","referral-links","regulation","research-theses","risks__threats__attack_vectors__weaknes","rollups","satoshi-nakamoto","sats__or__bits","scalability","scarce","secure","self-custody","sidechains","simplified_payment_verification__spv","smart-contracts","social-media","soft_vs_hard_forks","softwar","stablecoins","stratum_v2","submarine_swap","supranational","swag-merch","swaps","ta_tips","tail_emission","taproot","taro","the_future","time","time_preference","toxicity","transaction_fees","unpopular_opinions","use-cases","utxos","vbyte","videos","web5","whitepaper"]);

// ===== SATS FAUCET CONFIG =====
const FAUCET = {
    POINTS_PER_SAT: 10,
    MIN_WITHDRAWAL_SATS: 100,
    MAX_PER_CLAIM_SATS: faucetGuard.MAX_PER_CLAIM_SATS,
    MAX_DAILY_PER_USER_SATS: faucetGuard.MAX_DAILY_PER_USER_SATS,
    MAX_LIFETIME_PER_USER_SATS: 15000,
    GLOBAL_DAILY_MAX_SATS: 10000,
    COOLDOWN_HOURS: 24,
    MIN_ACCOUNT_AGE_DAYS: 7,
    MIN_CHANNELS_READ: 10,
    WALLET_BALANCE_FLOOR_SATS: 5000,
    // Getter: the value comes from the NWC_URL secret on bound functions only.
    get NWC_URL() { return nwcUrl(); }
};

// Authenticator sessions are totp_sessions/{uid}_{sessionId}.
// New setups fail closed until TOTP_ENCRYPTION_KEY is a 64-hex secret.
// Existing plaintext secrets still verify. Deploy the bound functions, then
// run migrate-totp-secrets.js (dry run, then --apply).
const { initSecondFactor, sweepExpiredMfaRows } = require('./src/secondFactor');
const secondFactor = initSecondFactor({
    db: db,
    admin: admin,
    HttpsError: functionsV1.https.HttpsError,
    authenticator: authenticator,
    QRCode: QRCode,
});
exports.totpSetup = secondFactor.totpSetup;
exports.totpVerify = secondFactor.totpVerify;
exports.totpCheck = secondFactor.totpCheck;
exports.totpDisable = secondFactor.totpDisable;
exports.totpStatus = secondFactor.totpStatus;
exports.totpRevokeSession = secondFactor.totpRevokeSession;
exports.totpResumeDevice = secondFactor.totpResumeDevice;
exports.totpStepUp = secondFactor.totpStepUp;
exports.totpListDevices = secondFactor.totpListDevices;
exports.totpRevokeDevice = secondFactor.totpRevokeDevice;
exports.totpSignOutOtherDevices = secondFactor.totpSignOutOtherDevices;
exports.totpRevokeAllTrust = secondFactor.totpRevokeAllTrust;
exports.issueRecoveryCodes = secondFactor.issueRecoveryCodes;
exports.regenerateRecoveryCodes = secondFactor.regenerateRecoveryCodes;
exports.useRecoveryCode = secondFactor.useRecoveryCode;
exports.phoneFactorRemoved = secondFactor.phoneFactorRemoved;
exports.adminResetSecondFactor = secondFactor.adminResetSecondFactor;
exports.recordKnownPhoneFactor = secondFactor.recordKnownPhoneFactor;

// =============================================
// Streak Reminder Push Notifications
// Fires at midnight UTC = 7 PM ET, warning users before the 5 AM UTC reset.
// Category "reminders". broadcastCategory checks each user's pref.
// =============================================
const { runDispatch: runResetReminders } = require('./src/dispatchResetReminders');

// Opt-in reset reminders. Every 15 minutes. Quiet hours and per-reset
// switches are decided in resetReminders.js. A claim doc stops a retry
// from sending the same reset twice. Category "reminders".
exports.dispatchResetReminders = onSchedule({
    schedule: 'every 15 minutes',
    timeZone: 'UTC',
    timeoutSeconds: 540,
    retryCount: 0,
}, async () => {
    try {
        const result = await runResetReminders(db, admin, sendUserPush, Date.now());
        console.log('Reset reminders', JSON.stringify(result));
    } catch (e) {
        console.error('Reset reminders failed', e && e.message);
    }
    return null;
});

exports.streakReminder = onSchedule({ schedule: '0 0 * * *', timeZone: 'UTC', timeoutSeconds: 540 }, async (event) => {
        const today = getOffsetDateKey();
        const result = await broadcastCategory('reminders', async function (uid, userData) {
            const streak = userData.streak || 0;
            const lastVisit = userData.lastVisit;
            if (streak < 2 || !lastVisit || lastVisit === today) return null;
            return {
                title: 'Your ' + streak + '-day streak is about to expire',
                body: 'Open Bitcoin Quest before the reset to keep it alive.',
                url: 'https://bitcoineducation.quest/'
            };
        });
        console.log('Streak reminders', JSON.stringify(result));
        return null;
    });

// =============================================
// Weekly Quest Reminder (every Monday 3 PM UTC)
// =============================================
exports.weeklyQuestReminder = onSchedule({ schedule: '0 15 * * 1', timeZone: 'UTC', timeoutSeconds: 540 }, async (event) => {
        const result = await broadcastCategory('reminders', async function () {
            return {
                title: 'Start your Quest',
                body: 'New Bitcoin questions and channels are waiting.',
                url: 'https://bitcoineducation.quest/#questhub'
            };
        });
        console.log('Weekly quest reminders', JSON.stringify(result));
        return null;
    });

// =============================================
// Clean up stale/invalid push tokens (weekly)
// Dry-run probes each device token and deletes the ones FCM rejects.
// =============================================
exports.cleanPushTokens = onSchedule({ schedule: '0 3 * * 0', timeZone: 'UTC', timeoutSeconds: 540 }, async (event) => {
        const cleaned = await cleanStaleTokens();
        console.log('Cleaned ' + cleaned + ' stale push tokens');
        return null;
    });

// Admin claim can target any uid. Anyone else can target only themselves.
// The body is fixed server-side so a caller cannot put text in the notification.
exports.sendTestPush = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    const caller = context.auth.uid;
    const isAdmin = context.auth.token && context.auth.token.admin === true;
    const target = String((data && data.uid) || caller).trim();
    if (!/^[A-Za-z0-9_-]{4,128}$/.test(target)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'uid required');
    }
    if (!testPushTargetAllowed(caller, target, isAdmin)) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }
    const result = await sendUserPush(target, 'rewards', {
        title: 'Bitcoin Quest test',
        body: 'Push is working on this device.',
        url: 'https://bitcoineducation.quest/#settings-notifications',
        type: 'test'
    }, {
        ignorePrefs: true,
        rateCategory: 'test',
        rateMax: isAdmin ? 20 : 3
    });
    return {
        ok: (result.sent || 0) > 0,
        sent: result.sent || 0,
        failed: result.failed || 0,
        reason: result.reason || ''
    };
});

// =============================================
// Nostr Sign-In (NIP-07)
// Verify Schnorr signature and issue Firebase custom token
// =============================================
exports.nostrAuth = functionsV1.https.onCall(async (data, context) => {
    const { pubkey, sig, event } = data;

    if (!pubkey || !sig || !event) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Missing pubkey, sig, or event');
    }

    // Rate limiting: max 5 nostrAuth calls per IP per hour (atomic transaction).
    // The doc id is a keyed hash. The address is not stored.
    const nostrIP = faucetGuard.clientIpFromRequest(context && context.rawRequest);
    if (nostrIP) {
        const { networkRateDocId } = require('./src/rateLimitSalt');
        const nostrNow = Date.now();
        const nostrRateRef = db.collection('rate_limits').doc(await networkRateDocId(db, 'nostr_', nostrIP, nostrNow));
        const nostrExpire = new Date(nostrNow + 24 * 60 * 60 * 1000);
        await db.runTransaction(async (tx) => {
            const nostrRateDoc = await tx.get(nostrRateRef);
            if (nostrRateDoc.exists) {
                const rd = nostrRateDoc.data();
                const windowStart = rd.windowStart ? (rd.windowStart.toDate ? rd.windowStart.toDate() : new Date(rd.windowStart)) : null;
                if (windowStart && (Date.now() - windowStart.getTime()) < 3600000) {
                    if ((rd.attempts || 0) >= 5) {
                        throw new functionsV1.https.HttpsError('resource-exhausted', 'Too many sign-in attempts. Try again later.');
                    }
                    tx.update(nostrRateRef, { attempts: (rd.attempts || 0) + 1, expireAt: nostrExpire });
                } else {
                    tx.set(nostrRateRef, { attempts: 1, windowStart: admin.firestore.FieldValue.serverTimestamp(), expireAt: nostrExpire });
                }
            } else {
                tx.set(nostrRateRef, { attempts: 1, windowStart: admin.firestore.FieldValue.serverTimestamp(), expireAt: nostrExpire });
            }
        });
    }

    // Validate pubkey format (64 hex chars)
    if (!/^[a-f0-9]{64}$/.test(pubkey)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid pubkey format');
    }

    // Parse and validate the event
    let nostrEvent;
    try {
        nostrEvent = typeof event === 'string' ? JSON.parse(event) : event;
    } catch(e) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid event format');
    }

    // Verify it's a kind 27235 (NIP-98 HTTP Auth) or kind 22242 (auth) event
    if (nostrEvent.kind !== 27235 && nostrEvent.kind !== 22242) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid event kind');
    }

    // Verify event is recent (within 5 minutes)
    const eventTime = nostrEvent.created_at || 0;
    const now = Math.floor(Date.now() / 1000);
    if (Math.abs(now - eventTime) > 300) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Event too old or too far in future');
    }

    // Verify the Schnorr signature
    try {
        const secp = require('@noble/secp256k1');
        const crypto = require('crypto');

        // Required for @noble/secp256k1 v1.x on Node 22+
        if (!secp.utils.sha256Sync) {
            secp.utils.sha256Sync = (...msgs) => {
                const h = crypto.createHash('sha256');
                msgs.forEach(m => h.update(m));
                return Uint8Array.from(h.digest());
            };
        }
        if (!secp.utils.hmacSha256Sync) {
            secp.utils.hmacSha256Sync = (key, ...msgs) => {
                const h = crypto.createHmac('sha256', key);
                msgs.forEach(m => h.update(m));
                return Uint8Array.from(h.digest());
            };
        }

        // Compute event ID (SHA256 of serialized event per NIP-01)
        const serialized = JSON.stringify([
            0,
            nostrEvent.pubkey,
            nostrEvent.created_at,
            nostrEvent.kind,
            nostrEvent.tags || [],
            nostrEvent.content || ''
        ]);
        const eventId = crypto.createHash('sha256').update(serialized).digest('hex');

        // SECURITY: Always verify the signature against our OWN recomputed eventId,
        // never against a client-supplied id. Accepting a client-supplied id allows an
        // attacker to harvest any real (id, sig, pubkey) triple from a public Nostr note
        // and replay it as a login event, forging kind/created_at to pass freshness checks
        // while the signature still verifies correctly against the original note's id.
        //
        // If the client provides an id it must match our computation, otherwise reject.
        // This is the canonical NIP-01 requirement: id = SHA256 of the serialized event.
        if (nostrEvent.id && nostrEvent.id !== eventId) {
            console.error('Nostr event id mismatch. client:', nostrEvent.id.substring(0,16), 'computed:', eventId.substring(0,16));
            throw new functionsV1.https.HttpsError('permission-denied', 'Event id mismatch - signature not bound to this event');
        }

        // Get the actual signature - from the event object or the top-level sig param
        const actualSig = (nostrEvent.sig && /^[a-f0-9]{128}$/.test(nostrEvent.sig)) ? nostrEvent.sig : sig;

        // Verify signature against the server-recomputed eventId only
        const sigBytes = Buffer.from(actualSig, 'hex');
        const pubkeyBytes = Buffer.from(pubkey, 'hex');

        let valid = false;
        try {
            valid = secp.schnorr.verifySync(sigBytes, Buffer.from(eventId, 'hex'), pubkeyBytes);
        } catch(e1) { /* falls through to !valid throw below */ }

        if (!valid) {
            console.error('Nostr sig verify FAILED. computedId:', eventId.substring(0,16), 'sigLen:', actualSig.length, 'pubkey:', pubkey.substring(0,16));
            throw new functionsV1.https.HttpsError('permission-denied', 'Signature verification failed');
        }
    } catch(e) {
        if (e instanceof functionsV1.https.HttpsError) throw e;
        console.error('Nostr sig verify error:', e.message, 'sig len:', sig ? sig.length : 0, 'pubkey:', pubkey ? pubkey.substring(0,16) : 'none');
        throw new functionsV1.https.HttpsError('internal', 'Signature verification failed');
    }

    // Create or get Firebase user by Nostr pubkey
    const nostrUid = 'nostr:' + pubkey;

    try {
        // Try to get existing user
        await admin.auth().getUser(nostrUid);
    } catch(e) {
        // Create new user
        await admin.auth().createUser({
            uid: nostrUid,
            displayName: 'npub...' + pubkey.substring(0, 8),
        });
    }

    // Create custom token
    const customToken = await admin.auth().createCustomToken(nostrUid, {
        nostrPubkey: pubkey,
    });

    // Store/update pubkey in Firestore. created is immutable after the first
    // write, so a doc created here without it can never be fixed by the client.
    const nostrRef = db.collection('users').doc(nostrUid);
    const nostrExisting = await nostrRef.get();
    const nostrPatch = {
        nostr: pubkey,
        lastLogin: admin.firestore.FieldValue.serverTimestamp(),
    };
    await joinDate.applyMissingJoin(admin, nostrUid, nostrPatch, nostrExisting);
    await nostrRef.set(nostrPatch, { merge: true });

    return { token: customToken, uid: nostrUid };
});

// =============================================
// LNURL-auth - Lightning Login
// =============================================

// Step 1: Generate a challenge (k1) and return LNURL
exports.lnAuthChallenge = functionsV1.https.onCall(async (data, context) => {
    // Rate limiting: max 10 challenges per IP per hour (atomic transaction).
    // The doc id is a keyed hash. The address is not stored.
    const lnIP = faucetGuard.clientIpFromRequest(context && context.rawRequest);
    if (lnIP) {
        const { networkRateDocId } = require('./src/rateLimitSalt');
        const lnNow = Date.now();
        const lnRateRef = db.collection('rate_limits').doc(await networkRateDocId(db, 'lnauth_', lnIP, lnNow));
        const lnExpire = new Date(lnNow + 24 * 60 * 60 * 1000);
        await db.runTransaction(async (tx) => {
            const lnRateDoc = await tx.get(lnRateRef);
            if (lnRateDoc.exists) {
                const rd = lnRateDoc.data();
                const ws = rd.windowStart ? (rd.windowStart.toDate ? rd.windowStart.toDate() : new Date(rd.windowStart)) : null;
                if (ws && (Date.now() - ws.getTime()) < 3600000) {
                    if ((rd.attempts || 0) >= 10) throw new functionsV1.https.HttpsError('resource-exhausted', 'Too many requests. Try again later.');
                    tx.update(lnRateRef, { attempts: (rd.attempts || 0) + 1, expireAt: lnExpire });
                } else {
                    tx.set(lnRateRef, { attempts: 1, windowStart: admin.firestore.FieldValue.serverTimestamp(), expireAt: lnExpire });
                }
            } else {
                tx.set(lnRateRef, { attempts: 1, windowStart: admin.firestore.FieldValue.serverTimestamp(), expireAt: lnExpire });
            }
        });
    }

    const crypto = require('crypto');
    const k1 = crypto.randomBytes(32).toString('hex');

    // Store challenge in Firestore with 5-minute TTL
    await db.collection('lnauth_challenges').doc(k1).set({
        created: admin.firestore.FieldValue.serverTimestamp(),
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
        status: 'pending',
    });

    // Build the LNURL-auth URL
    // This points to our HTTP callback endpoint
    const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || 'bitcoin-education-archive';
    const region = 'us-central1';
    const callbackUrl = `https://${region}-${projectId}.cloudfunctions.net/lnAuthCallback?tag=login&k1=${k1}&action=login`;

    // Bech32-encode the URL as LNURL
    const lnurlEncoded = bech32Encode(callbackUrl);

    return { k1, lnurl: lnurlEncoded, callbackUrl };
});

// Step 2: HTTP callback endpoint - wallet calls this with sig + key
exports.lnAuthCallback = functionsV1.https.onRequest(async (req, res) => {
    // CORS headers
    res.set('Access-Control-Allow-Origin', 'https://bitcoineducation.quest');

    const { k1, sig, key, tag } = req.query;

    if (!k1 || !sig || !key) {
        return res.json({ status: 'ERROR', reason: 'Missing k1, sig, or key' });
    }

    // Validate k1 exists and is pending
    const challengeDoc = await db.collection('lnauth_challenges').doc(k1).get();
    if (!challengeDoc.exists) {
        return res.json({ status: 'ERROR', reason: 'Unknown or expired challenge' });
    }
    const challenge = challengeDoc.data();
    if (challenge.status !== 'pending') {
        return res.json({ status: 'ERROR', reason: 'Challenge already used' });
    }
    // Check expiry
    if (challenge.expiresAt && challenge.expiresAt.toDate() < new Date()) {
        await db.collection('lnauth_challenges').doc(k1).delete();
        return res.json({ status: 'ERROR', reason: 'Challenge expired' });
    }

    // Verify the ECDSA signature
    try {
        const secp = require('@noble/secp256k1');
        const crypto2 = require('crypto');

        // Required for @noble/secp256k1 v1.x on Node 22+
        if (!secp.utils.sha256Sync) {
            secp.utils.sha256Sync = (...msgs) => {
                const h = crypto2.createHash('sha256');
                msgs.forEach(m => h.update(m));
                return Uint8Array.from(h.digest());
            };
        }
        if (!secp.utils.hmacSha256Sync) {
            secp.utils.hmacSha256Sync = (key, ...msgs) => {
                const h = crypto2.createHmac('sha256', key);
                msgs.forEach(m => h.update(m));
                return Uint8Array.from(h.digest());
            };
        }

        const k1Bytes = Buffer.from(k1, 'hex');
        const sigBytes = Buffer.from(sig, 'hex');
        const keyBytes = Buffer.from(key, 'hex');

        // DER-decode the signature to get r,s
        const parsed = parseDERSignature(sigBytes);
        if (!parsed) {
            return res.json({ status: 'ERROR', reason: 'Invalid signature format' });
        }

        // Verify using secp256k1
        const sigObj = new secp.Signature(parsed.r, parsed.s);
        const valid = secp.verify(sigObj, k1Bytes, keyBytes);

        if (!valid) {
            return res.json({ status: 'ERROR', reason: 'Invalid signature' });
        }
    } catch(e) {
        console.error('LNURL-auth sig verify error:', e);
        return res.json({ status: 'ERROR', reason: 'Signature verification failed' });
    }

    // Signature valid - mark challenge as completed with the linking key
    // Firebase UIDs max 128 chars. If key is too long (uncompressed pubkey = 130 hex), hash it.
    const crypto3 = require('crypto');
    const lnUid = ('ln:' + key).length <= 128 ? 'ln:' + key : 'ln:' + crypto3.createHash('sha256').update(key).digest('hex');

    // Create Firebase auth user if needed
    try {
        await admin.auth().getUser(lnUid);
    } catch(e) {
        try {
            await admin.auth().createUser({
                uid: lnUid,
                displayName: '⚡wallet-' + key.substring(0, 12),
            });
        } catch(createErr) {
            console.error('Create user error:', createErr);
            return res.json({ status: 'ERROR', reason: 'Failed to create user account' });
        }
    }

    // Create custom token
    let customToken;
    try {
        customToken = await admin.auth().createCustomToken(lnUid, {
            lnPubkey: key,
        });
    } catch(tokenErr) {
        console.error('Custom token error:', tokenErr);
        return res.json({ status: 'ERROR', reason: 'Failed to generate auth token. Please try again.' });
    }

    // Update challenge doc with auth result
    // Mark challenge as completed - token is generated fresh by lnAuthVerify (never stored)
    await db.collection('lnauth_challenges').doc(k1).update({
        status: 'completed',
        linkingKey: key,
        uid: lnUid,
        completedAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    // Update/create user doc. Same created-field rule as nostrAuth: the first
    // server write has to carry the join instant or the client cannot add it.
    const lnRef = db.collection('users').doc(lnUid);
    const lnExisting = await lnRef.get();
    const lnPatch = {
        lnPubkey: key,
        authMethod: 'lightning',
        lastLogin: admin.firestore.FieldValue.serverTimestamp(),
    };
    await joinDate.applyMissingJoin(admin, lnUid, lnPatch, lnExisting);
    await lnRef.set(lnPatch, { merge: true });

    return res.json({ status: 'OK' });
});

// Step 3: Client polls this to check if wallet completed auth
exports.lnAuthVerify = functionsV1.https.onCall(async (data, context) => {
    const { k1 } = data;
    if (!k1) throw new functionsV1.https.HttpsError('invalid-argument', 'Missing k1');

    // Rate limiting: max 20 polls per IP per minute (atomic transaction).
    // The doc id is a keyed hash. The address is not stored.
    const verifyIP = (context.rawRequest && context.rawRequest.ip) || 'unknown';
    if (verifyIP !== 'unknown') {
        const { networkRateDocId } = require('./src/rateLimitSalt');
        const verifyNow = Date.now();
        const vrRef = db.collection('rate_limits').doc(await networkRateDocId(db, 'lnverify_', verifyIP, verifyNow));
        const verifyExpire = new Date(verifyNow + 24 * 60 * 60 * 1000);
        await db.runTransaction(async (tx) => {
            const vrDoc = await tx.get(vrRef);
            if (vrDoc.exists) {
                const rd = vrDoc.data();
                const ws = rd.windowStart ? (rd.windowStart.toDate ? rd.windowStart.toDate() : new Date(rd.windowStart)) : null;
                if (ws && (Date.now() - ws.getTime()) < 60000) {
                    if ((rd.attempts || 0) >= 20) throw new functionsV1.https.HttpsError('resource-exhausted', 'Too many requests');
                    tx.update(vrRef, { attempts: (rd.attempts || 0) + 1, expireAt: verifyExpire });
                } else {
                    tx.set(vrRef, { attempts: 1, windowStart: admin.firestore.FieldValue.serverTimestamp(), expireAt: verifyExpire });
                }
            } else {
                tx.set(vrRef, { attempts: 1, windowStart: admin.firestore.FieldValue.serverTimestamp(), expireAt: verifyExpire });
            }
        });
    }

    // [SECURITY FIX] Atomic consume: claim challenge in a transaction to prevent TOCTOU
    // (two concurrent calls both minting tokens). Soft-consume BEFORE createCustomToken so a
    // mint failure does not permanently destroy a wallet-signed k1.
    let challenge;
    const challengeRef = db.collection('lnauth_challenges').doc(k1);
    try {
        await db.runTransaction(async (tx) => {
            const doc = await tx.get(challengeRef);
            if (!doc.exists) throw new functionsV1.https.HttpsError('not-found', 'Challenge not found');
            const data = doc.data();
            if (data.expiresAt) {
                const expires = data.expiresAt.toDate ? data.expiresAt.toDate() : new Date(data.expiresAt);
                if (Date.now() > expires.getTime()) {
                    tx.delete(doc.ref);
                    throw new functionsV1.https.HttpsError('deadline-exceeded', 'Challenge expired');
                }
            }
            if (data.status === 'completed') {
                // First claim — flip to consumed so only one caller proceeds
                tx.update(doc.ref, {
                    status: 'consumed',
                    consumedAt: admin.firestore.FieldValue.serverTimestamp(),
                    mintPending: true,
                });
                challenge = data;
            } else if (data.status === 'consumed' && data.mintPending === true) {
                // Prior mint failed — allow a single remint attempt by clearing mintPending claim
                tx.update(doc.ref, { mintPending: false, remintAt: admin.firestore.FieldValue.serverTimestamp() });
                challenge = data;
            } else {
                throw new functionsV1.https.HttpsError('not-found', 'Not yet authenticated');
            }
        });
    } catch (e) {
        if (e instanceof functionsV1.https.HttpsError) throw e;
        throw new functionsV1.https.HttpsError('internal', 'Transaction failed');
    }

    const uid = challenge.uid;
    const linkingKey = challenge.linkingKey;
    if (!uid) throw new functionsV1.https.HttpsError('internal', 'Invalid challenge state');

    let token;
    try {
        token = await admin.auth().createCustomToken(uid, { lnPubkey: linkingKey || '' });
    } catch(e) {
        // Restore mintPending so a later poll can remint
        try { await challengeRef.update({ mintPending: true }); } catch (_) {}
        throw new functionsV1.https.HttpsError('internal', 'Token generation failed');
    }

    // Hard-delete after successful mint (one-time use)
    try { await challengeRef.delete(); } catch (_) { /* best-effort cleanup */ }

    return { token: token, uid: uid };
});

// Helper: Parse DER-encoded ECDSA signature into r, s BigInts
function parseDERSignature(buf) {
    try {
        if (buf[0] !== 0x30) return null;
        let offset = 2;
        // r
        if (buf[offset] !== 0x02) return null;
        offset++;
        const rLen = buf[offset]; offset++;
        const rBytes = buf.slice(offset, offset + rLen); offset += rLen;
        // s
        if (buf[offset] !== 0x02) return null;
        offset++;
        const sLen = buf[offset]; offset++;
        const sBytes = buf.slice(offset, offset + sLen);

        const r = BigInt('0x' + Buffer.from(rBytes).toString('hex'));
        const s = BigInt('0x' + Buffer.from(sBytes).toString('hex'));
        return { r, s };
    } catch(e) {
        return null;
    }
}

// Helper: Bech32 encode URL to LNURL format
function bech32Encode(url) {
    const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
    const hrp = 'lnurl';

    function polymod(values) {
        let chk = 1;
        for (let p = 0; p < values.length; ++p) {
            let top = chk >> 25;
            chk = ((chk & 0x1ffffff) << 5) ^ values[p];
            for (let i = 0; i < 5; ++i) {
                if ((top >> i) & 1) {
                    chk ^= [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3][i];
                }
            }
        }
        return chk;
    }

    function hrpExpand(hrp) {
        let ret = [];
        for (let p = 0; p < hrp.length; ++p) ret.push(hrp.charCodeAt(p) >> 5);
        ret.push(0);
        for (let p = 0; p < hrp.length; ++p) ret.push(hrp.charCodeAt(p) & 31);
        return ret;
    }

    function createChecksum(hrp, data) {
        let values = hrpExpand(hrp).concat(data).concat([0, 0, 0, 0, 0, 0]);
        let pm = polymod(values) ^ 1;
        let ret = [];
        for (let p = 0; p < 6; ++p) ret.push((pm >> (5 * (5 - p))) & 31);
        return ret;
    }

    function convertBits(data, fromBits, toBits, pad) {
        let acc = 0, bits = 0, ret = [], maxv = (1 << toBits) - 1;
        for (let p = 0; p < data.length; ++p) {
            let value = data[p];
            acc = (acc << fromBits) | value;
            bits += fromBits;
            while (bits >= toBits) {
                bits -= toBits;
                ret.push((acc >> bits) & maxv);
            }
        }
        if (pad) {
            if (bits > 0) ret.push((acc << (toBits - bits)) & maxv);
        }
        return ret;
    }

    const urlBytes = Buffer.from(url, 'utf-8');
    const data5bit = convertBits(Array.from(urlBytes), 8, 5, true);
    const checksum = createChecksum(hrp, data5bit);
    const combined = data5bit.concat(checksum);

    let result = hrp + '1';
    for (let p = 0; p < combined.length; ++p) result += CHARSET.charAt(combined[p]);
    return result.toUpperCase();
}

// =============================================
// Forum Post Notification - email admin on new post
// =============================================
exports.onForumPost = onDocumentCreated({
    document: 'forum_posts/{postId}',
    retry: true,
}, async (event) => {
    // Defer the forum-post ticket (and the admin notice) while offline.
    if (await killSwitchIsOn()) throw new Error('kill switch on: defer forum post ticket');
    const context = { params: event.params };
    const postId = context.params && context.params.postId;
    if (!postId) return null;
    // Redelivery can arrive after the post was deleted or removed; skip if gone.
    const live = await db.collection('forum_posts').doc(postId).get();
    if (!live.exists) return null;
    const post = live.data() || {};
        if (!activityCounters.forumActivityAwardable(post)) return null;
        const authorId = post.authorId || 'unknown';
        if (authorId !== 'unknown' && String(post.title || '').trim()) {
            await grantServerTickets(authorId, 'forum_post_ticket');
        }

        try {
            // 🔒 SECURITY (M-NEW-21): Rate limit admin emails to prevent amplification attacks
            // Check for other forum post notifications from this user in the last hour
            const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
            const recentNotifsSnap = await db.collection('admin_notifications')
                .where('type', '==', 'forum_post')
                .where('authorId', '==', authorId)
                .where('createdAt', '>', oneHourAgo)
                .limit(5)
                .get();

            // If user has triggered > 3 notification emails in an hour, skip the email (but log the notif)
            const skipEmail = recentNotifsSnap.size >= 3;

            // Store notification for admin (server-side only)
            await db.collection('admin_notifications').add({
                type: 'forum_post',
                postId: postId,
                authorId: authorId,
                title: post.title || '',
                author: post.authorName || 'Unknown',
                category: post.category || 'general',
                body: (post.body || '').substring(0, 200),
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                read: false,
                emailSent: !skipEmail
            });

            if (skipEmail) {
                console.log(`[ForumNotif] Skipping email for user ${authorId} (rate limit exceeded)`);
                return null;
            }

            // Send email via nodemailer
            const nodemailer = require('nodemailer');
            const transporter = nodemailer.createTransport({
                service: 'gmail',
                auth: {
                    user: functions.config().mail ? functions.config().mail.user : '',
                    pass: functions.config().mail ? functions.config().mail.pass : ''
                }
            });

            if (functions.config().mail && functions.config().mail.user) {
                await transporter.sendMail({
                    from: '"Bitcoin Education Archive" <' + functions.config().mail.user + '>',
                    to: 'info.603btc@gmail.com',
                    subject: '🗣️ New Forum Post: ' + (post.title || 'Untitled'),
                    html: '<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:20px;">' +
                        '<h2 style="color:#f7931a;">🗣️ New Forum Post</h2>' +
                        '<div style="background:#1a1a2e;border:1px solid #333;border-radius:12px;padding:16px;margin-bottom:16px;">' +
                            '<h3 style="color:#fff;margin:0 0 8px;">' + _escHtml(post.title || 'Untitled') + '</h3>' +
                            '<div style="color:#aaa;font-size:0.9rem;">By: ' + _escHtml(post.authorName || 'Unknown') + ' · Category: ' + _escHtml(post.category || 'general') + '</div>' +
                            (post.body ? '<p style="color:#ccc;margin-top:12px;">' + _escHtml((post.body || '').substring(0, 300)) + (post.body.length > 300 ? '...' : '') + '</p>' : '') +
                        '</div>' +
                        '<a href="https://bitcoineducation.quest/#forum" style="display:inline-block;padding:10px 24px;background:#f7931a;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold;">View Forum →</a>' +
                    '</div>'
                });
            }
        } catch(e) {
            console.error('Forum notification error:', e);
        }

        return null;
    });

// Nacho announces a new top-level PlebTalk post or Marketplace listing in
// Global Chat, then mirrors it through the shoutout Telegram bridge.
// Separate from onForumPost so a mail failure cannot drop the chat post.
const { announceActivity, retractActivity, retractIfRemoved } = require('./src/activityShoutout');
const { countMarketplaceListing } = require('./src/marketListingCount');
const { handleArticlePublishWrite } = require('./src/articlePublishXp');

const ACTIVITY_SHOUTOUT_OPTS = { maxInstances: 10 };

exports.onForumShoutout = onDocumentCreated({
    document: 'forum_posts/{postId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    if (!activityCounters.forumActivityAwardable(event.data.data())) return null;
    try {
        await announceActivity({
            kind: 'forum',
            id: event.params.postId,
            db: db,
            admin: admin,
            eventData: event.data.data(),
        });
    } catch (e) {
        console.error('[onForumShoutout] failed', e && e.message ? e.message : '');
        throw e;
    }
    return null;
});

exports.onMarketplaceShoutout = onDocumentCreated({
    document: 'marketplace/{listingId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    try {
        await announceActivity({
            kind: 'marketplace',
            id: event.params.listingId,
            db: db,
            admin: admin,
            eventData: event.data.data(),
        });
    } catch (e) {
        console.error('[onMarketplaceShoutout] failed', e && e.message ? e.message : '');
        throw e;
    }
    return null;
});

// Listing badge counter. Separate from the shoutout so a Nacho skip or its
// grace delay does not drop the count. Idempotent per listing id.
exports.onMarketplaceListingCount = onDocumentCreated({
    document: 'marketplace/{listingId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
    retry: true,
}, async (event) => {
    if (await killSwitchIsOn()) throw new Error('kill switch on: defer marketplace listing grant');
    const listingId = event.params && event.params.listingId;
    if (!listingId) return null;
    // Redelivery can arrive after the listing was deleted or removed; skip if gone.
    const live = await db.collection('marketplace').doc(listingId).get();
    if (!live.exists) return null;
    const listing = live.data() || {};
    if (listing.status === 'deleted' || listing.status === 'removed') return null;
    try {
        // Count first so grantFamily sees the updated marketListings tally.
        // Then grant the badge even on already_counted, so a retry after a
        // failed badge grant is not dropped. Tickets are last (idempotent).
        const counted = await countMarketplaceListing({
            db: db,
            admin: admin,
            listingId: listingId,
            data: listing,
        });
        if (counted && counted.uid && (counted.counted || counted.reason === 'already_counted')) {
            await grantFamily(db, admin, counted.uid, familyFor('marketListings'));
        }
        if (listing.sellerUid) {
            await grantServerTickets(listing.sellerUid, 'marketplace_listing_ticket');
        }
    } catch (e) {
        console.error('[onMarketplaceListingCount] failed', e && e.message ? e.message : '');
        throw e;
    }
    return null;
});


exports.onMarketplaceMessageCount = onDocumentCreated({
    document: 'marketplace_messages/{messageId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
    retry: true,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) throw new Error('kill switch on: defer marketplace message badge');
    try {
        const counted = await countMarketplaceMessage({ db: db, admin: admin, data: event.data.data() });
        if (counted && counted.counted && counted.uid) {
            await grantFamily(db, admin, counted.uid, familyFor('marketMessages'));
        }
    } catch (e) {
        console.error('[onMarketplaceMessageCount] failed', e && e.message ? e.message : '');
    }
    return null;
});

exports.onMarketplaceSaleCount = onDocumentUpdated({
    document: 'marketplace/{listingId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data || !event.data.after) return null;
    if (await killSwitchIsOn()) return null;
    try {
        const counted = await countMarketplaceSale({
            db: db,
            admin: admin,
            listingId: event.params.listingId,
            before: event.data.before && event.data.before.exists ? event.data.before.data() : {},
            after: event.data.after.exists ? event.data.after.data() : {},
        });
        if (counted && counted.counted && counted.uid) {
            await grantFamily(db, admin, counted.uid, familyFor('marketSold'));
        }
    } catch (e) {
        console.error('[onMarketplaceSaleCount] failed', e && e.message ? e.message : '');
    }
    return null;
});


// Shared kill-switch check for value-granting triggers (gateExport only
// wraps callables and schedules). Fail closed. Triggers with retry:true
// throw so the event is redelivered after the switch is off.
async function killSwitchIsOn() {
    return require('./src/killSwitch').isOffline(db);
}

exports.onChatBadgeCount = onDocumentCreated({
    document: 'global_chat/{messageId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) return null;
    try { await activityCounters.recordChat(db, admin, event.data.data()); }
    catch (e) { console.warn('[onChatBadgeCount]', e && e.message); }
    return null;
});

exports.onDmBadgeCount = onDocumentCreated({
    document: 'dm_conversations/{threadId}/messages/{messageId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) return null;
    try { await activityCounters.recordDm(db, admin, event.data.data()); }
    catch (e) { console.warn('[onDmBadgeCount]', e && e.message); }
    return null;
});

exports.onForumPostBadgeCount = onDocumentCreated({
    document: 'forum_posts/{postId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) return null;
    try {
        const recorded = await activityCounters.recordForumPost(db, admin, event.data.data());
        if (recorded && recorded.bumped && recorded.uid) {
            await require('./src/raidBossEngine').queueForumDamage(db, admin, {
                kind: 'forum',
                sourceId: String(event.params.postId || ''),
                uid: recorded.uid,
                data: event.data.data(),
                now: new Date(),
            });
        }
    }
    catch (e) { console.warn('[onForumPostBadgeCount]', e && e.message); }
    return null;
});

exports.onForumReplyBadgeCount = onDocumentCreated({
    document: 'forum_replies/{replyId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) return null;
    try { await activityCounters.recordForumReply(db, admin, event.data.data()); }
    catch (e) { console.warn('[onForumReplyBadgeCount]', e && e.message); }
    return null;
});

const replyCounts = require('./src/replyCounts');

exports.onForumReplyCount = onDocumentCreated({
    document: 'forum_replies/{replyId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    try { await replyCounts.onForumReplyCreated(db, event.data.data(), event.id); }
    catch (e) { console.warn('[onForumReplyCount]', e && e.message); }
    return null;
});

exports.onForumReplyCountDeleted = onDocumentDeleted({
    document: 'forum_replies/{replyId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    try { await replyCounts.onForumReplyDeleted(db, event.data && event.data.data(), event.id); }
    catch (e) { console.warn('[onForumReplyCountDeleted]', e && e.message); }
    return null;
});

exports.onArticleReplyCount = onDocumentCreated({
    document: 'article_replies/{replyId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    try { await replyCounts.onArticleReplyCreated(db, event.data.data(), event.id); }
    catch (e) { console.warn('[onArticleReplyCount]', e && e.message); }
    return null;
});

exports.onBeatsUploadBadgeCount = onDocumentCreated({
    document: 'beats_tracks/{trackId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) return null;
    try { await activityCounters.recordBeatsUpload(db, admin, event.data.data()); }
    catch (e) { console.warn('[onBeatsUploadBadgeCount]', e && e.message); }
    return null;
});

exports.onArticleBadgeCount = onDocumentCreated({
    document: 'articles/{articleId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) return null;
    try {
        const recorded = await activityCounters.recordArticle(db, admin, event.data.data());
        if (recorded && recorded.bumped && recorded.uid) {
            await require('./src/raidBossEngine').queueForumDamage(db, admin, {
                kind: 'article',
                sourceId: String(event.params.articleId || ''),
                uid: recorded.uid,
                data: event.data.data(),
                now: new Date(),
            });
        }
    }
    catch (e) { console.warn('[onArticleBadgeCount]', e && e.message); }
    return null;
});

// Article XP. Separate from onArticleBadgeCount and from awardPoints.
// retry is on so a missing user doc (the only path that throws) runs again.
// Every other outcome writes article_xp first, so a second delivery pays nothing.
exports.onArticlePublishXp = onDocumentWritten({
    document: 'articles/{articleId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
    retry: true,
}, async (event) => {
    // Defer while the kill switch is on. Losing this event would drop
    // article XP; retry:true redelivers after the switch is off (up to
    // the platform retry window — see the runbook if the outage is long).
    const ksArticle = require('./src/killSwitch');
    if ((await ksArticle.makeReader(function () { return db; })()).on) {
        throw new Error('kill switch on: defer article publish xp');
    }
    const change = event.data;
    if (!change) return null;
    const beforeSnap = change.before;
    const afterSnap = change.after;
    const before = beforeSnap && beforeSnap.exists ? beforeSnap.data() : null;
    const after = afterSnap && afterSnap.exists ? afterSnap.data() : null;
    try {
        const result = await handleArticlePublishWrite({
            db: db,
            admin: admin,
            articleId: event.params.articleId,
            before: before,
            after: after,
        });
        if (result && result.retry) throw new Error('article publish xp retry');
    } catch (e) {
        console.warn('[onArticlePublishXp]', e && e.message);
        throw e;
    }
    return null;
});

exports.recordNachoAnalytics = nachoAnalytics.attachRecordNachoAnalytics(functionsV1, admin, db);

exports.dailyPollVote = functionsV1.https.onCall(createPollVote({
    admin: admin,
    db: db,
    HttpsError: functionsV1.https.HttpsError,
    afterVote: async function (uid, day) {
        await dailyFive.maybeCompleteTrifecta({
            db: db, admin: admin, uid: uid, day: day, creditDailyAllThree: require('./src/satoshiFavor').creditDailyAllThree,
        });
        await dailyFive.maybeCompleteDailyFive({ db: db, admin: admin, uid: uid, day: day });
        await require('./src/raidBossEngine').noteTrusted(db, admin, {
            metric: 'pollVotes',
            uid: uid,
            dedupeKey: 'poll-' + uid + '-' + day,
            amount: 1,
            now: new Date(),
        });
    },
}));

exports.reconcileDailyProofs = onSchedule({
    schedule: '15 5 * * *',
    timeZone: 'UTC',
    memory: '512MiB',
    timeoutSeconds: 540,
}, async () => {
    const day = dailyFive.previousOffsetDay(Date.now());
    let cursor = null;
    while (true) {
        let q = db.collection('users').orderBy(admin.firestore.FieldPath.documentId()).limit(100);
        if (cursor) q = q.startAfter(cursor);
        const snap = await q.get();
        if (snap.empty) break;
        let found = { users: [] };
        try { found = await admin.auth().getUsers(snap.docs.map(function (doc) { return { uid: doc.id }; })); }
        catch (e) { found = { users: [] }; }
        const byUid = {};
        (found.users || []).forEach(function (rec) { byUid[rec.uid] = rec; });
        for (let i = 0; i < snap.docs.length; i++) {
            const doc = snap.docs[i];
            const data = doc.data() || {};
            const rec = byUid[doc.id];
            if (!rec || !rec.providerData || rec.providerData.length === 0) continue;
            if (data.ban_reason || data.banned === true || data.satsDisabled === true) continue;
            try {
                await dailyFive.maybeCompleteTrifecta({
                    db: db, admin: admin, uid: doc.id, day: day, creditDailyAllThree: require('./src/satoshiFavor').creditDailyAllThree,
                });
                await dailyFive.maybeCompleteDailyFive({ db: db, admin: admin, uid: doc.id, day: day });
            } catch (e) { console.warn('[reconcileDailyProofs]', doc.id, e && e.message); }
        }
        cursor = snap.docs[snap.docs.length - 1];
        if (snap.size < 100) break;
    }
});

exports.onIrlEventCreated = onDocumentCreated({
    document: 'irl_events/{eventId}',
    retry: true,
}, async (event) => {
    if (!event.data) return null;
    if (await killSwitchIsOn()) throw new Error('kill switch on: defer irl listing ticket');
    const ev = event.data.data() || {};
    if (!ev.hostId || !String(ev.title || '').trim()) return null;
    await grantServerTickets(ev.hostId, 'irl_listing_ticket');
    return null;
});

exports.claimNachoChatTicket = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const provider = (context.auth.token.firebase || {}).sign_in_provider || '';
    if (provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Sign in to earn this ticket');
    }
    const result = await claimNachoChat(context.auth.uid, data && data.text);
    return { success: result.tickets > 0, tickets: result.tickets || 0 };
});

exports.onForumShoutoutDeleted = onDocumentDeleted({
    document: 'forum_posts/{postId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
    secrets: [tgBotTokenSecret],
    serviceAccount: runtimeSa('onForumShoutoutDeleted'),
}, async (event) => {
    try {
        await retractActivity({
            kind: 'forum',
            id: event.params.postId,
            db: db,
        });
    } catch (e) {
        console.error('[onForumShoutoutDeleted] failed', e && e.message ? e.message : '');
        throw e;
    }
    return null;
});

exports.onMarketplaceShoutoutDeleted = onDocumentDeleted({
    document: 'marketplace/{listingId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
    secrets: [tgBotTokenSecret],
    serviceAccount: runtimeSa('onMarketplaceShoutoutDeleted'),
}, async (event) => {
    try {
        await retractActivity({
            kind: 'marketplace',
            id: event.params.listingId,
            db: db,
        });
    } catch (e) {
        console.error('[onMarketplaceShoutoutDeleted] failed', e && e.message ? e.message : '');
        throw e;
    }
    return null;
});

// In-app marketplace removal sets status 'deleted' and deletedAt instead of
// deleting the document. Forum posts are deleted outright; this still clears
// a shoutout if a post is later marked deleted, removed, or hidden.
exports.onForumShoutoutUpdated = onDocumentUpdated({
    document: 'forum_posts/{postId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
    secrets: [tgBotTokenSecret],
    serviceAccount: runtimeSa('onForumShoutoutUpdated'),
}, async (event) => {
    if (!event.data) return null;
    try {
        await retractIfRemoved({
            kind: 'forum',
            id: event.params.postId,
            db: db,
            before: event.data.before.data(),
            after: event.data.after.data(),
        });
    } catch (e) {
        console.error('[onForumShoutoutUpdated] failed', e && e.message ? e.message : '');
        throw e;
    }
    return null;
});

exports.onMarketplaceShoutoutUpdated = onDocumentUpdated({
    document: 'marketplace/{listingId}',
    maxInstances: ACTIVITY_SHOUTOUT_OPTS.maxInstances,
    secrets: [tgBotTokenSecret],
    serviceAccount: runtimeSa('onMarketplaceShoutoutUpdated'),
}, async (event) => {
    if (!event.data) return null;
    try {
        await retractIfRemoved({
            kind: 'marketplace',
            id: event.params.listingId,
            db: db,
            before: event.data.before.data(),
            after: event.data.after.data(),
        });
    } catch (e) {
        console.error('[onMarketplaceShoutoutUpdated] failed', e && e.message ? e.message : '');
        throw e;
    }
    return null;
});

// =============================================
// Push Notification: Spin Wheel Reminder
// Runs every Monday, Wednesday, Friday at 10am ET
// =============================================
exports.spinReminder = onSchedule({
    schedule: 'every monday,wednesday,friday 10:00',
    timeZone: 'America/New_York',
    timeoutSeconds: 540,
    retryCount: 0,
}, async (event) => {
    try {
        const result = await broadcastCategory('reminders', async function () {
            return {
                title: 'Your spin is ready',
                body: 'Spin the wheel for free Orange Tickets.',
                url: 'https://bitcoineducation.quest/#questhub'
            };
        });
        console.log('Spin reminders', JSON.stringify(result));
        return null;
    } catch (e) {
        console.error('Spin reminder error:', e);
        return null;
    }
});

// =============================================
// Nacho Feedback Report - runs daily, reports every 100 interactions
// =============================================
exports.nachoFeedbackReport = onSchedule({
    schedule: 'every day 09:00',
    timeZone: 'America/New_York',
    retryCount: 0,
}, async (event) => {
    try {
        const counterDoc = await db.collection('analytics').doc('nacho_feedback').get();
        if (!counterDoc.exists) return null;

        const data = counterDoc.data();
        const total = data.total || 0;
        const lastReported = data.lastReportedAt || 0;
        const lastReportedTotal = data.lastReportedTotal || 0;

        // Only report every 100 new interactions
        if (total - lastReportedTotal < 100) return null;

        const thumbsUp = data.thumbsUp || 0;
        const thumbsDown = data.thumbsDown || 0;
        const satisfaction = total > 0 ? Math.round((thumbsUp / total) * 100) : 0;

        // Get recent feedback details (last 100)
        const recentSnap = await db.collection('nacho_feedback')
            .orderBy('ts', 'desc')
            .limit(100)
            .get();

        // Analyze sources and common questions
        const sources = {};
        const downvotedQuestions = [];
        recentSnap.forEach(doc => {
            const d = doc.data();
            const src = d.source || 'unknown';
            sources[src] = (sources[src] || 0) + 1;
            if (d.rating === -1 && d.question) {
                downvotedQuestions.push(d.question.substring(0, 80));
            }
        });

        // Build report
        const sourceList = Object.entries(sources)
            .sort((a, b) => b[1] - a[1])
            .map(([s, c]) => `  ${s}: ${c}`)
            .join('\n');

        const downvotedList = downvotedQuestions.length > 0
            ? downvotedQuestions.slice(0, 10).map(q => `  • ${q}`).join('\n')
            : '  None!';

        const report = {
            title: '📊 Nacho Feedback Report',
            total,
            thumbsUp,
            thumbsDown,
            satisfaction: satisfaction + '%',
            newSinceLastReport: total - lastReportedTotal,
            sources: sourceList,
            downvotedQuestions: downvotedList,
            generatedAt: new Date().toISOString(),
        };

        // Store report
        await db.collection('analytics').doc('nacho_feedback').update({
            lastReportedAt: admin.firestore.FieldValue.serverTimestamp(),
            lastReportedTotal: total,
            lastReport: report,
        });

        // Store in reports collection for history
        await db.collection('nacho_feedback_reports').add({
            ...report,
            ts: admin.firestore.FieldValue.serverTimestamp(),
        });

        console.log('Nacho feedback report generated:', JSON.stringify(report));
        return null;
    } catch(e) {
        console.error('Feedback report error:', e);
        return null;
    }
});

// =============================================
// AUDIT FIX: Referral Verification
// Runs when a referred user meets qualifications
// Uses admin SDK to update the referrer's document
// =============================================
// Referral payouts are server-side. The old client path looked up `referredUid`
// and paid 50 tickets from the referrer's browser; rules blocked that write, so
// nobody was ever paid. This callable now only pays the signed-in referee, once.
exports.verifyReferral = functionsV1.runWith({ secrets: [referralIpSecret, deletionHmacSecret], serviceAccount: runtimeSa('verifyReferral') }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const result = await referralService.payIfQualified(context.auth.uid);
    if (result && result.paid && result.referrerUid) {
        try {
            await sendUserPush(result.referrerUid, 'referrals', {
                title: 'Referral reward',
                body: 'Someone you invited earned 2,140 points outside the Scholar exam. 50 Orange Tickets were added.',
                url: 'https://bitcoineducation.quest/#questhub'
            });
        } catch (e) {
            console.warn('[verifyReferral] push failed', e.message);
        }
    }
    return {
        success: !!(result && result.paid),
        reason: result && result.reason,
        referrerTickets: result && result.paid ? result.ticketsEach : 0,
        referredTickets: result && result.paid ? result.ticketsEach : 0,
    };
});

exports.registerReferral = functionsV1.runWith({ secrets: [referralIpSecret, deletionHmacSecret], serviceAccount: runtimeSa('registerReferral') }).https.onCall(async (data, context) => {
    return referralService.registerReferral(data, context);
});

exports.deleteMyReferralSignal = functionsV1.https.onCall(async (data, context) => {
    return referralService.deleteMyReferralSignal(data, context);
});

exports.confirmTipSent = functionsV1.runWith({ secrets: [nwcUrlSecret], serviceAccount: runtimeSa('confirmTipSent') }).https.onCall(async (data, context) => {
    return tipService.confirmTipSent(data, context);
});

exports.requestTipInvoice = functionsV1.https.onCall(async (data, context) => {
    return tipService.requestTipInvoice(data, context);
});

exports.onUserReferral = onDocumentWritten({
    document: 'users/{uid}',
    secrets: [referralIpSecret, deletionHmacSecret],
    serviceAccount: runtimeSa('onUserReferral'),
}, async (event) => {
    if (await killSwitchIsOn()) return null;
    return referralService.onUserWritten(event);
});

exports.payQualifiedReferrals = onSchedule({
    schedule: 'every 60 minutes',
    timeZone: 'UTC',
    secrets: [referralIpSecret, deletionHmacSecret],
    serviceAccount: runtimeSa('payQualifiedReferrals'),
}, async () => {
    return referralService.scanPending(40);
});


// =============================================
// NOTE: Old allowedAwards-based awardPoints removed - replaced by daily-cap version below (line ~1527)
// That version enforces the shared 1,000 XP/day cap (full through 500, half through 900, then a quarter) via daily_points

// =============================================
// AUDIT FIX: Server-Side Daily Limit Check
// Spin wheel, scholar exam, quest attempts
// =============================================
exports.checkDailyLimit = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');

    const uid = context.auth.uid;
    const action = data.action || '';
    const today = new Date().toISOString().split('T')[0];
    const userRef = db.collection('users').doc(uid);

    const allowedActions = {
        'spin': { max: 1, field: 'lastSpinDate' },
        'scholar_exam': { max: 1, field: 'lastScholarDate' },
        'quest': { max: 3, field: 'questDate', countField: 'questCountToday' }
    };

    if (!allowedActions[action]) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid action');
    }

    const config = allowedActions[action];

    try {
        const result = await db.runTransaction(async (t) => {
            const userDoc = await t.get(userRef);
            if (!userDoc.exists) throw new Error('NOT_FOUND');

            const userData = userDoc.data();
            const lastDate = userData[config.field] || '';

            if (config.countField) {
                // Count-based limit (quests)
                const count = (lastDate === today) ? (userData[config.countField] || 0) : 0;
                if (count >= config.max) {
                    return { allowed: false, reason: 'Daily limit reached (' + config.max + '/' + config.max + ')' };
                }
                t.update(userRef, {
                    [config.field]: today,
                    [config.countField]: (lastDate === today) ? admin.firestore.FieldValue.increment(1) : 1
                });
            } else {
                // Simple date-based limit (spin, exam)
                if (lastDate === today) {
                    return { allowed: false, reason: 'Already done today. Come back tomorrow!' };
                }
                t.update(userRef, { [config.field]: today });
            }
            return { allowed: true };
        });
        return result;
    } catch (e) {
        if (e.message === 'NOT_FOUND') {
            throw new functionsV1.https.HttpsError('not-found', 'User not found');
        }
        console.error('[CHECK_DAILY_LIMIT_TRANS_ERR]', e);
        throw new functionsV1.https.HttpsError('internal', 'Internal transaction error');
    }
});

// =============================================
// AUDIT FIX: Forum Content Moderation
// Server-side profanity filter with leetspeak detection
// =============================================
const { moderateText } = require('./src/moderateText');
exports.moderateContent = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const result = moderateText((data && data.text) || '');
    if (!result.clean) return { clean: false, reason: result.reason };
    return { clean: true };
});


// =============================================
// TELEGRAM
// Chat posts are mirrored by onGlobalChatTelegram / onAnnouncementsTelegram.
// This callable stays so older clients do not post a second copy.
// =============================================
const {
    mirrorShoutoutOnce,
} = require('./src/telegramBridge');

// Older clients still call this after they write chat. Posting here would
// duplicate the onCreate mirror, so the callable acknowledges and does not send.
exports.bridgeToTelegram = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    return { ok: true, skipped: 'server_mirror' };
});

// A chat stamp counts only when one of the stored global_chat ids still
// exists and still passes the server filter. reader is doc.get or t.get.
async function claimChatStillLive(userData, reader, claimantUid) {
    const user = Object.assign({}, userData || {}, { uid: String(claimantUid || '') });
    const ids = claimReqs.chatMsgIdsOf(user.claimReq);
    if (!ids.length) return false;
    const rows = [];
    for (let ci = 0; ci < ids.length; ci++) {
        const msgSnap = await reader(db.collection('global_chat').doc(ids[ci]));
        rows.push({
            id: ids[ci],
            exists: !!(msgSnap && msgSnap.exists),
            data: msgSnap && msgSnap.exists ? msgSnap.data() : null,
        });
    }
    return claimReqs.chatRequirementMet(user, rows);
}

// ===== SATS FAUCET - claimSats Cloud Function =====
// Lookup retries can run about two minutes, so the timeout sits above that.
exports.claimSats = functionsV1.runWith({
    timeoutSeconds: 300,
    enforceAppCheck: true,
    secrets: [deletionHmacSecret, nwcUrlSecret, turnstileSecret],
    serviceAccount: runtimeSa('claimSats'),
}).https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    const uid = context.auth.uid;
    const email = context.auth.token.email;
    const emailVerified = context.auth.token.email_verified;

    if (!email || !emailVerified) {
        return { success: false, error: 'Verified email required. Link and verify your email in Account settings.' };
    }

    // Sats need a confirmed 18+ answer (fields set by confirmAge18). Asked first,
    // before the security check, so an unconfirmed player is sent to the age
    // prompt without a wasted Turnstile solve. Checked again inside the claim
    // transaction below, which is the authoritative check.
    const ageSnap = await db.collection('users').doc(uid).get();
    const preAge18 = age18Sats.assess(ageSnap.exists ? ageSnap.data() : null);
    if (!preAge18.ok) return age18Sats.responseFor(preAge18);

    const tsToken = data.turnstileToken || '';
    const tsValid = await verifyTurnstile(tsToken, null);
    if (!tsValid) {
        console.warn('[FAUCET] Turnstile verification failed for uid:', uid);
        return { success: false, error: 'Security check failed. Please refresh and try again.' };
    }

    if (!FAUCET.NWC_URL) {
        console.error('[FAUCET] NWC_URL not configured');
        return { success: false, error: 'Faucet not configured. Contact admin.' };
    }

    // Banned accounts fail before any Lightning, IP, or fingerprint lookup.
    const userPreSnap = await db.collection('users').doc(uid).get();
    const ledgerPreSnap = await db.collection('faucet_ledger').doc(uid).get();
    const preBan = faucetGuard.assessBan(
        userPreSnap.exists ? userPreSnap.data() : {},
        ledgerPreSnap.exists ? ledgerPreSnap.data() : {}
    );
    if (!preBan.ok) return { success: false, error: preBan.error };

    const accountTombstone = require('./src/accountTombstone');
    if (!accountTombstone.secretReady()) {
        return { success: false, error: 'Sats claims are paused. Try again later.' };
    }

    // Early exit for the post-failure wait. The claim transaction checks it again.
    const preWait = payFailGuard.assessRetryWait(ledgerPreSnap.exists ? ledgerPreSnap.data().faucetFailGuard : null, null, Date.now());
    if (!preWait.ok) return { success: false, error: preWait.error };

    const holdUntil = userPreSnap.exists ? (Number(userPreSnap.data().satsHold) || 0) : 0;
    if (holdUntil > Date.now()) {
        return { success: false, error: 'Sats withdrawals are paused on this account. Try again later.' };
    }

    let tombSummary = accountTombstone.emptySummary();

    if (data && typeof data === 'object') {
        data = Object.assign({}, data, { lightningAddress: normalizeLnAddress(data.lightningAddress) });
    }
    const addrReq = faucetGuard.requireLightningAddress(data || {});
    if (!addrReq.ok) return { success: false, error: addrReq.error };
    const lnNorm = addrReq.address;
    const amountReq = faucetGuard.assessClaimAmount(data && data.amount);
    if (!amountReq.ok) return { success: false, error: amountReq.error };
    const lnAddrAmount = amountReq.amount;
    // The player pays the flat Lightning fee out of the claim. Gross is debited, net is sent.
    const lnFeeQuote = require('./src/lnFee').quote(lnAddrAmount);
    if (!lnFeeQuote.ok) return { success: false, error: lnFeeQuote.error };
    const netSendAmount = lnFeeQuote.net;

    let userRecord;
    try {
        userRecord = await admin.auth().getUser(uid);
        const emailChange = require('./src/emailChange');
        const payoutGate = await emailChange.beginPayout(db, admin.auth(), uid, userRecord, Date.now(), context.auth.token || {}, true);
        if (payoutGate && payoutGate.unavailable) {
            throw new functionsV1.https.HttpsError('unavailable', payoutGate.error || 'Try again later.');
        }
        if (!payoutGate.ok) return { success: false, error: payoutGate.error };
        const creationDate = new Date(userRecord.metadata.creationTime);
        const looked = payoutGate.tomb || { configured: false, summary: accountTombstone.emptySummary() };
        tombSummary = looked.summary;
        if (looked.configured && (tombSummary.banned || tombSummary.satsDisabled || tombSummary.ledgerBanned)) {
            await accountTombstone.applyIdentityFlags(db, uid, tombSummary);
            const flaggedUser = Object.assign({}, userPreSnap.exists ? userPreSnap.data() : {}, accountTombstone.applyFlagsPatch(tombSummary).user);
            const flaggedLedger = Object.assign({}, ledgerPreSnap.exists ? ledgerPreSnap.data() : {}, accountTombstone.applyFlagsPatch(tombSummary).ledger);
            const again = faucetGuard.assessBan(flaggedUser, flaggedLedger);
            if (!again.ok) return { success: false, error: again.error };
        }
        // Claims age-gate hardening: Auth creation time or users.realAccountAt,
        // whichever is later. Deleted-account age is not credited.
        const ageGate = payoutGate.age || { ageKnown: false, ageDays: 0 };
        if (!ageGate.ageKnown) throw new Error('age unknown');
        const ageDays = ageGate.ageDays;
        if (ageDays < FAUCET.MIN_ACCOUNT_AGE_DAYS) {
            return { success: false, error: require('./src/realAccountAge').tooYoungMessage(FAUCET.MIN_ACCOUNT_AGE_DAYS, ageDays, ageGate.ageSource) };
        }
        const authCreatedMs = creationDate.getTime();
        const earlyUser = userPreSnap.exists ? userPreSnap.data() : {};
        const earlyMissing = claimReqs.missingItems(earlyUser, authCreatedMs);
        if (!claimReqs.isExempt(authCreatedMs) && earlyMissing.indexOf('chat') === -1) {
            const chatLive = await claimChatStillLive(earlyUser, function (ref) { return ref.get(); }, uid);
            if (!chatLive) earlyMissing.push('chat');
        }
        if (earlyMissing.length) {
            return { success: false, error: claimReqs.missingError(earlyMissing) };
        }
    } catch (e) {
        if (e && e instanceof functionsV1.https.HttpsError) throw e;
        console.error('[FAUCET] Could not verify account age:', e.message);
        return { success: false, error: 'Could not verify account age. Try again later.' };
    }

    const configDoc = await db.collection('faucet_config').doc('settings').get();
    if (configDoc.exists && configDoc.data().paused) {
        return { success: false, error: 'Sats faucet is temporarily paused.' };
    }

    const _lnDomainRaw = lnNorm.split('@')[1] || '';
    const _lnDomain = _lnDomainRaw.split(':')[0].toLowerCase();
    const _isPrivateHost = (
        _lnDomain === 'localhost' ||
        /^127\./.test(_lnDomain) ||
        /^10\./.test(_lnDomain) ||
        /^192\.168\./.test(_lnDomain) ||
        /^172\.(1[6-9]|2[0-9]|3[01])\./.test(_lnDomain) ||
        /^169\.254\./.test(_lnDomain) ||
        /^::1$/.test(_lnDomain) ||
        /^fd[0-9a-f]{2}:/i.test(_lnDomain) ||
        /^\d+\.\d+\.\d+\.\d+$/.test(_lnDomain)
    );
    if (_isPrivateHost || !_lnDomain || _lnDomain.length < 3 || !_lnDomain.includes('.')) {
        console.error('[FAUCET] SSRF BLOCKED: domain=' + _lnDomain + ' uid=' + uid);
        return { success: false, error: 'Invalid Lightning Address domain.' };
    }

    let invoice = '';
    // STAGING ONLY: null unless the project is bitcoin-quest-staging AND
    // config/satoshiFavorPayouts.mockWallet is true (src/stagingMockWallet.js).
    const stagingMock = await require('./src/stagingMockWallet').load(db);
    try {
        if (stagingMock) {
            // Staging mock: a signed mainnet-format invoice for the exact amount, no LNURL call.
            invoice = require('./src/favorBlockClaimsFns').mockInvoice(netSendAmount, 'none');
        } else {
        await assertPublicHost(_lnDomain);
        const resolved = await resolveLnurlInvoice({
            address: lnNorm,
            msats: netSendAmount * 1000,
        });
        invoice = resolved.pr;
        console.log('[FAUCET] Resolved Lightning Address for ' + netSendAmount + ' net sats domain=' + resolved.domain);
        }
    } catch (e) {
        console.error('[FAUCET] Lightning Address resolution failed domain=' + (_lnDomain || ''));
        const clear = e && (e.code === 'lnurl_error' || e.code === 'below_min' || e.code === 'above_max' || e.code === 'amount_mismatch' || e.code === 'wrong_network');
        return {
            success: false,
            code: 'address_unresolved',
            // The receiver's address server failed before any send. Nothing was reserved.
            error: clear && e.message ? e.message : payFailGuard.RECEIVER_UNRESPONSIVE_MESSAGE,
        };
    }

    if (!invoice || !invoice.toLowerCase().startsWith('lnbc')) {
        return { success: false, error: 'Could not resolve Lightning Address. Check the address and try again.' };
    }
    if (invoice.length < 50 || invoice.length > 2000) {
        return { success: false, error: 'Invalid Lightning invoice length.' };
    }

    let decoded;
    try {
        decoded = bolt11.decode(invoice);
    } catch (e) {
        return { success: false, error: 'Invalid Lightning invoice format.' };
    }
    if (!decoded.network || decoded.network.bech32 !== 'bc') {
        return { success: false, code: 'address_unresolved', error: 'Invoice must be a mainnet Lightning invoice.' };
    }
    const invoiceSats = Math.floor((decoded.millisatoshis || 0) / 1000);
    if (!invoiceSats || invoiceSats !== netSendAmount || Number(decoded.millisatoshis) !== netSendAmount * 1000) {
        return { success: false, error: 'Lightning Address returned an unexpected amount.' };
    }
    // Gross claim: what leaves the player's balance and counts toward every cap.
    const amount = lnAddrAmount;
    if (amount > faucetGuard.MAX_PER_CLAIM_SATS) {
        return { success: false, error: 'Claim exceeds maximum. Contact support.' };
    }
    if (decoded.timeExpireDate && decoded.timeExpireDate < Math.floor(Date.now() / 1000)) {
        return { success: false, error: 'Invoice has expired. Generate a fresh one.' };
    }

    const lookupReqEarly = faucetGuard.lookupRequestFromDecoded(decoded);
    const paymentHash = lookupReqEarly ? lookupReqEarly.payment_hash : '';
    const invoiceHash = require('crypto').createHash('sha256').update(invoice).digest('hex').substring(0, 32);
    const invoiceRef = db.collection('faucet_invoices').doc(invoiceHash);

    const clientIP = faucetGuard.clientIpFromRequest(context.rawRequest) || 'unknown';
    if (clientIP === 'unknown') {
        console.error('[FAUCET] Could not determine client IP for uid=' + uid);
        return { success: false, error: faucetGuard.supportError('Could not verify request origin.') };
    }
    const net = faucetGuard.networkKeys(clientIP);
    if (!net) {
        console.error('[FAUCET] Unparsed client IP for uid=' + uid);
        return { success: false, error: faucetGuard.supportError('Could not verify request origin.') };
    }

    const fingerprint = (data.fingerprint || '').trim();
    const fpId = faucetGuard.fingerprintDocId(fingerprint);
    if (!fpId) {
        console.warn('[FAUCET] FINGERPRINT MISSING: uid=' + uid);
        return { success: false, error: 'Device verification required.' };
    }

    const today = new Date().toISOString().split('T')[0];
    const userRef = db.collection('users').doc(uid);
    const dailyRef = userRef.collection('sats_daily').doc(today);
    const globalRef = db.collection('faucet_stats').doc(today);
    const ledgerRef = db.collection('faucet_ledger').doc(uid);
    const lockRef = db.collection('lightning_addresses').doc(lnNorm);
    const fpRef = db.collection('faucet_fingerprints').doc(fpId);
    const ipRef = db.collection('faucet_ip_log').doc(net.exactId);
    const subnetRef = db.collection('faucet_subnet_log').doc(net.rangeId);
    const lnRateRef = db.collection('faucet_ln_ratelimit').doc(faucetGuard.addressRateDocId(lnNorm));
    const signalRef = db.collection('faucet_uid_signals').doc(uid);

    // Hard monthly sats budget. The ledger read is outside the transaction and
    // fails closed: if it cannot be read, nothing is reserved or paid.
    const monthlyBudget = require('./src/monthlySatsBudget');
    let budgetPre;
    try {
        budgetPre = await monthlyBudget.prepare(db, Date.now());
    } catch (e) {
        console.error('[FAUCET] monthly budget read failed:', e && e.message);
        return { success: false, error: 'Sats claims are paused for a moment. Try again later.' };
    }

    let txFlag = null;
    let displayName = 'Bitcoiner';
    let faucetEtDay = '';
    try {
        await db.runTransaction(async (t) => {
            txFlag = null;
            function deny(message, extra) {
                txFlag = extra || null;
                const err = new Error('FAUCET_USER:' + message);
                err.faucetExtra = extra || null;
                throw err;
            }

            const invoiceDoc = await t.get(invoiceRef);
            const userDoc = await t.get(userRef);
            const ledgerDoc = await t.get(ledgerRef);
            const dailyDoc = await t.get(dailyRef);
            const globalDoc = await t.get(globalRef);
            const capsEtDay = sitewideCaps.etDayKey(Date.now());
            faucetEtDay = capsEtDay;
            // Missing cap config -> 30/10 defaults. A get() error aborts
            // the transaction, so the reserve fails closed.
            const capsSettingsDoc = await t.get(sitewideCaps.settingsRef(db));
            const capsDailyDoc = await t.get(sitewideCaps.dailyRef(db, capsEtDay));
            const budgetDoc = await t.get(monthlyBudget.budgetRef(db, budgetPre.monthKey));
            const lockDoc = await t.get(lockRef);
            const fpDoc = await t.get(fpRef);
            const ipDoc = await t.get(ipRef);
            const subnetDoc = await t.get(subnetRef);
            const lnRateDoc = await t.get(lnRateRef);

            if (invoiceDoc.exists) deny('This payout was already used. Wait a moment and try again.');
            if (!userDoc.exists) deny('User profile not found.');
            const user = userDoc.data();
            const ledger = ledgerDoc.exists ? ledgerDoc.data() : {};
            displayName = faucetGuard.publicDisplayName(user);

            const ban = faucetGuard.assessBan(user, ledger);
            if (!ban.ok) deny(ban.error);
            const age18 = age18Sats.assess(user);
            if (!age18.ok) {
                const age18Err = new Error('FAUCET_USER:' + age18.error);
                age18Err.age18 = age18;
                throw age18Err;
            }
            const holdInTx = Number(user.satsHold) || 0;
            if (holdInTx > Date.now()) deny('Sats withdrawals are paused on this account. Try again later.');

            const claimCreatedMs = new Date(userRecord.metadata.creationTime).getTime();
            const claimMissing = claimReqs.missingItems(user, claimCreatedMs);
            if (!claimReqs.isExempt(claimCreatedMs) && claimMissing.indexOf('chat') === -1) {
                const chatLive = await claimChatStillLive(user, function (ref) { return t.get(ref); }, uid);
                if (!chatLive) claimMissing.push('chat');
            }
            if (claimMissing.length) deny(claimReqs.missingError(claimMissing));

            if (user._pendingClaim === true) {
                const pendingAt = user._pendingClaimAt
                    ? (user._pendingClaimAt.toDate ? user._pendingClaimAt.toDate() : new Date(user._pendingClaimAt))
                    : null;
                // Longer than the 300s function timeout, so a live pay is never treated as stale.
                const PENDING_TTL_MS = 10 * 60 * 1000;
                if (pendingAt && (Date.now() - pendingAt.getTime() <= PENDING_TTL_MS)) {
                    deny('A previous claim is still processing. Try again in a minute.');
                }
                console.log('[FAUCET] Auto-clearing stale _pendingClaim for uid=' + uid);
            }

            // A released failure makes this account and this address wait before the next try.
            const failWait = payFailGuard.assessRetryWait(
                ledger.faucetFailGuard,
                lnRateDoc.exists ? lnRateDoc.data().faucetFailGuard : null,
                Date.now()
            );
            if (!failWait.ok) deny(failWait.error);

            let visitedList = Array.isArray(user.visitedChannelsList) ? user.visitedChannelsList : [];
            let visitedUpdate = null;
            if (visitedList.length < FAUCET.MIN_CHANNELS_READ) {
                const legacyRead = Array.isArray(user.readChannels) ? user.readChannels : [];
                if (legacyRead.length > visitedList.length) {
                    visitedUpdate = Array.from(new Set([].concat(
                        visitedList,
                        legacyRead.filter(function(c) {
                            return typeof c === 'string' && VALID_CHANNEL_IDS.has(c);
                        })
                    )));
                    visitedList = visitedUpdate;
                }
            }
            if (visitedList.length < FAUCET.MIN_CHANNELS_READ) {
                deny('Must read at least ' + FAUCET.MIN_CHANNELS_READ + ' channels. You have read ' + visitedList.length + '.');
            }

            const userPoints = user.points || 0;
            const availablePoints = userPoints - (user.pointsClaimed || 0) - (user.pointsDonated || 0) - (user.pointsExchanged || 0) - Math.max(0, Number(user.unclaimableXp) || 0);
            const satsBalance = Math.floor(availablePoints / FAUCET.POINTS_PER_SAT);
            if (satsBalance < amount) {
                deny('Insufficient unclaimed points. You have ' + satsBalance + ' sats worth of unclaimed points (' + availablePoints + ' pts).');
            }

            const authCreation = new Date(userRecord.metadata.creationTime);
            const accountDays = Math.max(1, Math.floor((Date.now() - authCreation.getTime()) / 86400000));
            const maxReasonablePoints = (accountDays * 500) + 2100;
            if (userPoints > maxReasonablePoints) {
                console.error('[FAUCET] SUSPICIOUS (allowed): uid=' + uid + ' has ' + userPoints + ' pts but max reasonable=' + maxReasonablePoints + ' for ' + accountDays + ' day account');
            }

            const userSatsWithdrawn = user.satsWithdrawn || 0;
            const ledgerSatsWithdrawn = ledger.satsWithdrawn || 0;
            const satsWithdrawn = accountTombstone.effectiveWithdrawn(
                Math.max(userSatsWithdrawn, ledgerSatsWithdrawn),
                tombSummary
            );
            if (satsWithdrawn + amount > FAUCET.MAX_LIFETIME_PER_USER_SATS) {
                const remaining = FAUCET.MAX_LIFETIME_PER_USER_SATS - satsWithdrawn;
                deny('Lifetime cap reached. You can withdraw ' + remaining + ' more sats.');
            }

            const userLastClaim = _toMillis(user.lastSatsClaim);
            const ledgerLastClaim = _toMillis(ledger.lastSatsClaim);
            const tombLastClaim = accountTombstone.millisOf(tombSummary && tombSummary.lastClaimAt);
            const lastClaim = Math.max(userLastClaim, ledgerLastClaim, tombLastClaim);
            if (lastClaim) {
                const cooldownEnd = lastClaim + (FAUCET.COOLDOWN_HOURS * 60 * 60 * 1000);
                if (Date.now() < cooldownEnd) {
                    const hoursLeft = Math.ceil((cooldownEnd - Date.now()) / 3600000);
                    deny('Cooldown active. Try again in ~' + hoursLeft + ' hour(s).');
                }
            }

            const dailyUsed = dailyDoc.exists ? (dailyDoc.data().amount || 0) : 0;
            if (dailyUsed + amount > FAUCET.MAX_DAILY_PER_USER_SATS) {
                const remaining = FAUCET.MAX_DAILY_PER_USER_SATS - dailyUsed;
                deny('Daily limit reached. You can claim ' + remaining + ' more sats today.');
            }

            const globalUsed = globalDoc.exists ? (globalDoc.data().totalPaid || 0) : 0;
            if (globalUsed + amount > FAUCET.GLOBAL_DAILY_MAX_SATS) {
                deny('Daily faucet limit reached. Try again tomorrow.');
            }
            const capSettings = sitewideCaps.settingsFromDoc(capsSettingsDoc.exists ? capsSettingsDoc.data() : null);
            const capDay = sitewideCaps.dayFromSnap(capsDailyDoc);
            const reservePlan = sitewideCaps.planFaucetReserve(capDay.paid, capDay.reserved, capDay.held, capSettings.faucetCap);
            if (!reservePlan.ok) {
                deny(sitewideCaps.CAP_HIT_MESSAGE);
            }
            // Hard stop: this gross claim must fit the month's 100,000 sats
            // before anything is reserved or paid.
            const budgetPlan = monthlyBudget.reserveIn(t, db, budgetPre, budgetDoc, amount);
            if (!budgetPlan.ok) {
                const budgetErr = new Error('FAUCET_USER:' + monthlyBudget.CAP_MESSAGE);
                budgetErr.monthlyBudget = true;
                throw budgetErr;
            }

            const saved = faucetGuard.normalizeLightningAddress(user.lightningAddress || user.lightning || user.lnAddress || '');
            const lockOwner = lockDoc.exists ? String((lockDoc.data().uid || '')) : '';
            let lockOwnerBanned = false;
            let otherBanned = false;
            let otherUid = '';
            let otherName = '';
            if (lockOwner && lockOwner !== uid) {
                const otherDoc = await t.get(db.collection('users').doc(lockOwner));
                const otherLedger = await t.get(db.collection('faucet_ledger').doc(lockOwner));
                const otherUser = otherDoc.exists ? otherDoc.data() : {};
                otherUid = lockOwner;
                otherName = faucetGuard.publicDisplayName(otherUser);
                lockOwnerBanned = otherUser.satsDisabled === true || (otherLedger.exists && otherLedger.data().banned === true);
            } else if (!lockOwner) {
                const byAddress = await t.get(db.collection('users').where('lightningAddress', '==', lnNorm).limit(10));
                const byLightning = await t.get(db.collection('users').where('lightning', '==', lnNorm).limit(10));
                const byLn = await t.get(db.collection('users').where('lnAddress', '==', lnNorm).limit(10));
                const seen = {};
                [byAddress, byLightning, byLn].forEach(function(snap) {
                    snap.forEach(function(d) { if (d.id !== uid) seen[d.id] = d.data() || {}; });
                });
                const ids = Object.keys(seen);
                for (let i = 0; i < ids.length; i++) {
                    const led = await t.get(db.collection('faucet_ledger').doc(ids[i]));
                    if (seen[ids[i]].satsDisabled === true || (led.exists && led.data().banned === true)) {
                        otherBanned = true;
                        otherUid = ids[i];
                        otherName = faucetGuard.publicDisplayName(seen[ids[i]]);
                        break;
                    }
                }
            }
            const addrDecision = faucetGuard.assessAddressLock({
                callerUid: uid,
                requested: lnNorm,
                saved: saved,
                lockOwner: lockOwner,
                lockOwnerBanned: lockOwnerBanned,
                otherBanned: otherBanned,
            });
            if (!addrDecision.ok) {
                let flag = null;
                if (addrDecision.flag) {
                    flag = {
                        type: addrDecision.code === 'address_banned' ? 'banned_address' : 'locked_address_conflict',
                        uid: uid,
                        displayName: displayName,
                        otherUid: otherUid,
                        otherDisplayName: otherName,
                        detail: lnNorm,
                    };
                    console.error('[FAUCET] ADDRESS LOCK ' + addrDecision.code + ' addr owner=' + (lockOwner || otherUid) + ' uid=' + uid);
                }
                deny(addrDecision.error, flag);
            }

            const fpUids = fpDoc.exists ? (fpDoc.data().uids || []) : [];
            const fpDecision = faucetGuard.assessFingerprint(fpUids, uid);
            if (!fpDecision.ok) {
                console.error('[FAUCET] FINGERPRINT ABUSE fp=' + fpId + ' uid=' + uid + ' others=' + fpDecision.others.join(','));
                deny(fpDecision.error, {
                    type: 'fingerprint_abuse',
                    uid: uid,
                    displayName: displayName,
                    otherUid: fpDecision.others[0] || '',
                    detail: fpId,
                });
            }

            const nowMs = Date.now();
            const ipSlot = ipDoc.exists ? ipDoc.data() : {};
            const subnetSlot = subnetDoc.exists ? subnetDoc.data() : {};
            const ipDecision = faucetGuard.assessExactIpSlot({
                seen: ipSlot.seen || null,
                lastUid: ipSlot.lastUid || '',
                lastClaimMs: _toMillis(ipSlot.lastClaim),
            }, uid, nowMs);
            if (!ipDecision.ok) deny(ipDecision.error);
            const subnetDecision = faucetGuard.assessSubnetSlot({
                seen: subnetSlot.seen || null,
                lastUid: subnetSlot.lastUid || '',
                lastClaimMs: _toMillis(subnetSlot.lastClaim),
            }, uid, nowMs);
            if (!subnetDecision.ok) deny(subnetDecision.error);

            const priorClaims = lnRateDoc.exists ? (lnRateDoc.data().claims || []) : [];
            const rate = faucetGuard.assessAddressRate(priorClaims, nowMs);
            if (!rate.ok) deny(rate.error);

            const pointsToClaim = amount * FAUCET.POINTS_PER_SAT;
            const userUpdate = {
                pointsClaimed: admin.firestore.FieldValue.increment(pointsToClaim),
                satsWithdrawn: admin.firestore.FieldValue.increment(amount),
                lastSatsClaim: admin.firestore.FieldValue.serverTimestamp(),
                _pendingClaim: true,
                _pendingClaimAt: admin.firestore.Timestamp.now(),
                lightning: lnNorm,
                lightningAddress: lnNorm,
            };
            if (visitedUpdate) userUpdate.visitedChannelsList = visitedUpdate;
            t.update(userRef, userUpdate);
            t.set(ledgerRef, {
                satsWithdrawn: admin.firestore.FieldValue.increment(amount),
                lastSatsClaim: admin.firestore.FieldValue.serverTimestamp(),
                lastUid: uid,
                claimCount: admin.firestore.FieldValue.increment(1),
                firstClaim: ledgerDoc.exists ? (ledger.firstClaim || admin.firestore.FieldValue.serverTimestamp()) : admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
            t.set(dailyRef, { amount: admin.firestore.FieldValue.increment(amount) }, { merge: true });
            t.set(globalRef, {
                totalPaid: admin.firestore.FieldValue.increment(amount),
                claimCount: admin.firestore.FieldValue.increment(1),
            }, { merge: true });
            t.set(sitewideCaps.dailyRef(db, capsEtDay), {
                paid: capDay.paid,
                reserved: reservePlan.reserved,
                held: capDay.held,
                day: capsEtDay,
            }, { merge: true });
            budgetPlan.write();
            t.set(invoiceRef, {
                budgetMonth: budgetPre.monthKey,
                uid: uid,
                amount: amount,
                fee_charged: lnFeeQuote.fee,
                net_sent: netSendAmount,
                status: 'pending',
                paymentHash: paymentHash,
                etDay: capsEtDay,
                ts: admin.firestore.Timestamp.now(),
                // Server-only. Lets a definite failure put the cooldown back exactly as it was.
                address: lnNorm,
                rateEntryTs: nowMs,
                priorUserLastMs: userLastClaim,
                priorLedgerLastMs: ledgerLastClaim,
            });
            t.set(fpRef, {
                lastClaim: admin.firestore.FieldValue.serverTimestamp(),
                lastUid: uid,
                uids: admin.firestore.FieldValue.arrayUnion(uid),
                claimCount: admin.firestore.FieldValue.increment(1),
            }, { merge: true });
            t.set(ipRef, {
                lastClaim: admin.firestore.FieldValue.serverTimestamp(),
                lastUid: uid,
                seen: ipDecision.seen,
                uids: admin.firestore.FieldValue.delete(),
                claimCount: admin.firestore.FieldValue.increment(1),
            }, { merge: true });
            t.set(subnetRef, {
                lastClaim: admin.firestore.FieldValue.serverTimestamp(),
                lastUid: uid,
                label: net.rangeLabel,
                seen: subnetDecision.seen,
                uids: admin.firestore.FieldValue.delete(),
                claimCount: admin.firestore.FieldValue.increment(1),
            }, { merge: true });
            t.set(lnRateRef, {
                lastClaim: admin.firestore.FieldValue.serverTimestamp(),
                lastUid: uid,
                claims: rate.recent.concat([{ uid: uid, ts: nowMs, amount: amount }]),
            }, { merge: true });
            if (!lockDoc.exists) {
                t.set(lockRef, {
                    uid: uid,
                    address: lnNorm,
                    displayName: displayName,
                    lockedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }
            t.set(signalRef, {
                uid: uid,
                displayName: displayName,
                fingerprint: fpId,
                subnet: net.rangeId,
                ipExact: net.exactId,
                lightningAddress: lnNorm,
                updatedAtMs: nowMs,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
        });
    } catch (e) {
        const raw = e && e.message ? String(e.message) : '';
        const marker = 'FAUCET_USER:';
        const at = raw.indexOf(marker);
        if (at !== -1) {
            if (e && e.age18) return age18Sats.responseFor(e.age18);
            const extra = (e && e.faucetExtra) || txFlag;
            if (extra) await _flagFaucetAdmin(extra);
            var capMsg = raw.slice(at + marker.length);
            if (e && e.monthlyBudget) {
                return { success: false, error: capMsg, code: monthlyBudget.CAP_CODE, monthlyBudget: true };
            }
            if (capMsg === sitewideCaps.CAP_HIT_MESSAGE) {
                return {
                    success: false,
                    error: capMsg,
                    code: sitewideCaps.CAP_CARD.code,
                    capCard: true,
                    title: sitewideCaps.CAP_CARD.title,
                    body: sitewideCaps.CAP_CARD.body,
                    secondary: sitewideCaps.CAP_CARD.secondary,
                    button: sitewideCaps.CAP_CARD.button,
                };
            }
            return { success: false, error: capMsg };
        }
        console.error('[FAUCET] Transaction failed:', raw);
        return { success: false, error: 'Claim validation failed. Please try again.' };
    }

    const payInfo = {
        uid: uid,
        amount: amount,
        invoice: invoice,
        invoiceRef: invoiceRef,
        userRef: userRef,
        address: lnNorm,
        paymentHash: paymentHash,
        displayName: displayName,
        feeQuote: lnFeeQuote,
        payResult: null,
        etDay: faucetEtDay || sitewideCaps.etDayKey(Date.now()),
    };

    let nwc;
    let phase = 'balance';
    let payResult = null;
    let payError = null;
    try {
        nwc = stagingMock
            ? require('./src/stagingMockWallet').createMockWallet(stagingMock)
            : new NWCClient({ nostrWalletConnectUrl: FAUCET.NWC_URL });
        const balanceResult = await _withTimeout(nwc.getBalance(), 20000, 'getBalance');
        const walletSats = Math.floor(balanceResult.balance / 1000);
        if (walletSats < FAUCET.WALLET_BALANCE_FLOOR_SATS) throw new Error('WALLET_LOW');
        if (amount > faucetGuard.MAX_PER_CLAIM_SATS || netSendAmount >= amount) throw new Error('HARD_CAP');
        phase = 'pay';
        payResult = await _withTimeout(nwc.payInvoice({ invoice: invoice }), 30000, 'payInvoice');
        if (!payResult || !payResult.preimage) throw new Error('NO_PREIMAGE');
    } catch (e) {
        payError = e;
    }

    const decision = faucetGuard.decideFaucetPayment({ phase: phase, error: payError, payResult: payResult });
    if (decision.action === 'record') {
        try {
            await _recordFaucetPaid(Object.assign({}, payInfo, { preimage: decision.preimage, payResult: payResult }));
        } catch (e) {
            console.error('[FAUCET] paid but record failed:', e.message);
            await _notifyClaimedSats(uid, netSendAmount);
        try { await grantFamily(db, admin, uid, familyFor('satsWithdrawn')); }
        catch (satsBadgeErr) { console.warn('[FAUCET] sats badges', satsBadgeErr && satsBadgeErr.message); }
            return { success: true, amount: amount, sent: netSendAmount, fee: lnFeeQuote.fee, preimage: decision.preimage, warning: faucetGuard.supportError('Paid, but the receipt did not save.') };
        }
        console.log('[FAUCET] Paid ' + amount + ' sats to ' + uid);
        await _notifyClaimedSats(uid, netSendAmount);
        try { await grantFamily(db, admin, uid, familyFor('satsWithdrawn')); }
        catch (satsBadgeErr) { console.warn('[FAUCET] sats badges', satsBadgeErr && satsBadgeErr.message); }
        return { success: true, amount: amount, sent: netSendAmount, fee: lnFeeQuote.fee, preimage: decision.preimage, message: '⚡ ' + netSendAmount + ' sats sent to your wallet!' };
    }
    if (decision.action === 'refund') {
        // Nothing was sent: the send never started (our node, before the pay call).
        const failKind = faucetGuard.definiteFailureKind({ phase: phase, error: payError });
        const released = await _releaseFailedClaim(payInfo, today, lnRateRef, failKind);
        if (payError && payError.message === 'HARD_CAP') {
            return { success: false, code: 'payment_failed', error: 'Claim exceeds maximum. Contact support.' };
        }
        return { success: false, code: 'payment_failed', released: released.released, error: released.message };
    }

    const lookupReq = faucetGuard.lookupRequestFromDecoded(decoded);
    if (!lookupReq) {
        console.error('[FAUCET] ambiguous pay but the invoice has no payment hash uid=' + uid);
        try { await _holdFaucetUnknown(payInfo); }
        catch (e) { console.error('[FAUCET] could not hold unknown payment:', e.message); }
        return { success: false, error: _unknownPayError() };
    }

    console.error('[FAUCET] pay not confirmed (' + (payError && payError.message) + '). Looking up ' + lookupReq.payment_hash);
    const settlement = await faucetGuard.lookupSettlement({
        lookup: function() {
            return _withTimeout(nwc.lookupInvoice(lookupReq), 10000, 'lookupInvoice');
        },
        sleep: function(ms) {
            return new Promise(function(resolve) { setTimeout(resolve, ms); });
        },
    });
    const afterLookup = faucetGuard.decideFaucetLookupResult(settlement, { refused: decision.refused === true });
    if (afterLookup.action === 'record') {
        try {
            await _recordFaucetPaid(Object.assign({}, payInfo, { preimage: afterLookup.preimage, paymentHash: lookupReq.payment_hash }));
        } catch (e) {
            console.error('[FAUCET] settled but record failed:', e.message);
            await _notifyClaimedSats(uid, netSendAmount);
        try { await grantFamily(db, admin, uid, familyFor('satsWithdrawn')); }
        catch (satsBadgeErr) { console.warn('[FAUCET] sats badges', satsBadgeErr && satsBadgeErr.message); }
            return { success: true, amount: amount, sent: netSendAmount, fee: lnFeeQuote.fee, preimage: afterLookup.preimage, warning: faucetGuard.supportError('Paid, but the receipt did not save.') };
        }
        console.log('[FAUCET] Lookup settled ' + amount + ' sats to ' + uid);
        await _notifyClaimedSats(uid, netSendAmount);
        try { await grantFamily(db, admin, uid, familyFor('satsWithdrawn')); }
        catch (satsBadgeErr) { console.warn('[FAUCET] sats badges', satsBadgeErr && satsBadgeErr.message); }
        return { success: true, amount: amount, sent: netSendAmount, fee: lnFeeQuote.fee, preimage: afterLookup.preimage, message: '⚡ ' + netSendAmount + ' sats sent to your wallet!' };
    }
    if (afterLookup.action === 'refund') {
        // The wallet lookup reported the payment as failed, so no HTLC can still settle.
        // Our side only when the pay call itself returned one of our wallet's exact codes.
        const failKind = decision.refused === true ? faucetGuard.definiteFailureKind({ phase: phase, error: payError }) : 'theirs';
        const released = await _releaseFailedClaim(payInfo, today, lnRateRef, failKind);
        return { success: false, code: 'payment_failed', released: released.released, error: released.message };
    }
    // Anything else (pending, empty, error, unclassified), including an explicit
    // refusal the lookup could not confirm, is held: no refund, no slot release.
    // An HTLC can still settle, so refunding here could pay twice.
    try { await _holdFaucetUnknown(Object.assign({}, payInfo, { paymentHash: lookupReq.payment_hash })); }
    catch (e) { console.error('[FAUCET] could not hold unknown payment:', e.message); }
    return { success: false, error: _unknownPayError() };
});

function _unknownPayError() {
    return 'Payment status is unknown, so these sats were not refunded and the 24 hour cooldown still applies. Email support at ' + faucetGuard.SUPPORT_EMAIL + '.';
}

function _toMillis(v) {
    if (!v) return 0;
    if (typeof v.toMillis === 'function') return v.toMillis();
    if (typeof v.toDate === 'function') return v.toDate().getTime();
    const n = new Date(v).getTime();
    return Number.isFinite(n) ? n : 0;
}

function _withTimeout(promise, ms, label) {
    return Promise.race([
        promise,
        new Promise(function(_, reject) {
            setTimeout(function() {
                reject(new Error('[TIMEOUT] ' + label + ' timed out after ' + ms + 'ms'));
            }, ms);
        })
    ]);
}

async function _notifyClaimedSats(uid, amount) {
    await rewardNotify.safeCommit(db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
        uid: uid,
        sats: amount,
        sourceLabel: 'the sats faucet',
        icon: '⚡',
    }));
}

async function _releaseFailedClaim(info, today, lnRateRef, kind) {
    return require('./src/faucetRelease').releaseFailedClaim({
        db: db,
        admin: admin,
        pointsPerSat: FAUCET.POINTS_PER_SAT,
        supportError: faucetGuard.supportError,
    }, info, today, lnRateRef, kind);
}

async function _flagFaucetAdmin(flag) {
    if (!flag || !flag.type) return;
    try {
        await db.collection('faucet_admin_flags').add({
            type: String(flag.type).substring(0, 40),
            uid: String(flag.uid || '').substring(0, 128),
            displayName: faucetGuard.publicDisplayName({ username: flag.displayName }),
            otherUid: String(flag.otherUid || '').substring(0, 128),
            otherDisplayName: flag.otherDisplayName ? faucetGuard.publicDisplayName({ username: flag.otherDisplayName }) : '',
            detail: String(flag.detail || '').substring(0, 200),
            amount: Math.floor(Number(flag.amount) || 0),
            paymentHash: String(flag.paymentHash || '').substring(0, 80),
            createdAtMs: Date.now(),
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
    } catch (e) {
        console.error('[FAUCET] flag write failed:', e.message);
    }
}

async function _recordFaucetPaid(info) {
    const feeRec = info.feeQuote ? require('./src/lnFee').feeFields(info.feeQuote, info.payResult) : {};
    let faucetAlert = null;
    await db.runTransaction(async function (t) {
        const invoiceSnap = await t.get(info.invoiceRef);
        const inv = invoiceSnap.exists ? (invoiceSnap.data() || {}) : {};
        const status = String(inv.status || 'pending');
        const etDay = String(inv.etDay || info.etDay || sitewideCaps.etDayKey(Date.now()));
        const settingsSnap = await t.get(sitewideCaps.settingsRef(db));
        const daySnap = await t.get(sitewideCaps.dailyRef(db, etDay));
        const capSettings = sitewideCaps.settingsFromDoc(settingsSnap.exists ? settingsSnap.data() : null);
        const capDay = sitewideCaps.dayFromSnap(daySnap);
        let paid = capDay.paid;
        let reserved = capDay.reserved;
        let held = capDay.held;
        let paidPlan = null;
        // Held (unknown) invoices are not auto-paid here. A later admin
        // release can settle them. Leave counters and the invoice alone.
        if (status === 'unknown' || status === 'used') {
            return;
        }
        if (sitewideCaps.isReserveSwept(inv)) {
            paidPlan = sitewideCaps.planSweptPaid(paid, reserved, held, capSettings.faucetCap);
            paid = paidPlan.paidAfter;
            reserved = paidPlan.reservedAfter;
            held = paidPlan.heldAfter;
        } else if (sitewideCaps.isLegacyReservedReleased(inv)) {
            paidPlan = sitewideCaps.planLegacyReleasedPaid(paid, reserved, held, capSettings.faucetCap);
            paid = paidPlan.paidAfter;
            reserved = paidPlan.reservedAfter;
            held = paidPlan.heldAfter;
        } else {
            paidPlan = sitewideCaps.planFaucetPaid(paid, reserved, capSettings.faucetCap);
            paid = paidPlan.paidAfter;
            reserved = paidPlan.reservedAfter;
        }
        t.update(info.userRef, {
            _pendingClaim: admin.firestore.FieldValue.delete(),
            _pendingClaimAt: admin.firestore.FieldValue.delete(),
        });
        t.set(info.userRef.collection('sats_withdrawals').doc(), {
            amount: info.amount,
            pointsUsed: info.amount * FAUCET.POINTS_PER_SAT,
            invoice: String(info.invoice || '').substring(0, 50) + '...',
            preimage: info.preimage || '',
            paymentHash: info.paymentHash || '',
            lightningAddress: info.address,
            status: 'paid',
            timestamp: admin.firestore.FieldValue.serverTimestamp(),
            uid: info.uid,
            etDay: etDay,
            fee_charged: feeRec.fee_charged === undefined ? null : feeRec.fee_charged,
            net_sent: feeRec.net_sent === undefined ? null : feeRec.net_sent,
            fee_paid: feeRec.fee_paid === undefined ? null : feeRec.fee_paid,
        });
        t.set(info.invoiceRef, {
            uid: info.uid,
            amount: info.amount,
            fee_charged: feeRec.fee_charged === undefined ? null : feeRec.fee_charged,
            net_sent: feeRec.net_sent === undefined ? null : feeRec.net_sent,
            fee_paid: feeRec.fee_paid === undefined ? null : feeRec.fee_paid,
            status: 'used',
            paymentHash: info.paymentHash || '',
            etDay: etDay,
            ts: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        t.set(sitewideCaps.dailyRef(db, etDay), {
            paid: paid,
            reserved: reserved,
            held: held,
            day: etDay,
        }, { merge: true });
        if (paidPlan) faucetAlert = sitewideCaps.faucetAlert(paidPlan, etDay);
    });
    if (faucetAlert) {
        try {
            const payoutAlerts = require('./src/payoutAlerts');
            await payoutAlerts.emit({ db: db, admin: admin, listAdminUids: _listAdminClaimUids }, faucetAlert);
        } catch (e) { console.warn('[FAUCET] sitewide cap alert', e.message); }
    }
}

async function _holdFaucetUnknown(info) {
    await db.runTransaction(async function (t) {
        const invoiceSnap = await t.get(info.invoiceRef);
        const inv = invoiceSnap.exists ? (invoiceSnap.data() || {}) : {};
        if (!sitewideCaps.shouldHoldFaucetUnknown(inv)) {
            return;
        }
        const etDay = String(inv.etDay || info.etDay || sitewideCaps.etDayKey(Date.now()));
        const daySnap = await t.get(sitewideCaps.dailyRef(db, etDay));
        const capDay = sitewideCaps.dayFromSnap(daySnap);
        let heldPlan;
        if (sitewideCaps.isReserveSwept(inv)) {
            heldPlan = sitewideCaps.planSweptUnknown(capDay.paid, capDay.reserved, capDay.held);
        } else if (sitewideCaps.isLegacyReservedReleased(inv)) {
            heldPlan = sitewideCaps.planLegacyReleasedUnknown(capDay.paid, capDay.reserved, capDay.held);
        } else {
            heldPlan = sitewideCaps.planFaucetHold(capDay.paid, capDay.reserved, capDay.held);
        }
        t.update(info.userRef, {
            _pendingClaim: admin.firestore.FieldValue.delete(),
            _pendingClaimAt: admin.firestore.FieldValue.delete(),
        });
        t.set(info.invoiceRef, {
            uid: info.uid,
            amount: info.amount,
            status: 'unknown',
            paymentHash: info.paymentHash || '',
            etDay: etDay,
            ts: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        t.set(info.userRef.collection('sats_withdrawals').doc(), {
            amount: info.amount,
            pointsUsed: info.amount * FAUCET.POINTS_PER_SAT,
            status: 'unknown',
            paymentHash: info.paymentHash || '',
            lightningAddress: info.address,
            timestamp: admin.firestore.FieldValue.serverTimestamp(),
            uid: info.uid,
            etDay: etDay,
        });
        t.set(sitewideCaps.dailyRef(db, etDay), {
            paid: heldPlan.paid,
            reserved: heldPlan.reserved,
            held: heldPlan.held,
            day: etDay,
        }, { merge: true });
    });
    await _flagFaucetAdmin({
        type: 'unknown_payment',
        uid: info.uid,
        displayName: info.displayName,
        amount: info.amount,
        paymentHash: info.paymentHash || '',
        detail: 'unknown',
    });
}

// Daily 13:00 UTC. One report, then an in-app note to admin-claim users.
// Also locks Lightning addresses found on banned accounts so a later claim
// cannot reuse them. It never overwrites a lock owned by someone else.
exports.dailyFaucetAbuseReport = onSchedule({
    schedule: '0 13 * * *',
    timeZone: 'UTC',
    timeoutSeconds: 300,
}, async () => {
    const now = Date.now();
    const start = now - faucetGuard.REPORT_WINDOW_MS;
    const startTs = admin.firestore.Timestamp.fromMillis(start);
    const day = new Date(now).toISOString().slice(0, 10);

    const bannedProfiles = await _loadBannedFaucetProfiles();
    await _lockBannedLightningAddresses(bannedProfiles);

    let claims = [];
    try {
        const signalsSnap = await db.collection('faucet_uid_signals').where('updatedAtMs', '>=', start).limit(500).get();
        claims = signalsSnap.docs.map(function(d) {
            const x = d.data() || {};
            return {
                uid: d.id,
                username: x.displayName || '',
                fingerprint: x.fingerprint || '',
                subnet: x.subnet || '',
                lightningAddress: x.lightningAddress || '',
                at: Number(x.updatedAtMs) || now,
            };
        });
    } catch (e) {
        console.error('[FAUCET-REPORT] signal query failed:', e.message);
    }

    const mates = [];
    const seenFp = {};
    const seenNet = {};
    for (let i = 0; i < claims.length; i++) {
        const c = claims[i];
        if (c.fingerprint && !seenFp[c.fingerprint]) {
            seenFp[c.fingerprint] = true;
            try {
                const fpDoc = await db.collection('faucet_fingerprints').doc(c.fingerprint).get();
                const uids = fpDoc.exists ? (fpDoc.data().uids || []) : [];
                uids.forEach(function(id) {
                    if (id && id !== c.uid) mates.push({ uid: id, username: '', fingerprint: c.fingerprint, at: c.at });
                });
            } catch (e) { console.error('[FAUCET-REPORT] fingerprint read failed:', e.message); }
        }
        if (c.subnet && !seenNet[c.subnet]) {
            seenNet[c.subnet] = true;
            try {
                const netDoc = await db.collection('faucet_subnet_log').doc(c.subnet).get();
                const uids = netDoc.exists ? (netDoc.data().uids || []) : [];
                uids.forEach(function(id) {
                    if (id && id !== c.uid) mates.push({ uid: id, username: '', subnet: c.subnet, at: c.at });
                });
            } catch (e) { console.error('[FAUCET-REPORT] subnet read failed:', e.message); }
        }
    }
    claims = claims.concat(mates);

    let signups = [];
    try {
        const signupSnap = await db.collection('users').where('created', '>=', startTs).limit(500).get();
        signups = signupSnap.docs.map(function(d) {
            const x = d.data() || {};
            return {
                uid: d.id,
                username: x.username || x.displayName || '',
                lightningAddress: faucetGuard.normalizeLightningAddress(x.lightningAddress || x.lightning || ''),
                at: x.created && x.created.toMillis ? x.created.toMillis() : now,
                satsDisabled: x.satsDisabled === true,
            };
        });
    } catch (e) {
        console.error('[FAUCET-REPORT] signup query failed:', e.message);
    }

    const uidSet = {};
    claims.forEach(function(c) { if (c.uid) uidSet[c.uid] = true; });
    signups.forEach(function(s) { if (s.uid) uidSet[s.uid] = true; });
    bannedProfiles.forEach(function(b) { if (b.uid) uidSet[b.uid] = true; });
    const allUids = Object.keys(uidSet);
    const users = {};
    const ledgers = {};
    for (let i = 0; i < allUids.length; i += 50) {
        const chunk = allUids.slice(i, i + 50);
        const userRefs = chunk.map(function(id) { return db.collection('users').doc(id); });
        const ledgerRefs = chunk.map(function(id) { return db.collection('faucet_ledger').doc(id); });
        const userSnaps = await db.getAll.apply(db, userRefs);
        const ledgerSnaps = await db.getAll.apply(db, ledgerRefs);
        userSnaps.forEach(function(doc) {
            if (!doc.exists) return;
            const x = doc.data() || {};
            users[doc.id] = {
                username: x.username || '',
                displayName: x.displayName || '',
                satsDisabled: x.satsDisabled === true,
                lightningAddress: faucetGuard.normalizeLightningAddress(x.lightningAddress || x.lightning || ''),
            };
        });
        ledgerSnaps.forEach(function(doc) {
            if (!doc.exists) return;
            ledgers[doc.id] = { banned: doc.data().banned === true };
        });
    }

    claims = claims.map(function(c) {
        const user = users[c.uid] || {};
        const ledger = ledgers[c.uid] || {};
        return {
            uid: c.uid,
            username: user.username || user.displayName || c.username || '',
            fingerprint: c.fingerprint || '',
            subnet: c.subnet || '',
            lightningAddress: c.lightningAddress || user.lightningAddress || '',
            at: c.at,
            banned: ledger.banned === true,
            satsDisabled: user.satsDisabled === true,
        };
    });
    signups = signups.map(function(s) {
        const user = users[s.uid] || {};
        const ledger = ledgers[s.uid] || {};
        return {
            uid: s.uid,
            username: user.username || user.displayName || s.username || '',
            lightningAddress: s.lightningAddress || user.lightningAddress || '',
            at: s.at,
            banned: ledger.banned === true,
            satsDisabled: user.satsDisabled === true || s.satsDisabled === true,
        };
    });

    const signalByUid = {};
    claims.forEach(function(c) {
        signalByUid[c.uid] = signalByUid[c.uid] || { fingerprint: '', subnet: '' };
        if (c.fingerprint) signalByUid[c.uid].fingerprint = c.fingerprint;
        if (c.subnet) signalByUid[c.uid].subnet = c.subnet;
    });
    const bannedAccounts = bannedProfiles.map(function(b) {
        const user = users[b.uid] || b;
        const signal = signalByUid[b.uid] || {};
        return {
            uid: b.uid,
            username: user.username || b.username || '',
            lightningAddress: user.lightningAddress || b.lightningAddress || '',
            fingerprint: signal.fingerprint || '',
            subnet: signal.subnet || '',
            banned: true,
            satsDisabled: user.satsDisabled === true || b.satsDisabled === true,
        };
    });

    const unknownPayments = [];
    const addressConflicts = [];
    try {
        const flagSnap = await db.collection('faucet_admin_flags').where('createdAtMs', '>=', start).limit(500).get();
        flagSnap.forEach(function(d) {
            const x = d.data() || {};
            if (x.type === 'unknown_payment') {
                unknownPayments.push({
                    uid: x.uid,
                    username: x.displayName,
                    amount: x.amount,
                    paymentHash: x.paymentHash,
                    at: x.createdAtMs,
                });
            } else if (x.type === 'locked_address_conflict' || x.type === 'banned_address') {
                addressConflicts.push({
                    uid: x.uid,
                    username: x.displayName,
                    otherUid: x.otherUid,
                    otherDisplayName: x.otherDisplayName,
                    address: x.detail,
                    at: x.createdAtMs,
                });
            }
        });
    } catch (e) {
        console.error('[FAUCET-REPORT] flag query failed:', e.message);
    }

    const report = faucetGuard.buildAbuseReport({
        now: now,
        claims: claims,
        signups: signups,
        bannedAccounts: bannedAccounts,
        unknownPayments: unknownPayments,
        addressConflicts: addressConflicts,
    });
    report.clusters = report.clusters.slice(0, 40).map(function(c) {
        return {
            kind: c.kind,
            key: c.kind === 'subnet' ? c.key : (c.kind === 'fingerprint' ? String(c.key).substring(0, 16) : c.key),
            bannedLink: c.bannedLink,
            accounts: c.accounts.slice(0, 12),
        };
    });

    await db.collection('faucet_abuse_reports').doc(day).set({
        generatedAt: admin.firestore.FieldValue.serverTimestamp(),
        generatedAtMs: now,
        windowStartMs: report.windowStartMs,
        windowEndMs: report.windowEndMs,
        counts: report.counts,
        clusters: report.clusters,
        unknownPayments: report.unknownPayments.slice(0, 40),
        addressConflicts: report.addressConflicts.slice(0, 40),
    });

    const message = ('Faucet report ' + day + ': ' + report.counts.clusters + ' shared-account clusters, ' +
        report.counts.unknownPayments + ' unknown payments, ' + report.counts.addressConflicts +
        ' address locks. Open Settings, then Account.').substring(0, 180);
    const adminUids = await _listAdminClaimUids();
    for (let i = 0; i < adminUids.length; i++) {
        try {
            await db.collection('notifications').doc('faucet_abuse_' + day + '_' + adminUids[i]).set({
                recipientId: adminUids[i],
                senderId: 'system',
                senderName: 'Bitcoin Quest',
                type: 'security',
                message: message,
                targetType: 'faucet_abuse',
                targetId: day,
                read: false,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
        } catch (e) {
            console.error('[FAUCET-REPORT] notify failed:', e.message);
        }
    }
    console.log('[FAUCET-REPORT] wrote', day, 'clusters', report.counts.clusters, 'admins', adminUids.length);
});

// Ban from the in-app faucet report. The caller must hold the Firebase admin
// custom claim. adminBanUser (ADMIN_TOKEN header) is unchanged for other tools.
exports.banReportedFaucetUser = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    if (context.auth.token.admin !== true) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }
    const uid = String((data && data.uid) || '');
    if (!/^[A-Za-z0-9_-]{4,128}$/.test(uid)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'uid required');
    }
    const reason = String((data && data.reason) || 'faucet abuse report').substring(0, 200);
    const batch = db.batch();
    batch.update(db.collection('users').doc(uid), {
        withdrawals_disabled: true,
        satsDisabled: true,
        flagged: true,
        ban_reason: reason,
    });
    batch.set(db.collection('faucet_ledger').doc(uid), {
        banned: true,
        ban_reason: reason,
        bannedAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true });
    await batch.commit();
    console.log('[banReportedFaucetUser] Banned uid:', uid);
    return { success: true, uid: uid };
});

async function _loadBannedFaucetProfiles() {
    const byUid = {};
    function take(id, data) {
        const x = data || {};
        const prev = byUid[id] || { uid: id, username: '', lightningAddress: '', satsDisabled: false };
        prev.username = prev.username || x.username || x.displayName || '';
        prev.lightningAddress = prev.lightningAddress || faucetGuard.normalizeLightningAddress(x.lightningAddress || x.lightning || '');
        if (x.satsDisabled === true) prev.satsDisabled = true;
        byUid[id] = prev;
    }
    try {
        const disabled = await db.collection('users').where('satsDisabled', '==', true).limit(300).get();
        disabled.forEach(function(d) { take(d.id, d.data()); });
    } catch (e) {
        console.error('[FAUCET-REPORT] satsDisabled query failed:', e.message);
    }
    try {
        const ledgers = await db.collection('faucet_ledger').where('banned', '==', true).limit(300).get();
        const missing = [];
        ledgers.forEach(function(d) {
            if (!byUid[d.id]) missing.push(d.id);
            else byUid[d.id].banned = true;
        });
        for (let i = 0; i < missing.length; i += 50) {
            const refs = missing.slice(i, i + 50).map(function(id) { return db.collection('users').doc(id); });
            const snaps = await db.getAll.apply(db, refs);
            snaps.forEach(function(doc) {
                take(doc.id, doc.exists ? doc.data() : {});
                if (byUid[doc.id]) byUid[doc.id].banned = true;
            });
        }
    } catch (e) {
        console.error('[FAUCET-REPORT] ledger ban query failed:', e.message);
    }
    return Object.keys(byUid).map(function(id) { return byUid[id]; });
}

async function _lockBannedLightningAddresses(profiles) {
    const list = profiles || [];
    for (let i = 0; i < list.length; i++) {
        const profile = list[i];
        const addr = faucetGuard.normalizeLightningAddress(profile.lightningAddress);
        if (!faucetGuard.validLightningAddress(addr)) continue;
        const ref = db.collection('lightning_addresses').doc(addr);
        try {
            let conflict = null;
            await db.runTransaction(async function(t) {
                const doc = await t.get(ref);
                if (!doc.exists) {
                    t.set(ref, {
                        uid: profile.uid,
                        address: addr,
                        displayName: faucetGuard.publicDisplayName(profile),
                        banned: true,
                        lockedAt: admin.firestore.FieldValue.serverTimestamp(),
                    });
                    return;
                }
                const owner = String(doc.data().uid || '');
                if (owner && owner !== profile.uid) {
                    conflict = { owner: owner, ownerName: doc.data().displayName || '' };
                }
            });
            if (conflict) {
                await _flagFaucetAdmin({
                    type: 'locked_address_conflict',
                    uid: profile.uid,
                    displayName: profile.username,
                    otherUid: conflict.owner,
                    otherDisplayName: conflict.ownerName,
                    detail: addr,
                });
            }
        } catch (e) {
            console.error('[FAUCET-REPORT] lock failed:', e.message);
        }
    }
}

async function _listAdminClaimUids() {
    const uids = [];
    let pageToken;
    do {
        const page = await admin.auth().listUsers(1000, pageToken);
        page.users.forEach(function(u) {
            if (u.customClaims && u.customClaims.admin === true) uids.push(u.uid);
        });
        pageToken = page.pageToken;
    } while (pageToken);
    return uids;
}

// ===== PEER SYSTEM =====
// managePeer: send/accept/decline/cancel/remove peer connections.
// All mutations are CF-only; peer arrays on user docs are in the Firestore rules denylist.
exports.managePeer = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must use a real account to connect with peers');
    }

    const uid = context.auth.uid;
    const action = (data.action || '').toString().trim();
    const targetUid = (data.targetUid || '').toString().trim();

    if (!['send','accept','decline','cancel','remove'].includes(action)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Unknown action');
    }
    if (!targetUid || targetUid.length < 4 || targetUid.length > 128) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid targetUid');
    }
    if (uid === targetUid) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Cannot peer with yourself');
    }

    const userRef    = db.collection('users').doc(uid);
    const targetRef  = db.collection('users').doc(targetUid);
    const reqId      = uid + '_' + targetUid;       // outgoing from uid
    const revReqId   = targetUid + '_' + uid;       // outgoing from targetUid
    const reqRef     = db.collection('peer_requests').doc(reqId);
    const revReqRef  = db.collection('peer_requests').doc(revReqId);

    // ── SEND ──────────────────────────────────────────────────────────────────
    if (action === 'send') {
        // These five reads do not depend on each other. One round trip.
        const [userDoc, targetDoc, outSnap, existDoc, revDoc] = await Promise.all([
            userRef.get(),
            targetRef.get(),
            db.collection('peer_requests')
                .where('from', '==', uid).where('status', '==', 'pending').limit(51).get(),
            reqRef.get(),
            revReqRef.get(),
        ]);
        if (!userDoc.exists)   throw new functionsV1.https.HttpsError('not-found', 'Your account not found');
        if (!targetDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Target user not found');

        const ud = userDoc.data();
        const td = targetDoc.data();

        if ((ud.peers || []).includes(targetUid)) {
            throw new functionsV1.https.HttpsError('already-exists', 'Already peers');
        }

        // Rate-limit: max 50 pending outgoing requests
        if (outSnap.size >= 50) {
            throw new functionsV1.https.HttpsError('resource-exhausted',
                'Too many pending peer requests. Cancel some first.');
        }

        // Check for existing requests in either direction
        if (existDoc.exists && existDoc.data().status === 'pending') {
            throw new functionsV1.https.HttpsError('already-exists', 'Peer request already sent');
        }
        if (revDoc.exists && revDoc.data().status === 'pending') {
            throw new functionsV1.https.HttpsError('already-exists',
                'This user already sent you a request — check your notifications');
        }

        const batch = db.batch();
        batch.set(reqRef, {
            from: uid, to: targetUid,
            fromUsername: ud.username || 'Bitcoiner',
            toUsername:   td.username || 'Bitcoiner',
            status: 'pending',
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        // Same fields as the previous notifications.add(); the id is still random.
        batch.set(db.collection('notifications').doc(), {
            recipientId: targetUid,
            senderId: uid,
            senderName: ud.username || 'Bitcoiner',
            type: 'peer_request',
            message: (ud.username || 'Someone') + ' sent you a peer request ⚡',
            targetType: 'peer_request',
            targetId: reqId,
            fromUid: uid,
            read: false,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        await batch.commit();
        try {
            await sendUserPush(targetUid, 'gifts', {
                title: 'Peer request',
                body: (ud.username || 'A Bitcoiner') + ' sent you a peer request.',
                url: 'https://bitcoineducation.quest/#questhub'
            });
        } catch (e) { console.warn('[managePeer] push failed', e.message); }
        return { success: true };
    }

    // ── ACCEPT ─────────────────────────────────────────────────────────────────
    if (action === 'accept') {
        // The request was sent from targetUid TO uid, so the doc is revReqRef.
        // The accepter's username is only needed for the notification, so it
        // can be read in the same round trip. Badge counts are read after
        // commit so peerCount includes this accept.
        const [revDoc, userDoc] = await Promise.all([revReqRef.get(), userRef.get()]);
        if (!revDoc.exists || revDoc.data().status !== 'pending') {
            throw new functionsV1.https.HttpsError('not-found', 'Peer request not found or already handled');
        }
        if (revDoc.data().to !== uid) {
            throw new functionsV1.https.HttpsError('permission-denied', 'Not your request to accept');
        }

        const ud = userDoc.exists ? userDoc.data() : {};
        const batch = db.batch();
        batch.update(revReqRef, { status: 'accepted', acceptedAt: admin.firestore.FieldValue.serverTimestamp() });
        batch.update(userRef,   { peers: admin.firestore.FieldValue.arrayUnion(targetUid), peerCount: admin.firestore.FieldValue.increment(1) });
        batch.update(targetRef, { peers: admin.firestore.FieldValue.arrayUnion(uid),       peerCount: admin.firestore.FieldValue.increment(1) });
        batch.set(db.collection('notifications').doc(), {
            recipientId: targetUid,
            senderId: uid,
            senderName: ud.username || 'Bitcoiner',
            type: 'peer_accepted',
            message: (ud.username || 'Someone') + ' accepted your peer request! 🧡',
            targetType: 'peer_accepted',
            targetId: revReqId,
            fromUid: uid,
            read: false,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        await batch.commit();

        try {
            await sendUserPush(targetUid, 'gifts', {
                title: 'Peer request accepted',
                body: (ud.username || 'A Bitcoiner') + ' accepted your peer request.',
                url: 'https://bitcoineducation.quest/#questhub'
            });
        } catch (e) { console.warn('[managePeer] accept push failed', e.message); }

        // Peer badges are badge_awards rows (peer_1 and up), not the legacy badges array.
        try {
            await grantFamily(db, admin, uid, familyFor('peerCount'));
            await grantFamily(db, admin, targetUid, familyFor('peerCount'));
            await require('./src/badgeCredit').creditPeerAcceptXp(db, admin, uid, targetUid);
        } catch (peerBadgeErr) { console.warn('[managePeer] peer badges', peerBadgeErr && peerBadgeErr.message); }

        try {
            const { samePerson } = require('./src/badgeProgress');
            const { rewardBlocked } = require('./src/cipherClaim');
            const accepterSnap = await userRef.get();
            const otherSnap = await targetRef.get();
            const accepter = Object.assign({}, accepterSnap.exists ? accepterSnap.data() : {}, { uid: uid });
            const other = Object.assign({}, otherSnap.exists ? otherSnap.data() : {}, { uid: targetUid });
            const ledgerA = await db.collection('faucet_ledger').doc(uid).get();
            const ledgerB = await db.collection('faucet_ledger').doc(targetUid).get();
            const bannedPair = rewardBlocked(accepter, ledgerA.exists ? ledgerA.data() : {})
                || rewardBlocked(other, ledgerB.exists ? ledgerB.data() : {});
            if (!samePerson(accepter, other) && !bannedPair) {
                await require('./src/raidBossEngine').noteTrusted(db, admin, {
                    metric: 'cipherPeerKey',
                    uid: uid,
                    dedupeKey: 'peer-' + uid + '-' + revReqId,
                    amount: 1,
                    now: new Date(),
                });
            }
        } catch (peerRaidErr) { console.warn('[managePeer] raid', peerRaidErr && peerRaidErr.message); }

        return { success: true };
    }

    // ── DECLINE ────────────────────────────────────────────────────────────────
    // The delete depends on this read (ownership). One read, one write.
    if (action === 'decline') {
        const revDoc = await revReqRef.get();
        if (!revDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Peer request not found');
        if (revDoc.data().to !== uid) throw new functionsV1.https.HttpsError('permission-denied', 'Not your request to decline');
        await revReqRef.delete();
        return { success: true };
    }

    // ── CANCEL (rescind own outgoing request) ──────────────────────────────────
    if (action === 'cancel') {
        const reqDoc = await reqRef.get();
        if (!reqDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Peer request not found');
        if (reqDoc.data().from !== uid) throw new functionsV1.https.HttpsError('permission-denied', 'Not your request to cancel');
        await reqRef.delete();
        return { success: true };
    }

    // ── REMOVE ─────────────────────────────────────────────────────────────────
    // Membership is checked on the caller doc, then both user updates and
    // both request deletes already commit in one batch.
    if (action === 'remove') {
        const userDoc = await userRef.get();
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');
        const peers = userDoc.data().peers || [];
        if (!peers.includes(targetUid)) throw new functionsV1.https.HttpsError('not-found', 'Not peers');

        const batch = db.batch();
        batch.update(userRef,   { peers: admin.firestore.FieldValue.arrayRemove(targetUid), peerCount: admin.firestore.FieldValue.increment(-1) });
        batch.update(targetRef, { peers: admin.firestore.FieldValue.arrayRemove(uid),       peerCount: admin.firestore.FieldValue.increment(-1) });
        batch.delete(reqRef);
        batch.delete(revReqRef);
        await batch.commit();
        return { success: true };
    }
});

// ===== SERVER-SIDE POINTS AWARD (Fix #1, #2, #5) =====
// All point awards go through this Cloud Function instead of direct Firestore writes
// Enforces daily cap server-side, eliminates localStorage bypass and console inflation
const beatsPlays = require('./src/beatsPlays');
const guestGate = require('./src/guestGate');

exports.recordBeatsPlay = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    if (await guestGate.isGuestCaller(admin, context)) {
        return { counted: false, reason: 'guest' };
    }
    const result = await beatsPlays.recordPlay(db, admin, context.auth.uid, data && data.trackId, Date.now());
    if (result && result.counted && result.plays) {
        try { await beatsPlays.grantPlayBadges(db, admin, context.auth.uid, result.plays); }
        catch (e) { console.warn('[recordBeatsPlay] badges', e && e.message); }
    }
    return { counted: !!(result && result.counted), reason: result ? result.reason : '' };
});

// Titles and chat flair. Lists what the player has earned and equips one.
// The only writer of activeTitle, chatFlairEmoji, earnedTitles and earnedFlair.
const titleFlair = require('./src/titleFlair');
exports.titleFlair = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    return titleFlair.handle(db, admin, context.auth.uid, data || {}, Date.now());
});

exports.awardPoints = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    // Guests earn nothing here. Points earned on an anonymous session could
    // later move to a signed-in account and be claimed.
    if (await guestGate.isGuestCaller(admin, context)) {
        return { success: false, guest: true, error: guestGate.GUEST_EARN_ERROR, awarded: 0, tickets: 0 };
    }
    const uid = context.auth.uid;
    const actionKey = (data.actionKey || '').substring(0, 50);
    const action = (data.action || data.reason || '').substring(0, 100);
    const channelId = (data.channelId || '').substring(0, 100);
    // This callable never grants tickets or streak freezes. Those stay on the
    // server flows that verify the grant themselves (referrals, daily spin,
    // visit milestones, donations, shop, gifts, ciphers, leaderboards).
    const tickets = 0;
    const streakFreezes = 0;
    // Badge ID for server-side dedup (optional - only sent for badge_earned actions)
    const badgeId = (data.badgeId || '').replace(/[^a-zA-Z0-9_\-]/g, '').substring(0, 60);

    // Correct/wrong is scored only by resolvePredictions. A hostile client must
    // not be able to grant itself the 25 XP prediction_correct award.
    if (actionKey === 'prediction_correct' || /prediction_correct|correct prediction|correct price prediction/i.test(action)) {
        return { success: false, error: 'Prediction results are scored on the server', awarded: 0 };
    }

    // PvP points, tickets, and W/L are granted inside settlePvpMatch from the
    // match document. A hostile client must not be able to call awardPoints
    // with a "PVP Victory" reason and mint XP with no match.
    if (pvpFlow.isClientPvpReward(actionKey, action)) {
        return { success: false, error: 'PvP rewards are granted by the server', awarded: 0 };
    }
    // Trivia and quiz XP are graded by answerTrivia / gradeQuest against the
    // server question bank. awardPoints must not pay a client claim.
    if (
        actionKey === 'trivia_correct' || actionKey === 'trivia_attempt' ||
        actionKey === 'quest_complete' || actionKey === 'quest_retry' || actionKey === 'quest_partial' ||
        /trivia[_\s-]*quest[_\s-]*correct|trivia_correct|trivia[_\s-]*quest[_\s-]*attempt|trivia_attempt/i.test(action)
    ) {
        return { success: false, error: 'Quiz and trivia rewards are graded on the server', awarded: 0 };
    }

    // ── SERVER-SIDE BADGE VALUE CATALOG ──
    // Every badge the client can earn mapped to its exact XP value.
    // If a badgeId is not in this map it is rejected - closes the money-printer exploit
    // where any badgeId minted the full 21,000 XP ceiling regardless of actual badge value.
    const BADGE_VALUES = {
        // Discovery / exploration
        first_channel: 10,
        explorer_10: 15, explorer_25: 30, explorer_50: 50, explorer_100: 100, explorer_all: 500,
        global_citizen: 100,
        // Daily Quest Hub
        quest_1: 10, quest_3: 25, quest_5: 50, quest_10: 100, quest_25: 200, quest_50: 400, quest_100: 750,
        // Certs
        cert_scholar: 50, cert_tech: 100, cert_double: 250, all_certs: 1500,
        // Timechain TV - watch time
        tctv_tuned_in: 10, tctv_couch_potato: 25, tctv_binge_watcher: 50, tctv_couch_king: 100, tctv_satellite: 750,
        // Timechain TV - channel switching
        tctv_channel_hopper: 5, tctv_remote_warrior: 10, tctv_dial_spinner: 15,
        tctv_signal_seeker: 25, tctv_antenna_wizard: 50, tctv_timechain_surfer: 100,
        // Nacho
        nacho_chatterbox: 30, nacho_bestie: 200, nacho_asked_10: 15, nacho_asked_100: 75,
        nacho_whisper: 500, nacho_eli5: 10,
        // Global chat
        chat_first: 10, chat_10: 15, chat_50: 25, chat_100: 50, chat_500: 250,
        chat_streak_3: 20, chat_streak_7: 50, chat_streak_30: 300,
        // DJ / Beats
        dj_first: 25, dj_5: 50, dj_25: 300, dj_songs_10: 30, dj_songs_50: 75, dj_songs_100: 400,
        dj_listener: 20, dj_listener_50: 150,
        producer_1: 50, producer_10: 100,
        beats_first_listen: 10, beats_50_plays: 30, beats_liked_10: 20, beats_liked_50: 75,
        // DMs
        dm_first: 15, dm_10: 25, dm_buddy: 30,
        // Reactions
        react_5: 10, react_50: 50, react_200: 150,
        // PVP
        pvp_first: 25, pvp_5: 50, pvp_25: 100, pvp_50: 200, pvp_100: 1000,
        // Referrals
        referral_1: 50, referral_5: 100, referral_10: 200, referral_25: 500,
        referral_50: 1000, referral_100: 2500, referred: 25,
        // Satoshi's Favor (SF)
        sf_first_hash: 10, sf_10_hashes: 25, sf_50_hashes: 75, sf_100_hashes: 150,
        sf_500_hashes: 500, sf_1000_hashes: 1000, sf_10000_hashes: 2100,
        sf_low_hash: 50, sf_ultra_low: 200, sf_block_solver: 1000,
        sf_contributor: 50, sf_contributor_10: 200,
        // Raid Boss
        raid_first: 10, raid_5: 50, raid_10: 100, raid_25: 250, raid_50: 750, raid_100: 1500,
        raid_boss_slayer: 50, raid_boss_slayer_5: 150, raid_boss_slayer_10: 500, raid_winner: 250,
        // Trivia
        trivia_first: 10, trivia_correct_1: 15, trivia_correct_10: 30,
        trivia_correct_30: 75, trivia_correct_100: 500,
        trivia_streak_7: 50, trivia_streak_30: 300,
        // Poll
        poll_first: 10, poll_10: 25, poll_50: 100, poll_100: 400,
        // Daily triple
        daily_triple_1: 25, daily_triple_7: 100, daily_triple_30: 500,
        // Marketplace
        market_browse: 10, market_listed_1: 30, market_listed_5: 75,
        market_saved_5: 15, market_message: 20,
        // Bookmarks / favs
        bookmarks_1: 10, bookmarks_10: 30, favs_10: 25, favs_25: 75,
        // Tips
        tip_first: 25, tip_10: 75, tip_magnet: 100, tip_whale: 150,
        tip_received_1: 20, tip_received_50: 500, tip_sats_10k: 300,
        // Price prediction
        predict_1: 10, predict_10: 25, predict_50: 75,
        predict_correct_5: 75, predict_correct_25: 200, predict_correct_100: 750,
        predict_streak_3: 50, predict_streak_10: 250,
        // IRL Sync
        irl_attend_1: 25, irl_attend_5: 100, irl_host: 50, irl_host_5: 150, irl_host_10: 500,
        // Spin wheel
        spin_30: 75, spin_streak_7: 50, spin_jackpot: 100,
        // Lightning
        lightning_setup: 100,
        // Forum / articles
        forum_5: 25, forum_25: 75, article_1: 50,
        // First purchase
        first_purchase: 10,
        // Sats milestones
        sats_first: 25, sats_1k: 100, sats_5k: 250, sats_10k: 500, sats_21k: 2100,
        // Streaks
        streak_7: 50, streak_14: 75, streak_30: 150, streak_60: 400,
        streak_100: 1000, streak_200: 2100, streak_365: 5000,
        // Nacho story
        story_begun: 15, story_halfway: 50, story_complete: 150,
        // Trails
        trail_meadow: 200, trail_mountain: 400, trail_summit: 750, trail_all: 500,
        // Learning Quests — per-topic badges
        lq_what_is_bitcoin: 100, lq_mining: 100, lq_nodes: 100, lq_self_custody: 100,
        lq_lightning: 100, lq_scarcity: 100, lq_bitcoin_only: 100, lq_privacy: 100,
        lq_graduate: 250,
        // FLEX aggregate badges
        flex_rookie: 25, flex_committed: 75, flex_athlete: 200, flex_legend: 1000, flex_all_once: 150,
        // FLEX per-action milestone badges (action_id × milestone)
        flex_steak_1: 2, flex_steak_5: 10, flex_steak_50: 100, flex_steak_500: 1000,
        flex_sunlight_1: 2, flex_sunlight_5: 10, flex_sunlight_50: 100, flex_sunlight_500: 1000,
        flex_dca_1: 2, flex_dca_5: 10, flex_dca_50: 100, flex_dca_500: 1000,
        flex_custody_1: 2, flex_custody_5: 10, flex_custody_50: 100, flex_custody_500: 1000,
        flex_lift_1: 2, flex_lift_5: 10, flex_lift_50: 100, flex_lift_500: 1000,
        flex_meetup_1: 2, flex_meetup_5: 10, flex_meetup_50: 100, flex_meetup_500: 1000,
        flex_lightning_1: 2, flex_lightning_5: 10, flex_lightning_50: 100, flex_lightning_500: 1000,
        flex_read_1: 2, flex_read_5: 10, flex_read_50: 100, flex_read_500: 1000,
        flex_sleep_1: 2, flex_sleep_5: 10, flex_sleep_50: 100, flex_sleep_500: 1000,
        flex_nokyc_1: 2, flex_nokyc_5: 10, flex_nokyc_50: 100, flex_nokyc_500: 1000,
        flex_node_1: 2, flex_node_5: 10, flex_node_50: 100, flex_node_500: 1000,
        flex_cold_1: 2, flex_cold_5: 10, flex_cold_50: 100, flex_cold_500: 1000,
        flex_fast_1: 2, flex_fast_5: 10, flex_fast_50: 100, flex_fast_500: 1000,
        flex_walk_1: 2, flex_walk_5: 10, flex_walk_50: 100, flex_walk_500: 1000,
        flex_journal_1: 2, flex_journal_5: 10, flex_journal_50: 100, flex_journal_500: 1000,
        flex_meditate_1: 2, flex_meditate_5: 10, flex_meditate_50: 100, flex_meditate_500: 1000,
        flex_teach_1: 2, flex_teach_5: 10, flex_teach_50: 100, flex_teach_500: 1000,
        flex_water_1: 2, flex_water_5: 10, flex_water_50: 100, flex_water_500: 1000,
        flex_gratitude_1: 2, flex_gratitude_5: 10, flex_gratitude_50: 100, flex_gratitude_500: 1000,
        flex_verify_1: 2, flex_verify_5: 10, flex_verify_50: 100, flex_verify_500: 1000,
        flex_focus_1: 2, flex_focus_5: 10, flex_focus_50: 100, flex_focus_500: 1000,
        flex_risk_1: 2, flex_risk_5: 10, flex_risk_50: 100, flex_risk_500: 1000,
        flex_pattern_1: 2, flex_pattern_5: 10, flex_pattern_50: 100, flex_pattern_500: 1000,
        flex_findq_1: 2, flex_findq_5: 10, flex_findq_50: 100, flex_findq_500: 1000,
        flex_noleverage_1: 2, flex_noleverage_5: 10, flex_noleverage_50: 100, flex_noleverage_500: 1000,
        flex_gunrange_1: 2, flex_gunrange_5: 10, flex_gunrange_50: 100, flex_gunrange_500: 1000,
        flex_sellchairs_1: 2, flex_sellchairs_5: 10, flex_sellchairs_50: 100, flex_sellchairs_500: 1000,
        flex_starebtc_1: 2, flex_starebtc_5: 10, flex_starebtc_50: 100, flex_starebtc_500: 1000,
        flex_itoldyou_1: 2, flex_itoldyou_5: 10, flex_itoldyou_50: 100, flex_itoldyou_500: 1000,
        flex_pumpndump_1: 2, flex_pumpndump_5: 10, flex_pumpndump_50: 100, flex_pumpndump_500: 1000,
        // FLEX all-daily milestone badges
        flex_all_1: 25, flex_all_5: 100, flex_all_50: 500, flex_all_500: 5000,
        // Donation (charity) badges
        donor_100: 50, donor_500: 150, donor_1000: 300, donor_5000: 1000,
        donor_10000: 2000, donor_25000: 4000, donor_50000: 7500, donor_100000: 15000,
        // Proof of Walk
        pow_first_step: 50, pow_marathoner: 200,
        pow_streak_3: 100, pow_streak_7: 300, pow_streak_30: 1000,
        pow_km_10: 50, pow_km_50: 100, pow_km_100: 200, pow_km_500: 500,
        pow_km_1000: 1000, pow_km_5000: 2500,
        // Milestones (lifetime)
        hall_of_fame: 5000, the_archive: 10000, genesis_block: 15000,
        satoshis_ghost: 21000, block_250: 25000, the_hodler: 30000,
        satoshis_covenant: 42000, satoshis_cipher: 100000,
        // Daily challenge badges
        daily_1: 25, daily_5: 50, daily_10: 100, daily_25: 250, daily_50: 500, daily_100: 1000,
        // Combo badges
        combo_trio: 50, combo_mega: 100, combo_legend: 250,
        // Weekly community challenge
        weekly_hero: 100,
        // Badge set completion bonuses
        set_miner_complete: 500, set_scholar_complete: 500, set_social_complete: 500,
        set_streak_complete: 1000, set_pvp_complete: 750, set_builder_complete: 500,
        set_explorer_complete: 500, set_fun_complete: 300,
        // ── Previously missing badge IDs (added 2026-07-21 to prevent CF rejection + re-fire loop) ──
        // Onboarding / profile
        first_save: 50, ghost_mode: 0, nacho_quester: 50,
        bio_author: 50, lightning_address_set: 75,
        profile_curious: 25, profile_explorer_5: 50, profile_explorer_10: 75,
        profile_explorer_25: 100, profile_explorer_50: 150, profile_explorer_100: 300,
        nacho_dressed: 15,
        // Exploration
        explorer_5: 10, explorer_25: 30, explorer_50: 50, explorer_100: 100, explorer_all: 500,
        foundation_builder: 75, experienced_pro: 150, librarian: 150,
        bookmarks_10: 30, bookworm: 20, favs_10: 25, favs_25: 75,
        early_bird: 15, night_owl: 15,
        // Quests
        quest_3: 25, quest_5: 50, quest_10: 100, quest_25: 200, quest_50: 400, quest_100: 750,
        // Certs / scholar
        cert_tech: 100, cert_double: 250, all_certs: 1500,
        // Chat extras
        chat_10: 15, chat_25: 20, chat_50: 25, chat_100: 50, chat_200: 100,
        chat_500: 250, chat_1000: 750, chat_first: 10,
        chat_lurker_5: 10, chat_lurker_10: 25, chat_lurker_50: 50, chat_lurker_100: 100, chat_lurker_500: 500,
        chat_streak_7: 50, chat_streak_30: 300,
        lb_lurker_5: 10, lb_lurker_10: 25, lb_lurker_50: 50, lb_lurker_100: 100, lb_lurker_500: 500,
        // DJ / Beats
        dj_first: 25, dj_5: 50, dj_25: 300, dj_50: 750,
        dj_songs_10: 30, dj_songs_50: 75, dj_songs_100: 400,
        dj_listener: 20, dj_listener_50: 150, dj_listener_100: 400,
        beats_50_plays: 30, beats_100_plays: 50, beats_200_plays: 75, beats_500_plays: 200,
        beats_liked_10: 20, beats_liked_50: 75, beats_comment_1: 15,
        producer_10: 100,
        // DMs
        dm_first: 15, dm_10: 25, dm_25: 50, dm_100: 200, dm_buddy: 30,
        // Forum / articles
        forum_first: 15, forum_10: 40, forum_50: 150, forum_100: 400,
        forum_reply_1: 10, forum_reply_10: 40,
        article_1: 50, article_5: 150, article_10: 400,
        // Daily / trifecta
        daily_5: 50, daily_10: 100, daily_25: 250, daily_50: 500,
        daily_triple_7: 100, daily_triple_30: 500, daily_triple_90: 1500, daily_triple_365: 5000,
        // Combos
        combo_mega: 100, combo_legend: 250,
        // Reactions
        react_10: 15, react_50: 50, react_100: 75, react_200: 150, react_500: 300,
        // PVP extras
        pvp_5: 50, pvp_25: 100, pvp_50: 200, pvp_100: 1000,
        pvp_played_1: 10, pvp_played_10: 25, pvp_played_50: 75,
        pvp_win_streak_3: 75, pvp_win_streak_5: 150,
        // Raid extras
        raid_5: 50, raid_10: 100, raid_25: 250, raid_50: 750, raid_100: 1500,
        raid_boss_slayer_5: 150, raid_boss_slayer_10: 500, raid_winner: 250,
        // Trivia extras
        trivia_correct_1: 15, trivia_correct_10: 30, trivia_correct_100: 500,
        trivia_streak_7: 50, trivia_streak_30: 300,
        // Poll extras
        poll_10: 25, poll_50: 100, poll_100: 400,
        // Tips extras
        tip_10: 75, tip_magnet: 100, tip_whale: 150,
        tip_received_1: 20, tip_received_50: 500, tip_sats_10k: 300,
        // Sats milestones
        sats_first: 25, sats_1k: 100, sats_5k: 250, sats_10k: 500, sats_21k: 2100,
        // Streaks extras
        streak_3: 15, streak_14: 75, streak_21: 100, streak_30: 150, streak_60: 400,
        streak_100: 1000, streak_200: 2100, streak_365: 5000,
        // Trails extras
        trail_started: 25, trail_meadow: 200, trail_mountain: 400, trail_summit: 750, trail_all: 500,
        trail_double: 100, trail_speed_3: 150, trail_meadow_fast: 50,
        trail_perfectionist: 75, trail_revisit: 30,
        // TCTV extras
        tctv_tuned_in: 10, tctv_couch_potato: 25, tctv_binge_watcher: 50,
        tctv_couch_king: 100, tctv_satellite: 750,
        tctv_channel_hopper: 5, tctv_remote_warrior: 10, tctv_dial_spinner: 15,
        tctv_signal_seeker: 25, tctv_antenna_wizard: 50, tctv_timechain_surfer: 100,
        // Spin wheel
        spin_1: 10, spin_7: 20, spin_100: 250,
        spin_closet_1: 50, spin_closet_5: 150,
        spin_streak_7: 50, spin_streak_14: 75, spin_streak_30: 200,
        // SF extras
        sf_10_hashes: 25, sf_50_hashes: 75, sf_100_hashes: 150,
        sf_1000_hashes: 1000, sf_10000_hashes: 2100,
        sf_lucky_1: 25, sf_lucky_5: 75, sf_lucky_10: 150, sf_lucky_50: 400,
        sf_lucky_100: 750, sf_lucky_1000: 2100,
        sf_unlucky_1: 15, sf_unlucky_5: 40, sf_unlucky_10: 75, sf_unlucky_50: 200,
        sf_unlucky_100: 400, sf_unlucky_1000: 1000,
        sf_ultra_low: 200, sf_block_solver: 1000,
        sf_first_hash: 10, sf_10_hashes: 25, sf_contributor_10: 200,
        // Nacho story
        story_begun: 15, story_halfway: 50, story_complete: 150,
        // Nacho interaction extras
        nacho_chatterbox: 30, nacho_bestie: 200, nacho_asked_10: 15, nacho_asked_100: 75,
        nacho_eli5: 10, nacho_whisper: 500,
        // Flex aggregate
        flex_committed: 75, flex_athlete: 200, flex_legend: 1000, flex_all_once: 150,
        flex_all_1: 25, flex_all_5: 100, flex_all_50: 500, flex_all_500: 5000,
        donor_100: 50, donor_500: 150, donor_1000: 300, donor_5000: 1000,
        donor_10000: 2000, donor_25000: 4000, donor_50000: 7500, donor_100000: 15000,
        // IRL extras
        irl_attend_1: 25, irl_attend_5: 100, irl_host: 50, irl_host_5: 150, irl_host_10: 500,
        // Marketplace extras
        market_browse: 10, market_listed_1: 30, market_listed_5: 75, market_listed_10: 150,
        market_saved_5: 15, market_message: 20,
        // Referrals
        referral_1: 50, referral_5: 100, referral_10: 200, referral_25: 500, referral_100: 2500,
        referred: 25,
        // Prediction
        predict_1: 10, predict_10: 25, predict_50: 75,
        predict_correct_25: 200, predict_correct_50: 400, predict_correct_100: 750,
        predict_accuracy_70: 200, predict_streak_3: 50, predict_streak_10: 250,
        // Fun / calendar
        fun_friday: 10, fun_weekend: 10, fun_midnight: 15, fun_new_year: 50,
        fun_bitcoin_birthday: 100, fun_halving_day: 100, fun_pi_day: 21, fun_whitepaper_day: 75,
        // Badge sets (additional)
        set_beats_complete: 500, set_daily_complete: 500, set_irl_complete: 500,
        set_lightning_complete: 750, set_pow_complete: 750, set_profile_complete: 500,
        set_spin_complete: 300, set_tctv_complete: 500, set_trails_complete: 500,
        set_trifecta_complete: 1000,
        // Special
        jack_of_all: 3000,
        // Learning Quests (check: () => false, server-only — keep at 0 so CF doesn't reject them)
        lq_what_is_bitcoin: 100, lq_mining: 100, lq_nodes: 100, lq_self_custody: 100,
        lq_lightning: 100, lq_scarcity: 100, lq_bitcoin_only: 100, lq_privacy: 100,
        lq_graduate: 250,
    };
    // FLEX per-action badge catalog - 23 actions × 8 milestones
    // Pattern: flex_<actionId>_<milestone>  → always 5 pts each
    const FLEX_ACTION_IDS = [
        'steak','sunlight','dca','custody','lift','meetup','lightning','read','sleep',
        'nokyc','node','cold','fast','walk','journal','meditate','teach','water',
        'gratitude','verify','focus','risk','pattern'
    ];
    const FLEX_MILESTONES = [1, 5, 10, 25, 50, 100, 500, 1000];
    for (const aid of FLEX_ACTION_IDS) {
        for (const m of FLEX_MILESTONES) {
            BADGE_VALUES['flex_' + aid + '_' + m] = 5;
        }
    }

// ── EXACT ACTION ALLOWLIST ──
    // Keyword and substring matching used to let any client phrase containing
    // "ticket" collect Orange Tickets. Amounts, per-day limits, and dedup keys
    // now come from awardActions. Client ticket counts are ignored.
    if (actionKey === 'onboarding_quest' || /nacho quest|onboarding quest/i.test(String(action || ''))) {
        return { success: false, error: 'Unknown action', awarded: 0, tickets: 0 };
    }
    const resolved = awardActions.resolveAction({
        actionKey: actionKey,
        action: action,
        badgeId: badgeId,
        channelId: channelId,
        flexActionId: data.flexActionId,
        comboTier: data.comboTier,
        pts: data.pts,
    });
    if (!resolved.ok) {
        return { success: false, error: resolved.error || 'Unknown action', awarded: 0, tickets: 0 };
    }
    // Chess Flex pays only for a legal mating move on a stored puzzle. The
    // server replays the move; the client's "checkmate" verdict is not used.
    if (resolved.id === 'flex_action' && resolved.flexId === progressBadges.CHESS_FLEX_ID) {
        const chessCheck = chessFlex.verifyClaim(data.chessMove, { day: getOffsetDateKey(), uid: uid });
        if (!chessCheck.ok) {
            console.warn('[awardPoints] chess flex rejected', String(chessCheck.reason || 'unknown'));
            return { success: false, error: 'Chess Flex needs a checkmate move', awarded: 0, tickets: 0 };
        }
        resolved.chessVerified = true;
        resolved.chessPuzzleId = chessCheck.puzzleId;
    }
    // dailySpin is the only spin reward. resolveAction rejects the old
    // 'Daily Spin' phrase above, so it never reaches the grant below.
    // Guest progress moves only through linkGuestAccount, which marks it
    // unclaimable. This legacy action grants nothing and writes nothing.
    if (resolved.id === 'anon_merge') {
        return { success: true, awarded: 0, tickets: 0, merged: false };
    }


    let pts = resolved.xp;
    let matchedAction = resolved.id;
    let evidenceTrackIds = null;
    let badgeKnown = false;
    if (resolved.badge) {
        const badgeResult = await awardBadge(db, admin, uid, badgeId, {
            day: getOffsetDateKey(),
            source: 'awardPoints',
            signedIn: !(context.auth.token && context.auth.token.firebase && context.auth.token.firebase.sign_in_provider === 'anonymous'),
        });
        if (!badgeResult || badgeResult.reason === 'unknown' || !badgeRules.isKnown(badgeResult.badgeId || badgeId)) {
            console.warn('[awardPoints] badge_earned rejected: unknown badgeId:', badgeId, 'uid:', uid);
            return { success: false, error: 'Unknown badge', awarded: 0, tickets: 0 };
        }
        if (badgeResult.cosmetic) {
            return { success: true, cosmetic: true, awarded: 0, tickets: 0 };
        }
        if (badgeResult.reason === 'criteria') {
            return { success: false, error: 'Badge condition not met', badgeConditionFailed: true, awarded: 0, tickets: 0 };
        }
        if (badgeResult.reason === 'banned') {
            return { success: true, awarded: 0, tickets: 0, banned: true };
        }
        if (badgeResult.reason === 'already' || badgeResult.reason === 'legacy') {
            return { success: false, error: 'Badge already awarded', badgeDuplicate: true, awarded: 0, tickets: 0 };
        }
        if (!badgeResult.granted) {
            return { success: false, error: 'Badge condition not met', badgeConditionFailed: true, awarded: 0, tickets: 0 };
        }
        return {
            success: true,
            awarded: badgeResult.xp || 0,
            tickets: 0,
            capped: badgeResult.capped === true,
            favor: !!badgeResult.favor,
            badgeId: badgeResult.badgeId || badgeId,
            doubled: badgeResult.doubled === true,
            base: badgeResult.base || 0,
            boosted: badgeResult.boosted || 0,
            doubleXpUntil: badgeResult.until || 0,
        };
    }

    const prechecked = awardEvidence.precheck(resolved, data);
    if (!prechecked.ok) {
        return { success: false, error: prechecked.error || 'Evidence required', awarded: 0, tickets: 0 };
    }
    if (prechecked.target) resolved.target = prechecked.target;
    if (prechecked.onceId) resolved.onceId = true;
    if (prechecked.xp != null) pts = prechecked.xp;
    evidenceTrackIds = prechecked.trackIds || null;

    const absMax = badgeKnown ? 100000 : 2200;
    if (!Number.isFinite(pts) || pts < 0 || pts > absMax) {
        return { success: false, error: 'Invalid points amount', awarded: 0, tickets: 0 };
    }
    if (pts === 0 && matchedAction !== 'anon_merge') {
        return { success: false, error: 'Nothing to award', awarded: 0, tickets: 0 };
    }

    let anonAnonymous = false;
    if (matchedAction === 'anon_merge') {
        const anonCheck = await awardEvidence.anonAuth(admin, data && data.anonUid);
        if (!anonCheck.ok) {
            return { success: false, error: anonCheck.error || 'Anonymous account was not verified', awarded: 0, tickets: 0 };
        }
        anonAnonymous = true;
    }

    const reason = action;
    const DAILY_CAP = awardActions.DAILY_CAP;
    const offsetToday = getOffsetDateKey(); // 5 AM UTC — single source of truth for all daily gates
    const userRef = db.collection('users').doc(uid);
    const dailyPtsRef = userRef.collection('daily_points').doc(offsetToday);
    const rewardGroup = rewardNotify.groupForAction(matchedAction);
    const rewardGroupRef = rewardGroup
        ? db.collection('notifications').doc(rewardNotify.groupDocId(uid, rewardGroup, offsetToday))
        : null;

    const cooldownRef = (resolved.cooldownMs > 0)
        ? db.collection('action_cooldowns').doc(uid + '_' + matchedAction)
        : null;
    const countRef = userRef.collection('daily_action_counts').doc(awardActions.countDocId(resolved, offsetToday));
    const badgeAwardRef = badgeKnown ? userRef.collection('badge_awards').doc(badgeId) : null;
    const trifectaAction = matchedAction === 'quiz_correct' || matchedAction === 'trivia_correct' || matchedAction === 'trivia_attempt' || matchedAction === 'poll_vote';
    const tctvTicketRef = matchedAction === 'tctv_watch_10m'
        ? userRef.collection('award_claims').doc(ticketGrants.claimId('tctv_watch_ticket', offsetToday))
        : null;
    const trifectaTicketRef = trifectaAction
        ? userRef.collection('award_claims').doc(ticketGrants.claimId('daily_trifecta_ticket', offsetToday))
        : null;
    const quizProofRef = trifectaAction
        ? userRef.collection('daily_action_counts').doc(offsetToday + '_quiz_correct')
        : null;
    const triviaProofRef = trifectaAction
        ? userRef.collection('award_claims').doc(offsetToday + '_trivia_trivia')
        : null;
    const pollProofRef = trifectaAction
        ? userRef.collection('award_claims').doc(offsetToday + '_poll_vote_poll')
        : null;
    const flexProofRef = matchedAction === 'flex_day_complete'
        ? userRef.collection('daily_action_counts').doc(offsetToday + '_flex')
        : null;

    let transactionResult = null;
    try {
        transactionResult = await db.runTransaction(async (t) => {
            const [
                cooldownDoc, badgeAwardDoc, countDoc, userDoc, dailyDoc, rewardGroupDoc,
                tctvTicketDoc, trifectaTicketDoc, quizProofDoc, triviaProofDoc, pollProofDoc,
                flexProofDoc, ledgerDoc
            ] = await Promise.all([
                cooldownRef ? t.get(cooldownRef) : Promise.resolve(null),
                badgeAwardRef ? t.get(badgeAwardRef) : Promise.resolve(null),
                t.get(countRef),
                t.get(userRef),
                t.get(dailyPtsRef),
                rewardGroupRef ? t.get(rewardGroupRef) : Promise.resolve(null),
                tctvTicketRef ? t.get(tctvTicketRef) : Promise.resolve(null),
                trifectaTicketRef ? t.get(trifectaTicketRef) : Promise.resolve(null),
                quizProofRef ? t.get(quizProofRef) : Promise.resolve(null),
                triviaProofRef ? t.get(triviaProofRef) : Promise.resolve(null),
                pollProofRef ? t.get(pollProofRef) : Promise.resolve(null),
                flexProofRef ? t.get(flexProofRef) : Promise.resolve(null),
                t.get(db.collection('faucet_ledger').doc(uid)),
            ]);

            if (cooldownDoc && cooldownDoc.exists) {
                const lastAction = cooldownDoc.data().ts;
                const lastTime = lastAction ? (lastAction.toDate ? lastAction.toDate() : new Date(lastAction)) : null;
                if (lastTime && (Date.now() - lastTime.getTime()) < resolved.cooldownMs) {
                    throw new Error('TOO_FAST');
                }
            }
            if (badgeAwardDoc && badgeAwardDoc.exists) {
                throw new Error('BADGE_ALREADY_AWARDED:' + badgeId);
            }

            const usedCount = countDoc && countDoc.exists ? (countDoc.data().count || 0) : 0;
            if (usedCount >= resolved.dailyLimit) {
                throw new Error('DAILY_ACTION_LIMIT:' + matchedAction + ':' + resolved.dailyLimit);
            }

            if (!userDoc.exists) throw new Error('User not found');
            const userData = userDoc.data();
            const ledger = ledgerDoc && ledgerDoc.exists ? (ledgerDoc.data() || {}) : {};
            if (userData.ban_reason || userData.banned === true || userData.satsDisabled === true || ledger.banned === true) {
                throw new Error('BANNED');
            }
            if (resolved.requiresDoubleXp && !doubleXp.isActive(userData, Date.now())) {
                throw new Error('DOUBLE_XP_REQUIRED');
            }
            const evidencePlan = awardEvidence.planReads(db, userRef, uid, resolved, data);
            const evidenceSnaps = {};
            if (evidencePlan.length) {
                const loadedEvidence = await Promise.all(evidencePlan.map(function (item) { return t.get(item.ref); }));
                evidencePlan.forEach(function (item, index) { evidenceSnaps[item.key] = loadedEvidence[index]; });
            }
            const verdict = awardEvidence.confirm(resolved, data, {
                uid: uid,
                day: offsetToday,
                user: userData,
                snaps: evidenceSnaps,
                anonAnonymous: anonAnonymous,
            });
            if (!verdict.ok) throw new Error('EVIDENCE:' + (verdict.error || 'Evidence required'));
            if (verdict.xp != null) pts = verdict.xp;
            const unverifiedGrant = !!(verdict.unverified || resolved.unverified);
            const claimTargets = verdict.claimTargets || null;
                        // resolved.xp is the catalog base. A legacy doubled client integer
            // was already mapped back to that base. planXpGrant doubles it once.

            if (matchedAction === 'badge_earned' && badgeKnown) {
                const MILESTONE_BADGE_THRESHOLDS = {
                    'hall_of_fame':       50,
                    'the_archive':       100,
                    'genesis_block':     150,
                    'satoshis_ghost':    200,
                    'block_250':         250,
                    'the_hodler':        300,
                    'satoshis_covenant': 350,
                    'satoshis_cipher':   400,
                };
                if (MILESTONE_BADGE_THRESHOLDS[badgeId] !== undefined) {
                    const required = MILESTONE_BADGE_THRESHOLDS[badgeId];
                    const owned = Array.isArray(userData.visibleBadges) ? userData.visibleBadges.length : 0;
                    if (owned < required) {
                        console.warn(`[awardPoints] milestone badge rejected: ${badgeId} needs ${required} badges, user has ${owned} uid=${uid}`);
                        throw new Error('BADGE_CONDITION_NOT_MET:' + badgeId);
                    }
                }
                if (badgeId === 'streak_365') {
                    if ((userData.bestStreak || 0) < 365) {
                        console.warn(`[awardPoints] streak_365 rejected: bestStreak=${userData.bestStreak} uid=${uid}`);
                        throw new Error('BADGE_CONDITION_NOT_MET:streak_365');
                    }
                }
                if (badgeId === 'sats_21k') {
                    if ((userData.satsWithdrawn || 0) < 21000) {
                        console.warn(`[awardPoints] sats_21k rejected: satsWithdrawn=${userData.satsWithdrawn} uid=${uid}`);
                        throw new Error('BADGE_CONDITION_NOT_MET:sats_21k');
                    }
                }
                const flexAllMet = awardActions.flexAllBadgeMet(badgeId, userData.flexFullDays || 0);
                if (flexAllMet === false) {
                    console.warn(`[awardPoints] flex day badge rejected: ${badgeId} flexFullDays=${userData.flexFullDays || 0} uid=${uid}`);
                    throw new Error('BADGE_CONDITION_NOT_MET:' + badgeId);
                }
            }
            if (matchedAction === 'flex_day_complete') {
                const flexHave = flexProofDoc && flexProofDoc.exists ? (flexProofDoc.data().count || 0) : 0;
                if (!awardActions.flexDayStatus(flexHave).complete) {
                    throw new Error('FLEX_DAY_NOT_MET');
                }
            }

            const nextCount = usedCount + 1;
            const claimRef = badgeKnown
                ? null
                : userRef.collection('award_claims').doc(awardActions.claimId(resolved, offsetToday, nextCount));
            const claimDoc = claimRef ? await t.get(claimRef) : null;
            if (claimDoc && claimDoc.exists) throw new Error('ALREADY_CLAIMED');
            const extraClaimRefs = [];
            if (claimTargets && claimTargets.length) {
                for (let ti = 0; ti < claimTargets.length; ti++) {
                    const marked = Object.assign({}, resolved, { target: claimTargets[ti], onceId: true, dedupGroup: 'beats_upload' });
                    const extraRef = userRef.collection('award_claims').doc(awardActions.claimId(marked, offsetToday, nextCount));
                    if (claimRef && extraRef.id === claimRef.id) continue;
                    const extraDoc = await t.get(extraRef);
                    if (extraDoc.exists) throw new Error('ALREADY_CLAIMED');
                    extraClaimRefs.push(extraRef);
                }
            }

            const dailyUsed = dailyDoc && dailyDoc.exists ? (dailyDoc.data().total || 0) : 0;
            const unverifiedUsed = dailyDoc && dailyDoc.exists ? (dailyDoc.data().unverified || 0) : 0;
            let grant;
            let xpBoost = { doubled: false, until: doubleXp.untilMillis(userData), base: pts, boosted: pts };
            if (unverifiedGrant) {
                // Unverified allowlist amounts are paid as resolved (already the
                // doubled client value when requiresDoubleXp). Do not boost again.
                if (resolved.requiresDoubleXp) {
                    xpBoost = { doubled: true, until: doubleXp.untilMillis(userData), base: Math.floor(pts / 2), boosted: pts };
                }
                const tapered = awardActions.planGrant({ xp: Math.max(0, pts), dailyUsed: dailyUsed, dailyCap: DAILY_CAP });
                const room = Math.max(0, awardEvidence.UNVERIFIED_DAILY_CAP - unverifiedUsed);
                const awardedU = Math.min(tapered.awarded, room);
                grant = {
                    awarded: awardedU,
                    dropped: Math.max(0, pts) - awardedU,
                    capped: awardedU < Math.max(0, pts),
                    pastCap: unverifiedUsed >= awardEvidence.UNVERIFIED_DAILY_CAP || tapered.pastCap,
                    dailyXp: dailyUsed,
                    dailyCap: tapered.dailyCap,
                    fullUntil: tapered.fullUntil,
                    halfUntil: tapered.halfUntil,
                };
            } else {
                // planXpGrant remains the shared helper for other callables. Here the
                // evidence allowlist amounts are paid as resolved. When the client
                // sent a doubled integer, requiresDoubleXp already gated the window;
                // do not multiply again here.
                if (resolved.requiresDoubleXp) {
                    xpBoost = { doubled: true, until: doubleXp.untilMillis(userData), base: Math.floor(pts / 2), boosted: pts };
                }
                grant = awardActions.planGrant({
                    xp: Math.max(0, pts),
                    dailyUsed: dailyUsed,
                    dailyCap: DAILY_CAP,
                });
            }
            const awarded = grant.awarded;
            const capped = grant.capped;
            const dropped = grant.dropped;

            const userUpdate = {};
            let flexMeta = null;
            if (matchedAction === 'flex_action' && (awarded > 0 || unverifiedGrant)) {
                flexMeta = awardActions.nextFlexFullDays(userData, offsetToday, nextCount);
                if (flexMeta.incremented) {
                    userUpdate.flexFullDays = admin.firestore.FieldValue.increment(1);
                    userUpdate.flexFullDay = offsetToday;
                }
            }
            let channelTracked = false;
            if (matchedAction === 'channel_read' && channelId && VALID_CHANNEL_IDS.has(channelId)) {
                userUpdate.visitedChannelsList = admin.firestore.FieldValue.arrayUnion(channelId);
                const currentList = Array.isArray(userData.visitedChannelsList) ? userData.visitedChannelsList : [];
                if (currentList.indexOf(channelId) === -1) {
                    userUpdate.channelsVisited = admin.firestore.FieldValue.increment(1);
                }
                channelTracked = true;
            }

            let chatStreakNow = null;
            if (matchedAction === 'chat_message') {
                const streakPlan = awardEvidence.nextChatStreak(userData, offsetToday);
                chatStreakNow = streakPlan.streak;
                if (streakPlan.changed) {
                    userUpdate.chatXpStreak = streakPlan.streak;
                    userUpdate.chatXpDay = offsetToday;
                }
            }

            const totalPointsOut = awarded;
            if (totalPointsOut > 0) {
                userUpdate.points = admin.firestore.FieldValue.increment(totalPointsOut);
                userUpdate.weeklyXP = admin.firestore.FieldValue.increment(awarded);
                userUpdate.monthlyXP = admin.firestore.FieldValue.increment(awarded);
                // Unverified XP is claimable like all other XP (Dec 2 2026). It
                // still shares the 100 XP/day unverified pool (daily.unverified).
                if (!unverifiedGrant) {
                    userUpdate.activeDayKeys = referralDecisions.touchActiveDays(userData.activeDayKeys, Date.now());
                }
            }

            const rankPrevById = await rewardNotify.readRankPrev(t, db, uid, userData.points || 0, totalPointsOut);

            const bonus = ticketGrants.bonusTickets(matchedAction, awarded, {
                tctvClaimed: !!(tctvTicketDoc && tctvTicketDoc.exists),
                trifectaClaimed: !!(trifectaTicketDoc && trifectaTicketDoc.exists),
                quiz: !!(quizProofDoc && quizProofDoc.exists && (quizProofDoc.data().count || 0) > 0),
                trivia: !!(triviaProofDoc && triviaProofDoc.exists),
                poll: !!(pollProofDoc && pollProofDoc.exists),
            });
            if (bonus.tickets > 0) {
                userUpdate.orangeTickets = admin.firestore.FieldValue.increment(bonus.tickets);
                bonus.kinds.forEach(function(kind) {
                    t.set(userRef.collection('award_claims').doc(ticketGrants.claimId(kind, offsetToday)), {
                        action: kind,
                        tickets: ticketGrants.get(kind).tickets,
                        day: offsetToday,
                        at: admin.firestore.FieldValue.serverTimestamp(),
                    });
                });
            }

            // Save the badge even when the daily cap drops the XP.
            if (badgeAwardRef) {
                t.set(badgeAwardRef, { awardedAt: admin.firestore.FieldValue.serverTimestamp(), action: action });
                userUpdate.visibleBadges = admin.firestore.FieldValue.arrayUnion(badgeId);
            }
            const proofAction = matchedAction === 'flex_action' || matchedAction === 'lq_lesson' || matchedAction === 'anon_merge' || unverifiedGrant;
            const keepOnce = matchedAction === 'story_chapter';
            let progress = null;
            if (claimRef && (awarded > 0 || proofAction || keepOnce)) {
                const claimFields = {
                    action: matchedAction,
                    xp: awarded,
                    day: offsetToday,
                    at: admin.firestore.FieldValue.serverTimestamp(),
                };
                if (resolved.chessPuzzleId) claimFields.puzzleId = resolved.chessPuzzleId;
                t.set(claimRef, claimFields);
                extraClaimRefs.forEach(function (extraRef) {
                    t.set(extraRef, claimFields);
                });
                progress = progressBadges.progressSpec(userData, matchedAction, resolved, offsetToday);
                progressBadges.applySpec(userUpdate, admin, progress);
                if (matchedAction === 'flex_action' && resolved.flexId) {
                    t.set(userRef.collection('daily_action_counts').doc(offsetToday + '_flex_' + resolved.flexId), {
                        actionId: resolved.flexId,
                        day: offsetToday,
                    }, { merge: true });
                }
            }
            if (awarded > 0 || badgeAwardRef || unverifiedGrant || matchedAction === 'anon_merge' || matchedAction === 'story_chapter') {
                t.set(countRef, {
                    count: nextCount,
                    lastAt: admin.firestore.FieldValue.serverTimestamp(),
                }, { merge: true });
            }
            if (Object.keys(userUpdate).length > 0) {
                t.update(userRef, userUpdate);
            }
            if (awarded > 0) {
                const markerList = awardEvidence.markerIds(
                    matchedAction,
                    claimTargets && claimTargets.length ? claimTargets : [resolved.target],
                    data
                );
                for (let mi = 0; mi < markerList.length; mi++) {
                    t.set(db.collection('award_doc_claims').doc(markerList[mi]), {
                        action: matchedAction,
                        uid: uid,
                        at: admin.firestore.FieldValue.serverTimestamp(),
                    });
                }
            }
            if (awarded > 0 && unverifiedGrant) {
                t.set(dailyPtsRef, {
                    unverified: unverifiedUsed + awarded,
                    total: dailyUsed + awarded,
                    lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
                }, { merge: true });
            } else if (awarded > 0) {
                t.set(dailyPtsRef, {
                    total: dailyUsed + awarded,
                    lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
                }, { merge: true });
            }
            if (cooldownRef && awarded > 0) {
                t.set(cooldownRef, { ts: admin.firestore.FieldValue.serverTimestamp() });
            }

            try {
                const rewardSpec = {
                    uid: uid,
                    action: matchedAction,
                    reason: reason,
                    day: offsetToday,
                    xp: awarded,
                    tickets: bonus.tickets,
                    freezes: 0,
                    badgeId: badgeAwardRef ? badgeId : null,
                    pointsBefore: userData.points || 0,
                    pointsDelta: totalPointsOut,
                    prevById: rankPrevById,
                };
                if (rewardGroup) {
                    rewardSpec.existing = rewardGroupDoc && rewardGroupDoc.exists ? rewardGroupDoc.data() : null;
                }
                rewardNotify.apply(t, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan(rewardSpec));
            } catch (notifyErr) {
                console.warn('[awardPoints] reward notify skipped:', notifyErr && notifyErr.message);
            }

            return {
                awarded: awarded,
                tickets: bonus.tickets,
                capped: capped,
                dropped: dropped,
                dailyUsed: dailyUsed + awarded,
                chatStreak: chatStreakNow,
                overflowAdded: 0,
                overflowRedeemed: 0,
                pendingOverflow: userData.pendingOverflow || 0,
                pastCap: grant.pastCap,
                dailyXp: grant.dailyXp,
                dailyCap: grant.dailyCap,
                fullUntil: grant.fullUntil,
                halfUntil: grant.halfUntil,
                channelTracked: channelTracked,
                progress: progress,
                doubled: xpBoost.doubled,
                doubleXpUntil: xpBoost.until || 0,
                flexCount: flexMeta ? flexMeta.count : null,
                flexDayComplete: flexMeta ? flexMeta.complete : false,
                flexFullDays: flexMeta ? flexMeta.flexFullDays : null,
            };
        });
    } catch (e) {
        if (e.message === 'TOO_FAST') {
            return { success: false, error: 'Too fast - wait a moment', cooldown: true, awarded: 0, tickets: 0 };
        }
        if (e.message === 'BANNED') {
            return { success: true, awarded: 0, tickets: 0, banned: true };
        }
        if (e.message === 'DOUBLE_XP_REQUIRED') {
            return { success: false, error: 'Double XP is not active', awarded: 0, tickets: 0 };
        }
        if (e.message && e.message.startsWith('BADGE_ALREADY_AWARDED:')) {
            return { success: false, error: 'Badge already awarded', badgeDuplicate: true, awarded: 0, tickets: 0 };
        }
        if (e.message && e.message.startsWith('BADGE_CONDITION_NOT_MET:')) {
            return { success: false, error: 'Badge condition not met', badgeConditionFailed: true, awarded: 0, tickets: 0 };
        }
        if (e.message === 'FLEX_DAY_NOT_MET') {
            return { success: false, error: 'Finish 5 Flex actions today first', flexDayNotMet: true, awarded: 0, tickets: 0 };
        }
        if (e.message && e.message.startsWith('DAILY_ACTION_LIMIT:')) {
            const parts = e.message.split(':');
            const limit = parts[2];
            return { success: false, error: 'Daily limit reached for this action (max ' + limit + '/day). Try again tomorrow.', dailyActionCapped: true, awarded: 0, tickets: 0 };
        }
        if (e.message === 'ALREADY_CLAIMED' || (e.message && e.message.startsWith('ALREADY_CLAIMED'))) {
            return { success: false, error: 'Already claimed', awarded: 0, tickets: 0, dailyActionCapped: true };
        }
        if (e.message && e.message.indexOf('EVIDENCE:') === 0) {
            return { success: false, error: e.message.substring('EVIDENCE:'.length), awarded: 0, tickets: 0 };
        }
        console.error('[AWARD_POINTS_TRANS_ERR]', e);
        return { success: false, error: 'Internal error', awarded: 0, tickets: 0 };
    }

    if (transactionResult && transactionResult.channelTracked) {
        try { await grantFamily(db, admin, uid, familyFor('channelsVisited')); }
        catch (channelBadgeErr) { console.warn('[awardPoints] channel badges', channelBadgeErr && channelBadgeErr.message); }
    }
    if (transactionResult && transactionResult.progress) {
        try { await progressBadges.grantProgress(db, admin, uid, transactionResult.progress); }
        catch (progressErr) {
            console.warn('[awardPoints] progress badges', progressErr && progressErr.message);
            try { await progressBadges.grantProgress(db, admin, uid, transactionResult.progress); }
            catch (progressErr2) { console.warn('[awardPoints] progress badges retry', progressErr2 && progressErr2.message); }
        }
    }
    if (transactionResult && transactionResult.tickets > 0) {
        try { await grantFamily(db, admin, uid, familyFor('orangeTickets')); }
        catch (ticketBadgeErr) { console.warn('[awardPoints] ticket badges', ticketBadgeErr && ticketBadgeErr.message); }
    }
    return {
        success: true,
        awarded: transactionResult.awarded,
        tickets: 0,
        capped: transactionResult.capped,
        dropped: transactionResult.dropped,
        dailyUsed: transactionResult.dailyUsed,
        overflowAdded: 0,
        overflowRedeemed: 0,
        pendingOverflow: transactionResult.pendingOverflow,
        pastCap: transactionResult.pastCap === true,
        dailyXp: transactionResult.dailyXp,
        dailyCap: transactionResult.dailyCap,
        fullUntil: transactionResult.fullUntil,
        halfUntil: transactionResult.halfUntil,
        channelTracked: transactionResult.channelTracked,
        doubled: !!transactionResult.doubled,
        doubleXpUntil: transactionResult.doubleXpUntil || 0,
        flexCount: transactionResult.flexCount,
        flexDayComplete: !!transactionResult.flexDayComplete,
        flexFullDays: transactionResult.flexFullDays,
        chatStreak: transactionResult.chatStreak || 0,
    };
});

// ===== FAUCET ADMIN - getFaucetStats =====
exports.getFaucetStats = functionsV1.runWith({ secrets: [nwcUrlSecret], serviceAccount: runtimeSa('getFaucetStats') }).https.onCall(async (data, context) => {
    if (!context.auth || !context.auth.token.admin) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }
    const today = new Date().toISOString().split('T')[0];
    const statsDoc = await db.collection('faucet_stats').doc(today).get();
    const configDoc = await db.collection('faucet_config').doc('settings').get();

    let walletBalance = 0;
    try {
        const nwc = new NWCClient({ nostrWalletConnectUrl: FAUCET.NWC_URL });
        const bal = await nwc.getBalance();
        walletBalance = Math.floor(bal.balance / 1000);
    } catch(e) { walletBalance = -1; }

    const { NWC_URL: _redacted, ...safeLimits } = FAUCET;
    return {
        today: statsDoc.exists ? statsDoc.data() : { totalPaid: 0, claimCount: 0 },
        paused: configDoc.exists ? !!configDoc.data().paused : false,
        walletBalance: walletBalance,
        limits: safeLimits
    };
});

// ===== FAUCET ADMIN - toggleFaucet =====
exports.toggleFaucet = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth || !context.auth.token.admin) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }
    const paused = !!data.paused;
    await db.collection('faucet_config').doc('settings').set({ paused: paused }, { merge: true });
    return { success: true, paused: paused };
});

// ===== ONE-TIME: Backfill bestStreak for all users =====
exports.backfillBestStreak = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth || !context.auth.token.admin) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }
    const usersSnap = await db.collection('users').get();
    let updated = 0;
    const batch = db.batch();
    usersSnap.forEach(doc => {
        const d = doc.data();
        const streak = d.streak || 0;
        const existing = d.bestStreak || 0;
        if (streak > 0 && existing < streak) {
            batch.update(doc.ref, { bestStreak: streak });
            updated++;
        } else if (!d.bestStreak && streak === 0) {
            batch.update(doc.ref, { bestStreak: 0 });
            updated++;
        }
    });
    if (updated > 0) await batch.commit();
    return { success: true, updated: updated, total: usersSnap.size };
});

// ---- Resolve Predictions (runs every 6 hours) ----
// Scoring is server-only. Clients may create active_predictions with uid,
// direction, price, time, and resolved:false. The start price is fetched here
// and stored in prediction_server, which clients cannot write. Clients cannot
// write prediction_stats, delete the active doc, or bump the community total.
async function _btcUsd() {
    const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=usd');
    const data = await res.json();
    return data && data.bitcoin && data.bitcoin.usd ? data.bitcoin.usd : 0;
}

exports.resolvePredictions = onSchedule({ schedule: 'every 6 hours', timeZone: 'UTC', timeoutSeconds: 540 }, async (event) => {
    try {
        const result = await predictionJobs.resolveDue(_btcUsd);
        console.log('[resolvePredictions]', JSON.stringify(result));
    } catch (e) {
        console.error('[resolvePredictions] failed:', e);
    }
});

// On create, always fetch BTC and store it in prediction_server, ignoring any
// client price or void flag. Copy that server price onto predPending so the
// card can show "pending" with one read. Totals stay untouched until resolve.
exports.syncPredictionPending = onDocumentWritten('active_predictions/{uid}', async (event) => {
    const uid = event.params.uid;
    const after = event.data.after;
    if (!after.exists) return null;
    try {
        await predictionJobs.syncPending(uid, after.data() || {}, _btcUsd);
    } catch (e) {
        console.error('[syncPredictionPending]', uid, e.message);
    }
    return null;
});

// Monday 05:00 UTC — same boundary as resetWeeklyXP.
// Top 10 (min 5 resolved) get 25 orange tickets. Previously top 5 got 25.
// A finished prediction_payouts doc is not paid again.
exports.payWeeklyPredictors = onSchedule({ schedule: '0 5 * * 1', timeZone: 'UTC', timeoutSeconds: 540 }, async () => {
    try {
        const result = await lbPrizes.settlePrediction(db, admin, predictionJobs, {
            period: 'weekly', now: new Date(), sendPush: sendUserPush
        });
        console.log('[payWeeklyPredictors]', JSON.stringify(result));
    } catch (e) {
        console.error('[payWeeklyPredictors] failed:', e);
    }
    return null;
});

// 1st of the month 00:00 UTC — same boundary as resetMonthlyXP.
// Top 10 (min 15 resolved) get 100 orange tickets. Previously top 5 got 50.
exports.payMonthlyPredictors = onSchedule({ schedule: '0 0 1 * *', timeZone: 'UTC', timeoutSeconds: 540 }, async () => {
    try {
        const result = await lbPrizes.settlePrediction(db, admin, predictionJobs, {
            period: 'monthly', now: new Date(), sendPush: sendUserPush
        });
        console.log('[payMonthlyPredictors]', JSON.stringify(result));
    } catch (e) {
        console.error('[payMonthlyPredictors] failed:', e);
    }
    return null;
});

// ---- One-time backfill global community stats ----
exports.backfillGlobalStats = functionsV1.https.onCall(async (data, context) => {
    // Admin only
    if (!context.auth || (!context.auth.token.admin)) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }

    const usersSnap = await db.collection('users').get();
    let totalQuestsCompleted = 0;
    let totalPvpMatches = 0;
    let totalChannelVisits = 0;
    let totalPredictions = 0;
    let totalPredictionsCorrect = 0;
    let totalSpins = 0;

    usersSnap.forEach(doc => {
        const u = doc.data();
        // Quests
        if (u.completedQuests && Array.isArray(u.completedQuests)) {
            totalQuestsCompleted += u.completedQuests.length;
        }
        // PVP (each win or loss = 1 match played by this user)
        const wins = u.pvpWins || 0;
        const losses = u.pvpLosses || 0;
        totalPvpMatches += wins; // count unique matches (winner-side only to avoid double count)
        // Channel visits
        if (u.channelsVisited) totalChannelVisits += u.channelsVisited;
        else if (u.readChannels && Array.isArray(u.readChannels)) totalChannelVisits += u.readChannels.length;
        // Predictions
        if (u.predictions) {
            totalPredictions += u.predictions.total || 0;
            totalPredictionsCorrect += u.predictions.correct || 0;
        }
        // Spins - estimate: if user has lastSpinDate, they've spun at least once
        // Better estimate: users with streak > 0 have been active, avg ~10 spins each
        if (u.lastSpinDate) totalSpins += 1;
    });

    // Channel visits from Firestore are "unique channels per user" not total opens
    // Estimate total opens: avg user reads ~3x per unique channel visited
    const estimatedChannelOpens = totalChannelVisits * 3;

    // Spins estimate: users who have spun at least once probably averaged ~8 spins
    const estimatedSpins = totalSpins * 8;

    // Chat messages
    let chatMessages = 0;
    try {
        const chatSnap = await db.collection('global_chat').count().get();
        chatMessages = chatSnap.data().count || 0;
    } catch(e) {
        // count() may not be available, estimate from limit query
        const chatSample = await db.collection('global_chat').limit(500).get();
        chatMessages = chatSample.size;
        if (chatMessages === 500) chatMessages = 800; // estimate if we hit limit
    }

    const globalStats = {
        channelVisits: estimatedChannelOpens,
        questsCompleted: totalQuestsCompleted,
        pvpMatches: totalPvpMatches,
        spins: estimatedSpins,
        chatMessages: chatMessages,
        backfilledAt: Date.now(),
        userCount: usersSnap.size
    };

    await db.collection('stats').doc('global').set(globalStats, { merge: true });

    // Also seed predictions global if not already there
    if (totalPredictions > 0) {
        await db.collection('stats').doc('predictions').set({
            total: totalPredictions,
            correct: totalPredictionsCorrect,
            backfilledAt: Date.now()
        }, { merge: true });
    }

    return {
        success: true,
        raw: {
            users: usersSnap.size,
            uniqueChannelVisits: totalChannelVisits,
            questsCompleted: totalQuestsCompleted,
            pvpWinsTotal: totalPvpMatches,
            usersWhoSpun: totalSpins,
            predictions: totalPredictions,
            predictionsCorrect: totalPredictionsCorrect,
            chatMessages: chatMessages
        },
        estimated: globalStats
    };
});

// ===== SERVER-SIDE DAILY VISIT TRACKING =====
// Handles streak, totalVisits, bestStreak, orangeTickets, streakFreezes
// All these fields are blocked from client writes in Firestore rules
exports.recordDailyVisit = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Sign in required');
    }
    const uid = context.auth.uid;
    const userRef = db.collection('users').doc(uid);

    try {
        const result = await db.runTransaction(async (t) => {
            const userDoc = await t.get(userRef);
            if (!userDoc.exists) throw new Error('User not found');
            const user = userDoc.data();

            const today = getOffsetDateKey(); // 5 AM UTC reset — matches client getDailyKey()
            const nowMs = Date.now();

            // Optional one-time streak restore for eligible returning players.
            // The qualified list is server-side only. This path restores the
            // count, then today's visit continues it. It pays nothing for
            // restored days and does not touch holds or claim gates.
            let qualifier = null;
            if (outageStreakRestore.inRestoreWindow(today) && !user.outageStreakRestoredAt) {
                const qRef = db.collection(outageStreakRestore.QUALIFIER_COLLECTION).doc(uid);
                const qSnap = await t.get(qRef);
                if (qSnap.exists) qualifier = qSnap.data() || null;
            }
            const planned = outageStreakRestore.planVisit(user, today, qualifier, nowMs);

            // Already visited today
            if (planned.alreadyVisited && !planned.restoreApplied) {
                return { alreadyVisited: true, streak: user.streak || 0 };
            }
            if (planned.alreadyVisited && planned.restoreApplied) {
                const patch = outageStreakRestore.alreadyVisitedRestorePatch(user, planned.restoredStreak, nowMs) || outageStreakRestore.visitRestoreFields(nowMs);
                t.update(userRef, patch);
                return {
                    alreadyVisited: true,
                    streak: planned.restoredStreak,
                    restored: true,
                    bonusTickets: 0,
                    notice: planned.notice
                };
            }

            // Sanity check: streak cannot exceed account age in days
            // Uses Firebase Auth metadata (immutable) to get true account creation date
            let accountAgeDays = 9999;
            try {
                const userRecord = await admin.auth().getUser(uid);
                const creationDate = new Date(userRecord.metadata.creationTime);
                // +1 because creation day counts as day 1 (a 3-hour-old account is still on day 1)
                accountAgeDays = Math.max(1, Math.floor((Date.now() - creationDate.getTime()) / 86400000) + 1);
            } catch(e) {}

            // Calculate streak. Grace lives in streakBoard.nextVisitStreak:
            // yesterday continues, a saved freeze covers one missed day, older resets.
            // After a restore, planVisit bridges the gap in memory so this
            // does not spend a freeze on the missed window.
            const visitUser = Object.assign({}, planned.userForVisit);
            let oldStreak = visitUser.streak || 0;
            if (oldStreak > accountAgeDays) oldStreak = accountAgeDays;
            const step = streakBoard.nextVisitStreak(Object.assign({}, visitUser, { streak: oldStreak }), today);
            let newStreak = step.streak;
            let usedFreeze = step.usedFreeze;

            // Bonus tickets for streak milestones. The already-granted
            // check applies only to accounts restored by this path, so
            // everyone else keeps today's ticket behavior. No sats here.
            const priorBest = user.bestStreak || 0;
            let bonusTickets = outageStreakRestore.milestoneTickets(newStreak, priorBest, {
                restored: !!(planned.restoreApplied || user.outageStreakRestoredAt),
                outageStreakRestoredAt: user.outageStreakRestoredAt
            });

            // Cap streak to account age
            if (newStreak > accountAgeDays) newStreak = accountAgeDays;

            const tracked = streakBoard.applyStreakUpdate(user, newStreak, Date.now(), accountAgeDays);
            newStreak = tracked.streak;

            const updateData = {
                totalVisits: admin.firestore.FieldValue.increment(1),
                lastVisit: today,
                streak: tracked.streak,
                bestStreak: tracked.bestStreak,
                streakReachedAt: tracked.streakReachedAt,
            };
            if (tracked.bestStreakAt) updateData.bestStreakAt = tracked.bestStreakAt;
            if (bonusTickets > 0) {
                updateData.orangeTickets = admin.firestore.FieldValue.increment(bonusTickets);
            }
            if (usedFreeze) {
                updateData.streakFreezes = admin.firestore.FieldValue.increment(-1);
                updateData.streakFreezesUsed = admin.firestore.FieldValue.increment(1);
            }
            if (planned.restoreApplied) {
                Object.assign(updateData, outageStreakRestore.visitRestoreFields(nowMs));
            }

            t.update(userRef, updateData);

            if (bonusTickets > 0 || usedFreeze) {
                try {
                    rewardNotify.apply(t, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                        uid: uid,
                        onceKey: 'visit_' + today,
                        tickets: bonusTickets,
                        freezes: usedFreeze ? -1 : 0,
                        deduction: usedFreeze && bonusTickets <= 0,
                        sourceLabel: usedFreeze ? 'a streak freeze on your daily visit' : (newStreak + '-day streak'),
                        icon: usedFreeze ? '🧊' : '🔥',
                    }));
                } catch (notifyErr) {
                    console.warn('[VISIT] reward notify skipped:', notifyErr && notifyErr.message);
                }
            }

            return {
                alreadyVisited: false,
                streak: newStreak,
                bestStreak: tracked.bestStreak,
                oldStreak: oldStreak,
                usedFreeze: usedFreeze,
                bonusTickets: bonusTickets,
                totalVisits: (user.totalVisits || 0) + 1,
                restored: !!planned.restoreApplied,
                notice: planned.restoreApplied ? planned.notice : undefined
            };
        });

        try {
            const visitIds = familyFor('bestStreak').concat(['ghost_reader']);
            if (result.usedFreeze) visitIds.push('streak_freeze');
            await grantFamily(db, admin, uid, visitIds);
        }
        catch (streakBadgeErr) { console.warn('[VISIT] streak badges', streakBadgeErr && streakBadgeErr.message); }
        // The streak board is rebuilt by refreshStreakLeaderboard on its
        // hourly schedule. It used to run here, awaited, and that refresh
        // was on the login path (p90 about 18s). Reward and streak fields
        // above are unchanged. The board can lag until the next scheduled run.
        return { success: true, ...result };
    } catch (e) {
        console.error('[VISIT] recordDailyVisit failed for ' + uid + ':', e.message);
        return { success: false, error: 'Visit recording failed' };
    }
});

// Cached Daily Streaks board. Public read, Admin SDK write. Rebuilt hourly
// so a lapsed streak drops off Current even if that player never comes back.
// recordDailyVisit no longer waits on this refresh.
exports.refreshStreakLeaderboard = onSchedule({
    schedule: 'every 60 minutes',
    timeZone: 'UTC',
    timeoutSeconds: 120
}, async () => {
    try {
        const doc = await streakBoard.refresh(db, Date.now(), { force: true });
        console.log('[streak board]', JSON.stringify({
            alltime: doc && doc.alltime ? doc.alltime.length : 0,
            current: doc && doc.current ? doc.current.length : 0
        }));
    } catch (e) {
        console.error('[streak board] refresh failed:', e && e.message);
    }
});

// Quest lists. One public doc per tab, rebuilt from quest_lb_stats.
// gradeQuest also refreshes, debounced. Period math is Eastern Time.
exports.refreshQuestLeaderboard = onSchedule({
    schedule: 'every 60 minutes',
    timeZone: 'UTC',
    timeoutSeconds: 120
}, async () => {
    try {
        const doc = await questBoard.refresh(db, Date.now(), { force: true });
        console.log('[quest board]', JSON.stringify({
            alltime: doc && doc.alltime ? doc.alltime : 0,
            week: doc && doc.week ? doc.week : 0,
            month: doc && doc.month ? doc.month : 0
        }));
    } catch (e) {
        console.error('[quest board] refresh failed:', e && e.message);
    }
});

// Leaderboard snapshots. One stats doc per board, top 50, public read.
// Each run rebuilds a board only when stats/lb_dirty is newer than the
// snapshot. XP week/month every 10 minutes. XP all-time, PvP, and raid
// every 15. Favor every 5 minutes, and the function itself waits 30 minutes
// between rebuilds while no Favor cycle is active.
exports.refreshXpPeriodBoards = onSchedule({
    schedule: 'every 10 minutes',
    timeZone: 'UTC',
    timeoutSeconds: 120
}, async () => {
    try {
        const results = await boardSnapshots.refreshMany(db, ['xpWeek', 'xpMonth'], Date.now(), {});
        console.log('[lb snap]', JSON.stringify(results.map(function (r) {
            return { docId: r.docId, skipped: r.skipped, reason: r.reason, rows: r.rows || 0 };
        })));
    } catch (e) {
        console.error('[lb snap] week/month failed:', e && e.message);
    }
});

exports.refreshXpAllPvpRaidBoards = onSchedule({
    schedule: 'every 15 minutes',
    timeZone: 'UTC',
    timeoutSeconds: 180
}, async () => {
    try {
        const results = await boardSnapshots.refreshMany(db, ['xpAll', 'pvp', 'raid'], Date.now(), {});
        console.log('[lb snap]', JSON.stringify(results.map(function (r) {
            return { docId: r.docId, skipped: r.skipped, reason: r.reason, rows: r.rows || 0 };
        })));
        // Top 10 / 25 / 50 tags follow the all-time XP snapshot, after a rebuild only.
        const xpAll = results.find(function (r) { return r.docId === 'lb_xp_alltime' && !r.skipped && r.doc; });
        if (xpAll) {
            try {
                const tagRun = await profileTags.applyRankTags(db, admin, xpAll.doc.rows);
                console.log('[rank tags]', JSON.stringify(tagRun));
            } catch (tagErr) {
                console.error('[rank tags] failed:', tagErr && tagErr.message);
            }
        }
    } catch (e) {
        console.error('[lb snap] all/pvp/raid failed:', e && e.message);
    }
});

exports.refreshFavorHashersBoard = onSchedule({
    schedule: 'every 5 minutes',
    timeZone: 'UTC',
    timeoutSeconds: 120
}, async () => {
    try {
        const results = await boardSnapshots.refreshMany(db, ['favor'], Date.now(), {});
        console.log('[lb snap]', JSON.stringify(results.map(function (r) {
            return { docId: r.docId, skipped: r.skipped, reason: r.reason, rows: r.rows || 0 };
        })));
    } catch (e) {
        console.error('[lb snap] favor failed:', e && e.message);
    }
});

// Sats vs Bits. The tally doc is created inside the transaction. Clients cannot.
exports.pollVote = functionsV1.https.onCall(createSvbVote({
    admin: admin,
    db: db,
    HttpsError: functionsV1.https.HttpsError,
}));

// ---- PVP Answer Submission (server records the choice; pvpResolveRound grades it) ----
// Guest = no session, or an anonymous session with no real sign-in method
// linked (guestPolicy). Username-only accounts are guests. Nostr and
// Lightning (custom token) sign-ins are logged in.
function isAnonymousAuth(context) {
    return guestPolicy.isGuestContext(context);
}

// Charge one rate window inside a transaction. All reads must come first, so
// the caller passes the snapshot it already read.
function pvpTxCharge(tx, ref, snap, maxCount, windowMs, nowMs, message) {
    const planned = pvpFlow.planRateWindow(snap && snap.exists ? snap.data() : null, nowMs, maxCount, windowMs);
    if (!planned.ok) {
        throw new functionsV1.https.HttpsError('resource-exhausted', message || 'Too many PvP matches right now. Try again later.');
    }
    tx.set(ref, { windowStartMs: planned.windowStartMs, count: planned.count });
}

async function pvpRateLimit(uid, bucket, maxCount, windowMs) {
    if (!uid || typeof uid !== 'string') {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid player');
    }
    const ref = db.collection('rate_limits').doc('pvp_' + bucket + '_' + uid);
    await db.runTransaction(async (tx) => {
        const doc = await tx.get(ref);
        const planned = pvpFlow.planRateWindow(doc.exists ? doc.data() : null, Date.now(), maxCount, windowMs);
        if (!planned.ok) {
            throw new functionsV1.https.HttpsError('resource-exhausted', 'Too many PvP requests');
        }
        tx.set(ref, { windowStartMs: planned.windowStartMs, count: planned.count });
    });
}

exports.pvpSubmitAnswer = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const uid = context.auth.uid;
    const answerNow = Date.now();
    await pvpRateLimit(uid, 'answer', pvpFlow.PVP_ANSWER_PER_MIN, 60000);
    // Guests also have a per-network cap (hashed IP when the request has one).
    if (isAnonymousAuth(context)) {
        const answerIp = faucetGuard.clientIpFromRequest(context && context.rawRequest);
        if (answerIp) {
            try {
                const { networkRateDocId } = require('./src/rateLimitSalt');
                const minRef = db.collection('rate_limits').doc(await networkRateDocId(db, 'pvp_anon_ans_min_', answerIp, answerNow));
                const hourRef = db.collection('rate_limits').doc(await networkRateDocId(db, 'pvp_anon_ans_hour_', answerIp, answerNow));
                await db.runTransaction(async (tx) => {
                    const minSnap = await tx.get(minRef);
                    const hourSnap = await tx.get(hourRef);
                    pvpTxCharge(tx, minRef, minSnap, pvpFlow.PVP_ANON_ANSWER_NETWORK_PER_MIN, 60000, answerNow, 'Too many PvP requests');
                    pvpTxCharge(tx, hourRef, hourSnap, pvpFlow.PVP_ANON_ANSWER_NETWORK_PER_HOUR, pvpFlow.PVP_MATCH_HOUR_MS, answerNow, 'Too many PvP requests');
                });
            } catch (e) {
                if (e && e.code === 'resource-exhausted') throw e;
                // No salt or no IP hash: the per-uid cap still applies. Never log the IP.
                console.warn('[pvp] answer network bucket skipped: ' + String((e && e.code) || 'error'));
            }
        }
    }

    const { matchId, questionIndex, answerIndex } = data || {};
    if (!matchId || typeof questionIndex !== 'number' || typeof answerIndex !== 'number') {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Missing matchId, questionIndex, or answerIndex');
    }
    if (!Number.isInteger(questionIndex) || !Number.isInteger(answerIndex)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid question or answer index');
    }
    if (questionIndex < 0 || questionIndex > 4 || answerIndex < -1 || answerIndex > 5) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid question or answer index');
    }

    const matchRef = db.collection('pvp_matches').doc(String(matchId));
    const result = await db.runTransaction(async (tx) => {
        const matchDoc = await tx.get(matchRef);
        const keyDoc = await tx.get(db.collection('pvp_answer_keys').doc(String(matchId)));
        if (!matchDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Match not found');
        const match = matchDoc.data();
        if (match.status !== 'active') throw new functionsV1.https.HttpsError('failed-precondition', 'Match not active');
        if (match.currentQ !== questionIndex) throw new functionsV1.https.HttpsError('failed-precondition', 'Wrong question index');

        const myKey = pvpFlow.playerKeyForUid(keyDoc.exists ? keyDoc.data().playerUids : null, uid);
        if (!myKey) throw new functionsV1.https.HttpsError('permission-denied', 'Not a player in this match');

        const myAnswers = (match[myKey].answers || []).slice();
        if (myAnswers.length > questionIndex) return { alreadyAnswered: true };
        if (myAnswers.length !== questionIndex) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'Answer the current question first');
        }

        // selected only. correct/won are written by pvpResolveRound from the answer key.
        myAnswers.push({
            selected: answerIndex,
            answeredAt: new Date().toISOString()
        });
        const update = {};
        update[myKey + '.answers'] = myAnswers;
        tx.update(matchRef, update);
        return { success: true, alreadyAnswered: false };
    });
    return result;
});

// Opponent went quiet. The caller must already have answered, and the question
// must have been open for at least 15s (questionStartedAt is a server timestamp).
exports.pvpTimeoutOpponent = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const uid = context.auth.uid;
    await pvpRateLimit(uid, 'timeout', 10, 60000);
    const matchId = data && data.matchId;
    if (!matchId || typeof matchId !== 'string') {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Missing matchId');
    }
    const matchRef = db.collection('pvp_matches').doc(matchId);
    return db.runTransaction(async (tx) => {
        const matchDoc = await tx.get(matchRef);
        const keyDoc = await tx.get(db.collection('pvp_answer_keys').doc(matchId));
        if (!matchDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Match not found');
        const match = matchDoc.data();
        if (match.status !== 'active') throw new functionsV1.https.HttpsError('failed-precondition', 'Match not active');
        const myKey = pvpFlow.playerKeyForUid(keyDoc.exists ? keyDoc.data().playerUids : null, uid);
        if (!myKey) throw new functionsV1.https.HttpsError('permission-denied', 'Not a player in this match');
        const oppKey = myKey === 'player1' ? 'player2' : 'player1';
        const q = match.currentQ || 0;
        const myAnswers = (match[myKey] && match[myKey].answers) || [];
        const oppAnswers = ((match[oppKey] && match[oppKey].answers) || []).slice();
        if (myAnswers.length <= q) throw new functionsV1.https.HttpsError('failed-precondition', 'Answer first');
        if (oppAnswers.length > q) return { alreadyAnswered: true };
        const started = pvpFlow.lastSeenMs(match.questionStartedAt);
        if (!started || (Date.now() - started) < 15000) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'Too early to time out');
        }
        oppAnswers.push({ selected: -1, answeredAt: new Date().toISOString() });
        const update = {};
        update[oppKey + '.answers'] = oppAnswers;
        tx.update(matchRef, update);
        return { success: true };
    });
});



// ---- Daily Spin (server-side validation + reward) ----
exports.dailySpin = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (await guestGate.isGuestCaller(admin, context)) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot spin');
    }

    const uid = context.auth.uid;
    const today = new Date().toISOString().split('T')[0];
    const userRef = db.collection('users').doc(uid);

    // Spin outcomes with weights (server-determined)
    const outcomes = [
        { label: '🎫 1 Ticket',     pts: 0,  tickets: 1,  freezes: 0, closet: false, rare: false, weight: 25 },
        { label: '🎫 2 Tickets',    pts: 0,  tickets: 2,  freezes: 0, closet: false, rare: false, weight: 22 },
        { label: '⭐ 10 pts',        pts: 10, tickets: 0,  freezes: 0, closet: false, rare: false, weight: 18 },
        { label: '🎫 3 Tickets',    pts: 0,  tickets: 3,  freezes: 0, closet: false, rare: false, weight: 12 },
        { label: '⭐ 25 pts',        pts: 25, tickets: 0,  freezes: 0, closet: false, rare: false, weight: 8 },
        { label: '👔 Closet!',       pts: 0,  tickets: 0,  freezes: 0, closet: true,  rare: false, weight: 5 },
        { label: '🧊 Freeze!',       pts: 0,  tickets: 0,  freezes: 1, closet: false, rare: false, weight: 4 },
        { label: '⭐ 50 pts',        pts: 50, tickets: 0,  freezes: 0, closet: false, rare: false, weight: 3 },
        { label: '🎫 5 Tickets',    pts: 0,  tickets: 5,  freezes: 0, closet: false, rare: false, weight: 1.5 },
        { label: '💎 RARE!',         pts: 0,  tickets: 0,  freezes: 0, closet: false, rare: true,  weight: 1.5 },
    ];

    // Rare drop sub-table
    const rareOutcomes = [
        { label: '🎫 10 Tickets',       tickets: 10,   weight: 1000 },
        { label: '🎫 25 Tickets',       tickets: 25,   weight: 500 },
        { label: '🎫 50 Tickets',       tickets: 50,   weight: 100 },
        { label: '🎫 100 Tickets!',     tickets: 100,  weight: 50 },
        { label: '🎫 500 Tickets!!',    tickets: 500,  weight: 10 },
        { label: '🎫💎 1,000 Tickets!!!', tickets: 1000, weight: 3 },
    ];

    function weightedRandom(table) {
        const totalWeight = table.reduce((s, o) => s + o.weight, 0);
        let roll = Math.random() * totalWeight;
        for (const item of table) {
            roll -= item.weight;
            if (roll <= 0) return item;
        }
        return table[0];
    }

    const result = await db.runTransaction(async (tx) => {
        const spinDay = getOffsetDateKey();
        const dailyRef = userRef.collection('daily_points').doc(spinDay);
        const ledgerRef = db.collection('faucet_ledger').doc(uid);
        const userDoc = await tx.get(userRef);
        const dailyDoc = await tx.get(dailyRef);
        const ledgerDoc = await tx.get(ledgerRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');

        const userData = userDoc.data();
        // Allow if server granted a bonus spin (flag set atomically by useBonusSpin CF)
        const isBonusSpin = !!userData.bonusSpinGranted;
        if (userData.lastSpinDate === today && !isBonusSpin) {
            throw new functionsV1.https.HttpsError('already-exists', 'Already spun today');
        }

        // BIP Breakthrough: only counted daily spins (not bonus) advance the NY-day streak.
        const spinNow = Date.now();
        let breakthroughPlan = null;
        if (!isBonusSpin) {
            breakthroughPlan = bipBreakthrough.planStreak(userData, spinNow);
        }

        // Server determines reward
        let reward = weightedRandom(outcomes);
        // Day-7 BIP Breakthrough: guaranteed top-tier (rare) prize on this spin.
        if (breakthroughPlan && breakthroughPlan.completes) {
            const rareOutcome = outcomes.find(function (o) { return o.rare; }) || outcomes[outcomes.length - 1];
            reward = rareOutcome;
        }
        let rewardIndex = outcomes.indexOf(reward);
        let totalPts = reward.pts;
        let totalTickets = reward.tickets;
        let totalFreezes = reward.freezes;
        let rareLabel = null;

        // Handle rare drop
        if (reward.rare) {
            const rareDrop = weightedRandom(rareOutcomes);
            totalTickets = rareDrop.tickets;
            rareLabel = rareDrop.label;
        }

        // Handle closet (award 25 pts as bonus if all items owned - client handles item logic)
        if (reward.closet) {
            totalPts = 25; // Closet item selection handled client-side from server response
        }
        // Tickets and freezes are not doubled. The closet reward's 25 XP is,
        // with every other XP amount: the base is doubled once, then the
        // 500 / 900 / 1,000 taper runs on that amount.
        const spinLedger = ledgerDoc.exists ? (ledgerDoc.data() || {}) : {};
        const spinBlocked = !!(userData.ban_reason) || userData.banned === true || userData.satsDisabled === true || spinLedger.banned === true;
        const spinUsed = dailyDoc.exists ? (Number((dailyDoc.data() || {}).total) || 0) : 0;
        const spinPlan = planXpGrant({
            base: spinBlocked ? 0 : totalPts,
            user: userData,
            now: Date.now(),
            dailyUsed: spinUsed,
        });
        const spinDoubled = spinPlan.doubled === true;
        totalPts = spinPlan.awarded;

        // Atomic update
        const update = {};
        // Only stamp lastSpinDate for the regular daily spin — bonus spins must NOT
        // consume the user's daily spin slot.
        if (!isBonusSpin) {
            update.lastSpinDate = today;
            update.spinDays = admin.firestore.FieldValue.increment(1);
            const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
            update.spinStreak = userData.lastSpinDate === yesterday
                ? admin.firestore.FieldValue.increment(1)
                : 1;
            if (breakthroughPlan && breakthroughPlan.update) {
                Object.assign(update, breakthroughPlan.update);
            }
            if (breakthroughPlan && breakthroughPlan.completes && breakthroughPlan.bip) {
                Object.assign(update, bipBreakthrough.claimFields(
                    breakthroughPlan.bip,
                    spinNow,
                    admin.firestore.FieldValue
                ));
            }
        }
        // Clear the one-time bonus spin flag if it was set
        if (isBonusSpin) update.bonusSpinGranted = admin.firestore.FieldValue.delete();
        if (totalPts > 0) update.points = admin.firestore.FieldValue.increment(totalPts);
        if (totalTickets > 0) update.orangeTickets = admin.firestore.FieldValue.increment(totalTickets);
        if (totalFreezes > 0) update.streakFreezes = admin.firestore.FieldValue.increment(totalFreezes);
        if (reward.rare) update.spinHitRare = true;
        if (reward.closet) update.spinClosetAwards = admin.firestore.FieldValue.increment(1);
        const spinRankPrev = await rewardNotify.readRankPrev(tx, db, uid, userData.points || 0, totalPts);
        tx.update(userRef, update);
        if (totalPts > 0) {
            tx.set(dailyRef, {
                total: spinPlan.dailyXp,
                lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
        }
        try {
            const spinGains = reward.closet ? ['👔 a closet drop'] : [];
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: isBonusSpin ? ('spin_bonus_' + Date.now()) : ('spin_' + today),
                xp: totalPts,
                tickets: totalTickets,
                freezes: totalFreezes,
                gains: spinGains,
                sourceLabel: isBonusSpin ? 'a bonus spin' : 'the daily spin',
                icon: '🎡',
                pointsBefore: userData.points || 0,
                pointsDelta: totalPts,
                prevById: spinRankPrev,
            }));
        } catch (notifyErr) {
            console.warn('[SPIN] reward notify skipped:', notifyErr && notifyErr.message);
        }

        // Increment global spin counter
        const statsRef = db.collection('stats').doc('global');
        tx.set(statsRef, { spins: admin.firestore.FieldValue.increment(1) }, { merge: true });

        const breakthroughPayload = (breakthroughPlan && breakthroughPlan.completes && breakthroughPlan.bip)
            ? {
                unlocked: true,
                weekKey: breakthroughPlan.weekKey,
                streak: breakthroughPlan.streak,
                titleId: bipBreakthrough.TITLE_ID,
                coreContributorUntil: spinNow + bipBreakthrough.TITLE_DAYS_MS,
                badgeId: bipBreakthrough.badgeIdForBip(breakthroughPlan.bip),
                bip: {
                    id: breakthroughPlan.bip.id,
                    number: breakthroughPlan.bip.number,
                    short: breakthroughPlan.bip.short,
                    title: breakthroughPlan.bip.title,
                    plain: breakthroughPlan.bip.plain,
                },
                headline: 'You merged BIP-' + breakthroughPlan.bip.number + '!',
                shareTitle: 'I merged BIP-' + breakthroughPlan.bip.number + ' (' + breakthroughPlan.bip.short + ') on Bitcoin Quest',
            }
            : (breakthroughPlan ? {
                unlocked: false,
                weekKey: breakthroughPlan.weekKey,
                streak: breakthroughPlan.streak,
                target: bipBreakthrough.STREAK_TARGET,
                bip: breakthroughPlan.bip ? {
                    id: breakthroughPlan.bip.id,
                    number: breakthroughPlan.bip.number,
                    short: breakthroughPlan.bip.short,
                    title: breakthroughPlan.bip.title,
                    plain: breakthroughPlan.bip.plain,
                } : null,
            } : null);

        return {
            rewardIndex,
            label: reward.label,
            pts: totalPts,
            tickets: totalTickets,
            freezes: totalFreezes,
            closet: reward.closet,
            rare: reward.rare,
            rareLabel,
            doubled: spinDoubled,
            doubleXpUntil: doubleXp.untilMillis(userData) || 0,
            countedDay: !isBonusSpin,
            breakthrough: breakthroughPayload,
            forcedTopTier: !!(breakthroughPlan && breakthroughPlan.completes),
        };
    });

    try {
        const spinIds = result.countedDay ? familyFor('spinDays').concat(familyFor('spinStreak')) : [];
        if (result.rare) spinIds.push.apply(spinIds, familyFor('spinHitRare'));
        if (result.closet) spinIds.push.apply(spinIds, familyFor('spinClosetAwards'));
        if (result.tickets > 0) spinIds.push.apply(spinIds, familyFor('orangeTickets'));
        await grantFamily(db, admin, uid, spinIds);
        if (result.countedDay) {
            await require('./src/comboActivity').noteComboZone(db, admin, uid, 'spin', getOffsetDateKey());
        }
    } catch (spinBadgeErr) { console.warn('[SPIN] badges', spinBadgeErr && spinBadgeErr.message); }

    if (result && result.breakthrough && result.breakthrough.unlocked && result.breakthrough.badgeId) {
        const bipBadgeId = result.breakthrough.badgeId;
        try {
            await awardBadge(db, admin, uid, bipBadgeId, {
                verified: true,
                source: 'bip_breakthrough',
            });
        } catch (bipBadgeErr) {
            console.warn('[SPIN] bip badge', bipBadgeErr && bipBadgeErr.message);
        }
        // BIP badges live in users.bipBadges (claimFields). awardBadge also
        // hooks maybeGrantForBadge, but call it here too so BIP Season 1
        // still advances if the badge_awards write fails or skips collections.
        try {
            await require('./src/collectionBonus').maybeGrantForBadge(db, admin, uid, bipBadgeId);
        } catch (bipColErr) {
            console.warn('[SPIN] bip collection', bipColErr && bipColErr.message);
        }
    }

    return { success: true, reward: result };
});

// ---- Update PVP Stats (server-side) ----
// updatePvpStats and incrementUserStat REMOVED - exploitable without verification.
// PVP stats and points are settled once in settlePvpMatch when a match ends.
// Forum/market stats are display-only (not gated or redeemable).

// ── PVP Store Answer Key ──
// pvpCreateMatch writes the key. Clients cannot overwrite a slot (that was a
// mid-match cheat: change the correct index after seeing the question).
exports.pvpStoreAnswerKey = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const { matchId, keys, keyIndex } = data || {};
    if (typeof keyIndex === 'number') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Answer keys are server-owned');
    }
    await pvpRateLimit(context.auth.uid, 'key', 6, 60000);
    // keys: array of correct-answer integers
    // keyIndex: when set, this is a reroll — update one specific slot rather than the full array
    if (!matchId || !Array.isArray(keys) || keys.length < 1 || keys.length > 10) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid matchId or keys');
    }
    // Validate keys are all valid integers (0-3)
    for (const k of keys) {
        if (typeof k !== 'number' || k < 0 || k > 3 || !Number.isInteger(k)) {
            throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid key value');
        }
    }
    const uid = context.auth.uid;
    const keyRef = db.collection('pvp_answer_keys').doc(matchId);
    const existing = await keyRef.get();
    // Keys and player uids are written by pvpCreateMatch. Clients cannot plant either.
    if (!existing.exists) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Answer keys are server-owned');
    }
    const mine = pvpFlow.playerKeyForUid(existing.data().playerUids, uid);
    if (!mine) throw new functionsV1.https.HttpsError('permission-denied', 'Not a player in this match');
    return { success: true, alreadySet: true };
});

function pvpSafePic(url) {
    return pvpFlow.pvpPicAllowed(url);
}

// ── PVP Match Creation (server-side, hides answer keys) ──
exports.pvpCreateMatch = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    await pvpRateLimit(context.auth.uid, 'create', pvpFlow.PVP_CREATE_BURST, pvpFlow.PVP_CREATE_BURST_MS);
    // Guest status is decided here, once, and stamped on the match. Settle
    // never re-reads it from Auth.
    const callerGuest = isAnonymousAuth(context);

    // [SECURITY FIX] Caller is always player2 (the matchmaker who found an opponent).
    // Pin player2.uid to context.auth.uid — never trust client-supplied uid.
    // player1 identity is pulled from the lobby doc (server-authoritative), not from
    // client-supplied player1 object, preventing player impersonation + rigged matches.
    const callerUid = context.auth.uid;

    // [SECURITY FIX] Questions and the answer key are chosen by the server from
    // its own bank. Any client-supplied `questions` (and `correct` indexes) are
    // ignored, so a match creator cannot plant questions or mark the key.
    const { lobbyDocId, player2 } = data || {};
    if (!lobbyDocId || !player2) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Missing required fields');
    }
    if (typeof lobbyDocId !== 'string' || lobbyDocId.length < 4 || lobbyDocId.length > 128) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid lobby');
    }

    const shuffled = require('./src/pvpQuestions').pickQuestions(5);
    if (!shuffled.length) {
        throw new functionsV1.https.HttpsError('unavailable', 'No PvP questions available');
    }
    const answerKeys = shuffled.map((q, i) => {
        const row = { questionIndex: i, correct: q.correct };
        if (q.explain) row.explain = q.explain;
        return row;
    });
    const clientQuestions = shuffled.map(q => ({ q: q.q, options: q.options }));

    // Use a transaction to atomically claim the lobby doc and create the match.
    // This prevents the race condition where both players try to create a match
    // against each other simultaneously.
    const lobbyRef = db.collection('pvp_lobby').doc(lobbyDocId);
    const lobbyPreview = await lobbyRef.get();
    if (!lobbyPreview.exists) {
        throw new functionsV1.https.HttpsError('not-found', 'Lobby entry not found');
    }
    const previewUid = (lobbyPreview.data() && lobbyPreview.data().uid) || '';
    if (!previewUid || typeof previewUid !== 'string') {
        throw new functionsV1.https.HttpsError('internal', 'Lobby doc missing uid');
    }
    // Auth lookups cannot run inside a transaction, so player1's guest bit is
    // read here and the transaction checks the lobby still belongs to them.
    const p1Guest = previewUid === callerUid ? true : (await pvpAccountFlags(previewUid)).anonymous;
    const guestStamp = pvpFlow.planGuestStamp(p1Guest, callerGuest);
    const createNow = Date.now();
    let networkRef = null;
    const createIp = faucetGuard.clientIpFromRequest(context && context.rawRequest);
    // Any guest match (either side) charges the caller's network bucket.
    if (guestStamp.guestMatch && createIp) {
        try {
            const { networkRateDocId } = require('./src/rateLimitSalt');
            networkRef = db.collection('rate_limits').doc(await networkRateDocId(db, 'pvp_anon_net_', createIp, createNow));
        } catch (e) {
            networkRef = null;
            // Never log the IP. Only the error code, so a missing salt is visible.
            console.warn('[pvp] create network bucket skipped: ' + String((e && e.code) || 'error'));
        }
    }
    const charges = pvpFlow.planMatchCharges({ p1Guest: p1Guest, p2Guest: callerGuest, hasNetwork: !!networkRef });
    const hourBucket = Math.floor(createNow / pvpFlow.PVP_MATCH_HOUR_MS);
    function chargeRef(c) {
        if (c.who === 'player1') return db.collection('rate_limits').doc('pvp_match_hour_' + previewUid);
        if (c.who === 'player2') return db.collection('rate_limits').doc('pvp_match_hour_' + callerUid);
        if (c.who === 'global') return db.collection('rate_limits').doc('pvp_anon_global_' + hourBucket);
        return networkRef;
    }
    const matchRef = db.collection('pvp_matches').doc(); // pre-generate ID
    let challengedUid = '';
    let challengerName = 'A Bitcoiner';
    let opponentName = 'Opponent';

    await db.runTransaction(async (tx) => {
        const lobbySnap = await tx.get(lobbyRef);
        if (!lobbySnap.exists) {
            throw new functionsV1.https.HttpsError('not-found', 'Lobby entry not found');
        }
        const lobbyData = lobbySnap.data();
        if (lobbyData.uid !== previewUid) {
            throw new functionsV1.https.HttpsError('aborted', 'Lobby changed. Try again.');
        }
        if (lobbyData.status !== 'waiting') {
            throw new functionsV1.https.HttpsError('already-exists', 'Opponent already matched');
        }

        // [SECURITY FIX] Pull player1 identity from the lobby doc (server-authoritative).
        // The lobby doc was written by player1 with their own uid (rules enforce uid==docId),
        // so this is tamper-proof. Client-supplied player1 object is ignored entirely.
        const p1Uid = lobbyData.uid;
        if (!p1Uid) {
            throw new functionsV1.https.HttpsError('internal', 'Lobby doc missing uid');
        }
        // Caller (player2) must not be the same person as player1
        if (p1Uid === callerUid) {
            throw new functionsV1.https.HttpsError('permission-denied', 'Cannot match against yourself');
        }
        // M5: one live match per pair. player1 can re-create a waiting lobby
        // while their match is still running, so the lobby status alone is not
        // enough. Refuse (never open a second match) while the pair's latest
        // match is still live.
        const pairLock = await pvpPairLock.readPairLock(tx, db, p1Uid, callerUid, createNow);
        if (pairLock.liveMatchId) {
            throw new functionsV1.https.HttpsError('already-exists', 'Already in a match with this player');
        }
        const p1User = await tx.get(db.collection('users').doc(p1Uid));
        const p2User = await tx.get(db.collection('users').doc(callerUid));
        const chargeRefs = charges.map(chargeRef);
        const chargeSnaps = [];
        for (let ci = 0; ci < chargeRefs.length; ci++) chargeSnaps.push(await tx.get(chargeRefs[ci]));
        // All reads are done. Charge the hourly caps inside the claim, so a
        // refused match charges nobody. A guest match never spends a waiting
        // signed-in player1's cap; the caller is always charged.
        for (let ci = 0; ci < chargeRefs.length; ci++) {
            pvpTxCharge(tx, chargeRefs[ci], chargeSnaps[ci], charges[ci].max, pvpFlow.PVP_MATCH_HOUR_MS, createNow);
        }
        // A name from the lobby or the client (guests with no username) goes
        // through the reserved / staff-name check.
        const p1Username = p1User.exists ? p1User.data().username : '';
        const p2Username = p2User.exists ? p2User.data().username : '';
        // users.username is server-set (setUsername checks reserved names), so
        // it is used as is, even for a username-only guest.
        const p1Name = p1Username ? pvpFlow.safeDisplayName(p1Username) : pvpFlow.guestBattleName(lobbyData.name);
        const p2Name = p2Username ? pvpFlow.safeDisplayName(p2Username) : pvpFlow.guestBattleName(player2 && player2.name);
        const p2Pic = pvpSafePic(player2 && player2.profilePic);
        challengedUid = p1Uid;
        challengerName = p2Name;
        opponentName = p1Name;

        // Create the match document
        tx.set(matchRef, {
            player1: {
                uid: p1Uid,
                name: p1Name,
                profilePic: pvpSafePic(lobbyData.profilePic),
                guest: guestStamp.player1,
                score: 0, correct: 0, answers: []
            },
            player2: {
                // uid pinned to verified caller — never from client payload
                uid: callerUid,
                name: p2Name,
                profilePic: p2Pic,
                guest: guestStamp.player2,
                score: 0, correct: 0, answers: []
            },
            guestMatch: guestStamp.guestMatch,
            questions: clientQuestions,
            currentQ: 0,
            status: 'countdown',
            questionWinner: null,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            questionStartedAt: null
        });

        // Store answer keys in server-only collection
        tx.set(db.collection('pvp_answer_keys').doc(matchRef.id), {
            keys: answerKeys,
            playerUids: { player1: p1Uid, player2: callerUid },
            player1Name: p1Name,
            player2Name: p2Name,
            guestStamp: guestStamp,
            createdAt: admin.firestore.FieldValue.serverTimestamp()
        });

        pvpPairLock.writePairLock(tx, pairLock.ref, matchRef.id, createNow);

        // Atomically mark lobby as matched
        tx.update(lobbyRef, {
            status: 'matched',
            matchId: matchRef.id,
            opponentName: p2Name,
            opponentUid: callerUid,
            opponentProfilePic: p2Pic
        });
    });

    if (challengedUid) {
        try {
            await sendUserPush(challengedUid, 'pvp', {
                title: 'PvP challenge',
                body: challengerName + ' is ready in the lobby.',
                url: 'https://bitcoineducation.quest/#pvp'
            });
        } catch (e) { console.warn('[pvpCreateMatch] push failed', e.message); }
    }

    // opponentName is the server-checked player1 name, so the countdown
    // screen never shows the raw lobby name.
    return { matchId: matchRef.id, guestMatch: guestStamp.guestMatch, opponentName: opponentName };
});

// ── Scholar Exam: Server-Side Grading ──
// The question bank and the correct option ids stay in scholar_exam_keys.
// The client receives question text and opaque option ids only.
// The bank is read on the first start or grade from functions/private-bank,
// then cached. It is not in the repo. A missing or invalid file fails these
// two calls closed. Other functions in this file do not read it.
const scholarBank = require('./src/scholarBank');

function scholarBankOrThrow() {
    if (!scholarBank.ready()) {
        console.error('[SCHOLAR] exam bank unavailable');
        throw new functionsV1.https.HttpsError('failed-precondition', 'Exam temporarily unavailable');
    }
}

exports.startScholarExam = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    scholarBankOrThrow();
    if (!context.auth.token || !context.auth.token.firebase || context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot take exams');
    }

    const type = data && data.type;
    if (type !== 'properties' && type !== 'technical') {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid exam type');
    }

    const uid = context.auth.uid;
    const attemptLib = require('./src/scholarAttempt');
    const now = Date.now();
    const today = attemptLib.utcDay(now);
    const keyPrefix = type === 'technical' ? 'tech' : 'prop';
    const slotField = 'examSlotId_' + keyPrefix;
    const userRef = db.collection('users').doc(uid);

    return db.runTransaction(async (tx) => {
        const userDoc = await tx.get(userRef);
        const userData = userDoc.exists ? (userDoc.data() || {}) : {};
        const priorPassedSnap = await tx.get(db.collection('scholar_exam_keys').where('uid', '==', uid));
        const alreadyPassed = !!require('./src/scholarExam').passedExam(priorPassedSnap, type, null);
        if (alreadyPassed) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'You already passed this certification.');
        }

        const slotId = typeof userData[slotField] === 'string' ? userData[slotField] : '';
        let slotSnap = null;
        if (slotId) slotSnap = await tx.get(db.collection('scholar_exam_keys').doc(slotId));
        if (slotSnap && slotSnap.exists) {
            const open = slotSnap.data() || {};
            const stillOpen = open.uid === uid && open.type === type && open.graded !== true && !attemptLib.expired(open.startedAtMs, now);
            if (stillOpen) {
                return {
                    examId: slotSnap.id,
                    resumed: true,
                    startedAtMs: open.startedAtMs,
                    questions: Array.isArray(open.questions) ? open.questions : [],
                };
            }
        }

        const lastAttempt = userData['lastExamAttempt_' + keyPrefix];
        if (lastAttempt === today) {
            throw new functionsV1.https.HttpsError('resource-exhausted', attemptLib.EXAM_DAILY_MESSAGE);
        }

        const drawn = attemptLib.drawExam(type);
        const examId = attemptLib.newExamId();
        const examRef = db.collection('scholar_exam_keys').doc(examId);
        tx.set(examRef, {
            uid: uid,
            type: type,
            questions: drawn.questions,
            served: drawn.served,
            startedAtMs: now,
            attemptDay: today,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            graded: false,
        });
        const userUpdate = {};
        userUpdate[slotField] = examId;
        userUpdate['lastExamAttempt_' + keyPrefix] = today;
        tx.set(userRef, userUpdate, { merge: true });
        return {
            examId: examId,
            resumed: false,
            startedAtMs: now,
            questions: drawn.questions,
        };
    });
});

exports.gradeScholarExam = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    scholarBankOrThrow();

    const examId = data && data.examId;
    const answers = data && data.answers;
    const attemptLib = require('./src/scholarAttempt');
    if (!examId || typeof examId !== 'string' || !attemptLib.examIdOk(examId) || !answers || !Array.isArray(answers)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Missing examId or answers');
    }
    if (answers.length !== 25) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Must have exactly 25 answers');
    }

    const uid = context.auth.uid;
    const certLib = require('./src/scholarCert');
    const now = Date.now();
    const examRef = db.collection('scholar_exam_keys').doc(examId);

    const result = await db.runTransaction(async (tx) => {
        const examDoc = await tx.get(examRef);
        if (!examDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Exam not found');

        const exam = examDoc.data();
        if (exam.uid !== uid) throw new functionsV1.https.HttpsError('permission-denied', 'Not your exam');
        if (exam.graded) throw new functionsV1.https.HttpsError('already-exists', 'Exam already graded');

        const type = exam.type;
        const keyPrefix = type === 'technical' ? 'tech' : 'prop';
        const today = new Date().toISOString().split('T')[0];
        const certType = certLib.certTypeForExam(type);

        // Read user doc for the daily cooldown. The pass guard is a
        // scholar_exam_keys row. The client cannot write or delete those.
        // gradeScholarExam is the only writer of certPassed_*, certPassedAt_*,
        // and lastExamAttempt_*.
        const userRef = db.collection('users').doc(uid);
        const certBonus = require('./src/certBonus');
        const bonusMarkerRef = certBonus.markerRef(userRef, type);
        const bonusLedgerRef = certBonus.ledgerRef(userRef, type);
        const ledgerRef = db.collection('faucet_ledger').doc(uid);
        const certIndexRef = db.collection('cert_by_user').doc(certLib.indexId(uid, certType));
        const userDoc = await tx.get(userRef);
        const ledgerDoc = await tx.get(ledgerRef);
        const bonusMarkerSnap = await tx.get(bonusMarkerRef);
        const bonusLedgerSnap = await tx.get(bonusLedgerRef);
        const userData = userDoc.exists ? userDoc.data() : {};
        const priorPassedSnap = await tx.get(db.collection('scholar_exam_keys').where('uid', '==', uid));
        const certIndexSnap = await tx.get(certIndexRef);
        let existingCertSnap = null;
        const existingCertId = certIndexSnap.exists ? ((certIndexSnap.data() || {}).certId || '') : '';
        if (existingCertId) existingCertSnap = await tx.get(db.collection('certs').doc(existingCertId));
        const alreadyPassed = !!require('./src/scholarExam').passedExam(priorPassedSnap, type, examId);
        const lastAttempt = userData['lastExamAttempt_' + keyPrefix];

        // A passed exam record means no more XP for this cert type, even if
        // the profile flags were cleared.
        if (alreadyPassed) {
            tx.update(examRef, {
                graded: true,
                score: 0,
                passed: false,
                blocked: 'already_certified',
                gradedAt: admin.firestore.FieldValue.serverTimestamp()
            });
            if (userDoc.exists) {
                const repair = {};
                repair['lastExamAttempt_' + keyPrefix] = today;
                repair['certPassed_' + keyPrefix] = true;
                if (!userData['certPassedAt_' + keyPrefix]) {
                    repair['certPassedAt_' + keyPrefix] = admin.firestore.FieldValue.serverTimestamp();
                }
                tx.update(userRef, repair);
            }
            return { score: 0, passed: false, type: type, pointsAwarded: 0, blocked: 'already_certified', already: true };
        }

        if (attemptLib.missingStart(exam.startedAtMs)) {
            throw new functionsV1.https.HttpsError('deadline-exceeded', attemptLib.EXAM_EXPIRED_OPEN_MESSAGE);
        }
        if (attemptLib.tooFast(exam.startedAtMs, now)) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'Submit the exam after one minute.');
        }
        if (attemptLib.expired(exam.startedAtMs, now)) {
            throw new functionsV1.https.HttpsError('deadline-exceeded', 'This attempt has expired.');
        }

        const slotId = userData['examSlotId_' + keyPrefix];
        if (!slotId || slotId !== examId) {
            throw new functionsV1.https.HttpsError('resource-exhausted', attemptLib.EXAM_DAILY_MESSAGE);
        }

        const graded = attemptLib.gradeByOptionId(exam.served, answers);
        if (!graded.ok) {
            const reason = graded.reason === 'duplicate'
                ? 'Each question can be answered once.'
                : 'That question was not part of this attempt.';
            throw new functionsV1.https.HttpsError('invalid-argument', reason);
        }
        const score = graded.score;
        const passed = score >= 20;
        const scholarLedger = ledgerDoc.exists ? (ledgerDoc.data() || {}) : {};
        const scholarBlocked = !!(userData.ban_reason) || userData.banned === true || userData.satsDisabled === true || scholarLedger.banned === true;
        // 2,100 is paid in full and is not added to the day's capped total.
        // The marker and the cert_bonus ledger row make a second credit a no-op.
        const scholarPlan = certBonus.applyXpWindow(certBonus.planCertBonus({
            type: type,
            passed: passed,
            banned: scholarBlocked,
            alreadyPaid: certBonus.alreadyPaid(bonusMarkerSnap, bonusLedgerSnap),
        }), userData, now);
        const scholarRankPrev = scholarPlan.pay
            ? await rewardNotify.readRankPrev(tx, db, uid, userData.points || 0, scholarPlan.amount)
            : {};

        // Save attempt date (rate-limits to one attempt per UTC day)
        const attemptField = 'lastExamAttempt_' + keyPrefix;
        const update = {};
        update[attemptField] = today;

        let pointsAwarded = 0;
        if (passed) {
            pointsAwarded = scholarPlan.pay ? scholarPlan.amount : 0;
            Object.assign(update, certBonus.bonusUserFields(admin, scholarPlan));
            update['certPassed_' + keyPrefix] = true;
            update['certPassedAt_' + keyPrefix] = admin.firestore.FieldValue.serverTimestamp();
        }

        let certView = null;
        if (passed && !scholarBlocked) {
            if (existingCertId) {
                update['certId_' + keyPrefix] = existingCertId;
                if (existingCertSnap && existingCertSnap.exists) {
                    certView = certLib.publicView(existingCertSnap.data(), existingCertId);
                }
            } else if (certType) {
                const record = certLib.buildRecord({
                    uid: uid,
                    examType: type,
                    userData: userData,
                    score: score,
                    now: now,
                });
                const publicDoc = Object.assign({}, record.publicDoc, {
                    createdAt: admin.firestore.FieldValue.serverTimestamp(),
                });
                tx.set(db.collection('certs').doc(record.id), publicDoc);
                tx.set(db.collection('cert_owners').doc(record.id), record.ownerDoc);
                tx.set(certIndexRef, record.indexDoc);
                update['certId_' + keyPrefix] = record.id;
                certView = certLib.publicView(publicDoc, record.id);
            }
        }

        // pointsAwarded stays on the exam key so a later backfill can see it.
        // A ban that withholds the bonus is stamped so a later unban cannot collect it.
        const examUpdate = {
            graded: true,
            score: score,
            passed: passed,
            pointsAwarded: pointsAwarded,
            gradedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        if (passed && scholarPlan.reason === 'banned') {
            examUpdate.bonusBlocked = 'banned';
            examUpdate.bonusBlockedAt = admin.firestore.FieldValue.serverTimestamp();
        }
        tx.update(examRef, examUpdate);
        tx.update(userRef, update);
        if (scholarPlan.pay) {
            certBonus.writeMarkers(tx, admin, {
                uid: uid,
                type: type,
                markerRef: bonusMarkerRef,
                ledgerRef: bonusLedgerRef,
                day: getOffsetDateKey(),
            }, scholarPlan, Date.now());
        }
        if (passed && pointsAwarded > 0) {
            try {
                rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                    uid: uid,
                    onceKey: 'scholar_' + keyPrefix,
                    xp: pointsAwarded,
                    sourceLabel: type === 'technical' ? 'the protocol exam' : 'the scholar exam',
                    icon: '🎓',
                    pointsBefore: userData.points || 0,
                    pointsDelta: pointsAwarded,
                    prevById: scholarRankPrev,
                }));
            } catch (notifyErr) {
                console.warn('[SCHOLAR] reward notify skipped:', notifyErr && notifyErr.message);
            }
        }

        return {
            score: score,
            passed: passed,
            type: type,
            pointsAwarded: pointsAwarded,
            doubled: scholarPlan.doubled === true,
            base: scholarPlan.base || 0,
            boosted: scholarPlan.boosted || scholarPlan.amount || 0,
            already: scholarPlan.reason === 'already',
            capExempt: scholarPlan.pay === true,
            raidCredit: passed === true && !scholarBlocked && scholarPlan.reason !== 'already',
            cert: certView,
        };
    });

    if (result.passed && result.type !== 'technical') {
        try { await grantFamily(db, admin, uid, ['scholar']); }
        catch (scholarBadgeErr) { console.warn('[SCHOLAR] badge', scholarBadgeErr && scholarBadgeErr.message); }
    }
    if (result.raidCredit && result.already !== true) {
        try {
            await require('./src/raidBossEngine').noteTrusted(db, admin, {
                metric: 'certPasses',
                uid: uid,
                dedupeKey: 'cert-' + uid + '-' + String(result.type || 'exam'),
                amount: 1,
                now: new Date(),
            });
        } catch (scholarRaidErr) { console.warn('[SCHOLAR] raid', scholarRaidErr && scholarRaidErr.message); }
    }

    let certOut = null;
    if (result.cert && result.cert.certId) {
        certOut = {
            certId: result.cert.certId,
            title: result.cert.title,
            name: result.cert.name,
            date: result.cert.date,
            score: result.cert.score,
            quest: result.cert.quest,
            verifyUrl: result.cert.verifyUrl,
        };
        try {
            certOut.qr = require('./src/qrMatrix').matrixFor(certOut.verifyUrl);
        } catch (qrErr) {
            console.warn('[SCHOLAR] qr', qrErr && qrErr.message);
        }
    }

    return {
        success: true,
        score: result.score,
        passed: result.passed,
        type: result.type,
        pointsAwarded: result.pointsAwarded || 0,
        doubled: result.doubled === true,
        base: result.base || 0,
        boosted: result.boosted || 0,
        blocked: result.blocked || null,
        already: result.already === true,
        capExempt: result.capExempt === true,
        cert: certOut,
    };
});

// ── Quest and trivia rewards. Graded from the bundled bank in questReward.js.
// Client answer keys are ignored. See src/questCallables.js.
const { answerTrivia, gradeQuest, startQuest, triviaXpStatus } = require('./src/questCallables');
exports.answerTrivia = answerTrivia;
exports.gradeQuest = gradeQuest;
exports.startQuest = startQuest;
exports.triviaXpStatus = triviaXpStatus;


// =============================================
// AUDIT FIX: Secure Certificate Issuance (M-NEW-15)
// Only issues certificates if user has passed the exam server-side
// =============================================
exports.issueCertificate = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');

    const uid = context.auth.uid;
    const certLib = require('./src/scholarCert');
    const requested = data && data.type;
    const meta = certLib.metaForCertType(requested);
    if (!meta) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid certificate type');
    }

    const userRef = db.collection('users').doc(uid);
    const ledgerRef = db.collection('faucet_ledger').doc(uid);
    const indexRef = db.collection('cert_by_user').doc(certLib.indexId(uid, meta.certType));

    const issued = await db.runTransaction(async (tx) => {
        const userDoc = await tx.get(userRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');
        const userData = userDoc.data() || {};
        const ledgerDoc = await tx.get(ledgerRef);
        const ledger = ledgerDoc.exists ? (ledgerDoc.data() || {}) : {};
        const blocked = !!(userData.ban_reason) || userData.banned === true || userData.satsDisabled === true || ledger.banned === true;
        if (blocked) {
            throw new functionsV1.https.HttpsError('permission-denied', 'You have not passed the requirements for this certificate.');
        }

        let passed = false;
        let score = null;
        if (meta.certType === 'scholar' || meta.certType === 'technical') {
            const examType = meta.certType === 'technical' ? 'technical' : 'properties';
            const prior = await tx.get(db.collection('scholar_exam_keys').where('uid', '==', uid));
            const examRow = require('./src/scholarExam').passedExam(prior, examType, null);
            passed = !!examRow;
            score = examRow && examRow.score != null ? examRow.score : null;
        } else if (String(meta.certType).indexOf('trail_') === 0) {
            const passedTrails = userData.trails_passed || [];
            passed = passedTrails.includes(String(meta.certType).replace('trail_', ''));
        }

        if (!passed) {
            throw new functionsV1.https.HttpsError('permission-denied', 'You have not passed the requirements for this certificate.');
        }

        const indexSnap = await tx.get(indexRef);
        if (indexSnap.exists) {
            const existingId = (indexSnap.data() || {}).certId;
            if (!existingId) throw new functionsV1.https.HttpsError('not-found', 'Certificate record is missing.');
            const existing = await tx.get(db.collection('certs').doc(existingId));
            if (!existing.exists) throw new functionsV1.https.HttpsError('not-found', 'Certificate record is missing.');
            return certLib.publicView(existing.data(), existingId);
        }

        const officialName = certLib.snapshotName(userData);
        const record = certLib.buildRecord({
            uid: uid,
            certType: meta.certType,
            meta: meta,
            name: officialName,
            score: score,
            now: Date.now(),
        });
        const publicDoc = Object.assign({}, record.publicDoc, {
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('certs').doc(record.id), publicDoc);
        tx.set(db.collection('cert_owners').doc(record.id), record.ownerDoc);
        tx.set(indexRef, record.indexDoc);
        const prefix = meta.certType === 'technical' ? 'tech' : (meta.certType === 'scholar' ? 'prop' : '');
        if (prefix) {
            const certField = {};
            certField['certId_' + prefix] = record.id;
            tx.set(userRef, certField, { merge: true });
        }
        return certLib.publicView(publicDoc, record.id);
    });

    let qr = null;
    try {
        qr = require('./src/qrMatrix').matrixFor(issued.verifyUrl);
    } catch (qrErr) {
        console.warn('[CERT] qr', qrErr && qrErr.message);
    }

    return {
        success: true,
        certId: issued.certId,
        title: issued.title,
        name: issued.name,
        date: issued.date,
        score: issued.score,
        quest: issued.quest,
        verifyUrl: issued.verifyUrl,
        qr: qr,
    };
});

// Public verify. Certificates are not readable by the client. Old ids still
// match. The id's entropy is the limit; App Check is off so a shared link
// and a crawler can open the page.
exports.verifyCertificate = functionsV1.https.onCall(async (data) => {
    const certLib = require('./src/scholarCert');
    const certId = data && data.certId;
    if (!certLib.certIdOk(certId)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid certificate id');
    }
    const snap = await db.collection('certs').doc(String(certId)).get();
    if (!snap.exists) return { valid: false };
    return certLib.verifyView(snap.data(), certId);
});

// =============================================
// COMMUNITY STATS - server-side increments via triggers
// =============================================
// Prevents client abuse: stats/global is now admin-only writable.
// Each counter is bumped by a Firestore trigger on the authoritative event.

// Chat message posted → bump chatMessages
exports.onChatMessageCreated = onDocumentCreated({
    document: 'global_chat/{msgId}',
    retry: true,
}, async (event) => {
    // Defer the daily chat ticket (and raid credit) while offline.
    if (await killSwitchIsOn()) throw new Error('kill switch on: defer daily chat ticket');
    const snap = event.data; const _context = { params: event.params };
        const data = snap.data() || {};
        // Skip bot/nacho/system messages so the counter reflects real users
        if (data.uid === 'nacho-bot' || data.uid === 'system') return null;
        if (data.isNachoAuto === true) return null;
        if (data.uid && String(data.text || '').trim()) {
            await grantServerTickets(data.uid, 'daily_chat_ticket');
        }
        // Display only. Does not grant the Say hi reward or any XP.
        // Runs with the stats write, not ahead of it.
        const chatDay = require('./src/chatPostedDay').stampChatPostedDay(db, data).catch(function (e) {
            console.warn('[onChatMessageCreated] chat day skipped', e && e.message);
        });
        if (claimReqs.chatQualifies(data) && claimReqs.normalizeChatMsgId(_context.params.msgId)) {
            try {
                const chatMsgId = claimReqs.normalizeChatMsgId(_context.params.msgId);
                const chatUserRef = db.collection('users').doc(String(data.uid));
                await db.runTransaction(async function (t) {
                    const chatUser = await t.get(chatUserRef);
                    if (!chatUser.exists) return;
                    const req = chatUser.data().claimReq || {};
                    const patch = {
                        'claimReq.chatMsgId': chatMsgId,
                        'claimReq.chatMsgIds': claimReqs.nextChatMsgIds(req, chatMsgId),
                    };
                    if (!claimReqs.stampMillis(req.chatAt)) {
                        patch['claimReq.chatAt'] = admin.firestore.FieldValue.serverTimestamp();
                    }
                    t.update(chatUserRef, patch);
                });
            } catch (claimErr) {
                console.warn('[onChatMessageCreated] claimReq', claimErr && claimErr.message);
            }
        }
        const chatStats = db.collection('stats').doc('global').set({
            chatMessages: admin.firestore.FieldValue.increment(1)
        }, { merge: true }).catch(function (e) {
            console.error('[onChatMessageCreated] failed:', e);
        });
        await Promise.all([chatDay, chatStats]);
        const mentioned = data.mentionUid;
        const raidMedia = !!(data.imageUrl || data.gifUrl || data.imageBase64 || data.stickerUrl || data.attachmentUrl);
        const raidText = (data.isGif === true || data.source === 'telegram' || (raidMedia && !String(data.text || '').trim())) ? null : (data.text || '');
        if (raidText != null) {
            try {
                await require('./src/raidBossEngine').noteTrusted(db, admin, {
                    metric: 'chatMessages',
                    uid: data.uid,
                    dedupeKey: 'chat-' + String(_context.params.msgId || ''),
                    amount: 1,
                    text: raidText,
                    isNachoAuto: data.isNachoAuto === true,
                    now: new Date(),
                });
            } catch (raidChatErr) { console.warn('[onChatMessageCreated] raid', raidChatErr && raidChatErr.message); }
        }
        if (mentioned && mentioned !== data.uid && /^[A-Za-z0-9_-]{4,128}$/.test(String(mentioned))) {
            try {
                await sendUserPush(mentioned, 'mentions', {
                    title: 'You were mentioned',
                    body: (data.name || 'Someone') + ' mentioned you in chat.',
                    url: 'https://bitcoineducation.quest/#chat'
                });
            } catch (e) { console.warn('[onChatMessageCreated] mention push failed', e.message); }
        }
        return null;
    });

function _pushUidOk(id) {
    return /^[A-Za-z0-9_-]{4,128}$/.test(String(id || ''));
}

function _pushDisplayName(data, fallback) {
    const name = data && typeof data.username === 'string' ? data.username.trim() : '';
    return name || fallback;
}

function _pushSenderBlocked(recipientData, senderUid) {
    const blocked = recipientData && Array.isArray(recipientData.blockedUsers) ? recipientData.blockedUsers : [];
    return blocked.indexOf(senderUid) !== -1;
}

// Banned accounts and guests never get a push attributed to them.
function _pushSenderEligible(data) {
    if (!data) return false;
    if (data.banned === true) return false;
    if (data.anonymous === true) return false;
    return true;
}

// DM created under a conversation. The recipient's "dms" pref gates delivery.
// The display name is the sender's server username. Client-written senderName is ignored.
exports.onDmMessageCreated = onDocumentCreated('dm_conversations/{cid}/messages/{mid}', async (event) => {
    const snap = event.data;
    if (!snap) return null;
    const msg = snap.data() || {};
    const sender = String(msg.senderUid || '');
    if (!_pushUidOk(sender)) return null;
    try {
        const convo = await db.collection('dm_conversations').doc(event.params.cid).get();
        if (!convo.exists) return null;
        const participants = convo.data().participants || [];
        if (participants.indexOf(sender) === -1) return null;
        const recipient = participants.find(function (id) { return id && id !== sender; });
        if (!_pushUidOk(recipient)) return null;
        const senderSnap = await db.collection('users').doc(sender).get();
        if (!senderSnap.exists || !_pushSenderEligible(senderSnap.data())) return null;
        const recipientSnap = await db.collection('users').doc(recipient).get();
        const recipientData = recipientSnap.exists ? (recipientSnap.data() || {}) : {};
        if (_pushSenderBlocked(recipientData, sender)) return null;
        const preview = msg.imageUrl ? 'Sent you an image' : (msg.text || 'New message');
        await sendUserPush(recipient, 'dms', {
            title: 'Message from ' + _pushDisplayName(senderSnap.data(), 'a Bitcoiner'),
            body: preview,
            url: 'https://bitcoineducation.quest/#dms'
        });
    } catch (e) {
        console.warn('[onDmMessageCreated] push failed', e.message);
    }
    return null;
});

// Marketplace message. The listing document is the source of the seller.
// Client-written sellerUid and buyerName are ignored.
exports.onMarketplaceMessageCreated = onDocumentCreated('marketplace_messages/{id}', async (event) => {
    const snap = event.data;
    if (!snap) return null;
    const msg = snap.data() || {};
    const listingId = String(msg.listingId || '');
    const buyer = String(msg.buyerUid || '');
    if (!listingId || listingId.length > 128 || !_pushUidOk(buyer)) return null;
    try {
        const listing = await db.collection('marketplace').doc(listingId).get();
        if (!listing.exists) return null;
        const seller = String((listing.data() || {}).sellerUid || '');
        if (!_pushUidOk(seller) || seller === buyer) return null;
        const buyerSnap = await db.collection('users').doc(buyer).get();
        if (!buyerSnap.exists || !_pushSenderEligible(buyerSnap.data())) return null;
        const sellerSnap = await db.collection('users').doc(seller).get();
        const sellerData = sellerSnap.exists ? (sellerSnap.data() || {}) : {};
        if (_pushSenderBlocked(sellerData, buyer)) return null;
        await sendUserPush(seller, 'plebtalk', {
            title: 'Marketplace message',
            body: _pushDisplayName(buyerSnap.data(), 'Someone') + ' messaged you about a listing.',
            url: 'https://bitcoineducation.quest/#marketplace'
        });
    } catch (e) {
        console.warn('[onMarketplaceMessageCreated] push failed', e.message);
    }
    return null;
});

// Last registration of a token wins. Also keep at most 10 devices, oldest first.
exports.onPushDeviceWritten = onDocumentWritten({
    document: 'push_tokens/{uid}/devices/{deviceId}',
    timeoutSeconds: 60,
    retry: true,
}, async (event) => {
    const after = event.data && event.data.after;
    if (!after || !after.exists) return null;
    if (await killSwitchIsOn()) throw new Error('kill switch on: defer push-enabled badge');
    const uid = String(event.params.uid || '');
    if (!_pushUidOk(uid)) return null;
    try {
        const token = after.get('token');
        if (token) await releaseTokenFromOthers(uid, String(token));
        await capUserDevices(uid, String(event.params.deviceId || ''));
        if (token) {
            const userRef = db.collection('users').doc(uid);
            const userSnap = await userRef.get();
            if (userSnap.exists && userSnap.get('pushEnabled') !== true) {
                await userRef.update({ pushEnabled: true });
                await require('./src/badgeCredit').grantIds(db, admin, uid, familyFor('pushEnabled'));
            }
        }
    } catch (e) {
        console.warn('[onPushDeviceWritten]', e.message);
    }
    return null;
});

exports.onPvpMatchFinished = onDocumentUpdated({
    document: 'pvp_matches/{matchId}',
    retry: true,
}, async (event) => {
    // Defer settle/XP/badges while offline; retry after the switch is off.
    if (await killSwitchIsOn()) throw new Error('kill switch on: defer pvp settle');
    const before = (event.data.before && event.data.before.data()) || {};
    const after = (event.data.after && event.data.after.data()) || {};
    const matchId = event.params.matchId;
    const finishMs = pvpFlow.matchFinishMs(after, event.data.after && event.data.after.updateTime);
    const becameFinished = before.status !== 'finished' && after.status === 'finished';
    const becameTerminal = before.status !== after.status
        && (after.status === 'finished' || after.status === 'forfeit');
    if (!becameTerminal) return null;
    if (becameFinished) {
        try {
            await db.collection('stats').doc('global').set({
                pvpMatches: admin.firestore.FieldValue.increment(1)
            }, { merge: true });
        } catch (e) { console.error('[onPvpMatchFinished] stats failed:', e.message); }
    }
    let settled = null;
    try {
        settled = await settlePvpMatch(matchId, after, finishMs);
    } catch (e) { console.error('[onPvpMatchFinished] settle failed:', e.message); }
    try {
        const sides = [after.player1, after.player2];
        const sideUids = sides.map(function (side) { return side && side.uid; }).filter(Boolean);
        // Only the create-time stamp decides a guest match (never live Auth).
        const stampSnap = await db.collection('pvp_answer_keys').doc(matchId).get();
        const stamp = (settled && settled.stamp) || pvpFlow.readGuestStamp(stampSnap.exists ? stampSnap.data() : null);
        // A guest match grants no badge family to either side. Farm caps also
        // skip pvpWins / best-streak grants for the capped player.
        const badgePlan = pvpFlow.planPvpBadgeGrants(sideUids, stamp, settled && settled.plan);
        const skipUids = badgePlan.skipUids;
        const rewardUids = badgePlan.rewardUids;
        const winGrantUids = badgePlan.winGrantUids || [];
        await activityCounters.recordPvpPlayed(db, admin, after, matchId, { skipUids: skipUids, guestMatch: stamp.guestMatch });
        // pvpWins, pvpPlayed and pvpBestStreak (Hot Streak, Unstoppable).
        // awardBadge re-checks each counter on the fresh user doc.
        // skipUids covers capped sides, a null plan (thrown or incomplete
        // settle), and any reason that is not a finished win or draw.
        // Do not grant the played family from a match that did not count as played.
        for (let ri = 0; ri < rewardUids.length; ri++) {
            if (skipUids.indexOf(rewardUids[ri]) === -1) {
                await grantFamily(db, admin, rewardUids[ri], familyFor('pvpPlayed'));
            }
            if (winGrantUids.indexOf(rewardUids[ri]) !== -1) {
                await grantFamily(db, admin, rewardUids[ri], familyFor('pvpWins'));
                await grantFamily(db, admin, rewardUids[ri], familyFor('pvpBestStreak'));
            }
        }
    } catch (badgeErr) { console.warn('[onPvpMatchFinished] badges', badgeErr && badgeErr.message); }
    return null;
});

// New user doc created → bump userCount + assign plebNumber
exports.onUserDocCreated = onDocumentCreated('users/{uid}', async (event) => {
    const snap = event.data; const context = { params: event.params };
        const uid = context.params.uid;
        const userDocRef = db.collection('users').doc(uid);
        // Every create path lands here. If that first write omitted created,
        // stamp Auth metadata.creationTime. The server clock is only used
        // when Auth has no creation time, because this document is new.
        // Keep this off the stats transaction so a userCount failure cannot
        // skip the join date.
        try {
            const createdPatch = {};
            await joinDate.applyMissingJoin(admin, uid, createdPatch, snap, { allowNow: true });
            if (createdPatch.created) {
                await userDocRef.set(createdPatch, { merge: true });
            }
        } catch (e) { console.error('[onUserDocCreated] join date failed:', e); }
        try {
            const statsRef = db.collection('stats').doc('global');
            // Use a transaction to atomically increment and read the new count
            const plebNumber = await db.runTransaction(async (t) => {
                const statsDoc = await t.get(statsRef);
                const currentCount = (statsDoc.exists && statsDoc.data().userCount) ? statsDoc.data().userCount : 0;
                const newCount = currentCount + 1;
                t.set(statsRef, { userCount: admin.firestore.FieldValue.increment(1) }, { merge: true });
                return newCount;
            });
            await userDocRef.set({ plebNumber: plebNumber }, { merge: true });
        } catch (e) { console.error('[onUserDocCreated] failed:', e); }
        return null;
    });

// ============================================================
// PUBLIC PROFILES — sanitized mirror of users collection
// Synced by trigger on every user doc write.
// Contains ONLY fields safe to expose to any signed-in user.
// PII (email, known_ips, fingerprint, lightningAddress, nostr, etc.) is never copied.
// ============================================================
const PUBLIC_PROFILE_FIELDS = [
    'username', 'username_lower', 'usernameMigratedFrom', 'displayName', 'profilePic', 'faction',
    'country', 'bio', 'twitter', 'website',
    'points', 'weeklyXP', 'monthlyXP', 'level',
    'streak', 'bestStreak', 'totalVisits', 'channelsVisited',
    'visitedChannelsList', 'readChannels',
    'orangeTickets', 'badges', 'visibleBadges', 'hiddenBadges',
    'displayBadge', 'equippedBadge', 'activeTitle',
    'ownedCosmetics', 'spinClosetItems',
    'forumPosts', 'forumReplies',
    'pvpWins', 'pvpLosses',
    'sfTotalHashes', 'sfBlocksFound', 'sfBestHash', 'firstHashAt',
    'raidDamageAllTime', 'raidDamageThisMonth',
    'predictions', 'plebNumber',
    'lastSeen', 'isOnline', 'ghostMode',
    'lightningAddress',   // display-only; tip button uses this
    'lightning',           // alias saved by older clients; tip lookup checks both
    'created', 'createdAt',
    'earnedHidden',
    'peerCount', // peer network size (peers array stays server-only)
    // Official ID badges. Server-set on users (rules block client writes);
    // mirrored so chat and profiles can show ADMIN / ARTIST / SUPPORT / Core Contributor.
    'role', 'isAdmin', 'admin',
    'coreContributorUntil',
    // Leaderboard rank tag (top10 / top25 / top50). Server-set from the all-time
    // XP snapshot by refreshXpAllPvpRaidBoards. shownTag is not in this list:
    // boardSnapshots.publicProfileOf mirrors it only while the tag is held.
    'rankTag',
];

const lbDirtyStampAt = Object.create(null);

async function stampLeaderboardDirty(before, after) {
    const now = Date.now();
    const patch = boardSnapshots.dirtyPatch(before, after, now);
    if (!patch) return;
    const write = boardSnapshots.throttleDirtyPatch(patch, now, lbDirtyStampAt);
    if (!write) return;
    const keys = Object.keys(write);
    keys.forEach(function (key) { lbDirtyStampAt[key] = now; });
    try {
        await db.collection('stats').doc(boardSnapshots.DIRTY_DOC).set(write, { merge: true });
    } catch (e) {
        keys.forEach(function (key) { delete lbDirtyStampAt[key]; });
        console.error('[lb dirty] stamp failed:', keys.join(','), e && e.message);
    }
}

exports.syncPublicProfile = onDocumentWritten('users/{uid}', async (event) => {
    const change = { before: event.data.before, after: event.data.after }; const context = { params: event.params };
        const uid = context.params.uid;
        const pubRef = db.collection('public_profiles').doc(uid);
        // Deleted user → remove public profile
        if (!change.after.exists) {
            try {
                await pubRef.delete();
                await stampLeaderboardDirty(null, null);
            } catch(e) { console.error('[syncPublicProfile] delete failed:', e); }
            return null;
        }
        const data = change.after.data() || {};
        const pub = {};
        PUBLIC_PROFILE_FIELDS.forEach(f => { if (f in data) pub[f] = data[f]; });
        if ('points' in data || 'guestUnclaimableXp' in data) pub.points = boardSnapshots.allTimeXp(data);
        // shownTag mirrors only while the player still holds that tag; a lost tag reads as none.
        profileTags.applyPublicTags(pub, data);
        try {
            await pubRef.set(pub, { merge: false });
            const beforeData = change.before && change.before.exists ? (change.before.data() || {}) : null;
            await stampLeaderboardDirty(beforeData, data);
            try {
                await leaderboardIdentity.syncBoardIdentity(db, uid, beforeData, data);
            } catch (identityErr) {
                console.error('[lb identity] stats sync failed');
            }
        } catch(e) { console.error('[syncPublicProfile] write failed:', e); }
        return null;
    });

// Admin-only backfill: copies all existing user docs → public_profiles.
// Call once after deploy: firebase functions:call backfillPublicProfiles (with admin auth)
// It reads every user doc in one call, so it gets the gen1 maximum timeout
// and 1GB instead of the 60s / 256MB defaults. Auth gate and logic unchanged.
exports.backfillPublicProfiles = functionsV1.runWith({ timeoutSeconds: 540, memory: '1GB' }).https.onCall(async (data, context) => {
        if (!context.auth || !context.auth.token || context.auth.token.admin !== true) {
            throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
        }
        const snap = await db.collection('users').get();
        // Awaits every batch commit, so a failed write fails the call.
        const count = await boardSnapshots.backfillPublicProfiles(db, snap.docs, PUBLIC_PROFILE_FIELDS, 400);
        console.log('[backfillPublicProfiles] done:', count, 'docs');
        return { success: true, count };
    });

// ---- One-time backfill: copy lightning → lightningAddress for users missing it ----
// Fixes users who saved their address before the dual-field save was deployed.
// Each batch.update() triggers syncPublicProfile, keeping public_profiles in sync.
exports.backfillLightningAddress = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth || !context.auth.token || context.auth.token.admin !== true) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }
    // After the admin gate so a non-admin still gets permission-denied.
    // Gated here (not via gateExports) for the same reason.
    if (await require('./src/killSwitch').isOffline(db)) {
        throw new functionsV1.https.HttpsError('unavailable', require('./src/killSwitch').OFFLINE_MESSAGE);
    }
    const snap = await db.collection('users').get();
    const BATCH_SIZE = 400;
    let batch = db.batch();
    let updated = 0;
    let skipped = 0;
    let batchCount = 0;
    const commits = [];
    snap.forEach(doc => {
        const d = doc.data();
        const lightning = d.lightning || '';
        const lightningAddress = d.lightningAddress || '';
        // Only update if they have a lightning field but lightningAddress is missing or out of sync
        if (lightning && lightning.includes('@') && lightning !== lightningAddress) {
            batch.update(doc.ref, { lightningAddress: lightning });
            updated++;
            batchCount++;
            if (batchCount >= BATCH_SIZE) {
                commits.push(batch.commit());
                batch = db.batch();
                batchCount = 0;
            }
        } else {
            skipped++;
        }
    });
    if (batchCount > 0) commits.push(batch.commit());
    await Promise.all(commits);
    console.log('[backfillLightningAddress] done:', updated, 'updated,', skipped, 'skipped, total:', snap.size);
    return { success: true, updated, skipped, total: snap.size };
});

// ---- Live triggers for community stats: channelVisits, questsCompleted, watchTimeMinutes ----

// First time users.points crosses a rank from rewardNotify.LEVELS.
// Writes users/{uid}.rankReachedAt.{rankId} once. A later points update
// that does not cross a new rank does not write. Already-set keys stay.
// This is the only writer, so every server points update is covered.
exports.onUserRankReached = onDocumentUpdated('users/{uid}', async (event) => {
    await rankReached.onUserRankReached(event, db, admin.firestore.FieldValue.serverTimestamp());
    return null;
});

// Channel visit → bump global channelVisits (detects channelsVisited increment on user doc)
exports.onUserChannelVisit = onDocumentUpdated('users/{uid}', async (event) => {
    const change = { before: event.data.before, after: event.data.after }; const _context = { params: event.params };
        const before = change.before.data() || {};
        const after = change.after.data() || {};
        // OT ledger (for audits): one doc per user per UTC day with total OT
        // earned/spent, from the before/after delta of every user-doc write.
        // Server-only collection (rules deny all client access).
        const otBefore = Number(before.orangeTickets) || 0;
        const otAfter = Number(after.orangeTickets) || 0;
        if (otAfter !== otBefore && Number.isFinite(otAfter - otBefore)) {
            try {
                const delta = otAfter - otBefore;
                const day = new Date().toISOString().slice(0, 10);
                await db.collection('ot_ledger').doc(event.params.uid + '_' + day).set({
                    uid: event.params.uid,
                    day: day,
                    earned: admin.firestore.FieldValue.increment(delta > 0 ? delta : 0),
                    spent: admin.firestore.FieldValue.increment(delta < 0 ? -delta : 0),
                    events: admin.firestore.FieldValue.increment(1),
                    lastBalance: otAfter,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                }, { merge: true });
            } catch (e) { console.warn('[otLedger]', e && e.message); }
        }
        const beforeVisits = before.channelsVisited || 0;
        const afterVisits = after.channelsVisited || 0;
        if (afterVisits > beforeVisits) {
            const diff = afterVisits - beforeVisits;
            try {
                await db.collection('stats').doc('global').set({
                    channelVisits: admin.firestore.FieldValue.increment(diff)
                }, { merge: true });
            } catch (e) { console.error('[onUserChannelVisit] failed:', e); }
        }
        return null;
    });

// Quest completed → bump global questsCompleted (detects completedQuests array growth)
exports.onUserQuestCompleted = onDocumentUpdated('users/{uid}', async (event) => {
    const change = { before: event.data.before, after: event.data.after }; const _context = { params: event.params };
        const before = change.before.data() || {};
        const after = change.after.data() || {};
        const beforeLen = Array.isArray(before.completedQuests) ? before.completedQuests.length : 0;
        const afterLen = Array.isArray(after.completedQuests) ? after.completedQuests.length : 0;
        if (afterLen > beforeLen) {
            const diff = afterLen - beforeLen;
            try {
                await db.collection('stats').doc('global').set({
                    questsCompleted: admin.firestore.FieldValue.increment(diff)
                }, { merge: true });
            } catch (e) { console.error('[onUserQuestCompleted] failed:', e); }
        }
        return null;
    });

// NOTE: watchTimeMinutes is already incremented client-side every minute
// via direct Firestore set({merge:true}) in app.js TCTV watch tracker.
// No server trigger needed - would double-count.

// ---- One-shot admin reset for community stats (remove after running) ----
exports.resetCommunityStats = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const email = (context.auth.token.email || '').toLowerCase();
    if (!context.auth.token.admin) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }

    // Defaults based on Phil's estimate - callable accepts overrides.
    const defaults = {
        channelVisits: 500,
        questsCompleted: 50,
        chatMessages: 40,
        spins: 30,
        pvpMatches: 5,
        userCount: 50,
        watchTimeMinutes: 60,
        resetAt: Date.now(),
        resetBy: email
    };
    const overrides = (data && typeof data === 'object') ? data : {};
    const payload = Object.assign({}, defaults, overrides);

    await db.collection('stats').doc('global').set(payload, { merge: false });

    // Predictions: Phil asked for 33% → 3/10
    const predPayload = {
        total: (overrides.predTotal != null) ? overrides.predTotal : 10,
        correct: (overrides.predCorrect != null) ? overrides.predCorrect : 3,
        resetAt: Date.now(),
        resetBy: email
    };
    await db.collection('stats').doc('predictions').set(predPayload, { merge: false });

    return { success: true, global: payload, predictions: predPayload };
});

// ───────────────────────────────────────────────────────────────
// Daily Active Users - HTTP endpoint (GET). Returns count of users with
// lastActive / lastLogin / lastVisit within the last 24h.
// Usage: curl "https://us-central1-bitcoin-education-archive.cloudfunctions.net/dailyActiveUsers" -H "x-admin-token: $ADMIN_TOKEN"
// ───────────────────────────────────────────────────────────────
exports.dailyActiveUsers = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('dailyActiveUsers') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
        const now = new Date();
        const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const todayStr = now.toISOString().split('T')[0];
        const yesterdayStr = oneDayAgo.toISOString().split('T')[0];

        const snap = await db.collection('users').get();
        let dau = 0;
        let total = snap.size;
        let activeToday = 0;   // only today (strict)
        let active7d = 0;
        let active30d = 0;
        let newUsers24h = 0;
        let newUsers7d = 0;
        const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        const sevenAgoStr = sevenDaysAgo.toISOString().split('T')[0];
        const thirtyAgoStr = thirtyDaysAgo.toISOString().split('T')[0];

        // Auth method breakdown - total users & active-24h per method
        const authTotals = { password: 0, google: 0, twitter: 0, github: 0, facebook: 0, nostr: 0, lightning: 0, anonymous: 0, unknown: 0 };
        const authActive24h = { password: 0, google: 0, twitter: 0, github: 0, facebook: 0, nostr: 0, lightning: 0, anonymous: 0, unknown: 0 };
        const authNew24h = { password: 0, google: 0, twitter: 0, github: 0, facebook: 0, nostr: 0, lightning: 0, anonymous: 0, unknown: 0 };

        // Suspicious signals
        const suspicious = {
            highPointsJump24h: [],     // users with points > 5000 created in last 24h
            duplicateLnAddresses: [],  // lightning addresses appearing in >1 giveaway entry
            nullUsernameActive: 0,     // active users with no username
            sameEmailDomainBurst: []   // email domains with >=5 signups in last 24h
        };
        const emailDomainCounts24h = {};

        function classifyAuth(d) {
            if (d.authMethod === 'lightning') return 'lightning';
            if (d.nostr) return 'nostr';
            if (d.email && d.email.endsWith('@needcreations-auth.local')) return 'password'; // email magic link treated as password-ish
            if (d.authProvider) {
                const p = String(d.authProvider).toLowerCase();
                if (p.includes('google')) return 'google';
                if (p.includes('twitter') || p.includes('x.com')) return 'twitter';
                if (p.includes('github')) return 'github';
                if (p.includes('facebook')) return 'facebook';
                if (p.includes('password') || p.includes('email')) return 'password';
            }
            if (d.email) return 'password';
            if (d.anonymous === true) return 'anonymous';
            return 'unknown';
        }

        const allUserEmails = []; // for pattern matching
        snap.forEach(doc => {
            const d = doc.data();
            if (d.email) allUserEmails.push({ uid: doc.id, email: d.email, username: d.username || '', points: d.points || 0 });
            const method = classifyAuth(d);
            authTotals[method] = (authTotals[method] || 0) + 1;

            let ts = null;
            if (d.lastActive && d.lastActive.toDate) ts = d.lastActive.toDate();
            else if (d.lastLogin && d.lastLogin.toDate) ts = d.lastLogin.toDate();
            let isActive24h = false;
            if (ts) {
                if (ts >= oneDayAgo) { dau++; isActive24h = true; }
                if (ts.toISOString().split('T')[0] === todayStr) activeToday++;
                if (ts >= sevenDaysAgo) active7d++;
                if (ts >= thirtyDaysAgo) active30d++;
            } else if (d.lastVisit) {
                if (d.lastVisit === todayStr || d.lastVisit === yesterdayStr) { dau++; isActive24h = true; }
                if (d.lastVisit === todayStr) activeToday++;
                if (d.lastVisit >= sevenAgoStr) active7d++;
                if (d.lastVisit >= thirtyAgoStr) active30d++;
            }
            if (isActive24h) authActive24h[method] = (authActive24h[method] || 0) + 1;

            // Created timestamp (could be serverTimestamp or undefined on older accounts)
            let createdTs = null;
            if (d.created && d.created.toDate) createdTs = d.created.toDate();
            else if (d.createdAt && d.createdAt.toDate) createdTs = d.createdAt.toDate();
            if (createdTs) {
                if (createdTs >= oneDayAgo) {
                    newUsers24h++;
                    authNew24h[method] = (authNew24h[method] || 0) + 1;
                    if ((d.points || 0) > 5000) {
                        suspicious.highPointsJump24h.push({ uid: doc.id.substring(0,8), points: d.points, method });
                    }
                    if (d.email) {
                        const dom = String(d.email).split('@')[1] || 'unknown';
                        emailDomainCounts24h[dom] = (emailDomainCounts24h[dom] || 0) + 1;
                    }
                }
                if (createdTs >= sevenDaysAgo) newUsers7d++;
            }

            if (isActive24h && !d.username) suspicious.nullUsernameActive++;
        });

        Object.keys(emailDomainCounts24h).forEach(dom => {
            if (emailDomainCounts24h[dom] >= 5) {
                suspicious.sameEmailDomainBurst.push({ domain: dom, count: emailDomainCounts24h[dom] });
            }
        });

        // Known bad actor email pattern detection (Tadiyos ring + similar)
        const KNOWN_PATTERNS = [
            /tadi.*reta|reta.*tadi/i,  // Tadiyos anagram pattern
            /retata/i,
            /roberm.*arch|robert.*march/i, // Robert March variants
        ];
        suspicious.knownPatternMatches = [];
        allUserEmails.forEach(entry => {
            for (const pat of KNOWN_PATTERNS) {
                if (pat.test(entry.email)) {
                    suspicious.knownPatternMatches.push({ uid: entry.uid.substring(0,8), email: entry.email, pattern: pat.source });
                    break;
                }
            }
        });

        // Default username farming detection ("Bitcoiner" accounts with high points)
        suspicious.defaultUsernameFarmers = [];
        allUserEmails.forEach(entry => {
            if (entry.username === 'Bitcoiner' && entry.points > 2000) {
                suspicious.defaultUsernameFarmers.push({ uid: entry.uid.substring(0,8), email: entry.email, points: entry.points });
            }
        });

        // Giveaway entries
        let giveawayCount = 0;
        let giveawayNew24h = 0;
        try {
            const gSnap = await db.collection('giveaway_entries').get();
            giveawayCount = gSnap.size;
            const lnCounts = {};
            gSnap.forEach(gd => {
                const gData = gd.data();
                let gts = null;
                if (gData.createdAt && gData.createdAt.toDate) gts = gData.createdAt.toDate();
                else if (gData.timestamp && gData.timestamp.toDate) gts = gData.timestamp.toDate();
                if (gts && gts >= oneDayAgo) giveawayNew24h++;
                const ln = (gData.lightningAddress || gData.lnAddress || '').toLowerCase().trim();
                if (ln) lnCounts[ln] = (lnCounts[ln] || 0) + 1;
            });
            Object.keys(lnCounts).forEach(ln => {
                if (lnCounts[ln] > 1) suspicious.duplicateLnAddresses.push({ address: ln, count: lnCounts[ln] });
            });
        } catch (ge) { /* collection may not exist */ }

        res.json({
            date: now.toISOString(),
            totalUsers: total,
            dau,
            activeToday,
            active7d,
            active30d,
            newUsers24h,
            newUsers7d,
            authTotals,
            authActive24h,
            authNew24h,
            giveawayCount,
            giveawayNew24h,
            suspicious
        });
    } catch (e) {
        console.error('[dailyActiveUsers] error:', e);
        res.status(500).json({ error: 'Internal server error' });
    }
});




// ===== INVESTIGATE SPECIFIC UIDS (admin-only) =====
// One-shot investigation endpoint: accepts up to 20 UIDs, returns full records +
// cross-referenced signals (same IP, same lightning address, giveaway entries,
// points sources, account age, auth method, bestStreak sanity, etc).
exports.investigateUsers = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('investigateUsers') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    const uidsParam = req.query.uids || '';
    const uids = uidsParam.split(',').map(s => s.trim()).filter(Boolean).slice(0, 20);
    if (!uids.length) { res.status(400).json({ error: 'Pass ?uids=UID1,UID2,...' }); return; }
    await logAdminAction(req, 'investigateUsers', { uids: uids.join(',') });

    try {
        const out = [];
        for (const uid of uids) {
            const rec = { uid, exists: false };
            try {
                const doc = await db.collection('users').doc(uid).get();
                if (!doc.exists) { rec.note = 'User doc not found'; out.push(rec); continue; }
                const d = doc.data();
                rec.exists = true;
                rec.username = d.username || null;
                rec.email = d.email || null;
                rec.authProvider = d.authProvider || null;
                rec.authMethod = d.authMethod || null;
                rec.nostr = d.nostr || null;
                rec.lightningAddress = d.lightningAddress || d.lnAddress || null;
                rec.points = d.points || 0;
                rec.totalVisits = d.totalVisits || 0;
                rec.streak = d.streak || 0;
                rec.bestStreak = d.bestStreak || 0;
                rec.channelsVisited = d.channelsVisited || 0;
                rec.visitedChannelsList = Array.isArray(d.visitedChannelsList) ? d.visitedChannelsList.length : (d.visitedChannelsList ? 'non-array' : 0);
                rec.readChannels = Array.isArray(d.readChannels) ? d.readChannels.length : (d.readChannels && typeof d.readChannels === 'object' ? Object.keys(d.readChannels).length : 0);
                rec.orangeTickets = d.orangeTickets || 0;
                rec.created = d.created && d.created.toDate ? d.created.toDate().toISOString() : null;
                rec.lastVisit = d.lastVisit || null;
                rec.lastLogin = d.lastLogin && d.lastLogin.toDate ? d.lastLogin.toDate().toISOString() : null;
                rec.referredBy = d.referredBy || null;
                rec.referrals = d.referrals || 0;
                rec.mergedAnon = d.mergedAnon || false;
                rec.pvpWins = d.pvpWins || 0;
                rec.pvpLosses = d.pvpLosses || 0;
                // Scholar cert + quest signals - may explain point totals above daily cap
                const certKeys = Object.keys(d).filter(k => k.startsWith('certPassed_') || k.startsWith('certPassedAt_'));
                rec.certs = certKeys.reduce((o,k) => { o[k] = d[k]; return o; }, {});
                rec.lastSpinDate = d.lastSpinDate || null;
                rec.spinClosetItems = d.spinClosetItems ? (Array.isArray(d.spinClosetItems) ? d.spinClosetItems.length : 'non-array') : 0;
                rec.questsCompleted = d.questsCompleted || 0;
                rec.badges = Array.isArray(d.badges) ? d.badges.length : (d.badges ? 'non-array' : 0);
                rec.forumPosts = d.forumPosts || 0;
                rec.forumReplies = d.forumReplies || 0;
                rec.beatsUploads = d.beatsUploads || 0;
                // Raw dump of all numeric + boolean fields to surface anything unexpected
                const rawSnapshot = {};
                Object.keys(d).forEach(k => {
                    const v = d[k];
                    if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') {
                        rawSnapshot[k] = v;
                    } else if (v && v.toDate) {
                        rawSnapshot[k] = v.toDate().toISOString();
                    } else if (Array.isArray(v)) {
                        rawSnapshot[k + '_len'] = v.length;
                    }
                });
                rec.raw = rawSnapshot;

                // Firebase Auth metadata
                try {
                    const ur = await admin.auth().getUser(uid);
                    rec.auth = {
                        creationTime: ur.metadata.creationTime,
                        lastSignInTime: ur.metadata.lastSignInTime,
                        lastRefreshTime: ur.metadata.lastRefreshTime || null,
                        disabled: ur.disabled,
                        emailVerified: ur.emailVerified,
                        displayName: ur.displayName || null,
                        providers: (ur.providerData || []).map(p => ({ providerId: p.providerId, email: p.email, uid: p.uid }))
                    };
                    const ageDays = Math.max(0, Math.floor((Date.now() - new Date(ur.metadata.creationTime).getTime()) / 86400000));
                    rec.accountAgeDays = ageDays;
                    // Flag: streak > account age means inflated (shouldn't happen post-fix)
                    if (rec.bestStreak > ageDays + 1) rec.flags = (rec.flags||[]).concat('bestStreak-exceeds-age');
                    if (rec.streak > ageDays + 1) rec.flags = (rec.flags||[]).concat('streak-exceeds-age');
                    // Points-per-day rate
                    if (ageDays > 0) rec.pointsPerDay = Math.round((rec.points / ageDays) * 10) / 10;
                } catch(e) { rec.authError = e.message; }

                // giveaway_entries
                try {
                    const ge = await db.collection('giveaway_entries').doc(uid).get();
                    if (ge.exists) {
                        const g = ge.data();
                        rec.giveaway = {
                            lightningAddress: g.lightningAddress || g.lnAddress || null,
                            createdAt: g.createdAt && g.createdAt.toDate ? g.createdAt.toDate().toISOString() : null
                        };
                    }
                } catch(e) {}

                // daily_points subcollection (recent 10 days)
                try {
                    const dp = await db.collection('users').doc(uid).collection('daily_points').get();
                    const daily = [];
                    dp.forEach(x => { const v = x.data(); daily.push({ date: x.id, pts: v.total || v.points || 0 }); });
                    // Sort by date desc
                    daily.sort((a,b) => (b.date || '').localeCompare(a.date || ''));
                    rec.recentDailyPoints = daily.slice(0, 20);
                    rec.dailyPointsTotal = daily.reduce((a,b) => a + (b.pts||0), 0);
                    rec.dailyPointsDocCount = daily.length;
                } catch(e) { rec.dailyPointsErr = e.message; }
            } catch(e) { rec.error = e.message; }

            out.push(rec);
        }

        // Cross-reference: which fields match across the group?
        const crossref = {
            sameLightningAddress: {},
            sameEmail: {},
            sameDisplayName: {},
            sameReferrer: {},
            accountsCreatedWithin5min: []
        };
        out.forEach(r => {
            if (r.lightningAddress) (crossref.sameLightningAddress[r.lightningAddress] = crossref.sameLightningAddress[r.lightningAddress] || []).push(r.uid);
            if (r.giveaway && r.giveaway.lightningAddress) (crossref.sameLightningAddress[r.giveaway.lightningAddress] = crossref.sameLightningAddress[r.giveaway.lightningAddress] || []).push(r.uid);
            if (r.email) (crossref.sameEmail[r.email] = crossref.sameEmail[r.email] || []).push(r.uid);
            if (r.auth && r.auth.displayName) (crossref.sameDisplayName[r.auth.displayName] = crossref.sameDisplayName[r.auth.displayName] || []).push(r.uid);
            if (r.referredBy) (crossref.sameReferrer[r.referredBy] = crossref.sameReferrer[r.referredBy] || []).push(r.uid);
        });
        // Accounts created within 5 minutes of each other
        const created = out.filter(r => r.auth && r.auth.creationTime).map(r => ({uid: r.uid, ts: new Date(r.auth.creationTime).getTime(), name: r.username}));
        created.sort((a,b) => a.ts - b.ts);
        for (let i = 1; i < created.length; i++) {
            if (created[i].ts - created[i-1].ts < 300000) {
                crossref.accountsCreatedWithin5min.push({
                    a: created[i-1].uid, b: created[i].uid,
                    deltaSec: Math.round((created[i].ts - created[i-1].ts) / 1000)
                });
            }
        }

        res.json({ users: out, crossref });
    } catch (e) {
        console.error('[investigateUsers] error:', e);
        res.status(500).json({ error: 'Internal server error' });
    }
});


// ===== WATCHLIST MONITOR =====
// Checks a hardcoded list of suspicious UIDs + anyone in the suspicious_activity
// collection for recent changes (points gained, new sats withdrawals, new referrals,
// new giveaway entries). Returns a report for the daily Telegram summary.
const WATCHLIST_UIDS = [
    // Tadiyos multi-account ring flagged 2026-04-22
    '4TbegMVtzYQBgqRSCpqLQwwsgPF2',
    'AeOAPHTZ2EfRsxlsU6nDCSwTNXo2',
    'DTXTjDL1K4afriPLcWTI4pD8JeD2',
    'OZgypkJbY3f6ofTIzbEWKpYKkVu1',      // big account A (10.5k pts)
    'Ol7JfqLGKJcagmMT529EgULFiYN2',
    'cKpILLVtDxNuLBcIX8kD9sGEvhj1',
    'VqLiZRbN0LM6bWeYPcjF6zTZJAk2'       // big account B (11k pts)
];
const BLACKLISTED_LN = [
    'piquantpony23@walletofsatoshi.com',
    'seedyroute27@walletofsatoshi.com'
];

exports.watchlistCheck = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('watchlistCheck') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;

    try {
        const out = { watchlist: [], suspiciousRecent: [], satsByWatchlist: [], blacklistedLnHits: [], alerts: [] };
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

        // 1. For each watchlist UID, pull current state and compare to snapshot.
        // We keep a snapshot in watchlist_snapshots/{uid} for daily-delta reporting.
        for (const uid of WATCHLIST_UIDS) {
            try {
                const userDoc = await db.collection('users').doc(uid).get();
                if (!userDoc.exists) { out.watchlist.push({ uid, status: 'deleted' }); continue; }
                const d = userDoc.data();
                const snapRef = db.collection('watchlist_snapshots').doc(uid);
                const snapDoc = await snapRef.get();
                const snap = snapDoc.exists ? snapDoc.data() : {};

                const nowState = {
                    points: d.points || 0,
                    orangeTickets: d.orangeTickets || 0,
                    totalVisits: d.totalVisits || 0,
                    streak: d.streak || 0,
                    lastVisit: d.lastVisit || null,
                    channelsVisited: d.channelsVisited || 0,
                    referralTicketsEarned: d.referralTicketsEarned || 0,
                    disabled: d.disabled || false
                };

                const delta = {};
                Object.keys(nowState).forEach(k => {
                    if (snap[k] != null && typeof nowState[k] === 'number' && nowState[k] !== snap[k]) {
                        delta[k] = nowState[k] - snap[k];
                    } else if (snap[k] !== undefined && snap[k] !== nowState[k]) {
                        delta[k] = { from: snap[k], to: nowState[k] };
                    }
                });

                // Alert conditions
                if (delta.points && delta.points > 0) out.alerts.push(`${uid.substring(0,8)} (${d.username || 'no-name'}) gained ${delta.points} pts since last check`);
                if (delta.orangeTickets && delta.orangeTickets > 0) out.alerts.push(`${uid.substring(0,8)} gained ${delta.orangeTickets} tickets`);
                if (delta.referralTicketsEarned && delta.referralTicketsEarned > 0) out.alerts.push(`${uid.substring(0,8)} earned ${delta.referralTicketsEarned} referral tickets`);

                // Sats withdrawals in last 24h
                try {
                    const satsSnap = await db.collection('users').doc(uid).collection('sats_withdrawals').orderBy('createdAt', 'desc').limit(5).get();
                    const recent = [];
                    satsSnap.forEach(s => {
                        const sd = s.data();
                        const ts = sd.createdAt && sd.createdAt.toDate ? sd.createdAt.toDate() : null;
                        if (ts && ts >= oneDayAgo) recent.push({ sats: sd.sats || sd.amount || 0, at: ts.toISOString() });
                    });
                    if (recent.length) {
                        out.satsByWatchlist.push({ uid: uid.substring(0,8), username: d.username, withdrawals: recent });
                        recent.forEach(w => out.alerts.push(`\u26a0\ufe0f ${uid.substring(0,8)} (${d.username}) WITHDREW ${w.sats} sats at ${w.at}`));
                    }
                } catch (e) {}

                out.watchlist.push({ uid: uid.substring(0,8), username: d.username, delta, current: nowState });

                // Save new snapshot for next run
                await snapRef.set({ ...nowState, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            } catch (e) {
                out.watchlist.push({ uid: uid.substring(0,8), error: e.message });
            }
        }

        // 2. Anything new in suspicious_activity in last 24h?
        try {
            const susSnap = await db.collection('suspicious_activity')
                .where('createdAt', '>=', admin.firestore.Timestamp.fromDate(oneDayAgo))
                .orderBy('createdAt', 'desc').limit(20).get();
            susSnap.forEach(s => {
                const sd = s.data();
                out.suspiciousRecent.push({
                    type: sd.type, flags: sd.flags || [],
                    referrer: sd.referrerUid ? sd.referrerUid.substring(0,8) : null,
                    referred: sd.referredUid ? sd.referredUid.substring(0,8) : null
                });
                out.alerts.push(`\ud83d\udd34 Suspicious: ${sd.type} \u2014 ${(sd.flags||[]).join(', ')}`);
            });
        } catch (e) {}

        // 3. Scan users for blacklisted LN addresses
        try {
            for (const ln of BLACKLISTED_LN) {
                const blSnap = await db.collection('users').where('lightningAddress', '==', ln).get();
                blSnap.forEach(g => {
                    if (!out.blacklistedLnHits.find(h => h.uid === g.id.substring(0,8))) {
                        out.blacklistedLnHits.push({ uid: g.id.substring(0,8), username: (g.data().username||''), ln, withdrawalsDisabled: !!g.data().withdrawalsDisabled });
                    }
                });
            }
            const active = out.blacklistedLnHits.filter(h => !h.withdrawalsDisabled);
            if (active.length > 0) {
                out.alerts.push(`\ud83d\udea8 ${active.length} active accounts with blacklisted LN address (${out.blacklistedLnHits.length} total)`);
            }
        } catch (e) {}

        res.json(out);
    } catch (e) {
        console.error('[watchlistCheck] error:', e);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// =============================================
// AUDIT WITHDRAWALS - Admin endpoint for monitoring blocked accounts & investigating withdrawal clusters
// =============================================
exports.auditWithdrawals = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('auditWithdrawals') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;

    try {
        const out = { blockedAccounts: [], recentWithdrawals: [], ipClusters: [], fingerprintClusters: [] };

        // 1. Find all satsDisabled accounts and their withdrawal history
        const blockedSnap = await db.collection('users').where('satsDisabled', '==', true).get();
        for (const doc of blockedSnap.docs) {
            const d = doc.data();
            const uid = doc.id;
            const record = {
                uid: uid.substring(0, 8),
                uidFull: uid,
                username: d.username || null,
                email: d.email || null,
                points: d.points || 0,
                satsDisabled: true,
                withdrawals: []
            };
            // Pull ALL withdrawal history for this blocked account
            const wSnap = await db.collection('users').doc(uid).collection('sats_withdrawals').orderBy('timestamp', 'desc').limit(50).get();
            wSnap.forEach(w => {
                const wd = w.data();
                record.withdrawals.push({
                    amount: wd.amount || wd.sats || 0,
                    pointsUsed: wd.pointsUsed || 0,
                    timestamp: wd.timestamp && wd.timestamp.toDate ? wd.timestamp.toDate().toISOString() : null,
                    invoice: wd.invoice || null,
                    preimage: wd.preimage ? wd.preimage.substring(0, 16) + '...' : null
                });
            });
            out.blockedAccounts.push(record);
        }

        // 1b. [VULN-7 FIX] Find accounts banned in faucet_ledger but NOT in user doc
        //     (delete+recreate evaders who still have a ledger ban)
        const ledgerBannedSnap = await db.collection('faucet_ledger').where('banned', '==', true).get();
        for (const ldoc of ledgerBannedSnap.docs) {
            const uid = ldoc.id;
            // Skip if already in blockedAccounts from user-doc query
            if (out.blockedAccounts.some(a => a.uidFull === uid)) continue;
            const ld = ldoc.data();
            out.blockedAccounts.push({
                uid: uid.substring(0, 8),
                uidFull: uid,
                username: null, // user doc was deleted
                email: null,
                points: null,
                satsDisabled: 'ledger-only (user doc recreated)',
                ban_reason: ld.ban_reason || 'ledger ban',
                withdrawals: []
            });
        }

        // 2. Query recent withdrawals from faucet_invoices (global log)
        const daysBack = parseInt(req.query.days || '7');
        const since = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
        // Failed (refunded) claims keep their record, so they are filtered page by
        // page and can't push real payouts out of the 200-row window.
        const auditWindow = await require('./src/faucetRelease').collectWithdrawalWindow(async (after) => {
            let q = db.collection('faucet_invoices').where('ts', '>=', since).orderBy('ts', 'desc');
            if (after) q = q.startAfter(after);
            return (await q.limit(200).get()).docs;
        }, { want: 200, maxPages: 10 });
        auditWindow.withdrawals.forEach(id => {
            out.recentWithdrawals.push({
                uid: id.uid ? id.uid.substring(0, 8) : 'unknown',
                uidFull: id.uid || 'unknown',
                amount: id.amount || 0,
                timestamp: id.ts && id.ts.toDate ? id.ts.toDate().toISOString() : null
            });
        });
        out.failedClaims = auditWindow.failed.slice(0, 200).map(id => ({
            uid: id.uid ? id.uid.substring(0, 8) : 'unknown',
            amount: id.amount || 0,
            failKind: id.failKind || '',
            released: id.released === true,
            timestamp: id.ts && id.ts.toDate ? id.ts.toDate().toISOString() : null
        }));
        out.failedClaimCount = auditWindow.failed.length;
        out.withdrawalWindowTruncated = auditWindow.truncated;

        // 3. Check faucet_ip_log for multi-account IPs
        const ipSnap = await db.collection('faucet_ip_log').where('claimCount', '>=', 3).limit(50).get();
        ipSnap.forEach(ip => {
            const ipd = ip.data();
            out.ipClusters.push({
                ip: ip.id.replace(/_/g, '.'),
                uids: (ipd.uids || []).map(u => u.substring(0, 8)),
                uidsFull: ipd.uids || [],
                claimCount: ipd.claimCount || 0,
                lastClaim: ipd.lastClaim && ipd.lastClaim.toDate ? ipd.lastClaim.toDate().toISOString() : null
            });
        });

        // 4. Check faucet_fingerprints for multi-account fingerprints
        const fpSnap = await db.collection('faucet_fingerprints').where('claimCount', '>=', 3).limit(50).get();
        fpSnap.forEach(fp => {
            const fpd = fp.data();
            out.fingerprintClusters.push({
                fingerprint: fp.id.substring(0, 12) + '...',
                uids: (fpd.uids || []).map(u => u.substring(0, 8)),
                uidsFull: fpd.uids || [],
                claimCount: fpd.claimCount || 0,
                lastClaim: fpd.lastClaim && fpd.lastClaim.toDate ? fpd.lastClaim.toDate().toISOString() : null
            });
        });

        // 5. Summary
        out.summary = {
            totalBlockedAccounts: blockedSnap.size,
            totalWithdrawalsInPeriod: out.recentWithdrawals.length,
            failedClaimsInPeriod: out.failedClaimCount || 0,
            blockedAccountsWithWithdrawals: out.blockedAccounts.filter(a => a.withdrawals.length > 0).length,
            multiAccountIPs: out.ipClusters.length,
            multiAccountFingerprints: out.fingerprintClusters.length,
            periodDays: daysBack
        };

        res.json(out);
    } catch (e) {
        console.error('[auditWithdrawals] error:', e);
        res.status(500).json({ error: 'Internal server error' });
    }
});

// =============================================
// TCTV Presence Aggregation - Scalable Live Viewer Counter
// Once a minute.
//   Live count: presence docs whose server timestamp `ts` is inside the last
//   90 seconds (single-field range). One aggregate doc at tctv_counts/live.
//   That write is skipped when the per-station counts did not change.
//   Peak: max of this run's concurrent total, stored on tctv_stats/peak.
//   A stored peak is never lowered and never replaced with a smaller total.
//   Views: manual tune docs in tctv_view_days (deterministic id, one per
//   viewer + channel + UTC day). This job folds only docs with `ts` after
//   the saved cursor, marks them counted, and increments tctv_stats/views.
//   It does not scan either collection and does not reset a stored total.
//   Deletes up to 100 stale presence docs and, once an hour, up to 100 tune
//   docs older than 3 days.
// =============================================
exports.tctvAggregatePresence = onSchedule({
    schedule: 'every 1 minutes',
    timeZone: 'UTC',
    retryCount: 0,
}, async (event) => {
    const tctvPresence = require('./tctv-presence-lib');
    try {
        const now = Date.now();
        const freshStart = admin.firestore.Timestamp.fromMillis(now - tctvPresence.FRESH_MS);
        const freshEnd = admin.firestore.Timestamp.fromMillis(now + tctvPresence.FUTURE_SKEW_MS);
        const staleBefore = admin.firestore.Timestamp.fromMillis(now - tctvPresence.STALE_MS);

        // Range on one field uses the single-field index on ts.
        // Far-future timestamps stay out of this query.
        const presenceSnap = await db.collection('tctv_presence')
            .where('ts', '>=', freshStart)
            .where('ts', '<=', freshEnd)
            .get();

        const counts = {};
        presenceSnap.forEach(doc => {
            tctvPresence.accumulatePresence(counts, doc.data() || {}, now);
        });

        const total = Object.keys(counts).reduce((sum, id) => sum + counts[id], 0);
        const countRef = db.collection('tctv_counts').doc('live');
        const existing = await countRef.get();
        const prev = existing.exists && existing.data() && existing.data().stations && typeof existing.data().stations === 'object'
            ? existing.data().stations
            : null;
        let wrote = false;
        if (!existing.exists || !tctvPresence.stationCountsEqual(prev, counts)) {
            await countRef.set({
                stations: counts,
                total: total,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            wrote = true;
        }

        // Bounded. Docs with no timestamp `ts` are left for functions/cleanup-tctv-presence.js.
        let deleted = 0;
        const staleSnap = await db.collection('tctv_presence')
            .where('ts', '<', staleBefore)
            .orderBy('ts', 'asc')
            .limit(tctvPresence.STALE_DELETE_LIMIT)
            .get();
        if (!staleSnap.empty) {
            const batch = db.batch();
            staleSnap.forEach(doc => {
                batch.delete(doc.ref);
                deleted++;
            });
            await batch.commit();
        }

        let viewsAdded = 0;
        let peakWrote = false;
        try {
            const peakRef = db.collection('tctv_stats').doc('peak');
            const peakPayloadTs = admin.firestore.FieldValue.serverTimestamp();
            peakWrote = await db.runTransaction(async (tx) => {
                const peakSnap = await tx.get(peakRef);
                const storedPeak = peakSnap.exists && peakSnap.data() ? peakSnap.data().peak : null;
                const peakNext = tctvPresence.nextPeak(peakSnap.exists ? storedPeak : null, total);
                if (peakNext == null) return false;
                const peakPayload = { peak: peakNext, ts: peakPayloadTs };
                if (peakSnap.exists) tx.update(peakRef, peakPayload);
                else tx.set(peakRef, peakPayload);
                return true;
            });
        } catch (peakErr) {
            console.error('[TCTV] peak error:', peakErr.message);
        }

        try {
            const cursorRef = db.collection('tctv_stats').doc('view_cursor');
            const cursorSnap = await cursorRef.get();
            const savedCursor = cursorSnap.exists && cursorSnap.data() && typeof cursorSnap.data().ms === 'number'
                ? cursorSnap.data().ms
                : null;
            const cursorMs = savedCursor == null ? now - tctvPresence.VIEW_LOOKBACK_MS : savedCursor;
            const tuneSnap = await db.collection('tctv_view_days')
                .where('ts', '>', admin.firestore.Timestamp.fromMillis(cursorMs))
                .orderBy('ts', 'asc')
                .limit(tctvPresence.VIEW_FOLD_LIMIT)
                .get();

            const tuneDocs = tuneSnap.docs;
            let newestMs = null;
            if (tuneDocs.length) {
                const viewRef = db.collection('tctv_stats').doc('views');
                const expiresAt = admin.firestore.Timestamp.fromMillis(now + tctvPresence.VIEW_TTL_MS);
                viewsAdded = await db.runTransaction(async (tx) => {
                    const viewsSnap = await tx.get(viewRef);
                    const freshRefs = [];
                    for (let i = 0; i < tuneDocs.length; i++) {
                        const fresh = await tx.get(tuneDocs[i].ref);
                        const data = fresh.exists ? (fresh.data() || {}) : null;
                        if (!tctvPresence.validViewDoc(data, tuneDocs[i].id, now)) continue;
                        freshRefs.push(tuneDocs[i].ref);
                    }
                    const storedCount = viewsSnap.exists && viewsSnap.data() ? viewsSnap.data().count : null;
                    const next = tctvPresence.addedViews(viewsSnap.exists ? storedCount : null, freshRefs.length);
                    if (next == null) return 0;
                    for (let i = 0; i < freshRefs.length; i++) {
                        tx.update(freshRefs[i], { counted: true, expiresAt: expiresAt });
                    }
                    const viewPayload = {
                        count: admin.firestore.FieldValue.increment(freshRefs.length),
                        ts: admin.firestore.FieldValue.serverTimestamp(),
                    };
                    // increment keeps an admin-corrected total and only adds
                    // new tunes. A missing doc is created at the new-tune count.
                    if (viewsSnap.exists) tx.update(viewRef, viewPayload);
                    else tx.set(viewRef, {
                        count: next,
                        ts: admin.firestore.FieldValue.serverTimestamp(),
                    });
                    return freshRefs.length;
                });
                newestMs = tctvPresence.timestampMillis(tuneDocs[tuneDocs.length - 1].data() && tuneDocs[tuneDocs.length - 1].data().ts);
            }

            const nextCursor = tctvPresence.advanceViewCursor(
                savedCursor,
                now,
                newestMs,
                tuneDocs.length,
                tctvPresence.VIEW_FOLD_LIMIT
            );
            if (savedCursor == null || nextCursor !== savedCursor) {
                await cursorRef.set({
                    ms: nextCursor,
                    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                });
            }

            // Hourly. Tune docs older than the retain window are deleted by
            // the same ts index. Missing or non-timestamp ts is left alone.
            if (new Date(now).getUTCMinutes() === 0) {
                const oldBefore = admin.firestore.Timestamp.fromMillis(now - tctvPresence.VIEW_RETAIN_MS);
                const oldSnap = await db.collection('tctv_view_days')
                    .where('ts', '<', oldBefore)
                    .orderBy('ts', 'asc')
                    .limit(tctvPresence.STALE_DELETE_LIMIT)
                    .get();
                if (!oldSnap.empty) {
                    const batch = db.batch();
                    oldSnap.forEach(doc => batch.delete(doc.ref));
                    await batch.commit();
                }
            }
        } catch (viewErr) {
            console.error('[TCTV] views error:', viewErr.message);
        }

        console.log('[TCTV] fresh=' + presenceSnap.size + ' stations=' + Object.keys(counts).length + ' viewers=' + total + ' wrote=' + wrote + ' deleted=' + deleted + ' viewsAdded=' + viewsAdded + ' peakWrote=' + peakWrote);
        return null;
    } catch (e) {
        console.error('[TCTV] Aggregation error:', e.message);
        return null;
    }
});

// ==========================================
// PROOF OF WALK (STRAVA INTEGRATION)
// ==========================================

// Step 1: generate a server-side CSRF nonce tied to the authenticated uid.
// Frontend calls this BEFORE redirecting to Strava; uses the returned nonce
// as `state=` instead of the raw uid so the callback can't be forged.
exports.stravaInitAuth = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    const provider = (context.auth.token.firebase || {}).sign_in_provider || '';
    if (provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot connect Strava');
    }
    const crypto = require('crypto');
    const nonce = crypto.randomBytes(32).toString('hex'); // 256-bit unguessable
    const expiresAt = Date.now() + 10 * 60 * 1000;       // 10-minute TTL
    await db.collection('strava_nonces').doc(nonce).set({
        uid: context.auth.uid,
        expiresAt,
        createdAt: admin.firestore.FieldValue.serverTimestamp()
    });
    return { nonce };
});

// Step 2: Strava redirects here with ?code=...&state=<nonce>.
// We look up the nonce server-side, extract the real uid, delete it
// (one-time use), then proceed with the token exchange.
exports.stravaAuth = functionsV1.runWith({ secrets: [stravaClientSecretParam], serviceAccount: runtimeSa('stravaAuth') }).https.onRequest(async (req, res) => {
    try {
        const code  = req.query.code;
        const nonce = req.query.state; // server-issued nonce, NOT a raw uid

        if (!code || !nonce) {
            return res.redirect('https://bitcoineducation.quest/#explore?strava=error-missing-params');
        }

        // Fail before consuming the one-time nonce so the user can retry later.
        if (await killSwitchIsOn()) {
            return res.redirect('https://bitcoineducation.quest/#explore?strava=offline');
        }

        // Validate nonce: fetch, delete immediately (replay-safe), then verify TTL
        const nonceRef = db.collection('strava_nonces').doc(nonce);
        const nonceDoc = await nonceRef.get();
        if (!nonceDoc.exists) {
            return res.redirect('https://bitcoineducation.quest/#explore?strava=error-invalid-state');
        }
        const { uid, expiresAt } = nonceDoc.data();
        await nonceRef.delete(); // consume before any network I/O — prevents replay on timeout
        if (!uid || Date.now() > expiresAt) {
            return res.redirect('https://bitcoineducation.quest/#explore?strava=error-expired-state');
        }

        const client_id = process.env.STRAVA_CLIENT_ID;
        const client_secret = stravaClientSecret();

        if (!client_id || !client_secret) {
            console.error('[stravaAuth] Strava client id or secret is not configured');
            return res.redirect('https://bitcoineducation.quest/#explore?strava=config-error');
        }

        const response = await fetch('https://www.strava.com/api/v3/oauth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_id: client_id,
                client_secret: client_secret,
                code: code,
                grant_type: 'authorization_code'
            })
        });

        const data = await response.json();

        if (data.access_token) {
            await db.collection('users').doc(uid).collection('integrations').doc('strava').set({
                access_token: data.access_token,
                refresh_token: data.refresh_token,
                expires_at: data.expires_at,
                athlete_id: data.athlete ? data.athlete.id : null,
                athlete_name: data.athlete ? (data.athlete.firstname + ' ' + data.athlete.lastname).trim() : 'Athlete',
                athlete_profile: data.athlete ? data.athlete.profile : '',
                updated_at: admin.firestore.FieldValue.serverTimestamp()
            });
            await grantServerTickets(uid, 'strava_connect_ticket', {
                athleteId: data.athlete && data.athlete.id,
            });
            return res.redirect('https://bitcoineducation.quest/#explore?strava=success');
        } else {
            console.error("Strava exchange error:", data);
            return res.redirect('https://bitcoineducation.quest/#explore?strava=error-exchange');
        }
    } catch (e) {
        console.error('Strava Auth Error:', e);
        return res.redirect('https://bitcoineducation.quest/#explore?strava=error');
    }
});

exports.syncStravaWalks = functionsV1.runWith({ secrets: [stravaClientSecretParam], serviceAccount: runtimeSa('syncStravaWalks') }).https.onCall(async (data, context) => {
    console.log('[POW] syncStravaWalks called');
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be logged in');
    const uid = context.auth.uid;
    console.log('[POW] uid:', uid);

    const stravaRef = db.collection('users').doc(uid).collection('integrations').doc('strava');
    const stravaDoc = await stravaRef.get();
    if (!stravaDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Strava not connected');

    let tokenData = stravaDoc.data();
    let access_token = tokenData.access_token;
    console.log('[POW] token expires_at:', tokenData.expires_at, 'now:', Math.floor(Date.now()/1000));

    // Refresh token if expired (buffer of 5 mins)
    if (Date.now() / 1000 > (tokenData.expires_at - 300)) {
        const resp = await fetch('https://www.strava.com/api/v3/oauth/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_id: process.env.STRAVA_CLIENT_ID,
                client_secret: stravaClientSecret(),
                refresh_token: tokenData.refresh_token,
                grant_type: 'refresh_token'
            })
        });
        const refreshed = await resp.json();
        if (refreshed.access_token) {
            access_token = refreshed.access_token;
            await stravaRef.update({
                access_token: refreshed.access_token,
                refresh_token: refreshed.refresh_token,
                expires_at: refreshed.expires_at
            });
        } else {
            throw new functionsV1.https.HttpsError('permission-denied', 'Strava auth expired, please reconnect');
        }
    }

    // Fetch recent activities
    const actResp = await fetch('https://www.strava.com/api/v3/athlete/activities?per_page=30', {
        headers: { 'Authorization': `Bearer ${access_token}` }
    });
    const activities = await actResp.json();
    console.log('[POW] Strava returned', Array.isArray(activities) ? activities.length + ' activities' : JSON.stringify(activities).substring(0, 200));
    if (!Array.isArray(activities)) {
        console.error('[POW] Strava API Failed', activities);
        throw new functionsV1.https.HttpsError('internal', 'Strava API failed: ' + JSON.stringify(activities).substring(0, 100));
    }

    let totalPoints = 0;
    let syncedCount = 0;
    let powPointsBefore = 0;
    const results = [];

    const userRef = db.collection('users').doc(uid);
    const statsRef = userRef.collection('proof_of_walk_stats').doc('daily');
    const ledgerRef = db.collection('faucet_ledger').doc(uid);
    const walk = require('./src/proofOfWalk');
    const { rewardBlocked } = require('./src/cipherClaim');
    const { applyDailyXp } = require('./src/applyDailyXp');

    // Filter eligible activities first
    const eligible = activities.filter(act => walk.WALK_TYPES.includes(act.type));
    if (eligible.length === 0) return { success: true, synced: 0, pointsEarned: 0, activities: [] };

    // Atomic transaction - all reads first, then all writes (Firestore requirement).
    // Several past dates can arrive in one sync. Their XP is summed and tapered
    // once against today's shared counter. Anything over the cap is dropped.
    await db.runTransaction(async (transaction) => {
        totalPoints = 0;
        syncedCount = 0;
        results.length = 0;

        const dailyDoc = await transaction.get(statsRef);
        const userDoc = await transaction.get(userRef);
        const ledgerDoc = await transaction.get(ledgerRef);
        const actRefs = [];
        const actDocs = [];
        for (const act of eligible) {
            const ref = userRef.collection('proof_of_walk').doc(act.id.toString());
            actRefs.push(ref);
            actDocs.push(await transaction.get(ref));
        }

        const already = {};
        for (let i = 0; i < eligible.length; i++) {
            if (actDocs[i].exists) already[eligible[i].id.toString()] = true;
        }
        const userData = userDoc.exists ? (userDoc.data() || {}) : {};
        powPointsBefore = userData.points || 0;
        const plan = walk.planWalkSync({
            activities: eligible,
            already: already,
            dailyData: dailyDoc.exists ? (dailyDoc.data() || {}) : { date: '', distance: 0 },
        });
        const blocked = rewardBlocked(userData, ledgerDoc.exists ? (ledgerDoc.data() || {}) : {});
        const walkDay = getOffsetDateKey();
        const grant = await applyDailyXp(uid, blocked ? 0 : plan.rawPoints, transaction, {
            day: walkDay,
            userRef: userRef,
            user: userData,
            now: Date.now(),
        });

        // A ban pays nothing and does not consume the activities.
        // A full daily cap still records them so the extra XP is not saved for later.
        if (blocked || plan.synced === 0) return;

        const refById = {};
        for (let i = 0; i < eligible.length; i++) refById[eligible[i].id.toString()] = actRefs[i];
        plan.rows.forEach(function (row) {
            results.push(row);
            transaction.set(refById[row.id], {
                distance: row.distance,
                points_awarded: row.points,
                date: row.date,
                type: row.type,
                created_at: admin.firestore.FieldValue.serverTimestamp()
            });
        });
        transaction.set(statsRef, plan.dailyData);
        totalPoints = grant.awarded;
        syncedCount = plan.synced;
        if (grant.awarded > 0) {
            transaction.update(userRef, {
                points: admin.firestore.FieldValue.increment(grant.awarded),
                weeklyXP: admin.firestore.FieldValue.increment(grant.awarded),
                monthlyXP: admin.firestore.FieldValue.increment(grant.awarded),
            });
            transaction.set(grant.dailyRef, {
                total: grant.dailyXp,
                lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
        }
    });

    console.log('[POW] Done. synced:', syncedCount, 'pts:', totalPoints);
    if (syncedCount > 0) {
        try { await require('./src/powBadges').grantForUser(db, admin, uid, Date.now()); }
        catch (e) { console.warn('[POW] badges', e && e.message); }
    }
    if (totalPoints > 0) {
        await rewardNotify.safeCommit(db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
            uid: uid,
            onceKey: 'walk_' + Date.now(),
            xp: totalPoints,
            sourceLabel: 'Proof of Walk',
            icon: '👟',
            pointsBefore: powPointsBefore,
            pointsDelta: totalPoints,
        }));
    }
    return { success: true, synced: syncedCount, pointsEarned: totalPoints, activities: results };
});
exports.adminLookupUser = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('adminLookupUser') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    await logAdminAction(req, 'adminLookupUser', { q: req.query.q });
    try {
        let q = req.query.q;
        let snap1 = await db.collection('users').where('email', '==', q).get();
        let snap2 = await db.collection('users').where('displayName', '==', q).get();
        let out = [];
        snap1.forEach(d => out.push({uid: d.id, ...d.data()}));
        snap2.forEach(d => { if (!out.find(x => x.uid === d.id)) out.push({uid: d.id, ...d.data()}); });
        res.json(out);
    } catch(e) { console.error('[adminLookupUser] error:', e); res.status(500).json({error: 'Internal server error'}); }
});
exports.adminQueryUsers = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('adminQueryUsers') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    await logAdminAction(req, 'adminQueryUsers', { q: req.query.q });
    try {
        let snap = await db.collection('users').get();
        let matches = [];
        let q = req.query.q ? req.query.q.toLowerCase() : '';
        snap.forEach(d => {
            let u = d.data();
            if (q) {
                if ((u.email && u.email.toLowerCase().includes(q)) || (u.displayName && u.displayName.toLowerCase().includes(q)) || d.id === q) {
                    matches.push({uid: d.id, email: u.email, displayName: u.displayName, points: u.points, flags: u.flagged, ban_reason: u.ban_reason, withdraw_disabled: u.withdrawals_disabled, ip: u.known_ips});
                }
            }
        });
        res.json(matches);
    } catch(e) { console.error('[adminQueryUsers] error:', e); res.status(500).json({error: 'Internal server error'});}
});
// [VULN-7 FIX] adminBanUser — sets ban flags in BOTH user doc and faucet_ledger atomically.
// The ledger ban survives user-doc deletion (faucet_ledger is write:false for clients).
exports.adminBanUser = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('adminBanUser') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
        const uid = req.query.uid;
        const reason = (req.query.reason || 'admin ban').substring(0, 200);
        if (!uid) return res.status(400).json({error: 'uid required'});
        await logAdminAction(req, 'adminBanUser', { uid, reason });
        const batch = db.batch();
        batch.update(db.collection('users').doc(uid), {
            withdrawals_disabled: true,
            satsDisabled: true,
            flagged: true,
            ban_reason: reason,
        });
        // Mirror into server-only ledger so delete+recreate can't shake the ban
        batch.set(db.collection('faucet_ledger').doc(uid), {
            banned: true,
            ban_reason: reason,
            bannedAt: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
        await batch.commit();
        console.log('[adminBanUser] Banned uid:', uid, 'reason:', reason);
        res.json({success: true, uid});
    } catch(e) { console.error('[adminBanUser] error:', e); res.status(500).json({error: 'Internal server error'});}
});

exports.adminUnbanUser = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('adminUnbanUser') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
        const uid = req.query.uid;
        if (!uid) return res.status(400).json({error: 'uid required'});
        await logAdminAction(req, 'adminUnbanUser', { uid });
        // [VULN-7 FIX] Unban atomically in both user doc AND faucet_ledger.
        // Both must be cleared so a re-banned user can't exploit a stale ledger state.
        // The closed window is appended in the same transaction as the clear,
        // so a concurrent ban or unban cannot drop the history entry.
        const certBonus = require('./src/certBonus');
        const faucetRef = db.collection('faucet_ledger').doc(uid);
        const userRef = db.collection('users').doc(uid);
        await db.runTransaction(async (tx) => {
            const faucetSnap = await tx.get(faucetRef);
            const faucet = faucetSnap.exists ? (faucetSnap.data() || {}) : {};
            const banHistory = certBonus.banHistoryAfterUnban(faucet, Date.now());
            tx.update(userRef, {
                withdrawals_disabled: false,
                satsDisabled: false,
                flagged: false,
                flag_reason: admin.firestore.FieldValue.delete(),
                ban_reason: admin.firestore.FieldValue.delete(),
                _pendingClaim: admin.firestore.FieldValue.delete(),
                _pendingClaimAt: admin.firestore.FieldValue.delete(),
            });
            // Clear the ledger ban. set+merge so the doc is created if it doesn't exist yet.
            tx.set(faucetRef, {
                banned: false,
                ban_reason: admin.firestore.FieldValue.delete(),
                bannedAt: admin.firestore.FieldValue.delete(),
                banHistory: banHistory,
            }, { merge: true });
        });
        res.json({success: true, uid});
    } catch(e) { console.error('[adminUnbanUser] error:', e); res.status(500).json({error: 'Internal server error'});}
});

// ===== RAID BOSS =====
const { scheduleRaidBoss, scheduleRaidBossCatchup, scheduleRaidForumCredit } = require('./src/scheduleRaidBoss');
const { contributeRaid } = require('./src/contributeRaid');
exports.scheduleRaidBoss = scheduleRaidBoss;
exports.scheduleRaidBossCatchup = scheduleRaidBossCatchup;
exports.scheduleRaidForumCredit = scheduleRaidForumCredit;
exports.contributeRaid = contributeRaid;

// ===== SATOSHI'S FAVOR =====
const { contributeFavor, hashForFavor, checkFavorState, getFavorHashes, syncCycleToTop10, backfillFactionTotals, getFactionTotals, getSmallerFaction, resetExpiredFavor } = require('./src/satoshiFavor');
exports.contributeFavor = contributeFavor;
exports.hashForFavor = hashForFavor;
exports.checkFavorState = checkFavorState;
exports.getFavorHashes = getFavorHashes;
exports.syncCycleToTop10 = syncCycleToTop10;
exports.backfillFactionTotals = backfillFactionTotals;
exports.getFactionTotals = getFactionTotals;
exports.getSmallerFaction = getSmallerFaction;

// Scheduled job: Satoshi's Favor difficulty retarget. Checks every 30 minutes
// whether a new epoch has filled 5/5 since payout_config/favorDifficulty
// .lastRetargetEpoch. Only then it moves the target, Bitcoin-style: aim one
// 21,000-sat epoch per 14 days, max 4x either way per closed epoch (applied
// in order if several closed between runs). No time-based retarget. Budget:
// 100,000 sats/month = 45,000 Favor + 55,000 everything else; other payouts
// do not feed the formula. Pays nothing. Idempotent per epoch.
exports.favorDifficultyRetarget = onSchedule({ schedule: '*/30 * * * *', timeZone: 'America/New_York' }, async () => {
    const result = await require('./src/favorDifficulty').runRetarget(db, admin, Date.now());
    console.log('[SF-RETARGET]', JSON.stringify(result));
});

// Favor per-block self-claim (Phil, Nov 14 2026): no admin approve step.
// Winners claim each archived block themselves; see src/favorBlockClaims.js.
const favorBlockClaimFns = require('./src/favorBlockClaimsFns').factory(functionsV1, { db: db, admin: admin });
exports.claimFavorBlock = favorBlockClaimFns.claimFavorBlock;
exports.myFavorEpochClaims = favorBlockClaimFns.myFavorEpochClaims;
exports.adminSetFavorClaims = favorBlockClaimFns.adminSetFavorClaims;
exports.adminFreezeFavorEpoch = favorBlockClaimFns.adminFreezeFavorEpoch;
exports.adminResolveFavorReview = favorBlockClaimFns.adminResolveFavorReview;

// Payout reconciliation (live since #365 shipped Nov 18, 2026): ledger match, stuck-paying
// flags, optional wallet listing behind config/payoutReconcile.listWallet.
// Binds no wallet secret.
const payoutReconcileFns = require('./src/payoutReconcile').factory(functionsV1, {
    db: db, admin: admin, onSchedule: onSchedule,
});
exports.reconcilePayouts = payoutReconcileFns.reconcilePayouts;

// Scheduled job: auto-reset expired Satoshi's Favor every minute (even with 0 users online).
// The same private minute job posts the one ending heads-up. No public invoker.
const { announceFavorEnding } = require('./src/favorEndingAnnounce');
exports.satoshiFavorAutoReset = onSchedule({ schedule: '* * * * *', timeZone: 'UTC' }, async (event) => {
    try {
        const result = await resetExpiredFavor();
        if (result && result.reset) {
            console.log('[SF-CRON] Auto-reset expired favor at', new Date().toISOString());
        }
    } catch (e) {
        console.warn('[SF-CRON] reset failed:', e.message);
    }
    try {
        await announceFavorEnding(db, admin, Date.now());
    } catch (e) {
        console.error('[SF ENDING] announce failed');
        throw e;
    }
});

// ===== TELEGRAM REACTION BRIDGE =====
const { handleTelegramReaction, setTelegramWebhook } = require('./src/handleTelegramReaction');
exports.handleTelegramWebhook = handleTelegramReaction;
exports.setTelegramWebhook = setTelegramWebhook;

// ===== DONATE XP FOR CHARITY =====
exports.donatePoints = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth || !context.auth.uid) throw new functionsV1.https.HttpsError('unauthenticated', 'Sign in to donate.');
    if (context.auth.token.firebase && context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Create an account to donate.');
    }

    const uid = context.auth.uid;
    const amount = Math.floor(Number(data.amount));
    const anonymous = data.anonymous === true;

    if (!amount || amount < 1) throw new functionsV1.https.HttpsError('invalid-argument', 'Donation must be at least 1 point.');
    if (amount > 1000000) throw new functionsV1.https.HttpsError('invalid-argument', 'Donation too large.');

    const db = admin.firestore();
    const userRef = db.collection('users').doc(uid);
    const statsRef = db.collection('charity_stats').doc('global');
    const donationRef = db.collection('charity_donations').doc();

    // Badge tier thresholds -> [minTotal, badgeId, badgePts]
    const DONATION_BADGES = [
        [100,    'donor_100',    50],
        [500,    'donor_500',    150],
        [1000,   'donor_1000',   300],
        [5000,   'donor_5000',   1000],
        [10000,  'donor_10000',  2000],
        [25000,  'donor_25000',  4000],
        [50000,  'donor_50000',  7500],
        [100000, 'donor_100000', 15000],
    ];

    let newBadges = [];
    let bonusPts = 0;
    let donationTicket = 0; // hoisted: read after the transaction in the return value

    await db.runTransaction(async (tx) => {
        const userDoc = await tx.get(userRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found.');
        const u = userDoc.data();

        const points = u.points || 0;
        const pointsClaimed = u.pointsClaimed || 0;
        const pointsDonated = u.pointsDonated || 0;
        const pointsExchanged = u.pointsExchanged || 0;
        const available = points - pointsClaimed - pointsDonated - pointsExchanged - Math.max(0, Number(u.unclaimableXp) || 0);

        // Faction required - donations must be attributed to a side
        if (!u.faction || (u.faction !== 'cyber_hornets' && u.faction !== 'honey_badgers')) {
            throw new functionsV1.https.HttpsError('failed-precondition',
                'You must choose a faction (Cyber Hornets or Honey Badgers) before donating.');
        }

        if (available < amount) {
            throw new functionsV1.https.HttpsError('failed-precondition',
                `Not enough available points. You have ${available.toLocaleString()} pts available.`);
        }

        const newTotal = pointsDonated + amount;

        // Check which badges are newly earned
        const existingBadges = Array.isArray(u.donationBadges) ? u.donationBadges : [];
        for (const [threshold, badgeId, badgePtsAward] of DONATION_BADGES) {
            if (newTotal >= threshold && !existingBadges.includes(badgeId)) {
                newBadges.push(badgeId);
                bonusPts += badgePtsAward;
            }
        }

        const ts = admin.firestore.FieldValue.serverTimestamp();
        const donateRankPrev = await rewardNotify.readRankPrev(tx, db, uid, points, bonusPts);

        // All remaining reads BEFORE any writes (Firestore txn rule).
        const _donateOffsetToday = getOffsetDateKey();
        const donationTicketRef = userRef.collection('daily_action_counts').doc(_donateOffsetToday + '_donate_ticket');
        const donationTicketDoc = await tx.get(donationTicketRef);
        const statsSnap = await tx.get(statsRef);

        // Award 1 orange ticket if donation >= 1000 XP, once per day (5 AM UTC reset)
        donationTicket = 0;
        if (amount >= 1000 && !donationTicketDoc.exists) {
            donationTicket = 1;
        }

        // --- writes below ---
        if (donationTicket > 0) {
            tx.set(donationTicketRef, { awardedAt: admin.firestore.FieldValue.serverTimestamp(), amount });
        }

        const userUpdate = {
            pointsDonated: admin.firestore.FieldValue.increment(amount),
        };
        if (newBadges.length > 0) {
            userUpdate.donationBadges = admin.firestore.FieldValue.arrayUnion(...newBadges);
        }
        if (donationTicket > 0) {
            userUpdate.orangeTickets = admin.firestore.FieldValue.increment(donationTicket);
        }
        // Note: DONATION_BADGES xp is applied via grantFamily AFTER the txn (idempotent).
        // Do not also increment points here or players would be double-credited.
        tx.update(userRef, userUpdate);
        try {
            const donatePlans = rewardNotify.plan({
                uid: uid,
                onceKey: 'donate_' + Date.now(),
                tickets: donationTicket,
                icon: '🧡',
                message: (donationTicket > 0)
                    ? ('Donated ' + amount.toLocaleString('en-US') + ' XP and +' + donationTicket + ' 🎟️')
                    : ('Donated ' + amount.toLocaleString('en-US') + ' XP'),
            });
            newBadges.forEach(function(badgeId) {
                donatePlans.push.apply(donatePlans, rewardNotify.plan({ uid: uid, badgeId: badgeId }));
            });
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), donatePlans);
        } catch (notifyErr) {
            console.warn('[DONATE] reward notify skipped:', notifyErr && notifyErr.message);
        }

        // Write donation record
        tx.set(donationRef, {
            uid: uid,
            username: anonymous ? 'Anonymous' : (u.username || 'Anonymous'),
            faction: u.faction || null,
            amount: amount,
            anonymous: anonymous,
            ts: ts,
        });

        // Update global charity stats (faction totals always recorded)
        const factionKey = u.faction === 'cyber_hornets' ? 'cyber_hornets'
                         : u.faction === 'honey_badgers' ? 'honey_badgers'
                         : 'no_faction';
        // MUST use update() so dot-notation keys are treated as nested field paths.
        // set+merge stores them as literal string keys like "factionTotals.cyber_hornets" instead
        // of merging into the nested factionTotals map — causing the UI to show wrong totals.
        if (!statsSnap.exists) {
            tx.set(statsRef, {
                totalDonated: 0,
                factionTotals: { cyber_hornets: 0, honey_badgers: 0, no_faction: 0 },
                updatedAt: ts,
            });
        }
        const statsUpdate = {
            totalDonated: admin.firestore.FieldValue.increment(amount),
            updatedAt: ts,
            [`factionTotals.${factionKey}`]: admin.firestore.FieldValue.increment(amount),
        };
        tx.update(statsRef, statsUpdate);
    });

    bonusPts = 0;
    try {
        const grants = await grantFamily(db, admin, uid, familyFor('pointsDonated'));
        (grants || []).forEach(function (grant) {
            if (grant && grant.granted) bonusPts += grant.xp || 0;
        });
    } catch (donateBadgeErr) {
        console.warn('[DONATE] badges', donateBadgeErr && donateBadgeErr.message);
    }

    // Defensive return: never throw after the donation transaction commits.
    // A ReferenceError here used to surface as Firebase "internal" while balances
    // already updated (donationTicket historically declared only inside the tx).
    const safeBadges = Array.isArray(newBadges) ? newBadges.filter(function (id) { return typeof id === 'string'; }) : [];
    const safeBonus = Math.max(0, Math.floor(Number(bonusPts) || 0));
    const safeTicket = (donationTicket === 1) ? 1 : 0;
    return { success: true, newBadges: safeBadges, bonusPts: safeBonus, donationTicket: safeTicket };
});

// ===== LEADERBOARD USER SEARCH =====
// The leaderboard boxes call leaderboardRank, not this. searchUsers always
// reads a prefix page plus the top 500 users by points, then runs one count()
// per prefix hit outside that page. That is slow, and the rank is the index
// inside the 500 (ghosts included) or a count that does not use the snapshot
// tiebreak. Weekly and monthly boards are ignored. It stays deployed so older
// pages do not 404, but new clients do not call it.
exports.leaderboardRank = leaderboardRank.leaderboardRank;
exports.searchUsers = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');

    const query = ((data.query || '').trim()).toLowerCase();
    if (!query || query.length < 2) return { users: [], hasMore: false };

    const pageSize = parseInt(data.pageSize) || 10;
    const afterRank = parseInt(data.afterRank) || 0;

    // ── Run both queries in parallel for speed ──────────────────────────────
    // Both read public_profiles, whose points field is the all-time board
    // score (users.points minus guestUnclaimableXp, floored at 0). Order and
    // rank match the board. Single-field queries only, no composite index.
    // Path 1: fast prefix search on username_lower
    // Path 2: top-500 by board score for substring matches and rank
    const PREFIX_LIMIT = 200;
    const SCAN_LIMIT = 500;
    const [prefixSnap, scanSnap] = await Promise.all([
        db.collection('public_profiles')
            .where('username_lower', '>=', query)
            .where('username_lower', '<=', query + '\uf8ff')
            .limit(PREFIX_LIMIT)
            .get(),
        db.collection('public_profiles')
            .where('points', '>', 0)
            .orderBy('points', 'desc')
            .limit(SCAN_LIMIT)
            .get()
    ]);
    const rowsOfSnap = (snap) => { const out = []; snap.forEach(doc => out.push({ id: doc.id, data: doc.data() || {} })); return out; };
    const prefixRows = rowsOfSnap(prefixSnap);
    const scanRows = rowsOfSnap(scanSnap);

    // Prefix matches outside the top 500 get a rank from a count of higher
    // board scores. Same field as the board, so no new index.
    const scanIds = new Set(scanRows.map(r => r.id));
    const needRank = prefixRows.filter(r => !scanIds.has(r.id) && !(r.data && r.data.ghostMode === true) && boardSnapshots.allTimeXp(r.data) > 0);
    const rankFetches = await Promise.all(
        needRank.map(r =>
            db.collection('public_profiles')
                .where('points', '>', boardSnapshots.allTimeXp(r.data))
                .count()
                .get()
                .then(snap => ({ id: r.id, rank: snap.data().count + 1 }))
                .catch(() => ({ id: r.id, rank: null }))
        )
    );
    const extraRanks = new Map();
    rankFetches.forEach(({ id, rank }) => { if (rank !== null) extraRanks.set(id, rank); });

    const merged = boardSnapshots.userSearchEntries(prefixRows, scanRows, query, extraRanks);

    // Pagination by rank cursor
    const page = afterRank > 0 ? merged.filter(u => u.rank > afterRank) : merged;
    const results = page.slice(0, pageSize);
    const hasMore = page.length > pageSize;

    return { users: results, hasMore };
});


// ================================================================
// ⚡ V4V Split Relay — fan-out zap to multiple Lightning recipients
// POST body: { trackId, amountSats }
// Returns: { invoices: [{name, split, amountSats, invoice, qr}], totalSats }
// ================================================================
exports.v4vSplitRelay = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    // SECURITY: auth required — unauthenticated callers could use this as a free SSRF oracle
    // via fetchLnurlInvoice and read internal service responses from the reflected pr field.
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Sign in required.');
    if (context.auth.token.firebase && context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Account required.');
    }
    const uid = context.auth.uid;

    // Rate limit: 10 requests per 60s per user (prevents SSRF enumeration + invoice spam)
    const _v4vRlRef = admin.firestore().collection('rate_limits').doc('v4v_' + uid);
    await admin.firestore().runTransaction(async (tx) => {
        const _rlDoc = await tx.get(_v4vRlRef);
        if (_rlDoc.exists) {
            const { count, windowStart } = _rlDoc.data();
            const age = Date.now() - (windowStart && windowStart.toDate ? windowStart.toDate().getTime() : 0);
            if (age < 60000 && count >= 10) {
                throw new functionsV1.https.HttpsError('resource-exhausted', 'Too many requests. Try again shortly.');
            }
            tx.set(_v4vRlRef, age >= 60000
                ? { count: 1, windowStart: admin.firestore.FieldValue.serverTimestamp() }
                : { count: count + 1, windowStart: _rlDoc.data().windowStart });
        } else {
            tx.set(_v4vRlRef, { count: 1, windowStart: admin.firestore.FieldValue.serverTimestamp() });
        }
    });

    const { trackId, amountSats } = data || {};
    if (!trackId) throw new functionsV1.https.HttpsError('invalid-argument', 'trackId required');
    const amt = Number(amountSats);
    if (!Number.isSafeInteger(amt) || amt < 10 || amt > 1e7) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'amountSats must be a whole number from 10 to 10000000');
    }

    const trackDoc = await admin.firestore().collection('beats_tracks').doc(trackId).get();
    if (!trackDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'Track not found');
    const track    = trackDoc.data();
    if (track.hidden === true) throw new functionsV1.https.HttpsError('not-found', 'Track not found');
    const splits = v4vAlloc.v4vPayableSplits(track.v4vSplits || []);
    if (!splits) {
        throw new functionsV1.https.HttpsError('failed-precondition', 'This track has invalid or no payable V4V splits.');
    }
    const amounts = v4vAlloc.allocateV4vSats(amt, splits);
    if (!amounts) throw new functionsV1.https.HttpsError('failed-precondition', 'Could not allocate this tip across the track\'s V4V splits.');
    const totalSplit = splits.reduce((s, r) => s + r.split, 0);

    // Build invoice requests
    const invoices = [];
    for (let i = 0; i < splits.length; i++) {
        const recipient = splits[i];
        const fraction    = recipient.split / totalSplit;
        const recipSats   = amounts[i];
        const recipMsats  = recipSats * 1000;
        const payType     = recipient.paymentType || 'keysend';
        const ln          = (recipient.lightningAddress || '').trim();
        const nodeAddress = (recipient.nodeAddress || '').trim();
        const customKey   = recipient.customKey   || '';
        const customValue = recipient.customValue || '';

        let paymentRequest = null;
        let keysendData    = null;
        let displayAddress = '';

        if (recipSats >= 1) {
        try {
            if (payType === 'lnaddress' && ln.includes('@')) {
                // Standard LNURL-pay Lightning address — fetch invoice server-side
                paymentRequest = await fetchLnurlInvoice(ln, recipMsats, `V4V: ${beatsCensor(track.title)}`);
                displayAddress = ln;
            } else if (payType === 'keysend_wavlake') {
                // Wavlake keysend — use client-side webln.keysend
                // Return the node info; client handles the actual keysend
                keysendData = { nodeAddress, customKey: customKey || '16180339', customValue, platform: 'wavlake' };
                displayAddress = `Wavlake (${recipient.name})`;
            } else if (payType === 'keysend' && nodeAddress) {
                // Generic keysend node — client-side webln.keysend
                keysendData = { nodeAddress, customKey, customValue };
                displayAddress = nodeAddress.slice(0,16) + '…';
            }
        } catch(e) {
            const domainOnly = String(ln || '').split('@')[1] || '';
            console.error('[v4vSplitRelay] Error for ' + payType + ' domain=' + domainOnly);
        }
        }

        invoices.push({
            name:             recipient.name,
            split:            recipient.split,
            splitPct:         Math.round(fraction * 100),
            amountSats:       recipSats,
            paymentType:      payType,
            lightningAddress: ln,
            displayAddress,
            invoice:          paymentRequest,
            keysend:          keysendData,
            qr:               paymentRequest
                ? await QRCode.toDataURL('lightning:' + paymentRequest, {
                    width: 200,
                    margin: 2,
                    color: { dark: '#ffffff', light: '#1a1a2e' },
                  }).catch(() => null)
                : null,
            canPayLnurl:      !!paymentRequest,
            canKeysend:       !!keysendData,
            canPay:           !!(paymentRequest || keysendData)
        });
    }

    // Log the split event
    try {
        await admin.firestore().collection('beats_v4v_events').add({
            trackId,
            trackTitle:  track.title || '',
            amountSats:  amt,
            splits:      invoices.map(i => ({ name: i.name, sats: i.amountSats, splitPct: i.splitPct })),
            createdAt:   admin.firestore.FieldValue.serverTimestamp()
        });
    } catch(e) { /* non-blocking */ }

    return { invoices, totalSats: amt, trackTitle: track.title };
});

// Helper: fetch LNURL-pay invoice for a Lightning address.
// Same resolver as claimSats: cross-host callbacks are allowed, amounts are
// not clamped, and failures log the domain only.
async function fetchLnurlInvoice(lightningAddress, msats, comment) {
    const normalized = normalizeLnAddress(lightningAddress);
    const host = (normalized.split('@')[1] || '').split(':')[0].toLowerCase();
    const _isPrivateHost = (
        host === 'localhost' ||
        /^127\./.test(host) ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2[0-9]|3[01])\./.test(host) ||
        /^169\.254\./.test(host) ||
        /^::1$/.test(host) ||
        /^fd[0-9a-f]{2}:/i.test(host) ||
        /^\d+\.\d+\.\d+\.\d+$/.test(host)
    );
    if (_isPrivateHost || !host || host.length < 3 || host.indexOf('.') === -1) {
        console.error('[fetchLnurlInvoice] SSRF BLOCKED domain=' + host);
        throw new Error('Invalid Lightning Address domain.');
    }
    await assertPublicHost(host);
    try {
        const resolved = await resolveLnurlInvoice({
            address: normalized,
            msats: msats,
            comment: comment,
        });
        return resolved.pr;
    } catch (e) {
        console.error('[fetchLnurlInvoice] failed domain=' + host);
        throw e;
    }
}

// ===== BACKFILL DONATION FACTION =====
// When a user picks their faction for the first time, attribute any charity
// donations they made under 'no_faction' (or with null faction) to their new faction.
exports.backfillDonationFaction = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth || !context.auth.uid) throw new functionsV1.https.HttpsError('unauthenticated', 'Sign in required.');
    if (context.auth.token.firebase && context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Account required.');
    }

    const uid = context.auth.uid;
    const newFaction = (data.newFaction || '').trim();
    if (newFaction !== 'cyber_hornets' && newFaction !== 'honey_badgers') {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Valid faction required.');
    }

    const db = admin.firestore();

    // Find all this user's donations that have no faction or are 'no_faction'
    const donationsSnap = await db.collection('charity_donations')
        .where('uid', '==', uid)
        .get();

    const toBackfill = [];
    let totalAmount = 0;
    donationsSnap.forEach(doc => {
        const d = doc.data();
        if (!d.faction || d.faction === 'no_faction') {
            toBackfill.push({ ref: doc.ref, amount: d.amount || 0 });
            totalAmount += (d.amount || 0);
        }
    });

    if (toBackfill.length === 0) {
        return { success: true, backfilled: 0, totalAmount: 0 };
    }

    // Batch update: stamp faction on each donation doc + update stats
    const batch = db.batch();
    toBackfill.forEach(({ ref }) => {
        batch.update(ref, { faction: newFaction });
    });

    // Update charity_stats: move amount from no_faction → newFaction
    const statsRef = db.collection('charity_stats').doc('global');
    batch.update(statsRef, {
        [`factionTotals.${newFaction}`]: admin.firestore.FieldValue.increment(totalAmount),
        [`factionTotals.no_faction`]: admin.firestore.FieldValue.increment(-totalAmount),
    });

    await batch.commit();

    console.log(`[CHARITY-BACKFILL] uid=${uid} backfilled ${toBackfill.length} donations (${totalAmount} XP) → ${newFaction}`);
    return { success: true, backfilled: toBackfill.length, totalAmount };
});

// ══════════════════════════════════════════════════════════════════════
// Join dates — dry-run report only.
// Reads Auth metadata.creationTime. Does not write, and does not invent a
// date from points, last login, or a rank estimate. The operator script is
// scripts/backfill-join-dates.js, which is also dry-run only.
// ══════════════════════════════════════════════════════════════════════
exports.backfillJoinDates = functionsV1.runWith({ secrets: [adminTokenSecret], serviceAccount: runtimeSa('backfillJoinDates') }).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
        const snap = await db.collection('users').select('username', ...joinDate.JOIN_KEYS).get();
        const rows = snap.docs.map(function (doc) { return { id: doc.id, data: doc.data() || {} }; });
        const authMap = {};
        let pageToken;
        do {
            const listResult = await admin.auth().listUsers(1000, pageToken);
            listResult.users.forEach(function (user) {
                const ms = joinDate.creationTimeMillis(user.metadata);
                if (ms != null) authMap[user.uid] = ms;
            });
            pageToken = listResult.pageToken;
        } while (pageToken);
        const plan = joinDate.planJoinBackfill(rows, authMap);
        console.log('[backfillJoinDates] dry-run', plan.already, 'set,', plan.wouldStamp.length, 'would stamp,', plan.skippedNoAuth, 'no auth time');
        res.json({
            ok: true,
            dryRun: true,
            writes: false,
            totalDocs: rows.length,
            alreadySet: plan.already,
            wouldStamp: plan.wouldStamp.length,
            skippedNoAuth: plan.skippedNoAuth,
            sample: plan.wouldStamp.slice(0, 10).map(function (row) {
                return { username: row.username || '(no username)', joined: row.iso.slice(0, 10) };
            }),
        });
    } catch (err) {
        console.error('[backfillJoinDates] Error:', err && err.message ? err.message : err);
        res.status(500).json({ error: 'Join date report failed' });
    }
});

// ══════════════════════════════════════════════════════════════════════
// ⏰ FEATURE 3: Weekly/Monthly XP Reset + Ticket Prizes
// ══════════════════════════════════════════════════════════════════════

// Rewards start from July 2026 onwards — skip June entirely.
// Weekly: skip any week that ends before 2026-07-01.
// Monthly: skip any month reset where the completed month is before 2026-07.
// Week labels are ISO week-year (Monday 05:00 UTC), so 2026-W53 and 2027-W01
// do not share a key.
const REWARDS_START_DATE = new Date('2026-07-01T00:00:00Z');

exports.resetWeeklyXP = onSchedule({ schedule: '0 5 * * 1', timeZone: 'UTC', timeoutSeconds: 540 }, async () => {
    const now = new Date();
    const tickets = now < REWARDS_START_DATE ? 0 : 25;
    if (!tickets) console.log('[WEEKLY RESET] Rewards start July 2026. Resetting XP without tickets.');
    const result = await lbPrizes.settleXp(db, admin, {
        period: 'weekly', now: now, tickets: tickets, sendPush: sendUserPush
    });
    console.log('[WEEKLY RESET COMPLETE]', JSON.stringify(result));
    return null;
});

exports.resetMonthlyXP = onSchedule({ schedule: '0 0 1 * *', timeZone: 'UTC', timeoutSeconds: 540 }, async () => {
    const now = new Date();
    const prevMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const tickets = prevMonth < REWARDS_START_DATE ? 0 : 100;
    if (!tickets) console.log('[MONTHLY RESET] Rewards start July 2026. Resetting XP without tickets.');
    const result = await lbPrizes.settleXp(db, admin, {
        period: 'monthly', now: now, tickets: tickets, sendPush: sendUserPush
    });
    console.log('[MONTHLY RESET COMPLETE]', JSON.stringify(result));
    return null;
});

// Quest week: Monday 05:00 UTC, the Eastern week that just ended.
// Quest month: 05:00 UTC on the 1st, after Eastern midnight (04:00 or 05:00 UTC),
// so closedQuestMonthKey is the month that just ended.
exports.payWeeklyQuestLB = onSchedule({ schedule: '0 5 * * 1', timeZone: 'UTC', timeoutSeconds: 540 }, async () => {
    try {
        const result = await lbPrizes.settleQuest(db, admin, {
            period: 'weekly', now: new Date(), sendPush: sendUserPush
        });
        console.log('[QUEST WEEK]', JSON.stringify(result));
    } catch (e) {
        console.error('[QUEST WEEK] failed:', e);
    }
    return null;
});

exports.payMonthlyQuestLB = onSchedule({ schedule: '0 5 1 * *', timeZone: 'UTC', timeoutSeconds: 540 }, async () => {
    try {
        const result = await lbPrizes.settleQuest(db, admin, {
            period: 'monthly', now: new Date(), sendPush: sendUserPush
        });
        console.log('[QUEST MONTH]', JSON.stringify(result));
    } catch (e) {
        console.error('[QUEST MONTH] failed:', e);
    }
    return null;
});

// ══════════════════════════════════════════════════════════════════════
// 🎫 MONTHLY RAFFLE DRAW — runs 1pm ET (18:00 UTC) on the 1st of each month
// Draws a winner from raffleEntries, posts as Nacho in global_chat,
// archives snapshot, then resets all raffleEntries to 0 for the new month.
// ══════════════════════════════════════════════════════════════════════
exports.monthlyRaffleDraw = onSchedule({ schedule: '0 18 1 * *', timeZone: 'UTC' }, async (ctx) => {
    const crypto = require('crypto');
    const now = new Date();
    // monthKey for the month that just ended (previous month)
    const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const monthKey = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, '0')}`;
    const monthLabel = prevMonth.toLocaleString('en-US', { month: 'long', year: 'numeric' });

    console.log(`[RAFFLE DRAW] Running for month: ${monthKey} (${monthLabel})`);

    const snapRef = db.collection('stats').doc('raffle_' + monthKey + '_snapshot');
    const existingDraw = await snapRef.get();
    if (existingDraw.exists) {
        console.log('[RAFFLE DRAW] Snapshot already exists — skipping.');
        return null;
    }

    // 1. Fetch all users with raffleEntries > 0
    const snap = await db.collection('users').where('raffleEntries', '>', 0).get();
    if (snap.empty) {
        console.log('[RAFFLE DRAW] No entries found — skipping draw.');
        return null;
    }

    // 2. Build pool — no exclusions at draw time (multi-account enforcement is done upstream)
    const pool = [];
    snap.forEach(doc => {
        const d = doc.data();
        if (d.withdrawalsDisabled || d.banned === true || d.ban_reason || d.satsDisabled === true) return;
        pool.push({ uid: doc.id, username: d.username || 'Unknown', entries: d.raffleEntries || 0 });
    });

    if (pool.length === 0) {
        console.log('[RAFFLE DRAW] No eligible entries after filtering — skipping.');
        return null;
    }

    const total = pool.reduce((s, e) => s + e.entries, 0);

    // 3. CSPRNG draw with rejection sampling (no modulo bias)
    function secureRandInt(max) {
        const bytesNeeded = Math.ceil(Math.log2(max) / 8) + 1;
        const maxUnbiased = Math.floor(Math.pow(256, bytesNeeded) / max) * max;
        for (let i = 0; i < 1000; i++) {
            const buf = crypto.randomBytes(bytesNeeded);
            let val = 0;
            for (let b = 0; b < bytesNeeded; b++) val = val * 256 + buf[b];
            if (val < maxUnbiased) return val % max;
        }
        return crypto.randomBytes(4).readUInt32BE(0) % max; // fallback
    }

    const pick = secureRandInt(total);
    let cumulative = 0;
    let winner = null;
    for (const entry of pool) {
        cumulative += entry.entries;
        if (pick < cumulative) { winner = entry; break; }
    }

    if (!winner) {
        console.error('[RAFFLE DRAW] Winner selection failed — pool:', pool.length, 'total:', total);
        return null;
    }

    console.log(`[RAFFLE DRAW] Winner: ${winner.username} (${winner.entries} entries, pick #${pick + 1} of ${total})`);

    // 4. Archive snapshot
    const archiveData = {};
    snap.forEach(doc => {
        const d = doc.data();
        archiveData[doc.id] = { username: d.username, entries: d.raffleEntries, excluded: !!d.withdrawalsDisabled };
    });
    let raffleWinCredited = false;
    await db.runTransaction(async function (tx) {
        const again = await tx.get(snapRef);
        const winnerRef = db.collection('users').doc(winner.uid);
        const winnerDoc = await tx.get(winnerRef);
        if (again.exists) return;
        const winnerUser = winnerDoc.exists ? (winnerDoc.data() || {}) : {};
        const winPlan = require('./src/badgeProgress').planRaffleWinner({ user: winnerUser });
        tx.set(snapRef, {
            month: monthKey,
            drawnAt: admin.firestore.FieldValue.serverTimestamp(),
            winner: winner.username,
            winnerUid: winner.uid,
            winningPick: pick + 1,
            totalEligibleEntries: total,
            eligibleEntrants: pool.length,
            allEntrants: archiveData,
        });
        if (!winPlan.skip && winnerDoc.exists) {
            tx.update(winnerRef, { raffleWins: admin.firestore.FieldValue.increment(1) });
            raffleWinCredited = true;
        }
    });
    if (raffleWinCredited) {
        try { await require('./src/badgeCredit').grantIds(db, admin, winner.uid, familyFor('raffleWins')); }
        catch (e) { console.warn('[RAFFLE DRAW] badge', e.message); }
    }

    // 5. Post winner announcement to global_chat as Nacho
    const msg = `🎉🦌 ORANGE TICKET RAFFLE — ${monthLabel.toUpperCase()} RESULTS!\n\nThe draw has been made! 🍊\n\n🏆 THIS MONTH'S WINNER IS...\n\n✨ @${winner.username} ✨\n\nCongratulations! Pick #${pick + 1} out of ${total} — your ${winner.entries} entries delivered! ⚡🎫\n\nPhil will be in touch to arrange your 21,000 sats prize. Make sure your Lightning Address is set in your profile settings!\n\n—\n📊 Draw stats:\n• ${pool.length} eligible entrants · ${total} entries\n• Drawn using cryptographically secure randomness 🔐\n\nKeep stacking those orange tickets — every quest, trivia, spin and daily streak earns you entries next month! 🦌🍊⚡`;

    await db.collection('global_chat').add({
        uid: 'nacho-bot',
        name: '🦌 Nacho',
        text: msg,
        mentionUid: winner.uid,
        isNachoAuto: false,
        ts: admin.firestore.FieldValue.serverTimestamp(),
    });

    console.log('[RAFFLE DRAW] Announcement posted to global_chat.');
    await rewardNotify.safeCommit(db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
        uid: winner.uid,
        onceKey: 'raffle_win_' + monthKey,
        icon: '🏆',
        message: '🏆 You won the ' + monthLabel + ' raffle! Phil will arrange your 21,000 sats prize.',
    }));
    try {
        await sendUserPush(winner.uid, 'rewards', {
            title: 'Raffle win',
            body: 'You won this month\'s Orange Ticket raffle.',
            url: 'https://bitcoineducation.quest/#questhub'
        });
    } catch (e) { console.warn('[RAFFLE DRAW] push failed', e.message); }

    // 6. Reset all raffleEntries to 0 — new month starts clean
    const allWithEntries = await db.collection('users').where('raffleEntries', '>', 0).get();
    if (!allWithEntries.empty) {
        const BATCH_SIZE = 200;
        const docs = allWithEntries.docs;
        for (let i = 0; i < docs.length; i += BATCH_SIZE) {
            const batch = db.batch();
            const raffleTs = admin.firestore.FieldValue.serverTimestamp();
            docs.slice(i, i + BATCH_SIZE).forEach(function(doc) {
                batch.update(doc.ref, { raffleEntries: 0 });
                rewardNotify.apply(batch, db, raffleTs, rewardNotify.plan({
                    uid: doc.id,
                    onceKey: 'raffle_reset_' + monthKey,
                    icon: '🎟️',
                    message: '🎟️ Raffle entries reset for the new month',
                }));
            });
            await batch.commit();
        }
        console.log(`[RAFFLE DRAW] Reset raffleEntries for ${docs.length} users — ${monthKey + 1} raffle is open.`);
    }

    return null;
});

// Count topic comments that are still visible a day after they were posted.
exports.creditMatureTopicComments = onSchedule({
    schedule: '15 5 * * *',
    timeZone: 'UTC',
    timeoutSeconds: 540,
}, async () => {
    const result = await require('./src/badgeCredit').creditMatureTopicComments(db, admin, Date.now(), 400);
    console.log('[topic badges] scanned ' + result.scanned + ', credited ' + result.credited);
    return null;
});

// ══════════════════════════════════════════════════════════════════════
// 🧊 FEATURE 5: Spend Orange Tickets for Streak Freezes
// ══════════════════════════════════════════════════════════════════════

exports.spendTicketsForFreeze = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot purchase freezes');
    }

    const uid = context.auth.uid;
    const amount = Number((data || {}).amount);
    if (amount !== 1 && amount !== 3) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Amount must be 1 or 3');
    }

    // Same prices and hold cap as the Nook shop (single source of truth).
    const freezeItem = require('./src/nookShop').ITEMS[amount === 3 ? 'streak_freeze_3' : 'streak_freeze'];
    const ticketCost = freezeItem.cost;

    const userRef = db.collection('users').doc(uid);
    const result = await db.runTransaction(async (t) => {
        const doc = await t.get(userRef);
        if (!doc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');
        const userData = doc.data();
        const currentTickets = userData.orangeTickets || 0;
        const currentFreezes = userData.streakFreezes || 0;

        if (currentTickets < ticketCost) {
            throw new functionsV1.https.HttpsError('resource-exhausted',
                `Not enough tickets. You have ${currentTickets} but need ${ticketCost}.`);
        }
        if (Math.max(0, currentFreezes) + amount > freezeItem.holdCap) {
            throw new functionsV1.https.HttpsError('resource-exhausted',
                `You can hold up to ${freezeItem.holdCap} streak freezes.`);
        }

        const update = {
            orangeTickets: admin.firestore.FieldValue.increment(-ticketCost),
            streakFreezes: admin.firestore.FieldValue.increment(amount),
            shopPurchases: admin.firestore.FieldValue.increment(1),
        };
        t.update(userRef, update);
        try {
            rewardNotify.apply(t, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: 'freeze_buy_' + Date.now(),
                tickets: -ticketCost,
                freezes: amount,
                sourceLabel: 'buying streak freezes',
                icon: '🧊',
            }));
        } catch (notifyErr) {
            console.warn('[FREEZE] reward notify skipped:', notifyErr && notifyErr.message);
        }
        return {
            newTickets: currentTickets - ticketCost,
            newFreezes: currentFreezes + amount,
        };
    });

    try { await require('./src/badgeCredit').grantIds(db, admin, uid, familyFor('shopPurchases')); }
    catch (e) { console.warn('[FREEZE] badges', e.message); }
    return { success: true, ...result };
});

// ══════════════════════════════════════════════════════════════════════
// 🌍 FEATURE 6: Weekly Community Challenge - progress tracking
// ══════════════════════════════════════════════════════════════════════

// Helper to get current week key (YYYY-WNN)
function _getCurrentWeekKey() {
    const now = new Date();
    const startOfYear = new Date(now.getFullYear(), 0, 1);
    const weekNum = Math.ceil(((now - startOfYear) / 86400000 + startOfYear.getDay() + 1) / 7);
    return `${now.getFullYear()}-W${String(weekNum).padStart(2, '0')}`;
}

// Seed the first community challenge
exports.seedWeeklyChallenge = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth || !context.auth.token.admin) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Admin only');
    }
    const weekKey = data.weekKey || _getCurrentWeekKey();
    await db.collection('weekly_challenges').doc(weekKey).set({
        weekKey,
        title: data.title || 'The Bitcoin Basics Blitz',
        description: data.description || 'Complete quizzes and answer trivia questions as a community this week.',
        goals: data.goals || [
            { type: 'quiz_completions', target: 50, label: '50 Quizzes Completed' },
            { type: 'trivia_answers', target: 200, label: '200 Trivia Answers' },
        ],
        progress: { quiz_completions: 0, trivia_answers: 0 },
        completed: false,
        sfBoostActive: false,
        startDate: data.startDate || '2026-06-30',
        endDate: data.endDate || '2026-07-06',
    }, { merge: true });
    return { success: true, weekKey };
});

// Increment community challenge progress (called from client - quiz completion, trivia correct)
exports.incrementWeeklyChallenge = functionsV1.https.onCall(async (data, context) => {
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    // Block guests. isGuestCaller also checks Auth, so a stale anonymous token
    // after an in-place link is treated as signed in, same as awardPoints.
    if (await guestGate.isGuestCaller(admin, context)) {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot contribute to weekly challenges');
    }
    const uid = context.auth.uid;

    const goalType = (data.goalType || '').replace(/[^a-z_]/g, '').substring(0, 30);
    if (!goalType) throw new functionsV1.https.HttpsError('invalid-argument', 'goalType required');

    const weekKey = _getCurrentWeekKey();
    const challengeRef = db.collection('weekly_challenges').doc(weekKey);
    // Per-user per-goalType contribution cap for this week
    // Stored in a subcollection so the cap check is atomic with the increment.
    const userContribRef = challengeRef.collection('user_contribs').doc(`${uid}_${goalType}`);

    const snap = await challengeRef.get();
    if (!snap.exists) return { success: false, reason: 'No active challenge' };

    const data2 = snap.data();
    if (data2.completed) return { success: false, reason: 'Already completed' };

    // Check if this goal type is valid
    const validGoal = (data2.goals || []).find(g => g.type === goalType);
    if (!validGoal) return { success: false, reason: 'Invalid goal type' };

    // [SECURITY FIX] Per-user cap: no single user can contribute more than 10% of the
    // goal target (min 1, max 50). Previously there was no cap at all — one authenticated
    // user could call in a loop and solo-complete the entire community challenge.
    const userCap = validGoal.userCap || Math.min(50, Math.max(1, Math.ceil(validGoal.target / 10)));

    // Atomic: read user contrib count, enforce cap, increment both in one transaction
    const { alreadyCapped, newContrib } = await db.runTransaction(async (tx) => {
        const contribDoc = await tx.get(userContribRef);
        const currentContrib = contribDoc.exists ? (contribDoc.data().count || 0) : 0;
        if (currentContrib >= userCap) {
            return { alreadyCapped: true, newContrib: currentContrib };
        }
        tx.set(userContribRef, { count: admin.firestore.FieldValue.increment(1) }, { merge: true });
        tx.update(challengeRef, {
            [`progress.${goalType}`]: admin.firestore.FieldValue.increment(1),
            [`participants.${uid}`]: true,
        });
        return { alreadyCapped: false, newContrib: currentContrib + 1 };
    });

    if (alreadyCapped) return { success: false, reason: 'Weekly contribution cap reached for this goal' };

    // Check if all goals completed (re-read)
    const updated = (await challengeRef.get()).data();
    const allDone = (updated.goals || []).every(g => (updated.progress[g.type] || 0) >= g.target);

    if (allDone && !updated.completed) {
        // Activate SF boost + mark complete
        await challengeRef.update({
            completed: true,
            sfBoostActive: true,
            completedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        console.log(`[WEEKLY CHALLENGE] ${weekKey} COMPLETED! SF boost activated.`);
        // Award weekly_hero badge to all participants
        const participants = Object.keys(updated.participants || {});
        for (const puid of participants.slice(0, 500)) { // limit to 500 participants
            try {
                const hero = await awardBadge(db, admin, puid, 'weekly_hero', { verified: true, source: 'weekly_hero' });
                if (hero && hero.granted) {
                    try {
                        await rewardNotify.safeCommit(db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                            uid: puid,
                            badgeId: 'weekly_hero',
                            xp: hero.xp || 0,
                            sourceLabel: 'the weekly challenge',
                            icon: '🏆',
                            onceKey: 'weekly_hero_' + weekKey,
                        }));
                    } catch (notifyErr) { console.warn('[WEEKLY CHALLENGE] notify', notifyErr && notifyErr.message); }
                    try {
                        await sendUserPush(puid, 'rewards', {
                            title: 'Weekly challenge complete',
                            body: 'You earned the weekly hero badge.',
                            url: 'https://bitcoineducation.quest/#questhub'
                        });
                    } catch (pushErr) { console.warn('[WEEKLY CHALLENGE] push failed', pushErr.message); }
                }
            } catch (e) { console.error('[WEEKLY CHALLENGE] participant award error', puid, e); }
        }
    }

    return { success: true, allDone };
});

// ══════════════════════════════════════════════════════════════════════
// 🦌 NACHO'S NOOK — Shop Cloud Functions
// ══════════════════════════════════════════════════════════════════════

// Item catalog lives in ./src/nookShop.js (server is the only price authority).
const nookShop = require('./src/nookShop');
const NOOK_SHOP_ITEMS = nookShop.ITEMS;

exports.getNookShopCatalog = functionsV1.https.onCall(async () => {
    return { items: nookShop.publicCatalog() };
});

exports.spendTickets = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot use the shop');
    }

    const uid = context.auth.uid;
    const itemId = nookShop.cleanId((data || {}).itemId);
    const item = nookShop.getItem(itemId);
    if (!item || item.retired) throw new functionsV1.https.HttpsError('invalid-argument', 'Unknown item.');

    const userRef = db.collection('users').doc(uid);
    const nowMs = Date.now();
    const dayKey = nookShop.offsetDay(nowMs);
    const monthKey = new Date(nowMs).toISOString().slice(0, 7);
    const capDailyRef = item.group && item.dailyCap ? userRef.collection('daily_action_counts').doc(dayKey + '_shop_' + item.group) : null;
    const capMonthRef = item.group && item.monthlyCap ? userRef.collection('daily_action_counts').doc(monthKey + '_shopm_' + item.group) : null;
    // Raffle draw runs 18:00 UTC on the 1st and zeroes everyone's entries.
    // Entries bought on the 1st before the draw finished were drawn in last
    // month's raffle, then wiped, while the shop told the buyer they were in
    // this month's. Hold raffle sales until last month's draw snapshot exists.
    if (item.type === 'raffle' && new Date(nowMs).getUTCDate() === 1) {
        const prev = new Date(Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth() - 1, 1));
        const prevKey = prev.getUTCFullYear() + '-' + String(prev.getUTCMonth() + 1).padStart(2, '0');
        const drawn = await db.collection('stats').doc('raffle_' + prevKey + '_snapshot').get();
        if (!drawn.exists) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'The monthly raffle is being drawn. New entries open at 1 PM ET today.');
        }
    }

    const shopResult = await db.runTransaction(async (tx) => {
        const reads = [tx.get(userRef)];
        if (capDailyRef) reads.push(tx.get(capDailyRef));
        if (capMonthRef) reads.push(tx.get(capMonthRef));
        const snaps = await Promise.all(reads);
        const userDoc = snaps[0];
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');
        const userData = userDoc.data();
        const dailySnap = capDailyRef ? snaps[1] : null;
        const monthSnap = capMonthRef ? snaps[capDailyRef ? 2 : 1] : null;
        const caps = {
            daily: dailySnap && dailySnap.exists ? (dailySnap.data().count || 0) : 0,
            monthly: monthSnap && monthSnap.exists ? (monthSnap.data().count || 0) : 0,
        };

        let p;
        try {
            p = nookShop.plan(itemId, (data || {}).quantity, userData, caps, nowMs);
        } catch (e) {
            if (e.shopCode) throw new functionsV1.https.HttpsError(e.shopCode, e.message);
            throw e;
        }
        const qty = p.qty;
        const totalCost = p.totalCost;
        const currentTickets = userData.orangeTickets || 0;

        const update = {
            orangeTickets: admin.firestore.FieldValue.increment(-totalCost),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        let doubleXpUntil = 0;
        if (item.type === 'doublexp') {
            const addMs = doubleXp.DOUBLE_XP_MS * item.hours * qty;
            doubleXpUntil = doubleXp.extendUntil(doubleXp.untilMillis(userData), nowMs, addMs);
            if (doubleXpUntil - nowMs > item.maxAheadMs) {
                throw new functionsV1.https.HttpsError('resource-exhausted',
                    'Double XP can be stacked up to ' + Math.round(item.maxAheadMs / nookShop.HOUR) + ' hours ahead.');
            }
            update.doubleXpUntil = doubleXpUntil;
            update.doubleXPExpiry = doubleXpUntil;
        }
        if (p.field && p.units > 0) update[p.field] = admin.firestore.FieldValue.increment(p.units);
        if (p.cosmetic) update.ownedCosmetics = admin.firestore.FieldValue.arrayUnion(p.cosmetic);

        const shopPlan = require('./src/badgeProgress').planShopPurchase({ type: item.type, quantity: item.type === 'raffle' ? p.units : qty });
        update.shopPurchases = admin.firestore.FieldValue.increment(shopPlan.shopPurchases);
        if (shopPlan.raffleTickets > 0) update.raffleTicketsBought = admin.firestore.FieldValue.increment(shopPlan.raffleTickets);

        tx.update(userRef, update);
        if (capDailyRef) tx.set(capDailyRef, { count: caps.daily + p.units, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        if (capMonthRef) tx.set(capMonthRef, { count: caps.monthly + p.units, updatedAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });

        if (item.type === 'raffle') {
            const raffleStatRef = db.collection('stats').doc('raffle_' + monthKey);
            tx.set(raffleStatRef, {
                totalEntries: admin.firestore.FieldValue.increment(p.units),
                month: monthKey,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
        }

        tx.set(userRef.collection('shop_purchases').doc(), {
            itemId, itemName: item.name, quantity: qty, units: p.units, cost: totalCost,
            ticketsBefore: currentTickets, ticketsAfter: currentTickets - totalCost,
            type: item.type, ts: admin.firestore.FieldValue.serverTimestamp(),
        });
        tx.set(userRef.collection('notifications').doc(), {
            type: 'shop_purchase',
            title: '🛒 Purchase Complete',
            body: `You spent ${totalCost} 🎫 on ${item.name}. Balance: ${currentTickets - totalCost} tickets.`,
            read: false,
            ts: admin.firestore.FieldValue.serverTimestamp(),
        });
        try {
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: 'shop_' + nowMs,
                tickets: -totalCost,
                icon: '🛒',
                message: '-' + totalCost + ' 🎟️: bought ' + item.name,
            }));
        } catch (notifyErr) {
            console.warn('[SHOP] reward notify skipped:', notifyErr && notifyErr.message);
        }

        const inv = {
            streakFreezes: userData.streakFreezes || 0,
            hashBoosters: userData.hashBoosters || 0,
            hintTokens: userData.hintTokens || 0,
            doubleXPCharges: userData.doubleXPCharges || 0,
            bonusSpins: userData.bonusSpins || 0,
            raffleEntries: userData.raffleEntries || 0,
            secondRigCharges: userData.secondRigCharges || 0,
            spamHasherCharges: userData.spamHasherCharges || 0,
            ownedCosmetics: (userData.ownedCosmetics || []).slice(),
        };
        if (p.field) inv[p.field] = (inv[p.field] || 0) + p.units;
        if (p.cosmetic) inv.ownedCosmetics.push(p.cosmetic);

        return {
            success: true,
            newTickets: currentTickets - totalCost,
            itemId, quantity: qty, itemName: item.name,
            inventory: inv,
            doubleXpUntil: doubleXpUntil,
            minutesLeft: doubleXp.minutesLeft(doubleXpUntil, nowMs),
        };
    });
    try {
        const shopIds = familyFor('shopPurchases').slice();
        if (item.type === 'raffle') shopIds.push.apply(shopIds, familyFor('raffleTicketsBought'));
        await require('./src/badgeCredit').grantIds(db, admin, uid, shopIds);
    } catch (e) { console.warn('[SHOP] badges', e.message); }
    return shopResult;
});

exports.convertPointsToTickets = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot convert XP');
    }

    const uid = context.auth.uid;
    const tickets = Math.max(1, Math.min(10, parseInt(data.tickets) || 1));

    const POINTS_PER_TICKET = 500;
    const MAX_PER_DAY = 10;
    const today = new Date().toISOString().split('T')[0];

    const userRef = db.collection('users').doc(uid);
    const dailyRef = userRef.collection('daily_action_counts').doc(`${today}_pts_to_tickets`);

    return db.runTransaction(async (tx) => {
        const [userDoc, dailyDoc] = await Promise.all([tx.get(userRef), tx.get(dailyRef)]);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');

        const userData = userDoc.data();
        const todayCount = dailyDoc.exists ? (dailyDoc.data().count || 0) : 0;

        if (todayCount + tickets > MAX_PER_DAY) {
            throw new functionsV1.https.HttpsError('resource-exhausted',
                `Daily limit: ${MAX_PER_DAY} tickets/day. Already converted ${todayCount} today.`);
        }

        const pointsCost = tickets * POINTS_PER_TICKET;
        const currentPoints = userData.points || 0;
        const _ptsClaimed = userData.pointsClaimed || 0;
        const _ptsDonated = userData.pointsDonated || 0;
        const _ptsExchanged = userData.pointsExchanged || 0;
        const _ptsUnclaimable = Math.max(0, Number(userData.unclaimableXp) || 0);
        // Available = total earned minus spend paths and any leftover locked XP (post-cutoff guest XP).
        // points (total earned) is NEVER decremented — only offset counters change.
        const availableForExchange = currentPoints - _ptsClaimed - _ptsDonated - _ptsExchanged - _ptsUnclaimable;

        if (availableForExchange < pointsCost) {
            throw new functionsV1.https.HttpsError('failed-precondition',
                `Need ${pointsCost.toLocaleString()} XP available, but only ${Math.max(0, availableForExchange).toLocaleString()} is available (total earned: ${currentPoints.toLocaleString()}).`);
        }

        tx.update(userRef, {
            // DO NOT decrement `points` — it is total XP earned and drives the leaderboard.
            // Track the exchange as an offset counter instead, matching pointsClaimed / pointsDonated.
            pointsExchanged: admin.firestore.FieldValue.increment(pointsCost),
            orangeTickets: admin.firestore.FieldValue.increment(tickets),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });

        // Dedup counter
        tx.set(dailyRef, { count: admin.firestore.FieldValue.increment(tickets), date: today }, { merge: true });

        // Purchase record
        const purchaseRef = userRef.collection('shop_purchases').doc();
        tx.set(purchaseRef, {
            itemId: 'pts_to_tickets',
            itemName: `${tickets} Orange Ticket${tickets > 1 ? 's' : ''} (XP Exchange)`,
            quantity: tickets,
            cost: pointsCost,
            costType: 'points',
            type: 'exchange',
            todayCountAfter: todayCount + tickets,
            ts: admin.firestore.FieldValue.serverTimestamp(),
        });

        // Notification
        const notifRef = userRef.collection('notifications').doc();
        tx.set(notifRef, {
            type: 'shop_exchange',
            title: '💱 XP Exchanged',
            body: `Converted ${pointsCost.toLocaleString()} XP → ${tickets} 🎫 ticket${tickets > 1 ? 's' : ''}. (${MAX_PER_DAY - todayCount - tickets} exchanges left today)`,
            read: false,
            ts: admin.firestore.FieldValue.serverTimestamp(),
        });
        try {
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: 'xptix_' + Date.now(),
                tickets: tickets,
                icon: '💱',
                message: '+' + tickets + ' 🎟️ from exchanging ' + pointsCost.toLocaleString('en-US') + ' XP',
            }));
        } catch (notifyErr) {
            console.warn('[EXCHANGE] reward notify skipped:', notifyErr && notifyErr.message);
        }

        return {
            success: true,
            newPoints: currentPoints - pointsCost,
            newTickets: (userData.orangeTickets || 0) + tickets,
            todayUsed: todayCount + tickets,
            remaining: MAX_PER_DAY - todayCount - tickets,
        };
    });
});

exports.activateHashBooster = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot activate boosters');
    }

    const uid = context.auth.uid;
    const userRef = db.collection('users').doc(uid);

    return db.runTransaction(async (tx) => {
        const userDoc = await tx.get(userRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');

        const userData = userDoc.data();
        const hashBoosters = userData.hashBoosters || 0;

        if (hashBoosters < 1) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'No hash boosters available.');
        }

        // Grant +100 bonus hashes (added to hashBoosterHashes budget)
        // These bypass the cooldown entirely — user can hash 100x with no rate limit.
        // Once exhausted, normal cooldown resumes.
        tx.update(userRef, {
            hashBoosters: admin.firestore.FieldValue.increment(-1),
            hashBoosterHashes: admin.firestore.FieldValue.increment(100),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        try {
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: 'booster_' + Date.now(),
                icon: '⚡',
                message: '-1 hash booster: +100 bonus hashes ready',
            }));
        } catch (notifyErr) {
            console.warn('[BOOST] reward notify skipped:', notifyErr && notifyErr.message);
        }

        return {
            success: true,
            hashBoosterHashes: (userData.hashBoosterHashes || 0) + 100,
            hashBoosters: hashBoosters - 1,
        };
    });
});

// Spam Hasher: one charge lifts the per-minute hash limit (to a human-tap
// ceiling, see satoshiFavor SPAM_HASHER_PER_MINUTE) for the CURRENT Satoshi's
// Favor window only. Expiry is automatic: hashForFavor only honors it while
// spamHasherCycleId equals the live cycle id. Server-only fields.
exports.activateSpamHasher = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot activate boosters');
    }
    const uid = context.auth.uid;
    const userRef = db.collection('users').doc(uid);
    const stateRef = db.collection('satoshiFavor').doc('current');
    return db.runTransaction(async (tx) => {
        const stateDoc = await tx.get(stateRef);
        const userDoc = await tx.get(userRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');
        const st = stateDoc.exists ? (stateDoc.data() || {}) : {};
        const endMs = (st.favorEndBase && st.favorEndBase.toMillis ? st.favorEndBase.toMillis() : 0) + (st.bonusMinutes || 0) * 60000;
        if (!st.favorActive || !st.currentCycleId || Date.now() > endMs) {
            throw new functionsV1.https.HttpsError('failed-precondition', "Activate during an open Satoshi's Favor window.");
        }
        const u = userDoc.data() || {};
        if (u.spamHasherCycleId === st.currentCycleId) {
            throw new functionsV1.https.HttpsError('already-exists', 'Spam Hasher is already on for this window.');
        }
        const charges = Number(u.spamHasherCharges) || 0;
        if (charges < 1) throw new functionsV1.https.HttpsError('failed-precondition', 'No Spam Hasher charges.');
        tx.update(userRef, {
            spamHasherCharges: admin.firestore.FieldValue.increment(-1),
            spamHasherCycleId: st.currentCycleId,
            spamHasherActivatedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        return { success: true, spamHasherCharges: charges - 1, endsAt: endMs };
    });
});

exports.useHintToken = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot use hint tokens');
    }

    const uid = context.auth.uid;
    const userRef = db.collection('users').doc(uid);

    return db.runTransaction(async (tx) => {
        const userDoc = await tx.get(userRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');

        const userData = userDoc.data();
        const hintTokens = userData.hintTokens || 0;

        if (hintTokens < 1) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'No hint tokens available.');
        }

        tx.update(userRef, {
            hintTokens: admin.firestore.FieldValue.increment(-1),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        try {
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: 'hint_' + Date.now(),
                icon: '💡',
                message: '-1 hint: used a hint token',
            }));
        } catch (notifyErr) {
            console.warn('[HINT] reward notify skipped:', notifyErr && notifyErr.message);
        }

        return { success: true, hintTokens: hintTokens - 1 };
    });
});

exports.activateDoubleXP = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot activate Double XP');
    }

    const uid = context.auth.uid;
    const userRef = db.collection('users').doc(uid);

    return db.runTransaction(async (tx) => {
        const userDoc = await tx.get(userRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');

        const userData = userDoc.data();
        const charges = userData.doubleXPCharges || 0;

        if (charges < 1) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'No Double XP charges available.');
        }

        // Leftover charges from before the purchase started the timer.
        // Extend the same way a new purchase does, and store a number so the
        // client countdown can compare it to Date.now() across reloads.
        const nowMs = Date.now();
        const alreadyActive = doubleXp.isActive(userData, nowMs);
        const until = doubleXp.extendUntil(doubleXp.untilMillis(userData), nowMs, doubleXp.DOUBLE_XP_MS);

        tx.update(userRef, {
            doubleXPCharges: admin.firestore.FieldValue.increment(-1),
            doubleXpUntil: until,
            doubleXPExpiry: until,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        try {
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: 'doublexp_' + Date.now(),
                icon: '✨',
                message: '-1 Double XP charge: activated for 60 minutes',
            }));
        } catch (notifyErr) {
            console.warn('[2XP] reward notify skipped:', notifyErr && notifyErr.message);
        }

        return {
            success: true,
            doubleXPExpiry: until,
            doubleXpUntil: until,
            charges: charges - 1,
            extended: alreadyActive,
            minutesLeft: doubleXp.minutesLeft(until, nowMs),
        };
    });
});

exports.useBonusSpin = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Anonymous users cannot use bonus spins');
    }

    const uid = context.auth.uid;
    const userRef = db.collection('users').doc(uid);

    return db.runTransaction(async (tx) => {
        const userDoc = await tx.get(userRef);
        if (!userDoc.exists) throw new functionsV1.https.HttpsError('not-found', 'User not found');

        const userData = userDoc.data();
        const bonusSpins = userData.bonusSpins || 0;

        if (bonusSpins < 1) {
            throw new functionsV1.https.HttpsError('failed-precondition', 'No bonus spins available.');
        }

        // Set server-side flag so dailySpin bypasses the already-spun check for this spin
        tx.update(userRef, {
            bonusSpins: admin.firestore.FieldValue.increment(-1),
            bonusSpinGranted: true,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        try {
            rewardNotify.apply(tx, db, admin.firestore.FieldValue.serverTimestamp(), rewardNotify.plan({
                uid: uid,
                onceKey: 'bonusspin_' + Date.now(),
                icon: '🎡',
                message: '-1 bonus spin: spin unlocked',
            }));
        } catch (notifyErr) {
            console.warn('[SPIN] reward notify skipped:', notifyErr && notifyErr.message);
        }

        return { success: true, bonusSpins: bonusSpins - 1 };
    });
});

// ─────────────────────────────────────────────────────────────────────────────
// HOT TOPICS — Weekly Bitcoin trending topics aggregator
// Runs every Sunday at 22:00 America/New_York (= Monday 02:00–03:00 UTC)
// Sources: X API v2 recent search, Reddit RSS, Stacker News, BitcoinTalk, Brave web search
// AI: Cloudflare Workers AI Llama 4 Scout with JSON mode, repair, and retries
// Stores result in Firestore: hotTopics/latest
// ─────────────────────────────────────────────────────────────────────────────

const { onSchedule: onScheduleV2 } = require('firebase-functions/v2/scheduler');
const hotTopics = require('./src/hotTopics');

async function _pushHotTopics(result) {
    if (!result || !result.saved || !result.topics || !result.topics.length) return;
    const headline = result.topics[0].title || 'This week\'s Bitcoin topics are in.';
    try {
        await broadcastCategory('news', async function () {
            return {
                title: 'Hot Topics',
                body: headline,
                url: 'https://bitcoineducation.quest/'
            };
        });
    } catch (e) {
        console.warn('[HotTopics] push failed', e.message);
    }
}

// Trigger: Sunday 10 PM Eastern (America/New_York handles DST automatically).
// Deploying this function updates the Cloud Scheduler job to the new cron.
// The quality gate still rejects template topics.
exports.refreshHotTopics = onScheduleV2({
    schedule: '0 22 * * 0',
    timeZone: 'America/New_York',
    // Workers AI uses 3 attempts at 45s (~136s) plus source fetches. That fits
    // in 540s, so this timeout stays put.
    timeoutSeconds: 540,
    memory: '512MiB',
    secrets: hotTopicSecrets,
    serviceAccount: runtimeSa('refreshHotTopics'),
}, async () => {
    console.log('[HotTopics] Starting weekly refresh...');
    try {
        const hotResult = await hotTopics.runHotTopicsJob({
            mode: 'schedule',
            env: process.env,
            db: db,
            admin: admin,
            listAdminUids: _listAdminClaimUids,
        });
        await _pushHotTopics(hotResult);
    } catch (err) {
        console.error('[HotTopics] Fatal error:', err);
    }
});

// Also expose as HTTP endpoint so you can trigger it manually
// GET https://us-central1-bitcoin-education-archive.cloudfunctions.net/refreshHotTopicsHttp
// Header: x-admin-token: $ADMIN_TOKEN
// Gen1 HTTPS functions default to 60s. Three 45s Workers AI attempts need
// longer than that, so this matches the scheduler's 540s ceiling.
exports.refreshHotTopicsHttp = functionsV1.runWith({
    timeoutSeconds: 540,
    secrets: [adminTokenSecret].concat(hotTopicSecrets),
    serviceAccount: runtimeSa('refreshHotTopicsHttp'),
}).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
        const result = await hotTopics.runHotTopicsJob({
            mode: 'http',
            env: process.env,
            db: db,
            admin: admin,
            listAdminUids: _listAdminClaimUids,
        });
        await _pushHotTopics(result);
        res.json({
            ok: true,
            topicsCount: result.topics.length,
            saved: result.saved,
            sources: result.sourceReport,
            topics: result.topics,
        });
    } catch (err) {
        console.error('[HotTopics] HTTP trigger error:', err);
        res.status(500).json({ error: err.message });
    }
});

// Manual force-refresh that bypasses the quality gate (admin use only)
exports.refreshHotTopicsForce = functionsV1.runWith({
    timeoutSeconds: 540,
    secrets: [adminTokenSecret].concat(hotTopicSecrets),
    serviceAccount: runtimeSa('refreshHotTopicsForce'),
}).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
        const result = await hotTopics.runHotTopicsJob({
            mode: 'force',
            env: process.env,
            db: db,
            admin: admin,
            listAdminUids: _listAdminClaimUids,
        });
        await _pushHotTopics(result);
        res.json({
            ok: true,
            topicsCount: result.topics.length,
            qualityGatePassed: result.qualityGatePassed,
            saved: result.saved,
            sources: result.sourceReport,
            topics: result.topics,
        });
    } catch (err) {
        console.error('[HotTopics] Force refresh error:', err);
        res.status(500).json({ error: err.message });
    }
});
// ─────────────────────────────────────────────────────────────────────────────
// END HOT TOPICS
// ─────────────────────────────────────────────────────────────────────────────

// ── Satoshi's Favor → X auto-post ────────────────────────────────────────────
const { tweetSatoshisFavor } = require('./src/tweetSatoshisFavor');
exports.tweetSatoshisFavor = tweetSatoshisFavor;

const { handleFavorLiveWrite } = require('./src/favorLiveAnnounce');
exports.onSatoshiFavorLive = onDocumentWritten({ document: 'satoshiFavor/current', retry: true }, async (event) => {
    const beforeSnap = event.data && event.data.before;
    const afterSnap = event.data && event.data.after;
    const before = beforeSnap && beforeSnap.exists ? beforeSnap.data() : null;
    const after = afterSnap && afterSnap.exists ? afterSnap.data() : null;
    try {
        await handleFavorLiveWrite(db, admin, before, after);
    } catch (e) {
        console.error('[SF LIVE] announce failed:', e && e.message ? e.message : e);
        throw e;
    }
    return null;
});

const { queueBadgeGg, flushDueBursts } = require('./src/badgeGg');
const { flushDueRecognitions } = require('./src/collectionRecognition');
// One create handler. GGs claims the award first, then a collection that this
// badge finishes can grant. Existing award docs do not fire this, so a deploy
// does not pay historical completions. A badge outside every collection returns
// before the collection read. A settled collection, with no congrats pending,
// does too. A GGs queue failure throws so the platform retries; the claim doc
// keeps a retry from posting the same badge twice. A recognition post failure
// does not throw: the bonus is already committed and the burst stays open.
exports.onBadgeAwardCreated = onDocumentCreated({ document: 'users/{uid}/badge_awards/{badgeId}', retry: true }, async (event) => {
    // Defer while the kill switch is on. Losing this event would drop
    // the collection bonus and the GG queue row; retry:true redelivers
    // after the switch is off (see the runbook if the outage is long).
    const ksBadge = require('./src/killSwitch');
    if ((await ksBadge.makeReader(function () { return db; })()).on) {
        throw new Error('kill switch on: defer badge award');
    }
    const snap = event.data;
    if (!snap) return null;
    const uid = event.params && event.params.uid;
    const badgeId = event.params && event.params.badgeId;
    const data = typeof snap.data === 'function' ? (snap.data() || {}) : {};
    try {
        await queueBadgeGg(db, admin, uid, badgeId, data, Date.now());
    } catch (e) {
        console.error('[BADGE GG] queue failed:', e && e.message ? e.message : e);
        throw e;
    }
    if (!uid || !badgeId) return null;
    // A legacy row is written only for a server-shown badge. One that no
    // trusted field backs up must not finish a collection.
    if (String(data.source || '') === 'legacy') {
        const badgeProfile = require('./src/badgeProfile');
        const userSnap = await db.collection('users').doc(uid).get();
        const user = userSnap && userSnap.exists ? (userSnap.data() || {}) : {};
        if (!badgeProfile.legacyAwardCounts(user, badgeId)) return null;
    }
    const collectionBonus = require('./src/collectionBonus');
    if (!collectionBonus.collectionsTouching(badgeId).length) return null;
    if (await collectionBonus.awardAlreadySettled(db, uid, badgeId, data)) return null;
    await collectionBonus.maybeGrantForBadge(db, admin, uid, badgeId);
    return null;
});
exports.flushBadgeGgBursts = onSchedule({ schedule: '* * * * *', timeZone: 'UTC' }, async () => {
    const nowMs = Date.now();
    try {
        await flushDueBursts(db, admin, nowMs);
    } catch (e) {
        console.error('[BADGE GG] flush failed:', e && e.message ? e.message : e);
        throw e;
    }
    try {
        await flushDueRecognitions(db, admin, nowMs);
    } catch (e) {
        console.error('[COLLECTION GG] flush failed:', e && e.message ? e.message : e);
        throw e;
    }
});

const { handleChatMirror, flushTelegramMirror, retractMirroredChat, reactionCounterOnly } = require('./src/chatTelegramMirror');
async function mirrorChatCreate(collection, docId, data) {
    try {
        await handleChatMirror(db, collection, docId, data || {});
    } catch (e) {
        console.error('[TG MIRROR] ' + collection + ' failed');
        throw e;
    }
    return null;
}
function snapData(snap) {
    if (!snap || snap.exists === false) return null;
    try { return snap.data() || null; } catch (err) { return null; }
}
async function mirrorChatRetract(beforeSnap, afterSnap) {
    const before = snapData(beforeSnap);
    const after = snapData(afterSnap);
    // A partyCount-only write is a 🎉 toggle. It must not enqueue or delete
    // the Telegram copy of the original GGs line.
    if (reactionCounterOnly(before, after)) return null;
    try {
        await retractMirroredChat(db, before, after);
    } catch (e) {
        console.error('[TG MIRROR] retract failed');
        throw e;
    }
    return null;
}
exports.onGlobalChatTelegram = onDocumentCreated({ document: 'global_chat/{msgId}', retry: true, secrets: [tgBotTokenSecret], serviceAccount: runtimeSa('onGlobalChatTelegram') }, async (event) => {
    const snap = event.data;
    if (!snap) return null;
    return mirrorChatCreate('global_chat', event.params.msgId, snap.data());
});
// Easter eggs: a chat message that is exactly a known code gets a Nacho reply
// and a tiny one-time XP bonus. See src/chatEasterEggs.js.
exports.onGlobalChatEasterEgg = onDocumentCreated({ document: 'global_chat/{msgId}', maxInstances: 5 }, async (event) => {
    if (!event.data) return null;
    try { await require('./src/chatEasterEggs').handle(db, admin, event.params.msgId, event.data.data()); }
    catch (e) { console.warn('[easterEgg] failed'); }
    return null;
});
exports.onAnnouncementsTelegram = onDocumentCreated({ document: 'announcements/{msgId}', retry: true, secrets: [tgBotTokenSecret], serviceAccount: runtimeSa('onAnnouncementsTelegram') }, async (event) => {
    const snap = event.data;
    if (!snap) return null;
    return mirrorChatCreate('announcements', event.params.msgId, snap.data());
});
exports.onGlobalChatTelegramUpdated = onDocumentUpdated({ document: 'global_chat/{msgId}', retry: true, secrets: [tgBotTokenSecret], serviceAccount: runtimeSa('onGlobalChatTelegramUpdated') }, async (event) => {
    const change = event.data || {};
    return mirrorChatRetract(change.before, change.after);
});
exports.onGlobalChatTelegramDeleted = onDocumentDeleted({ document: 'global_chat/{msgId}', retry: true, secrets: [tgBotTokenSecret], serviceAccount: runtimeSa('onGlobalChatTelegramDeleted') }, async (event) => {
    return mirrorChatRetract(event.data, null);
});
exports.onAnnouncementsTelegramUpdated = onDocumentUpdated({ document: 'announcements/{msgId}', retry: true, secrets: [tgBotTokenSecret], serviceAccount: runtimeSa('onAnnouncementsTelegramUpdated') }, async (event) => {
    const change = event.data || {};
    return mirrorChatRetract(change.before, change.after);
});
exports.onAnnouncementsTelegramDeleted = onDocumentDeleted({ document: 'announcements/{msgId}', retry: true, secrets: [tgBotTokenSecret], serviceAccount: runtimeSa('onAnnouncementsTelegramDeleted') }, async (event) => {
    return mirrorChatRetract(event.data, null);
});
exports.flushTelegramMirror = onSchedule({ schedule: '* * * * *', timeZone: 'UTC', secrets: [tgBotTokenSecret], serviceAccount: runtimeSa('flushTelegramMirror') }, async () => {
    try {
        await flushTelegramMirror(db, Date.now());
    } catch (e) {
        console.error('[TG MIRROR] flush failed');
        throw e;
    }
});

// ── GIF Search Proxy (Tenor v2) ───────────────────────────────────────────────
// Proxies Tenor v2 requests server-side so the API key never leaks to the client
// and no browser-side API activation is required.
exports.searchGifs = functionsV1.https.onCall(async (data, context) => {
    // [SECURITY FIX] Require authenticated non-anonymous user — prevents Giphy quota drain
    // by unauthenticated callers (AppCheck alone doesn't guarantee a real signed-in user).
    if (!context.auth) throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase && context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Sign in required');
    }
    const query = (data.query || '').trim().slice(0, 100);
    const limit = Math.min(Math.max(parseInt(data.limit) || 20, 1), 50);
    if (!query) return { results: [] };

    // Giphy API (replaces discontinued Tenor v1 / blocked Tenor v2 key)
    const GIPHY_KEY = (functions.config().giphy && functions.config().giphy.api_key) || process.env.GIPHY_API_KEY || '';
    const url = 'https://api.giphy.com/v1/gifs/search'
        + '?api_key=' + GIPHY_KEY
        + '&q=' + encodeURIComponent(query)
        + '&limit=' + limit
        + '&rating=pg-13'
        + '&lang=en';

    try {
        const resp = await fetch(url);
        const json = await resp.json();
        if (!json.data || !Array.isArray(json.data)) return { results: [] };
        // Map Giphy response to same {thumb, full} shape the client expects
        const results = json.data.map(function(gif) {
            const images = gif.images || {};
            const thumb = (images.fixed_height_small && images.fixed_height_small.url)
                       || (images.fixed_height && images.fixed_height.url)
                       || '';
            const full  = (images.original && images.original.url)
                       || (images.fixed_height && images.fixed_height.url)
                       || thumb;
            return { thumb, full };
        }).filter(function(r) { return r.thumb; });
        return { results };
    } catch (e) {
        console.error('[searchGifs]', e.message);
        throw new functionsV1.https.HttpsError('internal', 'GIF search failed');
    }
});

// Sunday 7 PM America/New_York. One post per Eastern week, including after a win.
exports.raidBossWeeklyAnnouncement = onSchedule(
  { schedule: '0 19 * * 0', timeZone: 'America/New_York', region: 'us-central1' },
  async () => {
    try {
      await require('./src/raidBossEngine').postWeekly(db, admin, new Date());
    } catch (e) {
      console.error('[RAID ANNOUNCE]', e && e.message);
    }
    return null;
  }
);

// One Nacho global_chat doc per shout, then the same Telegram mirror other
// Nacho shoutouts use. A repeat call sees the doc and does not post again.
async function postNachoPvpMessage(plan) {
    if (!plan || !plan.docId || !plan.text) return;
    const ref = db.collection('global_chat').doc(plan.docId);
    const existing = await ref.get();
    if (existing.exists) {
        await mirrorShoutoutOnce({ db: db, docId: plan.docId, collection: 'global_chat', text: plan.text });
        return;
    }
    await ref.set({
        uid: 'nacho-bot',
        name: '🦌 Nacho',
        text: String(plan.text).slice(0, 500),
        isNachoAuto: false,
        mentionUid: String(plan.mentionUid || ''),
        ts: admin.firestore.FieldValue.serverTimestamp(),
        pvpShout: true,
    });
    await mirrorShoutoutOnce({ db: db, docId: plan.docId, collection: 'global_chat', text: plan.text });
}

async function pvpAccountFlags(uid) {
    const [userSnap, ledgerSnap] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('faucet_ledger').doc(uid).get(),
    ]);
    const ban = faucetGuard.assessBan(
        userSnap.exists ? userSnap.data() : {},
        ledgerSnap.exists ? ledgerSnap.data() : {}
    );
    // Same guest rule as everywhere else (guestPolicy): no real provider and
    // no Nostr / Lightning sign-in. An email alone does not count. Used for
    // the create-time stamp and the lobby summary only, never at settle.
    let anonymous = true;
    try {
        const authUser = await admin.auth().getUser(uid);
        anonymous = guestPolicy.isGuestRecord(authUser, userSnap.exists ? userSnap.data() : null);
    } catch (e) { anonymous = true; }
    return {
        banned: ban.ok !== true,
        anonymous: anonymous,
        username: userSnap.exists ? userSnap.data().username : '',
        pushEnabled: userSnap.exists && userSnap.data().pushEnabled === true,
        pvpAlertsMuted: userSnap.exists && userSnap.data().pvpAlertsMuted === true,
    };
}

// Grant match XP, W/L, and one win ticket from the server-owned player uids.
// pvp_rewards/{matchId} is the claim lock, so a replay cannot mint a second ticket.
async function settlePvpMatch(matchId, after, finishMs) {
    if (!after || (after.status !== 'finished' && after.status !== 'forfeit')) return null;
    if (after.rewardsGranted === true) return null;
    const keySnap = await db.collection('pvp_answer_keys').doc(matchId).get();
    const keyData = keySnap.exists ? keySnap.data() : {};
    const ids = keyData.playerUids || null;
    if (!ids || !ids.player1 || !ids.player2) return null;
    // Ban state is read live. Guest status comes only from the create-time
    // stamp; a missing stamp is treated as a guest match.
    const [f1, f2] = await Promise.all([pvpAccountFlags(ids.player1), pvpAccountFlags(ids.player2)]);
    const createdMs = pvpFlow.lastSeenMs(after.createdAt);
    const endedMs = pvpFlow.matchFinishMs(after, finishMs);
    // Duration is finish time minus createdAt, never Date.now() at settle.
    const durationMs = pvpFlow.matchDurationMs(createdMs, endedMs);
    const day = pvpFlow.farmDayKey(endedMs || Date.now());
    const pairId = pvpFlow.pairDailyId(day, ids.player1, ids.player2);
    const pairRef = pairId ? db.collection('pvp_pair_daily').doc(pairId) : null;
    async function accountAgeMs(uid) {
        try {
            const authUser = await admin.auth().getUser(uid);
            const created = Date.parse(authUser.metadata && authUser.metadata.creationTime);
            // Missing creationTime fails closed (treated as younger than the cap).
            if (created) return (endedMs || Date.now()) - created;
        } catch (e) {}
        return 0;
    }
    const [age1, age2] = await Promise.all([
        accountAgeMs(ids.player1),
        accountAgeMs(ids.player2),
    ]);
    const offsetToday = getOffsetDateKey();
    const rewardRef = db.collection('pvp_rewards').doc(pvpFlow.rewardClaimId(matchId) || matchId);
    let stamp = null;
    let plan = null;
    function writePairDaily(tx) {
        if (!pairRef) return;
        // expireAt is end of the ET day plus 2 days. Do not create the
        // Firestore TTL policy here; that needs Phil.
        const expireAtMs = pvpFlow.pairDailyExpireAtMs(day);
        const pairWrite = {
            count: admin.firestore.FieldValue.increment(1),
            day: day,
            uids: [ids.player1, ids.player2],
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };
        if (expireAtMs) pairWrite.expireAt = admin.firestore.Timestamp.fromMillis(expireAtMs);
        tx.set(pairRef, pairWrite, { merge: true });
    }
    const wrote = await db.runTransaction(async (tx) => {
        const existing = await tx.get(rewardRef);
        if (existing.exists) return false;
        // Pair count must be read inside the transaction so two quick finishes
        // cannot both see a count under the cap and both pay.
        const pairSnap = pairRef ? await tx.get(pairRef) : null;
        const settled = pvpFlow.settleRewardPlan({
            matchId: matchId,
            after: after,
            keyData: keyData,
            flags1: f1,
            flags2: f2,
            durationMs: durationMs,
            pairMatchesToday: pairSnap && pairSnap.exists ? (pairSnap.data().count || 0) : 0,
            accountAgeMs: { player1: age1, player2: age2 },
        });
        stamp = settled.stamp;
        plan = settled.plan;
        if (!plan.grant) {
            if (plan.reason === 'disconnect' || plan.reason === 'guest_match' || plan.guestMatch === true) {
                tx.set(db.collection('pvp_matches').doc(matchId), { rewardsGranted: true, rewards: {} }, { merge: true });
            }
            // Disconnects are void (no win or played credit) but still count
            // toward the pair cap, with the same expireAt as a paid match.
            // Write the rewardRef lock first so a retried or concurrent
            // settle (retry:true) cannot increment the cap twice. The
            // existing.exists read at the start of the transaction then
            // makes a second delivery a no-op.
            if (pvpFlow.shouldIncrementPairDaily(plan, stamp)) {
                tx.set(rewardRef, {
                    matchId: matchId,
                    reason: plan.reason,
                    applied: [],
                    at: admin.firestore.FieldValue.serverTimestamp(),
                });
                writePairDaily(tx);
            }
            return false;
        }
        const userRefs = plan.players.map(function (p) { return db.collection('users').doc(p.uid); });
        const dailyRefs = plan.players.map(function (p) {
            return db.collection('users').doc(p.uid).collection('daily_points').doc(offsetToday);
        });
        const ticketRefs = plan.players.map(function (p) {
            return db.collection('users').doc(p.uid).collection('daily_action_counts').doc(offsetToday + '_pvp_win_ticket');
        });
        const userSnaps = [];
        const dailySnaps = [];
        const ticketSnaps = [];
        const ledgerSnaps = [];
        for (let i = 0; i < userRefs.length; i++) {
            userSnaps.push(await tx.get(userRefs[i]));
            dailySnaps.push(await tx.get(dailyRefs[i]));
            ticketSnaps.push(await tx.get(ticketRefs[i]));
            ledgerSnaps.push(await tx.get(db.collection('faucet_ledger').doc(plan.players[i].uid)));
        }
        const applied = [];
        for (let i = 0; i < plan.players.length; i++) {
            const p = plan.players[i];
            if (!userSnaps[i].exists) {
                applied.push({ uid: p.uid, points: 0, overflowAdded: 0, tickets: 0, outcome: p.outcome });
                continue;
            }
            const used = dailySnaps[i].exists ? (dailySnaps[i].data().total || 0) : 0;
            const pvpUser = userSnaps[i].data() || {};
            const pvpLedger = ledgerSnaps[i].exists ? (ledgerSnaps[i].data() || {}) : {};
            const pvpBlocked = !!(pvpUser.ban_reason) || pvpUser.banned === true || pvpUser.satsDisabled === true || pvpLedger.banned === true;
            const xpPlan = planXpGrant({
                base: pvpBlocked ? 0 : p.points,
                user: pvpUser,
                now: Date.now(),
                dailyUsed: used,
            });
            const grant = {
                awarded: xpPlan.awarded,
                dropped: xpPlan.dropped,
                dailyXp: xpPlan.dailyXp,
            };
            const write = pvpFlow.planXpWrite(grant.awarded);
            const ticket = pvpFlow.planWinTicket(Object.assign({}, p, {
                ticketClaimedToday: ticketSnaps[i].exists,
                blocked: p.blocked || p.statsCapped === true,
            }));
            const upd = {};
            if (write.write) {
                upd.points = admin.firestore.FieldValue.increment(write.points);
                upd.weeklyXP = admin.firestore.FieldValue.increment(write.weeklyXP);
                upd.monthlyXP = admin.firestore.FieldValue.increment(write.monthlyXP);
            }
            const skipAnonStats = plan.guestMatch === true || stamp.guestMatch === true
                || (p.uid === ids.player1 ? stamp.player1 : stamp.player2) === true
                || p.statsCapped === true;
            if (!skipAnonStats) {
                if (p.pvpWins) upd.pvpWins = admin.firestore.FieldValue.increment(p.pvpWins);
                if (p.pvpLosses) upd.pvpLosses = admin.firestore.FieldValue.increment(p.pvpLosses);
                const streak = pvpFlow.planStreakUpdate(pvpUser.pvpWinStreak, pvpUser.pvpBestStreak, p.outcome, p.leaver === true);
                upd.pvpWinStreak = streak.pvpWinStreak;
                upd.pvpBestStreak = streak.pvpBestStreak;
            }
            if (ticket.tickets > 0) upd.orangeTickets = admin.firestore.FieldValue.increment(ticket.tickets);
            if (Object.keys(upd).length) tx.update(userRefs[i], upd);
            if (write.write) {
                tx.set(dailyRefs[i], { total: xpPlan.dailyXp, lastUpdated: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
            }
            if (ticket.tickets > 0) {
                tx.set(ticketRefs[i], {
                    awardedAt: admin.firestore.FieldValue.serverTimestamp(),
                    action: 'pvp_win_ticket',
                });
            }
            applied.push({
                uid: p.uid,
                points: write.points,
                weeklyXP: write.weeklyXP,
                monthlyXP: write.monthlyXP,
                overflowAdded: write.overflowAdded,
                pendingOverflow: userSnaps[i].data().pendingOverflow || 0,
                tickets: ticket.tickets,
                outcome: p.outcome,
                doubled: xpPlan.doubled === true,
                base: xpPlan.base,
                boosted: xpPlan.boosted,
            });
        }
        const rewardsMap = {};
        applied.forEach(function (a) {
            rewardsMap[a.uid] = { points: a.points, outcome: a.outcome, tickets: a.tickets, doubled: a.doubled === true, base: a.base || 0, boosted: a.boosted || 0 };
        });
        tx.set(rewardRef, {
            matchId: matchId,
            reason: plan.reason,
            applied: applied,
            at: admin.firestore.FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('pvp_matches').doc(matchId), {
            rewardsGranted: true,
            rewards: rewardsMap,
        }, { merge: true });
        if (pvpFlow.shouldIncrementPairDaily(plan, stamp)) writePairDaily(tx);
        return true;
    });
    if (wrote && plan && plan.shout && plan.shout.post) {
        try { await postNachoPvpMessage(plan.shout); }
        catch (e) { console.warn('[pvp] result shout failed'); }
    }
    return { plan: plan, stamp: stamp };
}

const { createLobbyPush } = require('./src/pvpLobbyPush');
const lobbyPush = createLobbyPush({ db: db, pvpFlow: pvpFlow, sendUserPush: sendUserPush });

async function pushPvpLobby(joinerUid, name) {
    return lobbyPush.pushPvpLobby(joinerUid, name);
}

// Charges the per-uid lobby event window. Returns false past the cap.
async function pvpLobbyEventAllowed(docId, nowMs) {
    const rateRef = db.collection('pvp_rate').doc(docId);
    return db.runTransaction(async (tx) => {
        const snap = await tx.get(rateRef);
        const planned = pvpFlow.planLobbyEventWindow(snap.exists ? snap.data() : null, nowMs);
        if (!planned.ok) return false;
        tx.set(rateRef, planned.write, { merge: true });
        return true;
    });
}

async function syncPvpLobbyLive(docId, before, after) {
    const now = Date.now();
    const liveRef = db.collection('pvp_lobby_live').doc('current');
    let peekRow;
    async function summaryRow() {
        if (peekRow === undefined) {
            const peek = await liveRef.get();
            peekRow = (peek.exists && peek.data().entries && peek.data().entries[docId]) || null;
        }
        return peekRow;
    }
    if (before && after) {
        if (pvpFlow.shouldSkipLobbySummary(before, after, await summaryRow(), now)) return;
    }
    // Create, delete and status changes are capped per uid (heartbeats are
    // not counted). Past the cap the work is skipped, except that a row
    // already in the summary is still removed when the lobby doc goes away.
    if (pvpFlow.isLobbyStructuralEvent(before, after)) {
        const allowed = await pvpLobbyEventAllowed(docId, now);
        if (!allowed) {
            const leaving = !after || after.status !== 'waiting';
            if (!leaving || !(await summaryRow())) return;
        }
    }
    const becameWaiting = !!(after && after.status === 'waiting' && (!before || before.status !== 'waiting'));
    let trustedName = '';
    let blocked = false;
    if (becameWaiting) {
        const flags = await pvpAccountFlags(docId);
        const username = String(flags.username || '').trim();
        trustedName = username ? pvpFlow.safeDisplayName(username) : '';
        blocked = flags.banned || flags.anonymous || !username || trustedName === 'a Bitcoiner';
        // A blocked player (guest, banned, or no username) is never listed.
        // With no row to remove, skip the summary transaction entirely.
        if (blocked && !(await summaryRow())) return;
    }
    // A lobby doc leaving with no row in the summary has nothing to remove.
    if ((!after || after.status !== 'waiting') && !(await summaryRow())) return;
    await db.runTransaction(async (tx) => {
        const snap = await tx.get(liveRef);
        const entries = (snap.exists && snap.data().entries) || {};
        let row = after;
        if (after && after.status === 'waiting') {
            const keptRow = entries[docId];
            const kept = keptRow && keptRow.name;
            if (becameWaiting && !blocked) {
                row = Object.assign({}, after, { name: trustedName, uid: docId });
            } else if (!becameWaiting && kept) {
                row = Object.assign({}, after, { name: kept, uid: keptRow.uid || docId });
            } else {
                row = Object.assign({}, after, { status: 'blocked' });
            }
        }
        const next = pvpFlow.mergeLobbyEntry(entries, docId, row, now);
        tx.set(liveRef, {
            entries: next,
            count: Object.keys(next).length,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
    });
    if (!becameWaiting || blocked) return;
    const rateRef = db.collection('pvp_rate').doc(docId);
    const globalRef = db.collection('pvp_rate').doc('global');
    const chatDecision = pvpFlow.shouldPostLobbyShout({
        uid: docId,
        username: trustedName,
        nowMs: now,
        lastPostMs: null,
        banned: false,
        anonymous: false,
        globalCap: false,
    });
    if (!chatDecision.post) return;
    const chatRef = db.collection('global_chat').doc(chatDecision.docId);
    const posted = await db.runTransaction(async (tx) => {
        const rate = await tx.get(rateRef);
        const global = await tx.get(globalRef);
        const chat = await tx.get(chatRef);
        const room = pvpFlow.lobbyGlobalRoom(global.exists ? global.data() : {}, Date.now());
        const again = pvpFlow.shouldPostLobbyShout({
            uid: docId,
            username: trustedName,
            nowMs: Date.now(),
            lastPostMs: rate.exists ? rate.data().lastLobbyShoutMs : null,
            banned: false,
            anonymous: false,
            globalCap: !room.shout,
        });
        if (!again.post || chat.exists) return null;
        tx.set(rateRef, { lastLobbyShoutMs: Date.now() }, { merge: true });
        tx.set(globalRef, {
            windowStart: room.windowStart,
            shoutCount: room.shoutCount + 1,
            pushCount: room.pushCount,
        }, { merge: true });
        tx.set(chatRef, {
            uid: 'nacho-bot',
            name: '🦌 Nacho',
            text: again.text,
            isNachoAuto: false,
            mentionUid: docId,
            ts: admin.firestore.FieldValue.serverTimestamp(),
            pvpShout: true,
        });
        return again;
    });
    if (!posted) return;
    try {
        await mirrorShoutoutOnce({ db: db, docId: posted.docId, collection: 'global_chat', text: posted.text });
    } catch (e) { console.warn('[pvp] telegram mirror failed'); }
    try { await pushPvpLobby(docId, trustedName); }
    catch (e) { console.warn('[pvp] push failed'); }
}

// Maintains the one summary doc clients listen to, and posts Nacho's lobby line.
exports.onPvpLobbyLive = onDocumentWritten('pvp_lobby/{docId}', async (event) => {
    const before = event.data.before.exists ? event.data.before.data() : null;
    const after = event.data.after.exists ? event.data.after.data() : null;
    try {
        await syncPvpLobbyLive(event.params.docId, before, after);
    } catch (e) {
        console.error('[pvp lobby]', e && e.message ? e.message : e);
    }
    return null;
});

async function pvpHousekeepMatches(now) {
    const countdown = await db.collection('pvp_matches').where('status', '==', 'countdown').limit(15).get();
    for (const doc of countdown.docs) {
        const created = pvpFlow.lastSeenMs(doc.data().createdAt);
        if (created && (now - created) > 20000) {
            await doc.ref.update({
                status: 'active',
                currentQ: doc.data().currentQ || 0,
                questionStartedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
        }
    }
    const active = await db.collection('pvp_matches').where('status', '==', 'active').limit(15).get();
    for (const doc of active.docs) {
        const d = doc.data();
        const started = pvpFlow.lastSeenMs(d.questionStartedAt);
        if (!started || (now - started) < 20000) continue;
        const q = d.currentQ || 0;
        const a1 = (d.player1 && d.player1.answers) || [];
        const a2 = (d.player2 && d.player2.answers) || [];
        const p1missing = a1.length <= q;
        const p2missing = a2.length <= q;
        if (p1missing && p2missing && (now - started) > 90000) {
            await doc.ref.update({ status: 'forfeit', forfeitedBy: '', forfeitReason: 'disconnect' });
            continue;
        }
        if (p1missing === p2missing) continue;
        const key = p1missing ? 'player1' : 'player2';
        const answers = (p1missing ? a1 : a2).slice();
        answers.push({ selected: -1, answeredAt: new Date().toISOString() });
        const update = {};
        update[key + '.answers'] = answers;
        await doc.ref.update(update);
    }
    const results = await db.collection('pvp_matches').where('status', '==', 'question_result').limit(15).get();
    for (const doc of results.docs) {
        const d = doc.data();
        const resolved = typeof d.resolvedAt === 'number' ? d.resolvedAt : 0;
        if (!resolved || (now - resolved) < 20000) continue;
        const p1w = pvpFlow.countWins(d.player1 && d.player1.answers);
        const p2w = pvpFlow.countWins(d.player2 && d.player2.answers);
        if (d.questionWinner === 'reroll') {
            await doc.ref.update({
                status: 'active',
                questionWinner: null,
                questionStartedAt: admin.firestore.FieldValue.serverTimestamp(),
                roundExplain: '',
            });
        } else if ((d.currentQ || 0) + 1 >= 5 || pvpFlow.matchShouldFinish(p1w, p2w)) {
            await doc.ref.update({ status: 'finished' });
        } else {
            // C8: the round explanation belongs to the result screen only.
            await doc.ref.update({
                status: 'active',
                currentQ: (d.currentQ || 0) + 1,
                questionWinner: null,
                questionStartedAt: admin.firestore.FieldValue.serverTimestamp(),
                roundExplain: '',
            });
        }
    }
}

// ===== PVP LOBBY CLEANUP =====
// Every 5 minutes. Drops lobby docs with no heartbeat in 45s and rewrites the
// single pvp_lobby_live summary. Also unsticks countdown / unanswered rounds.
exports.cleanupExpiredLobbies = onSchedule({ schedule: 'every 5 minutes', timeZone: 'UTC' }, async () => {
    const now = Date.now();
    try {
        const snap = await db.collection('pvp_lobby').limit(200).get();
        const liveSnap = await db.collection('pvp_lobby_live').doc('current').get();
        const trusted = (liveSnap.exists && liveSnap.data().entries) || {};
        const entries = {};
        let batch = db.batch();
        let ops = 0;
        let deleted = 0;
        for (const doc of snap.docs) {
            const d = doc.data() || {};
            const seen = pvpFlow.lastSeenMs(d.lastSeen);
            const alive = d.status === 'waiting' && seen && (now - seen) < pvpFlow.LOBBY_STALE_MS;
            if (!alive) {
                batch.delete(doc.ref);
                ops++;
                deleted++;
                if (ops >= 400) {
                    await batch.commit();
                    batch = db.batch();
                    ops = 0;
                }
                continue;
            }
            const flags = await pvpAccountFlags(doc.id);
            const kept = pvpFlow.trustedLobbyKeep(
                trusted[doc.id], d, now, flags.banned || flags.anonymous, doc.id
            );
            if (kept) entries[doc.id] = kept;
        }
        batch.set(db.collection('pvp_lobby_live').doc('current'), {
            entries: entries,
            count: Object.keys(entries).length,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        await batch.commit();
        console.log('[PVP CLEANUP] Deleted', deleted, 'stale lobby docs');
        await pvpHousekeepMatches(now);
    } catch (e) {
        console.error('[PVP CLEANUP] Error:', e.message);
    }
    try {
        await sweepExpiredMfaRows(db, new Date());
    } catch (e) {
        console.error('[MFA CLEANUP] Error:', e.message);
    }
    try {
        const { deleteExpiredRateRows } = require('./src/rateLimitSalt');
        const swept = await deleteExpiredRateRows(db, Date.now(), {
            documentIdField: admin.firestore.FieldPath.documentId(),
        });
        if (swept.rateLimits || swept.salts || swept.legacy) {
            console.log('[RATE CLEANUP] Deleted', swept.rateLimits, 'expired limits,', swept.salts, 'salts,', swept.legacy, 'legacy address rows');
        }
    } catch (e) {
        console.error('[RATE CLEANUP] Error:', e.message);
    }
    return null;
});

// ===== COUNTRY STATS AGGREGATION =====
// Fires when a user document is written. If country changed, updates stats/countries
// with atomic increments so the world map always has fresh data.
exports.updateCountryStats = onDocumentWritten('users/{uid}', async (event) => {
    const change = { before: event.data.before, after: event.data.after }; const context = { params: event.params };
        const before = change.before.exists ? change.before.data() : {};
        const after  = change.after.exists  ? change.after.data()  : {};

        const prevCountry = (before.country || '').trim();
        const newCountry  = (after.country  || '').trim();

        // No change to country field — skip
        if (prevCountry === newCountry) return null;

        const statsRef = db.collection('stats').doc('countries');
        const updates  = {};

        if (prevCountry) {
            updates['counts.' + prevCountry] = admin.firestore.FieldValue.increment(-1);
        }
        if (newCountry) {
            updates['counts.' + newCountry] = admin.firestore.FieldValue.increment(1);
            // Stamp firstSeen only if this country has never appeared before
            try {
                const snap = await statsRef.get();
                const existing = snap.exists ? (snap.data().firstSeen || {}) : {};
                if (!existing[newCountry]) {
                    updates['firstSeen.' + newCountry] = admin.firestore.FieldValue.serverTimestamp();
                }
            } catch(e) {
                console.warn('[COUNTRY STATS] firstSeen check failed:', e.message);
            }
        }

        if (Object.keys(updates).length === 0) return null;

        try {
            await statsRef.set(updates, { merge: true });
            console.log('[COUNTRY STATS] ' + prevCountry + ' → ' + newCountry + ' for uid=' + context.params.userId);
        } catch(e) {
            console.error('[COUNTRY STATS] Error:', e);
        }
        return null;
    });

// ══════════════════════════════════════════════════════════════════════
// 🌍 COUNTRY STATS — Weekly full recount safeguard
// Runs every Sunday at 3 AM UTC. Counts ALL users with country set,
// overwrites stats/countries with a fresh accurate tally.
// This ensures the world map never drifts due to missed trigger fires.
// ══════════════════════════════════════════════════════════════════════
exports.recountCountryStats = onSchedule({ schedule: '0 3 * * 0', timeZone: 'UTC' }, async (ctx) => {
        console.log('[COUNTRY RECOUNT] Starting full recount...');
        const counts = {};
        let processed = 0;
        let cursor = null;

        // Page through ALL users with country set (no limit)
        while (true) {
            let query = db.collection('users').where('country', '>', '').orderBy('country').limit(500);
            if (cursor) query = query.startAfter(cursor);
            const snap = await query.get();
            if (snap.empty) break;

            snap.forEach(doc => {
                const c = (doc.data().country || '').trim();
                if (c) counts[c] = (counts[c] || 0) + 1;
            });
            processed += snap.size;
            cursor = snap.docs[snap.docs.length - 1];
            if (snap.size < 500) break;  // last page
        }

        const countryCount = Object.keys(counts).length;
        // Preserve existing firstSeen timestamps — only add new ones, never overwrite
        const existingDoc = await db.collection('stats').doc('countries').get();
        const existingFirstSeen = existingDoc.exists ? (existingDoc.data().firstSeen || {}) : {};
        const firstSeenUpdate = {};
        Object.keys(counts).forEach(c => {
            firstSeenUpdate[c] = existingFirstSeen[c] || admin.firestore.Timestamp.now();
        });
        await db.collection('stats').doc('countries').set({ counts, firstSeen: firstSeenUpdate, lastRecount: admin.firestore.FieldValue.serverTimestamp(), totalUsersWithCountry: processed }, { merge: false });
        console.log('[COUNTRY RECOUNT] Done. Countries: ' + countryCount + ', Users: ' + processed);
        return null;
    });

// ── Badge Distribution Cache Refresh ─────────────────────────────────────────
// Rebuilds stats/badge_distribution from public badge holdings. The nightly
// job is Cloud Scheduler only (no public invoker). The HTTP trigger is the
// manual path: requireAdmin runs before any read, so an open function URL
// cannot start the scan. Logs are counts only.

async function _refreshBadgeDistribution() {
    return refreshBadgeDistribution(db, admin);
}

exports.refreshBadgeDistribution = onScheduleV2({
    schedule: '30 5 * * *',
    timeZone: 'UTC',
    memory: '512MiB',
    timeoutSeconds: 540,
}, async () => { await _refreshBadgeDistribution(); });

exports.refreshBadgeDistributionHttp = functionsV1.runWith({
    timeoutSeconds: 540,
    memory: '512MB',
    secrets: [adminTokenSecret],
    serviceAccount: runtimeSa('refreshBadgeDistributionHttp'),
}).https.onRequest(async (req, res) => {
    if (!requireAdmin(req, res)) return;
    try {
        const result = await _refreshBadgeDistribution();
        res.json({ ok: true, ...result });
    } catch (e) {
        console.error('[BADGE DIST HTTP] refresh failed');
        res.status(500).json({ error: 'Internal server error' });
    }
});

// ── Nacho Announce (Bug #6 Fix) ──────────────────────────────────────────────
// Replaces direct client writes to /announcements which allowed any authenticated
// user (including anonymous) to inject fake "official Nacho" messages with
// arbitrary markdown links (e.g. phishing "claim your airdrop" links).
// Rules now set allow create: if false; this function is the only write path.
exports.nachoAnnounce = functionsV1.https.onCall(async (data, context) => {
    // 1. Auth: must be signed in and not anonymous
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    if (context.auth.token.firebase && context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('permission-denied', 'Sign in required');
    }
    // NOTE: nachoAnnounce is called by regular users for badge/trifecta/quiz announcements.
    // Protection is: non-anonymous auth + rate limiting + link/hash allowlists.
    // Admin-only gate was a mistake — broke all user-triggered GGs announcements (2026-08-04).

    // 2. Rate limit: 5 announcements per 60s per UID (client-side rate limit is
    //    bypassable; this is the server-side enforcement)
    const uid = context.auth.uid;
    const rateLimitRef = db.collection('rate_limits').doc('announce_' + uid);
    await db.runTransaction(async (tx) => {
        const doc = await tx.get(rateLimitRef);
        const now = Date.now();
        const windowMs = 60000;
        const maxCount = 5;
        if (doc.exists) {
            const d = doc.data();
            const windowStart = d.windowStart && d.windowStart.toDate ? d.windowStart.toDate().getTime() : 0;
            if (now - windowStart < windowMs) {
                if ((d.count || 0) >= maxCount) {
                    throw new functionsV1.https.HttpsError('resource-exhausted', 'Too many announcements');
                }
                tx.update(rateLimitRef, { count: (d.count || 0) + 1 });
            } else {
                tx.set(rateLimitRef, { windowStart: admin.firestore.FieldValue.serverTimestamp(), count: 1 });
            }
        } else {
            tx.set(rateLimitRef, { windowStart: admin.firestore.FieldValue.serverTimestamp(), count: 1 });
        }
    });

    // 3. Validate text
    const text = (data.text || '').trim();
    if (!text || text.length < 1 || text.length > 2000) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid text');
    }

    // 4a. HTTPS markdown links: only bitcoineducation.quest
    const ALLOWED_LINK_HOSTS = ['bitcoineducation.quest'];
    const linkRegex = /\[([^\]]*)\]\((https?:\/\/[^\)]+)\)/g;
    let match;
    while ((match = linkRegex.exec(text)) !== null) {
        try {
            const linkHost = new URL(match[2]).hostname.toLowerCase();
            if (!ALLOWED_LINK_HOSTS.some(h => linkHost === h || linkHost.endsWith('.' + h))) {
                throw new functionsV1.https.HttpsError('invalid-argument', 'Links must point to bitcoineducation.quest');
            }
        } catch (e) {
            if (e instanceof functionsV1.https.HttpsError) throw e;
            throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid link URL');
        }
    }

    // 4b. Hash markdown links: only [a-zA-Z0-9_-] — blocks stored XSS via onclick injection
    //     (any other #link form is rejected entirely)
    const hashLinkRegex = /\[([^\]]*)\]\(#([^)]+)\)/g;
    while ((match = hashLinkRegex.exec(text)) !== null) {
        if (!/^[a-zA-Z0-9_-]+$/.test(match[2])) {
            throw new functionsV1.https.HttpsError('invalid-argument', 'Invalid hash link');
        }
    }

    // 4c. Reject other URL schemes that could become links in future renderers
    if (/\[[^\]]*\]\(\s*(javascript|data|vbscript):/i.test(text)) {
        throw new functionsV1.https.HttpsError('invalid-argument', 'Disallowed link scheme');
    }

    // 5. Write via Admin SDK (bypasses allow create: if false rule)
    // mentionUid must be the caller (or omitted) — prevents hijacking another user's profile chip
    let mentionUid = data.mentionUid || uid;
    if (typeof mentionUid !== 'string' || mentionUid.length > 128 || mentionUid !== uid) {
        mentionUid = uid;
    }
    const msgData = {
        uid: uid,
        name: '🦌 Nacho',
        text: text,
        isNachoAuto: true,
        ts: admin.firestore.FieldValue.serverTimestamp(),
        mentionUid: mentionUid,
        postedByUid: uid, // audit trail — who triggered this Nacho post
    };

    await db.collection('announcements').add(msgData);
    return { ok: true };
});

// 🎉 on an earned GGs post. App Check is on the module bind so index.js
// does not pick up another enforceAppCheck. The handler grants nothing.
const { bindToggleGgReaction } = require('./src/ggReaction');
const ggFns = bindToggleGgReaction(functionsV1, { db: db });
exports.toggleGgReaction = ggFns.toggleGgReaction;


// ── PVP Round Resolution (server-side, tamper-proof) ────────────
const { pvpResolveRound } = require('./src/pvpResolve');
exports.pvpResolveRound = pvpResolveRound;

// ── Peer Friendship Levels ───────────────────────────────────────────────────
const { updatePeerLevelAfterGift } = require('./src/peerLevel');


// ── Merge Anonymous Badges into Existing Account ────────────────────────────
// Called once when an anonymous user signs in to an existing account.
// Anonymous users can't write to Firestore, so their earned badges live only in
// localStorage. This CF merges that badge array into the real account's
// visibleBadges (server-side, deduplicated, validated against BADGE_VALUES catalog).
// No XP is re-awarded — badge records are written directly via Admin SDK.
exports.mergeAnonBadges = functionsV1.https.onCall(async (data, context) => {
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    if (!context.auth) {
        throw new functionsV1.https.HttpsError('unauthenticated', 'Must be signed in');
    }
    const uid = context.auth.uid;
    if (context.auth.token.firebase && context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw new functionsV1.https.HttpsError('failed-precondition', 'Cannot merge for anonymous account');
    }
    // Client badge ids are ignored. Badges are recomputed from server counters.
    const userRef = db.collection('users').doc(uid);
    const userDoc = await userRef.get();
    if (!userDoc.exists) {
        throw new functionsV1.https.HttpsError('not-found', 'User document not found');
    }
    if (userDoc.data().anonBadgesMerged) {
        if (!userDoc.data().mergedAnon) await userRef.update({ mergedAnon: true });
        return { merged: 0, skipped: 0, alreadyDone: true };
    }
    const anonUid = data && typeof data.anonUid === 'string' ? data.anonUid : '';
    let linkedAnon = false;
    if (anonUid && anonUid !== uid && /^[A-Za-z0-9]{10,128}$/.test(anonUid)) {
        try {
            const rec = await admin.auth().getUser(anonUid);
            linkedAnon = !rec.providerData || rec.providerData.length === 0;
        } catch (e) {
            linkedAnon = false;
        }
    }
    let merged = 0;
    if (linkedAnon) {
        const ids = badgeRules.verifiedIds();
        for (let i = 0; i < ids.length; i++) {
            try {
                const granted = await require('./src/grantBadge').grantBadgeIfEarned(db, admin, uid, ids[i]);
                if (granted && granted.granted) merged++;
            } catch (e) { /* one badge must not abort the recompute */ }
        }
    }
    await userRef.update({ anonBadgesMerged: true, mergedAnon: true });
    console.log('[mergeAnonBadges] recomputed', uid, 'linkedAnon', linkedAnon, 'merged', merged);
    return { merged: merged, skipped: 0, recomputed: true };
});

// ── Daily Firestore Backup ────────────────────────────────────────────────────
// Exports all collections to gs://bitcoin-education-archive-backups/
// Runs daily at 2 AM UTC. Bucket lifecycle deletes exports older than 90 days.
// Bucket must be in 'us' multi-region (us-central1 causes INVALID_ARGUMENT).
exports.dailyFirestoreBackup = onSchedule('0 2 * * *', async (event) => {
    const projectId = 'bitcoin-education-archive';
    const bucket = `gs://${projectId}-backups`;
    const timestamp = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
    const exportPath = `${bucket}/${timestamp}`;

    const token = await admin.app().options.credential.getAccessToken();
    const res = await fetch(
        `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default):exportDocuments`,
        {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token.access_token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ outputUriPrefix: exportPath })
        }
    );
    const result = await res.json();
    if (result.error) {
        console.error('[BACKUP] Export failed:', JSON.stringify(result.error));
        throw new Error(result.error.message);
    }
    console.log(`[BACKUP] Export started → ${exportPath}`, result.name);
});

// ================================================================
// NACHO RADIO — Auto-DJ that keeps beats playing in Global Chat
// Runs every minute: starts Nacho when no human is DJing,
// advances when the current track finishes.
// Playlist: shuffle bag in nacho_radio/queue (see src/nachoRadio.js).
// Every eligible beats_tracks doc plays once per cycle. The queue doc
// is server-only. live_dj still mirrors a human DJ booth.
// ================================================================
const { runNachoRadioTick } = require('./src/nachoRadio');
exports.nachoRadioTick = onSchedule({
    schedule: 'every 1 minutes',
    timeZone: 'UTC',
    region: 'us-central1',
    memory: '256MiB',
}, async () => {
    await runNachoRadioTick({ db: db, admin: admin });
});


// =============================================
// GIFTING, KEYS, CIPHERS
// Handlers live in src/gifting.js (rewards, limits, ledger, faucet payout).
// =============================================
const {
    awardDailyGifts,
    openGift,
    sendKeys,
    decryptCipher,
    ackCipherShare,
    claimCipherWin,
    claimCipherSats,
    adminResolveCipherSatsClaim,
    listMyCipherWins,
    adminListCipherWins,
    adminMarkCipherWinPaid,
} = require('./src/gifting');
exports.awardDailyGifts = awardDailyGifts;
exports.openGift = openGift;
exports.sendKeys = sendKeys;
exports.decryptCipher = decryptCipher;
exports.ackCipherShare = ackCipherShare;
exports.claimCipherWin = claimCipherWin;
exports.claimCipherSats = claimCipherSats;
exports.adminResolveCipherSatsClaim = adminResolveCipherSatsClaim;
exports.listMyCipherWins = listMyCipherWins;
exports.adminListCipherWins = adminListCipherWins;
exports.adminMarkCipherWinPaid = adminMarkCipherWinPaid;

// Daily say-hi. App Check is required, same as claimSats. The handlers
// grant XP and tickets only inside a transaction keyed by uid + server day.
const { bindResetLightningAddress } = require('./src/resetLightningAddress');
const resetLnFns = bindResetLightningAddress(functionsV1, {
    admin: admin,
    db: db,
    verifyTurnstile: verifyTurnstile,
    requireSecondFactor: function (data, context) {
        return secondFactor.requireFreshStepUp(secondFactor.stamp(data, context), 'resetLightningAddress');
    },
});
exports.resetLightningAddressOnce = resetLnFns.resetLightningAddressOnce;

// Faction choice. App Check is on the module bind so the index.js count stays
// the claimSats plus four PvP callables. syncUserFactionPoints delegates to it.
const { bindChooseFaction } = require('./src/chooseFaction');
const factionFns = bindChooseFaction(functionsV1, { admin: admin, db: db });
exports.chooseFaction = factionFns.chooseFaction;
exports.syncUserFactionPoints = factionFns.syncUserFactionPoints;

const { bindSayHi } = require('./src/sayHi');
const sayHiFns = bindSayHi(functionsV1, admin, db);
exports.armSayHi = sayHiFns.armSayHi;
exports.claimSayHi = sayHiFns.claimSayHi;

// Two-button age confirmation. App Check is required. Writes over18 /
// ageConfirmed18 or ageUnder18 on the user doc; clients cannot.
const { bindConfirmAge18 } = require('./src/confirmAge18');
const confirmAge18Fns = bindConfirmAge18(functionsV1, { admin: admin, db: db });
exports.confirmAge18 = confirmAge18Fns.confirmAge18;
exports.confirmAgeUnder18 = confirmAge18Fns.confirmAgeUnder18;
exports.adminUnconfirmAge18 = confirmAge18Fns.adminUnconfirmAge18;
exports.adminResetAge18 = confirmAge18Fns.adminResetAge18;
// Privacy choices opt-out. Admin SDK write so firestore.rules stay unchanged.
// Deploy is separate; the client already stores the choice in localStorage.
const { bindPrivacyShareOptOut } = require('./src/privacyShareOptOut');
const privacyShareFns = bindPrivacyShareOptOut(functionsV1, { admin: admin, db: db, HttpsError: functionsV1.https.HttpsError });
exports.setPrivacyShareOptOut = privacyShareFns.setPrivacyShareOptOut;

// Hidden reply bonus. App Check is required, same as claimSats. The handler
// grants XP only inside a transaction after it reads the chat message.
const { bindReplyBonus } = require('./src/replyBonus');
const replyBonusFns = bindReplyBonus(functionsV1, admin, db);
exports.claimReplyBonus = replyBonusFns.claimReplyBonus;
// claimOnboardingQuestStep, prepareGuestLink, linkGuestAccount, and setUsername.
const { registerOnboarding } = require('./src/onboardingApi');
Object.assign(exports, registerOnboarding({ db: db, admin: admin, functionsV1: functionsV1, secrets: [deletionHmacSecret] }));

// Account deletion. Owner (recent sign-in) or admin. Admin SDK writes only.
const { bindDeleteAccount } = require('./src/deleteAccount');
const deleteAccountFns = bindDeleteAccount(functionsV1, admin, db, [deletionHmacSecret]);
exports.deleteAccount = deleteAccountFns.deleteAccount;

const { bindEmailChange } = require('./src/emailChange');
const emailChangeFns = bindEmailChange(functionsV1, admin, db, deletionHmacSecret);
exports.prepareEmailChange = emailChangeFns.prepareEmailChange;
exports.syncEmailChange = emailChangeFns.syncEmailChange;
exports.confirmAccountLink = emailChangeFns.confirmAccountLink;

// Daily Timechain TV watch reward. Presence counting stays on
// tctvAggregatePresence; this callable only credits watch time.
const { tctvWatchHeartbeat } = require('./tctv-watch-callable');
exports.tctvWatchHeartbeat = tctvWatchHeartbeat;

// Spark Citizen teaser credit (1 completion per offset day, server clock).
const { sparkCitizenTeaser } = require('./spark-citizen-callable');
exports.sparkCitizenTeaser = sparkCitizenTeaser;

// Clears the one-time backfill badge toast. The script writes the flag.
const { ackBadgeBackfillToast } = require('./ack-badge-backfill');
exports.ackBadgeBackfillToast = ackBadgeBackfillToast;

// Topic discussions. Clients read topic_discussions; these callables are the
// only writers. postTopicComment awaits Nacho's reply before returning.
const { createTopicDiscussion } = require('./src/topicDiscussion');
const topicDiscussion = createTopicDiscussion({
    db: db,
    admin: admin,
    HttpsError: functionsV1.https.HttpsError,
});
exports.postTopicComment = functionsV1.runWith({ enforceAppCheck: true, timeoutSeconds: 30, memory: '256MB' }).https.onCall(topicDiscussion.postTopicComment);
exports.reportTopicComment = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(topicDiscussion.reportTopicComment);
exports.moderateTopicPost = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(topicDiscussion.moderateTopicPost);
exports.deleteTopicComment = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(topicDiscussion.deleteTopicComment);

// Topic ↔ Pleb Talk mirror. Deploy these with the callables above:
// postTopicComment, deleteTopicComment, moderateTopicPost,
// onForumPost, onForumShoutout, onForumPostBadgeCount, onForumReplyBadgeCount,
// onForumReplyToTopic, onForumReplyMirrorSync, onForumReplyMirrorDelete,
// onForumPostMirrorDelete, onTopicPostMirrorSync.
// Rules diff: forum_posts and forum_replies reject client writes of origin,
// mirrorOf, mirrorSync, topicChannel, topicPost, topicLink, anchorIndex,
// anchorHash, noAward, and mirrored. On a mirrored doc, hidden and deleted
// are frozen too. Topic discussion posts stay server-written. The author
// may change only body, and only while that doc is not hidden or deleted.
// Ordinary forum creates are not paced. users/{uid}/xp_ledger is server-only
// (topic conversation XP, source topic_conversation).
const topicForumMirror = require('./src/topicForumMirror');
const TOPIC_MIRROR_OPTS = { maxInstances: 10 };

exports.onForumReplyToTopic = onDocumentCreated({
    document: 'forum_replies/{replyId}',
    maxInstances: TOPIC_MIRROR_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    try {
        const fresh = await db.collection('forum_replies').doc(event.params.replyId).get();
        if (!fresh.exists) return null;
        const data = fresh.data() || {};
        if (data.deleted === true || data.hidden === true) return null;
        await topicForumMirror.mirrorForumReplyToTopic({
            db: db,
            admin: admin,
            replyId: event.params.replyId,
            data: data,
        });
    } catch (e) {
        console.warn('[onForumReplyToTopic]', e && e.message ? e.message : '');
    }
    return null;
});

exports.onForumReplyMirrorSync = onDocumentUpdated({
    document: 'forum_replies/{replyId}',
    maxInstances: TOPIC_MIRROR_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    try {
        await topicForumMirror.syncForumReplyEdit({
            db: db,
            admin: admin,
            replyId: event.params.replyId,
            before: event.data.before.data(),
            after: event.data.after.data(),
        });
    } catch (e) {
        console.warn('[onForumReplyMirrorSync]', e && e.message ? e.message : '');
    }
    return null;
});

exports.onForumReplyMirrorDelete = onDocumentDeleted({
    document: 'forum_replies/{replyId}',
    maxInstances: TOPIC_MIRROR_OPTS.maxInstances,
}, async (event) => {
    try {
        await topicForumMirror.syncForumReplyDelete({
            db: db,
            admin: admin,
            replyId: event.params.replyId,
            before: event.data && event.data.data ? event.data.data() : {},
        });
    } catch (e) {
        console.warn('[onForumReplyMirrorDelete]', e && e.message ? e.message : '');
    }
    return null;
});

exports.onForumPostMirrorDelete = onDocumentDeleted({
    document: 'forum_posts/{postId}',
    maxInstances: TOPIC_MIRROR_OPTS.maxInstances,
}, async (event) => {
    try {
        await topicForumMirror.syncForumPostDelete({
            db: db,
            admin: admin,
            postId: event.params.postId,
            before: event.data && event.data.data ? event.data.data() : {},
        });
    } catch (e) {
        console.warn('[onForumPostMirrorDelete]', e && e.message ? e.message : '');
    }
    return null;
});

exports.onTopicPostMirrorSync = onDocumentUpdated({
    document: 'topic_discussions/{channelId}/posts/{postId}',
    maxInstances: TOPIC_MIRROR_OPTS.maxInstances,
}, async (event) => {
    if (!event.data) return null;
    try {
        await topicForumMirror.syncTopicToForum({
            db: db,
            admin: admin,
            channelId: event.params.channelId,
            postId: event.params.postId,
            before: event.data.before.data(),
            after: event.data.after.data(),
        });
    } catch (e) {
        console.warn('[onTopicPostMirrorSync]', e && e.message ? e.message : '');
    }
    return null;
});

// Timechain TV drip pot (server-side accrual, reserve, idempotent payouts).
const tctvDrip = require('./tctv-drip');
exports.tctvDripCheckin = tctvDrip.tctvDripCheckin;
exports.tctvDripTick = tctvDrip.tctvDripTick;

// Faction race end prizes: winner detection (once), Nacho announcement,
// badges/titles/flair, and the admin-approved pot of sats.
const factionRace = require('./src/factionRaceJobs').factory({ functionsV1, admin, db, onDocumentWritten });
exports.onFactionTotalsWritten = factionRace.onFactionTotalsWritten;
exports.adminFactionRaceBreakdown = factionRace.adminFactionRaceBreakdown;
// adminApproveFactionPayout (and the old Favor approve step) are NOT
// exported, so a deploy can never ship them (Red Team #311). The handler
// code stays in factionRaceJobs.js for reference; it is never deployed.

// Sitewide daily caps (unlocks + faucet). Admin-only settings; logged like
// the kill switch. Not gated: admins can still change the numbers offline.
exports.adminGetSitewideCaps = sitewideCaps.makeAdminGetSitewideCaps({
    functionsV1: functionsV1,
    admin: admin,
    db: db,
    runWith: { enforceAppCheck: true, secrets: ['TOTP_ENCRYPTION_KEY'], serviceAccount: runtimeSa('adminGetSitewideCaps') },
});
exports.adminSetSitewideCaps = sitewideCaps.makeAdminSetSitewideCaps({
    functionsV1: functionsV1,
    admin: admin,
    db: db,
    runWith: { enforceAppCheck: true, secrets: ['TOTP_ENCRYPTION_KEY'], serviceAccount: runtimeSa('adminSetSitewideCaps') },
});

// ================================================================
// IN-APP SURVEY (Citadel Spark survey). One 25 OrangeTix grant per uid,
// server-side, idempotent and audited (survey_responses/{uid} is
// create-only). App Check + rate limit. Gated by the kill switch below, and
// closed for good once the switch has flipped after the survey opened.
// ================================================================
exports.submitSurvey = require('./src/survey').makeSubmitSurvey({
    // deletionHmacSecret: the deleted_accounts tombstone lookup (re-created accounts get no grant).
    runWith: { enforceAppCheck: true, secrets: [deletionHmacSecret] },
    functionsV1: functionsV1,
    admin: admin,
    getDb: function () { return db; },
});

// ================================================================
// KILL SWITCH — admin-only app-wide offline switch (config/killSwitch).
// adminSetKillSwitch requires the admin claim, App Check, a recent
// sign-in, and a 24h-old second factor. It checks backups (warning only),
// flips first, then starts a managed export in the background. A failed
// snapshot never undoes the shutdown. Audit rows are append-only.
// Keep this block LAST: it wraps exports defined above.
// ================================================================
const killSwitch = require('./src/killSwitch');
exports.adminSetKillSwitch = killSwitch.makeAdminSetKillSwitch({
    functionsV1: functionsV1,
    admin: admin,
    db: db,
    runWith: { enforceAppCheck: true, secrets: [tgBotTokenSecret, 'TOTP_ENCRYPTION_KEY'], serviceAccount: runtimeSa('adminSetKillSwitch') },
    sendPhilDm: function (text) { return require('./src/raidBossEngine').sendPhilDm(text); },
    listAdminUids: _listAdminClaimUids,
});
// Settle an expired auto-return even if no admin opens the panel. Same
// runtime SA as adminSetKillSwitch. Not gated — it is how the app comes back.
exports.killSwitchAutoReturnTick = onSchedule({
    schedule: 'every 5 minutes',
    timeZone: 'UTC',
    secrets: [tgBotTokenSecret],
    serviceAccount: runtimeSa('killSwitchAutoReturnTick'),
}, killSwitch.makeAutoReturnTick({
    admin: admin,
    db: db,
    sendPhilDm: function (text) { return require('./src/raidBossEngine').sendPhilDm(text); },
    listAdminUids: _listAdminClaimUids,
}));
killSwitch.gateExports(exports, killSwitch.gatedNames(), {
    readState: killSwitch.makeReader(function () { return db; }),
    HttpsError: functionsV1.https.HttpsError,
    onSkip: async function (name, why) {
        await db.collection('admin_notifications').add({
            type: 'kill_switch_skipped_job', fn: name, why: why,
            createdAt: admin.firestore.FieldValue.serverTimestamp(), read: false,
        });
    },
});
