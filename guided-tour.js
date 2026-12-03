// Guided tour for new players (New-user #14 to #17).
// Lazy-loaded by onboarding.js (bqTourEnsure) only for new players, for the
// Settings replay button, and for the Need help? entry. Everything is stored
// on this device: no account fields, rules or functions are involved.
//
// What it covers:
//   #14  Step-by-step tour after onboarding (earn XP, ways to earn, Learn, mini apps)
//   #15  Need help? step and the small Need help? entry that stays after the tour
//   #16  End of the tour: Ready to start learning? / Want to earn some quick XP...
//   #17  Daily tasks blurred behind "Reveal your daily tasks", first-screen extras
//        hidden until the tour ends or is skipped. After a skip, daily tasks
//        stay blurred until the player reveals them.
(function (root) {
    'use strict';

    var STATE_KEY = 'btc_tour_state';
    var QUIZ_KEY = 'btc_mode_quiz';
    // A tour that was started this many times and never finished is retired
    // so a player is never stuck behind the hidden extras.
    var MAX_STARTS = 3;
    var TABLET_MAX = 900;

    var END_LEARN = 'Ready to start learning?';
    var END_XP = 'Want to earn some quick XP toward your first bitcoin?';

    var MODE_NAMES = { lite: 'Lite', beginner: 'Guided', intermediate: 'Balanced', advanced: 'Everything' };

    // ------------------------------------------------------------------
    // Core: state, gating, and copy. No DOM, so it is unit tested directly.
    // ------------------------------------------------------------------
    var core = {};

    core.STATE_KEY = STATE_KEY;
    core.MAX_STARTS = MAX_STARTS;
    core.END_LEARN = END_LEARN;
    core.END_XP = END_XP;

    core.readState = function (storage) {
        try {
            var raw = storage.getItem(STATE_KEY);
            if (!raw) return null;
            var s = JSON.parse(raw);
            if (!s || typeof s !== 'object') return null;
            if (s.s !== 'pending' && s.s !== 'done') return null;
            return s;
        } catch (e) { return null; }
    };

    function writeState(storage, state) {
        try { storage.setItem(STATE_KEY, JSON.stringify(state)); } catch (e) {}
        return state;
    }

    // The state belongs to one account on this device. Another account that
    // signs in on the same browser never inherits it.
    core.stateFor = function (storage, uid) {
        var s = core.readState(storage);
        if (!s || !uid || s.u !== uid) return null;
        return s;
    };
    core.isPending = function (storage, uid) {
        var s = core.stateFor(storage, uid);
        return !!(s && s.s === 'pending');
    };
    core.isDone = function (storage, uid) {
        var s = core.stateFor(storage, uid);
        return !!(s && s.s === 'done');
    };
    // True for players the tour replaced "Your Quest Begins" for.
    core.isTourPlayer = function (storage, uid) {
        return !!core.stateFor(storage, uid);
    };
    // Called only for a player who is new at this moment (onboarding not done).
    // A player who already finished or skipped the tour is never marked again.
    core.markPending = function (storage, uid) {
        if (!uid) return false;
        var s = core.stateFor(storage, uid);
        if (s) return s.s === 'pending';
        writeState(storage, { u: uid, s: 'pending', n: 0 });
        return true;
    };
    // Counts one start. Returns false (and retires the tour) after MAX_STARTS.
    // A mid-tour reload keeps the screen index (i) and whether tasks were revealed (r).
    core.noteStart = function (storage, uid) {
        var s = core.stateFor(storage, uid);
        if (!s || s.s !== 'pending') return false;
        var n = (parseInt(s.n, 10) || 0) + 1;
        if (n > MAX_STARTS) {
            writeState(storage, { u: uid, s: 'done', how: 'retired' });
            return false;
        }
        var next = { u: uid, s: 'pending', n: n };
        var i = parseInt(s.i, 10);
        if (isFinite(i) && i >= 0) next.i = i;
        if (s.r) next.r = 1;
        writeState(storage, next);
        return true;
    };
    core.markDone = function (storage, uid, how, flags) {
        if (!uid) return false;
        var next = { u: uid, s: 'done', how: how || 'end' };
        if (flags && flags.r) next.r = 1;
        writeState(storage, next);
        return true;
    };
    // fields.i is the flattened screen index; fields.r is 1 once daily tasks are revealed.
    core.saveProgress = function (storage, uid, fields) {
        var s = core.stateFor(storage, uid);
        if (!s || s.s !== 'pending') return false;
        var next = { u: uid, s: 'pending', n: parseInt(s.n, 10) || 0 };
        var i = fields && Object.prototype.hasOwnProperty.call(fields, 'i') ? fields.i : s.i;
        var iNum = parseInt(i, 10);
        if (isFinite(iNum) && iNum >= 0) next.i = iNum;
        var r = fields && Object.prototype.hasOwnProperty.call(fields, 'r') ? fields.r : s.r;
        if (r) next.r = 1;
        writeState(storage, next);
        return true;
    };
    core.savedIndex = function (storage, uid) {
        var s = core.stateFor(storage, uid);
        var i = s ? parseInt(s.i, 10) : 0;
        return isFinite(i) && i > 0 ? i : 0;
    };
    core.wasRevealed = function (storage, uid) {
        var s = core.stateFor(storage, uid);
        return !!(s && s.r);
    };

    // "How much do you know about Bitcoin?" is the first mode question.
    // Answer 0 is "New".
    core.answeredNew = function (storage) {
        try {
            var q = JSON.parse(storage.getItem(QUIZ_KEY) || 'null');
            return !!(q && Array.isArray(q.a) && q.a[0] === 0);
        } catch (e) { return false; }
    };

    function normMode(mode) {
        return MODE_NAMES[mode] ? mode : 'advanced';
    }
    core.modeName = function (mode) { return MODE_NAMES[normMode(mode)]; };

    function joinList(items) {
        if (items.length <= 1) return items.join('');
        if (items.length === 2) return items[0] + ' and ' + items[1];
        return items.slice(0, -1).join(', ') + ', and ' + items[items.length - 1];
    }
    core.joinList = joinList;

    // Live Explore Apps titles, in registry order. Short notes are kept for
    // the three apps the Nov 25 script already named.
    var APP_LABELS = {
        nacho: 'Nacho Mode',
        pop: 'Proof of Play',
        forum: 'Pleb Talk (the forum)',
        market: 'Lightning Mart',
        irl: 'IRL Sync',
        beats: 'Bitcoin Beats (music)',
        tv: 'Timechain TV (videos)',
        pow: 'Proof of Walk',
        wallet: 'Wallet'
    };
    var APP_ORDER = ['nacho', 'pop', 'forum', 'market', 'irl', 'beats', 'tv', 'pow', 'wallet'];

    // appsInMode: ids of the apps Explore Apps shows in the player's mode.
    core.appsBody = function (appsInMode) {
        var have = APP_ORDER.filter(function (id) { return (appsInMode || []).indexOf(id) !== -1; });
        var missing = APP_ORDER.length - have.length;
        var body;
        if (!have.length) {
            body = 'There are also mini apps in Explore Apps.';
        } else if (!missing) {
            body = 'There are also mini apps: ' + joinList(have.map(function (id) { return APP_LABELS[id]; })) + '. Find them in Explore Apps.';
        } else {
            body = 'There are also mini apps. In your mode, Explore Apps has ' + joinList(have.map(function (id) { return APP_LABELS[id]; })) + '.';
        }
        if (missing) body += ' To see more apps, switch modes at the top of Home or in Settings.';
        return body;
    };

    core.waysBody = function (labels) {
        var list = (labels && labels.length) ? labels : ['Daily Trifecta (Quiz, Trivia, and Poll)'];
        return 'Today is the simplest place to start. ' + joinList(list) + (list.length > 1 ? ' each pay XP.' : ' pays XP.');
    };

    core.learnBody = function (isNew) {
        var base = 'Open topics, try Nacho\'s Trails, or tap Continue on the Learn Bitcoin card.';
        return isNew ? 'If you are new to Bitcoin, start in the Learn tab. ' + base : base;
    };

    core.helpBody = function (hasChat) {
        return hasChat
            ? 'You are never stuck. Search the whole app, ask Nacho (he knows Bitcoin Quest), or ask in Global Chat, where experienced users can help.'
            : 'You are never stuck. Search the whole app, or ask Nacho (he knows Bitcoin Quest).';
    };

    core.EARN_BODY = 'Bitcoin Quest is about earning XP and turning it into real bitcoin, called sats. 1,000 XP is worth 100 sats, which you can withdraw to your Lightning wallet once you are eligible. New accounts have a short wait first.';
    core.REVEAL_BODY = 'The first screen stays calm until you are ready. Tap Reveal your daily tasks when you want to see today\'s easy ways to earn XP.';

    // A stop is one screen of the tour. targets are CSS selectors:
    //   union: highlight the box around every visible one
    //   first: highlight the first visible one
    // prep says where the app has to be before the highlight is placed.
    //
    // ctx: { mode, isNew, replay, mobile, apps:[ids], tiles:[labels], chat:bool }
    core.buildSteps = function (ctx) {
        ctx = ctx || {};
        var mobile = !!ctx.mobile;
        var steps = [];

        steps.push({
            id: 'earn', title: 'Earn XP, then bitcoin', body: core.EARN_BODY,
            stops: [{ union: ['#homeWalletStrip'], prep: 'home' }]
        });

        // The replay (Settings) shows no blur, so there is nothing to reveal.
        if (!ctx.replay) {
            steps.push({
                id: 'reveal', title: 'Your daily tasks, when you want them', body: core.REVEAL_BODY,
                stops: [{ union: ['#todayCard'], prep: 'home', blur: true }]
            });
        }

        steps.push({
            id: 'ways', title: 'Easy ways to earn XP', body: core.waysBody(ctx.tiles),
            stops: [{ union: ['#todayTrifectaBtn', '#todayPredictBtn', '#todayFlexBtn', '#nqSpinBtn'], fallback: ['#todayCard'], prep: 'home', reveal: true }]
        });

        steps.push({
            id: 'learn', title: 'Start with Learn', body: core.learnBody(!!ctx.isNew),
            stops: [
                { union: mobile ? ['#bnavLearn', '#mobileLearnMenu'] : ['#homeLearnBtn', '#homeLearnMenu'], prep: 'learnMenu', caption: 'The Learn tab' },
                { union: ['#homeLearnCard'], prep: 'home', caption: 'The Learn Bitcoin card' }
            ]
        });

        var menu = mobile ? '#appsMenu' : '#homeAppsMenu';
        var appSel = (ctx.apps || []).filter(function (id) { return APP_LABELS[id]; }).map(function (id) {
            return menu + ' [data-app-id="' + id + '"]';
        });
        var appStops = [{ union: mobile ? ['#bnavApps', '#appsMenu'] : ['#homeAppsBtn', '#homeAppsMenu'], prep: 'appsMenu', caption: 'Explore Apps' }];
        if (appSel.length) appStops.push({ union: appSel, fallback: [menu], prep: 'appsMenu', caption: 'Your mini apps' });
        steps.push({ id: 'apps', title: 'Mini apps you can explore', body: core.appsBody(ctx.apps), stops: appStops });

        var helpStops = [
            { first: ['#headerSearchBtn', '#mobileSearchBtn', '#desktopSearchBtn', '#searchInput'], prep: 'home', caption: '1. Search' },
            { first: ['#nacho-avatar', '#nacho-toggle', '#nacho-container'], prep: 'home', caption: '2. Ask Nacho' }
        ];
        if (ctx.chat) helpStops.push({ first: ['#chatOverlayBtn'], prep: 'home', caption: '3. Global Chat' });
        steps.push({ id: 'help', title: 'Need help?', body: core.helpBody(!!ctx.chat), stops: helpStops });

        return steps;
    };

    // Flat list of screens: every stop, then the closing screen.
    core.flatten = function (steps) {
        var flat = [];
        steps.forEach(function (step, si) {
            step.stops.forEach(function (stop, ti) {
                flat.push({ kind: 'stop', step: step, stepIndex: si, stop: stop, stopIndex: ti });
            });
        });
        flat.push({ kind: 'end', stepIndex: steps.length });
        return flat;
    };

    core.progressLabel = function (entry, total) {
        if (entry.kind === 'end') return 'All set';
        return 'Step ' + (entry.stepIndex + 1) + ' of ' + total;
    };

    // Next is the only thing that moves forward; the last screen has no Next.
    core.nextIndex = function (i, flat) { return Math.min(flat.length - 1, i + 1); };
    core.backIndex = function (i) { return Math.max(0, i - 1); };

    // Items that are hidden while the tour is pending (a new player who has
    // not finished or skipped it yet). The blur is on #todayCard.
    core.HIDDEN_WHILE_PENDING = [
        '#homeInvitesTile', '#homeInvitesInfoText',
        '#patchNotesHome', '#patchNotesBanner',
        '#inviteCard', '#invitePill', '#inviteGuestPill', '.invite-pill',
        '#homeMoreToggle', '#homeMore',
        '#homeAboutGrid', '#donateSection', '#charityDonateHome',
        '#questGuideBanner'
    ];

    root.BQ_TOUR_CORE = core;
    if (typeof module !== 'undefined' && module.exports) module.exports = core;

    // ------------------------------------------------------------------
    // Browser part. Skipped when there is no document (unit tests of core).
    // ------------------------------------------------------------------
    var doc = root.document;
    if (!doc || !doc.createElement || !doc.documentElement) return;

    var STYLE_ID = 'bqTourStyle';
    var CARD_ID = 'bqTourCard';
    var RING_ID = 'bqTourRing';
    var HELP_ID = 'bqNeedHelpSheet';
    var Z_RING = 2100025;
    var Z_CARD = 2100030;

    var running = false;
    var ui = null;
    var timers = [];
    var revealed = false;

    function store() {
        try { return root.localStorage; } catch (e) { return null; }
    }
    function uid() {
        try {
            return (typeof root.auth !== 'undefined' && root.auth && root.auth.currentUser && root.auth.currentUser.uid) || '';
        } catch (e) { return ''; }
    }
    function $(id) { return doc.getElementById(id); }
    function html() { return doc.documentElement; }
    function isMobile() { return (root.innerWidth || 1024) <= TABLET_MAX; }
    function mode() {
        try { return normMode(typeof root.getExperienceMode === 'function' ? root.getExperienceMode() : 'advanced'); }
        catch (e) { return 'advanced'; }
    }
    function modeAllows(feature) {
        try { return typeof root.bqModeAllows === 'function' ? !!root.bqModeAllows(feature) : true; }
        catch (e) { return true; }
    }

    function visible(el) {
        if (!el || !el.getBoundingClientRect) return false;
        if (el.isConnected === false) return false;
        try {
            var cs = root.getComputedStyle(el);
            if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
        } catch (e) {}
        var r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    }

    function ensureStyle() {
        if ($(STYLE_ID)) return;
        var hidden = core.HIDDEN_WHILE_PENDING.map(function (s) { return 'html.bq-tour-pending ' + s; }).join(',');
        var css = ''
            // New player, tour not finished: calm first screen.
            + hidden + '{display:none !important;}'
            + 'html.bq-tour-pending #homeWalletStrip{grid-template-columns:minmax(0,1fr) minmax(0,1.15fr) !important;}'
            // The daily tasks stay blurred behind one button.
            + '#todayCard.bq-tour-blur{position:relative;min-height:150px;}'
            + '#todayCard.bq-tour-blur > *:not(.bq-tour-reveal){filter:blur(7px);pointer-events:none;user-select:none;-webkit-user-select:none;}'
            + '.bq-tour-reveal{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:3;max-width:calc(100% - 24px);min-height:48px;padding:12px 20px;border:none;border-radius:14px;background:var(--accent,#f7931a);color:#fff;font:inherit;font-size:16px;font-weight:800;cursor:pointer;box-shadow:0 8px 28px rgba(0,0,0,0.45);}'
            + '.bq-tour-reveal:focus-visible{outline:3px solid #fff;outline-offset:2px;}'
            // While the tour runs, small floaters stay out of its way.
            + 'html.bq-tour-on #nachoQuestPill,html.bq-tour-on #btc-quest-pill,html.bq-tour-on #spinReminderFab,html.bq-tour-on #tctv-drip,html.bq-tour-on #dashboardFloatBtn,html.bq-tour-on #lbFloatBtn,html.bq-tour-on #aiToolsBtn,html.bq-tour-on #fabMinimizeBtn,html.bq-tour-on #fabExpandBtn{display:none !important;}'
            // Menus the tour opens are for looking, not tapping.
            + 'html.bq-tour-on #mobileLearnMenu button,html.bq-tour-on #appsMenu button,html.bq-tour-on #homeLearnMenu button,html.bq-tour-on #homeAppsMenu button{pointer-events:none !important;}'
            // On a phone the menu sheet starts below the tour card.
            + '@media (max-width:' + TABLET_MAX + 'px){html.bq-tour-on #mobileLearnMenu,html.bq-tour-on #appsMenu{top:var(--bq-tour-menu-top,8px) !important;}}'
            + '#' + RING_ID + '{position:fixed;z-index:' + Z_RING + ';pointer-events:none;box-sizing:border-box;border:3px solid var(--accent,#f7931a);border-radius:14px;box-shadow:0 0 0 9999px rgba(2,6,23,0.66);}'
            + '#' + RING_ID + '[data-none="1"]{left:0 !important;top:0 !important;width:100vw !important;height:100vh !important;border:none;border-radius:0;box-shadow:none;background:rgba(2,6,23,0.66);}'
            + '#' + CARD_ID + '{position:fixed;z-index:' + Z_CARD + ';box-sizing:border-box;width:calc(100vw - 16px);max-width:440px;padding:14px 16px 16px;border-radius:18px;background:var(--bg-side,#0f172a);color:var(--text,#e2e8f0);border:1px solid var(--accent,#f7931a);box-shadow:0 16px 48px rgba(0,0,0,0.6);font-family:inherit;text-align:left;}'
            + '#' + CARD_ID + ' *{box-sizing:border-box;}'
            + '#' + CARD_ID + ' .bq-tour-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:-4px 0 4px;}'
            + '#' + CARD_ID + ' .bq-tour-progress{font-size:12px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;color:var(--accent,#f7931a);}'
            + '#' + CARD_ID + ' .bq-tour-skip{min-width:64px;min-height:44px;padding:0 8px;margin-right:-8px;border:none;background:transparent;color:var(--text-muted,#94a3b8);font:inherit;font-size:15px;font-weight:700;cursor:pointer;text-decoration:underline;}'
            + '#' + CARD_ID + ' h2{margin:0 0 6px;color:var(--heading,#fff);font-size:1.15rem;line-height:1.25;}'
            + '#' + CARD_ID + ' h2:focus{outline:none;}'
            + '#' + CARD_ID + ' .bq-tour-caption{margin:0 0 4px;color:var(--accent,#f7931a);font-size:0.85rem;font-weight:800;}'
            + '#' + CARD_ID + ' .bq-tour-body{margin:0 0 12px;color:var(--text,#e2e8f0);font-size:0.95rem;line-height:1.45;}'
            + '#' + CARD_ID + ' .bq-tour-actions{display:flex;gap:8px;}'
            + '#' + CARD_ID + ' .bq-tour-actions.bq-tour-end{flex-direction:column;}'
            + '#' + CARD_ID + ' .bq-tour-btn{flex:1;min-height:46px;padding:10px 14px;border-radius:12px;border:1px solid var(--border,#334155);background:transparent;color:var(--text,#e2e8f0);font:inherit;font-size:16px;font-weight:700;cursor:pointer;}'
            + '#' + CARD_ID + ' .bq-tour-btn.bq-tour-primary{border-color:var(--accent,#f7931a);background:var(--accent,#f7931a);color:#fff;font-weight:800;}'
            + '#' + CARD_ID + ' button:focus-visible{outline:3px solid #fff;outline-offset:2px;}'
            + '@media (max-width:380px){#' + CARD_ID + '{padding:12px 12px 14px;}#' + CARD_ID + ' .bq-tour-body{font-size:0.9rem;}}'
            // Need help? sheet
            + '#' + HELP_ID + '{position:fixed;inset:0;z-index:2100012;display:flex;align-items:flex-end;justify-content:center;background:rgba(2,6,23,0.72);}'
            + '#' + HELP_ID + ' .bq-help-card{width:100%;max-width:420px;max-height:100dvh;overflow:auto;box-sizing:border-box;padding:18px 18px 24px;border-radius:20px 20px 0 0;background:var(--bg-side,#0f172a);color:var(--text,#e2e8f0);border:1px solid var(--border,#334155);}'
            + '@media (min-width:' + (TABLET_MAX + 1) + 'px){#' + HELP_ID + '{align-items:center;padding:24px;}#' + HELP_ID + ' .bq-help-card{border-radius:20px;}}'
            + '#' + HELP_ID + ' h2{margin:0 0 6px;color:var(--heading,#fff);font-size:1.2rem;}'
            + '#' + HELP_ID + ' p{margin:0 0 12px;line-height:1.45;}'
            + '#' + HELP_ID + ' button{display:block;width:100%;min-height:48px;margin:0 0 8px;padding:12px 14px;border-radius:12px;border:1px solid var(--border,#334155);background:var(--card-bg,#111827);color:var(--heading,#fff);font:inherit;font-size:16px;font-weight:700;text-align:left;cursor:pointer;}'
            + '#' + HELP_ID + ' button.bq-help-close{text-align:center;background:transparent;color:var(--text-muted,#94a3b8);border:none;}'
            + '@media (prefers-reduced-motion:reduce){#' + CARD_ID + ',#' + RING_ID + '{transition:none !important;}}';
        var style = doc.createElement('style');
        style.id = STYLE_ID;
        style.textContent = css;
        (doc.head || html()).appendChild(style);
    }

    // ---------------- pending (new player) presentation ----------------

    function setClasses() {
        var st = store();
        var u = uid();
        var el = html();
        if (!st || !u) { el.classList.remove('bq-tour-pending'); return; }
        if (core.isTourPlayer(st, u)) el.classList.add('bq-tour-player'); else el.classList.remove('bq-tour-player');
        var s = core.stateFor(st, u);
        if (s && s.r) revealed = true;
        if (core.isPending(st, u)) {
            ensureStyle();
            el.classList.add('bq-tour-pending');
            if (revealed) removeBlur();
            else applyBlur();
        } else {
            el.classList.remove('bq-tour-pending');
            // After a skip the extras come back, but the blur stays until they reveal.
            if (s && s.s === 'done' && s.how === 'skip' && !revealed) {
                ensureStyle();
                applyBlur();
            } else {
                removeBlur();
            }
        }
    }

    function applyBlur() {
        if (revealed) return;
        var card = $('todayCard');
        if (!card) return;
        card.classList.add('bq-tour-blur');
        var i;
        for (i = 0; i < card.children.length; i++) {
            var kid = card.children[i];
            if (kid.classList && kid.classList.contains('bq-tour-reveal')) continue;
            kid.setAttribute('inert', '');
            kid.setAttribute('aria-hidden', 'true');
        }
        if (!card.querySelector('.bq-tour-reveal')) {
            var btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'bq-tour-reveal';
            btn.id = 'bqTourReveal';
            btn.textContent = 'Reveal your daily tasks';
            btn.addEventListener('click', function (ev) {
                ev.preventDefault();
                revealTasks();
            });
            card.appendChild(btn);
        }
    }

    function removeBlur() {
        var card = $('todayCard');
        if (!card) return;
        card.classList.remove('bq-tour-blur');
        var i;
        for (i = 0; i < card.children.length; i++) {
            var kid = card.children[i];
            if (kid.getAttribute && kid.getAttribute('inert') === '') {
                kid.removeAttribute('inert');
                kid.removeAttribute('aria-hidden');
            }
        }
        var btn = card.querySelector('.bq-tour-reveal');
        if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
    }

    function persistReveal() {
        var st = store();
        var u = uid();
        if (!st || !u) return;
        var s = core.stateFor(st, u);
        if (!s) return;
        if (s.s === 'pending') core.saveProgress(st, u, { r: 1, i: ui ? ui.i : s.i });
        else if (s.s === 'done') core.markDone(st, u, s.how || 'end', { r: 1 });
    }
    function revealTasks() {
        revealed = true;
        removeBlur();
        persistReveal();
        if (typeof root._paintTodayCard === 'function') { try { root._paintTodayCard({ tilesOnly: true }); } catch (e) {} }
        schedulePlace();
    }

    // ---------------- app navigation ----------------

    function menuOpen(el) {
        return !!(el && el.style && el.style.display && el.style.display !== 'none');
    }
    function closeMenus() {
        try {
            if ($('mobileLearnMenu') && typeof root.toggleMobileLearnMenu === 'function') root.toggleMobileLearnMenu();
            if ($('appsMenu') && typeof root.openMobileExploreApps === 'function') root.openMobileExploreApps();
            if (menuOpen($('homeLearnMenu')) && typeof root.toggleSidebarMenu === 'function') root.toggleSidebarMenu('homeLearnMenu');
            if (menuOpen($('homeAppsMenu')) && typeof root.toggleSidebarMenu === 'function') root.toggleSidebarMenu('homeAppsMenu');
        } catch (e) {}
    }
    function closeOverlays() {
        try {
            if (root._chatOverlayOpen && typeof root.toggleChatOverlay === 'function') root.toggleChatOverlay();
            var so = $('searchOverlay');
            if (so && (so.getAttribute('data-open') === '1' || (so.style.display && so.style.display !== 'none'))) {
                so.removeAttribute('data-open');
                so.style.display = 'none';
            }
        } catch (e) {}
    }
    function onHome() {
        var home = $('home');
        return !!(home && !home.classList.contains('hidden') && visible(home));
    }
    function goHome() {
        if (onHome()) return;
        try { if (typeof root.goHome === 'function') root.goHome(); } catch (e) {}
    }

    function prepare(stop) {
        if (stop.prep === 'learnMenu') {
            goHome();
            closeOverlays();
            if (isMobile()) {
                if ($('appsMenu') && typeof root.openMobileExploreApps === 'function') root.openMobileExploreApps();
                if (!$('mobileLearnMenu') && typeof root.toggleMobileLearnMenu === 'function') root.toggleMobileLearnMenu();
            } else {
                if (menuOpen($('homeAppsMenu')) && typeof root.toggleSidebarMenu === 'function') root.toggleSidebarMenu('homeAppsMenu');
                if (!menuOpen($('homeLearnMenu')) && typeof root.toggleSidebarMenu === 'function') root.toggleSidebarMenu('homeLearnMenu');
            }
        } else if (stop.prep === 'appsMenu') {
            goHome();
            closeOverlays();
            if (isMobile()) {
                if ($('mobileLearnMenu') && typeof root.toggleMobileLearnMenu === 'function') root.toggleMobileLearnMenu();
                if (!$('appsMenu') && typeof root.openMobileExploreApps === 'function') root.openMobileExploreApps();
            } else {
                if (menuOpen($('homeLearnMenu')) && typeof root.toggleSidebarMenu === 'function') root.toggleSidebarMenu('homeLearnMenu');
                if (!menuOpen($('homeAppsMenu')) && typeof root.toggleSidebarMenu === 'function') root.toggleSidebarMenu('homeAppsMenu');
            }
        } else {
            closeMenus();
            closeOverlays();
            goHome();
        }
        // Reveal is one-way: Back can return to this step's card, but once
        // the player has seen the tiles, Today stays unblurred and r stays 1.
        if (stop.blur && ui && !ui.replay && !revealed) {
            applyBlur();
        }
        if (stop.reveal) revealTasks();
    }

    // ---------------- highlight + card placement ----------------

    function pick(selectors, all) {
        var out = [];
        for (var i = 0; i < selectors.length; i++) {
            var el = null;
            try { el = doc.querySelector(selectors[i]); } catch (e) {}
            if (el && visible(el)) {
                out.push(el);
                if (!all) break;
            }
        }
        return out;
    }

    function resolveTargets(stop) {
        var els = stop.first ? pick(stop.first, false) : pick(stop.union || [], true);
        if (!els.length && stop.fallback) els = pick(stop.fallback, true);
        return els;
    }

    function unionRect(els) {
        var l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
        els.forEach(function (el) {
            var rc = el.getBoundingClientRect();
            l = Math.min(l, rc.left); t = Math.min(t, rc.top);
            r = Math.max(r, rc.right); b = Math.max(b, rc.bottom);
        });
        if (!isFinite(l)) return null;
        return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
    }

    function overlaps(a, b, pad) {
        pad = pad || 0;
        return !(a.right + pad <= b.left || a.left - pad >= b.right || a.bottom + pad <= b.top || a.top - pad >= b.bottom);
    }
    function overlapArea(a, b) {
        var w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        var h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return w > 0 && h > 0 ? w * h : 0;
    }

    function cardCandidates(w, h, vw, vh) {
        var m = 8;
        var navH = 0;
        var nav = $('bottomNav');
        if (isMobile() && nav && visible(nav)) navH = nav.getBoundingClientRect().height;
        var cx = Math.max(m, (vw - w) / 2);
        var list = [];
        function add(name, x, y) { list.push({ name: name, left: x, top: y, right: x + w, bottom: y + h }); }
        if (isMobile()) {
            add('bottom', cx, vh - navH - h - m);
            add('top', cx, m);
        } else {
            add('right-middle', vw - w - 16, Math.max(m, (vh - h) / 2));
            add('left-middle', 16, Math.max(m, (vh - h) / 2));
            add('bottom-center', cx, vh - h - 16);
            add('top-center', cx, 16);
            add('bottom-right', vw - w - 16, vh - h - 16);
            add('bottom-left', 16, vh - h - 16);
            add('top-right', vw - w - 16, 16);
            add('top-left', 16, 16);
        }
        return list;
    }

    function place() {
        if (!running || !ui) return;
        var card = ui.card;
        var ring = ui.ring;
        var vw = root.innerWidth || 1024;
        var vh = root.innerHeight || 768;
        var stop = ui.entry.stop || {};
        var cr = card.getBoundingClientRect();
        var w = cr.width || 360;
        var h = cr.height || 200;
        var cands = cardCandidates(w, h, vw, vh);
        var menuStop = isMobile() && (stop.prep === 'learnMenu' || stop.prep === 'appsMenu');
        var chosen = null;

        if (menuStop) {
            // The menu sheet drops below the card, so the card goes on top and
            // the menu is measured after it moves.
            chosen = cands.filter(function (c) { return c.name === 'top'; })[0] || cands[0];
            card.style.left = Math.max(8, chosen.left) + 'px';
            card.style.top = Math.max(8, chosen.top) + 'px';
            card.setAttribute('data-pos', chosen.name);
            html().style.setProperty('--bq-tour-menu-top', Math.round(card.getBoundingClientRect().bottom + 8) + 'px');
        } else {
            html().style.removeProperty('--bq-tour-menu-top');
        }

        var els = resolveTargets(stop);
        var rect = els.length ? unionRect(els) : null;

        if (rect) {
            var pad = 4;
            var l = Math.max(0, rect.left - pad);
            var t = Math.max(0, rect.top - pad);
            ring.removeAttribute('data-none');
            ring.style.left = l + 'px';
            ring.style.top = t + 'px';
            ring.style.width = Math.max(0, Math.min(vw, rect.right + pad) - l) + 'px';
            ring.style.height = Math.max(0, Math.min(vh, rect.bottom + pad) - t) + 'px';
        } else {
            ring.setAttribute('data-none', '1');
        }

        if (!menuStop) {
            if (rect) {
                var best = null, bestArea = Infinity;
                for (var i = 0; i < cands.length; i++) {
                    if (!overlaps(cands[i], rect, 10)) { chosen = cands[i]; break; }
                    var area = overlapArea(cands[i], rect);
                    if (area < bestArea) { best = cands[i]; bestArea = area; }
                }
                if (!chosen) chosen = best;
            }
            chosen = chosen || cands[0];
            card.style.left = Math.max(8, chosen.left) + 'px';
            card.style.top = Math.max(8, chosen.top) + 'px';
            card.setAttribute('data-pos', chosen.name);
        }
        card.style.right = 'auto';
        card.style.bottom = 'auto';
    }

    var placeQueued = false;
    function schedulePlace() {
        if (placeQueued || !running) return;
        placeQueued = true;
        var run = function () { placeQueued = false; place(); };
        if (typeof root.requestAnimationFrame === 'function') root.requestAnimationFrame(run); else setTimeout(run, 16);
    }

    function scrollToTarget(els) {
        var el = els[0];
        if (!el || !el.scrollIntoView) return;
        // Fixed buttons never need a scroll.
        var fixed = false;
        try {
            var node = el;
            while (node && node !== doc.body) {
                if (root.getComputedStyle(node).position === 'fixed') { fixed = true; break; }
                node = node.parentElement;
            }
        } catch (e) {}
        if (fixed) return;
        try { el.scrollIntoView({ block: 'center', inline: 'nearest' }); } catch (e2) {}
    }

    // ---------------- tour UI ----------------

    function ctxNow(replay) {
        var apps = [];
        try {
            var list = typeof root.exploreAppsForMode === 'function' ? root.exploreAppsForMode() : [];
            apps = list.map(function (a) { return a.id; });
        } catch (e) {}
        var st = store();
        return {
            mode: mode(),
            isNew: !!st && core.answeredNew(st),
            replay: !!replay,
            mobile: isMobile(),
            apps: apps,
            tiles: visibleTileLabels(),
            chat: modeAllows('chat')
        };
    }

    function visibleTileLabels() {
        var out = [];
        var defs = [
            ['#todayTrifectaBtn', 'Daily Trifecta (Quiz, Trivia, and Poll)'],
            ['#todayPredictBtn', 'Predict Price'],
            ['#todayFlexBtn', 'Flex'],
            ['#nqSpinBtn', 'Daily Spin']
        ];
        defs.forEach(function (d) {
            var el = doc.querySelector(d[0]);
            if (!el) return;
            try {
                var cs = root.getComputedStyle(el);
                if (cs && cs.display === 'none') return;
            } catch (e) {}
            if (el.hidden || el.getAttribute('data-em-hidden') || el.getAttribute('data-simplified-hidden')) return;
            out.push(d[1]);
        });
        return out;
    }

    function el(tag, cls, text) {
        var n = doc.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }

    function render() {
        if (!ui) return;
        var entry = ui.flat[ui.i];
        ui.entry = entry;
        var card = ui.card;
        while (card.firstChild) card.removeChild(card.firstChild);

        var head = el('div', 'bq-tour-head');
        head.appendChild(el('div', 'bq-tour-progress', core.progressLabel(entry, ui.steps.length)));
        var skip = el('button', 'bq-tour-skip', 'Skip');
        skip.type = 'button';
        skip.setAttribute('aria-label', 'Skip the tour');
        skip.addEventListener('click', function () { finish('skip'); });
        head.appendChild(skip);
        card.appendChild(head);

        var title = el('h2', null, entry.kind === 'end' ? 'You\'re ready' : entry.step.title);
        title.id = 'bqTourTitle';
        title.tabIndex = -1;
        card.appendChild(title);

        if (entry.kind === 'stop') {
            if (entry.stop.caption && entry.step.stops.length > 1) card.appendChild(el('p', 'bq-tour-caption', entry.stop.caption));
            var body = el('p', 'bq-tour-body', entry.step.body);
            body.setAttribute('aria-live', 'polite');
            card.appendChild(body);
        }

        var actions = el('div', 'bq-tour-actions' + (entry.kind === 'end' ? ' bq-tour-end' : ''));
        if (entry.kind === 'end') {
            var learn = el('button', 'bq-tour-btn bq-tour-primary', END_LEARN);
            learn.type = 'button';
            learn.id = 'bqTourEndLearn';
            learn.addEventListener('click', function () { finish('end', 'learn'); });
            var xp = el('button', 'bq-tour-btn bq-tour-primary', END_XP);
            xp.type = 'button';
            xp.id = 'bqTourEndXp';
            xp.addEventListener('click', function () { finish('end', 'xp'); });
            actions.appendChild(learn);
            actions.appendChild(xp);
            var back = el('button', 'bq-tour-btn', 'Back');
            back.type = 'button';
            back.addEventListener('click', function () { go(core.backIndex(ui.i)); });
            actions.appendChild(back);
        } else {
            if (ui.i > 0) {
                var b = el('button', 'bq-tour-btn', 'Back');
                b.type = 'button';
                b.id = 'bqTourBack';
                b.addEventListener('click', function () { go(core.backIndex(ui.i)); });
                actions.appendChild(b);
            }
            var next = el('button', 'bq-tour-btn bq-tour-primary', 'Next');
            next.type = 'button';
            next.id = 'bqTourNext';
            next.addEventListener('click', function () { go(core.nextIndex(ui.i, ui.flat)); });
            actions.appendChild(next);
        }
        card.appendChild(actions);

        if (entry.kind === 'stop') prepare(entry.stop); else { closeMenus(); closeOverlays(); goHome(); }

        // The app may need a moment to open a menu or finish layout.
        var delays = [0, 120, 350, 800];
        delays.forEach(function (d, idx) {
            var t = setTimeout(function () {
                if (!running || !ui || ui.entry !== entry) return;
                if (idx === 1 && entry.kind === 'stop') scrollToTarget(resolveTargets(entry.stop));
                place();
            }, d);
            timers.push(t);
        });
        place();
        try { title.focus({ preventScroll: true }); } catch (e) {}
    }

    function go(i) {
        if (!running || !ui) return;
        ui.i = Math.max(0, Math.min(ui.flat.length - 1, i));
        render();
        if (!ui.replay) {
            var st = store();
            var u = uid();
            if (st && u) core.saveProgress(st, u, { i: ui.i, r: revealed ? 1 : 0 });
        }
    }

    // Clicks outside the tour do nothing while it runs, so the player moves
    // with Next. Open dialogs from the app (Terms, age check) still work.
    function clickGuard(ev) {
        if (!running || !ui) return;
        var t = ev.target;
        if (!t || !t.closest) return;
        if (t.closest('#' + CARD_ID) || t.closest('.bq-tour-reveal')) return;
        var dlg = t.closest('[role="dialog"],#tosModal,#usernameModal');
        if (dlg && !(dlg.id === 'mobileLearnMenu' || dlg.id === 'appsMenu')) return;
        ev.preventDefault();
        ev.stopPropagation();
    }
    function keyGuard(ev) {
        if (!running || !ui) return;
        if (ev.key === 'Escape' && !ev.defaultPrevented) {
            ev.preventDefault();
            ev.stopPropagation();
            finish('skip');
        }
    }

    function build(opts) {
        ensureStyle();
        var steps = core.buildSteps(ctxNow(opts && opts.replay));
        var ring = el('div');
        ring.id = RING_ID;
        ring.setAttribute('aria-hidden', 'true');
        var card = el('section');
        card.id = CARD_ID;
        card.setAttribute('role', 'region');
        card.setAttribute('aria-label', 'Guided tour');
        card.setAttribute('data-btc-sheet', '0');
        // Menus close on any outside click; tour buttons must not trigger that.
        card.addEventListener('click', function (ev) { ev.stopPropagation(); });
        doc.body.appendChild(ring);
        doc.body.appendChild(card);
        ui = { steps: steps, flat: core.flatten(steps), i: 0, ring: ring, card: card, entry: null, replay: !!(opts && opts.replay) };
        html().classList.add('bq-tour-on');
        doc.addEventListener('click', clickGuard, true);
        doc.addEventListener('keydown', keyGuard, true);
        root.addEventListener('resize', schedulePlace);
        root.addEventListener('scroll', schedulePlace, true);
        timers.push(setInterval(function () { if (running) place(); }, 500));
    }

    function teardown() {
        running = false;
        timers.forEach(function (t) { clearTimeout(t); clearInterval(t); });
        timers = [];
        doc.removeEventListener('click', clickGuard, true);
        doc.removeEventListener('keydown', keyGuard, true);
        root.removeEventListener('resize', schedulePlace);
        root.removeEventListener('scroll', schedulePlace, true);
        if (ui) {
            if (ui.ring && ui.ring.parentNode) ui.ring.parentNode.removeChild(ui.ring);
            if (ui.card && ui.card.parentNode) ui.card.parentNode.removeChild(ui.card);
        }
        html().classList.remove('bq-tour-on');
        html().style.removeProperty('--bq-tour-menu-top');
        ui = null;
    }

    // how: 'skip' or 'end'. where: 'learn' or 'xp' for the two end buttons.
    function finish(how, where) {
        if (!running) return;
        var replay = ui && ui.replay;
        teardown();
        closeMenus();
        closeOverlays();
        var st = store();
        var u = uid();
        if (!replay && st && u) core.markDone(st, u, how, { r: revealed || how !== 'skip' });
        if (!replay) {
            if (how !== 'skip') revealed = true;
            setClasses();
        }
        if (where === 'learn') openLearn();
        else if (where === 'xp') openDailyTrifecta();
        try { root.dispatchEvent(new root.CustomEvent('bq_tour_end', { detail: { how: how, where: where || '' } })); } catch (e) {}
    }

    function openLearn() {
        setTimeout(function () {
            goHome();
            if (isMobile()) {
                if (!$('mobileLearnMenu') && typeof root.toggleMobileLearnMenu === 'function') root.toggleMobileLearnMenu();
            } else if (!menuOpen($('homeLearnMenu')) && typeof root.toggleSidebarMenu === 'function') {
                root.toggleSidebarMenu('homeLearnMenu');
                var btn = $('homeLearnBtn');
                if (btn && btn.scrollIntoView) { try { btn.scrollIntoView({ block: 'center' }); } catch (e) {} }
            }
        }, 60);
    }

    function openDailyTrifecta() {
        setTimeout(function () {
            goHome();
            revealTasks();
            var btn = $('todayTrifectaBtn');
            if (btn) {
                try { btn.scrollIntoView({ block: 'center' }); } catch (e) {}
                btn.click();
            }
        }, 60);
    }

    // ---------------- public flow ----------------

    function idle() {
        try {
            if (root.btcSheet && typeof root.btcSheet.layers === 'function') {
                var layers = root.btcSheet.layers().filter(function (n) { return n.id !== HELP_ID; });
                if (layers.length) return false;
            }
        } catch (e) {}
        return true;
    }

    var waiting = null;
    function whenIdle(fn) {
        var tries = 0;
        if (waiting) clearInterval(waiting);
        waiting = setInterval(function () {
            tries++;
            if (idle()) {
                clearInterval(waiting);
                waiting = null;
                fn();
            } else if (tries > 120) {
                clearInterval(waiting);
                waiting = null;
            }
        }, 1000);
        if (idle()) {
            clearInterval(waiting);
            waiting = null;
            fn();
        }
    }

    function start(opts) {
        opts = opts || {};
        if (running) return false;
        var st = store();
        var u = uid();
        if (!st) return false;
        if (opts.replay) {
            running = true;
            build({ replay: true });
            go(0);
            return true;
        }
        if (!u || !core.isPending(st, u)) return false;
        whenIdle(function () {
            if (running) return;
            if (!core.isPending(st, u)) return;
            if (!core.noteStart(st, u)) {
                setClasses();
                return;
            }
            if (core.wasRevealed(st, u)) revealed = true;
            var idx = core.savedIndex(st, u);
            running = true;
            build({ replay: false });
            go(Math.min(idx, ui.flat.length - 1));
        });
        return true;
    }

    // Called for a player who is new right now.
    function markPending() {
        var st = store();
        var u = uid();
        if (!st || !u) return false;
        var ok = core.markPending(st, u);
        revealed = false;
        setClasses();
        return ok;
    }

    // A pending tour that was interrupted last time.
    function resume() {
        setClasses();
        return start({ auto: true });
    }

    // ---------------- Need help? ----------------

    function closeHelp() {
        var s = $(HELP_ID);
        if (s && s.parentNode) s.parentNode.removeChild(s);
    }
    function openSearch() {
        var so = $('searchOverlay');
        if (!so) return;
        so.setAttribute('data-open', '1');
        so.style.display = 'flex';
        var input = $('searchOverlayInput');
        if (input && input.focus) input.focus();
    }
    function openNacho() {
        if (typeof root.showNachoInput === 'function') root.showNachoInput();
        else if (typeof root.enterNachoMode === 'function') root.enterNachoMode();
    }
    function openChat() {
        if (!root._chatOverlayOpen && typeof root.toggleChatOverlay === 'function') root.toggleChatOverlay();
    }

    function openNeedHelp() {
        ensureStyle();
        closeHelp();
        var overlay = el('div');
        overlay.id = HELP_ID;
        overlay.setAttribute('data-btc-sheet', '1');
        overlay.setAttribute('role', 'presentation');
        var card = el('div', 'bq-help-card');
        card.setAttribute('role', 'dialog');
        card.setAttribute('aria-modal', 'true');
        card.setAttribute('aria-labelledby', 'bqNeedHelpTitle');
        var title = el('h2', null, 'Need help?');
        title.id = 'bqNeedHelpTitle';
        card.appendChild(title);
        card.appendChild(el('p', null, core.helpBody(modeAllows('chat'))));
        function row(label, fn) {
            var b = el('button', null, label);
            b.type = 'button';
            b.addEventListener('click', function () {
                closeHelp();
                setTimeout(fn, 30);
            });
            card.appendChild(b);
        }
        row('Search the whole app', openSearch);
        row('Ask Nacho', openNacho);
        if (modeAllows('chat')) row('Ask in Global Chat', openChat);
        var close = el('button', 'bq-help-close', 'Close');
        close.type = 'button';
        close.addEventListener('click', closeHelp);
        card.appendChild(close);
        overlay.appendChild(card);
        overlay.addEventListener('click', function (ev) { if (ev.target === overlay) closeHelp(); });
        doc.body.appendChild(overlay);
        if (root.btcSheet && root.btcSheet.setCloser) root.btcSheet.setCloser(overlay, closeHelp);
        if (root.btcSheet && root.btcSheet.sync) root.btcSheet.sync();
        var first = card.querySelector('button');
        if (first && first.focus) first.focus();
        return true;
    }

    root.bqGuidedTour = {
        core: core,
        start: start,
        markPending: markPending,
        resume: resume,
        isPending: function () {
            var st = store();
            return !!st && core.isPending(st, uid());
        },
        isRunning: function () { return running; },
        skip: function () { finish('skip'); },
        openNeedHelp: openNeedHelp,
        syncClasses: setClasses,
        _go: go
    };

    // Re-apply the new-player presentation when the script arrives late.
    setClasses();
})(typeof window !== 'undefined' ? window : this);
