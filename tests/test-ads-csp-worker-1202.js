#!/usr/bin/env node
'use strict';
// seo-router AdSense / H5 CSP hosts (feat/ads-csp-worker-1202).
// These match live Worker v49 (Nov 28) and must stay in the repo so a
// later live deploy cannot drop them.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const workerSrc = fs.readFileSync(path.join(root, 'workers/seo-router/worker.js'), 'utf8');
const wrangler = fs.readFileSync(path.join(root, 'workers/seo-router/wrangler.toml'), 'utf8');

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++; }
}

function extract(fnName) {
    const start = workerSrc.indexOf('function ' + fnName);
    assert.ok(start !== -1, fnName + ' missing');
    let i = workerSrc.indexOf('{', start), depth = 0;
    for (; i < workerSrc.length; i++) {
        if (workerSrc[i] === '{') depth++;
        else if (workerSrc[i] === '}') {
            depth--;
            if (depth === 0) return workerSrc.slice(start, i + 1);
        }
    }
    throw new Error('unterminated ' + fnName);
}

const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(extract('buildCSP') + '\nthis.buildCSP = buildCSP;', sandbox);
const csp = sandbox.buildCSP('testnonce');
function directive(name) {
    const parts = csp.split(';').map(function (s) { return s.trim(); });
    const row = parts.find(function (s) { return s.split(/\s+/)[0] === name; });
    assert.ok(row, 'missing ' + name);
    return row;
}

const SCRIPT_HOSTS = [
    'https://pagead2.googlesyndication.com',
    'https://www.googletagservices.com',
    'https://adservice.google.com',
    'https://fundingchoicesmessages.google.com',
    'https://www.googleadservices.com',
    'https://securepubads.g.doubleclick.net',
    'https://ep1.adtrafficquality.google',
    'https://ep2.adtrafficquality.google'
];
const CONNECT_HOSTS = [
    'https://pagead2.googlesyndication.com',
    'https://googleads.g.doubleclick.net',
    'https://*.googlesyndication.com',
    'https://*.doubleclick.net',
    'https://adservice.google.com',
    'https://fundingchoicesmessages.google.com',
    'https://www.googleadservices.com',
    'https://ep1.adtrafficquality.google',
    'https://ep2.adtrafficquality.google'
];
const FRAME_HOSTS = [
    'https://acceptable.a-ads.com',
    'https://googleads.g.doubleclick.net',
    'https://tpc.googlesyndication.com',
    'https://pagead2.googlesyndication.com',
    'https://fundingchoicesmessages.google.com',
    'https://www.googleadservices.com',
    'https://*.safeframe.googlesyndication.com',
    'https://ep1.adtrafficquality.google',
    'https://ep2.adtrafficquality.google'
];

test('script-src lists every AdSense / H5 host, including the ones a one-label * cannot cover', function () {
    const row = directive('script-src');
    SCRIPT_HOSTS.forEach(function (h) {
        assert.ok(row.indexOf(h) !== -1, 'script-src missing ' + h);
    });
    // * matches one label: this host cannot rely on *.doubleclick.net.
    assert.ok(row.indexOf('https://securepubads.g.doubleclick.net') !== -1);
});

test('connect-src lists googleadservices and adtrafficquality (not covered by *.google.com)', function () {
    const row = directive('connect-src');
    CONNECT_HOSTS.forEach(function (h) {
        assert.ok(row.indexOf(h) !== -1, 'connect-src missing ' + h);
    });
});

test('frame-src lists safeframe wildcard, googleadservices, and adtrafficquality', function () {
    const row = directive('frame-src');
    FRAME_HOSTS.forEach(function (h) {
        assert.ok(row.indexOf(h) !== -1, 'frame-src missing ' + h);
    });
});

test('img-src already allows https and is unchanged', function () {
    const row = directive('img-src');
    assert.ok(row.indexOf('https:') !== -1);
    assert.ok(row.indexOf("'self'") !== -1);
});

test('live defaults stay on the live Pages origin, not staging', function () {
    assert.ok(workerSrc.indexOf("DEFAULT_PAGES_ORIGIN = 'https://bitcoin-quest.pages.dev'") !== -1);
    assert.ok(workerSrc.indexOf("DEFAULT_PRIMARY_ORIGIN = 'https://bitcoineducation.quest'") !== -1);
    vm.runInContext(
        "const DEFAULT_PRIMARY_ORIGIN = 'https://bitcoineducation.quest';\n" +
        "const DEFAULT_PAGES_ORIGIN = 'https://bitcoin-quest.pages.dev';\n" +
        extract('originConfig') + '\nthis.originConfig = originConfig;',
        sandbox
    );
    const live = sandbox.originConfig({});
    assert.strictEqual(live.pages, 'https://bitcoin-quest.pages.dev');
    assert.strictEqual(live.primary, 'https://bitcoineducation.quest');
    assert.strictEqual(live.proxyFirebase, true);
    assert.strictEqual(live.keepNoindex, false);
    const stg = sandbox.originConfig({
        PAGES_ORIGIN: 'https://bq-staging.pages.dev',
        PRIMARY_ORIGIN: 'https://dev.bitcoineducation.quest',
        PROXY_FIREBASE: '0',
        KEEP_NOINDEX: '1'
    });
    assert.strictEqual(stg.pages, 'https://bq-staging.pages.dev');
    assert.strictEqual(stg.primary, 'https://dev.bitcoineducation.quest');
    assert.strictEqual(stg.proxyFirebase, false);
    assert.strictEqual(stg.keepNoindex, true);
});

test('wrangler staging env is a separate Worker and does not name live seo-router routes', function () {
    assert.ok(wrangler.indexOf('name = "seo-router"') !== -1);
    assert.ok(wrangler.indexOf('[env.staging]') !== -1);
    assert.ok(wrangler.indexOf('name = "seo-router-staging"') !== -1);
    assert.ok(wrangler.indexOf('PAGES_ORIGIN = "https://bq-staging.pages.dev"') !== -1);
    assert.ok(wrangler.indexOf('PRIMARY_ORIGIN = "https://dev.bitcoineducation.quest"') !== -1);
    assert.ok(wrangler.indexOf('PROXY_FIREBASE = "0"') !== -1);
    assert.ok(wrangler.indexOf('KEEP_NOINDEX = "1"') !== -1);
    assert.ok(!/^\s*routes\s*=/m.test(wrangler), 'wrangler must not declare routes');
    assert.ok(!/^\s*pattern\s*=/m.test(wrangler), 'wrangler must not declare a route pattern');
    assert.ok(wrangler.indexOf('route = "bitcoineducation.quest') === -1);
});

test('staging does not proxy Firebase auth to the live project', function () {
    assert.ok(workerSrc.indexOf("path.startsWith('/__/auth/') && originConfig.current.proxyFirebase") !== -1);
    assert.ok(workerSrc.indexOf("path.startsWith('/__/firebase/') && originConfig.current.proxyFirebase") !== -1);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
