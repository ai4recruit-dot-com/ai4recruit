// The setup guide a client's web team gets, as a PDF: how to put the site on
// their own domain, for any web server, CDN or hosting, with their own address
// already in every rule.
//
// The rules themselves come from the panel (frontend/src/lib/deploymentSnippets.js
// writes them), so the PDF and the "Setup" tabs can never say different things.

import { renderDoc } from '../../pdf/docPdf.js';
import { badRequest } from '../../shared/validate.js';

/** Every hosting with rules of its own, in the order of the guide. */
const SYSTEMS = [
  ['nginx', 'Nginx', 'Also OpenResty, Nginx Proxy Manager (Advanced tab) and Plesk (Additional nginx directives).'],
  ['apache', 'Apache', 'Needs access to the server configuration. On shared hosting use a subdomain (section 3).'],
  ['iis', 'Windows Server, IIS', 'Uses the two free Microsoft modules URL Rewrite and Application Request Routing.'],
  ['cloudflare', 'Cloudflare', 'Works in front of any hosting, as long as the domain runs through Cloudflare (orange cloud).'],
  ['akamai', 'Akamai', 'Done in Property Manager by whoever manages the property.'],
  ['cloudfront', 'AWS CloudFront', 'Also in front of S3, an Application Load Balancer or EC2.'],
  ['azure', 'Azure Front Door', 'Also in front of Azure App Service and Static Web Apps.'],
  ['vercel', 'Vercel', ''],
  ['netlify', 'Netlify', ''],
  ['render', 'Render', ''],
  ['node', 'Node.js, Express', 'When the main site is a Node.js server of your own.'],
  ['any', 'Any other system', 'The same rule in words, for a load balancer, firewall or CDN that is not listed above.'],
];
const KEYS = SYSTEMS.map(([key]) => key);
const MAX = 10_000;

/** The rules as the panel sent them. Unknown ones are left out. */
export function readRules(value) {
  const rules = {};
  for (const key of KEYS) {
    const text = value?.[key];
    if (typeof text !== 'string' || !text.trim() || text.length > MAX) throw badRequest(`The setup text for "${key}" is missing.`);
    rules[key] = text;
  }
  return rules;
}

const hostOf = (origin) => new URL(origin).host;

/**
 * The guide as blocks for the PDF renderer.
 *
 * @param {object} d the client domain
 * @param {{ rules: object, upstream: string, apiOrigin: string }} setup
 */
export function guideBlocks(d, { rules, upstream, apiOrigin }) {
  const root = d.basePath === '/';
  const host = hostOf(d.origin);
  const up = hostOf(upstream);
  const api = hostOf(apiOrigin);
  const path = root ? '' : d.basePath;
  const place = root ? 'the whole site' : `${d.basePath} and everything under it`;
  const domain = host.replace(/^www\./, '');
  const known = SYSTEMS.find(([key]) => key === d.lastCheck?.hosting);
  const policy = 'camera=(self), microphone=(self), fullscreen=(self)';

  return [
    { type: 'h1', text: '1. In short' },
    { type: 'p', text: `The recruitment site of ${d.clientName} opens at ${d.publicUrl}, on your own domain and with your name and logo. AI4RECRUIT runs it. You install nothing: you add one forwarding rule where your website is served, or one DNS record.` },
    { type: 'table', labelWidth: 130, rows: [
      ['Address for candidates', d.publicUrl],
      ['What to forward', place],
      ['Forward it to', `${upstream} (HTTPS, port 443), with the same path`],
      ['Recruiters', `${d.publicUrl}/login`],
      ['Admins', `${d.publicUrl}/admin`],
      ['Sitemap for Google', `${d.publicUrl}/sitemap.xml`],
    ] },
    { type: 'callout', tone: 'warn', label: 'Three things to avoid', text: 'No iframe: browsers then block the camera and the sign-in. No redirect: the address bar and Google would show another site. No change of the path: the site then opens blank or shows your own "not found" page.' },

    { type: 'h1', text: '2. Choose your way' },
    { type: 'p', text: 'There are two ways, and both end with the same site. Look for what your website runs on.' },
    { type: 'table', labelWidth: 220, rows: [
      ['Nginx, Apache, IIS, Cloudflare, Akamai, CloudFront, Azure, Vercel, Netlify, Render, Node.js', `A path of your site, as in ${root ? `${d.publicUrl}/careers` : d.publicUrl}. Section 4`],
      ['Another CDN, load balancer or firewall that can forward a path', 'A path of your site, with the rule in words. Section 4, "Any other system"'],
      ['Wix, Squarespace, Shopify, Webflow, GoDaddy, or shared hosting with cPanel', `A subdomain, such as careers.${domain}. Section 3`],
      ['You do not know, or nobody can change the server', `A subdomain, such as careers.${domain}. Section 3`],
    ] },
    ...(known ? [{ type: 'callout', tone: 'note', label: 'Your hosting', text: `${d.origin} answers like ${known[1]}. Start with "${known[1]}" in section 4.` }] : []),
    { type: 'p', text: 'Several layers in front of each other, for example Akamai in front of Nginx? Add the rule in the outermost one, the one that visitors reach first.' },

    { type: 'h1', text: '3. A subdomain: one DNS record' },
    { type: 'p', text: `This works with every hosting and does not touch your main website. The recruitment site then opens at an address such as https://careers.${domain}.` },
    { type: 'steps', items: [
      `Tell AI4RECRUIT the name you want, for example careers.${domain}.`,
      'You get a CNAME value for exactly that name.',
      `Where the DNS of ${domain} is managed, add a record: type CNAME, name careers, value as you received it, TTL as suggested.`,
      'On Cloudflare, set this record to "DNS only" (grey cloud). Remove any other record with the same name.',
      'If your domain has CAA records, add one more: 0 issue "letsencrypt.org". Without it no certificate can be made.',
      'Tell AI4RECRUIT that it is done. DNS usually takes minutes, and at most a day. The HTTPS certificate is made and renewed by itself.',
    ] },
    { type: 'p', text: 'That is all: sections 4 and 5 are not needed for a subdomain. Go on with section 6.' },

    { type: 'h1', text: '4. A path of your site: the rule for your system' },
    { type: 'p', text: `Take the one part that fits your system. Your address is already filled in. If the site has a rule that answers every path, as single-page apps do, the new rule has to be stronger: before it on most systems, below it on Akamai.` },
    ...SYSTEMS.flatMap(([key, title, note]) => [
      { type: 'h2', text: title, keep: true },
      ...(note ? [{ type: 'p', text: note }] : []),
      { type: 'code', text: rules[key].trimEnd(), fit: true },
    ]),

    { type: 'h1', text: '5. Settings that can get in the way' },
    { type: 'table', labelWidth: 130, rows: [
      ['Camera, microphone', `Assessments and interviews need them. The header Permissions-Policy: ${policy} has to arrive on this path. A site-wide camera=() blocks them.`],
      ['Caching', 'Switch it off for this path. A cached page keeps showing an old version of the site.'],
      ['Firewall, bot rules', 'Allow POST bodies up to 2 MB (answers with photos). Do not show a challenge or captcha page on this path.'],
      ['Sign-in in front', 'No basic auth, VPN or staff login on this path. Candidates come from outside.'],
      ['Security policy', 'Only if your site sends a Content-Security-Policy on this path. It then has to allow the sources below.'],
    ] },
    { type: 'code', label: 'Content-Security-Policy, only if you use one', fit: true, text: [
      `script-src    ${upstream} 'unsafe-inline' https://cdn.jsdelivr.net`,
      `style-src     ${upstream} 'unsafe-inline' https://fonts.googleapis.com`,
      `connect-src   ${upstream} ${apiOrigin} wss://${api} https://cdn.jsdelivr.net`,
      'img-src       https: data: blob:',
      'font-src      https://fonts.gstatic.com',
      `worker-src    blob: ${upstream}`,
      'media-src     blob: mediastream:',
    ].join('\n') },
    { type: 'p', text: `If computers in your offices can only open listed addresses, allow ${up} and ${api} for the people who recruit. Candidates on other networks need nothing.` },

    { type: 'h1', text: '6. Test it' },
    { type: 'p', text: 'Run these in a terminal. On Windows PowerShell write curl.exe instead of curl.' },
    { type: 'code', fit: true, text: [
      '# 1. The page answers: HTTP 200 and text/html. A 301 or 302 to another address is wrong.',
      `curl -I ${d.publicUrl}/`,
      '',
      '# 2. It is the recruitment site and not your own page: one line with "ai4recruit-app".',
      `curl -s ${d.publicUrl}/ | grep ai4recruit-app`,
      '',
      '# 3. Pages below it open as well: HTTP 200.',
      `curl -I ${d.publicUrl}/login`,
      '',
      '# 4. The camera is allowed: permissions-policy with camera=(self), or no such line at all.',
      `curl -sI ${d.publicUrl}/ | grep -i permissions-policy`,
      '',
      '# 5. The sitemap, once AI4RECRUIT has set the site live: a list of addresses.',
      `curl -s ${d.publicUrl}/sitemap.xml`,
    ].join('\n') },
    { type: 'p', text: `Then open ${d.publicUrl} in a browser. Before the site is set live it says "This page is not configured". That is right, and it already proves that your rule works.` },

    { type: 'h1', text: '7. Go live' },
    { type: 'steps', items: [
      `${d.clientName}: add the rule (or the DNS record), first on a staging system if you have one.`,
      `${d.clientName}: run the tests of section 6 and tell AI4RECRUIT.`,
      'AI4RECRUIT: runs its own connection check and sets the site live. Your name, logo and colour appear.',
      'AI4RECRUIT: sends the admin and recruiter logins to the person you name.',
      `${d.clientName}: put a link such as "Careers" to ${d.publicUrl} in the menu of your website.`,
      `${d.clientName}: if you use Google Search Console, submit ${d.publicUrl}/sitemap.xml there${root ? '' : `, and add this line to ${d.origin}/robots.txt:  Sitemap: ${d.publicUrl}/sitemap.xml`}`,
      'Both: go through one test invitation together, camera included.',
    ] },

    { type: 'h1', text: '8. When something does not work' },
    { type: 'table', labelWidth: 170, rows: [
      ['Your own "not found" page appears', `The rule does not reach ${path || '/'}. Another rule answers first, or the change is not deployed yet.`],
      ['Your home page appears instead', 'A catch-all rule for a single-page app wins. Give the new rule priority over it.'],
      ['The address bar changes', 'The rule redirects. Choose rewrite, proxy or origin, never redirect.'],
      ['The page is blank', `The path is being cut off. ${d.publicUrl}/login has to be fetched from ${upstream}${path}/login.`],
      ['502, 525 or an SSL error', `Host header and SNI both have to be ${up}, on HTTPS port 443.`],
      ['404 "DEPLOYMENT_NOT_FOUND"', `The Host header is still ${host}. Set it to ${up}.`],
      ['Only the bare address fails', root ? 'The rule has to match / too.' : `The rule has to match ${d.basePath} without a slash and ${d.basePath}/ with everything under it.`],
      ['The camera is blocked', 'Your site sends its own Permissions-Policy on this path. See section 5.'],
      ['"This page is not configured"', 'Your rule works. AI4RECRUIT has not set the site live yet, or the address differs, for example with and without www.'],
      ['It worked and now shows old pages', 'Caching is on for this path. Switch it off and clear the cache once.'],
    ] },
    { type: 'callout', tone: 'good', label: 'To undo it', text: 'Remove the rule or the DNS record. Nothing else on your website was changed.' },
  ];
}

/** @returns {Promise<Buffer>} the guide for one client domain */
export function setupGuidePdf(d, { rules, upstream, apiOrigin }) {
  return renderDoc({
    title: `Setup guide for ${hostOf(d.origin)}${d.basePath === '/' ? '' : d.basePath}`,
    subtitle: 'How to put the recruitment site on your own domain, with any web server, CDN or hosting',
    audience: `For the web team of ${d.clientName}`,
    blocks: guideBlocks(d, { rules, upstream, apiOrigin: apiOrigin || upstream }),
  });
}
