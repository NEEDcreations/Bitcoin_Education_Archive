// =============================================
// 💬 Global Chat — Real-time chatroom for all users
// =============================================
!function() {
'use strict';

var CHAT_COLLECTION = 'global_chat';
var ANNOUNCEMENTS_COLLECTION = 'announcements';
var MAX_MSG_LENGTH = 300;
var RATE_LIMIT_MS = 3000; // 3 seconds between messages
var MAX_MSGS_DISPLAY = 100; // Fetch from Firestore
// Telegram forwarding is the server onCreate mirror. The client does not post.
var CHAT_INITIAL_SHOW = 20; // Render initially (reduced to save Firestore reads)
var CHAT_LOAD_MORE_COUNT = 20; // Per "load more" batch
var _chatUnsub = null;
var _annUnsub = null; // announcements live listener

// ---- Typing indicator ----
var _typingUnsub = null;
var _typingDebTimer = null;
var _myTypingUid = null; // uid of the local user, set when they start typing

function _gcSetTyping(isTyping) {
    if (typeof db === 'undefined') { console.warn('[TYPING] db not ready'); return; }
    var uid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
    if (!uid) { console.warn('[TYPING] no uid — not signed in'); return; }
    _myTypingUid = uid;
    var username = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : 'Someone';
    var ref = db.collection('global_chat_meta').doc('typing');
    if (isTyping) {
        // Simplest reliable write: set the whole map field for this uid using dot-notation key
        // This avoids serverTimestamp-in-nested-map bugs in SDK v8 compat mode
        var entry = {};
        entry[uid] = { username: username, at: Date.now() };
        ref.set(entry, { merge: true }).then(function() {
            console.log('[TYPING] wrote typing for', uid);
        }).catch(function(e) {
            console.warn('[TYPING] set failed:', e && e.code, e && e.message);
        });
    } else {
        var delData = {};
        delData[uid] = firebase.firestore.FieldValue.delete();
        ref.set(delData, { merge: true }).catch(function(e) {
            console.warn('[TYPING] clear failed:', e && e.code, e && e.message);
        });
    }
}

function _gcOnInputTyping() {
    var input = _gcActiveInput();
    if (!input || !input.value.trim()) { _gcSetTyping(false); return; }
    _gcSetTyping(true);
    // Auto-clear typing flag 5s after last keystroke
    clearTimeout(_typingDebTimer);
    _typingDebTimer = setTimeout(function() { _gcSetTyping(false); }, 5000);
}

function _gcClearTyping() {
    clearTimeout(_typingDebTimer);
    _gcSetTyping(false);
}

// Play a brief, soft typing notification tick (iOS-style) using Web Audio API.
// Only fires on 0→1 transition, with a 3s cooldown to avoid spam.
var _typingSoundLastPlayed = 0;
function _playTypingSound() {
    var now = Date.now();
    if (now - _typingSoundLastPlayed < 3000) return; // cooldown
    _typingSoundLastPlayed = now;
    try {
        var ctx = new (window.AudioContext || window.webkitAudioContext)();
        // Two short sine bursts — mimics the subtle iOS keyboard typing tick
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1050, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(900, ctx.currentTime + 0.06);
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.07);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.07);
        osc.onended = function() { ctx.close(); };
    } catch(e) { /* Web Audio not available */ }
}

function _gcSubscribeTyping() {
    if (typeof db === 'undefined') return;
    if (_typingUnsub) { _typingUnsub(); _typingUnsub = null; }
    var _prevTyperCount = 0;
    var ref = db.collection('global_chat_meta').doc('typing');
    _typingUnsub = ref.onSnapshot(function(snap) {
        var el = document.getElementById('gcTypingIndicator');
        if (!el) { console.warn('[TYPING:OBS] gcTypingIndicator not in DOM'); return; }
        if (!snap.exists) { _prevTyperCount = 0; el.textContent = ''; return; }
        var data = snap.data() || {};
        var myUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
        var suppressSelf = !!_typingDebTimer;
        var now = Date.now();
        var typers = [];
        Object.keys(data).forEach(function(uid) {
            if (uid === myUid && suppressSelf) return;
            var entry = data[uid];
            var atMs = entry.at && typeof entry.at.toMillis === 'function' ? entry.at.toMillis() : (typeof entry.at === 'number' ? entry.at : 0);
            if (atMs && (now - atMs) > 10000) return; // stale
            typers.push(entry.username || 'Someone');
        });
        // Play sound only on 0→1 transition (someone starts typing)
        if (typers.length > 0 && _prevTyperCount === 0) _playTypingSound();
        _prevTyperCount = typers.length;
        if (typers.length === 0) { el.textContent = ''; return; }
        var text;
        if (typers.length === 1) {
            text = typers[0] + ' is typing…';
        } else if (typers.length === 2) {
            text = typers[0] + ' & ' + typers[1] + ' are typing…';
        } else {
            var abbrev = typers.map(function(n) { return n.length > 10 ? n.substring(0, 8) + '…' : n; });
            text = abbrev[0] + ' + ' + (typers.length - 1) + ' others are typing…';
        }
        el.textContent = text;
    }, function() {});
}
var _lastSendTime = 0;

// ---- Reaction Tooltip (who reacted) ----
var _reactTipEl = null;
var _reactTipTimer = null;
// Show reaction tooltip from a button's data-uids attribute (safe, no inline JSON)
window._showReactTipFromBtn = function(btn) {
    var raw = btn.getAttribute('data-uids');
    if (!raw) return;
    var uids;
    try { uids = JSON.parse(raw); } catch(e) { return; }
    window._showReactTipForUids(btn, uids);
};
window._showReactTipForUids = function(btn, uids) {
    clearTimeout(_reactTipTimer);
    if (!uids || !uids.length) return;
    uids = uids.filter(function(uid) { return uid && uid !== 'deleted'; });
    if (!uids.length) return;
    var myUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
    var names = uids.slice(0, 12).map(function(uid) {
        if (uid === myUid) return 'You';
        return (typeof _chatUsers !== 'undefined' && _chatUsers[uid]) ? _chatUsers[uid] : uid.substring(0, 6) + '…';
    });
    if (uids.length > 12) names.push('+' + (uids.length - 12) + ' more');
    var label = names.join(', ');
    if (!_reactTipEl) {
        _reactTipEl = document.createElement('div');
        _reactTipEl.id = 'reactTooltip';
        _reactTipEl.style.cssText = 'position:fixed;z-index:600000;background:var(--bg-side,#1a1a2e);border:1px solid var(--border,#333);color:var(--text,#e5e5e5);font-size:0.72rem;padding:5px 10px;border-radius:8px;pointer-events:none;white-space:normal;max-width:220px;box-shadow:0 4px 16px rgba(0,0,0,0.5);line-height:1.4;text-align:center;';
        document.body.appendChild(_reactTipEl);
    }
    _reactTipEl.textContent = label;
    _reactTipEl.style.display = 'block';
    _reactTipEl.style.opacity = '1';
    var r = btn.getBoundingClientRect();
    var tipW = Math.min(220, window.innerWidth - 16);
    var left = Math.min(r.left + r.width / 2 - tipW / 2, window.innerWidth - tipW - 8);
    left = Math.max(left, 8);
    _reactTipEl.style.maxWidth = tipW + 'px';
    _reactTipEl.style.left = left + 'px';
    _reactTipEl.style.top = '-9999px'; // off-screen while measuring
    requestAnimationFrame(function() {
        if (!_reactTipEl) return;
        var th = _reactTipEl.offsetHeight;
        _reactTipEl.style.top = Math.max(4, r.top - th - 6) + 'px';
    });
};
window._hideReactTip = function() {
    _reactTipTimer = setTimeout(function() {
        if (_reactTipEl) _reactTipEl.style.display = 'none';
    }, 120);
};
// Long-press support for mobile (500ms hold on a react button shows tooltip for 2s)
var _reactLongPressTimer = null;
window._reactTouchStart = function(btn) {
    _reactLongPressTimer = setTimeout(function() {
        window._showReactTipFromBtn(btn);
        setTimeout(window._hideReactTip, 2000);
    }, 500);
};
window._reactTouchEnd = function() {
    clearTimeout(_reactLongPressTimer);
};
var _chatTab = 'global'; // 'global', 'announcements', or 'dms'
var _replyTo = null; // {_id, name, text} when replying
var _acType = null; // 'hash' or 'at' for autocomplete
var _acQuery = ''; // current autocomplete search
var _acStart = 0; // cursor position where trigger started
var _chatUsers = {}; // uid -> username cache from messages
if (typeof window !== 'undefined') window._chatUsers = _chatUsers;
var _acIndex = 0; // keyboard nav index
var REACT_EMOJIS_DEFAULT = ['👍','👎','❤️','😂','🔥','⚡','🤔','👀','🙌','🤙'];
var REACT_EMOJIS_EXPANDED = ['👍','👎','❤️','😂','🔥','⚡','🤔','👀','🙌','💯','🤙','🦌','🎉','😢','😡','🤣','💀','🙏','💪','🤯','😱','🥳','😎','🤡','💎','🚀','⛏️','🧡','₿','🫡','👑','🐋','❌','✅','⬆️','⬇️','🍿','☠️','🫂','🤝','💩','😅','😉'];
var _reactExpanded = false;
var IMG_REGEX = /https?:\/\/[^\s<]+\.(?:gif|png|jpg|jpeg|webp)(\?[^\s<]*)?/i;
// Allowlist for externally-supplied media URLs (pasted GIFs, images).
// Only Firebase Storage and the Tenor CDN (GIF search results) are permitted.
// This blocks trackers, lookalike domains, and large/arbitrary hosts.
var ALLOWED_MEDIA_HOSTS = /^https:\/\/(?:firebasestorage\.googleapis\.com|[^/]*\.firebasestorage\.app|media\.tenor\.com|c\.tenor\.com)\//i;
function isAllowedChatMediaUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (!url.match(/^https:\/\//i)) return false;
    return ALLOWED_MEDIA_HOSTS.test(url);
}
// Legacy regex kept for inline-image detection only (not security)
var GIF_HOSTS = /tenor\.com|giphy\.com|media\.giphy\.com|media[0-9]\.giphy\.com|imgur\.com|gfycat\.com/i;

// Known apps/pages for # autocomplete
var HASH_TARGETS = [
    {tag:'faq', label:'FAQ – Frequently Asked Questions'},
    {tag:'sats', label:'Sats & Wallet – earn, withdraw'},
    {tag:'quests', label:'Quest Hub – quizzes & trails'},
    {tag:'sf', label:'Satoshi\'s Favor – hashing game'},
    {tag:'scholar', label:'Scholar Certification'},
    {tag:'timechain-tv', label:'Timechain TV – Bitcoin streaming'},
    {tag:'proof-of-play', label:'Proof of Play – arcade games'},
    {tag:'forum', label:'PlebTalk Forum'},
    {tag:'marketplace', label:'Marketplace'},
    {tag:'bitcoin-beats', label:'Bitcoin Beats'},
    {tag:'irl-sync', label:'IRL Sync'},
    {tag:'dms', label:'Direct Messages'},
    {tag:'lightning', label:'Lightning wallet'},
    {tag:'nacho', label:'Ask Nacho'},
    {tag:'pvp', label:'PVP Trivia'},
    {tag:'settings', label:'Settings'}
];
// Add channels dynamically from CHANNELS if available
function getHashTargets() {
    var targets = HASH_TARGETS.slice();
    if (typeof window.bqHashTargets === 'function') {
        try {
            window.bqHashTargets().forEach(function (t) {
                if (t && t.tag && !targets.some(function (x) { return x.tag === t.tag; })) targets.push(t);
            });
        } catch (e) {}
    }
    if (typeof CHANNELS === 'object' && CHANNELS) {
        for (var k in CHANNELS) {
            if (CHANNELS[k] && CHANNELS[k].title) {
                // Strip emoji prefix for cleaner display
                var title = CHANNELS[k].title.replace(/^[\u{1F300}-\u{1FAD6}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{1F900}-\u{1F9FF}\u{200D}\u{20E3}\u{E0020}-\u{E007F}\u2764\u2705\u26A0\u2B50\u2934\u2935\u21A9\u21AA\u2194\u2195\u23F0\u23F3\u231A\u231B\u24C2\u25AA\u25AB\u25B6\u25C0\u25FB-\u25FE\u2611\u2622\u2623\u260E\u2615\u2660\u2663\u2665\u2666\u267B\u267F\u2693\u2696\u2697\u2699\u269B\u269C\u26A1\u26BD\u26BE\u26C4\u26C5\u26CE\u26CF\u26D1\u26D3\u26D4\u26E9\u26EA\u26F0-\u26F5\u26F7\u26F8\u26F9\u26FA\u2702\u2708\u2709\u270A-\u270F\u2712\u2714\u2716\u271D\u2721\u2728\u2733\u2734\u2744\u2747\u274C\u274E\u2753-\u2755\u2757\u2763]+\s*/u, '');
                targets.push({tag: k, label: title || k});
            }
        }
    }
    return targets;
}

// Profanity filter
var BAD_WORDS = [
    // Profanity
    'fuck','shit','bitch','dick','cock','pussy','cunt','ass','bastard','slut','whore','penis','vagina','anal','cum','jizz','dildo','tits','boob','nude','naked','milf','orgasm','molest','wank','twat','piss','skank','thot','stfu','gtfo','incel',
    // Sexual content
    'blowjob','handjob','fingering','masturbat','threesome','gangbang','fetish','bondage','bdsm','kinky','horny','aroused','erection','erectile','climax','ejaculat','deepthroat','rimjob','creampie','cuckold','dominatrix','escort','prostitut','hooker','stripper','camgirl','sexting','nudes','send nudes','dick pic','twerk',
    // Hate speech / racism
    'nigger','nigga','fag','faggot','retard','retarded','nazi','hitler','kkk','spic','wetback','chink','gook','kike','towelhead','raghead','beaner','cracker','honky','coon','darkie','zipperhead','gringo','jap','paki','wop','dago',
    // Violence / threats
    'kill yourself','kys','rape','pedo','suicide','terrorist','jihad','murder','genocide','lynch','ethnic cleansing','gas the','death to',
    // Self-harm
    'cut myself','cutting myself','slit my wrist','hang myself','end my life','want to die','wanna die','kill myself','self harm','self-harm','overdose on','jump off',
    // Hate phrases
    'white power','white supremacy','heil','sieg heil','race war','great replacement','final solution','go back to your country','build the wall','deport them','they will not replace',
    // Religious hate
    'islamophob','christophob','antisemit','anti semit','zionist pig','crusade against','infidel','kafir','heathen scum','god hates',
    // Political extremism
    'maga','trump','biden','democrat','republican','liberal','conservative','left wing','right wing','antifa','proud boys','qanon','wwg1wga','lets go brandon','fjb','fjb',
    // Discrimination phrases
    'all cops','acab','defund','illegal alien','anchor baby',
    // Adult content
    'onlyfans','xnxx','pornhub','xvideos','porn','hentai'
];

// Hate/political phrase detection (multi-word patterns checked separately)
var HATE_PHRASES = [
    // Hate
    'kill yourself','white power','white supremacy','sieg heil','race war','great replacement','final solution','go back to your country','build the wall','death to','gas the','ethnic cleansing','god hates','they will not replace','lets go brandon',
    // Threats
    'i will kill','i will hurt','i will find you','i know where you live','watch your back','you are dead','gonna beat','gonna hurt','gonna kill','come find you','track you down','dox you','swat you',
    // Self-harm
    'kill myself','cut myself','cutting myself','slit my wrist','hang myself','end my life','want to die','wanna die','self harm','overdose on','jump off a',
    // Sexual
    'send nudes','dick pic','show me your','want to fuck','wanna fuck','lets fuck','have sex with','suck my','sit on my','bend over','get on your knees','sexually','sexual favor'
];
function containsProfanity(text) {
    var lower = text.toLowerCase().replace(/[0-9@$!*_\-]/g, function(c) {
        return {'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s','!':'i','*':''}[c] || c;
    });
    // Check multi-word hate phrases first
    for (var p = 0; p < HATE_PHRASES.length; p++) {
        if (lower.includes(HATE_PHRASES[p])) return true;
    }
    // Check individual bad words
    var words = lower.split(/\s+/);
    for (var i = 0; i < BAD_WORDS.length; i++) {
        // Exact word match
        for (var w = 0; w < words.length; w++) {
            if (words[w] === BAD_WORDS[i]) return true;
        }
        // Embedded match for longer words (4+ chars)
        if (BAD_WORDS[i].length >= 4 && lower.includes(BAD_WORDS[i])) return true;
    }
    return false;
}

// Spam detection: repeated messages, all caps, link spam
function isSpammy(text) {
    if (text.length > 0 && text === text.toUpperCase() && text.length > 20) return true; // ALL CAPS
    if ((text.match(/https?:\/\//g) || []).length > 2) return true; // Too many links
    if (/(.)\1{6,}/.test(text)) return true; // Repeated characters (aaaaaaa)
    return false;
}

// Escape HTML
function esc(s) { return s ? s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;') : ''; }

// Delegated click actions for chat rows, DM list and the DJ bar.
var GC_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
function gcIdOk(v) { return typeof v === 'string' && GC_ID_RE.test(v); }
window._gcIdOk = gcIdOk;
// Account ids may also be nostr:<hex> or ln:<key>; message ids stay strict.
var GC_UID_RE = /^[A-Za-z0-9_:-]{1,128}$/;
function gcUidOk(v) { return typeof v === 'string' && GC_UID_RE.test(v); }
window._gcUidOk = gcUidOk;
var GC_UID_ACTIONS = { profile: true, dm: true };
var _gcMsgById = {};
var _gcDmNames = {};
function gcMsgFor(id) { return Object.prototype.hasOwnProperty.call(_gcMsgById, id) ? _gcMsgById[id] : null; }
var GC_ACTIONS = {
    profile: function(el, id) { if (typeof showUserProfile === 'function') showUserProfile(id); },
    react: function(el, id) {
        var e = el.getAttribute('data-emoji') || '';
        if (!e || e.length > 10 || /[<>"'\\&;(){}]/.test(e)) return;
        if (typeof toggleReaction === 'function') toggleReaction(id, e);
    },
    'react-pick': function(el, id) { if (typeof showReactPicker === 'function') showReactPicker(id, el); },
    edit: function(el, id) { var m = gcMsgFor(id); if (m && typeof editChatMsg === 'function') editChatMsg(id, m.text || ''); },
    pin: function(el, id) { if (typeof pinChatMessage === 'function') pinChatMessage(id); },
    del: function(el, id) { if (typeof deleteChatMsg === 'function') deleteChatMsg(id); },
    tip: function(el, id) {
        var m = gcMsgFor(id);
        if (!m || typeof m.uid !== 'string' || !gcUidOk(m.uid) || typeof showTipOverlay !== 'function') return;
        showTipOverlay({ recipientName: (typeof m.name === 'string' && m.name) ? m.name : 'Anon', recipientUid: m.uid, context: 'Global Chat tip', label: 'Tip Message' });
    },
    dm: function(el, id) {
        var name = Object.prototype.hasOwnProperty.call(_gcDmNames, id) ? _gcDmNames[id] : 'User';
        if (typeof toggleChatOverlay === 'function') toggleChatOverlay();
        setTimeout(function() { if (typeof openDM === 'function') openDM(id, name); }, 300);
    }
};
function gcOnAction(ev) {
    var t = ev.target;
    var el = t && t.closest ? t.closest('[data-gc-action]') : null;
    if (!el || !this.contains(el)) return;
    var act = el.getAttribute('data-gc-action') || '';
    var id = el.getAttribute('data-id') || '';
    if (!Object.prototype.hasOwnProperty.call(GC_ACTIONS, act)) return;
    if (!(Object.prototype.hasOwnProperty.call(GC_UID_ACTIONS, act) ? gcUidOk(id) : gcIdOk(id))) return;
    if (act === 'tip' || act === 'dm') ev.stopPropagation();
    GC_ACTIONS[act](el, id, ev);
}
function gcBindActions(container) {
    if (!container || container._gcActionsBound) return;
    container._gcActionsBound = true;
    container.addEventListener('click', gcOnAction);
}
window._gcBindActions = gcBindActions;

// Time format
function timeAgo(ts) {
    if (!ts) return '';
    var d = ts.toDate ? ts.toDate() : new Date(ts);
    var now = Date.now();
    var diff = Math.floor((now - d.getTime()) / 1000);
    if (diff < 60) return 'now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function bqChatFeature(id) {
    if (typeof window.bqModeAllows !== 'function') return true;
    return window.bqModeAllows(id);
}
function bqIsServerShoutout(m) {
    if (!m || bqChatFeature('chatShoutouts')) return false;
    if (m.topicChannel || m.topicPost) return false;
    var uid = m.uid || m.authorUid || '';
    var serverShaped = uid === 'nacho-bot' || m.isSystemPost === true || m.pvpShout === true;
    if (!serverShaped) return false;
    if (m.activityRef || m.activityKind || m.cycleId || m.pvpShout === true || m.isSystemPost === true) return true;
    var docId = String(m._id || m.id || '');
    if (/^(shoutout_|sf_live_|pvp_lobby_|pvp_result_|lobby_)/.test(docId)) return true;
    if (m.mentionUid && m.isNachoAuto === false) return true;
    // Block-found and epoch posts have no shoutout field.
    if (uid === 'nacho-bot') {
        var text = String(m.text || '');
        if (text.indexOf('⛏️ BLOCK FOUND!') === 0) return true;
        if (/^⛏️ EPOCH #\d+/.test(text)) return true;
    }
    return false;
}
function bqSkipAnnouncement(m) {
    if (!m) return false;
    if (m.postedByUid === 'badge-gg' && !bqChatFeature('ggPosts')) return true;
    return bqIsServerShoutout(m);
}

// ---- Render Chat Hub (tabbed: Global Chat | DMs) ----
window.renderChatHub = function(initialTab) {
    _chatTab = initialTab || 'global';

    var container = document.getElementById('forumContainer');
    if (!container) return;

    // Hide other views
    document.getElementById('home').classList.add('hidden');
    document.getElementById('hero').style.display = 'none';
    document.getElementById('msgs').style.display = 'none';
    container.style.display = 'block';

    var html = '<div style="max-width:600px;margin:0 auto;padding:0;height:calc(100dvh - 120px - env(safe-area-inset-top, 0px));height:calc(100vh - 120px - env(safe-area-inset-top, 0px));display:flex;flex-direction:column;">';

    // Tab bar — compact labels so all 4 tabs + Rules fit
    var _tA = function(t) { return t === _chatTab ? 'var(--accent)' : 'var(--text-muted)'; };
    var _tB = function(t) { return t === _chatTab ? 'var(--accent)' : 'transparent'; };
    html += '<div style="display:flex;border-bottom:1px solid var(--border);flex-shrink:0;background:var(--bg-side);">';
    html += '<button id="chatTabGlobal" onclick="switchChatTab(\'global\')" style="flex:1;padding:12px 0;background:none;border:none;border-bottom:2px solid ' + _tB('global') + ';color:' + _tA('global') + ';font-size:0.78rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;">🌍 Global</button>';
    if (bqChatFeature('ggPosts')) {
        html += '<button id="chatTabAnnouncements" onclick="switchChatTab(\'announcements\')" style="flex:1;padding:12px 0;background:none;border:none;border-bottom:2px solid ' + _tB('announcements') + ';color:' + _tA('announcements') + ';font-size:0.78rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;">🎉 GGs</button>';
    } else if (_chatTab === 'announcements') {
        _chatTab = 'global';
    }
    html += '<button id="chatTabDMs" onclick="switchChatTab(\'dms\')" style="flex:1;padding:12px 0;background:none;border:none;border-bottom:2px solid ' + _tB('dms') + ';color:' + _tA('dms') + ';font-size:0.78rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;">✉️ DMs</button>';
    html += '<button onclick="showChatRules()" style="padding:12px 8px;background:none;border:none;border-bottom:2px solid transparent;color:var(--text-faint);font-size:0.72rem;font-weight:700;cursor:pointer;font-family:inherit;transition:0.2s;white-space:nowrap;">📋 Rules</button>';
    html += '</div>';

    // Content area
    html += '<div id="chatContent" style="flex:1;overflow:hidden;display:flex;flex-direction:column;"></div>';
    html += '</div>';

    container.innerHTML = html;

    if (_chatTab === 'global') {
        renderGlobalChat();
    } else if (_chatTab === 'announcements') {
        // GGs opened directly used to fall through to the DMs tab.
        renderAnnouncementsTab();
    } else {
        renderDMsTab();
    }

    // Push history state
    history.pushState({ channel: 'chat' }, '', '#chat');

    // Update bottom nav
    if (typeof setFloatingElementsVisible === 'function') setFloatingElementsVisible(true);
};

window.switchChatTab = function(tab) {
    _chatTab = tab;

    // Update tab styles for all tabs
    ['Global', 'Announcements', 'DMs'].forEach(function(t) {
        var btn = document.getElementById('chatTab' + t);
        var key = t.toLowerCase();
        if (btn) {
            btn.style.borderBottomColor = tab === key ? 'var(--accent)' : 'transparent';
            btn.style.color = tab === key ? 'var(--accent)' : 'var(--text-muted)';
        }
    });

    // Unsubscribe from global chat listener when switching away
    if (tab !== 'global' && _chatUnsub) {
        _chatUnsub();
        _chatUnsub = null;
    }
    // Unsubscribe from announcements listener when switching away
    if (tab !== 'announcements' && _annUnsub) {
        _annUnsub();
        _annUnsub = null;
    }

    if (tab === 'global') {
        renderGlobalChat();
    } else if (tab === 'announcements') {
        renderAnnouncementsTab();
    } else {
        renderDMsTab();
    }
};

// ---- Global Chat ----
function _djBarPlaceholderHtml() {
    return '<div style="height:16px;width:55%;max-width:220px;border-radius:4px;background:rgba(99,102,241,0.15);margin-bottom:8px;"></div>' +
        '<div style="display:flex;gap:10px;align-items:center;margin-bottom:8px;">' +
            '<div style="width:40px;height:40px;border-radius:8px;background:rgba(99,102,241,0.2);flex-shrink:0;"></div>' +
            '<div style="flex:1;min-width:0;">' +
                '<div style="height:14px;width:70%;border-radius:4px;background:rgba(255,255,255,0.08);margin-bottom:6px;"></div>' +
                '<div style="height:10px;width:40%;border-radius:4px;background:rgba(255,255,255,0.06);"></div>' +
                '<div id="djNowPlayingTags" style="min-height:22px;"></div>' +
            '</div>' +
        '</div>' +
        '<div style="min-height:32px;"></div>';
}
function _djNowPlayingSlotHtml() {
    // Reserve the always-on DJ / Nacho Radio bar so #globalChatMessages does not
    // jump when showDJBar inserts it after the first paint (chat CLS 0.124).
    return '<div id="djNowPlaying" style="position:relative;z-index:5;background:#0a0a0f;border:1px solid rgba(99,102,241,0.3);border-radius:12px;padding:10px 14px;margin-bottom:8px;flex-shrink:0;min-height:180px;box-sizing:border-box;">' +
        _djBarPlaceholderHtml() +
        '</div>';
}

function renderGlobalChat() {
    var content = document.getElementById('chatContent');
    if (!content) return;

    var isSignedIn = typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous;
    var hasUsername = typeof currentUser !== 'undefined' && currentUser && currentUser.username;

    content.innerHTML =
        _djNowPlayingSlotHtml() +
        '<div id="globalChatMessages" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 16px;display:flex;flex-direction:column;gap:6px;min-height:0;">' +
            '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.75rem;">Loading chat...</div>' +
        '</div>' +
        '<div style="flex-shrink:0;padding:10px 16px;border-top:1px solid var(--border);background:var(--bg-side);">' +
            (hasUsername ?
                '<div id="chatReplyBanner" style="display:none;padding:6px 12px;background:rgba(99,102,241,0.1);border-left:3px solid #6366f1;border-radius:6px;margin-bottom:6px;font-size:0.75rem;color:var(--text-muted);position:relative;">Replying to <strong id="chatReplyName"></strong>: <span id="chatReplyPreview"></span><span onclick="cancelReply()" style="position:absolute;right:8px;top:4px;cursor:pointer;font-size:0.9rem;color:var(--text-faint);">✕</span></div>' +
                '<div style="position:relative;">' +
                    '<div id="chatAutocomplete" style="display:none;position:absolute;bottom:100%;left:0;right:0;max-height:180px;overflow-y:auto;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;margin-bottom:4px;box-shadow:0 -4px 16px rgba(0,0,0,0.3);z-index:10;"></div>' +
                    '<div style="display:flex;gap:6px;align-items:center;">' +
                        '<button id="gcSendBtn" onclick="sendGlobalChat()" aria-label="Send message" style="padding:10px 14px;background:var(--accent);color:#fff;border:none;border-radius:20px;font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;flex-shrink:0;touch-action:manipulation;">Send</button>' +
                        '<input type="text" id="globalChatInput" placeholder="Say something..." maxlength="' + MAX_MSG_LENGTH + '" style="flex:1;min-width:0;padding:12px 14px;background:var(--input-bg);border:1px solid var(--border);border-radius:20px;color:var(--text);font-size:16px;font-family:inherit;outline:none;box-sizing:border-box;" autocomplete="off">' +
                        '<button onclick="showEmojiPicker()" style="padding:6px;background:none;border:none;font-size:1.1rem;cursor:pointer;flex-shrink:0;color:var(--text-faint);touch-action:manipulation;" title="Emoji">😀</button>' +
                        '<button onclick="chatUploadImage()" style="padding:6px;background:none;border:none;font-size:1.1rem;cursor:pointer;flex-shrink:0;color:var(--text-faint);touch-action:manipulation;" title="Upload Image">📷</button>' +
                        '<button onclick="showGifPicker()" style="padding:6px;background:none;border:none;font-size:0.75rem;font-weight:700;cursor:pointer;flex-shrink:0;color:var(--text-faint);touch-action:manipulation;" title="Send GIF">GIF</button>' +
                    '</div>' +
                '</div>' +
                '<div style="text-align:right;font-size:0.6rem;color:var(--text-faint);margin-top:3px;"><span id="globalChatCharCount">0</span>/' + MAX_MSG_LENGTH + '</div>' +
                '<div id="gcTypingIndicator" style="font-size:0.72rem;color:var(--text-muted);font-style:italic;font-weight:600;min-height:1em;padding:2px 4px;"></div>'
            :
                '<div id="gcTypingIndicator" style="font-size:0.72rem;color:var(--text-muted);font-style:italic;font-weight:600;min-height:0;padding:2px 4px;"></div>' +
                '<div style="text-align:center;padding:8px;color:var(--text-muted);font-size:0.8rem;">' +
                    (isSignedIn ? 'Set a username in <a href="#" onclick="if(typeof showSettings===\'function\')showSettings();return false;" style="color:var(--accent);">Settings</a> to chat' :
                    '<button onclick="if(typeof showUsernamePrompt===\'function\')showUsernamePrompt()" style="padding:10px 20px;background:var(--accent);color:#fff;border:none;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit;font-size:0.85rem;">Sign up to join the chat</button>') +
                '</div>'
            ) +
        '</div>';

    // Input handling: character counter + autocomplete + paste
    var input = document.getElementById('globalChatInput');
    if (input) {
        input.addEventListener('paste', handlePaste);
        input.addEventListener('input', function() {
            var counter = document.getElementById('globalChatCharCount');
            if (counter) counter.textContent = this.value.length;
            handleAutocomplete(this);
            _gcOnInputTyping();
        });
        input.addEventListener('blur', function() {
            // Clear typing flag when user leaves the input
            setTimeout(_gcClearTyping, 500);
        });
        input.addEventListener('keydown', function(e) {
            var ac = document.getElementById('chatAutocomplete');
            if (ac && ac.style.display !== 'none') {
                var items = ac.querySelectorAll('.ac-item');
                if (e.key === 'ArrowDown') { e.preventDefault(); _acIndex = Math.min(_acIndex + 1, items.length - 1); highlightAC(items); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); _acIndex = Math.max(_acIndex - 1, 0); highlightAC(items); }
                else if (e.key === 'Enter' || e.key === 'Tab') {
                    if (items.length > 0) { e.preventDefault(); selectAC(items[_acIndex]); return; }
                }
                else if (e.key === 'Escape') { hideAC(); return; }
            }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendGlobalChat(); }
        });
    }

    // Start listening for messages and typing indicators
    startChatListener();
    _gcSubscribeTyping();
}

function startChatListener() {
    if (_chatUnsub) { _chatUnsub(); _chatUnsub = null; }

    if (typeof db === 'undefined' || !db) {
        var el = document.getElementById('globalChatMessages');
        if (el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Connecting to chat...</div>';
        // Retry when Firestore loads
        var _chatRetries = 0;
        var _chatRetryTimer = setInterval(function() {
            _chatRetries++;
            if (typeof db !== 'undefined' && db) { clearInterval(_chatRetryTimer); startChatListener(); }
            else if (_chatRetries > 15) { clearInterval(_chatRetryTimer); if (el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Chat unavailable — please refresh the page.</div>'; }
        }, 2000);
        return;
    }

    window._chatShowCount = 0; // Reset on fresh load
    _startPinListener(); // start pin banner listener
    // Use orderBy('ts','asc') + limitToLast(N) so Firestore returns the N most recent
    // messages in chronological order (oldest first, newest last). This means:
    // - No .reverse() needed — messages arrive in render order
    // - New messages append naturally at the bottom (no phantom deletions)
    // - limitToLast correctly pages back when loadEarlierMessages is called
    _chatUnsub = db.collection(CHAT_COLLECTION)
        .where('isNachoAuto', '==', false)
        .orderBy('ts', 'asc')
        .limitToLast(CHAT_INITIAL_SHOW)
        .onSnapshot(function(snapshot) {
            var msgs = [];
            snapshot.forEach(function(doc) {
                var d = doc.data();
                d._id = doc.id;
                msgs.push(d);
            });
            // msgs is already oldest→newest — no reverse needed
            renderChatMessages(msgs);
        }, function(err) {
            // Fallback: query without the isNachoAuto filter (index may not exist yet)
            console.warn('[CHAT] Filtered query failed, falling back:', err.message);
            _chatUnsub = db.collection(CHAT_COLLECTION)
                .orderBy('ts', 'asc')
                .limitToLast(CHAT_INITIAL_SHOW)
                .onSnapshot(function(snapshot) {
                    var msgs = [];
                    snapshot.forEach(function(doc) {
                        var d = doc.data();
                        d._id = doc.id;
                        // Filter out Nacho auto-messages client-side as fallback
                        if (!d.isNachoAuto) msgs.push(d);
                    });
                    // already oldest→newest
                    renderChatMessages(msgs);
                }, function(err2) {
                    console.error('[CHAT] Listener error:', err2);
                    var el = document.getElementById('globalChatMessages');
                    if (el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Chat connection lost. Refresh to retry.</div>';
                });
        });
}

window._chatAllMsgs = [];
window._chatShowCount = 0;

function renderChatMessages(msgs) {
    var el = document.getElementById('globalChatMessages');
    if (!el) return;
    gcBindActions(el);
    _gcMsgById = {};

    window._chatAllMsgs = msgs;
    // On first render or new messages, show last CHAT_INITIAL_SHOW
    // If user already loaded more, keep their expanded view
    if (!window._chatShowCount || window._chatShowCount < CHAT_INITIAL_SHOW) {
        window._chatShowCount = CHAT_INITIAL_SHOW;
    }
    // If new messages came in, keep showing at least what we had
    var showCount = Math.min(window._chatShowCount, msgs.length);
    var visibleMsgs = msgs.slice(Math.max(0, msgs.length - showCount));
    // Show "load more" if we haven't hit the beginning yet
    var hasMore = !window._chatReachedBeginning && (msgs.length >= CHAT_INITIAL_SHOW || msgs.length > showCount);

    var myUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
    var isAdmin = myUid && window._isAdminClaim === true;
    var wasAtBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 150;

    if (msgs.length === 0) {
        el.innerHTML = '<div style="text-align:center;padding:40px 20px;"><div style="font-size:2rem;margin-bottom:8px;">🌍</div><div style="color:var(--text-muted);font-size:0.85rem;">No messages yet. Be the first to say something!</div></div>';
        return;
    }

    // Cache usernames for @mention autocomplete
    for (var u = 0; u < visibleMsgs.length; u++) {
        if (visibleMsgs[u].uid && visibleMsgs[u].name && visibleMsgs[u].uid !== 'nacho-bot' && visibleMsgs[u].uid !== 'deleted' && visibleMsgs[u].deleted !== true) {
            _chatUsers[visibleMsgs[u].uid] = visibleMsgs[u].name;
        }
    }

    var html = '';

    // "Load earlier" button at top
    if (hasMore) {
        html += '<div id="chatLoadMore" onclick="loadEarlierMessages()" style="padding:12px;text-align:center;cursor:pointer;color:var(--accent);font-size:0.8rem;font-weight:600;border-bottom:1px solid var(--border);opacity:0.8;transition:0.2s;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.8">↑ Load earlier messages</div>';
    }

    var lastDate = '';
    for (var i = 0; i < visibleMsgs.length; i++) {
        var m = visibleMsgs[i];
        var isMe = m.uid === myUid;
        var isDeleted = m.deleted === true || m.uid === 'deleted';
        var dateStr = m.ts ? (m.ts.toDate ? m.ts.toDate() : new Date(m.ts)).toLocaleDateString() : '';

        if (dateStr !== lastDate) {
            html += '<div style="text-align:center;margin:8px 0;"><span style="background:var(--card-bg);border:1px solid var(--border);padding:3px 10px;border-radius:10px;font-size:0.65rem;color:var(--text-faint);">' + dateStr + '</span></div>';
            lastDate = dateStr;
        }

        if (bqSkipAnnouncement(m)) continue;
        if (!gcIdOk(m._id)) continue;
        _gcMsgById[m._id] = m;
        var isNacho = m.uid === 'nacho-bot' || m.isNachoAuto === true;
        var _factionStyle = !isNacho && m.faction ? window._factionNameStyle(m.faction) : '';
        var nameColor = isNacho ? '#22c55e' : isMe ? 'var(--accent)' : '#6366f1';
        var bubbleBg = isNacho ? 'rgba(34,197,94,0.06)' : isMe ? 'var(--accent-bg,rgba(247,147,26,0.08))' : 'var(--card-bg)';
        var bubbleBorder = isNacho ? 'rgba(34,197,94,0.2)' : isMe ? 'rgba(247,147,26,0.2)' : 'var(--border)';
        var align = isMe && !isNacho ? 'flex-end' : 'flex-start';
        // Override display name for Nacho auto-replies
        if (isNacho && m.name !== '🦌 Nacho') m.name = '🦌 Nacho';

        html += '<div data-msg-id="' + esc(m._id) + '" style="display:flex;flex-direction:column;align-items:' + align + ';max-width:85%;">';
        html += '<div style="background:' + bubbleBg + ';border:1px solid ' + bubbleBorder + ';border-radius:' + (isMe ? '14px 14px 4px 14px' : '14px 14px 14px 4px') + ';padding:8px 12px;position:relative;">';
        html += '<div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">';
        // Cosmetics: chat flair prefix & nacho skin avatar
        var _chatFlairPrefix = (!isNacho && m.hasChatFlair && (!m.chatFlairEmoji || (typeof m.chatFlairEmoji === 'string' && m.chatFlairEmoji.length <= 16))) ? '<span style="font-size:0.85rem;margin-right:2px;">' + esc(m.chatFlairEmoji || '🔥') + '</span>' : '';
        var _nachoSkinAvatar = (!isNacho && m.hasNachoSkin) ? '<img src="/nacho-deer.svg" style="width:16px;height:16px;border-radius:50%;border:1px solid #f7931a;vertical-align:-3px;margin-right:2px;filter:drop-shadow(0 0 3px rgba(247,147,26,0.5));" onerror="this.replaceWith(document.createTextNode(String.fromCodePoint(129420)))" />' : '';
        var nameStyle = 'font-weight:700;font-size:0.75rem;' + (_factionStyle || ('color:' + nameColor)) + ';';
        var nameClick = '';
        var nameHtml;
        if (!isDeleted) {
            nameStyle += 'cursor:pointer;';
            var nameUid = isNacho ? 'nacho-bot' : (m.uid || '');
            if (typeof usernameTagHtml === 'function') {
                nameHtml = usernameTagHtml(m.name || 'Anon', nameUid, { at: false });
            } else {
                nameClick = gcUidOk(String(m.uid || '')) ? ' data-gc-action="profile" data-id="' + esc(String(m.uid)) + '"' : '';
                nameHtml = esc(m.name || 'Anon');
            }
        } else {
            nameHtml = esc(m.name || 'Anon');
        }
        var _coreTitle = (!isNacho && typeof window._idBadgeSlotHtml === 'function')
            ? window._idBadgeSlotHtml(m.uid, { hasCoreContributor: !!m.hasCoreContributor })
            : ((!isNacho && m.hasCoreContributor) ? ' <span title="Core Contributor — BIP Breakthrough" style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:8px;font-size:0.62rem;font-weight:700;background:rgba(247,147,26,0.18);border:1px solid rgba(247,147,26,0.35);color:#f97316;vertical-align:middle;">🔧 Core Contributor</span>' : '');
        _coreTitle += (!isNacho && m.hasFactionChampion) ? (function(){ var _fl = ({'🐝👑':'Hive Mind Champion','🦡👑':"Honey Badger Don't Care Champion",'🐝🛡️':'Still Buzzing','🦡🛡️':"Badger Don't Quit"})[m.factionRaceFlair]; return _fl ? ' <span title="Faction race" style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:8px;font-size:0.62rem;font-weight:700;background:linear-gradient(90deg,rgba(234,179,8,0.25),rgba(250,204,21,0.15));border:1px solid rgba(234,179,8,0.5);color:#eab308;vertical-align:middle;">' + esc(m.factionRaceFlair + ' ' + _fl) + '</span>' : null; })() || ' <span title="Faction race champion" style="display:inline-block;margin-left:4px;padding:1px 6px;border-radius:8px;font-size:0.62rem;font-weight:700;background:linear-gradient(90deg,rgba(234,179,8,0.25),rgba(250,204,21,0.15));border:1px solid rgba(234,179,8,0.5);color:#eab308;vertical-align:middle;">👑 Race Champion</span>' : '';
        html += '<span style="' + nameStyle + '"' + nameClick + '>' + _nachoSkinAvatar + _chatFlairPrefix + (m.source === 'telegram' ? '📱 ' : '') + nameHtml + _coreTitle + (m.userTag ? ' <span style="font-weight:400;color:var(--text-faint);font-size:0.65rem;">' + esc(m.userTag) + '</span>' : '') + '</span>';
        html += '<span style="font-size:0.6rem;color:var(--text-faint);">' + timeAgo(m.ts) + '</span>';
        if (myUid && !isDeleted) {
            html += '<span data-reply-id="' + esc(m._id) + '" data-reply-name="' + esc(m.name || 'Anon') + '" data-reply-text="' + esc((m.text||'').substring(0,50)) + '" onclick="setChatReply(this.dataset.replyId,this.dataset.replyName,this.dataset.replyText)" style="cursor:pointer;font-size:0.6rem;color:var(--text-faint);margin-left:auto;opacity:0.5;transition:0.2s;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.5" title="Reply">↩️</span>';
        }
        if (isMe || isAdmin) {
            if (isMe && (m.editCount || 0) < 2 && !m.isGif && !m.imageUrl && !m.gifUrl) {
                html += '<span data-gc-action="edit" data-id="' + esc(m._id) + '" style="cursor:pointer;font-size:0.6rem;color:#6366f1;margin-left:4px;opacity:0.5;transition:0.2s;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.5" title="✏️ Edit">✏️</span>';
            }
            if (isAdmin && !m.isGif && !m.imageUrl && !m.gifUrl && m.uid !== 'nacho-bot' && m.isNachoAuto !== true) {
                html += '<span data-gc-action="pin" data-id="' + esc(m._id) + '" style="cursor:pointer;font-size:0.6rem;color:var(--accent);margin-left:4px;opacity:0.5;transition:0.2s;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.5" title="Pin">📌</span>';
            }
            html += '<span data-gc-action="del" data-id="' + esc(m._id) + '" style="cursor:pointer;font-size:0.6rem;color:#ef4444;margin-left:4px;opacity:0.5;transition:0.2s;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.5" title="Delete">🗑️</span>';
        }
        html += '</div>';
        if (m.replyToName) {
            var _replyId = m.replyTo || '';
            html += '<div data-reply-to="' + esc(_replyId) + '" onclick="window._scrollToChatMsg(this.dataset.replyTo)" style="padding:5px 10px;margin-bottom:6px;border-left:3px solid #6366f1;font-size:0.72rem;color:var(--text);border-radius:4px;background:rgba(99,102,241,0.12);cursor:pointer;transition:background 0.15s;" onmouseover="this.style.background=\'rgba(99,102,241,0.22)\'" onmouseout="this.style.background=\'rgba(99,102,241,0.12)\'">';
            html += '<span style="font-weight:700;color:#818cf8;font-size:0.7rem;display:block;margin-bottom:1px;">' + (typeof usernameTagHtml === 'function' ? usernameTagHtml(m.replyToName, (typeof resolveUsernameUid === 'function' ? resolveUsernameUid(m.replyToName, '') : ''), { at: false }) : esc(m.replyToName)) + '</span>';
            html += '<span style="color:var(--text-muted);">' + esc((m.replyToText||'').substring(0,80)) + (m.replyToText && m.replyToText.length > 80 ? '…' : '') + '</span>';
            html += '</div>';
        }
        if (m.isGif && m.text && (IMG_REGEX.test(m.text) || /^data:image\/(jpeg|jpg|png|gif|webp);base64,/.test(m.text))) {
            html += '<img src="' + esc(m.text) + '" onclick="enlargeChatImage(this.src)" style="max-width:100%;max-height:200px;border-radius:8px;margin-top:2px;display:block;cursor:pointer;" loading="lazy">';
            if (m.caption) html += isOfficialUpdatesSender(m) ? officialChatBodyMarkup('margin-top:4px;') : '<div style="color:var(--text);font-size:0.85rem;line-height:1.5;word-break:break-word;margin-top:4px;">' + formatChatText(esc(m.caption), m.mentionUid) + '</div>';
        } else if (m.imageUrl || m.gifUrl) {
            var mediaSrc = m.imageUrl || m.gifUrl;
            if (m.text) html += isOfficialUpdatesSender(m) ? officialChatBodyMarkup('margin-bottom:4px;') : '<div style="color:var(--text);font-size:0.85rem;line-height:1.5;word-break:break-word;margin-bottom:4px;">' + formatChatText(esc(m.text), m.mentionUid) + '</div>';
            if (m.gifUrl && /\.mp4(\?|$)/i.test(mediaSrc)) {
                // Telegram MP4 animations need a video element, not img
                html += '<video src="' + esc(mediaSrc) + '" autoplay loop muted playsinline style="max-width:100%;max-height:200px;border-radius:8px;margin-top:2px;display:block;" onerror="this.style.display=\'none\'"></video>';
            } else {
                html += '<img src="' + esc(mediaSrc) + '" onclick="enlargeChatImage(this.src)" style="max-width:100%;max-height:200px;border-radius:8px;margin-top:2px;display:block;cursor:pointer;" loading="lazy" onerror="this.style.display=\'none\'">';
            };
        } else {
            html += isOfficialUpdatesSender(m) ? officialChatBodyMarkup('', m.editCount) : '<div style="color:var(--text);font-size:0.85rem;line-height:1.5;word-break:break-word;">' + formatChatText(esc(m.text || ''), m.mentionUid) + (m.editCount ? ' <span style="font-size:0.6rem;color:var(--text-faint);font-style:italic;">(edited)</span>' : '') + '</div>';
        }
        var reactions = m.reactions || {};
        var hasReactions = Object.keys(reactions).length > 0;
        html += '<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:' + (hasReactions ? '4px' : '0') + ';">';
        for (var emoji in reactions) {
            // Validate: reaction keys must be 1-4 char emoji only (no HTML/scripts)
            if (!emoji || emoji.length > 10 || /[<>"'\\&;(){}]/.test(emoji)) continue;
            var users = (reactions[emoji] || []).filter(function(id) { return id && id !== 'deleted'; });
            var count = users.length;
            if (count === 0) continue;
            var iReacted = myUid && users.indexOf(myUid) !== -1;
            var safeEmoji = esc(emoji);
            var _uidsJson = JSON.stringify(users);
            html += '<button data-gc-action="react" data-id="' + esc(m._id) + '" data-emoji="' + safeEmoji + '" onmouseenter="_showReactTipFromBtn(this)" onmouseleave="_hideReactTip()" ontouchstart="_reactTouchStart(this)" ontouchend="_reactTouchEnd()" data-uids="' + _uidsJson.replace(/"/g, '&quot;') + '" style="padding:2px 6px;border-radius:10px;font-size:0.7rem;cursor:pointer;border:1px solid ' + (iReacted ? 'var(--accent)' : 'var(--border)') + ';background:' + (iReacted ? 'rgba(247,147,26,0.1)' : 'var(--card-bg)') + ';color:var(--text);font-family:inherit;display:flex;align-items:center;gap:2px;touch-action:manipulation;">' + safeEmoji + '<span style="font-size:0.6rem;color:var(--text-muted);">' + count + '</span></button>';
        }
        if (myUid) {
            html += '<button data-gc-action="react-pick" data-id="' + esc(m._id) + '" style="padding:2px 6px;border-radius:10px;font-size:0.65rem;cursor:pointer;border:1px solid var(--border);background:var(--card-bg);color:var(--text-faint);font-family:inherit;opacity:0.4;transition:0.2s;touch-action:manipulation;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.4" title="React">+😀</button>';
            if (!isMe && !isNacho && !isDeleted && m.uid !== 'system') {
                html += '<button data-gc-action="tip" data-id="' + esc(m._id) + '" style="padding:2px 6px;border-radius:10px;font-size:0.65rem;cursor:pointer;border:1px solid rgba(234,179,8,0.2);background:rgba(234,179,8,0.05);color:#eab308;font-family:inherit;opacity:0.4;transition:0.2s;touch-action:manipulation;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.4" title="Tip">⚡</button>';
            }
        }
        html += '</div>';
        html += '</div></div>';
    }

    // Preserve pinned banner across re-renders
    var _savedBanner = document.getElementById('chatPinnedBanner');
    if (_savedBanner) _savedBanner.remove();
    el.innerHTML = html;
    if (typeof window._idBadgeFill === 'function') window._idBadgeFill(el);
    attachOfficialChatCtas(el, visibleMsgs);
    attachFavorHashCtas(el, visibleMsgs);
    if (_savedBanner) el.insertBefore(_savedBanner, el.firstChild);

    // Auto-scroll to bottom if user was near bottom
    if (wasAtBottom) {
        setTimeout(function() { el.scrollTop = el.scrollHeight; }, 50);
    }
    // Always scroll to bottom on first render (no user scroll yet)
    if (!el._userScrolled) {
        setTimeout(function() { el.scrollTop = el.scrollHeight; }, 100);
    }
    if (!el._scrollListenerAdded) {
        el._scrollListenerAdded = true;
        el._loadingMore = false;
        el.addEventListener('scroll', function() {
            el._userScrolled = true;
            // Auto-load earlier messages when scrolled near top
            if (el.scrollTop < 80 && !el._loadingMore && !window._chatReachedBeginning && typeof loadEarlierMessages === 'function') {
                var btn = document.getElementById('chatLoadMore');
                if (btn) {
                    el._loadingMore = true;
                    loadEarlierMessages();
                    setTimeout(function() { el._loadingMore = false; }, 1500);
                }
            }
        });
    }
}

// Load earlier messages from Firestore
window.loadEarlierMessages = function() {
    var btn = document.getElementById('chatLoadMore');
    if (btn) btn.innerHTML = '⏳ Loading...';
    if (!window._chatAllMsgs || window._chatAllMsgs.length === 0) return Promise.resolve();
    var oldest = window._chatAllMsgs[0];
    if (!oldest || !oldest.ts) return Promise.resolve();
    var el = document.getElementById('globalChatMessages');
    var oldHeight = el ? el.scrollHeight : 0;

    // With asc ordering + limitToLast, "earlier" messages are those BEFORE the oldest
    // we currently have. Use endBefore(oldest.ts) + limitToLast to page backward.
    return db.collection(CHAT_COLLECTION)
        .orderBy('ts', 'asc')
        .endBefore(oldest.ts)
        .limitToLast(CHAT_LOAD_MORE_COUNT)
        .get().then(function(snap) {
            var older = [];
            snap.forEach(function(doc) {
                var d = doc.data();
                d._id = doc.id;
                older.push(d);
            });
            // snap is already oldest→newest — no reverse needed
            if (older.length > 0) {
                window._chatAllMsgs = older.concat(window._chatAllMsgs);
                window._chatShowCount = window._chatAllMsgs.length;
                renderChatMessages(window._chatAllMsgs);
                // Preserve scroll position
                if (el) {
                    setTimeout(function() {
                        el.scrollTop = el.scrollHeight - oldHeight;
                    }, 50);
                }
            } else {
                window._chatReachedBeginning = true;
                if (btn) btn.innerHTML = '— Beginning of chat —';
            }
        }).catch(function() {
            if (btn) btn.innerHTML = '↑ Load earlier messages';
        });
};

// Open Quest Hub on the Raid tab. quests.js is lazy-loaded, so wait for it.
window.openRaidHub = function() {
    var lock = window._bqHubLock;
    if (lock && lock.tab && lock.tab !== 'raid' && Date.now() < lock.until) return;
    window._questHubTab = 'raid';
    function openNow() {
        if (typeof window.showQuestHub !== 'function') return false;
        window._questHubTab = 'raid';
        window.showQuestHub();
        window._questHubTab = 'raid';
        if (typeof window._renderQuestHubTab === 'function') window._renderQuestHubTab();
        return true;
    }
    if (openNow()) return;
    if (typeof window._loadDeferred === 'function') window._loadDeferred();
    var existing = document.querySelector('script[src*="quests.js"]');
    if (!existing) {
        var s = document.createElement('script');
        s.src = 'quests.js?v=20261209_v2801';
        s.onload = function() { setTimeout(openNow, 0); };
        document.body.appendChild(s);
        return;
    }
    var tries = 0;
    var timer = setInterval(function() {
        tries++;
        if (openNow() || tries > 50) clearInterval(timer);
    }, 100);
};

// Letters and numbers from any language, plus the characters usernames already allow.
var _MENTION_STOP = 'just|posted|listed|earned|aced|leveled|completed|SOLVED|crushed';
function _mentionRe(flags) {
    return new RegExp(
        '@([\\p{L}\\p{N}_\\-\\u2026.]+(?: (?!(?:' + _MENTION_STOP + ')(?:[ !?\'\\n]|$))[\\p{L}\\p{N}_\\-\\u2026.]+)*)(?= (?:' + _MENTION_STOP + ')(?:[ !?]|$)| |\u2019s |\'s |[!?\u27A1]|$)',
        flags || 'u'
    );
}
function _mentionWordRe(flags) {
    return new RegExp('@([\\p{L}\\p{N}_\\-\\u2026.]+)', flags || 'gu');
}
// Letters, numbers, and the extra characters usernames already use.
// Space separates words; it is not part of a single token.
function _mentionChar(ch) {
    return /[\p{L}\p{N}_\-\u2026.]/u.test(ch);
}
// Longest username in _chatUsers that is a prefix of text and ends on a word
// boundary: end, space, ".", "…", or any character the mention regex would
// not consume (so "!" and "?" match the same way they do in the renderer,
// where the capture stops before them). multiWordOnly is the renderer path;
// single-word chips stay with _mentionWordRe. The uid is the first cache
// entry with that name. Text is never treated as a uid.
function _longestKnownUsername(text, multiWordOnly) {
    var knownName = null;
    var knownUid = null;
    if (!text || typeof text !== 'string') return null;
    for (var uid in _chatUsers) {
        if (!Object.prototype.hasOwnProperty.call(_chatUsers, uid)) continue;
        var cand = _chatUsers[uid];
        if (typeof cand !== 'string' || !cand) continue;
        if (!/[\p{L}\p{N}_\-\u2026.]/u.test(cand)) continue;
        if (multiWordOnly && cand.indexOf(' ') === -1) continue;
        if (knownName && cand.length <= knownName.length) continue;
        if (text.lastIndexOf(cand, 0) !== 0) continue;
        var nextCh = text.charAt(cand.length);
        if (nextCh && nextCh !== ' ' && nextCh !== '.' && nextCh !== '\u2026' && _mentionChar(nextCh)) continue;
        knownName = cand;
        knownUid = uid;
    }
    if (!knownName) return null;
    return { uid: knownUid, name: knownName };
}
// Same shape as firestore notifIdOk. A cache key that rules would reject
// is not a recipient.
function _mentionRecipientOk(uid) {
    return typeof uid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(uid);
}
function _chatMentionTargets(text) {
    var out = [];
    var seen = Object.create(null);
    var src = String(text || '');
    for (var i = 0; i < src.length; i++) {
        if (src.charAt(i) !== '@') continue;
        var hit = _longestKnownUsername(src.slice(i + 1), false);
        if (!hit || seen[hit.uid] || !_mentionRecipientOk(hit.uid)) continue;
        seen[hit.uid] = true;
        out.push({ uid: hit.uid, name: hit.name });
    }
    return out;
}

// Format chat text: links, #channels, @mentions, inline images/GIFs
// ---- Custom emojis ----
// Stored in messages as plain-text shortcodes (":btc:") so old clients just show
// the text and nothing user-controlled ever becomes markup. Only ids in this
// allowlist render, and the src is a fixed same-origin path. User-made emojis
// can be added later by extending this registry from a server-approved list.
var CUSTOM_EMOJIS = {
    btc: { src: '/assets/emoji/btc.svg', alt: 'Bitcoin', keywords: 'bitcoin btc logo coin orange' }
};
function _customEmojiImg(id) {
    var e = CUSTOM_EMOJIS[id];
    if (!e) return '';
    return '<img class="bq-cemoji" src="' + e.src + '" alt=":' + id + ':" title="' + e.alt + '" draggable="false" style="width:1.25em;height:1.25em;vertical-align:-0.25em;display:inline-block;margin:0 1px;">';
}
function renderCustomEmojis(html) {
    if (!html || html.indexOf(':') === -1) return html;
    // Only touch text between tags, never attributes.
    return html.replace(/(<[^>]*>)|:([a-z0-9_]{2,20}):/g, function(m, tag, id) {
        if (tag) return tag;
        return Object.prototype.hasOwnProperty.call(CUSTOM_EMOJIS, id) ? _customEmojiImg(id) : m;
    });
}
window.CUSTOM_EMOJIS = CUSTOM_EMOJIS;
window.renderCustomEmojis = renderCustomEmojis;


// Official 603BTC Updates CTAs in Global Chat.
// Telegram's RSS broadcasts use HTML links ("Open PlebTalk →"), but the
// chat-bridge copies only plain text into Firestore, so formatChatText
// never sees a URL or [label](#route) and the CTA stays unclickable.
// Existing and new official posts are fixed on render: we never read a
// URL from the message, and user-typed text never gets a button.
var OFFICIAL_UPDATES_UID = 'tg_broadcast';
var OFFICIAL_CHAT_CTA_CATALOG = [
    { re: /Open[ \t]+PlebTalk[ \t]*(?:\u2192|->|\u00bb)?[ \t]*$/i, label: 'Open PlebTalk \u2192', route: 'forum' },
    { re: /Listen[ \t]+now[ \t]*(?:\u2192|->|\u00bb)?[ \t]*$/i, label: 'Listen now \u2192', route: 'bitcoin-beats' },
    { re: /View[ \t]+listing[ \t]*(?:\u2192|->|\u00bb)?[ \t]*$/i, label: 'View listing \u2192', route: 'marketplace' },
    { re: /View[ \t]+event[ \t]*(?:\u2192|->|\u00bb)?[ \t]*$/i, label: 'View event \u2192', route: 'irl-sync' }
];
function isAllowedOfficialChatRoute(route) {
    return route === 'forum' || route === 'bitcoin-beats' || route === 'marketplace' || route === 'irl-sync';
}
function officialUpdatesName(name) {
    var raw = String(name || '').trim();
    if (raw === '\uD83D\uDCE2 603BTC Updates') return true;
    return raw.replace(/^\uD83D\uDCE2\s*/, '').trim() === '603BTC Updates';
}
function isOfficialUpdatesSender(m) {
    if (!m || typeof m !== 'object') return false;
    if (m.uid !== OFFICIAL_UPDATES_UID) return false;
    return officialUpdatesName(m.name);
}
function parseOfficialChatCta(text) {
    var src = String(text || '');
    if (!src) return null;
    for (var i = 0; i < OFFICIAL_CHAT_CTA_CATALOG.length; i++) {
        var item = OFFICIAL_CHAT_CTA_CATALOG[i];
        var match = src.match(item.re);
        if (!match) continue;
        if (!isAllowedOfficialChatRoute(item.route)) continue;
        var body = src.slice(0, match.index).replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/\s+$/, '');
        return { body: body, label: item.label, route: item.route };
    }
    return null;
}
function officialChatBodyMarkup(styleExtra, edited) {
    var style = 'color:var(--text);font-size:0.85rem;line-height:1.5;word-break:break-word;' + (styleExtra || '');
    var html = '<div style="' + style + '"><div data-official-body></div><div data-official-cta-slot style="margin-top:8px;"></div>';
    if (edited) html += '<span style="font-size:0.6rem;color:var(--text-faint);font-style:italic;">(edited)</span>';
    html += '</div>';
    return html;
}
function createOfficialChatCtaButton(label, route) {
    if (!isAllowedOfficialChatRoute(route)) return null;
    var safeLabel = String(label || '').replace(/[\r\n]/g, ' ').slice(0, 80);
    if (!safeLabel) return null;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'official-chat-cta';
    btn.setAttribute('data-official-cta-route', route);
    btn.textContent = safeLabel;
    btn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:44px;min-width:44px;margin-top:2px;padding:10px 14px;border:1px solid var(--accent);border-radius:10px;background:rgba(247,147,26,0.12);color:var(--accent);font:inherit;font-weight:700;font-size:0.85rem;line-height:1.2;text-decoration:none;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;';
    btn.addEventListener('click', function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        if (!isAllowedOfficialChatRoute(route)) return;
        if (typeof window._annNavToHash === 'function') window._annNavToHash(route);
        else if (typeof go === 'function') go(route);
    });
    return btn;
}

function isNachoFavorAnnouncement(m) {
    if (!m || typeof m !== 'object') return false;
    if (m.uid !== 'nacho-bot') return false;
    var t = String(m.text || m.caption || '');
    return /Satoshi'?s Favor is LIVE/i.test(t) || /Satoshi'?s Favor ends soon/i.test(t);
}
function openFavorHashingScreen() {
    if (typeof window.openSatoshiFavorMiner === 'function') {
        window.openSatoshiFavorMiner();
        return;
    }
    if (typeof window.showQuestHub === 'function') {
        window.showQuestHub();
        window._questHubTab = 'favor';
        setTimeout(function() { if (typeof window._renderQuestHubTab === 'function') window._renderQuestHubTab(); }, 50);
    }
}
function createStartHashingButton() {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'favor-start-hashing-cta';
    btn.textContent = 'Start hashing';
    btn.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-height:44px;min-width:44px;margin-top:8px;padding:10px 14px;border:1px solid var(--accent);border-radius:10px;background:rgba(247,147,26,0.12);color:var(--accent);font:inherit;font-weight:700;font-size:0.85rem;line-height:1.2;text-decoration:none;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;';
    btn.addEventListener('click', function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (e && e.stopPropagation) e.stopPropagation();
        openFavorHashingScreen();
    });
    return btn;
}
function attachFavorHashCtas(root, msgs) {
    if (!root || !root.querySelectorAll) return;
    var byId = Object.create(null);
    (msgs || []).forEach(function (m) {
        if (m && m._id) byId[m._id] = m;
    });
    var nodes = root.querySelectorAll('[data-msg-id]');
    for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        var m = byId[node.getAttribute('data-msg-id')];
        if (!isNachoFavorAnnouncement(m)) continue;
        var existing = node.querySelector('.favor-start-hashing-cta');
        if (existing) continue;
        var bubble = node.firstElementChild || node;
        bubble.appendChild(createStartHashingButton());
    }
}

function attachOfficialChatCtas(root, msgs) {
    if (!root || !root.querySelectorAll) return;
    var byId = Object.create(null);
    (msgs || []).forEach(function (m) {
        if (m && m._id) byId[m._id] = m;
    });
    var nodes = root.querySelectorAll('[data-msg-id]');
    for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        var m = byId[node.getAttribute('data-msg-id')];
        if (!isOfficialUpdatesSender(m)) continue;
        var rawText = m.text || m.caption || '';
        var parsed = parseOfficialChatCta(rawText);
        var bodyEl = node.querySelector('[data-official-body]');
        if (bodyEl) bodyEl.textContent = parsed ? parsed.body : String(rawText || '');
        var slot = node.querySelector('[data-official-cta-slot]');
        if (!slot) continue;
        while (slot.firstChild) slot.removeChild(slot.firstChild);
        if (!parsed) continue;
        var btn = createOfficialChatCtaButton(parsed.label, parsed.route);
        if (btn) slot.appendChild(btn);
    }
}

function formatChatText(text, mentionUid) {
    // Inline images/GIFs: render as image if it's a direct image URL
    text = text.replace(/(https?:\/\/[^\s<]+\.(?:gif|png|jpg|jpeg|webp)(?:\?[^\s<]*)?)/gi, function(url) {
        return '<a href="' + url + '" target="_blank" rel="noopener"><img src="' + url + '" style="max-width:100%;max-height:200px;border-radius:8px;margin-top:4px;display:block;cursor:pointer;" loading="lazy" onerror="this.style.display=\'none\';this.nextSibling.style.display=\'inline\'"><span style="display:none;color:var(--accent);word-break:break-all;">' + url + '</span></a>';
    });
    // Regular URLs (non-image)
    text = text.replace(/(https?:\/\/[^\s<]+)(?![^<]*<\/a>)/g, '<a href="$1" target="_blank" rel="noopener" style="color:var(--accent);word-break:break-all;">$1</a>');
    // Markdown-style in-app links: [Link Text](#route)
    // Store placeholders to survive the on* sanitizer, then restore after
    var _inAppLinks = [];
    var _safeMentions = [];
    text = text.replace(/\[([^\]]+)\]\(#([a-zA-Z0-9_\/-]+)\)/g, function(match, label, route) {
        if (!/^(?:[A-Za-z0-9_-]+|forum\/post\/[A-Za-z0-9_-]{1,256}|marketplace\/listing\/[A-Za-z0-9_-]{1,128}|topic\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+(?:\/\d+\/[a-z0-9]{8})?)$/.test(route)) return label;
        var _deepId = '';
        var _action;
        if (route.indexOf('forum/post/') === 0) {
            _deepId = route.slice('forum/post/'.length);
            _action = "event.preventDefault();if(window._chatOverlayOpen&&typeof toggleChatOverlay==='function')toggleChatOverlay();if(typeof window.bqOpenForumPost==='function')window.bqOpenForumPost('" + _deepId + "');";
        } else if (route.indexOf('marketplace/listing/') === 0) {
            _deepId = route.slice('marketplace/listing/'.length);
            _action = "event.preventDefault();if(window._chatOverlayOpen&&typeof toggleChatOverlay==='function')toggleChatOverlay();if(typeof window.bqOpenMarketListing==='function')window.bqOpenMarketListing('" + _deepId + "');";
        } else if (route.indexOf('topic/') === 0) {
            var _tp = route.split('/');
            var _ch = _tp[1] || '';
            var _pid = _tp[2] || '';
            var _ai = _tp[3] || '';
            var _ah = _tp[4] || '';
            var _anchorArgs = (/^\d+$/.test(_ai) && /^[a-z0-9]{8}$/.test(_ah)) ? (",'" + _ai + "','" + _ah + "'") : '';
            _action = "event.preventDefault();if(window._chatOverlayOpen&&typeof toggleChatOverlay==='function')toggleChatOverlay();if(typeof window.bqOpenTopicPost==='function')window.bqOpenTopicPost('" + _ch + "','" + _pid + "'" + _anchorArgs + ");";
        } else if (route === 'pvp') {
            _action = "event.preventDefault();if(window._chatOverlayOpen&&typeof toggleChatOverlay==='function')toggleChatOverlay();if(typeof enterPVPMode==='function')enterPVPMode();";
        } else if (route === 'nacho') {
            _action = "event.preventDefault();if(typeof enterNachoMode==='function')enterNachoMode();";
        } else if (route === 'quests') {
            _action = "event.preventDefault();if(typeof showQuestHub==='function')showQuestHub();";
        } else if (route === 'favor') {
            _action = "event.preventDefault();if(typeof showQuestHub==='function')showQuestHub();window._questHubTab='favor';setTimeout(function(){if(typeof _renderQuestHubTab==='function')_renderQuestHubTab();},100);";
        } else if (route === 'questhub' || route === 'raid' || route === 'raid-hub') {
            _action = "event.preventDefault();if(typeof openRaidHub==='function')openRaidHub();";
        } else {
            _action = "event.preventDefault();if(typeof go==='function')go('" + route + "');";
        }
        var placeholder = '%%INAPPLINK_' + _inAppLinks.length + '%%';
        _inAppLinks.push('<a href="#' + route + '" onclick="' + _action + '" style="color:#6366f1;font-weight:700;text-decoration:none;cursor:pointer;white-space:nowrap;">' + label + '</a>');
        return placeholder;
    });
    // #channel tags — skip matches inside HTML attributes (href, onclick, style, etc.)
    // Special routes: faq → showFAQ(); sats/wallet → showSettingsPage('sats'); scholar → showSettingsPage('scholar')
    // IMPORTANT: store as placeholders so the post-transform on* sanitizer does NOT strip the onclick
    var _hashLinks = [];
    text = text.replace(/(<[^>]*>)|(#([a-zA-Z0-9_-]+))/g, function(match, htmlTag, hashMatch, tag) {
        if (htmlTag) return htmlTag; // Pass HTML tags through unchanged
        var onclick;
        if (tag === 'faq') {
            onclick = "event.preventDefault();if(typeof showFAQ==='function')showFAQ();";
        } else if (tag === 'sats' || tag === 'wallet') {
            onclick = "event.preventDefault();if(typeof showSettings==='function')showSettings();setTimeout(function(){if(typeof showSettingsPage==='function')showSettingsPage('sats');},120);";
        } else if (tag === 'scholar') {
            onclick = "event.preventDefault();if(typeof showSettings==='function')showSettings();setTimeout(function(){if(typeof showSettingsPage==='function')showSettingsPage('scholar');},120);";
        } else if (tag === 'sf' || tag === 'satoshi-favor') {
            onclick = "event.preventDefault();if(typeof showQuestHub==='function'){showQuestHub();window._questHubTab='favor';setTimeout(function(){if(typeof window._renderQuestHubTab==='function')window._renderQuestHubTab();},100);}";
        } else if (tag === 'pvp') {
            onclick = "event.preventDefault();if(window._chatOverlayOpen&&typeof toggleChatOverlay==='function')toggleChatOverlay();if(typeof enterPVPMode==='function')enterPVPMode();";
        } else if (tag === 'nacho') {
            onclick = "event.preventDefault();if(typeof enterNachoMode==='function')enterNachoMode();";
        } else if (tag === 'quests') {
            onclick = "event.preventDefault();if(typeof showQuestHub==='function')showQuestHub();";
        } else if (tag === 'questhub' || tag === 'raid' || tag === 'raid-hub') {
            onclick = "event.preventDefault();if(typeof openRaidHub==='function')openRaidHub();";
        } else {
            onclick = "event.preventDefault();if(typeof window.bqRouteHash==='function'&&window.bqRouteHash('" + tag + "')){}else if(typeof go==='function')go('" + tag + "');";
        }
        // Look up friendly label from HASH_TARGETS
        var friendly = null;
        for (var _hi = 0; _hi < HASH_TARGETS.length; _hi++) {
            if (HASH_TARGETS[_hi].tag === tag) { friendly = HASH_TARGETS[_hi].label; break; }
        }
        var placeholder = '%%HASHLINK_' + _hashLinks.length + '%%';
        _hashLinks.push('<a href="#' + tag + '" onclick="' + onclick + '" title="' + (friendly ? friendly.replace(/"/g, '&quot;') : tag) + '" style="color:#f59e0b;font-weight:700;text-decoration:none;cursor:pointer;border-bottom:1px dotted rgba(245,158,11,0.4);">#' + tag + '</a>');
        return placeholder;
    });
    // @mentions — clickable to open user profile.
    // _mentionRe is Unicode-aware (\p{L}\p{N}, u flag) so "José" is one chip.
    // Stop at the verb ("just", "posted", "listed", …), a possessive, or ! ?.
    var _mentionHandled = false;
    var _taggedName = '';
    if (mentionUid) {
        // Known uid (shoutouts, level-ups): the first @name is the profile tag.
        text = text.replace(_mentionRe('u'), function(match, name) {
            _mentionHandled = true;
            var safeName = name.trim();
            _taggedName = safeName;
            var placeholder = '%%SAFEMENTION_' + _safeMentions.length + '%%';
            _safeMentions.push('<span style="color:#6366f1;font-weight:700;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;" data-profile-uid="' + esc(mentionUid) + '" onclick="if(typeof showUserProfile===\'function\')showUserProfile(this.dataset.profileUid)" title="View profile — tap to tip!">@' + safeName + '</span>');
            return placeholder;
        });
        // Old shoutouts repeated @name. The second copy stays plain text
        // (no chip, and not just the first word). The name is already escaped.
        if (_taggedName) {
            var _repeatRe = new RegExp('@' + _taggedName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\p{N}_\\-\\u2026.])', 'gu');
            text = text.replace(_repeatRe, function() { return _taggedName; });
        }
    }
    // Handle remaining @mentions without uid — try multi-word first (handles display names with spaces)
    text = text.replace(_mentionRe('gu'), function(match, name) {
        if (_mentionHandled) return match; // already handled by uid branch above
        var safeName = name.trim().replace(/['"]/g, '');
        if (!safeName) return match;
        // The regex is greedy: "@chill guy2 hi there" captures "chill guy2 hi there".
        // Chip only the longest known multi-word username at the start of the capture,
        // and give back the rest of the capture as plain text (it used to be dropped).
        var rest = '';
        if (safeName.indexOf(' ') !== -1) {
            var known = _longestKnownUsername(safeName, true);
            // Multi-word name not found in known users — return unchanged, let single-word fallback handle
            if (!known) return match;
            rest = safeName.slice(known.name.length);
            safeName = known.name;
        }
        var placeholder = '%%SAFEMENTION_' + _safeMentions.length + '%%';
        _safeMentions.push('<span style="color:#6366f1;font-weight:700;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;" onclick="if(typeof lookupUserByName===\'function\')lookupUserByName(\'' + safeName + '\')" title="View profile">@' + safeName + '</span>');
        return placeholder + rest;
    });
    // Fallback: single-word @mentions (user-typed, no space in name)
    text = text.replace(_mentionWordRe('gu'), function(match, name) {
        var safeName = name.replace(/['"]/g, '').trim();
        if (!safeName) return match;
        var placeholder = '%%SAFEMENTION_' + _safeMentions.length + '%%';
        _safeMentions.push('<span style="color:#6366f1;font-weight:700;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;" onclick="if(typeof lookupUserByName===\'function\')lookupUserByName(\'' + safeName + '\')" title="View profile">@' + safeName + '</span>');
        return placeholder;
    });
    // H1: Post-transform sanitization
    // Block javascript:/data:/vbscript: in href/src attributes
    text = text.replace(/(?:href|src)\s*=\s*["']?\s*(?:javascript|data|vbscript):/gi, 'href="about:blank" data-blocked="');
    // Strip tags except safe allowlist (a, span, img, strong, em, br)
    text = text.replace(/<(?!\/?(?:a\b|span\b|img\b|strong\b|em\b|br\b))[^>]*>/gi, '');
    // Remove on* event handlers (from user-injected content)
    text = text.replace(/\bon\w+\s*=\s*["'][^"']*["']/gi, '');
    // Restore in-app link placeholders (these are safe, generated by us)
    for (var _li = 0; _li < _inAppLinks.length; _li++) {
        text = text.replace('%%INAPPLINK_' + _li + '%%', _inAppLinks[_li]);
    }
    // Restore #hashtag link placeholders (safe, generated by us)
    for (var _hli = 0; _hli < _hashLinks.length; _hli++) {
        text = text.replace('%%HASHLINK_' + _hli + '%%', _hashLinks[_hli]);
    }
    // Restore @mention placeholders (safe, generated by us with verified uid)
    for (var _mi = 0; _mi < _safeMentions.length; _mi++) {
        text = text.replace('%%SAFEMENTION_' + _mi + '%%', _safeMentions[_mi]);
    }
    return renderCustomEmojis(text);
}

// ---- Autocomplete Engine ----
function handleAutocomplete(input) {
    var val = input.value;
    var cursor = input.selectionStart;
    // Search backwards from cursor for # or @
    var triggerPos = -1, triggerChar = '';
    for (var i = cursor - 1; i >= 0; i--) {
        if (val[i] === '#' || val[i] === '@') {
            // Check it's start of word (beginning or preceded by space)
            if (i === 0 || val[i-1] === ' ') {
                triggerPos = i;
                triggerChar = val[i];
                break;
            }
        }
        if (val[i] === ' ') break; // hit space, stop
    }
    if (triggerPos === -1) { hideAC(); return; }
    var query = val.substring(triggerPos + 1, cursor).toLowerCase();
    if (query.length === 0 && triggerChar === '@') { showACResults(triggerChar, query); return; }
    if (query.length === 0 && triggerChar === '#') { showACResults(triggerChar, query); return; }
    _acType = triggerChar === '#' ? 'hash' : 'at';
    _acQuery = query;
    _acStart = triggerPos;
    showACResults(triggerChar, query);
}

function showACResults(trigger, query) {
    var ac = _gcActiveEl('chatAutocomplete');
    if (!ac) return;
    var results = [];
    if (trigger === '#') {
        var targets = getHashTargets();
        for (var i = 0; i < targets.length; i++) {
            var t = targets[i];
            if (!query || t.tag.toLowerCase().includes(query) || t.label.toLowerCase().includes(query)) {
                results.push({value: t.tag, label: '#' + t.tag, desc: t.label});
            }
        }
    } else if (trigger === '@') {
        for (var uid in _chatUsers) {
            var name = _chatUsers[uid];
            if (!query || name.toLowerCase().includes(query)) {
                results.push({value: name, label: '@' + name, desc: ''});
            }
        }
    }
    if (results.length === 0) { hideAC(); return; }
    _acIndex = 0;
    var html = '';
    for (var j = 0; j < Math.min(results.length, 8); j++) {
        var r = results[j];
        html += '<div class="ac-item" data-value="' + esc(r.value) + '" data-trigger="' + trigger + '" onclick="selectAC(this)" style="padding:10px 14px;cursor:pointer;display:flex;align-items:center;gap:8px;transition:0.15s;' + (j === 0 ? 'background:rgba(99,102,241,0.1);' : '') + '" onmouseover="this.style.background=\'rgba(99,102,241,0.1)\'" onmouseout="if(' + j + '!==window._acIndex)this.style.background=\'none\'">';
        html += '<span style="font-weight:700;font-size:0.85rem;color:var(--accent);">' + esc(r.label) + '</span>';
        if (r.desc) html += '<span style="font-size:0.7rem;color:var(--text-faint);">' + esc(r.desc) + '</span>';
        html += '</div>';
    }
    ac.innerHTML = html;
    ac.style.display = 'block';
}

function highlightAC(items) {
    for (var i = 0; i < items.length; i++) {
        items[i].style.background = i === _acIndex ? 'rgba(99,102,241,0.1)' : 'none';
    }
}

window.selectAC = function(el) {
    if (!el) return;
    var value = el.getAttribute('data-value');
    var trigger = el.getAttribute('data-trigger');
    var input = _gcActiveInput();
    if (!input) return;
    var val = input.value;
    var cursor = input.selectionStart;
    // Find the trigger position
    var triggerPos = _acStart;
    var before = val.substring(0, triggerPos);
    var after = val.substring(cursor);
    input.value = before + trigger + value + ' ' + after;
    var newCursor = before.length + trigger.length + value.length + 1;
    input.setSelectionRange(newCursor, newCursor);
    input.focus();
    hideAC();
    // Update char counter
    var counter = _gcActiveEl('globalChatCharCount');
    if (counter) counter.textContent = input.value.length;
};

function hideAC() {
    var ac = _gcActiveEl('chatAutocomplete');
    if (ac) ac.style.display = 'none';
    _acType = null;
    _acQuery = '';
}

// ---- Scroll to original message ----
// Scroll to a chat message by id. Only real message rows carry data-msg-id
// (reply quotes use data-reply-to), so a quote can't be picked by mistake.
// If the message is older than what's loaded, page back a few times first.
function _gcFindMsgRow(chatEl, msgId) {
    var safe = String(msgId).replace(/[^A-Za-z0-9_-]/g, '');
    if (!safe) return null;
    return chatEl.querySelector('[data-msg-id="' + safe + '"]');
}
window._scrollToChatMsg = function(msgId, _tries) {
    if (!msgId) return;
    var chatEl = document.getElementById('globalChatMessages') || document.getElementById('chatMessages');
    if (!chatEl) return;
    var target = _gcFindMsgRow(chatEl, msgId);
    if (target) {
        var containerRect = chatEl.getBoundingClientRect();
        var targetRect = target.getBoundingClientRect();
        var relativeTop = targetRect.top - containerRect.top;
        // The sticky pinned banner covers the top of the list; keep the message below it.
        var pinBanner = document.getElementById('chatPinnedBanner');
        var pinH = (pinBanner && pinBanner.parentNode === chatEl) ? pinBanner.offsetHeight : 0;
        var visibleH = chatEl.clientHeight - pinH;
        var scrollTarget = chatEl.scrollTop + relativeTop - pinH - Math.max(0, (visibleH - target.offsetHeight) / 2);
        if (scrollTarget < 0) scrollTarget = 0;
        // Stop the near-top auto-loader from firing mid-jump and yanking the view.
        chatEl._loadingMore = true;
        chatEl._userScrolled = true;
        chatEl.scrollTo({ top: scrollTarget, behavior: 'smooth' });
        setTimeout(function() { chatEl._loadingMore = false; }, 1200);
        var bubble = target.firstElementChild || target;
        var origBg = bubble.style.background || '';
        var origTransition = bubble.style.transition || '';
        bubble.style.transition = 'background 0.15s';
        bubble.style.background = 'rgba(99,102,241,0.35)';
        setTimeout(function() {
            bubble.style.background = 'rgba(99,102,241,0.15)';
            setTimeout(function() {
                bubble.style.background = origBg;
                bubble.style.transition = origTransition;
            }, 400);
        }, 500);
        return;
    }
    var tries = _tries || 0;
    if (tries < 5 && !window._chatReachedBeginning && typeof window.loadEarlierMessages === 'function') {
        var p = window.loadEarlierMessages();
        if (p && typeof p.then === 'function') {
            p.then(function() { setTimeout(function() { window._scrollToChatMsg(msgId, tries + 1); }, 80); });
            return;
        }
    }
    if (typeof showToast === 'function') showToast('That message is too old to show here', 2500);
};

// ---- Reply Handling ----
window.setChatReply = function(msgId, name, preview) {
    _replyTo = {_id: msgId, name: name, text: preview};
    var banner = _gcActiveEl('chatReplyBanner');
    var nameEl = _gcActiveEl('chatReplyName');
    var previewEl = _gcActiveEl('chatReplyPreview');
    if (banner && nameEl && previewEl) {
        nameEl.textContent = name;
        previewEl.textContent = preview.length > 50 ? preview.substring(0, 50) + '…' : preview;
        banner.style.display = 'block';
    }
    var input = _gcActiveInput();
    if (input) input.focus();
};

window.cancelReply = function() {
    _replyTo = null;
    var banner = _gcActiveEl('chatReplyBanner');
    if (banner) banner.style.display = 'none';
};

// ---- Paste Image Handling ----
function handlePaste(e) {
    var items = (e.clipboardData || e.originalEvent.clipboardData).items;
    for (var i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
            var file = items[i].getAsFile();
            if (file) {
                if (file.size > 10 * 1024 * 1024) {
                    if (typeof showToast === 'function') showToast('Pasted image too large (max 10MB)');
                    continue;
                }
                if (file.type === 'image/gif') {
                    readAndPreview(file);
                } else {
                    compressAndPreview(file);
                }
                // Preemptively prevent text paste if an image was handled
                // (though usually you want both if both are present)
            }
        }
    }
}

/* stale-username-retry */
function isStaleUsernameDenial(err) {
    var code = String((err && err.code) || '');
    return code === 'permission-denied' || code.indexOf('permission-denied') !== -1;
}
function readServerUsername() {
    if (typeof db === 'undefined' || !db || typeof auth === 'undefined' || !auth || !auth.currentUser) {
        return Promise.reject(new Error('no profile'));
    }
    return Promise.resolve().then(function() {
        return db.collection('users').doc(auth.currentUser.uid).get({ source: 'server' });
    }).then(function(doc) {
        var data = doc && doc.exists ? (doc.data() || {}) : {};
        return typeof data.username === 'string' ? data.username : '';
    });
}
function rememberServerUsername(name) {
    if (!name) return;
    if (typeof currentUser !== 'undefined' && currentUser) currentUser.username = name;
    try { localStorage.setItem('btc_username', name); } catch (e) {}
    try {
        var cached = JSON.parse(localStorage.getItem('btc_profile_cache') || 'null');
        if (cached && cached.data) {
            cached.data.username = name;
            localStorage.setItem('btc_profile_cache', JSON.stringify(cached));
        }
    } catch (e2) {}
}
function sendWithFreshUsername(write, sentName, onSuccess, onFail) {
    function attempt(name, retried) {
        return Promise.resolve().then(function() {
            return write(name);
        }).then(function(result) {
            if (onSuccess) onSuccess(result);
            return result;
        }).catch(function(err) {
            if (retried || !isStaleUsernameDenial(err)) {
                if (onFail) onFail(err);
                return Promise.reject(err);
            }
            return readServerUsername().then(function(fresh) {
                if (!fresh || fresh === name) {
                    if (onFail) onFail(err);
                    return Promise.reject(err);
                }
                rememberServerUsername(fresh);
                return attempt(fresh, true);
            }, function() {
                if (onFail) onFail(err);
                return Promise.reject(err);
            });
        });
    }
    return attempt(sentName, false);
}
/* /stale-username-retry */

// Returns the currently visible/active chat input (hub or overlay — avoids duplicate-ID confusion)
function _gcActiveInput() {
    var all = document.querySelectorAll('#globalChatInput');
    for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (el.offsetParent !== null) return el; // visible
    }
    return all[0] || null; // fallback
}
function _gcActiveEl(id) {
    // Like getElementById but prefers the visible instance when there are duplicates
    var all = document.querySelectorAll('#' + id);
    if (all.length <= 1) return all[0] || null;
    for (var i = 0; i < all.length; i++) {
        if (all[i].offsetParent !== null) return all[i];
    }
    return all[0] || null;
}

// ---- Send Message ----
window.sendGlobalChat = function() {
    // Clear typing indicator immediately on send
    _gcClearTyping();
    // Dismiss pickers on send
    var _ep = document.getElementById('gcEmojiPicker'); if (_ep) _ep.remove();
    var _gp = document.getElementById('gifPicker'); if (_gp) _gp.remove();
    // Check for pending image/GIF — send it (with optional caption text)
    if (window._chatPendingImage) {
        var imgData = window._chatPendingImage;
        var imgBlob = window._chatPendingImageBlob;
        var imgType = window._chatPendingImageType;
        var isGif = window._chatPendingIsGif;
        var captionInput = _gcActiveInput();
        var caption = captionInput ? captionInput.value.trim() : '';
        window._chatPendingImage = null;
        window._chatPendingImageBlob = null;
        window._chatPendingImageType = null;
        window._chatPendingIsGif = false;
        if (captionInput) captionInput.value = '';
        var counter = _gcActiveEl('globalChatCharCount');
        if (counter) counter.textContent = '0';
        document.querySelectorAll('#chatImagePreview').forEach(function(el) { el.remove(); });
        if (isGif) { sendGifMessage(imgData, caption); } else { sendImageMessage(imgData, caption, imgBlob, imgType); }
        return;
    }

    var input = _gcActiveInput();
    if (!input) return;
    var text = input.value.trim();
    if (!text) return;

    // Validation
    if (text.length > MAX_MSG_LENGTH) {
        if (typeof showToast === 'function') showToast('Message too long (max ' + MAX_MSG_LENGTH + ' chars)');
        return;
    }

    // Rate limit
    var now = Date.now();
    if (now - _lastSendTime < RATE_LIMIT_MS) {
        if (typeof showToast === 'function') showToast('Slow down! Wait a moment before sending again.');
        return;
    }

    // Admin bypass — admins skip all content restrictions
    var _isChatAdmin = window._isAdminClaim === true;

    if (!_isChatAdmin) {
        // Profanity check
        if (containsProfanity(text)) {
            if (typeof showToast === 'function') showToast('🚫 Message contains inappropriate language.');
            return;
        }

        // Link filter — strip all URLs from chat messages
        if (/https?:\/\/\S+|www\.\S+|\S+\.(com|org|net|io|co|xyz|me|info|dev|app)\b/i.test(text)) {
            text = text.replace(/https?:\/\/\S+/gi, '[link removed]').replace(/www\.\S+/gi, '[link removed]').replace(/\S+\.(com|org|net|io|co|xyz|me|info|dev|app)\S*/gi, '[link removed]');
            if (typeof showToast === 'function') showToast('🔗 Links are not allowed in chat.', 4000);
            if (text.replace(/\[link removed\]/g, '').trim().length === 0) return;
        }

        // Spam check
        if (isSpammy(text)) {
            if (typeof showToast === 'function') showToast('🚫 Message flagged as spam. Please write normally.');
            return;
        }

        // PII check — block phone numbers and email addresses in public chat
        if (/\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/.test(text) || /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Z|a-z]{2,}\b/.test(text)) {
            if (typeof showToast === 'function') showToast('🔒 For your safety, phone numbers and email addresses are not allowed in public chat. Use DMs instead.', 6000);
            return;
        }
    }

    // Auth check
    if (typeof auth === 'undefined' || !auth || !auth.currentUser) {
        if (typeof showToast === 'function') showToast('Sign in to chat!');
        return;
    }

    var user = auth.currentUser;
    var username = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : 'Anon';

    if (!username || username === 'Anon') {
        if (typeof showToast === 'function') showToast('Set a username first in Settings!');
        return;
    }

    // Check if user is muted (admin can mute via Firestore)
    var uid = user.uid;

    _lastSendTime = now;
    input.value = '';
    var counter = _gcActiveEl('globalChatCharCount');
    if (counter) counter.textContent = '0';
    // Optimistic UI: disable send button while in-flight so user knows it's working
    var _sendBtn = document.getElementById('gcSendBtn');
    if (_sendBtn) { _sendBtn.disabled = true; _sendBtn.textContent = '…'; }

    // Notify @mentioned users. Same longest-known-username match as the
    // renderer, so a name with a space or a non-English letter resolves.
    // Uids come only from the loaded chat cache and must pass notifIdOk.
    // User messages do not store a tagged profile id. Chat create rules
    // reject unknown keys, and the server push keeps its own check.
    var _mentionTargets = _chatMentionTargets(text);
    for (var _mti = 0; _mti < _mentionTargets.length; _mti++) {
        if (typeof notifyChatMention === 'function') {
            notifyChatMention(_mentionTargets[_mti].uid, username, text.substring(0, 60));
        }
    }

    // Clear reply banner
    var replyData = {};
    if (_replyTo) {
        replyData = {replyTo: _replyTo._id, replyToName: _replyTo.name, replyToText: _replyTo.text};
        _replyTo = null;
        var banner = _gcActiveEl('chatReplyBanner');
        if (banner) banner.style.display = 'none';
    }

    // Write to Firestore
    // isNachoAuto: false ensures this message is included when the chat listener
    // filters with .where('isNachoAuto', '==', false) to exclude Nacho announcements.
    var msgData = {uid: uid, name: username, text: text, isNachoAuto: false, ts: firebase.firestore.FieldValue.serverTimestamp()};
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.faction) msgData.faction = currentUser.faction;
    if (replyData.replyTo) { msgData.replyTo = replyData.replyTo; msgData.replyToName = replyData.replyToName; msgData.replyToText = replyData.replyToText; }
    // Cosmetics: chat flair & nacho skin
    var _oc = (typeof currentUser !== 'undefined' && currentUser && currentUser.ownedCosmetics) ? currentUser.ownedCosmetics : [];
    // Flair is the one the server equipped (titleFlair). Nook owners with none
    // equipped keep the default flame. firestore.rules checks both.
    var _eqFlair = (currentUser && typeof currentUser.chatFlairEmoji === 'string') ? currentUser.chatFlairEmoji.trim() : '';
    if (_eqFlair) {
        msgData.hasChatFlair = true;
        msgData.chatFlairEmoji = _eqFlair;
    } else if (_oc.indexOf('chat_flair') !== -1) {
        msgData.hasChatFlair = true;
        msgData.chatFlairEmoji = '🔥';
    }
    if (_oc.indexOf('nacho_skin_nook') !== -1) {
        msgData.hasNachoSkin = true;
    }
    if (typeof currentUser !== 'undefined' && currentUser && Number(currentUser.coreContributorUntil) > Date.now()) {
        msgData.hasCoreContributor = true;
    }
    // Server-set 30-day window; rules re-check it against the user doc.
    if (typeof currentUser !== 'undefined' && currentUser && Number(currentUser.factionChampionUntil) > Date.now()) {
        msgData.hasFactionChampion = true;
        if (typeof currentUser.factionChampionFlair === 'string') msgData.factionRaceFlair = currentUser.factionChampionFlair;
    }
    sendWithFreshUsername(function(name) {
        msgData.name = name;
        username = name;
        return db.collection(CHAT_COLLECTION).add(msgData);
    }, username, function(docRef) {
        // Restore send button on success
        var _sb = document.getElementById('gcSendBtn');
        if (_sb) { _sb.disabled = false; _sb.textContent = 'Send'; }
        // Track for daily challenge
        try { var _t = new Date().toISOString().split('T')[0]; localStorage.setItem('btc_chat_sent_' + _t, 'true'); } catch(e) {}
        // Increment global chat counter
        db.collection('stats').doc('global').set({ chatMessages: firebase.firestore.FieldValue.increment(1) }, { merge: true }).catch(function() {});
        // Raid Boss: chat message
        if (typeof window._raidOnChatMessage === 'function') window._raidOnChatMessage();
        if (docRef && docRef.id) {
            if (typeof window._noteTodayChatPosted === 'function') window._noteTodayChatPosted();
            if (typeof window._maybeClaimSayHi === 'function') window._maybeClaimSayHi(docRef.id);
            if (replyData.replyTo) _maybeClaimReplyBonus(docRef.id);
            _awardChatMessageXp(docRef.id);
        }
    }, function(err) {
        console.error('[CHAT] Send error:', err);
        // Restore button and return text to input so user can retry
        var _sb = document.getElementById('gcSendBtn');
        if (_sb) { _sb.disabled = false; _sb.textContent = 'Send'; }
        var _inp = _gcActiveInput();
        if (_inp && !_inp.value.trim()) _inp.value = text;
        if (typeof showToast === 'function') showToast('⚠️ Failed to send — tap to retry. (' + (err.code || err.message || 'network error') + ')');
    });

    // Track total messages sent
    var totalMsgs = parseInt(localStorage.getItem('btc_chat_msgs') || '0') + 1;
    localStorage.setItem('btc_chat_msgs', totalMsgs);
    // Track daily chat for daily challenge auto-detection
    (function(){ var d=new Date(); var k=d.getFullYear()+('0'+(d.getMonth()+1)).slice(-2)+('0'+d.getDate()).slice(-2); var dk=d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2); localStorage.setItem('btc_chat_msgs_daily_'+dk, (parseInt(localStorage.getItem('btc_chat_msgs_daily_'+dk)||'0')+1).toString()); })();

    // Combo tracking
    if (typeof window._trackCombo === 'function') window._trackCombo('chat');

    // Chat XP waits until the message doc exists. The server checks that doc.
    function _awardChatMessageXp(messageId) {
        var today = new Date().toISOString().split('T')[0];
        var chatDay = 'btc_chat_day_' + new Date().toDateString();
        if (localStorage.getItem(chatDay)) return;
        localStorage.setItem(chatDay, '1');
        var pending = null;
        if (typeof awardPoints === 'function') {
            pending = awardPoints(5, '💬 Global Chat', null, null, null, null, { messageId: messageId });
        }
        if (typeof awardTickets === 'function') awardTickets(2, 'Daily chat');
        var lastChatDate = localStorage.getItem('btc_chat_last_date') || '';
        var streak = parseInt(localStorage.getItem('btc_chat_streak') || '0', 10);
        if (isNaN(streak)) streak = 0;
        if (lastChatDate) {
            var lastD = new Date(lastChatDate);
            var todayD = new Date(today);
            var diff = Math.round((todayD - lastD) / 86400000);
            if (diff === 1) streak++;
            else if (diff > 1) streak = 1;
        } else {
            streak = 1;
        }
        localStorage.setItem('btc_chat_streak', streak);
        localStorage.setItem('btc_chat_last_date', today);
        function payStreak(n) {
            if (n === 3 && typeof awardPoints === 'function') awardPoints(10, '🔥 3-day chat streak!');
            if (n === 7 && typeof awardPoints === 'function') awardPoints(25, '🔥 7-day chat streak!');
            if (n === 30 && typeof awardPoints === 'function') awardPoints(100, '💎 30-day chat streak!');
        }
        if (pending && pending.then) {
            pending.then(function(result) {
                var serverStreak = result && result.data ? result.data.chatStreak : 0;
                if (serverStreak) payStreak(serverStreak);
            }).catch(function() {});
        } else if (typeof currentUser !== 'undefined' && currentUser && currentUser._isLocal) {
            payStreak(streak);
        }
    }

    // Milestone rewards for total messages
    if (totalMsgs === 10 && typeof awardPoints === 'function') awardPoints(10, '💬 10 messages sent!');
    if (totalMsgs === 50 && typeof awardPoints === 'function') awardPoints(15, '💬 50 messages sent!');
    if (totalMsgs === 100 && typeof awardPoints === 'function') awardPoints(25, '📢 100 messages sent!');
    if (totalMsgs === 500 && typeof awardPoints === 'function') awardPoints(50, '👑 500 messages sent!');

    // Nacho auto-answer: only fire on questions that are relevant to Bitcoin/the site
    // Pure social chit-chat ("how's your weekend?") must be ignored — Nacho only speaks when useful
    var _nachoShouldAnswer = (function(t) {
        if (!t.includes('?')) return false;
        var lower = t.toLowerCase();
        // Block pure social/greetings — Nacho stays quiet for these in group chat
        var socialOnly = /^(how'?s|how is|how was|what'?s|hows)\s+(your|everyone'?s|the|ur)\s+(weekend|day|week|night|morning|evening|life|family|summer|holiday|trip|vacation|monday|tuesday|wednesday|thursday|friday|saturday|sunday)[.!?,\s]*$/i;
        if (socialOnly.test(t.trim())) return false;
        var pureGreetings = /^(how are you|how r u|how do you do|how you doing|how ya doing|how's it going|what'?s up|wassup|whats up|you good|you okay|how have you been|how'?s everyone doing|how'?s everybody)[.!?,\s]*$/i;
        if (pureGreetings.test(t.trim())) return false;
        // Block rhetorical/social messages that happen to contain BTC keywords
        // e.g. "My seed phrase? Nice try!" or "Never share your seed phrase, right?"
        var rhetoricalPatterns = [
            /^(my|your|our|his|her|their)\s+(seed phrase|private key|wallet|keys)[?!,.\s]/i,  // "My seed phrase? ..."
            /never\s+share.*seed|never\s+give.*key|not your keys/i,                            // PSAs about security
            /nice\s+try|just\s+kidding|lol|lmao|haha|\bj\/k\b/i,                             // Obviously joking
            /not\s+your\s+keys.*not\s+your/i,                                                 // Common motto
            /ya'?ll\s+are|you\s+(all|guys|all)\s+are/i,                                       // Group exclamations
        ];
        for (var _rp = 0; _rp < rhetoricalPatterns.length; _rp++) {
            if (rhetoricalPatterns[_rp].test(t)) return false;
        }
        // Must contain a question word or interrogative structure to be worth answering
        var hasQuestionWord = /\b(what|why|how|when|where|who|which|can|could|should|would|is|are|does|do|will|explain|tell me|anyone know|does anyone|has anyone|what'?s|whats)\b/i.test(lower);
        if (!hasQuestionWord) return false;
        // Must have at least one substantive Bitcoin-relevant keyword (not just incidental mentions)
        var btcKeywords = /bitcoin|btc|satoshi|sats|lightning network|lnurl|wallet|seed phrase|private key|public key|mining difficulty|miner|blockchain|halving|mempool|utxo|segwit|taproot|schnorr|ordinals|inscription|nostr|altcoin|hodl|dca|cold storage|hardware wallet|ledger|trezor|coldcard|nwc|coinjoin|proof of work|pow|consensus|decentraliz|store of value|hash rate|block reward|layer 2|timechain|self.?custody|bitcoin.*price|price.*bitcoin|bitcoin.*work|how.*mine|what.*bitcoin|explain.*bitcoin|satoshi.*favor|difficulty.*target|sf.*window|quest|scholar|plebtalk|nacho/i;
        return btcKeywords.test(lower);
    })(text);
    if (_nachoShouldAnswer && typeof nachoUnifiedAnswer === 'function') {
        nachoUnifiedAnswer(text, function(result) {
            if (!result || !result.answer) return;
            // Skip web search and deep search answers (contain HTML, not suitable for chat)
            // Note: allow 'fallback' answers through — better to give a deflection than silence
            if (result.type === 'websearch' || result.type === 'deepsearch') return;
            var answer = String(result.plainAnswer || result.answer).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').trim();
            if (!answer || answer.length < 10) return;
            // plainAnswer already carries the feature hash. Don't append a second link.
            if (!result.plainAnswer && result.channel && typeof CHANNELS !== 'undefined' && CHANNELS[result.channel]) {
                answer += ' 👉 #' + result.channel;
            }
            // Add links for common app/navigation references
            var lowerAnswer = answer.toLowerCase();
            if (!result.plainAnswer && !result.channel) {
                if (/withdraw|redeem|cash.?out|send.*sats|get.*sats|lightning.?address/.test(lowerAnswer) && !/#sats/.test(answer)) answer += ' 👉 #sats';
                else if (/faq|frequently asked|common question|how do i|where do i|what is this app/.test(lowerAnswer) && !/#faq/.test(answer)) answer += ' 👉 #faq';
                else if (/satoshi.?s favor|sf.*window|hashing.?game|hash.*compete|miner.*window|proof.?of.?work.*game/.test(lowerAnswer) && !/#sf/.test(answer)) answer += ' 👉 #sf';
                else if (/scholar|certif|exam|test.*bitcoin.*knowledge/.test(lowerAnswer) && !/#scholar/.test(answer)) answer += ' 👉 #scholar';
                else if (/quest hub|daily quiz|quiz|trail|progress|xp.*earn|earn.*xp/.test(lowerAnswer) && !/#quests/.test(answer)) answer += ' 👉 #quests';
                else if (/timechain.?tv|bitcoin.*video|stream|watch.*bitcoin/.test(lowerAnswer) && !/#timechain-tv/.test(answer)) answer += ' 👉 #timechain-tv';
                else if (/arcade|proof.?of.?play|play.*game|bitcoin.*game/.test(lowerAnswer) && !/#proof-of-play/.test(answer)) answer += ' 👉 #proof-of-play';
                else if (/\bhome\b/.test(lowerAnswer) && !/#/.test(answer)) answer += ' 👉 Go to Home by tapping the ₿ logo!';
                else if (/\bnacho mode\b/.test(lowerAnswer) && !/#nacho/.test(answer)) answer += ' 👉 #nacho';
                else if (/\bbeats\b|\bmusic\b|\bdj\b/.test(lowerAnswer) && !/#bitcoin-beats/.test(answer)) answer += ' 👉 #bitcoin-beats';
                else if (/\bforum\b|\bpleb\s*talk\b/.test(lowerAnswer) && !/#forum/.test(answer)) answer += ' 👉 #forum';
                else if (/\bmarketplace\b|\blightning\s*mart\b/.test(lowerAnswer) && !/#marketplace/.test(answer)) answer += ' 👉 #marketplace';
                else if (/\bmeetup\b|\birl\b|\bevent\b/.test(lowerAnswer) && !/#irl-sync/.test(answer)) answer += ' 👉 #irl-sync';
                else if (/\bleaderboard\b|\branking\b/.test(lowerAnswer)) answer += ' 👉 Check the 🏆 Leaderboard!';
                else if (/\bsettings\b|\bprofile\b|\baccount\b/.test(lowerAnswer)) answer += ' 👉 Tap ⚙️ Settings!';
            }
            // Nacho gets a longer limit than users (1000 vs 300)
            if (answer.length > 1000) answer = answer.substring(0, 997) + '...';
            // Skip generic fallback answers — don't post "Ask me something about Bitcoin!" in group chat
            if (result.type === 'fallback') return;
            setTimeout(function() {
                // Always post as nacho-bot regardless of who triggered the question
                db.collection(CHAT_COLLECTION).add({
                    uid: 'nacho-bot',
                    name: '🦌 Nacho',
                    text: answer,
                    isNachoAuto: true,
                    ts: firebase.firestore.FieldValue.serverTimestamp()
                }).catch(function(e) { console.error('[CHAT] Nacho reply failed:', e); });
            }, 2000 + Math.random() * 2000);
        });
    }
};

// Admin: delete a chat message
window.deleteChatMsg = function(msgId) {
    if (!confirm('Delete this message?')) return;
    db.collection(CHAT_COLLECTION).doc(msgId).delete().then(function() {
        if (typeof showToast === 'function') showToast('🗑️ Message deleted');
    }).catch(function() {
        if (typeof showToast === 'function') showToast('Failed to delete');
    });
};

window.editChatMsg = function(msgId, currentText) {
    var newText = prompt('Edit your message:', currentText || '');
    if (newText === null) return;
    newText = newText.trim();
    if (!newText) { if (typeof showToast === 'function') showToast('Message cannot be empty'); return; }
    if (newText === currentText) return;
    if (newText.length > 300) { if (typeof showToast === 'function') showToast('Too long — max 300 chars'); return; }
    db.collection(CHAT_COLLECTION).doc(msgId).update({
        text: newText,
        editCount: firebase.firestore.FieldValue.increment(1),
        edited: true
    }).then(function() {
        if (typeof showToast === 'function') showToast('✏️ Message updated');
    }).catch(function() {
        if (typeof showToast === 'function') showToast('Failed to edit message');
    });
};

// ---- Announcements Tab — Nacho news feed ----
function renderAnnouncementsTab() {
    var content = document.getElementById('chatContent');
    if (!content) return;

    content.innerHTML =
        '<div id="announcementsMessages" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 14px;display:flex;flex-direction:column;gap:10px;min-height:0;">' +
            '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.75rem;">Loading announcements...</div>' +
        '</div>';

    if (typeof db === 'undefined' || !db) {
        document.getElementById('announcementsMessages').innerHTML =
            '<div style="text-align:center;padding:30px;color:var(--text-faint);font-size:0.8rem;">Not connected</div>';
        return;
    }

    // Unsub any previous listener
    if (_annUnsub) { _annUnsub(); _annUnsub = null; }

    // Live listener — announcements appear instantly without reopening the tab
    var _firstLoad = true;
    _annUnsub = db.collection(ANNOUNCEMENTS_COLLECTION)
        .orderBy('ts', 'asc')
        .limitToLast(50)
        .onSnapshot(function(snapshot) {
            ggCloseBadgeTip();
            var el = document.getElementById('announcementsMessages');
            if (!el) return;
            if (snapshot.empty) {
                el.innerHTML = '<div style="text-align:center;padding:40px 20px;">' +
                    '<div style="font-size:2.5rem;margin-bottom:12px;">🦌</div>' +
                    '<div style="color:var(--text-muted);font-size:0.85rem;font-weight:600;">No announcements yet</div>' +
                    '<div style="color:var(--text-faint);font-size:0.75rem;margin-top:6px;">Nacho posts updates here — badge unlocks, perfect scores, PVP alerts &amp; more</div>' +
                '</div>';
                _firstLoad = false;
                return;
            }
            el.textContent = '';
            var intro = document.createElement('div');
            intro.style.cssText = 'text-align:center;padding:8px 0 16px;font-size:0.7rem;color:var(--text-faint);';
            intro.textContent = 'Nacho\'s updates · badges, scores, events & more';
            el.appendChild(intro);
            snapshot.forEach(function(doc) {
                el.appendChild(_renderAnnouncementItem(doc, 'panel'));
            });
            ggBindBadgeList(el);
            ggHydratePartyMine(snapshot);
            // Scroll to bottom on first load; on subsequent updates only scroll if already near bottom
            if (_firstLoad) {
                setTimeout(function() { el.scrollTop = el.scrollHeight; }, 50);
                _firstLoad = false;
            } else {
                var distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                if (distFromBottom < 120) { el.scrollTop = el.scrollHeight; }
            }
        }, function(err) {
            console.error('[ANNOUNCEMENTS] Listener error:', err);
            var el = document.getElementById('announcementsMessages');
            if (el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Could not load announcements</div>';
        });
}

// ---- DMs Tab (wraps existing showInbox) ----
function renderDMsTab() {
    var content = document.getElementById('chatContent');
    if (!content) return;

    // Create a container for the existing DM system
    content.innerHTML = '<div id="dmTabContainer" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;"></div>';

    // Use existing inbox renderer if available
    if (typeof window._renderInboxInto === 'function') {
        window._renderInboxInto(document.getElementById('dmTabContainer'));
    } else if (typeof window._showInboxOriginal === 'function') {
        // The DM inbox renderer opens its own panel. Call the original directly:
        // window.showInbox routes back here, so calling it recursed until the stack overflowed.
        window._showInboxOriginal();
    } else {
        content.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-muted);font-size:0.85rem;">DMs not available yet. Sign in to enable messaging.</div>';
    }
}

// ---- Override showInbox to route through chat hub ----
var _origShowInbox = window.showInbox;
window.showInbox = function() {
    renderChatHub('dms');
};
// Keep original accessible
window._showInboxOriginal = _origShowInbox;

// ---- Cleanup on navigation ----
var _origGoHome = window.goHome;
if (_origGoHome) {
    window.goHome = function() {
        if (_chatUnsub) { _chatUnsub(); _chatUnsub = null; }
        if (_annUnsub) { _annUnsub(); _annUnsub = null; }
        return _origGoHome.apply(this, arguments);
    };
}

// ---- Hash route ----
// #chat opens global chat, #dms opens DMs tab
var _origGo = window.go;
if (_origGo) {
    window.go = function(id) {
        if (id === 'chat') {
            renderChatHub('global');
            return;
        }
        if (_chatUnsub) { _chatUnsub(); _chatUnsub = null; }
        if (_annUnsub) { _annUnsub(); _annUnsub = null; }
        return _origGo.apply(this, arguments);
    };
}

// ---- Overlay Chat Mode ----
// Floating button + slide-up panel so chat works on top of any page
var _overlayOpen = false;

function createChatOverlay() {
    if (document.getElementById('chatOverlay')) return;

    // chatOverlayBtn is static HTML — just wire onclick
    var btn = document.getElementById('chatOverlayBtn');
    if (!btn) {
        btn = document.createElement('button');
        btn.id = 'chatOverlayBtn';
        btn.className = 'fab-btn';
        btn.innerHTML = '💬';
        document.body.appendChild(btn);
    }
    // Do NOT override btn.onclick here — toggleChatOverlay may not be assigned yet
    // The static HTML onclick attribute calls toggleChatOverlay by name (window lookup) and always works
    btn.title = 'Open Chat';

    // Overlay panel
    var panel = document.createElement('div');
    panel.id = 'chatOverlay';
    var _isMobChat = window.innerWidth <= 900;
    panel.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:250000;height:' + (_isMobChat ? '92vh' : '80vh') + ';max-height:' + (_isMobChat ? '100vh' : '700px') + ';background:var(--bg,#0a0a0f);border-top:2px solid var(--accent,#f7931a);border-radius:16px 16px 0 0;transform:translateY(100%);transition:transform 0.3s cubic-bezier(0.22,1,0.36,1);display:flex;flex-direction:column;box-shadow:0 -8px 32px rgba(0,0,0,0.5);';

    // Combined header: Satoshi's Favor + Minimize on one line
    var header = document.createElement('div');
    header.style.cssText = 'flex-shrink:0;padding:6px 12px;border-bottom:1px solid var(--border);';
    // Drag handle
    header.innerHTML = '<div style="width:40px;height:4px;background:var(--border);border-radius:2px;margin:0 auto 6px;"></div>';
    // Satoshi's Favor banner + minimize button on same line
    header.innerHTML += '<div style="display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;">' +
        '<div id="satoshiFavorChatBanner" style="flex:1;min-width:0;"></div>' +
        '<button onclick="toggleChatOverlay()" style="flex-shrink:0;padding:4px 10px;background:none;border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:0.7rem;font-weight:600;cursor:pointer;font-family:inherit;white-space:nowrap;">▼ Minimize</button>' +
    '</div>';

    // Chat content container
    var body = document.createElement('div');
    body.id = 'chatOverlayBody';
    body.style.cssText = 'flex:1;overflow:hidden;display:flex;flex-direction:column;min-height:0;';

    panel.appendChild(header);
    panel.appendChild(body);
    document.body.appendChild(panel);

    // Unread badge on the button
    var badge = document.createElement('span');
    badge.id = 'chatOverlayBadge';
    badge.style.cssText = 'display:none;position:absolute;top:-2px;right:-2px;background:#ef4444;color:#fff;font-size:0.6rem;font-weight:800;padding:2px 5px;border-radius:8px;min-width:14px;text-align:center;';
    btn.style.position = 'fixed'; // ensure btn is positioned
    btn.appendChild(badge);

    // Chat panel desktop sizing. Contain overscroll so a flick inside the
    // thread does not chain into the page behind the panel.
    var style = document.createElement('style');
    style.textContent = '@media(min-width:901px){#chatOverlay{max-width:400px;right:16px;left:auto;border-radius:16px 16px 0 0;height:calc(100vh - var(--chat-title-bottom, 12px) - 8px)!important;max-height:none!important;}}' +
        '#chatOverlay,#chatOverlayBody,#globalChatMessages,#overlayAnnouncementsBody,#overlayDMsBody,#chatAutocomplete,#gifResults,#emojiGrid{overscroll-behavior:contain;-webkit-overflow-scrolling:touch;}' +
        '#globalChatMessages:has(#chatPinnedBanner){padding-top:0!important;}' +
        '#globalChatMessages #chatPinnedBanner{top:0;}' +
        '@keyframes djPulse{0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,0.5)}50%{box-shadow:0 0 0 6px rgba(239,68,68,0)}}';
    document.head.appendChild(style);
    bindChatTitleClearance();
    syncChatTitleClearance();
    bindChatScrollContain(panel);
    bindChatOutsideClose();
}

// Desktop chat panel grows from the bottom and stops just below the
// visible Bitcoin Quest homepage title. When the title is hidden
// (signed-in home), a 12px top gap is used instead of the old 700px cap.
function syncChatTitleClearance() {
    var fallback = 12;
    var bottom = fallback;
    if (window.innerWidth > 900) {
        var title = document.querySelector('h1.home-title');
        var hero = document.getElementById('homeHero');
        var heroHidden = false;
        if (hero) {
            var hs = window.getComputedStyle(hero);
            heroHidden = hs.display === 'none' || hs.visibility === 'hidden';
        }
        if (title && !heroHidden && title.getClientRects().length) {
            var rectBottom = Math.round(title.getBoundingClientRect().bottom);
            if (rectBottom > 0) bottom = rectBottom;
        }
    }
    document.documentElement.style.setProperty('--chat-title-bottom', bottom + 'px');
}
window._syncChatTitleClearance = syncChatTitleClearance;

function bindChatTitleClearance() {
    if (window._chatTitleClearanceBound) return;
    window._chatTitleClearanceBound = true;
    window.addEventListener('resize', function () {
        if (window._chatTitleClearanceTimer) clearTimeout(window._chatTitleClearanceTimer);
        window._chatTitleClearanceTimer = setTimeout(syncChatTitleClearance, 100);
    });
}

// Portaled chat controls sit outside #chatOverlay. A tap on them is still "inside" chat.
var CHAT_SURFACE = '#chatOverlay, #chatOverlayBtn, #gifPicker, #gcEmojiPicker, #reactPicker, #djTrackPicker, #annReactPicker, #chatImageLightbox, #chatImagePreview, #_gcBadgeTip';
var CHAT_SCROLLER = '#globalChatMessages, #overlayAnnouncementsBody, #overlayDMsBody, #chatAutocomplete, #gifResults, #emojiGrid';

function chatSurfaceHit(node) {
    if (!node) return false;
    if (node.nodeType !== 1) node = node.parentElement;
    if (!node || !node.closest) return false;
    return !!node.closest(CHAT_SURFACE);
}

function chatScroller(node) {
    if (!node || !node.closest) return null;
    return node.closest(CHAT_SCROLLER);
}

function bindChatScrollContain(panel) {
    if (!panel || panel._chatScrollBound) return;
    panel._chatScrollBound = true;
    var lastY = 0;
    panel.addEventListener('touchstart', function (e) {
        if (e.touches && e.touches[0]) lastY = e.touches[0].clientY;
    }, { passive: true });
    panel.addEventListener('touchmove', function (e) {
        if (!_overlayOpen) return;
        var scroller = chatScroller(e.target);
        var y = e.touches && e.touches[0] ? e.touches[0].clientY : lastY;
        var dy = lastY - y;
        lastY = y;
        if (!scroller) {
            if (e.cancelable) e.preventDefault();
            return;
        }
        var max = scroller.scrollHeight - scroller.clientHeight;
        var atEdge = max <= 1 || (scroller.scrollTop <= 0 && dy < 0) || (scroller.scrollTop >= max - 1 && dy > 0);
        if (atEdge && e.cancelable) e.preventDefault();
    }, { passive: false });
    panel.addEventListener('wheel', function (e) {
        if (!_overlayOpen) return;
        var scroller = chatScroller(e.target);
        if (!scroller) {
            e.preventDefault();
            return;
        }
        var max = scroller.scrollHeight - scroller.clientHeight;
        var atEdge = max <= 1 || (scroller.scrollTop <= 0 && e.deltaY < 0) || (scroller.scrollTop >= max - 1 && e.deltaY > 0);
        if (atEdge) e.preventDefault();
    }, { passive: false });
}

// pointerdown arms an outside tap. A drag (page scroll) does not close the panel.
var _chatOutside = null;
function bindChatOutsideClose() {
    if (window._chatOutsideCloseBound) return;
    window._chatOutsideCloseBound = true;
    document.addEventListener('pointerdown', function (e) {
        _chatOutside = null;
        if (!_overlayOpen) return;
        if (chatSurfaceHit(e.target)) return;
        _chatOutside = { x: e.clientX, y: e.clientY, id: e.pointerId };
    }, true);
    document.addEventListener('pointerup', function (e) {
        var start = _chatOutside;
        _chatOutside = null;
        if (!start || !_overlayOpen) return;
        if (start.id != null && e.pointerId != null && e.pointerId !== start.id) return;
        if (chatSurfaceHit(e.target)) return;
        if (Math.abs(e.clientX - start.x) > 10 || Math.abs(e.clientY - start.y) > 10) return;
        if (typeof window.toggleChatOverlay === 'function') window.toggleChatOverlay();
    }, true);
    document.addEventListener('pointercancel', function () { _chatOutside = null; }, true);
}

window.toggleChatOverlay = function() {
    // Ensure overlay exists before toggling
    if (!document.getElementById('chatOverlay')) createChatOverlay();
    var panel = document.getElementById('chatOverlay');
    var btn = document.getElementById('chatOverlayBtn');
    if (!panel) return;

    _overlayOpen = !_overlayOpen;
    window._chatOverlayOpen = _overlayOpen;
    document.body.classList.toggle('chat-panel-open', _overlayOpen);
    panel.classList.toggle('chat-panel-open', _overlayOpen);
    panel.style.transform = _overlayOpen ? 'translateY(0)' : 'translateY(100%)';
    if (!_overlayOpen) panel.style.zIndex = '250000';
    if (typeof window.syncFabHold === 'function') window.syncFabHold();
    // Shift leaderboard button up when chat is open so it doesn't cover input buttons
    var _lbFab = document.getElementById('lbFloatBtn');
    if (_lbFab) { if (_overlayOpen) _lbFab.classList.add('chat-shifted'); else _lbFab.classList.remove('chat-shifted'); }
    if (_overlayOpen) {
        localStorage.setItem('hasUsedChat', '1');
        // Chat Lurker badge tracking
        (function(){
            var opens = (parseInt(localStorage.getItem('btc_chat_opens') || '0') || 0) + 1;
            localStorage.setItem('btc_chat_opens', opens.toString());
            var milestones = [5, 10, 50, 100, 500];
            milestones.forEach(function(m) {
                if (opens === m) {
                    if (typeof checkBadges === 'function') setTimeout(checkBadges, 400);
                }
            });
        })();
        // Always open to Global Chat tab
        _overlayTab = 'global';
        // Render Satoshi's Favor banner
        if (typeof window._renderFavorChatBanner === 'function') window._renderFavorChatBanner();
        if (!_bgChatUnsub && typeof db !== 'undefined' && db) startUnreadTracker();
        history.pushState({ modal: 'chat' }, '', window.location.pathname + window.location.hash);
    }

    if (btn) {
        btn.innerHTML = '💬';
        btn.style.background = 'var(--accent,#f7931a)';
        btn.style.color = '#fff';
        // Root cause of the vanishing chat + ⋯ buttons: this used to hide the chat
        // button whenever chat opened, and the ⋯ toggle hides whenever chat is
        // hidden, so both disappeared until a 3s timer put the chat button back.
        if (btn.style.display === 'none') btn.style.display = '';
    }

    // The old full-screen backdrop swallowed wheel and touch on the page.
    var backdrop = document.getElementById('chatOverlayBackdrop');
    if (backdrop) backdrop.remove();
    bindChatOutsideClose();

    // Clear badge
    var badge = document.getElementById('chatOverlayBadge');
    if (badge) badge.style.display = 'none';

    if (_overlayOpen) {
        syncChatTitleClearance();
        renderOverlayChat();
    } else {
        // Unsubscribe when closing
        if (_chatUnsub) { _chatUnsub(); _chatUnsub = null; }
        if (_annUnsub) { _annUnsub(); _annUnsub = null; }
    }
};

var _overlayTab = 'global';

function renderOverlayChat() {
    var body = document.getElementById('chatOverlayBody');
    if (!body) return;

    _overlayTab = _overlayTab || 'global';
    if (_overlayTab === 'announcements' && !bqChatFeature('ggPosts')) _overlayTab = 'global';

    var isSignedIn = typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous;
    var hasUsername = typeof currentUser !== 'undefined' && currentUser && currentUser.username;

    // Tab bar — compact so all 4 fit in the overlay
    var _oA = function(t) { return t === _overlayTab ? 'var(--accent)' : 'var(--text-muted)'; };
    var _oB = function(t) { return t === _overlayTab ? 'var(--accent)' : 'transparent'; };
    var tabHtml = '<div style="display:flex;border-bottom:1px solid var(--border);flex-shrink:0;">' +
        '<button onclick="window._switchOverlayTab(\'global\')" style="flex:1;padding:10px 0;background:none;border:none;border-bottom:2px solid ' + _oB('global') + ';color:' + _oA('global') + ';font-size:0.72rem;font-weight:700;cursor:pointer;font-family:inherit;">🌍 Global</button>' +
        (bqChatFeature('ggPosts') ? '<button id="chatOverlayGgs" onclick="window._switchOverlayTab(\'announcements\')" style="flex:1;padding:10px 0;background:none;border:none;border-bottom:2px solid ' + _oB('announcements') + ';color:' + _oA('announcements') + ';font-size:0.72rem;font-weight:700;cursor:pointer;font-family:inherit;">🎉 GGs</button>' : '') +
        '<button onclick="window._switchOverlayTab(\'dms\')" style="flex:1;padding:10px 0;background:none;border:none;border-bottom:2px solid ' + _oB('dms') + ';color:' + _oA('dms') + ';font-size:0.72rem;font-weight:700;cursor:pointer;font-family:inherit;">✉️ DMs</button>' +
        '<button onclick="if(typeof showChatRules===\'function\')showChatRules()" style="padding:10px 7px;background:none;border:none;border-bottom:2px solid transparent;color:var(--text-faint);font-size:0.65rem;font-weight:700;cursor:pointer;font-family:inherit;white-space:nowrap;">📋 Rules</button>' +
    '</div>';

    if (_overlayTab === 'announcements') {
        body.innerHTML = tabHtml +
            '<div id="overlayAnnouncementsBody" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-height:0;">' +
                '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.75rem;">Loading...</div>' +
            '</div>';
        // Live listener for overlay announcements
        if (typeof db !== 'undefined' && db) {
            if (_annUnsub) { _annUnsub(); _annUnsub = null; }
            var _overlayFirstLoad = true;
            _annUnsub = db.collection(ANNOUNCEMENTS_COLLECTION)
                .orderBy('ts', 'asc')
                .limitToLast(40)
                .onSnapshot(function(snapshot) {
                    ggCloseBadgeTip();
                    var el = document.getElementById('overlayAnnouncementsBody');
                    if (!el) { if (_annUnsub) { _annUnsub(); _annUnsub = null; } return; }
                    if (snapshot.empty) {
                        el.innerHTML = '<div style="text-align:center;padding:30px 16px;"><div style="font-size:2rem;margin-bottom:8px;">🦌</div><div style="color:var(--text-muted);font-size:0.8rem;">No announcements yet</div></div>';
                        _overlayFirstLoad = false;
                        return;
                    }
                    el.textContent = '';
                    snapshot.forEach(function(doc) {
                        el.appendChild(_renderAnnouncementItem(doc, 'overlay'));
                    });
                    ggBindBadgeList(el);
                    ggHydratePartyMine(snapshot);
                    if (_overlayFirstLoad) {
                        setTimeout(function() { el.scrollTop = el.scrollHeight; }, 50);
                        _overlayFirstLoad = false;
                    } else {
                        var distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                        if (distFromBottom < 120) { el.scrollTop = el.scrollHeight; }
                    }
                }, function() {
                    var el = document.getElementById('overlayAnnouncementsBody');
                    if (el) el.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Could not load</div>';
                });
        }
        return;
    }

    if (_overlayTab === 'dms') {
        body.innerHTML = tabHtml +
            '<div style="flex-shrink:0;padding:8px 10px 0;display:flex;justify-content:flex-end;">' +
                '<button type="button" id="overlayStartDmBtn" onclick="if(typeof showStartDM===\'function\')showStartDM({mount:document.getElementById(\'overlayDMsBody\'),onBack:function(){if(typeof window._switchOverlayTab===\'function\')window._switchOverlayTab(\'dms\')}})" style="padding:7px 12px;background:var(--accent);border:none;border-radius:10px;color:#fff;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">Start DM</button>' +            '</div>' +
            '<div id="overlayDMsBody" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:8px;min-height:0;">' +
                '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.8rem;">Loading DMs...</div>' +
            '</div>';
        setTimeout(function() {
            var dmBody = document.getElementById('overlayDMsBody');
            if (!dmBody) return;
            gcBindActions(dmBody);
            if (!isSignedIn) {
                dmBody.innerHTML = '<div style="text-align:center;padding:30px;"><div style="font-size:1.5rem;margin-bottom:8px;">📬</div><div style="color:var(--text-faint);font-size:0.85rem;">Sign in to see messages</div></div>';
                return;
            }
            var myUid = auth.currentUser.uid;
            db.collection('dm_conversations')
                .where('participants', 'array-contains', myUid)
                .orderBy('lastMessageTime', 'desc')
                .limit(30)
                .get()
                .then(function(snap) {
                    if (!document.getElementById('overlayDMsBody')) return;
                    if (snap.empty) {
                        dmBody.innerHTML = '<div style="text-align:center;padding:30px;"><div style="font-size:1.5rem;margin-bottom:8px;">📬</div><div style="color:var(--text-muted);font-size:0.85rem;">No messages yet</div><div style="color:var(--text-faint);font-size:0.75rem;margin-top:4px;">Tap a user on the leaderboard to start chatting!</div></div>';
                        return;
                    }
                    var html = '';
                    snap.forEach(function(doc) {
                        var c = doc.data();
                        var otherUid = c.participants.find(function(p) { return p !== myUid; });
                        var otherName = c.participantNames ? (c.participantNames[otherUid] || 'User') : 'User';
                        var unread = c['unread_' + myUid] || 0;
                        var lastMsg = c.lastMessage || '';
                        if (lastMsg.length > 40) lastMsg = lastMsg.substring(0, 40) + '...';
                        var lastTime = c.lastMessageTime ? timeAgo(c.lastMessageTime) : '';
                        var isFromMe = c.lastSenderUid === myUid;
                        if (!gcUidOk(String(otherUid || ''))) return;
                        _gcDmNames[otherUid] = String(otherName);
                        html += '<div data-gc-action="dm" data-id="' + esc(String(otherUid)) + '" style="display:flex;align-items:center;gap:10px;padding:10px;border-radius:10px;cursor:pointer;transition:0.2s;border:1px solid ' + (unread > 0 ? 'rgba(249,115,22,0.3)' : 'transparent') + ';background:' + (unread > 0 ? 'rgba(249,115,22,0.05)' : 'none') + ';margin-bottom:4px;">' +
                            '<div style="width:36px;height:36px;border-radius:50%;background:var(--card-bg);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:1rem;flex-shrink:0;color:var(--text);">' + (otherName.charAt(0).toUpperCase() || '?') + '</div>' +
                            '<div style="flex:1;min-width:0;">' +
                                '<div style="display:flex;justify-content:space-between;align-items:center;">' +
                                    '<div style="font-weight:' + (unread > 0 ? '700' : '500') + ';color:var(--heading);font-size:0.82rem;">' + (typeof escapeHtml === 'function' ? escapeHtml(otherName) : otherName) + '</div>' +
                                    '<div style="font-size:0.6rem;color:var(--text-faint);flex-shrink:0;">' + lastTime + '</div>' +
                                '</div>' +
                                '<div style="font-size:0.75rem;color:' + (unread > 0 ? 'var(--text)' : 'var(--text-muted)') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (isFromMe ? 'You: ' : '') + (typeof escapeHtml === 'function' ? escapeHtml(lastMsg) : lastMsg) + '</div>' +
                            '</div>' +
                            (unread > 0 ? '<div style="background:var(--accent);color:#fff;font-size:0.6rem;font-weight:800;padding:2px 6px;border-radius:8px;flex-shrink:0;">' + unread + '</div>' : '') +
                        '</div>';
                    });
                    dmBody.innerHTML = html;
                })
                .catch(function(err) {
                    console.error('Overlay DM load error:', err);
                    if (err.code === 'failed-precondition') {
                        // Retry without orderBy
                        db.collection('dm_conversations').where('participants', 'array-contains', myUid).limit(30).get().then(function(snap) {
                            if (!document.getElementById('overlayDMsBody')) return;
                            if (snap.empty) { dmBody.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-faint);">No messages yet</div>'; return; }
                            var html = '';
                            snap.forEach(function(doc) {
                                var c = doc.data();
                                var otherUid = c.participants.find(function(p) { return p !== myUid; });
                                var otherName = c.participantNames ? (c.participantNames[otherUid] || 'User') : 'User';
                                var unread = c['unread_' + myUid] || 0;
                                if (!gcUidOk(String(otherUid || ''))) return;
                                _gcDmNames[otherUid] = String(otherName);
                                html += '<div data-gc-action="dm" data-id="' + esc(String(otherUid)) + '" style="display:flex;align-items:center;gap:10px;padding:10px;border-radius:10px;cursor:pointer;border:1px solid transparent;margin-bottom:4px;">' +
                                    '<div style="width:36px;height:36px;border-radius:50%;background:var(--card-bg);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:1rem;flex-shrink:0;color:var(--text);">' + (otherName.charAt(0).toUpperCase() || '?') + '</div>' +
                                    '<div style="flex:1;min-width:0;"><div style="font-weight:600;color:var(--heading);font-size:0.82rem;">' + (typeof escapeHtml === 'function' ? escapeHtml(otherName) : otherName) + '</div></div>' +
                                    (unread > 0 ? '<div style="background:var(--accent);color:#fff;font-size:0.6rem;font-weight:800;padding:2px 6px;border-radius:8px;">' + unread + '</div>' : '') +
                                '</div>';
                            });
                            dmBody.innerHTML = html;
                        }).catch(function() { dmBody.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);">Could not load messages</div>'; });
                    } else {
                        dmBody.innerHTML = '<div style="text-align:center;padding:20px;color:var(--text-faint);">Could not load messages</div>';
                    }
                });
        }, 100);
        return;
    }

    body.innerHTML = tabHtml +
        _djNowPlayingSlotHtml() +
        '<div id="globalChatMessages" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:10px 14px;display:flex;flex-direction:column;gap:6px;min-height:0;">' +
            '<div style="text-align:center;padding:20px;color:var(--text-faint);font-size:0.75rem;">Loading chat...</div>' +
        '</div>' +
        '<div style="flex-shrink:0;padding:8px 14px;border-top:1px solid var(--border);background:var(--bg-side);">' +
            (hasUsername ?
                '<div id="chatReplyBanner" style="display:none;padding:4px 10px;background:rgba(99,102,241,0.1);border-left:3px solid #6366f1;border-radius:6px;margin-bottom:4px;font-size:0.7rem;color:var(--text-muted);position:relative;">Replying to <strong id="chatReplyName"></strong>: <span id="chatReplyPreview"></span><span onclick="cancelReply()" style="position:absolute;right:6px;top:2px;cursor:pointer;font-size:0.85rem;color:var(--text-faint);">✕</span></div>' +
                '<div style="position:relative;">' +
                    '<div id="chatAutocomplete" style="display:none;position:absolute;bottom:100%;left:0;right:0;max-height:150px;overflow-y:auto;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;margin-bottom:4px;box-shadow:0 -4px 16px rgba(0,0,0,0.3);z-index:10;"></div>' +
                    '<div style="display:flex;gap:4px;align-items:center;">' +
                        '<button id="gcSendBtn" onclick="sendGlobalChat()" aria-label="Send message" style="padding:8px 12px;background:var(--accent);color:#fff;border:none;border-radius:20px;font-size:0.8rem;font-weight:700;cursor:pointer;font-family:inherit;flex-shrink:0;touch-action:manipulation;">Send</button>' +
                        '<input type="text" id="globalChatInput" placeholder="Say something..." maxlength="' + MAX_MSG_LENGTH + '" style="flex:1;min-width:0;padding:10px 14px;background:var(--input-bg);border:1px solid var(--border);border-radius:20px;color:var(--text);font-size:16px;font-family:inherit;outline:none;box-sizing:border-box;" autocomplete="off">' +
                        '<button onclick="showEmojiPicker()" style="padding:6px;background:none;border:none;font-size:1rem;cursor:pointer;flex-shrink:0;color:var(--text-faint);touch-action:manipulation;" title="Emoji">😀</button>' +
                        '<button onclick="chatUploadImage()" style="padding:6px;background:none;border:none;font-size:1rem;cursor:pointer;flex-shrink:0;color:var(--text-faint);touch-action:manipulation;" title="Upload Image">📷</button>' +
                        '<button onclick="showGifPicker()" style="padding:6px;background:none;border:none;font-size:0.7rem;font-weight:700;cursor:pointer;flex-shrink:0;color:var(--text-faint);touch-action:manipulation;" title="Send GIF">GIF</button>' +
                    '</div>' +
                '</div>' +
                '<div id="gcTypingIndicator" style="font-size:0.72rem;color:var(--text-muted);font-style:italic;font-weight:600;min-height:1em;padding:2px 4px;"></div>'
            :
                '<div id="gcTypingIndicator" style="font-size:0.72rem;color:var(--text-muted);font-style:italic;font-weight:600;min-height:0;padding:2px 4px;"></div>' +
                '<div onclick="' + (isSignedIn ? 'if(typeof showSettingsPage===\'function\')showSettingsPage(\'account\')' : 'if(typeof showUsernamePrompt===\'function\')showUsernamePrompt()') + '" style="text-align:center;padding:10px;color:var(--accent);font-size:0.8rem;font-weight:700;cursor:pointer;">' +
                    (isSignedIn ? '⚙️ Set a username in Settings to chat' : '🔐 Sign in to chat') +
                '</div>'
            ) +
        '</div>';

    // Wire up input handlers
    var input = document.getElementById('globalChatInput');
    if (input) {
        input.addEventListener('paste', handlePaste);
        input.addEventListener('input', function() {
            handleAutocomplete(this);
            _gcOnInputTyping();
        });
        input.addEventListener('blur', function() {
            setTimeout(_gcClearTyping, 500);
        });
        input.addEventListener('keydown', function(e) {
            var ac = document.getElementById('chatAutocomplete');
            if (ac && ac.style.display !== 'none') {
                var items = ac.querySelectorAll('.ac-item');
                if (e.key === 'ArrowDown') { e.preventDefault(); _acIndex = Math.min(_acIndex + 1, items.length - 1); highlightAC(items); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); _acIndex = Math.max(_acIndex - 1, 0); highlightAC(items); }
                else if (e.key === 'Enter' || e.key === 'Tab') {
                    if (items.length > 0) { e.preventDefault(); selectAC(items[_acIndex]); return; }
                }
                else if (e.key === 'Escape') { hideAC(); return; }
            }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendGlobalChat(); }
        });
    }

    startChatListener();
    _gcSubscribeTyping();
}

window._switchOverlayTab = function(tab) {
    _overlayTab = tab;
    if (_chatUnsub) { _chatUnsub(); _chatUnsub = null; }
    if (tab !== 'announcements' && _annUnsub) { _annUnsub(); _annUnsub = null; }
    renderOverlayChat();
};

// Keep overlay button visible on ALL pages except full chat hub view
var _origRenderChatHub = window.renderChatHub;
window.renderChatHub = function(tab) {
    var btn = document.getElementById('chatOverlayBtn');
    // Keep the chat button visible while the hub is open. Hiding it here also
    // hid the ⋯ tools toggle (it follows the chat button), so both vanished.
    if (btn && btn.style.display === 'none') btn.style.display = '';
    // Shift leaderboard button up when chat hub is open
    var _lbFab2 = document.getElementById('lbFloatBtn');
    if (_lbFab2) _lbFab2.classList.add('chat-shifted');
    if (_overlayOpen) {
        _overlayOpen = false;
        window._chatOverlayOpen = false;
        document.body.classList.remove('chat-panel-open');
        var panel = document.getElementById('chatOverlay');
        if (panel) {
            panel.classList.remove('chat-panel-open');
            panel.style.transform = 'translateY(100%)';
            panel.style.zIndex = '250000';
        }
        if (typeof window.syncFabHold === 'function') window.syncFabHold();
        if (btn) { btn.innerHTML = '💬'; btn.style.background = 'var(--accent,#f7931a)'; btn.style.color = '#fff'; }
        var bd = document.getElementById('chatOverlayBackdrop');
        if (bd) bd.remove();
        _chatOutside = null;
    }
    return _origRenderChatHub(tab);
};

// Re-show overlay button on ANY navigation (go, goHome, popstate)
function showOverlayBtn() {
    var btn = document.getElementById('chatOverlayBtn');
    // Show on all screen sizes unless the full chat hub is open
    if (btn && btn.style.display === 'none') btn.style.display = '';
}
// Periodically check button visibility (catches app navigations that don't call go())
setInterval(function() {
    var btn = document.getElementById('chatOverlayBtn');
    if (btn && btn.style.display === 'none' && !document.getElementById('nachoModeScreen')) {
        btn.style.display = '';
    }
}, 3000);

var _origGoHome2 = window.goHome;
if (_origGoHome2) {
    window.goHome = function() {
        showOverlayBtn();
        // Remove chat-shifted from leaderboard FAB when returning home
        var _lbFabHome = document.getElementById('lbFloatBtn');
        if (_lbFabHome) _lbFabHome.classList.remove('chat-shifted');
        return _origGoHome2.apply(this, arguments);
    };
}

var _origGo2 = window.go;
if (_origGo2) {
    window.go = function(id) {
        // Show button on all pages except full chat hub
        if (id !== 'chat') showOverlayBtn();
        // Remove chat-shifted from leaderboard FAB when navigating away from chat hub
        var _lbFabNav = document.getElementById('lbFloatBtn');
        if (_lbFabNav) _lbFabNav.classList.remove('chat-shifted');
        return _origGo2.apply(this, arguments);
    };
}

window.addEventListener('popstate', function() {
    showOverlayBtn();
    // Remove chat-shifted if navigating away from chat hub via back button
    if (!document.getElementById('chatContent')) {
        var _lbFabPop = document.getElementById('lbFloatBtn');
        if (_lbFabPop) _lbFabPop.classList.remove('chat-shifted');
    }
});

// ---- Emoji Reaction System ----
var _reactPickerDismiss = null; // module-level dismiss listener — prevents orphaned listeners

window._closeReactPicker = function _closeReactPicker() {
    var p = document.getElementById('reactPicker');
    if (p) p.remove();
    if (typeof _reactPickerDismiss === 'function') { document.removeEventListener('click', _reactPickerDismiss); _reactPickerDismiss = null; }
}

window.showReactPicker = function(msgId, btnEl) {
    if (_reactPickerDismiss) { document.removeEventListener('click', _reactPickerDismiss); _reactPickerDismiss = null; }
    var old = document.getElementById('reactPicker');
    if (old) { var sameMsgId = old.dataset.msgId === msgId; old.remove(); if (sameMsgId) return; }

    var picker = document.createElement('div');
    picker.id = 'reactPicker';
    picker.dataset.msgId = msgId;
    var _rIsDark = document.body.getAttribute('data-theme') !== 'light';
    var bg = _rIsDark ? '#1a1a2e' : '#f0f0f5';
    picker.style.cssText = 'position:fixed;z-index:260000;background:'+bg+';border:1px solid var(--border);border-radius:16px;padding:10px;width:310px;max-height:340px;display:flex;flex-direction:column;box-shadow:0 8px 32px rgba(0,0,0,0.6);';

    var cats = _emojiPickerCats(false);

    // Search bar — same as showEmojiPicker
    var searchHtml = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">' +
        '<input id="reactSearchInput" type="text" placeholder="🔍 Search emojis..." autocomplete="off" ' +
        'style="flex:1;padding:7px 10px;background:var(--input-bg,rgba(255,255,255,0.07));border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.85rem;font-family:inherit;outline:none;" ' +
        'oninput="window._reactEmojiSearch(this.value)">' +
        '<button onclick="_closeReactPicker()" style="padding:4px 8px;background:none;border:none;color:var(--text-faint);font-size:1rem;cursor:pointer;flex-shrink:0;">&#x2715;</button>' +
        '</div>';

    // Category tabs
    var tabHtml = '<div id="reactEmojiTabBar" style="display:flex;gap:2px;margin-bottom:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;">';
    cats.forEach(function(cat, i) {
        var icon = _emojiTabIcon(cat);
        tabHtml += '<button onclick="window._switchReactTab(\''+cat+'\')" id="reactEmojiTab_'+i+'" style="padding:5px 8px;font-size:0.95rem;cursor:pointer;background:'+(i===0?'var(--accent-bg)':'none')+';border:1px solid '+(i===0?'var(--accent)':'var(--border)')+';border-radius:8px;flex-shrink:0;touch-action:manipulation;" title="'+cat+'">'+icon+'</button>';
    });
    tabHtml += '</div>';

    picker.innerHTML = searchHtml + tabHtml + '<div id="reactEmojiGrid" style="display:flex;flex-wrap:wrap;gap:1px;overflow-y:auto;max-height:230px;justify-content:center;"></div>';

    picker.addEventListener('click', function(ev) {
        var b = ev.target && ev.target.closest ? ev.target.closest('[data-react-emoji]') : null;
        if (!b || !picker.contains(b)) return;
        var e = b.getAttribute('data-react-emoji') || '';
        if (e) _emojiRecordUse(e);
        _closeReactPicker();
        if (e) toggleReaction(msgId, e);
    });

    function _reactEmojiBtn(e) {
        return '<button data-react-emoji="'+esc(String(e))+'" style="padding:5px;font-size:1.25rem;cursor:pointer;background:none;border:none;border-radius:6px;touch-action:manipulation;line-height:1;" onmouseover="this.style.background=\'rgba(255,255,255,0.12)\'" onmouseout="this.style.background=\'none\'">'+e+'</button>';
    }

    window._switchReactTab = function(cat) {
        var grid = document.getElementById('reactEmojiGrid');
        if (!grid) return;
        var si = document.getElementById('reactSearchInput');
        if (si) si.value = '';
        var emojis = (cat === 'Recent') ? _emojiRecentTop(EMOJI_RECENT_MAX) : (EMOJI_CATEGORIES[cat] || []);
        var html = '';
        emojis.forEach(function(e) { html += _reactEmojiBtn(e); });
        var emptyMsg = (cat === 'Recent') ? 'Use emojis to fill your Recent tab' : 'No emojis here';
        grid.innerHTML = html || '<div style="color:var(--text-faint);font-size:0.8rem;padding:20px;text-align:center;">' + emptyMsg + '</div>';
        cats.forEach(function(c, i) {
            var t = document.getElementById('reactEmojiTab_'+i);
            if (t) { t.style.background = c===cat?'var(--accent-bg)':'none'; t.style.borderColor = c===cat?'var(--accent)':'var(--border)'; }
        });
    };

    window._reactEmojiSearch = function(query) {
        var grid = document.getElementById('reactEmojiGrid');
        if (!grid) return;
        var q = (query || '').trim().toLowerCase();
        if (!q) { window._switchReactTab(cats[0]); return; }
        var results = [], seen = {};
        if (typeof EMOJI_SEARCH_INDEX !== 'undefined') {
            EMOJI_SEARCH_INDEX.forEach(function(entry) {
                var e = entry[0], kw = entry[1];
                if (!seen[e] && kw.indexOf(q) !== -1) { results.push(e); seen[e] = true; }
            });
        }
        Object.keys(EMOJI_CATEGORIES).forEach(function(cat) {
            EMOJI_CATEGORIES[cat].forEach(function(e) {
                if (!seen[e] && e.toLowerCase().indexOf(q) !== -1) { results.push(e); seen[e] = true; }
            });
        });
        if (typeof EMOJI_SEARCH_INDEX !== 'undefined') {
            EMOJI_SEARCH_INDEX.forEach(function(entry) {
                var e = entry[0], kw = entry[1];
                if (!seen[e]) {
                    var words = kw.split(' ');
                    for (var wi = 0; wi < words.length; wi++) {
                        if (words[wi].indexOf(q) === 0) { results.push(e); seen[e] = true; break; }
                    }
                }
            });
        }
        var html = results.length === 0
            ? '<div style="color:var(--text-faint);font-size:0.82rem;padding:24px;text-align:center;">No results for "'+q+'"</div>'
            : results.map(_reactEmojiBtn).join('');
        grid.innerHTML = html;
        cats.forEach(function(c, i) {
            var t = document.getElementById('reactEmojiTab_'+i);
            if (t) { t.style.background = 'none'; t.style.borderColor = 'var(--border)'; }
        });
    };

    window._switchReactTab(cats[0]);

    document.body.appendChild(picker);
    var rect = btnEl.getBoundingClientRect();
    var top = rect.top - 340 - 8;
    if (top < 8) top = rect.bottom + 8;
    picker.style.top = Math.max(8, top) + 'px';
    picker.style.left = Math.max(8, Math.min(rect.left - 80, window.innerWidth - 320)) + 'px';

    setTimeout(function() { var si = document.getElementById('reactSearchInput'); if (si && window.innerWidth > 600) si.focus(); }, 80);

    setTimeout(function() {
        _reactPickerDismiss = function(e) {
            var p = document.getElementById('reactPicker');
            if (p && !p.contains(e.target)) { _closeReactPicker(); }
        };
        document.addEventListener('click', _reactPickerDismiss);
    }, 50);
};
window.toggleReaction = function(msgId, emoji) {
    // Close any open picker immediately — prevents stale btnEl / dismissPicker race
    var _openPicker = document.getElementById('reactPicker');
    if (_openPicker) _openPicker.remove();
    if (typeof auth === 'undefined' || !auth || !auth.currentUser) {
        console.warn('[CHAT] Reaction blocked — not authenticated');
        if (typeof showToast === 'function') showToast('Sign in to react!');
        return;
    }
    if (typeof db === 'undefined' || !db) {
        console.warn('[CHAT] Reaction blocked — Firestore not ready');
        return;
    }
    // Validate emoji: must be short, no HTML/script chars
    if (!emoji || emoji.length > 10 || /[<>"'\\&;(){}]/.test(emoji)) return;
    var uid = auth.currentUser.uid;
    var ref = db.collection(CHAT_COLLECTION).doc(msgId);

    ref.get().then(function(doc) {
        if (!doc.exists) { console.warn('[CHAT] Reaction: doc not found', msgId); return; }
        var data = doc.data();
        var reactions = data.reactions || {};
        var users = reactions[emoji] || [];
        var idx = users.indexOf(uid);

        if (idx !== -1) {
            // Remove reaction
            users.splice(idx, 1);
        } else {
            // Add reaction
            users.push(uid);
            var _rc = parseInt(localStorage.getItem('btc_chat_reactions') || '0'); localStorage.setItem('btc_chat_reactions', String(_rc + 1));
        }

        if (users.length === 0) {
            delete reactions[emoji];
        } else {
            reactions[emoji] = users;
        }

        return ref.update({ reactions: reactions });
    }).catch(function(e) {
        console.error('[CHAT] Reaction error:', e);
        if (typeof showToast === 'function') showToast('⚠️ Reaction failed — try again');
    });
};

// ---- GIF Picker ----
window.showGifPicker = function() {
    var old = document.getElementById('gifPicker');
    if (old) { old.remove(); return; }

    var picker = document.createElement('div');
    picker.id = 'gifPicker';
    var _isDark = document.body.getAttribute('data-theme') !== 'light';
    picker.style.cssText = 'position:fixed;bottom:var(--above-fab, 120px);left:50%;transform:translateX(-50%);z-index:260000;background:' + (_isDark ? '#1a1a2e' : '#f0f0f5') + ';border:1px solid var(--border);border-radius:16px;padding:12px;width:90%;max-width:360px;max-height:350px;display:flex;flex-direction:column;box-shadow:0 8px 32px rgba(0,0,0,0.4);';

    picker.innerHTML =
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">' +
            '<input type="text" id="gifSearchInput" placeholder="Search GIFs..." style="flex:1;padding:8px 12px;background:var(--input-bg);border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.85rem;font-family:inherit;outline:none;" oninput="searchGifs(this.value)">' +
            '<button onclick="document.getElementById(\'gifPicker\').remove()" style="background:none;border:none;color:var(--text-faint);font-size:1.2rem;cursor:pointer;">✕</button>' +
        '</div>' +
        '<div style="font-size:0.6rem;color:var(--text-faint);margin-bottom:6px;">Paste any GIF/image URL, or search Giphy</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">' +
            '<button onclick="searchGifs(\'bitcoin\')" class="gif-tag" style="padding:4px 10px;border-radius:8px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.2);color:var(--accent);font-size:0.7rem;cursor:pointer;font-family:inherit;">₿ Bitcoin</button>' +
            '<button onclick="searchGifs(\'lightning\')" class="gif-tag" style="padding:4px 10px;border-radius:8px;background:rgba(99,102,241,0.1);border:1px solid rgba(99,102,241,0.2);color:#6366f1;font-size:0.7rem;cursor:pointer;font-family:inherit;">⚡ Lightning</button>' +
            '<button onclick="searchGifs(\'celebration\')" class="gif-tag" style="padding:4px 10px;border-radius:8px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.2);color:#22c55e;font-size:0.7rem;cursor:pointer;font-family:inherit;">🎉 Celebrate</button>' +
            '<button onclick="searchGifs(\'funny\')" class="gif-tag" style="padding:4px 10px;border-radius:8px;background:rgba(234,179,8,0.1);border:1px solid rgba(234,179,8,0.2);color:#eab308;font-size:0.7rem;cursor:pointer;font-family:inherit;">😂 Funny</button>' +
        '</div>' +
        '<div id="gifResults" style="flex:1;overflow-y:auto;display:grid;grid-template-columns:repeat(2,1fr);gap:6px;min-height:100px;">' +
            '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Type to search or paste a GIF URL</div>' +
        '</div>' +
        '<div style="margin-top:6px;display:flex;gap:6px;">' +
            '<input type="text" id="gifUrlInput" placeholder="Or paste image/GIF URL..." style="flex:1;padding:6px 10px;background:var(--input-bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.75rem;font-family:inherit;outline:none;">' +
            '<button onclick="sendGifUrl()" style="padding:6px 12px;background:var(--accent);color:#fff;border:none;border-radius:8px;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">Send</button>' +
        '</div>';

    document.body.appendChild(picker);
    document.getElementById('gifSearchInput').focus();
};

var _gifSearchTimer = null;
window.searchGifs = function(query) {
    if (_gifSearchTimer) clearTimeout(_gifSearchTimer);
    var el = document.getElementById('gifResults');
    if (!el) return;
    if (!query || query.length < 2) {
        el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Type to search</div>';
        return;
    }
    // Track GIF search use for Search Sleuth badge
    try { var _ss = typeof safeJSON === 'function' ? safeJSON('btc_searches_used', []) : JSON.parse(localStorage.getItem('btc_searches_used') || '[]'); if (_ss.indexOf('gif') === -1) { _ss.push('gif'); localStorage.setItem('btc_searches_used', JSON.stringify(_ss)); } } catch(e) {}
    var input = document.getElementById('gifSearchInput');
    if (input && input.value !== query) input.value = query;
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Searching...</div>';

    _gifSearchTimer = setTimeout(function() {
        // Tenor v2 API — requires Tenor API enabled on the Google Cloud project
        // Proxy via Firebase callable — keeps API key server-side, works on all devices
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
                    html += '<img src="' + url + '" onclick="previewGifBeforeSend(\'' + fullUrl.replace(/[\\'"]/g, "") + '\')" style="width:100%;border-radius:8px;cursor:pointer;object-fit:cover;height:100px;transition:0.15s;" loading="lazy" onmouseover="this.style.transform=\'scale(1.05)\'" onmouseout="this.style.transform=\'scale(1)\'">';
                }
                el.innerHTML = html || '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">No GIFs found</div>';
            })
            .catch(function() {
                el.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--text-faint);font-size:0.8rem;padding:20px;">Search failed — try pasting a URL instead</div>';
            });
    }, 400);
};

window.previewGifBeforeSend = function(url) {
    if (!url) return;
    // Close the GIF picker
    var picker = document.getElementById('gifPicker');
    if (picker) picker.remove();
    // Stage like image preview
    window._chatPendingImage = url;
    window._chatPendingIsGif = true;
    var old = document.getElementById('chatImagePreview');
    if (old) old.remove();
    var preview = document.createElement('div');
    preview.id = 'chatImagePreview';
    preview.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 12px;background:rgba(99,102,241,0.08);border:1px solid rgba(99,102,241,0.3);border-radius:10px;margin-bottom:6px;';
    preview.innerHTML =
        '<img src="' + url + '" style="width:48px;height:48px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">' +
        '<div style="flex:1;min-width:0;"><div style="color:var(--text);font-size:0.8rem;font-weight:600;">GIF ready</div><div style="color:var(--text-faint);font-size:0.7rem;">Press Send to share</div></div>' +
        '<button onclick="cancelImagePreview()" style="background:none;border:none;color:var(--text-faint);font-size:1rem;cursor:pointer;padding:4px;">✕</button>';
    var containers = document.querySelectorAll('#globalChatInput');
    containers.forEach(function(inp) {
        var wrap = inp.closest('div');
        if (wrap && wrap.parentElement) {
            wrap.parentElement.insertBefore(preview.cloneNode(true), wrap);
        }
    });
};

window.enlargeChatImage = function(src) {
    var old = document.getElementById('chatImageLightbox');
    if (old) { old.remove(); return; }
    var lb = document.createElement('div');
    lb.id = 'chatImageLightbox';
    lb.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,0.92);display:flex;align-items:center;justify-content:center;padding:20px;cursor:pointer;';
    lb.onclick = function() { lb.remove(); };
    var img = document.createElement('img');
    img.src = src;
    img.style.cssText = 'max-width:95%;max-height:90vh;border-radius:12px;object-fit:contain;box-shadow:0 8px 40px rgba(0,0,0,0.5);pointer-events:none;';
    lb.appendChild(img);
    document.body.appendChild(lb);
};

window.sendGifMessage = function(url, caption) {
    if (!url) return;
    if (!isAllowedChatMediaUrl(url)) {
        if (typeof showToast === 'function') showToast('GIF source not allowed');
        return;
    }
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showToast === 'function') showToast('Sign in to send GIFs!');
        return;
    }
    var username = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : null;
    if (!username) { if (typeof showToast === 'function') showToast('Set a username first!'); return; }

    // Rate limit
    var now = Date.now();
    if (now - _lastSendTime < RATE_LIMIT_MS) {
        if (typeof showToast === 'function') showToast('Slow down!');
        return;
    }
    _lastSendTime = now;

    // Build message data
    var msgData = {
        uid: auth.currentUser.uid,
        name: username,
        text: url,
        isGif: true,
        isNachoAuto: false,
        ts: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.faction) msgData.faction = currentUser.faction;
    var _gifCaption = caption ? String(caption).trim().slice(0, 300) : '';
    if (_gifCaption) msgData.caption = _gifCaption;

    // Include reply if active
    var replyToId = _replyTo && _replyTo._id ? String(_replyTo._id) : '';
    if (_replyTo) {
        msgData.replyTo = _replyTo._id;
        msgData.replyToName = _replyTo.name;
        msgData.replyToText = _replyTo.text;
        _replyTo = null;
        var banner = _gcActiveEl('chatReplyBanner');
        if (banner) banner.style.display = 'none';
    }

    sendWithFreshUsername(function(name) {
        msgData.name = name;
        username = name;
        return db.collection(CHAT_COLLECTION).add(msgData);
    }, username, function(docRef) {
        if (docRef && docRef.id && typeof window._noteTodayChatPosted === 'function') window._noteTodayChatPosted();
        if (docRef && docRef.id && typeof window._maybeClaimSayHi === 'function') window._maybeClaimSayHi(docRef.id);
        if (replyToId && docRef && docRef.id) _maybeClaimReplyBonus(docRef.id);
    }, function(e) {
        if (typeof showToast === 'function') showToast('Failed to send GIF');
    });

    // Close picker
    var picker = document.getElementById('gifPicker');
    if (picker) picker.remove();
};

window.sendGifUrl = function() {
    var input = document.getElementById('gifUrlInput');
    if (!input || !input.value.trim()) return;
    var url = input.value.trim();
    if (!IMG_REGEX.test(url)) {
        if (typeof showToast === 'function') showToast('Must be a direct image URL (.gif, .png, .jpg, .webp)');
        return;
    }
    if (!isAllowedChatMediaUrl(url)) {
        if (typeof showToast === 'function') showToast('Only Firebase Storage and Tenor URLs are allowed');
        return;
    }
    previewGifBeforeSend(url);
};

// ---- Emoji Picker (for message input) ----
var EMOJI_CATEGORIES = {
    'Smileys': ['😀','😁','😂','🤣','😃','😄','😅','😆','😇','😉','😊','😋','😌','😍','😎','😏','😐','😑','😒','😓','😔','😕','😖','😗','😘','😙','😚','😛','😜','😝','😞','😟','😠','😡','😢','😤','😥','😦','😧','😨','😩','😪','😫','😬','😭','😮','😯','😰','😱','😲','😳','😴','😵','😶','😷','🥰','🥺','🤩','🥳','🤔','🤭','🤫','🤯','🤪','🥴','🤤','🤧','🤡','🤢','🤬','🤮','🤗','💀','☠️','👻','😈','👿','🙈','🙉','🙊','💩','🤖','🫠','🫣','🫤','🫡','🥹','🫨','🙃','🤐','🥱','🤥','🫢','🫥','🤓','🧐','🤑','😼','👾','🫦','🥸','😺','😸','😹','😻','😾','😿','🙀'],
    'Gestures': ['👍','👎','👏','🙌','🤲','🤝','🤜','🤛','✊','👊','🫡','💪','🙏','🫶','👀','🫂','🤷','🤦','✌️','🤘','🤙','👌','🤌','🤏','🫰','🖕','👋','🤚','🖐️','✋','🖖','👈','👉','👆','👇','☝️','🤞','🫵','💅','👑','😘','💋','🦶','🦵','🦾','🦿','🧠','👁️','👂','👃','🫀','🫁','🦷','🦴','👣','🧑','👦','👧','👩','👨','🧒','👶','🧓','👴','👵','🧏','💆','💇','🧖','🧗','🤸','⛹️','🤺','🏇','🧘','🕺','💃','🏃','🚶','🧍','🧎','🧑‍🤝‍🧑','👫','👬','👭','👨‍👩‍👦','👨‍👩‍👧','🫂'],
    'Bitcoin': ['₿','⚡','⛏️','🔑','🗝️','🧡','💎','🚀','🐋','🦁','🐂','🐻','📈','📉','🪙','🛡️','🔒','💰','🏦','💸','📊','🏴','🧮','🌐','🦅','🐝','🦌','🏆','🎯','💡','🔭','🧪','🔧','🔨','📜','🧾','💾','📡','🌋','🗺️','⛓️','🏛️','🌍','🌎','🌏','🕊️','⚖️','🗳️','🧩','🪨','⛰️','🏔️','🌄','🌅','🌃','🏙️','🎆','🎇','🪬','🫧','🧊','🪞','🪟','🛋️','🪑','🚪','🧸','🏧','🤑','📲','🖥️','⌚','📡','🔋','🪫','💡','🔦','🕯️','🪔','🧨','🪅','🎎'],
    'Animals': ['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐙','🦑','🦀','🦞','🐡','🐠','🐟','🐬','🐳','🐋','🦈','🐊','🐅','🐆','🦓','🦍','🐘','🦛','🦏','🐪','🦒','🦘','🐃','🐎','🐖','🐏','🐑','🦙','🐐','🦌','🐕','🐩','🐈','🐓','🦃','🦤','🦚','🦜','🦢','🦩','🕊️','🐇','🦝','🦨','🦡','🦦','🦥','🐁','🐿️','🦔','🐉','🐲','🐸','🦎','🐍','🦕','🦖','🦎','🐊','🐢','🦋','🐛','🐝','🐞','🐜','🦟','🦗','🦂','🦠','🌿','🍀','🌱','🌲','🌳','🌴','🌵','🍁','🍂','🍃','🌾','🌸','🌺','🌻','🌹','🌷','💐','🌼','🪷','🪻','🍄','🪸','🐾'],
    'Food': ['🍎','🍊','🍋','🍇','🍓','🫐','🍒','🍑','🥭','🍍','🥥','🥝','🍅','🥑','🍆','🥔','🥕','🌽','🌶️','🥦','🧄','🧅','🥜','🌰','🍞','🥐','🥖','🥨','🧀','🥚','🍳','🥞','🧇','🥓','🥩','🍗','🍖','🌭','🍔','🍟','🍕','🌮','🌯','🥙','🧆','🍿','🍱','🍙','🍚','🍛','🍜','🍝','🍣','🍤','🍥','🥮','🍡','🥟','🍦','🍧','🍨','🍩','🍪','🎂','🍰','🧁','🍫','🍬','🍭','🍮','🍯','🍼','🥛','☕','🫖','🍵','🍶','🍾','🍷','🍸','🍹','🍺','🍻','🥂','🥤','🧋','🧃','🧉','🫗','🍽️','🥄','🍴','🔪','🫙','🏺','🍏','🫒','🥗','🫕','🥘','🫔','🥫','🧂'],
    'Travel': ['🚗','🚕','🚙','🚌','🚎','🏎️','🚓','🚑','🚒','🚐','🚚','🚛','🚜','🛻','🚲','🛴','🛵','🏍️','✈️','🛫','🛬','🛩️','💺','🚁','🛸','🚀','⛵','🚤','🛥️','🛳️','⛴️','🚢','🚂','🚆','🚇','🚊','🚉','🚞','🚋','🚃','🚄','🚅','🚈','🚝','🪂','🏖️','🏕️','🏜️','🏝️','🏔️','⛰️','🌋','🗺️','🧭','🗼','🗽','⛪','🕌','🕍','⛩️','🏯','🏰','🌉','🌃','🌆','🌇','🌉','🌌','🌄','🌅','🌠','🎑','🎆','🎇','🗾','🏞️','🛤️','🛣️','🏗️','🏠','🏡','🏢','🏣','🏤','🏥','🏦','🏨','🏩','🏪','🏫','🏭','🌐','🗺️','🧳','🎒','☂️','⛱️','🪁','⛳','🎣','🏄','🚣','🏊','🤽','🧗','🚵','🚴','🛷','⛷️','🏂','🪂'],
    'Symbols': ['❓','❔','❕','❗','‼️','⁉️','💬','💭','🗨️','🗯️','💢','💥','💦','💨','🕳️','🔴','🟠','🟡','🟢','🔵','🟣','🟤','⚫','⚪','🔶','🔷','🔸','🔹','🔺','🔻','💠','🔘','🔲','🔳','▪️','▫️','◾','◽','◼️','◻️','⬛','⬜','🟥','🟧','🟨','🟩','🟦','🟪','🟫','⭕','✖️','➕','➖','➗','♾️','💲','💱','™️','©️','®️','〰️','➰','➿','🔅','🔆','📶','🔔','🔕','🔇','🔈','🔉','🔊','📢','📣','🔐','🔓','🔏','🚫','⛔','🚳','🚭','🚯','🚱','🚷','🔞','☢️','☣️','⚠️','🆘','🆗','🆙','🆒','🆕','🆓','🆚','✴️','🅰️','🅱️','🆑','🏁','🚩','🎌','🏴','🏳️','❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','🩷','🩶','🩵','❤️‍🔥','❤️‍🩹','💕','💞','💓','💗','💖','💘','💝','🫀','♠️','♥️','♦️','♣️','♟️','🔱','⚜️','🔰','♻️','✅','❌','☑️','✔️','⬆️','⬇️','➡️','⬅️','↗️','↘️','↙️','↖️','↕️','↔️','🔄'],
    'Objects': ['🔥','💯','🎉','🎊','🎈','🎀','🏅','🥇','🥈','🥉','🎯','✨','🌟','⭐','💫','❌','✅','☑️','✔️','🔄','♾️','🎵','🎶','🎸','🎹','🥁','🎤','🎧','📱','💻','🖥️','⌨️','🖱️','🎮','🕹️','🎲','♟️','🎭','📚','📖','📝','✏️','🖊️','🖋️','📌','📎','🗺️','🍿','🌈','🚨','🌙','☀️','🌊','🔮','💊','🧲','🪄','🧿','🎪','🌧️','⛈️','❄️','☃️','⛄','🌛','🌜','🌚','🌝','🌞','☀️','🌤️','⛅','☁️','🏆','🥊','⚽','🏀','🏈','⚾','🎾','🏐','🏓','⛳','🏋️','🤼','⛷️','🏂','🎿','🛹','🎱','🏆','🎽','🪃','🎣','🤿','🪁','🎯','🎳','🏒','🥍','🏑','🏏','🪀','🥅','🎖️','🏵️','🎗️','🎫','🎫','🎪','🤹','🎠','🎡','🎢','🎭','🎨','🖼️','🎬','🎞️','📷','📸','📹','🎥','📽️','📺','📻','🎙️','🎚️','🎛️','🧸','🪆','🪅','🪩','🪬','🧩','🔑','🗝️','🔒','🔓','💡','🔦','🕯️','🪔','🧯','🛢️','💰','💳','💵','💴','💶','💷','💸','🏧','🧾','🪙','📦','🎁','🎀','🎊','🎉','🎈','🪁','🧨','🧧','🎐','🎑','🎋','🎍','🎎','🎏','🎁','🛍️','🛒','🎒','🧳','👜','👝','🎩','🧢','👒','🪖','⛑️','🥽','👓','🕶️','🧣','🧤','🧥','🥻','👔','👕','👖','👗','👘','👙','🩱','🩲','🩳','👚','👛','💄','💍','💎','👒','🎓','🏴']
};
// The message-input picker adds a final Custom tab. Reactions keep the
// unicode-only set, since reaction keys are validated as plain emoji.
var EMOJI_INPUT_CATEGORIES = Object.assign({}, EMOJI_CATEGORIES, { Custom: Object.keys(CUSTOM_EMOJIS).map(function(id) { return ":" + id + ":"; }) });

// Flat emoji search index: [emoji, keywords]
var EMOJI_SEARCH_INDEX = [
    ['😀','grinning happy smile face'],['😂','joy laugh crying face'],['🤣','rolling floor laughing lmao'],['😊','blush smile happy'],['😍','heart eyes love'],['🥰','smiling hearts love'],['😎','sunglasses cool'],['🤔','thinking hmm'],['😭','loudly crying sad'],['😱','scream shocked'],['😤','steam nose angry'],['😡','angry mad rage'],['💀','skull dead'],['🙈','see no evil monkey'],['💩','poop shit'],['🤡','clown joke'],['😈','smiling devil evil'],['👻','ghost spooky'],['🤖','robot'],['🥺','pleading cute'],['🤩','star struck wow'],['😴','sleeping tired'],['🥳','party hat celebrate'],['🤯','mind blown explode'],['😇','angel halo good'],['🥴','woozy drunk dizzy'],['😬','grimace awkward'],['🫠','melting face'],['🫣','peeking eye'],['❤️‍🔥','heart fire love passion'],
    ['👍','thumbs up like approve'],['👎','thumbs down dislike'],['👏','clap applause'],['🙌','raise hands celebrate'],['🙏','pray thanks please'],['💪','muscle strong flex'],['🤝','handshake deal'],['👀','eyes look see watching'],['🤷','shrug whatever'],['🤦','facepalm smh'],['🫶','heart hands love'],['🫂','hug embrace'],['✌️','peace victory'],['🤌','italian hand pinch'],['👌','ok perfect'],['🤞','fingers crossed luck'],['🫵','point you'],['👋','waving hand wave hi hello'],
    ['₿','bitcoin btc'],['⚡','lightning fast zap bolt'],['🚀','rocket moon launch'],['💎','diamond gem'],['🔑','key access'],['💰','money bag rich'],['💸','money wings spend'],['📈','chart up trend bull'],['📉','chart down bear'],['⛏️','pickaxe mining'],['🏆','trophy win champion'],['🌐','globe world internet'],['🔒','lock secure'],['🪙','coin money'],['🦌','deer nacho'],['🦁','lion king'],['🐂','bull ox'],['🐋','whale'],['🐻','bear'],
    ['🔥','fire hot trending'],['💯','100 percent perfect'],['✨','sparkle star magic'],['🎉','party celebrate tada'],['⭐','star favorite'],['🌟','glowing star shine'],['❤️','red heart love'],['💔','broken heart sad'],['✅','check mark done correct'],['❌','cross wrong no'],['🔄','refresh cycle repeat'],['♾️','infinity forever'],['🎵','music note'],['🎮','video game controller'],['🎲','dice game random'],['📚','books read study'],['🍕','pizza food'],['🍺','beer drink cheers'],['☕','coffee hot drink'],['🌈','rainbow colors'],['⚽','soccer football'],['🏀','basketball'],['🎯','dart target goal'],
    ['💯','100 perfect score'],['🎊','confetti party'],['🥇','gold medal first place'],['🥈','silver second'],['🥉','bronze third'],['💫','dizzy star spin'],['🧡','orange heart'],['💛','yellow heart'],['💚','green heart'],['💙','blue heart'],['💜','purple heart'],['🖤','black heart'],['🤍','white heart'],['🤎','brown heart'],
    ['😋','yum delicious eating'],['😏','smirk'],['🥹','holding back tears emotional'],['🤫','shush quiet secret'],['🤭','hand over mouth giggle'],['🙃','upside down sarcasm'],['😑','expressionless'],['😶','no mouth silent'],['😮','open mouth surprise'],['🤐','zipper mouth secret'],['🧐','monocle detective curious'],['🤓','nerd glasses smart'],['😪','sleepy'],['😵','dizzy spiral'],
    ['🐶','dog puppy'],['🐱','cat kitten'],['🐭','mouse'],['🐰','rabbit bunny'],['🦊','fox'],['🐻','bear'],['🐼','panda'],['🐨','koala'],['🐯','tiger'],['🦁','lion king'],['🐮','cow'],['🐷','pig'],['🐸','frog'],['🐙','octopus'],['🦑','squid'],['🐬','dolphin'],['🐳','whale spout'],['🐋','whale'],['🦈','shark'],['🐊','crocodile'],['🐅','tiger leopard'],['🦓','zebra'],['🦍','gorilla'],['🐘','elephant'],['🦒','giraffe'],['🐎','horse'],['🐕','dog'],['🐩','poodle dog'],['🐈','cat'],['🦋','butterfly'],['🐝','bee honey'],['🐞','ladybug'],['🦗','cricket bug'],['🌸','cherry blossom'],['🌺','hibiscus'],['🌻','sunflower'],['🌹','rose'],['🌷','tulip'],['🍀','four leaf clover luck'],['🌿','herb plant'],['🌱','seedling sprout'],['🌲','tree'],['🌴','palm tree'],['🍁','maple leaf autumn'],['🐾','paw prints animal'],
    ['🍕','pizza'],['🍔','burger hamburger'],['🍟','fries'],['🌮','taco'],['🌯','burrito wrap'],['🍣','sushi'],['🍜','noodles ramen'],['🍝','pasta spaghetti'],['🍛','curry rice'],['🍱','bento box'],['🍰','cake slice'],['🎂','birthday cake'],['🧁','cupcake'],['🍩','donut'],['🍪','cookie'],['🍫','chocolate'],['🍦','ice cream'],['🍕','pizza'],['🥗','salad'],['🥘','paella stew'],['🍳','egg frying pan'],['🥞','pancakes'],['🧇','waffle'],['🥓','bacon'],['🍗','chicken drumstick'],['🍖','meat bone'],['🧀','cheese'],['🥑','avocado'],['🍎','apple'],['🍊','orange'],['🍋','lemon'],['🍇','grapes'],['🍓','strawberry'],['🍒','cherry'],['🍑','peach'],['🍍','pineapple'],['🥭','mango'],['🍌','banana'],['🥝','kiwi'],['☕','coffee'],['🍵','tea'],['🍺','beer'],['🍻','beers cheers'],['🥂','champagne toast'],['🍷','wine'],['🧃','juice box'],['🧋','boba bubble tea'],['🥤','drink soda'],['🍼','baby bottle milk'],
    ['✈️','airplane flight travel'],['🚀','rocket launch'],['🚗','car drive'],['🚕','taxi cab'],['🚌','bus'],['🚂','train'],['🚇','subway metro'],['🚢','ship cruise'],['⛵','sailboat'],['🚁','helicopter'],['🏖️','beach summer vacation'],['🏕️','camping tent'],['🏝️','island tropical'],['🏔️','mountain snow'],['⛰️','mountain hiking'],['🗺️','map travel'],['🧭','compass direction'],['🗼','eiffel tower paris'],['🗽','statue of liberty new york'],['🏰','castle'],['🏯','japanese castle'],['🌉','bridge night city'],['🌃','night city stars'],['🌆','city sunset'],['🌇','sunset city'],['🌌','galaxy milky way'],['🌄','sunrise mountain'],['🌅','sunrise beach'],['🌠','shooting star'],['🎆','fireworks'],['🎇','sparkler'],['🧳','suitcase luggage travel'],['🎒','backpack'],['🗾','japan map'],['🌐','globe world'],['🛤️','railway track'],['🛣️','highway road'],['🏞️','national park'],['🏜️','desert'],['🌋','volcano'],['⛱️','beach umbrella'],
    // Gestures & people
    ['👶','baby infant'],['👦','boy child'],['👧','girl child'],['👩','woman female'],['👨','man male'],['🧑','person'],['🧓','older adult'],['👴','old man grandpa'],['👵','old woman grandma'],['🧙','wizard mage'],['🧛','vampire'],['🧟','zombie'],['🧜','mermaid'],['🧝','elf'],['🧞','genie'],['🧚','fairy'],['💆','face massage relax'],['💇','haircut'],['🚶','walking'],['🧍','standing person'],['🧎','kneeling'],['🏃','running'],['🤸','cartwheel gymnastics'],['🏋','weightlifting gym'],['🤾','handball'],['🧘','yoga meditation calm'],
    // Symbols
    ['❓','question mark ask what huh'],['❔','question mark white'],['❕','exclamation white'],['❗','exclamation mark important'],['‼️','double exclamation'],['⁉️','exclamation question'],['💬','speech bubble chat message'],['💭','thought bubble thinking'],['🗨️','speech balloon'],['💢','anger'],['💥','collision explosion boom'],['💦','sweat water drops'],['💨','dash wind'],['🔕','muted bell no sound'],['🔔','bell notification alert'],['🔇','muted speaker'],['🔈','speaker low'],['🔉','speaker medium'],['🔊','speaker loud volume'],['📢','loudspeaker announcement'],['📣','megaphone'],['🔇','mute silent'],['🔕','no bell'],['🔴','red circle'],['🟠','orange circle'],['🟡','yellow circle'],['🟢','green circle'],['🔵','blue circle'],['🟣','purple circle'],['⚫','black circle'],['⚪','white circle'],['🔶','orange diamond large'],['🔷','blue diamond large'],['🔸','orange diamond small'],['🔹','blue diamond small'],['🔺','red triangle up'],['🔻','red triangle down'],['⭕','circle hollow'],['✖️','multiply cross x'],['➕','plus add'],['➖','minus subtract'],['➗','divide'],['💠','diamond blue'],['🔘','radio button'],['🔲','black square'],['🔳','white square'],['▪️','small black square'],['▫️','small white square'],['◾','medium small black'],['◽','medium small white'],['◼️','medium black'],['◻️','medium white'],['⬛','large black'],['⬜','large white'],['🟥','red square'],['🟧','orange square'],['🟨','yellow square'],['🟩','green square'],['🟦','blue square'],['🟪','purple square'],['🟫','brown square'],['⭕','large circle'],['⚠️','warning caution alert'],['🆘','sos help emergency'],['🆒','cool'],['🆓','free'],['🆕','new'],['🆙','up'],['🆚','vs versus'],['🈵','no vacancy full'],['🉐','bargain'],['🚫','no prohibited banned'],['⛔','no entry stop'],['🚳','no bikes'],['🚯','no littering'],['🚱','non-potable water'],['🔞','no underage adults only'],['📵','no phones'],['☢️','radioactive'],['☣️','biohazard'],['🏁','checkered flag race finish'],['🚩','red flag'],['🎌','crossed flags'],['🏴','black flag'],['🏳️','white flag'],['🏳️‍🌈','rainbow flag pride'],
    // Objects extra
    ['🌸','cherry blossom flower'],['🌺','hibiscus flower'],['🌻','sunflower'],['🌹','rose flower'],['🌷','tulip'],['☘️','shamrock clover lucky'],['🍀','four leaf clover luck'],['🌿','herb plant green'],['🌱','seedling sprout'],['🌲','evergreen tree'],['🌴','palm tree'],['🍁','maple leaf fall autumn'],['🦋','butterfly'],['🐝','bee honey'],['🌦️','sun rain weather'],['⛈️','thunderstorm lightning'],['❄️','snowflake cold winter'],['⛄','snowman'],['🌊','wave ocean water'],['🌙','crescent moon night'],['🌛','moon face'],['🌝','full moon face'],['🌞','sun face'],['🌤️','partly cloudy'],['☁️','cloud'],['🌧️','rain'],['🌈','rainbow'],['⛅','partly cloudy'],['🌡️','thermometer temperature'],['💧','droplet water'],['🔥','fire hot'],
];


var EMOJI_RECENT_MAX = 5;
var EMOJI_RECENT_STORE_CAP = 40;
function _emojiRecentUid() {
    try {
        if (typeof auth !== 'undefined' && auth && auth.currentUser && auth.currentUser.uid) {
            return String(auth.currentUser.uid).slice(0, 128);
        }
    } catch (e) {}
    return 'signed-out';
}
function _emojiRecentKey() {
    return 'bqEmojiRecent:v1:' + _emojiRecentUid();
}
function _emojiRecentRead() {
    try {
        if (typeof localStorage === 'undefined' || !localStorage) return {};
        var raw = localStorage.getItem(_emojiRecentKey());
        var data = raw ? JSON.parse(raw) : {};
        if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
        return data;
    } catch (e) { return {}; }
}
function _emojiRecentWrite(data) {
    try {
        if (typeof localStorage === 'undefined' || !localStorage) return;
        localStorage.setItem(_emojiRecentKey(), JSON.stringify(data));
    } catch (e) {}
}
function _emojiRecordUse(emoji) {
    if (typeof emoji !== 'string' || !emoji || emoji.length > 32) return;
    var data = _emojiRecentRead();
    var row = data[emoji] || { n: 0, t: 0 };
    row.n = (Number(row.n) || 0) + 1;
    row.t = Date.now();
    data[emoji] = row;
    var keys = Object.keys(data);
    if (keys.length > EMOJI_RECENT_STORE_CAP) {
        keys.sort(function(a, b) {
            var da = data[a], db = data[b];
            if (da.n !== db.n) return da.n - db.n;
            return (da.t || 0) - (db.t || 0);
        });
        var drop = keys.length - EMOJI_RECENT_STORE_CAP;
        for (var i = 0; i < drop; i++) delete data[keys[i]];
    }
    _emojiRecentWrite(data);
}
function _emojiRecentTop(limit) {
    var n = limit || EMOJI_RECENT_MAX;
    var data = _emojiRecentRead();
    return Object.keys(data).sort(function(a, b) {
        var da = data[a], db = data[b];
        if ((db.n || 0) !== (da.n || 0)) return (db.n || 0) - (da.n || 0);
        return (db.t || 0) - (da.t || 0);
    }).slice(0, n);
}
function _emojiPickerCats(includeCustom) {
    var keys = includeCustom ? Object.keys(EMOJI_INPUT_CATEGORIES) : Object.keys(EMOJI_CATEGORIES);
    return ['Recent'].concat(keys);
}
function _emojiTabIcon(cat) {
    if (cat === 'Recent') return '🕒';
    if (cat === 'Smileys') return '😀';
    if (cat === 'Gestures') return '🤝';
    if (cat === 'Bitcoin') return '<span style="background:#f7931a;color:#fff;border-radius:50%;width:1.3em;height:1.3em;display:inline-flex;align-items:center;justify-content:center;font-size:0.8em;font-weight:900;line-height:1;">₿</span>';
    if (cat === 'Animals') return '🐾';
    if (cat === 'Food') return '🍔';
    if (cat === 'Travel') return '🌍';
    if (cat === 'Symbols') return '💬';
    if (cat === 'Objects') return '🎁';
    if (cat === 'Custom') return (typeof _customEmojiImg === 'function' ? _customEmojiImg('btc') : '✨');
    return '✨';
}
function _emojiSearchMatches(query) {
    var q = (query || '').trim().toLowerCase();
    if (!q) return [];
    var results = [];
    var seen = {};
    function _emojiEntryOk(entry) {
        return !!(entry && typeof entry[0] === 'string' && typeof entry[1] === 'string');
    }
    EMOJI_SEARCH_INDEX.forEach(function(entry) {
        if (!_emojiEntryOk(entry)) return;
        var e = entry[0], kw = entry[1];
        if (!seen[e] && kw.indexOf(q) !== -1) { results.push(e); seen[e] = true; }
    });
    if (typeof CUSTOM_EMOJIS !== 'undefined') {
        Object.keys(CUSTOM_EMOJIS).forEach(function(id) {
            var sc = ':' + id + ':';
            var kws = (CUSTOM_EMOJIS[id] && CUSTOM_EMOJIS[id].keywords) || '';
            if (!seen[sc] && (id.indexOf(q) !== -1 || String(kws).indexOf(q) !== -1)) { results.push(sc); seen[sc] = true; }
        });
    }
    var cats = (typeof EMOJI_INPUT_CATEGORIES !== 'undefined') ? EMOJI_INPUT_CATEGORIES : EMOJI_CATEGORIES;
    Object.keys(cats || {}).forEach(function(cat) {
        (cats[cat] || []).forEach(function(e) {
            if (!seen[e] && e.toLowerCase().indexOf(q) !== -1) { results.push(e); seen[e] = true; }
        });
    });
    EMOJI_SEARCH_INDEX.forEach(function(entry) {
        if (!_emojiEntryOk(entry)) return;
        var e = entry[0], kw = entry[1];
        if (!seen[e]) {
            var words = kw.split(' ');
            for (var i = 0; i < words.length; i++) {
                if (words[i].indexOf(q) === 0) { results.push(e); seen[e] = true; break; }
            }
        }
    });
    return results;
}
window._emojiRecordUse = _emojiRecordUse;
window._emojiRecentTop = _emojiRecentTop;
window._emojiSearchMatches = _emojiSearchMatches;
window._emojiPickerCats = _emojiPickerCats;

window.showEmojiPicker = function() {
    var old = document.getElementById('gcEmojiPicker');
    if (old) { old.remove(); return; }

    var picker = document.createElement('div');
    picker.id = 'gcEmojiPicker';
    var _isDark = document.body.getAttribute('data-theme') !== 'light';
    picker.style.cssText = 'position:fixed;bottom:var(--above-fab, 120px);left:50%;transform:translateX(-50%);z-index:260000;background:' + (_isDark ? '#1a1a2e' : '#f0f0f5') + ';border:1px solid var(--border);border-radius:16px;padding:12px;width:90%;max-width:340px;max-height:360px;display:flex;flex-direction:column;overflow:visible;box-shadow:0 8px 32px rgba(0,0,0,0.4);';

    var cats = _emojiPickerCats(true);
    // Search bar
    var searchHtml = '<div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">' +
        '<input id="emojiSearchInput" type="text" placeholder="🔍 Search emojis..." autocomplete="off" ' +
        'style="flex:1;padding:7px 10px;background:var(--input-bg,rgba(255,255,255,0.07));border:1px solid var(--border);border-radius:10px;color:var(--text);font-size:0.85rem;font-family:inherit;outline:none;" ' +
        'oninput="window._emojiSearch(this.value)">' +
        '<button onclick="document.getElementById(\'gcEmojiPicker\').remove()" style="padding:4px 8px;background:none;border:none;color:var(--text-faint);font-size:1rem;cursor:pointer;flex-shrink:0;">&#x2715;</button>' +
        '</div>';
    // Category tabs (Recent is first)
    var tabHtml = '<div id="emojiTabBar" style="display:flex;gap:2px;margin-bottom:8px;overflow-x:auto;overflow-y:visible;padding:3px 0 3px 0;">';
    cats.forEach(function(cat, i) {
        var label = _emojiTabIcon(cat);
        tabHtml += '<button onclick="window._switchEmojiTab(\'' + cat + '\')" id="emojiTab_' + i + '" style="padding:6px 10px;font-size:1rem;cursor:pointer;background:' + (i === 0 ? 'var(--accent-bg)' : 'none') + ';border:1px solid ' + (i === 0 ? 'var(--accent)' : 'var(--border)') + ';border-radius:10px;flex-shrink:0;touch-action:manipulation;" title="' + cat + '">' + label + '</button>';
    });
    tabHtml += '</div>';

    picker.innerHTML = searchHtml + tabHtml + '<div id="emojiGrid" style="display:flex;flex-wrap:wrap;gap:2px;overflow-y:auto;max-height:220px;justify-content:center;"></div>';

    // Auto-focus search on desktop after picker opens
    setTimeout(function() { var si = document.getElementById('emojiSearchInput'); if (si && window.innerWidth > 600) si.focus(); }, 120);
    var chatWrap = _gcActiveInput();
    if (chatWrap) {
        var container = chatWrap.closest('[style*="flex-shrink"]') || chatWrap.parentElement.parentElement.parentElement;
        container.insertBefore(picker, container.firstChild);
    } else {
        document.body.appendChild(picker);
    }

    window._switchEmojiTab(cats[0]);
};

window._switchEmojiTab = function(cat) {
    var grid = document.getElementById('emojiGrid');
    if (!grid) return;
    // Clear search input when switching tabs
    var si = document.getElementById('emojiSearchInput');
    if (si) si.value = '';
    var emojis = (cat === 'Recent') ? _emojiRecentTop(EMOJI_RECENT_MAX) : (EMOJI_INPUT_CATEGORIES[cat] || []);
    var html = '';
    emojis.forEach(function(e) {
        html += '<button onclick="window._insertEmoji(\'' + e + '\')" style="padding:6px;font-size:1.3rem;cursor:pointer;background:none;border:none;border-radius:8px;transition:0.1s;touch-action:manipulation;line-height:1;" onmouseover="this.style.background=\'rgba(255,255,255,0.1)\'" onmouseout="this.style.background=\'none\'">' + renderCustomEmojis(e) + '</button>';
    });
    var emptyMsg = (cat === 'Recent')
        ? 'Use emojis to fill your Recent tab'
        : 'No emojis here';
    grid.innerHTML = html || '<div style="color:var(--text-faint);font-size:0.8rem;padding:20px;text-align:center;">' + emptyMsg + '</div>';

    // Update tab styles
    var cats = _emojiPickerCats(true);
    cats.forEach(function(c, i) {
        var tab = document.getElementById('emojiTab_' + i);
        if (tab) {
            tab.style.background = (c === cat) ? 'var(--accent-bg)' : 'none';
            tab.style.borderColor = (c === cat) ? 'var(--accent)' : 'var(--border)';
            tab.style.opacity = '1';
        }
    });
};

window._emojiSearch = function(query) {
    var grid = document.getElementById('emojiGrid');
    if (!grid) return;
    var q = (query || '').trim().toLowerCase();
    if (!q) {
        // Restore first tab on empty search
        window._switchEmojiTab(_emojiPickerCats(true)[0]);
        var si = document.getElementById('emojiSearchInput');
        if (si) si.value = '';
        return;
    }
    var results = _emojiSearchMatches(q);
    var html = '';
    if (results.length === 0) {
        html = '<div style="color:var(--text-faint);font-size:0.82rem;padding:24px;text-align:center;">No results for "' + q + '"</div>';
    } else {
        results.forEach(function(e) {
            html += '<button onclick="window._insertEmoji(\'' + e + '\')" style="padding:6px;font-size:1.3rem;cursor:pointer;background:none;border:none;border-radius:8px;transition:0.1s;touch-action:manipulation;line-height:1;" onmouseover="this.style.background=\'rgba(255,255,255,0.1)\'" onmouseout="this.style.background=\'none\'">' + renderCustomEmojis(e) + '</button>';
        });
    }
    grid.innerHTML = html;
    // Dim all tabs to show search mode is active
    var cats = _emojiPickerCats(true);
    cats.forEach(function(c, i) {
        var tab = document.getElementById('emojiTab_' + i);
        if (tab) { tab.style.background = 'none'; tab.style.borderColor = 'var(--border)'; tab.style.opacity = '0.5'; }
    });
};

window._insertEmoji = function(emoji) {
    _emojiRecordUse(emoji);
    var input = _gcActiveInput();
    if (!input) return;
    var start = input.selectionStart || input.value.length;
    var end = input.selectionEnd || start;
    input.value = input.value.substring(0, start) + emoji + input.value.substring(end);
    input.focus();
    var newPos = start + emoji.length;
    input.setSelectionRange(newPos, newPos);
    // Update char counter
    var counter = _gcActiveEl('globalChatCharCount');
    if (counter) counter.textContent = input.value.length;
};

// ---- Image Upload ----
window.chatUploadImage = function() {
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showToast === 'function') showToast('Sign in to upload images!');
        return;
    }
    var username = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : null;
    if (!username) { if (typeof showToast === 'function') showToast('Set a username first!'); return; }

    var input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,.gif';
    input.style.display = 'none';
    input.onchange = function() {
        var file = input.files[0];
        if (!file) return;
        if (file.size > 10 * 1024 * 1024) {
            if (typeof showToast === 'function') showToast('Image too large (max 10MB)');
            return;
        }
        if (!file.type.startsWith('image/')) {
            if (typeof showToast === 'function') showToast('Only images are allowed');
            return;
        }

        // Stage image for preview (don't send yet)
        if (file.type === 'image/gif') {
            readAndPreview(file);
        } else {
            compressAndPreview(file);
        }
    };
    document.body.appendChild(input);
    input.click();
    setTimeout(function() { input.remove(); }, 60000);
};

// Stage image data for preview
window._chatPendingImage = null;      // dataURL (for preview display only)
window._chatPendingImageBlob = null;  // Blob/File (for Storage upload)
window._chatPendingImageType = null;  // mime type for upload

function compressAndPreview(file) {
    var reader = new FileReader();
    reader.onload = function(e) {
        var img = new Image();
        img.onload = function() {
            var canvas = document.createElement('canvas');
            var maxDim = 1200;
            var w = img.width, h = img.height;
            if (w > maxDim || h > maxDim) {
                if (w > h) { h = Math.round(h * maxDim / w); w = maxDim; }
                else { w = Math.round(w * maxDim / h); h = maxDim; }
            }
            canvas.width = w;
            canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            var dataUrl = canvas.toDataURL('image/jpeg', 0.65);
            // Also produce a Blob for Storage upload
            canvas.toBlob(function(blob) {
                window._chatPendingImageBlob = blob || null;
                window._chatPendingImageType = 'image/jpeg';
                showImagePreview(dataUrl);
            }, 'image/jpeg', 0.65);
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function readAndPreview(file) {
    // Used for GIFs/PNGs where we don't recompress. Keep the original File for upload.
    if (file.size > 5 * 1024 * 1024) {
        if (typeof showToast === 'function') showToast('Image too large. Max 5MB.');
        return;
    }
    var reader = new FileReader();
    reader.onload = function(e) {
        var dataUrl = e.target.result;
        window._chatPendingImageBlob = file;
        window._chatPendingImageType = file.type || 'image/png';
        showImagePreview(dataUrl);
    };
    reader.readAsDataURL(file);
}

function showImagePreview(dataUrl) {
    window._chatPendingImage = dataUrl;
    // Remove existing preview
    var old = document.getElementById('chatImagePreview');
    if (old) old.remove();
    // Insert preview above the input area
    var preview = document.createElement('div');
    preview.id = 'chatImagePreview';
    preview.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 12px;background:rgba(249,115,22,0.08);border:1px solid rgba(249,115,22,0.3);border-radius:10px;margin-bottom:6px;';
    preview.innerHTML =
        '<img src="' + dataUrl + '" style="width:48px;height:48px;object-fit:cover;border-radius:6px;border:1px solid var(--border);">' +
        '<div style="flex:1;min-width:0;"><div style="color:var(--text);font-size:0.8rem;font-weight:600;">📷 Image ready</div><div style="color:var(--text-faint);font-size:0.7rem;">Press Send to share</div></div>' +
        '<button onclick="cancelImagePreview()" style="background:none;border:none;color:var(--text-faint);font-size:1rem;cursor:pointer;padding:4px;">✕</button>';
    // Find the input container to insert before it
    var containers = document.querySelectorAll('#globalChatInput');
    containers.forEach(function(inp) {
        var wrap = inp.closest('div');
        if (wrap && wrap.parentElement) {
            wrap.parentElement.insertBefore(preview.cloneNode(true), wrap);
        }
    });
}

window.cancelImagePreview = function() {
    window._chatPendingImage = null;
    document.querySelectorAll('#chatImagePreview').forEach(function(el) { el.remove(); });
};

function sendImageMessage(dataUrl, caption, imgBlob, imgType) {
    if (!auth || !auth.currentUser) return;
    // C2: Validate data URL is actually an image (kept for safety; we now primarily use the Blob)
    if (dataUrl && dataUrl.startsWith('data:') && !dataUrl.startsWith('data:image/')) {
        if (typeof showToast === 'function') showToast('Invalid image format');
        return;
    }
    var username = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : 'Anon';
    var now = Date.now();
    if (now - _lastSendTime < RATE_LIMIT_MS) {
        if (typeof showToast === 'function') showToast('Slow down!');
        return;
    }
    _lastSendTime = now;

    // We need Firebase Storage to upload the image and get a real https URL.
    // Firestore rules require text to match ^https://.* for isGif messages.
    var storage = null;
    try { storage = firebase.storage(); } catch(e) {}
    if (!storage || !imgBlob) {
        if (typeof showToast === 'function') showToast('Image upload unavailable. Try again.');
        return;
    }

    var uid = auth.currentUser.uid;
    var ext = (imgType && imgType.indexOf('png') > -1) ? 'png'
            : (imgType && imgType.indexOf('gif') > -1) ? 'gif'
            : (imgType && imgType.indexOf('webp') > -1) ? 'webp'
            : 'jpg';
    var fileName = Date.now() + '_' + Math.random().toString(36).substr(2, 6) + '.' + ext;
    var ref = storage.ref('chat-images/' + uid + '/' + fileName);

    if (typeof showToast === 'function') showToast('Uploading image…');

    // Capture reply state now so it can't be mutated mid-upload
    var replyCopy = _replyTo ? {
        id: _replyTo._id, name: _replyTo.name, text: _replyTo.text
    } : null;
    if (_replyTo) {
        _replyTo = null;
        var banner = _gcActiveEl('chatReplyBanner');
        if (banner) banner.style.display = 'none';
    }

    ref.put(imgBlob, { contentType: imgType || 'image/jpeg' })
       .then(function(snap) { return snap.ref.getDownloadURL(); })
       .then(function(url) {
            var msgData = {
                uid: auth.currentUser.uid,
                name: username,
                text: url,
                isGif: true,
                isNachoAuto: false,
                ts: firebase.firestore.FieldValue.serverTimestamp()
            };
            if (caption) msgData.caption = caption;
            if (typeof currentUser !== 'undefined' && currentUser && currentUser.faction) msgData.faction = currentUser.faction;
            if (replyCopy) {
                msgData.replyTo = replyCopy.id;
                msgData.replyToName = replyCopy.name;
                msgData.replyToText = replyCopy.text;
            }

            return sendWithFreshUsername(function(name) {
                msgData.name = name;
                username = name;
                return db.collection(CHAT_COLLECTION).add(msgData);
            }, username, function(docRef) {
                if (typeof showToast === 'function') showToast('📷 Image sent!');
                if (docRef && docRef.id && typeof window._noteTodayChatPosted === 'function') window._noteTodayChatPosted();
                if (docRef && docRef.id && typeof window._maybeClaimSayHi === 'function') window._maybeClaimSayHi(docRef.id);
                if (replyCopy && replyCopy.id && docRef && docRef.id) _maybeClaimReplyBonus(docRef.id);
            }, function(e) {
                console.error('[Chat Image] Send failed:', e);
            });
        })
       .catch(function(e) {
            console.error('[Chat Image] Upload failed:', e);
            if (typeof showToast === 'function') showToast('Failed to send image: ' + (e.message || e.code || 'upload error'));
        });
}

// =============================================
// 🎧 DJ Mode — Broadcast Beats to Global Chat (with queue)
// =============================================
var DJ_DOC = 'live_dj';
var DJ_QUEUE_COL = 'dj_queue';
var DJ_MAX_SONGS_WITH_QUEUE = 5;
var _djUnsub = null;
var _djQueueUnsub = null;
var _djAudio = null;
var _djListening = false;
// Expose on window so beats.js can pause the DJ stream when a beats track starts
Object.defineProperty(window, '_djAudio', { get: function(){ return _djAudio; }, set: function(v){ _djAudio = v; }, configurable: true });
Object.defineProperty(window, '_djListening', { get: function(){ return _djListening; }, set: function(v){ _djListening = v; }, configurable: true });
var _djSongCount = 0; // tracks how many songs the current DJ has played
var _djIsMe = false;
var _djQueuePosition = -1; // -1 = not in queue

// Public DJ strings ignore the listener's uncensored switch.
function djShown(str, fallback) {
    var raw = (str == null || str === '') ? (fallback || '') : String(str);
    return (typeof beatsCensor === 'function') ? beatsCensor(raw) : raw;
}
function djPublic(str, fallback) {
    var raw = (str == null || str === '') ? (fallback || '') : String(str);
    return (typeof beatsCensor === 'function') ? beatsCensor(raw, true) : raw;
}

// DJ broadcasts: go live or join queue
window.djBroadcast = function() {
    if (!window._beatsNowPlaying || !window._beatsAudio) {
        if (typeof showToast === 'function') showToast('Play a song in Bitcoin Beats first!');
        return;
    }
    if (!auth || !auth.currentUser || auth.currentUser.isAnonymous) {
        if (typeof showToast === 'function') showToast('Sign in to DJ!');
        return;
    }
    var username = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : null;
    if (!username) { if (typeof showToast === 'function') showToast('Set a username first!'); return; }

    var track = window._beatsQueue[window._beatsQueueIdx];
    if (!track || (typeof _beatsIsHidden === 'function' && _beatsIsHidden(track))) {
        if (typeof showToast === 'function') showToast('This track is unavailable');
        return;
    }
    var uid = auth.currentUser.uid;

    // Check if someone is already DJing
    db.collection('global_chat_meta').doc(DJ_DOC).get().then(function(doc) {
        var data = doc.exists ? doc.data() : null;
        if (data && data.active && data.djUid !== uid && data.djUid !== 'nacho-dj') {
            // A real DJ is playing — join the queue
            djJoinQueue(uid, username);
        } else {
            // Booth is open, Nacho is playing, or we're already the DJ — go live
            djGoLive(uid, username, track);
        }
    }).catch(function() {
        // If doc doesn't exist, booth is open
        djGoLive(uid, username, track);
    });
};

// ---- Floating DJ Controls Panel ----
window.showDJControlPanel = function() {
    var existing = document.getElementById('djControlPanel');
    if (existing) { existing.style.display = 'flex'; return; }

    var panel = document.createElement('div');
    panel.id = 'djControlPanel';
    panel.style.cssText = 'position:fixed;bottom:var(--above-fab, 80px);right:max(16px, calc(12px + env(safe-area-inset-right, 0px)));z-index:310;width:280px;background:var(--bg-side,#1a1a2e);border:2px solid #6366f1;border-radius:16px;box-shadow:0 8px 32px rgba(99,102,241,0.3);display:flex;flex-direction:column;transition:0.3s;overflow:hidden;';

    panel.innerHTML =
        '<div onclick="var body=document.getElementById(\'djControlBody\');var arrow=document.getElementById(\'djControlArrow\');if(body.style.display===\'none\'){body.style.display=\'block\';arrow.textContent=\'▼\'}else{body.style.display=\'none\';arrow.textContent=\'▶\'}" style="padding:10px 14px;display:flex;align-items:center;justify-content:space-between;cursor:pointer;border-bottom:1px solid var(--border);">' +
            '<span style="font-weight:700;font-size:0.85rem;color:#6366f1;">🎛️ DJ Controls</span>' +
            '<div style="display:flex;align-items:center;gap:8px;">' +
                '<span id="djControlArrow" style="color:var(--text-faint);font-size:0.8rem;">▼</span>' +
                '<span onclick="event.stopPropagation();document.getElementById(\'djControlPanel\').style.display=\'none\'" style="color:var(--text-faint);font-size:1rem;cursor:pointer;padding:2px 6px;">✕</span>' +
            '</div>' +
        '</div>' +
        '<div id="djControlBody" style="padding:12px;max-height:50vh;overflow-y:auto;">' +
            // Now Playing
            '<div id="djControlNowPlaying" style="font-size:0.8rem;color:var(--heading);font-weight:600;margin-bottom:10px;">♫ Broadcasting...</div>' +

            // Volume
            '<div style="margin-bottom:12px;">' +
                '<div style="color:var(--text-faint);font-size:0.7rem;margin-bottom:4px;">🔊 My Volume <span style="opacity:0.6;font-size:0.6rem;">(local only — listeners have their own)</span></div>' +
                '<input type="range" min="0" max="100" value="' + Math.round((window._beatsAudio ? window._beatsAudio.volume : 0.8) * 100) + '" style="width:100%;accent-color:var(--accent);" oninput="if(window._beatsAudio)window._beatsAudio.volume=this.value/100">' +
            '</div>' +

            // Sound Effects
            '<div style="margin-bottom:12px;">' +
                '<div style="color:var(--text-faint);font-size:0.7rem;margin-bottom:6px;">🔊 Sound Effects</div>' +
                '<div style="display:flex;flex-wrap:wrap;gap:5px;">' +
                    '<button onclick="djPlaySFX(\'horn\')" style="padding:6px 10px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);border-radius:8px;color:#ef4444;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">📯 Horn</button>' +
                    '<button onclick="djPlaySFX(\'airhorn\')" style="padding:6px 10px;background:rgba(234,179,8,0.1);border:1px solid rgba(234,179,8,0.3);border-radius:8px;color:#eab308;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">📢 Airhorn</button>' +
                    '<button onclick="djPlaySFX(\'scratch\')" style="padding:6px 10px;background:rgba(99,102,241,0.1);border:1px solid rgba(99,102,241,0.3);border-radius:8px;color:#6366f1;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">💿 Scratch</button>' +
                    '<button onclick="djPlaySFX(\'rewind\')" style="padding:6px 10px;background:rgba(34,197,94,0.1);border:1px solid rgba(34,197,94,0.3);border-radius:8px;color:#22c55e;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">⏪ Rewind</button>' +
                    '<button onclick="djPlaySFX(\'boom\')" style="padding:6px 10px;background:rgba(168,85,247,0.1);border:1px solid rgba(168,85,247,0.3);border-radius:8px;color:#a855f7;font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">💥 Boom</button>' +
                    '<button onclick="djPlaySFX(\'applause\')" style="padding:6px 10px;background:rgba(247,147,26,0.1);border:1px solid rgba(247,147,26,0.3);border-radius:8px;color:var(--accent);font-size:0.75rem;font-weight:700;cursor:pointer;font-family:inherit;">👏 Applause</button>' +
                '</div>' +
            '</div>' +

            // Up Next Queue
            '<div style="margin-bottom:12px;">' +
                '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">' +
                    '<span style="color:var(--text-faint);font-size:0.7rem;">🎵 Up Next</span>' +
                    '<button onclick="djShowTrackPicker()" style="padding:3px 8px;background:rgba(99,102,241,0.15);border:1px solid rgba(99,102,241,0.3);border-radius:6px;color:#6366f1;font-size:0.65rem;font-weight:700;cursor:pointer;font-family:inherit;">+ Add Track</button>' +
                '</div>' +
                '<div id="djUpNextList" style="display:flex;flex-direction:column;gap:4px;"></div>' +
            '</div>' +

            // Stop Button
            '<button onclick="djStopBroadcast();var p=document.getElementById(\'djControlPanel\');if(p)p.remove();" style="width:100%;padding:10px;background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.4);border-radius:10px;color:#ef4444;font-size:0.85rem;font-weight:700;cursor:pointer;font-family:inherit;">⏹ Stop Broadcasting</button>' +
        '</div>';

    document.body.appendChild(panel);

    // Update now playing text
    function updateDJPanel() {
        var np = document.getElementById('djControlNowPlaying');
        if (!np) return;
        var track = window._beatsQueue && window._beatsQueue[window._beatsQueueIdx];
        if (track) np.textContent = '♫ ' + djShown(track.title, 'Untitled') + ' — ' + djShown(track.artist || track.authorName, 'Unknown');
    }
    updateDJPanel();
    window._djPanelInterval = setInterval(updateDJPanel, 3000);
};

// ---- DJ Queue (up to 3 tracks) ----
window._djUpNext = [];

function djRenderUpNext() {
    var el = document.getElementById('djUpNextList');
    if (!el) return;
    if (window._djUpNext.length === 0) {
        el.innerHTML = '<div style="color:var(--text-faint);font-size:0.7rem;font-style:italic;padding:4px;">No tracks queued. Add up to 3.</div>';
        return;
    }
    var html = '';
    for (var i = 0; i < window._djUpNext.length; i++) {
        var t = window._djUpNext[i];
        html += '<div style="display:flex;align-items:center;gap:8px;padding:6px 8px;background:var(--card-bg,#111);border:1px solid var(--border);border-radius:8px;">' +
            '<span style="color:var(--accent);font-weight:700;font-size:0.7rem;">' + (i + 1) + '</span>' +
            '<div style="flex:1;min-width:0;overflow:hidden;">' +
                '<div style="font-size:0.75rem;color:var(--heading);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + (typeof escapeHtml === 'function' ? escapeHtml(djShown(t.title, 'Untitled')) : djShown(t.title, 'Untitled')) + '</div>' +
                '<div style="font-size:0.65rem;color:var(--text-faint);">' + (typeof escapeHtml === 'function' ? escapeHtml(djShown(t.artist || t.authorName, '')) : djShown(t.artist || t.authorName, '')) + '</div>' +
            '</div>' +
            '<span onclick="window._djUpNext.splice(' + i + ',1);djRenderUpNext()" style="cursor:pointer;font-size:0.7rem;color:#ef4444;padding:2px 4px;" title="Remove">✕</span>' +
        '</div>';
    }
    el.innerHTML = html;
}

window.djShowTrackPicker = function() {
    if (window._djUpNext.length >= 3) {
        if (typeof showToast === 'function') showToast('Queue is full (max 3 tracks)');
        return;
    }
    var existing = document.getElementById('djTrackPicker');
    if (existing) { existing.remove(); return; }

    var tracks = window._beatsQueue || [];
    if (tracks.length === 0) {
        if (typeof showToast === 'function') showToast('No tracks loaded. Open Bitcoin Beats first.');
        return;
    }

    var picker = document.createElement('div');
    picker.id = 'djTrackPicker';
    picker.style.cssText = 'position:fixed;bottom:var(--above-fab, 80px);right:max(16px, calc(12px + env(safe-area-inset-right, 0px)));z-index:320;width:280px;max-height:300px;background:var(--bg-side,#1a1a2e);border:2px solid var(--accent);border-radius:12px;box-shadow:0 8px 32px rgba(0,0,0,0.5);display:flex;flex-direction:column;overflow:hidden;';

    var searchHtml = '<div style="padding:8px;border-bottom:1px solid var(--border);">' +
        '<input id="djTrackSearch" type="text" placeholder="Search tracks..." style="width:100%;padding:8px 10px;background:var(--input-bg,#111);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:0.8rem;font-family:inherit;outline:none;box-sizing:border-box;" oninput="djFilterTracks(this.value)">' +
    '</div>';

    var listHtml = '<div id="djTrackPickerList" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;max-height:240px;">';
    for (var i = 0; i < tracks.length; i++) {
        var t = tracks[i];
        var esc = typeof escapeHtml === 'function' ? escapeHtml : function(s) { return s; };
        listHtml += '<div class="djPickerItem" data-search="' + esc((t.title || '') + ' ' + (t.artist || t.authorName || '')).toLowerCase() + '" onclick="djAddToQueue(' + i + ')" style="padding:8px 10px;cursor:pointer;border-bottom:1px solid var(--border);transition:0.15s;" onmouseover="this.style.background=\'rgba(99,102,241,0.1)\'" onmouseout="this.style.background=\'none\'">' +
            '<div style="font-size:0.8rem;color:var(--heading);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + esc(djShown(t.title, 'Untitled')) + '</div>' +
            '<div style="font-size:0.65rem;color:var(--text-faint);">' + esc(djShown(t.artist || t.authorName, 'Unknown')) + '</div>' +
        '</div>';
    }
    listHtml += '</div>';

    picker.innerHTML = searchHtml + listHtml;
    document.body.appendChild(picker);
    setTimeout(function() { var s = document.getElementById('djTrackSearch'); if (s) s.focus(); }, 100);
};

window.djFilterTracks = function(query) {
    var q = query.toLowerCase();
    var items = document.querySelectorAll('.djPickerItem');
    items.forEach(function(el) {
        el.style.display = (el.getAttribute('data-search') || '').indexOf(q) >= 0 ? '' : 'none';
    });
};

window.djAddToQueue = function(idx) {
    if (window._djUpNext.length >= 3) {
        if (typeof showToast === 'function') showToast('Queue full (max 3)');
        return;
    }
    var tracks = window._beatsQueue || [];
    var t = tracks[idx];
    if (!t || (typeof _beatsIsHidden === 'function' && _beatsIsHidden(t))) return;
    // Don't add duplicates
    for (var i = 0; i < window._djUpNext.length; i++) {
        if (window._djUpNext[i].id === t.id) {
            if (typeof showToast === 'function') showToast('Already in queue');
            return;
        }
    }
    window._djUpNext.push(t);
    djRenderUpNext();
    if (typeof showToast === 'function') showToast('🎵 Added: ' + djShown(t.title, 'Untitled'));
    var picker = document.getElementById('djTrackPicker');
    if (picker) picker.remove();
};

// Auto-play next from DJ queue when current song ends
var _origBeatsOnEnded = null;
function hookDJAutoQueue() {
    if (!window._beatsAudio || _origBeatsOnEnded) return;
    _origBeatsOnEnded = window._beatsAudio.onended;
    window._beatsAudio.onended = function() {
        if (_djIsMe && window._djUpNext.length > 0) {
            var next = window._djUpNext.shift();
            djRenderUpNext();
            // Find track index in queue
            var tracks = window._beatsQueue || [];
            for (var i = 0; i < tracks.length; i++) {
                if (tracks[i].id === next.id) {
                    if (typeof beatsPlayTrack === 'function') beatsPlayTrack(i);
                    return;
                }
            }
            // Track not in current list — try playing by URL
            if (next.audioUrl && typeof beatsPlayTrack === 'function') {
                window._beatsQueue.push(next);
                beatsPlayTrack(window._beatsQueue.length - 1);
            }
        } else if (_origBeatsOnEnded) {
            _origBeatsOnEnded();
        }
    };
}

// Hide DJ panel on stop
var _origDjStop = window.djStopBroadcast;

function djGoLive(uid, username, track) {
    _djSongCount = 1;
    _djIsMe = true;

    var djData = {
        djUid: uid,
        djName: username,
        trackTitle: djPublic(track.title, 'Untitled'),
        trackArtist: djPublic(track.artist || track.authorName, 'Unknown'),
        trackCoverArt: track.coverArt || '',
        trackAudioUrl: track.audioUrl || '',
        trackId: track.id || '',
        artistUid: track.authorId || '',
        songCount: 1,
        startedAt: firebase.firestore.FieldValue.serverTimestamp(),
        active: true
    };

    db.collection('global_chat_meta').doc(DJ_DOC).set(djData).then(function() {
        if (typeof showToast === 'function') showToast('🎧 You\'re now DJing! Broadcasting to Global Chat');
        window._djUpNext = [];
        showDJControlPanel();
        djRenderUpNext();
        setTimeout(hookDJAutoQueue, 500);

        // Track DJ sets
        var djSets = parseInt(localStorage.getItem('btc_dj_sets') || '0') + 1;
        localStorage.setItem('btc_dj_sets', djSets);
        var djSongs = parseInt(localStorage.getItem('btc_dj_songs') || '0') + 1;
        localStorage.setItem('btc_dj_songs', djSongs);

        // Award points for DJing
        if (typeof awardPoints === 'function') awardPoints(15, '🎧 DJ Set started!');
        if (typeof awardTickets === 'function') awardTickets(5, 'DJ Set');
        if (djSets === 1 && typeof awardPoints === 'function') awardPoints(25, '🎧 First DJ Set!');
        if (djSets === 5 && typeof awardPoints === 'function') awardPoints(30, '🎛️ Resident DJ — 5 sets!');
        if (djSets === 25 && typeof awardPoints === 'function') awardPoints(75, '🏆 Club Legend — 25 sets!');
        db.collection(CHAT_COLLECTION).add({
            uid: 'system', name: '🎧 DJ Mode',
            text: '🎶 @' + username + ' is now DJing! Playing: "' + djPublic(track.title, 'Untitled') + '" by ' + djPublic(track.artist || track.authorName, 'Unknown') + '. Tune in! 🔊',
            ts: firebase.firestore.FieldValue.serverTimestamp()
        }).catch(function() {});
        // Remove self from queue if was there
        db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL).doc(uid).delete().catch(function() {});
    }).catch(function(e) {
        if (typeof showToast === 'function') showToast('Failed to start DJ: ' + e.message);
    });

    // Track watcher: detect song changes + enforce 5-song limit when queue exists
    if (window._djTrackWatcher) clearInterval(window._djTrackWatcher);
    var lastTrackIdx = window._beatsQueueIdx;
    window._djTrackWatcher = setInterval(function() {
        if (!window._beatsAudio || window._beatsAudio.paused) {
            djStopBroadcast();
            return;
        }
        var updateData = {};
        // Always broadcast playback position for sync
        if (window._beatsAudio.currentTime) {
            updateData.playbackTime = Math.round(window._beatsAudio.currentTime * 10) / 10;
            updateData.playbackUpdatedAt = firebase.firestore.FieldValue.serverTimestamp();
        }
        if (window._beatsQueueIdx !== lastTrackIdx) {
            lastTrackIdx = window._beatsQueueIdx;
            _djSongCount++;
            var t = window._beatsQueue[lastTrackIdx];
            if (t) {
                updateData.trackTitle = djPublic(t.title, 'Untitled');
                updateData.trackArtist = djPublic(t.artist || t.authorName, 'Unknown');
                updateData.trackCoverArt = t.coverArt || '';
                updateData.trackAudioUrl = t.audioUrl || '';
                updateData.trackId = t.id || '';
                updateData.artistUid = t.authorId || '';
                updateData.songCount = _djSongCount;
                updateData.playbackTime = 0;

                // Track DJ songs broadcast
                var djSongs = parseInt(localStorage.getItem('btc_dj_songs') || '0') + 1;
                localStorage.setItem('btc_dj_songs', djSongs);
                if (typeof awardPoints === 'function') awardPoints(3, '🎵 Song broadcast');
                if (djSongs === 10 && typeof awardPoints === 'function') awardPoints(15, '📻 10 songs broadcast!');
                if (djSongs === 50 && typeof awardPoints === 'function') awardPoints(30, '🎵 50 songs broadcast!');
                if (djSongs === 100 && typeof awardPoints === 'function') awardPoints(75, '💿 100 songs broadcast!');
            }
            checkDJSongLimit();
        }
        if (Object.keys(updateData).length > 0) {
            db.collection('global_chat_meta').doc(DJ_DOC).update(updateData).catch(function() {});
        }
    }, 1500); // Broadcast every 1.5s for tighter sync
}

function checkDJSongLimit() {
    if (_djSongCount < DJ_MAX_SONGS_WITH_QUEUE) return;
    db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL)
        .orderBy('joinedAt').limit(1).get().then(function(snap) {
            if (!snap.empty) {
                if (typeof showToast === 'function') showToast('🎧 Your 5-song set is done! Passing the booth to the next DJ. 🎶');
                djStopBroadcast();
            }
            // No one in queue — keep playing unlimited
        }).catch(function() {});
}

function djJoinQueue(uid, username) {
    db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL).doc(uid).set({
        uid: uid,
        name: username,
        joinedAt: firebase.firestore.FieldValue.serverTimestamp()
    }).then(function() {
        // Get position in queue
        db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL)
            .orderBy('joinedAt').get().then(function(snap) {
                var pos = 0;
                snap.forEach(function(d, i) { if (d.id === uid) pos = i + 1; });
                _djQueuePosition = pos;
                if (typeof showToast === 'function') showToast('🎧 Added to DJ queue! Position: #' + pos + '. You\'ll be notified when the booth opens up.');
            });
    }).catch(function(e) {
        if (typeof showToast === 'function') showToast('Failed to join queue: ' + e.message);
    });
}

window.djLeaveQueue = function() {
    if (!auth || !auth.currentUser) return;
    db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL)
        .doc(auth.currentUser.uid).delete().then(function() {
            _djQueuePosition = -1;
            if (typeof showToast === 'function') showToast('Left the DJ queue');
        }).catch(function() {});
};

window.djStopBroadcast = function() {
    if (window._djTrackWatcher) { clearInterval(window._djTrackWatcher); window._djTrackWatcher = null; }
    _djIsMe = false;
    _djSongCount = 0;
    if (typeof db === 'undefined') return;

    // Deactivate booth
    db.collection('global_chat_meta').doc(DJ_DOC).update({ active: false }).then(function() {
        // Notify next person in queue
        db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL)
            .orderBy('joinedAt').limit(1).get().then(function(snap) {
                if (!snap.empty) {
                    var next = snap.docs[0].data();
                    // Post notification in chat
                    db.collection(CHAT_COLLECTION).add({
                        uid: 'system', name: '🎧 DJ Mode',
                        text: '🎤 The DJ booth is open! @' + (next.name || 'Next DJ') + ', you\'re up! Start playing a song and tap 📡 DJ to go live.',
                        ts: firebase.firestore.FieldValue.serverTimestamp()
                    }).catch(function() {});
                }
            }).catch(function() {});
    }).catch(function() {});
    if (typeof showToast === 'function') showToast('🎧 DJ session ended');
    // Remove DJ control panel + queue
    var djPanel = document.getElementById('djControlPanel');
    if (djPanel) djPanel.remove();
    var djPicker = document.getElementById('djTrackPicker');
    if (djPicker) djPicker.remove();
    if (window._djPanelInterval) { clearInterval(window._djPanelInterval); window._djPanelInterval = null; }
    window._djUpNext = [];
    _origBeatsOnEnded = null;
};

// Listeners: tune in to the DJ's stream
window.djTuneIn = function() {
    var npEl = document.getElementById('djNowPlaying');
    if (!npEl) return;
    var url = npEl.getAttribute('data-audio-url');
    var seekTime = parseFloat(npEl.getAttribute('data-playback-time') || '0');
    // For Nacho DJ, calculate position from trackStartedAt
    var startedAt = npEl.getAttribute('data-track-started-at');
    if (startedAt && npEl.getAttribute('data-is-nacho') === 'true') {
        var elapsed = (Date.now() - new Date(startedAt).getTime()) / 1000;
        if (elapsed > 0) seekTime = elapsed;
    }
    if (!url) { if (typeof showToast === 'function') showToast('No audio available for this track'); return; }
    if (window._beatsAudio && !window._beatsAudio.paused) {
        window._beatsAudio.pause();
        // Update beats player UI buttons to show paused state
        var bBtn = document.getElementById('beatsPlayBtn');
        var bMini = document.getElementById('beatsMiniPlayBtn');
        if (bBtn) bBtn.textContent = '▶';
        if (bMini) bMini.textContent = '▶';
        if (typeof showToast === 'function') showToast('⏸ Beats paused — tuned in to DJ');
    }
    if (_djAudio) { _djAudio.pause(); _djAudio = null; }
    _djAudio = new Audio(url);
    _djAudio.volume = 0.8;
    // Seek to DJ's current position once audio is ready
    _djAudio.addEventListener('loadedmetadata', function() {
        if (seekTime > 0 && seekTime < _djAudio.duration) {
            _djAudio.currentTime = seekTime;
        }
    });
    _djAudio.play().catch(function(e) {
        if (typeof showToast === 'function') showToast('Playback failed: ' + e.message);
    });
    _djListening = true;
    // Seed the SFX timestamp so stale effects from before tune-in don't replay
    window._lastDJSfxTime = Date.now();

    // Track tune-ins for listener badge
    var djListens = parseInt(localStorage.getItem('btc_dj_listens') || '0') + 1;
    localStorage.setItem('btc_dj_listens', djListens);
    if (typeof awardPoints === 'function') awardPoints(3, '🔊 Tuned in to DJ');
    if (djListens === 10 && typeof awardPoints === 'function') awardPoints(15, '🔊 Tuned in to 10 DJ sets!');
    if (djListens === 50 && typeof awardPoints === 'function') awardPoints(50, '🤘 Groupie — 50 tune-ins!');

    var tuneBtn = document.getElementById('djTuneBtn');
    if (tuneBtn) { tuneBtn.textContent = '⏹ Stop'; tuneBtn.onclick = djStopListening; }
};

window.djStopListening = function() {
    if (_djAudio) { _djAudio.pause(); _djAudio = null; }
    _djListening = false;
    var tuneBtn = document.getElementById('djTuneBtn');
    if (tuneBtn) { tuneBtn.textContent = '🔊 Tune In'; tuneBtn.onclick = djTuneIn; }
};

// Listen for DJ state changes + queue notifications
function startDJListener() {
    if (_djUnsub) { _djUnsub(); _djUnsub = null; }
    if (typeof db === 'undefined' || !db) return;
    var myUid = auth && auth.currentUser ? auth.currentUser.uid : null;

    _djUnsub = db.collection('global_chat_meta').doc(DJ_DOC)
        .onSnapshot(function(doc) {
            if (!doc.exists || !doc.data() || !doc.data().active) {
                hideDJBar();
                if (_djAudio) { _djAudio.pause(); _djAudio = null; _djListening = false; }
                // If I'm in the queue, notify me the booth opened
                if (myUid && _djQueuePosition > 0) {
                    db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL)
                        .orderBy('joinedAt').limit(1).get().then(function(snap) {
                            if (!snap.empty && snap.docs[0].id === myUid) {
                                if (typeof showToast === 'function') showToast('🎧🎉 The DJ booth is open and YOU\'RE NEXT! Start playing a song in Beats and tap 📡 DJ to go live!');
                            }
                        }).catch(function() {});
                }
                return;
            }
            var d = doc.data();
            showDJBar(d);
            if (_djListening && _djAudio && d.trackAudioUrl) {
                var currentSrc = _djAudio.src || '';
                if (currentSrc !== d.trackAudioUrl) {
                    // Song changed — crossfade: fade out old, start new at DJ's position
                    var oldAudio = _djAudio;
                    var oldVol = oldAudio.volume;
                    var fadeSteps = 10;
                    var fadeStep = 0;
                    var fadeOut = setInterval(function() {
                        fadeStep++;
                        oldAudio.volume = Math.max(0, oldVol * (1 - fadeStep / fadeSteps));
                        if (fadeStep >= fadeSteps) { clearInterval(fadeOut); oldAudio.pause(); }
                    }, 100);
                    _djAudio = new Audio(d.trackAudioUrl);
                    _djAudio.volume = 0;
                    var _syncTime = d.playbackTime || 0;
                    _djAudio.addEventListener('loadedmetadata', function() {
                        if (_syncTime > 0 && _syncTime < _djAudio.duration) _djAudio.currentTime = _syncTime;
                    });
                    _djAudio.play().then(function() {
                        // Fade in new track
                        var newAudio = _djAudio;
                        var inStep = 0;
                        var fadeIn = setInterval(function() {
                            inStep++;
                            newAudio.volume = Math.min(0.8, 0.8 * (inStep / 10));
                            if (inStep >= 10) clearInterval(fadeIn);
                        }, 100);
                    }).catch(function() {});
                }
            }

            // Periodic drift correction for listeners — nudge if >2s off
            if (_djListening && _djAudio && !_djAudio.paused && d.playbackTime && d.playbackTime > 0) {
                var drift = Math.abs(_djAudio.currentTime - d.playbackTime);
                if (drift > 2 && drift < _djAudio.duration - 5) {
                    _djAudio.currentTime = d.playbackTime;
                }
            }

            // Play SFX from DJ if listener is tuned in
            if (_djListening && d.sfx && d.sfxAt) {
                var sfxTime = d.sfxAt.toDate ? d.sfxAt.toDate().getTime() : 0;
                var now = Date.now();
                // Only play if: newer than last played, less than 10s old (not stale), and cooldown of 1s
                if (sfxTime > (window._lastDJSfxTime || 0) && (now - sfxTime) < 10000 && (now - (window._lastDJSfxPlayedAt || 0)) > 1000) {
                    window._lastDJSfxTime = sfxTime;
                    window._lastDJSfxPlayedAt = now;
                    if (typeof djPlaySFX === 'function') djPlaySFX(d.sfx);
                }
            }
        }, function() { hideDJBar(); });

    // Also listen to queue changes to update our position
    if (_djQueueUnsub) { _djQueueUnsub(); _djQueueUnsub = null; }
    if (myUid) {
        _djQueueUnsub = db.collection('global_chat_meta').doc(DJ_DOC).collection(DJ_QUEUE_COL)
            .orderBy('joinedAt').onSnapshot(function(snap) {
                var pos = 0, found = false;
                snap.forEach(function(d) { pos++; if (d.id === myUid) { _djQueuePosition = pos; found = true; } });
                if (!found) _djQueuePosition = -1;
                // Update queue count on DJ bar
                var qInfo = document.getElementById('djQueueInfo');
                if (qInfo) qInfo.textContent = snap.size > 0 ? snap.size + ' in queue' : '';
            }, function() {});
    }
}


function _djTagCacheGet(trackId) {
    if (!window._djTagCache) window._djTagCache = {};
    return trackId ? window._djTagCache[trackId] : null;
}
function _djTrackLikeFromState(d) {
    return {
        artist: d.trackArtist,
        authorName: d.trackArtist,
        authorId: d.artistUid || d.authorId || '',
        title: d.trackTitle,
        copyrightConfirmed: d.copyrightConfirmed === true,
        v4vSplits: d.v4vSplits,
        imported: d.imported,
        v4vImport: d.v4vImport,
        source: d.source,
        sourceType: d.sourceType,
        importSource: d.importSource,
        v4v: d.v4v,
        ai: d.ai,
        isAI: d.isAI,
        aiDeclared: d.aiDeclared,
        verified: d.verified,
        verifiedArtist: d.verifiedArtist,
        bqArtist: d.bqArtist
    };
}
function _djTagsHtml(track) {
    if (typeof beatsTagsHtml === 'function' && typeof beatsTrackTags === 'function') {
        return beatsTagsHtml(beatsTrackTags(track));
    }
    // Fallback when Beats is not loaded yet. Same display rules; Verified is only honored if already set.
    var name = String((track && (track.authorName || track.artist)) || '');
    var verified = !!(track && (track.verified === true || track.verifiedArtist === true));
    var imported = !!(track && (track.imported === true || track.v4vImport === true || track.source === 'v4v' || track.sourceType === 'v4v' || track.importSource));
    var hasSplits = !!(track && Array.isArray(track.v4vSplits) && track.v4vSplits.length);
    var v4v = imported || hasSplits || !!(track && track.v4v === true);
    var bqArtist = !!(track && (track.bqArtist === true || track.copyrightConfirmed === true));
    var declaredAi = !!(track && (track.ai === true || track.isAI === true || track.aiDeclared === true || track.aiGenerated === true));
    var ai = !verified && (declaredAi || /^\s*needcreations\s*$/i.test(name));
    var parts = [];
    if (verified) parts.push('<span class="beats-tag beats-tag-verified" title="Verified artist">Verified</span>');
    if (bqArtist) parts.push('<span class="beats-tag beats-tag-bq" title="Uploaded by a Bitcoin Quest user">BQ Artist</span>');
    if (v4v) parts.push('<span class="beats-tag beats-tag-v4v" title="V4V open source import">V4V</span>');
    if (ai) parts.push('<span class="beats-tag beats-tag-ai" title="Identified as AI">AI</span>');
    if (!parts.length) return '';
    return '<div class="beats-tag-row">' + parts.join('') + '</div>';
}
function _djEnsureTagStyles() {
    if (document.getElementById('beatsPlayerCSS') || document.getElementById('djTagCSS')) return;
    var css = document.createElement('style');
    css.id = 'djTagCSS';
    css.textContent = '.beats-tag-row{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;}.beats-tag{display:inline-block;font-size:0.6rem;font-weight:700;letter-spacing:0.02em;padding:2px 7px;border-radius:999px;line-height:1.3;}.beats-tag-verified{background:rgba(15,118,110,0.18);color:#5eead4;border:1px solid rgba(15,118,110,0.4);}.beats-tag-bq{background:rgba(247,147,26,0.16);color:#f7931a;border:1px solid rgba(247,147,26,0.4);}.beats-tag-v4v{background:rgba(234,179,8,0.16);color:#eab308;border:1px solid rgba(234,179,8,0.4);}.beats-tag-ai{background:rgba(100,116,139,0.2);color:#cbd5e1;border:1px solid rgba(100,116,139,0.45);}';
    document.head.appendChild(css);
}
function _djFillNowPlayingTags(bar, d) {
    if (!bar || !d) return;
    _djEnsureTagStyles();
    var slot = bar.querySelector('#djNowPlayingTags');
    if (!slot) return;
    var trackId = d.trackId || '';
    var cached = _djTagCacheGet(trackId);
    slot.innerHTML = _djTagsHtml(cached || _djTrackLikeFromState(d));
    if (!trackId || cached || typeof db === 'undefined') return;
    db.collection('beats_tracks').doc(trackId).get().then(function(doc) {
        if (!doc || doc.exists === false) return;
        var track = Object.assign({ id: doc.id }, doc.data() || {});
        if (!window._djTagCache) window._djTagCache = {};
        window._djTagCache[trackId] = track;
        var live = document.getElementById('djNowPlayingTags');
        if (live) live.innerHTML = _djTagsHtml(track);
    }).catch(function() {});
}

function showDJBar(d) {
    var container = document.getElementById('globalChatMessages');
    if (!container) return;
    var bar = document.getElementById('djNowPlaying');
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'djNowPlaying';
        // Insert before the messages container, not inside it
        var chatPanel = container.parentElement;
        if (chatPanel) chatPanel.insertBefore(bar, container);
        else container.insertBefore(bar, container.firstChild);
    }
    bar.style.cssText = 'position:relative;z-index:5;background:#0a0a0f;border:1px solid rgba(99,102,241,0.3);border-radius:12px;padding:10px 14px;margin-bottom:8px;flex-shrink:0;min-height:180px;box-sizing:border-box;';
    var myUid = auth && auth.currentUser ? auth.currentUser.uid : null;
    var isDJ = d.djUid === myUid;
    var isNacho = d.djUid === 'nacho-dj' || d.isNachoDJ === true;
    var songInfo = (!isNacho && d.songCount) ? ' · Song ' + d.songCount + (d.songCount >= DJ_MAX_SONGS_WITH_QUEUE ? '/5' : '') : '';

    bar.setAttribute('data-audio-url', d.trackAudioUrl || '');
    bar.setAttribute('data-playback-time', d.playbackTime || '0');
    bar.setAttribute('data-is-nacho', isNacho ? 'true' : 'false');
    if (d.trackStartedAt) {
        var tsa = d.trackStartedAt.toDate ? d.trackStartedAt.toDate().toISOString() : (typeof d.trackStartedAt === 'string' ? d.trackStartedAt : '');
        bar.setAttribute('data-track-started-at', tsa);
    }

    // Tip button: removed Tip DJ entirely. DJ name is clickable instead.
    var tipBtn = '';

    // DJ button: if Nacho is playing, let users take over
    var djActionBtn = '';
    if (isDJ) {
        djActionBtn = '<button onclick="djStopBroadcast()" style="padding:6px 10px;background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);border-radius:8px;color:#ef4444;font-size:0.7rem;font-weight:700;cursor:pointer;border:none;font-family:inherit;">⏹ Stop DJ</button>';
    } else if (isNacho) {
        djActionBtn = '<button id="djTuneBtn" onclick="' + (_djListening ? 'djStopListening()' : 'djTuneIn()') + '" style="padding:6px 10px;border-radius:8px;font-size:0.7rem;font-weight:700;cursor:pointer;font-family:inherit;' + (_djListening ? 'background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.4);color:#ef4444;' : 'background:rgba(239,68,68,0.1);border:2px solid #ef4444;color:#ef4444;animation:djPulse 1.5s ease-in-out infinite;') + '">' + (_djListening ? '⏹ Stop' : '🔊 Tune In') + '</button>';
    } else {
        djActionBtn = '<button id="djTuneBtn" onclick="' + (_djListening ? 'djStopListening()' : 'djTuneIn()') + '" style="padding:6px 10px;border-radius:8px;font-size:0.7rem;font-weight:700;cursor:pointer;font-family:inherit;' + (_djListening ? 'background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.4);color:#ef4444;' : 'background:rgba(239,68,68,0.1);border:2px solid #ef4444;color:#ef4444;animation:djPulse 1.5s ease-in-out infinite;') + '">' + (_djListening ? '⏹ Stop' : '🔊 Tune In') + '</button>';
    }

    var _djUidOk = gcUidOk(String(d.djUid || ''));
    var _artistUidOk = gcUidOk(String(d.artistUid || ''));
    var _trackIdOk = gcIdOk(String(d.trackId || ''));
    var djLabel = isNacho ? '🦌 Nacho Radio — Always On!' : '🎧 <span' + (_djUidOk ? ' data-gc-action="profile" data-id="' + esc(String(d.djUid)) + '"' : '') + ' style="cursor:pointer;text-decoration:underline;">@' + esc(d.djName) + '</span> is DJing!' + songInfo;

    var artistHtml = _artistUidOk ? '<span data-gc-action="profile" data-id="' + esc(String(d.artistUid)) + '" style="cursor:pointer;text-decoration:underline;" title="View Artist Profile">' + esc(d.trackArtist) + '</span>' : esc(d.trackArtist);

    gcBindActions(bar);
    bar.innerHTML =
        // Row 1: DJ label
        '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">' +
            '<div style="font-size:0.72rem;color:#6366f1;font-weight:700;">' + djLabel + ' <span id="djQueueInfo" style="color:var(--text-faint);font-weight:400;"></span></div>' +
        '</div>' +
        // Row 2: Cover art + track info
        '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">' +
            (d.trackCoverArt ? '<img src="' + (typeof _safeCover === 'function' ? _safeCover(d.trackCoverArt) : esc(d.trackCoverArt)) + '" style="width:40px;height:40px;border-radius:8px;object-fit:cover;flex-shrink:0;">' : '<div style="width:40px;height:40px;border-radius:8px;background:rgba(99,102,241,0.2);display:flex;align-items:center;justify-content:center;font-size:1.1rem;flex-shrink:0;">' + (isNacho ? '🦌' : '🎧') + '</div>') +
            '<div style="flex:1;min-width:0;">' +
                '<div style="font-size:0.85rem;color:var(--heading,#fff);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">♫ ' + esc(d.trackTitle) + '</div>' +
                '<div style="font-size:0.72rem;color:var(--text-muted);">' + artistHtml + '</div>' +
                '<div id="djNowPlayingTags" style="min-height:22px;"></div>' +
            '</div>' +
        '</div>' +
        // Row 3: Action buttons
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-height:64px;">' +
            djActionBtn +
            (_trackIdOk ? '<button data-dj-tip="1"' + (_artistUidOk ? ' data-gc-action="profile" data-id="' + esc(String(d.artistUid)) + '"' : '') + ' style="padding:5px 10px;background:rgba(247,147,26,0.08);border:1px solid rgba(247,147,26,0.25);border-radius:8px;color:var(--accent);font-size:0.7rem;font-weight:700;cursor:pointer;font-family:inherit;">⚡ Tip Artist</button>' : '') +
            tipBtn +
            (_djQueuePosition > 0 ? '<button onclick="djLeaveQueue()" style="padding:5px 10px;background:rgba(239,68,68,0.05);border:1px solid rgba(239,68,68,0.2);border-radius:8px;color:#ef4444;font-size:0.7rem;cursor:pointer;font-family:inherit;">Leave Queue (#' + _djQueuePosition + ')</button>' : '') +
        '</div>';
    _djBarLast = d;
    if (typeof _djFillNowPlayingTags === 'function') _djFillNowPlayingTags(bar, d);
    djRunTipHook(bar, d);
}

// One tip hook for the DJ bar. beats.js registers it; the first one wins.
var _djTipHook = null;
var _djBarLast = null;
function djRunTipHook(bar, d) {
    if (!_djTipHook) return;
    try { _djTipHook(bar, d); } catch (e) {}
}
window.bqDJBarTipHook = function(fn) {
    if (typeof fn !== 'function' || _djTipHook) return false;
    _djTipHook = fn;
    var bar = document.getElementById('djNowPlaying');
    if (bar && _djBarLast) djRunTipHook(bar, _djBarLast);
    return true;
};
if (typeof window._bqDJBarTipPending === 'function') {
    window.bqDJBarTipHook(window._bqDJBarTipPending);
    window._bqDJBarTipPending = null;
}

function hideDJBar() {
    var bar = document.getElementById('djNowPlaying');
    // Keep the reserved slot so hiding the bar does not collapse #globalChatMessages.
    if (bar) {
        bar.removeAttribute('data-audio-url');
        bar.removeAttribute('data-playback-time');
        bar.removeAttribute('data-is-nacho');
        bar.removeAttribute('data-track-started-at');
        bar.style.cssText = 'position:relative;z-index:5;background:#0a0a0f;border:1px solid rgba(99,102,241,0.3);border-radius:12px;padding:10px 14px;margin-bottom:8px;flex-shrink:0;min-height:180px;box-sizing:border-box;';
        bar.innerHTML = _djBarPlaceholderHtml();
    }
    _djBarLast = null;
}

// Hook into chat listener to also start DJ listener
var _origStartChatListener = startChatListener;
startChatListener = function() {
    _origStartChatListener();
    startDJListener();
};

// Add "Go Live" button to Beats mini-player
function addDJButton() {
    var mini = document.getElementById('beatsMiniPlayer');
    if (!mini || document.getElementById('djGoLiveBtn')) return;
    var btn = document.createElement('button');
    btn.id = 'djGoLiveBtn';
    btn.textContent = '📡 DJ';
    btn.title = 'Broadcast to Global Chat';
    btn.style.cssText = 'padding:4px 8px;background:rgba(99,102,241,0.15);border:1px solid rgba(99,102,241,0.3);border-radius:8px;color:#6366f1;font-size:0.65rem;font-weight:700;cursor:pointer;font-family:inherit;margin-left:4px;';
    btn.onclick = function(e) { e.stopPropagation(); djBroadcast(); };
    var controls = mini.querySelector('div') || mini;
    controls.appendChild(btn);
}

var _djBtnObserver = new MutationObserver(function() { addDJButton(); });
if (document.body) _djBtnObserver.observe(document.body, { childList: true, subtree: true });

// Init overlay on load — only show floating button on DESKTOP (mobile uses bottom nav "Chat")
function initOverlay() {
    createChatOverlay();
    // Keep desktopDMBtn visible on desktop — it now triggers toggleChatOverlay
    // var oldBtn = document.getElementById('desktopDMBtn');
    // if (oldBtn) oldBtn.style.display = 'none';
    // Keep chat button visible on all screen sizes — it's the only chat entry point
    var chatBtn = document.getElementById('chatOverlayBtn');
    if (chatBtn) chatBtn.style.display = '';
    // Safety net: strip chat-shifted from lbFloatBtn if chat panel is not open on init
    if (!_overlayOpen && !document.getElementById('chatContent')) {
        var _lbInit = document.getElementById('lbFloatBtn');
        if (_lbInit) _lbInit.classList.remove('chat-shifted');
    }
}
function _initOverlayAndOpenIfPending() {
    initOverlay();
    // If user tapped chat before script loaded, open immediately now
    if (window._pendingChatOpen) {
        window._pendingChatOpen = false;
        setTimeout(function() {
            if (typeof toggleChatOverlay === 'function') toggleChatOverlay();
        }, 100);
    }
    if (window._pendingSayHi) {
        window._pendingSayHi = false;
        setTimeout(function() {
            if (typeof window.openSayHi === 'function') window.openSayHi();
        }, 150);
    }
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() { setTimeout(_initOverlayAndOpenIfPending, 300); });
} else {
    setTimeout(_initOverlayAndOpenIfPending, 300);
}

// ---- Online Users Counter ----
var _presenceInterval = null;

function initPresence() {
    if (_presenceInterval) return;
    if (typeof db === 'undefined' || !db) return;

    // Write presence heartbeat every 60s
    function writePresence() {
        if (!auth || !auth.currentUser) return;
        var uid = auth.currentUser.uid;
        var username = (typeof currentUser !== 'undefined' && currentUser && currentUser.username) ? currentUser.username : null;
        db.collection('presence').doc(uid).set({
            uid: uid,
            name: username || 'Anon',
            lastSeen: firebase.firestore.FieldValue.serverTimestamp()
        }).catch(function() {});
    }

    writePresence();
    _presenceInterval = setInterval(writePresence, 60000);

    // Count online users (poll every 2 min instead of real-time listener to save reads)
    function pollPresence() {
        var threeMinAgo = new Date(Date.now() - 180000);
        db.collection('presence')
            .where('lastSeen', '>', threeMinAgo)
            .get().then(function(snap) {
                updateOnlineCount(snap.size);
            }).catch(function() {
                updateOnlineCount(0);
            });
    }
    pollPresence();
    setInterval(pollPresence, 120000);
}

function updateOnlineCount(count) {
    // Update bottom nav Chat label
    var chatLabel = document.querySelector('#bnavMsg .bnav-label');
    if (chatLabel) {
        chatLabel.innerHTML = 'Chat' + (count > 0 ? '<span style="font-size:0.5rem;color:var(--accent);margin-left:2px;">' + count + '</span>' : '');
    }

    // Update desktop overlay button
    var chatBtn = document.getElementById('chatOverlayBtn');
    if (chatBtn) {
        var badge = document.getElementById('chatOnlineBadge');
        if (!badge) {
            badge = document.createElement('span');
            badge.id = 'chatOnlineBadge';
            badge.style.cssText = 'position:absolute;top:-4px;left:-4px;background:#22c55e;color:#fff;font-size:0.5rem;font-weight:800;padding:1px 4px;border-radius:6px;min-width:12px;text-align:center;';
            chatBtn.appendChild(badge);
        }
        if (count > 0) {
            badge.textContent = count;
            badge.style.display = 'block';
        } else {
            badge.style.display = 'none';
        }
    }

    // Update chat hub "Global" tab with online count
    var globalTab = document.getElementById('chatTabGlobal');
    if (globalTab) {
        globalTab.innerHTML = '🌍 Global' + (count > 0 ? ' <span style="font-size:0.65rem;color:#22c55e;font-weight:400;">● ' + count + '</span>' : '');
    }
}

// Start presence when auth is ready
if (typeof auth !== 'undefined' && auth) {
    auth.onAuthStateChanged(function(user) {
        if (user) setTimeout(initPresence, 3000);
    });
}

// Cleanup on page unload
window.addEventListener('beforeunload', function() {
    if (auth && auth.currentUser && typeof db !== 'undefined') {
        // Mark as offline by setting lastSeen far in the past
        navigator.sendBeacon && db.collection('presence').doc(auth.currentUser.uid).delete();
    }
});

// ---- Chat Rules Modal ----
window.showChatRules = function() {
    var existing = document.getElementById('chatRulesOverlay');
    if (existing) { existing.remove(); return; }
    var overlay = document.createElement('div');
    overlay.id = 'chatRulesOverlay';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:260001;display:flex;align-items:center;justify-content:center;padding:16px;';
    overlay.onclick = function(e) { if (e.target === overlay) overlay.remove(); };
    overlay.innerHTML =
        '<div style="background:var(--bg-side);border:1px solid var(--border);border-radius:20px;padding:24px;max-width:400px;width:100%;max-height:80vh;overflow-y:auto;">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">' +
            '<div style="font-size:1.1rem;font-weight:800;color:var(--heading);">📋 Chat Rules</div>' +
            '<button onclick="document.getElementById(\'chatRulesOverlay\').remove()" style="background:none;border:1px solid var(--border);color:var(--text-muted);width:32px;height:32px;border-radius:8px;font-size:1rem;cursor:pointer;display:flex;align-items:center;justify-content:center;">✕</button>' +
        '</div>' +
        '<div style="font-size:0.85rem;color:var(--text);line-height:1.8;">' +
            '<div style="margin-bottom:12px;padding:10px;background:rgba(249,115,22,0.08);border:1px solid rgba(249,115,22,0.2);border-radius:10px;font-size:0.8rem;color:var(--accent);font-weight:600;">This is a Bitcoin-only community. Be respectful, stay on topic, and help each other learn. 🦌🧡</div>' +
            '1️⃣ <strong>Be respectful.</strong> No personal attacks, harassment, or hate speech.<br><br>' +
            '2️⃣ <strong>Bitcoin only.</strong> No altcoin promotion, shilling, or "what about ETH?" discussions.<br><br>' +
            '3️⃣ <strong>No links.</strong> URLs are automatically blocked to prevent scams and spam.<br><br>' +
            '4️⃣ <strong>No spam, flooding, or self-promotion.</strong> Don\'t repeat messages, use excessive caps, flood the chat, or promote yourself/your business.<br><br>' +
            '5️⃣ <strong>No financial advice.</strong> Share knowledge, not investment tips. Always DYOR.<br><br>' +
            '6️⃣ <strong>No personal info.</strong> Don\'t share or ask for phone numbers, addresses, or real names in public chat.<br><br>' +
            '7️⃣ <strong>No impersonation.</strong> Don\'t pretend to be another user, admin, or Nacho.<br><br>' +
            '8️⃣ <strong>Keep it clean.</strong> Profanity is filtered. Attempts to bypass the filter may result in muting.<br><br>' +
            '9️⃣ <strong>Report issues.</strong> Use the report button if you see rule violations.<br><br>' +
            '🔟 <strong>Have fun!</strong> This is a community of learners. Ask questions, share insights, and stack knowledge together.' +
        '</div>' +
        '<div style="margin-top:16px;padding:10px;background:var(--card-bg);border:1px solid var(--border);border-radius:10px;font-size:0.75rem;color:var(--text-faint);text-align:center;">' +
            'Violations may result in message removal or account restrictions.<br>Admins have final say on all moderation decisions.' +
        '</div>' +
        '</div>';
    document.body.appendChild(overlay);
};

// ---- Unread Message Counter for Chat Button ----
var _unreadChatCount = 0;
var _lastSeenChatTs = parseInt(localStorage.getItem('btc_chat_last_seen') || '0');
var _bgChatUnsub = null;

function startUnreadTracker() {
    if (_bgChatUnsub || typeof db === 'undefined' || !db) return;
    _bgChatUnsub = db.collection(CHAT_COLLECTION)
        .orderBy('ts', 'desc')
        .limit(10)
        .onSnapshot(function(snapshot) {
            var count = 0;
            snapshot.forEach(function(doc) {
                var d = doc.data();
                if (d.ts) {
                    var msgTs = d.ts.seconds ? d.ts.seconds * 1000 : (d.ts.toMillis ? d.ts.toMillis() : 0);
                    if (msgTs > _lastSeenChatTs) count++;
                }
            });
            _unreadChatCount = count;
            updateChatUnreadBadge();
        }, function() {});
}

window.markChatAsRead = function() {
    _lastSeenChatTs = Date.now();
    _unreadChatCount = 0;
    localStorage.setItem('btc_chat_last_seen', String(_lastSeenChatTs));
    updateChatUnreadBadge();
};

function updateChatUnreadBadge() {
    // Desktop Chat button
    var deskBtn = document.getElementById('desktopDMBtn');
    if (deskBtn) {
        var badge = document.getElementById('chatUnreadBadge');
        if (!badge) {
            badge = document.createElement('span');
            badge.id = 'chatUnreadBadge';
            badge.style.cssText = 'position:absolute;top:-6px;right:-6px;background:#ef4444;color:#fff;font-size:0.55rem;font-weight:800;padding:2px 5px;border-radius:8px;min-width:14px;text-align:center;display:none;';
            // Don't override position — desktopDMBtn is position:fixed
            deskBtn.appendChild(badge);
        }
        if (_unreadChatCount > 0) {
            badge.textContent = _unreadChatCount > 99 ? '99+' : _unreadChatCount;
            badge.style.display = 'block';
        } else {
            badge.style.display = 'none';
        }
    }
    // Mobile bottom nav Chat/DM button
    var mobileBtn = document.getElementById('bnavNotif');
    if (!mobileBtn) mobileBtn = document.querySelector('#bottomNav [onclick*="toggleNotifOverlay"]');
    // Actually target the DM/chat button in bottom nav
    var mobileChatBtn = document.querySelector('#bottomNav [onclick*="toggleChatOverlay"], #bottomNav [onclick*="showInbox"]');
    // Update bottom nav badge if we have a dedicated chat btn
    var bnavMsg = document.getElementById('bnavMsg');
    if (bnavMsg) {
        var mBadge = document.getElementById('bnavChatUnread');
        if (!mBadge) {
            mBadge = document.createElement('span');
            mBadge.id = 'bnavChatUnread';
            mBadge.style.cssText = 'position:absolute;top:2px;right:4px;background:#ef4444;color:#fff;font-size:0.5rem;font-weight:800;padding:1px 4px;border-radius:6px;min-width:12px;text-align:center;display:none;';
            bnavMsg.style.position = 'relative';
            bnavMsg.appendChild(mBadge);
        }
        if (_unreadChatCount > 0) {
            mBadge.textContent = _unreadChatCount > 99 ? '99+' : _unreadChatCount;
            mBadge.style.display = 'block';
        } else {
            mBadge.style.display = 'none';
        }
    }
}

// Mark as read when user opens chat
var _origRenderChatHub3 = window.renderChatHub;
if (_origRenderChatHub3) {
    window.renderChatHub = function(tab) {
        _origRenderChatHub3(tab);
        if (tab === 'global') markChatAsRead();
    };
}
var _origToggleChatOverlay = window.toggleChatOverlay;
if (_origToggleChatOverlay) {
    window.toggleChatOverlay = function() {
        _origToggleChatOverlay();
        markChatAsRead();
    };
}

// Only start unread tracker if user has previously opened chat (saves Firestore reads)
// The tracker will auto-start on first chat open instead
if (localStorage.getItem('hasUsedChat')) {
    setTimeout(function() {
        if (typeof db !== 'undefined' && db) startUnreadTracker();
        else setTimeout(function() { if (typeof db !== 'undefined' && db) startUnreadTracker(); }, 5000);
    }, 10000); // Delay 10s to let more critical loads go first
}

// ---- Lookup User by Username (for clickable @mentions) ----
window.lookupUserByName = function(username) {
    if (!username) return;
    // Nacho shortcut
    if (username.toLowerCase() === 'nacho' || username === '🦌 Nacho') {
        if (typeof showUserProfile === 'function') showUserProfile('nacho-bot');
        return;
    }
    if (typeof db === 'undefined' || !db) {
        if (typeof showToast === 'function') showToast('Loading...');
        return;
    }
    // First check the in-memory chat user cache (uid → name)
    if (typeof _chatUsers !== 'undefined') {
        for (var uid in _chatUsers) {
            if (_chatUsers[uid] === username || _chatUsers[uid].toLowerCase() === username.toLowerCase()) {
                if (typeof showUserProfile === 'function') showUserProfile(uid);
                return;
            }
        }
    }
    // Fallback: query Firestore by username field
    // Fetch up to 10 matches and pick the most active account (highest totalVisits)
    db.collection('public_profiles').where('username', '==', username).limit(10).get()
        .then(function(snap) {
            if (!snap.empty) {
                var best = snap.docs.reduce(function(a, b) {
                    return ((b.data().totalVisits || 0) > (a.data().totalVisits || 0)) ? b : a;
                });
                if (typeof showUserProfile === 'function') showUserProfile(best.id);
            } else {
                // Try case-insensitive (username_lower)
                db.collection('public_profiles').where('username_lower', '==', username.toLowerCase()).limit(10).get()
                    .then(function(snap2) {
                        if (!snap2.empty) {
                            var best2 = snap2.docs.reduce(function(a, b) {
                                return ((b.data().totalVisits || 0) > (a.data().totalVisits || 0)) ? b : a;
                            });
                            if (typeof showUserProfile === 'function') showUserProfile(best2.id);
                        } else {
                            // Previous public name, written only by the username migration.
                            db.collection('public_profiles').where('usernameMigratedFrom', '==', username).limit(10).get()
                                .then(function(snapMig) {
                                    if (!snapMig.empty) {
                                        var bestMig = snapMig.docs.reduce(function(a, b) {
                                            return ((b.data().totalVisits || 0) > (a.data().totalVisits || 0)) ? b : a;
                                        });
                                        if (typeof showUserProfile === 'function') showUserProfile(bestMig.id);
                                        return;
                                    }
                                    // Try displayName for multi-word names (e.g. 'Sipho Ashley')
                                    db.collection('public_profiles').where('displayName', '==', username).limit(10).get()
                                        .then(function(snap3) {
                                            if (!snap3.empty) {
                                                var best3 = snap3.docs.reduce(function(a, b) {
                                                    return ((b.data().totalVisits || 0) > (a.data().totalVisits || 0)) ? b : a;
                                                });
                                                if (typeof showUserProfile === 'function') showUserProfile(best3.id);
                                            } else {
                                                if (typeof showToast === 'function') showToast('User @' + username + ' not found');
                                            }
                                        }).catch(function() {
                                            if (typeof showToast === 'function') showToast('User @' + username + ' not found');
                                        });
                                }).catch(function() {
                                    if (typeof showToast === 'function') showToast('User @' + username + ' not found');
                                });
                        }
                    }).catch(function() {
                        if (typeof showToast === 'function') showToast('User @' + username + ' not found');
                    });
            }
        }).catch(function() {
            if (typeof showToast === 'function') showToast('Could not look up user');
        });
};

// ---- Announcement link navigation helper ----
// Closes whichever chat surface is open, then routes to the hash.
// Badge tags for GGs. Grouped posts ("earned 3 badges: A, B, C") and single
// posts ("earned First Steps" / "just earned the Pathfinder badge") both
// chip each badge name. The old matcher only understood "earned a badge: …!".
// Names resolve from server badgeIds, or from the client registry for older
// badge-gg posts. Message text is never parsed as HTML.
/* GG_BADGE_TAGS_START */
var GG_NAME_OVERRIDE = {
    daily_triple_30: 'Trifecta Engine',
    first_post: 'PlebTalk Voice',
    market_seller: 'Shopkeeper',
    market_listed_5: 'Merchant'
};

function ggTitleWord(word) {
    var s = String(word || '');
    if (!s) return '';
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function ggStripPrefixes(id) {
    var s = String(id || '');
    var prev = '';
    while (s && s !== prev) {
        prev = s;
        s = s.replace(/^(?:flex_|badge_|bc_)/, '');
    }
    return s;
}

function ggFlexName(id) {
    if (String(id || '').indexOf('flex_') !== 0) return '';
    var parts = id.slice(5).split('_').filter(Boolean);
    if (!parts.length) return '';
    var last = parts[parts.length - 1];
    if (/^\d+$/.test(last) && parts.length >= 2) {
        var action = parts.slice(0, -1).map(ggTitleWord).join(' ');
        return action ? (action + ' \u00d7' + last) : '';
    }
    return parts.map(ggTitleWord).join(' ');
}

function ggPuzzleName(id) {
    var match = /^p(0[1-9]|[1-7]\d|80)$/.exec(String(id || ''));
    if (!match) return '';
    return 'Checkmate Puzzle ' + Number(match[1]);
}

function ggCleanLabel(raw) {
    var s = String(raw == null ? '' : raw);
    s = s.replace(/[\u200B-\u200D\uFEFF]/g, '');
    s = s.replace(/https?:\/\/\S+/gi, ' ');
    s = s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, ' ');
    s = s.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, ' ');
    s = s.replace(/[\r\n<>@`]/g, ' ');
    s = s.replace(/\s+/g, ' ').trim().slice(0, 60);
    return s;
}

function ggDisplayName(id, catalogName) {
    var safe = String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
    if (!safe) return '';
    if (GG_NAME_OVERRIDE[safe]) return GG_NAME_OVERRIDE[safe];
    var catalog = catalogName ? String(catalogName) : '';
    if (catalog && catalog !== safe) {
        var cleaned = ggCleanLabel(catalog);
        if (cleaned && cleaned !== safe) return cleaned;
    }
    var fallback = ggStripPrefixes(safe).split('_').filter(Boolean).map(ggTitleWord).join(' ');
    var candidate = ggFlexName(safe) || ggPuzzleName(safe) || fallback;
    var cleanedCandidate = ggCleanLabel(candidate);
    if (!cleanedCandidate || cleanedCandidate === safe) return '';
    return cleanedCandidate;
}

function ggTrustedBadgeIds(message) {
    if (!message || message.postedByUid !== 'badge-gg' || message.uid !== 'nacho-bot') return null;
    if (!Array.isArray(message.badgeIds)) return [];
    var ids = [];
    for (var i = 0; i < message.badgeIds.length && ids.length < 80; i++) {
        var id = message.badgeIds[i];
        if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,60}$/.test(id)) continue;
        if (ids.indexOf(id) === -1) ids.push(id);
    }
    return ids;
}

function ggSuffixEnd(text, from) {
    var end = text.length;
    var tail = text.slice(from);
    var suffix = tail.match(/\s*\(\+\d+ SF points?\)\s*$/);
    if (suffix) end -= suffix[0].length;
    var region = text.slice(from, end);
    var more = region.match(/\s+and \d+ more\s*$/);
    if (more) end = from + region.length - more[0].length;
    return end;
}

function ggNameRegions(text) {
    var regions = [];
    var major = /just earned the ([\s\S]+?) badge!/.exec(text);
    if (major) {
        var leadStart = major.index + 'just earned the '.length;
        regions.push([leadStart, leadStart + major[1].length]);
        var alsoAt = text.indexOf(' Also: ');
        if (alsoAt !== -1) {
            var alsoStart = alsoAt + ' Also: '.length;
            regions.push([alsoStart, ggSuffixEnd(text, alsoStart)]);
        }
        return regions;
    }
    var grouped = /earned \d+ badges: /.exec(text);
    if (grouped) {
        var groupedStart = grouped.index + grouped[0].length;
        regions.push([groupedStart, ggSuffixEnd(text, groupedStart)]);
        return regions;
    }
    if (/earned \d+ flex badges\b/.test(text)) return regions;
    var single = / earned (?!a badge\b)(?!\d+ badges\b)(?!\d+ flex badges\b)/.exec(text);
    if (single) {
        var singleStart = single.index + single[0].length;
        regions.push([singleStart, ggSuffixEnd(text, singleStart)]);
    }
    var legacy = /earned a badge: ([\s\S]+?)!/.exec(text);
    if (legacy && !regions.length) {
        var legacyStart = legacy.index + 'earned a badge: '.length;
        regions.push([legacyStart, legacyStart + legacy[1].length]);
    }
    return regions;
}

function ggBoundary(ch) {
    if (!ch) return true;
    var code = ch.charCodeAt(0);
    if (code < 128) {
        return !((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122));
    }
    return !/[\p{L}\p{N}]/u.test(ch);
}

function ggNameAt(slice, i, name) {
    var n = name.length;
    if (i + n > slice.length) return false;
    for (var c = 0; c < n; c++) {
        if (slice.charCodeAt(i + c) !== name.charCodeAt(c)) return false;
    }
    return true;
}

// The catalog stores some ids as their own name (titles such as irl_set_t).
// The server then posts the title-cased id ("Irl Set T") while the client
// shows the title ("IRL Champion"). That auto-title is the alias.
function ggCatalogOwnsName(id) {
    var cat = (typeof window !== 'undefined' && window && window.BADGE_CATALOG) ? window.BADGE_CATALOG : null;
    var row = cat && cat[id];
    if (!row) return false;
    var raw = GG_NAME_OVERRIDE[id] || row.name || '';
    var cleaned = ggCleanLabel(raw);
    return !!(cleaned && cleaned !== id);
}

function ggServerAutoTitle(id) {
    var safe = String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
    if (!safe) return '';
    var candidate = ggFlexName(safe) || ggPuzzleName(safe) || ggStripPrefixes(safe).split('_').filter(Boolean).map(ggTitleWord).join(' ');
    var cleaned = ggCleanLabel(candidate);
    if (!cleaned || cleaned === safe) return '';
    return cleaned;
}

function ggServerMatchName(id, displayName) {
    if (ggCatalogOwnsName(id)) return String(displayName || '');
    return ggServerAutoTitle(id) || String(displayName || '');
}

function ggCompareMatchers(order) {
    return function(a, b) {
        return b.match.length - a.match.length || (a.alias - b.alias) || String(a.match).localeCompare(String(b.match)) || ((order[a.badge.id] || 0) - (order[b.badge.id] || 0));
    };
}

function ggBucketMatchers(matchers) {
    var byChar = {};
    for (var i = 0; i < matchers.length; i++) {
        var ch = String(matchers[i].match).charAt(0).toLowerCase();
        var bucket = byChar[ch];
        if (!bucket) byChar[ch] = bucket = [];
        bucket.push(matchers[i]);
    }
    return byChar;
}

// Sorted once, then grouped by the lowercased first character, so a scan
// tries only the names that can start at this character. A server auto-title
// is indexed beside the display name, and it wins when both strings match.
function ggBuildNameIndex(list) {
    var byId = {};
    var order = {};
    var serverOf = {};
    var matchers = [];
    var i, badge, name, server;
    for (i = 0; i < list.length; i++) {
        badge = list[i];
        if (!badge || !badge.id) continue;
        byId[badge.id] = badge;
        order[badge.id] = i;
        name = badge.name ? String(badge.name) : '';
        server = ggServerMatchName(badge.id, name);
        serverOf[badge.id] = server;
        if (server && server.length >= 2) matchers.push({ badge: badge, match: server, alias: 0 });
    }
    var serverNames = {};
    for (i = 0; i < matchers.length; i++) serverNames[matchers[i].match] = true;
    for (i = 0; i < list.length; i++) {
        badge = list[i];
        if (!badge || !badge.id) continue;
        name = badge.name ? String(badge.name) : '';
        server = serverOf[badge.id] || '';
        if (!name || name.length < 2 || name === server || serverNames[name]) continue;
        matchers.push({ badge: badge, match: name, alias: 1 });
    }
    matchers.sort(ggCompareMatchers(order));
    return { byId: byId, byChar: ggBucketMatchers(matchers), order: order, serverOf: serverOf };
}

function ggBucketsForIds(index, ids) {
    var matchers = [];
    var n, badge, name, server;
    for (n = 0; n < ids.length; n++) {
        badge = index.byId[ids[n]];
        if (!badge) continue;
        name = badge.name ? String(badge.name) : '';
        server = (index.serverOf && index.serverOf[badge.id]) || ggServerMatchName(badge.id, name);
        if (server && server.length >= 2) matchers.push({ badge: badge, match: server, alias: 0 });
    }
    for (n = 0; n < ids.length; n++) {
        badge = index.byId[ids[n]];
        if (!badge) continue;
        name = badge.name ? String(badge.name) : '';
        server = (index.serverOf && index.serverOf[badge.id]) || ggServerMatchName(badge.id, name);
        if (!name || name.length < 2 || name === server) continue;
        matchers.push({ badge: badge, match: name, alias: 1 });
    }
    if (matchers.length > 1) matchers.sort(ggCompareMatchers(index.order || {}));
    return ggBucketMatchers(matchers);
}

function ggLegacyRegions(text) {
    var legacy = /earned a badge: ([\s\S]+?)!/.exec(text);
    if (!legacy) return [];
    var legacyStart = legacy.index + 'earned a badge: '.length;
    return [[legacyStart, legacyStart + legacy[1].length]];
}

function ggBadgeSegments(text, message, registry) {
    var raw = String(text || '');
    var ids = ggTrustedBadgeIds(message);
    // Old Nacho announcements used "earned a badge: …!". Those are isNachoAuto
    // and have no badge ids. Only that phrase is tagged, never a grouped line.
    var legacyOnly = ids === null && !!(message && message.isNachoAuto === true);
    if (ids === null && !legacyOnly) return [{ type: 'text', text: raw }];
    var regions = legacyOnly ? ggLegacyRegions(raw) : ggNameRegions(raw);
    if (!regions.length) return [{ type: 'text', text: raw }];
    var index = (registry && registry.byChar && registry.byId) ? registry : ggBuildNameIndex(registry || []);
    var buckets;
    // A present badgeIds list, even empty, is the allow-list. Only a missing
    // field falls back to the prebuilt name index, for badge-gg posts written before ids.
    if (!legacyOnly && message && Array.isArray(message.badgeIds)) {
        if (!ids.length) return [{ type: 'text', text: raw }];
        buckets = ggBucketsForIds(index, ids);
    } else {
        buckets = index.byChar;
    }
    var hits = [];
    regions.forEach(function(region) {
        var start = region[0];
        var end = region[1];
        if (!(end > start)) return;
        var slice = raw.slice(start, end);
        var i = 0;
        while (i < slice.length) {
            var found = null;
            var bucket = buckets[slice.charAt(i).toLowerCase()];
            if (bucket) {
                for (var k = 0; k < bucket.length; k++) {
                    var matched = bucket[k].match;
                    if (!ggNameAt(slice, i, matched)) continue;
                    var before = i === 0 ? raw.charAt(start - 1) : slice.charAt(i - 1);
                    var after = slice.charAt(i + matched.length);
                    if (ggBoundary(before) && ggBoundary(after)) { found = bucket[k]; break; }
                }
            }
            if (found) {
                hits.push({ at: start + i, len: found.match.length, badge: found.badge });
                i += found.match.length;
            } else {
                i += 1;
            }
        }
    });
    if (!hits.length) return [{ type: 'text', text: raw }];
    hits.sort(function(a, b) { return a.at - b.at; });
    var out = [];
    var cursor = 0;
    hits.forEach(function(hit) {
        if (hit.at < cursor) return;
        if (hit.at > cursor) out.push({ type: 'text', text: raw.slice(cursor, hit.at) });
        out.push({
            type: 'badge',
            id: hit.badge.id,
            name: hit.badge.name,
            emoji: hit.badge.emoji || '\uD83C\uDFC5',
            desc: hit.badge.desc || '',
            how: hit.badge.how || hit.badge.desc || '',
            pts: hit.badge.pts || 0
        });
        cursor = hit.at + hit.len;
    });
    if (cursor < raw.length) out.push({ type: 'text', text: raw.slice(cursor) });
    return out;
}
/* GG_BADGE_TAGS_END */

function ggCollectRegistry() {
    var rows = {};
    function put(id, row) {
        var safe = String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
        if (!safe || !row) return;
        if (!rows[safe]) rows[safe] = { emoji: '', desc: '', pts: 0, catalogName: '' };
        var cur = rows[safe];
        if (row.name && String(row.name) !== safe && !cur.catalogName) cur.catalogName = String(row.name);
        if (row.emoji && !cur.emoji) cur.emoji = row.emoji;
        if (row.desc && !cur.desc) cur.desc = String(row.desc);
        if (!cur.pts && row.pts) cur.pts = Number(row.pts) || 0;
    }
    var cat = (typeof window !== 'undefined' && window.BADGE_CATALOG) ? window.BADGE_CATALOG : null;
    if (cat) {
        Object.keys(cat).forEach(function(id) {
            var entry = cat[id];
            if (!entry || typeof entry !== 'object') return;
            put(id, { name: entry.name, emoji: entry.emoji, desc: entry.desc, pts: entry.xp });
        });
    }
    if (typeof BADGE_DEFS !== 'undefined') {
        BADGE_DEFS.forEach(function(badge) {
            if (!badge) return;
            put(badge.id, { name: badge.name, emoji: badge.emoji, desc: badge.desc || badge.description, pts: badge.pts || badge.xp });
        });
    }
    if (typeof HIDDEN_BADGES !== 'undefined') {
        HIDDEN_BADGES.forEach(function(badge) {
            if (!badge) return;
            put(badge.id, { name: badge.name, emoji: badge.emoji, desc: badge.desc || badge.description, pts: badge.pts || badge.xp });
        });
    }
    if (typeof TITLE_DEFS !== 'undefined') {
        TITLE_DEFS.forEach(function(title) {
            if (!title) return;
            put(title.id, { name: title.title || title.name, emoji: title.emoji, desc: title.flavor || title.desc, pts: 0 });
        });
    }
    if (typeof BADGE_SETS !== 'undefined') {
        BADGE_SETS.forEach(function(set) {
            if (!set || !set.bonusId) return;
            put(set.bonusId, { name: set.bonusName || set.name, emoji: set.bonusEmoji, desc: set.bonusDesc || ('Completed ' + (set.name || '')), pts: set.bonusPts || 0 });
        });
    }
    if (typeof FLEX_ACTIONS !== 'undefined' && typeof FLEX_BADGE_MILESTONES !== 'undefined') {
        FLEX_ACTIONS.forEach(function(action) {
            FLEX_BADGE_MILESTONES.forEach(function(milestone) {
                put('flex_' + action.id + '_' + milestone, {
                    emoji: action.emoji,
                    desc: 'Completed \u201c' + action.name + '\u201d ' + milestone + ' time' + (milestone === 1 ? '' : 's'),
                    pts: Math.round(milestone * 2)
                });
            });
        });
    }
    var list = [];
    Object.keys(rows).forEach(function(id) {
        var row = rows[id];
        var name = ggDisplayName(id, row.catalogName);
        if (!name) return;
        list.push({
            id: id,
            name: name,
            emoji: row.emoji || '\uD83C\uDFC5',
            desc: row.desc || '',
            how: row.desc || '',
            pts: row.pts || 0
        });
    });
    return list;
}

// The registry is about 940 ids plus flex combos. Build it once per catalog
// shape, not once per GGs post. Catalog key recounts follow the object
// reference, so a render does not walk every catalog key again.
var _ggRegistryCache = null;
var _ggRegistryById = null;
var _ggNameIndex = null;
var _ggRegistryKey = '';
var _ggCatalogRef = null;
var _ggCatalogCount = 0;
var _ggCatalogReady = false;

function ggCatalogCount() {
    var cat = (typeof window !== 'undefined' && window && window.BADGE_CATALOG) ? window.BADGE_CATALOG : null;
    if (_ggCatalogReady && cat === _ggCatalogRef) return _ggCatalogCount;
    _ggCatalogReady = true;
    _ggCatalogRef = cat;
    var count = 0;
    if (cat) {
        try { count = Object.keys(cat).length; } catch (err) { count = 0; }
    }
    _ggCatalogCount = count;
    return count;
}

function ggRegistryKey() {
    function n(list) { return (list && list.length) || 0; }
    return [
        n(typeof BADGE_DEFS !== 'undefined' ? BADGE_DEFS : null),
        n(typeof HIDDEN_BADGES !== 'undefined' ? HIDDEN_BADGES : null),
        n(typeof TITLE_DEFS !== 'undefined' ? TITLE_DEFS : null),
        n(typeof BADGE_SETS !== 'undefined' ? BADGE_SETS : null),
        n(typeof FLEX_ACTIONS !== 'undefined' ? FLEX_ACTIONS : null),
        n(typeof FLEX_BADGE_MILESTONES !== 'undefined' ? FLEX_BADGE_MILESTONES : null),
        ggCatalogCount()
    ].join(':');
}

function ggRegistry() {
    var key = ggRegistryKey();
    if (_ggRegistryCache && _ggRegistryKey === key) return _ggRegistryCache;
    _ggRegistryKey = key;
    _ggRegistryCache = ggCollectRegistry();
    _ggNameIndex = ggBuildNameIndex(_ggRegistryCache);
    _ggRegistryById = _ggNameIndex.byId;
    return _ggRegistryCache;
}

function ggRegistryById() {
    ggRegistry();
    return _ggRegistryById || {};
}

function ggRegistryIndex() {
    ggRegistry();
    return _ggNameIndex || ggBuildNameIndex([]);
}

function ggAppendHandle(parent, rawName, knownUid) {
    var core = String(rawName || '').trim();
    var uid = knownUid || '';
    if (!uid && typeof resolveUsernameUid === 'function') uid = resolveUsernameUid(core, '');
    if (!uid && typeof _longestKnownUsername === 'function') {
        var hit = _longestKnownUsername(core, false);
        if (hit && hit.uid && /^[A-Za-z0-9_:-]{1,128}$/.test(hit.uid)) uid = hit.uid;
    }
    if (uid && typeof appendUsernameTag === 'function') {
        appendUsernameTag(parent, core, uid, { at: true });
        return true;
    }
    if (uid) {
        var anchor = document.createElement('a');
        anchor.href = '#';
        anchor.textContent = '@' + core;
        anchor.style.cssText = 'color:#6366f1;font-weight:700;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;';
        anchor.setAttribute('data-profile-uid', uid);
        anchor.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            var id = anchor.getAttribute('data-profile-uid');
            if (typeof openUsernameTag === 'function') openUsernameTag(id, e);
            else if (typeof showUserProfile === 'function') showUserProfile(id);
        });
        parent.appendChild(anchor);
        return true;
    }
    parent.appendChild(document.createTextNode('@' + core));
    return false;
}

function ggAppendMentionText(parent, text, mentionUid) {
    if (!text) return;
    var knownUid = (typeof mentionUid === 'string' && /^[A-Za-z0-9_:-]{1,128}$/.test(mentionUid)) ? mentionUid : '';
    var re = (typeof _mentionRe === 'function') ? _mentionRe('gu') : null;
    if (!re) {
        parent.appendChild(document.createTextNode(text));
        return;
    }
    var last = 0;
    var match;
    var found = false;
    while ((match = re.exec(text))) {
        found = true;
        if (match.index > last) parent.appendChild(document.createTextNode(text.slice(last, match.index)));
        ggAppendHandle(parent, match[1], knownUid);
        last = match.index + match[0].length;
    }
    if (re.lastIndex) re.lastIndex = 0;
    if (!found && !knownUid && typeof _mentionWordRe === 'function') {
        var wordRe = _mentionWordRe('gu');
        last = 0;
        while ((match = wordRe.exec(text))) {
            found = true;
            if (match.index > last) parent.appendChild(document.createTextNode(text.slice(last, match.index)));
            ggAppendHandle(parent, match[1], '');
            last = match.index + match[0].length;
        }
        if (wordRe.lastIndex) wordRe.lastIndex = 0;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
}

var _ggTipLeaveTimer = 0;

function ggCancelTipClose() {
    if (_ggTipLeaveTimer) {
        clearTimeout(_ggTipLeaveTimer);
        _ggTipLeaveTimer = 0;
    }
}

function ggScheduleTipClose(btn) {
    ggCancelTipClose();
    _ggTipLeaveTimer = setTimeout(function() {
        _ggTipLeaveTimer = 0;
        var tip = document.getElementById('_gcBadgeTip');
        if (tip && tip._el === btn && !tip._pinned) ggCloseBadgeTip();
    }, 120);
}

function ggCloseBadgeTip() {
    ggCancelTipClose();
    var tip = document.getElementById('_gcBadgeTip');
    if (!tip) return;
    if (tip._el && tip._el.setAttribute) {
        tip._el.setAttribute('aria-expanded', 'false');
        if (tip._el.removeAttribute) tip._el.removeAttribute('aria-describedby');
    }
    tip.remove();
}

function ggBindBadgeTipDismiss() {
    if (window._ggBadgeTipBound) return;
    window._ggBadgeTipBound = true;
    document.addEventListener('keydown', function(e) {
        if (e.key !== 'Escape' && e.key !== 'Esc') return;
        var tip = document.getElementById('_gcBadgeTip');
        if (!tip) return;
        e.preventDefault();
        e.stopPropagation();
        ggCloseBadgeTip();
    }, true);
    document.addEventListener('pointerdown', function(e) {
        var tip = document.getElementById('_gcBadgeTip');
        if (!tip) return;
        var target = e.target;
        if (!target) return;
        if (target === tip || (tip.contains && tip.contains(target))) return;
        if (target.closest && target.closest('.gg-badge-tag')) return;
        ggCloseBadgeTip();
    }, true);
    document.addEventListener('scroll', function() {
        ggCloseBadgeTip();
    }, true);
}

function ggFinePointer() {
    try { return !!(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches); }
    catch (err) { return false; }
}

function ggOnBadgeListEvent(e) {
    var parent = this;
    var node = e.target;
    if (node && node.nodeType !== 1 && node.parentElement) node = node.parentElement;
    var btn = node && node.closest ? node.closest('.gg-badge-tag') : null;
    if (!btn || (parent.contains && !parent.contains(btn))) return;
    var badge = ggRegistryById()[btn.getAttribute('data-badge-id')];
    if (!badge) return;
    if (e.type === 'click') {
        e.preventDefault();
        e.stopPropagation();
        window._showBadgeTooltip(btn, badge, { toggle: true });
        return;
    }
    if (e.type === 'focusin') {
        window._showBadgeTooltip(btn, badge, {});
        return;
    }
    if (e.type === 'focusout') {
        var open = document.getElementById('_gcBadgeTip');
        if (open && open._el === btn && !open._pinned) ggCloseBadgeTip();
        return;
    }
    if (!ggFinePointer()) return;
    if (e.type === 'mouseover') {
        var from = e.relatedTarget;
        if (from && btn.contains(from)) return;
        ggCancelTipClose();
        window._showBadgeTooltip(btn, badge, {});
        return;
    }
    if (e.type === 'mouseout') {
        var next = e.relatedTarget;
        if (next && btn.contains(next)) return;
        var tip = document.getElementById('_gcBadgeTip');
        if (next && tip && (next === tip || (tip.contains && tip.contains(next)))) return;
        if (tip && tip._el === btn && !tip._pinned) ggScheduleTipClose(btn);
    }
}

function ggBindBadgeList(parent) {
    if (!parent || parent._ggBadgeBound) return;
    parent._ggBadgeBound = true;
    ['click', 'focusin', 'focusout', 'mouseover', 'mouseout'].forEach(function(type) {
        parent.addEventListener(type, ggOnBadgeListEvent);
    });
}

function ggAppendBadgeBody(parent, message) {
    var index = ggRegistryIndex();
    var byId = index.byId;
    var mentionUid = message && typeof message.mentionUid === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(message.mentionUid) ? message.mentionUid : '';
    var segments = ggBadgeSegments(String(message && message.text || ''), message, index);
    segments.forEach(function(seg) {
        if (seg.type !== 'badge') {
            ggAppendMentionText(parent, seg.text, mentionUid);
            return;
        }
        var badge = byId[seg.id];
        if (!badge) {
            parent.appendChild(document.createTextNode(seg.name || ''));
            return;
        }
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'gg-badge-tag';
        btn.setAttribute('data-badge-id', badge.id);
        btn.setAttribute('aria-expanded', 'false');
        btn.setAttribute('aria-label', badge.name + '. Show badge details');
        btn.textContent = badge.name;
        btn.style.cssText = 'background:rgba(247,147,26,0.15);border:1px solid rgba(247,147,26,0.3);border-radius:8px;padding:1px 8px;margin:0 1px;cursor:pointer;font-weight:700;color:var(--accent,#f7931a);white-space:nowrap;display:inline;font-family:inherit;font-size:inherit;line-height:inherit;vertical-align:baseline;touch-action:manipulation;-webkit-tap-highlight-color:transparent;';
        parent.appendChild(btn);
    });
    ggBindBadgeTipDismiss();
}

function ggPlaceBadgeTip(tip, el) {
    var rect = el.getBoundingClientRect();
    var width = Math.min(280, Math.max(160, window.innerWidth - 16));
    tip.style.width = width + 'px';
    tip.style.left = '8px';
    tip.style.top = '8px';
    var height = tip.offsetHeight || 80;
    var gap = 8;
    var left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    var top = rect.top - height - gap;
    if (top < 8) top = rect.bottom + gap;
    if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
}

window._showBadgeTooltip = function(el, badge, opts) {
    opts = opts || {};
    if (!el || !badge || !badge.name) return;
    var existing = document.getElementById('_gcBadgeTip');
    if (existing && existing._el === el) {
        if (opts.toggle) {
            if (existing._pinned) { ggCloseBadgeTip(); return; }
            existing._pinned = true;
            return;
        }
        if (opts.pinned) existing._pinned = true;
        return;
    }
    if (existing) ggCloseBadgeTip();
    var tip = document.createElement('div');
    tip.id = '_gcBadgeTip';
    tip.setAttribute('role', 'tooltip');
    tip._el = el;
    tip._pinned = !!(opts.pinned || opts.toggle);
    var dark = !document.body || document.body.getAttribute('data-theme') !== 'light';
    tip.style.cssText = 'position:fixed;z-index:2147483646;background:' + (dark ? '#1a1a2e' : '#fff') + ';color:' + (dark ? '#e8eef7' : '#1a1a2e') + ';border:1px solid #f7931a;border-radius:12px;padding:12px 14px;max-width:280px;box-shadow:0 8px 24px rgba(0,0,0,0.45);pointer-events:auto;text-align:left;line-height:1.4;font-family:inherit;';
    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:8px;font-weight:800;color:#f7931a;font-size:0.95rem;margin-bottom:6px;';
    var icon = document.createElement('span');
    icon.textContent = badge.emoji || '\uD83C\uDFC5';
    icon.setAttribute('aria-hidden', 'true');
    icon.style.fontSize = '1.25rem';
    var name = document.createElement('span');
    name.textContent = badge.name;
    head.appendChild(icon);
    head.appendChild(name);
    var desc = document.createElement('div');
    desc.style.cssText = 'font-size:0.8rem;margin-bottom:6px;';
    desc.textContent = badge.desc || badge.name;
    var how = document.createElement('div');
    how.style.cssText = 'font-size:0.78rem;font-weight:700;color:#f7931a;border-top:1px solid rgba(247,147,26,0.25);padding-top:6px;';
    how.textContent = 'How to earn: ' + (badge.how || badge.desc || badge.name);
    tip.appendChild(head);
    tip.appendChild(desc);
    tip.appendChild(how);
    if (badge.pts) {
        var xp = document.createElement('div');
        xp.style.cssText = 'font-size:0.72rem;margin-top:4px;color:' + (dark ? '#cbd5e1' : '#475569') + ';';
        xp.textContent = '+' + badge.pts + ' XP';
        tip.appendChild(xp);
    }
    var famId = (window._badgeTierFamilyOf && (badge.id || badge.badgeId)) ? window._badgeTierFamilyOf(badge.id || badge.badgeId) : null;
    if (famId && typeof window._badgeTierTooltipHtml === 'function') {
        var wrap = document.createElement('div');
        wrap.style.cssText = 'margin-top:8px;padding-top:8px;border-top:1px solid rgba(247,147,26,0.25);';
        wrap.innerHTML = window._badgeTierTooltipHtml(famId, {});
        tip.appendChild(wrap);
        tip.style.maxWidth = 'min(336px, calc(100vw - 24px))';
        tip.style.boxSizing = 'border-box';
    }
    tip.addEventListener('mouseenter', function() { ggCancelTipClose(); });
    tip.addEventListener('mouseleave', function(e) {
        if (tip._pinned) return;
        var next = e.relatedTarget;
        if (next && tip._el && (next === tip._el || (tip._el.contains && tip._el.contains(next)))) return;
        ggScheduleTipClose(tip._el);
    });
    document.body.appendChild(tip);
    el.setAttribute('aria-expanded', 'true');
    el.setAttribute('aria-describedby', '_gcBadgeTip');
    ggPlaceBadgeTip(tip, el);
    ggBindBadgeTipDismiss();
};

// Safe hash navigation — never put untrusted strings into onclick handlers.
// Links use data-ann-hash + this delegated listener (XSS hardening 2026-08-04).
if (!window._annHashClickBound) {
    window._annHashClickBound = true;
    document.addEventListener('click', function(e) {
        var a = e.target && e.target.closest ? e.target.closest('a.ann-hash-link[data-ann-hash]') : null;
        if (!a) return;
        e.preventDefault();
        e.stopPropagation();
        var hash = a.getAttribute('data-ann-hash') || '';
        if (!/^(?:[a-zA-Z0-9_-]+|forum\/post\/[A-Za-z0-9_-]{1,256}|marketplace\/listing\/[A-Za-z0-9_-]{1,128})$/.test(hash)) return;
        if (typeof window._annNavToHash === 'function') window._annNavToHash(hash);
    }, true);
}

window._annNavToHash = function(hash) {
    if (!hash || !/^(?:[a-zA-Z0-9_-]+|forum\/post\/[A-Za-z0-9_-]{1,256}|marketplace\/listing\/[A-Za-z0-9_-]{1,128})$/.test(hash)) return;
    var wasOverlayOpen = !!window._chatOverlayOpen;
    // Close overlay if open
    if (wasOverlayOpen && typeof toggleChatOverlay === 'function') toggleChatOverlay();
    var delay = wasOverlayOpen ? 320 : 0;
    setTimeout(function() {
        if (hash.indexOf('forum/post/') === 0 && typeof window.bqOpenForumPost === 'function') {
            window.bqOpenForumPost(hash.slice('forum/post/'.length));
            return;
        }
        if (hash.indexOf('marketplace/listing/') === 0 && typeof window.bqOpenMarketListing === 'function') {
            window.bqOpenMarketListing(hash.slice('marketplace/listing/'.length));
            return;
        }
        // Map hash → proper navigation action
        // showQuestHub / showUserProfile etc. are overlays that work on top of any view
        // but channel routes (forum, marketplace, beats…) need go() so forumContainer is hidden first
        var overlayRoutes = { 'quests':1, 'favor':1, 'sf':1, 'satoshi-favor':1, 'pvp':1, 'nacho':1,
                             'dashboard':1, 'bitcoin-dashboard':1, 'metrics':1, 'network':1,
                             'pow-support':1, 'leaderboard':1, 'questhub':1, 'raid':1, 'raid-hub':1 };
        if (overlayRoutes[hash]) {
            // These open on top of whatever view is current — fine for both surfaces
            if (hash === 'leaderboard' && typeof toggleLeaderboard === 'function') { toggleLeaderboard(); return; }
            if (hash === 'quests' && typeof showQuestHub === 'function') { showQuestHub(); return; }
            if ((hash === 'favor' || hash === 'sf' || hash === 'satoshi-favor') && typeof showQuestHub === 'function') {
                showQuestHub(); window._questHubTab = 'favor';
                setTimeout(function() { if (typeof _renderQuestHubTab === 'function') _renderQuestHubTab(); }, 50);
                return;
            }
            if ((hash === 'questhub' || hash === 'raid' || hash === 'raid-hub') && typeof openRaidHub === 'function') {
                openRaidHub();
                return;
            }
        }
        // For channel routes (and full chat panel): call go() which properly hides forumContainer
        if (typeof go === 'function') {
            // Map common aliases
            var id = hash === 'tv' ? 'timechain-tv' : hash === 'meet' ? 'irl-sync' :
                     hash === 'buy' || hash === 'first-purchase' ? 'first-purchase' :
                     hash === 'learn' || hash === 'modules' ? 'trails' : hash;
            go(id);
        } else {
            // Fallback: change hash to fire existing router
            window.location.hash = hash;
        }
    }, delay);
};

// 🎉 on earned GGs posts. The count lives on the post. The tap calls
// toggleGgReaction. One player, one celebration. No other emoji.
function ggPartyMaps() {
    if (!window._ggPartyMine) window._ggPartyMine = {};
    if (!window._ggPartyOpt) window._ggPartyOpt = {};
    if (!window._ggPartyServer) window._ggPartyServer = {};
    if (!window._ggPartyBusy) window._ggPartyBusy = {};
}

function ggIsEarnedPost(data) {
    if (!data || typeof data !== 'object') return false;
    if (data.deleted === true || data.hidden === true || data.uid === 'deleted') return false;
    var kind = String(data.ggKind || data.earnedKind || '').toLowerCase();
    if (kind === 'badge' || kind === 'achievement' || kind === 'levelup' || kind === 'level-up' || kind === 'level_up' || kind === 'earned') return true;
    if (data.postedByUid === 'badge-gg' && data.uid === 'nacho-bot') return true;
    if (data.uid === 'nacho-bot' && Array.isArray(data.badgeIds) && data.badgeIds.length > 0) return true;
    var auto = data.isNachoAuto === true || data.uid === 'nacho-bot' || data.uid === 'system';
    if (!auto) return false;
    var text = String(data.text || '');
    if (/\bearned\b/i.test(text)) return true;
    if (/\blevel(?:ed)?[\s-]?up\b/i.test(text)) return true;
    if (/\bachievement\b/i.test(text)) return true;
    if (/\bbadges?\b/i.test(text)) return true;
    if (/\baced\b/i.test(text)) return true;
    if (/\btrifecta\b/i.test(text)) return true;
    return false;
}

function ggSignedInUser() {
    if (typeof auth === 'undefined' || !auth || !auth.currentUser) return null;
    if (auth.currentUser.isAnonymous) return null;
    return auth.currentUser;
}

function ggPartyBlocked() {
    return typeof currentUser !== 'undefined' && currentUser && (currentUser.banned === true || !!currentUser.ban_reason);
}

function ggAnnSelector(docId) {
    var safe = String(docId || '');
    if (typeof CSS !== 'undefined' && CSS.escape) return '[data-ann-id="' + CSS.escape(safe) + '"]';
    return '[data-ann-id="' + safe.replace(/"/g, '') + '"]';
}

function ggPartyView(docId, message) {
    ggPartyMaps();
    var server = Math.max(0, Math.floor(Number(message && message.partyCount) || 0));
    window._ggPartyServer[docId] = server;
    var opt = window._ggPartyOpt[docId];
    if (opt && opt.count === server) {
        window._ggPartyMine[docId] = !!opt.reacted;
        delete window._ggPartyOpt[docId];
        opt = null;
    }
    return {
        count: opt ? opt.count : server,
        reacted: opt ? !!opt.reacted : !!window._ggPartyMine[docId]
    };
}

function _buildGgPartyBar(docId, count, reacted) {
    var n = Math.max(0, Math.floor(Number(count) || 0));
    var on = !!reacted;
    var border = on ? 'var(--accent)' : 'var(--border)';
    var bg = on ? 'rgba(247,147,26,0.22)' : 'var(--card-bg)';
    var label = (on ? 'Remove celebration, ' : 'Celebrate, ') + n;
    var id = esc(docId);
    return '<div data-react-bar data-gg-party="1" data-party-count="' + n + '" data-party-on="' + (on ? '1' : '0') + '" style="display:flex;margin-top:8px;">' +
        '<button type="button" data-gg-party-btn="1" aria-pressed="' + (on ? 'true' : 'false') + '" aria-label="' + esc(label) + '" onclick="event.stopPropagation();window._toggleGgParty(\'' + id + '\')" style="min-width:44px;min-height:44px;padding:6px 12px;border-radius:999px;border:2px solid ' + border + ';background:' + bg + ';font-size:1rem;cursor:pointer;color:var(--text);display:inline-flex;align-items:center;justify-content:center;gap:6px;touch-action:manipulation;">' +
        '<span aria-hidden="true">🎉</span><span data-gg-party-count style="font-size:0.78rem;font-weight:800;color:var(--text);">' + n + '</span></button></div>';
}

function ggApplyPartyBar(docId) {
    ggPartyMaps();
    var opt = window._ggPartyOpt[docId];
    var reacted = opt ? !!opt.reacted : !!window._ggPartyMine[docId];
    var count = opt ? opt.count : Math.max(0, Math.floor(Number(window._ggPartyServer[docId]) || 0));
    var html = _buildGgPartyBar(docId, count, reacted);
    var nodes = document.querySelectorAll(ggAnnSelector(docId));
    for (var i = 0; i < nodes.length; i++) {
        var bar = nodes[i].querySelector('[data-gg-party]');
        if (!bar) continue;
        var tmp = document.createElement('div');
        tmp.innerHTML = html;
        if (tmp.firstChild) bar.replaceWith(tmp.firstChild);
    }
}

function ggHydratePartyMine(snapshot) {
    var user = ggSignedInUser();
    if (!user || typeof db === 'undefined' || !db || !snapshot || typeof snapshot.forEach !== 'function') return;
    ggPartyMaps();
    snapshot.forEach(function (docSnap) {
        var data = docSnap.data ? docSnap.data() : null;
        if (!docSnap.id || !ggIsEarnedPost(data)) return;
        if (Object.prototype.hasOwnProperty.call(window._ggPartyMine, docSnap.id)) return;
        if (window._ggPartyOpt[docSnap.id]) return;
        db.collection(ANNOUNCEMENTS_COLLECTION).doc(docSnap.id).collection('reactions').doc(user.uid).get().then(function (snap) {
            if (window._ggPartyOpt[docSnap.id]) return;
            window._ggPartyMine[docSnap.id] = !!(snap && snap.exists);
            ggApplyPartyBar(docSnap.id);
        }).catch(function () {});
    });
}

window._toggleGgParty = function (docId) {
    if (!/^[A-Za-z0-9_-]{1,200}$/.test(String(docId || ''))) return;
    ggPartyMaps();
    var user = ggSignedInUser();
    if (!user) {
        if (typeof showToast === 'function') showToast('Sign in to react');
        return;
    }
    if (ggPartyBlocked()) {
        if (typeof showToast === 'function') showToast('Reactions are unavailable');
        return;
    }
    if (window._ggPartyBusy[docId]) return;
    window._ggPartyBusy[docId] = true;
    var prevOn = !!(window._ggPartyOpt[docId] ? window._ggPartyOpt[docId].reacted : window._ggPartyMine[docId]);
    var server = Math.max(0, Math.floor(Number(window._ggPartyServer[docId]) || 0));
    var prevCount = window._ggPartyOpt[docId] ? window._ggPartyOpt[docId].count : server;
    var nextOn = !prevOn;
    var nextCount = Math.max(0, prevCount + (nextOn ? 1 : -1));
    window._ggPartyOpt[docId] = { count: nextCount, reacted: nextOn };
    window._ggPartyMine[docId] = nextOn;
    ggApplyPartyBar(docId);
    var pending;
    try {
        pending = firebase.functions().httpsCallable('toggleGgReaction')({ postId: docId });
    } catch (err) {
        pending = Promise.reject(err);
    }
    pending = pending.then(function (res) {
        var data = (res && res.data) || {};
        var count = Math.max(0, Math.floor(Number(data.count) || 0));
        var reacted = data.reacted === true;
        window._ggPartyMine[docId] = reacted;
        window._ggPartyOpt[docId] = { count: count, reacted: reacted };
        if (window._ggPartyServer[docId] === count) delete window._ggPartyOpt[docId];
        ggApplyPartyBar(docId);
    }).catch(function () {
        window._ggPartyMine[docId] = prevOn;
        delete window._ggPartyOpt[docId];
        ggApplyPartyBar(docId);
        if (typeof showToast === 'function') showToast('Could not update the reaction');
    }).then(function () {
        delete window._ggPartyBusy[docId];
    });
    window._ggPartyPending = pending;
    return pending;
};

// ---- Shared reaction-bar builder — used by renderer + optimistic updater ----
function _buildAnnReactBar(docId, reactions, myUid, esc) {
    esc = esc || (typeof escapeHtml === 'function' ? escapeHtml : function(s){return String(s);});
    var html = '<div data-react-bar style="display:flex;gap:4px;margin-top:8px;flex-wrap:wrap;align-items:center;">';
    Object.keys(reactions).forEach(function(emoji) {
        var uids = reactions[emoji] || [];
        if (!uids.length) return;
        var reacted = myUid && uids.indexOf(myUid) !== -1;
        var _aUidsJson = JSON.stringify(uids);
        html += '<button onclick="event.stopPropagation();_toggleAnnouncementReaction(\''+esc(docId)+'\',\''+emoji+'\')" onmouseenter="_showReactTipFromBtn(this)" onmouseleave="_hideReactTip()" ontouchstart="_reactTouchStart(this)" ontouchend="_reactTouchEnd()" data-uids="'+_aUidsJson.replace(/"/g,'&quot;')+'" style="padding:3px 8px;border-radius:20px;border:1px solid '+(reacted?'var(--accent)':'var(--border)')+';background:'+(reacted?'rgba(247,147,26,0.12)':'var(--card-bg)')+';font-size:0.75rem;cursor:pointer;color:var(--text);display:flex;align-items:center;gap:3px;">'+emoji+'<span style="font-size:0.65rem;color:var(--text-muted);">'+uids.length+'</span></button>';
    });
    html += '<button onclick="event.stopPropagation();_showAnnReactPicker(this,\''+esc(docId)+'\')" style="padding:3px 7px;border-radius:20px;border:1px solid var(--border);background:var(--card-bg);font-size:0.75rem;cursor:pointer;color:var(--text-faint);">➕</button>';
    html += '</div>';
    return html;
}

// ---- Shared Announcement Item Renderer ----
// context: 'panel' = full chat hub, 'overlay' = floating overlay
function _renderAnnouncementItem(doc, context) {
    var m = doc.data ? doc.data() : doc;
    if (bqSkipAnnouncement(m)) return '';
    var docId = doc.id || '';
    var esc = typeof escapeHtml === 'function' ? escapeHtml : function(s) { return String(s).replace(/[&<>"']/g, function(c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]; }); };
    var timeStr = '';
    if (m.ts && m.ts.toDate) { try { timeStr = typeof timeAgo === 'function' ? timeAgo(m.ts) : ''; } catch(e) {} }

    // Process text: escape first, then linkify in order
    var text = esc(m.text || '');

    // 1a. [text](https://...) markdown links — only bitcoineducation.quest (defense in depth)
    text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, function(_, label, url) {
        try {
            var u = new URL(url.replace(/&amp;/g, '&'));
            var host = (u.hostname || '').toLowerCase();
            if (host !== 'bitcoineducation.quest' && !host.endsWith('.bitcoineducation.quest')) {
                return label; // strip unsafe links — show label only
            }
            var safeUrl = u.href.replace(/"/g, '&quot;');
            return '<a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer" style="color:var(--accent);font-weight:700;text-decoration:underline;cursor:pointer;">'+label+'</a>';
        } catch (e) {
            return label;
        }
    });

    // 1b. [text](#hash) — single-segment hashes, plus forum/post and marketplace/listing ids.
    // Never interpolate into onclick (HTML-escaped quotes decode inside attributes).
    text = text.replace(/\[([^\]]+)\]\(#([a-zA-Z0-9_\/-]+)\)/g, function(_, label, hash) {
        if (!/^(?:[A-Za-z0-9_-]+|forum\/post\/[A-Za-z0-9_-]{1,256}|marketplace\/listing\/[A-Za-z0-9_-]{1,128})$/.test(hash)) return label;
        return '<a href="#' + hash + '" data-ann-hash="' + hash + '" class="ann-hash-link" style="color:var(--accent);font-weight:700;text-decoration:underline;cursor:pointer;">'+label+'</a>';
    });

    // 2. @username mentions: link only when the uid is on the message or in the chat name cache.
    // Do not issue a new Firestore read per announcement.
    var mentionUid = (m.mentionUid && /^[A-Za-z0-9_:-]{1,128}$/.test(String(m.mentionUid))) ? String(m.mentionUid) : '';
    function _annMentionTag(rawName, knownUid) {
        var uname = String(rawName || '').trim();
        var uid = knownUid || (typeof resolveUsernameUid === 'function' ? resolveUsernameUid(uname, '') : '');
        if (typeof usernameTagHtml === 'function') {
            return usernameTagHtml(uname, uid, { at: true, alreadyEscaped: true });
        }
        if (!uid) return '@' + uname;
        return '<a href="#" data-profile-uid="' + esc(uid) + '" onclick="event.preventDefault();event.stopPropagation();if(typeof openUsernameTag===\'function\')openUsernameTag(this.getAttribute(\'data-profile-uid\'),event);else if(typeof showUserProfile===\'function\')showUserProfile(this.getAttribute(\'data-profile-uid\'));return false;" style="color:#6366f1;font-weight:700;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;" title="View profile">@' + uname + '</a>';
    }
    var _annMentionFound = false;
    text = text.replace(_mentionRe('gu'), function(_, rawName) {
        _annMentionFound = true;
        return _annMentionTag(rawName, mentionUid);
    });
    if (!_annMentionFound) {
        text = text.replace(_mentionWordRe('gu'), function(_, uname) {
            return _annMentionTag(uname, mentionUid);
        });
    }


    var isOverlay = context === 'overlay';
    var pad = isOverlay ? '10px 12px' : '12px 14px';
    var fontSize = isOverlay ? '0.78rem' : '0.82rem';
    var avatarPx = isOverlay ? 28 : 32;
    var borderR = isOverlay ? '12px' : '14px';
    var myUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
    var earnedPost = ggIsEarnedPost(m);
    var reactHtml = earnedPost ? (function () {
        var view = ggPartyView(docId, m);
        return _buildGgPartyBar(docId, view.count, view.reacted);
    })() : _buildAnnReactBar(docId, m.reactions || {}, myUid, esc);
    var badgePost = ggTrustedBadgeIds(m) !== null || (m && m.isNachoAuto === true && /earned a badge: /.test(String(m.text || '')));

    var root = document.createElement('div');
    root.setAttribute('data-ann-id', docId);
    if (earnedPost) root.setAttribute('data-gg-earned', '1');
    root.style.cssText = 'display:flex;gap:10px;align-items:flex-start;padding:' + pad + ';background:rgba(34,197,94,0.04);border:1px solid rgba(34,197,94,0.15);border-radius:' + borderR + ';';

    var avatar = document.createElement('img');
    avatar.src = '/nacho-deer.svg';
    avatar.alt = '';
    avatar.width = avatarPx;
    avatar.height = avatarPx;
    avatar.draggable = false;
    avatar.style.cssText = 'width:' + avatarPx + 'px;height:' + avatarPx + 'px;flex-shrink:0;object-fit:contain;';
    avatar.addEventListener('error', function() {
        if (avatar.dataset.fb) return;
        avatar.dataset.fb = '1';
        var fallback = document.createElement('span');
        fallback.textContent = '\uD83E\uDD8C';
        fallback.style.fontSize = avatarPx + 'px';
        fallback.style.lineHeight = '1';
        if (avatar.parentNode) avatar.parentNode.replaceChild(fallback, avatar);
    });

    var body = document.createElement('div');
    body.style.cssText = 'flex:1;min-width:0;';
    var head = document.createElement('div');
    head.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:8px;';
    var nameEl = document.createElement('span');
    nameEl.style.cssText = 'font-size:0.75rem;font-weight:700;color:#22c55e;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;';
    nameEl.textContent = 'Nacho';
    nameEl.setAttribute('data-profile-uid', 'nacho-bot');
    nameEl.setAttribute('title', 'View profile');
    nameEl.addEventListener('click', function(e) {
        if (typeof openUsernameTag === 'function') openUsernameTag('nacho-bot', e);
        else if (typeof showUserProfile === 'function') {
            e.preventDefault();
            e.stopPropagation();
            showUserProfile('nacho-bot');
        }
    });
    head.appendChild(nameEl);
    if (timeStr) {
        var timeEl = document.createElement('span');
        timeEl.style.cssText = 'font-size:0.65rem;color:var(--text-faint);';
        timeEl.textContent = timeStr;
        head.appendChild(timeEl);
    }
    var textEl = document.createElement('div');
    textEl.style.cssText = 'font-size:' + fontSize + ';color:var(--text);line-height:1.5;word-break:break-word;';
    if (badgePost) {
        ggAppendBadgeBody(textEl, m);
    } else {
        textEl.innerHTML = text;
    }
    body.appendChild(head);
    body.appendChild(textEl);
    var reactHost = document.createElement('div');
    reactHost.innerHTML = reactHtml;
    if (reactHost.firstChild) body.appendChild(reactHost.firstChild);
    root.appendChild(avatar);
    root.appendChild(body);
    return root;
}
window._renderAnnouncementItem = _renderAnnouncementItem;

// Toggle emoji reaction on an announcement doc
window._toggleAnnouncementReaction = function(docId, emoji) {
    if (!docId || typeof db === 'undefined' || !db) return;
    var myUid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : null;
    if (!myUid) { if (typeof showToast === 'function') showToast('Sign in to react'); return; }
    var esc = typeof escapeHtml === 'function' ? escapeHtml : function(s){return String(s);};
    var ref = db.collection(ANNOUNCEMENTS_COLLECTION).doc(docId);
    ref.get().then(function(snap) {
        if (!snap.exists) return;
        var reactions = snap.data().reactions || {};
        var current = reactions[emoji] || [];
        var already = current.indexOf(myUid) !== -1;
        // Optimistic local patch — build new reactions map in memory, update DOM immediately
        var patched = {};
        Object.keys(reactions).forEach(function(k) { patched[k] = reactions[k].slice(); });
        if (!patched[emoji]) patched[emoji] = [];
        if (already) {
            patched[emoji] = patched[emoji].filter(function(u) { return u !== myUid; });
        } else {
            patched[emoji] = patched[emoji].concat([myUid]);
        }
        function _applyReactBar(r) {
            var newBar = _buildAnnReactBar(docId, r, myUid, esc);
            document.querySelectorAll('[data-ann-id="' + esc(docId) + '"]').forEach(function(el) {
                var bar = el.querySelector('[data-react-bar]');
                if (bar) {
                    var tmp = document.createElement('div');
                    tmp.innerHTML = newBar;
                    bar.replaceWith(tmp.firstChild);
                }
            });
        }
        _applyReactBar(patched);
        // Fire Firestore write in background; revert if it fails
        var update = {};
        update['reactions.' + emoji] = already
            ? firebase.firestore.FieldValue.arrayRemove(myUid)
            : firebase.firestore.FieldValue.arrayUnion(myUid);
        ref.update(update).catch(function() { _applyReactBar(reactions); });
    }).catch(function() {});
};

// Full emoji picker for announcement reactions — same categories as global chat
window._showAnnReactPicker = function(btnEl, docId) {
    var old = document.getElementById('annReactPicker');
    if (old) { old.remove(); return; }
    var picker = document.createElement('div');
    picker.id = 'annReactPicker';
    var _isDark = document.body.getAttribute('data-theme') !== 'light';
    // Solid background — never transparent
    var bg = _isDark ? '#1a1a2e' : '#f0f0f5';
    picker.style.cssText = 'position:fixed;z-index:260000;background:'+bg+';border:1px solid var(--border);border-radius:16px;padding:10px;width:280px;max-height:300px;display:flex;flex-direction:column;box-shadow:0 8px 32px rgba(0,0,0,0.6);';

    var cats = Object.keys(EMOJI_CATEGORIES);
    var tabHtml = '<div style="display:flex;gap:2px;margin-bottom:6px;overflow-x:auto;-webkit-overflow-scrolling:touch;">';
    cats.forEach(function(cat, i) {
        var icon = cat === 'Smileys' ? '😀' : cat === 'Gestures' ? '🤝' : cat === 'Bitcoin' ? '<span style="background:#f7931a;color:#fff;border-radius:50%;width:1.3em;height:1.3em;display:inline-flex;align-items:center;justify-content:center;font-size:0.8em;font-weight:900;line-height:1;">₿</span>' : cat === 'Animals' ? '🐾' : cat === 'Food' ? '🍔' : cat === 'Travel' ? '🌍' : cat === 'Symbols' ? '💬' : cat === 'Objects' ? '🎁' : '✨';
        tabHtml += '<button onclick="window._switchAnnEmojiTab(\''+cat+'\')" id="annEmojiTab_'+i+'" style="padding:5px 8px;font-size:0.9rem;cursor:pointer;background:'+(i===0?'var(--accent-bg)':'none')+';border:1px solid '+(i===0?'var(--accent)':'var(--border)')+';border-radius:8px;flex-shrink:0;touch-action:manipulation;" title="'+cat+'">'+icon+'</button>';
    });
    tabHtml += '<button onclick="document.getElementById(\'annReactPicker\').remove()" style="margin-left:auto;padding:4px 7px;background:none;border:none;color:var(--text-faint);font-size:0.9rem;cursor:pointer;flex-shrink:0;">✕</button></div>';
    picker.innerHTML = tabHtml + '<div id="annEmojiGrid" style="display:flex;flex-wrap:wrap;gap:1px;overflow-y:auto;max-height:220px;justify-content:center;"></div>';

    // Position above the button
    document.body.appendChild(picker);
    var rect = btnEl.getBoundingClientRect();
    var top = rect.top - picker.offsetHeight - 8;
    if (top < 8) top = rect.bottom + 8;
    picker.style.top = top + 'px';
    picker.style.left = Math.max(8, Math.min(rect.left - 100, window.innerWidth - 296)) + 'px';

    window._switchAnnEmojiTab = function(cat) {
        var grid = document.getElementById('annEmojiGrid');
        if (!grid) return;
        var emojis = EMOJI_CATEGORIES[cat] || [];
        var html = '';
        emojis.forEach(function(e) {
            html += '<button onclick="document.getElementById(\'annReactPicker\').remove();_toggleAnnouncementReaction(\''+docId+'\',\''+e+'\')" style="padding:5px;font-size:1.2rem;cursor:pointer;background:none;border:none;border-radius:6px;touch-action:manipulation;line-height:1;" onmouseover="this.style.background=\'rgba(255,255,255,0.12)\'" onmouseout="this.style.background=\'none\'">'+e+'</button>';
        });
        grid.innerHTML = html;
        var catKeys = Object.keys(EMOJI_CATEGORIES);
        catKeys.forEach(function(c, i) {
            var t = document.getElementById('annEmojiTab_'+i);
            if (t) { t.style.background = c===cat?'var(--accent-bg)':'none'; t.style.borderColor = c===cat?'var(--accent)':'var(--border)'; }
        });
    };
    window._switchAnnEmojiTab(cats[0]);

    setTimeout(function() {
        document.addEventListener('click', function _dismiss(e) {
            var p = document.getElementById('annReactPicker');
            if (p && !p.contains(e.target)) { p.remove(); document.removeEventListener('click', _dismiss); }
        });
    }, 50);
};

// ---- Nacho Global Announcements (callable from other modules) ----

// ---- Nacho Global Chat Post (callable from other modules) ----
// Posts directly to the Global Chat tab (visible to all users, not hidden in News).
// Use for high-value activity announcements like PVP lobby joins.
window.nachoPostToGlobalChat = function(text, mentionUid) {
    if (!text || typeof db === 'undefined' || !db) return;
    var uid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : 'nacho-bot';
    // Rate limit: max 1 post per 60s per unique message key.
    var now = Date.now();
    var key = '_nachoGlobalPost_' + text.substring(0, 100);
    if (window[key] && now - window[key] < 60000) return;
    window[key] = now;
    var msgData = {
        uid: uid,
        name: '\uD83E\uDD8C Nacho',
        text: text,
        isNachoAuto: false,
        isSystemPost: true,
        ts: firebase.firestore.FieldValue.serverTimestamp()
    };
    if (mentionUid) msgData.mentionUid = mentionUid;
    // Write to global_chat so it appears in the Global tab
    db.collection(CHAT_COLLECTION).add(msgData).catch(function(e) {
        console.error('[CHAT] Nacho global post failed:', e);
    });
};

// Announcements go to the ANNOUNCEMENTS_COLLECTION (separate from global chat)
// so they don\'t spam the conversation.
window.nachoGlobalAnnounce = function(text, mentionUid) {
    // [BUG-6 FIX] Direct Firestore writes to /announcements are disabled (allow create: if false).
    // All announcements now go through the nachoAnnounce Cloud Function which enforces:
    //   - non-anonymous auth
    //   - server-side rate limit (5/60s per UID)
    //   - link allowlist (bitcoineducation.quest only)
    //   - Admin SDK write (bypasses Firestore rules safely)
    if (!text || typeof firebase === 'undefined' || !firebase.functions) return;
    if (typeof auth === 'undefined' || !auth || !auth.currentUser || auth.currentUser.isAnonymous) return;
    // Client-side dedup: max 1 announcement per 30s per unique message text
    var now = Date.now();
    var key = '_nachoAnnounce_' + text.substring(0, 100);
    if (window[key] && now - window[key] < 30000) return;
    window[key] = now;
    var effectiveMentionUid = mentionUid || auth.currentUser.uid || '';
    firebase.functions().httpsCallable('nachoAnnounce')({
        text: text,
        mentionUid: effectiveMentionUid
    }).catch(function(e) {
        console.error('[CHAT] Nacho announce failed:', e);
    });
};

// =============================================
// 📌 PINNED MESSAGE
// =============================================
var _pinUnsub = null;


function _startPinListener() {
    if (_pinUnsub) { _pinUnsub(); _pinUnsub = null; }
    if (typeof db === 'undefined' || !db) return;
    _pinUnsub = db.collection('global_chat_meta').doc('pinned')
        .onSnapshot(function(doc) {
            _renderPinnedBanner(doc.exists ? doc.data() : null);
        }, function() {});
}

// SAY-HI START
// Daily "Say hi". The client only opens chat and names the message id.
// XP, tickets, the day, and the first-toast flag are written by claimSayHi.
var SAY_HI_TOAST = '+50 XP and +1 \uD83C\uDF9F\uFE0F orange ticket for saying hi!';

function _sayHiDay() {
    if (typeof getDailyKey === 'function') return getDailyKey();
    var shifted = new Date(Date.now() - 5 * 3600000);
    return shifted.toISOString().slice(0, 10);
}

function _sayHiSignedIn() {
    return typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous;
}

function _paintSayHiButton() {
    if (typeof window._paintTodayCard === 'function') {
        try { window._paintTodayCard({ tilesOnly: true }); } catch (e) {}
        return;
    }
    var btn = document.getElementById('sayHiBtn');
    if (!btn) return;
    var emoji = document.getElementById('sayHiBtnEmoji');
    var label = document.getElementById('sayHiBtnLabel');
    var sub = document.getElementById('sayHiBtnSub');
    var claimed = typeof currentUser !== 'undefined' && currentUser && currentUser.sayHiClaimedDay === _sayHiDay();
    if (emoji) emoji.textContent = '\uD83D\uDC4B';
    if (label) label.textContent = 'Say hi!';
    if (sub) sub.textContent = claimed ? 'Done' : 'to the community';
    btn.style.color = 'var(--text)';
    btn.style.background = 'var(--card-bg)';
    btn.style.borderColor = 'var(--border)';
    btn.style.opacity = '1';
    btn.setAttribute('aria-label', claimed ? 'Say hi, completed' : 'Say hi!');
}
window._paintSayHiButton = _paintSayHiButton;

function _sayHiFocusInput() {
    var input = _gcActiveInput();
    if (!input) return;
    try { input.focus(); } catch (e) {}
}

function _openSayHiChat() {
    if (!document.getElementById('chatOverlay') && typeof createChatOverlay === 'function') createChatOverlay();
    if (!window._chatOverlayOpen) {
        if (typeof toggleChatOverlay === 'function') toggleChatOverlay();
    } else if (typeof window._switchOverlayTab === 'function') {
        window._switchOverlayTab('global');
    }
    setTimeout(_sayHiFocusInput, 60);
    setTimeout(_sayHiFocusInput, 350);
}

function _sayHiAppCheck() {
    if (typeof firebase === 'undefined' || !firebase.appCheck) return Promise.reject(new Error('appcheck'));
    var wait = (typeof window._btcAppCheckForClaim === 'function')
        ? window._btcAppCheckForClaim(8000)
        : Promise.resolve('skip');
    return wait.then(function (token) {
        if (!token) return Promise.reject(new Error('appcheck'));
        return firebase.appCheck().getToken(false).then(function (res) {
            if (!res || !res.token) return Promise.reject(new Error('appcheck'));
            return res;
        });
    });
}

function _sayHiCallable(name) {
    return firebase.functions().httpsCallable(name);
}

function _sayHiToast(text) {
    if (typeof showToast === 'function') showToast(text);
}

window.openSayHi = function() {
    _paintSayHiButton();
    if (!_sayHiSignedIn()) {
        _sayHiToast('Sign in to say hi.');
        if (typeof showSignInPrompt === 'function') showSignInPrompt();
        else if (typeof showUsernamePrompt === 'function') showUsernamePrompt();
        return;
    }
    var today = _sayHiDay();
    if (typeof currentUser !== 'undefined' && currentUser && currentUser.sayHiClaimedDay === today) {
        _paintSayHiButton();
        _sayHiToast('You already said hi today.');
        _openSayHiChat();
        return;
    }
    window._sayHiAwaitingSend = true;
    _openSayHiChat();
    if (typeof firebase === 'undefined' || !firebase.functions) return;
    // Kept so a message sent before this returns still claims after the arm.
    window._sayHiArmPromise = _sayHiAppCheck().then(function() {
        return _sayHiCallable('armSayHi')({});
    }).then(function(res) {
        var data = (res && res.data) || {};
        if (data.alreadyClaimed) {
            window._sayHiAwaitingSend = false;
            if (typeof currentUser !== 'undefined' && currentUser && data.day) currentUser.sayHiClaimedDay = data.day;
            _paintSayHiButton();
            _sayHiToast('You already said hi today.');
            return data;
        }
        if (data.success && typeof currentUser !== 'undefined' && currentUser && data.day) {
            currentUser.sayHiArmedDay = data.day;
        } else if (data.code === 'unavailable') {
            window._sayHiAwaitingSend = false;
            _sayHiToast('Say hi is unavailable on this account.');
        } else if (data.code === 'rate') {
            // Double-tap while the send is still coming. The first arm stands.
        } else if (!data.success) {
            window._sayHiAwaitingSend = false;
            _sayHiToast('Could not start Say hi. Try again.');
        }
        return data;
    }).catch(function() {
        _sayHiToast('Security check failed. Refresh the page and try again.');
    });
};

window._maybeClaimSayHi = function(messageId) {
    if (!messageId || typeof messageId !== 'string') return;
    var today = _sayHiDay();
    var awaiting = window._sayHiAwaitingSend === true;
    var armedToday = typeof currentUser !== 'undefined' && currentUser && currentUser.sayHiArmedDay === today;
    var claimedToday = typeof currentUser !== 'undefined' && currentUser && currentUser.sayHiClaimedDay === today;
    if (claimedToday) return;
    if (!awaiting && !armedToday) return;
    if (typeof firebase === 'undefined' || !firebase.functions) return;
    if (window._sayHiClaiming) return;
    window._sayHiClaiming = true;
    (window._sayHiArmPromise || Promise.resolve()).then(function() {
        return _sayHiAppCheck();
    }).then(function() {
        return _sayHiCallable('claimSayHi')({ messageId: messageId });
    }).then(function(res) {
        window._sayHiClaiming = false;
        var data = (res && res.data) || {};
        if (data.code === 'ok') {
            window._sayHiAwaitingSend = false;
            if (typeof currentUser !== 'undefined' && currentUser) {
                var gained = (Number(data.xpAwarded) || 0) + (Number(data.overflowRedeemed) || 0);
                if (gained > 0) currentUser.points = (Number(currentUser.points) || 0) + gained;
                if (data.tickets) currentUser.orangeTickets = (Number(currentUser.orangeTickets) || 0) + Number(data.tickets);
                if (data.day) currentUser.sayHiClaimedDay = data.day;
                currentUser.sayHiToastSeen = true;
            }
            if (typeof updateRankUI === 'function') updateRankUI();
            _paintSayHiButton();
            if (data.showToast === true) _sayHiToast(SAY_HI_TOAST);
        } else if (data.alreadyClaimed) {
            window._sayHiAwaitingSend = false;
            if (typeof currentUser !== 'undefined' && currentUser && data.day) currentUser.sayHiClaimedDay = data.day;
            _paintSayHiButton();
        } else if (data.code === 'short' || data.code === 'empty') {
            _sayHiToast('Send a short hello to earn today\u2019s Say hi.');
        } else if (data.code === 'before-press' || data.code === 'no-arm') {
            _sayHiToast('Press Say hi, then send a new message.');
        } else if (data.code === 'unavailable') {
            window._sayHiAwaitingSend = false;
            _sayHiToast('Say hi is unavailable on this account.');
        } else if (data.code === 'rate') {
            _sayHiToast('Slow down a moment, then send your hello.');
        }
    }).catch(function() {
        window._sayHiClaiming = false;
        if (!window._sayHiClaimRetried) {
            window._sayHiClaimRetried = true;
            setTimeout(function() { window._maybeClaimSayHi(messageId); }, 1500);
            return;
        }
        if (typeof showToast === 'function') showToast('Say hi did not go through. Send your hello once more.');
    });
};

var _sayHiPaintTries = 0;
var _sayHiPaintTimer = setInterval(function() {
    _sayHiPaintTries++;
    if (typeof window._paintTodayCard === 'function' || _sayHiPaintTries > 20) {
        clearInterval(_sayHiPaintTimer);
        return;
    }
    _paintSayHiButton();
}, 1000);
if (typeof auth !== 'undefined' && auth && typeof auth.onAuthStateChanged === 'function') {
    try { auth.onAuthStateChanged(function() { setTimeout(_paintSayHiButton, 600); }); } catch (e) {}
}
// SAY-HI END
// REPLY-BONUS START
// Hidden. Nothing in the chat UI mentions this. The server decides the XP.
function _maybeClaimReplyBonus(messageId) {
    if (!messageId || typeof messageId !== 'string') return;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(messageId)) return;
    if (typeof firebase === 'undefined' || !firebase.functions || !firebase.appCheck) return;
    if (typeof auth === 'undefined' || !auth || !auth.currentUser || auth.currentUser.isAnonymous) return;
    var wait = (typeof window._btcAppCheckForClaim === 'function')
        ? window._btcAppCheckForClaim(8000)
        : Promise.resolve('skip');
    wait.then(function (token) {
        if (!token) return null;
        return firebase.appCheck().getToken(false);
    }).then(function (ready) {
        if (!ready || !ready.token) return null;
        return firebase.functions().httpsCallable('claimReplyBonus')({ messageId: messageId });
    }).then(function(res) {
        var data = (res && res.data) || {};
        if (data.showToast !== true) return;
        var n = Math.round(Number(data.xp));
        if (!isFinite(n) || n <= 0 || n > 50) return;
        if (typeof currentUser !== 'undefined' && currentUser) {
            currentUser.points = (Number(currentUser.points) || 0) + n;
        }
        if (typeof updateRankUI === 'function') updateRankUI();
        var text = data.first === true
            ? '\uD83D\uDCAC +' + n + ' XP for joining the conversation!'
            : '+' + n + ' XP';
        if (typeof showToast === 'function') showToast(text);
    }).catch(function() {});
}
// REPLY-BONUS END
window.formatChatText = formatChatText;
window._chatMentionTargets = _chatMentionTargets;
window.isOfficialUpdatesSender = isOfficialUpdatesSender;
window.parseOfficialChatCta = parseOfficialChatCta;
window.isAllowedOfficialChatRoute = isAllowedOfficialChatRoute;
window.createOfficialChatCtaButton = createOfficialChatCtaButton;
window.attachOfficialChatCtas = attachOfficialChatCtas;
window.isNachoFavorAnnouncement = isNachoFavorAnnouncement;
window.createStartHashingButton = createStartHashingButton;
window.attachFavorHashCtas = attachFavorHashCtas;
window.openFavorHashingScreen = openFavorHashingScreen;
console.log('[CHAT] Global chat module loaded');
}();


function _renderPinnedBanner(pin) {
    var el = document.getElementById('globalChatMessages');
    if (!el) return;
    var old = document.getElementById('chatPinnedBanner');
    if (old) old.remove();
    if (!pin || !pin.text) return;

    var isAdmin = window._isAdminClaim === true;

    var preview = (pin.text || '').substring(0, 80) + ((pin.text || '').length > 80 ? '...' : '');
    var author = typeof escapeHtml === 'function' ? escapeHtml(pin.authorName || 'Admin') : (pin.authorName || 'Admin');
    var previewHtml = typeof escapeHtml === 'function' ? escapeHtml(preview) : preview;

    var banner = document.createElement('div');
    banner.id = 'chatPinnedBanner';
    banner.style.cssText = 'position:sticky;top:0;z-index:10;background:var(--bg-side,#0a0a0f);border-left:3px solid var(--accent,#f7931a);border-bottom:1px solid rgba(247,147,26,0.15);padding:8px 12px;display:flex;align-items:center;gap:8px;cursor:pointer;';
    banner.innerHTML =
        '<span style="font-size:0.75rem;flex-shrink:0;">📌</span>' +
        '<div style="flex:1;min-width:0;overflow:hidden;">' +
            '<span style="font-size:0.65rem;font-weight:700;color:var(--accent);margin-right:4px;">@' + author + ':</span>' +
            '<span style="font-size:0.72rem;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + previewHtml + '</span>' +
        '</div>' +
        (isAdmin ? '<button onclick="event.stopPropagation();unpinChatMessage()" title="Unpin" style="flex-shrink:0;background:none;border:none;color:var(--text-faint);font-size:0.8rem;cursor:pointer;padding:2px 6px;opacity:0.6;transition:0.2s;" onmouseover="this.style.opacity=1" onmouseout="this.style.opacity=0.6">✕</button>' : '');

    banner.onclick = function(e) {
        if (e.target.tagName === 'BUTTON') return;
        if (pin.msgId) {
            window._scrollToChatMsg(pin.msgId);
            return;
        }
        el.scrollTop = 0;
    };

    el.insertBefore(banner, el.firstChild);
}

window.pinChatMessage = function(msgId) {
    if (typeof db === 'undefined' || !db) return;
    if (!auth || !auth.currentUser) { if (typeof showToast === 'function') showToast('Not signed in'); return; }
    // Look up text and author from cached messages — avoids inline escaping issues with long/special-char messages
    var _cachedMsg = (window._chatAllMsgs || []).find(function(m) { return m._id === msgId; });
    var text = _cachedMsg ? (_cachedMsg.text || '') : '';
    var authorName = _cachedMsg ? (_cachedMsg.name || 'Anon') : 'Anon';
    // Force-refresh token so admin claim is current — stale token silently fails Firestore rules
    auth.currentUser.getIdTokenResult(true).then(function(tokenResult) {
        window._isAdminClaim = tokenResult.claims.admin === true;
        if (!window._isAdminClaim) { if (typeof showToast === 'function') showToast('\u274c Admin access required to pin messages'); return; }
        _doPinChatMessage(msgId, text, authorName);
    }).catch(function(e) {
        if (typeof showToast === 'function') showToast('\u274c Token refresh failed: ' + (e.message || e));
    });
};
window._doPinChatMessage = function(msgId, text, authorName) {
    db.collection('global_chat_meta').doc('pinned').get().then(function(doc) {
        if (doc.exists && doc.data() && doc.data().text) {
            if (!confirm('Replace the current pinned message?')) return Promise.reject('cancelled');
        }
        return db.collection('global_chat_meta').doc('pinned').set({
            msgId: msgId,
            text: text,
            authorName: authorName,
            pinnedBy: auth.currentUser ? auth.currentUser.uid : '',
            ts: firebase.firestore.FieldValue.serverTimestamp()
        });
    }).then(function() {
        if (typeof showToast === 'function') showToast('📌 Message pinned!');
    }).catch(function(e) {
        if (e !== 'cancelled' && typeof showToast === 'function') showToast('Failed to pin: ' + (e.message || e.code || e));
    });
};

window.unpinChatMessage = function() {
    if (!confirm('Unpin this message?')) return;
    if (typeof db === 'undefined' || !db) return;
    if (!auth || !auth.currentUser) { if (typeof showToast === 'function') showToast('Not signed in'); return; }
    auth.currentUser.getIdTokenResult(true).then(function(tokenResult) {
        window._isAdminClaim = tokenResult.claims.admin === true;
        if (!window._isAdminClaim) { if (typeof showToast === 'function') showToast('\u274c Admin access required'); return; }
        db.collection('global_chat_meta').doc('pinned').delete()
            .then(function() { if (typeof showToast === 'function') showToast('📌 Message unpinned.'); })
            .catch(function(e) { if (typeof showToast === 'function') showToast('Failed to unpin: ' + (e.message || e.code)); });
    }).catch(function(e) {
        if (typeof showToast === 'function') showToast('\u274c Token refresh failed: ' + (e.message || e));
    });
};
