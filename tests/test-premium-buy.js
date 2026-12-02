#!/usr/bin/env node
'use strict';
// In-app Premium buy screen (premium-buy.js): textContent-only DOM, final-sale
// box before payment, acceptNoRefunds sent, Jan 3 perks note, no trial copy,
// only Stripe / https BTCPay URLs followed, loaded identically on index/404.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'premium-buy.js'), 'utf8');
const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const notFound = fs.readFileSync(path.join(root, '404.html'), 'utf8');
let passed = 0;
let failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('✅ ' + name); }
    catch (e) { failed++; console.log('❌ ' + name + ': ' + e.message); }
}

test('no innerHTML / insertAdjacentHTML / document.write', function () {
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(js));
});
test('final-sale box required and acceptNoRefunds sent', function () {
    assert.ok(/agree\.checked !== true\) \{ msg\.textContent = REASONS\.terms_required; return; \}/.test(js));
    assert.ok(/acceptNoRefunds: true/.test(js));
    assert.ok(/All sales are final\. No refunds\./.test(js));
    assert.ok(js.indexOf("You're charged today.") !== -1);
    assert.ok(/Embers and Citadel cosmetics start ' \+ etDate\(st\.perksStartAtMs\) \+ ' at 12:00 AM ET\. Your other Premium perks start right away\./.test(js));
    assert.ok(!/free trial|7-day/i.test(js));
});
test('No Ads is highlighted first on the buy sheet, before paused/closed/offers (Phil, Nov 27)', function () {
    const r = js.slice(js.indexOf('function render('));
    const i = r.indexOf("'No ads anywhere in Bitcoin Quest, from the moment you buy.'");
    assert.ok(i > 0);
    assert.ok(i < r.indexOf('if (st.checkoutPaused) {'));
    assert.ok(i < r.indexOf('if (!st.checkoutOpen)'));
    assert.ok(i < r.indexOf('st.existingUserOffer'));
    assert.ok(/noAds\.id = 'bqPremiumNoAds'/.test(r));
    assert.ok(!/referral|free week/i.test(js.replace(/\/\/.*$/gm, '')));
});
test('kill switch and other server reasons have friendly messages', function () {
    ['kill_switch', 'terms_required', 'checkout_closed', 'founders_sold_out', 'founders_busy', 'hold_exists_ip', 'email_not_verified'].forEach(function (k) {
        assert.ok(js.indexOf(k + ':') !== -1, k);
    });
});
test('loaded on index.html and 404.html with the same buster', function () {
    const tag = '<script src="/premium-buy.js?v=20261202_v2749" defer></script>';
    assert.ok(index.includes(tag));
    assert.ok(notFound.includes(tag));
    assert.strictEqual(index, notFound);
});

const toasts = [];
const ctx = {
    location: { search: '', hostname: 'dev.bitcoineducation.quest', href: 'https://dev.bitcoineducation.quest/', assign: function () {} },
    URL: URL,
    URLSearchParams: URLSearchParams,
    sessionStorage: { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} },
    history: { replaceState: function () {}, state: null },
    document: { readyState: 'complete', addEventListener: function () {}, createElement: function () { return {}; }, body: { appendChild: function () {} } },
    showToast: function (m) { toasts.push(m); },
    setTimeout: setTimeout,
    Intl: Intl,
};
ctx.window = ctx;
vm.runInNewContext(js, ctx);
const T = ctx._bqPremiumBuyTest;
test('window.bqOpenPremium is exposed', function () {
    assert.strictEqual(typeof ctx.bqOpenPremium, 'function');
});
test('offer video: path comes only from getPremiumStatus.video, random names only; nothing hard-coded (Dec 2 spec, Red Team L2-1)', function () {
    const good = { src: '/assets/video/pv-' + 'a1'.repeat(16) + '.mp4', poster: '/assets/video/pv-' + 'b2'.repeat(16) + '.jpg', title: 'Premium offer for verified players' };
    assert.strictEqual(T.videoFor({ video: good }).src, good.src);
    assert.strictEqual(T.videoFor({ video: good }).poster, good.poster);
    assert.strictEqual(T.videoFor({}), null, 'no video unless the server sent one');
    assert.strictEqual(T.videoFor(null), null);
    assert.strictEqual(T.videoFor({ existingUserOffer: { pct: 5, endsAtMs: 1 } }), null, 'an offer alone never shows a video');
    ['/assets/video/premium-jan3.mp4', '/assets/video/premium-inapp-v3.mp4', 'https://evil.example/pv-' + 'a1'.repeat(16) + '.mp4',
        '/assets/video/pv-' + 'a1'.repeat(15) + '.mp4', '/assets/video/../pv-' + 'a1'.repeat(16) + '.mp4', '//evil.example/x.mp4',
        '/assets/video/pv-' + 'A1'.repeat(16) + '.mp4', 'javascript:alert(1)'].forEach(function (u) {
        assert.strictEqual(T.videoFor({ video: { src: u } }), null, u);
    });
    assert.strictEqual(T.videoFor({ video: { src: good.src, poster: 'https://evil.example/p.jpg' } }).poster, '', 'bad poster dropped');
    assert.strictEqual(T.videoFor({ video: { src: good.src } }).title, 'Watch');
    // The public script names neither the offer percentages nor any video file.
    assert.ok(!/premium-inapp|premium-jan3|inapp-premium|\b5%|\b15%/.test(js), 'no offer numbers or video filenames in premium-buy.js');
    assert.ok(/preload = 'none'/.test(js) && /setAttribute\('playsinline'/.test(js) && /vid\.muted = true/.test(js));
    assert.ok(/vid\.addEventListener\('error', fail\)/.test(js));
    assert.ok(/prefers-reduced-motion: reduce/.test(js) && /else if \(!reduce\) start\(\)|!reduce\) start\(\)/.test(js));
    assert.ok(/height:min\(34vh,300px\)/.test(js) && /aria-expanded/.test(js));
    assert.ok(!/vid\.src = /.test(js.slice(0, js.indexOf('function start()'))), 'src is set only inside start()');
});
test('card: only checkout.stripe.com over https', function () {
    assert.strictEqual(T.safeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_test_1', 'card'), 'https://checkout.stripe.com/c/pay/cs_test_1');
    assert.strictEqual(T.safeCheckoutUrl('https://evil.example/pay', 'card'), null);
    assert.strictEqual(T.safeCheckoutUrl('http://checkout.stripe.com/x', 'card'), null);
    assert.strictEqual(T.safeCheckoutUrl('javascript:alert(1)', 'card'), null);
    assert.strictEqual(T.safeCheckoutUrl(null, 'card'), null);
});
test('bitcoin: pinned to the configured BTCPay host exactly (Red Team F3)', function () {
    const H = 'pay.example.com';
    assert.strictEqual(T.safeCheckoutUrl('https://pay.example.com/i/abc', 'lightning', H), 'https://pay.example.com/i/abc');
    assert.strictEqual(T.safeCheckoutUrl('https://PAY.example.com/i/abc', 'lightning', 'PAY.EXAMPLE.COM'), 'https://pay.example.com/i/abc');
    // No configured host: every bitcoin link refused.
    assert.strictEqual(T.safeCheckoutUrl('https://pay.example.com/i/abc', 'lightning'), null);
    assert.strictEqual(T.safeCheckoutUrl('https://pay.example.com/i/abc', 'lightning', ''), null);
    // Any other https host, look-alikes and sub/parent domains refused.
    ['https://evil.example/i/abc', 'https://pay.example.com.evil.example/i/abc', 'https://x.pay.example.com/i/abc',
        'https://example.com/i/abc', 'https://pay.example.co/i/abc', 'https://user@pay.example.com/i/abc',
        'https://pay.example.com:8443/i/abc', 'http://pay.example.com/i/abc', 'javascript:alert(1)',
        'https://dev.bitcoineducation.quest/x', 'https://checkout.stripe.com/c/pay/cs_test_1'].forEach(function (u) {
        assert.strictEqual(T.safeCheckoutUrl(u, 'lightning', H), null, u);
    });
    // A bad configured host (scheme, path, our own host) is refused too.
    assert.strictEqual(T.safeCheckoutUrl('https://pay.example.com/i/abc', 'lightning', 'https://pay.example.com'), null);
    assert.strictEqual(T.safeCheckoutUrl('https://dev.bitcoineducation.quest/x', 'lightning', 'dev.bitcoineducation.quest'), null);
    // Card links ignore btcpayHost and stay pinned to Stripe.
    assert.strictEqual(T.safeCheckoutUrl('https://pay.example.com/i/abc', 'card', H), null);
    assert.strictEqual(T.safeCheckoutUrl('https://x', 'other', H), null);
});
test('buy screen passes status btcpayHost to the link check and hides bitcoin without it', function () {
    assert.ok(/safeCheckoutUrl\(r && r\.url, state\.rail, st && st\.btcpayHost\)/.test(js));
    assert.ok(/if \(st\.lightningOpen && st\.btcpayHost\)/.test(js));
});
test('Founders seat hold countdown: "Your Founders seat is held for N minutes" (Red Team F2-R)', function () {
    const now = 1000000;
    assert.strictEqual(T.holdText(now + 10 * 60000, now), 'Your Founders seat is held for 10 minutes (10:00 left).');
    assert.strictEqual(T.holdText(now + 9 * 60000 + 5000, now), 'Your Founders seat is held for 10 minutes (9:05 left).');
    assert.strictEqual(T.holdText(now + 30000, now), 'Your Founders seat is held for 1 minute (0:30 left).');
    assert.strictEqual(T.holdMinutesLeft(now - 1, now), 0);
    // Founders checkout shows the hold box with a Pay now button instead of redirecting at once.
    assert.ok(/state\.plan === 'founders' && r && Number\(r\.holdExpMs\) > Date\.now\(\)/.test(js));
    assert.ok(/showHold\(holdBox, buy, u, Number\(r\.holdExpMs\)\)/.test(js));
    assert.ok(js.indexOf("'Your Founders seat hold ran out. Start again to hold a new seat.'") !== -1);
    assert.ok(/if \(Date\.now\(\) < expMs\) location\.assign\(url\)/.test(js));
    assert.ok(/founders_cooldown_ip:/.test(js));
    // Red Team N1: no promise that the checkout itself closes.
    assert.ok(js.indexOf('After that your seat is released and may go to someone else.') !== -1);
    assert.ok(js.indexOf('checkout closes') === -1);
});
test('portal: only billing.stripe.com', function () {
    assert.ok(T.safePortalUrl('https://billing.stripe.com/p/session/test_1'));
    assert.strictEqual(T.safePortalUrl('https://evil.example/p'), null);
});
test('prices format', function () {
    assert.strictEqual(T.usd(500), '$5');
    assert.strictEqual(T.usd(450), '$4.50');
    assert.strictEqual(T.usd(12750), '$127.50');
});
test('signed-out open asks to sign in (no checkout call)', function () {
    ctx.bqOpenPremium('founders');
    assert.ok(toasts.indexOf('Sign in to buy Premium.') !== -1);
});

test('Manage subscription only for active card subscribers (QA P2)', function () {
    assert.strictEqual(T.isCardSubscriber({ active: true, founders: false, autoRenew: true }), true);
    assert.strictEqual(T.isCardSubscriber({ active: true, founders: true, autoRenew: true }), false);
    assert.strictEqual(T.isCardSubscriber({ active: true, founders: false, autoRenew: false }), false);
    assert.strictEqual(T.isCardSubscriber({ active: false, autoRenew: true }), false);
    assert.strictEqual(T.isCardSubscriber(null), false);
    assert.ok(/isCardSubscriber\(st\)\) body\.appendChild\(billingButton\(\)\)/.test(js));
});
test('Settings > Account has a hidden billing slot mounted by premium-buy.js', function () {
    const ranking = fs.readFileSync(path.join(root, 'ranking.js'), 'utf8');
    assert.ok(ranking.indexOf('<div id="settingsPremiumBilling" hidden') !== -1);
    assert.ok(ranking.indexOf("window.bqPremiumBilling(document.getElementById('settingsPremiumBilling'))") !== -1);
    assert.strictEqual(typeof ctx.bqPremiumBilling, 'function');
});

function fakeNode(tag) {
    return { tag: tag, style: {}, children: [], hidden: true, isConnected: true, textContent: '',
        appendChild: function (c) { this.children.push(c); return c; },
        removeChild: function (c) { this.children.splice(this.children.indexOf(c), 1); },
        get firstChild() { return this.children[0] || null; },
        addEventListener: function (n, f) { this['on' + n] = f; }, setAttribute: function () {} };
}
async function mountWith(status, fail) {
    const calls = [];
    ctx.document.createElement = fakeNode;
    ctx.auth = { currentUser: { isAnonymous: false } };
    ctx.firebase = { functions: function () { return { httpsCallable: function (n) { return function (d) { calls.push(n); return fail ? Promise.reject(new Error('x')) : Promise.resolve({ data: status }); }; } }; } };
    const holder = fakeNode('div');
    T.mountSettingsBilling(holder);
    await new Promise(function (r) { setTimeout(r, 0); });
    return { holder: holder, calls: calls };
}
(async function () {
    async function atest(name, fn) {
        try { await fn(); passed++; console.log('✅ ' + name); }
        catch (e) { failed++; console.log('❌ ' + name + ': ' + e.message); }
    }
    await atest('Settings billing card shows for a card subscriber and opens the portal', async function () {
        const r = await mountWith({ active: true, founders: false, autoRenew: true });
        assert.strictEqual(r.holder.hidden, false);
        const btn = r.holder.children[r.holder.children.length - 1];
        assert.strictEqual(btn.textContent, 'Manage subscription');
        btn.onclick();
        assert.deepStrictEqual(r.calls, ['getPremiumStatus', 'createPremiumPortal']);
    });
    await atest('Settings billing card stays hidden for Founders, bitcoin prepay, non-Premium and errors', async function () {
        for (const st of [{ active: true, founders: true }, { active: true, founders: false, autoRenew: false }, { active: false }]) {
            const r = await mountWith(st);
            assert.strictEqual(r.holder.hidden, true);
            assert.strictEqual(r.holder.children.length, 0);
        }
        const e = await mountWith(null, true);
        assert.strictEqual(e.holder.hidden, true);
    });
    await atest('Settings billing card makes no call when signed out or anonymous', async function () {
        ctx.auth = { currentUser: { isAnonymous: true } };
        let called = 0;
        ctx.firebase = { functions: function () { called++; return {}; } };
        T.mountSettingsBilling(fakeNode('div'));
        assert.strictEqual(called, 0);
    });
    function texts(n, out) { out = out || []; if (n && n.textContent) out.push(n.textContent); (n && n.children || []).forEach(function (c) { texts(c, out); }); return out; }
    await atest('kill switch paused: buy dialog shows the pause note and no buy flow', async function () {
        ctx.document.createElement = fakeNode;
        const box = fakeNode('div');
        T.render(box, { active: false, checkoutOpen: false, checkoutPaused: true, offers: [{ plan: 'yearly', rail: 'card', amountCents: 5000 }] }, 'buy');
        const t = texts(box);
        assert.ok(t.indexOf('Checkout is paused right now.') !== -1);
        assert.strictEqual(t.indexOf('Continue to payment'), -1);
        assert.strictEqual(t.indexOf(T.REASONS.checkout_closed), -1);
    });
    await atest('kill switch paused: card subscriber still gets Manage billing plus the pause note', async function () {
        ctx.document.createElement = fakeNode;
        const box = fakeNode('div');
        T.render(box, { active: true, founders: false, autoRenew: true, checkoutPaused: true }, 'buy');
        const t = texts(box);
        assert.ok(t.indexOf('Checkout is paused right now.') !== -1);
        assert.ok(t.indexOf('Manage subscription') !== -1);
        const r = await mountWith({ active: true, founders: false, autoRenew: true, checkoutPaused: true });
        const st = texts(r.holder);
        assert.ok(st.indexOf('Checkout is paused right now.') !== -1);
        assert.ok(st.indexOf('Manage subscription') !== -1);
        const r2 = await mountWith({ active: true, founders: false, autoRenew: true, checkoutPaused: false });
        assert.strictEqual(texts(r2.holder).indexOf('Checkout is paused right now.'), -1);
    });
    await atest('not paused: buy dialog still offers Continue to payment', async function () {
        ctx.document.createElement = fakeNode;
        const box = fakeNode('div');
        T.render(box, { active: false, checkoutOpen: true, checkoutPaused: false, offers: [{ plan: 'yearly', rail: 'card', amountCents: 5000 }] }, 'buy');
        assert.ok(texts(box).indexOf('Continue to payment') !== -1);
    });
    await atest('L2-6: under-18 / unanswered / blocked accounts see the 18+ line instead of the buy button', async function () {
        ctx.document.createElement = fakeNode;
        const offers = [{ plan: 'yearly', rail: 'card', amountCents: 5000 }, { plan: 'founders', rail: 'card', amountCents: 12750 }];
        const cases = [
            [{ ageOk: false, ageReason: 'under18', ageMessage: 'Premium is for players 18 and older.' }, 'Premium is for players 18 and older.'],
            [{ ageOk: false, ageReason: 'unconfirmed', ageMessage: 'Premium is for players 18 and older.' }, 'Premium is for players 18 and older.'],
            [{ ageOk: false, ageReason: 'kids' }, 'Premium is for players 18 and older.'],
            [{ ageOk: false, ageReason: 'blocked', ageMessage: 'Your age confirmation needs a review. Contact support to buy Premium.' }, 'Your age confirmation needs a review. Contact support to buy Premium.'],
        ];
        cases.forEach(function (c) {
            const box = fakeNode('div');
            T.render(box, Object.assign({ active: false, checkoutOpen: true, checkoutPaused: false, offers: offers }, c[0]), 'buy');
            const t = texts(box);
            assert.ok(t.indexOf(c[1]) !== -1, t);
            assert.strictEqual(t.indexOf('Continue to payment'), -1);
            assert.strictEqual(t.indexOf('Founders'), -1, 'no offer UI at all');
        });
        const adult = fakeNode('div');
        T.render(adult, { active: false, ageOk: true, ageMessage: null, checkoutOpen: true, checkoutPaused: false, offers: offers }, 'buy');
        assert.ok(texts(adult).indexOf('Continue to payment') !== -1);
        assert.strictEqual(texts(adult).indexOf('players 18 and older'), -1);
        // Source check: the age line is only text; no checkout call sits in that branch.
        const m = js.match(/if \(st\.ageOk === false\) \{[\s\S]*?return;\s*\}/);
        assert.ok(m && m[0].indexOf('createPremiumCheckout') === -1 && m[0].indexOf('call(') === -1);
        // The server's reason codes all have copy.
        ['unconfirmed', 'under18', 'kids', 'age_18_required', 'blocked'].forEach(function (k) { assert.ok(T.REASONS[k], k); });
        assert.strictEqual(T.REASONS.under18, 'Premium is for players 18 and older.');
    });
    await atest('Manage subscription: shown in the Premium screen for card subscribers only', async function () {
        ctx.document.createElement = fakeNode;
        const want = function (st) { const b = fakeNode('div'); T.render(b, st, 'buy'); return texts(b).indexOf('Manage subscription') !== -1; };
        assert.strictEqual(want({ active: true, founders: false, manageBilling: true, autoRenew: true }), true);
        assert.strictEqual(want({ active: true, founders: false, manageBilling: true, autoRenew: true, ageOk: false }), true, 'an under-18 card subscriber can still cancel');
        assert.strictEqual(want({ active: true, founders: true, manageBilling: false, autoRenew: false }), false, 'Founders');
        assert.strictEqual(want({ active: true, founders: false, manageBilling: false, autoRenew: false }), false, 'bitcoin prepay / one-off');
        assert.strictEqual(want({ active: false, founders: false, manageBilling: false }), false, 'not Premium');
        // Click opens only the server-made portal URL (billing.stripe.com), never a client-built one.
        const r = await mountWith({ active: true, founders: false, manageBilling: true });
        const btn = r.holder.children[r.holder.children.length - 1];
        assert.strictEqual(btn.textContent, 'Manage subscription');
        assert.ok(/call\('createPremiumPortal', \{\}\)/.test(js), 'no client-supplied customer or uid');
    });
    await atest('QA P2: server manageBilling shows the card even without autoRenew', async function () {
        assert.strictEqual(T.isCardSubscriber({ active: true, founders: false, autoRenew: false, manageBilling: true }), true);
        assert.strictEqual(T.isCardSubscriber({ active: true, founders: true, manageBilling: true }), false);
        const r = await mountWith({ active: true, founders: false, autoRenew: false, manageBilling: true });
        assert.strictEqual(r.holder.hidden, false);
    });
    await atest('return from Stripe: polls status until Premium is on, then refreshes Settings and tells the app', async function () {
        const seen = [];
        const holder = fakeNode('div');
        ctx.document.createElement = fakeNode;
        ctx.document.getElementById = function (id) { return id === 'settingsPremiumBilling' ? holder : null; };
        ctx.CustomEvent = function (n, o) { this.type = n; this.detail = o && o.detail; };
        ctx.dispatchEvent = function (ev) { seen.push(ev.type); };
        ctx.auth = { currentUser: { isAnonymous: false } };
        let n = 0;
        const calls = [];
        ctx.firebase = { functions: function () { return { httpsCallable: function (name) { return function () { calls.push(name); if (name === 'getPremiumStatus') { n++; return Promise.resolve({ data: n < 3 ? { active: false } : { active: true, founders: false, manageBilling: true } }); } return Promise.resolve({ data: {} }); }; } }; } };
        toasts.length = 0;
        T.watchReturn('success', [0, 0, 0, 0]);
        await new Promise(function (r) { setTimeout(r, 60); });
        assert.strictEqual(n, 3);
        assert.deepStrictEqual(seen, ['bq:premium-status']);
        assert.ok(toasts.indexOf('Premium is on.') !== -1);
        assert.strictEqual(holder.hidden, false);
    });
    await atest('return from Stripe: gives up quietly after the last retry', async function () {
        let n = 0;
        ctx.firebase = { functions: function () { return { httpsCallable: function () { return function () { n++; return Promise.resolve({ data: { active: false } }); }; } }; } };
        toasts.length = 0;
        T.watchReturn('success', [0, 0]);
        await new Promise(function (r) { setTimeout(r, 40); });
        assert.strictEqual(n, 2);
        assert.strictEqual(toasts.indexOf('Premium is on.'), -1);
    });
    await atest('success and portal returns start the status watch; success_url carries ?premium=success and an allowlisted plan', async function () {
        assert.ok(/if \(p === 'success'\) \{ stripParams\(\); handleSuccessReturn\(planLabel\); return; \}/.test(js));
        assert.ok(/if \(p === 'portal'\) watchReturn\(p\)/.test(js));
        const srv = fs.readFileSync(path.join(root, 'functions/src/premium.js'), 'utf8');
        assert.ok(srv.indexOf("success_url: back + successQs") !== -1);
        assert.ok(srv.indexOf("const successQs = '?premium=success&order=' + orderId + planQs;") !== -1);
        assert.ok(srv.indexOf("q.plan === 'monthly' || q.plan === 'yearly' || q.plan === 'founders'") !== -1);
    });

    function contrast(fg, bg) {
        function lin(c) {
            c = c / 255;
            return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        }
        function lum(hex) {
            const h = hex.replace('#', '');
            const n = parseInt(h.length === 3 ? h[0]+h[0]+h[1]+h[1]+h[2]+h[2] : h, 16);
            const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255);
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        const L1 = lum(fg), L2 = lum(bg);
        const hi = Math.max(L1, L2), lo = Math.min(L1, L2);
        return (hi + 0.05) / (lo + 0.05);
    }
    function allText(n, out) {
        out = out || [];
        if (!n) return out;
        if (n.textContent) out.push(n.textContent);
        (n.children || []).forEach(function (c) { allText(c, out); });
        return out;
    }
    function installDom(search, href) {
        const body = fakeNode('body');
        body.appendChild = function (c) { c.parentNode = this; this.children.push(c); return c; };
        ctx.document.createElement = function (tag) {
            const n = fakeNode(tag);
            n.style = { cssText: '' };
            n.setAttribute = function (k, v) { this.attrs = this.attrs || {}; this.attrs[k] = v; };
            return n;
        };
        ctx.document.body = body;
        ctx.document.documentElement = { getAttribute: function () { return 'dark'; } };
        ctx.document.getElementById = function () { return null; };
        const replaced = [];
        ctx.history.replaceState = function (st, t, url) { replaced.push(url); };
        ctx.location.search = search;
        ctx.location.href = href || ('https://dev.bitcoineducation.quest/' + search);
        ctx.location.pathname = '/';
        return { body: body, replaced: replaced };
    }

    await atest('plan allowlist: only monthly, yearly, Founders\' Lifetime; unknown is blank', function () {
        assert.strictEqual(T.allowlistedPlan('monthly'), 'monthly');
        assert.strictEqual(T.allowlistedPlan('YEARLY'), 'yearly');
        assert.strictEqual(T.allowlistedPlan('founders'), "Founders' Lifetime");
        assert.strictEqual(T.allowlistedPlan('months'), '');
        assert.strictEqual(T.allowlistedPlan('enterprise'), '');
        assert.strictEqual(T.allowlistedPlan('monthly<script>'), '');
        assert.strictEqual(T.allowlistedPlan('victim@example.com'), '');
        assert.strictEqual(T.allowlistedPlan('ord_SECRET'), '');
        assert.strictEqual(T.allowlistedPlan(null), '');
        assert.strictEqual(T.PLAN_NAMES.monthly, 'monthly');
        assert.strictEqual(T.PLAN_NAMES.yearly, 'yearly');
        assert.strictEqual(T.PLAN_NAMES.founders, "Founders' Lifetime");
        assert.strictEqual(Object.keys(T.PLAN_NAMES).sort().join(','), 'founders,monthly,yearly');
    });

    await atest('signed-out success: Payment received screen, allowlisted plan, no URL params in the DOM', async function () {
        toasts.length = 0;
        const signIns = [];
        ctx.showSignInOnly = function () { signIns.push(1); };
        ctx.auth = { currentUser: null, onAuthStateChanged: function (fn) { fn(null); return function () {}; } };
        const q = '?premium=success&order=ord_SECRET123&email=victim@example.com&name=Alice&amount=47.50&session_id=cs_test_SECRET&plan=yearly';
        const dom = installDom(q, 'https://dev.bitcoineducation.quest/' + q);
        T.boot();
        const overlay = dom.body.children[0];
        assert.ok(overlay, 'screen should mount');
        const t = allText(overlay).join(' | ');
        assert.ok(t.indexOf('Payment received') !== -1);
        assert.ok(t.indexOf('yearly') !== -1);
        assert.ok(t.indexOf('Sign in with the email you paid with to claim your Premium') !== -1);
        assert.ok(t.indexOf('Sign in') !== -1);
        ['ord_SECRET123', 'victim@example.com', 'Alice', '47.50', 'cs_test_SECRET'].forEach(function (bad) {
            assert.strictEqual(t.indexOf(bad), -1, 'leaked ' + bad);
        });
        assert.ok(dom.replaced.length, 'URL should be tidied');
        assert.ok(dom.replaced.every(function (u) { return !/ord_SECRET123|victim@example.com|Alice|47\.50|cs_test_SECRET|plan=yearly|premium=success/.test(u); }));
        assert.strictEqual(toasts.indexOf("Thanks! Your payment is being confirmed. Premium turns on within a minute."), -1);
        // Sign in button is 44px and opens existing sign-in
        const btn = (function find(n) {
            if (!n) return null;
            if (n.tag === 'button' && n.textContent === 'Sign in') return n;
            for (var i = 0; i < (n.children || []).length; i++) { var f = find(n.children[i]); if (f) return f; }
            return null;
        })(overlay);
        assert.ok(btn);
        assert.ok(/min-height:44px/.test(btn.style.cssText));
        assert.ok(/min-width:44px/.test(btn.style.cssText));
        btn.onclick();
        assert.strictEqual(signIns.length, 1);
        if (typeof T.close === 'function') T.close();
    });

    await atest('signed-out success: unknown plan shows no plan name and does not echo the raw param', async function () {
        toasts.length = 0;
        ctx.auth = { currentUser: null, onAuthStateChanged: function (fn) { fn(null); return function () {}; } };
        const q = '?premium=success&plan=enterprise&order=ord_LEAK';
        const dom = installDom(q, 'https://dev.bitcoineducation.quest/' + q);
        T.boot();
        const t = allText(dom.body.children[0]).join(' | ');
        assert.ok(t.indexOf('Payment received') !== -1);
        assert.strictEqual(t.indexOf('enterprise'), -1);
        assert.strictEqual(t.indexOf('ord_LEAK'), -1);
        assert.strictEqual(t.indexOf('monthly'), -1);
        assert.strictEqual(t.indexOf('yearly'), -1);
        assert.strictEqual(t.indexOf("Founders' Lifetime"), -1);
        if (typeof T.close === 'function') T.close();
    });

    await atest('signed-in success keeps the Confirming payment toast and status watch, no Payment received screen', async function () {
        toasts.length = 0;
        let n = 0;
        ctx.auth = { currentUser: { isAnonymous: false } };
        ctx.firebase = { functions: function () { return { httpsCallable: function () { return function () { n++; return Promise.resolve({ data: { active: true } }); }; } }; } };
        const q = '?premium=success&plan=monthly&order=ord_HIDE&email=victim@example.com';
        const dom = installDom(q, 'https://dev.bitcoineducation.quest/' + q);
        T.boot();
        await new Promise(function (r) { setTimeout(r, 20); });
        assert.strictEqual(dom.body.children.length, 0, 'no signed-out screen when signed in');
        assert.ok(toasts.indexOf("Thanks! Your payment is being confirmed. Premium turns on within a minute.") !== -1);
        const dumped = allText(dom.body).join(' | ');
        assert.strictEqual(dumped.indexOf('Payment received'), -1);
        assert.strictEqual(dumped.indexOf('ord_HIDE'), -1);
        assert.strictEqual(dumped.indexOf('victim@example.com'), -1);
    });

    await atest('Payment received screen meets 44px and 4.5:1 contrast in dark and light', function () {
        assert.ok(contrast('#e5e7eb', '#0f1115') >= 4.5);
        assert.ok(contrast('#cbd5e1', '#0f1115') >= 4.5);
        assert.ok(contrast('#0f172a', '#ffffff') >= 4.5);
        assert.ok(contrast('#334155', '#ffffff') >= 4.5);
        assert.ok(contrast('#111111', '#F7931A') >= 4.5);
        ctx.document.documentElement = { getAttribute: function () { return 'light'; } };
        assert.strictEqual(T.isLightTheme(), true);
        ctx.document.documentElement = { getAttribute: function () { return 'dark'; } };
        assert.strictEqual(T.isLightTheme(), false);
        const src = js;
        assert.ok(src.indexOf('min-height:44px') !== -1);
        assert.ok(src.indexOf("font:16px/1.45") !== -1);
        assert.ok(src.indexOf('max-width:460px') !== -1);
    });
    console.log('\n' + passed + ' passed, ' + failed + ' failed');
    process.exit(failed ? 1 : 0);
})();
