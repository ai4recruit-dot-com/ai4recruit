// Tells recruiters when the site is read-only, or will be soon.

import { useLicence, licenceDay } from '../../lib/licence.js';
import { AlertIcon, ClockIcon } from '../ui/index.jsx';

const STILL_ALLOWED = [
  'Open your assessments, pipelines and candidate reports',
  'Download reports and the AI disclosure PDF',
];
const PAUSED = [
  'Creating or changing an assessment',
  'Inviting candidates',
  'Scheduling interviews and sending offers',
];

function List({ title, items, mark }) {
  return (
    <div>
      <p className="font-mono text-2xs uppercase tracking-eyebrow text-fail-700/70">{title}</p>
      <ul className="mt-2 space-y-1">
        {items.map(item => (
          <li key={item} className="flex gap-2 text-sm text-fail-700/90">
            <span aria-hidden="true">{mark}</span>
            <span className="text-pretty">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function LicenceBanner({ className = '' }) {
  const { readOnly, endingSoon, title, message, endsAt } = useLicence();

  if (readOnly) {
    return (
      <section role="status" className={`rounded-card border border-fail-100 bg-fail-50 p-4 sm:p-5 ${className}`}>
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex-shrink-0 text-fail-600" aria-hidden="true"><AlertIcon /></span>
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-fail-700">{title}</h2>
            <p className="mt-1 text-sm leading-relaxed text-fail-700/90 text-pretty">
              {message} Nothing has been deleted. Ask your administrator to install a new licence key.
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-4 border-t border-fail-100 pt-4 sm:grid-cols-2">
          <List title="Still available" items={STILL_ALLOWED} mark="✓" />
          <List title="Paused until renewed" items={PAUSED} mark="✗" />
        </div>
      </section>
    );
  }

  if (endingSoon) {
    return (
      <section role="status" className={`flex items-start gap-3 rounded-card border border-warn-100 bg-warn-50 p-4 ${className}`}>
        <span className="flex-shrink-0 text-warn-700" aria-hidden="true"><ClockIcon /></span>
        <div>
          <p className="text-sm font-medium text-warn-700">The licence ends on {licenceDay(endsAt)}</p>
          <p className="mt-0.5 text-sm text-warn-700/90 text-pretty">
            Everything works as normal until then. Ask your administrator to renew it, or this site becomes read-only.
          </p>
        </div>
      </section>
    );
  }
  return null;
}

export function ReadOnlyNotice({ action = 'This action', className = '' }) {
  const { readOnly, message } = useLicence();
  if (!readOnly) return null;
  return (
    <div role="status" className={`flex items-start gap-3 rounded-card border border-fail-100 bg-fail-50 p-4 ${className}`}>
      <span className="flex-shrink-0 text-fail-600" aria-hidden="true"><AlertIcon /></span>
      <div>
        <p className="text-sm font-medium text-fail-700">{action} is paused</p>
        <p className="mt-0.5 text-sm text-fail-700/90 text-pretty">{message} Everything already here stays readable.</p>
      </div>
    </div>
  );
}
