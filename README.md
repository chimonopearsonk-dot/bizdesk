# BizDesk

Multi-branch inventory, purchases, sales, POS, budgets, quotations and reports for shops and hardware stores.
Works offline, syncs between devices through Supabase, installs on computers, phones and tablets.

- **Owner / manager page:** `https://your-site/`
- **Cashier POS page:** `https://your-site/#pos`

## What is in this folder

| Path | What it is |
|---|---|
| `index.html`, `css/`, `js/app.js` | The app screens and business logic |
| `js/sync.js` | Offline storage and syncing with Supabase |
| `js/auth.js` | Sign-in, business set-up, staff accounts |
| `config.js` | **The only file you edit:** your Supabase URL and key |
| `supabase/schema.sql` | The database: tables, security rules, helper functions |
| `sw.js`, `manifest.webmanifest`, `icons/` | Makes the app installable and able to open offline |
| `vendor/` | Libraries the app uses (Supabase client, Excel, PDF), saved locally so nothing loads from other websites |
| `_headers` | Cloudflare Pages settings (caching and basic security headers) |
| `tests/` | Optional developer tests for the sync engine |

All talking to the server happens in **`js/sync.js` and `js/auth.js`** only. That is what keeps a future move away from Supabase small (see "Moving away from Supabase" below).

---

## Step 1: Create the Supabase project

1. In Supabase, click **New project**. Pick a strong database password and save it somewhere safe.
2. Choose the region closest to your branches (South Africa (Cape Town) if it is offered, otherwise Europe).
3. Wait for the project to finish starting.

## Step 2: Create the database

1. Open **SQL Editor** > **New query**.
2. Open `supabase/schema.sql` from this folder, copy everything, paste it in, and click **Run**.
3. You should see "Success. No rows returned". It is safe to run again later.

## Step 3: Sign-in settings

Go to **Authentication**:

1. **Sign In / Providers > Email:** keep it enabled. Turn **"Confirm email" OFF**. (The owner creates staff accounts inside the app, and staff cannot confirm an email they never receive.)
2. **Minimum password length:** 6 or more.
3. **URL Configuration:** set **Site URL** to your Cloudflare address once you have it (Step 7). This is where password-reset links send people.

> Supabase's built-in email sender is limited to a few emails per hour. That is fine for the occasional password reset. If you need more, add your own email service under Authentication > SMTP.

## Step 4: Connect the app to your project

1. In Supabase open **Project Settings > API**.
2. Copy the **Project URL** and the **anon public** key.
3. Paste them into `config.js`:

```js
window.BIZDESK_CONFIG = {
  SUPABASE_URL: "https://xxxxxxxx.supabase.co",
  SUPABASE_ANON_KEY: "eyJ..."
};
```

The anon key is designed to be public. The security rules in the database protect your data. **Never put the `service_role` key anywhere in this project.**

## Step 5: Try it on your computer

```
cd bizdesk
python3 -m http.server 8080
```

Open `http://localhost:8080`. (Any simple web server works. Opening `index.html` by double-clicking will not.)

Click **Create a new business account**, fill in the business name, your name, email and a password. You are the **owner**.

## Step 6: Put it on GitHub

```
cd bizdesk
git init
git add .
git commit -m "BizDesk first version"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/bizdesk.git
git push -u origin main
```

(Create the empty repository on GitHub first. A private repository is fine.)

## Step 7: Host it on Cloudflare Pages

1. Cloudflare dashboard > **Workers & Pages** > **Create** > **Pages** > **Connect to Git** and choose the repository.
2. **Framework preset:** None. **Build command:** leave empty. **Build output directory:** `/`
3. Click **Save and Deploy**. When it finishes you get an address like `https://bizdesk.pages.dev`.
4. Put that address in Supabase **Authentication > URL Configuration > Site URL**.
5. Optional: add your own domain under the Pages project > **Custom domains**.

Every time you push a change to GitHub, Cloudflare redeploys automatically. When you change code, also change `VERSION` in `sw.js` (for example `bizdesk-v2`) so devices pick up the new version.

## Step 8: First-time set-up inside the app

1. Sign in as the owner. In **Settings**: business name, currency, receipt details, tax, payment methods. Add your branches.
2. **Settings > Staff and roles > + Add staff:** give each person their name, email, a password, a role and a branch.
   - **Manager:** every page except Settings.
   - **Cashier:** POS only, for their own branch. They only see their own branch's sales and stock.
3. Add products in **Inventory**, with opening stock for each branch.
4. Set your own **discount-approval PIN** (Settings > Account & sync) so managers can approve large discounts at the till.
5. Cashiers open `https://your-site/#pos` and sign in once. The device stays signed in.

### Installing on devices

- **Android / Chrome, computer:** open the site, then the browser menu > **Install app** (or **Add to Home screen**).
- **iPhone / iPad:** Safari > Share > **Add to Home Screen**.

Each device needs the internet **once** to sign in and download the data. After that it opens and sells without internet.

## Moving your data from the preview version

In the old single-device version: **Settings > Download backup**.
In this version (as owner): **Settings > Import data from a backup file**. Products, customers, sales, expenses and stock levels are carried over, and stock is converted into "Opening balance" movements.

---

## How offline and syncing work

- Everything you do is saved on the device first, then sent to Supabase when there is internet (checked every 15 seconds, and straight away when the connection returns).
- The coloured badge shows the state: **Synced**, **Syncing**, **Offline, N waiting** or **N not saved**.
- Receipt, purchase and quotation numbers include a three-letter device code (for example `S-K3F-0042`) so two tills can never create the same number while offline.
- Stock is calculated from the list of stock movements, never typed over. Two branches selling the same product offline cannot overwrite each other's stock.

### Things to know

- If two people edit the **same record** (for example the same product's price) at the same time, the last one to sync wins.
- A cashier sees only their own branch, so credit-limit checks for a customer who also buys at other branches only count that branch's sales.
- Discount approval by PIN needs internet (it is checked on the server). Without internet the cashier can still sell within their own discount limit.
- Discount limits and stock checks are enforced in the app. The database enforces who can see and change which records, but does not re-check business rules such as discount percentages. A technically skilled cashier could bypass the app's checks.
- Sale, purchase and similar records are kept forever; deleting them is limited to owners and managers.

## Backups

- Supabase's automatic backups depend on your plan. Check **Database > Backups**.
- Whatever your plan, take your own copy now and then: Project Settings > Database > connection string, then
  `pg_dump "postgresql://..." > bizdesk-backup.sql`
- The app also has **Settings > Download backup** (a JSON file) for the data visible to that user.
- Free Supabase projects are paused after about a week without any activity. A shop using the app daily will not hit this, but be aware of it for quiet branches or testing.

## Moving away from Supabase later

- The data is ordinary PostgreSQL. `pg_dump` gives you everything, and `supabase/schema.sql` rebuilds the structure on any Postgres.
- Stock on hand for reports: `select * from stock_on_hand;`
- The app reaches the server only through `js/sync.js` and `js/auth.js`. To move to another backend you either self-host Supabase (the app works unchanged) or rewrite those two files for the new service's API. The screens do not change.

## Security summary

- Every table has Row Level Security. A user can only see their own business. Cashiers can add sales for their own branch only and cannot read purchases, expenses, reports or other branches.
- Only the owner can change business settings, branches and staff.
- Approval PINs are stored hashed in the database and never sent to the browser.
- Five wrong sign-in attempts lock the sign-in form for one minute, and Supabase applies its own rate limits.
- Deactivating a staff member (Settings > Staff) stops them signing in and reading data straight away.

## What has been tested

- `supabase/schema.sql` was run on PostgreSQL 16 and the security rules were checked as owner, manager, cashier, switched-off cashier and a user from a different business (more than 50 checks).
- The sync engine was tested with a cashier selling offline, two owner devices, edit conflicts, deletes and importing an old backup (30 checks, in `tests/`, run against a stand-in for Supabase).
- It has **not yet been run against your live Supabase project**. Do the first-run checklist below once.

### First-run checklist (10 minutes)

1. Create the owner account on one device. Add a branch, a product with stock, and a sale.
2. Add a cashier in Settings. On a second device (or private window) open `/#pos` and sign in as the cashier. You should see the product and its stock.
3. Turn off Wi-Fi on the cashier device and make a sale. The badge says "Offline, 1 waiting". Turn Wi-Fi on. Within seconds it says "Synced" and the owner's Sales page shows the sale.
4. Stock on both devices should now match.

## Troubleshooting

| You see | Do this |
|---|---|
| "new row violates row-level security policy" | A user tried to save something their role cannot change. Check the role in Settings > Staff. |
| Badge "N not saved" | Open Settings > Account & sync to read the message, then tap **Sync now**. |
| Cannot create a business | Re-run `schema.sql`; confirm "Confirm email" is off. |
| Staff account "already registered" | That email already has an account. Use another email. |
| New version not showing | Change `VERSION` in `sw.js`, deploy, then reopen the app twice. |

## Developer tests

```
cd tests
npm install jsdom
node t_sync.js
```

## Licences of bundled libraries

Supabase JS (MIT), SheetJS Community Edition 0.18.5 (Apache-2.0), jsPDF (MIT), jsPDF-AutoTable (MIT).
