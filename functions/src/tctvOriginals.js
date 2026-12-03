'use strict';

// Bitcoin Quest Originals hosted on Cloudflare Stream.
// These video ids count toward the 10-minute daily task and lifetime
// watch badges, along with YouTube videos on Timechain TV. The TCTV
// pot, when it is enabled, still uses Originals only. YouTube ids never
// appear in this list. Keep this file in sync with /tctv-originals.js (tested).

const MIN_ORIGINALS_FOR_TASK = 1;
const MIN_DURATION_SECONDS_FOR_TASK = 600;

// Each entry: { id, title, durationSeconds, rights: '603BTC' | 'BQ' | 'written' }
// Empty until an Original is published with 603BTC/BQ or written rights.
const ORIGINALS = [];

const TASK_CARD = 'Watch 10 minutes of Timechain TV today to earn 100 XP and 1 OrangeTix. YouTube videos and Bitcoin Quest Originals both count.';
const TERMS_REWARDS = 'Timechain TV daily task: earned by watching Timechain TV, including YouTube videos on Timechain TV and Bitcoin Quest Originals we host. Rewards are fixed, capped daily, and require active playback.';

function list() {
    return ORIGINALS.slice();
}

function count() {
    return ORIGINALS.length;
}

function totalDurationSeconds() {
    let total = 0;
    for (let i = 0; i < ORIGINALS.length; i++) {
        const n = Math.floor(Number(ORIGINALS[i] && ORIGINALS[i].durationSeconds) || 0);
        if (n > 0) total += n;
    }
    return total;
}

function isOriginal(videoId) {
    if (typeof videoId !== 'string' || !videoId) return false;
    for (let i = 0; i < ORIGINALS.length; i++) {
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

// The daily 10-minute task is always on: YouTube videos on Timechain TV
// can fulfill it even when this Originals list is empty. taskEnabled()
// stays "enough hosted Originals" and is used by the pot path only.
function dailyTaskEnabled() {
    return true;
}

module.exports = {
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
    dailyTaskEnabled: dailyTaskEnabled,
};
