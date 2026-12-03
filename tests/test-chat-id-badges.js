// Official ID badge chips in chat and on profiles, from server-set role fields only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let passed = 0, failed = 0;
function test(name, fn) { try { fn(); console.log('✅ ' + name); passed++; } catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; } }

function loadHelpers() {
    const src = read('utils.js');
    const a = src.indexOf('// ---- ID badges');
    const b = src.indexOf('// ---- end ID badges ----');
    assert.ok(a !== -1 && b > a, 'ID badge helper bounds');
    const windowObj = { _idBadgeCache: Object.create(null), _idBadgeInflight: Object.create(null) };
    const ctx = { window: windowObj, Date: Date, Object: Object, Array: Array, String: String, isFinite: isFinite };
    vm.runInNewContext(src.slice(a, b + '// ---- end ID badges ----'.length), ctx);
    return ctx;
}
function labelsOf(badges) {
    return Array.from(badges || []).map((b) => String(b.label)).join('|');
}
function idsOf(badges) {
    return Array.from(badges || []).map((b) => String(b.id)).join('|');
}

test('allowlisted roles and isAdmin become one chip each', () => {
    const ctx = loadHelpers();
    const badges = ctx.window._idBadgesFromProfile({ role: 'ARTIST,support', isAdmin: true });
    assert.strictEqual(labelsOf(badges), 'ADMIN|SUPPORT|ARTIST');
});

test('admin boolean and role=admin do not double the ADMIN chip', () => {
    const ctx = loadHelpers();
    const badges = ctx.window._idBadgesFromProfile({ role: 'admin', admin: true, isAdmin: true });
    assert.strictEqual(badges.filter((b) => b.id === 'admin').length, 1);
    assert.strictEqual(badges[0].label, 'ADMIN');
});

test('current-user admin claim is accepted as a server claim fallback', () => {
    const ctx = loadHelpers();
    const badges = ctx.window._idBadgesFromProfile({}, { isAdminClaim: true });
    assert.strictEqual(badges[0].label, 'ADMIN');
});

test('unknown or hostile role strings are ignored', () => {
    const ctx = loadHelpers();
    const badges = ctx.window._idBadgesFromProfile({
        role: 'hacked<script>alert(1)</script>,superadmin,owner'
    });
    assert.strictEqual(labelsOf(badges), '');
});

test('client-writable profile fields are not a role source', () => {
    const ctx = loadHelpers();
    const badges = ctx.window._idBadgesFromProfile({
        displayBadge: 'admin',
        equippedBadge: 'artist',
        artistProfile: { stageName: 'Admin' },
        activeTitle: 'core_contributor',
        visibleBadges: ['admin']
    });
    assert.strictEqual(labelsOf(badges), '');
});

test('coreContributorUntil in the future shows Core Contributor; past does not', () => {
    const ctx = loadHelpers();
    const now = 1_700_000_000_000;
    const live = ctx.window._idBadgesFromProfile({ coreContributorUntil: now + 60_000 }, { now: now });
    const expired = ctx.window._idBadgesFromProfile({ coreContributorUntil: now - 1 }, { now: now });
    assert.strictEqual(live.length, 1);
    assert.ok(live[0].label.indexOf('Core Contributor') !== -1);
    assert.strictEqual(labelsOf(expired), '');
});

test('rules-checked hasCoreContributor is a fallback when the until field is missing', () => {
    const ctx = loadHelpers();
    const badges = ctx.window._idBadgesFromProfile({}, { hasCoreContributor: true });
    assert.strictEqual(badges.length, 1);
    assert.ok(badges[0].label.indexOf('Core Contributor') !== -1);
    const both = ctx.window._idBadgesFromProfile({ coreContributorUntil: Date.now() + 10000 }, { hasCoreContributor: true });
    assert.strictEqual(both.filter((b) => b.id === 'core').length, 1);
});

test('chip HTML uses the existing compact chip style and escapes labels', () => {
    const ctx = loadHelpers();
    const html = ctx.window._idBadgeChipsHtml(ctx.window._idBadgesFromProfile({ role: 'artist', isAdmin: true }));
    assert.ok(html.indexOf('padding:1px 6px') !== -1);
    assert.ok(html.indexOf('font-size:0.62rem') !== -1);
    assert.ok(html.indexOf('border-radius:8px') !== -1);
    assert.ok(html.indexOf('ADMIN') !== -1);
    assert.ok(html.indexOf('ARTIST') !== -1);
    assert.ok(!html.includes('<script'));
    const slot = ctx.window._idBadgeSlotHtml('uid_abc', { hasCoreContributor: true });
    assert.ok(slot.indexOf('data-id-badges-uid="uid_abc"') !== -1);
    assert.ok(slot.indexOf('data-id-badges-core="1"') !== -1);
    assert.ok(slot.indexOf('flex-wrap:wrap') !== -1);
    assert.ok(slot.indexOf('max-width:100%') !== -1);
    assert.strictEqual(ctx.window._idBadgeSlotHtml('nacho-bot'), '');
    assert.strictEqual(ctx.window._idBadgeSlotHtml('system'), '');
});

test('global chat and DMs wire the chips; titles stay off chat names', () => {
    const chat = read('global-chat.js');
    const start = chat.indexOf('function renderChatMessages');
    const end = chat.indexOf('window.loadEarlierMessages');
    const render = chat.slice(start, end);
    assert.ok(render.includes('window._idBadgeSlotHtml(m.uid'));
    assert.ok(render.includes('hasCoreContributor: !!m.hasCoreContributor'));
    assert.ok(render.includes('window._idBadgeFill(el)'));
    assert.ok(!/activeTitle|TITLE_DEFS/.test(render), 'player titles must not be added to chat names');
    const ms = read('messaging.js');
    assert.ok(ms.includes("window._idBadgeSlotHtml(otherUid)"));
    assert.ok(ms.includes('window._idBadgeFill(_dmWin)'));
    assert.ok(ms.includes('window._idBadgesFromProfile('));
    assert.ok(ms.includes('bq-title-tip'));
});

test('public_profiles mirrors the server-only role fields, and rules still block client writes', () => {
    const index = read('functions/index.js');
    const fields = index.slice(index.indexOf('const PUBLIC_PROFILE_FIELDS'), index.indexOf('const lbDirtyStampAt'));
    ['role', 'isAdmin', 'admin', 'coreContributorUntil'].forEach(function (name) {
        assert.ok(fields.includes("'" + name + "'"), name);
    });
    const rules = read('firestore.rules');
    const blocked = rules.slice(rules.indexOf('function profileUpdateBlocked()'), rules.indexOf('function profileShapeOk()'));
    assert.ok(blocked.includes("'isAdmin'") && blocked.includes("'role'") && blocked.includes("'admin'"));
    const serverKeys = rules.slice(rules.indexOf('function userProfileServerOnlyKeys()'), rules.indexOf('match /users/{userId}'));
    assert.ok(serverKeys.includes("'coreContributorUntil'"));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
