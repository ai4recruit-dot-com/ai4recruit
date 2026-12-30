// Same rules as patches-backend.mjs.
const drop = (text) => [text, ''];
const PLAN = "import { usePlanFeatures } from '../../lib/planFeatures.js';\n";
const PUBLIC_LINK = ["from '../../lib/seo.js'", "from '../../lib/basePath.js'"];

export default {
  'frontend/src/api.js': [
    [/import \{ getAdminToken[\s\S]*?\n\}\n\nconst BASE/, `import { clearAdmin } from './lib/admin.js';
import { appPath, routerPath } from './lib/basePath.js';

const BASE`],
    [/  const clientDomain = [^\n]*\n[^\n]*\n\n/, ''],
    ['    const isAdmin = error.config?._admin;\n', ''],
    ['error.config?._clientAdmin', 'error.config?._admin'],
    ['clearClientAdmin()', 'clearAdmin()'],
    [/    if \(status === 401 && isAdmin\) \{[\s\S]*?\n    \}\n\n/, ''],
    [' && !isInterview && !isAdmin)', ' && !isInterview)'],
    ["['/login', '/signup', '/']", "['/login', '/']"],
    ["'This feature is not available on the server this page is talking to. '\n      + 'It usually means the API has not been deployed yet.'",
      "'The server does not have this feature. Update the API to the same version as this website.'"],
    ["  signup: (data) => api.post('/auth/signup', data).then(r => r.data),\n", ''],
    [/export const billingAPI = [\s\S]*?(?=export const supportAPI)/, ''],
    [/export const appLinkAPI = [\s\S]*?(?=export const interviewRoomAPI)/, ''],
    [/export function adminConfig[\s\S]*?(?=export const interviewAPI)/, ''],
  ],
  'frontend/src/lib/auth.js': [
    [/const LEGACY_TOKEN[\s\S]*?(?=export function getToken)/, `function read(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

`],
    [/, LEGACY_(TOKEN|USER)\)/g, ')', 2],
    [/    localStorage\.removeItem\(LEGACY_[^\n]*\n/g, '', 4],
    ['export function initAuth() {}\n\n', ''],
    ["\n      ?? sessionStorage.getItem(`session_${assessmentId}`);", ';'],
    [/    sessionStorage\.removeItem\(`(session|assessment)_[^\n]*\n/g, '', 2],
  ],
  'frontend/src/lib/socket.js': [
    ['import.meta.env.VITE_SOCKET_URL || ', ''],
    ['FALLBACK_URL', 'API_URL', 2],
  ],
  'frontend/src/index.css': [],
  'frontend/src/components/ui/index.jsx': [
    ["import { assetUrl } from '../../lib/assetUrl.js';\n\n", '\n'],
    [/const LOGO_SRC[\s\S]*?\n\nfunction ClientBrand/, 'function CompanyLogo'],
    ["style={{ backgroundColor: brand.primaryColor || '#1F3AE0' }}", 'style={{ backgroundColor: brand.primaryColor }}'],
    [/export function LogoMark\([\s\S]*?\n\}\n/, `export function LogoMark({ className = '' }) {
  return <CompanyLogo variant="mark" className={className} />;
}
`],
    [/  const content = brand\.whiteLabel \? \(\n([\s\S]*?)  \) : \([\s\S]*?\n  \);\n/, (m, a) => `  const content = (\n${a}  );\n`],
    ['<ClientBrand', '<CompanyLogo'],
  ],
  'frontend/src/components/admin/AdminShell.jsx': [
    [/import \{ getAdmin, getAdminToken[^\n]*\n[^\n]*\n/, ''],
    [/LoadingScreen, LogoMark, ListIcon[\s\S]*?WindowIcon,\n/, 'LoadingScreen, LogoMark, LogOutIcon, MenuIcon, XIcon,\n'],
    [/const NAV = [\s\S]*?(?=export default)/, ''],
    [', panel = SUPER_ADMIN }', ', panel }'],
    ['<LogoMark className="h-8 flex-shrink-0" alt="" />', '<LogoMark className="h-8 flex-shrink-0" />'],
  ],
  'frontend/src/components/common/ErrorBoundary.jsx': [["'../../lib/deployment.js'", "'../../lib/basePath.js'"]],
  'frontend/src/components/candidate/PrivacyNotice.jsx': [
    drop("import { brand } from '../../config/brand.js';\n"),
    [/<\/strong> : 'The hiring company'\} decides how\n\s*this assessment is used\. \{brand\.name\} runs it for them\. We collect:/,
      "</strong> : 'The hiring company'} uses\n        this data only for your application. We collect:"],
  ],
  'frontend/src/components/recruiter/AppShell.jsx': [
    ['Logo, Button, ', 'Logo, '],
    [/import TrialBanner[^\n]*\n/, ''],
    [/\/recruiter\/billing/g, '/recruiter/licence', 2],
    ['          <TrialBanner />\n', ''],
  ],
  'frontend/src/components/support/SupportWidget.jsx': [
    ["import { brand, salesHref } from '../../config/brand.js';", "import { brand, storageKeys } from '../../config/brand.js';"],
    [/import \{ SUPPORT_OPEN_EVENT \}[^\n]*\n/, ''],
    ['const STORAGE_KEY = `${brand.storagePrefix}_support_thread`;', 'const STORAGE_KEY = storageKeys.supportThread;'],
    ["brand.whiteLabel ? '' : brand.supportEmail", 'brand.supportEmail'],
    [/const SUPPORT_CATEGORY_FALLBACK = \[[\s\S]*?\];/, "const SUPPORT_CATEGORY_FALLBACK = ['assessment', 'interview', 'application', 'sign-in', 'technical', 'other'];"],
    [/  useEffect\(\(\) => \{\n    const onOpen = [\s\S]*?\n  \}, \[\]\);\n\n/, ''],
    ["categories.includes('licence') ? 'licence' : categories[0]", 'categories[0]'],
    [/\{categories\.includes\('licence'\) \? '[^']*' : ('[^']*')\}/g, (m, text) => `"${text.slice(1, -1)}"`, 2],
    [/\(brand\.whiteLabel \? ('[^']*') : '[^']*'\)/, '$1'],
    [/                  const isPricing = [^\n]*\n\n/, ''],
    [/                        if \(isPricing\) \{[\s\S]*?\n                        \}\n\n/, ''],
    [/className=\{\n\s*isPricing\n\s*\? "[^"]*"\n\s*: ("[^"]*")\n\s*\}/, 'className=$1'],
    ["{isPricing ? 'Talk to sales' : suggestion}", '{suggestion}'],
  ],
  'frontend/src/components/privacy/PrivacyDesk.jsx': [
    ['!data.recruiterAccount', '!data.logins.length'],
    [/      \{data\.recruiterAccount && [^\n]*\n/, "      {data.logins.map(role => <li key={role}>{role === 'admin' ? 'Admin' : 'Recruiter'} login: remove it on the Team page</li>)}\n"],
  ],
  'frontend/src/pages/recruiter/PrivacyRequests.jsx': [
    ["import { useEffect, useState } from 'react';\n", ''],
    ['import PrivacyDesk, { PrivacyStatus }', 'import PrivacyDesk'],
    ["import { errorMessage, recruiterPrivacyAPI }", "import { recruiterPrivacyAPI }"],
    ["import { getDeployment } from '../../lib/deployment.js';\n", ''],
    ['{ Alert, EmptyState, PlusIcon, Skeleton }', '{ PlusIcon }'],
    [/const day = [^\n]*\n\n/, ''],
    [/function OwnRequests\(\) \{[\s\S]*?\n\}\n\n/, ''],
    [/  const onClientDomain = [^\n]*\n/, ''],
    [/description=\{onClientDomain \? ('[^']*') : '[^']*'\}/, (m, text) => `description="${text.slice(1, -1)}"`],
    [/      \{onClientDomain\n        \? (<PrivacyDesk [^\n]*\/>)\n        : <OwnRequests \/>\}\n/, '      $1\n'],
  ],
  'frontend/src/components/ai/AiUsagePanel.jsx': [
    ["import ClientAiKeys from './ClientAiKeys.jsx';\n", ''],
    [/^ +copilot: '[^\n]*\n/gm, '', 2],
    [/\{p\.price\?\.source === 'plan' \? \(\n[^\n]*\n\s*\) : p\.price \? \(/, '{p.price ? ('],
    ['AiUsagePanel({ usage, keys })', 'AiUsagePanel({ usage })'],
    ['{ providers, setProviders, error, saving, change }', '{ providers, error, saving, change }'],
    ['return { providers, setProviders, error, saving, reload, change };', 'return { providers, error, saving, reload, change };'],
    [/\{keys\n\s*\? '[^']*'\n\s*: '([^']*)'\}/, '$1'],
    [/          \{keys && \([\s\S]*?\n          \)\}\n\n/, ''],
    ['{!keys && missing.length > 0 && (', '{missing.length > 0 && ('],
  ],
  'frontend/src/pages/admin/AdminAI.jsx': [
    ["import AdminShell from '../../components/admin/AdminShell.jsx';", "import AdminPanel from '../../components/admin/AdminPanel.jsx';"],
    ["import { adminAPI } from '../../api.js';", "import { adminAPI } from '../../lib/admin.js';"],
    [/(<\/?)AdminShell\b/g, '$1AdminPanel', 2],
  ],
  'frontend/src/pages/admin/AdminSupport.jsx': [
    ["import { Link, useSearchParams } from 'react-router-dom';", "import { useSearchParams } from 'react-router-dom';"],
    ["import AdminShell from '../../components/admin/AdminShell.jsx';", "import AdminPanel from '../../components/admin/AdminPanel.jsx';"],
    ["import { adminAPI, errorMessage } from '../../api.js';", "import { errorMessage } from '../../api.js';\nimport { adminAPI } from '../../lib/admin.js';"],
    [/(<\/?)AdminShell\b/g, '$1AdminPanel', 2],
    [/const LICENCE_CATEGORIES = [^\n]*\n\n/, ''],
    [/  \.\.\.Object\.fromEntries\(LICENCE_CATEGORIES[^\n]*\n/, ''],
    [/  const isLicence = [^\n]*\n\n/, ''],
    [/            \{isLicence && \([\s\S]*?\n            \)\}\n/, ''],
    ["{query.site ? ` · on ${query.site}'s site` : ''}", ''],
    [/          \{query\.fromAccount && \([\s\S]*?\n          \)\}\n\n          \{!query\.fromAccount && \([\s\S]*?\n          \)\}\n\n/, `          {query.fromAccount && <p className="text-xs text-ink-500">Sent by a recruiter: {query.fromAccount}</p>}

`],
    [/placeholder=\{isLicence\n[^\n]*\n\s*: 'Write a reply…'\}/, 'placeholder="Write a reply…"'],
    ['description="Questions left with the help widget"', 'description="Messages left with the Help button on this site"'],
    ['Messages from the help widget arrive here.', 'Messages left with the Help button arrive here.'],
  ],
  'frontend/src/components/recruiter/InvitePanel.jsx': [
    drop(PLAN),
    [/import UpgradeNotice[^\n]*\n/, ''],
    [/  const \{ has, lacks, planName \}[^\n]*\n/, ''],
    [/  const sheetLocked = [^\n]*\n\n/, ''],
    [/      \) : sheetLocked \? \([\s\S]*?<\/UpgradeNotice>\n/, ''],
  ],
  'frontend/src/pages/auth/Login.jsx': [
    ["import { isDeploymentMode } from '../../lib/deployment.js';\n", ''],
    [/footer=\{isDeploymentMode\(\) \? ('[^']*') : \([\s\S]*?\n      \)\}/, (m, text) => `footer={${text}}`],
  ],
  'frontend/src/pages/auth/ResetPassword.jsx': [['Button, Field, Input, Alert', 'Button, Field, Alert']],
  'frontend/src/pages/auth/ForgotPassword.jsx': [
    ['Enter the email you signed up with', 'Enter the email you sign in with'],
    [/              Email delivery isn't configured on this server[\s\S]*?Copy it from there\.\n/,
      "              Email is not set up on this server yet, so no link can be sent. Ask your administrator for a new password.\n"],
  ],
  'frontend/src/pages/public/DeploymentHome.jsx': [
    ["import { getDeployment } from '../../lib/deployment.js';\n", "import { vendor } from '../../config/vendor.js';\nimport { publicLink } from '../../lib/basePath.js';\n"],
    ["import { useSeo, breadcrumbJsonLd } from '../../lib/seo.js';", "import { useSeo } from '../../lib/seo.js';"],
    ["const DEFAULT_ACCENT = '#1F3AE0';\n\n", ''],
    ["m ? m[1] : DEFAULT_ACCENT.slice(1)", "m ? m[1] : '1F3AE0'"],
    [/  const d = getDeployment\(\);\n  const name = brand\.name;\n[^\n]*\n  const accent = [^\n]*\n/, '  const { name, sectionName: section, primaryColor: accent } = brand;\n'],
    ['d?.landing?.headline ||', 'brand.headline ||'],
    ['d?.landing?.intro\n', 'brand.intro\n'],
    ['d?.seo?.title ||', 'brand.seoTitle ||'],
    [/  const description = d\?\.seo\?\.description\n[^\n]*\n/, '  const { description } = brand;\n'],
    [/    if \(!d\) return null;\n[\s\S]*?    return \{\n      '@context'[\s\S]*?\n    \};\n/, `    const home = publicLink('/');
    return {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': \`\${home}#webpage\`,
      url: home,
      name: title,
      description,
      publisher: { '@type': 'Organization', name },
    };
`],
    ['[d, name, section, title, description]', '[name, title, description]'],
    ['href="https://www.ai4recruit.com/"', 'href={vendor.url}'],
    ['<span className="font-medium">AI4RECRUIT</span>', '<span className="font-medium">{vendor.name}</span>'],
  ],
  'frontend/src/pages/public/PrivacyRequest.jsx': [
    ["import { getDeployment } from '../../lib/deployment.js';\n", ''],
    ['{!getDeployment() && (', '{PRIVACY_CONTACT.email && ('],
  ],
  'frontend/src/pages/recruiter/Offers.jsx': [PUBLIC_LINK],
  'frontend/src/pages/recruiter/OpeningDetails.jsx': [
    PUBLIC_LINK, drop(PLAN), ['  const { has } = usePlanFeatures();\n', ''],
    [/      let invited = 0;\n      if \(has\('bulk-invite'\)\) \{\n        const r = ([^\n]*)\n[\s\S]*?\n      \}\n      await openingAPI/,
      (m, call) => `      const { queued } = ${call}\n      await openingAPI`],
    ['?invited=${invited}', '?invited=${queued || 0}'],
  ],
  'frontend/src/pages/recruiter/Pipeline.jsx': [
    drop(PLAN), [/  const \{ has \} = usePlanFeatures\(\);\n/g, '', 2],
    ["  const canEmailReports = has('bulk-report');\n", ''],
    [/              \{canEmailReports && \(\n([\s\S]*?)\n              \)\}\n/, (m, body) => `${body.replace(/^  /gm, '')}\n`],
    [/          \{has\('answer-key'\) && \(\n([\s\S]*?)\n          \)\}\n/, (m, body) => `${body.replace(/^  /gm, '')}\n`],
    ["has('bulk-report') && ", ''],
    ['once the account is reactivated', 'once the licence is renewed'],
  ],
  'frontend/src/pages/recruiter/RecruiterDashboard.jsx': [
    ["import { Link, useSearchParams } from", "import { Link } from"],
    [/  const \[searchParams\][^\n]*\n  const upgraded[^\n]*\n/, ''],
    [/      \{upgraded && \([\s\S]*?\n      \)\}\n/, ''],
    [/            readOnly \? \(\n              <Link to="\/recruiter\/billing"[^\n]*\n            \) : \(\n/, '            readOnly ? null : (\n'],
    ['Every assessment on this account,', 'Every assessment,'],
  ],
  'frontend/src/pages/recruiter/AssessmentDetails.jsx': [['belong to another account', 'be wrong']],
  'frontend/src/pages/recruiter/CreateAssessment.jsx': [
    drop(PLAN), [/import UpgradeNotice[^\n]*\n/, ''],
    [/import \{ salesHref \}[^\n]*\n\nconst LICENCE_CODES[\s\S]*?\n\}\n/, ''],
    [/  const \[upgradeUrl[^\n]*\n/, ''],
    [/  const \{ has, lacks, planName \}[^\n]*\n[^\n]*\n\n/, ''],
    ["    if (lacksWindow) return '';\n", ''],
    [/^ +setUpgradeUrl\((null|licenceFix\(data\))\);\n/gm, '', 4],
    [/= !lacksWindow\n      && \((windowOpensAt !== [^\n]*)\);/, (m, rest) => `= ${rest};`],
    ['if (licenceFix(err.response?.data)) {', "if (err.response?.data?.code === 'LICENCE_INACTIVE') {"],
    ['        setUpgradeUrl(licenceFix(err.response.data));\n', ''],
    [/      if \(has\('bulk-invite'\)\) \{\n([\s\S]*?)      \} else \{\n        for \(const p of people\)[\s\S]*?\n        \}\n      \}\n/, (m, body) => body.replace(/^  /gm, '')],
    [/            \{lacksWindow \? \([\s\S]*?            \) : \(\n              <>\n([\s\S]*?)              <\/>\n            \)\}\n/, (m, body) => body.replace(/^    /gm, '')],
    [/\n                \{upgradeUrl && \([\s\S]*?\n                \)\}/, ''],
    ['This account is read-only (no running licence)', 'This site is read-only (no running licence)'],
  ],
  'frontend/src/pages/recruiter/Settings.jsx': [
    ["import { Link } from 'react-router-dom';\n", ''],
    ["import { authAPI, billingAPI, errorMessage }", "import { authAPI, errorMessage }"],
    ["'../../lib/deployment.js'", "'../../lib/basePath.js'"],
    ["import { useToast } from '../../lib/toast.jsx';\n", "import { useToast } from '../../lib/toast.jsx';\nimport { licenceDay, licenceStatus } from '../../lib/licence.js';\n"],
    ['Input, Textarea, Select, Alert, Badge, Spinner, PasswordInput }', 'Input, Select, Badge, PasswordInput }'],
    [/const LICENCE_LABELS[\s\S]*?(?=export default)/, ''],
    ["    jobTitle: user?.jobTitle || '',\n", ''], ["          jobTitle: fresh.jobTitle || '',\n", ''],
    [/  const \[contact, setContact\][\s\S]*?const \[savingContact[^\n]*\n/, ''],
    [/  const \[plan, setPlan\][^\n]*\n[^\n]*\n\n/, ''],
    [/    billingAPI\.getPlan\(\)[\s\S]*?setPlanLoading\(false\)\);\n\n/, ''],
    [/        setContact\(\{[\s\S]*?\n        \}\);\n/, ''],
    [/  async function saveContact\([\s\S]*?\n  \}\n\n/, ''],
    [/            <div className="grid sm:grid-cols-2 gap-4">\n(              <Field label="Website">[\s\S]*?<\/Field>\n)              <Field label="Your job title">[\s\S]*?<\/Field>\n            <\/div>\n/, (m, field) => field.replace(/^  /gm, '')],
    [/        <Card>\n          <CardHeader\n            title="Contact details"[\s\S]*?<\/Card>\n\n/, ''],
    ['  const licence = plan?.licence || null;\n', '  const licence = licenceStatus(user?.licence);\n'],
    ['Used on offer letters and to keep your account records complete.', 'Used on offer letters. Everyone on the team shares these details.'],
    ['Your email is the account identifier and cannot be changed here.', 'You sign in with this address. An admin can add another login.'],
    [/          <CardHeader\n            title="Licence"[\s\S]*?          <\/div>\n(?=        <\/Card>)/, `          <CardHeader title="Licence" description="The dates this site is licensed for." />
          <div className="mt-5 flex flex-wrap items-center gap-3 rounded-lg border border-ink-100 bg-ink-50 px-4 py-3">
            <Badge tone={licence.readOnly ? 'red' : 'green'}>{licence.readOnly ? 'Read-only' : 'Active'}</Badge>
            <p className="text-sm text-ink-600">
              {licence.endsAt ? \`\${licenceDay(licence.startsAt)} – \${licenceDay(licence.endsAt)}\` : licence.message}
            </p>
          </div>
`],
  ],
};
