# Premium: manual revoke and restore (bitcoin / Lightning, and any other case)

Written Dec 2, 2026 (Red Team #322 re-review, L1-4). Bitcoin payments over Lightning are final: there is no
refund or chargeback signal from BTCPay, so nothing takes Premium away on its own. Stripe handles card refunds and
disputes by itself (a full refund or a dispute freezes the perks). Everything below is by hand, by an admin.

## When to revoke
- A BTCPay order was granted but the money never reached the wallet (the daily reconciliation in step 1 finds it).
- BTCPay or a plugin was compromised and invoices were settled without payment (also pause bitcoin: set
  `premium_config/settings.lightningEnabled` to false, or flip the kill switch).
- Abuse or fraud on a card or bitcoin order that Stripe did not already freeze.
- A Stripe dispute you WON (`charge.dispute.closed`, status won): perks stay frozen until you restore by hand.

## 1. Find the order (read-only, Firebase console or admin SDK)
1. Daily check: list `premium_orders` where `provider == 'btcpay'` and `status == 'paid'` since the last check.
   Each one must match an incoming Lightning payment in the receiving wallet (Alby Hub or the Start9 LND/CLN node) for the
   same amount: compare `providerInvoiceId` with the payment's invoice in BTCPay (Invoices page) and the wallet.
   New fields to use: `paymentsSettledCount` (how many Settled Lightning payments BTCPay reported) and
   `settlementProof` (`lightning_payment` on live; `manual_mark_test` only ever appears on staging).
   A live paid order with `settlementProof` missing or `manual_mark_test` is a problem: revoke it.
2. Orders waiting for a person are in `premium_orders` with `status == 'review'` and a row in `premium_review`
   (`btcpay_no_lightning_payment`, `btcpay_additional_status`, `btcpay_not_lightning`, `stripe_not_card`). Nothing was granted for those.
   Decide: pay it out by hand (see step 4) or refund outside the system.
3. Note the buyer's `uid` from the order (`uid` field). Orders from the public page (no account yet) sit in
   `premium_email_entitlements/{keyed hash}` until the buyer signs in: `adminRevokePremium` works on a uid, so for an
   unclaimed purchase set the doc's `revoked: true` by hand in the console and add a row to `premium_admin_audit`.

## 2. Revoke (callable `adminRevokePremium`)
Requirements: admin claim, App Check, a recent sign-in and a fresh authenticator code (the code must be fresh;
a remembered device is not enough). There is no admin-panel button yet; the app already has the fresh-code prompt wired
for this action (`window._showFreshStepUp('adminRevokePremium')`). Until a button exists, call it from the signed-in admin
session in the browser console with the same step-up helper. Verify the exact call on staging before launch.

Payload:
```
{ action: 'revoke', uid: '<player uid>', reason: '<short reason, 300 chars max>', code: '<6-digit fresh code>' }
```
Result: `{ ok: true, action: 'revoke', active: false }`. The entitlement gets `revoked: true`, `users/{uid}.premium` is
updated, and a row is written to `premium_admin_audit` (`action`, `targetUid`, `adminUid`, `reason`, `activeBefore`, `activeAfter`).

What a revoke does NOT do:
- A Founders' Lifetime seat is not returned to sale. `premium_counters/founders.sold` stays. To retire it, add 1 to
  `retired` by hand and note it on the order (`seatRetired: true`).
- It does not stop a card subscription at Stripe. For card orders also cancel the subscription in the Stripe Dashboard.
- Embers already granted stay in the wallet. Set `premium_allowance/{uid}` by hand if they must be removed.

## 3. Restore (mistake, or a won dispute)
Same call with `action: 'restore'` (clears `revoked` and `frozen`). Check the order first. Restoring a frozen order after a
dispute you won is always manual: Stripe's `charge.dispute.closed` does not restore anything on its own.

## 4. Grant by hand after a review (only when you verified the payment)
There is no admin grant tool. For a verified bitcoin payment held in review, mark the order paid and write the entitlement
in the Firebase console following the order's plan (`prepaidUntilMs` = months from now, or `founders: true` plus a seat), add a
`premium_admin_audit` row, then resolve the `premium_review` row (`resolved: true`). Keep it rare; the webhook path is the normal one.

## 5. Missed webhooks
If BTCPay (for example a home server) was offline or the function was down, a paid invoice can sit unprocessed. In BTCPay:
Store, Webhooks, the webhook, Deliveries: redeliver the `InvoiceSettled` event. The handler is idempotent (a once-only marker per
invoice and event), so a redelivery cannot grant twice.

## 6. After any revoke
Tell the player (support email). Write the reason in the audit row. If bitcoin was involved and the cause was a plugin or server
problem, keep `lightningEnabled` false until Red Team has looked at it.
