// Faction race balance: scaling underdog boost, join bonus, per-member average, race reset plan.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const b = require('../functions/src/factionBalance');
const root = path.join(__dirname, '..');
let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; }
}
const NOW = Date.UTC(2026, 10, 5);
// gap 1,698 -> multiplier 1 + 1698/2000 = 1.849
const live = { cyber_hornets: 7259, honey_badgers: 5561, members_cyber_hornets: 60, members_honey_badgers: 40 };

test('trailing faction by 1,000+ gets 1 + gap/2,000', () => {
    assert.strictEqual(b.underdogMultiplier(live, 'honey_badgers'), 1.849);
    const r = b.racePoints(1, 'honey_badgers', live, { faction: 'honey_badgers' }, NOW);
    assert.strictEqual(r.points, 1.85); assert.ok(r.underdog);
    assert.strictEqual(b.racePoints(10, 'honey_badgers', live, {}, NOW).points, 18.49);
});
test('leader gets no boost', () => {
    assert.strictEqual(b.racePoints(1, 'cyber_hornets', live, { faction: 'cyber_hornets' }, NOW).points, 1);
    assert.strictEqual(b.underdogMultiplier(live, 'cyber_hornets'), 1);
});
test('boost still applies when the gap is under 1,000, and eases off when close', () => {
    const close = { cyber_hornets: 7000, honey_badgers: 6001 }; // gap 999
    assert.strictEqual(b.underdogMultiplier(close, 'honey_badgers'), 1.4995);
    assert.strictEqual(b.racePoints(1, 'honey_badgers', close, {}, NOW).points, 1.5);
    const nearly = { cyber_hornets: 2, honey_badgers: 1 }; // gap 1
    assert.strictEqual(b.underdogMultiplier(nearly, 'honey_badgers'), 1.0005);
    assert.strictEqual(b.underdogMultiplier({ cyber_hornets: 5, honey_badgers: 5 }, 'honey_badgers'), 1);
});
test('gap of exactly 1,000 is 1.5x', () => {
    const edge = { cyber_hornets: 2000, honey_badgers: 1000 };
    assert.strictEqual(b.underdogMultiplier(edge, 'honey_badgers'), 1.5);
    assert.strictEqual(b.racePoints(10, 'honey_badgers', edge, {}, NOW).points, 15);
});
test('gap of 2,000 is 2x, 3,000 is 2.5x, 4,000+ is capped at MAX_UNDERDOG_MULT', () => {
    const g = (gap) => ({ cyber_hornets: gap, honey_badgers: 0 });
    assert.strictEqual(b.MAX_UNDERDOG_MULT, 3);
    assert.strictEqual(b.underdogMultiplier(g(2000), 'honey_badgers'), 2);
    assert.strictEqual(b.underdogMultiplier(g(3000), 'honey_badgers'), 2.5);
    assert.strictEqual(b.underdogMultiplier(g(4000), 'honey_badgers'), 3);
    assert.strictEqual(b.underdogMultiplier(g(8000), 'honey_badgers'), 3);
    assert.strictEqual(b.racePoints(10, 'honey_badgers', g(8000), {}, NOW).points, 30);
});
test('the cap constant is the only lever: 2, 2.5 and 3 all clamp a large gap', () => {
    const far = { cyber_hornets: 8000, honey_badgers: 0 }; // uncapped would be 5x
    assert.strictEqual(b.underdogMultiplier(far, 'honey_badgers', 2), 2);
    assert.strictEqual(b.underdogMultiplier(far, 'honey_badgers', 2.5), 2.5);
    assert.strictEqual(b.underdogMultiplier(far, 'honey_badgers', 3), 3);
    assert.strictEqual(b.underdogMultiplier(far, 'honey_badgers'), b.MAX_UNDERDOG_MULT);
});
test('join bonus stacks only inside its window and for the same faction', () => {
    const u = { faction: 'honey_badgers', factionBonusUntil: NOW + 1000 };
    // 1.849 * 1.25 = 2.31125 -> 2.31
    assert.strictEqual(b.racePoints(1, 'honey_badgers', live, u, NOW).points, 2.31);
    assert.strictEqual(b.racePoints(1, 'honey_badgers', live, u, NOW + 2000).points, 1.85);
    assert.strictEqual(b.racePoints(1, 'cyber_hornets', live, u, NOW).points, 1);
});
test('join bonus still applies on top of the 3x cap', () => {
    const u = { faction: 'honey_badgers', factionBonusUntil: NOW + 1000 };
    const far = { cyber_hornets: 8000, honey_badgers: 0 };
    assert.strictEqual(b.racePoints(10, 'honey_badgers', far, u, NOW).points, 37.5);
});
test('no faction earns base points only', () => {
    assert.strictEqual(b.racePoints(3, null, live, {}, NOW).points, 3);
});
test('bad base is zero', () => {
    assert.strictEqual(b.racePoints(-5, 'honey_badgers', live, {}, NOW).points, 0);
    assert.strictEqual(b.racePoints('x', 'honey_badgers', live, {}, NOW).points, 0);
});
test('smaller faction uses members, then score', () => {
    assert.strictEqual(b.smallerFaction(live), 'honey_badgers');
    assert.strictEqual(b.smallerFaction({ cyber_hornets: 5, honey_badgers: 9 }), 'cyber_hornets');
    assert.strictEqual(b.smallerFaction({}), null);
});
test('per-member average', () => {
    assert.strictEqual(b.perMember(live, 'cyber_hornets'), 121);
    assert.strictEqual(b.perMember(live, 'honey_badgers'), 139);
    assert.strictEqual(b.perMember({}, 'honey_badgers'), 0);
});
test('rules block client writes to join time and bonus window', () => {
    const rules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
    assert.ok(rules.includes("'factionJoinedAt', 'factionBonusUntil'"));
    assert.ok(/match \/satoshiFavor\/factionTotals \{\s*allow read: if true;\s*allow write: if false;/.test(rules));
});
test('every server Favor write uses race points', () => {
    ['satoshiFavor.js', 'awardBadge.js', 'collectionBonus.js'].forEach((f) => {
        const src = fs.readFileSync(path.join(root, 'functions/src', f), 'utf8');
        assert.ok(src.includes('racePoints('), f);
    });
});
test('public totals include the scaling multiplier and no member counts', () => {
    const pub = b.publicFactionTotals(live);
    assert.strictEqual(pub.underdog, 'honey_badgers');
    assert.strictEqual(pub.underdogMult, 1.849);
    assert.strictEqual(pub.cyber_hornets, 7259);
    assert.strictEqual(pub.honey_badgers, 5561);
    assert.ok(!('members_cyber_hornets' in pub));
    assert.ok(!('members_honey_badgers' in pub));
    const close = b.publicFactionTotals({ cyber_hornets: 10, honey_badgers: 9 });
    assert.strictEqual(close.underdog, 'honey_badgers');
    assert.strictEqual(close.underdogMult, 1.0005);
    const tied = b.publicFactionTotals({ cyber_hornets: 10, honey_badgers: 10 });
    assert.strictEqual(tied.underdog, null);
    assert.strictEqual(tied.underdogMult, 1);
});
// Loser head start: 1.1x on the first 1,000 base points of the NEXT race.
const hs = (extra) => Object.assign({ raceId: 'race2', cyber_hornets: 0, honey_badgers: 0,
    headStart: { faction: 'honey_badgers', afterRaceId: 'race1', mult: 1.1, points: 1000 } }, extra || {});
test('head start: 1.1x for the loser in the next race', () => {
    const r = b.racePoints(10, 'honey_badgers', hs(), {}, NOW);
    assert.strictEqual(r.points, 11); assert.ok(r.headStart);
    assert.strictEqual(r.headStartField, 'headStartUsed_race2'); assert.strictEqual(r.headStartBase, 10);
});
test('head start: not for the winner, not during the race that set it', () => {
    assert.strictEqual(b.racePoints(10, 'cyber_hornets', hs(), {}, NOW).points, 10);
    assert.strictEqual(b.racePoints(10, 'honey_badgers', hs({ raceId: 'race1' }), {}, NOW).points, 10);
});
test('head start: ends after the first 1,000 base points (partial slice)', () => {
    assert.strictEqual(b.racePoints(10, 'honey_badgers', hs({ headStartUsed_race2: 995 }), {}, NOW).points, 10.5);
    assert.strictEqual(b.racePoints(10, 'honey_badgers', hs({ headStartUsed_race2: 1000 }), {}, NOW).points, 10);
});
test('head start + underdog: max of the two, never multiplied', () => {
    // gap 1,500 -> 1.75x, which is higher than 1.1x
    const r = b.racePoints(10, 'honey_badgers', hs({ cyber_hornets: 1500 }), {}, NOW);
    assert.strictEqual(r.points, 17.5);
});
test('head start + join bonus: join bonus still applies on top', () => {
    const u = { faction: 'honey_badgers', factionBonusUntil: NOW + 1000 };
    assert.strictEqual(b.racePoints(10, 'honey_badgers', hs(), u, NOW).points, 13.75);
});
test('planRaceReset starts the next race only after a decision', () => {
    const decided = {
        raceId: 'race1', cyber_hornets: 8000, honey_badgers: 5000, unaffiliated: 2346,
        headStart: { faction: 'honey_badgers', afterRaceId: 'race1', mult: 1.1, points: 1000 },
    };
    const plan = b.planRaceReset(decided);
    assert.strictEqual(plan.ok, true);
    assert.strictEqual(plan.nearTarget, false);
    assert.strictEqual(plan.currentRaceId, 'race1');
    assert.strictEqual(plan.nextRaceId, 'race2');
    assert.strictEqual(plan.headStartFaction, 'honey_badgers');
    assert.strictEqual(plan.previousTotals.cyber_hornets, 8000);
    assert.strictEqual(plan.previousTotals.honey_badgers, 5000);
    assert.strictEqual(plan.previousTotals.unaffiliated, 2346);
    assert.deepStrictEqual(plan.write, { raceId: 'race2', cyber_hornets: 0, honey_badgers: 0, headStartUsed_race2: 0 });
    const next = Object.assign({}, decided, plan.write);
    assert.strictEqual(b.racePoints(10, 'honey_badgers', next, {}, NOW).points, 11);
    assert.strictEqual(b.planRaceReset({ raceId: 'race1', cyber_hornets: 100, honey_badgers: 50 }).ok, false);
    assert.strictEqual(b.planRaceReset(next).ok, false);
    assert.strictEqual(b.nextRaceId({ raceId: 'race12' }), 'race13');
});
test('planRaceReset refuses a near-finish race unless force is passed', () => {
    const near = {
        raceId: 'race1', cyber_hornets: 10000, honey_badgers: 6352.2, unaffiliated: 2346,
        headStart: { faction: 'honey_badgers', afterRaceId: 'race1', mult: 1.1, points: 1000 },
    };
    const refused = b.planRaceReset(near);
    assert.strictEqual(refused.ok, false);
    assert.strictEqual(refused.nearTarget, true);
    assert.ok(/10%/.test(refused.reason));
    const forced = b.planRaceReset(near, { force: true });
    assert.strictEqual(forced.ok, true);
    assert.strictEqual(forced.nearTarget, true);
    assert.deepStrictEqual(forced.write, { raceId: 'race2', cyber_hornets: 0, honey_badgers: 0, headStartUsed_race2: 0 });
    const next = Object.assign({}, near, forced.write);
    assert.strictEqual(b.racePoints(10, 'honey_badgers', next, {}, NOW).points, 11);
    const line = {
        raceId: 'race1', cyber_hornets: 9000, honey_badgers: 100,
        headStart: { faction: 'honey_badgers', afterRaceId: 'race1' },
    };
    assert.strictEqual(b.planRaceReset(line).ok, false);
    assert.strictEqual(b.planRaceReset(Object.assign({}, line, { cyber_hornets: 8999 })).ok, true);
    // force does not bypass an undecided race
    assert.strictEqual(b.planRaceReset({ raceId: 'race1', cyber_hornets: 10000 }, { force: true }).ok, false);
});
test('reset script is dry-run first and refuses the live project', () => {
    const src = fs.readFileSync(path.join(root, 'functions/scripts/reset_faction_race.js'), 'utf8');
    assert.ok(src.includes("process.argv.includes('--apply')"));
    assert.ok(src.includes("process.argv.includes('--force')"));
    assert.ok(src.includes("bitcoin-education-archive"));
    assert.ok(src.includes('Refusing --apply on the live project'));
    assert.ok(src.includes('within 10%'));
    assert.ok(src.indexOf("if (!APPLY)") < src.indexOf("doc('factionTotals').set") || src.indexOf('if (!APPLY)') < src.indexOf('.set(plan.write') || src.indexOf('if (!APPLY)') < src.indexOf("doc('factionTotals')"));
    assert.ok(src.includes('planRaceReset'));
    assert.ok(src.includes('force: FORCE'));
    assert.ok(!/members_/.test(src));
    assert.ok(!/\buid\b/.test(src));
    assert.ok(src.includes("require.main === module"));
});
test('scoreboard copy describes the scaling boost and keeps the formula in sync', () => {
    const quests = fs.readFileSync(path.join(root, 'quests.js'), 'utf8');
    assert.ok(quests.includes('gap / 2000'));
    assert.ok(quests.includes('MAX_UNDERDOG_MULT'));
    assert.ok(quests.includes('var MAX_UNDERDOG_MULT = 3'));
    assert.ok(quests.includes('Underdog boost'));
    assert.ok(!quests.includes('Underdog boost 1.2'));
    assert.ok(quests.includes('while a faction trails, its new points count more (1 + the gap / 2,000, up to 3×)'));
    assert.ok(!quests.includes('trails by 1,000 or more'));
    assert.ok(!quests.includes('members_'));
});
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
