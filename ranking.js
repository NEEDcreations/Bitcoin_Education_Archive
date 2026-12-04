// © 2024-2026 603BTC LLC. All rights reserved.
// This code is proprietary. See LICENSE file. Do not copy or redistribute.
// =============================================
// Bitcoin Education Archive - Ranking System
// =============================================

// The main bundle replaces these once it parses. Auth now resolves before that
// bundle, and the rank bar renders usernames with escapeHtml until then.
// safeJSON is the same guard utils.js ships inside the bundle. A bare call
// threw ReferenceError and aborted the rest of loadUser().
// XP a person can still spend on sats, donations, or tickets.
// Unverified Listen and Flex XP stays on the point total and is left out here.
function spendableXp(user) {
    var u = user || {};
    var unclaimable = Number(u.unclaimableXp) || 0;
    if (unclaimable < 0) unclaimable = 0;
    return (Number(u.points) || 0) - (Number(u.pointsClaimed) || 0) - (Number(u.pointsDonated) || 0) - (Number(u.pointsExchanged) || 0) - unclaimable;
}

if (typeof escapeHtml !== 'function') {
    var escapeHtml = function (str) {
        return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
        });
    };
}

function safeJSON(key, fallback) {
    try {
        var raw = localStorage.getItem(key);
        if (raw === null) return fallback;
        return JSON.parse(raw);
    } catch (e) {
        console.warn('safeJSON: corrupted data for key "' + key + '", resetting.', e);
        try { localStorage.removeItem(key); } catch (e2) {}
        return fallback;
    }
}

// Join dates may be a Timestamp, a {seconds} object, an ISO string, or a Date.
// A FieldValue sentinel or other placeholder must not become "Invalid Date".
window.BQ_QUESTIONS_FIRST_SHIP_MS = window.BQ_QUESTIONS_FIRST_SHIP_MS || Date.UTC(2026, 10, 20, 0, 7, 0);
function bqJoinDateMs(raw) {
    if (raw == null || raw === '') return 0;
    var ms = 0;
    try {
        if (raw instanceof Date) ms = raw.getTime();
        else if (typeof raw === 'number' && isFinite(raw)) ms = raw < 1e12 ? raw * 1000 : raw;
        else if (typeof raw === 'string') {
            var n = Number(raw);
            if (isFinite(n) && String(raw).trim() !== '' && /^\s*-?\d+(\.\d+)?\s*$/.test(raw)) ms = n < 1e12 ? n * 1000 : n;
            else ms = Date.parse(raw);
        } else if (typeof raw.toMillis === 'function') ms = raw.toMillis();
        else if (typeof raw.toDate === 'function') {
            var d = raw.toDate();
            ms = d && typeof d.getTime === 'function' ? d.getTime() : 0;
        } else if (typeof raw === 'object') {
            if (typeof raw.seconds === 'number') ms = raw.seconds * 1000 + (typeof raw.nanoseconds === 'number' ? Math.floor(raw.nanoseconds / 1e6) : 0);
            else if (typeof raw._seconds === 'number') ms = raw._seconds * 1000;
        }
    } catch (e) { ms = 0; }
    return (typeof ms === 'number' && isFinite(ms) && ms > 0) ? ms : 0;
}
function bqFormatJoinDate(raw) {
    var ms = bqJoinDateMs(raw);
    if (!ms) return '';
    try { return new Date(ms).toLocaleDateString(); } catch (e) { return ''; }
}
window.bqJoinDateMs = bqJoinDateMs;
window.bqFormatJoinDate = bqFormatJoinDate;

function mergeStoredStoryDays(serverDays) {
    try {
        var localDays = [];
        if (typeof safeJSON === 'function') localDays = safeJSON('btc_nacho_story_days', []);
        else {
            try { localDays = JSON.parse(localStorage.getItem('btc_nacho_story_days') || '[]'); }
            catch (e) { localDays = []; }
        }
        if (!Array.isArray(localDays)) localDays = [];
        if (Array.isArray(serverDays) && serverDays.length > localDays.length) {
            localStorage.setItem('btc_nacho_story_days', JSON.stringify(serverDays));
        }
    } catch (e) {}
}

function whenBundleReady(fn) {
    if (typeof fn !== 'function') return;
    var target = (typeof window !== 'undefined') ? window : globalThis;
    if (target._btcBundleReady) {
        try { fn(); } catch (e) { console.warn('[bundle]', e); }
        return;
    }
    target._btcBundleQueue = target._btcBundleQueue || [];
    target._btcBundleQueue.push(fn);
    if (!target._btcBundleWaiter) {
        target._btcBundleWaiter = function () {
            if (target._btcBundleDrained) return;
            target._btcBundleDrained = true;
            target._btcBundleReady = true;
            var q = target._btcBundleQueue || [];
            target._btcBundleQueue = [];
            for (var i = 0; i < q.length; i++) {
                try { q[i](); } catch (e) { console.warn('[bundle]', e); }
            }
        };
        if (typeof target.addEventListener === 'function') {
            target.addEventListener('btc-bundle-ready', target._btcBundleWaiter);
            // bundle-ready.js is a separate defer script. If it never signals,
            // window load still drains the queue once. A second signal no-ops.
            target.addEventListener('load', target._btcBundleWaiter);
        }
        if (target.document && target.document.readyState === 'complete') {
            target._btcBundleWaiter();
        }
    }
}
window.whenBundleReady = whenBundleReady;

// Authenticator success is per uid. A previous account's pass must not
// unlock Settings for the next uid, and sign-out drops it.
function totpVerifiedFor(uid) {
    return !!(uid && window._btcTotpVerifiedUid && window._btcTotpVerifiedUid === uid);
}
function noteTotpVerified(uid) {
    if (!uid) return;
    window._btcTotpVerifiedUid = uid;
}
function clearTotpVerified() {
    window._btcTotpVerifiedUid = '';
}
function noteTotpHold(uid) {
    window._btcTotpHold = true;
    if (uid) window._btcTotpHoldUid = uid;
    // A cached fast path can leave Settings open before the server says 2FA
    // is required. Close it so the code prompt is the only dialog.
    try {
        var modal = document.getElementById('usernameModal');
        if (modal && modal.classList && modal.classList.contains('open')) {
            modal.classList.remove('open');
            if (modal.style) modal.style.zIndex = '';
        }
    } catch (e) {}
}
function clearTotpHold() {
    window._btcTotpHold = false;
    window._btcTotpHoldUid = '';
}
function syncTotpVerified(user) {
    var uid = (user && !user.isAnonymous && user.uid) ? user.uid : '';
    if (!totpVerifiedFor(uid)) clearTotpVerified();
    // The hold belongs to one signed-in uid. Sign-out, anonymous, and a
    // different account must drop it, or the guest button keeps reopening
    // the authenticator challenge and Settings stays closed.
    if (!uid || (window._btcTotpHoldUid && window._btcTotpHoldUid !== uid)) clearTotpHold();
}

// Guest auth button. The 2FA hold path must put this back in full, including
// the click handler, so a live Settings button cannot survive the hold.
function applyGuestAuthButton(btn) {
    if (!btn) return;
    btn.removeAttribute('data-auth-live');
    btn.removeAttribute('data-auth-display');
    btn.textContent = 'Create Free Account / Sign In';
    btn.onclick = function () { showUsernamePrompt(); };
    btn.style.display = 'block';
    btn.style.background = 'var(--accent)';
    btn.style.border = 'none';
    btn.style.color = '#000';
    btn.onmouseover = function () { this.style.transform = 'scale(1.02)'; };
    btn.onmouseout = function () { this.style.transform = 'scale(1)'; };
}
window.mergeStoredStoryDays = mergeStoredStoryDays;

// Config literal lives in firebase-config.js. No second copy here.
var FIREBASE_CONFIG = (typeof window !== 'undefined' && window.FIREBASE_CONFIG) || {};

// Public reCAPTCHA v3 site key. The matching secret stays in the Firebase console.
var APP_CHECK_RECAPTCHA_SITE_KEY = '6Le37votAAAAAD3n0_u1uPxgcvm4XtmOEeK1Ti9j';
var LN_ADDRESS_LOCK_NOTICE = "You can only add one lightning address to your account, and it can't be changed later. If you ever need to change it, email support at info.603btc@gmail.com.";
var LN_ADDRESS_LOCKED_NOTICE = "You can only add one lightning address to your account, and it can't be changed later. If you ever need to change it, email support at info.603btc@gmail.com.";

function normalizeClientLn(addr) {
    var s = String(addr || '').trim().toLowerCase();
    if (s.indexOf('lightning:') === 0) s = s.slice('lightning:'.length).trim();
    if (s.indexOf('mailto:') === 0) s = s.slice('mailto:'.length).trim();
    return s;
}
function clientLnValid(addr) {
    return addr.length >= 5 && addr.length <= 320 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr);
}

// Levels
const LEVELS = [
    { name: 'Normie',         emoji: '🟢', min: 0 },
    { name: 'Curious',        emoji: '🔵', min: 10 },
    { name: 'Pleb',           emoji: '🟠', min: 144 },
    { name: 'Pleb II',        emoji: '🟠🟠', min: 170 },
    { name: 'Pleb III',       emoji: '🟠🟠🟠', min: 256 },
    { name: 'Stacker',        emoji: '📦', min: 500 },
    { name: 'Stacker II',     emoji: '📦📦', min: 1913 },
    { name: 'Stacker III',    emoji: '📦📦📦', min: 2016 },
    { name: 'Maxi',           emoji: '🔥', min: 2140 },
    { name: 'Maxi II',        emoji: '🔥🔥', min: 6102 },
    { name: 'Maxi III',       emoji: '🔥🔥🔥', min: 8888 },
    { name: 'Papa John',      emoji: '🍕', min: 10000 },
    { name: 'Full Node',      emoji: '🖥️', min: 18333 },
    { name: 'Whale',           emoji: '🐋', min: 50000 },
    { name: 'Sovereign',      emoji: '🏴', min: 100000 },
    { name: 'Cypherpunk',     emoji: '🔒', min: 133337 },
    { name: 'Satoshi',        emoji: '👑', min: 210000 },
];

// Client-side QR code generation (avoids leaking payment data to third-party APIs)
function _renderQRCode(container, data, size) {
    if (!container) return;
    if (window.qrcode && typeof window.qrcode === 'function') { _drawQR(container, data, size); return; }
    var script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
    script.integrity = 'sha384-mZT2gIty7ZDdOGkxfP6joZcYdMW1Jvj9dRlfpTmaJAKKXTqzygtB22k7FLe+KZC1';
    script.crossOrigin = 'anonymous';
    script.onload = function() { _drawQR(container, data, size); };
    script.onerror = function() {
        container.innerHTML = '<div style="word-break:break-all;font-size:0.6rem;max-width:' + size + 'px;padding:8px;">' +
            String(data).replace(/[&<>"']/g, function(c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }) +
            '</div>';
    };
    document.head.appendChild(script);
}
function _drawQR(container, data, size) {
    try {
        var qr = qrcode(0, 'M'); qr.addData(data); qr.make();
        var img = document.createElement('img');
        img.src = qr.createDataURL(6, 4); img.width = size; img.height = size;
        img.alt = 'QR Code'; img.style.cssText = 'border-radius:8px;image-rendering:pixelated;';
        container.innerHTML = ''; container.appendChild(img);
    } catch(e) { container.innerHTML = '<div style="color:#ef4444;font-size:0.8rem;">QR generation failed</div>'; }
}
/** Sync data-URL helper when qrcode-generator is already loaded; otherwise returns null. */
function _localQRDataUrl(data) {
    try {
        if (!window.qrcode || typeof window.qrcode !== 'function') return null;
        var qr = qrcode(0, 'M'); qr.addData(data); qr.make();
        return qr.createDataURL(6, 4);
    } catch (e) { return null; }
}
window._renderQRCode = _renderQRCode;
window._localQRDataUrl = _localQRDataUrl;

function _normalizeUrl(url) {
    if (!url) return '#';
    url = url.trim();
    if (!url) return '#';
    // Already has a protocol
    if (/^https?:\/\//i.test(url)) return url;
    // Has a protocol-relative URL
    if (url.startsWith('//')) return 'https:' + url;
    // No protocol — prepend https://
    return 'https://' + url;
}

// Points config
const POINTS = {
    visit: 5,
    openChannel: 10,
    readTime: 15,       // per 30 seconds
    explore10: 50,      // 10+ channels in a session
    streak: 100,        // daily streak bonus
};

// TOS version — bump this string whenever Terms or Privacy Policy update significantly.
// Existing users who haven't accepted this version will see the acceptance modal on next load.
const TOS_CURRENT_VERSION = '2026-10-23';
window.TOS_CURRENT_VERSION = TOS_CURRENT_VERSION;

// One lifetime cap. The shared helper is 15,000 for every account.
// The old fallback of 10000 hid claimable sats for anyone past 10k withdrawn.
function lifetimeSatCap() {
    if (typeof getSatCap === 'function') return getSatCap();
    if (typeof window.SAT_LIFETIME_CAP === 'number') return window.SAT_LIFETIME_CAP;
    return 15000;
}
window.lifetimeSatCap = lifetimeSatCap;

function tosBlocking() {
    var m = document.getElementById('tosModal');
    return !!(m && m.classList.contains('open'));
}
window.tosBlocking = tosBlocking;

// True only while the sign-up / sign-in form is on screen. Settings reuses
// #usernameModal but replaces the form, so it must not hold toasts back.
function signupFormOpen() {
    var signup = document.getElementById('usernameModal');
    if (!signup || !signup.classList.contains('open')) return false;
    return !!signup.querySelector('#signupStartBtn, #usernameInput');
}
window.signupFormOpen = signupFormOpen;

function chromeBlocksToasts() {
    if (tosBlocking()) return true;
    return signupFormOpen();
}

window._deferUntilTos = window._deferUntilTos || [];
window.runAfterTos = function(fn) {
    if (typeof fn !== 'function') return;
    if (!tosBlocking()) { fn(); return; }
    window._deferUntilTos.push(fn);
};
function flushAfterTos() {
    var queued = window._deferUntilTos || [];
    window._deferUntilTos = [];
    queued.forEach(function(fn) { try { fn(); } catch (e) {} });
    if (!chromeBlocksToasts() && typeof _toastQueue !== 'undefined' && _toastQueue.length && typeof window._showToastNow === 'function') {
        window._showToastNow(_toastQueue.shift());
    }
}
window.flushAfterTos = flushAfterTos;

let db, auth, currentUser = null;
let signInAttempts = 0;
let signInLockout = 0;
let redirectResultResolved = false; // Track whether getRedirectResult has resolved
let redirectResultPromise = Promise.resolve(null); // Resolves when getRedirectResult completes
// Session timeout removed - users stay signed in via Firebase LOCAL persistence
let sessionChannels = new Set();
let readTimer = null;
let readSeconds = 0;
let lastReadAward = 0;
let rankingReady = false;
let allTimeChannels = new Set(); // tracks channels already awarded across all sessions
let lastLevelName = '';
let lastLevelMin = 0;
let levelUpReady = false; // Don't celebrate until initial load completes

// Initialize Firebase
function mfaSessionKey(uid) {
    return 'btc_mfa_session_' + uid;
}

function mfaSessionExpKey(uid) {
    return 'btc_mfa_session_exp_' + uid;
}

function mfaDeviceKey(uid) {
    return 'btc_mfa_device_' + uid;
}


function friendlyCallableError(err, fallback) {
    var code = String((err && err.code) || '').toLowerCase();
    var slash = code.lastIndexOf('/');
    if (slash !== -1) code = code.slice(slash + 1);
    var msg = String((err && err.message) || '').replace(/^\[\w+\/[\w-]+\]\s*/, '');
    if (code === 'internal' || /^internal$/i.test(msg)) {
        return 'Something went wrong on the server. If your balance already updated, you are fine — try a refresh.';
    }
    if (code === 'unavailable' || code === 'deadline-exceeded') {
        return 'Network hiccup — please try again in a moment.';
    }
    return msg || fallback || 'Something went wrong. Try again.';
}

function mfaErrorCode(err) {
    var code = String((err && (err.code || err.status)) || '').toLowerCase();
    var slash = code.lastIndexOf('/');
    if (slash !== -1) code = code.slice(slash + 1);
    return code;
}

function mfaIsTransientError(err) {
    var code = mfaErrorCode(err);
    return code === 'unavailable' || code === 'deadline-exceeded' || code === 'internal' || code === 'aborted' || code === 'cancelled';
}

function mfaIsAppCheckError(err) {
    var code = mfaErrorCode(err);
    var msg = String((err && err.message) || '').toLowerCase();
    if (code.indexOf('app-check') !== -1 || code.indexOf('appcheck') !== -1) return true;
    if (msg.indexOf('app check') !== -1 || msg.indexOf('appcheck') !== -1 || msg.indexOf('recaptcha') !== -1) return true;
    return false;
}

function mfaAllowsAfterStatusError(totpEnabled) {
    return !totpEnabled;
}

function mfaRetryOnce(run, sleep) {
    var pause = typeof sleep === 'function' ? sleep : function () {
        return new Promise(function (resolve) { setTimeout(resolve, 700); });
    };
    return Promise.resolve().then(run).catch(function (err) {
        if (!mfaIsTransientError(err)) throw err;
        return Promise.resolve(pause(700)).then(run);
    });
}

window._mfaSessionId = function () {
    try {
        if (typeof auth === 'undefined' || !auth || !auth.currentUser) return '';
        return localStorage.getItem(mfaSessionKey(auth.currentUser.uid)) || '';
    } catch (e) { return ''; }
};

window._rememberMfaSession = function (uid, sessionId, expiresAt) {
    try {
        if (uid && sessionId) localStorage.setItem(mfaSessionKey(uid), sessionId);
        if (uid) {
            var exp = Number(expiresAt);
            if (isFinite(exp) && exp > 0) localStorage.setItem(mfaSessionExpKey(uid), String(Math.floor(exp)));
            localStorage.removeItem('btc_totp_verified_' + uid);
            window._mfaRefreshDeclined = false;
        }
    } catch (e) {}
};

function mfaForgetSession(uid) {
    try {
        if (!uid) return;
        localStorage.removeItem(mfaSessionKey(uid));
        localStorage.removeItem(mfaSessionExpKey(uid));
    } catch (e) {}
}

window._rememberMfaDevice = function (uid, token) {
    try {
        if (uid && /^[0-9a-f]{64}$/.test(token || '')) localStorage.setItem(mfaDeviceKey(uid), token);
    } catch (e) {}
};

function mfaClearDevice(uid) {
    try {
        if (uid) localStorage.removeItem(mfaDeviceKey(uid));
    } catch (e) {}
}

// Names of https callables whose server options set enforceAppCheck: true.
// Everything else is sent immediately. A ready App Check token is still
// attached by the SDK; a missing one must not block sign-in or these calls.
var APP_CHECK_CALLABLES = {
    ackBadgeBackfillToast: 1,
    ackCipherShare: 1,
    adminFreezeFavorEpoch: 1,
    adminGetSitewideCaps: 1,
    adminResetSecondFactor: 1,
    adminResolveCipherSatsClaim: 1,
    adminResolveFavorReview: 1,
    adminSetFavorClaims: 1,
    adminSetKillSwitch: 1,
    adminResetAge18: 1,
    adminSetSitewideCaps: 1,
    adminUnconfirmAge18: 1,
    answerTrivia: 1,
    armSayHi: 1,
    chooseFaction: 1,
    claimCipherSats: 1,
    claimCipherWin: 1,
    claimFavorBlock: 1,
    claimOnboardingQuestStep: 1,
    claimReplyBonus: 1,
    claimSats: 1,
    claimSayHi: 1,
    confirmAccountLink: 1,
    confirmAge18: 1,
    confirmAgeUnder18: 1,
    deleteAccount: 1,
    deleteTopicComment: 1,
    gradeQuest: 1,
    gradeScholarExam: 1,
    issueCertificate: 1,
    leaderboardRank: 1,
    linkGuestAccount: 1,
    markIntroSeen: 1,
    moderateTopicPost: 1,
    myFavorEpochClaims: 1,
    noteNachoQuestion: 1,
    postTopicComment: 1,
    prepareEmailChange: 1,
    prepareGuestLink: 1,
    pvpCreateMatch: 1,
    pvpStoreAnswerKey: 1,
    pvpSubmitAnswer: 1,
    pvpTimeoutOpponent: 1,
    recordKnownPhoneFactor: 1,
    recordNachoAnalytics: 1,
    reportTopicComment: 1,
    resetLightningAddressOnce: 1,
    setPrivacyShareOptOut: 1,
    sparkCitizenTeaser: 1,
    startQuest: 1,
    startScholarExam: 1,
    submitSurvey: 1,
    syncEmailChange: 1,
    syncUserFactionPoints: 1,
    tctvDripCheckin: 1,
    tctvWatchHeartbeat: 1,
    toggleGgReaction: 1,
    totpListDevices: 1,
    totpResumeDevice: 1,
    totpRevokeAllTrust: 1,
    totpRevokeDevice: 1,
    totpSignOutOtherDevices: 1,
    totpStepUp: 1,
    triviaXpStatus: 1
};

// MFA_SESSION_REFRESH_START
// One prompt for every callable that the server rejects because the
// authenticator session is missing or expired. Concurrent failures share
// that prompt, then each retries once. Establishing the session (totpCheck
// and the other authenticator calls) must not re-enter this path.
var MFA_EARN_CANCEL_MSG = 'Enter your authenticator code to keep earning rewards';
var MFA_SESSION_RECHECK_MS = 12 * 60 * 60 * 1000;
var MFA_SESSION_REFRESH_SKIP = {
    totpCheck: 1,
    totpStatus: 1,
    totpResumeDevice: 1,
    totpVerify: 1,
    totpSetup: 1,
    totpDisable: 1,
    totpStepUp: 1,
    useRecoveryCode: 1,
    issueRecoveryCodes: 1,
    regenerateRecoveryCodes: 1
};
var _mfaRefreshInflight = null;

function mfaIsAuthenticatorSessionError(err) {
    var msg = String((err && err.message) || '');
    return msg.indexOf('Authenticator session required') !== -1;
}

function mfaReadSessionExpiry(uid) {
    try {
        var n = Number(localStorage.getItem(mfaSessionExpKey(uid)) || '');
        return isFinite(n) && n > 0 ? n : 0;
    } catch (e) { return 0; }
}

function mfaStoredSessionFresh(uid, nowMs) {
    var id = '';
    try { id = localStorage.getItem(mfaSessionKey(uid)) || ''; } catch (e) { return false; }
    if (!/^[a-f0-9]{64}$/.test(id)) return false;
    var exp = mfaReadSessionExpiry(uid);
    if (!exp) return true;
    return exp > (nowMs || Date.now());
}

function mfaUserHasAuthenticator() {
    if (window._mfaStatus && window._mfaStatus.enabled) return true;
    return !!(typeof currentUser !== 'undefined' && currentUser && currentUser.totpEnabled);
}

function mfaToastEarnCancel() {
    if (window._mfaCancelToasted) return;
    window._mfaCancelToasted = true;
    if (typeof showToast === 'function') showToast(MFA_EARN_CANCEL_MSG);
    setTimeout(function () { window._mfaCancelToasted = false; }, 1500);
}

function mfaStampSession(body, overwrite) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
    var sid = window._mfaSessionId ? window._mfaSessionId() : '';
    if (sid && (overwrite || body.mfaSessionId == null)) body.mfaSessionId = sid;
    return body;
}

window._ensureAuthenticatorSession = function () {
    if (_mfaRefreshInflight) return _mfaRefreshInflight;
    window._mfaPromptOpen = true;
    var inner = new Promise(function (resolve, reject) {
        window._mfaRefreshResolve = function () {
            window._mfaRefreshResolve = null;
            window._mfaRefreshReject = null;
            resolve(true);
        };
        window._mfaRefreshReject = function () {
            window._mfaRefreshResolve = null;
            window._mfaRefreshReject = null;
            window._mfaRefreshDeclined = true;
            var err = new Error(MFA_EARN_CANCEL_MSG);
            err.code = 'failed-precondition';
            err.mfaCancelled = true;
            reject(err);
        };
        if (typeof window._showTotpSignInChallenge !== 'function') {
            window._mfaRefreshReject();
            return;
        }
        window._showTotpSignInChallenge({ purpose: 'refresh' });
    });
    _mfaRefreshInflight = inner.then(function (ok) {
        _mfaRefreshInflight = null;
        window._mfaPromptOpen = false;
        window._mfaRefreshDeclined = false;
        return ok;
    }, function (err) {
        _mfaRefreshInflight = null;
        window._mfaPromptOpen = false;
        mfaToastEarnCancel();
        throw err;
    });
    return _mfaRefreshInflight;
};

// Ask before a reward fails when this browser already knows the authenticator
// session is missing or past the expiry the server returned. A long time away
// asks the server again (a remembered device can refresh it quietly).
window._promptAuthenticatorIfStale = function (opts) {
    opts = opts || {};
    if (window._mfaRefreshDeclined && !opts.recheck) return Promise.resolve(false);
    if (typeof document !== 'undefined' && document.getElementById && document.getElementById('totpSignInOverlay')) {
        return Promise.resolve(false);
    }
    var user = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser : null;
    if (!user || user.isAnonymous) return Promise.resolve(false);
    if (!mfaUserHasAuthenticator()) return Promise.resolve(false);
    if (!opts.recheck && mfaStoredSessionFresh(user.uid)) return Promise.resolve(true);
    var resume = (typeof window._serverTotpAllows === 'function')
        ? window._serverTotpAllows(user.uid)
        : Promise.resolve(false);
    return Promise.resolve(resume).then(function (open) {
        if (open) return true;
        if (window._mfaRefreshDeclined && !opts.forcePrompt) return false;
        if (typeof document !== 'undefined' && document.getElementById && document.getElementById('totpSignInOverlay')) {
            return false;
        }
        return window._ensureAuthenticatorSession().then(function () { return true; }, function () { return false; });
    }, function () { return false; });
};

function installAuthenticatorSessionWatch() {
    if (window._mfaSessionWatch || typeof document === 'undefined' || !document.addEventListener) return;
    window._mfaSessionWatch = true;
    var hiddenAt = 0;
    document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') {
            hiddenAt = Date.now();
            return;
        }
        var away = hiddenAt ? Date.now() - hiddenAt : 0;
        hiddenAt = 0;
        if (away < 60000) return;
        window._promptAuthenticatorIfStale({ recheck: away >= MFA_SESSION_RECHECK_MS });
    });
    if (typeof window.addEventListener === 'function') {
        window.addEventListener('pageshow', function (ev) {
            if (!ev || !ev.persisted) return;
            window._promptAuthenticatorIfStale({ recheck: true });
        });
    }
}

function installMfaCallablePatch() {
    if (typeof firebase === 'undefined' || !firebase.functions || window._mfaCallablePatched) return;
    var probe;
    try { probe = firebase.functions(); } catch (e) { return; }
    var proto = Object.getPrototypeOf(probe);
    if (!proto || typeof proto.httpsCallable !== 'function' || proto.httpsCallable._mfaPatched) return;
    var orig = proto.httpsCallable;
    function wrapped(name, options) {
        var callable = orig.call(this, name, options);
        return function (data) {
            var payload = data;
            if (payload == null) payload = {};
            mfaStampSession(payload, false);
            var runCallable = function (body) {
            if (!APP_CHECK_CALLABLES[name]) return callable(body);
            if (window._btcRecaptchaFailed) {
                var fast = new Error('Security check did not load. Refresh the page and try again.');
                fast.code = 'app-check-unavailable';
                return Promise.reject(fast);
            }
            var ready = (typeof window._btcAppCheckForClaim === 'function')
                ? window._btcAppCheckForClaim(8000)
                : Promise.resolve('skip');
            return ready.then(function (token) {
                if (token === '') {
                    var missing = new Error(window._btcRecaptchaFailed
                        ? 'Security check did not load. Refresh the page and try again.'
                        : 'App Check token is not ready');
                    missing.code = 'app-check-unavailable';
                    throw missing;
                }
                return callable(body);
            });
            };
            function attempt(body, allowRefresh) {
                var pending;
                if (name !== 'totpRevokeDevice' && typeof flushPendingDeviceRevokes === 'function') {
                    var flushUser = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser : null;
                    if (flushUser && !flushUser.isAnonymous && pendingDeviceRevokesForUser(flushUser.uid).length) {
                        pending = Promise.resolve(flushPendingDeviceRevokes(flushUser)).catch(function () {}).then(function () {
                            return runCallable(body);
                        });
                    }
                }
                if (!pending) pending = runCallable(body);
                return pending.catch(function (err) {
                    if (!allowRefresh || MFA_SESSION_REFRESH_SKIP[name] || !mfaIsAuthenticatorSessionError(err)) throw err;
                    if (typeof window._ensureAuthenticatorSession !== 'function') throw err;
                    return window._ensureAuthenticatorSession().then(function () {
                        return attempt(mfaStampSession(body, true), false);
                    });
                });
            }
            return attempt(payload, true);
        };
    }
    wrapped._mfaPatched = true;
    proto.httpsCallable = wrapped;
    window._mfaCallablePatched = true;
}
// MFA_SESSION_REFRESH_END

function _mfaFailure(e) {
    var code = (e && e.code) || '';
    var msg = (e && e.message) || '';
    if (code.indexOf('resource-exhausted') !== -1 || msg.indexOf('Too many attempts') !== -1) {
        if (msg.indexOf('tomorrow') !== -1) return 'Too many attempts. Try again tomorrow.';
        return 'Too many attempts. Wait 2 minutes.';
    }
    if (msg.indexOf('already used') !== -1) return 'That code was already used. Wait for the next one.';
    if (msg.indexOf('Authenticator session required') !== -1) return 'Enter your authenticator code first.';
    if (msg.indexOf('phone verification') !== -1) return 'Sign out and sign back in so your phone verification applies.';
    if (msg.indexOf('Invalid recovery code') !== -1) return 'That recovery code is not valid.';
    if (msg.indexOf('fresh authenticator') !== -1) return 'Enter a fresh authenticator code. A remembered device is not enough.';
    if (msg.indexOf('Device is not trusted') !== -1) return 'This device is not remembered. Enter your authenticator code.';
    if (msg.indexOf('Invalid code') !== -1) return 'That code is not valid.';
    if (msg.indexOf('unavailable') !== -1) return 'Authenticator setup is unavailable right now.';
    return msg || 'Something went wrong.';
}

function _isMfaBlock(e) {
    var msg = (e && e.message) || '';
    return msg.indexOf('Authenticator session required') !== -1 || msg.indexOf('phone verification') !== -1;
}

window._serverTotpAllows = async function (uid) {
    if (!uid || typeof firebase === 'undefined' || !firebase.functions) return true;
    var sessionId = '';
    try { sessionId = localStorage.getItem(mfaSessionKey(uid)) || ''; } catch (e1) {}
    var statusFn = firebase.functions().httpsCallable('totpStatus');
    var data;
    try {
        var result = await mfaRetryOnce(function () { return statusFn({ sessionId: sessionId }); });
        data = (result && result.data) || {};
    } catch (e) {
        var totpOn = typeof currentUser !== 'undefined' && currentUser && currentUser.totpEnabled;
        return mfaAllowsAfterStatusError(totpOn);
    }
    window._mfaStatus = data;
    if (!data.enabled || data.sessionVerified) {
        if (data.sessionVerified && data.expiresAt && sessionId) {
            window._rememberMfaSession(uid, sessionId, data.expiresAt);
        }
        if (data.needsRecoveryCodes) window._maybeOfferRecoveryCodes();
        return true;
    }
    var deviceToken = '';
    try { deviceToken = localStorage.getItem(mfaDeviceKey(uid)) || ''; } catch (e2) {}
    if (!/^[0-9a-f]{64}$/.test(deviceToken)) return false;
    var resumeFn = firebase.functions().httpsCallable('totpResumeDevice');
    try {
        var resumed = await mfaRetryOnce(function () { return resumeFn({ deviceToken: deviceToken }); });
        var body = (resumed && resumed.data) || {};
        if (body.sessionId) {
            window._rememberMfaSession(uid, body.sessionId, body.expiresAt);
            window._mfaStatus.sessionVerified = true;
            if (data.needsRecoveryCodes) window._maybeOfferRecoveryCodes();
            return true;
        }
        return false;
    } catch (e3) {
        // Only the server's exact "Device is not trusted." answer forgets
        // this browser. App Check, network, and rate-limit errors do not.
        var resumeMsg = String((e3 && e3.message) || '');
        if (!mfaIsAppCheckError(e3) && resumeMsg.indexOf('Device is not trusted') !== -1) mfaClearDevice(uid);
        return false;
    }
};

window._maybeOfferRecoveryCodes = async function () {
    if (window._recoveryOfferStarted) return;
    var status = window._mfaStatus || {};
    if (!status.needsRecoveryCodes) return;
    if (!status.sessionVerified && !status.phoneEnabled) return;
    window._recoveryOfferStarted = true;
    try {
        var fn = firebase.functions().httpsCallable('issueRecoveryCodes');
        var res = await fn({});
        if (res && res.data && res.data.recoveryCodes) window._showRecoveryCodes(res.data.recoveryCodes);
        else window._recoveryOfferStarted = false;
    } catch (e) {
        window._recoveryOfferStarted = false;
    }
};

function _resumeAfterSecondFactor() {
    if (window._pendingGuestLink && typeof tryLinkGuest === 'function') {
        window._pendingGuestLink = false;
        tryLinkGuest();
    }
    if (window._pendingAnonBadges && window._pendingAnonBadges.length && typeof firebase !== 'undefined') {
        var badges = window._pendingAnonBadges;
        window._pendingAnonBadges = null;
        try {
            firebase.functions().httpsCallable('mergeAnonBadges')({ anonBadges: badges }).catch(function () {});
        } catch (e) {}
    }
}

// Display-only profile paint. Reads the persisted Firebase uid from IndexedDB
// (no network) and, when it matches btc_profile_cache, runs the same cache
// render the auth callback uses. Age is ignored: stale XP is fine to show.
// Rewards, claims, writes, and callables stay off until auth confirms this uid.
// needs2fa / unknown 2FA still hide the name.
var _optimisticProfileUid = '';
var _profileShownUid = '';
var _optimisticGen = 0;
var _optimisticPaintStarted = false;

function displayClaimableMath(user) {
    var u = user || {};
    var points = Number(u.points) || 0;
    var claimed = Number(u.pointsClaimed) || 0;
    var donated = Number(u.pointsDonated) || 0;
    var exchanged = Number(u.pointsExchanged) || 0;
    var withdrawn = Number(u.satsWithdrawn) || 0;
    if (withdrawn < 0) withdrawn = 0;
    var balance = Math.floor(Math.max(0, points - claimed - donated - exchanged) / 10);
    var left = Math.max(0, lifetimeSatCap() - withdrawn);
    return {
        balance: balance,
        lifetimeLeft: left,
        claimable: Math.min(balance, left),
        cap: lifetimeSatCap(),
        withdrawn: withdrawn
    };
}

function optimisticProfilePending() {
    if (!_optimisticProfileUid) return false;
    var user = null;
    try { user = auth && auth.currentUser; } catch (e) { user = null; }
    if (user && !user.isAnonymous && user.uid === _optimisticProfileUid) return false;
    return true;
}

function readProfileCacheRecord() {
    try {
        var cp = JSON.parse(localStorage.getItem('btc_profile_cache') || 'null');
        if (!cp || !cp.uid || !cp.data) return null;
        return cp;
    } catch (e) { return null; }
}

// Any age. twoFa must be known off. A needs2fa or unknown flag does not paint.
function profileCacheReadyForDisplay(uid) {
    var cp = readProfileCacheRecord();
    if (!cp || !uid || String(cp.uid) !== String(uid)) return null;
    var needs2fa = cp.twoFa === true || !!(cp.data && cp.data.totpEnabled);
    if (needs2fa) return null;
    var knownOff = cp.twoFa === false || (cp.data && cp.data.totpEnabled === false);
    if (!knownOff) return null;
    return cp;
}

function readPersistedAuthUid() {
    return new Promise(function (resolve) {
        var cfg = (typeof FIREBASE_CONFIG !== 'undefined' && FIREBASE_CONFIG) || (typeof window !== 'undefined' && window.FIREBASE_CONFIG) || null;
        var apiKey = cfg && cfg.apiKey;
        var idb = null;
        try { if (typeof indexedDB !== 'undefined') idb = indexedDB; } catch (e) { idb = null; }
        if (!idb && typeof window !== 'undefined') idb = window.indexedDB;
        if (!apiKey || !idb || typeof idb.open !== 'function') { resolve(''); return; }
        var settled = false;
        function finish(uid) {
            if (settled) return;
            settled = true;
            var id = String(uid || '');
            resolve(/^[A-Za-z0-9:_\-]{6,128}$/.test(id) ? id : '');
        }
        var timer = setTimeout(function () { finish(''); }, 800);
        function done(uid) { clearTimeout(timer); finish(uid); }
        function uidFromRow(row) {
            if (!row) return '';
            var value = (row.value && typeof row.value === 'object') ? row.value : row;
            // Anonymous persistence is not a signed-in profile.
            if (value && value.isAnonymous === true) return '';
            return (value && value.uid) || row.uid || '';
        }
        function readDb(dbh) {
            if (!dbh) { done(''); return; }
            try {
                if (!dbh.objectStoreNames || !dbh.objectStoreNames.contains('firebaseLocalStorage')) {
                    try { dbh.close(); } catch (e) {}
                    done('');
                    return;
                }
                var tx = dbh.transaction('firebaseLocalStorage', 'readonly');
                var req = tx.objectStore('firebaseLocalStorage').get('firebase:authUser:' + apiKey + ':[DEFAULT]');
                req.onsuccess = function () {
                    var uid = uidFromRow(req.result);
                    try { dbh.close(); } catch (e) {}
                    done(uid);
                };
                req.onerror = function () { try { dbh.close(); } catch (e) {} done(''); };
            } catch (e) {
                try { dbh.close(); } catch (e2) {}
                done('');
            }
        }
        // Never create or upgrade Firebase's database. A first visit has no row.
        function readExistingAuthDb() {
            var openReq;
            try { openReq = idb.open('firebaseLocalStorageDb'); }
            catch (e) { done(''); return; }
            var stopped = false;
            function stop(uid) {
                if (stopped) return;
                stopped = true;
                done(uid);
            }
            openReq.onupgradeneeded = function (ev) {
                try {
                    var tx = (ev && ev.target && ev.target.transaction) || openReq.transaction;
                    if (tx && typeof tx.abort === 'function') tx.abort();
                } catch (e) {}
                try { if (openReq.result && openReq.result.close) openReq.result.close(); } catch (e2) {}
                stop('');
            };
            openReq.onerror = function () { stop(''); };
            openReq.onsuccess = function () {
                if (stopped) {
                    try { if (openReq.result && openReq.result.close) openReq.result.close(); } catch (e) {}
                    return;
                }
                readDb(openReq.result);
            };
        }
        if (typeof idb.databases === 'function') {
            var listed;
            try { listed = idb.databases(); } catch (e) { listed = null; }
            if (listed && typeof listed.then === 'function') {
                listed.then(function (rows) {
                    var found = false;
                    var i;
                    rows = rows || [];
                    for (i = 0; i < rows.length; i++) {
                        if (rows[i] && rows[i].name === 'firebaseLocalStorageDb') found = true;
                    }
                    if (!found) { done(''); return; }
                    readExistingAuthDb();
                }).catch(function () { readExistingAuthDb(); });
                return;
            }
        }
        readExistingAuthDb();
    });
}

function paintCachedSats(user, optimistic) {
    var satsEl = document.getElementById('homeSatsValue');
    if (!satsEl) return;
    var math = (typeof window.claimableSats === 'function') ? window.claimableSats(user || {}) : displayClaimableMath(user || {});
    satsEl.textContent = Number((math && math.claimable) || 0).toLocaleString();
    if (optimistic) {
        satsEl.setAttribute('data-profile-cache', '1');
        satsEl.removeAttribute('data-auth-live');
    } else {
        satsEl.setAttribute('data-auth-live', '1');
        satsEl.removeAttribute('data-profile-cache');
    }
}

function applyCachedProfileRender(uid, cache, confirmed) {
    var data = profileCacheData(cache.data);
    currentUser = { uid: uid };
    var key;
    for (key in data) {
        if (Object.prototype.hasOwnProperty.call(data, key)) currentUser[key] = data[key];
    }
    if (confirmed) {
        _optimisticProfileUid = '';
        window._optimisticProfileUid = '';
        _profileShownUid = uid;
        window._profileAuthConfirmedUid = uid;
        publishAuthDisplay(uid, cache.data);
        window._myPeers = new Set(currentUser.peers || []);
        rankingReady = true;
        window._badgesReady = true;
        if (typeof markVisibleBadgesReady === 'function') markVisibleBadgesReady();
        window._hiddenBadgesReady = true;
    } else {
        _optimisticProfileUid = uid;
        window._optimisticProfileUid = uid;
        _profileShownUid = uid;
        // rankingReady stays false. Nothing here may grant, claim, or call.
    }
    try { restoreVisitedUI(); } catch (e) { console.warn('[Auth] early restore', e); }
    try { updateRankUI(); } catch (e) { console.warn('[Auth] early rank', e); }
    try { updateAuthButton(); } catch (e) { console.warn('[Auth] early button', e); }
    try { paintCachedSats(currentUser, !confirmed); } catch (e) {}
    try {
        var liveBar = document.getElementById('rankBar');
        if (liveBar) {
            if (confirmed) {
                liveBar.setAttribute('data-auth-live', '1');
                liveBar.removeAttribute('data-profile-cache');
            } else {
                liveBar.setAttribute('data-profile-cache', '1');
                liveBar.removeAttribute('data-auth-live');
            }
        }
    } catch (e) {}
    if (confirmed && typeof renderProgressRings === 'function') {
        try { renderProgressRings(); } catch (e) {}
    }
    try {
        if (window.performance && performance.mark) performance.mark(confirmed ? 'btc-profile-cache-live' : 'btc-profile-full');
    } catch (e) {}
}

function clearOptimisticProfile(dropCache) {
    _optimisticGen++;
    _optimisticProfileUid = '';
    window._optimisticProfileUid = '';
    _profileShownUid = '';
    window._profileAuthConfirmedUid = '';
    currentUser = null;
    rankingReady = false;
    _authBtnSignedIn = false;
    if (dropCache) {
        try { localStorage.removeItem('btc_profile_cache'); } catch (e) {}
    }
    try { clearAuthDisplay(); } catch (e) {}
    if (window.btcAuthDisplay && typeof window.btcAuthDisplay.forceClearProfile === 'function') {
        try { window.btcAuthDisplay.forceClearProfile(); } catch (e) {}
    }
    try { resetOptimisticHomeChrome(); } catch (e) {}
    // The next updateAuthButton must stay on the guest home while currentUser is null.
    window._btcHoldGuestUntilProfile = true;
    try { if (typeof updateAuthButton === 'function') updateAuthButton(); } catch (e) {}
}

// Match keeps the paint and lets the auth path continue. A different uid,
// null, or signed-out drops the optimistic UI and the cache immediately.
// A redirect that has not settled yet hides the UI but keeps the cache.
function reconcileOptimisticAuth(user, pendingRedirect) {
    var real = (user && !user.isAnonymous && user.uid) ? String(user.uid) : '';
    var shown = _optimisticProfileUid || _profileShownUid;
    if (real && shown && real === shown) {
        window._profileAuthConfirmedUid = real;
        _optimisticProfileUid = '';
        window._optimisticProfileUid = '';
        _profileShownUid = real;
        return { action: 'match' };
    }
    var cached = readProfileCacheRecord();
    if (real && ((shown && shown !== real) || (cached && String(cached.uid) !== real))) {
        clearOptimisticProfile(true);
        return { action: 'mismatch' };
    }
    if (!real && shown) {
        clearOptimisticProfile(!pendingRedirect);
        return { action: pendingRedirect ? 'wait' : 'signed-out' };
    }
    return { action: real ? 'none' : 'signed-out-idle' };
}

function considerOptimisticProfile(uid) {
    if (!uid) return false;
    if (window._profileAuthConfirmedUid && window._profileAuthConfirmedUid === uid) return false;
    var early = window._btcEarlyAuthUser;
    if (typeof early !== 'undefined') {
        if (!early || early.isAnonymous || String(early.uid) !== String(uid)) return false;
    }
    var cache = profileCacheReadyForDisplay(uid);
    if (!cache) return false;
    applyCachedProfileRender(uid, cache, false);
    return true;
}

function startOptimisticProfilePaint() {
    if (_optimisticPaintStarted) return;
    _optimisticPaintStarted = true;
    var gen = _optimisticGen;
    readPersistedAuthUid().then(function (uid) {
        if (gen !== _optimisticGen || !uid) return;
        function paint() {
            if (gen !== _optimisticGen) return;
            considerOptimisticProfile(uid);
        }
        // Defer scripts run after the document is parsed. A test harness that
        // evaluates this file early waits until the document is ready.
        if (document.readyState === 'interactive' || document.readyState === 'complete') {
            paint();
            return;
        }
        document.addEventListener('DOMContentLoaded', paint);
    }).catch(function () {});
}

window.considerOptimisticProfile = considerOptimisticProfile;
window.reconcileOptimisticAuth = reconcileOptimisticAuth;
window.clearOptimisticProfile = clearOptimisticProfile;
window.profileCacheReadyForDisplay = profileCacheReadyForDisplay;
window.readPersistedAuthUid = readPersistedAuthUid;
window.startOptimisticProfilePaint = startOptimisticProfilePaint;

function initRanking() {
    try {
        // Start the IndexedDB uid read before App Check, Firestore, or the auth
        // listener. The paint must not wait on the first onAuthStateChanged.
        startOptimisticProfilePaint();
        if (!firebase.apps || !firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);

        // App Check for claimSats. One activation per page, before any claim.
        // Storage stays unenforced. SMS 2FA on Safari still uses TOTP.
        // reCAPTCHA v3. Token TTL is 1 hour in the Firebase console.
        if (!window._btcAppCheckReady) {
            try {
                if (typeof window._btcActivateAppCheck === 'function') window._btcActivateAppCheck();
                else firebase.appCheck().activate(APP_CHECK_RECAPTCHA_SITE_KEY, true);
                window._btcAppCheckReady = true;
            } catch (appCheckErr) {
                console.warn('App Check init failed', appCheckErr);
            }
        }

        db = firebase.firestore();
        // Firestore offline persistence stays off — an IndexedDB lock was stalling reads.
        // Auth LOCAL persistence (IndexedDB) is the SDK default. setPersistence() on every
        // load queues the first auth event behind a second IndexedDB open and was stalling
        // onAuthStateChanged, so the signed-in home waited on it.
        auth = window.auth || firebase.auth();
        window.auth = auth;
        installAnonymousOverwriteGuard(auth);
        installMfaCallablePatch();
        installAuthenticatorSessionWatch();

        // Check if returning from email magic link
        if (auth.isSignInWithEmailLink(window.location.href)) {
            handleEmailSignIn();
            // Still set up auth listener for future state changes
        }

        // Check if returning from provider redirect (in-app browser flow)
        // Check if returning from provider redirect (in-app browser flow)
        // IMPORTANT: must resolve before we allow anonymous sign-in to avoid
        // clobbering the redirect auth state on mobile.
        // No timeout — auth iframe is same-origin via CF Worker proxy so Safari ITP no longer blocks it.
        // The listener must be attached before getRedirectResult(). That call waits on
        // the auth iframe and, when invoked inline, never returned to register
        // onAuthStateChanged. Arm it only after the first auth event yields.
        var _redirectWatchStarted = false;
        var _resolveRedirectGate;
        redirectResultPromise = new Promise(function (resolve) { _resolveRedirectGate = resolve; });
        function startRedirectWatch() {
            if (_redirectWatchStarted) return;
            _redirectWatchStarted = true;
            auth.getRedirectResult().then(async function(result) {
            redirectResultResolved = true;
            console.log('[Auth] getRedirectResult:', result ? (result.user ? result.user.uid : 'no user') : 'null');
            if (!result || !result.user) return null;
            const user = result.user;
            // Mark that we came from a redirect - prevent anonymous sign-in from overwriting
            sessionStorage.setItem('btc_redirect_auth', '1');
            const existingDoc = await db.collection('users').doc(user.uid).get();

            // Recover anonymous data from before redirect
            const anonUid = localStorage.getItem('btc_anon_uid');
            let anonData = null;
            try { anonData = JSON.parse(localStorage.getItem('btc_anon_data')); } catch(e) {}
            localStorage.removeItem('btc_anon_uid');
            localStorage.removeItem('btc_anon_data');

            var guestHold = false;
            if (!existingDoc.exists) {
                var _redirExtra = {};
                await db.collection('users').doc(user.uid).set(clientCreatePayload(_redirExtra));
                var _redirName = localStorage.getItem('btc_pending_username') || '';
                if (_redirName) {
                    try { await applyServerUsername(_redirName); }
                    catch (nameErr) { setTimeout(showNewAccountNamePrompt, 400); }
                } else {
                    setTimeout(showNewAccountNamePrompt, 400);
                }
                try { db.collection('stats').doc('global').set({ userCount: firebase.firestore.FieldValue.increment(1) }, { merge: true }).catch(function() {}); } catch(e) {}
                if (typeof attachReferral === 'function') attachReferral(user.uid);
            } else if (anonData) {
                const existData = existingDoc.data();
                // Anti-abuse: only merge anonymous data once per account
                // Anonymous data merge now handled minimally (points/visits are server-managed)
                if (!existData.mergedAnon && !existData.anonBadgesMerged) {
                    if (typeof tryLinkGuest === 'function') {
                        try { if (await tryLinkGuest() === 'mfa') guestHold = true; } catch (e) {}
                    }
                    // Anonymous badges live in localStorage. mergeAnonBadges
                    // recomputes from server counters and sets mergedAnon.
                    // The client cannot write that flag.
                    var _anonBadges = [];
                    try { _anonBadges = JSON.parse(localStorage.getItem('btc_badges') || '[]'); } catch(e) {}
                    try {
                        var _mergeAnonBadgesFn = firebase.functions().httpsCallable('mergeAnonBadges');
                        await _mergeAnonBadgesFn({ anonBadges: _anonBadges, anonUid: anonUid || '' });
                        console.log('[Auth] Merged anon progress into account');
                    } catch(e) {
                        if (_isMfaBlock(e)) window._pendingAnonBadges = _anonBadges;
                        else console.warn('[Auth] mergeAnonBadges failed (non-fatal):', e.message);
                    }
                }
            }

            if (!guestHold && typeof tryLinkGuest === 'function') {
                try { if (await tryLinkGuest() === 'mfa') guestHold = true; } catch (e) {}
            }
            // Clean up old anonymous doc once the merge is not waiting on 2FA.
            if (anonUid && anonUid !== user.uid && !guestHold) {
                try { await db.collection('users').doc(anonUid).delete(); } catch(e) {}
            }

            loadUser(user.uid);
            var _redirCache = null;
            try { _redirCache = JSON.parse(localStorage.getItem('btc_profile_cache') || 'null'); } catch (e) { _redirCache = null; }
            if (_redirCache && _redirCache.uid === user.uid && _redirCache.data && (_redirCache.data.totpEnabled || _redirCache.twoFa === true) && !totpVerifiedFor(user.uid)) {
                window._btcTotpHold = true;
                holdAuthDisplayForTotp(user.uid);
            } else if (!window._btcTotpHold) {
                updateAuthButton();
            }
            if (typeof hideUsernamePrompt === 'function') hideUsernamePrompt();
            showToast('You are signed in.');
            if (anonUid && anonUid !== user.uid) {
                setTimeout(function() {
                    if (typeof awardPoints === 'function') awardPoints(50, '\u2705 Saved your progress!', null, null, null, 'first_save');
                }, 1500);
            }
            return user;
        }).catch(function(e) {
            redirectResultResolved = true;
            // MFA required after redirect - already handled by direct catch above
            if (e.code === 'auth/multi-factor-auth-required') {
                console.log('[Auth] MFA required after redirect (race catch — skipping, direct catch handles it)');
                return null; // do NOT call _showMFASignInChallenge again
            }
            if ((e.code === 'auth/credential-already-in-use' || e.code === 'auth/email-already-in-use') && e.credential) {
                var fallbackAnon = localStorage.getItem('btc_anon_uid');
                auth.signInWithCredential(e.credential).then(function(signed) {
                    return _handleSignInResultGlobal(signed.user, fallbackAnon, null);
                }).catch(function(err) {
                    if (surfaceMfaRequired(err)) return;
                    console.log('Redirect link fallback failed:', err && err.code);
                });
                return null;
            }
            if (e.code !== 'auth/popup-closed-by-user') {
                console.log('Redirect result error:', e);
            }
            return null;
        }).then(function (redirectUser) {
            redirectResultResolved = true;
            _resolveRedirectGate(redirectUser || null);
            var stillReal = redirectUser || (auth.currentUser && !auth.currentUser.isAnonymous);
            if (!stillReal) {
                try { localStorage.setItem('btc_last_signed_in', '0'); } catch (eGone) {}
                if (window.btcAuthDisplay && window.btcAuthDisplay.hideSigningShell) {
                    try { window.btcAuthDisplay.hideSigningShell(); } catch (eHide) {}
                }
                try { updateAuthButton(); } catch (eBtn) {}
            }
        }, function () {
            redirectResultResolved = true;
            _resolveRedirectGate(null);
        });
        }

        // Wait for auth to fully resolve before doing anything
        // This prevents the race condition where anonymous user loads before Google auth restores
        let firstAuthEvent = true;
        let emailLinkHandled = auth.isSignInWithEmailLink(window.location.href);
        // Detect if we're returning from a social login redirect
        var _pwaAuthPending = localStorage.getItem('btc_pwa_auth_pending');
        var _pendingRedirect = !!localStorage.getItem('btc_anon_uid') || sessionStorage.getItem('btc_redirect_pending') === '1' || !!_pwaAuthPending;
        if (_pwaAuthPending) { localStorage.removeItem('btc_pwa_auth_pending'); console.log('[Auth] PWA auth pending detected'); }
        if (_pendingRedirect) console.log('[Auth] Detected pending redirect return');

        auth.onAuthStateChanged(user => {
            // A verified pass belongs to one uid. Sign-out, anonymous, and a
            // different account all drop it before any profile work.
            syncTotpVerified(user);
            // Optimistic paint is display-only. A different uid, null, or
            // signed-out clears that UI and the cache before any other work.
            reconcileOptimisticAuth(user, _pendingRedirect);
            // Admin chrome follows the claim of the account signed in now. Any
            // auth change drops it until settleAdminClaim() re-reads the token.
            if (!user || user.isAnonymous || user.uid !== window._adminClaimUid) {
                window._isAdminClaim = false;
                window._adminClaimSettle = null;
                window._adminClaimUid = (user && !user.isAnonymous) ? user.uid : null;
                if (typeof syncHomeAdminBtn === 'function') syncHomeAdminBtn();
            }
            if (user && !user.isAnonymous) settleAdminClaim();
            // getRedirectResult() waits on the auth iframe. Calling it before this
            // listener, or on every reload, stalled the signed-in home for seconds.
            // A returning real user has nothing to consume. Only a redirect return
            // (no user yet, anonymous, or the redirect flags) needs that call.
            if (!_redirectWatchStarted) {
                var _mayBeRedirect = _pendingRedirect || !user || user.isAnonymous;
                if (_mayBeRedirect) setTimeout(startRedirectWatch, 0);
                else {
                    _redirectWatchStarted = true;
                    redirectResultResolved = true;
                    _resolveRedirectGate(null);
                }
            }
            try { if (window.performance && performance.mark) performance.mark('btc-auth-ranking'); } catch (e) {}
            console.log('[Auth] onAuthStateChanged:', user ? (user.isAnonymous ? 'anon:' + user.uid : 'real:' + user.uid) : 'null', 'firstEvent:', firstAuthEvent, 'pendingRedirect:', _pendingRedirect);
            // Detect account switch: if a real user signs in and it's a different UID, clear old data
            if (user && !user.isAnonymous) {
                var prevUid = localStorage.getItem('btc_last_auth_uid');
                if (prevUid && prevUid !== user.uid) {
                    console.log('[Auth] Account switch detected:', prevUid, '->', user.uid, '- clearing localStorage');
                    clearAuthDisplay();
                    clearUserLocalStorage({ keepGuest: !!localStorage.getItem('btc_guest_link') });
                }
                localStorage.setItem('btc_last_auth_uid', user.uid);
                try { localStorage.setItem('btc_last_signed_in', '1'); } catch (eSign) {}
                if (typeof flushPendingDeviceRevokes === 'function') {
                    try { flushPendingDeviceRevokes(user); } catch (eFlushRevoke) {}
                }
                if (window.btcAuthDisplay && window.btcAuthDisplay.hideSigningShell) {
                    try { window.btcAuthDisplay.hideSigningShell(); } catch (eShell) {}
                }
                if (window.btcOnboardingQueue) {
                    try { window.btcOnboardingQueue.onSignedIn(); } catch (eQueue) {}
                }
                // Sync experienceMode from Firestore (cross-device continuity)
                if (typeof window.syncExperienceModeFromFirestore === 'function') {
                    window.syncExperienceModeFromFirestore();
                }
                if (typeof window.syncFavoriteAppsFromFirestore === 'function') {
                    window.syncFavoriteAppsFromFirestore();
                }
            }
            if (firstAuthEvent) {
                firstAuthEvent = false;
                // If email link sign-in is being handled, skip - handleEmailSignIn manages it
                if (emailLinkHandled) return;
                if (user && !user.isAnonymous) {
                    // Real user restored immediately
                    console.log('[Auth] Real user on first event:', user.uid);
                    sessionStorage.removeItem('btc_redirect_auth');
                    // Load from localStorage cache INSTANTLY, then refresh from Firestore in background
                    var _cachedProfile = null;
                    try {
                        var _cp = JSON.parse(localStorage.getItem('btc_profile_cache') || 'null');
                        // Any age. The next Firestore read refreshes it. A 24h cutoff
                        // used to block the signed-in home on a full user read.
                        if (_cp && _cp.uid === user.uid && _cp.data) _cachedProfile = _cp;
                    } catch(e) {}
                    var _cacheNeeds2fa = _cachedProfile && (_cachedProfile.twoFa === true || (_cachedProfile.data && _cachedProfile.data.totpEnabled));
                    if (_cacheNeeds2fa && !totpVerifiedFor(user.uid)) {
                        window._btcTotpHold = true;
                        holdAuthDisplayForTotp(user.uid);
                        loadUser(user.uid).catch(function(){});
                    } else if (_cachedProfile && !_cacheNeeds2fa && (_cachedProfile.twoFa === false || (_cachedProfile.data && _cachedProfile.data.totpEnabled === false))) {
                        // Auth confirmed this uid. Same cache render as the optimistic
                        // paint, now allowed to mark the profile live. rankingReady
                        // here is the existing profile cache, after auth matched this uid.
                        applyCachedProfileRender(user.uid, _cachedProfile, true);
                        // Stale-while-revalidate: Firestore refreshes the cache and does not block the paint above.
                        setTimeout(function() { loadUser(user.uid).catch(function(){}); }, 500);
                    } else {
                        loadUser(user.uid).catch(function(){});
                    }
                } else if (user && user.isAnonymous) {
                    if (!_pendingRedirect) clearAuthDisplay();
                    if (typeof stashGuestLink === 'function') stashGuestLink();
                    // If we're pending a redirect, DON'T load anon yet - wait longer for auth to resolve
                    if (_pendingRedirect) {
                        console.log('[Auth] Anon user but pending redirect - waiting 8s for real auth...');
                        // Give Firebase extra time to restore the redirect session
                        // (mobile redirects can be slow due to cross-origin ITP/partitioning)
                        var _redirectTimeout = setTimeout(function() {
                            // Check one more time if a real user appeared
                            if (auth.currentUser && !auth.currentUser.isAnonymous) {
                                console.log('[Auth] Real user appeared after wait:', auth.currentUser.uid);
                                loadUser(auth.currentUser.uid);
                            } else {
                                console.log('[Auth] No real user after 8s - loading anon');
                                _pendingRedirect = false;
                                clearAuthDisplay();
                                hydrateAnonymousUser(user.uid);
                            }
                            localStorage.removeItem('btc_anon_uid');
                            localStorage.removeItem('btc_anon_data');
                            localStorage.removeItem('btc_pwa_auth_pending');
                            sessionStorage.removeItem('btc_redirect_pending');
                        }, 8000);
                        // But if getRedirectResult resolves with a user, use that immediately
                        redirectResultPromise.then(function(redirectUser) {
                            if (redirectUser) { clearTimeout(_redirectTimeout); return; }
                        });
                    } else if (ignoreAnonymousOverwrite(user)) {
                        maybeRestoreRealSession();
                    } else {
                        hydrateAnonymousUser(user.uid);
                    }
                } else {
                    // null user - WAIT for getRedirectResult before signing in anonymously
                    // Otherwise we clobber the redirect auth state on mobile.
                    // A settled signed-out state drops the display snapshot immediately.
                    if (!_pendingRedirect) clearAuthDisplay();
                    if (redirectResultResolved && !_pendingRedirect) {
                        // Redirect already resolved (no redirect happened) - safe to go anonymous
                        startAnonymousSession();
                    } else {
                        // Wait for redirect result to resolve first, with extra timeout for mobile
                        var _nullUserTimeout = setTimeout(function() {
                            // After 10s if still no user, go anonymous
                            if (!auth.currentUser) {
                                console.log('[Auth] 10s timeout with no user - going anonymous');
                                localStorage.removeItem('btc_pwa_auth_pending');
                                localStorage.removeItem('btc_anon_uid');
                                localStorage.removeItem('btc_anon_data');
                                sessionStorage.removeItem('btc_redirect_pending');
                                _pendingRedirect = false;
                                clearAuthDisplay();
                                startAnonymousSession();
                            }
                        }, 10000);
                        redirectResultPromise.then(function(redirectUser) {
                            clearTimeout(_nullUserTimeout);
                            // If redirect gave us a real user, onAuthStateChanged already fired for them
                            if (!redirectUser && !auth.currentUser) {
                                _pendingRedirect = false;
                                clearAuthDisplay();
                                startAnonymousSession();
                            }
                        });
                    }
                }
                return;
            }
            // Subsequent auth changes (sign in, sign out, etc.)
            if (user) {
                if (currentUser && currentUser.uid === user.uid) {
                    updateAuthButton();
                    return;
                }
                if (user.isAnonymous) {
                    if (ignoreAnonymousOverwrite(user)) {
                        maybeRestoreRealSession();
                        return;
                    }
                    clearAuthDisplay();
                    if (typeof stashGuestLink === 'function') stashGuestLink();
                    hydrateAnonymousUser(user.uid);
                } else {
                    if (typeof markRealSignInStarted === 'function') markRealSignInStarted();
                    if (typeof clearPendingRealAuth === 'function') {
                        setTimeout(function () { if (auth && auth.currentUser && auth.currentUser.isAnonymous === false) clearPendingRealAuth(); }, 8000);
                    }
                    loadUser(user.uid);
                }
            } else {
                currentUser = null;
                if (!_pendingRedirect) clearAuthDisplay();
                // Only sign in anonymously if redirect has already resolved
                if (redirectResultResolved) {
                    startAnonymousSession();
                } else {
                    redirectResultPromise.then(function(redirectUser) {
                        if (!redirectUser && !auth.currentUser) {
                            _pendingRedirect = false;
                            clearAuthDisplay();
                            startAnonymousSession();
                        }
                    });
                }
            }
        });
    } catch(e) {
        console.error('Ranking init error:', e);
        // Show visible error for debugging
        setTimeout(function() { if (typeof showToast === 'function') showToast('⚠️ Init error: ' + (e.message || e)); }, 2000);
    }
}

// Handle email magic link return
async function handleEmailSignIn() {
    if (typeof markRealSignInStarted === 'function') markRealSignInStarted({ kind: 'emailLink' });
    // Save the full URL before any modifications - needed for signInWithEmailLink
    var _signInUrl = window.location.href;
    if (isAccountLinkHref(_signInUrl)) window._accountLinkHold = true;

    // Try to get email from: 1) URL param (works cross-device), 2) localStorage (same device), 3) prompt (last resort)
    let email = emailFromHref(_signInUrl) || null;
    // Check URL parameter first - this is embedded in the magic link
    if (!email) {
        var urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('signin_email')) {
            email = decodeURIComponent(urlParams.get('signin_email'));
        }
    }
    // Fallback to localStorage (same device/browser). emailForSignIn is the
    // key Firebase's own samples use; this app also stores btc_signin_email.
    if (!email) {
        email = localStorage.getItem('btc_signin_email') || localStorage.getItem('emailForSignIn');
    }
    // Last resort: show a friendly inline prompt (cross-device scenario)
    if (!email) {
        return new Promise(function(resolve) {
            var ov = document.createElement('div');
            ov.id = 'emailConfirmOverlay';
            ov.style.cssText = 'position:fixed;inset:0;z-index:2200010;background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;padding:20px;';
            ov.innerHTML = '<div style="background:var(--card-bg,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:28px;max-width:380px;width:100%;text-align:center;">' +
                '<div style="font-size:2rem;margin-bottom:12px;">📧</div>' +
                '<div style="font-size:1.1rem;font-weight:800;color:var(--heading,#fff);margin-bottom:8px;">Confirm Your Email</div>' +
                '<div style="font-size:0.85rem;color:var(--text-muted,#999);margin-bottom:20px;line-height:1.5;">It looks like you opened this link on a different device. Enter the email you used to sign up:</div>' +
                '<input id="crossDeviceEmail" type="email" placeholder="your@email.com" style="width:100%;padding:14px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:10px;color:var(--text,#fff);font-size:1rem;text-align:center;font-family:inherit;box-sizing:border-box;margin-bottom:12px;" autofocus>' +
                '<button id="crossDeviceSubmit" style="width:100%;padding:14px;background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;border:none;border-radius:12px;font-size:1rem;font-weight:700;cursor:pointer;font-family:inherit;">Sign In</button>' +
                '<div onclick="this.closest(\'#emailConfirmOverlay\').remove()" style="margin-top:12px;font-size:0.8rem;color:var(--text-faint,#666);cursor:pointer;">Cancel</div>' +
            '</div>';
            document.body.appendChild(ov);
            var inp = document.getElementById('crossDeviceEmail');
            var btn = document.getElementById('crossDeviceSubmit');
            function submit() {
                var val = inp.value.trim().toLowerCase();
                if (!val || !val.includes('@')) { if (typeof showToast === 'function') showToast('Please enter a valid email'); return; }
                ov.remove();
                email = val;
                resolve(finishEmailSignIn(email, _signInUrl));
            }
            btn.onclick = submit;
            inp.addEventListener('keydown', function(e) { if (e.key === 'Enter') submit(); });
            setTimeout(function() { inp.focus(); }, 100);
        });
    }
    return finishEmailSignIn(email, _signInUrl);
}

function planEmailLinkFailure(code, hasCredential) {
    if (code === 'auth/multi-factor-auth-required') return 'mfa';
    if ((code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') && hasCredential) return 'credential';
    if (code === 'auth/email-already-in-use' || code === 'auth/credential-already-in-use' || code === 'auth/provider-already-linked') return 'email-link';
    return 'throw';
}

function planEmailSignInFailure(code) {
    if (code === 'auth/multi-factor-auth-required') return 'mfa';
    if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') return 'resend';
    return 'toast';
}

function guestLinkShouldDrop(error) {
    return error === 'expired' || error === 'one_guest' || error === 'guest_too_old' || error === 'already_linked' || error === 'bad_nonce';
}

function shouldSkipInPlaceLink(flagEmail, email) {
    var flag = String(flagEmail || '').trim().toLowerCase();
    var current = String(email || '').trim().toLowerCase();
    return flag.length > 0 && flag === current;
}

function guestLinkIsMfaHold(message) {
    var msg = String(message || '');
    return msg.indexOf('Authenticator session required') !== -1 || msg.indexOf('phone verification') !== -1;
}

function queryValue(query, key) {
    var match = String(query || '').match(new RegExp('(?:^|[?&])' + key + '=([^&#]+)'));
    if (!match) return '';
    try { return decodeURIComponent(match[1]); } catch (e) { return match[1]; }
}

function isAccountLinkHref(href) {
    var text = String(href || '');
    if (queryValue(text, 'account_link') === '1') return true;
    var cont = queryValue(text, 'continueUrl');
    return !!cont && queryValue(cont, 'account_link') === '1';
}

function emailFromHref(href) {
    var text = String(href || '');
    var direct = queryValue(text, 'signin_email').trim().toLowerCase();
    if (direct) return direct;
    var cont = queryValue(text, 'continueUrl');
    if (!cont) return '';
    return queryValue(cont, 'signin_email').trim().toLowerCase();
}

function anonymousSignInBlocked(href, hold) {
    if (hold === true) return true;
    var text = String(href || '');
    if (isAccountLinkHref(text)) return true;
    if (queryValue(text, 'mode') === 'signIn' && queryValue(text, 'oobCode')) return true;
    var cont = queryValue(text, 'continueUrl');
    if (cont && queryValue(cont, 'mode') === 'signIn' && queryValue(cont, 'oobCode')) return true;
    return false;
}

function accountLinkCompletion(spec) {
    var src = spec || {};
    var intent = src.intent || null;
    var accountLink = src.accountLink === true;
    var user = src.user || null;
    var email = String(src.email || '').trim().toLowerCase();
    if (!intent && !accountLink) return 'ignore';
    if (intent && email && String(intent.email || '').trim().toLowerCase() !== email) {
        return accountLink ? 'mismatch' : 'stale';
    }
    if (!user) return 'need-session';
    if (user.isAnonymous) {
        if (intent && intent.uid && user.uid === intent.uid) return 'link';
        return 'need-session';
    }
    if (intent && intent.uid && user.uid !== intent.uid) return 'wrong-account';
    if (!intent && String(user.uid || '').indexOf('ln:') !== 0) return 'need-lightning';
    return 'link';
}

function accountLinkHoldMessage(decision) {
    if (decision === 'wrong-account') return 'This link adds an email to the account that asked for it. Sign in with Lightning on that account, then open the link again. We did not switch accounts.';
    if (decision === 'need-lightning') return 'Sign in with Lightning on this device, then open the link again. We did not add the email to a different account.';
    if (decision === 'mismatch') return 'That link does not match the email you asked to add. Send a new link from this account. We did not create a new account.';
    return "Open this link on the device where you're signed in, or sign in with Lightning first and then open the link again. We did not create a new account.";
}

function anonymousSignInBlockedNow() {
    var href = '';
    try { href = window.location.href; } catch (e) {}
    var hold = false;
    try { hold = window._accountLinkHold === true; } catch (e2) { hold = false; }
    if (anonymousSignInBlocked(href, hold)) return true;
    try {
        if (typeof auth !== 'undefined' && auth && typeof auth.isSignInWithEmailLink === 'function' && auth.isSignInWithEmailLink(href)) return true;
    } catch (e3) {}
    return false;
}

// A boot signInAnonymously() that was already in flight can finish after a
// real sign-in and replace that user with a guest. Compat 9.23.0 has no
// beforeAuthStateChanged, so auth-anon-guard.js (loaded with auth-boot)
// sets a real-sign-in flag, skips or ignores the guest result, and restores
// the real session if it was replaced. Prefer prevent over repair.
function shouldBlockAnonymousAuth(currentUser, incomingUser) {
    if (typeof window !== 'undefined' && window.shouldBlockAnonymousAuth && window.shouldBlockAnonymousAuth !== shouldBlockAnonymousAuth) {
        return window.shouldBlockAnonymousAuth(currentUser, incomingUser);
    }
    return !!(currentUser && currentUser.isAnonymous === false && incomingUser && incomingUser.isAnonymous);
}

// Do not redeclare installAnonymousOverwriteGuard: auth-anon-guard.js provides
// the 9.23-compat installer. A function declaration here would overwrite it.
if (typeof installAnonymousOverwriteGuard !== 'function') {
    installAnonymousOverwriteGuard = function (authObj) {
        if (!authObj || authObj._bqAnonOverwriteGuard) return;
        authObj._bqAnonOverwriteGuard = true;
        if (typeof authObj.beforeAuthStateChanged === 'function') {
            authObj.beforeAuthStateChanged(function (user) {
                if (shouldBlockAnonymousAuth(authObj.currentUser, user)) {
                    throw new Error('blocked-anonymous-overwrite');
                }
            });
        }
    };
}

function startAnonymousSession() {
    if (anonymousSignInBlockedNow()) return;
    if (typeof auth === 'undefined' || !auth) return;
    if (typeof shouldSkipAnonymousSignIn === 'function' && shouldSkipAnonymousSignIn(auth)) return;
    if (auth.currentUser && auth.currentUser.isAnonymous === false) return;
    if (auth.currentUser) return;
    auth.signInAnonymously().then(function () {}).catch(function (err) {
        if (err && (err.message === 'blocked-anonymous-overwrite' || err.code === 'bq/blocked-anonymous-overwrite')) return;
        console.warn('[Auth] anonymous sign-in', err && (err.message || err));
    });
}

function ignoreAnonymousOverwrite(user) {
    if (!user || !user.isAnonymous) return false;
    if (typeof realSignInStartedNow === 'function' && realSignInStartedNow(auth)) return true;
    if (typeof shouldBlockAnonymousAuth === 'function' && shouldBlockAnonymousAuth(auth && auth.currentUser, user)) return true;
    return false;
}

function maybeRestoreRealSession() {
    if (typeof restoreRealSession === 'function') return restoreRealSession(auth);
    return Promise.resolve();
}

// ACCOUNT_LINK_PLAN_START
function listSignInMethodLabels(user, profile) {
    var labels = [];
    var seen = {};
    function add(label) {
        if (!label || seen[label]) return;
        seen[label] = true;
        labels.push(label);
    }
    var map = {
        'password': 'Email',
        'google.com': 'Google',
        'twitter.com': 'Twitter/X',
        'github.com': 'GitHub',
        'facebook.com': 'Facebook',
        'phone': 'Phone'
    };
    var providers = (user && user.providerData) || [];
    var i;
    for (i = 0; i < providers.length; i++) {
        var pid = providers[i] && providers[i].providerId;
        if (!pid || pid === 'anonymous' || pid === 'custom') continue;
        add(map[pid] || pid);
    }
    var uid = String((user && user.uid) || '');
    var authMethod = profile && profile.authMethod;
    if (uid.indexOf('ln:') === 0 || authMethod === 'lightning') add('Lightning');
    if (user && user.isAnonymous && labels.length === 0) add('Guest');
    if (!labels.length) add('Guest');
    return labels;
}

function hasLinkedProvider(user) {
    var providers = (user && user.providerData) || [];
    var i;
    for (i = 0; i < providers.length; i++) {
        var pid = providers[i] && providers[i].providerId;
        if (pid && pid !== 'anonymous' && pid !== 'custom') return true;
    }
    return false;
}

function isLightningOnlyAccount(user, profile) {
    if (!user || user.isAnonymous) return false;
    var uid = String(user.uid || '');
    var authMethod = profile && profile.authMethod;
    if (uid.indexOf('ln:') !== 0 || authMethod !== 'lightning') return false;
    return !hasLinkedProvider(user);
}

function accountCanLinkSignIn(user, profile) {
    if (!user) return false;
    if (user.isAnonymous) return !hasLinkedProvider(user);
    return isLightningOnlyAccount(user, profile);
}

function linkedProviderIds(user) {
    var ids = [];
    var providers = (user && user.providerData) || [];
    var i;
    for (i = 0; i < providers.length; i++) {
        var pid = providers[i] && providers[i].providerId;
        if (pid && pid !== 'anonymous' && pid !== 'custom' && pid !== 'phone') ids.push(pid);
    }
    return ids;
}

function signOutWarningForAccount(user, profile) {
    if (!user) return null;
    if (user.isAnonymous) {
        if (hasLinkedProvider(user)) return null;
        return { kind: 'guest', message: "You'll lose this account unless you link a sign-in first." };
    }
    if (isLightningOnlyAccount(user, profile)) {
        return { kind: 'lightning', message: "To sign back in you'll need the same Lightning wallet. Link an email or Google first to make it easier." };
    }
    return null;
}

function accountLinkConflictMessage(code) {
    if (code === 'auth/provider-already-linked') return 'That sign-in is already on this account.';
    if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use' || code === 'auth/account-exists-with-different-credential') {
        return 'That sign-in already belongs to another account. Sign in there instead. We did not combine the two accounts. That sign-in belongs to another account; delete that account first if it\'s yours.';
    }
    return '';
}

function accountLinkEscape(value) {
    var text = String(value == null ? '' : value);
    if (typeof escapeHtml === 'function') return escapeHtml(text);
    return text.replace(/[&<>"']/g, function(ch) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
}

var ACCOUNT_LINK_MAX_AGE_MS = 60 * 60 * 1000;

function accountLinkIntentFresh(intent, now) {
    if (!intent || intent.kind !== 'email' || !intent.uid || !intent.email) return false;
    var at = Number(intent.at);
    var clock = Number(now);
    if (!isFinite(at) || !isFinite(clock)) return false;
    return clock >= at && (clock - at) <= ACCOUNT_LINK_MAX_AGE_MS;
}

function accountLinkTotpPending() {
    try {
        return !!(document.getElementById('totpSignInOverlay'));
    } catch (e) {
        return false;
    }
}

function accountLinkTotpHoldMessage() {
    return 'Finish the authenticator check before linking a sign-in.';
}

function renderSignInMethodsCard(user, profile) {
    var methods = listSignInMethodLabels(user, profile);
    var canLink = accountCanLinkSignIn(user, profile);
    var totpHold = accountLinkTotpPending();
    var html = '<div id="signInMethodsCard" style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;text-align:left;">';
    html += '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Sign-in methods</div>';
    html += '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:10px;line-height:1.45;">';
    if (canLink && user && user.isAnonymous) {
        html += 'This is a guest account on this browser. Link an email or Google so you can get back in.';
    } else if (canLink) {
        html += 'This account signs in with Lightning only. Link an email or Google so you can get back in without that wallet.';
    } else {
        html += 'Ways you can sign back in to this account.';
    }
    html += '</div>';
    html += '<div id="signInMethodList" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">';
    methods.forEach(function(label) {
        html += '<span style="padding:4px 10px;border-radius:999px;border:1px solid var(--border);color:var(--text);font-size:0.8rem;font-weight:700;">' + accountLinkEscape(label) + '</span>';
    });
    html += '</div>';
    if (canLink && totpHold) {
        html += '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.45;">' + accountLinkEscape(accountLinkTotpHoldMessage()) + '</div>';
    } else if (canLink) {
        if (methods.indexOf('Email') === -1) {
            html += '<div style="margin-bottom:10px;">' +
                '<div style="color:var(--text-muted);font-size:0.75rem;margin-bottom:6px;">Link email</div>' +
                '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">' +
                '<input id="accountLinkEmail" type="email" autocomplete="email" placeholder="you@example.com" maxlength="100" style="flex:1;min-width:140px;padding:10px 12px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:16px;font-family:inherit;outline:none;box-sizing:border-box;margin:0;text-align:left;">' +
                '<button type="button" onclick="sendAccountLinkEmail()" style="width:auto;padding:10px 14px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;font-size:0.85rem;">Link email</button>' +
                '</div>' +
                '<div id="accountLinkEmailStatus" style="font-size:0.75rem;color:var(--text-muted);margin-top:6px;"></div>' +
                '</div>';
        }
        if (methods.indexOf('Google') === -1) {
            html += '<div id="accountLinkGoogleWrap">' +
                '<div style="color:var(--text-muted);font-size:0.75rem;margin-bottom:6px;">Link Google</div>' +
                '<div id="accountGsiButtonHost" style="min-height:40px;"></div>' +
                '<button type="button" id="accountGoogleLinkFallback" onclick="linkGoogleFromAccount()" style="width:100%;padding:10px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;">Link Google</button>' +
                '</div>';
        }
    } else if (user && !user.isAnonymous) {
        if (totpHold) {
            html += '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.45;">' + accountLinkEscape(accountLinkTotpHoldMessage()) + '</div>';
        } else {
            var linkedIds = linkedProviderIds(user);
            var addable = [
                { id: 'password', label: 'Email' },
                { id: 'google.com', label: 'Google' },
                { id: 'twitter.com', label: 'X' },
                { id: 'github.com', label: 'GitHub' }
            ];
            html += '<div style="display:flex;flex-wrap:wrap;gap:8px;">';
            addable.forEach(function(item) {
                if (linkedIds.indexOf(item.id) !== -1) return;
                html += '<button type="button" onclick="linkFullAccountProvider(\'' + item.id + '\')" style="padding:8px 12px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.8rem;font-weight:700;cursor:pointer;font-family:inherit;">Add ' + accountLinkEscape(item.label) + '</button>';
            });
            if (linkedIds.length > 1) {
                linkedIds.forEach(function(pid) {
                    if (pid === 'phone') return;
                    var label = ({ 'password': 'Email', 'google.com': 'Google', 'twitter.com': 'X', 'github.com': 'GitHub', 'facebook.com': 'Facebook' })[pid] || pid;
                    html += '<button type="button" onclick="unlinkFullAccountProvider(\'' + pid + '\')" style="padding:8px 12px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.8rem;font-weight:700;cursor:pointer;font-family:inherit;">Remove ' + accountLinkEscape(label) + '</button>';
                });
            }
            html += '</div>';
        }
    }
    html += '</div>';
    return html;
}
// ACCOUNT_LINK_PLAN_END

function maskEmailAddress(email) {
    var value = String(email || '').trim();
    var at = value.indexOf('@');
    if (at < 1) return '';
    var local = value.slice(0, at);
    var domain = value.slice(at);
    var head = local.charAt(0);
    return head + '***' + domain;
}

function oauthOwnsEmail(user) {
    var ids = linkedProviderIds(user);
    var oauth = ids.indexOf('google.com') !== -1 || ids.indexOf('twitter.com') !== -1 || ids.indexOf('github.com') !== -1 || ids.indexOf('facebook.com') !== -1;
    return oauth && ids.indexOf('password') === -1;
}

function accountEmailAction(user) {
    if (!user || user.isAnonymous) return 'none';
    if (oauthOwnsEmail(user)) return 'provider';
    if (!user.email) return 'add';
    return 'change';
}

// Sats hold end time for the settings banner. The year is always shown so a
// hold that runs into next year does not read as already over.
function formatSatsHoldUntil(ms, locale) {
    return new Date(Number(ms) || 0).toLocaleString(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

async function syncAccountEmailFromAuth() {
    var user = auth && auth.currentUser;
    if (!user || user.isAnonymous || typeof firebase === 'undefined' || !firebase.functions) return null;
    var res = await firebase.functions().httpsCallable('syncEmailChange')({});
    var data = res && res.data ? res.data : {};
    if (data.hold === true) {
        var until = Number(data.holdUntil) || 0;
        if (until > Date.now()) window._satsHoldUntil = until;
    }
    if (data.notice && typeof showToast === 'function') showToast(data.notice, 8000);
    return data;
}

// Profile paint must not wait on this. The server still applies email-change holds.
function scheduleAccountEmailSync(uid) {
    if (!uid || !auth || !auth.currentUser || auth.currentUser.isAnonymous || auth.currentUser.uid !== uid) return;
    if (window._emailSyncUid === uid) return;
    window._emailSyncUid = uid;
    syncAccountEmailFromAuth().catch(function () {
        if (window._emailSyncUid === uid) window._emailSyncUid = null;
    });
}

var _profileTotpGen = 0;

// Starts totpStatus immediately. Callers paint first, then await the promise.
function watchProfileTotp(uid) {
    var gen = ++_profileTotpGen;
    var pending;
    try {
        pending = window._serverTotpAllows(uid);
    } catch (e) {
        pending = Promise.resolve(true);
    }
    var promise = Promise.resolve(pending).then(function (open) {
        return open !== false;
    }, function () {
        return true;
    });
    return {
        promise: promise,
        live: function () {
            if (gen !== _profileTotpGen) return false;
            var user = auth && auth.currentUser;
            return !!(user && !user.isAnonymous && user.uid === uid);
        }
    };
}

window.reauthForSensitiveAction = async function(purpose) {
    var user = auth && auth.currentUser;
    if (!user) {
        if (typeof showToast === 'function') showToast('Sign in again, then try this.');
        return false;
    }
    try {
        var token = await user.getIdTokenResult();
        var authTime = token && token.claims ? Number(token.claims.auth_time) : NaN;
        var age = Math.floor(Date.now() / 1000) - authTime;
        if (isFinite(age) && age >= 0 && age <= 300) return true;
    } catch (e) {}
    return window.showReauthStep(user, purpose);
};

window.showReauthStep = function(user, purpose) {
    return new Promise(function(resolve) {
        var existing = document.getElementById('reauthOverlay');
        if (existing) existing.remove();
        var overlay = document.createElement('div');
        overlay.id = 'reauthOverlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:2200010;background:rgba(0,0,0,0.92);display:flex;align-items:center;justify-content:center;padding:20px;';
        var ids = linkedProviderIds(user);
        var uid = String((user && user.uid) || '');
        var buttons = '';
        if (ids.indexOf('google.com') !== -1) buttons += '<button type="button" id="reauthGoogle" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Continue with Google</button>';
        if (ids.indexOf('twitter.com') !== -1) buttons += '<button type="button" id="reauthX" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Continue with X</button>';
        if (ids.indexOf('github.com') !== -1) buttons += '<button type="button" id="reauthGitHub" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Continue with GitHub</button>';
        if (ids.indexOf('facebook.com') !== -1) buttons += '<button type="button" id="reauthFacebook" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Continue with Facebook</button>';
        if (ids.indexOf('password') !== -1) {
            buttons += '<label for="reauthPassword" style="display:block;font-size:0.75rem;color:var(--text-faint);margin:8px 0 6px;">Password</label>';
            buttons += '<input id="reauthPassword" type="password" autocomplete="current-password" style="width:100%;padding:12px;margin-bottom:8px;box-sizing:border-box;border-radius:10px;border:1px solid var(--border);background:var(--input-bg);color:var(--text);font-family:inherit;">';
            buttons += '<button type="button" id="reauthPasswordBtn" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:none;background:var(--accent);color:#fff;font-weight:800;cursor:pointer;font-family:inherit;">Confirm password</button>';
        }
        if (!ids.length && user && user.email) {
            buttons += '<button type="button" id="reauthEmailLink" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Email me a sign-in link</button>';
        }
        if (uid.indexOf('nostr:') === 0) buttons += '<button type="button" id="reauthNostr" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Sign in with Nostr again</button>';
        if (uid.indexOf('ln:') === 0) buttons += '<button type="button" id="reauthLn" style="width:100%;margin-bottom:8px;padding:12px;border-radius:10px;border:1px solid var(--border);background:var(--card-bg);color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Sign in with Lightning again</button>';
        overlay.innerHTML = '<div id="reauthCard" style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border);border-radius:16px;padding:24px;max-width:420px;width:100%;">' +
            '<h2 style="margin:0 0 8px;color:var(--heading);font-size:1.1rem;">Confirm it is you</h2>' +
            '<p style="color:var(--text-muted);font-size:0.85rem;line-height:1.5;margin:0 0 16px;">Sign in again before ' + accountLinkEscape(purpose || 'this change') + '.</p>' +
            buttons +
            '<button type="button" id="reauthCancel" style="width:100%;padding:12px;border-radius:10px;border:1px solid var(--border);background:none;color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Cancel</button>' +
            '</div>';
        document.body.appendChild(overlay);
        function finish(ok) {
            var node = document.getElementById('reauthOverlay');
            if (node) node.remove();
            resolve(!!ok);
        }
        document.getElementById('reauthCancel').onclick = function() { finish(false); };
        overlay.onclick = function(e) { if (e.target === overlay) finish(false); };
        async function popup(provider) {
            try {
                await user.reauthenticateWithPopup(provider);
                finish(true);
            } catch (err) {
                if (typeof showToast === 'function') showToast('Sign in again, then try this.');
                finish(false);
            }
        }
        var googleBtn = document.getElementById('reauthGoogle');
        if (googleBtn) googleBtn.onclick = function() { popup(new firebase.auth.GoogleAuthProvider()); };
        var xBtn = document.getElementById('reauthX');
        if (xBtn) xBtn.onclick = function() { popup(new firebase.auth.TwitterAuthProvider()); };
        var ghBtn = document.getElementById('reauthGitHub');
        if (ghBtn) ghBtn.onclick = function() { popup(new firebase.auth.GithubAuthProvider()); };
        var fbBtn = document.getElementById('reauthFacebook');
        if (fbBtn) fbBtn.onclick = function() { popup(new firebase.auth.FacebookAuthProvider()); };
        var pwBtn = document.getElementById('reauthPasswordBtn');
        if (pwBtn) pwBtn.onclick = async function() {
            var password = (document.getElementById('reauthPassword').value || '');
            try {
                var cred = firebase.auth.EmailAuthProvider.credential(user.email, password);
                await user.reauthenticateWithCredential(cred);
                finish(true);
            } catch (err) {
                if (typeof showToast === 'function') showToast('Sign in again, then try this.');
            }
        };
        var linkBtn = document.getElementById('reauthEmailLink');
        if (linkBtn) linkBtn.onclick = async function() {
            try {
                sessionStorage.setItem('btc_reauth_email', user.email || '');
                await auth.sendSignInLinkToEmail(user.email, {
                    url: window.location.origin + window.location.pathname + '?reauth=1',
                    handleCodeInApp: true
                });
                if (typeof showToast === 'function') showToast('Check your email, then come back to finish.');
            } catch (err) {
                if (typeof showToast === 'function') showToast('Sign in again, then try this.');
            }
        };
        var nostrBtn = document.getElementById('reauthNostr');
        if (nostrBtn) nostrBtn.onclick = async function() {
            try {
                if (typeof nostrSignInWithExtension === 'function') await nostrSignInWithExtension();
                finish(true);
            } catch (err) { finish(false); }
        };
        var lnBtn = document.getElementById('reauthLn');
        if (lnBtn) lnBtn.onclick = async function() {
            try {
                var startLightning = window['signInWithLightning'];
                var ok = false;
                if (typeof startLightning === 'function') ok = await startLightning();
                finish(!!ok);
            } catch (err) { finish(false); }
        };
    });
};

async function freshProviderStep(action) {
    var payload = { action: action };
    if (typeof mfaNeedsFreshCode === 'function' && mfaNeedsFreshCode() && typeof window._showFreshStepUp === 'function') {
        var proof = await window._showFreshStepUp(action);
        if (!proof) return null;
        payload.freshProofId = proof;
    }
    await firebase.functions().httpsCallable('confirmAccountLink')(payload);
    return true;
}

function providerForId(pid) {
    if (pid === 'google.com') return new firebase.auth.GoogleAuthProvider();
    if (pid === 'twitter.com') return new firebase.auth.TwitterAuthProvider();
    if (pid === 'github.com') return new firebase.auth.GithubAuthProvider();
    if (pid === 'facebook.com') return new firebase.auth.FacebookAuthProvider();
    return null;
}

window.linkFullAccountProvider = async function(pid) {
    if (accountLinkTotpPending()) {
        if (typeof showToast === 'function') showToast(accountLinkTotpHoldMessage());
        return;
    }
    var user = auth && auth.currentUser;
    if (!user || user.isAnonymous) return;
    if (pid === 'password') {
        var email = window.prompt('Email to link');
        if (!email) return;
        var ready = await window.reauthForSensitiveAction('linking email');
        if (!ready) return;
        var proof = await freshProviderStep('linkProvider');
        if (!proof) return;
        try {
            var preparePayload = {};
            preparePayload.email = String(email).trim();
            await firebase.functions().httpsCallable('prepareEmailChange')(preparePayload);
            writeAccountLinkIntent(user, email);
            var sentLink = await sendMagicLink(String(email).trim(), { accountLink: true });
            if (!sentLink) throw new Error('send');
            if (typeof showToast === 'function') showToast('Check that email for a link to add it to this account.');
        } catch (err) {
            var conflict = accountLinkConflictMessage(err && err.code);
            if (typeof showToast === 'function') showToast(conflict || 'Could not link that email.');
        }
        return;
    }
    var provider = providerForId(pid);
    if (!provider) return;
    var readyPop = await window.reauthForSensitiveAction('linking a sign-in');
    if (!readyPop) return;
    var proofPop = await freshProviderStep('linkProvider');
    if (!proofPop) return;
    try {
        await user.linkWithPopup(provider);
        try { await syncAccountEmailFromAuth(); } catch (e) {}
        if (typeof showToast === 'function') showToast('Sign-in linked.');
        if (typeof refreshAccountSignInCard === 'function') refreshAccountSignInCard();
    } catch (err) {
        var msg = accountLinkConflictMessage(err && err.code);
        if (typeof showToast === 'function') showToast(msg || 'Could not link that sign-in.');
    }
};

window.unlinkFullAccountProvider = async function(pid) {
    if (accountLinkTotpPending()) {
        if (typeof showToast === 'function') showToast(accountLinkTotpHoldMessage());
        return;
    }
    var user = auth && auth.currentUser;
    if (!user) return;
    var ids = linkedProviderIds(user);
    if (ids.length < 2) {
        if (typeof showToast === 'function') showToast('Keep at least one sign-in on this account.');
        return;
    }
    var ready = await window.reauthForSensitiveAction('removing a sign-in');
    if (!ready) return;
    var proof = await freshProviderStep('unlinkProvider');
    if (!proof) return;
    try {
        await user.unlink(pid);
        try { await syncAccountEmailFromAuth(); } catch (e) {}
        if (typeof showToast === 'function') showToast('Sign-in removed.');
        if (typeof refreshAccountSignInCard === 'function') refreshAccountSignInCard();
    } catch (err) {
        if (typeof showToast === 'function') showToast('Could not remove that sign-in.');
    }
};

window.showChangeEmailModal = function() {
    var user = auth && auth.currentUser;
    if (!user || user.isAnonymous) return;
    var mode = accountEmailAction(user);
    if (mode === 'provider') {
        if (typeof showToast === 'function') showToast('That email belongs to your linked sign-in. Use Sign-in methods.');
        return;
    }
    var existing = document.getElementById('changeEmailModal');
    if (existing) existing.remove();
    var overlay = document.createElement('div');
    overlay.id = 'changeEmailModal';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2200010;background:rgba(0,0,0,0.92);display:flex;align-items:center;justify-content:center;padding:20px;';
    var title = mode === 'add' ? 'Add email' : 'Change email';
    var blurb = mode === 'add'
        ? 'We email you a link. Open it while this account is signed in. The email is added to this account and does not open a new one.'
        : 'We email the new address to confirm it, and the previous address gets a link to revert the change.';
    overlay.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border);border-radius:16px;padding:24px;max-width:420px;width:100%;">' +
        '<h2 style="margin:0 0 8px;color:var(--heading);font-size:1.1rem;">' + title + '</h2>' +
        '<p style="color:var(--text-muted);font-size:0.85rem;line-height:1.5;margin:0 0 12px;">' + blurb + '</p>' +
        '<input id="changeEmailInput" type="email" autocomplete="email" placeholder="name@example.com" style="width:100%;padding:12px;box-sizing:border-box;border-radius:10px;border:1px solid var(--border);background:var(--input-bg);color:var(--text);font-family:inherit;margin-bottom:12px;">' +
        '<div id="changeEmailStatus" style="color:var(--text-muted);font-size:0.8rem;line-height:1.4;margin:-4px 0 12px;"></div>' +
        '<div style="display:flex;gap:8px;">' +
        '<button type="button" onclick="document.getElementById(\'changeEmailModal\').remove()" style="flex:1;padding:12px;border-radius:10px;border:1px solid var(--border);background:none;color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;">Cancel</button>' +
        '<button type="button" id="changeEmailSubmit" onclick="submitEmailChange()" style="flex:1;padding:12px;border-radius:10px;border:none;background:var(--accent);color:#fff;font-weight:800;cursor:pointer;font-family:inherit;">Send link</button>' +
        '</div></div>';
    document.body.appendChild(overlay);
};

window.submitEmailChange = async function() {
    var input = document.getElementById('changeEmailInput');
    var email = input ? String(input.value || '').trim() : '';
    if (!email) return;
    var btn = document.getElementById('changeEmailSubmit');
    var status = document.getElementById('changeEmailStatus');
    if (btn) btn.disabled = true;
    var user = auth && auth.currentUser;
    if (user && accountEmailAction(user) === 'add') {
        var added = await requestAccountEmailLink(email, status);
        if (!added && btn) btn.disabled = false;
        if (added) {
            var modal = document.getElementById('changeEmailModal');
            if (modal) modal.remove();
        }
        return;
    }
    try {
        var ready = await window.reauthForSensitiveAction('changing your email');
        if (!ready) { if (btn) btn.disabled = false; return; }
        var payload = { email: email };
        if (typeof mfaNeedsFreshCode === 'function' && mfaNeedsFreshCode()) {
            var proof = await window._showFreshStepUp('changeEmail');
            if (!proof) { if (btn) btn.disabled = false; return; }
            payload.freshProofId = proof;
        }
        await firebase.functions().httpsCallable('prepareEmailChange')(payload);
        await auth.currentUser.verifyBeforeUpdateEmail(email, {
            url: window.location.origin + window.location.pathname + '?emailChange=1',
            handleCodeInApp: true
        });
        var changed = document.getElementById('changeEmailModal');
        if (changed) changed.remove();
        if (typeof showToast === 'function') showToast('Check both email addresses. The new one gets a confirm link, and the old one gets a revert link.');
    } catch (err) {
        var code = err && err.code;
        var friendly = "That email can't be used.";
        if (code === 'auth/email-already-in-use' || code === 'functions/already-exists') {
            if (typeof showToast === 'function') showToast(friendly);
        } else if (code === 'functions/resource-exhausted' || code === 'resource-exhausted') {
            if (typeof showToast === 'function') showToast('Too many attempts. Try again later.');
        } else if (code === 'functions/invalid-argument' || code === 'invalid-argument') {
            if (typeof showToast === 'function') showToast(friendly);
        } else if (typeof showToast === 'function') {
            showToast((err && err.message) || friendly);
        }
        if (btn) btn.disabled = false;
    }
};

var ACCOUNT_LINK_STORAGE_KEY = 'btc_account_link';

function readAccountLinkIntent() {
    try {
        var raw = localStorage.getItem(ACCOUNT_LINK_STORAGE_KEY);
        if (!raw) return null;
        var parsed = JSON.parse(raw);
        if (!accountLinkIntentFresh(parsed, Date.now())) {
            clearAccountLinkIntent();
            return null;
        }
        return parsed;
    } catch (e) {
        clearAccountLinkIntent();
        return null;
    }
}

function writeAccountLinkIntent(user, email) {
    localStorage.setItem(ACCOUNT_LINK_STORAGE_KEY, JSON.stringify({
        kind: 'email',
        uid: user.uid,
        email: String(email || '').trim().toLowerCase(),
        at: Date.now()
    }));
}

function clearAccountLinkIntent() {
    try { localStorage.removeItem(ACCOUNT_LINK_STORAGE_KEY); } catch (e) {}
}

function refreshAccountSignInCard() {
    if (typeof updateAuthButton === 'function') updateAuthButton();
    if (typeof updateGuestPointsBanner === 'function') updateGuestPointsBanner();
    var open = document.getElementById('signInMethodsCard') || (document.getElementById('usernameModal') && document.getElementById('usernameModal').classList.contains('open'));
    if (open && typeof showSettingsPage === 'function') {
        try { showSettingsPage('account'); } catch (e) {}
    }
    setTimeout(function() {
        var card = document.getElementById('signInMethodsCard');
        if (card && card.scrollIntoView) {
            try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (err) { card.scrollIntoView(true); }
        }
    }, 120);
}

async function waitForAccountLinkUser(uid) {
    if (auth && auth.currentUser && auth.currentUser.uid === uid) return auth.currentUser;
    await new Promise(function(resolve) {
        var done = false;
        var unsub = function() {};
        try {
            unsub = auth.onAuthStateChanged(function(user) {
                if (done) return;
                if (user && user.uid === uid) {
                    done = true;
                    try { unsub(); } catch (e) {}
                    resolve();
                }
            });
        } catch (e) {}
        setTimeout(function() {
            if (done) return;
            done = true;
            try { unsub(); } catch (e2) {}
            resolve();
        }, 8000);
    });
    return (auth && auth.currentUser && auth.currentUser.uid === uid) ? auth.currentUser : null;
}

function presentAccountLinkHold(decision) {
    window._accountLinkHold = true;
    window._accountLinkHoldDecision = decision || 'need-session';
    var existing = document.getElementById('accountLinkHold');
    if (existing) existing.remove();
    var overlay = document.createElement('div');
    overlay.id = 'accountLinkHold';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2200010;background:rgba(0,0,0,0.92);display:flex;align-items:center;justify-content:center;padding:20px;';
    var message = accountLinkHoldMessage(decision);
    overlay.innerHTML = '<div role="dialog" aria-modal="true" style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border);border-radius:16px;padding:24px;max-width:420px;width:100%;text-align:center;">' +
        '<div style="font-size:2rem;margin-bottom:8px;">📧</div>' +
        '<div style="color:var(--heading,#fff);font-weight:800;font-size:1.05rem;margin-bottom:8px;">Finish adding your email</div>' +
        '<div style="color:var(--text,#fff);font-size:0.9rem;line-height:1.5;margin-bottom:16px;">' + accountLinkEscape(message) + '</div>' +
        '<button type="button" onclick="signInWithLightningThenEmailLink()" style="width:100%;padding:12px;background:var(--accent,#f7931a);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:8px;">Sign in with Lightning</button>' +
        '<button type="button" onclick="document.getElementById(\'accountLinkHold\').remove()" style="width:100%;padding:10px;background:none;border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-weight:700;cursor:pointer;font-family:inherit;">Close</button>' +
        '</div>';
    document.body.appendChild(overlay);
}

async function maybeCompleteAccountEmailLink() {
    var href = '';
    try { href = window.location.href; } catch (e) { return; }
    var accountLink = isAccountLinkHref(href);
    var signInLink = false;
    try { signInLink = !!(auth && auth.isSignInWithEmailLink && auth.isSignInWithEmailLink(href)); } catch (e2) { signInLink = false; }
    if (!accountLink && !signInLink) return;
    var email = emailFromHref(href);
    if (!email) {
        try { email = localStorage.getItem('btc_signin_email') || localStorage.getItem('emailForSignIn') || ''; } catch (e3) { email = ''; }
    }
    if (!email) {
        if (accountLink) presentAccountLinkHold('need-session');
        return;
    }
    await finishAccountEmailLink(email, href);
}

window.signInWithLightningThenEmailLink = async function() {
    var hold = document.getElementById('accountLinkHold');
    if (hold) hold.remove();
    var ok = false;
    try {
        if (typeof window.signInWithLightning === 'function') ok = await window.signInWithLightning();
    } catch (e) { ok = false; }
    if (ok) return;
    if (window._accountLinkHold === true && isAccountLinkHref(window.location.href)) presentAccountLinkHold(window._accountLinkHoldDecision || 'need-session');
};

async function finishAccountEmailLink(email, signInUrl) {
    var intent = readAccountLinkIntent();
    var accountLink = isAccountLinkHref(signInUrl);
    if (accountLink) window._accountLinkHold = true;
    var userNow = (auth && auth.currentUser) ? auth.currentUser : null;
    if (intent && intent.uid && (!userNow || userNow.uid !== intent.uid)) {
        userNow = await waitForAccountLinkUser(intent.uid);
    }
    var linkSpec = { intent: intent, accountLink: accountLink };
    linkSpec.user = userNow ? { uid: userNow.uid, isAnonymous: !!userNow.isAnonymous } : null;
    linkSpec.email = email;
    var decision = accountLinkCompletion(linkSpec);
    if (decision === 'ignore') return false;
    if (decision === 'stale') {
        clearAccountLinkIntent();
        return false;
    }
    if (decision !== 'link') {
        if (decision === 'mismatch') clearAccountLinkIntent();
        presentAccountLinkHold(decision);
        if (userNow && !userNow.isAnonymous && typeof loadUser === 'function') loadUser(userNow.uid);
        return true;
    }
    if (accountLinkTotpPending()) {
        if (typeof showToast === 'function') showToast(accountLinkTotpHoldMessage());
        return true;
    }
    var user = userNow;
    if (!user) {
        presentAccountLinkHold('need-session');
        return true;
    }
    var linkedUid = user.uid;
    var wasGuest = !!user.isAnonymous;
    if (!wasGuest && !(intent && intent.uid === user.uid)) {
        var preparePayload = {};
        preparePayload.email = email;
        if (typeof mfaNeedsFreshCode === 'function' && mfaNeedsFreshCode() && typeof window._showFreshStepUp === 'function') {
            var prepareProof = await window._showFreshStepUp('changeEmail');
            if (!prepareProof) {
                presentAccountLinkHold('need-session');
                return true;
            }
            preparePayload.freshProofId = prepareProof;
        }
        try {
            await firebase.functions().httpsCallable('prepareEmailChange')(preparePayload);
        } catch (prepErr) {
            var prepCode = prepErr && prepErr.code;
            if (prepCode === 'functions/failed-precondition' || prepCode === 'failed-precondition') {
                presentAccountLinkHold('need-session');
            } else if (typeof showToast === 'function') {
                showToast(prepCode === 'functions/resource-exhausted' ? 'Too many attempts. Try again later.' : "That email can't be used.");
            }
            return true;
        }
    }
    try {
        var emailCred = firebase.auth.EmailAuthProvider.credentialWithLink(email, signInUrl);
        await user.linkWithCredential(emailCred);
    } catch (linkErr) {
        var code = linkErr && linkErr.code;
        if (code === 'auth/multi-factor-auth-required') {
            surfaceMfaRequired(linkErr);
            return true;
        }
        var conflict = accountLinkConflictMessage(code);
        if (conflict) {
            clearAccountLinkIntent();
            window._accountLinkHold = false;
            if (typeof showToast === 'function') showToast(conflict);
            window.history.replaceState(null, '', window.location.pathname + window.location.hash);
            return true;
        }
        if (typeof showToast === 'function') {
            if (code === 'auth/invalid-action-code' || code === 'auth/expired-action-code') {
                showToast('That link expired. Send a new one from the Sign-in methods card.');
            } else {
                showToast('Could not link that email. You are still on this account.');
            }
        }
        return true;
    }
    if (!auth.currentUser || auth.currentUser.uid !== linkedUid) {
        if (typeof showToast === 'function') showToast(accountLinkConflictMessage('auth/credential-already-in-use'));
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
        return true;
    }
    clearAccountLinkIntent();
    window._accountLinkHold = false;
    try { localStorage.removeItem('btc_signin_email'); } catch (e1) {}
    try { localStorage.removeItem('emailForSignIn'); } catch (eFor) {}
    try { localStorage.removeItem('btc_guest_link'); } catch (e2) {}
    window.history.replaceState(null, '', window.location.pathname + window.location.hash);
    var holdEl = document.getElementById('accountLinkHold');
    if (holdEl) holdEl.remove();
    if (wasGuest && typeof _handleSignInResultGlobal === 'function') {
        await _handleSignInResultGlobal(auth.currentUser, null, null);
    }
    var synced = null;
    try { synced = await syncAccountEmailFromAuth(); } catch (syncErr) { synced = null; }
    if (synced && synced.conflict) {
        if (typeof showToast === 'function') showToast(accountLinkConflictMessage('auth/email-already-in-use'));
        try { if (auth.currentUser && auth.currentUser.reload) await auth.currentUser.reload(); } catch (reloadErr) {}
        if (typeof loadUser === 'function') loadUser(linkedUid);
        refreshAccountSignInCard();
        return true;
    }
    if (!wasGuest && typeof loadUser === 'function') loadUser(linkedUid);
    if (typeof showToast === 'function') showToast('Email linked. You can use it to sign in next time.');
    refreshAccountSignInCard();
    return true;
}

async function linkGoogleOntoCurrentAccount(idToken) {
    if (accountLinkTotpPending()) {
        if (typeof showToast === 'function') showToast(accountLinkTotpHoldMessage());
        return;
    }
    var user = auth && auth.currentUser;
    var profile = (typeof currentUser !== 'undefined') ? currentUser : null;
    if (!user || !accountCanLinkSignIn(user, profile)) {
        if (typeof showToast === 'function') showToast('This account already has a sign-in method.');
        return;
    }
    var credential = firebase.auth.GoogleAuthProvider.credential(idToken);
    var linkedUid = user.uid;
    var wasGuest = !!user.isAnonymous;
    try {
        await user.linkWithCredential(credential);
    } catch (linkErr) {
        var code = linkErr && linkErr.code;
        if (code === 'auth/multi-factor-auth-required') throw linkErr;
        var conflict = accountLinkConflictMessage(code);
        if (conflict) {
            if (typeof showToast === 'function') showToast(conflict);
            return;
        }
        if (typeof showToast === 'function') showToast('Could not link Google. You are still on this account.');
        return;
    }
    if (!auth.currentUser || auth.currentUser.uid !== linkedUid) {
        if (typeof showToast === 'function') showToast(accountLinkConflictMessage('auth/credential-already-in-use'));
        return;
    }
    try { localStorage.removeItem('btc_guest_link'); } catch (e1) {}
    if (typeof clearGoogleOneTapChrome === 'function') clearGoogleOneTapChrome();
    if (wasGuest && typeof _handleSignInResultGlobal === 'function') {
        await _handleSignInResultGlobal(auth.currentUser, null, null);
    }
    if (typeof showToast === 'function') showToast('Google linked. You can use it to sign in next time.');
    refreshAccountSignInCard();
}

function surfaceMfaRequired(err) {
    if (!err || err.code !== 'auth/multi-factor-auth-required') return false;
    try {
        var em = document.getElementById('emailInput');
        if (em && em.value) window._mfaRecoveryEmail = em.value.trim();
    } catch (e) {}
    if (typeof window._showMFASignInChallenge === 'function') {
        window._showMFASignInChallenge(err.resolver);
    } else if (typeof showToast === 'function') {
        showToast('Two-factor authentication required. Please refresh and try again.');
    }
    return true;
}

async function finishEmailSignIn(email, _signInUrl) {
    if (typeof markRealSignInStarted === 'function') markRealSignInStarted({ kind: 'emailLink', email: email, link: _signInUrl });
    if (email) window._mfaRecoveryEmail = email;
    if (!email) {
        showToast('⚠️ Could not determine your email. Please sign in again from the app.');
        return;
    }
    if (await finishAccountEmailLink(email, _signInUrl)) return;

    try {
        // Save anonymous user info BEFORE sign-in changes auth state
        const anonUser = auth.currentUser;
        let anonUid = null;
        let anonData = null;
        if (anonUser && anonUser.isAnonymous) {
            anonUid = anonUser.uid;
            console.log('[Email Sign-In] Anon user found:', anonUid);
            try {
                const anonDoc = await db.collection('users').doc(anonUid).get();
                if (anonDoc.exists) anonData = anonDoc.data();
                console.log('[Email Sign-In] Anon data loaded:', !!anonData);
            } catch(e) {
                console.log('[Email Sign-In] Anon data load failed (non-fatal):', e.code);
            }
        }

        // Upgrade the guest in place when this email is new. Merge is the fallback.
        // A previous resend means this code must not be spent on linkWithCredential.
        console.log('[Email Sign-In] Starting sign-in');
        var resultUser = null;
        var skipInPlaceLink = false;
        try {
            skipInPlaceLink = shouldSkipInPlaceLink(localStorage.getItem('btc_skip_email_link'), email);
        } catch (flagRead) {}
        if (!skipInPlaceLink && anonUser && anonUser.isAnonymous && firebase.auth.EmailAuthProvider && typeof anonUser.linkWithCredential === 'function') {
            try {
                var emailCred = firebase.auth.EmailAuthProvider.credentialWithLink(email, _signInUrl);
                var linkedEmail = await anonUser.linkWithCredential(emailCred);
                try { localStorage.removeItem('btc_guest_link'); } catch (e1) {}
                resultUser = linkedEmail.user;
            } catch (linkErr) {
                var linkCode = linkErr && linkErr.code;
                var linkPlan = planEmailLinkFailure(linkCode, !!(linkErr && linkErr.credential));
                if (linkPlan === 'mfa') throw linkErr;
                if (linkPlan === 'credential') {
                    var signedEmail = await auth.signInWithCredential(linkErr.credential);
                    resultUser = signedEmail.user;
                } else if (linkPlan === 'throw') {
                    throw linkErr;
                }
            }
        }
        if (!resultUser) {
            try {
                const result = await auth.signInWithEmailLink(email, _signInUrl);
                resultUser = result.user;
                try { localStorage.removeItem('btc_skip_email_link'); } catch (clearFlag) {}
            } catch (signErr) {
                var signPlan = planEmailSignInFailure(signErr && signErr.code);
                if (signPlan === 'mfa') throw signErr;
                if (signPlan === 'resend') {
                    try { localStorage.setItem('btc_skip_email_link', String(email || '').trim().toLowerCase()); } catch (flagErr) {}
                    var resent = false;
                    try { resent = await sendMagicLink(email); } catch (sendErr) { resent = false; }
                    var consumed = new Error(resent
                        ? 'That sign-in link was already used. We emailed you a fresh link.'
                        : 'That sign-in link was already used. Request a new one from the sign-in screen.');
                    consumed.code = 'auth/link-consumed';
                    throw consumed;
                }
                throw signErr;
            }
        }
        if (resultUser) {
            try { localStorage.removeItem('btc_skip_email_link'); } catch (clearFlag) {}
        }
        console.log('[Email Sign-In] Sign-in result:', resultUser ? resultUser.uid : 'no user');
        localStorage.removeItem('btc_signin_email');

        // Check if this email user already has data
        const emailUid = resultUser.uid;

        // Wait for auth state to fully stabilize and db to get fresh token
        console.log('[Email Sign-In] Waiting for auth token propagation...');
        for (var _retry = 0; _retry < 5; _retry++) {
            await new Promise(r => setTimeout(r, 200));
            try {
                var _testDoc = await db.collection('users').doc(emailUid).get();
                console.log('[Email Sign-In] Firestore auth ready after', (_retry + 1) * 200, 'ms');
                break;
            } catch(_testErr) {
                if (_testErr.code === 'permission-denied') {
                    console.log('[Email Sign-In] Permission denied on retry ' + (_retry + 1) + ', waiting for token propagation...');
                    continue;
                }
                throw _testErr;
            }
        }
        console.log('[Email Sign-In] Fetching existing user doc:', emailUid);
        const existingDoc = await db.collection('users').doc(emailUid).get();
        console.log('[Email Sign-In] Existing doc exists:', existingDoc.exists);

        const pendingUsername = localStorage.getItem('btc_pending_username');
        const pendingLnAddress = localStorage.getItem('btc_pending_ln_address') || '';
        const pendingFaction  = localStorage.getItem('btc_pending_faction')    || '';
        const pendingCountry  = localStorage.getItem('btc_pending_country')    || '';
        if (!existingDoc.exists) {
            var extra = {
                tosVersion: TOS_CURRENT_VERSION,
                tosAcceptedAt: firebase.firestore.FieldValue.serverTimestamp()
            };
            var _emailLn = normalizeClientLn(pendingLnAddress);
            if (clientLnValid(_emailLn)) { extra.lightning = _emailLn; extra.lightningAddress = _emailLn; }
            if (pendingCountry) extra.country = pendingCountry;
            var _emailSrc = localStorage.getItem('btc_signup_source');
            if (_emailSrc) extra.signupSource = _emailSrc;
            await db.collection('users').doc(emailUid).set(clientCreatePayload(extra));
            if (pendingFaction) {
                try { await flushSignupFaction(pendingFaction); } catch (e) {}
            }
            try { db.collection('stats').doc('global').set({ userCount: firebase.firestore.FieldValue.increment(1) }, { merge: true }).catch(function() {}); } catch(e) {}
            if (typeof attachReferral === 'function') attachReferral(emailUid);
        }
        var guestHold = false;
        if (typeof tryLinkGuest === 'function') {
            try { if (await tryLinkGuest() === 'mfa') guestHold = true; } catch (e) {}
        }

        // Keep the guest profile when the merge is waiting on the 2FA gate.
        if (anonUid && anonUid !== emailUid && !guestHold) {
            try { await db.collection('users').doc(anonUid).delete(); } catch(e) {}
        }

        // New email-link accounts (and existing docs with no name) must get
        // the username step. Wait until after tryLinkGuest, then read the
        // merged account from the server — never the guest's in-memory
        // profile. showUsernamePrompt opens Settings for a signed-in user,
        // so use showNewAccountNamePrompt. The prompt re-checks the server
        // name again before it opens (and after Terms / the age step).
        var existingName = '';
        try {
            var afterLink = await db.collection('users').doc(emailUid).get();
            if (afterLink && afterLink.exists && afterLink.data()) existingName = afterLink.data().username || '';
        } catch (eName) {}
        if (!String(existingName).trim()) {
            if (pendingUsername) {
                try { await applyServerUsername(pendingUsername); }
                catch (nameErr) {
                    showToast(nameErr.message || 'Pick a different username.');
                    showNewAccountNamePrompt();
                }
            } else {
                showNewAccountNamePrompt();
            }
        }

        // Clean URL
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);

        // Clean up pending data
        localStorage.removeItem('btc_pending_username');
        localStorage.removeItem('btc_pending_email');
        localStorage.removeItem('btc_pending_ln_address');
        localStorage.removeItem('btc_pending_faction');
        localStorage.removeItem('btc_pending_country');
        // 🗑️ SECURITY HARDENING (C-NEW-13): Wipe ghost on-chain wallet data
        localStorage.removeItem('btc_wallet_enc');
        localStorage.removeItem('btc_wallet_addrs');

        loadUser(emailUid);
        showToast('Email verified. You\'re signed in.');
    } catch(e) {
        console.error('[Email Sign-In] Full error:', e.code, e.message, e.stack);
        // MFA required. Do not start a new guest session over the challenge.
        if (surfaceMfaRequired(e)) return;
        if (e.code === 'auth/link-consumed') {
            showToast(e.message || 'That sign-in link was already used. Request a new one.');
            window.history.replaceState(null, '', window.location.pathname + window.location.hash);
            return;
        }
        // Check if this is a Firestore permission error
        if (e.code === 'permission-denied') {
            showToast('⚠️ Permission denied. Try refreshing the page or clearing cache.');
            console.error('[Email Sign-In] Firestore permission denied - auth state may not be ready');
        } else if (e.code === 'auth/invalid-action-code' || e.code === 'auth/expired-action-code') {
            showToast('⚠️ This sign-in link has expired. Please request a new one.');
        } else if (e.code === 'auth/invalid-email') {
            showToast('⚠️ Email mismatch. Make sure you enter the same email you signed up with.');
        } else {
            showToast('Sign-in error (' + (e.code || 'unknown') + '). Please try again.');
        }
        // A failed account link must not mint a guest. A normal sign-in
        // failure can, once the one-time code is gone from the address bar.
        if (window._accountLinkHold === true || anonymousSignInBlockedNow()) {
            presentAccountLinkHold(window._accountLinkHoldDecision || 'need-session');
            return;
        }
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
        startAnonymousSession();
    }
}

// Google Sign-In. The rendered Google button returns an ID token in this page.
// Firebase accepts it with signInWithCredential / linkWithCredential, so Google
// never redirects to /__/auth/handler. Popup and redirect stay as the fallback
// when the Google script cannot load. The ID token is not logged.
var GOOGLE_CLIENT_ID = '1055248200518-jcn5efjp7vhk0vm8cbmj4mfsgc0edkga.apps.googleusercontent.com';

function gisApiReady() {
    return typeof google !== 'undefined' && google.accounts && google.accounts.id &&
        typeof google.accounts.id.renderButton === 'function';
}

function loadGoogleIdentityScript() {
    if (gisApiReady()) return Promise.resolve();
    if (window._gsiLoadPromise) return window._gsiLoadPromise;
    window._gsiLoadPromise = new Promise(function(resolve, reject) {
        if (typeof window._loadGSI === 'function') window._loadGSI();
        var script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
        if (!script) {
            reject(new Error('gsi-unavailable'));
            return;
        }
        var settled = false;
        var giveUpAt = Date.now() + 8000;
        var timer = setInterval(function() {
            if (settled) return;
            if (gisApiReady()) finish(true);
            else if (Date.now() >= giveUpAt) finish(false);
        }, 50);
        function finish(ok) {
            if (settled) return;
            settled = true;
            clearInterval(timer);
            if (ok && gisApiReady()) resolve();
            else reject(new Error('gsi-unavailable'));
        }
        script.addEventListener('load', function() { if (gisApiReady()) finish(true); });
        script.addEventListener('error', function() { finish(false); });
    });
    return window._gsiLoadPromise;
}

function googleSignInErrorMessage(e) {
    var code = (e && e.code) || '';
    if (code === 'auth/unauthorized-domain') return 'This domain is not authorized for sign-in. Please contact support.';
    if (code === 'auth/operation-not-allowed') return 'This sign-in method is not enabled. Try a different option.';
    if (code === 'auth/account-exists-with-different-credential') return 'This email already has an account with another sign-in method. Sign in that way, then link Google in settings.';
    if (code === 'auth/network-request-failed') return 'Network error. Check your connection and try again.';
    if (code === 'auth/popup-blocked') return 'The sign-in window was blocked. Allow popups and try again.';
    if (code === 'auth/user-disabled') return 'This account is disabled. Please contact support.';
    if (code === 'auth/too-many-requests') return 'Too many attempts. Wait a moment and try again.';
    if (code === 'auth/web-storage-unsupported') return 'This browser is blocking sign-in storage. Try another browser.';
    if (code === 'auth/invalid-credential' || code === 'auth/invalid-id-token' || code === 'auth/user-token-expired') return 'That sign-in was rejected. Please try again.';
    if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') return 'This account already exists. Please try signing in again.';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return '';
    return 'Sign-in did not work. Please try again.';
}

function rememberGoogleMfaEmail(idToken) {
    try {
        var part = String(idToken).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        while (part.length % 4) part += '=';
        var payload = JSON.parse(atob(part));
        if (payload && payload.email) window._mfaRecoveryEmail = String(payload.email).trim();
    } catch (ignore) {}
}

function clearGoogleOneTapChrome() {
    try { if (gisApiReady()) google.accounts.id.cancel(); } catch (e) {}
    document.querySelectorAll('[id*="credential_picker"]').forEach(function(el) { el.remove(); });
}

var _googleCredentialBusy = false;

async function applyGoogleIdToken(idToken) {
    if (typeof markRealSignInStarted === 'function') markRealSignInStarted({ kind: 'google' });
    if (!idToken || typeof idToken !== 'string') throw new Error('No credential received');
    if (_googleCredentialBusy) return null;
    _googleCredentialBusy = true;
    var linkOnly = window._accountLinkGoogle === true;
    window._accountLinkGoogle = false;
    try {
        if (linkOnly) {
            await linkGoogleOntoCurrentAccount(idToken);
            return auth.currentUser;
        }
        var credential = firebase.auth.GoogleAuthProvider.credential(idToken);
        var guest = auth.currentUser;
        var anonUid = (guest && guest.isAnonymous) ? guest.uid : null;
        var resultUser = null;
        if (guest && guest.isAnonymous && typeof guest.linkWithCredential === 'function') {
            try {
                var linked = await guest.linkWithCredential(credential);
                try { localStorage.removeItem('btc_guest_link'); } catch (e1) {}
                resultUser = linked.user;
                anonUid = null;
            } catch (linkErr) {
                var linkCode = linkErr && linkErr.code;
                if (linkCode === 'auth/credential-already-in-use' || linkCode === 'auth/email-already-in-use') {
                    // GIS ID-token credentials do not get .credential on this error.
                    // Rebuild from the same token. Do not reuse the object the link call consumed.
                    // anonUid stays set so the guest merge still runs.
                    var signed = await auth.signInWithCredential(linkErr.credential || firebase.auth.GoogleAuthProvider.credential(idToken));
                    resultUser = signed.user;
                } else if (linkCode === 'auth/account-exists-with-different-credential') {
                    var differentMethod = new Error(googleSignInErrorMessage(linkErr));
                    differentMethod.code = linkCode;
                    throw differentMethod;
                } else {
                    throw linkErr;
                }
            }
        }
        if (!resultUser) {
            var result = await auth.signInWithCredential(credential);
            resultUser = result.user;
        }
        clearGoogleOneTapChrome();
        await _handleSignInResultGlobal(resultUser, anonUid, null);
        return resultUser;
    } finally {
        _googleCredentialBusy = false;
    }
}

function onGoogleIdentityCredential(response) {
    var idToken = response && response.credential;
    if (!idToken) return;
    applyGoogleIdToken(idToken).catch(function(e) {
        if (e && e.code === 'auth/multi-factor-auth-required') rememberGoogleMfaEmail(idToken);
        if (surfaceMfaRequired(e)) return;
        console.warn('[Auth] Google sign-in failed:', (e && e.code) || 'unknown');
        var msg = googleSignInErrorMessage(e);
        if (msg && typeof showToast === 'function') showToast(msg);
    });
}

function ensureGoogleIdentityInit() {
    if (window._gsiInitialized || !gisApiReady()) return;
    google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: onGoogleIdentityCredential,
        auto_select: false,
        cancel_on_tap_outside: false,
        context: 'signin',
        ux_mode: 'popup',
        itp_support: true
    });
    window._gsiInitialized = true;
}

function googleButtonWidth(fallback) {
    var width = fallback && fallback.offsetWidth ? fallback.offsetWidth : 0;
    if (width < 200) {
        var box = document.querySelector('#usernameModal .username-box');
        width = box && box.clientWidth ? box.clientWidth - 32 : 320;
    }
    if (width < 200) width = 280;
    if (width > 400) width = 400;
    return Math.floor(width);
}

function renderGoogleSignInButton() {
    if (isInAppBrowser()) return;
    var host = document.getElementById('gsiButtonHost');
    var fallback = document.getElementById('googleSignInFallback');
    if (!host || !gisApiReady()) return;
    ensureGoogleIdentityInit();
    if (host.getAttribute('data-gsi-rendered') === '1' && host.childNodes.length) {
        host.style.display = 'block';
        if (fallback) fallback.style.display = 'none';
        return;
    }
    host.setAttribute('data-gsi-rendered', '1');
    host.innerHTML = '';
    host.style.display = 'block';
    try {
        google.accounts.id.renderButton(host, {
            type: 'standard',
            theme: 'filled_black',
            size: 'large',
            text: 'signin_with',
            shape: 'rectangular',
            logo_alignment: 'left',
            width: googleButtonWidth(fallback),
            click_listener: function() {
                window._accountLinkGoogle = false;
                if (typeof window._captureSignupFormState === 'function') window._captureSignupFormState();
            }
        });
    } catch (e) {
        host.removeAttribute('data-gsi-rendered');
        host.style.display = 'none';
        window._gsiFailed = true;
        if (fallback) fallback.style.display = 'flex';
        return;
    }
    if (!host.childNodes.length) {
        host.removeAttribute('data-gsi-rendered');
        host.style.display = 'none';
        if (fallback) fallback.style.display = 'flex';
        return;
    }
    if (fallback) fallback.style.display = 'none';
}

function mountGoogleSignInButton() {
    if (isInAppBrowser()) return;
    var host = document.getElementById('gsiButtonHost');
    if (!host || window._gsiFailed) return;
    if (gisApiReady()) {
        renderGoogleSignInButton();
        return;
    }
    if (window._gsiMounting) return;
    window._gsiMounting = true;
    loadGoogleIdentityScript().then(function() {
        window._gsiMounting = false;
        renderGoogleSignInButton();
    }).catch(function() {
        window._gsiMounting = false;
        window._gsiFailed = true;
        host.style.display = 'none';
        var fallback = document.getElementById('googleSignInFallback');
        if (fallback) fallback.style.display = 'flex';
    });
}

function installGoogleSignInButton() {
    if (isInAppBrowser()) return;
    var modal = document.getElementById('usernameModal');
    if (!modal || modal._gsiWatch) return;
    modal._gsiWatch = true;
    var obs = new MutationObserver(function() {
        if (modal.classList.contains('open') && document.getElementById('gsiButtonHost')) mountGoogleSignInButton();
    });
    obs.observe(modal, { attributes: true, attributeFilter: ['class'] });
    if (modal.classList.contains('open') && document.getElementById('gsiButtonHost')) mountGoogleSignInButton();
}

window.signInWithGoogle = async function() {
    if (typeof markRealSignInStarted === 'function') markRealSignInStarted({ kind: 'google' });
    window._captureSignupFormState();
    if (isInAppBrowser()) {
        await signInWithProvider(new firebase.auth.GoogleAuthProvider());
        return;
    }
    if (!window._gsiFailed) {
        mountGoogleSignInButton();
        return;
    }
    var btn = document.getElementById('googleSignInFallback');
    if (btn) btn.style.opacity = '0.6';
    try {
        await signInWithProvider(new firebase.auth.GoogleAuthProvider());
    } catch (e) {
        if (surfaceMfaRequired(e)) return;
    }
};

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installGoogleSignInButton);
else installGoogleSignInButton();

// Twitter/X Sign-In - no client SDK, must use Firebase popup/redirect
window.signInWithTwitter = async function() {
    window._captureSignupFormState();
    var isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    if (isStandalone) {
        try {
            await linkOrSignInPopup(new firebase.auth.TwitterAuthProvider());
            return;
        } catch(e) {
            if (e && e.code === 'auth/popup-closed-by-user') return;
            if (surfaceMfaRequired(e)) return;
            showPWAAuthFallback('Twitter');
            return;
        }
    }
    await signInWithProvider(new firebase.auth.TwitterAuthProvider());
}

// GitHub Sign-In
window.signInWithGithub = async function() {
    window._captureSignupFormState();
    var isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    if (isStandalone) {
        try {
            await linkOrSignInPopup(new firebase.auth.GithubAuthProvider());
            return;
        } catch(e) {
            if (e && e.code === 'auth/popup-closed-by-user') return;
            if (surfaceMfaRequired(e)) return;
            showPWAAuthFallback('GitHub');
            return;
        }
    }
    await signInWithProvider(new firebase.auth.GithubAuthProvider());
}

// PWA auth fallback for providers without client SDKs
function showPWAAuthFallback(providerName) {
    var msg = document.createElement('div');
    msg.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,0.9);display:flex;align-items:center;justify-content:center;padding:20px;';
    msg.onclick = function(e) { if (e.target === msg) msg.remove(); };
    msg.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border);border-radius:16px;padding:24px;max-width:340px;text-align:center;">' +
        '<div style="font-size:2rem;margin-bottom:12px;">🔐</div>' +
        '<div style="color:var(--heading);font-weight:700;font-size:1rem;margin-bottom:8px;">' + providerName + ' Sign-In</div>' +
        '<div style="color:var(--text-muted);font-size:0.85rem;margin-bottom:16px;line-height:1.5;">' + providerName + ' sign-in requires a browser window. Open the site in your browser to sign in.</div>' +
        '<button onclick="window.open(\'https://bitcoineducation.quest\',\'_blank\')" style="padding:12px 24px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;font-size:0.9rem;width:100%;margin-bottom:8px;">🌐 Open in Browser</button>' +
        '<button onclick="this.closest(\'div\').parentElement.remove()" style="padding:8px;background:none;border:none;color:var(--text-faint);font-size:0.8rem;cursor:pointer;font-family:inherit;">Cancel</button>' +
    '</div>';
    document.body.appendChild(msg);
}

// Facebook Sign-In - uses FB SDK for PWA compatibility
var FB_APP_ID = '1400842698021858';

window.fbAsyncInit = function() {
    FB.init({ appId: FB_APP_ID, cookie: true, xfbml: false, version: 'v19.0' });
};

// Lazy-load FB SDK on first click — avoids loading a third-party tracker on every page paint
function _loadFBSDK() {
    return new Promise(function(resolve) {
        if (typeof FB !== 'undefined') { resolve(); return; }
        var s = document.createElement('script');
        s.src = 'https://connect.facebook.net/en_US/sdk.js';
        s.integrity = 'sha384-3oqMa0wr/MCmsCFJBDgYA0AEWQ6whqOB0l3fAGZ8mfLLQDhXBWsV2YLdRxAFYqN';
        s.crossOrigin = 'anonymous';
        s.async = true;
        s.defer = true;
        s.onload = function() { resolve(); };
        s.onerror = function() { resolve(); }; // fall through to popup flow
        document.head.appendChild(s);
    });
}

window.signInWithFacebook = async function() {
    window._captureSignupFormState();
    await _loadFBSDK();
    if (typeof FB !== 'undefined') {
        try {
            await signInWithFBSDK();
            return;
        } catch(fbErr) {
            if (fbErr && fbErr.message === 'Facebook login cancelled') return;
            if (surfaceMfaRequired(fbErr)) return;
            console.warn('[Auth] FB SDK failed:', fbErr);
        }
    }
    await signInWithProvider(new firebase.auth.FacebookAuthProvider());
}

async function signInWithFBSDK() {
    var anonUid = (auth.currentUser && auth.currentUser.isAnonymous) ? auth.currentUser.uid : null;
    return new Promise(function(resolve, reject) {
        FB.login(function(response) {
            if (!response.authResponse) { reject(new Error('Facebook login cancelled')); return; }
            var credential = firebase.auth.FacebookAuthProvider.credential(response.authResponse.accessToken);
            var guest = auth.currentUser;
            var chain;
            if (guest && guest.isAnonymous && typeof guest.linkWithCredential === 'function') {
                chain = guest.linkWithCredential(credential).then(function(linked) {
                    try { localStorage.removeItem('btc_guest_link'); } catch (e1) {}
                    return _handleSignInResultGlobal(linked.user, null, null).then(function() { return linked.user; });
                }).catch(function(linkErr) {
                    var linkCode = linkErr && linkErr.code;
                    if (linkCode === 'auth/credential-already-in-use' || linkCode === 'auth/email-already-in-use') {
                        var fbCred = linkErr.credential || firebase.auth.FacebookAuthProvider.credential(response.authResponse.accessToken);
                        return auth.signInWithCredential(fbCred).then(function(signed) {
                            return _handleSignInResultGlobal(signed.user, anonUid, null).then(function() { return signed.user; });
                        });
                    }
                    throw linkErr;
                });
            } else {
                chain = auth.signInWithCredential(credential).then(function(result) {
                    return _handleSignInResultGlobal(result.user, anonUid, null).then(function() { return result.user; });
                });
            }
            chain.then(resolve).catch(reject);
        }, { scope: 'email,public_profile' });
    });
}

// Nostr sign-in - full modal with extension/nsec/npub options
// Uses nostr-tools CDN for nsec decoding, signing, and key derivation
window.signInWithNostr = async function() {
    if (!checkRateLimit()) return;
    window._captureSignupFormState();
    // Close the sign-in modal so the Nostr overlay isn't buried under it
    var _um = document.getElementById('usernameModal');
    if (_um) _um.classList.remove('open');
    var hasExtension = !!window.nostr;
    var overlay = document.createElement('div');
    overlay.id = 'nostrAuthOverlay';
    var nostrZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
    overlay.style.cssText = 'position:fixed;inset:0;z-index:' + nostrZ + ';background:rgba(0,0,0,0.85);display:flex;align-items:center;justify-content:center;padding:16px;overflow-y:auto;';
    overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };
    overlay.innerHTML =
        '<div style="background:var(--bg-side,#1a1a2e);border:2px solid #7B2DE4;border-radius:20px;padding:28px;max-width:420px;width:100%;max-height:90vh;overflow-y:auto;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:20px;">' +
                '<h3 style="color:#7B2DE4;font-weight:800;margin:0;">🟣 Sign in with Nostr</h3>' +
                '<button onclick="document.getElementById(\'nostrAuthOverlay\').remove()" style="background:none;border:none;color:var(--text-muted);font-size:1.2rem;cursor:pointer;">✕</button>' +
            '</div>' +
            (hasExtension ?
                '<button onclick="nostrSignInWithExtension()" style="width:100%;padding:14px;background:linear-gradient(135deg,rgba(123,45,228,0.2),rgba(123,45,228,0.05));border:2px solid rgba(123,45,228,0.4);border-radius:14px;color:var(--text);font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px;display:flex;align-items:center;gap:12px;text-align:left;"><span style="font-size:1.5rem;">🔌</span><div><div style="color:#7B2DE4;">Use Browser Extension</div><div style="color:var(--text-faint);font-size:0.7rem;font-weight:400;margin-top:2px;">Alby, nos2x, or Nostr Connect detected</div></div></button>'
            : '<div style="padding:14px;background:rgba(255,255,255,0.03);border:1px dashed var(--border);border-radius:14px;margin-bottom:12px;display:flex;align-items:center;gap:12px;"><span style="font-size:1.5rem;opacity:0.4;">🔌</span><div><div style="color:var(--text-faint);">No Extension Detected</div><div style="color:var(--text-faint);font-size:0.7rem;margin-top:2px;">Install <a href="https://getalby.com" target="_blank" rel="noopener" style="color:#7B2DE4;">Alby</a> or <a href="https://github.com/nicholasmcconnell/nos2x" target="_blank" rel="noopener" style="color:#7B2DE4;">nos2x</a> for one-click login</div></div></div>') +
            '<div style="display:flex;align-items:center;gap:12px;margin:16px 0;"><div style="flex:1;height:1px;background:var(--border);"></div><span style="color:var(--text-faint);font-size:0.75rem;">or</span><div style="flex:1;height:1px;background:var(--border);"></div></div>' +
            '<details id="nostrNsecDetails" style="margin-bottom:8px;"><summary style="cursor:pointer;color:var(--text-faint);font-size:0.75rem;">Advanced: sign in with your nsec (not recommended)</summary>' +
            '<div style="margin:10px 0;padding:10px 12px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.4);border-radius:10px;color:#ef4444;font-size:0.75rem;line-height:1.45;">⚠️ <strong>Your nsec controls your whole Nostr identity.</strong> Never paste it into a website you don\'t fully trust. Use a browser extension (Alby, nos2x) or a signer app instead. If you continue, the key stays in this browser tab, is never sent to our servers or saved, and is cleared right after signing.</div>' +
            '<label style="display:flex;gap:8px;align-items:flex-start;font-size:0.75rem;color:var(--text-muted);margin-bottom:10px;"><input type="checkbox" id="nostrNsecAck"> I understand the risk and still want to use my nsec</label>' +
            '<div style="margin-bottom:16px;"><label style="display:block;font-size:0.75rem;color:var(--text-faint);margin-bottom:6px;">Paste your nsec (private key)</label><input type="password" id="nostrNsecInput" placeholder="nsec1..." autocomplete="off" autocapitalize="off" spellcheck="false" style="width:100%;padding:12px 14px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-family:monospace;outline:none;box-sizing:border-box;"><div style="color:var(--text-faint);font-size:0.65rem;margin-top:6px;line-height:1.4;">🔒 Your nsec is used <strong>only in your browser</strong> to sign a one-time login event. It is never sent to our servers or stored anywhere.</div></div>' +
            '<button onclick="nostrSignInWithNsec()" id="nostrNsecBtn" style="width:100%;padding:14px;background:#7B2DE4;color:#fff;border:none;border-radius:12px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:inherit;">Sign In with nsec</button>' +
            '</details>' +
            '<div id="nostrAuthStatus" style="margin-top:8px;font-size:0.8rem;text-align:center;min-height:20px;"></div>' +
            '<div style="display:flex;align-items:center;gap:12px;margin:16px 0;"><div style="flex:1;height:1px;background:var(--border);"></div><span style="color:var(--text-faint);font-size:0.75rem;">or</span><div style="flex:1;height:1px;background:var(--border);"></div></div>' +
            '<div><label style="display:block;font-size:0.75rem;color:var(--text-faint);margin-bottom:6px;">Paste your npub (public key only)</label><input type="text" id="nostrNpubInput" placeholder="npub1..." style="width:100%;padding:12px 14px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-family:monospace;outline:none;box-sizing:border-box;"></div>' +
            '<button onclick="nostrSignInWithNpub()" style="width:100%;margin-top:8px;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;color:var(--text-muted);font-size:0.85rem;font-weight:600;cursor:pointer;font-family:inherit;">Link npub</button>' +
        '</div>';
    document.body.appendChild(overlay);
};

// NIP-07 extension sign-in
window.nostrSignInWithExtension = async function() {
    if (!window.nostr) { showToast('Extension not found'); return; }
    var statusEl = document.getElementById('nostrAuthStatus');
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--accent);">Requesting key from extension...</span>';
    try {
        var pubkey = await window.nostr.getPublicKey();
        if (!pubkey || !/^[a-f0-9]{64}$/.test(pubkey)) { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Could not get public key</span>'; return; }
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--accent);">Signing auth event...</span>';
        var signed = await window.nostr.signEvent({ kind: 22242, created_at: Math.floor(Date.now() / 1000), tags: [['challenge', 'btc-edu-' + Date.now()]], content: 'Sign in to Bitcoin Education Archive', pubkey: pubkey });
        if (!signed || !signed.sig) { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Signing cancelled</span>'; return; }
        await nostrCompleteAuth(pubkey, signed.sig, signed);
    } catch(e) { console.error('Nostr extension error:', e); if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Extension error: ' + (e.message || 'Unknown') + '</span>'; }
};

// nsec sign-in - uses nostr-tools CDN for key derivation and signing
window.nostrSignInWithNsec = async function() {
    var nsec = (document.getElementById('nostrNsecInput').value || '').trim();
    var statusEl = document.getElementById('nostrAuthStatus');
    var btn = document.getElementById('nostrNsecBtn');
    var ack = document.getElementById('nostrNsecAck');
    if (!ack || !ack.checked) { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Please confirm you understand the risk first (or use an extension).</span>'; return; }
    if (!nsec) { showToast('Please paste your nsec'); return; }
    if (!nsec.startsWith('nsec1')) { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Invalid nsec format. Must start with nsec1</span>'; return; }
    btn.disabled = true; btn.textContent = 'Loading crypto library...';
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--accent);">Loading...</span>';
    try {
        // Load nostr-tools from CDN if not already loaded
        if (!window.NostrTools) {
            await new Promise(function(resolve, reject) {
                var script = document.createElement('script');
                script.src = 'https://cdn.jsdelivr.net/npm/nostr-tools@1.17.0/lib/nostr.bundle.js';
                script.integrity = 'sha384-GwmNxV/GnZt+zRBR/Hhtu5D4MKfbxeJSApW44ARryGYtj3MFheHMFgiEZ7tVnrln';
                script.crossOrigin = 'anonymous';
                script.onload = resolve;
                script.onerror = function() { reject(new Error('Failed to load nostr-tools')); };
                document.head.appendChild(script);
            });
        }
        var NT = window.NostrTools;
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--accent);">Decoding nsec...</span>';
        btn.textContent = 'Signing...';
        var decoded = NT.nip19.decode(nsec);
        if (!decoded || decoded.type !== 'nsec') { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Invalid nsec</span>'; btn.disabled = false; btn.textContent = 'Sign In with nsec'; return; }
        var privkeyHex = decoded.data;
        if (typeof privkeyHex !== 'string') { privkeyHex = Array.from(new Uint8Array(privkeyHex)).map(function(b) { return b.toString(16).padStart(2, '0'); }).join(''); }
        var pubkey = NT.getPublicKey(privkeyHex);
        var event = { kind: 22242, created_at: Math.floor(Date.now() / 1000), tags: [['challenge', 'btc-edu-' + Date.now()]], content: 'Sign in to Bitcoin Education Archive', pubkey: pubkey };
        event.id = NT.getEventHash(event);
        event.sig = NT.signEvent(event, privkeyHex);
        // Wipe the private key from memory/DOM before anything goes over the network.
        document.getElementById('nostrNsecInput').value = '';
        nsec = ''; privkeyHex = ''; decoded = null;
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--accent);">Verifying signature...</span>';
        await nostrCompleteAuth(pubkey, event.sig, event);
    } catch(e) {
        try { document.getElementById('nostrNsecInput').value = ''; } catch(_) {}
        nsec = '';
        console.error('Nostr nsec error:', e && e.message ? e.message : 'unknown');
        if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Error: ' + (e.message || 'Failed to sign') + '</span>';
        btn.disabled = false; btn.textContent = 'Sign In with nsec';
    }
};

// npub linking (read-only - links pubkey to current account)
window.nostrSignInWithNpub = async function() {
    var npub = (document.getElementById('nostrNpubInput').value || '').trim();
    var statusEl = document.getElementById('nostrAuthStatus');
    if (!npub) { showToast('Please paste your npub'); return; }
    var pubkey = npub;
    if (npub.startsWith('npub1')) {
        try {
            if (!window.NostrTools) {
                await new Promise(function(resolve, reject) {
                    var script = document.createElement('script');
                    script.src = 'https://cdn.jsdelivr.net/npm/nostr-tools@1.17.0/lib/nostr.bundle.js';
                    script.integrity = 'sha384-GwmNxV/GnZt+zRBR/Hhtu5D4MKfbxeJSApW44ARryGYtj3MFheHMFgiEZ7tVnrln';
                    script.crossOrigin = 'anonymous';
                    script.onload = resolve;
                    script.onerror = function() { reject(new Error('Failed to load nostr-tools')); };
                    document.head.appendChild(script);
                });
            }
            var decoded = window.NostrTools.nip19.decode(npub);
            if (decoded && decoded.type === 'npub') {
                pubkey = decoded.data;
                if (typeof pubkey !== 'string') { pubkey = Array.from(new Uint8Array(pubkey)).map(function(b) { return b.toString(16).padStart(2, '0'); }).join(''); }
            }
        } catch(e) { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Invalid npub format</span>'; return; }
    }
    if (!/^[a-f0-9]{64}$/.test(pubkey)) { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Invalid public key</span>'; return; }
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--accent);">Linking Nostr identity...</span>';
    try {
        if (!auth.currentUser) await auth.signInAnonymously();
        var uid = auth.currentUser.uid;
        var nostrPatch = { nostr: pubkey, lastLogin: firebase.firestore.FieldValue.serverTimestamp() };
        var nostrDoc = await db.collection('users').doc(uid).get();
        // created can only be set on create. An update that adds it is rejected.
        if (!nostrDoc.exists) nostrPatch.created = firebase.firestore.FieldValue.serverTimestamp();
        await db.collection('users').doc(uid).set(nostrPatch, { merge: true });
        if (currentUser) currentUser.nostr = pubkey;
        var overlay = document.getElementById('nostrAuthOverlay'); if (overlay) overlay.remove();
        showToast('🟣 Nostr identity linked! (npub)');
    } catch(e) { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Error: ' + (e.message || 'Unknown') + '</span>'; }
};

// Complete Nostr auth - send signed event to Cloud Function for verification
window.nostrCompleteAuth = async function(pubkey, sig, event) {
    var statusEl = document.getElementById('nostrAuthStatus');
    try {
        var nostrAuth = firebase.functions().httpsCallable('nostrAuth');
        var result = await nostrAuth({ pubkey: pubkey, sig: sig, event: event });
        if (result.data && result.data.token) {
            await auth.signInWithCustomToken(result.data.token);
            var uid = result.data.uid;
            var userDoc = await db.collection('users').doc(uid).get();
            // nostrAuth writes created from Auth creationTime before this read.
            // A later client update of created is rejected by the rules, so do
            // not try to patch it here.
            if (!userDoc.exists) {
                await db.collection('users').doc(uid).set(clientCreatePayload({ nostr: pubkey }), { merge: true });
                try { db.collection('stats').doc('global').set({ userCount: firebase.firestore.FieldValue.increment(1) }, { merge: true }).catch(function() {}); } catch(e) {}
            } else if (pubkey) {
                try { await db.collection('users').doc(uid).set({ nostr: pubkey }, { merge: true }); } catch (e) {}
            }
            if (!userDoc.exists || !userDoc.data() || !userDoc.data().username) {
                var npubShort = 'npub' + String(pubkey || '').replace(/[^a-f0-9]/gi, '').substring(0, 8);
                try { await applyServerUsername(npubShort); }
                catch (nameErr) { if (typeof showUsernamePrompt === 'function') showUsernamePrompt(); }
            }
            loadUser(uid); hideUsernamePrompt();
            if (typeof attachReferral === 'function') attachReferral(uid);
            var overlay = document.getElementById('nostrAuthOverlay'); if (overlay) overlay.remove();
            showToast('🟣 Signed in with Nostr!');
        } else { if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Auth failed - no token received</span>'; }
    } catch(e) {
        if (surfaceMfaRequired(e)) {
            var overlay = document.getElementById('nostrAuthOverlay');
            if (overlay) overlay.remove();
            return;
        }
        console.error('Nostr auth error:', e);
        if (statusEl) statusEl.innerHTML = '<span style="color:#ef4444;">Verification failed: ' + (e.message || 'Unknown') + '</span>';
    }
};

// Apple Sign-In removed

// Lightning (LNURL-auth) Sign-In
window.signInWithLightning = async function() {
    if (!checkRateLimit()) return false;
    var lnSettled = false;
    function settleLn(value) {
        if (lnSettled) return;
        lnSettled = true;
        if (typeof window._settleLightning === 'function') window._settleLightning(!!value);
    }
    window._lightningSignIn = new Promise(function(resolve) { window._settleLightning = resolve; });
    window._captureSignupFormState();
    // Close the sign-in modal so the LN overlay isn't buried under it
    var _um = document.getElementById('usernameModal');
    if (_um) _um.classList.remove('open');

    // Show modal immediately with loading skeleton (Cloud Function can be slow on cold start)
    var qrModal = document.createElement('div');
    qrModal.id = 'lnAuthModal';
    qrModal.style.cssText = 'position:fixed;inset:0;z-index:2200020;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.8);';
    qrModal.onclick = function(e) { if (e.target === qrModal) { qrModal.remove(); settleLn(false); } };
    qrModal.innerHTML =
        '<div style="background:var(--bg-side,#1a1a2e);border:2px solid var(--accent);border-radius:20px;padding:28px;max-width:380px;width:90%;text-align:center;">' +
            '<div style="font-size:2rem;margin-bottom:10px;">⚡</div>' +
            '<h3 style="color:var(--heading);margin-bottom:6px;">Lightning Login</h3>' +
            '<p style="color:var(--text-muted);font-size:0.8rem;margin-bottom:16px;">Scan this QR code with your Lightning wallet (Alby, Zeus, Phoenix, BlueWallet, etc.)</p>' +
            '<div id="lnAuthQR" style="background:#fff;padding:16px;border-radius:12px;display:inline-block;margin-bottom:16px;min-width:220px;min-height:220px;display:flex;align-items:center;justify-content:center;">' +
                '<div style="text-align:center;"><div style="width:32px;height:32px;border:3px solid #ccc;border-top-color:var(--accent);border-radius:50%;animation:spin 0.8s linear infinite;margin:0 auto 8px;"></div><div style="color:#666;font-size:0.75rem;">Generating challenge...</div></div>' +
            '</div>' +
            '<div id="lnAuthCopyWrap" style="margin-bottom:12px;display:none;"></div>' +
            '<p id="lnAuthStatus" style="color:var(--text-muted);font-size:0.85rem;font-weight:600;">Connecting to server...</p>' +
            '<button type="button" id="lnAuthCancel" style="margin-top:10px;padding:8px 20px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.85rem;cursor:pointer;font-family:inherit;">Cancel</button>' +
        '</div>';
    document.body.appendChild(qrModal);
    var lnCancel = document.getElementById('lnAuthCancel');
    if (lnCancel) lnCancel.onclick = function() { qrModal.remove(); settleLn(false); };

    try {
        // Request challenge from Cloud Function
        var lnAuthChallenge = firebase.functions().httpsCallable('lnAuthChallenge');
        var challengeResult = await lnAuthChallenge();

        // Check modal still exists (user might have cancelled)
        if (!document.getElementById('lnAuthModal')) { settleLn(false); return window._lightningSignIn; }

        if (!challengeResult.data || !challengeResult.data.k1 || !challengeResult.data.lnurl) {
            if (typeof showToast === 'function') showToast('Failed to generate login challenge');
            qrModal.remove();
            settleLn(false);
            return window._lightningSignIn;
        }

        var k1 = challengeResult.data.k1;
        var lnurlEncoded = challengeResult.data.lnurl;

        // Replace loading skeleton with actual QR code
        var qrContainer = document.getElementById('lnAuthQR');
        if (qrContainer) {
            qrContainer.innerHTML = '';
            qrContainer.style.display = 'inline-block';
            if (typeof _renderQRCode === 'function') {
                _renderQRCode(qrContainer, 'lightning:' + lnurlEncoded, 220);
            } else {
                qrContainer.textContent = lnurlEncoded;
                qrContainer.style.cssText = 'word-break:break-all;font-size:0.6rem;max-width:220px;';
            }
        }

        // Show copy button now that we have the LNURL
        var copyWrap = document.getElementById('lnAuthCopyWrap');
        if (copyWrap) {
            copyWrap.style.display = 'block';
            copyWrap.textContent = '';
            var copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.textContent = 'Copy LNURL';
            copyBtn.style.cssText = 'padding:8px 16px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:16px;cursor:pointer;font-family:inherit;';
            copyBtn.addEventListener('click', function () {
                var text = String(lnurlEncoded || '');
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(text).then(function () { if (typeof showToast === 'function') showToast('Copied'); }).catch(function () {});
                }
            });
            copyWrap.appendChild(copyBtn);
        }

        // Update status
        var statusEl = document.getElementById('lnAuthStatus');
        if (statusEl) { statusEl.textContent = 'Waiting for wallet...'; statusEl.style.color = 'var(--accent)'; }

        // Poll for completion
        var lnAuthVerify = firebase.functions().httpsCallable('lnAuthVerify');
        var pollCount = 0;
        var maxPolls = 60; // 2 minutes at 2-second intervals
        var pollInterval = setInterval(async function() {
            pollCount++;
            if (pollCount > maxPolls || !document.getElementById('lnAuthModal')) {
                clearInterval(pollInterval);
                settleLn(false);
                return;
            }
            try {
                var verifyResult = await lnAuthVerify({ k1: k1 });
                if (verifyResult.data && verifyResult.data.token) {
                    clearInterval(pollInterval);
                    var statusEl = document.getElementById('lnAuthStatus');
                    if (statusEl) statusEl.textContent = '✅ Authenticated!';

                    await auth.signInWithCustomToken(verifyResult.data.token);

                    // Set up user doc if needed
                    var uid = verifyResult.data.uid;
                    var userDoc = await db.collection('users').doc(uid).get();
                    if (!userDoc.exists) {
                        await db.collection('users').doc(uid).set(clientCreatePayload({}));
                        try { db.collection('stats').doc('global').set({ userCount: firebase.firestore.FieldValue.increment(1) }, { merge: true }).catch(function() {}); } catch(e) {}
                    }
                    if (!userDoc.exists || !userDoc.data() || !userDoc.data().username) {
                        var lnName = 'ln' + String(k1 || '').replace(/[^a-f0-9]/gi, '').substring(0, 8);
                        try { await applyServerUsername(lnName); }
                        catch (nameErr) { if (typeof showUsernamePrompt === 'function') showUsernamePrompt(); }
                    }

                    loadUser(uid);
                    if (typeof attachReferral === 'function') attachReferral(uid);
                    hideUsernamePrompt();
                    try { await maybeCompleteAccountEmailLink(); } catch (linkAfterLn) {}
                    setTimeout(function() {
                        var modal = document.getElementById('lnAuthModal');
                        if (modal) modal.remove();
                    }, 1000);
                    if (typeof showToast === 'function') showToast('⚡ Signed in with Lightning!');
                    settleLn(true);
                }
            } catch(e) {
                if (surfaceMfaRequired(e)) {
                    clearInterval(pollInterval);
                    var mfaModal = document.getElementById('lnAuthModal');
                    if (mfaModal) mfaModal.remove();
                    settleLn(false);
                    return;
                }
                // Not ready yet, keep polling
                if (e.code !== 'not-found') console.log('LN auth poll:', e.message);
            }
        }, 2000);

    } catch(e) {
        console.error('Lightning auth error:', e);
        if (typeof showToast === 'function') showToast('Lightning sign-in failed. Try again.');
        var modal = document.getElementById('lnAuthModal');
        if (modal) modal.remove();
        settleLn(false);
    }
    return window._lightningSignIn;
};

// Rate limiting check
function checkRateLimit() {
    const now = Date.now();
    if (now < signInLockout) {
        const secs = Math.ceil((signInLockout - now) / 1000);
        showToast('⏳ Too many attempts. Wait ' + secs + 's');
        return false;
    }
    signInAttempts++;
    if (signInAttempts > 5) {
        signInLockout = now + 60000; // 1 minute lockout
        signInAttempts = 0;
        showToast('⏳ Too many attempts. Please wait 60 seconds.');
        return false;
    }
    return true;
}

// Session timeout - sign out after 30 min inactivity
// Session timer removed - users stay signed in indefinitely via Firebase LOCAL persistence

// Generic provider sign-in (reused by Google, Twitter, GitHub)
function isInAppBrowser() {
    var ua = navigator.userAgent || '';
    return /FBAN|FBAV|Instagram|Twitter|Line\/|Snapchat|BytedanceWebview|musical_ly|TikTok|Weibo|MicroMessenger|LinkedInApp|Telegram/i.test(ua);
}

// Module-scope auth helpers (accessible from GIS, FB SDK, and signInWithProvider)
async function _saveAnonDataGlobal() {
    var anonUser = auth.currentUser;
    var anonUid = null, anonData = null;
    if (anonUser && anonUser.isAnonymous) {
        anonUid = anonUser.uid;
        try {
            var anonDoc = await db.collection('users').doc(anonUid).get();
            if (anonDoc.exists) anonData = anonDoc.data();
        } catch(e) {}
    }
    return { anonUid: anonUid, anonData: anonData };
}

async function _handleSignInResultGlobal(user, anonUid, anonData) {
    // Pick up all fields the user may have typed in the sign-up form before hitting a provider button.
    var _pendingLn      = localStorage.getItem('btc_pending_ln_address') || '';
    var _pendingUN      = localStorage.getItem('btc_pending_username')   || '';
    var _pendingFaction = localStorage.getItem('btc_pending_faction')    || window._signupFaction || '';
    var _pendingCountry = localStorage.getItem('btc_pending_country')    || '';
    // Clean up so they don't leak into future sign-ins
    localStorage.removeItem('btc_pending_ln_address');
    localStorage.removeItem('btc_pending_faction');
    localStorage.removeItem('btc_pending_country');
    window._signupFaction = null;

    var existingDoc = await db.collection('users').doc(user.uid).get();
    if (!existingDoc.exists) {
        var _provExtra = {};
        var _provLn = normalizeClientLn(_pendingLn);
        if (clientLnValid(_provLn)) { _provExtra.lightning = _provLn; _provExtra.lightningAddress = _provLn; }
        if (_pendingCountry) _provExtra.country = _pendingCountry;
        await db.collection('users').doc(user.uid).set(clientCreatePayload(_provExtra));
        if (_pendingFaction) {
            try { await flushSignupFaction(_pendingFaction); } catch (e) {}
        }
        var _nameTry = _pendingUN || '';
        if (_nameTry) {
            try { await applyServerUsername(_nameTry); }
            catch (nameErr) {
                showToast(nameErr.message || 'Pick a different username.');
                showNewAccountNamePrompt();
            }
        } else {
            showNewAccountNamePrompt();
        }
    } else {
        // Returning user - apply fields they typed only if not already set
        var _returnUpdates = {};
        var _returnLn = normalizeClientLn(_pendingLn);
        if (clientLnValid(_returnLn) && !existingDoc.data().lightningAddress && !existingDoc.data().lightning) {
            _returnUpdates.lightning = _returnLn;
            _returnUpdates.lightningAddress = _returnLn;
        }
        if (_pendingCountry && !existingDoc.data().country) {
            _returnUpdates.country = _pendingCountry;
        }
        if (Object.keys(_returnUpdates).length) {
            try { await existingDoc.ref.update(_returnUpdates); } catch(e) {}
        }
        if (_pendingFaction && !existingDoc.data().faction) {
            try { await flushSignupFaction(_pendingFaction); } catch (e) {}
        }
    }
    var guestHold = false;
    if (typeof tryLinkGuest === 'function') {
        try { if (await tryLinkGuest() === 'mfa') guestHold = true; } catch (e) {}
    }
    if (anonUid && anonUid !== user.uid && !guestHold) {
        try { await db.collection('users').doc(anonUid).delete(); } catch(e) {}
    }
    loadUser(user.uid);
    if (!existingDoc.exists) {
        if (typeof attachReferral === 'function') attachReferral(user.uid);
        showToast('Welcome. You are signed in.');
    } else {
        hideUsernamePrompt();
        showToast('You are signed in.');
    }
}

// Show the in-app browser sign-in modal: magic link works inline; OAuth needs real browser
window._showIABSignInModal = function() {
    if (document.getElementById('_iabSignInModal')) return;
    var _ua = navigator.userAgent || '';
    var _isAndroid = /Android/i.test(_ua);
    var _isIOS = /iPhone|iPad/i.test(_ua);
    var _currentUrl = window.location.href;
    // Android intent:// deep link - forces Chrome/system browser to open the URL directly
    var _intentUrl = _isAndroid
        ? 'intent://' + _currentUrl.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end'
        : null;
    var _openBtnHtml = _isAndroid
        ? '<a href="' + _intentUrl + '" style="display:block;width:100%;padding:12px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;text-decoration:none;font-size:0.9rem;box-sizing:border-box;text-align:center;margin-bottom:8px;">🌐 Open in Chrome</a>'
        : '';
        var _hint = _isIOS ? 'Tap the share icon (↑) → "Open in Safari"'
        : _isAndroid ? 'Tap ⋮ (menu) → "Open in Browser"'
        : 'Open this page in your default browser';

    var _modal = document.createElement('div');
    _modal.id = '_iabSignInModal';
    _modal.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,0.85);padding:0;';
    _modal.innerHTML =
        '<div id="_iabSignInBox" style="background:var(--bg-side,#1a1a2e);border-top:2px solid var(--accent);border-radius:24px 24px 0 0;padding:28px 24px 36px;max-width:440px;width:100%;max-height:90vh;overflow-y:auto;">' +
            '<div style="text-align:center;margin-bottom:20px;">' +
                '<div style="font-size:2.2rem;margin-bottom:8px;">₿</div>' +
                '<h3 style="color:var(--heading);font-size:1.1rem;font-weight:900;margin:0 0 6px;">Create Your Account</h3>' +
                '<p style="color:var(--text-muted);font-size:0.8rem;margin:0;line-height:1.5;">Use email sign-in below - it works right here.<br>Or open in your browser for Google/Twitter.</p>' +
            '</div>' +
            // Magic link section - works inside any IAB
            '<div style="background:rgba(247,147,26,0.07);border:1px solid rgba(247,147,26,0.25);border-radius:14px;padding:16px;margin-bottom:16px;">' +
                '<div style="font-size:0.78rem;font-weight:800;color:var(--accent);margin-bottom:10px;">✉️ Sign up / Sign in with Email</div>' +
                '<div style="display:flex;gap:8px;">' +
                    '<input id="_iabEmailInput" type="email" placeholder="your@email.com" autocomplete="email" style="flex:1;padding:11px 14px;background:var(--card-bg,#111);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-family:inherit;outline:none;box-sizing:border-box;">' +
                    '<button id="_iabSendBtn" onclick="window._iabSendMagicLink()" style="padding:11px 16px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;font-size:0.85rem;white-space:nowrap;">Send Link</button>' +
                '</div>' +
                '<div id="_iabEmailStatus" style="font-size:0.75rem;color:var(--text-muted);margin-top:8px;min-height:18px;">We\'ll email you a one-tap sign-in link.</div>' +
            '</div>' +
            // Divider
            '<div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">' +
                '<div style="flex:1;height:1px;background:var(--border);"></div>' +
                '<span style="font-size:0.72rem;color:var(--text-faint);">OR open in your browser for Google/Twitter</span>' +
                '<div style="flex:1;height:1px;background:var(--border);"></div>' +
            '</div>' +
            // Open in browser buttons
            _openBtnHtml +
            '<button onclick="(function(){var url=window.location.href;if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).then(function(){if(typeof showToast===\'function\')showToast(\'📋 Link copied! Paste in your browser.\');}).catch(function(){});}else{var ta=document.createElement(\'textarea\');ta.value=url;document.body.appendChild(ta);ta.select();try{document.execCommand(\'copy\');}catch(e){}document.body.removeChild(ta);if(typeof showToast===\'function\')showToast(\'📋 Link copied!\');}})()" style="width:100%;padding:12px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.3);border-radius:10px;color:var(--accent);font-weight:700;cursor:pointer;font-family:inherit;font-size:0.9rem;margin-bottom:8px;">📋 Copy Link</button>' +
            '<p style="font-size:0.72rem;color:var(--text-faint);text-align:center;margin:0 0 12px;">' + _hint + '</p>' +
            '<button onclick="document.getElementById(\'_iabSignInModal\').remove()" style="width:100%;padding:10px;background:none;border:1px solid var(--border);border-radius:10px;color:var(--text-muted);cursor:pointer;font-family:inherit;font-size:0.85rem;">Close</button>' +
        '</div>';
    document.body.appendChild(_modal);
    // Allow tap-on-backdrop to dismiss
    _modal.addEventListener('click', function(e) { if (e.target === _modal) _modal.remove(); });
    // Focus email input
    setTimeout(function() {
        var inp = document.getElementById('_iabEmailInput');
        if (inp) inp.focus();
    }, 100);
};

window._iabSendMagicLink = async function() {
    var input = document.getElementById('_iabEmailInput');
    var btn = document.getElementById('_iabSendBtn');
    var status = document.getElementById('_iabEmailStatus');
    if (!input) return;
    var email = input.value.trim();
    if (!email || !email.includes('@')) {
        if (status) status.innerHTML = '<span style="color:#ef4444;">Please enter a valid email address.</span>';
        if (input) input.style.borderColor = '#ef4444';
        return;
    }
    input.disabled = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    if (status) status.innerHTML = '<span style="color:var(--accent);">Sending magic link...</span>';
    window._captureSignupFormState && window._captureSignupFormState();
    var sent = await sendMagicLink(email);
    if (sent) {
        if (status) status.innerHTML = '<span style="color:#22c55e;">✅ Check your email! Tap the link to sign in.</span>';
        if (btn) { btn.textContent = '✅ Sent!'; }
        if (input) input.style.borderColor = '#22c55e';
    } else {
        if (status) status.innerHTML = '<span style="color:#ef4444;">Could not send - check your email address.</span>';
        input.disabled = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Send Link'; }
        if (input) input.style.borderColor = '#ef4444';
    }
};

function rememberAnonForRedirect(anonUser) {
    if (!anonUser || !anonUser.isAnonymous) return;
    localStorage.setItem('btc_anon_uid', anonUser.uid);
    db.collection('users').doc(anonUser.uid).get().then(function(doc) {
        if (doc.exists) localStorage.setItem('btc_anon_data', JSON.stringify(doc.data()));
    }).catch(function() {});
}

async function linkOrSignInPopup(provider) {
    var guest = auth.currentUser;
    if (guest && guest.isAnonymous && typeof guest.linkWithPopup === 'function') {
        try {
            var linked = await guest.linkWithPopup(provider);
            try { localStorage.removeItem('btc_guest_link'); } catch (e0) {}
            await _handleSignInResultGlobal(linked.user, null, null);
            return linked.user;
        } catch (linkErr) {
            if ((linkErr.code === 'auth/credential-already-in-use' || linkErr.code === 'auth/email-already-in-use') && linkErr.credential) {
                var signed = await auth.signInWithCredential(linkErr.credential);
                await _handleSignInResultGlobal(signed.user, guest.uid, null);
                return signed.user;
            }
            throw linkErr;
        }
    }
    var result = await auth.signInWithPopup(provider);
    await _handleSignInResultGlobal(result.user, null, null);
    return result.user;
}

async function redirectForProvider(provider) {
    var anonUser = auth.currentUser;
    rememberAnonForRedirect(anonUser);
    sessionStorage.setItem('btc_redirect_pending', '1');
    localStorage.setItem('btc_pwa_auth_pending', '1');
    if (anonUser && anonUser.isAnonymous && typeof anonUser.linkWithRedirect === 'function') {
        await anonUser.linkWithRedirect(provider);
        return;
    }
    await auth.signInWithRedirect(provider);
}

async function signInWithProvider(provider) {
    if (!checkRateLimit()) return;

    // In-app browsers can't do OAuth popups/redirects - show IAB-aware modal instead
    if (isInAppBrowser()) {
        window._showIABSignInModal();
        return;
    }

    // Strategy: Use popup on desktop (reliable), redirect on mobile/PWA.
    // Redirect loses session cross-domain but at least shows the Google sign-in page.
    // Popup on Android PWA causes redirect_uri_mismatch errors.
    var isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
    // Safari on desktop blocks popup postMessage via ITP — must use redirect
    var isSafariBrowser = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');

    // Android Chrome handles popups fine (no ITP) - only iOS Safari needs redirect
    var isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    if (isStandalone || isSafariBrowser || isIOS) {
        // Safari/iOS blocks popup postMessage via ITP - skip popup entirely and go straight to redirect.
        try {
            showToast('⏳ Opening sign-in...');
            await redirectForProvider(provider);
            return;
        } catch(e) {
            console.error('Mobile/Safari sign-in error:', e);
            showToast('Sign-in failed: ' + (e.message || 'Unknown error'));
            return;
        }
    }

    // Desktop: link the guest in place, then fall back to a popup sign-in.
    // Nothing is awaited before the popup, so the browser still allows it.
    try {
        await linkOrSignInPopup(provider);
    } catch(e) {
        console.error('Provider sign-in error:', e.code, e.message, e);

        // MFA required - user has phone 2FA enabled. Do not fall through to redirect.
        if (surfaceMfaRequired(e)) return;

        // Popup blocked, closed, or failed - fallback to redirect
        if (e.code === 'auth/popup-blocked' ||
            e.code === 'auth/cancelled-popup-request' ||
            e.code === 'auth/popup-closed-by-user' ||
            e.code === 'auth/internal-error') {
            try {
                showToast('⏳ Opening sign-in page...');
                await redirectForProvider(provider);
                return;
            } catch(redirectErr) {
                console.error('Redirect fallback also failed:', redirectErr);
                showToast('Sign-in failed. Please try a different browser.');
            }
            return;
        }

        // User intentionally closed popup - do nothing
        if (e.code === 'auth/popup-closed-by-user') return;

        var providerMsg = googleSignInErrorMessage(e);
        if (providerMsg) showToast(providerMsg);
    }
}

// Returning user: send magic link to sign back in
// ── "Trouble signing in?" dedicated recovery modal ───────────────────────
// Surfaces prominently below the sign-in form. Separate from the inline
// returningEmailInput so it's always findable even when buried under the
// sign-up fields.
window.showTroubleSigningIn = function() {
    var existing = document.getElementById('troubleSignInModal');
    if (existing) { existing.remove(); return; }

    var overlay = document.createElement('div');
    overlay.id = 'troubleSignInModal';
    var troubleZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);z-index:' + troubleZ + ';display:flex;align-items:center;justify-content:center;padding:20px;';
    overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

    overlay.innerHTML =
        '<div style="background:var(--bg-side,#0f0f1a);border:1px solid var(--border);border-radius:20px;padding:32px 24px;max-width:360px;width:100%;text-align:center;">' +
        '<div style="font-size:2.5rem;margin-bottom:8px;">🔑</div>' +
        '<div style="color:var(--heading,#fff);font-size:1.2rem;font-weight:800;margin-bottom:6px;">Trouble signing in?</div>' +
        '<div style="color:var(--text-muted,#aaa);font-size:0.875rem;line-height:1.5;margin-bottom:20px;">No worries — no password needed.<br>Enter your email and we\'ll send a fresh sign-in link instantly.</div>' +
        '<input type="email" id="troubleSignInEmail" placeholder="your@email.com" maxlength="100" autocomplete="email" onkeydown="if(event.key===\'Enter\')window._submitTroubleSignIn()" style="font-size:16px;padding:14px 18px;width:100%;background:var(--input-bg,#020617);border:1px solid var(--border);border-radius:10px;color:var(--text,#fff);font-family:inherit;outline:none;box-sizing:border-box;margin-bottom:10px;">' +
        '<button id="troubleSignInBtn" onclick="window._submitTroubleSignIn()" style="width:100%;padding:13px;background:linear-gradient(135deg,#f97316,#ea580c);color:#fff;border:none;border-radius:10px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:8px;">📧 Send Sign-In Link</button>' +
        '<div id="troubleSignInStatus" style="font-size:0.8rem;min-height:20px;color:var(--text-muted);"></div>' +
        '<button onclick="document.getElementById(\'troubleSignInModal\').remove()" style="margin-top:12px;background:none;border:none;color:var(--text-faint);font-size:0.8rem;cursor:pointer;font-family:inherit;">Close</button>' +
        '</div>';

    document.body.appendChild(overlay);
    setTimeout(function() {
        var inp = document.getElementById('troubleSignInEmail');
        if (inp) inp.focus();
    }, 100);
};

window._submitTroubleSignIn = async function() {
    var input  = document.getElementById('troubleSignInEmail');
    var btn    = document.getElementById('troubleSignInBtn');
    var status = document.getElementById('troubleSignInStatus');
    if (!input) return;
    var email = input.value.trim();
    if (!email || !email.includes('@') || !email.includes('.')) {
        if (status) status.innerHTML = '<span style="color:#ef4444;">Please enter a valid email address.</span>';
        input.style.borderColor = '#ef4444';
        return;
    }
    input.style.borderColor = '';
    input.disabled = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    if (status) status.innerHTML = '<span style="color:var(--accent);">Sending your link...</span>';

    var sent = await sendMagicLink(email);
    if (sent) {
        if (btn) btn.textContent = '✅ Link sent!';
        if (status) status.innerHTML = '<span style="color:#22c55e;">Check your inbox — tap the link to sign in. Check spam if you don\'t see it.</span>';
        // Auto-close after 4s
        setTimeout(function() {
            var m = document.getElementById('troubleSignInModal');
            if (m) m.remove();
        }, 4000);
    } else {
        input.disabled = false;
        if (btn) { btn.disabled = false; btn.textContent = '📧 Send Sign-In Link'; }
        if (status) status.innerHTML = '<span style="color:#ef4444;">Couldn\'t send — check the email and try again.</span>';
    }
};

window.sendReturningMagicLink = async function() {
    window._captureSignupFormState();
    var input = document.getElementById('returningEmailInput');
    if (!input) return;
    var email = input.value.trim();
    if (!email || !email.includes('@')) {
        showToast('📧 Please enter a valid email address');
        if (input) input.style.borderColor = '#ef4444';
        return;
    }
    input.disabled = true;
    var btn = input.nextElementSibling;
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    var sent = await sendMagicLink(email);
    if (sent) {
        showToast('📧 Magic link sent! Check your email to sign in.');
        if (btn) btn.textContent = '✅ Sent!';
        hideUsernamePrompt();
    } else {
        showToast('❌ Could not send magic link. Try again.');
        input.disabled = false;
        if (btn) { btn.disabled = false; btn.textContent = 'Send Link'; }
    }
};

// Send magic link email
async function sendMagicLink(email, opts) {
    var accountLink = !!(opts && opts.accountLink);
    var continueUrl = window.location.origin + window.location.pathname + '?signin_email=' + encodeURIComponent(email);
    if (accountLink) continueUrl += '&account_link=1';
    const actionCodeSettings = {
        // Embed email in URL so it works even when opened on a different device/browser.
        // account_link marks a link that must attach to the signed-in account.
        url: continueUrl,
        handleCodeInApp: true,
    };
    try {
        await auth.sendSignInLinkToEmail(email, actionCodeSettings);
        localStorage.setItem('btc_signin_email', email);
        try { localStorage.setItem('emailForSignIn', email); } catch (storeErr) {}
        return true;
    } catch(e) {
        console.log('Magic link error:', e);
        return false;
    }
}

// Load anonymous user from localStorage only - no Firestore reads
function hydrateAnonymousUser(uid) {
    return Promise.resolve(loadUser(uid)).then(function () {
        if (!currentUser || currentUser.uid !== uid || currentUser._isLocal) {
            loadUserLocal(uid);
            return;
        }
        if (currentUser.username || currentUser.introSeen === true) {
            if (window.btcOnboardingQueue) {
                try { window.btcOnboardingQueue.onSignedIn(); } catch (eQueue) {}
            }
        }
    }).catch(function () {
        loadUserLocal(uid);
    });
}
window.hydrateAnonymousUser = hydrateAnonymousUser;

function loadUserLocal(uid) {
    var localPoints = parseInt(localStorage.getItem('btc_points') || '0');
    var localChannels = JSON.parse(localStorage.getItem('btc_visited_channels') || '[]');
    currentUser = {
        uid: uid,
        points: localPoints,
        channelsVisited: localChannels.length,
        readChannels: localChannels,
        totalVisits: parseInt(localStorage.getItem('btc_total_visits') || '1'),
        streak: parseInt(localStorage.getItem('btc_streak') || '0'),
        lastVisit: localStorage.getItem('btc_last_visit') || '',
        _isLocal: true  // Flag: this user has no Firestore doc yet
    };
    rankingReady = true;
    window._badgesReady = true;
    if (typeof markVisibleBadgesReady === 'function') markVisibleBadgesReady(); window._hiddenBadgesReady = true;
    restoreVisitedUI();
    updateRankUI();
    _checkCapOnLoad();
    updateAuthButton();
    if (typeof renderProgressRings === 'function') renderProgressRings();
    if (typeof renderExplorationMap === 'function') renderExplorationMap();
    if (typeof renderUserWorldMap === 'function') renderUserWorldMap();
    startReadTimer();
}

function settleAdminClaim() {
    var user = auth && auth.currentUser;
    if (!user || user.isAnonymous || typeof user.getIdTokenResult !== 'function') {
        window._isAdminClaim = false;
        if (typeof syncHomeAdminBtn === 'function') syncHomeAdminBtn();
        return;
    }
    // The auth listener and loadUser both settle. One pass per uid per 5s.
    var nowMs = Date.now();
    if (window._adminClaimSettle && window._adminClaimSettle.uid === user.uid &&
        nowMs - window._adminClaimSettle.at < 5000) return;
    window._adminClaimSettle = { uid: user.uid, at: nowMs };
    var forcedLanded = false;
    function applyClaim(tokenResult) {
        // A late answer for an account that already signed out is dropped.
        if (!auth || auth.currentUser !== user) return;
        window._isAdminClaim = !!(tokenResult && tokenResult.claims && tokenResult.claims.admin === true);
        // Firestore's onSnapshot often fires from cache before the claim lands,
        // so own messages render with isAdmin=false and miss the pin button.
        if (window._isAdminClaim && window._chatAllMsgs && typeof renderChatMessages === 'function') {
            renderChatMessages(window._chatAllMsgs);
        }
        if (typeof syncHomeAdminBtn === 'function') syncHomeAdminBtn();
    }
    // Non-forced: uses the cached token when it is still valid.
    user.getIdTokenResult().then(function (tokenResult) {
        if (forcedLanded) return;
        applyClaim(tokenResult);
    }).catch(function () {
        if (!forcedLanded && auth && auth.currentUser === user) {
            window._isAdminClaim = false;
            if (typeof syncHomeAdminBtn === 'function') syncHomeAdminBtn();
        }
    });
    // Forced refresh stays off the UI path. It only corrects a stale admin claim.
    user.getIdTokenResult(true).then(function (tokenResult) {
        forcedLanded = true;
        applyClaim(tokenResult);
    }).catch(function () {});
}

// Home-page admin shortcut. Visible only when the Firebase custom claim
// admin is true (window._isAdminClaim, set from getIdTokenResult). Never email.
// It carries no admin data. Tapping re-checks the claim, then lazy-loads
// admin-panel.js, so non-admins never download the panel.
var HOME_ADMIN_PANEL_SRC = '/admin-panel.js?v=20261209_v2801';

function ensureHomeAdminBtnCss() {
    if (document.getElementById('homeAdminBtnCss')) return;
    var st = document.createElement('style');
    st.id = 'homeAdminBtnCss';
    st.textContent =
        '#homeAdminBtn{display:none;width:100%;box-sizing:border-box;margin:0 0 12px;min-height:58px;padding:10px 16px;border-radius:16px;border:2px solid #f7931a;background:linear-gradient(135deg,rgba(247,147,26,0.20),rgba(247,147,26,0.06));color:var(--heading,#fff);cursor:pointer;align-items:center;gap:12px;text-align:left;font-family:inherit;box-shadow:0 4px 16px rgba(247,147,26,0.18);-webkit-tap-highlight-color:transparent;touch-action:manipulation;}' +
        '#homeAdminBtn[data-on="1"]{display:flex;}' +
        '#homeAdminBtn .hab-ico{font-size:1.7rem;line-height:1;flex-shrink:0;}' +
        '#homeAdminBtn .hab-txt{display:flex;flex-direction:column;min-width:0;flex:1;}' +
        '#homeAdminBtn .hab-t{font-size:1.08rem;font-weight:900;letter-spacing:0.2px;}' +
        '#homeAdminBtn .hab-s{font-size:0.76rem;font-weight:600;color:var(--text-muted,#94a3b8);margin-top:2px;}' +
        '#homeAdminBtn .hab-go{font-size:1.3rem;font-weight:900;color:#f7931a;flex-shrink:0;}' +
        '#homeAdminBtn:hover,#homeAdminBtn:focus-visible{outline:3px solid rgba(247,147,26,0.45);outline-offset:2px;}' +
        '#homeAdminBtn:active{transform:scale(0.99);}' +
        '[data-theme="light"] #homeAdminBtn{background:linear-gradient(135deg,#fff4e6,#ffffff);color:#0f172a;box-shadow:0 4px 14px rgba(15,23,42,0.10);}' +
        '[data-theme="light"] #homeAdminBtn .hab-s{color:#475569;}';
    document.head.appendChild(st);
}

function loadHomeAdminPanel(done) {
    if (typeof window.bqOpenAdminPanel === 'function') { done(true); return; }
    var existing = document.getElementById('bqAdminPanelScript');
    if (existing) {
        existing.addEventListener('load', function () { done(typeof window.bqOpenAdminPanel === 'function'); });
        existing.addEventListener('error', function () { done(false); });
        return;
    }
    var s = document.createElement('script');
    s.id = 'bqAdminPanelScript';
    s.src = HOME_ADMIN_PANEL_SRC;
    s.async = true;
    s.onload = function () { done(typeof window.bqOpenAdminPanel === 'function'); };
    s.onerror = function () {
        if (s.parentNode) s.parentNode.removeChild(s);
        done(false);
    };
    document.head.appendChild(s);
}

// Fallback and shared helper: Settings > Account > Admin mounts.
function openSettingsAdminSection(targetId) {
    if (window._isAdminClaim !== true) return;
    if (typeof showSettings === 'function') showSettings();
    setTimeout(function () {
        if (typeof showSettingsPage === 'function') showSettingsPage('account');
        setTimeout(function () {
            var peers = document.getElementById('peersSectionContent');
            if (peers) peers.style.display = 'block';
            var target = (targetId && document.getElementById(targetId)) ||
                document.getElementById('settingsAdminSection');
            if (target && typeof target.scrollIntoView === 'function') {
                try { target.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
                catch (e) { target.scrollIntoView(true); }
            }
        }, 220);
    }, 80);
}
window.openSettingsAdminSection = openSettingsAdminSection;

function openHomeAdminTools() {
    var user = (typeof auth !== 'undefined' && auth) ? auth.currentUser : null;
    if (!user || user.isAnonymous || typeof user.getIdTokenResult !== 'function') return;
    user.getIdTokenResult().then(function (tokenResult) {
        var ok = !!(tokenResult && tokenResult.claims && tokenResult.claims.admin === true);
        window._isAdminClaim = ok;
        if (typeof syncHomeAdminBtn === 'function') syncHomeAdminBtn();
        if (!ok) return;
        loadHomeAdminPanel(function (loaded) {
            if (loaded && window._isAdminClaim === true) window.bqOpenAdminPanel();
            else openSettingsAdminSection('settingsAdminSection');
        });
    }).catch(function () {});
}
window.openHomeAdminTools = openHomeAdminTools;

function syncHomeAdminBtn() {
    ensureHomeAdminBtnCss();
    var home = document.getElementById('home');
    if (!home) return;
    var btn = document.getElementById('homeAdminBtn');
    var isAdmin = window._isAdminClaim === true;
    if (!isAdmin) {
        if (btn) {
            btn.setAttribute('data-on', '0');
            btn.style.display = 'none';
            if (btn.parentNode) btn.parentNode.removeChild(btn);
        }
        if (typeof window.bqCloseAdminPanel === 'function') window.bqCloseAdminPanel();
        return;
    }
    if (!btn) {
        btn = document.createElement('button');
        btn.id = 'homeAdminBtn';
        btn.type = 'button';
        btn.setAttribute('aria-label', 'Admin tools');
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.title = 'Admin tools: only admin accounts see this';
        btn.innerHTML = '<span class="hab-ico" aria-hidden="true">\uD83D\uDEE1\uFE0F</span>' +
            '<span class="hab-txt"><span class="hab-t">Admin tools</span>' +
            '<span class="hab-s">Every admin control in one place, with tips</span></span>' +
            '<span class="hab-go" aria-hidden="true">\u203A</span>';
        btn.addEventListener('click', function (ev) {
            if (ev && ev.preventDefault) ev.preventDefault();
            openHomeAdminTools();
        });
        // In the normal flow at the top of the home column, so it never sits
        // under the pot of sats or the floating buttons.
        var host = document.querySelector('#home .home-inner') || home;
        var before = document.getElementById('homeWalletStrip');
        if (before && before.parentNode === host) host.insertBefore(btn, before);
        else host.insertBefore(btn, host.firstChild || null);
    }
    btn.setAttribute('data-on', '1');
    btn.style.display = 'flex';
}
window.syncHomeAdminBtn = syncHomeAdminBtn;

async function loadUser(uid, prefetchedDoc) {
    const doc = prefetchedDoc || await db.collection('users').doc(uid).get();
    var docSaysTotp = false;
    if (doc.exists) {
        currentUser = { uid, ...doc.data() };
        docSaysTotp = !!(currentUser && currentUser.totpEnabled);
        // Cache profile for instant next-load. The display snapshot is a separate,
        // non-sensitive projection and is not allowed to grant anything.
        // twoFa is explicit: true, false, or left unknown when the doc has no flag.
        saveProfileCache(uid, doc.data());
        // Authenticator accounts do not get a display snapshot or a live
        // Settings button until _serverTotpAllows returns true below.
        if (auth.currentUser && !auth.currentUser.isAnonymous && currentUser.totpEnabled && !totpVerifiedFor(uid)) {
            window._btcTotpHold = true;
            holdAuthDisplayForTotp(uid);
        } else {
            // Recovery and a stale "2FA on" cache both land here once the
            // profile no longer has totpEnabled. Drop the hold before the
            // button paint, or Settings stays blocked for this page load.
            if (!currentUser.totpEnabled) clearTotpHold();
            publishAuthDisplay(uid, doc.data());
            updateAuthButton();
        }
    }
    // Admin chrome reads the cached token. A forced refresh always waits on
    // the network and used to sit in front of this profile UI. Server-side
    // checks still verify the live token on each callable.
    settleAdminClaim();
    if (doc.exists) {
        // TOS check — show acceptance modal if user hasn't accepted current version
        if (currentUser && !auth.currentUser.isAnonymous && currentUser.tosVersion !== TOS_CURRENT_VERSION) {
            _showTosModal();
        } else if (window.btcOnboardingQueue) {
            window.btcOnboardingQueue.skip('terms');
        }

        // Authenticator gate. The server, not a localStorage flag, decides.
        // Phone sign-in is enforced by Firebase before we get here.
        // 2FA accounts still wait here. Everyone else paints, then the same
        // check finishes in parallel and hides the profile if it is blocked.
        var fastTotp = null;
        if (!auth.currentUser.isAnonymous) {
            if (docSaysTotp) {
                var gateOpen = await window._serverTotpAllows(auth.currentUser.uid);
                if (!gateOpen) {
                    window._btcTotpHold = true;
                    clearTotpVerified();
                    holdAuthDisplayForTotp(auth.currentUser.uid);
                    _showTotpSignInChallenge();
                    return;
                }
                // A passing server check means this session may use the account.
                // That includes a recovery code that just turned 2FA off, so the
                // hold clears even when totpEnabled is already false.
                clearTotpHold();
                if (!currentUser && doc && doc.exists) currentUser = { uid: uid, ...doc.data() };
                if (currentUser && currentUser.totpEnabled) noteTotpVerified(auth.currentUser.uid);
                publishAuthDisplay(uid, currentUser);
                updateAuthButton();
            } else {
                fastTotp = watchProfileTotp(auth.currentUser.uid);
                rankingReady = true;
                updateRankUI();
                scheduleAccountEmailSync(uid);
            }
        }
        if (fastTotp) {
            var fastOpen = true;
            try { fastOpen = await fastTotp.promise; }
            catch (fastErr) { fastOpen = true; }
            if (!fastTotp.live()) return;
            if (!fastOpen) {
                window._btcTotpHold = true;
                clearTotpVerified();
                holdAuthDisplayForTotp(uid);
                _showTotpSignInChallenge();
                return;
            }
            clearTotpHold();
        }
        window._myPeers = new Set(currentUser.peers || []);
        // Restore visited channels so we don't re-award
        if (currentUser.visitedChannelsList) {
            currentUser.visitedChannelsList.forEach(ch => allTimeChannels.add(ch));
        }

        const isRealUser = auth.currentUser && !auth.currentUser.isAnonymous;

        // Sync read checkmarks: for real users, use Firebase as source of truth
        // visitedChannelsList is the authoritative field (written by awardPoints CF via arrayUnion)
        // readChannels is the legacy field - union both for backward compat
        var _fbRead = [...new Set([
            ...(Array.isArray(currentUser.visitedChannelsList) ? currentUser.visitedChannelsList : []),
            ...(Array.isArray(currentUser.readChannels) ? currentUser.readChannels : [])
        ])];
        if (_fbRead.length > 0) {
            if (isRealUser) {
                localStorage.setItem('btc_visited_channels', JSON.stringify(_fbRead));
            } else {
                let local = JSON.parse(localStorage.getItem('btc_visited_channels') || '[]');
                let merged = [...new Set([...local, ..._fbRead])];
                localStorage.setItem('btc_visited_channels', JSON.stringify(merged));
            }
            restoreVisitedUI();
        } else if (isRealUser) {
            // Real user with nothing in Firebase yet - clear local
            localStorage.setItem('btc_visited_channels', '[]');
            restoreVisitedUI();
        }

        // Sync spinCount: take the max of Firebase and localStorage so badge dedup
        // survives cache clears, new devices, and early-fire race conditions.
        if (isRealUser && currentUser.spinCount) {
            var _lsSpinCount = parseInt(localStorage.getItem('btc_spin_count') || '0');
            var _mergedSpinCount = Math.max(_lsSpinCount, currentUser.spinCount);
            if (_mergedSpinCount !== _lsSpinCount) {
                localStorage.setItem('btc_spin_count', String(_mergedSpinCount));
            }
        }

        // Sync favorites: for real users, use Firebase as source of truth
        if (currentUser.favorites) {
            if (isRealUser) {
                localStorage.setItem('btc_favs', JSON.stringify(currentUser.favorites));
            } else {
                let localFavs = JSON.parse(localStorage.getItem('btc_favs') || '[]');
                let mergedFavs = [...new Set([...localFavs, ...currentUser.favorites])];
                localStorage.setItem('btc_favs', JSON.stringify(mergedFavs));
            }
            if (typeof renderFavs === 'function') renderFavs();
        } else if (isRealUser) {
            localStorage.setItem('btc_favs', '[]');
            if (typeof renderFavs === 'function') renderFavs();
        }
        // Sync bookmarks: for real users, use Firebase as source of truth
        if (currentUser.bookmarks) {
            if (isRealUser) {
                localStorage.setItem('btc_bookmarks', JSON.stringify(currentUser.bookmarks));
            } else {
                let localBm = JSON.parse(localStorage.getItem('btc_bookmarks') || '[]');
                let mergedBm = currentUser.bookmarks.concat(localBm.filter(function(b) {
                    return !currentUser.bookmarks.some(function(fb) { return fb.channel === b.channel && fb.idx === b.idx; });
                }));
                localStorage.setItem('btc_bookmarks', JSON.stringify(mergedBm));
            }
            if (typeof renderFavs === 'function') renderFavs();
        } else if (isRealUser) {
            // No bookmarks in Firebase yet - push local ones up if any exist
            var _localBm = JSON.parse(localStorage.getItem('btc_bookmarks') || '[]');
            if (_localBm.length > 0 && db && auth.currentUser) {
                db.collection('users').doc(auth.currentUser.uid).update({ bookmarks: _localBm }).catch(function() {});
            }
        }

        // Cache username in localStorage for PVP and other modules
        if (currentUser.username) {
            localStorage.setItem('btc_username', currentUser.username);
        }

        // One-time migration: set bestStreak if not present (now handled by recordDailyVisit CF)
        if (currentUser.streak > 0 && !currentUser.bestStreak) {
            currentUser.bestStreak = currentUser.streak;
        }

        rankingReady = true;
        if (typeof window._promptAuthenticatorIfStale === 'function') window._promptAuthenticatorIfStale();
        updateRankUI();
        scheduleAccountEmailSync(uid);
        if (typeof renderProgressRings === 'function') renderProgressRings();
        awardVisitPoints();
        startReadTimer();

        // Restore flex completions from server (signed-in users only)
        if (isRealUser && typeof window._flexRestoreFromServer === 'function') {
            window._flexRestoreFromServer(uid);
        }

        // Update high-res lastActive timestamp for DAU tracking
        if (!auth.currentUser.isAnonymous) {
            db.collection('users').doc(uid).update({
                lastActive: firebase.firestore.FieldValue.serverTimestamp()
            }).catch(function() {});
        }

        // Restore badges and scholar status from Firebase
        if (isRealUser) {
            if (currentUser.hiddenBadges) {
                // Merge Firebase hidden badges into localStorage (don't replace - avoids losing locally-earned badges)
                var existingHidden = JSON.parse(localStorage.getItem('btc_hidden_badges') || '[]');
                var mergedHidden = [...new Set([...existingHidden, ...currentUser.hiddenBadges])];
                localStorage.setItem('btc_hidden_badges', JSON.stringify(mergedHidden));
            }
            // Merge donation badges (awarded server-side by donatePoints CF)
            if (currentUser.donationBadges && currentUser.donationBadges.length > 0) {
                var existingHidden2 = JSON.parse(localStorage.getItem('btc_hidden_badges') || '[]');
                var mergedHidden2 = [...new Set([...existingHidden2, ...currentUser.donationBadges])];
                localStorage.setItem('btc_hidden_badges', JSON.stringify(mergedHidden2));
            }
            if (currentUser.visibleBadges) {
                // Merge Firebase badges into localStorage
                var existing = JSON.parse(localStorage.getItem('btc_badges') || '[]');
                var merged = [...new Set([...existing, ...currentUser.visibleBadges])];
                localStorage.setItem('btc_badges', JSON.stringify(merged));
            }
            // Mark onboarding complete when the server flag is set, or when this
            // account was created before the questions-first release.
            if (currentUser.introSeen) {
                try {
                    localStorage.setItem('btc_onboarding_done', 'true');
                    localStorage.setItem('btc_intro_seen', '1');
                } catch(e) {}
            } else if (typeof bqJoinDateMs === 'function' && bqJoinDateMs(currentUser.created) && bqJoinDateMs(currentUser.created) < (window.BQ_QUESTIONS_FIRST_SHIP_MS || Date.UTC(2026, 10, 20, 0, 7, 0))) {
                try {
                    localStorage.setItem('btc_onboarding_done', 'true');
                    localStorage.setItem('btc_intro_seen', '1');
                } catch(e) {}
                try { firebase.functions().httpsCallable('markIntroSeen')({}).catch(function () {}); } catch (eMark) {}
            }
            if (typeof tryLinkGuest === 'function') { tryLinkGuest().catch(function () {}); }
            if (typeof window.flushOnboardingClaims === 'function') window.flushOnboardingClaims();
            // Restore SF window streak from Firestore so speed boost survives new-device login
            if (typeof currentUser.sfWindowStreak === 'number') {
                try { localStorage.setItem('btc_sf_window_streak', String(currentUser.sfWindowStreak)); } catch(e) {}
            }
            // Restore Nacho Quest state from Firestore so mid-quest progress survives new-device login
            if (currentUser.nachoQuestDone || (currentUser.onboardingQuest && currentUser.onboardingQuest.complete)) {
                try {
                    localStorage.setItem('btc_onboarding_quest_done', '1');
                    localStorage.removeItem('btc_onboarding_active');
                } catch(e) {}
            } else if (currentUser.nachoQuestActive && typeof currentUser.nachoQuestStep === 'number') {
                // Quest is in progress - restore step so they resume where they left off
                try {
                    localStorage.setItem('btc_onboarding_active', '1');
                    localStorage.setItem('btc_onboarding_step', String(currentUser.nachoQuestStep));
                } catch(e) {}
                // Resume quest UI now that state is restored (init() already ran before auth settled)
                setTimeout(function() {
                    if (typeof window.isNachoQuestActive === 'function' && window.isNachoQuestActive() &&
                        typeof window.isNachoQuestDone === 'function' && !window.isNachoQuestDone()) {
                        if (typeof window._showNachoQuestPill === 'function') window._showNachoQuestPill();
                        if (typeof window.startNachoQuestDetection === 'function') window.startNachoQuestDetection();
                    }
                }, 1000);
            }

            if (currentUser.spinClosetItems) {
                var existingItems = JSON.parse(localStorage.getItem('btc_spin_closet_items') || '[]');
                var mergedItems = [...new Set([...existingItems, ...currentUser.spinClosetItems])];
                localStorage.setItem('btc_spin_closet_items', JSON.stringify(mergedItems));
            }
            if (typeof window.refreshScholarFromProfile === 'function') window.refreshScholarFromProfile(currentUser);
            // Restore milestone/celebration state from Firestore (prevents re-triggering)
            if (currentUser.nachoMilestones) {
                localStorage.setItem('btc_nacho_q_milestones', JSON.stringify(currentUser.nachoMilestones));
            }
            if (currentUser.celebratedState) {
                var cs = currentUser.celebratedState;
                if (cs.nachoMilestones) localStorage.setItem('btc_nacho_milestones', JSON.stringify(cs.nachoMilestones));
                if (cs.nachoCatComplete) localStorage.setItem('btc_nacho_cat_complete', JSON.stringify(cs.nachoCatComplete));
                if (cs.nachoLevelCelebrated) localStorage.setItem('btc_nacho_level_celebrated', JSON.stringify(cs.nachoLevelCelebrated));
                if (cs.nachoItemsNotified) localStorage.setItem('btc_nacho_items_notified', JSON.stringify(cs.nachoItemsNotified));
            }
            // Restore Nacho interaction counts - use max of Firebase vs localStorage
            if (currentUser.nachoInteractions) {
                var localInteractions = parseInt(localStorage.getItem('btc_nacho_interactions') || '0');
                var fbInteractions = currentUser.nachoInteractions || 0;
                localStorage.setItem('btc_nacho_interactions', Math.max(localInteractions, fbInteractions).toString());
            }
            if (currentUser.nachoQuestions) {
                var localQuestions = parseInt(localStorage.getItem('btc_nacho_questions') || '0');
                var fbQuestions = currentUser.nachoQuestions || 0;
                localStorage.setItem('btc_nacho_questions', Math.max(localQuestions, fbQuestions).toString());
            }

            // ── Badge counter sync (bidirectional: local ↔ Firestore) ─────────────────
            // Syncs the ~30 localStorage counters that badge checks read but that were
            // previously never persisted to Firestore. On a new device they're empty,
            // causing badges to vanish until the user re-performs the actions.
            // Strategy: max-merge numeric (take higher), min-merge best hash,
            // any-true-wins for booleans, union for arrays.
            // Fire-and-forget push: only writes fields where local > server.
            (function() {
                var _bc = (currentUser.badgeCounters && typeof currentUser.badgeCounters === 'object')
                    ? currentUser.badgeCounters : {};
                var _bcPatch = {};

                // Generic numeric max-merge helper
                function _syncNum(lsKey, bcKey) {
                    var local = parseInt(localStorage.getItem(lsKey) || '0') || 0;
                    var server = parseInt(_bc[bcKey] || '0') || 0;
                    var merged = Math.max(local, server);
                    if (merged > local) localStorage.setItem(lsKey, String(merged));
                    if (merged > server) _bcPatch['badgeCounters.' + bcKey] = merged;
                }

                // Boolean any-true-wins helper (localStorage value is a string like 'true')
                function _syncFlag(lsKey, bcKey, lsVal) {
                    var local = localStorage.getItem(lsKey) === lsVal;
                    var server = !!_bc[bcKey];
                    if (local || server) {
                        if (!local) localStorage.setItem(lsKey, lsVal);
                        if (!server) _bcPatch['badgeCounters.' + bcKey] = true;
                    }
                }

                // Numeric counters
                _syncNum('btc_chat_msgs',              'chatMsgs');
                _syncNum('btc_tctv_watch_time',        'tctvWatchTime');
                _syncNum('btc_tctv_channel_switches',  'tctvChannelSwitches');
                _syncNum('btc_dj_sets',               'djSets');
                _syncNum('btc_dj_songs',              'djSongs');
                _syncNum('btc_dj_listens',            'djListens');
                _syncNum('btc_beats_uploads',         'beatsUploads');
                _syncNum('btc_beats_play_count',      'beatsPlayCount');
                _syncNum('btc_tips_sent',             'tipsSent');
                _syncNum('btc_tips_total_sats',       'tipsTotalSats');
                // users.tipsReceived is the only source of truth for received
                // tips (server-confirmed payments). Do not max-merge the old
                // localStorage counter, and never write that count back.
                var _tipsRecv = parseInt(currentUser.tipsReceived, 10);
                if (!isFinite(_tipsRecv) || _tipsRecv < 0) _tipsRecv = 0;
                try { localStorage.setItem('btc_tips_received', String(_tipsRecv)); } catch (eTipsRecv) {}
                _syncNum('btc_sf_hashes',             'sfHashes');
                _syncNum('btc_sf_activations',        'sfActivations');
                _syncNum('btc_sf_lucky_count',        'sfLuckyCount');
                _syncNum('btc_sf_unlucky_count',      'sfUnluckyCount');
                _syncNum('btc_raid_bosses_defeated',  'raidBossesDefeated');
                _syncNum('btc_spin_streak',           'spinStreak');
                _syncNum('btc_chat_reactions',        'chatReactions');
                _syncNum('btc_dms_sent',              'dmsSent');
                _syncNum('btc_irl_attended',          'irlAttended');
                _syncNum('btc_irl_hosted',            'irlHosted');

                // Best hash: min-merge (lower is better)
                var _lsBestHash  = parseInt(localStorage.getItem('btc_sf_best_hash') || '999999999') || 999999999;
                var _fbBestHash  = parseInt(_bc.sfBestHash || '999999999') || 999999999;
                var _mergedBest  = Math.min(_lsBestHash, _fbBestHash);
                if (_mergedBest < _lsBestHash) localStorage.setItem('btc_sf_best_hash', String(_mergedBest));
                if (_mergedBest < _fbBestHash) _bcPatch['badgeCounters.sfBestHash'] = _mergedBest;

                // Boolean flags (any true wins)
                _syncFlag('btc_sf_solved_block',     'sfSolvedBlock',      'true');
                _syncFlag('btc_spin_hit_rare',        'spinHitRare',        'true');
                _syncFlag('btc_lightning_setup',      'lightningSetup',     'true');
                _syncFlag('btc_fp_completed',         'fpCompleted',        'true');
                _syncFlag('btc_nacho_eli5',           'nachoEli5',          'true');
                _syncFlag('btc_nacho_story_awarded',  'nachoStoryAwarded',  'true');

                // Trail array: union of local + server
                try {
                    var _lsTrails    = JSON.parse(localStorage.getItem('btc_trail_passed') || '[]');
                    var _fbTrails    = Array.isArray(_bc.trailsPassed) ? _bc.trailsPassed : [];
                    var _allTrails   = [...new Set([..._lsTrails, ..._fbTrails])];
                    if (_allTrails.length > _lsTrails.length) {
                        localStorage.setItem('btc_trail_passed', JSON.stringify(_allTrails));
                    }
                    if (_allTrails.length > _fbTrails.length) {
                        _bcPatch['badgeCounters.trailsPassed'] = _allTrails;
                    }
                } catch(e) {}

                // Beats liked: store count; on new device restore a count-only sentinel
                // (we can't restore the exact liked track IDs, but badge checks use .length)
                try {
                    var _lsLiked = JSON.parse(localStorage.getItem('btc_beats_liked') || '[]');
                    var _fbLikedCount = parseInt(_bc.beatsLikedCount || '0') || 0;
                    if (_lsLiked.length > _fbLikedCount) {
                        _bcPatch['badgeCounters.beatsLikedCount'] = _lsLiked.length;
                    } else if (_fbLikedCount > _lsLiked.length && _lsLiked.length === 0) {
                        // New device with no likes recorded — restore count as placeholder entries
                        // so badge checks (array.length >= N) still evaluate correctly.
                        var _restored = [];
                        for (var _i = 0; _i < _fbLikedCount; _i++) _restored.push('__restored__');
                        localStorage.setItem('btc_beats_liked', JSON.stringify(_restored));
                    }
                } catch(e) {}

                // Market saved: same pattern
                try {
                    var _lsMarket = JSON.parse(localStorage.getItem('btc_market_saved') || '[]');
                    var _fbMarketCount = parseInt(_bc.marketSavedCount || '0') || 0;
                    if (_lsMarket.length > _fbMarketCount) {
                        _bcPatch['badgeCounters.marketSavedCount'] = _lsMarket.length;
                    } else if (_fbMarketCount > _lsMarket.length && _lsMarket.length === 0) {
                        var _restoredMarket = [];
                        for (var _j = 0; _j < _fbMarketCount; _j++) _restoredMarket.push('__restored__');
                        localStorage.setItem('btc_market_saved', JSON.stringify(_restoredMarket));
                    }
                } catch(e) {}

                // Push any counters where local > server (fire-and-forget, non-fatal)
                if (Object.keys(_bcPatch).length > 0) {
                    /* badgeCounters is server-owned */
                }
            })();
        }

        // Sync PVP stats: Firestore is always source of truth (prevents cross-account bleed on same device)
        localStorage.setItem('btc_pvp_wins', String(currentUser.pvpWins || 0));
        localStorage.setItem('btc_pvp_losses', String(currentUser.pvpLosses || 0));

        // ===== LEADERBOARD REWARD LOGIN TOAST =====
        // If this user has pending leaderboard ticket rewards, show a toast + clear the flag
        if (isRealUser && Array.isArray(currentUser.pendingLeaderboardReward) && currentUser.pendingLeaderboardReward.length > 0) {
            var _pendingRewards = currentUser.pendingLeaderboardReward;
            // Clear the flag immediately so it only shows once
            db.collection('users').doc(uid).update({
                pendingLeaderboardReward: firebase.firestore.FieldValue.delete()
            }).catch(function() {});
            // Show celebration after a short delay (let the page settle)
            setTimeout(function() {
                _pendingRewards.forEach(function(reward) {
                    if (!reward || !reward.tickets) return;
                    // Big celebration modal for leaderboard wins
                    if (typeof window.showCelebration === 'function') {
                        window.showCelebration({
                            emoji: '🏆',
                            title: 'Leaderboard Winner!',
                            message: reward.reason || 'You finished in the Top 10!',
                            rewards: [{ label: reward.tickets.toLocaleString(), sub: 'ORANGE TICKETS 🎫', color: '#f7931a' }],
                            btnText: 'Claim! 🎫'
                        });
                    } else {
                        if (typeof showToast === 'function') {
                            showToast('🏆 ' + (reward.reason || 'Leaderboard reward') + ': +' + reward.tickets + ' 🎫 Orange Tickets!');
                        }
                    }
                });
            }, 2500);
        }

            // Restore Nacho nickname from Firestore
            if (currentUser.nachoNickname) {
                localStorage.setItem('btc_nacho_nickname', currentUser.nachoNickname);
                if (typeof updateNachoNameUI === 'function') updateNachoNameUI(currentUser.nachoNickname);
            }

        // Restore engagement data from Firebase (cross-device sync)
        if (isRealUser) {
            if (currentUser.lastSpinDate) {
                var localSpin = localStorage.getItem('btc_last_spin') || '';
                if (currentUser.lastSpinDate > localSpin) {
                    localStorage.setItem('btc_last_spin', currentUser.lastSpinDate);
                }
                // Sync to btc_last_spin_date using UTC ISO date - matches server format
                // (Do NOT use toDateString() - it causes timezone mismatch with server's ISO date)
                var todayUTC = new Date().toISOString().split('T')[0];
                if (currentUser.lastSpinDate === todayUTC) {
                    localStorage.setItem('btc_last_spin_date', todayUTC);
                }
                if (typeof updateSpinBanner === 'function') updateSpinBanner();
            }
            if (currentUser.prediction) {
                var localPred = localStorage.getItem('btc_prediction');
                if (!localPred) {
                    localStorage.setItem('btc_prediction', JSON.stringify(currentUser.prediction));
                }
            }
            if (currentUser.nachoStoryDays && Array.isArray(currentUser.nachoStoryDays)) {
                // Bundle-only work stays off this stack. A throw here used to
                // skip updateAuthButton() when auth resolved before the bundle.
                var _storyDays = currentUser.nachoStoryDays;
                whenBundleReady(function () { mergeStoredStoryDays(_storyDays); });
            }
            if (currentUser.nachoStoryProgress) {
                var localStory = parseInt(localStorage.getItem('btc_nacho_story_highest') || '0');
                if (currentUser.nachoStoryProgress > localStory) {
                    localStorage.setItem('btc_nacho_story_highest', currentUser.nachoStoryProgress.toString());
                }
            }
            if (currentUser.nachoStoryDate) {
                var localStoryDate = localStorage.getItem('btc_nacho_story_date') || '';
                if (currentUser.nachoStoryDate > localStoryDate) {
                    localStorage.setItem('btc_nacho_story_date', currentUser.nachoStoryDate);
                }
            }
        }

        // Badges are now safe to check - Firebase data has been restored
        window._badgesReady = true;
        if (typeof markVisibleBadgesReady === 'function') markVisibleBadgesReady(); window._hiddenBadgesReady = true;

        // Set current level BEFORE enabling level-up detection
        // This prevents false level-ups from 0→current on first load
        var initLv = getLevel(currentUser.points || 0);
        lastLevelName = initLv.name;
        lastLevelMin = initLv.min;
        if (!localStorage.getItem('btc_highest_level_seen')) {
            localStorage.setItem('btc_highest_level_seen', initLv.min.toString());
        }
        // Now safe to detect level-ups (initial data loaded)
        setTimeout(function() { levelUpReady = true; }, 3000);

        // Refresh exploration map and home page elements
        if (typeof renderExplorationMap === 'function') renderExplorationMap();
        if (typeof renderUserWorldMap === 'function') renderUserWorldMap();
        if (typeof showContinueReading === 'function') showContinueReading();

        // Clear a stale local name before the auth button reads it.
        maybeShowUsernameRepick();
        updateAuthButton();

        // Initialize Orange Tickets system
        if (typeof onUserLoadedTickets === 'function') onUserLoadedTickets();
        // Initialize messaging (presence + unread polling)
        if (typeof initMessaging === 'function') initMessaging();

    } else {
        // User exists in auth but not in Firestore - recreate their doc
        const user = auth.currentUser;
        if (user && !user.isAnonymous) {
            const newData = clientCreatePayload({});
            await db.collection('users').doc(uid).set(newData);
            setTimeout(showNewAccountNamePrompt, 400);
            currentUser = { uid, ...newData };
            rankingReady = true;
            window._badgesReady = true;
        if (typeof markVisibleBadgesReady === "function") markVisibleBadgesReady(); window._hiddenBadgesReady = true;
            updateRankUI();
            updateAuthButton();
        }
    }
}

// Track if button was ever set to "signed in" state - never downgrade once set
var _authBtnSignedIn = false;

function homeSignedInNow() {
    // Account A was cleared and B's profile is not in yet. Keep the guest home.
    if (window._btcHoldGuestUntilProfile && !(typeof currentUser !== 'undefined' && currentUser)) return false;
    var fu = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser : null;
    // A guest battle name (displayName or localStorage) is not a signed-in account.
    // The wallet strip and claimable-sats tile require a real, non-anonymous Firebase user.
    return !!(fu && !fu.isAnonymous);
}

// Strip numbers come only from server-maintained counters.
function satsHomeSnapshot(user) {
    var u = user || {};
    var math = (typeof window.claimableSats === 'function')
        ? window.claimableSats(u)
        : displayClaimableMath(u);
    var address = String(u.lightning || u.lightningAddress || '').trim();
    var anon = true;
    var emailOk = false;
    var ageDays = 0;
    var channels = 0;
    if (Array.isArray(u.visitedChannelsList)) channels = u.visitedChannelsList.length;
    else if (Array.isArray(u.readChannels)) channels = u.readChannels.length;
    else if (u.readChannels && typeof u.readChannels === 'object') channels = Object.keys(u.readChannels).length;
    if (typeof auth !== 'undefined' && auth && auth.currentUser) {
        var fu = auth.currentUser;
        anon = !!fu.isAnonymous;
        emailOk = !!(fu.email && fu.emailVerified);
        var created = fu.metadata && fu.metadata.creationTime ? new Date(fu.metadata.creationTime) : null;
        ageDays = created ? Math.floor((Date.now() - created.getTime()) / 86400000) : 0;
    }
    if (channels === 0) {
        try {
            var localList = JSON.parse(localStorage.getItem('btc_visited_channels') || '[]');
            if (Array.isArray(localList) && localList.length > channels) channels = localList.length;
        } catch (e) {}
    }
    var lastClaim = u.lastSatsClaim || null;
    var onCooldown = false;
    if (lastClaim) {
        var claimMs = lastClaim.seconds ? lastClaim.seconds * 1000 : new Date(lastClaim).getTime();
        if (claimMs && Date.now() < claimMs + 24 * 60 * 60 * 1000) onCooldown = true;
    }
    var checks = [!anon, emailOk, ageDays >= 7, channels >= 10, math.claimable >= 100];
    var met = 0;
    for (var i = 0; i < checks.length; i++) if (checks[i]) met++;
    return {
        claimable: math.claimable,
        balance: math.balance,
        lifetimeLeft: math.lifetimeLeft,
        cap: math.cap,
        address: address,
        canClaim: met === checks.length && !onCooldown && !!address,
        onCooldown: onCooldown,
        checksMet: met,
        checksTotal: checks.length
    };
}
window.satsHomeSnapshot = satsHomeSnapshot;

function referralTierApi() {
    if (typeof referralTiers !== 'undefined' && referralTiers) return referralTiers;
    if (typeof window !== 'undefined' && window.referralTiers) return window.referralTiers;
    return null;
}

function referralPointsLabel() {
    var api = referralTierApi();
    var n = api && api.MAXI_RANK_POINTS ? api.MAXI_RANK_POINTS : 2140;
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Display count is the server field only. A missing field paints as 0.
function serverMaxiReferralCount(user) {
    var api = referralTierApi();
    var raw = user && user.referralMaxiCount;
    if (api && typeof api.normalizeCount === 'function') return api.normalizeCount(raw);
    var n = Math.floor(Number(raw));
    if (!isFinite(n) || n < 0) return 0;
    return n;
}
window.serverMaxiReferralCount = serverMaxiReferralCount;

function invitedReferralCount(user) {
    var n = Math.floor(Number(user && user.referralInvited));
    if (!isFinite(n) || n < 0) return 0;
    return n;
}

var _homeInvitedCount = 0;
var _homeMaxiCount = 0;
var _homeReachedCount = 0;
var _homeQualifiesCount = 0;
var _homeJoinedBeforeCount = 0;

function serverReachedReferralCount(user) {
    var raw = user && user.referralMaxiReachedCount;
    var n = Math.floor(Number(raw));
    if (!isFinite(n) || n < 0) return 0;
    return n;
}
window.serverReachedReferralCount = serverReachedReferralCount;

function paintInviteTier(count, invited, reached, qualifies, joinedBefore) {
    var api = referralTierApi();
    var n = (api && typeof api.normalizeCount === 'function') ? api.normalizeCount(count) : (Number(count) || 0);
    var progress = (api && typeof api.tierProgress === 'function') ? api.tierProgress(n) : {
        tierLabel: '—',
        countText: (n === 1 ? '1 earned ' : n + ' earned ') + referralPointsLabel() + ' XP',
        progressText: '',
        level: 0
    };
    var user = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : {};
    var inv = (typeof invited === 'number') ? Math.floor(invited) : invitedReferralCount(user);
    if (!isFinite(inv) || inv < 0) inv = 0;
    var reachedN = (typeof reached === 'number') ? Math.floor(reached) : serverReachedReferralCount(user);
    if (!isFinite(reachedN) || reachedN < 0) reachedN = n;
    var qualifiesN = (typeof qualifies === 'number') ? Math.floor(qualifies) : reachedN;
    if (!isFinite(qualifiesN) || qualifiesN < 0) qualifiesN = reachedN;
    var joinedN = (typeof joinedBefore === 'number') ? Math.floor(joinedBefore) : 0;
    if (!isFinite(joinedN) || joinedN < 0) joinedN = 0;
    _homeInvitedCount = inv;
    _homeMaxiCount = n;
    _homeReachedCount = reachedN;
    _homeQualifiesCount = qualifiesN;
    _homeJoinedBeforeCount = joinedN;
    var tierEl = document.getElementById('homeInvitesTier');
    var noteEl = document.getElementById('homeInvitesNote');
    var progEl = document.getElementById('homeInvitesProgress');
    var tile = document.getElementById('homeInvitesTile');
    var openBtn = document.getElementById('homeInvitesOpen') || tile;
    if (tierEl) tierEl.textContent = progress.tierLabel;
    var noteText = (api && typeof api.reachedRewardLabel === 'function')
        ? api.reachedRewardLabel(reachedN, qualifiesN, joinedN)
        : (String(reachedN) + ' reached, ' + String(qualifiesN) + (qualifiesN === 1 ? ' qualifies' : ' qualify'));
    if (noteEl) noteEl.textContent = noteText;
    var helpEl = document.getElementById('homeInvitesInfoText');
    if (helpEl && api && typeof api.maxiCountHelp === 'function') helpEl.textContent = api.maxiCountHelp(inv, reachedN, qualifiesN, joinedN);
    if (progEl) progEl.textContent = progress.progressText;
    if (tile) tile.setAttribute('data-referral-tier', String(progress.level));
    if (openBtn) {
        var label = progress.tierLabel + ', ' + noteText;
        if (progress.progressText) label += ', ' + progress.progressText;
        openBtn.setAttribute('aria-label', label);
    }
    var ladder = document.getElementById('referralTierLadder');
    if (ladder && !ladder.hidden) renderReferralTierLadder(progress);
}
window.paintInviteTier = paintInviteTier;

function paintHomeStrip(snap) {
    var satsEl = document.getElementById('homeSatsValue');
    var claimNow = Math.min(Number(snap.claimable) || 0, 200, Number(snap.lifetimeLeft) || 0);
    if (satsEl) satsEl.textContent = Number(snap.claimable || 0).toLocaleString();
    var user = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : {};
    // The profile cache has no referral count. Leave the Invites tile on its
    // placeholder until referral stats arrive.
    if (!optimisticProfilePending()) paintInviteTier(serverMaxiReferralCount(user));
    var kicker = document.getElementById('homeWithdrawKicker');
    var value = document.getElementById('homeWithdrawValue');
    var note = document.getElementById('homeWithdrawNote');
    if (!value) return;
    if (!snap.address) {
        if (kicker) kicker.textContent = 'WITHDRAW';
        value.textContent = 'Withdraw ›';
        if (note) note.textContent = 'Set Lightning address';
    } else if (snap.canClaim) {
        if (kicker) kicker.textContent = 'WITHDRAW';
        value.textContent = 'Claim ' + claimNow.toLocaleString() + ' ›';
        var shortAddr = snap.address.length > 16 ? snap.address.slice(0, 10) + '…' : snap.address;
        if (note) note.textContent = 'to ⚡ ' + shortAddr;
    } else if (snap.onCooldown && snap.checksMet === snap.checksTotal) {
        if (kicker) kicker.textContent = 'WITHDRAW';
        value.textContent = 'Withdraw ›';
        if (note) note.textContent = 'Next claim soon';
    } else {
        if (kicker) kicker.textContent = 'WITHDRAW';
        value.textContent = 'Withdraw ›';
        if (note) note.textContent = snap.checksMet + '/' + snap.checksTotal + ' ready';
    }
}

window.refreshHomeStrip = function() {
    var signed = homeSignedInNow();
    // Display-only paint is on screen and Auth has not settled. Do not flip the
    // home back to the guest layout, and do not fill sats from the snapshot.
    var liveAuth = window.auth && window.auth.currentUser;
    if (!signed && document.documentElement.getAttribute('data-auth-display') === '1' && typeof window._btcEarlyAuthUser === 'undefined' && !liveAuth) {
        return;
    }
    document.documentElement.classList.toggle('home-signed-in', signed);
    if (document.body) document.body.classList.toggle('home-signed-in', signed);
    if (!signed) {
        closeReferralTierLadder();
        setMaxiInfoOpen(false);
        if (typeof window.placeInvitePill === 'function') window.placeInvitePill();
        if (typeof window.paintHomeLearnCard === 'function') window.paintHomeLearnCard();
        return;
    }
    var user = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : {};
    var snap = satsHomeSnapshot(user);
    paintHomeStrip(snap);
    // Optimistic profile paint is display-only. Referral stats are a callable
    // and wait until auth confirms this uid.
    if (typeof getReferralStats === 'function' && !optimisticProfilePending()) {
        getReferralStats().then(function (stats) {
            if (!stats || stats.failed || typeof stats.invited !== 'number') return;
            var reached = typeof stats.reached === 'number' ? stats.reached : 0;
            var qualifies = typeof stats.qualifies === 'number' ? stats.qualifies : reached;
            var joinedBefore = typeof stats.joinedBefore === 'number' ? stats.joinedBefore : 0;
            paintInviteTier(serverMaxiReferralCount(user), stats.invited, reached, qualifies, joinedBefore);
        }).catch(function () {});
    }
    if (typeof window.placeInvitePill === 'function') window.placeInvitePill();
    if (typeof window.paintHomeLearnCard === 'function') window.paintHomeLearnCard();
};

function openHomeSats() {
    if (typeof showSettingsPage === 'function') showSettingsPage('sats');
    else if (typeof showSettings === 'function') showSettings();
}
window.openHomeSats = openHomeSats;

function invitesSurfaceHidden() {
    var tile = document.getElementById('homeInvitesTile');
    if (!tile) return true;
    var node = tile;
    while (node && node.nodeType === 1) {
        if (node.getAttribute && node.hasAttribute('data-em-hidden')) return true;
        if (typeof window.getComputedStyle === 'function') {
            var cs = window.getComputedStyle(node);
            if (cs && cs.display === 'none') return true;
        }
        node = node.parentElement;
    }
    if (tile.offsetWidth === 0 && tile.offsetHeight === 0) return true;
    return false;
}

function renderReferralTierLadder(progress) {
    var list = document.getElementById('referralTierLadderList');
    var api = referralTierApi();
    if (!list || !api || !api.TIERS) return;
    var current = progress;
    if (!current || typeof current.level !== 'number') {
        var user = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : {};
        current = api.tierProgress(serverMaxiReferralCount(user));
    }
    list.textContent = '';
    var i;
    for (i = 0; i < api.TIERS.length; i++) {
        var tier = api.TIERS[i];
        var row = document.createElement('div');
        row.className = 'referral-tier-row' + (tier.level === current.level ? ' is-current' : '');
        var label = document.createElement('span');
        label.textContent = tier.emoji + ' ' + tier.name;
        var need = document.createElement('span');
        need.textContent = tier.min === 0 ? '0' : (tier.min + '+');
        row.appendChild(label);
        row.appendChild(need);
        list.appendChild(row);
    }
}

function closeReferralTierLadder() {
    var dialog = document.getElementById('referralTierLadder');
    if (!dialog || dialog.hidden) return;
    dialog.hidden = true;
}

function toggleReferralTierLadder() {
    var dialog = document.getElementById('referralTierLadder');
    if (!dialog) return;
    if (invitesSurfaceHidden()) {
        closeReferralTierLadder();
        return;
    }
    if (!dialog.hidden) {
        closeReferralTierLadder();
        return;
    }
    renderReferralTierLadder();
    dialog.hidden = false;
    var closeBtn = document.getElementById('referralTierLadderClose');
    if (closeBtn && closeBtn.focus) closeBtn.focus();
}

var _tierLadderBound = false;
function bindReferralTierLadder() {
    if (_tierLadderBound) return;
    var dialog = document.getElementById('referralTierLadder');
    if (!dialog) return;
    _tierLadderBound = true;
    // main uses contain:content and #home animates opacity and transform.
    // A fixed dialog inside either one stays clipped. Park it on the body.
    if (dialog.parentElement !== document.body) document.body.appendChild(dialog);
    dialog.addEventListener('click', function (ev) {
        if (ev.target === dialog) closeReferralTierLadder();
    });
    var closeBtn = document.getElementById('referralTierLadderClose');
    if (closeBtn) closeBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        closeReferralTierLadder();
    });
    var inviteBtn = document.getElementById('referralTierLadderInvite');
    if (inviteBtn) inviteBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        closeReferralTierLadder();
        if (typeof openInviteFriends === 'function') openInviteFriends(true);
    });
    document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape') {
            closeReferralTierLadder();
            setMaxiInfoOpen(false);
        }
    });
    document.addEventListener('click', function (ev) {
        var tip = document.getElementById('homeInvitesInfoText');
        if (!tip || !tip.classList.contains('is-open')) return;
        var t = ev.target;
        if (t && t.closest && (t.closest('#homeInvitesInfo') || t.closest('#homeInvitesInfoText'))) return;
        setMaxiInfoOpen(false);
    });
    var info = document.getElementById('homeInvitesInfo');
    var fineHover = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    var hoverTimer = 0;
    function hoverClose() {
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(function () {
            var tip = document.getElementById('homeInvitesInfoText');
            var btn = document.getElementById('homeInvitesInfo');
            if (tip && tip.matches(':hover')) return;
            if (btn && btn.matches(':hover')) return;
            setMaxiInfoOpen(false);
        }, 120);
    }
    if (info) info.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        if (fineHover && ev.detail !== 0) return;
        toggleMaxiInfo();
    });
    if (info && fineHover) {
        info.addEventListener('mouseenter', function () {
            clearTimeout(hoverTimer);
            setMaxiInfoOpen(true);
        });
        info.addEventListener('mouseleave', hoverClose);
    }
    var help = document.getElementById('homeInvitesInfoText');
    if (help && fineHover) {
        help.addEventListener('mouseenter', function () { clearTimeout(hoverTimer); });
        help.addEventListener('mouseleave', hoverClose);
    }
    var api = referralTierApi();
    if (help && api && typeof api.maxiCountHelp === 'function') help.textContent = api.maxiCountHelp(_homeInvitedCount, _homeReachedCount, _homeQualifiesCount, _homeJoinedBeforeCount);
}
bindReferralTierLadder();

function setMaxiInfoOpen(open) {
    var tip = document.getElementById('homeInvitesInfoText');
    var btn = document.getElementById('homeInvitesInfo');
    if (!tip) return;
    if (tip.parentElement !== document.body) document.body.appendChild(tip);
    var api = referralTierApi();
    if (api && typeof api.maxiCountHelp === 'function') tip.textContent = api.maxiCountHelp(_homeInvitedCount, _homeReachedCount, _homeQualifiesCount, _homeJoinedBeforeCount);
    tip.classList.toggle('is-open', !!open);
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open) return;
    var anchor = btn || document.getElementById('homeInvitesNote');
    if (!anchor) return;
    var rect = anchor.getBoundingClientRect();
    var width = Math.min(240, window.innerWidth - 24);
    var left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    tip.style.width = width + 'px';
    tip.style.left = left + 'px';
    var top = rect.bottom + 6;
    tip.style.top = top + 'px';
    if (top + tip.offsetHeight > window.innerHeight - 8) {
        tip.style.top = Math.max(8, rect.top - tip.offsetHeight - 6) + 'px';
    }
}

function toggleMaxiInfo() {
    var tip = document.getElementById('homeInvitesInfoText');
    if (!tip) return;
    if (invitesSurfaceHidden()) {
        setMaxiInfoOpen(false);
        return;
    }
    setMaxiInfoOpen(!tip.classList.contains('is-open'));
}

function openHomeInvites(ev) {
    var target = ev && ev.target;
    if (target && target.closest && target.closest('[data-maxi-info]')) {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        toggleMaxiInfo();
        return;
    }
    if (target && target.closest && target.closest('[data-tier-ladder]')) {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
        toggleReferralTierLadder();
        return;
    }
    if (invitesSurfaceHidden()) return;
    if (typeof openInviteFriends === 'function') openInviteFriends(true);
}
window.openHomeInvites = openHomeInvites;

function openHomeWithdraw() {
    var user = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : {};
    var snap = satsHomeSnapshot(user);
    if (!snap.address) {
        if (typeof openWithdrawalAddress === 'function') openWithdrawalAddress({ mode: 'reset' });
        return;
    }
    if (typeof showSettingsPage === 'function') showSettingsPage('sats');
}
window.openHomeWithdraw = openHomeWithdraw;

function removePaintedNode(id) {
    var el = document.getElementById(id);
    if (!el) return;
    if (el.parentNode && el.parentNode.removeChild) el.parentNode.removeChild(el);
    else if (typeof el.remove === 'function') el.remove();
}

function resetOptimisticHomeChrome() {
    removePaintedNode('bqMobileStreak');
    removePaintedNode('bqDailyStreak');
    removePaintedNode('bqDailyStreakText');
    var sats = document.getElementById('homeSatsValue');
    if (sats) {
        sats.textContent = '\u2014';
        sats.removeAttribute('data-profile-cache');
        sats.removeAttribute('data-auth-live');
    }
    var withdraw = document.getElementById('homeWithdrawValue');
    if (withdraw) withdraw.textContent = '\u2014';
    var withdrawNote = document.getElementById('homeWithdrawNote');
    if (withdrawNote) withdrawNote.textContent = '\u2014';
    var tier = document.getElementById('homeInvitesTier');
    if (tier) tier.textContent = '\u2014';
    var note = document.getElementById('homeInvitesNote');
    if (note) note.textContent = 'earned ' + referralPointsLabel() + ' XP';
    var prog = document.getElementById('homeInvitesProgress');
    if (prog) prog.textContent = '';
    var openBtn = document.getElementById('homeInvitesOpen');
    if (openBtn) openBtn.setAttribute('aria-label', 'Invites');
    var tile = document.getElementById('homeInvitesTile');
    if (tile) tile.removeAttribute('data-referral-tier');
    var bar = document.getElementById('rankBar');
    if (bar) {
        bar.textContent = '';
        if ('innerHTML' in bar) bar.innerHTML = '';
        bar.style.display = 'none';
        bar.removeAttribute('data-profile-cache');
        bar.removeAttribute('data-auth-live');
    }
    var shown = document.getElementById('userDisplay');
    if (shown) {
        shown.textContent = '';
        if ('innerHTML' in shown) shown.innerHTML = '';
        shown.style.display = 'none';
    }
    try {
        document.documentElement.classList.remove('home-signed-in');
        document.documentElement.removeAttribute('data-auth-display');
        if (document.body) document.body.classList.remove('home-signed-in');
    } catch (e) {}
}

function updateAuthButton() {
    const btn = document.getElementById('authBtn');
    if (!btn) return;
    if (currentUser) window._btcHoldGuestUntilProfile = false;
    // Account A was cleared and B's profile is not in yet. Do not keep A's
    // signed-in chrome, and do not invent "My Account" from the new auth user.
    if (!currentUser && window._btcHoldGuestUntilProfile) {
        _authBtnSignedIn = false;
        applyGuestAuthButton(btn);
        document.documentElement.classList.remove('home-signed-in');
        document.documentElement.removeAttribute('data-auth-display');
        if (document.body) document.body.classList.remove('home-signed-in');
        if (typeof window.refreshHomeStrip === 'function') window.refreshHomeStrip();
        if (typeof window.placeInvitePill === 'function') window.placeInvitePill();
        return;
    }
    // The authenticator check has not passed. Do not turn this into Settings.
    if (window._btcTotpHold) {
        _authBtnSignedIn = false;
        applyGuestAuthButton(btn);
        document.documentElement.classList.remove('home-signed-in');
        if (document.body) document.body.classList.remove('home-signed-in');
        return;
    }
    // Check all possible ways a user can be "signed in":
    var firebaseUser = auth && auth.currentUser;
    var isRealAuth = firebaseUser && !firebaseUser.isAnonymous;
    var fsUsername = currentUser && currentUser.username;
    var localUsername = localStorage.getItem('btc_username');
    var displayName = fsUsername || localUsername || (firebaseUser && firebaseUser.displayName) || '';
    var isNostrOrLn = firebaseUser && firebaseUser.uid && (firebaseUser.uid.startsWith('nostr:') || firebaseUser.uid.startsWith('ln:'));

    var shouldShowSignedIn = isRealAuth || isNostrOrLn || displayName;
    // The display snapshot may already have painted. Auth has not settled yet,
    // so this call must not swap that paint back to the guest button.
    var authSettled = typeof window._btcEarlyAuthUser !== 'undefined' || !!firebaseUser;
    var signingHold = false;
    try { signingHold = localStorage.getItem('btc_last_signed_in') === '1'; } catch (eHold) {}
    if (!authSettled && signingHold && !shouldShowSignedIn) {
        if (window.btcAuthDisplay && window.btcAuthDisplay.showSigningShell) window.btcAuthDisplay.showSigningShell();
        return;
    }
    var keepOptimistic = !authSettled && !_authBtnSignedIn && document.documentElement.getAttribute('data-auth-display') === '1';

    // Once signed in, NEVER go back to "Create Account" unless explicitly signed out (firebaseUser is null)
    if (shouldShowSignedIn) {
        _authBtnSignedIn = true;
    } else if (_authBtnSignedIn && firebaseUser) {
        // Auth still exists but Firestore temporarily lost - don't downgrade
        return;
    } else if (!firebaseUser && !keepOptimistic) {
        // Actually signed out
        _authBtnSignedIn = false;
    }

    if (_authBtnSignedIn) {
        var name = displayName || 'My Account';
        btn.setAttribute('data-auth-live', '1');
        btn.innerHTML = '⚙️ <strong>' + (typeof escapeHtml === 'function' ? escapeHtml(name) : name) + '</strong> - Settings';
        btn.onclick = function() { showSettings(); };
        // Hide on mobile - mobile top bar already shows username + Topics
        btn.style.display = (window.innerWidth <= 900) ? 'none' : 'block';
        btn.style.background = 'none';
        btn.style.border = '2px solid #3b82f6';
        btn.style.color = '#3b82f6';
        btn.onmouseover = function() { this.style.background='#3b82f6'; this.style.color='#fff'; };
        btn.onmouseout = function() { this.style.background='none'; this.style.color='#3b82f6'; };
    } else if (!keepOptimistic && (!firebaseUser || (firebaseUser && firebaseUser.isAnonymous))) {
        // Only show "Create Account" for truly anonymous/no-auth users
        btn.textContent = 'Create Free Account / Sign In';
        btn.style.display = 'block';
        btn.style.background = 'var(--accent)';
        btn.style.border = 'none';
        btn.style.color = '#000';
        btn.onmouseover = function() { this.style.transform='scale(1.02)'; };
        btn.onmouseout = function() { this.style.transform='scale(1)'; };
    }
    // If auth hasn't resolved yet (firebaseUser exists but not anonymous and not identified), keep button hidden

    // Also hide guest banner for signed-in users
    var guestBanner = document.getElementById('guestPointsBanner');
    if (guestBanner && _authBtnSignedIn) {
        guestBanner.style.display = 'none';
    }
    if (!(keepOptimistic && !_authBtnSignedIn)) {
        var walletSignedIn = homeSignedInNow();
        // Keep optimistic signed-in chrome until Auth settles. A live anonymous
        // session must not show the claimable-sats tile, even with a battle name.
        if (!( !walletSignedIn && document.documentElement.getAttribute('data-auth-display') === '1' && !firebaseUser )) {
            document.documentElement.classList.toggle('home-signed-in', walletSignedIn);
            if (document.body) document.body.classList.toggle('home-signed-in', walletSignedIn);
        }
        if (typeof window.refreshHomeStrip === 'function') window.refreshHomeStrip();
    }
    if (typeof window.placeInvitePill === 'function') window.placeInvitePill();
}

// Sanitize user input - strip HTML tags and dangerous chars
function sanitizeInput(str) {
    return str.replace(/<[^>]*>/g, '').replace(/[<>"'&]/g, '').trim();
}
window.sanitizeInput = sanitizeInput;

// Sync all celebration/milestone state to Firestore (prevents re-triggering on re-login)
window.syncCelebratedState = function() {
    if (typeof db === 'undefined' || !auth || !auth.currentUser) return;
    function readList(key) {
        if (typeof safeJSON !== 'function') return [];
        try {
            var parsed = safeJSON(key, []);
            return Array.isArray(parsed) ? parsed : [];
        } catch (e) { return []; }
    }
    var state = {
        nachoMilestones: readList('btc_nacho_milestones'),
        nachoCatComplete: readList('btc_nacho_cat_complete'),
        nachoLevelCelebrated: readList('btc_nacho_level_celebrated'),
        nachoItemsNotified: readList('btc_nacho_items_notified')
    };
    db.collection('users').doc(auth.currentUser.uid).update({ celebratedState: state }).catch(function() {});
};

// Profanity filter
const PROFANITY_LIST = [
    // Profanity
    'fuck','shit','ass','bitch','dick','cock','pussy','cunt','damn','hell',
    'bastard','slut','whore','fag','faggot','nigger','nigga','retard','retarded','penis','vagina',
    'porn','sex','anal','cum','jizz','dildo','tits','boob','nude','naked',
    'hentai','milf','orgasm','erect','molest','rape','pedo','nazi','hitler',
    'kkk','jihad','terrorist','kill','murder','suicide','die','stfu','gtfo',
    'wank','twat','bollocks','arse','shag','piss','crap','douche','skank',
    'thot','incel','simp','onlyfans','xnxx','pornhub','xvideos',
    // Sexual content
    'blowjob','handjob','fingering','masturbat','threesome','gangbang','fetish','bondage','bdsm','kinky','horny','aroused','erection','erectile','climax','ejaculat','deepthroat','rimjob','creampie','cuckold','dominatrix','escort','prostitut','hooker','stripper','camgirl','sexting','nudes','twerk',
    // Racial slurs
    'spic','wetback','chink','gook','kike','towelhead','raghead','beaner','coon','darkie','zipperhead','jap','paki','wop','dago',
    // Hate/political (blocked in usernames too)
    'maga','trump','biden','democrat','republican','antifa','qanon','wwg1wga','acab',
    'supremacy','genocide','lynch'
];

function containsProfanity(str) {
    // Normalize leet speak and special chars
    const lower = str.toLowerCase()
        .replace(/0/g, 'o').replace(/1/g, 'i').replace(/3/g, 'e')
        .replace(/4/g, 'a').replace(/5/g, 's').replace(/7/g, 't')
        .replace(/\$/g, 's').replace(/@/g, 'a').replace(/!/g, 'i')
        .replace(/\*/g, '').replace(/_/g, '').replace(/-/g, '')
        .replace(/[^a-z\s]/g, ' ');
    const words = lower.split(/\s+/);
    for (const word of words) {
        if (PROFANITY_LIST.includes(word)) return true;
    }
    // Also check for profanity embedded in the string (no spaces)
    const compressed = lower.replace(/\s/g, '');
    for (const bad of PROFANITY_LIST) {
        if (bad.length >= 4 && compressed.includes(bad)) return true;
    }
    return false;
}

function clientCreatePayload(extra) {
    var data = {
        points: 0,
        channelsVisited: 0,
        totalVisits: 1,
        streak: 1,
        lastVisit: new Date().toISOString().split('T')[0],
        created: firebase.firestore.FieldValue.serverTimestamp()
    };
    var allow = { profilePic: 1, displayName: 1, country: 1, lightning: 1, lightningAddress: 1, nostr: 1, lastLogin: 1, signupSource: 1, tosVersion: 1, tosAcceptedAt: 1 };
    var src = extra || {};
    Object.keys(src).forEach(function (k) {
        if (allow[k] && src[k] !== undefined && src[k] !== '') data[k] = src[k];
    });
    // Campaign tags (&src=) must land on every create path: Lightning, Nostr,
    // Google/provider, and OAuth redirect all go through this helper.
    if (!data.signupSource) {
        try {
            var storedSrc = localStorage.getItem('btc_signup_source');
            if (storedSrc) data.signupSource = storedSrc;
        } catch (eSrc) {}
    }
    return data;
}

async function applyServerUsername(name) {
    var fn = firebase.functions().httpsCallable('setUsername');
    var res = await fn({ name: name });
    var data = res && res.data ? res.data : {};
    if (!data.ok || !data.username) throw new Error('Could not save that username.');
    var previousName = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : '';
    if (typeof currentUser !== 'undefined' && currentUser) {
        currentUser.username = data.username;
        if (previousName && previousName !== data.username) currentUser.usernameFreeRename = false;
    }
    try { localStorage.setItem('btc_username', data.username); } catch (e) {}
    return data.username;
}
window.applyServerUsername = applyServerUsername;

function ensureUsernameRepickStyle() {
    if (document.getElementById('usernameRepickStyle')) return;
    var style = document.createElement('style');
    style.id = 'usernameRepickStyle';
    style.textContent = '#usernameRepick{position:fixed;inset:0;z-index:2100013;background:var(--overlay,rgba(0,0,0,.72));overflow-y:auto;-webkit-overflow-scrolling:touch;padding:max(12px,env(safe-area-inset-top)) 12px max(16px,env(safe-area-inset-bottom));box-sizing:border-box;}' +
        '#usernameRepick .username-box{width:min(400px,100%);max-width:400px;margin:24px auto;box-sizing:border-box;}' +
        '#usernameRepick h2{font-size:1.2rem;line-height:1.35;overflow-wrap:anywhere;}' +
        '#usernameRepick input{font-size:16px;box-sizing:border-box;}' +
        '#usernameRepickError{color:#ef4444;font-size:.85rem;min-height:1.2em;margin:-8px 0 12px;text-align:center;overflow-wrap:anywhere;}' +
        '#usernameRepickSignOut{margin-top:10px;background:none;color:var(--text-muted,#94a3b8);border:1px solid var(--border,#334155);font-weight:600;}' +
        '#usernameRepickSignOut:hover{background:none;color:var(--text,#e2e8f0);}' +
        '@media (max-width:420px){#usernameRepick .username-box{padding:20px 16px;margin:12px auto;}}';
    document.head.appendChild(style);
}

function usernameRepickFailure(e) {
    var code = String((e && e.code) || '');
    var msg = String((e && e.message) || '').replace(/^FirebaseError:\s*/i, '');
    if (code.indexOf('resource-exhausted') !== -1 || /too many username attempts/i.test(msg)) {
        return 'Too many username attempts. Try again in an hour, or sign out.';
    }
    if (/authenticator session required/i.test(msg) || /phone verification applies/i.test(msg) || /sign in again/i.test(msg) || code === 'auth/requires-recent-login') {
        return 'Two-factor sign-in is required before this name can be saved. Sign out and sign back in.';
    }
    if (code.indexOf('unauthenticated') !== -1) {
        return 'Your session expired. Sign out and sign back in.';
    }
    if (!msg || msg === 'internal') return 'Could not save that username. Try again, or sign out.';
    return msg;
}

function ageOverlayOpen() {
    try {
        return !!(typeof document !== 'undefined' && document.getElementById && document.getElementById('ageConfirmOverlay'));
    } catch (eAgeEl) { return false; }
}

// True only when the age overlay is on screen or age-confirm has started
// a decision for the current user and has not finished it yet. A leftover
// queue state from a prior guest session (often 'skip') is not "done" and
// is not used here — that gap is how the name sheet opened on top of age.
function ageDecisionPending() {
    if (ageOverlayOpen()) return true;
    try {
        if (typeof window !== 'undefined' && window._bqAgeDecision === 'pending') return true;
    } catch (eDec) {}
    return false;
}

function ageConfirmBlocking() {
    return ageDecisionPending();
}

function runAfterAge(fn) {
    if (typeof fn !== 'function') return;
    if (!ageDecisionPending()) { fn(); return; }
    if (typeof window === 'undefined') { fn(); return; }
    window._deferUntilAge = window._deferUntilAge || [];
    window._deferUntilAge.push(fn);
}

function flushAfterAge() {
    if (typeof window !== 'undefined') {
        window._bqAgeDecision = 'done';
        var queued = window._deferUntilAge || [];
        window._deferUntilAge = [];
        queued.forEach(function(fn) { try { fn(); } catch (e) {} });
    }
}

if (typeof window !== 'undefined') {
    window.runAfterAge = runAfterAge;
    window.flushAfterAge = flushAfterAge;
}

function signedInEmailUid() {
    try {
        if (typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous) {
            return auth.currentUser.uid || '';
        }
    } catch (eUid) {}
    return '';
}

function readServerUsername(uid, cb) {
    if (typeof cb !== 'function') return;
    if (!uid || typeof db === 'undefined' || !db || typeof db.collection !== 'function') {
        cb('');
        return;
    }
    db.collection('users').doc(uid).get().then(function (snap) {
        var name = '';
        try {
            if (snap && snap.exists && typeof snap.data === 'function') {
                name = String((snap.data() || {}).username || '').trim();
            }
        } catch (eName) {}
        cb(name);
    }).catch(function () { cb(''); });
}

function copyUsernamePromptOpts(opts) {
    var next = {};
    if (!opts) return next;
    for (var k in opts) {
        if (Object.prototype.hasOwnProperty.call(opts, k)) next[k] = opts[k];
    }
    return next;
}

function showUsernameRepickPrompt(opts) {
    opts = opts || {};
    if (tosBlocking()) {
        window.runAfterTos(function() { showUsernameRepickPrompt(opts); });
        return;
    }
    // Fresh sign-up: re-read the signed-in account from the server before
    // opening, so a guest name merged by tryLinkGuest is not missed. The
    // in-memory guest profile is never used as the source of truth.
    if (opts.fresh && !opts._nameChecked) {
        var uid = signedInEmailUid();
        if (uid && typeof db !== 'undefined' && db && typeof db.collection === 'function') {
            readServerUsername(uid, function (name) {
                if (name) return;
                var checked = copyUsernamePromptOpts(opts);
                checked._nameChecked = true;
                showUsernameRepickPrompt(checked);
            });
            return;
        }
    }
    // New accounts: Terms, then the age step, then the username step.
    // Hook to the age queue's done/confirm (flushAfterAge), not a polled
    // queue-state check. Keep the 100-try cap as a fallback, but never
    // open while the age overlay is visible.
    if (opts.fresh && ageDecisionPending()) {
        var waitTries = opts._ageWaitTries || 0;
        if (waitTries < 100) {
            if (!opts._ageHooked) {
                var hooked = copyUsernamePromptOpts(opts);
                hooked._nameChecked = false;
                hooked._ageHooked = true;
                runAfterAge(function () { showUsernameRepickPrompt(hooked); });
            }
            var nextOpts = copyUsernamePromptOpts(opts);
            nextOpts._ageWaitTries = waitTries + 1;
            nextOpts._ageHooked = true;
            // Keep _nameChecked so a 300ms tick does not re-read users/{uid}.
            setTimeout(function () { showUsernameRepickPrompt(nextOpts); }, 300);
            return;
        }
        // Cap hit: stop quietly if the overlay is still up. If it is gone,
        // fall through so the Friday prompt is not lost.
        if (ageOverlayOpen()) return;
    }
    if (opts.fresh && ageOverlayOpen()) return;
    if (document.getElementById('usernameRepick')) return;
    ensureUsernameRepickStyle();
    var signup = document.getElementById('usernameModal');
    if (signup) signup.classList.remove('open');
    if (!window._usernameRepickKeys) {
        window._usernameRepickKeys = true;
        document.addEventListener('keydown', function (e) {
            if (!document.getElementById('usernameRepick')) return;
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
            }
        }, true);
    }
    var overlay = document.createElement('div');
    overlay.id = 'usernameRepick';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'usernameRepickTitle');
    var _neverNamed = !!(opts && opts.fresh) || typeof window.usernameNeverPicked === 'function' && typeof currentUser !== 'undefined' && window.usernameNeverPicked(currentUser);
    overlay.innerHTML = '<div class="username-box glass-dark">' +
        '<h2 id="usernameRepickTitle">' + (_neverNamed ? 'Pick a username so you show up on the leaderboard' : 'Your username needs updating. Please pick a new one') + '</h2>' +
        '<p>This stays open until the new name is saved.</p>' +
        '<input type="text" id="usernameRepickInput" placeholder="Enter a username..." maxlength="20" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" aria-label="Choose a new username">' +
        '<div id="usernameRepickError" role="alert"></div>' +
        '<button type="button" id="usernameRepickSave">Save username</button>' +
        '<button type="button" id="usernameRepickSignOut">Sign out</button>' +
        '</div>';
    document.body.appendChild(overlay);
    var input = document.getElementById('usernameRepickInput');
    var save = document.getElementById('usernameRepickSave');
    var signOut = document.getElementById('usernameRepickSignOut');
    if (save) save.addEventListener('click', function () { submitUsernameRepick(); });
    if (signOut) signOut.addEventListener('click', function () {
        signOut.disabled = true;
        var done;
        try {
            if (typeof signOutUser === 'function') done = signOutUser();
            else if (typeof auth !== 'undefined' && auth && auth.signOut) done = auth.signOut();
            else done = Promise.reject(new Error('sign out unavailable'));
        } catch (e) {
            done = Promise.reject(e);
        }
        Promise.resolve(done).catch(function () {
            signOut.disabled = false;
            var err = document.getElementById('usernameRepickError');
            if (err) err.textContent = 'Could not sign out. Try again.';
        });
    });
    if (input) {
        input.addEventListener('keydown', function (e) {
            if (e.key === 'Enter') {
                e.preventDefault();
                submitUsernameRepick();
            }
        });
        setTimeout(function () { try { input.focus(); } catch (e) {} }, 50);
    }
}
window.showUsernameRepickPrompt = showUsernameRepickPrompt;

// A new signed-in account has no name yet. showUsernamePrompt opens Settings
// for any signed-in user, so go straight to the username step instead.
function showNewAccountNamePrompt() {
    showUsernameRepickPrompt({ fresh: true });
}

function maybeShowUsernameRepick() {
    var needed = window.usernameRepickNeeded;
    if (typeof needed !== 'function') return;
    var authUser = (typeof auth !== 'undefined' && auth) ? auth.currentUser : null;
    var user = (typeof currentUser !== 'undefined') ? currentUser : null;
    if (!needed(user, authUser)) return;
    if (user && !user.username) {
        try { localStorage.removeItem('btc_username'); } catch (e) {}
    }
    showUsernameRepickPrompt();
}
window.maybeShowUsernameRepick = maybeShowUsernameRepick;

window.submitUsernameRepick = async function () {
    var input = document.getElementById('usernameRepickInput');
    var err = document.getElementById('usernameRepickError');
    var btn = document.getElementById('usernameRepickSave');
    function fail(msg) { if (err) err.textContent = msg || ''; }
    var name = input ? input.value.trim() : '';
    if (!name) { fail('Please enter a username.'); return; }
    if (name.length < 3) { fail('Username must be at least 3 characters.'); return; }
    if (name.length > 20) { fail('Username must be 20 characters or less.'); return; }
    if (/[\s\u180E\u200B-\u200D\u2060\uFEFF]/.test(name)) { fail('No spaces, please. Try an underscore instead, like ' + name.replace(/[\s\u180E\u200B-\u200D\u2060\uFEFF]+/g, '_') + '.'); return; }
    if (/[^A-Za-z0-9_\-.]/.test(name)) { fail('Use letters, numbers, underscores, hyphens, or dots.'); return; }
    if (typeof containsProfanity === 'function' && containsProfanity(name)) { fail('That username is not allowed.'); return; }
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }
    fail('');
    try {
        var saved = await applyServerUsername(name);
        if (typeof currentUser !== 'undefined' && currentUser) {
            currentUser.username = saved;
            currentUser.usernameNeedsRepick = false;
        }
        var overlay = document.getElementById('usernameRepick');
        if (overlay) overlay.remove();
        if (typeof updateAuthButton === 'function') updateAuthButton();
        if (typeof updateRankUI === 'function') updateRankUI();
        if (typeof showToast === 'function') showToast('Username updated');
    } catch (e) {
        fail(usernameRepickFailure(e));
        if (btn) { btn.disabled = false; btn.textContent = 'Save username'; }
    }
};

window.patchBlankProfileNames = function (root) {
    if (!root || typeof db === 'undefined' || !db || typeof window.missingPublicName !== 'function' || typeof window.leaderboardDisplayName !== 'function') return;
    var nodes = root.querySelectorAll('[data-profile-uid]');
    window._pubNameCache = window._pubNameCache || {};
    var jobs = [];
    for (var i = 0; i < nodes.length && jobs.length < 25; i++) {
        var node = nodes[i];
        var raw = (node.textContent || '').replace(/^@/, '').trim();
        var blank = node.getAttribute('data-blank-name') === '1' || !raw || raw === '\u2014' || raw === '-' || window.missingPublicName(raw);
        if (!blank) continue;
        var uid = node.getAttribute('data-profile-uid');
        if (!uid) continue;
        jobs.push({ node: node, uid: uid, at: /^\s*@/.test(node.textContent || '') });
    }
    jobs.forEach(function (job) {
        function paint(name) {
            if (!job.node || window.missingPublicName(name)) return;
            job.node.textContent = (job.at ? '@' : '') + name;
            job.node.removeAttribute('data-blank-name');
        }
        if (window._pubNameCache[job.uid]) {
            paint(window._pubNameCache[job.uid]);
            return;
        }
        if (window._pubNameCache[job.uid] === '') return;
        window._pubNamePending = window._pubNamePending || {};
        if (window._pubNamePending[job.uid]) {
            window._pubNamePending[job.uid].push(paint);
            return;
        }
        window._pubNamePending[job.uid] = [paint];
        db.collection('public_profiles').doc(job.uid).get().then(function (snap) {
            var name = snap && snap.exists && snap.data() ? snap.data().username : '';
            var shown = window.leaderboardDisplayName('', name);
            window._pubNameCache[job.uid] = shown === 'Anon' ? '' : shown;
            var waiters = window._pubNamePending[job.uid] || [];
            delete window._pubNamePending[job.uid];
            waiters.forEach(function (fn) { fn(window._pubNameCache[job.uid]); });
        }).catch(function () {
            delete window._pubNamePending[job.uid];
        });
    });
};

async function stashGuestLink() {
    if (!auth || !auth.currentUser || !auth.currentUser.isAnonymous) return;
    var uid = auth.currentUser.uid;
    try {
        var raw = localStorage.getItem('btc_guest_link');
        if (raw) {
            var parsed = JSON.parse(raw);
            if (parsed && parsed.anonUid === uid && parsed.nonce && parsed.at && (Date.now() - Number(parsed.at)) < 20 * 60 * 1000) return;
        }
    } catch (e) {}
    var attempt;
    for (attempt = 0; attempt < 2; attempt++) {
        try {
            var fn = firebase.functions().httpsCallable('prepareGuestLink');
            var res = await fn({});
            if (res && res.data && res.data.nonce) {
                localStorage.setItem('btc_guest_link', JSON.stringify({ anonUid: uid, nonce: res.data.nonce, at: Date.now() }));
                return;
            }
        } catch (err) {}
    }
    if (typeof showToast === 'function') showToast('Could not save this guest session. Try again before you sign in.');
}
window.stashGuestLink = stashGuestLink;

async function tryLinkGuest() {
    var raw = localStorage.getItem('btc_guest_link');
    if (!raw || !auth || !auth.currentUser || auth.currentUser.isAnonymous) return '';
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { return ''; }
    if (!parsed || !parsed.anonUid || parsed.anonUid === auth.currentUser.uid) return '';
    var fn = firebase.functions().httpsCallable('linkGuestAccount');
    var res = null;
    try {
        res = await fn({ anonUid: parsed.anonUid, nonce: parsed.nonce });
    } catch (e) {
        var code = e && e.code;
        // #59's linkGuestAccount calls requireSecondFactor before it writes.
        // Hold the token so that gate can merge after the session exists.
        if (guestLinkIsMfaHold(e && e.message)) {
            window._pendingGuestLink = true;
            return 'mfa';
        }
        if (code === 'functions/invalid-argument' || code === 'functions/permission-denied' || code === 'functions/not-found' || code === 'functions/failed-precondition' || code === 'functions/unauthenticated') {
            try { localStorage.removeItem('btc_guest_link'); } catch (dropErr) {}
        }
        return '';
    }
    var data = res && res.data ? res.data : {};
    if ((data.error && guestLinkShouldDrop(data.error)) || data.ok) {
        try { localStorage.removeItem('btc_guest_link'); } catch (dropOk) {}
    }
    if (data.ok && typeof window.flushOnboardingClaims === 'function') window.flushOnboardingClaims();
    window._pendingGuestLink = false;
    return data.ok ? 'ok' : '';
}
window.tryLinkGuest = tryLinkGuest;

async function createUser(username, email, enteredGiveaway, giveawayLnAddress, country) { // giveaway params kept for call-site compat; giveawayLnAddress now used as lightningAddress
    // Wait for auth to be ready if not yet
    if (typeof auth === 'undefined' || !auth) {
        showToast('⏳ Loading... please try again in a moment.');
        // Try to init if it hasn't happened
        if (typeof initRanking === 'function') initRanking();
        return;
    }
    if (!auth.currentUser) {
        if (anonymousSignInBlockedNow()) {
            showToast('Finish the email link on this page before starting a guest session.');
            return;
        }
        try {
            const cred = await auth.signInAnonymously();
            // Wait a moment for auth.currentUser to update
            if (!auth.currentUser) {
                await new Promise(resolve => {
                    const unsub = auth.onAuthStateChanged(user => {
                        if (user) { unsub(); resolve(); }
                    });
                    setTimeout(() => { resolve(); }, 3000); // timeout fallback
                });
            }
        } catch(e) {
            console.log('Anonymous sign-in error:', e);
            showToast('Error creating account. Please try again.');
            return;
        }
    }
    if (!auth.currentUser) {
        showToast('Error: Could not authenticate. Please refresh and try again.');
        return;
    }
    const uid = auth.currentUser.uid;
    username = sanitizeInput(username);
    // Spaces, NBSP, and zero-width characters are rejected before the ASCII strip,
    // so they are not silently deleted into a different name.
    if (/[\s\u180E\u200B-\u200D\u2060\uFEFF]/.test(username)) {
        showToast('⚠️ Usernames cannot contain spaces. Try ' + username.replace(/[\s\u180E\u200B-\u200D\u2060\uFEFF]+/g, '_') + ' instead.');
        return;
    }
    // Strip non-ASCII characters (prevents Unicode/homoglyph bypass)
    username = username.replace(/[^\x20-\x7E]/g, '').replace(/[\\'"<>]/g, '').trim();
    if (!username || username.length < 3) {
        showToast('Username must be at least 3 characters.');
        return;
    }
    // Only allow English letters, digits, underscores, hyphens, and dots. No spaces.
    if (/[^A-Za-z0-9_\-.]/g.test(username)) {
        showToast('⚠️ Username can only contain English letters, numbers, underscores, hyphens, and dots.');
        return;
    }
    if (containsProfanity(username)) {
        showToast('⚠️ That username is not allowed. Please choose another.');
        return;
    }
    // Uniqueness check - must happen after we have uid
    var _taken = await isUsernameTaken(username, uid);
    if (_taken) {
        showToast('⚠️ That username is already taken. Please choose another.');
        return;
    }
    const userData = clientCreatePayload({});
    if (country) userData.country = country;
    // Lightning address from signup field
    var _signupLn = giveawayLnAddress || '';
    if (!_signupLn) {
        // Also check localStorage in case it was set for email-flow users
        _signupLn = localStorage.getItem('btc_pending_ln_address') || '';
        localStorage.removeItem('btc_pending_ln_address');
    }
    _signupLn = normalizeClientLn(_signupLn);
    if (clientLnValid(_signupLn)) {
        userData.lightning = _signupLn;
        userData.lightningAddress = _signupLn;
    } else {
        _signupLn = '';
    }
    // Faction is saved by chooseFaction after the profile exists.
    var _pickedFaction = window._signupFaction || '';
    try { if (!_pickedFaction) _pickedFaction = localStorage.getItem('btc_pending_faction') || ''; } catch (e) {}
    window._signupFaction = null;
    // Campaign source tracking - written once at signup, never overwritten
    var _signupSrc = localStorage.getItem('btc_signup_source');
    if (_signupSrc) { userData.signupSource = _signupSrc; }
    // Record TOS acceptance at signup
    userData.tosVersion = TOS_CURRENT_VERSION;
    userData.tosAcceptedAt = firebase.firestore.FieldValue.serverTimestamp();

    var _existingAccount = await db.collection('users').doc(uid).get();
    if (!_existingAccount.exists) await db.collection('users').doc(uid).set(userData);
    if (_pickedFaction && (!_existingAccount.exists || !(_existingAccount.data() && _existingAccount.data().faction))) {
        try { await flushSignupFaction(_pickedFaction); } catch (e) {}
    }
    try { await applyServerUsername(username); }
    catch (nameErr) {
        showToast(nameErr.message || 'Pick a different username.');
        return;
    }
    userData.username = username;
    // Increment global registered user count
    try { db.collection('stats').doc('global').set({ userCount: firebase.firestore.FieldValue.increment(1) }, { merge: true }).catch(function() {}); } catch(e) {}
    currentUser = { uid, ...userData };
    if (!bqJoinDateMs(currentUser.created)) {
        var born = (auth.currentUser && auth.currentUser.metadata && auth.currentUser.metadata.creationTime) ? new Date(auth.currentUser.metadata.creationTime) : new Date();
        currentUser.created = born;
    }
    rankingReady = true;
    window._badgesReady = true;
        if (typeof markVisibleBadgesReady === "function") markVisibleBadgesReady(); window._hiddenBadgesReady = true;
    updateRankUI();
    updateAuthButton();
    awardPoints(POINTS.visit, 'Welcome bonus!');
    startReadTimer();
    hideUsernamePrompt();
    if (window.btcOnboardingQueue) {
        try {
            if (typeof window.btcOnboardingQueue.skip === 'function') {
                window.btcOnboardingQueue.skip('terms');
                if (typeof window.btcOnboardingQueue.stateOf === 'function' && window.btcOnboardingQueue.stateOf('gift') === 'pending') {
                    window.btcOnboardingQueue.skip('gift');
                }
            }
            window.btcOnboardingQueue.onSignedIn();
        } catch (eQueue) {}
    }
    if (typeof window.btcBeginSignedInOnboarding === 'function') {
        try { window.btcBeginSignedInOnboarding(); } catch (eOnb) {}
    }
    if (_signupLn) setTimeout(function() { showToast('Lightning address saved to your profile.'); }, 1200);
    if (typeof window.flushOnboardingClaims === 'function') window.flushOnboardingClaims();

    // Attach referral if user came via referral link
    if (typeof attachReferral === 'function') attachReferral(uid);
    // Initialize Orange Tickets for new user
    if (typeof onUserLoadedTickets === 'function') onUserLoadedTickets();
    // Initialize messaging
    if (typeof initMessaging === 'function') initMessaging();
    // Process pending buddy match from anonymous onboarding
    try {
        var _pendingBuddy = JSON.parse(localStorage.getItem('btc_buddy_pending') || 'null');
        if (_pendingBuddy && _pendingBuddy.goal) {
            localStorage.removeItem('btc_buddy_pending');
            if (typeof _submitBuddyFromOnboarding === 'function') {
                setTimeout(function() { _submitBuddyFromOnboarding(_pendingBuddy.level || 'beginner', _pendingBuddy.goal); }, 2000);
            }
        }
    } catch(e) {}
}

async function awardVisitPoints() {
    if (!currentUser || optimisticProfilePending()) return;
    // Snapshot the previous visit before recordDailyVisit overwrites it,
    // so the push prompt can tell a 7-day return from a same-day reload.
    try {
        if (!sessionStorage.getItem('btc_push_prev_visit') && currentUser.lastVisit) {
            sessionStorage.setItem('btc_push_prev_visit', String(currentUser.lastVisit));
        }
    } catch (e) {}
    // Use 5 AM UTC offset key - matches getDailyKey() and server getOffsetDateKey()
    const RESET_HOUR_UTC = 5;
    const today = new Date(Date.now() - RESET_HOUR_UTC * 3600000).toISOString().split('T')[0];
    const yesterday = new Date(Date.now() - (RESET_HOUR_UTC + 24) * 3600000).toISOString().split('T')[0];

    // Only award once per day - no refresh exploits
    if (currentUser.lastVisit === today) return;

    let streakBonus = false;
    let bonusTickets = 0;
    let pointsToAdd = POINTS.visit;
    let newStreak = 1;

    if (currentUser.lastVisit === yesterday) {
        newStreak = (currentUser.streak || 0) + 1;
        // Streak milestones: every 7 days = bonus tickets
        if (newStreak % 7 === 0) {
            bonusTickets = Math.min(25, Math.floor(newStreak / 7) * 5);
            streakBonus = true;
        } else if (newStreak % 5 === 0) {
            pointsToAdd += POINTS.streak;
            streakBonus = true;
        }
    } else if (currentUser.lastVisit !== today) {
        // Streak broken! Check for STREAK FREEZE
        var oldStreak = currentUser.streak || 0;
        if (currentUser.streakFreezes > 0) {
            // AUTO-USE a freeze to save the streak
            newStreak = oldStreak + 1;
            currentUser.streakFreezes--;
            streakBonus = true;
            setTimeout(function() {
                showToast('🧊 STREAK FROZEN! A freeze ticket was used to save your ' + newStreak + '-day streak! (' + (currentUser.streakFreezes || 0) + ' freezes remaining)');
            }, 3000);
            // Streak freeze is now deducted server-side in recordDailyVisit Cloud Function
        } else if (oldStreak > 1) {
            // No freeze available - streak is broken
            setTimeout(function() {
                showToast('💔 Your ' + oldStreak + '-day streak was broken! Earn 🧊 Freeze Tickets from the Daily Spin to protect your streak next time.');
            }, 3000);
        }
    }

    if (currentUser._isLocal) {
        // ... update logic
    } else {
        // Record visit server-side (streak, totalVisits, bestStreak, tickets all handled atomically)
        try {
            var recordVisitFn = firebase.functions().httpsCallable('recordDailyVisit');
            var visitResult = await recordVisitFn({});
            if (visitResult.data && visitResult.data.success && !visitResult.data.alreadyVisited) {
                newStreak = visitResult.data.streak || 1;
                bonusTickets = visitResult.data.bonusTickets || 0;
                var newBest = visitResult.data.bestStreak || newStreak;
                currentUser.streak = newStreak;
                currentUser.bestStreak = newBest;
                currentUser.lastVisit = today;
                currentUser.totalVisits = visitResult.data.totalVisits || (currentUser.totalVisits || 0) + 1;
                if (bonusTickets > 0) currentUser.orangeTickets = (currentUser.orangeTickets || 0) + bonusTickets;
                if (visitResult.data.usedFreeze) {
                    currentUser.streakFreezes = Math.max(0, (currentUser.streakFreezes || 0) - 1);
                    setTimeout(function() { showToast('🧊 STREAK FROZEN! A freeze was used to save your ' + newStreak + '-day streak!'); }, 3000);
                }
                // Fire raid damage for Streak-Sage boss when streak hits a 7-day multiple
                if (newStreak > 0 && newStreak % 7 === 0 && typeof window._raidContribute === 'function') {
                    setTimeout(function() { window._raidContribute('streakUsers', 1); }, 1500);
                }
            }
        } catch (e) {
            console.warn('[VISIT] Cloud Function failed:', e.message);
        }
        // Award points through Cloud Function (daily cap enforced server-side)
        var _visitPts = pointsToAdd + (bonusTickets * 5);
        if (_visitPts > 0) await awardPoints(_visitPts, '✅ Daily visit' + (newStreak > 1 ? ' (' + newStreak + '-day streak!)' : ''));
    }

    if (bonusTickets > 0) {
        if (typeof notifySelfStreak === 'function') notifySelfStreak(newStreak);
        setTimeout(function() {
            showToast('🔥 STREAK MILESTONE! Day ' + newStreak + ': Earned +' + bonusTickets + ' Bonus Tickets! 🎫');
        }, 3500);
    } else if (streakBonus) {
        showToast('🔥 Day ' + currentUser.streak + ' streak! +' + (POINTS.visit + POINTS.streak) + ' XP');
    }
    // Silent for non-streak daily visits - ticket toast covers it
    updateRankUI();
    if (typeof renderProgressRings === 'function') renderProgressRings();
    refreshLeaderboardIfOpen();
}

function inferAwardActionKey(reason, badgeId, extra) {
    if (badgeId) return '';
    var text = String(reason || '');
    if (text.indexOf('🎫') !== -1 || text.indexOf('\uD83C\uDFAB') !== -1) return '';
    var more = extra && typeof extra === 'object' ? extra : {};
    if ((/flex:/i.test(text) || /daily challenge:/i.test(text)) && more.flexActionId) return 'flex_action';
    if (/trio combo|mega combo|legendary combo|daily 3 complete/i.test(text) && more.comboTier) return 'combo_bonus';
    if (/^📖 Learning Quest: .+ lesson$/.test(text.trim())) return 'lq_lesson';
    return '';
}

window._doubleXpUntilMs = function(u) {
    if (!u) return 0;
    var raw = u.doubleXpUntil != null && u.doubleXpUntil !== '' ? u.doubleXpUntil : u.doubleXPExpiry;
    if (raw == null || raw === '') return 0;
    if (typeof raw === 'number' && isFinite(raw)) return raw;
    if (typeof raw === 'string' && /^\d+$/.test(raw)) return Number(raw);
    if (typeof raw.toMillis === 'function') {
        var ms = raw.toMillis();
        return typeof ms === 'number' && isFinite(ms) ? ms : 0;
    }
    if (typeof raw === 'object') {
        if (typeof raw.seconds === 'number') return raw.seconds * 1000;
        if (typeof raw._seconds === 'number') return raw._seconds * 1000;
    }
    return 0;
};

async function awardPoints(pts, reason, channelId, tickets, streakFreezes, badgeId, extra) {
    if (!currentUser || !rankingReady || optimisticProfilePending()) return;

    // Anti-abuse: validate pts is a reasonable number.
    // badge_earned uses a higher ceiling because the CF catalog contains milestones
    // up to 100,000 pts (hall_of_fame: 5000, the_archive: 10000, etc.).
    // The client value is irrelevant — the CF always overrides pts from BADGE_VALUES —
    // but we must not drop the call before it reaches the CF.
    pts = parseInt(pts);
    var _isBadgeEarnedCall = !!(badgeId);
    if (isNaN(pts) || pts < 0 || (!_isBadgeEarnedCall && pts > 2200)) return;
    // Allow 0 pts if tickets or streakFreezes are being awarded
    if (pts === 0 && !tickets && !streakFreezes && !_isBadgeEarnedCall) return;

    // Anti-abuse: rate limit - max 20 point awards per minute
    window._pointAwardTimes = window._pointAwardTimes || [];
    var _now = Date.now();
    window._pointAwardTimes = window._pointAwardTimes.filter(function(t) { return _now - t < 60000; });
    if (window._pointAwardTimes.length >= 20) return;
    window._pointAwardTimes.push(_now);

    if (currentUser._isLocal) {
        // ── Anonymous / local-only user ──
        // Ghost Mode badge: auto-award on first earned point
        if (pts > 0 && auth && auth.currentUser && auth.currentUser.isAnonymous) {
            var _ghostBadges = JSON.parse(localStorage.getItem('btc_badges') || '[]');
            if (_ghostBadges.indexOf('ghost_mode') === -1) {
                _ghostBadges.push('ghost_mode');
                try { localStorage.setItem('btc_badges', JSON.stringify(_ghostBadges)); } catch(e) {}
            }
            // Track pts for ghost banner re-show
            if (typeof window._ghostTrackPts === 'function') window._ghostTrackPts(pts);
        }
        // Local preview only. Same tiers as functions/src/dailyXp.js:
        // full through 500, half through 900, quarter until 1,000.
        // Floor per tier. A boundary split does not carry a fractional point.
        // Guest points are not banked, and a later sign-in does not redeem them as overflow.
        var DAILY_CAP = 1000;
        var TAPER_TIERS = [
            { end: 500, divisor: 1 },
            { end: 900, divisor: 2 },
            { end: 1000, divisor: 4 }
        ];
        var _today = new Date(Date.now() - 5 * 3600000).toISOString().split('T')[0];
        var _capKey = 'btc_daily_pts_' + _today;
        var _dailyUsed = parseInt(localStorage.getItem(_capKey) || '0', 10);
        if (isNaN(_dailyUsed)) _dailyUsed = 0;

        // ── Action cooldown (anon-local mirror of server cooldowns) ──
        // Prevents spam e.g. tctv_watch_10m firing faster than every 10 min.
        var LOCAL_COOLDOWNS = {
            'tctv_watch_10m': 10 * 60 * 1000,
            'daily_spin': 24 * 60 * 60 * 1000,
            'daily_visit': 20 * 60 * 60 * 1000
        };
        var cdMs = LOCAL_COOLDOWNS[reason];
        if (cdMs) {
            var cdKey = 'btc_cd_' + reason;
            var last = parseInt(localStorage.getItem(cdKey) || '0', 10);
            if (last && (Date.now() - last) < cdMs) {
                if (typeof showToast === 'function') showToast('⏳ Slow down - cooldown still active');
                return;
            }
            try { localStorage.setItem(cdKey, String(Date.now())); } catch(e) {}
        }

        var awarded = 0;
        var cursor = _dailyUsed;
        var left = pts;
        if (cursor < DAILY_CAP && left > 0) {
            for (var ti = 0; ti < TAPER_TIERS.length; ti++) {
                if (left <= 0 || cursor >= DAILY_CAP) break;
                var tier = TAPER_TIERS[ti];
                if (cursor >= tier.end) continue;
                var room = tier.end - cursor;
                var rawNeeded = room * tier.divisor;
                if (left >= rawNeeded) {
                    awarded += room;
                    cursor += room;
                    left -= rawNeeded;
                } else {
                    var credit = Math.floor(left / tier.divisor);
                    awarded += credit;
                    cursor += credit;
                    left = 0;
                }
            }
        }

        if (awarded > 0) {
            var newPoints = (parseInt(localStorage.getItem('btc_points') || '0', 10) || 0) + awarded;
            try {
                localStorage.setItem('btc_points', String(newPoints));
                localStorage.setItem(_capKey, String(_dailyUsed + awarded));
            } catch(e) {}
            currentUser.points = newPoints;
            window._xpDisplayAwardAt = Date.now();
            _showPointsToast(awarded, reason);
            if (typeof notifySelfPoints === 'function') notifySelfPoints(awarded, reason);
        }

        if (_dailyUsed + awarded >= DAILY_CAP) {
            // Daily cap notification (once per day)
            var _capNotifKey = 'btc_daily_cap_notified_' + _today;
            if (!localStorage.getItem(_capNotifKey)) {
                try { localStorage.setItem(_capNotifKey, '1'); } catch(e) {}
                if (typeof showToast === 'function') showToast('Daily cap hit (1,000). Full through 500, half through 900, then a quarter. More XP today is not awarded.', 8000);
                if (typeof _updateCapIndicator === 'function') _updateCapIndicator(true);
            }
        }

        updateRankUI();
        if (typeof window.refreshXpDisplays === 'function') window.refreshXpDisplays();
        if (typeof renderProgressRings === 'function') renderProgressRings();
        refreshLeaderboardIfOpen();
        if (typeof nachoOnPoints === 'function') nachoOnPoints(pts);
        return;
    }

    // Update lastActive timestamp on heartbeat
    if (!auth.currentUser.isAnonymous) {
        db.collection('users').doc(auth.currentUser.uid).update({
            lastActive: firebase.firestore.FieldValue.serverTimestamp()
        }).catch(function() {});
    }

    // ── Signed-in users: Cloud Function enforces daily cap server-side ──
    // Eagerly log to notification tracker so it always appears in 🔔 Alerts
    // (CF is async - user may navigate away before it returns)
    // Exception: badge_earned - defer notification until server confirms (prevents ghost XP on cache-clear re-trigger)
    var _isBadgeEarned = !!(badgeId);
    var _eagerNotifyTs = null; // timestamp of eager log entry — used to correct it post-CF if capped
    var _xpPreview = null;
    try {
        // The server applies 2× from doubleXpUntil. The client must not multiply.
        if (pts > 0 && reason && !_isBadgeEarned && typeof notifySelfPoints === 'function') {
            _eagerNotifyTs = notifySelfPoints(pts, reason);
        }

        var awardPointsFn = firebase.functions().httpsCallable('awardPoints');
        var payload = { pts: pts, action: reason || '', reason: reason || '' };
        if (channelId) payload.channelId = channelId;
        if (tickets) payload.tickets = tickets;
        if (streakFreezes) payload.streakFreezes = streakFreezes;
        if (badgeId) payload.badgeId = badgeId;
        if (extra && typeof extra === 'object') Object.assign(payload, extra);
        if (!payload.actionKey) {
            var inferredKey = inferAwardActionKey(reason, badgeId, extra);
            if (inferredKey) payload.actionKey = inferredKey;
        }
        if (!_isBadgeEarned && pts > 0 && typeof window._previewDailyXpGain === 'function') {
            var _xpDoubled = typeof window._doubleXpUntilMs === 'function' && window._doubleXpUntilMs(currentUser) > Date.now();
            _xpPreview = window._previewDailyXpGain(pts, { doubled: _xpDoubled });
        }
        var result = await awardPointsFn(payload);
        if (result.data && result.data.dailyActionCapped) {
            if (typeof showToast === 'function') showToast('⏳ ' + (result.data.error || 'Daily limit reached for this action.'), 6000);
        }
        if (result.data && result.data.cooldown) {
            if (typeof showToast === 'function') showToast('⏳ ' + (result.data.error || 'Slow down a bit.'), 4000);
        }
        if (result.data && result.data.success) {
            var awarded = result.data.awarded || 0;
            if (result.data.doubleXpUntil && typeof currentUser !== 'undefined' && currentUser) {
                currentUser.doubleXpUntil = result.data.doubleXpUntil;
                currentUser.doubleXPExpiry = result.data.doubleXpUntil;
            }
            var totalAdded = awarded;
            // For badge_earned: notify here (deferred from eager path above) - server confirmed it's real
            if (_isBadgeEarned && awarded > 0 && typeof notifySelfPoints === 'function') {
                notifySelfPoints(awarded, reason);
            }
            // Correct the eager notification entry if CF awarded less than expected (daily cap)
            if (!_isBadgeEarned && _eagerNotifyTs && awarded !== (pts) && typeof _correctLastPointsNotif === 'function') {
                _correctLastPointsNotif(_eagerNotifyTs, awarded);
            }
            if (totalAdded > 0) {
                currentUser.points = (currentUser.points || 0) + totalAdded;
                window._xpDisplayAwardAt = Date.now();
                _showPointsToast(awarded, reason, result.data.doubled === true);
            }
            if (result.data.dailyXp != null && typeof window._paintDailyXpMeter === 'function') {
                window._serverDailyXp = {
                    signedIn: true,
                    dailyXp: result.data.dailyXp,
                    dailyCap: result.data.dailyCap || 1000,
                    fullUntil: result.data.fullUntil || 500,
                    halfUntil: result.data.halfUntil || 900,
                    pastCap: result.data.pastCap === true,
                    _xpNotedAt: Date.now()
                };
                // Keep the Today card's status cache on this total. A later
                // paint must not put the older triviaXpStatus result back.
                if (typeof window._noteServerDailyXp === 'function') window._noteServerDailyXp(window._serverDailyXp);
                else window._paintDailyXpMeter(window._serverDailyXp);
            } else if (_xpPreview && typeof window._revertDailyXpPreview === 'function') {
                window._revertDailyXpPreview(_xpPreview);
                _xpPreview = null;
            }
            if (result.data.capped || result.data.pastCap) {
                var _capNotifKey = 'btc_daily_cap_notified_' + new Date(Date.now() - 5 * 3600000).toISOString().split('T')[0];
                if (!localStorage.getItem(_capNotifKey)) {
                    localStorage.setItem(_capNotifKey, '1');
                    showToast('Daily cap hit (1,000). Full through 500, half through 900, then a quarter. More XP today is not awarded.', 8000);
                    _updateCapIndicator(true);
                }
            }
        }
    } catch (e) {
        // [SECURITY] No local fallback - server is the only source of truth for points
        console.warn('[POINTS] Cloud Function failed:', e.message);
        if (_xpPreview && typeof window._revertDailyXpPreview === 'function') {
            try { window._revertDailyXpPreview(_xpPreview); } catch (eRev) {}
            _xpPreview = null;
        }
        var _ptsMsg = String((e && e.message) || '');
        if (typeof showToast === 'function' && !e.mfaCancelled && _ptsMsg.indexOf(MFA_EARN_CANCEL_MSG) === -1) {
            showToast('⏳ XP will sync when connection restores');
        }
        // Re-throw so callers (.then/.catch in badges.js) can roll back on network failure.
        throw e;
    }
    updateRankUI();
    if (typeof window.refreshXpDisplays === 'function') window.refreshXpDisplays();
    if (typeof renderProgressRings === 'function') renderProgressRings();
    refreshLeaderboardIfOpen();
    if (typeof nachoOnPoints === 'function') nachoOnPoints(pts);
    return result; // Return CF result so callers can check success/failure
}

// Helper: smart toast throttling for point awards
function _showPointsToast(pts, reason, doubled) {
    var _show = false;
    if (pts >= 25) {
        _show = true;
    } else if (reason && reason.length > 0) {
        window._lastPtsToast = window._lastPtsToast || 0;
        if (Date.now() - window._lastPtsToast > 30000) _show = true;
    }
    if (_show && reason) {
        window._lastPtsToast = Date.now();
        var mark = doubled === true ? ' 2x' : '';
        showToast('+' + pts + ' XP' + mark + ' - ' + reason, 2500);
    }
}

// Points notification log - stored in localStorage for the bell panel
// Defined here (in bundle) so it's available before lazy-loaded notifications.js
window.notifySelfPoints = function(pts, reason) {
    if (!pts || pts < 1) return;
    if (!reason || reason === '') return;
    var ts = Date.now();
    var entry = { pts: pts, reason: reason, ts: ts, read: false };
    try {
        var log = JSON.parse(localStorage.getItem('btc_points_log') || '[]');
        log.push(entry);
        if (log.length > 500) log = log.slice(log.length - 500);
        localStorage.setItem('btc_points_log', JSON.stringify(log));
    } catch(e) {}
    // Badge update (if notifications.js has loaded)
    if (typeof _updatePointsBadge === 'function') _updatePointsBadge();
    return ts; // return ts so callers can correct the entry post-CF if needed
};

// Correct a previously-logged notification entry when server returns a different (capped) value.
// Matches by timestamp; updates pts in-place so 'Today\'s earnings' reflects reality.
window._correctLastPointsNotif = function(ts, actualPts) {
    if (!ts || actualPts < 0) return;
    try {
        var log = JSON.parse(localStorage.getItem('btc_points_log') || '[]');
        // Walk backwards — the entry we want is almost always the last one
        for (var i = log.length - 1; i >= Math.max(0, log.length - 5); i--) {
            if (log[i].ts === ts) {
                if (actualPts === 0) {
                    log.splice(i, 1); // remove entirely if nothing was awarded
                } else {
                    log[i].pts = actualPts;
                }
                localStorage.setItem('btc_points_log', JSON.stringify(log));
                if (typeof _updatePointsBadge === 'function') _updatePointsBadge();
                break;
            }
        }
    } catch(e) {}
};

// Auto-refresh leaderboard if it's currently open
// Switch leaderboard period WITHOUT closing - used by the tab buttons.
// The snapshot for the new tab is painted from localStorage inside toggleLeaderboard.
function _lbSwitchPeriod(period) {
    window._lbPeriod = period;
    var lb = document.getElementById('leaderboard');
    if (!lb) return;
    lb.classList.add('open');
    lb.classList.remove('minimized');
    var fab = document.getElementById('lbFloatBtn');
    if (fab) fab.style.display = 'none';
    lb.classList.remove('open');
    toggleLeaderboard();
}
window._lbSwitchPeriod = _lbSwitchPeriod;

function refreshLeaderboardIfOpen() {
    var lb = document.getElementById('leaderboard');
    if (lb && lb.classList.contains('open') && !lb.classList.contains('minimized')) {
        // Clear cache so next open fetches fresh data
        window._lbCache = null;
        window._lbCacheTime = null;
        // In-place update: find the current user's row and update score
        var meRow = lb.querySelector('.lb-me .lb-score');
        if (meRow && currentUser) {
            meRow.textContent = (currentUser.points || 0).toLocaleString() + ' XP';
        }
    }
}

// Called from go() when user opens a channel
async function onChannelOpen(channelId) {
    if (typeof nachoOnChannel === 'function') nachoOnChannel(channelId);
    if (!currentUser || !rankingReady) return;

    // Only award points for channels NEVER visited before (persisted)
    if (!allTimeChannels.has(channelId)) {
        allTimeChannels.add(channelId);
        sessionChannels.add(channelId);

        let ptsAwarded = POINTS.openChannel;

        // Update local tracking
        if (currentUser._isLocal) {
            currentUser.channelsVisited = (currentUser.channelsVisited || 0) + 1;
        } else {
            currentUser.channelsVisited = (currentUser.channelsVisited || 0) + 1;
        }
        if (currentUser.readChannels) {
            if (currentUser.readChannels.indexOf(channelId) === -1) currentUser.readChannels.push(channelId);
        } else {
            currentUser.readChannels = [channelId];
        }
        // Also mirror to visitedChannelsList so the Sats requirements checklist
        // updates immediately (the Cloud Function will add it server-side too,
        // but we don't want the UI to lag by a round-trip).
        if (!Array.isArray(currentUser.visitedChannelsList)) currentUser.visitedChannelsList = [];
        if (currentUser.visitedChannelsList.indexOf(channelId) === -1) currentUser.visitedChannelsList.push(channelId);
        // Award points + track channel visit server-side (Cloud Function handles both atomically)
        await awardPoints(ptsAwarded, '📖 New channel explored', channelId);

        // Show leaderboard only if forced or during specific onboarding by Nacho
        // (Removed auto-show on every new channel visit)
        // if (typeof showLeaderboardAuto === 'function') showLeaderboardAuto();

        // Update exploration map + toast
        if (typeof renderExplorationMap === 'function') renderExplorationMap();
        if (typeof renderUserWorldMap === 'function') renderUserWorldMap();
        if (typeof showToast === 'function') {
            const totalCh = typeof CHANNELS !== 'undefined' ? Object.keys(CHANNELS).length : 146;
            const pct = Math.round((allTimeChannels.size / totalCh) * 100);
            showToast('🗺️ Exploration Map: ' + allTimeChannels.size + ' channels reached (' + pct + '%)');
        }

        // Bonus for exploring 10+ unique channels total
        if (allTimeChannels.size === 10) {
            await awardPoints(POINTS.explore10, 'Explorer bonus! 10 topics 🎉');
        }
    }

    // Reset read timer for new channel
    readSeconds = 0;
    lastReadAward = 0;

    // Sync read channel to Firebase
    syncReadToFirebase(channelId);

    // Notify quest system
    if (typeof onChannelVisitForQuest === 'function') onChannelVisitForQuest(channelId);
}

// Sync read checkmarks to Firebase
async function syncReadToFirebase(channelId) {
    // readChannels is now blocked in Firestore rules - channel tracking goes through awardPoints CF
    // This function is kept as a no-op for backward compatibility
}

// Sync favorites to Firebase (called from index.html)
async function syncFavsToFirebase() {
    if (!currentUser || !db || !auth.currentUser || currentUser._isLocal) return;
    try {
        const favs = JSON.parse(localStorage.getItem('btc_favs') || '[]');
        await db.collection('users').doc(auth.currentUser.uid).update({
            favorites: favs
        });
    } catch(e) {}
}

// Sync bookmarks to Firebase
async function syncBookmarksToFirebase() {
    if (!currentUser || !db || !auth.currentUser || currentUser._isLocal) return;
    try {
        const bm = JSON.parse(localStorage.getItem('btc_bookmarks') || '[]');
        await db.collection('users').doc(auth.currentUser.uid).update({
            bookmarks: bm
        });
    } catch(e) {}
}
window.syncBookmarksToFirebase = syncBookmarksToFirebase;

// Sync badges and scholar status to Firebase
// syncProgressToFirebase removed - badges and scholar status are synced inline at award time

// Restore visited UI checkmarks
function restoreVisitedUI() {
    const visited = JSON.parse(localStorage.getItem('btc_visited_channels') || '[]');
    visited.forEach(id => {
        document.querySelectorAll('.ch-btn').forEach(b => {
            if (b.getAttribute('onclick') && b.getAttribute('onclick').includes("'" + id + "'")) {
                b.classList.add('visited');
            }
        });
    });
}

let lastActivityTime = Date.now();
let lastScrollPos = 0;
let hasScrolledSinceLastAward = false;

// Track user activity
function trackActivity() {
    lastActivityTime = Date.now();
}
function trackScroll() {
    const main = document.getElementById('main');
    if (main && Math.abs(main.scrollTop - lastScrollPos) > 30) {
        lastScrollPos = main.scrollTop;
        hasScrolledSinceLastAward = true;
        lastActivityTime = Date.now();
    }
}

// Listen for real user activity
// mousemove is throttled: fires hundreds of times/sec on desktop — cap at 2/sec
var _mmThrottleTs = 0;
document.addEventListener('mousemove', function() {
    var _now = Date.now();
    if (_now - _mmThrottleTs < 500) return;
    _mmThrottleTs = _now;
    trackActivity();
});
document.addEventListener('keydown', trackActivity);
document.addEventListener('touchstart', trackActivity, { passive: true });
document.addEventListener('click', trackActivity);
// Skip trackScroll when tab is in background
setInterval(function() { if (!document.hidden) trackScroll(); }, 2000);

function startReadTimer() {
    if (readTimer) clearInterval(readTimer);
    readTimer = setInterval(async () => {
        if (!currentUser || !rankingReady) return;
        if (document.hidden) return; // Tab not focused

        // Must have been active in last 45 seconds AND scrolled since last award
        const idleSeconds = (Date.now() - lastActivityTime) / 1000;
        if (idleSeconds > 45) return; // AFK
        if (!hasScrolledSinceLastAward) return; // No scrolling

        readSeconds++;
        // Track for Nacho bubble quiz trigger — only write every 5s to avoid sync I/O every second
        if (readSeconds % 5 === 0) sessionStorage.setItem('btc_channel_read_seconds', readSeconds.toString());
        if (readSeconds - lastReadAward >= 30) {
            lastReadAward = readSeconds;
            hasScrolledSinceLastAward = false;

            // Anti-abuse: max 5 read rewards per channel per day
            var _chId = window.currentChannelId || 'unknown';
            var _readCapKey = 'btc_read_cap_' + _chId + '_' + new Date().toISOString().split('T')[0];
            var _readCount = parseInt(localStorage.getItem(_readCapKey) || '0');
            if (_readCount >= 5) return; // capped for this channel today
            localStorage.setItem(_readCapKey, (_readCount + 1).toString());

            // Use awardPoints for global daily cap enforcement
            await awardPoints(POINTS.readTime, '');
        }
    }, 1000);
}

function getLevel(points) {
    let level = LEVELS[0];
    for (const l of LEVELS) {
        if (points >= l.min) level = l;
    }
    const nextIdx = LEVELS.indexOf(level) + 1;
    const next = nextIdx < LEVELS.length ? LEVELS[nextIdx] : null;
    return { ...level, next };
}

function updateGuestPointsBanner() {
    var banner = document.getElementById('guestPointsBanner');
    if (!currentUser || !auth || !auth.currentUser) {
        if (banner) banner.style.display = 'none';
        return;
    }
    var isAnon = auth.currentUser.isAnonymous;
    if (!isAnon) {
        if (banner) banner.style.display = 'none';
        return;
    }
    // Mobile: don't show old guest banner - user info is in the mobile top bar
    if (window.innerWidth <= 900) {
        if (banner) banner.style.display = 'none';
        return;
    }
    var pts = currentUser.points || 0;
    if (pts < 1) {
        if (banner) banner.style.display = 'none';
        return;
    }
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'guestPointsBanner';
        banner.style.cssText = 'position:fixed;top:12px;right:20px;z-index:200;display:flex;align-items:center;gap:10px;padding:10px 16px;background:linear-gradient(135deg,#1a1a2e,#2d1f4e);border:2px solid #f7931a;border-radius:14px;box-shadow:0 4px 20px rgba(247,147,26,0.3);font-size:0.85rem;cursor:pointer;transition:0.3s;max-width:320px;';
        banner.onclick = function(e) {
            // Don't trigger sign-in if the click was on the minimize toggle
            if (e && e.target && e.target.closest && e.target.closest('.banner-toggle')) return;
            showSignInPrompt();
        };
        document.body.appendChild(banner);
    }
    // Restore previous minimized state so users don't have to re-minimize on every page nav
    try {
        if (localStorage.getItem('btc_signin_banner_min') === '1') banner.classList.add('banner-min');
        else banner.classList.remove('banner-min');
    } catch(e) {}
    var lv = getLevel(pts);
    var isMin = banner.classList.contains('banner-min');
    banner.innerHTML =
        '<div style="display:flex;flex-direction:column;gap:2px;">' +
            '<div style="display:flex;align-items:center;gap:6px;">' +
                '<span style="font-size:1.2rem;">' + lv.emoji + '</span>' +
                '<span style="color:#f7931a;font-weight:800;font-size:1rem;">' + pts.toLocaleString() + ' XP</span>' +
            '</div>' +
            '<div style="color:#ccc;font-size:0.75rem;">Sign in to keep your XP & get on the leaderboard!</div>' +
        '</div>' +
        '<div style="background:#f7931a;color:#000;padding:6px 14px;border-radius:10px;font-weight:800;font-size:0.8rem;white-space:nowrap;flex-shrink:0;">Sign Up Free →</div>' +
        '<button class="banner-toggle" aria-label="' + (isMin ? 'Expand' : 'Close') + ' sign-in banner" onclick="event.stopPropagation();toggleGuestPointsBanner()" style="' + (isMin ? 'background:rgba(0,0,0,0.35);border:none;border-radius:8px;color:#f7931a;font-weight:900;font-size:1.1rem;line-height:1;padding:6px 9px;cursor:pointer;font-family:inherit;flex-shrink:0;touch-action:manipulation;' : 'position:absolute;top:-6px;right:-6px;width:22px;height:22px;border-radius:50%;background:#111;border:1.5px solid #f7931a;color:#f7931a;font-weight:900;font-size:0.8rem;line-height:1;cursor:pointer;font-family:inherit;display:flex;align-items:center;justify-content:center;padding:0;touch-action:manipulation;box-shadow:0 2px 6px rgba(0,0,0,0.5);') + '">' + (isMin ? '⚡' : '✕') + '</button>';
    banner.style.display = 'flex';
}

window.toggleGuestPointsBanner = function() {
    var banner = document.getElementById('guestPointsBanner');
    if (!banner) return;
    var willMin = !banner.classList.contains('banner-min');
    banner.classList.toggle('banner-min', willMin);
    try { localStorage.setItem('btc_signin_banner_min', willMin ? '1' : '0'); } catch(e) {}
    updateGuestPointsBanner();
};

// ── Daily Cap Visual Indicator ──
function _updateCapIndicator(atCap) {
    var el = document.getElementById('userDisplay');
    if (!el) return;
    var _today = new Date().toISOString().split('T')[0];
    var _dailyKey = 'btc_daily_pts_' + _today;
    var _dailyPts = parseInt(localStorage.getItem(_dailyKey) || '0');
    if (atCap || _dailyPts >= 1000) {
        el.style.borderColor = '#ef4444';
        el.style.boxShadow = '0 0 12px rgba(239,68,68,0.3)';
        el.title = 'Daily XP cap reached (1,000). Full through 500, half through 900, then a quarter.';
        // Add cap badge if not present
        if (!document.getElementById('dailyCapBadge')) {
            var badge = document.createElement('span');
            badge.id = 'dailyCapBadge';
            badge.style.cssText = 'position:absolute;top:-6px;left:-6px;background:#ef4444;color:#fff;font-size:0.55rem;font-weight:800;padding:2px 6px;border-radius:8px;z-index:2;pointer-events:none;';
            badge.textContent = 'CAP';
            el.style.position = 'fixed'; // ensure positioned
            el.appendChild(badge);
        }
    } else {
        el.style.borderColor = 'var(--border)';
        el.style.boxShadow = '0 2px 10px rgba(0,0,0,0.2)';
        el.title = '';
        var badge = document.getElementById('dailyCapBadge');
        if (badge) badge.remove();
    }
}

function _checkCapOnLoad() {
    var _today = new Date().toISOString().split('T')[0];
    var _dailyKey = 'btc_daily_pts_' + _today;
    var _dailyPts = parseInt(localStorage.getItem(_dailyKey) || '0');
    if (_dailyPts >= 1000) {
        setTimeout(function() { _updateCapIndicator(true); }, 2000);
    }
}

function updateRankUI() {
    if (!currentUser) return;

    const lv = getLevel(currentUser.points || 0);

    // PERSISTENCE FIX: Ensure we don't celebrate 0 -> current on load
    // Initialize if this is the first ever run of updateRankUI
    if (!lastLevelName && lv.name) {
        lastLevelName = lv.name;
        lastLevelMin = lv.min;
    }

    // Always update the top-right user display, even if rankBar doesn't exist
    updateGuestPointsBanner();
    updateUserDisplay(lv);

    // Detect level-up - only celebrate going UP, never on initial load
    const highestLevelSeen = parseInt(localStorage.getItem('btc_highest_level_seen') || '0');
    if (levelUpReady && lastLevelName && lastLevelName !== lv.name && lv.min > lastLevelMin && lv.min > highestLevelSeen) {
        showLevelUpCelebration(lv);
        localStorage.setItem('btc_highest_level_seen', lv.min.toString());
        if (typeof notifySelfLevelUp === 'function') notifySelfLevelUp(lv.min, lv.name, lv.emoji);
        // Announce level-up directly to News tab (independent of SF contribution)
        if (typeof window.nachoGlobalAnnounce === 'function'
            && typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous) {
            var _lvUsername = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : null;
            if (_lvUsername) {
                window.nachoGlobalAnnounce(
                    '📊 @' + _lvUsername + ' just leveled up to ' + (lv.emoji || '') + ' ' + lv.name + '! ➡️ [Leaderboard](https://bitcoineducation.quest/#leaderboard)',
                    auth.currentUser.uid
                );
            }
        }

        // Satoshi's Favor contribution for level-ups - fire-and-forget
        if (typeof window.contributeSatoshiFavor === 'function') {
            var levelName = lv.name || '';
            var source = null;
            if (['Pleb','Pleb II','Pleb III','Stacker','Stacker II','Stacker III'].includes(levelName)) {
                source = 'level_up';
            } else if (['Maxi','Maxi II','Maxi III'].includes(levelName)) {
                source = 'level_up_5';
            } else if (['Papa John','Full Node','Whale','Sovereign','Cypherpunk','Satoshi'].includes(levelName)) {
                source = 'level_up_10';
            }
            if (source) {
                window.contributeSatoshiFavor(source, levelName);
            }
        }
    }
    lastLevelName = lv.name;
    lastLevelMin = lv.min;

    const bar = document.getElementById('rankBar');
    if (!bar) return;

    let progressHtml = '';
    if (lv.next) {
        const pct = Math.min(100, ((currentUser.points - lv.min) / (lv.next.min - lv.min)) * 100);
        progressHtml = '<div class="rank-progress"><div class="rank-progress-fill" style="width:' + pct + '%"></div></div>' +
            '<div class="rank-next">' + (lv.next.min - currentUser.points) + ' XP to ' + lv.next.emoji + ' ' + lv.next.name + '</div>';
    }

    const isAnon = auth.currentUser && auth.currentUser.isAnonymous;
    const signInLink = isAnon && currentUser.username ? '<div style="font-size:0.7rem;margin-top:4px;"><a href="#" onclick="event.stopPropagation();showSignInPrompt();return false;" style="color:var(--link);text-decoration:none;">🔗 Sign in to sync across devices</a></div>' : '';

    const streak = currentUser.streak || 0;
    const isMilestone = streak > 0 && (streak % 7 === 0 || streak === 30 || streak === 100 || streak === 365);
    const bestStreakVal = currentUser.bestStreak || 0;
    const streakHtml = (streak > 0 || bestStreakVal > 0) ? '<span class="rank-streak' + (isMilestone ? ' streak-milestone' : '') + '" style="color:#f97316;font-size:0.7rem;font-weight:700;' + (isMilestone ? 'animation:streakGlow 2s ease-in-out infinite;' : '') + '">🔥 ' + streak + (bestStreakVal > 0 ? '(' + bestStreakVal + ')' : '') + ' day streak' + (isMilestone ? ' ✨' : '') + '</span>' : '';
    const ticketHtml = (currentUser.orangeTickets || 0) > 0 ? '<span style="color:#f7931a;font-size:0.7rem;font-weight:700;margin-left:6px;"><svg viewBox="0 0 24 24" style="width:1em;height:1em;vertical-align:-0.15em;display:inline-block"><path fill="#f7931a" d="M22 10V6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v4c1.1 0 2 .9 2 2s-.9 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2s.9-2 2-2z"/></svg>' + currentUser.orangeTickets + '</span>' : '';

    // Cosmetics: profile frame glow
    var _ownedCosmetics = currentUser.ownedCosmetics || [];
    var _hasFrame = _ownedCosmetics.indexOf('profile_frame') !== -1;
    if (_hasFrame) {
        bar.style.boxShadow = '0 0 0 2px #f7931a, 0 0 14px rgba(247,147,26,0.4)';
        bar.style.border = '2px solid #f7931a';
    } else {
        bar.style.boxShadow = '';
        bar.style.border = '';
    }

    // Cosmetics: Nacho skin - show deer avatar next to username
    var _hasNachoSkin = _ownedCosmetics.indexOf('nacho_skin_nook') !== -1;
    var _nachoAvatarHtml = _hasNachoSkin
        ? '<img src="/nacho-deer.svg" style="width:18px;height:18px;border-radius:50%;border:1px solid #f7931a;vertical-align:-4px;margin-right:2px;filter:drop-shadow(0 0 4px rgba(247,147,26,0.6));" onerror="this.replaceWith(document.createTextNode(String.fromCodePoint(129420)))" />'
        : '';

    // Cosmetics: pinned badge
    var _pinnedBadgeHtml = '';
    if (currentUser.pinnedBadgeId) {
        var _pBadge = null;
        if (typeof BADGE_DEFS !== 'undefined') {
            for (var _bi = 0; _bi < BADGE_DEFS.length; _bi++) {
                if (BADGE_DEFS[_bi].id === currentUser.pinnedBadgeId) { _pBadge = BADGE_DEFS[_bi]; break; }
            }
        }
        if (_pBadge) {
            _pinnedBadgeHtml = '<span style="font-size:0.65rem;color:var(--text-muted);margin-left:4px;" title="' + escapeHtml(_pBadge.name) + '">' + escapeHtml(_pBadge.emoji) + ' ' + escapeHtml(_pBadge.name) + '</span>';
        }
    }

    bar.innerHTML =
        '<div class="rank-info" onclick="toggleLeaderboard()">' +
            '<span class="rank-level">' + lv.emoji + ' ' + lv.name + '</span>' +
            '<span class="rank-user">' + _nachoAvatarHtml + escapeHtml(currentUser.username || 'Anon') + '</span>' +
            '<span class="rank-pts">' + (currentUser.points || 0).toLocaleString() + ' XP</span>' +
            streakHtml + ticketHtml + _pinnedBadgeHtml +
        '</div>' + progressHtml + signInLink;
    bar.style.display = 'flex';

}

// Get user's display emoji - chosen badge or default level emoji
function getUserDisplayEmoji(lv) {
    var chosenBadge = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.displayBadge : null;
    if (chosenBadge) {
        // Look in BADGE_DEFS
        if (typeof BADGE_DEFS !== 'undefined') {
            for (var i = 0; i < BADGE_DEFS.length; i++) {
                if (BADGE_DEFS[i].id === chosenBadge) return BADGE_DEFS[i].emoji;
            }
        }
        // Look in HIDDEN_BADGES
        if (typeof HIDDEN_BADGES !== 'undefined') {
            for (var j = 0; j < HIDDEN_BADGES.length; j++) {
                if (HIDDEN_BADGES[j].id === chosenBadge) {
                    return HIDDEN_BADGES[j].hidden ? (HIDDEN_BADGES[j].revealEmoji || HIDDEN_BADGES[j].emoji) : HIDDEN_BADGES[j].emoji;
                }
            }
        }
    }
    return lv ? lv.emoji : '🌱';
}

function updateUserDisplay(lv) {
    // Suppress user display during direct link cooldown
    if (window._directLinkMode) {
        var _ud = document.getElementById('userDisplay');
        if (_ud) _ud.style.display = 'none';
        return;
    }
    // Hide old guest banner - we now use unified display
    var guestBanner = document.getElementById('guestPointsBanner');
    if (guestBanner) guestBanner.style.display = 'none';

    var isAnon = auth && auth.currentUser && auth.currentUser.isAnonymous && !currentUser.username;
    var hasUsername = currentUser && currentUser.username;
    var pts = (currentUser.points || 0);
    var streakBit = (currentUser.streak || 0) > 0 ? '<span style="color:#f97316;font-weight:700;font-size:0.7rem;">🔥' + currentUser.streak + '</span>' : '';
    var displayEmoji = getUserDisplayEmoji(lv);

    let el = document.getElementById('userDisplay');
    if (!el) {
        el = document.createElement('div');
        el.id = 'userDisplay';
        document.body.appendChild(el);
    }

    if (isAnon || (auth.currentUser && auth.currentUser.isAnonymous && !hasUsername)) {
        // Mobile: hide the fixed overlay - user info already lives in the mobile top bar.
        // Anonymous users on mobile see their stats in #mobileUserInfo, no need for the
        // intrusive bottom sign-up banner.
        var _isMob = window.innerWidth <= 900;
        if (_isMob) {
            el.setAttribute('data-mob-hidden', '1');
            el.style.display = 'none';
            return;
        }
        // If user dismissed the banner this session, keep it hidden.
        // Use a CSS class (which also has !important) so the "display:flex !important"
        // mobile rule can't resurrect it.
        if (sessionStorage.getItem('btc_signin_banner_dismissed') === '1') {
            el.classList.add('user-hidden');
            el.style.display = 'none';
            return;
        }
        // Otherwise ensure the hide class is removed (re-expanded state)
        el.classList.remove('user-hidden');
        // Consolidated Metric Dashboard + Guest Sign-in
        el.setAttribute('data-anon', '1');

        // NEW POSITIONING: Under sidebar branding for tablet/laptop
        if (!_isMob) {
            var sidebarHeader = document.querySelector('.sidebar-header');
            if (sidebarHeader && !document.getElementById('userDisplayContainer')) {
                var container = document.createElement('div');
                container.id = 'userDisplayContainer';
                container.style.padding = '16px 20px 24px';
                                sidebarHeader.parentNode.insertBefore(container, sidebarHeader.nextSibling);
                container.appendChild(el);
            }
            // Add horizontal row for Dashboard + Notifications
            el.style.cssText = 'position:relative;top:auto;right:auto;z-index:10;display:flex;flex-direction:row;align-items:center;gap:10px;padding:12px;background:rgba(247,147,26,0.05);border:1px solid rgba(247,147,26,0.2);border-radius:12px;cursor:default;transition:0.3s;width:100%;';
        } else {
            el.style.cssText = 'position:fixed;bottom:var(--above-fab, calc(72px + env(safe-area-inset-bottom, 0px) + 12px + 48px + 10px));left:12px;right:12px;z-index:200;display:flex;align-items:center;gap:10px;padding:10px 16px;background:linear-gradient(135deg,#1a1a2e,#2d1f4e);border:2px solid #f7931a;border-radius:14px;box-shadow:0 4px 20px rgba(247,147,26,0.3);font-size:0.85rem;cursor:pointer;';
        }

        el.onclick = function(e) { if(!_isMob && e.target.closest('button')) return; showSettingsPage('account'); };

        el.innerHTML =
            (_isMob ? '<button onclick="event.stopPropagation();minimizeSignUpBanner();" style="position:absolute;top:-8px;right:-8px;background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);color:var(--text-muted,#888);width:24px;height:24px;border-radius:50%;font-size:0.75rem;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:1;padding:0;line-height:1;">▼</button>' : '') +
            '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;">' +
                '<div style="display:flex;justify-content:space-between;align-items:center;width:100%;">' +
                    '<div style="display:flex;align-items:center;gap:6px;">' +
                        '<span style="font-size:1.1rem;">' + lv.emoji + '</span>' +
                        '<span style="color:var(--text);font-weight:700;font-size:0.8rem;">GUEST</span>' +
                        '<span style="color:#f7931a;font-weight:800;font-size:0.8rem;">' + pts.toLocaleString() + ' XP</span>' +
                    '</div>' +
                '</div>' +
                (function() {
                    var cp = parseFloat(localStorage.getItem('btc_last_price')) || 0;
                    var ch = parseInt(localStorage.getItem('btc_last_height')) || 0;
                    if (typeof nachoLiveData !== 'undefined' && nachoLiveData.price) cp = nachoLiveData.price;
                    if (typeof nachoLiveData !== 'undefined' && nachoLiveData.blockHeight) ch = nachoLiveData.blockHeight;

                    var s = '<div id="userDisplayLive" style="display:flex;align-items:center;gap:12px;padding-top:4px;' + (_isMob ? 'font-size:0.7rem;' : 'font-size:0.75rem;') + '">';
                    if (cp) s += '<div style="display:flex;align-items:center;gap:4px;"><span style="color:#f7931a;font-weight:900;">₿</span> <span style="color:var(--heading);font-weight:800;font-family:monospace;">$' + Math.round(cp).toLocaleString() + '</span></div>';
                    if (ch) s += '<a href="https://mempool.space" target="_blank" rel="noopener" onclick="event.stopPropagation();" style="display:flex;align-items:center;gap:4px;color:var(--text-muted);text-decoration:none;font-weight:700;" title="View on mempool.space"><span style="color:#6366f1;">⛓️</span> <span style="font-family:monospace;">' + ch.toLocaleString() + '</span></a>';
                    return s + '</div>';
                })() +
                (_isMob ? '<div style="color:#aaa;font-size:0.7rem;margin-top:2px;">Sign in to keep your XP!</div>' : '') +
            '</div>' +
            (!_isMob ? '<div id="notifBellPlaceholder" style="width:40px;height:40px;display:flex;align-items:center;justify-content:center;"></div>' : '') +
            (!_isMob ? '<div onclick="event.stopPropagation();showUsernamePrompt();" style="background:#f7931a;color:#000;padding:6px 12px;border-radius:8px;font-weight:900;font-size:0.65rem;white-space:nowrap;cursor:pointer;">SIGN UP</div>' : '') +
            (_isMob ? '<div onclick="event.stopPropagation();showUsernamePrompt();" style="margin-left:auto;background:#f7931a;color:#000;padding:6px 14px;border-radius:10px;font-weight:800;font-size:0.8rem;white-space:nowrap;">Sign Up →</div>' : '');
    } else {
        // Signed in user
        el.removeAttribute('data-anon');
        el.removeAttribute('data-mob-hidden');
        var _isMob = window.innerWidth <= 900;

        // dashboardFloatBtn is static HTML - just ensure onclick is wired
        var dashBtn = document.getElementById('dashboardFloatBtn');
        if (!dashBtn) {
            dashBtn = document.createElement('div');
            dashBtn.id = 'dashboardFloatBtn';
            dashBtn.className = 'fab-btn';
            dashBtn.innerHTML = '📊';
            dashBtn.title = 'Bitcoin Metrics';
            document.body.appendChild(dashBtn);
        }
        dashBtn.onclick = function() { if (typeof toggleDashboard === 'function') toggleDashboard(); };

        // Mobile: hide the fixed overlay entirely - user info lives in the mobile-bar instead
        if (_isMob) {
            el.style.display = 'none';
            // updateRankUI will populate #mobileUserInfo in the mobile-bar
            return;
        }

        if (!_isMob) {
            var sidebarHeader = document.querySelector('.sidebar-header');
            if (sidebarHeader && !document.getElementById('userDisplayContainer')) {
                var container = document.createElement('div');
                container.id = 'userDisplayContainer';
                container.style.padding = '16px 20px 24px';
                                sidebarHeader.parentNode.insertBefore(container, sidebarHeader.nextSibling);
                container.appendChild(el);
            }
            el.style.cssText = 'position:relative;top:auto;right:auto;z-index:10;display:flex;flex-direction:row;align-items:center;gap:10px;padding:10px;background:rgba(255,255,255,0.03);border:1px solid var(--border);border-radius:10px;cursor:pointer;width:100%;';
        } else {
            el.style.cssText = 'position:fixed;top:12px;right:20px;z-index:200;display:flex;align-items:center;gap:8px;padding:8px 14px;background:var(--bg-side);border:1px solid var(--border);border-radius:10px;font-size:0.8rem;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,0.2);';
        }

        // Clicking the user display opens settings (except block height link)
        el.onclick = function(e) { if (e.target.closest('a')) return; showSettings(); };

        var displayName = currentUser.username || (auth.currentUser && auth.currentUser.displayName) || 'Anon';

        // Show BOTH display badge and rank emoji if a badge is selected
        var chosenBadge = currentUser.displayBadge;
        var iconsHtml = '';
        if (chosenBadge) {
            iconsHtml = '<span style="font-size:1.1rem;margin-right:2px;">' + displayEmoji + '</span> ' +
                         '<span style="font-size:0.9rem;opacity:0.7;">' + lv.emoji + '</span>';
        } else {
            iconsHtml = '<span style="font-size:1.1rem;">' + lv.emoji + '</span>';
        }

        el.innerHTML =
            '<div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;">' +
               '<div style="display:flex;align-items:center;gap:6px;">' +
                   iconsHtml +
                   '<span style="color:var(--heading);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escapeHtml(displayName) + '</span>' +
                   (streakBit ? '<span style="margin-left:4px;">' + streakBit + '</span>' : '') +
               '</div>' +
               (function() {
                    var cp = parseFloat(localStorage.getItem('btc_last_price')) || 0;
                    var ch = parseInt(localStorage.getItem('btc_last_height')) || 0;
                    if (typeof nachoLiveData !== 'undefined' && nachoLiveData.price) cp = nachoLiveData.price;
                    if (typeof nachoLiveData !== 'undefined' && nachoLiveData.blockHeight) ch = nachoLiveData.blockHeight;
                    var s = '<div id="userDisplayLive" style="display:flex;align-items:center;gap:12px;font-size:0.7rem;opacity:0.8;">';
                    if (cp) s += '<div style="display:flex;align-items:center;gap:4px;"><span style="color:#f7931a;font-weight:900;">₿</span> <span style="font-family:monospace;">$' + Math.round(cp).toLocaleString() + '</span></div>';
                    if (ch) s += '<a href="https://mempool.space" target="_blank" rel="noopener" onclick="event.stopPropagation();" style="display:flex;align-items:center;gap:4px;color:#aaa;text-decoration:none;" title="View on mempool.space"><span style="color:#6366f1;">⛓️</span> <span style="font-family:monospace;">' + ch.toLocaleString() + '</span></a>';
                    s += '<span style="color:#f7931a;font-weight:700;">' + pts.toLocaleString() + ' XP</span>';
                    return s + '</div>';
                })() +
               (function() {
                    var _pof = (typeof currentUser !== 'undefined' && currentUser) ? parseInt(currentUser.pendingOverflow || 0, 10) : 0;
                    if (_pof <= 0) return '';
                    var _dLeft = Math.ceil(_pof / 1000);
                    return '<div onclick="event.stopPropagation();if(typeof showSettingsPage===\'function\')showSettingsPage(\'sats\')" style="display:flex;align-items:center;gap:5px;background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.3);border-radius:6px;padding:4px 7px;margin-top:4px;cursor:pointer;" title="Queued overflow XP — drips 1,000 XP/day on your next visits">' +
                        '<span style="font-size:0.65rem;">⏳</span>' +
                        '<span style="font-size:0.6rem;font-weight:700;color:#a5b4fc;">Queued:</span>' +
                        '<span style="font-size:0.6rem;font-weight:900;font-family:monospace;color:#c7d2fe;">+' + _pof.toLocaleString() + ' XP</span>' +
                        '<span style="font-size:0.55rem;color:#6366f1;font-weight:700;margin-left:auto;">~' + _dLeft + 'd</span>' +
                    '</div>';
                })() +
            '</div>' +
            (!_isMob ? '<div id="notifBellPlaceholder" style="width:40px;height:40px;display:flex;align-items:center;justify-content:center;"></div>' : '');
    }
    el.style.display = 'flex';

    // dashboardFloatBtn is now created earlier (before mobile early-return) to ensure it shows on mobile too

    // Update mobile top bar user info (username + price + block height + pts)
    const mobileInfo = document.getElementById('mobileUserInfo');
    if (mobileInfo && window.innerWidth <= 900) {
        var chosenBadge = currentUser.displayBadge;
        var mobileIcons = displayEmoji;
        if (chosenBadge) mobileIcons += ' ' + lv.emoji;
        var pts = (currentUser.points || 0);
        var _cp = parseFloat(localStorage.getItem('btc_last_price')) || 0;
        var _ch = parseInt(localStorage.getItem('btc_last_height')) || 0;
        if (typeof nachoLiveData !== 'undefined' && nachoLiveData.price) _cp = nachoLiveData.price;
        if (typeof nachoLiveData !== 'undefined' && nachoLiveData.blockHeight) _ch = nachoLiveData.blockHeight;
        var nameStr = escapeHtml(currentUser.username || (isAnon ? 'Anonymous' : 'Anon'));
        var s = '<span style="cursor:pointer;" onclick="if(typeof showSettings===\'function\')showSettings()">' + mobileIcons + ' <b>' + nameStr + '</b></span>';
        if (_cp) s += ' <span style="color:#f7931a;font-weight:900;">₿</span> <span style="font-family:monospace;">$' + Math.round(_cp).toLocaleString() + '</span>';
        if (_ch) s += ' <span style="color:#6366f1;">⛓️</span> <span style="font-family:monospace;">' + _ch.toLocaleString() + '</span>';
        s += ' <span style="color:#f7931a;font-weight:700;">' + pts.toLocaleString() + ' XP</span>';
        var _mobOf = (typeof currentUser !== 'undefined' && currentUser) ? parseInt(currentUser.pendingOverflow || 0, 10) : 0;
        if (_mobOf > 0) s += ' <span onclick="event.stopPropagation();if(typeof showSettingsPage===\'function\')showSettingsPage(\'sats\')" style="display:inline-flex;align-items:center;gap:2px;background:rgba(99,102,241,0.15);border:1px solid rgba(99,102,241,0.35);border-radius:4px;padding:1px 5px;cursor:pointer;" title="Queued overflow XP"><span style="font-size:0.55rem;">⏳</span><span style="font-size:0.58rem;font-weight:800;font-family:monospace;color:#a5b4fc;">+' + _mobOf.toLocaleString() + '</span></span>';
        mobileInfo.innerHTML = s;
        mobileInfo.setAttribute('data-auth-live', '1');
        mobileInfo.style.display = 'inline';
        mobileInfo.style.maxWidth = 'none';
    }

    // Update home page welcome banner
    const wb = document.getElementById('welcomeBanner');
    if (wb && currentUser.username) {
        // Sync auth button whenever we update the welcome banner to ensure identity consistency
        updateAuthButton();

        const streak = currentUser.streak || 0;
        const wbBestStreak = currentUser.bestStreak || 0;
        const streakText = (streak > 0 || wbBestStreak > 0) ? '<span style="color:#f97316;font-weight:700;"> · 🔥 ' + streak + (wbBestStreak > 0 ? '(' + wbBestStreak + ')' : '') + ' day streak</span>' : '';
        wb.innerHTML = '<span style="font-size:1.2rem;">' + lv.emoji + '</span> ' +
            '<span style="color:var(--heading);font-weight:700;">Welcome back, ' + escapeHtml(currentUser.username || 'Anon') + '!</span>' +
            '<span style="color:var(--text-muted);font-size:0.85rem;"> · ' + lv.name + ' · ' + (currentUser.points || 0).toLocaleString() + ' XP</span>' +
            streakText +
            '<div style="color:var(--text-faint);font-size:0.75rem;margin-top:4px;">⚙️ Tap here for Account & Settings</div>';
        wb.style.display = 'block';
        wb.removeAttribute('data-simplified-hidden');
    }
}
let lbAutoShown = false;

function showLeaderboardAuto() {
    if (lbAutoShown) return;
    lbAutoShown = true;
    const lb = document.getElementById('leaderboard');
    if (lb.classList.contains('open')) return;
    toggleLeaderboard();
}

function expandLeaderboard(e) {
    if (e) e.stopPropagation();
    document.querySelectorAll('.lb-extra').forEach(el => el.style.display = 'flex');
    const btn = document.getElementById('lbShowMore');
    if (btn) btn.remove();
}

function _resetLeaderboardZ(lb) {
    if (lb && lb.style) lb.style.zIndex = '';
}

function minimizeLeaderboard() {
    const lb = document.getElementById('leaderboard');
    const fab = document.getElementById('lbFloatBtn');
    lb.classList.remove('open');
    lb.classList.remove('minimized');
    _resetLeaderboardZ(lb);
    if (fab) fab.style.display = 'flex';
}

function hideLeaderboard() {
    const lb = document.getElementById('leaderboard');
    const fab = document.getElementById('lbFloatBtn');
    lb.classList.remove('open');
    lb.classList.remove('minimized');
    _resetLeaderboardZ(lb);
    if (fab) fab.style.display = 'flex';
}

// Prefix names and the PvP record line. Pure so a test can run this block
// without the page. Search results are usernames only.
var LbPrefix = (function () {
    function normalizePrefix(raw) {
        var text = String(raw == null ? '' : raw).replace(/^\s+|\s+$/g, '');
        if (text.charAt(0) === '@') text = text.slice(1).replace(/^\s+/, '');
        if (text.length > 40) text = text.slice(0, 40);
        return text.toLowerCase();
    }
    function prefixOk(q, anonymous) {
        if (!q || !/^[a-z0-9_\-.]+$/.test(q)) return false;
        if (anonymous && q.length < 2) return false;
        return true;
    }
    function prefixEnd(q) {
        return String(q || '') + '\uf8ff';
    }
    function publicNames(docs, query, limit) {
        var q = normalizePrefix(query);
        var cap = limit > 0 ? limit : 12;
        var out = [];
        var seen = {};
        (docs || []).forEach(function (doc) {
            if (!doc || out.length >= cap) return;
            if (doc.ghostMode === true) return;
            var raw = doc.username == null ? '' : String(doc.username);
            if (!raw || raw.indexOf('@') !== -1 || raw.indexOf(' ') !== -1) return;
            var sort = doc.username_lower ? String(doc.username_lower).toLowerCase() : raw.toLowerCase();
            if (!q || sort.indexOf(q) !== 0) return;
            if (seen[sort]) return;
            seen[sort] = true;
            out.push({ username: raw });
        });
        return out;
    }
    function pvpRecordText(wins, losses) {
        var w = Math.floor(Number(wins) || 0);
        var l = Math.floor(Number(losses) || 0);
        if (w < 0) w = 0;
        if (l < 0) l = 0;
        var games = w + l;
        var pct = games > 0 ? Math.round((w / games) * 100) : 0;
        return w + 'W - ' + l + 'L · ' + pct + '%';
    }
    return {
        DEBOUNCE_MS: 150,
        FETCH: 12,
        SHOW: 8,
        VISIBLE: 25,
        CAP: 50,
        normalizePrefix: normalizePrefix,
        prefixOk: prefixOk,
        prefixEnd: prefixEnd,
        publicNames: publicNames,
        pvpRecordText: pvpRecordText
    };
})();
window.LbPrefix = LbPrefix;

// Top 25 paint now. Ranks 26–50 append in idle/timeout batches so first paint stays short.
var _lbMoreHtml = {};
var _lbMoreSeq = 0;

function _lbCapRows(rows) {
    var list = rows || [];
    if (list.length > LbPrefix.CAP) return list.slice(0, LbPrefix.CAP);
    return list;
}

function _lbStashMore(html) {
    var id = 'lbMore' + (++_lbMoreSeq);
    _lbMoreHtml[id] = html;
    return id;
}
window._lbStashMore = _lbStashMore;

function _lbMoreButton(moreId, total, noun) {
    if (!moreId) return '';
    var n = total > LbPrefix.CAP ? LbPrefix.CAP : total;
    return '<button type="button" class="lb-more" data-lb-more="' + moreId + '" onclick="event.stopPropagation();_lbExpand(this)" style="width:100%;padding:10px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.85rem;cursor:pointer;font-family:inherit;margin:8px 0;">Show top ' + n + ' ' + noun + ' ▼</button>';
}
window._lbMoreButton = _lbMoreButton;

window._lbExpand = function (btn) {
    if (!btn) return;
    var id = btn.getAttribute('data-lb-more');
    var html = id && _lbMoreHtml[id];
    var parent = btn.parentNode;
    if (!html || !parent) { btn.remove(); return; }
    var holder = document.createElement('div');
    holder.innerHTML = html;
    while (holder.firstChild) parent.insertBefore(holder.firstChild, btn);
    delete _lbMoreHtml[id];
    btn.remove();
};

function _lbSplitRows(rows, render) {
    var capped = _lbCapRows(rows);
    var head = '';
    var restRows = [];
    for (var i = 0; i < capped.length; i++) {
        if (i < LbPrefix.VISIBLE) head += render(capped[i], i);
        else restRows.push({ row: capped[i], index: i });
    }
    return { html: head, rest: '', restRows: restRows, total: capped.length };
}

var _lbRestQueue = [];
var _lbRestKick = null;

function _lbEnqueueRest(listId, restRows, render) {
    if (!listId || !restRows || !restRows.length || typeof render !== 'function') return;
    _lbRestQueue = _lbRestQueue.filter(function (job) { return job.listId !== listId; });
    _lbRestQueue.push({ listId: listId, restRows: restRows, render: render, i: 0 });
}

function _lbRestMarker(listId, split, render) {
    if (!split || !split.restRows || !split.restRows.length) return '';
    _lbEnqueueRest(listId, split.restRows, render);
    return '<div data-lb-rest-end="' + listId + '"></div>';
}

function _lbIdle(fn) {
    if (typeof requestIdleCallback === 'function') {
        return requestIdleCallback(fn, { timeout: 200 });
    }
    return setTimeout(function () { fn({ timeRemaining: function () { return 0; } }); }, 0);
}

function _lbKickRestPaint() {
    if (_lbRestKick || !_lbRestQueue.length) return;
    _lbRestKick = _lbIdle(function (deadline) {
        _lbRestKick = null;
        var batch = 10;
        var loops = 0;
        while (_lbRestQueue.length && loops < 8) {
            loops++;
            var job = _lbRestQueue[0];
            var list = document.getElementById(job.listId);
            if (!list) { _lbRestQueue.shift(); continue; }
            var anchor = list.querySelector('[data-lb-rest-end="' + job.listId + '"]');
            var html = '';
            var n = 0;
            while (job.i < job.restRows.length && n < batch) {
                var item = job.restRows[job.i++];
                html += job.render(item.row, item.index);
                n++;
            }
            if (html) {
                var holder = document.createElement('div');
                holder.innerHTML = html;
                var parent = anchor && anchor.parentNode ? anchor.parentNode : list;
                while (holder.firstChild) {
                    if (anchor) parent.insertBefore(holder.firstChild, anchor);
                    else parent.appendChild(holder.firstChild);
                }
            }
            if (job.i >= job.restRows.length) {
                if (anchor && anchor.parentNode) anchor.parentNode.removeChild(anchor);
                _lbRestQueue.shift();
            }
            if (deadline && typeof deadline.timeRemaining === 'function' && deadline.timeRemaining() < 6) break;
        }
        if (_lbRestQueue.length) _lbKickRestPaint();
    });
}
window._lbKickRestPaint = _lbKickRestPaint;

// Exact rank on one board. One callable, never a full board read.
// The fourth board in this panel is Daily Streaks (All-Time / Current).
window._lbRankState = window._lbRankState || {};
var _lbRankGen = { xp: 0, quest: 0, predict: 0, streak: 0 };
var _lbRankTimer = {};

function _lbRankPeriod(board) {
    if (board === 'quest') return (typeof _questLbPeriod === 'function') ? _questLbPeriod() : 'alltime';
    if (board === 'predict') return window._predLbPeriod || 'alltime';
    if (board === 'streak') return window._streakLbPeriod === 'current' ? 'current' : 'alltime';
    return window._lbPeriod || 'alltime';
}

function _lbRankScoreText(board, period, data) {
    var n = Number(data && data.score) || 0;
    var text = n.toLocaleString();
    if (board === 'xp') {
        if (period === 'weekly') return text + ' wXP';
        if (period === 'monthly') return text + ' mXP';
        return text + ' XP';
    }
    if (board === 'quest') return text + ' \u00b7 ' + (Number(data.pct) || 0) + '%';
    if (board === 'predict') return (Number(data.pct) || n) + '%';
    return text + ' days';
}

function _lbRankLine(board, period, data) {
    if (!data || data.status !== 'ok') return (data && data.message) || 'No player found';
    return '#' + data.rank + ' @' + (data.username || 'Anon') + ' ' + _lbRankScoreText(board, period, data);
}

function _lbRankAuthUser() {
    if (typeof auth !== 'undefined' && auth && auth.currentUser) return auth.currentUser;
    if (window.auth && window.auth.currentUser) return window.auth.currentUser;
    return null;
}

function _lbRankBox(board) {
    var state = window._lbRankState[board] || {};
    var value = state.text || '';
    return '<div class="lb-rank-search" data-board="' + board + '">' +
        '<div class="lb-rank-search-row">' +
        '<input id="lbRankInput-' + board + '" class="lb-rank-input" type="text" maxlength="40" enterkeyhint="search" placeholder="Search username" value="' + escapeHtml(value) + '" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" oninput="_lbRankType(\'' + board + '\', this.value)" onkeydown="_lbRankKey(event, \'' + board + '\')">' +
        '<button type="button" class="lb-rank-find" onclick="_lbRankFindMe(\'' + board + '\')">Find me</button>' +
        '</div>' +
        _lbShareBtn(board) +
        '<div id="lbRankResult-' + board + '" class="lb-rank-result" hidden></div>' +
        '</div>';
}

function _lbRankPaint(board, data, period) {
    var el = document.getElementById('lbRankResult-' + board);
    if (!el) return;
    if (!data) {
        el.hidden = true;
        el.innerHTML = '';
        return;
    }
    el.hidden = false;
    var line = _lbRankLine(board, period || _lbRankPeriod(board), data);
    var html = '<div class="lb-rank-hit">' + escapeHtml(line) + '</div>';
    var suggestions = data.suggestions || [];
    if (suggestions.length) {
        html += '<div class="lb-rank-suggest">';
        suggestions.slice(0, 8).forEach(function (row) {
            var name = row && row.username;
            if (!name) return;
            html += '<button type="button" class="lb-rank-suggest-item" data-name="' + escapeHtml(name) + '" onclick="_lbRankPick(\'' + board + '\', this.getAttribute(\'data-name\'))">@' + escapeHtml(name) + '</button>';
        });
        html += '</div>';
    }
    el.innerHTML = html;
}

function _lbRankPaintNames(board, names) {
    var el = document.getElementById('lbRankResult-' + board);
    if (!el) return;
    window._lbSuggestShown = window._lbSuggestShown || {};
    window._lbSuggestShown[board] = names || [];
    if (!names || !names.length) {
        el.hidden = false;
        el.innerHTML = '<div class="lb-rank-hit">No matching username</div>';
        return;
    }
    var html = '<div class="lb-rank-suggest">';
    names.forEach(function (name) {
        html += '<button type="button" class="lb-rank-suggest-item" data-name="' + escapeHtml(name) + '" onclick="_lbRankPick(\'' + board + '\', this.getAttribute(\'data-name\'))">@' + escapeHtml(name) + '</button>';
    });
    html += '</div>';
    el.hidden = false;
    el.innerHTML = html;
}

var _lbNameCache = {};

function _lbNameNarrow(q) {
    var shorter = q.length > 1 ? q.slice(0, -1) : '';
    var parent = shorter && _lbNameCache[shorter];
    if (!parent || !parent.complete) return null;
    var rows = LbPrefix.publicNames(parent.docs, q, LbPrefix.SHOW);
    return { rows: rows, docs: parent.docs, complete: true };
}

async function _lbNamePrefix(board, q) {
    var cached = _lbNameCache[q];
    if (cached) return cached;
    var narrowed = _lbNameNarrow(q);
    if (narrowed) {
        _lbNameCache[q] = narrowed;
        return narrowed;
    }
    // Ghost mode cannot be excluded in a client list query: the field is
    // missing on ordinary profiles, so a != true filter would drop them.
    // leaderboardRank suggest mode runs suggestNames on the server, drops
    // ghosts before the response, and uses the same rate limit.
    var fn = firebase.functions().httpsCallable('leaderboardRank');
    var res = await fn({ board: board, period: _lbRankPeriod(board), username: q, suggest: true });
    var data = (res && res.data) || {};
    var names = [];
    (data.suggestions || []).forEach(function (row) {
        var name = row && row.username;
        if (!name || String(name).indexOf('@') !== -1) return;
        names.push({ username: String(name), username_lower: String(name).toLowerCase() });
    });
    var rows = LbPrefix.publicNames(names, q, LbPrefix.SHOW);
    var packed = { rows: rows, docs: names, complete: rows.length < LbPrefix.SHOW };
    _lbNameCache[q] = packed;
    return packed;
}

function _lbSuggestAnon() {
    var user = _lbRankAuthUser();
    return !!(user && user.isAnonymous);
}

async function _lbNameRun(board, raw) {
    var q = LbPrefix.normalizePrefix(raw);
    var gen = (_lbRankGen[board] = (_lbRankGen[board] || 0) + 1);
    if (!_lbRankAuthUser()) {
        _lbRankPaint(board, { status: 'not_found', message: 'Sign in to search the leaderboard.' });
        return;
    }
    if (!LbPrefix.prefixOk(q, _lbSuggestAnon())) {
        window._lbSuggestShown = window._lbSuggestShown || {};
        window._lbSuggestShown[board] = [];
        _lbRankPaint(board, null);
        return;
    }
    var hit = _lbNameCache[q] || _lbNameNarrow(q);
    if (hit) {
        _lbRankPaintNames(board, hit.rows.map(function (row) { return row.username; }));
        return;
    }
    try {
        hit = await _lbNamePrefix(board, q);
        if (gen !== _lbRankGen[board]) return;
        _lbRankPaintNames(board, (hit.rows || []).map(function (row) { return row.username; }));
    } catch (e) {
        if (gen !== _lbRankGen[board]) return;
        var code = (e && e.code) || '';
        var msg = (e && e.message) || '';
        var text = 'Search failed. Try again.';
        if (code.indexOf('resource-exhausted') !== -1 || msg.indexOf('Too many lookups') !== -1) text = 'Too many lookups. Try again in a minute.';
        else if (code.indexOf('unauthenticated') !== -1 || code.indexOf('permission-denied') !== -1) text = 'Sign in to search the leaderboard.';
        else if (code.indexOf('failed-precondition') !== -1) text = 'Rank lookup is still indexing. Try again shortly.';
        else if (code.indexOf('app-check') !== -1 || msg.indexOf('App Check') !== -1) text = 'Security check is not ready. Refresh and try again.';
        _lbRankPaint(board, { status: 'not_found', message: text });
    }
}

window._lbRankType = function (board, val) {
    window._lbRankState[board] = { text: val || '', me: false };
    clearTimeout(_lbRankTimer[board]);
    var q = LbPrefix.normalizePrefix(val);
    if (!q || !LbPrefix.prefixOk(q, _lbSuggestAnon())) {
        _lbRankGen[board] = (_lbRankGen[board] || 0) + 1;
        window._lbSuggestShown = window._lbSuggestShown || {};
        window._lbSuggestShown[board] = [];
        _lbRankPaint(board, null);
        return;
    }
    var ready = _lbNameCache[q] || _lbNameNarrow(q);
    if (ready) _lbRankPaintNames(board, ready.rows.map(function (row) { return row.username; }));
    _lbRankTimer[board] = setTimeout(function () { _lbNameRun(board, q); }, LbPrefix.DEBOUNCE_MS);
};

window._lbRankKey = function (event, board) {
    if (!event || event.key !== 'Enter') return;
    event.preventDefault();
    clearTimeout(_lbRankTimer[board]);
    var state = window._lbRankState[board] || {};
    var q = LbPrefix.normalizePrefix(state.text || '');
    var shown = (window._lbSuggestShown && window._lbSuggestShown[board]) || [];
    var exact = '';
    for (var i = 0; i < shown.length; i++) {
        if (String(shown[i]).toLowerCase() === q) { exact = shown[i]; break; }
    }
    if (exact) { _lbRankPick(board, exact); return; }
    if (shown.length === 1) { _lbRankPick(board, shown[0]); return; }
    _lbNameRun(board, q);
};

window._lbRankPick = function (board, name) {
    window._lbRankState[board] = { text: name, me: false };
    var input = document.getElementById('lbRankInput-' + board);
    if (input) input.value = name;
    _lbRankRun(board);
};

window._lbRankFindMe = function (board) {
    var name = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? String(currentUser.username) : '';
    window._lbRankState[board] = { text: name, me: true };
    var input = document.getElementById('lbRankInput-' + board);
    if (input) input.value = name;
    _lbRankRun(board);
};

function _lbRankReplay(board) {
    var state = window._lbRankState && window._lbRankState[board];
    if (!state) return;
    if (state.me || String(state.text || '').trim()) _lbRankRun(board);
}

function _lbRankReplayAll() {
    ['xp', 'quest', 'predict', 'streak'].forEach(_lbRankReplay);
}
window._lbRankReplayAll = _lbRankReplayAll;

async function _lbRankRun(board) {
    var state = window._lbRankState[board] || {};
    var resultEl = document.getElementById('lbRankResult-' + board);
    if (!resultEl) return;
    var gen = (_lbRankGen[board] = (_lbRankGen[board] || 0) + 1);
    var user = _lbRankAuthUser();
    if (!user) {
        _lbRankPaint(board, { status: 'not_found', message: 'Sign in to search the leaderboard.' });
        return;
    }
    var period = _lbRankPeriod(board);
    resultEl.hidden = false;
    resultEl.innerHTML = '<div class="lb-rank-hit">Searching\u2026</div>';
    try {
        var fn = firebase.functions().httpsCallable('leaderboardRank');
        var payload = { board: board, period: period };
        if (state.me) payload.me = true;
        else payload.username = state.text || '';
        var res = await fn(payload);
        if (gen !== _lbRankGen[board]) return;
        _lbRankPaint(board, (res && res.data) || { status: 'not_found', message: 'No player found' }, period);
    } catch (e) {
        if (gen !== _lbRankGen[board]) return;
        var code = (e && e.code) || '';
        var msg = (e && e.message) || '';
        var text = 'Search failed. Try again.';
        if (code.indexOf('resource-exhausted') !== -1 || msg.indexOf('Too many lookups') !== -1) text = 'Too many lookups. Try again in a minute.';
        else if (code.indexOf('unauthenticated') !== -1 || code.indexOf('permission-denied') !== -1) text = 'Sign in to search the leaderboard.';
        else if (code.indexOf('failed-precondition') !== -1) text = 'Rank lookup is still indexing. Try again shortly.';
        else if (code.indexOf('app-check') !== -1 || msg.indexOf('App Check') !== -1) text = 'Security check is not ready. Refresh and try again.';
        _lbRankPaint(board, { status: 'not_found', message: text });
    }
}


// ── Share my rank (one card per board) ──
// Reads the same leaderboardRank callable as "Find me". No writes.
var LB_SHARE_NAMES = { xp: 'XP Leaderboard', quest: 'Quests', predict: 'Top Predictors', streak: 'Daily Streaks', pvp: 'PVP Leaderboard' };
var LB_SHARE_PERIODS = { alltime: 'All Time', weekly: 'This Week', monthly: 'This Month', week: 'This Week', month: 'This Month', current: 'Current' };

function _lbShareSignedIn() {
    var u = _lbRankAuthUser();
    return !!(u && !u.isAnonymous && typeof currentUser !== 'undefined' && currentUser);
}

function _lbShareBtn(board) {
    if (!_lbShareSignedIn()) return '';
    return '<button type="button" class="lb-share-btn" data-board="' + board + '" onclick="event.stopPropagation();_lbShareRank(\'' + board + '\')">📤 Share my rank</button>';
}
window._lbShareBtn = _lbShareBtn;

function _lbShareLink() {
    var code = (typeof getReferralCode === 'function') ? getReferralCode() : null;
    if (!code || !/^[A-Za-z0-9]{6,28}$/.test(String(code))) return 'https://bitcoineducation.quest/';
    return 'https://bitcoineducation.quest/?ref=' + encodeURIComponent(code) + '&src=lbshare';
}

// Rank from the public snapshot already on this device. No callable, so no
// App Check wait. Sharing grants nothing, so a cached rank is fine here.
function _lbShareSnapRow(docId) {
    var doc = (typeof _lbSnapRead === 'function' && docId) ? _lbSnapRead(docId) : null;
    var me = _lbRankAuthUser();
    var rows = (doc && doc.rows) || [];
    for (var i = 0; i < rows.length; i++) {
        if (me && rows[i] && rows[i].uid === me.uid && Number(rows[i].rank) > 0) return rows[i];
    }
    return null;
}

async function _lbShareLookup(board) {
    if (board === 'pvp') {
        var pr = _lbShareSnapRow(LB_BOARDS.pvp && LB_BOARDS.pvp.docId);
        return pr ? { status: 'ok', rank: pr.rank, username: pr.username, scoreText: LbPrefix.pvpRecordText(pr.wins, pr.losses) } : null;
    }
    var period = _lbRankPeriod(board);
    if (board === 'xp') {
        var xr = _lbShareSnapRow(_lbBoardSpec(period).docId);
        if (xr) {
            var xd = { status: 'ok', rank: xr.rank, username: xr.username, score: Number(xr.value) || 0 };
            xd.scoreText = _lbRankScoreText(board, period, xd);
            xd.periodName = LB_SHARE_PERIODS[period] || '';
            return xd;
        }
    }
    // One callable. Its wrapper already waits for App Check once; no second wait.
    var res = await firebase.functions().httpsCallable('leaderboardRank')({ board: board, period: period, me: true });
    var d = res && res.data;
    if (!d || d.status !== 'ok' || !(Number(d.rank) > 0)) return null;
    d.scoreText = _lbRankScoreText(board, period, d);
    d.periodName = LB_SHARE_PERIODS[period] || '';
    return d;
}

function _lbShareFit(ctx, text, max, size, weight) {
    var s = size;
    do { ctx.font = weight + ' ' + s + 'px system-ui,-apple-system,Segoe UI,sans-serif'; s -= 2; } while (ctx.measureText(text).width > max && s > 18);
}

// Static frame is drawn once. Each card only paints the rank line on top.
var _lbShareFrame = null;
function _lbShareFrameCanvas() {
    if (_lbShareFrame) return _lbShareFrame;
    var W = 1080, H = 1080;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var ctx = c.getContext('2d');
    var g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#0b1220'); g.addColorStop(1, '#1a1206');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#f7931a'; ctx.lineWidth = 12; ctx.strokeRect(30, 30, W - 60, H - 60);
    ctx.textAlign = 'center'; ctx.fillStyle = '#f7931a';
    ctx.font = '800 52px system-ui,-apple-system,Segoe UI,sans-serif';
    ctx.fillText('₿ Bitcoin Quest™', W / 2, 140);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 44px system-ui,-apple-system,Segoe UI,sans-serif';
    ctx.fillText('Can you beat me? Learn Bitcoin and climb.', W / 2, 850);
    _lbShareFrame = c;
    try {
        c.toBlob(function (blob) {
            if (!blob) return;
            if (window._lbShareFrameUrl) {
                try { URL.revokeObjectURL(window._lbShareFrameUrl); } catch (e) {}
            }
            window._lbShareFrameUrl = URL.createObjectURL(blob);
        }, 'image/png');
    } catch (e) {}
    return c;
}

// Canvas text is drawn as text, never parsed as HTML.
function _lbShareCanvas(board, d, link) {
    var frame = _lbShareFrameCanvas();
    var W = frame.width, H = frame.height;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var ctx = c.getContext('2d');
    ctx.drawImage(frame, 0, 0);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#e2e8f0';
    var board_ = (LB_SHARE_NAMES[board] || 'Leaderboard') + (d.periodName ? ' · ' + d.periodName : '');
    _lbShareFit(ctx, board_, W - 160, 46, '700'); ctx.fillText(board_, W / 2, 230);
    ctx.fillStyle = '#f7931a'; ctx.font = '900 260px system-ui,-apple-system,Segoe UI,sans-serif';
    ctx.fillText('#' + Math.floor(Number(d.rank)), W / 2, 520);
    var name = '@' + String(d.username || (currentUser && currentUser.username) || 'Anon').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40);
    ctx.fillStyle = '#ffffff'; _lbShareFit(ctx, name, W - 160, 70, '800'); ctx.fillText(name, W / 2, 640);
    if (d.scoreText) { ctx.fillStyle = '#cbd5e1'; _lbShareFit(ctx, String(d.scoreText), W - 160, 48, '600'); ctx.fillText(String(d.scoreText), W / 2, 720); }
    ctx.fillStyle = '#f7931a'; _lbShareFit(ctx, link.replace(/^https:\/\//, ''), W - 140, 38, '700');
    ctx.fillText(link.replace(/^https:\/\//, ''), W / 2, 950);
    return c;
}
window._lbShareCanvas = _lbShareCanvas;

var _lbShareCache = {};
function _lbShareCacheKey(board) {
    return board + '|' + (board === 'pvp' ? 'pvp' : _lbRankPeriod(board));
}
function _lbShareRemember(board, entry) {
    _lbShareCache[_lbShareCacheKey(board)] = entry;
}
function _lbShareCacheHit(board) {
    return _lbShareCache[_lbShareCacheKey(board)] || null;
}

function _lbShareMeRow(rows) {
    var me = _lbRankAuthUser();
    if (!me) return null;
    var name = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? String(currentUser.username).trim().toLowerCase() : '';
    var list = rows || [];
    for (var i = 0; i < list.length; i++) {
        var row = list[i];
        if (!row || !(Number(row.rank) > 0)) continue;
        if (row.uid && row.uid === me.uid) return row;
        if (name && String(row.username || '').trim().toLowerCase() === name) return row;
    }
    return null;
}

function _lbShareDataFromRow(board, row) {
    if (!row) return null;
    var period = board === 'pvp' ? '' : _lbRankPeriod(board);
    var d = { status: 'ok', rank: row.rank, username: row.username || 'Anon' };
    if (board === 'pvp') {
        d.scoreText = LbPrefix.pvpRecordText(row.wins, row.losses);
        return d;
    }
    if (board === 'quest') {
        d.score = Number(row.passes) || Number(row.value) || 0;
        d.pct = Number(row.pct) || 0;
    } else if (board === 'predict') {
        d.pct = Number(row.pct) || Number(row.value) || 0;
        d.score = d.pct;
    } else if (board === 'streak') {
        d.score = Number(row.streak) || Number(row.value) || 0;
    } else {
        d.score = Number(row.value) || 0;
    }
    d.scoreText = _lbRankScoreText(board, period, d);
    d.periodName = LB_SHARE_PERIODS[period] || '';
    return d;
}

function _lbShareLocalRow(board) {
    if (board === 'pvp') return _lbShareSnapRow(LB_BOARDS.pvp && LB_BOARDS.pvp.docId);
    if (board === 'xp') return _lbShareSnapRow(_lbBoardSpec(_lbRankPeriod(board)).docId);
    if (board === 'quest') {
        var slot = window._questLbCache && window._questLbCache[_questLbPeriod()];
        return _lbShareMeRow(slot && slot.data && slot.data.rows);
    }
    if (board === 'predict') {
        var data = window._predLbCache && window._predLbCache.data;
        return _lbShareMeRow(data && data[window._predLbPeriod || 'alltime']);
    }
    if (board === 'streak') {
        var streak = window._streakLbCache && window._streakLbCache.data;
        var period = window._streakLbPeriod === 'current' ? 'current' : 'alltime';
        return _lbShareMeRow(streak && streak[period]);
    }
    return null;
}

function _lbShareCardMeta(board, d) {
    var name = '@' + String(d.username || (currentUser && currentUser.username) || 'Anon');
    var text = 'I\u2019m #' + Math.floor(Number(d.rank)) + ' on the Bitcoin Quest\u2122 ' + (LB_SHARE_NAMES[board] || 'leaderboard') + '. Can you beat me?';
    return { title: text, name: name };
}

function _lbSharePrewarmBoard(board) {
    if (_lbShareCacheHit(board)) return;
    var row = _lbShareLocalRow(board);
    var d = _lbShareDataFromRow(board, row);
    if (!d) return;
    var meta = _lbShareCardMeta(board, d);
    _lbShareRemember(board, {
        canvas: _lbShareCanvas(board, d, _lbShareLink()),
        title: meta.title,
        name: meta.name
    });
}

function _lbSharePrewarm() {
    if (!_lbShareSignedIn()) return;
    var run = function () {
        _lbShareFrameCanvas();
        ['xp', 'quest', 'predict', 'streak', 'pvp'].forEach(_lbSharePrewarmBoard);
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 500 });
    else setTimeout(run, 40);
}
window._lbSharePrewarm = _lbSharePrewarm;

window._lbShareRank = async function (board) {
    if (!LB_SHARE_NAMES[board]) return;
    if (!_lbShareSignedIn()) { if (typeof showToast === 'function') showToast('Sign in to share your rank'); return; }
    if (window._lbSharing) return;
    window._lbSharing = true;
    var opened = false;
    try {
        var link = _lbShareLink();
        var AS = window.AchievementShare;
        var cached = _lbShareCacheHit(board);
        var preview = '@' + String((currentUser && currentUser.username) || 'Anon');
        // Shell first. The image is a cached canvas or a lazy blob after lookup.
        if (AS && typeof AS.openCanvasSheet === 'function') {
            AS.openCanvasSheet({
                type: 'rank',
                title: cached && cached.title ? cached.title : 'Your Bitcoin Quest\u2122 rank',
                name: cached && cached.name ? cached.name : preview,
                url: link,
                shellOnly: true
            });
            opened = true;
            if (cached && cached.canvas && typeof AS.setSheetCanvas === 'function') {
                AS.setSheetCanvas(cached.canvas, { title: cached.title, name: cached.name });
                return;
            }
        }
        var d = await _lbShareLookup(board);
        if (!d) {
            if (opened && AS && typeof AS.closeSheet === 'function') AS.closeSheet();
            if (typeof showToast === 'function') showToast('You are not ranked on this board yet');
            return;
        }
        var canvas = _lbShareCanvas(board, d, link);
        var meta = _lbShareCardMeta(board, d);
        _lbShareRemember(board, { canvas: canvas, title: meta.title, name: meta.name });
        // Same in-app share sheet as the other share cards (no auto native share).
        if (AS && opened && typeof AS.setSheetCanvas === 'function') {
            AS.setSheetCanvas(canvas, meta);
            return;
        }
        if (AS && typeof AS.openCanvasSheet === 'function') {
            AS.openCanvasSheet({ type: 'rank', title: meta.title, name: meta.name, url: link, canvas: canvas });
            return;
        }
        var text = meta.title;
        var blob = await new Promise(function (r) { canvas.toBlob(r, 'image/png'); });
        if (blob) {
            var a = document.createElement('a');
            a.href = URL.createObjectURL(blob); a.download = 'bitcoin-quest-rank-' + board + '.png';
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        }
        try { await navigator.clipboard.writeText(text + ' ' + link); if (typeof showToast === 'function') showToast('Card saved. Invite link copied!'); }
        catch (e) { if (typeof showToast === 'function') showToast('Card saved. Your link: ' + escapeHtml(link)); }
    } catch (e) {
        if (e && (e.name === 'AbortError' || String(e.code || '').indexOf('cancelled') !== -1)) return;
        console.warn('[LB share]', (e && (e.code || e.name)) || '', (e && e.message) || e);
        var code = String((e && e.code) || ''), msg = String((e && e.message) || '');
        var text = 'Could not load your rank. Try again.';
        if (code.indexOf('resource-exhausted') !== -1) text = 'Too many lookups. Try again in a minute.';
        else if (code.indexOf('unauthenticated') !== -1 || code.indexOf('permission-denied') !== -1) text = 'Sign in to share your rank';
        else if (code.indexOf('failed-precondition') !== -1) text = 'Rank lookup is still indexing. Try again shortly.';
        else if (code.indexOf('app-check') !== -1 || msg.indexOf('App Check') !== -1) text = 'Security check is not ready. Refresh and try again.';
        if (typeof showToast === 'function') showToast(text);
    } finally {
        window._lbSharing = false;
    }
};

// Close leaderboard when clicking/tapping outside.
// Uses capture phase + both mousedown and touchstart so it fires BEFORE
// any inner handler can call stopPropagation() and swallow the event.
function _lbOutsideClose(e) {
    var lb = document.getElementById('leaderboard');
    if (!lb || !lb.classList.contains('open') || lb.classList.contains('minimized')) return;
    if (lb.contains(e.target)) return;
    // Don't close if clicking the rank bar or leaderboard button (those toggle the LB themselves)
    var rankBar = document.getElementById('rankBar');
    if (rankBar && rankBar.contains(e.target)) return;
    var fab = document.getElementById('lbFloatBtn');
    if (fab && fab.contains(e.target)) return;
    // Don't close if a profile modal is open (clicking in the modal shouldn't close the LB behind it)
    var profileModal = document.getElementById('userProfileModal');
    if (profileModal) return;
    // Close it and drop any z-index raised so a profile can sit above the panel.
    lb.classList.remove('open');
    lb.classList.remove('minimized');
    _resetLeaderboardZ(lb);
    if (fab) fab.style.display = 'flex';
}
document.addEventListener('mousedown', _lbOutsideClose, true);
document.addEventListener('touchstart', _lbOutsideClose, true);

window.toggleOLEDTheme = function() {
    const isOLED = localStorage.getItem('btc_theme_oled') === 'true';
    localStorage.setItem('btc_theme_oled', !isOLED);
    applyOLEDTheme();
    showSettingsPage('prefs');
    showToast(!isOLED ? '🖤 Midnight OLED enabled!' : 'Deep sea mode disabled');
};

function applyOLEDTheme() {
    const isOLED = localStorage.getItem('btc_theme_oled') === 'true';
    const isDark = document.body.getAttribute('data-theme') !== 'light';
    if (isOLED && isDark) {
        document.body.classList.add('oled-theme');
    } else {
        document.body.classList.remove('oled-theme');
    }
}

// Initial apply
document.addEventListener('DOMContentLoaded', applyOLEDTheme);

// ---- Experience Mode Change Handler ----
window._changeExperienceMode = function(mode) {
    if (typeof window.setExperienceMode !== 'function') {
        if (typeof showToast === 'function') showToast('⚠️ Mode change unavailable — reload and try again');
        return;
    }
    window.setExperienceMode(mode);
    if (window.btcAuthDisplay && typeof window.btcAuthDisplay.syncMode === 'function') {
        window.btcAuthDisplay.syncMode(mode);
    }
    if (typeof showToast === 'function') {
        var meta = (typeof window.bqExperienceModeMeta === 'function') ? window.bqExperienceModeMeta(mode) : null;
        var labels = {lite:'📖 Lite activated', beginner:'🌱 Guided activated', intermediate:'📘 Balanced activated', advanced:'🔥 Everything activated'};
        showToast((meta && meta.toast) || labels[mode] || 'Mode updated', 3000);
    }
    // Stay on Prefs so the current check moves with the choice.
    setTimeout(function() {
        if (typeof showSettingsPage === 'function') showSettingsPage('prefs');
        setTimeout(function() {
            var card = document.getElementById('experienceModeCard');
            if (!card) return;
            if (card.scrollIntoView) card.scrollIntoView({ block: 'center' });
            var picked = card.querySelector('[data-mode="' + mode + '"]');
            if (picked && picked.focus) picked.focus();
        }, 40);
    }, 300);
    // Apply visibility changes immediately on home
    setTimeout(function() {
        if (typeof window.applyExperienceModeVisibility === 'function') window.applyExperienceModeVisibility();
        if (typeof window.applyDesktopMenuModes === 'function') window.applyDesktopMenuModes();
    }, 400);
};

// ---- Delete Account ----
window.showDeleteAccountConfirm = function() {
    var overlay = document.createElement('div');
    overlay.id = 'deleteAccountOverlay';
    var delZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
    overlay.style.cssText = 'position:fixed;inset:0;z-index:' + delZ + ';background:rgba(0,0,0,0.92);display:flex;align-items:flex-start;justify-content:center;padding:20px;overflow-y:auto;-webkit-overflow-scrolling:touch;';
    overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

    var username = (currentUser && currentUser.username) ? currentUser.username : '';
    var shownName = username || 'your account';
    var confirmWord = username || 'DELETE';
    var pts = currentUser ? (currentUser.points || 0) : 0;
    var streak = currentUser ? (currentUser.streak || 0) : 0;
    var directSats = currentUser ? Number(currentUser.sats) : 0;
    var availablePts = currentUser ? spendableXp(currentUser) : 0;
    var satsN = directSats > 0 ? directSats : Math.floor(Math.max(0, availablePts) / 10);
    var forfeitHtml = '';
    if (satsN > 0) {
        forfeitHtml = '<div id="deleteForfeitWarning" style="background:rgba(239,68,68,0.12);border:1px solid #ef4444;border-radius:12px;padding:12px;margin-bottom:12px;color:#ef4444;font-size:0.85rem;line-height:1.5;font-weight:700;">Your ' + satsN.toLocaleString() + ' sats balance and any pending sats/withdrawals are forfeited.</div>' +
            '<label style="display:flex;gap:8px;align-items:flex-start;margin-bottom:16px;color:var(--text);font-size:0.85rem;line-height:1.4;"><input id="deleteForfeitCheck" type="checkbox" onclick="window._deleteConfirmReady()" style="margin-top:3px;"> I understand this balance is forfeited.</label>';
    }

    overlay.innerHTML =
        '<div style="background:var(--bg-side,#1a1a2e);border:2px solid #ef4444;border-radius:20px;padding:28px;max-width:420px;width:100%;margin:auto 0;">' +
            '<div style="text-align:center;margin-bottom:16px;"><span style="font-size:3rem;">⚠️</span></div>' +
            '<h2 style="color:#ef4444;text-align:center;margin:0 0 12px;font-size:1.2rem;">Delete Your Account?</h2>' +
            '<div style="color:var(--text);font-size:0.9rem;line-height:1.6;margin-bottom:16px;text-align:center;">' +
                'This will <strong style="color:#ef4444;">permanently delete</strong> everything associated with <strong>' + escapeHtml(shownName) + '</strong>:' +
            '</div>' +
            '<div style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.2);border-radius:12px;padding:14px;margin-bottom:16px;">' +
                '<div style="display:flex;flex-direction:column;gap:6px;font-size:0.85rem;color:var(--text-muted);">' +
                    '<div>❌ <strong>' + pts.toLocaleString() + ' XP</strong> and all badges</div>' +
                    (streak > 0 ? '<div>❌ <strong>' + streak + '-day streak</strong></div>' : '') +
                    '<div>❌ Posts nobody replied to. Posts other people replied to stay up as [deleted]</div>' +
                    '<div>❌ Marketplace listings</div>' +
                    '<div>❌ DM conversations (deleted for both people)</div>' +
                    '<div>❌ Global Chat messages (shown as [deleted])</div>' +
                    '<div>❌ Uploaded music, images, and avatar</div>' +
                    '<div>❌ Notifications and push tokens</div>' +
                    '<div>❌ Nacho chat history</div>' +
                    '<div>❌ Leaderboard ranking</div>' +
                    '<div>❌ Orange Tickets and quest progress</div>' +
                    '<div>❌ Referral signup record</div>' +
                '</div>' +
            '</div>' +
            forfeitHtml +
            '<div style="color:#ef4444;font-weight:700;font-size:0.85rem;text-align:center;margin-bottom:16px;">⚠️ This action is IRREVERSIBLE. There is no undo.</div>' +
            '<div style="margin-bottom:16px;">' +
                '<label style="display:block;font-size:0.75rem;color:var(--text-faint);margin-bottom:6px;">Type <strong style="color:#ef4444;">' + escapeHtml(confirmWord) + '</strong> to confirm:</label>' +
                '<input type="text" id="deleteConfirmInput" data-confirm="' + escapeHtml(confirmWord) + '" placeholder="Type ' + escapeHtml(confirmWord) + '" autocomplete="off" style="width:100%;padding:12px;background:var(--card-bg);border:2px solid var(--border);border-radius:10px;color:var(--text);font-size:1rem;font-family:monospace;text-align:center;outline:none;box-sizing:border-box;" oninput="window._deleteConfirmReady()">' +
            '</div>' +
            '<div style="display:flex;gap:10px;">' +
                '<button onclick="document.getElementById(\'deleteAccountOverlay\').remove()" style="flex:1;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-weight:600;cursor:pointer;font-family:inherit;">Cancel</button>' +
                '<button id="deleteConfirmBtn" disabled onclick="confirmDeleteAccount()" style="flex:1;padding:12px;background:#ef4444;border:none;border-radius:10px;color:#fff;font-size:0.9rem;font-weight:800;cursor:pointer;font-family:inherit;opacity:0.4;transition:0.2s;">🗑️ Delete Forever</button>' +
            '</div>' +
        '</div>';

    document.body.appendChild(overlay);
};

window._deleteConfirmReady = function() {
    var input = document.getElementById('deleteConfirmInput');
    var btn = document.getElementById('deleteConfirmBtn');
    var expected = input ? String(input.getAttribute('data-confirm') || '') : '';
    var typed = input ? String(input.value || '').trim() : '';
    var nameOk = expected ? typed.toLowerCase() === expected.toLowerCase() : false;
    var box = document.getElementById('deleteForfeitCheck');
    var forfeitOk = !box || box.checked;
    if (btn) {
        btn.disabled = !(nameOk && forfeitOk);
        btn.style.opacity = btn.disabled ? '0.4' : '1';
    }
};

window.confirmDeleteAccount = async function() {
    var input = document.getElementById('deleteConfirmInput');
    var expected = input ? String(input.getAttribute('data-confirm') || '') : '';
    var typed = input ? String(input.value || '').trim() : '';
    if (!input || !expected || typed.toLowerCase() !== expected.toLowerCase()) return;
    var forfeitBox = document.getElementById('deleteForfeitCheck');
    if (forfeitBox && !forfeitBox.checked) return;

    var btn = document.getElementById('deleteConfirmBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Deleting...'; }

    try {
        var user = auth.currentUser;
        if (!user) throw new Error('Not signed in');
        if (typeof firebase === 'undefined' || !firebase.functions) {
            throw new Error('Account deletion is unavailable. Reload and try again.');
        }

        var reauthed = await window.reauthForSensitiveAction('deleting your account');
        if (!reauthed) {
            if (btn) { btn.disabled = false; btn.textContent = '🗑️ Delete Forever'; btn.style.opacity = '1'; }
            return;
        }

        // Server wipe. The owner must have signed in recently. A remembered
        // device is not enough: deletion needs a fresh authenticator proof.
        var deletePayload = { confirmUsername: typed };
        if (forfeitBox && forfeitBox.checked) deletePayload.acknowledgeForfeit = true;
        if (mfaNeedsFreshCode()) {
            var deleteProof = await window._showFreshStepUp('deleteAccount');
            if (!deleteProof) {
                if (btn) { btn.disabled = false; btn.textContent = '🗑️ Delete Forever'; btn.style.opacity = '1'; }
                return;
            }
            deletePayload.freshProofId = deleteProof;
        }
        await firebase.functions().httpsCallable('deleteAccount', { timeout: 540000 })(deletePayload);

        clearAuthDisplay();
        var keysToRemove = [];
        for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (key && key.startsWith('btc_')) keysToRemove.push(key);
        }
        keysToRemove.forEach(function(k) { localStorage.removeItem(k); });
        sessionStorage.clear();
        // [AUDIT FIX M5] Clear SW caches on account deletion
        if ('caches' in window) { try { var _ck = await caches.keys(); _ck.forEach(function(k) { caches.delete(k); }); } catch(e) {} }

        // The server deletes the referral signup record with the account, then
        // finishes any Auth session still cached in the browser. The server wipe
        // already deletes the Firebase user, so user-not-found means that step is done.
        try {
            await user.delete();
        } catch (authErr) {
            var authCode = authErr && authErr.code;
            if (authCode !== 'auth/user-not-found' && authCode !== 'auth/user-token-expired') throw authErr;
        }

        // 9. Close overlay and show confirmation
        var overlay = document.getElementById('deleteAccountOverlay');
        if (overlay) overlay.remove();

        // Close settings
        var settingsEl = document.getElementById('settings-overlay') || document.querySelector('[id*="settings"]');
        if (settingsEl) settingsEl.remove();

        showToast('👋 Account deleted. We\'re sorry to see you go.');

        // Reload after brief delay
        setTimeout(function() { window.location.reload(); }, 2000);

    } catch(e) {
        console.error('Account deletion error:', e);
        var code = (e && e.code) || '';
        var msg = (e && e.message) || '';
        if (msg.indexOf('fresh authenticator') !== -1) {
            showToast(_mfaFailure(e));
            if (btn) { btn.disabled = false; btn.textContent = '🗑️ Delete Forever'; btn.style.opacity = '1'; }
            return;
        }
        if (typeof _isMfaBlock === 'function' && _isMfaBlock(e)) {
            showToast(_mfaFailure(e));
            if (typeof _showTotpSignInChallenge === 'function') _showTotpSignInChallenge();
            if (btn) { btn.disabled = false; btn.textContent = '🗑️ Delete Forever'; btn.style.opacity = '1'; }
            return;
        }
        if (/2FA code/i.test(msg)) {
            showToast('Enter your authenticator code first.');
            if (typeof _showTotpSignInChallenge === 'function') _showTotpSignInChallenge();
            if (btn) { btn.disabled = false; btn.textContent = '🗑️ Delete Forever'; btn.style.opacity = '1'; }
            return;
        }
        if (code === 'auth/requires-recent-login' || code === 'functions/failed-precondition' || code === 'failed-precondition' || /sign in again/i.test(msg) || /recent login/i.test(msg)) {
            showToast('🔒 For security, please sign out and sign back in, then try again.');
        } else {
            showToast('Error deleting account: ' + (e.message || 'Unknown error'));
        }
        if (btn) { btn.disabled = false; btn.textContent = '🗑️ Delete Forever'; btn.style.opacity = '1'; }
    }
};

window.toggleGhostMode = async function() {
    if (!currentUser) return;
    const isGhost = !currentUser.ghostMode;
    currentUser.ghostMode = isGhost;

    // Update local state and UI
    showSettingsPage('security');

    // Update Firestore
    try {
        await db.collection('users').doc(auth.currentUser.uid).update({ ghostMode: isGhost });
        showToast(isGhost ? '👻 Ghost Mode enabled!' : 'Visible mode enabled');
    } catch(e) { console.log("Ghost mode update failed:", e); }
};

// Stubs for upcoming features
window.setNachoNickname = function(val) {
    var nick = (val || '').trim();
    if (!nick) return;
    // Save to localStorage (used everywhere)
    localStorage.setItem('btc_nacho_nickname', nick);
    // Save to currentUser object
    if (currentUser) currentUser.nachoNickname = nick;
    // Save to Firestore
    if (typeof db !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous) {
        db.collection('users').doc(auth.currentUser.uid).update({ nachoNickname: nick }).catch(function(e) { console.error('[ranking] Error:', e); });
    }
    // Update Nacho's name throughout the app
    if (typeof updateNachoNameUI === 'function') updateNachoNameUI(nick);
    // Update Nacho Mode title if open
    var nmTitle = document.querySelector('.nm-hero-title');
    if (nmTitle) nmTitle.textContent = nick.toUpperCase() + ' MODE';
    // Update bubble header
    var bubbleHeader = document.querySelector('#nacho-bubble .nacho-name, #nacho-name');
    if (bubbleHeader) bubbleHeader.textContent = nick;
    showToast('🦌 Your deer is now named "' + nick + '"!');
    showSettingsPage('data');
};

// Update Nacho's name across all UI elements
window.updateNachoNameUI = function(name) {
    if (!name) return;
    // Nacho Mode title
    var nmTitle = document.querySelector('.nm-hero-title');
    if (nmTitle) nmTitle.textContent = name.toUpperCase() + ' MODE';
    // Sidebar Nacho button
    var sidebarBtn = document.getElementById('sidebarNachoBtn');
    if (sidebarBtn) sidebarBtn.innerHTML = '🦌 ' + name + ' Mode';
    // Bottom nav
    var bnavNacho = document.getElementById('bnavNacho');
    if (bnavNacho) {
        var label = bnavNacho.querySelector('.bnav-label');
        if (label) label.textContent = name;
    }
    // Nacho bubble header
    var bubbleName = document.getElementById('nacho-bubble-name');
    if (bubbleName) bubbleName.textContent = name;
    // Nacho avatar name label
    var avatarName = document.querySelector('.nacho-name');
    if (avatarName) {
        avatarName.innerHTML = name.toUpperCase() + '<br><span style="font-size:0.6rem;opacity:0.8;letter-spacing:0.5px;">Ask me anything about Bitcoin or this app!</span>';
    }
    // Closet header
    var closetHeaders = document.querySelectorAll('[id*="nachoCloset"]');
    closetHeaders.forEach(function(el) {
        var header = el.querySelector('[style*="letter-spacing"]');
        if (header && header.textContent.indexOf("'s Closet") !== -1) {
            header.textContent = '🦌 ' + name + "'s Closet";
        }
    });
    // Story header
    var storyHeaders = document.querySelectorAll('[style*="font-weight:800"]');
    storyHeaders.forEach(function(el) {
        if (el.textContent.indexOf("'s Story") !== -1) {
            el.textContent = name + "'s Story";
        }
    });
};

// Render leaderboard badge emoji - compact multi-emoji into a fixed-size cell
function _lbBadgeEmoji(emoji) {
    // Split emoji string into individual emoji characters (handles multi-byte emoji)
    var chars = [];
    var segs = typeof Intl !== 'undefined' && Intl.Segmenter
        ? Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(emoji)).map(function(s) { return s.segment; })
        : null;
    if (segs) { chars = segs; }
    else {
        // Fallback: split on emoji boundaries (regex for surrogate pairs + variation selectors + ZWJ)
        var m = emoji.match(/\p{Emoji_Presentation}(\u200d\p{Emoji_Presentation})*/gu);
        chars = m ? m : [emoji];
    }
    if (chars.length <= 1) return emoji;
    // 2-3 emoji: render as a compact grid
    var size = chars.length === 2 ? '0.6rem' : '0.5rem';
    var gap = chars.length === 2 ? '0px' : '0px';
    return '<span style="display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:' + gap + ';font-size:' + size + ';line-height:1;width:24px;">' +
        chars.map(function(c) { return '<span>' + c + '</span>'; }).join('') + '</span>';
}

// public_profiles allows any signed-in user, including anonymous, and rejects
// a signed-out read. Anonymous sign-in can land after the first paint.
function _lbAuthReady(timeoutMs) {
    var limit = typeof timeoutMs === 'number' ? timeoutMs : 15000;
    function currentAuth() {
        if (typeof auth !== 'undefined' && auth) return auth;
        if (typeof window !== 'undefined' && window.auth) return window.auth;
        return null;
    }
    var ready = currentAuth();
    if (ready && ready.currentUser) return Promise.resolve(ready.currentUser);
    return new Promise(function (resolve) {
        var settled = false;
        var unsub = null;
        function finish(user) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (typeof unsub === 'function') {
                try { unsub(); } catch (e) {}
            }
            resolve(user || null);
        }
        var timer = setTimeout(function () {
            var live = currentAuth();
            finish(live && live.currentUser);
        }, limit);
        var live = ready || currentAuth();
        if (!live || typeof live.onAuthStateChanged !== 'function') return;
        unsub = live.onAuthStateChanged(function (user) {
            if (user) finish(user);
        });
        if (settled && typeof unsub === 'function') {
            try { unsub(); } catch (e) {}
        }
    });
}

// One public snapshot doc per board. Intervals match the scheduled writers.
// localStorage paints immediately. A board refetches when that copy is older
// than its interval. Rank past 50 is the profile score with the label 50+.
var LB_BOARDS = {
    xpAll: { key: 'xpAll', docId: 'lb_xp_alltime', intervalMs: 15 * 60 * 1000 },
    xpWeek: { key: 'xpWeek', docId: 'lb_xp_week', intervalMs: 10 * 60 * 1000 },
    xpMonth: { key: 'xpMonth', docId: 'lb_xp_month', intervalMs: 10 * 60 * 1000 },
    pvp: { key: 'pvp', docId: 'lb_pvp', intervalMs: 15 * 60 * 1000 },
    favor: { key: 'favor', docId: 'lb_favor_hashers', intervalMs: 5 * 60 * 1000 },
    raid: { key: 'raid', docId: 'lb_raid_alltime', intervalMs: 15 * 60 * 1000 }
};
window.LB_BOARDS = LB_BOARDS;

function _lbBoardSpec(period) {
    if (period === 'weekly') return LB_BOARDS.xpWeek;
    if (period === 'monthly') return LB_BOARDS.xpMonth;
    return LB_BOARDS.xpAll;
}

function _lbSnapStorageKey(docId) {
    return 'btc_lb_snap_' + docId;
}

function _lbSnapRead(docId) {
    try {
        var raw = localStorage.getItem(_lbSnapStorageKey(docId));
        if (!raw) return null;
        var doc = JSON.parse(raw);
        if (!doc || typeof doc !== 'object') return null;
        return doc;
    } catch (e) { return null; }
}

function _lbSnapWrite(docId, doc) {
    try { localStorage.setItem(_lbSnapStorageKey(docId), JSON.stringify(doc)); } catch (e) {}
}

function _lbSnapFresh(doc, intervalMs) {
    var updated = Number(doc && doc.updatedAt) || 0;
    if (!updated) return false;
    var interval = Number(doc.intervalMs) || intervalMs;
    if (!(interval > 0)) interval = intervalMs;
    // Favor's idle snapshot says 30 minutes. Revalidate on the 5 minute
    // active cadence so a cycle that just started is not stuck behind that.
    if (doc && doc.favorActive === false && intervalMs && interval > intervalMs) interval = intervalMs;
    return (Date.now() - updated) < interval;
}

function _lbFeedTicker(rows) {
    if (typeof window._lbFeedTicker === 'function') {
        try { window._lbFeedTicker(rows || []); } catch (e) {}
    }
}

async function _lbSnapFetch(boardKey) {
    var spec = LB_BOARDS[boardKey];
    if (!spec || typeof db === 'undefined' || !db) return null;
    var snap = await db.collection('stats').doc(spec.docId).get();
    if (!snap.exists) return _lbSnapRead(spec.docId);
    var data = snap.data() || {};
    if (!data.updatedAt) data.updatedAt = Date.now();
    if (!data.intervalMs) data.intervalMs = spec.intervalMs;
    _lbSnapWrite(spec.docId, data);
    if (boardKey === 'xpAll') _lbFeedTicker(data.rows);
    return data;
}
window._lbSnapRead = _lbSnapRead;
window._lbSnapFetch = _lbSnapFetch;
window._lbSnapFresh = _lbSnapFresh;
window._lbSnapWrite = _lbSnapWrite;

function _lbUsersFromSnap(doc, period) {
    var rows = (doc && doc.rows) || [];
    return rows.map(function (r) {
        var certs = [];
        if (r.certScholar) certs.push('cert_scholar');
        if (r.certTech) certs.push('cert_tech');
        var points = Number(r.points);
        if (!(points > 0)) points = period === 'weekly' || period === 'monthly' ? 0 : (Number(r.value) || 0);
        return {
            id: r.uid,
            username: r.username || 'Anon',
            points: points,
            weeklyXP: period === 'weekly' ? (Number(r.value) || 0) : 0,
            monthlyXP: period === 'monthly' ? (Number(r.value) || 0) : 0,
            faction: r.faction || '',
            earnedHidden: certs,
            lastSeen: r.lastSeen || null,
            lightningAddress: r.lightningAddress || '',
            _rank: r.rank || 0
        };
    });
}

function _lbYouOutside(users, period) {
    var me = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser : null;
    if (!me || me.isAnonymous || typeof currentUser === 'undefined' || !currentUser) return null;
    var uid = me.uid;
    for (var i = 0; i < users.length; i++) {
        if (users[i] && users[i].id === uid) return null;
    }
    var value = period === 'weekly' ? (currentUser.weeklyXP || 0) : period === 'monthly' ? (currentUser.monthlyXP || 0) : (currentUser.points || 0);
    if (!(value > 0)) return null;
    return {
        id: uid,
        username: currentUser.username || 'Anon',
        points: currentUser.points || 0,
        weeklyXP: currentUser.weeklyXP || 0,
        monthlyXP: currentUser.monthlyXP || 0,
        faction: currentUser.faction || '',
        earnedHidden: currentUser.earnedHidden || [],
        lastSeen: currentUser.lastSeen || null,
        lightningAddress: currentUser.lightningAddress || currentUser.lightning || '',
        _rankLabel: '50+',
        _you: true
    };
}

function _lbXpRowHtml(d, period, index) {
    var rank = d._rank || (index + 1);
    var lv = getLevel(d.points || 0);
    var isMe = (auth.currentUser && d.id === auth.currentUser.uid) || d._you;
    if (isMe && !d._you && currentUser && (d.points || 0) > (currentUser.points || 0)) {
        currentUser.points = d.points;
        if (typeof updateRankUI === 'function') updateRankUI();
    }
    var medal = d._rankLabel ? d._rankLabel : (rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '#' + rank);
    var hidden = ' class="lb-row' + (isMe ? ' lb-me' : '') + '"';
    var statusDot = typeof onlineStatusDot === 'function' ? onlineStatusDot(d.lastSeen) : '';
    var certIcons = '';
    if (d.earnedHidden && d.earnedHidden.indexOf('cert_scholar') !== -1) certIcons += ' 🎓';
    if (d.earnedHidden && d.earnedHidden.indexOf('cert_tech') !== -1) certIcons += ' 🛠️';
    var safeId = String(d.id || '').replace(/[^A-Za-z0-9_-]/g, '');
    var _lbName = (typeof d.username === 'string' ? d.username : '') || 'Anon';
    var _lbTipData = JSON.stringify({ recipientName: _lbName, recipientUid: safeId, lightningAddress: typeof d.lightningAddress === 'string' && d.lightningAddress ? d.lightningAddress : (typeof d.lightning === 'string' ? d.lightning : ''), context: 'leaderboard', label: 'Tip ' + _lbName }).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    var _lbNameStyle = d.faction && typeof window._factionNameStyle === 'function' ? window._factionNameStyle(d.faction) : '';
    var peerTag = (window._myPeers && window._myPeers.has(d.id || '')) ? '<span title="Your peer" style="margin-right:2px;">🧡</span>' : '';
    var score = period === 'weekly' ? (d.weeklyXP || 0).toLocaleString() + ' wXP' : period === 'monthly' ? (d.monthlyXP || 0).toLocaleString() + ' mXP' : (d.points || 0).toLocaleString() + ' XP';
    return '<div' + hidden + ' onclick="showUserProfile(\'' + safeId + '\')" style="cursor:pointer;" title="View profile">' +
        '<span class="lb-rank">' + medal + '</span>' +
        '<span class="lb-badge">' + _lbBadgeEmoji(lv.emoji) + '</span>' +
        '<span class="lb-name" ' + (_lbNameStyle ? 'style="' + _lbNameStyle + '"' : '') + '>' + peerTag + escapeHtml(_lbName) + (d._you ? ' (you)' : '') + statusDot + certIcons + '</span>' +
        '<span class="lb-score">' + score + '</span>' +
        '<span data-lb-tip="1" onclick="event.stopPropagation();if(window._tipFromEl)_tipFromEl(this)" data-tip-action="' + _lbTipData + '" style="cursor:pointer;font-size:0.75rem;color:#eab308;margin-left:6px;flex-shrink:0;" title="Tip ' + escapeHtml(_lbName) + '">⚡</span>' +
        '</div>';
}

function _lbXpRowsHtml(allUsers, period) {
    var ranked = [];
    (allUsers || []).forEach(function (d) { if (d && !d._you) ranked.push(d); });
    var _xpRender = function (d, i) { return _lbXpRowHtml(d, period, i); };
    var split = _lbSplitRows(ranked, _xpRender);
    var html = split.html;
    html += _lbRestMarker('lbXpList', split, _xpRender);
    var you = _lbYouOutside(ranked, period);
    if (you) html += _lbXpRowHtml(you, period, ranked.length);
    if (!ranked.length && !you) {
        html += '<div style="padding:12px;text-align:center;color:var(--text-faint);font-size:0.85rem;">No rankings yet.</div>';
    }
    return html;
}

function _lbBadgeShellHtml() {
    // Public catalog / skeleton must paint even when auth or the snapshot is
    // still waiting. Ranks fill in later when getBadgeHTML has earned data.
    var inner = '';
    if (typeof getBadgeHTML === 'function') {
        try { inner = getBadgeHTML() || ''; } catch (e) { inner = ''; }
    }
    if (!inner) {
        var sk = '';
        for (var i = 0; i < 12; i++) sk += '<div class="badge-skel" style="height:72px;border-radius:10px;background:var(--border,#333);opacity:0.35;"></div>';
        inner = '<div class="badges-grid" style="min-height:120px;display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:8px;">' + sk + '</div>';
    }
    return '<div class="lb-levels" id="lbBadgesSlot"><h4>Your Badges</h4>' + inner + '</div>';
}

async function toggleLeaderboard() {
    const lb = document.getElementById('leaderboard');
    if (!lb) return;
    const fab = document.getElementById('lbFloatBtn');
    if (lb.classList.contains('open') && !lb.classList.contains('minimized')) {
        lb.classList.remove('open');
        lb.classList.remove('minimized');
        _resetLeaderboardZ(lb);
        if (fab) fab.style.display = 'flex';
        return;
    }
    // Daily challenge tracking: leaderboard viewed today
    (function(){ var d=new Date(); var dk=d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2); localStorage.setItem('btc_lb_visited_'+dk,'1'); })();
    // Leaderboard Lurker badge tracking
    (function(){
        var opens = (parseInt(localStorage.getItem('btc_lb_opens') || '0') || 0) + 1;
        localStorage.setItem('btc_lb_opens', opens.toString());
        var milestones = [5, 10, 50, 100, 500];
        var ids = ['lb_lurker_5','lb_lurker_10','lb_lurker_50','lb_lurker_100','lb_lurker_500'];
        milestones.forEach(function(m, i) {
            if (opens === m) {
                var bid = ids[i];
                if (typeof checkBadges === 'function') setTimeout(checkBadges, 400);
                else if (typeof HIDDEN_BADGES !== 'undefined') {
                    var def = HIDDEN_BADGES.find(function(b){ return b.id === bid; });
                    if (def && typeof showBadgeToast === 'function') setTimeout(function(){ showBadgeToast(def); }, 400);
                }
            }
        });
    })();

    lb.classList.remove('minimized');
    var _lbEarlyPeriod = window._lbPeriod || 'alltime';
    var _lbEarlyDoc = _lbSnapRead(_lbBoardSpec(_lbEarlyPeriod).docId);
    if (_lbEarlyDoc) {
        lb.innerHTML = '<div class="lb-header"><h3>🏆 Leaderboard</h3></div><div class="lb-list" id="lbXpList">' + _lbXpRowsHtml(_lbUsersFromSnap(_lbEarlyDoc, _lbEarlyPeriod), _lbEarlyPeriod) + '</div>' + _lbBadgeShellHtml();
        _lbKickRestPaint();
    } else {
        lb.innerHTML = '<div class="lb-header"><h3>🏆 Leaderboard</h3></div><div class="lb-list" id="lbXpList" style="padding:20px;text-align:center;color:#475569;">Loading leaderboard...</div>' + _lbBadgeShellHtml();
    }
    lb.classList.add('open');
    if (fab) fab.style.display = 'none';

    // Leaderboard open sound - dramatic reveal
    if ((typeof canPlaySound !== 'function' || canPlaySound()) && (typeof audioEnabled === 'undefined' || audioEnabled)) {
        try {
            if (!window._sharedAudioCtx) window._sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)(); var ctx = window._sharedAudioCtx; if (ctx.state === "suspended") ctx.resume();
            const vol = typeof audioVolume !== 'undefined' ? audioVolume : 0.5;
            // Rising whoosh + chime
            const now = ctx.currentTime;
            // Whoosh sweep
            const osc1 = ctx.createOscillator();
            const g1 = ctx.createGain();
            osc1.connect(g1); g1.connect(ctx.destination);
            osc1.type = 'sine';
            osc1.frequency.setValueAtTime(200, now);
            osc1.frequency.exponentialRampToValueAtTime(800, now + 0.15);
            g1.gain.setValueAtTime(0.08 * vol, now);
            g1.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
            osc1.start(now); osc1.stop(now + 0.2);
            // Trophy chime - two bright notes
            [880, 1175].forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const g = ctx.createGain();
                osc.connect(g); g.connect(ctx.destination);
                osc.type = 'triangle';
                osc.frequency.value = freq;
                g.gain.setValueAtTime(0.1 * vol, now + 0.1 + i * 0.08);
                g.gain.exponentialRampToValueAtTime(0.001, now + 0.1 + i * 0.08 + 0.3);
                osc.start(now + 0.1 + i * 0.08);
                osc.stop(now + 0.1 + i * 0.08 + 0.3);
            });
        } catch(e) {}
    }

    try {
        // Cached top-25 snapshot (public data) renders immediately; sign-in is only awaited with no cache.
        var _lbHasCache = !!_lbSnapRead(_lbBoardSpec(window._lbPeriod || 'alltime').docId);
        if (!_lbHasCache) {
            await _lbAuthReady(15000);
            if (!((typeof auth !== 'undefined' && auth && auth.currentUser) || (window.auth && window.auth.currentUser))) {
                // Keep the badge catalog visible; only the list waits on sign-in.
                var _lbWaitList = document.getElementById('lbXpList');
                var _lbWaitMsg = '<div style="padding:20px;text-align:center;color:#f97316;">Sign-in is still finishing. <button type="button" onclick="toggleLeaderboard()" style="margin-left:8px;padding:6px 12px;background:var(--accent,#f7931a);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;">Try again</button></div>';
                if (_lbWaitList) _lbWaitList.innerHTML = _lbWaitMsg;
                else if (!document.getElementById('lbBadgesSlot')) lb.innerHTML = _lbWaitMsg + _lbBadgeShellHtml();
                return;
            }
        }
        // One snapshot doc. localStorage paints first; refetch when it is older than the board interval.
        var _lbPeriod = window._lbPeriod || 'alltime';
        var _lbSpec = _lbBoardSpec(_lbPeriod);
        var _lbCachedDoc = _lbSnapRead(_lbSpec.docId);
        var _lbFresh = !!(_lbCachedDoc && _lbSnapFresh(_lbCachedDoc, _lbSpec.intervalMs));
        var _lbSnapDoc = _lbCachedDoc;
        if (!_lbSnapDoc) _lbSnapDoc = await _lbSnapFetch(_lbSpec.key);
        let allUsers = _lbUsersFromSnap(_lbSnapDoc, _lbPeriod);

        // Period (all-time, weekly, monthly)
        var _lbPeriod = window._lbPeriod || 'alltime';

        let html = '<div class="lb-min-bar">🏆 Leaderboard - tap to expand</div>';
        html += '<div class="lb-header"><h3>🏆 Leaderboard</h3><div><button class="lb-close" onclick="hideLeaderboard()" title="Close">✕</button></div></div>';
        // Period toggle
        html += '<div style="display:flex;gap:4px;padding:0 12px 10px;">';
        [['alltime','All Time'],['weekly','This Week'],['monthly','This Month']].forEach(function(p) {
            var active = _lbPeriod === p[0];
            html += '<button onclick="_lbSwitchPeriod(\'' + p[0] + '\')" style="flex:1;padding:6px 4px;border:1px solid ' + (active ? 'var(--accent)' : 'var(--border)') + ';border-radius:8px;background:' + (active ? 'var(--accent)' : 'none') + ';color:' + (active ? '#fff' : 'var(--text-muted)') + ';font-size:0.72rem;font-weight:' + (active ? '700' : '500') + ';cursor:pointer;font-family:inherit;white-space:nowrap;">' + p[1] + '</button>';
        });
        html += '</div>';
        // Prize banners for weekly/monthly
        if (_lbPeriod === 'weekly') html += '<div style="text-align:center;padding:8px 12px;background:rgba(247,147,26,0.08);border:1px solid rgba(247,147,26,0.25);border-radius:8px;margin:0 12px 10px;font-size:0.72rem;color:var(--accent);font-weight:700;">🏆 Top 10 this week win 25 🎫 Orange Tickets!</div>';
        if (_lbPeriod === 'monthly') html += '<div style="text-align:center;padding:8px 12px;background:rgba(247,147,26,0.08);border:1px solid rgba(247,147,26,0.25);border-radius:8px;margin:0 12px 10px;font-size:0.72rem;color:var(--accent);font-weight:700;">🏆 Top 10 this month win 100 🏟️ Orange Tickets!</div>';
        html += _lbRankBox('xp');
        html += '<div class="lb-list" id="lbXpList">';
        html += _lbXpRowsHtml(allUsers, _lbPeriod);
        html += '</div>';

        // Badges section
        html += _lbBadgeShellHtml();

        // Daily Streaks — directly above the Quest list. One cached stats doc.
        html += '<div id="streakBoard" class="streak-board"><div class="streak-lb-loading">Loading Daily Streaks...</div></div>';

        // Quests — between Daily Streaks and Top Predictors. One stats doc per tab.
        html += '<div id="questBoard" class="quest-board"><div class="quest-lb-loading">Loading Quests...</div></div>';

        // Top Predictors — above PVP. One stats doc holds all three periods.
        html += '<div id="predictorBoard" style="margin-top:24px;padding:16px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;">' +
            '<div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:8px 0;">Loading Top Predictors...</div></div>';

        // Level guide
        // PVP LEADERBOARD
        html += '<div style="margin-top:24px;padding:16px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">' +
            '<h4 style="margin:0;">⚔️ PVP Leaderboard</h4' +
            '<button onclick="event.stopPropagation();enterPVPMode();" style="padding:6px 14px;background:linear-gradient(135deg,#f7931a,#e8720c);border:none;border-radius:8px;color:#fff;font-size:0.7rem;font-weight:800;cursor:pointer;font-family:inherit;text-transform:uppercase;letter-spacing:0.5px;transition:0.2s;">Enter PVP Lobby</button>' +
            '</div>' +
            _lbShareBtn('pvp') +
            '<div id="pvpLeaderboardList"><div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:8px 0;">Loading PVP rankings...</div></div>' +
        '</div>';

        html += '<div class="lb-levels"><h4>Levels</h4>';
        for (const l of LEVELS) {
            html += '<div class="lb-level-row"><span>' + l.emoji + ' ' + l.name + '</span><span>' + (l.min === 0 ? '0 XP' : l.min + '+ XP') + '</span></div>';
        }
        html += '</div>';

        lb.innerHTML = html;
        _lbKickRestPaint();

        // Secondary boards, badges, rank replay and share prewarm are below the
        // first paint of the XP list. Run them on idle so open stays responsive.
        var _lbAfterPaint = function () {
            var badgeSlot = document.getElementById('lbBadgesSlot');
            if (badgeSlot && typeof getBadgeHTML === 'function' && badgeSlot.childNodes.length <= 1) {
                badgeSlot.innerHTML = '<h4>Your Badges</h4>' + getBadgeHTML();
            }
            _loadStreakLeaderboard();
            _loadQuestLeaderboard();
            _loadPredictorLeaderboard();
            _loadPVPLeaderboard();
            _lbRankReplayAll();
            _lbSharePrewarm();
        };
        if (typeof requestIdleCallback === 'function') requestIdleCallback(_lbAfterPaint, { timeout: 400 });
        else setTimeout(_lbAfterPaint, 0);
        if (_lbCachedDoc && !_lbFresh) {
            var _lbPaintPeriod = _lbPeriod;
            _lbSnapFetch(_lbSpec.key).then(function (next) {
                var open = document.getElementById('leaderboard');
                var list = document.getElementById('lbXpList');
                if (!next || !open || !list || !open.classList.contains('open')) return;
                if ((window._lbPeriod || 'alltime') !== _lbPaintPeriod) return;
                if (Number(next.updatedAt) === Number(_lbCachedDoc.updatedAt)) return;
                list.innerHTML = _lbXpRowsHtml(_lbUsersFromSnap(next, _lbPaintPeriod), _lbPaintPeriod);
                _lbKickRestPaint();
            }).catch(function () {});
        }
    } catch(e) {
        console.error('[Leaderboard] Error:', e);
        lb.innerHTML = '<div style="padding:20px;color:#f97316;">Error loading leaderboard: ' + (e.message || 'Unknown error') + '</div>';
    }
}

// Top Predictors — All Time / This Week / This Month, same tab chrome as XP.
var PRED_LB_COPY = {
    weekly: 'This Week: make at least 5 predictions to qualify. Top 10 each win 25 orange tickets.',
    monthly: 'This Month: at least 15 predictions. Top 10 each win 100 orange tickets.',
    alltime: 'All Time: at least 10 predictions.'
};
var PRED_LB_MIN = { weekly: 5, monthly: 15, alltime: 10 };

function _predLbInfoText(period) {
    return PRED_LB_COPY[period] || PRED_LB_COPY.alltime;
}

function _predSafePic(src) {
    if (!src || typeof src !== 'string') return '';
    if (/^data:image\/(jpeg|jpg|png|webp);base64,[a-z0-9+/=]+$/i.test(src)) return src;
    if (/^https:\/\/[^\s"'<>]+$/i.test(src) && src.length < 500) return src;
    return '';
}

function _predAvatarHtml(entry) {
    var pic = _predSafePic(entry.profilePic);
    if (pic) {
        return '<img alt="" width="24" height="24" src="' + pic.replace(/"/g, '') + '" style="width:24px;height:24px;border-radius:50%;object-fit:cover;flex-shrink:0;">';
    }
    var raw = (entry.username || 'A').trim().charAt(0).toUpperCase() || 'A';
    var ch = typeof escapeHtml === 'function' ? escapeHtml(raw) : raw;
    return '<span class="lb-badge" aria-hidden="true" style="border-radius:50%;background:rgba(247,147,26,0.18);color:#f7931a;font-size:0.72rem;font-weight:800;">' + ch + '</span>';
}

function _predLbTipEl() {
    var tip = document.getElementById('predLbTip');
    if (!tip) {
        tip = document.createElement('div');
        tip.id = 'predLbTip';
        tip.className = 'pred-lb-tip';
        tip.setAttribute('role', 'tooltip');
        tip.hidden = true;
        document.body.appendChild(tip);
    }
    return tip;
}

var _predLbInfoBound = false;
function _predLbEnsureGlobalHandlers() {
    if (_predLbInfoBound) return;
    _predLbInfoBound = true;
    document.addEventListener('pointerdown', function(e) {
        var tip = document.getElementById('predLbTip');
        var btn = document.getElementById('predLbInfo');
        if (!tip || tip.hidden) return;
        if (btn && (e.target === btn || btn.contains(e.target))) return;
        if (tip.contains(e.target)) return;
        _predLbHideTip();
    });
    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') _predLbHideTip();
    });
}

function _predLbPlaceTip() {
    var btn = document.getElementById('predLbInfo');
    var tip = _predLbTipEl();
    if (!btn) return;
    var r = btn.getBoundingClientRect();
    var width = Math.min(280, window.innerWidth - 24);
    var left = Math.max(12, Math.min(r.left, window.innerWidth - width - 12));
    var top = r.bottom + 6;
    if (top + 96 > window.innerHeight) top = Math.max(8, r.top - 96);
    tip.style.position = 'fixed';
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
    tip.style.width = width + 'px';
    tip.style.zIndex = '400000';
}

function _predLbShowTip() {
    var btn = document.getElementById('predLbInfo');
    var tip = _predLbTipEl();
    tip.textContent = _predLbInfoText(window._predLbPeriod || 'alltime');
    tip.hidden = false;
    _predLbPlaceTip();
    if (btn) {
        btn.setAttribute('aria-expanded', 'true');
        btn.setAttribute('aria-describedby', 'predLbTip');
    }
}

function _predLbHideTip() {
    var tip = document.getElementById('predLbTip');
    var btn = document.getElementById('predLbInfo');
    if (tip) tip.hidden = true;
    if (btn) {
        btn.setAttribute('aria-expanded', 'false');
        btn.removeAttribute('aria-describedby');
        btn.removeAttribute('data-pinned');
    }
}

function _predLbToggleInfo(btn) {
    _predLbEnsureGlobalHandlers();
    var tip = _predLbTipEl();
    if (btn && !tip.hidden && btn.getAttribute('data-pinned') === '1') {
        _predLbHideTip();
        return;
    }
    if (btn) btn.setAttribute('data-pinned', '1');
    _predLbShowTip();
}
window._predLbToggleInfo = _predLbToggleInfo;

function _predLbBindInfo() {
    var btn = document.getElementById('predLbInfo');
    if (!btn || btn._predBound) return;
    btn._predBound = true;
    _predLbEnsureGlobalHandlers();
    var hover = window.matchMedia && window.matchMedia('(hover: hover)').matches;
    if (hover) {
        btn.addEventListener('mouseenter', function() { _predLbShowTip(); });
        btn.addEventListener('mouseleave', function() {
            if (btn.getAttribute('data-pinned') !== '1') _predLbHideTip();
        });
    }
    btn.addEventListener('focus', function() { _predLbShowTip(); });
    btn.addEventListener('blur', function() {
        if (btn.getAttribute('data-pinned') !== '1') _predLbHideTip();
    });
}

function _predLbProgressText(period, made) {
    var min = PRED_LB_MIN[period] || PRED_LB_MIN.alltime;
    var n = Math.max(0, Number(made) || 0);
    if (n >= min) return '';
    if (period === 'weekly') return "You've made " + n + " of " + min + " predictions this week.";
    if (period === 'monthly') return "You've made " + n + " of " + min + " predictions this month.";
    return "You've made " + n + " of " + min + " predictions.";
}

function _predLbFillProgress(period, data) {
    var el = document.getElementById('predLbProgress');
    if (!el) return;
    if (typeof auth === 'undefined' || !auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        el.textContent = '';
        return;
    }
    var apply = function(stats) {
        var node = document.getElementById('predLbProgress');
        if (!node) return;
        var made = 0;
        if (stats) {
            if (period === 'weekly') made = stats.weekKey === data.weekKey ? (stats.weekTotal || 0) : 0;
            else if (period === 'monthly') made = stats.monthKey === data.monthKey ? (stats.monthTotal || 0) : 0;
            else made = stats.predTotal || 0;
        }
        node.textContent = _predLbProgressText(period, made);
    };
    if (typeof window._loadMyPredictionStats === 'function') window._loadMyPredictionStats(apply);
    else el.textContent = '';
}


/* LB_SORTS_START */
// Client-only sort toggles for Quests, PvP, and Predictions.
// Defaults stay total (quests completed, wins, correct predictions).
// Percent sorts use LB_PCT_MIN_ATTEMPTS when the row has a count.
var LB_PCT_MIN_ATTEMPTS = 10;
var LB_SORT_STORAGE = { quest: 'btc_lb_sort_quest', pvp: 'btc_lb_sort_pvp', predict: 'btc_lb_sort_predict' };

function _lbSortMode(board) {
    try {
        var raw = localStorage.getItem(LB_SORT_STORAGE[board] || '');
        if (raw === 'pct') return 'pct';
    } catch (e) {}
    return 'total';
}

function _lbSetSortMode(board, mode) {
    var next = mode === 'pct' ? 'pct' : 'total';
    try { localStorage.setItem(LB_SORT_STORAGE[board], next); } catch (e) {}
    if (board === 'quest' && typeof _renderQuestBoard === 'function') _renderQuestBoard();
    else if (board === 'predict' && typeof _renderPredictorBoard === 'function') _renderPredictorBoard();
    else if (board === 'pvp') {
        var el = document.getElementById('pvpLeaderboardList');
        if (el && typeof _renderPvpSnapshot === 'function') _renderPvpSnapshot(el, window._pvpLbDoc || { rows: [] });
    }
}
window._lbSetSortMode = _lbSetSortMode;

function _lbPctValue(numer, denom) {
    var n = Number(numer) || 0;
    var d = Number(denom) || 0;
    if (d <= 0) return 0;
    return Math.round((n / d) * 100);
}

function _lbSortRows(rows, opts) {
    opts = opts || {};
    var mode = opts.mode === 'pct' ? 'pct' : 'total';
    var min = opts.min != null ? opts.min : LB_PCT_MIN_ATTEMPTS;
    var list = (rows || []).map(function(row) {
        var copy = {};
        if (row) {
            for (var k in row) {
                if (Object.prototype.hasOwnProperty.call(row, k)) copy[k] = row[k];
            }
        }
        return copy;
    });
    function totalOf(row) { return Number(opts.totalOf ? opts.totalOf(row) : (row[opts.totalKey] || 0)) || 0; }
    function denomOf(row) { return Number(opts.denomOf ? opts.denomOf(row) : (row[opts.denomKey] || 0)) || 0; }
    function pctOf(row) {
        if (typeof opts.pctOf === 'function') return opts.pctOf(row);
        if (row.pct != null && row.pct !== '' && isFinite(Number(row.pct))) return Number(row.pct);
        return _lbPctValue(row[opts.numerKey], denomOf(row));
    }
    if (mode === 'pct' && opts.applyMin) {
        list = list.filter(function(row) { return denomOf(row) >= min; });
    }
    list.sort(function(a, b) {
        if (mode === 'pct') {
            var ap = pctOf(a);
            var bp = pctOf(b);
            if (bp !== ap) return bp - ap;
        }
        var at = totalOf(a);
        var bt = totalOf(b);
        if (bt !== at) return bt - at;
        if (mode !== 'pct') {
            var ap2 = pctOf(a);
            var bp2 = pctOf(b);
            if (bp2 !== ap2) return bp2 - ap2;
        }
        var an = String((a && a.username) || '').toLowerCase();
        var bn = String((b && b.username) || '').toLowerCase();
        if (an !== bn) return an < bn ? -1 : 1;
        return String((a && a.uid) || '').localeCompare(String((b && b.uid) || ''));
    });
    list.forEach(function(row, i) { row.rank = i + 1; });
    return list;
}

function _lbSortToggleHtml(board, totalLabel, pctLabel) {
    var mode = _lbSortMode(board);
    function btn(value, label) {
        var on = mode === value;
        return '<button type="button" onclick="event.stopPropagation();_lbSetSortMode(\'' + board + '\',\'' + value + '\')" style="flex:1;min-width:0;padding:5px 4px;border:1px solid ' + (on ? 'var(--accent)' : 'var(--border)') + ';border-radius:8px;background:' + (on ? 'var(--accent)' : 'none') + ';color:' + (on ? '#fff' : 'var(--text-muted)') + ';font-size:0.7rem;font-weight:' + (on ? '700' : '500') + ';cursor:pointer;font-family:inherit;white-space:nowrap;">' + label + '</button>';
    }
    return '<div class="lb-sort-toggles" data-lb-sort="' + board + '" style="display:flex;gap:4px;padding:0 0 10px;">' +
        btn('total', totalLabel) +
        btn('pct', pctLabel) +
        '</div>';
}

function _lbPctFilterNote(board, mode, count, skipped) {
    if (mode !== 'pct' || !skipped) return '';
    var noun = board === 'pvp' ? 'matches' : (board === 'predict' ? 'predictions' : 'attempts');
    return '<div class="lb-sort-note" style="font-size:0.72rem;color:var(--text-muted);margin:0 0 8px;">Showing people with at least ' + LB_PCT_MIN_ATTEMPTS + ' ' + noun + '.</div>';
}
/* LB_SORTS_END */

function _renderPredictorBoard() {
    var root = document.getElementById('predictorBoard');
    if (!root) return;
    var period = window._predLbPeriod || 'alltime';
    var data = (window._predLbCache && window._predLbCache.data) || {};
    var rows = data[period] || [];
    var tabs = [['alltime', 'All Time'], ['weekly', 'This Week'], ['monthly', 'This Month']];
    var html = '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">' +
        '<h4 style="margin:0;">📈 Top Predictors</h4>' +
        '<button type="button" id="predLbInfo" class="pred-lb-info" aria-label="How Top Predictors works" aria-expanded="false" aria-controls="predLbTip" onclick="event.stopPropagation();_predLbToggleInfo(this)">ⓘ</button>' +
        '</div>';
    html += '<div style="display:flex;gap:4px;padding:0 0 10px;">';
    tabs.forEach(function(p) {
        var active = period === p[0];
        html += '<button type="button" onclick="_predLbSwitchPeriod(\'' + p[0] + '\')" style="flex:1;padding:6px 4px;border:1px solid ' + (active ? 'var(--accent)' : 'var(--border)') + ';border-radius:8px;background:' + (active ? 'var(--accent)' : 'none') + ';color:' + (active ? '#fff' : 'var(--text-muted)') + ';font-size:0.72rem;font-weight:' + (active ? '700' : '500') + ';cursor:pointer;font-family:inherit;white-space:nowrap;">' + p[1] + '</button>';
    });
    html += '</div>' + _lbSortToggleHtml('predict', 'Correct predictions', 'Correct %') + _lbRankBox('predict') + '<div id="predictorLeaderboardList">';
    var predMode = _lbSortMode('predict');
    var predSorted = _lbSortRows(rows, {
        mode: predMode,
        applyMin: true,
        totalKey: 'correct',
        numerKey: 'correct',
        denomKey: 'total'
    });
    var predSkipped = Math.max(0, rows.length - predSorted.length);
    if (predMode === 'pct') html += _lbPctFilterNote('predict', predMode, predSorted.length, predSkipped);
    if (!predSorted.length) {
        html += '<div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:12px 0;">' + (predSkipped ? 'Nobody has ' + LB_PCT_MIN_ATTEMPTS + ' or more predictions yet.' : 'No Questers have qualified yet.') + '</div>';
    } else {
        var myUid = (typeof auth !== 'undefined' && auth.currentUser) ? auth.currentUser.uid : '';
        var predRender = function (entry, i) {
            var rank = entry.rank || 0;
            var medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '#' + rank;
            var correctN = Number(entry.correct) || 0;
            var totalN = Number(entry.total) || 0;
            var pctN = Number(entry.pct);
            if (!isFinite(pctN) || pctN < 0) pctN = 0;
            if (totalN > 0 && correctN > 0 && pctN === 0) pctN = Math.round((correctN / totalN) * 100);
            var uid = String(entry.uid || '').replace(/[^A-Za-z0-9_-]/g, '');
            var isMe = myUid && uid === myUid;
            var rawPredName = entry.username || '';
            var predBlank = typeof window.missingPublicName === 'function'
                ? window.missingPublicName(rawPredName)
                : (!String(rawPredName).trim() || /^(anon|anonymous)$/i.test(String(rawPredName).trim()));
            var predShown = predBlank ? 'Anon' : rawPredName;
            var name = typeof escapeHtml === 'function' ? escapeHtml(predShown) : String(predShown);
            var peerTag = (window._myPeers && window._myPeers.has(uid)) ? '<span title="Your peer" style="margin-right:2px;">🧡</span>' : '';
            var predNameAttrs = uid ? ' data-profile-uid="' + uid + '"' + (predBlank ? ' data-blank-name="1"' : '') : '';
            return '<div class="lb-row' + (isMe ? ' lb-me' : '') + '" onclick="showUserProfile(\'' + uid + '\')" style="cursor:pointer;" title="View profile">' +
                '<span class="lb-rank">' + medal + '</span>' +
                _predAvatarHtml(entry) +
                '<span class="lb-name">' + peerTag + '<span' + predNameAttrs + '>' + name + '</span></span>' +
                '<span class="lb-score pred-score">' + pctN + '%<span class="pred-score-frac">' + correctN + '/' + totalN + '</span></span>' +
            '</div>';
        };
        var predSplit = _lbSplitRows(predSorted, predRender);
        html += predSplit.html;
        html += _lbRestMarker('predictorLeaderboardList', predSplit, predRender);
    }
    html += '</div><p id="predLbProgress" style="margin:8px 0 0;font-size:0.75rem;line-height:1.4;color:var(--text-muted);"></p>';
    root.innerHTML = html;
    _lbKickRestPaint();
    if (typeof window.patchBlankProfileNames === 'function') window.patchBlankProfileNames(root);
    if (typeof _lbRankReplay === 'function') _lbRankReplay('predict');
    _predLbBindInfo();
    var tip = document.getElementById('predLbTip');
    if (tip && !tip.hidden) tip.textContent = _predLbInfoText(period);
    _predLbFillProgress(period, data);
    if (typeof _lbSharePrewarm === 'function') _lbSharePrewarm();
}

function _predLbSwitchPeriod(period) {
    window._predLbPeriod = period;
    _renderPredictorBoard();
}
window._predLbSwitchPeriod = _predLbSwitchPeriod;

async function _loadPredictorLeaderboard() {
    var root = document.getElementById('predictorBoard');
    if (!root) return;
    var now = Date.now();
    var fresh = window._predLbCache && window._predLbCacheTime && (now - window._predLbCacheTime < 600000);
    if (!fresh) {
        try {
            if (typeof db === 'undefined') {
                window._predLbCache = { data: {} };
            } else {
                var doc = await db.collection('stats').doc('predictor_leaderboard').get();
                window._predLbCache = { data: doc.exists ? (doc.data() || {}) : {} };
            }
            window._predLbCacheTime = now;
        } catch (e) {
            window._predLbCache = window._predLbCache || { data: {} };
            window._predLbCacheTime = now;
        }
    }
    _renderPredictorBoard();
}

// Daily Streaks — All-Time / Current, same tab chrome as Top Predictors.
// The list is the server doc stats/streak_leaderboard. No per-user reads.
function _streakAttr(value) {
    return String(value || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/'/g, '&#39;');
}

function _streakOpenProfile(el) {
    if (!el || typeof db === 'undefined' || !db) return;
    var name = el.getAttribute('data-streak-name') || '';
    if (!name || name === 'Anon') return;
    db.collection('public_profiles').where('username_lower', '==', name.toLowerCase()).limit(1).get().then(function(snap) {
        if (!snap || snap.empty || typeof showUserProfile !== 'function') return;
        showUserProfile(snap.docs[0].id);
    }).catch(function() {});
}
window._streakOpenProfile = _streakOpenProfile;

function _renderStreakBoard() {
    var root = document.getElementById('streakBoard');
    if (!root) return;
    var period = window._streakLbPeriod === 'current' ? 'current' : 'alltime';
    var data = (window._streakLbCache && window._streakLbCache.data) || {};
    var rows = data[period] || [];
    var tabs = [['alltime', 'All-Time'], ['current', 'Current']];
    var note = period === 'current'
        ? 'Still going. Older than the daily window drops off.'
        : 'Longest daily streak each player has reached.';
    var html = '<div class="streak-lb-head"><h4>🔥 Daily Streaks</h4></div>';
    html += '<p class="streak-lb-note">' + note + '</p>';
    html += '<div class="streak-lb-tabs">';
    tabs.forEach(function(p) {
        var active = period === p[0];
        html += '<button type="button" onclick="_streakLbSwitchPeriod(\'' + p[0] + '\')" style="flex:1;min-width:0;padding:6px 4px;border:1px solid ' + (active ? 'var(--accent)' : 'var(--border)') + ';border-radius:8px;background:' + (active ? 'var(--accent)' : 'none') + ';color:' + (active ? '#fff' : 'var(--text-muted)') + ';font-size:0.72rem;font-weight:' + (active ? '700' : '500') + ';cursor:pointer;font-family:inherit;white-space:nowrap;">' + p[1] + '</button>';
    });
    html += '</div>' + _lbRankBox('streak') + '<div id="streakLeaderboardList">';
    if (!rows.length) {
        html += '<div class="streak-lb-empty">' + (period === 'current' ? 'No streaks still going.' : 'No streaks yet.') + '</div>';
    } else {
        var myName = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? String(currentUser.username).trim().toLowerCase() : '';
        var streakRender = function (entry, i) {
            var rank = entry.rank || 0;
            var medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '#' + rank;
            var rawName = entry.username || '';
            var blank = typeof window.missingPublicName === 'function'
                ? window.missingPublicName(rawName)
                : (!String(rawName).trim() || /^(anon|anonymous)$/i.test(String(rawName).trim()));
            var shown = blank ? 'Anon' : rawName;
            var name = typeof escapeHtml === 'function' ? escapeHtml(shown) : String(shown);
            var isMe = !blank && myName && myName === String(shown).trim().toLowerCase();
            var open = blank ? '' : ' onclick="_streakOpenProfile(this)"';
            return '<div class="lb-row' + (isMe ? ' lb-me' : '') + '"' + open + ' data-streak-name="' + _streakAttr(shown) + '" style="cursor:' + (blank ? 'default' : 'pointer') + ';" title="' + (blank ? '' : 'View profile') + '">' +
                '<span class="lb-rank">' + medal + '</span>' +
                (typeof _predAvatarHtml === 'function' ? _predAvatarHtml(entry) : '') +
                '<span class="lb-name">' + name + '</span>' +
                '<span class="lb-score">🔥 ' + (Number(entry.streak) || 0) + '</span>' +
            '</div>';
        };
        var streakSplit = _lbSplitRows(rows, streakRender);
        html += streakSplit.html;
        html += _lbRestMarker('streakLeaderboardList', streakSplit, streakRender);
    }
    html += '</div>';
    root.innerHTML = html;
    _lbKickRestPaint();
    if (typeof window.patchBlankProfileNames === 'function') window.patchBlankProfileNames(root);
    if (typeof _lbRankReplay === 'function') _lbRankReplay('streak');
    if (typeof _lbSharePrewarm === 'function') _lbSharePrewarm();
}

function _streakLbSwitchPeriod(period) {
    window._streakLbPeriod = period === 'current' ? 'current' : 'alltime';
    _renderStreakBoard();
}
window._streakLbSwitchPeriod = _streakLbSwitchPeriod;

async function _loadStreakLeaderboard() {
    var root = document.getElementById('streakBoard');
    if (!root) return;
    var now = Date.now();
    var fresh = window._streakLbCache && window._streakLbCacheTime && (now - window._streakLbCacheTime < 600000);
    if (!fresh) {
        try {
            if (typeof db === 'undefined') {
                window._streakLbCache = { data: {} };
            } else {
                var doc = await db.collection('stats').doc('streak_leaderboard').get();
                window._streakLbCache = { data: doc.exists ? (doc.data() || {}) : {} };
            }
            window._streakLbCacheTime = now;
        } catch (e) {
            window._streakLbCache = window._streakLbCache || { data: {} };
            window._streakLbCacheTime = now;
        }
    }
    _renderStreakBoard();
}

// Quests — All Time / This Week / This Month. Each tab is one server doc.
var QUEST_LB_DOC = {
    alltime: 'quest_leaderboard_alltime',
    week: 'quest_leaderboard_week',
    month: 'quest_leaderboard_month'
};
var QUEST_LB_NOTE = {
    alltime: 'Different quests passed, all time. At least 5 attempts. The percent is passed attempts out of every attempt.',
    week: 'This week starts Monday at midnight Eastern. At least 3 attempts. Top 10 win 25 Orange Tickets.',
    month: 'This month is Eastern time. At least 3 attempts. Top 10 win 100 Orange Tickets.'
};

function _questLbPeriod() {
    var period = window._questLbTab;
    if (period === 'week' || period === 'month') return period;
    return 'alltime';
}

function _questOpenProfile(el) {
    if (!el || typeof db === 'undefined' || !db) return;
    var name = el.getAttribute('data-quest-name') || '';
    if (!name || name === 'Anon') return;
    db.collection('public_profiles').where('username_lower', '==', name.toLowerCase()).limit(1).get().then(function(snap) {
        if (!snap || snap.empty || typeof showUserProfile !== 'function') return;
        showUserProfile(snap.docs[0].id);
    }).catch(function() {});
}
window._questOpenProfile = _questOpenProfile;

function _renderQuestBoard() {
    var root = document.getElementById('questBoard');
    if (!root) return;
    var period = _questLbPeriod();
    var slot = window._questLbCache && window._questLbCache[period];
    var data = (slot && slot.data) || {};
    var rows = data.rows || [];
    var tabs = [['alltime', 'All Time'], ['week', 'This Week'], ['month', 'This Month']];
    var html = '<div class="quest-lb-head"><h4>🏆 Quests</h4></div>';
    html += '<p class="quest-lb-note">' + QUEST_LB_NOTE[period] + '</p>';
    html += '<div class="quest-lb-tabs">';
    tabs.forEach(function(p) {
        var active = period === p[0];
        html += '<button type="button" onclick="_questLbSwitchPeriod(\'' + p[0] + '\')" style="flex:1;min-width:0;padding:6px 4px;border:1px solid ' + (active ? 'var(--accent)' : 'var(--border)') + ';border-radius:8px;background:' + (active ? 'var(--accent)' : 'none') + ';color:' + (active ? '#fff' : 'var(--text-muted)') + ';font-size:0.72rem;font-weight:' + (active ? '700' : '500') + ';cursor:pointer;font-family:inherit;white-space:nowrap;">' + p[1] + '</button>';
    });
    html += '</div>' + _lbSortToggleHtml('quest', 'Quests completed', 'Correct %') + _lbRankBox('quest') + '<div id="questLeaderboardList">';
    var questMode = _lbSortMode('quest');
    // Quest snapshot rows have passes and pct only, not attempts, so the
    // percent sort cannot apply LB_PCT_MIN_ATTEMPTS here.
    var questSorted = _lbSortRows(rows, {
        mode: questMode,
        applyMin: false,
        totalKey: 'passes',
        numerKey: 'passes'
    });
    if (!questSorted.length) {
        html += '<div class="quest-lb-empty">Nobody has qualified yet.</div>';
    } else {
        var myName = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? String(currentUser.username).trim().toLowerCase() : '';
        var questRender = function (entry, i) {
            var rank = entry.rank || 0;
            var medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '#' + rank;
            var rawName = entry.username || '';
            var blank = typeof window.missingPublicName === 'function'
                ? window.missingPublicName(rawName)
                : (!String(rawName).trim() || /^(anon|anonymous)$/i.test(String(rawName).trim()));
            var shown = blank ? 'Anon' : rawName;
            if (String(shown).indexOf('@') !== -1) {
                shown = 'Anon';
                blank = true;
            }
            var name = typeof escapeHtml === 'function' ? escapeHtml(shown) : String(shown);
            var isMe = !blank && myName && myName === String(shown).trim().toLowerCase();
            var passes = Number(entry.passes) || 0;
            var pct = Number(entry.pct) || 0;
            var open = blank ? '' : ' onclick="_questOpenProfile(this)"';
            return '<div class="lb-row' + (isMe ? ' lb-me' : '') + '"' + open + ' data-quest-name="' + _streakAttr(shown) + '" style="cursor:' + (blank ? 'default' : 'pointer') + ';" title="' + (blank ? '' : 'View profile') + '">' +
                '<span class="lb-rank">' + medal + '</span>' +
                (typeof _predAvatarHtml === 'function' ? _predAvatarHtml(entry) : '') +
                '<span class="lb-name">' + name + '</span>' +
                '<span class="lb-score" title="Pass rate">' + passes + ' · ' + pct + '%</span>' +
            '</div>';
        };
        var questSplit = _lbSplitRows(questSorted, questRender);
        html += questSplit.html;
        html += _lbRestMarker('questLeaderboardList', questSplit, questRender);
    }
    html += '</div>';
    root.innerHTML = html;
    _lbKickRestPaint();
    if (typeof window.patchBlankProfileNames === 'function') window.patchBlankProfileNames(root);
    if (typeof _lbRankReplay === 'function') _lbRankReplay('quest');
    if (typeof _lbSharePrewarm === 'function') _lbSharePrewarm();
}

function _questLbSwitchPeriod(period) {
    window._questLbTab = period === 'week' || period === 'month' ? period : 'alltime';
    _loadQuestLeaderboard();
}
window._questLbSwitchPeriod = _questLbSwitchPeriod;

async function _loadQuestLeaderboard() {
    var root = document.getElementById('questBoard');
    if (!root) return;
    var period = _questLbPeriod();
    window._questLbCache = window._questLbCache || {};
    var slot = window._questLbCache[period];
    var now = Date.now();
    var fresh = slot && slot.time && (now - slot.time < 600000);
    if (!fresh) {
        try {
            if (typeof db === 'undefined' || !db) {
                window._questLbCache[period] = { data: {}, time: now };
            } else {
                var doc = await db.collection('stats').doc(QUEST_LB_DOC[period]).get();
                window._questLbCache[period] = { data: doc.exists ? (doc.data() || {}) : {}, time: now };
            }
        } catch (e) {
            window._questLbCache[period] = window._questLbCache[period] || { data: {}, time: now };
            window._questLbCache[period].time = now;
        }
    }
    _renderQuestBoard();
}

// PVP leaderboard. One snapshot doc, already ordered by win rate. Wins and losses are on each row.
function _renderPvpSnapshot(container, doc) {
    if (!container) return;
    if (doc) window._pvpLbDoc = doc;
    var rows = (doc && doc.rows) || [];
    var myUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
    var pvpMode = _lbSortMode('pvp');
    var pvpSorted = _lbSortRows(rows, {
        mode: pvpMode,
        applyMin: true,
        totalOf: function(row) { return Number(row.wins) || 0; },
        denomOf: function(row) { return (Number(row.wins) || 0) + (Number(row.losses) || 0); },
        pctOf: function(row) { return _lbPctValue(row.wins, (Number(row.wins) || 0) + (Number(row.losses) || 0)); }
    });
    var pvpSkipped = Math.max(0, rows.length - pvpSorted.length);
    if (!pvpSorted.length && !(currentUser && ((currentUser.pvpWins || 0) + (currentUser.pvpLosses || 0)) > 0)) {
        container.innerHTML = _lbSortToggleHtml('pvp', 'Wins', 'Win %') +
            (pvpSkipped ? '<div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:12px 0;">Nobody has ' + LB_PCT_MIN_ATTEMPTS + ' or more matches yet.</div>' :
            '<div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:12px 0;">No PVP battles yet - be the first to compete!</div>');
        return;
    }
    var seenMe = false;
    var pvpHead = _lbSortToggleHtml('pvp', 'Wins', 'Win %') + _lbPctFilterNote('pvp', pvpMode, pvpSorted.length, pvpSkipped);
    var pvpRender = function (p, i) {
        var rank = p.rank || 0;
        var wins = p.wins || 0;
        var losses = p.losses || 0;
        var safeId = String(p.uid || '').replace(/[^A-Za-z0-9_-]/g, '');
        var isMe = !!(myUid && safeId === myUid);
        if (isMe) seenMe = true;
        var _pvpName = (typeof p.username === 'string' ? p.username : '') || 'Anon';
        var name = escapeHtml(_pvpName);
        var medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : '#' + rank;
        var pvpIcon = wins >= 100 ? '👑' : wins >= 50 ? '🏆' : wins >= 25 ? '🏟️' : wins >= 5 ? '🥊' : '⚔️';
        var record = LbPrefix.pvpRecordText(wins, losses);
        var _pvpTipData = JSON.stringify({ recipientName: _pvpName, recipientUid: safeId, lightningAddress: typeof p.lightningAddress === 'string' ? p.lightningAddress : '', context: 'pvp', label: 'Tip ' + _pvpName }).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        var peerTag = (window._myPeers && window._myPeers.has(safeId)) ? '<span title="Your peer" style="margin-right:2px;">🧡</span>' : '';
        return '<div class="lb-row' + (isMe ? ' lb-me' : '') + '" onclick="showUserProfile(\'' + safeId + '\')" style="cursor:pointer;" title="View profile">' +
            '<span class="lb-rank">' + medal + '</span>' +
            '<span class="lb-badge" style="display:inline-block;width:22px;text-align:center;flex-shrink:0;">' + pvpIcon + '</span>' +
            '<span class="lb-name">' + peerTag + name + '</span>' +
            '<span class="lb-score">' + record + '</span>' +
            '<span data-lb-tip="1" onclick="event.stopPropagation();if(window._tipFromEl)_tipFromEl(this)" data-tip-action="' + _pvpTipData + '" style="cursor:pointer;font-size:0.75rem;color:#eab308;margin-left:6px;flex-shrink:0;" title="Tip ' + name + '">⚡</span>' +
            '</div>';
    };
    var pvpSplit = _lbSplitRows(pvpSorted, pvpRender);
    var pvpHtml = pvpHead + pvpSplit.html;
    pvpHtml += _lbRestMarker('pvpLeaderboardList', pvpSplit, pvpRender);
    if (!seenMe && currentUser && ((currentUser.pvpWins || 0) + (currentUser.pvpLosses || 0)) > 0) {
        var mine = LbPrefix.pvpRecordText(currentUser.pvpWins, currentUser.pvpLosses);
        pvpHtml += '<div class="lb-row lb-me" style="cursor:default;">' +
            '<span class="lb-rank">50+</span>' +
            '<span class="lb-badge" style="display:inline-block;width:22px;text-align:center;flex-shrink:0;">⚔️</span>' +
            '<span class="lb-name">' + escapeHtml(currentUser.username || 'Anon') + ' (you)</span>' +
            '<span class="lb-score">' + mine + '</span>' +
            '</div>';
    }
    container.innerHTML = pvpHtml || '<div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:12px 0;">No PVP battles yet!</div>';
    _lbKickRestPaint();
    if (typeof _lbSharePrewarm === 'function') _lbSharePrewarm();
}

async function _loadPVPLeaderboard() {
    var container = document.getElementById('pvpLeaderboardList');
    if (!container) return;
    var spec = LB_BOARDS.pvp;
    var cached = _lbSnapRead(spec.docId);
    if (cached) _renderPvpSnapshot(container, cached);
    if (cached && _lbSnapFresh(cached, spec.intervalMs)) return;
    try {
        var next = await _lbSnapFetch(spec.key);
        var el = document.getElementById('pvpLeaderboardList');
        if (next && el) _renderPvpSnapshot(el, next);
        else if (!cached && el) _renderPvpSnapshot(el, { rows: [] });
    } catch (e) {
        if (!cached) container.innerHTML = '<div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:12px 0;">No PVP battles yet - be the first to compete!</div>';
    }
}

// Toast notifications
var _toastQueue = [];
function showToast(msg, duration) {
    // Suppress toasts during direct link cooldown
    if (window._directLinkMode) return;
    // Queue while Nacho is busy, or while Terms / sign-up is blocking the screen.
    if (window._nachoBusy || chromeBlocksToasts()) {
        _toastQueue.push({ msg: msg, duration: duration });
        return;
    }
    _showToastNow(msg, duration);
}
window._showToastNow = function _showToastNow(msg, duration) {
    var ms = duration || 2500;
    const t = document.createElement('div');
    t.className = 'rank-toast';
    var _raw = typeof msg === 'object' ? msg.msg : msg;
    // Strip dangerous tags but allow emoji and simple formatting
    t.innerHTML = _raw.replace(/<(script|svg|img|iframe|object|embed|form|input|link|style|meta|base)[^>]*>/gi, '').replace(/on\w+\s*=/gi, 'data-blocked=');
    if (typeof msg === 'object' && msg.duration) ms = msg.duration;
    // Above Settings (400000) and the peer/gift dialogs (480000–540000).
    t.style.zIndex = '620000';
    document.body.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 400); }, ms);
}
// Flush queued toasts as soon as Nacho, Terms and sign-up stop blocking.
// Checked every 250ms so the first queued toast shows right away, then the
// rest follow 1.2s apart instead of waiting up to 2s each.
var TOAST_QUEUE_TICK_MS = 250;
var TOAST_QUEUE_GAP_MS = 1200;
var _toastQueueLastShow = 0;
function _flushToastQueueTick(now) {
    if (!_toastQueue.length || window._nachoBusy || chromeBlocksToasts()) return false;
    now = now || Date.now();
    if (now - _toastQueueLastShow < TOAST_QUEUE_GAP_MS) return false;
    _toastQueueLastShow = now;
    _showToastNow(_toastQueue.shift());
    return true;
}
setInterval(function() { _flushToastQueueTick(); }, TOAST_QUEUE_TICK_MS);

// Capture all sign-up form fields to localStorage before any auth provider fires.
// This ensures username, LN address, faction, and country survive popup/redirect auth.
window._captureSignupFormState = function() {
    var unEl  = document.getElementById('usernameInput');
    var lnEl  = document.getElementById('signupLnAddress');
    var emEl  = document.getElementById('emailInput');
    var ctEl  = document.getElementById('signupCountryInput');
    var un    = unEl  && unEl.value.trim();
    var ln    = lnEl  && lnEl.value.trim();
    var em    = emEl  && emEl.value.trim();
    var ct    = ctEl  && ctEl.value.trim();
    if (un) localStorage.setItem('btc_pending_username', un);
    if (ln) {
        ln = normalizeClientLn(ln);
        if (clientLnValid(ln)) localStorage.setItem('btc_pending_ln_address', ln);
    }
    if (em) localStorage.setItem('btc_pending_email', em);
    if (ct) localStorage.setItem('btc_pending_country', ct);
    if (window._signupFaction) localStorage.setItem('btc_pending_faction', window._signupFaction);
};

// Username prompt
// Handle "I need a Lightning Address" from sign-up form:
// Save whatever is typed so far, mark return intent, open Lightning wallet page.
window._signupGoGetLnAddress = function() {
    // Preserve any partial LN address typed
    var lnEl = document.getElementById('signupLnAddress');
    if (lnEl && lnEl.value.trim()) localStorage.setItem('btc_pending_ln_address', normalizeClientLn(lnEl.value));
    // Save username + email if already typed so they're restored on return
    var unEl = document.getElementById('usernameInput');
    var emEl = document.getElementById('emailInput');
    if (unEl && unEl.value.trim()) localStorage.setItem('btc_signup_return_username', unEl.value.trim());
    if (emEl && emEl.value.trim()) localStorage.setItem('btc_signup_return_email', emEl.value.trim());
    // Mark that we should reopen the sign-up modal with focus on LN field when returning
    sessionStorage.setItem('btc_return_to_signup_ln', '1');
    // Close modal and open Lightning page
    document.getElementById('usernameModal').classList.remove('open');
    setTimeout(function() { if (typeof go === 'function') go('lightning'); }, 200);
};

// Turnstile's flexible widget used to boot with the page. Its iframe fights
// Edge Tracking Prevention and is only needed when a person submits a check.
window._ensureTurnstile = function (el) {
    function render() {
        if (!el || !window.turnstile) return;
        if (el.getAttribute('data-rendered') === '1') return;
        var sitekey = el.getAttribute('data-sitekey');
        if (!sitekey) return;
        try {
            window.turnstile.render(el, {
                sitekey: sitekey,
                theme: el.getAttribute('data-theme') || 'dark',
                size: el.getAttribute('data-size') || 'flexible'
            });
            el.setAttribute('data-rendered', '1');
        } catch (e) {}
    }
    render._el = el;
    if (window.turnstile) { render(); return; }
    window._turnstileWaiters = window._turnstileWaiters || [];
    window._turnstileWaiters.push(render);
    if (window._turnstileLoading) return;
    window._turnstileLoading = true;
    var s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = function () {
        window._turnstileLoading = false;
        var waiters = window._turnstileWaiters || [];
        window._turnstileWaiters = [];
        waiters.forEach(function (fn) { try { fn(); } catch (e) {} });
    };
    s.onerror = function () {
        window._turnstileLoading = false;
        var waiters = window._turnstileWaiters || [];
        window._turnstileWaiters = [];
        var retryEl = null;
        if (!window._lnTurnstileRetried) {
            for (var i = 0; i < waiters.length; i++) {
                var waiterEl = waiters[i] && waiters[i]._el;
                if (waiterEl && waiterEl.id === 'lnAddrTurnstile') retryEl = waiterEl;
            }
        }
        if (retryEl) {
            window._lnTurnstileRetried = true;
            window._ensureTurnstile(retryEl);
            return;
        }
    };
    document.head.appendChild(s);
};

function showUsernamePrompt() {
    try {
        // Hold keeps the guest button. A real session still exists, so the
        // usual "open Settings" shortcut must wait until the code is verified.
        if (window._btcTotpHold) {
            var totpOverlay = (typeof document !== 'undefined' && document.getElementById) ? document.getElementById('totpSignInOverlay') : null;
            if (!totpOverlay && typeof window._showTotpSignInChallenge === 'function') window._showTotpSignInChallenge();
            return;
        }
        // If user has an account (real or anonymous with username), show settings
        if (auth && auth.currentUser && !auth.currentUser.isAnonymous) {
            showAccountInfo();
            return;
        }
        if (currentUser && currentUser.username) {
            showAccountInfo();
            return;
        }
        // In-app browser (Instagram, TikTok, FB, etc.) - OAuth won't work.
        // Skip the regular sign-up modal and show the IAB-aware sheet directly.
        if (isInAppBrowser()) {
            window._showIABSignInModal();
            return;
        }
        // If redirect result hasn't resolved yet, wait briefly for it
        // This prevents showing sign-up form while mobile redirect auth is still loading
        if (!redirectResultResolved) {
            showToast('⏳ Loading account...');
            redirectResultPromise.then(function() {
                if (auth && auth.currentUser && !auth.currentUser.isAnonymous) {
                    showAccountInfo();
                } else if (currentUser && currentUser.username) {
                    showAccountInfo();
                } else {
                    document.getElementById('usernameModal').classList.add('open');
                    if (typeof window._ensureTurnstile === 'function') window._ensureTurnstile(document.getElementById('turnstileWidget'));
                    history.pushState({ modal: 'signin' }, '', window.location.pathname + window.location.hash);
                }
            });
            return;
        }
        document.getElementById('usernameModal').classList.add('open');
        if (typeof window._ensureTurnstile === 'function') window._ensureTurnstile(document.getElementById('turnstileWidget'));
        // Push history state so back button closes modal instead of exiting app
        history.pushState({ modal: 'signin' }, '', window.location.pathname + window.location.hash);
    } catch(e) {
        if (typeof showToast === 'function') showToast('Settings error: ' + e.message);
        console.error('showUsernamePrompt error:', e);
    }
}

function showAccountInfo() {
    showSettingsPage('account');
}

// Sign-in only mode - hides signup fields, shows only sign-in options
window.showSignInOnly = function() {
    if (auth && auth.currentUser && !auth.currentUser.isAnonymous) {
        showAccountInfo();
        return;
    }
    var modal = document.getElementById('usernameModal');
    if (!modal) return;
    modal.classList.add('open');
    history.pushState({ modal: 'signin' }, '', window.location.pathname + window.location.hash);

    // Hide signup-only fields
    setTimeout(function() {
        var box = modal.querySelector('.username-box');
        if (!box) return;
        // Hide: h2, first p, username input, email input, email note, Start Learning button
        var h2 = box.querySelector('h2');
        var firstP = box.querySelector('p');
        var usernameInput = document.getElementById('usernameInput');
        var emailInput = document.getElementById('emailInput');
        var submitBtn = box.querySelector('button[onclick="submitUsername()"]');

        // Find the email note (p after emailInput)
        var emailNote = emailInput ? emailInput.nextElementSibling : null;
        if (emailNote && emailNote.tagName === 'P') emailNote.style.display = 'none';

        var lnSection = document.getElementById('signupLnSection');
        if (lnSection) lnSection.style.display = 'none';
        var factionPicker = document.getElementById('factionPickerSignup');
        if (factionPicker) factionPicker.style.display = 'none';

        if (h2) h2.style.display = 'none';
        if (firstP) firstP.style.display = 'none';
        if (usernameInput) usernameInput.style.display = 'none';
        if (emailInput) emailInput.style.display = 'none';
        if (submitBtn) submitBtn.style.display = 'none';

        // Add a sign-in header
        var signInHeader = document.getElementById('signInOnlyHeader');
        if (!signInHeader) {
            signInHeader = document.createElement('div');
            signInHeader.id = 'signInOnlyHeader';
            signInHeader.innerHTML = '<div style="text-align:center;margin-bottom:20px;">' +
                '<div style="font-size:2.5rem;margin-bottom:8px;">🔐</div>' +
                '<h2 style="color:#fff;font-size:1.4rem;font-weight:900;margin:0 0 6px;">Welcome Back!</h2>' +
                '<p style="color:#64748b;font-size:0.9rem;margin:0;">Sign in to your account</p>' +
            '</div>';
            box.insertBefore(signInHeader, box.firstChild);
        }

        // Rename the "Already have an account?" text
        var emailSignIn = document.getElementById('emailSignInSection');
        if (emailSignIn) {
            var label = emailSignIn.querySelector('p');
            if (label) label.innerHTML = '<span style="color:var(--text);font-size:0.85rem;font-weight:600;">Sign in with your email:</span>';
        }

        // Add a "New here?" link at the bottom
        var newHereLink = document.getElementById('signInOnlyNewHere');
        if (!newHereLink) {
            newHereLink = document.createElement('div');
            newHereLink.id = 'signInOnlyNewHere';
            newHereLink.innerHTML = '<div style="text-align:center;margin-top:12px;padding-top:12px;border-top:1px solid var(--border);">' +
                '<button onclick="window._restoreSignUpForm()" style="background:none;border:none;color:var(--accent);font-size:0.85rem;cursor:pointer;font-family:inherit;">New here? Create an account →</button>' +
            '</div>';
            var skipBtn = box.querySelector('.skip');
            if (skipBtn) box.insertBefore(newHereLink, skipBtn);
            else box.appendChild(newHereLink);
        }
    }, 50);
};

// Restore signup form (from sign-in only mode)
window._restoreSignUpForm = function() {
    var modal = document.getElementById('usernameModal');
    if (!modal) return;
    var box = modal.querySelector('.username-box');
    if (!box) return;

    // Remove sign-in only additions
    var header = document.getElementById('signInOnlyHeader');
    if (header) header.remove();
    var newHere = document.getElementById('signInOnlyNewHere');
    if (newHere) newHere.remove();

    // Restore hidden elements
    var h2 = box.querySelector('h2');
    var firstP = box.querySelector('p');
    var usernameInput = document.getElementById('usernameInput');
    var emailInput = document.getElementById('emailInput');
    var submitBtn = box.querySelector('button[onclick="submitUsername()"]');
    var emailNote = emailInput ? emailInput.nextElementSibling : null;
    if (emailNote && emailNote.tagName === 'P') emailNote.style.display = '';

    var lnSection = document.getElementById('signupLnSection');
    if (lnSection) lnSection.style.display = '';
    var factionPicker = document.getElementById('factionPickerSignup');
    if (factionPicker) factionPicker.style.display = '';
    if (window._paintFactionHints) window._paintFactionHints();

    if (h2) h2.style.display = '';
    if (firstP) firstP.style.display = '';
    if (usernameInput) usernameInput.style.display = '';
    if (emailInput) emailInput.style.display = '';
    if (submitBtn) submitBtn.style.display = '';

    // Restore email sign in label
    var emailSignIn = document.getElementById('emailSignInSection');
    if (emailSignIn) {
        var label = emailSignIn.querySelector('p');
        if (label) label.innerHTML = 'Already have an account? Sign in with your email:';
    }
};

let settingsTab = 'account';

function shortcutRow(key, desc) {
    return '<div><kbd style="background:var(--bg-side);border:1px solid var(--border);padding:2px 7px;border-radius:4px;font-family:monospace;font-size:0.75rem;color:var(--heading);min-width:20px;display:inline-block;text-align:center;">' + key + '</kbd></div><div style="color:var(--text-muted);font-size:0.8rem;">' + desc + '</div>';
}

// --- CORE SETTINGS & PROFILE LOGIC ---
window.showSettings = function() {
    if (typeof auth === 'undefined' || !auth) {
        if (typeof showToast === 'function') showToast('⚠️ Firebase not ready. Retrying...');
        if (typeof initRanking === 'function') initRanking();
        setTimeout(function() {
            if (typeof auth !== 'undefined' && auth) showUsernamePrompt();
            else if (typeof showToast === 'function') showToast('❌ Could not load. Please refresh the page.');
        }, 2000);
        return;
    }
    showUsernamePrompt();
};

// Country list for autocomplete (ISO 3166-1)
window._countryList = ['Afghanistan','Albania','Algeria','Andorra','Angola','Antigua and Barbuda','Argentina','Armenia','Australia','Austria','Azerbaijan','Bahamas','Bahrain','Bangladesh','Barbados','Belarus','Belgium','Belize','Benin','Bhutan','Bolivia','Bosnia and Herzegovina','Botswana','Brazil','Brunei','Bulgaria','Burkina Faso','Burundi','Cabo Verde','Cambodia','Cameroon','Canada','Central African Republic','Chad','Chile','China','Colombia','Comoros','Congo','Costa Rica','Croatia','Cuba','Cyprus','Czech Republic','Denmark','Djibouti','Dominica','Dominican Republic','Ecuador','Egypt','El Salvador','Equatorial Guinea','Eritrea','Estonia','Eswatini','Ethiopia','Fiji','Finland','France','Gabon','Gambia','Georgia','Germany','Ghana','Greece','Grenada','Guatemala','Guinea','Guinea-Bissau','Guyana','Haiti','Honduras','Hungary','Iceland','India','Indonesia','Iran','Iraq','Ireland','Israel','Italy','Ivory Coast','Jamaica','Japan','Jordan','Kazakhstan','Kenya','Kiribati','Kosovo','Kuwait','Kyrgyzstan','Laos','Latvia','Lebanon','Lesotho','Liberia','Libya','Liechtenstein','Lithuania','Luxembourg','Madagascar','Malawi','Malaysia','Maldives','Mali','Malta','Marshall Islands','Mauritania','Mauritius','Mexico','Micronesia','Moldova','Monaco','Mongolia','Montenegro','Morocco','Mozambique','Myanmar','Namibia','Nauru','Nepal','Netherlands','New Zealand','Nicaragua','Niger','Nigeria','North Korea','North Macedonia','Norway','Oman','Pakistan','Palau','Palestine','Panama','Papua New Guinea','Paraguay','Peru','Philippines','Poland','Portugal','Qatar','Romania','Russia','Rwanda','Saint Kitts and Nevis','Saint Lucia','Saint Vincent and the Grenadines','Samoa','San Marino','Sao Tome and Principe','Saudi Arabia','Senegal','Serbia','Seychelles','Sierra Leone','Singapore','Slovakia','Slovenia','Solomon Islands','Somalia','South Africa','South Korea','South Sudan','Spain','Sri Lanka','Sudan','Suriname','Sweden','Switzerland','Syria','Taiwan','Tajikistan','Tanzania','Thailand','Timor-Leste','Togo','Tonga','Trinidad and Tobago','Tunisia','Turkey','Turkmenistan','Tuvalu','Uganda','Ukraine','United Arab Emirates','United Kingdom','United States','Uruguay','Uzbekistan','Vanuatu','Vatican City','Venezuela','Vietnam','Yemen','Zambia','Zimbabwe'];

// Custom country autocomplete (datalist broken on iOS Safari)
window._filterCountryList = function() {
    var input = document.getElementById('countryInput');
    var dropdown = document.getElementById('countryDropdown');
    if (!input || !dropdown) return;
    var query = input.value.trim().toLowerCase();
    if (query.length === 0) {
        dropdown.style.display = 'none';
        return;
    }
    var matches = window._countryList.filter(function(c) {
        return c.toLowerCase().indexOf(query) !== -1;
    });
    if (matches.length === 0 || (matches.length === 1 && matches[0].toLowerCase() === query)) {
        dropdown.style.display = 'none';
        return;
    }
    var html = '';
    for (var i = 0; i < Math.min(matches.length, 8); i++) {
        var m = matches[i];
        // Highlight the matching portion
        var idx = m.toLowerCase().indexOf(query);
        var highlighted = (typeof escapeHtml === 'function' ? escapeHtml(m.substring(0, idx)) : m.substring(0, idx)) +
            '<strong style="color:var(--accent);">' + (typeof escapeHtml === 'function' ? escapeHtml(m.substring(idx, idx + query.length)) : m.substring(idx, idx + query.length)) + '</strong>' +
            (typeof escapeHtml === 'function' ? escapeHtml(m.substring(idx + query.length)) : m.substring(idx + query.length));
        html += '<div onmousedown="window._selectCountry(\'' + m.replace(/'/g, "\\'") + '\')" style="padding:10px 14px;color:var(--text);font-size:0.9rem;cursor:pointer;border-bottom:1px solid var(--border);transition:background 0.15s;" ontouchstart="this.style.background=\'rgba(247,147,26,0.15)\'" ontouchend="this.style.background=\'none\'" onmouseover="this.style.background=\'rgba(247,147,26,0.1)\'" onmouseout="this.style.background=\'none\'">' + highlighted + '</div>';
    }
    if (matches.length > 8) {
        html += '<div style="padding:8px 14px;color:var(--text-faint);font-size:0.75rem;text-align:center;">+' + (matches.length - 8) + ' more - keep typing</div>';
    }
    dropdown.innerHTML = html;
    dropdown.style.display = 'block';
};

window._selectCountry = function(name) {
    var input = document.getElementById('countryInput');
    var dropdown = document.getElementById('countryDropdown');
    if (input) input.value = name;
    if (dropdown) dropdown.style.display = 'none';
};

// Title & Flair. The server (titleFlair callable) lists what this player has
// earned and is the only writer of activeTitle and chatFlairEmoji.
function _tfEsc(v) { return typeof escapeHtml === 'function' ? escapeHtml(String(v == null ? '' : v)) : String(v == null ? '' : v).replace(/[&<>"']/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); }
function _tfCollections() {
    return (typeof window !== 'undefined' && Array.isArray(window.BADGE_COLLECTION_DEFS)) ? window.BADGE_COLLECTION_DEFS : [];
}
function _tfTitleDef(id) {
    if (!id) return null;
    if (typeof TITLE_DEFS !== 'undefined') {
        var fromBadge = TITLE_DEFS.find(function(t){ return t.id === id; });
        if (fromBadge) return fromBadge;
    }
    // Collection titles (BIP Merger, Unconfiscatable, etc.) live on BADGE_COLLECTION_DEFS.
    var cols = _tfCollections();
    for (var i = 0; i < cols.length; i++) {
        if (cols[i].title && cols[i].title.id === id) return cols[i].title;
    }
    if (id === 'core_contributor') return { id: id, title: 'Core Contributor', emoji: '🔧' };
    return null;
}
window._tfPreview = { title: undefined, flair: undefined };
window._renderTitleFlairSection = function() {
    var u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : {};
    var earnedT = Array.isArray(u.earnedTitles) ? u.earnedTitles : [];
    var earnedF = Array.isArray(u.earnedFlair) ? u.earnedFlair : [];
    var active = u.activeTitle || '';
    var flair = u.chatFlairEmoji || '';
    var pv = window._tfPreview || {};
    var showTitle = pv.title !== undefined ? pv.title : active;
    var showFlair = pv.flair !== undefined ? pv.flair : flair;
    var tDef = _tfTitleDef(showTitle);
    var name = _tfEsc(u.username || 'Bitcoiner');
    var h = '<style>' +
        '.tf-wrap{background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;box-sizing:border-box;max-width:100%;}' +
        '.tf-h{font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin:0 0 10px;}' +
        '.tf-sub{font-size:0.7rem;color:var(--text-muted);margin:14px 0 8px;font-weight:700;}' +
        '.tf-prev{border:1px dashed var(--border);border-radius:10px;padding:10px;font-size:0.8rem;line-height:1.5;overflow-wrap:anywhere;}' +
        '.tf-pill{display:inline-block;background:rgba(247,147,26,0.15);border:1px solid rgba(247,147,26,0.25);border-radius:20px;padding:1px 8px;font-size:0.7rem;font-weight:700;color:#f97316;margin-left:6px;}' +
        '.tf-select{display:block;width:100%;box-sizing:border-box;margin:0 0 4px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--bg-side);color:var(--text);font-family:inherit;font-size:16px;line-height:1.3;}' +
        '</style>';
    h += '<div class="tf-wrap" id="titleFlairSection">';
    h += '<div class="tf-h">🎖️ Title &amp; Flair</div>';
    h += '<div class="tf-prev" aria-live="polite"><div><strong>' + name + '</strong>' + (tDef ? '<span class="tf-pill bq-title-tip" data-title-id="' + _tfEsc(showTitle) + '" role="button" tabindex="0" onclick="window._showBadgeTip(event,this)">' + tDef.emoji + ' ' + _tfEsc(tDef.title) + '</span>' : '') + '</div>' +
        '<div style="color:var(--text-muted);">' + (showFlair ? _tfEsc(showFlair) + ' ' : '') + '<strong style="color:var(--text);">' + name + '</strong>: gm, stacking sats 🧡</div></div>';
    // Titles: one compact dropdown. Locked collection titles stay visible but cannot be picked.
    h += '<label class="tf-sub" for="tfTitleSelect">Title</label>';
    h += '<select id="tfTitleSelect" class="tf-select" aria-label="Title" onchange="window._tfTitleChange(this)">';
    h += '<option value=""' + (!active ? ' selected' : '') + '>No title</option>';
    var shown = {};
    var unlocked = [];
    var locked = [];
    _tfCollections().forEach(function(col) {
        if (!col.title || !col.title.id) return;
        shown[col.title.id] = true;
        var have = earnedT.indexOf(col.title.id) !== -1;
        var item = { id: col.title.id, emoji: col.title.emoji || '', title: col.title.title || col.title.id, locked: !have, hint: have ? '' : ('Complete ' + (col.name || 'the collection')) };
        (have ? unlocked : locked).push(item);
    });
    earnedT.forEach(function(tid) {
        if (shown[tid]) return;
        var d = _tfTitleDef(tid);
        if (d) unlocked.push({ id: tid, emoji: d.emoji || '', title: d.title || tid, locked: false, hint: '' });
    });
    if (active && unlocked.every(function(item) { return item.id !== active; }) && locked.every(function(item) { return item.id !== active; })) {
        var cur = _tfTitleDef(active);
        if (cur) unlocked.unshift({ id: active, emoji: cur.emoji || '', title: cur.title || active, locked: false, hint: '' });
    }
    function titleOpt(item) {
        var label = (item.emoji ? item.emoji + ' ' : '') + item.title + (item.hint ? ' — ' + item.hint : '');
        return '<option value="' + _tfEsc(item.id) + '"' + (item.locked ? ' disabled' : '') + (active === item.id ? ' selected' : '') + '>' + _tfEsc(label) + '</option>';
    }
    if (unlocked.length) {
        h += '<optgroup label="Unlocked">';
        unlocked.forEach(function(item) { h += titleOpt(item); });
        h += '</optgroup>';
    }
    if (locked.length) {
        h += '<optgroup label="Locked">';
        locked.forEach(function(item) { h += titleOpt(item); });
        h += '</optgroup>';
    }
    h += '</select>';
    // Chat flair: one compact dropdown. Locked Nook and collection flair stay visible but cannot be picked.
    h += '<label class="tf-sub" for="tfFlairSelect">Chat flair</label>';
    h += '<select id="tfFlairSelect" class="tf-select" aria-label="Chat flair" onchange="window._tfFlairChange(this)">';
    h += '<option value=""' + (!flair ? ' selected' : '') + '>No flair</option>';
    var seenF = {};
    var unlockedF = [];
    var lockedF = [];
    var nookOwned = Array.isArray(u.ownedCosmetics) && u.ownedCosmetics.indexOf('chat_flair') !== -1;
    (window.CHAT_FLAIR_NOOK || []).forEach(function(e) {
        seenF[e] = true;
        var have = earnedF.indexOf(e) !== -1 || nookOwned;
        var item = { id: e, emoji: e, title: 'Nook', locked: !have, hint: have ? '' : 'Buy Chat Flair in the Nook' };
        (have ? unlockedF : lockedF).push(item);
    });
    _tfCollections().forEach(function(col) {
        if (!col.flair || seenF[col.flair]) return;
        seenF[col.flair] = true;
        var have = earnedF.indexOf(col.flair) !== -1;
        var item = { id: col.flair, emoji: col.flair, title: col.name || col.flair, locked: !have, hint: have ? '' : ('Complete the ' + col.name + ' collection') };
        (have ? unlockedF : lockedF).push(item);
    });
    earnedF.forEach(function(fe) {
        if (!fe || seenF[fe]) return;
        seenF[fe] = true;
        unlockedF.push({ id: fe, emoji: fe, title: '', locked: false, hint: '' });
    });
    if (flair && unlockedF.every(function(item) { return item.id !== flair; }) && lockedF.every(function(item) { return item.id !== flair; })) {
        unlockedF.unshift({ id: flair, emoji: flair, title: '', locked: false, hint: '' });
    }
    function flairOpt(item) {
        var label = ((item.emoji ? item.emoji + ' ' : '') + (item.title || '')).trim();
        if (item.hint) label += ' — ' + item.hint;
        return '<option value="' + _tfEsc(item.id) + '"' + (item.locked ? ' disabled' : '') + (flair === item.id ? ' selected' : '') + '>' + _tfEsc(label) + '</option>';
    }
    if (unlockedF.length) {
        h += '<optgroup label="Unlocked">';
        unlockedF.forEach(function(item) { h += flairOpt(item); });
        h += '</optgroup>';
    }
    if (lockedF.length) {
        h += '<optgroup label="Locked">';
        lockedF.forEach(function(item) { h += flairOpt(item); });
        h += '</optgroup>';
    }
    h += '</select></div>';
    return h;
};
window._tfRepaint = function() {
    var el = document.getElementById('titleFlairSection');
    if (!el) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = window._renderTitleFlairSection();
    var fresh = tmp.querySelector('#titleFlairSection');
    var style = tmp.querySelector('style');
    if (fresh) el.replaceWith(fresh);
    if (style && !document.getElementById('tfStyle')) { style.id = 'tfStyle'; document.head.appendChild(style); }
};
window._tfHover = function(kind, v) {
    window._tfPreview[kind] = v === undefined ? undefined : (v || '');
    var el = document.querySelector('#titleFlairSection .tf-prev');
    if (!el) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = window._renderTitleFlairSection();
    var p = tmp.querySelector('.tf-prev');
    if (p) el.innerHTML = p.innerHTML;
};
window._tfRefresh = function() {
    if (typeof window._titleFlairCall !== 'function') return;
    window._titleFlairCall({ action: 'list' }).then(function() { window._tfRepaint(); }).catch(function() {});
};
window._tfTitleChange = function(el) {
    if (!el) return;
    var value = el.value || '';
    window._tfHover('title', value);
    window._tfPick('title', value);
};
window._tfFlairChange = function(el) {
    if (!el) return;
    var value = el.value || '';
    window._tfHover('flair', value);
    window._tfPick('flair', value);
};
window._tfPick = function(kind, value) {
    var user = auth ? auth.currentUser : null;
    if (!user) { if (typeof showToast === 'function') showToast('Sign in to equip a title'); return; }
    if (user.isAnonymous) { if (typeof showToast === 'function') showToast('Create an account to equip a title'); return; }
    if (typeof window._titleFlairCall !== 'function') return;
    var payload = { action: 'equip' };
    payload[kind] = value || null;
    window._tfPreview = { title: undefined, flair: undefined };
    window._titleFlairCall(payload).then(function(d) {
        if (!d || !d.ok) {
            if (typeof showToast === 'function') showToast('🔒 Not unlocked yet');
            window._tfRepaint();
            return;
        }
        var label = '';
        if (kind === 'title') {
            var tDef = _tfTitleDef(d.activeTitle);
            label = tDef ? '🎖️ Title equipped: ' + tDef.emoji + ' ' + tDef.title : 'Title removed';
        } else {
            label = d.chatFlairEmoji ? 'Chat flair equipped: ' + d.chatFlairEmoji : 'Chat flair removed';
        }
        if (typeof showToast === 'function') showToast(label);
        window._tfRepaint();
        var pill = document.getElementById('settingsTitlePill');
        if (pill) {
            var t = _tfTitleDef(d.activeTitle);
            pill.innerHTML = t ? '<div style="display:inline-block;background:rgba(247,147,26,0.15);border:1px solid rgba(247,147,26,0.25);border-radius:20px;padding:3px 10px;font-size:0.75rem;font-weight:700;color:#f97316;margin-top:6px;">' + t.emoji + ' ' + _tfEsc(t.title) + '</div>' : '';
        }
    }).catch(function() { if (typeof showToast === 'function') showToast('Could not save. Try again.'); });
};
// Older callers (profile menus) still use this name.
window._equipTitle = function(titleId) { window._tfPick('title', titleId || ''); };

// Faction identities. Display only. The race math lives in Cloud Functions.
window.BQ_FACTIONS = window.BQ_FACTIONS || {
    cyber_hornets: {
        name: 'Cyber Hornets', emoji: '🐝', flair: '🐝⚡', color: '#f7931a',
        tagline: 'The swarm protects the network',
        quips: [
            'Ten thousand stingers. One chain.',
            'Bzzz. Your FUD has been swarmed.',
            "Don't trust. Verify. Then sting.",
            'Hive mind, cold wallet.',
            'We run nodes in swarms.'
        ]
    },
    honey_badgers: {
        name: 'Honey Badgers', emoji: '🦡', flair: '🦡🍯', color: '#a855f7',
        tagline: "Honey badger don't care",
        quips: [
            "Honey badger don't care about your FUD.",
            'Bitten by a cobra. Still hodling.',
            'Down 80%? Nap. Wake up. Stack.',
            'Unkillable. Unbothered. Unshaken.',
            'Declared dead 400 times. Still here.'
        ]
    }
};
window.bqFactionQuip = function(f) {
    var d = window.BQ_FACTIONS[f];
    if (!d) return '';
    var day = Math.floor(Date.now() / 86400000);
    return d.quips[day % d.quips.length];
};
// The server names the smaller faction. This only shows the join hint.
// Member counts stay on the server, so this call returns no numbers.
window._paintFactionHints = function() {
    if (typeof firebase === 'undefined' || !firebase.functions) return;
    firebase.functions().httpsCallable('getSmallerFaction')({}).then(function(res) {
        var data = res && res.data ? res.data : {};
        var small = data.smaller === 'cyber_hornets' || data.smaller === 'honey_badgers' ? data.smaller : null;
        window._factionUnderdogPick = small;
        ['cyber_hornets', 'honey_badgers'].forEach(function(f) {
            var tag = document.getElementById('factionUnderdogTag_' + f);
            if (tag) tag.style.display = small === f ? 'block' : 'none';
        });
        // Suggest the smaller side when nothing is picked yet.
        if (small && !window._signupFaction) {
            var btn = document.getElementById(small === 'cyber_hornets' ? 'factionBtnHornets' : 'factionBtnBadgers');
            if (btn && btn.offsetParent !== null && typeof btn.onclick === 'function') btn.onclick();
        }
        var sp = document.getElementById('settingsFactionPicker');
        if (sp && !(currentUser && currentUser.faction) && typeof showSettingsPage === 'function' && !window._factionHintsPainted) {
            window._factionHintsPainted = true;
            showSettingsPage('account');
        }
    }).catch(function(e) { console.warn('[FACTION] hints', e && e.message); });
};

// Faction selection. The profile field is server-only. chooseFaction moves
// this user's unclaimed Satoshi's Favor points in one transaction.
async function commitFactionChoice(faction) {
    if (faction !== 'cyber_hornets' && faction !== 'honey_badgers') throw new Error('Invalid faction.');
    if (typeof firebase === 'undefined' || !firebase.functions) throw new Error('Faction save is unavailable.');
    var res = await firebase.functions().httpsCallable('chooseFaction')({ faction: faction });
    var data = res && res.data ? res.data : {};
    window._lastFactionUnderdogJoin = data.underdogJoin === true;
    var moved = Number(data.moved);
    if (!isFinite(moved)) moved = Number(data.pointsSynced);
    if (!isFinite(moved) || moved < 0) moved = 0;
    if (typeof currentUser !== 'undefined' && currentUser) currentUser.faction = faction;
    return moved;
}

async function flushSignupFaction(faction) {
    try { localStorage.removeItem('btc_pending_faction'); } catch (e) {}
    window._signupFaction = null;
    if (!faction) return;
    try {
        var moved = await commitFactionChoice(faction);
        if (typeof showToast === 'function') showToast(moved + ' unclaimed point' + (moved === 1 ? '' : 's') + ' moved to your faction.');
    } catch (e) {
        console.warn('[FACTION] chooseFaction failed:', e);
        if (typeof showToast === 'function') showToast('Faction was not saved. You can choose one from the Satoshi\'s Favor panel.');
    }
}

window._selectFaction = async function(faction) {
    try {
        var user = auth ? auth.currentUser : null;
        if (!user) { if (typeof showToast === 'function') showToast('Sign in to choose a faction'); return; }
        if (user.isAnonymous) { if (typeof showToast === 'function') showToast('Create an account to choose a faction'); return; }

        var previousFaction = currentUser ? (currentUser.faction || null) : null;
        if (previousFaction) {
            if (typeof showToast === 'function') showToast('Your faction choice is permanent.');
            return;
        }

        var moved = await commitFactionChoice(faction);
        if (typeof showToast === 'function') showToast((faction === 'cyber_hornets' ? '🐝 Welcome to the Cyber Hornets! ' : '🦡 Welcome to the Honey Badgers! ') + window.bqFactionQuip(faction));
        if (window._lastFactionUnderdogJoin && typeof showToast === 'function') showToast('🔥 Underdog bonus: +25% faction points for 7 days.');
        if (typeof showToast === 'function') showToast(moved + ' unclaimed point' + (moved === 1 ? '' : 's') + ' moved to your faction.');
        showSettingsPage('account');

        if (typeof firebase !== 'undefined' && firebase.functions) {
            firebase.functions().httpsCallable('backfillDonationFaction')({
                newFaction: faction
            }).then(function(res) {
                if (res.data && res.data.totalAmount > 0) {
                    if (typeof showToast === 'function') showToast('❤️ ' + res.data.totalAmount.toLocaleString() + ' XP of past donations credited to your faction!');
                }
            }).catch(function(err) {
                console.warn('[FACTION] backfillDonationFaction failed:', err);
            });
        }
    } catch(e) {
        console.error('Faction select error:', e);
        var msg = e && e.message ? String(e.message) : '';
        if (typeof showToast === 'function') {
            if (msg.indexOf('already') !== -1) showToast('Your faction choice is permanent.');
            else if (msg.indexOf('disabled') !== -1) showToast('Rewards are disabled on this account.');
            else showToast('Error saving faction');
        }
    }
};

// Signup country autocomplete (reuses _countryList)
window._filterSignupCountry = function() {
    var input = document.getElementById('signupCountryInput');
    var dropdown = document.getElementById('signupCountryDropdown');
    if (!input || !dropdown) return;
    var query = input.value.trim().toLowerCase();
    if (query.length === 0) { dropdown.style.display = 'none'; return; }
    var matches = window._countryList.filter(function(c) { return c.toLowerCase().indexOf(query) !== -1; });
    if (matches.length === 0 || (matches.length === 1 && matches[0].toLowerCase() === query)) { dropdown.style.display = 'none'; return; }
    var html = '';
    for (var i = 0; i < Math.min(matches.length, 8); i++) {
        var m = matches[i];
        var idx = m.toLowerCase().indexOf(query);
        var highlighted = (typeof escapeHtml === 'function' ? escapeHtml(m.substring(0, idx)) : m.substring(0, idx)) +
            '<strong style="color:var(--accent);">' + (typeof escapeHtml === 'function' ? escapeHtml(m.substring(idx, idx + query.length)) : m.substring(idx, idx + query.length)) + '</strong>' +
            (typeof escapeHtml === 'function' ? escapeHtml(m.substring(idx + query.length)) : m.substring(idx + query.length));
        html += '<div onmousedown="window._selectSignupCountry(\'' + m.replace(/'/g, "\\'") + '\')" style="padding:10px 14px;color:var(--text);font-size:0.9rem;cursor:pointer;border-bottom:1px solid var(--border);transition:background 0.15s;" ontouchstart="this.style.background=\'rgba(247,147,26,0.15)\'" ontouchend="this.style.background=\'none\'" onmouseover="this.style.background=\'rgba(247,147,26,0.1)\'" onmouseout="this.style.background=\'none\'">' + highlighted + '</div>';
    }
    if (matches.length > 8) html += '<div style="padding:8px 14px;color:var(--text-faint);font-size:0.75rem;text-align:center;">+' + (matches.length - 8) + ' more \u2014 keep typing</div>';
    dropdown.innerHTML = html;
    dropdown.style.display = 'block';
};

window._selectSignupCountry = function(name) {
    var input = document.getElementById('signupCountryInput');
    var dropdown = document.getElementById('signupCountryDropdown');
    if (input) input.value = name;
    if (dropdown) dropdown.style.display = 'none';
};

// Close country dropdowns when tapping outside
document.addEventListener('click', function(e) {
    [['countryDropdown','countryAutocomplete'],['signupCountryDropdown','signupCountryAutocomplete']].forEach(function(pair) {
        var dropdown = document.getElementById(pair[0]);
        var wrapper = document.getElementById(pair[1]);
        if (dropdown && wrapper && !wrapper.contains(e.target)) {
            dropdown.style.display = 'none';
        }
    });
});

function showSettingsPage(tab) {
    try {
    if (window._btcTotpHold) return;
    settingsTab = tab || 'account';
    // Set page title to app name when on security tab — Authy/browser extensions
    // read document.title (not the otpauth issuer) when auto-detecting QR codes.
    if (settingsTab === 'security') {
        document.title = 'Bitcoin Education Archive';
    } else if (document.title === 'Bitcoin Education Archive') {
        // Restore to channel title when leaving security tab
        document.title = (typeof _currentChannelTitle !== 'undefined' && _currentChannelTitle) ? _currentChannelTitle : (window.HOME_SEO_TITLE || 'Bitcoin Quest: A Free Game to Learn Bitcoin');
    }
    const modal = document.getElementById('usernameModal');
    const box = modal.querySelector('.username-box');
    if (!modal) { if (typeof showToast === 'function') showToast('Error: modal not found'); return; }
    if (!box) { if (typeof showToast === 'function') showToast('Error: username-box not found'); return; }
    const user = (typeof auth !== 'undefined' && auth) ? auth.currentUser : null;
    var fillSettingsPred = null;
    // If no auth user resolved yet, show sign-up form instead of crashing
    if (!user) {
        modal.classList.add('open');
        return;
    }
    const lvl = getLevel(currentUser ? currentUser.points || 0 : 0);

    // X close button
    let html = '<button onclick="hideUsernamePrompt()" style="position:sticky;top:8px;float:right;background:var(--bg-side,#1a1a2e);border:1px solid var(--border);color:var(--text-muted);width:36px;height:36px;border-radius:10px;font-size:1.2rem;cursor:pointer;display:flex;align-items:center;justify-content:center;z-index:20;transition:0.2s;touch-action:manipulation;box-shadow:0 2px 8px rgba(0,0,0,0.3);" onmouseover="this.style.borderColor=\'var(--accent)\';this.style.color=\'var(--accent)\'" onmouseout="this.style.borderColor=\'var(--border)\';this.style.color=\'var(--text-muted)\'">✕</button>';

    // Tab bar
    html += '<div style="display:flex;gap:0;margin-bottom:20px;border-bottom:2px solid var(--border);margin-top:8px;position:sticky;top:0;background:var(--bg-side,#1a1a2e);z-index:10;padding-top:4px;overflow:hidden;">';
    ['account', 'scholar', 'sats', 'prefs', 'security', 'data'].forEach(t => {
        const icons = { account: '👤', scholar: '🎓', sats: '⚡', prefs: '🎨', security: '🔒', data: '📊' };
        const names = { account: 'Acct', scholar: 'Scholar', sats: 'Sats', prefs: 'Prefs', security: 'Lock', data: 'Stats/<br>Nacho/Tix' };
        const active = settingsTab === t;
        html += '<button onclick="showSettingsPage(\'' + t + '\')" style="flex:1;min-width:0;padding:8px 2px;border:none;background:' + (active ? 'var(--accent-bg)' : 'none') + ';color:' + (active ? 'var(--accent)' : 'var(--text-muted)') + ';font-size:0.6rem;font-weight:' + (active ? '700' : '500') + ';cursor:pointer;font-family:inherit;border-bottom:' + (active ? '2px solid var(--accent)' : '2px solid transparent') + ';margin-bottom:-2px;display:flex;flex-direction:column;align-items:center;gap:1px;white-space:normal;text-align:center;line-height:1.2;touch-action:manipulation;"><span style="font-size:1.3rem;line-height:1;">' + icons[t] + '</span>' + names[t] + '</button>';
    });
    html += '</div>';

    if (settingsTab === 'account') {
        var isAnon = user.isAnonymous;
        var settingsEmoji = getUserDisplayEmoji(lvl);
        var _pfpUrl = currentUser ? currentUser.profilePic || '' : '';
        var _pfpHtml = _pfpUrl
            ? ('<img src="' + escapeHtml(sanitizeUrl(_pfpUrl)) + '" style="width:72px;height:72px;border-radius:50%;object-fit:cover;border:3px solid var(--accent);box-shadow:0 0 20px rgba(247,147,26,0.3);cursor:pointer;" onclick="document.getElementById(\'pfpFileInput\').click()" title="Click to change photo">')
            : '<div style="font-size:2.5rem;margin-bottom:0;">' + settingsEmoji + '</div>';
        // Build title pill for own profile
        var _activeTitleId = currentUser ? currentUser.activeTitle || '' : '';
        var _activeTitleDef = (typeof TITLE_DEFS !== 'undefined' && _activeTitleId) ? TITLE_DEFS.find(function(t){return t.id===_activeTitleId;}) : null;
        var _titlePillHtml = _activeTitleDef
            ? '<div class="bq-title-tip" data-title-id="' + escapeHtml(_activeTitleId) + '" role="button" tabindex="0" onclick="window._showBadgeTip(event,this)" style="display:inline-block;background:rgba(247,147,26,0.15);border:1px solid rgba(247,147,26,0.25);border-radius:20px;padding:3px 10px;font-size:0.75rem;font-weight:700;color:#f97316;margin-top:6px;cursor:pointer;">' + _activeTitleDef.emoji + ' ' + escapeHtml(_activeTitleDef.title) + '</div><div style="color:var(--text-faint);font-size:0.7rem;margin-top:3px;font-style:italic;">' + escapeHtml(_activeTitleDef.flavor) + '</div>'
            : '';
        var _equipTitleHtml = '';
        html += '<div style="text-align:center;margin-bottom:20px;">' +
            '<div style="margin-bottom:8px;position:relative;display:inline-block;">' + _pfpHtml + '</div>' +
            '<div style="color:var(--heading);font-weight:700;font-size:1.2rem;">' + (currentUser ? currentUser.username || 'Bitcoiner' : 'Bitcoiner') + '</div>' +
            '<div id="settingsAccountXp" data-xp-suffix="' + (currentUser && currentUser.faction ? ' · ' + (currentUser.faction === 'cyber_hornets' ? '🐝 Cyber Hornets' : '🦡 Honey Badgers') : '') + '" style="color:var(--text-muted);font-size:0.85rem;margin-top:4px;">' + lvl.name + ' · ' + (currentUser ? currentUser.points || 0 : 0).toLocaleString() + ' XP' + (currentUser && currentUser.faction ? ' · ' + (currentUser.faction === 'cyber_hornets' ? '🐝 Cyber Hornets' : '🦡 Honey Badgers') : '') + '</div>' +
            '<div id="settingsTitlePill">' + _titlePillHtml + '</div>' +
            _equipTitleHtml +
            '<div style="margin-top:10px;"><a href="/patch-notes.html" id="settingsWhatsNew" onclick="if(window._markPatchSeen)window._markPatchSeen()" style="display:inline-flex;align-items:center;gap:6px;color:var(--accent);font-weight:700;font-size:0.85rem;text-decoration:none;">What\'s new <span class="whats-new-dot" hidden></span></a></div>' +
            '</div>';

        // Title & Flair picker (server-validated). Refreshes from the server once shown.
        if (!isAnon && typeof window._renderTitleFlairSection === 'function') {
            html += window._renderTitleFlairSection();
            setTimeout(function(){ if (window._tfRefresh) window._tfRefresh(); }, 0);
        }
        // Country selector (custom autocomplete - datalist broken on iOS Safari)
        var _userCountry = currentUser ? currentUser.country || '' : '';
        var _countryXpNudge = !_userCountry ? ' <span style="color:#22c55e;font-size:0.7rem;font-weight:700;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);border-radius:8px;padding:2px 7px;margin-left:4px;">+100 XP + badge</span>' : '';
        html += '<div style="background:var(--card-bg);border:1px solid ' + (!_userCountry ? 'rgba(34,197,94,0.3)' : 'var(--border)') + ';border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;display:flex;align-items:center;">🌍 Country' + _countryXpNudge + '</div>' +
            '<div style="position:relative;" id="countryAutocomplete">' +
            '<input type="text" id="countryInput" value="' + escapeHtml(_userCountry) + '" placeholder="Start typing your country..." autocomplete="off" style="width:100%;padding:12px 14px;background:var(--input-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:16px;font-family:inherit;outline:none;box-sizing:border-box;-webkit-appearance:none;" oninput="window._filterCountryList()" onfocus="window._filterCountryList()">' +
            '<div id="countryDropdown" style="display:none;position:absolute;top:100%;left:0;right:0;max-height:200px;overflow-y:auto;background:var(--bg-side,#1a1a2e);border:1px solid var(--accent);border-radius:0 0 10px 10px;z-index:50;box-shadow:0 8px 24px rgba(0,0,0,0.4);"></div>' +
            '</div>' +
            '<div style="color:var(--text-faint);font-size:0.7rem;margin-top:4px;">' + (!_userCountry ? '🌟 Add your country → earn +100 XP + 🌍 Global Citizen badge' : 'Optional · Shown on your public profile') + '</div>' +
            '</div>';

        // Faction selector
        var _userFaction = currentUser ? currentUser.faction || '' : '';
        var _fSmall = _userFaction ? null : (window._factionUnderdogPick || null);
        var _fTag = function(f) { return _fSmall === f ? '<div style="color:#22c55e;font-size:0.65rem;font-weight:800;margin-top:6px;">🔥 Underdog bonus: +25% for 7 days</div>' : ''; };
        var _fQuip = function(f) { return '<div style="color:var(--text-faint);font-size:0.62rem;font-style:italic;margin-top:4px;">"' + escapeHtml(window.bqFactionQuip(f)) + '"</div>'; };
        if (!_userFaction && !window._factionHintsPainted) setTimeout(function() { window._paintFactionHints && window._paintFactionHints(); }, 0);
        html += '<div id="settingsFactionPicker" style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:4px;">⚔️ Faction</div>' +
            (_userFaction
                ? '<div style="color:var(--text-faint);font-size:0.7rem;margin-bottom:12px;">Your faction choice is permanent.</div>'
                : '<div style="color:var(--text-faint);font-size:0.7rem;margin-bottom:12px;">This choice is permanent. Your unclaimed points go to the faction you pick.</div>') +
            '<div style="display:flex;gap:10px;">' +
            '<div onclick="window._selectFaction(\'cyber_hornets\')" style="flex:1;padding:14px 10px;border-radius:12px;border:2px solid ' + (_userFaction === 'cyber_hornets' ? '#f7931a' : 'var(--border)') + ';background:' + (_userFaction === 'cyber_hornets' ? 'rgba(247,147,26,0.1)' : 'var(--card-bg)') + ';cursor:' + (_userFaction && _userFaction !== 'cyber_hornets' ? 'default' : 'pointer') + ';text-align:center;transition:all 0.2s;opacity:' + (_userFaction && _userFaction !== 'cyber_hornets' ? '0.5' : '1') + ';">' +
                '<div style="font-size:2rem;margin-bottom:6px;">🐝</div>' +
                '<div style="color:var(--heading);font-weight:700;font-size:0.9rem;">Cyber Hornets</div>' +
                '<div style="color:var(--text-muted);font-size:0.65rem;margin-top:4px;">The swarm protects the network</div>' +
                _fQuip('cyber_hornets') + _fTag('cyber_hornets') +
                (_userFaction === 'cyber_hornets' ? '<div style="color:#f7931a;font-size:0.75rem;font-weight:700;margin-top:6px;">✓ Joined</div>' : '') +
            '</div>' +
            '<div onclick="window._selectFaction(\'honey_badgers\')" style="flex:1;padding:14px 10px;border-radius:12px;border:2px solid ' + (_userFaction === 'honey_badgers' ? '#a855f7' : 'var(--border)') + ';background:' + (_userFaction === 'honey_badgers' ? 'rgba(168,85,247,0.1)' : 'var(--card-bg)') + ';cursor:' + (_userFaction && _userFaction !== 'honey_badgers' ? 'default' : 'pointer') + ';text-align:center;transition:all 0.2s;opacity:' + (_userFaction && _userFaction !== 'honey_badgers' ? '0.5' : '1') + ';">' +
                '<div style="font-size:2rem;margin-bottom:6px;">🦡</div>' +
                '<div style="color:var(--heading);font-weight:700;font-size:0.9rem;">Honey Badgers</div>' +
                '<div style="color:var(--text-muted);font-size:0.65rem;margin-top:4px;">Honey badger don\'t care</div>' +
                _fQuip('honey_badgers') + _fTag('honey_badgers') +
                (_userFaction === 'honey_badgers' ? '<div style="color:#a855f7;font-size:0.75rem;font-weight:700;margin-top:6px;">✓ Joined</div>' : '') +
            '</div>' +
            '</div>' +
            '</div>';

        // Profile Picture upload
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:12px;">📷 Profile Picture</div>' +
            '<input type="file" id="pfpFileInput" accept="image/*" style="display:none;" onchange="handleProfilePicUpload(this)">' +
            '<div style="text-align:center;">' +
                (_pfpUrl
                    ? ('<div style="position:relative;display:inline-block;margin-bottom:12px;cursor:pointer;" onclick="document.getElementById(\'pfpFileInput\').click()" title="Click to change photo">' +
                        '<img src="' + escapeHtml(sanitizeUrl(_pfpUrl)) + '" style="width:96px;height:96px;border-radius:50%;object-fit:cover;border:3px solid var(--accent);box-shadow:0 0 16px rgba(247,147,26,0.3);display:block;" onerror="this.style.display=\'none\'">' +
                        '<div style="position:absolute;bottom:2px;right:2px;background:var(--accent);border-radius:50%;width:24px;height:24px;display:flex;align-items:center;justify-content:center;font-size:0.75rem;border:2px solid var(--bg-side);">✏️</div>' +
                       '</div>')
                    : '<div style="width:96px;height:96px;border-radius:50%;background:var(--bg);border:2px dashed var(--border);display:flex;align-items:center;justify-content:center;font-size:2.5rem;margin:0 auto 12px;">👤</div>') +
                '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">' +
                    '<button onclick="document.getElementById(\'pfpFileInput\').click()" style="padding:8px 16px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.8rem;font-weight:700;cursor:pointer;font-family:inherit;">' + (_pfpUrl ? '📷 Change Photo' : '📷 Upload Photo') + '</button>' +
                    (_pfpUrl ? '<button onclick="removeProfilePic()" style="padding:8px 12px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.8rem;cursor:pointer;font-family:inherit;">Remove</button>' : '') +
                '</div>' +
                '<div style="color:var(--text-faint);font-size:0.7rem;margin-top:6px;">Square image recommended · Max 2MB</div>' +
            '</div>' +
            '<div id="pfpUploadStatus" style="margin-top:8px;font-size:0.8rem;text-align:center;"></div>' +
        '</div>';

        // Build Advanced Account content (will be rendered AFTER visible sections)
        var _advHtml = '';

        // --- Account Details ---
        var _acctDetailsHtml = '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Account Details</div>';
        if (user.email) _acctDetailsHtml += '<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);"><span style="color:var(--text-muted);font-size:0.85rem;">Email</span><span style="color:var(--text);font-size:0.85rem;">' + user.email + '</span></div>';
        if (user.displayName) _acctDetailsHtml += '<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);"><span style="color:var(--text-muted);font-size:0.85rem;">Name</span><span style="color:var(--text);font-size:0.85rem;">' + user.displayName + '</span></div>';

        // Sign-in provider
        let provider = 'Anonymous';
        if (user.providerData && user.providerData.length > 0) {
            const pid = user.providerData[0].providerId;
            if (pid === 'google.com') provider = 'Google';
            else if (pid === 'twitter.com') provider = 'Twitter/X';
            else if (pid === 'github.com') provider = 'GitHub';
            else if (pid === 'facebook.com') provider = 'Facebook';
            else if (pid === 'password') provider = 'Email';
        }
        _acctDetailsHtml += '<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);"><span style="color:var(--text-muted);font-size:0.85rem;">Sign-in method</span><span style="color:var(--text);font-size:0.85rem;">' + provider + '</span></div>';

        // Account created
        if (currentUser) {
            const created = (typeof bqFormatJoinDate === 'function' ? bqFormatJoinDate(currentUser.created) : '') || (auth && auth.currentUser && auth.currentUser.metadata && auth.currentUser.metadata.creationTime ? bqFormatJoinDate(auth.currentUser.metadata.creationTime) : '');
            if (created) _acctDetailsHtml += '<div style="display:flex;justify-content:space-between;padding:8px 0;"><span style="color:var(--text-muted);font-size:0.85rem;">Member since</span><span style="color:var(--text);font-size:0.85rem;">' + created + '</span></div>';
        }
        _acctDetailsHtml += '</div>';

        _advHtml += _acctDetailsHtml;
        // Display Badge chooser (collapsible)
        if (!isAnon && (typeof window.bqModeAllows !== 'function' || window.bqModeAllows('badges'))) {
            var chosenBadge = (currentUser && currentUser.displayBadge) || '';
            var allEarned = [];
            if (typeof earnedBadges !== 'undefined') {
                if (typeof BADGE_DEFS !== 'undefined') BADGE_DEFS.forEach(function(b) { if (earnedBadges.has(b.id)) allEarned.push({ id: b.id, emoji: b.emoji, name: b.name }); });
            }
            var earnedHidden = JSON.parse(localStorage.getItem('btc_hidden_badges') || '[]');
            if (typeof HIDDEN_BADGES !== 'undefined') HIDDEN_BADGES.forEach(function(b) { if (earnedHidden.indexOf(b.id) !== -1) allEarned.push({ id: b.id, emoji: b.hidden ? (b.revealEmoji || b.emoji) : b.emoji, name: b.hidden ? (b.revealName || b.name) : b.name }); });

            if (allEarned.length > 0) {
                var currentBadgeDisplay = lvl.emoji + ' Rank (default)';
                if (chosenBadge) {
                    var found = allEarned.find(function(b) { return b.id === chosenBadge; });
                    if (found) currentBadgeDisplay = found.emoji + ' ' + found.name;
                }
                var _badgePickerHtml = '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);">' +
                    '<div style="color:var(--text-muted);font-size:0.75rem;margin-bottom:10px;">Choose a badge to show next to your name instead of your rank emoji.</div>' +
                    '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">';
                _badgePickerHtml += '<div onclick="setDisplayBadge(\'\')" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid ' + (!chosenBadge ? 'var(--accent)' : 'var(--border)') + ';background:' + (!chosenBadge ? 'rgba(247,147,26,0.1)' : 'var(--card-bg)') + ';cursor:pointer;margin-bottom:6px;transition:0.2s;"><span style="font-size:1.3rem;">' + lvl.emoji + '</span><div><div style="color:var(--text);font-size:0.85rem;font-weight:600;">' + lvl.name + ' (Default)</div><div style="color:var(--text-faint);font-size:0.7rem;">Your current rank emoji</div></div>' + (!chosenBadge ? '<span style="margin-left:auto;color:var(--accent);font-size:0.8rem;font-weight:700;">✓</span>' : '') + '</div>';
                for (var bi = 0; bi < allEarned.length; bi++) {
                    var b = allEarned[bi];
                    var isChosen = chosenBadge === b.id;
                    _badgePickerHtml += '<div onclick="setDisplayBadge(\'' + b.id + '\')" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid ' + (isChosen ? 'var(--accent)' : 'var(--border)') + ';background:' + (isChosen ? 'rgba(247,147,26,0.1)' : 'var(--card-bg)') + ';cursor:pointer;margin-bottom:6px;transition:0.2s;"><span style="font-size:1.3rem;">' + b.emoji + '</span><div><div style="color:var(--text);font-size:0.85rem;font-weight:600;">' + b.name + '</div></div>' + (isChosen ? '<span style="margin-left:auto;color:var(--accent);font-size:0.8rem;font-weight:700;">✓</span>' : '') + '</div>';
                }
                _badgePickerHtml += '</div></div>';

                _advHtml += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                    '<div onclick="var _bp=document.getElementById(\'badgePickerPanel\');var _arr=document.getElementById(\'badgePickerArrow\');if(_bp){var open=_bp.style.display===\'block\';_bp.style.display=open?\'none\':\'block\';if(_arr)_arr.textContent=open?\'▸\':\'▾\';}" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;-webkit-tap-highlight-color:rgba(247,147,26,0.2);">' +
                    '<div><div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;">🏅 Display Badge</div>' +
                    '<div style="color:var(--text);font-size:0.85rem;margin-top:4px;">' + currentBadgeDisplay + '</div></div>' +
                    '<span id="badgePickerArrow" style="color:var(--text-faint);font-size:1rem;transition:0.2s;">▸</span></div>' +
                    '<div id="badgePickerPanel" style="display:none;">' + _badgePickerHtml + '</div>' +
                    '</div>';
            }
        }

        // Change username
        const currentName = currentUser ? currentUser.username || '' : '';
        _advHtml += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">✏️ Change Username</div>' +
            '<div style="color:var(--text-muted);font-size:0.85rem;margin-bottom:10px;">Current username: <span style="color:var(--accent);font-weight:700;">' + currentName + '</span></div>' +
            ((currentUser && currentUser.usernameFreeRename === true) ? '<div style="color:var(--accent);font-size:0.8rem;margin-bottom:10px;">You have one free username change. It skips the 24 hour wait once.</div>' : '') +
            '<input type="text" id="newUsername" value="" placeholder="Type your new username here..." maxlength="20" style="width:100%;padding:12px 14px;background:var(--input-bg);border:2px solid var(--border);border-radius:10px;color:var(--text);font-size:1rem;font-family:inherit;outline:none;margin-bottom:10px;box-sizing:border-box;" onfocus="this.style.borderColor=\'var(--accent)\'" onblur="this.style.borderColor=\'var(--border)\'">' +
            '<button onclick="changeUsername()" style="width:100%;padding:12px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:inherit;">Save New Username</button>' +
            '<div id="usernameStatus" style="margin-top:8px;font-size:0.85rem;"></div></div>';

        // Artist Profile (inside Advanced Account)
        _advHtml += '<button onclick="showArtistProfileModal()" style="width:100%;padding:14px;background:linear-gradient(135deg,rgba(247,147,26,0.08),rgba(234,88,12,0.04));border:2px solid rgba(247,147,26,0.2);border-radius:12px;color:var(--accent);font-size:0.9rem;cursor:pointer;font-family:inherit;font-weight:700;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:8px;">🎸 Artist Profile</button>';

        // Profile section (OUTSIDE advAcctContent - always visible)
        var bio = currentUser ? currentUser.bio || '' : '';
        // Social links config: key, emoji, label, placeholder, maxlen, type
        var _slDef = [
            { k:'website', e:'🌐', l:'Website', p:'https://yoursite.com', m:100, t:'url' },
            { k:'twitter', e:'X', l:'Twitter/X', p:'@yourusername', m:30 },
            { k:'nostr', e:'🟣', l:'Nostr', p:'npub... or NIP-05', m:80 },
            { k:'instagram', e:'📸', l:'Instagram', p:'@yourusername', m:30 },
            { k:'tiktok', e:'🎵', l:'TikTok', p:'@yourusername', m:30 },
            { k:'github', e:'🐙', l:'GitHub', p:'yourusername', m:40 },
            { k:'contactEmail', e:'📧', l:'Email', p:'you@example.com', m:80, t:'email', note:'public' },
            { k:'lightning', e:'⚡', l:'Lightning', p:'you@walletofsatoshi.com', m:80 }
        ];
        // Build list of filled links and available (empty) links
        var _filledLinks = [], _emptyLinks = [];
        _slDef.forEach(function(s) {
            var val = currentUser ? currentUser[s.k] || '' : '';
            if (s.k === 'lightning' && currentUser) val = currentUser.lightning || currentUser.lightningAddress || '';
            if (val) _filledLinks.push(s);
            else _emptyLinks.push(s);
        });

        // Name tag picker: which earned tag shows next to the name (utils.js).
        if (typeof window._shownTagSettingsHtml === 'function' && currentUser) html += window._shownTagSettingsHtml(currentUser);
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">📝 Public Profile</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:10px;">Visible when someone clicks your name on the leaderboard</div>' +
            '<label style="color:var(--text-muted);font-size:0.8rem;display:block;margin-bottom:4px;">Bio <span id="bioCharCount" style="color:var(--text-faint);">(' + (160 - bio.length) + ' chars left)</span></label>' +
            '<textarea id="profileBio" maxlength="160" rows="2" placeholder="Tell the community about yourself..." style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:16px;font-family:inherit;outline:none;resize:vertical;box-sizing:border-box;margin-bottom:12px;" oninput="document.getElementById(\'bioCharCount\').textContent=\'(\' + (160-this.value.length) + \' chars left)\'">' + escapeHtml(bio) + '</textarea>';

        // Existing links shown as editable chips
        html += '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🔗 Links & Socials</div>';
        html += '<div id="profileLinksArea">';
        _filledLinks.forEach(function(s) {
            var val = currentUser ? currentUser[s.k] || '' : '';
            if (s.k === 'lightning' && currentUser) val = currentUser.lightning || currentUser.lightningAddress || '';
            if (s.k === 'lightning') {
                html += '<div class="pf-link-row" data-key="lightning" style="margin-bottom:12px;background:rgba(255,255,255,0.02);padding:10px;border-radius:12px;border:1px solid var(--border);">' +
                    '<div style="display:flex;align-items:center;gap:12px;">' +
                    '<span style="font-size:1.2rem;width:28px;text-align:center;flex-shrink:0;">' + s.e + '</span>' +
                    '<span id="profileLnReadonly" style="flex:1;color:var(--text);font-size:0.85rem;word-break:break-all;"></span>' +
                    '</div>' +
                    '<p style="margin:8px 0 0;font-size:0.75rem;color:var(--text-muted);line-height:1.45;">' + LN_ADDRESS_LOCKED_NOTICE + '</p>' +
                    '<p style="margin:8px 0 0;font-size:0.75rem;color:var(--text-muted);line-height:1.45;">This is your permanent Lightning Address for withdrawals. If you ever need to change it, contact support at info.603btc@gmail.com.</p>' +
                    '</div>';
                return;
            }
            html += '<div class="pf-link-row" data-key="' + s.k + '" style="display:flex;align-items:center;gap:12px;margin-bottom:12px;background:rgba(255,255,255,0.02);padding:10px;border-radius:12px;border:1px solid var(--border);">' +
                '<span style="font-size:1.2rem;width:28px;text-align:center;flex-shrink:0;">' + s.e + '</span>' +
                '<input type="' + (s.t || 'text') + '" id="profile_' + s.k + '" value="' + escapeHtml(val) + '" placeholder="' + s.p + '" maxlength="' + s.m + '" style="flex:1;padding:8px 10px;background:var(--input-bg,rgba(255,255,255,0.05));border:1px solid var(--border);border-radius:8px;color:var(--text,#e2e8f0);font-size:16px;font-family:inherit;outline:none;box-sizing:border-box;min-width:0;-webkit-appearance:none;">' +
                '<button onclick="document.getElementById(\'profile_' + s.k + '\').value=\'\';this.parentElement.remove();profileLinkRemoved(\'' + s.k + '\')" style="background:rgba(239,68,68,0.1);border:none;color:#ef4444;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;touch-action:manipulation;" title="Remove">✕</button>' +
            '</div>';
        });
        html += '</div>';

        // Add link dropdown - only show if there are empty slots
        if (_emptyLinks.length > 0) {
            html += '<div id="addLinkArea" style="margin-bottom:12px;">' +
                '<button id="addLinkBtn" onclick="document.getElementById(\'addLinkMenu\').style.display=document.getElementById(\'addLinkMenu\').style.display===\'none\'?\'block\':\'none\'" style="display:flex;align-items:center;gap:6px;padding:8px 12px;background:none;border:1px dashed var(--border);border-radius:8px;color:var(--text-muted);font-size:0.85rem;cursor:pointer;font-family:inherit;width:100%;touch-action:manipulation;"><span style="font-size:1rem;">+</span> Add a link</button>' +
                '<div id="addLinkMenu" style="display:none;margin-top:6px;background:var(--bg-side);border:1px solid var(--border);border-radius:10px;overflow:hidden;box-shadow:0 4px 16px rgba(0,0,0,0.3);">';
            _emptyLinks.forEach(function(s) {
                html += '<button onclick="addProfileLink(\'' + s.k + '\',\'' + s.e + '\',\'' + s.l + '\',\'' + s.p + '\',' + s.m + ',\'' + (s.t||'text') + '\')" style="display:flex;align-items:center;gap:10px;width:100%;padding:11px 14px;background:none;border:none;border-bottom:1px solid var(--border);color:var(--text);font-size:0.9rem;cursor:pointer;font-family:inherit;text-align:left;touch-action:manipulation;"><span style="font-size:1.1rem;">' + s.e + '</span> ' + s.l + (s.note ? ' <span style="color:var(--text-faint);font-size:0.7rem;">(' + s.note + ')</span>' : '') + '</button>';
            });
            html += '</div></div>';
        }

        html += '<button onclick="saveProfile()" style="width:100%;padding:10px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;">Save Profile</button>' +
            '<div id="profileStatus" style="margin-top:6px;font-size:0.8rem;"></div>' +
            '</div>';

                // Lightning wallet prompt (only if no Lightning Address set)
        var _hasLn = currentUser && (currentUser.lightning || currentUser.lightningAddress);
        if (!_hasLn || (typeof _withdrawalLnEligible === 'function' && _withdrawalLnEligible())) {
            html += '<button type="button" onclick="openWithdrawalAddress({mode:\'reset\'})" style="width:100%;padding:14px;background:var(--accent);color:#fff;border:none;border-radius:12px;font-size:0.9rem;font-weight:800;cursor:pointer;font-family:inherit;margin-bottom:12px;">Set your withdrawal Lightning Address</button>';
        }
        if (!_hasLn) {
            html += '<div onclick="hideUsernamePrompt();setTimeout(function(){go(\'lightning\')},300)" style="width:100%;padding:16px;background:linear-gradient(135deg,rgba(234,179,8,0.08),rgba(247,147,26,0.04));border:2px solid rgba(247,147,26,0.25);border-radius:14px;cursor:pointer;margin-bottom:12px;display:flex;align-items:center;gap:12px;transition:0.2s;" onmouseover="this.style.borderColor=\'#f7931a\'" onmouseout="this.style.borderColor=\'rgba(247,147,26,0.25)\'">' +
                '<span style="font-size:1.8rem;">⚡</span>' +
                '<div><div style="color:var(--heading);font-weight:700;font-size:0.9rem;">Connect a Lightning Wallet</div>' +
                '<div style="color:var(--text-muted);font-size:0.78rem;line-height:1.4;">Tip other users and receive tips from the community!</div></div>' +
                '<span style="color:var(--accent);font-size:1.1rem;margin-left:auto;">→</span></div>';
        }

        // Peers / Gifts section - collapsible, above Advanced Account
        html += '<button onclick="var p=document.getElementById(\'peersSectionContent\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';var _arrows=this.querySelectorAll(\'span\');if(_arrows.length)_arrows[_arrows.length-1].textContent=p.style.display===\'none\'?\'▼\':\'▲\'" style="width:100%;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:6px;">🧡 Peers / Gifts <span id="peersGiftsBadge"></span> <span>▼</span></button>';
        html += '<div id="peersSectionContent" style="display:none;margin-bottom:12px;">';
        html += '<style>@media(max-width:420px){.peer-action-row .peer-primary,.peer-action-row .peer-more{flex-basis:100%!important;}}'
            + '#peersSectionContent .peer-sent{color:#f97316;}#peersSectionContent .peer-hold{color:#c4b5fd;}#peersSectionContent .peer-remove{color:#fca5a5;}'
            + '[data-theme="light"] #peersSectionContent .peer-sent{color:#c2410c;}'
            + '[data-theme="light"] #peersSectionContent .peer-hold{color:#6d28d9;}'
            + '[data-theme="light"] #peersSectionContent .peer-remove{color:#b91c1c;}</style>';
        html += '<div style="padding:12px 14px;margin-bottom:10px;background:var(--bg-side);border:1px solid rgba(247,147,26,0.45);border-radius:12px;text-align:left;">';
        html += '<div style="font-size:0.84rem;color:var(--text);line-height:1.45;">Peers are people you can send keys to. A key opens a locked cipher with the same label. You can send up to 3 keys to each peer, once a day. If an accepted peer opens a matching cipher with a key you sent, you both get the same prize and you see a reveal of what you won. That counts as one of your 21 cipher opens that day, pays once per cipher, and includes sats only when both accounts are eligible.</div>';
        html += '</div>';
        html += '<div style="padding:12px 14px;margin-bottom:12px;background:var(--bg-side);border:1px solid rgba(124,58,237,0.45);border-radius:12px;text-align:left;">';
        html += '<div style="font-size:0.84rem;color:var(--text);line-height:1.45;">🔒 Locked cipher: you need a key with the same label, such as 3A, to open it. Keys come from daily wheel gifts. Ask a peer to send you a matching key. Ask in Chat whether anyone has the key.</div>';
        html += '<button type="button" onclick="if(typeof window.openGlobalChatForCipher===\'function\')window.openGlobalChatForCipher()" style="margin-top:8px;min-height:40px;padding:8px 12px;background:transparent;border:1px solid var(--link);border-radius:8px;color:var(--link);font-size:0.82rem;font-weight:700;cursor:pointer;font-family:inherit;">Open Global Chat</button>';
        html += '</div>';
        html += '<div id="peersList" style="font-size:0.85rem;color:var(--text-muted);text-align:left;padding:4px 0 8px;">Loading...</div>';
        html += '<div style="margin-top:14px;padding:14px 16px;background:rgba(247,147,26,0.06);border:1px solid rgba(247,147,26,0.2);border-radius:12px;">';
        html += '<div style="font-size:0.7rem;font-weight:800;color:#f7931a;text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">🎡 Daily wheel and gifts</div>';
        html += '<div style="font-size:0.8rem;color:var(--text-muted);line-height:1.55;margin-bottom:8px;">Spin the daily wheel once a day. You earn 2 to 5 gifts. Open each gift right away — gifts are not stored. A gift can hold keys, locked ciphers, orange tickets, XP, a streak shield, a closet item, or a rare Nacho shoutout.</div>';
        html += '<div style="font-size:0.8rem;color:var(--text-muted);line-height:1.55;margin-bottom:8px;">Keys and locked ciphers carry labels such as 3A. A key opens the cipher with the same label. If you get a matching pair, open it right away. You can send up to 3 keys per peer each day, and as many peers as you want.</div>';
        html += '<div style="font-size:0.8rem;color:var(--text-muted);line-height:1.55;margin-bottom:10px;">You can open up to 21 ciphers per day. Most opens pay 50 to 250 XP and 0 to 10 orange tickets. Rare opens pay sats. Wins under 1,000 sats can be claimed with a Lightning invoice or address. Wins of 1,000 sats or more are paid by Phil.</div>';
        html += '<div id="giftsTabContent"></div>';
        html += '<button type="button" onclick="if(typeof window.openKeysAndCiphers===\'function\')window.openKeysAndCiphers()" style="margin-top:8px;width:100%;padding:10px;background:linear-gradient(135deg,#f7931a,#ea580c);border:none;border-radius:10px;color:#fff;font-size:0.85rem;font-weight:800;cursor:pointer;font-family:inherit;">Open keys and ciphers</button>';
        html += '</div>';
        // Partnership levels info
        html += '<div style="margin-top:14px;padding:14px 16px;background:rgba(247,147,26,0.06);border:1px solid rgba(247,147,26,0.2);border-radius:12px;">';
        html += '<div style="font-size:0.7rem;font-weight:800;color:#f7931a;text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">⚡ Partnership Levels</div>';
        html += '<div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:10px;line-height:1.5;">When you open a cipher with a key a peer sent you, the partnership grows. Both of you earn XP at each level.</div>';
        var _pLevels = [
            { emoji: '⬜', name: 'Unconfirmed',        gifts: '0 exchanges',   xp: '—',           desc: 'Just connected.' },
            { emoji: '🟨', name: 'Opening Channel',    gifts: '1 exchange',    xp: '+3,000 XP',   desc: 'First exchange. The channel is opening.' },
            { emoji: '⚡', name: 'Routing Nodes',      gifts: '21 exchanges',  xp: '+21,000 XP',  desc: 'You\'re routing value to each other.' },
            { emoji: '⚙️', name: 'Adjusted Fees',      gifts: '44 exchanges',  xp: '+44,000 XP',  desc: 'You\'ve dialled in the fee rate together.' },
            { emoji: '🔗', name: 'Balanced Liquidity', gifts: '144 exchanges', xp: '+50,000 XP',  desc: 'Inbound and outbound, perfectly balanced.' },
            { emoji: '🟠', name: 'Wumbo Channel',      gifts: '210 exchanges', xp: '+100,000 XP', desc: 'No limits. Big volume. Wumbo mode activated.' },
        ];
        _pLevels.forEach(function(lvl) {
            html += '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.05);">';
            html += '<span style="font-size:1.4rem;flex-shrink:0;">' + lvl.emoji + '</span>';
            html += '<div style="flex:1;min-width:0;">';
            html += '<div style="font-size:0.82rem;font-weight:700;color:var(--heading);">' + lvl.name + ' <span style="font-size:0.7rem;font-weight:500;color:var(--text-faint);">' + lvl.gifts + '</span></div>';
            html += '<div style="font-size:0.72rem;color:var(--text-muted);">' + lvl.desc + '</div>';
            html += '</div>';
            html += '<span style="font-size:0.72rem;font-weight:700;color:#f7931a;flex-shrink:0;">' + lvl.xp + '</span>';
            html += '</div>';
        });
        html += '</div>';
        // Admin mounts stay empty for non-admins. The home shortcut and these
        // panels both require window._isAdminClaim === true (Firebase claim).
        if (window._isAdminClaim === true) {
            html += '<div id="settingsAdminSection" style="margin-top:14px;padding-top:8px;border-top:1px solid var(--border);">';
            html += '<div style="font-size:0.7rem;font-weight:800;color:#f7931a;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">\uD83D\uDEE1\uFE0F Admin</div>';
            html += '<div id="cipherWinsAdmin" style="margin-top:12px;"></div>';
            html += '<div id="factionPrizeAdmin" style="margin-top:12px;"></div>';
            html += '<div id="faucetAbuseAdmin" style="margin-top:12px;"></div>';
            html += '</div>';
        }
        html += '</div>';

        // Advanced Account toggle - content renders BELOW this button
        html += '<button onclick="var p=document.getElementById(\'advAcctContent\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';this.querySelector(\'span\').textContent=p.style.display===\'none\'?\'▼\':\'▲\'" style="width:100%;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:6px;">⚙️ Advanced Account <span>▼</span></button>';

        // Advanced Account content (hidden, appears at bottom when toggled)
        html += '<div id="advAcctContent" style="display:none;">' + _advHtml + '</div>';

function accountEmailCardHtml(user) {
    if (!user || user.isAnonymous) return '';
    var action = accountEmailAction(user);
    var masked = maskEmailAddress(user.email || '');
    var verified = user.emailVerified ? 'Verified' : 'Not verified';
    var provider = oauthOwnsEmail(user) ? 'Linked sign-in' : (user.email ? 'Email sign-in' : 'No email yet');
    var html = '<div id="accountEmailCard" style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;text-align:left;">';
    html += '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Email</div>';
    html += '<div style="color:var(--heading);font-weight:700;font-size:0.95rem;">' + (masked ? accountLinkEscape(masked) : 'No email on this account') + '</div>';
    html += '<div style="color:var(--text-muted);font-size:0.8rem;margin-top:4px;">' + accountLinkEscape(provider) + (user.email ? ' · ' + verified : '') + '</div>';
    if (action === 'provider') {
        html += '<div style="color:var(--text-muted);font-size:0.8rem;margin-top:8px;line-height:1.45;">That email belongs to your linked sign-in. Manage it under Sign-in methods.</div>';
    } else if (action === 'add') {
        html += '<button type="button" onclick="showChangeEmailModal()" style="margin-top:10px;padding:10px 14px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;">Add email</button>';
    } else if (action === 'change') {
        html += '<button type="button" onclick="showChangeEmailModal()" style="margin-top:10px;padding:10px 14px;background:var(--card-bg);color:var(--text);border:1px solid var(--border);border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;">Change email</button>';
    }
    html += '</div>';
    return html;
}

function accountDeleteRowHtml(user) {
    var html = '<div id="deleteAccountRow" style="background:rgba(239,68,68,0.05);border:1px solid rgba(239,68,68,0.35);border-radius:12px;padding:16px;margin-bottom:16px;text-align:left;">';
    if (!user || user.isAnonymous) {
        html += '<div style="font-size:0.75rem;color:#ef4444;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;font-weight:800;">Guest data</div>';
        html += '<div style="color:var(--text-muted);font-size:0.85rem;margin-bottom:12px;line-height:1.5;">Clear this guest session and the progress stored on it.</div>';
        html += '<button type="button" onclick="showDeleteAccountConfirm()" style="width:100%;padding:12px;background:none;border:2px solid #ef4444;border-radius:10px;color:#ef4444;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;">Clear guest data</button>';
    } else {
        html += '<div style="font-size:0.75rem;color:#ef4444;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;font-weight:800;">Delete account</div>';
        html += '<div style="color:var(--text-muted);font-size:0.85rem;margin-bottom:12px;line-height:1.5;">Delete this account after you confirm your username. Sats still on the account are forfeited. There is no waiting period.</div>';
        html += '<button type="button" id="accountDeleteButton" onclick="showDeleteAccountConfirm()" style="width:100%;padding:12px;background:none;border:2px solid #ef4444;border-radius:10px;color:#ef4444;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;">Delete account</button>';
    }
    html += '</div>';
    return html;
}

        html += accountEmailCardHtml(user);

        html += renderSignInMethodsCard(user, (typeof currentUser !== 'undefined') ? currentUser : null);

        html += accountDeleteRowHtml(user);

        html += '<button onclick="signOutUser()" style="width:100%;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:#ef4444;font-size:0.9rem;cursor:pointer;font-family:inherit;font-weight:600;">Sign Out</button>';

    } else if (settingsTab === '_artist_removed') {
        // Artist Profile
        var ap = currentUser ? (currentUser.artistProfile || {}) : {};
        var hasUploads = false;
        // Check if user has uploaded tracks
        if (typeof db !== 'undefined' && auth && auth.currentUser) {
            var _artistUid = auth.currentUser.uid;
        }

        html += '<div style="text-align:center;margin-bottom:20px;">' +
            '<div style="font-size:2.5rem;margin-bottom:8px;">🎸</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.2rem;">Artist Profile</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;">Set up your artist presence on Bitcoin Beats</div>' +
        '</div>';

        // Artist / Stage Name
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:12px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🎤 Stage Name</div>' +
            '<input type="text" id="artistStageName" maxlength="40" placeholder="Your artist or stage name" value="' + escapeHtml(ap.stageName || '') + '" style="width:100%;padding:10px 14px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-family:inherit;box-sizing:border-box;">' +
            '<div style="font-size:0.7rem;color:var(--text-faint);margin-top:4px;">Shows on your tracks and artist page. Leave blank to use your username.</div>' +
        '</div>';

        // Artist Bio
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:12px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">📝 Artist Bio</div>' +
            '<textarea id="artistBio" maxlength="500" rows="4" placeholder="Tell listeners about your music, influences, and style..." style="width:100%;padding:10px 14px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.85rem;font-family:inherit;box-sizing:border-box;resize:vertical;">' + escapeHtml(ap.bio || '') + '</textarea>' +
            '<div style="font-size:0.7rem;color:var(--text-faint);margin-top:4px;">Music-specific bio. Your general bio is in Account tab.</div>' +
        '</div>';

        // Genres
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:12px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🎵 Genres</div>' +
            '<input type="text" id="artistGenres" maxlength="100" placeholder="e.g. hip-hop, lo-fi, bitcoin anthems" value="' + escapeHtml(ap.genres || '') + '" style="width:100%;padding:10px 14px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-family:inherit;box-sizing:border-box;">' +
            '<div style="font-size:0.7rem;color:var(--text-faint);margin-top:4px;">Comma-separated. Shows as tags on your artist page.</div>' +
        '</div>';

        // Music Links
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:12px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🔗 Music Links</div>' +
            '<div style="display:flex;flex-direction:column;gap:8px;">' +
                '<div style="display:flex;align-items:center;gap:8px;"><span style="width:20px;text-align:center;">🌊</span><input type="url" id="artistLinkWavlake" placeholder="Wavlake URL" value="' + escapeHtml(ap.wavlake || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;font-family:inherit;box-sizing:border-box;"></div>' +
                '<div style="display:flex;align-items:center;gap:8px;"><span style="width:20px;text-align:center;">🟢</span><input type="url" id="artistLinkSpotify" placeholder="Spotify URL" value="' + escapeHtml(ap.spotify || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;font-family:inherit;box-sizing:border-box;"></div>' +
                '<div style="display:flex;align-items:center;gap:8px;"><span style="width:20px;text-align:center;">🎵</span><input type="url" id="artistLinkSoundcloud" placeholder="SoundCloud URL" value="' + escapeHtml(ap.soundcloud || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;font-family:inherit;box-sizing:border-box;"></div>' +
                '<div style="display:flex;align-items:center;gap:8px;"><span style="width:20px;text-align:center;">📺</span><input type="url" id="artistLinkYoutube" placeholder="YouTube URL" value="' + escapeHtml(ap.youtube || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;font-family:inherit;box-sizing:border-box;"></div>' +
                '<div style="display:flex;align-items:center;gap:8px;"><span style="width:20px;text-align:center;">🔗</span><input type="url" id="artistLinkOther" placeholder="Other link (Bandcamp, website, etc.)" value="' + escapeHtml(ap.otherLink || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;font-family:inherit;box-sizing:border-box;"></div>' +
            '</div>' +
        '</div>';

        // Lightning tip reminder
        html += '<div style="background:rgba(234,179,8,0.06);border:1px solid rgba(234,179,8,0.2);border-radius:12px;padding:14px;margin-bottom:16px;">' +
            '<div style="display:flex;align-items:center;gap:8px;">' +
                '<span style="font-size:1.2rem;">⚡</span>' +
                '<div style="flex:1;">' +
                    '<div style="color:#eab308;font-weight:700;font-size:0.85rem;">Lightning Tips</div>' +
                    '<div style="color:var(--text-muted);font-size:0.78rem;margin-top:2px;">' +
                        (currentUser && (currentUser.lightningAddress || currentUser.lightning)
                            ? '✅ Lightning Address set: <strong>' + escapeHtml(currentUser.lightningAddress || currentUser.lightning) + '</strong>'
                            : '⚠️ No Lightning Address set. Go to <strong>Account</strong> tab or set up in <strong>⚡ Wallet</strong> to receive tips!') +
                    '</div>' +
                '</div>' +
            '</div>' +
        '</div>';

        // Save button
        html += '<button onclick="saveArtistProfile()" id="artistSaveBtn" style="width:100%;padding:14px;background:var(--accent);color:#fff;border:none;border-radius:12px;font-size:1rem;font-weight:700;cursor:pointer;font-family:inherit;box-shadow:0 4px 15px rgba(247,147,26,0.3);margin-bottom:12px;">💾 Save Artist Profile</button>';

        // View artist page button
        html += '<button onclick="hideUsernamePrompt();if(typeof beatsShowArtistPage===\'function\')beatsShowArtistPage(\'' + (auth && auth.currentUser ? auth.currentUser.uid : '') + '\')" style="width:100%;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.85rem;cursor:pointer;font-family:inherit;">👀 Preview My Artist Page</button>';

    } else if (settingsTab === 'scholar') {
        // Scholar - Quests, Certifications, Flashcards
        html += '<div style="margin-bottom:20px;text-align:center;">' +
            '<div style="font-size:2.5rem;margin-bottom:8px;">🎓</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.3rem;">Bitcoin Scholar</div>' +
            '<p style="color:var(--text-muted);font-size:0.85rem;margin-bottom:20px;">Master Bitcoin through quests, certifications, and flashcards.</p>' +
            '</div>';

        // Start a Quest
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:16px;padding:20px;margin-bottom:16px;text-align:center;">' +
            '<div style="font-size:1.8rem;margin-bottom:8px;">⚡</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.1rem;margin-bottom:8px;">Channel Quests</div>' +
            '<p style="color:var(--text-muted);font-size:0.8rem;margin-bottom:15px;line-height:1.4;">Test your knowledge on any Bitcoin topic with guided quiz questions.</p>' +
            '<button onclick="hideUsernamePrompt(); startQuestManual();" style="width:100%;padding:12px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-weight:800;font-size:0.9rem;cursor:pointer;">⚡ Start a Quest</button>' +
            '</div>';

        // Scholar Certification - Properties. Pass flags are server-owned.
        var propPassed = !!(currentUser && currentUser.certPassed_prop === true);
        html += '<div style="background:linear-gradient(135deg, rgba(247,147,26,0.1), rgba(247,147,26,0.02));border:1px solid '+(propPassed ? '#22c55e' : 'var(--accent)')+';border-radius:16px;padding:20px;margin-bottom:16px;text-align:center;">' +
            '<div style="font-size:1.8rem;margin-bottom:8px;">'+(propPassed ? '✅' : '📜')+'</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.1rem;margin-bottom:8px;">Bitcoin Scholar Certification</div>' +
            '<p style="color:var(--text-muted);font-size:0.8rem;margin-bottom:8px;line-height:1.4;">25 questions on the <strong>economic properties</strong> and scarcity of Bitcoin. 80% to pass. One attempt per day.</p>' +
            '<p style="color:#22c55e;font-size:0.8rem;font-weight:800;margin-bottom:15px;">+2,100 XP, not limited by the daily cap</p>' +
            '<button onclick="hideUsernamePrompt(); if(window.openCertification){openCertification(\'properties\');}else if(typeof startScholarQuest===\'function\'){startScholarQuest(\'properties\');}" style="width:100%;padding:12px;background:'+(propPassed ? '#22c55e' : 'var(--accent)')+';color:#ffffff;border:none;border-radius:10px;font-weight:800;font-size:0.9rem;cursor:pointer;">'+(propPassed ? '✅ View Certificate' : '🎓 Start Scholar Exam')+'</button>' +
            '</div>';

        // Scholar Certification - Technical
        var techPassed = !!(currentUser && currentUser.certPassed_tech === true);
        html += '<div style="background:linear-gradient(135deg, rgba(59,130,246,0.15), rgba(59,130,246,0.02));border:1px solid '+(techPassed ? '#22c55e' : '#3b82f6')+';border-radius:16px;padding:20px;margin-bottom:16px;text-align:center;">' +
            '<div style="font-size:1.8rem;margin-bottom:8px;">'+(techPassed ? '✅' : '🛠️')+'</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.1rem;margin-bottom:8px;">Bitcoin Protocol Expert</div>' +
            '<p style="color:var(--text-muted);font-size:0.8rem;margin-bottom:8px;line-height:1.4;">25 questions on <strong>highly technical</strong> topics: BIPs, Script, SegWit, Taproot, and Networking.</p>' +
            '<p style="color:#22c55e;font-size:0.8rem;font-weight:800;margin-bottom:15px;">+2,100 XP, not limited by the daily cap</p>' +
            '<button onclick="hideUsernamePrompt(); if(window.openCertification){openCertification(\'technical\');}else if(typeof startScholarQuest===\'function\'){startScholarQuest(\'technical\');}" style="width:100%;padding:12px;background:'+(techPassed ? '#22c55e' : '#3b82f6')+';color:#ffffff;border:none;border-radius:10px;font-weight:800;font-size:0.9rem;cursor:pointer;">'+(techPassed ? '✅ View Certificate' : '🛠️ Start Technical Exam')+'</button>' +
            '</div>';

        // Flashcards (collapsible)
        html += '<div style="margin-bottom:16px;text-align:center;">' +
            '<button onclick="var p=document.getElementById(\'flashcardsPanel\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';this.querySelector(\'span\').textContent=p.style.display===\'none\'?\'▼\':\'▲\'" style="width:100%;padding:14px;background:var(--card-bg);border:1px solid var(--border);border-radius:16px;color:var(--text);font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;display:flex;align-items:center;justify-content:center;gap:8px;">📚 Study Flashcards <span>▼</span></button>' +
            '<div id="flashcardsPanel" style="display:none;margin-top:12px;padding:16px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;">' +
            '<p style="color:var(--text-muted);font-size:0.8rem;margin-bottom:12px;">Prepare for quests and exams with interactive flashcards.</p>' +
            '<div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:center;">';
        var flashTopics = [
            {name:'Bitcoin Basics', emoji:'₿'}, {name:'Security & Storage', emoji:'🔑'}, {name:'Lightning Network', emoji:'⚡'},
            {name:'Mining & Energy', emoji:'⛏️'}, {name:'Economics & Money', emoji:'💰'}, {name:'History & Culture', emoji:'📜'},
            {name:'Privacy & Sovereignty', emoji:'🕵️'}, {name:'Nodes & P2P', emoji:'📡'}, {name:'Wallets & Tools', emoji:'💼'},
            {name:'Common Myths', emoji:'🚫'}, {name:'Austrian Economics', emoji:'🇦🇹'}, {name:'Cypherpunk History', emoji:'🔐'},
            {name:'Bitcoin Governance', emoji:'🏛️'}, {name:'Satoshi Nakamoto', emoji:'🦸'}, {name:'Global Impact', emoji:'🌍'},
            {name:'El Salvador & Adoption', emoji:'🇸🇻'}, {name:'Technical Deep Dives', emoji:'🔬'}
        ];
        flashTopics.forEach(function(t) {
            html += '<button onclick="hideUsernamePrompt();startFlashcards(\'' + t.name.replace(/[\\'"]/g, "") + '\')" style="padding:6px 10px;background:var(--bg-side);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.75rem;cursor:pointer;font-family:inherit;transition:0.2s;" onmouseover="this.style.borderColor=\'var(--accent)\'" onmouseout="this.style.borderColor=\'var(--border)\'">' + t.emoji + ' ' + t.name + '</button>';
        });
        html += '</div></div></div>';

        // The Signal section (collapsible, moved from its own tab)
        html += '<button onclick="var p=document.getElementById(\'signalPanel\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';this.querySelector(\'span\').textContent=p.style.display===\'none\'?\'▼\':\'▲\';if(p.style.display!==\'none\')loadSignalContent()" style="width:100%;padding:14px;background:var(--card-bg);border:1px solid var(--border);border-radius:16px;color:var(--text);font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;display:flex;align-items:center;justify-content:center;gap:8px;margin-bottom:16px;">📡 The Weekly Signal <span>▼</span></button>';
        html += '<div id="signalPanel" style="display:none;">';

        // Ticker toggle
        var _sigTickerPref = localStorage.getItem('btc_ticker_enabled'); var _sigTickerOn = _sigTickerPref === null ? (typeof isMobile === 'function' ? !isMobile() : window.innerWidth > 900) : _sigTickerPref === 'true';
        html += '<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;margin-bottom:16px;">' +
            '<div style="display:flex;align-items:center;gap:8px;"><span style="font-size:1rem;">📊</span><span style="color:var(--text);font-size:0.85rem;font-weight:600;">Live Ticker on Home</span></div>' +
            '<button onclick="localStorage.setItem(\'btc_ticker_enabled\',localStorage.getItem(\'btc_ticker_enabled\')===\'true\'?\'false\':\'true\');showSettingsPage(\'scholar\');" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (_sigTickerOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (_sigTickerOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (_sigTickerOn ? 'ON' : 'OFF') + '</button></div>';

        // Signal headlines container
        html += '<div id="signalLiveNews" style="overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;margin-bottom:16px;"><div style="display:flex;gap:12px;padding:4px 0;min-width:min-content;"></div></div>';
        html += '<style>#signalLiveNews::-webkit-scrollbar{display:none;}</style>';

        // Featured deep dives
        var signalPosts = [
            { date: 'Feb 26, 2026', title: 'Why Proof of Stake is just Fiat 2.0', snippet: 'Most cryptos claim to be better than Bitcoin because they use less energy. But energy IS the point.', channel: 'pow-vs-pos' },
            { date: 'Feb 19, 2026', title: 'The Great Definancialization', snippet: 'Why we don\'t need thousands of stocks if we have one form of hard money.', channel: 'problems-of-money' },
            { date: 'Feb 12, 2026', title: 'The 21 Million Cap is Inviolate', snippet: 'Even if every miner wanted to change the supply, they couldn\'t.', channel: 'scarce' }
        ];
        signalPosts.forEach(function(n) {
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:10px;text-align:left;">' +
                '<div style="font-size:0.65rem;color:var(--accent);font-weight:800;margin-bottom:4px;">' + n.date.toUpperCase() + '</div>' +
                '<div style="color:var(--heading);font-weight:700;font-size:0.9rem;margin-bottom:4px;">' + n.title + '</div>' +
                '<div style="color:var(--text-muted);font-size:0.78rem;line-height:1.4;margin-bottom:8px;">' + n.snippet + '</div>' +
                '<button onclick="hideUsernamePrompt();go(\'' + n.channel + '\')" style="padding:6px 14px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">📖 Read →</button></div>';
        });

        // Subscribe
        var isOptedIn = (currentUser && currentUser.newsletterOptIn);
        if (!isOptedIn) {
            html += '<div style="padding:16px;background:var(--accent-bg);border-radius:12px;text-align:center;border:1px dashed var(--accent);">' +
                '<div style="color:var(--heading);font-weight:700;font-size:0.85rem;margin-bottom:8px;">📧 Get The Signal via Email</div>' +
                '<button onclick="if(typeof optInNewsletter===\'function\')optInNewsletter();showSettingsPage(\'scholar\')" style="padding:8px 18px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;font-size:0.8rem;">Subscribe</button></div>';
        } else {
            html += '<div style="text-align:center;padding:12px;color:#22c55e;font-size:0.8rem;">✅ Subscribed to The Signal!</div>';
        }
        html += '</div>'; // close signalPanel

    } else if (settingsTab === 'signal') {
        // The Weekly Signal - Newsletter
        html += '<div style="margin-bottom:20px;text-align:center;">' +
            '<div style="font-size:2.5rem;margin-bottom:8px;">📡</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.3rem;">The Weekly Signal</div>' +
            '<p style="color:var(--text-muted);font-size:0.85rem;">Curated Bitcoin insights and site updates.</p>' +
            '</div>';

        // Ticker toggle (also in Prefs)
        var _sigTickerPref = localStorage.getItem('btc_ticker_enabled'); var _sigTickerOn = _sigTickerPref === null ? (typeof isMobile === 'function' ? !isMobile() : window.innerWidth > 900) : _sigTickerPref === 'true';
        html += '<div style="display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;margin-bottom:16px;">' +
            '<div style="display:flex;align-items:center;gap:8px;"><span style="font-size:1rem;">📊</span><span style="color:var(--text);font-size:0.85rem;font-weight:600;">Live Ticker on Home</span></div>' +
            '<button onclick="localStorage.setItem(\'btc_ticker_enabled\',localStorage.getItem(\'btc_ticker_enabled\')===\'true\'?\'false\':\'true\');showSettingsPage(\'signal\');" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (_sigTickerOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (_sigTickerOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (_sigTickerOn ? 'ON' : 'OFF') + '</button></div>';

        // Curated editorial + live news from ticker
        var signalPosts = [
            { date: 'Feb 26, 2026', title: 'Why Proof of Stake is just Fiat 2.0', snippet: 'Most cryptos claim to be better than Bitcoin because they use less energy. But Gigi explains why energy IS the point - PoW converts real-world resources into unforgeable security.', channel: 'pow-vs-pos' },
            { date: 'Feb 19, 2026', title: 'The Great Definancialization', snippet: 'Parker Lewis breaks down why we don\'t need thousands of stocks, bonds, and derivatives if we have one form of hard money that can\'t be debased.', channel: 'problems-of-money' },
            { date: 'Feb 12, 2026', title: 'The 21 Million Cap is Inviolate', snippet: 'Why even if every miner in the world wanted to change the supply, they couldn\'t. The users run the rules.', channel: 'scarce' },
            { date: 'Feb 5, 2026', title: 'Not Your Keys, Not Your Coins', snippet: 'After another exchange collapse, the importance of self-custody has never been clearer. Here\'s how to take control.', channel: 'self-custody' },
            { date: 'Jan 29, 2026', title: 'The Halving: Scarcity You Can Verify', snippet: 'Every 210,000 blocks, the supply issuance gets cut in half. No vote. No committee. Just code.', channel: 'difficulty-adjustment' }
        ];

        // Live Signal headlines from ticker (newsletter-data.json)
        html += '<div style="font-size:0.7rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;font-weight:700;">📡 Live Signals</div>';
        html += '<div style="position:relative;margin-bottom:20px;">' +
            '<button id="signalArrowL" onclick="var s=document.getElementById(\'signalLiveNews\');if(s)s.scrollBy({left:-280,behavior:\'smooth\'})" style="display:none;position:absolute;left:-6px;top:50%;transform:translateY(-50%);z-index:2;background:var(--card-bg);border:1px solid var(--border);border-radius:50%;width:32px;height:32px;color:var(--text);font-size:1rem;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.3);align-items:center;justify-content:center;">‹</button>' +
            '<div id="signalLiveNews" style="overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;"><div style="display:flex;gap:12px;padding:4px 0;min-width:min-content;"></div></div>' +
            '<button id="signalArrowR" onclick="var s=document.getElementById(\'signalLiveNews\');if(s)s.scrollBy({left:280,behavior:\'smooth\'})" style="display:none;position:absolute;right:-6px;top:50%;transform:translateY(-50%);z-index:2;background:var(--card-bg);border:1px solid var(--border);border-radius:50%;width:32px;height:32px;color:var(--text);font-size:1rem;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,0.3);align-items:center;justify-content:center;">›</button>' +
        '</div>';
        html += '<style>#signalLiveNews::-webkit-scrollbar{display:none;}</style>';

        html += '<div style="font-size:0.7rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;margin-top:16px;font-weight:700;">📚 Featured Deep Dives</div>';

        signalPosts.forEach(function(n) {
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:16px;padding:16px;margin-bottom:12px;text-align:left;">' +
                '<div style="font-size:0.7rem;color:var(--accent);font-weight:800;margin-bottom:4px;">' + n.date.toUpperCase() + '</div>' +
                '<div style="color:var(--heading);font-weight:700;font-size:1rem;margin-bottom:6px;">' + n.title + '</div>' +
                '<div style="color:var(--text-muted);font-size:0.85rem;line-height:1.5;margin-bottom:10px;">' + n.snippet + '</div>' +
                '<button onclick="hideUsernamePrompt();go(\'' + n.channel + '\')" style="padding:8px 16px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.8rem;font-weight:700;cursor:pointer;font-family:inherit;">📖 Read in Archive →</button>' +
                '</div>';
        });

        // Fetch Signal headlines from curated ticker data
        setTimeout(function() {
            var container = document.getElementById('signalLiveNews');
            if (!container) return;

            fetch('newsletter-data.json?v=' + Date.now()).then(function(r) { return r.json(); }).then(function(data) {
                if (!data || !data.news || data.news.length === 0) {
                    container.innerHTML = '<div style="color:var(--text-faint);font-size:0.8rem;">No signals available</div>';
                    return;
                }
                var inner = container.querySelector('div') || container;
                var cardsHtml = '';
                data.news.slice(0, 3).forEach(function(n, i) {
                    var title = escapeHtml(n.title || '');
                    var snippet = escapeHtml(n.snippet || '');
                    var link = (typeof n.link === 'string' && /^https:\/\/[^\s'"<>\\`]+$/.test(n.link)) ? n.link : '';
                    cardsHtml += '<div style="min-width:260px;max-width:300px;flex-shrink:0;background:var(--card-bg);border:1px solid var(--border);border-radius:16px;padding:16px;text-align:left;cursor:pointer;transition:0.2s;" ' +
                        (link ? 'data-href="' + escapeHtml(link) + '" onclick="window.open(this.getAttribute(\'data-href\'),\'_blank\',\'noopener,noreferrer\')"' : '') +
                        ' onmouseover="this.style.borderColor=\'var(--accent)\'" onmouseout="this.style.borderColor=\'var(--border)\'">' +
                        '<div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">' +
                            '<span style="background:var(--accent);color:#fff;font-size:0.6rem;font-weight:900;padding:2px 8px;border-radius:10px;">SIGNAL #' + (i + 1) + '</span>' +
                            '<span style="font-size:0.65rem;color:var(--text-faint);">' + (n.date || '').toUpperCase() + '</span>' +
                        '</div>' +
                        '<div style="color:var(--heading);font-weight:700;font-size:0.9rem;line-height:1.4;margin-bottom:6px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;">' + title + '</div>' +
                        (snippet ? '<div style="color:var(--text-muted);font-size:0.75rem;margin-bottom:8px;">' + snippet + '</div>' : '') +
                        (link ? '<div style="color:var(--accent);font-size:0.75rem;font-weight:700;">Read full article →</div>' : '') +
                    '</div>';
                });
                inner.innerHTML = cardsHtml;

                // Show arrow buttons on desktop if content overflows
                var updateSignalArrows = function() {
                    var lBtn = document.getElementById('signalArrowL');
                    var rBtn = document.getElementById('signalArrowR');
                    if (!lBtn || !rBtn) return;
                    var canScroll = container.scrollWidth > container.clientWidth + 10;
                    if (canScroll) {
                        lBtn.style.display = container.scrollLeft > 10 ? 'flex' : 'none';
                        rBtn.style.display = container.scrollLeft + container.clientWidth < container.scrollWidth - 10 ? 'flex' : 'none';
                    } else {
                        lBtn.style.display = 'none';
                        rBtn.style.display = 'none';
                    }
                };
                container.addEventListener('scroll', updateSignalArrows);
                setTimeout(updateSignalArrows, 200);
            }).catch(function() {
                container.innerHTML = '<div style="color:var(--text-faint);font-size:0.8rem;">Could not load signals</div>';
            });
        }, 100);

        var isOptedIn = (currentUser && currentUser.newsletterOptIn);
        if (!isOptedIn) {
            html += '<div style="padding:20px;background:var(--accent-bg,rgba(247,147,26,0.05));border-radius:16px;text-align:center;margin-top:16px;border:1px dashed var(--accent);">' +
                '<div style="font-size:1.5rem;margin-bottom:8px;">📧</div>' +
                '<div style="color:var(--heading);font-weight:700;font-size:0.9rem;margin-bottom:4px;">Get The Signal via Email</div>' +
                '<p style="color:var(--text-muted);font-size:0.8rem;margin-bottom:12px;">Weekly curated Bitcoin insights. No spam, pure signal.</p>' +
                '<button onclick="if(typeof optInNewsletter===\'function\')optInNewsletter();showSettingsPage(\'signal\')" style="padding:10px 20px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;">Subscribe to The Signal</button>' +
                '</div>';
        } else {
            html += '<div style="text-align:center;padding:16px;color:#22c55e;font-size:0.85rem;">✅ You\'re subscribed to The Signal!</div>';
        }

    } else if (settingsTab === 'tickets') {
        // Orange Tickets & Referral Program
        const isAnon = !user || user.isAnonymous;
        if (isAnon) {
            html += '<div style="text-align:center;padding:40px 20px;">' +
                '<div style="font-size:3rem;margin-bottom:12px;"><svg viewBox="0 0 24 24" style="width:1em;height:1em;vertical-align:-0.15em;display:inline-block"><path fill="#f7931a" d="M22 10V6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v4c1.1 0 2 .9 2 2s-.9 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2s.9-2 2-2z"/></svg></div>' +
                '<div style="color:var(--heading);font-weight:700;font-size:1.2rem;margin-bottom:8px;">Orange Tickets</div>' +
                '<div style="color:var(--text-muted);font-size:0.9rem;margin-bottom:20px;">Sign in with Google, Twitter, or GitHub to start earning Orange Tickets and get your referral link!</div>' +
                '</div>';
        } else {
            html += typeof renderTicketsSection === 'function' ? renderTicketsSection() : '';
            html += typeof renderReferralSection === 'function' ? renderReferralSection() : '';

            // How it works
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">How to Earn Tickets</div>' +
                '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.8;">' +
                '<strong style="color:var(--text);">📅 Daily Login:</strong> +1 ticket/day just for visiting.<br>' +
                '<strong style="color:var(--text);">🎡 Daily Spin:</strong> Spin the wheel for 1-5+ tickets!<br>' +
                '<strong style="color:var(--text);">🎯 Daily Trifecta:</strong> Complete quiz + trivia + poll = +1 ticket/day.<br>' +
                '<strong style="color:var(--text);">🦌 Nacho Chat:</strong> Send Nacho a message = +1 ticket/day.<br>' +
                '<strong style="color:var(--text);">💬 Global Chat:</strong> First message of the day = +2 tickets.<br>' +
                '<strong style="color:var(--text);">📺 Timechain TV:</strong> Watch 10 min = +1 ticket (stacks!).<br>' +
                '<strong style="color:var(--text);">⚔️ PvP Win:</strong> Win a knowledge duel = +1 ticket.<br>' +
                '<strong style="color:var(--text);">🔱 Raid Boss:</strong> Deal damage = +1 ticket/hit (max 50/day).<br>' +
                '<strong style="color:var(--text);">🗣️ PlebTalk:</strong> Post in the forum = +1 ticket/day.<br>' +
                '<strong style="color:var(--text);">🛒 Lightning Mart:</strong> Post a listing = +1 ticket/day.<br>' +
                '<strong style="color:var(--text);">🤝 IRL Sync:</strong> Host a meetup event = +1 ticket.<br>' +
                '<strong style="color:var(--text);">🚶 Proof of Walk:</strong> Connect Strava = +5 tickets (one-time).<br>' +
                '<strong style="color:var(--text);">🎵 Beat Upload:</strong> Upload a track = +10 tickets.<br>' +
                '<strong style="color:var(--text);">🎧 DJ Set:</strong> Start a DJ set = +5 tickets/set.<br>' +
                '<strong style="color:var(--text);">📚 Scholar:</strong> Complete a flashcard deck = +5 tickets.<br>' +
                '<strong style="color:var(--text);">❤️ Donate XP:</strong> Donate 1,000+ XP = +1 ticket/day.<br>' +
                '<strong style="color:var(--text);">👥 Referrals:</strong> Earn <strong style="color:var(--accent);">50 tickets</strong> per friend who reaches ' + referralPointsLabel() + ' points (Scholar exam points don\'t count).<br>' +
                '<strong style="color:var(--text);">⭐ Bonus:</strong> Each ticket also earns +5 XP.<br>' +
                '<strong style="color:#eab308;">🏆 Giveaways:</strong> More tickets = higher chance of winning sats!' +
                '</div></div>';
        }

        // Load referral stats asynchronously
        if (!isAnon && typeof loadReferralStatsUI === 'function') {
            setTimeout(loadReferralStatsUI, 100);
        }

    } else if (settingsTab === 'sats') {
        // ===== SATS FAUCET TAB =====
        var _satsSubTab = window._satsSubTab || 'claim'; // 'claim' | 'donate'
        var isAnon = user.isAnonymous;
        var userPts = currentUser ? currentUser.points || 0 : 0;
        var pointsClaimed = currentUser ? currentUser.pointsClaimed || 0 : 0;
        var pointsDonated = currentUser ? currentUser.pointsDonated || 0 : 0;
        var pointsExchanged = currentUser ? currentUser.pointsExchanged || 0 : 0;
        var unclaimableXp = currentUser ? Math.max(0, Number(currentUser.unclaimableXp) || 0) : 0;
        // Claimed, donated, exchanged, and unverified XP all reduce the redeemable pool
        var availableForClaim = userPts - pointsClaimed - pointsDonated - pointsExchanged - unclaimableXp;
        var _claimMath = (typeof window.claimableSats === 'function') ? window.claimableSats(currentUser || {}) : null;
        var satsWithdrawn = _claimMath ? _claimMath.withdrawn : (currentUser ? currentUser.satsWithdrawn || 0 : 0);
        var satsBalance = _claimMath ? _claimMath.balance : Math.floor(Math.max(0, availableForClaim) / 10); // 10 pts = 1 sat
        var _satCap = _claimMath ? _claimMath.cap : lifetimeSatCap();
        var lifetimeLeft = _claimMath ? _claimMath.lifetimeLeft : Math.max(0, _satCap - satsWithdrawn);
        var claimable = Math.min(satsBalance, 200, lifetimeLeft);
        var lastClaim = currentUser ? currentUser.lastSatsClaim || null : null;
        var canClaimTime = lastClaim ? new Date(lastClaim.seconds ? lastClaim.seconds * 1000 : lastClaim).getTime() + (24 * 60 * 60 * 1000) : 0;
        var now = Date.now();
        var onCooldown = lastClaim && now < canClaimTime;
        var cooldownStr = '';
        if (onCooldown) {
            var diff = canClaimTime - now;
            var hrs = Math.floor(diff / 3600000);
            var mins = Math.floor((diff % 3600000) / 60000);
            cooldownStr = hrs + 'h ' + mins + 'm';
        }
        // Prefer the server-tracked arrayUnion-only field (visitedChannelsList); fall back
        // to the legacy readChannels array for users who haven't been migrated yet.
        // Also fall back to the localStorage list if the user doc hasn't loaded yet.
        var channelsRead = 0;
        if (currentUser) {
            if (Array.isArray(currentUser.visitedChannelsList)) channelsRead = currentUser.visitedChannelsList.length;
            else if (Array.isArray(currentUser.readChannels)) channelsRead = currentUser.readChannels.length;
            else if (currentUser.readChannels && typeof currentUser.readChannels === 'object') channelsRead = Object.keys(currentUser.readChannels).length;
        }
        // If we still have 0 but localStorage has a non-empty list, use that as a
        // last resort (covers the narrow window where the user doc hasn't synced yet).
        if (channelsRead === 0) {
            try {
                var _localList = JSON.parse(localStorage.getItem('btc_visited_channels') || '[]');
                if (Array.isArray(_localList) && _localList.length > channelsRead) channelsRead = _localList.length;
            } catch(e) {}
        }
        var acctCreated = user.metadata && user.metadata.creationTime ? new Date(user.metadata.creationTime) : null;
        var acctAgeDays = acctCreated ? Math.floor((now - acctCreated.getTime()) / 86400000) : 0;
        var hasEmail = user.email && user.emailVerified;
        // Auth creation time only. Same instant as functions/src/claimReqs.js
        // CLAIM_REQS_START_ISO (set to the #126 ship time; far future = everyone exempt).
        var CLAIM_REQS_START_ISO = '2026-11-05T03:52:31.000Z';
        var claimExempt = !!(acctCreated && acctCreated.getTime() < Date.parse(CLAIM_REQS_START_ISO));
        function claimStampMs(value) {
            if (!value) return 0;
            if (typeof value === 'number' && isFinite(value)) return value;
            if (typeof value.seconds === 'number') return value.seconds * 1000;
            if (typeof value.toMillis === 'function') return value.toMillis();
            var parsed = Date.parse(value);
            return isNaN(parsed) ? 0 : parsed;
        }
        var claimReqMap = (currentUser && currentUser.claimReq && typeof currentUser.claimReq === 'object') ? currentUser.claimReq : {};
        var chatReqMet = claimStampMs(claimReqMap.chatAt) > 0;
        var tctvReqMet = claimStampMs(claimReqMap.tctvAt) > 0;
        function progressCount(value) {
            if (Array.isArray(value)) return value.length;
            var n = Number(value);
            return isFinite(n) ? n : 0;
        }
        var learnReqMet = Math.floor(progressCount(currentUser && currentUser.questsPassed)) >= 1
            || Math.floor(progressCount(currentUser && currentUser.lqPassed)) >= 1;
        var antiBotMet = tctvReqMet || learnReqMet;
        var holdRaw = currentUser ? currentUser.satsHold : 0;
        var holdUntil = 0;
        if (holdRaw && typeof holdRaw.seconds === 'number') holdUntil = holdRaw.seconds * 1000;
        else if (holdRaw && typeof holdRaw.toMillis === 'function') holdUntil = holdRaw.toMillis();
        else holdUntil = Number(holdRaw) || 0;
        if (window._satsHoldUntil && Number(window._satsHoldUntil) > holdUntil) holdUntil = Number(window._satsHoldUntil);
        var satsHeld = holdUntil > now;

        // Eligibility checks. New accounts also need the chat and TCTV server stamps.
        var newReqsMet = claimExempt || (chatReqMet && antiBotMet);
        var eligible = !isAnon && hasEmail && acctAgeDays >= 7 && channelsRead >= 10 && newReqsMet;
        var meetsMin = satsBalance >= 100;

        // Sub-tab switcher
        html += '<div style="display:flex;gap:8px;margin-bottom:20px;">';
        html += '<button id="satsSubClaim" onclick="window._satsSubTab=\'claim\';showSettingsPage(\'sats\')" style="flex:1;padding:10px 0;border-radius:12px;border:1px solid ' + (_satsSubTab==='claim'?'var(--accent)':'var(--border)') + ';background:' + (_satsSubTab==='claim'?'var(--accent)':'none') + ';color:' + (_satsSubTab==='claim'?'#fff':'var(--text-muted)') + ';font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;">⚡ Claim Sats</button>';
        html += '<button id="satsSubDonate" onclick="window._satsSubTab=\'donate\';showSettingsPage(\'sats\')" style="flex:1;padding:10px 0;border-radius:12px;border:1px solid ' + (_satsSubTab==='donate'?'#ef4444':'var(--border)') + ';background:' + (_satsSubTab==='donate'?'linear-gradient(135deg,#ef4444,#dc2626)':'none') + ';color:' + (_satsSubTab==='donate'?'#fff':'var(--text-muted)') + ';font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;">❤️ Donate XP</button>';
        html += '</div>';

        if (satsHeld) {
            var holdWhen = formatSatsHoldUntil(holdUntil);
            html += '<div id="satsHoldNotice" style="background:rgba(239,68,68,0.12);border:1px solid #ef4444;border-radius:12px;padding:12px;margin-bottom:16px;color:#ef4444;font-size:0.9rem;font-weight:700;line-height:1.45;">Sats withdrawals are paused until ' + holdWhen + '</div>';
        }

        if (_satsSubTab !== 'donate') {
        html += '<div style="text-align:center;margin-bottom:20px;">';
        html += '<div style="font-size:2.5rem;">⚡</div>';
        html += '<div style="font-size:1.3rem;font-weight:800;color:var(--accent);margin-top:4px;">Claim Real Sats</div>';
        html += '<div style="font-size:0.75rem;color:var(--text-muted);margin-top:4px;">Earn XP → Convert to real Bitcoin over Lightning</div>';
        html += '</div>';

        // Balance card
        html += '<div style="background:linear-gradient(135deg, rgba(249,115,22,0.1), rgba(234,179,8,0.1));border:1px solid var(--accent);border-radius:16px;padding:20px;margin-bottom:16px;text-align:center;">';
        html += '<div style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:1px;">Your Balance</div>';
        html += '<div style="font-size:2rem;font-weight:900;color:var(--accent);margin:8px 0;">⚡ ' + satsBalance.toLocaleString() + ' claimable sats</div>';
        var _displayAvail = Math.max(0, availableForClaim);
        var _availLabel = availableForClaim < 0
            ? '<span style="color:#ef4444;">' + _displayAvail.toLocaleString() + ' available XP</span> <span style="font-size:0.65rem;color:#ef4444;">(claims + donations exceed current total - keep earning!)</span>'
            : _displayAvail.toLocaleString() + ' available XP (' + userPts.toLocaleString() + ' total - ' + pointsClaimed.toLocaleString() + ' claimed - ' + pointsDonated.toLocaleString() + ' donated - ' + pointsExchanged.toLocaleString() + ' exchanged - ' + unclaimableXp.toLocaleString() + ' unclaimable)';
        html += '<div style="font-size:0.75rem;color:var(--text-muted);">' + _availLabel + '</div>';
        html += '<div style="font-size:0.7rem;color:var(--text-faint);margin-top:8px;">Lifetime withdrawn: ' + satsWithdrawn.toLocaleString() + ' / 15,000 sats</div>';
        html += '</div>';
        var cipherBal = Math.max(0, Math.floor(Number(currentUser && currentUser.cipherSatsBalance) || 0));
        var cipherReady = cipherBal >= window.CIPHER_SATS_RULES.min && !satsHeld;
        html += '<div id="cipherSatsBalanceSettings" data-surface="settings" style="background:rgba(247,147,26,0.08);border:1px solid rgba(247,147,26,0.45);border-radius:16px;padding:16px;margin-bottom:16px;text-align:center;">';
        html += '<div style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:1px;">Cipher sats balance</div>';
        html += '<div id="cipherSatsBalanceSettingsAmount" class="cipher-sats-balance-amount" style="font-size:1.6rem;font-weight:900;color:#f7931a;margin:8px 0;">' + cipherBal.toLocaleString() + ' sats</div>';
        html += '<div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:4px;">Separate from your faucet balance</div>';
        html += '<div style="font-size:0.75rem;color:var(--text-muted);margin-bottom:10px;">Small sats wins from locked ciphers land here.</div>';
        html += '<button id="cipherSatsClaimSettings" type="button" class="cipher-sats-claim-btn" ' + (cipherReady ? '' : 'disabled ') + 'onclick="if(window.claimCipherSats)window.claimCipherSats()" style="width:100%;min-height:44px;padding:12px;border:none;border-radius:12px;font-size:0.95rem;font-weight:800;font-family:inherit;' + (cipherReady ? 'background:#f7931a;color:#fff;cursor:pointer;' : 'background:var(--card-bg);color:var(--text-muted);cursor:default;opacity:0.65;') + '">Claim ' + Math.min(cipherBal, 200).toLocaleString() + ' sats</button>';
        html += window.cipherSatsHintHtml(cipherBal);
        html += '</div>';
        // ── Overflow queue section ──
        var _pendingOf = currentUser ? parseInt(currentUser.pendingOverflow || 0, 10) : 0;
        if (_pendingOf > 0) {
            var _ofDL = Math.ceil(_pendingOf / 1000);
            html += '<div style="background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.25);border-radius:14px;padding:16px;margin-bottom:16px;">';
            html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;"><div style="font-weight:700;font-size:0.85rem;color:#a5b4fc;">⏳ Queued Overflow XP</div><div style="font-size:0.6rem;font-weight:800;background:rgba(99,102,241,0.2);color:#a5b4fc;padding:2px 8px;border-radius:20px;">~' + _ofDL + ' day' + (_ofDL !== 1 ? 's' : '') + '</div></div>';
            html += '<div style="font-size:1.3rem;font-weight:900;font-family:monospace;color:#c7d2fe;margin-bottom:8px;">+' + _pendingOf.toLocaleString() + ' XP</div>';
            html += '<div style="font-size:0.72rem;color:var(--text-muted);line-height:1.6;">This is leftover XP from before the shared daily cap. New XP is not added here. A day pays full XP through 500, half through 900, then a quarter until 1,000.</div>';
            html += '<div style="display:flex;gap:3px;flex-wrap:wrap;margin-top:10px;">';
            var _tileCap = Math.min(_ofDL, 10);
            for (var _td = 0; _td < _tileCap; _td++) {
                html += '<div style="width:24px;height:24px;border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:0.5rem;font-weight:800;font-family:monospace;' + (_td === 0 ? 'background:#6366f1;color:#fff;' : 'background:var(--border);color:var(--text-muted);') + '">' + (_td === 0 ? '▶' : String(_td + 1)) + '</div>';
            }
            if (_ofDL > 10) html += '<div style="width:24px;height:24px;border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:0.6rem;color:#6366f1;font-weight:800;">…</div>';
            html += '</div></div>';
        }

        // Claim button area
        if (!isAnon && eligible && meetsMin && !onCooldown && claimable >= 100) {
            html += '<button onclick="initSatsClaim()" style="width:100%;padding:16px;background:var(--accent);color:#fff;border:none;border-radius:12px;font-size:1rem;font-weight:800;cursor:pointer;font-family:inherit;margin-bottom:16px;transition:0.2s;touch-action:manipulation;">⚡ Claim Up to ' + Math.min(claimable, 200) + ' Sats</button>';
        } else if (onCooldown) {
            html += '<div style="width:100%;padding:16px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;text-align:center;margin-bottom:16px;color:var(--text-muted);font-size:0.85rem;">⏳ Next claim in <strong>' + cooldownStr + '</strong></div>';
        } else if (!meetsMin && eligible) {
            if (availableForClaim < 0) {
                html += '<div style="width:100%;padding:16px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);border-radius:12px;text-align:center;margin-bottom:16px;color:var(--text-muted);font-size:0.85rem;">⚠️ Your XP is fully used up between past claims and donations.<br><span style="font-size:0.75rem;">Earn <strong style="color:var(--accent);">' + Math.abs(availableForClaim + 1000).toLocaleString() + ' more XP</strong> to unlock your next claim.</span></div>';
            } else {
                html += '<div style="width:100%;padding:16px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;text-align:center;margin-bottom:16px;color:var(--text-muted);font-size:0.85rem;">Need <strong>' + (100 - satsBalance) + ' more sats</strong> (' + ((100 - satsBalance) * 10) + ' XP) to reach minimum claim</div>';
            }
        } else {
            html += '<div style="width:100%;padding:16px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;text-align:center;margin-bottom:16px;color:var(--text-muted);font-size:0.85rem;">Complete requirements below to claim</div>';
        }

        // Requirements checklist
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:16px;">';
        html += '<div style="font-weight:700;font-size:0.85rem;margin-bottom:12px;color:var(--text);">📋 Requirements</div>';

        // Mirrors the claimSats gates in functions/index.js (FAUCET constants).
        var _reqLn = currentUser ? (currentUser.lightning || currentUser.lightningAddress || '') : '';
        var _reqLnOk = !!(_reqLn && typeof clientLnValid === 'function' && clientLnValid(normalizeClientLn(_reqLn)));
        var _reqLifeLeft = Math.max(0, 15000 - (Number(satsWithdrawn) || 0));
        var checks = [
            { met: !isAnon, label: 'Signed in (not anonymous)', detail: isAnon ? 'Sign in with email, Google, etc.' : '✓ Signed in' },
            { met: hasEmail, label: 'Email verified', detail: hasEmail ? '✓ Verified' : 'Link & verify your email in Account tab' },
            { met: acctAgeDays >= 7, label: 'Account age ≥ 7 days', detail: acctAgeDays >= 7 ? '✓ ' + acctAgeDays + ' days old' : acctAgeDays + '/7 days - ' + (7 - acctAgeDays) + ' more to go' },
            { met: channelsRead >= 10, label: 'Read ≥ 10 topics', detail: channelsRead >= 10 ? '✓ ' + channelsRead + ' topics read' : channelsRead + '/10 topics - read ' + (10 - channelsRead) + ' more' },
            { met: meetsMin, label: 'Minimum 100 sats (1,000 XP)', detail: meetsMin ? '✓ ' + satsBalance + ' sats available' : satsBalance + '/100 sats - earn ' + ((100 - satsBalance) * 10) + ' more XP' },
            { met: _reqLnOk, label: 'Lightning Address saved', detail: _reqLnOk ? '✓ Saved (locked to your account)' : 'Add one below. It cannot be changed later.' },
            { met: !onCooldown, label: '1 claim every 24 hours', detail: onCooldown ? 'Next claim in ' + cooldownStr : '✓ Ready' },
            { met: _reqLifeLeft > 0, label: 'Lifetime limit 15,000 sats', detail: _reqLifeLeft > 0 ? '✓ ' + _reqLifeLeft.toLocaleString() + ' sats left' : 'Lifetime limit reached' },
            { met: !satsHeld, label: 'Account in good standing', detail: satsHeld ? 'Withdrawals are paused on this account for now' : '✓ One account per person and device' }
        ];
        // Always show chat + TCTV rows. Grandfathered accounts (before CLAIM_REQS_START)
        // see them as N/A so the checklist matches what new accounts must do, without
        // blocking older accounts. Server enforcement is unchanged.
        var CLAIM_TCTV_SECONDS = 60;
        if (claimExempt) {
            checks.push({ na: true, met: true, label: 'Send 1 message in Chat', detail: 'N/A · account before Nov 5' });
            checks.push({ na: true, met: true, label: 'Watch Timechain TV', detail: 'N/A · account before Nov 5' });
        } else {
            checks.push({ met: chatReqMet, label: 'Send 1 message in Chat', detail: chatReqMet ? '✓ Message sent' : 'Send a short real message in Chat', go: 'openClaimChat()' });
            checks.push({ met: antiBotMet, label: 'Watch Timechain TV', detail: antiBotMet ? (tctvReqMet ? ('✓ ' + CLAIM_TCTV_SECONDS + ' seconds watched') : '✓ Lesson or quiz completed') : ('Watch at least ' + CLAIM_TCTV_SECONDS + ' seconds of Timechain TV'), go: 'openClaimTv()' });
        }
        checks.forEach(function(c) {
            html += '<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,0.05);">';
            var icon = c.na ? '➖' : (c.met ? '✅' : '⬜');
            var labelColor = c.na ? 'var(--text-muted)' : (c.met ? 'var(--text)' : 'var(--text-muted)');
            var detailColor = c.na ? 'var(--text-faint)' : (c.met ? '#22c55e' : 'var(--text-faint)');
            html += '<span style="font-size:1.1rem;flex:0 0 auto;' + (c.na ? 'opacity:0.55;' : '') + '">' + icon + '</span>';
            html += '<div style="flex:1;min-width:0;"><div style="font-size:0.8rem;font-weight:600;color:' + labelColor + ';">' + c.label + '</div>';
            html += '<div style="font-size:0.7rem;color:' + detailColor + ';">' + c.detail + '</div></div>';
            if (!c.na && !c.met && c.go) {
                html += '<button type="button" class="claim-req-go" onclick="event.stopPropagation();' + c.go + '" style="width:auto;min-width:44px;max-width:88px;white-space:nowrap;flex:0 0 auto;padding:6px 12px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.72rem;font-weight:800;cursor:pointer;font-family:inherit;touch-action:manipulation;">' + (c.goLabel || 'Go') + '</button>';
            }
            html += '</div>';
        });
        html += '</div>';
        if (!window._claimReqPull && typeof db !== 'undefined' && db && user && user.uid) {
            window._claimReqPull = true;
            db.collection('users').doc(user.uid).get().then(function(snap) {
                window._claimReqPull = false;
                if (!snap.exists || typeof currentUser === 'undefined' || !currentUser) return;
                var nextData = snap.data() || {};
                var nextReq = nextData.claimReq || null;
                var prevKey = claimStampMs(claimReqMap.chatAt) + ':' + claimStampMs(claimReqMap.tctvAt) + ':' + progressCount(currentUser && currentUser.questsPassed) + ':' + progressCount(currentUser && currentUser.lqPassed);
                var nextMap = (nextReq && typeof nextReq === 'object') ? nextReq : {};
                var nextKey = claimStampMs(nextMap.chatAt) + ':' + claimStampMs(nextMap.tctvAt) + ':' + progressCount(nextData.questsPassed) + ':' + progressCount(nextData.lqPassed);
                if (prevKey === nextKey) return;
                currentUser.claimReq = nextReq;
                if (nextData.questsPassed != null) currentUser.questsPassed = nextData.questsPassed;
                if (nextData.lqPassed != null) currentUser.lqPassed = nextData.lqPassed;
                if (settingsTab === 'sats' && window._satsSubTab !== 'donate') showSettingsPage('sats');
            }).catch(function() { window._claimReqPull = false; });
        }

        // Rules & Limits
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:16px;">';
        html += '<div style="font-weight:700;font-size:0.85rem;margin-bottom:12px;color:var(--text);">⚡ How It Works</div>';
        html += '<div style="font-size:0.78rem;color:var(--text-muted);line-height:1.7;">';
        html += '• <strong>1,000 XP = 100 sats</strong> - earn XP by reading, quests, and daily visits<br>';
        html += '• <strong>Min claim: 100 sats</strong> (1,000 XP)<br>';
        html += '• <strong>Max claim: 200 sats/day</strong><br>';
        html += '• <strong>1 claim per 24 hours</strong><br>';
        html += '• <strong>Lifetime max: 15,000 sats</strong> per account<br>';
        html += '• <strong>Daily XP:</strong> full through 500, half through 900, then a quarter until 1,000<br>';
        html += '• Unclaimed sats roll over - no expiration<br>';
        html += '• Payouts via Lightning Network ⚡<br>';
        html += '• <strong>One account per person.</strong> Shared devices, networks or Lightning Addresses can block a claim<br>';
        html += '• If you turned on 2FA, you confirm it before claiming. A site-wide daily pool also applies<br>';
        html += '</div>';
        html += '<div style="margin-top:10px;padding:10px 12px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.2);border-radius:10px;font-size:0.75rem;color:#22c55e;line-height:1.5;">';
        html += '⚡ <strong>Lightning fee:</strong> a flat ' + window.BQ_LN_FEE_SATS + ' sats comes out of each claim to cover routing. Example: claim 100, receive ' + (100 - window.BQ_LN_FEE_SATS) + '. You always see the fee and the amount you will receive before you confirm.';
        html += '</div></div>';

        // Earning guide (collapsible)
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:14px;margin-bottom:16px;">';
        html += '<button type="button" id="earnXPToggle" aria-expanded="false" aria-controls="earnXPContent" onclick="event.stopPropagation();toggleEarnXpPanel(this)" style="width:100%;min-height:44px;padding:0 16px;box-sizing:border-box;background:none;border:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:8px;font-family:inherit;touch-action:manipulation;">';
        html += '<span style="font-weight:700;font-size:0.85rem;color:var(--text);text-align:left;">🎯 How to Earn XP</span>';
        html += '<span class="earn-xp-chevron" aria-hidden="true"></span>';
        html += '</button>';
        html += '<div id="earnXPContent" role="region" aria-labelledby="earnXPToggle" hidden onclick="event.stopPropagation()" style="display:none;padding:0 16px 16px;font-size:0.78rem;color:var(--text-muted);line-height:1.7;">';
        html += (typeof window.renderEarnXpGuide === 'function') ? window.renderEarnXpGuide() : '';
        html += '</div></div>';

        // Withdrawal history placeholder
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:16px;">';
        html += '<div style="font-weight:700;font-size:0.85rem;margin-bottom:8px;color:var(--text);">📜 Withdrawal History</div>';
        html += '<div id="satsHistory" style="font-size:0.78rem;color:var(--text-muted);">Loading...</div>';
        html += '</div>';

        // Lightning Address section
        var _satsLnAddr = currentUser ? (currentUser.lightning || currentUser.lightningAddress || '') : '';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:14px;padding:16px;margin-bottom:16px;">';
        html += '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;"><div style="width:36px;height:36px;background:linear-gradient(135deg,#eab308,#f97316);border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:1.1rem;flex-shrink:0;">⚡</div><div><div style="font-weight:700;font-size:0.85rem;color:var(--text);">Lightning Address</div><div style="font-size:0.72rem;color:var(--text-muted);">For receiving tips from other users</div></div></div>';
        var _satsLnEligible = !_satsLnAddr || !clientLnValid(normalizeClientLn(_satsLnAddr));
        try { if (sessionStorage.getItem('btc_ln_needs_reset') === '1') _satsLnEligible = true; } catch (eLnFlag) {}
        if (_satsLnAddr) {
            html += '<div style="display:flex;align-items:center;gap:8px;padding:10px 12px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.2);border-radius:10px;margin-bottom:8px;"><span style="color:#22c55e;font-size:0.9rem;">✅</span><span id="satsLnReadonly" style="color:var(--text);font-size:0.82rem;font-weight:600;word-break:break-all;"></span></div>';
            html += '<p style="margin:0 0 8px;font-size:0.75rem;color:var(--text-muted);line-height:1.45;">' + LN_ADDRESS_LOCKED_NOTICE + '</p>';
            html += '<p style="margin:0 0 8px;font-size:0.75rem;color:var(--text-muted);line-height:1.45;">This is your permanent Lightning Address for withdrawals. If you ever need to change it, contact support at info.603btc@gmail.com.</p>';
            html += '<button type="button" onclick="showWithdrawalAddressReadonly()" style="width:100%;padding:10px;background:none;border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.8rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:8px;">View withdrawal address</button>';
        } else {
            html += '<p style="margin:0 0 8px;font-size:0.75rem;color:var(--text-muted);line-height:1.45;">' + LN_ADDRESS_LOCK_NOTICE + '</p>';
            html += '<div style="display:flex;gap:8px;align-items:center;"><input type="text" id="satsLnAddrInput" placeholder="you@walletofsatoshi.com" value="" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" style="flex:1;padding:10px 12px;background:var(--input-bg,rgba(255,255,255,0.07));border:1px solid var(--border,#444);border-radius:10px;color:var(--text,#e2e8f0);font-size:16px;font-family:inherit;outline:none;box-sizing:border-box;-webkit-appearance:none;-webkit-text-fill-color:var(--text,#e2e8f0);" onkeydown="if(event.key===\'Enter\')saveSatsLnAddress()"><button onclick="saveSatsLnAddress()" style="padding:10px 16px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;touch-action:manipulation;">Save</button></div>';
        }
        if (_satsLnEligible) {
            html += '<button type="button" onclick="openWithdrawalAddress({mode:\'reset\'})" style="margin-top:8px;width:100%;padding:12px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-size:0.85rem;font-weight:800;cursor:pointer;font-family:inherit;">Set your withdrawal Lightning Address</button>';
        }
        html += '<div id="satsLnAddrStatus" style="margin-top:6px;font-size:0.75rem;text-align:center;"></div>';
        if (!_satsLnAddr) {
            html += '<div style="margin-top:8px;font-size:0.72rem;color:var(--text-faint);line-height:1.5;">💡 Get one from <a href="https://walletofsatoshi.com" target="_blank" rel="noopener" style="color:var(--accent);">Wallet of Satoshi</a>, <a href="https://getalby.com" target="_blank" rel="noopener" style="color:var(--accent);">Alby</a>, <a href="https://coinos.io" target="_blank" rel="noopener" style="color:var(--accent);">Coinos</a>, or <a href="https://strike.me" target="_blank" rel="noopener" style="color:var(--accent);">Strike</a>.</div>';
        }
        html += '<button onclick="hideUsernamePrompt();setTimeout(function(){go(\'lightning\')},200)" style="margin-top:10px;width:100%;padding:11px;background:none;border:1px dashed rgba(247,147,26,0.5);border-radius:10px;color:var(--accent);font-size:0.82rem;font-weight:700;cursor:pointer;font-family:inherit;display:flex;align-items:center;justify-content:center;gap:6px;transition:0.2s;touch-action:manipulation;" onmouseover="this.style.background=\'rgba(247,147,26,0.08)\'" onmouseout="this.style.background=\'none\'">⚡ I need a Lightning Address →</button>';
        html += '</div>';

        // Legal disclaimer
        html += '<div style="font-size:0.68rem;color:var(--text-faint);line-height:1.6;text-align:center;padding:0 4px 8px;">' +
            'In-app sats balances are reward entitlements, not stored Bitcoin. We never custody user funds. ' +
            'Bitcoin&rsquo;s value is highly volatile. You are responsible for any tax obligations in your jurisdiction. ' +
            'Must be 18+ to participate. <a href="/terms.html" target="_blank" rel="noopener" style="color:var(--text-faint);text-decoration:underline;">Terms of Service</a>' +
        '</div>';

        } else {
        // ===== DONATE XP SUB-TAB =====
        var _donateAvail = Math.max(0, userPts - pointsClaimed - pointsDonated - pointsExchanged - unclaimableXp);
        var _userFaction = currentUser ? (currentUser.faction || '') : '';

        html += '<div style="text-align:center;margin-bottom:20px;">';
        html += '<div style="font-size:2.5rem;">❤️</div>';
        html += '<div style="font-size:1.3rem;font-weight:800;color:#ef4444;margin-top:4px;">Donate XP for Charity</div>';
        html += '<div style="font-size:0.75rem;color:var(--text-muted);margin-top:4px;">1,000 XP = 1,000 sats donated - 10× more impact than claiming</div>';
        html += '</div>';

        // Balance card
        html += '<div style="background:linear-gradient(135deg,rgba(239,68,68,0.1),rgba(220,38,38,0.05));border:1px solid rgba(239,68,68,0.3);border-radius:16px;padding:20px;margin-bottom:16px;text-align:center;">';
        html += '<div style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:1px;">Available to Donate</div>';
        html += '<div data-sats-charity-avail style="font-size:2rem;font-weight:900;color:#ef4444;margin:8px 0;">❤️ ' + _donateAvail.toLocaleString() + ' XP</div>';
        var _rawAvailForDonate = userPts - pointsClaimed - pointsDonated - pointsExchanged - unclaimableXp;
        html += '<div style="font-size:0.75rem;color:var(--text-muted);">' + userPts.toLocaleString() + ' total - ' + pointsClaimed.toLocaleString() + ' claimed - ' + pointsDonated.toLocaleString() + ' donated - ' + pointsExchanged.toLocaleString() + ' exchanged - ' + unclaimableXp.toLocaleString() + ' unclaimable</div>';
        if (_rawAvailForDonate < 0) {
            html += '<div style="margin-top:8px;font-size:0.75rem;color:#ef4444;font-weight:600;">⚠️ XP fully used - earn more to donate again</div>';
        }
        html += '</div>';

        if (isAnon) {
            html += '<div style="padding:16px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;text-align:center;color:var(--text-muted);font-size:0.85rem;margin-bottom:16px;">🔐 Sign in to donate XP</div>';
        } else if (!_userFaction) {
            html += '<div style="background:var(--card-bg);border:1px solid rgba(247,147,26,0.3);border-radius:14px;padding:20px;text-align:center;margin-bottom:16px;">';
            html += '<div style="font-size:1.4rem;margin-bottom:6px;">⚔️</div>';
            html += '<div style="font-size:0.9rem;font-weight:700;color:var(--heading);margin-bottom:6px;">Choose Your Faction First</div>';
            html += '<div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:14px;">Your faction\u2019s donation total is tracked for the community leaderboard.</div>';
            html += '<button onclick="showSettingsPage(\'account\')" style="padding:10px 24px;background:linear-gradient(135deg,#f7931a,#e8720c);border:none;border-radius:10px;color:#fff;font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;">🐝🦡 Choose Faction → Account</button>';
            html += '</div>';
        } else {
            // Quick-pick percentage buttons - only show donate form if XP is available
            if (_donateAvail > 0) {
                var _quickPcts = [5, 10, 25, 50, 100];
                html += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px;">';
                _quickPcts.forEach(function(pct) {
                    var amt = Math.floor(_donateAvail * pct / 100);
                    html += '<button onclick="window._satsCharitySetAmt(' + amt + ')" style="flex:1;min-width:50px;padding:8px 4px;border-radius:10px;border:1px solid var(--border);background:none;color:var(--text-muted);font-size:0.78rem;font-weight:700;cursor:pointer;font-family:inherit;" onmouseover="this.style.borderColor=\'#ef4444\';this.style.color=\'#ef4444\'" onmouseout="this.style.borderColor=\'var(--border)\';this.style.color=\'var(--text-muted)\'">' + pct + '%<br><span style="font-size:0.65rem;font-weight:400;">' + amt.toLocaleString() + '</span></button>';
                });
                html += '</div>';
                html += '<div style="display:flex;gap:8px;margin-bottom:12px;">';
                html += '<input id="satsCharityAmtInput" type="number" min="1" max="' + _donateAvail + '" placeholder="Custom amount" style="flex:1;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--input-bg,var(--card-bg));color:var(--text);font-size:0.9rem;font-family:inherit;outline:none;">';
                html += '</div>';
                html += '<div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">';
                html += '<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:0.82rem;color:var(--text-muted);"><input type="checkbox" id="satsCharityAnonToggle" style="width:16px;height:16px;cursor:pointer;accent-color:#ef4444;"> Donate anonymously</label>';
                html += '</div>';
                html += '<button onclick="window._satsCharitySubmit()" style="width:100%;padding:14px;background:linear-gradient(135deg,#ef4444,#dc2626);border:none;border-radius:12px;color:#fff;font-size:1rem;font-weight:800;cursor:pointer;font-family:inherit;margin-bottom:16px;">❤️ Donate XP for Charity</button>';
                if (pointsDonated > 0) {
                    html += '<div data-sats-donated-total style="font-size:0.75rem;color:var(--text-faint);text-align:center;margin-bottom:16px;">' + pointsDonated.toLocaleString() + ' XP already donated - thank you! ❤️</div>';
                }
            } else {
                html += '<div style="width:100%;padding:20px 16px;background:rgba(239,68,68,0.06);border:1px solid rgba(239,68,68,0.2);border-radius:12px;text-align:center;margin-bottom:16px;">';
                html += '<div style="font-size:1.8rem;margin-bottom:8px;">💸</div>';
                html += '<div style="font-size:0.92rem;font-weight:700;color:var(--text);margin-bottom:6px;">No XP Available to Donate</div>';
                html += '<div style="font-size:0.8rem;color:var(--text-muted);line-height:1.5;">Your XP is all accounted for between past sats claims and donations. Keep earning XP and it will show up here.</div>';
                if (pointsDonated > 0) {
                    html += '<div style="font-size:0.75rem;color:var(--text-faint);margin-top:10px;">' + pointsDonated.toLocaleString() + ' XP already donated - thank you! ❤️</div>';
                }
                html += '</div>';
            }
        }

        // Recent Donations section (same structure as Quest Hub charity tab - _patchCharityRecent fills it live)
        var _satsRecentArr = (typeof _charityRecent !== 'undefined' && Array.isArray(_charityRecent)) ? _charityRecent : [];
        html += '<div id="charityRecentWrapper" style="background:var(--card-bg);border:1px solid var(--border);border-radius:14px;padding:14px;margin-bottom:16px;' + (_satsRecentArr.length === 0 ? 'display:none;' : '') + '">' +
            '<div style="font-size:0.75rem;font-weight:700;color:var(--text-muted);margin-bottom:10px;text-transform:uppercase;letter-spacing:1px;">📜 Recent Donations</div>' +
            '<div id="charityRecentList"></div>' +
        '</div>';

        // Expandable disclaimer note
        html += '<div style="margin-bottom:8px;">';
        html += '<button onclick="window._toggleSatsCharityNote()" style="width:100%;padding:10px 14px;background:none;border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.78rem;font-weight:600;cursor:pointer;font-family:inherit;text-align:left;">About Donations <span id="satsCharityNoteArrow">▼</span></button>';
        html += '<div id="satsCharityNote" style="display:none;background:var(--card-bg);border:1px solid var(--border);border-top:none;border-radius:0 0 10px 10px;padding:12px;font-size:0.78rem;color:var(--text-muted);line-height:1.5;">Donations are non-refundable and not tax-deductible. Faction is always recorded even for anonymous donations. Community votes on which charities receive the funds.</div>';
        html += '</div>';

        } // end donate sub-tab

    } else if (settingsTab === 'prefs') {
        html += '<div id="experienceModeCard" style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--accent);text-transform:uppercase;letter-spacing:1px;margin-bottom:12px;font-weight:800;">🎛️ Experience Mode</div>' +
            '<div style="color:var(--text-muted);font-size:14px;margin-bottom:12px;line-height:1.5;">Choose how much you see. Open What\'s included before you pick. Your XP stays either way.</div>' +
            '<div id="experienceModePicker"></div>' +
            '<button type="button" onclick="if(window.showOnboardingIntro)window.showOnboardingIntro({force:true})" style="width:100%;margin-top:8px;padding:12px;min-height:44px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--heading);font-size:16px;font-weight:700;cursor:pointer;font-family:inherit;">Replay welcome tour</button>' +
            '<button type="button" id="settingsShowAround" onclick="if(window.bqReplayGuidedTour)window.bqReplayGuidedTour()" style="width:100%;margin-top:8px;padding:12px;min-height:44px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--heading);font-size:16px;font-weight:700;cursor:pointer;font-family:inherit;">Show me around again</button>' +
            '<button type="button" id="settingsNeedHelp" onclick="if(window.bqOpenNeedHelp)window.bqOpenNeedHelp()" style="width:100%;margin-top:8px;padding:12px;min-height:44px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--heading);font-size:16px;font-weight:700;cursor:pointer;font-family:inherit;">Need help?</button>' +
            '</div>';

        var _privOpted = (window.bqAds && typeof window.bqAds.isPrivacyShareOptedOut === 'function') ? window.bqAds.isPrivacyShareOptedOut() : false;
        var _privGpc = (window.bqAds && typeof window.bqAds.hasGpc === 'function') ? window.bqAds.hasGpc() : false;
        html += '<div id="bqPrivacyChoices" style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Your Privacy Choices</div>' +
            '<div style="color:var(--text-muted);font-size:0.85rem;margin-bottom:10px;line-height:1.5;">Opt out of sharing cookie and device identifiers for personalized ads. Eligible users still see non-personalized ads. We also honor Global Privacy Control (GPC) from your browser.</div>' +
            '<label style="display:flex;align-items:flex-start;gap:10px;cursor:pointer;font-size:0.9rem;">' +
            '<input type="checkbox" id="bqPrivacyShareOptOut"' + (_privOpted ? ' checked' : '') + ' onchange="if(window.bqAds)window.bqAds.setShareOptOut(this.checked)">' +
            '<span>Do not sell or share my personal information</span></label>' +
            '<div id="bqPrivacyChoicesGpcNote" style="margin-top:8px;font-size:0.8rem;color:var(--text-muted);"' + (_privGpc ? '' : ' hidden') + '>Your browser sent a Global Privacy Control signal, so personalized ads are already off.</div>' +
            '</div>';

        // Appearance (Theme + Font Size combined)
        const isDark = document.body.getAttribute('data-theme') !== 'light';
        const isOLED = localStorage.getItem('btc_theme_oled') === 'true';
        const savedSize = localStorage.getItem('btc_font_size') || 'medium';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🎨 Appearance</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:6px;">Theme</div>' +
            '<div style="display:flex;gap:8px;margin-bottom:12px;">' +
            '<button onclick="if(document.body.getAttribute(\'data-theme\')===\'light\')toggleTheme();document.body.classList.remove(\'oled-theme\');localStorage.setItem(\'btc_theme_oled\',\'false\');showSettingsPage(\'prefs\')" style="flex:1;padding:10px;border:' + (isDark && !isOLED ? '2px solid var(--accent)' : '1px solid var(--border)') + ';border-radius:8px;background:' + (isDark && !isOLED ? 'var(--accent-bg)' : 'var(--bg-side)') + ';color:' + (isDark && !isOLED ? 'var(--accent)' : 'var(--text)') + ';font-size:0.85rem;font-weight:' + (isDark && !isOLED ? '700' : '400') + ';cursor:pointer;font-family:inherit;">🌙 Dark</button>' +
            '<button onclick="if(document.body.getAttribute(\'data-theme\')===\'light\')toggleTheme();toggleOLEDTheme();showSettingsPage(\'prefs\')" style="flex:1;padding:10px;border:' + (isOLED ? '2px solid var(--accent)' : '1px solid var(--border)') + ';border-radius:8px;background:' + (isOLED ? '#000' : 'var(--bg-side)') + ';color:' + (isOLED ? 'var(--accent)' : 'var(--text)') + ';font-size:0.85rem;font-weight:' + (isOLED ? '700' : '400') + ';cursor:pointer;font-family:inherit;">🖤 OLED</button>' +
            '<button onclick="if(document.body.getAttribute(\'data-theme\')!==\'light\')toggleTheme();document.body.classList.remove(\'oled-theme\');localStorage.setItem(\'btc_theme_oled\',\'false\');showSettingsPage(\'prefs\')" style="flex:1;padding:10px;border:' + (!isDark ? '2px solid var(--accent)' : '1px solid var(--border)') + ';border-radius:8px;background:' + (!isDark ? 'var(--accent-bg)' : 'var(--bg-side)') + ';color:' + (!isDark ? 'var(--accent)' : 'var(--text)') + ';font-size:0.85rem;font-weight:' + (!isDark ? '700' : '400') + ';cursor:pointer;font-family:inherit;">☀️ Light</button>' +
            '</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:6px;">Font Size</div>' +
            '<div style="display:flex;gap:8px;">';
        ['small', 'medium', 'large'].forEach(function(size) {
            var active = savedSize === size;
            var label = size.charAt(0).toUpperCase() + size.slice(1);
            var px = size === 'small' ? '14px' : size === 'medium' ? '16px' : '18px';
            html += '<button onclick="setFontSize(\'' + size + '\')" style="flex:1;padding:10px;border:' + (active ? '2px solid var(--accent)' : '1px solid var(--border)') + ';border-radius:8px;background:' + (active ? 'var(--accent-bg)' : 'var(--bg-side)') + ';color:' + (active ? 'var(--accent)' : 'var(--text)') + ';font-size:' + px + ';font-weight:' + (active ? '700' : '400') + ';cursor:pointer;font-family:inherit;">' + label + '</button>';
        });
        html += '</div></div>';

        // Language
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🌐 Language</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:10px;">Translate the site to your preferred language</div>' +
            '<select id="langSelect" onchange="changeLanguage(this.value)" style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.9rem;font-family:inherit;outline:none;cursor:pointer;">' +
            '<option value="">English (Default)</option>' +
            '<option value="es">🇪🇸 Español</option>' +
            '<option value="pt">🇧🇷 Português</option>' +
            '<option value="fr">🇫🇷 Français</option>' +
            '<option value="de">🇩🇪 Deutsch</option>' +
            '<option value="it">🇮🇹 Italiano</option>' +
            '<option value="nl">🇳🇱 Nederlands</option>' +
            '<option value="ru">🇷🇺 Русский</option>' +
            '<option value="uk">🇺🇦 Українська</option>' +
            '<option value="ar">🇸🇦 العربية</option>' +
            '<option value="zh-CN">🇨🇳 中文 (简体)</option>' +
            '<option value="zh-TW">🇹🇼 中文 (繁體)</option>' +
            '<option value="ja">🇯🇵 日本語</option>' +
            '<option value="ko">🇰🇷 한국어</option>' +
            '<option value="hi">🇮🇳 हिन्दी</option>' +
            '<option value="th">🇹🇭 ไทย</option>' +
            '<option value="vi">🇻🇳 Tiếng Việt</option>' +
            '<option value="tr">🇹🇷 Türkçe</option>' +
            '<option value="pl">🇵🇱 Polski</option>' +
            '<option value="sv">🇸🇪 Svenska</option>' +
            '<option value="cs">🇨🇿 Čeština</option>' +
            '</select>' +
            '<div id="langStatus" style="margin-top:6px;font-size:0.8rem;"></div>' +
            '</div>';

        // Set saved language in dropdown
        setTimeout(function() {
            const sel = document.getElementById('langSelect');
            const saved = localStorage.getItem('btc_lang') || '';
            if (sel) sel.value = saved;
        }, 50);

        // Font Size - merged into Appearance card above

        // Sound settings
        const soundOn = typeof audioEnabled === 'undefined' || audioEnabled;
        const vol = typeof audioVolume !== 'undefined' ? audioVolume : 0.5;
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🔊 Sound</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">' +
            '<span style="color:var(--text);font-size:0.85rem;">Sound Effects</span>' +
            '<button onclick="toggleAudio();showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (soundOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (soundOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (soundOn ? 'ON' : 'OFF') + '</button></div>' +
            '<div style="display:flex;align-items:center;gap:10px;">' +
            '<span style="color:var(--text-muted);font-size:0.8rem;">Volume</span>' +
            '<input type="range" min="0" max="1" step="0.05" value="' + vol + '" oninput="setVolume(this.value)" style="flex:1;accent-color:#f7931a;cursor:pointer;">' +
            '</div></div>';

        // Advanced Prefs
        html += '<button onclick="var p=document.getElementById(\'advPrefsPanel\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';this.querySelector(\'span\').textContent=p.style.display===\'none\'?\'▼\':\'▲\'" style="width:100%;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:6px;">⚙️ Advanced Prefs <span>▼</span></button>';
        html += '<div id="advPrefsPanel" style="display:none;">';

        // Nacho mascot toggle
        const _nachoHiddenPref = localStorage.getItem('btc_nacho_hidden');
        const nachoOn = _nachoHiddenPref !== 'true' && _nachoHiddenPref !== 'user';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🦌 Nacho (Mascot)</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;">' +
            '<span style="color:var(--text);font-size:0.85rem;">Show Nacho</span>' +
            '<button onclick="if(typeof ' + (nachoOn ? 'hideNacho' : 'showNacho') + '===\'function\'){' + (nachoOn ? 'hideNacho()' : 'showNacho()') + '}showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (nachoOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (nachoOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (nachoOn ? 'ON' : 'OFF') + '</button></div>' +
            '<div style="color:var(--text-faint);font-size:0.75rem;margin-top:6px;">Your friendly Bitcoin deer guide. Tap – on him to minimize, then tap 🦌 to bring him back.</div>';

        // Nacho sound toggle
        const nachoSoundOn = localStorage.getItem('btc_nacho_sound') !== 'false';
        html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">' +
            '<span style="color:var(--text);font-size:0.85rem;">Nacho Sounds</span>' +
            '<button onclick="if(typeof toggleNachoSound===\'function\')toggleNachoSound();showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (nachoSoundOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (nachoSoundOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (nachoSoundOn ? 'ON' : 'OFF') + '</button></div>';

        // Nacho friendship level
        if (typeof getNachoFriendship === 'function') {
            var friendship = getNachoFriendship();
            html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">' +
                '<span style="color:var(--text);font-size:0.85rem;">Friendship Level</span>' +
                '<span style="color:var(--accent);font-weight:700;font-size:0.85rem;">' + friendship.emoji + ' ' + friendship.name + '</span></div>';
        }

        // Nacho Mode default
        var nachoModeDefault = localStorage.getItem('btc_nacho_mode_default') === 'true';
        html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;padding-top:10px;border-top:1px solid var(--border);">' +
            '<div><span style="color:var(--text);font-size:0.85rem;">Default to Nacho Mode</span><div style="color:var(--text-faint);font-size:0.7rem;">Open Nacho Mode automatically on site load</div></div>' +
            '<button onclick="var on=localStorage.getItem(\'btc_nacho_mode_default\')===\'true\';localStorage.setItem(\'btc_nacho_mode_default\',on?\'false\':\'true\');showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (nachoModeDefault ? '#22c55e' : 'var(--bg-side)') + ';color:' + (nachoModeDefault ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (nachoModeDefault ? 'ON' : 'OFF') + '</button></div>';

        html += '</div>';

        // Haptic Feedback
        var hapticOn = localStorage.getItem('btc_haptic') !== 'false';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">📳 Haptic Feedback</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;">' +
            '<div><span style="color:var(--text);font-size:0.85rem;">Vibration on actions</span><div style="color:var(--text-faint);font-size:0.7rem;">Vibrate on XP, badges, and button taps</div></div>' +
            '<button onclick="localStorage.setItem(\'btc_haptic\',localStorage.getItem(\'btc_haptic\')===\'false\'?\'true\':\'false\');showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (hapticOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (hapticOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (hapticOn ? 'ON' : 'OFF') + '</button></div></div>';

        // Online Status
        var onlineStatusOn = localStorage.getItem('btc_online_status') !== 'false';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🟢 Online Status</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;">' +
            '<div><span style="color:var(--text);font-size:0.85rem;">Show online status</span><div style="color:var(--text-faint);font-size:0.7rem;">Other users can see when you\'re active</div></div>' +
            '<button onclick="localStorage.setItem(\'btc_online_status\',localStorage.getItem(\'btc_online_status\')===\'false\'?\'true\':\'false\');if(typeof toggleOnlineStatus===\'function\')toggleOnlineStatus();showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (onlineStatusOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (onlineStatusOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (onlineStatusOn ? 'ON' : 'OFF') + '</button></div></div>';

        // Push notification prefs are filled by notifications.js (server-backed).
        html += '<div id="settings-notifications"></div>';

        var pvpPushOn = localStorage.getItem('btc_pvp_push') === '1';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">⚔️ PvP lobby push</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;">' +
            '<div><span style="color:var(--text);font-size:0.85rem;">Lobby push</span><div style="color:var(--text-faint);font-size:0.7rem;">Off unless you turn this on. When on, at most 3 a week.</div></div>' +
            '<button onclick="localStorage.setItem(\'btc_pvp_push\',localStorage.getItem(\'btc_pvp_push\')===\'1\'?\'0\':\'1\');if(window._pvpSyncPushOptIn)window._pvpSyncPushOptIn(localStorage.getItem(\'btc_pvp_push\')===\'1\');showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (pvpPushOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (pvpPushOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (pvpPushOn ? 'ON' : 'OFF') + '</button></div></div>';
        var pvpAlertsMuted = localStorage.getItem('btc_pvp_alerts_muted') === '1';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">⚔️ PvP alerts</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;">' +
            '<div><span style="color:var(--text);font-size:0.85rem;">Mute PvP alerts</span><div style="color:var(--text-faint);font-size:0.7rem;">Hide the in-app lobby popup when someone is waiting</div></div>' +
            '<button onclick="localStorage.setItem(\'btc_pvp_alerts_muted\',localStorage.getItem(\'btc_pvp_alerts_muted\')===\'1\'?\'0\':\'1\');if(window._pvpSyncAlertMute)window._pvpSyncAlertMute(localStorage.getItem(\'btc_pvp_alerts_muted\')===\'1\');showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (pvpAlertsMuted ? '#22c55e' : 'var(--bg-side)') + ';color:' + (pvpAlertsMuted ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (pvpAlertsMuted ? 'ON' : 'OFF') + '</button></div></div>';

        // Signal Ticker
        var _tickerPref = localStorage.getItem('btc_ticker_enabled'); const tickerOn = _tickerPref === null ? (typeof isMobile === 'function' ? !isMobile() : window.innerWidth > 900) : _tickerPref === 'true';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">📡 Signal Ticker</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:10px;">Live Bitcoin price, block height, and curated news headlines scrolling at the top of the screen.</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;">' +
            '<span style="color:var(--text);font-size:0.85rem;">Show Ticker</span>' +
            '<button onclick="if(typeof toggleTickerSetting===\'function\')toggleTickerSetting();else{localStorage.setItem(\'btc_ticker_enabled\',localStorage.getItem(\'btc_ticker_enabled\')===\'true\'?\'false\':\'true\');showSettingsPage(\'prefs\');}" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (tickerOn ? '#22c55e' : 'var(--bg-side)') + ';color:' + (tickerOn ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (tickerOn ? 'ON' : 'OFF') + '</button></div>' +
            '</div>';

        // Timechain TV Settings
        const tctvAuto = localStorage.getItem('btc_tctv_autoplay') !== 'false';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">📺 Timechain TV</div>' +
            '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">' +
            '<div><span style="color:var(--text);font-size:0.85rem;">Autoplay Videos</span><div style="color:var(--text-faint);font-size:0.7rem;">Start video playback immediately on tune-in</div></div>' +
            '<button onclick="localStorage.setItem(\'btc_tctv_autoplay\',localStorage.getItem(\'btc_tctv_autoplay\')===\'false\'?\'true\':\'false\');showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (tctvAuto ? '#22c55e' : 'var(--bg-side)') + ';color:' + (tctvAuto ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (tctvAuto ? 'ON' : 'OFF') + '</button></div>';

        const tctvRemotePersistent = localStorage.getItem('btc_tctv_remote_open') === 'true';
        html += '<div style="display:flex;align-items:center;justify-content:space-between;">' +
            '<div><span style="color:var(--text);font-size:0.85rem;">Persistent Remote</span><div style="color:var(--text-faint);font-size:0.7rem;">Keep the TV remote open by default</div></div>' +
            '<button onclick="localStorage.setItem(\'btc_tctv_remote_open\',localStorage.getItem(\'btc_tctv_remote_open\')===\'true\'?\'false\':\'true\');showSettingsPage(\'prefs\')" style="padding:6px 16px;border:1px solid var(--border);border-radius:8px;background:' + (tctvRemotePersistent ? '#22c55e' : 'var(--bg-side)') + ';color:' + (tctvRemotePersistent ? '#fff' : 'var(--text-muted)') + ';font-size:0.8rem;cursor:pointer;font-family:inherit;font-weight:600;">' + (tctvRemotePersistent ? 'ON' : 'OFF') + '</button></div>' +
            '</div>';

        // Keyboard Shortcuts (collapsible - takes lots of space)
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div onclick="window._expanded_shortcuts=!window._expanded_shortcuts;showSettingsPage(\'prefs\')" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;-webkit-tap-highlight-color:rgba(247,147,26,0.2);">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;">⌨️ Keyboard Shortcuts & Gestures</div>' +
            '<span style="color:var(--text-faint);font-size:1rem;">' + (window._expanded_shortcuts ? '▾' : '▸') + '</span></div>';
        if (window._expanded_shortcuts) {
        html += '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);">' +
            '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.8;">' +
            '<div style="font-size:0.7rem;color:var(--accent);font-weight:700;margin-bottom:4px;">Navigation</div>' +
            '<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin-bottom:10px;">' +
            shortcutRow('H','Home') + shortcutRow('/','Search') + shortcutRow('B','Last topic') +
            shortcutRow('C','Random topic') + shortcutRow('M','Random meme') + shortcutRow('R','Random art') +
            shortcutRow('G','Random graphic') + shortcutRow('T','PlebTalk') + shortcutRow('S','Lightning Mart') +
            shortcutRow('J / K','Scroll ↓↑') + shortcutRow('Space','Page down') +
            '</div>' +
            '<div style="font-size:0.7rem;color:var(--accent);font-weight:700;margin-bottom:4px;">Features</div>' +
            '<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;margin-bottom:10px;">' +
            shortcutRow('N','Nacho Mode') + shortcutRow('X','PVP Mode') + shortcutRow('A','Ask Nacho') +
            shortcutRow('Q','Start quest') + shortcutRow('L','Leaderboard') + shortcutRow('V','Gallery view') +
            '</div>' +
            '<div style="font-size:0.7rem;color:var(--accent);font-weight:700;margin-bottom:4px;">Actions</div>' +
            '<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;">' +
            shortcutRow('F','Save to favorites') + shortcutRow('D','Dark / Light mode') +
            shortcutRow('P','Donate') + shortcutRow('I','Settings') +
            shortcutRow('?','Show shortcuts') + shortcutRow('Esc','Close modals') +
            '</div>' +
            '<div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);">' +
            '<div style="color:var(--accent);font-weight:700;font-size:0.8rem;margin-bottom:8px;">📱 Mobile Gestures</div>' +
            '<div style="display:grid;grid-template-columns:auto 1fr;gap:4px 12px;">' +
            shortcutRow('Swipe →','Previous channel') +
            shortcutRow('Swipe ←','Next channel') +
            shortcutRow('2-finger tap','Nacho Mode') +
            shortcutRow('3-finger tap','Settings') +
            shortcutRow('Long-press logo','Explore Apps') +
            '</div></div>' +
            '</div></div>';
        } // end expanded_shortcuts

        // (Theme moved above)
        html += '</div>'; // close advPrefsPanel

    } else if (settingsTab === 'security') {
        // Basic security info
        html += '<div style="text-align:center;margin-bottom:20px;">' +
            '<div style="font-size:2.5rem;margin-bottom:8px;">🔒</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.2rem;">Security</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;">Protect your account</div></div>';

        // Email, 2FA, Linked Accounts shown by default

        // Email verification status
        const emailVerified = user.emailVerified;
        const hasEmail = user.email || (user.providerData && user.providerData.some(function(p) { return p.providerId === 'password'; }));

        if (hasEmail) {
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Email Verification</div>';
            if (emailVerified) {
                html += '<div style="display:flex;align-items:center;gap:10px;"><span style="color:#22c55e;font-size:1.2rem;">✅</span><div><div style="color:var(--heading);font-weight:600;font-size:0.9rem;">Email verified</div><div style="color:var(--text-muted);font-size:0.8rem;">' + user.email + '</div></div></div>';
            } else {
                html += '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;"><span style="color:#f59e0b;font-size:1.2rem;">⚠️</span><div><div style="color:var(--heading);font-weight:600;font-size:0.9rem;">Email not verified</div><div style="color:var(--text-muted);font-size:0.8rem;">Required for 2FA. Check your inbox or resend below.</div></div></div>' +
                    '<button onclick="sendEmailVerification()" style="width:100%;padding:10px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.85rem;font-weight:600;cursor:pointer;font-family:inherit;">📧 Send Verification Email</button>';
            }
            html += '</div>';
        }

        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:12px;">Two-Factor Authentication</div>';

        // Check if phone MFA is enrolled
        const enrolled = user.multiFactor && user.multiFactor.enrolledFactors && user.multiFactor.enrolledFactors.length > 0;
        if (enrolled) {
            html += '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;"><span style="color:#22c55e;font-size:1.2rem;">✅</span><div><div style="color:var(--heading);font-weight:600;font-size:0.9rem;">2FA is enabled</div><div style="color:var(--text-muted);font-size:0.8rem;">Your account is protected with phone verification</div></div></div>' +
                '<button onclick="disable2FA()" style="width:100%;padding:10px;background:none;border:1px solid #ef4444;border-radius:8px;color:#ef4444;font-size:0.85rem;cursor:pointer;font-family:inherit;">Disable 2FA</button>';
        } else if (!hasEmail) {
            html += '<div style="display:flex;align-items:center;gap:10px;"><span style="color:var(--text-faint);font-size:1.2rem;">🔒</span><div><div style="color:var(--heading);font-weight:600;font-size:0.9rem;">2FA available with email sign-in</div><div style="color:var(--text-muted);font-size:0.8rem;">Link an email from the Sign-in methods card on the Account tab, then you can enable 2FA.</div><button type="button" onclick="goToSignInMethods()" style="margin-top:8px;padding:8px 12px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--accent);font-size:0.8rem;font-weight:700;cursor:pointer;font-family:inherit;">Open Sign-in methods</button></div></div>';
        } else if (!emailVerified) {
            html += '<div style="display:flex;align-items:center;gap:10px;"><span style="color:#f59e0b;font-size:1.2rem;">⚠️</span><div><div style="color:var(--heading);font-weight:600;font-size:0.9rem;">Verify your email first</div><div style="color:var(--text-muted);font-size:0.8rem;">You must verify your email address before you can enable 2FA.</div></div></div>';
        } else {
            // On Safari, reCAPTCHA iframe required for phone auth is blocked by ITP — surface TOTP instead
            var _isSafariCtx = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
            if (_isSafariCtx) {
                html += '<div style="display:flex;align-items:flex-start;gap:10px;padding:12px;background:rgba(251,191,36,0.08);border:1px solid rgba(251,191,36,0.25);border-radius:10px;">' +
                    '<span style="font-size:1.2rem;flex-shrink:0;">⚠️</span>' +
                    '<div><div style="color:var(--heading);font-weight:600;font-size:0.9rem;margin-bottom:4px;">SMS 2FA not supported on Safari</div>' +
                    '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.5;">Safari blocks the verification step required for SMS codes. Use an <strong>authenticator app</strong> instead \u2014 it\'s faster, more secure, and works everywhere. Set it up in the Authenticator App section below.</div></div></div>';
            } else {
                html += '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;"><span style="color:var(--text-faint);font-size:1.2rem;">🔓</span><div><div style="color:var(--heading);font-weight:600;font-size:0.9rem;">2FA is not enabled</div><div style="color:var(--text-muted);font-size:0.8rem;">Add phone verification for extra security</div></div></div>' +
                    '<div id="mfaSetup">' +
                    '<input type="tel" id="mfaPhone" placeholder="Your phone number" style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.9rem;font-family:inherit;outline:none;margin-bottom:8px;">' +
                    '<div style="color:var(--text-faint);font-size:0.75rem;margin-bottom:8px;">US numbers auto-format. International: include country code (e.g. +44...)</div>' +
                    '<button onclick="startMFAEnroll()" style="width:100%;padding:10px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.85rem;font-weight:600;cursor:pointer;font-family:inherit;">Send Verification Code</button>' +
                    '<div id="mfaVerify" style="display:none;margin-top:8px;"><input type="text" id="mfaCode" placeholder="Enter 6-digit code" maxlength="6" style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.9rem;font-family:inherit;outline:none;text-align:center;margin-bottom:8px;">' +
                    '<button onclick="verifyMFACode()" style="width:100%;padding:10px;background:#22c55e;color:#fff;border:none;border-radius:8px;font-size:0.85rem;font-weight:600;cursor:pointer;font-family:inherit;">Verify & Enable 2FA</button></div>' +
                    '<div id="mfaStatus" style="margin-top:6px;font-size:0.8rem;"></div></div>';
            }
        }
        html += '</div>';

        // Authenticator App (TOTP)
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:12px;">Authenticator App</div>' +
            '<div id="totpSection"><div style="color:var(--text-muted);font-size:0.85rem;margin-bottom:10px;">Loading...</div></div></div>';

        // Load TOTP status after render
        setTimeout(loadTotpStatus, 100);

        // Session info
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Session</div>' +
            '<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);"><span style="color:var(--text-muted);font-size:0.85rem;">Last sign-in</span><span style="color:var(--text);font-size:0.85rem;">' + (user.metadata && user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime).toLocaleString() : 'Unknown') + '</span></div>' +
            '<div style="display:flex;justify-content:space-between;padding:8px 0;"><span style="color:var(--text-muted);font-size:0.85rem;">Session timeout</span><span style="color:var(--text);font-size:0.85rem;">30 minutes inactive</span></div>' +
            '</div>';

        // (Removed: password reset button. The site has no email+password sign-in, so a reset email was a dead end.)

        // Advanced Security (Blocked Users + Danger Zone)
        html += '<button onclick="var p=document.getElementById(\'advSecPanel\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';this.querySelector(\'span\').textContent=p.style.display===\'none\'?\'▼\':\'▲\'" style="width:100%;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:6px;">⚙️ Advanced Security <span>▼</span></button>';
        html += '<div id="advSecPanel" style="display:none;">';

        // Blocked Users — load from Firestore for cross-device accuracy
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🚫 Blocked Users</div>' +
            '<div id="blockedUsersList"><div style="color:var(--text-faint);font-size:0.8rem;">Loading...</div></div>' +
            '</div>';

        // Load blocked list from Firestore (source of truth, cross-device)
        setTimeout(function() {
            var container = document.getElementById('blockedUsersList');
            if (!container || !auth || !auth.currentUser || !db) return;
            db.collection('users').doc(auth.currentUser.uid).get().then(function(userDoc) {
                var fsBlocked = (userDoc.exists && userDoc.data().blockedUsers) ? userDoc.data().blockedUsers : [];
                var localBlocked = typeof getBlockedUsers === 'function' ? getBlockedUsers() : [];
                var merged = Array.from(new Set(fsBlocked.concat(localBlocked)));
                if (merged.length === 0) {
                    container.innerHTML = '<div style="color:var(--text-muted);font-size:0.85rem;">No blocked users. 🎉</div>';
                    return;
                }
                container.innerHTML = '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:10px;">' + merged.length + ' blocked user' + (merged.length > 1 ? 's' : '') + '</div><div id="blockedUsersRows"></div>';
                var rowsEl = document.getElementById('blockedUsersRows');
                var loaded = 0;
                var listHtml = '';
                merged.forEach(function(uid) {
                    db.collection('users').doc(uid).get().then(function(doc) {
                        var name = doc.exists ? (doc.data().username || 'Unknown') : 'Deleted User';
                        var safeName = name.replace(/[\'"]/g, '');
                        listHtml += '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;' + (loaded > 0 ? 'border-top:1px solid var(--border);' : '') + '">' +
                            '<span style="color:var(--text);font-size:0.85rem;">' + (typeof escapeHtml === 'function' ? escapeHtml(name) : name) + '</span>' +
                            '<button onclick="if(typeof unblockUser===\'function\'){unblockUser(\'' + uid + '\',\'' + safeName + '\')};setTimeout(function(){showSettingsPage(\'security\')},300)" style="padding:5px 12px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.75rem;cursor:pointer;font-family:inherit;">✅ Unblock</button></div>';
                        loaded++;
                        if (loaded === merged.length && rowsEl) rowsEl.innerHTML = listHtml;
                    }).catch(function() {
                        listHtml += '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--border);">' +
                            '<span style="color:var(--text-faint);font-size:0.85rem;">Unknown User</span>' +
                            '<button onclick="if(typeof unblockUser===\'function\'){unblockUser(\'' + uid + '\')};setTimeout(function(){showSettingsPage(\'security\')},300)" style="padding:5px 12px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.75rem;cursor:pointer;font-family:inherit;">✅ Unblock</button></div>';
                        loaded++;
                        if (loaded === merged.length && rowsEl) rowsEl.innerHTML = listHtml;
                    });
                });
            }).catch(function() {
                var container = document.getElementById('blockedUsersList');
                if (container) container.innerHTML = '<div style="color:var(--text-faint);font-size:0.8rem;">Could not load blocked list.</div>';
            });
        }, 100);

        // Delete Account - Danger Zone
        if (!user.isAnonymous) {
            html += '<div style="background:rgba(239,68,68,0.05);border:2px solid rgba(239,68,68,0.3);border-radius:12px;padding:16px;margin-top:24px;">' +
                '<div style="font-size:0.75rem;color:#ef4444;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;font-weight:800;">⚠️ Danger Zone</div>' +
                '<div style="color:var(--text-muted);font-size:0.85rem;margin-bottom:12px;line-height:1.5;">Account deletion is on the Account tab. You confirm your username there. Sats still on the account are forfeited.</div>' +
                '<button onclick="showSettingsPage(\'account\')" style="width:100%;padding:12px;background:none;border:2px solid #ef4444;border-radius:10px;color:#ef4444;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;" onmouseover="this.style.background=\'rgba(239,68,68,0.1)\'" onmouseout="this.style.background=\'none\'">Delete account</button>' +
                '</div>';
        }
        html += '</div>'; // close advSecPanel

    } else if (settingsTab === 'data') {
        // Refresh data from Firebase - cache for 2 minutes
        var now = Date.now();
        if (typeof auth !== 'undefined' && auth && auth.currentUser && typeof db !== 'undefined' &&
            (!window._statsCache || now - window._statsCacheTime > 120000)) {
            db.collection('users').doc(auth.currentUser.uid).get().then(function(doc) {
                if (doc.exists && currentUser) {
                    const fresh = doc.data();
                    currentUser.points = fresh.points || 0;
                    currentUser.streak = fresh.streak || 0;
                    currentUser.totalVisits = fresh.totalVisits || 0;
                    currentUser.channelsVisited = fresh.channelsVisited || 0;
                    window._statsCache = true;
                    window._statsCacheTime = Date.now();
                    // Re-render if data changed
                    const ptsEl = document.getElementById('statPts');
                    if (ptsEl && ptsEl.textContent !== (fresh.points || 0).toLocaleString()) {
                        showSettingsPage('data');
                    }
                }
            }).catch(function() {});
        }
        const pts = currentUser ? (currentUser.points || 0) : 0;
        const chVisited = currentUser ? (currentUser.channelsVisited || 0) : 0;
        const totalVisits = currentUser ? (currentUser.totalVisits || 0) : 0;
        const streak = currentUser ? (currentUser.streak || 0) : 0;
        const localVisited = JSON.parse(localStorage.getItem('btc_visited_channels') || '[]').length;
        const localFavs = JSON.parse(localStorage.getItem('btc_favs') || '[]').length;
        const hiddenBadges = JSON.parse(localStorage.getItem('btc_hidden_badges') || '[]').length;

        html += '<div style="text-align:center;margin-bottom:16px;">' +
            '<div style="font-size:2rem;margin-bottom:4px;">' + lvl.emoji + '</div>' +
            '<div id="settingsDataXp" style="color:var(--heading);font-weight:700;font-size:1.3rem;">' + pts.toLocaleString() + ' XP</div>' +
            '<div id="settingsDataLevel" style="color:var(--text-muted);font-size:0.85rem;">' + lvl.name + '</div></div>';

        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:12px;">Your Stats</div>';

        function statRow(label, value, icon) {
            return '<div style="display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--border);"><span style="color:var(--text-muted);font-size:0.85rem;">' + icon + ' ' + label + '</span><span style="color:var(--text);font-weight:600;font-size:0.85rem;">' + value + '</span></div>';
        }

        html += '<div id="statPts" style="display:none;">' + pts.toLocaleString() + '</div>';
        html += statRow('Total Points', pts.toLocaleString(), '⭐');
        var freezeCount = currentUser ? (currentUser.streakFreezes || 0) : parseInt(localStorage.getItem('btc_streak_freezes') || '0');
        var bestStreak = currentUser ? (currentUser.bestStreak || streak) : streak;
        if (bestStreak < streak) bestStreak = streak; // safety
        html += statRow('Current Streak', streak + (bestStreak > 0 ? ' (' + bestStreak + ')' : '') + ' days', '🔥');
        html += statRow('🧊 Streak Freezes', freezeCount + ' available', '🧊');
        // Buy Streak Freezes section
        var _tcktCount = currentUser ? (currentUser.orangeTickets || 0) : 0;
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:14px;">';
        html += '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🧊 Buy Streak Freezes</div>';
        html += '<div style="font-size:0.78rem;color:var(--text-muted);margin-bottom:10px;">Protect your streak - freezes auto-activate when you miss a day. You have <strong>' + _tcktCount + ' 🏟️ Orange Tickets</strong>.</div>';
        html += '<div style="display:flex;gap:8px;flex-wrap:wrap;">';
        html += '<button onclick="_buyStreakFreeze(1)" style="flex:1;min-width:120px;padding:10px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.4);border-radius:10px;color:var(--accent);font-weight:700;font-size:0.8rem;cursor:pointer;font-family:inherit;">Buy 1 Freeze<br><span style="font-size:0.7rem;font-weight:400;">' + (typeof _nookPrice === 'function' ? _nookPrice('streak_freeze') : 6) + ' 🏟️ tickets</span></button>';
        html += '<button onclick="_buyStreakFreeze(3)" style="flex:1;min-width:120px;padding:10px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.4);border-radius:10px;color:var(--accent);font-weight:700;font-size:0.8rem;cursor:pointer;font-family:inherit;">Buy 3 Freezes<br><span style="font-size:0.7rem;font-weight:400;">' + (typeof _nookPrice === 'function' ? _nookPrice('streak_freeze_3') : 15) + ' 🏟️ tickets</span></button>';
        html += '</div></div>';
        html += statRow('Total Site Visits', totalVisits, '👁️');
        html += statRow('Topics Explored', Math.max(chVisited, localVisited) + ' / ' + Object.keys(CHANNELS).length, '🗺️');
        html += statRow('Saved Favorites', localFavs, '⭐');
        html += statRow('Hidden Badges Found', hiddenBadges + ' / ' + (typeof HIDDEN_BADGES !== 'undefined' ? HIDDEN_BADGES.length : 8), '🏅');
        var _scholarYes = !!(currentUser && (currentUser.certPassed_prop === true || currentUser.certPassed_tech === true));
        if (!_scholarYes) {
            try { _scholarYes = localStorage.getItem('btc_scholar_passed') === 'true'; } catch (_e) {}
        }
        var _scholarLabel = _scholarYes
            ? ('✅ Yes' + (currentUser && currentUser.certPassed_prop && currentUser.certPassed_tech ? ' (Scholar + Protocol Expert)' : (currentUser && currentUser.certPassed_tech ? ' (Protocol Expert)' : (currentUser && currentUser.certPassed_prop ? ' (Bitcoin Scholar)' : ''))))
            : '❌ Not yet';
        html += statRow('Scholar Certified', _scholarLabel, '🎓');
        html += statRow('Orange Tickets', (currentUser ? currentUser.orangeTickets || 0 : 0), '<svg viewBox="0 0 24 24" style="width:1em;height:1em;vertical-align:-0.15em;display:inline-block"><path fill="#f7931a" d="M22 10V6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v4c1.1 0 2 .9 2 2s-.9 2-2 2v4c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2v-4c-1.1 0-2-.9-2-2s.9-2 2-2z"/></svg>');
        // PVP Stats
        var _pvpW = currentUser ? (currentUser.pvpWins || 0) : 0;
        var _pvpL = currentUser ? (currentUser.pvpLosses || 0) : 0;
        var _pvpT = _pvpW + _pvpL;
        var _pvpPct = _pvpT > 0 ? Math.round((_pvpW / _pvpT) * 100) : 0;
        if (_pvpT > 0) {
            html += statRow('PVP Record', _pvpW + 'W - ' + _pvpL + 'L', '⚔️');
            html += statRow('PVP Win Rate', _pvpPct + '%', '📊');
        } else {
            html += statRow('PVP Record', 'No battles yet - <a href="#" onclick="event.preventDefault();hideUsernamePrompt();enterPVPMode();" style="color:var(--accent);">Enter PVP Lobby</a>', '⚔️');
        }
        // Prediction stats come from prediction_stats/{uid}, not users['predictions.total'].
        html += '<div id="settingsPredStats"></div>';
        fillSettingsPred = function() {
            var paint = function(stats) {
                var node = document.getElementById('settingsPredStats');
                if (!node) return;
                var total = stats ? (Number(stats.predTotal) || 0) : 0;
                var correct = stats ? (Number(stats.predCorrect) || 0) : 0;
                var best = stats ? (Number(stats.predBestStreak) || 0) : 0;
                if (!total) {
                    node.innerHTML = statRow('Predictions', '<a href="#" onclick="event.preventDefault();hideUsernamePrompt();showPricePrediction();" style="color:var(--accent);">Make your first prediction →</a>', '📈');
                    return;
                }
                var pct = Math.round((correct / total) * 100);
                var rows = statRow('Predictions', total + ' total · ' + correct + ' correct', '📈');
                rows += statRow('Prediction Accuracy', pct + '%', '🎯');
                if (best > 0) rows += statRow('Best Prediction Streak', best + ' in a row', '🔥');
                node.innerHTML = rows;
            };
            if (typeof window._loadMyPredictionStats === 'function') window._loadMyPredictionStats(paint);
            else paint(null);
        };
        // ---- Enhanced Stats ----
        // Time on site (approximate from session starts)
        var _totalSessions = currentUser ? (currentUser.totalVisits || 0) : 0;
        var _estMinutes = _totalSessions * 8; // estimate 8 min avg session
        var _timeStr = _estMinutes >= 60 ? Math.floor(_estMinutes / 60) + 'h ' + (_estMinutes % 60) + 'm' : _estMinutes + ' min';
        html += statRow('Est. Time Learning', _timeStr, '⏱️');

        // Chat messages
        var _chatMsgs = parseInt(localStorage.getItem('btc_chat_msgs') || '0');
        if (_chatMsgs > 0) html += statRow('Chat Messages Sent', _chatMsgs, '💬');

        // DMs sent
        var _dmsSent = parseInt(localStorage.getItem('btc_dms_sent') || '0');
        if (_dmsSent > 0) html += statRow('DMs Sent', _dmsSent, '✉️');

        // Tips given/received
        var _tipsSent = parseInt(localStorage.getItem('btc_tips_sent') || '0');
        var _tipsReceived = (typeof tipsReceivedCount === 'function')
            ? tipsReceivedCount()
            : (parseInt((typeof currentUser !== 'undefined' && currentUser && currentUser.tipsReceived) || '0') || 0);
        var _tipsSatsSent = parseInt(localStorage.getItem('btc_tips_total_sats') || '0');
        if (_tipsSent > 0 || _tipsReceived > 0) {
            html += statRow('Tips Given', _tipsSent + (_tipsSatsSent > 0 ? ' (' + _tipsSatsSent.toLocaleString() + ' sats)' : ''), '⚡');
            html += statRow('Tips Received', _tipsReceived, '🙏');
        }

        // Spin wheel stats
        var _spinCount = parseInt(localStorage.getItem('btc_spin_count') || '0');
        if (_spinCount > 0) html += statRow('Daily Spins', _spinCount + ' total', '🎡');

        // TCTV watch time
        var _tctvMinutes = parseInt(localStorage.getItem('btc_tctv_watch_time') || '0');
        if (_tctvMinutes > 0) {
            var _tctvStr = _tctvMinutes >= 60 ? Math.floor(_tctvMinutes / 60) + 'h ' + (_tctvMinutes % 60) + 'm' : _tctvMinutes + ' min';
            html += statRow('Timechain TV Watched', _tctvStr, '📺');
        }

        // Beats interactions
        var _beatsUploads = parseInt(localStorage.getItem('btc_beats_uploads') || '0');
        if (_beatsUploads > 0) html += statRow('Songs Uploaded', _beatsUploads, '🎵');

        // DJ stats
        var _djSets = parseInt(localStorage.getItem('btc_dj_sets') || '0');
        if (_djSets > 0) html += statRow('DJ Sets', _djSets, '🎧');

        // Referrals
        var _referralCount = currentUser ? (currentUser.referralCount || 0) : 0;
        if (_referralCount > 0) html += statRow('Friends Referred', _referralCount, '🔗');

        // Badges earned count
        var _badgeCount = typeof earnedBadges !== 'undefined' ? earnedBadges.size || 0 : JSON.parse(localStorage.getItem('btc_badges') || '[]').length;
        // BADGE_DEFS = 190 static badges. Dynamic per-action FLEX badges: 20 actions × 8 milestones = 160.
        var _totalBadges = (typeof BADGE_DEFS !== 'undefined' ? BADGE_DEFS.length : 190) +
            (typeof FLEX_ACTIONS !== 'undefined' && typeof FLEX_BADGE_MILESTONES !== 'undefined' ? FLEX_ACTIONS.length * FLEX_BADGE_MILESTONES.length : 160);
        html += statRow('Badges Earned', _badgeCount + ' / ' + _totalBadges, '🏅');

        // Reading progress
        try {
            var _readProg = JSON.parse(localStorage.getItem('btc_channel_progress') || '{}');
            var _readComplete = Object.values(_readProg).filter(function(v) { return v >= 100; }).length;
            var _readStarted = Object.keys(_readProg).length;
            if (_readStarted > 0) html += statRow('Topics Read (100%)', _readComplete + ' complete, ' + _readStarted + ' started', '📖');
        } catch(e) {}

        if (typeof getNachoFriendship === 'function') {
            var f = getNachoFriendship();
            var interactions = parseInt(localStorage.getItem('btc_nacho_interactions') || '0');
            html += statRow('Nacho Friendship', f.emoji + ' ' + f.name + ' (' + interactions + ' interactions)', '🦌');
        }

        html += '</div>';

        // Cosmetics panel in Settings Data tab
        var _settCosmetics = (typeof currentUser !== 'undefined' && currentUser) ? (currentUser.ownedCosmetics || []) : [];
        if (_settCosmetics.length > 0) {
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">';
            html += '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:12px;">✨ Your Cosmetics</div>';
            if (_settCosmetics.indexOf('pinned_badge') !== -1) {
                var _pinnedId = (typeof currentUser !== 'undefined' && currentUser) ? (currentUser.pinnedBadgeId || '') : '';
                var _pinnedLabel = 'None selected';
                if (_pinnedId && typeof BADGE_DEFS !== 'undefined') {
                    for (var _sbi = 0; _sbi < BADGE_DEFS.length; _sbi++) {
                        if (BADGE_DEFS[_sbi].id === _pinnedId) { _pinnedLabel = BADGE_DEFS[_sbi].emoji + ' ' + escapeHtml(BADGE_DEFS[_sbi].name); break; }
                    }
                }
                html += '<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);"><span style="color:var(--text-muted);font-size:0.85rem;">📌 Pinned Badge: <strong style="color:var(--text);">' + _pinnedLabel + '</strong></span>' +
                    '<button onclick="if(typeof window._showPinnedBadgeSelector===\'function\')window._showPinnedBadgeSelector()" style="padding:5px 12px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.3);border-radius:8px;font-size:0.75rem;color:#f7931a;font-weight:700;cursor:pointer;font-family:inherit;">Change →</button></div>';
            }
            if (_settCosmetics.indexOf('chat_flair') !== -1) {
                var _flairEmoji = (typeof currentUser !== 'undefined' && currentUser && currentUser.chatFlairEmoji) ? currentUser.chatFlairEmoji : '🔥';
                html += '<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);"><span style="color:var(--text-muted);font-size:0.85rem;">🔥 Chat Flair: <strong style="color:var(--text);">' + _flairEmoji + '</strong></span>' +
                    '<button onclick="if(typeof window._showChatFlairPicker===\'function\')window._showChatFlairPicker()" style="padding:5px 12px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.3);border-radius:8px;font-size:0.75rem;color:#f7931a;font-weight:700;cursor:pointer;font-family:inherit;">Change →</button></div>';
            }
            if (_settCosmetics.indexOf('profile_frame') !== -1) {
                html += '<div style="padding:10px 0;border-bottom:1px solid var(--border);color:var(--text-muted);font-size:0.85rem;">🧓 Profile Frame: <strong style="color:#f7931a;">Active - orange glow on your rank card</strong></div>';
            }
            if (_settCosmetics.indexOf('nacho_skin_nook') !== -1) {
                html += '<div style="padding:10px 0;color:var(--text-muted);font-size:0.85rem;">🦌 Nacho Skin: <strong style="color:#f7931a;">Active - golden avatar in chat &amp; profile</strong></div>';
            }
            html += '</div>';
        }

        // Nacho Analytics (collapsible)
        if (typeof getNachoAnalytics === 'function') {
            var na = getNachoAnalytics();
            if (na.total > 0) {
                html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                    '<div onclick="window._expanded_analytics=!window._expanded_analytics;showSettingsPage(\'data\')" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;-webkit-tap-highlight-color:rgba(247,147,26,0.2);">' +
                    '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;">📊 ' + escapeHtml(nickname) + ' Q&A Analytics</div>' +
                    '<span style="color:var(--text-faint);font-size:1rem;">' + (window._expanded_analytics ? '▾' : '▸') + '</span></div>';
                if (!window._expanded_analytics) {
                    html += '</div>';
                } else {
                html += '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);">';

                // Satisfaction
                if (na.satisfaction !== null) {
                    var satColor = na.satisfaction >= 80 ? '#22c55e' : (na.satisfaction >= 50 ? '#f7931a' : '#ef4444');
                    html += statRow('Answer Satisfaction', '<span style="color:' + satColor + ';">' + na.satisfaction + '%</span> (' + na.upvotes + '👍 / ' + na.downvotes + '👎)', '📊');
                }

                html += statRow('Total Questions', na.total, '💬');
                html += statRow('Missed/Fallback', na.missCount, '❓');

                // Answer sources
                if (na.sources && Object.keys(na.sources).length > 0) {
                    var srcLabels = { kb: 'Knowledge Base', ai: 'AI (Llama)', offtopic: 'Off-topic', fallback: 'Fallback', safety: 'Safety', unknown: 'Other' };
                    var srcHtml = '';
                    for (var src in na.sources) {
                        srcHtml += '<span style="display:inline-block;padding:3px 8px;margin:2px;background:var(--bg-side);border:1px solid var(--border);border-radius:6px;font-size:0.75rem;color:var(--text-muted);">' + (srcLabels[src] || src) + ': ' + na.sources[src] + '</span>';
                    }
                    html += '<div style="padding:8px 0;border-bottom:1px solid var(--border);"><div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:4px;">📡 Answer Sources</div>' + srcHtml + '</div>';
                }

                // Top topics
                var topicEntries = Object.entries(na.topics).sort(function(a,b) { return b[1] - a[1]; }).slice(0, 8);
                if (topicEntries.length > 0) {
                    var topicEmojis = { lightning:'⚡', mining:'⛏️', wallets:'💼', basics:'📘', security:'🔒', privacy:'🕵️', economics:'📈', altcoins:'🪙', technical:'⚙️', history:'📜', price:'💰', layer2:'🔗', culture:'🎭', regulation:'⚖️', onboarding:'🚀', other:'❓' };
                    var topHtml = '';
                    for (var ti = 0; ti < topicEntries.length; ti++) {
                        var tn = topicEntries[ti][0];
                        var tc = topicEntries[ti][1];
                        topHtml += '<div style="display:flex;justify-content:space-between;align-items:center;padding:4px 0;"><span style="color:var(--text-muted);font-size:0.8rem;">' + (topicEmojis[tn] || '❓') + ' ' + tn.charAt(0).toUpperCase() + tn.slice(1) + '</span><span style="color:var(--text);font-weight:600;font-size:0.8rem;">' + tc + '</span></div>';
                    }
                    html += '<div style="padding:8px 0;"><div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:4px;">🔥 Top Topics</div>' + topHtml + '</div>';
                }

                html += '</div></div>';
                }
            }
        }

        // Nacho Nickname (first - let user name their Nacho)
        var nickname = localStorage.getItem('btc_nacho_nickname') || 'Nacho';
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🏷️ Name Your Buck</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:10px;">Currently: <strong style="color:var(--accent);">' + escapeHtml(nickname) + '</strong></div>' +
            '<div>' +
            '<input type="text" id="nachoNicknameInput" value="' + escapeHtml(nickname) + '" maxlength="20" placeholder="Type a new name..." style="width:100%;padding:12px 14px;background:rgba(30,41,59,1);border:2px solid #475569;border-radius:10px;color:#f8fafc;font-size:1rem;font-family:inherit;outline:none;box-sizing:border-box;-webkit-appearance:none;margin-bottom:8px;" onfocus="this.style.borderColor=\'#f7931a\';this.select()" onblur="this.style.borderColor=\'var(--border)\'">' +
            '<button onclick="var n=document.getElementById(\'nachoNicknameInput\').value.trim();if(n)setNachoNickname(n)" style="width:100%;padding:12px 20px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;">Save</button>' +
            '</div></div>';

        // Nacho Story (highlighted - right under name)
        if (typeof getNachoStoryProgress === 'function') {
            var storyProg = getNachoStoryProgress();
            var storyTotal = (typeof window.NACHO_STORY_TOTAL === 'number') ? window.NACHO_STORY_TOTAL : 7;
            var storyComplete = storyProg >= storyTotal;
            var storyNickname = escapeHtml(nickname);
            html += '<div style="background:linear-gradient(135deg,rgba(247,147,26,0.08),rgba(234,88,12,0.04));border:2px solid rgba(247,147,26,0.3);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">' +
                    '<span style="font-size:1.4rem;">📖</span>' +
                    '<div><div style="font-size:0.9rem;font-weight:800;color:var(--heading);">' + storyNickname + '\'s Story</div>' +
                    '<div style="font-size:0.7rem;color:var(--text-faint);">' + (storyComplete ? '✅ Complete!' : 'A new chapter unlocks every day!') + '</div></div>' +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">' +
                '<div style="flex:1;background:var(--bg-side);border-radius:8px;height:10px;overflow:hidden;"><div style="height:100%;background:linear-gradient(90deg,#f7931a,#ea580c);width:' + Math.round(storyProg / storyTotal * 100) + '%;border-radius:8px;transition:0.5s;"></div></div>' +
                '<span style="color:var(--accent);font-size:0.85rem;font-weight:700;">' + storyProg + '/' + storyTotal + '</span>' +
                '</div>' +
                '<button onclick="hideUsernamePrompt();setTimeout(function(){if(typeof showNachoStory===\'function\')showNachoStory()},300)" style="width:100%;padding:12px;background:linear-gradient(135deg,#f7931a,#ea580c);color:#fff;border:none;border-radius:10px;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;box-shadow:0 4px 15px rgba(247,147,26,0.3);">' + (storyComplete ? '📖 Re-read ' + storyNickname + '\'s Adventure' : '📖 Read Next Chapter →') + '</button>' +
                '</div>';
        }

        // Nacho's Closet (collapsible)
        if (typeof renderNachoClosetUI === 'function') {
            if (typeof window._expanded_closet === 'undefined') window._expanded_closet = false;
            if (window._pendingClosetScroll) window._expanded_closet = true;
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                '<div onclick="window._expanded_closet=!window._expanded_closet;showSettingsPage(\'data\')" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;-webkit-tap-highlight-color:rgba(247,147,26,0.2);">' +
                '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;">👗 ' + escapeHtml(nickname) + '\'s Closet</div>' +
                '<span style="color:var(--text-faint);font-size:1rem;">' + (window._expanded_closet ? '▾' : '▸') + '</span></div>';
            if (window._expanded_closet) {
                html += '<div id="nachoClosetContainer" style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);"></div>';
            }
            html += '</div>';
        }

        // Sticker Book (collapsible)
        if (typeof renderStickerBook === 'function') {
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                '<div onclick="window._expanded_stickers=!window._expanded_stickers;showSettingsPage(\'data\')" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;-webkit-tap-highlight-color:rgba(247,147,26,0.2);">' +
                '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;">🎨 Sticker Book</div>' +
                '<span style="color:var(--text-faint);font-size:1rem;">' + (window._expanded_stickers ? '▾' : '▸') + '</span></div>';
            if (window._expanded_stickers) {
                html += '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);">' + renderStickerBook() + '</div>';
            }
            html += '</div>';
        }

        // Privacy note
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">🔒 Privacy</div>' +
            '<div style="color:var(--text);font-size:0.85rem;line-height:1.6;">' +
            '<strong style="color:#22c55e;">We do not sell, share, or monetize your data. Ever.</strong><br>' +
            'The only data we store is your username, points, and progress - just enough to power your experience. No tracking, no ads, no third-party analytics. Your data is yours.</div></div>';

        // Orange Tickets section (collapsible)
        html += '<button onclick="var p=document.getElementById(\'ticketsPanel\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';this.querySelector(\'span\').textContent=p.style.display===\'none\'?\'▼\':\'▲\'" style="width:100%;padding:12px;background:linear-gradient(135deg,rgba(247,147,26,0.08),rgba(234,88,12,0.04));border:2px solid rgba(247,147,26,0.2);border-radius:10px;color:var(--accent);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:6px;"><span style="filter:hue-rotate(30deg) saturate(1.5);">🎫</span> Orange Tickets & Referrals <span>▼</span></button>';
        html += '<div id="ticketsPanel" style="display:none;">';
        if (!user || user.isAnonymous) {
            html += '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:0.85rem;">Sign in to start earning Orange Tickets!</div>';
        } else {
            html += typeof renderTicketsSection === 'function' ? renderTicketsSection() : '';
            html += typeof renderReferralSection === 'function' ? renderReferralSection() : '';
            html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
                '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">How to Earn Tickets</div>' +
                '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.8;">' +
                '<strong style="color:var(--text);">📅 Daily Login:</strong> +1 ticket just for visiting.<br>' +
                '<strong style="color:var(--text);">🎡 Spin the Wheel:</strong> Spin daily for bonus tickets!<br>' +
                '<strong style="color:var(--text);">👥 Referrals:</strong> Earn <strong style="color:var(--accent);">50 tickets</strong> per friend who signs up and reaches ' + referralPointsLabel() + ' points (Scholar exam points don\'t count).<br>' +
                '<strong style="color:var(--text);">🏅 Badges:</strong> Unlock at 25 🐟, 50 🦈, and 100 🐋 tickets.<br>' +
                '<strong style="color:var(--text);">⭐ Bonus:</strong> Each ticket = +5 XP towards your rank.<br>' +
                '<strong style="color:#eab308;">🏆 Giveaways:</strong> More tickets = higher chance of winning sats!' +
                '</div></div>';
        }
        html += '</div>';

        // Advanced Stats section
        html += '<button onclick="var p=document.getElementById(\'advStatsPanel\');p.style.display=p.style.display===\'none\'?\'block\':\'none\';this.querySelector(\'span\').textContent=p.style.display===\'none\'?\'▼\':\'▲\'" style="width:100%;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:12px;display:flex;align-items:center;justify-content:center;gap:6px;">⚙️ Advanced Stats <span>▼</span></button>';
        html += '<div id="advStatsPanel" style="display:none;">';

        // Export data
        html += '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Your Data</div>' +
            '<button onclick="exportUserData()" style="width:100%;padding:10px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">📥 Export My Data</button>' +
            '<button onclick="showDeleteAccountConfirm()" style="width:100%;padding:10px;background:none;border:1px solid #ef4444;border-radius:8px;color:#ef4444;font-size:0.85rem;cursor:pointer;font-family:inherit;">🗑️ Delete My Account</button>' +
            '</div>';
        html += '</div>'; // close advStatsPanel
    }

    html += '<span class="skip" onclick="hideUsernamePrompt()" style="color:var(--text-faint);font-size:0.85rem;margin-top:12px;cursor:pointer;display:block;text-align:center;">Close</span>';
    box.innerHTML = html;
    if (settingsTab === 'sats' && typeof window.syncEarnXpDisclosures === 'function') window.syncEarnXpDisclosures();
    if (settingsTab === 'prefs') {
        var modePicker = document.getElementById('experienceModePicker');
        if (modePicker && typeof window.bqFillModePicker === 'function') {
            window.bqFillModePicker(modePicker, {
                onPick: function (id) { if (typeof window._changeExperienceMode === 'function') window._changeExperienceMode(id); }
            });
        }
    }
    if (typeof window._applyWhatsNew === 'function') window._applyWhatsNew();
    if (settingsTab === 'account') mountAccountGoogleLinkButton();
    var shownLn = (typeof currentUser !== 'undefined' && currentUser) ? (currentUser.lightningAddress || currentUser.lightning || currentUser.lnAddress || '') : '';
    var profileLn = document.getElementById('profileLnReadonly');
    var satsLn = document.getElementById('satsLnReadonly');
    if (profileLn) profileLn.textContent = shownLn;
    if (satsLn) satsLn.textContent = shownLn;
    modal.classList.add('open');
    if (settingsTab === 'prefs') {
        setTimeout(function() {
            var fill = function() {
                if (typeof window.renderNotificationSettings !== 'function') return;
                window.renderNotificationSettings();
                if (window._highlightNotifSettings) {
                    window._highlightNotifSettings = false;
                    var sec = document.getElementById('settings-notifications');
                    if (sec) {
                        sec.classList.add('notif-flash');
                        try { sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { sec.scrollIntoView(true); }
                    }
                }
            };
            if (typeof window.renderNotificationSettings === 'function') {
                fill();
                return;
            }
            var s = document.createElement('script');
            s.src = 'notifications.js?v=20261209_v2801';
            s.onload = fill;
            document.body.appendChild(s);
        }, 0);
    }
    if (fillSettingsPred) fillSettingsPred();

    if (settingsTab === 'prefs') {
        setTimeout(function () {
            var open = false;
            try {
                if (sessionStorage.getItem('btc_open_privacy_choices') === '1') {
                    sessionStorage.removeItem('btc_open_privacy_choices');
                    open = true;
                }
            } catch (e) {}
            var sec = document.getElementById('bqPrivacyChoices');
            if (open && sec) {
                try { sec.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e2) { try { sec.scrollIntoView(true); } catch (e3) {} }
            }
            if (window.bqAds && typeof window.bqAds.updatePrivacyChoicesUi === 'function') window.bqAds.updatePrivacyChoicesUi();
        }, 0);
    }

    // Auto-focus key inputs after render
    setTimeout(function() {
        if (settingsTab === 'account') {
            // Focus country input if empty (nudge to fill), else username field if visible
            var _cInp = document.getElementById('countryInput');
            var _uInp = document.getElementById('newUsername');
            if (_cInp && !_cInp.value) { _cInp.focus(); }
            else if (_uInp && document.activeElement !== _uInp) { /* don't steal focus from username, let user scroll to it */ }
        }
    }, 150);

    // Load sats history if on sats tab
    if (settingsTab === 'sats' && typeof loadSatsHistory === 'function') {
        setTimeout(loadSatsHistory, 100);
    }

    // Load gifts (now nested in Peers/Gifts under account tab)
    if (settingsTab === 'account') {
        setTimeout(function() {
            if (typeof window.renderGiftsSettingsTab === 'function') {
                window.renderGiftsSettingsTab();
            }
            if (window._isAdminClaim === true && typeof window.renderCipherWinsAdmin === 'function') {
                window.renderCipherWinsAdmin('cipherWinsAdmin');
            }
            if (window._isAdminClaim === true && typeof window.renderFactionPrizeAdmin === 'function') {
                window.renderFactionPrizeAdmin('factionPrizeAdmin');
            }
            if (window._isAdminClaim === true && typeof window.renderFaucetAbuseAdmin === 'function') {
                window.renderFaucetAbuseAdmin('faucetAbuseAdmin');
            }
            // Populate badge on the Peers/Gifts button (waiting gifts + keys held + ciphers)
            var _giftBadge = document.getElementById('peersGiftsBadge');
            if (_giftBadge && typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous && typeof db !== 'undefined') {
                var _uid = auth.currentUser.uid;
                Promise.all([
                    db.collection('gifts').where('ownerId','==',_uid).where('status','in',['unopened','inventory','sent']).limit(40).get(),
                    db.collection('keys').where('ownerId','==',_uid).where('status','in',['inventory','sent']).limit(50).get(),
                    db.collection('locked_ciphers').where('ownerId','==',_uid).where('status','==','inventory').limit(50).get(),
                ]).then(function(results) {
                    var el = document.getElementById('peersGiftsBadge');
                    if (!el) return;
                    var giftCount   = results[0].size;
                    var keyCount    = results[1].size;
                    var cipherCount = results[2].size;
                    var parts = [];
                    if (giftCount   > 0) parts.push('🎁 ' + giftCount);
                    if (keyCount    > 0) parts.push('🔑 ' + keyCount);
                    if (cipherCount > 0) parts.push('🔒 ' + cipherCount);
                    if (parts.length > 0) {
                        el.innerHTML = ' <span style="display:inline-block;background:rgba(247,147,26,0.15);border:1px solid rgba(247,147,26,0.35);border-radius:10px;padding:1px 7px;font-size:0.72rem;color:#f7931a;font-weight:800;">' + parts.join(' · ') + '</span>';
                    }
                }).catch(function(){});
            }
        }, 100);
    }

    // Wire up charity donate helpers for the Sats > Donate sub-tab
    if (settingsTab === 'sats') {
        // Populate recent donations list if we're on the donate sub-tab
        if ((window._satsSubTab || 'claim') === 'donate') {
            // Ensure quests.js is loaded (hosts _patchCharityRecent + charity listeners)
            var _ensureCharityReady = function() {
                // Start listeners if not already running
                if (typeof _setupCharityListeners === 'function' && !_charityRecentUnsub) {
                    _setupCharityListeners(null);
                }
                if (typeof _patchCharityRecent === 'function') {
                    // Patch immediately if we already have data
                    if (typeof _charityRecent !== 'undefined' && _charityRecent.length > 0) {
                        _patchCharityRecent();
                    }
                    // Retry at 800ms and 2500ms — Firestore snapshot may take >600ms on slow connections
                    setTimeout(function() {
                        if (window._satsSubTab === 'donate' && typeof _patchCharityRecent === 'function') _patchCharityRecent();
                    }, 800);
                    setTimeout(function() {
                        if (window._satsSubTab === 'donate' && typeof _patchCharityRecent === 'function') _patchCharityRecent();
                    }, 2500);
                }
            };
            if (typeof _patchCharityRecent !== 'function') {
                // quests.js not loaded yet — inject script tag then retry
                var _qScript = document.querySelector('script[src*="quests.js"]');
                if (!_qScript) {
                    var _qs = document.createElement('script');
                    var _qv = (document.querySelector('script[src*="quests.js?"]') || {src:''}).src.split('?v=')[1] || '';
                    _qs.src = 'quests.js' + (_qv ? '?v=' + _qv : '');
                    _qs.onload = function() { setTimeout(_ensureCharityReady, 300); };
                    document.head.appendChild(_qs);
                } else {
                    // Script tag exists but still loading — wait
                    setTimeout(_ensureCharityReady, 1000);
                }
            } else {
                _ensureCharityReady();
            }
        }
        window._toggleSatsCharityNote = function() {
            var n = document.getElementById('satsCharityNote');
            var arr = document.getElementById('satsCharityNoteArrow');
            if (!n) return;
            var open = n.style.display !== 'none';
            n.style.display = open ? 'none' : 'block';
            if (arr) arr.textContent = open ? '\u25bc' : '\u25b2';
        };
        window._satsCharitySetAmt = function(amt) {
            var inp = document.getElementById('satsCharityAmtInput');
            if (inp) inp.value = amt > 0 ? amt : '';
        };
        window._satsCharitySubmit = function() {
            if (typeof firebase === 'undefined' || !firebase.functions) return;
            var inp = document.getElementById('satsCharityAmtInput');
            var amt = parseInt(inp ? inp.value : '') || 0;
            var avail = typeof currentUser !== 'undefined' && currentUser
                ? Math.max(0, spendableXp(currentUser)) : 0;
            if (!amt || amt < 1) { if (typeof showToast === 'function') showToast('Enter a valid amount'); return; }
            if (avail <= 0) {
                if (typeof showToast === 'function') showToast('\u26a0\ufe0f No XP available to donate. Keep earning!', 5000);
                return;
            }
            if (amt > avail) {
                if (typeof showToast === 'function') showToast('\u26a0\ufe0f Max you can donate is ' + avail.toLocaleString() + ' XP \u2014 input adjusted.', 4000);
                var _inp2 = document.getElementById('satsCharityAmtInput');
                if (_inp2) _inp2.value = avail;
                return;
            }
            var anon = document.getElementById('satsCharityAnonToggle') ? document.getElementById('satsCharityAnonToggle').checked : false;
            var btn = document.querySelector('[onclick="window._satsCharitySubmit()"]');
            if (btn) { btn.disabled = true; btn.textContent = 'Donating...'; }
            firebase.functions().httpsCallable('donatePoints')({ amount: amt, anonymous: anon })
                .then(function(result) {
                    try {
                        if (typeof currentUser !== 'undefined' && currentUser) {
                            currentUser.pointsDonated = (currentUser.pointsDonated || 0) + amt;
                            if (result.data && result.data.bonusPts) currentUser.points = (currentUser.points || 0) + result.data.bonusPts;
                        }
                        var badgeMsg = result.data && result.data.newBadges && result.data.newBadges.length > 0
                            ? ' +' + result.data.newBadges.length + ' badge' + (result.data.newBadges.length > 1 ? 's' : '') + ' unlocked!' : '';
                        var ticketMsg = result.data && result.data.donationTicket > 0 ? ' 🎫 +1 ticket!' : '';
                        if (typeof showToast === 'function') showToast('❤️ Thank you! ' + amt.toLocaleString() + ' XP donated (' + amt.toLocaleString() + ' sats pledged to charity).' + badgeMsg + ticketMsg, 5000);
                        if (result.data && result.data.donationTicket > 0 && typeof currentUser !== 'undefined' && currentUser) {
                            currentUser.orangeTickets = (currentUser.orangeTickets || 0) + 1;
                            if (typeof updateRankUI === 'function') updateRankUI();
                        }
                        if (typeof window._charityThankYou === 'function') window._charityThankYou(amt, result.data && result.data.newBadges || [], result.data && result.data.bonusPts || 0);
                        if (typeof window._charityStatsLoaded !== 'undefined') window._charityStatsLoaded = false;
                        var _avEl = document.querySelector('#settingsModal [data-sats-charity-avail]');
                        if (_avEl) {
                            var _newAvail = Math.max(0, spendableXp(currentUser));
                            _avEl.textContent = '\u2764\ufe0f ' + _newAvail.toLocaleString() + ' XP';
                        }
                        var _donEl = document.querySelector('#settingsModal [data-sats-donated-total]');
                        if (_donEl) _donEl.textContent = (currentUser.pointsDonated||0).toLocaleString() + ' XP already donated \u2014 thank you! \u2764\ufe0f';
                        if (typeof _patchCharityRecent === 'function') _patchCharityRecent();
                        var _inp3 = document.getElementById('satsCharityAmtInput');
                        if (_inp3) _inp3.value = '';
                    } catch (_uiErr) {
                        if (typeof showToast === 'function') showToast('❤️ Donation saved. Refresh if the totals look stale.', 4000);
                    }
                    if (btn) { btn.disabled = false; btn.textContent = '\u2764\ufe0f Donate XP for Charity'; }
                })
                .catch(function(e) {
                    if (btn) { btn.disabled = false; btn.textContent = '\u2764\ufe0f Donate XP for Charity'; }
                    var _errMsg = (typeof friendlyCallableError === 'function' ? friendlyCallableError(e, 'Donation failed. Try again.') : (e.message || 'Donation failed. Try again.'));
                    if (typeof showToast === 'function') showToast('❌ ' + _errMsg, 4000);
                });
        };
    }

    // Load referral stats if on data tab (tickets are now here)
    if (settingsTab === 'data' && typeof loadReferralStatsUI === 'function' && user && !user.isAnonymous) {
        setTimeout(loadReferralStatsUI, 100);
    }

    // Render Nacho's Closet if on Stats/Nacho tab
    if (settingsTab === 'data' && typeof renderNachoClosetUI === 'function') {
        var closetContainer = document.getElementById('nachoClosetContainer');
        if (closetContainer) {
            renderNachoClosetUI(closetContainer);
            // If requested via closet shortcut, scroll to it
            if (window._pendingClosetScroll) {
                setTimeout(function() {
                    closetContainer.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    window._pendingClosetScroll = false;
                }, 300);
            }
        }
    }
    // Load peers data (now in Account tab, triggered when account tab renders)
    if (settingsTab === 'account' && auth && auth.currentUser && typeof db !== 'undefined') {
        setTimeout(async function() {
            var listEl = document.getElementById('peersList');
            if (!listEl) return;
            try {
                var uid = auth.currentUser.uid;
                var userDoc = await db.collection('users').doc(uid).get();
                var userData = userDoc.exists ? userDoc.data() : {};
                var peers = userData.peers || [];
                window._myPeers = new Set(peers);

                // Load inbound requests first
                var reqSnap = await db.collection('peer_requests')
                    .where('to', '==', uid).where('status', '==', 'pending').limit(20).get();
                var reqHtml = '';
                if (!reqSnap.empty) {
                    reqHtml += '<h4 style="font-size:0.85rem;margin:0 0 8px;color:var(--text);">Incoming Requests</h4>';
                    reqSnap.forEach(function(doc) {
                        var d = doc.data();
                        reqHtml += '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border);">' +
                            '<span style="font-size:0.85rem;">🧡 ' + (d.fromUsername || 'Bitcoiner') + '</span>' +
                            '<div style="display:flex;gap:6px;">' +
                            '<button onclick="window.managePeer(\'accept\',\'' + d.from + '\',this).then(function(){if(typeof showSettingsPage===\'function\')showSettingsPage(\'account\')})" style="padding:4px 10px;background:#f97316;border:none;border-radius:6px;color:#fff;font-size:0.75rem;cursor:pointer;font-family:inherit;">Accept</button>' +
                            '<button onclick="window.managePeer(\'decline\',\'' + d.from + '\',this).then(function(){if(typeof showSettingsPage===\'function\')showSettingsPage(\'account\')})" style="padding:4px 10px;background:none;border:1px solid var(--border);border-radius:6px;color:var(--text-muted);font-size:0.75rem;cursor:pointer;font-family:inherit;">Decline</button>' +
                            '</div></div>';
                    });
                }

                // Load current peers
                var peerHtml = '';
                if (peers.length === 0) {
                    peerHtml = '<p style="color:var(--text-muted);text-align:center;padding:12px 0;">No peers yet. Find people on the leaderboard and add them!</p>';
                } else {
                    var _utcDay = new Date().toISOString().slice(0, 10);
                    var _offsetDay = (typeof getDailyKey === 'function') ? getDailyKey() : _utcDay;
                    var _sendDates = _utcDay === _offsetDay ? [_utcDay] : [_utcDay, _offsetDay];
                    var _peerKeysSentToday = {};
                    var _peerKeysHeld = {};
                    if (userData.keysSentDate === _utcDay || userData.keysSentDate === _offsetDay) {
                        (userData.keysSentTo || []).forEach(function(id) { _peerKeysSentToday[id] = true; });
                    }
                    var _indicatorLoads = await Promise.all([
                        db.collection('key_send_pairs').where('senderUid', '==', uid).where('date', 'in', _sendDates).limit(100).get().catch(function() { return null; }),
                        db.collection('keys').where('ownerId', '==', uid).where('status', '==', 'sent').limit(80).get().catch(function() { return null; })
                    ]);
                    if (_indicatorLoads[0]) {
                        _indicatorLoads[0].forEach(function(doc) {
                            var rec = doc.data().recipientUid;
                            if (rec) _peerKeysSentToday[rec] = true;
                        });
                    }
                    if (_indicatorLoads[1]) {
                        _indicatorLoads[1].forEach(function(doc) {
                            var from = doc.data().sentBy;
                            if (from) _peerKeysHeld[from] = (_peerKeysHeld[from] || 0) + 1;
                        });
                    }
                    var peerDocs = await Promise.all(peers.slice(0, 50).map(function(p) {
                        return db.collection('public_profiles').doc(p).get();
                    }));
                    peerDocs.forEach(function(snap, i) {
                        var d = snap.exists ? snap.data() : {};
                        var name = d.username || d.displayName || 'Bitcoiner';
                        var puid = peers[i];
                        var _keysSentToday = !!_peerKeysSentToday[puid];
                        var _holdingKey = !!_peerKeysHeld[puid];
                        window._peerNames = window._peerNames || {};
                        window._peerNames[puid] = name;
                        var _safeName = (typeof escapeHtml === 'function' ? escapeHtml(name) : name);
                        var _safeUid = (typeof escapeHtml === 'function' ? escapeHtml(puid) : puid);
                        var _peerMarks = '';
                        if (_keysSentToday) _peerMarks += '<span class="peer-sent" style="display:inline-block;padding:3px 8px;border-radius:999px;background:rgba(247,147,26,0.15);border:1px solid rgba(247,147,26,0.35);font-size:0.72rem;font-weight:800;">Sent today</span>';
                        if (_holdingKey) _peerMarks += '<span class="peer-hold" style="display:inline-block;padding:3px 8px;border-radius:999px;background:rgba(124,58,237,0.12);border:1px solid rgba(124,58,237,0.45);font-size:0.72rem;font-weight:800;">Holding their key</span>';
                        var pLvl = typeof getLevel === 'function' ? getLevel(d.points || 0) : { name: 'Pleb', emoji: '🌱' };
                        var pStreak = d.streak || 0;
                        var pPosts = d.forumPosts || 0;
                        var pXP = (d.points || 0).toLocaleString();
                        var pWeekly = d.weeklyXP || 0;
                        var pLastVisit = d.lastVisit || '';
                        var pDetailId = 'peerDetail_' + puid.replace(/[^a-z0-9]/gi,'_');
                        // Format last active
                        var pLastStr = '';
                        if (pLastVisit) {
                            try {
                                var today = new Date(); today.setHours(0,0,0,0);
                                var lv = new Date(pLastVisit); lv.setHours(0,0,0,0);
                                var diffDays = Math.round((today - lv) / 86400000);
                                pLastStr = diffDays === 0 ? 'Active today' : diffDays === 1 ? 'Active yesterday' : 'Active ' + diffDays + 'd ago';
                            } catch(e) { pLastStr = ''; }
                        }
                        // Summary line (collapsed)
                        var summaryParts = [];
                        if (pLastStr) summaryParts.push(pLastStr);
                        summaryParts.push(pLvl.emoji + ' ' + pLvl.name);
                        if (pStreak > 0) summaryParts.push('🔥 ' + pStreak + 'd');
                        var summaryText = summaryParts.join(' · ');
                        var _sendLabel = _keysSentToday ? '🔑 Sent today' : '🔑 Send keys';
                        var _sendStyle = _keysSentToday
                            ? 'background:rgba(255,255,255,0.04);border:1px solid var(--border);color:var(--text);'
                            : 'background:linear-gradient(135deg,#f7931a,#ea580c);border:none;color:#fff;';
                        var _limitLine = _keysSentToday
                            ? 'Sent today. The limit is 3 keys per peer, once a day. You can send again tomorrow. If a peer opens a cipher with your key, you both win the same prize.'
                            : 'Up to 3 keys per peer per day. If a peer opens a cipher with your key, you both win the same prize.';
                        peerHtml += '<div style="border:1px solid var(--border);border-radius:14px;padding:12px;margin:0 0 10px;background:var(--bg-side);">' +
                            '<div style="font-size:1rem;font-weight:800;color:var(--heading);word-break:break-word;line-height:1.3;">🧡 ' + _safeName + '</div>' +
                            '<div style="margin-top:4px;font-size:0.75rem;color:var(--text-dim);line-height:1.4;">' + summaryText + '</div>' +
                            (_peerMarks ? '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;">' + _peerMarks + '</div>' : '') +
                            '<div class="peer-action-row" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;">' +
                                '<button type="button" class="peer-primary" data-peer-action="send-keys" data-peer-uid="' + _safeUid + '" style="flex:1 1 160px;min-height:44px;padding:10px 12px;border-radius:10px;font-size:0.92rem;font-weight:800;cursor:pointer;font-family:inherit;' + _sendStyle + '">' + _sendLabel + '</button>' +
                                '<button type="button" class="peer-more" data-peer-action="more" data-peer-panel="' + pDetailId + '" aria-expanded="false" style="flex:1 1 140px;min-height:44px;padding:10px 12px;background:transparent;border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;">More options ▾</button>' +
                            '</div>' +
                            '<div style="margin-top:6px;font-size:0.75rem;color:var(--text-dim);line-height:1.4;">' + _limitLine + '</div>' +
                            '<div style="display:flex;justify-content:flex-end;margin-top:4px;">' +
                                '<button type="button" class="peer-remove" data-peer-action="remove" data-peer-uid="' + _safeUid + '" style="padding:6px 10px;background:transparent;border:1px solid rgba(220,38,38,0.45);border-radius:8px;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">Remove</button>' +
                            '</div>' +
                            '<div id="' + pDetailId + '" style="display:none;margin-top:10px;padding:10px;background:var(--bg);border:1px solid var(--border);border-radius:10px;">' +
                                '<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:0.78rem;">' +
                                    '<div style="color:var(--text-muted);">⭐ <b style="color:var(--text);">' + pXP + '</b> XP</div>' +
                                    '<div style="color:var(--text-muted);">🔥 <b style="color:var(--text);">' + pStreak + 'd</b> streak</div>' +
                                    '<div style="color:var(--text-muted);">🗣️ <b style="color:var(--text);">' + pPosts + '</b> posts</div>' +
                                    '<div style="color:var(--text-muted);">📅 <b style="color:var(--text);">' + (pWeekly > 0 ? '+' + pWeekly.toLocaleString() + ' XP this week' : 'No XP this week') + '</b></div>' +
                                '</div>' +
                                (pLastStr ? '<div style="margin-top:6px;font-size:0.72rem;color:var(--text-dim);">' + pLastStr + '</div>' : '') +
                                '<button type="button" data-peer-action="profile" data-peer-uid="' + _safeUid + '" style="margin-top:8px;width:100%;min-height:40px;padding:8px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.82rem;font-weight:700;cursor:pointer;font-family:inherit;">View profile</button>' +
                            '</div>' +
                        '</div>';
                    });
                }

                var finalHtml = '';
                if (reqHtml) finalHtml += reqHtml + '<h4 style="font-size:0.85rem;margin:16px 0 8px;color:var(--text);">Your Peers (' + peers.length + ')</h4>';
                finalHtml += peerHtml;
                if (!window._peerRowClicksBound) {
                    window._peerRowClicksBound = true;
                    document.addEventListener('click', function(ev) {
                        var btn = ev.target && ev.target.closest ? ev.target.closest('[data-peer-action]') : null;
                        if (!btn) return;
                        var action = btn.getAttribute('data-peer-action');
                        var uid = btn.getAttribute('data-peer-uid');
                        if (action === 'send-keys') window._sendKeysToPeer(uid);
                        else if (action === 'more') window._togglePeerMore(btn);
                        else if (action === 'remove') window.confirmRemovePeer(uid, btn);
                        else if (action === 'profile') window._viewPeerProfile(uid);
                    });
                }
                var listEl2 = document.getElementById('peersList');
                if (listEl2) listEl2.innerHTML = finalHtml || '<p style="text-align:center;color:var(--text-muted);">No peers yet</p>';
            } catch(e) {
                var listEl3 = document.getElementById('peersList');
                if (listEl3) listEl3.innerHTML = '<p style="color:#ef4444;text-align:center;">Could not load peers: ' + (e.message || 'error') + '</p>';
            }
        }, 150);
    }

    } catch(e) {
        if (typeof showToast === 'function') showToast('Settings page error: ' + e.message);
        console.error('showSettingsPage error:', e);
    }
}

// Language translation via Google Translate
function changeLanguage(lang) {
    const status = document.getElementById('langStatus');
    if (!lang) {
        // Reset to English - clear storage/cookies then reload (in-place DOM cleanup is unreliable after GT mutation)
        document.cookie = 'googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
        document.cookie = 'googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=.' + location.hostname;
        document.cookie = 'googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=' + location.hostname;
        localStorage.setItem('btc_lang', '');
        if (status) status.innerHTML = '<span style="color:#22c55e;">✅ Reloading in English...</span>';
        setTimeout(function() { location.reload(); }, 400);
        return;
    }
    localStorage.setItem('btc_lang', lang);
    document.cookie = 'googtrans=/en/' + lang + '; path=/;';
    document.cookie = 'googtrans=/en/' + lang + '; path=/; domain=.' + location.hostname;
    if (status) status.innerHTML = '<span style="color:var(--text-muted);">Translating...</span>';
    // Load Google Translate if not loaded
    if (!document.getElementById('gtranslate')) {
        const s = document.createElement('script');
        s.id = 'gtranslate';
        s.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateReady';
        document.head.appendChild(s);
        window.googleTranslateReady = function() {
            new google.translate.TranslateElement({ pageLanguage: 'en', autoDisplay: false }, 'gtranslateWidget');
            setTimeout(() => {
                triggerGoogleTranslate(lang);
                if (status) status.innerHTML = '<span style="color:#22c55e;">✅ Translated!</span>';
            }, 1500);
        };
        // Hidden widget container
        const div = document.createElement('div');
        div.id = 'gtranslateWidget';
        div.style.display = 'none';
        document.body.appendChild(div);
    } else {
        triggerGoogleTranslate(lang);
        if (status) status.innerHTML = '<span style="color:#22c55e;">✅ Translated!</span>';
    }
}

function triggerGoogleTranslate(lang) {
    const sel = document.querySelector('.goog-te-combo');
    if (sel) {
        sel.value = lang;
        sel.dispatchEvent(new Event('change'));
    }
}

// Restore language on load
(function() {
    const saved = localStorage.getItem('btc_lang');
    if (saved) {
        document.cookie = 'googtrans=/en/' + saved + '; path=/;';
        document.cookie = 'googtrans=/en/' + saved + '; path=/; domain=.' + location.hostname;
        const s = document.createElement('script');
        s.id = 'gtranslate';
        s.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateReady';
        document.head.appendChild(s);
        window.googleTranslateReady = function() {
            new google.translate.TranslateElement({ pageLanguage: 'en', autoDisplay: false }, 'gtranslateWidget');
        };
        const div = document.createElement('div');
        div.id = 'gtranslateWidget';
        div.style.display = 'none';
        document.body.appendChild(div);
    }
})();


// Soundscapes
window.setSoundscape = function(type) {
    localStorage.setItem('btc_soundscape', type);
    if (typeof updateSoundscape === 'function') updateSoundscape(type);
    showSettingsPage('prefs');
};

// Font size
function setFontSize(size) {
    localStorage.setItem('btc_font_size', size);
    const px = size === 'small' ? '14px' : size === 'medium' ? '16px' : '18px';
    document.documentElement.style.fontSize = px;
    showSettingsPage('prefs');
}

// Profile link helpers
window._removedProfileLinks = {};
window.profileLinkRemoved = function(key) { window._removedProfileLinks[key] = true; };
window.addProfileLink = function(key, emoji, label, placeholder, maxlen, type) {
    var area = document.getElementById('profileLinksArea');
    if (!area) return;
    if (key === 'lightning') {
        var lockedLn = (typeof currentUser !== 'undefined' && currentUser) ? (currentUser.lightning || currentUser.lightningAddress || '') : '';
        if (lockedLn) return;
        var note = document.createElement('p');
        note.textContent = LN_ADDRESS_LOCK_NOTICE;
        note.style.cssText = 'color:var(--text-muted);font-size:0.75rem;line-height:1.45;margin:0 0 8px;';
        area.appendChild(note);
    }
    // Add new input row
    var row = document.createElement('div');
    row.className = 'pf-link-row';
    row.setAttribute('data-key', key);
    row.style.cssText = 'display:flex;align-items:center;gap:12px;margin-bottom:12px;background:rgba(255,255,255,0.02);padding:10px;border-radius:12px;border:1px solid var(--border);';
    row.innerHTML = '<span style="font-size:1.2rem;width:28px;text-align:center;flex-shrink:0;">' + emoji + '</span>' +
        '<input type="' + (type || 'text') + '" id="profile_' + key + '" value="" placeholder="' + placeholder + '" maxlength="' + maxlen + '" style="flex:1;padding:8px 10px;background:var(--input-bg,rgba(255,255,255,0.05));border:1px solid var(--border);border-radius:8px;color:var(--text,#e2e8f0);font-size:16px;font-family:inherit;outline:none;box-sizing:border-box;min-width:0;-webkit-appearance:none;">' +
        '<button onclick="document.getElementById(\'profile_' + key + '\').value=\'\';this.parentElement.remove();profileLinkRemoved(\'' + key + '\')" style="background:rgba(239,68,68,0.1);border:none;color:#ef4444;width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;" title="Remove">✕</button>';
    area.appendChild(row);
    // Hide the menu
    var menu = document.getElementById('addLinkMenu');
    if (menu) menu.style.display = 'none';
    // Focus the new input
    var input = document.getElementById('profile_' + key);
    if (input) input.focus();
};

// =============================================
// PROFILE PICTURE - upload, resize, store as base64 in Firestore
// =============================================
window.handleProfilePicUpload = function(input) {
    var file = input.files && input.files[0];
    if (!file) return;
    var status = document.getElementById('pfpUploadStatus');

    // Validate
    if (!file.type.match(/^image\//)) {
        if (status) status.innerHTML = '<span style="color:#ef4444;">❌ Please select an image file</span>';
        return;
    }
    if (file.size > 2 * 1024 * 1024) {
        if (status) status.innerHTML = '<span style="color:#ef4444;">❌ Image too large (max 2MB)</span>';
        return;
    }

    if (status) status.innerHTML = '<span style="color:var(--accent);">Processing...</span>';

    var reader = new FileReader();
    reader.onload = function(e) {
        var img = new Image();
        img.onload = function() {
            // Resize to 128x128 JPEG for small Firestore footprint (~5-15KB)
            var size = 128;
            var canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            var ctx = canvas.getContext('2d');
            // Center-crop: use the smaller dimension as the square
            var sx = 0, sy = 0, sSize = Math.min(img.width, img.height);
            sx = (img.width - sSize) / 2;
            sy = (img.height - sSize) / 2;
            ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, size, size);
            var dataUrl = canvas.toDataURL('image/jpeg', 0.8);

            // Save to Firestore
            if (!auth || !auth.currentUser) {
                if (status) status.innerHTML = '<span style="color:#ef4444;">❌ Not signed in</span>';
                return;
            }
            db.collection('users').doc(auth.currentUser.uid).update({ profilePic: dataUrl }).then(function() {
                if (currentUser) currentUser.profilePic = dataUrl;
                // Bust leaderboard cache so pic shows immediately
                window._lbCache = null;
                if (status) status.innerHTML = '<span style="color:#22c55e;">✅ Profile picture saved!</span>';
                if (typeof showToast === 'function') showToast('📷 Profile picture updated!');
                setTimeout(function() { showSettingsPage('account'); }, 1000);
            }).catch(function(err) {
                if (status) status.innerHTML = '<span style="color:#ef4444;">❌ Save failed: ' + err.message + '</span>';
            });
        };
        img.onerror = function() {
            if (status) status.innerHTML = '<span style="color:#ef4444;">❌ Could not load image</span>';
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
};

window.removeProfilePic = function() {
    if (!auth || !auth.currentUser) return;
    db.collection('users').doc(auth.currentUser.uid).update({ profilePic: '' }).then(function() {
        if (currentUser) currentUser.profilePic = '';
        window._lbCache = null;
        if (typeof showToast === 'function') showToast('📷 Profile picture removed');
        showSettingsPage('account');
    }).catch(function() {});
};

async function saveProfile() {
    var status = document.getElementById('profileStatus');
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showSignInPrompt === 'function') showSignInPrompt();
        else if (typeof showUsernamePrompt === 'function') showUsernamePrompt();
        return;
    }

    var uid = auth.currentUser.uid;
    var bio = document.getElementById('profileBio') ? document.getElementById('profileBio').value.trim() : '';

    var countryEl = document.getElementById('countryInput');
    var country = countryEl ? countryEl.value.trim().substring(0, 60) : '';
    // Validate country against the known list - reject freeform text
    if (country && window._countryList && window._countryList.indexOf(country) === -1) {
        if (typeof showToast === 'function') showToast('\u26a0\ufe0f Please select a valid country from the dropdown list.');
        countryEl.focus();
        return;
    }
    var updateData = { bio: bio, country: country };
    var _lnProfileError = '';
    var _profileFreshLn = '';

    // Social links mapping
    var links = ['website', 'twitter', 'nostr', 'instagram', 'tiktok', 'github', 'contactEmail', 'lightning'];
    // URL scheme validation - block javascript:, data:, vbscript: etc.
    var _safeUrl = function(url) {
        if (!url) return '';
        url = url.trim();
        if (/^(javascript|data|vbscript|blob):/i.test(url)) return '';
        return url;
    };
    links.forEach(function(k) {
        var el = document.getElementById('profile_' + k);
        if (k === 'lightning') {
            var lockedRaw = currentUser ? String(currentUser.lightning || currentUser.lightningAddress || '') : '';
            if (lockedRaw) {
                if (el) {
                    var typedLn = normalizeClientLn(el.value);
                    if (typedLn && typedLn !== normalizeClientLn(lockedRaw)) _lnProfileError = LN_ADDRESS_LOCKED_NOTICE;
                }
                return;
            }
            if (el) {
                var freshLn = normalizeClientLn(el.value);
                if (freshLn && !clientLnValid(freshLn)) {
                    _lnProfileError = 'Enter a valid Lightning Address (e.g. you@walletofsatoshi.com)';
                    return;
                }
                if (freshLn) _profileFreshLn = freshLn;
            }
            return;
        }
        if (el) {
            var val = el.value.trim();
            if (k === 'contactEmail') {
                val = val.replace(/[\\'"<>]/g, '');
            } else if (k === 'nostr') {
                val = val.replace(/[\\'"<>]/g, '');
            } else {
                val = _safeUrl(val);
                if (k === 'website') val = _normalizeUrl(val) === '#' ? '' : _normalizeUrl(val);
            }
            updateData[k] = val;
        }
        else if (currentUser && typeof currentUser[k] !== 'undefined') {
            // If the element doesn't exist but the user had it, we check if it was removed
            // Actually, addProfileLink adds the element. If it's gone from DOM, they likely clicked Remove.
            // But we only want to null it if it was explicitly removed.
            // pf-link-row has data-key.
            var row = document.querySelector('.pf-link-row[data-key="' + k + '"]');
            if (!row) updateData[k] = '';
        }
    });

    if (_lnProfileError) {
        if (status) status.textContent = _lnProfileError;
        if (typeof showToast === 'function') showToast(_lnProfileError);
        return;
    }

    try {
        if (status) status.innerHTML = '<span style="color:var(--accent);">Saving...</span>';
        await db.collection('users').doc(uid).update(updateData);

        // One-time +100 XP reward + Global Citizen badge for adding country for the first time
        var _prevCountry = currentUser ? (currentUser.country || '') : '';
        if (country && !_prevCountry) {
            if (typeof awardPoints === 'function') {
                awardPoints(100, 'badge_earned', null, null, null, 'country_set');
            }
            // Trigger badge check so Global Citizen badge is awarded immediately
            if (typeof checkBadges === 'function') {
                setTimeout(function() { checkBadges(); }, 500);
            }
        }

        // Update local currentUser object
        Object.assign(currentUser, updateData);

        if (status) status.innerHTML = '<span style="color:#22c55e;">✅ Saved</span>';
        // Settings stays open, so this toast shows over it right away.
        if (typeof showToast === 'function') showToast('✅ Saved');
        if (_profileFreshLn) openWithdrawalAddress({ mode: 'reset', address: _profileFreshLn, start: 'confirm' });

        // Small delay then close or refresh settings view
        setTimeout(function() {
            if (status) status.innerHTML = '';
            showSettingsPage('account');
        }, 1500);
    } catch(e) {
        console.error('Error saving profile:', e);
        if (status) status.innerHTML = '<span style="color:#ef4444;">❌ Error saving</span>';
        if (typeof showToast === 'function') showToast('❌ Error saving profile');
    }
}

// Clear all user-specific localStorage to prevent cross-account leakage
// ---- Artist Profile Modal ----
window.showArtistProfileModal = function() {
    if (!auth || !auth.currentUser) { if (typeof showToast === 'function') showToast('Sign in first'); return; }
    var existing = document.getElementById('artistProfileModal');
    if (existing) existing.remove();

    var ap = currentUser ? (currentUser.artistProfile || {}) : {};
    var uid = auth.currentUser.uid;

    var overlay = document.createElement('div');
    overlay.id = 'artistProfileModal';
    var artistZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
    overlay.style.cssText = 'position:fixed;inset:0;z-index:' + artistZ + ';background:rgba(0,0,0,0.85);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);display:flex;align-items:flex-start;justify-content:center;padding:20px;overflow-y:auto;-webkit-overflow-scrolling:touch;';
    overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };

    overlay.innerHTML = '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:24px;padding:28px;max-width:440px;width:100%;margin:40px auto;animation:fadeSlideIn 0.3s ease-out;">' +
        '<button onclick="document.getElementById(\'artistProfileModal\').remove()" style="float:right;background:none;border:1px solid var(--border);color:var(--text-muted);width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:1rem;display:flex;align-items:center;justify-content:center;">✕</button>' +
        '<div style="text-align:center;margin-bottom:20px;">' +
            '<div style="font-size:2.5rem;margin-bottom:8px;">🎸</div>' +
            '<div style="color:var(--heading);font-weight:800;font-size:1.2rem;">Artist Profile</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;">Set up your artist presence on Bitcoin Beats</div>' +
        '</div>' +
        // Stage Name
        '<div style="margin-bottom:12px;">' +
            '<div style="font-size:0.72rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">🎤 Stage Name</div>' +
            '<input type="text" id="artistStageName" maxlength="40" placeholder="Your artist or stage name" value="' + escapeHtml(ap.stageName || '') + '" style="width:100%;padding:10px 14px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-family:inherit;box-sizing:border-box;">' +
            '<div style="font-size:0.68rem;color:var(--text-faint);margin-top:3px;">Leave blank to use your username.</div>' +
        '</div>' +
        // Artist Bio
        '<div style="margin-bottom:12px;">' +
            '<div style="font-size:0.72rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">📝 Artist Bio</div>' +
            '<textarea id="artistBio" maxlength="500" rows="3" placeholder="Tell listeners about your music..." style="width:100%;padding:10px 14px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.85rem;font-family:inherit;box-sizing:border-box;resize:vertical;">' + escapeHtml(ap.bio || '') + '</textarea>' +
        '</div>' +
        // Genres
        '<div style="margin-bottom:12px;">' +
            '<div style="font-size:0.72rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">🎵 Genres</div>' +
            '<input type="text" id="artistGenres" maxlength="100" placeholder="e.g. hip-hop, lo-fi, bitcoin anthems" value="' + escapeHtml(ap.genres || '') + '" style="width:100%;padding:10px 14px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.9rem;font-family:inherit;box-sizing:border-box;">' +
        '</div>' +
        // Music Links
        '<div style="margin-bottom:16px;">' +
            '<div style="font-size:0.72rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:6px;">🔗 Music Links</div>' +
            '<div style="display:flex;flex-direction:column;gap:6px;">' +
                '<div style="display:flex;align-items:center;gap:6px;"><span style="width:18px;text-align:center;font-size:0.85rem;">🌐</span><input type="url" id="artistLinkWebsite" placeholder="Website" value="' + escapeHtml(ap.website || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.82rem;font-family:inherit;box-sizing:border-box;"></div>' +
                '<div style="display:flex;align-items:center;gap:6px;"><span style="width:18px;text-align:center;font-size:0.85rem;">X</span><input type="text" id="artistLinkX" placeholder="X handle (e.g. @artist)" maxlength="50" value="' + escapeHtml(ap.x || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.82rem;font-family:inherit;box-sizing:border-box;"></div>' +
                '<div style="display:flex;align-items:center;gap:6px;"><span style="width:18px;text-align:center;font-size:0.85rem;">📸</span><input type="text" id="artistLinkInstagram" placeholder="Instagram handle (e.g. @artist)" maxlength="50" value="' + escapeHtml(ap.instagram || '') + '" style="flex:1;padding:8px 12px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.82rem;font-family:inherit;box-sizing:border-box;"></div>' +
            '</div>' +
        '</div>' +
        // Lightning reminder
        '<div style="background:rgba(234,179,8,0.06);border:1px solid rgba(234,179,8,0.2);border-radius:10px;padding:12px;margin-bottom:16px;display:flex;align-items:center;gap:8px;">' +
            '<span style="font-size:1.1rem;">⚡</span>' +
            '<div style="flex:1;font-size:0.78rem;color:var(--text-muted);">' +
                (currentUser && (currentUser.lightningAddress || currentUser.lightning)
                    ? '✅ Lightning: <strong style="color:#eab308;">' + escapeHtml(currentUser.lightningAddress || currentUser.lightning) + '</strong>'
                    : '⚠️ Set a Lightning Address in Account or Wallet to receive tips!') +
            '</div>' +
        '</div>' +
        // Save + Preview
        '<button onclick="saveArtistProfile()" id="artistSaveBtn" style="width:100%;padding:14px;background:var(--accent);color:#fff;border:none;border-radius:12px;font-size:1rem;font-weight:700;cursor:pointer;font-family:inherit;box-shadow:0 4px 15px rgba(247,147,26,0.3);margin-bottom:8px;">💾 Save Artist Profile</button>' +
        '<button onclick="document.getElementById(\'artistProfileModal\').remove();if(typeof beatsShowArtistPage===\'function\')beatsShowArtistPage(\'' + uid + '\')" style="width:100%;padding:10px;background:none;border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.82rem;cursor:pointer;font-family:inherit;">👀 Preview My Artist Page</button>' +
    '</div>';

    document.body.appendChild(overlay);
};

window.saveArtistProfile = function() {
    if (!auth || !auth.currentUser || typeof db === 'undefined') {
        if (typeof showToast === 'function') showToast('Sign in to save your artist profile');
        return;
    }
    var btn = document.getElementById('artistSaveBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Saving...'; }

    var profile = {
        stageName: (document.getElementById('artistStageName').value || '').trim().substring(0, 40),
        bio: (document.getElementById('artistBio').value || '').trim().substring(0, 500),
        genres: (document.getElementById('artistGenres').value || '').trim().substring(0, 100),
        website: (function(v) { v = (v || '').trim().substring(0, 200); v = _normalizeUrl(v) === '#' ? '' : _normalizeUrl(v); return v; })(document.getElementById('artistLinkWebsite').value),
        x: (document.getElementById('artistLinkX').value || '').trim().substring(0, 50),
        instagram: (document.getElementById('artistLinkInstagram').value || '').trim().substring(0, 50)
    };

    db.collection('users').doc(auth.currentUser.uid).update({
        artistProfile: profile
    }).then(function() {
        if (currentUser) currentUser.artistProfile = profile;
        if (typeof showToast === 'function') showToast('🎸 Artist profile saved!');
        if (btn) { btn.disabled = false; btn.textContent = '💾 Save Artist Profile'; }
    }).catch(function(e) {
        console.error('Artist profile save error:', e);
        if (typeof showToast === 'function') showToast('Error saving: ' + (e.message || 'Unknown'));
        if (btn) { btn.disabled = false; btn.textContent = '💾 Save Artist Profile'; }
    });
};

// ---- Paste helper for iOS ----
window.pasteToField = function(fieldId) {
    var field = document.getElementById(fieldId);
    if (!field) return;

    // Method 1: Clipboard API (works on most browsers with user gesture)
    if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function(text) {
            if (text) {
                field.value = text.trim();
                field.style.borderColor = 'var(--accent)';
                field.dispatchEvent(new Event('input', { bubbles: true }));
                if (typeof showToast === 'function') showToast('📋 Pasted!');
            } else {
                _pasteFieldFallback(field);
            }
        }).catch(function() {
            _pasteFieldFallback(field);
        });
    } else {
        _pasteFieldFallback(field);
    }
};

// Fallback: focus field and trigger native paste menu on iOS
function _pasteFieldFallback(field) {
    field.focus();
    field.value = '';
    field.setSelectionRange(0, 0);
    try { document.execCommand('paste'); } catch(e) {}
    if (typeof showToast === 'function') showToast('📋 Field ready - tap and hold, then tap Paste', 5000);
}

// Load Signal live news content
window.loadSignalContent = function() {
    var container = document.getElementById('signalLiveNews');
    if (!container || container.getAttribute('data-loaded')) return;
    container.setAttribute('data-loaded', '1');
    fetch('newsletter-data.json?v=' + Date.now()).then(function(r) { return r.json(); }).then(function(data) {
        if (!data || !data.news || data.news.length === 0) return;
        var inner = container.querySelector('div') || container;
        var cardsHtml = '';
        data.news.slice(0, 3).forEach(function(n, i) {
            var title = escapeHtml(n.title || '');
            var link = (typeof n.link === 'string' && /^https:\/\/[^\s'"<>\\`]+$/.test(n.link)) ? n.link : '';
            cardsHtml += '<div style="min-width:240px;max-width:280px;flex-shrink:0;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:14px;text-align:left;cursor:pointer;transition:0.2s;" ' +
                (link ? 'data-href="' + escapeHtml(link) + '" onclick="window.open(this.getAttribute(\'data-href\'),\'_blank\',\'noopener,noreferrer\')"' : '') +
                '><div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;"><span style="background:var(--accent);color:#fff;font-size:0.55rem;font-weight:900;padding:2px 6px;border-radius:8px;">SIGNAL #' + (i + 1) + '</span></div>' +
                '<div style="color:var(--heading);font-weight:700;font-size:0.82rem;line-height:1.3;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;">' + title + '</div>' +
                (link ? '<div style="color:var(--accent);font-size:0.7rem;font-weight:700;margin-top:6px;">Read →</div>' : '') + '</div>';
        });
        inner.innerHTML = cardsHtml;
    }).catch(function() {});
};

// Expand the Sign Up banner back out (re-runs updateUserDisplay to re-render)
window.expandSignUpBanner = function() {
    sessionStorage.removeItem('btc_signin_banner_dismissed');
    var pill = document.getElementById('mobileSignUpPill');
    if (pill) pill.remove();
    var ud = document.getElementById('userDisplay');
    if (ud) ud.classList.remove('user-hidden');
    if (typeof updateUserDisplay === 'function') updateUserDisplay();
};

window.minimizeSignUpBanner = function() {
    sessionStorage.setItem('btc_signin_banner_dismissed', '1');
    var ud = document.getElementById('userDisplay');
    var isMob = window.innerWidth <= 900;
    if (isMob) {
        // Add a class so CSS-with-!important can't override our hide.
        if (ud) {
            ud.classList.add('user-hidden');
            ud.style.display = 'none';
        }
        // Create the minimized pill. Tap the pill → expand the banner back.
        // Long-press (or tap the ✕) opens sign-in directly.
        var pill = document.getElementById('mobileSignUpPill');
        if (!pill) {
            pill = document.createElement('div');
            pill.id = 'mobileSignUpPill';
            document.body.appendChild(pill);
        }
        pill.style.cssText = 'position:fixed;bottom:calc(var(--fab-bottom, calc(72px + env(safe-area-inset-bottom, 0px) + 12px)) + 64px);left:12px;z-index:200;display:flex;align-items:center;gap:6px;padding:8px 12px 8px 16px;background:var(--bg-side,#1a1a2e);border:2px solid #f7931a;border-radius:10px;box-shadow:0 2px 10px rgba(247,147,26,0.2);cursor:pointer;transition:0.3s;';
        pill.innerHTML = '<span style="font-size:0.8rem;font-weight:700;color:#f7931a;">🔐 Sign Up</span>' +
            '<span style="color:var(--text-faint,#888);font-size:0.7rem;margin-left:4px;" title="Expand banner">▲</span>';
        pill.onclick = function() { window.expandSignUpBanner(); };
    } else {
        if (!ud) return;
        // Desktop: shrink the display in-place to a compact pill that can be re-expanded.
        ud.style.cssText = 'position:fixed;top:12px;right:20px;z-index:200;display:flex;align-items:center;gap:6px;padding:6px 14px;background:var(--bg-side,#1a1a2e);border:2px solid #f7931a;border-radius:10px;box-shadow:0 2px 10px rgba(247,147,26,0.2);cursor:pointer;transition:0.3s;';
        ud.innerHTML = '<span style="font-size:0.8rem;font-weight:700;color:#f7931a;">🔐 Sign Up</span>' +
            '<span style="color:var(--text-faint,#888);font-size:0.7rem;margin-left:4px;" title="Expand banner">▲</span>';
        ud.onclick = function() { window.expandSignUpBanner(); };
    }
};

// Display snapshot only. Never copies email, tokens, or private profile fields.
// totpEnabled accounts keep a needs2fa marker instead of a name until this
// session's authenticator check succeeds. The stored marker has no username,
// so the next boot cannot paint one before the check.
// Display fields only. Email, lightning, tokens, and other profile fields stay out.
var PROFILE_CACHE_FIELDS = [
    'username', 'points', 'pointsClaimed', 'pointsDonated', 'pointsExchanged',
    'satsWithdrawn', 'totpEnabled', 'profilePic', 'streak', 'bestStreak',
    'orangeTickets', 'displayBadge'
];
function profileCacheData(data) {
    var src = data || {};
    var out = {};
    var i;
    for (i = 0; i < PROFILE_CACHE_FIELDS.length; i++) {
        var key = PROFILE_CACHE_FIELDS[i];
        if (src[key] != null) out[key] = src[key];
    }
    return out;
}
function saveProfileCache(uid, data) {
    try {
        var prev = null;
        try { prev = JSON.parse(localStorage.getItem('btc_profile_cache') || 'null'); } catch (e) { prev = null; }
        var view = profileCacheData(data);
        var rec = { uid: uid, ts: Date.now(), data: view };
        if (data && data.totpEnabled === true) rec.twoFa = true;
        else if (data && data.totpEnabled === false) rec.twoFa = false;
        else if (prev && prev.uid === uid && (prev.twoFa === true || prev.twoFa === false)) rec.twoFa = prev.twoFa;
        localStorage.setItem('btc_profile_cache', JSON.stringify(rec));
    } catch (e) {}
}
function stampProfileTwoFa(uid, on) {
    try {
        var raw = JSON.parse(localStorage.getItem('btc_profile_cache') || 'null');
        if (!raw || raw.uid !== uid) return;
        raw.twoFa = on === true;
        if (raw.data) raw.data = profileCacheData(raw.data);
        localStorage.setItem('btc_profile_cache', JSON.stringify(raw));
    } catch (e) {}
}
function holdAuthDisplayForTotp(uid) {
    noteTotpHold(uid);
    stampProfileTwoFa(uid, true);
    currentUser = null;
    rankingReady = false;
    try {
        var bar = document.getElementById('rankBar');
        if (bar) {
            bar.textContent = '';
            bar.innerHTML = '';
            bar.style.display = 'none';
            bar.removeAttribute('data-auth-live');
            bar.removeAttribute('data-profile-cache');
        }
        var sats = document.getElementById('homeSatsValue');
        if (sats) {
            sats.textContent = '\u2014';
            sats.removeAttribute('data-auth-live');
            sats.removeAttribute('data-profile-cache');
        }
        var shown = document.getElementById('userDisplay');
        if (shown) {
            shown.textContent = '';
            shown.innerHTML = '';
            shown.style.display = 'none';
        }
        var welcome = document.getElementById('welcomeBanner');
        if (welcome) {
            welcome.textContent = '';
            welcome.innerHTML = '';
            welcome.style.display = 'none';
        }
    } catch (e) {}
    if (window.btcAuthDisplay && uid) {
        try {
            if (window.btcAuthDisplay.markNeeds2fa) window.btcAuthDisplay.markNeeds2fa(uid);
            if (window.btcAuthDisplay.forceClearProfile) window.btcAuthDisplay.forceClearProfile();
            else if (window.btcAuthDisplay.paint) window.btcAuthDisplay.paint(null);
        } catch (e) {}
    }
    try { if (typeof updateAuthButton === 'function') updateAuthButton(); } catch (e) {}
}
function publishAuthDisplay(uid, data) {
    if (!window.btcAuthDisplay || !uid || !data) return;
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous || auth.currentUser.uid !== uid) return;
    if (data.totpEnabled && !totpVerifiedFor(uid)) {
        holdAuthDisplayForTotp(uid);
        return;
    }
    if (data.totpEnabled) {
        stampProfileTwoFa(uid, true);
        try {
            if (window.btcAuthDisplay.markNeeds2fa) window.btcAuthDisplay.markNeeds2fa(uid);
            var mem = window.btcAuthDisplay.sanitize({ uid: uid, username: data.username, avatar: data.profilePic || '', xp: data.points || 0 });
            if (mem && window.btcAuthDisplay.paint) window.btcAuthDisplay.paint(mem);
        } catch (e) {}
        return;
    }
    if (!data.username) return;
    stampProfileTwoFa(uid, false);
    try {
        var snap = window.btcAuthDisplay.write({
            uid: uid,
            username: data.username,
            avatar: data.profilePic || '',
            xp: data.points || 0
        });
        if (snap && window.btcAuthDisplay.paint) window.btcAuthDisplay.paint(snap);
    } catch (e) {}
}
function clearAuthDisplay() {
    try {
        if (window.btcAuthDisplay) {
            window.btcAuthDisplay.clear();
            if (window.btcAuthDisplay.paint) window.btcAuthDisplay.paint(null);
        }
    } catch (e) {}
}
window.publishAuthDisplay = publishAuthDisplay;
window.clearAuthDisplay = clearAuthDisplay;

function clearUserLocalStorage(opts) {
    var preserve = ['btc_theme_oled', 'btc_font_size', 'btc_volume', 'btc_lang', 'btc_haptic', 'btc_soundscape', 'btc_ticker_enabled', 'btc_ios_a2hs_dismissed', 'btc_pwa_dismissed', 'btc_swipe_hint_shown', 'btc_last_auth_uid', 'btc_signin_email', 'btc_skip_email_link', 'btc_pending_email', 'btc_pending_username', 'btc_pending_ln_address', 'btc_pending_faction', 'btc_pending_country', 'btc_pending_device_revoke', 'btc_mode_card_dismissed',
        // Badge cache — preserve on sign-out so the next sign-in doesn't trigger
        // a cold-start race where checkBadges() fires before Firestore restores
        // visibleBadges, causing duplicate toast/celebration modals.
        // These are always safely overwritten by markVisibleBadgesReady() on sign-in.
        'btc_badges', 'btc_hidden_badges'
    ];
    if (opts && opts.keepGuest) {
        preserve = preserve.concat(['btc_visited_channels', 'btc_experience_mode', 'btc_intro_seen', 'btc_onboarding_done', 'btc_onboarding_active', 'btc_onboarding_step', 'btc_onboarding_quest_done', 'btc_quest_pending', 'btc_guest_link', 'btc_nacho_quest_channel', 'btc_nacho_quest_nacho', 'btc_nacho_quest_quiz']);
    }
    var toRemove = [];
    for (var i = 0; i < localStorage.length; i++) {
        var key = localStorage.key(i);
        if (key && key.indexOf('btc_') === 0 && preserve.indexOf(key) === -1) {
            // Also preserve btc_badge_earned_* sentinel keys — these prevent set/combo
            // badge re-toasting on the next session. They're harmless to keep and are
            // restored from visibleBadges by markVisibleBadgesReady() on sign-in anyway.
            if (key.indexOf('btc_badge_earned_') === 0) continue;
            toRemove.push(key);
        }
    }
    for (var j = 0; j < toRemove.length; j++) {
        localStorage.removeItem(toRemove[j]);
    }
}
window.clearUserLocalStorage = clearUserLocalStorage;

// ---- TOS Acceptance Modal (existing users) ----
function _openTosModalNow() {
    var m = document.getElementById('tosModal');
    if (m) m.classList.add('open');
    document.querySelectorAll('.rank-toast').forEach(function(el) { el.remove(); });
    var pill = document.getElementById('nachoQuestPill');
    if (pill) pill.style.display = 'none';
    // Mode / onboarding wait until Terms are accepted or dismissed.
    var modeCard = document.getElementById('bqModeHomeCard');
    if (modeCard) modeCard.style.display = 'none';
    var intro = document.getElementById('btcIntroOverlay');
    if (intro) intro.style.display = 'none';
    var questOverlay = document.getElementById('nachoQuestOverlay');
    if (questOverlay) questOverlay.remove();
    if (window.btcSheet && window.btcSheet.setCloser) {
        window.btcSheet.setCloser(m, function () { window._dismissTos(); });
    }
    if (window.btcSheet && window.btcSheet.sync) window.btcSheet.sync();
    try {
        var footer = m && m.querySelector('.tos-footer');
        if (footer && footer.scrollIntoView) footer.scrollIntoView({ block: 'nearest' });
        var closeBtn = document.getElementById('tosCloseBtn');
        if (closeBtn && closeBtn.focus) setTimeout(function() { try { closeBtn.focus(); } catch (e) {} }, 50);
    } catch (e) {}
}
function _showTosModal() {
    if (window.btcOnboardingQueue) {
        window.btcOnboardingQueue.ready('terms', _openTosModalNow);
        return;
    }
    _openTosModalNow();
}

function _tosNeedsTick() {
    var row = document.getElementById('tosConsentRow');
    if (row) {
        row.classList.remove('shake');
        void row.offsetWidth;
        row.classList.add('shake');
    }
    var hint = document.getElementById('tosNeedTick');
    if (hint) hint.hidden = false;
}

window._dismissTos = function () {
    var m = document.getElementById('tosModal');
    var wasOpen = !!(m && m.classList.contains('open'));
    if (m) m.classList.remove('open');
    var check = document.getElementById('tosModalCheck');
    if (check) check.checked = false;
    var hint = document.getElementById('tosNeedTick');
    if (hint) hint.hidden = true;
    try { sessionStorage.setItem('btc_tos_dismissed', '1'); } catch (e) {}
    if (wasOpen && window.btcOnboardingQueue) window.btcOnboardingQueue.done('terms');
    if (window.btcSheet && window.btcSheet.sync) window.btcSheet.sync();
};
window._acceptTos = async function() {
    var check = document.getElementById('tosModalCheck');
    if (!check || !check.checked) { _tosNeedsTick(); return; }
    var btn = document.getElementById('tosAcceptBtn');
    if (btn) { btn.textContent = 'Saving...'; btn.disabled = true; }
    try {
        if (currentUser && auth.currentUser && !auth.currentUser.isAnonymous) {
            var tosUid = auth.currentUser.uid;
            var tosRef = db.collection('users').doc(tosUid);
            var tosDoc = await tosRef.get();
            // Hardening only: _showTosModal runs after loadUser sees an
            // existing doc, so this create branch is almost never reached.
            // created can only be set on create. A TOS-only merge would open
            // a doc without it, and a later client write cannot add it.
            var tosMerge = {
                tosVersion: TOS_CURRENT_VERSION,
                tosAcceptedAt: firebase.firestore.FieldValue.serverTimestamp()
            };
            if (!tosDoc.exists) {
                try {
                    await tosRef.set(clientCreatePayload(tosMerge));
                } catch (tosCreateErr) {
                    if (!tosCreateErr || tosCreateErr.code !== 'permission-denied') throw tosCreateErr;
                    await tosRef.set({
                        tosVersion: TOS_CURRENT_VERSION,
                        tosAcceptedAt: firebase.firestore.FieldValue.serverTimestamp()
                    }, { merge: true });
                }
            } else {
                await tosRef.set(tosMerge, { merge: true });
            }
            currentUser.tosVersion = TOS_CURRENT_VERSION;
            // Update local cache
            try {
                var cached = JSON.parse(localStorage.getItem('btc_profile_cache') || 'null');
                if (cached && cached.data) { cached.data.tosVersion = TOS_CURRENT_VERSION; localStorage.setItem('btc_profile_cache', JSON.stringify(cached)); }
            } catch(e) {}
        }
        var m = document.getElementById('tosModal');
        if (m) m.classList.remove('open');
        if (window.btcOnboardingQueue) window.btcOnboardingQueue.done('terms');
        var modeCard = document.getElementById('bqModeHomeCard');
        if (modeCard) modeCard.style.display = '';
        flushAfterTos();
        if (typeof window.bqRefreshModeCard === 'function') {
            try { window.bqRefreshModeCard(); } catch (e) {}
        }
        if (typeof showToast === 'function') showToast('✅ Terms accepted. Welcome back!');
    } catch(e) {
        if (btn) { btn.textContent = 'Accept & Continue →'; btn.disabled = false; }
        if (typeof showToast === 'function') showToast('Error saving. Please try again.');
        console.error('[TOS] Accept error:', e);
    }
};

function renderAccountGoogleLinkButton() {
    var host = document.getElementById('accountGsiButtonHost');
    var fallback = document.getElementById('accountGoogleLinkFallback');
    if (!host || !gisApiReady()) return;
    ensureGoogleIdentityInit();
    host.innerHTML = '';
    host.style.display = 'block';
    try {
        google.accounts.id.renderButton(host, {
            type: 'standard',
            theme: 'filled_black',
            size: 'large',
            text: 'continue_with',
            shape: 'rectangular',
            logo_alignment: 'left',
            width: googleButtonWidth(host),
            click_listener: function() { window._accountLinkGoogle = true; }
        });
    } catch (e) {
        host.style.display = 'none';
        if (fallback) fallback.style.display = 'block';
        return;
    }
    if (!host.childNodes.length) {
        host.style.display = 'none';
        if (fallback) fallback.style.display = 'block';
        return;
    }
    if (fallback) fallback.style.display = 'none';
}

function mountAccountGoogleLinkButton() {
    var host = document.getElementById('accountGsiButtonHost');
    var fallback = document.getElementById('accountGoogleLinkFallback');
    if (!host) return;
    if (typeof isInAppBrowser === 'function' && isInAppBrowser()) {
        host.style.display = 'none';
        if (fallback) fallback.style.display = 'block';
        return;
    }
    if (!gisApiReady()) {
        if (fallback) fallback.style.display = 'block';
        loadGoogleIdentityScript().then(function() {
            renderAccountGoogleLinkButton();
        }).catch(function() {
            host.style.display = 'none';
            if (fallback) fallback.style.display = 'block';
        });
        return;
    }
    renderAccountGoogleLinkButton();
}

window.sendAccountLinkEmail = async function() {
    if (accountLinkTotpPending()) {
        if (typeof showToast === 'function') showToast(accountLinkTotpHoldMessage());
        return;
    }
    var input = document.getElementById('accountLinkEmail');
    var status = document.getElementById('accountLinkEmailStatus');
    var user = auth && auth.currentUser;
    var profile = (typeof currentUser !== 'undefined') ? currentUser : null;
    if (!user || !accountCanLinkSignIn(user, profile)) {
        if (typeof showToast === 'function') showToast('This account already has a sign-in method.');
        return;
    }
    var email = input ? String(input.value || '').trim() : '';
    if (!email || email.indexOf('@') < 1 || email.indexOf('.') < 0 || email.length > 100) {
        if (status) status.textContent = 'Enter the email you want to link.';
        if (typeof showToast === 'function') showToast('Enter the email you want to link.');
        return;
    }
    if (input) input.disabled = true;
    var sent = await requestAccountEmailLink(email, status);
    if (!sent && input) input.disabled = false;
};

async function requestAccountEmailLink(email, status) {
    if (accountLinkTotpPending()) {
        if (typeof showToast === 'function') showToast(accountLinkTotpHoldMessage());
        return false;
    }
    var user = auth && auth.currentUser;
    var profile = (typeof currentUser !== 'undefined') ? currentUser : null;
    if (!user) {
        if (status) status.textContent = 'Sign in, then try this.';
        return false;
    }
    if (user.isAnonymous && !accountCanLinkSignIn(user, profile)) {
        if (typeof showToast === 'function') showToast('This account already has a sign-in method.');
        return false;
    }
    var clean = String(email || '').trim();
    if (!clean || clean.indexOf('@') < 1 || clean.indexOf('.') < 0 || clean.length > 100) {
        if (status) status.textContent = 'Enter the email you want to link.';
        return false;
    }
    if (!user.isAnonymous) {
        var ready = await window.reauthForSensitiveAction('linking email');
        if (!ready) {
            if (status) status.textContent = 'Sign in again, then try this.';
            return false;
        }
        var payload = {};
        payload.email = clean;
        if (typeof mfaNeedsFreshCode === 'function' && mfaNeedsFreshCode() && typeof window._showFreshStepUp === 'function') {
            var proof = await window._showFreshStepUp('changeEmail');
            if (!proof) {
                if (status) status.textContent = 'Finish the authenticator check, then try again.';
                return false;
            }
            payload.freshProofId = proof;
        }
        try {
            await firebase.functions().httpsCallable('prepareEmailChange')(payload);
        } catch (err) {
            var code = err && err.code;
            var friendly = "That email can't be used.";
            if (code === 'functions/resource-exhausted' || code === 'resource-exhausted') friendly = 'Too many attempts. Try again later.';
            else if (code === 'functions/failed-precondition' || code === 'failed-precondition') friendly = 'Sign in again, then try this.';
            if (status) status.textContent = friendly;
            if (typeof showToast === 'function') showToast(friendly);
            return false;
        }
    }
    if (status) status.textContent = 'Sending a link…';
    writeAccountLinkIntent(user, clean);
    var sent = false;
    try { sent = await sendMagicLink(clean, { accountLink: true }); } catch (e) { sent = false; }
    if (!sent) {
        clearAccountLinkIntent();
        if (status) status.textContent = 'Could not send the link. Try again.';
        if (typeof showToast === 'function') showToast('Could not send the link. Try again.');
        return false;
    }
    if (status) status.textContent = 'Check your email. Open the link while this account is signed in. It does not create a new account.';
    if (typeof showToast === 'function') showToast('Check your email and open the link while you are signed in.');
    return true;
}

window.linkGoogleFromAccount = async function() {
    if (accountLinkTotpPending()) {
        if (typeof showToast === 'function') showToast(accountLinkTotpHoldMessage());
        return;
    }
    var user = auth && auth.currentUser;
    var profile = (typeof currentUser !== 'undefined') ? currentUser : null;
    if (!user || !accountCanLinkSignIn(user, profile)) {
        if (typeof showToast === 'function') showToast('This account already has a sign-in method.');
        return;
    }
    if (typeof isInAppBrowser === 'function' && isInAppBrowser()) {
        if (typeof showToast === 'function') showToast('Open this page in your browser to link Google.');
        return;
    }
    var host = document.getElementById('accountGsiButtonHost');
    if (host && host.childNodes.length && host.style.display !== 'none') {
        if (typeof showToast === 'function') showToast('Use the Google button above.');
        return;
    }
    var linkedUid = user.uid;
    var wasGuest = !!user.isAnonymous;
    try {
        var provider = new firebase.auth.GoogleAuthProvider();
        await user.linkWithPopup(provider);
    } catch (e) {
        var code = e && e.code;
        if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request' || code === 'auth/user-cancelled') return;
        if (code === 'auth/multi-factor-auth-required') {
            if (surfaceMfaRequired(e)) return;
        }
        var conflict = accountLinkConflictMessage(code);
        if (conflict) {
            if (typeof showToast === 'function') showToast(conflict);
            return;
        }
        if (typeof showToast === 'function') showToast('Could not link Google. You are still on this account.');
        return;
    }
    if (!auth.currentUser || auth.currentUser.uid !== linkedUid) {
        if (typeof showToast === 'function') showToast(accountLinkConflictMessage('auth/credential-already-in-use'));
        return;
    }
    try { localStorage.removeItem('btc_guest_link'); } catch (e1) {}
    if (wasGuest && typeof _handleSignInResultGlobal === 'function') {
        await _handleSignInResultGlobal(auth.currentUser, null, null);
    }
    if (typeof showToast === 'function') showToast('Google linked. You can use it to sign in next time.');
    refreshAccountSignInCard();
};

function presentSignOutLinkWarning(warning) {
    if (!warning || !warning.message) return;
    var existing = document.getElementById('signOutLinkWarning');
    if (existing) existing.remove();
    var overlay = document.createElement('div');
    overlay.id = 'signOutLinkWarning';
    var warnZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
    overlay.style.cssText = 'position:fixed;inset:0;z-index:' + warnZ + ';background:rgba(0,0,0,0.88);display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = '<div role="dialog" aria-modal="true" aria-labelledby="signOutLinkWarningTitle" style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:24px;max-width:380px;width:100%;text-align:center;box-shadow:0 16px 40px rgba(0,0,0,0.35);">' +
        '<div style="font-size:2rem;margin-bottom:8px;">⚠️</div>' +
        '<div id="signOutLinkWarningTitle" style="color:var(--heading,#fff);font-weight:800;font-size:1.05rem;margin-bottom:8px;">Sign out?</div>' +
        '<div style="color:var(--text,#fff);font-size:0.9rem;line-height:1.5;margin-bottom:16px;">' + accountLinkEscape(warning.message) + '</div>' +
        '<button type="button" onclick="goToSignInMethods()" style="width:100%;padding:12px;background:var(--accent,#f7931a);color:#fff;border:none;border-radius:10px;font-weight:700;font-size:0.9rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">Link a sign-in</button>' +
        '<button type="button" onclick="signOutUser(true)" style="width:100%;padding:10px;background:none;border:1px solid #ef4444;border-radius:10px;color:#ef4444;font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;">Sign out anyway</button>' +
        '</div>';
    document.body.appendChild(overlay);
}

function goToSignInMethods() {
    var warn = document.getElementById('signOutLinkWarning');
    if (warn) warn.remove();
    if (typeof showSettingsPage === 'function') showSettingsPage('account');
    setTimeout(function() {
        var card = document.getElementById('signInMethodsCard');
        if (card && card.scrollIntoView) {
            try { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { card.scrollIntoView(true); }
        }
    }, 80);
}
window.goToSignInMethods = goToSignInMethods;

var PENDING_DEVICE_REVOKE_KEY = 'btc_pending_device_revoke';
var PENDING_DEVICE_REVOKE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function readPendingDeviceRevokeState() {
    try {
        var raw = localStorage.getItem(PENDING_DEVICE_REVOKE_KEY);
        if (!raw) return { v: 1, items: [] };
        var parsed = JSON.parse(raw);
        if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.items)) return { v: 1, items: [] };
        var nowMs = Date.now();
        parsed.items = parsed.items.filter(function (it) {
            if (!it || !it.uid) return false;
            if (!it.deviceTokenHash && !it.deviceToken) return false;
            var at = Number(it.at);
            if (!isFinite(at) || nowMs - at > PENDING_DEVICE_REVOKE_MAX_AGE_MS) return false;
            return true;
        });
        return parsed;
    } catch (e) {
        return { v: 1, items: [] };
    }
}

function savePendingDeviceRevokeState(state) {
    try {
        if (!state || !state.items || !state.items.length) {
            localStorage.removeItem(PENDING_DEVICE_REVOKE_KEY);
            return;
        }
        localStorage.setItem(PENDING_DEVICE_REVOKE_KEY, JSON.stringify({ v: 1, items: state.items }));
    } catch (e) {}
}

function queuePendingDeviceRevoke(uid, deviceToken, deviceTokenHash) {
    if (!uid) return;
    var state = readPendingDeviceRevokeState();
    var prev = null;
    state.items = state.items.filter(function (it) {
        if (it && it.uid === uid) { prev = it; return false; }
        return true;
    });
    var item = { uid: uid, at: (prev && prev.at) || Date.now() };
    if (deviceTokenHash && /^[0-9a-f]{64}$/i.test(deviceTokenHash)) {
        item.deviceTokenHash = String(deviceTokenHash).toLowerCase();
    } else if (deviceToken && /^[0-9a-f]{64}$/i.test(deviceToken)) {
        item.deviceToken = String(deviceToken).toLowerCase();
    } else if (prev && prev.deviceTokenHash) {
        item.deviceTokenHash = prev.deviceTokenHash;
    } else if (prev && prev.deviceToken) {
        item.deviceToken = prev.deviceToken;
    } else {
        return;
    }
    state.items.push(item);
    savePendingDeviceRevokeState(state);
}

function removePendingDeviceRevoke(uid, item) {
    if (!uid) return;
    var state = readPendingDeviceRevokeState();
    state.items = state.items.filter(function (it) {
        if (!it || it.uid !== uid) return true;
        if (item && item.deviceTokenHash && it.deviceTokenHash === item.deviceTokenHash) return false;
        if (item && item.deviceToken && it.deviceToken === item.deviceToken) return false;
        if (!item) return false;
        return !(it.deviceTokenHash || it.deviceToken);
    });
    savePendingDeviceRevokeState(state);
}

function pendingDeviceRevokesForUser(uid) {
    if (!uid) return [];
    return readPendingDeviceRevokeState().items.filter(function (it) { return it.uid === uid; });
}

function hashMfaDeviceToken(token) {
    if (!token || !/^[0-9a-f]{64}$/i.test(token)) return Promise.resolve('');
    var hex = String(token).toLowerCase();
    if (typeof crypto === 'undefined' || !crypto.subtle || !crypto.subtle.digest) {
        return Promise.resolve('');
    }
    var bytes = new Uint8Array(32);
    for (var i = 0; i < 32; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
    return crypto.subtle.digest('SHA-256', bytes).then(function (buf) {
        var v = new Uint8Array(buf);
        var out = '';
        for (var j = 0; j < v.length; j++) out += ('0' + v[j].toString(16)).slice(-2);
        return out;
    }).catch(function () { return ''; });
}

function collectSignOutAuthTokens() {
    var idToken = '';
    var appCheckToken = '';
    var jobs = [];
    try {
        var user = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser : null;
        if (user && typeof user.getIdToken === 'function') {
            jobs.push(Promise.resolve(user.getIdToken()).then(function (t) { idToken = t || ''; }).catch(function () {}));
        }
    } catch (e) {}
    try {
        if (typeof window !== 'undefined' && typeof window._btcAppCheckForClaim === 'function') {
            jobs.push(window._btcAppCheckForClaim(2000).then(function (t) {
                if (t && t !== 'skip') appCheckToken = t;
            }).catch(function () {}));
        }
    } catch (e) {}
    if (!jobs.length) return Promise.resolve({ idToken: '', appCheckToken: '' });
    return Promise.all(jobs).then(function () {
        return { idToken: idToken, appCheckToken: appCheckToken };
    });
}

function signOutRevokeKeepalive(deviceToken, deviceTokenHash, tokens) {
    try {
        if (typeof fetch !== 'function') return Promise.resolve();
        var projectId = '';
        try { projectId = (firebase.app() && firebase.app().options && firebase.app().options.projectId) || ''; } catch (e) {}
        if (!projectId || !tokens || !tokens.idToken) return Promise.resolve();
        var data = {};
        if (deviceTokenHash && /^[0-9a-f]{64}$/i.test(deviceTokenHash)) data.deviceTokenHash = String(deviceTokenHash).toLowerCase();
        else if (deviceToken && /^[0-9a-f]{64}$/i.test(deviceToken)) data.deviceToken = String(deviceToken).toLowerCase();
        if (!data.deviceToken && !data.deviceTokenHash) return Promise.resolve();
        var headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tokens.idToken };
        if (tokens.appCheckToken) headers['X-Firebase-AppCheck'] = tokens.appCheckToken;
        return fetch('https://us-central1-' + projectId + '.cloudfunctions.net/totpRevokeDevice', {
            method: 'POST',
            headers: headers,
            body: JSON.stringify({ data: data }),
            keepalive: true,
            credentials: 'omit'
        }).catch(function () {});
    } catch (e) {
        return Promise.resolve();
    }
}

function pendingDeviceRevokePayload(item) {
    var payload = {};
    if (!item) return payload;
    if (item.deviceTokenHash && /^[0-9a-f]{64}$/i.test(item.deviceTokenHash)) {
        payload.deviceTokenHash = String(item.deviceTokenHash).toLowerCase();
    } else if (item.deviceToken && /^[0-9a-f]{64}$/i.test(item.deviceToken)) {
        payload.deviceToken = String(item.deviceToken).toLowerCase();
    }
    return payload;
}

function flushPendingDeviceRevokes(user) {
    if (!user || user.isAnonymous || !user.uid) return Promise.resolve();
    if (window._btcFlushingDeviceRevoke) return window._btcFlushingDeviceRevoke;
    var items = pendingDeviceRevokesForUser(user.uid);
    if (!items.length) return Promise.resolve();
    if (typeof firebase === 'undefined' || !firebase.functions) return Promise.resolve();
    window._btcFlushingDeviceRevoke = items.reduce(function (chain, item) {
        return chain.then(function () {
            var payload = pendingDeviceRevokePayload(item);
            if (!payload.deviceToken && !payload.deviceTokenHash) {
                removePendingDeviceRevoke(user.uid, item);
                return;
            }
            return firebase.functions().httpsCallable('totpRevokeDevice')(payload).then(function () {
                removePendingDeviceRevoke(user.uid, item);
            }).catch(function (err) {
                var code = String((err && err.code) || '');
                var msg = String((err && err.message) || '');
                if (code.indexOf('permission-denied') !== -1 || code.indexOf('invalid-argument') !== -1 ||
                    msg.indexOf('Device is not trusted') !== -1) {
                    removePendingDeviceRevoke(user.uid, item);
                }
            });
        });
    }, Promise.resolve()).then(function () {
        window._btcFlushingDeviceRevoke = null;
    }, function () {
        window._btcFlushingDeviceRevoke = null;
    });
    return window._btcFlushingDeviceRevoke;
}

function raceSignOutStep(promise, ms) {
    ms = (typeof ms === 'number' && isFinite(ms) && ms >= 0) ? ms : 1500;
    return Promise.race([
        Promise.resolve(promise).catch(function () {}),
        new Promise(function (resolve) { setTimeout(resolve, ms); })
    ]);
}

async function signOutUser(force) {
    if (force !== true) {
        var warning = signOutWarningForAccount(
            (typeof auth !== 'undefined' && auth) ? auth.currentUser : null,
            (typeof currentUser !== 'undefined') ? currentUser : null
        );
        if (warning) {
            presentSignOutLinkWarning(warning);
            return;
        }
    }
    var warnEl = document.getElementById('signOutLinkWarning');
    if (warnEl) warnEl.remove();
    // Capture tokens before storage is cleared. These requests need the
    // current session, so they start now and must not block the UI.
    var pushUid = (typeof auth !== 'undefined' && auth.currentUser) ? auth.currentUser.uid : '';
    var pushDevice = '';
    try { pushDevice = localStorage.getItem('btc_push_device') || ''; } catch (e) {}
    var mfaDeviceToken = '';
    try { if (pushUid) mfaDeviceToken = localStorage.getItem('btc_mfa_device_' + pushUid) || ''; } catch (e) {}
    var revokeAuthTokensP = collectSignOutAuthTokens();
    var cleanupJobs = [];
    try {
        if (pushUid && /^[A-Za-z0-9_-]{8,64}$/.test(pushDevice) && typeof db !== 'undefined') {
            cleanupJobs.push(db.collection('push_tokens').doc(pushUid).collection('devices').doc(pushDevice).delete());
        }
    } catch (e) {}
    try {
        if (typeof firebase !== 'undefined' && firebase.messaging) {
            cleanupJobs.push(firebase.messaging().deleteToken());
        }
    } catch (e) {}
    if (mfaDeviceToken && typeof firebase !== 'undefined' && firebase.functions) {
        try {
            cleanupJobs.push(firebase.functions().httpsCallable('totpRevokeDevice')({ deviceToken: mfaDeviceToken }));
        } catch (e) {}
    }
    // Sign the profile out of the UI immediately. Local account data is
    // cleared now so a shared device does not keep the previous profile.
    clearTotpHold();
    clearTotpVerified();
    clearAuthDisplay();
    clearUserLocalStorage();
    try { localStorage.setItem('btc_last_signed_in', '0'); } catch (eSignOut) {}
    // Write the pending-revoke marker after local account data is cleared so
    // a 1.5s cap or a lost callable cannot leave this device remembered. The
    // marker is preserved across account switches and only flushed for the
    // matching signed-in uid. The server still derives the owner from auth.
    if (mfaDeviceToken && pushUid) {
        queuePendingDeviceRevoke(pushUid, mfaDeviceToken, '');
        cleanupJobs.push(hashMfaDeviceToken(mfaDeviceToken).then(function (hash) {
            if (hash) queuePendingDeviceRevoke(pushUid, '', hash);
        }).then(function () {
            return revokeAuthTokensP;
        }).then(function (tokens) {
            var mine = pendingDeviceRevokesForUser(pushUid)[0] || {};
            return signOutRevokeKeepalive(mfaDeviceToken, mine.deviceTokenHash || '', tokens);
        }));
    }
    if (window.btcAuthDisplay && window.btcAuthDisplay.hideSigningShell) {
        try { window.btcAuthDisplay.hideSigningShell(); } catch (eShellOut) {}
    }
    if (typeof window.bqClearTopicDrafts === 'function') window.bqClearTopicDrafts();
    try {
        var settingsModal = document.getElementById('usernameModal');
        if (settingsModal) {
            settingsModal.classList.remove('open');
            settingsModal.style.zIndex = '';
        }
    } catch (eCloseSettings) {}
    // Network cleanup is capped at 1.5s so a slow connection cannot leave
    // the player waiting on the Sign Out button. The app and image caches
    // stay in place so the reload is not a cold download of the app shell.
    var cleanup = Promise.all(cleanupJobs.map(function (job) {
        return Promise.resolve(job).catch(function () {});
    }));
    await raceSignOutStep(cleanup, 1500);
    var signedOut = (typeof auth !== 'undefined' && auth && auth.signOut)
        ? auth.signOut()
        : Promise.resolve();
    await raceSignOutStep(signedOut, 1500);
    location.reload();
}

// --- RESTORING DELETED GLOBAL HANDLERS ---
window.hideUsernamePrompt = function() {
    const modal = document.getElementById('usernameModal');
    if (modal) {
        modal.classList.remove('open');
        modal.style.zIndex = '';
    }
    if (typeof flushAfterTos === 'function' && !tosBlocking()) {
        if (!chromeBlocksToasts() && typeof _toastQueue !== 'undefined' && _toastQueue.length && typeof window._showToastNow === 'function') {
            window._showToastNow(_toastQueue.shift());
        }
    }
    // Show guide return button if user navigated from the guide
    if (sessionStorage.getItem('btc_return_guide') === '1' && typeof showGuideReturnBtn === 'function') {
        showGuideReturnBtn();
    }
    // One-shot callback - used e.g. by Charity tab to return after faction selection
    if (typeof window._onSettingsClose === 'function') {
        var cb = window._onSettingsClose;
        window._onSettingsClose = null;
        setTimeout(cb, 150);
    }
};

// Returns true if the given username (case-insensitive) is already taken by someone other than excludeUid.
async function isUsernameTaken(username, excludeUid) {
    try {
        var lowerName = username.toLowerCase();
        // Primary check: username_lower field (indexed, fast)
        var snap = await db.collection('public_profiles')
            .where('username_lower', '==', lowerName)
            .limit(5)
            .get();
        // Also check case-insensitive against the username field for legacy users
        // who were created before username_lower was added
        var snapOrig = await db.collection('public_profiles')
            .where('username', '==', username)
            .limit(5)
            .get();
        // Merge both result sets (de-dupe by doc id)
        var allDocs = {};
        snap.docs.forEach(function(d) { allDocs[d.id] = d; });
        snapOrig.docs.forEach(function(d) { allDocs[d.id] = d; });
        var ids = Object.keys(allDocs);
        if (ids.length === 0) return false;
        // Allow if the only match is the requesting user themselves
        var others = ids.filter(function(id) { return id !== excludeUid; });
        if (others.length === 0) return false;
        // Backfill username_lower for any legacy doc that's missing it
        others.forEach(function(id) {
            var d = allDocs[id].data();
            if (!d.username_lower && d.username) {
                db.collection('users').doc(id)
                  .update({ username_lower: d.username.toLowerCase() })
                  .catch(function() {});
            }
        });
        return true;
    } catch(e) {
        console.warn('[isUsernameTaken] query failed:', e);
        return false; // fail open - don't block signup on a Firestore hiccup
    }
}

document.addEventListener('click', function(ev) {
    var t = ev.target;
    if (!t || !t.closest) return;
    if (!t.closest('#signupStartBtn')) return;
    var check = document.getElementById('signupTosCheck');
    if (!document.getElementById('usernameInput') || !check || check.checked) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    var row = document.getElementById('signupConsentRow');
    if (row) {
        row.classList.remove('shake');
        void row.offsetWidth;
        row.classList.add('shake');
    }
    var hint = document.getElementById('signupNeedTick');
    if (hint) hint.hidden = false;
}, true);

window.submitUsername = async function() {
    try {
    var signupCheck = document.getElementById('signupTosCheck');
    var signupRow = document.getElementById('signupConsentRow');
    if (document.getElementById('usernameInput') && signupCheck && !signupCheck.checked) {
        if (signupRow) {
            signupRow.classList.remove('shake');
            void signupRow.offsetWidth;
            signupRow.classList.add('shake');
        }
        var signupHint = document.getElementById('signupNeedTick');
        if (signupHint) signupHint.hidden = false;
        return;
    }
    // Check if this is the INITIAL SIGNUP modal or the settings username change
    var input = document.getElementById('usernameInput') || document.getElementById('newUsername');
    if (!input) { console.error('[submitUsername] No input found'); return; }
    var name = input.value.trim();
    if (!name) { showToast('Please enter a username!'); return; }
    if (name.length < 3) { showToast('Username must be at least 3 characters'); return; }
    if (name.length > 20) { showToast('Username must be 20 characters or less'); return; }
    if (/[\s\u180E\u200B-\u200D\u2060\uFEFF]/.test(name)) { showToast('⚠️ Usernames cannot contain spaces. Try ' + name.replace(/[\s\u180E\u200B-\u200D\u2060\uFEFF]+/g, '_') + ' instead.'); return; }
    if (/[^A-Za-z0-9_\-.]/g.test(name)) { showToast('⚠️ Username can only contain English letters, numbers, underscores, hyphens, and dots.'); return; }
    if (containsProfanity(name)) { showToast('⚠️ That username is not allowed.'); return; }

    // INITIAL SIGNUP (usernameInput exists = signup modal)
    if (document.getElementById('usernameInput')) {
        // Turnstile verification
        var tsToken = '';
        var tsEl = document.querySelector('#turnstileWidget [name="cf-turnstile-response"]');
        if (tsEl) tsToken = tsEl.value || '';
        if (!tsToken) {
            showToast('⏳ Security check pending, please try again in a moment.');
            var signupWidget = document.getElementById('turnstileWidget');
            if (signupWidget && signupWidget.getAttribute('data-rendered') !== '1' && typeof window._ensureTurnstile === 'function') {
                window._ensureTurnstile(signupWidget);
            } else if (window.turnstile) {
                window.turnstile.reset('#turnstileWidget');
            }
            return;
        }
        window._signupTurnstileToken = tsToken;

        var emailInput = document.getElementById('emailInput');
        var email = emailInput ? emailInput.value.trim() : '';
        var signupCountryEl = document.getElementById('signupCountryInput');
        var signupCountry = signupCountryEl ? signupCountryEl.value.trim().substring(0, 60) : '';
        // Validate country against the known list
        if (signupCountry && window._countryList && window._countryList.indexOf(signupCountry) === -1) {
            if (typeof showToast === 'function') showToast('\u26a0\ufe0f Please select a valid country from the dropdown list.');
            signupCountryEl.focus();
            return;
        }
        var enteredGiveaway = false;
        var lnAddressEl = document.getElementById('signupLnAddress');
        var lnAddress = lnAddressEl ? normalizeClientLn(lnAddressEl.value) : '';
        // Basic Lightning address validation (user@domain format)
        if (lnAddress && !clientLnValid(lnAddress)) {
            if (lnAddressEl) { lnAddressEl.style.borderColor = '#ef4444'; lnAddressEl.focus(); }
            showToast('⚡ Please enter a valid Lightning address (e.g. you@wallet.com) or leave it blank.');
            return;
        }
        if (lnAddress) {
            var confirmedSignup = await openWithdrawalAddress({ mode: 'signup', address: lnAddress, start: 'confirm' });
            if (!confirmedSignup) return;
            lnAddress = confirmedSignup;
            localStorage.setItem('btc_pending_ln_address', lnAddress);
        }

        if (email) {
            // Email provided - send magic link for verification
            var sent = await sendMagicLink(email);
            if (sent) {
                localStorage.setItem('btc_pending_username', name);
                localStorage.setItem('btc_pending_email', email);
                showToast('📧 Check your email for a verification link!');
                hideUsernamePrompt();
                // Also create the anonymous user immediately so they can start using the site
                await createUser(name, email, enteredGiveaway, lnAddress, signupCountry);
                return;
            }
        }

        // No email - create user directly (anonymous)
        await createUser(name, email, enteredGiveaway, lnAddress, signupCountry);
        return;
    }

    // SETTINGS USERNAME CHANGE (newUsername exists = settings page)
    if (!currentUser || currentUser._isLocal) { showToast('Sign in first to change username'); return; }
    var status = document.getElementById('usernameStatus');
    if (status) status.innerHTML = 'Checking...';
    var _settingsTaken = await isUsernameTaken(name, currentUser.uid);
    if (_settingsTaken) {
        if (status) status.innerHTML = '❌ Username taken';
        showToast('⚠️ That username is already taken. Please choose another.');
        return;
    }
    if (status) status.innerHTML = 'Saving...';
    try {
        await applyServerUsername(name);
        updateAuthButton();
        updateRankUI();
        if (status) status.textContent = 'Username updated';
        showToast('Username updated');
    } catch(e) {
        if (status) status.innerHTML = '❌ Error saving';
        showToast('Error updating username. Try again.');
    }
    } catch(topErr) {
        console.error('[submitUsername] Uncaught error:', topErr);
        if (typeof showToast === 'function') showToast('Error: ' + (topErr.message || 'Unknown error. Please try again.'));
    }
};

window.exportUserData = function() {
    if (!currentUser) return;
    const data = JSON.stringify(currentUser, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bitcoin_archive_user_data.json';
    link.click();
};


// ---- Prefetch BTC price from the shared worker cache (don't wait for auth) ----
if (!localStorage.getItem('btc_last_price') || Date.now() - parseInt(localStorage.getItem('btc_price_ts') || '0') > 300000 || !localStorage.getItem('btc_last_height') || Date.now() - parseInt(localStorage.getItem('btc_height_ts') || '0') > 300000) {
    var _btcHost = (location.hostname === 'localhost' || location.hostname === '127.0.0.1') ? location.origin : 'https://jolly-surf-219enacho-search.needcreations.workers.dev';
    fetch(_btcHost + '/btc-data').then(function(r){return r.json()}).then(function(d){
        if (d && d.price) { localStorage.setItem('btc_last_price', String(d.price)); localStorage.setItem('btc_price_ts', Date.now().toString()); }
        if (d && d.blockHeight) { localStorage.setItem('btc_last_height', String(d.blockHeight)); localStorage.setItem('btc_height_ts', Date.now().toString()); }
    }).catch(function(){});
}

var LN_PERMANENT_WARNING = 'This will be your permanent Lightning Address for withdrawals. If you ever need to change it, contact support at info.603btc@gmail.com.';
var LN_READONLY_NOTE = 'This is your permanent Lightning Address for withdrawals. If you ever need to change it, contact support at info.603btc@gmail.com.';
var LN_DOUBLE_CHECK = 'Please double-check this is written exactly right';
var LN_SET_TITLE = 'Set your withdrawal Lightning Address';
var LN_TURNSTILE_SITEKEY = '0x4AAAAAAD-ivgpRkbXpgz86';

function _savedWithdrawalLn() {
    var u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : null;
    if (!u) return '';
    return normalizeClientLn(u.lightningAddress || u.lightning || u.lnAddress || '');
}

function _withdrawalLnEligible() {
    var saved = _savedWithdrawalLn();
    if (!saved || !clientLnValid(saved)) return true;
    try { if (sessionStorage.getItem('btc_ln_needs_reset') === '1') return true; } catch (e) {}
    return false;
}

function _lnBtn(label, primary) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = primary
        ? 'flex:1;padding:12px;background:#f97316;color:#fff;border:none;border-radius:12px;font-size:0.92rem;font-weight:800;cursor:pointer;font-family:inherit;'
        : 'flex:1;padding:12px;background:transparent;color:#e2e8f0;border:1px solid #1e293b;border-radius:12px;font-size:0.92rem;font-weight:700;cursor:pointer;font-family:inherit;';
    return btn;
}

function openWithdrawalAddress(opts) {
    opts = opts || {};
    var mode = opts.mode || 'reset';
    var start = opts.start || (mode === 'readonly' ? 'readonly' : 'input');
    return new Promise(function (resolve) {
        var old = document.getElementById('lnAddrModal');
        if (old) old.remove();
        var settled = false;
        function finish(value) {
            if (settled) return;
            settled = true;
            var el = document.getElementById('lnAddrModal');
            if (el) el.remove();
            resolve(value || null);
        }

        var overlay = document.createElement('div');
        overlay.id = 'lnAddrModal';
        var lnZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(2,6,23,0.78);z-index:' + lnZ + ';display:flex;align-items:center;justify-content:center;padding:16px;';
        overlay.addEventListener('click', function (e) { if (e.target === overlay) finish(null); });

        var panel = document.createElement('div');
        panel.style.cssText = 'background:#0f172a;border:1px solid #1e293b;border-radius:16px;padding:22px;max-width:420px;width:100%;color:#e2e8f0;box-sizing:border-box;';

        var title = document.createElement('div');
        title.id = 'lnAddrTitle';
        title.textContent = mode === 'readonly' ? 'Withdrawal Lightning Address' : LN_SET_TITLE;
        title.style.cssText = 'font-size:1.05rem;font-weight:800;color:#fff;margin-bottom:12px;text-align:center;';
        panel.appendChild(title);

        var errorEl = document.createElement('div');
        errorEl.id = 'lnAddrError';
        errorEl.style.cssText = 'display:none;background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.35);border-radius:8px;padding:10px;margin-bottom:12px;font-size:0.78rem;color:#fca5a5;text-align:center;';
        function paintLnError(msg) {
            errorEl.textContent = msg || '';
            errorEl.style.display = msg ? 'block' : 'none';
        }
        panel.appendChild(errorEl);

        var stepInput = document.createElement('div');
        stepInput.id = 'lnAddrStepInput';
        var inputLabel = document.createElement('label');
        inputLabel.textContent = 'Lightning Address';
        inputLabel.style.cssText = 'display:block;font-size:0.78rem;color:#94a3b8;margin-bottom:6px;';
        var input = document.createElement('input');
        input.id = 'lnAddrInput';
        input.type = 'text';
        input.setAttribute('autocomplete', 'off');
        input.setAttribute('autocapitalize', 'off');
        input.setAttribute('spellcheck', 'false');
        input.placeholder = 'you@walletofsatoshi.com';
        input.value = opts.address ? String(opts.address) : '';
        input.style.cssText = 'width:100%;padding:12px;background:#020617;border:1px solid #1e293b;border-radius:10px;color:#e2e8f0;font-size:1rem;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;outline:none;box-sizing:border-box;';
        var nextRow = document.createElement('div');
        nextRow.style.cssText = 'display:flex;gap:8px;margin-top:14px;';
        var cancelBtn = _lnBtn('Cancel', false);
        var nextBtn = _lnBtn('Continue', true);
        nextRow.appendChild(cancelBtn);
        nextRow.appendChild(nextBtn);
        stepInput.appendChild(inputLabel);
        stepInput.appendChild(input);
        stepInput.appendChild(nextRow);

        var stepConfirm = document.createElement('div');
        stepConfirm.id = 'lnAddrStepConfirm';
        var addrEl = document.createElement('div');
        addrEl.id = 'lnAddrConfirmText';
        addrEl.style.cssText = 'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:1.35rem;font-weight:700;color:#fff;text-align:center;word-break:break-all;line-height:1.35;margin:8px 0 12px;';
        var check = document.createElement('p');
        check.textContent = LN_DOUBLE_CHECK;
        check.style.cssText = 'margin:0 0 8px;font-size:0.95rem;font-weight:700;text-align:center;color:#fff;';
        var warn = document.createElement('p');
        warn.textContent = LN_PERMANENT_WARNING;
        warn.style.cssText = 'margin:0 0 14px;font-size:0.8rem;line-height:1.45;color:#cbd5e1;text-align:center;';
        var checkRow = document.createElement('label');
        checkRow.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:0.85rem;margin-bottom:12px;cursor:pointer;';
        var box = document.createElement('input');
        box.type = 'checkbox';
        box.id = 'lnAddrUnderstand';
        var boxText = document.createElement('span');
        boxText.textContent = 'I understand';
        checkRow.appendChild(box);
        checkRow.appendChild(boxText);
        var ts = document.createElement('div');
        ts.id = 'lnAddrTurnstile';
        ts.style.cssText = 'margin-bottom:12px;';
        var confirmRow = document.createElement('div');
        confirmRow.style.cssText = 'display:flex;gap:8px;';
        var backBtn = _lnBtn('Back / Edit', false);
        var confirmBtn = _lnBtn('Confirm', true);
        confirmBtn.id = 'lnAddrConfirmBtn';
        confirmBtn.disabled = true;
        confirmBtn.style.opacity = '0.55';
        confirmRow.appendChild(backBtn);
        confirmRow.appendChild(confirmBtn);
        stepConfirm.appendChild(addrEl);
        stepConfirm.appendChild(check);
        stepConfirm.appendChild(warn);
        stepConfirm.appendChild(checkRow);
        stepConfirm.appendChild(ts);
        stepConfirm.appendChild(confirmRow);

        var stepRead = document.createElement('div');
        stepRead.id = 'lnAddrStepReadonly';
        var readAddr = document.createElement('div');
        readAddr.id = 'lnAddrReadonlyText';
        readAddr.style.cssText = addrEl.style.cssText;
        var readNote = document.createElement('p');
        readNote.textContent = LN_READONLY_NOTE;
        readNote.style.cssText = 'margin:0 0 14px;font-size:0.8rem;line-height:1.45;color:#cbd5e1;text-align:center;';
        var closeBtn = _lnBtn('Close', true);
        stepRead.appendChild(readAddr);
        stepRead.appendChild(readNote);
        stepRead.appendChild(closeBtn);

        panel.appendChild(stepInput);
        panel.appendChild(stepConfirm);
        panel.appendChild(stepRead);
        overlay.appendChild(panel);

        var chosen = normalizeClientLn(opts.address || '');
        var widgetRendered = false;

        function paintLnStep(name) {
            stepInput.style.display = name === 'input' ? 'block' : 'none';
            stepConfirm.style.display = name === 'confirm' ? 'block' : 'none';
            stepRead.style.display = name === 'readonly' ? 'block' : 'none';
            title.textContent = name === 'readonly' ? 'Withdrawal Lightning Address' : LN_SET_TITLE;
            if (name === 'confirm' && mode === 'reset' && !widgetRendered) {
                widgetRendered = true;
                var lnWidget = document.getElementById('lnAddrTurnstile');
                if (lnWidget && !lnWidget.getAttribute('data-sitekey')) lnWidget.setAttribute('data-sitekey', LN_TURNSTILE_SITEKEY);
                if (typeof window._ensureTurnstile === 'function') window._ensureTurnstile(lnWidget);
            }
            if (name === 'confirm' && mode !== 'reset') ts.style.display = 'none';
        }

        function goConfirm(addr) {
            chosen = addr;
            addrEl.textContent = addr;
            box.checked = false;
            confirmBtn.disabled = true;
            confirmBtn.style.opacity = '0.55';
            paintLnError('');
            paintLnStep('confirm');
        }

        cancelBtn.addEventListener('click', function () { finish(null); });
        closeBtn.addEventListener('click', function () { finish(null); });
        nextBtn.addEventListener('click', function () {
            var addr = normalizeClientLn(input.value);
            if (!clientLnValid(addr)) {
                paintLnError('Enter a valid Lightning Address (e.g. you@walletofsatoshi.com)');
                return;
            }
            paintLnError('');
            goConfirm(addr);
        });
        backBtn.addEventListener('click', function () {
            input.value = chosen || input.value;
            paintLnStep('input');
        });
        box.addEventListener('change', function () {
            confirmBtn.disabled = !box.checked;
            confirmBtn.style.opacity = box.checked ? '1' : '0.55';
        });
        confirmBtn.addEventListener('click', function () {
            if (!box.checked || !chosen) return;
            confirmBtn.disabled = true;
            confirmBtn.textContent = 'Saving…';
            var pending = Promise.resolve({ ok: true, address: chosen });
            if (typeof opts.onConfirm === 'function') pending = Promise.resolve(opts.onConfirm(chosen));
            else if (mode === 'reset') pending = _callResetLightning(chosen);
            pending.then(function (result) {
                result = result || { ok: true, address: chosen };
                if (result.ok === false) {
                    paintLnError(result.error || 'Could not resolve Lightning Address. Check the address and try again.');
                    confirmBtn.textContent = 'Confirm';
                    confirmBtn.disabled = !box.checked;
                    confirmBtn.style.opacity = box.checked ? '1' : '0.55';
                    input.value = chosen;
                    paintLnStep('input');
                    return;
                }
                finish(result.address || chosen);
            }).catch(function (e) {
                paintLnError((e && e.message) ? e.message : 'Could not resolve Lightning Address. Check the address and try again.');
                confirmBtn.textContent = 'Confirm';
                confirmBtn.disabled = !box.checked;
                input.value = chosen;
                paintLnStep('input');
            });
        });

        if (mode === 'readonly' || start === 'readonly') {
            readAddr.textContent = normalizeClientLn(opts.address || _savedWithdrawalLn());
            paintLnStep('readonly');
        } else if (start === 'confirm' && clientLnValid(normalizeClientLn(opts.address || ''))) {
            goConfirm(normalizeClientLn(opts.address));
        } else {
            paintLnStep('input');
        }

        document.body.appendChild(overlay);
        if (stepInput.style.display !== 'none') {
            setTimeout(function () { try { input.focus(); } catch (e) {} }, 30);
        }
    });
}

function _callResetLightning(addr, proofId) {
    var token = '';
    var tsEl = document.querySelector('#lnAddrTurnstile [name="cf-turnstile-response"]');
    if (tsEl) token = tsEl.value || '';
    if (!token) return Promise.resolve({ ok: false, error: 'Security check pending — please wait a moment and try again.', code: 'turnstile' });
    var appCheckReady;
    try {
        appCheckReady = (typeof window._btcAppCheckForClaim === 'function')
            ? window._btcAppCheckForClaim(8000).then(function (token) {
                if (!token) throw new Error('app-check');
            })
            : firebase.appCheck().getToken(false);
    } catch (e) {
        return Promise.resolve({ ok: false, error: 'Security check failed. Refresh the page and try again.' });
    }
    var proofReady = Promise.resolve(proofId || '');
    if (!proofId && mfaNeedsFreshCode()) proofReady = window._showFreshStepUp('resetLightningAddress');
    return proofReady.then(function (proof) {
        if (proof === null) return { ok: false, error: 'Enter a fresh authenticator code to change your Lightning Address.', code: 'fresh' };
        return appCheckReady.then(function () {
            var fn = firebase.functions().httpsCallable('resetLightningAddressOnce');
            var body = { lightningAddress: addr, turnstileToken: token };
            if (proof) body.freshProofId = proof;
            return fn(body);
        });
    }).then(function (res) {
        if (res && res.ok === false && res.code === 'fresh') return res;
        var data = res && res.data ? res.data : {};
        if (!data.ok) return { ok: false, error: data.error || 'Could not resolve Lightning Address. Check the address and try again.', code: data.code || 'address_unresolved' };
        if (typeof currentUser !== 'undefined' && currentUser) {
            currentUser.lightning = data.address || addr;
            currentUser.lightningAddress = data.address || addr;
        }
        try { sessionStorage.removeItem('btc_ln_needs_reset'); } catch (e) {}
        if (typeof showToast === 'function') showToast('Lightning Address saved.');
        return { ok: true, address: data.address || addr };
    }).catch(function (e) {
        var msg = (e && e.message) ? e.message : 'Could not resolve Lightning Address. Check the address and try again.';
        if (!proofId && msg.indexOf('fresh authenticator') !== -1 && typeof window._showFreshStepUp === 'function') {
            return window._showFreshStepUp('resetLightningAddress').then(function (proof) {
                if (!proof) return { ok: false, error: msg, code: 'fresh' };
                return _callResetLightning(addr, proof);
            });
        }
        return { ok: false, error: msg, code: 'address_unresolved' };
    });
}

function showWithdrawalAddressReadonly(addr) {
    return openWithdrawalAddress({ mode: 'readonly', address: addr || _savedWithdrawalLn(), start: 'readonly' });
}

window.openWithdrawalAddress = openWithdrawalAddress;
window.showWithdrawalAddressReadonly = showWithdrawalAddressReadonly;
window._withdrawalLnEligible = _withdrawalLnEligible;


// ---- Init Firebase & Auth ----
// IndexedDB uid read starts as soon as this file runs, not inside auth.
startOptimisticProfilePaint();
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initRanking);
} else {
    initRanking();
}

// Leaderboard snapshots load when a board opens. Nothing is prefetched at boot.

// ---- OPENCLAW EXPORTS ----
if (typeof toggleLeaderboard !== "undefined") window.toggleLeaderboard = toggleLeaderboard;
if (typeof showUsernamePrompt !== "undefined") window.showUsernamePrompt = showUsernamePrompt;
// ---- Settings helper stubs ----
window.setDisplayBadge = function(badgeId) {
    if (!currentUser) return;
    currentUser.displayBadge = badgeId || '';
    // Save to Firestore
    if (typeof db !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous) {
        db.collection('users').doc(auth.currentUser.uid).update({ displayBadge: badgeId || '' }).catch(function() {});
    }
    // Save to localStorage as backup
    localStorage.setItem('btc_display_badge', badgeId || '');
    // Update all UI that shows the badge
    updateRankUI();
    updateAuthButton();
    showToast(badgeId ? '🏅 Display badge updated!' : '🏅 Using default rank emoji');
    // Refresh just the badge picker panel in-place - no full page re-render
    var _bp = document.getElementById('badgePickerPanel');
    if (_bp) {
        // Re-render badge options with updated selection
        var _lvl = (typeof getLevel === 'function') ? getLevel((currentUser && currentUser.points) || 0) : { emoji: '🌱', name: 'Newbie' };
        var _allE = [];
        if (typeof earnedBadges !== 'undefined' && typeof BADGE_DEFS !== 'undefined') {
            BADGE_DEFS.forEach(function(bd) { if (earnedBadges.has(bd.id)) _allE.push({ id: bd.id, emoji: bd.emoji, name: bd.name }); });
        }
        var _earnedHidden = JSON.parse(localStorage.getItem('btc_hidden_badges') || '[]');
        if (typeof HIDDEN_BADGES !== 'undefined') HIDDEN_BADGES.forEach(function(bd) { if (_earnedHidden.indexOf(bd.id) !== -1) _allE.push({ id: bd.id, emoji: bd.hidden ? (bd.revealEmoji || bd.emoji) : bd.emoji, name: bd.hidden ? (bd.revealName || bd.name) : bd.name }); });
        var _chosen = badgeId || '';
        var _ph = '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border);"><div style="color:var(--text-muted);font-size:0.75rem;margin-bottom:10px;">Choose a badge to show next to your name instead of your rank emoji.</div><div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">';
        _ph += '<div onclick="setDisplayBadge(\'\')" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid ' + (!_chosen ? 'var(--accent)' : 'var(--border)') + ';background:' + (!_chosen ? 'rgba(247,147,26,0.1)' : 'var(--card-bg)') + ';cursor:pointer;margin-bottom:6px;transition:0.2s;"><span style="font-size:1.3rem;">' + _lvl.emoji + '</span><div><div style="color:var(--text);font-size:0.85rem;font-weight:600;">' + _lvl.name + ' (Default)</div><div style="color:var(--text-faint);font-size:0.7rem;">Your current rank emoji</div></div>' + (!_chosen ? '<span style="margin-left:auto;color:var(--accent);font-size:0.8rem;font-weight:700;">✓</span>' : '') + '</div>';
        _allE.forEach(function(bd) {
            var _ic = _chosen === bd.id;
            _ph += '<div onclick="setDisplayBadge(\'' + bd.id + '\')" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid ' + (_ic ? 'var(--accent)' : 'var(--border)') + ';background:' + (_ic ? 'rgba(247,147,26,0.1)' : 'var(--card-bg)') + ';cursor:pointer;margin-bottom:6px;transition:0.2s;"><span style="font-size:1.3rem;">' + bd.emoji + '</span><div><div style="color:var(--text);font-size:0.85rem;font-weight:600;">' + bd.name + '</div></div>' + (_ic ? '<span style="margin-left:auto;color:var(--accent);font-size:0.8rem;font-weight:700;">✓</span>' : '') + '</div>';
        });
        _ph += '</div></div>';
        _bp.innerHTML = _ph;
        _bp.style.display = 'block';
    }
};
if (typeof changeUsername === 'undefined') window.changeUsername = async function(name) {
    // Read from input if no name passed
    if (!name) { var inp = document.getElementById('newUsername'); if (inp) name = inp.value.trim(); }
    if (name && /[\s\u180E\u200B-\u200D\u2060\uFEFF]/.test(name)) { showToast('⚠️ Usernames cannot contain spaces. Try ' + name.replace(/[\s\u180E\u200B-\u200D\u2060\uFEFF]+/g, '_') + ' instead.'); return; }
    // Strip non-ASCII (prevent Unicode/homoglyph bypass)
    if (name) name = name.replace(/[^\x20-\x7E]/g, '').replace(/[\\'"<>]/g, '').trim();
    if (!name || name.length < 3) { showToast('Username must be at least 3 characters'); return; }
    if (name.length > 20) { showToast('Username max 20 characters'); return; }
    if (containsProfanity(name)) { showToast('⚠️ That username is not allowed.'); return; }
    if (typeof isCleanText === 'function' && !isCleanText(name)) { showToast('Username contains inappropriate language'); return; }
    if (auth && auth.currentUser && db) {
        try { await applyServerUsername(name); }
        catch (e) { showToast(e.message || 'Could not save that username.'); return; }
    } else {
        showToast('Sign in before choosing a username.');
        return;
    }
    updateAuthButton(); updateRankUI();
    showToast('Username updated');
    // Update the "Current username" label and button to confirm
    var curLabel = document.querySelector('[id="currentUsernameLabel"]');
    if (!curLabel) {
        // Find the label by content
        document.querySelectorAll('div, span').forEach(function(el) {
            if (el.textContent.indexOf('Current username:') !== -1 && !curLabel) curLabel = el;
        });
    }
    if (curLabel) curLabel.innerHTML = 'Current username: <strong style="color:var(--accent);">' + (typeof escapeHtml === 'function' ? escapeHtml(name) : name) + '</strong>';
    var btn = document.querySelector('button[onclick*="changeUsername"]');
    if (btn) {
        btn.textContent = '✅ Saved!';
        btn.style.background = '#22c55e';
        setTimeout(function() { btn.textContent = 'Save New Username'; btn.style.background = 'var(--accent)'; }, 2000);
    }
};
window.togglePushNotifications = function() {
    var run = function() {
        if (typeof window.enablePushFromTap !== 'function') return;
        window.enablePushFromTap().then(function() {
            if (typeof window.renderNotificationSettings === 'function') window.renderNotificationSettings();
        });
    };
    if (typeof window.enablePushFromTap === 'function') { run(); return; }
    var s = document.createElement('script');
    s.src = 'notifications.js?v=20261209_v2801';
    s.onload = run;
    document.body.appendChild(s);
};
if (typeof sendEmailVerification === 'undefined') window.sendEmailVerification = function() { if (auth && auth.currentUser && auth.currentUser.sendEmailVerification) { auth.currentUser.sendEmailVerification().then(function() { showToast('📧 Verification email sent!'); }).catch(function() { showToast('Could not send verification email'); }); } };
// ===== PHONE 2FA ENROLLMENT =====
// Uses Firebase Phone MFA (compat SDK v9)

window._mfaVerificationId = null;
window._mfaResolver = null; // for sign-in MFA challenge

window.disable2FA = async function() {
    if (!auth || !auth.currentUser) { showToast('Not signed in'); return; }
    var factors = auth.currentUser.multiFactor && auth.currentUser.multiFactor.enrolledFactors;
    if (!factors || factors.length === 0) { showToast('2FA is not enabled'); return; }
    try {
        for (var f of factors) {
            await auth.currentUser.multiFactor.unenroll(f);
        }
        await db.collection('users').doc(auth.currentUser.uid).update({ phoneVerified: false }).catch(function() {});
        try { await firebase.functions().httpsCallable('phoneFactorRemoved')({}); } catch (e) {}
        showToast('Phone verification is off');
        showSettingsPage('security');
    } catch(e) {
        if (e.code === 'auth/requires-recent-login') {
            showToast('⚠️ Please sign out and sign back in, then disable 2FA.');
        } else {
            showToast('Error disabling 2FA: ' + (e.message || 'try again'));
        }
    }
};

window.startMFAEnroll = async function() {
    if (!auth || !auth.currentUser) { showToast('Not signed in'); return; }
    var phoneInput = document.getElementById('mfaPhone');
    if (!phoneInput) { showToast('Phone input not found'); return; }
    var phone = phoneInput.value.trim();
    if (!phone) { showToast('Enter your phone number'); return; }
    // Auto-format US numbers
    if (/^[2-9]\d{9}$/.test(phone.replace(/[^\d]/g, ''))) {
        phone = '+1' + phone.replace(/[^\d]/g, '');
    } else if (/^[\d]{10}$/.test(phone.replace(/[^\d]/g, '')) && !phone.startsWith('+')) {
        phone = '+1' + phone.replace(/[^\d]/g, '');
    }
    if (!phone.startsWith('+')) {
        showToast('Include country code, e.g. +1 for US');
        return;
    }
    var status = document.getElementById('mfaStatus');
    if (status) status.textContent = 'Sending code...';
    try {
        // Create invisible reCAPTCHA if not already done
        if (!window._mfaRecaptcha) {
            var container = document.getElementById('mfaRecaptchaContainer');
            if (!container) {
                container = document.createElement('div');
                container.id = 'mfaRecaptchaContainer';
                container.style.display = 'none';
                document.body.appendChild(container);
            }
            window._mfaRecaptcha = new firebase.auth.RecaptchaVerifier('mfaRecaptchaContainer', { size: 'invisible' });
        }
        var session = await auth.currentUser.multiFactor.getSession();
        var phoneProvider = new firebase.auth.PhoneAuthProvider();
        window._mfaVerificationId = await phoneProvider.verifyPhoneNumber(
            { phoneNumber: phone, session: session },
            window._mfaRecaptcha
        );
        // Show code input
        var mfaVerify = document.getElementById('mfaVerify');
        if (mfaVerify) mfaVerify.style.display = 'block';
        if (status) status.textContent = '✅ Code sent! Check your messages.';
    } catch(e) {
        console.error('[MFA Enroll]', e.code, e.message);
        // Reset reCAPTCHA on error so it can be used again
        if (window._mfaRecaptcha) { try { window._mfaRecaptcha.clear(); } catch(_) {} window._mfaRecaptcha = null; }
        if (status) status.textContent = '';
        if (e.code === 'auth/requires-recent-login') {
            showToast('⚠️ Sign out and sign back in, then try enabling 2FA.');
        } else if (e.code === 'auth/invalid-phone-number') {
            showToast('⚠️ Invalid phone number. Use format: +1XXXXXXXXXX');
        } else if (e.code === 'auth/too-many-requests') {
            showToast('⚠️ Too many attempts. Please wait a few minutes.');
        } else {
            showToast('Error sending code: ' + (e.message || 'try again'));
        }
    }
};

window.verifyMFACode = async function() {
    if (!auth || !auth.currentUser) { showToast('Not signed in'); return; }
    var codeInput = document.getElementById('mfaCode');
    if (!codeInput) { showToast('Code input not found'); return; }
    var code = codeInput.value.trim();
    if (!code || code.length < 6) { showToast('Enter the 6-digit code'); return; }
    if (!window._mfaVerificationId) { showToast('Start enrollment first — click "Send Verification Code"'); return; }
    var status = document.getElementById('mfaStatus');
    if (status) status.textContent = 'Verifying...';
    try {
        var cred = firebase.auth.PhoneAuthProvider.credential(window._mfaVerificationId, code);
        var multiFactorAssertion = firebase.auth.PhoneMultiFactorGenerator.assertion(cred);
        await auth.currentUser.multiFactor.enroll(multiFactorAssertion, 'Phone Number');
        window._mfaVerificationId = null;
        try {
            var issued = await firebase.functions().httpsCallable('issueRecoveryCodes')({});
            if (issued && issued.data && issued.data.recoveryCodes) window._showRecoveryCodes(issued.data.recoveryCodes);
        } catch (codeErr) {}
        showToast('Phone verification is on. Sign out and back in once so it covers withdrawals and gifts.');
        showSettingsPage('security');
    } catch(e) {
        console.error('[MFA Verify]', e.code, e.message);
        if (status) status.textContent = '';
        if (e.code === 'auth/invalid-verification-code') {
            showToast('⚠️ Invalid code. Check your messages and try again.');
        } else if (e.code === 'auth/code-expired') {
            showToast('⚠️ Code expired. Click "Send Verification Code" to get a new one.');
            window._mfaVerificationId = null;
        } else {
            showToast('Verification failed: ' + (e.message || 'try again'));
        }
    }
};

// TOTP sign-in challenge — shown when totpEnabled===true and session not yet verified.
// Uses existing totpCheck Cloud Function. Calls loadUser again on success.
window._showTotpSignInChallenge = function(opts) {
    var refresh = !!(opts && opts.purpose === 'refresh');
    if (!refresh) {
        noteTotpHold(auth && auth.currentUser && auth.currentUser.uid);
        clearTotpVerified();
        if (auth && auth.currentUser) holdAuthDisplayForTotp(auth.currentUser.uid);
    }
    if (tosBlocking()) {
        window.runAfterTos(function() { window._showTotpSignInChallenge(opts); });
        return;
    }
    if (document.getElementById('totpSignInOverlay')) return;
    window._totpChallengeRefresh = refresh;
    var overlay = document.createElement('div');
    overlay.id = 'totpSignInOverlay';
    var totpZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100025) : 2100025;
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.88);z-index:' + totpZ + ';display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML =
        '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:28px 24px;max-width:340px;width:100%;text-align:center;">' +
            '<div style="font-size:2.5rem;margin-bottom:10px;">📱</div>' +
            '<div style="font-weight:800;font-size:1.1rem;color:var(--heading,#fff);margin-bottom:6px;">Authenticator Code</div>' +
            '<div style="color:var(--text-muted,#aaa);font-size:0.85rem;margin-bottom:16px;">' + (refresh ? 'Your sign-in is still active. Enter the code from your authenticator app to keep earning rewards.' : 'Open your authenticator app and enter the 6-digit code') + '</div>' +
            '<input id="totpSignInInput" type="text" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="one-time-code" style="width:100%;padding:14px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:1.6rem;text-align:center;letter-spacing:6px;font-family:inherit;outline:none;margin-bottom:10px;box-sizing:border-box;">' +
            '<label style="display:flex;align-items:flex-start;gap:8px;text-align:left;font-size:0.82rem;color:var(--text,#fff);margin:0 0 12px;cursor:pointer;line-height:1.35;">' +
            '<input id="totpRememberDevice" type="checkbox" checked style="margin-top:2px;">' +
            '<span>Remember this device for 30 days</span></label>' +
            '<div id="totpSignInStatus" style="font-size:0.8rem;color:var(--text-muted,#aaa);min-height:18px;margin-bottom:12px;"></div>' +
            '<button id="totpSignInBtn" onclick="window._submitTotpSignIn()" style="width:100%;padding:12px;background:var(--accent,#f97316);color:#fff;border:none;border-radius:10px;font-weight:700;font-size:0.95rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">Verify</button>' +
            '<button onclick="window._toggleRecoveryEntry()" style="width:100%;padding:10px;background:none;border:none;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">Use a recovery code</button>' +
            '<div id="totpRecoveryBox" style="display:none;margin-bottom:8px;">' +
            '<input id="totpRecoveryInput" type="text" autocomplete="one-time-code" placeholder="XXXX-XXXX" style="width:100%;padding:12px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:1rem;text-align:center;letter-spacing:2px;font-family:inherit;outline:none;margin-bottom:8px;box-sizing:border-box;">' +
            '<button onclick="window._submitRecoveryCode(\'totp\')" style="width:100%;padding:10px;background:none;border:1px solid var(--accent,#f97316);border-radius:10px;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;">Turn off 2FA with this code</button>' +
            '</div>' +
            '<button onclick="window._showLostAccess()" style="width:100%;padding:8px;background:none;border:none;color:var(--text-muted,#aaa);font-size:0.8rem;cursor:pointer;font-family:inherit;margin-bottom:4px;">Lost your device?</button>' +
            (refresh
                ? '<button type="button" id="totpRefreshCancel" onclick="window._cancelTotpRefresh()" style="width:100%;padding:10px;background:none;border:1px solid var(--border,#333);border-radius:10px;color:var(--text-muted,#aaa);font-size:0.85rem;cursor:pointer;font-family:inherit;">Cancel</button>'
                : '<button id="totpSignInCancel" onclick="signOutUser(true)" style="width:100%;padding:10px;background:none;border:1px solid var(--border,#333);border-radius:10px;color:var(--text-muted,#aaa);font-size:0.85rem;cursor:pointer;font-family:inherit;">Cancel (Sign out)</button>') +
        '</div>';
    document.body.appendChild(overlay);
    var signOutBtn = document.getElementById('totpSignInCancel');
    if (signOutBtn) {
        signOutBtn.addEventListener('click', function () {
            if (typeof window._mfaRefreshReject === 'function') window._mfaRefreshReject();
        }, true);
    }
    // Focus input and allow Enter key
    setTimeout(function() {
        var inp = document.getElementById('totpSignInInput');
        if (inp) {
            inp.focus();
            inp.addEventListener('keydown', function(e) { if (e.key === 'Enter') window._submitTotpSignIn(); });
        }
    }, 100);
};

window._cancelTotpRefresh = function () {
    var ov = document.getElementById('totpSignInOverlay');
    if (ov) ov.remove();
    window._totpChallengeRefresh = false;
    if (typeof window._mfaRefreshReject === 'function') window._mfaRefreshReject();
};

window._submitTotpSignIn = async function() {
    var inp = document.getElementById('totpSignInInput');
    var statusEl = document.getElementById('totpSignInStatus');
    var btn = document.getElementById('totpSignInBtn');
    if (!inp) return;
    var code = inp.value.trim();
    if (code.length < 6) {
        if (statusEl) statusEl.textContent = 'Enter the full 6-digit code';
        return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Verifying...'; }
    if (statusEl) statusEl.textContent = '';
    try {
        var rememberEl = document.getElementById('totpRememberDevice');
        var remember = !rememberEl || rememberEl.checked;
        var payload = { code: code, rememberDevice: remember === true };
        if (remember && auth && auth.currentUser) {
            try {
                var previous = localStorage.getItem(mfaDeviceKey(auth.currentUser.uid)) || '';
                if (/^[0-9a-f]{64}$/.test(previous)) payload.previousDeviceToken = previous;
            } catch (e0) {}
        }
        var checkFn = firebase.functions().httpsCallable('totpCheck');
        var checked = await checkFn(payload);
        var checkedData = (checked && checked.data) || {};
        if (auth && auth.currentUser && checkedData.sessionId) window._rememberMfaSession(auth.currentUser.uid, checkedData.sessionId, checkedData.expiresAt);
        if (auth && auth.currentUser) {
            if (checkedData.deviceToken) window._rememberMfaDevice(auth.currentUser.uid, checkedData.deviceToken);
            else if (!remember) mfaClearDevice(auth.currentUser.uid);
        }
        var ov = document.getElementById('totpSignInOverlay');
        if (ov) ov.remove();
        if (checkedData.recoveryCodes) window._showRecoveryCodes(checkedData.recoveryCodes);
        if (auth && auth.currentUser) noteTotpVerified(auth.currentUser.uid);
        clearTotpHold();
        window._totpChallengeRefresh = false;
        if (typeof window._mfaRefreshResolve === 'function') window._mfaRefreshResolve();
        _resumeAfterSecondFactor();
        if (typeof loadUser === 'function' && auth && auth.currentUser) {
            loadUser(auth.currentUser.uid).catch(function(e) { console.error('[TOTP] loadUser after verify failed:', e); });
        }
    } catch(e) {
        if (window._totpChallengeRefresh) {
            if (btn) { btn.disabled = false; btn.textContent = 'Verify'; }
            var refreshMsg = _mfaFailure(e);
            if (statusEl) statusEl.textContent = refreshMsg;
            if (inp) { inp.value = ''; inp.focus(); }
            return;
        }
        noteTotpHold(auth && auth.currentUser && auth.currentUser.uid);
        clearTotpVerified();
        clearAuthDisplay();
        if (auth && auth.currentUser && window.btcAuthDisplay && window.btcAuthDisplay.markNeeds2fa) {
            window.btcAuthDisplay.markNeeds2fa(auth.currentUser.uid);
        }
        if (typeof updateAuthButton === 'function') updateAuthButton();
        if (btn) { btn.disabled = false; btn.textContent = 'Verify'; }
        var msg = _mfaFailure(e);
        if (statusEl) statusEl.textContent = msg;
        if (inp) { inp.value = ''; inp.focus(); }
    }
};

// Show MFA sign-in challenge when user with phone 2FA tries to sign in
window._showMFASignInChallenge = async function(resolver) {
    if (tosBlocking()) {
        window.runAfterTos(function() { window._showMFASignInChallenge(resolver); });
        return;
    }
    // Guard against double-fire (direct catch + race catch both triggering)
    if (document.getElementById('mfaSignInOverlay')) return;
    window._mfaResolver = resolver;
    var overlay = document.createElement('div');
    overlay.id = 'mfaSignInOverlay';
    var mfaZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100025) : 2100025;
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:' + mfaZ + ';display:flex;align-items:center;justify-content:center;padding:16px;';

    // On Safari, reCAPTCHA required for phone auth is blocked by ITP — show helpful message instead
    var _isSafariMFA = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
    if (_isSafariMFA) {
        overlay.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:24px;max-width:340px;width:100%;text-align:center;">' +
            '<div style="font-size:2.5rem;margin-bottom:10px;">⚠️</div>' +
            '<div style="font-weight:800;font-size:1.1rem;color:var(--heading,#fff);margin-bottom:8px;">SMS 2FA unavailable on Safari</div>' +
            '<div style="color:var(--text-muted,#aaa);font-size:0.85rem;margin-bottom:16px;line-height:1.5;">Safari blocks the text-message step. Use Chrome or Firefox to enter the phone code, or use a recovery code below. That turns two-factor authentication off so you can sign in and switch to an authenticator app.</div>' +
            '<button onclick="window._toggleRecoveryEntry()" style="width:100%;padding:10px;background:none;border:none;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">Use a recovery code</button>' +
            '<div id="totpRecoveryBox" style="display:none;text-align:left;margin-bottom:8px;">' +
            '<input id="mfaRecoveryEmail" type="email" placeholder="Email on the account" style="width:100%;padding:10px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:0.9rem;font-family:inherit;outline:none;margin-bottom:8px;box-sizing:border-box;">' +
            '<input id="totpRecoveryInput" type="text" autocomplete="one-time-code" placeholder="XXXX-XXXX" style="width:100%;padding:10px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:1rem;text-align:center;letter-spacing:2px;font-family:inherit;outline:none;margin-bottom:8px;box-sizing:border-box;">' +
            '<button onclick="window._submitRecoveryCode(\'phone\')" style="width:100%;padding:10px;background:none;border:1px solid var(--accent,#f97316);border-radius:10px;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;">Turn off 2FA with this code</button>' +
            '</div>' +
            '<div id="mfaSignInStatus" style="font-size:0.8rem;color:var(--text-muted,#aaa);min-height:18px;margin-bottom:8px;"></div>' +
            '<button onclick="window._showLostAccess()" style="width:100%;padding:8px;background:none;border:none;color:var(--text-muted,#aaa);font-size:0.8rem;cursor:pointer;font-family:inherit;margin-bottom:4px;">Lost your device?</button>' +
            '<button onclick="window._cancelMFASignIn()" style="width:100%;padding:12px;background:var(--accent,#f97316);color:#fff;border:none;border-radius:10px;font-weight:700;font-size:0.95rem;cursor:pointer;font-family:inherit;">Cancel</button>' +
            '</div>';
        document.body.appendChild(overlay);
        var safariEmail = document.getElementById('mfaRecoveryEmail');
        if (safariEmail && window._mfaRecoveryEmail) safariEmail.value = window._mfaRecoveryEmail;
        return;
    }

    overlay.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:24px;max-width:340px;width:100%;text-align:center;">' +
        '<div style="font-size:2rem;margin-bottom:8px;">🔐</div>' +
        '<div style="font-weight:800;font-size:1.1rem;color:var(--heading,#fff);margin-bottom:6px;">Two-Factor Authentication</div>' +
        '<div style="color:var(--text-muted,#aaa);font-size:0.85rem;margin-bottom:16px;">Enter the code sent to your phone</div>' +
        '<input id="mfaSignInCode" type="text" inputmode="numeric" maxlength="6" placeholder="6-digit code" style="width:100%;padding:12px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:1.2rem;text-align:center;letter-spacing:4px;font-family:inherit;outline:none;margin-bottom:12px;box-sizing:border-box;">' +
        '<div id="mfaSignInStatus" style="font-size:0.8rem;color:var(--text-muted,#aaa);margin-bottom:10px;">Tap \"Send Code\" to receive your verification code</div>' +
        '<button onclick="window._sendMFACode()" id="mfaSendCodeBtn" style="width:100%;padding:12px;background:var(--accent,#f97316);color:#fff;border:none;border-radius:10px;font-weight:700;font-size:0.95rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">Send Code</button>' +
        '<button onclick="window._submitMFASignIn()" style="width:100%;padding:10px;background:none;border:1px solid var(--accent,#f97316);border-radius:10px;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">Verify</button>' +
        '<button onclick="window._sendMFACode()" style="display:none" id="mfaResendBtn">Resend Code</button>' +
        '<button onclick="window._toggleRecoveryEntry()" style="width:100%;padding:8px;background:none;border:none;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-bottom:8px;">Use a recovery code</button>' +
        '<div id="totpRecoveryBox" style="display:none;text-align:left;margin-bottom:8px;">' +
        '<input id="mfaRecoveryEmail" type="email" placeholder="Email on the account" style="width:100%;padding:10px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:0.9rem;font-family:inherit;outline:none;margin-bottom:8px;box-sizing:border-box;">' +
        '<input id="totpRecoveryInput" type="text" autocomplete="one-time-code" placeholder="XXXX-XXXX" style="width:100%;padding:10px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:1rem;text-align:center;letter-spacing:2px;font-family:inherit;outline:none;margin-bottom:8px;box-sizing:border-box;">' +
        '<button onclick="window._submitRecoveryCode(\'phone\')" style="width:100%;padding:10px;background:none;border:1px solid var(--accent,#f97316);border-radius:10px;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;">Turn off 2FA with this code</button>' +
        '</div>' +
        '<button onclick="window._showLostAccess()" style="width:100%;padding:8px;background:none;border:none;color:var(--text-muted,#aaa);font-size:0.8rem;cursor:pointer;font-family:inherit;margin-bottom:4px;">Lost your device?</button>' +
        '<button onclick="window._cancelMFASignIn()" style="width:100%;padding:10px;background:none;border:1px solid var(--border,#333);border-radius:10px;color:var(--text-muted,#aaa);font-size:0.85rem;cursor:pointer;font-family:inherit;">Cancel</button>' +
        '</div>';
    document.body.appendChild(overlay);
    var recoveryEmail = document.getElementById('mfaRecoveryEmail');
    if (recoveryEmail && window._mfaRecoveryEmail) recoveryEmail.value = window._mfaRecoveryEmail;
    // Send the code automatically
    window._sendMFACode = async function() {
        var statusEl = document.getElementById('mfaSignInStatus');
        if (statusEl) statusEl.textContent = '⏳ Sending code...';
        try {
            if (!window._mfaResolver) { if (statusEl) statusEl.textContent = '❌ Session expired — please sign in again'; return; }
            if (window._mfaSignInRecaptcha) { try { window._mfaSignInRecaptcha.clear(); } catch(_) {} window._mfaSignInRecaptcha = null; }
            // Use visible reCAPTCHA — invisible reCAPTCHA consistently hangs on Safari
            // regardless of container visibility tricks. Show it inside the overlay.
            var rc = document.getElementById('mfaSignInRecaptcha') || document.createElement('div');
            rc.id = 'mfaSignInRecaptcha';
            rc.style.cssText = 'margin:0 auto 12px auto;display:flex;justify-content:center;';
            // Insert before the Send Code button
            var sendBtn2 = document.getElementById('mfaSendCodeBtn');
            if (sendBtn2 && sendBtn2.parentNode && !rc.parentNode) sendBtn2.parentNode.insertBefore(rc, sendBtn2);
            else if (!rc.parentNode) document.body.appendChild(rc);
            window._mfaSignInRecaptcha = new firebase.auth.RecaptchaVerifier('mfaSignInRecaptcha', {
                size: 'normal',
                callback: function() {
                    // reCAPTCHA solved — proceed with sending code
                    window._sendMFACodeAfterRecaptcha();
                },
                'expired-callback': function() {
                    var statusEl = document.getElementById('mfaSignInStatus');
                    if (statusEl) statusEl.textContent = '⚠️ reCAPTCHA expired — tap Send Code again';
                }
            });
            window._mfaSignInRecaptcha.render();
            // Return early — _sendMFACodeAfterRecaptcha fires from the callback
            if (statusEl) statusEl.textContent = 'Complete the reCAPTCHA above, then code will be sent';
            // Stash phoneHint for use in callback
            window._mfaPhoneHint = window._mfaResolver.hints.find(function(h) { return h.factorId === firebase.auth.PhoneMultiFactorGenerator.FACTOR_ID; });
            window._sendMFACodeAfterRecaptcha = async function() {
                var statusEl2 = document.getElementById('mfaSignInStatus');
                if (statusEl2) statusEl2.textContent = '⏳ Sending code...';
                try {
                    var phoneProvider2 = new firebase.auth.PhoneAuthProvider();
                    window._mfaSignInVerificationId = await phoneProvider2.verifyPhoneNumber(
                        { multiFactorHint: window._mfaPhoneHint, session: window._mfaResolver.session },
                        window._mfaSignInRecaptcha
                    );
                    if (statusEl2) statusEl2.textContent = '✅ Code sent to ' + (window._mfaPhoneHint.phoneNumber || 'your phone');
                    var sendBtn3 = document.getElementById('mfaSendCodeBtn'); if (sendBtn3) sendBtn3.style.display = 'none';
                    var resendBtn2 = document.getElementById('mfaResendBtn'); if (resendBtn2) { resendBtn2.style.cssText = 'width:100%;padding:10px;background:none;border:1px solid var(--accent,#f97316);border-radius:10px;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-bottom:8px;'; }
                    var rcContainer = document.getElementById('mfaSignInRecaptcha'); if (rcContainer) rcContainer.style.display = 'none';
                } catch(e2) {
                    console.error('[MFA Sign-in challenge after recaptcha]', e2.code, e2.message);
                    if (window._mfaSignInRecaptcha) { try { window._mfaSignInRecaptcha.clear(); } catch(_) {} window._mfaSignInRecaptcha = null; }
                    if (statusEl2) statusEl2.textContent = '❌ ' + (e2.message || e2.code || 'Failed') + ' — tap Send Code again';
                }
            };
            return; // wait for reCAPTCHA callback
            // (unreachable — kept for phoneHint fallback path below)
            var phoneHint = window._mfaResolver.hints.find(function(h) { return h.factorId === firebase.auth.PhoneMultiFactorGenerator.FACTOR_ID; });
            if (phoneHint) {
                var phoneProvider = new firebase.auth.PhoneAuthProvider();
                window._mfaSignInVerificationId = await phoneProvider.verifyPhoneNumber(
                    { multiFactorHint: phoneHint, session: window._mfaResolver.session },
                    window._mfaSignInRecaptcha
                );
                if (statusEl) statusEl.textContent = '✅ Code sent to ' + (phoneHint.phoneNumber || 'your phone');
                var sendBtn = document.getElementById('mfaSendCodeBtn'); if (sendBtn) sendBtn.style.display = 'none';
                var resendBtn = document.getElementById('mfaResendBtn'); if (resendBtn) { resendBtn.style.display = 'block'; resendBtn.style.cssText += ';width:100%;padding:10px;background:none;border:1px solid var(--accent,#f97316);border-radius:10px;color:var(--accent,#f97316);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-bottom:8px;'; }
            } else {
                if (statusEl) statusEl.textContent = '❌ No phone 2FA found on this account';
            }
        } catch(e) {
            console.error('[MFA Sign-in challenge]', e.code, e.message);
            if (window._mfaSignInRecaptcha) { try { window._mfaSignInRecaptcha.clear(); } catch(_) {} window._mfaSignInRecaptcha = null; }
            if (statusEl) statusEl.textContent = '❌ ' + (e.message || e.code || 'Failed to send code') + ' — tap Resend';
        }
    };
    // Do NOT auto-call _sendMFACode() — Safari blocks invisible reCAPTCHA without a direct user gesture
    setTimeout(function() { var inp = document.getElementById('mfaSignInCode'); if (inp) inp.focus(); }, 200);
    // Allow Enter key
    setTimeout(function() {
        var inp = document.getElementById('mfaSignInCode');
        if (inp) inp.addEventListener('keydown', function(e) { if (e.key === 'Enter') window._submitMFASignIn(); });
    }, 250);
};

window._cancelMFASignIn = function() {
    var overlay = document.getElementById('mfaSignInOverlay');
    if (overlay) overlay.remove();
    window._mfaResolver = null;
    window._mfaSignInVerificationId = null;
    if (window._mfaSignInRecaptcha) { try { window._mfaSignInRecaptcha.clear(); } catch(_) {} window._mfaSignInRecaptcha = null; }
    if (typeof auth !== 'undefined') auth.signOut().catch(function(){});
};

window._submitMFASignIn = async function() {
    var code = (document.getElementById('mfaSignInCode') || {}).value || '';
    code = code.trim();
    if (!code || code.length < 6) { showToast('Enter the 6-digit code'); return; }
    if (!window._mfaResolver || !window._mfaSignInVerificationId) { showToast('Session expired. Please sign in again.'); return; }
    var statusEl = document.getElementById('mfaSignInStatus');
    if (statusEl) statusEl.textContent = 'Verifying...';
    try {
        var cred = firebase.auth.PhoneAuthProvider.credential(window._mfaSignInVerificationId, code);
        var assertion = firebase.auth.PhoneMultiFactorGenerator.assertion(cred);
        var result = await window._mfaResolver.resolveSignIn(assertion);
        window._mfaResolver = null;
        window._mfaSignInVerificationId = null;
        var overlay = document.getElementById('mfaSignInOverlay');
        if (overlay) overlay.remove();
        // Close the sign-in modal so user lands on app home
        if (typeof hideUsernamePrompt === 'function') hideUsernamePrompt();
        // Let the normal auth state change listener handle the rest
        loadUser(result.user.uid);
        showToast('✅ Signed in successfully!');
    } catch(e) {
        console.error('[MFA Sign-in submit]', e);
        if (statusEl) statusEl.textContent = '';
        if (e.code === 'auth/invalid-verification-code') {
            showToast('⚠️ Invalid code. Try again.');
        } else if (e.code === 'auth/code-expired') {
            showToast('⚠️ Code expired. Close and sign in again.');
        } else {
            showToast('Verification failed: ' + (e.message || 'try again'));
        }
    }
};
if (typeof sendPasswordReset === 'undefined') window.sendPasswordReset = function() {
    if (!(auth && auth.currentUser && auth.currentUser.email)) return;
    var uid = auth.currentUser.uid;
    auth.sendPasswordResetEmail(auth.currentUser.email).then(function() {
        var drop = Promise.resolve();
        if (typeof firebase !== 'undefined' && firebase.functions) {
            drop = firebase.functions().httpsCallable('totpRevokeAllTrust')({}).catch(function() {});
        }
        return drop.then(function() {
            try {
                localStorage.removeItem('btc_mfa_device_' + uid);
                mfaForgetSession(uid);
            } catch (e) {}
            showToast('Password reset email sent. Remembered devices were signed out.');
        });
    }).catch(function() { showToast('Could not send reset email'); });
};
if (typeof confirmDeleteAccount === 'undefined') window.confirmDeleteAccount = function () { if (typeof showToast === 'function') showToast('Open Settings and confirm deletion there.'); };
window._toggleRecoveryEntry = function () {
    var box = document.getElementById('totpRecoveryBox');
    if (box) box.style.display = box.style.display === 'none' ? 'block' : 'none';
};

window._showLostAccess = function () {
    if (document.getElementById('lostAccessOverlay')) return;
    var overlay = document.createElement('div');
    overlay.id = 'lostAccessOverlay';
    var lostZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100025) : 2100025;
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.88);z-index:' + lostZ + ';display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:24px;max-width:420px;width:100%;">' +
        '<div style="font-weight:800;font-size:1.05rem;color:var(--heading,#fff);margin-bottom:8px;">Lost your device?</div>' +
        '<div style="color:var(--text-muted,#aaa);font-size:0.88rem;line-height:1.55;margin-bottom:14px;">Enter one of the recovery codes you saved when you turned on two-factor authentication. That code works once and turns two-factor authentication off, so you can sign in and set it up again. If you lost those codes too, contact support. After they confirm it is you, they can turn it off.</div>' +
        '<button onclick="document.getElementById(\'lostAccessOverlay\').remove()" style="width:100%;padding:12px;background:var(--accent,#f97316);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;">OK</button>' +
        '</div>';
    document.body.appendChild(overlay);
};

window._showRecoveryCodes = function (codes) {
    window._recoveryCodesPlain = (codes || []).slice();
    var old = document.getElementById('recoveryCodesOverlay');
    if (old) old.remove();
    var lines = window._recoveryCodesPlain.map(function (c) {
        return '<div style="font-family:ui-monospace,monospace;font-size:1rem;letter-spacing:1px;padding:6px 0;border-bottom:1px solid var(--border,#333);">' + c + '</div>';
    }).join('');
    var overlay = document.createElement('div');
    overlay.id = 'recoveryCodesOverlay';
    var recZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100025) : 2100025;
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.9);z-index:' + recZ + ';display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:22px;max-width:420px;width:100%;max-height:90vh;overflow:auto;">' +
        '<div style="font-weight:800;font-size:1.05rem;color:var(--heading,#fff);margin-bottom:6px;">Save your recovery codes</div>' +
        '<div style="color:var(--text-muted,#aaa);font-size:0.82rem;line-height:1.5;margin-bottom:12px;">These are shown once. Each code works one time and turns two-factor authentication off. Store them somewhere safe.</div>' +
        '<div style="background:rgba(0,0,0,0.25);border-radius:10px;padding:8px 12px;margin-bottom:12px;">' + lines + '</div>' +
        '<div style="display:flex;gap:8px;margin-bottom:8px;">' +
        '<button onclick="window._copyRecoveryCodes()" style="flex:1;padding:10px;background:var(--accent,#f97316);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;">Copy</button>' +
        '<button onclick="window._downloadRecoveryCodes()" style="flex:1;padding:10px;background:none;border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-weight:700;cursor:pointer;font-family:inherit;">Download</button>' +
        '</div>' +
        '<button onclick="document.getElementById(\'recoveryCodesOverlay\').remove()" style="width:100%;padding:10px;background:none;border:1px solid var(--border,#333);border-radius:8px;color:var(--text-muted,#aaa);cursor:pointer;font-family:inherit;">I saved these codes</button>' +
        '</div>';
    document.body.appendChild(overlay);
};

window._copyRecoveryCodes = function () {
    var text = (window._recoveryCodesPlain || []).join('\n');
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { if (typeof showToast === 'function') showToast('Recovery codes copied'); });
    }
};

window._downloadRecoveryCodes = function () {
    var text = (window._recoveryCodesPlain || []).join('\n');
    if (!text) return;
    var blob = new Blob([text + '\n'], { type: 'text/plain' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'bitcoin-quest-recovery-codes.txt';
    a.click();
};

window._submitRecoveryCode = async function (kind) {
    var codeEl = document.getElementById('totpRecoveryInput');
    var emailEl = document.getElementById('mfaRecoveryEmail');
    var statusEl = document.getElementById(kind === 'phone' ? 'mfaSignInStatus' : 'totpSignInStatus');
    var code = codeEl ? codeEl.value.trim() : '';
    if (!code) { if (statusEl) statusEl.textContent = 'Enter a recovery code'; return; }
    try {
        var payload = { code: code };
        if (kind === 'phone') {
            payload.email = (emailEl && emailEl.value.trim()) || window._mfaRecoveryEmail || '';
            if (!payload.email) { if (statusEl) statusEl.textContent = 'Enter the email on the account'; return; }
        }
        await firebase.functions().httpsCallable('useRecoveryCode')(payload);
        var ov1 = document.getElementById('totpSignInOverlay'); if (ov1) ov1.remove();
        var ov2 = document.getElementById('mfaSignInOverlay'); if (ov2) ov2.remove();
        if (kind === 'phone') {
            if (typeof showToast === 'function') showToast('Two-factor authentication is off. Sign in again.');
            if (typeof auth !== 'undefined') auth.signOut().catch(function () {});
            return;
        }
        if (auth && auth.currentUser) {
            try {
                mfaForgetSession(auth.currentUser.uid);
                localStorage.removeItem('btc_mfa_device_' + auth.currentUser.uid);
            } catch (e) {}
        }
        if (typeof showToast === 'function') showToast('Two-factor authentication is off. You can turn it on again in Settings.');
        if (typeof loadUser === 'function' && auth && auth.currentUser) loadUser(auth.currentUser.uid);
    } catch (e) {
        if (statusEl) statusEl.textContent = _mfaFailure(e);
    }
};

window._regenerateRecoveryCodes = async function () {
    var codeEl = document.getElementById('totpRegenCode');
    var code = codeEl ? codeEl.value.trim() : '';
    try {
        var res = await firebase.functions().httpsCallable('regenerateRecoveryCodes')({ code: code });
        if (res && res.data && res.data.recoveryCodes) window._showRecoveryCodes(res.data.recoveryCodes);
        else if (typeof showToast === 'function') showToast('Could not create new codes');
    } catch (e) {
        if (typeof showToast === 'function') showToast(_mfaFailure(e));
    }
};

function mfaEscapeText(value) {
    return String(value || '').replace(/[&<>"']/g, function (c) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
}

function mfaWhen(ms) {
    var n = Number(ms);
    if (!n) return 'Unknown';
    try { return new Date(n).toLocaleString(); } catch (e) { return 'Unknown'; }
}

window._renderTrustedDevices = function (devices) {
    var list = document.getElementById('trustedDeviceList');
    if (!list) return;
    var rows = devices || [];
    if (!rows.length) {
        list.innerHTML = '<div style="color:var(--text-muted);font-size:0.78rem;margin-bottom:8px;">No remembered devices.</div>';
        return;
    }
    list.innerHTML = rows.map(function (device) {
        var id = String(device.id || '');
        if (!/^[a-f0-9]{32}$/.test(id)) return '';
        var label = mfaEscapeText(device.label || 'Browser');
        var mine = device.current ? ' · This device' : '';
        return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--border);">' +
            '<div style="text-align:left;"><div style="color:var(--heading);font-size:0.82rem;font-weight:700;">' + label + mine + '</div>' +
            '<div style="color:var(--text-muted);font-size:0.72rem;">Added ' + mfaEscapeText(mfaWhen(device.createdAtMs)) + ' · Last used ' + mfaEscapeText(mfaWhen(device.lastUsedAtMs)) + '</div></div>' +
            '<button type="button" onclick="window._removeTrustedDevice(\'' + id + '\',' + (device.current ? 'true' : 'false') + ')" style="padding:6px 10px;background:none;border:1px solid #ef4444;border-radius:8px;color:#ef4444;cursor:pointer;font-family:inherit;font-size:0.75rem;">Remove</button></div>';
    }).join('');
};

window._loadTrustedDevices = async function () {
    var list = document.getElementById('trustedDeviceList');
    if (!list || !auth || !auth.currentUser || typeof firebase === 'undefined' || !firebase.functions) return;
    try {
        var token = '';
        try { token = localStorage.getItem(mfaDeviceKey(auth.currentUser.uid)) || ''; } catch (e) {}
        var res = await firebase.functions().httpsCallable('totpListDevices')({ deviceToken: token });
        window._renderTrustedDevices((res && res.data && res.data.devices) || []);
    } catch (e) {
        list.innerHTML = '<div style="color:var(--text-faint);font-size:0.78rem;">Could not load devices. ' + mfaEscapeText(_mfaFailure(e)) + '</div>';
    }
};

window._removeTrustedDevice = async function (deviceId, isCurrent) {
    if (!/^[a-f0-9]{32}$/.test(deviceId || '')) return;
    try {
        await firebase.functions().httpsCallable('totpRevokeDevice')({ deviceId: deviceId });
        if (isCurrent && auth && auth.currentUser) mfaClearDevice(auth.currentUser.uid);
        if (typeof showToast === 'function') showToast('Device removed');
        window._loadTrustedDevices();
    } catch (e) {
        if (typeof showToast === 'function') showToast(_mfaFailure(e));
    }
};

window._signOutOtherDevices = async function () {
    try {
        var token = '';
        if (auth && auth.currentUser) {
            try { token = localStorage.getItem(mfaDeviceKey(auth.currentUser.uid)) || ''; } catch (e) {}
        }
        await firebase.functions().httpsCallable('totpSignOutOtherDevices')({ deviceToken: token });
        if (typeof showToast === 'function') showToast('Other devices were signed out');
        window._loadTrustedDevices();
    } catch (e) {
        if (typeof showToast === 'function') showToast(_mfaFailure(e));
    }
};

window._showFreshStepUp = function (action) {
    var copy = {
        resetLightningAddress: 'Enter a fresh authenticator code to change your Lightning Address. Remembering this device is not enough.',
        deleteAccount: 'Enter a fresh authenticator code to delete this account. Remembering this device is not enough.',
        disableTotp: 'Enter a fresh authenticator code to turn off two-factor authentication. A saved session is not enough.',
        regenerateRecoveryCodes: 'Enter a fresh authenticator code to create new recovery codes. A saved session is not enough.',
        changeEmail: 'Enter a fresh authenticator code to add or change your email. Remembering this device is not enough.',
        adminSetKillSwitch: 'Enter a fresh authenticator code to flip the kill switch. A remembered device is not enough, and the authenticator must be at least 24 hours old.',
        claimFavorBlock: 'Enter a fresh authenticator code to claim your Favor block. A remembered device is not enough.',
        adminSetFavorClaims: 'Enter a fresh authenticator code to change Favor claim settings.',
        adminFreezeFavorEpoch: 'Enter a fresh authenticator code to freeze a Favor epoch.',
        adminResolveFavorReview: 'Enter a fresh authenticator code to release a Favor review block.'
    };
    return new Promise(function (resolve) {
        var old = document.getElementById('freshStepUpOverlay');
        if (old) old.remove();
        var settled = false;
        function finish(value) {
            if (settled) return;
            settled = true;
            var el = document.getElementById('freshStepUpOverlay');
            if (el) el.remove();
            resolve(value);
        }
        var overlay = document.createElement('div');
        overlay.id = 'freshStepUpOverlay';
        overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.88);z-index:2200030;display:flex;align-items:center;justify-content:center;padding:16px;';
        overlay.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:24px;max-width:380px;width:100%;text-align:center;">' +
            '<div style="font-weight:800;font-size:1.05rem;color:var(--heading,#fff);margin-bottom:8px;">Fresh authenticator code</div>' +
            '<div style="color:var(--text-muted,#aaa);font-size:0.85rem;line-height:1.45;margin-bottom:14px;">' + mfaEscapeText(copy[action] || 'Enter a fresh authenticator code. A remembered device is not enough.') + '</div>' +
            '<input id="freshStepUpInput" type="text" inputmode="numeric" maxlength="6" placeholder="000000" autocomplete="one-time-code" style="width:100%;padding:14px;background:var(--input-bg,#111);border:1px solid var(--border,#333);border-radius:8px;color:var(--text,#fff);font-size:1.4rem;text-align:center;letter-spacing:6px;font-family:inherit;outline:none;margin-bottom:8px;box-sizing:border-box;">' +
            '<div id="freshStepUpStatus" style="font-size:0.8rem;color:var(--text-muted,#aaa);min-height:18px;margin-bottom:10px;"></div>' +
            '<button id="freshStepUpBtn" type="button" style="width:100%;padding:12px;background:var(--accent,#f97316);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:8px;">Continue</button>' +
            '<button id="freshStepUpCancel" type="button" style="width:100%;padding:10px;background:none;border:1px solid var(--border,#333);border-radius:10px;color:var(--text-muted,#aaa);cursor:pointer;font-family:inherit;">Cancel</button>' +
            '</div>';
        document.body.appendChild(overlay);
        overlay.querySelector('#freshStepUpCancel').addEventListener('click', function () { finish(null); });
        overlay.addEventListener('click', function (e) { if (e.target === overlay) finish(null); });
        var input = overlay.querySelector('#freshStepUpInput');
        var status = overlay.querySelector('#freshStepUpStatus');
        var button = overlay.querySelector('#freshStepUpBtn');
        async function submit() {
            var code = input ? input.value.trim() : '';
            if (code.length < 6) { if (status) status.textContent = 'Enter the full 6-digit code'; return; }
            if (button) { button.disabled = true; button.textContent = 'Checking...'; }
            try {
                var res = await firebase.functions().httpsCallable('totpStepUp')({ code: code, action: action });
                var proof = res && res.data && res.data.freshProofId;
                if (!proof) throw new Error('Enter a fresh authenticator code for this action.');
                finish(proof);
            } catch (e) {
                if (button) { button.disabled = false; button.textContent = 'Continue'; }
                if (status) status.textContent = _mfaFailure(e);
                if (input) { input.value = ''; input.focus(); }
            }
        }
        button.addEventListener('click', function () { submit(); });
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
        setTimeout(function () { try { input.focus(); } catch (e) {} }, 30);
    });
};

function mfaNeedsFreshCode() {
    return !!((window._mfaStatus && window._mfaStatus.enabled) || (typeof currentUser !== 'undefined' && currentUser && currentUser.totpEnabled));
}

async function loadTotpStatus() {
    var section = document.getElementById('twoFactorPanel') || document.getElementById('totpSection');
    if (!section) return;
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        section.innerHTML = '<div style="color:var(--text-faint);font-size:0.85rem;">Sign in to turn on two-factor authentication.</div>';
        return;
    }
    var user = auth.currentUser;
    var phoneEnrolled = user.multiFactor && user.multiFactor.enrolledFactors && user.multiFactor.enrolledFactors.length > 0;
    var hasEmail = !!(user.email);
    var emailVerified = !!user.emailVerified;
    var safari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent || '');
    try {
        var sessionId = '';
        try { sessionId = localStorage.getItem('btc_mfa_session_' + user.uid) || ''; } catch (e) {}
        var result = await firebase.functions().httpsCallable('totpStatus')({ sessionId: sessionId });
        var data = (result && result.data) || {};
        var totpOn = !!data.enabled;
        var phoneOn = phoneEnrolled || !!data.phoneEnabled;
        var status = totpOn && phoneOn ? 'Authenticator and phone are on' : (totpOn ? 'Authenticator app is on' : (phoneOn ? 'Phone verification is on' : 'Two-factor authentication is off'));
        var html = '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;">' +
            '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Two-factor authentication</div>' +
            '<div style="font-weight:800;color:var(--heading);font-size:1rem;margin-bottom:6px;">' + status + '</div>' +
            '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.5;margin-bottom:12px;">Works with email, Google, Facebook, Twitter, GitHub, Nostr, Lightning, and a guest who signs in. Phone texts need email, Google, Facebook, Twitter, or GitHub. Nostr and Lightning use an authenticator app.</div>';
        if (totpOn) {
            html += '<div style="display:flex;gap:8px;margin-bottom:8px;"><input id="totpDisableCode" inputmode="numeric" maxlength="6" placeholder="Code to turn off" style="flex:1;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:inherit;text-align:center;">' +
                '<button onclick="disableTotp()" style="padding:10px 14px;background:none;border:1px solid #ef4444;border-radius:8px;color:#ef4444;cursor:pointer;font-family:inherit;">Turn off</button></div>';
        } else {
            html += '<div id="totpSection"><button onclick="startTotpSetup()" style="width:100%;padding:10px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;margin-bottom:8px;">Set up authenticator app</button></div>';
        }
        if (phoneOn) {
            html += '<button onclick="disable2FA()" style="width:100%;padding:10px;background:none;border:1px solid #ef4444;border-radius:8px;color:#ef4444;cursor:pointer;font-family:inherit;margin-bottom:8px;">Turn off phone verification</button>';
        } else if (!hasEmail || !emailVerified) {
            html += '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:8px;">Verify an email to turn on phone texts. You can still use an authenticator app.</div>';
        } else if (safari) {
            html += '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:8px;">Safari blocks phone texts. Use an authenticator app on this browser.</div>';
        } else {
            html += '<div id="mfaSetup" style="margin-bottom:8px;">' +
                '<input type="tel" id="mfaPhone" placeholder="Phone number" style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:inherit;margin-bottom:8px;box-sizing:border-box;">' +
                '<button onclick="startMFAEnroll()" style="width:100%;padding:10px;background:none;border:1px solid var(--accent);border-radius:8px;color:var(--accent);font-weight:700;cursor:pointer;font-family:inherit;">Send phone code</button>' +
                '<div id="mfaVerify" style="display:none;margin-top:8px;"><input id="mfaCode" maxlength="6" placeholder="6-digit code" style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);text-align:center;margin-bottom:8px;box-sizing:border-box;">' +
                '<button onclick="verifyMFACode()" style="width:100%;padding:10px;background:#22c55e;color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer;font-family:inherit;">Verify phone</button></div>' +
                '<div id="mfaStatus" style="margin-top:6px;font-size:0.8rem;"></div></div>';
        }
        if (totpOn || phoneOn) {
            html += '<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);">' +
                '<div style="font-weight:700;color:var(--heading);font-size:0.85rem;margin-bottom:6px;">Recovery codes</div>' +
                '<div style="color:var(--text-muted);font-size:0.78rem;margin-bottom:8px;">Create a new set if you lost the ones you saved. This asks for a fresh authenticator code. A remembered device is not enough.</div>' +
                '<input id="totpRegenCode" maxlength="6" placeholder="Current authenticator code" style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);text-align:center;margin-bottom:8px;box-sizing:border-box;font-family:inherit;">' +
                '<button onclick="window._regenerateRecoveryCodes()" style="width:100%;padding:10px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);cursor:pointer;font-family:inherit;margin-bottom:8px;">Create new recovery codes</button>' +
                '<button onclick="window._showLostAccess()" style="width:100%;padding:8px;background:none;border:none;color:var(--accent);cursor:pointer;font-family:inherit;">Lost your device?</button>' +
                '</div>';
        }
        if (totpOn) {
            html += '<div id="trustedDevicesBlock" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);">' +
                '<div style="font-weight:700;color:var(--heading);font-size:0.85rem;margin-bottom:6px;">Remembered devices</div>' +
                '<div style="color:var(--text-muted);font-size:0.75rem;line-height:1.4;margin-bottom:8px;">A checked code prompt remembers this browser for 30 days. The server stores a short browser and system label, not your IP address.</div>' +
                '<div id="trustedDeviceList" style="color:var(--text-muted);font-size:0.78rem;">Loading devices…</div>' +
                '<button type="button" onclick="window._signOutOtherDevices()" style="width:100%;padding:10px;margin-top:8px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text);cursor:pointer;font-family:inherit;">Sign out other devices</button>' +
                '</div>';
        } else if (!phoneOn) {
            html += '<button onclick="window._showLostAccess()" style="width:100%;padding:8px;background:none;border:none;color:var(--text-muted);cursor:pointer;font-family:inherit;">Lost your device?</button>';
        }
        html += '</div>';
        section.innerHTML = html;
        if (totpOn) window._loadTrustedDevices();
        if (data.needsRecoveryCodes && (data.sessionVerified || data.phoneEnabled)) window._maybeOfferRecoveryCodes();
    } catch (e) {
        section.innerHTML = '<div style="color:var(--text-faint);font-size:0.8rem;padding:8px;">Could not load two-factor settings (' + _mfaFailure(e) + ')</div>' +
            '<button onclick="loadTotpStatus()" style="width:100%;padding:8px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text-muted);cursor:pointer;font-family:inherit;">Try again</button>';
    }
}

async function startTotpSetup() {
    try {
        var totpSetupFn = firebase.functions().httpsCallable('totpSetup');
        var result = await totpSetupFn();
        var qrDataUrl = result.data && (result.data.qr || result.data.qrUrl || result.data.qrDataUrl);
        if (qrDataUrl) {
            var area = document.getElementById('totpSetupArea') || document.getElementById('totpSection') || document.getElementById('twoFactorPanel');
            if (area) {
                area.style.display = 'block';
                area.innerHTML = '<div style="text-align:center;margin:12px 0;">' +
                    '<div style="color:var(--heading);font-weight:600;font-size:0.9rem;margin-bottom:8px;">Scan this QR code with your authenticator app:</div>' +
                    '<img src="' + qrDataUrl + '" style="width:200px;height:200px;border-radius:8px;border:2px solid var(--border);margin-bottom:12px;">' +
                    '<div style="color:var(--text-faint);font-size:0.75rem;margin-bottom:8px;">Or enter this key manually: <strong style="font-family:monospace;">' + (result.data.secret || '') + '</strong></div>' +
                    '<input type="text" id="totpVerifyCode" inputmode="numeric" placeholder="Enter 6-digit code" maxlength="6" style="width:100%;padding:10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.9rem;font-family:inherit;outline:none;text-align:center;margin-bottom:8px;">' +
                    '<button onclick="verifyTotpSetup()" style="width:100%;padding:10px;background:#22c55e;color:#fff;border:none;border-radius:8px;font-size:0.85rem;font-weight:600;cursor:pointer;">Verify & Enable</button>' +
                    '</div>';
            }
        } else {
            showToast('Could not load QR code. Check your connection and try again.');
        }
    } catch(e) {
        showToast('Error setting up authenticator: ' + (e.message || 'try again'));
    }
}

async function verifyTotpSetup() {
    var code = document.getElementById('totpVerifyCode');
    if (!code || code.value.trim().length !== 6) { showToast('Enter a 6-digit code'); return; }
    try {
        var verifyFn = firebase.functions().httpsCallable('totpVerify');
        var verified = await verifyFn({ code: code.value.trim() });
        var verifiedData = (verified && verified.data) || {};
        if (auth && auth.currentUser && verifiedData.sessionId) window._rememberMfaSession(auth.currentUser.uid, verifiedData.sessionId, verifiedData.expiresAt);
        if (verifiedData.recoveryCodes) window._showRecoveryCodes(verifiedData.recoveryCodes);
        showToast('Authenticator app is on');
        showSettingsPage('security');
    } catch(e) {
        showToast(_mfaFailure(e));
    }
}

async function disableTotp() {
    var code = document.getElementById('totpDisableCode');
    if (!code || code.value.trim().length !== 6) { showToast('Enter your current code'); return; }
    try {
        var disableFn = firebase.functions().httpsCallable('totpDisable');
        await disableFn({ code: code.value.trim() });
        if (auth && auth.currentUser) {
            try {
                mfaForgetSession(auth.currentUser.uid);
                localStorage.removeItem('btc_mfa_device_' + auth.currentUser.uid);
            } catch (err) {}
        }
        showToast('Authenticator app is off');
        showSettingsPage('security');
    } catch(e) {
        showToast(_mfaFailure(e));
    }
}


function clearUserData() {
    var userKeys = [
        'btc_visited_channels', 'btc_favs', 'btc_hidden_badges',
        'btc_asked_questions', 'btc_scholar_passed', 'btc_scholar_attempt_date',
        'btc_badges', 'btc_last_channel', 'btc_signin_email',
        'btc_nacho_equipped', 'btc_nacho_items_notified', 'btc_points',
        'btc_total_visits', 'btc_streak', 'btc_last_visit'
    ];
    userKeys.forEach(function(key) { localStorage.removeItem(key); });
    currentUser = null;
}

// ---- RESTORED: showSignInPrompt ----
function showSignInPrompt() {
    if (auth && auth.currentUser && !auth.currentUser.isAnonymous) {
        showSettings();
        return;
    }
    showUsernamePrompt();
}

// ===== LIGHTNING FEE (display only) =====
// The server decides and charges the fee (functions/src/lnFee.js LN_FEE_SATS).
// This copy only shows the player what will happen before they confirm.
window.BQ_LN_FEE_SATS = 10;
window.bqLnFeeQuote = function(gross) {
    var g = Math.floor(Number(gross) || 0);
    var fee = window.BQ_LN_FEE_SATS;
    var net = g - fee;
    return { gross: g, fee: fee, net: net > 0 ? net : 0, ok: net >= 1 };
};
// Resolves true only when the player taps Confirm.
window.bqConfirmLnFee = function(gross, label) {
    return new Promise(function(resolve) {
        var q = window.bqLnFeeQuote(gross);
        if (!q.ok) {
            if (typeof showToast === 'function') showToast('This claim is too small to cover the Lightning fee.');
            resolve(false);
            return;
        }
        var old = document.getElementById('lnFeeConfirmOverlay');
        if (old) old.remove();
        var ov = document.createElement('div');
        ov.id = 'lnFeeConfirmOverlay';
        ov.setAttribute('role', 'dialog');
        ov.setAttribute('aria-modal', 'true');
        ov.setAttribute('aria-labelledby', 'lnFeeConfirmTitle');
        var feeZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100020) : 2100020;
        ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:' + feeZ + ';display:flex;align-items:center;justify-content:center;padding:16px;';
        var row = 'display:flex;justify-content:space-between;gap:12px;padding:6px 0;font-size:0.88rem;';
        ov.innerHTML = '<div style="background:var(--bg-side,#14151f);border:1px solid var(--border,#333);border-radius:16px;padding:20px;max-width:360px;width:100%;box-sizing:border-box;">' +
            '<div id="lnFeeConfirmTitle" style="font-weight:800;font-size:1rem;color:var(--accent,#f7931a);text-align:center;margin-bottom:12px;">Confirm your claim</div>' +
            '<div style="' + row + 'color:var(--text-muted,#aaa);"><span>' + (label || 'Claim amount') + '</span><span>' + q.gross.toLocaleString() + ' sats</span></div>' +
            '<div style="' + row + 'color:var(--text-muted,#aaa);"><span>Lightning fee</span><span>−' + q.fee.toLocaleString() + ' sats</span></div>' +
            '<div style="' + row + 'border-top:1px solid var(--border,#333);margin-top:4px;padding-top:10px;font-weight:800;color:var(--text,#fff);"><span>You will receive</span><span>' + q.net.toLocaleString() + ' sats</span></div>' +
            '<div style="font-size:0.72rem;color:var(--text-faint,#888);line-height:1.45;margin:8px 0 14px;">Lightning payments cost a small routing fee. We take one flat fee from every claim so the math is simple.</div>' +
            '<button type="button" id="lnFeeConfirmYes" style="width:100%;min-height:44px;padding:12px;background:var(--accent,#f7931a);color:#fff;border:none;border-radius:12px;font-weight:700;font-size:0.92rem;cursor:pointer;font-family:inherit;">Confirm and claim ' + q.net.toLocaleString() + ' sats</button>' +
            '<button type="button" id="lnFeeConfirmNo" style="width:100%;min-height:44px;padding:10px;margin-top:8px;background:none;border:1px solid var(--border,#333);border-radius:12px;color:var(--text-muted,#aaa);font-size:0.85rem;cursor:pointer;font-family:inherit;">Cancel</button>' +
            '</div>';
        function done(v) {
            document.removeEventListener('keydown', onKey, true);
            ov.remove();
            resolve(v);
        }
        function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); done(false); } }
        document.addEventListener('keydown', onKey, true);
        ov.addEventListener('click', function(e) { if (e.target === ov) done(false); });
        document.body.appendChild(ov);
        document.getElementById('lnFeeConfirmYes').onclick = function() { done(true); };
        document.getElementById('lnFeeConfirmNo').onclick = function() { done(false); };
        setTimeout(function() { var y = document.getElementById('lnFeeConfirmYes'); if (y) y.focus(); }, 30);
    });
};

// ===== SATS CLAIM FLOW =====
window.saveSatsLnAddress = function() {
    var input = document.getElementById('satsLnAddrInput');
    var addr = input ? normalizeClientLn(input.value) : '';
    if (addr && !clientLnValid(addr)) {
        var status = document.getElementById('satsLnAddrStatus');
        if (status) status.textContent = 'Enter a valid Lightning Address (e.g. you@walletofsatoshi.com)';
        return;
    }
    openWithdrawalAddress({ mode: 'reset', address: addr, start: addr ? 'confirm' : 'input' });
};

// Cipher sats claim rules. Mirrors functions/src/cipherSatsClaim.js (CLAIM_MIN,
// CLAIM_MAX, PLAYER_DAILY_CAP) and cipherClaim.js (MIN_ACCOUNT_AGE_DAYS).
// The server config doc is admin-only and holds just an on/off flag.
window.CIPHER_SATS_RULES = { min: 100, max: 200, perDay: 200, ageDays: 7 };
window.cipherSatsWithdrawHint = function(bal) {
    var r = window.CIPHER_SATS_RULES;
    var b = Math.max(0, Math.floor(Number(bal) || 0));
    var lead = b >= r.min ? 'Ready to withdraw.' : 'Withdraw at ' + r.min + ' sats (' + (r.min - b) + ' more to go).';
    return lead + ' Up to ' + r.max + ' sats per claim and ' + r.perDay + ' per day. Needs a verified email, an account ' + r.ageDays + '+ days old, and a Lightning Address saved in Settings.';
};
window.cipherSatsHintHtml = function(bal) {
    return '<div class="cipher-sats-hint" role="note" style="font-size:0.72rem;color:var(--text-muted);margin-top:8px;line-height:1.35;">ⓘ ' + escapeHtml(window.cipherSatsWithdrawHint(bal)) + '</div>';
};

window.claimCipherSats = async function() {
    var bal = Math.max(0, Math.floor(Number(currentUser && currentUser.cipherSatsBalance) || 0));
    if (bal < window.CIPHER_SATS_RULES.min) return { success: false };
    if (window._cipherSatsClaiming) return { success: false };
    // Sats need a confirmed 18+ answer. Re-shows the age prompt when it is not.
    if (typeof window.bqSatsAge18Check === 'function' && !window.bqSatsAge18Check(currentUser)) return { success: false, code: 'age_18_required' };
    if (typeof firebase === 'undefined' || !firebase.functions) {
        if (typeof showToast === 'function') showToast('Sign in to claim cipher sats');
        return { success: false };
    }
    window._cipherSatsClaiming = true;
    try {
        var _gross = Math.min(bal, 200);
        var _ok = await window.bqConfirmLnFee(_gross, 'Cipher sats claim (up to)');
        if (!_ok) return { success: false, cancelled: true };
        var res = await firebase.functions().httpsCallable('claimCipherSats')({});
        var d = (res && res.data) || {};
        if (!d.success) {
            var _ageAsked = typeof window.bqSatsAge18Handle === 'function' && window.bqSatsAge18Handle(d, currentUser);
            if (!_ageAsked && typeof showToast === 'function') showToast(d.error || 'Could not claim cipher sats');
            return d;
        }
        if (typeof currentUser !== 'undefined' && currentUser && typeof d.balance === 'number') {
            currentUser.cipherSatsBalance = Math.max(0, Math.floor(d.balance));
        }
        if (typeof showToast === 'function') showToast('⚡ ' + (typeof d.sent === 'number' ? d.sent : (d.amount || 0)) + ' sats sent' + (d.fee ? ' (' + d.fee + ' sat Lightning fee)' : ''));
        var host = document.getElementById('nookKeysCiphers');
        if (host && typeof window.renderKeysAndCiphersPanel === 'function') window.renderKeysAndCiphersPanel(host);
        if (document.getElementById('cipherSatsBalanceSettings') && typeof showSettingsPage === 'function') showSettingsPage('sats');
        if (document.getElementById('nookTabContent') && typeof window._renderNookSubTabs === 'function') window._renderNookSubTabs();
        return d;
    } catch (e) {
        var _ageAsked2 = typeof window.bqSatsAge18Handle === 'function' && window.bqSatsAge18Handle(e, currentUser);
        if (!_ageAsked2 && typeof showToast === 'function') showToast((e && e.message) || 'Could not claim cipher sats');
        return { success: false };
    } finally {
        window._cipherSatsClaiming = false;
    }
};


// Stack any Settings-opened overlay above #usernameModal (CSS z-index 2100008)
// and above any already-open sibling overlay. Floor stays above Settings even
// when Settings is closed, so home → claim still wins against other shells.
window._bqAboveModalsZ = function(floor) {
    var top = Math.max(Number(floor) || 0, 2100010);
    var ids = [
        'usernameModal', 'satsClaimOverlay', 'lnFeeConfirmOverlay', 'lnAddrModal',
        'artistProfileModal', 'signOutLinkWarning', 'totpSignInOverlay', 'mfaSignInOverlay',
        'freshStepUpOverlay', 'reauthOverlay', 'changeEmailModal', 'accountLinkHold',
        'deleteAccountOverlay', 'nostrAuthOverlay', 'troubleSignInModal', 'usernameRepick',
        'lostAccessOverlay', 'recoveryCodesOverlay'
    ];
    for (var i = 0; i < ids.length; i++) {
        var el = document.getElementById(ids[i]);
        if (!el) continue;
        if (el.id === 'usernameModal' && !(el.classList && el.classList.contains('open'))) continue;
        var z = 0;
        if (el.style && el.style.zIndex) z = parseInt(el.style.zIndex, 10) || 0;
        if (!z && el.getAttribute) {
            var m = String(el.getAttribute('style') || '').match(/z-index:\s*(\d+)/i);
            if (m) z = parseInt(m[1], 10) || 0;
        }
        if (!z && typeof getComputedStyle === 'function') {
            try { z = parseInt(getComputedStyle(el).zIndex, 10) || 0; } catch (e) {}
        }
        if (z > top) top = z;
    }
    return top + 2;
};

window.initSatsClaim = function() {
    console.log('[SATS] initSatsClaim called', { currentUser: !!currentUser, auth: !!auth, authUser: !!auth?.currentUser, isAnon: auth?.currentUser?.isAnonymous });
    if (!currentUser || !auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        console.log('[SATS] BLOCKED: auth check failed');
        showToast('Sign in to claim sats');
        return;
    }
    // Sats need a confirmed 18+ answer. Re-shows the age prompt when it is not.
    if (typeof window.bqSatsAge18Check === 'function' && !window.bqSatsAge18Check(currentUser)) return;
    // All three offset counters (claimed, donated, exchanged) reduce the redeemable pool
    var availPts = spendableXp(currentUser);
    var _claimMath = (typeof window.claimableSats === 'function') ? window.claimableSats(currentUser) : null;
    var satsBalance = _claimMath ? _claimMath.balance : Math.floor(Math.max(0, availPts) / 10);
    var satsWithdrawn = _claimMath ? _claimMath.withdrawn : (currentUser.satsWithdrawn || 0);
    var _satCap = _claimMath ? _claimMath.cap : lifetimeSatCap();
    var lifetimeLeft = _claimMath ? _claimMath.lifetimeLeft : Math.max(0, _satCap - satsWithdrawn);
    var maxClaim = Math.min(satsBalance, 200, lifetimeLeft);
    console.log('[SATS] maxClaim:', maxClaim, '| satsBalance:', satsBalance, '| lifetimeLeft:', lifetimeLeft, '| satsWithdrawn:', satsWithdrawn);
    if (maxClaim < 100) {
        console.log('[SATS] BLOCKED: maxClaim < 100');
        showToast('⚡ Need at least 100 claimable sats (1,000 unclaimed XP) to withdraw. Keep earning!', 5000);
        return;
    }
    console.log('[SATS] Passed all checks, showing overlay');

    var overlay = document.createElement('div');
    overlay.id = 'satsClaimOverlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    var claimZ = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:' + claimZ + ';display:flex;align-items:center;justify-content:center;padding:16px;';
    function closeSatsClaim() {
        document.removeEventListener('keydown', onSatsClaimKey, true);
        if (overlay.parentNode) overlay.remove();
    }
    function onSatsClaimKey(e) {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        closeSatsClaim();
    }
    document.addEventListener('keydown', onSatsClaimKey, true);
    // Delay dismiss listener to prevent the originating button click from immediately closing it
    setTimeout(function() {
        overlay.onclick = function(e) { if (e.target === overlay) closeSatsClaim(); };
    }, 200);

    var _savedLnAddr = (typeof currentUser !== 'undefined' && currentUser) ? (currentUser.lightning || currentUser.lightningAddress || '') : '';
    window._satsClaimMaxClaim = maxClaim;
    window._satsClaimTab = 'ln';

    var html = '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:16px;padding:24px;max-width:400px;width:100%;max-height:80vh;overflow-y:auto;">';
    html += '<div style="text-align:center;margin-bottom:16px;"><span style="font-size:2rem;">⚡</span><div style="font-size:1.1rem;font-weight:800;color:var(--accent);margin-top:4px;">Claim Sats</div></div>';

    html += '<div style="background:rgba(249,115,22,0.1);border:1px solid rgba(249,115,22,0.3);border-radius:10px;padding:12px;margin-bottom:16px;text-align:center;">';
    html += '<div style="font-size:0.75rem;color:var(--text-muted);">You can claim up to</div>';
    html += '<div style="font-size:1.5rem;font-weight:900;color:var(--accent);">⚡ ' + maxClaim + ' sats</div>';
    html += '<div style="font-size:0.7rem;color:var(--text-faint);margin-top:2px;">A flat ' + window.BQ_LN_FEE_SATS + ' sat Lightning fee comes out of each claim. You will see the exact amount before you confirm.</div>';
    html += '</div>';

    html += '<div id="satsLnPanel">';
    html += '<div style="margin-bottom:10px;">';
    html += '<label style="display:block;font-size:0.78rem;color:var(--text-muted);margin-bottom:5px;">Your Lightning Address</label>';
    if (_savedLnAddr) {
        html += '<input id="satsLnAddr" type="text" readonly value="' + (typeof escapeHtml === 'function' ? escapeHtml(_savedLnAddr) : _savedLnAddr) + '" style="width:100%;padding:11px 13px;background:var(--input-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.88rem;font-family:inherit;outline:none;box-sizing:border-box;">';
        html += '<p style="margin:8px 0 0;font-size:0.75rem;color:var(--text-muted);line-height:1.45;">' + LN_ADDRESS_LOCKED_NOTICE + '</p>';
    } else {
        html += '<p style="margin:0 0 8px;font-size:0.75rem;color:var(--text-muted);line-height:1.45;">' + LN_ADDRESS_LOCK_NOTICE + '</p>';
        html += '<input id="satsLnAddr" type="text" placeholder="you@walletofsatoshi.com" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" style="width:100%;padding:11px 13px;background:var(--input-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.88rem;font-family:inherit;outline:none;box-sizing:border-box;">';
    }
    html += '</div>';
    html += '<div style="margin-bottom:12px;">';
    html += '<label style="display:block;font-size:0.78rem;color:var(--text-muted);margin-bottom:5px;">Amount <span style="color:var(--text-faint);">(100-' + maxClaim + ' sats)</span></label>';
    html += '<div style="display:flex;gap:6px;align-items:center;">';
    html += '<input id="satsLnAmount" type="number" min="100" max="' + maxClaim + '" value="' + maxClaim + '" style="flex:1;padding:11px 13px;background:var(--input-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:1rem;font-family:inherit;outline:none;text-align:center;font-weight:700;">';
    html += '<button onclick="document.getElementById(\'satsLnAmount\').value=' + maxClaim + '" style="padding:10px 12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--accent);font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;">Max</button>';
    html += '</div></div>';
    html += '<div style="font-size:0.7rem;color:#22c55e;margin-bottom:14px;">Your wallet receives sats automatically.</div>';
    html += '</div>';

    html += '<div id="satsClaimError" style="display:none;background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.3);border-radius:8px;padding:10px;margin-bottom:12px;font-size:0.78rem;color:#ef4444;text-align:center;"></div>';

    html += '<div id="satsClaimTurnstile" data-sitekey="0x4AAAAAAD-ivgpRkbXpgz86" data-theme="dark" data-size="flexible" style="margin-bottom:12px;"></div>';

    html += '<button id="satsClaimBtn" onclick="submitSatsClaim()" style="width:100%;padding:14px;background:var(--accent);color:#fff;border:none;border-radius:12px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;touch-action:manipulation;">⚡ Send Sats to My Wallet</button>';
    html += '<button onclick="document.getElementById(\'satsClaimOverlay\').remove()" style="width:100%;padding:12px;background:none;border:1px solid var(--border);border-radius:12px;color:var(--text-muted);font-size:0.85rem;cursor:pointer;font-family:inherit;margin-top:8px;">Cancel</button>';
    html += '</div>';

    overlay.innerHTML = html;
    document.body.appendChild(overlay);
    var cancelBtn = overlay.querySelector('button[onclick*="satsClaimOverlay"]');
    if (cancelBtn) cancelBtn.onclick = function(e) { e.preventDefault(); closeSatsClaim(); };
    // Successful claim removes the overlay; drop the Esc listener too.
    var _origRemove = overlay.remove.bind(overlay);
    overlay.remove = function() {
        document.removeEventListener('keydown', onSatsClaimKey, true);
        _origRemove();
    };
    if (typeof window._ensureTurnstile === 'function') window._ensureTurnstile(document.getElementById('satsClaimTurnstile'));
};


window.openClaimChat = function() {
    if (typeof hideUsernamePrompt === 'function') hideUsernamePrompt();
    if (window._chatOverlayOpen) return;
    if (typeof toggleChatOverlay === 'function') toggleChatOverlay();
};

window.openClaimTv = function() {
    if (typeof hideUsernamePrompt === 'function') hideUsernamePrompt();
    if (typeof go === 'function') go('timechain-tv');
};

window.openClaimLearn = function() {
    if (typeof hideUsernamePrompt === 'function') hideUsernamePrompt();
    if (typeof go === 'function') go('quests');
};

// Device fingerprint for multi-account detection (Fix #3)
function _generateDeviceFingerprint() {
    try {
        var canvas = document.createElement('canvas');
        var ctx = canvas.getContext('2d');
        ctx.textBaseline = 'top';
        ctx.font = '14px Arial';
        ctx.fillText('Bitcoin Education 🦌', 2, 2);
        var canvasData = canvas.toDataURL();

        var components = [
            navigator.userAgent || '',
            screen.width + 'x' + screen.height,
            screen.colorDepth,
            new Date().getTimezoneOffset(),
            navigator.language || '',
            navigator.hardwareConcurrency || 0,
            (navigator.deviceMemory || 0).toString(),
            typeof window.ontouchstart !== 'undefined' ? 'touch' : 'no-touch',
            canvasData.substring(canvasData.length - 50)
        ].join('|');

        // Simple hash
        var hash = 0;
        for (var i = 0; i < components.length; i++) {
            var chr = components.charCodeAt(i);
            hash = ((hash << 5) - hash) + chr;
            hash |= 0;
        }
        return Math.abs(hash).toString(36) + '_' + components.length.toString(36);
    } catch (e) {
        return 'err_' + Date.now().toString(36);
    }
}

window._satsClaimInProgress = false;
window._satsClaimTab = 'ln';

window.submitSatsClaim = async function() {
    if (window._satsClaimInProgress) return;
    var btn = document.getElementById('satsClaimBtn');
    var errorEl = document.getElementById('satsClaimError');
    if (!btn) return;

    var claimPayload;
    var lnAddrEl = document.getElementById('satsLnAddr');
    var lnAmtEl = document.getElementById('satsLnAmount');
    var lnAddr = normalizeClientLn(lnAddrEl ? lnAddrEl.value : '');
    var lnAmt = lnAmtEl ? parseInt(lnAmtEl.value, 10) : 0;
    if (!clientLnValid(lnAddr)) {
        if (errorEl) { errorEl.textContent = 'Enter a valid Lightning Address (e.g. you@walletofsatoshi.com)'; errorEl.style.display = 'block'; }
        return;
    }
    var _maxCl = window._satsClaimMaxClaim || 200;
    if (!lnAmt || lnAmt < 100 || lnAmt > _maxCl) {
        if (errorEl) { errorEl.textContent = 'Amount must be between 100 and ' + _maxCl + ' sats'; errorEl.style.display = 'block'; }
        return;
    }
    var savedNow = normalizeClientLn((typeof currentUser !== 'undefined' && currentUser) ? (currentUser.lightning || currentUser.lightningAddress || currentUser.lnAddress || '') : '');
    if (!savedNow || savedNow !== lnAddr) {
        var confirmedAddr = await openWithdrawalAddress({ mode: 'claim', address: lnAddr, start: 'confirm' });
        if (!confirmedAddr) return;
        lnAddr = confirmedAddr;
    }
    claimPayload = { lightningAddress: lnAddr, amount: lnAmt };
    var feeOk = await window.bqConfirmLnFee(lnAmt, 'Claim amount');
    if (!feeOk) return;

    // Hide previous errors
    if (errorEl) errorEl.style.display = 'none';

    window._satsClaimInProgress = true;
    btn.disabled = true;
    btn.textContent = '⏳ Sending to your address...';
    btn.style.opacity = '0.6';

    try {
        try {
            // Enforced on the server. Wait here, not during sign-in or Firestore.
            // httpsCallable attaches the token as X-Firebase-AppCheck.
            var _appTok = '';
            if (typeof window._btcAppCheckForClaim === 'function') {
                _appTok = await window._btcAppCheckForClaim(8000);
            } else {
                var _got = await firebase.appCheck().getToken(false);
                _appTok = _got && _got.token;
            }
            if (!_appTok) throw new Error('app-check');
        } catch (appCheckErr) {
            if (errorEl) { errorEl.textContent = 'Security check failed. Refresh the page and try again.'; errorEl.style.display = 'block'; }
            btn.disabled = false;
            btn.textContent = '⚡ Send Sats to My Wallet';
            btn.style.opacity = '1';
            window._satsClaimInProgress = false;
            return;
        }
        var claimSats = firebase.functions().httpsCallable('claimSats');
        // Generate device fingerprint for multi-account detection
        var _fp = _generateDeviceFingerprint();
        // Grab Turnstile token from faucet widget
        var _tsEl = document.querySelector('#satsClaimTurnstile [name="cf-turnstile-response"]');
        var _tsToken = _tsEl ? (_tsEl.value || '') : '';
        if (!_tsToken) {
            if (errorEl) { errorEl.textContent = 'Security check pending — please wait a moment and try again.'; errorEl.style.display = 'block'; }
            btn.disabled = false; btn.textContent = '⚡ Send Sats to My Wallet'; btn.style.opacity = '1';
            window._satsClaimInProgress = false;
            if (window.turnstile) window.turnstile.reset('#satsClaimTurnstile');
            return;
        }
        var result = await claimSats(Object.assign({}, claimPayload, { fingerprint: _fp, turnstileToken: _tsToken }));
        if (result.data && result.data.success) {
            var paidAmount = result.data.amount || 0;
            var sentAmount = typeof result.data.sent === 'number' ? result.data.sent : paidAmount;
            var feeAmount = typeof result.data.fee === 'number' ? result.data.fee : 0;
            currentUser.pointsClaimed = (currentUser.pointsClaimed || 0) + (paidAmount * 10);
            currentUser.satsWithdrawn = (currentUser.satsWithdrawn || 0) + paidAmount;
            currentUser.lastSatsClaim = new Date();
            document.getElementById('satsClaimOverlay').remove();
            window._satsClaimInProgress = false;
            // Secret badge: Dust Collector - track consecutive faucet claim days
            try {
                var _fcToday = new Date().toISOString().split('T')[0];
                var _fcLast = localStorage.getItem('btc_faucet_last_day');
                var _fcYest = new Date(Date.now() - 86400000).toISOString().split('T')[0];
                var _fcStreak = parseInt(localStorage.getItem('btc_faucet_streak') || '0');
                if (_fcLast === _fcYest) {
                    _fcStreak++;
                } else if (_fcLast !== _fcToday) {
                    _fcStreak = 1;
                }
                localStorage.setItem('btc_faucet_streak', String(_fcStreak));
                localStorage.setItem('btc_faucet_last_day', _fcToday);
            } catch(e) {}

            if (typeof notifySelfSatsClaim === 'function') notifySelfSatsClaim(paidAmount);
            // Celebration is Everything only. The claim itself already landed.
            if (typeof window.bqModeAllows === 'function' && !window.bqModeAllows('confetti')) {
                if (typeof showToast === 'function') showToast('Claimed ' + paidAmount + ' sats');
                setTimeout(function() { showSettingsPage('sats'); }, 500);
                return;
            }
            if (typeof launchConfetti === 'function') launchConfetti();
            var _totalClaimed = currentUser.satsWithdrawn || paidAmount;
            var _claimCap = lifetimeSatCap();
            var _remaining = Math.max(0, _claimCap - _totalClaimed);
            var _celebOverlay = document.createElement('div');
            _celebOverlay.id = 'satsCelebration';
            _celebOverlay.style.cssText = 'position:fixed;inset:0;z-index:100020;background:rgba(0,0,0,0.9);display:flex;align-items:center;justify-content:center;padding:20px;animation:fadeSlideIn 0.3s;';
            _celebOverlay.onclick = function(e) { if (e.target === _celebOverlay) _celebOverlay.remove(); };
            _celebOverlay.innerHTML = '<div style="background:linear-gradient(135deg,#1a1b2e,#12131f);border:2px solid #f7931a;border-radius:24px;padding:32px;max-width:360px;width:100%;text-align:center;animation:nachoPop 0.4s cubic-bezier(0.175,0.885,0.32,1.275);">' +
                '<div style="font-size:4rem;margin-bottom:12px;">⚡🎉</div>' +
                '<h2 style="color:#f7931a;font-size:1.4rem;margin:0 0 8px;">Sats Claimed!</h2>' +
                '<div style="font-size:2rem;font-weight:900;color:#fff;margin-bottom:8px;">' + sentAmount + ' sats</div>' +
                '<div style="font-size:0.85rem;color:#94a3b8;line-height:1.5;margin-bottom:16px;">sent to your Lightning wallet ⚡' + (feeAmount ? '<br>' + paidAmount + ' claimed − ' + feeAmount + ' sat Lightning fee' : '') + '<br>Check your wallet to confirm!</div>' +
                '<div style="padding:10px;background:rgba(247,147,26,0.08);border:1px solid rgba(247,147,26,0.2);border-radius:10px;margin-bottom:12px;">' +
                    '<div style="font-size:0.85rem;color:#f7931a;font-weight:800;">⚡ ' + _remaining.toLocaleString() + ' sats remaining to claim!</div>' +
                    '<div style="font-size:0.7rem;color:var(--text-faint);margin-top:3px;">' + _totalClaimed.toLocaleString() + ' / 15,000 lifetime total claimed</div>' +
                '</div>' +
                '<div style="padding:10px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.25);border-radius:10px;margin-bottom:16px;">' +
                    '<div style="font-size:0.75rem;color:#22c55e;font-weight:700;">🧡 Thank you for learning Bitcoin with us!</div>' +
                '</div>' +
                '<button onclick="document.getElementById(\'satsCelebration\').remove()" style="padding:14px 32px;background:#f7931a;color:#000;border:none;border-radius:12px;font-size:1rem;font-weight:800;cursor:pointer;font-family:inherit;">🚀 Stack more sats!</button>' +
            '</div>';
            document.body.appendChild(_celebOverlay);

            setTimeout(function() { showSettingsPage('sats'); }, 500);
        } else {
            var errMsg = (result.data && result.data.error) ? result.data.error : 'Claim failed - try again';
            if (typeof window.bqSatsAge18Handle === 'function') window.bqSatsAge18Handle(result.data, currentUser);
            if (typeof isSitewideCapError === 'function' && isSitewideCapError(null, result.data)) {
                if (typeof showSitewideCapCard === 'function') showSitewideCapCard();
            }
            if (errorEl) { errorEl.textContent = errMsg; errorEl.style.display = 'block'; }
            if (result.data && (result.data.code === 'address_unresolved' || String(errMsg).indexOf('Could not resolve Lightning Address') !== -1)) {
                try { sessionStorage.setItem('btc_ln_needs_reset', '1'); } catch (flagErr) {}
                openWithdrawalAddress({ mode: 'reset', address: lnAddr });
            }
            window._satsClaimInProgress = false;
            btn.disabled = false;
            btn.textContent = '⚡ Send Sats to My Wallet';
            btn.style.opacity = '1';
        }
    } catch(e) {
        console.error('Sats claim error:', e);
        var errMsg = e.message || 'Claim failed - try again';
        if (typeof window.bqSatsAge18Handle === 'function') window.bqSatsAge18Handle(e, currentUser);
        if (typeof isSitewideCapError === 'function' && isSitewideCapError(e)) {
            if (typeof showSitewideCapCard === 'function') showSitewideCapCard();
        }
        if (errorEl) { errorEl.textContent = errMsg; errorEl.style.display = 'block'; }
        window._satsClaimInProgress = false;
        btn.disabled = false;
        btn.textContent = '⚡ Send Sats to My Wallet';
        btn.style.opacity = '1';
    }
};

function _faucetAbuseBanButton(uid) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Ban';
    btn.style.cssText = 'padding:6px 10px;background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.4);border-radius:8px;color:#ef4444;font-size:0.72rem;font-weight:700;cursor:pointer;font-family:inherit;flex-shrink:0;';
    btn.addEventListener('click', function() { window.banFaucetReportedUser(uid); });
    return btn;
}

function _faucetAbuseAccountRow(acc) {
    var row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:8px;margin:4px 0 4px 8px;';
    var name = document.createElement('span');
    var flags = [];
    if (acc && acc.banned) flags.push('banned');
    if (acc && acc.satsDisabled) flags.push('sats disabled');
    name.textContent = ((acc && acc.displayName) || 'Bitcoiner') + ' · ' + ((acc && acc.uid) || '') + (flags.length ? ' · ' + flags.join(', ') : '');
    name.style.cssText = 'flex:1;font-size:0.75rem;color:var(--text);word-break:break-all;';
    row.appendChild(name);
    row.appendChild(_faucetAbuseBanButton(acc && acc.uid));
    return row;
}

window.renderFaucetAbuseAdmin = function(containerId) {
    var root = document.getElementById(containerId);
    if (!root) return;
    root.textContent = '';
    if (window._isAdminClaim !== true || typeof db === 'undefined' || !db) return;
    var card = document.createElement('div');
    card.style.cssText = 'background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:14px;';
    var title = document.createElement('div');
    title.textContent = 'Faucet abuse reports';
    title.style.cssText = 'font-weight:800;font-size:0.9rem;margin-bottom:6px;color:var(--text);';
    card.appendChild(title);
    var hint = document.createElement('div');
    hint.textContent = 'Daily 13:00 UTC. Display names and uids only. Ban uses your admin sign-in.';
    hint.style.cssText = 'font-size:0.72rem;color:var(--text-faint);margin-bottom:8px;';
    card.appendChild(hint);
    var status = document.createElement('div');
    status.textContent = 'Loading...';
    status.style.cssText = 'font-size:0.78rem;color:var(--text-muted);';
    card.appendChild(status);
    root.appendChild(card);
    db.collection('faucet_abuse_reports').orderBy('generatedAt', 'desc').limit(7).get().then(function(snap) {
        status.textContent = '';
        if (snap.empty) {
            status.textContent = 'No faucet reports yet.';
            return;
        }
        snap.forEach(function(doc) {
            var data = doc.data() || {};
            var counts = data.counts || {};
            var block = document.createElement('div');
            block.style.cssText = 'border-top:1px solid var(--border);padding-top:10px;margin-top:10px;';
            var head = document.createElement('div');
            head.textContent = doc.id + ' · ' + (counts.clusters || 0) + ' clusters · ' + (counts.unknownPayments || 0) + ' unknown · ' + (counts.addressConflicts || 0) + ' address locks';
            head.style.cssText = 'font-size:0.78rem;font-weight:700;color:var(--text);margin-bottom:6px;';
            block.appendChild(head);
            (data.clusters || []).forEach(function(cluster) {
                var line = document.createElement('div');
                line.style.cssText = 'font-size:0.75rem;color:var(--text-muted);margin-bottom:4px;';
                line.textContent = (cluster.kind || 'share') + (cluster.bannedLink ? ' · banned link' : '') + ': ' + (cluster.key || '');
                block.appendChild(line);
                (cluster.accounts || []).forEach(function(acc) {
                    block.appendChild(_faucetAbuseAccountRow(acc));
                });
            });
            (data.unknownPayments || []).forEach(function(row) {
                var line = document.createElement('div');
                line.style.cssText = 'font-size:0.75rem;color:#eab308;margin:4px 0;';
                line.textContent = 'Unknown payment · ' + (row.displayName || 'Bitcoiner') + ' · ' + (row.uid || '') + ' · ' + (row.amount || 0) + ' sats';
                block.appendChild(line);
                block.appendChild(_faucetAbuseBanButton(row.uid));
            });
            (data.addressConflicts || []).forEach(function(row) {
                var line = document.createElement('div');
                line.style.cssText = 'font-size:0.75rem;color:#f97316;margin:4px 0;';
                line.textContent = 'Address lock · ' + (row.displayName || 'Bitcoiner') + ' · ' + (row.uid || '') + ' · ' + (row.address || '');
                block.appendChild(line);
                block.appendChild(_faucetAbuseBanButton(row.uid));
            });
            card.appendChild(block);
        });
    }).catch(function() {
        status.textContent = 'Could not load faucet reports.';
    });
};

window.banFaucetReportedUser = async function(uid) {
    var id = String(uid || '');
    if (!/^[A-Za-z0-9_-]{4,128}$/.test(id)) {
        if (typeof showToast === 'function') showToast('That account id cannot be banned from here.');
        return;
    }
    if (!window.confirm('Ban ' + id + ' from the faucet?')) return;
    try {
        var banReportedFaucetUser = firebase.functions().httpsCallable('banReportedFaucetUser');
        var result = await banReportedFaucetUser({ uid: id, reason: 'faucet abuse report' });
        if (result && result.data && result.data.success) {
            if (typeof showToast === 'function') showToast('Banned ' + id);
            return;
        }
        if (typeof showToast === 'function') showToast('Ban failed.');
    } catch (err) {
        var msg = (err && err.message) ? err.message : 'Ban request failed.';
        if (typeof showToast === 'function') showToast(msg);
    }
};

// Load withdrawal history
window.loadSatsHistory = function() {
    var el = document.getElementById('satsHistory');
    if (!el || !currentUser || !db) { if (el) el.textContent = 'Sign in to view history'; return; }
    db.collection('users').doc(currentUser.uid).collection('sats_withdrawals').orderBy('timestamp', 'desc').get().then(function(snap) {
        if (snap.empty) { el.textContent = 'No withdrawals yet'; return; }
        var totalWithdrawn = 0;
        var LIFETIME_MAX = lifetimeSatCap();
        var rows = '';
        snap.forEach(function(doc) {
            var d = doc.data();
            var amt = parseInt(d.amount) || 0;
            totalWithdrawn += amt;
            var date = d.timestamp ? new Date(d.timestamp.seconds * 1000).toLocaleDateString() : '-';
            rows += '<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.05);"><span>' + date + '</span><span style="color:var(--accent);font-weight:700;">⚡ ' + amt + ' sats</span></div>';
        });
        var remaining = Math.max(0, LIFETIME_MAX - totalWithdrawn);
        var pct = Math.min(100, Math.round(totalWithdrawn / LIFETIME_MAX * 100));
        var barColor = pct >= 90 ? '#ef4444' : pct >= 60 ? '#eab308' : '#22c55e';
        var summary = '<div style="margin-bottom:12px;padding:12px;background:rgba(247,147,26,0.06);border:1px solid rgba(247,147,26,0.15);border-radius:10px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                '<span style="font-size:0.75rem;color:var(--text-muted);">Lifetime Claimed</span>' +
                '<span style="font-size:0.85rem;font-weight:800;color:var(--accent);">⚡ ' + totalWithdrawn.toLocaleString() + ' / ' + LIFETIME_MAX.toLocaleString() + ' sats</span>' +
            '</div>' +
            '<div style="height:6px;background:rgba(255,255,255,0.1);border-radius:3px;overflow:hidden;margin-bottom:6px;">' +
                '<div style="height:100%;width:' + pct + '%;background:' + barColor + ';border-radius:3px;transition:width 0.5s;"></div>' +
            '</div>' +
            '<div style="display:flex;justify-content:space-between;font-size:0.7rem;">' +
                '<span style="color:var(--text-faint);">' + pct + '% used</span>' +
                '<span style="color:' + (remaining > 0 ? '#22c55e' : '#ef4444') + ';font-weight:700;">' + remaining.toLocaleString() + ' sats remaining</span>' +
            '</div>' +
        '</div>';
        el.innerHTML = summary + rows;
    }).catch(function() { el.textContent = 'Could not load history'; });
};

function showLevelUpCelebration(lv) {
    // Suppress during Nacho Mode - track for exit summary instead
    if (window._nachoBusy || window._nachoMode) {
        if (window._nachoModeEarnings) window._nachoModeEarnings.badges.push('🎉 Level up: ' + lv.emoji + ' ' + lv.name);
        return;
    }
    var levelMode = 'advanced';
    try {
        levelMode = (typeof window.getExperienceMode === 'function' && window.getExperienceMode()) || localStorage.getItem('btc_experience_mode') || 'advanced';
    } catch (eLv) {}
    if (levelMode === 'lite') {
        if (typeof showToast === 'function') showToast('Level up: ' + ((lv && lv.name) ? lv.name : 'new rank'));
        return;
    }
    // Play triumphant sound
    if (typeof canPlaySound === 'function' && !canPlaySound()) {} else if (typeof audioEnabled !== 'undefined' && !audioEnabled) {} else {
        try {
            if (!window._sharedAudioCtx) window._sharedAudioCtx = new (window.AudioContext || window.webkitAudioContext)(); var ctx = window._sharedAudioCtx; if (ctx.state === "suspended") ctx.resume();
            const vol = typeof audioVolume !== 'undefined' ? audioVolume : 0.5;
            // Triumphant fanfare: C5, E5, G5, C6, E6, G6
            const notes = [523.25, 659.25, 783.99, 1046.50, 1318.5, 1568.0];
            notes.forEach((freq, i) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.connect(gain);
                gain.connect(ctx.destination);
                osc.frequency.value = freq;
                osc.type = i < 3 ? 'sine' : 'triangle';
                gain.gain.setValueAtTime(0.12 * vol, ctx.currentTime + i * 0.1);
                gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.1 + 0.6);
                osc.start(ctx.currentTime + i * 0.1);
                osc.stop(ctx.currentTime + i * 0.1 + 0.6);
            });
        } catch(e) {}
    }

    // Confetti
    if (typeof launchConfetti === 'function') launchConfetti();

    // Modal
    const overlay = document.createElement('div');
    overlay.id = 'levelUpModal';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;animation:fadeIn 0.4s;';

    overlay.innerHTML = '<div style="background:var(--bg-side,#1a1a2e);border:3px solid var(--accent);border-radius:30px;padding:40px 30px;max-width:420px;width:100%;text-align:center;box-shadow:0 0 50px rgba(247,147,26,0.3);animation:popIn 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275);">' +
        '<div style="font-size:4rem;margin-bottom:12px;animation:badgeBounce 0.6s ease-out;">' + lv.emoji + '</div>' +
        '<div style="color:#f7931a;font-size:0.75rem;text-transform:uppercase;letter-spacing:2px;font-weight:800;margin-bottom:8px;">⬆️ LEVEL UP!</div>' +
        '<div style="color:var(--heading);font-size:1.6rem;font-weight:900;margin-bottom:8px;">' + lv.name + '</div>' +
        '<div style="color:var(--text-muted);font-size:0.95rem;margin-bottom:4px;">You\'ve reached ' + lv.min.toLocaleString() + '+ XP!</div>' +
        '<div style="color:var(--text-faint);font-size:0.85rem;margin-bottom:24px;">' + getLevelFlavor(lv.name) + '</div>' +
        '<button onclick="document.getElementById(\'levelUpModal\').remove()" style="padding:12px 30px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-size:1rem;font-weight:700;cursor:pointer;font-family:inherit;">Keep Going! 🚀</button>' +
        '</div>';

    document.body.appendChild(overlay);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) overlay.remove(); });
}

function getLevelFlavor(name) {
    const flavors = {
        'Curious': 'You\'re starting to see what all the fuss is about.',
        'Pleb': 'Welcome to the pleb life. You\'re one of us now.',
        'Pleb II': '170 - the block height when Satoshi mined the first 1,000 blocks. You\'re going deeper.',
        'Pleb III': '256 - the number of bits in a private key. You\'re becoming unbreakable.',
        'Stacker': 'Stacking sats and stacking knowledge. Impressive.',
        'Stacker II': 'Double stacking! 1913 - the year the Fed was born. You know why that matters.',
        'Stacker III': 'Triple stack mode. 2016 - the year the halving changed everything.',
        'Maxi': '2140 - when the last sat is mined. There is no second best. You know it.',
        'Maxi II': '6102 - Executive Order 6102 banned gold. They can\'t ban Bitcoin. Double the conviction.',
        'Maxi III': '8888 - triple maxi. The signal only gets stronger.',
        'Papa John': '10,000 BTC for two pizzas. Never forget. 🍕 You\'ve earned your slice.',
        'Full Node': '18,333 - port 18333. You verify everything yourself. Don\'t trust, verify.',
        'Whale': '50,000 strong. You move markets. Unstoppable, just like Bitcoin.',
        'Sovereign': 'Self-sovereign. 100K channels deep. No permission needed. You ARE the bank.',
        'Cypherpunk': '133,337 - leet beyond leet. Privacy is a right, not a privilege. Code is law.',
        'Satoshi': 'The pinnacle. You\'ve achieved legendary status.',
    };
    return flavors[name] || 'You\'re leveling up!';
}

// ══════════════════════════════════════════════════════════════════════
// 🧊 BUY STREAK FREEZE VIA ORANGE TICKETS
// ══════════════════════════════════════════════════════════════════════
window._buyStreakFreeze = async function(amount) {
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showToast === 'function') showToast('Sign in to buy streak freezes!');
        return;
    }
    var COSTS = { 1: 6, 3: 15 };
    if (typeof _nookPrice === 'function') { COSTS[1] = _nookPrice('streak_freeze'); COSTS[3] = _nookPrice('streak_freeze_3'); }
    var cost = COSTS[amount] || COSTS[1];
    var currentTickets = currentUser ? (currentUser.orangeTickets || 0) : 0;
    if (currentTickets < cost) {
        if (typeof showToast === 'function') showToast('\u274c Not enough tickets! Need ' + cost + ', have ' + currentTickets);
        return;
    }
    try {
        if (typeof showToast === 'function') showToast('\u23f3 Processing...');
        var fn = firebase.functions().httpsCallable('spendTicketsForFreeze');
        var result = await fn({ amount: amount });
        if (result.data && result.data.success) {
            var d = result.data;
            if (currentUser) {
                currentUser.orangeTickets = d.newTickets;
                currentUser.streakFreezes = d.newFreezes;
            }
            if (typeof showToast === 'function') showToast('\u2705 Bought ' + amount + ' freeze' + (amount > 1 ? 's' : '') + '! You now have ' + d.newFreezes + ' \ud83e\udd76 freezes & ' + d.newTickets + ' \ud83c\udfdf\ufe0f tickets', 5000);
            // Refresh settings page to show updated counts
            setTimeout(function() {
                if (typeof showSettingsPage === 'function') showSettingsPage('data');
            }, 1000);
        }
    } catch (err) {
        var msg = err.message || 'Purchase failed';
        if (err.code === 'resource-exhausted') msg = err.message;
        if (typeof showToast === 'function') showToast('\u274c ' + msg);
    }
};

// Opens Global Chat above Settings (z-index 400000) and the quest hub.
window.openGlobalChatForCipher = function() {
    function lift() {
        var panel = document.getElementById('chatOverlay');
        if (panel) panel.style.zIndex = '460000';
    }
    function open() {
        if (!window._chatOverlayOpen && typeof toggleChatOverlay === 'function') toggleChatOverlay();
        lift();
    }
    if (typeof toggleChatOverlay === 'function') { open(); return; }
    if (typeof window._loadDeferred === 'function') window._loadDeferred();
    if (typeof showToast === 'function') showToast('Opening Global Chat…');
    var tries = 0;
    var timer = setInterval(function() {
        tries++;
        if (typeof toggleChatOverlay === 'function') { clearInterval(timer); open(); }
        else if (tries > 20) clearInterval(timer);
    }, 300);
};

// Quest hub is z-index 100000, under Settings at 400000. Lift it when opened from here.
window.openKeysAndCiphers = function() {
    function raise() {
        var hub = document.getElementById('questHubOverlay');
        var settings = document.getElementById('usernameModal');
        if (hub && settings && settings.classList.contains('open')) hub.style.zIndex = '450000';
    }
    if (typeof window.openNookInventory === 'function') window.openNookInventory();
    else if (typeof showQuestHub === 'function') {
        showQuestHub();
        setTimeout(function() {
            window._questHubTab = 'nook';
            window._nookSubTab = 'inventory';
            if (typeof _renderQuestHubTab === 'function') _renderQuestHubTab();
            raise();
        }, 200);
    }
    setTimeout(raise, 300);
};

window._togglePeerMore = function(btn) {
    if (!btn) return;
    var el = document.getElementById(btn.getAttribute('data-peer-panel'));
    if (!el) return;
    var willOpen = el.style.display === 'none';
    el.style.display = willOpen ? 'block' : 'none';
    btn.textContent = willOpen ? 'More options ▴' : 'More options ▾';
    btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
};

window._sendKeysToPeer = function(uid) {
    var name = (window._peerNames && window._peerNames[uid]) || 'peer';
    function go() {
        if (typeof window.showKeyPickerForPeer !== 'function') return false;
        window.showKeyPickerForPeer(uid, name);
        return true;
    }
    if (go()) return;
    if (typeof showToast === 'function') showToast('Loading keys…');
    var tries = 0;
    var timer = setInterval(function() {
        if (go() || ++tries >= 20) clearInterval(timer);
    }, 500);
};

window._viewPeerProfile = function(uid) {
    if (typeof showUserProfile === 'function') showUserProfile(uid);
    function lift() {
        var modal = document.getElementById('userProfileModal');
        if (modal) modal.style.zIndex = '530000';
    }
    setTimeout(lift, 40);
    setTimeout(lift, 400);
};

window.confirmRemovePeer = function(uid, btnEl) {
    var name = (window._peerNames && window._peerNames[uid]) || 'this peer';
    var old = document.getElementById('peerRemoveConfirm');
    if (old) old.remove();
    var overlay = document.createElement('div');
    overlay.id = 'peerRemoveConfirm';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:540000;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;padding:16px;';
    var card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);border-radius:16px;padding:18px;width:100%;max-width:400px;box-shadow:0 12px 40px rgba(0,0,0,0.45);';
    var title = document.createElement('div');
    title.style.cssText = 'font-weight:800;font-size:1.05rem;color:var(--heading,#fff);margin-bottom:6px;';
    title.textContent = 'Remove ' + name + '?';
    var body = document.createElement('div');
    body.style.cssText = 'font-size:0.85rem;color:var(--text-muted);line-height:1.45;margin-bottom:14px;';
    body.textContent = 'They will no longer be a peer. You cannot send them keys until you connect again.';
    var yes = document.createElement('button');
    yes.type = 'button';
    yes.textContent = 'Remove peer';
    yes.style.cssText = 'width:100%;min-height:44px;padding:10px;border:none;border-radius:10px;background:#b91c1c;color:#fff;font-weight:800;cursor:pointer;font-family:inherit;';
    yes.onclick = function() {
        overlay.remove();
        window.managePeer('remove', uid, btnEl).then(function() {
            if (typeof showSettingsPage === 'function') showSettingsPage('account');
        });
    };
    var no = document.createElement('button');
    no.type = 'button';
    no.textContent = 'Cancel';
    no.style.cssText = 'width:100%;min-height:40px;margin-top:8px;padding:10px;border:1px solid var(--border);border-radius:10px;background:transparent;color:var(--text);font-weight:700;cursor:pointer;font-family:inherit;';
    no.onclick = function() { overlay.remove(); };
    card.appendChild(title);
    card.appendChild(body);
    card.appendChild(yes);
    card.appendChild(no);
    overlay.appendChild(card);
    overlay.addEventListener('click', function(e) { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
};

// Old gift-send entry point. Gifts are opened, not forwarded; this sends keys.
window._sendGiftToPeerFromDetail = function(peerUid, peerName) {
    if (typeof window.showKeyPickerForPeer === 'function') {
        window.showKeyPickerForPeer(peerUid, peerName);
        return;
    }
    if (typeof showToast === 'function') showToast('Loading keys...', 2000);
    setTimeout(function() {
        if (typeof window.showKeyPickerForPeer === 'function') window.showKeyPickerForPeer(peerUid, peerName);
    }, 1500);
};

window.managePeer = async function(action, targetUid, btnEl) {
    if (!auth || !auth.currentUser) { if (typeof showToast === 'function') showToast('Sign in first'); return; }
    var key = String(action) + '\0' + String(targetUid);
    window._peerInflight = window._peerInflight || {};
    if (window._peerInflight[key]) return window._peerInflight[key];

    var gate;
    var job = new Promise(function(resolve) { gate = resolve; });
    window._peerInflight[key] = job;

    var labels = {
        send: '🧡 Sent!',
        accept: '🧡 Accepted!',
        decline: 'Declined',
        remove: 'Removed'
    };
    var toasts = {
        send: 'Peer request sent! 🧡',
        accept: 'Peer accepted! 🧡',
        decline: 'Request declined',
        remove: 'Peer removed'
    };
    var row = [];
    if (btnEl && btnEl.parentElement && btnEl.parentElement.querySelectorAll) {
        row = Array.prototype.slice.call(btnEl.parentElement.querySelectorAll('button'));
    } else if (btnEl) {
        row = [btnEl];
    }
    var snap = row.map(function(b) {
        return {
            el: b,
            text: b.textContent,
            disabled: b.disabled,
            opacity: b.style.opacity,
            cursor: b.style.cursor,
            background: b.style.background
        };
    });
    row.forEach(function(b) { b.disabled = true; });
    if (btnEl && labels[action]) {
        btnEl.textContent = labels[action];
        btnEl.style.cursor = 'default';
        btnEl.style.opacity = '1';
    }
    if (toasts[action] && typeof showToast === 'function') showToast(toasts[action]);

    var hadPeers = window._myPeers && typeof window._myPeers.has === 'function';
    var wasPeer = !!(hadPeers && window._myPeers.has(targetUid));
    if (action === 'accept') {
        window._myPeers = window._myPeers || new Set();
        window._myPeers.add(targetUid);
    } else if (action === 'remove' && window._myPeers && typeof window._myPeers.delete === 'function') {
        window._myPeers.delete(targetUid);
    }

    (async function() {
        try {
            var fn = firebase.functions().httpsCallable('managePeer');
            var result = await fn({ action: action, targetUid: targetUid });
            if (!(result && result.data && result.data.success)) {
                var failed = new Error('Could not update peer');
                failed.code = 'internal';
                throw failed;
            }
            if (action === 'accept' && typeof checkBadges === 'function') setTimeout(checkBadges, 1500);
        } catch(e) {
            var code = (e && e.code) ? String(e.code) : '';
            var msg = (e && e.message) ? String(e.message) : 'Error';
            if (code.indexOf('already-exists') !== -1 || msg.indexOf('already-exists') !== -1) {
                if (action === 'accept' && typeof checkBadges === 'function') setTimeout(checkBadges, 1500);
                return;
            }
            snap.forEach(function(s) {
                s.el.disabled = s.disabled;
                s.el.textContent = s.text;
                s.el.style.opacity = s.opacity;
                s.el.style.cursor = s.cursor;
                s.el.style.background = s.background;
            });
            if (action === 'accept' && window._myPeers && !wasPeer && typeof window._myPeers.delete === 'function') {
                window._myPeers.delete(targetUid);
            }
            if (action === 'remove' && wasPeer && window._myPeers && typeof window._myPeers.add === 'function') {
                window._myPeers.add(targetUid);
            }
            if (typeof showToast === 'function') showToast(msg);
            console.error('[managePeer]', e);
        } finally {
            if (window._peerInflight && window._peerInflight[key] === job) delete window._peerInflight[key];
            gate();
        }
    })();
    return job;
};
