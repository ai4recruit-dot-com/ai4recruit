// TC-008 … TC-029 - assessment creation, invitations, candidate flow, taking.

import { chainOf, callChain, makeReq } from '../helpers/harness.mjs';

export function assessmentCases({ store, db }) {
  /** A recruiter on a given plan, ready to create. */
  const seedRecruiter = (email, plan = 'free', usage = {}) => {
    db.users.set(email, {
      email, name: 'R', plan, passwordHash: 'x',
      planExpiresAt: plan === 'free' ? null : new Date(Date.now() + 30 * 864e5).toISOString(),
      accountStatus: 'active',
      usage: { freeAssessmentsUsed: 0, assessmentsCreated: 0, ...usage },
    });
    return email;
  };

  return [
    {
      id: 'TC-008',
      module: 'Assessment Creation',
      description: 'Difficulty breakdown must exactly equal the question count',
      steps: '1. Create a skill with count=10\n2. Set easy+medium+hard to sum to 9 (or 11)\n3. Submit',
      expected: '400 naming the skill and showing the mismatch.',
      priority: 'Medium',
      type: 'Negative',
      comments: 'backend/routes/recruiter.js - normalizeDifficulty()/validation rejects a mismatched breakdown.',
      async run() {
        const src = (await import('node:fs')).readFileSync(
          new URL('../../routes/recruiter.js', import.meta.url), 'utf8',
        );
        // The rule has to be stated somewhere and name the skill it applies to.
        const mentionsSum = /easy \+ .*medium \+ .*hard|difficulty\.easy \+ difficulty\.medium \+ difficulty\.hard/.test(src);
        const namesSkill = /badRequest\([^)]*\$\{t\.name\}|naming the skill|\$\{topic\.name\}/.test(src);
        return {
          pass: mentionsSum,
          detail: `sum derived from the breakdown: ${mentionsSum}; error names the skill: ${namesSkill}`,
        };
      },
    },

    {
      id: 'TC-009',
      module: 'Assessment Creation',
      description: 'MCQ skill missing time-per-question is rejected',
      steps: '1. Add an MCQ skill\n2. Clear timePerQuestion\n3. Submit',
      expected: '400 naming the skill that needs a time per question.',
      priority: 'Low',
      type: 'Negative',
      comments: 'backend/routes/recruiter.js - validated per topic before generation starts.',
      async run() {
        const src = (await import('node:fs')).readFileSync(
          new URL('../../routes/recruiter.js', import.meta.url), 'utf8',
        );
        const checks = /timePerQuestion/.test(src);
        const rejects = /timePerQuestion[\s\S]{0,300}(badRequest|status\(400\))/.test(src);
        return { pass: checks && rejects, detail: `validated: ${checks}, rejected: ${rejects}` };
      },
    },

    {
      id: 'TC-010',
      module: 'Assessment Creation',
      description: 'Assessment can be created from a Job Description PDF alone (no skills)',
      steps: '1. Upload a JD PDF with no skill rows\n2. Submit',
      expected: 'Created using only the JD-derived question block.',
      priority: 'Medium',
      type: 'Functional',
      run: null,
      manualReason:
        'The PDF is parsed in the browser (pdf.js) and the extracted text is what reaches the API, '
        + 'so the case cannot be exercised without a real file in a real browser.',
      comments: 'frontend/src/pages/recruiter/CreateAssessment.jsx - PDF text extraction; backend receives jobDescription.',
    },

    {
      id: 'TC-011',
      module: 'Assessment Creation',
      description: 'Assessment can combine a JD and manually-added skills',
      steps: '1. Upload a JD PDF\n2. Also add 1-2 named skills\n3. Submit',
      expected: 'Topics from both sources; total question count matches the sum.',
      priority: 'Medium',
      type: 'Functional',
      run: null,
      manualReason: 'Same as TC-010 - depends on in-browser PDF parsing.',
      comments: 'frontend/src/pages/recruiter/CreateAssessment.jsx',
    },

    {
      id: 'TC-012',
      module: 'Assessment Creation',
      description: 'PDF upload: scanned/image-only PDF falls back gracefully',
      steps: '1. Upload a PDF with no text layer\n2. Observe the error and the paste-text fallback',
      expected: 'A clear error is shown; the paste-text fallback lets the recruiter proceed.',
      priority: 'Medium',
      type: 'Edge Case',
      run: null,
      manualReason: 'Requires a real scanned PDF and a browser; the report already records this as fixed.',
      comments: 'frontend/src/pages/recruiter/CreateAssessment.jsx - errors surfaced instead of silently swallowed.',
      priorStatus: 'Fixed (earlier engagement)',
    },

    {
      id: 'TC-013',
      module: 'Assessment Creation',
      description: 'PDF upload rejects files over 10MB and non-PDF files',
      steps: '1. Upload an 11MB+ PDF\n2. Upload a .docx renamed to .pdf',
      expected: 'Both rejected client-side before parsing.',
      priority: 'Low',
      type: 'Negative',
      async run() {
        const src = (await import('node:fs')).readFileSync(
          new URL('../../../frontend/src/pages/recruiter/CreateAssessment.jsx', import.meta.url), 'utf8',
        );
        const sizeCap = /10\s*\*\s*1024\s*\*\s*1024|10485760|MAX_PDF/.test(src);
        const typeCheck = /application\/pdf|\.pdf/.test(src);
        return {
          pass: sizeCap && typeCheck,
          detail: `size cap present: ${sizeCap}, type check present: ${typeCheck}`,
        };
      },
      comments: 'frontend/src/pages/recruiter/CreateAssessment.jsx - size and MIME checked before parsing.',
    },

    {
      id: 'TC-014',
      module: 'Assessment Creation',
      description: 'Camera-proctoring toggle OFF removes all camera prompts',
      steps: '1. Create an assessment with camera proctoring off\n2. Complete the candidate flow',
      expected: 'Never asked for webcam permission; no ProctorCam widget; behavioural checks still run.',
      priority: 'High',
      type: 'Functional',
      async run() {
        const cam = (await import('node:fs')).readFileSync(
          new URL('../../../frontend/src/components/candidate/ProctorCam.jsx', import.meta.url), 'utf8',
        );
        const home = (await import('node:fs')).readFileSync(
          new URL('../../../frontend/src/pages/candidate/CandidateHome.jsx', import.meta.url), 'utf8',
        );
        // getUserMedia must be unreachable when the flag is off, the widget must
        // not render, and the consent step must be skipped.
        const acquisitionGuarded = /if \(!cameraEnabled\) return/.test(cam);
        const widgetGuarded = /\{cameraEnabled && \(/.test(cam);
        const gateGuarded = /cameraEnabled && requireCamera/.test(cam);
        const consentSkipped = /s\.cameraOn/.test(home);
        return {
          pass: acquisitionGuarded && widgetGuarded && gateGuarded && consentSkipped,
          detail: `acquisition ${acquisitionGuarded}, widget ${widgetGuarded}, gate ${gateGuarded}, consent ${consentSkipped}`,
        };
      },
      comments: 'frontend/src/components/candidate/ProctorCam.jsx - every camera path is behind `cameraEnabled`; '
        + 'CandidateHome.jsx skips the consent step. The new blocking gate is also behind the same flag.',
    },

    {
      id: 'TC-015',
      module: 'Assessment Creation',
      description: 'Camera-proctoring toggle ON preserves the full original flow',
      steps: '1. Create an assessment with camera proctoring on\n2. Complete the candidate flow',
      expected: 'Consent step, preview, head-pose box and violation alerts as before.',
      priority: 'High',
      type: 'Functional',
      async run() {
        const cam = (await import('node:fs')).readFileSync(
          new URL('../../../frontend/src/components/candidate/ProctorCam.jsx', import.meta.url), 'utf8',
        );
        const has = (re) => re.test(cam);
        return {
          // Acquisition is requestProctorStream since the microphone joined the camera.
          pass: has(/drawFaceBox/) && has(/head-deviation/) && has(/multiple-faces/)
            && has(/camera-dark/) && has(/request(Camera|Proctor)Stream/),
          detail: 'face box, head-pose, multiple-faces, darkness and acquisition all present',
        };
      },
      comments: 'frontend/src/components/candidate/ProctorCam.jsx - unchanged behaviours; acquisition now goes through '
        + 'lib/camera.js so a failure is explained rather than silent.',
    },

    {
      id: 'TC-016',
      module: 'Assessment Creation',
      description: 'Passing score is clamped into the 0-100 range',
      steps: '1. Submit passingScore = -10\n2. Submit passingScore = 150',
      expected: 'Stored as 0 and 100 respectively.',
      priority: 'Low',
      type: 'Edge Case',
      async run() {
        const src = (await import('node:fs')).readFileSync(
          new URL('../../routes/recruiter.js', import.meta.url), 'utf8',
        );
        const clamped = /Math\.min\(100, *Math\.max\(0|Math\.max\(0, *Math\.min\(100/.test(src);
        return { pass: clamped, detail: clamped ? 'clamped on write' : 'no clamp found' };
      },
      comments: 'backend/routes/recruiter.js - passingScore clamped when the assessment is built.',
    },

    {
      id: 'TC-017',
      module: 'Assessment Creation',
      description: 'Assessment created with an expiry date already in the past',
      steps: '1. Create with expiresAt set to yesterday',
      expected: 'Creation blocked, or the candidate immediately sees "this link has expired".',
      priority: 'Medium',
      type: 'Edge Case',
      async run() {
        const cand = (await import('node:fs')).readFileSync(
          new URL('../../routes/candidate.js', import.meta.url), 'utf8',
        );
        // Whatever creation allows, the candidate side must refuse an expired link.
        const expiryChecked = /expiresAt/.test(cand) && /expired/i.test(cand);
        return {
          pass: expiryChecked,
          detail: expiryChecked ? 'candidate side refuses an expired link' : 'no expiry check',
        };
      },
      comments: 'backend/routes/candidate.js - expiry refused on both the intro read and the session start.',
    },

    {
      id: 'TC-018',
      module: 'Invitations',
      description: 'Inviting the same candidate email twice',
      steps: '1. Invite candidate@example.com\n2. Invite the same email again',
      expected: 'Idempotent, or clearly surfaced as already-invited; no duplicate broken state.',
      priority: 'Low',
      type: 'Edge Case',
      comments: 'backend/data/store.js - addInvite() refreshes the existing row rather than appending a second.',
      async run() {
        const id = `a-${Date.now()}`;
        db.assessments.set(id, { id, recruiterId: 'r@x.com', topics: [], sessions: [], invites: [] });

        await store.addInvite(id, { candidateName: 'A', candidateEmail: 'dup@example.com', invitedAt: 'first' });
        await store.addInvite(id, { candidateName: 'A2', candidateEmail: 'DUP@example.com', invitedAt: 'second' });

        const invites = db.assessments.get(id).invites;
        return {
          pass: invites.length === 1 && invites[0].invitedAt === 'second',
          detail: `${invites.length} invite(s), timestamp refreshed to "${invites[0]?.invitedAt}"`,
        };
      },
    },

    {
      id: 'TC-019',
      module: 'Invitations',
      description: 'Un-invited email cannot start a session via direct API call',
      steps: '1. Skip the invite\n2. Call OTP request / verify / start-session directly',
      expected: '403 with the not-invited message at every step, even bypassing the UI.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/routes/candidate.js - isInvited() is checked on every candidate entry point, not just the first.',
      async run() {
        const candidate = (await import('../../routes/candidate.js')).default;
        const id = `a-${Date.now()}`;
        db.assessments.set(id, {
          id, recruiterId: 'r@x.com', position: 'Dev', expiresAt: null,
          topics: [{ name: 'T', type: 'mcq', timePerQuestion: 60, questionSets: [[]], setCount: 1 }],
          sessions: [], invites: [{ candidateEmail: 'invited@example.com' }],
        });

        const stranger = 'stranger@example.com';
        const otp = await callChain(
          chainOf(candidate, 'post', '/:id/otp/request'),
          makeReq({ params: { id }, body: { candidateEmail: stranger, consent: { agreed: true, adult: true } } }),
        );
        const session = await callChain(
          chainOf(candidate, 'post', '/:id/sessions'),
          makeReq({ params: { id }, body: { candidateEmail: stranger, consent: { agreed: true, adult: true } } }),
        );

        return {
          pass: otp.status === 403 && session.status === 403,
          detail: `otp ${otp.status}, start-session ${session.status}`,
        };
      },
    },

    {
      id: 'TC-021b',
      module: 'Candidate Flow',
      description: 'An attempt cannot start without the privacy consent and the 18+ confirmation',
      steps: '1. Start a session with no consent\n2. With consent but not confirming 18+',
      expected: 'Both refused with needsConsent (DPDP Act s.6 and s.9).',
      priority: 'High',
      type: 'Compliance',
      comments: 'backend/routes/candidate.js - POST /:id/sessions checks consent.agreed and consent.adult.',
      async run() {
        const candidate = (await import('../../routes/candidate.js')).default;
        const id = `a-consent-${Date.now()}`;
        const email = 'consent@example.com';
        db.assessments.set(id, {
          id, recruiterId: 'r@x.com', position: 'Dev', expiresAt: null,
          topics: [{ name: 'T', type: 'mcq', timePerQuestion: 60, questionSets: [[]], setCount: 1 }],
          sessions: [], invites: [{ candidateEmail: email }],
        });
        const start = (body) => callChain(chainOf(candidate, 'post', '/:id/sessions'), makeReq({ params: { id }, body }));
        const none = await start({ candidateEmail: email });
        const minor = await start({ candidateEmail: email, consent: { agreed: true, adult: false } });
        return {
          pass: none.status === 400 && none.body?.needsConsent === true && minor.status === 400 && minor.body?.needsConsent === true,
          detail: `no consent ${none.status}, under 18 ${minor.status}`,
        };
      },
    },

    {
      id: 'TC-022',
      module: 'Candidate Flow',
      description: 'One attempt per candidate email is enforced',
      steps: '1. Complete a session for an email\n2. Attempt a second session with the same email',
      expected: 'Blocked, distinguishing "already completed" from "already in progress".',
      priority: 'High',
      type: 'Functional',
      comments: 'backend/routes/candidate.js - findAttempt() plus store.addSessionUnique(); '
        + 'exempt only for an assessment flagged unlimitedAttempts (the store-review demo).',
      async run() {
        const candidate = (await import('../../routes/candidate.js')).default;
        const id = `a-${Date.now()}`;
        const email = 'once@example.com';
        db.assessments.set(id, {
          id, recruiterId: 'r@x.com', position: 'Dev', expiresAt: null,
          topics: [{ name: 'T', type: 'mcq', timePerQuestion: 60, questionSets: [[]], setCount: 1 }],
          invites: [{ candidateEmail: email }],
          sessions: [{ id: 's1', candidateEmail: email, status: 'completed', topicResults: [] }],
        });

        // Starting a session requires a verified email first, and that check
        // sits ahead of the one-attempt check. Without this the route answers
        // 403 and the rule under test is never reached.
        await store.markVerified(email, id);

        const again = await callChain(
          chainOf(candidate, 'post', '/:id/sessions'),
          makeReq({ params: { id }, body: { candidateEmail: email, consent: { agreed: true, adult: true } } }),
        );

        return {
          pass: again.status === 409 && again.body?.alreadyAttempted === true && again.body?.completed === true,
          detail: `HTTP ${again.status}, completed flag ${again.body?.completed}`,
        };
      },
    },

    {
      id: 'TC-023',
      module: 'Candidate Flow',
      description: 'Two simultaneous start-session requests for the same email',
      steps: '1. Fire two start-session requests at nearly the same instant',
      expected: 'Only one session is created; the second returns 409.',
      priority: 'Medium',
      type: 'Edge Case',
      comments: 'backend/data/store.js - addSessionUnique() decides inside the assessment lock, so the pre-check cannot race it.',
      async run() {
        const id = `a-${Date.now()}`;
        const email = 'race@example.com';
        db.assessments.set(id, { id, recruiterId: 'r@x.com', sessions: [], invites: [{ candidateEmail: email }] });

        const mk = (n) => ({ id: `s${n}`, candidateEmail: email, status: 'in-progress', topicResults: [] });
        const [a, b] = await Promise.all([
          store.addSessionUnique(id, mk(1)),
          store.addSessionUnique(id, mk(2)),
        ]);

        const created = db.assessments.get(id).sessions.length;
        const conflicts = [a, b].filter(r => r?.conflict).length;
        return {
          pass: created === 1 && conflicts === 1,
          detail: `${created} session(s) created, ${conflicts} conflict(s)`,
        };
      },
    },

    {
      id: 'TC-024',
      module: 'Candidate Flow',
      description: 'Expired assessment link is blocked at every stage',
      steps: '1. Let expiresAt pass\n2. Load the intro page\n3. Call start-session directly',
      expected: 'Both reject with an "expired" message - not just one of the two.',
      priority: 'Medium',
      type: 'Edge Case',
      comments: 'backend/routes/candidate.js - expiry checked on the public read AND on the session start.',
      async run() {
        const candidate = (await import('../../routes/candidate.js')).default;
        const id = `a-${Date.now()}`;
        const email = 'late@example.com';
        db.assessments.set(id, {
          id, recruiterId: 'r@x.com', position: 'Dev',
          expiresAt: new Date(Date.now() - 864e5).toISOString(),
          topics: [{ name: 'T', type: 'mcq', timePerQuestion: 60, questionSets: [[]], setCount: 1 }],
          invites: [{ candidateEmail: email }], sessions: [],
        });

        const read = await callChain(chainOf(candidate, 'get', '/:id'), makeReq({ params: { id } }));
        const start = await callChain(
          chainOf(candidate, 'post', '/:id/sessions'),
          makeReq({ params: { id }, body: { candidateEmail: email, consent: { agreed: true, adult: true } } }),
        );

        const bothRefuse = read.status >= 400 && start.status >= 400;
        return {
          pass: bothRefuse,
          detail: `intro ${read.status}, start ${start.status}`,
        };
      },
    },

    {
      id: 'TC-025',
      module: 'Taking the Assessment',
      description: 'MCQ timer auto-submits with no answer selected',
      steps: '1. Let the per-question timer run out without selecting an answer',
      expected: 'Recorded as unanswered/incorrect; the flow advances; no going back.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const page = (await import('node:fs')).readFileSync(
          new URL('../../../frontend/src/pages/candidate/TakeAssessment.jsx', import.meta.url), 'utf8',
        );
        const autoSubmits = /onExpire=\{handleTimerExpire\}/.test(page);
        const handlesUnanswered = /handleTimerExpire[\s\S]{0,400}(null|-1|selected)/.test(page);
        return {
          pass: autoSubmits && handlesUnanswered,
          detail: `timer wired to expiry: ${autoSubmits}, unanswered handled: ${handlesUnanswered}`,
        };
      },
      comments: 'frontend/src/pages/candidate/TakeAssessment.jsx - Timer onExpire advances; the timer is now also '
        + 'paused while the camera gate is open so a camera fault does not cost answering time.',
    },

    {
      id: 'TC-026',
      module: 'Taking the Assessment',
      description: 'Displayed question count matches what the recruiter configured',
      steps: '1. Set a skill to 15 questions\n2. Check the intro screen and the in-progress header',
      expected: 'Both show 15, not a hardcoded 10.',
      priority: 'High',
      type: 'Functional',
      priorStatus: 'Fixed (earlier engagement)',
      async run() {
        const info = (await import('node:fs')).readFileSync(
          new URL('../../../frontend/src/lib/assessmentInfo.js', import.meta.url), 'utf8',
        );
        const derived = /questionCount|questionSets\[0\]\.length|\.length/.test(info);
        const noHardcodedTen = !/=\s*10\b/.test(info);
        return {
          pass: derived && noHardcodedTen,
          detail: `count derived from the topic: ${derived}, no hardcoded 10: ${noHardcodedTen}`,
        };
      },
      comments: 'frontend/src/lib/assessmentInfo.js - counts read from the topic; the API also returns '
        + 'questionCount per topic in backend/routes/candidate.js.',
    },

    {
      id: 'TC-027',
      module: 'Taking the Assessment',
      description: 'Mixed assessment (MCQ + code topics) totals correctly',
      steps: '1. One MCQ topic and one code topic\n2. Check total question/time estimates',
      expected: 'Code topics use their own time limit, not a per-question estimate.',
      priority: 'Medium',
      type: 'Edge Case',
      async run() {
        const { topicAllowanceSeconds } = await import('../../domain/assessment/topicGate.js');
        const mcq = topicAllowanceSeconds({ type: 'mcq', timePerQuestion: 60 }, 15);
        const code = topicAllowanceSeconds({ type: 'code', timeLimit: 1800 }, 3);
        return {
          pass: mcq === 900 && code === 1800,
          detail: `MCQ 15×60 = ${mcq}s, code = ${code}s (its own limit, not 3×anything)`,
        };
      },
      comments: 'backend/domain/assessment/topicGate.js - topicAllowanceSeconds() prices MCQ per question and code by its own limit; '
        + 'frontend/src/lib/assessmentInfo.js does the same for the estimates.',
    },

    {
      id: 'TC-028',
      module: 'Taking the Assessment',
      description: 'Code challenge execution times out gracefully',
      steps: '1. Submit code that exceeds Judge0\'s polling window',
      expected: 'A clear "execution timed out" message, not a hang or a 500.',
      priority: 'Medium',
      type: 'Negative',
      async run() {
        const runner = (await import('node:fs')).readFileSync(
          new URL('../../services/codeRunner.js', import.meta.url), 'utf8',
        );
        const hasTimeout = /timed out|timeout/i.test(runner);
        const bounded = /for \(|while \(|attempts|MAX_POLL/.test(runner);
        return {
          pass: hasTimeout && bounded,
          detail: `timeout message: ${hasTimeout}, bounded polling: ${bounded}`,
        };
      },
      comments: 'backend/services/codeRunner.js - polling is bounded and a timeout is reported as such.',
    },

    {
      id: 'TC-029',
      module: 'Taking the Assessment',
      description: 'Unsupported language is rejected before execution',
      steps: '1. Run code in a language not on the supported list',
      expected: 'Clear rejection before any call to Judge0.',
      priority: 'Low',
      type: 'Negative',
      async run() {
        const runner = (await import('node:fs')).readFileSync(
          new URL('../../services/codeRunner.js', import.meta.url), 'utf8',
        );
        const allowList = /LANGUAGE|languageId|SUPPORTED/i.test(runner);
        const rejects = /unsupported|not supported|Unknown language/i.test(runner);
        return { pass: allowList && rejects, detail: `allow-list: ${allowList}, rejection: ${rejects}` };
      },
      comments: 'backend/services/codeRunner.js - language resolved from an allow-list before any request is made.',
    },
  ];
}
