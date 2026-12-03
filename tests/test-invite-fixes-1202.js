#!/usr/bin/env node
// Invite fixes 1 and 2: a steady tagged home link, and share text A.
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
    catch (e) { console.log('❌ ' + name + ': ' + e.message); failed++; }
}

function grab(src, name) {
    const re = new RegExp('function ' + name + '\\s*\\([^)]*\\)\\s*\\{');
    const m = re.exec(src);
    if (!m) throw new Error('missing function ' + name);
    let i = m.index + m[0].length;
    let depth = 1;
    while (i < src.length && depth) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}') depth--;
        i++;
    }
    return src.slice(m.index, i);
}

function loadInviteFns(code) {
    const src = read('tickets.js');
    const prelude = [
        "var INVITE_SRC_ALLOWED = { 'invite-card': 1, 'invite-settings': 1, 'invite-share': 1 };",
        "var INVITE_SHARE_TEXT = 'Come play Bitcoin Quest with me. Free quests, a few minutes a day.';"
    ].join('\n');
    const names = ['liveRefCode', 'inviteTaggedUrl', 'getReferralLink', 'shareHomeUrl', 'inviteSharePayload', 'shareInviteLink', 'copyInviteLink', '_inviteCountLine'];
    const sandbox = {
        encodeURIComponent: encodeURIComponent,
        getReferralCode: function () { return code || ''; },
        currentUser: code ? { referralCode: code } : null,
        navigator: { share: function (payload) { sandbox._shared = payload; return Promise.resolve(); } },
        document: { getElementById: function () { return null; } },
        window: {},
        showToast: function () {},
        _copyTextNow: function () { return false; }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(prelude + '\n' + names.map(function (name) { return grab(src, name); }).join('\n'), sandbox);
    return sandbox;
}

test('invite links stay on the home origin and carry an allowed src tag', () => {
    const fns = loadInviteFns('abc12345');
    assert.strictEqual(fns.inviteTaggedUrl('invite-card'), 'https://bitcoineducation.quest/?ref=abc12345&src=invite-card');
    assert.strictEqual(fns.inviteTaggedUrl('invite-settings'), 'https://bitcoineducation.quest/?ref=abc12345&src=invite-settings');
    assert.strictEqual(fns.inviteTaggedUrl('invite-share'), 'https://bitcoineducation.quest/?ref=abc12345&src=invite-share');
    assert.strictEqual(fns.inviteTaggedUrl('evil'), 'https://bitcoineducation.quest/?ref=abc12345&src=invite-card');
    assert.strictEqual(fns.inviteTaggedUrl('invite-share', 'zzz99999'), 'https://bitcoineducation.quest/?ref=zzz99999&src=invite-share');
    assert.strictEqual(fns.getReferralLink(), 'https://bitcoineducation.quest/?ref=abc12345&src=invite-card');
    assert.ok(!fns.getReferralLink().includes(String(fns.window && fns.window.location && fns.window.location.pathname || '___no___')));
    const bare = loadInviteFns('');
    assert.strictEqual(bare.inviteTaggedUrl('invite-share'), 'https://bitcoineducation.quest');
    assert.strictEqual(bare.getReferralLink(), 'https://bitcoineducation.quest');
});

test('Copy uses invite-card and Share uses invite-share, not the card URL', () => {
    const src = read('tickets.js');
    const copyBody = src.slice(src.indexOf('function copyInviteLink'), src.indexOf('function shareInviteLink'));
    const shareBody = src.slice(src.indexOf('function shareInviteLink'), src.indexOf('function inviteGuestSignup'));
    assert.ok(copyBody.includes("inviteTaggedUrl('invite-card')"));
    assert.ok(!copyBody.includes('linkEl.textContent'));
    assert.ok(shareBody.includes("inviteTaggedUrl('invite-share')"));
    assert.ok(!shareBody.includes('linkEl.textContent'));
    assert.ok(!shareBody.includes('getReferralLink()'));
    const fillBody = src.slice(src.indexOf('function _fillInviteCard'), src.indexOf('function _paintInviteCounts'));
    assert.ok(fillBody.includes("inviteTaggedUrl('invite-card')"));
    const fns = loadInviteFns('abc12345');
    fns.shareInviteLink();
    assert.strictEqual(fns._shared.url, 'https://bitcoineducation.quest/?ref=abc12345&src=invite-share');
    assert.strictEqual(fns._shared.title, 'Bitcoin Quest');
    assert.strictEqual(fns._shared.text, 'Come play Bitcoin Quest with me. Free quests, a few minutes a day.');
});

test('share text A has no reward rules and no URL', () => {
    const fns = loadInviteFns('abc12345');
    const payload = fns.inviteSharePayload(fns.inviteTaggedUrl('invite-share'));
    assert.strictEqual(payload.title, 'Bitcoin Quest');
    assert.strictEqual(payload.text, 'Come play Bitcoin Quest with me. Free quests, a few minutes a day.');
    assert.ok(!/https?:\/\//i.test(payload.text));
    assert.ok(!/bitcoineducation\.quest/i.test(payload.text));
    assert.ok(!/ticket|2,140|XP|Orange/i.test(payload.text));
    assert.ok(payload.url.includes('src=invite-share'));
});

test('invite card, settings, Nacho, and the feature list use the approved copy', () => {
    const html = read('index.html');
    const html404 = read('404.html');
    const tickets = read('tickets.js');
    const nacho = read('nacho.js');
    const features = read('features.registry.js');
    const earn = "When a friend you invite reaches 2,140 XP (Scholar exam points don't count), you both get 50 Orange Tickets once their account is 7 days old and passes the usual checks.";
    const how = "Share your link. Your friend signs up with it and plays. You'll both see their progress here.";
    assert.ok(html.includes(earn));
    assert.ok(html.includes(how));
    assert.ok(html404.includes(earn));
    assert.ok(html404.includes(how));
    assert.ok(!html.includes('both of you see it right away. The 50 Orange Tickets unlock'));
    assert.ok(!html.includes('the tracker updates for both of you'));
    assert.ok(tickets.includes('Open Invite card'));
    assert.ok(tickets.includes('id="inviteSettingsOpen"'));
    assert.ok(!tickets.includes('id="inviteSettingsLink"'));
    assert.ok(!tickets.includes('id="inviteSettingsEarn"'));
    assert.ok(!tickets.includes('id="referralStats"'));
    assert.ok(nacho.includes('Tip: Tap Invite on the home screen to share your link with a friend.'));
    assert.ok(!nacho.includes('Settings → Tickets'));
    assert.ok(features.includes('Tap Invite on the home screen. Copy or share your link.'));
    assert.ok(!features.includes('Open Invite friends.'));
    assert.ok(!features.includes('Share your referral link from the home page or Invite friends.'));
});

test('count line says friends joined and tickets earned', () => {
    const fns = loadInviteFns('abc12345');
    assert.strictEqual(fns._inviteCountLine({ invited: 0, reached: 0, qualifies: 0, joinedBefore: 0 }), 'No invites yet. Share your link to start.');
    assert.strictEqual(fns._inviteCountLine({ invited: 3, reached: 1, qualifies: 1, joinedBefore: 0 }), '3 friends joined · 1 reached 2,140 XP · 1 got tickets');
    assert.strictEqual(fns._inviteCountLine({ invited: 1, reached: 1, qualifies: 1, joinedBefore: 0 }), '1 friend joined · 1 reached 2,140 XP · 1 got tickets');
});

test('terms.html legal referral copy is unchanged', () => {
    const terms = read('terms.html');
    assert.ok(terms.includes('2,140 points'));
    assert.ok(terms.includes('50 Orange Tickets'));
    assert.ok(terms.includes('7 days'));
});

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failed) process.exit(1);
