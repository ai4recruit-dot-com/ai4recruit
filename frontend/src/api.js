import axios from 'axios';
import {
  getToken, clearAuth, isTokenExpired,
  getCandidateToken, saveCandidateAuth,
} from './lib/auth.js';
import { getAdminToken, clearAdminAuth } from './lib/adminAuth.js';
// Used only inside the interceptor, at call time, so the import cycle with
// deployment.js (which uses this client) is harmless.
import { appPath, getBasename, getDeployment } from './lib/deployment.js';
import { clearClientAdmin } from './lib/clientAdmin.js';

/**
 * The current path as the router sees it. On a client domain the browser shows
 * /ta/recruiter/..., the router knows it as /recruiter/....
 */
function routerPath() {
  const base = getBasename();
  const path = window.location.pathname;
  return base !== '/' && path.toLowerCase().startsWith(base.toLowerCase())
    ? (path.slice(base.length) || '/')
    : path;
}

const BASE = import.meta.env.VITE_API_URL || '';

const api = axios.create({ baseURL: `${BASE}/api`, timeout: 120_000 });

// Candidate routes carry a session-scoped token; everything else carries the
// recruiter token. Marking the request tells the interceptor which to attach
// and stops a candidate 401 from bouncing a candidate to the recruiter login.
function candidateConfig(assessmentId) {
  return { headers: { 'X-Candidate-Assessment': assessmentId }, _candidate: true };
}

api.interceptors.request.use((config) => {
  // On a client's address, say which client: their data is in its own database.
  // The super admin's calls (a preview runs on our own site) never carry it.
  const clientDomain = getDeployment()?.id;
  if (clientDomain && !config._admin) config.headers['X-Client-Domain'] = clientDomain;

  const assessmentId = config.headers?.['X-Candidate-Assessment'];
  if (assessmentId) {
    delete config.headers['X-Candidate-Assessment'];
    const token = getCandidateToken(assessmentId);
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  }
  // Public, and asked before the site knows whose session it holds.
  if (config._noSession) return config;
  // An explicit Authorization wins. The interview room passes its own
  // link-scoped token, and overwriting it with whatever recruiter session
  // happens to be in localStorage would send the wrong credential.
  if (config.headers?.Authorization) return config;

  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error.response?.status;
    const isCandidate = error.config?._candidate;
    const isInterview = error.config?._interview;
    const isAdmin = error.config?._admin;

    // A client's own admin panel: a third kind of session, with its own sign-in.
    if (error.config?._clientAdmin) {
      if (status === 401) {
        clearClientAdmin();
        const here = routerPath();
        if (here.startsWith('/admin') && here !== '/admin/login') {
          window.location.replace(appPath('/admin/login'));
        }
      }
      return Promise.reject(error);
    }

    // An expired admin session returns to the admin sign-in, never to the
    // recruiter one - they are different accounts in different key spaces.
    if (status === 401 && isAdmin) {
      clearAdminAuth();
      const here = routerPath();
      if (here.startsWith('/admin') && here !== '/admin/login') {
        window.location.replace(appPath('/admin/login'));
      }
      return Promise.reject(error);
    }

    // Only a recruiter 401 should force a sign-in. Previously any 401 issued a
    // hard redirect to /login, which threw candidates out of a live assessment
    // - and would now do the same to an interview participant who has no
    // account to sign in with.
    if (status === 401 && !isCandidate && !isInterview && !isAdmin) {
      clearAuth();
      // On a client domain these must stay under its path - a bare /login
      // would land on the client's own website.
      const here = routerPath();
      const onAuthPage = ['/login', '/signup', '/'].includes(here);
      if (!onAuthPage) {
        const next = encodeURIComponent(here + window.location.search);
        window.location.replace(`${appPath('/login')}?next=${next}`);
      }
    }
    return Promise.reject(error);
  }
);

/**
 * True when the API answered 404 because the route does not exist - as opposed
 * to answering 404 because the *thing* does not exist.
 *
 * The distinction matters and is easy to get wrong. "No assessment with that
 * id" and "this build of the API has no such endpoint" are both 404s,
 * but only the second one means the deployment is behind and there is nothing
 * the user can do about it. Telling someone to "try again" in that case sends
 * them round a loop that cannot end.
 *
 * The backend's catch-all names the route it could not find, which is what this
 * keys on; a 404 carrying a real application message is treated as a genuine
 * not-found.
 */
export function isEndpointMissing(error) {
  if (error?.response?.status !== 404) return false;
  const body = error.response?.data;
  if (typeof body?.error === 'string') return /no such endpoint/i.test(body.error);
  // No recognisable app error in the body - a proxy or an older build answered,
  // which means the route is not there either.
  return true;
}

/** Normalises any axios failure into a message suitable for the interface. */
export function errorMessage(error, fallback = 'Something went wrong. Try again.') {
  if (isEndpointMissing(error)) {
    return 'This feature is not available on the server this page is talking to. '
      + 'It usually means the API has not been deployed yet.';
  }
  if (error?.response?.data?.error) return error.response.data.error;
  if (error?.code === 'ECONNABORTED') return 'That took too long. Check your connection and try again.';
  if (error?.message === 'Network Error') return 'Cannot reach the server. Check your connection.';
  return error?.message || fallback;
}

/**
 * Downloads a file through the api client so the request carries an auth
 * header. A plain <a href> to a protected endpoint sends no token and 401s,
 * which is how the disclosure PDF link was failing.
 */
export async function downloadFile(path, filename, { candidateAssessmentId } = {}) {
  const config = {
    responseType: 'blob',
    ...(candidateAssessmentId ? candidateConfig(candidateAssessmentId) : {}),
  };
  const res = await api.get(path, config);
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoked on the next tick; revoking immediately cancels the download in
  // some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function hasValidSession() {
  const token = getToken();
  return !!token && !isTokenExpired(token);
}

// ── Auth ────────────────────────────────────────────────────────────────
export const authAPI = {
  signup: (data) => api.post('/auth/signup', data).then(r => r.data),
  login: (data) => api.post('/auth/login', data).then(r => r.data),
  me: () => api.get('/auth/me').then(r => r.data),
  updateProfile: (data) => api.patch('/auth/me', data).then(r => r.data),
  /** Industry and company-size lists, so the form offers only valid values. */
  profileOptions: () => api.get('/auth/profile-options').then(r => r.data),
  changePassword: (data) => api.post('/auth/change-password', data).then(r => r.data),
  forgotPassword: (email) => api.post('/auth/forgot-password', { email }).then(r => r.data),
  resetPassword: (token, newPassword) => api.post('/auth/reset-password', { token, newPassword }).then(r => r.data),
};

// ── Recruiter ───────────────────────────────────────────────────────────
export const recruiterAPI = {
  /** Every assessment; with { page, pageSize, q } one page of them, for the dashboard. */
  listAssessments: (params) => api.get('/recruiter/assessments', { params }).then(r => r.data),
  createAssessment: (data) => api.post('/recruiter/assessments', data).then(r => r.data),
  /**
   * Reads a job description and proposes the form to build from it.
   *
   * Separate from createAssessment on purpose: the recruiter reviews the draft
   * before anything is generated, so a misread JD costs nothing.
   */
  draftFromJd: (jobDescription, position) =>
    api.post('/recruiter/assessments/draft-from-jd', { jobDescription, position }).then(r => r.data),
  // Generate → review → publish. Generation can take a few minutes with a
  // slower model, so these calls get a longer timeout than the default.
  aiProviders: () => api.get('/recruiter/assessments/ai-providers').then(r => r.data),
  createDraft: (data) =>
    api.post('/recruiter/assessments/drafts', data, { timeout: 300_000 }).then(r => r.data),
  getDraft: (draftId) => api.get(`/recruiter/assessments/drafts/${draftId}`).then(r => r.data),
  regenerateDraft: (draftId, { topicIndex, aiProvider } = {}) =>
    api.post(`/recruiter/assessments/drafts/${draftId}/regenerate`, { topicIndex, aiProvider }, { timeout: 300_000 }).then(r => r.data),
  regenerateQuestion: (draftId, topicIndex, questionIndex, aiProvider) =>
    api.post(
      `/recruiter/assessments/drafts/${draftId}/topics/${topicIndex}/questions/${questionIndex}/regenerate`,
      { aiProvider },
      { timeout: 180_000 },
    ).then(r => r.data),
  // "These are too easy, make them tougher" - the AI rewrites to the instruction.
  refineDraft: (draftId, { instruction, topicIndex, aiProvider }) =>
    api.post(
      `/recruiter/assessments/drafts/${draftId}/refine`,
      { instruction, topicIndex, aiProvider },
      { timeout: 300_000 },
    ).then(r => r.data),
  refineQuestion: (draftId, topicIndex, questionIndex, instruction, aiProvider) =>
    api.post(
      `/recruiter/assessments/drafts/${draftId}/topics/${topicIndex}/questions/${questionIndex}/refine`,
      { instruction, aiProvider },
      { timeout: 180_000 },
    ).then(r => r.data),
  // The recruiter's own wording for one question or case study in the draft.
  editDraftItem: (draftId, topicIndex, itemIndex, data) =>
    api.put(`/recruiter/assessments/drafts/${draftId}/topics/${topicIndex}/items/${itemIndex}`, data).then(r => r.data),
  /** `options.previousRoundId` makes the new assessment the next round of that one. */
  publishDraft: (draftId, options) =>
    api.post(`/recruiter/assessments/drafts/${draftId}/publish`, options || {}).then(r => r.data),
  discardDraft: (draftId) => api.delete(`/recruiter/assessments/drafts/${draftId}`).then(r => r.data),
  getAssessment: (id) => api.get(`/recruiter/assessments/${id}`).then(r => r.data),
  /** Every attempt, scored, without the answers and proctoring evidence. */
  getAssessmentList: (id) =>
    api.get(`/recruiter/assessments/${id}`, { params: { view: 'list' } }).then(r => r.data),
  /** One attempt in full: answers and proctoring evidence. */
  getSessionDetail: (id, sessionId) =>
    api.get(`/recruiter/assessments/${id}/sessions/${sessionId}`).then(r => r.data),
  /** The assessment without its invite and attempt lists - just their counts. */
  getAssessmentSummary: (id) =>
    api.get(`/recruiter/assessments/${id}`, { params: { view: 'summary' } }).then(r => r.data),
  /** One page of invited candidates: { items, total, page, pageSize, pages }. */
  listInvites: (id, { page = 1, pageSize = 10, q = '' } = {}) =>
    api.get(`/recruiter/assessments/${id}/invites`, { params: { page, pageSize, q: q || undefined } }).then(r => r.data),
  invitedEmails: (id) => api.get(`/recruiter/assessments/${id}/invites/emails`).then(r => r.data.emails || []),
  /** One page of attempts with their scores: { items, total, page, pageSize, pages }. */
  listResults: (id, { page = 1, pageSize = 10, q = '' } = {}) =>
    api.get(`/recruiter/assessments/${id}/results`, { params: { page, pageSize, q: q || undefined } }).then(r => r.data),
  /** Settings that do not change the questions: title, expiry, window, pass mark, instructions, camera, weightage, timing. */
  updateAssessment: (id, data) => api.patch(`/recruiter/assessments/${id}`, data).then(r => r.data),
  /** Opens an existing assessment's questions for review with the form's changes; only changed skills are regenerated. */
  editDraft: (id, data) =>
    api.post(`/recruiter/assessments/${id}/edit-draft`, data, { timeout: 300_000 }).then(r => r.data),
  /** Saves a reviewed edit draft over the assessment it came from. */
  applyDraft: (draftId) => api.post(`/recruiter/assessments/drafts/${draftId}/apply`).then(r => r.data),
  deleteAssessment: (id) => api.delete(`/recruiter/assessments/${id}`).then(r => r.data),
  addTopics: (id, topics) => api.post(`/recruiter/assessments/${id}/topics`, { topics }).then(r => r.data),
  inviteCandidate: (id, candidateName, candidateEmail) =>
    api.post(`/recruiter/assessments/${id}/invite`, { candidateName, candidateEmail }).then(r => r.data),
  /**
   * Invite everyone from a parsed spreadsheet.
   *
   * `candidates` is [{ name, email }] - the file is read in the browser so the
   * recruiter sees what is about to be sent before anything goes out.
   */
  inviteBulk: (id, candidates) =>
    api.post(`/recruiter/assessments/${id}/invite/bulk`, { candidates }).then(r => r.data),
  /**
   * How a queued send is getting on.
   *
   * Bulk invitations and bulk reports answer 202 with a job id rather than
   * waiting: five hundred emails is minutes of work, and no browser holds a
   * request open that long. This is what the panel polls afterwards.
   */
  /** Shortlist, reject, or clear (decision null) several finished attempts. */
  setDecisions: (id, sessionIds, decision) =>
    api.post(`/recruiter/assessments/${id}/sessions/decision`, { sessionIds, decision }).then(r => r.data),
  /**
   * Invite shortlisted candidates from this assessment to another one - the
   * next round. Answers 202 with a job id like a bulk invite, or 200 with
   * queued 0 when everyone was already invited there.
   */
  advanceRound: (id, sessionIds, targetAssessmentId) =>
    api.post(`/recruiter/assessments/${id}/rounds/advance`, { sessionIds, targetAssessmentId }).then(r => r.data),
  getJob: (assessmentId, jobId) =>
    api.get(`/recruiter/assessments/${assessmentId}/jobs/${jobId}`).then(r => r.data),
  /** Set the sitting window, or pass null to remove it. */
  setSchedule: (id, window) =>
    api.patch(`/recruiter/assessments/${id}/schedule`, { window }).then(r => r.data),
  getAnswerKey: (id) => api.get(`/recruiter/assessments/${id}/answer-key`).then(r => r.data),
  /** The same key as a PDF - the readable form for a coding answer. */
  downloadAnswerKey: (id, position) =>
    downloadFile(
      `/recruiter/assessments/${id}/answer-key.pdf`,
      `${String(position || 'assessment').replace(/[^A-Za-z0-9]+/g, '_')}_answer_key.pdf`,
    ),
  /** Email reports. Pass { all: true } or { sessionIds: [...] }; resend repeats a send. */
  sendReports: (id, body) =>
    api.post(`/recruiter/assessments/${id}/reports/send`, body).then(r => r.data),
  getFairness: (id) => api.get(`/recruiter/assessments/${id}/fairness`).then(r => r.data),
  downloadDisclosure: (id) =>
    downloadFile(`/recruiter/assessments/${id}/disclosure.pdf`, `ai-disclosure-${id}.pdf`),
  /** Mark a case-study or written topic again with the AI. Answers 202; reload to see the marks. */
  regradeTopic: (assessmentId, sessionId, topicIndex) =>
    api.post(`/recruiter/assessments/${assessmentId}/sessions/${sessionId}/topics/${topicIndex}/regrade`).then(r => r.data),
  /** The recruiter's own mark (0-10) for one written or case-study answer. */
  setAnswerMark: (assessmentId, sessionId, topicIndex, answerIndex, score) =>
    api.patch(
      `/recruiter/assessments/${assessmentId}/sessions/${sessionId}/topics/${topicIndex}/answers/${answerIndex}`,
      { score },
    ).then(r => r.data),
  /** A photo attached to a case-study answer, as an object URL for an <img>. */
  answerImageUrl: (assessmentId, sessionId, imageId) =>
    api.get(`/recruiter/assessments/${assessmentId}/sessions/${sessionId}/images/${imageId}`, { responseType: 'blob' })
      .then(r => URL.createObjectURL(r.data)),
  downloadReport: (assessmentId, sessionId, candidateName) =>
    downloadFile(
      `/recruiter/assessments/${assessmentId}/sessions/${sessionId}/report`,
      `${String(candidateName || 'candidate').replace(/\s+/g, '_')}_report.pdf`
    ),
};

// ── Job openings (recruiter) ────────────────────────────────────────────
// A job description, the resumes that came in for it, and a ranked list to
// shortlist from. See backend/routes/openings.js.
export const openingAPI = {
  list: () => api.get('/recruiter/openings').then(r => r.data),
  create: (data) => api.post('/recruiter/openings', data).then(r => r.data),
  get: (id) => api.get(`/recruiter/openings/${id}`).then(r => r.data),
  update: (id, patch) => api.patch(`/recruiter/openings/${id}`, patch).then(r => r.data),
  remove: (id) => api.delete(`/recruiter/openings/${id}`).then(r => r.data),
  /** At most 25 items per call: { fileName, text, name?, email?, phone? }. */
  upload: (id, items, source) => api.post(`/recruiter/openings/${id}/applicants`, { items, source }).then(r => r.data),
  /** One page: { page, pageSize, q, view, source, sort }. */
  applicants: (id, params) => api.get(`/recruiter/openings/${id}/applicants`, { params }).then(r => r.data),
  applicant: (id, applicantId) => api.get(`/recruiter/openings/${id}/applicants/${applicantId}`).then(r => r.data),
  removeApplicant: (id, applicantId) => api.delete(`/recruiter/openings/${id}/applicants/${applicantId}`).then(r => r.data),
  /** The ids a quick selection picks: { top, minScore, view }. */
  pickIds: (id, params) => api.get(`/recruiter/openings/${id}/applicants/ids`, { params }).then(r => r.data.ids),
  decide: (id, ids, decision) => api.post(`/recruiter/openings/${id}/applicants/decision`, { ids, decision }).then(r => r.data),
  rescreen: (id, mode) => api.post(`/recruiter/openings/${id}/rescreen`, { mode }).then(r => r.data),
  shortlist: (id) => api.get(`/recruiter/openings/${id}/shortlist`).then(r => r.data),
  markInvited: (id, assessmentId, emails) =>
    api.post(`/recruiter/openings/${id}/applicants/invited`, { assessmentId, emails }).then(r => r.data),
};

// ── Applying for a job (public) ─────────────────────────────────────────
export const applyAPI = {
  get: (id) => api.get(`/apply/${id}`).then(r => r.data),
  send: (id, payload) => api.post(`/apply/${id}`, payload).then(r => r.data),
};

// ── Offers (recruiter side) ─────────────────────────────────────────────
export const offerAPI = {
  /** Every offer; with { page, pageSize, q, status } one page of them plus the count per status. */
  list: (params) => api.get('/recruiter/offers', { params }).then(r => r.data),
  create: (data) => api.post('/recruiter/offers', data).then(r => r.data),
  get: (id) => api.get(`/recruiter/offers/${id}`).then(r => r.data),
};

// ── Company branding (recruiter) ────────────────────────────────────────
// The logo goes up as the image bytes themselves, not JSON, so the server's
// size cap applies to the real file. See backend/routes/branding.js.
export const brandingAPI = {
  get: () => api.get('/recruiter/branding').then(r => r.data),
  /** `blob` is the resized PNG or JPEG from lib/logoImage.js. */
  uploadLogo: (blob) =>
    api.put('/recruiter/branding/logo', blob, { headers: { 'Content-Type': blob.type } }).then(r => r.data),
  removeLogo: () => api.delete('/recruiter/branding/logo').then(r => r.data),
};

// ── Offers (public candidate side) ──────────────────────────────────────
export const candidateOfferAPI = {
  get: (id) => api.get(`/offers/${id}`).then(r => r.data),
  /**
   * Identity check before signing.
   *
   * Reading an offer needs only the link, as it always has. Signing one now
   * needs proof the caller is the invited candidate - a code sent to the
   * address the offer was issued to, which is the same proof the assessment
   * flow asks for. Without it anyone holding the link could sign on their
   * behalf, and the record would look identical to a real signature.
   */
  requestOtp: (id, candidateEmail) =>
    api.post(`/offers/${id}/otp/request`, { candidateEmail }).then(r => r.data),
  verifyOtp: (id, candidateEmail, code) =>
    api.post(`/offers/${id}/otp/verify`, { candidateEmail, code }).then(r => r.data),
  sign: (id, payload) => api.post(`/offers/${id}/sign`, payload).then(r => r.data),
  decline: (id) => api.post(`/offers/${id}/decline`).then(r => r.data),
  download: (id, candidateName) =>
    downloadFile(`/offers/${id}/document.pdf`, `offer-${String(candidateName || 'offer').replace(/\s+/g, '_')}.pdf`),
  pdfUrl: (id) => `${BASE}/api/offers/${id}/document.pdf`,
  /** The company logo. The version makes the URL change whenever the logo does. */
  logoUrl: (id, version) => `${BASE}/api/offers/${id}/logo?v=${encodeURIComponent(version || '')}`,
};

// ── Billing ─────────────────────────────────────────────────────────────
// AI4RECRUIT is licensed per company, a year at a time, and arranged with our
// team, so the customer side is read-only: what the licence is and when it runs.
export const billingAPI = {
  /** Feature names. Every licensed account has every feature. */
  getPlans: () => api.get('/billing/plans').then(r => r.data),
  /** Live usage plus the licence snapshot, for the gates across the app. */
  getPlan: () => api.get('/billing/plan').then(r => r.data),
  getUsage: () => api.get('/billing/usage').then(r => r.data),
  /** The licence and its dates: { licence, termMonths, company, contactEmail }. */
  getLicence: () => api.get('/billing/licence').then(r => r.data),
};

// ── Support (public - no session required) ──────────────────────────────
// The help widget lives on the marketing site, in front of the login, so it
// can help before someone has an account or while they are signed out.
export const supportAPI = {
  topics: () => api.get('/support/topics').then(r => r.data),
  chat: (messages) => api.post('/support/chat', { messages }).then(r => r.data),
  submitQuery: (payload) => api.post('/support/queries', payload).then(r => r.data),
  /** Checking a reference needs the email too, so an id alone is not a key. */
  getQuery: (id, email) =>
    api.get(`/support/queries/${encodeURIComponent(id)}`, { params: { email } }).then(r => r.data),
};

// ── Personal data requests (public - the email is proved with a code) ──
export const privacyAPI = {
  requestCode: (email) => api.post('/privacy/otp', { email }).then(r => r.data),
  submit: (payload) => api.post('/privacy/requests', payload).then(r => r.data),
};

/** The recruiter panel's Privacy requests page: see components/privacy/PrivacyDesk.jsx. */
export const recruiterPrivacyAPI = {
  list: () => api.get('/recruiter/privacy/requests').then(r => r.data),
  get: (id) => api.get(`/recruiter/privacy/requests/${encodeURIComponent(id)}`).then(r => r.data),
  update: (id, patch) => api.patch(`/recruiter/privacy/requests/${encodeURIComponent(id)}`, patch).then(r => r.data),
  erase: (id) => api.post(`/recruiter/privacy/requests/${encodeURIComponent(id)}/erase`, {}).then(r => r.data),
  sendSummary: (id) => api.post(`/recruiter/privacy/requests/${encodeURIComponent(id)}/send-summary`, {}).then(r => r.data),
};

// ── Mobile deep links ───────────────────────────────────────────────────
// The package name, bundle id and scheme come from the server's environment
// rather than this bundle, so a renamed app never needs a frontend rebuild.
export const appLinkAPI = {
  config: () => api.get('/app-links/config').then(r => r.data),
  resolve: (to) => api.get('/app-links/resolve', { params: { to } }).then(r => r.data),
};

// ── Interview room (link-authenticated, no login) ────────────────────────
// The token comes from the emailed link and is verified once here; the room
// then holds a short-lived socket token for the live connection.
export const interviewRoomAPI = {
  requestAccess: (roomId, token) =>
    api.post('/interview/access', { roomId, token }, { _interview: true }).then(r => r.data),

  getIceServers: (socketToken) =>
    api.get('/interview/ice', {
      headers: { Authorization: `Bearer ${socketToken}` },
      _interview: true,
    }).then(r => r.data),
};

/// ── Admin panel ─────────────────────────────────────────────────────────
// Admin requests carry the admin token explicitly, and are marked so a 401
// bounces to the admin sign-in rather than the recruiter one.
export function adminConfig(extra = {}) {
  const token = getAdminToken();
  return {
    ...extra,
    _admin: true,
    headers: { ...(extra.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  };
}

export const adminAPI = {
  /**
   * Registration is API-only and gated on ADMIN_TOKEN from the server's
   * environment - there is no screen for it. Included here for completeness and
   * for scripted setup; the panel never calls it.
   */
  register: (adminToken, data) =>
    api.post('/admin/register', data, { headers: { Authorization: `Bearer ${adminToken}` }, _admin: true })
      .then(r => r.data),

  login: (data) => api.post('/admin/login', data, { _admin: true }).then(r => r.data),
  me: () => api.get('/admin/me', adminConfig()).then(r => r.data),
  stats: () => api.get('/admin/stats', adminConfig()).then(r => r.data),
  /** Day-by-day sign-ups; from/to are YYYY-MM-DD (IST days). */
  dailyStats: (from, to) =>
    api.get('/admin/stats/daily', { ...adminConfig(), params: { from, to } }).then(r => r.data),
  /** Deployment health: settings whose failure is otherwise invisible. */
  configCheck: () => api.get('/admin/config-check', adminConfig()).then(r => r.data),
  /** AI providers: usage, estimated balance left, enable/disable, default. */
  aiUsage: () => api.get('/admin/ai', adminConfig()).then(r => r.data),
  updateAi: (change) => api.patch('/admin/ai', change, adminConfig()).then(r => r.data),
  admins: () => api.get('/admin/admins', adminConfig()).then(r => r.data),

  /** Paginated, filtered and sorted server-side - see routes/admin.js. */
  customers: (params = {}) => {
    const query = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    );
    return api.get('/admin/customers', adminConfig({ params: query })).then(r => r.data);
  },

  customer: (email) =>
    api.get(`/admin/customers/${encodeURIComponent(email)}`, adminConfig()).then(r => r.data),

  // ── Licences ──────────────────────────────────────────────────────────
  // Arranged directly with each company: the operator sets the licence dates,
  // renews it a year at a time and sends renewal notices. No payment records
  // are kept here - payment happens outside the app.
  licences: (params = {}) => {
    const query = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v !== '' && v !== null && v !== undefined),
    );
    return api.get('/admin/licences', adminConfig({ params: query })).then(r => r.data);
  },
  /** { startsAt, endsAt, status: 'active'|'suspended', notes, notify }. */
  setLicence: (email, payload) =>
    api.put(`/admin/customers/${encodeURIComponent(email)}/licence`, payload, adminConfig()).then(r => r.data),
  /**
   * Adds 12 months: from the current end date while the licence is still
   * running, otherwise from today. Leaves it active. Body: { notify? }.
   */
  renewLicence: (email, body = {}) =>
    api.post(`/admin/customers/${encodeURIComponent(email)}/licence/renew`, body, adminConfig()).then(r => r.data),
  sendLicenceNotice: (email, payload = {}) =>
    api.post(`/admin/customers/${encodeURIComponent(email)}/licence/notice`, payload, adminConfig()).then(r => r.data),
  setTrialLimit: (email, limit) =>
    api.put(`/admin/customers/${encodeURIComponent(email)}/trial-limit`, { limit }, adminConfig()).then(r => r.data),
  runLicenceSweep: () => api.post('/admin/licences/sweep', {}, adminConfig()).then(r => r.data),

  // ── Support queue ─────────────────────────────────────────────────────
  supportQueries: (params = {}) => {
    const query = Object.fromEntries(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    );
    return api.get('/admin/support/queries', adminConfig({ params: query })).then(r => r.data);
  },
  updateSupportQuery: (id, patch) =>
    api.patch(`/admin/support/queries/${encodeURIComponent(id)}`, patch, adminConfig()).then(r => r.data),
  replyToSupportQuery: (id, body) =>
    api.post(`/admin/support/queries/${encodeURIComponent(id)}/reply`, { body }, adminConfig()).then(r => r.data),

  privacyRequests: () => api.get('/admin/privacy/requests', adminConfig()).then(r => r.data),
  privacyRequest: (id) =>
    api.get(`/admin/privacy/requests/${encodeURIComponent(id)}`, adminConfig()).then(r => r.data),
  updatePrivacyRequest: (id, patch) =>
    api.patch(`/admin/privacy/requests/${encodeURIComponent(id)}`, patch, adminConfig()).then(r => r.data),
  erasePrivacyData: (id) =>
    api.post(`/admin/privacy/requests/${encodeURIComponent(id)}/erase`, {}, adminConfig()).then(r => r.data),
  sendPrivacySummary: (id) =>
    api.post(`/admin/privacy/requests/${encodeURIComponent(id)}/send-summary`, {}, adminConfig()).then(r => r.data),
};

// ── Interviews ──────────────────────────────────────────────────────────
export const interviewAPI = {
  /** Every interview; with { page, pageSize, q } one page of them. */
  list: (params) => api.get('/recruiter/interviews', { params }).then(r => r.data),
  create: (data) => api.post('/recruiter/interviews', data).then(r => r.data),
  get: (id) => api.get(`/recruiter/interviews/${id}`).then(r => r.data),
  updateStatus: (id, patch) => api.patch(`/recruiter/interviews/${id}`, patch).then(r => r.data),
};

// ── Candidate ───────────────────────────────────────────────────────────
export const candidateAPI = {
  getAssessment: (id) => api.get(`/assess/${id}`).then(r => r.data),

  requestOtp: (id, candidateEmail) =>
    api.post(`/assess/${id}/otp/request`, { candidateEmail }).then(r => r.data),

  verifyOtp: (id, candidateEmail, code) =>
    api.post(`/assess/${id}/otp/verify`, { candidateEmail, code }).then(r => r.data),

  /** Persists the returned session token so later calls are authenticated. */
  startSession: async (id, candidateEmail, consent) => {
    const data = await api.post(`/assess/${id}/sessions`, { candidateEmail, consent }).then(r => r.data);
    if (data.token) saveCandidateAuth(id, data.token, data.sessionId);
    return data;
  },

  sendProctorData: (id, sessionId, payload) =>
    api.post(`/assess/${id}/sessions/${sessionId}/proctor`, payload, candidateConfig(id)).then(r => r.data),

  getQuestions: (id, sessionId, topicIndex) =>
    api.get(`/assess/${id}/sessions/${sessionId}/topics/${topicIndex}/questions`, candidateConfig(id)).then(r => r.data),

  runCode: (id, sessionId, topicIndex, payload) =>
    api.post(`/assess/${id}/sessions/${sessionId}/topics/${topicIndex}/run`, payload, candidateConfig(id)).then(r => r.data),

  submitAnswers: (id, sessionId, topicIndex, answers) =>
    api.post(`/assess/${id}/sessions/${sessionId}/topics/${topicIndex}/submit`, { answers }, candidateConfig(id)).then(r => r.data),

  /** Case-study and written answers: [{ text, imageIds? }] in question order. */
  submitOpenAnswers: (id, sessionId, topicIndex, answers) =>
    api.post(`/assess/${id}/sessions/${sessionId}/topics/${topicIndex}/submit`, { answers }, candidateConfig(id)).then(r => r.data),

  /** A photo for a case-study answer, as a data URL. Returns { imageId }. */
  uploadAnswerImage: (id, sessionId, topicIndex, image) =>
    api.post(`/assess/${id}/sessions/${sessionId}/topics/${topicIndex}/images`, { image }, candidateConfig(id)).then(r => r.data),

  submitCodeChallenge: (id, sessionId, topicIndex, submissions) =>
    api.post(`/assess/${id}/sessions/${sessionId}/topics/${topicIndex}/submit`, { submissions }, candidateConfig(id)).then(r => r.data),
};

export default api;
