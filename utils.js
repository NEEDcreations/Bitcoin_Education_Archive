// ============================================================
// Bitcoin Education Archive — Shared Utilities
// [AUDIT FIX] Extracted from duplicate definitions across files.
// Load BEFORE all other local scripts in index.html.
// ============================================================

/**
 * Safe cover image URL helper
 * Returns provided URL or a placeholder if missing/invalid
 * @param {string} url - image URL
 * @returns {string} - sanitized or fallback URL
 */
// Safe SVG placeholder (music note icon)
var _SAFE_COVER_PLACEHOLDER = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj48cmVjdCB3aWR0aD0iMTAwJSIgaGVpZ2h0PSIxMDAlIiBmaWxsPSIjMWUxYTJlIi8+PHRleHQgeD0iNTAlIiB5PSI1MCUiIGZpbGw9IiNmNzkzMWEiIGZvbnQtc2l6ZT0iMjAiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGR5PSIuM2VtIj7wnY61PC90ZXh0Pjwvc3ZnPg==';

function _safeCover(url) {
    if (!url || typeof url !== 'string' || url.trim() === '') {
        return _SAFE_COVER_PLACEHOLDER;
    }
    var trimmed = url.trim();
    var lower = trimmed.toLowerCase();

    // [SECURITY FIX] Block javascript:, data:text/html:, vbscript:, blob: URIs
    if (/^(javascript|data:text\/html|vbscript|blob):/i.test(lower)) {
        console.warn('[XSS BLOCKED] Malicious image URL scheme rejected:', trimmed.substring(0, 50));
        return _SAFE_COVER_PLACEHOLDER;
    }

    // [SECURITY FIX] Only allow https:// or data:image/ URLs
    if (!/^(https:\/\/|data:image\/)/i.test(trimmed)) {
        console.warn('[XSS BLOCKED] Invalid URL scheme (must be https:// or data:image/):', trimmed.substring(0, 50));
        return _SAFE_COVER_PLACEHOLDER;
    }

    // [SECURITY FIX] Strip characters that could break out of HTML attributes
    var sanitized = trimmed.replace(/["'<>\\]/g, '');

    return sanitized;
}

// ---- Safe JSON parse from localStorage ----
// [AUDIT FIX #16] Prevents uncaught exceptions from corrupted localStorage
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

// ---- HTML Escape ----
// Prevents XSS in user-generated content rendered as innerHTML
function escapeHtml(str) {
    if (typeof str === 'number') str = String(str);
    else if (typeof str !== 'string') return '';
    if (!str) return '';
    var div = document.createElement('div');
    div.appendChild(document.createTextNode(str));
    // div.innerHTML encodes <, >, & but NOT " or ' — both can break out of
    // HTML attribute contexts (e.g. src="...", onerror="..."). Encode them
    // explicitly so escapeHtml is safe in element-text AND attribute contexts.
    return div.innerHTML.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}


// ---- Clickable username tags ----
// One shared helper for profile links. Display names and uids always go
// through escapeHtml (or textContent). Never build HTML from raw names.
// Prefer appendUsernameTag in DOM paths. Use usernameTagHtml only in
// existing innerHTML renderers.
/* USERNAME_TAGS_START */
var USERNAME_TAG_STYLE = 'color:#6366f1;font-weight:700;cursor:pointer;text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;';

function usernameTagUidOk(uid) {
    return typeof uid === 'string' && /^[A-Za-z0-9_:-]{1,128}$/.test(uid);
}

function resolveUsernameUid(name, knownUid) {
    if (usernameTagUidOk(knownUid)) return knownUid;
    var needle = String(name == null ? '' : name).replace(/^@/, '').trim();
    if (!needle) return '';
    var lower = needle.toLowerCase();
    if (lower === 'nacho' || needle === '\uD83E\uDD8C Nacho') return 'nacho-bot';
    var cache = null;
    if (typeof window !== 'undefined' && window && window._chatUsers) cache = window._chatUsers;
    else if (typeof _chatUsers !== 'undefined') cache = _chatUsers;
    if (!cache) return '';
    for (var uid in cache) {
        if (!Object.prototype.hasOwnProperty.call(cache, uid)) continue;
        if (!usernameTagUidOk(uid)) continue;
        var cand = cache[uid];
        if (typeof cand === 'string' && cand && (cand === needle || cand.toLowerCase() === lower)) return uid;
    }
    return '';
}

function openUsernameTag(uid, ev) {
    if (ev) {
        if (ev.preventDefault) ev.preventDefault();
        if (ev.stopPropagation) ev.stopPropagation();
    }
    if (!usernameTagUidOk(uid)) return;
    if (typeof showUserProfile === 'function') showUserProfile(uid);
}

function _usernameTagEscape(str) {
    if (typeof escapeHtml === 'function') return escapeHtml(str);
    return String(str == null ? '' : str).replace(/[&<>"']/g, function(c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
}

function appendUsernameTag(parent, name, uid, opts) {
    if (!parent) return null;
    opts = opts || {};
    var raw = String(name == null ? '' : name);
    var core = raw.replace(/^@/, '');
    var resolved = resolveUsernameUid(core, uid);
    var label = raw;
    if (opts.at === true && label && label.charAt(0) !== '@') label = '@' + core;
    if (!resolved) {
        parent.appendChild(document.createTextNode(opts.fallback != null ? opts.fallback : raw));
        return null;
    }
    var el = document.createElement(opts.tag || 'a');
    if ((el.tagName || opts.tag || 'a').toLowerCase() === 'a') el.href = '#';
    el.textContent = opts.text != null ? opts.text : label;
    el.style.cssText = USERNAME_TAG_STYLE + (opts.style || '');
    el.setAttribute('data-profile-uid', resolved);
    el.setAttribute('title', opts.title || 'View profile');
    el.addEventListener('click', function(e) {
        openUsernameTag(el.getAttribute('data-profile-uid'), e);
    });
    parent.appendChild(el);
    return el;
}

function usernameTagHtml(name, uid, opts) {
    opts = opts || {};
    var raw = String(name == null ? '' : name);
    var core = raw.replace(/^@/, '');
    var display = raw;
    if (opts.at === true && display && display.charAt(0) !== '@') display = '@' + core;
    var resolved = resolveUsernameUid(core, uid);
    var safeName = opts.alreadyEscaped ? display : _usernameTagEscape(display);
    if (!resolved) return safeName;
    var safeUid = _usernameTagEscape(resolved);
    var title = opts.alreadyEscaped ? (opts.title || 'View profile') : _usernameTagEscape(opts.title || 'View profile');
    return '<a href="#" data-profile-uid="' + safeUid + '" onclick="event.preventDefault();event.stopPropagation();if(typeof openUsernameTag===\'function\')openUsernameTag(this.getAttribute(\'data-profile-uid\'),event);return false;" style="' + USERNAME_TAG_STYLE + '" title="' + title + '">' + safeName + '</a>';
}

if (typeof window !== 'undefined') {
    window.usernameTagUidOk = usernameTagUidOk;
    window.resolveUsernameUid = resolveUsernameUid;
    window.openUsernameTag = openUsernameTag;
    window.appendUsernameTag = appendUsernameTag;
    window.usernameTagHtml = usernameTagHtml;
}
/* USERNAME_TAGS_END */

// ---- Safe URL ----
// One shared URL check. Returns the trimmed URL when it is http(s) with a
// host, a same-site path, or a base64 raster data image, and '' otherwise.
// It does not escape: callers escape the result for the HTML context.
function sanitizeUrl(url) {
    if (typeof url !== 'string' || !url) return '';
    var u = url.trim();
    if (!u || /[\u0000-\u0020\u007f-\u009f]/.test(u)) return '';
    if (/^https?:\/\/[^\/\\]/i.test(u)) return u;
    if (/^\/(?![\/\\])/.test(u)) return u;
    if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(u)) return u;
    return '';
}

// ---- Time Ago ----
// Converts a Firestore timestamp or Date to human-readable relative time
function timeAgo(ts) {
    if (!ts) return '';
    var date;
    if (ts.toDate) {
        date = ts.toDate();
    } else if (ts instanceof Date) {
        date = ts;
    } else {
        date = new Date(ts);
    }
    var diff = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diff < 60) return 'just now';
    if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
    if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
    if (diff < 604800) return Math.floor(diff / 86400) + 'd ago';
    return date.toLocaleDateString();
}

// ---- Page Visibility: pause/resume intervals when tab is hidden ----
// Prevents wasted CPU and API calls in background tabs
(function() {
    var _registeredIntervals = [];
    var _pausedIntervals = [];

    window.registerInterval = function(fn, ms, name) {
        var id = setInterval(fn, ms);
        _registeredIntervals.push({ id: id, fn: fn, ms: ms, name: name || 'unnamed' });
        return id;
    };

    document.addEventListener('visibilitychange', function() {
        if (document.hidden) {
            // Tab hidden — pause all registered intervals
            _registeredIntervals.forEach(function(entry) {
                clearInterval(entry.id);
            });
            _pausedIntervals = _registeredIntervals.slice();
            _registeredIntervals = [];
        } else {
            // Tab visible — resume all paused intervals
            _pausedIntervals.forEach(function(entry) {
                entry.fn(); // Run immediately on resume
                entry.id = setInterval(entry.fn, entry.ms);
                _registeredIntervals.push(entry);
            });
            _pausedIntervals = [];
        }
    });
})();

// ============================================================
// 🟠 Premium Tier System
// ============================================================

/** Check if current user has active premium */
function isPremium() {
    return typeof currentUser !== 'undefined' && currentUser && currentUser.premium && currentUser.premium.active === true;
}

// Server faucet cap (functions/index.js FAUCET.MAX_LIFETIME_PER_USER_SATS).
// Exposed on window so ranking.js still sees it after the bundle is minified.
var SAT_LIFETIME_CAP = 15000;
window.SAT_LIFETIME_CAP = SAT_LIFETIME_CAP;

/** Lifetime sat cap. The server faucet is a flat 15,000 for every account. */
function getSatCap() {
    return SAT_LIFETIME_CAP;
}
window.getSatCap = getSatCap;

// Claimable sats from server-maintained counters only.
// floor(max(0, points - pointsClaimed - pointsDonated - pointsExchanged - unclaimableXp) / 10),
// unclaimableXp is activity the server could not verify. It stays on points for the
// profile total and is left out of sats, donations, and ticket exchange.
// then limited by satsWithdrawn against the lifetime cap.
function claimableSats(user, cap) {
    var u = user || {};
    var points = Number(u.points) || 0;
    var claimed = Number(u.pointsClaimed) || 0;
    var donated = Number(u.pointsDonated) || 0;
    var exchanged = Number(u.pointsExchanged) || 0;
    var unclaimable = Number(u.unclaimableXp) || 0;
    var withdrawn = Number(u.satsWithdrawn) || 0;
    if (withdrawn < 0) withdrawn = 0;
    if (unclaimable < 0) unclaimable = 0;
    var balance = Math.floor(Math.max(0, points - claimed - donated - exchanged - unclaimable) / 10);
    var limit = (typeof cap === 'number' && isFinite(cap)) ? cap : SAT_LIFETIME_CAP;
    if (cap == null && typeof getSatCap === 'function') limit = getSatCap();
    var lifetimeLeft = Math.max(0, limit - withdrawn);
    return {
        balance: balance,
        lifetimeLeft: lifetimeLeft,
        claimable: Math.min(balance, lifetimeLeft),
        cap: limit,
        withdrawn: withdrawn
    };
}
window.claimableSats = claimableSats;

/** Premium tier constants */
// ---- Faction Username Styling ----
// Returns inline CSS string for faction-colored usernames.
// Cyber Hornets: yellow text, black outline
// Honey Badgers: black text, white outline
// Usage: style="' + window._factionNameStyle(faction) + '"
window._factionNameStyle = function(faction) {
    if (faction === 'cyber_hornets') {
        return 'color:#f7e400;text-shadow:-1px -1px 0 #000,1px -1px 0 #000,-1px 1px 0 #000,1px 1px 0 #000;font-weight:700;';
    }
    if (faction === 'honey_badgers') {
        return 'color:#1a1a1a;text-shadow:-1px -1px 0 #fff,1px -1px 0 #fff,-1px 1px 0 #fff,1px 1px 0 #fff;font-weight:700;';
    }
    return '';
};

var PREMIUM_CONFIG = {
    FREE_SAT_CAP: 15000,
    PREMIUM_SAT_CAP: 21000,
    FREE_SPINS: 1,
    PREMIUM_SPINS: 3,
    MONTHLY_PRICE_USD: 4.99,
    YEARLY_PRICE_USD: 42,
    LIFETIME_SATS: 210000,
    TIER_NAME: 'Bitcoin Maxi'
};

// ---- Education topic cache buster ----
// Appended to channel JSON fetches so a data edit is not stuck in the SW cache.
var DATA_CACHE_BUSTER = '20261027b';
function withDataCacheBuster(url) {
    if (!url || typeof url !== 'string') return url;
    if (/[?&]v=/.test(url)) return url;
    return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'v=' + DATA_CACHE_BUSTER;
}

// ---- Display-time strong-language mask ----
// Shared helper in the same role as a Beats beatsCensor: captions stay intact
// in the data files, and the reader sees the first and last letter (F**k).
// URLs are left untouched here so links keep working; censorUrlLabel masks
// the visible label only.
function maskStrongWord(word) {
    if (!word) return word;
    if (word.length <= 2) return word.charAt(0) + '*';
    var stars = '';
    for (var i = 0; i < word.length - 2; i++) stars += '*';
    return word.charAt(0) + stars + word.charAt(word.length - 1);
}
function censorUrlLabel(url) {
    if (!url) return url;
    return String(url).replace(/motherfuck(?:ing|ed|ers|er|s)?|fuck(?:ing|ed|ers|er|s)?/gi, function(w) {
        return maskStrongWord(w);
    });
}
function censorText(text) {
    if (!text || typeof text !== 'string') return text || '';
    var urls = [];
    var protectedText = text.replace(/https?:\/\/[^\s<>"']+/gi, function(u) {
        urls.push(u);
        return '\u0000URL' + (urls.length - 1) + '\u0000';
    });
    protectedText = protectedText.replace(/\b(?:motherfuck(?:ing|ed|ers|er|s)?|fuck(?:ing|ed|ers|er|s)?)\b/gi, function(w) {
        return maskStrongWord(w);
    });
    return protectedText.replace(/\u0000URL(\d+)\u0000/g, function(_, i) {
        return urls[Number(i)];
    });
}

// Startup logs stay quiet on the live site. localhost, a dev.* host,
// localStorage btc_debug=1, or ?btc_debug=1 turns them back on.
(function() {
    if (typeof window === 'undefined') return;
    var _log = (typeof console !== 'undefined' && console.log) ? console.log.bind(console) : function() {};
    window.btcDebugEnabled = function() {
        try {
            if (window.BTC_DEBUG) return true;
            var host = String((window.location && window.location.hostname) || '').toLowerCase();
            if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.indexOf('dev.') === 0) return true;
            if (window.localStorage && window.localStorage.getItem('btc_debug') === '1') return true;
            var search = String((window.location && window.location.search) || '');
            if (/(?:^|[?&])btc_debug=1(?:&|$)/.test(search)) return true;
        } catch (e) {}
        return false;
    };
    window.btcDebugLog = function() {
        if (!window.btcDebugEnabled()) return;
        try { _log.apply(console, arguments); } catch (e) {}
    };
})();

// ---- ID badges (server-set role chips for chat and profiles) ----
// Source of truth: users.role / users.isAdmin / users.admin / users.coreContributorUntil.
// Those fields are not client-writable (firestore.rules profileUpdateBlocked /
// userProfileServerOnlyKeys). Chat and other-user views read the public_profiles
// mirror (Admin SDK only). Never trust displayBadge, equippedBadge, artistProfile,
// activeTitle, or client-set message fields. hasCoreContributor on a global_chat
// message is an allowed fallback because create rules re-check coreContributorUntil.
var ID_BADGE_CHIP_BASE = 'display:inline-block;margin-left:4px;padding:1px 6px;border-radius:8px;font-size:0.62rem;font-weight:700;vertical-align:middle;line-height:1.3;white-space:nowrap;';
var ID_BADGE_ROLE_MAP = {
    admin: { id: 'admin', label: 'ADMIN', title: 'Admin', style: 'background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.4);color:#f87171;' },
    administrator: { id: 'admin', label: 'ADMIN', title: 'Admin', style: 'background:rgba(239,68,68,0.18);border:1px solid rgba(239,68,68,0.4);color:#f87171;' },
    support: { id: 'support', label: 'SUPPORT', title: 'Support', style: 'background:rgba(56,189,248,0.16);border:1px solid rgba(56,189,248,0.4);color:#38bdf8;' },
    staff: { id: 'staff', label: 'STAFF', title: 'Staff', style: 'background:rgba(129,140,248,0.16);border:1px solid rgba(129,140,248,0.4);color:#818cf8;' },
    moderator: { id: 'mod', label: 'MOD', title: 'Moderator', style: 'background:rgba(45,212,191,0.16);border:1px solid rgba(45,212,191,0.4);color:#2dd4bf;' },
    mod: { id: 'mod', label: 'MOD', title: 'Moderator', style: 'background:rgba(45,212,191,0.16);border:1px solid rgba(45,212,191,0.4);color:#2dd4bf;' },
    artist: { id: 'artist', label: 'ARTIST', title: 'Artist', style: 'background:rgba(232,121,249,0.16);border:1px solid rgba(232,121,249,0.4);color:#e879f9;' },
    core_contributor: { id: 'core', label: '🔧 Core Contributor', title: 'Core Contributor — BIP Breakthrough', style: 'background:rgba(247,147,26,0.18);border:1px solid rgba(247,147,26,0.35);color:#f97316;' },
    'core contributor': { id: 'core', label: '🔧 Core Contributor', title: 'Core Contributor — BIP Breakthrough', style: 'background:rgba(247,147,26,0.18);border:1px solid rgba(247,147,26,0.35);color:#f97316;' }
};
var ID_BADGE_CORE = ID_BADGE_ROLE_MAP.core_contributor;
var ID_BADGE_ADMIN = ID_BADGE_ROLE_MAP.admin;
var ID_BADGE_ORDER = ['admin', 'support', 'staff', 'mod', 'artist', 'core', 'rank10', 'rank25', 'rank50'];
// Leaderboard rank tags. users.rankTag is server-set from the all-time XP snapshot
// (refreshXpAllPvpRaidBoards), mirrored to public_profiles. Never read from a client field.
var ID_BADGE_RANK_MAP = {
    top10: { id: 'rank10', kind: 'rank', label: 'TOP 10', title: 'Top 10 on the all-time XP leaderboard', style: 'background:rgba(250,204,21,0.18);border:1px solid rgba(250,204,21,0.5);color:#facc15;' },
    top25: { id: 'rank25', kind: 'rank', label: 'TOP 25', title: 'Top 25 on the all-time XP leaderboard', style: 'background:rgba(203,213,225,0.16);border:1px solid rgba(203,213,225,0.45);color:#cbd5e1;' },
    top50: { id: 'rank50', kind: 'rank', label: 'TOP 50', title: 'Top 50 on the all-time XP leaderboard', style: 'background:rgba(205,127,50,0.18);border:1px solid rgba(205,127,50,0.45);color:#e0a060;' }
};
var SHOWN_TAG_VALUES = ['id', 'rank', 'core', 'none'];

function _idBadgeEsc(s) {
    if (typeof escapeHtml === 'function') return escapeHtml(s);
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function _idBadgeUntilMs(until) {
    if (until == null || until === false) return 0;
    if (typeof until === 'number' && isFinite(until)) return until < 1e12 ? until * 1000 : until;
    if (typeof until.toMillis === 'function') {
        try { return until.toMillis(); } catch (e) { return 0; }
    }
    if (typeof until.seconds === 'number') return until.seconds * 1000;
    var n = Date.parse(until);
    return isNaN(n) ? 0 : n;
}

function _idBadgeRoleKeys(role) {
    var keys = [];
    if (role == null || role === '') return keys;
    var list = Array.isArray(role) ? role : String(role).split(/[,|]/);
    for (var i = 0; i < list.length; i++) {
        var key = String(list[i] || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
        if (key === 'corecontributor') key = 'core_contributor';
        if (key && keys.indexOf(key) === -1) keys.push(key);
    }
    return keys;
}

function _idBadgePickProfile(src) {
    var out = {};
    if (!src || typeof src !== 'object') return out;
    if (src.role != null) out.role = src.role;
    if (src.isAdmin != null) out.isAdmin = src.isAdmin;
    if (src.admin != null) out.admin = src.admin;
    if (src.coreContributorUntil != null) out.coreContributorUntil = src.coreContributorUntil;
    if (src.rankTag != null) out.rankTag = src.rankTag;
    if (src.shownTag != null) out.shownTag = src.shownTag;
    return out;
}

window._idBadgesFromProfile = function(profile, extras) {
    var src = profile || {};
    var extra = extras || {};
    var seen = {};
    var badges = [];
    function add(def) {
        if (!def || seen[def.id]) return;
        seen[def.id] = true;
        badges.push(def);
    }
    var adminFlag = src.isAdmin === true || src.admin === true || extra.isAdminClaim === true;
    if (adminFlag) add(ID_BADGE_ADMIN);
    var keys = _idBadgeRoleKeys(src.role);
    for (var i = 0; i < keys.length; i++) {
        var def = Object.prototype.hasOwnProperty.call(ID_BADGE_ROLE_MAP, keys[i]) ? ID_BADGE_ROLE_MAP[keys[i]] : (Object.prototype.hasOwnProperty.call(ID_BADGE_ROLE_MAP, keys[i].replace(/_/g, ' ')) ? ID_BADGE_ROLE_MAP[keys[i].replace(/_/g, ' ')] : null);
        if (def) add(def);
    }
    var now = typeof extra.now === 'number' ? extra.now : Date.now();
    if (_idBadgeUntilMs(src.coreContributorUntil) > now || extra.hasCoreContributor === true) add(ID_BADGE_CORE);
    var rank = Object.prototype.hasOwnProperty.call(ID_BADGE_RANK_MAP, src.rankTag) ? ID_BADGE_RANK_MAP[src.rankTag] : null;
    if (rank) add(rank);
    badges.sort(function(a, b) {
        return ID_BADGE_ORDER.indexOf(a.id) - ID_BADGE_ORDER.indexOf(b.id);
    });
    return window._idBadgesApplyShown(badges, src.shownTag);
};

// shownTag is the player's pick among the tags they hold. Missing = show all they hold.
// none hides every tag. id = role badges only. rank = the Top N tag. core = Core Contributor.
window._idBadgesApplyShown = function(badges, shownTag) {
    var pick = shownTag;
    if (pick == null || pick === '') return badges;
    if (SHOWN_TAG_VALUES.indexOf(pick) === -1 || pick === 'none') return [];
    return badges.filter(function(b) {
        if (pick === 'rank') return b.kind === 'rank';
        if (pick === 'core') return b.id === 'core';
        return b.kind !== 'rank' && b.id !== 'core';
    });
};

window._idBadgeChipsHtml = function(badges) {
    var list = badges || [];
    if (!list.length) return '';
    var html = '';
    for (var i = 0; i < list.length; i++) {
        var b = list[i];
        html += '<span title="' + _idBadgeEsc(b.title || b.label) + '" style="' + ID_BADGE_CHIP_BASE + b.style + '">' + _idBadgeEsc(b.label) + '</span>';
    }
    return html;
};

window._idBadgeCache = window._idBadgeCache || Object.create(null);
window._idBadgeInflight = window._idBadgeInflight || Object.create(null);

window._idBadgeSeedSelf = function(uid) {
    var picked = {};
    try {
        if (typeof auth !== 'undefined' && auth && auth.currentUser && auth.currentUser.uid === uid && typeof currentUser !== 'undefined' && currentUser) {
            picked = _idBadgePickProfile(currentUser);
        }
        if (typeof auth !== 'undefined' && auth && auth.currentUser && auth.currentUser.uid === uid && window._isAdminClaim) {
            picked.isAdmin = true;
        }
    } catch (e) {}
    return picked;
};

window._idBadgeSlotHtml = function(uid, extras) {
    var id = String(uid || '');
    if (!id || id === 'nacho-bot' || id === 'system') return '';
    var extra = extras || {};
    var profile = window._idBadgeCache[id] || window._idBadgeSeedSelf(id);
    if (profile && (profile.role || profile.isAdmin || profile.admin || profile.coreContributorUntil || profile.rankTag || profile.shownTag) && !window._idBadgeCache[id]) {
        window._idBadgeCache[id] = profile;
    }
    var chips = window._idBadgeChipsHtml(window._idBadgesFromProfile(profile, extra));
    var coreAttr = extra.hasCoreContributor ? ' data-id-badges-core="1"' : '';
    return ' <span class="bq-id-badges" data-id-badges-uid="' + _idBadgeEsc(id) + '"' + coreAttr + ' style="display:inline-flex;flex-wrap:wrap;align-items:center;max-width:100%;vertical-align:middle;">' + chips + '</span>';
};

window._idBadgePaint = function(root, uid, profile, extras) {
    if (!root || !root.querySelectorAll || !uid) return;
    var html = window._idBadgeChipsHtml(window._idBadgesFromProfile(profile, extras));
    var nodes = root.querySelectorAll('[data-id-badges-uid="' + String(uid).replace(/"/g, '') + '"]');
    for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var localExtra = Object.assign({}, extras || {});
        if (el.getAttribute('data-id-badges-core') === '1') localExtra.hasCoreContributor = true;
        nodes[i].innerHTML = window._idBadgeChipsHtml(window._idBadgesFromProfile(profile, localExtra));
    }
    return html;
};

window._idBadgeFill = function(root) {
    if (typeof document === 'undefined') return;
    var scope = (root && root.querySelectorAll) ? root : document;
    var nodes = scope.querySelectorAll('[data-id-badges-uid]');
    if (!nodes.length) return;
    var need = [];
    var seen = Object.create(null);
    for (var i = 0; i < nodes.length; i++) {
        var uid = nodes[i].getAttribute('data-id-badges-uid') || '';
        if (!uid || uid === 'nacho-bot' || uid === 'system' || seen[uid]) continue;
        seen[uid] = true;
        var cached = window._idBadgeCache[uid] || window._idBadgeSeedSelf(uid);
        if (cached && (cached === window._idBadgeCache[uid] || cached.role || cached.isAdmin || cached.admin || cached.coreContributorUntil || cached.rankTag || cached.shownTag || window._isAdminClaim)) {
            if (!window._idBadgeCache[uid]) window._idBadgeCache[uid] = cached;
            window._idBadgePaint(scope, uid, window._idBadgeCache[uid], {});
            // Still refresh from public_profiles when we only have a self-seed? Skip if cached from a fetch (marked).
            if (window._idBadgeCache[uid] && window._idBadgeCache[uid]._fromPublic) continue;
        }
        need.push(uid);
    }
    if (!need.length || typeof db === 'undefined' || !db) return;
    need.forEach(function(uid) {
        if (window._idBadgeInflight[uid]) return;
        window._idBadgeInflight[uid] = true;
        var go = function() {
            return db.collection('public_profiles').doc(uid).get({ source: 'cache' })
                .then(function(doc) { return (doc && doc.exists) ? doc : db.collection('public_profiles').doc(uid).get(); })
                .catch(function() { return db.collection('public_profiles').doc(uid).get(); });
        };
        go().then(function(doc) {
            window._idBadgeInflight[uid] = false;
            var data = _idBadgePickProfile((doc && doc.exists) ? doc.data() : {});
            data._fromPublic = true;
            var prev = window._idBadgeCache[uid] || {};
            window._idBadgeCache[uid] = {
                role: data.role != null ? data.role : prev.role,
                isAdmin: data.isAdmin === true || data.admin === true || prev.isAdmin === true || prev.admin === true,
                admin: data.admin === true || prev.admin === true,
                coreContributorUntil: data.coreContributorUntil != null ? data.coreContributorUntil : prev.coreContributorUntil,
                // rankTag and shownTag come straight from the public mirror: a lost tag must clear.
                rankTag: (doc && doc.exists) ? data.rankTag : prev.rankTag,
                shownTag: (doc && doc.exists) ? data.shownTag : prev.shownTag,
                _fromPublic: true
            };
            var scopeNow = document;
            window._idBadgePaint(scopeNow, uid, window._idBadgeCache[uid], {});
        }).catch(function() {
            window._idBadgeInflight[uid] = false;
        });
    });
};

// ---- Tag picker (profile settings) ----
// The player picks which earned tag shows next to their name. Options list only the
// tags they hold. The pick is stored as users.shownTag (rules check the value shape;
// syncPublicProfile mirrors it only while the tag is still held).
window._shownTagOptions = function(profile, extras) {
    var src = Object.assign({}, profile || {});
    delete src.shownTag;
    var held = window._idBadgesFromProfile(src, extras);
    var ids = held.filter(function(b) { return b.kind !== 'rank' && b.id !== 'core'; });
    var rank = held.filter(function(b) { return b.kind === 'rank'; })[0];
    var core = held.filter(function(b) { return b.id === 'core'; })[0];
    var out = [];
    if (ids.length) out.push({ value: 'id', label: ids.map(function(b) { return b.label; }).join(' + '), hint: 'ID badge', badges: ids });
    if (rank) out.push({ value: 'rank', label: rank.label, hint: 'Leaderboard rank', badges: [rank] });
    if (core) out.push({ value: 'core', label: core.label, hint: 'Core Contributor', badges: [core] });
    return out;
};

window._shownTagSettingsHtml = function(user) {
    var u = user || {};
    var opts = window._shownTagOptions(u, { isAdminClaim: window._isAdminClaim === true });
    var cur = SHOWN_TAG_VALUES.indexOf(u.shownTag) !== -1 ? u.shownTag : 'all';
    var wrap = 'id="shownTagCard" style="background:var(--card-bg);border:1px solid var(--border);border-radius:12px;padding:16px;margin-bottom:16px;max-width:100%;box-sizing:border-box;"';
    var head = '<div style="font-size:0.75rem;color:var(--text-faint);text-transform:uppercase;letter-spacing:1px;margin-bottom:10px;">🏷️ Name Tag</div>';
    if (!opts.length) {
        return '<div ' + wrap + '>' + head + '<div style="color:var(--text-muted);font-size:0.8rem;line-height:1.45;">Earn a tag to show next to your name. Reach the Top 50 on the all-time XP leaderboard for a rank tag.</div></div>';
    }
    function btn(value, inner, sub) {
        var on = cur === value;
        return '<button type="button" data-shown-tag="' + value + '" aria-pressed="' + (on ? 'true' : 'false') + '" onclick="window.setShownTag(\'' + value + '\')" style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:44px;padding:8px 12px;box-sizing:border-box;text-align:left;font-family:inherit;font-size:0.85rem;color:var(--text);cursor:pointer;border-radius:10px;background:' + (on ? 'rgba(247,147,26,0.12)' : 'rgba(255,255,255,0.02)') + ';border:1px solid ' + (on ? 'var(--accent)' : 'var(--border)') + ';">' +
            '<span style="display:flex;flex-wrap:wrap;align-items:center;gap:4px;min-width:0;">' + inner + (sub ? '<span style="color:var(--text-muted);font-size:0.72rem;">' + _idBadgeEsc(sub) + '</span>' : '') + '</span>' +
            '<span style="flex-shrink:0;color:var(--accent);font-weight:800;">' + (on ? '✓' : '') + '</span></button>';
    }
    var html = '<div ' + wrap + '>' + head +
        '<div style="color:var(--text-muted);font-size:0.8rem;margin-bottom:10px;line-height:1.45;">Pick which tag shows next to your name in chat and on your profile.</div>' +
        '<div style="display:flex;flex-direction:column;gap:8px;">';
    html += btn('all', '<span>Everything I have earned</span>', '');
    opts.forEach(function(o) {
        html += btn(o.value, window._idBadgeChipsHtml(o.badges).replace(/margin-left:4px;/g, ''), o.hint);
    });
    html += btn('none', '<span>No tag</span>', '');
    html += '</div></div>';
    return html;
};

window.setShownTag = function(value) {
    var uid = (typeof auth !== 'undefined' && auth && auth.currentUser) ? auth.currentUser.uid : '';
    if (!uid || auth.currentUser.isAnonymous || typeof currentUser === 'undefined' || !currentUser) return Promise.resolve(false);
    var allowed = value === 'all' || value === 'none' || window._shownTagOptions(currentUser, { isAdminClaim: window._isAdminClaim === true }).some(function(o) { return o.value === value; });
    if (!allowed) return Promise.resolve(false);
    var patch = {};
    if (value === 'all') patch.shownTag = firebase.firestore.FieldValue.delete();
    else patch.shownTag = value;
    var before = currentUser.shownTag;
    if (value === 'all') delete currentUser.shownTag; else currentUser.shownTag = value;
    function repaint() {
        delete window._idBadgeCache[uid];
        var card = document.getElementById('shownTagCard');
        if (card) card.outerHTML = window._shownTagSettingsHtml(currentUser);
        if (typeof window._idBadgeFill === 'function') window._idBadgeFill(document);
    }
    repaint();
    return db.collection('users').doc(uid).update(patch).then(function() {
        if (typeof showToast === 'function') showToast(value === 'none' ? 'Tag hidden' : 'Name tag updated');
        return true;
    }).catch(function() {
        if (before == null) delete currentUser.shownTag; else currentUser.shownTag = before;
        repaint();
        if (typeof showToast === 'function') showToast('Could not save your tag. Try again.');
        return false;
    });
};
// ---- end ID badges ----
