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
| Billing | Stripe Checkout + webhooks |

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
| `STRIPE_SECRET_KEY` + price IDs | Subscription checkout |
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
- Candidate session endpoints require a session-scoped token issued at session start, bound to
  one assessment and one session id.
- Auth, signup, verification-code request and verify, and code execution are rate limited in Redis.
- There is deliberately no unauthenticated endpoint that reveals whether an account exists.

## Transparency

The scoring rubric, the bias-audit algorithm, and its stated limitations are published at
`/transparency`. Each assessment can export an AI disclosure document from the Fairness Report
tab. Scores are advisory — the product does not make hiring decisions.
