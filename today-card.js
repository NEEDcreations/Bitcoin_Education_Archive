// Homepage Today card. Paint-only: reads existing local state and opens
// the same screens the Quest Hub used to. Today's XP paints from the last
// local total immediately, bumps optimistically when XP is awarded, then
// reconciles with the server total.
(function () {
    'use strict';

    var MORE_KEY = 'btc_today_more_open';
    var FLEX_IDS = ['steak','sunlight','dca','custody','lift','meetup','lightning','read','sleep','nokyc','node','cold','fast','walk','journal','meditate','teach','water','gratitude','verify','focus','risk','pattern','findq','noleverage','gunrange','sellchairs','starebtc','itoldyou','pumpndump'];

    function todayKey() {
        try {
            if (typeof window.getDailyKey === 'function') return window.getDailyKey();
        } catch (e) {}
        return new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
    }

    function safeJSON(key, fallback) {
        try {
            var raw = localStorage.getItem(key);
            if (!raw) return fallback;
            return JSON.parse(raw);
        } catch (e) {
            return fallback;
        }
    }

    function signedIn() {
        if (window._todayStubUser) return true;
        try {
            if (typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous) return true;
        } catch (e) {}
        return false;
    }

    // Display cache only. Used so today's XP can paint before Firebase auth settles.
    function displayUid() {
        try {
            if (window.btcAuthDisplay && typeof window.btcAuthDisplay.read === 'function') {
                var snap = window.btcAuthDisplay.read();
                if (snap && snap.uid && snap.needs2fa !== true) return String(snap.uid);
            }
        } catch (e) {}
        try {
            var raw = JSON.parse(localStorage.getItem('btc_auth_display') || 'null');
            if (raw && raw.uid && raw.needs2fa !== true) return String(raw.uid);
        } catch (e2) {}
        return '';
    }

    function promptSignIn() {
        if (typeof showUsernamePrompt === 'function') showUsernamePrompt();
        else if (typeof showSignInPrompt === 'function') showSignInPrompt();
    }

    // Server fields copied off the user doc the app already loads.
    // lastQuizDate / lastTriviaDate / lastPollDate / chatPostedDay use the
    // offset day. lastSpinDate is the UTC day dailySpin writes.
    var serverProfile = null;

    function player() {
        return (typeof currentUser !== 'undefined' && currentUser) || window.currentUser;
    }

    function applyServerProfile(data) {
        serverProfile = data || {};
        var user = player();
        if (!user) return;
        var keys = ['lastQuizDate', 'lastTriviaDate', 'lastPollDate', 'lastSpinDate', 'sayHiClaimedDay', 'chatPostedDay'];
        for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (Object.prototype.hasOwnProperty.call(serverProfile, key)) user[key] = serverProfile[key];
        }
        // Display only: keep home, Settings, and Profile on the same points value.
        if (Object.prototype.hasOwnProperty.call(serverProfile, 'points')) {
            var next = Math.floor(Number(serverProfile.points) || 0);
            if (!isFinite(next) || next < 0) next = 0;
            var prev = Math.floor(Number(user.points) || 0);
            var recentAward = (typeof window._xpDisplayAwardAt === 'number') && (Date.now() - window._xpDisplayAwardAt < 8000);
            if (recentAward && prev > next) next = prev;
            if (next !== prev) {
                user.points = next;
                if (typeof window.refreshXpDisplays === 'function') window.refreshXpDisplays();
            }
        }
    }

    function serverField(name) {
        var user = player();
        if (user && user[name] != null && user[name] !== '') return user[name];
        if (serverProfile && serverProfile[name] != null && serverProfile[name] !== '') return serverProfile[name];
        return '';
    }

    function quizDone() {
        return String(serverField('lastQuizDate')) === todayKey();
    }

    function triviaDone() {
        return String(serverField('lastTriviaDate')) === todayKey();
    }

    function pollDone() {
        return String(serverField('lastPollDate')) === todayKey();
    }

    function spinDone() {
        var utc = new Date().toISOString().split('T')[0];
        var offset = todayKey();
        var server = String(serverField('lastSpinDate') || '');
        return server === utc || server === offset;
    }

    function watchDone() {
        return window._tctvWatchDoneToday === true;
    }

    function sayHiDone() {
        var day = todayKey();
        if (String(serverField('sayHiClaimedDay')) === day) return true;
        if (String(serverField('chatPostedDay')) === day) return true;
        return window._todayChatPostedDay === day;
    }

    window._noteTodayChatPosted = function () {
        var day = todayKey();
        window._todayChatPostedDay = day;
        var user = player();
        if (user) user.chatPostedDay = day;
        if (!serverProfile) serverProfile = {};
        serverProfile.chatPostedDay = day;
        if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
    };

    function mark(el, done) {
        if (!el) return;
        el.classList.toggle('is-done', !!done);
        el.setAttribute('aria-pressed', done ? 'true' : 'false');
    }

    function setDot(id, on) {
        var el = document.getElementById(id);
        if (!el) return;
        el.hidden = !on;
    }

    function raidLive() {
        if (typeof window._raidActiveEndMs === 'number' && window._raidActiveEndMs > Date.now()) return true;
        var card = document.getElementById('raidBossHomeCard');
        return !!(card && /CURRENT RAID BOSS/.test(card.textContent || ''));
    }

    function flexGoal() {
        return Math.min(5, FLEX_IDS.length);
    }

    function flexCount() {
        var n = window._todayFlexCount;
        if (typeof n !== 'number' || !isFinite(n) || n < 0) return 0;
        return Math.floor(n);
    }

    // Count comes from users/{uid}/daily_action_counts/{offsetDay}_flex.
    function paintFlex() {
        var goal = flexGoal();
        var count = flexCount();
        var shown = Math.min(count, goal);
        var done = goal > 0 && count >= goal;
        var btn = document.getElementById('todayFlexBtn');
        var label = document.getElementById('todayFlexLabel');
        var sub = document.getElementById('todayFlexSub');
        if (label) label.textContent = 'Flex';
        if (sub) sub.textContent = shown + '/' + goal;
        if (btn) btn.setAttribute('aria-label', done ? ('Flex, ' + shown + ' of ' + goal + ', completed') : ('Flex, ' + shown + ' of ' + goal));
        mark(btn, done);
        return done;
    }

    var flexWatchId = '';
    var flexUnsub = null;

    function flexUid() {
        try {
            if (typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous) {
                return auth.currentUser.uid;
            }
        } catch (e) {}
        return '';
    }

    function watchFlexCount() {
        if (window._todayStubUser) return;
        var uid = flexUid();
        var canRead = uid && typeof db !== 'undefined' && db && typeof firebase !== 'undefined' && firebase.firestore;
        if (!canRead) {
            if (flexUnsub) {
                try { flexUnsub(); } catch (e) {}
                flexUnsub = null;
            }
            flexWatchId = '';
            if (window._todayFlexCount !== 0) {
                window._todayFlexCount = 0;
                if (window._paintTodayCard) window._paintTodayCard();
            }
            return;
        }
        var id = uid + '/' + todayKey();
        if (flexWatchId === id && flexUnsub) return;
        if (flexUnsub) {
            try { flexUnsub(); } catch (e2) {}
            flexUnsub = null;
        }
        flexWatchId = id;
        var day = todayKey();
        try {
            flexUnsub = db.collection('users').doc(uid).collection('daily_action_counts').doc(day + '_flex').onSnapshot(function (snap) {
                var n = 0;
                if (snap && snap.exists) {
                    var data = snap.data() || {};
                    n = parseInt(data.count, 10);
                    if (isNaN(n) || n < 0) n = 0;
                }
                window._todayFlexCount = n;
                if (window._paintTodayCard) window._paintTodayCard();
            }, function () {
                window._todayFlexCount = 0;
                if (window._paintTodayCard) window._paintTodayCard();
            });
        } catch (e3) {
            flexWatchId = '';
        }
    }

    window._noteTodayFlexCount = function (n) {
        var count = parseInt(n, 10);
        if (isNaN(count) || count < 0) count = 0;
        window._todayFlexCount = count;
        if (window._paintTodayCard) window._paintTodayCard();
    };

    function storyNeedsAttention() {
        var days = safeJSON('btc_nacho_story_days', []);
        if (!Array.isArray(days)) days = [];
        var today = new Date().toISOString().split('T')[0];
        var dismissed = false;
        try { dismissed = localStorage.getItem('btc_nacho_story_notif_dismissed') === today; } catch (e) {}
        if (dismissed) return false;
        if (!days.length) return true;
        return days.indexOf(today) === -1 && days.length < 7;
    }

    function paintRing(doneCount) {
        var count = document.getElementById('todayTrifectaCount');
        var ring = document.querySelector('#todayTrifectaBtn .today-ring-val');
        var btn = document.getElementById('todayTrifectaBtn');
        if (count) count.textContent = doneCount + '/3';
        if (ring) {
            var p = Math.max(0, Math.min(3, doneCount)) / 3;
            ring.style.strokeDasharray = (p * 94.248).toFixed(3) + ' 94.248';
        }
        if (btn) {
            var triLabel = 'Daily Trifecta, ' + doneCount + ' of 3';
            if (doneCount === 3) triLabel += ', completed';
            btn.setAttribute('aria-label', triLabel + '. Opens Quiz, Trivia, and Poll.');
        }
        mark(btn, doneCount === 3);
    }

    function paintFavor() {
        var strip = document.getElementById('todayFavorStrip');
        var title = document.getElementById('todayFavorTitle');
        var earn = document.getElementById('todayEarnFavor');
        var pointsEl = document.getElementById('todayFavorPoints');
        var cd = document.getElementById('todayFavorCountdown');
        if (!title || !cd) return;
        var info = window._todayFavorInfo;
        // info.active is isFavorEffectivelyActive(): the countdown is running.
        var active = !!(info && info.active);
        if (strip) strip.classList.toggle('is-favor-active', active);
        if (earn) earn.classList.toggle('is-favor-active', active);
        if (pointsEl) pointsEl.textContent = '';
        if (active) {
            title.textContent = "Satoshi's Favor is LIVE";
            cd.hidden = false;
            cd.dataset.live = '1';
            return;
        }
        delete cd.dataset.live;
        cd.hidden = true;
        cd.textContent = '';
        if (info && signedIn()) {
            var target = info.target || 21;
            var left = Math.max(0, target - info.points);
            title.textContent = "Satoshi's Favor · " + info.points + ' points';
            if (left > 0) {
                var rem = document.createElement('span');
                rem.id = 'todayFavorRemain';
                rem.textContent = '(' + left + (left === 1 ? ' point' : ' points') + ' remaining to activate!)';
                title.appendChild(rem);
            }
        } else title.textContent = "Satoshi's Favor";
    }

    // Info tooltip: hover on pointer devices, tap/click/keyboard everywhere.
    // Clicks on the button never reach the strip's own handler.
    function setFavorTip(open) {
        var tip = document.getElementById('todayFavorTip');
        var btn = document.getElementById('todayFavorInfo');
        if (!tip || !btn) return;
        tip.hidden = !open;
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    function wireFavorTip() {
        var btn = document.getElementById('todayFavorInfo');
        if (!btn || btn._wired) return;
        btn._wired = true;
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            e.preventDefault();
            var tip = document.getElementById('todayFavorTip');
            setFavorTip(!!(tip && tip.hidden));
        });
        btn.addEventListener('keydown', function (e) { e.stopPropagation(); });
        var hover = window.matchMedia && window.matchMedia('(hover: hover)').matches;
        if (hover) {
            btn.addEventListener('mouseenter', function () { setFavorTip(true); });
            btn.addEventListener('mouseleave', function () { setFavorTip(false); });
        }
        document.addEventListener('click', function (e) {
            if (e.target && e.target.closest && !e.target.closest('#todayFavorInfo, #todayFavorTip')) setFavorTip(false);
        });
        document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setFavorTip(false); });
    }
    // Keep the info button clear of the floating Nacho. Nacho is fixed and can be
    // dragged anywhere, and the page content sits in its own stacking layer, so the
    // button cannot be raised above him. Instead, on every scroll/resize/drag we check
    // for overlap and, while any part of Nacho is over the button, that part steps
    // aside (fades out and lets taps through) until the button has scrolled past.
    function favorInfoClear() {
        var btn = document.getElementById('todayFavorInfo');
        var r = btn ? btn.getBoundingClientRect() : null;
        var onScreen = !!(r && r.width && r.bottom > 0 && r.top < window.innerHeight);
        ['nacho-container', 'nachoHideBtn', 'nacho-toggle'].forEach(function (id) {
            var e = document.getElementById(id);
            if (!e) return;
            var over = false;
            if (onScreen && getComputedStyle(e).display !== 'none') {
                var q = e.getBoundingClientRect();
                over = !!(q.width && q.height && r.left < q.right + 4 && r.right > q.left - 4 && r.top < q.bottom + 4 && r.bottom > q.top - 4);
            }
            e.classList.toggle('nacho-yield-favor', over);
        });
    }
    var _ficRaf = 0;
    function favorInfoClearSoon() { if (_ficRaf) return; _ficRaf = requestAnimationFrame(function () { _ficRaf = 0; favorInfoClear(); }); }
    window.addEventListener('scroll', favorInfoClearSoon, { passive: true, capture: true });
    window.addEventListener('resize', favorInfoClearSoon);
    document.addEventListener('pointerup', favorInfoClearSoon, true);
    document.addEventListener('touchend', favorInfoClearSoon, { passive: true, capture: true });
    setInterval(favorInfoClearSoon, 1500);
    window._favorInfoClear = favorInfoClear;

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireFavorTip);
    else wireFavorTip();

    window._paintTodayFavor = function (info) {
        info = info || {};
        window._todayFavorInfo = {
            points: typeof info.points === 'number' ? info.points : 0,
            active: !!info.active,
            target: info.target || 21
        };
        paintFavor();
    };

    function applyMoreState() {
        var open = false;
        try { open = localStorage.getItem(MORE_KEY) === '1'; } catch (e) {}
        var panel = document.getElementById('todayMorePanel');
        var btn = document.getElementById('todayMoreToggle');
        var chev = document.getElementById('todayMoreChevron');
        if (panel) panel.hidden = !open;
        if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (chev) chev.textContent = open ? '\u25B2' : '\u25BC';
    }

    var RATE_GUIDE = 'Full rate to 500 XP, half rate to 900, quarter rate to 1,000 cap';

    function meterNumber(snap) {
        var raw = snap.dailyXp != null ? snap.dailyXp : snap.dailyQuizXp;
        var n = Math.round(Number(raw) || 0);
        if (!isFinite(n) || n < 0) n = 0;
        if (n > 1000) n = 1000;
        return n;
    }

    // Same tiers as functions/src/dailyXp.js. Floor per tier. No fractional carry.
    function taperDailyXp(want, used) {
        var amount = Math.max(0, Math.floor(Number(want) || 0));
        var cursor = Math.max(0, Math.floor(Number(used) || 0));
        if (cursor > 1000) cursor = 1000;
        if (amount <= 0 || cursor >= 1000) return cursor;
        var tiers = [{ end: 500, divisor: 1 }, { end: 900, divisor: 2 }, { end: 1000, divisor: 4 }];
        var left = amount;
        for (var i = 0; i < tiers.length; i++) {
            if (left <= 0 || cursor >= 1000) break;
            var tier = tiers[i];
            if (cursor >= tier.end) continue;
            var room = tier.end - cursor;
            var rawNeeded = room * tier.divisor;
            if (left >= rawNeeded) {
                cursor += room;
                left -= rawNeeded;
            } else {
                cursor += Math.floor(left / tier.divisor);
                left = 0;
            }
        }
        return cursor > 1000 ? 1000 : cursor;
    }

    function readStoredDailyXp(uid) {
        var rec = safeJSON('btc_daily_xp_v1', null);
        if (!rec || rec.day !== todayKey()) return null;
        if (uid && rec.uid && rec.uid !== uid) return null;
        var n = Number(rec.dailyXp);
        if (!isFinite(n) || n < 0) return null;
        return rec;
    }

    function writeStoredDailyXp(snap, uid) {
        if (!snap) return;
        try {
            localStorage.setItem('btc_daily_xp_v1', JSON.stringify({
                uid: uid || '',
                day: todayKey(),
                dailyXp: meterNumber(snap),
                at: xpNotedAt(snap) || Date.now()
            }));
        } catch (e) {}
    }

    function describeMeter(line) {
        var meter = document.getElementById('dailyXpMeter');
        if (!meter) return;
        var label = line + '. ' + RATE_GUIDE;
        meter.setAttribute('aria-label', label);
        meter.setAttribute('title', label);
        var track = meter.querySelector('.daily-xp-track');
        if (track) track.setAttribute('title', label);
    }

    window.refreshXpDisplays = window.refreshXpDisplays || function () {
        try {
            if (typeof updateRankUI === 'function') updateRankUI();
        } catch (e1) {}
        try {
            if (typeof publishAuthDisplay === 'function' && typeof currentUser !== 'undefined' && currentUser && currentUser.uid) {
                publishAuthDisplay(currentUser.uid, currentUser);
            }
        } catch (e2) {}
        try {
            if (typeof currentUser === 'undefined' || !currentUser) return;
            var pts = Math.floor(Number(currentUser.points) || 0);
            if (!isFinite(pts) || pts < 0) pts = 0;
            var label = pts.toLocaleString() + ' XP';
            var lvlName = (typeof getLevel === 'function') ? (getLevel(pts).name || '') : '';
            var acc = document.getElementById('settingsAccountXp');
            if (acc) {
                var rest = acc.getAttribute('data-xp-suffix') || '';
                acc.textContent = (lvlName ? (lvlName + ' · ') : '') + label + rest;
            }
            var dataXp = document.getElementById('settingsDataXp');
            if (dataXp) dataXp.textContent = label;
            var dataLvl = document.getElementById('settingsDataLevel');
            if (dataLvl && lvlName) dataLvl.textContent = lvlName;
            var stat = document.getElementById('statPts');
            if (stat) stat.textContent = pts.toLocaleString();
        } catch (e3) {}
    };

    window._paintDailyXpMeter = function (snap) {
        var text = document.getElementById('dailyXpMeterText');
        var fill = document.getElementById('dailyXpMeterFill');
        if (!text || !fill) return;
        var signed = snap && snap.signedIn !== false && (snap.signedIn === true || signedIn());
        if (!signed) {
            var signedOut = "Sign in to see today's XP";
            text.textContent = signedOut;
            fill.style.width = '0%';
            describeMeter(signedOut);
            return;
        }
        var used = meterNumber(snap || {});
        var line = used.toLocaleString() + '/1000 XP today';
        text.textContent = line;
        fill.style.width = (used / 10) + '%';
        describeMeter(line);
    };

    var triviaXpInflight = null;
    var triviaXpCache = null;
    var triviaXpCacheAt = 0;
    var triviaXpCacheUid = '';
    var TRIVIA_XP_TTL_MS = 60000;

    function triviaCallerUid() {
        try {
            if (typeof auth !== 'undefined' && auth && auth.currentUser && !auth.currentUser.isAnonymous) {
                return String(auth.currentUser.uid || '');
            }
        } catch (e) {}
        return '';
    }

    function xpNotedAt(snap) {
        var n = snap && Number(snap._xpNotedAt);
        return isFinite(n) ? n : 0;
    }

    function xpAmount(snap) {
        if (!snap) return -1;
        var raw = snap.dailyXp != null ? snap.dailyXp : snap.dailyQuizXp;
        var n = Number(raw);
        return isFinite(n) && n >= 0 ? n : -1;
    }

    // Confirmed totals for the same day are monotonic: a later, lower
    // triviaXpStatus result must not drop a higher confirmed reading.
    // An optimistic preview can still be replaced by a later confirmed total,
    // including a lower one after the daily cap, or by an explicit revert.
    function newerDailyXp(a, b) {
        if (!a) return b || null;
        if (!b) return a;
        if (a._revert && (!b._revert || xpNotedAt(a) >= xpNotedAt(b))) return a;
        if (b._revert) return b;
        var aConf = !a._optimistic;
        var bConf = !b._optimistic;
        if (aConf !== bConf) {
            var conf = aConf ? a : b;
            var opt = aConf ? b : a;
            if (xpNotedAt(conf) >= xpNotedAt(opt) || xpAmount(conf) >= xpAmount(opt)) return conf;
            return opt;
        }
        if (aConf && bConf) {
            var aa = xpAmount(a);
            var bb = xpAmount(b);
            if (aa !== bb) return aa >= bb ? a : b;
        }
        var at = xpNotedAt(a);
        var bt = xpNotedAt(b);
        if (at !== bt) return at > bt ? a : b;
        return xpAmount(a) >= xpAmount(b) ? a : b;
    }

    function rememberDailyXp(snap, uid) {
        if (!snap) return null;
        var stamped = Object.assign({}, snap);
        if (!xpNotedAt(stamped)) stamped._xpNotedAt = Date.now();
        var chosen = newerDailyXp(stamped, triviaXpCache);
        chosen = newerDailyXp(chosen, window._serverDailyXp);
        triviaXpCache = chosen;
        triviaXpCacheAt = xpNotedAt(chosen) || Date.now();
        if (uid) triviaXpCacheUid = uid;
        window._serverDailyXp = chosen;
        writeStoredDailyXp(chosen, uid || triviaXpCacheUid);
        return chosen;
    }

    // Award paths call this before the server answers so the meter moves now.
    // Server reconcile (a later _xpNotedAt) replaces this total.
    window._previewDailyXpGain = function (rawPts, opts) {
        opts = opts || {};
        var uid = triviaCallerUid() || displayUid();
        var base = newerDailyXp(triviaXpCache, window._serverDailyXp);
        if (!base) {
            var stored = readStoredDailyXp(uid);
            base = stored ? { dailyXp: stored.dailyXp, _xpNotedAt: stored.at || 0 } : { dailyXp: 0, _xpNotedAt: 0 };
        }
        var used = meterNumber(base);
        var raw = Math.max(0, Math.round(Number(rawPts) || 0));
        if (opts.doubled) raw = raw * 2;
        var at = Date.now();
        var snap = { signedIn: true, dailyXp: taperDailyXp(raw, used), _xpNotedAt: at, _optimistic: true };
        rememberDailyXp(snap, uid);
        window._paintDailyXpMeter(Object.assign({ signedIn: true }, snap));
        return { before: used, after: snap.dailyXp, at: at, uid: uid };
    };

    window._revertDailyXpPreview = function (token) {
        if (!token) return;
        var server = window._serverDailyXp;
        if (server && !server._optimistic && xpNotedAt(server) > token.at) return;
        var snap = { signedIn: true, dailyXp: token.before, _xpNotedAt: (token.at || Date.now()) + 1, _revert: true };
        rememberDailyXp(snap, token.uid || triviaCallerUid());
        triviaXpCacheAt = 0;
        loadDailyXpMeter();
    };

    // Award paths call this so a 60s status cache cannot paint an older total.
    window._noteServerDailyXp = function (snap) {
        var chosen = rememberDailyXp(snap, triviaCallerUid() || triviaXpCacheUid);
        if (chosen && typeof window._paintDailyXpMeter === 'function') {
            window._paintDailyXpMeter(Object.assign({ signedIn: true }, chosen));
        }
        return chosen;
    };

    function loadDailyXpMeter() {
        var live = signedIn();
        var uid = triviaCallerUid();
        if (!uid) uid = displayUid();
        if (!live && !uid) {
            window._paintDailyXpMeter({ signedIn: false });
            return;
        }
        var now = Date.now();
        if (live && triviaXpCache && triviaXpCacheUid === uid && triviaXpCacheAt && (now - triviaXpCacheAt) < TRIVIA_XP_TTL_MS) {
            var chosen = newerDailyXp(triviaXpCache, window._serverDailyXp);
            if (chosen !== triviaXpCache) {
                triviaXpCache = chosen;
                triviaXpCacheAt = xpNotedAt(chosen) || now;
            }
            window._serverDailyXp = chosen;
            window._paintDailyXpMeter(Object.assign({ signedIn: true }, chosen));
            return;
        }
        if (!triviaXpCache || triviaXpCacheUid !== uid) {
            var stored = readStoredDailyXp(uid);
            if (stored) {
                triviaXpCache = { dailyXp: stored.dailyXp, signedIn: true, _xpNotedAt: stored.at || 0 };
                triviaXpCacheUid = uid || stored.uid || '';
            } else if (triviaXpCacheUid && triviaXpCacheUid !== uid) {
                triviaXpCache = null;
                triviaXpCacheUid = '';
            }
        }
        var chosenNow = newerDailyXp(triviaXpCache, window._serverDailyXp);
        if (chosenNow && (chosenNow.dailyXp != null || chosenNow.dailyQuizXp != null)) {
            window._paintDailyXpMeter(Object.assign({ signedIn: true }, chosenNow));
        } else if (live) {
            window._paintDailyXpMeter({ signedIn: true, dailyXp: 0 });
        } else {
            window._paintDailyXpMeter({ signedIn: false });
        }
        if (!live) {
            if (!window._dailyXpAuthRetry) {
                window._dailyXpAuthRetry = true;
                setTimeout(function () {
                    window._dailyXpAuthRetry = false;
                    if (window._paintTodayCard) window._paintTodayCard();
                }, 500);
            }
            return;
        }
        if (triviaXpInflight) return;
        try {
            if (typeof firebase === 'undefined' || !firebase.functions) return;
            var callable = firebase.functions().httpsCallable('triviaXpStatus');
            var startedAt = Date.now();
            triviaXpInflight = callable({}).then(function (res) {
                var data = Object.assign({}, (res && res.data) || {});
                data._xpNotedAt = startedAt;
                if (triviaCallerUid() !== uid) return;
                var picked = rememberDailyXp(data, uid);
                window._paintDailyXpMeter(Object.assign({ signedIn: true }, picked));
            }).catch(function () {}).then(function () {
                triviaXpInflight = null;
            });
        } catch (e) {
            triviaXpInflight = null;
        }
    }

    function predictPending(stats) {
        if (!stats || !stats.predPending || !stats.predPending.time) return false;
        var last = stats.predLastResult;
        var pendingTime = Number(stats.predPending.time);
        if (last && Number(last.time) === pendingTime) return false;
        return true;
    }

    function predictDone() {
        // predPending is the server copy. _todayPredictConfirmed is the
        // active_predictions doc after the write is no longer pending.
        if (window._todayPredictConfirmed === true) return true;
        return predictPending(window._todayPredStats);
    }

    function setSub(id, text) {
        var el = document.getElementById(id);
        if (!el) return;
        el.textContent = text;
    }

    function paintTiles() {
        var q = quizDone();
        var t = triviaDone();
        var p = pollDone();
        var tri = (q ? 1 : 0) + (t ? 1 : 0) + (p ? 1 : 0);
        paintRing(tri);
        mark(document.getElementById('todayQuizBtn'), q);
        mark(document.getElementById('todayTriviaBtn'), t);
        mark(document.getElementById('todayPollBtn'), p);
        var spun = spinDone();
        var spinBtn = document.getElementById('nqSpinBtn');
        mark(spinBtn, spun);
        if (spinBtn) spinBtn.setAttribute('aria-label', spun ? 'Daily Spin, completed' : 'Daily Spin');
        setSub('nqSpinSub', spun ? 'Done' : '');
        var watched = watchDone();
        var watchBtn = document.getElementById('tctvWatchBtn');
        var originalsOn = window._tctvOriginals && typeof window._tctvOriginals.taskEnabled === 'function' && window._tctvOriginals.taskEnabled();
        var taskCard = (window._tctvOriginals && window._tctvOriginals.TASK_CARD) || 'Watch 10 minutes of Bitcoin Quest Originals today to earn 100 XP and 1 OrangeTix. Only Bitcoin Quest Original videos count; other videos on Timechain TV are just for watching.';
        if (watchBtn) {
            if (!originalsOn) {
                watchBtn.hidden = true;
                watchBtn.setAttribute('hidden', '');
                watchBtn.setAttribute('data-em-hidden', 'tctv-originals');
            } else {
                watchBtn.hidden = false;
                watchBtn.removeAttribute('hidden');
                watchBtn.removeAttribute('data-em-hidden');
                mark(watchBtn, watched);
                watchBtn.setAttribute('aria-label', watched ? 'Watch Bitcoin Quest Originals, completed' : taskCard);
                watchBtn.setAttribute('title', taskCard);
            }
        }
        var predicted = predictDone();
        var predictBtn = document.getElementById('todayPredictBtn');
        if (!predictBtn) {
            var predictLabel = document.getElementById('predAccuracyLabel');
            predictBtn = predictLabel && predictLabel.closest ? predictLabel.closest('button') : null;
        }
        mark(predictBtn, predicted);
        if (predictBtn) predictBtn.setAttribute('aria-label', predicted ? 'Predict Price, completed' : 'Predict Price');
        if (predicted) setSub('predAccuracyLabel', 'Done');
        else {
            var predSub = document.getElementById('predAccuracyLabel');
            if (predSub && predSub.textContent === 'Done') predSub.textContent = '';
        }
        var saidHi = sayHiDone();
        var sayHiBtn = document.getElementById('sayHiBtn');
        mark(sayHiBtn, saidHi);
        var sayHiLabel = document.getElementById('sayHiBtnLabel');
        if (sayHiLabel) sayHiLabel.textContent = 'Say hi!';
        setSub('sayHiBtnSub', saidHi ? 'Done' : 'to the community');
        if (sayHiBtn) sayHiBtn.setAttribute('aria-label', saidHi ? 'Say hi, completed' : 'Say hi!');
        var flex = paintFlex();
        var tiles = [
            { id: 'trifecta', el: document.getElementById('todayTrifectaBtn'), done: tri === 3 },
            { id: 'spin', el: document.getElementById('nqSpinBtn'), done: !!spun },
            { id: 'tctvWatch', el: document.getElementById('tctvWatchBtn'), done: !!watched },
            { id: 'pricePrediction', el: predictBtn, done: !!predicted },
            { id: 'sayHi', el: document.getElementById('sayHiBtn'), done: !!saidHi },
            { id: 'flex', el: document.getElementById('todayFlexBtn'), done: !!flex }
        ];
        var visibleTiles = tiles.filter(function (tile) {
            if (!tile.el) return false;
            if (tile.el.getAttribute('data-em-hidden') || tile.el.getAttribute('data-simplified-hidden')) return false;
            if (typeof window.bqModeAllows === 'function' && !window.bqModeAllows(tile.id)) return false;
            try {
                var cs = window.getComputedStyle(tile.el);
                if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
            } catch (eVis) {}
            return true;
        });
        var done = 0;
        visibleTiles.forEach(function (tile) { if (tile.done) done++; });
        var counter = document.getElementById('todayDoneCount');
        if (counter) counter.textContent = done + '/' + visibleTiles.length + ' done today';
    }

    window._paintTodayCard = function (opts) {
        paintTiles();
        if (opts && opts.tilesOnly) return;

        var live = raidLive();
        var raidCadence = document.getElementById('todayCadenceRaid');
        if (raidCadence) raidCadence.textContent = live ? 'Event live' : 'Monthly';
        setDot('todayDotRaid', live);
        setDot('todayDotStory', storyNeedsAttention());
        setDot('todayMoreDot', live || storyNeedsAttention());
        paintFavor();
        loadDailyXpMeter();
    };

    window.toggleTodayTrifecta = function () {
        var panel = document.getElementById('todayTrifectaChooser');
        var btn = document.getElementById('todayTrifectaBtn');
        if (!panel) return;
        panel.hidden = !panel.hidden;
        if (btn) btn.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
    };

    window.toggleTodayMore = function () {
        var open = false;
        try { open = localStorage.getItem(MORE_KEY) === '1'; } catch (e) {}
        try { localStorage.setItem(MORE_KEY, open ? '0' : '1'); } catch (e2) {}
        applyMoreState();
    };

    window.openTodayQuest = function (tab, sub) {
        if (tab === 'story') {
            if (typeof showNachoStory === 'function') showNachoStory();
            return;
        }
        if (sub) window._nookSubTab = sub;
        if (typeof window.showQuestHub === 'function') {
            window.showQuestHub(tab);
            return;
        }
        window._pendingQuestTab = tab;
        if (window._loadDeferred) window._loadDeferred();
    };

    window.todayEarnFavor = function () {
        if (!signedIn()) {
            promptSignIn();
            return;
        }
        window.openTodayQuest('favor');
    };

    window._focusTodayCard = function () {
        var home = document.getElementById('home');
        if (home && home.classList.contains('hidden') && typeof goHome === 'function') {
            try { goHome(true); } catch (e) {}
        }
        setTimeout(function () {
            var card = document.getElementById('todayCard');
            if (!card) return;
            card.classList.add('today-highlight');
            card.setAttribute('tabindex', '-1');
            try { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
            catch (e2) { try { card.scrollIntoView(); } catch (e3) {} }
            try { card.focus({ preventScroll: true }); }
            catch (e4) { try { card.focus(); } catch (e5) {} }
            setTimeout(function () { card.classList.remove('today-highlight'); }, 1600);
        }, 60);
    };

    var userWatchId = '';
    var userUnsub = null;
    var predWatchId = '';
    var predUnsub = null;

    function stopWatch(unsub) {
        if (typeof unsub === 'function') {
            try { unsub(); } catch (e) {}
        }
        return null;
    }

    // One user-doc listener covers quiz, trivia, poll, spin, and Say hi.
    // The home page already reads this doc in loadUser.
    function watchUserDoc() {
        if (window._todayStubUser) return;
        var uid = flexUid();
        var canRead = uid && typeof db !== 'undefined' && db && typeof firebase !== 'undefined' && firebase.firestore;
        if (!canRead) {
            userUnsub = stopWatch(userUnsub);
            userWatchId = '';
            if (serverProfile) {
                serverProfile = null;
                window._todayChatPostedDay = '';
                if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
            }
            return;
        }
        if (userWatchId === uid && userUnsub) return;
        userUnsub = stopWatch(userUnsub);
        userWatchId = uid;
        try {
            userUnsub = db.collection('users').doc(uid).onSnapshot(function (snap) {
                applyServerProfile((snap && snap.exists && snap.data()) || {});
                if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
            }, function () {});
        } catch (e) {
            userWatchId = '';
        }
    }

    // prediction_stats is the doc updatePredictionLabel already reads.
    function watchPredict() {
        if (window._todayStubUser) return;
        var uid = flexUid();
        var canRead = uid && typeof db !== 'undefined' && db && typeof firebase !== 'undefined' && firebase.firestore;
        if (!canRead) {
            predUnsub = stopWatch(predUnsub);
            predWatchId = '';
            if (window._todayPredStats || window._todayPredictConfirmed) {
                window._todayPredStats = null;
                window._todayPredictConfirmed = false;
                if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
            }
            return;
        }
        if (predWatchId === uid && predUnsub) return;
        predUnsub = stopWatch(predUnsub);
        predWatchId = uid;
        try {
            predUnsub = db.collection('prediction_stats').doc(uid).onSnapshot(function (snap) {
                window._todayPredStats = (snap && snap.exists && snap.data()) || {};
                if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
            }, function () {});
        } catch (e2) {
            predWatchId = '';
        }
    }

    function hookPredict() {
        if (typeof window._loadMyPredictionStats === 'function' && !window._loadMyPredictionStats._todayTiles) {
            var load = window._loadMyPredictionStats;
            var wrapped = function (cb, force) {
                return load(function (stats) {
                    if (stats) window._todayPredStats = stats;
                    if (typeof cb === 'function') cb(stats);
                    if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
                }, force);
            };
            wrapped._todayTiles = true;
            window._loadMyPredictionStats = wrapped;
        }
    }

    function predictionConfirmed(snap) {
        if (!snap || !snap.exists) return false;
        if (snap.metadata && snap.metadata.hasPendingWrites === true) return false;
        var data = {};
        try { data = snap.data() || {}; } catch (e) { data = {}; }
        if (data.resolved === true) return false;
        return data.direction === 'up' || data.direction === 'down';
    }

    // The price label already reads prediction_stats. This doc is the save
    // itself: Done only after that write is no longer pending.
    var activeWatchId = '';
    var activeUnsub = null;
    function watchActivePrediction() {
        if (window._todayStubUser) return;
        var uid = flexUid();
        var canRead = uid && typeof db !== 'undefined' && db && typeof firebase !== 'undefined' && firebase.firestore;
        if (!canRead) {
            activeUnsub = stopWatch(activeUnsub);
            activeWatchId = '';
            if (window._todayPredictConfirmed) {
                window._todayPredictConfirmed = false;
                if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
            }
            return;
        }
        if (activeWatchId === uid && activeUnsub) return;
        activeUnsub = stopWatch(activeUnsub);
        activeWatchId = uid;
        try {
            activeUnsub = db.collection('active_predictions').doc(uid).onSnapshot(function (snap) {
                window._todayPredictConfirmed = predictionConfirmed(snap);
                if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
            }, function () {
                window._todayPredictConfirmed = false;
                if (window._paintTodayCard) window._paintTodayCard({ tilesOnly: true });
            });
        } catch (e3) {
            activeWatchId = '';
        }
    }

    function boot() {
        applyMoreState();
        hookPredict();
        window._paintTodayCard();
        watchFlexCount();
        watchUserDoc();
        watchPredict();
        watchActivePrediction();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();

    setInterval(function () {
        watchFlexCount();
        watchUserDoc();
        watchPredict();
        watchActivePrediction();
        hookPredict();
        if (window._paintTodayCard) window._paintTodayCard();
    }, 20000);
    window.addEventListener('focus', function () {
        watchFlexCount();
        watchUserDoc();
        watchPredict();
        watchActivePrediction();
        if (window._paintTodayCard) window._paintTodayCard();
    });
    window.addEventListener('storage', function () { if (window._paintTodayCard) window._paintTodayCard(); });

    if (!(typeof window.showQuestHub === 'function' && window.showQuestHub._todayReal)) {
        if (typeof window.showQuestHub !== 'function') {
            window.showQuestHub = function (tab) {
                if (typeof tab === 'string' && tab) window._pendingQuestTab = tab;
                if (window._loadDeferred) window._loadDeferred();
                if (typeof tab !== 'string' && window._focusTodayCard) window._focusTodayCard();
            };
        }
    }
})();
