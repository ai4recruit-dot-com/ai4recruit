# __CLIENT_NAME__: recruitment website

Your own copy of the hiring site: careers page, job applications, online assessments with proctoring, video interviews and offer letters. It runs on your servers, with your database.

Licensed to __CLIENT_NAME__ from __LICENCE_FROM__ to __LICENCE_TO__. Supplied by AI4RECRUIT.

| Who | Where | What they do |
|---|---|---|
| Candidates | `/` and the links in their emails | Apply, take the assessment, join the interview, sign the offer |
| Recruiters | `/login` | Create assessments and jobs, invite candidates, review results, interview, send offers |
| Admins | `/admin` | See all candidates, manage the team's logins, answer help messages and personal data requests, watch the licence and AI costs |

**What is in this folder**

```
SETUP-GUIDE.pdf     the setup in pictures: start here
brand.config.json   your name, colour, logo and texts
backend/            the API (Node.js, Express, PostgreSQL)
backend/.env        your settings and your licence (you create it in step 2)
frontend/           the website (React, Vite)
WHATS-NEW.md        what changed in each version
```

**Contents:** [1. What you need](#1-what-you-need) · [2. Try it on your computer](#2-try-it-on-your-computer) · [3. Settings](#3-settings) · [4. Your brand](#4-your-brand) · [5. Go online](#5-go-online) · [6. Use a path of your main site](#6-use-a-path-of-your-main-site) · [7. Licence and new versions](#7-licence-and-new-versions) · [8. Backups](#8-backups) · [9. Before the first real candidate](#9-before-the-first-real-candidate) · [10. When something does not work](#10-when-something-does-not-work)

---

## 1. What you need

| | Needed for | |
|---|---|---|
| [Node.js](https://nodejs.org) 20 or newer | Running everything | Required |
| A PostgreSQL database, version 13 or newer | All data | Required. Any provider works |
| A key from one AI provider | Writing questions, marking written answers, reading resumes | Required for those features |
| A [Resend](https://resend.com) account | Sending email | Required to go live |
| [Judge0 CE on RapidAPI](https://rapidapi.com/judge0-official/api/judge0-ce) | Running the code candidates write | For coding questions |
| A [Cloudinary](https://cloudinary.com) account | Webcam snapshots, answer photos, signatures | Recommended |

## 2. Try it on your computer

Open a terminal in this folder.

**Step 1. Install the packages**

```
npm run setup
```

**Step 2. Create the settings file**

```
copy backend\.env.example backend\.env          (Windows)
cp backend/.env.example backend/.env            (Mac, Linux)
```

Open `backend/.env` and fill in two values. Your licence is already there: `LICENCE_KEY` and `LICENCE_TOKEN`. They are needed in this one file and nowhere else.

- `DATABASE_URL`: the connection string from your database provider. It looks like `postgresql://user:password@host:5432/postgres`. If the password contains characters such as `@`, `#` or `/`, they have to be URL-encoded (`@` becomes `%40`).
- `JWT_SECRET`: a long random text. This command makes one:

  ```
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```

**Step 3. Create the first admin**

```
npm run create-admin -- you@example.com "a strong password" "Your Name"
```

The tables are created in the database at the same time, in a schema called `app`.

**Step 4. Start it**

```
npm run dev
```

Open http://localhost:3000/admin and sign in. On the **Team** page, add a recruiter login. Recruiters sign in at http://localhost:3000/login.

Without an email key, one-time codes are printed in this terminal instead of being sent, so you can go through a whole assessment yourself.

## 3. Settings

The settings of the API are in `backend/.env`. `backend/.env.example` lists every one with a short explanation. The most important ones:

| Setting | Where the value comes from |
|---|---|
| `DATABASE_URL` | Your database provider's connection string. A pooled address is fine |
| `DIRECT_URL` | The direct (not pooled) address of the same database, if your provider has both. It is used to create the tables |
| `JWT_SECRET` | The random text from step 2. Changing it signs everyone out |
| `LICENCE_KEY`, `LICENCE_TOKEN` | Filled in already. They belong together. You get new ones when you renew |
| `FRONTEND_URL` | The address of the website, with its path if it has one. Links in emails start with it, and only this website may call the API |
| `PUBLIC_API_URL` | The address of the API |
| `RESEND_API_KEY` | Resend → API Keys |
| `EMAIL_FROM` | An address on the domain you verified in Resend, for example `Careers <careers@example.com>` |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY` | The provider's dashboard. One is enough. Recruiters can choose between the ones you set |
| `JUDGE0_API_KEY` | RapidAPI → Judge0 CE → your application key |
| `CLOUDINARY_URL` | Cloudinary → API Keys → "API environment variable" |
| `SUPPORT_EMAIL`, `SUPPORT_INBOX_EMAIL` | The address people see, and the one that gets messages left in the help chat |
| `SUPPORT_BOT_ENABLED` | `false` switches off the chat's own answers and keeps the message form |

The website has two settings, in `frontend/.env`. Both can stay empty on your computer.

| Setting | Value |
|---|---|
| `VITE_API_URL` | The address of the API, for example `https://api.example.com` |
| `VITE_BASE_PATH` | Only when the site lives under a path, for example `/careers` |

They are built into the website, so build it again after a change.

## 4. Your brand

Everything is in `brand.config.json`. Both the website and the emails read it.

| Field | What it is |
|---|---|
| `name` | Your company name |
| `sectionName` | What you call this site: Careers, Campus hiring, … |
| `tagline` | One line about the site. Optional |
| `supportEmail` | Shown to candidates on the privacy page and in emails |
| `primaryColor` | Your colour as `#RRGGBB`, for the home page and the buttons in emails |
| `logo`, `favicon` | Files in `frontend/public/brand/`, written as `/brand/logo.png` |
| `headline`, `intro` | Texts at the top of the home page. Optional |
| `seoTitle`, `seoDescription` | Title and text for search engines and shared links. Optional |

Restart the API and build the website again after a change.

The home page is `frontend/src/pages/public/Home.jsx`. The logo on offer letters is separate: a recruiter uploads it under **Settings**.

## 5. Go online

The website and the API are two separate services. The steps below use Vercel and Render. Any host for static sites and for Node.js works the same way.

Put this folder in a **private** Git repository first. `.gitignore` already keeps `.env` out of it.

**The API, on Render**

1. New → Web Service → choose your repository.
2. Root Directory: leave empty. Build Command: `npm install --prefix backend`. Start Command: `npm start --prefix backend`.
3. Under Environment, add the values from `backend/.env`, with two changes: `NODE_ENV` is `production`, and leave out `PORT`.
4. Set `PUBLIC_API_URL` to the address Render gives the service.
5. Open `https://<your-api>/api/health`. It should say `"status":"ok"`.

**The website, on Vercel**

1. Add New → Project → choose the same repository.
2. Root Directory: `frontend`. Keep "Include source files outside of the Root Directory" switched on: the build reads `brand.config.json`.
3. Under Environment Variables, set `VITE_API_URL` to the address of the API.
4. Deploy, then add your own domain under Settings → Domains.

**Connect the two**

Set `FRONTEND_URL` of the API to the final address of the website, for example `https://careers.example.com`, and restart the API.

If you created the first admin with the same `DATABASE_URL`, that login works online too. Otherwise run the `create-admin` command once with the live database in `backend/.env`.

## 6. Use a path of your main site

To show the site at `https://www.example.com/careers`:

1. On Vercel, set `VITE_BASE_PATH` to `/careers` and deploy again. Check that `https://<project>.vercel.app/careers/` opens.
2. Set `FRONTEND_URL` of the API to `https://www.example.com/careers` and restart it.
3. On your main site, forward the path to the Vercel address. Keep the path as it is.

   Vercel (`vercel.json` of the main site, before any other rewrite):

   ```json
   {
     "rewrites": [
       { "source": "/careers", "destination": "https://<project>.vercel.app/careers/" },
       { "source": "/careers/:path*", "destination": "https://<project>.vercel.app/careers/:path*" }
     ]
   }
   ```

   Nginx:

   ```nginx
   location /careers {
     proxy_pass https://<project>.vercel.app;
     proxy_set_header Host <project>.vercel.app;
     proxy_ssl_server_name on;
   }
   ```

Do not embed the site in an iframe. Browsers block the camera and sign-in there.

### The help chat

The **Help** button is on the home page, the sign-in and privacy pages and in the recruiter panel. It answers common questions by itself. With an AI key it also answers others, from the same facts. Messages people leave go to `SUPPORT_INBOX_EMAIL` and to **Support** in the admin panel, where an admin can answer them. To change the answers, edit `backend/domain/support/siteAssistant.js`.

## 7. Licence and new versions

Your licence has two parts in `backend/.env`. `LICENCE_KEY` is its number, and `LICENCE_TOKEN` holds the dates and is signed for that key. Both are checked every time something is created, and changing either one makes the licence invalid. When the licence ends, the site becomes read-only: everyone can still sign in, open results and download reports, but nothing new can be created until a new licence is installed. Nothing is deleted. A reminder appears 30 days before the end.

**To renew:** write to ai4recruit@ai4recruit.com. You get a file with a new key and token. Replace both lines in `backend/.env` (or in the Environment settings of your hosting) and restart the API. You do not need new code. **Admin → Licence** shows the dates that are in force.

**New versions of the code.** Each copy has a version, the date it was made. You see it under **Admin → Licence**, and `WHATS-NEW.md` lists what each one added. Your copy keeps working as it is. To get a newer one, ask AI4RECRUIT.

**If you change the code.** You may, and your licence goes on as before. But new versions, with new features and fixes, are supplied for the original code only: once files are changed, a newer version can no longer be put over them. **Admin → Licence** shows whether any file was changed. These are yours to change and do not count: `brand.config.json`, the `.env` files, `frontend/public/brand/`, `frontend/src/lib/privacy.js` and the hosting files (`vercel.json`).

**To install a newer version** you were given: unpack it next to the old folder, copy your `backend/.env`, `frontend/.env`, `brand.config.json`, `frontend/public/brand/` and `frontend/src/lib/privacy.js` into it, run `npm run setup`, and deploy it. The database stays as it is.

## 8. Backups

```
npm run db:backup
npm run db:restore -- backups/backup-....json          shows what is in the file
npm run db:restore -- backups/backup-....json --yes    writes it to the database
```

A backup holds candidates' personal data. Keep it somewhere safe. Use your database provider's automatic backups as well.

## 9. Before the first real candidate

- Send yourself an invitation and go through the whole assessment, camera included.
- Read the privacy notice at `/privacy` with your legal adviser. The list of providers, the contact address and the date are in `frontend/src/lib/privacy.js`.
- Decide how long to keep data: `CANDIDATE_RETENTION_DAYS` and `PROCTORING_RETENTION_DAYS`.
- Give every person their own login on the Team page, and remove it when they leave.

## 10. When something does not work

The API prints what is missing when it starts. Look at its log first.

| Problem | What to do |
|---|---|
| `Missing required settings` | `backend/.env` is missing or has empty values. See step 2 |
| `could not prepare the database` | Check `DATABASE_URL`, and URL-encode special characters in the password. If you use a pooled address, set `DIRECT_URL` too |
| "Cannot reach the server" on the website | Is the API running? Is `VITE_API_URL` right, and was the website built after setting it? |
| `This origin is not permitted` | `FRONTEND_URL` of the API is not the address in your browser. Mind `www` and `https` |
| Everything is read-only | See the message at the top of the admin panel. Copy `LICENCE_KEY` and `LICENCE_TOKEN` again, both from the same file, and restart the API |
| Emails do not arrive | Verify your domain in Resend, and use an address on that domain in `EMAIL_FROM` |
| "No AI provider" when creating questions | Set one AI key and restart the API |
| Code cannot be run | Set `JUDGE0_API_KEY`, and check the plan on RapidAPI |
| A page shows 404 after a reload | Your host has to answer every address with `index.html`. On Vercel, `frontend/vercel.json` does this |
| The page is blank under a path | `VITE_BASE_PATH` has to be the same path as in the address. Build again after changing it |
| Interview video does not connect | Strict office networks need a TURN server: `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` |
| Admin password forgotten | "Forgot password" on the sign-in page, or run `create-admin` again with the same email |
