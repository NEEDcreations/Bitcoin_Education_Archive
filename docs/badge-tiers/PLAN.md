# Bitcoin Quest: one badge per type, five tiers (consolidation plan)

Prepared Fri Nov 20, 2026 (ET) for Phil. Status: **draft PR, nothing deployed, no backfill run.**
Branch `feat/badge-tiers-consolidate-1120` off live `gh-pages` 0de2367c7 (SW v2690).

Phil's asks, in his words:
- "I want to consolidate our badge system… grouped into one badge but it has five tiers… they can see what it takes to earn all five tiers and there are nice icons"
- "Remember we did some work on this already where I want tier 1 through 5 to be normalized among all the different types such that it takes a similar amount of time to get from tier 1 to tier 5 for each badge type."
- "I want our badge system and an organized list of all our badges to be added to the timeline/ odds link."
- "everything that can be 5 tiers should be built to have 5 tiers, normalizing them all"


> **Dec 2, 2026, 4:06 PM ET update (M1 back-pay).** Phil: "They should be paid for what they earned," and each affected player gets one in-app notification. Counter-only credits pay the normal tier reward; older-badge credits stay 0 XP. Held/banned/alt-flagged/very-new accounts are excluded pending review. Read-only dry run: 757 records would pay **68,560 XP** and **309 OrangeTix** to 258 players; 56 accounts (22,770 XP, 129 OT) held out. Copy and review points: `docs/badge-tiers/BACKPAY-REVIEW.md`. Nothing written to live.

> **Dec 2, 2026 update (after the reset).** Merged current `gh-pages` `bc95be000` (SW v2748; placeholder pin now **v2760** / bundle `20261202_v2760`, re-bump at ship). Families: **124** (Spark Citizen added as the second live family, tiers 1/3/7/14/28 days, 10/30/100/250/500 XP, +5/+21 OT, unchanged). Every family now has its **own icon** (14 duplicate emoji fixed; 124 unique). Search records carry how-to-earn text and every tier; **Nacho answers badge questions from the same records** (secret badges stay hidden until earned). New feature families carry a **proposed collection** (display-only; `collection-groups.json` is not edited). **104 DRAFT descriptions** for Phil in `DRAFT-DESCRIPTIONS.md` (not used by the app). Backfill now skips live families, prints aggregates only, and needs `BQ_GRANDFATHER_LIVE_OK=yes` on top of `--apply --confirm=GRANDFATHER` for live. Read-only live dry run: see `MIGRATION-PLAN.md`. Still phase 0: nothing on the server changes when this merges.

## 0. Summary

| | |
|---|---|
| Older count-based badges merged | **575** older badge ids → **115** five-tier families |
| All five-tier families | **123** (115 above + 5 brand-new families from the gap audit + `lq`, `bip`, `chess`, which count individual badges that stay single) |
| Paying tiers today (phase 0) | Timechain TV Watcher only (unchanged) |
| Switched on at phase 1 | **60 families**: 59 with server counters already written + Proof of Walk (server-verified km) |
| Phase 2 (needs new server counters / writers) | 24 device-tracked families, 30 Flex per-action families, 2 "waiting writer" families |
| Phase 3 (new tracking from the gap audit) | Timechain TV Pot Regular, Flashcard Scholar, Community Challenger, Sats vs Bits Voter, Nook item use, Real Buddy Up |
| Singles left | one-time events, collections, titles, story/peer level, referral ladder, etc. (Section 6) |
| Tier rewards (proposed, D2) | Bronze 10 XP · Silver 50 · Gold 150 · Platinum 500 + 5 OrangeTix · Diamond 2,000 + 21 OrangeTix. Each tier pays once. |
| Target time (typical active player: ~5 days/week, ~30 min) | Bronze ~day 1 · Silver ~1 week · Gold ~1 month · Platinum ~3 months · Diamond ~1 year |
| Effect on players | Nobody loses a badge. Every tier you already qualify for is credited at **0 XP / 0 tickets** (grandfather) before the switch, so no double pay. Older badges stay on profiles and shares. New tiers above what you hold pay normally. |

## 1. Model and normalization (builds on the Oct 23 / Nov 2 work)

Earlier work (`/workspace/rewards/badge-5-tier-map.md`, `badge-5-tier-xp.md`) set the five tiers, Platinum 5 OT / Diamond 21 OT (Phil, Nov 2), "no tier pays over 5,000 XP", "each tier pays once", "grandfather at 0 XP", "backfill needs a dry run plus Phil's OK", and the time feel "Bronze very quick, Platinum 1–3 months, Diamond 1–2 years". That XP table was effort-based (100 XP per active hour), so effort to Diamond ranged from ~1 h to ~525 h depending on the type. This plan **normalizes by calendar time** instead:

- Each family has a `rate` = units a typical active player earns per calendar day (e.g. chat 5 messages/day, spins 0.7/day, cipher opens 1/day).
- Targets (days): **[1, 7, 30, 90, 365]**. A tier is "on target" if its estimated time is within **0.5x–2x**.
- Threshold = a nice round number near `rate × target`, Bronze = 1 (3 for streaks).
- **Bounded** families (a fixed number of things exist: topics, quests, Learning Quests, BIPs, flashcard decks, chess puzzles, sats cap) use a cap so Diamond = "all of them".
- **Luck / skill** families (win streaks, top predictor, raffle/raid wins, Satoshi's Favor luck) use a fixed ladder; time cannot be normalized because it depends on luck or skill. Flagged below.
- **Rare by nature** families (IRL events, articles, market sales, beats uploads, routing hub) cannot be spread over whole numbers: Bronze is the first one ever and Diamond is about a year. Flagged below.
- The single source of truth is `functions/src/badgeTierFamilies.js`. The server rules, the app, the search and resets.html all read from it (client copy generated into `badge-tiers.data.js`; a test fails if it drifts).

**Typical-player estimates.** Median across normal families: Platinum ≈ 3 months, Diamond ≈ 1 year (asserted in tests).

### Outliers and proposed adjustments
- **Timechain TV Watcher (live, decision D3).** Live tiers 10 / 300 / 6,000 / 30,000 / 126,000 min. At ~20 min/day that is ~same day / 15 days / 10 months / 4 years / 17 years. Proposed normalized ladder: **1 / 150 / 600 / 1,750 / 7,500 min** (~same day / 1 week / 1 month / 3 months / 1 year). Live XP is 10/150/1,000/2,500/5,000, higher than the uniform scale. Recommended A: re-normalize thresholds at phase 1 (players already above a new threshold get the tier at 0 XP; nobody loses one) and keep live XP for Gold+ so nobody is paid less than today.
- **Rare by nature** (`article`, `producer`, `market_listed`, `market_sold`, `peer_hub`, `irl_attend`, `irl_host`): Bronze 20–90 days, Diamond ~1 year. Accepted; the alternative (counting views/likes) is gameable.
- **Bounded** (`explorer` 145 topics, `quest`, `lq` 8 Learning Quests, `bip` 12 BIPs, `topic_channels`, `chess` 80 puzzles, `sats` cap 15,000): Diamond = complete the set; time follows content release.
- **Luck/skill fixed ladders** (`pvp_win_streak`, `predict_streak`, `predict_top`, `predict_top_month`, `raffle_wins`, `raid_wins`, `sf_lucky`, `sf_unlucky`, `spin_closet`, `combo`, `community_challenge` weekly, `flashcards` decks).
- **Badge Collector** (`badge_collector`, counts paying badges/tiers, same as the old "N badges" milestones up to 400). Consolidation reduces how many separate badges exist, so the old 150–400 milestones are re-based onto five tiers (decision D5).

## 2. Every family: phase, counter, older badges, new tiers, estimated time
Est. time = typical active player from zero. Older badges column shows today's thresholds and their time on the same rate. Phase: P1 = switched on at the next update (server counter exists), P2/P3 = later.

#### 🧭 Discovery

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🧭 Explorer (`explorer`) | P1 server | channelsVisited | 1 | 1/5/10/25/50/100/145 (1d/5d/10d/25d/50d/3mo/5mo) | 1 / 7 / 30 / 90 / 145 | 1d / 7d / 30d / 3mo / 5mo | bounded (cap 145) |

#### 🧠 Knowledge

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| ⚔️ Quester (`quest`) | P1 server | questsPassed | 0.5 | 1/3/5/10/25/50/100/100 (2d/6d/10d/20d/50d/3mo/7mo/7mo) | 1 / 4 / 15 / 50 / 120 | 2d / 8d / 30d / 3mo / 8mo | bounded (cap 120) |
| 🃏 Flashcard Scholar (`flashcards`) | P3 new counter | flashcardDecksDone | 0.3 | — | 1 / 3 / 7 / 12 / 17 | 3d / 10d / 23d / 40d / 57d | fixed ladder (bounded/weekly) |

#### 💪 Daily Quest Hub

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 📅 Quiz Regular (`quest_days`) | P1 server | questDays | 0.714 | 7/30/100 (10d/42d/5mo) | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |
| 🧠 Trivia Brain (`trivia_correct`) | P1 server | triviaCorrect | 3 | 1/1/10/30/100/1000 (<1/<1/3d/10d/33d/11mo) | 1 / 20 / 90 / 250 / 1000 | <1 / 7d / 30d / 3mo / 11mo | on target |
| 📆 Trivia Streak (`trivia_streak`) | P1 server | triviaStreak | 1 | 7/30 (7d/30d) | 3 / 7 / 30 / 90 / 365 | 3d / 7d / 30d / 3mo / 12mo | on target |
| 🗳️ Voice of the People (`poll`) | P1 server | pollDays | 0.714 | 1/7/10/30/50/100/100 (1d/10d/14d/42d/2mo/5mo/5mo) | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |
| 🔱 Trifecta (`daily_triple`) | P1 server | trifectaDays | 0.5 | 1/7/10/30/50/90/100/365 (2d/14d/20d/2mo/3mo/6mo/7mo/2.0y) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| 🖐️ Five Alive (`daily_five`) | P1 server | dailyFiveDays | 0.714 | 1/7/30/100 (1d/10d/42d/5mo) | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |
| 💪 Consistent Stacker (`flex_all`) | P1 server | flexAllDays | 0.3 | 1/5/50/500 (3d/17d/6mo/4.6y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🔗 Five in a Row (`daily_five_streak`) | P1 server | dailyFiveStreak | 1 | 7 (7d) | 3 / 7 / 30 / 90 / 365 | 3d / 7d / 30d / 3mo / 12mo | on target |
| 📋 Daily Grinder (`daily`) | P2 needs server counter | — | 0.714 | 1/5/10/25/50/100 (1d/7d/14d/35d/2mo/5mo) | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |
| 🏟️ Community Challenger (`community_challenge`) | P3 new counter | communityChallengeWeeks | 0.143 | 1 (7d) | 1 / 2 / 4 / 12 / 52 | 7d / 14d / 28d / 3mo / 12mo | fixed ladder (bounded/weekly) |

#### 💬 Global Chat

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 💬 Chatter (`chat`) | P1 server | chatCount | 10 | 1/10/25/50/100/200/500/1000 (<1/1d/3d/5d/10d/20d/50d/3mo) | 1 / 75 / 300 / 900 / 3500 | <1 / 8d / 30d / 3mo / 12mo | on target |
| 👋 Friendly Face (`say_hi`) | P1 server | sayHiDays | 0.714 | 1/7/30/100 (1d/10d/42d/5mo) | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |
| 👂 Good Listener (`reply_bonus`) | P2 waiting writer | replyBonusCount | 0.5 | 1/25/100/500 (2d/50d/7mo/2.7y) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| 🎙️ Pleb Talk Guest (`plebtalk`) | P2 waiting writer | plebTalkSessions | 0.1 | 1/10/50 (10d/3mo/17mo) | 1 / 2 / 3 / 10 / 40 | 10d / 20d / 30d / 3mo / 13mo | on target |
| 🗓️ Devoted Chatter (`chat_streak`) | P2 needs server counter | — | 1 | 3/7/30 (3d/7d/30d) | 3 / 7 / 30 / 90 / 365 | 3d / 7d / 30d / 3mo / 12mo | on target |
| 🦋 Social Butterfly (`chat_lurker`) | P2 needs server counter | — | 3 | 5/10/50/100/500 (2d/3d/17d/33d/6mo) | 1 / 20 / 90 / 250 / 1000 | <1 / 7d / 30d / 3mo / 11mo | on target |

#### 🔥 Streaks

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🔥 Streak (`streak`) | P1 server | bestStreak | 1 | 3/7/14/21/30/60/100/200/365 (3d/7d/14d/21d/30d/2mo/3mo/7mo/12mo) | 3 / 7 / 30 / 90 / 365 | 3d / 7d / 30d / 3mo / 12mo | on target |

#### 💬 Social

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| ✉️ Messenger (`dm`) | P1 server | dmCount | 3 | 1/5/10/25/100 (<1/2d/3d/8d/33d) | 1 / 20 / 90 / 250 / 1000 | <1 / 7d / 30d / 3mo / 11mo | on target |
| 🤝 Peer Network (`peer_network`) | P1 server | peerCount | 0.5 | 1/1/3/10/10/25/50/100/250 (2d/2d/6d/20d/20d/50d/3mo/7mo/17mo) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| 😂 Reactor (`react`) | P2 needs server counter | — | 5 | 5/10/50/100/200/500 (1d/2d/10d/20d/40d/3mo) | 1 / 40 / 150 / 500 / 1750 | <1 / 8d / 30d / 3mo / 12mo | on target |
| 🫂 Bitcoin Buddy (`buddy`) | P3 new counter | buddySessions | 0.1 | — | 1 / 2 / 3 / 10 / 40 | 10d / 20d / 30d / 3mo / 13mo | on target |

#### 🤝 Peers

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🗝️ Keymaster (`key_peers`) | P1 server | keyPeersDistinct | 0.1 | 5/21 (50d/7mo) | 1 / 2 / 3 / 10 / 40 | 10d / 20d / 30d / 3mo / 13mo | on target |
| 🛰️ Routing Hub (`peer_hub`) | P1 server | peersAtL3 | 0.05 | 5 (3mo) | 1 / 2 / 3 / 5 / 20 | 20d / 40d / 2mo / 3mo / 13mo | rare by nature: slow |

#### 📝 Forum

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 📝 Forum Poster (`forum`) | P1 server | forumPosts | 0.2 | 1/1/5/10/25/50/100 (5d/5d/25d/50d/4mo/8mo/17mo) | 1 / 2 / 7 / 20 / 75 | 5d / 10d / 35d / 3mo / 13mo | on target |
| ↩️ Forum Replier (`forum_reply`) | P1 server | forumReplies | 0.5 | 1/1/10 (2d/2d/20d) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| 🗞️ Writer (`article`) | P1 server | articlesPublished | 0.05 | 1/5/10 (20d/3mo/7mo) | 1 / 2 / 3 / 5 / 20 | 20d / 40d / 2mo / 3mo / 13mo | rare by nature: slow |

#### 💬 Topics

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 💭 Topic Commenter (`topic_comment`) | P1 server | topicComments | 1 | 1/10/50/250 (1d/10d/50d/8mo) | 1 / 7 / 30 / 90 / 350 | 1d / 7d / 30d / 3mo / 12mo | on target |
| 🗂️ Topic Hopper (`topic_channels`) | P1 server | topicChannelsCommented | 0.2 | 10 (50d) | 1 / 2 / 7 / 20 / 75 | 5d / 10d / 35d / 3mo / 13mo | bounded (cap 145) |

#### 🎵 Music

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🎹 Producer (`producer`) | P1 server | beatsUploads | 0.05 | 1/10 (20d/7mo) | 1 / 2 / 3 / 5 / 20 | 20d / 40d / 2mo / 3mo / 13mo | rare by nature: slow |
| 🎵 Beats Listener (`beats`) | P2 needs server counter | — | 3 | 1/50/100/200/500 (<1/17d/33d/2mo/6mo) | 1 / 20 / 90 / 250 / 1000 | <1 / 7d / 30d / 3mo / 11mo | on target |
| ❤️ Beats Fan (`beats_liked`) | P2 needs server counter | — | 0.5 | 10/50 (20d/3mo) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| ⭐ Reviewer (`beats_comment`) | P2 needs server counter | — | 0.3 | 1 (3d) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |

#### ⚔️ PVP

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| ⚔️ PvP Victor (`pvp`) | P1 server | pvpWins | 2 | 1/5/25/50/100 (<1/3d/13d/25d/50d) | 1 / 15 / 60 / 175 / 750 | <1 / 8d / 30d / 3mo / 13mo | on target |
| 🥊 PvP Fighter (`pvp_played`) | P1 server | pvpPlayed | 4 | 1/10/50 (<1/3d/13d) | 1 / 30 / 120 / 350 / 1500 | <1 / 8d / 30d / 3mo / 13mo | on target |
| 🔥 Win Streak (`pvp_win_streak`) | P1 server | pvpBestStreak | — | 3/5 (?/?) | 2 / 3 / 5 / 7 / 10 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |

#### 🔮 Predictions

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🔮 Predictor (`predict`) | P1 server | predTotal | 1 | 1/10/50 (1d/10d/50d) | 1 / 7 / 30 / 90 / 350 | 1d / 7d / 30d / 3mo / 12mo | on target |
| 🎯 Oracle (`predict_correct`) | P1 server | predCorrect | 0.5 | 5/25/50/100 (10d/50d/3mo/7mo) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| ♨️ Hot Hand (`predict_streak`) | P1 server | predBestStreak | — | 3/10 (?/?) | 2 / 3 / 5 / 7 / 10 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |
| 👑 Weekly Champ (`predict_top`) | P1 server | predTopWeeks | — | 1/5 (?/?) | 1 / 2 / 3 / 5 / 12 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |
| 🏅 Monthly Top Predictor (`predict_top_month`) | P1 server | predTopMonths | — | 1 (?) | 1 / 2 / 3 / 6 / 12 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |

#### 🎡 Spin Wheel

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🎡 Spinner (`spin`) | P1 server | spinDays | 0.714 | 1/7/30/100 (1d/10d/42d/5mo) | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |
| 🌀 Spin Streak (`spin_streak`) | P1 server | spinStreak | 1 | 7/14/30 (7d/14d/30d) | 3 / 7 / 30 / 90 / 365 | 3d / 7d / 30d / 3mo / 12mo | on target |
| 👕 Wardrobe (`spin_closet`) | P1 server | spinClosetAwards | — | 1/5 (?/?) | 1 / 2 / 3 / 5 / 10 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |

#### ⛏️ Satoshi's Favor

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| ⛏️ Hasher (`sf`) | P1 server | sfHashes | 100 | 1/10/50/100/500/1000/10000/25000/100000 (<1/<1/<1/1d/5d/10d/3mo/8mo/2.7y) | 1 / 750 / 3000 / 9000 / 35000 | <1 / 8d / 30d / 3mo / 12mo | on target |
| 🧱 Favor Contributor (`sf_contributor`) | P1 server | sfContributions | 0.5 | 1/10 (2d/20d) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| 🍀 Clover Nonce (`sf_lucky`) | P2 needs server counter | — | — | 1/5/10/50/100/1000 (?/?/?/?/?/?) | 1 / 10 / 50 / 100 / 1000 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |
| 🐈‍⬛ Unlucky Nonce (`sf_unlucky`) | P2 needs server counter | — | — | 1/5/10/50/100/1000 (?/?/?/?/?/?) | 1 / 10 / 50 / 100 / 1000 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |

#### 🐲 Raid Boss

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🐲 Raider (`raid`) | P1 server | raidDamageAllTime | 1 | 1/5/10/25/50/100/100 (1d/5d/10d/25d/50d/3mo/3mo) | 1 / 7 / 30 / 90 / 350 | 1d / 7d / 30d / 3mo / 12mo | on target |
| 🗡️ Boss Slayer (`raid_boss`) | P1 server | raidBossesDefeated | 0.15 | 1/5/10 (7d/33d/2mo) | 1 / 2 / 5 / 15 / 50 | 7d / 13d / 33d / 3mo / 11mo | on target |
| 🎰 Raid Lottery Winner (`raid_wins`) | P1 server | raidWins | — | 1 (?) | 1 / 2 / 3 / 5 / 10 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |

#### 🔐 Ciphers

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🔐 Codebreaker (`cipher`) | P1 server | ciphersSolved | 1 | 1/10/50/200 (1d/10d/50d/7mo) | 1 / 7 / 30 / 90 / 350 | 1d / 7d / 30d / 3mo / 12mo | on target |
| 🔑 Key Sharer (`cipher_peer_key`) | P1 server | peerKeyCiphers | 0.3 | 1/25/100 (3d/3mo/11mo) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 💰 Cipher Winner (`cipher_sats`) | P1 server | cipherSatsPaid | 0.2 | 1/5 (5d/25d) | 1 / 2 / 7 / 20 / 75 | 5d / 10d / 35d / 3mo / 13mo | on target |

#### 🎁 Gifts

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🎁 Gift Opener (`gift_open`) | P1 server | giftsOpened | 3 | 1/25/100/500/1500 (<1/8d/33d/6mo/17mo) | 1 / 20 / 90 / 250 / 1000 | <1 / 7d / 30d / 3mo / 11mo | on target |
| 💝 Gift Giver (`gift_sent`) | P1 server | giftsSent | 0.5 | 1/10/50/200 (2d/20d/3mo/13mo) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |

#### 🛒 Marketplace

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🏷️ Seller (`market_listed`) | P1 server | marketListings | 0.05 | 1/1/5/10 (20d/20d/3mo/7mo) | 1 / 2 / 3 / 5 / 20 | 20d / 40d / 2mo / 3mo / 13mo | rare by nature: slow |
| 🤝 Merchant (`market_sold`) | P1 server | marketSold | 0.02 | 1/5 (50d/8mo) | 1 / 2 / 3 / 4 / 7 | 50d / 3mo / 5mo / 7mo / 12mo | rare by nature: slow |
| 🛒 Buyer (`market_buyer`) | P1 server | marketMessages | 0.1 | 1/1 (10d/10d) | 1 / 2 / 3 / 10 / 40 | 10d / 20d / 30d / 3mo / 13mo | on target |
| 🔖 Archivist (`bookmarks`) | P2 needs server counter | — | 0.3 | 1/10 (3d/33d) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| ⭐ Curator (`favs`) | P2 needs server counter | — | 0.3 | 10/25 (33d/3mo) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | bounded (cap 145) |
| ❤️‍🔥 Wishlist (`market_saved`) | P2 needs server counter | — | 0.2 | 5 (25d) | 1 / 2 / 7 / 20 / 75 | 5d / 10d / 35d / 3mo / 13mo | on target |

#### 🎟️ Raffle & Nook

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🎟️ Raffle Regular (`raffle`) | P1 server | raffleTicketsBought | 2 | 1/10/50/250/1000 (<1/5d/25d/4mo/17mo) | 1 / 15 / 60 / 175 / 750 | <1 / 8d / 30d / 3mo / 13mo | on target |
| 🛍️ Nook Shopper (`shop`) | P1 server | shopPurchases | 0.1 | 1/10/50 (10d/3mo/17mo) | 1 / 2 / 3 / 10 / 40 | 10d / 20d / 30d / 3mo / 13mo | on target |
| 🏆 Raffle Winner (`raffle_wins`) | P1 server | raffleWins | — | 1 (?) | 1 / 2 / 3 / 5 / 10 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |
| 🧰 Tool User (`nook_use`) | P3 new counter | nookItemsUsed | 0.2 | — | 1 / 2 / 7 / 20 / 75 | 5d / 10d / 35d / 3mo / 13mo | on target |

#### ⚡ Sats & Lightning

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| ⚡ Tipper (`tip`) | P1 server | tipsVerified | 0.3 | 1/10 (3d/33d) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🐳 Big Tipper (`tip_sats`) | P1 server | tipsSentSats | 30 | 1000/10000 (33d/11mo) | 21 / 200 / 900 / 2500 / 10000 | <1 / 7d / 30d / 3mo / 11mo | on target |
| 🧲 Tip Magnet (`tip_received`) | P1 server | tipsReceived | 0.2 | 1/10/50 (5d/50d/8mo) | 1 / 2 / 7 / 20 / 75 | 5d / 10d / 35d / 3mo / 13mo | on target |
| 📦 Stacker (`sats`) | P1 server | satsWithdrawn | 40 | 1/1000/5000/10000/15000 (<1/25d/4mo/8mo/13mo) | 1 / 300 / 1200 / 3500 / 15000 | <1 / 8d / 30d / 3mo / 13mo | bounded (cap 15000) |

#### 🤝 Community

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🧡 Donor (`donor`) | P1 server | pointsDonated | 50 | 100/500/1000/5000/10000/25000/50000/100000 (2d/10d/20d/3mo/7mo/17mo/2.7y/5.5y) | 100 / 350 / 1500 / 5000 / 17500 | 2d / 7d / 30d / 3mo / 12mo | on target |
| 🎉 Scene Regular (`irl_attend`) | P2 needs server counter | — | 0.03 | 1/5 (33d/6mo) | 1 / 2 / 3 / 4 / 10 | 33d / 2mo / 3mo / 4mo / 11mo | rare by nature: slow |
| 🎪 Event Host (`irl_host`) | P2 needs server counter | — | 0.01 | 1/5/10 (3mo/17mo/2.7y) | 1 / 2 / 3 / 4 / 5 | 3mo / 7mo / 10mo / 13mo / 17mo | rare by nature: slow |

#### 📺 Timechain TV

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 📺 Regular Viewer (`tctv_daily`) | P1 server | tctvWatchDays | 0.5 | 1/7/30/100 (2d/14d/2mo/7mo) | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |
| 📺 Timechain TV Watcher (`tctv_watch`) | live | tctvLifetimeSeconds | 20 | 10/60/300/1440/6000 (<1/3d/15d/2mo/10mo) | 10 / 300 / 6000 / 30000 / 126000 | <1 / 15d / 10mo / 4.1y / 17.3y | OUTLIER (live values; normalized proposal 1/150/600/1750/7500) |
| 📡 Channel Surfer (`tctv_switch`) | P2 needs server counter | — | 2 | 1/5/10/25/50/100 (<1/3d/5d/13d/25d/50d) | 1 / 15 / 60 / 175 / 750 | <1 / 8d / 30d / 3mo / 13mo | on target |
| 🍯 TCTV Pot Regular (`tctv_pot`) | P3 new counter | tctvPotDaysQualified | 0.5 | — | 1 / 4 / 15 / 50 / 175 | 2d / 8d / 30d / 3mo / 12mo | on target |

#### 📖 Learning Quests

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 📖 Learning Quester (`lq`) | P1 server | lqPassed | — | — | 1 / 2 / 4 / 6 / 8 | ? / ? / ? / ? / ? | fixed ladder (bounded/weekly) |

#### 📜 BIP Breakthrough

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 📜 BIP Breakthrough (`bip`) | P1 server | bipBadges | 0.143 | — | 1 / 2 / 4 / 8 / 12 | 7d / 14d / 28d / 56d / 3mo | fixed ladder (bounded/weekly) |

#### 🏆 Milestones

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🏅 Badge Collector (`badge_collector`) | P1 server | payingBadgeCount | 0.714 | 25/50/100/150/200/250/300/350/400 (35d/2mo/5mo/7mo/9mo/12mo/14mo/16mo/19mo) | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |
| 📊 Rank Watcher (`lb_lurker`) | P2 needs server counter | — | 2 | 5/10/50/100/500 (3d/5d/25d/50d/8mo) | 1 / 15 / 60 / 175 / 750 | <1 / 8d / 30d / 3mo / 13mo | on target |
| 💥 Combo (`combo`) | P2 needs server counter | — | — | 3/5/8 (?/?/?) | 3 / 4 / 5 / 6 / 8 | ? / ? / ? / ? / ? | skill/luck: fixed ladder |
| ♟️ Checkmate Hunter (`chess`) | P2 needs server counter | — | 0.714 | — | 1 / 5 / 20 / 60 / 80 | 1d / 7d / 28d / 3mo / 4mo | bounded (cap 80) |
| ⚖️ Sats vs Bits Voter (`sats_vs_bits`) | P3 new counter | satsVsBitsDays | 0.714 | — | 1 / 5 / 20 / 60 / 250 | 1d / 7d / 28d / 3mo / 12mo | on target |

#### 🚶 Proof of Walk

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🚶 Proof of Walk (`pow_km`) | P1 verified | — | 3 | 10/50/100/500/1000/5000 (3d/17d/33d/6mo/11mo/4.6y) | 1 / 20 / 90 / 250 / 1000 | <1 / 7d / 30d / 3mo / 11mo | on target |
| 👟 Walk Streak (`pow_streak`) | P2 needs server counter | — | 1 | 3/7/30 (3d/7d/30d) | 3 / 7 / 30 / 90 / 365 | 3d / 7d / 30d / 3mo / 12mo | on target |

#### 🎧 DJ Mode

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🎧 DJ (`dj`) | P2 needs server counter | — | 0.2 | 1/5/25/50 (5d/25d/4mo/8mo) | 1 / 2 / 7 / 20 / 75 | 5d / 10d / 35d / 3mo / 13mo | on target |
| 💿 Playlist Pro (`dj_songs`) | P2 needs server counter | — | 5 | 10/50/100 (2d/10d/20d) | 10 / 40 / 150 / 500 / 1750 | 2d / 8d / 30d / 3mo / 12mo | on target |
| 🔊 Groupie (`dj_listener`) | P2 needs server counter | — | 3 | 10/50/100 (3d/17d/33d) | 1 / 20 / 90 / 250 / 1000 | <1 / 7d / 30d / 3mo / 11mo | on target |

#### 👤 Profile

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 👀 People Watcher (`profile_explorer`) | P2 needs server counter | — | 2 | 5/10/25/50/100 (3d/5d/13d/25d/50d) | 1 / 15 / 60 / 175 / 750 | <1 / 8d / 30d / 3mo / 13mo | on target |

#### 🦌 Nacho

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🤔 Curious (`nacho_asked`) | P2 needs server counter | — | 2 | 10/10/20/50/100 (5d/5d/10d/25d/50d) | 1 / 15 / 60 / 175 / 750 | <1 / 8d / 30d / 3mo / 13mo | on target |

#### 💪 Flex Per-Action

| Family | Phase | Counter | Rate/day | Older badges: thresholds (est. time) | New tiers B/S/G/P/D | Est. time B/S/G/P/D | Note |
|---|---|---|---|---|---|---|---|
| 🥩 Flex: Eat Steak (`flex_steak`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| ☀️ Flex: Get Sunlight (`flex_sunlight`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 📈 Flex: DCA Bitcoin (`flex_dca`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🔑 Flex: Self-Custody (`flex_custody`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🏋️ Flex: Lift Weights (`flex_lift`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🤝 Flex: Host a Meetup (`flex_meetup`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| ⚡ Flex: Spend via Lightning (`flex_lightning`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 📚 Flex: Read Bitcoin (`flex_read`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 😴 Flex: Sleep 8 Hours (`flex_sleep`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🕵️ Flex: Buy No-KYC (`flex_nokyc`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 💻 Flex: Run Your Node (`flex_node`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🧊 Flex: Cold Plunge (`flex_cold`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| ⏱️ Flex: Intermittent Fast (`flex_fast`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🚶 Flex: Walk 10k Steps (`flex_walk`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 📝 Flex: Journal Today (`flex_journal`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🧘 Flex: Meditate (`flex_meditate`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🗣️ Flex: Orange-Pill Someone (`flex_teach`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 💧 Flex: Drink Water (`flex_water`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🙏 Flex: Gratitude Practice (`flex_gratitude`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🔍 Flex: Verify a Transaction (`flex_verify`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🐍 Flex: Focus Mode (`flex_focus`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 💣 Flex: Risk Assessment (`flex_risk`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🧩 Flex: Pattern Recognition (`flex_pattern`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🏦 Flex: Spot the FED (`flex_findq`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🧮 Flex: Avoid Leverage (`flex_noleverage`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🎯 Flex: Gun Range (`flex_gunrange`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🪑 Flex: Sell Your Chairs (`flex_sellchairs`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 📈 Flex: Stare at the Price (`flex_starebtc`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 🙏 Flex: I Told You So (`flex_itoldyou`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |
| 📉 Flex: Observe a Pump & Dump (`flex_pumpndump`) | P2 flex claims | — | 0.3 | 1/5/10/25/50/100/500/1000 (3d/17d/33d/3mo/6mo/11mo/4.6y/9.1y) | 1 / 2 / 10 / 25 / 100 | 3d / 7d / 33d / 3mo / 11mo | on target |


## 3. Older badge → family and tier (575 ids)
Rule: an older badge maps to the **highest tier whose threshold it meets**. Holding it credits that tier and every lower tier (grandfather, 0 XP). The older id keeps resolving everywhere (profiles, shares, search, Hall of Fame, set membership).

- **explorer**: first_channel→B, explorer_5→B, explorer_10→S, explorer_25→S, explorer_50→G, explorer_100→P, explorer_all→D
- **quest**: quest_1→B, quest_3→B, quest_5→S, quest_10→S, quest_25→G, quest_50→P, quest_100→P, quest_legend→P
- **quest_days**: quest_days_7→S, quest_days_30→G, quest_days_100→P
- **chat**: chat_first→B, chat_10→B, chat_25→B, chat_50→B, chat_100→S, chat_200→S, chat_500→G, chat_1000→P
- **say_hi**: say_hi_1→B, say_hi_7→S, say_hi_30→G, say_hi_100→P
- **streak**: streak_3→B, streak_7→S, streak_14→S, streak_21→S, streak_30→G, streak_60→G, streak_100→P, streak_200→P, streak_365→D
- **dm**: dm_first→B, dm_buddy→B, dm_10→B, dm_25→S, dm_100→G
- **peer_network**: first_peer→B, peer_1→B, peer_3→B, peer_10→S, peer_network_10→S, peer_25→G, peer_network_50→P, peer_network_100→P, peer_network_250→D
- **key_peers**: key_peers_5→G, key_peers_21→P
- **forum**: forum_first→B, first_post→B, forum_5→S, forum_10→G, forum_25→P, forum_50→P, forum_100→D
- **forum_reply**: forum_reply_1→B, first_reply→B, forum_reply_10→S
- **article**: article_1→B, article_5→P, article_10→P
- **topic_comment**: topic_comment_1→B, topic_comment_10→S, topic_comment_50→G, topic_comment_250→P
- **producer**: producer_1→B, producer_10→P
- **pvp**: pvp_first→B, pvp_5→B, pvp_25→S, pvp_50→S, pvp_100→G
- **pvp_played**: pvp_played_1→B, pvp_played_10→B, pvp_played_50→S
- **pvp_win_streak**: pvp_win_streak_3→S, pvp_win_streak_5→G
- **predict**: predict_1→B, predict_10→S, predict_50→G
- **predict_correct**: predict_correct_5→S, predict_correct_25→G, predict_correct_50→P, predict_correct_100→P
- **predict_streak**: predict_streak_3→S, predict_streak_10→D
- **predict_top**: predict_top_week→B, predict_top_week_5→P
- **trivia_correct**: trivia_first→B, trivia_correct_1→B, trivia_correct_10→B, trivia_correct_30→S, trivia_correct_100→G, trivia_titan→D
- **trivia_streak**: trivia_streak_7→S, trivia_streak_30→G
- **poll**: poll_first→B, poll_days_7→S, poll_10→S, poll_days_30→G, poll_50→G, poll_100→P, poll_days_100→P
- **daily_triple**: daily_triple_1→B, daily_triple_7→S, sf_trifecta_10→S, daily_triple_30→G, sf_trifecta_50→P, daily_triple_90→P, sf_trifecta_100→P, daily_triple_365→D
- **daily_five**: daily_five_1→B, daily_five_7→S, daily_five_30→G, daily_five_100→P
- **flex_all**: flex_all_1→B, flex_all_5→S, flex_all_50→P, flex_all_500→D
- **spin**: spin_1→B, spin_7→S, spin_30→G, spin_100→P
- **spin_streak**: spin_streak_7→S, spin_streak_14→S, spin_streak_30→G
- **spin_closet**: spin_closet_1→B, spin_closet_5→P
- **sf**: sf_first_hash→B, sf_10_hashes→B, sf_50_hashes→B, sf_100_hashes→B, sf_500_hashes→B, sf_1000_hashes→S, sf_10000_hashes→P, hash_obsessed→P, sf_100000_hashes→D
- **sf_contributor**: sf_contributor→B, sf_contributor_10→S
- **raid**: raid_first→B, raid_5→B, raid_10→S, raid_25→S, raid_50→G, raid_100→P, raid_warlord→P
- **raid_boss**: raid_boss_slayer→B, raid_boss_slayer_5→G, raid_boss_slayer_10→G
- **cipher**: cipher_1→B, cipher_10→S, cipher_50→G, cipher_200→P
- **cipher_peer_key**: cipher_peer_key_1→B, cipher_peer_key_25→P, cipher_peer_key_100→D
- **cipher_sats**: cipher_sats_1→B, cipher_sats_5→S
- **gift_open**: gift_open_1→B, gift_open_25→S, gift_open_100→G, gift_open_500→P, gift_open_1500→D
- **gift_sent**: gift_sent_1→B, gift_sent_10→S, gift_sent_50→P, gift_sent_200→D
- **market_listed**: market_listed_1→B, market_seller→B, market_listed_5→P, market_listed_10→P
- **market_sold**: market_sold_1→B, market_sold_5→P
- **raffle**: raffle_entered→B, raffle_10→B, raffle_50→S, raffle_250→P, raffle_1000→D
- **shop**: first_purchase→B, shop_10→P, shop_50→D
- **tip**: tip_first→B, tip_10→G
- **tip_sats**: tip_whale→G, tip_sats_10k→D
- **tip_received**: tip_received_1→B, tip_magnet→G, tip_received_50→P
- **sats**: sats_first→B, sats_1k→S, sats_5k→P, sats_10k→P, sats_maxed→D
- **donor**: donor_100→B, donor_500→S, donor_1000→S, donor_5000→P, donor_10000→P, donor_25000→D, donor_50000→D, donor_100000→D
- **tctv_daily**: tctv_daily_1→B, tctv_daily_7→S, tctv_daily_30→G, tctv_daily_100→P
- **topic_channels**: topic_channels_10→G
- **peer_hub**: peer_hub_5→P
- **daily_five_streak**: daily_five_streak_7→S
- **predict_top_month**: predict_top_month→B
- **raffle_wins**: raffle_winner→B
- **raid_wins**: raid_winner→B
- **market_buyer**: market_message→B, market_buyer→B
- **badge_collector**: jack_of_all→G, hall_of_fame→G, the_archive→P, genesis_block→P, satoshis_ghost→P, block_250→D, the_hodler→D, satoshis_covenant→D, satoshis_cipher→D
- **tctv_watch**: tctv_tuned_in→B, tctv_couch_potato→B, tctv_binge_watcher→S, tctv_couch_king→S, tctv_satellite→G
- **pow_km**: pow_km_10→B, pow_km_50→S, pow_km_100→G, pow_km_500→P, pow_km_1000→D, pow_km_5000→D
- **reply_bonus**: reply_bonus_1→B, reply_bonus_25→G, reply_bonus_100→P, reply_bonus_500→D
- **plebtalk**: plebtalk_1→B, plebtalk_10→P, plebtalk_50→D
- **beats**: beats_first_listen→B, beats_50_plays→S, beats_100_plays→G, beats_200_plays→G, beats_500_plays→P
- **beats_liked**: beats_liked_10→S, beats_liked_50→P
- **dj**: dj_first→B, dj_5→S, dj_25→P, dj_50→P
- **dj_songs**: dj_songs_10→B, dj_songs_50→S, dj_songs_100→S
- **dj_listener**: dj_listener→B, dj_listener_50→S, dj_listener_100→G
- **chat_streak**: chat_streak_3→B, chat_streak_7→S, chat_streak_30→G
- **react**: react_5→B, react_10→B, react_50→S, react_100→S, react_200→G, react_500→P
- **chat_lurker**: chat_lurker_5→B, chat_lurker_10→B, chat_lurker_50→S, chat_lurker_100→G, chat_lurker_500→P
- **lb_lurker**: lb_lurker_5→B, lb_lurker_10→B, lb_lurker_50→S, lb_lurker_100→G, lb_lurker_500→P
- **profile_explorer**: profile_explorer_5→B, profile_explorer_10→B, profile_explorer_25→S, profile_explorer_50→S, profile_explorer_100→G
- **nacho_asked**: nacho_asked_10→B, nacho_10q→B, nacho_20q→S, nacho_50q→S, nacho_asked_100→G
- **bookmarks**: bookmarks_1→B, bookmarks_10→G
- **favs**: favs_10→G, favs_25→P
- **daily**: daily_1→B, daily_5→S, daily_10→S, daily_25→G, daily_50→G, daily_100→P
- **irl_attend**: irl_attend_1→B, irl_attend_5→P
- **irl_host**: irl_host→B, irl_host_5→D, irl_host_10→D
- **pow_streak**: pow_streak_3→B, pow_streak_7→S, pow_streak_30→G
- **tctv_switch**: tctv_channel_hopper→B, tctv_remote_warrior→B, tctv_dial_spinner→B, tctv_signal_seeker→S, tctv_antenna_wizard→S, tctv_timechain_surfer→G
- **sf_lucky**: sf_lucky_1→B, sf_lucky_5→B, sf_lucky_10→S, sf_lucky_50→G, sf_lucky_100→P, sf_lucky_1000→D
- **sf_unlucky**: sf_unlucky_1→B, sf_unlucky_5→B, sf_unlucky_10→S, sf_unlucky_50→G, sf_unlucky_100→P, sf_unlucky_1000→D
- **beats_comment**: beats_comment_1→B
- **market_saved**: market_saved_5→S
- **combo**: combo_trio→B, combo_mega→G, combo_legend→D
- **community_challenge**: weekly_hero→B
- **flex_steak**: flex_steak_1→B, flex_steak_5→S, flex_steak_10→G, flex_steak_25→P, flex_steak_50→P, flex_steak_100→D, flex_steak_500→D, flex_steak_1000→D
- **flex_sunlight**: flex_sunlight_1→B, flex_sunlight_5→S, flex_sunlight_10→G, flex_sunlight_25→P, flex_sunlight_50→P, flex_sunlight_100→D, flex_sunlight_500→D, flex_sunlight_1000→D
- **flex_dca**: flex_dca_1→B, flex_dca_5→S, flex_dca_10→G, flex_dca_25→P, flex_dca_50→P, flex_dca_100→D, flex_dca_500→D, flex_dca_1000→D
- **flex_custody**: flex_custody_1→B, flex_custody_5→S, flex_custody_10→G, flex_custody_25→P, flex_custody_50→P, flex_custody_100→D, flex_custody_500→D, flex_custody_1000→D
- **flex_lift**: flex_lift_1→B, flex_lift_5→S, flex_lift_10→G, flex_lift_25→P, flex_lift_50→P, flex_lift_100→D, flex_lift_500→D, flex_lift_1000→D
- **flex_meetup**: flex_meetup_1→B, flex_meetup_5→S, flex_meetup_10→G, flex_meetup_25→P, flex_meetup_50→P, flex_meetup_100→D, flex_meetup_500→D, flex_meetup_1000→D
- **flex_lightning**: flex_lightning_1→B, flex_lightning_5→S, flex_lightning_10→G, flex_lightning_25→P, flex_lightning_50→P, flex_lightning_100→D, flex_lightning_500→D, flex_lightning_1000→D
- **flex_read**: flex_read_1→B, flex_read_5→S, flex_read_10→G, flex_read_25→P, flex_read_50→P, flex_read_100→D, flex_read_500→D, flex_read_1000→D
- **flex_sleep**: flex_sleep_1→B, flex_sleep_5→S, flex_sleep_10→G, flex_sleep_25→P, flex_sleep_50→P, flex_sleep_100→D, flex_sleep_500→D, flex_sleep_1000→D
- **flex_nokyc**: flex_nokyc_1→B, flex_nokyc_5→S, flex_nokyc_10→G, flex_nokyc_25→P, flex_nokyc_50→P, flex_nokyc_100→D, flex_nokyc_500→D, flex_nokyc_1000→D
- **flex_node**: flex_node_1→B, flex_node_5→S, flex_node_10→G, flex_node_25→P, flex_node_50→P, flex_node_100→D, flex_node_500→D, flex_node_1000→D
- **flex_cold**: flex_cold_1→B, flex_cold_5→S, flex_cold_10→G, flex_cold_25→P, flex_cold_50→P, flex_cold_100→D, flex_cold_500→D, flex_cold_1000→D
- **flex_fast**: flex_fast_1→B, flex_fast_5→S, flex_fast_10→G, flex_fast_25→P, flex_fast_50→P, flex_fast_100→D, flex_fast_500→D, flex_fast_1000→D
- **flex_walk**: flex_walk_1→B, flex_walk_5→S, flex_walk_10→G, flex_walk_25→P, flex_walk_50→P, flex_walk_100→D, flex_walk_500→D, flex_walk_1000→D
- **flex_journal**: flex_journal_1→B, flex_journal_5→S, flex_journal_10→G, flex_journal_25→P, flex_journal_50→P, flex_journal_100→D, flex_journal_500→D, flex_journal_1000→D
- **flex_meditate**: flex_meditate_1→B, flex_meditate_5→S, flex_meditate_10→G, flex_meditate_25→P, flex_meditate_50→P, flex_meditate_100→D, flex_meditate_500→D, flex_meditate_1000→D
- **flex_teach**: flex_teach_1→B, flex_teach_5→S, flex_teach_10→G, flex_teach_25→P, flex_teach_50→P, flex_teach_100→D, flex_teach_500→D, flex_teach_1000→D
- **flex_water**: flex_water_1→B, flex_water_5→S, flex_water_10→G, flex_water_25→P, flex_water_50→P, flex_water_100→D, flex_water_500→D, flex_water_1000→D
- **flex_gratitude**: flex_gratitude_1→B, flex_gratitude_5→S, flex_gratitude_10→G, flex_gratitude_25→P, flex_gratitude_50→P, flex_gratitude_100→D, flex_gratitude_500→D, flex_gratitude_1000→D
- **flex_verify**: flex_verify_1→B, flex_verify_5→S, flex_verify_10→G, flex_verify_25→P, flex_verify_50→P, flex_verify_100→D, flex_verify_500→D, flex_verify_1000→D
- **flex_focus**: flex_focus_1→B, flex_focus_5→S, flex_focus_10→G, flex_focus_25→P, flex_focus_50→P, flex_focus_100→D, flex_focus_500→D, flex_focus_1000→D
- **flex_risk**: flex_risk_1→B, flex_risk_5→S, flex_risk_10→G, flex_risk_25→P, flex_risk_50→P, flex_risk_100→D, flex_risk_500→D, flex_risk_1000→D
- **flex_pattern**: flex_pattern_1→B, flex_pattern_5→S, flex_pattern_10→G, flex_pattern_25→P, flex_pattern_50→P, flex_pattern_100→D, flex_pattern_500→D, flex_pattern_1000→D
- **flex_findq**: flex_findq_1→B, flex_findq_5→S, flex_findq_10→G, flex_findq_25→P, flex_findq_50→P, flex_findq_100→D, flex_findq_500→D, flex_findq_1000→D
- **flex_noleverage**: flex_noleverage_1→B, flex_noleverage_5→S, flex_noleverage_10→G, flex_noleverage_25→P, flex_noleverage_50→P, flex_noleverage_100→D, flex_noleverage_500→D, flex_noleverage_1000→D
- **flex_gunrange**: flex_gunrange_1→B, flex_gunrange_5→S, flex_gunrange_10→G, flex_gunrange_25→P, flex_gunrange_50→P, flex_gunrange_100→D, flex_gunrange_500→D, flex_gunrange_1000→D
- **flex_sellchairs**: flex_sellchairs_1→B, flex_sellchairs_5→S, flex_sellchairs_10→G, flex_sellchairs_25→P, flex_sellchairs_50→P, flex_sellchairs_100→D, flex_sellchairs_500→D, flex_sellchairs_1000→D
- **flex_starebtc**: flex_starebtc_1→B, flex_starebtc_5→S, flex_starebtc_10→G, flex_starebtc_25→P, flex_starebtc_50→P, flex_starebtc_100→D, flex_starebtc_500→D, flex_starebtc_1000→D
- **flex_itoldyou**: flex_itoldyou_1→B, flex_itoldyou_5→S, flex_itoldyou_10→G, flex_itoldyou_25→P, flex_itoldyou_50→P, flex_itoldyou_100→D, flex_itoldyou_500→D, flex_itoldyou_1000→D
- **flex_pumpndump**: flex_pumpndump_1→B, flex_pumpndump_5→S, flex_pumpndump_10→G, flex_pumpndump_25→P, flex_pumpndump_50→P, flex_pumpndump_100→D, flex_pumpndump_500→D, flex_pumpndump_1000→D


## 4. What switches on, and when
- **Phase 0 (this PR):** display only. The badge grid shows one card per family with its tier icon and "Gold · 3/5"; tapping opens the five tiers with requirement, reward, progress, locked/unlocked and which older badges it includes. Search returns the family. resets.html gets the Badges section. **The server is unchanged** (`CONSOLIDATION_PHASE = 0`): every older badge keeps paying as today. Proof of Walk km tiers and all staged families are inert.
- **Phase 1 (after reset, after backfill):** set `CONSOLIDATION_PHASE = 1` and regenerate the badge catalog so tier ids exist. 59 server families + Proof of Walk km pay tiers. Their older ids become **retired**: they can no longer be newly awarded or pay, but stay held and count for sets (a set accepts the older id or the mapped tier or higher). Signal Subscriber (single, field already written) added here.
- **Phase 2:** server counters for the 24 device-tracked families (beats plays, DJ, reactions, chat streak, bookmarks, IRL, etc.), server tally of Flex claims for the 30 per-action families, writers for `reply_bonus` and `plebtalk`.
- **Phase 3 (new tracking, gap audit):** `tctv_pot` (days qualified for the pot), `flashcards` (distinct decks), `community_challenge` (weekly participation; older `weekly_hero` maps to Bronze), `sats_vs_bits` (count once per day: daily cap), `nook_use` (count on use, not purchase), `buddy` (real match/session, no self-match). No arcade or Premium pay-to-earn badges.

## 5. Gap-audit families added (all normalized)
| Audit idea | Family | Phase | Needs new server counter? |
|---|---|---|---|
| Switch on Proof of Walk (+ fix the `pow_` cosmetic prefix) | `pow_km` (verified km) + `pow_streak` | P1 km / P2 streak | No for km (powBadges job). Prefix fix done: tier ids are checked before the cosmetic prefix rule. |
| Timechain TV Pot Regular | `tctv_pot` | P3 | Yes: `tctvPotDaysQualified` |
| Signal Subscriber | single `signal_subscriber` | P1 | No (`newsletterOptIn`); catalog entry + rule still to add |
| Flashcard Scholar | `flashcards` | P3 | Yes (distinct decks) |
| Beats Listener | `beats` (+ `beats_liked`, `dj_*`) | P2 | Yes: copy beats plays to the user doc |
| Community Challenger | `community_challenge` | P3 | Yes (weekly participant stamp) |
| Sats vs Bits Voter (daily cap) | `sats_vs_bits` | P3 | Yes (once per day) |
| Real Buddy Up | `buddy` | P3 | Yes (server match/session) |
| Nook item use | `nook_use` | P3 | Yes (count on use) |
| First Purchase Guide graduate (#10) | not included | — | Not in the agreed list; name collision noted in the audit |
| Arcade Pioneer / Premium | excluded | — | Phil: no pay-to-earn |

## 6. Badges that stay single, and why
- **One-time events / setup / profile:** first save, pinned badge, profile steps, Setup category (4), Proof of Walk first step and marathoner, night owl / early bird, `fun_*` date badges (Halving Day, Pi Day…), secrets (hidden stay hidden).
- **Signal Subscriber:** an opt-in, not a count.
- **Single biggest event, not a count:** `cipher_sats_10k` (single biggest cipher win), `spin_jackpot`, `sf_block_solver` / low-hash / ultra-low (one lucky hash), `gift_lucky_shoutout`, `cipher_full_ring`.
- **Rates, not counts:** `predict_accuracy_70`.
- **Not something to grind:** `streak_freeze` (counts missed days).
- **Balance can go down:** `ticket_bronze/silver/gold` (Orange Ticket balance).
- **Owned elsewhere / exempt:** referral ladder (Ambassador tiers in `referral-tiers.js`), `peer_level_2..6` and story chapters (bounded checklists), certificates.
- **Collections and titles:** `set_*`, `col_*`, `tier_all_*`, completion sets (32 in Collections) and title badges (`*_t` ids like `hall_of_fame_t`): rewards for finishing sets, not counts.
- **Individual items that a family also counts:** each Learning Quest `lq_*`, each BIP badge, each chess puzzle (80). They stay as singles (you earn the specific one); the `lq`, `bip`, `chess` families count them.
- **Trails** (3 bounded trails, 12 badges): story-like checklists.
- `sats_21k`: unreachable under the sats cap; recommend retiring it from display (no one loses it if held).
- Count: 268 visible one-off badges + 80 chess puzzles listed on resets.html.

## 7. Migration (no double XP or tickets)
1. **Export first** (User Data team): users + `badge_awards` snapshot.
2. **Dry run** the grandfather backfill (default mode, writes nothing): `node functions/scripts/backfill_tier_grandfather.js` with phase still 0. It now covers all 60 phase-1 families: a counter at or above a tier, a profile badge, or an older badge mapped to that tier **or higher** credits the tier and all lower tiers. Output: per-family counts, sample of short uids, no PII.
3. **Phil reviews the dry run** and OKs it.
4. **Apply** (`--apply --confirm=GRANDFATHER`). Writes 0-XP, 0-ticket award docs with `create()` only, so re-running is a no-op (idempotent) and it never overwrites a real award. `ggSkip` so no chat GG burst.
5. **Flip** `CONSOLIDATION_PHASE = 1`, regenerate the catalog (tier ids) and the client data, deploy functions + hosting together.
6. Re-run the dry run after the flip: it should report 0 new.

Player effect: everyone keeps every badge. Tiers they already qualify for show as earned with no new XP. The next tier up pays its normal reward. Older ids stop paying (they already paid), so the same progress can never pay twice. Collections stay completable (older id or tier at/above it). The Badge Collector count drops relative to the old badge count; milestones are re-based (D5).

## 8. UI (this PR)
- Badge grid: one card per family with the earned tier's icon in the corner (locked = grey), "Gold · 3/5". Families with no card yet are added to their category. Old dynamic Flex section replaced by the 30 Flex families.
- Tier sheet (`showBadgeTiers`): all five tiers with SVG medal, requirement, XP and OrangeTix, progress bar from the profile counter, locked/unlocked, "what you hold", the older badges included (held ones ticked), and a note when the family isn't paying yet.
- Search: one record per family, describing the five thresholds and "Includes <older names>". Searching an older name jumps to the family card.
- Icons: `assets/badge-tiers/{bronze,silver,gold,platinum,diamond}.svg` (64×64, ribbon + medal with 1–4 stars; Diamond is a gem).
- resets.html (Timeline & Odds): new **Badges** section and TOC link. Explains the five tiers with the icons and timing, a legend (Rewards on / Next update / Coming later), Expand/Collapse all, and every category: each family with all five tiers' requirement and reward, then the singles. Open on desktop, collapsed on phones. Built with textContent from the generated data only.
- Older ids keep resolving: `_badgeTierFamilyOf` accepts a family id, a tier id or an older id, so old profile and share links still work.

## 9. Server changes (this PR, inert at phase 0)
- `badgeTierFamilies.js` (new): families, rates, thresholds, XP/OT, older-id map, exempt list.
- `badgeTiers.js`: `CONSOLIDATION_PHASE`, `STAGED` families, `legacyOf`, `holdsTierOrAbove`, array/awards counters, collections pinned to Timechain TV (D4).
- `badgeRules.js`: tier ids checked before cosmetic prefixes (Proof of Walk fix); verified-only families get a source a client claim can never meet; retired older ids get no source and no pay; set membership accepts an older id or tier at/above it.
- `awardBadge.js`: a retired id is refused before any XP/ticket write, even from a verified job.
- `grantBadge.js`: counter writes also trigger the family's tier ids.
- `powBadges.js`: at phase 1 emits `pow_km_t1..5` instead of the older km badges.
- `backfill_tier_grandfather.js`: covers staged families; holding a higher older badge credits lower tiers; still dry-run by default.

## 10. Tests
New `tests/test-badge-tier-consolidation.js` (29 checks): thresholds strictly increase, XP ≤ 5,000, OT 5/21; every older id exists in the catalog and maps to exactly one family; mapping rule; every count-based server badge is in a family or a listed single; normalization band; medians; no arcade/Premium; generated data in sync; build order; icons valid with unique ids; phase 0 unchanged; awardBadge retired check order; backfill coverage, lower-tier credit, 0 XP, create-only, dry-run default; phase-1 simulation in a temp copy (activation, retire, no pay, sets, Proof of Walk ids, prefix fix); client helpers; resets.html renders every family and single, collapsed on phones, no innerHTML.
Also run green: badge-tiers 32, award-attacks 11, badge-search 5, new-badges 13, pvp-badges 6, resets-page 8, referral-tiers 7, gg-badge-tags 9, badge-distribution 10, busters 13. Pre-existing failure on base too (not touched): `test-badge-engine.js` triviaBank assertion.

## 11. Security sign-off points (rewards change)
Review before phase 1 (not before this display-only PR merges, but please review the inert code now):
1. Retired older ids cannot be awarded or pay through any path (client claim, verified job, flex).
2. Verified-only families (Proof of Walk km) cannot be met by a client claim.
3. Tier XP bypasses daily caps by design (Phil's rule) — confirm each tier pays once per user (award doc id = tier id).
4. Backfill writes only 0-XP docs with create(); cannot raise XP or tickets; dry-run default; confirm flag.
5. Counter sources for the 59 families are server-written only (no client-writable field becomes a paying source). Phase 2 counters each need their own review.
6. Set/collection equivalence cannot let one badge satisfy two members.
7. No Firestore rules, IAM or secrets changes in this plan's phases 0–1.

## 12. Staging checklist
- Staging with phase 0: badge grid cards, tier sheet for chat / streak / Proof of Walk / Timechain TV, search for an older name, profile and share links using older ids, resets.html Badges section at 375 px and desktop, no console errors.
- Staging copy of prod data: dry-run backfill; spot-check 5 accounts (new, casual, heavy, Proof of Walk walker, collector).
- Staging phase 1: earn the next tier on a test account (XP + OT once), try claiming an older id (refused), complete a set with tier-only holdings, run backfill twice (second run 0).
- Phone + desktop pass; Badge Collector numbers look right.

## 13. Ship order
1. After the reset: merge `gh-pages` into the branch (merge, never rebase), re-bump SW above whatever is live (placeholder here is **v2700**, bundle pin `20261125_v2700`; live is v2690; other drafts hold v2688–v2693), rebuild.
2. Security review of Section 11. Phil's OK on decisions D1–D7.
3. Ship phase 0 (hosting only; functions code is inert but can deploy together).
4. Export → dry run → Phil OK → apply backfill.
5. Flip phase 1 + catalog/data regen → staging → deploy functions + hosting together.
6. Phase 2/3 counters as separate PRs.

## 14. Rollback
- Phase 0: revert hosting; nothing on the server changed.
- Phase 1: set `CONSOLIDATION_PHASE = 0` and redeploy. Older ids pay again only for people who never earned them (they already hold their older badges, so no double pay); tier award docs stay (harmless, 0 XP for grandfathered ones). No data deletion needed.
- Backfill: 0-XP docs tagged `source: grandfather` can be listed and removed if ever needed.

## 15. Decisions for Phil (A = recommended)
- **D1 Thresholds.** A: use the normalized thresholds in Section 2 for every family. B: keep today's older thresholds and just group them.
- **D2 Tier rewards.** A: uniform 10 / 50 / 150 / 500 + 5 OT / 2,000 + 21 OT for every family. B: effort-weighted XP from the Oct 23 table.
- **D3 Timechain TV.** A: re-normalize thresholds, keep live XP. B: keep live tiers as they are.
- **D4 Collections.** A: keep "All Platinum / All Diamond" collections on Timechain TV only for now and add families after phase 2. B: include all phase-1 families now (much harder to finish).
- **D5 Badge Collector.** A: fold the 25–400 badge milestones into one five-tier Badge Collector (older ones stay held; the big 2,000 XP milestones stop being new). B: keep the old milestones as singles.
- **D6 Timing.** A: ship phase 0 after the Nov 25 reset, phase 1 the following week after the backfill dry run. B: ship both together.
- **D7 Flex.** A: 30 Flex per-action families with 1 / 2 / 10 / 25 / 100 claims, display-only until the server tallies claims (phase 2). B: one combined Flex family.

## 16. Left undone / risks
- Catalog tier ids are not added in phase 0 (generic prefix rules would misread them); added at the phase-1 flip.
- Signal Subscriber catalog entry + rule not added yet (phase 1).
- Tier sheet not screenshotted (needs a signed-in app); resets.html checked at 1280 and 390 px.
- resets.html also changes in draft PR #396 (BIP table): expect a merge conflict to resolve at ship.
- Badge-count summary line on the badges screen not recounted for consolidation.
- Bundle grows by the generated data (~52 KB raw; bundle.min.js gzip 343 KB → 355 KB, +12 KB).

---

## Appendix A: badge-gap audit (Nov 20, 2026)
# Bitcoin Quest badge-gap audit

**Date:** Friday, Nov 20, 2026 (America/New_York)  
**Scope:** read-only audit of live `origin/gh-pages` at `0de2367c7` (PR #393 merge). No branches were modified, nothing was deployed, and Firestore was not queried.  
**Asked:** which parts of the app have no badges yet, and what new earnable badges could be added from data the app already records.

---

#### 1. Snapshot

| Thing | Count | Notes |
|---|---:|---|
| Feature registry entries | 86 | `features.registry.js` — official searchable features |
| Explore apps | 9 | Nacho, Proof of Play, Pleb Talk, Lightning Mart, IRL Sync, Beats, Timechain TV, Proof of Walk, Wallet |
| Experience-mode surfaces | 87 | Home tiles, menus, banners, overlays |
| Proof of Play games | 27 | 21 Timechain Arcade + 5 Galaxy Mind + RyRacer |
| Catalog badge IDs | 984 | Includes Flex milestones, set bonuses, and title-flair shadows |
| Flex habit badges | ~250–330 | 30 Flex actions × milestones, plus named Flex badges |
| Set / collection IDs | 68 | `set_*` and `col_*` |
| **Live 5-tier families** | **1** | `tctv_watch` (Bronze…Diamond) on `users.tctvLifetimeSeconds` |
| Planned 5-tier families | 61 | Listed in `functions/src/badgeTiers.js` `PLANNED`; **not awarded** by that module |
| Tier collections | 2 | `tier_all_platinum`, `tier_all_diamond` (only check ACTIVE families, so today that is TCTV only) |
| Cosmetic catalog badges | 173 | In the catalog, but `badgeRules.js` marks them cosmetic: no server proof, no Favor point |
| Waiting counters | 7 | Rules exist, but this deploy does not write the counter: `reply_bonus_*`, `plebtalk_*` |

Live awards today are almost all **legacy milestones** wired through `functions/src/grantBadge.js` `FAMILY` (chat, quests, spin, ciphers, gifts, raids, Favor hashes, faucet, raffle, and so on). The five-tier system is on for Timechain TV watch time only. Many catalog rows look like badges for Nacho, Trails, walks, IRL, DJ, and Community Challenge, but those are cosmetic or client/localStorage checks and will not pay or appear as a verified award.

---

#### 2. How to read the map

- **Live** — a server rule and a written counter (or equivalent proof). `grantBadge` can actually give it.
- **Cosmetic / unwired** — shown in the catalog, sometimes toast-checked in `badges.js` from `localStorage`, but `badgeRules.js` treats them as cosmetic or no `FAMILY` field writes them.
- **Planned 5-tier** — thresholds exist in `PLANNED`, not awarded until a later PR migrates the counter to the server.
- **Waiting** — ID and field are named, writer is not in this deploy.
- **None** — no catalog badge, no planned family, no live award for that feature.

Usage rank in section 6 is **inferred from product placement** (daily home tiles, Quest Hub, Explore apps). This audit did not read live player counts.

---

#### 3. Features with no badges at all

These are real, shipped surfaces (or clearly labeled coming-soon) that have no badge family — live, planned, or even a cosmetic catalog row — tied to *that* activity.

##### High-visibility gaps

| Feature | Why it matters | Trackable today? |
|---|---|---|
| **Timechain TV sats pot** | Floating pot overlay, minute check-ins via `tctvDripCheckin`, payouts from `tctv_drip_pot` / per-watcher seconds in `tctvDripLogic.js` (8h/day cap). Completely separate from watch-time badges. | Almost. Watcher seconds and paid shares exist per pot. A durable lifetime field on the user doc (pots qualified, or sats received) would still need to be added from that existing path. |
| **Proof of Play — Timechain Arcade** | 21 in-app games (To The Moon, Node Runner, Nakamoto Knights, Block Hunt, Get Rekt Simulator, Breaking Out Bitcoin, Satoshi's Scramble, Trivia Night, Stack Machine, Banhammer, BC Grand Prix, HODL Cycle, Lightning Pinball, RoboBTC 2140, Fiat Fighters, Node Defense, Honey Badger, Spam Defense, Coin Control, HashCorp Miners, Consensus Clash). | **No.** Embeds on timechainarcade.com. Any badge needs new session tracking and is easy to game if “opened the tab” counts. |
| **Galaxy Mind arcade** | Super Saylor, Wen, The Bitcoin Gauntlet, Node Runner, Timechain. Opens on galaxymind.space (not framed). | **No.** Same problem; even less control. |
| **RyRacer** | 3D combat racing tab in Proof of Play. Opens ryracer.com. | **No.** |
| **Flashcards** | Full study feature; raids already accept `flashcardCompletions` (17-deck cap, per-boss per-deck dedup in `raid_deck_completions`) and grant a `flashcard_ticket`. | Almost. Raid/ticket path exists; no lifetime user counter and no badge. |
| **The Signal newsletter** | Settings opt-in already stored as `users.newsletterOptIn`. | **Yes.** One-and-done; field already written. |
| **Bitcoin dashboard / Top Indicators / metrics** | Mempool, fees, hashrate, Pi Cycle, NUPL, etc. Surfaces: `dashboard`, `metrics`, `metricsFloat`. | **No.** Would need a visit or “opened dashboard” counter. Weak if uncapped. |
| **Hot Topics** | Weekly sidebar list. | **No.** Would need new tracking. Weak. |
| **Sats vs Bits** | Live unit-name vote; signed-in votes go through a Cloud Function in `sats-vs-bits.js`. | Almost. Vote path is server-side; no lifetime counter or badge. |
| **Spend Bitcoin / merchant finder** | Learn-menu “Spend Bitcoin” surface. | **No.** No BQ merchant-visit counter found. |
| **Your First Bitcoin Purchase guide** | Step-by-step guide. Completion is only `localStorage btc_first_purchase_done`. | **No real badge.** Warning: catalog ID `first_purchase` is already used for **a Nook shop buy** (`users.shopPurchases >= 1`). Completing the guide does not earn it. |
| **Bitcoin Buddy (actual match)** | Pairing a learner with a teacher (`bitcoin-buddy.js`). | **No.** `dm_buddy` (“Buddy Up”) is awarded at `users.dmCount >= 5`, not on a match. The client check looks at `localStorage btc_buddy_matched`, which is not server proof. |
| **Community Challenge participation** | Weekly shared goal in Quest Hub. | Cosmetic only today (`weekly_hero` / Community Hero is in `COSMETIC_EXACT` and is localStorage-gated in `badges.js`). Challenge docs are loaded in `quests.js`. |
| **Lightning donate to the archive** | Separate from charity XP. | Donor badges (`donor_100`…`donor_100000`, `silent_donor`) are `users.pointsDonated` (XP donated in Charity), not sats sent to the archive. |
| **Premium / “Bitcoin Maxi”** | `utils.js` `PREMIUM_CONFIG` ($4.99/mo, $42/yr, 210k sats lifetime). `users.premium.active`. | **No badge, and I would not add a pay-to-earn one.** |

##### Other shipped surfaces with no badges

Mini Nacho bubble (as its own action), Meetup Builder as a planning tool, patch notes, experience modes (lite/beginner/intermediate/advanced), exploration map UI, random meme, FAQ/guide, keyboard shortcuts, sound settings, online status, data export, theme/prefs, price ticker, activity ticker, reset reminders, continue-reading, “featured on,” waitlist, Citadel (registry still says coming soon), gift bag / hash booster **use** / hint-token **use** / Double XP **activation** (buying from the Nook is already covered by `first_purchase` / `shop_10` / `shop_50`).

Settings that already have a live one-off: sign-in (`first_save`), onboarding, push, 2FA (`totp_enabled`), profile complete, bio, country (`global_citizen`), Lightning address, faction chosen.

---

#### 4. Features with only planned or only cosmetic badges (not live)

These look covered in the badge book, but players cannot actually earn a verified badge for them today.

| Feature | Catalog / plan | Reality |
|---|---|---|
| **Nacho Mode, Quiz Me, ELI5, Story, Closet** | Many IDs: `nacho_asked_10/100`, `nacho_10q`…`nacho_50q`, `nacho_eli5`, `story_*`, `nacho_dressed`, `nacho_closet_full`. Planned family: `nacho_asked`. | All `nacho_` / `story_` IDs are cosmetic. No `users.nachoAsked` (or similar) field found. Nacho analytics exist (`nachoAnalytics.js`) but are not a badge counter. |
| **Nacho's Trails** | `trail_meadow`, `trail_mountain`, `trail_summit`, `trail_all`, speed/revisit variants. | Cosmetic (`trail_` prefix). No grant family. |
| **Proof of Walk** | Full set already designed: first sync, 42 km day cap, 3/7/30-day streaks, 10→5,000 km. | Cosmetic (`pow_` prefix). **Strava is already on the server** (`syncStravaWalks`, `strava_connect_ticket`). The badges were never hooked to `grantBadge`. |
| **IRL Sync / meetup host & attend** | `irl_attend_1/5`, `irl_host`, `irl_host_5/10`. Planned: `irl_host`, `irl_attend`. | Cosmetic. Meetup Builder even points RSVPs at Club Orange, so BQ may not have a trustworthy attend/host counter today. **Needs new tracking** before these can be real. |
| **DJ sets, DJ songs, DJ listeners, Beats likes, Beats comments** | `dj_*`, `dj_songs_*`, `dj_listener_*`, `beats_liked_*`, `beats_comment_1`. Planned: `dj`, `dj_songs`, `dj_listener`, `beats_liked`. | Cosmetic. |
| **Beats listening** (special case) | `beats_first_listen`, `beats_50/100/200/500_plays`. Planned: `beats`. | The server **does** count plays (`beats_play_user.plays` in `beatsPlays.js`, with per-track and per-user gaps) and calls `awardBadge` at those tiers. But `beats_` is a cosmetic prefix, so they are 0 XP and do not pay Favor. Wired, but treated as flair. |
| **Chat streaks, reactions, chat/leaderboard lurking** | `chat_streak_*`, `react_*`, `chat_lurker_*`, `lb_lurker_*`. All planned as 5-tier families. | Cosmetic. |
| **Bookmarks & favorites** | `bookmarks_*`, `favs_*`, `bookworm`, `collector`. Planned: `bookmarks`, `favs`. | Cosmetic. |
| **Old “daily mission” ladder** | `daily_1`…`daily_100`. Planned: `daily`. | Cosmetic. Real daily play is already covered by live trivia/poll/quiz/triple/five badges. |
| **Fun / calendar badges** | Friday, weekend, midnight, New Year, Bitcoin Birthday, Halving, Pi Day, Whitepaper Day. | Cosmetic. Fine as one-offs; not a 5-tier. |
| **Community Hero** | `weekly_hero`. | Cosmetic / localStorage. |
| **Satoshi's Favor lucky / unlucky nonces** | `sf_lucky_*`, `sf_unlucky_*`, `sf_low_hash`, `sf_ultra_low`. Planned: `sf_lucky`, `sf_unlucky`. | Cosmetic. Hash-count Favor badges are live separately. |
| **Search Sleuth** | Hidden cosmetic: used every search surface. | Not verified. |
| **Reply bonus & PlebTalk sessions** | `reply_bonus_1/25/100/500`, `plebtalk_1/10/50`. | **Waiting.** Fields named (`replyBonusCount`, `plebTalkSessions`) but “nothing in this deploy writes the counter.” |

Cert display IDs (`cert_scholar`, `cert_tech`, etc.) are also a cosmetic prefix, but passing the Scholar exam has a real server source on `scholar`. Learning Quest passes (`lq_*`, `lq_graduate`) are live.

---

#### 5. Features with thin live coverage

These already award something, but the loop is bigger than the badge set.

| Feature | What’s live | What’s thin |
|---|---|---|
| Timechain TV | Active 5-tier watch time + live `tctv_daily_1/7/30/100` (`tctvWatchDays`). | No pot-share badge. Channel switching is planned (`tctv_switch`) and only has old cosmetic IDs. |
| Nacho's Nook | `shopPurchases` → `first_purchase`, `shop_10`, `shop_50`. `streakFreezesUsed` → `streak_freeze`. | No badge for using a hash booster, a hint token, or Double XP (those flows are server-side in `nookShop.js` / `doubleXp.js` / Favor). Name collision: `first_purchase` is a shop buy, not the First Purchase guide. |
| Beats | Uploads live (`producer_1/10` on `beatsUploads`). Listens awarded but cosmetic XP. | DJ, likes, comments unwired. |
| Forum / PlebTalk | Posts and replies live. Articles live (`articlesPublished`). Topic comments live. | Session badges waiting. Reply-bonus waiting. |
| Global chat | Message milestones live (`chatCount`). Say Hi days live. | Streaks, lurker, and reactions cosmetic. |
| DMs | `dm_first/10/25/100` live. | `dm_buddy` is mislabeled (5 DMs). |
| Predictions | Volume, correct, streak, accuracy, weekly/monthly top — live plus planned 5-tiers. | Coverage is already good; planned tiers would replace the ladder, not fill a hole. |
| PvP | Wins, played, win streak — live. | Arcade games around PvP have nothing. |
| Flex | Full live habit ladder + sum badges (`flex_rookie` etc.). | Planned `flex` 5-tier is a consolidation, not a gap. |
| Charity / factions / faction race / BIP Breakthroughs | Donor XP, `faction_chosen`, `race_*`, `bip_*` + collection bonus — live. | Solid. |
| Ciphers, keys, peers, gifts, spin, raffle, referrals, faucet, raids, Favor hashes, explorer, quests, trivia, polls, daily trifecta / daily five | All have live milestone families. | Planned 5-tiers would standardize them; not “no badges.” |

---

#### 6. Top gaps, ranked by likely use

Inferred from daily tiles and Explore placement, not from live counts.

1. **Timechain TV sats pot** — always-on overlay next to a feature people already watch daily; zero pot badges.
2. **Nacho** — primary tutor in the Explore apps and Learn menu; only cosmetic catalog rows; planned `nacho_asked` has no server counter yet.
3. **Proof of Play arcade / Galaxy / RyRacer** — a whole mini-app with 27 games and no badges. Tracking does not exist and is the risky one.
4. **Flashcards** — in Learn / raids already credit decks; still no badge.
5. **The Signal** — existing opt-in field, no badge.
6. **Community Challenge** — weekly Quest Hub tab; only a cosmetic hero badge.
7. **Beats listening / DJ** — listen path is already server-counted; badges are muted as cosmetic. DJ/likes still unwired.
8. **Proof of Walk** — badges already designed, Strava already syncing; never switched on.
9. **Sats vs Bits** — public vote widget, server votes, no badge.
10. **Bitcoin Buddy** — advertised feature; the named badge measures DMs.
11. **First Purchase guide** — onboarding path in the Learn menu; badge ID already means something else.
12. **Dashboard / Hot Topics / Spend Bitcoin** — visible, but would need new visit tracking and are easier to game.

---

#### 7. Best new badge ideas

Ideas below prefer data the app already records. Each notes whether a 5-tier family fits, and flags new tracking or gameability.

##### 1. Switch on Proof of Walk (best “already built” win)

- **Idea:** Grant the existing `pow_first_step`, streak, and km-club badges from Strava sync data. Optionally fold km into a 5-tier family (for example 10 / 50 / 100 / 500 / 1,000 km) and keep “first connect” and “hit the daily 42 km cap” as one-offs.
- **Data:** `syncStravaWalks`, `strava_connect_ticket`, walk distance already used for XP/tickets.
- **5-tier:** Yes, on lifetime km.
- **Flags:** Do not trust the client. Cap per day (the 42 km cap already exists). Cosmetic prefix `pow_` must be removed from `COSMETIC_PREFIXES` or those IDs will still pay 0.

##### 2. Timechain TV Pot Regular

- **Idea:** “Qualified for a pot” and/or “sats received from the TCTV pot.” Example 5-tier: 1 / 7 / 30 / 100 / 365 qualified days, or a sats-received ladder.
- **Data:** `tctvDripCheckin`, per-watcher `seconds` and paid `shares` in `tctvDripLogic.js` (already capped at `perAccountLimitSeconds`).
- **5-tier:** Yes.
- **Flags:** Needs a durable `users.*` lifetime counter written at payout or check-in (small new field, same path). Tie awards to **qualified / paid** shares, not raw check-in taps, so tab-idling is already limited by the existing 8h cap and eligibility floor (`minQualifySeconds`).

##### 3. Signal Subscriber

- **Idea:** One-and-done when someone opts in to The Signal.
- **Data:** `users.newsletterOptIn` (already written from Settings).
- **5-tier:** No. Checklist badge (matches Phil’s Nov 2 rule).
- **Flags:** Low abuse risk. Don’t award on every toggle; award once when it first becomes true.

##### 4. Flashcard Scholar

- **Idea:** Finish unique flashcard decks. With 17 decks, a short family or a 5-tier such as 1 / 5 / 10 / 17 / 17-plus-revisits works. Could also be “finish every deck.”
- **Data:** Raid path already records `flashcardCompletions` and `raid_deck_completions/{boss}_{uid}_{deck}`, and grants `flashcard_ticket`.
- **5-tier:** Yes, if a lifetime unique-deck counter is written at the same time as the raid/ticket grant.
- **Flags:** Light new user field recommended (don’t scrape raid docs forever). Dedup by deck so repeating one deck cannot farm it. Already daily-capped in raids.

##### 5. Beats Listener (and later DJ / likes)

- **Idea:** Stop treating `beats_first_listen` and `beats_*_plays` as cosmetic, and/or migrate them to the planned `beats` 5-tier using `beats_play_user.plays`. Next: likes and DJ once those counters are server-written.
- **Data:** `functions/src/beatsPlays.js` — one counted play per listener per track with 45s track gap and 25s user gap; hidden tracks skipped.
- **5-tier:** Yes (`beats` is already planned: 1 / 100 / 500 / 1,000 / 5,000). Current live ladder stops at 500.
- **Flags:** Play gaps already reduce auto-play farming. Clear `beats_` from the cosmetic prefix list or new IDs will also be muted. DJ/likes still need new writers.

##### 6. Community Challenger

- **Idea:** Replace cosmetic `weekly_hero` with a server grant when the user actually contributes to that week’s Quest Hub community challenge. Then a 5-tier on distinct weeks (1 / 4 / 12 / 26 / 52).
- **Data:** Challenge documents and participation increments live in `quests.js` (weekly community challenge tab).
- **5-tier:** Yes, on weeks contributed.
- **Flags:** Needs a server participant stamp (not `localStorage`). Cap once per challenge week.

##### 7. Sats vs Bits Voter

- **Idea:** “Cast your first signed-in vote,” then a short or 5-tier ladder on lifetime votes.
- **Data:** Votes already flush through a Cloud Function in `sats-vs-bits.js`.
- **5-tier:** Optional (1 / 25 / 100 / 500 / 2,100) if you want it; a short ladder is enough.
- **Flags:** Add a increment on the existing vote callable. Daily cap (the widget already limits anonymous votes). Gameable if someone just hammers one button — keep the cap tight and maybe require both a sats vote and a bits vote over time, or unique days voted, not raw clicks.

##### 8. Real Buddy Up

- **Idea:** Award only when a Bitcoin Buddy match is recorded on the server. A later family could be “completed N buddy sessions” if those are logged.
- **Data today:** Only `localStorage btc_buddy_matched`. `dm_buddy` should be renamed or retargeted; it currently means 5 DMs (`users.dmCount`).
- **5-tier:** Not for the first match. Possible later if sessions are stored.
- **Flags:** **Needs new server tracking.** Do not trust the client flag. Avoid making this farmable via self-matches or instant unmatch.

##### 9. Nook tool-user badges

- **Idea:** One-offs or short families for activating a hash booster, using a hint token, and starting a Double XP charge. Buying is already badged; *using* the item is not.
- **Data:** Server flows in `nookShop.js`, `doubleXp.js`, and Favor booster activation. No `boostersUsed` / `hintsUsed` / `doubleXpActivations` field found — add increments there.
- **5-tier:** Optional; ticket cost already limits farming. A 1 / 10 / 50 style family is enough.
- **Flags:** Light new counters on existing spend/use paths. Low gameability because Orange Tickets are the choke. Do not also re-award on the purchase itself.

##### 10. First Purchase Guide graduate (and fix the name collision)

- **Idea:** A one-and-done for finishing the First Bitcoin Purchase guide, with a new ID (for example `first_buy_guide`). Leave `first_purchase` as the Nook buy badge, or rename that one in the catalog so players are not misled.
- **Data today:** Only `localStorage btc_first_purchase_done`.
- **5-tier:** No.
- **Flags:** **Needs a server completion stamp.** The guide is educational, not a proof of an on-chain buy — wording should say “finished the guide,” never “bought Bitcoin.”

##### Strong runner-up, with a warning: Arcade Pioneer

A “played Proof of Play” family would cover a huge unbadged area (21+5+1 games). It **requires new tracking** and is **highly gameable** if the award is just opening an iframe or an external tab. I would not ship this until there is a server-attested session (minimum play time, once per day, maybe a unique-game set) and Security has looked at it. Until then, skip it.

##### Ideas I would not do

- **Premium / paid “Bitcoin Maxi” badge.** Pay-to-earn.
- **Dashboard / Hot Topics / patch-notes / settings-chrome visit badges.** Easy to farm, low meaning, need new tracking.
- **Citadel badges** until that feature actually ships.
- **Tapping Mini Nacho or switching experience mode** as a grind ladder.

---

#### 8. Planned 5-tier families (61)

These are the official follow-up families in `badgeTiers.js`. Most sit on features that already have legacy live milestones (chat, quests, spin, and so on). Turning them on is a standardization project, not a gap fill. The planned families that map to the *gaps* above are: `nacho_asked`, `beats`, `beats_liked`, `dj`, `dj_songs`, `dj_listener`, `irl_host`, `irl_attend`, `tctv_switch`, `react`, `bookmarks`, `favs`, `chat_streak`, `lb_lurker`, `chat_lurker`, `daily`, `sf_lucky`, `sf_unlucky`, `profile_explorer`.

There is **no** planned family for the TCTV pot, flashcards, The Signal, Sats vs Bits, Proof of Play / Galaxy / RyRacer, the First Purchase guide, Buddy matches, Community Challenge weeks, Nook item *use*, or archive Lightning donations.

---

#### 9. Source index

- Live tip: `origin/gh-pages` `0de2367c7`
- Feature inventory: `features.registry.js` (`FEATURE_REGISTRY`, `BQ_EXPLORE_APPS`, `BQ_SURFACES`)
- Catalog: `badges.catalog.js` (984 IDs)
- Awards: `functions/src/badgeRules.js`, `grantBadge.js` `FAMILY`, `badgeTiers.js`, `awardBadge.js`, `beatsPlays.js`, `activityCounters.js`
- Cosmetic / waiting: `COSMETIC_PREFIXES`, `COSMETIC_EXACT`, `WAITING_COUNTERS` in `badgeRules.js`
- Games list: `proof-of-play.js` (`POP_GAMES`, Galaxy Mind, RyRacer)
- Pot: `tctv-drip.js`, `functions/src/tctvDripLogic.js`

