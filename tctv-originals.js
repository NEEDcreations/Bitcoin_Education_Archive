// Bitcoin Quest Originals hosted on Cloudflare Stream.
// Keep in sync with functions/src/tctvOriginals.js (tested).
// The daily 10-minute task also counts YouTube videos on Timechain TV.
(function (root) {
    'use strict';

    var MIN_ORIGINALS_FOR_TASK = 1;
    var MIN_DURATION_SECONDS_FOR_TASK = 600;
    var ORIGINALS = [];
    var TASK_CARD = 'Watch 10 minutes of Timechain TV today to earn 100 XP and 1 OrangeTix. YouTube videos and Bitcoin Quest Originals both count.';
    var TERMS_REWARDS = 'Timechain TV daily task: earned by watching Timechain TV, including YouTube videos on Timechain TV and Bitcoin Quest Originals we host. Rewards are fixed, capped daily, and require active playback.';

    function list() { return ORIGINALS.slice(); }
    function count() { return ORIGINALS.length; }
    function totalDurationSeconds() {
        var total = 0;
        for (var i = 0; i < ORIGINALS.length; i++) {
            var n = Math.floor(Number(ORIGINALS[i] && ORIGINALS[i].durationSeconds) || 0);
            if (n > 0) total += n;
        }
        return total;
    }
    function isOriginal(videoId) {
        if (typeof videoId !== 'string' || !videoId) return false;
        for (var i = 0; i < ORIGINALS.length; i++) {
            if (ORIGINALS[i] && ORIGINALS[i].id === videoId) return true;
        }
        return false;
    }
    function taskEnabled() {
        return count() >= MIN_ORIGINALS_FOR_TASK && totalDurationSeconds() >= MIN_DURATION_SECONDS_FOR_TASK;
    }
    function isYoutubeVideoId(videoId) {
        return typeof videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(videoId);
    }
    function dailyTaskEnabled() {
        return true;
    }

    var api = {
        MIN_ORIGINALS_FOR_TASK: MIN_ORIGINALS_FOR_TASK,
        MIN_DURATION_SECONDS_FOR_TASK: MIN_DURATION_SECONDS_FOR_TASK,
        ORIGINALS: ORIGINALS,
        TASK_CARD: TASK_CARD,
        TERMS_REWARDS: TERMS_REWARDS,
        list: list,
        count: count,
        totalDurationSeconds: totalDurationSeconds,
        isOriginal: isOriginal,
        isYoutubeVideoId: isYoutubeVideoId,
        taskEnabled: taskEnabled,
        dailyTaskEnabled: dailyTaskEnabled
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root._tctvOriginals = api;
}(typeof window !== 'undefined' ? window : (typeof global !== 'undefined' ? global : this)));
