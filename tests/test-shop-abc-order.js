'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'quests.js'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const html404 = fs.readFileSync(path.join(root, '404.html'), 'utf8');

let pass = 0;
function t(name, fn) { fn(); pass++; console.log('ok', name); }

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(
    src.match(/function _nookShopSortKey[\s\S]*?window\._nookShopSort = _nookShopSort;/)[0],
    ctx
);

t('sort keeps bundles with their base item, then ABC', () => {
    const names = [
        'Streak Freeze', '3× Streak Freezes',
        'Hash Booster', '3× Hash Boosters',
        'Hint Token', '5× Hint Tokens',
        'Double XP (60 min)', 'Double XP (3 hours)',
        'Bonus Spin', '3× Bonus Spins',
        'Second Mining Rig', '3× Second Mining Rig',
        'Spam Hasher', 'Keys & locked ciphers', 'Gift Bag'
    ];
    const items = names.map((name) => ({
        name: name,
        bundle: /^\d+\s*[x×]\s+/i.test(name)
    }));
    const got = ctx._nookShopSort(items).map((x) => x.name);
    const want = [
        'Bonus Spin',
        '3× Bonus Spins',
        'Double XP (3 hours)',
        'Double XP (60 min)',
        'Gift Bag',
        'Hash Booster',
        '3× Hash Boosters',
        'Hint Token',
        '5× Hint Tokens',
        'Keys & locked ciphers',
        'Second Mining Rig',
        '3× Second Mining Rig',
        'Spam Hasher',
        'Streak Freeze',
        '3× Streak Freezes'
    ];
    assert.deepStrictEqual(got, want);
});

t('cosmetics sort ABC by display name', () => {
    const cosmetics = [
        { name: 'Profile Frame' },
        { name: 'Chat Flair' },
        { name: 'Pinned Badge' },
        { name: 'Exclusive Nacho Skin' }
    ];
    assert.deepStrictEqual(ctx._nookShopSort(cosmetics).map((x) => x.name), [
        'Chat Flair',
        'Exclusive Nacho Skin',
        'Pinned Badge',
        'Profile Frame'
    ]);
});

t('exchange stays at the top of the shop render', () => {
    const iXp = src.indexOf('XP → Tickets Exchange');
    const iShop = src.indexOf('─── Shop ───');
    const iCos = src.indexOf('─── Cosmetics (Permanent) ───');
    const iRaffle = src.indexOf('─── Monthly Raffle ───');
    assert.ok(iXp > 0 && iShop > iXp && iCos > iShop && iRaffle > iCos);
    const render = src.slice(src.indexOf('function _renderNookShop'), src.indexOf('window._updateRaffleCost'));
    assert.ok(render.indexOf('var html = xpPanel;') < render.indexOf('─── Shop ───'));
    assert.ok(render.indexOf('─── Shop ───') < render.indexOf('cosmetics = _nookShopSort(cosmetics)'));
    assert.ok(render.indexOf('cosmetics = _nookShopSort(cosmetics)') < render.indexOf('─── Monthly Raffle ───'));
});

t('shop rows are collected then sorted before cosmetics and raffle', () => {
    assert.ok(src.includes('_nookShopSort(shopRows).forEach'));
    assert.ok(src.includes("addShopRow('Keys & locked ciphers'"));
    assert.ok(!src.includes('─── Consumables ───'));
    assert.ok(!src.includes('─── ⛏️ Mining Upgrades ───'));
    assert.ok(!src.includes('─── 🎁 Gifting ───'));
});

t('placeholder SW is v2754 and quests.js cache buster moved', () => {
    assert.ok(sw.includes("const CACHE_NAME = 'btc-archive-v2802'"));
    assert.ok(!sw.includes("const CACHE_NAME = 'btc-archive-v2748'"));
    assert.ok(html.includes('quests.js?v=20261209_v2801'));
    assert.ok(!html.includes('quests.js?v=20261128_v2746'));
    assert.strictEqual(html, html404);
});

console.log('passed', pass);
