// Per-page HTML for the public pages, written after `vite build`.
//
// A single-page app serves one index.html to every URL, and src/lib/seo.js
// fixes the title and tags only once JavaScript runs. Google runs it; link
// previews do not. WhatsApp, LinkedIn, Slack, X and email clients read the raw
// HTML, so without this every shared link (/pricing, /signup ...) previews as
// the home page.
//
// For each page below this copies dist/index.html to dist/<page>.html with
// that page's own title, description, canonical, Open Graph and Twitter tags,
// a BreadcrumbList, and the heading a no-JavaScript visitor sees. The app
// bundle is the same file, so React takes over exactly as on any other route.
// vercel.json maps /pricing to /pricing.html and so on.

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ORIGIN = 'https://www.ai4recruit.com';
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

export const PAGES = [
  {
    file: 'pricing.html',
    path: '/pricing',
    crumb: 'Pricing',
    title: 'Pricing - AI4RECRUIT | Free Skill Assessments, Then Growth & Enterprise',
    description: 'AI4RECRUIT plans in INR: start free with three assessments, then Growth and Enterprise for unlimited '
      + 'assessments, more candidates, coding challenges and PDF reports. Billed monthly.',
    h1: 'Pricing',
    lead: 'Start free with three assessments. Growth and Enterprise add unlimited assessments, higher monthly '
      + 'candidate limits, coding challenges and PDF reports. Prices are in INR and billed monthly.',
  },
  {
    file: 'signup.html',
    path: '/signup',
    crumb: 'Create an account',
    title: 'Create a free account - AI4RECRUIT',
    description: 'Start with three free assessments. AI4RECRUIT generates role-specific technical assessments, '
      + 'runs them proctored in the browser and returns a score with the evidence behind it.',
    h1: 'Create your free AI4RECRUIT account',
    lead: 'Three assessments free. Generate a role-specific test from a job description, invite candidates, '
      + 'and get an evidence-backed report for every one of them.',
  },
  {
    file: 'login.html',
    path: '/login',
    crumb: 'Sign in',
    title: 'Sign in - AI4RECRUIT',
    description: 'Sign in to AI4RECRUIT to reach your assessments, candidate pipeline, interviews and offers.',
    h1: 'Sign in to AI4RECRUIT',
    lead: 'Your assessments, candidate pipeline, interviews and offer letters, in one place.',
  },
  {
    file: 'privacy.html',
    path: '/privacy',
    crumb: 'Privacy Notice',
    title: 'Privacy Notice (DPDP Act 2023) - AI4RECRUIT',
    description: 'How AI4RECRUIT collects, uses, shares and protects personal data for competency-based hiring, '
      + 'and the rights you have under India\'s Digital Personal Data Protection Act, 2023.',
    h1: 'Privacy Notice',
    lead: 'What AI4RECRUIT collects for competency-based hiring, why, who it is shared with, how long it is '
      + 'kept, and your rights under the Digital Personal Data Protection Act, 2023.',
  },
];

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Replaces the content="" of one tag, and fails loudly if the tag is gone. */
function setAttr(html, pattern, value, label) {
  if (!pattern.test(html)) throw new Error(`prerender-meta: ${label} not found in index.html`);
  return html.replace(pattern, (_, before, _old, after) => `${before}${esc(value)}${after}`);
}

export function renderPage(base, page) {
  const url = `${ORIGIN}${page.path}`;
  let html = base;
  html = setAttr(html, /(<title>)([^<]*)(<\/title>)/, page.title, 'title');
  html = setAttr(html, /(<meta name="description" content=")([^"]*)(")/, page.description, 'description');
  html = setAttr(html, /(<link rel="canonical" href=")([^"]*)(")/, url, 'canonical');
  html = setAttr(html, /(<meta property="og:title" content=")([^"]*)(")/, page.title, 'og:title');
  html = setAttr(html, /(<meta property="og:description" content=")([^"]*)(")/, page.description, 'og:description');
  html = setAttr(html, /(<meta property="og:url" content=")([^"]*)(")/, url, 'og:url');
  html = setAttr(html, /(<meta name="twitter:title" content=")([^"]*)(")/, page.title, 'twitter:title');
  html = setAttr(html, /(<meta name="twitter:description" content=")([^"]*)(")/, page.description, 'twitter:description');

  // The heading and first paragraph of the no-JavaScript content.
  html = html.replace(/(<div id="prerender"[\s\S]*?<h1[^>]*>)[\s\S]*?(<\/h1>)/, `$1\n          ${esc(page.h1)}\n        $2`);
  html = html.replace(/(<div id="prerender"[\s\S]*?<\/h1>\s*<p[^>]*>)[\s\S]*?(<\/p>)/, `$1\n          ${esc(page.lead)}\n        $2`);

  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'AI4RECRUIT', item: `${ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name: page.crumb, item: url },
    ],
  };
  html = html.replace('</head>', `    <script type="application/ld+json">${JSON.stringify(breadcrumb)}</script>\n  </head>`);
  return html;
}

const base = readFileSync(`${dist}index.html`, 'utf8');
for (const page of PAGES) {
  writeFileSync(`${dist}${page.file}`, renderPage(base, page));
  console.log(`prerender-meta: dist/${page.file}  ${page.title}`);
}
