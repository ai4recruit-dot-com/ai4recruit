# Deployment settings that are not in the repo

`backend/.env` and `frontend/.env` are both git-ignored. Editing them changes
your laptop and nothing else - a deployed server reads its own environment from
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
EMAIL_LOGO_URL=https://api-ai4recruit.onrender.com/logo.png
PUBLIC_API_URL=https://api-ai4recruit.onrender.com
BRAND_LOGO_FILE=ai4recruit-logo.png
```

The API serves `backend/public` at its own root, so `/logo.png` always returns
the PNG named by `BRAND_LOGO_FILE`. Point `EMAIL_LOGO_URL` at it rather than
at a single-page site: an SPA's catch-all answers every path, image paths
included, with its own HTML shell, and the mail client shows a broken image.

If `BRAND_LOGO_FILE` names a file that is not in `backend/public` (for example
the logo's old file name), the server falls back to `ai4recruit-logo.png` and
warns on boot.

### 2. Where emailed links land - the important one

```
FRONTEND_URL=https://www.ai4recruit.com,https://ai4recruit.vercel.app
```

**The first entry is the one used to build every link in every email.** It
must be an origin that actually serves this app at its root. Check before
relying on it:

```
$ curl -s https://www.ai4recruit.com/assess/abc-123 | grep title
<title>AI4RECRUIT - Technical hiring assessments you can defend</title>
```

Until `www.ai4recruit.com` is attached to the Vercel project and its DNS
resolves, put `https://ai4recruit.vercel.app` first instead.

### 3. The app / website chooser

```
APP_LINKS_ENABLED=true
```

That is the whole change. Everything else it needs is already set on the server -
verified live:

```
$ curl -s https://skill-asessment-backend.onrender.com/api/app-links/config
{"enabled":false,                                    ← only this is wrong
 "scheme":"ai4recruit",
 "androidPackageName":"com.ai4recru.student_app",
 "iosBundleId":"com.ai4recru.student_app",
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
TEST_EMAILS=playstore.candidate@ai4recruit.com
TEST_OTP=123456
```

Only the addresses in `TEST_EMAILS` get the fixed code. Every other candidate
keeps the random `crypto.randomInt` code, so this cannot weaken real
verification. **Set `TEST_MODE_ENABLED=false` once the review has passed** - the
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
ADMIN_NOTIFY_EMAIL=ai4recruit@ai4recruit.com
```

Paying does not reactivate an account - an admin does. Without this, nobody is
told the money arrived and a paying customer stays read-only.

---

## The one thing Render cannot fix: email delivery

`EMAIL_FROM` sends as `ai4recruit@ai4recruit.com`. Resend **rejects mail from a
domain that has not been verified**, one message at a time, with no error at
boot. If invoices are not arriving, check this first:

Resend dashboard → **Domains** → is `ai4recruit.com` verified (DKIM + SPF green)?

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

It is safe to re-run - every write is an upsert, and a reviewer part-way through
an attempt is not reset. It prints exactly what to paste into the Play Console
listing, and warns you if `TEST_MODE_ENABLED` is not actually on yet.
