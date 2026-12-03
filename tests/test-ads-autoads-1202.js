#!/usr/bin/env node
'use strict';
// Auto ads hardening on feat/ad-level-up-1202: strip overlay artifacts,
// pause requests, reload when the account becomes restricted after the
// AdSense script has loaded, and hide/restore overlays while chat, menus,
// or the quest modal are open.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

function makeDocument() {
    const byId = Object.create(null);

    function walk(node, acc) {
        acc.push(node);
        const kids = node.childNodes || node.children || [];
        for (let i = 0; i < kids.length; i++) walk(kids[i], acc);
        return acc;
    }

    function attrVal(node, name) {
        if (typeof node.getAttribute === 'function') return node.getAttribute(name);
        return null;
    }

    function matchOne(node, sel) {
        sel = String(sel).trim();
        if (!sel) return false;
        if (sel.charAt(0) === '#') return node.id === sel.slice(1);
        let rest = sel;
        let tag = null;
        const tagM = rest.match(/^([a-zA-Z][\w-]*)/);
        if (tagM) {
            tag = tagM[1].toUpperCase();
            rest = rest.slice(tagM[1].length);
        }
        if (tag && String(node.tagName || '').toUpperCase() !== tag) return false;
        while (rest) {
            if (rest.charAt(0) === '.') {
                const m = rest.match(/^\.([\w-]+)/);
                if (!m) return false;
                const cls = (node.className || '') + '';
                if ((' ' + cls + ' ').indexOf(' ' + m[1] + ' ') < 0) return false;
                rest = rest.slice(m[0].length);
                continue;
            }
            if (rest.charAt(0) === '[') {
                const m = rest.match(/^\[([^\]]+)\]/);
                if (!m) return false;
                const body = m[1];
                rest = rest.slice(m[0].length);
                const contains = body.match(/^([\w-]+)\*=["']([^"']*)["']$/);
                const starts = body.match(/^([\w-]+)\^=["']([^"']*)["']$/);
                const eq = body.match(/^([\w-]+)=["']([^"']*)["']$/);
                if (contains) {
                    const val = attrVal(node, contains[1]) || (contains[1] === 'src' ? node.src : '') || '';
                    if (String(val).indexOf(contains[2]) === -1) return false;
                } else if (starts) {
                    const val = attrVal(node, starts[1]) || (starts[1] === 'id' ? node.id : '') || '';
                    if (String(val).indexOf(starts[2]) !== 0) return false;
                } else if (eq) {
                    const val = attrVal(node, eq[1]);
                    if (String(val) !== eq[2]) return false;
                } else {
                    if (attrVal(node, body) == null && !(body === 'id' && node.id)) return false;
                }
                continue;
            }
            if (rest.indexOf(':not(') === 0) {
                const m = rest.match(/^:not\(([^)]+)\)/);
                if (!m) return false;
                if (matchOne(node, m[1])) return false;
                rest = rest.slice(m[0].length);
                continue;
            }
            return false;
        }
        return true;
    }

    function qAll(rootNode, sel) {
        const parts = String(sel).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
        const acc = [];
        const nodes = walk(rootNode, []);
        for (let i = 0; i < nodes.length; i++) {
            for (let p = 0; p < parts.length; p++) {
                if (matchOne(nodes[i], parts[p])) {
                    acc.push(nodes[i]);
                    break;
                }
            }
        }
        return acc;
    }

    function createEl(tag) {
        const attrs = Object.create(null);
        const children = [];
        const node = {
            tagName: String(tag).toUpperCase(),
            nodeType: 1,
            id: '',
            className: '',
            hidden: false,
            src: '',
            parentNode: null,
            children: children,
            childNodes: children,
            style: { display: '', visibility: '' },
            classList: {
                contains: function (c) {
                    return (' ' + node.className + ' ').indexOf(' ' + c + ' ') >= 0;
                },
                add: function (c) {
                    if (!this.contains(c)) node.className = (node.className + ' ' + c).trim();
                },
                remove: function (c) {
                    node.className = node.className.split(/\s+/).filter(function (x) { return x && x !== c; }).join(' ');
                },
                toggle: function (c, on) {
                    if (on === true) this.add(c);
                    else if (on === false) this.remove(c);
                    else if (this.contains(c)) this.remove(c);
                    else this.add(c);
                }
            },
            setAttribute: function (k, v) {
                const key = String(k);
                attrs[key.toLowerCase()] = String(v);
                if (key.toLowerCase() === 'id') {
                    node.id = String(v);
                    byId[node.id] = node;
                }
                if (key.toLowerCase() === 'src') node.src = String(v);
                if (key === 'class' || key === 'className') node.className = String(v);
                if (key === 'hidden') node.hidden = String(v) !== 'false';
            },
            getAttribute: function (k) {
                const key = String(k).toLowerCase();
                if (key === 'id') return node.id || null;
                if (key === 'src') return node.src || (attrs.src != null ? attrs.src : null);
                if (key === 'class') return node.className || null;
                return attrs[key] != null ? attrs[key] : null;
            },
            removeAttribute: function (k) {
                const key = String(k).toLowerCase();
                delete attrs[key];
                if (key === 'hidden') node.hidden = false;
            },
            appendChild: function (ch) {
                ch.parentNode = node;
                children.push(ch);
                if (ch.id) byId[ch.id] = ch;
                return ch;
            },
            removeChild: function (ch) {
                const i = children.indexOf(ch);
                if (i >= 0) children.splice(i, 1);
                ch.parentNode = null;
                if (ch.id && byId[ch.id] === ch) delete byId[ch.id];
            },
            querySelector: function (sel) { return qAll(node, sel)[0] || null; },
            querySelectorAll: function (sel) { return qAll(node, sel); }
        };
        return node;
    }

    const documentElement = createEl('html');
    const head = createEl('head');
    const body = createEl('body');
    documentElement.appendChild(head);
    documentElement.appendChild(body);

    return {
        readyState: 'complete',
        documentElement: documentElement,
        head: head,
        body: body,
        getElementById: function (id) { return byId[id] || null; },
        getElementsByTagName: function (tag) {
            tag = String(tag).toUpperCase();
            return qAll(documentElement, tag);
        },
        querySelector: function (sel) { return qAll(documentElement, sel)[0] || null; },
        querySelectorAll: function (sel) { return qAll(documentElement, sel); },
        createElement: function (tag) { return createEl(tag); },
        addEventListener: function () {}
    };
}

function loadAds(opts) {
    opts = opts || {};
    const document = opts.document || makeDocument();
    const reloads = [];
    const sandbox = {
        console, Date, Math, Intl, Uint8Array, Number, String, Boolean, Array, Object, JSON, Promise, isFinite,
        module: { exports: {} },
        exports: {},
        BQ_ADS_NO_BOOT: true,
        BQ_ADS_TEST_EXPORTS: true,
        process: { versions: { node: process.versions.node } },
        localStorage: {
            getItem: function () { return null; },
            setItem: function () {},
            removeItem: function () {}
        },
        sessionStorage: {
            getItem: function () { return null; },
            setItem: function () {},
            removeItem: function () {}
        },
        firebase: undefined,
        currentUser: null,
        currentPage: 'learning-quests',
        location: {
            pathname: '/',
            reload: function () { reloads.push(1); }
        },
        document: document,
        window: undefined,
        MutationObserver: undefined,
        setTimeout: undefined,
        setInterval: undefined
    };
    sandbox.global = sandbox;
    sandbox.root = sandbox;
    sandbox.window = sandbox;
    vm.runInNewContext(fs.readFileSync(path.join(root, 'ads.js'), 'utf8'), sandbox, { filename: 'ads.js' });
    sandbox.api = sandbox.module.exports || sandbox.bqAds;
    sandbox.reloads = reloads;
    sandbox.document = document;
    sandbox._bqAdsAuthReady = true;
    sandbox._bqAdsUserUnknown = false;
    return sandbox;
}

function addEl(document, tag, attrs) {
    const el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
        if (k === 'className') el.className = attrs[k];
        else if (k === 'style') Object.assign(el.style, attrs[k]);
        else el.setAttribute(k, attrs[k]);
    });
    (document.body || document.documentElement).appendChild(el);
    return el;
}

function plantOverlays(document) {
    return {
        vignette: addEl(document, 'div', { id: 'google_vignette' }),
        auto: addEl(document, 'div', { className: 'google-auto-placed' }),
        anchor: addEl(document, 'ins', { className: 'adsbygoogle', 'data-anchor-status': 'displayed' }),
        loaded: addEl(document, 'div', { 'data-vignette-loaded': 'true' })
    };
}

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack : e)); failed++; }
}

test('hideAllSlots removes Auto ads overlay nodes and pauses ad requests', function () {
    const env = loadAds();
    const ads = env.api;
    plantOverlays(env.document);
    ads.injectAdsenseScript(false);
    assert.strictEqual(ads.adsenseScriptPresent(), true);
    ads.hideAllSlots();
    assert.strictEqual(env.document.getElementById('google_vignette'), null);
    assert.strictEqual(env.document.querySelector('.google-auto-placed'), null);
    assert.strictEqual(env.document.querySelector('ins.adsbygoogle[data-anchor-status]'), null);
    assert.strictEqual(env.document.querySelector('[data-vignette-loaded]'), null);
    assert.strictEqual(env.adsbygoogle.pauseAdRequests, 1);
    assert.strictEqual(env.document.querySelector('script[data-bq-adsense="1"]'), null);
});

test('removeAdsenseArtifacts does not try to detach html or body', function () {
    const env = loadAds();
    env.document.documentElement.setAttribute('data-vignette-loaded', '1');
    env.document.body.setAttribute('data-vignette-loaded', '1');
    plantOverlays(env.document);
    env.api.removeAdsenseArtifacts();
    assert.ok(env.document.documentElement.parentNode == null || env.document.documentElement.tagName === 'HTML');
    assert.strictEqual(env.document.body.tagName, 'BODY');
    assert.ok(env.document.body.parentNode);
    assert.strictEqual(env.document.getElementById('google_vignette'), null);
});

test('reload runs once when the account becomes Kids/Classroom/Premium/guest after the script loaded', function () {
    ['kids', 'classroom', 'premium', 'guest'].forEach(function (reason) {
        const env = loadAds();
        const ads = env.api;
        ads.injectAdsenseScript(false);
        assert.strictEqual(ads.adsenseLibraryLive(), true, reason);
        assert.strictEqual(ads.maybeReloadForRestrictedAccount({ reason: reason, show: false }), true, reason);
        assert.strictEqual(env.reloads.length, 1, reason + ' reload count');
        // Same session already reloading: do not loop, even if the tag is put back.
        ads.injectAdsenseScript(false);
        assert.strictEqual(ads.maybeReloadForRestrictedAccount({ reason: reason, show: false }), false, reason + ' no loop');
        assert.strictEqual(env.reloads.length, 1, reason + ' still one reload');
    });
});

test('no reload for holdout, geo, unknown, or before the script has loaded', function () {
    const env = loadAds();
    const ads = env.api;
    assert.strictEqual(ads.adsenseLibraryLive(), false);
    assert.strictEqual(ads.maybeReloadForRestrictedAccount({ reason: 'kids', show: false }), false);
    ads.injectAdsenseScript(false);
    env._bqAdsRestrictedReload = false;
    assert.strictEqual(ads.maybeReloadForRestrictedAccount({ reason: 'holdout', show: false }), false);
    assert.strictEqual(ads.maybeReloadForRestrictedAccount({ reason: 'geo', show: false }), false);
    assert.strictEqual(ads.maybeReloadForRestrictedAccount({ reason: 'unknown', show: false }), false);
    assert.strictEqual(ads.maybeReloadForRestrictedAccount({ reason: 'age', show: false }), false);
    assert.strictEqual(env.reloads.length, 0);
});

test('sensitiveUiOpen covers chat, Learn menus, and #questModal, and does not fire when they are closed', function () {
    const env = loadAds();
    const ads = env.api;
    const doc = env.document;
    assert.strictEqual(ads.sensitiveUiOpen(), false);
    assert.strictEqual(ads.overlaySensitiveUiOpen(), false);
    assert.strictEqual(ads.moneySensitiveUiOpen(), false);

    const chat = addEl(doc, 'div', { id: 'chatOverlay' });
    assert.strictEqual(ads.overlaySensitiveUiOpen(), false, 'closed chat overlay is not open');
    doc.body.classList.add('chat-panel-open');
    chat.classList.add('chat-panel-open');
    assert.strictEqual(ads.overlaySensitiveUiOpen(), true);
    assert.strictEqual(ads.sensitiveUiOpen(), true);
    assert.strictEqual(ads.moneySensitiveUiOpen(), false);
    doc.body.classList.remove('chat-panel-open');
    chat.classList.remove('chat-panel-open');
    assert.strictEqual(ads.overlaySensitiveUiOpen(), false);

    const quest = addEl(doc, 'div', { id: 'questModal' });
    assert.strictEqual(ads.overlaySensitiveUiOpen(), false);
    quest.classList.add('open');
    assert.strictEqual(ads.overlaySensitiveUiOpen(), true);
    quest.classList.remove('open');
    assert.strictEqual(ads.overlaySensitiveUiOpen(), false);

    const homeLearn = addEl(doc, 'div', { id: 'homeLearnMenu', style: { display: 'none' } });
    assert.strictEqual(ads.overlaySensitiveUiOpen(), false);
    homeLearn.style.display = 'flex';
    assert.strictEqual(ads.overlaySensitiveUiOpen(), true);
    homeLearn.style.display = 'none';
    assert.strictEqual(ads.overlaySensitiveUiOpen(), false);

    addEl(doc, 'div', { id: 'mobileLearnMenu' });
    assert.strictEqual(ads.overlaySensitiveUiOpen(), true);
});

test('open chat hides Auto ads overlays and closing chat restores them', function () {
    const env = loadAds();
    const ads = env.api;
    const planted = plantOverlays(env.document);
    planted.vignette.style.display = 'block';
    planted.anchor.style.display = 'block';
    ads.syncOverlayAds();
    assert.notStrictEqual(planted.vignette.style.display, 'none');
    env.document.body.classList.add('chat-panel-open');
    ads.syncOverlayAds();
    assert.strictEqual(planted.vignette.style.display, 'none');
    assert.strictEqual(planted.auto.style.display, 'none');
    assert.strictEqual(planted.anchor.style.display, 'none');
    assert.strictEqual(planted.loaded.style.display, 'none');
    assert.strictEqual(env.adsbygoogle.pauseAdRequests, 1);
    assert.strictEqual(planted.vignette.getAttribute('data-bq-ads-overlay-hidden'), '1');
    env.document.body.classList.remove('chat-panel-open');
    ads.syncOverlayAds();
    assert.strictEqual(planted.vignette.style.display, 'block');
    assert.strictEqual(planted.anchor.style.display, 'block');
    assert.strictEqual(planted.vignette.getAttribute('data-bq-ads-overlay-hidden'), null);
});

test('opening #questModal or a Learn menu also hides overlays', function () {
    const env = loadAds();
    const ads = env.api;
    const planted = plantOverlays(env.document);
    const quest = addEl(env.document, 'div', { id: 'questModal' });
    quest.classList.add('open');
    ads.syncOverlayAds();
    assert.strictEqual(planted.vignette.style.display, 'none');
    quest.classList.remove('open');
    ads.syncOverlayAds();
    assert.notStrictEqual(planted.vignette.style.display, 'none');

    addEl(env.document, 'div', { id: 'appsMenu' });
    ads.syncOverlayAds();
    assert.strictEqual(planted.vignette.style.display, 'none');
});

test('ads.js hooks chat and menu toggles and still only hides TCTV via hideAllSlots', function () {
    const src = fs.readFileSync(path.join(root, 'ads.js'), 'utf8');
    assert.ok(src.includes("hookFn(window, 'toggleChatOverlay'"));
    assert.ok(src.includes("hookFn(window, 'closeChatOverlay'"));
    assert.ok(src.includes("hookFn(window, 'toggleMobileLearnMenu'"));
    assert.ok(src.includes("hookFn(window, 'toggleSidebarMenu'"));
    assert.ok(src.includes('maybeReloadForRestrictedAccount'));
    assert.ok(src.includes('#google_vignette'));
    assert.ok(src.includes('pauseAdRequests'));
    assert.ok(src.includes("hookFn(window, 'renderTimechainTV', function () { hideAllSlots(); })"));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
