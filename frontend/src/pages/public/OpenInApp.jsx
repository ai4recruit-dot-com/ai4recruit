import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { useSeo } from '../../lib/seo.js';
import {
  loadAppLinkConfig, resolveTarget, safeTarget, describeTarget,
  detectPlatform, isMobile, isInAppBrowser, tryOpenApp, storeUrlFor,
  readOpenPreference, saveOpenPreference,
} from '../../lib/appLink.js';
import {
  Logo, Button, Spinner, ArrowRightIcon, CheckIcon, WindowIcon, AlertIcon,
} from '../../components/ui/index.jsx';

/**
 * /open?to=/assess/123 - the fork an emailed link lands on.
 *
 *   Email → this page → app installed ? Flutter app : website
 *
 * It does three things in order, and each one is a deliberate step rather than
 * a fallback bolted on:
 *
 *   1. If deep links are switched off on the server, or this is a desktop
 *      browser, it forwards to the website immediately. Nobody sees this page.
 *   2. If the visitor has previously chosen "always the browser" or "always the
 *      app", that choice is honoured without asking again.
 *   3. Otherwise it asks - visibly, with both buttons on screen - because the
 *      brief was to give people the choice rather than guess for them. The app
 *      attempt still runs behind the chooser, so someone who does nothing lands
 *      in the right place on their own.
 *
 * Whatever happens, the website link is always present. A deep link that fails
 * silently is worse than no deep link: the person is holding an interview
 * invitation and a blank screen.
 */
export default function OpenInApp() {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const target = safeTarget(params.get('to'));
  const destination = describeTarget(target);
  const platform = detectPlatform();

  const [state, setState] = useState('loading');   // loading | choose | trying | failed
  const [config, setConfig] = useState(null);
  const [links, setLinks] = useState(null);
  const [remember, setRemember] = useState(false);
  const attempted = useRef(false);

  useSeo({
    title: 'Opening your link',
    description: `Continue to ${destination.label} in the ${brand.name} app or in your browser.`,
    // A one-shot redirect with a token in its query string has no business in
    // a search index.
    noindex: true,
  });

  /** Leaves the SPA for the real destination, preserving the query string. */
  const goToWebsite = useCallback((persist) => {
    if (persist) saveOpenPreference('web');
    // A client-side navigate keeps this inside the app, which is what we want:
    // the target is one of our own routes.
    navigate(target, { replace: true });
  }, [navigate, target]);

  const openInApp = useCallback(async (persist) => {
    if (!links?.appUrl && !links?.androidIntentUrl) return;
    if (persist) saveOpenPreference('app');

    setState('trying');
    const opened = await tryOpenApp({
      appUrl: links.appUrl,
      androidIntentUrl: links.androidIntentUrl,
    });
    // Nothing claimed the URL, so the app is not installed on this device.
    // Say so, and offer the store and the website side by side.
    if (!opened) setState('failed');
  }, [links]);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const [cfg, resolved] = await Promise.all([loadAppLinkConfig(), resolveTarget(target)]);
      if (cancelled) return;

      setConfig(cfg);
      setLinks(resolved);

      const canTryApp = cfg.enabled && isMobile() && (resolved.appUrl || resolved.androidIntentUrl);

      // Desktop, or the feature is off: there is no decision to make.
      if (!canTryApp) return goToWebsite(false);

      // An in-app browser sandboxes custom schemes, so an attempt there just
      // hangs. Go straight to the site rather than pretending to try.
      if (isInAppBrowser()) return goToWebsite(false);

      const preference = readOpenPreference();
      if (preference === 'web') return goToWebsite(false);

      if (preference === 'app' || cfg.defaultChoice === 'app') {
        setState('choose');
        if (!attempted.current) {
          attempted.current = true;
          // The chooser is already painted, so a failed attempt reveals the
          // buttons rather than a blank screen.
          setTimeout(() => openInApp(false), 60);
        }
        return;
      }

      if (cfg.defaultChoice === 'web') return goToWebsite(false);

      setState('choose');
    })();

    return () => { cancelled = true; };
    // openInApp depends on `links`, which is set inside this effect, so it is
    // intentionally not a dependency - re-running on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, goToWebsite]);

  if (state === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center bg-paper px-4">
        <div className="flex flex-col items-center gap-3">
          <Spinner size="lg" />
          <p className="font-mono text-2xs uppercase tracking-eyebrow text-ink-400">Opening your link</p>
        </div>
      </div>
    );
  }

  const storeUrl = storeUrlFor(config);
  const appName = config?.appName || brand.name;

  return (
    <div className="grid min-h-screen place-items-center bg-paper px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex justify-center">
          <Logo to={null} size="lg" />
        </div>

        <div className="rounded-card border border-ink-100 bg-white p-6 shadow-sm">
          {state === 'failed' ? (
            <>
              <span className="grid h-10 w-10 place-items-center rounded-lg bg-warn-50 text-warn-600">
                <AlertIcon />
              </span>
              <h1 className="mt-4 font-display text-lg font-semibold text-ink-900">
                The app didn't open
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">
                It looks like {appName} isn't installed on this device. Continue in your browser -
                everything works exactly the same there.
              </p>

              <div className="mt-6 space-y-2">
                <Button onClick={() => goToWebsite(false)} className="w-full">
                  Continue in browser <ArrowRightIcon />
                </Button>
                {storeUrl && (
                  <a href={storeUrl} className="btn-secondary w-full" rel="noopener noreferrer">
                    Get the app
                  </a>
                )}
              </div>
            </>
          ) : (
            <>
              <p className="eyebrow">Continue to {destination.label}</p>
              <h1 className="mt-2 font-display text-xl font-semibold tracking-[-0.02em] text-ink-900">
                How would you like to open this?
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-ink-600 text-pretty">
                Both take you to the same place. The app remembers you between sessions; the browser
                needs nothing installed.
              </p>

              <div className="mt-6 space-y-2">
                <Button
                  onClick={() => openInApp(remember)}
                  loading={state === 'trying'}
                  className="w-full"
                >
                  {state === 'trying' ? 'Opening the app' : `Open in the ${appName} app`}
                </Button>

                <button
                  onClick={() => goToWebsite(remember)}
                  className="btn-secondary w-full"
                  type="button"
                >
                  <WindowIcon /> Continue in browser
                </button>
              </div>

              <label className="mt-5 flex cursor-pointer items-start gap-2.5 text-sm text-ink-600">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-ink-300 text-cobalt-600 focus:ring-cobalt-500"
                />
                <span>Remember this choice on this device</span>
              </label>

              {platform === 'desktop' && (
                <p className="mt-4 flex items-start gap-1.5 text-xs text-ink-400">
                  <CheckIcon className="mt-0.5 flex-shrink-0 text-pass-600" />
                  You're on a desktop browser, so the browser is the right choice here.
                </p>
              )}
            </>
          )}
        </div>

        <p className="mt-5 text-center text-xs text-ink-400">
          Sent by {brand.name}. If you weren't expecting this link, you can close this page.
        </p>
      </div>
    </div>
  );
}
