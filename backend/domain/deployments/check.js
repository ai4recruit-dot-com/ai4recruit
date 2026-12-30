// "Check connection" for a client domain.
//
// Fetches the client's public address from the server, the way Google and a
// candidate's browser will, and says in plain words which part works and
// which does not. Each step is one line the operator can read back to the
// client's web team.

const UA = 'AI4RECRUIT-ConnectionCheck/1.0 (+https://www.ai4recruit.com)';
const MARKER = /<meta[^>]+name=["']ai4recruit-app["'][^>]*>/i;
const MAX_HTML = 1_000_000;

/** fetch() with a hard timeout. Never throws for an HTTP status, only for a network failure. */
async function fetchWithTimeout(url, { timeoutMs, method = 'GET', headers = {}, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      method,
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': UA, ...headers },
    });
  } finally {
    clearTimeout(timer);
  }
}

function networkReason(err, timeoutMs) {
  if (err?.name === 'AbortError') return `no answer within ${Math.round(timeoutMs / 1000)}s`;
  const code = err?.cause?.code || err?.code;
  if (code === 'ENOTFOUND') return 'the domain does not resolve (DNS)';
  if (code === 'ECONNREFUSED') return 'the connection was refused';
  if (code && /CERT|SSL|TLS/i.test(code)) return `the HTTPS certificate was rejected (${code})`;
  return err?.cause?.message || err?.message || 'network error';
}

async function readText(res, max = MAX_HTML) {
  const body = await res.text();
  return body.length > max ? body.slice(0, max) : body;
}

/**
 * The first built script the page loads. Vite writes
 * <script type="module" crossorigin src="https://.../assets/index-abc.js">.
 */
export function findAssetUrl(html, pageUrl) {
  const tags = String(html || '').match(/<script\b[^>]*>/gi) || [];
  const srcOf = tag => /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1];
  const moduleTag = tags.find(t => /type=["']module["']/i.test(t) && srcOf(t));
  const assetTag = tags.find(t => /\/assets\/[^"']+\.js/i.test(srcOf(t) || ''));
  const src = srcOf(moduleTag || assetTag || '');
  if (!src) return null;
  try {
    return new URL(src, pageUrl).toString();
  } catch {
    return null;
  }
}

/** The camera/microphone part of a Permissions-Policy header, when it blocks them. */
export function blockedPermissions(header) {
  const value = String(header || '');
  const blocked = [];
  for (const feature of ['camera', 'microphone']) {
    const m = new RegExp(`${feature}\\s*=\\s*\\(([^)]*)\\)`, 'i').exec(value);
    if (m && !m[1].trim()) blocked.push(feature);
  }
  return blocked;
}

/**
 * Where the client's site is hosted, read from the response headers, so the
 * panel can open the right setup instructions by itself. Null when nothing
 * says so. Values are the panel's snippet tabs.
 */
export function detectHosting(headers) {
  const get = (name) => String(headers?.get?.(name) || '').toLowerCase();
  const server = get('server');
  if (get('x-vercel-id') || server.includes('vercel')) return 'vercel';
  if (get('x-nf-request-id') || server.includes('netlify')) return 'netlify';
  if (get('x-render-origin-server') || get('rndr-id')) return 'render';
  if (get('x-amz-cf-id')) return 'cloudfront';
  if (server.includes('cloudflare') || get('cf-ray')) return 'cloudflare';
  if (server.includes('akamai') || get('akamai-grn') || get('x-akamai-transformed') || get('x-akamai-request-id')) return 'akamai';
  if (get('x-azure-ref')) return 'azure';
  if (server.includes('microsoft-iis')) return 'iis';
  if (server.includes('nginx') || server.includes('openresty')) return 'nginx';
  if (server.includes('apache')) return 'apache';
  if (get('x-powered-by').includes('express')) return 'node';
  return null;
}

/**
 * Runs every step and returns { ok, at, url, hosting, details: [{ step, ok, detail, optional, fix }] }.
 * A failing step carries `fix`: what to do about it, in order.
 * `ok` is true when every required step passed; optional steps are advice.
 */
export async function runConnectionCheck(deployment, { timeoutMs = 10_000, fetchImpl = globalThis.fetch } = {}) {
  const details = [];
  const add = (step, ok, detail, optional = false, fix = []) => details.push({
    step, ok: !!ok, detail, optional, ...(ok || !fix.length ? {} : { fix }),
  });
  let pageUrl = `${deployment.publicUrl}/`;
  let hosting = null;
  const where = deployment.basePath === '/' ? 'the whole site' : deployment.basePath;
  const RECHECK = 'Deploy the change on the client\'s site, wait for it to finish, then press Check connection again.';
  const addRule = () => [
    `Copy the rule for the client's hosting from "Setup" below and add it to the project that serves ${deployment.origin}.`,
    hosting === 'akamai'
      ? 'Put it below the other rules: on Akamai the last matching rule wins. Then activate the new version on production.'
      : 'Put it above any catch-all rule (such as one that sends every path to index.html). The first matching rule wins.',
    RECHECK,
  ];
  const finish = () => ({
    ok: details.filter(d => !d.optional).every(d => d.ok),
    at: new Date().toISOString(),
    url: pageUrl,
    hosting,
    details,
  });

  // 1. The page answers.
  let page;
  try {
    page = await fetchWithTimeout(pageUrl, { timeoutMs, fetchImpl, headers: { Accept: 'text/html' } });
  } catch (err) {
    add('Page responds', false, `${pageUrl} could not be reached: ${networkReason(err, timeoutMs)}. The client's proxy rule is probably not in place yet.`, false, [
      `Open ${deployment.origin} in a browser. If that does not load either, the domain itself is not set up: check its DNS and hosting.`,
      `Check the address for a typing mistake: ${deployment.publicUrl}.`,
      ...addRule(),
    ]);
    return finish();
  }

  // The address without the closing slash is the one people type, and some
  // rules cover only that one (on Vercel, "/path/:path*" does not match
  // "/path/"). Say exactly that rather than calling the whole rule missing.
  let slashMissing = null;
  if (page.status !== 200 && deployment.basePath !== '/') {
    try {
      const bare = await fetchWithTimeout(deployment.publicUrl, { timeoutMs, fetchImpl, headers: { Accept: 'text/html' } });
      if (bare.status === 200) {
        slashMissing = page.status;
        page = bare;
        pageUrl = deployment.publicUrl;
      }
    } catch { /* the first answer stands */ }
  }
  // Read from the client's own home page: the proxied page carries our host's
  // headers, which would always say Vercel.
  if (deployment.basePath !== '/') {
    try {
      const home = await fetchWithTimeout(`${deployment.origin}/`, { timeoutMs, fetchImpl, method: 'HEAD' });
      hosting = detectHosting(home.headers);
    } catch { /* unknown hosting: the operator picks the tab */ }
  }

  let finalOrigin = deployment.origin;
  try { finalOrigin = new URL(page.url || pageUrl).origin.toLowerCase(); } catch { /* keep */ }
  if (finalOrigin !== deployment.origin) {
    add('Page responds', false, `${pageUrl} redirects to ${page.url}. The client's rule must proxy the path, not redirect it - otherwise the address bar and Google show the other site.`, false, [
      'Find the rule or domain setting that redirects this address, and remove it.',
      'If the site always redirects to another form of its domain (with or without www), edit this client domain and use that form as the public URL.',
      ...addRule(),
    ]);
    return finish();
  }
  add('Page responds', page.status === 200, page.status === 200
    ? `HTTP 200 from ${page.url || pageUrl}`
    : `HTTP ${page.status} from ${page.url || pageUrl}. Expected 200 - check that the proxy rule covers ${deployment.basePath === '/' ? 'the whole site' : `${deployment.basePath}/`}.`, false, addRule());
  if (page.status !== 200) return finish();

  // 2. It is HTML.
  const type = page.headers.get('content-type') || '';
  const isHtml = /text\/html/i.test(type);
  add('Returns a web page', isHtml, isHtml ? `Content-Type: ${type}` : `Content-Type is "${type || 'missing'}", expected text/html.`, false, addRule());
  if (!isHtml) return finish();

  // 3. It is our app, not the client's own 404 page or a holding page.
  let html = '';
  try {
    html = await readText(page);
  } catch (err) {
    add('Is the AI4RECRUIT app', false, `The page body could not be read: ${networkReason(err, timeoutMs)}`);
    return finish();
  }
  const ours = MARKER.test(html);
  add('Is the AI4RECRUIT app', ours, ours
    ? 'Found the ai4recruit-app marker in the page.'
    : 'The page loads but it is not our app (the ai4recruit-app marker is missing). The proxy probably points at the wrong place, or the client\'s own page is answering.', false, [
      `Something on ${deployment.origin} answers ${where} before the proxy rule does, usually a catch-all rule for a single-page app.`,
      ...addRule(),
    ]);
  if (slashMissing) {
    add('Address with a closing slash', false,
      `${deployment.publicUrl} works, but ${deployment.publicUrl}/ answers HTTP ${slashMissing}. Links in the app and the sitemap use the second form.`,
      false, [
        ...(hosting === 'vercel'
          ? [`In vercel.json the rule "${deployment.basePath}/:path*" does not match the closing slash. Replace it with "${deployment.basePath}/(.*)", as in the Vercel tab below.`]
          : [`Extend the rule so it also covers ${deployment.basePath}/.`]),
        RECHECK,
      ]);
  }

  // Camera/microphone: advice, not a failure - the page still loads without them.
  const policy = page.headers.get('permissions-policy') || '';
  const blocked = blockedPermissions(policy);
  add('Camera and microphone allowed', blocked.length === 0, blocked.length
    ? `The client's site sends "Permissions-Policy: ${policy}", which blocks the ${blocked.join(' and ')}. Proctored assessments and interviews need camera=(self), microphone=(self) on this path.`
    : (policy ? `Permissions-Policy allows them: ${policy}` : 'No Permissions-Policy header blocks them.'), true, [
    `On ${where}, send the header Permissions-Policy: camera=(self), microphone=(self), fullscreen=(self). The snippets below include it.`,
    RECHECK,
  ]);

  if (!ours) return finish();

  // 4. The built scripts load. On the client's host they come from our origin,
  //    so they also need the CORS header that a module script requires.
  const assetUrl = findAssetUrl(html, page.url || pageUrl);
  if (!assetUrl) {
    add('Assets load', false, 'No script was found in the page, so the app cannot start.');
  } else {
    try {
      const asset = await fetchWithTimeout(assetUrl, { timeoutMs, fetchImpl, headers: { Origin: deployment.origin } });
      const assetType = asset.headers.get('content-type') || '';
      const isScript = asset.status === 200 && /javascript|ecmascript/i.test(assetType);
      let assetOrigin = deployment.origin;
      try { assetOrigin = new URL(assetUrl).origin.toLowerCase(); } catch { /* keep */ }
      const crossOrigin = assetOrigin !== deployment.origin;
      const acao = asset.headers.get('access-control-allow-origin') || '';
      const corsOk = !crossOrigin || acao === '*' || acao.toLowerCase() === deployment.origin;
      asset.body?.cancel?.().catch?.(() => {});

      if (!isScript) {
        add('Assets load', false, `${assetUrl} answered HTTP ${asset.status} (${assetType || 'no type'}). Expected a JavaScript file - the frontend build's VITE_ASSET_BASE is probably not set, so assets are requested from the client's root.`, false, [
          'This one is on our side, not the client\'s. In our Vercel project set VITE_ASSET_BASE=https://www.ai4recruit.com/ for Production.',
          'Redeploy our frontend, then press Check connection again.',
        ]);
      } else if (!corsOk) {
        add('Assets load', false, `${assetUrl} loads but has no Access-Control-Allow-Origin header, so the browser on ${deployment.origin} will refuse it. Add the header for /assets/* on the frontend host (frontend/vercel.json).`, false, [
          'This one is on our side, not the client\'s. Redeploy our frontend with the /assets/* header in frontend/vercel.json.',
        ]);
      } else {
        add('Assets load', true, `${assetUrl} (HTTP 200${crossOrigin ? `, CORS ${acao}` : ''})`);
      }
    } catch (err) {
      add('Assets load', false, `${assetUrl} could not be fetched: ${networkReason(err, timeoutMs)}`);
    }
  }

  // 5. The sitemap the client submits to Search Console. Advice only.
  const sitemapUrl = `${deployment.publicUrl}/sitemap.xml`;
  const sitemapFix = deployment.status === 'live'
    ? ['Copy the sitemap rule from the setup snippets below and put it above the main rule.', RECHECK]
    : ['The sitemap is only published while the status is Live. Set it live, then check again.'];
  try {
    const sm = await fetchWithTimeout(sitemapUrl, { timeoutMs, fetchImpl, headers: { Accept: 'application/xml' } });
    const body = sm.status === 200 ? await readText(sm, 200_000) : '';
    const good = sm.status === 200 && /<urlset/i.test(body) && body.includes(deployment.publicUrl);
    add('Sitemap', good, good
      ? `${sitemapUrl} lists this client's pages.`
      : `${sitemapUrl} ${sm.status === 200 ? 'does not list this client\'s pages' : `answered HTTP ${sm.status}`}. ${deployment.status === 'live' ? 'Add the sitemap rule from the setup snippets.' : 'It is published once the status is Live.'}`, true, sitemapFix);
  } catch (err) {
    add('Sitemap', false, `${sitemapUrl} could not be fetched: ${networkReason(err, timeoutMs)}`, true, sitemapFix);
  }

  // 6. The API accepts calls from this origin only once the deployment is live.
  const isLive = deployment.status === 'live';
  add('API accepts this site', isLive, isLive
    ? `${deployment.origin} is allowed to call the API.`
    : `${deployment.origin} will be allowed to call the API once the status is Live. Until then visitors do not see the client's site.`, true, [
    'Choose Live under Status at the top of this page.',
    `Open ${deployment.publicUrl} in a new tab. The client's name and logo should appear.`,
  ]);

  return finish();
}
