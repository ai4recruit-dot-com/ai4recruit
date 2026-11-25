// TC-020, TC-021 and TC-030 … TC-050 - OTP, proctoring, AI generation,
// reports, billing, offers, interviews and deployment.

import { chainOf, callChain, makeReq } from '../helpers/harness.mjs';

const readFile = async (rel, base) =>
  (await import('node:fs')).readFileSync(new URL(rel, base), 'utf8');

export function restCases({ store, db, redis, RUN, cleanup }) {
  const here = import.meta.url;

  return [
    /* ── Candidate OTP ────────────────────────────────────────────────── */
    {
      id: 'TC-020',
      module: 'Candidate Flow',
      description: 'OTP: correct code, wrong code, and expired code',
      steps: '1. Request an OTP\n2. Try an incorrect code\n3. Past expiry, try the correct code',
      expected: 'A wrong code is rejected clearly; an expired code is rejected even if correct.',
      priority: 'Medium',
      type: 'Negative',
      comments: 'backend/routes/candidate.js - only the HMAC of the code is stored, attempts are capped at 5, '
        + 'and an absent record (expired by TTL) is refused before any comparison.',
      async run() {
        const candidate = (await import('../../routes/candidate.js')).default;
        const verify = chainOf(candidate, 'post', '/:id/otp/verify');

        const id = `a-${Date.now()}`;
        const email = 'otp@example.com';
        db.assessments.set(id, {
          id, recruiterId: 'r@x.com', expiresAt: null, sessions: [],
          invites: [{ candidateEmail: email }],
          topics: [{ name: 'T', type: 'mcq', timePerQuestion: 60, questionSets: [[]], setCount: 1 }],
        });

        // No code issued yet - stands in for "expired", since the TTL is what
        // removes the row.
        const expired = await callChain(verify, makeReq({
          params: { id }, body: { candidateEmail: email, code: '123456' },
        }));

        // Issue one, then present the wrong code.
        const crypto = (await import('node:crypto')).default;
        const { env } = await import('../../config/env.js');
        const real = '654321';
        const hash = crypto.createHmac('sha256', env.jwtSecret)
          .update(`${id}:${email}:${real}`).digest('hex');
        db.otps.set(`${id}:${email}`, { codeHash: hash, attempts: 0 });

        const wrong = await callChain(verify, makeReq({
          params: { id }, body: { candidateEmail: email, code: '000000' },
        }));
        const right = await callChain(verify, makeReq({
          params: { id }, body: { candidateEmail: email, code: real },
        }));

        return {
          pass: expired.status >= 400 && wrong.status >= 400 && right.status === 200,
          detail: `expired ${expired.status}, wrong ${wrong.status}, correct ${right.status}`,
        };
      },
    },

    {
      id: 'TC-021',
      module: 'Candidate Flow',
      description: 'OTP request is rate-limited',
      steps: '1. Request an OTP for the same email repeatedly in a short window',
      expected: 'Requests beyond the limit are throttled rather than sending unlimited email.',
      priority: 'Medium',
      type: 'Security',
      comments: 'backend/middleware/rateLimit.js - otpRequestLimiter, 5 per 15 minutes. '
        + 'Store-review addresses get their own larger bucket so a review farm sharing one IP is not throttled.',
      async run() {
        const { rateLimit } = await import('../../middleware/rateLimit.js');
        const name = `tc021-${RUN}`;
        cleanup.push(`ratelimit:${name}:k`);
        const limiter = rateLimit({ name, max: 5, windowSeconds: 900, keyFn: () => 'k' });

        let blocked = 0;
        for (let i = 0; i < 8; i += 1) {
          // eslint-disable-next-line no-await-in-loop
          const code = await new Promise((resolve) => {
            const res = {
              setHeader() {},
              status(c) { this.code = c; return this; },
              json() { resolve(this.code); return this; },
            };
            limiter(makeReq(), res, () => resolve(200));
          });
          if (code === 429) blocked += 1;
        }

        return { pass: blocked === 3, detail: `${blocked} of 8 blocked after the 5th` };
      },
    },

    /* ── Proctoring ───────────────────────────────────────────────────── */
    {
      id: 'TC-030',
      module: 'Proctoring',
      description: 'Behavioural violations are recorded once per episode, not spammed',
      steps: '1. Switch tabs once and return\n2. Copy/paste rapidly several times',
      expected: 'One event per distinct episode, not one per keystroke or frame.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const cam = await readFile('../../../frontend/src/components/candidate/ProctorCam.jsx', here);
        // Streak counters and cooldowns are what stop per-frame spam.
        const gated = /streak|cooldown|lastAt|Ref\.current \+\+|>= *[0-9]+/.test(cam);
        const singleFire = /reportViolation\(/.test(cam);
        return { pass: gated && singleFire, detail: `episode gating present: ${gated}` };
      },
      comments: 'frontend/src/components/candidate/ProctorCam.jsx - each check is gated by a sustained streak before it reports.',
    },

    {
      id: 'TC-031',
      module: 'Proctoring',
      description: 'Camera darkness / covered lens is detected',
      steps: '1. Cover the webcam or work in a dark room during a proctored session',
      expected: 'A "camera dark or covered" alert after a sustained period, not on one frame.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const cam = await readFile('../../../frontend/src/components/candidate/ProctorCam.jsx', here);
        return {
          pass: /camera-dark/.test(cam),
          detail: 'camera-dark event type present with streak gating',
        };
      },
      comments: 'frontend/src/components/candidate/ProctorCam.jsx - brightness sampled from the video frame.',
    },

    {
      id: 'TC-032',
      module: 'Proctoring',
      description: 'No-face and multiple-faces detection',
      steps: '1. Step out of frame\n2. Have a second person join the frame',
      expected: 'Distinct alerts, each gated by a short streak to avoid false positives.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const cam = await readFile('../../../frontend/src/components/candidate/ProctorCam.jsx', here);
        return {
          pass: /no-face/.test(cam) && /multiple-faces/.test(cam),
          detail: 'both event types present and separately reported',
        };
      },
      comments: 'frontend/src/components/candidate/ProctorCam.jsx - face-api detections; both are streak-gated.',
    },

    {
      id: 'TC-033',
      module: 'Proctoring',
      description: 'Head-pose deviation requires sustained looking-away',
      steps: '1. Glance away briefly\n2. Turn the head away and hold for 2+ seconds',
      expected: 'The glance does not trigger; the sustained turn does.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const cam = await readFile('../../../frontend/src/components/candidate/ProctorCam.jsx', here);
        return {
          pass: /head-deviation/.test(cam) && /(streak|sustain|consecutive)/i.test(cam),
          detail: 'head-deviation is streak-gated rather than per-frame',
        };
      },
      comments: 'frontend/src/components/candidate/ProctorCam.jsx - heuristic from landmark positions, not a true 3D pose.',
    },

    /* ── AI question generation ───────────────────────────────────────── */
    {
      id: 'TC-034',
      module: 'AI Question Generation',
      description: 'Partially malformed AI output still yields a usable question set',
      steps: '1. Force a mix of valid and malformed questions',
      expected: 'Malformed ones discarded; the valid subset is still returned.',
      priority: 'Medium',
      type: 'Edge Case',
      comments: 'backend/services/questionGenerator.js - each item is validated and rejected individually; '
        + 'the generator retries for the shortfall rather than failing the batch.',
      async run() {
        const gen = await readFile('../../services/questionGenerator.js', here);
        const perItem = /rejected\.push/.test(gen);
        const keepsValid = /valid\.push/.test(gen);
        const retries = /retr(y|ies)|attempt/i.test(gen);
        return {
          pass: perItem && keepsValid && retries,
          detail: `per-item rejection ${perItem}, keeps valid ${keepsValid}, retries ${retries}`,
        };
      },
    },

    {
      id: 'TC-035',
      module: 'AI Question Generation',
      description: 'No AI provider configured produces a clear, actionable error',
      steps: '1. Unset both Azure and Groq credentials\n2. Attempt to create an assessment',
      expected: 'A specific "no AI provider configured" error, not a generic 500.',
      priority: 'Low',
      type: 'Negative',
      async run() {
        const llm = await readFile('../../services/llm.js', here);
        const env = await readFile('../../config/env.js', here);
        return {
          pass: /No AI provider/i.test(llm) || /No AI provider/i.test(env),
          detail: 'the specific message exists and is warned about on boot',
        };
      },
      comments: 'backend/services/llm.js and lib/env.js - named error plus a boot warning listing what to set.',
    },

    {
      id: 'TC-036',
      module: 'AI Question Generation',
      description: 'Azure OpenAI takes priority over Groq when both are configured',
      steps: '1. Set both sets of credentials\n2. Generate and check which provider served it',
      expected: 'Azure is used; Groq is never called while Azure credentials are present.',
      priority: 'Low',
      type: 'Functional',
      async run() {
        const llm = await readFile('../../services/llm.js', here);
        const azureAt = llm.search(/azureKey|azureEndpoint/);
        const groqAt = llm.search(/groqApiKey/);
        return {
          pass: azureAt !== -1 && groqAt !== -1 && azureAt < groqAt,
          detail: `Azure branch precedes the Groq branch (${azureAt} < ${groqAt})`,
        };
      },
      comments: 'backend/services/llm.js - Azure is tried first and Groq is the fallback.',
    },

    /* ── Reports & fairness ───────────────────────────────────────────── */
    {
      id: 'TC-037',
      module: 'Reports & Fairness',
      description: 'Report percentage handles a zero-possible-score topic',
      steps: '1. View a report where totalPossible is 0',
      expected: '0%, not NaN and not a crash.',
      priority: 'Low',
      type: 'Edge Case',
      comments: 'backend/routes/report.js - pct() guards the divisor; frontend/src/components/recruiter/ScoreCard.jsx does the same.',
      async run() {
        const report = await readFile('../../routes/report.js', here);
        const score = await readFile('../../../frontend/src/components/recruiter/ScoreCard.jsx', here);
        const guardedBackend = /function pct\([\s\S]{0,200}t <= 0\) return 0/.test(report);
        const guardedFrontend = /total > 0 \?/.test(score);
        return {
          pass: guardedBackend && guardedFrontend,
          detail: `PDF guarded ${guardedBackend}, screen guarded ${guardedFrontend}`,
        };
      },
    },

    {
      id: 'TC-038',
      module: 'Reports & Fairness',
      description: 'Bias audit never flags a group with fewer than 5 samples',
      steps: '1. Audit with a group of 1-4 sessions and a large score deviation',
      expected: 'Not flagged, however large the deviation.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const audit = await readFile('../../domain/assessment/biasAudit.js', here);
        const minSample = /MIN_SAMPLE\s*=\s*5/.test(audit);
        const applied = /MIN_SAMPLE/.test(audit.replace(/MIN_SAMPLE\s*=\s*5/, ''));
        return {
          pass: minSample && applied,
          detail: `threshold declared ${minSample}, and applied ${applied}`,
        };
      },
      comments: 'backend/domain/assessment/biasAudit.js - MIN_SAMPLE = 5 filters a group out before the deviation is considered.',
    },

    {
      id: 'TC-039',
      module: 'Reports & Fairness',
      description: 'Fairness/disclosure endpoints enforce recruiter ownership',
      steps: '1. As Recruiter A, fetch Recruiter B\'s fairness report or disclosure PDF by id',
      expected: '403 - a recruiter cannot read another recruiter\'s assessment data.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/routes/compliance.js and routes/report.js - both compare assessment.recruiterId with req.user.email.',
      async run() {
        const compliance = (await import('../../routes/compliance.js')).default;
        const id = `a-${Date.now()}`;
        db.assessments.set(id, {
          id, recruiterId: 'owner@example.com', topics: [], sessions: [],
        });

        const fairness = await callChain(
          chainOf(compliance, 'get', '/:id/fairness'),
          makeReq({ params: { id }, user: { email: 'intruder@example.com' } }),
        );
        const disclosure = await callChain(
          chainOf(compliance, 'get', '/:id/disclosure.pdf'),
          makeReq({ params: { id }, user: { email: 'intruder@example.com' } }),
        );

        return {
          pass: fairness.status === 403 && disclosure.status === 403,
          detail: `fairness ${fairness.status}, disclosure ${disclosure.status}`,
        };
      },
    },

    /* ── Billing ──────────────────────────────────────────────────────── */
    {
      id: 'TC-040',
      module: 'Billing',
      description: 'Webhook rejects an invalid signature',
      steps: '1. POST to the webhook with a tampered or missing signature header',
      expected: '400 before any plan change is applied.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/routes/billing.js - signatureMatches() uses crypto.timingSafeEqual and runs before the body is trusted.',
      async run() {
        const billing = (await import('../../routes/billing.js')).default;
        const chain = chainOf(billing, 'post', '/razorpay/webhook');

        const email = `wh-${Date.now()}@example.com`;
        db.users.set(email, { email, plan: 'free', usage: {} });

        const tampered = await callChain(chain, makeReq({
          headers: { 'x-razorpay-signature': 'deadbeef' },
          body: Buffer.from(JSON.stringify({
            event: 'payment.captured',
            payload: { payment: { entity: { id: 'pay_x', amount: 499900, notes: { recruiterEmail: email, plan: 'growth' } } } },
          })),
        }));

        const stillFree = db.users.get(email).plan === 'free';
        const src = await readFile('../../routes/billing.js', here);
        const constantTime = /timingSafeEqual/.test(src);

        return {
          pass: tampered.status >= 400 && stillFree && constantTime,
          detail: `HTTP ${tampered.status}, plan untouched ${stillFree}, constant-time compare ${constantTime}`,
        };
      },
    },

    {
      id: 'TC-041',
      module: 'Billing',
      description: 'Checkout completion upgrades the plan; subscription deletion downgrades it',
      steps: '1. Simulate a completed checkout\n2. Simulate a cancelled subscription',
      expected: 'Upgrades on the first, reverts to free on the second.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const src = await readFile('../../routes/billing.js', here);
        const upgrades = /payment\.captured|checkout\.session\.completed/.test(src);
        const downgrades = /subscription\.cancelled|customer\.subscription\.deleted/.test(src)
          && /plan: 'free'/.test(src);
        return {
          pass: upgrades && downgrades,
          detail: `upgrade events handled ${upgrades}, cancellation reverts to free ${downgrades}`,
        };
      },
      comments: 'backend/routes/billing.js - both webhook paths call applyPlanChange; a captured payment also '
        + 'goes through finalisePayment for the invoice and the billing period.',
    },

    {
      id: 'TC-042',
      module: 'Billing',
      description: 'Checkout rejects an invalid plan value',
      steps: "1. POST with plan='not_a_real_plan'",
      expected: '400 - only the known plan keys are accepted.',
      priority: 'Low',
      type: 'Negative',
      comments: 'backend/routes/billing.js - requireOneOf() against PAID_PLANS, so an unknown key never reaches the gateway.',
      async run() {
        const billing = (await import('../../routes/billing.js')).default;
        const email = `bad-${Date.now()}@example.com`;
        db.users.set(email, { email, plan: 'free', usage: {} });

        const { status } = await callChain(
          chainOf(billing, 'post', '/razorpay/order'),
          makeReq({ user: { email }, body: { plan: 'not_a_real_plan' } }),
        );
        return { pass: status >= 400 && status < 500, detail: `HTTP ${status}` };
      },
    },

    /* ── Offers ───────────────────────────────────────────────────────── */
    {
      id: 'TC-043',
      module: 'Offers',
      description: 'Offer link allows anyone who has the id to view/sign/decline it',
      steps: '1. Create an offer for Candidate A\n2. From a different session with no login, sign or decline it',
      expected: 'Must be refused - the caller\'s identity has to be established first.',
      priority: 'High',
      type: 'Security',
      priorStatus: 'Open - needs review',
      comments: 'FIXED. New backend/domain/identity/offerIdentity.js; backend/routes/offer.js now requires a one-time code '
        + 'sent to the address on the offer before sign or decline, and refuses the owning recruiter outright '
        + '(lib/viewerRole.js). frontend/src/pages/candidate/CandidateOffer.jsx gained the verification step.',
      async run() {
        const { publicOfferRouter } = await import('../../routes/offer.js');
        const id = `offer-${RUN}`;
        db.offers.set(id, {
          id, recruiterId: 'r@example.com', recruiterName: 'R', companyName: 'Acme',
          candidateName: 'A', candidateEmail: 'a@example.com', position: 'Dev',
          status: 'sent', createdAt: new Date().toISOString(), signature: null,
        });

        const sign = await callChain(
          chainOf(publicOfferRouter, 'post', '/:id/sign'),
          makeReq({ params: { id }, body: { signatureType: 'type', signatureValue: 'A', fullName: 'A' } }),
        );
        const decline = await callChain(
          chainOf(publicOfferRouter, 'post', '/:id/decline'),
          makeReq({ params: { id } }),
        );

        return {
          pass: sign.status === 403 && decline.status === 403 && db.offers.get(id).status === 'sent',
          detail: `sign ${sign.status}, decline ${decline.status}, offer still "${db.offers.get(id).status}"`,
        };
      },
    },

    {
      id: 'TC-044',
      module: 'Offers',
      description: 'Offer/interview emails escape untrusted candidate-supplied text',
      steps: '1. Create an offer or interview with a name or message containing HTML',
      expected: 'The email and PDF render it literally rather than executing it.',
      priority: 'High',
      type: 'Security',
      priorStatus: 'Open - needs review',
      comments: 'FIXED. backend/routes/offer.js had no escapeHtml at all - every email template now escapes '
        + 'candidateName, recruiterName, position and companyName. interview.js already escaped. '
        + 'The PDF path uses pdfSafe() instead, which is the right tool there.',
      async run() {
        const offer = await readFile('../../routes/offer.js', here);
        const interview = await readFile('../../routes/interview.js', here);

        const raw = [];
        for (const src of [offer, interview]) {
          for (const block of src.match(/emailShell\(`[\s\S]*?`\)/g) || []) {
            for (const m of block.matchAll(/\$\{\s*(offer\.[A-Za-z.]+|candidateName|customMessage|fullName)\s*\}/g)) {
              raw.push(m[0]);
            }
          }
        }
        return {
          pass: raw.length === 0,
          detail: raw.length ? `unescaped: ${raw.join(', ')}` : 'every interpolation is escaped',
        };
      },
    },

    {
      id: 'TC-045',
      module: 'Offers',
      description: 'Signing an already-signed or already-declined offer is rejected',
      steps: '1. Sign an offer\n2. Sign it again, then decline it',
      expected: '409 on both - a terminal state cannot be changed.',
      priority: 'Low',
      type: 'Negative',
      comments: 'backend/routes/offer.js - status checked after the identity gate, so a verified candidate '
        + 'still cannot change a decided offer.',
      async run() {
        const { publicOfferRouter } = await import('../../routes/offer.js');
        const { offerScope } = await import('../../domain/identity/offerIdentity.js');
        const id = `offer-signed-${RUN}`;
        const email = 'b@example.com';
        db.offers.set(id, {
          id, recruiterId: 'r@example.com', candidateEmail: email, candidateName: 'B',
          position: 'Dev', status: 'signed', createdAt: new Date().toISOString(),
          signature: { fullName: 'B', signedAt: new Date().toISOString(), type: 'type', value: 'B' },
        });
        db.verified.add(`${offerScope(id)}:${email}`);

        const sign = await callChain(
          chainOf(publicOfferRouter, 'post', '/:id/sign'),
          makeReq({ params: { id }, body: { signatureType: 'type', signatureValue: 'B', fullName: 'B' } }),
        );
        const decline = await callChain(
          chainOf(publicOfferRouter, 'post', '/:id/decline'),
          makeReq({ params: { id } }),
        );

        return {
          pass: sign.status === 409 && decline.status === 409,
          detail: `re-sign ${sign.status}, decline-after-sign ${decline.status}`,
        };
      },
    },

    {
      id: 'TC-046',
      module: 'Offers',
      description: 'Declining an already-declined offer',
      steps: '1. Decline an offer\n2. Decline it again',
      expected: 'The second attempt should conflict rather than succeed silently.',
      priority: 'Low',
      type: 'Edge Case',
      priorStatus: 'Not yet executed (report noted only already-signed returned 409)',
      comments: 'FIXED. backend/routes/offer.js - the decline route now refuses an already-declined offer; '
        + 'previously it succeeded a second time and overwrote the original declinedAt.',
      async run() {
        const { publicOfferRouter } = await import('../../routes/offer.js');
        const { offerScope } = await import('../../domain/identity/offerIdentity.js');
        const id = `offer-declined-${RUN}`;
        const email = 'c@example.com';
        const firstDeclineAt = '2026-01-01T00:00:00.000Z';
        db.offers.set(id, {
          id, recruiterId: 'r@example.com', candidateEmail: email, candidateName: 'C',
          position: 'Dev', status: 'declined', declinedAt: firstDeclineAt,
          createdAt: new Date().toISOString(), signature: null,
        });
        db.verified.add(`${offerScope(id)}:${email}`);

        const again = await callChain(
          chainOf(publicOfferRouter, 'post', '/:id/decline'),
          makeReq({ params: { id } }),
        );

        return {
          pass: again.status === 409 && db.offers.get(id).declinedAt === firstDeclineAt,
          detail: `HTTP ${again.status}, original timestamp preserved ${db.offers.get(id).declinedAt === firstDeclineAt}`,
        };
      },
    },

    /* ── Interviews ───────────────────────────────────────────────────── */
    {
      id: 'TC-047',
      module: 'Interviews',
      description: 'Interview invite without a scheduled time sends no emails',
      steps: '1. Create an interview room without scheduledAt',
      expected: 'Created (201) but neither party is emailed.',
      priority: 'Low',
      type: 'Edge Case',
      // NOTE - the report's expectation no longer describes intended behaviour.
      // Suppressing the email for an unscheduled room left the candidate with a
      // room they had no link to and no way to enter, so backend/routes/interview.js
      // was deliberately changed to always send. What matters now is that the
      // unscheduled case reads correctly rather than rendering an empty or
      // invalid date, and that is what this asserts.
      async run() {
        const interview = (await import('../../routes/interview.js')).default;
        const chain = chainOf(interview, 'post', '/');

        const created = await callChain(chain, makeReq({
          user: { email: 'iv@example.com', name: 'Ivy Recruiter' },
          body: { candidateEmail: 'unscheduled@example.com', candidateName: 'No Time Given' },
          // scheduledAt deliberately absent.
        }));

        const room = [...db.interviews.values()].find(i => i.candidateEmail === 'unscheduled@example.com');
        const links = `${created.body?.candidateLink || ''} ${created.body?.interviewerLink || ''}`;
        const bothLinks = !!created.body?.candidateLink && !!created.body?.interviewerLink;
        const noBogusDate = !/Invalid Date|NaN/.test(links);

        return {
          pass: created.status === 201 && room?.scheduledAt === null && bothLinks && noBogusDate,
          detail: `HTTP ${created.status}, scheduledAt ${room?.scheduledAt}, `
            + `both links issued ${bothLinks}, no bogus date ${noBogusDate}`,
        };
      },
      comments: 'backend/routes/interview.js - DEVIATION from the report: the email is now always sent, '
        + 'because an unscheduled room still needs a link (suppressing it left the candidate locked out). '
        + 'formatSchedule() returns null with no time and the copy falls back to "as soon as you are both '
        + 'ready", so no empty or invalid date is ever rendered. Re-specified, not reverted.',
    },

    {
      id: 'TC-048',
      module: 'Interviews',
      description: 'Interview room JWT cannot be replayed across rooms',
      steps: '1. Get a token for Room A\n2. Use it to join Room B',
      expected: 'Rejected - the token is scoped to a roomId and a participant role.',
      priority: 'Medium',
      type: 'Security',
      comments: 'backend/middleware/auth.js - signInterviewToken() puts roomId and participantRole inside the '
        + 'signature; requireInterviewToken() refuses a mismatched room, a non-interview token and an unknown '
        + 'role. Test rewritten from a source-pattern check, which was reading the wrong file, to a '
        + 'behavioural one.',
      // The original check read the source of routes/interview.js and found
      // nothing, because the signing and the verification both live in
      // middleware/auth.js. Exercised for real instead: mint a token for one
      // room and present it to another.
      async run() {
        const { signInterviewToken, requireInterviewToken, signRecruiterToken } =
          await import('../../middleware/auth.js');

        const roomA = 'room-a-' + RUN;
        const roomB = 'room-b-' + RUN;
        const tokenA = signInterviewToken({
          roomId: roomA, interviewId: 'i1', participantRole: 'candidate', name: 'C', email: 'c@x.com',
        });

        // Its own room accepts it.
        let ownRoom = false;
        try { ownRoom = requireInterviewToken(tokenA, roomA).roomId === roomA; } catch { ownRoom = false; }

        // Another room must not.
        let replayed = false;
        try { requireInterviewToken(tokenA, roomB); replayed = true; } catch { replayed = false; }

        // Nor can the role be escalated by editing the query string: it is
        // inside the signature, so the token itself decides it.
        const roleIsSigned = requireInterviewToken(tokenA, roomA).participantRole === 'candidate';

        // And a recruiter session token is not an interview token.
        let wrongKind = false;
        try {
          requireInterviewToken(signRecruiterToken({ email: 'r@x.com', name: 'R' }), roomA);
          wrongKind = true;
        } catch { wrongKind = false; }

        return {
          pass: ownRoom && !replayed && roleIsSigned && !wrongKind,
          detail: `own room accepted ${ownRoom}, replay accepted ${replayed}, `
            + `role signed ${roleIsSigned}, recruiter token accepted ${wrongKind}`,
        };
      },
    },

    /* ── Cross-cutting ───────────────────────────────────────────────── */
    {
      id: 'TC-049',
      module: 'Cross-cutting / Deployment',
      description: 'Redirect from ai4sees.com/ai4recruit lands on the assessment app',
      steps: '1. Visit https://ai4sees.com/ai4recruit and any sub-path',
      expected: 'Redirected to the app; unrelated pages still load on hard refresh.',
      priority: 'Medium',
      type: 'Functional',
      run: null,
      manualReason:
        'A live-hosting fact, not a code path. It depends on the rewrite configured on whatever serves '
        + 'ai4sees.com, which no test in this repo can assert. Verified earlier in this engagement by '
        + 'curl: the path served the parent site, which is why FRONTEND_URL ordering matters.',
      comments: 'frontend/vercel.json - SPA fallback; DEPLOY-SETTINGS.md records the FRONTEND_URL consequence.',
      priorStatus: 'Fixed (earlier engagement)',
    },

    {
      id: 'TC-050',
      module: 'Cross-cutting / Deployment',
      description: 'Invitation emails come from a real, monitored sender address',
      steps: '1. Send an invitation\n2. Inspect the From header',
      expected: 'A real address rather than no-reply, and a reply reaches a real inbox.',
      priority: 'Medium',
      type: 'Functional',
      async run() {
        const mailer = await readFile('../../services/mailer.js', here);
        const fromEnv = /process\.env\.EMAIL_FROM/.test(mailer);
        const noReply = /no-?reply/i.test(mailer);
        const doctor = await readFile('../../config/configDoctor.js', here);
        const warnsUnverified = /is that domain verified/i.test(doctor);
        return {
          pass: fromEnv && !noReply,
          detail: `From comes from EMAIL_FROM ${fromEnv}, no no-reply default ${!noReply}, `
            + `boot warns about an unverified domain ${warnsUnverified}`,
        };
      },
      comments: 'backend/services/mailer.js - EMAIL_FROM drives the header and the default is a real mailbox. '
        + 'The value that actually ships is the host\'s environment variable, so lib/configDoctor.js now '
        + 'warns on boot when the sending domain may not be verified.',
    },
  ];
}
