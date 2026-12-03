// Tag picker: the player chooses which earned tag shows. Stored as users.shownTag,
// mirrored only while held, lost tags fall back to none, and the picker fits 360px.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const tags = require('../functions/src/profileTags');
const boardSnapshots = require('../functions/src/boardSnapshots');
const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
let passed = 0, failed = 0;
async function test(name, fn) { try { await fn(); console.log('✅ ' + name); passed++; } catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; } }

const NOW = Date.parse('2026-12-03T12:00:00Z');
const FUTURE = NOW + 86400000;
const PAST = NOW - 86400000;

function loadClient(extra) {
    const src = read('utils.js');
    const a = src.indexOf('// ---- ID badges');
    const b = src.indexOf('// ---- end ID badges ----');
    const updates = [];
    const doc = { getElementById: () => null, querySelectorAll: () => [] };
    const ctx = Object.assign({
        window: { _idBadgeCache: {}, _idBadgeInflight: {} }, Date, Object, Array, String, isFinite,
        document: doc, updates,
        showToast: function () {},
        firebase: { firestore: { FieldValue: { delete: () => '__delete__' } } }
    }, extra || {});
    vm.runInNewContext(src.slice(a, b), ctx);
    return ctx;
}
const labels = (list) => Array.from(list).map((x) => x.label).join('|');

(async function () {
    await test('server: valid pick mirrors, unset stays unset', () => {
        assert.strictEqual(tags.validShownTag({ rankTag: 'top25', shownTag: 'rank' }, NOW), 'rank');
        assert.strictEqual(tags.validShownTag({ role: 'artist', shownTag: 'id' }, NOW), 'id');
        assert.strictEqual(tags.validShownTag({ isAdmin: true, shownTag: 'id' }, NOW), 'id');
        assert.strictEqual(tags.validShownTag({ coreContributorUntil: FUTURE, shownTag: 'core' }, NOW), 'core');
        assert.strictEqual(tags.validShownTag({ rankTag: 'top10', shownTag: 'none' }, NOW), 'none');
        assert.strictEqual(tags.validShownTag({ rankTag: 'top10' }, NOW), undefined);
        assert.strictEqual(tags.validShownTag({ rankTag: 'top10', shownTag: '' }, NOW), undefined);
    });

    await test('server: a tag the player does not hold falls back to none', () => {
        assert.strictEqual(tags.validShownTag({ shownTag: 'rank' }, NOW), 'none');
        assert.strictEqual(tags.validShownTag({ rankTag: 'top50', shownTag: 'id' }, NOW), 'none');
        assert.strictEqual(tags.validShownTag({ role: 'artist', shownTag: 'core' }, NOW), 'none');
        assert.strictEqual(tags.validShownTag({ coreContributorUntil: PAST, shownTag: 'core' }, NOW), 'none');
        assert.strictEqual(tags.validShownTag({ role: 'owner', shownTag: 'id' }, NOW), 'none');
        assert.strictEqual(tags.validShownTag({ rankTag: 'top10', shownTag: 'admin' }, NOW), 'none');
        assert.strictEqual(tags.validShownTag({ rankTag: 'top10', shownTag: { x: 1 } }, NOW), 'none');
    });

    await test('server: losing the rank tag flips the public pick to none', () => {
        const held = boardSnapshots.publicProfileOf({ rankTag: 'top25', shownTag: 'rank' }, ['rankTag']);
        assert.strictEqual(held.shownTag, 'rank');
        const lost = boardSnapshots.publicProfileOf({ shownTag: 'rank' }, ['rankTag']);
        assert.strictEqual(lost.shownTag, 'none');
        assert.strictEqual('rankTag' in lost, false);
    });

    await test('server: shownTag is not copied raw into public_profiles', () => {
        const index = read('functions/index.js');
        const list = index.slice(index.indexOf('const PUBLIC_PROFILE_FIELDS = ['), index.indexOf('const lbDirtyStampAt'));
        assert.strictEqual(/'shownTag'\s*[,\]]/.test(list.replace(/\/\/.*$/gm, '')), false);
        assert.ok(index.includes('profileTags.applyPublicTags(pub, data)'));
    });

    await test('rules: shownTag is client-writable only as id, rank, core, or none', () => {
        const rules = read('firestore.rules');
        assert.ok(rules.includes("request.resource.data.shownTag in ['id', 'rank', 'core', 'none']"));
        const clientFields = rules.slice(rules.indexOf('function profileClientFields'), rules.indexOf('function userProfileServerOnlyKeys'));
        assert.ok(clientFields.includes("'shownTag'"));
    });

    await test('client: shownTag filters the chips; missing shows everything held', () => {
        const w = loadClient().window;
        const p = { role: 'artist', rankTag: 'top25', coreContributorUntil: FUTURE };
        assert.strictEqual(labels(w._idBadgesFromProfile(p, { now: NOW })), 'ARTIST|🔧 Core Contributor|TOP 25');
        assert.strictEqual(labels(w._idBadgesFromProfile(Object.assign({ shownTag: 'rank' }, p), { now: NOW })), 'TOP 25');
        assert.strictEqual(labels(w._idBadgesFromProfile(Object.assign({ shownTag: 'id' }, p), { now: NOW })), 'ARTIST');
        assert.strictEqual(labels(w._idBadgesFromProfile(Object.assign({ shownTag: 'core' }, p), { now: NOW })), '🔧 Core Contributor');
        assert.strictEqual(labels(w._idBadgesFromProfile(Object.assign({ shownTag: 'none' }, p), { now: NOW })), '');
        assert.strictEqual(labels(w._idBadgesFromProfile(Object.assign({ shownTag: 'bogus' }, p), { now: NOW })), '');
    });

    await test('client: the message-level core fallback respects the pick', () => {
        const w = loadClient().window;
        assert.strictEqual(labels(w._idBadgesFromProfile({ shownTag: 'none' }, { hasCoreContributor: true })), '');
        assert.strictEqual(labels(w._idBadgesFromProfile({}, { hasCoreContributor: true })), '🔧 Core Contributor');
    });

    await test('picker lists only held tags, plus everything and none', () => {
        const w = loadClient().window;
        const html = w._shownTagSettingsHtml({ role: 'artist', rankTag: 'top50' });
        ['all', 'id', 'rank', 'none'].forEach((v) => assert.ok(html.includes("data-shown-tag=\"" + v + "\""), v));
        assert.strictEqual(html.includes('data-shown-tag="core"'), false);
        const none = w._shownTagSettingsHtml({});
        assert.strictEqual(none.includes('data-shown-tag'), false);
        assert.ok(/Top 50/.test(none));
    });

    await test('picker marks the current pick and defaults to everything', () => {
        const w = loadClient().window;
        const html = w._shownTagSettingsHtml({ rankTag: 'top10', shownTag: 'rank' });
        assert.ok(/data-shown-tag="rank" aria-pressed="true"/.test(html));
        assert.ok(/data-shown-tag="all" aria-pressed="false"/.test(html));
        assert.ok(/data-shown-tag="all" aria-pressed="true"/.test(w._shownTagSettingsHtml({ rankTag: 'top10' })));
    });

    await test('picker fits 360px: full-width wrapping rows, 44px targets, no fixed widths', () => {
        const w = loadClient().window;
        const html = w._shownTagSettingsHtml({ role: 'artist', rankTag: 'top50', coreContributorUntil: FUTURE });
        assert.ok(html.includes('min-height:44px'));
        assert.ok(html.includes('width:100%'));
        assert.ok(html.includes('box-sizing:border-box'));
        assert.ok(html.includes('flex-wrap:wrap'));
        assert.strictEqual(/width:\s*(\d{3,})px/.test(html), false);
    });

    await test('setShownTag writes only a held pick and deletes the field for everything', async () => {
        const updates = [];
        const user = { role: 'artist', rankTag: 'top25' };
        const ctx = loadClient({
            auth: { currentUser: { uid: 'me', isAnonymous: false } },
            currentUser: user,
            db: { collection: (c) => ({ doc: (id) => ({ update: (v) => { updates.push({ c, id, v }); return Promise.resolve(); } }) }) }
        });
        const w = ctx.window;
        assert.strictEqual(await w.setShownTag('core'), false, 'not held');
        assert.strictEqual(await w.setShownTag('admin'), false, 'not a value');
        assert.strictEqual(updates.length, 0);
        assert.strictEqual(await w.setShownTag('rank'), true);
        assert.strictEqual(JSON.stringify(updates[0]), JSON.stringify({ c: 'users', id: 'me', v: { shownTag: 'rank' } }));
        assert.strictEqual(user.shownTag, 'rank');
        assert.strictEqual(await w.setShownTag('none'), true);
        assert.strictEqual(user.shownTag, 'none');
        assert.strictEqual(await w.setShownTag('all'), true);
        assert.strictEqual(updates[2].v.shownTag, '__delete__');
        assert.strictEqual('shownTag' in user, false);
    });

    await test('setShownTag rolls back and reports when the save fails', async () => {
        const user = { rankTag: 'top10', shownTag: 'rank' };
        const ctx = loadClient({
            auth: { currentUser: { uid: 'me', isAnonymous: false } },
            currentUser: user,
            db: { collection: () => ({ doc: () => ({ update: () => Promise.reject(new Error('denied')) }) }) }
        });
        assert.strictEqual(await ctx.window.setShownTag('none'), false);
        assert.strictEqual(user.shownTag, 'rank');
    });

    await test('guests cannot set a tag', async () => {
        const ctx = loadClient({ auth: { currentUser: { uid: 'g', isAnonymous: true } }, currentUser: {}, db: {} });
        assert.strictEqual(await ctx.window.setShownTag('none'), false);
    });

    await test('settings renders the picker above Public Profile', () => {
        const r = read('ranking.js');
        const at = r.indexOf('window._shownTagSettingsHtml(currentUser)');
        assert.ok(at > 0);
        assert.ok(at < r.indexOf('📝 Public Profile</div>'));
    });

    console.log('\nshown tag: ' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
