// "Your plan does not include this, and here is what does."
//
// One component, and it names the plans from the API's catalogue rather than
// from words typed here. Three panels used to say "on Growth and Enterprise"
// in their own strings; move a feature between plans and each of them keeps
// pointing people at the wrong one, while the gate that actually refuses has
// already followed the catalogue. Nothing breaks loudly — the customer is
// simply told to buy the wrong thing.
//
// So the only thing a caller passes is the feature id. What it is called, and
// which plans have it, both come from the same place the server decides from.

import { Link } from 'react-router-dom';
import { salesHref } from '../../config/brand.js';
import { useFeatureAvailability, usePlanFeatures } from '../../lib/planFeatures.js';

export default function UpgradeNotice({ feature, children, className = '' }) {
  const { planName } = usePlanFeatures();
  const { label, sentence, planNames, loading } = useFeatureAvailability(feature);

  // Nothing is claimed until the catalogue has arrived. A prompt that names a
  // plan and then changes its mind reads worse than one that waits.
  if (loading) return null;

  return (
    <div className={`alert-info ${className}`}>
      <div>
        <p className="font-medium">
          {planNames.length
            ? `${label} is on ${planNames.length === 1 ? planNames[0] : planNames.join(' and ')}`
            : `${label} is not available on any plan`}
        </p>

        {children && <p className="mt-0.5 text-sm opacity-90">{children}</p>}

        {!children && sentence && (
          <p className="mt-0.5 text-sm opacity-90">
            Your {planName || 'current'} plan does not include it. {sentence}
          </p>
        )}

        {planNames.length > 0 && (
          <a href={salesHref} className="btn-secondary btn-sm mt-3 inline-flex">Contact sales</a>
        )}
      </div>
    </div>
  );
}
