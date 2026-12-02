// In-app Premium buy screen (signed-in, non-guest accounts only).
// Opens from /?premium=buy, /?premium=founders, or window.bqOpenPremium().
// This is the only place the existing-player offer and the Founders seat can
// be bought. The server decides every price; this screen
// only shows what getPremiumStatus returns. All text goes in via textContent.
// Charging: everyone is charged at purchase (trials are off server-side). All sales final.
(function () {
    'use strict';
    if (window._bqPremiumBuy) return;
    window._bqPremiumBuy = true;

    var MAX_MONTHS = 12;
    var REASONS = {
        checkout_closed: 'Premium checkout opens soon. Please check back.',
        checkout_paused: 'Checkout is paused right now.',
        kill_switch: 'Bitcoin Quest is offline for maintenance, so checkout is paused. Please try again later.',
        terms_required: 'Please tick the box to confirm that all sales are final.',
        founders_sold_out: "Founders' Lifetime is sold out.",
        founders_busy: 'All remaining Founders seats are being checked out right now. Try again in a few minutes.',
        hold_exists: 'You already have a Founders checkout open. Finish it or try again in a few minutes.',
        founders_cooldown: 'Your last Founders checkout timed out. Please wait about 30 minutes before trying again.',
        founders_cooldown_ip: 'A Founders checkout from this network timed out. Please wait about 30 minutes before trying again.',
        hold_exists_ip: 'A Founders checkout is already open from this network. Try again in a few minutes.',
        email_not_verified: 'Verify your email in Settings first, then come back.',
        already_premium: 'You already have Premium.',
        already_founders: "You're already a Founder.",
        subscription_renewing: 'Turn off card renewal in Manage subscription before prepaying with bitcoin.',
        lightning_closed: 'Bitcoin checkout is not open yet. Card works now.',
        rate_limited: 'Too many tries. Please wait a few minutes.',
        provider_error: 'Checkout could not start. Try again in a minute.',
        unconfirmed: 'Premium is for players 18 and older.',
        under18: 'Premium is for players 18 and older.',
        kids: 'Premium is for players 18 and older.',
        age_18_required: 'Premium is for players 18 and older.',
        no_subscription: 'Manage subscription is only for card subscribers.',
        no_customer: 'Manage subscription is only for card subscribers.',
        portal_not_configured: 'Subscription management opens soon.',
        blocked: 'Your age confirmation needs a review. Contact support to buy Premium.'
    };

    function el(tag, css, text) {
        var n = document.createElement(tag);
        if (css) n.style.cssText = css;
        if (text != null) n.textContent = String(text);
        return n;
    }
    function usd(cents) {
        var c = Number(cents) || 0;
        return '$' + (c % 100 === 0 ? String(c / 100) : (c / 100).toFixed(2));
    }
    function etDate(ms) {
        try {
            return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(ms));
        } catch (e) { return new Date(ms).toDateString(); }
    }
    function authObj() {
        if (typeof auth !== 'undefined' && auth) return auth;
        try { return firebase.auth(); } catch (e) { return null; }
    }
    function signedIn() {
        var a = authObj();
        return !!(a && a.currentUser && !a.currentUser.isAnonymous);
    }
    function call(name, data) {
        return firebase.functions().httpsCallable(name)(data || {}).then(function (r) { return r && r.data; });
    }
    function reasonOf(e) { return (e && e.details && e.details.reason) || ''; }
    function msgFor(e) {
        var r = reasonOf(e);
        return REASONS[r] || (e && e.message) || 'Something went wrong. Please try again.';
    }
    // Founders' seat hold countdown (Red Team F2-R). The seat is held only
    // until holdExpMs; after that the checkout link is expired server-side.
    function holdMinutesLeft(expMs, nowMs) { return Math.max(0, Math.ceil((expMs - nowMs) / 60000)); }
    function holdText(expMs, nowMs) {
        var left = Math.max(0, expMs - nowMs);
        var m = Math.floor(left / 60000), sec = Math.floor((left % 60000) / 1000);
        var n = holdMinutesLeft(expMs, nowMs);
        return 'Your Founders seat is held for ' + n + (n === 1 ? ' minute' : ' minutes') + ' (' + m + ':' + (sec < 10 ? '0' : '') + sec + ' left).';
    }
    function showHold(box, buy, url, expMs) {
        while (box.firstChild) box.removeChild(box.firstChild);
        box.style.display = 'block';
        var line = el('p', 'margin:0 0 8px;font-weight:700;color:#f7931a', holdText(expMs, Date.now()));
        line.setAttribute('role', 'timer');
        line.setAttribute('aria-live', 'polite');
        var note = el('p', 'margin:0 0 10px;color:#d1d5db;font-size:.88rem', 'Pay before the timer runs out to keep your seat. After that your seat is released and may go to someone else.');
        var pay = el('button', 'width:100%;padding:12px;border-radius:10px;border:0;background:#f7931a;color:#111;font-weight:700;cursor:pointer', 'Pay now');
        pay.type = 'button';
        pay.addEventListener('click', function () { if (Date.now() < expMs) location.assign(url); });
        box.appendChild(line);
        box.appendChild(note);
        box.appendChild(pay);
        buy.style.display = 'none';
        var timer = setInterval(function () {
            var now = Date.now();
            if (now >= expMs) {
                clearInterval(timer);
                line.textContent = 'Your Founders seat hold ran out. Start again to hold a new seat.';
                pay.disabled = true;
                pay.style.opacity = '.5';
                buy.style.display = '';
                buy.disabled = false;
                buy.textContent = 'Continue to payment';
                return;
            }
            line.textContent = holdText(expMs, now);
        }, 1000);
    }
    function toast(m) { if (typeof showToast === 'function') showToast(m); }

    // Only Stripe Checkout (card) or the configured BTCPay host (bitcoin) is
    // followed, each pinned to its exact host. btcpayHost comes from
    // getPremiumStatus (premium_config); no host means no bitcoin link.
    var HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
    function safeCheckoutUrl(url, rail, btcpayHost) {
        if (typeof url !== 'string') return null;
        var u;
        try { u = new URL(url); } catch (e) { return null; }
        if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return null;
        if (rail === 'card') return u.hostname === 'checkout.stripe.com' ? u.href : null;
        if (rail === 'lightning') {
            var h = typeof btcpayHost === 'string' ? btcpayHost.toLowerCase() : '';
            if (!h || !HOST_RE.test(h) || h === location.hostname) return null;
            return u.hostname === h ? u.href : null;
        }
        return null;
    }
    function safePortalUrl(url) {
        if (typeof url !== 'string') return null;
        try {
            var u = new URL(url);
            return u.protocol === 'https:' && u.hostname === 'billing.stripe.com' ? u.href : null;
        } catch (e) { return null; }
    }

    function srcTag() {
        try {
            var s = new URLSearchParams(location.search).get('src') || sessionStorage.getItem('bq_premium_src') || '';
            s = s.toLowerCase();
            return /^[a-z0-9_-]{1,40}$/.test(s) ? s : '';
        } catch (e) { return ''; }
    }

    // Card subscribers manage renewal in Stripe's portal (our own portal
    // configuration). Founders and bitcoin prepay have nothing to manage.
    // manageBilling comes from the server (card monthly/yearly with a Stripe
    // subscription); autoRenew is the older signal and still counts.
    function isCardSubscriber(st) { return !!(st && st.active && !st.founders && (st.manageBilling === true || st.autoRenew === true)); }
    // Kill switch on (getPremiumStatus checkoutPaused): no buy flow at all.
    function pausedNote() {
        var n = el('p', 'margin:8px 0;color:#fcd34d;font-size:.92rem', REASONS.checkout_paused);
        n.setAttribute('role', 'status');
        return n;
    }
    function billingButton() {
        var mb = el('button', 'width:100%;padding:12px;border-radius:10px;border:1px solid #374151;background:#1f2937;color:#fff;font-weight:600;cursor:pointer', 'Manage subscription');
        mb.type = 'button';
        mb.addEventListener('click', function () {
            mb.disabled = true;
            call('createPremiumPortal', {}).then(function (r) {
                var u = safePortalUrl(r && r.url);
                if (u) location.assign(u); else { mb.disabled = false; toast('Billing could not open.'); }
            }).catch(function (e) { mb.disabled = false; toast(msgFor(e)); });
        });
        return mb;
    }
    // Settings > Account: shows a Manage subscription card to Premium card
    // subscribers only. Stays hidden for everyone else or on any error.
    function mountSettingsBilling(holder, known) {
        if (!holder || !signedIn()) return;
        (known ? Promise.resolve(known) : call('getPremiumStatus', {})).then(function (st) {
            if (!holder.isConnected || !isCardSubscriber(st)) return;
            while (holder.firstChild) holder.removeChild(holder.firstChild);
            holder.appendChild(el('div', 'font-size:0.75rem;text-transform:uppercase;letter-spacing:1px;margin-bottom:8px;font-weight:800;color:#f7931a', 'Premium'));
            holder.appendChild(el('div', 'font-size:0.85rem;margin-bottom:12px;line-height:1.5;opacity:.85', 'Update your card, see receipts, or cancel. Cancel any time and keep access to the end of the period you paid for. No refunds.'));
            if (st.checkoutPaused) holder.appendChild(pausedNote());
            holder.appendChild(billingButton());
            holder.hidden = false;
        }).catch(function () {});
    }
    window.bqPremiumBilling = mountSettingsBilling;

    var overlay = null;
    function close() {
        if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
        overlay = null;
    }
    function shell() {
        close();
        overlay = el('div', 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.72);display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px');
        overlay.id = 'bqPremiumBuy';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Bitcoin Quest Premium');
        overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
        var box = el('div', 'width:100%;max-width:460px;background:#0f1115;color:#e5e7eb;border:1px solid #2a2f3a;border-radius:16px;padding:20px;font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;position:relative');
        var x = el('button', 'position:absolute;top:10px;right:12px;background:none;border:0;color:#9ca3af;font-size:22px;cursor:pointer', '×');
        x.setAttribute('aria-label', 'Close');
        x.addEventListener('click', close);
        box.appendChild(x);
        box.appendChild(el('h2', 'margin:0 0 6px;font-size:1.3rem;color:#f7931a', 'Bitcoin Quest Premium'));
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        return box;
    }


    // ---- Offer video (Phil via Quest Tube, Dec 2). 9:16 MP4, not public: the server
    // (getPremiumStatus.video) returns the path only to players it is meant for, under a random
    // object name. Nothing about the files or the offer is hard-coded here (Red Team L2-1).
    // Lazy: nothing is fetched until the player is on screen and expanded (preload none).
    // No autoplay under prefers-reduced-motion. Any load error removes the player entirely.
    var VIDEO_SRC_RE = /^\/assets\/video\/pv-[a-f0-9]{32}\.mp4$/;
    var VIDEO_POSTER_RE = /^\/assets\/video\/pv-[a-f0-9]{32}\.(jpg|webp)$/;
    function videoFor(st) {
        var v = st && st.video;
        if (!v || typeof v.src !== 'string' || !VIDEO_SRC_RE.test(v.src)) return null;
        return {
            src: v.src,
            poster: typeof v.poster === 'string' && VIDEO_POSTER_RE.test(v.poster) ? v.poster : '',
            title: typeof v.title === 'string' && v.title && v.title.length <= 80 ? v.title : 'Watch'
        };
    }
    function prefersReducedMotion() {
        try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
    }
    function smallScreen() {
        try { return (window.innerHeight || 800) < 700; } catch (e) { return false; }
    }
    function videoBlock(st) {
        var v = videoFor(st);
        if (!v) return null;
        var reduce = prefersReducedMotion();
        var open = !smallScreen();
        var wrap = el('div', 'margin:8px 0 10px;border:1px solid #2a2f3a;border-radius:12px;background:#0b0d12;overflow:hidden');
        wrap.id = 'bqPremiumVideo';
        var bar = el('button', 'display:flex;width:100%;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;background:#12151d;border:0;color:#e5e7eb;font:600 .88rem system-ui,sans-serif;cursor:pointer;min-height:44px', '');
        bar.type = 'button';
        var label = el('span', '', 'Watch: ' + v.title);
        var chev = el('span', 'color:#9ca3af', '');
        bar.appendChild(label); bar.appendChild(chev);
        var stage = el('div', 'position:relative;display:flex;justify-content:center;background:#000');
        var vid = document.createElement('video');
        vid.muted = true; vid.defaultMuted = true;
        vid.setAttribute('muted', ''); vid.setAttribute('playsinline', ''); vid.setAttribute('webkit-playsinline', '');
        vid.playsInline = true; vid.loop = false; vid.controls = false;
        vid.preload = 'none';
        vid.setAttribute('preload', 'none');
        if (v.poster) vid.setAttribute('poster', v.poster);
        vid.setAttribute('aria-label', v.title);
        // Height cap keeps the plan buttons on screen: 9:16 at no more than 34% of the viewport (max 300px).
        vid.style.cssText = 'display:block;height:min(34vh,300px);aspect-ratio:9/16;width:auto;max-width:100%;object-fit:cover;background:#000;cursor:pointer';
        var hint = el('div', 'position:absolute;left:50%;bottom:8px;transform:translateX(-50%);padding:4px 10px;border-radius:999px;background:rgba(0,0,0,.65);color:#fff;font:600 .78rem system-ui,sans-serif;pointer-events:none', '');
        stage.appendChild(vid); stage.appendChild(hint);
        wrap.appendChild(bar); wrap.appendChild(stage);

        var started = false, failed = false;
        function fail() {
            if (failed) return; failed = true;
            try { vid.pause(); } catch (e) {}
            if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
        }
        vid.addEventListener('error', fail);
        function start() {
            if (started || failed) return; started = true;
            vid.src = v.src; // first network use happens here, never on page open
            var pr; try { pr = vid.play(); } catch (e) { pr = null; }
            if (pr && typeof pr.catch === 'function') pr.catch(function () { hint.textContent = 'Tap to play'; });
        }
        function syncHint() {
            hint.textContent = vid.paused ? (started ? 'Tap to play' : '▶ Tap to play') : (vid.muted ? '🔊 Tap for sound' : '');
        }
        function setOpen(on) {
            open = on;
            stage.style.display = on ? 'flex' : 'none';
            chev.textContent = on ? 'Hide ▲' : 'Show ▼';
            bar.setAttribute('aria-expanded', on ? 'true' : 'false');
            if (!on) { try { vid.pause(); } catch (e) {} }
            else if (!reduce) start();
            syncHint();
        }
        vid.addEventListener('play', syncHint);
        vid.addEventListener('pause', syncHint);
        vid.addEventListener('volumechange', syncHint);
        vid.addEventListener('click', function () {
            if (!started) { vid.muted = false; start(); return; }
            if (vid.paused) { vid.muted = false; var q = vid.play(); if (q && q.catch) q.catch(function () {}); return; }
            if (vid.muted) { vid.muted = false; return; }
            vid.pause();
        });
        bar.addEventListener('click', function () { setOpen(!open); });
        wrap._bqVideo = vid;
        wrap._bqInit = function () {
            // Called once the block is in the document. The sheet is a fixed overlay and the player sits at
            // the top of it, so it is on screen; muted autoplay only when expanded and motion is allowed.
            setOpen(open);
        };
        return wrap;
    }

    function offerFor(st, plan, rail) {
        var list = (st && st.offers) || [];
        for (var i = 0; i < list.length; i++) if (list[i].plan === plan && list[i].rail === rail) return list[i];
        return null;
    }

    function render(box, st, hint) {
        var body = el('div');
        box.appendChild(body);
        if (st.active) {
            body.appendChild(el('p', 'margin:6px 0 12px', st.founders ? "You're a Founder. Premium is yours for life." :
                'Premium is active' + (st.expiresAtMs ? ' until ' + etDate(st.expiresAtMs) : '') + '.'));
            if (st.checkoutPaused) body.appendChild(pausedNote());
            if (isCardSubscriber(st)) body.appendChild(billingButton());
            return;
        }
        // Phil, Nov 27: "NO ADS should be highlighted". First thing on the sheet.
        var noAds = el('p', 'margin:6px 0 10px;padding:10px 12px;border-radius:10px;background:rgba(247,147,26,.14);border:1px solid #f7931a;color:#fff;font-weight:700',
            'No ads anywhere in Bitcoin Quest, from the moment you buy.');
        noAds.id = 'bqPremiumNoAds';
        body.appendChild(noAds);
        if (st.checkoutPaused) {
            body.appendChild(pausedNote());
            return;
        }
        // 18+ (same server check as sats claims). Hide the buy button; do not start checkout.
        if (st.ageOk === false) {
            var ageNote = el('p', 'margin:8px 0 12px;padding:10px 12px;border-radius:10px;background:#1a1410;border:1px solid #5a3a12;color:#f3d9b5',
                (st.ageMessage && String(st.ageMessage)) || REASONS.under18);
            ageNote.id = 'bqPremiumAge';
            body.appendChild(ageNote);
            return;
        }
        if (!st.checkoutOpen) {
            body.appendChild(el('p', 'margin:8px 0', REASONS.checkout_closed));
            return;
        }
        if (st.existingUserOffer) {
            var pct = Number(st.existingUserOffer.pct) || 0;
            body.appendChild(el('p', 'margin:6px 0 10px;padding:10px 12px;border-radius:10px;background:#132a1a;border:1px solid #1f5130;color:#bbf7d0',
                'Thanks for playing early: ' + pct + '% off' + (st.lightningOpen ? ' (' + (pct + 10) + '% with bitcoin)' : '') +
                ' until ' + etDate(st.existingUserOffer.endsAtMs) + '.'));
        }

        var vblock = videoBlock(st);
        if (vblock) body.appendChild(vblock);
        // Start playback only after the block is in the document.
        if (vblock) setTimeout(function () { if (vblock.parentNode) vblock._bqInit(); }, 0);

        var state = { rail: 'card', plan: hint === 'founders' ? 'founders' : 'yearly', months: 1 };
        var railRow = el('div', 'display:flex;gap:8px;margin:8px 0');
        var plansBox = el('div');
        var monthsRow = el('div', 'display:none;margin:8px 0');
        var priceLine = el('p', 'margin:10px 0 4px;font-weight:600');
        function railBtn(rail, label) {
            var b = el('button', '', label);
            b.type = 'button';
            b.addEventListener('click', function () {
                state.rail = rail;
                if (rail === 'card' && state.plan === 'months') state.plan = 'monthly';
                if (rail === 'lightning' && state.plan === 'monthly') state.plan = 'months';
                draw();
            });
            b._rail = rail;
            return b;
        }
        if (st.lightningOpen && st.btcpayHost) {
            railRow.appendChild(railBtn('card', 'Card'));
            railRow.appendChild(railBtn('lightning', 'Bitcoin (10% off)'));
            body.appendChild(railRow);
        }
        body.appendChild(plansBox);
        var sel = el('select', 'padding:6px;border-radius:8px;background:#111827;color:#fff;border:1px solid #374151');
        sel.setAttribute('aria-label', 'Months to prepay');
        for (var m = 1; m <= MAX_MONTHS; m++) {
            var o = el('option', null, m + (m === 1 ? ' month' : ' months'));
            o.value = String(m);
            sel.appendChild(o);
        }
        sel.addEventListener('change', function () { state.months = Math.max(1, Math.min(MAX_MONTHS, parseInt(sel.value, 10) || 1)); draw(); });
        monthsRow.appendChild(el('span', 'margin-right:8px', 'Prepay'));
        monthsRow.appendChild(sel);
        body.appendChild(monthsRow);
        body.appendChild(priceLine);

        var charge = el('p', 'margin:4px 0;color:#d1d5db;font-size:.92rem', "You're charged today.");
        body.appendChild(charge);
        if (st.perksStartAtMs && !st.deferredPerksOpen) {
            body.appendChild(el('p', 'margin:4px 0;color:#d1d5db;font-size:.92rem',
                'Embers and Citadel cosmetics start ' + etDate(st.perksStartAtMs) + ' at 12:00 AM ET. Your other Premium perks start right away.'));
        }
        var terms = el('p', 'margin:10px 0;padding:10px 12px;border-radius:10px;background:#1a1410;border:1px solid #5a3a12;color:#f3d9b5;font-size:.88rem',
            (st.refundPolicy && st.refundPolicy.text) || "All sales are final. No refunds. Monthly and Yearly plans can be canceled any time and keep Premium until the end of the period you paid for. Founders' Lifetime and bitcoin payments are final.");
        body.appendChild(terms);
        var agreeRow = el('label', 'display:flex;gap:8px;align-items:flex-start;cursor:pointer;font-size:.92rem');
        var agree = el('input', 'margin-top:3px;width:18px;height:18px');
        agree.type = 'checkbox';
        agree.id = 'bqPremiumAgree';
        agreeRow.appendChild(agree);
        agreeRow.appendChild(el('span', null, 'I understand that all sales are final and there are no refunds.'));
        body.appendChild(agreeRow);
        var buy = el('button', 'margin-top:12px;width:100%;padding:13px;border-radius:10px;border:0;background:#f7931a;color:#111;font-weight:700;font-size:1rem;cursor:pointer', 'Continue to payment');
        buy.type = 'button';
        var msg = el('p', 'margin:8px 0 0;min-height:1.2em;color:#fca5a5;font-size:.9rem');
        msg.setAttribute('role', 'status');
        body.appendChild(buy);
        body.appendChild(msg);
        var holdBox = el('div', 'display:none;margin-top:10px;padding:12px;border-radius:10px;border:1px solid #f7931a;background:#1f1a10');
        body.appendChild(holdBox);

        function plansForRail() {
            return state.rail === 'lightning' ? [['months', 'Prepaid months'], ['yearly', 'Yearly'], ['founders', "Founders' Lifetime"]]
                : [['monthly', 'Monthly'], ['yearly', 'Yearly'], ['founders', "Founders' Lifetime"]];
        }
        function draw() {
            Array.prototype.forEach.call(railRow.children, function (b) {
                var on = b._rail === state.rail;
                b.style.cssText = 'flex:1;padding:9px;border-radius:10px;cursor:pointer;font-weight:600;border:1px solid ' + (on ? '#f7931a' : '#374151') + ';background:' + (on ? '#2a1a05' : '#111827') + ';color:#fff';
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            while (plansBox.firstChild) plansBox.removeChild(plansBox.firstChild);
            plansForRail().forEach(function (p) {
                var off = offerFor(st, p[0], state.rail);
                if (!off) return;
                var soldOut = p[0] === 'founders' && !(st.foundersLeft > 0);
                var row = el('label', 'display:flex;gap:10px;align-items:center;padding:10px;margin:6px 0;border-radius:10px;border:1px solid ' + (state.plan === p[0] ? '#f7931a' : '#2a2f3a') + ';cursor:' + (soldOut ? 'not-allowed' : 'pointer') + ';opacity:' + (soldOut ? '.5' : '1'));
                var r = el('input');
                r.type = 'radio';
                r.name = 'bqPremiumPlan';
                r.value = p[0];
                r.checked = state.plan === p[0];
                r.disabled = soldOut;
                r.addEventListener('change', function () { state.plan = p[0]; draw(); });
                row.appendChild(r);
                var txt = el('span', 'flex:1');
                txt.appendChild(el('strong', null, p[1]));
                var sub = p[0] === 'founders' ? (soldOut ? ' · sold out' : ' · ' + st.foundersLeft + ' of 500 seats left · one payment, never renews')
                    : p[0] === 'months' ? ' · per month, no auto-renew' : p[0] === 'yearly' && state.rail === 'card' ? ' · renews yearly' : p[0] === 'monthly' ? ' · renews monthly' : ' · 12 months, no auto-renew';
                txt.appendChild(el('span', 'color:#9ca3af;font-size:.88rem', sub));
                row.appendChild(txt);
                var price = el('span', 'font-weight:700', usd(off.amountCents));
                if (off.baseCents && off.baseCents !== off.amountCents) {
                    var was = el('s', 'color:#6b7280;font-weight:400;margin-right:6px;font-size:.85rem', usd(off.baseCents));
                    var wrap = el('span');
                    wrap.appendChild(was);
                    wrap.appendChild(price);
                    row.appendChild(wrap);
                } else row.appendChild(price);
                plansBox.appendChild(row);
            });
            if (!offerFor(st, state.plan, state.rail)) state.plan = state.rail === 'lightning' ? 'months' : 'monthly';
            monthsRow.style.display = state.plan === 'months' ? 'block' : 'none';
            var off = offerFor(st, state.plan, state.rail);
            var total = off ? off.amountCents * (state.plan === 'months' ? state.months : 1) : 0;
            priceLine.textContent = off ? 'Total today: ' + usd(total) + (state.plan === 'months' ? ' (' + state.months + ' × ' + usd(off.amountCents) + ')' : '') : '';
        }
        draw();

        buy.addEventListener('click', function () {
            msg.textContent = '';
            if (agree.checked !== true) { msg.textContent = REASONS.terms_required; return; }
            if (state.plan === 'founders' && !(st.foundersLeft > 0)) { msg.textContent = REASONS.founders_sold_out; return; }
            var payload = { plan: state.plan, rail: state.rail, acceptNoRefunds: true };
            if (state.plan === 'months') payload.months = state.months;
            var src = srcTag();
            if (src) payload.src = src;
            buy.disabled = true;
            buy.textContent = 'Opening checkout…';
            call('createPremiumCheckout', payload).then(function (r) {
                var u = safeCheckoutUrl(r && r.url, state.rail, st && st.btcpayHost);
                if (!u) throw { details: { reason: 'provider_error' } };
                if (state.plan === 'founders' && r && Number(r.holdExpMs) > Date.now()) {
                    showHold(holdBox, buy, u, Number(r.holdExpMs));
                    return;
                }
                location.assign(u);
            }).catch(function (e) {
                buy.disabled = false;
                buy.textContent = 'Continue to payment';
                msg.textContent = msgFor(e);
            });
        });
    }

    function open(hint) {
        if (!signedIn()) {
            toast('Sign in to buy Premium.');
            try { sessionStorage.setItem('bq_premium_pending', hint || 'buy'); } catch (e) {}
            if (typeof window.showSignInOnly === 'function') window.showSignInOnly();
            return;
        }
        var box = shell();
        var loading = el('p', 'margin:8px 0;color:#9ca3af', 'Loading…');
        box.appendChild(loading);
        call('getPremiumStatus', {}).then(function (st) {
            if (!overlay) return;
            if (loading.parentNode) loading.parentNode.removeChild(loading);
            render(box, st || {}, hint);
        }).catch(function (e) {
            loading.textContent = msgFor(e);
        });
    }
    window.bqOpenPremium = open;

    // Return banners from Stripe / BTCPay / billing portal, then tidy the URL.
    var RETURN_MSG = {
        success: "Thanks! Your payment is being confirmed. Premium turns on within a minute.",
        cancel: 'Checkout canceled. You were not charged.',
        portal: 'Billing settings updated.'
    };
    // Plan name on the signed-out return screen comes only from this list.
    // Unknown or missing values show nothing. Raw query text never goes in the DOM.
    var PLAN_NAMES = { monthly: 'monthly', yearly: 'yearly', founders: "Founders' Lifetime" };
    function allowlistedPlan(raw) {
        var k = String(raw == null ? '' : raw).toLowerCase();
        return Object.prototype.hasOwnProperty.call(PLAN_NAMES, k) ? PLAN_NAMES[k] : '';
    }
    function isLightTheme() {
        try {
            var t = (document.documentElement && document.documentElement.getAttribute('data-theme'))
                || (document.body && document.body.getAttribute && document.body.getAttribute('data-theme'))
                || '';
            if (t === 'light') return true;
            if (t === 'dark') return false;
            if (document.body && document.body.classList && document.body.classList.contains('oled-theme')) return false;
            return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
        } catch (e) { return false; }
    }
    function stripParams() {
        try {
            var u = new URL(location.href);
            ['premium', 'order', 'plan', 'session_id', 'email', 'name', 'amount', 'customer_email', 'customer', 'invoice', 'invoiceId', 'invoice_id'].forEach(function (k) { u.searchParams.delete(k); });
            history.replaceState(history.state, '', u.pathname + (u.search || '') + u.hash);
        } catch (e) {}
    }
    // Signed-out return from Stripe or BTCPay: static claim screen. Never reads
    // or shows email, name, amount or order id from the URL.
    function showPaymentReceived(planLabel) {
        close();
        var light = isLightTheme();
        var cardBg = light ? '#ffffff' : '#0f1115';
        var cardFg = light ? '#0f172a' : '#e5e7eb';
        var cardBd = light ? '#e2e8f0' : '#2a2f3a';
        var muted = light ? '#334155' : '#cbd5e1';
        var overlayBg = light ? 'rgba(15,23,42,.45)' : 'rgba(0,0,0,.72)';
        overlay = el('div', 'position:fixed;inset:0;z-index:100000;background:' + overlayBg + ';display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px');
        overlay.id = 'bqPremiumReceived';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'bqPremiumReceivedTitle');
        overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
        var box = el('div', 'width:100%;max-width:460px;background:' + cardBg + ';color:' + cardFg + ';border:1px solid ' + cardBd + ';border-radius:16px;padding:24px 20px;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;position:relative');
        var x = el('button', 'position:absolute;top:8px;right:8px;min-height:44px;min-width:44px;background:none;border:0;color:' + muted + ';font-size:22px;cursor:pointer', '×');
        x.setAttribute('aria-label', 'Close');
        x.addEventListener('click', close);
        box.appendChild(x);
        var title = el('h2', 'margin:0 0 10px;font-size:1.3rem;color:' + cardFg, 'Payment received');
        title.id = 'bqPremiumReceivedTitle';
        box.appendChild(title);
        var shown = (planLabel === 'monthly' || planLabel === 'yearly' || planLabel === "Founders' Lifetime") ? planLabel : allowlistedPlan(planLabel);
        if (shown) box.appendChild(el('p', 'margin:0 0 12px;font-size:16px;color:' + cardFg, shown));
        box.appendChild(el('p', 'margin:0 0 16px;font-size:16px;color:' + muted, 'Sign in with the email you paid with to claim your Premium'));
        var btn = el('button', 'min-height:44px;min-width:44px;display:block;width:100%;padding:12px 18px;border:0;border-radius:10px;background:#F7931A;color:#111;font-weight:700;font-size:16px;cursor:pointer', 'Sign in');
        btn.type = 'button';
        btn.addEventListener('click', function () {
            if (typeof window.showSignInOnly === 'function') window.showSignInOnly();
        });
        box.appendChild(btn);
        overlay.appendChild(box);
        document.body.appendChild(overlay);
        var a = authObj();
        if (a && typeof a.onAuthStateChanged === 'function') {
            var off = a.onAuthStateChanged(function (u) {
                if (u && !u.isAnonymous) {
                    if (typeof off === 'function') off();
                    close();
                    toast(RETURN_MSG.success);
                    watchReturn('success');
                }
            });
        }
        return overlay;
    }
    function handleSuccessReturn(planLabel) {
        function startSignedIn() {
            toast(RETURN_MSG.success);
            watchReturn('success');
        }
        if (signedIn()) { startSignedIn(); return; }
        var settled = false;
        function asSignedOut() {
            if (settled) return;
            settled = true;
            showPaymentReceived(planLabel);
        }
        function asSignedIn() {
            if (settled) return;
            settled = true;
            startSignedIn();
        }
        var a = authObj();
        if (a && typeof a.onAuthStateChanged === 'function') {
            var off = a.onAuthStateChanged(function (u) {
                if (typeof off === 'function') off();
                if (u && !u.isAnonymous) asSignedIn();
                else asSignedOut();
            });
            setTimeout(function () {
                if (settled) return;
                if (signedIn()) asSignedIn();
                else asSignedOut();
            }, 3000);
            return;
        }
        var tries = 0;
        (function wait() {
            if (signedIn()) { asSignedIn(); return; }
            var a2 = authObj();
            if (a2 && typeof a2.onAuthStateChanged === 'function') { handleSuccessReturn(planLabel); return; }
            if (++tries > 6) { asSignedOut(); return; }
            setTimeout(wait, 500);
        })();
    }
    // Back from Stripe: the webhook may land a few seconds after the redirect.
    // Re-read status a few times, then refresh Settings and tell the app.
    var RETURN_POLL_MS = [1500, 3000, 5000, 8000, 12000, 20000];
    function watchReturn(kind, delays) {
        var steps = (delays || RETURN_POLL_MS).slice();
        var announced = false;
        function publish(st) {
            try { window.dispatchEvent(new CustomEvent('bq:premium-status', { detail: st })); } catch (e) {}
            var holder = document.getElementById && document.getElementById('settingsPremiumBilling');
            if (holder) mountSettingsBilling(holder, st);
        }
        function tick() {
            if (!steps.length) return;
            var wait = steps.shift();
            setTimeout(function () {
                if (!signedIn()) { tick(); return; }
                call('getPremiumStatus', {}).then(function (st) {
                    if (kind === 'success' && !(st && st.active)) { tick(); return; }
                    publish(st);
                    if (kind === 'success' && !announced) { announced = true; toast('Premium is on.'); }
                }).catch(function () { tick(); });
            }, wait);
        }
        tick();
    }
    function boot() {
        var p = '';
        var planLabel = '';
        try {
            var qs = new URLSearchParams(location.search);
            p = qs.get('premium') || '';
            planLabel = allowlistedPlan(qs.get('plan'));
            var s = (qs.get('src') || '').toLowerCase();
            if (/^[a-z0-9_-]{1,40}$/.test(s)) sessionStorage.setItem('bq_premium_src', s);
        } catch (e) {}
        if (p === 'success') { stripParams(); handleSuccessReturn(planLabel); return; }
        if (RETURN_MSG[p]) { toast(RETURN_MSG[p]); stripParams(); if (p === 'portal') watchReturn(p); return; }
        var pending = '';
        try { pending = sessionStorage.getItem('bq_premium_pending') || ''; } catch (e) {}
        var want = (p === 'buy' || p === 'founders') ? p : pending;
        if (!want) return;
        if (p) stripParams();
        var tries = 0;
        var done = false;
        var listening = false;
        var prompted = false;
        function go() {
            if (done) return;
            done = true;
            try { sessionStorage.removeItem('bq_premium_pending'); } catch (e) {}
            open(want);
        }
        (function wait() {
            var a = authObj();
            var ready = a && typeof firebase !== 'undefined' && firebase.functions;
            if (ready && a.currentUser && !a.currentUser.isAnonymous) { go(); return; }
            if (ready && !listening && typeof a.onAuthStateChanged === 'function') {
                listening = true;
                // Resume as soon as a real (non-guest) sign-in happens.
                var off = a.onAuthStateChanged(function (u) {
                    if (u && !u.isAnonymous) { if (typeof off === 'function') off(); go(); }
                });
            }
            // A fresh ?premium= link asks for sign-in once auth has settled.
            if (ready && p && !prompted && tries >= 6) { prompted = true; open(want); }
            if (++tries > 40 || (listening && (prompted || !p))) return;
            setTimeout(wait, 500);
        })();
    }
    window._bqPremiumBuyTest = { safeCheckoutUrl: safeCheckoutUrl, safePortalUrl: safePortalUrl, usd: usd, REASONS: REASONS, holdText: holdText, holdMinutesLeft: holdMinutesLeft, isCardSubscriber: isCardSubscriber, mountSettingsBilling: mountSettingsBilling, render: render, watchReturn: watchReturn, boot: boot, allowlistedPlan: allowlistedPlan, isLightTheme: isLightTheme, showPaymentReceived: showPaymentReceived, handleSuccessReturn: handleSuccessReturn, PLAN_NAMES: PLAN_NAMES, close: close, videoFor: videoFor, videoBlock: videoBlock };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
})();
