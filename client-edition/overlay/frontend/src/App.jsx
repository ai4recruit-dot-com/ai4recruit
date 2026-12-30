import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import ErrorBoundary from './components/common/ErrorBoundary.jsx';
import PrivateRoute from './components/common/PrivateRoute.jsx';
import { ToastProvider } from './lib/toast.jsx';
import { LoadingScreen } from './components/ui/index.jsx';
import { getBasename } from './lib/basePath.js';

import Home from './pages/public/Home.jsx';
import Login from './pages/auth/Login.jsx';
import ForgotPassword from './pages/auth/ForgotPassword.jsx';
import ResetPassword from './pages/auth/ResetPassword.jsx';
import NotFound from './pages/public/NotFound.jsx';

const Privacy = lazy(() => import('./pages/public/Privacy.jsx'));
const PrivacyRequest = lazy(() => import('./pages/public/PrivacyRequest.jsx'));
const Apply = lazy(() => import('./pages/public/Apply.jsx'));

const CandidateHome = lazy(() => import('./pages/candidate/CandidateHome.jsx'));
const TakeAssessment = lazy(() => import('./pages/candidate/TakeAssessment.jsx'));
const TakeCodeChallenge = lazy(() => import('./pages/candidate/TakeCodeChallenge.jsx'));
const TakeOpenAnswers = lazy(() => import('./pages/candidate/TakeOpenAnswers.jsx'));
const CandidateOffer = lazy(() => import('./pages/candidate/CandidateOffer.jsx'));
const InterviewRoom = lazy(() => import('./pages/shared/InterviewRoom.jsx'));

const RecruiterDashboard = lazy(() => import('./pages/recruiter/RecruiterDashboard.jsx'));
const CreateAssessment = lazy(() => import('./pages/recruiter/CreateAssessment.jsx'));
const AssessmentDetails = lazy(() => import('./pages/recruiter/AssessmentDetails.jsx'));
const Pipeline = lazy(() => import('./pages/recruiter/Pipeline.jsx'));
const Interviews = lazy(() => import('./pages/recruiter/Interviews.jsx'));
const Offers = lazy(() => import('./pages/recruiter/Offers.jsx'));
const Openings = lazy(() => import('./pages/recruiter/Openings.jsx'));
const OpeningDetails = lazy(() => import('./pages/recruiter/OpeningDetails.jsx'));
const Settings = lazy(() => import('./pages/recruiter/Settings.jsx'));
const Licence = lazy(() => import('./pages/recruiter/Licence.jsx'));
const PrivacyRequests = lazy(() => import('./pages/recruiter/PrivacyRequests.jsx'));

const AdminLogin = lazy(() => import('./pages/admin/AdminLogin.jsx'));
const AdminOverview = lazy(() => import('./pages/admin/AdminOverview.jsx'));
const AdminStudents = lazy(() => import('./pages/admin/AdminStudents.jsx'));
const AdminTeam = lazy(() => import('./pages/admin/AdminTeam.jsx'));
const AdminLicence = lazy(() => import('./pages/admin/AdminLicence.jsx'));
const AdminSupport = lazy(() => import('./pages/admin/AdminSupport.jsx'));
const AdminAI = lazy(() => import('./pages/admin/AdminAI.jsx'));
const AdminPrivacy = lazy(() => import('./pages/admin/AdminPrivacy.jsx'));

/** Recruiter pages need a signed-in recruiter. Admin pages check in AdminPanel.jsx. */
const guarded = (element) => <PrivateRoute>{element}</PrivateRoute>;

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <BrowserRouter basename={getBasename()}>
          <Suspense fallback={<LoadingScreen />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/login" element={<Login />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/privacy" element={<Privacy />} />
              <Route path="/privacy/request" element={<PrivacyRequest />} />

              {/* Candidates */}
              <Route path="/apply/:id" element={<Apply />} />
              <Route path="/assess/:id" element={<CandidateHome />} />
              <Route path="/assess/:id/take" element={<TakeAssessment />} />
              <Route path="/assess/:id/code" element={<TakeCodeChallenge />} />
              <Route path="/assess/:id/answer" element={<TakeOpenAnswers />} />
              <Route path="/offer/:id" element={<CandidateOffer />} />
              <Route path="/interview/:roomId" element={<InterviewRoom />} />

              {/* Recruiters */}
              <Route path="/recruiter" element={guarded(<RecruiterDashboard />)} />
              <Route path="/recruiter/new" element={guarded(<CreateAssessment />)} />
              <Route path="/recruiter/assessments/:id" element={guarded(<AssessmentDetails />)} />
              <Route path="/recruiter/assessments/:id/pipeline" element={guarded(<Pipeline />)} />
              <Route path="/recruiter/assessments/:id/edit" element={guarded(<CreateAssessment />)} />
              <Route path="/recruiter/jobs" element={guarded(<Openings />)} />
              <Route path="/recruiter/jobs/:id" element={guarded(<OpeningDetails />)} />
              <Route path="/recruiter/interviews" element={guarded(<Interviews />)} />
              <Route path="/recruiter/offers" element={guarded(<Offers />)} />
              <Route path="/recruiter/licence" element={guarded(<Licence />)} />
              <Route path="/recruiter/privacy" element={guarded(<PrivacyRequests />)} />
              <Route path="/recruiter/settings" element={guarded(<Settings />)} />
              <Route path="/dashboard" element={<Navigate to="/recruiter" replace />} />

              {/* Admins */}
              <Route path="/admin/login" element={<AdminLogin />} />
              <Route path="/admin" element={<AdminOverview />} />
              <Route path="/admin/candidates" element={<AdminStudents />} />
              <Route path="/admin/team" element={<AdminTeam />} />
              <Route path="/admin/licence" element={<AdminLicence />} />
              <Route path="/admin/support" element={<AdminSupport />} />
              <Route path="/admin/ai" element={<AdminAI />} />
              <Route path="/admin/privacy" element={<AdminPrivacy />} />

              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </ErrorBoundary>
  );
}
