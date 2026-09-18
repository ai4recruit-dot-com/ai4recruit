// Document 1 - reading a job description into the assessment form.

export default {
  file: 'AI4RECRUIT_1_JD_Autofill.pdf',
  title: 'Job description autofill',
  subtitle: 'The create-assessment form fills itself in from the uploaded JD',
  audience: 'Engineering, product and whoever runs a hiring drive',

  blocks: [
    {
      type: 'callout',
      tone: 'good',
      label: 'The point',
      text: 'The job description already contains everything the form asks for: the title, the seniority, '
        + 'the skills that matter and roughly how much each one matters. A recruiter who has just uploaded '
        + 'it should not then be made to type it all in again. The upload is the moment the form can fill '
        + 'itself.',
    },

    { type: 'h1', text: 'What changed on /recruiter/new' },
    {
      type: 'p',
      text: 'The job description card was the second section on the page and did nothing but attach text to '
        + 'the request. It is now the first thing on the page, numbered step 1, and uploading a JD populates '
        + 'the position, the years of experience and the skill rows below it.',
    },
    {
      type: 'bullets',
      items: [
        'Step 1 - Job description. Upload a PDF or paste the text. The form fills in from it.',
        'Step 2 - Position details. Pre-filled, and badged "filled from the JD" when it was.',
        'Step 3 - Skills. One row per skill the description called for, each with its own question '
          + 'count, difficulty split, time per question and focus area.',
        'Everything after that - settings, expiry, window, candidates - is unchanged.',
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      text: 'The autofill never overwrites typing. A recruiter who entered a job title before uploading '
        + 'keeps theirs, and a skill they had already named is not duplicated by a suggestion for the same '
        + 'skill. Overwriting someone\'s work is the one thing an autofill must not do.',
    },

    { type: 'h1', text: 'What the recruiter sees' },
    {
      type: 'table',
      labelWidth: 132,
      rows: [
        ['While reading', 'A spinner in the JD card: "Reading the description and filling in the form...". '
          + 'Nothing below moves until it finishes, so the form does not rearrange under the cursor.'],
        ['On success', 'A green panel naming every skill that was suggested and why it was suggested, plus '
          + 'a one-line summary of the role.'],
        ['Inferred values', 'Fields the model had to guess, rather than read, are listed by name. Seniority '
          + 'is the usual one. It is flagged so the person signing off knows it was a guess.'],
        ['On failure', 'An amber panel saying to fill the form in by hand. Not an error state: the '
          + 'description is still sent with the form and still steers question generation, so a failed '
          + 'read costs the autofill and nothing else.'],
        ['Re-reading', 'A "Read it again" link, for when the recruiter edited the title first and wants '
          + 'the draft to take that into account.'],
      ],
    },

    { type: 'h1', text: 'The API' },
    {
      type: 'api',
      method: 'POST',
      path: '/api/recruiter/assessments/draft-from-jd',
      auth: 'Recruiter session. Rate limited: 40 per hour per account.',
      summary: 'Reads a job description and proposes the form to build from it. Writes nothing.',
      request: `{
  "jobDescription": "Full text, up to 12000 characters",
  "position": "Whatever the recruiter had already typed, or \\"\\""
}`,
      response: `{
  "draft": {
    "position": "Senior Frontend Engineer",
    "yearsOfExperience": 7,
    "experienceLevel": "senior",
    "summary": "Builds and owns the customer-facing React application.",
    "skills": [
      {
        "name": "React",
        "type": "mcq",
        "questionCount": 10,
        "timePerQuestion": 60,
        "difficulty": { "easy": 2, "medium": 4, "hard": 4 },
        "focusArea": "hooks, state management, rendering",
        "reason": "named as a core requirement"
      }
    ],
    "inferred": ["yearsOfExperience"]
  }
}`,
      errors: [
        '400  the description is under 120 characters - too short to read',
        '422  NO_SKILLS_FOUND - read, but no skills in it. The draft is still returned.',
        '429  the hourly limit for this account',
        '503  LLM_NOT_CONFIGURED - no model on this deployment',
        '502  JD_DRAFT_FAILED - the model was reached but the reply was unusable',
      ],
    },
    {
      type: 'callout',
      tone: 'note',
      text: 'Deliberately separate from creating the assessment. The recruiter sees the draft, changes what '
        + 'they disagree with, and only then generates questions - which is the slow, expensive, '
        + 'irreversible half. Folding the two together would mean a misread JD costs a full generation run '
        + 'and a spent assessment slot.',
    },

    { type: 'h1', text: 'How the draft is kept safe to load' },
    {
      type: 'p',
      text: 'Whatever the model returns has to land on a form that will actually submit. Every value is '
        + 'clamped to the range the form itself enforces before it reaches the browser, so the autofill can '
        + 'never leave the recruiter on a form that refuses and does not say why.',
    },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['Difficulty split', 'easy + medium + hard is forced to equal the question count. A shortfall goes '
          + 'to medium; an excess comes off the largest bucket first.'],
        ['Time per question', 'Snapped to a value the dropdown actually offers. A select whose value is '
          + 'absent from its options renders blank, so a plausible 75 would clear the field it was meant '
          + 'to fill.'],
        ['Question count', '1 to 30 per skill.'],
        ['Skills', 'At most 6, ordered most central first. Nameless rows are dropped.'],
        ['Years', '0 to 40. Falls back to the midpoint of the seniority bucket.'],
        ['Missing split', 'Generated from the seniority: a junior role leans easy, a lead role leans hard.'],
      ],
    },

    { type: 'h1', text: 'Files' },
    {
      type: 'table',
      labelWidth: 210,
      rows: [
        ['backend/domain/assessment/jdAutofill.js', 'The prompt, and normalizeDraft() which makes the reply loadable. '
          + 'New.'],
        ['backend/routes/recruiter.js', 'The draft-from-jd route. Everything else on that router is '
          + 'unchanged.'],
        ['backend/middleware/rateLimit.js', 'jdDraftLimiter - 40 per hour per account.'],
        ['frontend/src/pages/recruiter/CreateAssessment.jsx', 'JD card moved to the top; autofillFrom() and the draft '
          + 'panel added. The form, its validation and submission are otherwise untouched.'],
        ['frontend/src/api.js', 'recruiterAPI.draftFromJd().'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      label: 'Temperature',
      text: 'The model is called at temperature 0.2. This is extraction, not invention: two recruiters '
        + 'uploading the same JD should get the same draft.',
    },
  ],
};
