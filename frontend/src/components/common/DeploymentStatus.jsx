import { useEffect } from 'react';
import {
  deploymentState, exitDeploymentPreview, forcedDeploymentUrl, getDeployment, isDeploymentPreview,
} from '../../lib/deployment.js';

/**
 * Shown instead of the app when this page is on someone else's domain and no
 * live client domain matches the address: a proxy rule pointing at us before
 * the deployment is set up, or after it was paused or removed. Deliberately
 * neutral - it carries no product branding and is never indexed.
 */
export function DeploymentNotConfigured({ reason = 'unconfigured' }) {
  useEffect(() => {
    let robots = document.head.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.setAttribute('name', 'robots');
      document.head.appendChild(robots);
    }
    robots.setAttribute('content', 'noindex, nofollow');
    document.head.querySelector('link[rel="canonical"]')?.remove();
    document.title = reason === 'unreachable' ? 'Temporarily unavailable' : 'This page is not configured';
  }, [reason]);

  const forced = forcedDeploymentUrl();
  const unreachable = reason === 'unreachable';

  return (
    <main className="grid min-h-screen place-items-center bg-paper px-5">
      <div className="w-full max-w-md text-center animate-fade-up">
        <span className="mx-auto mb-6 grid h-12 w-12 place-items-center rounded-full border border-ink-100 bg-white text-ink-400 shadow-xs">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" /><path d="M12 8v4" /><path d="M12 16h.01" />
          </svg>
        </span>
        <h1 className="font-display text-2xl font-semibold text-ink-900">
          {unreachable ? 'This page is temporarily unavailable' : 'This page is not configured'}
        </h1>
        <p className="mt-3 text-sm text-ink-500 text-pretty">
          {unreachable
            ? 'The service behind this page could not be reached. Try again in a minute.'
            : 'There is nothing published at this address yet. If you followed a link from an email, check that it is the latest one, or contact the organisation that sent it.'}
        </p>
        <div className="mt-7 flex justify-center gap-3">
          {unreachable && (
            <button type="button" className="btn-primary" onClick={() => window.location.reload()}>
              Try again
            </button>
          )}
          {forced && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => { exitDeploymentPreview(); window.location.assign(`${window.location.origin}/?deployment=off`); }}
            >
              Exit preview of {forced}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}

/**
 * A small reminder, only while ?deployment= is forcing client-domain mode on
 * one of our own hosts: what is being previewed, whether it is live, and a way out.
 */
export function DeploymentPreviewBar() {
  const forced = forcedDeploymentUrl();
  const d = getDeployment();
  if (!forced || deploymentState() !== 'deployment' || !d) return null;
  const notLive = isDeploymentPreview() && d.status && d.status !== 'live';

  return (
    <div className="pointer-events-none fixed bottom-4 left-4 z-[90] max-w-[calc(100vw-2rem)]">
      <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-ink-200 bg-white/95 py-1.5 pl-4 pr-1.5 text-xs text-ink-600 shadow-lg backdrop-blur">
        <span className="h-2 w-2 flex-shrink-0 rounded-full bg-warn-500" aria-hidden="true" />
        <span className="truncate">
          Previewing <strong className="font-medium text-ink-900">{d.publicUrl}</strong>
          {notLive ? ` (${d.status})` : ''}
        </span>
        <button
          type="button"
          className="flex-shrink-0 rounded-full bg-ink-900 px-3 py-1 font-medium text-white hover:bg-ink-800"
          onClick={() => { exitDeploymentPreview(); window.location.assign(`${window.location.origin}/?deployment=off`); }}
        >
          Exit preview
        </button>
      </div>
    </div>
  );
}
