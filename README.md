# AI4RECRUIT

Technical hiring assessments you can defend. Recruiters generate role-specific assessments;
candidates take them proctored in the browser; the report shows the reasoning behind every answer.

## Stack

| Layer | Choice |
|---|---|
| Frontend | React 18, Vite, Tailwind CSS, React Router 6 |
| Backend | Node.js, Express (ES modules) |
| Database | Upstash Redis (REST) |
| Auth | JWT — 7-day recruiter tokens, 6-hour candidate session tokens |
| AI | Groq (Meta Llama) — question generation and code review |
| Code execution | Judge0 CE via RapidAPI |
| Real-time | socket.io — shared editor and WebRTC signalling |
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

## How it works ?

**Recruiter.** Sign up, create an assessment (role, seniority, focus area, difficulty mix,
topics), share the link or invite by email, then read results per candidate with a fairness
report and an exportable AI disclosure document.

**Candidate.** Open the link, verify email with a one-time code, grant camera access, answer
timed questions or write code in the browser, then see the score and explanations.

Topics are either **MCQ** (generated per assessment) or **code challenges** (drawn from a curated
bank and executed against test cases).

## API reference

`api/AI4RECRUIT.postman_collection.json` is the complete API surface — 67 requests with real
request bodies, every response code, and scripts that capture tokens into collection variables so
a top-to-bottom run works without pasting anything by hand. Import it into Postman or Insomnia and
set `baseUrl`.

Point `baseUrl` at the **API origin**, not the frontend. The frontend rewrites `/api/*`, which
works for REST but not for the interview WebSocket namespace.

The last folder, *Authorisation negative tests*, is the one worth running after any auth change:
no token, forged token, wrong role, a candidate token replayed against another assessment, an
interview link used on another room.

## Admin panel

An internal console at `/admin` for the customer side of the business. The customer of
AI4RECRUIT is the **recruiter and the company they hire for** — candidates are the recruiter's
data, so nothing in the panel or its API returns a candidate name, email, answer or score.
Candidate activity appears only as counts.

| Route | What it shows |
|---|---|
| `/admin/login` | Sign in. No registration link, by design |
| `/admin` | Customers, paying accounts, MRR, plan mix, upgrade-ready accounts |
| `/admin/customers` | Every customer — searchable, filterable, sortable, paginated |
| `/admin/customers/:email` | One customer: company, contact, billing, plan history, usage |

### Creating the first admin

There is no admin sign-up screen. Registration is an API call gated on `ADMIN_TOKEN` from the
server environment, so whoever holds the deployment controls who becomes an operator — a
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

Registration returns no session token — proving you hold the server secret is not the same as
proving you know the new account's password, so signing in is a separate step. An admin *session*
cannot register another admin either; only `ADMIN_TOKEN` can. Admin passwords need 10 characters,
and admin sessions last 8 hours rather than the recruiter 7 days, because an admin token reads
every customer record.

### Customer records

Company details are stored on the recruiter account and editable from **Settings → Company**:
company name, website, industry, size, the recruiter's job title, phone and country. All optional,
all additive — accounts created before these fields existed read back with nulls rather than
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
has the same problem in a worse form — a match that falls on another page simply disappears.

## Plans and quotas

| Plan | Price | Assessments | Candidates / month | Code challenges |
|---|---|---|---|---|
| Starter (`free`) | ₹0 | 3, lifetime | 10 | no |
| Growth (`growth`) | ₹4,999 / mo | unlimited | 50 | no |
| Enterprise (`scale`) | ₹14,999 / mo | unlimited | 500 | yes |

Prices and quotas live in `backend/lib/plans.js` and are the only copy. `/pricing`, the admin
panel and `GET /api/billing/plan` all read from there, so changing a price or renaming a tier takes
effect everywhere at once — the marketing copy cannot drift from what is charged or enforced.

The three free assessments are a **lifetime consumed-quota counter**, and only assessments created
*while on the free plan* spend it:

- Create 1 on free → 1 spent, 2 remaining
- Upgrade to Growth, create 10 more → still 1 spent; paid creations never touch the free counter
- Downgrade back to free → allowed, 2 remaining
- Spend all 3 → creating another on free is refused, and so is downgrading back to free, because
  there would be no allowance left to return to

Deleting an assessment does not return the slot — otherwise delete-and-recreate would be unlimited
free usage. The counter is incremented inside the same lock that checks it, so two simultaneous
creates cannot both pass a "1 remaining" test.

Limits live in `backend/lib/plans.js`, and both the pricing page and `GET /api/billing/plan` read
them from there, so the marketing copy and the enforced limit cannot drift apart.

### Payment integrity

`POST /api/billing/razorpay/verify` upgrades an account only when all four hold: the HMAC signature
matches, the order was one we created for that account, Razorpay itself reports the payment
captured, and the captured amount is at least the ordered amount. The payment id is then claimed
exactly once, so a replayed verify — or the webhook arriving at the same moment — cannot upgrade
twice. The amount is always read from the server-side catalogue; nothing about the price comes from
the client.

## Live interviews

Interview rooms are reached from an emailed link, so they cannot require a login. Each link carries
a JWT scoped to **one room and one role**. The room verifies it once on arrival
(`POST /api/interview/access`) and exchanges it for a short-lived socket token; the socket handshake
verifies that again. The role comes out of the verified token, never out of `?role=`.

If interview video connects but shows nothing, check these in order:

1. **`TURN_URLS` is unset.** STUN alone cannot traverse a symmetric NAT. `GET /api/interview/ice`
   returns `hasRelay: false` when no relay is configured, and the room shows a banner saying so.
   This is the most common cause.
2. **Camera permission.** The room requests it on arrival and reports the exact failure — blocked,
   no device, or an insecure origin. Camera access needs https.
3. **Both sides need a camera.** Negotiation starts only once both participants have reported
   media, which is what stops an offer being sent into an empty room.
4. **The socket origin.** The room dials the origin the server reports in
   `access.realtime.url`, because a `/api/*` rewrite does not proxy WebSockets. Set `PUBLIC_API_URL`
   if a proxy rewrites `Host`.

## Deployment

The frontend is a static Vite build. The backend is a long-running Node process and needs
WebSocket support for live interviews.

Pick **one** backend host and make the two config files agree — they currently do not:

- `frontend/vercel.json` rewrites `/api/*` to a Render URL.
- `railway.toml` describes a Railway deployment.

Whichever you keep, update or delete the other. If you would rather not proxy at all, set
`VITE_API_URL` on the frontend to the backend's origin and remove the `/api` rewrite — the API
client already reads that variable.

Set `FRONTEND_URL` on the backend to every origin that will call it, comma-separated.

## Security notes

- Recruiter routes require a bearer token; ownership is checked per assessment.
- The admin panel is a separate role in a separate key space. A recruiter token is refused with
  `NOT_ADMIN` and an admin token is refused on recruiter routes — both are signed with the same
  key, so the `role` claim is the only thing separating a customer from an operator.
- Admin registration is gated on `ADMIN_TOKEN` from the environment, compared in constant time.
  There is no self-serve admin signup, no registration screen, and no first-run bootstrap that
  silently creates one. An admin session cannot register another admin.
- The admin API never returns candidate names, emails, answers or scores — only counts.
- The frontend route guard confirms the token with `GET /api/auth/me` before rendering anything.
  Reading `exp` out of the stored token is enough to skip a doomed request, but not to gate a
  route — a hand-written token with a distant `exp` would otherwise render the whole dashboard.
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
tab. Scores are advisory — the product does not make hiring decisions.
