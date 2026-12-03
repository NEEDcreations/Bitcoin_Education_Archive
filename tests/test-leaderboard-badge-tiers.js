// Leaderboard / profile badge section: one card per 5-tier family, collection
// order, and a shared 5-tier tooltip for badges and player titles.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); console.log('✅ ' + name); passed++; } catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; } }

function loadHelpers(withData) {
    const src = read('badges.js');
    const a = src.indexOf('var BADGE_TIER_NAMES');
    const b = src.indexOf('window.showBadgeTiers = function');
    assert.ok(a !== -1 && b > a, 'tier helper bounds');
    const windowObj = {};
    if (withData) {
        vm.runInNewContext(read('badge-tiers.data.js'), { window: windowObj });
    }
    const ctx = { window: windowObj, BADGE_TIER_DATA: windowObj.BADGE_TIER_DATA };
    vm.runInNewContext(src.slice(a, b), ctx);
    return ctx;
}

test('build.sh bundles badge-tiers.data.js before badges.js', () => {
    const b = read('build.sh');
    const data = b.indexOf('badge-tiers.data.js');
    const badges = b.indexOf('badges.js');
    assert.ok(data !== -1 && data < badges);
});

test('leaderboard Your Badges section still renders getBadgeHTML', () => {
    const r = read('ranking.js');
    assert.ok(r.includes("html += '<div class=\"lb-levels\"><h4>Your Badges</h4>' + getBadgeHTML()"));
});

test('without the catalog, live families still fold to one card each', () => {
    const ctx = loadHelpers(false);
    const categories = {
        '📺 Prime Time': [
            { id: 'tctv_watch_t1', name: 'Watcher Bronze' },
            { id: 'tctv_watch_t3', name: 'Watcher Gold' },
            { id: 'other_one_off', name: 'One off' }
        ],
        '🏰 Citadel Spark': [
            { id: 'spark_citizen_t1', name: 'Spark Bronze' }
        ]
    };
    ctx.window._foldBadgesToTierFamilies(categories, new Set(['tctv_watch_t3']), { tctvLifetimeSeconds: 300 * 60 }, {});
    const prime = categories['📺 Prime Time'];
    const families = prime.filter((b) => b._tierFamily);
    const rest = prime.filter((b) => !b._tierFamily);
    assert.strictEqual(families.length, 1);
    assert.strictEqual(families[0]._tierFamily, 'tctv_watch');
    assert.strictEqual(families[0]._tierHighest, 3);
    assert.strictEqual(rest.length, 1);
    assert.strictEqual(rest[0].id, 'other_one_off');
    assert.strictEqual(categories['🏰 Citadel Spark'][0]._tierFamily, 'spark_citizen');
    assert.strictEqual(categories['🏰 Citadel Spark'][0]._tierHighest, 0);
});

test('with the catalog, families sort in existing collection order', () => {
    const ctx = loadHelpers(true);
    ctx.window.BADGE_COLLECTION_DEFS = [
        { id: 'col_z_last', name: 'Streak Set', badgeIds: ['streak_7'] },
        { id: 'col_a_first', name: 'Alpha Set', badgeIds: ['chat_100'] },
        { id: 'col_proof_of_everything', name: 'Proof of Everything', badgeIds: ['explorer_all'] }
    ];
    // Provide the sorter used in badges.js (not included in the helper slice).
    ctx._sortBadgeCollections = function(list) {
        return (list || []).slice().sort(function(a, b) {
            var ap = a.id === 'col_proof_of_everything';
            var bp = b.id === 'col_proof_of_everything';
            if (ap !== bp) return ap ? 1 : -1;
            var an = String(a.name || '').toLowerCase();
            var bn = String(b.name || '').toLowerCase();
            return an < bn ? -1 : an > bn ? 1 : 0;
        });
    };
    const chatFam = ctx.window._badgeTierFamilyOf('chat_100');
    const streakFam = ctx.window._badgeTierFamilyOf('streak_7');
    const explorerFam = ctx.window._badgeTierFamilyOf('explorer_all');
    assert.ok(chatFam && streakFam && explorerFam);
    const categories = { Mixed: [
        { id: 'streak_7', name: 'Trail' },
        { id: 'explorer_all', name: 'Explorer' },
        { id: 'chat_100', name: 'Chat' }
    ] };
    ctx.window._foldBadgesToTierFamilies(categories, new Set(), null, {});
    const ids = categories.Mixed.filter((b) => b._tierFamily).map((b) => b._tierFamily);
    assert.strictEqual(JSON.stringify(ids.slice(0, 3)), JSON.stringify([chatFam, streakFam, explorerFam]));
});

test('family card shows current tier name and next-tier progress', () => {
    const ctx = loadHelpers(false);
    const badge = ctx.window._badgeFamilyEntry('tctv_watch', new Set(['tctv_watch_t2']), { tctvLifetimeSeconds: 400 * 60 });
    const html = ctx.window._badgeFamilyCardHtml(badge, '📺 Prime Time');
    assert.ok(html.indexOf('data-tier-family="tctv_watch"') !== -1);
    assert.ok(html.indexOf('Silver') !== -1 && html.indexOf('2/5') !== -1, html);
    assert.ok(/to Gold/.test(html), html);
    assert.ok(html.indexOf('data-badge-id="tctv_watch_t2"') === -1);
});

test('shared tooltip lists all five tiers, the requirement, and the earned tier', () => {
    const ctx = loadHelpers(true);
    const html = ctx.window._badgeTierTooltipHtml('tctv_watch', {
        earnedSet: new Set(['tctv_watch_t3']),
        user: { tctvLifetimeSeconds: 6000 * 60 }
    });
    ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'].forEach((name) => {
        assert.ok(html.indexOf(name) !== -1, name + ' missing');
    });
    assert.ok(html.indexOf('Your tier: Gold (3/5)') !== -1, html);
    assert.ok(html.indexOf('You have this') !== -1);
    assert.ok(html.indexOf('data-family="tctv_watch"') !== -1);
    assert.ok(html.indexOf('max-width:min(336px, calc(100vw - 24px))') !== -1, 'must fit a 360px screen');
    assert.ok(html.indexOf('10 min') !== -1 || html.indexOf('10 mins') !== -1 || /10 .*(min)/.test(html));
});

test('tooltip escaping: family how-to text is escaped', () => {
    const ctx = loadHelpers(false);
    ctx.BADGE_TIER_FAMILIES.tctv_watch.how = 'Watch <img src=x onerror=alert(1)>';
    const html = ctx.window._badgeTierTooltipHtml('tctv_watch', { earnedSet: new Set(), user: null });
    assert.ok(html.indexOf('Watch &lt;img src=x onerror=alert(1)&gt;') !== -1, html);
    assert.ok(html.indexOf('Watch <img') === -1);
});

test('player titles map to the required badge family and appear in the tooltip header', () => {
    const ctx = loadHelpers(true);
    ctx.TITLE_DEFS = [
        { id: 'the_completionist', title: 'The Completionist', emoji: '🗺️', requiredBadge: 'explorer_all' }
    ];
    ctx.window.TITLE_DEFS = ctx.TITLE_DEFS;
    const fam = ctx.window._badgeTitleFamilyOf('the_completionist');
    assert.strictEqual(fam, 'explorer');
    const html = ctx.window._badgeTierTooltipHtml(fam, {
        title: ctx.TITLE_DEFS[0],
        earnedSet: new Set(['explorer_all']),
        user: null
    });
    assert.ok(html.indexOf('The Completionist') !== -1);
    assert.ok(html.indexOf('Your tier:') !== -1);
    assert.ok((html.match(/<li /g) || []).length === 5);
});

test('legacy and family ids resolve to one family', () => {
    const ctx = loadHelpers(true);
    assert.strictEqual(ctx.window._badgeTierFamilyOf('chat'), 'chat');
    assert.strictEqual(ctx.window._badgeTierFamilyOf('chat_t3'), 'chat');
    assert.strictEqual(ctx.window._badgeTierFamilyOf('chat_100'), 'chat');
    assert.strictEqual(ctx.window._badgeTierFamilyOf('tctv_watch_t5'), 'tctv_watch');
    assert.strictEqual(ctx.window._badgeTierFamilyOf('not_a_badge'), null);
    assert.ok(Object.keys(ctx.BADGE_TIER_FAMILIES).length >= 124);
    assert.ok(ctx.BADGE_TIER_FAMILIES.chess_mate, 'Checkmate from the release branch must stay');
});

test('hover/press wiring is shared and titles are marked for the tooltip', () => {
    const badges = read('badges.js');
    const chat = read('global-chat.js');
    const ranking = read('ranking.js');
    const messaging = read('messaging.js');
    const css = read('index.html');
    assert.ok(badges.indexOf('window._bindBadgeTierTips') !== -1);
    assert.ok(badges.indexOf("matchMedia('(hover: hover) and (pointer: fine)')") !== -1);
    assert.ok(chat.indexOf('window._badgeTierTooltipHtml(famId') !== -1);
    assert.ok(ranking.indexOf('class="bq-title-tip"') !== -1);
    assert.ok(ranking.indexOf('class="tf-pill bq-title-tip"') !== -1);
    assert.ok(messaging.indexOf('class="bq-title-tip"') !== -1);
    assert.ok(css.indexOf('max-width:min(336px, calc(100vw - 24px))') !== -1);
    assert.ok(badges.indexOf('if (_tierFam) { window.showBadgeTiers(_tierFam); return; }') === -1,
        'hover/press should show the summary tooltip, not jump straight to the modal');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
