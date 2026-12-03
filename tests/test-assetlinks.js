'use strict';
// Digital Asset Links file for the Android TWA.
// Run: node tests/test-assetlinks.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const file = path.join(root, '.well-known', 'assetlinks.json');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try {
        fn();
        console.log('✅ ' + name);
        passed++;
    } catch (e) {
        console.log('❌ ' + name + ': ' + e.message);
        failed++;
    }
}

test('assetlinks.json is a valid JSON array', function () {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(Array.isArray(data), 'expected a JSON array');
    assert.ok(data.length >= 1, 'expected at least one statement');
});

test('declares handle_all_urls for quest.bitcoineducation.app', function () {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    const hit = data.some(function (stmt) {
        const rel = stmt && stmt.relation;
        const target = stmt && stmt.target;
        const hasRel = Array.isArray(rel) && rel.indexOf('delegate_permission/common.handle_all_urls') !== -1;
        return hasRel && target
            && target.namespace === 'android_app'
            && target.package_name === 'quest.bitcoineducation.app';
    });
    assert.ok(hit, 'missing package_name or handle_all_urls relation');
});

console.log(passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
