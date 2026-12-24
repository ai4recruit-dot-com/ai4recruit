// Document 5 - running AI4RECRUIT under a client's own domain, on a path,
// for a fixed licence term (e.g. www.example.com/campus-recruit for 6 months).

export default {
  file: 'AI4RECRUIT_5_Client_Domain_Deployment.pdf',
  title: 'Running AI4RECRUIT on a client\'s domain',
  subtitle: 'A licensed deployment at a path such as example.com/campus-recruit, found in Google under the client\'s name',
  audience: 'Founders, sales and engineering',

  blocks: [
    {
      type: 'callout',
      tone: 'good',
      label: 'The idea',
      text: 'A client (Example Ltd, at example.com, is the example throughout) licenses AI4RECRUIT for 6 months and wants it to live '
        + 'inside their own website, at https://www.example.com/campus-recruit, branded as theirs. A student who '
        + 'searches Google for "Example Ltd campus recruit" should see a result that reads "example.com > campus-recruit", '
        + 'and every page, email and link should stay on example.com. This document explains how that works, what '
        + 'the client has to do, what we have to build, and how the 6-month licence is enforced and ended.',
    },

    { type: 'h1', text: '1. The recommended model: we host, their domain fronts it' },
    {
      type: 'p',
      text: 'There are three ways to put an application "on" someone else\'s domain. Only one of them gives the '
        + 'Google result the client wants.',
    },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['Reverse proxy at a path (recommended)', 'Example Ltd\'s web server passes every request for /campus-recruit/* to '
          + 'our deployment and returns our response as its own. The browser and Google only ever see example.com. '
          + 'We keep the code and the servers, can update all clients at once, and can switch it off when the '
          + 'licence ends.'],
        ['Subdomain', 'campus-recruit.example.com pointed at our servers with one DNS record. Easiest technically, '
          + 'and Google shows it as campus-recruit.example.com rather than example.com > campus-recruit. Good fallback '
          + 'if Example Ltd\'s web team cannot add a proxy rule.'],
        ['Iframe or redirect (do not use)', 'An iframe credits the content to our domain, not Example Ltd\'s, and a '
          + 'redirect changes the address bar to ours. Neither produces a example.com result in Google.'],
        ['Self-hosted source licence', 'Example Ltd runs the code on its own servers. Possible, but the code leaves our '
          + 'hands, updates become their job, and ending the licence depends on their cooperation. Only for a '
          + 'client that insists, and with a stronger contract (section 6).'],
      ],
    },

    { type: 'h1', text: '2. How the request flows' },
    {
      type: 'code',
      label: 'One request, end to end',
      text: [
        'Student browser',
        '   |  https://www.example.com/campus-recruit/pricing',
        '   v',
        'Example Ltd edge (Nginx / Cloudflare / CloudFront / Akamai)',
        '   |  rule: /campus-recruit/*  ->  proxy, path kept as-is',
        '   v',
        'Our frontend for Example Ltd (Vercel, built with base path /campus-recruit/)',
        '   |  /campus-recruit/api/*  ->  our API for Example Ltd (Render)',
        '   v',
        'Example Ltd\'s own database schema + Cloudinary folder (data never mixed with other clients)',
      ].join('\n'),
    },
    {
      type: 'callout',
      tone: 'note',
      text: 'One deployment per client ("single tenant"): a Vercel project, a Render service and a database '
        + 'schema of their own, all from the same code. Their data is isolated, their branding is set by '
        + 'environment variables, and ending the licence means switching off three things that belong only to them.',
    },

    { type: 'h1', text: '3. What Example Ltd\'s web team does' },
    { type: 'h2', text: '3.1 One proxy rule on their edge' },
    {
      type: 'p',
      text: 'The rule must proxy (not redirect), keep the /campus-recruit prefix, forward the original host, and '
        + 'allow WebSocket upgrades, which the live interview room uses. Examples for the common platforms:',
    },
    {
      type: 'code',
      label: 'Nginx',
      text: [
        'location /campus-recruit/ {',
        '    proxy_pass         https://<client>.vercel.app;   # our deployment for this client',
        '    proxy_set_header   Host <client>.vercel.app;',
        '    proxy_set_header   X-Forwarded-Host $host;',
        '    proxy_set_header   X-Forwarded-Proto https;',
        '    proxy_http_version 1.1;',
        '    proxy_set_header   Upgrade $http_upgrade;          # WebSockets (interviews)',
        '    proxy_set_header   Connection "upgrade";',
        '    proxy_ssl_server_name on;',
        '}',
      ].join('\n'),
    },
    {
      type: 'code',
      label: 'Vercel (if example.com itself runs on Vercel) - vercel.json',
      text: [
        '{ "rewrites": [',
        '  { "source": "/campus-recruit",',
        '    "destination": "https://<client>.vercel.app/campus-recruit" },',
        '  { "source": "/campus-recruit/(.*)",',
        '    "destination": "https://<client>.vercel.app/campus-recruit/$1" }',
        '] }',
      ].join('\n'),
    },
    {
      type: 'code',
      label: 'Cloudflare Worker on route www.example.com/campus-recruit*',
      text: [
        'export default {',
        '  async fetch(request) {',
        '    const url = new URL(request.url);',
        '    url.hostname = "<client>.vercel.app";   // path, including /campus-recruit, kept',
        '    return fetch(new Request(url, request));',
        '  },',
        '};',
      ].join('\n'),
    },
    {
      type: 'p',
      text: 'AWS CloudFront: add an origin for our deployment and a behaviour for the path pattern /campus-recruit/* '
        + 'with all methods allowed, query strings and the Authorization header forwarded, and caching off for '
        + '/campus-recruit/api/*.',
    },

    { type: 'h2', text: '3.2 Things on example.com that can quietly break it' },
    {
      type: 'bullets',
      items: [
        'Permissions-Policy: if example.com sends "camera=()" or "microphone=()" site-wide, proctoring and interviews '
          + 'cannot use the camera or mic. The /campus-recruit/ path must allow camera=(self) and microphone=(self).',
        'Content-Security-Policy: must allow our API host, Cloudinary images, Google Fonts and the jsDelivr face '
          + 'models on that path, or pages load blank.',
        'WAF / bot rules: must not block WebSocket upgrades or large POST bodies (answers with photos, up to 2 MB).',
        'Caching: HTML and /api/* must never be cached at their edge; /assets/* can be cached for a long time.',
      ],
    },

    { type: 'h2', text: '3.3 Email from their domain (optional)' },
    {
      type: 'p',
      text: 'By default invitations come from our address. To send as campus-recruit@example.com, Example Ltd adds the '
        + 'DKIM and SPF records our email provider (Resend) gives for example.com, or a subdomain such as '
        + 'mail.example.com, to its DNS. Until then mail goes out from ours with Example Ltd\'s name as the sender name.',
    },

    { type: 'h1', text: '4. Getting "example.com > campus-recruit" in Google' },
    {
      type: 'p',
      text: 'Google prints a result\'s URL as a breadcrumb built from the domain and the path, so a page served '
        + 'with status 200 at https://www.example.com/campus-recruit already shows as "example.com > campus-recruit". '
        + 'What makes it show, rank and look right:',
    },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['Served, not framed', 'The proxy in section 3. Google must fetch real HTML at the example.com URL.'],
        ['Canonical URLs', 'Every page declares https://www.example.com/campus-recruit/... as its canonical, so Google '
          + 'never treats our own host as the original. Our deployment for Example Ltd is set to noindex on its own host.'],
        ['Breadcrumb data', 'BreadcrumbList structured data "Example Ltd > Campus Recruit > Pricing", which Google can show '
          + 'as named crumbs instead of the raw path.'],
        ['Site name', 'Google takes the name above the result ("Example Ltd") from example.com\'s own WebSite data; nothing '
          + 'to do on our side.'],
        ['Titles', 'Page titles such as "Campus Recruit | Example Ltd" and descriptions written for students, with '
          + '"campus recruitment", "graduate hiring" and the role names in them.'],
        ['Sitemap', 'https://www.example.com/campus-recruit/sitemap.xml, listed in example.com/robots.txt or submitted in '
          + 'Example Ltd\'s Google Search Console.'],
        ['Search Console', 'Example Ltd\'s team (who own the domain) submits the sitemap and uses URL Inspection to request '
          + 'indexing on launch day.'],
      ],
    },
    {
      type: 'callout',
      tone: 'warn',
      text: 'No one can guarantee a ranking position. A page on a strong domain such as example.com that matches the '
        + 'search well usually appears quickly for "example ltd campus recruit", but the order of results is Google\'s '
        + 'decision. Promise "indexed under example.com with the right title and breadcrumb", not "number one".',
    },

    { type: 'h1', text: '5. What we build in AI4RECRUIT (one time, then reused)' },
    {
      type: 'table',
      labelWidth: 150,
      rows: [
        ['Base path from env', 'VITE_BASE_PATH=/campus-recruit/ sets Vite\'s base. The router already takes its '
          + 'basename from it (App.jsx); the remaining work is the handful of absolute "/..." paths (logo, icons, '
          + 'share image, manifest) that must be prefixed. A branch from October (3b549de, "Serve the app under '
          + '/ai4recruit") did exactly this for one fixed path and is the starting point.'],
        ['API and sockets', 'VITE_API_URL=https://www.example.com/campus-recruit, so calls go to /campus-recruit/api '
          + 'through the proxy. VITE_SOCKET_URL points at our API host directly, which avoids proxying WebSockets '
          + 'if their edge cannot.'],
        ['White-label branding', 'Brand name, logo, colours, support email and the SEO texts read from env at build '
          + 'time instead of the AI4RECRUIT constants (brand.js, index.html, seo.js, sitemap, robots).'],
        ['Links in emails', 'FRONTEND_URL=https://www.example.com/campus-recruit on their API, so every invitation, '
          + 'interview and offer link points at example.com.'],
        ['Data isolation', 'DATABASE_SCHEMA=example (already supported) or a separate Supabase project, and a '
          + 'Cloudinary folder or cloud of their own.'],
        ['Licence expiry', 'LICENSE_EXPIRES_AT on their API. After it, recruiters can read and export but not create '
          + 'or invite, with a banner; after a grace period, sign-in stops. The read-only logic for inactive '
          + 'accounts already exists and is reused.'],
        ['App links', 'Off for client deployments (APP_LINKS_ENABLED=false) unless they ship their own app.'],
      ],
    },

    { type: 'h1', text: '6. The 6-month licence' },
    { type: 'h2', text: 'In the contract' },
    {
      type: 'bullets',
      items: [
        'Term: 6 months from go-live, renewable; what happens on expiry (read-only, then export, then deletion).',
        'Fees: one-time setup (configuration, branding, proxy support) plus a monthly or upfront licence fee; '
          + 'candidate or assessment limits, and the price of going over them.',
        'Ownership: the software and all improvements stay ours; Example Ltd gets a right to use it, not the code.',
        'Data Processing Agreement (DPDP Act): Example Ltd is the Data Fiduciary, AI4RECRUIT the Data Processor; list of '
          + 'sub-processors and regions; breach notice; return and deletion of data at the end.',
        'Support and uptime: response times, a maintenance window, and who to call.',
        'Self-hosted only: no copying or resale, source in escrow if they insist, audit right, and destruction of '
          + 'all copies at the end. Code obfuscation is not a real protection; the contract is.',
      ],
    },
    { type: 'h2', text: 'At the end of the term' },
    {
      type: 'bullets',
      items: [
        'Day 0: licence expires, the app turns read-only automatically.',
        'Days 0-30: Example Ltd exports candidate reports (PDF/CSV) and offers.',
        'Day 30: we delete their schema and Cloudinary folder and confirm deletion in writing (DPDP s.8(7)); Example Ltd '
          + 'removes the proxy rule. The URL then returns their own 404, and Google drops the pages within weeks.',
        'Renewal instead: extend LICENSE_EXPIRES_AT; nothing else changes.',
      ],
    },

    { type: 'h1', text: '7. Launch checklist' },
    {
      type: 'table',
      labelWidth: 110,
      rows: [
        ['Week 1', 'Contract and DPA signed. Branding (logo, colours, name, texts) and the role list collected. '
          + 'Example Ltd names a web contact and a Search Console owner.'],
        ['Week 2', 'We deploy their single-tenant stack with the base path. Example Ltd adds the proxy for '
          + '/campus-recruit-staging/ first (noindex). We test sign-in, an assessment with camera and mic, an '
          + 'interview with video, emails and links end to end on example.com.'],
        ['Week 3', 'Proxy switched to /campus-recruit/. Sitemap submitted, URL Inspection requested. Email '
          + 'domain verified if Example Ltd wants mail from example.com.'],
        ['Monthly', 'Usage report to Example Ltd; Search Console impressions for "campus recruit" queries.'],
        ['Month 6', 'Renewal, or the end-of-term steps in section 6.'],
      ],
    },
    {
      type: 'callout',
      tone: 'note',
      label: 'What exists today',
      text: 'Already in the product: router basename from the base path, configurable API and socket URLs, '
        + 'per-deployment FRONTEND_URL for email links, DATABASE_SCHEMA, read-only mode for inactive accounts, '
        + 'per-page SEO tags, BreadcrumbList data and a sitemap. To build before the first client: base path '
        + 'from env with prefixed asset paths, white-label branding from env, and the licence-expiry switch.',
    },
  ],
};
