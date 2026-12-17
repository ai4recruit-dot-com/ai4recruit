import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import ErrorBoundary from './components/common/ErrorBoundary.jsx';
import PrivateRoute from './components/common/PrivateRoute.jsx';
import { ToastProvider } from './lib/toast.jsx';
import { LoadingScreen } from './components/ui/index.jsx';
// Keeps the host page's address bar in step when this app is embedded at
// ai4sees.com/ai4recruit. A no-op outside an iframe.
import EmbedRouteSync from './lib/embed.js';

// Eager: the public entry points, so first paint is not gated on a chunk.
import Landing from './pages/public/Landing.jsx';
import Login from './pages/auth/Login.jsx';
import Signup from './pages/auth/Signup.jsx';
import NotFound from './pages/public/NotFound.jsx';
import ForgotPassword from './pages/auth/ForgotPassword.jsx';
import ResetPassword from './pages/auth/ResetPassword.jsx';
// Public and indexable: a compliance reviewer, a candidate or an app store
// looks for this without an account, so it stays out of the lazy boundary
// that the product screens sit behind.
import Privacy from './pages/public/Privacy.jsx';

// Lazy: everything behind a click. Monaco alone is a large dependency and was
// previously pulled into the initial bundle for every visitor.
const RecruiterDashboard = lazy(() => import('./pages/recruiter/RecruiterDashboard.jsx'));
const CreateAssessment = lazy(() => import('./pages/recruiter/CreateAssessment.jsx'));
const AssessmentDetails = lazy(() => import('./pages/recruiter/AssessmentDetails.jsx'));
const Pipeline = lazy(() => import('./pages/recruiter/Pipeline.jsx'));
const Interviews = lazy(() => import('./pages/recruiter/Interviews.jsx'));
const InterviewRoom = lazy(() => import('./pages/shared/InterviewRoom.jsx'));
const Offers = lazy(() => import('./pages/recruiter/Offers.jsx'));
const Openings = lazy(() => import('./pages/recruiter/Openings.jsx'));
const OpeningDetails = lazy(() => import('./pages/recruiter/OpeningDetails.jsx'));
const Apply = lazy(() => import('./pages/public/Apply.jsx'));
const Settings = lazy(() => import('./pages/recruiter/Settings.jsx'));
const Billing = lazy(() => import('./pages/recruiter/Billing.jsx'));
const Pricing = lazy(() => import('./pages/public/Pricing.jsx'));
// The fork an emailed link lands on: the mobile app when it is installed, the
// website when it is not. Eager would be wrong - most visitors never see it -
// but it is small, so the chunk lands fast.
const OpenInApp = lazy(() => import('./pages/public/OpenInApp.jsx'));
const CandidateHome = lazy(() => import('./pages/candidate/CandidateHome.jsx'));
const TakeAssessment = lazy(() => import('./pages/candidate/TakeAssessment.jsx'));
const TakeCodeChallenge = lazy(() => import('./pages/candidate/TakeCodeChallenge.jsx'));
const TakeOpenAnswers = lazy(() => import('./pages/candidate/TakeOpenAnswers.jsx'));
const CandidateOffer = lazy(() => import('./pages/candidate/CandidateOffer.jsx'));

// Admin panel. Its own auth, its own storage keys, its own shell - an operator
// signing in here does not touch a recruiter session in the same browser.
const AdminLogin = lazy(() => import('./pages/admin/AdminLogin.jsx'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard.jsx'));
const AdminCustomers = lazy(() => import('./pages/admin/AdminCustomers.jsx'));
const AdminCustomerDetail = lazy(() => import('./pages/admin/AdminCustomerDetail.jsx'));
const AdminPayments = lazy(() => import('./pages/admin/AdminPayments.jsx'));
const AdminSupport = lazy(() => import('./pages/admin/AdminSupport.jsx'));
const AdminAI = lazy(() => import('./pages/admin/AdminAI.jsx'));
const AdminPrivacy = lazy(() => import('./pages/admin/AdminPrivacy.jsx'));
const PrivacyRequest = lazy(() => import('./pages/public/PrivacyRequest.jsx'));

function guarded(element) {
  return <PrivateRoute>{element}</PrivateRoute>;
}

// Vite's BASE_URL keeps a trailing slash, which makes react-router reject the
// bare "/ai4recruit" path. Strip it so both /ai4recruit and /ai4recruit/ match.
const basename = import.meta.env.BASE_URL.endsWith('/')
  ? import.meta.env.BASE_URL.slice(0, -1) || '/'
  : import.meta.env.BASE_URL;

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <BrowserRouter basename={basename}>
          <EmbedRouteSync />
          <Suspense fallback={<LoadingScreen />}>
            <Routes>
              {/* Public. "/" is now a real landing page - it previously
                  redirected to /recruiter, which redirected to /login, so a
                  logged-out visitor could never reach marketing or pricing. */}
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/pricing" element={<Pricing />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/privacy/request" element={<PrivacyRequest />} />
              {/* The other spelling people type, and the one an app store
                  listing asks for, lands on the same page rather than a 404. */}
              <Route path="/privacy-policy" element={<Navigate to="/privacy" replace />} />

              {/* Recruiter */}
              <Route path="/recruiter" element={guarded(<RecruiterDashboard />)} />
              <Route path="/recruiter/new" element={guarded(<CreateAssessment />)} />
              <Route path="/recruiter/assessments/:id" element={guarded(<AssessmentDetails />)} />
              <Route path="/recruiter/assessments/:id/pipeline" element={guarded(<Pipeline />)} />
              <Route path="/recruiter/assessments/:id/edit" element={guarded(<CreateAssessment />)} />
              <Route path="/recruiter/jobs" element={guarded(<Openings />)} />
              <Route path="/recruiter/jobs/:id" element={guarded(<OpeningDetails />)} />
              <Route path="/recruiter/interviews" element={guarded(<Interviews />)} />
              <Route path="/recruiter/offers" element={guarded(<Offers />)} />
              <Route path="/recruiter/billing" element={guarded(<Billing />)} />
              <Route path="/recruiter/settings" element={guarded(<Settings />)} />

              {/* Candidate - public by design, reached from an emailed link */}
              <Route path="/assess/:id" element={<CandidateHome />} />
              <Route path="/assess/:id/take" element={<TakeAssessment />} />
              <Route path="/assess/:id/code" element={<TakeCodeChallenge />} />
              <Route path="/assess/:id/answer" element={<TakeOpenAnswers />} />
              <Route path="/offer/:id" element={<CandidateOffer />} />
              {/* The apply link a recruiter pastes on a job post. No account needed. */}
              <Route path="/apply/:id" element={<Apply />} />

              {/* Interview room - both participants join by link */}
              <Route path="/interview/:roomId" element={<InterviewRoom />} />

              {/* The emailed-link fork. Public and unguarded by necessity: it
                  is reached before anyone has signed into anything, and it only
                  ever forwards to a path on this same site. */}
              <Route path="/open" element={<OpenInApp />} />

              {/* Admin panel. AdminShell is the guard, so these are declared
                  without a wrapper - an unauthenticated visit renders the
                  session check and redirects to /admin/login. There is no
                  registration route: admins are created through the API with
                  the server's ADMIN_TOKEN. */}
              <Route path="/admin/login" element={<AdminLogin />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/customers" element={<AdminCustomers />} />
              <Route path="/admin/customers/:email" element={<AdminCustomerDetail />} />
              <Route path="/admin/payments" element={<AdminPayments />} />
              <Route path="/admin/support" element={<AdminSupport />} />
              <Route path="/admin/ai" element={<AdminAI />} />
              <Route path="/admin/privacy" element={<AdminPrivacy />} />

              {/* Legacy paths kept alive so old emailed links do not 404 */}
              <Route path="/dashboard" element={<Navigate to="/recruiter" replace />} />

              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </ErrorBoundary>
  );
}
