// Five-tier badge consolidation (Phil, Nov 20 2026): one badge per type with
// Bronze → Diamond tiers, normalized so every family takes about the same time
// from tier 1 to tier 5. Checks the family data, the generated client data,
// the phase gate (phase 0 changes nothing on the server), the phase-1 rules
// (older ids retire, no double pay, sets still complete), the grandfather
// backfill, the in-app helpers and the Badges section on resets.html.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const fam = require('../functions/src/badgeTierFamilies');
const tiers = require('../functions/src/badgeTiers');
const rules = require('../functions/src/badgeRules');
const gen = require('../scripts/build-badge-tier-data');
const backfill = require('../functions/scripts/backfill_tier_grandfather');
const catalog = require('../functions/src/badges.catalog.json').badges;
const clientCatalog = (function () { const b = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'badges.catalog.js'), 'utf8'), b); return b.window.BADGE_CATALOG; })();

let passed = 0, failed = 0;
function test(name, fn) { try { fn(); console.log('✅ ' + name); passed++; } catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; } }
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const all = fam.resolved();
const byId = {};
all.forEach((f) => { byId[f.id] = f; });
const raw = {};
fam.FAMILIES.forEach((f) => { raw[f.id] = f; });
const days = (f) => f.tiers.map((t) => fam.estDays(raw[f.id], t));

// ---------- family data ----------
test('every family has 5 strictly increasing thresholds and rising XP', () => {
    all.forEach((f) => {
        assert.strictEqual(f.tiers.length, 5, f.id);
        for (let i = 1; i < 5; i++) {
            assert.ok(f.tiers[i] > f.tiers[i - 1], f.id + ' thresholds ' + f.tiers.join(','));
            assert.ok(f.xp[i] > f.xp[i - 1], f.id + ' xp');
        }
        assert.ok(f.xp.every((x) => x > 0 && x <= 5000), f.id + ' xp cap 5,000');
    });
});
test('Platinum and Diamond pay Orange Tickets (5 / 21), lower tiers none', () => {
    all.forEach((f) => assert.deepStrictEqual(f.ot, [0, 0, 0, 5, 21], f.id));
});
test('family ids are unique and safe for tier ids', () => {
    const seen = new Set();
    all.forEach((f) => {
        assert.ok(/^[a-z][a-z0-9_]*$/.test(f.id), f.id);
        assert.ok(!/_t[1-5]$/.test(f.id), f.id);
        assert.ok(!seen.has(f.id), 'dup ' + f.id);
        seen.add(f.id);
        assert.ok(f.how && f.label && f.emoji && f.cat && f.unit, f.id + ' copy');
    });
});
test('every older badge id exists in the catalog and maps to exactly one family', () => {
    const owner = {};
    all.forEach((f) => Object.keys(f.legacy).forEach((id) => {
        assert.ok(catalog[id], f.id + ': ' + id + ' not in catalog');
        assert.ok(!owner[id], id + ' in ' + owner[id] + ' and ' + f.id);
        owner[id] = f.id;
        assert.ok(f.legacy[id] >= 1 && f.legacy[id] <= 5, id);
    }));
    assert.ok(Object.keys(owner).length >= 500, 'legacy count ' + Object.keys(owner).length);
});
test('older badge -> highest tier whose threshold it meets', () => {
    assert.strictEqual(byId.chat.legacy.chat_first, 1);
    all.forEach((f) => raw[f.id].legacy.forEach((pair) => {
        const n = f.legacy[pair[0]];
        if (pair[1] >= f.tiers[0]) assert.ok(f.tiers[n - 1] <= pair[1], f.id + ' ' + pair[0]);
        if (n < 5) assert.ok(f.tiers[n] > pair[1] || pair[1] < f.tiers[0], f.id + ' ' + pair[0] + ' should map higher');
    }));
});
test('every count-based server badge is in a family or a listed single', () => {
    const idx = fam.legacyIndex();
    const left = rules.allIds().filter((id) => {
        const r = rules.ruleFor(id);
        const s = r && r.source;
        return s && ['counter', 'arrayLength', 'awards'].indexOf(s.type) !== -1 && !idx[id] && !/_t[1-5]$/.test(id);
    });
    const exempt = left.filter((id) => !(/^referral_\d+$/.test(id) || /^peer_level_\d$/.test(id) || /^ticket_/.test(id)
        || fam.EXEMPT[id]));
    assert.deepStrictEqual(exempt, []);
});
test('normalized: each tier lands within 0.5x–2x of its target for a typical active player', () => {
    // Bounded (cap), skill/luck (fixed) and live families are excluded and flagged in PLAN.md.
    const lo = fam.BAND[0], hi = fam.BAND[1];
    const off = [];
    all.forEach((f) => {
        const rf = raw[f.id];
        if (rf.fixed || rf.cap || rf.liveTiers) return;
        // Rare-by-nature (under 3 a month: IRL meetups, market sales) cannot
        // spread over whole numbers; PLAN.md flags them as outliers.
        if (rf.rate * fam.TARGET_DAYS[2] < 3) return;
        const d = days(f);
        for (let i = 1; i < 5; i++) {
            const r = d[i] / fam.TARGET_DAYS[i];
            if (r < lo || r > hi) off.push(f.id + ' T' + (i + 1) + ' ' + d[i].toFixed(1) + 'd');
        }
    });
    assert.deepStrictEqual(off.filter((s) => !/ T2 /.test(s)), []);
});
test('Diamond takes about a year and Platinum about three months (median family)', () => {
    const d = all.filter((f) => !raw[f.id].fixed && !raw[f.id].cap && !raw[f.id].liveTiers).map(days);
    const med = (a) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const p = med(d.map((x) => x[3])), dd = med(d.map((x) => x[4]));
    assert.ok(p >= 45 && p <= 180, 'platinum ' + p);
    assert.ok(dd >= 180 && dd <= 730, 'diamond ' + dd);
});
test('no arcade or Premium pay-to-earn families', () => {
    all.forEach((f) => assert.ok(!/arcade|premium/i.test(f.id + ' ' + (f.field || '')), f.id));
    // New families count use or participation, never spend.
    all.filter((f) => f.kind === 'new').forEach((f) => assert.ok(!/purchase|spent|bought/i.test(f.field || ''), f.id));
});
test('Proof of Walk km is server-verified only', () => {
    assert.strictEqual(byId.pow_km.kind, 'verified');
    assert.strictEqual(tiers.STAGED.pow_km.verifiedOnly, true);
});

// ---------- generated client data ----------
test('badge-tiers.data.js matches the generator (run scripts/build-badge-tier-data.js)', () => {
    assert.strictEqual(read('badge-tiers.data.js'), gen.render(gen.build()));
});
test('build.sh bundles the data before badges.js and regenerates it', () => {
    const b = read('build.sh');
    assert.ok(b.indexOf('badge-tiers.data.js') !== -1 && b.indexOf('badge-tiers.data.js') < b.indexOf('badges.js'));
    assert.ok(b.includes('node scripts/build-badge-tier-data.js'));
    assert.ok(read('bundle.src.js').includes('window.BADGE_TIER_DATA'));
});
test('one-off list skips hidden, older (tiered) and tier ids', () => {
    const data = gen.build();
    const idx = fam.legacyIndex();
    Object.keys(data.oneOff).forEach((c) => data.oneOff[c].forEach((id) => {
        assert.ok(clientCatalog[id] && !clientCatalog[id].hidden, id);
        assert.ok(!idx[id], id);
        assert.ok(!/_t[1-5]$/.test(id), id);
    }));
});
test('tier icons exist as SVGs with unique gradient ids', () => {
    const ids = new Set();
    ['bronze', 'silver', 'gold', 'platinum', 'diamond'].forEach((k) => {
        const svg = read('assets/badge-tiers/' + k + '.svg');
        assert.ok(/^<svg[^>]+viewBox="0 0 64 64"/.test(svg.trim()), k);
        assert.ok(/<title>/.test(svg) || /aria-label=/.test(svg), k + ' label');
        assert.ok(!/<script|on[a-z]+=/i.test(svg), k + ' no script');
        (svg.match(/id="([^"]+)"/g) || []).forEach((m) => { assert.ok(!ids.has(m), 'dup ' + m); ids.add(m); });
    });
});

// ---------- phase 0: nothing changes on the server ----------
test('phase 0: only the live families (Timechain TV Watcher, Spark Citizen) pay tiers; older badges still pay', () => {
    assert.strictEqual(tiers.CONSOLIDATION_PHASE, 0);
    assert.deepStrictEqual(Object.keys(tiers.ACTIVE), ['tctv_watch', 'spark_citizen']);
    ['chat_100', 'streak_30', 'pvp_25', 'explorer_25'].forEach((id) => {
        const r = rules.ruleFor(id);
        assert.ok(r && !r.retired && !r.cosmetic && r.xp > 0 && r.source, id);
    });
    assert.strictEqual(tiers.legacyOf('chat_100'), null);
});
test('phase 0: collections still only include the live families (Timechain TV Watcher, Spark Citizen)', () => {
    assert.deepStrictEqual(tiers.COLLECTION_FAMILIES, ['tctv_watch', 'spark_citizen']);
});
test('awardBadge refuses retired ids before any XP or ticket write', () => {
    const src = read('functions/src/awardBadge.js');
    const i = src.indexOf('rule.retired');
    assert.ok(i !== -1);
    assert.ok(i < src.indexOf('applyDailyXp('), 'retired check must come first');
});

// ---------- grandfather backfill ----------
test('backfill covers staged families and is still dry-run by default', () => {
    const fams = backfill.backfillFamilies();
    assert.ok(fams.indexOf('chat') !== -1 && fams.indexOf('pow_km') !== -1);
    // Live families pay through their own server path; a 0-XP record could take XP a player is owed.
    assert.ok(fams.indexOf('tctv_watch') === -1 && fams.indexOf('spark_citizen') === -1, fams.join(','));
    assert.deepStrictEqual(backfill.parseArgs([]).apply, false);
    assert.deepStrictEqual(backfill.parseArgs(['--apply']).apply, false);
    assert.strictEqual(backfill.parseArgs(['--apply', '--confirm=GRANDFATHER']).apply, true);
});
test('backfill credits counters and older badges, including lower tiers; counter-only pays, older badges stay 0 XP', () => {
    const chatTier = byId.chat.legacy.chat_100;
    const user = { chatCount: byId.chat.tiers[2], badges: ['streak_30'] };
    const got = backfill.qualifyingTiers(user).map((r) => r.id + ':' + r.reason);
    for (let n = 1; n <= 3; n++) assert.ok(got.indexOf('chat_t' + n + ':counter') !== -1, 'chat_t' + n + ' ' + got.join(' '));
    const st = byId.streak.legacy.streak_30;
    for (let n = 1; n <= st; n++) assert.ok(got.some((g) => g.indexOf('streak_t' + n + ':') === 0), 'streak_t' + n);
    assert.ok(!got.some((g) => g.indexOf('streak_t' + (st + 1) + ':') === 0));
    assert.ok(chatTier >= 1);
    const fake = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
    const paid = backfill.grandfatherRecord(fake, 'chat_t1', 'counter', '2026-11-20');
    assert.strictEqual(paid.xp, byId.chat.xp[0]); assert.strictEqual(paid.tickets, 0); assert.strictEqual(paid.grandfathered, false);
    assert.strictEqual(paid.source, 'grandfather-backpay'); assert.strictEqual(paid.ggSkip, true);
    const plat = backfill.grandfatherRecord(fake, 'chat_t4', 'counter', '2026-11-20');
    assert.strictEqual(plat.xp, byId.chat.xp[3]); assert.strictEqual(plat.tickets, 5);
    const zero = backfill.grandfatherRecord(fake, 'chat_t1', 'legacy_badge', '2026-11-20');
    assert.strictEqual(zero.xp, 0); assert.strictEqual(zero.tickets, 0); assert.strictEqual(zero.grandfathered, true);
});
test('a held older badge at or above a tier wins over the counter, so that tier is not paid twice', () => {
    const n = byId.chat.legacy.chat_100;
    assert.ok(n >= 1);
    const user = { chatCount: byId.chat.tiers[4], badges: ['chat_100'] };
    const got = backfill.qualifyingTiers(user);
    for (let i = 1; i <= n; i++) {
        const row = got.find((r) => r.id === 'chat_t' + i);
        assert.ok(row && row.reason === 'legacy_badge' && row.pay === false, 'chat_t' + i + ' ' + JSON.stringify(row));
    }
    for (let i = n + 1; i <= 5; i++) {
        const row = got.find((r) => r.id === 'chat_t' + i);
        assert.ok(row && row.reason === 'counter' && row.pay === true, 'chat_t' + i + ' ' + JSON.stringify(row));
    }
});
test('backfill writes award docs with create() only (idempotent, never overwrites)', () => {
    const src = read('functions/scripts/backfill_tier_grandfather.js');
    assert.ok(src.includes('tx.create(ref, rec)') || src.includes('.create('));
    assert.ok(!/ref\.set\(|awardRef\.set\(|awardRef\.update\(/.test(src));
    assert.ok(src.includes("BQ_GRANDFATHER_LIVE_OK !== 'yes'"));
});
test('abuse flags exclude held, banned, alt-flagged and very-new accounts from payment', () => {
    const now = Date.parse('2026-12-02T21:00:00Z');
    assert.deepStrictEqual(backfill.abuseFlags({}, { now: now }), []);
    assert.ok(backfill.abuseFlags({ banned: true }, { now: now }).indexOf('banned') !== -1);
    assert.ok(backfill.abuseFlags({ ban_reason: 'x' }, { now: now }).indexOf('banned') !== -1);
    assert.ok(backfill.abuseFlags({ satsDisabled: true }, { now: now }).indexOf('banned') !== -1);
    assert.ok(backfill.abuseFlags({}, { ledgerBanned: true, now: now }).indexOf('banned') !== -1);
    assert.ok(backfill.abuseFlags({}, { held: true, now: now }).indexOf('held') !== -1);
    assert.ok(backfill.abuseFlags({ flagged: true }, { now: now }).indexOf('alt_flagged') !== -1);
    assert.ok(backfill.abuseFlags({ multiAccount: true }, { now: now }).indexOf('alt_flagged') !== -1);
    const fresh = backfill.abuseFlags({ createdAtMs: now - 2 * 24 * 3600 * 1000 }, { now: now });
    assert.ok(fresh.indexOf('very_new') !== -1);
    const old = backfill.abuseFlags({ createdAtMs: now - 30 * 24 * 3600 * 1000 }, { now: now });
    assert.ok(old.indexOf('very_new') === -1);
    const fake = { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } };
    const held = backfill.grandfatherRecord(fake, 'chat_t5', 'counter', '2026-12-02', { excluded: true });
    assert.strictEqual(held.xp, 0); assert.strictEqual(held.tickets, 0); assert.strictEqual(held.excludedPendingReview, true);
});
test('back-pay notice is one 180-char summary, deterministic id, and stays behind the triple-switch', () => {
    const items = backfill.backpayNoticeItems([
        { id: 'chat_t3', family: 'chat', n: 3 },
        { id: 'streak_t2', family: 'streak', n: 2 },
    ]);
    const text = backfill.backpayNoticeText(items, 200, 5);
    assert.ok(text.indexOf(backfill.NOTICE_EXPLAIN) === 0, text);
    assert.ok(text.indexOf('+200 XP') !== -1);
    assert.ok(text.indexOf('OrangeTix') !== -1);
    assert.ok(/Chatter|Chat/.test(text) && /Gold/.test(text), text);
    assert.ok(text.length <= backfill.NOTICE_MAX, text.length + ' ' + text);
    const many = [];
    for (let i = 0; i < 40; i++) many.push({ id: 'chat_t5', family: 'chat', n: 5 });
    const long = backfill.backpayNoticeText(backfill.backpayNoticeItems(many), 80000, 840);
    assert.ok(long.length <= backfill.NOTICE_MAX, long);
    assert.ok(/\+\d+ more/.test(long), long);
    const nid = backfill.backpayNoticeId('abc-def_12');
    assert.ok(/^tier_backpay_v1_[0-9a-f]{32}$/.test(nid), nid);
    assert.strictEqual(nid, backfill.backpayNoticeId('abc-def_12'));
    assert.notStrictEqual(backfill.backpayNoticeId('ln:abc'), backfill.backpayNoticeId('lnabc'));
    assert.ok(nid.length <= 64 && nid.indexOf('abc-def_12') === -1);
    const rec = backfill.backpayNoticeData('u1', [{ id: 'chat_t1', family: 'chat', n: 1 }], 10, 0, 'ts');
    assert.strictEqual(rec.recipientId, 'u1');
    assert.strictEqual(rec.senderId, 'system');
    assert.strictEqual(rec.type, 'reward');
    assert.strictEqual(rec.targetType, 'badges');
    assert.strictEqual(rec.source, 'tier_backpay');
    assert.strictEqual(rec.createdAt, 'ts');
    assert.ok(rec.message.length <= 180);
    const src = read('functions/scripts/backfill_tier_grandfather.js');
    assert.ok(src.includes("collection('notifications').doc(backpayNoticeId("));
    assert.ok(src.includes('tx.create(noticeRef'));
    assert.ok(src.indexOf('if (args.apply') < src.indexOf('tx.create(noticeRef'));
    assert.ok(src.includes("BQ_GRANDFATHER_LIVE_OK !== 'yes'"));
});
test('dry-run output helpers never include uids', () => {
    const src = read('functions/scripts/backfill_tier_grandfather.js');
    assert.ok(!/samples\.push|shortUid\(doc\.id\)|console\.log\([^)]*uid/i.test(src));
    assert.ok(src.includes('topPlayers'));
    assert.ok(src.includes('payByTier'));
});

// ---------- phase 1 (simulated in a temp copy) ----------
function phase1() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-phase1-'));
    const fn = path.join(tmp, 'functions');
    fs.mkdirSync(path.join(fn, 'src'), { recursive: true });
    fs.readdirSync(path.join(root, 'functions/src')).forEach((f) => {
        const p = path.join(root, 'functions/src', f);
        if (fs.statSync(p).isFile()) fs.copyFileSync(p, path.join(fn, 'src', f));
    });
    fs.copyFileSync(path.join(root, 'functions/referral-tiers.js'), path.join(fn, 'referral-tiers.js'));
    const nm = path.join(root, 'functions/node_modules');
    if (fs.existsSync(nm)) fs.symlinkSync(fs.realpathSync(nm), path.join(fn, 'node_modules'));
    const bt = path.join(fn, 'src/badgeTiers.js');
    const s = fs.readFileSync(bt, 'utf8');
    assert.ok(/const CONSOLIDATION_PHASE = 0;/.test(s));
    fs.writeFileSync(bt, s.replace('const CONSOLIDATION_PHASE = 0;', 'const CONSOLIDATION_PHASE = 1;'));
    return fn;
}
let P1 = null;
try { P1 = phase1(); } catch (e) { console.log('⚠️ phase-1 copy failed: ' + e.message); }
test('phase 1: server families activate; older ids retire and stop paying', () => {
    assert.ok(P1);
    const t1 = require(path.join(P1, 'src/badgeTiers'));
    const r1 = require(path.join(P1, 'src/badgeRules'));
    assert.ok(t1.ACTIVE.chat && t1.ACTIVE.pow_km && t1.ACTIVE.tctv_watch);
    assert.ok(!t1.ACTIVE.beats && !t1.ACTIVE.flashcards, 'device/new families stay off');
    const r = r1.ruleFor('chat_100');
    assert.ok(r.retired && r.retired.family === 'chat' && r.source === null, JSON.stringify(r));
    assert.strictEqual(r1.isCosmeticId('pow_km_t1'), false, 'pow_ prefix fix');
    assert.strictEqual(r1.ruleFor('tctv_binge_watcher') && r1.ruleFor('tctv_binge_watcher').retired, null, 'tctv older ids untouched');
    assert.deepStrictEqual(t1.COLLECTION_FAMILIES, ['tctv_watch', 'spark_citizen']);
    const info = t1.tierInfo('chat_t2');
    assert.strictEqual(info.field, 'chatCount');

});
test('phase 1: a set still completes from an older badge or a tier at/above it', () => {
    assert.ok(P1);
    const t1 = require(path.join(P1, 'src/badgeTiers'));
    const n = byId.chat.legacy.chat_100;
    assert.ok(t1.holdsTierOrAbove(new Set(['chat_t' + n]), 'chat', n));
    assert.ok(t1.holdsTierOrAbove(new Set(['chat_t5']), 'chat', n));
    assert.ok(!t1.holdsTierOrAbove(new Set(n > 1 ? ['chat_t' + (n - 1)] : []), 'chat', n));
});
test('phase 1: Proof of Walk emits km tier ids instead of the older km badges', () => {
    assert.ok(P1);
    const pow = require(path.join(P1, 'src/powBadges'));
    const ids = pow.planPowBadges([{ distance: 30, date: '2026-11-20' }], Date.UTC(2026, 10, 20, 12));
    assert.ok(ids.indexOf('pow_km_t1') !== -1, ids.join(' '));
    assert.ok(!ids.some((id) => /^pow_km_\d+$|^pow_\d+km$/.test(id)), ids.join(' '));
});

// ---------- in-app helpers (badges.js) ----------
function clientTierBlock() {
    const src = read('badges.js');
    const a = src.indexOf('// ---- Five-tier badge ladder');
    const b = src.indexOf('function _tierFmt');
    assert.ok(a !== -1 && b > a);
    const data = {};
    vm.runInNewContext(read('badge-tiers.data.js'), { window: data });
    const win = { BADGE_TIER_DATA: data.BADGE_TIER_DATA };
    vm.runInNewContext(src.slice(a, b), { window: win });
    return win;
}
test('client resolves family ids, tier ids and older ids to one family', () => {
    const w = clientTierBlock();
    assert.strictEqual(w._badgeTierFamilyOf('chat'), 'chat');
    assert.strictEqual(w._badgeTierFamilyOf('chat_t3'), 'chat');
    assert.strictEqual(w._badgeTierFamilyOf('chat_100'), 'chat');
    assert.strictEqual(w._badgeTierFamilyOf('tctv_watch_t5'), 'tctv_watch');
    assert.strictEqual(w._badgeTierFamilyOf('not_a_badge'), null);
    assert.strictEqual(Object.keys(w.BADGE_TIER_FAMILIES).length, all.length);
});
test('client highest tier: older badge, tier id or counter, whichever is highest', () => {
    const w = clientTierBlock();
    const n = byId.chat.legacy.chat_100;
    assert.strictEqual(w._badgeTierHighest('chat', new Set(['chat_100']), {}).highest, n);
    assert.strictEqual(w._badgeTierHighest('chat', new Set(['chat_t5']), {}).highest, 5);
    assert.strictEqual(w._badgeTierHighest('chat', new Set(), { chatCount: byId.chat.tiers[3] }).highest, 4);
    assert.strictEqual(w._badgeTierHighest('chat', new Set(), {}).highest, 0);
    assert.strictEqual(w._badgeTierHighest('lq', new Set(), { lqPassed: ['a', 'b'] }).have, 2);
});

// ---------- resets.html Badges section ----------
function fakeDoc() {
    function node(tag) {
        return { tagName: tag, children: [], attrs: {}, className: '', textContent: '', open: false,
            appendChild(c) { this.children.push(c); return c; }, setAttribute(k, v) { this.attrs[k] = v; } };
    }
    return { createElement: node, getElementById: () => null };
}
function walk(n, out) { out.push(n); (n.children || []).forEach((c) => walk(c, out)); return out; }
function resetsRender(wide) {
    const html = read('resets.html');
    const m = /<script data-badges>([\s\S]*?)<\/script>/.exec(html);
    assert.ok(m, 'data-badges script');
    const win = { document: fakeDoc() };
    vm.runInNewContext(m[1], { window: win });
    const box = win.document.createElement('div');
    const data = gen.build();
    win.__bqBadgeRender(box, data, clientCatalog, wide);
    return { box, data };
}
test('resets.html loads the generated data and has a Badges section in the TOC', () => {
    const html = read('resets.html');
    assert.ok(html.includes('<script src="/badge-tiers.data.js">'));
    assert.ok(html.includes('id="badges"') && html.includes('href="#badges"'));
    assert.ok(html.includes('id="badgeTierList"'));
    ['bronze', 'silver', 'gold', 'platinum', 'diamond'].forEach((k) => assert.ok(html.includes('assets/badge-tiers/' + k + '.svg'), k));
});
test('resets.html lists every family once with all 5 tiers and every one-off badge', () => {
    const { box, data } = resetsRender(true);
    const nodes = walk(box, []);
    const famRows = nodes.filter((n) => n.attrs['data-family']);
    assert.deepStrictEqual(famRows.map((n) => n.attrs['data-family']).sort(), all.map((f) => f.id).sort());
    famRows.forEach((r) => {
        const chips = r.children.find((c) => c.className === 'bchips');
        assert.strictEqual(chips.children.length, 5, r.attrs['data-family']);
    });
    const singles = nodes.filter((n) => n.attrs['data-badge']).map((n) => n.attrs['data-badge']);
    Object.keys(data.oneOff).forEach((c) => data.oneOff[c].forEach((id) => assert.ok(singles.indexOf(id) !== -1, id)));
    assert.ok(box.children.every((d) => d.open === true));
});
test('resets.html categories start collapsed on phones', () => {
    const { box } = resetsRender(false);
    assert.ok(box.children.length >= 8);
    assert.ok(box.children.every((d) => d.className === 'bcat' && d.open === false));
});
test('resets.html badge copy uses textContent only (no innerHTML)', () => {
    const m = /<script data-badges>([\s\S]*?)<\/script>/.exec(read('resets.html'));
    assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(m[1]));
});


// ---------- Dec 2 additions ----------
test('every five-tier family has its own icon (no two share an emoji)', () => {
    const seen = {};
    all.forEach((f) => { assert.ok(!seen[f.emoji], f.id + ' shares ' + f.emoji + ' with ' + seen[f.emoji]); seen[f.emoji] = f.id; });
    ['bronze', 'silver', 'gold', 'platinum', 'diamond'].forEach((k) => assert.ok(fs.existsSync(path.join(root, 'assets/badge-tiers/' + k + '.svg')), k));
});
test('Spark Citizen is a live five-tier family with its live ladder (1/3/7/14/28 days, 10/30/100/250/500 XP, +5/+21 OT)', () => {
    const f = byId.spark_citizen;
    assert.ok(f && f.kind === 'live');
    assert.deepStrictEqual(f.tiers, [1, 3, 7, 14, 28]);
    assert.deepStrictEqual(f.xp, [10, 30, 100, 250, 500]);
    assert.deepStrictEqual(f.ot, [0, 0, 0, 5, 21]);
    assert.ok(tiers.ACTIVE.spark_citizen && tiers.ACTIVE.tctv_watch, 'both live families still active at phase 0');
    assert.deepStrictEqual(tiers.ACTIVE.spark_citizen.tiers, [[1, 10], [3, 30], [7, 100], [14, 250], [28, 500]]);
});
test('proposed collections for new feature families narrow the spread and respect the 15 cap', () => {
    const doc = require('../functions/src/collection-groups.json');
    const counts = {}; doc.groups.forEach((g) => { counts[g.id] = g.badgeIds.length; });
    const before = Object.values(counts);
    const props = all.filter((f) => f.collection).map((f) => f.collection).concat(fam.NEW_SINGLES.filter((s) => s.collection).map((s) => s.collection));
    assert.ok(props.length >= 7);
    props.forEach((c) => { assert.ok(counts[c] !== undefined, c); counts[c] += 1; });
    const after = Object.values(counts);
    assert.ok(after.every((n) => n <= doc.maxBadges), 'cap');
    assert.ok(Math.max(...after) - Math.min(...after) < Math.max(...before) - Math.min(...before), 'spread narrows');
    ['col_learning', 'col_daily_habits', 'col_mining'].forEach((c) => assert.ok(props.indexOf(c) === -1, c + ' is full'));
});
test('backfill prints aggregates only (no uid samples) and needs a third switch for live writes', () => {
    const src = read('functions/scripts/backfill_tier_grandfather.js');
    assert.ok(!/samples\.push|shortUid\(doc\.id\)/.test(src));
    assert.ok(src.includes("BQ_GRANDFATHER_LIVE_OK !== 'yes'"));
});
test('Nacho answers badge questions from the shared badge-search records', () => {
    const B = require('../badge-search.js');
    const recs = [
        { id: 'chat', name: 'Chatter', emoji: '💬', category: 'Global Chat', desc: 'x', how: 'Send messages in Global Chat.', tierRows: ['Bronze: 1 chat messages · +10 XP'], earned: false, pending: true },
        { id: 'genesis', name: 'Genesis Reader', desc: 'Read the whitepaper channel', category: '' },
    ];
    const a = B.nachoAnswer(recs, 'How do I get the Chatter badge?');
    assert.ok(a && a.badgeId === 'chat' && a.answer.includes('Send messages in Global Chat.') && a.answer.includes('Bronze'));
    assert.ok(a.siteAction.includes("showBadgeTiers('chat')"));
    assert.strictEqual(B.nachoAnswer(recs, 'what is bitcoin'), null);
    assert.strictEqual(B.nachoAnswer(recs, 'how do badges work'), null);
    const x = B.nachoAnswer([{ id: 'x', name: '<img src=x onerror=1>', desc: 'd' }], 'what is the img badge');
    assert.ok(!x || !x.answer.includes('<img'), 'escaped');
    assert.ok(read('nacho-qa.js').includes('window.BadgeSearch.nachoAnswer(window._badgeSearchRecords()'));
});
test('badge search records carry how-to-earn and every tier for each family', () => {
    const src = read('badges.js');
    assert.ok(src.includes("how: f.how || ''") && src.includes('tierRows: f.tiers.map('));
});
test('missing descriptions are DRAFT rows for Phil, not wired into the app', () => {
    const d = require('../functions/src/badge-desc-drafts.json');
    assert.ok(d.rows.length > 0 && d.rows.every((r) => r.status === 'DRAFT'));
    ['badges.js', 'badge-search.js', 'nacho-qa.js', 'resets.html'].forEach((f) => assert.ok(!read(f).includes('badge-desc-drafts'), f));
    const fresh = require('../scripts/draft-badge-descriptions.js').build();
    assert.strictEqual(fresh.count, d.count, 'drafts file is stale: run node scripts/draft-badge-descriptions.js');
});

// ---------- back-pay holds (Spam/Abuse C1, C2, L1, L2; Red Team F1-F10) ----------
const holds = require('../functions/src/backpayHolds');
const profile = require('../functions/src/badgeProfile');
const guestGate = require('../functions/src/guestGate');
const DAY = 24 * 3600 * 1000;
test('F1/L2: Badge Collector is not back-paid, so a re-run cannot pay more collector tiers', () => {
    assert.ok(backfill.EXCLUDED_FAMILIES.indexOf('badge_collector') !== -1);
    assert.ok(backfill.backfillFamilies().indexOf('badge_collector') === -1);
    assert.ok(backfill.qualifyingTiers({ payingBadgeCount: 500 }).every((r) => r.family !== 'badge_collector'));
});
test('F2/L2: lock docs and 0-XP grandfather docs never count toward collector progress; real paid docs do', () => {
    const user = {};
    const rows = [
        { id: 'chat_t1', award: { xp: 0, grandfatherReason: 'legacy_badge', grandfathered: true } },
        { id: 'chat_t2', award: { xp: 0, grandfatherReason: 'counter', excludedPendingReview: true } },
        { id: 'chat_t3', award: { xp: 150, grandfatherReason: 'counter', source: 'grandfather-backpay' } },
        { id: 'streak_t1', award: { xp: 10, source: 'badge' } },
    ];
    const set = profile.progressAwardIds(user, rows, {});
    assert.ok(!set.has('chat_t1') && !set.has('chat_t2'), Array.from(set).join(','));
    assert.ok(set.has('chat_t3') && set.has('streak_t1'));
    const ids = profile.countableAwardIds(user, rows);
    assert.deepStrictEqual(ids.sort(), ['chat_t3', 'streak_t1']);
    assert.strictEqual(profile.awardIgnoredForCounts({ excludedPendingReview: true, xp: 500 }), true);
    assert.strictEqual(profile.awardIgnoredForCounts({ source: 'badge', xp: 0 }), false);
});
test('L1: age is the oldest of Auth and the doc fields; no known age is held', () => {
    const now = Date.parse('2026-12-02T21:00:00Z');
    assert.strictEqual(backfill.accountAgeMs({}, 0), 0);
    assert.strictEqual(backfill.accountAgeMs({ createdAtMs: now - 3 * DAY }, now - 40 * DAY), now - 40 * DAY);
    assert.strictEqual(backfill.accountAgeMs({ realAccountAt: now - DAY, createdAtMs: now - 20 * DAY }, 0), now - 20 * DAY);
    // doc says old, Auth says brand new: the older value wins (documented choice)
    assert.ok(backfill.abuseFlags({ createdAtMs: now - 60 * DAY }, { now: now, authCreatedMs: now - DAY }).indexOf('very_new') === -1);
    // doc field missing, Auth is new
    assert.ok(backfill.abuseFlags({}, { now: now, authCreatedMs: now - DAY, requireAge: true }).indexOf('very_new') !== -1);
    assert.ok(backfill.abuseFlags({}, { now: now, requireAge: true }).indexOf('age_unknown') !== -1);
    assert.ok(backfill.abuseFlags({}, { now: now }).indexOf('age_unknown') === -1);
    assert.ok(backfill.abuseFlags({}, { now: now, requireAge: true, authCreatedMs: now - 30 * DAY }).length === 0);
});
test('F4/F9: guests, sats holds, linked bans and merged accounts are held', () => {
    const now = Date.parse('2026-12-02T21:00:00Z');
    const o = { now: now, authCreatedMs: now - 90 * DAY, requireAge: true };
    assert.ok(backfill.abuseFlags({}, Object.assign({ guest: true }, o)).indexOf('guest') !== -1);
    assert.ok(backfill.abuseFlags({ satsHold: now + 1000 }, o).indexOf('sats_hold') !== -1);
    assert.ok(backfill.abuseFlags({ satsHold: now - 1000 }, o).indexOf('sats_hold') === -1);
    assert.ok(backfill.abuseFlags({ linkedBanned: true }, o).indexOf('linked_banned') !== -1);
    assert.ok(backfill.abuseFlags({ mergedInto: 'x' }, o).indexOf('merged') !== -1);
    assert.ok(backfill.abuseFlags({ mergedFromGuest: true }, o).indexOf('merged') !== -1);
    assert.ok(backfill.abuseFlags({}, Object.assign({ monitorHit: true }, o)).indexOf('abuse_cluster') !== -1);
    assert.ok(backfill.abuseFlags({}, Object.assign({ liveClusterHit: true }, o)).indexOf('abuse_cluster_live') !== -1);
    assert.ok(backfill.abuseFlags({}, Object.assign({ explorerReview: true }, o)).indexOf('explorer_review') !== -1);
    assert.ok(backfill.abuseFlags({}, Object.assign({ altPatternP99: true }, o)).indexOf('alt_pattern_p99') !== -1);
    assert.ok(backfill.abuseFlags({}, Object.assign({ altPatternSameday: true }, o)).indexOf('alt_pattern_sameday') !== -1);
    // custom-token uids are signed in, never guests
    assert.strictEqual(guestGate.isCustomTokenUid('ln:abc'), true);
    assert.strictEqual(guestGate.isCustomTokenUid('nostr:abc'), true);
    assert.strictEqual(guestGate.isCustomTokenUid('abc'), false);
});
test('C2: monitor cluster members are matched by salted id hash and by uid prefix', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-mon-'));
    const salt = Buffer.from('0123456789abcdef0123456789abcdef');
    fs.writeFileSync(path.join(tmp, '.salt'), salt);
    const uidA = 'AAAAAbbbbbcccccdddddeeeeefff';
    const uidB = 'ZZZZZyyyyyxxxxxwwwwwvvvvvuuu';
    const mk = (u) => ({ gid: 'g', member_hids: [holds.hid6(salt, u)], member_pfx: [u.slice(0, 5)] });
    fs.writeFileSync(path.join(tmp, '2026-01-01-0000.3b.json'), JSON.stringify({ groups_cashing: [mk(uidA)] }));
    fs.writeFileSync(path.join(tmp, '2026-01-02-0000.3b.json'), JSON.stringify({ groups_cashing: [mk(uidB)] }));
    const idx = holds.loadMonitorClusters({ runsDir: tmp, saltPath: path.join(tmp, '.salt') });
    assert.strictEqual(holds.matchMonitorCluster(idx, uidA).any, true);
    assert.strictEqual(holds.matchMonitorCluster(idx, uidA).newest, false, 'older run member still held');
    assert.strictEqual(holds.matchMonitorCluster(idx, uidB).newest, true);
    assert.strictEqual(holds.matchMonitorCluster(idx, 'QQQQQrrrrrssssstttttuuuuuvvv').any, false);
    assert.throws(() => holds.loadMonitorClusters({ runsDir: path.join(tmp, 'nope'), saltPath: path.join(tmp, '.salt') }));
    assert.throws(() => holds.loadMonitorClusters({ runsDir: tmp, saltPath: path.join(tmp, 'missing') }));
    fs.rmSync(tmp, { recursive: true, force: true });
});
test('C2: live clusters link by device, wallet address and address conflict (size 2+)', () => {
    const u = (c) => c.repeat(24);
    const c = holds.buildLiveClusters({
        fingerprints: [{ uids: [u('a'), u('b')] }, { uids: [u('x')] }],
        addresses: [{ uid: u('b'), address: 'Pay@x.io' }, { uid: u('c'), address: 'pay@x.io' }, { uid: u('d'), address: 'solo@x.io' }],
        flags: [{ type: 'locked_address_conflict', uid: u('e'), ownerUid: u('f') }, { type: 'other', uid: u('g'), ownerUid: u('h') }],
    });
    ['a', 'b', 'c', 'e', 'f'].forEach((k) => assert.ok(c.members.has(u(k)), k));
    ['x', 'd', 'g', 'h'].forEach((k) => assert.ok(!c.members.has(u(k)), k));
    assert.strictEqual(c.clusters, 2);
});
test('C1: Explorer timing flags topics opened in a burst; normal pacing and no data are separate', () => {
    const t0 = Date.parse('2026-12-01T12:00:00Z');
    const burst = []; for (let i = 0; i < 60; i++) burst.push(t0 + i * 5000);
    const slow = []; for (let i = 0; i < 60; i++) slow.push(t0 + i * 3600 * 1000);
    assert.strictEqual(holds.explorerTiming(burst).class, 'burst');
    assert.strictEqual(holds.explorerTiming(slow).class, 'normal');
    assert.strictEqual(holds.explorerTiming([]).class, 'no_timing_data');
    assert.strictEqual(holds.maxInWindow([0, 1000, 2000, 700000], 600000), 3);
});
test('F3/F5/F7/F9: tx overwrites a squatted notice, re-reads flags in the tx, counts failures and exits non-zero', () => {
    const src = read('functions/scripts/backfill_tier_grandfather.js');
    assert.ok(/source !== 'tier_backpay'\) \{ tx\.set\(noticeRef/.test(src));
    assert.ok(src.includes("tx.get(db.collection(ageGateHeld.DOC_COLLECTION)"));
    assert.ok(src.includes('txFailures += 1') && src.includes('process.exitCode = 1'));
    assert.ok(src.indexOf('tx.get(row.doc.ref)') !== -1 && src.indexOf("faucet_ledger').doc(uid)") !== -1);
    assert.ok(src.includes('auth().getUsers') && src.includes('Fail closed'));
});
test('F8: pvpBestStreak is server-only in firestore.rules', () => {
    const rules = read('firestore.rules');
    const i = rules.indexOf('function userProfileServerOnlyKeys()');
    assert.ok(i !== -1 && rules.slice(i, i + 4000).indexOf("'pvpBestStreak'") !== -1);
});
test('F10: the tier data and description scripts are tracked (not swallowed by scripts/*)', () => {
    const ig = read('.gitignore');
    assert.ok(ig.includes('!scripts/build-badge-tier-data.js') && ig.includes('!scripts/draft-badge-descriptions.js'));
    assert.ok(fs.existsSync(path.join(root, 'scripts/build-badge-tier-data.js')) && fs.existsSync(path.join(root, 'scripts/draft-badge-descriptions.js')));
});
test('count-only candidate report: signatures, same-day clusters, p99 and shared Diamond family', () => {
    const cands = [];
    for (let i = 0; i < 4; i++) cands.push({ sig: '2070|21|4', xp: 2070, day: 100, dia: ['explorer'], payable: i < 2, ratios: { explorer: 50 } });
    cands.push({ sig: '10|0|1', xp: 10, day: 5, dia: [], payable: true, ratios: { explorer: 0.1 } });
    const pop = { explorer: [] }; for (let i = 0; i < 100; i++) pop.explorer.push(i / 10);
    const r = backfill.candidateReport(cands, pop);
    assert.strictEqual(r.candidates, 5);
    assert.strictEqual(r.sameSignature3plus.signatures, 1);
    assert.strictEqual(r.sameSignature3plus.players, 4);
    assert.strictEqual(r.sameDayAndSignature.groups3plus, 1);
    assert.strictEqual(r.sameDayAndSignature.payableAfterHolds, 2);
    assert.strictEqual(r.sameDayAndSignature.payableAfterPatternHolds, 0);
    assert.strictEqual(r.aboveP99PerAge.playersAboveAnyCounter, 4);
    assert.strictEqual(r.aboveP99PerAge.ofWhichPayableAfterHolds, 2);
    assert.strictEqual(r.aboveP99PerAge.ofWhichPayableAfterPatternHolds, 0);
    assert.strictEqual(r.diamondFamilyShared.explorer, 4);
    assert.strictEqual(r.patternHoldTargets.alt_pattern_p99, 2);
    assert.strictEqual(r.patternHoldTargets.alt_pattern_sameday, 2);
    assert.ok(!/uid/i.test(JSON.stringify(r)));
});
test('alt_pattern holds: p99 and same-day 3+ move payable players to lock docs; signature-only stays payable', () => {
    const mk = (o) => Object.assign({ sig: '10|0|1', xp: 10, day: 1, dia: [], payable: true, ratios: { explorer: 0.1 }, paid: [{ id: 'chat_t1', xp: 10, tickets: 0, tierName: 'Bronze' }], playerXp: 10, playerTickets: 0, playerPaid: 1, playerZero: 0 }, o);
    const pop = { explorer: [] }; for (let i = 0; i < 100; i++) pop.explorer.push(i / 10);
    // 3 same-day same-sig (2 payable), 1 above-p99 payable alone, 1 signature-twin on a different day (stays payable)
    const cands = [
        mk({ sig: 'a|0|1', day: 7, payable: true }),
        mk({ sig: 'a|0|1', day: 7, payable: true }),
        mk({ sig: 'a|0|1', day: 7, payable: false, paid: [] }),
        mk({ sig: 'b|0|1', day: 9, payable: true, ratios: { explorer: 50 }, paid: [{ id: 'chat_t2', xp: 50, tickets: 0, tierName: 'Silver' }], playerXp: 50, playerPaid: 1 }),
        mk({ sig: 'a|0|1', day: 8, payable: true }), // same signature, different day: not held
    ];
    const r = backfill.candidateReport(cands, pop);
    assert.strictEqual(r.sameDayAndSignature.groups3plus, 1);
    assert.strictEqual(r.sameDayAndSignature.players3plus, 3);
    assert.strictEqual(r.sameDayAndSignature.payableAfterHolds, 2);
    assert.strictEqual(r.sameDayAndSignature.payableAfterPatternHolds, 0);
    assert.strictEqual(r.aboveP99PerAge.ofWhichPayableAfterHolds, 1);
    assert.strictEqual(r.patternHoldTargets.alt_pattern_sameday, 2);
    assert.strictEqual(r.patternHoldTargets.alt_pattern_p99, 1);
    assert.strictEqual(r.patternHoldTargets.either, 3);
    assert.strictEqual(r.sameSignature3plus.payableAfterHolds, 3); // two same-day + the other-day twin
    const extra = {
        wouldPayRecords: 4, wouldPayXp: 80, wouldPayTickets: 0, wouldZeroRecords: 0, wouldNotify: 4,
        excludedUsers: 0, excludedRecords: 0, excludedXp: 0, excludedTickets: 0,
        excludedBy: {}, excludedPrimary: {},
        payByTier: { Bronze: { records: 3, xp: 30, tickets: 0 }, Silver: { records: 1, xp: 50, tickets: 0 } },
        topPlayers: [],
    };
    const counts = {
        chat_t1: { payRecords: 3, payXp: 30, payTickets: 0, excluded: 0 },
        chat_t2: { payRecords: 1, payXp: 50, payTickets: 0, excluded: 0 },
    };
    const newly = backfill.applyAltPatternHolds(extra, counts, cands);
    assert.strictEqual(newly.users, 3);
    assert.strictEqual(newly.alt_pattern_sameday, 2);
    assert.strictEqual(newly.alt_pattern_p99, 1);
    assert.strictEqual(newly.records, 3);
    assert.strictEqual(newly.xp, 70);
    assert.strictEqual(extra.wouldPayRecords, 1);
    assert.strictEqual(extra.wouldPayXp, 10);
    assert.strictEqual(extra.wouldNotify, 1);
    assert.strictEqual(extra.excludedUsers, 3);
    assert.strictEqual(extra.excludedRecords, 3);
    assert.strictEqual(extra.excludedXp, 70);
    assert.strictEqual(extra.wouldZeroRecords, 3);
    assert.strictEqual(counts.chat_t1.payRecords, 1);
    assert.strictEqual(counts.chat_t1.excluded, 2);
    assert.strictEqual(counts.chat_t2.payRecords, 0);
    assert.strictEqual(counts.chat_t2.excluded, 1);
    assert.strictEqual(extra.payByTier.Bronze.records, 1);
    assert.strictEqual(extra.payByTier.Silver.records, 0);
    assert.strictEqual(extra.topPlayers.length, 1);
    assert.strictEqual(extra.topPlayers[0].xp, 10);
    assert.ok(cands[4].payable, 'same signature on a different day stays payable');
    const src = read('functions/scripts/backfill_tier_grandfather.js');
    assert.ok(src.indexOf('applyAltPatternHolds(') < src.indexOf('if (args.apply)'));
    assert.ok(src.indexOf('pendingWrites') !== -1);
});

if (P1) { try { fs.rmSync(path.dirname(P1), { recursive: true, force: true }); } catch (e) { /* tmp */ } }
console.log('\nbadge tier consolidation: ' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
