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
 * Runs every step and returns { ok, at, url, details: [{ step, ok, detail, optional }] }.
 * `ok` is true when every required step passed; optional steps are advice.
 */
export async function runConnectionCheck(deployment, { timeoutMs = 10_000, fetchImpl = globalThis.fetch } = {}) {
  const details = [];
  const add = (step, ok, detail, optional = false) => details.push({ step, ok: !!ok, detail, optional });
  const pageUrl = `${deployment.publicUrl}/`;
  const finish = () => ({
    ok: details.filter(d => !d.optional).every(d => d.ok),
    at: new Date().toISOString(),
    url: pageUrl,
    details,
  });

  // 1. The page answers.
  let page;
  try {
    page = await fetchWithTimeout(pageUrl, { timeoutMs, fetchImpl, headers: { Accept: 'text/html' } });
  } catch (err) {
    add('Page responds', false, `${pageUrl} could not be reached: ${networkReason(err, timeoutMs)}. The client's proxy rule is probably not in place yet.`);
    return finish();
  }

  let finalOrigin = deployment.origin;
  try { finalOrigin = new URL(page.url || pageUrl).origin.toLowerCase(); } catch { /* keep */ }
  if (finalOrigin !== deployment.origin) {
    add('Page responds', false, `${pageUrl} redirects to ${page.url}. The client's rule must proxy the path, not redirect it - otherwise the address bar and Google show the other site.`);
    return finish();
  }
  add('Page responds', page.status === 200, page.status === 200
    ? `HTTP 200 from ${page.url || pageUrl}`
    : `HTTP ${page.status} from ${page.url || pageUrl}. Expected 200 - check that the proxy rule covers ${deployment.basePath === '/' ? 'the whole site' : `${deployment.basePath}/`}.`);
  if (page.status !== 200) return finish();

  // 2. It is HTML.
  const type = page.headers.get('content-type') || '';
  const isHtml = /text\/html/i.test(type);
  add('Returns a web page', isHtml, isHtml ? `Content-Type: ${type}` : `Content-Type is "${type || 'missing'}", expected text/html.`);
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
    : 'The page loads but it is not our app (the ai4recruit-app marker is missing). The proxy probably points at the wrong place, or the client\'s own page is answering.');

  // Camera/microphone: advice, not a failure - the page still loads without them.
  const policy = page.headers.get('permissions-policy') || '';
  const blocked = blockedPermissions(policy);
  add('Camera and microphone allowed', blocked.length === 0, blocked.length
    ? `The client's site sends "Permissions-Policy: ${policy}", which blocks the ${blocked.join(' and ')}. Proctored assessments and interviews need camera=(self), microphone=(self) on this path.`
    : (policy ? `Permissions-Policy allows them: ${policy}` : 'No Permissions-Policy header blocks them.'), true);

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
        add('Assets load', false, `${assetUrl} answered HTTP ${asset.status} (${assetType || 'no type'}). Expected a JavaScript file - the frontend build's VITE_ASSET_BASE is probably not set, so assets are requested from the client's root.`);
      } else if (!corsOk) {
        add('Assets load', false, `${assetUrl} loads but has no Access-Control-Allow-Origin header, so the browser on ${deployment.origin} will refuse it. Add the header for /assets/* on the frontend host (frontend/vercel.json).`);
      } else {
        add('Assets load', true, `${assetUrl} (HTTP 200${crossOrigin ? `, CORS ${acao}` : ''})`);
      }
    } catch (err) {
      add('Assets load', false, `${assetUrl} could not be fetched: ${networkReason(err, timeoutMs)}`);
    }
  }

  // 5. The sitemap the client submits to Search Console. Advice only.
  const sitemapUrl = `${deployment.publicUrl}/sitemap.xml`;
  try {
    const sm = await fetchWithTimeout(sitemapUrl, { timeoutMs, fetchImpl, headers: { Accept: 'application/xml' } });
    const body = sm.status === 200 ? await readText(sm, 200_000) : '';
    const good = sm.status === 200 && /<urlset/i.test(body) && body.includes(deployment.publicUrl);
    add('Sitemap', good, good
      ? `${sitemapUrl} lists this client's pages.`
      : `${sitemapUrl} ${sm.status === 200 ? 'does not list this client\'s pages' : `answered HTTP ${sm.status}`}. Add the sitemap rule from the setup snippets.`, true);
  } catch (err) {
    add('Sitemap', false, `${sitemapUrl} could not be fetched: ${networkReason(err, timeoutMs)}`, true);
  }

  // 6. The API accepts calls from this origin only once the deployment is live.
  const isLive = deployment.status === 'live';
  add('API accepts this site', isLive, isLive
    ? `${deployment.origin} is allowed to call the API.`
    : `${deployment.origin} will be allowed to call the API once the status is Live.`, true);

  return finish();
}
