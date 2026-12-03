// Daily challenge: watch 10 minutes of Timechain TV.
// The button opens Timechain TV. YouTube videos and Bitcoin Quest
// Originals both count toward the timer, bar, streak, and badges. The
// pot, when enabled, stays Originals-only. While eligible playback is in
// the foreground, unmuted, at 1x, and a signed-in user is on TV, this
// sends tctvWatchHeartbeat about every 60 seconds. The first heartbeat
// while the server clock is not running is sent immediately so the clock
// can start. Viewer counts stay on the existing tctv_presence heartbeat
// inside timechain-tv.js. This file does not write presence, watch time,
// XP, or tickets.
//
// The minute label and the chip bar are display-only. They advance once a
// second from the last server total while the player is PLAYING, then snap
// back to that total after every heartbeat and every ledger read. Pending
// time stops at one credit (60s) and is dropped after the server's 3 minute
// clock window, so the label cannot get ahead of what a heartbeat can credit.
(function () {
    'use strict';

    var HEARTBEAT_MS = 60000;
    var CLOCK_WINDOW_MS = 3 * 60 * 1000;
    var PENDING_CAP_SECONDS = 60;
    var GOAL_SECONDS = 600;
    var KICK_GAP_MS = 20000;
    var TOAST_TEXT = '📺 +100 XP and +1 🎟️ orange ticket for watching Timechain TV!';
    var TASK_CARD = 'Watch 10 minutes of Timechain TV today to earn 100 XP and 1 OrangeTix. YouTube videos and Bitcoin Quest Originals both count.';
    var timer = null;
    var inflight = false;
    var lifeCapped = false;
    var confirmedSeconds = 0;
    var creditAnchorMs = null;
    var playedMs = 0;
    var playingMark = null;
    var kickAt = 0;
    var awardLabel = '';
    var seenDay = '';

    // confirmed + play time since anchor, capped at one server credit and
    // dropped when the anchor is missing or older than the clock window.
    function displayWatchSeconds(confirmed, anchorMs, played, nowMs, done) {
        if (done === true) return GOAL_SECONDS;
        var base = Math.floor(Number(confirmed));
        if (!isFinite(base) || base < 0) base = 0;
        if (base >= GOAL_SECONDS) return GOAL_SECONDS;
        var anchor = Number(anchorMs);
        var now = Number(nowMs);
        var elapsed = Number(played);
        if (!isFinite(anchor) || !isFinite(now) || !isFinite(elapsed)) return base;
        var wall = now - anchor;
        if (wall < 0 || wall > CLOCK_WINDOW_MS) return base;
        var pending = Math.min(PENDING_CAP_SECONDS, Math.floor(elapsed / 1000), Math.floor(wall / 1000));
        if (!isFinite(pending) || pending < 0) pending = 0;
        var total = base + pending;
        return total > GOAL_SECONDS ? GOAL_SECONDS : total;
    }
    window.displayWatchSeconds = displayWatchSeconds;

    function watchUser() {
        try {
            if (typeof firebase === 'undefined' || !firebase.auth) return null;
            var user = firebase.auth().currentUser;
            if (!user || user.isAnonymous) return null;
            return user;
        } catch (e) {
            return null;
        }
    }

    function etDayKey(ms) {
        try {
            var when = new Date(typeof ms === 'number' ? ms : Date.now());
            var parts = new Intl.DateTimeFormat('en-US', {
                timeZone: 'America/New_York',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).formatToParts(when);
            var get = function (type) {
                for (var i = 0; i < parts.length; i++) {
                    if (parts[i].type === type) return parts[i].value;
                }
                return '';
            };
            var y = get('year');
            var m = get('month');
            var d = get('day');
            if (y && m && d) return y + '-' + m + '-' + d;
        } catch (e) {}
        return '';
    }

    function todayKey() {
        return etDayKey(Date.now());
    }

    // The daily task is always on. YouTube can fulfill it even when the
    // Originals library is empty. originals.dailyTaskEnabled() is pot-only.
    function dailyTaskEnabled() {
        return true;
    }

    function isYoutubeId(videoId) {
        var api = window._tctvOriginals;
        if (api && typeof api.isYoutubeVideoId === 'function') return !!api.isYoutubeVideoId(videoId);
        return typeof videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(videoId);
    }

    function playbackFlags() {
        var visible = typeof document !== 'undefined' && document.visibilityState === 'visible';
        var source = window._tctvCurrentSource || '';
        if (!source) {
            if (window._tctvStreamPlayer) source = 'stream';
            else if (window._tctvYtPlayer) source = 'youtube';
        }
        var videoId = typeof window._tctvCurrentVideoId === 'string' ? window._tctvCurrentVideoId : '';
        if (source === 'youtube' && window._tctvYtPlayer) {
            try {
                var ytData = typeof window._tctvYtPlayer.getVideoData === 'function'
                    ? window._tctvYtPlayer.getVideoData()
                    : null;
                if (ytData && typeof ytData.video_id === 'string' && ytData.video_id) {
                    videoId = ytData.video_id;
                }
            } catch (e) {}
        }
        var api = window._tctvOriginals;
        var originalOk = !!(api && typeof api.isOriginal === 'function' && source === 'stream' && api.isOriginal(videoId));
        var youtubeOk = source === 'youtube' && isYoutubeId(videoId);
        var creditOk = originalOk || youtubeOk;
        var paused = true;
        var muted = true;
        var rate = 0;
        var playing = false;
        if (source === 'stream' && window._tctvStreamPlayer) {
            var player = window._tctvStreamPlayer;
            try {
                if (typeof player.paused === 'boolean') paused = player.paused;
                else if (typeof player.isPaused === 'function') paused = !!player.isPaused();
                else paused = window._tctvStreamPaused === true;
            } catch (e) { paused = true; }
            try {
                if (typeof player.muted === 'boolean') muted = player.muted;
                else if (typeof player.volume === 'number') muted = player.volume === 0;
                else muted = window._tctvStreamMuted === true;
            } catch (e) { muted = true; }
            try {
                rate = Number(player.playbackRate != null ? player.playbackRate : window._tctvStreamRate);
            } catch (e) { rate = 0; }
            if (!isFinite(rate) || rate <= 0) rate = 0;
            playing = !paused;
        } else if (source === 'youtube' && window._tctvYtPlayer) {
            var yt = window._tctvYtPlayer;
            try {
                var state = typeof yt.getPlayerState === 'function' ? yt.getPlayerState() : null;
                var playingState = (window.YT && window.YT.PlayerState) ? window.YT.PlayerState.PLAYING : 1;
                playing = state === playingState;
                paused = !playing;
            } catch (e) { paused = true; playing = false; }
            try {
                muted = typeof yt.isMuted === 'function' ? !!yt.isMuted() : true;
            } catch (e) { muted = true; }
            try {
                rate = typeof yt.getPlaybackRate === 'function' ? Number(yt.getPlaybackRate()) : 0;
            } catch (e) { rate = 0; }
            if (!isFinite(rate) || rate <= 0) rate = 0;
        }
        return {
            source: source,
            videoId: videoId,
            originalOk: originalOk,
            youtubeOk: youtubeOk,
            creditOk: creditOk,
            visible: visible,
            muted: muted,
            paused: paused,
            playbackRate: rate,
            playing: playing
        };
    }

    function isEligiblePlayback() {
        if (!dailyTaskEnabled()) return false;
        if (!onTv() || !watchUser()) return false;
        var f = playbackFlags();
        if (!f.creditOk || !f.visible || f.muted || f.paused || !f.playing) return false;
        if (!(f.playbackRate > 0) || f.playbackRate > 1) return false;
        return true;
    }

    function isPlaying() {
        return isEligiblePlayback();
    }

    function isBuffering() {
        return false;
    }

    function onTv() {
        return window._tctvActive === true && !!document.getElementById('tctv-video-container');
    }

    function clockFresh(now) {
        if (creditAnchorMs == null) return false;
        var wall = now - creditAnchorMs;
        return wall >= 0 && wall <= CLOCK_WINDOW_MS;
    }

    function canCount() {
        if (window._tctvWatchDoneToday) return false;
        if (!isEligiblePlayback()) return false;
        return clockFresh(Date.now());
    }

    function samplePlay() {
        var now = Date.now();
        if (canCount()) {
            if (playingMark == null) playingMark = now;
            return;
        }
        if (playingMark != null) {
            playedMs += Math.max(0, now - playingMark);
            playingMark = null;
        }
    }

    function playedNow(now) {
        var played = playedMs;
        if (playingMark != null) played += Math.max(0, now - playingMark);
        return played;
    }

    function readAnchor(data, now) {
        var ms = null;
        if (data && typeof data.lastCreditMs === 'number' && isFinite(data.lastCreditMs)) ms = data.lastCreditMs;
        else if (data && data.lastCreditAt && typeof data.lastCreditAt.toMillis === 'function') {
            try {
                var converted = data.lastCreditAt.toMillis();
                if (typeof converted === 'number' && isFinite(converted)) ms = converted;
            } catch (e) {}
        }
        if (ms == null) return null;
        if (ms > now + 5000) return null;
        if (now - ms > CLOCK_WINDOW_MS) return null;
        return ms;
    }

    function resync(seconds, done, anchorMs) {
        var next = Math.floor(Number(seconds));
        if (!isFinite(next) || next < 0) next = 0;
        if (next > GOAL_SECONDS) next = GOAL_SECONDS;
        var nextDone = done === true || next >= GOAL_SECONDS;
        if (nextDone) next = GOAL_SECONDS;
        var became = nextDone && window._tctvWatchDoneToday !== true;
        confirmedSeconds = next;
        window._tctvWatchDoneToday = nextDone;
        creditAnchorMs = nextDone ? null : (typeof anchorMs === 'number' ? anchorMs : null);
        playedMs = 0;
        playingMark = null;
        if (!nextDone && creditAnchorMs != null && canCount()) playingMark = Date.now();
        render();
        if (became && typeof window._paintTodayCard === 'function') {
            try { window._paintTodayCard(); } catch (e) {}
        }
    }

    function render() {
        var now = Date.now();
        var done = window._tctvWatchDoneToday === true;
        var seconds = displayWatchSeconds(confirmedSeconds, creditAnchorMs, playedNow(now), now, done);
        var mins = Math.min(10, Math.floor(seconds / 60));
        var subText = done ? 'Done ✓' : (mins + '/10 min');
        var btn = document.getElementById('tctvWatchBtn');
        var emoji = document.getElementById('tctvWatchEmoji');
        var label = document.getElementById('tctvWatchLabel');
        var sub = document.getElementById('tctvWatchSub');
        if (emoji) emoji.textContent = '📺';
        if (label) label.textContent = 'Watch TV';
        if (sub) sub.textContent = subText;
        if (btn) {
            if (!dailyTaskEnabled()) {
                btn.hidden = true;
                btn.setAttribute('hidden', '');
                btn.setAttribute('data-em-hidden', 'tctv-originals');
            } else {
                btn.hidden = false;
                btn.removeAttribute('hidden');
                btn.removeAttribute('data-em-hidden');
                btn.setAttribute('aria-label', done ? 'Watch Timechain TV, completed' : TASK_CARD);
                btn.setAttribute('title', TASK_CARD);
            }
        }
        placeChip(seconds, done, subText);
    }

    function placeChip(seconds, done, subText) {
        var host = document.getElementById('tctv-video-container');
        var existing = document.getElementById('tctvWatchChip');
        if (!host || !onTv() || !watchUser() || !dailyTaskEnabled()) {
            if (existing) existing.remove();
            return;
        }
        if (!existing) {
            existing = document.createElement('div');
            existing.id = 'tctvWatchChip';
            existing.setAttribute('role', 'status');
            existing.innerHTML = '<span class="tctv-watch-chip-text"></span><span class="tctv-watch-chip-bar" aria-hidden="true"><span class="tctv-watch-chip-fill"></span></span>';
            host.appendChild(existing);
        }
        existing.className = done ? 'tctv-watch-chip is-done' : 'tctv-watch-chip';
        var text = existing.querySelector('.tctv-watch-chip-text');
        var fill = existing.querySelector('.tctv-watch-chip-fill');
        if (text) text.textContent = done ? 'Done ✓' : ('📺 ' + subText);
        if (fill) fill.style.width = Math.min(100, Math.round((seconds / GOAL_SECONDS) * 100)) + '%';
        existing.setAttribute('aria-label', done ? (awardLabel || 'Done for today') : ('Watch progress, ' + subText));
    }

    function applyResult(res) {
        var data = res && res.data ? res.data : (res || {});
        if (data && typeof data.lifeCapped === 'boolean') lifeCapped = data.lifeCapped;
        var seconds = typeof data.seconds === 'number' ? data.seconds : confirmedSeconds;
        var done = data.done === true;
        var moved = data.reason === 'clock' || data.reason === 'credited' || data.reason === 'award';
        var anchor = moved ? Date.now() : creditAnchorMs;
        if (data.reason === 'banned') {
            seconds = 0;
            done = false;
            anchor = null;
        }
        if (typeof data.toast === 'string' && data.toast) awardLabel = data.toast;
        resync(seconds, done, done ? null : anchor);
        if (data.showToast === true && typeof window.showToast === 'function') {
            window.showToast(data.toast || TOAST_TEXT);
        }
    }

    // After the 10-minute daily goal the server still counts lifetime watch
    // time for the 5-tier badges (up to 3 h a day). Keep sending heartbeats
    // until the server says today's lifetime credit is capped.
    function heartbeatsDone() {
        return window._tctvWatchDoneToday === true && lifeCapped;
    }


    function thenable(value) {
        return {
            then: function (ok, err) {
                try {
                    var next = ok ? ok(value) : value;
                    if (next && typeof next.then === 'function') return next;
                    return thenable(next);
                } catch (e) {
                    if (err) return thenable(err(e));
                    throw e;
                }
            },
            catch: function (err) { return this.then(null, err); }
        };
    }

    function appCheckToken() {
        if (typeof window._btcAppCheckForClaim === 'function') {
            return window._btcAppCheckForClaim(8000);
        }
        return thenable('skip');
    }

    function isAppCheckFail(err) {
        if (!err) return false;
        var code = String(err.code || '');
        var msg = String(err.message || err || '');
        return /app-check|appCheck|recaptcha/i.test(code + ' ' + msg);
    }

    function appCheckErrorCode(err) {
        if (err && err.code) return String(err.code);
        if (err && err.message) return String(err.message);
        return 'unknown';
    }

    // Small note below the player, never over the video (no overlay, no pause).
    window._tctvRewardNote = function (opts) {
        opts = opts || {};
        var host = document.getElementById('tctv-video-container');
        var el = document.getElementById('tctv-reward-note');
        if (!opts.text) {
            if (el) el.remove();
            return;
        }
        if (!host || !host.parentNode) return;
        if (!el) {
            el = document.createElement('button');
            el.id = 'tctv-reward-note';
            el.type = 'button';
            el.style.cssText = 'display:block;margin:8px auto 0;max-width:1100px;padding:8px 12px;border-radius:8px;background:rgba(17,12,4,.92);color:#ffcf6b;border:1px solid rgba(247,147,26,.55);font:700 0.8rem/1.35 inherit;text-align:center;cursor:pointer;';
            host.parentNode.insertBefore(el, host.nextSibling);
        }
        el.textContent = opts.text;
        el.onclick = function () {
            if (typeof opts.onRetry === 'function') opts.onRetry();
            else if (typeof window._tctvRetryPlayer === 'function') window._tctvRetryPlayer();
        };
    };

    function showAppCheckNote() {
        if (typeof window._tctvRewardNote === 'function') {
            window._tctvRewardNote({
                text: "Can't verify this browser, rewards paused",
                onRetry: function () { sendHeartbeat(); }
            });
        }
    }

    function clearAppCheckNote() {
        var el = document.getElementById('tctv-reward-note');
        if (el && el.textContent.indexOf("Can't verify this browser") !== -1) {
            window._tctvRewardNote({ text: '' });
        }
    }

    function sendHeartbeat() {
        if (inflight || heartbeatsDone()) return;
        if (!isEligiblePlayback()) return;
        if (typeof firebase === 'undefined' || !firebase.functions) return;
        inflight = true;
        try {
            function fail(err) {
                var code = appCheckErrorCode(err);
                console.warn('[TCTV] tctvWatchHeartbeat failed', code, err);
                if (isAppCheckFail(err)) showAppCheckNote();
                inflight = false;
            }
            appCheckToken().then(function (token) {
                if (!token) {
                    var missing = new Error('app-check');
                    missing.code = 'app-check';
                    fail(missing);
                    return;
                }
                var flags = playbackFlags();
                return firebase.functions().httpsCallable('tctvWatchHeartbeat')({
                    videoId: flags.videoId,
                    visible: flags.visible,
                    muted: flags.muted,
                    paused: flags.paused,
                    playbackRate: flags.playbackRate
                }).then(function (res) {
                    clearAppCheckNote();
                    applyResult(res);
                }, fail);
            }, fail).then(function () {
                if (inflight) inflight = false;
            }, fail);
        } catch (e) {
            inflight = false;
        }
    }

    function maybeKick() {
        if (inflight || heartbeatsDone()) return;
        if (clockFresh(Date.now())) return;
        var now = Date.now();
        if (kickAt && now - kickAt < KICK_GAP_MS) return;
        kickAt = now;
        sendHeartbeat();
    }

    function arm() {
        if (timer) return;
        timer = setInterval(sendHeartbeat, HEARTBEAT_MS);
    }

    function disarm() {
        if (!timer) return;
        clearInterval(timer);
        timer = null;
    }

    function monitor() {
        var day = todayKey();
        if (seenDay && day !== seenDay) { lifeCapped = false; refresh(); }
        seenDay = day;
        observeRow();
        samplePlay();
        if (heartbeatsDone() || document.visibilityState !== 'visible' || !watchUser() || !onTv()) {
            disarm();
            render();
            return;
        }
        if (isEligiblePlayback()) {
            arm();
            maybeKick();
        } else {
            disarm();
        }
        render();
    }

    function refresh() {
        var user = watchUser();
        if (!user || typeof firebase === 'undefined' || !firebase.firestore) {
            awardLabel = '';
            resync(0, false, null);
            return;
        }
        firebase.firestore().collection('tctv_watch').doc(user.uid).get().then(function (snap) {
            if (!snap.exists) {
                awardLabel = '';
                resync(0, false, null);
                return;
            }
            var data = snap.data() || {};
            var today = todayKey();
            var sameDay = data.day === today;
            var seconds = sameDay ? (Number(data.seconds) || 0) : 0;
            var done = data.awardedDay === today || (sameDay && seconds >= 600);
            resync(done ? 600 : seconds, done, done ? null : readAnchor(data, Date.now()));
        }).catch(function () {});
    }

    function observeRow() {
        var row = document.getElementById('em-quick-actions');
        if (!row || typeof IntersectionObserver !== 'function' || observeRow.armed) return;
        observeRow.armed = true;
        var obs = new IntersectionObserver(function (entries) {
            for (var i = 0; i < entries.length; i++) {
                if (entries[i].isIntersecting) refresh();
            }
        });
        obs.observe(row);
    }

    function nudgePlay() {
        if (!dailyTaskEnabled()) return;
        var tries = 0;
        var nudge = setInterval(function () {
            tries += 1;
            var stream = window._tctvStreamPlayer;
            if (stream && typeof stream.play === 'function') {
                try { stream.play(); } catch (e) {}
                clearInterval(nudge);
                return;
            }
            var yt = window._tctvYtPlayer;
            if (yt && typeof yt.playVideo === 'function') {
                try { yt.playVideo(); } catch (e) {}
                clearInterval(nudge);
                return;
            }
            if (tries > 24) clearInterval(nudge);
        }, 300);
    }

    function startTctvDailyWatch() {
        window._tctvWatchAutostart = true;
        if (dailyTaskEnabled() && !watchUser() && typeof window.showToast === 'function') {
            window.showToast('Sign in to earn XP and orange tickets for watching Timechain TV.');
        }
        if (typeof window.go === 'function') window.go('timechain-tv');
        else if (typeof location !== 'undefined') location.hash = '#timechain-tv';
        nudgePlay();
    }
    window.startTctvDailyWatch = startTctvDailyWatch;

    function boot() {
        var tries = 0;
        var wait = setInterval(function () {
            tries += 1;
            if (typeof firebase !== 'undefined' && firebase.auth) {
                clearInterval(wait);
                try {
                    firebase.auth().onAuthStateChanged(function () { refresh(); });
                } catch (e) {}
                refresh();
            } else if (tries > 40) {
                clearInterval(wait);
            }
        }, 250);
        observeRow();
        setInterval(monitor, 1000);
        document.addEventListener('visibilitychange', monitor);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
