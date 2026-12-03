// © 2024-2026 603BTC LLC. All rights reserved.
// This code is proprietary. See LICENSE file. Do not copy or redistribute.
'use strict';

// =============================================
// Bitcoin Education Archive - Messaging System
// Online Presence + User Profiles + Direct Messages
// =============================================

function _normalizeUrl(url) {
    if (!url) return '#';
    url = url.trim();
    if (!url) return '#';
    if (/^https?:\/\//i.test(url)) return url;
    if (url.startsWith('//')) return 'https:' + url;
    return 'https://' + url;
}

// ---- CONFIG ----
var MSG_CONFIG = {
    onlineThreshold: 5 * 60 * 1000,    // 5 min = online (green)
    awayThreshold: 15 * 60 * 1000,     // 15 min = away (yellow)
    presenceInterval: 60 * 1000,        // Update presence every 60s
    maxMsgLength: 500,                  // Max characters per message
    maxMsgsPerHour: 30,                 // Rate limit
    maxConvoHistory: 500,               // Max messages loaded per conversation
    unreadPollInterval: 30 * 1000,      // Check unread every 30s
    maxNewConvosPerDay: 5,              // Max NEW unique recipients per day (anti-blast)
    newAccountCooldownMs: 24 * 60 * 60 * 1000, // 24h before new accounts can DM
    minPointsToDM: 50,                  // Minimum points to unlock DMs (prevents zero-effort accounts)
    duplicateWindowMs: 5000,            // Block identical messages within 5s
};

// ---- SECURITY & SAFETY ----

// Scam/phishing link detection
var SUSPICIOUS_PATTERNS = [
    /send\s*(?:me|ur|your)\s*(?:btc|bitcoin|sats|seed|key|phrase)/i,
    /(?:double|triple|multiply)\s*(?:your|ur)\s*(?:btc|bitcoin|sats|crypto)/i,
    /(?:free|win|won|claim|airdrop)\s*(?:btc|bitcoin|sats|crypto|nft)/i,
    /(?:invest|deposit)\s*(?:now|today|here)\b/i,
    /(?:guaranteed|100%)\s*(?:return|profit|roi)/i,
    /send\s*\d+\s*(?:btc|sats)\s*(?:to|and)\s*(?:get|receive|earn)/i,
    /(?:seed|private)\s*(?:phrase|key)\s*(?:here|now|please|share)/i,
    /(?:validate|verify|sync)\s*(?:your|ur)\s*(?:wallet|account)/i,
    /(?:connect|link)\s*(?:your|ur)\s*(?:wallet|metamask|phantom)/i,
    /(?:nigerian|prince|inheritance|lottery)\s*(?:fund|money|payment)/i,
];

// Suspicious URL patterns
var SUSPICIOUS_URLS = [
    /bit\.ly|tinyurl|t\.co|goo\.gl|is\.gd|buff\.ly|ow\.ly|rebrand\.ly/i,   // URL shorteners
    /(?:discord\.gift|discordapp\.gift|nitro.*free)/i,                        // Discord scams
    /(?:steamcommunity|steampowered).*(?:gift|trade|login)/i,                 // Steam scams
    /(?:wallet|connect|validate|sync|claim|airdrop).*(?:\.com|\.io|\.xyz|\.site|\.app)/i,  // Crypto scam sites
    /(?:dapp|defi|swap|bridge|mint).*(?:\.com|\.io|\.xyz|\.site)/i,           // DeFi scam sites
];

// Blocked content
var BLOCKED_CONTENT = [
    /(?:child|minor|underage).*(?:porn|nude|nsfw)/i,
    /(?:kill|murder|attack|bomb|shoot).*(?:yourself|someone|them|people|school)/i,
    /\b(?:doxx|doxing|swat)\b/i,
    // Hate speech / racism
    /\b(?:nigger|nigga|faggot|kike|spic|wetback|chink|gook|towelhead|raghead|beaner|coon|darkie|zipperhead)\b/i,
    /\b(?:white\s*power|white\s*supremacy|sieg\s*heil|race\s*war|ethnic\s*cleansing|final\s*solution)\b/i,
    /\b(?:gas\s*the|death\s*to)\s+\w+/i,
    /\b(?:heil\s*hitler|genocide)\b/i,
    // Threats / violence
    /\b(?:i\s*(?:will|wanna|gonna|want\s*to)\s*(?:kill|hurt|stab|shoot|beat|attack|find)\s*(?:you|u|him|her|them))\b/i,
    /\b(?:i\s*know\s*where\s*(?:you|u)\s*live)\b/i,
    /\b(?:watch\s*your\s*back|you(?:'re|\s*are)\s*dead)\b/i,
    /\b(?:track\s*(?:you|u)\s*down|come\s*find\s*(?:you|u))\b/i,
    // Self-harm
    /\b(?:kill\s*myself|cut(?:ting)?\s*myself|slit\s*my\s*wrist|hang\s*myself|end\s*my\s*life)\b/i,
    /\b(?:want(?:a)?\s*(?:to\s*)?die|kys|kill\s*yourself)\b/i,
    /\b(?:self[\s-]*harm|overdose\s*on|jump\s*off\s*a)\b/i,
    // Sexual content
    /\b(?:blowjob|handjob|gangbang|threesome|deepthroat|rimjob|creampie)\b/i,
    /\b(?:send\s*(?:me\s*)?nudes|dick\s*pic|show\s*(?:me\s*)?(?:your|ur)\s*(?:body|tits|boobs|ass|pussy|dick))\b/i,
    /\b(?:wanna|want\s*to|lets)\s*(?:fuck|bang|screw|bone|smash)\b/i,
    /\b(?:suck\s*my|sit\s*on\s*my|bend\s*over|get\s*on\s*your\s*knees)\b/i,
    /\b(?:masturbat|fingering|bondage|bdsm|fetish|dominatrix)\b/i,
    /\b(?:escort|prostitut|hooker|camgirl|sexting)\b/i,
];

// PII solicitation patterns (asking for or sharing personal info)
var PII_PATTERNS = [
    // Asking for personal info
    /(?:what(?:'s| is)|send|share|give|tell)\s*(?:me\s+)?(?:your|ur)\s*(?:phone|number|address|email|ssn|social|zip|location|real name|full name|home|where.*live)/i,
    /(?:what(?:'s| is)|send|share|give|tell)\s*(?:me\s+)?(?:your|ur)\s*(?:id|passport|driver.?s?\s*license|bank|routing|account\s*number|credit\s*card|debit\s*card)/i,
    /(?:dm|message|text|call|contact)\s*(?:me\s+)?(?:on|at|@)\s*(?:whatsapp|telegram|signal|insta|instagram|snap|snapchat|facebook|messenger|wechat|line)\b/i,
    // Sharing patterns (someone posting their own PII)
    /(?:my|here(?:'s| is))\s*(?:phone|number|cell|whatsapp|telegram|signal)\s*(?:is|:|\s)\s*[\+\d\(\)\-\s]{7,}/i,
    /(?:my|here(?:'s| is))\s*(?:email|e-mail)\s*(?:is|:|\s)\s*\S+@\S+\.\S+/i,
    /(?:my|here(?:'s| is))\s*(?:address|location)\s*(?:is|:)/i,
];

// "Friends in distress" scam warning popup
window.showFriendsInDistressWarning = function() {
    // Sit above the DM window (500000), Global chat (250000), and the forum
    // overlay (topicsBrowser 2100000 / rules 2100005). The shared helper
    // already uses a 2100010 floor, which clears all three.
    var z = (typeof window._bqAboveModalsZ === 'function') ? window._bqAboveModalsZ(2100010) : 2100010;
    var html = '<div id="distressWarning" style="position:fixed;inset:0;background:rgba(0,0,0,0.8);z-index:' + z + ';display:flex;align-items:center;justify-content:center;padding:16px;" onclick="if(event.target===this)this.remove()">' +
        '<div style="background:var(--bg-side,#1a1a2e);border:2px solid #ef4444;border-radius:16px;padding:24px;max-width:400px;width:100%;box-shadow:0 20px 60px rgba(239,68,68,0.3);">' +
            '<div style="font-size:2rem;text-align:center;margin-bottom:8px;">🚨</div>' +
            '<div style="font-size:1.1rem;font-weight:800;color:#ef4444;text-align:center;margin-bottom:12px;">"Friends in Distress" Scam</div>' +
            '<div style="font-size:0.85rem;color:var(--text,#ccc);line-height:1.7;margin-bottom:16px;">' +
                'Scammers will <strong style="color:#ef4444;">impersonate people you know and trust</strong> — your friends, family, even coworkers. They can:' +
                '<ul style="margin:10px 0;padding-left:20px;">' +
                    '<li style="margin-bottom:6px;">Clone their <strong>profile picture, name, and bio</strong></li>' +
                    '<li style="margin-bottom:6px;">Copy their <strong>writing style and messages</strong></li>' +
                    '<li style="margin-bottom:6px;">Use <strong>AI-generated voice clones</strong> that sound exactly like them</li>' +
                    '<li style="margin-bottom:6px;">Create fake <strong>emergencies</strong> — "I\'m stuck," "I need help," "send me Bitcoin and I\'ll pay you back"</li>' +
                '</ul>' +
                'The scammer will pressure you to act <strong>fast</strong> so you don\'t have time to think or verify. They prey on your emotions and trust.' +
            '</div>' +
            '<div style="background:rgba(234,179,8,0.1);border:1px solid rgba(234,179,8,0.3);border-radius:10px;padding:12px;margin-bottom:16px;">' +
                '<div style="font-size:0.85rem;color:#eab308;font-weight:700;margin-bottom:6px;">🛡️ How to protect yourself:</div>' +
                '<div style="font-size:0.8rem;color:var(--text-muted,#aaa);line-height:1.6;">' +
                    '• <strong>NEVER</strong> send Bitcoin to anyone claiming to be in distress over a message<br>' +
                    '• <strong>Verify their identity</strong> through a separate channel — call them, video chat, or meet in person<br>' +
                    '• <strong>Real friends</strong> will understand if you take time to verify<br>' +
                    '• <strong>Bitcoin transactions are irreversible</strong> — once sent, it\'s gone forever<br>' +
                    '• If it feels urgent and emotional, that\'s exactly what the scammer wants' +
                '</div>' +
            '</div>' +
            '<button onclick="this.closest(\'#distressWarning\').remove()" style="width:100%;padding:12px;background:#ef4444;color:#fff;border:none;border-radius:10px;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;">I understand — stay vigilant 🛡️</button>' +
        '</div></div>';
    var div = document.createElement('div');
    div.innerHTML = html;
    document.body.appendChild(div.firstChild);
};

// Warn about external links
function containsSuspiciousLink(text) {
    // Check for URLs
    var urlPattern = /https?:\/\/[^\s<>"{}|\\^`\[\]]+/gi;
    var urls = text.match(urlPattern) || [];
    for (var i = 0; i < urls.length; i++) {
        for (var j = 0; j < SUSPICIOUS_URLS.length; j++) {
            if (SUSPICIOUS_URLS[j].test(urls[i])) return 'suspicious_link';
        }
    }
    return null;
}

function containsScamPattern(text) {
    for (var i = 0; i < SUSPICIOUS_PATTERNS.length; i++) {
        if (SUSPICIOUS_PATTERNS[i].test(text)) return true;
    }
    return false;
}

function containsBlockedContent(text) {
    for (var i = 0; i < BLOCKED_CONTENT.length; i++) {
        if (BLOCKED_CONTENT[i].test(text)) return true;
    }
    return false;
}

// Sanitize message text (strip HTML, limit length)
function sanitizeMessage(text) {
    if (!text) return '';
    // Strip any HTML tags
    text = text.replace(/<[^>]*>/g, '');
    // Trim whitespace
    text = text.trim();
    // Enforce max length
    if (text.length > MSG_CONFIG.maxMsgLength) text = text.substring(0, MSG_CONFIG.maxMsgLength);
    return text;
}

// ---- PII DETECTION ----
function containsPII(text) {
    for (var i = 0; i < PII_PATTERNS.length; i++) {
        if (PII_PATTERNS[i].test(text)) return true;
    }
    return false;
}

// ---- LINKIFY URLs in messages ----
function linkifyText(html) {
    // Match URLs that aren't already inside an href or src attribute
    return html.replace(/(https?:\/\/[^\s<>"']+)/gi, function(url) {
        return '<a href="' + url + '" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration:underline;word-break:break-all;" onclick="event.stopPropagation()">' + url + '</a>';
    });
}

// ---- ANTI-BLAST: Track unique recipients per day ----
function _getDailyConvoLog() {
    try {
        var raw = localStorage.getItem('btc_dm_daily_log');
        if (!raw) return { date: '', recipients: [] };
        var log = JSON.parse(raw);
        // Reset if it's a new day
        var today = new Date().toISOString().slice(0, 10);
        if (log.date !== today) return { date: today, recipients: [] };
        return log;
    } catch(e) { return { date: new Date().toISOString().slice(0, 10), recipients: [] }; }
}

function _logNewConvo(recipientUid) {
    var log = _getDailyConvoLog();
    log.date = new Date().toISOString().slice(0, 10);
    if (log.recipients.indexOf(recipientUid) === -1) {
        log.recipients.push(recipientUid);
    }
    localStorage.setItem('btc_dm_daily_log', JSON.stringify(log));
}

function _canStartNewConvo(recipientUid) {
    var log = _getDailyConvoLog();
    // Already talked to this person today — always allow
    if (log.recipients.indexOf(recipientUid) !== -1) return true;
    // Check if under the daily limit for NEW recipients
    return log.recipients.length < MSG_CONFIG.maxNewConvosPerDay;
}

// ---- ACCOUNT AGE & POINTS CHECK ----
function _canAccountDM(targetUid) {
    if (!auth || !auth.currentUser) return { ok: false, reason: 'Sign in to send messages' };
    if (auth.currentUser.isAnonymous) return { ok: false, reason: 'Sign in with an account to send messages' };

    // Peers bypass point/age requirements
    if (targetUid && window._myPeers && window._myPeers.has(targetUid)) {
        return { ok: true };
    }

    // Check points requirement
    var pts = 0;
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.points) {
        pts = currentUser.points;
    }
    if (pts < MSG_CONFIG.minPointsToDM) {
        return { ok: false, reason: '🔒 Earn at least ' + MSG_CONFIG.minPointsToDM + ' points to unlock DMs. Explore the site, read channels, and learn!' };
    }

    // Check account age (using Firebase metadata)
    var meta = auth.currentUser.metadata;
    if (meta && meta.creationTime) {
        var created = new Date(meta.creationTime).getTime();
        var age = Date.now() - created;
        if (age < MSG_CONFIG.newAccountCooldownMs) {
            var hoursLeft = Math.ceil((MSG_CONFIG.newAccountCooldownMs - age) / 3600000);
            return { ok: false, reason: '🕐 New accounts can send DMs after 24 hours. ' + hoursLeft + 'h remaining. Explore the site in the meantime!' };
        }
    }

    return { ok: true };
}

// ---- DUPLICATE MESSAGE DETECTION ----
var _lastSentMsg = { text: '', time: 0 };

function _isDuplicateMessage(text) {
    var now = Date.now();
    if (text === _lastSentMsg.text && (now - _lastSentMsg.time) < MSG_CONFIG.duplicateWindowMs) {
        return true;
    }
    _lastSentMsg = { text: text, time: now };
    return false;
}

// ---- BLOCK/UNBLOCK USERS ----
window.getBlockedUsers = function() {
    try { return safeJSON('btc_blocked_users', []); } catch(e) { return []; }
};

window.isUserBlocked = function(uid) {
    return getBlockedUsers().indexOf(uid) !== -1;
};

window.blockUser = function(uid, username) {
    if (!uid) return;
    var blocked = getBlockedUsers();
    if (blocked.indexOf(uid) !== -1) return; // Already blocked
    blocked.push(uid);
    localStorage.setItem('btc_blocked_users', JSON.stringify(blocked));
    // Also save to Firestore for cross-device sync
    if (auth && auth.currentUser && db) {
        db.collection('users').doc(auth.currentUser.uid).update({
            blockedUsers: firebase.firestore.FieldValue.arrayUnion(uid)
        }).catch(function(e) { console.error('[messaging] Error:', e); });
    }
    if (typeof showToast === 'function') showToast('🚫 Blocked ' + (username || 'user') + '. You won\'t see their messages.');
    // Close DM if open with this user
    closeDM();
};

// Ids used by DM controls; names stay in memory and never ride in markup handlers.
var DM_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
function dmIdOk(v) { return typeof v === 'string' && DM_ID_RE.test(v); }
window._dmIdOk = dmIdOk;
function dmActionTarget(ev, root) {
    var t = ev && ev.target;
    var el = t && t.closest ? t.closest('[data-dm-action]') : null;
    if (!el || (root && root.contains && !root.contains(el))) return null;
    return el;
}

window.unblockUser = function(uid, username) {
    if (!uid) return;
    var blocked = getBlockedUsers();
    blocked = blocked.filter(function(id) { return id !== uid; });
    localStorage.setItem('btc_blocked_users', JSON.stringify(blocked));
    if (auth && auth.currentUser && db) {
        db.collection('users').doc(auth.currentUser.uid).update({
            blockedUsers: firebase.firestore.FieldValue.arrayRemove(uid)
        }).catch(function(e) { console.error('[messaging] Error:', e); });
    }
    if (typeof showToast === 'function') showToast('✅ Unblocked ' + (username || 'user'));
};

// ---- REPORT USER ----
window.reportUser = function(uid, username, reason) {
    if (!uid || !auth || !auth.currentUser) return;
    var reporterName = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.username : 'Anonymous';

    // Show report dialog if no reason provided
    if (!reason) {
        if (!dmIdOk(String(uid))) return;
        var html = '<div id="reportModal" style="position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:500001;display:flex;align-items:center;justify-content:center;padding:16px;" onclick="if(event.target===this)this.remove()">' +
            '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:16px;padding:24px;max-width:340px;width:100%;">' +
            '<div style="font-size:1rem;font-weight:800;color:var(--heading);margin-bottom:12px;">🚩 Report ' + escapeHtml(username || 'User') + '</div>' +
            '<div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:12px;">Why are you reporting this user?</div>' +
            '<button data-dm-action="report-reason" data-reason="spam" style="width:100%;padding:10px;margin-bottom:6px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;cursor:pointer;font-family:inherit;text-align:left;">📧 Spam / Unwanted messages</button>' +
            '<button data-dm-action="report-reason" data-reason="scam" style="width:100%;padding:10px;margin-bottom:6px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;cursor:pointer;font-family:inherit;text-align:left;">🎣 Scam / Phishing</button>' +
            '<button data-dm-action="report-reason" data-reason="harassment" style="width:100%;padding:10px;margin-bottom:6px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;cursor:pointer;font-family:inherit;text-align:left;">😡 Harassment / Abuse</button>' +
            '<button data-dm-action="report-reason" data-reason="inappropriate" style="width:100%;padding:10px;margin-bottom:6px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;cursor:pointer;font-family:inherit;text-align:left;">🔞 Inappropriate content</button>' +
            '<button data-dm-action="report-reason" data-reason="impersonation" style="width:100%;padding:10px;margin-bottom:6px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.85rem;cursor:pointer;font-family:inherit;text-align:left;">🎭 Impersonation</button>' +
            '<button onclick="document.getElementById(\'reportModal\').remove()" style="width:100%;padding:10px;margin-top:4px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.85rem;cursor:pointer;font-family:inherit;">Cancel</button>' +
            '</div></div>';
        var div = document.createElement('div');
        div.innerHTML = html;
        var _reportEl = div.firstChild;
        document.body.appendChild(_reportEl);
        var _reportUid = String(uid), _reportName = String(username || '');
        var REPORT_REASONS = { spam: 1, scam: 1, harassment: 1, inappropriate: 1, impersonation: 1 };
        if (_reportEl && _reportEl.addEventListener) _reportEl.addEventListener('click', function(ev) {
            var el = dmActionTarget(ev, _reportEl);
            if (!el || el.getAttribute('data-dm-action') !== 'report-reason') return;
            var why = el.getAttribute('data-reason') || '';
            if (!Object.prototype.hasOwnProperty.call(REPORT_REASONS, why)) return;
            submitReport(_reportUid, _reportName, why);
        });
        return;
    }
};

window.submitReport = function(uid, username, reason) {
    var modal = document.getElementById('reportModal');
    if (modal) modal.remove();

    if (!db || !auth || !auth.currentUser) return;
    var reporterName = (typeof currentUser !== 'undefined' && currentUser) ? currentUser.username : 'Anonymous';

    db.collection('reports').add({
        reportedUid: uid,
        reportedName: username,
        reporterUid: auth.currentUser.uid,
        reporterName: reporterName,
        reason: reason,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        status: 'pending',
    }).then(function() {
        if (typeof showToast === 'function') showToast('🚩 Report submitted. Thank you for keeping the community safe.');
        // Auto-block the reported user
        blockUser(uid, username);
    }).catch(function() {
        if (typeof showToast === 'function') showToast('Failed to submit report');
    });
};

// ---- RESTORE BLOCKED LIST FROM FIRESTORE ----
function restoreBlockedList() {
    if (!auth || !auth.currentUser || !db) return;
    db.collection('users').doc(auth.currentUser.uid).get().then(function(doc) {
        if (doc.exists && doc.data().blockedUsers) {
            var remote = doc.data().blockedUsers;
            var local = getBlockedUsers();
            var merged = Array.from(new Set(local.concat(remote)));
            localStorage.setItem('btc_blocked_users', JSON.stringify(merged));
        }
    }).catch(function(e) { console.error('[messaging] Error:', e); });
}

// ---- ONLINE PRESENCE ----
var _presenceTimer = null;

function updatePresence() {
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) return;
    if (!db) return;
    // Respect user's online status toggle
    var statusOn = localStorage.getItem('btc_online_status') !== 'false';
    try {
        if (statusOn) {
            db.collection('users').doc(auth.currentUser.uid).update({
                lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
                isOnline: true,
            }).catch(function() {});
        } else {
            // Clear online status so user appears offline
            db.collection('users').doc(auth.currentUser.uid).update({
                isOnline: false,
                lastSeen: null,
            }).catch(function() {});
        }
    } catch(e) {}
}

// Called when user toggles online status in settings
window.toggleOnlineStatus = function() {
    updatePresence();
};

function startPresenceTracking() {
    updatePresence();
    if (_presenceTimer) clearInterval(_presenceTimer);
    _presenceTimer = setInterval(updatePresence, MSG_CONFIG.presenceInterval);

    // Mark offline on page close
    window.addEventListener('beforeunload', function() {
        if (auth && auth.currentUser && !auth.currentUser.isAnonymous && db) {
            // Use sendBeacon pattern - update via navigator if available
            try {
                db.collection('users').doc(auth.currentUser.uid).update({
                    isOnline: false,
                    lastSeen: firebase.firestore.FieldValue.serverTimestamp(),
                });
            } catch(e) {}
        }
    });

    // Also update on visibility change (tab focus)
    document.addEventListener('visibilitychange', function() {
        if (document.visibilityState === 'visible') updatePresence();
    });
}

window.getOnlineStatus = function(lastSeen) {
    if (!lastSeen) return { status: 'offline', color: '#6b7280', label: 'Offline', dot: '⚫' };
    var ts = lastSeen.toDate ? lastSeen.toDate().getTime() : (typeof lastSeen === 'number' ? lastSeen : new Date(lastSeen).getTime());
    var diff = Date.now() - ts;
    if (diff < MSG_CONFIG.onlineThreshold) return { status: 'online', color: '#22c55e', label: 'Online', dot: '🟢' };
    if (diff < MSG_CONFIG.awayThreshold) return { status: 'away', color: '#eab308', label: 'Away', dot: '🟡' };
    return { status: 'offline', color: '#6b7280', label: 'Offline', dot: '⚫' };
};

// ---- STATUS DOT HTML (for leaderboard/forum) ----
window.onlineStatusDot = function(lastSeen) {
    var s = getOnlineStatus(lastSeen);
    if (s.status === 'offline') return '';
    return '<span title="' + s.label + '" style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + s.color + ';margin-left:4px;vertical-align:middle;' + (s.status === 'online' ? 'box-shadow:0 0 6px ' + s.color + ';' : '') + '"></span>';
};

// ---- USER PROFILE MODAL ----
// PROFILE_JOIN_START
// Join date for the profile card. `created`, then legacy `createdAt`.
// Other field names are client-writable, so they are not a join date.
var PROFILE_JOIN_KEYS = ['created', 'createdAt'];
var PROFILE_JOIN_MIN_MS = Date.UTC(2020, 0, 1);
var PROFILE_JOIN_MAX_FUTURE_MS = 48 * 60 * 60 * 1000;

function profileJoinNumberMillis(n) {
    // A bare number is milliseconds. Unix seconds belong on .seconds.
    // Guessing would turn a 1970 millisecond value into a modern date.
    if (typeof n !== 'number' || !isFinite(n) || n <= 0) return null;
    if (n >= 1e12 && n < 1e14) return Math.round(n);
    return null;
}

function profileJoinSecondsMillis(sec, nano) {
    var s = Number(sec);
    if (!isFinite(s) || s <= 0) return null;
    var n = Number(nano);
    if (!isFinite(n)) n = 0;
    if (s >= 1e12 && s < 1e14) return Math.round(s);
    if (s >= 1e9 && s < 1e12) return Math.round(s * 1000 + n / 1e6);
    return null;
}

function profileJoinRawMillis(value) {
    if (value == null || value === false) return null;
    if (typeof value === 'number') return profileJoinNumberMillis(value);
    if (typeof value === 'string') {
        var trimmed = value.trim();
        if (!trimmed) return null;
        if (/^\d+(\.\d+)?$/.test(trimmed)) return profileJoinNumberMillis(Number(trimmed));
        var parsed = Date.parse(trimmed);
        return isFinite(parsed) ? parsed : null;
    }
    if (typeof value === 'object') {
        if (typeof value.toDate === 'function') {
            try {
                var dated = value.toDate();
                if (dated && typeof dated.getTime === 'function') {
                    var fromDate = dated.getTime();
                    if (isFinite(fromDate)) return fromDate;
                }
            } catch (e) {}
        }
        if (typeof value.toMillis === 'function') {
            try {
                var fromMillis = Number(value.toMillis());
                if (isFinite(fromMillis)) return fromMillis;
            } catch (e2) {}
        }
        if (typeof value.getTime === 'function' && typeof value.toDate !== 'function') {
            try {
                var fromGetTime = value.getTime();
                if (isFinite(fromGetTime)) return fromGetTime;
            } catch (e3) {}
        }
        var seconds = value.seconds != null ? value.seconds : value._seconds;
        if (seconds != null && seconds !== '') {
            var nano = value.nanoseconds != null ? value.nanoseconds : value._nanoseconds;
            return profileJoinSecondsMillis(seconds, nano);
        }
    }
    return null;
}

function profileJoinMillis(value, nowMs) {
    var now = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
    var ms = profileJoinRawMillis(value);
    if (ms == null) return null;
    if (ms < PROFILE_JOIN_MIN_MS || ms > now + PROFILE_JOIN_MAX_FUTURE_MS) return null;
    return ms;
}

function profileJoinMillisFromSources(sources, nowMs) {
    var now = typeof nowMs === 'number' && isFinite(nowMs) ? nowMs : Date.now();
    var list = sources || [];
    var s, k, row, key, ms;
    for (s = 0; s < list.length; s++) {
        row = list[s];
        if (!row) continue;
        for (k = 0; k < PROFILE_JOIN_KEYS.length; k++) {
            key = PROFILE_JOIN_KEYS[k];
            if (!Object.prototype.hasOwnProperty.call(row, key)) continue;
            ms = profileJoinMillis(row[key], now);
            if (ms != null) return ms;
        }
    }
    return null;
}

function profileJoinLabel(sources, nowMs) {
    var ms = profileJoinMillisFromSources(sources, nowMs);
    if (ms == null) return '';
    try {
        return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) {
        return '';
    }
}
// PROFILE_JOIN_END

window.showUserProfile = function(uid) {
    if (!uid || !db) return;

    // ── Nacho static profile ─────────────────────────────────────────────────
    if (uid === 'nacho-bot' || uid === 'nacho') {
        var _nm = document.getElementById('userProfileModal');
        if (_nm) _nm.remove();
        var _nachoStats = function(icon, val, label) {
            return '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:10px;padding:10px 6px;text-align:center;">' +
                '<div style="font-size:1.3rem;">' + icon + '</div>' +
                '<div style="font-weight:700;color:var(--heading);font-size:0.9rem;">' + val + '</div>' +
                '<div style="font-size:0.65rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:0.5px;">' + label + '</div>' +
            '</div>';
        };
        var _nd = document.createElement('div');
        _nd.innerHTML = '<div id="userProfileModal" style="position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:400000;display:flex;align-items:center;justify-content:center;padding:16px;" onclick="if(event.target===this){event.stopPropagation();this.remove()}">' +
            '<div style="background:var(--bg-side);border:1px solid rgba(34,197,94,0.45);box-shadow:0 0 0 1px rgba(34,197,94,0.15),0 0 32px rgba(34,197,94,0.12);border-radius:20px;padding:28px;max-width:370px;width:100%;overflow-y:auto;max-height:90vh;" onclick="event.stopPropagation()">' +
            // Close
            '<button onclick="event.stopPropagation();document.getElementById(\'userProfileModal\').remove()" style="float:right;background:none;border:1px solid var(--border);color:var(--text-muted);width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:1rem;line-height:1;">\u2715</button>' +
            // Avatar + name
            '<div style="text-align:center;margin-bottom:18px;">' +
                '<div style="font-size:3.5rem;margin-bottom:4px;">\uD83E\uDD8C</div>' +
                '<div style="color:#22c55e;font-weight:800;font-size:1.3rem;letter-spacing:-0.3px;">\uD83E\uDD8C Nacho <span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#22c55e;margin-left:4px;vertical-align:middle;box-shadow:0 0 8px #22c55e;"></span></div>' +
                // Title pill
                '<div style="display:inline-block;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);border-radius:20px;padding:3px 14px;font-size:0.75rem;font-weight:700;color:#22c55e;margin-top:7px;">\u26A1 The Archivist</div>' +
                '<div style="color:var(--text-faint);font-size:0.7rem;margin-top:3px;font-style:italic;">Keeper of the Stack. Guardian of the Archive.</div>' +
                '<div style="color:var(--text-muted);font-size:0.85rem;margin-top:6px;">The Archivist \u00B7 2,100,000 XP</div>' +
                '<div style="color:#22c55e;font-size:0.72rem;margin-top:2px;">\u25CF Always online</div>' +
                // Faction + location
                '<div style="display:flex;align-items:center;justify-content:center;gap:8px;margin-top:10px;flex-wrap:wrap;">' +
                    '<span style="font-size:0.75rem;padding:3px 10px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.25);border-radius:20px;color:#22c55e;font-weight:700;">\u26A1 The Archive</span>' +
                    '<span style="font-size:0.75rem;padding:3px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:20px;color:var(--text-muted);">\uD83C\uDFD4\uFE0F New Hampshire</span>' +
                '</div>' +
            '</div>' +
            // Bio
            '<div style="padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;margin-bottom:14px;text-align:left;">' +
                '<div style="font-size:0.62rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:5px;">About</div>' +
                '<div style="color:var(--text);font-size:0.85rem;line-height:1.65;font-style:italic;">' +
                    '\u201CBorn on a cold January morning in 2009. I watched the first block confirm from a granite ridge in the White Mountains. Been here ever since. I spend bitcoin every day, everywhere \u2014 and if the merchant doesn\u2019t accept it, I orange pull them on the spot.\u201D' +
                '</div>' +
            '</div>' +
            // Fun flavor stats
            '<div style="padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;margin-bottom:14px;text-align:left;">' +
                '<div style="font-size:0.62rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;">Field Notes</div>' +
                '<div style="display:flex;flex-direction:column;gap:5px;">' +
                    '<div style="font-size:0.78rem;color:var(--text-muted);">\uD83E\uDE78 Blood type: <strong style=\"color:#f7931a;\">₿</strong></div>' +
                    '<div style="font-size:0.78rem;color:var(--text-muted);">\u26A0\uFE0F Allergic to fiat</div>' +
                    '<div style="font-size:0.78rem;color:var(--text-muted);">\uD83D\uDCCD Last sighting: Block 957,375</div>' +
                    '<div style="font-size:0.78rem;color:var(--text-muted);">\uD83C\uDFF4 Motto: <em>Live Free or Die</em></div>' +
                '</div>' +
            '</div>' +
            // Stats grid
            '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;">' +
                _nachoStats('\uD83C\uDF97\uFE0F', 'All', 'Badges') +
                _nachoStats('\uD83D\uDCD6', '147/147', 'Topics') +
                _nachoStats('\uD83D\uDD25', (Math.floor((Date.now() - new Date('2009-01-03').getTime()) / 86400000)).toLocaleString(), 'Streak') +
            '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:16px;">' +
                _nachoStats('\u20BF', '21,000,000', 'Sats Held') +
                _nachoStats('\uD83D\uDCC5', 'Jan 3, 2009', 'Joined') +
                _nachoStats('\u26CF\uFE0F', (window._btcPriceCache && window._btcPriceCache.blockHeight ? Number(window._btcPriceCache.blockHeight).toLocaleString() : Number(localStorage.getItem('btc_last_height') || 957377).toLocaleString()), 'Last Block') +
            '</div>' +
            // Lightning
            '<div style="display:flex;align-items:center;gap:8px;padding:10px 12px;background:rgba(234,179,8,0.07);border:1px solid rgba(234,179,8,0.2);border-radius:10px;">' +
                '<span style="font-size:1rem;">\u26A1</span>' +
                '<span style="color:#eab308;font-size:0.78rem;font-weight:600;">spontaneousleopard54@zeuspay.com</span>' +
                '<button onclick="event.stopPropagation();navigator.clipboard.writeText(\'spontaneousleopard54@zeuspay.com\');if(typeof showToast===\'function\')showToast(\'\u26A1 Copied!\')" style="margin-left:auto;padding:4px 8px;background:none;border:1px solid rgba(234,179,8,0.3);border-radius:6px;color:#eab308;font-size:0.65rem;font-weight:700;cursor:pointer;">Copy</button>' +
            '</div>' +
            '</div></div>';
        document.body.appendChild(_nd.firstChild);
        // Track Nacho profile view for badge
        try {
            if (!localStorage.getItem('btc_viewed_nacho_profile')) {
                localStorage.setItem('btc_viewed_nacho_profile', '1');
                if (typeof checkBadges === 'function') setTimeout(checkBadges, 300);
            }
        } catch(e) {}
        return;
    }

    // Settings is still accessible via the ⚙️ tab
    // Settings is still accessible via the ⚙️ tab

    // Show loading
    var loadingHtml = '<div id="userProfileModal" style="position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:400000;display:flex;align-items:center;justify-content:center;padding:16px;" onclick="if(event.target===this)this.remove()">' +
        '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:20px;padding:30px;max-width:360px;width:100%;text-align:center;">' +
        '<div style="color:var(--text-muted);font-size:0.9rem;">Loading profile...</div></div></div>';
    var d = document.createElement('div');
    d.innerHTML = loadingHtml;
    document.body.appendChild(d.firstChild);

    // Cache-first: instant for recently-viewed profiles; falls back to network on miss
    var _profileFetch = db.collection('public_profiles').doc(uid).get({ source: 'cache' })
        .catch(function() { return db.collection('public_profiles').doc(uid).get(); });
    _profileFetch.then(function(doc) {
        if (!doc.exists) {
            var modal = document.getElementById('userProfileModal');
            if (modal) modal.remove();
            if (typeof showToast === 'function') showToast('User not found');
            return;
        }
        var u = doc.data();
        var uName = typeof u.username === 'string' ? u.username : '';

        // — Profile explorer badge tracking —
        var _selfUid = auth && auth.currentUser ? auth.currentUser.uid : null;
        if (_selfUid && uid !== _selfUid) {
            try {
                // Count unique profiles viewed (use a Set stored in sessionStorage to avoid repeat-counting)
                var _viewedSet = new Set(JSON.parse(sessionStorage.getItem('btc_profiles_viewed_set') || '[]'));
                if (!_viewedSet.has(uid)) {
                    _viewedSet.add(uid);
                    sessionStorage.setItem('btc_profiles_viewed_set', JSON.stringify([..._viewedSet]));
                    // Increment persistent counter
                    var _totalViewed = parseInt(localStorage.getItem('btc_profiles_viewed') || '0') + 1;
                    localStorage.setItem('btc_profiles_viewed', _totalViewed.toString());
                    // Check badges
                    if (typeof checkBadges === 'function') setTimeout(checkBadges, 300);
                }
            } catch(e) {}
        }

        var status = getOnlineStatus(u.lastSeen);
        var lvl = typeof getLevel === 'function' ? getLevel(u.points || 0) : { name: 'Newbie', emoji: '🌱' };
        var joinSources = [u];
        // Auth creationTime is only known for the signed-in viewer. It is a
        // real account birth, used when the public profile has no join field.
        if (auth && auth.currentUser && String(auth.currentUser.uid) === String(uid)) {
            if (typeof currentUser !== 'undefined' && currentUser && (!currentUser.uid || String(currentUser.uid) === String(uid))) {
                joinSources.push(currentUser);
            }
            var _joinMeta = auth.currentUser.metadata;
            if (_joinMeta && _joinMeta.creationTime) joinSources.push({ created: _joinMeta.creationTime });
        }
        var joinDate = '';
        try { joinDate = profileJoinLabel(joinSources); } catch (e) { joinDate = ''; }
        
        // 🏅 DISPLAY BADGE: Check for user-selected badge, fallback to rank emoji
        var displayBadge = (typeof escapeHtml === 'function' ? escapeHtml(u.displayBadge || u.equippedBadge || '') : (u.displayBadge || u.equippedBadge || '').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'));
        // Count badges
        var badgeCount = 0;
        if (u.visibleBadges) badgeCount += u.visibleBadges.length;
        if (u.hiddenBadges) badgeCount += u.hiddenBadges.length;

        var badgesHtml = '';
        if (displayBadge) {
            // Find emoji for selected badge — check BADGE_DEFS first, then HIDDEN_BADGES
            var badgeEmoji = displayBadge;
            var _allBadges = [].concat(
                (typeof BADGE_DEFS !== 'undefined' ? BADGE_DEFS : []),
                (typeof HIDDEN_BADGES !== 'undefined' ? HIDDEN_BADGES : [])
            );
            var badgeDef = _allBadges.find(function(b) { return b.id === displayBadge; });
            if (badgeDef) {
                badgeEmoji = badgeDef.emoji;
            } else if (!/^\p{Emoji}/u.test(displayBadge)) {
                // Raw badge ID with no emoji found — hide it rather than show ugly ID text
                badgeEmoji = '';
            }
            badgesHtml = '<div style="font-size:2.5rem;margin-bottom:8px;">' + badgeEmoji + ' <span style="font-size:1.8rem;opacity:0.6;vertical-align:middle;">' + lvl.emoji + '</span></div>';
        } else {
            badgesHtml = '<div style="font-size:2.5rem;margin-bottom:8px;">' + lvl.emoji + '</div>';
        }

        var canMessage = auth && auth.currentUser && !auth.currentUser.isAnonymous && auth.currentUser.uid !== uid;
        var dmEligibility = canMessage ? _canAccountDM(uid) : { ok: false };
        var _isPeer = window._myPeers && window._myPeers.has(uid);
        var _peerBtnId = 'peerActionBtn_' + uid;
        var _peerBtn = _isPeer
            ? '<button id="' + _peerBtnId + '" style="flex:1;padding:9px;background:rgba(249,115,22,0.12);border:1px solid rgba(249,115,22,0.3);border-radius:8px;color:#f97316;font-size:0.82rem;cursor:default;font-family:inherit;opacity:0.8;">🧡 Peers</button>'
            : '<button id="' + _peerBtnId + '" onclick="window._sendPeerRequest(this,\'' + uid + '\')" style="flex:1;padding:9px;background:rgba(249,115,22,0.12);border:1px solid rgba(249,115,22,0.3);border-radius:8px;color:#f97316;font-size:0.82rem;cursor:pointer;font-family:inherit;transition:opacity 0.2s;">🧡 Add Peer</button>';

        // Profile frame cosmetic — orange glow border if owned
        var _profileOwnedCosmetics = u.ownedCosmetics || [];
        var _hasProfileFrame = _profileOwnedCosmetics.indexOf('profile_frame') !== -1;
        var _frameStyle = _hasProfileFrame ? 'box-shadow:0 0 0 2px #f7931a,0 0 20px rgba(247,147,26,0.35);border-color:#f7931a;' : '';

        // Profile picture or rank emoji avatar
        // Also fall back to in-memory currentUser.profilePic for own profile (guards stale Firestore cache)
        var _picUrl = u.profilePic || (auth && auth.currentUser && auth.currentUser.uid === uid && typeof currentUser !== 'undefined' && currentUser ? (currentUser.profilePic || '') : '') || '';
        var _safePickUrl = (_picUrl && typeof sanitizeUrl === 'function') ? sanitizeUrl(_picUrl) : '';
        var _initials = (uName || 'B').charAt(0).toUpperCase();
        var _isOwnProfile = auth && auth.currentUser && auth.currentUser.uid === uid;
        var avatarHtml = _safePickUrl
            ? '<div style="position:relative;display:inline-block;margin-bottom:8px;">' +
                '<img src="' + escapeHtml(_safePickUrl) + '" ' +
                'style="width:72px;height:72px;border-radius:50%;object-fit:cover;border:2px solid var(--accent);' + (_hasProfileFrame ? 'box-shadow:0 0 0 3px #f7931a,0 0 16px rgba(247,147,26,0.4);' : '') + 'display:block;" ' +
                'onerror="this.style.display=\'none\'">' +
                '</div>'
            : '<div style="display:inline-flex;align-items:center;justify-content:center;margin-bottom:8px;width:72px;height:72px;border-radius:50%;border:2px solid var(--border);background:var(--card-bg);font-size:1.8rem;' + (_hasProfileFrame ? 'box-shadow:0 0 0 3px #f7931a,0 0 16px rgba(247,147,26,0.4);border-color:#f7931a;' : '') + '">' +
                lvl.emoji +
                '</div>';

        var html = '<div id="userProfileModal" style="position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:400000;display:flex;align-items:flex-start;justify-content:center;padding:20px 0;overflow-y:auto;" onclick="if(event.target===this){event.stopPropagation();this.remove()}">' +
            '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:20px;padding:30px;max-width:360px;width:100%;overflow-y:auto;max-height:90vh;' + _frameStyle + '" onclick="event.stopPropagation()">' +
            // Close button
            '<button onclick="event.stopPropagation();document.getElementById(\'userProfileModal\').remove()" style="float:right;background:none;border:1px solid var(--border);color:var(--text-muted);width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:1rem;display:flex;align-items:center;justify-content:center;">✕</button>' +
            // Avatar & name
            '<div style="text-align:center;margin-bottom:16px;">' +
                avatarHtml +
                '<div style="color:var(--heading);font-weight:800;font-size:1.2rem;">' + escapeHtml(uName || 'Bitcoiner') +
                    '<span title="' + status.label + '" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:' + status.color + ';margin-left:6px;vertical-align:middle;' + (status.status === 'online' ? 'box-shadow:0 0 8px ' + status.color + ';' : '') + '"></span>' +
                    (typeof window._idBadgeChipsHtml === 'function' ? window._idBadgeChipsHtml(window._idBadgesFromProfile((typeof window._idBadgeSeedSelf === 'function' && auth && auth.currentUser && auth.currentUser.uid === uid) ? Object.assign({}, u, window._idBadgeSeedSelf(uid)) : u)) : '') +
                '</div>' +
                // Active title pill
                (function(){
                    var _tid = u.activeTitle || '';
                    var _tDef = (typeof TITLE_DEFS !== 'undefined' && _tid) ? TITLE_DEFS.find(function(t){return t.id===_tid;}) : null;
                    if (!_tDef) return '';
                    return '<div class="bq-title-tip" data-title-id="' + escapeHtml(_tid) + '" role="button" tabindex="0" onclick="window._showBadgeTip(event,this)" style="display:inline-block;background:rgba(247,147,26,0.15);border:1px solid rgba(247,147,26,0.25);border-radius:20px;padding:3px 10px;font-size:0.75rem;font-weight:700;color:#f97316;margin-top:6px;cursor:pointer;">' + _tDef.emoji + ' ' + escapeHtml(_tDef.title) + '</div>' +
                           '<div style="color:var(--text-faint);font-size:0.7rem;margin-top:3px;font-style:italic;">' + escapeHtml(_tDef.flavor) + '</div>';
                })() +
                '<div style="color:var(--text-muted);font-size:0.85rem;margin-top:4px;">' + lvl.name + ' · ' + (u.points || 0).toLocaleString() + ' XP</div>' +
                (u.peerCount ? '<div style="font-size:0.78rem;color:var(--text-muted);margin-top:4px;">🧡 ' + u.peerCount + ' peers</div>' : '') +
                '<div style="color:var(--text-faint);font-size:0.75rem;margin-top:2px;">' + status.label + '</div>' +
                // Faction + Country row
                '<div style="display:flex;align-items:center;justify-content:center;gap:10px;margin-top:8px;flex-wrap:wrap;">' +
                    (u.faction === 'cyber_hornets' ? '<span style="font-size:0.75rem;padding:3px 10px;background:rgba(234,179,8,0.12);border:1px solid rgba(234,179,8,0.3);border-radius:20px;color:#eab308;font-weight:700;">🐝 Cyber Hornets</span>' :
                     u.faction === 'honey_badgers' ? '<span style="font-size:0.75rem;padding:3px 10px;background:rgba(168,85,247,0.12);border:1px solid rgba(168,85,247,0.3);border-radius:20px;color:#a855f7;font-weight:700;">🦡 Honey Badgers</span>' :
                     '<span style="font-size:0.75rem;padding:3px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:20px;color:var(--text-faint);">👤 Unaffiliated</span>') +
                    '<span style="font-size:0.75rem;padding:3px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:20px;color:' + (u.country ? 'var(--text-muted)' : 'var(--text-faint)') + ';">' +
                        (u.country ? '🌍 ' + escapeHtml(u.country) : '🌍 Not specified') +
                    '</span>' +
                '</div>' +
            '</div>' +
            // Bio
            (u.bio ? '<div style="padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;margin-bottom:16px;text-align:left;">' +
                '<div style="font-size:0.65rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:4px;">About</div>' +
                '<div style="color:var(--text);font-size:0.85rem;line-height:1.5;">' + escapeHtml(u.bio) + '</div>' +
            '</div>' : '') +
            // Social links
            ((u.twitter || u.nostr || u.website) ? '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:16px;justify-content:center;">' +
                (u.twitter ? '<a href="https://x.com/' + escapeHtml(u.twitter.replace('@','')) + '" target="_blank" rel="noopener" style="padding:4px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.72rem;text-decoration:none;">𝕏 ' + escapeHtml(u.twitter) + '</a>' : '') +
                (u.nostr ? '<span style="padding:4px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:#8b5cf6;font-size:0.72rem;">🟣 Nostr</span>' : '') +
                (u.website && !/^(javascript|data|vbscript|blob):/i.test(u.website.trim()) ? '<a href="' + escapeHtml(_normalizeUrl(u.website)) + '" target="_blank" rel="noopener" style="padding:4px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.72rem;text-decoration:none;">🌐 Website</a>' : '') +
            '</div>' : '') +
            // Stats grid
            '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:16px;">' +
                profileStat('🏅', badgeCount, 'Badges') +
                profileStat('📖', (Array.isArray(u.visitedChannelsList) ? u.visitedChannelsList.length : (Array.isArray(u.readChannels) ? u.readChannels.length : 0)), 'Topics') +
                profileStat('🎫', u.orangeTickets || 0, 'Tickets') +
            '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:16px;">' +
                profileStat('🗣️', u.forumPosts || 0, 'Posts') +
                profileStat('🔥', u.streak || 0, 'Streak' + ((u.bestStreak && u.bestStreak > (u.streak||0)) ? ' (best: ' + u.bestStreak + ')' : '')) +
                profileStat('📅', joinDate || '—', 'Joined') +
            '</div>' +
            // SF Total Hashes (only show if they've mined at least once)
            (u.sfTotalHashes > 0 ? '<div style="padding:10px 14px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;">' +
                '<span style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:0.5px;">⛏️ Total Hashes Mined</span>' +
                '<span style="font-size:1rem;font-weight:800;color:var(--heading);">' + (u.sfTotalHashes || 0).toLocaleString() + '</span>' +
            '</div>' : '') +
            // PVP Stats (only show if they've played)
            ((u.pvpWins || u.pvpLosses) ? '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:16px;">' +
                profileStat('⚔️', (u.pvpWins || 0) + 'W', 'PVP Wins') +
                profileStat('💀', (u.pvpLosses || 0) + 'L', 'PVP Losses') +
                profileStat('📊', ((u.pvpWins || 0) + (u.pvpLosses || 0) > 0 ? Math.round(((u.pvpWins || 0) / ((u.pvpWins || 0) + (u.pvpLosses || 0))) * 100) : 0) + '%', 'Win Rate') +
            '</div>' : '') +
            // Own prediction stats are filled from prediction_stats after render.
            '<div id="profilePredStats"></div>' +
            // Lightning Address & Tip button — always show for other signed-in users
            ((!_isOwnProfile && auth && auth.currentUser && !auth.currentUser.isAnonymous) ? (function() {
                // Stash tip data on window to avoid inline-onclick escaping issues
                window._profileTipData = { recipientName: uName || 'Bitcoiner', recipientUid: uid, lightningAddress: u.lightningAddress || u.lightning || '', label: 'Tip ' + (uName || 'Bitcoiner'), context: 'profile' };
                var _lnAddr = (u.lightningAddress || u.lightning) ? escapeHtml(u.lightningAddress || u.lightning) : '';
                return '<div style="margin-bottom:12px;">' +
                (_lnAddr ? '<div style="display:flex;align-items:center;gap:6px;padding:10px 12px;background:rgba(234,179,8,0.06);border:1px solid rgba(234,179,8,0.15);border-radius:10px;margin-bottom:8px;">' +
                    '<span style="font-size:1rem;">⚡</span>' +
                    '<span style="color:#eab308;font-size:0.78rem;font-weight:600;word-break:break-all;">' + _lnAddr + '</span>' +
                    '<button onclick="event.stopPropagation();navigator.clipboard.writeText(window._profileTipData.lightningAddress);if(typeof showToast===\'function\')showToast(\'⚡ Lightning Address copied!\')" style="margin-left:auto;padding:4px 8px;background:none;border:1px solid rgba(234,179,8,0.3);border-radius:6px;color:#eab308;font-size:0.65rem;font-weight:700;cursor:pointer;white-space:nowrap;">Copy</button>' +
                '</div>' : '') +
                '<button onclick="event.stopPropagation();window._tipFromProfile()" style="width:100%;padding:12px;background:rgba(234,179,8,0.1);border:1px solid rgba(234,179,8,0.3);color:#eab308;border-radius:10px;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;" onmouseover="this.style.background=\'rgba(234,179,8,0.2)\'" onmouseout="this.style.background=\'rgba(234,179,8,0.1)\'>">⚡ Tip ' + escapeHtml(uName || 'Bitcoiner') + '</button>' +
                '</div>';
            })() : '') +
            // Message button
            (canMessage && dmEligibility.ok ?
                '<button onclick="document.getElementById(\'userProfileModal\').remove();openDM(\'' + uid + '\',\'' + escapeHtml(uName || 'Bitcoiner').replace(/[\\'"]/g, "") + '\')" style="width:100%;padding:14px;background:var(--accent);color:#fff;border:none;border-radius:12px;font-size:0.95rem;font-weight:700;cursor:pointer;font-family:inherit;display:flex;align-items:center;justify-content:center;gap:8px;">💬 Message ' + escapeHtml(uName || 'Bitcoiner') + '</button>'
                : (canMessage && !dmEligibility.ok ?
                    '<div style="width:100%;padding:14px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;font-size:0.8rem;color:var(--text-muted);text-align:center;">' + escapeHtml(dmEligibility.reason) + '</div>'
                : (!auth || !auth.currentUser || auth.currentUser.isAnonymous ?
                    '<button onclick="document.getElementById(\'userProfileModal\').remove();if(typeof showUsernamePrompt===\'function\')showUsernamePrompt()" style="width:100%;padding:14px;background:var(--card-bg);border:1px solid var(--border);color:var(--text-muted);border-radius:12px;font-size:0.9rem;cursor:pointer;font-family:inherit;">🔒 Sign in to message</button>'
                    : ''))) +
            // Block & Report buttons
            (canMessage ?
                '<div style="display:flex;gap:8px;margin-top:8px;">' +
                    _peerBtn +
                    (isUserBlocked(uid) ?
                        '<button onclick="unblockUser(\'' + uid + '\',\'' + escapeHtml(uName || '').replace(/[\\'"]/g, "") + '\');document.getElementById(\'userProfileModal\').remove()" style="flex:1;padding:10px;background:none;border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.8rem;cursor:pointer;font-family:inherit;">✅ Unblock</button>'
                        : '<button onclick="blockUser(\'' + uid + '\',\'' + escapeHtml(uName || '').replace(/[\\'"]/g, "") + '\');document.getElementById(\'userProfileModal\').remove()" style="flex:1;padding:10px;background:none;border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:0.8rem;cursor:pointer;font-family:inherit;">🚫 Block</button>') +
                    '<button onclick="document.getElementById(\'userProfileModal\').remove();reportUser(\'' + uid + '\',\'' + escapeHtml(uName || '').replace(/[\\'"]/g, "") + '\')" style="flex:1;padding:10px;background:none;border:1px solid #ef4444;border-radius:10px;color:#ef4444;font-size:0.8rem;cursor:pointer;font-family:inherit;">🚩 Report</button>' +
                '</div>' : '') +
            // Own-profile country nudge (only visible to yourself, only if country not set)
            (auth && auth.currentUser && auth.currentUser.uid === uid && !u.country ?
                '<div style="margin-top:10px;padding:10px 14px;background:rgba(34,197,94,0.07);border:1px solid rgba(34,197,94,0.25);border-radius:10px;display:flex;align-items:center;gap:8px;cursor:pointer;" onclick="document.getElementById(\'userProfileModal\').remove();if(typeof showSettings===\'function\')showSettings();">' +
                    '<span style="font-size:1rem;">🌍</span>' +
                    '<span style="color:#22c55e;font-size:0.8rem;">Add your country → earn <strong>+100 XP</strong> + 🌍 Global Citizen badge</span>' +
                '</div>' : '') +
            '</div></div>';

        var modal = document.getElementById('userProfileModal');
        if (modal) modal.remove();
        var div = document.createElement('div');
        div.innerHTML = html;
        document.body.appendChild(div.firstChild);
        if (auth && auth.currentUser && auth.currentUser.uid === uid && typeof window._loadMyPredictionStats === 'function') {
            window._loadMyPredictionStats(function(stats) {
                var node = document.getElementById('profilePredStats');
                if (!node) return;
                var total = stats ? (Number(stats.predTotal) || 0) : 0;
                if (!total) { node.innerHTML = ''; return; }
                var correct = Number(stats.predCorrect) || 0;
                var pPct = Math.round((correct / total) * 100);
                var best = Number(stats.predBestStreak) || Number(stats.predStreak) || 0;
                node.innerHTML = '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:16px;">' +
                    profileStat('📈', total, 'Predictions') +
                    profileStat('🎯', pPct + '%', 'Accuracy') +
                    profileStat('🔥', best, 'Best Streak') +
                '</div>';
            });
        }
    }).catch(function(err) {
        console.error('Profile load error:', err);
        var modal = document.getElementById('userProfileModal');
        if (modal) modal.remove();
        if (typeof showToast === 'function') showToast('Could not load profile [' + uid + ']: ' + (err.message || 'permission error'));
    });
};

// Look up a user profile by username (for leaderboards that store username but not uid)
window.showUserProfileByUsername = function(username) {
    if (!username || typeof db === 'undefined') return;
    db.collection('public_profiles').where('username', '==', username).limit(1).get().then(function(snap) {
        if (snap.empty) {
            if (typeof showToast === 'function') showToast('Profile not found for @' + username);
            return;
        }
        window.showUserProfile(snap.docs[0].id);
    }).catch(function() {
        if (typeof showToast === 'function') showToast('Could not load profile for @' + username);
    });
};

// Tip button handler for user profile modal — avoids inline onclick escaping hell
window._tipFromProfile = function() {
    var data = window._profileTipData;
    if (!data) return;
    var modal = document.getElementById('userProfileModal');
    if (modal) modal.remove();
    if (typeof showTipOverlay === 'function') {
        showTipOverlay(data);
    } else {
        if (typeof showToast === 'function') showToast('⚡ Lightning tips still loading, try again in a moment');
    }
};

window._sendPeerRequest = async function(btnEl, targetUid) {
    if (!btnEl || btnEl.disabled || btnEl.getAttribute('data-peer-busy') === '1') return;
    var prev = {
        text: btnEl.textContent,
        opacity: btnEl.style.opacity,
        cursor: btnEl.style.cursor,
        background: btnEl.style.background
    };
    btnEl.setAttribute('data-peer-busy', '1');
    btnEl.disabled = true;
    btnEl.textContent = '🧡 Sent!';
    btnEl.style.background = 'rgba(249,115,22,0.2)';
    btnEl.style.opacity = '1';
    btnEl.style.cursor = 'default';
    if (typeof showToast === 'function') showToast('Peer request sent! 🧡');
    var fn = null;
    try {
        fn = firebase.functions().httpsCallable('managePeer');
        await fn({ action: 'send', targetUid: targetUid });
    } catch(e) {
        var code = (e && e.code) ? String(e.code) : '';
        var msg = (e && e.message) ? String(e.message) : 'Error';
        // They already sent us a request: both people want this, so accept theirs.
        if (/already sent you a request/i.test(msg)) {
            try {
                await fn({ action: 'accept', targetUid: targetUid });
                window._myPeers = window._myPeers || new Set();
                if (typeof window._myPeers.add === 'function') window._myPeers.add(targetUid);
                btnEl.textContent = '🧡 Peers';
                if (typeof showToast === 'function') showToast('They already sent you a request, so you are peers now! 🧡');
                if (typeof checkBadges === 'function') setTimeout(checkBadges, 1500);
                return;
            } catch (acceptErr) {
                msg = (acceptErr && acceptErr.message) ? String(acceptErr.message) : msg;
            }
        } else if (code.indexOf('already-exists') !== -1 || msg.indexOf('already-exists') !== -1) return;
        btnEl.disabled = false;
        btnEl.removeAttribute('data-peer-busy');
        btnEl.textContent = prev.text || '🧡 Add Peer';
        btnEl.style.opacity = prev.opacity || '1';
        btnEl.style.cursor = prev.cursor || 'pointer';
        btnEl.style.background = prev.background || '';
        if (typeof showToast === 'function') showToast(msg);
    }
};

function profileStat(emoji, value, label) {
    return '<div style="background:var(--card-bg);border:1px solid var(--border);border-radius:10px;padding:8px 4px;text-align:center;">' +
        '<div style="font-size:0.75rem;">' + emoji + '</div>' +
        '<div style="font-size:0.85rem;font-weight:700;color:var(--heading);">' + value + '</div>' +
        '<div style="font-size:0.6rem;color:var(--text-faint);">' + label + '</div></div>';
}

// [AUDIT FIX] timeAgo moved to utils.js

// [AUDIT FIX] escapeHtml moved to utils.js

// ---- DIRECT MESSAGING ----

// Rate limiting
var _msgSentTimestamps = [];

function checkRateLimit() {
    var now = Date.now();
    _msgSentTimestamps = _msgSentTimestamps.filter(function(t) { return now - t < 3600000; });
    return _msgSentTimestamps.length < MSG_CONFIG.maxMsgsPerHour;
}

// Get or create a conversation between two users
function getConversationId(uid1, uid2) {
    // Deterministic: always sort UIDs so both users get same convo ID
    return uid1 < uid2 ? uid1 + '_' + uid2 : uid2 + '_' + uid1;
}

// Open DM with a user
window.openDM = function(recipientUid, recipientName) {
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showToast === 'function') showToast('🔒 Sign in to send messages');
        if (typeof showUsernamePrompt === 'function') showUsernamePrompt();
        return;
    }

    if (!dmIdOk(String(recipientUid || ''))) return;

    // Account eligibility check (age + points)
    var eligibility = _canAccountDM(recipientUid);
    if (!eligibility.ok) {
        if (typeof showToast === 'function') showToast(eligibility.reason);
        return;
    }

    // Block check
    if (isUserBlocked(recipientUid)) {
        var _oldPrompt = document.getElementById('dmUnblockPrompt');
        if (_oldPrompt) _oldPrompt.remove();
        var _safeRecipName = (typeof escapeHtml === 'function' ? escapeHtml(recipientName) : recipientName).replace(/[\"']/g, '');
        var _promptEl = document.createElement('div');
        _promptEl.id = 'dmUnblockPrompt';
        _promptEl.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:600000;display:flex;align-items:center;justify-content:center;padding:20px;';
        _promptEl.onclick = function(e) { if (e.target === _promptEl) _promptEl.remove(); };
        _promptEl.innerHTML = '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:20px;max-width:340px;width:100%;padding:24px;text-align:center;">' +
            '<div style="font-size:2rem;margin-bottom:12px;">🚫</div>' +
            '<div style="font-weight:800;font-size:1rem;color:var(--heading);margin-bottom:8px;">User Blocked</div>' +
            '<div style="color:var(--text-muted);font-size:0.85rem;line-height:1.5;margin-bottom:20px;">You\'ve blocked <strong>' + _safeRecipName + '</strong>. Unblock them to send and receive messages.</div>' +
            '<div style="display:flex;gap:10px;">' +
            '<button onclick="document.getElementById(\'dmUnblockPrompt\').remove()" style="flex:1;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;color:var(--text-muted);font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;">Cancel</button>' +
            '<button data-dm-action="unblock" style="flex:1;padding:12px;background:var(--accent);border:none;border-radius:12px;color:#fff;font-size:0.9rem;font-weight:700;cursor:pointer;font-family:inherit;">✅ Unblock & Chat</button>' +
            '</div></div>';
        document.body.appendChild(_promptEl);
        var _unblockUid = String(recipientUid), _unblockName = String(recipientName || '');
        _promptEl.addEventListener('click', function(ev) {
            var el = dmActionTarget(ev, _promptEl);
            if (!el || el.getAttribute('data-dm-action') !== 'unblock') return;
            _promptEl.remove();
            if (typeof unblockUser === 'function') unblockUser(_unblockUid, _unblockName);
            setTimeout(function() { openDM(_unblockUid, _unblockName); }, 400);
        });
        return;
    }

    // Anti-blast: check daily new conversation limit
    if (!_canStartNewConvo(recipientUid)) {
        if (typeof showToast === 'function') showToast('⏳ You can only message ' + MSG_CONFIG.maxNewConvosPerDay + ' new people per day. This helps keep the community safe.');
        return;
    }

    var myUid = auth.currentUser.uid;
    var myName = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : 'Bitcoiner';
    var convoId = getConversationId(myUid, recipientUid);

    showDMWindow(convoId, recipientUid, recipientName, myUid, myName);
};

function dmBindWindow(win, convoId, otherUid, otherName) {
    if (!win || !win.addEventListener) return;
    var actions = {
        profile: function(ev) { ev.stopPropagation(); closeDM(); if (typeof showUserProfile === 'function') showUserProfile(otherUid); },
        report: function(ev) { ev.stopPropagation(); reportUser(otherUid, otherName); },
        gif: function() { showDMGifPicker(convoId, otherUid, otherName); },
        send: function() { window.sendDM(convoId, otherUid, otherName); }
    };
    win.addEventListener('click', function(ev) {
        var el = dmActionTarget(ev, win);
        if (!el) return;
        var act = el.getAttribute('data-dm-action') || '';
        if (Object.prototype.hasOwnProperty.call(actions, act)) actions[act](ev);
    });
    var fileInput = win.querySelector ? win.querySelector('#dmImageInput') : null;
    if (fileInput) fileInput.onchange = function() {
        if (this.files && this.files[0]) showDMImagePreview(this.files[0], convoId, otherUid, otherName);
    };
    win.addEventListener('keydown', function(ev) {
        var el = dmActionTarget(ev, win);
        if (!el || el.getAttribute('data-dm-action') !== 'send-key' || ev.key !== 'Enter') return;
        window.sendDM(convoId, otherUid, otherName);
    });
}

// DM chat window
function showDMWindow(convoId, otherUid, otherName, myUid, myName) {
    // Remove existing
    var old = document.getElementById('dmWindow');
    if (old) old.remove();
    if (window._dmUnsubscribe) { window._dmUnsubscribe(); window._dmUnsubscribe = null; }
    if (!dmIdOk(String(otherUid || '')) || !dmIdOk(String(convoId || ''))) return;
    otherName = String(otherName || 'User');

    var html = '<div id="dmWindow" style="position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:500000;display:flex;align-items:flex-end;justify-content:center;padding:0;" onclick="if(event.target===this)closeDM()">' +
        '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:20px 20px 0 0;max-width:500px;width:100%;height:80vh;max-height:600px;display:flex;flex-direction:column;overflow:hidden;">' +
        // Header
        '<div style="padding:16px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;">' +
            '<div data-dm-action="profile" style="display:flex;align-items:center;gap:10px;cursor:pointer;min-width:0;flex:1;">' +
                '<div style="font-size:1.1rem;font-weight:800;color:var(--heading);display:flex;flex-wrap:wrap;align-items:center;gap:2px;min-width:0;max-width:100%;">💬 ' + escapeHtml(otherName) + (typeof window._idBadgeSlotHtml === 'function' ? window._idBadgeSlotHtml(otherUid) : '') + '</div>' +
                '<div id="dmStatusDot"></div>' +
            '</div>' +
            '<div style="display:flex;gap:6px;align-items:center;">' +
                '<button type="button" onclick="event.stopPropagation();backToDMList()" style="background:none;border:1px solid var(--border);color:var(--text-muted);width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:1rem;display:flex;align-items:center;justify-content:center;" title="Back to messages">←</button>' +
                '<button data-dm-action="report" style="background:none;border:1px solid var(--border);color:var(--text-faint);width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:0.8rem;display:flex;align-items:center;justify-content:center;" title="Report user">🚩</button>' +
                '<button onclick="closeDM()" style="background:none;border:1px solid var(--border);color:var(--text-muted);width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:1rem;display:flex;align-items:center;justify-content:center;">✕</button>' +
            '</div>' +
        '</div>' +
        // Messages area
        // Safety banner
        '<div style="padding:8px 16px;background:rgba(234,179,8,0.1);border-bottom:1px solid rgba(234,179,8,0.2);font-size:0.7rem;color:#eab308;text-align:center;flex-shrink:0;">⚠️ Never share your seed phrase, private keys, or send Bitcoin to strangers or <span onclick="event.stopPropagation();showFriendsInDistressWarning()" style="text-decoration:underline;cursor:pointer;font-weight:700;">&quot;friends in distress.&quot;</span></div>' +
        '<div id="dmMessages" style="flex:1;overflow-y:auto;padding:16px;-webkit-overflow-scrolling:touch;"></div>' +
        // Input area
        '<div style="padding:12px 16px;border-top:1px solid var(--border);flex-shrink:0;display:flex;gap:8px;align-items:center;">' +
            '<input type="file" id="dmImageInput" accept="image/*" style="display:none;">' +
            '<button onclick="document.getElementById(\'dmImageInput\').click()" style="padding:10px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-muted);font-size:1rem;cursor:pointer;flex-shrink:0;touch-action:manipulation;" title="Send image">📷</button>' +
            '<button data-dm-action="gif" style="padding:8px 10px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;color:var(--text-faint);font-size:0.65rem;font-weight:800;cursor:pointer;flex-shrink:0;touch-action:manipulation;letter-spacing:0.5px;" title="Send GIF">GIF</button>' +
            '<input type="text" id="dmInput" maxlength="' + MSG_CONFIG.maxMsgLength + '" placeholder="Type a message..." style="flex:1;padding:12px;background:var(--card-bg);border:1px solid var(--border);border-radius:12px;color:var(--text);font-size:0.9rem;font-family:inherit;outline:none;" data-dm-action="send-key">' +
            '<button data-dm-action="send" style="padding:12px 16px;background:var(--accent);color:#fff;border:none;border-radius:12px;font-weight:700;cursor:pointer;font-family:inherit;font-size:0.9rem;flex-shrink:0;">Send</button>' +
        '</div>' +
        '</div></div>';

    var div = document.createElement('div');
    div.innerHTML = html;
    var _dmWin = div.firstChild;
    document.body.appendChild(_dmWin);
    dmBindWindow(_dmWin, convoId, otherUid, otherName);
    if (typeof window._idBadgeFill === 'function') window._idBadgeFill(_dmWin);

    // Focus input + wire up paste-to-send-image on the DM text input
    setTimeout(function() {
        var inp = document.getElementById('dmInput');
        if (inp) {
            inp.focus();
            // Paste image from clipboard into DM — show preview, don't auto-send
            inp.addEventListener('paste', function(e) {
                var items = e.clipboardData && e.clipboardData.items;
                if (!items) return;
                for (var i = 0; i < items.length; i++) {
                    if (items[i].type.startsWith('image/')) {
                        e.preventDefault();
                        var file = items[i].getAsFile();
                        if (file) showDMImagePreview(file, convoId, otherUid, otherName);
                        return;
                    }
                }
            });
        }
        // Re-wire the file input in case of stale DOM from prior DM open
        var fileInput = document.getElementById('dmImageInput');
        if (fileInput) {
            fileInput.onchange = function() {
                if (this.files[0]) showDMImagePreview(this.files[0], convoId, otherUid, otherName);
            };
        }
    }, 300);

    // Load messages + listen for real-time updates
    loadDMMessages(convoId, myUid, otherUid, otherName);

    // Check if this is a buddy match — show Nacho helper banner
    db.collection('dm_conversations').doc(convoId).get().then(function(doc) {
        if (doc.exists && doc.data().isBuddyMatch) {
            var dmWin = document.getElementById('dmWindow');
            if (!dmWin) return;
            var safetyBanner = dmWin.querySelector('div[style*="rgba(234,179,8,0.1)"]');
            if (safetyBanner) {
                safetyBanner.style.background = 'rgba(34,197,94,0.08)';
                safetyBanner.style.borderColor = 'rgba(34,197,94,0.2)';
                safetyBanner.style.color = '#22c55e';
                safetyBanner.innerHTML = '🦌 <strong>Nacho is in this chat!</strong> Ask any Bitcoin question and Nacho will jump in. Teachers can add context to help learners.';
            }
        }
    }).catch(function() {});

    // Update other user's online status
    db.collection('users').doc(otherUid).get().then(function(doc) {
        if (doc.exists) {
            var s = getOnlineStatus(doc.data().lastSeen);
            var dot = document.getElementById('dmStatusDot');
            if (dot) dot.innerHTML = '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + s.color + ';' + (s.status === 'online' ? 'box-shadow:0 0 6px ' + s.color + ';' : '') + '" title="' + s.label + '"></span>';
        }
    }).catch(function() {});
}

window.closeDM = function() {
    if (window._dmUnsubscribe) { window._dmUnsubscribe(); window._dmUnsubscribe = null; }
    var w = document.getElementById('dmWindow');
    if (w) w.remove();
};

// DM photos and GIFs get a fixed box before they load. Without it each image
// grew from 0 to its full height and pushed the thread down (layout shift).
// object-fit:contain keeps the whole image visible inside the box.
var DM_IMG_BOX = 'display:block;width:240px;max-width:100%;aspect-ratio:6/5;height:auto;object-fit:contain;background:rgba(0,0,0,0.18);border-radius:8px;';

function loadDMMessages(convoId, myUid, otherUid, otherName) {
    var container = document.getElementById('dmMessages');
    if (!container) return;

    container.innerHTML = '<div style="text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Loading messages...</div>';

    // Real-time listener on messages
    window._dmUnsubscribe = db.collection('dm_conversations').doc(convoId)
        .collection('messages')
        .orderBy('createdAt', 'asc')
        .limit(MSG_CONFIG.maxConvoHistory)
        .onSnapshot(function(snap) {
            container.innerHTML = '';

            if (snap.empty) {
                container.innerHTML = '<div style="text-align:center;padding:40px 20px;">' +
                    '<div style="font-size:2rem;margin-bottom:8px;">💬</div>' +
                    '<div style="color:var(--text-muted);font-size:0.85rem;">Start a conversation with ' + escapeHtml(otherName) + '!</div>' +
                    '<div style="color:var(--text-faint);font-size:0.75rem;margin-top:4px;">Messages are private between you two.</div></div>';
                return;
            }

            var lastDate = '';
            snap.forEach(function(doc) {
                var m = doc.data();
                var isMe = m.senderUid === myUid;
                // [AUDIT FIX] Filter messages from blocked users (never filter Nacho)
                if (!isMe && !m.isNachoAuto && typeof isUserBlocked === 'function' && isUserBlocked(m.senderUid)) {
                    return; // Skip rendering this message
                }
                var time = m.createdAt ? (m.createdAt.toDate ? m.createdAt.toDate() : new Date(m.createdAt)) : new Date();
                var dateStr = time.toLocaleDateString();

                // Date separator
                if (dateStr !== lastDate) {
                    container.innerHTML += '<div style="text-align:center;color:var(--text-faint);font-size:0.7rem;margin:12px 0 8px;">' + dateStr + '</div>';
                    lastDate = dateStr;
                }

                var timeStr = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                var isNacho = m.senderUid === 'nacho-bot' || m.isNachoAuto === true;
                // Scam warning on incoming messages (skip for Nacho)
                var scamWarn = (!isMe && !isNacho && (containsScamPattern(m.text) || containsSuspiciousLink(m.text))) ?
                    '<div style="font-size:0.65rem;color:#ef4444;margin-top:4px;padding:3px 6px;background:rgba(239,68,68,0.1);border-radius:4px;">⚠️ This message may contain a scam. Never send money to strangers.</div>' : '';
                var piiWarn = (!isMe && !isNacho && containsPII(m.text)) ?
                    '<div style="font-size:0.65rem;color:#eab308;margin-top:4px;padding:3px 6px;background:rgba(234,179,8,0.1);border-radius:4px;">⚠️ This person is asking for personal info. Only share details for Lightning Mart transactions.</div>' : '';
                var bubbleBg = isNacho ? 'rgba(34,197,94,0.08)' : isMe ? 'var(--accent)' : 'var(--card-bg)';
                var bubbleBorder = isNacho ? '1px solid rgba(34,197,94,0.25)' : 'none';
                var bubbleColor = isNacho ? 'var(--text)' : isMe ? '#fff' : 'var(--text)';
                var nachoLabel = isNacho ? '<div style="font-size:0.65rem;color:#22c55e;font-weight:700;margin-bottom:3px;">🦌 Nacho</div>' : '';
                var msgText = linkifyText(escapeHtml(m.text)).replace(/\n/g, '<br>');
                // Image support
                var imgHtml = '';
                if (m.imageUrl) {
                    // Fixed 240x200 box so the thread does not jump when the image arrives (CLS).
                    imgHtml = '<img data-dm-img="1" src="' + escapeHtml(sanitizeUrl(m.imageUrl)) + '" style="' + DM_IMG_BOX + 'margin:' + (m.text ? '6px 0 0' : '0') + ';cursor:pointer;" loading="lazy" onclick="if(typeof openImg===\'function\')openImg(this.src);else window.open(this.src)" onerror="this.style.display=\'none\'">';
                }
                container.innerHTML += '<div style="display:flex;justify-content:' + (isMe && !isNacho ? 'flex-end' : 'flex-start') + ';margin-bottom:6px;">' +
                    '<div style="max-width:85%;padding:10px 14px;border-radius:' + (isMe && !isNacho ? '14px 14px 4px 14px' : '14px 14px 14px 4px') + ';background:' + bubbleBg + ';border:' + bubbleBorder + ';color:' + bubbleColor + ';font-size:0.85rem;line-height:1.5;word-break:break-word;">' +
                        nachoLabel + (msgText || '') + imgHtml + scamWarn + piiWarn +
                        '<div style="font-size:0.6rem;color:' + (isMe && !isNacho ? 'rgba(255,255,255,0.6)' : 'var(--text-faint)') + ';margin-top:4px;text-align:right;">' + timeStr + '</div>' +
                    '</div></div>';
            });

            // Scroll to bottom
            container.scrollTop = container.scrollHeight;

            // Mark messages as read
            markDMRead(convoId, myUid);
        }, function(err) {
            container.innerHTML = '<div style="text-align:center;padding:40px 20px;">' +
                '<div style="font-size:2rem;margin-bottom:8px;">💬</div>' +
                '<div style="color:var(--text-muted);font-size:0.85rem;">Start a conversation!</div>' +
                '<div style="color:var(--text-faint);font-size:0.75rem;margin-top:4px;">Send your first message below.</div></div>';
        });
}

// Send a DM

// ---- DM Image Preview (paste/select → confirm before send) ----
window.showDMImagePreview = function(file, convoId, recipientUid, recipientName) {
    var old = document.getElementById('dmImagePreview');
    if (old) old.remove();

    var objectUrl = URL.createObjectURL(file);
    var overlay = document.createElement('div');
    overlay.id = 'dmImagePreview';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:700000;background:rgba(0,0,0,0.7);display:flex;align-items:center;justify-content:center;padding:20px;';
    overlay.innerHTML =
        '<div style="background:var(--card-bg,#1a1a2e);border-radius:16px;padding:16px;max-width:360px;width:100%;box-shadow:0 8px 32px rgba(0,0,0,0.5);">' +
            '<div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:10px;font-weight:600;">Send this image?</div>' +
            '<img src="' + objectUrl + '" style="max-width:100%;max-height:260px;border-radius:10px;display:block;margin:0 auto 14px;">' +
            '<div style="display:flex;gap:10px;justify-content:flex-end;">' +
                '<button type="button" id="dmImageCancelBtn" style="padding:8px 18px;border-radius:10px;border:1px solid var(--border);background:transparent;color:var(--text);font-family:inherit;font-size:0.85rem;cursor:pointer;">Cancel</button>' +
                '<button id="dmImageConfirmBtn" style="padding:8px 18px;border-radius:10px;border:none;background:var(--accent);color:#fff;font-family:inherit;font-size:0.85rem;font-weight:700;cursor:pointer;">Send</button>' +
            '</div>' +
        '</div>';

    document.body.appendChild(overlay);

    document.getElementById('dmImageCancelBtn').addEventListener('click', function() {
        overlay.remove();
        URL.revokeObjectURL(objectUrl);
    });
    document.getElementById('dmImageConfirmBtn').addEventListener('click', function() {
        overlay.remove();
        URL.revokeObjectURL(objectUrl);
        var fakeInput = { files: [file], value: '' };
        handleDMImage(fakeInput, convoId, recipientUid, recipientName);
    });

    // Tap outside to cancel
    overlay.addEventListener('click', function(e) {
        if (e.target === overlay) { overlay.remove(); URL.revokeObjectURL(objectUrl); }
    });
};

// ---- DM Image Send ----
window.handleDMImage = function(input, convoId, recipientUid, recipientName) {
    if (!input || !input.files || !input.files[0]) return;
    var file = input.files[0];
    try { input.value = ''; } catch(e) {} // Reset so same file can be re-selected (may throw on synthetic objects)

    // Validate
    if (!file.type.startsWith('image/')) {
        if (typeof showToast === 'function') showToast('Only images are allowed');
        return;
    }
    if (file.size > 5 * 1024 * 1024) {
        if (typeof showToast === 'function') showToast('Image too large (max 5MB)');
        return;
    }

    if (!auth || !auth.currentUser) {
        if (typeof showToast === 'function') showToast('Sign in to send images');
        return;
    }

    var storage = null;
    try { storage = firebase.storage(); } catch(e) {}
    if (!storage) {
        if (typeof showToast === 'function') showToast('Image upload unavailable');
        return;
    }

    if (typeof showToast === 'function') showToast('📷 Uploading image…');

    var uid = auth.currentUser.uid;
    var myName = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : 'Bitcoiner';
    var ext = file.type.indexOf('png') > -1 ? 'png' : file.type.indexOf('gif') > -1 ? 'gif' : file.type.indexOf('webp') > -1 ? 'webp' : 'jpg';
    var fileName = Date.now() + '_' + Math.random().toString(36).substr(2, 6) + '.' + ext;
    var ref = storage.ref('dm-images/' + uid + '/' + fileName);

    // Optimistic UI — show loading placeholder
    var container = document.getElementById('dmMessages');
    if (container) {
        var placeholder = container.querySelector('div[style*="text-align:center"]');
        if (placeholder && container.children.length === 1) container.innerHTML = '';
        var nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        container.innerHTML += '<div data-dm-img-uploading style="display:flex;justify-content:flex-end;margin-bottom:6px;">' +
            '<div style="max-width:85%;padding:10px 14px;border-radius:14px 14px 4px 14px;background:var(--accent);color:#fff;font-size:0.85rem;text-align:center;">' +
                '<div style="font-size:1.5rem;margin-bottom:4px;">📷</div>' +
                '<div style="font-size:0.75rem;opacity:0.7;">Uploading…</div>' +
            '</div></div>';
        container.scrollTop = container.scrollHeight;
    }

    ref.put(file, { contentType: file.type })
        .then(function(snap) { return snap.ref.getDownloadURL(); })
        .then(function(url) {
            // Remove optimistic placeholder
            var uploading = container && container.querySelector('[data-dm-img-uploading]');
            if (uploading) uploading.remove();

            var convoRef = db.collection('dm_conversations').doc(convoId);
            var msgData = {
                senderUid: uid,
                senderName: myName,
                text: '',
                imageUrl: url,
                createdAt: firebase.firestore.FieldValue.serverTimestamp()
            };

            var convoUpdateData = {
                lastMessage: '📷 Image',
                lastMessageTime: firebase.firestore.FieldValue.serverTimestamp(),
                lastSenderUid: uid
            };
            convoUpdateData['unread_' + recipientUid] = firebase.firestore.FieldValue.increment(1);

            // Notify recipient
            if (typeof sendNotification === 'function') {
                sendNotification(recipientUid, 'dm', '📷 Image from @' + myName, 'dm', convoId);
            }

            return convoRef.update(convoUpdateData).catch(function(err) {
                if (err.code === 'not-found' || err.message.indexOf('NOT_FOUND') !== -1) {
                    var createData = {
                        participants: [uid, recipientUid],
                        lastMessage: '📷 Image',
                        lastMessageTime: firebase.firestore.FieldValue.serverTimestamp(),
                        lastSenderUid: uid
                    };
                    createData.participantNames = {};
                    createData.participantNames[uid] = myName;
                    createData.participantNames[recipientUid] = recipientName;
                    createData['unread_' + recipientUid] = firebase.firestore.FieldValue.increment(1);
                    return convoRef.set(createData);
                }
                throw err;
            }).then(function() {
                return convoRef.collection('messages').add(msgData);
            }).then(function() {
                if (typeof showToast === 'function') showToast('📷 Image sent!');
                if (container && document.getElementById('dmMessages')) {
                    loadDMMessages(convoId, uid, recipientUid, recipientName);
                }
            });
        })
        .catch(function(e) {
            console.error('[DM Image] Upload failed:', e);
            if (typeof showToast === 'function') showToast('Failed to send image: ' + (e.message || 'upload error'));
            var uploading = container && container.querySelector('[data-dm-img-uploading]');
            if (uploading) uploading.remove();
        });
};

// ---- DM GIF Picker ----
window.showDMGifPicker = function(convoId, recipientUid, recipientName) {
    var old = document.getElementById('dmGifPicker');
    if (old) { old.remove(); return; }

    var picker = document.createElement('div');
    picker.id = 'dmGifPicker';
    picker.style.cssText = 'position:fixed;bottom:var(--above-fab, 80px);left:50%;transform:translateX(-50%);z-index:600000;background:var(--card-bg,#1a1a2e);border:1px solid var(--border);border-radius:16px;padding:12px;width:90%;max-width:360px;max-height:350px;display:flex;flex-direction:column;box-shadow:0 8px 32px rgba(0,0,0,0.5);';

    // Store convo info for the send function
    window._dmGifConvo = { convoId: convoId, recipientUid: recipientUid, recipientName: recipientName };

    picker.innerHTML =
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">' +
            '<input type="text" id="dmGifSearchInput" placeholder="Search GIFs..." style="flex:1;padding:8px 12px;background:var(--input-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.85rem;font-family:inherit;outline:none;" oninput="searchDMGifs(this.value)">' +
            '<button onclick="document.getElementById(\'dmGifPicker\').remove()" style="background:none;border:none;color:var(--text-faint);font-size:1.2rem;cursor:pointer;">✕</button>' +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">' +
            '<button onclick="searchDMGifs(\'bitcoin\')" style="padding:4px 10px;border-radius:8px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.2);color:var(--accent);font-size:0.7rem;cursor:pointer;font-family:inherit;">₿ Bitcoin</button>' +
            '<button onclick="searchDMGifs(\'lightning\')" style="padding:4px 10px;border-radius:8px;background:rgba(99,102,241,0.1);border:1px solid rgba(99,102,241,0.2);color:#6366f1;font-size:0.7rem;cursor:pointer;font-family:inherit;">⚡ Lightning</button>' +
            '<button onclick="searchDMGifs(\'celebration\')" style="padding:4px 10px;border-radius:8px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.2);color:#22c55e;font-size:0.7rem;cursor:pointer;font-family:inherit;">🎉 Celebrate</button>' +
            '<button onclick="searchDMGifs(\'funny\')" style="padding:4px 10px;border-radius:8px;background:rgba(234,179,8,0.1);border:1px solid rgba(234,179,8,0.2);color:#eab308;font-size:0.7rem;cursor:pointer;font-family:inherit;">😂 Funny</button>' +
        '</div>' +
        '<div id="dmGifResults" style="flex:1;overflow-y:auto;display:grid;grid-template-columns:repeat(2,1fr);gap:6px;min-height:100px;">' +
            '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Type to search or tap a category</div>' +
        '</div>' +
        '<div style="margin-top:6px;display:flex;gap:6px;">' +
            '<input type="text" id="dmGifUrlInput" placeholder="Or paste GIF/image URL..." style="flex:1;padding:6px 10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.75rem;font-family:inherit;outline:none;">' +
            '<button onclick="sendDMGifUrl()" style="padding:6px 12px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">Send</button>' +
        '</div>';

    document.body.appendChild(picker);
    document.getElementById('dmGifSearchInput').focus();
};

var _dmGifSearchTimer = null;
window.searchDMGifs = function(query) {
    if (_dmGifSearchTimer) clearTimeout(_dmGifSearchTimer);
    var el = document.getElementById('dmGifResults');
    if (!el) return;
    if (!query || query.length < 2) {
        el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Type to search</div>';
        return;
    }
    var input = document.getElementById('dmGifSearchInput');
    if (input && input.value !== query) input.value = query;
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Searching...</div>';

    _dmGifSearchTimer = setTimeout(function() {
        // Proxy via Firebase callable
        if (typeof firebase === 'undefined' || !firebase.functions) {
            el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">GIF search unavailable</div>';
            return;
        }
        firebase.functions().httpsCallable('searchGifs')({ query: query, limit: 20 })
            .then(function(result) {
                var results = result.data && result.data.results || [];
                if (results.length === 0) {
                    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">No GIFs found</div>';
                    return;
                }
                var html = '';
                for (var i = 0; i < results.length; i++) {
                    var url = results[i].thumb;
                    var fullUrl = results[i].full || url;
                    if (!url) continue;
                    html += '<img src="' + url + '" onclick="sendDMGif(\'' + fullUrl.replace(/[\\'"]/g, '') + '\')" style="width:100%;border-radius:8px;cursor:pointer;object-fit:cover;height:100px;transition:0.15s;" loading="lazy" onmouseover="this.style.transform=\'scale(1.05)\'" onmouseout="this.style.transform=\'scale(1)\'">';
                }
                el.innerHTML = html || '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">No GIFs found</div>';
            })
            .catch(function() {
                el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Search failed</div>';
            });
    }, 400);

};

window.sendDMGifUrl = function() {
    var inp = document.getElementById('dmGifUrlInput');
    if (!inp || !inp.value.trim()) return;
    sendDMGif(inp.value.trim());
};

window.sendDMGif = function(gifUrl) {
    if (!gifUrl) return;
    var convo = window._dmGifConvo;
    if (!convo) { if (typeof showToast === 'function') showToast('Error: no conversation context'); return; }

    // Close picker
    var picker = document.getElementById('dmGifPicker');
    if (picker) picker.remove();

    if (!auth || !auth.currentUser) {
        if (typeof showToast === 'function') showToast('Sign in to send GIFs');
        return;
    }

    var uid = auth.currentUser.uid;
    var myName = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : 'Bitcoiner';
    var convoId = convo.convoId;
    var recipientUid = convo.recipientUid;
    var recipientName = convo.recipientName;

    // Optimistic UI
    var container = document.getElementById('dmMessages');
    if (container) {
        var nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        container.innerHTML += '<div data-optimistic style="display:flex;justify-content:flex-end;margin-bottom:6px;">' +
            '<div style="max-width:85%;padding:10px 14px;border-radius:14px 14px 4px 14px;background:var(--accent);color:#fff;">' +
                '<img data-dm-img="1" src="' + escapeHtml(sanitizeUrl(gifUrl)) + '" style="' + DM_IMG_BOX + '" loading="lazy">' +
                '<div style="font-size:0.6rem;color:rgba(255,255,255,0.6);margin-top:4px;text-align:right;">' + nowStr + '</div>' +
            '</div></div>';
        container.scrollTop = container.scrollHeight;
    }

    var convoRef = db.collection('dm_conversations').doc(convoId);
    var msgData = {
        senderUid: uid,
        senderName: myName,
        text: '',
        imageUrl: gifUrl,
        isGif: true,
        createdAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    var convoUpdateData = {
        lastMessage: 'GIF',
        lastMessageTime: firebase.firestore.FieldValue.serverTimestamp(),
        lastSenderUid: uid
    };
    convoUpdateData['unread_' + recipientUid] = firebase.firestore.FieldValue.increment(1);

    if (typeof sendNotification === 'function') {
        sendNotification(recipientUid, 'dm', 'GIF from @' + myName, 'dm', convoId);
    }

    convoRef.update(convoUpdateData).catch(function(err) {
        if (err.code === 'not-found' || err.message.indexOf('NOT_FOUND') !== -1) {
            var createData = {
                participants: [uid, recipientUid],
                lastMessage: 'GIF',
                lastMessageTime: firebase.firestore.FieldValue.serverTimestamp(),
                lastSenderUid: uid
            };
            createData.participantNames = {};
            createData.participantNames[uid] = myName;
            createData.participantNames[recipientUid] = recipientName;
            createData['unread_' + recipientUid] = firebase.firestore.FieldValue.increment(1);
            return convoRef.set(createData);
        }
        throw err;
    }).then(function() {
        return convoRef.collection('messages').add(msgData);
    }).then(function() {
        if (container && document.getElementById('dmMessages')) {
            loadDMMessages(convoId, uid, recipientUid, recipientName);
        }
    }).catch(function(e) {
        console.error('[DM GIF] Send failed:', e);
        if (typeof showToast === 'function') showToast('Failed to send GIF');
    });
};

window.sendDM = function(convoId, recipientUid, recipientName) {
    var inp = document.getElementById('dmInput');
    if (!inp) return;
    var text = sanitizeMessage(inp.value);
    if (!text) return;
    if (text.length > MSG_CONFIG.maxMsgLength) {
        if (typeof showToast === 'function') showToast('Message too long (max ' + MSG_CONFIG.maxMsgLength + ' chars)');
        return;
    }

    // Duplicate message detection (rapid-fire same message)
    if (_isDuplicateMessage(text)) {
        if (typeof showToast === 'function') showToast('⏳ Message already sent');
        return;
    }

    // Block check
    if (isUserBlocked(recipientUid)) {
        if (typeof showToast === 'function') showToast('🚫 You have blocked this user');
        return;
    }

    // Blocked content check
    if (containsBlockedContent(text)) {
        if (typeof showToast === 'function') showToast('⛔ Message contains prohibited content');
        return;
    }

    // PII detection — warn about personal info sharing/requesting
    if (containsPII(text)) {
        var piiOk = confirm('⚠️ This message appears to contain or request personal information (phone numbers, addresses, emails, etc.).\n\nSharing personal info with strangers is risky. Only share contact details for Lightning Mart transactions.\n\nSend anyway?');
        if (!piiOk) return;
    }

    // [AUDIT FIX] Scam detection — require confirmation before sending
    if (containsScamPattern(text)) {
        if (!confirm('⚠️ This message contains patterns commonly used in scams. Are you sure you want to send it?')) {
            return;
        }
    }

    // Suspicious link warning
    var linkCheck = containsSuspiciousLink(text);
    if (linkCheck) {
        if (typeof showToast === 'function') showToast('⚠️ Warning: Suspicious link detected. Be cautious with URLs.');
    }

    // Rate limit
    if (!checkRateLimit()) {
        if (typeof showToast === 'function') showToast('⏳ Slow down! Max ' + MSG_CONFIG.maxMsgsPerHour + ' messages per hour.');
        return;
    }

    var myUid = auth.currentUser.uid;
    var myName = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : 'Bitcoiner';

    inp.value = '';
    _msgSentTimestamps.push(Date.now());

    // Log this recipient for daily anti-blast tracking
    _logNewConvo(recipientUid);

    // Ensure conversation document exists
    var convoRef = db.collection('dm_conversations').doc(convoId);
    var msgData = {
        senderUid: myUid,
        senderName: myName,
        text: text,
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    };

    // Build conversation metadata (avoid computed property key issues)
    // For existing conversations, only update mutable fields (Firestore rules block participants/participantNames changes)
    var convoUpdateData = {
        lastMessage: text,
        lastMessageTime: firebase.firestore.FieldValue.serverTimestamp(),
        lastSenderUid: myUid,
    };
    convoUpdateData['unread_' + recipientUid] = firebase.firestore.FieldValue.increment(1);

    // Full data including participants — only used for new conversations
    var convoCreateData = {
        participants: [myUid, recipientUid],
        lastMessage: text,
        lastMessageTime: firebase.firestore.FieldValue.serverTimestamp(),
        lastSenderUid: myUid,
    };
    convoCreateData.participantNames = {};
    convoCreateData.participantNames[myUid] = myName;
    convoCreateData.participantNames[recipientUid] = recipientName;
    convoCreateData['unread_' + recipientUid] = firebase.firestore.FieldValue.increment(1);

    // Notify recipient of new DM
    if (typeof sendNotification === 'function') {
        sendNotification(recipientUid, 'dm', '💬 New message from @' + myName, 'dm', convoId);
    }

    // Optimistic UI — show the sent message immediately (before Firestore round-trip).
    // This is critical for NEW conversations where the onSnapshot listener errored
    // on permissions (conversation doc didn't exist yet), so no live update will come.
    var container = document.getElementById('dmMessages');
    if (container) {
        // Clear the "Start a conversation!" placeholder if present
        var placeholder = container.querySelector('div[style*="text-align:center"]');
        if (placeholder && container.children.length === 1) container.innerHTML = '';
        var nowStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        var dateStr = new Date().toLocaleDateString();
        // Date separator if needed
        var lastDateEl = container.querySelector('div[data-dm-date]:last-of-type');
        var lastDate = lastDateEl ? lastDateEl.getAttribute('data-dm-date') : '';
        if (dateStr !== lastDate) {
            container.innerHTML += '<div data-dm-date="' + dateStr + '" style="text-align:center;color:var(--text-faint);font-size:0.7rem;margin:12px 0 8px;">' + dateStr + '</div>';
        }
        container.innerHTML += '<div data-optimistic style="display:flex;justify-content:flex-end;margin-bottom:6px;">' +
            '<div style="max-width:85%;padding:10px 14px;border-radius:14px 14px 4px 14px;background:var(--accent);color:#fff;font-size:0.85rem;line-height:1.5;word-break:break-word;">' +
                linkifyText(escapeHtml(text)) +
                '<div style="font-size:0.6rem;color:rgba(255,255,255,0.6);margin-top:4px;text-align:right;">' + nowStr + '</div>' +
            '</div></div>';
        container.scrollTop = container.scrollHeight;
    }

    // Update conversation metadata + add message
    // Try update first (existing convo), fall back to create (new convo)
    convoRef.update(convoUpdateData).catch(function(updateErr) {
        // Document doesn't exist yet or permission denied (user not in participants yet) — create/overwrite with full participant data
        if (updateErr.code === 'not-found' || updateErr.code === 'permission-denied' || updateErr.message.indexOf('NOT_FOUND') !== -1 || updateErr.message.indexOf('No document to update') !== -1 || updateErr.message.indexOf('PERMISSION_DENIED') !== -1) {
            return convoRef.set(convoCreateData, { merge: true });
        }
        throw updateErr;
    }).then(function() {
        return convoRef.collection('messages').add(msgData);
    }).then(function() {
        // Only re-subscribe if the listener isn't already active (e.g. new conversation
        // where the initial onSnapshot errored on permissions before the doc existed).
        // For existing conversations the live onSnapshot picks up the new message automatically.
        // Re-subscribing on every send wipes the container and misses messages beyond the limit.
        if (container && document.getElementById('dmMessages') && !window._dmUnsubscribe) {
            loadDMMessages(convoId, myUid, recipientUid, recipientName);
        }
        var _dmc = parseInt(localStorage.getItem('btc_dms_sent') || '0'); localStorage.setItem('btc_dms_sent', String(_dmc + 1));
        if (typeof checkBadges === 'function') setTimeout(checkBadges, 500);
    }).catch(function(err) {
        console.error('DM send error:', err);
        if (typeof showToast === 'function') showToast('Failed to send: ' + (err.code || err.message || 'Unknown error'));
        // Remove optimistic message on failure
        var opt = container && container.querySelector('[data-optimistic]');
        if (opt) opt.remove();
    });
};

// Mark conversation as read
function markDMRead(convoId, myUid) {
    db.collection('dm_conversations').doc(convoId).update({
        ['unread_' + myUid]: 0,
    }).catch(function() {});
}


// ---- START DM (username search) ----
window.searchDMUsernames = function(query) {
    query = String(query || '').trim().replace(/^@+/, '');
    if (!query || query.length < 2 || typeof db === 'undefined') {
        return Promise.resolve([]);
    }
    var myUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : '';
    var variants = [query];
    var low = query.toLowerCase();
    var cap = query.charAt(0).toUpperCase() + query.slice(1).toLowerCase();
    if (low !== query) variants.push(low);
    if (cap !== query && cap !== low) variants.push(cap);
    var seen = {};
    var users = [];
    function addSnap(snap) {
        if (!snap || typeof snap.forEach !== 'function') return;
        snap.forEach(function(doc) {
            if (!doc || !doc.id || seen[doc.id] || doc.id === myUid) return;
            var d = doc.data() ? doc.data() : {};
            var name = d.username || d.displayName || '';
            if (!name) return;
            seen[doc.id] = true;
            users.push({ uid: doc.id, username: name, points: d.points || 0 });
        });
    }
    var searches = variants.map(function(v) {
        return db.collection('public_profiles')
            .where('username', '>=', v)
            .where('username', '<=', v + '\uf8ff')
            .limit(8)
            .get()
            .then(addSnap)
            .catch(function() {});
    });
    return Promise.all(searches).then(function() {
        users.sort(function(a, b) { return (b.points || 0) - (a.points || 0); });
        return users.slice(0, 8);
    });
};

window._openInboxDM = function(el) {
    if (!el) return;
    var uid = el.getAttribute('data-uid') || '';
    var name = el.getAttribute('data-name') || 'User';
    var inbox = document.getElementById('dmInbox');
    if (inbox) inbox.remove();
    if (typeof openDM === 'function') openDM(uid, name);
};

window._inboxRowHtml = function(c, myUid) {
    var otherUid = (c.participants || []).find(function(p) { return p !== myUid; }) || '';
    var otherName = c.participantNames ? (c.participantNames[otherUid] || 'User') : 'User';
    var unread = c['unread_' + myUid] || 0;
    var lastMsg = c.lastMessage || '';
    if (lastMsg.length > 50) lastMsg = lastMsg.substring(0, 50) + '...';
    var lastTime = c.lastMessageTime ? (typeof timeAgo === 'function' ? timeAgo(c.lastMessageTime) : '') : '';
    var isFromMe = c.lastSenderUid === myUid;
    var isBuddy = c.isBuddyMatch === true;
    var buddyStar = isBuddy ? '<span title="Buddy conversation" style="cursor:help;font-size:0.75rem;color:#22c55e;margin-left:4px;">⭐</span>' : '';
    var safeUid = (typeof escapeHtml === 'function' ? escapeHtml(otherUid) : otherUid);
    var safeName = (typeof escapeHtml === 'function' ? escapeHtml(otherName) : otherName);
    return '<div data-uid="' + safeUid + '" data-name="' + safeName + '" onclick="_openInboxDM(this)" style="display:flex;align-items:center;gap:12px;padding:12px;border-radius:12px;cursor:pointer;transition:0.2s;border:1px solid ' + (unread > 0 ? 'var(--accent)' : isBuddy ? 'rgba(34,197,94,0.2)' : 'transparent') + ';background:' + (unread > 0 ? 'var(--accent-bg,rgba(247,147,26,0.05))' : isBuddy ? 'rgba(34,197,94,0.03)' : 'none') + ';">' +
        '<div style="width:42px;height:42px;border-radius:50%;background:' + (isBuddy ? 'rgba(34,197,94,0.1)' : 'var(--card-bg)') + ';border:1px solid ' + (isBuddy ? 'rgba(34,197,94,0.3)' : 'var(--border)') + ';display:flex;align-items:center;justify-content:center;font-size:1.2rem;flex-shrink:0;">' + (isBuddy ? '🦌' : (otherName.charAt(0).toUpperCase() || '?')) + '</div>' +
        '<div style="flex:1;min-width:0;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;">' +
                '<div style="font-weight:' + (unread > 0 ? '800' : '600') + ';color:var(--heading);font-size:0.9rem;">' + safeName + buddyStar + '</div>' +
                '<div style="font-size:0.65rem;color:var(--text-faint);flex-shrink:0;">' + lastTime + '</div>' +
            '</div>' +
            '<div style="font-size:0.8rem;color:' + (unread > 0 ? 'var(--text)' : 'var(--text-muted)') + ';font-weight:' + (unread > 0 ? '600' : '400') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (isFromMe ? 'You: ' : '') + (typeof escapeHtml === 'function' ? escapeHtml(lastMsg) : lastMsg) + '</div>' +
        '</div>' +
        (unread > 0 ? '<div style="background:var(--accent);color:#fff;font-size:0.65rem;font-weight:800;padding:2px 7px;border-radius:10px;flex-shrink:0;">' + unread + '</div>' : '') +
    '</div>';
};

window._inboxEmptyHtml = function() {
    return '<div style="text-align:center;padding:40px 20px;">' +
        '<div style="font-size:2rem;margin-bottom:8px;">📬</div>' +
        '<div style="color:var(--text-muted);font-size:0.85rem;">No messages yet</div>' +
        '<div style="color:var(--text-faint);font-size:0.75rem;margin-top:4px;">Use Start DM to message someone by username.</div></div>';
};

window._loadInboxConversations = function(listEl) {
    if (!listEl) return;
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous || typeof db === 'undefined') {
        listEl.innerHTML = '<div style="text-align:center;padding:40px 20px;color:var(--text-muted);font-size:0.85rem;">Sign in to see messages</div>';
        return;
    }
    var myUid = auth.currentUser.uid;
    listEl.innerHTML = '<div style="text-align:center;color:var(--text-faint);padding:20px;">Loading...</div>';
    function fill(snap) {
        var el = listEl.id ? document.getElementById(listEl.id) : listEl;
        if (!el) return;
        if (!snap || snap.empty) { el.innerHTML = _inboxEmptyHtml(); return; }
        var rows = [];
        snap.forEach(function(doc) { rows.push(_inboxRowHtml(doc.data() || {}, myUid)); });
        el.innerHTML = rows.join('');
    }
    db.collection('dm_conversations')
        .where('participants', 'array-contains', myUid)
        .orderBy('lastMessageTime', 'desc')
        .limit(30)
        .get()
        .then(fill)
        .catch(function(err) {
            if (err && err.code === 'failed-precondition') {
                db.collection('dm_conversations')
                    .where('participants', 'array-contains', myUid)
                    .limit(30)
                    .get()
                    .then(function(snap2) {
                        var el = listEl.id ? document.getElementById(listEl.id) : listEl;
                        if (!el) return;
                        if (!snap2 || snap2.empty) { el.innerHTML = _inboxEmptyHtml(); return; }
                        var convos = [];
                        snap2.forEach(function(doc) { convos.push(doc.data() || {}); });
                        convos.sort(function(a, b) { return (b.lastMessageTime || 0) - (a.lastMessageTime || 0); });
                        el.innerHTML = convos.map(function(c) { return _inboxRowHtml(c, myUid); }).join('');
                    })
                    .catch(function() {
                        var el = listEl.id ? document.getElementById(listEl.id) : listEl;
                        if (el) el.innerHTML = _inboxEmptyHtml();
                    });
                return;
            }
            var el = listEl.id ? document.getElementById(listEl.id) : listEl;
            if (el) el.innerHTML = _inboxEmptyHtml();
        });
};

// DMs tab in the chat hub renders the inbox inside the tab. It used to open the
// popup and leave the tab empty. On a fresh /#dms load the route can run before
// auth restores the session, so wait for the first signed-in auth state.
window._renderInboxInto = function(container) {
    if (!container) return;
    function signedIn() { return !!(auth && auth.currentUser && !auth.currentUser.isAnonymous); }
    function paint() {
        if (!container.isConnected) return;
        container.innerHTML =
            '<div id="dmInboxShell" style="display:flex;flex-direction:column;height:100%;min-height:0;">' +
                '<div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0;">' +
                    '<div style="font-size:1.05rem;font-weight:800;color:var(--heading);">📬 Messages</div>' +
                    '<button type="button" id="dmStartBtn" onclick="showStartDM({mount:document.getElementById(\'dmInboxList\'),onBack:_showInboxList})" style="padding:8px 12px;background:var(--accent);border:none;border-radius:10px;color:#fff;font-size:0.78rem;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;">Start DM</button>' +
                '</div>' +
                '<div id="dmInboxList" style="flex:1;overflow-y:auto;padding:8px;-webkit-overflow-scrolling:touch;"></div>' +
            '</div>';
        _loadInboxConversations(document.getElementById('dmInboxList'));
    }
    function signInPrompt() {
        if (!container.isConnected) return;
        container.innerHTML = '<div style="text-align:center;padding:40px 20px;"><div style="font-size:2rem;margin-bottom:8px;">📬</div>' +
            '<div onclick="if(typeof showUsernamePrompt===\'function\')showUsernamePrompt()" style="color:var(--accent);font-size:0.85rem;font-weight:700;cursor:pointer;">🔐 Sign in to see messages</div></div>';
    }
    if (signedIn()) { paint(); return; }
    container.innerHTML = '<div style="text-align:center;color:var(--text-faint);padding:20px;">Loading...</div>';
    if (!auth || typeof auth.onAuthStateChanged !== 'function') { signInPrompt(); return; }
    var unsub = null;
    unsub = auth.onAuthStateChanged(function(user) {
        if (!container.isConnected) { if (unsub) unsub(); return; }
        if (user && !user.isAnonymous) { if (unsub) unsub(); paint(); return; }
        signInPrompt();
    });
};

window._showInboxList = function() {
    var tab = document.getElementById('dmTabContainer');
    var overlay = document.getElementById('overlayDMsBody');
    var inboxList = document.getElementById('dmInboxList');
    var startMount = document.getElementById('dmStartMount');
    if (overlay && startMount && overlay.contains(startMount) && typeof window._switchOverlayTab === 'function') {
        window._switchOverlayTab('dms');
        return;
    }
    if (tab) {
        _renderInboxInto(tab);
        return;
    }
    if (inboxList) {
        _loadInboxConversations(inboxList);
        return;
    }
    if (typeof showInbox === 'function') showInbox();
};

window.backToDMList = function() {
    if (typeof closeDM === 'function') closeDM();
    if (typeof showInbox === 'function') showInbox();
};

window._pickStartDMUser = function(uid, name) {
    if (!uid) return;
    if (typeof openDM === 'function') openDM(uid, name || 'User');
};

window.showStartDM = function(opts) {
    opts = opts || {};
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showToast === 'function') showToast('🔒 Sign in to send messages');
        if (typeof showUsernamePrompt === 'function') showUsernamePrompt();
        return;
    }
    var mount = opts.mount || document.getElementById('dmInboxList') || document.getElementById('dmTabContainer') || document.getElementById('overlayDMsBody');
    if (!mount) {
        if (typeof showInbox === 'function') showInbox();
        setTimeout(function() {
            showStartDM({ mount: document.getElementById('dmInboxList') || document.getElementById('dmTabContainer') });
        }, 0);
        return;
    }
    var onBack = typeof opts.onBack === 'function' ? opts.onBack : _showInboxList;
    mount.innerHTML =
        '<div id="dmStartMount" style="display:flex;flex-direction:column;height:100%;min-height:0;">' +
            '<div style="padding:10px 12px;display:flex;align-items:center;gap:8px;flex-shrink:0;">' +
                '<button type="button" id="dmStartBackBtn" style="background:none;border:1px solid var(--border);color:var(--text);width:36px;height:36px;border-radius:8px;cursor:pointer;font-size:1rem;font-family:inherit;" title="Back to messages">←</button>' +
                '<div style="font-weight:800;color:var(--heading);font-size:0.95rem;">Start DM</div>' +
            '</div>' +
            '<div style="padding:0 12px 8px;flex-shrink:0;">' +
                '<input type="text" id="dmStartSearch" placeholder="Search by username" autocomplete="off" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid var(--border);border-radius:10px;background:var(--card-bg);color:var(--text);font-size:0.9rem;font-family:inherit;">' +
            '</div>' +
            '<div id="dmStartResults" style="flex:1;overflow-y:auto;padding:0 8px 8px;-webkit-overflow-scrolling:touch;">' +
                '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Type at least 2 letters to search.</div>' +
            '</div>' +
        '</div>';
    var backBtn = document.getElementById('dmStartBackBtn');
    if (backBtn) backBtn.onclick = function(e) { if (e) e.preventDefault(); onBack(); };
    var input = document.getElementById('dmStartSearch');
    var results = document.getElementById('dmStartResults');
    var timer = null;
    function renderRows(users, q) {
        if (!results) return;
        if (!users.length) {
            results.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-muted);font-size:0.85rem;">No users found' + (q ? ' for "' + (typeof escapeHtml === 'function' ? escapeHtml(q) : q) + '"' : '') + '</div>';
            return;
        }
        results.innerHTML = users.map(function(u) {
            var safeUid = (typeof escapeHtml === 'function' ? escapeHtml(u.uid) : u.uid);
            var safeName = (typeof escapeHtml === 'function' ? escapeHtml(u.username) : u.username);
            return '<div data-uid="' + safeUid + '" data-name="' + safeName + '" onclick="_pickStartDMUser(this.getAttribute(\'data-uid\'), this.getAttribute(\'data-name\'))" style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;cursor:pointer;border:1px solid transparent;">' +
                '<div style="width:36px;height:36px;border-radius:50%;background:var(--card-bg);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:0.95rem;flex-shrink:0;">' + (safeName.charAt(0).toUpperCase() || '?') + '</div>' +
                '<div style="font-weight:700;color:var(--heading);font-size:0.88rem;">@' + safeName + '</div>' +
            '</div>';
        }).join('');
    }
    function runSearch() {
        var q = input ? input.value : '';
        if (!results) return;
        if (String(q || '').trim().replace(/^@+/, '').length < 2) {
            results.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Type at least 2 letters to search.</div>';
            return;
        }
        results.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Searching...</div>';
        searchDMUsernames(q).then(function(users) { renderRows(users || [], String(q || '').trim().replace(/^@+/, '')); });
    }
    if (input) {
        input.addEventListener('input', function() {
            if (timer) clearTimeout(timer);
            timer = setTimeout(runSearch, 200);
        });
        input.addEventListener('keydown', function(e) {
            if (e && e.key === 'Enter') { if (timer) clearTimeout(timer); runSearch(); }
        });
        setTimeout(function() { if (input) input.focus(); }, 0);
    }
};

// ---- INBOX ----
window.showInbox = function() {
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showToast === 'function') showToast('🔒 Sign in to send messages');
        if (typeof showUsernamePrompt === 'function') showUsernamePrompt();
        return;
    }

    var old = document.getElementById('dmInbox');
    if (old) old.remove();

    var wrap = document.createElement('div');
    wrap.id = 'dmInbox';
    wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:500000;display:flex;align-items:flex-end;justify-content:center;padding:0;';
    wrap.onclick = function(e) { if (e.target === wrap) wrap.remove(); };
    wrap.innerHTML = '<div id="dmInboxInner" style="background:var(--bg-side);border:1px solid var(--border);border-radius:20px 20px 0 0;max-width:500px;width:100%;height:70vh;max-height:500px;display:flex;flex-direction:column;overflow:hidden;position:relative;">' +
        '<button onclick="document.getElementById(\'dmInbox\').remove()" style="position:absolute;top:12px;right:12px;z-index:2;background:none;border:1px solid var(--border);color:var(--text-muted);width:32px;height:32px;border-radius:8px;cursor:pointer;font-size:1rem;display:flex;align-items:center;justify-content:center;">✕</button>' +
        '</div>';
    document.body.appendChild(wrap);
    var inner = document.getElementById('dmInboxInner');
    if (inner && typeof _renderInboxInto === 'function') _renderInboxInto(inner);
};

// ---- UNREAD COUNT BADGE ----
var _unreadCount = 0;
var _unreadTimer = null;

function checkUnreadCount() {
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous || !db) return;
    var myUid = auth.currentUser.uid;

    if (typeof document !== 'undefined' && document.hidden) return;
    db.collection('dm_conversations')
        .where('participants', 'array-contains', myUid)
        .orderBy('lastMessageTime', 'desc')
        .limit(50)
        .get()
        .then(function(snap) {
            var total = 0;
            snap.forEach(function(doc) {
                var c = doc.data();
                total += (c['unread_' + myUid] || 0);
            });
            _unreadCount = total;
            updateUnreadBadge();
        }).catch(function() {});
}

function updateUnreadBadge() {
    // Update inbox button badges
    var badges = document.querySelectorAll('.dm-unread-badge');
    badges.forEach(function(b) {
        if (_unreadCount > 0) {
            b.textContent = _unreadCount > 99 ? '99+' : _unreadCount;
            b.style.display = 'inline-flex';
        } else {
            b.style.display = 'none';
        }
    });

    // Update bottom nav badge
    var navBadge = document.getElementById('bnavMsgBadge');
    if (navBadge) {
        if (_unreadCount > 0) {
            navBadge.textContent = _unreadCount;
            navBadge.style.display = 'block';
        } else {
            navBadge.style.display = 'none';
        }
    }
}

function startUnreadPolling() {
    checkUnreadCount();
    if (_unreadTimer) clearInterval(_unreadTimer);
    _unreadTimer = setInterval(checkUnreadCount, MSG_CONFIG.unreadPollInterval);
}

// ---- INIT ----
window.initMessaging = function() {
    // Start presence tracking
    startPresenceTracking();
    // Restore blocked users list from Firestore
    restoreBlockedList();
    // Start unread polling (with delay to let auth settle)
    setTimeout(startUnreadPolling, 5000);
};

// Auto-init when auth is ready
if (typeof auth !== 'undefined' && auth && auth.currentUser) {
    initMessaging();
}
