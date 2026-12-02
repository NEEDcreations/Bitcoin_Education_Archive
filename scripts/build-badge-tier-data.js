#!/usr/bin/env node
'use strict';
// Builds badge-tiers.data.js (browser) from functions/src/badgeTierFamilies.js
// and badges.catalog.js. The badge screen (badges.js) and the Resets,
// Timelines & Odds page (resets.html) both read it, so neither can drift from
// the server table. tests/test-badge-tier-consolidation.js fails if the
// committed file is stale. Run: node scripts/build-badge-tier-data.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const fam = require(path.join(root, 'functions/src/badgeTierFamilies'));

function loadCatalog() {
    const box = { window: {} };
    vm.runInNewContext(fs.readFileSync(path.join(root, 'badges.catalog.js'), 'utf8'), box);
    return box.window.BADGE_CATALOG || {};
}

// Same buckets as the badge screen (badges.js getBadgeHTML), first match wins.
const CATEGORY_RULES = [
    ['🧭 Discovery', (id) => id.indexOf('explorer') !== -1 || id === 'first_channel' || id === 'bookworm'],
    ['🧠 Knowledge', (id) => /builder|diver|librarian|quest|cert_/.test(id) || id === 'experienced_pro'],
    ['🦌 Trails', (id) => id.indexOf('trail_') === 0],
    ['📖 Learning Quests', (id) => id.indexOf('lq_') === 0],
    ['💬 Global Chat', (id) => id.indexOf('chat_') === 0 || id.indexOf('say_hi') === 0 || id.indexOf('reply_bonus') === 0 || id.indexOf('plebtalk') === 0],
    ['🦌 Nacho', (id) => id.indexOf('nacho_') === 0 || id.indexOf('story_') === 0],
    ['📺 Timechain TV', (id) => id.indexOf('tctv_') === 0],
    ['🎧 DJ Mode', (id) => id.indexOf('dj_') === 0],
    ['🎵 Music', (id) => id.indexOf('producer') === 0 || id.indexOf('beats_') === 0],
    ['⚔️ PVP', (id) => id.indexOf('pvp_') === 0],
    ['📝 Forum', (id) => id.indexOf('forum_') === 0 || id.indexOf('article_') === 0 || id === 'first_post' || id === 'first_reply'],
    ['🔥 Streaks', (id) => id.indexOf('streak_') === 0],
    ['🤝 Community', (id) => /^(irl_|referral_|donor_)/.test(id) || id === 'global_citizen' || id === 'referred'],
    ['👤 Profile', (id) => id.indexOf('profile_') === 0 || id === 'bio_author' || id === 'lightning_address_set'],
    ['⚡ Sats & Lightning', (id) => id.indexOf('sats_') === 0 || id === 'lightning_setup' || id.indexOf('tip_') === 0],
    ['🔮 Predictions', (id) => id.indexOf('predict_') === 0],
    ['💬 Social', (id) => id.indexOf('dm_') === 0 || id.indexOf('react_') === 0 || id === 'first_peer' || id.indexOf('peer_network_') === 0],
    ['🚶 Proof of Walk', (id) => id.indexOf('pow_') === 0],
    ['🎡 Spin Wheel', (id) => id.indexOf('spin_') === 0],
    ['⛏️ Satoshi\'s Favor', (id) => id.indexOf('sf_') === 0 || id === 'hash_obsessed'],
    ['🐲 Raid Boss', (id) => id.indexOf('raid_') === 0],
    ['📜 BIP Breakthrough', (id) => id.indexOf('bip_') === 0],
    ['💪 Daily Quest Hub', (id) => /^(flex_|trivia_|poll_|daily_)/.test(id)],
    ['🛒 Marketplace', (id) => id.indexOf('market_') === 0 || /^(bookmarks_|favs_)/.test(id)],
    ['🎁 Gifts', (id) => id.indexOf('gift_') === 0],
    ['🔐 Ciphers', (id) => id.indexOf('cipher_') === 0],
    ['🤝 Peers', (id) => /^(peer_level_|peer_hub_|key_peers_|peer_)/.test(id)],
    ['💬 Topics', (id) => id.indexOf('topic_') === 0],
    ['🎟️ Raffle & Nook', (id) => /^(raffle_|shop_|ticket_)/.test(id) || id === 'first_purchase'],
    ['🔒 Setup', (id) => ['totp_enabled', 'faction_chosen', 'onboarding_complete', 'push_enabled'].indexOf(id) !== -1],
    ['🏅 Collections', (id) => id.indexOf('set_') === 0 || id.indexOf('col_') === 0 || id.indexOf('tier_all_') === 0],
];

function categoryOf(id) {
    for (let i = 0; i < CATEGORY_RULES.length; i++) if (CATEGORY_RULES[i][1](id)) return CATEGORY_RULES[i][0];
    return '🏆 Milestones';
}

function build() {
    const catalog = loadCatalog();
    const badgeTiers = require(path.join(root, 'functions/src/badgeTiers'));
    const families = fam.resolved().map(function (f) {
        const out = Object.assign({}, f);
        delete out.normalized;
        // Drop empty optional keys so the page payload stays small.
        Object.keys(out).forEach(function (k) {
            if (out[k] === false || out[k] === null || out[k] === undefined) delete out[k];
        });
        // Paying tier rewards right now (server ACTIVE). Phase 0: tctv_watch only.
        out.active = !!badgeTiers.ACTIVE[f.id];
        return out;
    });
    const legacy = fam.legacyIndex();
    const tierIdRe = /^[a-z_]+_t[1-5]$/;
    const oneOff = {};
    let chess = 0;
    Object.keys(catalog).sort().forEach(function (id) {
        const row = catalog[id] || {};
        if (row.hidden) return; // secret badges stay secret
        if (legacy[id] || tierIdRe.test(id)) return; // shown under its five-tier family
        if (/^p\d+$/.test(id)) { chess += 1; return; } // chess puzzles, summarized
        const cat = categoryOf(id);
        (oneOff[cat] = oneOff[cat] || []).push(id);
    });
    return {
        v: 1,
        phase: require(path.join(root, 'functions/src/badgeTiers')).CONSOLIDATION_PHASE,
        targetDays: fam.TARGET_DAYS,
        tiers: [
            { n: 1, key: 'bronze', name: 'Bronze', color: '#cd7f32', glow: 'rgba(205,127,50,0.35)', icon: 'assets/badge-tiers/bronze.svg' },
            { n: 2, key: 'silver', name: 'Silver', color: '#c0c7d1', glow: 'rgba(192,199,209,0.35)', icon: 'assets/badge-tiers/silver.svg' },
            { n: 3, key: 'gold', name: 'Gold', color: '#facc15', glow: 'rgba(250,204,21,0.35)', icon: 'assets/badge-tiers/gold.svg' },
            { n: 4, key: 'platinum', name: 'Platinum', color: '#a78bfa', glow: 'rgba(167,139,250,0.4)', icon: 'assets/badge-tiers/platinum.svg' },
            { n: 5, key: 'diamond', name: 'Diamond', color: '#67e8f9', glow: 'rgba(103,232,249,0.45)', icon: 'assets/badge-tiers/diamond.svg' },
        ],
        families: families,
        oneOff: oneOff,
        chessPuzzles: chess,
    };
}

function render(data) {
    return '// GENERATED by scripts/build-badge-tier-data.js from functions/src/badgeTierFamilies.js. Do not edit.\n' +
        'window.BADGE_TIER_DATA=' + JSON.stringify(data) + ';\n';
}

module.exports = { build: build, render: render, categoryOf: categoryOf };

if (require.main === module) {
    const out = path.join(root, 'badge-tiers.data.js');
    fs.writeFileSync(out, render(build()));
    console.log('wrote', path.relative(root, out), fs.statSync(out).size, 'bytes');
}
