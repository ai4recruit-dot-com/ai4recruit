// Document 2 - the spreadsheet candidate upload module.

export default {
  file: 'AI4RECRUIT_2_Candidate_Upload.pdf',
  title: 'Candidate upload from a spreadsheet',
  subtitle: 'Inviting a whole list from .xlsx, .xls or .csv',
  audience: 'Engineering, product and whoever runs a hiring drive',

  blocks: [
    {
      type: 'callout',
      tone: 'good',
      label: 'The rule',
      text: 'Nothing is sent until the recruiter has seen what will be sent. The file is read in the '
        + 'browser, the rows are shown split into "will go" and "will not, and why", and only then is there '
        + 'a button to send. A bulk email is the least reversible thing this product does.',
    },

    { type: 'h1', text: 'Where it lives' },
    {
      type: 'table',
      labelWidth: 170,
      rows: [
        ['/recruiter/new', 'An "Invite Candidates" card at the foot of the create form. The list is '
          + 'attached now and invited the moment the assessment exists - questions have to exist before '
          + 'anyone can be sent a link.'],
        ['Assessment page', 'Invite Candidates -> "From a spreadsheet". Sends immediately, because here '
          + 'there is already something to invite people to.'],
      ],
    },
    {
      type: 'p',
      text: 'Two components, one parsing module. The parsing, the column matching and the row rules are '
        + 'shared; only the moment of sending differs, because the two workflows genuinely differ.',
    },

    { type: 'h1', text: 'The file' },
    {
      type: 'table',
      labelWidth: 132,
      rows: [
        ['Formats', '.xlsx, .xls, .csv. The first sheet is used.'],
        ['Required columns', 'A name column and an email column. Both are required on every row.'],
        ['Column names', 'Matched case- and space-insensitively: name, Name, candidate name, '
          + 'candidateName, full name... and email, Email, e-mail, email address, candidateEmail...'],
        ['Limit', '500 rows per upload.'],
        ['Template', 'A "Download a template" link generates a two-column .xlsx, so nobody has to guess '
          + 'the headings.'],
      ],
    },
    {
      type: 'callout',
      tone: 'note',
      text: 'The file is parsed in the browser so the recruiter sees a preview before anything goes out. '
        + 'The server validates every row again on arrival - the preview is for the person, not for safety.',
    },

    { type: 'h1', text: 'What happens to each row' },
    {
      type: 'table',
      labelWidth: 132,
      rows: [
        ['Invited', 'Name and a valid email, not already invited.'],
        ['Rejected', 'Missing name, missing email, or an address that is not one. Reported with the '
          + 'spreadsheet line number - a recruiter told "48 of 60 sent" has no way to find the twelve '
          + 'that were not.'],
        ['Duplicate', 'The same address twice in one file, or already invited to this assessment. '
          + 'Skipped rather than failed: re-uploading last week\'s sheet with ten new names on the end is '
          + 'a normal thing to do and should not read as ten errors.'],
        ['Blank line', 'Ignored. Spreadsheets collect them.'],
      ],
    },

    { type: 'h1', text: 'The allowance' },
    {
      type: 'callout',
      tone: 'warn',
      text: 'A batch is admitted or refused as one. Inviting as many as the monthly allowance happens to '
        + 'cover and quietly dropping the rest would leave the recruiter believing a drive had gone out '
        + 'when half of it had not - and the half that did cannot be recalled.',
    },
    {
      type: 'p',
      text: 'The reservation happens inside the account lock, in a single decision, so twenty rows against '
        + 'five remaining spends nothing at all and the refusal names the exact number available. Rows that '
        + 'were reserved but never became an invitation - a provider rejection, say - are refunded.',
    },

    { type: 'h1', text: 'The API' },
    {
      type: 'api',
      method: 'POST',
      path: '/api/recruiter/assessments/:id/invite/bulk',
      auth: 'Recruiter session, owner of the assessment. Plan feature: bulk-invite (Growth, Enterprise).',
      summary: 'Invites every valid row. All or nothing on the allowance.',
      request: `{
  "candidates": [
    { "name": "Asha Menon",  "email": "asha.menon@example.com" },
    { "name": "Rahul Verma", "email": "rahul.verma@example.com" }
  ]
}`,
      response: `{
  "summary": "2 invitations sent",
  "sent": 2,
  "failed": 0,
  "invited":    [ { "row": 2, "email": "...", "name": "...", "status": "invited", "reason": null } ],
  "rejected":   [ { "row": 5, "email": "",    "name": "No Email", "reason": "Email is missing" } ],
  "duplicates": [ { "row": 9, "email": "...", "name": "...", "reason": "Already invited" } ],
  "usage": { "used": 12, "limit": 50, "period": "2026-09" }
}`,
      errors: [
        '400  NO_VALID_ROWS - nothing in the file could be invited; rejected/duplicates explain each row',
        '400  TOO_MANY_ROWS - over 500',
        '403  FEATURE_NOT_IN_PLAN - the free plan invites one at a time',
        '403  CANDIDATE_QUOTA_EXCEEDED - names how many of the monthly allowance are left',
      ],
    },

    { type: 'h1', text: 'The create-form workflow' },
    {
      type: 'code',
      label: 'What one submit does',
      text: `POST /api/recruiter/assessments            -> the assessment, questions generated
POST /api/recruiter/assessments/:id/invite/bulk  -> the list, emailed

navigate to /recruiter/assessments/:id?created=1&invited=12`,
    },
    {
      type: 'p',
      text: 'The invitations are sent only after creation returns, because until that line there is nothing '
        + 'to invite anyone to. If the send fails the assessment still exists and is not lost: the recruiter '
        + 'lands on it with an amber notice, and re-uploading the same file invites nobody twice - the '
        + 'already-invited check catches every name.',
    },

    { type: 'h1', text: 'Files' },
    {
      type: 'table',
      labelWidth: 230,
      rows: [
        ['backend/domain/assessment/candidateRows.js', 'reviewCandidateRows() - the row rules, server side.'],
        ['backend/routes/recruiter.js', 'The invite/bulk route.'],
        ['backend/data/store.js', 'reserveQuota()/refundQuota() take a count, for the all-or-nothing batch.'],
        ['frontend/src/lib/candidateSheet.js', 'Parsing, column matching, the template. SheetJS is loaded '
          + 'on demand - 400KB that only the recruiters who upload a list ever pay for.'],
        ['frontend/src/components/recruiter/BulkInvite.jsx', 'The assessment-page panel. Sends immediately.'],
        ['frontend/src/components/recruiter/CandidateSheetPicker.jsx', 'The create-form picker. Hands rows upward; '
          + 'the form sends them after creation.'],
      ],
    },
  ],
};
