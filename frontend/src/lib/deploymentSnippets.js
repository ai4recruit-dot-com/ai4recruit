// Setup text for a client's web team: the proxy rule that puts AI4RECRUIT at
// https://www.example.com/campus-recruit, for the edges clients actually run.
//
// Pure functions of the deployment and our two origins, so every snippet is
// generated with that client's own path and can be checked without a browser.
//
// The model is always the same: every request under the client's path goes,
// path unchanged, to our frontend origin. The sitemap is the one exception and
// goes straight to the API, which knows the client's pages.

export const PERMISSIONS_POLICY = 'camera=(self), microphone=(self), fullscreen=(self)';

function hostOf(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return String(origin || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  }
}

/** The values every snippet is written from. */
export function snippetContext(deployment, setup = {}) {
  const basePath = deployment.basePath || '/';
  const root = basePath === '/';
  const upstream = String(setup.upstream || 'https://www.ai4recruit.com').replace(/\/$/, '');
  const api = String(setup.apiOrigin || upstream).replace(/\/$/, '');
  return {
    client: deployment.clientName || deployment.brand?.name || 'the client',
    publicUrl: deployment.publicUrl,
    host: hostOf(deployment.origin || deployment.publicUrl),
    basePath,
    root,
    slug: deployment.slug,
    upstream,
    upstreamHost: hostOf(upstream),
    api,
    apiHost: hostOf(api),
    sitemapPath: root ? '/sitemap.xml' : `${basePath}/sitemap.xml`,
    sitemapSource: `${api}/api/public/deployment/${deployment.slug}/sitemap.xml`,
    sitemapUrl: `${deployment.publicUrl}/sitemap.xml`,
  };
}

export function nginxSnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  const location = c.root ? '/' : `${c.basePath}/`;
  return [
    `# AI4RECRUIT for ${c.client} - ${c.publicUrl}`,
    `# In the server {} block for ${c.host}. The map goes in the http {} block, once.`,
    '',
    'map $http_upgrade $connection_upgrade {',
    '    default upgrade;',
    "    ''      close;",
    '}',
    '',
    '# The sitemap you submit to Google Search Console',
    `location = ${c.sitemapPath} {`,
    `    proxy_pass            ${c.sitemapSource};`,
    `    proxy_set_header      Host ${c.apiHost};`,
    '    proxy_ssl_server_name on;',
    '}',
    '',
    `# Everything else under ${c.root ? 'the site' : c.basePath}, proxied with the path kept.`,
    ...(c.root ? [] : [`# nginx answers ${c.basePath} (no slash) with a 301 to ${c.basePath}/ by itself.`]),
    `location ${location} {`,
    `    proxy_pass            ${c.upstream};   # no path after the host: ${c.root ? 'the path' : c.basePath} is passed on as is`,
    `    proxy_set_header      Host ${c.upstreamHost};`,
    '    proxy_set_header      X-Forwarded-Host $host;',
    '    proxy_set_header      X-Forwarded-Proto $scheme;',
    '    proxy_set_header      X-Real-IP $remote_addr;',
    '    proxy_ssl_server_name on;',
    '',
    '    # WebSockets (live interviews)',
    '    proxy_http_version    1.1;',
    '    proxy_set_header      Upgrade $http_upgrade;',
    '    proxy_set_header      Connection $connection_upgrade;',
    '    proxy_read_timeout    300s;',
    '',
    '    # Camera and microphone for proctored assessments and interviews.',
    '    # A site-wide "camera=()" must not reach this path.',
    '    proxy_hide_header     Permissions-Policy;',
    `    add_header            Permissions-Policy "${PERMISSIONS_POLICY}" always;`,
    '}',
    '',
  ].join('\n');
}

export function cloudflareSnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  const route = c.root ? `${c.host}/*` : `${c.host}${c.basePath}*`;
  return [
    `// AI4RECRUIT for ${c.client} - ${c.publicUrl}`,
    '// Cloudflare dashboard > Workers & Pages > Create > Worker: paste this, Deploy.',
    `// Then the Worker > Settings > Domains & Routes > Add route: ${route}`,
    '',
    `const BASE_PATH = '${c.basePath}';`,
    `const UPSTREAM = '${c.upstream}';`,
    `const SITEMAP_PATH = '${c.sitemapPath}';`,
    `const SITEMAP_SOURCE = '${c.sitemapSource}';`,
    `const PERMISSIONS_POLICY = '${PERMISSIONS_POLICY}';`,
    '',
    'export default {',
    '  async fetch(request) {',
    '    const url = new URL(request.url);',
    '    const path = url.pathname;',
    "    const inside = BASE_PATH === '/' || path === BASE_PATH || path.startsWith(BASE_PATH + '/');",
    '    // The route pattern also matches longer names that start the same; leave those alone.',
    '    if (!inside) return fetch(request);',
    '',
    '    if (path === SITEMAP_PATH) return fetch(SITEMAP_SOURCE);',
    '',
    '    // Same path and query on our origin. Method, headers and body are kept,',
    '    // and WebSocket upgrades (live interviews) pass through.',
    '    const upstream = new URL(path + url.search, UPSTREAM);',
    "    const proxied = new Request(upstream.toString(), request);",
    "    proxied.headers.set('X-Forwarded-Host', url.host);",
    "    proxied.headers.set('X-Forwarded-Proto', 'https');",
    '',
    '    const response = await fetch(proxied);',
    '    if (response.status === 101) return response;',
    '',
    '    const out = new Response(response.body, response);',
    "    out.headers.set('Permissions-Policy', PERMISSIONS_POLICY);",
    '    return out;',
    '  },',
    '};',
    '',
  ].join('\n');
}

export function vercelSnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  const rewrites = c.root
    ? [
      { source: '/sitemap.xml', destination: c.sitemapSource },
      { source: '/(.*)', destination: `${c.upstream}/$1` },
    ]
    : [
      { source: c.sitemapPath, destination: c.sitemapSource },
      { source: c.basePath, destination: `${c.upstream}${c.basePath}` },
      // "(.*)" and not ":path*": the latter misses the address with a closing slash.
      { source: `${c.basePath}/(.*)`, destination: `${c.upstream}${c.basePath}/$1` },
    ];
  const config = {
    rewrites,
    headers: [
      {
        source: c.root ? '/(.*)' : `${c.basePath}/(.*)`,
        headers: [{ key: 'Permissions-Policy', value: PERMISSIONS_POLICY }],
      },
    ],
  };
  return [
    `// AI4RECRUIT for ${c.client} - ${c.publicUrl}`,
    `// Merge into ${c.host}'s vercel.json, above any catch-all rewrite, commit and push.`,
    '// On Next.js the same entries go in next.config.js rewrites() and headers(), with',
    '// :path* in place of (.*) and $1. Vercel does not proxy WebSockets, which is',
    '// fine: the live interview connects to our API host directly.',
    JSON.stringify(config, null, 2),
    '',
  ].join('\n');
}

export function cloudfrontSnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  const pattern = c.root ? 'Default (*)' : `${c.basePath}/*`;
  return [
    `AWS CloudFront - the distribution serving ${c.host}`,
    `AI4RECRUIT for ${c.client} at ${c.publicUrl}`,
    '',
    '1. Origins > Create origin',
    `     Origin domain:  ${c.upstreamHost}`,
    '     Protocol:       HTTPS only, port 443, minimum TLSv1.2',
    `     Origin path:    (leave empty - ${c.root ? 'the path' : c.basePath} must reach us unchanged)`,
    '     Name:           ai4recruit',
    '',
    '2. Origins > Create origin (for the sitemap)',
    `     Origin domain:  ${c.apiHost}`,
    '     Protocol:       HTTPS only',
    '     Name:           ai4recruit-api',
    '',
    `3. Behaviors > Create behavior - path pattern ${c.sitemapPath}`,
    '     Origin:                    ai4recruit-api',
    '     Cache policy:              CachingOptimized',
    '     Function (viewer request): a CloudFront Function with',
    '         function handler(event) {',
    `           event.request.uri = '/api/public/deployment/${c.slug}/sitemap.xml';`,
    '           return event.request;',
    '         }',
    '',
    `4. Behaviors > ${c.root ? 'Edit the Default (*) behavior' : `Create behavior - path pattern ${pattern}`}`,
    '     Origin:                    ai4recruit',
    '     Viewer protocol policy:    Redirect HTTP to HTTPS',
    '     Allowed HTTP methods:      GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE',
    '     Cache policy:              CachingDisabled (pages and API calls must never be cached here)',
    '     Origin request policy:     AllViewerExceptHostHeader (query strings, cookies, Authorization)',
    `     Response headers policy:   custom, with Permissions-Policy: ${PERMISSIONS_POLICY}`,
    ...(c.root ? [] : [
      '',
      `5. Repeat step 4 for the path pattern ${c.basePath} (no slash), so the bare address works too.`,
    ]),
    '',
    `${c.root ? '5' : '6'}. Order the behaviors: the sitemap first, then ${pattern}, all above Default (*).`,
    '   WebSockets pass through CloudFront without extra settings.',
    '',
  ].join('\n');
}

export function netlifySnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  const path = c.root ? '' : c.basePath;
  return [
    `# AI4RECRUIT for ${c.client} - ${c.publicUrl}`,
    `# In netlify.toml of the project serving ${c.host}, above any "/*" redirect.`,
    '# status = 200 makes it a proxy: the address bar keeps the client\'s address.',
    '',
    '[[redirects]]',
    `  from = "${c.sitemapPath}"`,
    `  to = "${c.sitemapSource}"`,
    '  status = 200',
    '  force = true',
    '',
    '[[redirects]]',
    `  from = "${path}/*"`,
    `  to = "${c.upstream}${path}/:splat"`,
    '  status = 200',
    '  force = true',
    '',
    '[[headers]]',
    `  for = "${path}/*"`,
    '  [headers.values]',
    `    Permissions-Policy = "${PERMISSIONS_POLICY}"`,
    '',
  ].join('\n');
}

export function renderSnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  if (c.root) {
    return [
      `Render - ${c.publicUrl}`,
      '',
      'Render cannot apply rewrite rules to the root of a domain. Use a path such as',
      `${deployment.origin || c.publicUrl}/careers for a static site, or run the Node / Express`,
      'snippet if the site is a Render web service.',
      '',
    ].join('\n');
  }
  return [
    `Render static site - AI4RECRUIT for ${c.client} at ${c.publicUrl}`,
    '',
    `1. Render Dashboard > the static site serving ${c.host} > Redirects/Rewrites.`,
    '',
    '2. Add these rules in this order, above any "/*" rule:',
    '',
    `     Source:       ${c.sitemapPath}`,
    `     Destination:  ${c.sitemapSource}`,
    '     Action:       Rewrite',
    '',
    `     Source:       ${c.basePath}`,
    `     Destination:  ${c.upstream}${c.basePath}`,
    '     Action:       Rewrite',
    '',
    `     Source:       ${c.basePath}/*`,
    `     Destination:  ${c.upstream}${c.basePath}/*`,
    '     Action:       Rewrite',
    '',
    '   Choose Rewrite, not Redirect. A redirect sends visitors to our address.',
    '',
    '3. Headers tab > Add header:',
    `     Path:   ${c.basePath}/*`,
    '     Name:   Permissions-Policy',
    `     Value:  ${PERMISSIONS_POLICY}`,
    '',
    '4. Save. For a Render web service (Node), use the Node / Express tab instead.',
    '',
  ].join('\n');
}

export function nodeSnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  return [
    `// AI4RECRUIT for ${c.client} - ${c.publicUrl}`,
    '// npm install http-proxy-middleware@3',
    '// Add above express.static() and any app.get("*").',
    '',
    "import { createProxyMiddleware } from 'http-proxy-middleware';",
    '',
    `app.get('${c.sitemapPath}', createProxyMiddleware({`,
    `  target: '${c.api}',`,
    '  changeOrigin: true,',
    `  pathRewrite: () => '/api/public/deployment/${c.slug}/sitemap.xml',`,
    '}));',
    '',
    '// pathFilter, not app.use(path): Express would strip the path before proxying.',
    'app.use(createProxyMiddleware({',
    `  target: '${c.upstream}',`,
    '  changeOrigin: true,',
    ...(c.root ? [] : [
      `  pathFilter: (path) => path === '${c.basePath}' || path.startsWith('${c.basePath}/'),`,
    ]),
    '  on: {',
    '    proxyRes(proxyRes) {',
    `      proxyRes.headers['permissions-policy'] = '${PERMISSIONS_POLICY}';`,
    '    },',
    '  },',
    '}));',
    '',
  ].join('\n');
}

export function apacheSnippet(deployment, setup) {
  const c = snippetContext(deployment, setup);
  return [
    `# AI4RECRUIT for ${c.client} - ${c.publicUrl}`,
    `# In the <VirtualHost *:443> for ${c.host}. Not in .htaccess, where ProxyPass is not allowed.`,
    '# Needs: a2enmod proxy proxy_http ssl headers, then restart Apache.',
    '',
    'SSLProxyEngine on',
    'ProxyPreserveHost off',
    '',
    `ProxyPass        "${c.sitemapPath}" "${c.sitemapSource}"`,
    `ProxyPass        "${c.basePath}" "${c.upstream}${c.root ? '/' : c.basePath}"`,
    `ProxyPassReverse "${c.basePath}" "${c.upstream}${c.root ? '/' : c.basePath}"`,
    '',
    `<Location "${c.basePath}">`,
    `    Header always set Permissions-Policy "${PERMISSIONS_POLICY}"`,
    '</Location>',
    '',
  ].join('\n');
}

/** What can quietly break it on the client's side, independent of the edge. */
export function webTeamNotes(deployment, setup) {
  const c = snippetContext(deployment, setup);
  return [
    `Notes for ${c.client}'s web team - ${c.publicUrl}`,
    '',
    '- Proxy, do not redirect or iframe. The address bar and Google must show',
    `  ${c.publicUrl}. A redirect or an iframe credits the pages to another site.`,
    '',
    `- Keep the path. ${c.publicUrl}/login must be fetched from`,
    `  ${c.upstream}${c.root ? '' : c.basePath}/login, not ${c.upstream}/login.`,
    '',
    '- Camera and microphone. Proctored assessments and live interviews need',
    `  Permissions-Policy: ${PERMISSIONS_POLICY}`,
    `  on this path. A site-wide camera=() or microphone=() blocks them.`,
    '',
    '- Content-Security-Policy. If the site sends one on this path, it must allow:',
    `    script-src, style-src   ${c.upstream}  'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net`,
    `    connect-src             ${c.upstream} ${c.api} wss://${c.apiHost} https://cdn.jsdelivr.net`,
    '    img-src                 https: data: blob:',
    '    font-src                https://fonts.gstatic.com',
    `    worker-src              blob: ${c.upstream}`,
    '    media-src               blob: mediastream:',
    '',
    '- Caching. Nothing under this path may be cached at the edge: pages are',
    `  small and always fresh. Scripts and images load from ${c.upstream} directly.`,
    '',
    '- Firewall / bot rules. Allow POST bodies up to 2 MB (answers with photos)',
    '  and WebSocket upgrades.',
    '',
  ].join('\n');
}

/** Every snippet, keyed for the panel's tabs. */
export function allSnippets(deployment, setup) {
  return {
    nginx: nginxSnippet(deployment, setup),
    cloudflare: cloudflareSnippet(deployment, setup),
    vercel: vercelSnippet(deployment, setup),
    cloudfront: cloudfrontSnippet(deployment, setup),
    netlify: netlifySnippet(deployment, setup),
    render: renderSnippet(deployment, setup),
    node: nodeSnippet(deployment, setup),
    apache: apacheSnippet(deployment, setup),
    notes: webTeamNotes(deployment, setup),
  };
}

/**
 * A quick read of what the operator is typing, for the form's hint line. The
 * server's normalisation is the real one; this only previews it.
 */
export function previewAddress(input) {
  let raw = String(input || '').trim();
  if (!raw) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return { error: 'Use an https:// address.' };
    const segments = url.pathname.split('/').filter(Boolean);
    const basePath = segments.length ? `/${segments.join('/')}` : '/';
    return { origin: url.origin.toLowerCase(), basePath, publicUrl: basePath === '/' ? url.origin.toLowerCase() : `${url.origin.toLowerCase()}${basePath}` };
  } catch {
    return { error: 'That is not a web address yet.' };
  }
}
