# Deployment settings that are not in the repo

`backend/.env` and `frontend/.env` are both git-ignored. Editing them changes
your laptop and nothing else — a deployed server reads its own environment from
its host's dashboard.

That single fact is behind most of what has looked like a bug:

| Symptom | Actual cause |
| --- | --- |
| Logo broken in every email | `EMAIL_LOGO_URL` points at a host that returns HTML, not a PNG |
| Emailed links open the wrong site | `FRONTEND_URL`'s first entry is a path another site already serves |
| No "open in app" choice | `APP_LINKS_ENABLED` is not `true` |
| Store reviewer cannot sign in | `TEST_MODE_ENABLED` is not `true` |
| Invoice has no GST number | `INVOICE_SELLER_GSTIN` is blank |

The server now prints every one of these on boot, and the admin panel reads the
same list from `GET /api/admin/config-check`.

---

## Set these on Render (backend)

Dashboard → your service → **Environment** → Add. Then **Manual Deploy → Deploy
latest commit**, because Render restarts on an env change but the values are
only read at boot.

### 1. The logo in emails

```
EMAIL_LOGO_URL=https://skill-asessment-backend.onrender.com/logo.png
PUBLIC_API_URL=https://skill-asessment-backend.onrender.com
```

The old value pointed at `https://www.ai4sees.com/ai4recruit/Ai4see-logo-CFFvlTlG.png`.
That URL returns **HTML, not an image** — the site there is a single-page app
whose catch-all answers every path with its own shell. That is exactly why the
logo never appeared.

The API serves `backend/public` at its own root, so `/logo.png` is guaranteed to
return the PNG. Verified:

```
$ curl -sI https://skill-asessment-backend.onrender.com/logo.png
200  image/png  45511 bytes
```

### 2. Where emailed links land — the important one

```
FRONTEND_URL=https://skill-asessment.vercel.app,https://www.ai4sees.com/ai4recruit,https://www.ai4sees.com,http://localhost:3000
```

**The first entry is the one used to build every link in every email.** It is
currently `https://www.ai4sees.com/ai4recruit`, and that path does not serve
this app:

```
$ curl -s https://www.ai4sees.com/ai4recruit/assess/abc-123 | grep title
<title>AI4SEES - AI & ML Powered Business Solutions</title>     ← the parent site

$ curl -s https://skill-asessment.vercel.app/assess/abc-123 | grep title
<title>AI4RECRUIT — Technical hiring assessments you can defend</title>  ← this app
```

Every assessment invitation, interview link and offer link sent so far has
landed on the AI4SEES marketing page instead of the assessment.

Two ways to fix it, and you only need one:

- **Quick** — put the Vercel origin first, as above. Links work immediately.
- **Proper** — make `www.ai4sees.com/ai4recruit/*` proxy to the Vercel
  deployment, then keep it first. This is the better long-term answer and it
  also fixes the SEO score, because the audited URL would finally be this app.
  It needs a rewrite on whatever hosts `www.ai4sees.com`, plus building this app
  with `base: '/ai4recruit/'` so its asset URLs resolve under the prefix. Say
  the word and I will wire the base path up behind an env flag so nothing
  breaks in the meantime.

### 3. The app / website chooser

```
APP_LINKS_ENABLED=true
```

That is the whole change. Everything else it needs is already set on the server —
verified live:

```
$ curl -s https://skill-asessment-backend.onrender.com/api/app-links/config
{"enabled":false,                                    ← only this is wrong
 "scheme":"ai4recruit",
 "androidPackageName":"com.ai4sees.ai4recruit",
 "iosBundleId":"com.ai4sees.ai4recruit",
 "defaultChoice":"ask", ...}
```

With it on, an emailed link becomes `…/open?to=/assess/<id>`, and that page
offers **Open in app** / **Continue in browser**. With it off, links go straight
to the website exactly as they do today.

For Android to open `https://` links without the chooser at all, also set
`ANDROID_SHA256_FINGERPRINTS` from your upload key:

```
keytool -list -v -keystore <your.keystore> -alias <alias>
```

### 4. Store-review test accounts

```
TEST_MODE_ENABLED=true
TEST_EMAILS=playstore.candidate@ai4sees.com
TEST_OTP=123456
```

Plus the three the seed script reads — it refuses to run without them:

```
TEST_RECRUITER_EMAIL=playstore.reviewer@ai4sees.com
TEST_CANDIDATE_EMAIL=playstore.candidate@ai4sees.com
TEST_RECRUITER_PASSWORD="Ai4Recruit#Review2026"
```

Quote any password containing `#`. Unquoted, a `#` starts a comment in a .env
file and the value is silently truncated at it — which is how the password
became `Ai4Recruit` on the first run here.

A review account is exempt from two rules that would otherwise make a working
build look broken to a reviewer:

- **One attempt per email.** A reviewer retries, hands the build to a colleague,
  and the listing gets resubmitted. "You have already completed this assessment"
  reads to them as a bug, not a rule. Verified: 8 consecutive attempts, 8
  distinct sessions.
- **The OTP rate limit** — 5 requests per 15 minutes, keyed by IP. Review farms
  share outbound IPs, so several reviewers drain one bucket between them. Review
  addresses now get their own bucket and a 200-request ceiling: a larger
  allowance rather than an exemption, so the endpoint stays metered.

Both are gated on the same `TEST_EMAILS` list. Verified in the same run: a
normal candidate still gets exactly one attempt, is refused the fixed code, and
is not throttled by the reviewer's traffic from the same IP.

Only the addresses in `TEST_EMAILS` get the fixed code. Every other candidate
keeps the random `crypto.randomInt` code, so this cannot weaken real
verification. **Set `TEST_MODE_ENABLED=false` once the review has passed** — the
server warns about it on every boot until you do.

### 5. Invoice identity

```
INVOICE_SELLER_GSTIN=<our GST number>
INVOICE_SELLER_ADDRESS=No. 30, 2nd Floor, 1st Main Bannerghatta Main Road, BTM 2nd Stage, Bengaluru 560076
INVOICE_SELLER_PAN=<our PAN>
INVOICE_SELLER_PHONE=+91 88675 83329
```

Blank GSTIN means what we issue is a receipt, not a tax invoice.

### 6. Operator notifications

```
ADMIN_NOTIFY_EMAIL=ai4recruit@ai4sees.com
```

Paying does not reactivate an account — an admin does. Without this, nobody is
told the money arrived and a paying customer stays read-only.

---

## The one thing Render cannot fix: email delivery

`EMAIL_FROM` sends as `ai4recruit@ai4sees.com`. Resend **rejects mail from a
domain that has not been verified**, one message at a time, with no error at
boot. If invoices are not arriving, check this first:

Resend dashboard → **Domains** → is `ai4sees.com` verified (DKIM + SPF green)?

Until it is, sends succeed only to your own Resend account address. Every
rejection is now logged as:

```
[billing] invoice A4R-… to someone@example.com NOT SENT: <reason>
```

and stamped onto the invoice record, so the admin panel can show which invoices
were actually delivered instead of everyone assuming they were.

---

## Store review notes

Regenerate the accounts and the reviewer instructions at any time:

```
npm run seed:test-accounts
```

It is safe to re-run — every write is an upsert, and a reviewer part-way through
an attempt is not reset. It prints exactly what to paste into the Play Console
listing, and warns you if `TEST_MODE_ENABLED` is not actually on yet.
