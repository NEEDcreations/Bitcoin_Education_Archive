'use strict';
const { runtimeSa } = require('./runtimeServiceAccounts');

// Gifts, keys, and locked ciphers.
// The client is hostile: rewards, limits, and RNG live here.
// Admin SDK writes bypass Firestore rules; rules still deny client writes.

const functionsV1 = require('firebase-functions/v1');
const { defineSecret } = require('firebase-functions/params');
const deletionHmacSecret = defineSecret('DELETION_HMAC_SECRET');
const admin = require('./firebaseAdmin.js');
const crypto = require('crypto');
const dns = require('dns').promises;
const bolt11 = require('bolt11');
const { resolveLnurlInvoice } = require('./lnurlResolve');
const tipConfirm = require('./tipConfirm');
const { checkRouteFees } = require('./favorBlockClaims');
const { NWCClient } = require('@getalby/sdk');
const { updatePeerLevelAfterGift } = require('./peerLevel');
const faucetGuard = require('./faucetGuard');
const age18Sats = require('./age18Sats');
const payFailGuard = require('./payFailGuard');
const { rollCipherReward, satsDisposition, ALLOWED_SATS_AMOUNTS } = require('./cipherReward');
const {
    creditDocId,
    planCipherSatsClaim,
    cipherClaimUserPatch,
    assessAttemptRate,
    normalizeClaimState,
    claimsDisabledFromConfig,
    claimReadyToPay,
    lockOwnedByClaim,
    adminMayResolveClaim,
    adminReleaseFromLookup,
    RATE_ERROR,
    UNAVAILABLE,
} = require('./cipherSatsClaim');
const { planCipherShare, senderFromKey, clonePrize } = require('./cipherShare');
const { rollGiftReward: rollGiftRewardImpl, rollGiftCount, unmatchedLabels } = require('./giftRoll');
const { applyDailyXp } = require('./applyDailyXp');
const rewardNotify = require('./rewardNotify');
const { planXpGrant } = require('./grantXp');
const {
    assessCipherClaim,
    isSatsBanned,
    rewardBlocked,
    SATS_BANNED_ERROR,
    lookupRequestFromDecoded,
    shouldLookupPay,
    lookupSettlement,
    classifyLookup,
    adminClaimFlag,
} = require('./cipherClaim');
const { planShoutout, applyShoutoutCap, shoutoutDocId } = require('./shoutout');
const sitewideCaps = require('./sitewideCaps');
const monthlyBudget = require('./monthlySatsBudget');
const { publishShoutoutOnce } = require('./shoutoutPublish');
const { mirrorShoutoutOnce } = require('./telegramBridge');

const db = admin.firestore();

function rewardStamp() {
    return admin.firestore.FieldValue.serverTimestamp();
}

const CIPHER_LABELS = ['3A', '7F', 'B2', 'D9', '1C', '8E', 'A4', 'F6'];
const CIPHER_OPENS_PER_DAY = 21;
const KEYS_PER_SEND = 3;
const WALLET_FLOOR_SATS = 5000; // matches FAUCET.WALLET_BALANCE_FLOOR_SATS
const KEY_SEND_XP = 25;
// Payout wallet comes from the NWC_URL secret (bound below), read per call.
const { nwcUrlSecret, nwcUrl } = require('./nwcSecret');

const GIFT_CLOSET_ITEMS = [
    { id: 'orange_scarf',    name: 'Bitcoin Scarf',    emoji: '🧣' },
    { id: 'sunglasses',      name: 'Cool Shades',      emoji: '🕶️' },
    { id: 'bowtie',          name: 'Fancy Bowtie',     emoji: '🎀' },
    { id: 'mining_helmet',   name: 'Mining Helmet',    emoji: '⛑️' },
    { id: 'lightning_chain', name: 'Lightning Chain',  emoji: '⚡' },
    { id: 'party_hat',       name: 'Party Hat',        emoji: '🎉' },
    { id: 'hodl_hoodie',     name: 'HODL Hoodie',      emoji: '🧥' },
    { id: 'laser_eyes',      name: 'Laser Eyes',       emoji: '🔴' },
    { id: 'wizard_hat',      name: 'Wizard Hat',       emoji: '🪄' },
    { id: 'crown',           name: 'Royal Crown',      emoji: '👑' },
    { id: 'steak',           name: 'Proof of Steak',   emoji: '🥩' },
    { id: 'diamond_hooves',  name: 'Diamond Hooves',   emoji: '💎' },
    { id: 'astronaut',       name: 'Moon Helmet',      emoji: '🪖' },
    { id: 'cape_permanent',  name: 'Hero Cape',        emoji: '🦸' },
];

function getOffsetDateKey() {
    const shifted = new Date(Date.now() - 5 * 3600 * 1000);
    return shifted.toISOString().split('T')[0];
}

function utcDateKey() {
    return new Date().toISOString().slice(0, 10);
}

function httpsError(code, message) {
    return new functionsV1.https.HttpsError(code, message);
}

function requireUser(context) {
    if (!context.auth) throw httpsError('unauthenticated', 'Must be signed in');
    if (context.auth.token.firebase.sign_in_provider === 'anonymous') {
        throw httpsError('unauthenticated', 'Must use a real account');
    }
    return context.auth.uid;
}

function safeName(name) {
    return String(name || 'a Bitcoiner').replace(/[\r\n<>]/g, ' ').trim().slice(0, 40) || 'a Bitcoiner';
}

function withTimeout(promise, ms, label) {
    return Promise.race([
        promise,
        new Promise(function(_, reject) {
            setTimeout(function() { reject(new Error('[TIMEOUT] ' + label)); }, ms);
        }),
    ]);
}

function rollGiftReward(bias) {
    const opts = { labels: CIPHER_LABELS, closet: GIFT_CLOSET_ITEMS };
    if (bias) {
        if (Array.isArray(bias.preferredKeyLabels)) opts.preferredKeyLabels = bias.preferredKeyLabels;
        if (Array.isArray(bias.preferredCipherLabels)) opts.preferredCipherLabels = bias.preferredCipherLabels;
    }
    return rollGiftRewardImpl(opts);
}

function labelsFromSnap(snap) {
    const out = [];
    if (!snap || !snap.docs) return out;
    snap.docs.forEach(function(doc) {
        const label = doc.data() && doc.data().label;
        if (label) out.push(label);
    });
    return out;
}

function biasFromHoldings(keyLabels, cipherLabels) {
    const u = unmatchedLabels(keyLabels, cipherLabels);
    return {
        preferredKeyLabels: u.forKeys,
        preferredCipherLabels: u.forCiphers,
    };
}

function publicReward(reward) {
    const out = { rewardType: reward.rewardType };
    if (reward.ticketCount != null) out.ticketCount = reward.ticketCount;
    if (reward.xpAmount != null) out.xpAmount = reward.xpAmount;
    if (reward.itemId) out.itemId = reward.itemId;
    if (reward.itemName) out.itemName = reward.itemName;
    if (reward.itemEmoji) out.itemEmoji = reward.itemEmoji;
    if (reward.closetDupe) out.closetDupe = true;
    if (Array.isArray(reward.keyLabels)) out.keyLabels = reward.keyLabels.slice();
    if (Array.isArray(reward.cipherLabels)) out.cipherLabels = reward.cipherLabels.slice();
    if (Array.isArray(reward.keyIds)) out.keyIds = reward.keyIds.slice();
    if (Array.isArray(reward.cipherIds)) out.cipherIds = reward.cipherIds.slice();
    if (reward.satsAmount) out.satsAmount = reward.satsAmount;
    if (reward.winId) out.winId = reward.winId;
    if (reward.satsStatus) out.satsStatus = reward.satsStatus;
    if (reward.cipherSatsBalance != null) out.cipherSatsBalance = reward.cipherSatsBalance;
    if (reward.shoutoutConverted) out.shoutoutConverted = true;
    if (reward.conversionMessage) out.conversionMessage = reward.conversionMessage;
    return out;
}

async function postNacho(text, mentionUid) {
    // isNachoAuto must be false. The global chat listener only shows
    // isNachoAuto == false, so a true flag writes a message nobody sees.
    // mentionUid is what turns the first @username into a profile tag.
    const msg = {
        uid: 'nacho-bot',
        name: 'Nacho 🦌',
        text: text,
        isNachoAuto: false,
        ts: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (mentionUid) msg.mentionUid = mentionUid;
    await db.collection('global_chat').add(msg);
}

// One chat message per prize. publishShoutoutOnce writes the chat doc and
// returns whether this call actually posted it. The mention push runs only
// then, so a retry does not notify twice. PlebTalk and Marketplace shoutouts
// go through announceActivity and do not push.
async function publishShoutout(markerRef, plan) {
    const published = await publishShoutoutOnce({
        db: db,
        admin: admin,
        markerRef: markerRef,
        plan: plan,
    });
    if (published && published.wrote && plan.mentionUid && !plan.activityRef) {
        try {
            const { sendUserPush } = require('./push');
            await sendUserPush(plan.mentionUid, 'mentions', {
                title: 'Nacho mentioned you',
                body: 'Your shoutout is in global chat.',
                url: 'https://bitcoineducation.quest/#chat'
            });
        } catch (e) { console.warn('[shoutout] push failed:', e.message); }
    }
    return published;
}

async function maybeAnnounceShoutout(opts) {
    const userRef = db.collection('users').doc(opts.uid);
    const ledgerRef = db.collection('faucet_ledger').doc(opts.uid);
    const [uSnap, lSnap, mSnap] = await Promise.all([
        userRef.get(),
        ledgerRef.get(),
        opts.markerRef.get(),
    ]);
    const user = uSnap.exists ? uSnap.data() : {};
    const ledger = lSnap.exists ? lSnap.data() : null;
    const marker = mSnap.exists ? mSnap.data() : {};
    const plan = planShoutout({
        rewardType: 'nacho_shoutout',
        banned: isSatsBanned(user, ledger),
        alreadyPosted: marker.shoutoutPosted === true,
        username: user.username,
        uid: opts.uid,
        prizeId: opts.prizeId,
    });
    if (!plan.post) {
        if (plan.reason === 'banned' && marker.shoutoutPosted !== true) {
            await opts.markerRef.set({ shoutoutSkipped: 'banned' }, { merge: true }).catch(function() {});
        } else if (plan.reason === 'already_posted') {
            // openGift retries this function after the chat doc exists. Mirror
            // is skipped when telegramMsgId or telegramMirrored is already set.
            await mirrorShoutoutQuiet(shoutoutDocId(opts.prizeId), 'global_chat');
        }
        return plan;
    }
    await publishShoutout(opts.markerRef, plan);
    await mirrorShoutoutQuiet(plan.docId, plan.collection, plan.text);
    return plan;
}

// Best-effort. mirrorShoutoutOnce already swallows bridge errors; this guard
// keeps a surprise throw from failing the gift open or posting twice on retry.
async function mirrorShoutoutQuiet(docId, collection, text) {
    try {
        await mirrorShoutoutOnce({
            db: db,
            docId: docId,
            collection: collection || 'global_chat',
            text: text,
        });
    } catch (err) {
        console.warn('[shoutout] telegram mirror failed');
    }
}

function nachoSatsText(username, amount) {
    return '🔓⚡ @' + safeName(username) + ' just won ' + Number(amount).toLocaleString('en-US') +
        ' sats from a locked cipher! Send peer requests and spin the daily wheel to get locked ciphers of your own. 🔑🎡';
}

// ─── Award daily gifts (transactional, no inventory cap) ─────────────────────

const awardDailyGifts = functionsV1.https.onCall(async (data, context) => {
    const uid = requireUser(context);
    const today = getOffsetDateKey();
    const userRef = db.collection('users').doc(uid);

    const result = await db.runTransaction(async (t) => {
        const userDoc = await t.get(userRef);
        if (!userDoc.exists) throw httpsError('not-found', 'User not found');
        if (userDoc.data().lastGiftSpinDate === today) return { alreadyAwarded: true };

        // All reads before writes. Bias new key/cipher labels toward the
        // player's unmatched inventory so gifts are more often usable.
        const keysInvSnap = await t.get(
            db.collection('keys').where('ownerId', '==', uid).where('status', '==', 'inventory').limit(100)
        );
        const keysPeerSnap = await t.get(
            db.collection('keys').where('ownerId', '==', uid).where('status', '==', 'sent').limit(100)
        );
        const ciphersSnap = await t.get(
            db.collection('locked_ciphers').where('ownerId', '==', uid).where('status', '==', 'inventory').limit(200)
        );
        const bias = biasFromHoldings(
            labelsFromSnap(keysInvSnap).concat(labelsFromSnap(keysPeerSnap)),
            labelsFromSnap(ciphersSnap)
        );

        const giftsToAdd = rollGiftCount();
        const gifts = [];

        for (let i = 0; i < giftsToAdd; i++) {
            const reward = rollGiftReward(bias);
            const giftRef = db.collection('gifts').doc();
            const secretRef = db.collection('gift_secrets').doc(giftRef.id);
            t.set(giftRef, {
                ownerId: uid,
                status: 'unopened',
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
                createdDateKey: today,
                rewardType: reward.rewardType,
            });
            t.set(secretRef, Object.assign({}, reward, {
                ownerId: uid,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
            }));
            gifts.push({ id: giftRef.id, rewardType: reward.rewardType });
        }

        t.update(userRef, { lastGiftSpinDate: today });
        if (giftsToAdd > 0) {
            try {
                rewardNotify.apply(t, db, rewardStamp(), rewardNotify.plan({
                    uid: uid,
                    onceKey: 'gifts_' + today,
                    type: 'gift_received',
                    icon: '🎁',
                    targetType: 'gift',
                    targetId: gifts[0] ? gifts[0].id : null,
                    message: '🎁 You received ' + giftsToAdd + ' gift' + (giftsToAdd === 1 ? '' : 's') + '. Open them to see what is inside.',
                }));
            } catch (notifyErr) {
                console.warn('[awardDailyGifts] reward notify skipped:', notifyErr && notifyErr.message);
            }
        }
        return { success: true, giftsAdded: giftsToAdd, gifts: gifts };
    });

    return result;
});

// ─── Open a gift (new unopened, or legacy inventory / sent) ──────────────────

const OPEN_STATUSES = { unopened: true, inventory: true, sent: true };

const openGift = functionsV1.https.onCall(async (data, context) => {
    const secondFactor = require('./secondFactor');
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    const uid = requireUser(context);
    const giftId = (data.giftId || '').toString().trim();
    if (!giftId || giftId.length > 128) throw httpsError('invalid-argument', 'Invalid giftId');

    const giftRef = db.collection('gifts').doc(giftId);
    const secretRef = db.collection('gift_secrets').doc(giftId);
    const userRef = db.collection('users').doc(uid);
    let rewardResult = null;
    let peerSender = null;
    let giftPointsBefore = 0;
    let shoutoutWon = false;

    await db.runTransaction(async (t) => {
        const giftDay = getOffsetDateKey();
        const dailyRef = userRef.collection('daily_points').doc(giftDay);
        const ledgerRef = db.collection('faucet_ledger').doc(uid);
        const giftDoc = await t.get(giftRef);
        const secretDoc = await t.get(secretRef);
        const userDoc = await t.get(userRef);
        const dailyDoc = await t.get(dailyRef);
        const ledgerDoc = await t.get(ledgerRef);

        if (!giftDoc.exists) throw httpsError('not-found', 'Gift not found');
        if (!userDoc.exists) throw httpsError('not-found', 'User not found');

        const gift = giftDoc.data();
        const user = userDoc.data();
        if (gift.ownerId !== uid) throw httpsError('permission-denied', 'Not your gift');
        if (gift.status === 'opened') throw httpsError('already-exists', 'Gift already opened');
        if (!OPEN_STATUSES[gift.status]) throw httpsError('failed-precondition', 'Gift not ready to open');
        if (gift.status === 'sent' && gift.sentTo && gift.sentTo !== uid) {
            throw httpsError('permission-denied', 'Gift not addressed to you');
        }

        let reward = null;
        if (secretDoc.exists && secretDoc.data().rewardType) reward = secretDoc.data();
        else if (gift.rewardData && gift.rewardData.rewardType) reward = gift.rewardData;
        else {
            console.warn('[openGift] missing secret, rolling fresh reward for ' + giftId);
            const keysInvSnap = await t.get(
                db.collection('keys').where('ownerId', '==', uid).where('status', '==', 'inventory').limit(100)
            );
            const keysPeerSnap = await t.get(
                db.collection('keys').where('ownerId', '==', uid).where('status', '==', 'sent').limit(100)
            );
            const ciphersSnap = await t.get(
                db.collection('locked_ciphers').where('ownerId', '==', uid).where('status', '==', 'inventory').limit(200)
            );
            reward = rollGiftReward(biasFromHoldings(
                labelsFromSnap(keysInvSnap).concat(labelsFromSnap(keysPeerSnap)),
                labelsFromSnap(ciphersSnap)
            ));
        }

        const userUpdate = {};
        const now = admin.firestore.FieldValue.serverTimestamp();
        const keyIds = [];
        const cipherIds = [];

        // The reward was rolled when the gift was created. Apply the weekly
        // cap here, on the stored reward, so older 5% shoutouts convert too.
        // lastShoutoutAt is written in this same transaction; a concurrent
        // open retries, sees the stamp, and converts instead of posting.
        if (reward && reward.rewardType === 'nacho_shoutout') {
            const cap = applyShoutoutCap({
                reward: reward,
                lastShoutoutAt: user.lastShoutoutAt,
                nowMs: Date.now(),
            });
            reward = cap.reward;
            if (cap.awarded) {
                userUpdate.lastShoutoutAt = now;
                userUpdate.giftShoutoutWon = true;
                shoutoutWon = true;
            }
        }
        userUpdate.giftsOpened = admin.firestore.FieldValue.increment(1);

        if (reward.rewardType === 'tickets') {
            userUpdate.orangeTickets = admin.firestore.FieldValue.increment(reward.ticketCount || 1);
        } else if (reward.rewardType === 'xp_bonus') {
            const ledger = ledgerDoc.exists ? (ledgerDoc.data() || {}) : null;
            let xp = reward.xpAmount || 50;
            let giftDoubled = false;
            if (rewardBlocked(user, ledger)) xp = 0;
            else {
                const used = dailyDoc.exists ? (Number(dailyDoc.data().total) || 0) : 0;
                const giftPlan = planXpGrant({ base: xp, user: user, now: Date.now(), dailyUsed: used });
                xp = giftPlan.awarded;
                giftDoubled = giftPlan.doubled === true;
                if (xp > 0) {
                    t.set(dailyRef, {
                        total: giftPlan.dailyXp,
                        lastUpdated: now,
                    }, { merge: true });
                }
            }
            reward = Object.assign({}, reward, { xpAmount: xp, doubled: giftDoubled });
            if (xp > 0) {
                userUpdate.points = admin.firestore.FieldValue.increment(xp);
                userUpdate.weeklyXP = admin.firestore.FieldValue.increment(xp);
                userUpdate.monthlyXP = admin.firestore.FieldValue.increment(xp);
            }
        } else if (reward.rewardType === 'streak_shield') {
            userUpdate.streakFreezes = admin.firestore.FieldValue.increment(1);
        } else if (reward.rewardType === 'closet_item') {
            const existing = user.spinClosetItems || [];
            if (reward.itemId && existing.indexOf(reward.itemId) === -1) {
                userUpdate.spinClosetItems = admin.firestore.FieldValue.arrayUnion(reward.itemId);
            } else {
                reward = Object.assign({}, reward, { rewardType: 'tickets', ticketCount: 1, closetDupe: true });
                userUpdate.orangeTickets = admin.firestore.FieldValue.increment(1);
            }
        } else if (reward.rewardType === 'keys' && Array.isArray(reward.keyLabels)) {
            reward.keyLabels.forEach(function(label) {
                if (CIPHER_LABELS.indexOf(label) === -1) return;
                const keyRef = db.collection('keys').doc();
                keyIds.push(keyRef.id);
                // A key the user earns has no sender. sendKeys writes that field.
                t.set(keyRef, {
                    ownerId: uid,
                    label: label,
                    status: 'inventory',
                    createdAt: now,
                    sentTo: null,
                    sentBy: null,
                    sentByName: null,
                    sentAt: null,
                    consumedAt: null,
                });
            });
            reward = Object.assign({}, reward, { keyIds: keyIds });
        } else if (reward.rewardType === 'locked_ciphers' && Array.isArray(reward.cipherLabels)) {
            reward.cipherLabels.forEach(function(label) {
                if (CIPHER_LABELS.indexOf(label) === -1) return;
                const cRef = db.collection('locked_ciphers').doc();
                cipherIds.push(cRef.id);
                t.set(cRef, {
                    ownerId: uid,
                    label: label,
                    status: 'inventory',
                    createdAt: now,
                    openedAt: null,
                });
            });
            reward = Object.assign({}, reward, { cipherIds: cipherIds });
        }

        t.update(giftRef, {
            status: 'opened',
            openedAt: now,
            openedBy: uid,
            rewardData: admin.firestore.FieldValue.delete(),
        });
        if (secretDoc.exists) t.delete(secretRef);
        if (Object.keys(userUpdate).length) t.update(userRef, userUpdate);

        if (gift.status === 'sent' && gift.sentBy && gift.sentBy !== uid) {
            peerSender = gift.sentBy;
            t.delete(db.collection('gift_pending_pairs').doc(gift.sentBy + '_' + uid));
        }

        rewardResult = reward;
        giftPointsBefore = user.points || 0;
    });

    if (peerSender) {
        try {
            const level = await updatePeerLevelAfterGift(peerSender, uid);
            await require('./badgeCredit').creditPeerLevel(db, admin, peerSender, uid, level);
        } catch (e) { console.warn('[openGift] peerLevel failed:', e.message); }
    }
    try {
        const ids = require('./grantBadge').familyFor('giftsOpened');
        if (shoutoutWon) ids.push('gift_lucky_shoutout');
        await require('./badgeCredit').grantIds(db, admin, uid, ids);
    } catch (e) { console.warn('[openGift] badges', e.message); }

    if (rewardResult) {
        const spec = { uid: uid, sourceLabel: 'opening a gift', icon: '🎁', pointsBefore: giftPointsBefore, pointsDelta: 0 };
        if (rewardResult.rewardType === 'tickets') {
            spec.tickets = rewardResult.ticketCount || 1;
            if (rewardResult.closetDupe) spec.sourceLabel = 'opening a gift (closet item already owned)';
        } else if (rewardResult.rewardType === 'xp_bonus') {
            spec.xp = rewardResult.xpAmount || 50;
            spec.pointsDelta = spec.xp;
        } else if (rewardResult.rewardType === 'streak_shield') {
            spec.freezes = 1;
            spec.icon = '🧊';
        } else if (rewardResult.rewardType === 'closet_item') {
            spec.gains = ['👔 a closet item'];
            spec.icon = '👔';
        } else if (rewardResult.rewardType === 'keys') {
            const labels = (rewardResult.keyLabels || []).filter(Boolean).join(', ');
            spec.message = '🔑 You received ' + (labels || 'a key') + ' from opening a gift';
            spec.icon = '🔑';
        } else if (rewardResult.rewardType === 'locked_ciphers') {
            const labels = (rewardResult.cipherLabels || []).filter(Boolean).join(', ');
            spec.message = '🔒 You received locked cipher ' + (labels || '') + ' from opening a gift';
            spec.icon = '🔒';
        } else if (rewardResult.rewardType === 'nacho_shoutout') {
            spec.message = '🎁 Nacho shoutout from opening a gift';
        }
        if (spec.tickets || spec.xp || spec.freezes || spec.gains || spec.message) {
            await rewardNotify.safeCommit(db, rewardStamp(), rewardNotify.plan(spec));
        }
    }

    if (rewardResult && rewardResult.rewardType === 'nacho_shoutout') {
        var shoutErr = null;
        for (var attempt = 0; attempt < 3; attempt++) {
            try {
                await maybeAnnounceShoutout({ uid: uid, prizeId: 'gift_' + giftId, markerRef: giftRef });
                shoutErr = null;
                break;
            } catch (e) { shoutErr = e; }
        }
        if (shoutErr) console.warn('[openGift] nacho shoutout failed:', shoutErr.message);
    }

    return { success: true, reward: publicReward(rewardResult || { rewardType: 'tickets', ticketCount: 1 }) };
});

// ─── Send keys (no client bypass; 1 send of up to 3 per recipient per UTC day)

const sendKeys = functionsV1.https.onCall(async (data, context) => {
    const secondFactor = require('./secondFactor');
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    const uid = requireUser(context);
    const recipientUid = (data.recipientUid || '').toString().trim();
    const keyIds = Array.isArray(data.keyIds) ? data.keyIds.map(function(k) { return String(k).trim(); }).filter(Boolean) : [];
    const todayUtc = utcDateKey();
    const todayOffset = getOffsetDateKey();

    if (!recipientUid || recipientUid.length > 128) throw httpsError('invalid-argument', 'Invalid recipient');
    if (uid === recipientUid) throw httpsError('invalid-argument', 'Cannot send keys to yourself');
    if (keyIds.length < 1 || keyIds.length > KEYS_PER_SEND) throw httpsError('invalid-argument', 'Send 1 to 3 keys');
    if (new Set(keyIds).size !== keyIds.length) throw httpsError('invalid-argument', 'Duplicate key');

    const pairIds = Array.from(new Set([
        uid + '_' + recipientUid + '_' + todayUtc,
        uid + '_' + recipientUid + '_' + todayOffset,
    ]));
    const pairRefs = pairIds.map(function(id) { return db.collection('key_send_pairs').doc(id); });
    const canonicalRef = pairRefs[0];
    const senderRef = db.collection('users').doc(uid);
    const recipRef = db.collection('users').doc(recipientUid);
    // Same ban doc openGift reads. There is no sats_ledger collection.
    const ledgerRef = db.collection('faucet_ledger').doc(uid);
    const keyRefs = keyIds.map(function(id) { return db.collection('keys').doc(id); });

    let senderName = 'Someone';
    let xpAwarded = 0;
    let sentLabels = [];
    let senderPointsBefore = 0;

    await db.runTransaction(async (t) => {
        const docs = await Promise.all([
            t.get(senderRef),
            t.get(recipRef),
            t.get(ledgerRef),
        ].concat(pairRefs.map(function(r) { return t.get(r); }), keyRefs.map(function(r) { return t.get(r); })));

        const senderDoc = docs[0];
        const recipDoc = docs[1];
        const ledgerDoc = docs[2];
        const pairDocs = docs.slice(3, 3 + pairRefs.length);
        const keyDocs = docs.slice(3 + pairRefs.length);

        if (!senderDoc.exists) throw httpsError('not-found', 'Sender not found');
        if (!recipDoc.exists) throw httpsError('not-found', 'Recipient not found');

        const sender = senderDoc.data();
        const ledger = ledgerDoc.exists ? (ledgerDoc.data() || {}) : null;
        if (rewardBlocked(sender, ledger)) {
            throw httpsError('permission-denied', 'Key sends are disabled on this account.');
        }
        senderName = safeName(sender.username || 'Someone');
        senderPointsBefore = sender.points || 0;
        sentLabels = [];
        const peers = sender.peers || [];
        if (peers.indexOf(recipientUid) === -1) throw httpsError('failed-precondition', 'You must be peers to send keys');

        pairDocs.forEach(function(pairDoc) {
            if (pairDoc.exists) {
                throw httpsError('failed-precondition', 'Already sent keys to this peer today. Come back tomorrow!');
            }
        });

        keyDocs.forEach(function(keyDoc) {
            if (!keyDoc.exists) throw httpsError('not-found', 'One or more keys not found');
            const key = keyDoc.data();
            if (key.ownerId !== uid) throw httpsError('permission-denied', 'Not your key');
            if (key.status !== 'inventory') throw httpsError('failed-precondition', 'Key already sent or used');
            if (CIPHER_LABELS.indexOf(key.label) === -1) throw httpsError('invalid-argument', 'Invalid key label');
            sentLabels.push(key.label);
        });

        const xpGrant = await applyDailyXp(uid, KEY_SEND_XP, t, {
            day: todayOffset,
            userRef: senderRef,
            user: sender,
            now: Date.now(),
        });
        xpAwarded = xpGrant.awarded;

        const now = admin.firestore.FieldValue.serverTimestamp();
        for (let i = 0; i < keyDocs.length; i++) {
            t.update(keyRefs[i], {
                status: 'sent',
                sentTo: recipientUid,
                sentBy: uid,
                sentByName: senderName,
                sentAt: now,
                ownerId: recipientUid,
                sendPairId: canonicalRef.id,
                // Server-only provenance. Clients cannot write keys, and this
                // call ignores any sender the client put on the request.
                sender: uid,
            });
        }

        t.set(canonicalRef, {
            senderUid: uid,
            recipientUid: recipientUid,
            keyIds: keyIds,
            keyCount: keyIds.length,
            date: todayUtc,
            createdAt: now,
        });

        const prevDate = sender.keysSentDate || '';
        const already = prevDate === todayUtc && Array.isArray(sender.keysSentTo) ? sender.keysSentTo.slice() : [];
        if (already.indexOf(recipientUid) === -1) already.push(recipientUid);
        const senderUpdate = {
            keysSentDate: todayUtc,
            keysSentTo: already,
        };
        if (xpGrant.awarded > 0) {
            senderUpdate.points = admin.firestore.FieldValue.increment(xpGrant.awarded);
            senderUpdate.weeklyXP = admin.firestore.FieldValue.increment(xpGrant.awarded);
            senderUpdate.monthlyXP = admin.firestore.FieldValue.increment(xpGrant.awarded);
            t.set(xpGrant.dailyRef, {
                total: xpGrant.dailyXp,
                lastUpdated: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
        }
        t.update(senderRef, senderUpdate);
    });

    try {
        try {
            const { sendUserPush } = require('./push');
            await sendUserPush(recipientUid, 'gifts', {
                title: 'Keys received',
                body: senderName + ' sent you ' + keyIds.length + ' key' + (keyIds.length > 1 ? 's' : '') + '.',
                url: 'https://bitcoineducation.quest/#questhub'
            });
        } catch (pushErr) { console.warn('[sendKeys] push failed:', pushErr.message); }
        const labelText = sentLabels.filter(Boolean).join(', ');
        const keyWord = sentLabels.length === 1 ? 'an ' + (labelText || 'key') : (labelText || (keyIds.length + ' keys'));
        await rewardNotify.safeCommit(db, rewardStamp(), rewardNotify.plan({
            uid: recipientUid,
            type: 'keys_received',
            icon: '🔑',
            targetType: 'keys',
            message: '🔑 You received ' + keyWord + ' from @' + senderName,
            onceKey: 'keys_' + uid + '_' + todayUtc,
        }).concat(xpAwarded > 0 ? rewardNotify.plan({
            uid: uid,
            xp: xpAwarded,
            sourceLabel: 'sending keys',
            icon: '🔑',
            pointsBefore: senderPointsBefore,
            pointsDelta: xpAwarded,
            onceKey: 'keysend_' + recipientUid + '_' + todayUtc,
        }) : []));
    } catch (e) { console.warn('[sendKeys] notification failed:', e.message); }

    return { success: true, keysSent: keyIds.length, xpAwarded: xpAwarded };
});

// ─── Open a cipher with a matching key (own or peer-sent) ────────────────────

const decryptCipher = functionsV1.https.onCall(async (data, context) => {
    const secondFactor = require('./secondFactor');
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    const uid = requireUser(context);
    const cipherId = (data.cipherId || '').toString().trim();
    const keyId = (data.keyId || '').toString().trim();
    const today = utcDateKey();
    if (!cipherId || cipherId.length > 128) throw httpsError('invalid-argument', 'Invalid cipher');
    if (!keyId || keyId.length > 128) throw httpsError('invalid-argument', 'Invalid key');

    const cipherRef = db.collection('locked_ciphers').doc(cipherId);
    const keyRef = db.collection('keys').doc(keyId);
    const userRef = db.collection('users').doc(uid);
    const ledgerRef = db.collection('faucet_ledger').doc(uid);
    const reward = rollCipherReward();
    // Allowed sats amounts: 100000, 50000, 10000, 5000, 1000, 500, 100, 50, 25, 10, 5.
    if (reward.rewardType === 'sats' && ALLOWED_SATS_AMOUNTS.indexOf(reward.satsAmount) === -1) {
        throw httpsError('internal', 'Bad reward roll');
    }
    const satsMode = reward.rewardType === 'sats' ? satsDisposition(reward.satsAmount) : '';
    // One roll. The opener's daily XP taper must not change the prize the sender is offered.
    const sharedPrize = clonePrize(reward);
    // Sats shares use the same claim gates as claimCipherWin. Age comes from
    // Auth, outside the transaction, the same way a claim does.
    let openerAgeKnown = false;
    let openerAgeDays = 0;
    if (reward.rewardType === 'sats') {
        try {
            const userRecord = await admin.auth().getUser(uid);
            const created = new Date(userRecord.metadata.creationTime).getTime();
            if (Number.isFinite(created)) {
                openerAgeDays = Math.floor((Date.now() - created) / 86400000);
                openerAgeKnown = true;
            }
        } catch (e) {
            console.error('[decryptCipher] Could not verify opener account age:', e.message);
        }
    }

    let applied = null;
    let cipherPointsBefore = 0;
    let sitewideAlert = null;

    await db.runTransaction(async (t) => {
        const cipherDay = getOffsetDateKey();
        const etDay = sitewideCaps.etDayKey(Date.now());
        const dailyRef = userRef.collection('daily_points').doc(cipherDay);
        const capsSettingsRef = sitewideCaps.settingsRef(db);
        const capsDailyRef = sitewideCaps.dailyRef(db, etDay);
        // Missing cap config -> 30/10 defaults. A get() error aborts
        // the transaction, so the unlock fails closed.
        const cipherDoc = await t.get(cipherRef);
        const keyDoc = await t.get(keyRef);
        const userDoc = await t.get(userRef);
        const ledgerDoc = await t.get(ledgerRef);
        const dailyDoc = await t.get(dailyRef);
        const capsSettingsDoc = await t.get(capsSettingsRef);
        const capsDailyDoc = await t.get(capsDailyRef);
        let openerCreditRef = null;
        let openerCreditSnap = null;
        const openerCreditId = satsMode === 'balance' ? creditDocId(cipherId, 'opener') : '';
        if (openerCreditId) {
            openerCreditRef = db.collection('cipher_sats_credits').doc(openerCreditId);
            openerCreditSnap = await t.get(openerCreditRef);
        }
        if (!cipherDoc.exists) throw httpsError('not-found', 'Cipher not found');
        if (!keyDoc.exists) throw httpsError('not-found', 'Key not found');
        if (!userDoc.exists) throw httpsError('not-found', 'User not found');

        const cipher = cipherDoc.data();
        const key = keyDoc.data();
        const user = userDoc.data();
        if (isSatsBanned(user, ledgerDoc.exists ? ledgerDoc.data() : null)) {
            throw httpsError('failed-precondition', SATS_BANNED_ERROR);
        }

        if (cipher.ownerId !== uid) throw httpsError('permission-denied', 'Not your cipher');
        if (cipher.status === 'opened') throw httpsError('already-exists', 'Cipher already opened');
        if (cipher.status !== 'inventory') throw httpsError('failed-precondition', 'Cipher not available');

        if (key.ownerId !== uid) throw httpsError('permission-denied', 'Not your key');
        const ownKey = key.status === 'inventory';
        const peerKey = key.status === 'sent';
        if (!ownKey && !peerKey) throw httpsError('failed-precondition', 'Key already used');
        if (key.label !== cipher.label) {
            throw httpsError('failed-precondition', 'LABEL_MISMATCH:' + key.label + ':' + cipher.label);
        }

        const decDate = user.ciphersDecryptedDate || '';
        const decToday = decDate === today ? (user.ciphersDecryptedToday || 0) : 0;
        if (decToday >= CIPHER_OPENS_PER_DAY) {
            throw httpsError('resource-exhausted', 'Daily cipher limit reached (21 per day). Come back tomorrow!');
        }
        const capSettings = sitewideCaps.settingsFromDoc(capsSettingsDoc.exists ? capsSettingsDoc.data() : null);
        const capDay = sitewideCaps.dayFromSnap(capsDailyDoc);
        const unlockPlan = sitewideCaps.planUnlock(capDay.unlocks, capSettings.unlockCap);
        if (!unlockPlan.ok) {
            throw new functionsV1.https.HttpsError('resource-exhausted', sitewideCaps.CAP_HIT_MESSAGE, {
                code: sitewideCaps.CAP_CARD.code,
                title: sitewideCaps.CAP_CARD.title,
                body: sitewideCaps.CAP_CARD.body,
                secondary: sitewideCaps.CAP_CARD.secondary,
                button: sitewideCaps.CAP_CARD.button,
                capCard: true,
            });
        }

        const userUpdate = {
            ciphersDecryptedToday: decToday + 1,
            ciphersDecryptedDate: today,
            ciphersSolved: admin.firestore.FieldValue.increment(1),
        };
        if (decToday + 1 >= CIPHER_OPENS_PER_DAY) userUpdate.cipherFullRing = true;
        const now = admin.firestore.FieldValue.serverTimestamp();
        let winId = null;
        let satsStatus = null;
        let openerDailyTotal = null;
        const ledger = ledgerDoc.exists ? (ledgerDoc.data() || {}) : null;

        // Decide the opener's prize before any write so the sender reads
        // still happen first. The roll above is the only roll.
        let openerBalance = null;
        if (reward.rewardType === 'sats') {
            // Under 1,000 credits the server balance once per open. 1,000+ stay manual.
            satsStatus = satsMode === 'balance' ? 'balance' : 'pending';
            if (satsMode === 'manual') winId = db.collection('cipher_wins').doc().id;
            const priorBalance = Math.max(0, Math.floor(Number(user.cipherSatsBalance) || 0));
            const alreadyCredited = !!(openerCreditSnap && openerCreditSnap.exists);
            if (satsMode === 'balance' && openerCreditRef && !alreadyCredited) {
                userUpdate.cipherSatsBalance = admin.firestore.FieldValue.increment(reward.satsAmount);
                openerBalance = priorBalance + reward.satsAmount;
            } else {
                openerBalance = priorBalance;
            }
        } else {
            let xp = reward.xpAmount || 50;
            if (rewardBlocked(user, ledger)) xp = 0;
            else {
                const used = dailyDoc.exists ? (Number(dailyDoc.data().total) || 0) : 0;
                const tapered = planXpGrant({ base: xp, user: user, now: Date.now(), dailyUsed: used });
                xp = tapered.awarded;
                reward.doubled = tapered.doubled === true;
                reward.base = tapered.base;
                reward.boosted = tapered.boosted;
                if (xp > 0) openerDailyTotal = tapered.dailyXp;
            }
            reward.xpAmount = xp;
            if (xp > 0) {
                userUpdate.points = admin.firestore.FieldValue.increment(xp);
                userUpdate.weeklyXP = admin.firestore.FieldValue.increment(xp);
                userUpdate.monthlyXP = admin.firestore.FieldValue.increment(xp);
            }
            if ((reward.ticketCount || 0) > 0 && !rewardBlocked(user, ledger)) {
                userUpdate.orangeTickets = admin.firestore.FieldValue.increment(reward.ticketCount);
            }
        }

        // Sender reads stay before every write in this transaction.
        let sharePlan = null;
        let senderRef = null;
        let senderDailyRef = null;
        let senderCreditRef = null;
        let senderCreditSnap = null;
        let shareSenderName = 'a Bitcoiner';
        const shareSender = senderFromKey(key);
        const shareRef = db.collection('cipher_shares').doc(cipherId);
        if (shareSender) {
            senderRef = db.collection('users').doc(shareSender);
            const senderLedgerRef = db.collection('faucet_ledger').doc(shareSender);
            senderDailyRef = senderRef.collection('daily_points').doc(cipherDay);
            const shareSnap = await t.get(shareRef);
            const senderSnap = await t.get(senderRef);
            const senderCreditId = satsMode === 'balance' ? creditDocId(cipherId, 'sender') : '';
            if (senderCreditId) {
                senderCreditRef = db.collection('cipher_sats_credits').doc(senderCreditId);
                senderCreditSnap = await t.get(senderCreditRef);
            }
            shareSenderName = safeName(senderSnap.exists ? (senderSnap.data() || {}).username : '');
            const senderLedgerSnap = await t.get(senderLedgerRef);
            const senderDailySnap = await t.get(senderDailyRef);
            sharePlan = planCipherShare({
                cipherId: cipherId,
                cipherLabel: cipher.label,
                openerUid: uid,
                openerUsername: safeName(user.username),
                opener: Object.assign({ uid: uid }, user),
                openerLedger: ledger,
                sender: senderSnap.exists ? senderSnap.data() : null,
                senderLedger: senderLedgerSnap.exists ? senderLedgerSnap.data() : null,
                key: key,
                reward: sharedPrize,
                openerClaim: reward.rewardType === 'sats' ? {
                    email: (context.auth.token && context.auth.token.email) || '',
                    emailVerified: !!(context.auth.token && context.auth.token.email_verified === true),
                    ageKnown: openerAgeKnown,
                    ageDays: openerAgeDays,
                    satsDisabled: user.satsDisabled === true,
                    ledgerBanned: !!(ledger && ledger.banned === true),
                } : null,
                marker: shareSnap.exists ? (shareSnap.data() || null) : null,
                nowMs: Date.now(),
                today: today,
                senderDailyXpUsed: senderDailySnap.exists ? (Number((senderDailySnap.data() || {}).total) || 0) : 0,
            });
            if (!sharePlan.pay) {
                console.warn('[decryptCipher] cipher share skipped ' + sharePlan.reason + ' cipher=' + cipherId);
            }
        }

        if (reward.rewardType === 'sats' && satsMode === 'manual' && winId) {
            t.set(db.collection('cipher_wins').doc(winId), {
                uid: uid,
                username: safeName(user.username),
                amount: reward.satsAmount,
                cipherId: cipherId,
                cipherLabel: cipher.label,
                keyId: keyId,
                keySentBy: peerKey ? (key.sentBy || null) : null,
                keySentByName: peerKey ? (key.sentByName || null) : null,
                keyOrigin: peerKey ? 'peer' : 'own',
                roll: reward.roll,
                status: satsStatus,
                announced: false,
                createdAt: now,
                paidAt: null,
                paidBy: null,
            });
        } else if (reward.rewardType === 'sats' && satsMode === 'balance' && openerCreditRef && openerCreditSnap && !openerCreditSnap.exists) {
            t.set(openerCreditRef, {
                uid: uid,
                cipherId: cipherId,
                amount: reward.satsAmount,
                role: 'opener',
                createdAt: now,
            });
        } else if (openerDailyTotal != null) {
            t.set(dailyRef, {
                total: openerDailyTotal,
                lastUpdated: now,
            }, { merge: true });
        }

        if (sharePlan && sharePlan.pay && senderRef) {
            const credit = sharePlan.credit;
            const senderUpdate = {
                ciphersDecryptedToday: credit.opensToday,
                ciphersDecryptedDate: today,
            };
            if (credit.fullRing) senderUpdate.cipherFullRing = true;
            if (credit.xp > 0) {
                senderUpdate.points = admin.firestore.FieldValue.increment(credit.xp);
                senderUpdate.weeklyXP = admin.firestore.FieldValue.increment(credit.xp);
                senderUpdate.monthlyXP = admin.firestore.FieldValue.increment(credit.xp);
                t.set(senderDailyRef, {
                    total: credit.dailyXp,
                    lastUpdated: now,
                }, { merge: true });
            }
            if (credit.tickets > 0) {
                senderUpdate.orangeTickets = admin.firestore.FieldValue.increment(credit.tickets);
            }
            if (credit.sats > 0 && credit.satsStatus === 'balance' && senderCreditRef && senderCreditSnap && !senderCreditSnap.exists) {
                senderUpdate.cipherSatsBalance = admin.firestore.FieldValue.increment(credit.sats);
            }
            t.update(senderRef, senderUpdate);
            if (credit.sats > 0 && credit.satsStatus === 'balance' && senderCreditRef && senderCreditSnap && !senderCreditSnap.exists) {
                t.set(senderCreditRef, {
                    uid: shareSender,
                    cipherId: cipherId,
                    amount: credit.sats,
                    role: 'sender',
                    createdAt: now,
                });
            } else if (credit.sats > 0) {
                const shareWinRef = db.collection('cipher_wins').doc();
                t.set(shareWinRef, {
                    uid: shareSender,
                    username: shareSenderName,
                    amount: credit.sats,
                    cipherId: cipherId,
                    cipherLabel: cipher.label,
                    keyId: keyId,
                    keySentBy: shareSender,
                    keySentByName: null,
                    keyOrigin: 'share',
                    openerName: safeName(user.username),
                    shareId: cipherId,
                    roll: reward.roll,
                    status: credit.satsStatus,
                    announced: false,
                    createdAt: now,
                    paidAt: null,
                    paidBy: null,
                });
            }
            t.set(shareRef, {
                paid: true,
                senderUid: shareSender,
                openerName: safeName(user.username),
                cipherId: cipherId,
                cipherLabel: cipher.label || '',
                prizeRewardType: sharePlan.prize.rewardType,
                prizeXp: sharePlan.prize.xpAmount,
                prizeTickets: sharePlan.prize.ticketCount,
                prizeSats: sharePlan.prize.satsAmount,
                xp: credit.xp,
                tickets: credit.tickets,
                sats: credit.sats,
                roll: reward.roll,
                revealed: false,
                createdAt: now,
            });
            if (sharePlan.notice && sharePlan.noticeId) {
                t.set(db.collection('notifications').doc(sharePlan.noticeId), Object.assign({}, sharePlan.notice, {
                    createdAt: now,
                }));
            }
        }

        t.update(cipherRef, { status: 'opened', openedAt: now, openedBy: uid });
        t.update(keyRef, { status: 'consumed', consumedAt: now });
        t.update(userRef, userUpdate);
        t.set(capsDailyRef, { unlocks: unlockPlan.usedAfter, day: etDay }, { merge: true });
        sitewideAlert = sitewideCaps.unlockAlert(unlockPlan, etDay);

        cipherPointsBefore = user.points || 0;
        applied = {
            reward: Object.assign({}, reward, {
                winId: winId,
                satsStatus: satsStatus,
                cipherSatsBalance: openerBalance,
            }),
            keySentBy: peerKey ? (key.sentBy || null) : null,
            sendPairId: peerKey ? (key.sendPairId || '') : '',
            opensToday: decToday + 1,
            fullRing: decToday + 1 >= CIPHER_OPENS_PER_DAY,
            username: safeName(user.username),
            share: sharePlan && sharePlan.pay ? {
                senderUid: shareSender,
                fullRing: sharePlan.credit.fullRing,
            } : null,
        };
    });

    if (sitewideAlert) {
        try {
            const payoutAlerts = require('./payoutAlerts');
            await payoutAlerts.emit({ db: db, admin: admin }, sitewideAlert);
        } catch (e) { console.warn('[decryptCipher] sitewide cap alert', e.message); }
    }

    if (applied && applied.keySentBy && applied.keySentBy !== uid) {
        try {
            await require('./badgeCredit').creditPeerKeyUse(db, admin, {
                openerUid: uid,
                senderUid: applied.keySentBy,
                pairId: applied.sendPairId,
                keyId: keyId,
                opensToday: applied.opensToday,
            });
        } catch (e) { console.warn('[decryptCipher] peer key credit', e.message); }
        try {
            const level = await updatePeerLevelAfterGift(applied.keySentBy, uid);
            await require('./badgeCredit').creditPeerLevel(db, admin, applied.keySentBy, uid, level);
        } catch (e) { console.warn('[decryptCipher] peerLevel failed:', e.message); }
    }

    if (applied && applied.reward) {
        const r = applied.reward;
        const spec = {
            uid: uid,
            sourceLabel: 'opening a cipher',
            icon: '🔓',
            pointsBefore: cipherPointsBefore,
            pointsDelta: 0,
        };
        if (r.rewardType === 'sats') {
            spec.icon = '⚡';
            spec.message = r.satsStatus === 'balance'
                ? ('+' + Number(r.satsAmount || 0).toLocaleString('en-US') + ' sats added to your cipher balance')
                : ('+' + Number(r.satsAmount || 0).toLocaleString('en-US') + ' sats from a cipher (pending review)');
        } else if (r.rewardType === 'nacho_shoutout') {
            spec.message = '🎁 Nacho shoutout from opening a cipher';
            spec.icon = '🎁';
        } else {
            spec.xp = r.xpAmount || 50;
            spec.pointsDelta = spec.xp;
            spec.tickets = r.ticketCount || 0;
        }
        await rewardNotify.safeCommit(db, rewardStamp(), rewardNotify.plan(spec));
        // Cipher odds do not roll a shoutout today (sats, or XP and tickets).
        // If a cipher prize is ever a shoutout, it posts the same way a gift does.
        if (r.rewardType === 'nacho_shoutout') {
            try {
                await maybeAnnounceShoutout({ uid: uid, prizeId: 'cipher_' + cipherId, markerRef: cipherRef });
            } catch (e) { console.warn('[decryptCipher] nacho shoutout failed:', e.message); }
        }
    }

    try {
        const { grantFamily, familyFor } = require('./grantBadge');
        await grantFamily(db, admin, uid, familyFor('ciphersSolved'));
        if (applied && applied.fullRing) await grantFamily(db, admin, uid, ['cipher_full_ring']);
        if (applied && applied.share && applied.share.fullRing && applied.share.senderUid) {
            await grantFamily(db, admin, applied.share.senderUid, ['cipher_full_ring']);
        }
    } catch (cipherBadgeErr) {
        console.warn('[decryptCipher] badges', cipherBadgeErr && cipherBadgeErr.message);
    }
    if (applied && applied.share && applied.share.senderUid && applied.share.senderUid !== uid) {
        try {
            await require('./raidBossEngine').noteTrusted(db, admin, {
                metric: 'cipherPeerKey',
                uid: uid,
                dedupeKey: 'cipher-' + uid + '-' + cipherId,
                amount: 1,
                now: new Date(),
            });
        } catch (cipherRaidErr) { console.warn('[decryptCipher] raid', cipherRaidErr && cipherRaidErr.message); }
    }
    const pub = publicReward(applied.reward);
    pub.opensToday = applied.opensToday;
    pub.opensMax = CIPHER_OPENS_PER_DAY;
    return { success: true, reward: pub };
});

// ─── Lightning prize payment (NWC, same wallet as claimSats) ─────────────────

function _isPrivateHost(host) {
    const h = String(host || '').split(':')[0].toLowerCase();
    return (
        !h || h.length < 3 || h.indexOf('.') === -1 ||
        h === 'localhost' ||
        /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) ||
        /^172\.(1[6-9]|2[0-9]|3[01])\./.test(h) || /^169\.254\./.test(h) ||
        /^::1$/.test(h) || /^fd[0-9a-f]{2}:/i.test(h) || /^\d+\.\d+\.\d+\.\d+$/.test(h)
    );
}

async function _assertPublicHost(hostname) {
    const host = String(hostname || '').split(':')[0].toLowerCase();
    if (_isPrivateHost(host)) throw new Error('Invalid Lightning Address domain.');
    let addresses = [];
    try { addresses = await dns.resolve4(host); } catch (e) { throw new Error('DNS resolution failed'); }
    try { addresses = addresses.concat(await dns.resolve6(host)); } catch (_) { /* no AAAA */ }
    addresses.forEach(function(addr) {
        const a = String(addr).toLowerCase();
        if (
            a === '127.0.0.1' || a === '::1' ||
            /^127\./.test(a) || /^10\./.test(a) || /^192\.168\./.test(a) ||
            /^172\.(1[6-9]|2[0-9]|3[01])\./.test(a) || /^169\.254\./.test(a) ||
            /^fd[0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a) || /^0\./.test(a)
        ) throw new Error('Lightning Address domain is not allowed.');
    });
}

async function _resolvePrizeInvoice(invoice, lightningAddress, amount) {
    let bolt = (invoice || '').trim();
    const lnAddr = (lightningAddress || '').trim();
    if (lnAddr && !bolt) {
        if (lnAddr.indexOf('@') === -1 || lnAddr.length < 5 || lnAddr.length > 320) {
            throw new Error('Invalid Lightning Address.');
        }
        const parts = lnAddr.split('@');
        const domain = (parts[1] || '').split(':')[0];
        try {
            const resolved = await resolveLnurlInvoice({ address: lnAddr, msats: amount * 1000, bolt11: bolt11 });
            bolt = resolved.pr;
        } catch (e) {
            console.error('[GIFT] Lightning Address resolution failed domain=' + domain);
            const clear = e && (e.code === 'lnurl_error' || e.code === 'below_min' || e.code === 'above_max' || e.code === 'amount_mismatch' || e.code === 'wrong_network');
            throw new Error(clear && e.message ? e.message : 'Could not look up that Lightning Address.');
        }
    }
    if (!bolt || bolt.toLowerCase().indexOf('lnbc') !== 0 || bolt.length < 50 || bolt.length > 2000) {
        throw new Error('Paste a Lightning invoice that starts with lnbc, or a Lightning Address.');
    }
    let decoded;
    try { decoded = bolt11.decode(bolt); } catch (_) { throw new Error('That invoice could not be read.'); }
    const decodedAmt = tipConfirm.invoiceSatsFromDecoded(decoded);
    if (decodedAmt !== amount) throw new Error('Invoice must be for exactly ' + amount + ' sats.');
    if (decoded.timeExpireDate && decoded.timeExpireDate < Math.floor(Date.now() / 1000)) {
        throw new Error('That invoice has expired. Make a new one.');
    }
    const hint = checkRouteFees(decoded, amount);
    if (!hint.ok) throw new Error('That invoice\'s routing fees are too high.');
    return bolt;
}

// Sats need a confirmed 18+ answer. Read first, ahead of the wallet and other
// checks, so an unconfirmed player is sent to the age prompt. The claim
// transaction checks again and is the authoritative gate.
async function age18Precheck(uid) {
    const snap = await db.collection('users').doc(uid).get();
    return age18Sats.assess(snap.exists ? snap.data() : null);
}


// Flip a cipher / faction win back to claimable and give the monthly
// reservation back, only while the win is still paying (definite failure,
// or we never reached the wallet). Paid and unknown rows are left alone.
async function releaseCipherWinReservation(winRef, invoiceRef, amount) {
    await db.runTransaction(async (t) => {
        const winSnap = await t.get(winRef);
        const invSnap = invoiceRef ? await t.get(invoiceRef) : null;
        if (!winSnap.exists) return;
        const win = winSnap.data() || {};
        const monthKey = String(win.sharedBudgetMonth || '');
        const budgetSnap = monthKey ? await t.get(monthlyBudget.budgetRef(db, monthKey)) : null;
        if (String(win.status || '') === 'paying') {
            t.update(winRef, {
                status: 'claimable',
                payingAt: admin.firestore.FieldValue.delete(),
                sharedBudgetMonth: admin.firestore.FieldValue.delete(),
            });
            if (monthKey && budgetSnap) monthlyBudget.releaseIn(t, db, monthKey, budgetSnap, amount);
        }
        if (invSnap && invSnap.exists) {
            const st = String((invSnap.data() || {}).status || '');
            if (st === 'pending' || st === '') t.delete(invoiceRef);
        }
    });
}

const claimCipherWin = functionsV1.runWith({ timeoutSeconds: 180, enforceAppCheck: true, secrets: [deletionHmacSecret, nwcUrlSecret], serviceAccount: runtimeSa('claimCipherWin') }).https.onCall(async (data, context) => {
    const secondFactor = require('./secondFactor');
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    const uid = requireUser(context);
    const winId = (data.winId || '').toString().trim();
    if (!winId || winId.length > 128) throw httpsError('invalid-argument', 'Invalid win');
    const preAge18 = await age18Precheck(uid);
    if (!preAge18.ok) throw age18Sats.errorFor(functionsV1.https.HttpsError, preAge18);
    if (!nwcUrl()) throw httpsError('failed-precondition', 'Prize wallet is not configured yet. Phil can pay this from the admin list.');
    const accountTombstone = require('./accountTombstone');
    const emailChange = require('./emailChange');
    if (!accountTombstone.secretReady()) {
        throw httpsError('failed-precondition', 'Sats claims are paused. Try again later.');
    }

    const winRef = db.collection('cipher_wins').doc(winId);
    const userRef = db.collection('users').doc(uid);
    const ledgerRef = db.collection('faucet_ledger').doc(uid);
    let amount = 0;
    let username = 'a Bitcoiner';
    let isFactionPrize = false;

    // Auth lookup stays outside the transaction (retries would repeat it).
    // The decision itself runs inside the transaction, with the user and ledger docs.
    let ageDays = 0;
    let ageKnown = false;
    let authUser = null;
    let tombSatsDisabled = false;
    let tombLedgerBanned = false;
    try {
        authUser = await admin.auth().getUser(uid);
        const created = new Date(authUser.metadata.creationTime).getTime();
        if (Number.isFinite(created)) {
            ageDays = Math.floor((Date.now() - created) / 86400000);
            ageKnown = true;
        }
    } catch (e) {
        console.error('[claimCipherWin] Could not verify account age:', e.message);
        throw httpsError('failed-precondition', 'Try again later.');
    }
    if (!authUser || !Array.isArray(authUser.providerData)) {
        throw httpsError('failed-precondition', 'Try again later.');
    }
    const payoutGate = await emailChange.beginPayout(db, admin.auth(), uid, authUser, Date.now(), (context.auth && context.auth.token) || {}, true);
    if (payoutGate && payoutGate.unavailable) throw httpsError('unavailable', payoutGate.error || 'Try again later.');
    if (!payoutGate.ok) throw httpsError('failed-precondition', payoutGate.error);
    // Claims age-gate hardening: later of Auth creation and users.realAccountAt.
    const realAge = payoutGate.age || { ageKnown: false, ageDays: 0 };
    ageKnown = ageKnown && realAge.ageKnown;
    ageDays = realAge.ageKnown ? Math.min(ageDays, realAge.ageDays) : 0;
    const ageSource = realAge.ageSource;
    const looked = payoutGate.tomb || { configured: false, summary: accountTombstone.emptySummary() };
    if (looked.configured && looked.summary && (looked.summary.banned || looked.summary.satsDisabled || looked.summary.ledgerBanned)) {
        await accountTombstone.applyIdentityFlags(db, uid, looked.summary);
    }
    tombSatsDisabled = !!(looked.summary && looked.summary.satsDisabled);
    tombLedgerBanned = !!(looked.summary && looked.summary.ledgerBanned);

    let budgetPre;
    try {
        budgetPre = await monthlyBudget.prepare(db, Date.now());
    } catch (e) {
        console.error('[claimCipherWin] monthly budget unread:', e && e.message);
        throw httpsError('failed-precondition', 'Sats claims are paused for a moment. Try again later.');
    }

    const budgetState = { factionHeld: false, refused: null };
    await db.runTransaction(async (t) => {
        budgetState.factionHeld = false;
        budgetState.refused = null;
        const winDoc = await t.get(winRef);
        const userDoc = await t.get(userRef);
        const ledgerDoc = await t.get(ledgerRef);
        const budgetDoc = await t.get(monthlyBudget.budgetRef(db, budgetPre.monthKey));
        if (!winDoc.exists) throw httpsError('not-found', 'Win not found');
        const win = winDoc.data();
        if (win.uid !== uid) throw httpsError('permission-denied', 'Not your prize');
        if (win.status === 'paid') throw httpsError('already-exists', 'Already paid');
        if (win.status === 'paying') throw httpsError('failed-precondition', 'A payment is already in progress. Wait a minute and try again.');
        if (win.status === 'unknown') throw httpsError('failed-precondition', 'This payment needs Phil to confirm it before it can be claimed again.');
        if (win.status === monthlyBudget.FACTION_HOLD_STATUS) {
            if (!monthlyBudget.factionHoldIsReady(win, budgetPre.monthKey)) {
                budgetState.factionHeld = true;
                return;
            }
        } else if (win.status !== 'claimable') {
            throw httpsError('failed-precondition', 'This prize is waiting for Phil to pay it.');
        }
        // Faction race pot of sats: any whole amount, but only after an admin approved it server-side.
        const factionPrize = win.source === 'faction_race' && win.adminApproved === true &&
            Number.isInteger(win.amount) && win.amount > 0 && win.amount <= 1000000;
        if (!factionPrize && (win.amount >= 1000 || (win.amount !== 100 && win.amount !== 500))) {
            throw httpsError('failed-precondition', 'This prize is paid manually.');
        }
        isFactionPrize = factionPrize;
        const userRow = userDoc.exists ? (userDoc.data() || {}) : {};
        // Sats need a confirmed 18+ answer. Refused before the win flips to 'paying'.
        const age18 = age18Sats.assess(userRow);
        if (!age18.ok) throw age18Sats.errorFor(functionsV1.https.HttpsError, age18);
        if (Number(userRow.satsHold) > Date.now()) {
            throw httpsError('failed-precondition', 'Sats withdrawals are paused on this account. Try again later.');
        }
        const token = (context.auth && context.auth.token) || {};
        const verifiedAuthEmail = authUser && authUser.email && authUser.emailVerified === true;
        const verifiedTokenEmail = token.email && token.email_verified === true;
        const gate = assessCipherClaim({
            email: verifiedAuthEmail ? authUser.email : (verifiedTokenEmail ? token.email : ''),
            emailVerified: verifiedAuthEmail || verifiedTokenEmail === true,
            ageKnown: ageKnown,
            ageDays: ageDays,
            ageSource: ageSource,
            satsDisabled: userRow.satsDisabled === true || tombSatsDisabled,
            ledgerBanned: (ledgerDoc.exists && ledgerDoc.data().banned === true) || tombLedgerBanned,
        });
        if (!gate.ok) throw httpsError('failed-precondition', gate.error);
        amount = win.amount;
        username = win.username || username;
        const decided = monthlyBudget.decideCipherWinBudget(budgetState, t, db, budgetPre, budgetDoc, amount, isFactionPrize);
        if (decided.payout.action === 'hold') {
            t.update(winRef, monthlyBudget.factionHoldPatch(budgetPre.monthKey));
            return;
        }
        if (decided.payout.action !== 'reserve') {
            return;
        }
        t.update(winRef, {
            status: 'paying',
            payingAt: admin.firestore.FieldValue.serverTimestamp(),
            sharedBudgetMonth: budgetPre.monthKey,
        });
        decided.budgetPlan.write();
    });
    if (budgetState.factionHeld) {
        return { success: false, code: monthlyBudget.CAP_CODE, error: monthlyBudget.FACTION_HOLD_MESSAGE };
    }
    if (budgetState.refused) {
        return { success: false, code: monthlyBudget.CAP_CODE, error: budgetState.refused };
    }

    // The player pays the flat Lightning fee: the invoice is for the net amount.
    const winFee = require('./lnFee').quote(amount);
    if (!winFee.ok) {
        await releaseCipherWinReservation(winRef, null, amount);
        return { success: false, error: winFee.error };
    }
    const netAmount = winFee.net;
    // STAGING ONLY: null unless bitcoin-quest-staging AND config/satoshiFavorPayouts.mockWallet === true.
    const stagingMock = await require('./stagingMockWallet').load(db);
    let invoice;
    try {
        invoice = (stagingMock && !data.invoice)
            ? require('./favorBlockClaimsFns').mockInvoice(netAmount, 'none')
            : await _resolvePrizeInvoice(data.invoice, data.lightningAddress, netAmount);
    } catch (e) {
        await releaseCipherWinReservation(winRef, null, amount);
        return { success: false, error: e.message || 'Could not pay that invoice.' };
    }

    const invoiceHash = crypto.createHash('sha256').update(invoice).digest('hex').slice(0, 32);
    const invoiceRef = db.collection('faucet_invoices').doc('cipher_' + invoiceHash);
    try {
        await db.runTransaction(async (t) => {
            const existing = await t.get(invoiceRef);
            if (existing.exists) throw new Error('That invoice was already used. Make a new one.');
            t.set(invoiceRef, { uid: uid, winId: winId, amount: amount, fee_charged: winFee.fee, net_sent: netAmount, status: 'pending', ts: admin.firestore.FieldValue.serverTimestamp() });
        });
    } catch (e) {
        await releaseCipherWinReservation(winRef, invoiceRef, amount);
        return { success: false, error: e.message || 'Could not reserve that invoice.' };
    }

    async function releaseUnpaid() {
        await releaseCipherWinReservation(winRef, invoiceRef, amount);
    }

    async function holdUnknown(paymentHash) {
        await winRef.update({
            status: 'unknown',
            needsReview: true,
            invoiceHash: invoiceHash,
            paymentHash: paymentHash || '',
            payingAt: admin.firestore.FieldValue.delete(),
        });
        await invoiceRef.set({
            uid: uid,
            winId: winId,
            amount: amount,
            status: 'unknown',
            ts: admin.firestore.FieldValue.serverTimestamp(),
        }, { merge: true });
    }

    async function markPaid(preimage, payRes) {
        // Payment already left the wallet. Never flip the win back to claimable after this.
        const feeRec = require('./lnFee').feeFields(winFee, payRes);
        try {
            await winRef.update({
                status: 'paid',
                fee_charged: feeRec.fee_charged,
                net_sent: feeRec.net_sent,
                fee_paid: feeRec.fee_paid,
                paidAt: admin.firestore.FieldValue.serverTimestamp(),
                paidBy: 'faucet',
                preimage: preimage || '',
                invoiceHash: invoiceHash,
                announced: false,
                payingAt: admin.firestore.FieldValue.delete(),
            });
            await invoiceRef.set({ uid: uid, winId: winId, amount: amount, fee_charged: feeRec.fee_charged, net_sent: feeRec.net_sent, fee_paid: feeRec.fee_paid, status: 'used', ts: admin.firestore.FieldValue.serverTimestamp() });
        } catch (e) {
            console.error('[claimCipherWin] paid but record update failed:', e.message);
            await rewardNotify.safeCommit(db, rewardStamp(), rewardNotify.plan({
                uid: uid,
                sats: netAmount,
                sourceLabel: isFactionPrize ? 'the faction race pot of sats' : 'a cipher win',
                icon: '⚡',
            }));
            return { success: true, amount: amount, sent: netAmount, fee: winFee.fee, warning: 'Paid, but the receipt did not save. Phil can confirm it in the admin list.' };
        }
        await rewardNotify.safeCommit(db, rewardStamp(), rewardNotify.plan({
            uid: uid,
            sats: netAmount,
            sourceLabel: isFactionPrize ? 'the faction race pot of sats' : 'a cipher win',
            icon: '⚡',
        }));
        // Faction race prizes: no cipher badge credit and no cipher chat line
        // (the race already had its one big Nacho announcement).
        if (isFactionPrize) return { success: true, amount: amount, sent: netAmount, fee: winFee.fee };
        try {
            await require('./badgeCredit').creditCipherPaid(db, admin, uid, amount, winRef);
        } catch (e) { console.warn('[claimCipherWin] badge', e.message); }

        try {
            await postNacho(nachoSatsText(username, amount), uid);
            await winRef.update({ announced: true });
        } catch (e) { console.warn('[claimCipherWin] nacho failed:', e.message); }

        return { success: true, amount: amount, sent: netAmount, fee: winFee.fee };
    }

    const nwc = stagingMock
        ? require('./stagingMockWallet').createMockWallet(stagingMock)
        : new NWCClient({ nostrWalletConnectUrl: nwcUrl() });
    let phase = 'balance';
    let payResult = null;
    let payError = null;
    try {
        const balanceResult = await withTimeout(nwc.getBalance(), 20000, 'getBalance');
        const walletSats = Math.floor((balanceResult.balance || 0) / 1000);
        if (walletSats < WALLET_FLOOR_SATS) throw new Error('WALLET_LOW');
        phase = 'pay';
        payResult = await withTimeout(nwc.payInvoice({ invoice: invoice }), 30000, 'payInvoice');
        if (!payResult || !payResult.preimage) throw new Error('NO_PREIMAGE');
    } catch (e) {
        payError = e;
    }

    if (payResult && payResult.preimage) return markPaid(payResult.preimage, payResult);

    // Balance-check failures never reached the wallet. Explicit refusals
    // (PAYMENT_FAILED, INSUFFICIENT_BALANCE, QUOTA_EXCEEDED, RATE_LIMITED)
    // prove nothing was sent. Anything else is looked up below.
    if (!shouldLookupPay({ phase: phase, error: payError, payResult: payResult })) {
        console.error('[claimCipherWin] pay refused before send:', payError && payError.message);
        await releaseUnpaid();
        if (payError && payError.message === 'WALLET_LOW') {
            return { success: false, error: 'The prize wallet is being refilled. Try again later, or Phil can mark it paid.' };
        }
        const timedOut = payError && payError.message && payError.message.indexOf('[TIMEOUT]') === 0;
        return { success: false, error: timedOut ? 'The wallet did not answer in time. Your prize is still waiting — try again.' : 'Payment failed. Your prize is still waiting.' };
    }

    // Timeout or no receipt: the payment may still have settled. Confirm before unlocking the prize.
    let lookupReq = null;
    try { lookupReq = lookupRequestFromDecoded(bolt11.decode(invoice)); }
    catch (e) { lookupReq = null; }

    const holdMessage = 'The payment is not confirmed yet. This prize is on hold so it cannot be paid twice. Phil will confirm it.';
    if (!lookupReq) {
        console.error('[claimCipherWin] ambiguous pay but the invoice has no payment hash');
        try { await holdUnknown(''); }
        catch (e) { console.error('[claimCipherWin] could not hold win:', e.message); }
        return { success: false, error: holdMessage };
    }

    console.error('[claimCipherWin] pay not confirmed (' + (payError && payError.message) + '). Looking up ' + lookupReq.payment_hash);
    const settlement = await lookupSettlement({
        lookup: function() {
            return withTimeout(nwc.lookupInvoice(lookupReq), 10000, 'lookupInvoice');
        },
        sleep: function(ms) {
            return new Promise(function(resolve) { setTimeout(resolve, ms); });
        },
    });

    if (settlement.action === 'paid') return markPaid(settlement.preimage || '');
    if (settlement.action === 'release') {
        await releaseUnpaid();
        return { success: false, error: 'Payment failed. Your prize is still waiting.' };
    }

    try { await holdUnknown(lookupReq.payment_hash); }
    catch (e) { console.error('[claimCipherWin] could not hold win:', e.message); }
    return { success: false, error: holdMessage };
});

function winForUser(id, data) {
    return {
        id: id,
        amount: data.amount || 0,
        status: data.status || 'pending',
        cipherLabel: data.cipherLabel || '',
        keySentByName: data.keySentByName || '',
        createdAt: data.createdAt && data.createdAt.toMillis ? data.createdAt.toMillis() : null,
    };
}

const listMyCipherWins = functionsV1.https.onCall(async (data, context) => {
    const uid = requireUser(context);
    const snap = await db.collection('cipher_wins').where('uid', '==', uid).orderBy('createdAt', 'desc').limit(30).get();
    return { wins: snap.docs.map(function(d) { return winForUser(d.id, d.data()); }) };
});

function requireAdmin(context) {
    requireUser(context);
    if (!context.auth.token || context.auth.token.admin !== true) {
        throw httpsError('permission-denied', 'Admin only');
    }
}

async function readAllDocs(refs) {
    const snaps = [];
    for (let i = 0; i < refs.length; i += 50) {
        const chunk = refs.slice(i, i + 50);
        const part = await db.getAll.apply(db, chunk);
        snaps.push.apply(snaps, part);
    }
    return snaps;
}

const adminListCipherWins = functionsV1.https.onCall(async (data, context) => {
    requireAdmin(context);
    const snap = await db.collection('cipher_wins').orderBy('createdAt', 'desc').limit(100).get();
    const wins = snap.docs.map(function(d) {
        const w = d.data();
        return {
            id: d.id,
            uid: w.uid,
            username: w.username || '',
            amount: w.amount || 0,
            status: w.status || '',
            cipherId: w.cipherId || '',
            cipherLabel: w.cipherLabel || '',
            keyId: w.keyId || '',
            keySentBy: w.keySentBy || '',
            keySentByName: w.keySentByName || '',
            keyOrigin: w.keyOrigin || '',
            roll: w.roll,
            announced: w.announced === true,
            invoiceHash: w.invoiceHash || '',
            paymentHash: w.paymentHash || '',
            createdAt: w.createdAt && w.createdAt.toMillis ? w.createdAt.toMillis() : null,
            paidAt: w.paidAt && w.paidAt.toMillis ? w.paidAt.toMillis() : null,
        };
    });

    const seen = {};
    const uids = [];
    wins.forEach(function(w) {
        if (w.uid && !seen[w.uid]) {
            seen[w.uid] = true;
            uids.push(w.uid);
        }
    });
    const userSnaps = uids.length ? await readAllDocs(uids.map(function(id) { return db.collection('users').doc(id); })) : [];
    const ledgerSnaps = uids.length ? await readAllDocs(uids.map(function(id) { return db.collection('faucet_ledger').doc(id); })) : [];
    const users = {};
    const ledgers = {};
    userSnaps.forEach(function(s) { users[s.id] = s.exists ? s.data() : null; });
    ledgerSnaps.forEach(function(s) { ledgers[s.id] = s.exists ? s.data() : null; });
    wins.forEach(function(w) {
        const flags = adminClaimFlag(w, users[w.uid], ledgers[w.uid]);
        w.claimBlocked = flags.claimBlocked;
        w.claimBlockReason = flags.claimBlockReason;
        w.flagForAdmin = flags.flagForAdmin;
    });
    return { wins: wins };
});

const adminMarkCipherWinPaid = functionsV1.https.onCall(async (data, context) => {
    requireAdmin(context);
    const winId = (data.winId || '').toString().trim();
    if (!winId || winId.length > 128) throw httpsError('invalid-argument', 'Invalid win');
    const winRef = db.collection('cipher_wins').doc(winId);
    let username = 'a Bitcoiner';
    let winnerUid = '';
    let amount = 0;
    let shouldAnnounce = false;
    let newlyPaid = false;

    let budgetPre;
    try {
        budgetPre = await monthlyBudget.prepare(db, Date.now());
    } catch (e) {
        console.error('[adminMarkCipherWinPaid] monthly budget unread:', e && e.message);
        throw httpsError('failed-precondition', 'Sats claims are paused for a moment. Try again later.');
    }

    await db.runTransaction(async (t) => {
        const winDoc = await t.get(winRef);
        const budgetDoc = await t.get(monthlyBudget.budgetRef(db, budgetPre.monthKey));
        if (!winDoc.exists) throw httpsError('not-found', 'Win not found');
        const win = winDoc.data();
        username = win.username || username;
        winnerUid = win.uid || '';
        amount = win.amount || 0;
        if (win.status === 'paid' && win.announced === true) {
            throw httpsError('already-exists', 'Already marked paid');
        }
        if (win.status === 'paid' && win.announced !== true) {
            shouldAnnounce = true;
            t.update(winRef, { announced: true });
            return;
        }
        const markable = win.status === 'pending' || win.status === 'claimable' || win.status === 'paying' || win.status === 'unknown' || win.status === monthlyBudget.FACTION_HOLD_STATUS;
        if (!markable) {
            throw httpsError('failed-precondition', 'This win cannot be marked paid');
        }
        shouldAnnounce = true;
        newlyPaid = true;
        // Paying / unknown wins that already reserved stay counted. Unreserved
        // prizes (claimable, pending, held_budget) are added even if the
        // month is over the cap, because this records a payment that already
        // happened or is being paid out of band. Counted against the current
        // month (a December pot marked paid in January lands in January).
        // Pots larger than the monthly cap can only be paid this way.
        if (!win.sharedBudgetMonth && (win.status === 'pending' || win.status === 'claimable' || win.status === monthlyBudget.FACTION_HOLD_STATUS)) {
            monthlyBudget.addCommittedIn(t, db, budgetPre, budgetDoc, amount);
        }
        t.update(winRef, {
            status: 'paid',
            paidAt: admin.firestore.FieldValue.serverTimestamp(),
            paidBy: context.auth.uid,
            announced: true,
            payingAt: admin.firestore.FieldValue.delete(),
        });
    });

    if (newlyPaid && winnerUid) {
        try { await require('./badgeCredit').creditCipherPaid(db, admin, winnerUid, amount, winRef); }
        catch (e) { console.warn('[adminMarkCipherWinPaid] badge', e.message); }
    }
    if (shouldAnnounce) {
        try { await postNacho(nachoSatsText(username, amount), winnerUid); }
        catch (e) {
            console.warn('[adminMarkCipherWinPaid] nacho failed:', e.message);
            await winRef.update({ announced: false }).catch(function() {});
            return { success: true, announced: false };
        }
    }
    return { success: true, announced: true };
});

// The sender marks a cipher-share reveal as seen. The flag is server-written,
// so the popup shows at most once per share. This does not pay anything.
// Every failure looks the same, so a caller cannot tell a bad id from
// someone else's share. App Check rejects a call with no valid token.
const ACK_SHARE_ERROR = 'Could not update that.';
const ackCipherShare = functionsV1.runWith({ enforceAppCheck: true }).https.onCall(async (data, context) => {
    try {
        const uid = requireUser(context);
        const shareId = (data && data.shareId || '').toString().trim();
        if (!shareId || shareId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(shareId)) {
            throw httpsError('failed-precondition', ACK_SHARE_ERROR);
        }
        const shareRef = db.collection('cipher_shares').doc(shareId);
        const noteRef = db.collection('notifications').doc('cshare_' + shareId);
        await db.runTransaction(async (t) => {
            const shareSnap = await t.get(shareRef);
            const noteSnap = await t.get(noteRef);
            if (!shareSnap.exists) throw httpsError('failed-precondition', ACK_SHARE_ERROR);
            const row = shareSnap.data() || {};
            if (row.senderUid !== uid) throw httpsError('failed-precondition', ACK_SHARE_ERROR);
            if (row.revealed === true) return;
            const stamp = admin.firestore.FieldValue.serverTimestamp();
            t.set(shareRef, { revealed: true, revealedAt: stamp }, { merge: true });
            if (noteSnap.exists && (noteSnap.data() || {}).recipientId === uid) {
                t.set(noteRef, { revealed: true }, { merge: true });
            }
        });
        return { ok: true };
    } catch (err) {
        if (!err || err.message !== ACK_SHARE_ERROR) {
            console.warn('[ackCipherShare]', err && err.message);
        }
        throw httpsError('failed-precondition', ACK_SHARE_ERROR);
    }
});

function cipherPlayerDayId(uid, day) {
    return String(uid || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120) + '_' + day;
}

function holdMillis(value) {
    if (!value) return 0;
    if (typeof value.toMillis === 'function') return value.toMillis();
    if (typeof value.seconds === 'number') return value.seconds * 1000;
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

function dayAmount(snap) {
    if (!snap || !snap.exists) return 0;
    const data = snap.data() || {};
    return Math.max(0, Math.floor(Number(data.amount) || 0));
}

async function payCipherBalanceInvoice(invoice, stagingMock) {
    // STAGING ONLY mock (null on every other project or with mockWallet off).
    const nwc = stagingMock
        ? require('./stagingMockWallet').createMockWallet(stagingMock)
        : new NWCClient({ nostrWalletConnectUrl: nwcUrl() });
    let phase = 'balance';
    let payResult = null;
    let payError = null;
    try {
        const balanceResult = await withTimeout(nwc.getBalance(), 20000, 'getBalance');
        const walletSats = Math.floor((balanceResult.balance || 0) / 1000);
        if (walletSats < WALLET_FLOOR_SATS) throw new Error('WALLET_LOW');
        phase = 'pay';
        payResult = await withTimeout(nwc.payInvoice({ invoice: invoice }), 30000, 'payInvoice');
        if (!payResult || !payResult.preimage) throw new Error('NO_PREIMAGE');
    } catch (e) {
        payError = e;
    }
    if (payResult && payResult.preimage) return { action: 'paid', payResult: payResult };
    const refused = !shouldLookupPay({ phase: phase, error: payError, payResult: payResult });
    if (refused && phase !== 'pay') {
        // The send never started (our node, before the pay call).
        return {
            action: 'release',
            low: !!(payError && payError.message === 'WALLET_LOW'),
            kind: faucetGuard.definiteFailureKind({ phase: phase, error: payError }),
        };
    }
    // An explicit refusal during the pay call is confirmed by lookup first:
    // an HTLC can still be in flight when a node reports PAYMENT_FAILED.
    let lookupReq = null;
    try { lookupReq = lookupRequestFromDecoded(bolt11.decode(invoice)); }
    catch (e) { lookupReq = null; }
    if (!lookupReq) return { action: 'hold' };
    const settlement = await lookupSettlement({
        lookup: function() {
            return withTimeout(nwc.lookupInvoice(lookupReq), 10000, 'lookupInvoice');
        },
        sleep: function(ms) {
            return new Promise(function(resolve) { setTimeout(resolve, ms); });
        },
    });
    if (settlement.action === 'paid') return { action: 'paid' };
    if (settlement.action === 'release') {
        return {
            action: 'release',
            low: false,
            kind: refused ? faucetGuard.definiteFailureKind({ phase: phase, error: payError }) : 'theirs',
        };
    }
    // Anything the lookup could not confirm as failed (pending, empty, error,
    // unclassified) is held, even after an explicit refusal code: an HTLC can
    // still settle, so a refund here could pay twice.
    return { action: 'hold' };
}

async function finishCipherClaim(reserved, outcome, payResult) {
    if (outcome !== 'paid' && outcome !== 'hold') {
        return require('./cipherSatsRelease').restoreCipherClaim({ db: db, admin: admin }, reserved);
    }
    const lockRef = db.collection('cipher_sats_locks').doc(reserved.lockId);
    const auditRef = db.collection('cipher_sats_payouts').doc(reserved.claimId);
    const userRef = db.collection('users').doc(reserved.uid);
    const playerRef = db.collection('cipher_sats_player_daily').doc(reserved.playerDayId);
    const siteRef = db.collection('cipher_sats_site_daily').doc(reserved.day);
    await db.runTransaction(async (t) => {
        const auditSnap = await t.get(auditRef);
        const lockSnap = await t.get(lockRef);
        const audit = auditSnap.exists ? (auditSnap.data() || {}) : {};
        const status = String(audit.status || '');
        if (status === 'paid' || status === 'restored' || status === 'unknown') return;
        const lock = lockSnap.exists ? (lockSnap.data() || {}) : null;
        const owns = lockOwnedByClaim(lock, reserved.claimId);
        const stamp = admin.firestore.FieldValue.serverTimestamp();
        if (outcome === 'paid') {
            const feeRec = require('./lnFee').feeFields({ gross: reserved.amount, fee: reserved.fee, net: reserved.net }, payResult);
            t.set(auditRef, { status: 'paid', paidAt: stamp, fee_charged: feeRec.fee_charged, net_sent: feeRec.net_sent, fee_paid: feeRec.fee_paid }, { merge: true });
            if (owns) t.delete(lockRef);
            return;
        }
        t.set(auditRef, { status: 'unknown', heldAt: stamp }, { merge: true });
        if (owns) t.set(lockRef, { phase: 'unknown', claimId: reserved.claimId }, { merge: true });
    });
}

// Flip reserved -> paying only if this claim still owns both records.
// Any miss or error means the caller must not pay.
async function beginCipherPay(reserved) {
    const lockRef = db.collection('cipher_sats_locks').doc(reserved.lockId);
    const auditRef = db.collection('cipher_sats_payouts').doc(reserved.claimId);
    let ready = false;
    await db.runTransaction(async (t) => {
        ready = false;
        const lockSnap = await t.get(lockRef);
        const auditSnap = await t.get(auditRef);
        const lock = lockSnap.exists ? (lockSnap.data() || {}) : null;
        const audit = auditSnap.exists ? (auditSnap.data() || {}) : null;
        if (!claimReadyToPay({
            lock: lock,
            audit: audit,
            claimId: reserved.claimId,
            uid: reserved.uid,
        })) return;
        const stamp = admin.firestore.FieldValue.serverTimestamp();
        t.set(lockRef, { phase: 'paying' }, { merge: true });
        t.set(auditRef, { status: 'paying', payingAt: stamp, payingAtMs: Date.now() }, { merge: true });
        ready = true;
    });
    return ready;
}

// Pays min(balance, 200) from cipherSatsBalance. Independent of the faucet
// withdrawal clock and of faucet daily caps. Cipher caps and the config flag
// are the only payout limits here.
const claimCipherSats = functionsV1.runWith({
    timeoutSeconds: 180,
    enforceAppCheck: true,
    secrets: [deletionHmacSecret, nwcUrlSecret],
    serviceAccount: runtimeSa('claimCipherSats'),
}).https.onCall(async (data, context) => {
    const secondFactor = require('./secondFactor');
    await secondFactor.requireSecondFactor(secondFactor.stamp(data, context));
    const uid = requireUser(context);
    const preAge18 = await age18Precheck(uid);
    if (!preAge18.ok) return age18Sats.responseFor(preAge18);
    if (!nwcUrl()) throw httpsError('failed-precondition', 'Prize wallet is not configured yet.');
    const accountTombstone = require('./accountTombstone');
    const emailChange = require('./emailChange');
    if (!accountTombstone.secretReady()) throw httpsError('failed-precondition', UNAVAILABLE);
    // STAGING ONLY: null unless bitcoin-quest-staging AND config/satoshiFavorPayouts.mockWallet === true.
    const stagingMock = await require('./stagingMockWallet').load(db);

    let ageDays = 0;
    let ageKnown = false;
    let authUser = null;
    let tombSatsDisabled = false;
    let tombLedgerBanned = false;
    try {
        authUser = await admin.auth().getUser(uid);
        const created = new Date(authUser.metadata.creationTime).getTime();
        if (Number.isFinite(created)) {
            ageDays = Math.floor((Date.now() - created) / 86400000);
            ageKnown = true;
        }
    } catch (e) {
        console.error('[claimCipherSats] Could not verify account age');
        throw httpsError('failed-precondition', 'Try again later.');
    }
    if (!authUser || !Array.isArray(authUser.providerData)) {
        throw httpsError('failed-precondition', 'Try again later.');
    }
    const payoutGate = await emailChange.beginPayout(db, admin.auth(), uid, authUser, Date.now(), (context.auth && context.auth.token) || {}, true);
    if (payoutGate && payoutGate.unavailable) throw httpsError('unavailable', payoutGate.error || 'Try again later.');
    if (!payoutGate.ok) throw httpsError('failed-precondition', payoutGate.error);
    const looked = payoutGate.tomb || { configured: false, summary: accountTombstone.emptySummary() };
    if (looked.configured && looked.summary && (looked.summary.banned || looked.summary.satsDisabled || looked.summary.ledgerBanned)) {
        await accountTombstone.applyIdentityFlags(db, uid, looked.summary);
    }
    // Claims age-gate hardening: raw Auth age, or less when users.realAccountAt
    // is later. Deleted-account (tombstone) age is no longer credited.
    const realAge = payoutGate.age || { ageKnown: false, ageDays: 0 };
    ageKnown = ageKnown && realAge.ageKnown;
    ageDays = realAge.ageKnown ? Math.min(ageDays, realAge.ageDays) : 0;
    const ageSource = realAge.ageSource;
    tombSatsDisabled = !!(looked.summary && looked.summary.satsDisabled);
    tombLedgerBanned = !!(looked.summary && looked.summary.ledgerBanned);

    const day = utcDateKey();
    const nowMs = Date.now();
    const lockId = String(uid).replace(/\//g, '_').slice(0, 200);
    const claimId = db.collection('cipher_sats_payouts').doc().id;
    const userRef = db.collection('users').doc(uid);
    const ledgerRef = db.collection('faucet_ledger').doc(uid);
    const lockRef = db.collection('cipher_sats_locks').doc(lockId);
    const playerDayId = cipherPlayerDayId(uid, day);
    const playerRef = db.collection('cipher_sats_player_daily').doc(playerDayId);
    const siteRef = db.collection('cipher_sats_site_daily').doc(day);
    const rateRef = db.collection('rate_limits').doc('cipher_sats_' + lockId);
    const configRef = db.collection('cipher_sats_config').doc('settings');
    const auditRef = db.collection('cipher_sats_payouts').doc(claimId);

    let budgetPre;
    try {
        budgetPre = await monthlyBudget.prepare(db, Date.now());
    } catch (e) {
        console.error('[claimCipherSats] monthly budget unread:', e && e.message);
        throw httpsError('failed-precondition', 'Sats claims are paused for a moment. Try again later.');
    }

    let reserved = null;
    let denial = '';
    let denialCode = '';
    let age18Denial = null;
    await db.runTransaction(async (t) => {
        const userSnap = await t.get(userRef);
        const ledgerSnap = await t.get(ledgerRef);
        const lockSnap = await t.get(lockRef);
        const playerSnap = await t.get(playerRef);
        const siteSnap = await t.get(siteRef);
        const rateSnap = await t.get(rateRef);
        const configSnap = await t.get(configRef);
        const budgetDoc = await t.get(monthlyBudget.budgetRef(db, budgetPre.monthKey));
        const flightEarly = lockSnap.exists ? (lockSnap.data() || {}) : null;
        const abandonPreview = normalizeClaimState({
            lock: flightEarly,
            nowMs: nowMs,
            day: day,
            balance: 0,
            playerDayUsed: 0,
            siteDayUsed: 0,
        });
        let abandonPayoutSnap = null;
        let abandonBudgetSnap = null;
        if (abandonPreview.abandon && abandonPreview.abandon.claimId) {
            abandonPayoutSnap = await t.get(db.collection('cipher_sats_payouts').doc(abandonPreview.abandon.claimId));
            const oldRow = abandonPayoutSnap.exists ? (abandonPayoutSnap.data() || {}) : {};
            const abandonMonth = String(oldRow.sharedBudgetMonth || '');
            if (abandonMonth) abandonBudgetSnap = await t.get(monthlyBudget.budgetRef(db, abandonMonth));
        }
        if (!userSnap.exists) throw httpsError('not-found', 'User not found');
        const user = userSnap.data() || {};
        // Sats need a confirmed 18+ answer. Checked before the attempt counter
        // or any reservation is written, so a refused claim leaves no trace.
        const age18 = age18Sats.assess(user);
        if (!age18.ok) {
            age18Denial = age18;
            return;
        }
        const saved = faucetGuard.normalizeLightningAddress(user.lightningAddress || user.lightning || user.lnAddress || '');
        let addrSnap = null;
        if (saved && saved.indexOf('/') === -1 && saved.length <= 300) {
            addrSnap = await t.get(db.collection('lightning_addresses').doc(saved));
        }
        let addrRateSnap = null;
        if (saved && saved.indexOf('/') === -1 && saved.length <= 300) {
            addrRateSnap = await t.get(db.collection('faucet_ln_ratelimit').doc(faucetGuard.addressRateDocId(saved)));
        }
        const flight = lockSnap.exists ? (lockSnap.data() || {}) : null;
        const attempt = assessAttemptRate(rateSnap.exists ? (rateSnap.data() || {}) : null, nowMs);
        if (!attempt.ok) {
            denial = RATE_ERROR;
            return;
        }
        t.set(rateRef, {
            count: attempt.count,
            windowStartMs: attempt.windowStartMs,
            uid: uid,
        }, { merge: true });
        const token = (context.auth && context.auth.token) || {};
        const verifiedAuthEmail = authUser && authUser.email && authUser.emailVerified === true;
        const verifiedTokenEmail = token.email && token.email_verified === true;
        const plan = planCipherSatsClaim({
            authed: true,
            anonymous: false,
            uid: uid,
            email: verifiedAuthEmail ? authUser.email : (verifiedTokenEmail ? token.email : ''),
            emailVerified: verifiedAuthEmail || verifiedTokenEmail === true,
            ageKnown: ageKnown,
            ageDays: ageDays,
            ageSource: ageSource,
            satsDisabled: user.satsDisabled === true || tombSatsDisabled,
            ledgerBanned: (ledgerSnap.exists && ledgerSnap.data().banned === true) || tombLedgerBanned,
            profileBanned: user.banned === true || !!user.ban_reason,
            satsHeld: holdMillis(user.satsHold) > nowMs,
            claimsDisabled: claimsDisabledFromConfig(configSnap.exists, configSnap.exists ? (configSnap.data() || {}) : null),
            balance: user.cipherSatsBalance,
            playerDayUsed: dayAmount(playerSnap),
            siteDayUsed: dayAmount(siteSnap),
            day: day,
            nowMs: nowMs,
            saved: saved,
            lockExists: !!(addrSnap && addrSnap.exists),
            lockOwner: addrSnap && addrSnap.exists ? String((addrSnap.data() || {}).uid || '') : '',
            lock: flight,
            rate: { count: Math.max(0, attempt.count - 1), windowStartMs: attempt.windowStartMs },
        });
        const userPatch = cipherClaimUserPatch(plan);
        if (!plan.ok) {
            denial = plan.error || UNAVAILABLE;
            return;
        }
        // A released failure makes this account and this address wait before the next try.
        const failWait = payFailGuard.assessRetryWait(
            ledgerSnap.exists ? (ledgerSnap.data() || {}).cipherFailGuard : null,
            addrRateSnap && addrRateSnap.exists ? (addrRateSnap.data() || {}).cipherFailGuard : null,
            nowMs
        );
        if (!failWait.ok) {
            denial = failWait.error;
            return;
        }
        const oldAbandon = abandonPayoutSnap && abandonPayoutSnap.exists ? (abandonPayoutSnap.data() || {}) : {};
        const abandonMonth = String(oldAbandon.sharedBudgetMonth || '');
        const abandonStatus = String(oldAbandon.status || '').toLowerCase();
        const canReleaseAbandon = !!(plan.abandon && plan.abandon.claimId && abandonMonth &&
            (abandonStatus === 'reserved' || abandonStatus === 'paying'));
        const abandonAmt = canReleaseAbandon ? Math.max(0, Math.floor(Number(oldAbandon.amount || plan.abandon.amount) || 0)) : 0;
        const releaseFirst = (canReleaseAbandon && abandonMonth === budgetPre.monthKey) ? abandonAmt : 0;
        const budgetPlan = monthlyBudget.reserveIn(t, db, budgetPre, budgetDoc, plan.amount, null, { releaseFirst: releaseFirst });
        if (!budgetPlan.ok) {
            denial = monthlyBudget.PRIZE_CAP_MESSAGE;
            denialCode = monthlyBudget.CAP_CODE;
            return;
        }
        if (userPatch.cipherSatsBalanceDelta) {
            t.update(userRef, {
                cipherSatsBalance: admin.firestore.FieldValue.increment(userPatch.cipherSatsBalanceDelta),
            });
        }
        if (plan.playerDelta) {
            t.set(playerRef, { amount: admin.firestore.FieldValue.increment(plan.playerDelta), day: day }, { merge: true });
        }
        if (plan.siteDelta) {
            t.set(siteRef, { amount: admin.firestore.FieldValue.increment(plan.siteDelta), day: day }, { merge: true });
        }
        if (plan.otherDay && plan.otherDayDelta) {
            t.set(db.collection('cipher_sats_player_daily').doc(cipherPlayerDayId(uid, plan.otherDay)), {
                amount: admin.firestore.FieldValue.increment(plan.otherDayDelta),
                day: plan.otherDay,
            }, { merge: true });
            t.set(db.collection('cipher_sats_site_daily').doc(plan.otherDay), {
                amount: admin.firestore.FieldValue.increment(plan.otherDayDelta),
                day: plan.otherDay,
            }, { merge: true });
        }
        if (plan.abandon && plan.abandon.claimId) {
            t.set(db.collection('cipher_sats_payouts').doc(plan.abandon.claimId), {
                status: 'restored',
                restoredAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
            // Same-month release is folded into reserveIn (releaseFirst) so
            // the cap check sees the room come back. A different month is
            // released here, after the new reserve write is planned.
            if (canReleaseAbandon && abandonMonth && abandonMonth !== budgetPre.monthKey) {
                monthlyBudget.releaseIn(t, db, abandonMonth, abandonBudgetSnap, abandonAmt);
            }
        }
        t.set(lockRef, {
            uid: uid,
            phase: 'reserved',
            amount: plan.amount,
            claimId: claimId,
            day: day,
            startedAtMs: nowMs,
        });
        t.set(auditRef, {
            uid: uid,
            amount: plan.amount,
            fee_charged: plan.fee,
            net_sent: plan.net,
            status: 'reserved',
            day: day,
            claimId: claimId,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            sharedBudgetMonth: budgetPre.monthKey,
        });
        budgetPlan.write();
        reserved = {
            uid: uid,
            lockId: lockId,
            claimId: claimId,
            amount: plan.amount,
            fee: plan.fee,
            net: plan.net,
            address: plan.address,
            day: day,
            playerDayId: playerDayId,
            balanceAfter: plan.balanceAfter,
            budgetMonth: budgetPre.monthKey,
        };
    });

    if (age18Denial) return age18Sats.responseFor(age18Denial);
    if (!reserved) {
        const out = { success: false, error: denial || UNAVAILABLE };
        if (denialCode) out.code = denialCode;
        return out;
    }

    let invoice = '';
    try {
        // The player pays the flat Lightning fee: the invoice is for the net amount.
        if (!(reserved.net >= 1) || reserved.net + reserved.fee !== reserved.amount) throw new Error(require('./lnFee').FEE_TOO_BIG);
        invoice = stagingMock
            ? require('./favorBlockClaimsFns').mockInvoice(reserved.net, 'none')
            : await _resolvePrizeInvoice('', reserved.address, reserved.net);
    } catch (e) {
        await finishCipherClaim(reserved, 'restore');
        console.error('[claimCipherSats] address did not resolve');
        const msg = (e && e.message) ? e.message : '';
        // The receiver's address server failed before any send.
        if (!msg || msg === 'Could not look up that Lightning Address.') {
            return { success: false, error: payFailGuard.RECEIVER_UNRESPONSIVE_MESSAGE };
        }
        return { success: false, error: msg };
    }

    const invoiceHash = crypto.createHash('sha256').update(invoice).digest('hex').slice(0, 32);
    let paymentHash = '';
    try {
        const decodedInvoice = bolt11.decode(invoice);
        const lookupReq = lookupRequestFromDecoded(decodedInvoice);
        if (lookupReq && lookupReq.payment_hash) paymentHash = String(lookupReq.payment_hash);
    } catch (e) { paymentHash = ''; }
    const invoiceRef = db.collection('cipher_sats_invoices').doc(invoiceHash);
    const payoutRef = db.collection('cipher_sats_payouts').doc(reserved.claimId);
    try {
        await db.runTransaction(async (t) => {
            const existing = await t.get(invoiceRef);
            const payoutSnap = await t.get(payoutRef);
            if (existing.exists) throw new Error('used');
            const payout = payoutSnap.exists ? (payoutSnap.data() || {}) : null;
            if (!payout || payout.status !== 'reserved' || String(payout.claimId || '') !== reserved.claimId) {
                throw new Error('moved');
            }
            const stamp = admin.firestore.FieldValue.serverTimestamp();
            t.set(invoiceRef, {
                uid: uid,
                claimId: reserved.claimId,
                amount: reserved.amount,
                fee_charged: reserved.fee,
                net_sent: reserved.net,
                invoiceHash: invoiceHash,
                paymentHash: paymentHash,
                status: 'pending',
                ts: stamp,
            });
            t.set(payoutRef, {
                invoiceHash: invoiceHash,
                paymentHash: paymentHash,
            }, { merge: true });
        });
    } catch (e) {
        await finishCipherClaim(reserved, 'restore');
        return { success: false, error: 'That payout was already used. Wait a moment and try again.' };
    }

    let readyToPay = false;
    try {
        readyToPay = await beginCipherPay(reserved);
    } catch (e) {
        readyToPay = false;
        console.error('[claimCipherSats] could not mark claim paying claim=' + reserved.claimId);
    }
    if (!readyToPay) {
        try { await finishCipherClaim(reserved, 'restore'); }
        catch (e) { console.error('[claimCipherSats] could not restore after a pay-start miss claim=' + reserved.claimId); }
        await invoiceRef.delete().catch(function() {});
        return { success: false, error: 'A claim is already in progress.' };
    }
    const paid = await payCipherBalanceInvoice(invoice, stagingMock);
    if (paid.action === 'paid') {
        try {
            await finishCipherClaim(reserved, 'paid', paid.payResult);
            await invoiceRef.set({ status: 'used', ts: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
        } catch (e) {
            console.error('[claimCipherSats] paid but the receipt did not save claim=' + reserved.claimId);
        }
        await rewardNotify.safeCommit(db, rewardStamp(), rewardNotify.plan({
            uid: uid,
            sats: reserved.net,
            sourceLabel: 'cipher sats',
            icon: '⚡',
        }));
        return { success: true, amount: reserved.amount, sent: reserved.net, fee: reserved.fee, balance: reserved.balanceAfter };
    }
    if (paid.action === 'hold') {
        try { await finishCipherClaim(reserved, 'hold'); }
        catch (e) { console.error('[claimCipherSats] could not hold the claim'); }
        await invoiceRef.set({ status: 'unknown', ts: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(function() {});
        return { success: false, error: 'The payment is not confirmed yet. This claim is on hold so it cannot be paid twice.' };
    }
    // Definite failure: nothing was sent. The balance comes back; the day's limit
    // comes back too unless the failure cap is reached.
    let failed = { released: false, message: '', applied: false };
    const failKind = paid.kind || 'theirs';
    try {
        failed = await require('./cipherSatsRelease').failCipherClaim({ db: db, admin: admin }, reserved, failKind);
    } catch (e) {
        console.error('[claimCipherSats] CRITICAL: failed-claim restore did not commit claim=' + reserved.claimId);
        return { success: false, code: 'payment_failed', error: faucetGuard.supportError('Payment failed. No sats were sent.') };
    }
    if (!failed.applied) {
        console.error('[claimCipherSats] failed claim was already settled elsewhere claim=' + reserved.claimId);
        return { success: false, code: 'payment_failed', error: faucetGuard.supportError('Payment failed. No sats were sent.') };
    }
    // Keep the record (status failed) so this invoice can never be paid later.
    await invoiceRef.set({ status: 'failed', ts: admin.firestore.FieldValue.serverTimestamp() }, { merge: true }).catch(function() {});
    return {
        success: false,
        code: 'payment_failed',
        released: !!failed.released,
        error: (failed.message || 'Payment failed. No sats were sent.') + ' Your cipher sats balance was restored.',
    };
});

// Admin-only resolution of a held cipher-sats claim. Does not send a payment.
// unknown/hold can be resolved any time. paying can be resolved only after
// 10 minutes. release refunds only when the wallet says the payment failed.
const adminResolveCipherSatsClaim = functionsV1.runWith({
    enforceAppCheck: true,
    timeoutSeconds: 60,
    secrets: [nwcUrlSecret],
    serviceAccount: runtimeSa('adminResolveCipherSatsClaim'),
}).https.onCall(async (data, context) => {
    requireAdmin(context);
    const claimId = (data && data.claimId || '').toString().trim();
    const action = (data && data.action || '').toString().trim();
    if (!claimId || claimId.length > 128 || !/^[A-Za-z0-9_-]+$/.test(claimId)) {
        throw httpsError('invalid-argument', 'Invalid claim');
    }
    if (action !== 'paid' && action !== 'release') {
        throw httpsError('invalid-argument', 'Invalid resolution');
    }
    const auditRef = db.collection('cipher_sats_payouts').doc(claimId);
    const pre = await auditRef.get();
    if (!pre.exists) throw httpsError('not-found', 'Claim not found');
    const preview = pre.data() || {};
    const nowMs = Date.now();
    const gate = adminMayResolveClaim({
        status: preview.status,
        payingAtMs: preview.payingAtMs,
        nowMs: nowMs,
    });
    if (!gate.ok) throw httpsError('failed-precondition', 'This claim cannot be resolved.');

    let resolution = action;
    if (action === 'release') {
        const paymentHash = String(preview.paymentHash || '');
        if (!paymentHash || !nwcUrl()) {
            throw httpsError('failed-precondition', 'This claim cannot be released yet.');
        }
        let kind = 'unknown';
        try {
            const nwc = new NWCClient({ nostrWalletConnectUrl: nwcUrl() });
            const raw = await withTimeout(nwc.lookupInvoice({ payment_hash: paymentHash }), 15000, 'lookupInvoice');
            kind = classifyLookup(raw).kind;
        } catch (e) {
            kind = 'error';
            console.error('[adminResolveCipherSatsClaim] lookup failed claim=' + claimId);
        }
        resolution = adminReleaseFromLookup(kind);
        if (resolution === 'refuse') {
            throw httpsError('failed-precondition', 'This claim cannot be released yet.');
        }
    }

    const adminUid = context.auth.uid;
    await db.runTransaction(async (t) => {
        const auditSnap = await t.get(auditRef);
        if (!auditSnap.exists) throw httpsError('not-found', 'Claim not found');
        const row = auditSnap.data() || {};
        const still = adminMayResolveClaim({
            status: row.status,
            payingAtMs: row.payingAtMs,
            nowMs: Date.now(),
        });
        if (!still.ok) throw httpsError('failed-precondition', 'This claim cannot be resolved.');
        const winnerUid = String(row.uid || '');
        const amount = Math.max(0, Math.floor(Number(row.amount) || 0));
        const day = String(row.day || '');
        const monthKey = String(row.sharedBudgetMonth || '');
        const budgetSnap = monthKey ? await t.get(monthlyBudget.budgetRef(db, monthKey)) : null;
        const lockId = winnerUid.replace(/\//g, '_').slice(0, 200);
        const lockRef = lockId ? db.collection('cipher_sats_locks').doc(lockId) : null;
        const lockSnap = lockRef ? await t.get(lockRef) : null;
        const lock = lockSnap && lockSnap.exists ? (lockSnap.data() || {}) : null;
        const owns = lockOwnedByClaim(lock, claimId);
        const stamp = admin.firestore.FieldValue.serverTimestamp();
        if (resolution === 'paid') {
            t.set(auditRef, {
                status: 'paid',
                paidAt: stamp,
                resolvedBy: adminUid,
                resolution: action === 'release' ? 'lookup_paid' : 'admin_paid',
            }, { merge: true });
        } else {
            if (winnerUid && amount) {
                t.update(db.collection('users').doc(winnerUid), {
                    cipherSatsBalance: admin.firestore.FieldValue.increment(amount),
                });
            }
            if (winnerUid && day && amount) {
                t.set(db.collection('cipher_sats_player_daily').doc(cipherPlayerDayId(winnerUid, day)), {
                    amount: admin.firestore.FieldValue.increment(-amount),
                    day: day,
                }, { merge: true });
                t.set(db.collection('cipher_sats_site_daily').doc(day), {
                    amount: admin.firestore.FieldValue.increment(-amount),
                    day: day,
                }, { merge: true });
            }
            t.set(auditRef, {
                status: 'restored',
                restoredAt: stamp,
                resolvedBy: adminUid,
                resolution: 'admin_release',
            }, { merge: true });
            if (monthKey && budgetSnap) monthlyBudget.releaseIn(t, db, monthKey, budgetSnap, amount);
        }
        if (owns && lockRef) t.delete(lockRef);
        t.set(db.collection('admin_audit_log').doc('cipher_sats_' + claimId), {
            action: 'resolveCipherSatsClaim',
            claimId: claimId,
            adminUid: adminUid,
            resolution: resolution,
            ts: stamp,
        });
    });
    return { success: true, resolution: resolution };
});

module.exports = {
    awardDailyGifts: awardDailyGifts,
    openGift: openGift,
    sendKeys: sendKeys,
    decryptCipher: decryptCipher,
    ackCipherShare: ackCipherShare,
    claimCipherWin: claimCipherWin,
    claimCipherSats: claimCipherSats,
    adminResolveCipherSatsClaim: adminResolveCipherSatsClaim,
    listMyCipherWins: listMyCipherWins,
    adminListCipherWins: adminListCipherWins,
    adminMarkCipherWinPaid: adminMarkCipherWinPaid,
};
