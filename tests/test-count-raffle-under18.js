#!/usr/bin/env node
'use strict';
// scripts/count-raffle-under18.js is read-only and prints counts only.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const script = require(path.join(root, 'scripts', 'count-raffle-under18'));

let passed = 0;
let failed = 0;
// Tests share console and process.exit stubs, so they run one at a time.
let chain = Promise.resolve();
function test(name, fn) {
    chain = chain.then(function () {
        return Promise.resolve().then(fn).then(function () {
            passed++;
            console.log('  ok  ' + name);
        }).catch(function (e) {
            failed++;
            console.log('  FAIL ' + name + ': ' + (e && e.stack ? e.stack : e));
        });
    });
}

const SECRET_UID = 'fixture-account-one';
const SECRET_NAME = 'SecretUsernameXYZ';
const SECRET_MAIL = 'secret.person@example.com';
const users = {};
users[SECRET_UID] = { raffleEntries: 4, ageUnder18: true, guardianOk: true, username: SECRET_NAME, email: SECRET_MAIL };
users.u2 = { raffleEntries: 6, ageUnder18: true };
users.u3 = { raffleEntries: 10 };                                  // no answer
users.u4 = { raffleEntries: 1, over18: false };                    // no answer
users.u5 = { raffleEntries: 30, over18: true, ageConfirmed18: true };
users.u6 = { raffleEntries: 5, isMinor: true, over18: true };      // Kids
users.u7 = { raffleEntries: 2, over18: true, ageConfirmBlocked: true };
users.u8 = { raffleEntries: 0, ageUnder18: true };                 // no entries, ignored

function fakeAdmin(log) {
    const writeNames = ['set', 'update', 'delete', 'add', 'create', 'batch', 'runTransaction', 'bulkWriter'];
    function guard(obj) {
        return new Proxy(obj, {
            get: function (t, k) {
                if (writeNames.indexOf(k) !== -1) throw new Error('WRITE ATTEMPTED: ' + String(k));
                return t[k];
            },
        });
    }
    const db = guard({
        collection: function (name) {
            assert.strictEqual(name, 'users');
            const q = guard({
                where: function (f, op, v) { log.push(['where', f, op, v]); return q; },
                select: function () { log.push(['select'].concat(Array.prototype.slice.call(arguments))); return q; },
                get: async function () {
                    const docs = Object.keys(users).filter(function (k) { return users[k].raffleEntries > 0; }).map(function (k) {
                        return { id: k, data: function () { return Object.assign({}, users[k]); } };
                    });
                    return { docs: docs, size: docs.length };
                },
            });
            return q;
        },
    });
    return { getApps: function () { return [{}]; }, firestore: function () { return db; } };
}

function capture(fn) {
    const lines = [];
    const orig = console.log;
    console.log = function () { lines.push(Array.prototype.slice.call(arguments).join(' ')); };
    return Promise.resolve().then(fn).then(function (r) { console.log = orig; return { out: lines.join('\n'), result: r }; }, function (e) { console.log = orig; throw e; });
}

test('counts accounts and entries per group, and ignores accounts with no entries', async function () {
    const log = [];
    const got = await capture(function () { return script.main(['--project=bq-test-proj'], { admin: fakeAdmin(log) }); });
    const c = got.result.counts;
    assert.deepStrictEqual(c.withEntries, { accounts: 7, entries: 58 });
    assert.deepStrictEqual(c.under18, { accounts: 2, entries: 10 });
    assert.deepStrictEqual(c.noAnswer, { accounts: 2, entries: 11 });
    assert.deepStrictEqual(c.kids, { accounts: 1, entries: 5 });
    assert.deepStrictEqual(c.blocked, { accounts: 1, entries: 2 });
    assert.deepStrictEqual(c.confirmed18, { accounts: 1, entries: 30 });
    assert.deepStrictEqual(c.barredTotal, { accounts: 6, entries: 28 });
    assert.strictEqual(got.result.readOnly, true);
});

test('prints counts only: no uid, username or email anywhere in the output', async function () {
    const got = await capture(function () { return script.main(['--project=bq-test-proj'], { admin: fakeAdmin([]) }); });
    [SECRET_UID, SECRET_NAME, SECRET_MAIL, 'u2', '"id"', 'uid'].forEach(function (s) {
        assert.strictEqual(got.out.indexOf(s), -1, 'output must not contain ' + s);
    });
    const parsed = JSON.parse(got.out);
    assert.deepStrictEqual(Object.keys(parsed).sort(), ['counts', 'project', 'readOnly']);
});

test('reads with a field mask limited to the age fields and entry count, and never writes', async function () {
    const log = [];
    await capture(function () { return script.main(['--project=bq-test-proj'], { admin: fakeAdmin(log) }); });
    const sel = log.filter(function (l) { return l[0] === 'select'; })[0];
    assert.ok(sel, 'select used');
    const fields = sel.slice(1);
    assert.ok(fields.indexOf('raffleEntries') !== -1 && fields.indexOf('over18') !== -1 && fields.indexOf('ageUnder18') !== -1);
    ['username', 'email', 'displayName', 'lightningAddress'].forEach(function (f) { assert.strictEqual(fields.indexOf(f), -1, f); });
    // The proxy throws on any write method, so reaching here means none was called.
});

test('refuses any write flag or unknown flag, and a missing project', async function () {
    const origExit = process.exit;
    const origErr = console.error;
    const flags = [['--apply'], ['--write'], ['--confirm=YES'], ['--refund'], ['--reset'], ['--delete'], ['--fix'], ['--dry-run=false'], ['--project=bq-test-proj', '--apply'], ['--project=bq-test-proj', '--apply', '--confirm=RAFFLE']];
    for (const argv of flags) {
        let code = null;
        process.exit = function (c) { code = c; throw new Error('exit ' + c); };
        console.error = function () {};
        const log = [];
        try { await script.main(argv, { admin: fakeAdmin(log) }); } catch (e) { /* exit stub */ }
        process.exit = origExit; console.error = origErr;
        assert.strictEqual(code, 2, 'must refuse: ' + argv.join(' '));
        assert.strictEqual(log.length, 0, 'must not read before refusing: ' + argv.join(' '));
    }
    let code = null;
    process.exit = function (c) { code = c; throw new Error('exit'); };
    console.error = function () {};
    try { await script.main([], { admin: fakeAdmin([]) }); } catch (e) { /* exit stub */ }
    process.exit = origExit; console.error = origErr;
    assert.strictEqual(code, 2, 'no project refuses');
});

test('source has no write calls and uses the shared 18+ helper', function () {
    const src = fs.readFileSync(path.join(root, 'scripts', 'count-raffle-under18.js'), 'utf8');
    const code = src.split('\n').filter(function (l) { return !/^\s*(\/\/|\*|\/\*)/.test(l); }).join('\n');
    ['.set(', '.update(', '.delete(', '.add(', '.batch(', 'runTransaction', 'bulkWriter', '.create('].forEach(function (w) {
        assert.strictEqual(code.indexOf(w), -1, 'must not call ' + w);
    });
    assert.ok(src.indexOf("require('../functions/src/age18Sats')") !== -1);
    assert.ok(src.indexOf('console.log(JSON.stringify(out, null, 2))') !== -1);
});

chain.then(function () {
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
});
