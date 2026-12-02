// Display snapshot: sign-out and uid mismatch must drop it.
// The stored object is display-only and cannot carry private fields.
const assert = require('assert');
const display = require('../auth-display.js');

let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); console.log('✅ ' + name); passed++; }
    catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; }
}

function mem() {
    var data = {};
    return {
        getItem: function (k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
        setItem: function (k, v) { data[k] = String(v); },
        removeItem: function (k) { delete data[k]; },
        dump: function () { return data; }
    };
}

test('write keeps only display fields', () => {
    const storage = mem();
    const snap = display.write({
        uid: 'userUid123456',
        username: 'MeasurePleb',
        avatar: 'https://firebasestorage.googleapis.com/v0/b/x/o/a.jpg?alt=media',
        xp: 2500,
        email: 'secret@example.com',
        lightning: 'pleb@getalby.com',
        admin: true,
        idToken: 'tok',
        refreshToken: 'ref',
        stsTokenManager: { accessToken: 'nope' }
    }, storage);
    assert.deepStrictEqual(Object.keys(snap).sort(), ['avatar', 'level', 'uid', 'username', 'xp']);
    const raw = JSON.parse(storage.getItem(display.KEY));
    assert.strictEqual(raw.email, undefined);
    assert.strictEqual(raw.lightning, undefined);
    assert.strictEqual(raw.admin, undefined);
    assert.strictEqual(raw.idToken, undefined);
    assert.strictEqual(raw.refreshToken, undefined);
    assert.strictEqual(raw.stsTokenManager, undefined);
    assert.strictEqual(raw.username, 'MeasurePleb');
    assert.strictEqual(raw.level, 'Maxi');
    assert.strictEqual(raw.xp, 2500);
    assert.ok(raw.avatar.indexOf('https://firebasestorage.googleapis.com/') === 0);
});

test('unsafe avatar and private-looking urls are dropped', () => {
    assert.strictEqual(display.safeAvatar('javascript:alert(1)'), '');
    assert.strictEqual(display.safeAvatar('https://evil.example/a.png'), '');
    assert.strictEqual(display.safeAvatar('data:image/png;base64,aaaa'), '');
    const storage = mem();
    const snap = display.write({
        uid: 'userUid123456',
        username: 'Pleb',
        profilePic: 'https://evil.example/a.png',
        points: 10
    }, storage);
    assert.strictEqual(snap.avatar, '');
    assert.strictEqual(snap.level, 'Curious');
});

test('clear on sign-out removes the snapshot', () => {
    const storage = mem();
    display.write({ uid: 'userUid123456', username: 'MeasurePleb', xp: 144 }, storage);
    assert.ok(display.read(storage));
    const signedOut = display.plan(display.read(storage), null);
    assert.strictEqual(signedOut.action, 'clear');
    assert.strictEqual(signedOut.reason, 'signed-out');
    assert.strictEqual(signedOut.snapshot, null);
    display.clear(storage);
    assert.strictEqual(display.read(storage), null);
    assert.strictEqual(storage.getItem(display.KEY), null);
    const anon = display.plan({ uid: 'userUid123456', username: 'MeasurePleb', xp: 1 }, { uid: 'userUid123456', isAnonymous: true });
    assert.strictEqual(anon.action, 'clear');
    assert.strictEqual(anon.reason, 'signed-out');
});

test('uid mismatch clears and does not keep the previous account', () => {
    const stored = { uid: 'userUidAAAAAA', username: 'Alice', xp: 5000, email: 'alice@example.com' };
    const decision = display.plan(stored, { uid: 'userUidBBBBBB', isAnonymous: false });
    assert.strictEqual(decision.action, 'clear');
    assert.strictEqual(decision.reason, 'uid-mismatch');
    assert.strictEqual(decision.snapshot, null);
    const storage = mem();
    display.write({ uid: 'userUidAAAAAA', username: 'Alice', xp: 5000 }, storage);
    const next = display.plan(display.read(storage), { uid: 'userUidBBBBBB' });
    assert.strictEqual(next.action, 'clear');
    display.clear(storage);
    assert.strictEqual(display.read(storage), null);
    const same = display.plan({ uid: 'userUidAAAAAA', username: 'Alice', xp: 5000, email: 'alice@example.com' }, { uid: 'userUidAAAAAA' });
    assert.strictEqual(same.action, 'keep');
    assert.strictEqual(same.snapshot.username, 'Alice');
    assert.strictEqual(same.snapshot.email, undefined);
});

test('pending auth keeps the display, and the module does not touch rewards', () => {
    const pending = display.plan({ uid: 'userUid123456', username: 'MeasurePleb', xp: 10 }, undefined);
    assert.strictEqual(pending.action, 'show');
    assert.strictEqual(pending.snapshot.username, 'MeasurePleb');
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'auth-display.js'), 'utf8');
    assert.ok(src.indexOf('awardPoints') === -1);
    assert.ok(src.indexOf('rankingReady') === -1);
    assert.ok(src.indexOf('_isAdminClaim') === -1);
    assert.ok(src.indexOf('httpsCallable') === -1);
});

test('ranking drops the snapshot on sign-out, delete, and a different uid', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'ranking.js'), 'utf8');
    const signOutAt = src.indexOf('async function signOutUser');
    const signOut = src.slice(signOutAt, src.indexOf('window.hideUsernamePrompt', signOutAt));
    assert.ok(signOut.indexOf('clearAuthDisplay()') !== -1);
    assert.ok(signOut.indexOf('clearAuthDisplay()') < signOut.indexOf('auth.signOut()'));
    const delAt = src.indexOf('window.confirmDeleteAccount');
    const del = src.slice(delAt, delAt + 4500);
    assert.ok(del.indexOf('clearAuthDisplay()') !== -1);
    const listenAt = src.indexOf('auth.onAuthStateChanged(user => {');
    const listen = src.slice(listenAt, listenAt + 2500);
    assert.ok(listen.indexOf('prevUid !== user.uid') !== -1);
    assert.ok(listen.indexOf('clearAuthDisplay()') !== -1);
    const pubAt = src.indexOf('function publishAuthDisplay');
    const pub = src.slice(pubAt, pubAt + 700);
    assert.ok(pub.indexOf('auth.currentUser.uid !== uid') !== -1);
    assert.ok(pub.indexOf('isAnonymous') !== -1);
    assert.ok(pub.indexOf('awardPoints') === -1);
    assert.ok(pub.indexOf('httpsCallable') === -1);
});

test('needs2fa replaces a name and is not painted', () => {
    const storage = mem();
    display.write({ uid: 'userUid123456', username: 'MeasurePleb', xp: 2500 }, storage);
    const marked = display.markNeeds2fa('userUid123456', storage);
    assert.deepStrictEqual(marked, { uid: 'userUid123456', needs2fa: true });
    const raw = JSON.parse(storage.getItem(display.KEY));
    assert.strictEqual(raw.username, undefined);
    assert.strictEqual(raw.xp, undefined);
    assert.strictEqual(raw.needs2fa, true);
    const read = display.read(storage);
    assert.strictEqual(read.needs2fa, true);
    assert.strictEqual(read.username, undefined);
    const pending = display.plan(read, undefined);
    assert.strictEqual(pending.action, 'hide');
    assert.strictEqual(pending.snapshot, null);
    const signedOut = display.plan(read, null);
    assert.strictEqual(signedOut.action, 'clear');
    assert.strictEqual(signedOut.reason, 'signed-out');
    const anon = display.plan(read, { uid: 'anonUid123456', isAnonymous: true });
    assert.strictEqual(anon.action, 'clear');
    const sameUser = display.plan(read, { uid: 'userUid123456', isAnonymous: false });
    assert.strictEqual(sameUser.action, 'hide');
    assert.strictEqual(display.sanitize({ uid: 'userUid123456', username: 'MeasurePleb', needs2fa: true, xp: 10 }), null);
});

test('needs2fa marker clears when the session is signed out or anonymous', () => {
    const storage = mem();
    const prevLocal = global.localStorage;
    const prevSession = global.sessionStorage;
    global.localStorage = storage;
    global.sessionStorage = mem();
    try {
        display.markNeeds2fa('userUid123456', storage);
        const signedOut = display.reconcile(null);
        assert.strictEqual(signedOut.action, 'clear');
        assert.strictEqual(display.read(storage), null);

        display.markNeeds2fa('userUid123456', storage);
        const anon = display.reconcile({ uid: 'anonUid123456', isAnonymous: true });
        assert.strictEqual(anon.action, 'clear');
        assert.strictEqual(display.read(storage), null);

        display.markNeeds2fa('userUid123456', storage);
        global.sessionStorage.setItem('btc_redirect_pending', '1');
        const waiting = display.reconcile(null);
        assert.strictEqual(waiting.action, 'hide');
        assert.strictEqual(display.read(storage).needs2fa, true);
    } finally {
        if (prevLocal === undefined) delete global.localStorage;
        else global.localStorage = prevLocal;
        if (prevSession === undefined) delete global.sessionStorage;
        else global.sessionStorage = prevSession;
    }
});

test('home chip follows XP hide lists and lite still shows it', () => {
    assert.strictEqual(display.showsLevelChip('lite'), true);
    assert.strictEqual(display.showsLevelChip('beginner'), true);
    assert.strictEqual(display.showsLevelChip('intermediate'), true);
    assert.strictEqual(display.showsLevelChip('advanced'), true);
    assert.strictEqual(display.showsLevelChip(''), true);
    assert.strictEqual(display.showsLevelChip('custom', { custom: ['dailyXpMeter'] }), false);
    assert.strictEqual(display.showsLevelChip('custom', { custom: ['userDisplay', 'aiToolsBtn'] }), false);
    assert.strictEqual(display.showsLevelChip('custom', { custom: ['aiToolsBtn'] }), true);
});

test('snapshot paints the name label and leaves a live mobile bar alone', () => {
    const storage = mem();
    const snap = display.write({ uid: 'userUid123456', username: 'MeasurePleb', xp: 2500 }, storage);
    const nodes = {};
    function make(id) {
        const node = {
            id: id,
            attrs: {},
            text: '',
            children: [],
            style: {},
            classList: {
                _c: {},
                add: function (c) { this._c[c] = 1; },
                remove: function (c) { delete this._c[c]; }
            },
            setAttribute: function (k, v) { this.attrs[k] = String(v); },
            getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
            removeAttribute: function (k) { delete this.attrs[k]; },
            appendChild: function (child) { this.children.push(child); }
        };
        Object.defineProperty(node, 'textContent', {
            get: function () { return node.text; },
            set: function (v) { node.text = String(v); node.children = []; }
        });
        nodes[id] = node;
        return node;
    }
    const mobile = make('mobileUserInfo');
    mobile.textContent = '₿ $64000 ⛓️ 800000 ⏳ +1200';
    mobile.setAttribute('data-auth-live', '1');
    make('mobileUserLabel');
    const chip = make('homeSignedInChip');
    const btn = make('authBtn');
    const doc = {
        documentElement: make('html'),
        body: make('body'),
        getElementById: function (id) { return nodes[id] || null; },
        createElement: function () { return make('el' + Math.random()); },
        createTextNode: function (t) { return { textContent: String(t) }; }
    };
    const prev = global.document;
    global.document = doc;
    try {
        display.paint(snap);
        assert.strictEqual(mobile.textContent, '₿ $64000 ⛓️ 800000 ⏳ +1200');
        assert.strictEqual(mobile.getAttribute('data-auth-live'), '1');
        assert.ok(chip.classList._c.on);
        const chipText = chip.children.map(function (child) { return child.textContent || ''; }).join('');
        assert.ok(chipText.indexOf('MeasurePleb') !== -1);
        assert.ok(btn.textContent.indexOf('MeasurePleb') !== -1);
        display.paint(null);
        assert.strictEqual(mobile.textContent, '₿ $64000 ⛓️ 800000 ⏳ +1200');
    } finally {
        if (prev === undefined) delete global.document;
        else global.document = prev;
    }
});

test('ranking holds the snapshot and the settings button until totp succeeds', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'ranking.js'), 'utf8');
    const loadAt = src.indexOf('async function loadUser');
    const load = src.slice(loadAt, src.indexOf('function homeSignedInNow'));
    const gate = load.indexOf('await window._serverTotpAllows');
    assert.ok(gate > 0);
    const before = load.slice(0, gate);
    assert.ok(before.indexOf('currentUser.totpEnabled') !== -1);
    assert.ok(before.indexOf('holdAuthDisplayForTotp') !== -1);
    assert.ok(before.indexOf('_btcTotpHold = true') !== -1);
    assert.ok(before.indexOf('holdAuthDisplayForTotp') < before.indexOf('publishAuthDisplay'));
    const afterGate = load.slice(gate, gate + 900);
    assert.ok(afterGate.indexOf('_showTotpSignInChallenge') !== -1);
    assert.ok(afterGate.indexOf('return;') !== -1);
    assert.ok(afterGate.indexOf('noteTotpVerified(auth.currentUser.uid)') !== -1);
    assert.ok(afterGate.indexOf('clearTotpVerified()') !== -1);
    const btn = src.slice(src.indexOf('function updateAuthButton'), src.indexOf('Check all possible ways a user can be'));
    assert.ok(btn.indexOf('_btcTotpHold') !== -1);
    assert.ok(btn.indexOf('applyGuestAuthButton(btn)') !== -1);
    assert.strictEqual(btn.indexOf('showSettings'), -1);
    const failAt = src.indexOf('window._submitTotpSignIn = async function');
    const fail = src.slice(failAt, failAt + 2800);
    assert.ok(fail.indexOf('clearAuthDisplay()') !== -1);
    const showAt = src.indexOf('window._showTotpSignInChallenge = function');
    const show = src.slice(showAt, showAt + 500);
    assert.ok(show.indexOf('holdAuthDisplayForTotp') !== -1);
    assert.ok(show.indexOf('signOutUser(true)') === -1 || src.indexOf('signOutUser(true)') !== -1);
    const pubAt = src.indexOf('function publishAuthDisplay');
    const pub = src.slice(pubAt, pubAt + 900);
    assert.ok(pub.indexOf('data.totpEnabled && !totpVerifiedFor(uid)') !== -1);
    assert.ok(pub.indexOf('holdAuthDisplayForTotp') !== -1);
    assert.ok(pub.indexOf('.write(') > pub.indexOf('data.totpEnabled'));
});

const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'ranking.js'), 'utf8');

function extract(name) {
    const start = src.indexOf('function ' + name);
    assert.ok(start !== -1, 'missing ' + name);
    let i = src.indexOf('{', start);
    let depth = 0;
    for (; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') {
            depth--;
            if (depth === 0) return src.slice(start, i + 1);
        }
    }
    throw new Error('unclosed ' + name);
}

test('2FA hold resets the auth button to the guest control', () => {
    const vm = require('vm');
    const hold = src.slice(src.indexOf('if (window._btcTotpHold)'), src.indexOf('Check all possible ways a user can be'));
    assert.ok(hold.indexOf('applyGuestAuthButton(btn)') !== -1);
    assert.ok(hold.indexOf('return;') > hold.indexOf('applyGuestAuthButton(btn)'));
    assert.strictEqual(hold.indexOf('showSettings'), -1);
    const guest = extract('applyGuestAuthButton');
    assert.ok(guest.indexOf('showUsernamePrompt') !== -1);
    assert.strictEqual(guest.indexOf('showSettings'), -1);
    assert.ok(guest.indexOf("background = 'var(--accent)'") !== -1);
    assert.ok(guest.indexOf("border = 'none'") !== -1);
    assert.ok(guest.indexOf("color = '#000'") !== -1);
    assert.ok(guest.indexOf("display = 'block'") !== -1);
    assert.ok(guest.indexOf("removeAttribute('data-auth-live')") !== -1);
    const prompt = src.slice(src.indexOf('function showUsernamePrompt'), src.indexOf('function showAccountInfo'));
    assert.ok(prompt.indexOf('window._btcTotpHold') !== -1);
    assert.ok(prompt.indexOf('window._btcTotpHold') < prompt.indexOf('showAccountInfo()'));
    const settings = src.slice(src.indexOf('function showSettingsPage'), src.indexOf('function showSettingsPage') + 280);
    assert.ok(settings.indexOf('if (window._btcTotpHold) return;') !== -1);

    const sandbox = { console: console };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(guest, sandbox);
    let opened = '';
    sandbox.showUsernamePrompt = function () { opened = 'guest'; };
    sandbox.showSettings = function () { opened = 'settings'; };
    const btn = {
        attrs: { 'data-auth-live': '1', 'data-auth-display': '1' },
        style: { background: 'none', border: '2px solid #3b82f6', color: '#3b82f6', display: 'none' },
        textContent: 'Name - Settings',
        onclick: function () { sandbox.showSettings(); },
        removeAttribute: function (k) { delete this.attrs[k]; },
        getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; }
    };
    sandbox.applyGuestAuthButton(btn);
    assert.strictEqual(btn.textContent, 'Create Free Account / Sign In');
    assert.strictEqual(btn.style.display, 'block');
    assert.strictEqual(btn.style.background, 'var(--accent)');
    assert.strictEqual(btn.style.border, 'none');
    assert.strictEqual(btn.style.color, '#000');
    assert.strictEqual(btn.getAttribute('data-auth-live'), null);
    assert.strictEqual(btn.getAttribute('data-auth-display'), null);
    btn.onclick();
    assert.strictEqual(opened, 'guest');
    btn.onmouseover();
    assert.strictEqual(btn.style.transform, 'scale(1.02)');
    assert.strictEqual(btn.style.background, 'var(--accent)');
    btn.onmouseout();
    assert.strictEqual(btn.style.transform, 'scale(1)');
});

test('2FA verified flag is stored and compared per uid', () => {
    const vm = require('vm');
    const sandbox = { console: console };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        extract('totpVerifiedFor') + '\n' + extract('noteTotpVerified') + '\n' + extract('clearTotpVerified') + '\n' + extract('clearTotpHold') + '\n' + extract('syncTotpVerified'),
        sandbox
    );
    assert.strictEqual(sandbox.totpVerifiedFor('uidAaaaaaaa'), false);
    sandbox.noteTotpVerified('uidAaaaaaaa');
    assert.strictEqual(sandbox.totpVerifiedFor('uidAaaaaaaa'), true);
    assert.strictEqual(sandbox.totpVerifiedFor('uidBbbbbbbb'), false);
    sandbox.syncTotpVerified({ uid: 'uidAaaaaaaa', isAnonymous: false });
    assert.strictEqual(sandbox.totpVerifiedFor('uidAaaaaaaa'), true);
    sandbox.syncTotpVerified({ uid: 'uidBbbbbbbb', isAnonymous: false });
    assert.strictEqual(sandbox.totpVerifiedFor('uidAaaaaaaa'), false);
    assert.strictEqual(sandbox._btcTotpVerifiedUid, '');
    sandbox.noteTotpVerified('uidAaaaaaaa');
    sandbox.syncTotpVerified({ uid: 'anonUid12345', isAnonymous: true });
    assert.strictEqual(sandbox.totpVerifiedFor('uidAaaaaaaa'), false);
    sandbox.noteTotpVerified('uidAaaaaaaa');
    sandbox.syncTotpVerified(null);
    assert.strictEqual(sandbox.totpVerifiedFor('uidAaaaaaaa'), false);
    sandbox.noteTotpVerified('uidAaaaaaaa');
    sandbox.clearTotpVerified();
    assert.strictEqual(sandbox.totpVerifiedFor('uidAaaaaaaa'), false);

    const listenAt = src.indexOf('auth.onAuthStateChanged(user => {');
    const listen = src.slice(listenAt, listenAt + 500);
    assert.ok(listen.indexOf('syncTotpVerified(user)') !== -1);
    const signOutAt = src.indexOf('async function signOutUser');
    const signOut = src.slice(signOutAt, src.indexOf('window.hideUsernamePrompt', signOutAt));
    assert.ok(signOut.indexOf('clearTotpVerified()') !== -1);
    assert.ok(signOut.indexOf('clearTotpVerified()') < signOut.indexOf('auth.signOut()'));
    assert.strictEqual(src.indexOf('_btcTotpVerified = true'), -1);
    assert.strictEqual(src.indexOf('_btcTotpVerified = false'), -1);
});

function dom() {
    const nodes = {};
    function make(id) {
        const node = {
            id: id,
            attrs: {},
            text: '',
            children: [],
            style: {},
            classList: {
                _c: {},
                add: function (c) { this._c[c] = 1; },
                remove: function (c) { delete this._c[c]; },
                contains: function (c) { return !!this._c[c]; }
            },
            setAttribute: function (k, v) { this.attrs[k] = String(v); },
            getAttribute: function (k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
            removeAttribute: function (k) { delete this.attrs[k]; },
            appendChild: function (child) { this.children.push(child); }
        };
        Object.defineProperty(node, 'textContent', {
            get: function () { return node.text; },
            set: function (v) { node.text = String(v); node.children = []; }
        });
        if (id) nodes[id] = node;
        return node;
    }
    const doc = {
        documentElement: make('html'),
        body: make('body'),
        getElementById: function (id) { return nodes[id] || null; },
        createElement: function (tag) { return make(''); },
        createTextNode: function (t) { return { textContent: String(t) }; }
    };
    make('homeSignedInChip');
    make('authBtn');
    make('rankBar');
    make('homeSatsValue');
    doc.getElementById('homeSatsValue').textContent = '—';
    return { doc: doc, nodes: nodes };
}

function withPage(storage, fn) {
    const page = dom();
    const prevDoc = global.document;
    const prevLocal = global.localStorage;
    const prevEarly = global._btcEarlyAuthUser;
    global.document = page.doc;
    global.localStorage = storage;
    delete global._btcEarlyAuthUser;
    try { fn(page); }
    finally {
        if (prevDoc === undefined) delete global.document;
        else global.document = prevDoc;
        if (prevLocal === undefined) delete global.localStorage;
        else global.localStorage = prevLocal;
        if (prevEarly === undefined) delete global._btcEarlyAuthUser;
        else global._btcEarlyAuthUser = prevEarly;
    }
}

const UID = 'userUid123456';
function profileCache(extra) {
    return Object.assign({
        uid: UID,
        ts: Date.now() - (10 * 86400000),
        twoFa: false,
        data: {
            username: 'MeasurePleb',
            points: 2500,
            email: 'secret@example.com',
            idToken: 'tok',
            totpEnabled: false
        }
    }, extra || {});
}

test('cached non-2FA profile paints level, sats, rank, and the button', () => {
    const storage = mem();
    storage.setItem('btc_last_auth_uid', UID);
    storage.setItem(display.PROFILE_KEY, JSON.stringify(profileCache()));
    display.write({ uid: UID, username: 'MeasurePleb', xp: 2500 }, storage);
    withPage(storage, function (page) {
        display.applyBoot();
        const bar = page.nodes.rankBar;
        const barText = [bar.textContent].concat(bar.children.map(function (c) { return c.textContent; })).join(' ');
        assert.ok(barText.indexOf('Maxi') !== -1, barText);
        assert.ok(barText.indexOf('MeasurePleb') !== -1, barText);
        assert.ok(barText.indexOf('XP') !== -1, barText);
        assert.strictEqual(bar.getAttribute('data-profile-cache'), '1');
        assert.strictEqual(page.nodes.homeSatsValue.textContent, Number(display.claimableDisplay({ points: 2500 })).toLocaleString());
        assert.ok(page.nodes.authBtn.textContent.indexOf('MeasurePleb') !== -1);
        assert.ok(page.doc.documentElement.classList.contains('home-signed-in'));
        assert.strictEqual(barText.indexOf('secret@example.com'), -1);
        assert.strictEqual(barText.indexOf('tok'), -1);
        const view = display.profileView(profileCache());
        assert.strictEqual(view.email, undefined);
        assert.strictEqual(view.idToken, undefined);
    });
});

test('uid mismatch does not paint the cached profile and auth null clears it', () => {
    const storage = mem();
    storage.setItem('btc_last_auth_uid', 'userUidBBBBBB');
    storage.setItem(display.PROFILE_KEY, JSON.stringify(profileCache()));
    display.write({ uid: UID, username: 'MeasurePleb', xp: 2500 }, storage);
    const mismatch = display.earlyProfileDecision(display.readProfile(storage), 'userUidBBBBBB');
    assert.strictEqual(mismatch.action, 'skip');
    assert.strictEqual(mismatch.reason, 'uid-mismatch');
    withPage(storage, function (page) {
        display.applyBoot();
        assert.strictEqual(page.nodes.rankBar.getAttribute('data-profile-cache'), null);
        assert.strictEqual(page.nodes.homeSatsValue.textContent, '—');
        assert.ok(!page.doc.documentElement.classList.contains('home-signed-in'));
        assert.strictEqual(page.nodes.authBtn.textContent.indexOf('MeasurePleb'), -1);
    });
    storage.setItem('btc_last_auth_uid', UID);
    withPage(storage, function (page) {
        display.applyBoot();
        assert.strictEqual(page.nodes.rankBar.getAttribute('data-profile-cache'), '1');
        global._btcEarlyAuthUser = null;
        display.applyBoot();
        assert.strictEqual(page.nodes.rankBar.getAttribute('data-profile-cache'), null);
        assert.strictEqual(page.nodes.homeSatsValue.textContent, '—');
        assert.ok(!page.doc.documentElement.classList.contains('home-signed-in'));
        assert.strictEqual(display.read(storage), null);
    });
});

test('2FA flag set or unknown holds the cached profile', () => {
    const storage = mem();
    storage.setItem('btc_last_auth_uid', UID);
    const on = display.earlyProfileDecision(profileCache({ twoFa: true, data: { username: 'MeasurePleb', points: 2500, totpEnabled: true } }), UID);
    assert.strictEqual(on.action, 'hold');
    assert.strictEqual(on.reason, 'needs2fa');
    const unknown = display.earlyProfileDecision(profileCache({ twoFa: undefined, data: { username: 'MeasurePleb', points: 2500 } }), UID);
    assert.strictEqual(unknown.action, 'hold');
    assert.strictEqual(unknown.reason, 'unknown-2fa');
    const legacyOff = JSON.parse(JSON.stringify(profileCache()));
    delete legacyOff.twoFa;
    assert.strictEqual(display.earlyProfileDecision(legacyOff, UID).action, 'paint');
    const missingFlag = JSON.parse(JSON.stringify(profileCache({ data: { username: 'MeasurePleb', points: 2500 } })));
    delete missingFlag.twoFa;
    assert.strictEqual(display.earlyProfileDecision(missingFlag, UID).action, 'hold');
    storage.setItem(display.PROFILE_KEY, JSON.stringify(profileCache({ twoFa: true })));
    display.write({ uid: UID, username: 'MeasurePleb', xp: 2500 }, storage);
    withPage(storage, function (page) {
        display.applyBoot();
        assert.strictEqual(page.nodes.rankBar.getAttribute('data-profile-cache'), null);
        assert.strictEqual(page.nodes.homeSatsValue.textContent, '—');
        assert.ok(!page.doc.documentElement.classList.contains('home-signed-in'));
        const chipText = page.nodes.homeSignedInChip.children.map(function (c) { return c.textContent || ''; }).join('') + page.nodes.homeSignedInChip.textContent;
        assert.strictEqual(chipText.indexOf('MeasurePleb'), -1);
    });
    storage.setItem(display.PROFILE_KEY, JSON.stringify(legacyOff));
    withPage(storage, function (page) {
        display.applyBoot();
        assert.strictEqual(page.nodes.rankBar.getAttribute('data-profile-cache'), '1');
        assert.ok(page.doc.documentElement.classList.contains('home-signed-in'));
    });
    storage.setItem(display.PROFILE_KEY, JSON.stringify(missingFlag));
    withPage(storage, function (page) {
        display.applyBoot();
        assert.strictEqual(page.nodes.rankBar.getAttribute('data-profile-cache'), null);
        assert.strictEqual(page.nodes.homeSatsValue.getAttribute('data-profile-cache'), null);
    });
});

test('ranking treats the profile cache as stale-while-revalidate and stamps 2FA', () => {
    const fs = require('fs');
    const path = require('path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'ranking.js'), 'utf8');
    const boot = fs.readFileSync(path.join(__dirname, '..', 'app-check-boot.js'), 'utf8');
    assert.strictEqual(src.indexOf('(Date.now() - _cp.ts) < 86400000'), -1);
    assert.ok(src.indexOf('_cachedProfile.twoFa === false') !== -1);
    assert.ok(src.indexOf('function saveProfileCache') !== -1);
    assert.ok(src.indexOf('function stampProfileTwoFa') !== -1);
    const hold = src.slice(src.indexOf('function holdAuthDisplayForTotp'), src.indexOf('function publishAuthDisplay'));
    assert.ok(hold.indexOf('stampProfileTwoFa(uid, true)') !== -1);
    const pub = src.slice(src.indexOf('function publishAuthDisplay'), src.indexOf('function clearAuthDisplay'));
    assert.ok(pub.indexOf('stampProfileTwoFa(uid, false)') !== -1);
    assert.ok(pub.indexOf('stampProfileTwoFa(uid, false)') < pub.indexOf('.write('));
    assert.ok(boot.indexOf('firebase.appCheck().activate(') !== -1);
    assert.strictEqual(boot.indexOf('provider.initialize'), -1);
    assert.ok(boot.indexOf('ReCaptchaV3Provider') !== -1);
    assert.ok(boot.indexOf('_btcAppCheckForClaim') !== -1);
    assert.ok(boot.indexOf('new firebase.appCheck.ReCaptchaV3Provider') !== -1);
    assert.ok(boot.indexOf("Promise.reject(new Error('app-check-unavailable'))") !== -1);
    assert.strictEqual(boot.indexOf('expireTimeMillis: Date.now() - 1'), -1);
    assert.strictEqual(boot.indexOf('firebase.appCheck().activate(SITE_KEY, true)'), -1);
    assert.strictEqual((src.match(/firebase\.appCheck\(\)\.activate/g) || []).length, 1);
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed > 0 ? 1 : 0);
