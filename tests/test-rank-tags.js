// Top 10 / Top 25 / Top 50 rank tags: computed on the server from the all-time XP
// snapshot, mirrored to public_profiles, never writable or readable from client fields.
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

function rows(n) { const out = []; for (let i = 1; i <= n; i++) out.push({ uid: 'u' + i, rank: i }); return out; }

function fakeDb(users, state) {
    const writes = [];
    const stats = { lb_rank_tags: state ? { tags: state } : null };
    return {
        writes, stats,
        collection(name) {
            return {
                doc(id) {
                    return {
                        async get() { return { exists: !!stats[id], data: () => stats[id] }; },
                        async set(v) { stats[id] = v; },
                        async update(v) {
                            if (name === 'users' && !(id in users)) { const e = new Error('nf'); e.code = 5; throw e; }
                            writes.push({ uid: id, v: v });
                        }
                    };
                }
            };
        }
    };
}
const fakeAdmin = { firestore: { FieldValue: { delete: () => '__delete__' } } };

(async function () {
    await test('tiers: 1-10 top10, 11-25 top25, 26-50 top50, 51+ none', () => {
        assert.strictEqual(tags.tierForRank(1), 'top10');
        assert.strictEqual(tags.tierForRank(10), 'top10');
        assert.strictEqual(tags.tierForRank(11), 'top25');
        assert.strictEqual(tags.tierForRank(25), 'top25');
        assert.strictEqual(tags.tierForRank(26), 'top50');
        assert.strictEqual(tags.tierForRank(50), 'top50');
        assert.strictEqual(tags.tierForRank(51), null);
        assert.strictEqual(tags.tierForRank(0), null);
        assert.strictEqual(tags.tierForRank('x'), null);
    });

    await test('computeRankTags follows snapshot order, not any row field', () => {
        const r = rows(60);
        r[0].rank = 999; r[0].rankTag = 'top10'; r[55].rankTag = 'top10';
        const out = tags.computeRankTags(r);
        assert.strictEqual(Object.keys(out).length, 50);
        assert.strictEqual(out.u1, 'top10');
        assert.strictEqual(out.u11, 'top25');
        assert.strictEqual(out.u26, 'top50');
        assert.strictEqual(out.u51, undefined);
        assert.strictEqual(out.u56, undefined);
    });

    await test('plan writes only changes and clears dropped players', () => {
        const plan = tags.planRankTagWrites({ a: 'top10', b: 'top25', c: 'top50' }, { a: 'top10', b: 'top50', d: 'top25' });
        assert.deepStrictEqual(plan.set, { b: 'top25', c: 'top50' });
        assert.deepStrictEqual(plan.clear, ['d']);
    });

    await test('applyRankTags writes users.rankTag and clears dropped players', async () => {
        const users = { u1: 1, u2: 1, gone: 1 };
        const db = fakeDb(users, { u1: 'top25', gone: 'top10' });
        const res = await tags.applyRankTags(db, fakeAdmin, rows(2));
        assert.strictEqual(res.set, 2);
        assert.strictEqual(res.cleared, 1);
        const byUid = {}; db.writes.forEach((w) => { byUid[w.uid] = w.v.rankTag; });
        assert.strictEqual(byUid.u1, 'top10');
        assert.strictEqual(byUid.u2, 'top10');
        assert.strictEqual(byUid.gone, '__delete__');
        assert.deepStrictEqual(db.stats.lb_rank_tags.tags, { u1: 'top10', u2: 'top10' });
    });

    await test('an empty snapshot never clears anyone', async () => {
        const db = fakeDb({ a: 1 }, { a: 'top10' });
        const res = await tags.applyRankTags(db, fakeAdmin, []);
        assert.strictEqual(res.skipped, true);
        assert.strictEqual(db.writes.length, 0);
    });

    await test('a deleted user is skipped and dropped from the stored state', async () => {
        const db = fakeDb({ u1: 1 }, {});
        const res = await tags.applyRankTags(db, fakeAdmin, rows(2));
        assert.strictEqual(res.set, 1);
        assert.deepStrictEqual(db.stats.lb_rank_tags.tags, { u1: 'top10' });
    });

    await test('public mirror carries rankTag only for the three server values', () => {
        const pub = boardSnapshots.publicProfileOf({ rankTag: 'top25', username: 'a' }, ['username', 'rankTag']);
        assert.strictEqual(pub.rankTag, 'top25');
        const bad = boardSnapshots.publicProfileOf({ rankTag: 'top1', username: 'a' }, ['username', 'rankTag']);
        assert.strictEqual('rankTag' in bad, false);
    });

    await test('functions wire the tag run after an xpAll rebuild and mirror rankTag', () => {
        const index = read('functions/index.js');
        assert.ok(/PUBLIC_PROFILE_FIELDS = \[[\s\S]*?'rankTag'[\s\S]*?\];/.test(index));
        assert.ok(index.includes("profileTags.applyRankTags(db, admin, xpAll.doc.rows)"));
        assert.ok(index.includes("r.docId === 'lb_xp_alltime' && !r.skipped"));
        assert.ok(index.includes('profileTags.applyPublicTags(pub, data)'));
    });

    await test('rules: rankTag is server-only, shownTag is the only tag a client can write', () => {
        const rules = read('firestore.rules');
        const serverOnly = rules.slice(rules.indexOf('function userProfileServerOnlyKeys'), rules.indexOf('match /users/{userId} {'));
        assert.ok(serverOnly.includes("'rankTag'"));
        assert.ok(serverOnly.includes("'pvpBestStreak'"), 'pvpBestStreak lock (Phil\'s call, recommended)');
        const clientFields = rules.slice(rules.indexOf('function profileClientFields'), rules.indexOf('function userProfileServerOnlyKeys'));
        assert.ok(clientFields.includes("'shownTag'"));
        assert.strictEqual(clientFields.includes("'rankTag'"), false);
        assert.ok(rules.includes("'isAdmin', 'role', 'admin', 'rankTag'"));
    });

    await test('client rank tags come only from rankTag; message and extras fields cannot add one', () => {
        const src = read('utils.js');
        const a = src.indexOf('// ---- ID badges');
        const b = src.indexOf('// ---- end ID badges ----');
        const ctx = { window: { _idBadgeCache: {}, _idBadgeInflight: {} }, Date, Object, Array, String, isFinite };
        vm.runInNewContext(src.slice(a, b), ctx);
        const w = ctx.window;
        const labels = (p, e) => Array.from(w._idBadgesFromProfile(p, e)).map((x) => x.label).join('|');
        assert.strictEqual(labels({ rankTag: 'top10' }), 'TOP 10');
        assert.strictEqual(labels({ rankTag: 'top25' }), 'TOP 25');
        assert.strictEqual(labels({ rankTag: 'top50' }), 'TOP 50');
        assert.strictEqual(labels({ rankTag: 'top1' }), '');
        assert.strictEqual(labels({ rankTag: '<b>x</b>' }), '');
        assert.strictEqual(labels({ rankTag: 'constructor', role: '__proto__,constructor' }), '');
        assert.strictEqual(labels({ displayBadge: 'TOP 10', equippedBadge: 'top10', activeTitle: 'top10' }), '');
        assert.strictEqual(labels({}, { rankTag: 'top10' }), '');
        assert.strictEqual(labels({ rankTag: 'top25', role: 'artist' }), 'ARTIST|TOP 25');
    });

    await test('OFFICIAL is gone from the allowlist and from role parsing', () => {
        const src = read('utils.js');
        assert.strictEqual(/OFFICIAL/i.test(src.slice(src.indexOf('// ---- ID badges'), src.indexOf('// ---- end ID badges ----'))), false);
        const a = src.indexOf('// ---- ID badges');
        const b = src.indexOf('// ---- end ID badges ----');
        const ctx = { window: { _idBadgeCache: {}, _idBadgeInflight: {} }, Date, Object, Array, String, isFinite };
        vm.runInNewContext(src.slice(a, b), ctx);
        assert.strictEqual(ctx.window._idBadgesFromProfile({ role: 'official' }).length, 0);
    });

    await test('chat and profile call sites show the rank tag through the same chips', () => {
        assert.ok(read('global-chat.js').includes('_idBadgeSlotHtml'));
        assert.ok(read('messaging.js').includes('_idBadgesFromProfile'));
        assert.ok(read('utils.js').includes("rankTag: (doc && doc.exists) ? data.rankTag : prev.rankTag"));
    });

    console.log('\nrank tags: ' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
