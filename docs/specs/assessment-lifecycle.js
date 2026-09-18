// Document 3 - the paid feature set around an assessment's life.

export default {
  file: 'AI4RECRUIT_3_Assessment_Lifecycle.pdf',
  title: 'One paper, one window, one answer key',
  subtitle: 'Fixed questions, scheduled sittings, the answer key and emailed reports',
  audience: 'Engineering, product and whoever runs a hiring drive',

  blocks: [
    {
      type: 'callout',
      tone: 'good',
      label: 'The thread',
      text: 'These four belong together. Every candidate sitting the same paper is what makes a single '
        + 'answer key mean anything; a scheduled window is what makes "the same paper" defensible; and the '
        + 'report is what the recruiter has left at the end. Each is refused on the free plan.',
    },

    { type: 'h1', text: '1. The same questions for everyone' },
    {
      type: 'p',
      text: 'An assessment used to generate ten parallel question sets and hand each candidate one at '
        + 'random. Two people on the same assessment answered different questions, so their scores measured '
        + 'different things and there was no single paper to publish an answer key for.',
    },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['Default', 'One set, stored once, served to everybody.'],
        ['Opt out', 'A "Same questions for every candidate" toggle on the create form. Turning it off '
          + 'restores the ten-set behaviour, which trades comparable scores for answers being harder to '
          + 'pass around.'],
        ['Decided by', 'The assessment, not the session. Sessions carry a setIndex picked when they were '
          + 'created, and honouring it was not enough - anyone who had already started kept whichever set '
          + 'they were handed.'],
        ['Old assessments', 'No flag means "same for everyone", so assessments made before the option '
          + 'existed converge on set 0 too.'],
        ['On disk', 'One set rather than ten. Nine sets that can never be shown are ten times the '
          + 'questions in the document and a standing invitation to serve a hidden one by accident.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      label: 'Deploying this',
      text: 'setIndexFor() is the single point both serving and scoring read questions through, so they can '
        + 'never disagree. But a candidate mid-attempt at deploy time who was served set 7 will have their '
        + 'submission scored against set 0. Check no attempt is running before deploying, or restart that '
        + 'candidate.',
    },

    { type: 'h1', text: '2. The scheduled window' },
    {
      type: 'p',
      text: 'An absolute start and end - "3pm to 4pm on the 20th" - rather than a recurring slot, because '
        + 'the honest question is which hour on which day. Optional throughout: an assessment with no window '
        + 'behaves exactly as it did before this existed.',
    },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['Before it opens', '425 WINDOW_NOT_OPEN, carrying the opening time. Worth waiting for, so the '
          + 'candidate is told when to come back.'],
        ['While open', 'Normal. The start page shows the closing time.'],
        ['After it closes', '410 WINDOW_CLOSED. Final.'],
        ['Mid-attempt at close', 'Finalised where it stands. Everything submitted is kept and scored; '
          + 'topics never reached are left absent rather than scored zero - a question never seen is not a '
          + 'question answered wrongly, and afterwards the two look identical.'],
        ['vs. link expiry', 'Expiry is the invitation\'s shelf life. A window is a sitting: it has a '
          + 'beginning as well as an end, and reaching the end finalises attempts rather than only refusing '
          + 'new ones.'],
      ],
    },
    {
      type: 'callout',
      tone: 'note',
      label: 'No background job',
      text: 'The attempt closes on the candidate\'s next request, not on a sweep. A worker is another thing '
        + 'to run, to monitor and to get wrong, and it would still have to be repeated at request time in '
        + 'case it ran late - a candidate must never keep answering past the close because a job was behind.',
    },
    {
      type: 'api',
      method: 'PATCH',
      path: '/api/recruiter/assessments/:id/schedule',
      auth: 'Recruiter session, owner. Plan feature: timed-window.',
      summary: 'Sets or clears the sitting. Pass window: null to remove it.',
      request: `{ "window": { "opensAt": "2026-09-20T09:30:00.000Z",
                    "closesAt": "2026-09-20T10:30:00.000Z" } }`,
      errors: [
        '400  half a window, an end before its start, or a window already in the past',
        '409  ATTEMPTS_IN_PROGRESS - moving it now would move someone\'s deadline under them',
      ],
    },

    { type: 'h1', text: '3. The answer key' },
    {
      type: 'p',
      text: 'Every question, its options and which one is right. For coding topics: the brief, the tests, '
        + 'the common mistakes and a worked solution in every language the editor offers - because a '
        + 'recruiter reading a Go submission cannot mark it against Python.',
    },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['Where', 'Pipeline -> Answer key.'],
        ['Downloads', 'CSV and PDF. The CSV writes one row per coding challenge per language, so it can be '
          + 'filtered to the language a candidate actually answered in. A forty-line function crammed into '
          + 'one cell is not something anyone reads.'],
        ['Varied questions', 'Every set is returned and labelled, and the panel says plainly that there is '
          + 'no single key - so nobody marks a script against a set the candidate never saw.'],
        ['Solutions live', 'backend/domain/assessment/challengeSolutions.js, outside the challenge bank. That file is '
          + 'what the candidate is served; putting worked answers next to it is the one mistake that '
          + 'would matter. A test asserts no candidate route imports it.'],
      ],
    },

    { type: 'h1', text: '4. Emailed reports' },
    {
      type: 'p',
      text: 'The scored report as a PDF attachment, to one candidate or to a chosen list. The same endpoint '
        + 'serves both - sending to one person is sending to a list of one, and a separate route would be a '
        + 'second copy of the wording, the attachment and the bookkeeping.',
    },
    {
      type: 'bullets',
      items: [
        'Only completed attempts. A report for one still running would be a partial score presented as a '
          + 'result.',
        'Anyone already sent theirs is marked and left unticked, so the default action is the safe one.',
        'A repeat needs resend: true. Sending twice by accident is the failure worth preventing.',
        'reportSentAt is stored on the session and shown in the pipeline.',
        'Replies go to the recruiter\'s own address.',
      ],
    },
    {
      type: 'api',
      method: 'POST',
      path: '/api/recruiter/assessments/:id/reports/send',
      auth: 'Recruiter session, owner. Plan feature: bulk-report.',
      summary: 'Emails each chosen candidate their own report.',
      request: `{ "sessionIds": ["..."], "resend": false }
{ "all": true }`,
      errors: [
        '400  NO_COMPLETED_SESSIONS',
        '409  ALREADY_SENT - lists who, with when. Retry with resend: true.',
      ],
    },

    { type: 'h1', text: 'Plan gating' },
    {
      type: 'p',
      text: 'Gated by feature, not by rank. requirePlan(\'growth\') asks whether an account is at least '
        + 'Growth, which happens to be true for every Growth feature today and stops being true the moment '
        + 'one is added to Enterprise alone. Asking the plan whether it lists the feature keeps '
        + 'domain/billing/plans.js as the single answer.',
    },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['bulk-invite', 'Growth, Enterprise'],
        ['timed-window', 'Growth, Enterprise'],
        ['answer-key', 'Growth, Enterprise'],
        ['bulk-report', 'Growth, Enterprise'],
        ['Refusal', '403 FEATURE_NOT_IN_PLAN, naming the plans that would allow it and linking /pricing.'],
        ['Free plan', 'Keeps everything it already had. Nothing was taken away.'],
      ],
    },
    {
      type: 'callout',
      tone: 'note',
      text: 'GET /api/billing/plan now returns the plan\'s feature list, so the interface can show an '
        + 'upgrade prompt in place of a control that would only ever return 403. That decides what is '
        + 'offered, never what is allowed - the server refuses on its own account.',
    },
  ],
};
