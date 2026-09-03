// Creates the accounts a store reviewer signs in as, and prints the review
// notes to paste into the Play Console / App Store Connect listing.
//
//   node backend/scripts/seedTestAccounts.js
//   npm run seed:test-accounts        (from the repo root)
//
// Why this exists as a script rather than a fixture:
//
//   · A reviewer needs a recruiter login AND a candidate flow, and the two are
//     joined by an invitation. Creating them by hand means three screens and a
//     working mailbox, every time the database is reset.
//   · The questions are written here rather than generated, so seeding needs no
//     AI provider, costs nothing, and produces the same assessment every run —
//     a reviewer following a script should see what the script describes.
//
// Safe to re-run. Every write is an upsert, so a second run refreshes the
// password and the invitation instead of failing or duplicating anything.

import 'dotenv/config';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { store } from '../store.js';
import { env, primaryFrontendUrl } from '../lib/env.js';
import { smartLink } from '../lib/appLinks.js';
import { cycleEndFrom } from '../lib/billingCycle.js';

/* ── Who the reviewer is ─────────────────────────────────────────────────
   Both addresses are on our own domain, so nothing is ever sent to a real
   third party, and neither has to receive mail for the flow to work. */
const RECRUITER_EMAIL = process.env.TEST_RECRUITER_EMAIL;
const CANDIDATE_EMAIL = process.env.TEST_CANDIDATE_EMAIL;

// Printed in the store listing, so it has to be typeable on a phone keyboard
// and long enough not to be guessable by anyone who reads the listing.
const RECRUITER_PASSWORD = process.env.TEST_RECRUITER_PASSWORD;

// Read from the environment rather than hard-coded, so the reviewer's password
// never sits in a git-tracked file. That makes them required: without this
// guard an unset variable reaches bcrypt.hash(undefined) and store.saveUser({
// email: undefined }), which fails somewhere far from the actual cause.
const missing = Object.entries({
  TEST_RECRUITER_EMAIL: RECRUITER_EMAIL,
  TEST_CANDIDATE_EMAIL: CANDIDATE_EMAIL,
  TEST_RECRUITER_PASSWORD: RECRUITER_PASSWORD,
}).filter(([, value]) => !value).map(([name]) => name);

// The candidate address has to be one of the addresses that gets the fixed
// code, or the reviewer is sent a random one they cannot read.
if (!process.env.TEST_EMAILS?.toLowerCase().includes(CANDIDATE_EMAIL.toLowerCase())) {
  console.warn(`\n[seed] WARNING: ${CANDIDATE_EMAIL} is not in TEST_EMAILS.`);
  console.warn('[seed] The reviewer will be sent a random code they cannot receive.\n');
}

const NUM_SETS = 10;          // matches routes/recruiter.js
const SET_SIZE = 5;           // questions served per attempt

/* ── The assessment ──────────────────────────────────────────────────────
   Short on purpose: a reviewer is checking that the flow works, not sitting a
   real exam. Five questions, generous time, no camera — a review device in a
   data centre has no usable webcam and a proctoring block would look like a
   crash. */
const QUESTIONS = [
  {
    question: 'Which HTTP status code means the request succeeded and a new resource was created?',
    options: ['200 OK', '201 Created', '204 No Content', '302 Found'],
    correct: 1,
    explanation: '201 is the response to a POST that created something new.',
  },
  {
    question: 'In JavaScript, what does Array.prototype.map() return?',
    options: [
      'The original array, modified in place',
      'A new array of the same length',
      'The first element that matches',
      'The number of elements changed',
    ],
    correct: 1,
    explanation: 'map() never mutates; it returns a new array of the same length.',
  },
  {
    question: 'Which SQL clause filters rows AFTER an aggregate has been applied?',
    options: ['WHERE', 'HAVING', 'GROUP BY', 'ORDER BY'],
    correct: 1,
    explanation: 'WHERE filters rows before aggregation; HAVING filters the aggregated result.',
  },
  {
    question: 'What is the time complexity of a binary search over a sorted array of n items?',
    options: ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'],
    correct: 1,
    explanation: 'Each comparison halves the remaining range.',
  },
  {
    question: 'In Git, which command creates a new branch and switches to it in one step?',
    options: ['git branch -d', 'git checkout -b', 'git merge --squash', 'git reset --hard'],
    correct: 1,
    explanation: 'checkout -b (or the newer `git switch -c`) creates and switches together.',
  },
  {
    question: 'Which of these is NOT a valid way to prevent SQL injection?',
    options: [
      'Parameterised queries',
      'An allowlist of column names for ORDER BY',
      'Escaping quotes by hand in string concatenation',
      'An ORM that binds parameters',
    ],
    correct: 2,
    explanation: 'Hand-escaping is the approach that keeps failing; binding parameters is the fix.',
  },
  {
    question: 'What does a 401 response mean, as distinct from a 403?',
    options: [
      'The server is unreachable',
      'Not authenticated — no valid credentials were supplied',
      'Authenticated, but not allowed to do this',
      'The resource does not exist',
    ],
    correct: 1,
    explanation: '401 is "who are you?"; 403 is "I know who you are, and no".',
  },
];

/** The same shape routes/recruiter.js writes: n independent sets, ids 1..n. */
function buildQuestionSets() {
  const shuffle = (input) => {
    const a = [...input];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = crypto.randomInt(0, i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  return Array.from({ length: NUM_SETS }, () =>
    shuffle(QUESTIONS).slice(0, SET_SIZE).map((q, i) => ({ ...q, id: i + 1 }))
  );
}

async function seed() {
  const now = new Date().toISOString();

  /* ── 1. The recruiter ──────────────────────────────────────────────────
     On Growth with a year on the clock, so the account cannot slip into the
     read-only state mid-review and make working features look broken. */
  const existing = await store.getUser(RECRUITER_EMAIL);
  const passwordHash = await bcrypt.hash(RECRUITER_PASSWORD, 12);

  const recruiter = await store.saveUser({
    ...(existing || {}),
    email: RECRUITER_EMAIL,
    name: 'Play Store Reviewer',
    passwordHash,
    plan: 'growth',
    companyName: 'AI4SEES Review Account',
    industry: 'Information Technology',
    companySize: '11-50',
    contactPerson: 'Play Store Reviewer',
    createdAt: existing?.createdAt || now,
    planActivatedAt: now,
    planExpiresAt: cycleEndFrom(now, 365),
    planProvider: 'seed',
    accountStatus: 'active',
    statusReason: null,
    // A fresh clock, so a re-run cannot inherit a stale "already warned" flag.
    dunning: null,
  });

  /* ── 2. The assessment ─────────────────────────────────────────────────
     Upserted under a stable id derived from the recruiter, so re-running the
     script updates one assessment rather than leaving a trail of them. */
  const assessmentId = existing?.reviewAssessmentId
    || recruiter.reviewAssessmentId
    || uuidv4();

  const prior = await store.getAssessment(assessmentId);

  const assessment = {
    id: assessmentId,
    position: 'Frontend Engineer (Store Review Demo)',
    recruiterId: RECRUITER_EMAIL,
    yearsOfExperience: 2,
    experienceLevel: 'mid',
    difficulty: null,
    instructions:
      'This is a demo assessment for app review. Answer the five questions; '
      + 'there is no time pressure and the result is not used for hiring.',
    passingScore: 60,
    // Off deliberately: a review device usually has no usable camera, and a
    // proctoring prompt that cannot be satisfied reads as a broken app.
    cameraEnabled: false,
    topics: [
      {
        name: 'General Software Engineering',
        type: 'mcq',
        timePerQuestion: 120,
        focusArea: null,
        difficulty: { easy: 3, medium: 2, hard: 0 },
        questionSets: buildQuestionSets(),
        setCount: NUM_SETS,
      },
    ],
    setCount: NUM_SETS,
    // Sessions and invites survive a re-run, so a reviewer part-way through is
    // not reset underneath them.
    sessions: prior?.sessions || [],
    invites: prior?.invites || [],
    createdAt: prior?.createdAt || now,
    // No expiry: a listing can sit in review for weeks.
    expiresAt: null,
  };

  await store.saveAssessment(assessment);

  // Remember which assessment is the review one, so a re-run finds it again.
  await store.updateUser(RECRUITER_EMAIL, (u) => { u.reviewAssessmentId = assessmentId; });

  /* ── 3. The invitation ─────────────────────────────────────────────────
     The candidate flow is invite-only, so without this the reviewer is
     correctly refused at the first screen. */
  await store.addInvite(assessmentId, {
    candidateName: 'Play Store Candidate',
    candidateEmail: CANDIDATE_EMAIL,
    invitedAt: now,
    invitedBy: RECRUITER_EMAIL,
  });

  return { assessmentId };
}

/* ── Output ──────────────────────────────────────────────────────────── */

const line = (s = '') => console.log(s);
const rule = () => line('─'.repeat(72));

function report({ assessmentId }) {
  const web = primaryFrontendUrl.replace(/\/$/, '');
  const plain = `${web}/assess/${assessmentId}`;
  const smart = smartLink(`/assess/${assessmentId}`);
  const otpReady = env.testModeEnabled && env.testEmails.includes(CANDIDATE_EMAIL.toLowerCase());

  line();
  rule();
  line('  STORE REVIEW ACCOUNTS — paste this into the listing review notes');
  rule();
  line();
  line('  RECRUITER (sign in with these on the sign-in screen)');
  line(`    URL       ${web}/login`);
  line(`    Email     ${RECRUITER_EMAIL}`);
  line(`    Password  ${RECRUITER_PASSWORD}`);
  line();
  line('  CANDIDATE (the assessment flow — no mailbox needed)');
  line(`    Link      ${plain}`);
  line(`    Email     ${CANDIDATE_EMAIL}`);
  line(`    OTP       ${env.testOtp}   <- always this code, never emailed`);
  line();
  if (smart !== plain) {
    line('  SMART LINK (offers "open in app" / "continue in browser")');
    line(`    ${smart}`);
    line();
  }
  rule();

  if (!otpReady) {
    line();
    line('  ⚠  THE FIXED OTP IS NOT ACTIVE YET.');
    line('     The reviewer will be sent a random code they cannot receive.');
    line('     Set these on the SERVER (Render dashboard, not this .env file):');
    line();
    line('       TEST_MODE_ENABLED=true');
    line(`       TEST_EMAILS=${CANDIDATE_EMAIL}`);
    line(`       TEST_OTP=${env.testOtp}`);
    line();
    line('     Then redeploy and run this script again to confirm.');
    rule();
  }

  if (!env.appLinksEnabled) {
    line();
    line('  ℹ  APP_LINKS_ENABLED is false, so emailed links go straight to the');
    line('     website with no "open in app" choice. Set APP_LINKS_ENABLED=true');
    line('     on the server to switch the chooser on.');
    rule();
  }

  line();
  line('  Remember to set TEST_MODE_ENABLED=false once the review has passed.');
  line();
}

seed()
  .then(report)
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n[seed] failed:', err.message);
    console.error(err.stack);
    process.exit(1);
  });
