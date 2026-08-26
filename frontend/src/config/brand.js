// Single source of truth for product naming. Previously the README said
// "HireIQ", the UI said "AI4RECRUIT", storage keys said "hireiq_", the logo
// said "A" in one place and "SA" in another, and emails said something else
// again. Everything now reads from here.

export const brand = {
  name: 'AI4RECRUIT',
  // Two-letter mark used in the logo lockup and as the email/PDF wordmark.
  mark: 'A4',
  tagline: 'Technical hiring assessments you can defend',
  description:
    'Generate role-specific technical assessments, run them proctored in the browser, ' +
    'and get a score with the evidence behind it.',
  supportEmail: 'support@ai4recruit.dev',
  storagePrefix: 'ai4recruit',
  copyrightYear: new Date().getFullYear(),
};

export const storageKeys = {
  token: `${brand.storagePrefix}_token`,
  user: `${brand.storagePrefix}_user`,
  // Admin sessions are kept under their own keys so signing into the panel
  // never disturbs a recruiter session in the same browser, and signing out of
  // one does not sign out of the other.
  adminToken: `${brand.storagePrefix}_admin_token`,
  admin: `${brand.storagePrefix}_admin`,
  candidateToken: (assessmentId) => `${brand.storagePrefix}_candidate_${assessmentId}`,
  session: (assessmentId) => `${brand.storagePrefix}_session_${assessmentId}`,
};
