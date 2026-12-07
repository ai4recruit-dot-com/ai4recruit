<p align="center">
  <img src="frontend/public/Ai4see-logo-CFFvlTlG.png" alt="AI4RECRUIT" height="72" />
</p>

<h1 align="center">AI4RECRUIT</h1>

<p align="center">
  <b>Know more. Before you interview.</b><br/>
  AI-generated, role-specific proof of skills assessments - proctored in the browser,<br/>
  scored with the reasoning behind every answer.
</p>

<p align="center">
  <a href="https://www.ai4sees.com/ai4recruit">Live site</a> ·
  <a href="#-quick-start-local">Quick start</a> ·
  <a href="#-admin-panel">Admin panel</a> ·
  <a href="#-environment-variables">Configuration</a> ·
  <a href="#-deployment">Deployment</a>
</p>

---

![AI4RECRUIT landing page](docs/screenshots/landing.png)

## ✨ What it does

AI4RECRUIT is a complete hiring-assessment SaaS: recruiters create a test for a role in a minute,
invite candidates by email or spreadsheet, and get a defensible, evidence-backed score for every
candidate - plus live interviews, offer letters, billing and an operator console.

| For recruiters | For candidates | For the business (operator) |
|---|---|---|
| Generate an assessment from a job description (JD autofill) | One link, email-verified with a one-time code | Admin panel: customers, MRR, collected revenue, plan mix |
| Pick the AI that writes the questions - Claude, Gemini, Azure OpenAI, OpenAI, GitHub Copilot or Groq | Proctored in the browser - camera, microphone, face and tab checks, nothing to install | AI usage per provider, with an estimated balance left |
| Review every question before publishing: regenerate one, a skill or all, or tell the AI what to change ("make these tougher") | Environment check before starting: alone, quiet room, face visible | Activate / deactivate accounts, grace periods, dunning |
| MCQ topics + real code challenges (executed against tests) | Timed questions, in-browser code editor | Invoice ledger with GST-ready PDF invoices |
| Bulk-invite from `.xlsx` / `.csv` (up to 500 rows) | Score + explanation at the end | Support inbox fed by the public help assistant |
| Pipeline, per-candidate report, fairness / bias audit | Opens in the mobile app when installed | Razorpay subscriptions and autopay with webhook-safe upgrades |
| Live interview rooms (video + shared code editor) | | |
| Offer letters, signed online, with an optional company logo | | |

### Screenshots

| Recruiter sign-in | Sign-up |
|---|---|
| ![Recruiter sign-in](docs/screenshots/recruiter-login.png) | ![Sign-up](docs/screenshots/signup.png) |

## 🛡 Admin panel

The operator console at **`/admin`** - what you see after signing in at `/admin/login`:

![AI4RECRUIT admin panel - overview](docs/screenshots/admin-overview.png)

| Admin sign-in (with show/hide password) |
|---|
| ![Admin sign-in](docs/screenshots/admin-login.png) |

- Visiting any `/admin/*` page without a valid admin session redirects to **`/admin/login`** and
  returns you to the page you asked for after sign-in.
- There is no admin sign-up screen by design - see [Creating the first admin](#-creating-the-first-admin).

## 🧱 Tech stack

| Layer | Choice |
|---|---|
| Frontend | React 18, Vite 5, Tailwind CSS, React Router 6 |
| Backend | Node.js 18+ (tested on 24), Express, ES modules |
| Database | Upstash Redis (REST) |
| Auth | JWT - 7-day recruiter, 8-hour admin, 6-hour candidate session tokens |
| AI | Azure OpenAI (primary) or Groq / Llama - question generation, scoring, support bot |
| Code execution | Judge0 CE via RapidAPI |
| Real-time | socket.io - interview signalling + shared editor, WebRTC video |
| Email | Resend |
| Payments | Razorpay Orders + webhooks (Stripe kept for legacy subscriptions) |
| Hosting | Frontend on Vercel, backend on Render (or Railway) |

## 📁 Project structure

```
.
├── backend/                 Express API (port 5000)
│   ├── server.js            entry point (HTTP + socket.io)
│   ├── app.js               routes, CORS, guards
│   ├── config/              env loading + boot-time config doctor
│   ├── data/store.js        every Redis read/write
│   ├── domain/              business rules (assessment, billing, identity, support)
│   ├── routes/              auth, recruiter, candidate, admin, billing, interview, offer …
│   ├── jobs/                dunning sweep, mail queue
│   ├── email/ pdf/          email templates, invoice / answer-key PDFs
│   ├── scripts/             db backup / restore / prune, seed test accounts, docs
│   └── tests/               security, integrity, routes, feature suites
├── frontend/                React app (port 3000)
│   ├── src/pages/           public, auth, recruiter, candidate, admin, shared
│   ├── src/components/      UI kit + feature components
│   └── vite.config.js       dev proxy /api -> backend
├── api/                     Postman collection (full API surface)
├── docs/                    feature PDFs + screenshots
├── mobile/                  deep-link contract for the Flutter app
└── scripts/dev.mjs          runs backend + frontend together
```

## 🚀 Quick start (local)

**Prerequisites:** Node.js 18 or newer, npm, and an Upstash Redis database (free tier is fine).

```bash
# 1. Install both halves
npm run install:all

# 2. Create your env files from the templates
cp backend/.env.example  backend/.env
cp frontend/.env.example frontend/.env

# 3. Fill in backend/.env - at minimum:
#      JWT_SECRET                 (32+ chars)
#      UPSTASH_REDIS_REST_URL
#      UPSTASH_REDIS_REST_TOKEN
#      at least one AI key: ANTHROPIC_API_KEY, GEMINI_API_KEY, AZURE_OPENAI_*,
#      OPENAI_API_KEY, GITHUB_COPILOT_TOKEN or GROQ_API_KEY   (for AI question generation)

# 4. Run backend + frontend together
npm run dev
```

| Service | URL |
|---|---|
| Web app | http://localhost:3000 |
| Admin panel | http://localhost:3000/admin |
| API | http://localhost:5000/api |
| Health check | http://localhost:5000/api/health |

Prefer two terminals? `npm run dev:backend` and `npm run dev:frontend`.

Generate a secret for `JWT_SECRET` / `ADMIN_TOKEN`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

On boot the API prints a **configuration report** - every missing or suspicious setting, what it
breaks, and how to fix it. The server still starts; only the affected feature is switched off.

## ⚙ Environment variables

**Rule: `.env` and `.env.example` always have exactly the same keys** - in `backend/` and in
`frontend/`. The example files are the documented templates (committed, no secrets); the `.env`
files hold the real values and are git-ignored. When you add a variable, add it to both.

### Backend - `backend/.env`

Required:

| Variable | Purpose |
|---|---|
| `JWT_SECRET` | Signs every session token. 32+ characters |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | The database |

Integrations - each one missing disables only its own feature:

| Variable | Enables |
|---|---|
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` | Claude as a question-writing AI (default model `claude-opus-5-5`) |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Google Gemini |
| `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_MODEL` | Azure OpenAI |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI directly |
| `GITHUB_COPILOT_TOKEN`, `GITHUB_COPILOT_MODEL` | GitHub Copilot, through GitHub's Copilot SDK. A fine-grained token with the **Copilot Requests** permission, from an account with a Copilot plan; prompts use that plan's premium requests |
| `GROQ_API_KEY` | Groq |
| `AI_DEFAULT_PROVIDER` | Which configured AI is used when nobody picks one (JD reading, code review, support bot). Admin → AI usage can override it |
| `JUDGE0_API_KEY` | Running candidate code in code challenges |
| `RESEND_API_KEY`, `EMAIL_FROM` | Verification codes, invitations, invoices, offer letters |
| `RAZORPAY_API_KEY`, `RAZORPAY_API_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Paid plans |
| `ADMIN_TOKEN` | Registering admins for the `/admin` panel |
| `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Interview video on restrictive networks |
| `FRONTEND_URL` | CORS allowlist, comma-separated. **First entry is used in email links** |
| `PUBLIC_API_URL` | Public origin of this API (interview socket, email logo). Locally `http://localhost:5000` |
| `INVOICE_*` | Seller details printed on invoices (GSTIN, PAN, address, tax %) |
| `PLAN_*`, `DUNNING_*`, `INACTIVE_*` | Billing cycle, grace period, what a deactivated account can do |
| `APP_*`, `ANDROID_*`, `IOS_*` | Mobile deep links |
| `TEST_MODE_ENABLED`, `TEST_*` | Store-review test accounts (`npm run seed:test-accounts`) |
| `BACKUP_DIR` | Where database backups are written |

Every variable is documented inline in [`backend/.env.example`](backend/.env.example).

### Frontend - `frontend/.env`

| Variable | Local value | Production value |
|---|---|---|
| `VITE_API_URL` | *empty* (Vite proxies `/api` to :5000) | *empty* (Vercel rewrites `/api`) or the backend origin |
| `VITE_SITE_URL` | `http://localhost:3000` | `https://www.ai4sees.com/ai4recruit` |
| `VITE_BRAND_LOGO` | `/Ai4see-logo-CFFvlTlG.png` | same |
| `VITE_SOCKET_URL` | `http://localhost:5000` | backend origin |
| `VITE_EMBED_HOST_ORIGINS` | *empty* | extra iframe hosts, comma-separated |

`VITE_*` values are baked in at build time and are public - never put a secret in them. In
production set them in the Vercel dashboard. Vite reads `.env*` only at startup, so restart
`npm run dev` after changing one. `frontend/.env.development` (dev-only overrides) carries the
same keys.

## 🗄 Database maintenance (backup · restore · cleanup)

All data lives in Upstash Redis. Three scripts look after it - **always back up before deleting**.

```bash
# Full snapshot of every key (type, value, TTL) to BACKUP_DIR
npm run db:backup

# Put a snapshot back (dry run without --yes)
npm run db:restore -- "<path-to-backup>.json" --yes

# Remove every customer and everything they own EXCEPT the accounts you keep.
# Dry run by default; with --yes it takes a full backup first, then deletes.
npm run db:prune -- --keep owner@company.com,demo@company.com --keep-admin ops@company.com
npm run db:prune -- --keep owner@company.com,demo@company.com --keep-admin ops@company.com --yes
```

`db:prune` deletes users, their assessments (and candidate sessions inside them), interviews,
interview rooms, offers, invoices, support queries, per-account indexes, admin logins not kept, and
leftover trial / rate-limit counters. Kept accounts are untouched - unless you add
`--clear-history`, which also empties their plan history, status history and invoice copies
(their current plan and status stay as they are).

## 🔐 Creating the first admin

There is no admin sign-up screen. Registration is an API call gated on `ADMIN_TOKEN` from the
server environment, so whoever holds the deployment controls who becomes an operator.

```bash
# 1. Put a secret in backend/.env  ->  ADMIN_TOKEN=<value>, then restart the API

# 2. Register the admin
curl -X POST http://localhost:5000/api/admin/register \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Ops Admin","email":"ops@yourcompany.com","password":"a-long-strong-password"}'

# 3. Sign in at /admin/login
```

Admin passwords need 10+ characters; admin sessions last `ADMIN_SESSION_TTL` (8h default). An
admin session cannot register another admin - only `ADMIN_TOKEN` can.

## 🧪 Tests

```bash
npm test                 # backend security + integrity + routes + features, then UI checks
npm run test:security    # auth, ownership, token scoping
npm run test:routes      # every route answers as documented
```

## 🌍 Deployment

| Part | Where | Notes |
|---|---|---|
| Frontend | Vercel (`frontend/`) | `npm run build` -> `dist/`. `vercel.json` rewrites `/api/*` and `/.well-known/*` to the backend |
| Backend | Render / Railway (`backend/`) | `node server.js`, health check `/api/health`. Needs WebSocket support for interviews |

1. Set every backend variable in the host's dashboard (`backend/.env` is git-ignored and never deployed).
2. Set `FRONTEND_URL` to every origin that calls the API, production first.
3. Set `PUBLIC_API_URL` to the backend's public origin.
4. Point `vercel.json`'s `/api` rewrite at that backend, or set `VITE_API_URL` instead.
5. Register an admin (above), sign in at `/admin/login`.

See [`DEPLOY-SETTINGS.md`](DEPLOY-SETTINGS.md) for the exact dashboard values.

## 🔄 How it works

**Recruiter.** Sign up, create an assessment (role, seniority, focus area, difficulty mix,
topics - or paste a JD and let it fill itself in), pick the AI model, review the generated
questions, publish, share the link or invite by email / spreadsheet, then read results per
candidate with a fairness report and an exportable AI disclosure document.

**Candidate.** Open the link, verify email with a one-time code, pass the environment check
(camera, microphone, alone in a quiet room), answer timed questions or write code in the
browser, then see the score and explanations.

Topics are either **MCQ** (generated per assessment) or **code challenges** (drawn from a curated
bank and executed against test cases). A code challenge is only offered for programming skills:
word lists settle the obvious ones (Python, SQL → yes; CRM, marketing, finance → no), the AI
decides the rest once (cached in Redis under `skill:codeable`), and the API refuses a code
challenge on any other skill (`SKILL_NOT_CODEABLE`).

### Inviting from a spreadsheet

Upload `.xlsx`, `.xls` or `.csv` with a **name** and an **email** column (common spellings like
"Candidate Name" or "E-mail" are recognised). Before anything is sent you see three groups:
will be invited, cannot be invited (with the reason per row), and already invited. Rows are
refused for a blank name, an invalid address, or a reserved test domain such as `example.com`
that can never receive mail - so the downloadable template's sample rows must be replaced with
real people.

### Choosing the AI and reviewing the questions

Every provider with a key in `backend/.env` appears in the **AI model** picker on the create form
(Claude, Gemini, Azure OpenAI, OpenAI, GitHub Copilot, Groq). Copilot runs through GitHub's
Copilot SDK (`@github/copilot-sdk`), which starts the Copilot runtime as a child process; every
call gets a fresh session with no tools, so the model can only write text. Nothing is saved until
the recruiter has seen the questions:

```
Generate & review ──► draft (Redis, 24 h, no quota spent)
                        │  regenerate all · one skill · one question (same difficulty)
                        │  "Ask AI": free-text change for a skill, all skills, or one question
                        │  switch the AI model for any of the above
                        ▼
                     Publish ──► assessment saved, one quota slot reserved
```

- With one paper for everyone, exactly the questions candidates will see are generated and
  reviewed, in that order. With different questions per candidate, the whole pool the sets are
  drawn from is shown, because any of it can reach a candidate.
- Coding challenges come from the curated bank and are listed read-only.
- Endpoints (all under `/api/recruiter/assessments`): `GET /ai-providers`, `POST /drafts`,
  `GET /drafts/:id`, `POST /drafts/:id/regenerate`, `POST /drafts/:id/refine`,
  `POST /drafts/:id/topics/:t/questions/:q/regenerate`, `POST /drafts/:id/topics/:t/questions/:q/refine`,
  `POST /drafts/:id/publish`, `DELETE /drafts/:id`. The one-step `POST /` still works for API clients.
- The AI used is stored on the assessment (`aiProvider`) and named in the AI disclosure document.
- Claude is called through the official `@anthropic-ai/sdk`; the others use their OpenAI-compatible
  chat endpoints.

### AI usage and balance (admin)

**Admin → AI usage** shows each provider's calls, tokens and estimated cost (this month and all
time), its last success and last error, and lets the admin hide a provider from recruiters or make
it the default.

No provider reports its remaining credit to an API key, so the **balance is an estimate**: the
admin enters what they loaded on the provider's account, and every call's tokens are priced
(list prices, or the admin's own) and subtracted. When a provider actually refuses a call for lack
of credit, the card turns to **Out of credit** and recruiters get a clear message. The provider's
own dashboard remains the real bill. Metering lives in Redis under `ai:usage:*`, `ai:status:*`
and `ai:settings`.

### Company logo on offer letters

A recruiter can upload a PNG or JPEG logo in **Settings → Company branding**. It appears on the
candidate's offer page, the offer PDF and (when `PUBLIC_API_URL` is set) the offer email. Removing
it returns letters to the plain layout. The image is stored under `logo:<email>`, not on the user
record, and is capped at 300 KB.

---

# Technical reference

## API reference

`api/AI4RECRUIT.postman_collection.json` is the complete API surface - 67 requests with real
request bodies, every response code, and scripts that capture tokens into collection variables so
a top-to-bottom run works without pasting anything by hand. Import it into Postman or Insomnia and
set `baseUrl`.

Point `baseUrl` at the **API origin**, not the frontend. The frontend rewrites `/api/*`, which
works for REST but not for the interview WebSocket namespace.

The last folder, *Authorisation negative tests*, is the one worth running after any auth change:
no token, forged token, wrong role, a candidate token replayed against another assessment, an
interview link used on another room.

Endpoints added since the collection was exported, and not yet in it:

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/billing/invoices` | recruiter | This account's invoices |
| `GET /api/billing/invoices/:id` · `/pdf` | recruiter | One invoice, and its PDF |
| `GET /api/admin/payments` | admin | The platform-wide invoice ledger |
| `GET /api/admin/payments/:id` · `/pdf` | admin | One invoice, and its PDF |
| `GET /api/admin/customers/:email/payments` | admin | One customer's payments |
| `POST /api/admin/customers/:email/activate` | admin | Switch an account back on |
| `POST /api/admin/customers/:email/deactivate` | admin | Switch an account off |
| `GET /api/admin/support/queries` | admin | The support queue |
| `PATCH /api/admin/support/queries/:id` | admin | Change status, add an internal note |
| `POST /api/admin/support/queries/:id/reply` | admin | Reply to the sender by email |
| `GET /api/support/topics` | public | Widget greeting and quick topics |
| `POST /api/support/chat` | public | Ask the assistant |
| `POST /api/support/queries` | public | Leave a query for a human |
| `GET /api/support/queries/:id?email=` | public | Check your own reference |
| `GET /api/app-links/config` | public | How to address the mobile app |
| `GET /api/app-links/resolve?to=` | public | Every form of one deep-link target |
| `GET /.well-known/assetlinks.json` | public | Android App Links verification |
| `GET /.well-known/apple-app-site-association` | public | iOS Universal Links verification |

## Admin panel internals

An internal console at `/admin` for the customer side of the business. The customer of
AI4RECRUIT is the **recruiter and the company they hire for** - candidates are the recruiter's
data, so nothing in the panel or its API returns a candidate name, email, answer or score.
Candidate activity appears only as counts.

| Route | What it shows |
|---|---|
| `/admin/login` | Sign in. No registration link, by design |
| `/admin` | Customers, paying accounts, MRR, revenue collected, plan mix, account health |
| `/admin/customers` | Every customer - searchable, filterable by plan **and account status**, sortable, paginated |
| `/admin/customers/:email` | One customer: company, contact, billing, payments, plan history, usage, and the activate/deactivate switch |
| `/admin/payments` | The invoice ledger - every payment on the platform, with PDF download |
| `/admin/support` | Questions left with the help widget, answerable by email from the panel |

The overview shows **MRR and collected revenue side by side on purpose**. MRR is a projection from
the plan mix; collected is the invoice ledger - what actually cleared. A gap between them is the
thing worth noticing, so neither stands in for the other.

### Customer records

Company details are stored on the recruiter account and editable from **Settings → Company**:
company name, website, industry, size, the recruiter's job title, phone and country. All optional,
all additive - accounts created before these fields existed read back with nulls rather than
failing.

Where a company name has not been filled in, the panel falls back to the email domain, excluding
free-mail providers: a gmail address says nothing about which company a recruiter belongs to. The
dashboard tracks how many records are complete, and `?hasCompany=false` lists the ones that are
not.

### Pagination

`GET /api/admin/customers` pages, searches, filters and sorts server-side and returns the range it
actually served:

```json
"pagination": { "page": 2, "pageSize": 20, "total": 137, "totalPages": 7,
                "hasPrev": true, "hasNext": true, "from": 21, "to": 40 }
```

Render `from`/`to` rather than recomputing them from `page`: a page past the end is clamped to the
last page, so client-side arithmetic would disagree with the rows on screen. Filtering client-side
has the same problem in a worse form - a match that falls on another page simply disappears.

## Plans and quotas

| Plan | Price | Assessments | Candidates / month | Code challenges |
|---|---|---|---|---|
| Starter (`free`) | ₹0 | 3, lifetime | 10 | no |
| Growth (`growth`) | ₹4,999 / mo | unlimited | 50 | no |
| Enterprise (`scale`) | ₹14,999 / mo | unlimited | 500 | yes |

Prices and quotas live in `backend/domain/billing/plans.js` and are the only copy. `/pricing`, the admin
panel and `GET /api/billing/plan` all read from there, so changing a price or renaming a tier takes
effect everywhere at once - the marketing copy cannot drift from what is charged or enforced.

The three free assessments are a **lifetime consumed-quota counter**, and only assessments created
*while on the free plan* spend it:

- Create 1 on free → 1 spent, 2 remaining
- Upgrade to Growth, create 10 more → still 1 spent; paid creations never touch the free counter
- Downgrade back to free → allowed, 2 remaining
- Spend all 3 → creating another on free is refused, and so is downgrading back to free, because
  there would be no allowance left to return to

Deleting an assessment does not return the slot - otherwise delete-and-recreate would be unlimited
free usage. The counter is incremented inside the same lock that checks it, so two simultaneous
creates cannot both pass a "1 remaining" test.

Limits live in `backend/domain/billing/plans.js`, and both the pricing page and `GET /api/billing/plan` read
them from there, so the marketing copy and the enforced limit cannot drift apart.

### Payment integrity

`POST /api/billing/razorpay/verify` upgrades an account only when all four hold: the HMAC signature
matches, the order was one we created for that account, Razorpay itself reports the payment
captured, and the captured amount is at least the ordered amount. The payment id is then claimed
exactly once, so a replayed verify - or the webhook arriving at the same moment - cannot upgrade
twice. The amount is always read from the server-side catalogue; nothing about the price comes from
the client.

### Invoices

Every captured payment produces a numbered invoice - `A4R-<year>-<hex>` - emailed immediately with
a PDF attached, listed on the customer's `/recruiter/billing` page, and filed in the ledger the
admin panel reads. Both the verify path and the webhook call the same `finalisePayment()`, so a
payer who closes the tab before verification still gets their invoice.

An invoice never recomputes a price. Amount, plan name and period are copied from what the gateway
reported and stored flat, so re-downloading a two-year-old invoice shows what was actually charged
rather than today's catalogue. `INVOICE_TAX_PERCENT` splits that same total into an **inclusive**
net + tax breakdown - switching it on changes how a charge is described, never what it was.

### Autopay (Razorpay Subscriptions)

Paid plans are sold as **monthly autopay**. The customer approves a mandate once in Razorpay Checkout
(card, UPI AutoPay or netbanking), the first month is charged straight away, and Razorpay debits the
same amount every month after that until it is cancelled.

```
subscribe ──► month 1 charged ──► subscription.charged (each month) ──► period extended + invoice emailed
                                    │
     cancel (Billing page, bank or UPI app) ──► no more debits; plan works until the paid period ends
     every retry of a debit fails (halted)   ──► "payment failed" email; same as cancel
                                    │
                         period ends ──► account read-only + "payment overdue" email
```

- Cancelling never shortens what was paid for: cancel on day 20 of 30 and the plan works to day 30.
- While a mandate is live, `AUTOPAY_GRACE_DAYS` (default 3) extra days cover Razorpay's retries and a
  late webhook. A cancelled or halted mandate gets none.
- **Required setup:**
  1. Enable **Subscriptions** on the Razorpay account.
  2. In Razorpay → Settings → Webhooks, add `https://<api-host>/api/billing/razorpay/webhook` with the
     events `payment.captured`, `order.paid` and every `subscription.*` event.
  3. Set the same secret as `RAZORPAY_WEBHOOK_SECRET` on the API.

  Without the webhook secret, autopay is refused and checkout falls back to a one-time monthly
  payment. This is on purpose: renewals arrive only by webhook.
- Razorpay Plans (`AI4RECRUIT Growth`, `AI4RECRUIT Enterprise`) are created automatically on first
  use, one per price, and cached in Redis under `rzp:plan:*`.

### Subscription expiry and account deactivation

Plans are sold monthly, and now actually expire. `backend/domain/billing/billingCycle.js` is the single set of
rules; `backend/jobs/dunning.js` runs them on a timer and sends the mail.

```
payment ──► PLAN_CYCLE_DAYS (30) ──► expiry ──► PLAN_GRACE_DAYS (7) ──► DEACTIVATED
              reminders at 7/3/1d      "lapsed" email     works normally    admin-only recovery
```

- **Free accounts are never deactivated for non-payment.** The free quota is what limits them.
- A deactivated account is refused at `POST /api/auth/login` **and** on every authenticated
  endpoint, via the `guardInactiveAccounts` prefix guard in `app.js`. Blocking only the login would
  leave a 7-day recruiter token fully usable for the rest of the week.
- **Reactivation is administrator-only.** There is no customer-facing route that does it, so an
  account cannot pay its way back in, and one an operator closed cannot be reopened by a stray
  webhook. An operator uses the switch on `/admin/customers/:email`, usually with a granted period
  so the next sweep does not immediately re-suspend it.
- Nothing is deleted. Assessments, candidates and reports come back exactly as they were.

The rules are evaluated live on the request path as well as by the sweep, so an account whose grace
window ends between two sweeps is still refused at the door rather than staying open until the next
run - and the request path persists that decision so the panel and the login screen never disagree.

Set `AUTO_SUSPEND_ON_OVERDUE=false` on staging to keep expired accounts usable.

## Support assistant

A help widget on the public site - the landing page, the sign-in screen and the pricing page.

It is on the **public** side deliberately. The person who most needs it is the one who cannot get
past the sign-in screen: a deactivated account has no dashboard left to explain itself, and
reactivation is an operator action, so the only useful thing the product can do is say so clearly
and take their message.

Two layers, in `backend/domain/support/knowledgeBase.js`:

1. **Scripted answers**, matched first and always available. Everything about activation, billing
   and suspension is written out rather than generated, because those answers must be identical
   every time and must work with no AI provider configured.
2. **The configured model**, given the same knowledge base as context, for everything else. It is
   never handed a customer record, never told to reveal account state, and never allowed to say
   that someone can reactivate themselves.

Anything it cannot answer becomes a support query: stored, emailed to `SUPPORT_INBOX_EMAIL` with
the chat transcript attached, acknowledged to the sender with a `SUP-XXXXXXXX` reference, and shown
in `/admin/support` where an operator replies by email.

A signed-in recruiter's own plan and status are given to the assistant as context. An anonymous
visitor's are not - a public endpoint that reported account status by email address would be an
account-status oracle.

## Mobile deep links

An emailed assessment, interview or offer link opens the Flutter app when it is installed and the
website when it is not.

```
                 Email
                   │
                   ▼
                 link            https://<site>/open?to=/assess/<id>
                   │
          ┌────────┴────────┐
          │                 │
    App installed       App not installed
          │                 │
          ▼                 ▼
      📱 Flutter App     🌐 Website
```

**Every identifier lives in `backend/.env`** - `ANDROID_PACKAGE_NAME`, `IOS_BUNDLE_ID`,
`APP_SCHEME`, `PLAY_STORE_URL`, `APP_STORE_URL`. The web app fetches them from
`GET /api/app-links/config` at runtime and hard-codes nothing, so shipping a renamed or re-published
app is an environment change and a restart, with no frontend rebuild.

The fork happens **on the device**, not on the server: an email is composed long before it is
opened, on a different machine, and a browser has no "is this app installed?" API. So `/open` gives
the recipient both buttons, tries the app behind that choice, and detects success by whether the tab
gets backgrounded. If nothing takes the URL within ~1.6s it says so and offers the store and the
browser. The recipient can tick "remember this choice", and `APP_LINK_DEFAULT` (`ask` / `app` /
`web`) sets the default.

`APP_LINKS_ENABLED=false` - the default - makes every emailed link the plain website URL it was
before, with no interstitial. Leave it off until the app is published.

`/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association` are generated from the
environment by the API and proxied at the web origin by `frontend/vercel.json`, because the
platforms verify them against the site the links point at. Both **404 when unconfigured**, on
purpose: a failed verification is cached for a long time, so publishing an empty claim is worse than
publishing none.

The `to=` parameter is attacker-controlled and treated that way on both sides. Absolute URLs,
`javascript:`, protocol-relative `//evil.com`, and the backslash spellings browsers normalise into
it (`/\evil.com`, `\/evil.com`) all collapse to `/` rather than being repaired.

See [`mobile/README.md`](mobile/README.md) for the Flutter side: the values that must match, the
intent filters, and the URLs the app receives.

## SEO

The app serves one `index.html` to every route, so without per-route metadata every URL would share
one title, one description and one canonical. `frontend/src/lib/seo.js` provides a `useSeo()` hook
that writes title, description, canonical, robots, Open Graph, Twitter and JSON-LD per page and
restores them on unmount. No new dependency - React Helmet would be a provider and a package for
what is a few lines of DOM writing.

Only four pages are indexable: `/`, `/pricing`, `/signup`, `/login`. Everything else is a private
URL that happens to be public - a candidate assessment, an interview room, a signed offer letter -
or is behind a login. Those set `noindex` at runtime, and `AppShell` and `AdminShell` set it once
for every screen inside them so a page added later is covered without anyone remembering.
`public/robots.txt` blocks the same paths plus anything carrying a `?t=` or `?token=`; blocking the
crawl alone would not stop a URL discovered elsewhere from being listed, which is why both exist.

Structured data comes from live data where it exists: the pricing page's `Offer` blocks are built
from the catalogue endpoint, so what a search engine reads and what the checkout charges have one
source.

## Live interviews

Interview rooms are reached from an emailed link, so they cannot require a login. Each link carries
a JWT scoped to **one room and one role**. The room verifies it once on arrival
(`POST /api/interview/access`) and exchanges it for a short-lived socket token; the socket handshake
verifies that again. The role comes out of the verified token, never out of `?role=`.

If interview video connects but shows nothing, check these in order:

1. **`TURN_URLS` is unset.** STUN alone cannot traverse a symmetric NAT. `GET /api/interview/ice`
   returns `hasRelay: false` when no relay is configured, and the room shows a banner saying so.
   This is the most common cause.
2. **Camera permission.** The room requests it on arrival and reports the exact failure - blocked,
   no device, or an insecure origin. Camera access needs https.
3. **Both sides need a camera.** Negotiation starts only once both participants have reported
   media, which is what stops an offer being sent into an empty room.
4. **The socket origin.** The room dials the origin the server reports in
   `access.realtime.url`, because a `/api/*` rewrite does not proxy WebSockets. Set `PUBLIC_API_URL`
   if a proxy rewrites `Host`.

## Hosting notes

The frontend is a static Vite build. The backend is a long-running Node process and needs
WebSocket support for live interviews.

Pick **one** backend host and make the two config files agree - they currently do not:

- `frontend/vercel.json` rewrites `/api/*` to a Render URL.
- `railway.toml` describes a Railway deployment.

Whichever you keep, update or delete the other. If you would rather not proxy at all, set
`VITE_API_URL` on the frontend to the backend's origin and remove the `/api` rewrite - the API
client already reads that variable.

Set `FRONTEND_URL` on the backend to every origin that will call it, comma-separated.

## Security notes

- Recruiter routes require a bearer token; ownership is checked per assessment.
- The admin panel is a separate role in a separate key space. A recruiter token is refused with
  `NOT_ADMIN` and an admin token is refused on recruiter routes - both are signed with the same
  key, so the `role` claim is the only thing separating a customer from an operator.
- Admin registration is gated on `ADMIN_TOKEN` from the environment, compared in constant time.
  There is no self-serve admin signup, no registration screen, and no first-run bootstrap that
  silently creates one. An admin session cannot register another admin.
- The admin API never returns candidate names, emails, answers or scores - only counts.
- The frontend route guard confirms the token with `GET /api/auth/me` before rendering anything.
  Reading `exp` out of the stored token is enough to skip a doomed request, but not to gate a
  route - a hand-written token with a distant `exp` would otherwise render the whole dashboard.
- Candidate session endpoints require a session-scoped token issued at session start, bound to
  one assessment and one session id.
- Interview rooms require a link token scoped to one room and one role, verified on the REST
  call and again on the socket handshake. A room id on its own grants nothing.
- Assessments are invite-only. An email the recruiter never invited cannot request a verification
  code or start a session, and each invited email gets exactly one attempt.
- Auth, signup, verification-code request and verify, code execution, billing orders and interview
  access are rate limited in Redis.
- There is deliberately no unauthenticated endpoint that reveals whether an account exists.

## Transparency

The scoring rubric, the bias-audit algorithm, and its stated limitations are published at
`/transparency`. Each assessment can export an AI disclosure document from the Fairness Report
tab. Scores are advisory - the product does not make hiring decisions.
