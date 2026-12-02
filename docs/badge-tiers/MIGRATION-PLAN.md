# Five-tier badges: migration plan for existing players

Prepared Wed Dec 2, 2026 (ET). Branch `feat/badge-tiers-consolidate-1120`. **Nothing has been written to live.** The only live access was one read-only dry run (no `--apply`), aggregates only, no uids, emails or usernames printed or saved.

## Rules this follows (Phil)
- Nobody loses an earned badge or earned XP. Older badges stay on profiles, shares and in sets.
- No double XP: a tier already paid via an older badge (or already on the profile) is recorded at **0 XP / 0 OrangeTix**. Counter-only milestones that were never paid are paid at the tier's normal reward (Phil, Dec 2 4:00 PM ET: "They should be paid for what they earned.").
- Each player who is actually paid gets **one** in-app notification explaining the upgrade and the XP / OrangeTix they received (Phil, Dec 2 4:03 PM ET).
- Tiers reached after the switch pay normally, once (award doc id = tier id).
- The server stays authoritative: tiers are granted only by server counters or verified server jobs.
- Live families (Timechain TV Watcher, Spark Citizen) are **not** touched: their own server path already pays each tier once. (Grandfathering them at 0 XP could take XP a player is still owed, so the backfill now skips them.)

## Steps
1. **Export first** (User Data team): `users` + every `badge_awards` subcollection, to the backups bucket.
2. **Dry run** (read-only, default): `node functions/scripts/backfill_tier_grandfather.js --out <file>`. Prints per-tier counts and totals only.
3. **Phil reviews** the counts below (fresh dry run on ship day) and OKs.
4. **Apply** needs three switches: `--apply --confirm=GRANDFATHER` **and** `BQ_GRANDFATHER_LIVE_OK=yes` for the live project. Award docs are `create()` only (re-running is a no-op). Counter-only credits increment lifetime points and OrangeTix and write one notice (`notifications/tier_backpay_v1_{uid}`, also `create()` only). Already-paid credits stay 0 XP, tagged `source: grandfather`, `ggSkip: true`. Held, banned, alt-flagged, and under-7-day accounts are not paid; their would-be paying records are written at 0 XP and tagged `excludedPendingReview`.
5. **Flip** `CONSOLIDATION_PHASE = 1`, regenerate the catalog tier ids and `badge-tiers.data.js`, staging first, then functions + hosting together.
6. **Re-run the dry run after the flip**: it must report 0 to write.

## Dry run, Dec 2, 2026 3:54 PM ET (live, read-only, phase 0)
| | |
|---|---|
| User docs scanned | 2,103 |
| Players who qualify for at least one tier | 519 |
| Tier records the apply step would write (0 XP each) | 4,461 |
| Already recorded | 0 |
| By tier | Bronze 2,559 · Silver 1,099 · Gold 526 · Platinum 212 · Diamond 65 |
| Why they qualify | server counter 3,499 · older badge held 962 · tier on profile 0 |
| Older badges held (all families) | 8,571 |
| Older badges below Bronze | 0 (every older badge maps to a tier) |
| Older badges in families that stay display-only (phase 2/3) | 4,426, held by 113 players; untouched, keep paying as today |
| Award-doc reads | 4,461 (cost ~$0.01) |

Families covered: 60 (59 server counters + Proof of Walk km). 56 have at least one qualifying player.

### Decision for Phil (A = recommended)
- **M1 counter-only credits.** 3,499 of the 4,461 credits come from a counter alone (the player passed the new, normalized threshold but never earned the matching older badge, so no XP was paid for that milestone).
  - **A (rec):** record them at 0 XP like the rest. No surprise XP spike at the flip, and the next tier up pays normally.
  - B: let counter-only tiers pay their normal XP at the flip (one-time XP and OrangeTix burst; Security + Spam/Abuse review needed).

### Per family (would write, 0 XP each)
| Family | Bronze | Silver | Gold | Platinum | Diamond | Total |
|---|---|---|---|---|---|---|
| article | 2 | 0 | 0 | 0 | 0 | 2 |
| badge_collector | 174 | 98 | 63 | 32 | 1 | 368 |
| bip | 13 | 8 | 0 | 0 | 0 | 21 |
| chat | 108 | 7 | 0 | 0 | 0 | 115 |
| cipher | 34 | 21 | 9 | 0 | 0 | 64 |
| cipher_peer_key | 12 | 11 | 6 | 1 | 0 | 30 |
| cipher_sats | 0 | 0 | 0 | 0 | 0 | 0 |
| daily_five | 16 | 10 | 1 | 0 | 0 | 27 |
| daily_five_streak | 5 | 4 | 0 | 0 | 0 | 9 |
| daily_triple | 83 | 46 | 17 | 4 | 0 | 150 |
| dm | 17 | 3 | 0 | 0 | 0 | 20 |
| donor | 20 | 14 | 7 | 5 | 4 | 50 |
| explorer | 483 | 203 | 126 | 72 | 52 | 936 |
| flex_all | 15 | 15 | 11 | 6 | 0 | 47 |
| forum | 10 | 2 | 1 | 0 | 0 | 13 |
| forum_reply | 5 | 0 | 0 | 0 | 0 | 5 |
| gift_open | 94 | 30 | 12 | 0 | 0 | 136 |
| gift_sent | 12 | 6 | 2 | 0 | 0 | 20 |
| key_peers | 12 | 9 | 6 | 0 | 0 | 27 |
| lq | 9 | 3 | 1 | 1 | 0 | 14 |
| market_buyer | 0 | 0 | 0 | 0 | 0 | 0 |
| market_listed | 2 | 1 | 0 | 0 | 0 | 3 |
| market_sold | 0 | 0 | 0 | 0 | 0 | 0 |
| peer_hub | 2 | 0 | 0 | 0 | 0 | 2 |
| peer_network | 22 | 9 | 1 | 0 | 0 | 32 |
| poll | 89 | 42 | 16 | 4 | 0 | 151 |
| pow_km | 0 | 0 | 0 | 0 | 0 | 0 |
| predict | 58 | 9 | 4 | 0 | 0 | 71 |
| predict_correct | 9 | 9 | 4 | 3 | 0 | 25 |
| predict_streak | 5 | 5 | 0 | 0 | 0 | 10 |
| predict_top | 15 | 6 | 4 | 0 | 0 | 25 |
| predict_top_month | 9 | 0 | 0 | 0 | 0 | 9 |
| producer | 5 | 1 | 1 | 1 | 0 | 8 |
| pvp | 8 | 0 | 0 | 0 | 0 | 8 |
| pvp_played | 13 | 0 | 0 | 0 | 0 | 13 |
| pvp_win_streak | 1 | 1 | 0 | 0 | 0 | 2 |
| quest | 225 | 101 | 25 | 12 | 0 | 363 |
| quest_days | 55 | 21 | 11 | 0 | 0 | 87 |
| raffle | 20 | 8 | 3 | 2 | 0 | 33 |
| raffle_wins | 2 | 1 | 0 | 0 | 0 | 3 |
| raid | 44 | 34 | 32 | 18 | 0 | 128 |
| raid_boss | 26 | 0 | 0 | 0 | 0 | 26 |
| raid_wins | 2 | 0 | 0 | 0 | 0 | 2 |
| sats | 90 | 71 | 31 | 15 | 1 | 208 |
| say_hi | 36 | 17 | 7 | 0 | 0 | 60 |
| sf | 111 | 17 | 12 | 7 | 1 | 148 |
| sf_contributor | 58 | 24 | 12 | 0 | 0 | 94 |
| shop | 38 | 22 | 21 | 12 | 5 | 98 |
| spin | 104 | 33 | 15 | 0 | 0 | 152 |
| spin_closet | 36 | 13 | 7 | 5 | 0 | 61 |
| spin_streak | 24 | 21 | 11 | 0 | 0 | 56 |
| streak | 123 | 63 | 18 | 7 | 0 | 211 |
| tctv_daily | 29 | 15 | 4 | 0 | 0 | 48 |
| tip | 14 | 1 | 1 | 0 | 0 | 16 |
| tip_received | 15 | 9 | 9 | 4 | 0 | 37 |
| tip_sats | 3 | 3 | 3 | 1 | 1 | 11 |
| topic_channels | 2 | 0 | 0 | 0 | 0 | 2 |
| topic_comment | 2 | 0 | 0 | 0 | 0 | 2 |
| trivia_correct | 105 | 26 | 6 | 0 | 0 | 137 |
| trivia_streak | 33 | 26 | 6 | 0 | 0 | 65 |


## Decision M1 (Phil, Dec 2, 2026, 4:00 PM ET)
Phil, his words: "They should be paid for what they earned." And at 4:03 PM ET: "Yeah just make sure each user affected gets a notification explanation summary."

- **Counter-only credits** (passed the new threshold, never earned the matching older badge) are paid at the tier's normal XP and OrangeTix at the switch.
- **Older-badge credits** stay 0 XP / 0 OrangeTix (already paid). If a player has both a counter and an older badge at that tier or higher, it is treated as already paid.
- **One notification per paid player**, idempotent, copy in `/workspace/private/badge-tiers-1120/backpay-review.md` for Phil to approve.
- **Abuse holds:** banned, age-gate held, alt-flagged (`flagged` or `multiAccount`), or accounts younger than 7 days are not paid, pending Security / Spam-Abuse review.

## Dry run, Dec 2, 2026 4:06 PM ET (live, read-only, M1 back-pay)
Nothing written. Classification now prefers an older badge over the counter, so the earlier 3,499 "counter" figure is split into never-paid vs already-paid.

| | |
|---|---|
| User docs scanned | 2,106 |
| Players who qualify for at least one tier | 520 |
| Never-paid credits that would be **paid** | **757 records, 68,560 XP, 309 OrangeTix** |
| Players who would get one notification | 258 |
| Already-paid / zero-XP records (older badges, plus excluded locks) | 3,705 |
| Why they qualify | counter (never paid) 977 · older badge held 3,485 · tier on profile 0 |
| Of the 977 never-paid: paid 757, excluded pending review 220 | |
| Excluded users (pending review) | 56 (banned 45, held 23, alt-flagged 11, very new 11; a user can match more than one). Withheld: 22,770 XP and 129 OrangeTix |
| Already recorded | 0 |
| Older badges held (all families) | 8,571, every one maps to a tier |

### Paid credits by tier (after exclusions)
| Tier | Records | XP | OrangeTix |
|---|---:|---:|---:|
| Bronze | 336 | 3,360 | 0 |
| Silver | 230 | 11,500 | 0 |
| Gold | 158 | 23,700 | 0 |
| Platinum | 24 | 12,000 | 120 |
| Diamond | 9 | 18,000 | 189 |
| **Total** | **757** | **68,560** | **309** |

### Largest per-player totals (anonymized, payable only)
| Rank | XP | OrangeTix | Paid tiers | Already-paid tiers |
|---|---:|---:|---:|---:|
| 1 | 3,380 | 26 | 14 | 117 |
| 2 | 2,890 | 5 | 28 | 63 |
| 3 | 2,450 | 5 | 24 | 47 |
| 4 | 2,410 | 15 | 12 | 60 |
| 5 | 2,140 | 0 | 24 | 60 |
| 6 | 2,070 | 21 | 4 | 7 |
| 7 | 2,070 | 21 | 4 | 8 |
| 8 | 2,070 | 21 | 4 | 7 |
| 9 | 2,060 | 21 | 3 | 8 |
| 10 | 2,060 | 21 | 3 | 8 |

## Rollback
- Before the flip: nothing to roll back (dry run only).
- After the apply: 0-XP docs are tagged `source: grandfather`. Paid docs are tagged `source: grandfather-backpay` and have already incremented lifetime points and OrangeTix; rolling those back needs a separate, reviewed clawback, not a silent delete. Notices are `notifications/tier_backpay_v1_{uid}`.
- After the flip: set `CONSOLIDATION_PHASE = 0` and redeploy; older ids pay again only for people who never earned them.
