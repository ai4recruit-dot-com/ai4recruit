import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import ErrorBoundary from './components/common/ErrorBoundary.jsx';
import PrivateRoute from './components/common/PrivateRoute.jsx';
import { ToastProvider } from './lib/toast.jsx';
import { LoadingScreen } from './components/ui/index.jsx';
// Keeps the host page's address bar in step when this app is embedded in an
// allowed host page. A no-op outside an iframe.
import EmbedRouteSync from './lib/embed.js';
import { getBasename, isDeploymentMode } from './lib/deployment.js';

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
const PrivacyRequests = lazy(() => import('./pages/recruiter/PrivacyRequests.jsx'));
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
const AdminLicences = lazy(() => import('./pages/admin/AdminLicences.jsx'));
const AdminDeployments = lazy(() => import('./pages/admin/AdminDeployments.jsx'));
const AdminSupport = lazy(() => import('./pages/admin/AdminSupport.jsx'));
const AdminAI = lazy(() => import('./pages/admin/AdminAI.jsx'));
const AdminPrivacy = lazy(() => import('./pages/admin/AdminPrivacy.jsx'));
// The same addresses on a client's own domain: that client's admin panel.
const ClientAdminLogin = lazy(() => import('./pages/clientAdmin/ClientAdminLogin.jsx'));
const ClientAdminOverview = lazy(() => import('./pages/clientAdmin/ClientAdminOverview.jsx'));
const ClientAdminStudents = lazy(() => import('./pages/clientAdmin/ClientAdminStudents.jsx'));
const clientAdminList = (name) => lazy(() => import('./pages/clientAdmin/ClientAdminLists.jsx').then(m => ({ default: m[name] })));
const ClientAdminAssessments = clientAdminList('ClientAdminAssessments');
const ClientAdminSupport = clientAdminList('ClientAdminSupport');
const ClientAdminLicence = clientAdminList('ClientAdminLicence');
const ClientAdminPrivacy = clientAdminList('ClientAdminPrivacy');
const ClientAdminAI = lazy(() => import('./pages/clientAdmin/ClientAdminAI.jsx'));
const PrivacyRequest = lazy(() => import('./pages/public/PrivacyRequest.jsx'));
// A client domain's own home page (www.example.com/ta). Lazy: our own
// visitors never load it.
const DeploymentHome = lazy(() => import('./pages/public/DeploymentHome.jsx'));

function guarded(element) {
  return <PrivateRoute>{element}</PrivateRoute>;
}

export default function App() {
  // The basename comes from the client domain this page is served on
  // ("/ta" on www.example.com/ta), or "/" on our own
  // site. It is not Vite's BASE_URL any more: that is where assets load from,
  // which on a client domain is our absolute origin, not a path.
  const basename = getBasename();
  const onClientDomain = isDeploymentMode();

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
              {/* On a client domain "/" is that client's careers page, never
                  our marketing page. See lib/deployment.js. */}
              <Route path="/" element={onClientDomain ? <DeploymentHome /> : <Landing />} />
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              {/* Sold directly, so there is no plans page. Old links land home. */}
              <Route path="/pricing" element={<Navigate to="/" replace />} />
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
              <Route path="/recruiter/privacy" element={guarded(<PrivacyRequests />)} />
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
              {/* On a client domain /admin is that client's own panel: their
                  candidates, licence, AI key and requests, and nothing about any
                  other company. The
                  super admin's panel exists only on our own site. */}
              {onClientDomain ? (
                <>
                  <Route path="/admin/login" element={<ClientAdminLogin />} />
                  <Route path="/admin" element={<ClientAdminOverview />} />
                  <Route path="/admin/candidates" element={<ClientAdminStudents />} />
                  {/* The page's address before it was renamed. */}
                  <Route path="/admin/students" element={<Navigate to="/admin/candidates" replace />} />
                  <Route path="/admin/assessments" element={<ClientAdminAssessments />} />
                  <Route path="/admin/licence" element={<ClientAdminLicence />} />
                  <Route path="/admin/support" element={<ClientAdminSupport />} />
                  <Route path="/admin/ai" element={<ClientAdminAI />} />
                  <Route path="/admin/privacy" element={<ClientAdminPrivacy />} />
                </>
              ) : (
                <>
              <Route path="/admin/login" element={<AdminLogin />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/customers" element={<AdminCustomers />} />
              <Route path="/admin/customers/:email" element={<AdminCustomerDetail />} />
              <Route path="/admin/licences" element={<AdminLicences />} />
              {/* The old payments page is gone; its link lands on Licences. */}
              <Route path="/admin/payments" element={<Navigate to="/admin/licences" replace />} />
              <Route path="/admin/deployments" element={<AdminDeployments />} />
              <Route path="/admin/support" element={<AdminSupport />} />
              <Route path="/admin/ai" element={<AdminAI />} />
              <Route path="/admin/privacy" element={<AdminPrivacy />} />
                </>
              )}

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
