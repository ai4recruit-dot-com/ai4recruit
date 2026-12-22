import { Link } from 'react-router-dom';
import { Logo } from '../../components/ui/index.jsx';
import { useSeo } from '../../lib/seo.js';

export default function NotFound() {
  // Never indexed: this is also what our own host shows for a client domain's
  // upstream path (www.ai4recruit.com/campus-recruit), which must not compete
  // with the client's address in Google.
  useSeo({ title: 'Page not found', noindex: true });

  return (
    <div className="grid min-h-screen place-items-center bg-paper px-4">
      <div className="w-full max-w-md text-center">
        <Logo size="lg" className="mb-8 justify-center" />
        <p className="font-mono text-sm text-ink-400">404</p>
        <h1 className="mt-2 font-display text-2xl font-semibold text-ink-900">
          This page does not exist
        </h1>
        <p className="mt-3 text-sm text-ink-500 text-pretty">
          The link may be out of date. If a recruiter sent it to you, ask them for a current one.
        </p>
        <div className="mt-7 flex justify-center gap-3">
          <Link to="/" className="btn-primary">Go home</Link>
          <Link to="/recruiter" className="btn-secondary">Open dashboard</Link>
        </div>
      </div>
    </div>
  );
}
