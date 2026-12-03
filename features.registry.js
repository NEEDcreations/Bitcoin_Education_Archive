// Bitcoin Quest feature registry — single source of truth for search, Nacho, and deep links.
// Loaded after bundle.min.js. Also usable from Node (require).
(function (root) {
    'use strict';
    var win = (typeof window !== 'undefined') ? window : root;

    function armHubLock(tab, sub) {
        win._bqHubLock = { tab: tab, sub: sub || '', until: Date.now() + 2500 };
        win._questHubTab = tab;
        if (sub) win._nookSubTab = sub;
    }
    function reapplyHubLock(tab, sub) {
        setTimeout(function () {
            var lock = win._bqHubLock;
            if (!lock || lock.tab !== tab || Date.now() > lock.until) return;
            win._questHubTab = tab;
            if (sub) win._nookSubTab = sub;
            if (typeof win._renderQuestHubTab === 'function') win._renderQuestHubTab();
        }, 400);
    }
    function questOpen(tab, sub) {
        return function () {
            if (typeof win.showQuestHub === 'function') win.showQuestHub();
            win._questHubTab = tab;
            if (sub) win._nookSubTab = sub;
            setTimeout(function () {
                if (typeof win._renderQuestHubTab === 'function') win._renderQuestHubTab();
            }, 80);
        };
    }
    function settingsOpen(page) {
        return function () {
            if (page === 'peers') {
                if (typeof win.showSettings === 'function') win.showSettings();
                setTimeout(function () {
                    if (typeof win.showSettingsPage === 'function') win.showSettingsPage('account');
                    setTimeout(function () {
                        var p = document.getElementById('peersSectionContent');
                        if (p) { p.style.display = 'block'; try { p.scrollIntoView({ block: 'center' }); } catch (e) {} }
                    }, 220);
                }, 80);
                return;
            }
            if (typeof win.showSettings === 'function') win.showSettings();
            if (page) setTimeout(function () {
                if (typeof win.showSettingsPage === 'function') win.showSettingsPage(page);
            }, 90);
        };
    }
    function goOpen(id) {
        return function () { if (typeof win.go === 'function') win.go(id); };
    }
    function openHelpPage(path) {
        if (path) win.location.href = path;
    }
    win.openHelpPage = openHelpPage;

    // kind -> opener. Each function body names a real app function so tests can see the call.
    function makeOpen(f) {
        var k = f.kind;
        if (k === 'home') return function () { if (typeof win.goHome === 'function') win.goHome(); };
        if (k === 'go') return goOpen(f.arg);
        if (k === 'quest') return questOpen(f.arg, f.arg2 || '');
        if (k === 'settings') return settingsOpen(f.arg || '');
        if (k === 'spin') return function () { if (typeof win.showSpinWheel === 'function') win.showSpinWheel(); };
        if (k === 'story') return function () { if (typeof win.showNachoStory === 'function') win.showNachoStory(); };
        if (k === 'nacho') return function () { if (typeof win.enterNachoMode === 'function') win.enterNachoMode(); };
        if (k === 'mini') return function () { if (typeof win.showNachoInput === 'function') win.showNachoInput(); };
        if (k === 'quiz') return function () { if (typeof win.nachoQuizMe === 'function') win.nachoQuizMe(); };
        if (k === 'eli5') return function () {
            if (typeof win.enterNachoMode === 'function') win.enterNachoMode();
            setTimeout(function () { if (typeof win.showEli5Prompt === 'function') win.showEli5Prompt(); }, 200);
        };
        if (k === 'closet') return function () {
            if (typeof win.openNachoCloset === 'function') { win.openNachoCloset(); return; }
            if (typeof win.showSettings === 'function') win.showSettings();
            setTimeout(function () {
                if (typeof win.showSettingsPage === 'function') win.showSettingsPage('prefs');
                var t = document.querySelector('[onclick*="nacho"]');
                if (t && t.click) t.click();
            }, 200);
        };
        if (k === 'lb') return function () {
            if (typeof win.toggleLeaderboard === 'function') win.toggleLeaderboard();
            else if (typeof win.showLeaderboardAuto === 'function') win.showLeaderboardAuto();
        };
        if (k === 'predict') return function () { if (typeof win.showPricePrediction === 'function') win.showPricePrediction(); };
        if (k === 'pvp') return function () { if (typeof win.enterPVPMode === 'function') win.enterPVPMode(); };
        if (k === 'pop') return function () { if (typeof win.enterProofOfPlay === 'function') win.enterProofOfPlay(); };
        if (k === 'pow') return function () {
            if (typeof win.renderProofOfWalk === 'function') win.renderProofOfWalk();
            else if (typeof win.showProofOfWalk === 'function') win.showProofOfWalk();
        };
        if (k === 'powsupport') return function () { if (typeof win.renderPOWSupport === 'function') win.renderPOWSupport(); };
        if (k === 'chat') return function () {
            if (typeof win.renderChatHub === 'function') win.renderChatHub('global');
            else if (typeof win.toggleChatOverlay === 'function') win.toggleChatOverlay();
            else if (typeof win.openGlobalChatForCipher === 'function') win.openGlobalChatForCipher();
        };
        if (k === 'sayhi') return function () {
            if (typeof win.openSayHi === 'function') win.openSayHi();
        };
        if (k === 'invite') return function () {
            if (typeof win.openInviteFriends === 'function') win.openInviteFriends(true);
        };
        if (k === 'dms') return function () {
            if (typeof win.showInbox === 'function') win.showInbox();
            else if (typeof win.renderChatHub === 'function') win.renderChatHub('dms');
            else if (typeof win.openDM === 'function') win.openDM();
        };
        if (k === 'buddy') return function () {
            if (typeof win.showBuddyFinder === 'function') win.showBuddyFinder();
            else if (typeof win.renderChatHub === 'function') win.renderChatHub('global');
        };
        if (k === 'donate') return function () { if (typeof win.showDonateModal === 'function') win.showDonateModal(); };
        if (k === 'faq') return function () {
            if (typeof win.showFAQ === 'function') win.showFAQ();
            else if (typeof win.showGuide === 'function') win.showGuide();
        };
        if (k === 'guide') return function () { if (typeof win.showGuide === 'function') win.showGuide(); };
        if (k === 'keyshelp') return function () { if (typeof win.showKeyboardHelp === 'function') win.showKeyboardHelp(); };
        if (k === 'notif') return function () { if (typeof win.showNotifications === 'function') win.showNotifications(); };
        if (k === 'signin') return function () { if (typeof win.showUsernamePrompt === 'function') win.showUsernamePrompt(); };
        if (k === 'onboarding') return function () { if (typeof win.showOnboardingIntro === 'function') win.showOnboardingIntro({ force: true }); };
        if (k === 'tip') return function () { if (typeof win.showTipOverlay === 'function') win.showTipOverlay(); };
        if (k === 'dash') return function () {
            if (typeof win.toggleDashboard === 'function') win.toggleDashboard();
            else if (typeof win.go === 'function') win.go('bitcoin-dashboard');
        };
        if (k === 'meme') return function () {
            if (typeof win.goRandomMeme === 'function') win.goRandomMeme();
            else if (typeof win.goRandom === 'function') win.goRandom();
        };
        if (k === 'random') return function () { if (typeof win.goRandom === 'function') win.goRandom(); };
        if (k === 'art') return function () { if (typeof win.goRandomArt === 'function') win.goRandomArt(); };
        if (k === 'graphic') return function () { if (typeof win.goRandomGraphic === 'function') win.goRandomGraphic(); };
        if (k === 'favor') return function () {
            if (typeof win.openSatoshiFavorMiner === 'function') win.openSatoshiFavorMiner();
            if (typeof win.showQuestHub === 'function') win.showQuestHub();
            win._questHubTab = 'favor';
            setTimeout(function () { if (typeof win._renderQuestHubTab === 'function') win._renderQuestHubTab(); }, 80);
        };
        if (k === 'gifts') return function () {
            if (typeof win.openAllPostSpinGifts === 'function') win.openAllPostSpinGifts();
            else if (typeof win.showSpinWheel === 'function') win.showSpinWheel();
        };
        if (k === 'hot') return function () {
            if (typeof win.goHome === 'function') win.goHome();
            setTimeout(function () {
                var el = document.getElementById('hotTopicsSection') || document.getElementById('hotTopicsSectionWrapper');
                if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 250);
        };
        if (k === 'inventory') return function () {
            armHubLock('nook', 'inventory');
            if (typeof win.openNookInventory === 'function') win.openNookInventory();
            else questOpen('nook', 'inventory')();
            reapplyHubLock('nook', 'inventory');
        };
        if (k === 'cipher') return function () {
            armHubLock('nook', 'inventory');
            if (typeof win.openKeysAndCiphers === 'function') win.openKeysAndCiphers();
            else if (typeof win.openNookInventory === 'function') win.openNookInventory();
            else questOpen('nook', 'inventory')();
            reapplyHubLock('nook', 'inventory');
        };
        if (k === 'raid') return function () {
            var lock = win._bqHubLock;
            if (lock && lock.tab && lock.tab !== 'raid' && Date.now() < lock.until) return;
            if (typeof win.openRaidHub === 'function') { win.openRaidHub(); return; }
            if (typeof win.showQuestHub === 'function') win.showQuestHub();
            win._questHubTab = 'raid';
            setTimeout(function () { if (typeof win._renderQuestHubTab === 'function') win._renderQuestHubTab(); }, 80);
        };
        if (k === 'audio') return function () { if (typeof win.toggleAudio === 'function') win.toggleAudio(); };
        if (k === 'tv') return function () {
            if (typeof win.showTCTV === 'function') win.showTCTV();
            else if (typeof win.go === 'function') win.go('timechain-tv');
        };
        if (k === 'tctvwatch') return function () {
            if (typeof win.startTctvDailyWatch === 'function') win.startTctvDailyWatch();
            else if (typeof win.go === 'function') win.go('timechain-tv');
        };
        if (k === 'page') return function () { if (typeof win.openHelpPage === 'function') win.openHelpPage(f.arg); else if (f.arg) win.location.href = f.arg; };
        if (k === 'faq-item') return function () {
            if (typeof win.showFAQ === 'function') win.showFAQ(f.arg || f.id);
            else if (typeof win.showGuide === 'function') win.showGuide();
        };
        return goOpen(f.arg || f.id);
    }

    // id, title, group, keywords, desc, how, follow, hash, aliases, kind, arg, arg2, priority, term, settingsPages, questTab, aux
    function R(p) { return p; }

    // In-app FAQ: single source for the FAQ sheet and in-app search.
    // Live features only. Do not add unshipped launches here.
    var BQ_FAQ = [
        { id: 'getting-started', title: 'Getting Started', items: [
            { id: 'what-is-bq', q: 'What is Bitcoin Quest?', a: 'Bitcoin Quest (also called the Bitcoin Education Archive) is a free app with 145+ education topics about Bitcoin. You can read, play, watch Timechain TV, listen to Bitcoin Beats, and earn real sats (bitcoin) by learning. Nacho the deer is your built-in guide, with 1,300+ knowledge base answers. Built for everyone, from total beginners to hardcore Bitcoiners.' },
            { id: 'need-signup', q: 'Do I need to sign up?', a: 'No. You can start reading right away without an account. Playing as a guest does not award XP, badges, Orange Tickets, streaks, or claimable sats, and guests do not appear on the leaderboard. A free account lets you save your progress, earn XP, appear on the leaderboard, receive Lightning tips, and claim earned sats to your wallet when you are eligible. New players, including guests, answer a few questions first and get a recommended way to play.' },
            { id: 'where-start', q: 'Where do I start?', a: 'Tap any channel in the sidebar to start reading. Beginners: try One Stop Shop or Why Bitcoin? first. New players, including guests, answer a few questions first and get a recommended way to play. You can also replay the welcome tour, open Your Quest Begins for a walkthrough, or let Nacho (the deer in the corner) guide you.' },
            { id: 'is-free', q: 'Is this app free?', a: 'Yes. Bitcoin Quest is free to use, and the education topics are not behind a paywall. You can start without an account. The sats you earn are real bitcoin, and earning sats requires confirming you\'re 18 or older. If you confirm you are 18 or older, you may see ads in the app. Premium, Kids, and Classroom accounts stay ad-free, and the Privacy Policy covers ads. Your privacy choices still apply. The app runs on community support.' },
            { id: 'what-is-nacho', q: 'What is Nacho?', a: 'Nacho is your AI Bitcoin guide, a friendly deer in the corner of the app. Tap Nacho to ask a Bitcoin question in plain English. Nacho has 1,300+ curated knowledge base answers, plus Quiz Me, ELI5, Nacho Mode, and guided trails. Nacho explains Bitcoin; it is not financial, legal, or tax advice.' },
            { id: 'support-project', q: 'How can I support the project?', a: 'We are an independent project built by Bitcoiners, for Bitcoiners, and funded by the community. You can send a Lightning tip with the donate button at the top of the home screen (spontaneousleopard54@zeuspay.com), send on-chain bitcoin from the donate page, use the fiat options listed there, or support the Geyser campaign at geyser.fund/project/bitcoineducationarchive. Every satoshi counts. Thank you for being part of the archive.' }
        ]},
        { id: 'citadel-spark', title: 'Citadel Spark', items: [
            { id: 'what-is-citadel-spark', q: 'What is Citadel Spark?', a: 'We\'re building Citadels. Citadel Spark arrives January 3, 2027. Premium members collect the parts for their Citadel with Orange Tickets earned through real play. Building opens later. The Citadel modal and the More quests row say LAUNCHING JANUARY 3, 2027.' },
            { id: 'citadel-waitlist', q: 'How do I get a heads-up when the Citadel gates open?', a: 'Open the Waitlist or the Citadels tab and sign up if you want a heads-up when the gates open. The teaser plays when you press play, with sound on. A short Citadel Spark survey is also in the app. Eligible signed-in accounts get 25 Orange Tickets, once, for sending it.' }
        ]},
        { id: 'account', title: 'Account & Security', items: [
            { id: 'sign-in', q: 'How do I sign in or create an account?', a: 'Open Sign in from the home page or Settings. You can use email, a social sign-in, Lightning, or Nostr. If you started as a guest, you can add an email later from Settings → Account so your progress is saved. If you sign up with an email link and don\'t have a name yet, you\'ll be asked to pick a username.' },
            { id: 'age-check', q: 'What is the Quick age check?', a: 'New and returning players get a Quick age check. Tap I\'m 18 or older and the answer is saved, so you won\'t be asked again. You can keep playing and learning either way. If you skip it with Not now, it can come back on a later visit. Earning sats requires confirming you\'re 18 or older. If you say you\'re under 18, the parent or guardian checkbox can\'t be skipped, and that still does not let you earn sats.' },
            { id: 'two-fa', q: 'How do I turn on two-factor authentication?', a: 'Open Settings → Security and turn on 2FA with an authenticator app or the phone option. After you add an authenticator, you can remember this device for 30 days. The Security page also covers your password and blocking. Account deletion and linked sign-ins are on the Account tab.' },
            { id: 'change-email', q: 'How do I change my email or add one to a guest account?', a: 'Open Settings → Account. From there you can add an email to a guest or Lightning sign-in, or change an email sign-in.' },
            { id: 'export-delete', q: 'How do I export my data or delete my account?', a: 'Open Settings → Account. Export my data downloads a copy of what the app stores for you. Delete account permanently removes the account. Only you can start that, and it cannot be undone.' },
            { id: 'data-safe', q: 'Is my data safe?', a: 'Your progress is stored in Firebase (Google Cloud). We do not sell your data. Your Lightning wallet details leave your device only to process a tip or claim you start. See the full Privacy Policy and Terms in Settings or in the home footer.' }
        ]},
        { id: 'xp', title: 'XP & Levels', items: [
            { id: 'earn-xp', q: 'How do I earn XP?', a: '', earnXp: true },
            { id: 'xp-cap', q: 'What is the daily XP cap?', a: 'There is one daily cap, from 5:00 UTC: full XP through 500, half through 900, then a quarter until 1,000. Extra XP is not saved. Each tier rounds down. Scholar and Protocol exams are not limited by this cap. Guest XP you already earned, up to 500, does not count against it. The Today card shows the day\'s progress.' },
            { id: 'ranks', q: 'What are ranks and how do I level up?', a: 'Your rank is a title based on your total XP. It starts at Normie and climbs through Curious, Pleb, Stacker, Maxi, Papa John, Full Node, Whale, Sovereign, and Cypherpunk, up to Satoshi. The title and its emoji show on your profile and the leaderboard.' },
            { id: 'scholar', q: 'What is the Scholar Certification?', a: 'Scholar Certification is a timed exam covering Bitcoin fundamentals such as mining, wallets, Lightning, and security. Pass with 20 of 25 correct to earn your certificate and 2,100 XP, not limited by the daily cap. The Protocol exam pays the same 2,100 XP, once, and is also not limited by the daily cap. Open it from Quest Hub once you have reached a sufficient rank.' },
            { id: 'badges', q: 'What are badges?', a: 'Badges mark things you have done, from chat and quests to hidden goals. Open the leaderboard to see badge progress, and the Nacho section of Settings for what you have equipped.' }
        ]},
        { id: 'sats', title: 'Sats & Rewards', items: [
            { id: 'claim-sats', q: 'How do I claim sats?', a: 'Open Settings → Sats to claim when you are eligible. You need a confirmed I\'m 18 or older answer first. If you have not confirmed yet, you will see the Quick age check on your next claim, with the line Confirm you\'re 18+ to earn sats. Players under 18 can\'t earn sats, even with the parent or guardian checkbox. Kids and Classroom accounts can\'t earn sats either. Your existing balance stays safe. Your account also needs to be at least 7 days old, counted from your account creation or from the first time you add a real email or sign-in, whichever is later. Other checks apply so rewards stay fair for real learners. There is a lifetime cap of 15,000 sats per player. Claims can pause if that month\'s rewards have already been paid out. Try again later if that happens. The claim screen shows the details and any fee before you confirm. This is an app reward, not financial advice.' },
            { id: 'withdraw-ln', q: 'How do I withdraw, and what is a Lightning address?', a: 'A Lightning address looks like an email (for example you@walletofsatoshi.com) and is how sats are sent to you. Add one in Settings → Account. Claims and tips pay that address. Popular wallets include Wallet of Satoshi, Phoenix, Alby, and Zeus. A flat 10 sat network fee comes out of each claim, so a 100 sat claim sends 90, and the claim screen shows the fee before you confirm. You can also connect a wallet on the Lightning page with WebLN or NWC.' },
            { id: 'xp-to-sats', q: 'How does XP convert to sats?', a: 'XP converts to sats at 1,000 XP = 100 sats, which you can claim to your Lightning wallet when you are eligible. Open Settings → Sats for the How to Earn XP list and your balance.' },
            { id: 'busy-rewards', q: 'What does Busy right now mean?', a: 'If rewards are busy, a Busy right now card appears and says Rewards are busy right now. Please try again later. You can still play and learn in the meantime. Tap Keep exploring to dismiss it, then try again later.' }
        ]},
        { id: 'shop', title: 'Orange Tickets & Shop', items: [
            { id: 'orange-tix', q: 'What are Orange Tickets?', a: 'Orange Tickets are the shop currency in Bitcoin Quest. You earn them from the daily spin, activity, referrals, and the daily 10-minute Timechain TV watch task. Spend them in Nacho\'s Nook (inside Quest Hub) on items such as Double XP, hint tokens, streak freezes, hash boosters, and raffle entries. Your balance is in Settings → Account. Orange Tickets are not money and have no cash value.' },
            { id: 'nook', q: 'What is Nacho\'s Nook?', a: 'Nacho\'s Nook is the shop inside Quest Hub. Open Quest Hub, then the Nook, to spend Orange Tickets. Inventory is the side that holds what you already own.' },
            { id: 'daily-spin', q: 'What is the Daily Spin?', a: 'The daily spin wheel gives one free spin a day for tickets, XP, or a gift. Open it from the home row and take today\'s spin. A gift you land can be opened next. Odds and schedules are listed on the Resets, Timelines & Odds page.' },
            { id: 'raffle', q: 'How does the raffle work?', a: 'The raffle takes Orange Ticket entries bought in the Nook. A winner is drawn on the 1st of the month. More entries improve the odds; this is a game inside the app, not an investment. Official Rules, including odds and how prizes are paid, are at /raffle-rules.html.' }
        ]},
        { id: 'favor', title: 'Satoshi\'s Favor', items: [
            { id: 'what-is-favor', q: 'What is Satoshi\'s Favor?', a: 'Satoshi\'s Favor is the community mining game in Quest Hub. You contribute points, then hash during a round (called an epoch) for a chance to win 21,000 sats, paid to your Lightning address. Satoshi\'s Favor announcements, including Nacho\'s "ends soon" post, have a Start hashing button that opens straight to the hashing screen. It is a way to feel how Bitcoin proof-of-work mining works, with a real shot at a prize. This describes a game in the app, not financial advice.' },
            { id: 'favor-rounds', q: 'How do Favor rounds and difficulty work?', a: 'A Favor round (epoch) ends when 5 blocks are found. Difficulty then adjusts so rounds stay on a steady pace. Open Quest Hub → Favor, or open the miner, to hash during the current round. A hash booster from the Nook gives you more hashes. Your all-time Favor total shows on that panel.' }
        ]},
        { id: 'games', title: 'Games', items: [
            { id: 'lb-sorts', q: 'Can I sort the leaderboards?', a: 'Yes. On the Quests, PvP, and Predictions leaderboards, you can sort by total or by percentage.' },
            { id: 'pvp', q: 'What is PvP Battle?', a: 'PvP lets you challenge another player to a live Bitcoin trivia duel. Both of you answer the same questions at the same time, and the fastest and most accurate player wins. A score bar and round dots show after each question, and the end screen lists both scores with Rematch and Leave. Rematch takes you both back to the lobby. A win pays 50 XP. A draw pays 5 XP. A loss pays 25 XP if you scored. Win badges pay extra. You can earn the Hot Streak and Unstoppable badges from your real win streak. Practice limits reset at midnight Eastern. You can only have one battle going at a time with the same person. If you leave a tied match, your win streak resets. Playing as a guest does not award streaks, badges, or XP. Open the PvP lobby from search, Nacho, or the Join lobby alert.' },
            { id: 'arcade', q: 'What is Proof of Play / Timechain Arcade?', a: 'Proof of Play is Timechain Arcade: 21 Bitcoin games, plus a PvP corner. Open it from the menu or the Proof of Play page. A New badge marks the newest games, including titles such as HODL Cycle, Lightning Pinball, RoboBTC 2140, Fiat Fighters, and Consensus Clash.' },
            { id: 'walk', q: 'What is Proof of Walk?', a: 'Proof of Walk connects Strava so a walk can earn XP. Open Proof of Walk and connect Strava. If the feature is paused, the page says so.' },
            { id: 'raid', q: 'What is Raid Boss?', a: 'The raid boss is a community fight in Quest Hub. You deal damage by earning badges and doing activities. Open Quest Hub → Raid to see the boss, your damage, and the prize.' },
            { id: 'ciphers', q: 'What are locked ciphers and keys?', a: 'A locked cipher opens when you use a key with the same label. You can send up to 3 keys a day to each accepted peer. If a peer opens a cipher with your key, you both win the same prize and you see a reveal of what they won. Open Inventory (the Nook) for keys and ciphers. Smaller sats wins are added to your cipher sats balance, which you can claim from Inventory or Settings.' },
            { id: 'predict', q: 'What is the price prediction game?', a: 'Price prediction is a 24-hour up-or-down game on the Bitcoin price. Open it from the menu or search. It is a game, not financial advice and not a forecast.' }
        ]},
        { id: 'media', title: 'Timechain TV & Beats', items: [
            { id: 'tctv', q: 'What is Timechain TV?', a: 'Timechain TV plays curated Bitcoin videos around the clock across 21 channels. Open Timechain TV and pick a channel. Use Share this channel to copy a link that opens on the channel you were watching. A free sign-up line sits below the player and never covers the video. Tap Watch TV next to the daily spin to start the daily 10-minute watch task. Completing it earns 100 XP and 1 Orange Ticket once per Eastern day. Lifetime Timechain TV watch badges and the pot of sats count hosted Bitcoin Quest Originals only; other videos stay playable but don\'t count toward those. New accounts start earning watch time toward the pot after three days. A live block height sits next to Blocksurf.' },
            { id: 'tctv-pot', q: 'What is the pot of sats on Timechain TV?', a: 'The pot of sats is a Timechain TV reward that fills while people watch hosted Bitcoin Quest Originals. Other videos stay playable but don\'t count toward the pot. The Info tip shows the active sats rate, which can rise as more people watch. Your Share shows your projected sats from the pot, and how many more minutes you need to qualify if you haven\'t yet. New accounts start earning watch time after three days. The pot sits in the upper right on a computer, and you can drag it, resize it by dragging an edge or corner, or minimize it to a small pill. Open Timechain TV to see it when Originals are playing. This is an app reward, not financial advice.' },
            { id: 'beats', q: 'What is Bitcoin Beats?', a: 'Bitcoin Beats is the music corner: listen to Bitcoin-themed tracks, upload your own, use DJ mode, and try Nacho Radio. Open Bitcoin Beats from the menu. On Discover you can filter by BQ Artists, V4V Open Source, and AI, and you can hide AI songs. Tracks show Verified, BQ Artist, V4V, and AI tags, plus an upload date when you sort by Newest. The App Profile tab in the artist view loads for artists who also have an app account. Use the upload tab for tracks and the livestream tab for DJ mode.' },
            { id: 'hot-topics', q: 'What are Hot Topics?', a: 'Hot Topics is the weekly list in the sidebar on the home page. It includes a Citadel Wire panel for more high-signal Bitcoin news, which you can collapse when you want the space. The Signal newsletter is a longer weekly read.' }
        ]},
        { id: 'social', title: 'Chat, DMs, Forum & Factions', items: [
            { id: 'chat', q: 'What is Global Chat?', a: 'Global chat is the live room in the app, with a bridge to the public Telegram group. Open the chat button and stay on the Global tab. Usernames in Global chat, the forum, and GGs are tappable tags that open that player\'s profile. The emoji picker includes the waving hand, and a Recent tab on the left shows your top 5 most-used emojis. Keep it civil, and never share a seed phrase or wallet password there.' },
            { id: 'dms', q: 'How do direct messages work?', a: 'Direct messages are private chats. Open the inbox, or the DMs tab in the chat hub. The DMs tab shows your inbox on the first open. Use the Start DM button to search for a username, and the back button to return to the conversation list. New accounts need a little XP and time before sending, to slow down scammers. Official support will never ask for your seed phrase or password in a DM.' },
            { id: 'forum', q: 'What is PlebTalk?', a: 'PlebTalk is the community forum. Articles are the long-form tab inside it. A new top-level post can show up in Global Chat. Open PlebTalk to read or start a discussion.' },
            { id: 'factions', q: 'What are factions?', a: 'Your faction is Honey Badgers or Cyber Hornets, and the choice is permanent. It shows on the leaderboard and on the Charity screen. Open Settings → Account and pick one once.' },
            { id: 'buddy', q: 'What is Bitcoin Buddy?', a: 'Bitcoin Buddy helps you find someone in the community to connect with. Open Find a Buddy from the chat hub or search.' },
            { id: 'meetup', q: 'What is IRL Sync?', a: 'IRL Sync lists Bitcoin meetups, and Meetup Builder helps you organize one. Open IRL Sync from the menu to find a meetup near you.' }
        ]},
        { id: 'referrals', title: 'Referrals & Tips', items: [
            { id: 'referral', q: 'How do referrals work?', a: 'Share your referral link from the home page or Invite friends. When a friend who signs up with your link reaches 2,140 points (Scholar exam points do not count), you both get 50 Orange Tickets automatically. Late Maxi referrals, meaning a friend who reached Maxi after joining before using your code, show on the Invites card.' },
            { id: 'tips', q: 'How do I tip someone?', a: 'You can tip another user with Lightning sats if they have a Lightning address saved. Open a profile and use Tip. If your wallet is already connected, pick an amount, tap Tip, and confirm once to pay from that wallet. If no wallet is connected, or a payment does not go through, you can still copy the Lightning address or invoice. Tips from Mart, the DJ bar, and beat cards use the right name and payee. That is a tip to a person, not a donation to the site. To receive tips, save your own Lightning address in Settings → Account.' },
            { id: 'donate', q: 'How do I donate to the archive?', a: 'Tap the donate button at the top of the home screen, or open Donate from search. You can send Lightning, on-chain bitcoin, or use the fiat options listed on that page. This supports the project, and is separate from tipping another player.' }
        ]},
        { id: 'troubleshooting', title: 'Troubleshooting', items: [
            { id: 'patch-notes', q: 'Where are Patch Notes and the odds page?', a: 'Patch Notes lists what changed, one week at a time, at /patch-notes.html. Resets, Timelines & Odds lists claim and game schedules, daily spin odds, Favor, gifts, locked ciphers, the raffle, and the BIP Breakthrough schedule, at /resets.html. You can also search for Patch Notes or Resets in the app.' },
            { id: 'notifications', q: 'How do I control notifications?', a: 'Open Settings → Notifications. Push notifications stay off until you turn them on. You can set per-category controls there. Devices that were already registered stay on unless you had turned them off.' },
            { id: 'apps-list', q: 'What mini-apps are in the app?', a: '', appsList: true }
        ]},
        { id: 'safety', title: 'Safety & Scams', items: [
            { id: 'no-advice', q: 'Is Nacho or this app financial advice?', a: 'No. Bitcoin Quest is an education and games app. Nacho explains how Bitcoin works in plain language. Nothing here is financial, legal, or tax advice, and nothing is a promise of profit. Do your own research before you move real bitcoin.' },
            { id: 'why-ads', q: 'Why do I see ads in the app?', a: 'If you confirm you are 18 or older, you may see ads in the app. Premium, Kids, and Classroom accounts stay ad-free, and the Privacy Policy covers ads. Your privacy choices still apply.' },
            { id: 'scams', q: 'How do I stay safe from scams?', a: 'Never share your seed phrase, recovery words, or wallet password with anyone, including people who message you in DMs or chat and claim to be support. Official help will not ask for those, and will not ask you to install remote-control software. Double-check profile tips and Lightning invoices before you pay. If a message rushes you, pause. When in doubt, close the chat and use a channel you looked up yourself. A Friends in Distress warning can open from DMs, and it stays in front of DMs, Global Chat, and the forum. Never send bitcoin to someone who messages you claiming to be in trouble, and official help will not ask you to do that.' }
        ]}
    ];


    var RAW = [
        R({ id: 'home', title: 'Home page', group: 'Core', term: 'home', priority: 40,
            kw: 'home homepage main start back beginning logo',
            desc: 'Home is the front page where the sidebar, search, and main features live.',
            how: 'Tap the Bitcoin logo or use the Home control to get back to the home page.',
            follow: 'Want a brand-new starting point in the One Stop Shop channel?',
            hash: 'app/home', aliases: ['home'], kind: 'home' }),
        R({ id: 'channels', title: 'Education channels', group: 'Learn', term: 'lightning', priority: 30,
            kw: 'channels education sidebar topics lightning network learn read',
            desc: 'The sidebar lists the education channels, including the Lightning Network.',
            how: 'Open the sidebar and tap a channel. The Lightning Network channel covers instant Bitcoin payments.',
            follow: 'Want the brand-new One Stop Shop, or a guided trail?',
            hash: 'app/channels', aliases: ['channels'], kind: 'home', arg: 'layer-2-lightning' }),
        R({ id: 'one-stop-shop', title: 'Brand new? One Stop Shop', group: 'Learn', term: 'beginner', priority: 70,
            kw: 'beginner brand new one stop shop start newbie where do i start new to bitcoin',
            desc: 'One Stop Shop is the brand-new starting channel.',
            how: 'Open the One Stop Shop channel when you are brand new and want one place to start.',
            follow: 'After that, want Nacho\'s Trails for a guided path?',
            hash: 'one-stop-shop', aliases: ['one-stop-shop', 'newbie'], kind: 'go', arg: 'one-stop-shop' }),
        R({ id: 'random', title: 'Random meme', group: 'Learn', term: 'meme', priority: 55,
            kw: 'random meme memes art graphic surprise funny',
            desc: 'Jump to a random channel, meme, art piece, or graphic.',
            how: 'Ask for a random meme and Nacho opens one. Random channel, art, and graphic work the same way.',
            follow: 'Want a random Bitcoin channel instead of a meme?',
            hash: 'app/random', aliases: ['random', 'meme'], kind: 'meme',
            openFns: ['goRandomMeme', 'goRandom', 'goRandomArt', 'goRandomGraphic'] }),
        R({ id: 'trails', title: "Nacho's Trails", group: 'Learn', term: 'trails', priority: 60,
            kw: 'trails trail guided path meadow mountain summit modules learn',
            desc: "Nacho's Trails are guided learning paths: Meadow, Mountain, and Summit.",
            how: 'Open Trails and start a trail. Read the topics, then take the exam at the end.',
            follow: 'Want the shorter Learning Quests slideshows instead?',
            hash: 'trails', aliases: ['trails', 'learn', 'modules'], kind: 'go', arg: 'trails' }),
        R({ id: 'learning-quests', title: 'Learning Quests', group: 'Learn', term: 'learning quest', priority: 60,
            kw: 'learning quest lesson slideshow lessons',
            desc: 'Learning Quests are short lesson slideshows with a quiz at the end.',
            how: 'Open Learning Quests and pick a lesson. Each one is a slideshow plus a quiz.',
            follow: 'Want the longer guided Trails after the lesson?',
            hash: 'learning-quests', aliases: ['learning-quests'], kind: 'go', arg: 'learning-quests' }),
        R({ id: 'first-purchase', title: 'Your First Bitcoin Purchase', group: 'Learn', term: 'buy bitcoin', priority: 65,
            kw: 'buy bitcoin first purchase purchase guide how to buy',
            desc: 'A step-by-step guide for your first Bitcoin purchase.',
            how: 'Open Your First Bitcoin Purchase. It walks through how to buy, region by region. This is education, not financial advice.',
            follow: 'Once you have some, want to see how a Lightning wallet page works in the app?',
            hash: 'first-purchase', aliases: ['first-purchase', 'buy'], kind: 'go', arg: 'first-purchase' }),
        R({ id: 'flashcards', title: 'Flashcards', group: 'Learn', term: 'flashcards', priority: 60,
            kw: 'flashcard flashcards study cards',
            desc: 'Flashcards help you study Bitcoin topics.',
            how: 'Open Settings, then the Scholar page, and start the flashcards.',
            follow: 'Want the Scholar certification after you study?',
            hash: 'app/flashcards', aliases: ['flashcards'], kind: 'settings', arg: 'scholar', questTab: 'flashcards',
            openFns: ['showSettings', 'showSettingsPage'] }),
        R({ id: 'scholar', title: 'Scholar certification', group: 'Learn', term: 'scholar', priority: 60,
            kw: 'scholar certification certificate exam diploma shareable cert',
            desc: 'The Scholar and technical certifications, plus shareable certificates.',
            how: 'Open Settings → Scholar and take the exam. A passing certificate gets a public #cert link.',
            follow: 'Want flashcards to study first?',
            hash: 'app/scholar', aliases: ['scholar', 'cert'], kind: 'settings', arg: 'scholar',
            settingsPages: ['scholar'] }),
        R({ id: 'signal', title: 'The Signal newsletter', group: 'Learn', term: 'newsletter', priority: 60,
            kw: 'signal newsletter weekly',
            desc: 'The Signal is the weekly newsletter of curated Bitcoin reading.',
            how: 'Open Settings → Scholar. The Signal newsletter lives on that page.',
            follow: 'Want this week\'s Hot Topics in the sidebar too?',
            hash: 'app/signal', aliases: ['signal', 'newsletter'], kind: 'settings', arg: 'scholar' }),
        R({ id: 'story', title: "Nacho's Story", group: 'Nacho', term: 'story', priority: 50,
            kw: 'story chapter chapters adventure',
            desc: "Nacho's Story unlocks one new chapter a day.",
            how: "Open Nacho's Story from Nacho and read today's chapter.",
            follow: 'Want to dress Nacho up in the Closet after the chapter?',
            hash: 'app/story', aliases: ['story'], kind: 'story', openFns: ['showNachoStory'] }),
        R({ id: 'nacho-mode', title: 'Nacho Mode', group: 'Nacho', term: 'nacho mode', priority: 80,
            kw: 'nacho mode full screen chat tutor',
            desc: 'Nacho Mode is the full-screen chat with Nacho.',
            how: 'Open Nacho Mode with the button or by pressing N. The little bubble is a smaller version of the same chat.',
            follow: 'Want ELI5 answers in simpler words?',
            hash: 'nacho', aliases: ['nacho', 'nacho-mode'], kind: 'nacho', openFns: ['enterNachoMode'] }),
        R({ id: 'mini-nacho', title: 'Mini Nacho bubble', group: 'Nacho', term: 'ask nacho', priority: 75,
            kw: 'ask nacho mini bubble question tap nacho',
            desc: 'Mini Nacho is the bubble you tap to ask a question without leaving the page.',
            how: 'Tap Nacho, then ask. The same answers show up here and in Nacho Mode.',
            follow: 'Want the bigger Nacho Mode window?',
            hash: 'app/mini-nacho', aliases: ['mini-nacho', 'ask-nacho'], kind: 'mini', openFns: ['showNachoInput'] }),
        R({ id: 'quiz-me', title: 'Quiz Me', group: 'Nacho', term: 'quiz me', priority: 85,
            kw: 'quiz me pop quiz test me nacho quiz',
            desc: 'Quiz Me is Nacho\'s quick Bitcoin quiz.',
            how: 'Say "quiz me" and Nacho starts a short quiz.',
            follow: 'Want the daily quiz in Quest Hub instead?',
            hash: 'app/quiz-me', aliases: ['quiz-me'], kind: 'quiz', openFns: ['nachoQuizMe'] }),
        R({ id: 'closet', title: "Nacho's Closet", group: 'Nacho', term: 'closet', priority: 55,
            kw: 'closet outfit dress clothes wardrobe customize',
            desc: "Nacho's Closet is where you dress Nacho in outfits you unlock.",
            how: 'Open Settings and the Nacho section to change the outfit.',
            follow: 'Want to know how gifts can drop closet items?',
            hash: 'app/closet', aliases: ['closet'], kind: 'closet', openFns: ['openNachoCloset', 'showSettings', 'showSettingsPage'] }),
        R({ id: 'eli5', title: 'ELI5 mode', group: 'Nacho', term: 'eli5', priority: 70,
            kw: 'eli5 explain like im 5 five simple',
            desc: 'ELI5 mode makes Nacho explain like you are five.',
            how: 'In Nacho Mode, open ELI5 and turn it on. Answers stay short and simple.',
            follow: 'Want a normal explanation of the Quest Hub after that?',
            hash: 'app/eli5', aliases: ['eli5'], kind: 'eli5', openFns: ['showEli5Prompt', 'enterNachoMode'] }),
        R({ id: 'quest-hub', title: 'Quest Hub', group: 'Quests', term: 'quest hub', priority: 50,
            kw: 'quest hub quests hub',
            desc: 'Quest Hub holds the daily quiz, trivia, poll, Flex, Favor, raid, charity, community challenge, and the Nook.',
            how: 'Open Quest Hub from the menu. Pick a tab along the top.',
            follow: 'Want the daily quiz tab first?',
            hash: 'quests', aliases: ['quests', 'quest-hub'], kind: 'quest', arg: 'quiz', questTab: 'quests',
            openFns: ['showQuestHub'] }),
        R({ id: 'qh-quiz', title: 'Daily quiz', group: 'Quests', term: 'daily quiz', priority: 80,
            kw: 'daily quiz quest quiz',
            desc: 'The daily quiz is a Quest Hub tab.',
            how: 'Open Quest Hub and choose the Quiz tab. You get one scored run a day.',
            follow: 'Want the Trivia tab next to it?',
            hash: 'app/quiz', aliases: ['daily-quiz', 'qh-quiz'], kind: 'quest', arg: 'quiz', questTab: 'quiz' }),
        R({ id: 'qh-trivia', title: 'Daily trivia', group: 'Quests', term: 'trivia', priority: 80,
            kw: 'trivia daily trivia',
            desc: 'Daily trivia lives in Quest Hub.',
            how: 'Open Quest Hub and choose the Trivia tab.',
            follow: 'Want the Poll tab after trivia?',
            hash: 'app/trivia', aliases: ['trivia', 'qh-trivia'], kind: 'quest', arg: 'trivia', questTab: 'trivia' }),
        R({ id: 'qh-poll', title: 'Daily poll', group: 'Quests', term: 'poll', priority: 80,
            kw: 'poll daily poll vote',
            desc: 'The daily poll is a Quest Hub tab.',
            how: 'Open Quest Hub and choose the Poll tab to cast today\'s vote.',
            follow: 'Want Flex, the healthy-habits tab, next?',
            hash: 'app/poll', aliases: ['poll', 'qh-poll'], kind: 'quest', arg: 'poll', questTab: 'poll' }),
        R({ id: 'qh-flex', title: 'Flex', group: 'Quests', term: 'flex', priority: 75,
            kw: 'flex healthy habits lifestyle',
            desc: 'Flex is the Quest Hub tab of healthy Bitcoiner habits.',
            how: 'Open Quest Hub → Flex. Each habit is a small action worth XP, and the list resets on the daily schedule.',
            follow: 'Want the Community Challenge after Flex?',
            hash: 'app/flex', aliases: ['flex', 'qh-flex'], kind: 'quest', arg: 'flex', questTab: 'flex' }),
        R({ id: 'favor', title: "Satoshi's Favor", group: 'Quests', term: "satoshi's favor", priority: 70,
            kw: "satoshi's favor satoshis favor mining game hash mine epoch round difficulty start hashing",
            desc: "Satoshi's Favor is the community mining game. You contribute points, then hash during a round (an epoch) for a chance at 21,000 sats.",
            how: "Open Quest Hub → Favor, or open the miner. Satoshi's Favor announcements, including Nacho's ends soon post, have a Start hashing button that opens straight to the hashing screen. A round ends when 5 blocks are found, then difficulty adjusts so rounds stay on a steady pace. Wins pay to your Lightning address.",
            follow: 'Want a hash booster from the Nook for more hashes?',
            hash: 'favor', aliases: ['favor', 'sf', 'satoshi-favor'], kind: 'favor', questTab: 'favor',
            openFns: ['openSatoshiFavorMiner', 'showQuestHub', 'openFavorHashingScreen'] }),
        R({ id: 'raid', title: 'Raid Boss', group: 'Quests', term: 'raid', priority: 80,
            kw: 'raid boss battle damage',
            desc: 'The raid boss is a community fight. You deal damage by earning badges and doing activities.',
            how: 'Open Quest Hub → Raid to see the boss, your damage, and the prize.',
            follow: 'Want the leaderboard of raiders next?',
            hash: 'app/raid', aliases: ['raid', 'raid-boss', 'questhub'], kind: 'raid', arg: 'raid', questTab: 'raid',
            openFns: ['openRaidHub', 'showQuestHub'] }),
        R({ id: 'citadel', title: 'Citadel Spark', group: 'Quests', term: 'citadel', priority: 80,
            kw: 'citadel spark waitlist january 3 2027 orange tickets parts gates teaser survey',
            desc: "We're building Citadels. Citadel Spark arrives January 3, 2027. Premium members collect the parts for their Citadel with Orange Tickets earned through real play. Building opens later.",
            how: 'Open the Waitlist or the Citadels tab and sign up if you want a heads-up when the gates open. The teaser plays when you press play, with sound on. The Citadel modal and the More quests row say LAUNCHING JANUARY 3, 2027.',
            follow: 'Want to spend tickets in the Nook today instead?',
            hash: 'app/citadel', aliases: ['citadel', 'citadel-spark', 'waitlist', 'citadels'], kind: 'quest', arg: 'citadel', questTab: 'citadel' }),
        R({ id: 'charity', title: 'Charity', group: 'Quests', term: 'charity', priority: 75,
            kw: 'charity donate xp donation faction',
            desc: 'Charity lets you donate XP. Your faction (Honey Badger or Cyber Hornet) is on the same screen.',
            how: 'Open Quest Hub → Charity, pick an amount of XP, and donate. This is separate from donating to the site.',
            follow: 'Want to choose your faction in Settings first?',
            hash: 'app/charity', aliases: ['charity'], kind: 'quest', arg: 'charity', questTab: 'charity' }),
        R({ id: 'community', title: 'Community Challenge', group: 'Quests', term: 'community challenge', priority: 70,
            kw: 'community challenge weekly goal',
            desc: 'The community challenge is a shared weekly goal in Quest Hub.',
            how: 'Open Quest Hub → Community to see the goal and chip in.',
            follow: 'Want Satoshi\'s Favor, which the challenge can speed up?',
            hash: 'app/community', aliases: ['community', 'community-challenge'], kind: 'quest', arg: 'community', questTab: 'community' }),
        R({ id: 'nook', title: "Nacho's Nook", group: 'Shop & items', term: 'nook', priority: 60,
            kw: 'nook shop buy tickets streak freeze hint double xp',
            desc: "Nacho's Nook is the shop inside Quest Hub. You spend Orange Tickets there.",
            how: 'Open Quest Hub → Nook/Inventory and use the shop side to buy items.',
            follow: 'Want your Inventory, where the items wait to be used?',
            hash: 'app/nook', aliases: ['nook'], kind: 'quest', arg: 'nook', questTab: 'nook' }),
        R({ id: 'inventory', title: 'Inventory', group: 'Shop & items', term: 'inventory', priority: 70,
            kw: 'inventory items bag owned',
            desc: 'Inventory is the Nook tab that holds items you own, including keys and locked ciphers.',
            how: 'Open Quest Hub → Nook/Inventory and switch to Inventory.',
            follow: 'Want to know how a locked cipher opens?',
            hash: 'app/inventory', aliases: ['inventory'], kind: 'inventory', questTab: 'nook',
            openFns: ['openNookInventory', 'showQuestHub'] }),
        R({ id: 'double-xp', title: 'Double XP charge', group: 'Shop & items', term: 'double xp', priority: 70,
            kw: 'double xp 2x multiplier charge',
            desc: 'A Double XP charge starts when you buy it and lasts 60 minutes.',
            how: 'Buying another charge while one is running adds another hour, and it doubles every way you earn XP.',
            follow: 'Want to see your XP and the daily cap on the Sats page?',
            hash: 'app/double-xp', aliases: ['double-xp'], kind: 'quest', arg: 'nook' }),
        R({ id: 'hint-token', title: 'Hint tokens', group: 'Shop & items', term: 'hint token', priority: 70,
            kw: 'hint token hints quiz help',
            desc: 'Hint tokens remove a wrong answer during a quiz.',
            how: 'Buy hint tokens in the Nook, then use one on a quiz question.',
            follow: 'Want the daily quiz, where a hint helps most?',
            hash: 'app/hint-token', aliases: ['hint-token', 'hints'], kind: 'quest', arg: 'nook' }),
        R({ id: 'streak-freeze', title: 'Streak freeze', group: 'Shop & items', term: 'streak freeze', priority: 70,
            kw: 'streak freeze protect streak',
            desc: 'A streak freeze protects your visit streak if you miss a day.',
            how: 'Buy a streak freeze in the Nook. You can see whether one is saved under Settings → Data.',
            follow: 'Want the daily spin, which also helps a streak?',
            hash: 'app/streak-freeze', aliases: ['streak-freeze'], kind: 'quest', arg: 'nook' }),
        R({ id: 'hash-booster', title: 'Hash booster', group: 'Shop & items', term: 'hash booster', priority: 70,
            kw: 'hash booster second rig spam hasher hashes extra hash',
            desc: 'A hash booster costs 10 Orange Tickets in the Nook, up to 10 a day. Activating one gives 100 instant hashes with no cooldown in Satoshi\'s Favor.',
            how: 'A second rig is not cosmetic. One charge unlocks a Hash #2 button with its own separate hash limit for the whole current window, so you can hash about twice as fast. The Spam Hasher lifts the per-minute limit for one whole window.',
            follow: 'Want to open Satoshi\'s Favor now?',
            hash: 'app/hash-booster', aliases: ['hash-booster', 'second-rig'], kind: 'quest', arg: 'nook' }),
        R({ id: 'raffle', title: 'Orange ticket raffle', group: 'Shop & items', term: 'raffle', priority: 65,
            kw: 'raffle entries lottery',
            desc: 'The raffle takes Orange Ticket entries from the Nook. A winner is drawn on the 1st.',
            how: 'Open the Nook and buy raffle entries. More entries, better odds. Official Rules are at /raffle-rules.html.',
            follow: 'Want to know how to earn the Orange Tickets you spend?',
            hash: 'app/raffle', aliases: ['raffle'], kind: 'quest', arg: 'nook' }),
        R({ id: 'gift-bag', title: 'Gift bag', group: 'Shop & items', term: 'gift bag', priority: 75,
            kw: 'gift bag shop keepsake',
            desc: 'The gift bag is a shop keepsake in the Nook. It is not the same as opening a gift from the wheel.',
            how: 'Open the Nook to see the gift bag. Gifts from the wheel open right away, and keys live in Inventory.',
            follow: 'Want to open gifts from the daily spin instead?',
            hash: 'app/gift-bag', aliases: ['gift-bag'], kind: 'quest', arg: 'nook' }),
        R({ id: 'wheel', title: 'Daily spin wheel', group: 'Rewards', term: 'spin', priority: 60,
            kw: 'spin wheel daily spin prize',
            desc: 'The daily spin wheel gives a free spin for tickets, XP, or a gift.',
            how: 'Open the daily spin wheel and take today\'s spin.',
            follow: 'If you land a gift, want to know how to open it?',
            hash: 'app/wheel', aliases: ['wheel', 'spin'], kind: 'spin', openFns: ['showSpinWheel'] }),
        R({ id: 'gifts', title: 'Gifts', group: 'Rewards', term: 'gifts', priority: 70,
            kw: 'gifts gift open present prize wheel',
            desc: 'Gifts come from the spin wheel. You open them for keys, locked ciphers, tickets, XP, or a rare prize.',
            how: 'Spin the wheel, then open the gift on the post-spin screen. You can also open gifts from Settings → Account → Peers.',
            follow: 'Want to know what a Nacho shoutout prize is?',
            hash: 'app/gifts', aliases: ['gifts', 'open gifts', 'open-gifts'], kind: 'gifts',
            openFns: ['openAllPostSpinGifts', 'openGift', 'openSingleGift', 'showSpinWheel'] }),
        R({ id: 'ciphers', title: 'Locked ciphers', group: 'Rewards', term: 'cipher', priority: 90,
            kw: 'cipher ciphers locked cipher decrypt unlock puzzle',
            desc: 'A locked cipher opens when you use a key with the same label. Smaller sats wins are added to your cipher sats balance.',
            how: 'If an accepted peer sent that key, you both get the same prize and they see a reveal of what you won. Claim a cipher sats balance from Inventory or Settings.',
            follow: 'How do I get a key for my cipher?',
            hash: 'app/ciphers', aliases: ['ciphers', 'cipher', 'locked-cipher'], kind: 'cipher',
            openFns: ['openKeysAndCiphers', 'openNookInventory', 'openCipherWithMatch', 'showQuestHub'] }),
        R({ id: 'keys', title: 'Cipher keys', group: 'Rewards', term: 'keys', priority: 100,
            kw: 'key keys cipher key send key peer label',
            desc: 'Keys open locked ciphers with the same label, and you can send up to 3 a day to each accepted peer.',
            how: 'If a peer opens a cipher with your key, you both win the same prize and you see a reveal of what you won.',
            follow: 'Want to add a peer so you have someone to trade keys with?',
            hash: 'app/keys', aliases: ['keys', 'cipher-keys'], kind: 'cipher',
            openFns: ['openNookInventory', 'showPeerPickerForKeys', 'showKeyPickerForPeer'] }),
        R({ id: 'peers', title: 'Peers', group: 'Rewards', term: 'peers', priority: 60,
            kw: 'peers peer request add a peer friend',
            desc: 'Peers are people you connect with so you can send keys and grow a partnership.',
            how: 'Open Settings → Account → Peers. Send a peer request, and accept the ones you want.',
            follow: 'Want to know how partnership levels work?',
            hash: 'app/peers', aliases: ['peers'], kind: 'settings', arg: 'peers', settingsPages: ['peers'],
            openFns: ['showSettings', 'showSettingsPage'] }),
        R({ id: 'partnership', title: 'Partnership levels', group: 'Rewards', term: 'partnership', priority: 65,
            kw: 'partnership levels wumbo channel opening routing',
            desc: 'Partnership levels grow when you open a cipher with a key a peer sent you, from Opening Channel up to Wumbo.',
            how: 'Open Settings → Account → Peers to see the partnership level with each peer.',
            follow: 'Want to send that peer a key?',
            hash: 'app/partnership', aliases: ['partnership'], kind: 'settings', arg: 'peers' }),
        R({ id: 'shoutout', title: 'Nacho shoutout', group: 'Rewards', term: 'shoutout', priority: 80,
            kw: 'shoutout shoutouts rare prize global chat',
            desc: 'A Nacho shoutout is a rare gift prize. Nacho posts it in Global Chat.',
            how: 'Win one by opening gifts from the wheel. If it hits, the shoutout shows up in Global Chat.',
            follow: 'Want to open Global Chat and look?',
            hash: 'app/shoutout', aliases: ['shoutout'], kind: 'chat' }),
        R({ id: 'tickets', title: 'Orange tickets', group: 'Rewards', term: 'orange tickets', priority: 55,
            kw: 'orange tickets ticket balance earn tickets timechain tv watch',
            desc: 'Orange Tickets are the shop currency. You earn them from the daily spin, activity, referrals, and the daily 10-minute Timechain TV watch task.',
            how: 'Your balance is in Settings → Account. Spend tickets in the Nook.',
            follow: 'Want the referral rule for earning 50 tickets?',
            hash: 'app/tickets', aliases: ['tickets', 'orange-tickets'], kind: 'settings', arg: 'account' }),
        R({ id: 'xp', title: 'XP and points', group: 'Rewards', term: 'overflow', priority: 50,
            kw: 'xp points experience overflow daily cap earn points guest',
            desc: 'XP (points) is how you rank up. Full XP through 500 a day, half through 900, then a quarter until the 1,000 daily cap, and each tier rounds down.',
            how: 'Earn points by reading, quests, chat, and badges. Playing as a guest does not award XP, badges, Orange Tickets, streaks, or claimable sats.',
            follow: 'Want a Double XP charge from the Nook?',
            hash: 'app/xp', aliases: ['xp', 'points'], kind: 'settings', arg: 'sats' }),
        R({ id: 'badges', title: 'Badges', group: 'Rewards', term: 'badges', priority: 55,
            kw: 'badges badge achievements',
            desc: 'Badges mark things you have done, from chat to quests to hidden goals.',
            how: 'Open the leaderboard to see badge progress, and the Nacho section of Settings for what you have equipped.',
            follow: 'Want the leaderboard standings too?',
            hash: 'app/badges', aliases: ['badges'], kind: 'lb', openFns: ['toggleLeaderboard'] }),
        R({ id: 'referral', title: 'Invite friends', group: 'Rewards', term: 'referral', priority: 78,
            kw: 'referral refer a friend invite friends invite referral link maxi share link late maxi invites card',
            desc: "Share your referral link from the home page. When a friend you refer reaches 2,140 points (Scholar exam points don't count), you both get 50 orange tickets.",
            how: "Open Invite friends, then copy or share your referral link so your friend can sign up with it and reach 2,140 points. Late Maxi referrals show on the Invites card when a friend reached Maxi after joining before using your code.",
            follow: 'Want to check your Orange Ticket balance?',
            hash: 'app/referral', aliases: ['referral', 'refer', 'invite', 'invite-friends'], kind: 'invite',
            openFns: ['openInviteFriends'] }),
        R({ id: 'sats', title: 'Claim sats', group: 'Rewards', term: 'faucet', priority: 70,
            kw: 'faucet claim sats withdraw payout sats 18+ age check quick age check under 18',
            desc: 'The claim page pays earned sats when you are eligible. You need a confirmed I\'m 18 or older answer, and other checks stay unpublished so rewards stay fair for real learners.',
            how: 'Open Settings → Sats and claim when you are eligible. If you have not confirmed your age, you will see the Quick age check first.',
            follow: 'Want to open Settings → Sats?',
            hash: 'sats', aliases: ['sats', 'wallet', 'faucet'], kind: 'settings', arg: 'sats', settingsPages: ['sats'],
            openFns: ['openClaimLearn', 'showSettings', 'showSettingsPage', 'openClaimChat', 'openClaimTv'] }),
        R({ id: 'age-check', title: 'Quick age check', group: 'Account', term: 'age check', priority: 74,
            kw: 'quick age check 18+ age check under 18 confirm you are 18 earn sats',
            desc: 'New and returning players get a Quick age check. Tap I\'m 18 or older and the answer is saved, so you will not be asked again.',
            how: 'Earning sats requires confirming you are 18 or older. If you skip it with Not now, it can come back on a later visit.',
            follow: 'Want to claim sats after you confirm?',
            hash: 'app/age-check', aliases: ['age-check', 'quick-age-check', '18+'], kind: 'settings', arg: 'sats', settingsPages: ['sats'],
            openFns: ['showSettings', 'showSettingsPage'] }),
        R({ id: 'busy-rewards', title: 'Busy right now', group: 'Rewards', term: 'busy right now', priority: 68,
            kw: 'busy right now rewards are busy try again later keep exploring',
            desc: 'If rewards are busy, a Busy right now card appears and says rewards are busy, please try again later.',
            how: 'You can still play and learn in the meantime. Tap Keep exploring to dismiss it, then try again later.',
            follow: 'Want the claim sats page?',
            hash: 'app/busy-rewards', aliases: ['busy-rewards', 'busy-right-now'], kind: 'settings', arg: 'sats', settingsPages: ['sats'],
            openFns: ['showSettings', 'showSettingsPage'] }),
        R({ id: 'ln-address', title: 'Lightning address', group: 'Rewards', term: 'lightning address', priority: 75,
            kw: 'lightning address tips receive',
            desc: 'Your Lightning address is where tips are sent.',
            how: 'Open Settings → Account and save a Lightning address that looks like an email (name@wallet).',
            follow: 'Want to open Settings → Account?',
            hash: 'app/lightning-address', aliases: ['lightning-address', 'ln-address'], kind: 'settings', arg: 'account',
            settingsPages: ['account', 'profile'] }),
        R({ id: 'predictions', title: 'Price prediction', group: 'Games', term: 'prediction', priority: 80,
            kw: 'prediction predictions price prediction up down 24h forecast',
            desc: 'Price prediction is a 24-hour game: you guess whether Bitcoin goes up or down.',
            how: 'Open Price Prediction, pick up or down, and check back in 24 hours. It is a game, not financial advice.',
            follow: 'Want the Bitcoin dashboard if you want mempool and fees instead of a guess?',
            hash: 'app/predictions', aliases: ['price-prediction', 'predict'], kind: 'predict',
            openFns: ['showPricePrediction'] }),
        R({ id: 'pvp', title: 'PvP trivia battles', group: 'Games', term: 'pvp', priority: 70,
            kw: 'pvp battle trivia duel versus lobby rematch hot streak unstoppable practice',
            desc: 'PvP is a live Bitcoin trivia duel. The fastest and most accurate player wins, and the end screen offers Rematch and Leave.',
            how: 'A win pays 50 XP, a draw pays 5 XP, and a loss pays 25 XP if you scored. Practice limits reset at midnight Eastern, and guests do not get XP, badges, or streaks.',
            follow: 'Want the Proof of Play arcade as well?',
            hash: 'pvp', aliases: ['pvp', 'pvp-lobby'], kind: 'pvp', openFns: ['enterPVPMode'] }),
        R({ id: 'proof-of-play', title: 'Proof of Play arcade', group: 'Games', term: 'arcade', priority: 70,
            kw: 'arcade proof of play games play timechain arcade',
            desc: 'Proof of Play is Timechain Arcade: 21 Bitcoin games, plus a PvP corner.',
            how: 'Open the arcade from the menu or the Proof of Play page. A New badge marks the newest games.',
            follow: 'Want a PvP trivia battle instead of the arcade?',
            hash: 'proof-of-play', aliases: ['proof-of-play', 'proof-of-play-pvp', 'arcade'], kind: 'pop',
            openFns: ['enterProofOfPlay'] }),
        R({ id: 'proof-of-walk', title: 'Proof of Walk', group: 'Games', term: 'proof of walk', priority: 70,
            kw: 'proof of walk strava walking steps',
            desc: 'Proof of Walk connects Strava so a walk can earn XP. The support page is separate.',
            how: 'Open Proof of Walk and connect Strava. If the feature is paused, the page says so.',
            follow: 'Want Flex, the in-app healthy habits, while you wait?',
            hash: 'app/proof-of-walk', aliases: ['proof-of-walk', 'walk'], kind: 'pow',
            openFns: ['renderProofOfWalk', 'showProofOfWalk'] }),
        R({ id: 'pow-support', title: 'Proof of Walk support', group: 'Games', term: 'pow support', priority: 40, aux: true,
            kw: 'pow support proof of walk support',
            desc: 'The Proof of Walk support page explains the Strava connection.',
            how: 'Open the support page from its link. The walk feature itself is Proof of Walk.',
            follow: 'Want the Proof of Walk feature page?',
            hash: 'pow-support', aliases: ['pow-support'], kind: 'powsupport', openFns: ['renderPOWSupport'] }),
        R({ id: 'leaderboard', title: 'Leaderboard', group: 'Games', term: 'leaderboard', priority: 60,
            kw: 'leaderboard ranking all-time weekly monthly sort total percentage',
            desc: 'The leaderboard ranks players all-time, weekly, and monthly.',
            how: 'Open the leaderboard and switch the period tab. On the Quests, PvP, and Predictions leaderboards, you can sort by total or by percentage.',
            follow: 'Want to see badges next to the ranks?',
            hash: 'app/leaderboard', aliases: ['leaderboard'], kind: 'lb', openFns: ['toggleLeaderboard', 'showLeaderboardAuto'] }),
        R({ id: 'global-chat', title: 'Global chat', group: 'Community', term: 'chat', priority: 70,
            kw: 'global chat chatroom live chat telegram username tags profile emoji',
            desc: 'Global chat is the live room, with a Telegram bridge.',
            how: 'Open the chat button and stay on the Global tab. Usernames in Global chat, the forum, and GGs are tappable tags that open that player\'s profile.',
            follow: 'Want direct messages instead of the public room?',
            hash: 'chat', aliases: ['chat', 'global-chat'], kind: 'chat', openFns: ['renderChatHub', 'toggleChatOverlay', 'openGlobalChatForCipher'] }),
        R({ id: 'say-hi', title: 'Say hi to the community', group: 'Community', term: 'say hi', priority: 82,
            kw: 'say hi say hello community hello daily hello wave sayhi',
            desc: 'Say hi in Global Chat once a day for 50 XP and 1 Orange Ticket.',
            how: 'On the home page, tap Say hi next to the daily spin. Global Chat opens. Send a message and the reward lands once per day.',
            follow: 'Want the daily spin, on the same home row?',
            hash: 'app/say-hi', aliases: ['say-hi', 'sayhi'], kind: 'sayhi',
            openFns: ['openSayHi'] }),
        R({ id: 'dms', title: 'Direct messages', group: 'Community', term: 'messages', priority: 65,
            kw: 'messages dms dm inbox direct message start dm username search',
            desc: 'Direct messages are private chats.',
            how: 'Open the inbox, or the DMs tab in the chat hub. The DMs tab shows your inbox on the first open. Use the Start DM button to search for a username, and the back button to return to the conversation list. New accounts need a little XP and time before sending, to slow down scammers.',
            follow: 'Want to find a Bitcoin buddy to message?',
            hash: 'dms', aliases: ['dms', 'messages', 'inbox'], kind: 'dms', openFns: ['showInbox', 'openDM', 'renderChatHub', 'showStartDM'] }),
        R({ id: 'buddy', title: 'Bitcoin Buddy', group: 'Community', term: 'buddy', priority: 60,
            kw: 'buddy bitcoin buddy finder mentor',
            desc: 'Bitcoin Buddy pairs a learner with a teacher.',
            how: 'Open Global Chat, tap Find a Buddy, pick Learn or Teach and an experience level, and a match opens a direct message with an icebreaker.',
            follow: 'Want IRL meetups if you would rather meet in person?',
            hash: 'app/buddy', aliases: ['buddy'], kind: 'buddy', openFns: ['showBuddyFinder'] }),
        R({ id: 'forum', title: 'PlebTalk forum', group: 'Community', term: 'forum', priority: 55,
            kw: 'forum plebtalk articles discuss',
            desc: 'PlebTalk is the forum. Articles are the long-form tab inside it. Nacho posts a new discussion in Global Chat.',
            how: 'Open PlebTalk to read or start a discussion. A new top-level post can show up in Global Chat.',
            follow: 'Want Global Chat if you want something live instead?',
            hash: 'forum', aliases: ['forum', 'plebtalk'], kind: 'go', arg: 'forum' }),
        R({ id: 'marketplace', title: 'LightningMart marketplace', group: 'Community', term: 'marketplace', priority: 60,
            kw: 'marketplace market lightningmart buy sell',
            desc: 'LightningMart is the marketplace for buying and selling with sats. Nacho posts a new listing in Global Chat.',
            how: 'Open the marketplace to browse listings or post one. A new public listing can show up in Global Chat.',
            follow: 'Want to add a Lightning address so people can pay you?',
            hash: 'marketplace', aliases: ['marketplace'], kind: 'go', arg: 'marketplace' }),
        R({ id: 'irl', title: 'IRL Sync meetups', group: 'Community', term: 'meetup', priority: 50,
            kw: 'meetup irl sync meetups meetup in a box events',
            desc: 'IRL Sync lists Bitcoin meetups, and Meetup-in-a-Box has ready-made agendas.',
            how: 'Open IRL Sync to find a meetup or host one.',
            follow: 'Want the Meetup Builder to plan the details?',
            hash: 'irl-sync', aliases: ['irl-sync', 'meet', 'irl'], kind: 'go', arg: 'irl-sync' }),
        R({ id: 'meetup-builder', title: 'Meetup Builder', group: 'Community', term: 'meetup builder', priority: 75,
            kw: 'meetup builder plan venue',
            desc: 'Meetup Builder helps you plan, share, and discover Bitcoin meetups.',
            how: 'Open Meetup Builder, add the details, and share the plan.',
            follow: 'Want IRL Sync to see meetups other people posted?',
            hash: 'meetup-builder', aliases: ['meetup-builder'], kind: 'go', arg: 'meetup-builder' }),
        R({ id: 'sats-vs-bits', title: 'Sats vs Bits', group: 'Community', term: 'sats vs bits', priority: 70,
            kw: 'sats vs bits denomination vote bits',
            desc: 'Sats vs Bits is the live vote on what to call the small unit.',
            how: 'Open the chat hub and vote sats or bits.',
            follow: 'Want Global Chat after you vote?',
            hash: 'app/sats-vs-bits', aliases: ['sats-vs-bits'], kind: 'chat' }),
        R({ id: 'tips', title: 'Lightning tips', group: 'Community', term: 'tip', priority: 70,
            kw: 'tip tips zap send sats to a user one-tap wallet connected invoice',
            desc: 'You can tip another user with Lightning sats if they have an address.',
            how: 'Open a profile and use Tip. If your wallet is already connected, pick an amount, tap Tip, and confirm once to pay from that wallet. If no wallet is connected, or a payment does not go through, you can still copy the Lightning address or invoice. Tips from Mart, the DJ bar, and beat cards use the right name and payee. This is a tip to a person, not a donation to the site.',
            follow: 'Want to save your own Lightning address so people can tip you back?',
            hash: 'app/tips', aliases: ['tips', 'tip'], kind: 'tip', openFns: ['showTipOverlay'] }),
        R({ id: 'lightning-wallet', title: 'Lightning wallet page', group: 'Community', term: 'wallet', priority: 55,
            kw: 'lightning wallet connect wallet webln nwc',
            desc: 'The Lightning wallet page is where you connect a wallet for tips and payments.',
            how: 'Open the Lightning page and connect with a Lightning address, WebLN, or NWC.',
            follow: 'Want to save just an address in Settings instead?',
            hash: 'lightning', aliases: ['lightning', 'lightning-wallet'], kind: 'go', arg: 'lightning' }),
        R({ id: 'tctv-watch', title: 'Watch 10 minutes of Timechain TV', group: 'Rewards', term: 'watch 10', priority: 72,
            kw: 'watch 10 minutes daily challenge timechain tv reward xp orange tickets watch tv youtube originals',
            desc: 'The daily 10-minute Timechain TV watch task awards 100 XP and 1 Orange Ticket once per Eastern day. YouTube videos and Bitcoin Quest Originals both count.',
            how: 'Tap Watch TV next to the daily spin. It opens Timechain TV and starts playback, then the button shows minutes watched and Done.',
            follow: 'Want the pot of sats on Timechain TV?',
            hash: 'app/tctv-watch', aliases: ['tctv-watch'], kind: 'tctvwatch',
            openFns: ['startTctvDailyWatch', 'go'] }),
        R({ id: 'tv', title: 'Timechain TV', group: 'Media', term: 'tv', priority: 60,
            kw: 'tv timechain television watch video 21 channels share signup block height blocksurf',
            desc: 'Timechain TV plays curated Bitcoin videos around the clock across 21 channels.',
            how: 'Open Timechain TV and pick a channel, use Share this channel to copy a link to what you were watching, and a free sign-up line sits below the player without covering the video. A live block height sits next to Blocksurf. The 10-minute watch task counts YouTube videos and Bitcoin Quest Originals.',
            follow: 'Want the pot of sats on Timechain TV?',
            hash: 'timechain-tv', aliases: ['timechain-tv', 'tv'], kind: 'tv', openFns: ['showTCTV', 'go'] }),
        R({ id: 'tctv-pot', title: 'Pot of sats', group: 'Rewards', term: 'pot of sats', priority: 71,
            kw: 'pot of sats sats pot your share timechain tv originals watch time three days',
            desc: 'The pot of sats fills while people watch hosted Bitcoin Quest Originals on Timechain TV. Other videos stay playable but do not count toward the pot.',
            how: 'The Info tip shows the active sats rate, and Your Share shows your projected sats and how many more minutes you need to qualify. New accounts start earning watch time after three days.',
            follow: 'Want the daily 10-minute Timechain TV watch task?',
            hash: 'timechain-tv', aliases: ['tctv-pot', 'sats-pot', 'pot-of-sats'], kind: 'tv', openFns: ['showTCTV', 'go'] }),
        R({ id: 'beats', title: 'Bitcoin Beats', group: 'Media', term: 'music', priority: 55,
            kw: 'music beats dj songs radio listen upload filter v4v ai tags newest',
            desc: 'Bitcoin Beats is the music corner: listen, upload, DJ mode, and Nacho Radio.',
            how: 'Open Bitcoin Beats. On Discover you can filter by BQ Artists, V4V Open Source, and AI, and you can hide AI songs. Tracks show Verified, BQ Artist, V4V, and AI tags, plus an upload date when you sort by Newest. Use the upload tab for tracks and the livestream tab for DJ mode.',
            follow: 'Want Timechain TV if you want video instead?',
            hash: 'bitcoin-beats', aliases: ['bitcoin-beats', 'beats'], kind: 'go', arg: 'bitcoin-beats',
            openFns: ['go', 'beatsTab'] }),
        R({ id: 'hot-topics', title: 'Hot Topics', group: 'Media', term: 'hot topics', priority: 80,
            kw: 'hot topics weekly sidebar citadel wire news',
            desc: 'Hot Topics is the weekly list in the sidebar, including a Citadel Wire panel for more high-signal news.',
            how: 'Go home and scroll the sidebar to the Hot Topics section. You can collapse the Citadel Wire panel when you want the space.',
            follow: 'Want The Signal newsletter for a longer weekly read?',
            hash: 'app/hot-topics', aliases: ['hot-topics', 'hottopics'], kind: 'hot' }),
        R({ id: 'dashboard', title: 'Bitcoin dashboard', group: 'Media', term: 'mempool', priority: 60,
            kw: 'mempool dashboard network fees hashrate indicators',
            desc: 'The dashboard shows mempool, fees, hashrate, and other network stats.',
            how: 'Open the Bitcoin dashboard from the menu or the network link.',
            follow: 'Want price prediction if you want a 24-hour up-or-down game?',
            hash: 'dashboard', aliases: ['dashboard', 'bitcoin-dashboard', 'metrics', 'network'], kind: 'dash',
            openFns: ['toggleDashboard', 'go'] }),
        R({ id: 'notifications', title: 'Notifications', group: 'Account', term: 'notifications', priority: 70,
            kw: 'notifications notification bell alerts',
            desc: 'The bell opens your notifications.',
            how: 'Tap the bell icon to open the notifications panel.',
            follow: 'Want Settings if you are looking for account controls instead?',
            hash: 'app/notifications', aliases: ['notifications'], kind: 'notif', openFns: ['showNotifications'] }),
        R({ id: 'settings', title: 'Settings', group: 'Account', term: 'settings', priority: 40,
            kw: 'settings account preferences security',
            desc: 'Settings has Account, Scholar, Sats, Prefs, Security, and Data.',
            how: 'Open Settings and pick a page along the top.',
            follow: 'Want the Security page for 2FA?',
            hash: 'app/settings', aliases: ['settings'], kind: 'settings', arg: '',
            openFns: ['showSettings', 'showSettingsPage'] }),
        R({ id: 'faction', title: 'Faction', group: 'Account', term: 'faction', priority: 70,
            kw: 'faction honey badger cyber hornet badger hornet team',
            desc: 'Your faction is Honey Badgers or Cyber Hornets, and the choice is permanent. It shows on the leaderboard and on charity.',
            how: 'Open Settings, then Account, and pick Honey Badgers or Cyber Hornets once.',
            follow: 'Want the charity tab, where the faction pools XP?',
            hash: 'app/faction', aliases: ['faction'], kind: 'settings', arg: 'account' }),
        R({ id: 'security', title: 'Security and 2FA', group: 'Account', term: '2fa', priority: 80,
            kw: '2fa two-factor two factor password authenticator block delete account',
            desc: 'The Security page has 2FA, your password, and blocking. Account deletion and linked sign-ins are on the Account tab.',
            how: 'Open Settings → Security and turn on 2FA with an authenticator app or the phone option. Open Settings → Account to delete the account or change an email sign-in.',
            follow: 'Want Preferences if you meant theme or dark mode?',
            hash: 'app/security', aliases: ['security', '2fa'], kind: 'settings', arg: 'security', settingsPages: ['security'] }),
        R({ id: 'delete-account', title: 'Delete account', group: 'Account', term: 'delete account', priority: 85,
            kw: 'delete account remove close deactivate erase',
            desc: 'Delete account is on the Account tab. You confirm your username, and any sats balance is forfeited. There is no waiting period.',
            how: 'Open Settings → Account and choose Delete account.',
            follow: 'Want Security if you meant 2FA instead?',
            hash: 'app/delete-account', aliases: ['delete-account'], kind: 'settings', arg: 'account', settingsPages: ['account'] }),
        R({ id: 'change-email', title: 'Change email', group: 'Account', term: 'change email', priority: 75,
            kw: 'change email update address add email',
            desc: 'Email sign-ins can change the address from the Account tab. Linked Google, X, GitHub, and Facebook emails stay with that sign-in.',
            how: 'Open Settings → Account and choose Change email or Add email.',
            follow: 'Want Sign-in methods on the Account tab to link another provider?',
            hash: 'app/change-email', aliases: ['change-email'], kind: 'settings', arg: 'account', settingsPages: ['account'] }),
        R({ id: 'prefs', title: 'Preferences', group: 'Account', term: 'dark mode', priority: 60,
            kw: 'dark mode theme oled font language ticker preferences prefs experience mode',
            desc: 'Preferences cover theme, dark mode, OLED, font size, language, the price ticker, Nacho, and experience mode.',
            how: 'Open Settings → Prefs and switch the theme to dark mode or light mode.',
            follow: 'Want keyboard shortcuts for the keys that do the same thing?',
            hash: 'app/prefs', aliases: ['prefs', 'preferences', 'dark-mode'], kind: 'settings', arg: 'prefs', settingsPages: ['prefs'] }),
        R({ id: 'export', title: 'Export my data', group: 'Account', term: 'export', priority: 70,
            kw: 'export download my data backup',
            desc: 'Export downloads a copy of your data.',
            how: 'Open Settings → Data and use Export.',
            follow: 'Want the Security page if you meant deleting the account?',
            hash: 'app/export', aliases: ['export'], kind: 'settings', arg: 'data', settingsPages: ['data'] }),
        R({ id: 'signin', title: 'Sign in', group: 'Account', term: 'sign in', priority: 55,
            kw: 'sign in login log in register account nostr email lightning username',
            desc: 'Sign in with email, a social sign-in, Lightning, or Nostr so progress syncs.',
            how: 'Open Sign in from the home page or Settings. If you sign up with an email link and do not have a name yet, you will be asked to pick a username.',
            follow: 'Want Settings after you are in?',
            hash: 'app/signin', aliases: ['signin', 'login'], kind: 'signin', openFns: ['showUsernamePrompt'] }),
        R({ id: 'donate', title: 'Donate to the archive', group: 'Account', term: 'donate', priority: 50,
            kw: 'donate donation support the archive contribute',
            desc: 'Donate sends sats to the archive itself.',
            how: 'Open the donate window and pick a method. Donating XP to charity is a different screen in Quest Hub.',
            follow: 'Want the charity tab if you meant donating XP?',
            hash: 'app/donate', aliases: ['donate'], kind: 'donate', openFns: ['showDonateModal'] }),
        R({ id: 'onboarding-intro', title: 'Welcome tour', group: 'Help', term: 'welcome tour', priority: 40,
            kw: 'welcome tour onboarding intro replay tour questions recommended way to play',
            desc: 'The welcome tour is a short summary of what you can do here.',
            how: 'It shows once, and you can replay it from Settings or Help. New players, including guests, answer a few questions first and get a recommended way to play.',
            follow: 'Want the FAQ instead?',
            hash: 'app/welcome-tour', aliases: ['welcome-tour', 'onboarding-intro'], kind: 'onboarding',
            openFns: ['showOnboardingIntro'] }),
        R({ id: 'patch-notes', title: 'Patch Notes', group: 'Help', term: 'patch notes', priority: 68,
            kw: 'patch notes changelog whats new what changed updates',
            desc: 'Patch Notes lists what changed in the app, one week at a time.',
            how: 'Open Patch Notes from search or at /patch-notes.html. Newest week first.',
            follow: 'Want Resets, Timelines & Odds for schedules and prize odds?',
            hash: 'app/patch-notes', aliases: ['patch-notes', 'patchnotes', 'changelog'], kind: 'page', arg: '/patch-notes.html', openFns: ['openHelpPage'] }),
        R({ id: 'resets', title: 'Resets, Timelines & Odds', group: 'Help', term: 'resets', priority: 68,
            kw: 'resets timelines odds schedule spin favor raffle payout when',
            desc: 'Resets, Timelines & Odds lists claim and game schedules, daily spin odds, Favor, gifts, locked ciphers, the raffle, and the BIP Breakthrough schedule.',
            how: 'Open it from the home link, search, or at /resets.html.',
            follow: 'Want Patch Notes for what changed this week?',
            hash: 'app/resets', aliases: ['resets', 'timelines', 'odds'], kind: 'page', arg: '/resets.html', openFns: ['openHelpPage'] }),
        R({ id: 'faq', title: 'FAQ and guide', group: 'Help', term: 'faq', priority: 70,
            kw: 'faq guide help questions frequently asked',
            desc: 'The FAQ and the guide answer common questions about the app.',
            how: 'Open the FAQ for short answers, or the guide for the walkthrough.',
            follow: 'Want me to open a specific feature instead?',
            hash: 'faq', aliases: ['faq', 'guide'], kind: 'faq', openFns: ['showFAQ', 'showGuide'] }),
        R({ id: 'shortcuts', title: 'Keyboard shortcuts', group: 'Help', term: 'shortcuts', priority: 20,
            kw: 'keyboard shortcuts shortcut hotkey hotkeys',
            desc: 'Keyboard shortcuts: press ? for the full list. H is home, N is Nacho Mode.',
            how: 'Open the shortcut help, or press ? on your keyboard.',
            follow: 'Want cipher keys? Those are a different "keys," in Inventory.',
            hash: 'app/shortcuts', aliases: ['shortcuts', 'keyboard'], kind: 'keyshelp',
            openFns: ['showKeyboardHelp'] }),
        R({ id: 'exploration-map', title: 'Exploration Map', group: 'Help', term: 'exploration map', priority: 55,
            kw: 'exploration map visited topics progress coverage grid',
            desc: 'The Exploration Map shows which topics you have visited.',
            how: 'Go home and open the Exploration Map to see your coverage.',
            follow: 'Want the home page?',
            hash: 'app/exploration-map', aliases: ['exploration-map'], kind: 'home',
            openFns: ['goHome'] }),
        R({ id: 'online-status', title: 'Online Status', group: 'Account', term: 'online status', priority: 65,
            kw: 'online status presence invisible offline green dot activity',
            desc: 'Online Status lets you show or hide whether you are online to other people.',
            how: 'Open Settings → Prefs and change your online status.',
            follow: 'Want the rest of Preferences?',
            hash: 'app/online-status', aliases: ['online-status'], kind: 'settings', arg: 'prefs',
            settingsPages: ['prefs'], openFns: ['showSettings', 'showSettingsPage'] }),
        R({ id: 'profile-picture', title: 'Profile Picture', group: 'Account', term: 'profile picture', priority: 75,
            kw: 'profile picture photo avatar image upload pfp selfie portrait',
            desc: 'Your profile picture is the photo other people see on your account.',
            how: 'Open Settings → Account and upload or change your profile picture.',
            follow: 'Want the rest of your account settings?',
            hash: 'app/profile-picture', aliases: ['profile-picture'], kind: 'settings', arg: 'account',
            settingsPages: ['account', 'profile'], openFns: ['showSettings', 'showSettingsPage'] }),
        R({ id: 'audio', title: 'Sound effects', group: 'Help', term: 'audio', priority: 30, aux: true,
            kw: 'audio sound mute volume',
            desc: 'Sound effects can be turned on or off, and the volume slider sets how loud they are.',
            how: 'The sound toggle flips sound and remembers the choice. The M key opens a random meme, and it does not control sound.',
            follow: 'Want Preferences for the rest of the display options?',
            hash: 'app/audio', aliases: ['audio'], kind: 'audio', openFns: ['toggleAudio'] })
    ];

    var FEATURES = RAW.map(function (f) {
        f.keywords = (f.kw || '').split(/\s+/).filter(Boolean);
        f.aliases = f.aliases || [];
        f.open = makeOpen(f);
        f.openFns = f.openFns || [];
        f.hash = f.hash || ('app/' + f.id);
        f.priority = f.priority || 10;
        return f;
    });

    var BY_ID = {};
    FEATURES.forEach(function (f) { BY_ID[f.id] = f; });

    function answerText(f) {
        return f.desc + ' ' + f.how + (f.follow ? ' ' + f.follow : '');
    }

    function pack(id) {
        var f = BY_ID[id];
        if (!f) return null;
        return {
            featureId: f.id,
            id: f.id,
            title: f.title,
            answer: answerText(f),
            followUp: f.follow,
            siteAction: "window.bqOpenFeature('" + f.id + "')",
            siteLabel: 'Open it',
            isSiteNav: true,
            hash: f.hash
        };
    }

    var TYPOS = {
        ciper: 'cipher', cypher: 'cipher', ciphur: 'cipher',
        prediciton: 'prediction', predicition: 'prediction', predition: 'prediction', forcast: 'forecast',
        referal: 'referral', refferal: 'referral', referrral: 'referral',
        qest: 'quest', questt: 'quest',
        leaderbord: 'leaderboard', leadeboard: 'leaderboard', leaderbaord: 'leaderboard',
        notifcations: 'notifications', notificaton: 'notification', notifcation: 'notification',
        setings: 'settings', settigns: 'settings',
        inventroy: 'inventory', invetory: 'inventory', inventry: 'inventory',
        lightening: 'lightning', lightining: 'lightning', ligtning: 'lightning',
        fuacet: 'faucet', facuet: 'faucet',
        triva: 'trivia', trivai: 'trivia',
        schollar: 'scholar', schoar: 'scholar',
        keybord: 'keyboard', keybaord: 'keyboard',
        shorcut: 'shortcut', shortuct: 'shortcut',
        donaton: 'donation',
        mesage: 'message', messge: 'message',
        foram: 'forum',
        marketpalce: 'marketplace', marketplce: 'marketplace',
        dashbord: 'dashboard',
        tiket: 'ticket', tikcet: 'ticket',
        raffel: 'raffle',
        citidel: 'citadel', citadell: 'citadel', waitlst: 'waitlist',
        satosi: 'satoshi', satoshis: 'satoshi',
        favour: 'favor',
        whell: 'wheel',
        freind: 'friend', frend: 'friend',
        partneship: 'partnership',
        badeg: 'badge',
        shoutuot: 'shoutout',
        memepool: 'mempool', memepol: 'mempool',
        begginer: 'beginner', beginer: 'beginner',
        crytpo: 'crypto'
    };

    function fixTypos(s) {
        return String(s || '').split(/\s+/).map(function (w) {
            var bare = w.replace(/[^a-z0-9']/gi, '');
            var low = bare.toLowerCase();
            if (TYPOS[low]) return w.replace(bare, TYPOS[low]);
            return w;
        }).join(' ');
    }

    var STOP = { how: 1, do: 1, does: 1, i: 1, me: 1, my: 1, the: 1, a: 1, an: 1, to: 1, of: 1, is: 1, are: 1, was: 1, where: 1, what: 1, can: 1, for: 1, in: 1, on: 1, it: 1, this: 1, please: 1, want: 1, with: 1, you: 1, your: 1, and: 1, or: 1, from: 1, about: 1, should: 1, would: 1, could: 1, there: 1, that: 1, have: 1, get: 1, open: 1 };

    function stem(w) {
        if (w.length > 4 && w.slice(-3) === 'ies') return w.slice(0, -3) + 'y';
        if (w.length > 3 && w.slice(-1) === 's' && w.slice(-2) !== 'ss') return w.slice(0, -1);
        return w;
    }
    function norm(s) {
        return fixTypos(String(s || '').toLowerCase()).replace(/['’]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
    }
    function tokens(s) {
        return norm(s).split(' ').filter(Boolean).map(stem).filter(function (w) { return !STOP[w] && w.length > 1; });
    }
    function lev(a, b) {
        if (a === b) return 0;
        if (!a.length) return b.length;
        if (!b.length) return a.length;
        var prev = [];
        var cur = [];
        var i, j;
        for (j = 0; j <= b.length; j++) prev[j] = j;
        for (i = 1; i <= a.length; i++) {
            cur[0] = i;
            for (j = 1; j <= b.length; j++) {
                var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
            }
            var tmp = prev; prev = cur; cur = tmp;
        }
        return prev[b.length];
    }
    function tokenSim(q, t) {
        if (q === t) return 1;
        if (q.length >= 4 && t.length >= 4 && (t.indexOf(q) === 0 || q.indexOf(t) === 0)) return 0.82;
        if (q.length >= 5 && t.length >= 5) {
            var d = lev(q, t);
            var max = q.length >= 8 ? 2 : 1;
            if (d > 0 && d <= max && d / Math.max(q.length, t.length) <= 0.34) return 0.7;
        }
        return 0;
    }
    function bestSim(qt, list) {
        var best = 0;
        for (var i = 0; i < list.length; i++) {
            var s = tokenSim(qt, list[i]);
            if (s > best) best = s;
        }
        return best;
    }

    function scoreFeature(f, qTokens, phrase) {
        var titleT = tokens(f.title);
        var kwT = f.keywords.map(stem);
        var descT = tokens(f.desc + ' ' + f.how);
        var score = 0;
        for (var i = 0; i < qTokens.length; i++) {
            var qt = qTokens[i];
            var ts = bestSim(qt, titleT);
            var ks = bestSim(qt, kwT);
            var ds = bestSim(qt, descT);
            score += ts * 14 + ks * 11 + ds * 4;
        }
        if (phrase && norm(f.title + ' ' + f.kw).indexOf(phrase) !== -1) score += 18;
        if (qTokens.length === 1 && qTokens[0] === 'key') {
            if (f.id === 'keys') score += 40;
            if (f.id === 'shortcuts') score -= 30;
        }
        score += (f.priority || 0) * 0.02;
        return score;
    }

    function searchFeatures(query) {
        var phrase = norm(query);
        var qTokens = tokens(query);
        if (!phrase || phrase.length < 2) return [];
        if (!qTokens.length) qTokens = phrase.split(' ').map(stem);
        var rows = [];
        for (var i = 0; i < FEATURES.length; i++) {
            var f = FEATURES[i];
            var s = scoreFeature(f, qTokens, phrase);
            if (s >= 8) rows.push({ feature: f, score: s });
        }
        rows.sort(function (a, b) {
            if (b.score !== a.score) return b.score - a.score;
            return (b.feature.priority || 0) - (a.feature.priority || 0);
        });
        return rows;
    }

    function allFaqItems() {
        var out = [];
        for (var s = 0; s < BQ_FAQ.length; s++) {
            var sec = BQ_FAQ[s];
            for (var i = 0; i < sec.items.length; i++) {
                out.push({ section: sec, item: sec.items[i] });
            }
        }
        return out;
    }

    function scoreFaq(row, qTokens, phrase) {
        var hay = norm(row.item.q + ' ' + (row.item.a || '') + ' ' + row.section.title);
        var hayT = tokens(row.item.q + ' ' + (row.item.a || '') + ' ' + row.section.title);
        var score = 0;
        for (var i = 0; i < qTokens.length; i++) {
            score += bestSim(qTokens[i], hayT) * 12;
        }
        if (phrase && hay.indexOf(phrase) !== -1) score += 20;
        if (phrase && norm(row.item.q).indexOf(phrase) !== -1) score += 16;
        return score;
    }

    function searchFaq(query) {
        var phrase = norm(query);
        var qTokens = tokens(query);
        if (!phrase || phrase.length < 2) return [];
        if (!qTokens.length) qTokens = phrase.split(' ').map(stem);
        var rows = [];
        var list = allFaqItems();
        for (var i = 0; i < list.length; i++) {
            var s = scoreFaq(list[i], qTokens, phrase);
            if (s >= 8) rows.push({ section: list[i].section, item: list[i].item, score: s });
        }
        rows.sort(function (a, b) { return b.score - a.score; });
        return rows;
    }

    // Ordered, specific-first. First hit wins. null means "let the Bitcoin KB answer".
    function resolveId(raw) {
        var s = norm(raw);
        if (!s || s.length < 2) return null;
        if (/bitcoin price|current price|price now|price of bitcoin|how much is bitcoin/.test(s) && !/predict/.test(s)) return null;
        if (/what is bitcoin\b|how does bitcoin work|who is satoshi nakamoto/.test(s) && !/favor|story|nook|raid|citadel/.test(s)) return null;

        if (/locked cipher|open (a |the |my )?(locked )?cipher|\bcipher\b/.test(s)) {
            if (/\bkey\b/.test(s) && /get|send|need|for my|from a peer|give/.test(s) && !/open (a |the |my )?locked|how do i open/.test(s)) return 'keys';
            return 'ciphers';
        }
        if (/keyboard shortcut|hotkey|what are the shortcuts|shortcut help/.test(s)) return 'shortcuts';
        if (/\bkey\b/.test(s) && /cipher|peer|inventory|send/.test(s)) return 'keys';
        if (/^keys?$|cipher keys|get a key|need a key/.test(s)) return 'keys';

        if (/2fa|two factor|two-factor|authenticator|turn on 2 ?fa|change (my )?password|delete (my )?account|block users/.test(s)) return 'security';
        if (/dark mode|oled|font size|light mode|theme|preferences|experience mode/.test(s)) return 'prefs';
        if (/export (my )?data|download my data/.test(s)) return 'export';
        if (/honey badger|cyber hornet|pick a faction|choose a faction|\bfaction\b/.test(s)) return 'faction';
        if (/lightning address|add my lightning|payout address/.test(s)) return 'ln-address';
        if (/busy right now|rewards are busy|try again later|keep exploring/.test(s)) return 'busy-rewards';
        if (/quick age check|age check|i'?m 18|under 18|18 or older|18\+|old enough to earn sats/.test(s)) return 'age-check';
        if (/claim sats|faucet|how do i claim|withdraw sats|cash out/.test(s)) return 'sats';
        if (/referral|refer a friend|referr|invite (a )?friend/.test(s)) return 'referral';

        if (/shout ?out/.test(s)) return 'shoutout';
        if (/gift bag/.test(s)) return 'gift-bag';
        if (/open (my |the |a )?gifts?|how do i open (my )?gift/.test(s)) return 'gifts';
        if (/partnership|wumbo/.test(s)) return 'partnership';
        if (/add a peer|\bpeers?\b|peer request/.test(s)) return 'peers';
        if (/double xp|2x xp/.test(s)) return 'double-xp';
        if (/hint token|\bhints?\b/.test(s) && /token|quiz|nook|what are hint/.test(s)) return 'hint-token';
        if (/streak freeze|freeze (my )?streak/.test(s)) return 'streak-freeze';
        if (/hash booster|second rig/.test(s)) return 'hash-booster';
        if (/raffle/.test(s)) return 'raffle';
        if (/inventory/.test(s)) return 'inventory';
        if (/nook|what can i buy/.test(s)) return 'nook';

        if (/price prediction|predict the price|prediction game|up or down/.test(s)) return 'predictions';
        // "Milton Friedman's Bitcoin prediction" is a history fact, not the 24-hour game.
        if (/\bpredictions?\b/.test(s) && !/friedman|milton|who predicted|predicted bitcoin/.test(s)) return 'predictions';
        if (/raid boss|\braid\b/.test(s)) return 'raid';
        if (/citadel/.test(s)) return 'citadel';
        if (/donate xp|xp to charity|\bcharity\b/.test(s)) return 'charity';
        if (/how do i donate|donate to (the )?(archive|site|app)|support the archive/.test(s)) return 'donate';
        if (/tip (another|a|other) user|how do i tip|lightning tip|send a tip/.test(s)) return 'tips';
        if (/community challenge/.test(s)) return 'community';
        if (/start hashing/.test(s)) return 'favor';
        if (/satoshi'?s favor|satoshi favor/.test(s)) return 'favor';
        if (/what is flex|flex in quest|flex tab|healthy habit/.test(s)) return 'qh-flex';
        if (/daily poll|where is the poll|\bpoll\b/.test(s)) return 'qh-poll';
        if (/daily trivia|where is the trivia|\btrivia\b/.test(s) && !/pvp|battle/.test(s)) return 'qh-trivia';
        if (/quiz me|^quiz me\b|pop quiz/.test(s)) return 'quiz-me';
        if (/daily quiz|where is the quiz|quest hub quiz/.test(s)) return 'qh-quiz';
        if (/quest hub|\bquesthub\b/.test(s)) return 'quest-hub';

        if (/hot topics?/.test(s)) return 'hot-topics';
        if (/patch notes|what.?s new|changelog|what changed/.test(s)) return 'patch-notes';
        if (/resets, timelines|timelines (and|&) odds|odds page|reset times|where are the resets|when do (the )?resets/.test(s)) return 'resets';
        if (/where is the faq|\bfaq\b|the guide|show me the guide/.test(s)) return 'faq';
        if (/sats vs bits|sats or bits/.test(s)) return 'sats-vs-bits';
        if (/meetup builder/.test(s)) return 'meetup-builder';
        if (/proof of walk|\bstrava\b|\bwalk\b/.test(s) && !/proof of work/.test(s)) return 'proof-of-walk';
        if (/arcade|proof of play/.test(s)) return 'proof-of-play';
        if (/\bpvp\b|trivia battle/.test(s)) return 'pvp';
        if (/say hi|say hello|saying hi|community hello/.test(s)) return 'say-hi';
        if (/global chat/.test(s)) return 'global-chat';
        if (/direct message|\bdms?\b|\binbox\b/.test(s)) return 'dms';
        if (/bitcoin buddy|\bbuddy\b/.test(s)) return 'buddy';
        if (/plebtalk|\bforum\b/.test(s)) return 'forum';
        if (/marketplace|lightningmart|\bmarket\b/.test(s) && !/cap|stock/.test(s)) return 'marketplace';
        if (/pot of sats|sats pot|your share/.test(s)) return 'tctv-pot';
        if (/watch 10|10 minutes of timechain|10 min of timechain|daily tv challenge|tctv daily watch/.test(s)) return 'tctv-watch';
        if (/timechain tv|\btv\b/.test(s)) return 'tv';
        if (/bitcoin music|bitcoin beats|\bbeats\b|dj mode|where can i listen/.test(s)) return 'beats';
        if (/mempool|network stats|bitcoin dashboard|\bdashboard\b/.test(s)) return 'dashboard';
        if (/notification/.test(s)) return 'notifications';
        if (/exploration map|visited topics/.test(s)) return 'exploration-map';
        if (/online status|go invisible|presence indicator/.test(s)) return 'online-status';
        if (/profile (picture|photo|pic)|\bavatar\b|\bpfp\b/.test(s)) return 'profile-picture';
        if (/where are the settings|open settings|\bsettings\b/.test(s) && !/nacho/.test(s)) return 'settings';
        if (/sign in|log in|login|create an account|how do i sign/.test(s)) return 'signin';
        if (/orange ticket/.test(s)) return 'tickets';
        if (/\bbadges?\b/.test(s)) return 'badges';
        if (/earn points|earn xp|overflow|how do i earn points|how do i earn xp|what are points|daily cap/.test(s)) return 'xp';
        if (/leaderboard/.test(s)) return 'leaderboard';
        if (/spin wheel|daily spin|\bwheel\b|\bspin\b/.test(s)) return 'wheel';
        if (/flashcard/.test(s)) return 'flashcards';
        if (/scholar|certification/.test(s)) return 'scholar';
        if (/signal|newsletter/.test(s)) return 'signal';
        if (/nacho'?s story|where is nacho/.test(s) && /story|chapter/.test(s)) return 'story';
        if (/dress|closet|outfit/.test(s)) return 'closet';
        if (/eli5|explain like i/.test(s)) return 'eli5';
        if (/nacho mode/.test(s)) return 'nacho-mode';
        if (/how do i ask you|ask nacho|mini nacho|ask you a question/.test(s)) return 'mini-nacho';
        if (/learning quest/.test(s)) return 'learning-quests';
        if (/nacho'?s trails|\btrails?\b/.test(s)) return 'trails';
        if (/brand new|where do i start|one stop|i am new|channels should i start|what channels should/.test(s)) return 'one-stop-shop';
        if (/first bitcoin|buy my first|how do i buy/.test(s)) return 'first-purchase';
        if (/random meme|show me a meme|\bmemes?\b/.test(s)) return 'random';
        if (/what is the lightning network|lightning network channel|education channels/.test(s)) return 'channels';
        if (/lightning wallet|connect a (lightning )?wallet|connect a lightning/.test(s)) return 'lightning-wallet';
        if (/home page|back to (the )?home|go home|get back to the home/.test(s)) return 'home';
        if (/find a (bitcoin )?meetup|irl sync|\bmeetup\b/.test(s)) return 'irl';
        if (/where is the (global )?chat|\bchat\b/.test(s) && !/nacho/.test(s)) return 'global-chat';

        var hits = searchFeatures(s).filter(function (h) { return !h.feature.aux; });
        if (!hits.length) return null;
        var top = hits[0];
        var second = hits[1] ? hits[1].score : 0;
        if (top.score < 18) return null;
        // "Satoshi" alone is not the Satoshi's Favor feature. A fuzzy hit needs a
        // distinctive title word, or two title words, before it steals a fact question.
        var qTokens = tokens(s);
        var titleHits = tokens(top.feature.title).filter(function (t) { return qTokens.indexOf(t) !== -1; });
        var genericTitle = { bitcoin: 1, satoshi: 1, nacho: 1 };
        var distinctive = titleHits.filter(function (t) { return !genericTitle[t]; });
        var featTokens = tokens(top.feature.title + ' ' + (top.feature.kw || ''));
        var outside = qTokens.filter(function (t) { return t.length >= 4 && featTokens.indexOf(t) === -1; });
        // Extra names ("Milton Friedman", "genesis block") mean this is a fact, not the feature.
        if (outside.length > 1) return null;
        if ((distinctive.length >= 1 || titleHits.length >= 2) && (top.score - second >= 6 || qIntent(s))) return top.feature.id;
        return null;
    }
    function qIntent(s) {
        return /how|where|open|find|show|earn|claim|turn|add|send|unlock|start|play|watch|listen|what is|what are/.test(s);
    }

    function resolveNachoFeature(input) {
        var id = resolveId(input);
        return id ? pack(id) : null;
    }

    function featureByHash(hash) {
        var h = String(hash || '').replace(/^#/, '').replace(/^\/app\//, 'app/').split('?')[0];
        if (!h) return null;
        if (h.indexOf('beats/') === 0 || h.indexOf('cert/') === 0) return null;
        if (h.indexOf('app/') === 0) {
            var id = h.slice(4);
            return BY_ID[id] || null;
        }
        for (var i = 0; i < FEATURES.length; i++) {
            var f = FEATURES[i];
            if (f.hash === h) return f;
            if (f.aliases.indexOf(h) !== -1) return f;
        }
        return null;
    }

    function openerReady(f) {
        var names = f.openFns || [];
        var needsQuest = f.kind === 'quest' || f.kind === 'cipher' || f.kind === 'inventory' || f.kind === 'favor' || f.kind === 'raid';
        if (needsQuest) {
            // ranking.js defines openKeysAndCiphers before quests.js loads. That is not ready.
            if (typeof win.showQuestHub === 'function' || typeof win.openNookInventory === 'function') return true;
            if (f.kind === 'raid' && typeof win.openRaidHub === 'function') return true;
            return false;
        }
        if (!names.length) return true;
        for (var j = 0; j < names.length; j++) {
            if (typeof win[names[j]] === 'function') return true;
        }
        return false;
    }

    function bqRouteHash(hash, attempt) {
        var rawHash = String(hash || '').replace(/^#/, '').split('?')[0];
        if (rawHash === 'faq' || rawHash.indexOf('faq/') === 0) {
            var faqId = rawHash.indexOf('faq/') === 0 ? rawHash.slice(4) : '';
            if (typeof win.showFAQ === 'function') {
                win.showFAQ(faqId || undefined);
                return true;
            }
            if (typeof win._loadDeferred === 'function') {
                try { win._loadDeferred(); } catch (eFaq) {}
            }
            var nFaq = (attempt || 0) + 1;
            if (nFaq * 300 <= 10000) {
                setTimeout(function () { bqRouteHash(rawHash, nFaq); }, 300);
                return true;
            }
        }
        var f = featureByHash(hash);
        if (!f) return false;
        // Already opening a feature. Swallow only this feature hash so a channel
        // hashtag tapped during the window still falls through to handleHash.
        if (win._bqSuppressRoute) return true;
        // Don't steal a real education-channel hash (for example #predictions).
        var bare = String(hash || '').replace(/^#/, '');
        if (bare.indexOf('app/') !== 0 && bare.indexOf('/') === -1 && typeof win.CHANNELS === 'object' && win.CHANNELS && win.CHANNELS[bare] && f.hash !== bare && f.aliases.indexOf(bare) === -1) {
            return false;
        }
        // #questhub aliases Raid, and opening the hub rewrites every deep link to that hash.
        // Only a cold load with no prior deep link should open Raid. An open hub keeps its tab.
        if (bare === 'questhub') {
            var hubOpen = typeof document !== 'undefined' && document.getElementById && document.getElementById('questHubOverlay');
            var priorOther = win._bqDeepLinkHandled && win._bqLastRouted && win._bqLastRouted !== 'questhub';
            if (hubOpen || priorOther) return true;
        }
        var now = Date.now();
        if (!attempt) {
            if (win._bqLastRouted === bare && now - (win._bqLastRoutedAt || 0) < 800) return true;
            win._bqLastRouted = bare;
            win._bqLastRoutedAt = now;
        }
        if (!openerReady(f)) {
            // Claim the deep link so quests.js does not open Raid over a tab we are still waiting to show.
            win._bqDeepLinkHandled = true;
            if (typeof win._loadDeferred === 'function') {
                try { win._loadDeferred(); } catch (e0) {}
            }
            var n = (attempt || 0) + 1;
            if (n * 300 <= 10000) {
                setTimeout(function () { bqRouteHash(bare, n); }, 300);
                return true;
            }
        }
        // showQuestHub pushes #questhub. Ignore that hashchange, or it reopens Quiz a second later.
        win._bqSuppressRoute = true;
        win._bqDeepLinkHandled = true;
        setTimeout(function () { win._bqSuppressRoute = false; }, 1500);
        try { f.open(); } catch (e) {}
        return true;
    }

    function bqOpenFeature(id) {
        var f = BY_ID[id];
        if (!f) return;
        var hash = f.hash || ('app/' + f.id);
        win._bqSuppressRoute = true;
        try {
            if (win.history && win.history.pushState) win.history.pushState({ feature: f.id }, '', '#' + hash);
            else win.location.hash = hash;
        } catch (e) {}
        setTimeout(function () { win._bqSuppressRoute = false; }, 400);
        try { f.open(); } catch (e2) {}
    }

    function esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function renderNachoAnswerCard(hit, question) {
        var f = BY_ID[hit.featureId || hit.id];
        // The follow-up is the chip only. The card body is the how-to.
        var text = f ? (f.desc + ' ' + f.how) : String(hit.answer || '');
        var follow = hit.followUp || (f && f.follow) || '';
        if (follow && text.indexOf(follow) !== -1) text = text.replace(follow, '').trim();
        var id = (f && f.id) || hit.featureId || '';
        var q = question || hit.q || (f && f.title) || '';
        var ground = resolveGround(q, null);
        var follows = [];
        if (follow && String(follow).length <= 90 && String(follow).slice(-1) === '?') follows.push(follow);
        (ground.followUps || []).forEach(function (item) {
            if (follows.length >= 3) return;
            if (follows.indexOf(item) === -1) follows.push(item);
        });
        win._bqLastFollowUps = follows.slice();
        win._bqLastFollowUp = follows[0] || '';
        var chip = follow
            ? '<button type="button" data-bq-chip="1" ontouchstart="event.stopPropagation();" onmousedown="event.stopPropagation();" onclick="event.stopPropagation();event.preventDefault();window.bqAskFollowUp(this.getAttribute(\'data-q\'))" data-q="' + esc(follow) + '" style="display:block;width:100%;margin-top:6px;padding:7px 8px;background:none;border:1px solid var(--border,#333);border-radius:8px;color:var(--text-muted,#aaa);font-size:0.78rem;cursor:pointer;font-family:inherit;text-align:left;">' + esc(follow) + '</button>'
            : '';
        var extras = follows.filter(function (item) { return item !== follow; });
        return '<div class="bq-nacho-card" data-bq-card="1" data-bq-chip="1" style="color:var(--text,#eee);line-height:1.55;">' +
            '<div>' + esc(text).replace(/\n/g, '<br>') + '</div>' +
            '<button type="button" data-bq-open="1" ontouchstart="event.stopPropagation();" onmousedown="event.stopPropagation();" onclick="event.stopPropagation();event.preventDefault();window.bqOpenFeature(\'' + id + '\')" style="width:100%;margin-top:10px;padding:10px;background:var(--accent,#f7931a);border:none;border-radius:8px;color:#fff;font-size:0.9rem;font-weight:800;cursor:pointer;font-family:inherit;">Open it</button>' +
            '<a href="#' + esc(f ? f.hash : ('app/' + id)) + '" onclick="event.preventDefault();window.bqOpenFeature(\'' + id + '\')" style="display:block;margin-top:4px;text-align:center;font-size:0.72rem;color:var(--text-faint,#888);">#' + esc(f ? f.hash : id) + '</a>' +
            (ground.links && ground.links.length ? linkButtonsHtml(ground.links) : '') +
            chip +
            (extras.length ? followButtonsHtml(extras) : '') +
            '</div>';
    }

    function pickTip(q) {
        var s = norm(q || '');
        if (/price|buy|invest|sell/.test(s)) return 'Want the education page for your first Bitcoin purchase? It is not financial advice.';
        if (/wallet|seed|custody/.test(s)) return 'Want the self-custody channel, or the in-app Lightning wallet page?';
        if (/lightning|lnurl|bolt11/.test(s)) return 'Want the Lightning Network channel, or the in-app Lightning wallet page?';
        if (/halving|21 million|supply cap|block reward/.test(s)) return 'Want the Scarce channel for the supply cap and the halving?';
        if (/privacy|coinjoin|kyc/.test(s)) return 'Want the Privacy channel?';
        if (/full node|\bnode\b|consensus/.test(s)) return 'Want the Nodes channel?';
        if (/mining|hash/.test(s)) return 'Want Satoshi\'s Favor, the in-app hashing game?';
        if (/hello|how are you|thanks|thank|good morning/.test(s)) return 'Want me to open Quest Hub so you can earn a little XP today?';
        return '';
    }

    function titleKey(s) {
        return String(s || '')
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]/gu, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    // The registry also fills APP_PAGES, so the old search prints a second "⚡ App" row.
    function dropDuplicateAppRows(sr) {
        if (!sr || !sr.querySelectorAll) return;
        var keys = {};
        function addKey(s) {
            var k = titleKey(s);
            if (k) keys[k] = 1;
            var spaced = titleKey(String(s || '').replace(/[-_]/g, ' '));
            if (spaced) keys[spaced] = 1;
        }
        var cards = sr.querySelectorAll('[data-bq-feature]');
        var ci;
        for (ci = 0; ci < cards.length; ci++) {
            var label = cards[ci].querySelectorAll('div')[1];
            if (label) addKey(label.textContent);
            var feat = BY_ID[cards[ci].getAttribute('data-bq-feature')];
            if (!feat) continue;
            addKey(feat.title);
            var aliases = feat.aliases || [];
            for (var a = 0; a < aliases.length; a++) addKey(aliases[a]);
        }
        var rows = sr.querySelectorAll('.sr-item');
        for (ci = 0; ci < rows.length; ci++) {
            var row = rows[ci];
            if (row.getAttribute('data-bq-feature')) continue;
            var cat = row.querySelector('.sr-cat');
            if (!cat || cat.textContent.indexOf('App') === -1) continue;
            var titleDiv = row.querySelectorAll('div')[1];
            var appTitle = titleDiv ? titleDiv.textContent : '';
            if (keys[titleKey(appTitle)]) row.parentNode.removeChild(row);
        }
    }

    function bqAskFollowUp(text) {
        text = String(text || '');
        var mode = document.getElementById('nachoModeScreen');
        var modeInp = document.getElementById('nachoModeInput');
        if (mode && modeInp && typeof win.nachoModeSend === 'function') {
            modeInp.value = text;
            win.nachoModeSend();
            return;
        }
        if (typeof win.showNachoInput === 'function') win.showNachoInput();
        setTimeout(function () {
            var inp = document.getElementById('nachoInput');
            if (inp) {
                inp.value = text;
                if (typeof win.nachoAnswer === 'function') win.nachoAnswer();
            }
        }, 60);
    }

    function bqAskNacho(q) {
        win._bqSearchQuery = q || '';
        if (typeof win.showNachoInput === 'function') win.showNachoInput();
        setTimeout(function () {
            var inp = document.getElementById('nachoInput');
            if (inp) {
                inp.value = win._bqSearchQuery || '';
                if (inp.value && typeof win.nachoAnswer === 'function') win.nachoAnswer();
            }
        }, 80);
    }

    function appKnowledge() {
        var lines = [];
        for (var i = 0; i < FEATURES.length; i++) {
            var f = FEATURES[i];
            if (f.aux) continue;
            lines.push(f.title + ': ' + f.desc + ' ' + f.how);
        }
        var text = lines.join('\n');
        if (text.length > 9000) text = text.slice(0, 9000);
        return text;
    }

    // Top matching features only. The worker caps this again at 1500 chars.
    function appKnowledgeFor(q) {
        var hits = searchFeatures(q || '').filter(function (h) { return h.feature && !h.feature.aux; }).slice(0, 5);
        var lines = [];
        for (var i = 0; i < hits.length; i++) {
            var f = hits[i].feature;
            lines.push(f.title + ': ' + f.desc + ' ' + f.how);
        }
        var text = lines.join('\n');
        if (text.length > 1500) text = text.slice(0, 1500);
        return text;
    }

    function cleanLabel(s) {
        return String(s || '').replace(/[^A-Za-z0-9 .-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    }

    function userContext() {
        var u = (typeof currentUser !== 'undefined' && currentUser) ? currentUser : null;
        var name = (u && u.username) || '';
        try {
            if (!name) name = win.localStorage.getItem('btc_username') || '';
        } catch (e) {}
        var points = (u && u.points) || 0;
        var rank = '';
        try { if (typeof getLevel === 'function') rank = (getLevel(points) || {}).name || ''; } catch (e2) {}
        return { name: cleanLabel(name), rank: cleanLabel(rank), points: points | 0 };
    }

    function toAppPages() {
        return FEATURES.map(function (f) {
            return {
                id: '_' + f.id,
                featureId: f.id,
                title: f.title,
                desc: f.desc,
                keywords: f.keywords.join(' '),
                action: "window.bqOpenFeature('" + f.id + "')"
            };
        });
    }
    function toHashTargets() {
        var out = [];
        FEATURES.forEach(function (f) {
            var tags = [f.hash].concat(f.aliases);
            tags.forEach(function (tag) {
                if (!tag || tag.indexOf('/') !== -1) return;
                out.push({ tag: tag, label: f.title, featureId: f.id });
            });
        });
        return out;
    }
    function toSeoPages() {
        var ids = [];
        FEATURES.forEach(function (f) {
            if (f.hash && f.hash.indexOf('/') === -1 && ids.indexOf(f.hash) === -1) ids.push(f.hash);
        });
        return ids;
    }

    function installSearch(orig) {
        function bqCloseSearch() {
            var ov = document.getElementById('searchOverlay');
            if (ov) { ov.style.display = 'none'; ov.removeAttribute('data-open'); }
            var sr = document.getElementById('searchResults');
            if (sr) { sr.classList.remove('active'); sr.innerHTML = ''; }
            var side = document.getElementById('sidebarSearchResults');
            if (side && side !== sr) { side.classList.remove('active'); side.innerHTML = ''; }
            var cl = document.getElementById('channelList');
            if (cl) cl.style.display = '';
            ['searchInput', 'searchOverlayInput'].forEach(function (id) {
                var el = document.getElementById(id);
                if (el) el.value = '';
            });
            if (typeof win.isMobile === 'function' && win.isMobile()) {
                var sb = document.getElementById('sidebar');
                if (sb) sb.classList.remove('open');
            }
        }
        win.bqCloseSearch = bqCloseSearch;
        function resultsEl() {
            var overlay = document.getElementById('searchOverlay');
            var overlayOpen = overlay && (overlay.getAttribute('data-open') === '1' || overlay.style.display === 'flex');
            return overlayOpen ? document.getElementById('searchResults') : (document.getElementById('sidebarSearchResults') || document.getElementById('searchResults'));
        }
        function featureBlock(q) {
            var feats = searchFeatures(q).filter(function (row) { return row.feature && !row.feature.aux; }).slice(0, 12);
            if (!feats.length) return '';
            var html = '<div data-bq-feature-block="1"><div style="padding:8px 16px 4px;font-size:0.7rem;color:var(--text-faint);font-weight:700;letter-spacing:0.5px;text-transform:uppercase;">' +
                feats.length + ' feature' + (feats.length === 1 ? '' : 's') + '</div><div>';
            feats.forEach(function (row) {
                var f = row.feature;
                var blurb = (f.id === 'ciphers' || f.id === 'keys') ? (f.desc + ' ' + f.how) : f.desc;
                html += '<div class="sr-item" data-bq-feature="' + f.id + '" style="border-left:3px solid var(--accent);cursor:pointer;" onclick="window.bqOpenFeature(\'' + f.id + '\');window.bqCloseSearch&&window.bqCloseSearch();">' +
                    '<div class="sr-cat">Feature</div>' +
                    '<div>' + esc(f.title) + '</div>' +
                    '<div class="sr-match">' + esc(blurb) + '</div>' +
                    '<button type="button" onclick="event.stopPropagation();event.preventDefault();window.bqOpenFeature(\'' + f.id + '\');window.bqCloseSearch&&window.bqCloseSearch();" style="margin-top:6px;padding:6px 12px;background:var(--accent,#f7931a);border:none;border-radius:8px;color:#fff;font-weight:800;cursor:pointer;font-family:inherit;">Open</button>' +
                    '</div>';
            });
            html += '</div></div>';
            return html;
        }
        function faqBlock(q) {
            var hits = searchFaq(q).slice(0, 8);
            if (!hits.length) return '';
            var html = '<div data-bq-faq-block="1"><div style="padding:8px 16px 4px;font-size:0.7rem;color:var(--text-faint);font-weight:700;letter-spacing:0.5px;text-transform:uppercase;">' +
                hits.length + ' FAQ answer' + (hits.length === 1 ? '' : 's') + '</div><div>';
            hits.forEach(function (row) {
                var item = row.item;
                var blurb = String(item.a || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                if (item.earnXp) blurb = 'How to earn XP, the daily cap, and how XP converts to sats.';
                if (item.appsList) blurb = 'Explore Apps lists the mini-apps in Bitcoin Quest.';
                if (blurb.length > 160) blurb = blurb.slice(0, 157) + '...';
                html += '<div class="sr-item" data-bq-faq="' + esc(item.id) + '" style="border-left:3px solid rgba(247,147,26,0.7);cursor:pointer;" onclick="window.showFAQ&&window.showFAQ(\'' + esc(item.id) + '\');window.bqCloseSearch&&window.bqCloseSearch();">' +
                    '<div class="sr-cat">FAQ · ' + esc(row.section.title) + '</div>' +
                    '<div>' + esc(item.q) + '</div>' +
                    '<div class="sr-match">' + esc(blurb) + '</div>' +
                    '<button type="button" onclick="event.stopPropagation();event.preventDefault();window.showFAQ&&window.showFAQ(\'' + esc(item.id) + '\');window.bqCloseSearch&&window.bqCloseSearch();" style="margin-top:6px;padding:6px 12px;background:var(--accent,#f7931a);border:none;border-radius:8px;color:#fff;font-weight:800;cursor:pointer;font-family:inherit;">Open FAQ</button>' +
                    '</div>';
            });
            html += '</div></div>';
            return html;
        }
        function prependFeatures(q) {
            var sr = resultsEl();
            if (!sr) return;
            var old = sr.querySelector('[data-bq-feature-block]');
            if (old && old.parentNode) old.parentNode.removeChild(old);
            var oldFaq = sr.querySelector('[data-bq-faq-block]');
            if (oldFaq && oldFaq.parentNode) oldFaq.parentNode.removeChild(oldFaq);
            var block = featureBlock(q);
            var faqs = faqBlock(q);
            win._bqSearchQuery = q;
            if (!block && !faqs) return;
            var cl = document.getElementById('channelList');
            if (cl) cl.style.display = 'none';
            sr.classList.add('active');
            if (!sr.querySelector('.sr-item') && /No results/i.test(sr.textContent || '')) sr.innerHTML = '';
            if (faqs) sr.insertAdjacentHTML('afterbegin', faqs);
            if (block) sr.insertAdjacentHTML('afterbegin', block);
            dropDuplicateAppRows(sr);
        }
        var wrapped = function (q) {
            var text = (q == null) ? '' : String(q);
            ['searchInput', 'searchOverlayInput'].forEach(function (id) {
                var el = document.getElementById(id);
                if (el && el.value !== text) el.value = text;
            });
            var low = text.toLowerCase();
            if (!text || text.length < 2 || low === 'satoshi' || low === 'deer') {
                if (typeof orig === 'function') return orig(text);
                return;
            }
            // Feature cards first, then the original channel and message search.
            if (typeof orig === 'function') {
                try { orig(text); } catch (e1) {}
            }
            prependFeatures(text);
            setTimeout(function () { prependFeatures(text); }, 650);
        };
        win._bqRefreshSearchFeatures = function (text) {
            try { prependFeatures(text); } catch (e2) {}
        };
        wrapped._bq = true;
        win.doSearch = wrapped;
    }

    var GROUND_LINKS = [
        { re: /\b(price|priced|ath|chart|charts|market|euro|euros|pound|pounds|yen)\b|\b(?:what(?:'s| is)|how much)\b[^?]{0,40}\bworth\b/i, ids: ['charts', 'market_cap', 'ta_tips'] },
        { re: /\b(fees?|mempool)\b/i, ids: ['transaction_fees', 'vbyte', 'blockchain-timechain'], skip: /\blightning\b/i },
        { re: /\b(height|timechain|current block)\b/i, ids: ['blockchain-timechain', 'block_time-block-size'] },
        { re: /\b(halving|scarce|21 million|subsidy)\b/i, ids: ['scarce', 'mining'] },
        { re: /\b(hashrate|hash rate|mining|difficulty)\b/i, ids: ['mining', 'difficulty-adjustment'] },
        { re: /\b(wallet|seed|custody|private key)\b/i, ids: ['self-custody', 'public_key_vs_private_key'] },
        { re: /\blightning\b/i, ids: ['layer-2-lightning', 'lightning_node'] },
        { re: /\b(buy|invest|dca|should i)\b/i, ids: ['investment-strategy', 'self-custody', 'charts'] },
        { re: /\butxos?\b/i, ids: ['utxos', 'blockchain-timechain'] },
        { re: /\b(node|verify|able)\b/i, ids: ['nodes', 'consensus'] }
    ];
    var FOLLOW_BY_RE = [
        { re: /\b(seed phrase|seed words|private key|custody|wallet)\b/i, qs: ['Why is self-custody important?', 'What is a seed phrase?', 'What does not your keys, not your coins mean?'] },
        { re: /\b(price|priced|ath|chart|charts|market|euro|euros|pound|pounds|yen)\b|\b(?:what(?:'s| is)|how much)\b[^?]{0,40}\bworth\b/i, qs: ['How much did Bitcoin change in 24 hours?', 'What is 1 Bitcoin in euros?', 'What are Bitcoin fees right now?'] },
        { re: /\b(fees?|mempool)\b/i, qs: ['What is the current block height?', 'What is a transaction fee?', 'When is the next Bitcoin halving?'], skip: /\blightning\b/i },
        { re: /\b(halving|subsidy|scarce)\b/i, qs: ['How many bitcoin have been mined?', 'What is the current block height?', 'What is proof of work?'] },
        { re: /\b(hashrate|hash rate|mining|difficulty)\b/i, qs: ['What is proof of work?', 'When is the next Bitcoin halving?', 'What is a Bitcoin node?'] },
        { re: /\b(height|timechain|block)\b/i, qs: ['When is the next Bitcoin halving?', 'What is the mempool?', 'What is a UTXO?'] },
        { re: /\blightning\b/i, qs: ['What is the Lightning Network?', 'What is a satoshi?', 'What are Bitcoin fees right now?'] },
        { re: /\b(buy|invest|dca)\b/i, qs: ['What is dollar-cost averaging?', 'Why is self-custody important?', 'What is the Bitcoin price right now?'] },
        { re: /\butxos?\b/i, qs: ['What is a transaction fee?', 'What is the current block height?', 'What is a Bitcoin node?'] }
    ];
    var GROUND_QUESTIONS = [
        'What is the Bitcoin price right now?',
        'What are Bitcoin fees right now?',
        'What is the current block height?',
        'When is the next Bitcoin halving?',
        'What is a satoshi?',
        'Why is self-custody important?',
        'What is the Lightning Network?',
        'What is proof of work?'
    ];

    function topicLinkTitle(id) {
        var table = (typeof CHANNELS !== 'undefined') ? CHANNELS : win.CHANNELS;
        var row = table && table[id];
        var raw = row && row.title ? String(row.title) : id;
        raw = raw.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
        if (!raw) raw = id;
        if (raw.length > 40) raw = raw.slice(0, 40).trim();
        return raw.charAt(0).toUpperCase() + raw.slice(1);
    }

    function fallbackLinks(q) {
        var text = String(q || '').toLowerCase();
        var ids = [];
        GROUND_LINKS.forEach(function (row) {
            if (row.skip && row.skip.test(text)) return;
            if (row.re.test(text)) ids = ids.concat(row.ids);
        });
        if (!ids.length) ids = ['one-stop-shop', 'faq-glossary'];
        var out = [];
        var seen = {};
        ids.forEach(function (id) {
            if (seen[id] || out.length >= 3) return;
            seen[id] = 1;
            out.push({ id: id, title: topicLinkTitle(id), hash: id, kind: 'topic' });
        });
        return out;
    }

    function fallbackFollowUps(q) {
        var text = String(q || '');
        var current = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        var picked = null;
        FOLLOW_BY_RE.forEach(function (row) {
            if (!picked && !(row.skip && row.skip.test(text)) && row.re.test(text)) picked = row.qs;
        });
        var source = picked || GROUND_QUESTIONS;
        var out = [];
        source.forEach(function (item) {
            if (out.length >= 3) return;
            var key = item.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
            if (key === current) return;
            if (item.length > 90 || item.charAt(item.length - 1) !== '?') return;
            out.push(item);
        });
        return out.slice(0, 3);
    }

    win.bqNachoGround = {
        groundQuestion: function (q) {
            return { links: fallbackLinks(q), followUps: fallbackFollowUps(q) };
        }
    };

    function formatAsOf(value) {
        var ms = typeof value === 'number' ? value : Date.parse(value);
        if (!isFinite(ms)) return '';
        var label = '';
        try { label = new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }); } catch (e) { label = ''; }
        return label ? ('As of ' + label) : '';
    }

    function asOfHtml(value) {
        var label = formatAsOf(value);
        if (!label) return '';
        var iso = '';
        try { iso = new Date(typeof value === 'number' ? value : Date.parse(value)).toISOString(); } catch (e2) { iso = String(value); }
        return '<div data-bq-asof="' + esc(iso) + '" style="margin-top:6px;font-size:0.72rem;color:var(--text-faint,#666);">' + esc(label) + '</div>';
    }

    function resolveGround(q, result) {
        var links = result && result.links && result.links.length ? result.links.slice(0, 3) : [];
        var followUps = result && result.followUps && result.followUps.length ? result.followUps.slice(0, 3) : [];
        var g = null;
        if ((!links.length || followUps.length < 2) && win.bqNachoGround && typeof win.bqNachoGround.groundQuestion === 'function') {
            try { g = win.bqNachoGround.groundQuestion(q || ''); } catch (e) {}
        }
        if (!links.length) links = (g && g.links && g.links.length) ? g.links : fallbackLinks(q);
        if (followUps.length < 2) followUps = (g && g.followUps && g.followUps.length) ? g.followUps : fallbackFollowUps(q);
        return { links: links.slice(0, 3), followUps: followUps.slice(0, 3) };
    }

    function linkButtonsHtml(links) {
        var html = '<div data-bq-links="1" style="margin-top:10px;">';
        html += '<div style="font-size:0.7rem;color:var(--text-faint,#666);margin-bottom:6px;letter-spacing:0.4px;">Learn more</div>';
        for (var i = 0; i < links.length && i < 3; i++) {
            var L = links[i] || {};
            var id = String(L.id || '').replace(/[^a-z0-9_-]/gi, '');
            if (!id) continue;
            var kind = L.kind === 'app' ? 'app' : 'topic';
            var click = kind === 'app'
                ? "if(window.bqOpenFeature)window.bqOpenFeature('" + id + "');"
                : "if(typeof go==='function')go('" + id + "');if(typeof hideBubble==='function')hideBubble(true);";
            html += '<button type="button" data-bq-topic="' + id + '" data-bq-kind="' + kind + '" ontouchstart="event.stopPropagation();" onmousedown="event.stopPropagation();" onclick="event.stopPropagation();event.preventDefault();' + click + '" style="display:block;width:100%;margin-top:4px;padding:8px;background:var(--accent,#f7931a);border:none;border-radius:8px;color:#fff;font-size:0.82rem;font-weight:800;cursor:pointer;font-family:inherit;text-align:left;">\uD83D\uDCD6 ' + esc(L.title || id) + '</button>';
        }
        html += '</div>';
        return html;
    }

    function followButtonsHtml(list) {
        var html = '<div data-bq-followups="1" style="margin-top:8px;">';
        html += '<div style="font-size:0.7rem;color:var(--text-faint,#666);margin-bottom:4px;">You might also ask:</div>';
        for (var i = 0; i < list.length && i < 3; i++) {
            var text = String(list[i] || '').trim();
            if (!text) continue;
            html += '<button type="button" data-bq-chip="1" data-q="' + esc(text) + '" ontouchstart="event.stopPropagation();" onmousedown="event.stopPropagation();" onclick="event.stopPropagation();event.preventDefault();window.bqAskFollowUp(this.getAttribute(\'data-q\'))" style="display:block;width:100%;margin-top:4px;padding:6px 8px;background:none;border:1px solid var(--border,#333);border-radius:8px;color:var(--text-muted,#aaa);font-size:0.78rem;cursor:pointer;font-family:inherit;text-align:left;">' + esc(text) + '</button>';
        }
        html += '</div>';
        return html;
    }
    win.nachoGroundHtml = function (links, followUps) {
        return linkButtonsHtml(links || []) + followButtonsHtml(followUps || []);
    };

    function decorateResult(result, q) {
        if (!result || result.rendered || !result.answer) return result;
        if (result.type === 'crisis' || result.type === 'harm' || result.suppressFollowUps) {
            win._bqLastFollowUp = '';
            win._bqLastFollowUps = [];
            win._bqLastLinks = [];
            win._bqLastAsOf = null;
            return result;
        }
        if (result.asOf && !/data-bq-asof/.test(result.answer)) result.answer += asOfHtml(result.asOf);
        if (/data-bq-links/.test(result.answer) && /data-bq-followups/.test(result.answer)) return result;
        var ground = resolveGround(q, result);
        if (ground.links.length && !/data-bq-links/.test(result.answer)) {
            result.links = ground.links;
            result.answer += linkButtonsHtml(ground.links);
        }
        if (ground.followUps.length && !/data-bq-followups/.test(result.answer)) {
            result.followUps = ground.followUps;
            result.followUp = ground.followUps[0] || '';
            win._bqLastFollowUps = ground.followUps.slice();
            win._bqLastFollowUp = result.followUp;
            result.answer += followButtonsHtml(ground.followUps);
        }
        if (!result.plainAnswer) {
            result.plainAnswer = String(result.answer).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        }
        return result;
    }

    function plainFeatureAnswer(hit) {
        var f = BY_ID[hit.featureId];
        var hash = (f && f.hash) || hit.hash || ('app/' + hit.featureId);
        var body = f ? answerText(f) : String(hit.answer || '');
        body = String(body).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        return { hash: hash, text: body + ' 👉 #' + hash };
    }

    function wrapUnified(orig) {
        var wrapped = function (question, cb) {
            win._bqLastLinks = [];
            win._bqLastFollowUps = [];
            win._bqLastFollowUp = '';
            win._bqLastAsOf = null;
            // Crisis, harm, and profanity beat every feature card.
            if (typeof win.nachoSafetyCheck === 'function' && win.nachoSafetyCheck(question)) {
                win._bqLastFollowUp = '';
                win._bqSuppressFollowUps = true;
                return orig(question, function (result) {
                    win._bqSuppressFollowUps = false;
                    win._bqLastFollowUp = '';
                    if (result) {
                        result.followUp = '';
                        result.suppressFollowUps = true;
                        if (result.answer) {
                            result.answer = String(result.answer).replace(/<(button|div)[^>]*data-bq-chip[\s\S]*?<\/\1>/gi, '');
                        }
                    }
                    cb(result);
                });
            }
            win._bqLastFollowUp = '';
            win._bqLastFollowUps = [];
            var hit = resolveNachoFeature(question);
            if (hit) {
                var plain = plainFeatureAnswer(hit);
                var card = renderNachoAnswerCard(hit, question);
                win._bqLastFollowUp = (win._bqLastFollowUps && win._bqLastFollowUps[0]) || hit.followUp || '';
                if (typeof win.nachoRemember === 'function') {
                    try { win.nachoRemember(question, plain.text); } catch (e) {}
                }
                cb({
                    type: 'site',
                    answer: card,
                    plainAnswer: plain.text,
                    rendered: true,
                    featureId: hit.featureId,
                    followUp: hit.followUp,
                    siteLabel: 'Open it',
                    hash: plain.hash
                });
                return;
            }
            return orig(question, function (result) {
                try { result = decorateResult(result, question); } catch (e) {}
                cb(result);
            });
        };
        wrapped._bq = true;
        wrapped._bqOrig = orig;
        return wrapped;
    }

    function installNacho() {
        if (typeof win.nachoUnifiedAnswer === 'function' && !win.nachoUnifiedAnswer._bq) {
            win.nachoUnifiedAnswer = wrapUnified(win.nachoUnifiedAnswer);
        }
        if (typeof win.nachoFollowUps === 'function' && !win.nachoFollowUps._bq) {
            var prev = win.nachoFollowUps;
            var wrapped = function (answerText) {
                var a = String(answerText || '');
                if (/call or text 988|crisis text line|findahelpline\.com|i care about you/i.test(a) || win._bqSuppressFollowUps) {
                    win._bqLastFollowUp = '';
                    return [];
                }
                if (a.indexOf('data-bq-followups') !== -1 || a.indexOf('data-bq-chip') !== -1) return [];
                if (win._bqLastFollowUps && win._bqLastFollowUps.length) return win._bqLastFollowUps.slice(0, 3);
                if (win._bqLastFollowUp && a.indexOf(String(win._bqLastFollowUp).slice(0, 24)) !== -1) return [];
                if (win._bqLastFollowUp) return [win._bqLastFollowUp];
                var list = [];
                try { list = prev(a) || []; } catch (e) {}
                return list.slice(0, 3);
            };
            wrapped._bq = true;
            win.nachoFollowUps = wrapped;
        }
    }

    function installRouter() {
        // app.js handleHash already calls bqRouteHash. A second listener opens twice.
        if (win._bqAppRoutesHash) return;
        if (win._bqRouter) return;
        win._bqRouter = true;
        function go() {
            var h = (win.location && win.location.hash || '').replace(/^#/, '');
            if (!h && win.location && /\/app\/[^/]+/.test(win.location.pathname || '')) {
                h = 'app/' + win.location.pathname.split('/app/')[1];
            }
            if (h) bqRouteHash(h);
        }
        if (win.addEventListener) {
            win.addEventListener('hashchange', go);
            win.addEventListener('load', function () { setTimeout(go, 600); });
        }
    }

    function patchSettingsPeers() {
        if (typeof win.showSettingsPage !== 'function' || win.showSettingsPage._bqPeers) return;
        var orig = win.showSettingsPage;
        var wrapped = function (tab) {
            if (tab === 'peers') return settingsOpen('peers')();
            if (tab === 'profile') return settingsOpen('account')();
            return orig.apply(this, arguments);
        };
        wrapped._bqPeers = true;
        try { win.showSettingsPage = wrapped; } catch (e) {}
    }

    // Shared Learn + Explore Apps catalogs. Mobile sheets render these.
    // Desktop home menus stay markup; tests check the Explore list cannot drift.
    var LEARN_ALL = ['lite', 'beginner', 'intermediate', 'advanced'];
    var LEARN_MODES = ['beginner', 'intermediate', 'advanced'];
    var LEARN_LATER = ['intermediate', 'advanced'];
    var BQ_LEARN_MENU = {
        root: [
            { id: 'brand-new', emoji: '🟢', title: 'Brand new to Bitcoin', hint: 'Start here',
                desc: 'A zero-jargon intro if you have never owned BTC.',
                color: '#3b82f6', bg: 'linear-gradient(135deg,rgba(59,130,246,0.15),rgba(37,99,235,0.08))',
                modes: LEARN_ALL, kind: 'go', arg: 'one-stop-shop', browse: true },
            { id: 'quests', emoji: '🗺️', title: 'Quests',
                desc: 'Lessons, trails, daily quests, and both certifications.',
                color: '#10b981', bg: 'linear-gradient(135deg,rgba(16,185,129,0.12),rgba(5,150,105,0.06))',
                modes: LEARN_ALL, kind: 'quests' },
            { id: 'first-purchase', emoji: '🛒', title: 'First Bitcoin purchase',
                desc: 'A step-by-step guide to buying BTC from a trusted exchange.',
                color: '#22c55e', bg: 'linear-gradient(135deg,rgba(34,197,94,0.12),rgba(22,163,74,0.06))',
                modes: LEARN_ALL, kind: 'go', arg: 'first-purchase' },
            { id: 'meetup', emoji: '🔨', title: 'Meetup builder',
                desc: 'Create or find a local Bitcoin meetup.',
                color: '#eab308', bg: 'linear-gradient(135deg,rgba(234,179,8,0.12),rgba(202,138,4,0.06))',
                modes: LEARN_LATER, kind: 'meetup' },
            { id: 'spend', emoji: '₿', title: 'Spend Bitcoin',
                desc: 'Find merchants who accept sats.',
                color: '#ef4444', bg: 'linear-gradient(135deg,rgba(239,68,68,0.15),rgba(220,38,38,0.08))',
                modes: LEARN_LATER, kind: 'spend' }
        ],
        quests: [
            { id: 'learning-quests', emoji: '📖', title: 'Learning Quests', hint: '8 topics',
                desc: 'Slideshow lessons with key stats, graphics, and a quiz.',
                color: '#10b981', bg: 'linear-gradient(135deg,rgba(16,185,129,0.12),rgba(5,150,105,0.06))',
                modes: LEARN_ALL, kind: 'go', arg: 'learning-quests' },
            { id: 'trails', emoji: '🦌', title: "Nacho's Trails",
                desc: 'Guided learning paths — Meadow, Mountain, and Summit.',
                color: '#f7931a', bg: 'linear-gradient(135deg,rgba(247,147,26,0.1),rgba(234,88,12,0.05))',
                modes: LEARN_ALL, kind: 'go', arg: 'trails' },
            { id: 'daily-quests', emoji: '🎯', title: 'Daily Quests',
                desc: 'Daily quizzes, trivia, and polls.',
                color: '#a78bfa', bg: 'linear-gradient(135deg,rgba(139,92,246,0.15),rgba(109,40,217,0.08))',
                modes: LEARN_ALL, kind: 'hub' },
            { id: 'scholar', emoji: '🎓', title: 'Bitcoin Scholar',
                desc: 'Certification on Bitcoin properties and economics. +2,100 XP, not limited by the daily cap.',
                color: '#f7931a', bg: 'linear-gradient(135deg,rgba(247,147,26,0.12),rgba(247,147,26,0.04))',
                modes: LEARN_ALL, kind: 'cert', arg: 'properties' },
            { id: 'protocol', emoji: '🛠️', title: 'Bitcoin Protocol Expert',
                desc: 'Certification on Bitcoin technical mechanics. +2,100 XP, not limited by the daily cap.',
                color: '#3b82f6', bg: 'linear-gradient(135deg,rgba(59,130,246,0.15),rgba(59,130,246,0.05))',
                modes: LEARN_ALL, kind: 'cert', arg: 'technical' }
        ]
    };
    var BQ_EXPLORE_APPS = [
        { id: 'nacho', emoji: '🦌', title: 'Nacho Mode', desc: 'AI Bitcoin tutor — ask anything, take quizzes, learn by chatting', modes: LEARN_ALL, kind: 'fn', arg: 'enterNachoMode' },
        { id: 'pop', emoji: '🕹️', title: 'Proof of Play', desc: 'Bitcoin gaming hub — Arcade, trivia & PVP battles', modes: LEARN_LATER, kind: 'pop' },
        { id: 'forum', emoji: '🗣️', title: 'Pleb Talk', desc: 'Community forum — discuss Bitcoin topics with fellow stackers', modes: LEARN_LATER, kind: 'go', arg: 'forum' },
        { id: 'market', emoji: '⚡', title: 'Lightning Mart', desc: 'Peer-to-peer marketplace — buy & sell goods for sats', modes: LEARN_LATER, kind: 'go', arg: 'marketplace' },
        { id: 'irl', emoji: '🤝', title: 'IRL Sync', desc: 'Find or host local Bitcoin meetups near you', modes: LEARN_LATER, kind: 'go', arg: 'irl-sync' },
        { id: 'beats', emoji: '🎵', title: 'Bitcoin Beats', desc: 'Community music player — Bitcoin-themed tracks & beats', modes: LEARN_LATER, kind: 'go', arg: 'bitcoin-beats' },
        { id: 'tv', emoji: '📺', title: 'Timechain TV', desc: '21 channels of Bitcoin video — free-to-air, always on', modes: LEARN_ALL, kind: 'go', arg: 'timechain-tv' },
        { id: 'pow', emoji: '👟', title: 'Proof of Walk', desc: 'Earn XP for real-world steps — connect Strava to stack sats', modes: LEARN_LATER, kind: 'fn', arg: 'showProofOfWalk' },
        { id: 'wallet', emoji: '⚡', title: 'Wallet', desc: 'Connect a Lightning wallet to send and receive sats', modes: LEARN_ALL, kind: 'go', arg: 'wallet', wide: true }
    ];
    // Display catalog only. Earning never reads this map.
    var BQ_EXPERIENCE_MODES = [
        { id: 'lite', emoji: '📖', name: 'Lite', label: '📖 Lite', desc: 'Just the learning. Games, badges and leaderboards are hidden, but your XP and badges still count and show normally when you switch modes.', toast: '📖 Lite activated' },
        { id: 'beginner', emoji: '🌱', name: 'Guided', label: '🌱 Guided', desc: 'A calm start with the essentials and a few extras.', toast: '🌱 Guided activated' },
        { id: 'intermediate', emoji: '📘', name: 'Balanced', label: '📘 Balanced', desc: 'Most features, fewer popups.', toast: '📘 Balanced activated' },
        { id: 'advanced', emoji: '🔥', name: 'Everything', label: '🔥 Everything', desc: 'Every app, game and event.', toast: '🔥 Everything activated' }
    ];
    var BQ_MODES = ['lite', 'beginner', 'intermediate', 'advanced'];
    var MODE_BE = ['intermediate', 'advanced'];
    var MODE_E = ['advanced'];
    var MODE_GBE = LEARN_MODES;
    var BQ_SURFACES = [
        { id: 'topics', selector: '#channelList, #homeLearnBrowse', modes: LEARN_ALL, reach: 'home' },
        { id: 'search', selector: '#searchBtn, #menuSearchBtn', modes: LEARN_ALL, reach: 'home' },
        { id: 'learn', modes: LEARN_ALL, reach: 'menu', render: 'renderDesktopLearnMenu' },
        { id: 'brandNew', modes: LEARN_ALL, reach: 'menu' },
        { id: 'firstPurchase', modes: LEARN_ALL, reach: 'menu' },
        { id: 'learningQuests', modes: LEARN_ALL, reach: 'menu' },
        { id: 'trails', modes: LEARN_ALL, reach: 'menu', guide: { section: 'start', icon: '🗺️', iconBg: 'rgba(34,197,94,0.12)', title: "Nacho's Trails", desc: 'Guided learning paths — Meadow, Mountain, and Summit.', tagClass: 'tag-new', tagText: 'Recommended path', action: "minimizeGuide();setTimeout(function(){go('trails')},300)" } },
        { id: 'channels', modes: LEARN_ALL, reach: 'home', guide: { section: 'start', icon: '📖', iconBg: 'rgba(247,147,26,0.12)', title: 'Read Channels', desc: 'Read curated Bitcoin content. Each channel earns XP.', tagClass: 'tag-start', tagText: 'Your main activity', action: 'goHome()' } },
        { id: 'nacho', modes: LEARN_ALL, reach: 'menu', guide: { section: 'start', icon: '🦌', iconBg: 'rgba(234,179,8,0.12)', title: 'Ask Nacho Anything', desc: 'AI Bitcoin tutor — ask anything, get quizzed, track progress.', tagClass: 'tag-start', tagText: 'Always available', action: "minimizeGuide();setTimeout(function(){if(typeof enterNachoMode==='function')enterNachoMode()},300)" } },
        { id: 'scholar', modes: LEARN_ALL, reach: 'menu', guide: { section: 'more', icon: '🎓', iconBg: 'rgba(168,85,247,0.12)', title: 'Scholar Certification', desc: 'Read all topics and pass the exam to earn your certification.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof go==='function'){go('scholar')}},300)" } },
        { id: 'protocol', modes: LEARN_ALL, reach: 'menu' },
        { id: 'dailyQuests', modes: LEARN_ALL, reach: 'menu', guide: { section: 'daily', icon: '⚔️', iconBg: 'rgba(234,179,8,0.12)', title: 'Quests', desc: 'Quiz, Trivia, and Poll quests — test your knowledge and earn XP!', tagClass: 'tag-earn', tagText: '+50 XP each', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof showQuestHub==='function')showQuestHub()},300)" } },
        { id: 'trifecta', selector: '#todayTrifectaBtn', modes: LEARN_ALL, reach: 'tile' },
        { id: 'quiz', modes: LEARN_ALL, reach: 'tile' },
        { id: 'trivia', modes: LEARN_ALL, reach: 'tile' },
        { id: 'spin', selector: '#nqSpinBtn', modes: MODE_BE, reach: 'tile', guide: { section: 'daily', icon: '🎡', iconBg: 'rgba(99,102,241,0.12)', title: 'Daily Spin', desc: 'Spin once daily for tickets, XP, or rare prizes.', tagClass: 'tag-earn', tagText: '+XP daily', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();if(typeof showSpinWheel==='function'){minimizeGuide();showSpinWheel();}" } },
        { id: 'spinBanner', selector: '#dailySpinBanner', modes: MODE_E, reach: 'banner' },
        { id: 'tctvWatch', selector: '#tctvWatchBtn', modes: LEARN_ALL, reach: 'tile' },
        { id: 'tv', modes: LEARN_ALL, reach: 'menu', guide: { section: 'apps', icon: '📺', iconBg: 'rgba(99,102,241,0.12)', title: 'Timechain TV', desc: '21 channels of curated Bitcoin video, plus the music station.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof go==='function'){go('timechain-tv')}},300)" } },
        { id: 'pricePrediction', selector: '#todayPredictBtn', modes: MODE_BE, reach: 'tile', guide: { section: 'daily', icon: '📈', iconBg: 'rgba(34,197,94,0.12)', title: 'Price Predictions', desc: "Predict tomorrow's BTC price. Earn XP if right.", tagClass: 'tag-earn', tagText: '+XP if right', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();if(typeof showPricePrediction==='function'){minimizeGuide();showPricePrediction();}" } },
        { id: 'sayHi', selector: '#sayHiBtn', modes: MODE_BE, reach: 'tile' },
        { id: 'flex', selector: '#todayFlexBtn', modes: MODE_BE, reach: 'tile' },
        { id: 'todayCounter', selector: '#todayDoneCount', modes: LEARN_ALL, reach: 'home' },
        { id: 'moreQuests', selector: '#todayRaidLine, #todayMorePanel button:not(#todayStoryBtn)', modes: MODE_BE, reach: 'home' },
        { id: 'moreQuestsShell', selector: '#todayFoldLine, #todayMorePanel', modes: MODE_GBE, reach: 'home' },
        { id: 'story', selector: '#nachoStoryBtn, #todayStoryBtn', modes: MODE_GBE, reach: 'home' },
        { id: 'xpMeter', selector: '#dailyXpMeter, #todayCard', modes: LEARN_ALL, reach: 'home' },
        { id: 'xpToasts', modes: LEARN_ALL, reach: 'flag', render: 'showToast' },
        { id: 'favorStrip', selector: '#todayFavorStrip', modes: MODE_GBE, reach: 'home' },
        { id: 'favorFloat', modes: MODE_BE, reach: 'float', render: '_sfUpdateFloat' },
        { id: 'favorBanner', modes: MODE_E, reach: 'banner', render: 'renderHomeBanner' },
        { id: 'favorOverlay', modes: MODE_E, reach: 'banner', render: '_showWinnerCelebration' },
        { id: 'cipherPrompts', modes: MODE_BE, reach: 'nook', render: 'showQuestHub' },
        { id: 'ciphers', modes: MODE_BE, reach: 'nook' },
        { id: 'keys', modes: MODE_BE, reach: 'nook' },
        { id: 'gifting', modes: MODE_BE, reach: 'nook' },
        { id: 'inventoryExplainer', modes: MODE_BE, reach: 'nook' },
        { id: 'invite', selector: '#inviteCard, #homeInvitesTile', modes: MODE_GBE, reach: 'home' },
        { id: 'inviteGuest', selector: '#inviteGuestPill, #todayInviteGuest, #inviteGuest', modes: MODE_BE, reach: 'home' },
        { id: 'chat', selector: '#chatOverlayBtn', modes: MODE_GBE, reach: 'home', guide: { section: 'more', icon: '🌍', iconBg: 'rgba(236,72,153,0.12)', title: 'Global Chat', desc: 'Live chat with the community — messages, DMs, GIFs, reactions.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();if(typeof toggleChatOverlay==='function'){minimizeGuide();toggleChatOverlay();}" } },
        { id: 'ggPosts', selector: '#chatTabAnnouncements', modes: MODE_BE, reach: 'chat' },
        { id: 'chatShoutouts', modes: MODE_BE, reach: 'chat', render: 'renderChatMessages' },
        { id: 'badges', modes: MODE_GBE, reach: 'flag', render: 'showBadgeToast' },
        { id: 'leaderboard', modes: MODE_GBE, reach: 'menu', guide: { section: 'more', icon: '🏆', iconBg: 'rgba(168,85,247,0.12)', title: 'Leaderboard', desc: 'Compete with other learners. Rise from Normie to Whale.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof toggleLeaderboard==='function')toggleLeaderboard()},300)" } },
        { id: 'lbFloat', selector: '#lbFloatBtn', modes: MODE_E, reach: 'float' },
        { id: 'raidBoss', selector: '#raidBossHomeCard', modes: MODE_E, reach: 'home' },
        { id: 'dailyChallenge', selector: '#dailyChallengeCard', modes: MODE_BE, reach: 'home', guide: { section: 'daily', icon: '🎯', iconBg: 'rgba(139,92,246,0.12)', title: 'Daily Challenges', desc: 'Complete tasks each day for bonus XP.', tagClass: 'tag-earn', tagText: '+Bonus XP', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof showQuestModal==='function')showQuestModal()},300)" } },
        { id: 'hotTopics', selector: '#hotTopicsSectionWrapper, #hotTopicsSection', modes: MODE_BE, reach: 'home' },
        { id: 'quote', selector: '#quoteOfDay', modes: MODE_E, reach: 'home' },
        { id: 'dailyChannel', selector: '#dailyChannel', modes: MODE_E, reach: 'home' },
        { id: 'donate', selector: '#donateSection', modes: MODE_E, reach: 'home' },
        { id: 'activityTicker', selector: '#activity-ticker', modes: MODE_E, reach: 'home' },
        { id: 'notifications', modes: LEARN_ALL, reach: 'home', render: 'showNotifications' },
        { id: 'pvpLobby', modes: MODE_BE, reach: 'flag', render: 'showSheet' },
        { id: 'wallet', modes: LEARN_ALL, reach: 'menu', guide: { section: 'start', icon: '👛', iconBg: 'rgba(247,147,26,0.08)', title: 'Set Up Your Wallet', desc: 'Add a Lightning address to receive and send sats.', tagClass: 'tag-earn', tagText: 'Receive sats', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof go==='function'){go('wallet')}},300)" } },
        { id: 'satsClaim', modes: LEARN_ALL, reach: 'menu', guide: { section: 'more', icon: '₿', iconBg: 'rgba(247,147,26,0.12)', title: 'Earn Real Bitcoin', desc: 'Redeem points for sats via Lightning. Learn, earn, stack.', tagClass: 'tag-earn', tagText: 'XP → Sats', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof showSettingsPage==='function'){showSettingsPage('sats')}else if(typeof showSettings==='function'){showSettings()}},300)" } },
        { id: 'plebShop', modes: MODE_BE, reach: 'nook' },
        { id: 'nachoCloset', selector: '#nachoClosetBtn', modes: MODE_BE, reach: 'home' },
        { id: 'aiTools', modes: MODE_GBE, reach: 'menu' },
        { id: 'metrics', modes: MODE_GBE, reach: 'menu', guide: { section: 'more', icon: '📊', iconBg: 'rgba(59,130,246,0.12)', title: 'Bitcoin Dashboard', desc: 'Live price, top indicators, mempool, and cycle signals.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof toggleDashboard==='function')toggleDashboard()},300)" } },
        { id: 'aiFloat', selector: '#aiToolsBtn', modes: MODE_E, reach: 'float' },
        { id: 'metricsFloat', selector: '#dashboardFloatBtn', modes: MODE_E, reach: 'float' },
        { id: 'proofOfPlay', modes: MODE_BE, reach: 'menu', guide: { section: 'apps', icon: '🕹️', iconBg: 'rgba(239,68,68,0.12)', title: 'Proof of Play', desc: 'Bitcoin gaming hub — Arcade, trivia, and PVP battles.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof enterProofOfPlay==='function')enterProofOfPlay()},300)" } },
        { id: 'pvp', modes: MODE_BE, reach: 'menu', guide: { section: 'apps', icon: '⚔️', iconBg: 'rgba(239,68,68,0.12)', title: 'PVP Battles', desc: 'Real-time 1v1 Bitcoin trivia battles against other players.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof enterPVPMode==='function')enterPVPMode()},300)" } },
        { id: 'forum', modes: MODE_BE, reach: 'menu', guide: { section: 'apps', icon: '💬', iconBg: 'rgba(59,130,246,0.12)', title: 'Pleb Talk', desc: 'Community discussion board for Bitcoin topics and debates.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){go('forum')},300)" } },
        { id: 'marketplace', modes: MODE_BE, reach: 'menu', guide: { section: 'apps', icon: '🛒', iconBg: 'rgba(250,204,21,0.12)', title: 'Lightning Mart', desc: 'Buy and sell goods using Lightning payments.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){go('marketplace')},300)" } },
        { id: 'irl', modes: MODE_BE, reach: 'menu', guide: { section: 'apps', icon: '🤝', iconBg: 'rgba(34,197,94,0.12)', title: 'IRL Sync', desc: 'Find and organize real-life Bitcoin meetups near you.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){go('irl-sync')},300)" } },
        { id: 'spend', modes: MODE_BE, reach: 'menu' },
        { id: 'beats', modes: MODE_BE, reach: 'menu', guide: { section: 'apps', icon: '🎵', iconBg: 'rgba(168,85,247,0.12)', title: 'Bitcoin Beats', desc: 'Community music player with uploads, likes, and artist pages.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){go('bitcoin-beats')},300)" } },
        { id: 'proofOfWalk', modes: MODE_BE, reach: 'menu', guide: { section: 'daily', icon: '👟', iconBg: 'rgba(252,76,2,0.12)', title: 'Proof of Walk', desc: 'Connect Strava to earn 50 pts per km walked, run, or hiked.', tagClass: 'tag-earn', tagText: 'Max 2,100 pts/day', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();if(typeof showProofOfWalk==='function')showProofOfWalk()" } },
        { id: 'earnGuide', modes: LEARN_ALL, reach: 'guide' },
        { id: 'patchNotes', modes: LEARN_ALL, reach: 'guide' },
        { id: 'settings', modes: LEARN_ALL, reach: 'home' },
        { id: 'homeModeBar', selector: '#bqHomeModeBar', modes: LEARN_ALL, reach: 'home' },
        { id: 'meetup', modes: MODE_BE, reach: 'menu' },
        { id: 'referral', modes: MODE_GBE, reach: 'home' },
        { id: 'buddy', modes: MODE_BE, reach: 'menu' },
        { id: 'progressRings', selector: '#progressRings', modes: MODE_E, reach: 'home' },
        { id: 'explorationMap', selector: '#explorationMap', modes: MODE_E, reach: 'home' },
        { id: 'continueReading', selector: '#continueReading', modes: MODE_BE, reach: 'home' },
        { id: 'featuredOn', selector: '#featuredOnSection', modes: ['lite', 'beginner', 'advanced'], reach: 'home' },
        { id: 'introVideo', selector: '#introVideoSection', modes: ['lite', 'beginner', 'advanced'], reach: 'home' },
        { id: 'countryUsers', selector: '#countryUsersSection', modes: ['lite', 'beginner', 'advanced'], reach: 'home' },
        { id: 'aiNacho', modes: LEARN_ALL, reach: 'guide', guide: { section: 'apps', icon: '🦌', iconBg: 'rgba(247,147,26,0.12)', title: 'AI Nacho Mode', desc: 'Your Bitcoin-savvy AI tutor powered by archive knowledge.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof toggleNachoMode==='function')toggleNachoMode()},300)" } },
        { id: 'lightningTip', modes: MODE_E, reach: 'guide', guide: { section: 'more', icon: '⚡', iconBg: 'rgba(250,204,21,0.12)', title: 'Lightning Tipping', desc: 'Set up your Lightning wallet to send and receive tips.', action: "sessionStorage.setItem('btc_return_guide','1');showGuideReturnBtn();minimizeGuide();setTimeout(function(){if(typeof go==='function'){go('lightning')}},300)" } },
        { id: 'confetti', modes: MODE_E, reach: 'flag', render: 'launchConfetti' },
        { id: 'banners', modes: MODE_E, reach: 'banner' }
    ];
    var BQ_MODE_FEATURES = {};
    BQ_SURFACES.forEach(function (row) { BQ_MODE_FEATURES[row.id] = row.modes; });
    BQ_MODE_FEATURES.favor = MODE_GBE;
    function bqNormalizeExperienceMode(mode) {
        var m = mode;
        if (m == null || m === '') {
            try { m = (typeof win.getExperienceMode === 'function' && win.getExperienceMode()) || ''; } catch (e) { m = ''; }
            if (!m) {
                try { m = win.localStorage && win.localStorage.getItem('btc_experience_mode'); } catch (e2) {}
            }
        }
        m = String(m || '').toLowerCase();
        if (m === 'lite' || m === 'beginner' || m === 'intermediate' || m === 'advanced') return m;
        return 'advanced';
    }
    function bqModeAllows(featureKey, mode) {
        var key = String(featureKey || '');
        var m = bqNormalizeExperienceMode(mode);
        for (var i = 0; i < BQ_SURFACES.length; i++) {
            if (BQ_SURFACES[i].id === key) return BQ_SURFACES[i].modes.indexOf(m) !== -1;
        }
        var allowed = BQ_MODE_FEATURES[key];
        if (!allowed) return true;
        return allowed.indexOf(m) !== -1;
    }
    function bqGuideCards(mode) {
        var m = bqNormalizeExperienceMode(mode);
        var groups = { start: [], daily: [], apps: [], more: [] };
        for (var i = 0; i < BQ_SURFACES.length; i++) {
            var row = BQ_SURFACES[i];
            if (!row.guide || row.modes.indexOf(m) === -1) continue;
            var section = row.guide.section || 'more';
            if (!groups[section]) groups[section] = [];
            groups[section].push(row.guide);
        }
        return groups;
    }
    function bqEnsureSurfaceStyles() {
        if (typeof document === 'undefined' || document.getElementById('bqSurfaceStyles')) return;
        var style = document.createElement('style');
        style.id = 'bqSurfaceStyles';
        style.textContent = 'body.bq-invite-off #inviteCard,body.bq-invite-off #homeInvitesTile,body.bq-invite-off #inviteGuestPill,body.bq-invite-off #todayInviteGuest{display:none!important}'
            + 'body.bq-invite-min #inviteBody,body.bq-invite-min #inviteGuest,body.bq-invite-min #inviteGuestPill,body.bq-invite-min #todayInviteGuest{display:none!important}'
            + 'body.bq-invite-min #inviteCard[data-show="1"] #invitePill{display:inline-flex!important}';
        document.head.appendChild(style);
    }
    function bqMarkMoreChild(el, more) {
        if (!el || !more || el.parentNode !== more || el._bqMoreMarked) return;
        el._bqMoreNext = el.nextSibling || null;
        el._bqMoreMarked = true;
    }
    function bqRestoreMoreChild(el, more) {
        if (!el || !more || !el._bqMoreMarked || el.parentNode === more) return;
        var ref = el._bqMoreNext;
        if (ref && ref.parentNode === more) more.insertBefore(el, ref);
        else more.appendChild(el);
    }
    function bqParkBefore(el, anchor) {
        if (!el || !anchor || !anchor.parentNode) return;
        if (el.parentNode === anchor.parentNode && el.nextSibling === anchor) return;
        anchor.parentNode.insertBefore(el, anchor);
    }
    // Lite hides the whole More block, including the button. Guided hides the
    // same block and keeps Your Quest Begins on the page.
    function bqApplyHomeMoreQuiet(mode) {
        if (typeof document === 'undefined') return;
        var more = document.getElementById('homeMore');
        var btn = document.getElementById('homeMoreToggle');
        var quest = document.getElementById('questGuideBanner');
        var intro = document.getElementById('introVideoSection');
        var today = document.getElementById('todayCard');
        var quiet = mode === 'lite' || mode === 'beginner';
        if (more && quest) bqMarkMoreChild(quest, more);
        if (more && intro) bqMarkMoreChild(intro, more);
        if (!quiet) {
            if (more && quest) bqRestoreMoreChild(quest, more);
            if (more && intro && !win._forceIntroVideo) bqRestoreMoreChild(intro, more);
            if (quest) quest.removeAttribute('data-quest-kept');
            if (more) {
                more.style.removeProperty('display');
                more.removeAttribute('data-home-more-quiet');
            }
            if (btn) {
                btn.style.removeProperty('display');
                btn.removeAttribute('data-home-more-quiet');
                btn.removeAttribute('aria-hidden');
            }
            return;
        }
        if (mode === 'beginner' && quest && today) {
            bqParkBefore(quest, today);
            if (quest.style && quest.style.removeProperty) quest.style.removeProperty('display');
            quest.removeAttribute('data-em-hidden');
            quest.setAttribute('data-quest-kept', '1');
        } else if (quest && more) {
            bqRestoreMoreChild(quest, more);
            quest.removeAttribute('data-quest-kept');
        }
        if (intro && more && !win._forceIntroVideo) bqRestoreMoreChild(intro, more);
        if (more) {
            more.hidden = true;
            more.setAttribute('data-home-more-quiet', mode);
            more.style.setProperty('display', 'none', 'important');
        }
        if (btn) {
            btn.setAttribute('data-home-more-quiet', mode);
            btn.setAttribute('aria-hidden', 'true');
            btn.style.setProperty('display', 'none', 'important');
        }
    }
    function bqApplyExperienceSurfaces(mode) {
        if (typeof document === 'undefined') return bqNormalizeExperienceMode(mode);
        var m = bqNormalizeExperienceMode(mode);
        bqEnsureSurfaceStyles();
        document.body.classList.remove('bq-mode-lite', 'bq-mode-beginner', 'bq-mode-intermediate', 'bq-mode-advanced');
        document.body.classList.add('bq-mode-' + m);
        document.body.classList.toggle('bq-invite-off', m === 'lite');
        document.body.classList.toggle('bq-invite-min', m === 'beginner');
        var hidden = {};
        for (var i = 0; i < BQ_SURFACES.length; i++) {
            var row = BQ_SURFACES[i];
            if (!row.selector || row.modes.indexOf(m) !== -1) continue;
            document.querySelectorAll(row.selector).forEach(function (el) {
                if (el.id === 'introVideoSection' && win._forceIntroVideo) {
                    el.style.removeProperty('display');
                    el.removeAttribute('data-em-hidden');
                    el.removeAttribute('data-simplified-hidden');
                    return;
                }
                hidden[el] = true;
                el.setAttribute('data-em-hidden', m);
                el.style.setProperty('display', 'none', 'important');
                if (el.id === 'introVideoSection') el.setAttribute('data-simplified-hidden', '1');
            });
        }
        document.querySelectorAll('[data-em-hidden]').forEach(function (el) {
            var still = false;
            for (var s = 0; s < BQ_SURFACES.length; s++) {
                var surf = BQ_SURFACES[s];
                if (!surf.selector || surf.modes.indexOf(m) !== -1) continue;
                if (el.matches && el.matches(surf.selector)) { still = true; break; }
            }
            if (!still) {
                el.style.removeProperty('display');
                el.removeAttribute('data-em-hidden');
                if (el.id === 'introVideoSection') el.removeAttribute('data-simplified-hidden');
            }
        });
        bqApplyHomeMoreQuiet(m);
        if (typeof win._paintTodayCard === 'function') { try { win._paintTodayCard({ tilesOnly: true }); } catch (eTc) {} }
        return m;
    }
    function bqHiddenExploreAppCount(mode) {
        var m = bqNormalizeExperienceMode(mode);
        var hidden = 0;
        for (var i = 0; i < BQ_EXPLORE_APPS.length; i++) {
            var modes = BQ_EXPLORE_APPS[i].modes || [];
            if (modes.indexOf(m) === -1) hidden++;
        }
        return hidden;
    }
    function bqExperienceModeMeta(mode) {
        var m = bqNormalizeExperienceMode(mode);
        for (var i = 0; i < BQ_EXPERIENCE_MODES.length; i++) {
            if (BQ_EXPERIENCE_MODES[i].id === m) return BQ_EXPERIENCE_MODES[i];
        }
        return BQ_EXPERIENCE_MODES[3];
    }
    // Player-facing lines. Each group follows real surface modes.
    // Hand-written notes cover earning, which the registry does not describe.
    var MODE_BRIEF_GROUPS = [
        { key: 'learn', surfaces: ['topics', 'nacho', 'dailyQuests', 'scholar'], on: 'Topics, quests, and Nacho', off: 'Topics, quests, and Nacho' },
        { key: 'today', surfaces: ['trifecta'], on: 'Quiz, trivia, and poll', off: 'Quiz, trivia, and poll' },
        { key: 'tv', surfaces: ['tv', 'tctvWatch'], on: 'Timechain TV and its music', off: 'Timechain TV' },
        { key: 'wallet', surfaces: ['wallet', 'satsClaim'], on: 'Wallet and the sats claim', off: 'Wallet and the sats claim' },
        { key: 'chat', surfaces: ['chat'], on: 'Global Chat', off: 'Global Chat' },
        { key: 'badges', surfaces: ['badges'], on: 'Badge list and badge popups', off: 'Badge list and badge popups' },
        { key: 'favorStrip', surfaces: ['favorStrip'], on: "Satoshi's Favor strip", off: "Satoshi's Favor strip" },
        { key: 'story', surfaces: ['story'], on: "Nacho's story", off: "Nacho's story" },
        { key: 'spin', surfaces: ['spin'], on: 'Daily spin', off: 'Daily spin' },
        { key: 'games', surfaces: ['proofOfPlay', 'pvp', 'forum', 'beats', 'proofOfWalk'], on: 'Games, forum, and extra apps', off: 'Games, forum, and extra apps' },
        { key: 'leaderboard', surfaces: ['leaderboard'], on: 'Leaderboard', off: 'Leaderboard' },
        { key: 'social', surfaces: ['sayHi', 'flex', 'pricePrediction'], on: 'Say hi, Flex, and price guesses', off: 'Say hi, Flex, and price guesses' },
        { key: 'moreQuests', surfaces: ['moreQuests'], on: 'More quests, including Nook', off: 'More quests panel' },
        { key: 'favorFloat', surfaces: ['favorFloat'], on: 'Favor button while you browse', off: 'Favor button while you browse' },
        { key: 'dailyChallenge', surfaces: ['dailyChallenge'], on: 'Daily challenge card', off: 'Daily challenge card' },
        { key: 'hotTopics', surfaces: ['hotTopics'], on: 'Hot topics', off: 'Hot topics' },
        { key: 'shop', surfaces: ['plebShop', 'nachoCloset'], on: 'Pleb Shop and Nacho closet', off: 'Pleb Shop and Nacho closet' },
        { key: 'gg', surfaces: ['ggPosts', 'chatShoutouts'], on: 'Badge posts and shoutouts in chat', off: 'Badge posts and shoutouts in chat' },
        { key: 'spinBanner', surfaces: ['spinBanner'], on: 'Daily spin banner', off: 'Daily spin banner' },
        { key: 'favorBanner', surfaces: ['favorBanner', 'favorOverlay'], on: 'Favor banners and winner popups', off: 'Favor banners and winner popups' },
        { key: 'raid', surfaces: ['raidBoss'], on: 'Raid boss card', off: 'Raid boss card' },
        { key: 'extras', surfaces: ['quote', 'donate', 'activityTicker'], on: 'Quote, donate, and the activity ticker', off: 'Quote, donate, and the activity ticker' },
        { key: 'floats', surfaces: ['aiFloat', 'metricsFloat', 'lbFloat'], on: 'Shortcut buttons for AI, metrics, and rank', off: 'Shortcut buttons for AI, metrics, and rank' }
    ];
    var MODE_QUIETER = { beginner: 'lite', intermediate: 'beginner', advanced: 'intermediate' };
    var MODE_ON_ORDER = ['learn', 'today', 'tv', 'wallet', 'chat', 'badges', 'favorStrip', 'story', 'spin', 'games', 'leaderboard', 'social', 'moreQuests', 'favorFloat', 'dailyChallenge', 'hotTopics', 'shop', 'gg', 'spinBanner', 'favorBanner', 'raid', 'extras', 'floats'];
    var MODE_OFF_ORDER = ['badges', 'leaderboard', 'games', 'chat', 'spin', 'favorBanner', 'raid', 'gg', 'shop', 'social', 'moreQuests', 'extras', 'floats', 'spinBanner', 'favorStrip', 'hotTopics'];
    function bqBriefRank(order, key) {
        var i = order.indexOf(key);
        return i === -1 ? 100 : i;
    }
    function bqBriefGroupOn(group, mode) {
        for (var i = 0; i < group.surfaces.length; i++) {
            if (!bqModeAllows(group.surfaces[i], mode)) return false;
        }
        return true;
    }
    function bqModeBrief(mode) {
        var m = bqNormalizeExperienceMode(mode);
        var meta = bqExperienceModeMeta(m);
        var quieter = MODE_QUIETER[m] || '';
        var on = [];
        var off = [];
        var fresh = [];
        for (var i = 0; i < MODE_BRIEF_GROUPS.length; i++) {
            var group = MODE_BRIEF_GROUPS[i];
            if (bqBriefGroupOn(group, m)) {
                on.push(group);
                if (!quieter || !bqBriefGroupOn(group, quieter)) fresh.push(group);
            } else off.push(group);
        }
        fresh.sort(function (a, b) { return bqBriefRank(MODE_ON_ORDER, a.key) - bqBriefRank(MODE_ON_ORDER, b.key); });
        on.sort(function (a, b) { return bqBriefRank(MODE_ON_ORDER, a.key) - bqBriefRank(MODE_ON_ORDER, b.key); });
        off.sort(function (a, b) { return bqBriefRank(MODE_OFF_ORDER, a.key) - bqBriefRank(MODE_OFF_ORDER, b.key); });
        var includedGroups = fresh.slice(0, 3);
        var c;
        for (c = 0; includedGroups.length < 3 && c < on.length; c++) {
            if (includedGroups.indexOf(on[c]) === -1) includedGroups.push(on[c]);
        }
        var hiddenGroups = off.slice(0, 3);
        var included = includedGroups.map(function (g) { return g.on; });
        var hidden = hiddenGroups.map(function (g) { return g.off; });
        if (!included.length) included = ['Topics, quests, and Nacho'];
        if (!hidden.length) hidden = ['Nothing is hidden'];
        while (included.length + hidden.length > 6) {
            if (hidden.length > 1) hidden.pop();
            else if (included.length > 2) included.pop();
            else break;
        }
        var notes = [
            'You still earn XP, badges, Favor and streaks in the background in every mode',
            'You can switch anytime from the control at the top of home, the mode chip next to your XP meter, or Settings'
        ];
        if (m === 'lite') {
            notes.push('XP and the XP-to-sats claim stay, and XP shows in notifications with how you earned it');
            notes.push('You stay ranked; leaderboards are just hidden');
        }
        return {
            id: m,
            emoji: meta.emoji,
            name: meta.name,
            label: meta.label,
            summary: meta.desc,
            included: included,
            hidden: hidden,
            notes: notes
        };
    }
    function bqStoredExperienceMode() {
        var stored = '';
        try { stored = (typeof localStorage !== 'undefined' && localStorage.getItem('btc_experience_mode')) || ''; } catch (e) {}
        if (stored !== 'lite' && stored !== 'beginner' && stored !== 'intermediate' && stored !== 'advanced') return '';
        return stored;
    }
    function appendModeBrief(details, brief) {
        var list = document.createElement('ul');
        brief.included.forEach(function (line) {
            var li = document.createElement('li');
            li.textContent = 'On: ' + line;
            list.appendChild(li);
        });
        brief.hidden.forEach(function (line) {
            var li = document.createElement('li');
            li.textContent = line === 'Nothing is hidden' ? line : ('Hidden: ' + line);
            list.appendChild(li);
        });
        details.appendChild(list);
        var notes = document.createElement('ul');
        brief.notes.forEach(function (line) {
            var li = document.createElement('li');
            li.textContent = line;
            notes.appendChild(li);
        });
        details.appendChild(notes);
    }
    function bqEnsurePickerStyles() {
        if (typeof document === 'undefined' || document.getElementById('bqModePickerStyles')) return;
        var style = document.createElement('style');
        style.id = 'bqModePickerStyles';
        style.textContent = '.bq-mode-option{margin:0 0 8px;}'
            + '.bq-mode-option>button{display:block;width:100%;text-align:left;min-height:44px;padding:12px;border-radius:12px;border:2px solid var(--border,#334155);background:var(--bg,#020617);color:var(--heading,#f8fafc);font-family:inherit;font-size:16px;line-height:1.35;cursor:pointer;}'
            + '.bq-mode-option>button[aria-pressed="true"]{border-color:var(--accent,#f7931a);}'
            + '.bq-mode-option .bq-mode-name{font-weight:800;font-size:16px;color:var(--heading,#f8fafc);}'
            + '.bq-mode-keep-note{margin:10px 0 0;padding:10px 12px;border-radius:10px;background:rgba(34,197,94,0.10);border:1px solid rgba(34,197,94,0.35);color:var(--text,#e2e8f0);font-size:14px;line-height:1.4;}'
            + '.bq-mode-option .bq-mode-summary{margin-top:4px;font-size:14px;font-weight:500;color:#94a3b8;}'
            + '.bq-mode-option,.bq-mode-option ul,.bq-mode-option li{text-align:left;}'
            + '.bq-mode-option .bq-mode-flag{font-weight:700;color:var(--accent,#f7931a);}'
            + '.bq-mode-option details{margin-top:4px;}'
            + '.bq-mode-option summary{min-height:44px;display:flex;align-items:center;padding:8px 12px;font-size:14px;font-weight:800;cursor:pointer;color:var(--accent,#f7931a);}'
            + '.bq-mode-option li{font-size:13px;line-height:1.4;margin:0 0 6px;color:var(--text,#e2e8f0);}'
            + '.bq-mode-option ul{margin:0 0 8px;padding:0 12px 0 28px;}'
            + '.bq-mode-card-grid{display:block;}'
            + '@media (max-width:360px){.bq-mode-option .bq-mode-summary,.bq-mode-option li{font-size:12px;}}';
        document.head.appendChild(style);
    }
    function bqFillModePicker(container, opts) {
        if (!container) return;
        bqEnsurePickerStyles();
        var options = opts || {};
        container.textContent = '';
        // ignoreStored: onboarding passes its own selection and tags the
        // recommended mode on its own, even after a default mode was saved.
        var stored = options.ignoreStored ? '' : bqStoredExperienceMode();
        var preselect = stored || options.preselect || 'beginner';
        if (preselect !== 'lite' && preselect !== 'beginner' && preselect !== 'intermediate' && preselect !== 'advanced') preselect = 'beginner';
        BQ_EXPERIENCE_MODES.forEach(function (meta) {
            var brief = bqModeBrief(meta.id);
            var block = document.createElement('div');
            block.className = 'bq-mode-option';
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-mode', meta.id);
            var on = stored ? stored === meta.id : preselect === meta.id;
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
            var name = document.createElement('div');
            name.className = 'bq-mode-name';
            name.textContent = meta.label;
            if (stored && on) {
                var current = document.createElement('span');
                current.className = 'bq-mode-flag';
                current.textContent = ' (current)';
                name.appendChild(current);
            } else if (options.ignoreStored ? meta.id === (options.recommended || 'beginner') : (on || meta.id === (options.recommended || 'beginner'))) {
                var rec = document.createElement('span');
                rec.className = 'bq-mode-flag';
                rec.textContent = options.recommended ? ' · Recommended for you' : ' · Recommended';
                btn.setAttribute('data-recommended', '1');
                name.appendChild(rec);
            }
            var summary = document.createElement('div');
            summary.className = 'bq-mode-summary';
            summary.textContent = brief.summary;
            btn.appendChild(name);
            btn.appendChild(summary);
            btn.addEventListener('click', function () {
                if (typeof options.onPick === 'function') options.onPick(meta.id);
            });
            var details = document.createElement('details');
            var sum = document.createElement('summary');
            sum.textContent = "What's included";
            details.appendChild(sum);
            appendModeBrief(details, brief);
            block.appendChild(btn);
            block.appendChild(details);
            container.appendChild(block);
        });
        var keep = document.createElement('p');
        keep.className = 'bq-mode-keep-note';
        keep.textContent = 'Your XP and badges count in every mode, Lite too. Switch modes anytime and they all show normally.';
        container.appendChild(keep);
    }
    // Mode quiz scoring. Each answer is 0, 1 or 2 (first, second, third choice).
    // Total 0-1 = Lite, 2-3 = Guided, 4-5 = Balanced, 6 = Everything.
    // Skipped questions count as 1. Display only; earning never reads this.
    function bqRecommendMode(answers) {
        var a = answers || [];
        var total = 0;
        for (var i = 0; i < 3; i++) {
            var v = a[i];
            total += (v === 0 || v === 1 || v === 2) ? v : 1;
        }
        if (total <= 1) return 'lite';
        if (total <= 3) return 'beginner';
        if (total <= 5) return 'intermediate';
        return 'advanced';
    }
    function bqEnsureHomeModeStyles() {
        if (typeof document === 'undefined' || document.getElementById('bqHomeModeStyles')) return;
        var style = document.createElement('style');
        style.id = 'bqHomeModeStyles';
        style.textContent = '#bqHomeModeBar{position:relative;z-index:2;box-sizing:border-box;width:100%;margin:0 0 12px;text-align:left;}'
            + '.bq-home-mode-heading{display:none;}'
            + '#bqHomeModeToggle{display:flex;box-sizing:border-box;width:100%;min-height:44px;padding:8px 12px;border-radius:12px;border:1px solid var(--border,#334155);background:var(--bg,#020617);color:var(--heading,#f8fafc);font-family:inherit;font-size:16px;font-weight:800;line-height:1.2;cursor:pointer;align-items:center;justify-content:space-between;gap:8px;text-align:left;}'
            + '#bqHomeModeToggle[aria-expanded="true"]{border-color:var(--accent,#f7931a);}'
            + '.bq-home-mode-kicker{font-size:12px;font-weight:800;letter-spacing:0.04em;text-transform:uppercase;color:#94a3b8;}'
            + '.bq-home-mode-toggle-label{flex:1 1 auto;min-width:0;text-align:right;}'
            + '#bqHomeModePanel{display:none;margin-top:8px;}'
            + '#bqHomeModeBar.is-open #bqHomeModePanel{display:block;}'
            + '#bqHomeModeSegments{display:flex;gap:6px;align-items:stretch;flex-direction:column;}'
            + '@media (min-width:720px){#bqHomeModeBar.is-open #bqHomeModeSegments{flex-direction:row;}}'
            + '.bq-home-mode-opt{flex:1 1 0;min-width:0;display:flex;flex-direction:column;}'
            + '.bq-home-mode-opt>button{display:block;width:100%;min-height:44px;padding:8px;border-radius:12px;border:1px solid var(--border,#334155);background:var(--bg,#020617);color:var(--heading,#f8fafc);font-family:inherit;font-size:14px;font-weight:800;line-height:1.25;cursor:pointer;text-align:left;}'
            + '.bq-home-mode-opt>button[aria-pressed="true"]{border:2px solid var(--accent,#f7931a);background:rgba(247,147,26,0.12);}'
            + '.bq-home-seg-top{display:flex;align-items:center;gap:4px;flex-wrap:wrap;}'
            + '.bq-home-seg-emoji{font-size:16px;line-height:1;}'
            + '.bq-home-seg-name{font-size:14px;font-weight:800;}'
            + '.bq-home-seg-flag{font-size:12px;font-weight:700;color:var(--accent,#f7931a);}'
            + '.bq-home-seg-summary{display:block;margin-top:4px;font-size:12px;font-weight:500;line-height:1.35;color:#94a3b8;}'
            + '.bq-home-mode-details{margin-top:4px;}'
            + '.bq-home-mode-details summary{min-height:44px;display:flex;align-items:center;padding:4px 2px;font-size:13px;font-weight:800;color:var(--accent,#f7931a);cursor:pointer;}'
            + '.bq-home-mode-opt ul,.bq-home-mode-opt li{text-align:left;}'
            + '.bq-home-mode-opt ul{margin:0 0 8px;padding:0 0 0 18px;}'
            + '.bq-home-mode-opt li{font-size:12px;line-height:1.4;margin:0 0 4px;color:var(--text,#e2e8f0);}'
            + '#bqHomeModeBar button:focus-visible,#bqHomeModeBar summary:focus-visible{outline:2px solid #f7931a;outline-offset:2px;}'
            + '@media (max-width:360px){.bq-home-seg-summary,.bq-home-mode-opt li{font-size:12px;}.bq-home-seg-name{font-size:13px;}}'
            + '[data-theme="light"] .bq-home-seg-summary{color:#475569;}';
        document.head.appendChild(style);
    }
    // Keep #main clear of the fixed .mobile-bar. Signed-in bars grow (username +
    // price + block + XP above Topics), so a fixed 76px pad left Experience clipped.
    function bqSyncMobileBarPad() {
        if (typeof document === 'undefined' || typeof window === 'undefined') return;
        var root = document.documentElement;
        if (!root || !root.style || !root.style.setProperty) return;
        if (window.innerWidth > 900) {
            root.style.removeProperty('--bq-mobile-bar-h');
            return;
        }
        var bar = document.querySelector('.mobile-bar');
        if (!bar) return;
        var cs = window.getComputedStyle ? window.getComputedStyle(bar) : null;
        if (cs && cs.display === 'none') {
            root.style.removeProperty('--bq-mobile-bar-h');
            return;
        }
        var h = Math.ceil(bar.getBoundingClientRect().height || bar.offsetHeight || 0);
        if (h < 40) return;
        // A few px of breathing room so Experience never kisses the header.
        root.style.setProperty('--bq-mobile-bar-h', (h + 8) + 'px');
    }
    function bqWatchMobileBarPad() {
        if (typeof document === 'undefined' || typeof window === 'undefined') return;
        if (window._bqMobileBarPadWatch) return;
        window._bqMobileBarPadWatch = true;
        bqSyncMobileBarPad();
        window.addEventListener('resize', bqSyncMobileBarPad);
        if (typeof MutationObserver === 'function') {
            var bar = document.querySelector('.mobile-bar');
            if (bar) {
                new MutationObserver(function () { bqSyncMobileBarPad(); }).observe(bar, {
                    childList: true, subtree: true, attributes: true, characterData: true
                });
            }
        }
        // Ranking paints the rich mobile user row a bit later.
        setTimeout(bqSyncMobileBarPad, 800);
        setTimeout(bqSyncMobileBarPad, 2500);
    }
    function bqHomeModeCollapsedKey() {
        return 'btc_experience_section_collapsed';
    }
    function bqReadHomeModeCollapsedPref() {
        try {
            return (typeof localStorage !== 'undefined' && localStorage.getItem(bqHomeModeCollapsedKey())) || '';
        } catch (e) { return ''; }
    }
    function bqWriteHomeModeCollapsedPref(collapsed) {
        try {
            if (typeof localStorage === 'undefined') return;
            localStorage.setItem(bqHomeModeCollapsedKey(), collapsed ? '1' : '0');
        } catch (e) {}
    }
    function bqHomeModeBarShouldOpen(container, hasChoice) {
        // First-time visitors (no stored mode) start closed so the title and
        // sign-up button show without scrolling. Returning users keep their
        // saved open/closed pref. The toggle still opens the list.
        if (container && container.classList && container.classList.contains('is-open')) return true;
        var pref = bqReadHomeModeCollapsedPref();
        if (pref === '0') return true;
        if (pref === '1') return false;
        return false;
    }
    function bqFillHomeModeBar(container, opts) {
        if (!container || typeof document === 'undefined') return;
        bqEnsurePickerStyles();
        bqEnsureHomeModeStyles();
        bqWatchMobileBarPad();
        bqSyncMobileBarPad();
        var options = opts || {};
        var effective = options.current || bqNormalizeExperienceMode();
        var stored = (typeof options.stored === 'string') ? options.stored : bqStoredExperienceMode();
        if (stored !== 'lite' && stored !== 'beginner' && stored !== 'intermediate' && stored !== 'advanced') stored = '';
        var hasChoice = !!stored;
        var open = bqHomeModeBarShouldOpen(container, hasChoice);
        container.textContent = '';
        container.setAttribute('aria-label', 'Experience Mode');
        var currentMeta = bqExperienceModeMeta(effective);
        var currentBrief = bqModeBrief(effective);
        var heading = document.createElement('div');
        heading.className = 'bq-home-mode-heading';
        heading.textContent = 'Experience';
        var toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.id = 'bqHomeModeToggle';
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.setAttribute('aria-controls', 'bqHomeModePanel');
        toggle.setAttribute('aria-label', 'Experience. Current mode ' + currentMeta.label + '. ' + (open ? 'Expanded' : 'Collapsed') + '. ' + currentBrief.summary);
        var kicker = document.createElement('span');
        kicker.className = 'bq-home-mode-kicker';
        kicker.textContent = 'Experience';
        var toggleLabel = document.createElement('span');
        toggleLabel.className = 'bq-home-mode-toggle-label';
        toggleLabel.textContent = hasChoice ? currentMeta.label : 'Choose a mode';
        var chev = document.createElement('span');
        chev.className = 'bq-home-mode-chevron';
        chev.setAttribute('aria-hidden', 'true');
        chev.textContent = open ? '▴' : '▾';
        toggle.appendChild(kicker);
        toggle.appendChild(toggleLabel);
        toggle.appendChild(chev);
        toggle.addEventListener('click', function () {
            var on = container.classList.toggle('is-open');
            toggle.setAttribute('aria-expanded', on ? 'true' : 'false');
            chev.textContent = on ? '▴' : '▾';
            if (hasChoice) bqWriteHomeModeCollapsedPref(!on);
        });
        var panel = document.createElement('div');
        panel.id = 'bqHomeModePanel';
        var segments = document.createElement('div');
        segments.id = 'bqHomeModeSegments';
        segments.setAttribute('role', 'radiogroup');
        segments.setAttribute('aria-label', 'Experience Mode');
        BQ_EXPERIENCE_MODES.forEach(function (meta) {
            var brief = bqModeBrief(meta.id);
            var block = document.createElement('div');
            block.className = 'bq-home-mode-opt';
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('data-mode', meta.id);
            btn.setAttribute('aria-pressed', effective === meta.id ? 'true' : 'false');
            btn.setAttribute('aria-label', meta.label + '. ' + brief.summary);
            var top = document.createElement('span');
            top.className = 'bq-home-seg-top';
            var emoji = document.createElement('span');
            emoji.className = 'bq-home-seg-emoji';
            emoji.setAttribute('aria-hidden', 'true');
            emoji.textContent = meta.emoji;
            var name = document.createElement('span');
            name.className = 'bq-home-seg-name';
            name.textContent = meta.name;
            top.appendChild(emoji);
            top.appendChild(name);
            if (stored === meta.id) {
                var currentFlag = document.createElement('span');
                currentFlag.className = 'bq-home-seg-flag';
                currentFlag.textContent = ' (current)';
                top.appendChild(currentFlag);
            } else if (meta.id === 'beginner') {
                var recFlag = document.createElement('span');
                recFlag.className = 'bq-home-seg-flag';
                recFlag.textContent = ' · Recommended';
                top.appendChild(recFlag);
            }
            var summary = document.createElement('span');
            summary.className = 'bq-home-seg-summary';
            summary.textContent = brief.summary;
            btn.appendChild(top);
            btn.appendChild(summary);
            btn.addEventListener('click', function () {
                if (typeof options.onPick === 'function') options.onPick(meta.id);
            });
            var details = document.createElement('details');
            details.className = 'bq-home-mode-details';
            var sum = document.createElement('summary');
            sum.textContent = "What's included";
            details.appendChild(sum);
            appendModeBrief(details, brief);
            block.appendChild(btn);
            block.appendChild(details);
            segments.appendChild(block);
        });
        panel.appendChild(segments);
        container.appendChild(heading);
        container.appendChild(toggle);
        container.appendChild(panel);
        if (open && container.classList) container.classList.add('is-open');
    }
    win.BQ_LEARN_MENU = BQ_LEARN_MENU;
    win.BQ_EXPLORE_APPS = BQ_EXPLORE_APPS;
    win.BQ_FAVORITE_APP_IDS = BQ_EXPLORE_APPS.map(function (a) { return a.id; });
    win.BQ_EXPERIENCE_MODES = BQ_EXPERIENCE_MODES;
    win.BQ_MODES = BQ_MODES;
    win.BQ_SURFACES = BQ_SURFACES;
    win.BQ_MODE_FEATURES = BQ_MODE_FEATURES;
    win.bqNormalizeExperienceMode = bqNormalizeExperienceMode;
    win.bqModeAllows = bqModeAllows;
    win.bqHiddenExploreAppCount = bqHiddenExploreAppCount;
    win.bqExperienceModeMeta = bqExperienceModeMeta;
    win.bqModeBrief = bqModeBrief;
    win.bqFillModePicker = bqFillModePicker;
    win.bqRecommendMode = bqRecommendMode;
    win.bqFillHomeModeBar = bqFillHomeModeBar;
    win.bqSyncMobileBarPad = bqSyncMobileBarPad;
    win.bqWriteHomeModeCollapsedPref = bqWriteHomeModeCollapsedPref;
    win.bqHomeModeCollapsedKey = bqHomeModeCollapsedKey;
    win.bqGuideCards = bqGuideCards;
    win.bqApplyExperienceSurfaces = bqApplyExperienceSurfaces;
    if (typeof win.renderDesktopHomeMenus === 'function') win.renderDesktopHomeMenus();

    var api = {
        FEATURES: FEATURES,
        BY_ID: BY_ID,
        BQ_LEARN_MENU: BQ_LEARN_MENU,
        BQ_EXPLORE_APPS: BQ_EXPLORE_APPS,
        BQ_FAVORITE_APP_IDS: BQ_EXPLORE_APPS.map(function (a) { return a.id; }),
        BQ_EXPERIENCE_MODES: BQ_EXPERIENCE_MODES,
        BQ_MODES: BQ_MODES,
        BQ_SURFACES: BQ_SURFACES,
        BQ_MODE_FEATURES: BQ_MODE_FEATURES,
        bqNormalizeExperienceMode: bqNormalizeExperienceMode,
        bqModeAllows: bqModeAllows,
        bqHiddenExploreAppCount: bqHiddenExploreAppCount,
        bqExperienceModeMeta: bqExperienceModeMeta,
        bqModeBrief: bqModeBrief,
        bqFillModePicker: bqFillModePicker,
        bqRecommendMode: bqRecommendMode,
        bqFillHomeModeBar: bqFillHomeModeBar,
        bqGuideCards: bqGuideCards,
        bqApplyExperienceSurfaces: bqApplyExperienceSurfaces,
        BQ_FAQ: BQ_FAQ,
        searchFaq: searchFaq,
        searchFeatures: searchFeatures,
        resolveNachoFeature: resolveNachoFeature,
        featureByHash: featureByHash,
        toAppPages: toAppPages,
        toHashTargets: toHashTargets,
        toSeoPages: toSeoPages,
        answerText: answerText,
        renderNachoAnswerCard: renderNachoAnswerCard,
        titleKey: titleKey,
        dropDuplicateAppRows: dropDuplicateAppRows,
        appKnowledge: appKnowledge,
        appKnowledgeFor: appKnowledgeFor,
        userContext: userContext,
        wrapUnified: wrapUnified
    };

    win.FEATURE_REGISTRY = FEATURES;
    win.BQ_FAQ = BQ_FAQ;
    win.bqSearchFaq = searchFaq;
    win.bqSearchFeatures = searchFeatures;
    win.resolveNachoFeature = resolveNachoFeature;
    win.bqOpenFeature = bqOpenFeature;
    win.bqRouteHash = bqRouteHash;
    win.bqOpenByHash = function (tag) { return bqRouteHash(tag); };
    win.bqHashTargets = toHashTargets;
    win.bqToAppPages = toAppPages;
    win.bqSeoPages = toSeoPages;
    win.bqAppKnowledge = appKnowledge;
    win.bqAppKnowledgeFor = appKnowledgeFor;
    win.bqUserContext = userContext;
    win.bqWrapUnified = wrapUnified;
    win.renderNachoAnswerCard = renderNachoAnswerCard;
    win.bqAskFollowUp = bqAskFollowUp;
    win.bqAskNacho = bqAskNacho;
    win.APP_PAGES = toAppPages();
    win._SEO_APP_PAGES = toSeoPages();

    if (typeof document !== 'undefined') {
        installSearch(win.doSearch);
        installNacho();
        installRouter();
        patchSettingsPeers();
        var tries = 0;
        var timer = setInterval(function () {
            tries++;
            installNacho();
            if (typeof win.doSearch === 'function' && !win.doSearch._bq) installSearch(win.doSearch);
            patchSettingsPeers();
            if (tries > 40) clearInterval(timer);
        }, 500);
    }

    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
