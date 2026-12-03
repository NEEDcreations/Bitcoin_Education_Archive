// A Flex completion makes one action award, plus at most one first-time
// milestone badge award (flex_<id>_1). It never repeats for the same action
// on the same day, and the Checkmate bump does not add a second award.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'quests.js'), 'utf8');

function fn(name) {
    const start = src.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name + ' exists');
    let i = src.indexOf('{', start), depth = 0;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') { depth--; if (depth === 0) { i++; break; } }
    }
    return src.slice(start, i);
}

function sandbox() {
    const store = {};
    const calls = [];
    const sb = {
        console,
        localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } },
        earnedBadges: new Set(),
        showBadgeToast: function () {},
        document: { getElementById: () => null },
        window: {},
        calls,
        awardPoints: function (pts, label, a, b, c, badgeId, extra) {
            calls.push({ pts, label, badgeId: badgeId || null, action: extra && extra.flexActionId || null });
            return Promise.resolve({ data: { success: true, flexCount: 1 } });
        },
        FLEX_ACTIONS: [
            { id: 'dca', name: 'DCA Bitcoin', emoji: 'x', pts: 5 },
            { id: 'lightning', name: 'Spend via Lightning', emoji: 'y', pts: 5 }
        ],
        FLEX_BADGE_MILESTONES: [1, 5, 50, 500]
    };
    vm.createContext(sb);
    vm.runInContext(
        'var _flexState = {};' +
        'function _flexTodayKey(){ return "2026-12-03"; }' +
        'function _flexGetState(){ return _flexState; }' +
        'function _flexSaveState(s){ _flexState = s; }' +
        'function _flexDoneToday(id){ return !!(_flexState[id] && _flexState[id].lastDate === _flexTodayKey()); }' +
        fn('_flexCheckBadges') + fn('_flexMarkDone'),
        sb
    );
    return sb;
}

let passed = 0, failed = 0;
async function test(name, f) {
    try { await f(); console.log('✅ ' + name); passed++; } catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; }
}

(async function () {
    await test('first completion: one action award and one first-time badge award', async () => {
        const sb = sandbox();
        sb.window.applyBadgeAwardResult = function () {};
        vm.runInContext('_flexMarkDone("dca", null, {})', sb);
        await new Promise(r => setTimeout(r, 5));
        const actionCalls = sb.calls.filter(c => c.action === 'dca');
        const badgeCalls = sb.calls.filter(c => c.badgeId);
        assert.strictEqual(actionCalls.length, 1);
        assert.strictEqual(actionCalls[0].pts, 5);
        assert.deepStrictEqual(badgeCalls.map(c => c.badgeId), ['flex_dca_1']);
        assert.strictEqual(badgeCalls[0].pts, 2);
    });

    await test('same action again the same day awards nothing', async () => {
        const sb = sandbox();
        vm.runInContext('_flexMarkDone("dca", null, {}); _flexMarkDone("dca", null, {});', sb);
        await new Promise(r => setTimeout(r, 5));
        assert.strictEqual(sb.calls.length, 2, 'one action award plus one badge award, not more');
    });

    await test('chess claim passes the move once and the Checkmate refresh adds no second award', async () => {
        const sb = sandbox();
        let applied = 0;
        sb.window.applyBadgeAwardResult = function () { applied++; };
        sb.window.refreshOpenBadgeTiers = function () {};
        vm.runInContext('_flexMarkDone("lightning", null, { chessMove: { puzzleId: "p1", from: "a1", to: "a8", promo: "" } })', sb);
        await new Promise(r => setTimeout(r, 5));
        const actionCalls = sb.calls.filter(c => c.action === 'lightning');
        assert.strictEqual(actionCalls.length, 1);
        assert.strictEqual(applied, 1);
        assert.strictEqual(sb.calls.filter(c => !c.badgeId).length, 1, 'only one non-badge award');
    });

    console.log('\nflex single award: ' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
