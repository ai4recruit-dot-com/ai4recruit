import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { brandingAPI } from '../../api.js';

/**
 * One line in the offer flow showing the logo that goes on the letter, with a
 * link to change it in Settings. Renders nothing if the lookup fails: it is a
 * hint, not a step in sending an offer.
 *
 * `newTab` opens Settings in a new tab, so a half-filled offer form survives.
 */
export default function OfferLogoNote({ newTab = false, className = '' }) {
  const [branding, setBranding] = useState(null);

  useEffect(() => {
    let live = true;
    brandingAPI.get()
      .then(data => { if (live) setBranding(data); })
      .catch(() => { /* hint only */ });
    return () => { live = false; };
  }, []);

  if (!branding) return null;

  const linkProps = newTab ? { target: '_blank', rel: 'noreferrer' } : {};
  const link = (label) => (
    <Link
      to="/recruiter/settings#branding"
      {...linkProps}
      className="flex-shrink-0 text-xs font-medium text-cobalt-600 hover:underline"
    >
      {label}
    </Link>
  );

  return (
    <div className={`flex items-center gap-3 rounded-lg border border-ink-100 bg-ink-50 px-3 py-2 ${className}`}>
      {branding.logo ? (
        <>
          <img src={branding.logo.dataUrl} alt="Your company logo" className="block h-8 max-w-[8rem] object-contain" />
          <p className="min-w-0 flex-1 text-xs text-ink-500">Your logo is shown on the offer letter, its PDF and the email.</p>
          {link('Change')}
        </>
      ) : (
        <>
          <p className="min-w-0 flex-1 text-xs text-ink-500">Offer letters show your company name. You can add your logo too.</p>
          {link('Add logo')}
        </>
      )}
    </div>
  );
}
