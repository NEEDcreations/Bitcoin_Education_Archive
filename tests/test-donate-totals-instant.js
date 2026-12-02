#!/usr/bin/env node
'use strict';

// After donatePoints succeeds, the Donate XP screen must refresh community
// totals, the user's donated total, and Recent Donations from server data.
// The client must not invent those totals from the requested amount.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }

const quests = read('quests.js');
const ranking = read('ranking.js');
const fnIndex = read('functions/index.js');

let passed = 0;
let failed = 0;
const tests = [];
function test(name, fn) {
    tests.push({ name: name, fn: fn });
}

function extractFn(src, startMarker, endMarker) {
    const start = src.indexOf(startMarker);
    assert.ok(start !== -1, 'missing ' + startMarker);
    const end = src.indexOf(endMarker, start + startMarker.length);
    assert.ok(end !== -1, 'missing ' + endMarker);
    return src.slice(start, end);
}

test('submit paths refresh from the callable result and do not add the requested amount', function () {
    const donate = fnIndex.slice(fnIndex.indexOf('exports.donatePoints'), fnIndex.indexOf('exports.searchUsers'));
    assert.ok(donate.includes('pointsDonatedOut = newTotal'));
    assert.ok(donate.includes('totalDonatedOut ='));
    assert.ok(donate.includes('donationOut ='));
    assert.ok(donate.includes('pointsDonated: safePointsDonated'));
    assert.ok(donate.includes('totalDonated: safeTotalDonated'));
    assert.ok(donate.includes('donation: safeDonation'));

    assert.strictEqual(quests.includes('currentUser.pointsDonated = (currentUser.pointsDonated || 0) + amt'), false);
    assert.strictEqual(ranking.includes('currentUser.pointsDonated = (currentUser.pointsDonated || 0) + amt'), false);
    const qSubmit = extractFn(quests, 'window._submitCharityDonation = function()', 'window._charityThankYou = function');
    const rSubmit = extractFn(ranking, 'window._satsCharitySubmit = function()', 'Load referral stats if on data tab');
    assert.ok(qSubmit.includes('window._refreshDonateTotalsFromServer(data)'));
    assert.ok(rSubmit.includes('window._refreshDonateTotalsFromServer(data)'));
    assert.ok(qSubmit.includes('result.data') || qSubmit.includes('(result && result.data)'));
    assert.ok(rSubmit.includes('result.data') || rSubmit.includes('(result && result.data)'));
    assert.ok(!/\bpointsDonated\b[^\n]{0,40}\+\s*amt/.test(qSubmit));
    assert.ok(!/\bpointsDonated\b[^\n]{0,40}\+\s*amt/.test(rSubmit));
});

function makeEl(tag, attrs) {
    const el = {
        nodeType: 1,
        tagName: String(tag).toUpperCase(),
        id: '',
        attrs: {},
        children: [],
        parentNode: null,
        style: {},
        innerHTML: '',
        _text: '',
        get textContent() {
            if (this.children.length) return this.children.map(function (c) { return c.textContent; }).join('');
            return this._text || this.innerHTML.replace(/<[^>]+>/g, '');
        },
        set textContent(v) {
            this._text = String(v);
            this.innerHTML = String(v);
            this.children = [];
        },
        getAttribute: function (k) {
            return Object.prototype.hasOwnProperty.call(this.attrs, k) ? String(this.attrs[k]) : null;
        },
        setAttribute: function (k, v) {
            this.attrs[k] = String(v);
            if (k === 'id') this.id = String(v);
        },
        querySelector: function (sel) { return findAll(this, sel)[0] || null; },
        querySelectorAll: function (sel) { return findAll(this, sel); },
        appendChild: function (c) {
            if (c.parentNode) c.parentNode.removeChild(c);
            c.parentNode = this;
            this.children.push(c);
            return c;
        },
        insertBefore: function (c, ref) {
            if (c.parentNode) c.parentNode.removeChild(c);
            c.parentNode = this;
            const i = ref ? this.children.indexOf(ref) : -1;
            if (i >= 0) this.children.splice(i, 0, c);
            else this.children.push(c);
            return c;
        },
        removeChild: function (c) {
            const i = this.children.indexOf(c);
            if (i >= 0) { this.children.splice(i, 1); c.parentNode = null; }
            return c;
        }
    };
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
        if (k === 'text') el._text = String(attrs[k]);
        else el.setAttribute(k === 'className' ? 'class' : k, attrs[k]);
        if (k === 'id') el.id = attrs[k];
    });
    return el;
}

function matchSel(el, raw) {
    const sel = String(raw || '').trim();
    if (!sel) return false;
    if (sel.charAt(0) === '#') return el.id === sel.slice(1);
    const data = sel.match(/^\[([^\]]+)\]$/);
    if (data) {
        const body = data[1];
        const eq = body.indexOf('=');
        if (eq === -1) return el.getAttribute(body) !== null || Object.prototype.hasOwnProperty.call(el.attrs, body);
        const k = body.slice(0, eq).trim();
        const v = body.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
        return el.getAttribute(k) === v;
    }
    return false;
}

function walk(el, out) {
    out.push(el);
    (el.children || []).forEach(function (c) { walk(c, out); });
}

function findAll(root, selector) {
    const groups = String(selector).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    const found = [];
    groups.forEach(function (group) {
        const parts = group.split(/\s+/);
        let pool = [root];
        if (root._byId && group.charAt(0) === '#' && parts.length === 1) {
            const hit = root._byId[parts[0].slice(1)];
            if (hit) found.push(hit);
            return;
        }
        parts.forEach(function (part) {
            const next = [];
            pool.forEach(function (node) {
                const acc = [];
                walk(node, acc);
                acc.forEach(function (cand) {
                    if (cand !== node && matchSel(cand, part)) next.push(cand);
                    if (cand === root && matchSel(cand, part)) next.push(cand);
                });
                if (matchSel(node, part) && next.indexOf(node) === -1) next.push(node);
            });
            pool = next;
        });
        pool.forEach(function (el) { if (found.indexOf(el) === -1) found.push(el); });
    });
    return found;
}

function buildSandbox() {
    const byId = {};
    function register(el) { if (el.id) byId[el.id] = el; return el; }

    const pledgeTotal = register(makeEl('div', { id: 'charityPledgeTotal', text: '5,000 sats pledged' }));
    const pledgeSub = register(makeEl('div', { id: 'charityPledgeSub', text: '(5,000 XP donated by the community)' }));
    const hornetBar = register(makeEl('div', { id: 'charityHornetBar' }));
    hornetBar.style.width = '50%';
    const badgerBar = register(makeEl('div', { id: 'charityBadgerBar' }));
    badgerBar.style.width = '50%';
    const hornetLbl = register(makeEl('span', { id: 'charityHornetLbl', text: '0 XP (50%)' }));
    const badgerLbl = register(makeEl('span', { id: 'charityBadgerLbl', text: '0 XP (50%)' }));
    const una = register(makeEl('div', { id: 'charityUnattributed' }));
    una.style.display = 'none';
    const recentList = register(makeEl('div', { id: 'charityRecentList' }));
    const recentWrap = register(makeEl('div', { id: 'charityRecentWrapper' }));
    recentWrap.style.display = 'none';
    recentWrap.appendChild(recentList);

    const avail = makeEl('strong');
    avail.setAttribute('data-charity-avail', '');
    avail.textContent = '4,900 XP';
    const donSub = makeEl('span');
    donSub.setAttribute('data-charity-donated-sub', '');
    donSub.textContent = '(100 already donated)';
    const donateSection = register(makeEl('div', { id: 'charityDonateSection' }));
    donateSection.appendChild(avail);
    donateSection.appendChild(donSub);

    const settings = register(makeEl('div', { id: 'settingsModal' }));
    const satsAvail = makeEl('div');
    satsAvail.setAttribute('data-sats-charity-avail', '');
    satsAvail.textContent = '4900 XP';
    const donateBtn = makeEl('button');
    donateBtn.setAttribute('onclick', 'window._satsCharitySubmit()');
    settings.appendChild(satsAvail);
    settings.appendChild(donateBtn);

    const body = makeEl('body');
    [pledgeTotal, pledgeSub, hornetBar, badgerBar, hornetLbl, badgerLbl, una, recentWrap, donateSection, settings].forEach(function (el) {
        body.appendChild(el);
    });

    const document = {
        _byId: byId,
        body: body,
        getElementById: function (id) { return byId[id] || null; },
        querySelector: function (sel) { return findAll(body, sel)[0] || null; },
        querySelectorAll: function (sel) { return findAll(body, sel); },
        createElement: function (tag) { return makeEl(tag); }
    };

    const sandbox = {
        console: console,
        document: document,
        currentUser: {
            points: 5000,
            pointsClaimed: 0,
            pointsDonated: 100,
            pointsExchanged: 0,
            unclaimableXp: 0
        },
        window: null,
        escapeHtml: function (s) { return String(s || '').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
    };
    sandbox.window = sandbox;
    return sandbox;
}

function loadHelpers(sandbox) {
    const totals = extractFn(quests, 'function _patchCharityTotals() {', 'function _patchCharityRecent() {');
    const recentThroughRefresh = extractFn(quests, 'function _patchCharityRecent() {', 'function _renderCharityTab(body) {');
    const spendable = extractFn(quests, 'function _spendableXp(user) {', 'function _renderCharityTabInner(body) {');
    const code = (
        "'use strict';\n" +
        "var _charityStats = { totalDonated: 5000, factionTotals: { cyber_hornets: 2000, honey_badgers: 3000, no_faction: 0 } };\n" +
        "var _charityRecent = [];\n" +
        spendable + "\n" +
        totals + "\n" +
        recentThroughRefresh + "\n"
    );
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox, { filename: 'quests.js' });
    return sandbox;
}

test('applying the callable result updates community, user, and recent totals from server data', function () {
    const sandbox = loadHelpers(buildSandbox());
    const applied = sandbox.window._applyDonateServerResult({
        success: true,
        pointsDonated: 1100,
        totalDonated: 6000,
        factionTotals: { cyber_hornets: 3000, honey_badgers: 3000, no_faction: 0 },
        donation: { id: 'don1', username: 'Ada', faction: 'cyber_hornets', amount: 1000, anonymous: false }
    });
    assert.strictEqual(applied, true);
    assert.strictEqual(sandbox.currentUser.pointsDonated, 1100);
    assert.ok(sandbox.document.getElementById('charityPledgeTotal').innerHTML.indexOf('6,000') !== -1);
    assert.ok(sandbox.document.getElementById('charityPledgeSub').textContent.indexOf('6,000') !== -1);
    assert.ok(sandbox.document.getElementById('charityHornetLbl').textContent.indexOf('3,000') !== -1);
    const donatedSub = sandbox.document.getElementById('charityDonateSection').querySelector('[data-charity-donated-sub]');
    assert.ok(donatedSub.textContent.indexOf('1,100') !== -1);
    const recent = sandbox.document.getElementById('charityRecentList').innerHTML;
    assert.ok(recent.indexOf('Ada') !== -1);
    assert.ok(recent.indexOf('1,000') !== -1);
    const satsDon = sandbox.document.querySelector('[data-sats-donated-total]');
    assert.ok(satsDon, 'first settings donation should insert the donated total');
    assert.ok(satsDon.textContent.indexOf('1,100') !== -1);
});

test('_applyDonateServerResult ignores a payload with no server totals and does not use a local amount', function () {
    const sandbox = loadHelpers(buildSandbox());
    const before = sandbox.currentUser.pointsDonated;
    const applied = sandbox.window._applyDonateServerResult({ success: true, newBadges: [], bonusPts: 0, donationTicket: 0 });
    assert.strictEqual(applied, false);
    assert.strictEqual(sandbox.currentUser.pointsDonated, before);
    assert.ok(sandbox.document.getElementById('charityPledgeTotal').textContent.indexOf('5,000') !== -1);
    // A later server payload must win over any client amount the caller might have in scope.
    sandbox.window._applyDonateServerResult({ pointsDonated: 250, totalDonated: 5250, donation: { username: 'Ada', amount: 150, anonymous: false } });
    assert.strictEqual(sandbox.currentUser.pointsDonated, 250);
    assert.ok(sandbox.document.getElementById('charityPledgeTotal').innerHTML.indexOf('5,250') !== -1);
});

test('_refreshDonateTotalsFromServer prefers callable data and otherwise reads docs from the server', async function () {
    const sandbox = loadHelpers(buildSandbox());
    const used = await vm.runInContext('window._refreshDonateTotalsFromServer({ pointsDonated: 800, totalDonated: 5800, donation: { username: "Ada", amount: 700, anonymous: false } })', sandbox);
    assert.strictEqual(used, true);
    assert.strictEqual(sandbox.currentUser.pointsDonated, 800);
    assert.ok(sandbox.document.getElementById('charityPledgeTotal').innerHTML.indexOf('5,800') !== -1);

    const sandbox2 = loadHelpers(buildSandbox());
    const gets = [];
    sandbox2.auth = { currentUser: { uid: 'fixture-user' } };
    sandbox2.firebase = {
        firestore: function () {
            function wrap(path) {
                return {
                    doc: function (id) { return wrap(path + '/' + id); },
                    orderBy: function () { return this; },
                    limit: function () { return this; },
                    get: function (opts) {
                        gets.push({ path: path, source: opts && opts.source });
                        if (path === 'charity_stats/global') {
                            return Promise.resolve({
                                exists: true,
                                data: function () {
                                    return { totalDonated: 7000, factionTotals: { cyber_hornets: 4000, honey_badgers: 3000, no_faction: 0 } };
                                }
                            });
                        }
                        if (path === 'charity_donations') {
                            const docs = [{ data: function () { return { username: 'Bea', amount: 200, anonymous: false }; } }];
                            return Promise.resolve({
                                docs: docs,
                                forEach: function (fn) { docs.forEach(fn); }
                            });
                        }
                        if (path === 'users/fixture-user') {
                            return Promise.resolve({
                                exists: true,
                                data: function () { return { pointsDonated: 400, points: 5000 }; }
                            });
                        }
                        return Promise.resolve({ exists: false, data: function () { return {}; } });
                    }
                };
            }
            const api = {
                collection: function (name) { return wrap(name); }
            };
            return api;
        }
    };
    const fresh = await vm.runInContext('window._refreshDonateTotalsFromServer({ success: true })', sandbox2);
    assert.strictEqual(fresh, true);
    assert.ok(gets.some(function (g) { return g.path === 'charity_stats/global' && g.source === 'server'; }));
    assert.ok(gets.some(function (g) { return g.path === 'users/fixture-user' && g.source === 'server'; }));
    assert.strictEqual(sandbox2.currentUser.pointsDonated, 400);
    assert.ok(sandbox2.document.getElementById('charityPledgeTotal').innerHTML.indexOf('7,000') !== -1);
    assert.ok(sandbox2.document.getElementById('charityRecentList').innerHTML.indexOf('Bea') !== -1);
});

(async function main() {
    for (let i = 0; i < tests.length; i++) {
        try {
            await tests[i].fn();
            console.log('✅ ' + tests[i].name);
            passed++;
        } catch (e) {
            console.log('❌ ' + tests[i].name + ': ' + (e && e.stack ? e.stack : e));
            failed++;
        }
    }
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed > 0 ? 1 : 0);
})().catch(function (err) {
    console.error(err);
    process.exit(1);
});
