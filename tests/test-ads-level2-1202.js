#!/usr/bin/env node
'use strict';
// Weekly ad level 2 (feat/ad-level-up-1202): one full-screen break after a
// finished quest. Every exemption that holds for level 1 must hold here.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const store = {};
let breaks = [];

function loadAds(opts) {
    opts = opts || {};
    breaks = [];
    Object.keys(store).forEach(function (k) { delete store[k]; });
    const sandbox = {
        console, Date, Math, Intl, Uint8Array, Number, String, Boolean, Array, Object, JSON, Promise, isFinite,
        setTimeout: undefined,
        module: { exports: {} }, exports: {},
        BQ_ADS_NO_BOOT: true,
        BQ_ADS_LEVEL: opts.level,
        localStorage: {
            getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
            setItem: function (k, v) { store[k] = String(v); },
            removeItem: function (k) { delete store[k]; }
        },
        firebase: undefined,
        document: undefined,
        window: undefined
    };
    sandbox.adBreak = function (o) { breaks.push(o); };
    sandbox.global = sandbox;
    sandbox.root = sandbox;
    sandbox.window = sandbox;
    if (opts.questSubmitted !== undefined) sandbox._questSubmitted = opts.questSubmitted;
    vm.runInNewContext(fs.readFileSync(path.join(root, 'ads.js'), 'utf8'), sandbox, { filename: 'ads.js' });
    return sandbox.module.exports || sandbox.bqAds;
}

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++; }
}

function uidWhere(ads, holdout, prefix) {
    for (let i = 0; i < 2000; i++) {
        if (ads.inHoldout(prefix + i) === holdout) return prefix + i;
    }
    throw new Error('no uid');
}

const T0 = Date.parse('2026-12-08T12:00:00-05:00');
const MIN = 60 * 1000;

function adult(ads) { return { uid: uidWhere(ads, false, 'lvl2-'), over18: true }; }
function input(user, extra) { return Object.assign({ user: user, country: 'US', now: T0 }, extra || {}); }
// Finish n quests and return the decision on the nth.
function finishQuests(ads, user, n, startAt, extra) {
    let res = null;
    for (let i = 1; i <= n; i++) {
        const now = startAt + i * 10 * MIN;
        const note = ads.noteQuestFinished({ now: now, submitted: true });
        assert.strictEqual(note.counted, true);
        res = ads.afterQuestDecision(input(user, Object.assign({ now: now }, extra || {})));
        if (i < n) ads.onQuestClosed({ now: now, immediate: true, user: user, country: 'US' });
        else return res;
    }
    return res;
}

test('level is 2 and cannot be raised from the page, only lowered', function () {
    assert.strictEqual(loadAds().adsLevel(), 2);
    assert.strictEqual(loadAds({ level: 9 }).adsLevel(), 2);
    assert.strictEqual(loadAds({ level: 1 }).adsLevel(), 1);
    assert.strictEqual(loadAds({ level: 0 }).adsLevel(), 0);
});

test('level 1 (page lowers the level) never shows the after-quest break', function () {
    const ads = loadAds({ level: 1 });
    const u = adult(ads);
    assert.strictEqual(ads.isBreakSurface('after-quest'), false);
    assert.strictEqual(ads.decide(input(u, { surface: 'after-quest' })).show, false);
    ads.noteQuestFinished({ now: T0, submitted: true });
    assert.strictEqual(ads.afterQuestDecision(input(u)).reason, 'level');
    assert.strictEqual(ads.runAfterQuestBreak(input(u)).show, false);
    assert.strictEqual(breaks.length, 0);
});

test('level 1 surfaces are unchanged: Home, Learn quests, Proof of Play, arcade only', function () {
    const ads = loadAds();
    const u = adult(ads);
    ['home', 'learning-quests', 'proof-of-play', 'arcade'].forEach(function (s) {
        assert.strictEqual(ads.isAllowedSurface(s), true, s);
        assert.strictEqual(ads.decide(input(u, { surface: s, path: s === 'home' ? '/' : undefined })).show, true, s);
    });
    ['leaderboard', 'daily-wheel', 'satoshis-favor', 'timechain-tv', 'marketplace'].forEach(function (s) {
        assert.strictEqual(ads.isAllowedSurface(s), false, s);
        assert.strictEqual(ads.decide(input(u, { surface: s })).show, false, s);
    });
    // after-quest is a break surface, not a slot surface.
    assert.strictEqual(ads.isAllowedSurface('after-quest'), false);
    assert.strictEqual(ads.isBreakSurface('after-quest'), true);
    // The leaderboard / wheel / hashing breaks (levels 3-5) are not built.
    ['before-leaderboard', 'before-daily-wheel', 'before-hashing'].forEach(function (s) {
        assert.strictEqual(ads.isBreakSurface(s), false, s);
    });
});

test('an eligible adult gets the break on every third finished quest, not before', function () {
    assert.strictEqual(loadAds().AFTER_QUEST_EVERY, 3);
    [1, 2].forEach(function (n) {
        const ads = loadAds();
        const u = adult(ads);
        assert.strictEqual(finishQuests(ads, u, n, T0).reason, 'cadence', 'quest ' + n);
    });
    const ads3 = loadAds();
    const u3 = adult(ads3);
    const r3 = finishQuests(ads3, u3, 3, T0);
    assert.strictEqual(r3.show, true);
    assert.strictEqual(r3.experimentGroup, 'ads');
});

test('running the break calls Google adBreak once with name after-quest, and counts it', function () {
    const ads = loadAds();
    const u = adult(ads);
    const r = finishQuests(ads, u, 3, T0);
    assert.strictEqual(r.show, true);
    const run = ads.runAfterQuestBreak(input(u, { now: T0 + 30 * MIN }));
    assert.strictEqual(run.show, true);
    assert.strictEqual(run.started, true);
    assert.strictEqual(breaks.length, 1);
    assert.strictEqual(breaks[0].name, 'after-quest');
    assert.strictEqual(breaks[0].type, 'next');
    assert.strictEqual(JSON.parse(store['bq_ads_after_quest']).shown, 1);
});

test('minimum gap, daily cap of 3, and the ET-day reset hold', function () {
    const ads = loadAds();
    const u = adult(ads);
    store['bq_ads_after_quest'] = JSON.stringify({ day: '2026-12-08', n: 9, shown: 3, last: T0 - 60 * MIN });
    assert.strictEqual(ads.afterQuestDecision(input(u)).reason, 'daily-cap');
    store['bq_ads_after_quest'] = JSON.stringify({ day: '2026-12-08', n: 6, shown: 1, last: T0 - 2 * MIN });
    assert.strictEqual(ads.afterQuestDecision(input(u)).reason, 'gap');
    store['bq_ads_after_quest'] = JSON.stringify({ day: '2026-12-08', n: 6, shown: 1, last: T0 - 6 * MIN });
    assert.strictEqual(ads.afterQuestDecision(input(u)).show, true);
    store['bq_ads_after_quest'] = JSON.stringify({ day: '2026-12-08', n: 4, shown: 1, last: T0 - 60 * MIN });
    assert.strictEqual(ads.afterQuestDecision(input(u)).reason, 'cadence');
    // A new ET day starts the counters over.
    store['bq_ads_after_quest'] = JSON.stringify({ day: '2026-12-07', n: 9, shown: 3, last: T0 - 60 * MIN });
    assert.strictEqual(ads.afterQuestDecision(input(u)).reason, 'cadence');
    // Real flow: 3 quests -> one break; quests 4-5 -> none.
    const flow = loadAds();
    const fu = adult(flow);
    let shown = 0;
    for (let i = 1; i <= 5; i++) {
        const now = T0 + i * 10 * MIN;
        flow.noteQuestFinished({ now: now, submitted: true });
        const r = flow.onQuestClosed({ now: now + 1, immediate: true, user: fu, country: 'US' });
        if (r && r.started) shown++;
    }
    assert.strictEqual(shown, 1);
    assert.strictEqual(breaks.length, 1);
});

function assertNoBreak(label, mk) {
    test('no after-quest break: ' + label, function () {
        const ads = loadAds();
        const u = mk(ads);
        // Even on the 3rd quest, with cadence satisfied.
        store['bq_ads_after_quest'] = JSON.stringify({ day: '2026-12-08', n: 3, shown: 0, last: 0 });
        const extra = (u && u.__extra) || {};
        if (u) delete u.__extra;
        const res = ads.runAfterQuestBreak(input(u, extra));
        assert.strictEqual(res.show, false, JSON.stringify(res.reason));
        assert.strictEqual(breaks.length, 0);
        assert.strictEqual(JSON.parse(store['bq_ads_after_quest']).shown, 0);
        return res;
    });
}

assertNoBreak('Premium (No Ads) account', function (ads) { const u = adult(ads); u.premium = { active: true, plan: 'monthly' }; return u; });
assertNoBreak('Premium lifetime / Founders', function (ads) { const u = adult(ads); u.premium = { active: true, plan: 'founders_lifetime' }; return u; });
assertNoBreak('Kids account', function (ads) { const u = adult(ads); u.kids = true; return u; });
assertNoBreak('Kids band', function (ads) { const u = adult(ads); u.ageBand = 'under13'; return u; });
assertNoBreak('Classroom account', function (ads) { const u = adult(ads); u.classroom = true; return u; });
assertNoBreak('Family/Classroom plan', function (ads) { const u = adult(ads); u.premium = { active: true, plan: 'family_monthly' }; return u; });
assertNoBreak('guest (anonymous)', function () { return { uid: 'anon-guest', isAnonymous: true, over18: true }; });
assertNoBreak('signed-out', function () { return null; });
assertNoBreak('signed in with no known adult age', function (ads) { return { uid: uidWhere(ads, false, 'noage-') }; });
assertNoBreak('under 18', function (ads) { return { uid: uidWhere(ads, false, 'u18-'), over18: true, ageUnder18: true }; });
assertNoBreak('age confirm blocked', function (ads) { return { uid: uidWhere(ads, false, 'blk-'), over18: true, ageConfirmBlocked: true }; });
assertNoBreak('20% ad-free holdout', function (ads) { return { uid: uidWhere(ads, true, 'hold-'), over18: true }; });
assertNoBreak('EEA / UK / unknown country', function (ads) { const u = adult(ads); u.__extra = { country: 'DE' }; return u; });
assertNoBreak('unknown country', function (ads) { const u = adult(ads); u.__extra = { country: '' }; return u; });
assertNoBreak('Timechain TV (surface)', function (ads) { const u = adult(ads); u.__extra = { surface: 'timechain-tv' }; return u; });
assertNoBreak('Timechain TV (tctvActive)', function (ads) { const u = adult(ads); u.__extra = { tctvActive: true }; return u; });
assertNoBreak('Timechain TV (path)', function (ads) { const u = adult(ads); u.__extra = { path: '/timechain-tv' }; return u; });
assertNoBreak('kids surface', function (ads) { const u = adult(ads); u.__extra = { surface: 'kids-family' }; return u; });
assertNoBreak('claim / wallet surface', function (ads) { const u = adult(ads); u.__extra = { surface: 'claim' }; return u; });

test('opted-out (GPC) adults get a non-personalized break, never a personalized one', function () {
    const ads = loadAds();
    const u = adult(ads);
    store['bq_ads_after_quest'] = JSON.stringify({ day: '2026-12-08', n: 3, shown: 0, last: 0 });
    const res = ads.runAfterQuestBreak(input(u, { gpc: true }));
    assert.strictEqual(res.show, true);
    assert.strictEqual(res.npa, true);
    assert.strictEqual(breaks.length, 1);
});

test('Premium never sees any level-1 ad either (Home, Learn, arcade)', function () {
    const ads = loadAds();
    const u = adult(ads);
    u.premium = { active: true, plan: 'monthly' };
    ['home', 'learning-quests', 'proof-of-play', 'arcade', 'after-quest'].forEach(function (s) {
        const d = ads.decide(input(u, { surface: s }));
        assert.strictEqual(d.show, false, s);
        assert.strictEqual(d.reason, 'premium', s);
    });
});

test('a double submit or an empty quest does not count; one close schedules one break', function () {
    const ads = loadAds();
    assert.strictEqual(ads.noteQuestFinished({ now: T0, submitted: false }).counted, false);
    assert.strictEqual(ads.noteQuestFinished({ now: T0, submitted: true }).counted, true);
    assert.strictEqual(ads.noteQuestFinished({ now: T0 + 1000, submitted: true }).counted, false);
    assert.strictEqual(JSON.parse(store['bq_ads_after_quest']).n, 1);
    const u = adult(ads);
    assert.strictEqual(ads.onQuestClosed({ now: T0 + 2000, immediate: true, user: u, country: 'US' }).reason, 'cadence');
    // Closing again with nothing pending does nothing.
    assert.strictEqual(ads.onQuestClosed({ now: T0 + 3000, immediate: true, user: u, country: 'US' }), null);
});

test('ads.js hooks submitQuest and closeQuest only, and never touches Timechain TV code', function () {
    const src = fs.readFileSync(path.join(root, 'ads.js'), 'utf8');
    assert.ok(src.includes("hookFn(window, 'submitQuest'"));
    assert.ok(src.includes("hookFn(window, 'closeQuest'"));
    assert.ok(src.includes("hookFn(window, 'renderTimechainTV', function () { hideAllSlots(); })"));
    const tv = fs.readFileSync(path.join(root, 'timechain-tv.js'), 'utf8');
    assert.ok(!/adBreak|adsbygoogle|bqAds\./.test(tv.replace(/bqAds\.hideAllSlots/g, '')));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
