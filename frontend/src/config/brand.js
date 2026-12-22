// Single source of truth for product naming. Previously the README said
// "HireIQ", the UI said "AI4RECRUIT", storage keys said "hireiq_", the logo
// said "A" in one place and "SA" in another, and emails said something else
// again. Everything now reads from here.
//
// The logo itself is no longer a text mark: it is the supplied AI4RECRUIT
// artwork, public/ai4recruit-logo.png, rendered by <LogoMark> in
// components/ui.jsx and used directly as the favicon. The file is the
// original as provided and should not be redrawn or re-encoded.

export const brand = {
  name: 'AI4RECRUIT',
  tagline: 'Technical hiring assessments you can defend',
  description:
    'Generate role-specific technical assessments, run them proctored in the browser, ' +
    'and get a score with the evidence behind it.',
  supportEmail: 'ai4recruit@ai4recruit.com',
  storagePrefix: 'ai4recruit',
  copyrightYear: new Date().getFullYear(),
};

// AI4RECRUIT is licensed directly, a year at a time, so there is no plans
// page: anything that used to say "See plans" opens an email to us.
export const salesHref =
  `mailto:${brand.supportEmail}?subject=${encodeURIComponent(`${brand.name} licence enquiry`)}`;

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
