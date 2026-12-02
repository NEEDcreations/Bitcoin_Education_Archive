# Five-tier badges: migration plan for existing players

Prepared Wed Dec 2, 2026 (ET). Branch `feat/badge-tiers-consolidate-1120`. **Nothing has been written to live.** The only live access was one read-only dry run (no `--apply`), aggregates only, no uids, emails or usernames printed or saved.

## Rules this follows (Phil)
- Nobody loses an earned badge or earned XP. Older badges stay on profiles, shares and in sets.
- No double XP: a tier a player already qualifies for is recorded at **0 XP / 0 OrangeTix** before the switch, so it can never pay again.
- Tiers reached after the switch pay normally, once (award doc id = tier id).
- The server stays authoritative: tiers are granted only by server counters or verified server jobs.
- Live families (Timechain TV Watcher, Spark Citizen) are **not** touched: their own server path already pays each tier once. (Grandfathering them at 0 XP could take XP a player is still owed, so the backfill now skips them.)

## Steps
1. **Export first** (User Data team): `users` + every `badge_awards` subcollection, to the backups bucket.
2. **Dry run** (read-only, default): `node functions/scripts/backfill_tier_grandfather.js --out <file>`. Prints per-tier counts and totals only.
3. **Phil reviews** the counts below (fresh dry run on ship day) and OKs.
4. **Apply** needs three switches: `--apply --confirm=GRANDFATHER` **and** `BQ_GRANDFATHER_LIVE_OK=yes` for the live project. Writes only `create()` 0-XP docs tagged `source: grandfather`, `ggSkip: true` (no chat GG burst). Re-running is a no-op.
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

## Rollback
- Before the flip: nothing to roll back (dry run only).
- After the apply: the 0-XP docs are tagged `source: grandfather` and can be listed and removed; they never changed XP or tickets.
- After the flip: set `CONSOLIDATION_PHASE = 0` and redeploy; older ids pay again only for people who never earned them.
