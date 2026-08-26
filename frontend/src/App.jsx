import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import PrivateRoute from './components/PrivateRoute.jsx';
import { ToastProvider } from './lib/toast.jsx';
import { LoadingScreen } from './components/ui.jsx';

// Eager: the public entry points, so first paint is not gated on a chunk.
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Signup from './pages/Signup.jsx';
import NotFound from './pages/NotFound.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';

// Lazy: everything behind a click. Monaco alone is a large dependency and was
// previously pulled into the initial bundle for every visitor.
const RecruiterDashboard = lazy(() => import('./pages/RecruiterDashboard.jsx'));
const CreateAssessment = lazy(() => import('./pages/CreateAssessment.jsx'));
const AssessmentDetails = lazy(() => import('./pages/AssessmentDetails.jsx'));
const Pipeline = lazy(() => import('./pages/Pipeline.jsx'));
const Interviews = lazy(() => import('./pages/Interviews.jsx'));
const InterviewRoom = lazy(() => import('./pages/InterviewRoom.jsx'));
const Offers = lazy(() => import('./pages/Offers.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Pricing = lazy(() => import('./pages/Pricing.jsx'));
const CandidateHome = lazy(() => import('./pages/CandidateHome.jsx'));
const TakeAssessment = lazy(() => import('./pages/TakeAssessment.jsx'));
const TakeCodeChallenge = lazy(() => import('./pages/TakeCodeChallenge.jsx'));
const CandidateOffer = lazy(() => import('./pages/CandidateOffer.jsx'));

// Admin panel. Its own auth, its own storage keys, its own shell — an operator
// signing in here does not touch a recruiter session in the same browser.
const AdminLogin = lazy(() => import('./pages/admin/AdminLogin.jsx'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard.jsx'));
const AdminCustomers = lazy(() => import('./pages/admin/AdminCustomers.jsx'));
const AdminCustomerDetail = lazy(() => import('./pages/admin/AdminCustomerDetail.jsx'));

function guarded(element) {
  return <PrivateRoute>{element}</PrivateRoute>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <BrowserRouter>
          <Suspense fallback={<LoadingScreen />}>
            <Routes>
              {/* Public. "/" is now a real landing page — it previously
                  redirected to /recruiter, which redirected to /login, so a
                  logged-out visitor could never reach marketing or pricing. */}
              <Route path="/" element={<Landing />} />
              <Route path="/login" element={<Login />} />
              <Route path="/signup" element={<Signup />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/pricing" element={<Pricing />} />

              {/* Recruiter */}
              <Route path="/recruiter" element={guarded(<RecruiterDashboard />)} />
              <Route path="/recruiter/new" element={guarded(<CreateAssessment />)} />
              <Route path="/recruiter/assessments/:id" element={guarded(<AssessmentDetails />)} />
              <Route path="/recruiter/assessments/:id/pipeline" element={guarded(<Pipeline />)} />
              <Route path="/recruiter/interviews" element={guarded(<Interviews />)} />
              <Route path="/recruiter/offers" element={guarded(<Offers />)} />
              <Route path="/recruiter/settings" element={guarded(<Settings />)} />

              {/* Candidate — public by design, reached from an emailed link */}
              <Route path="/assess/:id" element={<CandidateHome />} />
              <Route path="/assess/:id/take" element={<TakeAssessment />} />
              <Route path="/assess/:id/code" element={<TakeCodeChallenge />} />
              <Route path="/offer/:id" element={<CandidateOffer />} />

              {/* Interview room — both participants join by link */}
              <Route path="/interview/:roomId" element={<InterviewRoom />} />

              {/* Admin panel. AdminShell is the guard, so these are declared
                  without a wrapper — an unauthenticated visit renders the
                  session check and redirects to /admin/login. There is no
                  registration route: admins are created through the API with
                  the server's ADMIN_TOKEN. */}
              <Route path="/admin/login" element={<AdminLogin />} />
              <Route path="/admin" element={<AdminDashboard />} />
              <Route path="/admin/customers" element={<AdminCustomers />} />
              <Route path="/admin/customers/:email" element={<AdminCustomerDetail />} />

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
