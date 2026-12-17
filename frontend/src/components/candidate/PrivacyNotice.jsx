// The notice a candidate reads before agreeing (DPDP Act s.5, Rules r.3):
// what is collected, why, who gets it, and how to use their rights. Built
// from this assessment's own shape, so a test without a camera does not
// mention snapshots.

import { Link } from 'react-router-dom';
import { brand } from '../../config/brand.js';
import { PRIVACY_CONTACT, PRIVACY_REQUEST_PATH } from '../../lib/privacy.js';

export default function PrivacyNotice({ companyName, role, cameraOn, aiMarked }) {
  const company = companyName || 'the hiring company';
  const items = [
    ['Your name and email', `to confirm it is you and to give ${company} your result.`],
    [
      'Your answers, code and scores',
      `to assess you for ${role}.${aiMarked ? ' Written answers and code are marked by an AI model.' : ''} A person at ${company} makes any hiring decision.`,
    ],
  ];
  if (cameraOn) {
    items.push([
      'Webcam snapshots and integrity flags',
      'a photo every 20 seconds and whenever something is flagged (another tab, copy or paste, no face or more than one face in view), '
      + 'to show the assessment was taken fairly. Face detection runs only in your browser. Sound levels are checked; audio is never recorded.',
    ]);
  }

  return (
    <div className="rounded-lg border border-ink-100 bg-ink-50/60 p-3.5 text-sm text-ink-700">
      <p className="font-medium text-ink-900">How your data is used</p>
      <p className="mt-1 text-ink-600">
        {companyName ? <strong className="font-medium text-ink-800">{companyName}</strong> : 'The hiring company'} decides how
        this assessment is used. {brand.name} runs it for them. We collect:
      </p>
      <ul className="mt-2 space-y-1.5">
        {items.map(([what, why]) => (
          <li key={what} className="flex gap-2">
            <span className="mt-[7px] h-1.5 w-1.5 flex-shrink-0 rounded-full bg-cobalt-500" aria-hidden="true" />
            <span><strong className="font-medium text-ink-800">{what}</strong>: {why}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-ink-600">
        It is shared with {company} and with our service providers (hosting, file storage, email and AI marking), some of them
        outside India. It is kept until {company} deletes it or our retention period ends.
      </p>
      <p className="mt-2 text-ink-600">
        You can ask for a summary of your data, have it corrected or erased, withdraw this consent, or complain, through
        our <Link to={PRIVACY_REQUEST_PATH} target="_blank" className="font-medium text-cobalt-700 hover:underline">request form</Link> or
        at <a href={`mailto:${PRIVACY_CONTACT.email}`} className="font-medium text-cobalt-700 hover:underline">{PRIVACY_CONTACT.email}</a>.
        Withdrawing ends your attempt. If we do not resolve a complaint, you can take it to the Data Protection Board of India.
        Full details are in our <Link to="/privacy" target="_blank" className="font-medium text-cobalt-700 hover:underline">privacy notice</Link>.
      </p>
    </div>
  );
}
