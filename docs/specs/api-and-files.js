// Document 4 - the endpoint list and what each file is for.

export default {
  file: 'AI4RECRUIT_4_API_and_Files.pdf',
  title: 'API reference and file map',
  subtitle: 'Every endpoint added or changed, and what each file is responsible for',
  audience: 'Engineering',

  blocks: [
    {
      type: 'callout',
      tone: 'note',
      label: 'Scope',
      text: 'Only what this round of work added or changed. Everything not listed here behaves exactly as '
        + 'it did before, which was the constraint the work was done under.',
    },

    { type: 'h1', text: 'New endpoints' },
    {
      type: 'table',
      labelWidth: 46,
      rows: [
        ['POST', '/api/recruiter/assessments/draft-from-jd\nReads a JD into a draft form. Rate limited, '
          + '40/hour/account. Writes nothing.'],
        ['POST', '/api/recruiter/assessments/:id/invite/bulk\nInvites a parsed spreadsheet. All or nothing '
          + 'on the monthly allowance. Feature: bulk-invite.'],
        ['PATCH', '/api/recruiter/assessments/:id/schedule\nSets or clears the sitting window. Refuses '
          + 'while anyone is mid-attempt. Feature: timed-window.'],
        ['GET', '/api/recruiter/assessments/:id/answer-key\nThe key as JSON, including model solutions per '
          + 'language. Feature: answer-key.'],
        ['GET', '/api/recruiter/assessments/:id/answer-key.pdf\nThe same key as a PDF. Feature: '
          + 'answer-key.'],
        ['POST', '/api/recruiter/assessments/:id/reports/send\nEmails reports as PDF attachments. '
          + 'Feature: bulk-report.'],
      ],
    },

    { type: 'h1', text: 'Changed endpoints' },
    {
      type: 'table',
      labelWidth: 46,
      rows: [
        ['POST', '/api/recruiter/assessments\nAccepts varyQuestions (default false) and window. A window '
          + 'without the plan feature is refused; no window is always fine.'],
        ['GET', '/api/recruiter/assessments/:id\nAdds varyQuestions, window, and per session reportSentAt '
          + 'and closedByWindow.'],
        ['GET', '/api/assess/:id\nAdds window - state, opensAt, closesAt, secondsRemaining - so the start '
          + 'page can say "opens at 3pm" rather than only refusing.'],
        ['POST', '/api/assess/:id/sessions\nRefuses outside the window: 425 before, 410 after.'],
        ['GET', '/api/assess/:id/sessions/:sid/topics/:i/questions\nFinalises the attempt and returns 410 '
          + 'once the window has closed.'],
        ['POST', '/api/assess/:id/sessions/:sid/topics/:i/submit\nSame. A submission genuinely in flight '
          + 'at the close still lands; one well after does not.'],
        ['GET', '/api/billing/plan\nAdds features - the plan\'s feature list, for deciding what the '
          + 'interface offers.'],
      ],
    },

    { type: 'h1', text: 'Error codes' },
    {
      type: 'table',
      labelWidth: 210,
      rows: [
        ['FEATURE_NOT_IN_PLAN', '403. Names the plans that include it and links /pricing.'],
        ['CANDIDATE_QUOTA_EXCEEDED', '403. Names how many of the monthly allowance remain.'],
        ['NO_VALID_ROWS / TOO_MANY_ROWS', '400. Per-row reasons come back with them.'],
        ['ATTEMPTS_IN_PROGRESS', '409. The window cannot move under a running attempt.'],
        ['ALREADY_SENT', '409. Retry with resend: true.'],
        ['NO_COMPLETED_SESSIONS', '400. Nothing to report on yet.'],
        ['WINDOW_NOT_OPEN / WINDOW_CLOSED', '425 / 410. Both carry opensAt and closesAt.'],
        ['NO_SKILLS_FOUND', '422. The JD was read but held no skills; the draft is still returned.'],
        ['LLM_NOT_CONFIGURED / JD_DRAFT_FAILED', '503 / 502. Autofill unavailable; fill the form by hand.'],
      ],
    },

    { type: 'h1', text: 'New backend files' },
    {
      type: 'table',
      labelWidth: 200,
      rows: [
        ['domain/assessment/jdAutofill.js', 'The JD prompt and normalizeDraft(), which clamps a model reply to something '
          + 'the form can load.'],
        ['domain/assessment/assessmentWindow.js', 'normalizeWindow, windowState, windowAccessError, closeOutSession. '
          + 'Every route reads the same rule from here.'],
        ['domain/assessment/candidateRows.js', 'reviewCandidateRows() - name and email required, per row, with line '
          + 'numbers.'],
        ['domain/assessment/challengeSolutions.js', 'Model answers per challenge per language. Deliberately outside the '
          + 'challenge bank the candidate is served.'],
        ['pdf/answerKeyPdf.js', 'The answer key as a PDF.'],
        ['domain/identity/password.js', 'compareDummyPassword() - the constant-time arm of login.'],
        ['middleware/singleFlight.js', 'One operation at a time per account.'],
        ['backend/pdf/docPdf.js', 'Renders these documents from the specs beside it.'],
      ],
    },

    { type: 'h1', text: 'New frontend files' },
    {
      type: 'table',
      labelWidth: 200,
      rows: [
        ['lib/candidateSheet.js', 'Spreadsheet parsing and column matching. SheetJS loaded on demand.'],
        ['lib/planFeatures.js', 'usePlanFeatures() - what the plan includes, fetched once and shared. '
          + 'Decides what is offered, never what is allowed.'],
        ['components/BulkInvite.jsx', 'Assessment-page upload. Sends immediately.'],
        ['components/CandidateSheetPicker.jsx', 'Create-form upload. Hands rows up; the form sends them '
          + 'after creation.'],
        ['components/AnswerKey.jsx', 'The answer key panel, with CSV and PDF downloads.'],
        ['components/SendReports.jsx', 'Choosing who gets emailed their report.'],
      ],
    },

    { type: 'h1', text: 'Tests' },
    {
      type: 'table',
      labelWidth: 200,
      rows: [
        ['npm run test:security', 'Offer identity, email escaping, rate limiting, the quota race.'],
        ['npm run test:integrity', 'Cross-cutting invariants.'],
        ['npm run test:features', 'This round: windows, fixed questions, spreadsheet rows, batch quota, '
          + 'plan gating, JD draft normalisation, answer keys and the coding solutions.'],
        ['npm run test:ui', 'Auth-screen behaviour.'],
        ['npm run test:report', 'The 52-case QA register, and regenerates its PDF.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      label: 'Environment',
      text: 'JUDGE0_API_KEY is blank on this deployment. Coding challenges load and a candidate can write '
        + 'an answer, but Run and Submit both fail - and they find out mid-assessment. The config doctor '
        + 'now reports this as a failure on boot. Multiple-choice topics are unaffected.',
    },

    { type: 'h1', text: 'Regenerating these documents' },
    { type: 'code', label: 'From the repo root', text: 'npm run docs' },
    {
      type: 'p',
      text: 'The content lives in backend/docs/specs/*.js as structured blocks, not as laid-out pages, so '
        + 'a fifth document costs a data file rather than a layout. The PDFs are written next to them.',
    },
  ],
};
