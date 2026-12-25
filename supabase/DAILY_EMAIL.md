# Daily summary email: setup (about 20 minutes, once)

Every evening BizDesk can email the owner a summary: sales, discounts, money received by payment method, expenses,
estimated profit, sales by branch, best sellers, shifts closed (flagging cash short), returns, low stock and overdue payments.

It needs three things: a free email service (Resend), one Edge Function, and a daily timer, all inside your Supabase project.
It only works after the app is connected to Supabase (README Steps 1 to 4), because the server needs your synced data.

## 1. Email service (Resend)
1. Create a free account at resend.com and make an **API key** (API Keys > Create). Copy it.
2. Without a verified domain, Resend only delivers to **the email address you signed up to Resend with**. That is fine for trying it. To email other people (or from your own address) add and verify a domain in Resend > Domains.

## 2. Database functions
Supabase > **SQL Editor** > New query > paste all of `supabase/daily_email.sql` > **Run**.

## 3. Edge Function
1. Supabase > **Edge Functions** > **Deploy a new function** > **Via Editor**.
2. Name it exactly `daily-report`. Delete the sample code and paste all of `supabase/functions/daily-report/index.ts`. **Deploy**.
3. Open the function's settings and turn **Verify JWT** OFF (the timer cannot send a user login; the function protects itself with the secret below).
4. Edge Functions > **Secrets** > add:

| Name | Value |
|---|---|
| `CRON_SECRET` | a long random text you make up (save it, you need it again in step 5) |
| `RESEND_API_KEY` | the key from step 1 |
| `FROM_EMAIL` | optional, e.g. `BizDesk <reports@yourdomain.com>` (needs a verified domain) |
| `TZ_OFFSET_HOURS` | optional, hours ahead of UTC. Default 2 (Malawi) |

## 4. Turn it on in the app
BizDesk > **Settings > Alerts** > tick **Email me a summary every evening** > Save.
The email goes to the address under **Daily report recipient** (or the owner's sign-in email if that is empty).
Wait a few seconds for the app to sync.

## 5. Test it right now
Windows PowerShell (replace the two capital words):

```
curl.exe -X POST "https://YOUR-PROJECT-REF.supabase.co/functions/v1/daily-report" -H "x-cron-secret: YOUR-CRON-SECRET" -H "Content-Type: application/json" -d "{}"
```

You should get a reply like `{"day":"2026-12-24","results":[{"business":"...","to":"...","status":200}]}` and an email within a minute.
To test on yesterday's numbers use `-d "{\"day\":\"yesterday\"}"`.

Common replies: `Forbidden` = the secret does not match. `"skipped":"no email address"` = fill in the recipient in Settings. A Resend `status` 403 = the sender or recipient is not allowed (see step 1, point 2).

## 6. Schedule it
1. Supabase > Database > **Extensions** > enable **pg_cron** and **pg_net**.
2. Open `supabase/daily_email_schedule.sql`, put in your project reference and the same secret, and **Run** it in the SQL Editor.
It sends at 17:30 UTC, which is 19:30 in Malawi. Change `30 17` for another time. To stop: `select cron.unschedule('bizdesk-daily-report');`

## Things to know
- The summary uses what has reached the server. A till that is offline will be included once it syncs.
- "Today" means today in your time zone (`TZ_OFFSET_HOURS`).
- Estimated profit = sales without tax, minus the cost of items sold, minus expenses.
- Resend's free plan allows about 100 emails a day, far more than a daily summary needs.
- The email functions cannot be called from the app or by the public: only by the Edge Function.
