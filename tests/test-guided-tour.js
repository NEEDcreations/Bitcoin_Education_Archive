// Guided tour for new players (New-user #14 to #17).
// Gating (new vs existing players), skip, replay, mode-specific steps, the
// blur behind "Reveal your daily tasks", copy rules, and the hooks in
// onboarding.js, Settings, and Home.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
function read(name) { return fs.readFileSync(path.join(root, name), 'utf8'); }

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e)); failed++; }
}

const SRC = read('guided-tour.js');
const core = require('../guided-tour.js');

function memStore(init) {
    const data = Object.assign({}, init || {});
    return {
        data: data,
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
        setItem: function (k, v) { data[k] = String(v); },
        removeItem: function (k) { delete data[k]; }
    };
}

// ---------------------------------------------------------------------
// Core: gating
// ---------------------------------------------------------------------

test('a new player is marked pending once, and only that account is pending', () => {
    const st = memStore();
    assert.strictEqual(core.isPending(st, 'acctA'), false);
    assert.strictEqual(core.markPending(st, 'acctA'), true);
    assert.strictEqual(core.isPending(st, 'acctA'), true);
    assert.strictEqual(core.isTourPlayer(st, 'acctA'), true);
    // Another account on the same browser is not in the tour.
    assert.strictEqual(core.isPending(st, 'acctB'), false);
    assert.strictEqual(core.isTourPlayer(st, 'acctB'), false);
    assert.strictEqual(core.isPending(st, ''), false);
    // Marking again does not reset the start counter.
    core.noteStart(st, 'acctA');
    core.markPending(st, 'acctA');
    assert.strictEqual(core.readState(st).n, 1);
});

test('an existing player never gets a pending state (nothing marks them)', () => {
    const st = memStore();
    assert.strictEqual(core.readState(st), null);
    assert.strictEqual(core.isPending(st, 'oldplayer'), false);
    assert.strictEqual(core.isTourPlayer(st, 'oldplayer'), false);
    assert.strictEqual(core.markPending(st, ''), false);
    assert.strictEqual(core.readState(st), null);
});

test('skip or finish persists completion, and the tour never repeats', () => {
    const st = memStore();
    core.markPending(st, 'acctA');
    core.markDone(st, 'acctA', 'skip');
    assert.strictEqual(core.isPending(st, 'acctA'), false);
    assert.strictEqual(core.isDone(st, 'acctA'), true);
    assert.strictEqual(core.readState(st).how, 'skip');
    // A later call (for example a second onboarding pass) cannot bring it back.
    assert.strictEqual(core.markPending(st, 'acctA'), false);
    assert.strictEqual(core.isPending(st, 'acctA'), false);
    assert.strictEqual(core.noteStart(st, 'acctA'), false);
});

test('a tour that was started but never finished is retired after three starts', () => {
    const st = memStore();
    core.markPending(st, 'acctA');
    assert.strictEqual(core.MAX_STARTS, 3);
    assert.strictEqual(core.noteStart(st, 'acctA'), true);
    assert.strictEqual(core.noteStart(st, 'acctA'), true);
    assert.strictEqual(core.noteStart(st, 'acctA'), true);
    assert.strictEqual(core.noteStart(st, 'acctA'), false);
    assert.strictEqual(core.isPending(st, 'acctA'), false);
    assert.strictEqual(core.isDone(st, 'acctA'), true);
    assert.strictEqual(core.readState(st).how, 'retired');
});

test('mid-tour progress stores the screen index and whether tasks were revealed', () => {
    const st = memStore();
    core.markPending(st, 'acctA');
    core.noteStart(st, 'acctA');
    assert.strictEqual(core.savedIndex(st, 'acctA'), 0);
    assert.strictEqual(core.wasRevealed(st, 'acctA'), false);
    assert.strictEqual(core.saveProgress(st, 'acctA', { i: 4, r: 1 }), true);
    assert.strictEqual(core.savedIndex(st, 'acctA'), 4);
    assert.strictEqual(core.wasRevealed(st, 'acctA'), true);
    assert.strictEqual(core.readState(st).n, 1, 'saving progress does not bump the start count');
    // A later start keeps the screen and the reveal.
    assert.strictEqual(core.noteStart(st, 'acctA'), true);
    assert.strictEqual(core.savedIndex(st, 'acctA'), 4);
    assert.strictEqual(core.wasRevealed(st, 'acctA'), true);
    assert.strictEqual(core.readState(st).n, 2);
    // Going back to a not-yet-revealed screen can clear r.
    assert.strictEqual(core.saveProgress(st, 'acctA', { i: 1, r: 0 }), true);
    assert.strictEqual(core.wasRevealed(st, 'acctA'), false);
    assert.strictEqual(core.savedIndex(st, 'acctA'), 1);
    // Done-skip without a reveal stores no r; a finish after a reveal keeps it.
    core.markDone(st, 'acctA', 'skip');
    assert.strictEqual(core.wasRevealed(st, 'acctA'), false);
    const st2 = memStore();
    core.markPending(st2, 'acctA');
    core.saveProgress(st2, 'acctA', { i: 3, r: 1 });
    core.markDone(st2, 'acctA', 'skip', { r: 1 });
    assert.strictEqual(core.wasRevealed(st2, 'acctA'), true);
    assert.strictEqual(core.isPending(st2, 'acctA'), false);
    // Progress is not written for another account or a finished tour.
    assert.strictEqual(core.saveProgress(st2, 'acctA', { i: 0 }), false);
    assert.strictEqual(core.saveProgress(st2, 'acctB', { i: 2 }), false);
});

test('bad or foreign state is ignored', () => {
    const st = memStore({ btc_tour_state: '{"u":"a","s":"weird"}' });
    assert.strictEqual(core.readState(st), null);
    st.setItem('btc_tour_state', 'not json');
    assert.strictEqual(core.readState(st), null);
    assert.strictEqual(core.isPending(st, 'a'), false);
});

test('the answer New to "How much do you know about Bitcoin?" is detected', () => {
    assert.strictEqual(core.answeredNew(memStore({ btc_mode_quiz: JSON.stringify({ a: [0, 1, 2], rec: 'lite' }) })), true);
    assert.strictEqual(core.answeredNew(memStore({ btc_mode_quiz: JSON.stringify({ a: [1, 0, 0], rec: 'beginner' }) })), false);
    assert.strictEqual(core.answeredNew(memStore({ btc_mode_quiz: JSON.stringify({ a: [2, 2, 2], rec: '' }) })), false);
    assert.strictEqual(core.answeredNew(memStore()), false);
});

// ---------------------------------------------------------------------
// Core: steps and copy
// ---------------------------------------------------------------------

const ALL_APPS = ['nacho', 'pop', 'forum', 'market', 'irl', 'beats', 'tv', 'pow', 'wallet'];
const LITE_APPS = ['nacho', 'tv', 'wallet'];
function steps(over) {
    return core.buildSteps(Object.assign({ mode: 'advanced', isNew: false, replay: false, mobile: true, apps: ALL_APPS, tiles: ['Daily Trifecta (Quiz, Trivia, and Poll)', 'Predict Price', 'Flex', 'Daily Spin'], chat: true }, over || {}));
}
function byId(list, id) { return list.filter(function (s) { return s.id === id; })[0]; }

test('the tour covers earn, reveal, ways, Learn, mini apps, and Need help in that order', () => {
    assert.deepStrictEqual(steps().map(function (s) { return s.id; }), ['earn', 'reveal', 'ways', 'learn', 'apps', 'help']);
    const titles = steps().map(function (s) { return s.title; });
    assert.deepStrictEqual(titles, [
        'Earn XP, then bitcoin',
        'Your daily tasks, when you want them',
        'Easy ways to earn XP',
        'Start with Learn',
        'Mini apps you can explore',
        'Need help?'
    ]);
});

test('Learn step shows for everyone; the "if you are new" line only when the answer was New', () => {
    const fresh = byId(steps({ isNew: true }), 'learn');
    const other = byId(steps({ isNew: false }), 'learn');
    assert.ok(fresh && other, 'Learn step exists for both');
    assert.ok(fresh.body.indexOf('If you are new to Bitcoin, start in the Learn tab.') === 0);
    assert.ok(other.body.indexOf('If you are new') === -1);
    assert.ok(other.body.indexOf("Nacho's Trails") !== -1 && other.body.indexOf('Learn Bitcoin card') !== -1);
});

test('mini apps step: Balanced and Everything name every app in those modes and need no switch line', () => {
    const names = [
        'Nacho Mode', 'Proof of Play', 'Pleb Talk (the forum)', 'Lightning Mart',
        'IRL Sync', 'Bitcoin Beats (music)', 'Timechain TV (videos)', 'Proof of Walk', 'Wallet'
    ];
    ['intermediate', 'advanced'].forEach(function (m) {
        const apps = byId(steps({ mode: m, apps: ALL_APPS }), 'apps');
        names.forEach(function (n) { assert.ok(apps.body.indexOf(n) !== -1, m + ' missing ' + n); });
        assert.ok(apps.body.indexOf('Find them in Explore Apps.') !== -1, m);
        assert.ok(apps.body.indexOf('switch modes') === -1, m);
        assert.deepStrictEqual(apps.stops[1].union, ALL_APPS.map(function (id) { return '#appsMenu [data-app-id="' + id + '"]'; }));
    });
});

test('mini apps step: Lite and Guided show only their apps plus one line on switching modes', () => {
    ['lite', 'beginner'].forEach(function (m) {
        const apps = byId(steps({ mode: m, apps: LITE_APPS }), 'apps');
        assert.ok(apps.body.indexOf('Nacho Mode') !== -1, m);
        assert.ok(apps.body.indexOf('Timechain TV (videos)') !== -1, m);
        assert.ok(apps.body.indexOf('Wallet') !== -1, m);
        assert.ok(apps.body.indexOf('Pleb Talk') === -1, m + ' must not name Pleb Talk');
        assert.ok(apps.body.indexOf('Bitcoin Beats') === -1, m + ' must not name Bitcoin Beats');
        assert.ok(apps.body.indexOf('Proof of Play') === -1, m);
        assert.ok(apps.body.indexOf('Lightning Mart') === -1, m);
        assert.ok(apps.body.indexOf('switch modes at the top of Home or in Settings') !== -1, m);
        assert.strictEqual((apps.body.match(/switch modes/g) || []).length, 1, 'one switch line');
        const itemStop = apps.stops[1];
        assert.deepStrictEqual(itemStop.union, LITE_APPS.map(function (id) { return '#appsMenu [data-app-id="' + id + '"]'; }));
    });
});

test('mini apps highlight uses the desktop menu on desktop and the sheet on a phone', () => {
    const phone = byId(steps({ mobile: true }), 'apps');
    const desk = byId(steps({ mobile: false }), 'apps');
    assert.deepStrictEqual(phone.stops[0].union, ['#bnavApps', '#appsMenu']);
    assert.deepStrictEqual(desk.stops[0].union, ['#homeAppsBtn', '#homeAppsMenu']);
    assert.ok(phone.stops[1].union.every(function (s) { return s.indexOf('#appsMenu ') === 0; }));
    assert.ok(desk.stops[1].union.every(function (s) { return s.indexOf('#homeAppsMenu ') === 0; }));
});

test('Learn step points at the bottom tab on a phone and the Learn button on desktop, then the Learn card', () => {
    const phone = byId(steps({ mobile: true }), 'learn');
    const desk = byId(steps({ mobile: false }), 'learn');
    assert.deepStrictEqual(phone.stops[0].union, ['#bnavLearn', '#mobileLearnMenu']);
    assert.deepStrictEqual(desk.stops[0].union, ['#homeLearnBtn', '#homeLearnMenu']);
    assert.strictEqual(phone.stops[0].prep, 'learnMenu');
    assert.deepStrictEqual(phone.stops[1].union, ['#homeLearnCard']);
    assert.deepStrictEqual(desk.stops[1].union, ['#homeLearnCard']);
});

test('ways to earn only lists the tiles that are on screen in the mode', () => {
    const lite = byId(steps({ tiles: ['Daily Trifecta (Quiz, Trivia, and Poll)'] }), 'ways');
    assert.ok(lite.body.indexOf('Daily Trifecta (Quiz, Trivia, and Poll) pays XP.') !== -1);
    assert.ok(lite.body.indexOf('Daily Spin') === -1 && lite.body.indexOf('Predict Price') === -1);
    const all = byId(steps(), 'ways');
    assert.ok(all.body.indexOf('Predict Price') !== -1 && all.body.indexOf('Flex') !== -1 && all.body.indexOf('Daily Spin') !== -1);
    assert.ok(all.body.indexOf(' each pay XP.') !== -1);
    assert.ok(all.stops[0].reveal === true, 'the daily tasks are revealed before they are highlighted');
});

test('Need help? names search, Nacho, then Global Chat, and drops chat where the mode has none', () => {
    const withChat = byId(steps({ chat: true }), 'help');
    assert.strictEqual(withChat.stops.length, 3);
    assert.deepStrictEqual(withChat.stops.map(function (s) { return s.caption; }), ['1. Search', '2. Ask Nacho', '3. Global Chat']);
    assert.ok(withChat.body.indexOf('Global Chat') !== -1);
    assert.deepStrictEqual(withChat.stops[0].first, ['#headerSearchBtn', '#mobileSearchBtn', '#desktopSearchBtn', '#searchInput']);
    assert.deepStrictEqual(withChat.stops[2].first, ['#chatOverlayBtn']);
    const noChat = byId(steps({ chat: false }), 'help');
    assert.strictEqual(noChat.stops.length, 2);
    assert.ok(noChat.body.indexOf('Global Chat') === -1);
});

test('replay (Settings) has no reveal step because nothing is blurred', () => {
    const ids = steps({ replay: true }).map(function (s) { return s.id; });
    assert.deepStrictEqual(ids, ['earn', 'ways', 'learn', 'apps', 'help']);
});

test('the last screen offers the two end buttons, with Phil\'s wording', () => {
    assert.strictEqual(core.END_LEARN, 'Ready to start learning?');
    assert.strictEqual(core.END_XP, 'Want to earn some quick XP toward your first bitcoin?');
    const flat = core.flatten(steps());
    assert.strictEqual(flat[flat.length - 1].kind, 'end');
    assert.strictEqual(flat.filter(function (e) { return e.kind === 'end'; }).length, 1);
    assert.strictEqual(core.progressLabel(flat[0], 6), 'Step 1 of 6');
    assert.strictEqual(core.progressLabel(flat[flat.length - 1], 6), 'All set');
});

test('Next and Back stay inside the list', () => {
    const flat = core.flatten(steps());
    assert.strictEqual(core.backIndex(0), 0);
    assert.strictEqual(core.nextIndex(flat.length - 1, flat), flat.length - 1);
    assert.strictEqual(core.nextIndex(0, flat), 1);
});

test('copy does not promise a claim today', () => {
    const texts = [core.EARN_BODY, core.REVEAL_BODY, core.END_LEARN, core.END_XP];
    ['lite', 'beginner', 'intermediate', 'advanced'].forEach(function (m) {
        [true, false].forEach(function (isNew) {
            steps({ mode: m, isNew: isNew, apps: m === 'lite' || m === 'beginner' ? LITE_APPS : ALL_APPS }).forEach(function (s) {
                texts.push(s.title, s.body);
                s.stops.forEach(function (st) { if (st.caption) texts.push(st.caption); });
            });
        });
    });
    texts.forEach(function (t) {
        assert.ok(!/claim (it |them |your )?(today|now|right away)/i.test(t), 'promises a claim: ' + t);
        assert.ok(!/you can claim/i.test(t), 'promises a claim: ' + t);
        assert.ok(!/claim your first bitcoin/i.test(t), 'old end wording: ' + t);
        assert.ok(!/guarantee|free money|get rich/i.test(t), t);
    });
    assert.ok(core.EARN_BODY.indexOf('once you are eligible') !== -1);
    assert.ok(core.EARN_BODY.indexOf('1,000 XP is worth 100 sats') !== -1);
});

test('first-screen extras hidden while the tour is pending match Phil\'s list and spare the tour targets', () => {
    const hidden = core.HIDDEN_WHILE_PENDING;
    ['#homeInvitesTile', '#patchNotesHome', '#patchNotesBanner', '#invitePill', '#homeMoreToggle', '#homeMore', '#homeAboutGrid', '#donateSection'].forEach(function (id) {
        assert.ok(hidden.indexOf(id) !== -1, id + ' should be hidden');
    });
    ['#homeSatsTile', '#homeWithdrawTile', '#homeWalletStrip', '#todayCard', '#homeLearnCard', '#bqHomeModeBar', '#bqHomeModeToggle'].forEach(function (id) {
        assert.ok(hidden.indexOf(id) === -1, id + ' must stay visible');
    });
    assert.ok(SRC.indexOf("html.bq-tour-pending #homeWalletStrip{grid-template-columns") !== -1);
});

// ---------------------------------------------------------------------
// Runtime: a small fake DOM so start, skip, replay and the blur run for real.
// ---------------------------------------------------------------------

function parseSimple(sel) {
    const out = { tag: null, id: null, classes: [], attrs: [] };
    let rest = sel;
    let m;
    if ((m = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(rest))) { out.tag = m[0].toUpperCase(); rest = rest.slice(m[0].length); }
    while (rest) {
        if ((m = /^#([^.#\[]+)/.exec(rest))) { out.id = m[1]; rest = rest.slice(m[0].length); }
        else if ((m = /^\.([^.#\[]+)/.exec(rest))) { out.classes.push(m[1]); rest = rest.slice(m[0].length); }
        else if ((m = /^\[([^\]=]+)(?:="([^"]*)")?\]/.exec(rest))) { out.attrs.push([m[1], m[2]]); rest = rest.slice(m[0].length); }
        else throw new Error('selector not supported: ' + sel);
    }
    return out;
}

class El {
    constructor(tag, doc) {
        this.tagName = String(tag).toUpperCase();
        this.ownerDocument = doc;
        this.children = [];
        this.parentNode = null;
        this.attrs = {};
        this.listeners = {};
        this.className = '';
        this.hidden = false;
        this.textContent = '';
        this.style = { setProperty: function (k, v) { this[k] = v; }, removeProperty: function (k) { delete this[k]; } };
        const self = this;
        this.classList = {
            add: function (c) { const l = self.className.split(/\s+/).filter(Boolean); if (l.indexOf(c) === -1) l.push(c); self.className = l.join(' '); },
            remove: function () { const rm = Array.prototype.slice.call(arguments); self.className = self.className.split(/\s+/).filter(function (c) { return c && rm.indexOf(c) === -1; }).join(' '); },
            contains: function (c) { return self.className.split(/\s+/).indexOf(c) !== -1; }
        };
        this.rect = { left: 20, top: 100, width: 200, height: 60 };
        this.clicks = 0;
    }
    get id() { return this.attrs.id || ''; }
    set id(v) { this.attrs.id = String(v); }
    get isConnected() { let n = this; while (n.parentNode) n = n.parentNode; return n === this.ownerDocument.documentElement; }
    get firstChild() { return this.children[0] || null; }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'class') this.className = String(v); }
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
    removeChild(c) { const i = this.children.indexOf(c); if (i !== -1) { this.children.splice(i, 1); c.parentNode = null; } return c; }
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); }
    removeEventListener(t, fn) { this.listeners[t] = (this.listeners[t] || []).filter(function (f) { return f !== fn; }); }
    focus() {}
    scrollIntoView() {}
    getBoundingClientRect() {
        if (this.hiddenForTest) return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
        const r = this.rect;
        return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height };
    }
    click() {
        this.clicks++;
        const ev = { target: this, defaultPrevented: false, preventDefault: function () { this.defaultPrevented = true; }, stopPropagation: function () { this.stopped = true; } };
        (this.listeners.click || []).slice().forEach(function (fn) { fn(ev); });
    }
    matches(sel) {
        const p = parseSimple(sel);
        if (p.tag && this.tagName !== p.tag) return false;
        if (p.id && this.id !== p.id) return false;
        for (const c of p.classes) if (!this.classList.contains(c)) return false;
        for (const a of p.attrs) {
            const v = this.getAttribute(a[0]);
            if (v === null) return false;
            if (a[1] !== undefined && a[1] !== null && v !== a[1]) return false;
        }
        return true;
    }
    closest(selList) {
        const sels = selList.split(',').map(function (s) { return s.trim(); });
        let n = this;
        while (n && n.matches) {
            if (sels.some(function (s) { return n.matches(s); })) return n;
            n = n.parentNode;
        }
        return null;
    }
    all(out) { out = out || []; for (const c of this.children) { out.push(c); c.all(out); } return out; }
    querySelector(sel) {
        const parts = sel.trim().split(/\s+/);
        const pool = this.all();
        const hit = pool.filter(function (el) {
            if (!el.matches(parts[parts.length - 1])) return false;
            let anc = el.parentNode;
            for (let i = parts.length - 2; i >= 0; i--) {
                while (anc && !(anc.matches && anc.matches(parts[i]))) anc = anc.parentNode;
                if (!anc) return false;
                anc = anc.parentNode;
            }
            return true;
        });
        return hit[0] || null;
    }
}

function makeEnv(opts) {
    opts = opts || {};
    const store = memStore(opts.store);
    const calls = [];
    const doc = { listeners: {} };
    doc.documentElement = new El('html', doc);
    doc.head = new El('head', doc);
    doc.body = new El('body', doc);
    doc.documentElement.appendChild(doc.head);
    doc.documentElement.appendChild(doc.body);
    doc.createElement = function (t) { return new El(t, doc); };
    doc.getElementById = function (id) { return doc.documentElement.all().filter(function (e) { return e.id === id; })[0] || null; };
    doc.querySelector = function (sel) { return doc.documentElement.querySelector(sel); };
    doc.addEventListener = function (t, fn) { (doc.listeners[t] = doc.listeners[t] || []).push(fn); };
    doc.removeEventListener = function (t, fn) { doc.listeners[t] = (doc.listeners[t] || []).filter(function (f) { return f !== fn; }); };

    function add(parent, tag, id, extra) {
        const e = doc.createElement(tag);
        if (id) e.id = id;
        if (extra) Object.assign(e, extra);
        parent.appendChild(e);
        return e;
    }
    const home = add(doc.body, 'div', 'home');
    add(home, 'div', 'homeWalletStrip');
    const today = add(home, 'section', 'todayCard');
    add(today, 'div', 'todayFavorStrip');
    add(today, 'div', 'todayRow');
    ['todayTrifectaBtn', 'todayPredictBtn', 'todayFlexBtn', 'nqSpinBtn'].forEach(function (id) {
        const b = add(today.children[1], 'button', id);
        if (id === 'nqSpinBtn' && opts.noSpin) b.hiddenForTest = true;
        if (id === 'nqSpinBtn' && opts.noSpin) b.attrs['data-em-hidden'] = 'mode';
        b.click = function () { calls.push('click:' + id); };
    });
    add(home, 'section', 'homeLearnCard');
    add(doc.body, 'button', 'bnavLearn');
    add(doc.body, 'button', 'bnavApps');
    add(doc.body, 'button', 'homeLearnBtn');
    add(doc.body, 'button', 'homeAppsBtn');
    add(doc.body, 'button', 'mobileSearchBtn');
    add(doc.body, 'div', 'nacho-avatar');
    add(doc.body, 'button', 'chatOverlayBtn');
    add(doc.body, 'div', 'bottomNav');
    const quest = add(home, 'div', 'questGuideBanner');

    const win = {
        document: doc,
        localStorage: store,
        auth: { currentUser: { uid: opts.uid === undefined ? 'acctA' : opts.uid } },
        innerWidth: opts.width || 390,
        innerHeight: opts.height || 780,
        getExperienceMode: function () { return opts.mode || 'advanced'; },
        bqModeAllows: function (f) { return f === 'chat' ? opts.mode !== 'lite' : true; },
        exploreAppsForMode: function () {
            const m = opts.mode || 'advanced';
            if (m === 'lite' || m === 'beginner') return [{ id: 'nacho' }, { id: 'tv' }, { id: 'wallet' }];
            return ALL_APPS.map(function (id) { return { id: id }; });
        },
        getComputedStyle: function (el) { return { display: el.style.display || 'block', visibility: 'visible', position: 'static' }; },
        setTimeout: function (fn) { fn(); return 1; },
        clearTimeout: function () {},
        setInterval: function () { return 2; },
        clearInterval: function () {},
        requestAnimationFrame: function (fn) { fn(); return 3; },
        addEventListener: function () {},
        removeEventListener: function () {},
        dispatchEvent: function (ev) { calls.push('event:' + ev.type + ':' + ev.detail.how + ':' + (ev.detail.where || '')); },
        CustomEvent: function (type, init) { this.type = type; this.detail = init && init.detail; },
        toggleMobileLearnMenu: function () { calls.push('toggleMobileLearnMenu'); const ex = doc.getElementById('mobileLearnMenu'); if (ex) ex.parentNode.removeChild(ex); else add(doc.body, 'div', 'mobileLearnMenu'); },
        openMobileExploreApps: function () { calls.push('openMobileExploreApps'); const ex = doc.getElementById('appsMenu'); if (ex) ex.parentNode.removeChild(ex); else { const m = add(doc.body, 'div', 'appsMenu'); const ids = (opts.mode === 'lite' || opts.mode === 'beginner') ? LITE_APPS : ALL_APPS; ids.forEach(function (a) { const b = add(m, 'button'); b.setAttribute('data-app-id', a); }); } },
        toggleSidebarMenu: function (id) { calls.push('toggleSidebarMenu:' + id); },
        goHome: function () { calls.push('goHome'); },
        showNachoInput: function () { calls.push('nacho'); },
        toggleChatOverlay: function () { calls.push('chat'); },
        _paintTodayCard: function () { calls.push('paint'); }
    };
    win.window = win;
    return { win: win, doc: doc, store: store, calls: calls, home: home, today: today, quest: quest, add: add };
}

function loadTour(env) {
    const sandbox = env.win;
    vm.createContext(sandbox);
    vm.runInContext(SRC, sandbox);
    return sandbox.bqGuidedTour;
}

function card(env) { return env.doc.getElementById('bqTourCard'); }
function label(env, text) {
    return card(env).all().filter(function (e) { return e.tagName === 'BUTTON' && e.textContent === text; })[0] || null;
}
function title(env) { return card(env).all().filter(function (e) { return e.tagName === 'H2'; })[0].textContent; }
function progress(env) { return card(env).all().filter(function (e) { return e.className === 'bq-tour-progress'; })[0].textContent; }
function clickText(env, text) {
    const b = label(env, text);
    assert.ok(b, 'button "' + text + '" is missing; card has: ' + card(env).all().filter(function (e) { return e.tagName === 'BUTTON'; }).map(function (e) { return e.textContent; }).join(' | '));
    b.click();
}

test('new player: marking pending hides the extras, blurs Today behind one button, and hides the quest card', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    assert.strictEqual(tour.markPending(), true);
    assert.ok(env.doc.documentElement.classList.contains('bq-tour-pending'));
    assert.ok(env.doc.documentElement.classList.contains('bq-tour-player'));
    assert.ok(env.today.classList.contains('bq-tour-blur'));
    const reveal = env.today.all().filter(function (e) { return e.className === 'bq-tour-reveal'; })[0];
    assert.ok(reveal && reveal.textContent === 'Reveal your daily tasks');
    assert.strictEqual(env.today.children[0].getAttribute('inert'), '');
    assert.strictEqual(env.today.children[1].getAttribute('aria-hidden'), 'true');
    // The hiding rules are in the injected style, scoped to the pending class.
    const css = env.doc.getElementById('bqTourStyle').textContent;
    ['#homeInvitesTile', '#patchNotesHome', '#invitePill', '#homeMoreToggle', '#homeAboutGrid', '#donateSection'].forEach(function (id) {
        assert.ok(css.indexOf('html.bq-tour-pending ' + id) !== -1, id);
    });
    // Tapping the button reveals the tasks.
    reveal.click();
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
    assert.strictEqual(env.today.children[0].getAttribute('inert'), null);
    assert.strictEqual(env.today.all().filter(function (e) { return e.className === 'bq-tour-reveal'; }).length, 0);
});

test('existing player: nothing is hidden, no blur, and the tour does not start', () => {
    const env = makeEnv({ uid: 'oldplayer' });
    const tour = loadTour(env);
    assert.strictEqual(tour.isPending(), false);
    assert.strictEqual(tour.start({ auto: true }), false);
    assert.strictEqual(card(env), null);
    assert.ok(!env.doc.documentElement.classList.contains('bq-tour-pending'));
    assert.ok(!env.doc.documentElement.classList.contains('bq-tour-player'));
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
});

test('another account on the same browser does not inherit the pending tour', () => {
    const env = makeEnv({ uid: 'acctB', store: { btc_tour_state: JSON.stringify({ u: 'acctA', s: 'pending', n: 0 }) } });
    const tour = loadTour(env);
    assert.strictEqual(tour.isPending(), false);
    assert.strictEqual(tour.start({ auto: true }), false);
    assert.ok(!env.doc.documentElement.classList.contains('bq-tour-pending'));
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
});

test('new player: the tour walks every step with Next, reveals Today, and ends with the two buttons', () => {
    const env = makeEnv({ mode: 'advanced' });
    const tour = loadTour(env);
    tour.markPending();
    assert.strictEqual(tour.start({ auto: true }), true);
    assert.strictEqual(tour.isRunning(), true);
    assert.strictEqual(progress(env), 'Step 1 of 6');
    assert.strictEqual(title(env), 'Earn XP, then bitcoin');
    assert.ok(label(env, 'Skip'), 'Skip on the first step');
    assert.strictEqual(label(env, 'Back'), null, 'no Back on the first screen');
    clickText(env, 'Next');
    assert.strictEqual(title(env), 'Your daily tasks, when you want them');
    assert.ok(env.today.classList.contains('bq-tour-blur'), 'still blurred on the reveal step');
    assert.ok(label(env, 'Skip'));
    clickText(env, 'Next');
    assert.strictEqual(title(env), 'Easy ways to earn XP');
    assert.ok(!env.today.classList.contains('bq-tour-blur'), 'revealed once the tour moves on');
    // Walk to the end, checking Skip is on every screen.
    let guard = 0;
    while (!label(env, 'Ready to start learning?') && guard++ < 30) {
        assert.ok(label(env, 'Skip'), 'Skip missing on ' + title(env));
        clickText(env, 'Next');
    }
    assert.ok(guard < 30, 'never reached the end');
    assert.strictEqual(title(env), 'You\'re ready');
    assert.ok(label(env, 'Want to earn some quick XP toward your first bitcoin?'));
    assert.strictEqual(label(env, 'Next'), null, 'Next is replaced by the two end buttons');
    assert.ok(label(env, 'Skip'));
    // The tour never touched app state without a Next press: it opened menus only for their steps.
    assert.ok(env.calls.indexOf('toggleMobileLearnMenu') !== -1);
});

test('Back goes to the previous screen, and a reveal stays one-way', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    clickText(env, 'Next');
    clickText(env, 'Next');
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
    clickText(env, 'Back');
    assert.strictEqual(title(env), 'Your daily tasks, when you want them');
    assert.ok(!env.today.classList.contains('bq-tour-blur'), 'Today stays unblurred after Back');
    assert.strictEqual(JSON.parse(env.store.getItem('btc_tour_state')).r, 1);
    clickText(env, 'Back');
    assert.strictEqual(title(env), 'Earn XP, then bitcoin');
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
    assert.strictEqual(JSON.parse(env.store.getItem('btc_tour_state')).r, 1);
});

test('skip after Back to the reveal step keeps Today unblurred', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    clickText(env, 'Next');
    clickText(env, 'Next');
    clickText(env, 'Back');
    assert.strictEqual(title(env), 'Your daily tasks, when you want them');
    clickText(env, 'Skip');
    assert.strictEqual(tour.isRunning(), false);
    const s = JSON.parse(env.store.getItem('btc_tour_state'));
    assert.strictEqual(s.how, 'skip');
    assert.strictEqual(s.r, 1);
    assert.ok(!env.doc.documentElement.classList.contains('bq-tour-pending'), 'extras come back');
    assert.ok(!env.today.classList.contains('bq-tour-blur'), 'already-seen tiles stay visible');
});

test('skip at any step ends the tour, shows the extras, and keeps the blur until tasks were revealed', () => {
    for (let at = 0; at < 6; at++) {
        const env = makeEnv();
        const tour = loadTour(env);
        tour.markPending();
        tour.start({ auto: true });
        for (let i = 0; i < at; i++) clickText(env, 'Next');
        assert.strictEqual(tour.isRunning(), true);
        clickText(env, 'Skip');
        assert.strictEqual(tour.isRunning(), false, 'skip at screen ' + at);
        assert.strictEqual(card(env), null);
        assert.strictEqual(env.doc.getElementById('bqTourRing'), null);
        const s = JSON.parse(env.store.getItem('btc_tour_state'));
        assert.strictEqual(s.s, 'done');
        assert.strictEqual(s.how, 'skip');
        assert.ok(!env.doc.documentElement.classList.contains('bq-tour-pending'), 'extras come back after a skip');
        assert.ok(!env.doc.documentElement.classList.contains('bq-tour-on'));
        // Screens 0 and 1 are earn and reveal, before the ways step unblurs Today.
        if (at >= 2) {
            assert.ok(!env.today.classList.contains('bq-tour-blur'), 'already revealed before this step');
            assert.ok(s.r, 'revealed flag is stored');
        } else {
            assert.ok(env.today.classList.contains('bq-tour-blur'), 'blur stays after a skip');
            assert.ok(env.doc.getElementById('bqTourReveal'), 'Reveal your daily tasks is still there');
            assert.ok(!s.r, 'no reveal flag when they never revealed');
        }
        assert.ok(env.doc.documentElement.classList.contains('bq-tour-player'), 'Your Quest Begins stays replaced');
        // It never repeats: starting again does nothing.
        assert.strictEqual(tour.start({ auto: true }), false);
        assert.strictEqual(card(env), null);
        assert.ok(env.calls.indexOf('click:todayTrifectaBtn') === -1, 'skip leaves the player on Home');
    }
});

test('after a skip, a reload keeps the blur until they reveal, then the reveal sticks', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    clickText(env, 'Skip');
    const raw = env.store.getItem('btc_tour_state');
    const later = makeEnv({ store: { btc_tour_state: raw } });
    const tour2 = loadTour(later);
    assert.strictEqual(tour2.isPending(), false);
    assert.ok(!later.doc.documentElement.classList.contains('bq-tour-pending'), 'extras stay visible');
    assert.ok(later.today.classList.contains('bq-tour-blur'), 'blur survives a reload after skip');
    later.doc.getElementById('bqTourReveal').click();
    assert.ok(!later.today.classList.contains('bq-tour-blur'));
    assert.strictEqual(JSON.parse(later.store.getItem('btc_tour_state')).r, 1);
    const after = makeEnv({ store: { btc_tour_state: later.store.getItem('btc_tour_state') } });
    loadTour(after);
    assert.ok(!after.today.classList.contains('bq-tour-blur'), 'a later reveal is remembered');
    assert.ok(!after.doc.documentElement.classList.contains('bq-tour-pending'));
});

test('Escape skips the tour', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    const keys = env.doc.listeners.keydown || [];
    assert.strictEqual(keys.length, 1);
    keys[0]({ key: 'Escape', defaultPrevented: false, preventDefault: function () {}, stopPropagation: function () {} });
    assert.strictEqual(tour.isRunning(), false);
    assert.strictEqual(env.store.data.btc_tour_state.indexOf('"done"') !== -1, true);
});

test('end button "Ready to start learning?" finishes and opens Learn', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    let guard = 0;
    while (!label(env, 'Ready to start learning?') && guard++ < 30) clickText(env, 'Next');
    env.calls.length = 0;
    clickText(env, 'Ready to start learning?');
    assert.strictEqual(tour.isRunning(), false);
    assert.strictEqual(JSON.parse(env.store.getItem('btc_tour_state')).how, 'end');
    assert.ok(env.calls.indexOf('toggleMobileLearnMenu') !== -1, 'phone opens the Learn sheet');
    assert.ok(env.calls.indexOf('event:bq_tour_end:end:learn') !== -1);
});

test('end button "Want to earn some quick XP toward your first bitcoin?" reveals Today and opens Daily Trifecta', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    let guard = 0;
    while (!label(env, 'Want to earn some quick XP toward your first bitcoin?') && guard++ < 30) clickText(env, 'Next');
    env.calls.length = 0;
    clickText(env, 'Want to earn some quick XP toward your first bitcoin?');
    assert.strictEqual(tour.isRunning(), false);
    assert.ok(env.calls.indexOf('click:todayTrifectaBtn') !== -1, 'Daily Trifecta opens');
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
    assert.ok(env.calls.indexOf('event:bq_tour_end:end:xp') !== -1);
});

test('desktop: Learn opens the inline menu and the Need help? step skips what is not shown', () => {
    const env = makeEnv({ width: 1280, height: 800 });
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    let seen = [];
    let guard = 0;
    while (!label(env, 'Ready to start learning?') && guard++ < 30) { seen.push(title(env)); clickText(env, 'Next'); }
    assert.ok(env.calls.indexOf('toggleSidebarMenu:homeLearnMenu') !== -1);
    assert.ok(env.calls.indexOf('toggleSidebarMenu:homeAppsMenu') !== -1);
    assert.ok(env.calls.indexOf('toggleMobileLearnMenu') === -1, 'no phone sheet on desktop');
});

test('Lite mode: no chat stop, apps copy lists only Nacho Mode, Timechain TV and Wallet', () => {
    const env = makeEnv({ mode: 'lite' });
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    const bodies = [];
    let guard = 0;
    while (!label(env, 'Ready to start learning?') && guard++ < 30) {
        bodies.push(card(env).all().filter(function (e) { return e.className === 'bq-tour-body'; }).map(function (e) { return e.textContent; }).join(''));
        clickText(env, 'Next');
    }
    const joined = bodies.join('\n');
    assert.ok(joined.indexOf('Nacho Mode') !== -1);
    assert.ok(joined.indexOf('Timechain TV (videos)') !== -1);
    assert.ok(joined.indexOf('Wallet') !== -1);
    assert.ok(joined.indexOf('Pleb Talk') === -1 && joined.indexOf('Bitcoin Beats') === -1);
    assert.ok(joined.indexOf('Proof of Play') === -1);
    assert.ok(joined.indexOf('Global Chat') === -1);
    assert.ok(joined.indexOf('switch modes') !== -1);
});

test('replay from Settings: no pending state, no blur, no completion write, and it is skippable', () => {
    const env = makeEnv({ uid: 'oldplayer' });
    const tour = loadTour(env);
    assert.strictEqual(tour.start({ replay: true }), true);
    assert.strictEqual(progress(env), 'Step 1 of 5');
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
    assert.ok(!env.doc.documentElement.classList.contains('bq-tour-pending'));
    clickText(env, 'Next');
    assert.strictEqual(title(env), 'Easy ways to earn XP', 'no reveal step in a replay');
    clickText(env, 'Skip');
    assert.strictEqual(tour.isRunning(), false);
    assert.strictEqual(env.store.getItem('btc_tour_state'), null, 'a replay never writes state');
    assert.ok(!env.doc.documentElement.classList.contains('bq-tour-player'));
    // A second replay works.
    assert.strictEqual(tour.start({ replay: true }), true);
    assert.strictEqual(tour.isRunning(), true);
});

test('replay by a player who already finished keeps their done state', () => {
    const env = makeEnv({ store: { btc_tour_state: JSON.stringify({ u: 'acctA', s: 'done', how: 'end' }) } });
    const tour = loadTour(env);
    tour.start({ replay: true });
    clickText(env, 'Skip');
    assert.strictEqual(JSON.parse(env.store.getItem('btc_tour_state')).how, 'end');
    assert.strictEqual(tour.isPending(), false);
});

test('an interrupted tour resumes on the next visit, and is retired after three starts', () => {
    const env = makeEnv({ store: { btc_tour_state: JSON.stringify({ u: 'acctA', s: 'pending', n: 1 }) } });
    const tour = loadTour(env);
    assert.ok(env.doc.documentElement.classList.contains('bq-tour-pending'), 'extras stay hidden on reload');
    tour.resume();
    assert.strictEqual(tour.isRunning(), true);
    assert.strictEqual(JSON.parse(env.store.getItem('btc_tour_state')).n, 2);
    const env3 = makeEnv({ store: { btc_tour_state: JSON.stringify({ u: 'acctA', s: 'pending', n: 3 }) } });
    const tour3 = loadTour(env3);
    tour3.resume();
    assert.strictEqual(tour3.isRunning(), false, 'retired');
    assert.ok(!env3.doc.documentElement.classList.contains('bq-tour-pending'));
    assert.ok(!env3.today.classList.contains('bq-tour-blur'));
});

test('a mid-tour reload resumes on the same screen and keeps a reveal', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    clickText(env, 'Next');
    clickText(env, 'Next');
    clickText(env, 'Next');
    assert.strictEqual(title(env), 'Start with Learn');
    assert.ok(!env.today.classList.contains('bq-tour-blur'));
    const saved = env.store.getItem('btc_tour_state');
    const st = JSON.parse(saved);
    assert.ok(st.i > 0, 'the screen index was stored');
    assert.strictEqual(st.s, 'pending');
    assert.ok(st.r, 'the reveal was stored');
    const later = makeEnv({ store: { btc_tour_state: saved } });
    const tour2 = loadTour(later);
    tour2.resume();
    assert.strictEqual(tour2.isRunning(), true);
    assert.strictEqual(title(later), 'Start with Learn');
    assert.ok(!later.today.classList.contains('bq-tour-blur'), 'already-revealed tasks stay visible');
    assert.ok(later.doc.documentElement.classList.contains('bq-tour-pending'), 'extras stay hidden until the tour ends');
    assert.strictEqual(JSON.parse(later.store.getItem('btc_tour_state')).n, 2);
});

test('the tour card is not a dialog sheet, so the floating buttons it points at stay visible', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    const c = card(env);
    assert.strictEqual(c.getAttribute('role'), 'region');
    assert.strictEqual(c.getAttribute('data-btc-sheet'), '0');
    assert.notStrictEqual(c.getAttribute('role'), 'dialog');
    assert.strictEqual(env.doc.getElementById('bqTourRing').getAttribute('aria-hidden'), 'true');
});

test('clicks outside the tour are blocked while it runs; the reveal button and open dialogs still work', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.markPending();
    tour.start({ auto: true });
    const guard = env.doc.listeners.click[0];
    function press(target) {
        const ev = { target: target, defaultPrevented: false, preventDefault: function () { this.defaultPrevented = true; }, stopPropagation: function () { this.stopped = true; } };
        guard(ev);
        return ev;
    }
    const outside = env.doc.getElementById('todayTrifectaBtn');
    assert.strictEqual(press(outside).defaultPrevented, true);
    const reveal = env.today.all().filter(function (e) { return e.className === 'bq-tour-reveal'; })[0];
    assert.strictEqual(press(reveal).defaultPrevented, false);
    assert.strictEqual(press(label(env, 'Next')).defaultPrevented, false);
    const dlg = env.add(env.doc.body, 'div', 'tosModal');
    assert.strictEqual(press(dlg).defaultPrevented, false);
});

test('Need help? sheet opens search, Nacho, and chat, and hides chat in Lite', () => {
    const env = makeEnv();
    const tour = loadTour(env);
    tour.openNeedHelp();
    const sheet = env.doc.getElementById('bqNeedHelpSheet');
    assert.ok(sheet);
    const labels = sheet.all().filter(function (e) { return e.tagName === 'BUTTON'; }).map(function (e) { return e.textContent; });
    assert.deepStrictEqual(labels, ['Search the whole app', 'Ask Nacho', 'Ask in Global Chat', 'Close']);
    sheet.all().filter(function (e) { return e.textContent === 'Ask Nacho'; })[0].click();
    assert.strictEqual(env.doc.getElementById('bqNeedHelpSheet'), null);
    assert.ok(env.calls.indexOf('nacho') !== -1);
    const lite = makeEnv({ mode: 'lite' });
    const t2 = loadTour(lite);
    t2.openNeedHelp();
    const l2 = lite.doc.getElementById('bqNeedHelpSheet').all().filter(function (e) { return e.tagName === 'BUTTON'; }).map(function (e) { return e.textContent; });
    assert.deepStrictEqual(l2, ['Search the whole app', 'Ask Nacho', 'Close']);
});

// ---------------------------------------------------------------------
// Hooks in onboarding.js, Home, Settings, SW
// ---------------------------------------------------------------------

function makeOnboardingEnv(opts) {
    opts = opts || {};
    const store = memStore(opts.store);
    const appended = [];
    const added = [];
    const tourCalls = [];
    const ready = {};
    const done = [];
    const skipped = [];
    const classes = {};
    const doc = {
        readyState: 'loading',
        addEventListener: function () {},
        getElementById: function () { return null; },
        querySelector: function () { return null; },
        querySelectorAll: function () { return []; },
        createElement: function (t) { return { tagName: t, style: {}, appendChild: function () {}, setAttribute: function () {}, querySelector: function () { return null; } }; },
        head: { appendChild: function (el) { appended.push(el); } },
        body: { appendChild: function () {}, classList: { contains: function () { return false; } } },
        documentElement: { classList: {
            add: function () { for (const c of arguments) classes[c] = true; },
            remove: function () { for (const c of arguments) delete classes[c]; }
        } }
    };
    const queue = {
        ready: function (k, fn) { ready[k] = fn; },
        skip: function (k) { skipped.push(k); },
        done: function (k) { done.push(k); },
        pump: function () {},
        stateOf: function () { return 'pending'; },
        isTurn: function () { return false; }
    };
    const sandbox = {
        console: console,
        Date: Date,
        setTimeout: function () { return 0; },
        clearTimeout: function () {},
        clearInterval: function () {},
        localStorage: store,
        sessionStorage: { getItem: function () { return null; }, setItem: function () {} },
        auth: { currentUser: { uid: opts.uid || 'acctA', isAnonymous: false, metadata: { creationTime: opts.created || '2026-12-03T12:00:00.000Z' } } },
        currentUser: { uid: opts.uid || 'acctA', created: opts.created || '2026-12-03T12:00:00.000Z' },
        db: { collection: function () { return { doc: function () { return { set: function () { return Promise.resolve(); } }; } }; } },
        firebase: { functions: function () { return { httpsCallable: function () { return function () { return Promise.resolve({ data: { ok: true } }); }; } }; } },
        document: doc,
        location: { hash: '' },
        addEventListener: function () {},
        TOS_CURRENT_VERSION: 4
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.self = sandbox;
    sandbox.btcOnboardingQueue = queue;
    sandbox.applySimplifiedHome = function () {};
    sandbox.startNachoQuest = function () {};
    sandbox._showNachoQuestOverlay = function () { tourCalls.push('quest-overlay'); };
    sandbox.hideUsernamePrompt = function () { tourCalls.push('hideSettings'); };
    vm.createContext(sandbox);
    vm.runInContext(read('onboarding.js.src'), sandbox);
    // The real startNachoQuest and _showNachoQuestOverlay are replaced after load so the test sees the calls.
    sandbox.startNachoQuest = function () { tourCalls.push('pill'); };
    sandbox._showNachoQuestOverlay = function () { tourCalls.push('quest-overlay'); };
    return { w: sandbox, store: store, appended: appended, tourCalls: tourCalls, ready: ready, done: done, skipped: skipped, classes: classes };
}

function tourScripts(env) {
    return env.appended.filter(function (el) { return el && typeof el.src === 'string' && el.src.indexOf('guided-tour.js') !== -1; });
}

function stubTour(env, pending) {
    const calls = env.tourCalls;
    env.w.bqGuidedTour = {
        markPending: function () { calls.push('markPending'); },
        resume: function () { calls.push('resume'); },
        start: function (o) { calls.push('start:' + (o && o.replay ? 'replay' : 'auto')); },
        openNeedHelp: function () { calls.push('help'); },
        isPending: function () { return !!pending; }
    };
}

test('onboarding: a brand-new player loads the tour script and is marked pending', () => {
    const env = makeOnboardingEnv();
    env.w.btcBeginSignedInOnboarding();
    assert.strictEqual(tourScripts(env).length, 1, 'the tour script is requested');
    assert.ok(tourScripts(env)[0].src.indexOf('/guided-tour.js?v=20261209_v2792') === 0);
    stubTour(env, true);
    tourScripts(env)[0].onload();
    assert.deepStrictEqual(env.tourCalls.filter(function (c) { return c === 'markPending'; }), ['markPending']);
});

test('onboarding: an existing player (already onboarded) never loads the tour or gets marked', () => {
    const env = makeOnboardingEnv({ store: { btc_intro_seen: '1' } });
    env.w.btcBeginSignedInOnboarding();
    assert.strictEqual(tourScripts(env).length, 0);
    assert.ok(env.tourCalls.indexOf('markPending') === -1);
    // Old accounts are onboarded by age, too.
    const old = makeOnboardingEnv({ created: '2026-10-01T12:00:00.000Z' });
    old.w.btcBeginSignedInOnboarding();
    assert.strictEqual(tourScripts(old).length, 0);
});

test('onboarding: a player whose tour was interrupted resumes it; someone else\'s pending state is ignored', () => {
    const mine = makeOnboardingEnv({ store: { btc_intro_seen: '1', btc_tour_state: JSON.stringify({ u: 'acctA', s: 'pending', n: 1 }) } });
    mine.w.btcBeginSignedInOnboarding();
    assert.strictEqual(tourScripts(mine).length, 1);
    stubTour(mine, true);
    tourScripts(mine)[0].onload();
    assert.deepStrictEqual(mine.tourCalls.filter(function (c) { return c === 'resume'; }), ['resume']);
    assert.ok(mine.classes['bq-tour-player'], 'Your Quest Begins stays replaced');
    const other = makeOnboardingEnv({ store: { btc_intro_seen: '1', btc_tour_state: JSON.stringify({ u: 'acctZ', s: 'pending', n: 1 }) } });
    other.w.btcBeginSignedInOnboarding();
    assert.strictEqual(tourScripts(other).length, 0);
    assert.ok(!other.classes['bq-tour-player']);
    const done = makeOnboardingEnv({ store: { btc_intro_seen: '1', btc_tour_state: JSON.stringify({ u: 'acctA', s: 'done', how: 'skip' }) } });
    done.w.btcBeginSignedInOnboarding();
    assert.strictEqual(tourScripts(done).length, 0, 'a finished tour never reloads the script');
    assert.ok(done.classes['bq-tour-player']);
});

test('onboarding: after the questions the tour replaces the starter quest card (the pill stays)', () => {
    const env = makeOnboardingEnv();
    env.w.btcBeginSignedInOnboarding();
    stubTour(env, true);
    tourScripts(env)[0].onload();
    env.tourCalls.length = 0;
    assert.strictEqual(typeof env.ready.quest, 'function');
    env.ready.quest();
    assert.ok(env.tourCalls.indexOf('pill') !== -1);
    assert.ok(env.tourCalls.indexOf('quest-overlay') === -1, 'no full-screen quest card');
    assert.ok(env.tourCalls.indexOf('start:auto') !== -1);
    assert.deepStrictEqual(env.done, ['quest']);
});

test('onboarding: if the tour is not pending (for example the script failed) the old starter quest card still shows', () => {
    const env = makeOnboardingEnv();
    env.w.btcBeginSignedInOnboarding();
    env.tourCalls.length = 0;
    env.ready.quest();
    assert.ok(env.tourCalls.indexOf('quest-overlay') !== -1);
    assert.ok(env.tourCalls.indexOf('start:auto') === -1);
});

test('onboarding: a script that cannot load clears the tour state and the hiding classes', () => {
    const env = makeOnboardingEnv();
    env.store.setItem('btc_tour_state', JSON.stringify({ u: 'acctA', s: 'pending', n: 0 }));
    env.w.btcBeginSignedInOnboarding();
    env.classes['bq-tour-pending'] = true;
    tourScripts(env)[0].onerror();
    assert.strictEqual(env.store.getItem('btc_tour_state'), null);
    assert.ok(!env.classes['bq-tour-pending'] && !env.classes['bq-tour-player']);
});

test('onboarding: the replay and Need help? entry points close Settings and use the tour', () => {
    const env = makeOnboardingEnv({ store: { btc_intro_seen: '1' } });
    stubTour(env, false);
    env.w.bqReplayGuidedTour();
    env.w.bqOpenNeedHelp();
    assert.deepStrictEqual(env.tourCalls.filter(function (c) { return c === 'start:replay' || c === 'help' || c === 'hideSettings'; }),
        ['hideSettings', 'start:replay', 'hideSettings', 'help']);
});

test('the minified onboarding.js carries the tour hooks and the same script version as the source', () => {
    const min = read('onboarding.js');
    ['bqTourEnsure', 'bqReplayGuidedTour', 'bqOpenNeedHelp', 'btc_tour_state', '/guided-tour.js?v=20261209_v2792'].forEach(function (needle) {
        assert.ok(min.indexOf(needle) !== -1, needle);
        assert.ok(read('onboarding.js.src').indexOf(needle) !== -1, needle);
    });
});

test('Home has a Need help? button next to FAQ, and tour players keep it while the quest card is replaced', () => {
    const html = read('index.html');
    assert.strictEqual(html, read('404.html'));
    assert.ok(html.indexOf('id="bqNeedHelpBtn"') !== -1);
    assert.ok(html.indexOf('window.bqOpenNeedHelp') !== -1);
    assert.ok(html.indexOf('html.bq-tour-player #questGuideFull > div:first-child') !== -1);
    assert.ok(html.indexOf('showFAQ()') !== -1, 'FAQ button stays');
    // guided-tour.js is lazy-loaded, never a render-blocking tag.
    assert.ok(html.indexOf('src="/guided-tour.js') === -1);
});

test('Settings has "Show me around again" and Need help?', () => {
    const src = read('ranking.js');
    assert.ok(src.indexOf('id="settingsShowAround"') !== -1);
    assert.ok(src.indexOf('Show me around again') !== -1);
    assert.ok(src.indexOf('window.bqReplayGuidedTour') !== -1);
    assert.ok(src.indexOf('id="settingsNeedHelp"') !== -1);
    assert.ok(src.indexOf('Replay welcome tour') !== -1, 'the existing welcome replay stays');
});

test('no Nacho tips toggle is added', () => {
    assert.ok(!/nacho tips/i.test(SRC));
});

test('the tour touches no rules, functions, secrets, or account fields', () => {
    assert.ok(!/firebase\.functions|httpsCallable|\.collection\(|\.doc\(|firestore/i.test(SRC), 'guided-tour.js is client-only and local');
    assert.ok(!/AIza|secret|token|password/i.test(SRC));
    assert.ok(/const CACHE_NAME = 'btc-archive-v2792'/.test(read('sw.js')), 'SW is the release v2792, above v2748');
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
