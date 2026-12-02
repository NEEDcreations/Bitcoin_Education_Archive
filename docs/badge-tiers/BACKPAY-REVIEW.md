# Security / Spam-Abuse review: five-tier badge back-pay

Prepared Wed Dec 2, 2026, 4:06 PM ET. Branch `feat/badge-tiers-consolidate-1120`, draft [PR #414](https://github.com/NEEDcreations/Bitcoin_Education_Archive/pull/414).

**Nothing has been written to live.** The only live access was a read-only dry run (no `--apply`, no `BQ_GRANDFATHER_LIVE_OK`). Output is aggregates only: no uids, emails or usernames were printed or saved.

## What Phil decided
- Dec 2, 4:00 PM ET, his words: "They should be paid for what they earned."
- Dec 2, 4:03 PM ET, his words: "Yeah just make sure each user affected gets a notification explanation summary."

## Payment rule (M1)
- **Pay** the tier's normal XP and OrangeTix when the player's server counter meets the new threshold **and** they do not already hold an older badge (or the tier itself) that proves that tier or a higher one.
- **Do not pay** (write a 0-XP, 0-ticket award doc) when an older badge already covers that milestone. Those XP/tickets were paid when the older badge was earned.
- Live families (Timechain TV Watcher, Spark Citizen) are not in this run; their own server path already pays each tier once.
- Award docs are `create()` only, so a second apply is a no-op and a real award is never overwritten.
- Lifetime `points` and `orangeTickets` go up. Weekly and monthly XP are **not** incremented, so this does not spike this week's leaderboard with years of progress at once.
- Daily XP caps are bypassed (Phil's standing rule for tier XP). Favor points are not granted. There is no Global Chat GG burst (`ggSkip: true`).
- Live writes still need all three switches: `--apply --confirm=GRANDFATHER` and `BQ_GRANDFATHER_LIVE_OK=yes`.

## Abuse holds (excluded pending review)
A player is not paid if any of these aggregate signals fire. Their would-be paying records are written at 0 XP and tagged `excludedPendingReview`, so the phase-1 flip cannot pay them automatically. After review, those docs can be deleted and the player repaid.

| Signal | How it is detected |
|---|---|
| Banned | `users.banned`, `users.ban_reason`, `users.satsDisabled`, or `faucet_ledger.banned` |
| Held | uid is on `config/ageGateHeld` (fail closed: if the list cannot be read, the script exits and writes nothing) |
| Alt-flagged | `users.flagged` or `users.multiAccount` |
| Very new | account created less than **7 days** ago (`realAccountAt`, else `createdAt` / `joinedAt` / `createdAtMs`) |

A user can match more than one signal. Age unknown is reported only if they also match another flag; a missing created-at alone does not exclude them.

### Dry-run holds (Dec 2, 4:06 PM ET)
- **56 users** excluded, **220** records, **22,770 XP** and **129 OrangeTix** withheld.
- Flag hits: banned 45, held 23, alt-flagged 11, very new 11.

Please review this group before any apply. Recommended: leave them locked at 0 XP unless a reviewer clears a specific account.

## Totals that would pay (after exclusions)
Read-only dry run against live, phase 0, 4:06 PM ET.

| | |
|---|---|
| User docs scanned | 2,106 |
| Players with at least one qualifying tier | 520 |
| **Would pay** | **757 records, 68,560 XP, 309 OrangeTix**, to **258 players** (one notice each) |
| Already-paid / zero-XP records | 3,705 (mostly older badges; includes the 220 excluded locks) |
| Qualification split | never-paid counter 977 (757 paid + 220 excluded) · older badge 3,485 · profile 0 |

### By tier
| Tier | Records | XP | OrangeTix |
|---|---:|---:|---:|
| Bronze (10 XP) | 336 | 3,360 | 0 |
| Silver (50 XP) | 230 | 11,500 | 0 |
| Gold (150 XP) | 158 | 23,700 | 0 |
| Platinum (500 XP + 5 OT) | 24 | 12,000 | 120 |
| Diamond (2,000 XP + 21 OT) | 9 | 18,000 | 189 |
| **Total** | **757** | **68,560** | **309** |

### Largest per-player totals (anonymized, payable only)
| Rank | XP | OrangeTix | Paid tiers | Already-paid tiers left at 0 XP |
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

Ranks 6–10 look like one Diamond (2,000 XP + 21 OT) plus a small lower-tier remainder. Rank 1 is the largest single credit: 3,380 XP and 26 OrangeTix (one Platinum + one Diamond, plus lower tiers). None of these figures include excluded accounts.

## Notification for Phil to approve
Every player who is actually paid gets **one** in-app bell notification, written by the server to the existing `notifications` collection, in the same transaction as their back-pay. Players who only get 0-XP grandfather records, and excluded accounts, get no notice.

- **Idempotent:** doc id is `tier_backpay_v1_{uid}` (uid characters limited to `[a-zA-Z0-9_-]`). `create()` only, so a re-run cannot post a second copy.
- **Behind the same triple-switch** as the payout. The dry run writes no notices.
- **Opens** the badges screen (`targetType: badges`, `targetId: collection`).
- **Sender:** Bitcoin Quest (system). **Type:** reward. **Icon:** 🏅.
- **Length:** the message is capped at 180 characters, the same limit the bell UI already applies. If the list of tiers would overflow, it keeps the highest ones and ends with "+N more."

**Template (plain explanation + totals + tiers earned):**

> Badges now have 5 tiers. We're paying you for milestones you'd already reached. +{XP} XP[ and +{N} OrangeTix]. You earned: {Family Tier}, {Family Tier}[, +N more].

**Examples:**

> Badges now have 5 tiers. We're paying you for milestones you'd already reached. +10 XP. You earned: Chatter Bronze.

> Badges now have 5 tiers. We're paying you for milestones you'd already reached. +2,160 XP and +21 OrangeTix. You earned: Explorer Diamond, Streak Gold, Chatter Silver.

> Badges now have 5 tiers. We're paying you for milestones you'd already reached. +4,000 XP and +26 OrangeTix. You earned: Spinner Diamond, Quester Platinum, Chatter Gold +5 more.

Please approve, edit, or reject this wording before the apply. The template lives in `NOTICE_EXPLAIN` / `backpayNoticeText()` in `functions/scripts/backfill_tier_grandfather.js`.

## Review points
1. Confirm 68,560 XP and 309 OrangeTix, paid once per tier to 258 players, is an acceptable one-time grant.
2. Confirm excluding the 56 flagged accounts (22,770 XP / 129 OT withheld) until review is the right default.
3. Confirm lifetime points only (no weekly/monthly XP, no Favor, no GG) is the right side-effect profile.
4. Confirm the notification wording above.
5. Apply remains blocked until this review and Phil's ship-card OK. Staging should be run first. User Data should take an export before any apply.
6. Rollback of paid records is not a silent delete: those docs already raised balances. A clawback, if ever needed, is a separate reviewed job. 0-XP `source: grandfather` docs can be listed and removed as before.

## Tests
`tests/test-badge-tier-consolidation.js`: 40 passed, 0 failed, including the new notice test (180-char cap, deterministic id, create-only, triple-switch) and the tests that a held older badge is not paid twice, that excluded accounts get 0 XP, and that dry-run output has no uid samples.

`tests/test-badge-tiers.js`: 27 passed; the 5 remaining failures are the Timechain TV heartbeat cases, which also fail on live `gh-pages` and are not from this change.
