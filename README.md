# AI4RECRUIT

Technical hiring assessments you can defend. Recruiters generate role-specific assessments;
candidates take them proctored in the browser; the report shows the reasoning behind every answer.

## Stack

| Layer | Choice |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS, React Router 6 |
| Backend | Node.js, Express (ES modules) |
| Database | Upstash Redis (REST) |
| Auth | JWT - 7-day recruiter tokens, 6-hour candidate session tokens |
| AI | Groq (Meta Llama) - question generation and code review |
| Code execution | Judge0 CE via RapidAPI |
| Real-time | socket.io - shared editor and WebRTC signalling |
| Email | Resend |
| Billing | Razorpay Orders + webhooks (Stripe retained for existing subscriptions) |

## Local setup

```bash
npm run install:all
cp backend/.env.example backend/.env   # then fill it in
```

`backend/.env` needs three values before the server will boot. It fails at startup with a list
of what is missing rather than throwing 500s on the first request.

```env
JWT_SECRET=                    # 32+ chars: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
UPSTASH_REDIS_REST_URL=        # https://console.upstash.com
UPSTASH_REDIS_REST_TOKEN=
```

Everything else is optional. Each missing integration prints a warning on boot and disables only
the feature that needs it:

| Variable | Enables |
|---|---|
| `GROQ_API_KEY` | AI question generation and code review |
| `JUDGE0_API_KEY` | Running candidate code for code challenges |
| `RESEND_API_KEY` | Verification codes, invitations, offer letters |
| `ADMIN_TOKEN` | Registering an admin for the `/admin` panel |
| `RAZORPAY_API_KEY` + `RAZORPAY_API_SECRET` | Plan upgrades via Razorpay Checkout |
| `RAZORPAY_WEBHOOK_SECRET` | Upgrades that complete even if the payer closes the tab |
| `TURN_URLS` (+ `TURN_USERNAME`, `TURN_CREDENTIAL`) | Interview video on restrictive networks |
| `STRIPE_SECRET_KEY` + price IDs | The legacy Stripe checkout |
| `FRONTEND_URL` | Comma-separated CORS allowlist; first entry is used in email links |

Then run both halves:

```bash
npm run dev:backend    # :5000
npm run dev:frontend   # :3000  (proxies /api to :5000)
```

### Which API the frontend talks to

Worth understanding once, because getting it wrong produces 404s that look exactly like broken
code:

| File | Loaded when | `VITE_API_URL` | Result |
|---|---|---|---|
| `frontend/.env.development` | `npm run dev` | *empty* | relative `/api` → Vite proxy → **your local :5000** |
| `frontend/.env` | always (dev overrides it) | production API origin | used by `npm run build` |

`src/api.js` falls back to an empty base when that variable is unset. The Vite proxy in `vite.config.js` only
comes into play for a **relative** `/api/...` path, which the client only produces when that
variable is empty. Set it to an absolute origin and the dev server is bypassed entirely - the
browser talks to whatever is deployed, and any endpoint that exists locally but is not deployed yet
answers 404. That is why `.env.development` exists and why it deliberately blanks the variable.

**Vite reads `.env*` files only at startup**, so restart `npm run dev` after changing one.

To develop the UI against the deployed API on purpose, put a full origin in
`frontend/.env.local` - it is git-ignored and overrides both files.

## How it works ?

**Recruiter.** Sign up, create an assessment (role, seniority, focus area, difficulty mix,
topics), share the link or invite by email, then read results per candidate with a fairness
report and an exportable AI disclosure document.

**Candidate.** Open the link, verify email with a one-time code, grant camera access, answer
timed questions or write code in the browser, then see the score and explanations.

Topics are either **MCQ** (generated per assessment) or **code challenges** (drawn from a curated
bank and executed against test cases).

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

## Admin panel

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

### Creating the first admin

There is no admin sign-up screen. Registration is an API call gated on `ADMIN_TOKEN` from the
server environment, so whoever holds the deployment controls who becomes an operator - a
registration form would put that behind nothing but a URL.

```bash
# 1. Put a secret in backend/.env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
#    ADMIN_TOKEN=<that value>   then restart the API

# 2. Register the admin
curl -X POST http://localhost:5000/api/admin/register \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Ops Admin","email":"ops@ai4sees.com","password":"AdminStr0ngPass!2026"}'

# 3. Sign in at /admin/login with that email and password
```

Registration returns no session token - proving you hold the server secret is not the same as
proving you know the new account's password, so signing in is a separate step. An admin *session*
cannot register another admin either; only `ADMIN_TOKEN` can. Admin passwords need 10 characters,
and admin sessions last 8 hours rather than the recruiter 7 days, because an admin token reads
every customer record.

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

## Deployment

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
