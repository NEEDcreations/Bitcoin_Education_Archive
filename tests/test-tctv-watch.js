// Daily Timechain TV watch reward.
// Heartbeats closer than 55s are not credited, two tabs share one uid
// ledger, the prize is once per server day, the toast flag flips once,
// and the reward notice uses a fixed id.
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const vm = require('vm');

const watch = require('../functions/src/tctvWatch');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log('✅ ' + name);
        passed++;
    } catch (err) {
        console.log('❌ ' + name + ': ' + err.message);
        failed++;
    }
}

function read(rel) {
    return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
}

const T0 = Date.parse('2026-10-22T15:00:00.000Z');

function eligible(extra) {
    return Object.assign({
        uid: 'user_1',
        presenceFresh: true,
        toastSeen: false,
        taskEnabled: true,
        originalOk: true,
        visible: true,
        muted: false,
        paused: false,
        playbackRate: 1
    }, extra || {});
}

function fresh(extra) {
    return eligible(extra);
}

function step(prev, now) {
    const result = watch.applyWatchHeartbeat(Object.assign(eligible(), prev), now);
    const next = result.write && result.state ? Object.assign({ uid: 'user_1' }, result.state) : Object.assign({}, prev);
    return { result: result, state: next };
}

test('a heartbeat sooner than 55s is not credited', () => {
    const clock = step(fresh(), T0);
    assert.strictEqual(clock.result.reason, 'clock');
    assert.strictEqual(clock.result.creditSeconds, 0);
    assert.strictEqual(clock.result.write, true);
    assert.strictEqual(clock.state.lastCreditMs, T0);
    const early = step(clock.state, T0 + watch.MIN_GAP_MS - 1000);
    assert.strictEqual(early.result.reason, 'too-fast');
    assert.strictEqual(early.result.creditSeconds, 0);
    assert.strictEqual(early.result.write, false);
    assert.strictEqual(early.result.view.seconds, 0);
    const edge = step(clock.state, T0 + watch.MIN_GAP_MS);
    assert.strictEqual(edge.result.reason, 'credited');
    assert.strictEqual(edge.result.creditSeconds, 55);
    assert.strictEqual(edge.result.view.seconds, 55);
    const full = step(clock.state, T0 + 60000);
    assert.strictEqual(full.result.reason, 'credited');
    assert.strictEqual(full.result.creditSeconds, 60);
    assert.strictEqual(full.result.view.seconds, 60);
});

test('a gap past 3 minutes only starts the clock', () => {
    const clock = step(fresh(), T0);
    const kept = Object.assign({}, clock.state, { seconds: 120 });
    const later = step(kept, T0 + 10 * 60 * 1000);
    assert.strictEqual(later.result.reason, 'clock');
    assert.strictEqual(later.result.creditSeconds, 0);
    assert.strictEqual(later.result.write, true);
    assert.strictEqual(later.result.view.seconds, 120);
    assert.strictEqual(later.state.lastCreditMs, T0 + 10 * 60 * 1000);
    const exact = step(clock.state, T0 + watch.CLOCK_GAP_MS);
    assert.strictEqual(exact.result.reason, 'credited');
    assert.strictEqual(exact.result.creditSeconds, 60);
    const over = step(clock.state, T0 + watch.CLOCK_GAP_MS + 1);
    assert.strictEqual(over.result.reason, 'clock');
    assert.strictEqual(over.result.creditSeconds, 0);
    assert.strictEqual(over.result.view.seconds, 0);
});

test('a 90 second gap credits 60 seconds', () => {
    const clock = step(fresh(), T0);
    const later = step(clock.state, T0 + 90 * 1000);
    assert.strictEqual(later.result.reason, 'credited');
    assert.strictEqual(later.result.creditSeconds, 60);
    assert.strictEqual(later.result.view.seconds, 60);
});

test('two tabs at the same time do not double the credit', () => {
    let state = fresh();
    let credited = 0;
    let reasons = [];
    for (let i = 0; i < 5; i++) {
        const hit = step(state, T0);
        reasons.push(hit.result.reason);
        if (hit.result.creditSeconds > 0) credited += hit.result.creditSeconds;
        state = hit.state;
    }
    assert.strictEqual(credited, 0);
    assert.strictEqual(state.seconds, 0);
    assert.strictEqual(state.lastCreditMs, T0);
    assert.strictEqual(reasons[0], 'clock');
    assert.deepStrictEqual(reasons.slice(1), ['too-fast', 'too-fast', 'too-fast', 'too-fast']);
});

test('reaching 10 minutes takes at least 10 real minutes', () => {
    let state = fresh();
    let now = T0;
    const started = step(state, now);
    assert.strictEqual(started.result.reason, 'clock');
    assert.strictEqual(started.result.creditSeconds, 0);
    state = started.state;
    let awardedAt = null;
    for (let i = 0; i < 20 && awardedAt == null; i++) {
        now += watch.MIN_GAP_MS;
        const hit = step(state, now);
        state = hit.state;
        if (hit.result.view.awarded) awardedAt = now;
    }
    assert.ok(awardedAt, 'reward should land');
    assert.ok(awardedAt - T0 >= 10 * 60 * 1000, 'award arrived in ' + (awardedAt - T0) + 'ms');
    assert.strictEqual(state.seconds, watch.GOAL_SECONDS);
});

test('the reward is once per server day and the notice is written once that day', () => {
    let state = fresh();
    let now = T0;
    let awards = 0;
    let notices = [];
    for (let i = 0; i < 12; i++) {
        const hit = step(state, now);
        state = hit.state;
        if (hit.result.view.awarded) {
            awards += 1;
            notices.push(hit.result.notice);
        }
        now += 60 * 1000;
    }
    assert.strictEqual(awards, 1);
    assert.strictEqual(state.seconds, watch.GOAL_SECONDS);
    assert.strictEqual(state.awardedDay, '2026-10-22');
    assert.strictEqual(notices.length, 1);
    assert.ok(notices[0]);
    assert.strictEqual(notices[0].id, watch.watchNoticeId('user_1', '2026-10-22'));
    assert.strictEqual(notices[0].data.message, watch.TOAST_TEXT);
    assert.strictEqual(notices[0].data.recipientId, 'user_1');
    assert.strictEqual(notices[0].data.read, false);
    assert.strictEqual(notices[0].data.type, 'reward');
    assert.strictEqual(notices[0].data.xp, 100);
    assert.strictEqual(notices[0].data.tickets, 1);
    assert.strictEqual(notices[0].id, 'rn_user_1_tctv_watch_20261022');
    const again = step(state, now);
    assert.strictEqual(again.result.view.awarded, false);
    assert.strictEqual(again.result.notice, null);
    assert.strictEqual(again.result.reason, 'done');

    const nextDay = step(state, Date.parse('2026-10-23T15:00:00.000Z'));
    // The first heartbeat of the new day only starts the clock.
    assert.strictEqual(nextDay.result.reason, 'clock');
    assert.strictEqual(nextDay.result.view.awarded, false);
    assert.strictEqual(nextDay.result.creditSeconds, 0);
    assert.strictEqual(nextDay.result.view.seconds, 0);
    assert.strictEqual(nextDay.result.view.day, '2026-10-23');
    let dayState = nextDay.state;
    let dayNow = Date.parse('2026-10-23T15:00:00.000Z');
    let second = null;
    for (let i = 0; i < 12; i++) {
        dayNow += 60 * 1000;
        const hit = step(dayState, dayNow);
        dayState = hit.state;
        if (hit.result.view.awarded) {
            second = hit.result;
            break;
        }
    }
    assert.ok(second, 'second day should award');
    assert.strictEqual(second.view.awarded, true);
    assert.strictEqual(second.notice.id, watch.watchNoticeId('user_1', '2026-10-23'));
    assert.notStrictEqual(second.notice.id, notices[0].id);
    const dup = watch.buildWatchNotice('user_1', '2026-10-23');
    assert.strictEqual(dup.id, second.notice.id);
});

test('the toast flag is set only the first time the reward is earned', () => {
    let state = fresh();
    let now = T0;
    const toasts = [];
    for (let day = 0; day < 3; day++) {
        const base = T0 + day * 86400000;
        now = base;
        for (let i = 0; i < 12; i++) {
            const hit = step(state, now);
            state = hit.state;
            if (hit.result.view.showToast) toasts.push(hit.result.view.day);
            now += 60 * 1000;
        }
    }
    assert.deepStrictEqual(toasts, ['2026-10-22']);
    assert.strictEqual(state.toastSeen, true);
});

test('a banned account is not credited and is not paid', () => {
    const hit = watch.applyWatchHeartbeat(fresh({
        banned: true,
        seconds: 540,
        day: '2026-10-22',
        lastCreditMs: T0 - 120000,
    }), T0);
    assert.strictEqual(hit.reason, 'banned');
    assert.strictEqual(hit.write, false);
    assert.strictEqual(hit.view.awarded, false);
    assert.strictEqual(hit.view.seconds, 0);
    assert.strictEqual(hit.notice, null);
});

test('without a fresh presence heartbeat nothing is credited', () => {
    const hit = watch.applyWatchHeartbeat(fresh({ presenceFresh: false, lastCreditMs: null }), T0);
    assert.strictEqual(hit.reason, 'not-watching');
    assert.strictEqual(hit.creditSeconds, 0);
    assert.strictEqual(hit.write, false);
});

test('presence must be fresh and on a real station', () => {
    const now = T0;
    assert.strictEqual(watch.presenceIsWatching(null, now), false);
    assert.strictEqual(watch.presenceIsWatching({ station: 'not-a-station', ts: { toMillis: function () { return now; } } }, now), false);
    assert.strictEqual(watch.presenceIsWatching({ station: 'news', ts: { toMillis: function () { return now - 120000; } } }, now), false);
    assert.strictEqual(watch.presenceIsWatching({ station: 'news', ts: { toMillis: function () { return now - 1000; } } }, now), true);
});

test('the task day flips at midnight America/New_York', () => {
    // EDT (UTC-4): midnight Oct 22 is 04:00 UTC
    const before = Date.parse('2026-10-22T03:59:59.000Z');
    const after = Date.parse('2026-10-22T04:00:00.000Z');
    assert.strictEqual(watch.nyDateKey(before), '2026-10-21');
    assert.strictEqual(watch.nyDateKey(after), '2026-10-22');
    // EST (UTC-5): midnight Nov 25 is 05:00 UTC
    const beforeEst = Date.parse('2026-11-25T04:59:59.000Z');
    const afterEst = Date.parse('2026-11-25T05:00:00.000Z');
    assert.strictEqual(watch.nyDateKey(beforeEst), '2026-11-24');
    assert.strictEqual(watch.nyDateKey(afterEst), '2026-11-25');
    assert.strictEqual(watch.offsetDateKey(beforeEst), '2026-11-24');
    assert.strictEqual(watch.offsetDateKey(afterEst), '2026-11-25');
    const yesterday = fresh({
        day: '2026-10-21',
        seconds: 600,
        awardedDay: '2026-10-21',
        lastCreditMs: before - 10 * 60 * 1000,
        toastSeen: true,
    });
    const hit = watch.applyWatchHeartbeat(yesterday, after);
    assert.strictEqual(hit.view.day, '2026-10-22');
    assert.strictEqual(hit.reason, 'clock');
    assert.strictEqual(hit.creditSeconds, 0);
    assert.strictEqual(hit.view.seconds, 0);
    assert.strictEqual(hit.view.done, false);
    assert.strictEqual(hit.view.awarded, false);
    assert.strictEqual(hit.notice, null);
});

test('xp uses the shared taper and does not redeem yesterday overflow', () => {
    const full = watch.planWatchXp(0, 0, '', '2026-10-22');
    assert.strictEqual(full.awarded, 100);
    assert.strictEqual(full.overflowAdded, 0);
    assert.strictEqual(full.overflowRedeemed, 0);
    assert.strictEqual(full.tickets, 1);
    const partial = watch.planWatchXp(950, 0, '', '2026-10-22');
    assert.strictEqual(partial.awarded, 25);
    assert.strictEqual(partial.overflowAdded, 0);
    assert.strictEqual(partial.pendingOverflow, 0);
    assert.strictEqual(partial.touchOverflow, false);
    assert.strictEqual(partial.tickets, 1);
    const capped = watch.planWatchXp(1000, 0, '', '2026-10-22');
    assert.strictEqual(capped.awarded, 0);
    assert.strictEqual(capped.overflowAdded, 0);
    assert.strictEqual(capped.pendingOverflow, 0);
    assert.strictEqual(capped.tickets, 0);
    const redeem = watch.planWatchXp(0, 80, '2026-10-21', '2026-10-22');
    assert.strictEqual(redeem.overflowRedeemed, 0);
    assert.strictEqual(redeem.awarded, 100);
    assert.strictEqual(redeem.pendingOverflow, 0);
    assert.strictEqual(redeem.touchOverflow, false);
    const sameDay = watch.planWatchXp(0, 80, '2026-10-22', '2026-10-22');
    assert.strictEqual(sameDay.overflowRedeemed, 0);
    assert.strictEqual(sameDay.pendingOverflow, 0);
});

test('button text shows minutes, then done', () => {
    assert.deepStrictEqual(watch.watchButtonText(0, false), { emoji: '📺', label: 'Watch TV', sub: '0/10 min' });
    assert.deepStrictEqual(watch.watchButtonText(240, false), { emoji: '📺', label: 'Watch TV', sub: '4/10 min' });
    assert.deepStrictEqual(watch.watchButtonText(600, true), { emoji: '📺', label: 'Watch TV', sub: 'Done ✓' });
});

test('rate limit allows four calls a minute and rejects the fifth', () => {
    let prev = null;
    for (let i = 0; i < watch.RATE_MAX; i++) {
        const hit = watch.nextWatchRate(prev, T0 + i * 1000);
        assert.strictEqual(hit.ok, true);
        prev = hit;
    }
    const blocked = watch.nextWatchRate(prev, T0 + 5000);
    assert.strictEqual(blocked.ok, false);
    const later = watch.nextWatchRate(prev, T0 + watch.RATE_WINDOW_MS);
    assert.strictEqual(later.ok, true);
    assert.strictEqual(later.count, 1);
});

test('callable reads playback flags but ignores elapsed time, day, and prizes', () => {
    const src = read('functions/tctv-watch-callable.js');
    assert.ok(src.includes('enforceAppCheck: true'));
    assert.ok(src.includes("collection('tctv_watch')"));
    assert.ok(src.includes("collection('tctv_presence')"));
    assert.ok(src.includes('isFreshPresence'));
    assert.ok(src.includes('isTctvStation'));
    assert.ok(src.includes('rewardBlocked'));
    assert.ok(src.includes('rewardNotify.apply'));
    assert.ok(src.includes('decision.notice'));
    assert.ok(src.includes('planWatchXp'));
    assert.ok(src.includes('weeklyXP'));
    assert.ok(src.includes('monthlyXP'));
    assert.ok(src.includes('pendingOverflow'));
    assert.ok(src.includes('lastOverflowDate'));
    assert.ok(src.includes("collection('daily_points')"));
    assert.ok(src.includes("decision.reason !== 'done' && decision.reason !== 'too-fast'"));
    const logic = read('functions/src/tctvWatch.js');
    assert.ok(logic.includes("onceKey: 'tctv_watch_' + cleanDay"));
    assert.ok(logic.includes('rewardNotify.plan'));
    assert.ok(logic.includes('planXpGrant'));
    assert.ok(logic.includes('offsetDateKey'));
    assert.ok(logic.includes('nyDateKey'));
    assert.ok(src.includes("require('./src/tctvOriginals')"));
    assert.ok(src.includes('nyDateKey(nowMs)'));
    assert.ok(src.includes('originalOk'));
    assert.ok(src.includes('body.videoId'));
    assert.ok(src.includes('killSwitch.isOffline(db)'));
    assert.ok(src.includes('nyDateKey(nowMs)'));
    assert.ok(src.includes('offsetDateKey(nowMs)'));
    assert.ok(src.includes('daily_points') && src.includes('xpDay'));
    assert.ok(src.includes('The XP cap'));
    assert.ok(src.includes('runTransaction'));
    assert.ok(src.includes('orangeTickets'));
    assert.ok(src.includes('REWARD_TICKETS'));
    assert.strictEqual(src.includes('data.seconds'), false);
    assert.strictEqual(src.includes('data.elapsed'), false);
    assert.strictEqual(src.includes('data.minutes'), false);
    const fn = src.slice(src.indexOf('await db.runTransaction'), src.indexOf('module.exports'));
    const dailyGet = fn.indexOf('tx.get(dailyRef)');
    const firstSet = fn.indexOf('tx.set(');
    assert.ok(dailyGet > 0 && firstSet > dailyGet, 'daily_points is read before any write');
    const awardAt = fn.indexOf('view.awarded');
    assert.ok(awardAt > 0);
    assert.ok(fn.indexOf('weeklyXP', awardAt) > awardAt);
    assert.ok(fn.indexOf('rewardNotify.apply', awardAt) > awardAt);
    const rateSet = fn.indexOf('tx.set(rateRef');
    const skip = fn.indexOf("decision.reason !== 'done' && decision.reason !== 'too-fast'");
    assert.ok(skip > 0 && rateSet > skip);
});

test('rules block client writes to the watch ledger and economy fields', () => {
    const rules = read('firestore.rules');
    const start = rules.indexOf('match /tctv_watch/{uid}');
    const end = rules.indexOf('match /{document=**}', start);
    assert.ok(start > 0 && end > start);
    const block = rules.slice(start, end);
    assert.ok(block.includes('allow create, update, delete: if false'));
    assert.ok(block.includes('request.auth.uid == uid'));
    assert.ok(rules.includes("'points'"));
    assert.ok(rules.includes("'orangeTickets'"));
    assert.ok(rules.includes("'tctvWatchSeconds'"));
    assert.ok(rules.includes("'tctvWatchAwardedDay'"));
    assert.ok(rules.includes("'tctvWatchToastSeen'"));
    assert.ok(rules.includes('match /rate_limits/{docId}'));
    const rates = rules.slice(rules.indexOf('match /rate_limits/{docId}'), rules.indexOf('match /tctv_watch/{uid}'));
    assert.ok(rates.includes('allow read, write: if false'));
});

test('the page heartbeats only while playing and visible, and does not write the ledger', () => {
    const client = read('tctv-watch.js');
    assert.ok(client.includes('document.visibilityState'));
    assert.ok(client.includes('isEligiblePlayback'));
    assert.ok(client.includes("httpsCallable('tctvWatchHeartbeat')"));
    assert.ok(client.includes('60000'));
    assert.ok(client.includes('function startTctvDailyWatch'));
    assert.ok(client.includes(watch.TOAST_TEXT));
    assert.strictEqual(/tctv_watch'\)\.doc\([^)]*\)\.(set|update|delete)\(/.test(client), false);
    assert.strictEqual(client.includes('orangeTickets'), false);
    assert.ok(client.includes(".collection('tctv_watch').doc(user.uid).get()"));
    const tv = read('timechain-tv.js');
    assert.ok(tv.includes('P=window._tctvYtPlayer=new YT.Player("tctv-player"'));
    assert.ok(tv.includes('function tctvSetWatchVideo(id)'));
    assert.ok(client.includes('getVideoData'));
    const todayCard = read('today-card.js');
    assert.ok(todayCard.includes('dailyTaskEnabled'));
    assert.ok(todayCard.includes('Watch Timechain TV, completed'));
    assert.ok(!todayCard.includes('Watch Bitcoin Quest Originals, completed'));
    const html = read('index.html');
    assert.strictEqual(html, read('404.html'));
    assert.ok(html.includes('id="tctvWatchBtn"'));
    assert.ok(html.includes('id="sayHiBtn"'));
    assert.ok(html.includes('startTctvDailyWatch()'));
    assert.ok(html.includes('#em-quick-actions { display:grid; gap:8px; grid-template-columns: repeat(6, minmax(0, 1fr)); }'));
    assert.strictEqual(html.includes('.em-quick-actions {'), false);
    assert.ok(html.includes('tctv-watch.js?v=20261209_v2799'));
    assert.ok(!html.includes('tctv-watch.js?v=20261203_v2791'));
    assert.ok(html.includes('tctv-originals.js?v=20261209_v2799'));
    assert.ok(html.includes('tctv-originals-player.js?v=20261128_v2744'));
    assert.ok(html.includes('tctv-chrome.js?v=20261128_v2744'));
    assert.ok(html.includes('tctv-drip.js?v=20261128_v2744'));
    assert.ok(!html.includes('tctv-watch.js?v=20261102_v2464'));
    assert.ok(!html.includes('tctv-watch.js?v=20261023_v2338'));
    assert.ok(!html.includes('tctv-watch.js?v=20261022_v2301'));
    assert.ok(html.includes('id="tctvWatchSub"'));
    assert.ok(html.includes('>0/10 min</span>'));
    const watchTag = html.slice(html.indexOf('id="tctvWatchBtn"'), html.indexOf('id="tctvWatchBtn"') + 900);
    const spinTag = html.slice(html.indexOf('id="nqSpinBtn"'), html.indexOf('id="nqSpinBtn"') + 500);
    const watchStyle = watchTag.slice(watchTag.indexOf('style="'), watchTag.indexOf('">'));
    const spinStyle = spinTag.slice(spinTag.indexOf('style="'), spinTag.indexOf('">'));
    assert.strictEqual(watchStyle, spinStyle);
    assert.ok(watchTag.includes('color:var(--text-faint)'));
    assert.strictEqual(client.includes('borderColor'), false);
    assert.strictEqual(client.includes('style.color'), false);
    assert.ok(html.includes('timechain-tv.js?v=20261209_v2799'));
    assert.ok(!html.includes('timechain-tv.js?v=20261128_v2745'));
    assert.ok(!html.includes('timechain-tv.js?v=20261105_v2502'));
    assert.ok(!html.includes('timechain-tv.js?v=20261026_v2420'));
    assert.ok(!html.includes('timechain-tv.js?v=20261024_v2353'));
    assert.ok(!html.includes('timechain-tv.js?v=20261022_v2266'));
    assert.ok(html.includes('features.registry.js?v=20261209_v2799'));
    assert.ok(!html.includes('features.registry.js?v=20261104_v2482'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2361'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2357'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2355'));
    assert.ok(!html.includes('features.registry.js?v=20261024_v2350'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2342'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2341'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2339'));
    assert.ok(!html.includes('features.registry.js?v=20261023_v2330'));
    assert.ok(client.includes('America/New_York'));
    assert.ok(client.includes('IntersectionObserver'));
    assert.ok(client.includes('function displayWatchSeconds'));
    assert.ok(client.includes('setInterval(monitor, 1000)'));
    assert.ok(client.includes("httpsCallable('tctvWatchHeartbeat')"));
    assert.ok(client.includes('videoId: flags.videoId'));
    assert.strictEqual(client.includes("httpsCallable('tctvWatchHeartbeat')({})"), false);
    assert.strictEqual(client.includes('call({ seconds'), false);
    assert.ok(html.includes('.tctv-watch-chip.is-done'));
    assert.strictEqual(client.includes('600000'), false);
    const row = html.slice(html.indexOf('id="em-quick-actions"'), html.indexOf('id="continueReading"'));
    const spin = row.indexOf('id="nqSpinBtn"');
    const watchBtn = row.indexOf('id="tctvWatchBtn"');
    const predict = row.indexOf('Predict Price');
    const story = row.indexOf("Nacho's Story");
    const hi = row.indexOf('id="sayHiBtn"');
    assert.ok(spin >= 0 && spin < watchBtn && watchBtn < predict && predict < hi && hi < story);
    const sw = read('sw.js');

    assert.ok(sw.includes("const CACHE_NAME = 'btc-archive-v2799'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2692'"));
    assert.ok(!sw.includes('btc-archive-v2691'));
    assert.ok(!sw.includes('btc-archive-v2690'));
    assert.ok(!sw.includes('btc-archive-v2455'));
    assert.ok(!sw.includes('btc-archive-v2438'));
    assert.ok(!sw.includes('btc-archive-v2437'));
    assert.ok(!sw.includes('btc-archive-v2436'));
    assert.ok(!sw.includes('btc-archive-v2435'));
    assert.ok(!sw.includes('btc-archive-v2434'));
    assert.ok(!sw.includes('btc-archive-v2433'));
    assert.ok(!sw.includes('btc-archive-v2432'));
    assert.ok(!sw.includes('btc-archive-v2431'));
    assert.ok(!sw.includes('btc-archive-v2430'));
    assert.ok(!sw.includes('btc-archive-v2422'));
    assert.ok(!sw.includes('btc-archive-v2391'));
    assert.ok(!sw.includes('btc-archive-v2386'));
    assert.ok(!sw.includes('btc-archive-v2407'));
    assert.ok(!sw.includes('btc-archive-v2385'));
    assert.ok(!sw.includes('btc-archive-v2384'));
    assert.ok(!sw.includes('btc-archive-v2412'));
    assert.ok(!sw.includes('btc-archive-v2383'));
    assert.ok(!sw.includes('btc-archive-v2382'));
    assert.ok(!sw.includes('btc-archive-v2381'));
    assert.ok(!sw.includes('btc-archive-v2380'));
    assert.ok(!sw.includes('btc-archive-v2405'));
    assert.ok(!sw.includes('btc-archive-v2379'));
    assert.ok(!sw.includes('btc-archive-v2378'));
    assert.ok(!sw.includes('btc-archive-v2399'));
    assert.ok(!sw.includes('btc-archive-v2378'));
    assert.ok(!sw.includes('btc-archive-v2377'));
    assert.ok(!sw.includes('btc-archive-v2376'));
    assert.ok(!sw.includes('btc-archive-v2375'));
    assert.ok(!sw.includes('btc-archive-v2374'));
    assert.ok(!sw.includes('btc-archive-v2370'));
    assert.ok(!sw.includes('btc-archive-v2373'));
    assert.ok(!sw.includes('btc-archive-v2372'));
    assert.ok(!sw.includes('btc-archive-v2371'));
    assert.ok(!sw.includes('btc-archive-v2370'));
    assert.ok(!sw.includes('btc-archive-v2369'));
    assert.ok(!sw.includes('btc-archive-v2368'));
    assert.ok(!sw.includes('btc-archive-v2367'));
    assert.ok(!sw.includes('btc-archive-v2366'));
    assert.ok(!sw.includes('btc-archive-v2365'));
    assert.ok(!sw.includes('btc-archive-v2364'));
    assert.ok(!sw.includes('btc-archive-v2372'));
    assert.ok(!sw.includes('btc-archive-v2368'));
    assert.ok(!sw.includes('btc-archive-v2362'));
    assert.ok(!sw.includes('btc-archive-v2361'));
    assert.ok(!sw.includes('btc-archive-v2360'));
    assert.ok(!sw.includes('btc-archive-v2359'));
    assert.ok(!sw.includes('btc-archive-v2358'));
    assert.ok(!sw.includes('btc-archive-v2357'));
    assert.ok(!sw.includes('btc-archive-v2356'));
    assert.ok(!sw.includes('btc-archive-v2355'));
    assert.ok(!sw.includes('btc-archive-v2354'));
    assert.ok(!sw.includes('btc-archive-v2353'));
    assert.ok(!sw.includes('btc-archive-v2352'));
    assert.ok(!sw.includes('btc-archive-v2351'));
    assert.ok(!sw.includes('btc-archive-v2350'));
    assert.ok(!sw.includes('btc-archive-v2349'));
    assert.ok(!sw.includes('btc-archive-v2348'));
    assert.ok(!sw.includes('btc-archive-v2347'));
    assert.ok(!sw.includes('btc-archive-v2346'));
    assert.ok(!sw.includes('btc-archive-v2345'));
    assert.ok(!sw.includes('btc-archive-v2344'));
    assert.ok(!sw.includes('btc-archive-v2343'));
    assert.ok(!sw.includes('btc-archive-v2342'));
    assert.ok(!sw.includes('btc-archive-v2340'));
    assert.ok(!sw.includes('btc-archive-v2341'));
    assert.ok(!sw.includes('btc-archive-v2339'));
    assert.ok(!sw.includes('btc-archive-v2338'));
    assert.ok(!sw.includes('btc-archive-v2334'));
    assert.ok(!sw.includes('btc-archive-v2333'));
    assert.ok(!sw.includes('btc-archive-v2332'));
    assert.ok(!sw.includes('btc-archive-v2331'));
    assert.ok(!sw.includes('btc-archive-v2330'));
    assert.ok(!sw.includes('btc-archive-v2329'));
    assert.ok(!sw.includes('btc-archive-v2325'));
});

function syncThen(value) {
    return {
        then: function (onOk, onErr) {
            try {
                const next = onOk ? onOk(value) : value;
                return syncThen(next);
            } catch (err) {
                if (onErr) return syncThen(onErr(err));
                throw err;
            }
        },
        catch: function (onErr) {
            return this.then(null, onErr);
        }
    };
}

function makeEl(id, owner) {
    const el = {
        id: id || '',
        textContent: '',
        className: '',
        style: {},
        attrs: {},
        children: [],
        parent: null,
        owner: owner,
        setAttribute: function (k, v) { this.attrs[k] = String(v); },
        getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
        removeAttribute: function (k) { delete this.attrs[k]; },
        remove: function () {
            if (this.parent) this.parent.children = this.parent.children.filter(function (c) { return c !== this; }, this);
            if (this.id && this.owner && this.owner[this.id] === this) delete this.owner[this.id];
            this.parent = null;
        },
        appendChild: function (child) {
            child.remove();
            child.parent = this;
            child.parentNode = this;
            child.owner = this.owner;
            this.children.push(child);
            if (child.id) this.owner[child.id] = child;
        },
        insertBefore: function (child, ref) {
            child.remove();
            child.parent = this;
            child.parentNode = this;
            child.owner = this.owner;
            var idx = this.children.indexOf(ref);
            if (idx < 0) this.children.push(child);
            else this.children.splice(idx, 0, child);
            if (child.id) this.owner[child.id] = child;
        },
        querySelector: function (sel) {
            const want = sel.charAt(0) === '.' ? sel.slice(1) : sel;
            const walk = function (node) {
                const names = String(node.className || '').split(/\s+/);
                if (names.indexOf(want) !== -1) return node;
                for (let i = 0; i < node.children.length; i++) {
                    const hit = walk(node.children[i]);
                    if (hit) return hit;
                }
                return null;
            };
            return walk(this);
        }
    };
    Object.defineProperty(el, 'innerHTML', {
        set: function (html) {
            el.children = [];
            ['tctv-watch-chip-text', 'tctv-watch-chip-bar', 'tctv-watch-chip-fill'].forEach(function (name) {
                if (html.indexOf(name) === -1) return;
                const child = makeEl('', el.owner);
                child.className = name;
                el.appendChild(child);
            });
        }
    });
    return el;
}

// Loads the real page script with a stand-in YouTube player and ledger read.
function bootWatch(opts) {
    const ids = {};
    function el(id) {
        const node = makeEl(id, ids);
        if (id) ids[id] = node;
        return node;
    }
    el('tctvWatchBtn');
    el('tctvWatchEmoji');
    el('tctvWatchLabel');
    el('tctvWatchSub');
    const wrap = el('tctv-video-wrap');
    wrap.className = 'tctv-video-wrap';
    const host = el('tctv-video-container');
    wrap.appendChild(host);
    const timers = [];
    const calls = [];
    const toasts = [];
    const warnings = [];
    let painted = 0;
    let now = opts.now;
    let playerState = opts.playerState == null ? 1 : opts.playerState;
    const user = opts.user === undefined ? { uid: 'user_1', isAnonymous: false } : opts.user;
    const document = {
        readyState: 'complete',
        visibilityState: opts.visibility || 'visible',
        getElementById: function (id) { return ids[id] || null; },
        querySelector: function (sel) {
            if (sel === '.tctv-video-wrap') return ids['tctv-video-wrap'] || null;
            if (sel && sel.charAt(0) === '#') return ids[sel.slice(1)] || null;
            return null;
        },
        createElement: function () { return makeEl('', ids); },
        addEventListener: function (name, fn) { document.listeners[name] = fn; },
        listeners: {}
    };
    const RealDate = Date;
    function FakeDate() {
        if (!(this instanceof FakeDate)) {
            if (arguments.length === 0) return RealDate(now);
            return RealDate.apply(null, arguments);
        }
        var inst;
        if (arguments.length === 0) inst = new RealDate(now);
        else if (arguments.length === 1) inst = new RealDate(arguments[0]);
        else inst = new RealDate(arguments[0], arguments[1], arguments[2], arguments[3], arguments[4], arguments[5], arguments[6]);
        Object.setPrototypeOf(inst, FakeDate.prototype);
        return inst;
    }
    FakeDate.now = function () { return now; };
    FakeDate.parse = RealDate.parse;
    FakeDate.UTC = RealDate.UTC;
    FakeDate.prototype = RealDate.prototype;
    const sandbox = {
        console: {
            log: function () {},
            warn: function () { warnings.push(Array.prototype.slice.call(arguments)); }
        },
        document: document,
        Intl: Intl,
        Date: FakeDate,
        setInterval: function (fn, ms) {
            const id = timers.length + 1;
            timers.push({ id: id, fn: fn, ms: ms, cleared: false });
            return id;
        },
        clearInterval: function (id) {
            const found = timers.find(function (t) { return t.id === id; });
            if (found) found.cleared = true;
        },
        setTimeout: function (fn) { fn(); return 0; },
        clearTimeout: function () {}
    };
    sandbox.window = sandbox;
    sandbox.window.getDailyKey = function () { return opts.day || '2026-10-22'; };
    sandbox.window._tctvActive = opts.active !== false;
    var videoId = opts.videoId || 'orig-test-1';
    sandbox.window._tctvYtPlayer = {
        getPlayerState: function () { return playerState; },
        isMuted: function () { return opts.muted === true; },
        getPlaybackRate: function () { return opts.playbackRate != null ? opts.playbackRate : 1; },
        playVideo: function () { playerState = 1; },
        getVideoData: function () { return { video_id: videoId }; }
    };
    sandbox.window.YT = { PlayerState: { PLAYING: 1, PAUSED: 2, BUFFERING: 3, ENDED: 0 } };
    sandbox.window._tctvOriginals = opts.originals || {
        taskEnabled: function () { return opts.taskEnabled !== false; },
        dailyTaskEnabled: function () { return true; },
        isOriginal: function (id) { return id === videoId; },
        isYoutubeVideoId: function (id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id); },
        count: function () { return opts.taskEnabled === false ? 0 : 1; },
        TASK_CARD: 'Watch 10 minutes of Timechain TV today to earn 100 XP and 1 OrangeTix. YouTube videos and Bitcoin Quest Originals both count.'
    };
    var stream = opts.stream === null ? null : (opts.stream || {
        paused: playerState !== 1,
        muted: opts.muted === true,
        volume: opts.muted === true ? 0 : 1,
        playbackRate: opts.playbackRate != null ? opts.playbackRate : 1
    });
    sandbox.window._tctvStreamPlayer = stream;
    if (opts.unsetWatchGlobals) {
        delete sandbox.window._tctvCurrentSource;
        delete sandbox.window._tctvCurrentVideoId;
    } else {
        sandbox.window._tctvCurrentSource = opts.source || (stream ? 'stream' : 'youtube');
        sandbox.window._tctvCurrentVideoId = videoId;
    }
    sandbox.window.showToast = function (text) { toasts.push(text); };
    sandbox.window._paintTodayCard = function () { painted += 1; };
    if (opts.appCheck !== undefined) {
        sandbox.window._btcAppCheckForClaim = opts.appCheck;
    }
    sandbox.firebase = {
        auth: function () {
            return {
                currentUser: user,
                onAuthStateChanged: function (cb) { cb(user); }
            };
        },
        firestore: function () {
            return {
                collection: function () {
                    return {
                        doc: function () {
                            return {
                                get: function () {
                                    return syncThen({
                                        exists: !!(opts.snap && opts.snap.exists !== false && opts.snap.data),
                                        data: function () { return (opts.snap && opts.snap.data) || {}; }
                                    });
                                }
                            };
                        }
                    };
                }
            };
        },
        functions: function () {
            return {
                httpsCallable: function (name) {
                    return function (payload) {
                        calls.push({ name: name, payload: payload });
                        const data = typeof opts.heartbeat === 'function' ? opts.heartbeat(calls.length) : (opts.heartbeat || { seconds: 0, done: false, reason: 'clock' });
                        return syncThen({ data: data });
                    };
                }
            };
        }
    };
    vm.createContext(sandbox);
    vm.runInContext(read('tctv-watch.js'), sandbox, { filename: 'tctv-watch.js' });
    return {
        ids: ids,
        document: document,
        window: sandbox.window,
        calls: calls,
        toasts: toasts,
        timers: timers,
        display: sandbox.displayWatchSeconds,
        setNow: function (value) { now = value; },
        setState: function (value) { playerState = value; if (stream) stream.paused = value !== 1; },
        painted: function () { return painted; },
        warnings: warnings,
        run: function (ms) {
            timers.filter(function (t) { return !t.cleared && t.ms === ms; }).forEach(function (t) { t.fn(); });
        },
        armed: function (ms) {
            return timers.filter(function (t) { return !t.cleared && t.ms === ms; }).length;
        }
    };
}

function bootReady(opts) {
    const page = bootWatch(opts);
    page.run(250);
    page.run(1000);
    return page;
}

test('display seconds stay inside the next server credit', () => {
    const page = bootWatch({ now: T0, snap: { data: null } });
    const show = page.display;
    assert.strictEqual(show(0, null, 30000, T0 + 30000, false), 0);
    assert.strictEqual(show(120, T0, 0, T0, false), 120);
    assert.strictEqual(show(120, T0, 30000, T0 + 30000, false), 150);
    assert.strictEqual(show(120, T0, 90000, T0 + 90000, false), 180);
    assert.strictEqual(show(120, T0, 30000, T0 + 10000, false), 130);
    assert.strictEqual(show(120, T0, 30000, T0 + watch.CLOCK_GAP_MS + 1, false), 120);
    assert.strictEqual(show(540, T0, 90000, T0 + 90000, false), 600);
    assert.strictEqual(show(120, T0, 90000, T0 + 90000, true), 600);
    assert.strictEqual(show(50, T0 + 1000, 30000, T0, false), 50);
});

test('the chip and the button tick while playing, then pause', () => {
    const page = bootReady({
        now: T0,
        snap: { data: { day: '2026-10-22', seconds: 120, lastCreditMs: T0, awardedDay: '' } }
    });
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '2/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-text').textContent, '📺 2/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '20%');
    assert.strictEqual(page.calls.length, 0);

    page.setNow(T0 + 30000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '2/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '25%');

    page.setNow(T0 + 60000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '3/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-text').textContent, '📺 3/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '30%');

    page.setNow(T0 + 90000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '3/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '30%');

    page.setState(2);
    page.setNow(T0 + 120000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '3/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '30%');
    assert.strictEqual(page.armed(60000), 0);

    page.setState(1);
    page.setNow(T0 + 121000);
    page.run(1000);
    page.document.visibilityState = 'hidden';
    page.setNow(T0 + 150000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '3/10 min');
    assert.strictEqual(page.calls.length, 0);
});

test('a heartbeat snaps the label back to the server total', () => {
    const page = bootReady({
        now: T0,
        snap: { data: { day: '2026-10-22', seconds: 0, lastCreditMs: T0, awardedDay: '' } },
        heartbeat: { seconds: 60, minutes: 1, done: false, reason: 'credited' }
    });
    page.setNow(T0 + 50000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '0/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '8%');
    page.run(60000);
    assert.strictEqual(page.calls.length, 1);
    assert.strictEqual(page.calls[0].name, 'tctvWatchHeartbeat');
    assert.deepStrictEqual(Object.keys(page.calls[0].payload).sort(), ['muted', 'paused', 'playbackRate', 'videoId', 'visible']);
    assert.strictEqual(page.calls[0].payload.videoId, 'orig-test-1');
    assert.strictEqual(page.calls[0].payload.visible, true);
    assert.strictEqual('seconds' in page.calls[0].payload, false);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '1/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '10%');
});

test('reaching the server goal shows done and keeps the chip', () => {
    const page = bootReady({
        now: T0,
        snap: { data: { day: '2026-10-22', seconds: 600, lastCreditMs: T0, awardedDay: '2026-10-22' } },
        heartbeat: {
            seconds: 600,
            done: true,
            reason: 'done',
            showToast: true,
            toast: watch.TOAST_TEXT
        }
    });
    const chip = page.ids.tctvWatchChip;
    assert.ok(chip);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, 'Done ✓');
    assert.strictEqual(chip.querySelector('.tctv-watch-chip-text').textContent, 'Done ✓');
    assert.strictEqual(chip.querySelector('.tctv-watch-chip-fill').style.width, '100%');
    assert.ok(chip.className.indexOf('is-done') !== -1);
    assert.strictEqual(page.painted() > 0, true);
    page.setNow(T0 + 20000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, 'Done ✓');
    assert.strictEqual(page.ids.tctvWatchBtn.getAttribute('aria-label'), 'Watch Timechain TV, completed');
    // 5-tier badges: lifetime watch time keeps counting after the daily goal,
    // so the page stops heartbeating only once the server says lifeCapped.
    const src = read('tctv-watch.js');
    assert.ok(/function heartbeatsDone\(\) \{\s*return window\._tctvWatchDoneToday === true && lifeCapped;/.test(src));
});

test('a signed-out viewer does not get a ticking chip', () => {
    const page = bootReady({
        now: T0,
        user: null,
        snap: { data: { day: '2026-10-22', seconds: 120, lastCreditMs: T0 } }
    });
    assert.strictEqual(page.ids.tctvWatchChip, undefined);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '0/10 min');
    assert.strictEqual(page.calls.length, 0);
});

test('playback with no server clock asks the server to start it and does not invent minutes', () => {
    const page = bootReady({
        now: T0,
        snap: { data: { day: '2026-10-22', seconds: 40, awardedDay: '' } },
        heartbeat: { seconds: 40, done: false, reason: 'clock' }
    });
    assert.strictEqual(page.calls.length, 1);
    assert.deepStrictEqual(Object.keys(page.calls[0].payload).sort(), ['muted', 'paused', 'playbackRate', 'videoId', 'visible']);
    assert.strictEqual(page.calls[0].payload.videoId, 'orig-test-1');
    assert.strictEqual(page.calls[0].payload.visible, true);
    assert.strictEqual('seconds' in page.calls[0].payload, false);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '0/10 min');
    page.setNow(T0 + 5000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '0/10 min');
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, '8%');
    page.setState(0);
    page.run(1000);
    const sent = page.calls.length;
    const width = page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width;
    page.setNow(T0 + 20000);
    page.run(1000);
    assert.strictEqual(page.calls.length, sent);
    assert.strictEqual(page.ids.tctvWatchChip.querySelector('.tctv-watch-chip-fill').style.width, width);
    assert.strictEqual(width, '8%');
});


test('a missing App Check helper still sends the heartbeat', () => {
    const page = bootReady({
        now: T0,
        snap: { data: { day: '2026-10-22', seconds: 40, awardedDay: '' } },
        heartbeat: { seconds: 40, done: false, reason: 'clock' }
    });
    assert.strictEqual(page.calls.length, 1);
    assert.strictEqual(page.calls[0].name, 'tctvWatchHeartbeat');
    assert.strictEqual(page.ids['tctv-reward-note'], undefined);
});

test('an empty App Check token pauses rewards and skips the heartbeat', () => {
    const page = bootReady({
        now: T0,
        snap: { data: { day: '2026-10-22', seconds: 40, awardedDay: '' } },
        heartbeat: { seconds: 40, done: false, reason: 'clock' },
        appCheck: function () { return syncThen(''); }
    });
    assert.strictEqual(page.calls.length, 0);
    const note = page.ids['tctv-reward-note'];
    assert.ok(note, 'below-player note should appear');
    assert.strictEqual(note.textContent, "Can't verify this browser, rewards paused");
    assert.ok(note.parent === page.ids['tctv-video-wrap'], 'note sits under the player wrap, not in the player');
    assert.notStrictEqual(note.parent, page.ids['tctv-video-container']);
    assert.ok(page.warnings.some(function (args) {
        return String(args[0]).indexOf('tctvWatchHeartbeat failed') !== -1 && String(args[1]).indexOf('app-check') !== -1;
    }));
});

test('a successful App Check token sends the heartbeat and hides the note', () => {
    const page = bootReady({
        now: T0,
        snap: { data: { day: '2026-10-22', seconds: 40, awardedDay: '' } },
        heartbeat: { seconds: 40, done: false, reason: 'clock' },
        appCheck: function () { return syncThen('tok-ok'); }
    });
    assert.strictEqual(page.calls.length, 1);
    assert.strictEqual(page.ids['tctv-reward-note'], undefined);
});

test('the watch script waits on _btcAppCheckForClaim and does not swallow errors', () => {
    const src = read('tctv-watch.js');
    assert.ok(src.includes('window._btcAppCheckForClaim(8000)'));
    assert.ok(src.includes("Can't verify this browser, rewards paused"));
    assert.ok(src.includes("console.warn('[TCTV] tctvWatchHeartbeat failed'"));
    assert.ok(src.includes('function fail(err)'));
    assert.ok(!src.includes('.catch(function () {}).then(function () {\n                inflight = false;'));
    assert.ok(src.includes("host.parentNode.insertBefore(el, host.nextSibling)"));
    assert.ok(src.includes('tctv-reward-note'));
});

test('patch notes keep one Latest line for shared cipher rewards', () => {
    const notes = read('patch-notes.html');
    assert.ok(!notes.includes('Latest: Inventory explains'));
    const previousLatest = 'Settings → Sats now lists the XP you can actually earn, including the daily cap.';
    const minerName = "A miner's public name is what Satoshi's Favor saves, and a player with no name shows as Anon.";
    assert.ok(!notes.includes('Latest: ' + minerName));
    const certNote = "Passing the Bitcoin Scholar or Protocol Expert certification pays 2,100 XP outside the daily cap, and the Learn tab opens Quests for lessons, trails, daily quests, and both certifications.";
    assert.ok(!notes.includes("Latest: " + certNote));
    const favorName = 'A miner\'s public name is what Satoshi\'s Favor saves, and a player with no name shows as Anon.';
    assert.ok(!notes.includes('Latest: ' + favorName));
    const sidebarNote = 'Sidebar topic names are easier to read, the extra Stablecoins and Consensus buttons are gone, and the number emoji on Mining, Solved Technical Problems, and Web5 display correctly.';
    assert.ok(!notes.includes('Latest: ' + sidebarNote));
    const gifts = 'Opening gifts is faster, every button responds right away, and your prize shows the moment a gift opens.';
    assert.ok(!notes.includes('Latest: Opening gifts'));
    assert.ok(!notes.includes('Latest: Sidebar'));
    assert.ok(!notes.includes('Latest: The phone Learn'));
    const invite = 'The Invite button now stays on the home screen as a small pill, so you can always invite a friend.';
    assert.ok(!notes.includes('Latest: The Invite button'));
    const sidebar = 'Sidebar topic names are easier to read, the extra Stablecoins and Consensus buttons are gone, and the number emoji on Mining, Solved Technical Problems, and Web5 display correctly.';
    assert.ok(!notes.includes('Latest: Sidebar'));
    const favorLive = 'Nacho now announces in global chat when Satoshi\'s Favor goes live, every badge you earn shows in GGs chat, and GGs and global chat now appear in our Telegram group.';
    const topics = 'On a computer, Browse topics opens a full-screen browser of every topic, grouped like the sidebar, with live title search and the same completed, locked, and new marks.';
    assert.ok(!notes.includes('Latest: On a computer'));
    const tools = 'A More tools button beside chat opens AI Tools, Metrics, and Leaderboard, and those three apps are in the desktop Explore Apps grid too.';
    assert.ok(!notes.includes('Latest: A More tools button'));
    const xpBar = 'The daily XP bar now labels the full, half and quarter rate sections underneath so it is clear how much XP each part pays.';
    assert.ok(!notes.includes('Latest: The daily XP bar'));
    const trivia = 'Trivia and poll community totals now update the moment you answer and stay live while the results are open.';
    assert.ok(!notes.includes('Latest: Trivia'));
    const usernames = 'Usernames can no longer contain spaces, so an existing name with a space is ready to become an underscore name, and that account gets one free change in Settings.';
    assert.ok(!notes.includes('Latest: Usernames'));
    const nachoLive = 'Nacho now announces in global chat when Satoshi\'s Favor goes live, every badge you earn shows in GGs chat, and GGs and global chat now appear in our Telegram group.';
    assert.ok(!notes.includes('Latest: Nacho now announces'));
    assert.ok(!notes.includes('Latest: The home page is simpler'));
    assert.ok(!notes.includes('Latest: Global chat messages'));
    assert.ok(!notes.includes('Latest: On a computer'));
    assert.ok(!notes.includes('Latest: A More tools button'));
    const deleted = 'You can delete your account from Settings → Account after confirming your username, and you can change the email on an email sign-in.';
    const topicLinks = 'Topic conversation links open the paragraph they started from, highlight it, and leave the thread ready to reply.';
    const faction = "Satoshi's Favor now explains that unclaimed points come from players without a faction, and shows them a button to pick one.";
    const favor = faction;
    const share = 'The share card says Let me teach you about Bitcoin, and the daily earn line and the sats stat both show 200.';
    const anchors = 'Topic conversation links open the paragraph they started from, highlight it, and leave the thread ready to reply.';
    const music = 'Timechain TV Music drops off-topic tracks, moves interviews and events onto the stations they belong on, and adds freedom and Bitcoin songs.';
    const repick = 'If your username was cleared, pick a new one from the prompt, and Satoshi\'s Favor shows your public name instead of Anonymous.';
    const flex = 'Flex XP syncs on tap again, and Say hi shows a green dot after you say hi.';
    const live = 'Nacho answers live Bitcoin questions with the number, the source, and the time, plus topic links and follow-up questions.';
    const google = 'Google sign-in stays on this page and works on Android with the app installed.';
    const guest = 'Google sign-in now works when you already have an account and were browsing as a guest.';
    const timer = 'The TCTV 0/10 minute timer now counts up live while you watch, and shows Done ✓ at 10.';
    const taper = 'Daily XP is full through 500, half through 900, then a quarter until 1,000. Each tier rounds down. Extra XP is not saved.';
    const latest = 'Timechain TV Watch Party: every minute you watch adds sats to a shared pot of sats. When it fills, viewers who watched 30+ minutes split it. Tap "Still watching?" when it pops up so your time counts.';
    assert.ok(!notes.includes('Latest: New players answer three quick questions'));
    assert.ok(!notes.includes('Latest: After you pick a mode'));
    assert.ok(!notes.includes('Latest: The daily wheel'));
    assert.ok(!notes.includes('Latest: Fixed leaderboards'));
    const streaksNote = 'Daily Streaks sits above Top Predictors, with the longest streaks and the ones still going.';
    const doubleXpNote = 'Double XP now applies to every way you earn XP.';
    const raidHp = 'The raid boss shows HP remaining, the same remaining over max HP as the raid screen.';
    const articleXp = 'Publishing an article awards 30 XP, once per article, up to 2 a day.';
    const inviteFix = 'Fixed: the Invite button and Invites tile on the homepage open your invite card again.';
    const examNote = 'Scholar and Protocol Expert exams keep the answer key on the server, and a passing certificate shows a real verification link.';
    const missingXp = 'Missing XP has been awarded to affected users.';
    assert.strictEqual((notes.match(/Latest:/g) || []).length, 0);
    assert.ok(!notes.includes('Latest: ' + streaksNote));
    assert.ok(notes.includes(doubleXpNote));
    assert.ok(!notes.includes('Latest: ' + doubleXpNote));
    assert.ok(!notes.includes('Latest: Nacho can summarize'));
    assert.ok(!notes.includes('Latest: ' + raidHp));
    assert.ok(!notes.includes('Latest: ' + inviteFix));
    assert.ok(!notes.includes('Latest: ' + articleXp));
    assert.ok(!notes.includes('Latest: ' + examNote));
    assert.ok(!notes.includes('Latest: ' + missingXp));
    assert.ok(!notes.includes('Latest: On a computer'));
    assert.ok(!notes.includes('Latest: A More tools button'));
    assert.ok(!notes.includes('Latest: ' + previousLatest));
    assert.ok(!notes.includes('Latest: Satoshi\'s Favor'));
    assert.ok(!notes.includes('Latest: Satoshi'));
    assert.ok(!notes.includes('Latest: ' + favorLive));
    const moreTools = 'A More tools button beside chat opens AI Tools, Metrics, and Leaderboard, and those three apps are in the desktop Explore Apps grid too.';
    assert.ok(!notes.includes('Latest: ' + moreTools));
    assert.ok(!notes.includes('Latest: On a computer, Browse topics opens a full-screen browser of every topic, grouped like the sidebar, with live title search and the same completed, locked, and new marks.'));
    assert.ok(!notes.includes('Latest: You can delete your account'));
    assert.ok(!notes.includes('Latest: Satoshi\'s Favor'));
    assert.ok(!notes.includes('Latest: Topic conversation links'));
    assert.ok(!notes.includes('Latest: Topic conversation'));
    assert.ok(!notes.includes('Latest: The share card'));
    assert.ok(!notes.includes('Latest: Key and cipher help'));
    assert.ok(!notes.includes('Latest: When you send a key'));
    assert.ok(!notes.includes('Latest: Timechain TV Music'));
    assert.ok(!notes.includes('Latest: If your username'));
    assert.ok(!notes.includes('Latest: If your username'));
    assert.ok(!notes.includes('Latest: Flex XP'));
    assert.ok(!notes.includes('Latest: Nacho answers from'));
    assert.ok(!notes.includes('Latest: Nacho answers live'));
    assert.ok(!notes.includes('Latest: Topic conversations'));
    assert.ok(!notes.includes('Latest: Topic pages include'));
    assert.ok(!notes.includes('Latest: On a phone'));
    assert.ok(!notes.includes('Latest: New badges'));
    assert.ok(!notes.includes('Latest: Google sign-in'));
    assert.ok(!notes.includes('Latest: The TCTV'));
    assert.ok(!notes.includes('Latest: Daily XP'));
});


test('an unrecognized video is not credited and does not start the clock', () => {
    const hit = watch.applyWatchHeartbeat(fresh({ originalOk: false, creditOk: false, lastCreditMs: null }), T0);
    assert.strictEqual(hit.reason, 'not-eligible');
    assert.strictEqual(hit.creditSeconds, 0);
    assert.strictEqual(hit.write, false);
    const life = watch.applyLifetimeCredit(fresh({ originalOk: false, creditOk: false, lastCreditMs: null }), T0);
    assert.strictEqual(life.reason, 'not-eligible');
    assert.strictEqual(life.credit, 0);
    assert.strictEqual(life.write, false);
});

test('YouTube credit is accepted when creditOk is set', () => {
    const hit = watch.applyWatchHeartbeat(fresh({ originalOk: false, creditOk: true, lastCreditMs: null }), T0);
    assert.strictEqual(hit.reason, 'clock');
    assert.strictEqual(hit.write, true);
    const later = watch.applyWatchHeartbeat(fresh({ originalOk: false, creditOk: true, lastCreditMs: T0, seconds: 0, day: hit.view.day }), T0 + 60000);
    assert.strictEqual(later.reason, 'credited');
    assert.strictEqual(later.creditSeconds, 60);
});

test('hidden, muted, paused, or sped-up playback is not credited', () => {
    const base = { lastCreditMs: T0 };
    assert.strictEqual(watch.applyWatchHeartbeat(fresh(Object.assign({}, base, { visible: false })), T0 + 60000).reason, 'hidden');
    assert.strictEqual(watch.applyWatchHeartbeat(fresh(Object.assign({}, base, { muted: true })), T0 + 60000).reason, 'muted');
    assert.strictEqual(watch.applyWatchHeartbeat(fresh(Object.assign({}, base, { paused: true })), T0 + 60000).reason, 'paused');
    assert.strictEqual(watch.applyWatchHeartbeat(fresh(Object.assign({}, base, { playbackRate: 1.5 })), T0 + 60000).reason, 'too-fast-rate');
    const ok = watch.applyWatchHeartbeat(fresh(base), T0 + 60000);
    assert.strictEqual(ok.reason, 'credited');
    assert.strictEqual(ok.creditSeconds, 60);
});

test('a disabled Originals library is not credited', () => {
    const hit = watch.applyWatchHeartbeat(fresh({ taskEnabled: false, lastCreditMs: T0 }), T0 + 60000);
    assert.strictEqual(hit.reason, 'disabled');
    assert.strictEqual(hit.write, false);
    assert.strictEqual(hit.creditSeconds, 0);
});

test('credit never exceeds wall-clock time', () => {
    const clock = step(fresh(), T0);
    const hit = step(clock.state, T0 + 20000);
    assert.strictEqual(hit.result.reason, 'too-fast');
    const later = step(clock.state, T0 + 70000);
    assert.strictEqual(later.result.reason, 'credited');
    assert.strictEqual(later.result.creditSeconds, 60);
    assert.ok(later.result.creditSeconds <= 70);
});

test('YouTube playback ticks the chip and sends a heartbeat', () => {
    const page = bootReady({
        now: T0,
        source: 'youtube',
        stream: null,
        videoId: 'dQw4w9WgXcQ',
        snap: { data: { day: '2026-10-22', seconds: 120, lastCreditMs: T0, awardedDay: '' } }
    });
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '2/10 min');
    page.setNow(T0 + 60000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '3/10 min');
    assert.ok(page.armed(60000) >= 1);
    page.run(60000);
    assert.ok(page.calls.length >= 1);
    assert.strictEqual(page.calls[0].payload.videoId, 'dQw4w9WgXcQ');
});

test('a YouTube player with no watch globals still sends a heartbeat', () => {
    const page = bootReady({
        now: T0,
        unsetWatchGlobals: true,
        stream: null,
        videoId: 'dQw4w9WgXcQ',
        snap: { data: { day: '2026-10-22', seconds: 120, lastCreditMs: T0, awardedDay: '' } }
    });
    assert.strictEqual(page.window._tctvCurrentVideoId, undefined);
    assert.strictEqual(page.window._tctvCurrentSource, undefined);
    page.setNow(T0 + 60000);
    page.run(1000);
    assert.ok(page.armed(60000) >= 1);
    page.run(60000);
    assert.ok(page.calls.length >= 1);
    assert.strictEqual(page.calls[0].name, 'tctvWatchHeartbeat');
    assert.strictEqual(page.calls[0].payload.videoId, 'dQw4w9WgXcQ');
    assert.strictEqual(page.calls[0].payload.visible, true);
    assert.strictEqual(page.calls[0].payload.muted, false);
    assert.strictEqual(page.calls[0].payload.paused, false);
    assert.strictEqual(page.calls[0].payload.playbackRate, 1);
});

test('the daily task stays visible when there are no Originals', () => {
    const page = bootReady({
        now: T0,
        taskEnabled: false,
        source: 'youtube',
        stream: null,
        videoId: 'dQw4w9WgXcQ',
        snap: { data: { day: '2026-10-22', seconds: 120, lastCreditMs: T0, awardedDay: '' } }
    });
    assert.ok(page.ids.tctvWatchBtn.hidden !== true && page.ids.tctvWatchBtn.getAttribute('hidden') !== '');
    page.setNow(T0 + 60000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '3/10 min');
    assert.ok(page.armed(60000) >= 1);
    page.run(60000);
    assert.ok(page.calls.length >= 1);
});

test('muted or hidden Originals playback does not tick the bar', () => {
    const page = bootReady({
        now: T0,
        muted: true,
        snap: { data: { day: '2026-10-22', seconds: 120, lastCreditMs: T0, awardedDay: '' } }
    });
    page.setNow(T0 + 60000);
    page.run(1000);
    assert.strictEqual(page.ids.tctvWatchSub.textContent, '2/10 min');
    assert.strictEqual(page.calls.length, 0);
    const hidden = bootReady({
        now: T0,
        visibility: 'hidden',
        snap: { data: { day: '2026-10-22', seconds: 120, lastCreditMs: T0, awardedDay: '' } }
    });
    hidden.setNow(T0 + 60000);
    hidden.run(1000);
    assert.strictEqual(hidden.ids.tctvWatchSub.textContent, '2/10 min');
    assert.strictEqual(hidden.calls.length, 0);
});


console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
