import { useEffect } from 'react';
import { brand } from '../config/brand.js';
import { deploymentUrl, isDeploymentMode } from './deployment.js';

/**
 * Per-page document metadata.
 *
 * A single-page app serves one index.html to every route, so without this every
 * URL shares one title, one description and one canonical - which is the same
 * as having none. React Helmet would do the job, but it is a dependency and a
 * provider for what is a dozen lines of DOM writing; this keeps the dependency
 * set exactly as it was.
 *
 * The tags written here are the ones that matter to a crawler and to a link
 * preview: title, description, canonical, robots, Open Graph, Twitter, and an
 * optional JSON-LD block. Everything is restored on unmount so navigating away
 * from a noindex page does not leave the directive behind.
 */

// Read on each call rather than once at import: on a client domain the name
// is the client's, set by lib/deployment.js after this module has loaded.
const siteName = () => brand.name;

/**
 * The deployed origin, for absolute canonical and og:url values. On a client
 * domain it is the client's public address, path included
 * (https://www.example.com/campus-recruit), so Google credits the client's URL.
 */
export function siteOrigin() {
  if (typeof window === 'undefined') return '';
  const onClient = deploymentUrl('');
  if (onClient) return onClient.replace(/\/$/, '');
  const configured = import.meta.env.VITE_SITE_URL;
  return (configured || window.location.origin).replace(/\/$/, '');
}

/**
 * Where people outside the app open it: links copied for candidates and
 * applicants. The product lives at www.ai4recruit.com (this app runs
 * in a frame there), so links must point there rather than at the frame's
 * own host. VITE_SITE_URL overrides it; local development keeps localhost.
 */
export const PUBLIC_APP_URL = 'https://www.ai4recruit.com';

export function publicLink(pathname = '') {
  if (typeof window === 'undefined') return `${PUBLIC_APP_URL}${pathname}`;
  // On a client domain, links handed to candidates stay on the client's site.
  const onClient = deploymentUrl(pathname || '/');
  if (onClient) return onClient;
  const configured = import.meta.env.VITE_SITE_URL;
  const { hostname, origin } = window.location;
  const local = hostname === 'localhost' || hostname === '127.0.0.1';
  const base = (configured || (local ? origin : PUBLIC_APP_URL)).replace(/\/$/, '');
  return `${base}${pathname}`;
}

export function absoluteUrl(pathname) {
  const origin = siteOrigin();
  if (!pathname) return origin;
  if (/^https?:\/\//i.test(pathname)) return pathname;
  return `${origin}${pathname.startsWith('/') ? '' : '/'}${pathname}`;
}

/**
 * The link-preview card (1200x630, public/og-image.png). A square logo in a
 * summary_large_image card is cropped and blurry on every network, so the
 * share image is its own file. VITE_SHARE_IMAGE overrides it.
 */
export const shareImage = () => {
  // A client domain shares the client's logo, never our card. Null leaves the
  // tag as the page already has it.
  if (isDeploymentMode()) return brand.logoUrl || null;
  return absoluteUrl(import.meta.env.VITE_SHARE_IMAGE || '/og-image.png');
};

function upsertMeta({ name, property, content }) {
  if (content === undefined || content === null) return null;
  const selector = name ? `meta[name="${name}"]` : `meta[property="${property}"]`;
  let tag = document.head.querySelector(selector);
  const created = !tag;

  if (!tag) {
    tag = document.createElement('meta');
    if (name) tag.setAttribute('name', name);
    else tag.setAttribute('property', property);
    document.head.appendChild(tag);
  }

  const previous = tag.getAttribute('content');
  tag.setAttribute('content', String(content));

  return () => {
    if (created) tag.remove();
    else if (previous !== null) tag.setAttribute('content', previous);
  };
}

function upsertLink(rel, href) {
  if (!href) return null;
  let tag = document.head.querySelector(`link[rel="${rel}"]`);
  const created = !tag;

  if (!tag) {
    tag = document.createElement('link');
    tag.setAttribute('rel', rel);
    document.head.appendChild(tag);
  }

  const previous = tag.getAttribute('href');
  tag.setAttribute('href', href);

  return () => {
    if (created) tag.remove();
    else if (previous !== null) tag.setAttribute('href', previous);
  };
}

function upsertJsonLd(id, data) {
  if (!data) return null;
  const existing = document.getElementById(id);
  if (existing) existing.remove();

  const script = document.createElement('script');
  script.type = 'application/ld+json';
  script.id = id;
  script.textContent = JSON.stringify(data);
  document.head.appendChild(script);

  return () => script.remove();
}

/**
 * @param {object} options
 * @param {string}  options.title        Page title, suffixed with the brand.
 * @param {string}  options.description  Meta description and og:description.
 * @param {string}  options.path         Canonical path, e.g. "/pricing".
 * @param {boolean} options.noindex      Keep this page out of search results.
 * @param {object}  options.jsonLd       Structured data for this page.
 * @param {string}  options.image        Share image; defaults to the logo.
 * @param {string}  options.type         og:type. "website" unless given.
 */
export function useSeo({
  title,
  description = brand.description,
  path,
  noindex = false,
  jsonLd = null,
  image,
  type = 'website',
} = {}) {
  useEffect(() => {
    const previousTitle = document.title;
    // "Pricing - AI4RECRUIT", but never "AI4RECRUIT - AI4RECRUIT" on the home
    // page, where the title already carries the brand.
    // On a client domain the suffix is the client: "Sign in | Example Ltd".
    const name = siteName();
    const onClient = isDeploymentMode();
    const sep = onClient ? ' | ' : ' - ';
    const fullTitle = !title
      ? (onClient ? `${brand.tagline}${sep}${name}` : `${name}${sep}${brand.tagline}`)
      : title.includes(name) ? title : `${title}${sep}${name}`;
    document.title = fullTitle;

    const url = path ? absoluteUrl(path) : (typeof window !== 'undefined' ? window.location.href.split('?')[0] : '');
    const shareImg = image || shareImage();
    // A client's logo is not a 1200x630 card, so it is offered as a small one.
    const card = onClient ? 'summary' : 'summary_large_image';

    const cleanups = [
      upsertMeta({ name: 'description', content: description }),
      // A candidate assessment, an interview room and the admin panel must
      // never be indexed: they are private URLs that happen to be public.
      upsertMeta({ name: 'robots', content: noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large' }),
      upsertLink('canonical', noindex ? null : url),

      upsertMeta({ property: 'og:title', content: fullTitle }),
      upsertMeta({ property: 'og:description', content: description }),
      upsertMeta({ property: 'og:type', content: type }),
      upsertMeta({ property: 'og:url', content: url }),
      upsertMeta({ property: 'og:image', content: shareImg }),
      upsertMeta({ property: 'og:image:alt', content: fullTitle }),
      upsertMeta({ property: 'og:site_name', content: name }),

      upsertMeta({ name: 'twitter:card', content: card }),
      upsertMeta({ name: 'twitter:title', content: fullTitle }),
      upsertMeta({ name: 'twitter:description', content: description }),
      upsertMeta({ name: 'twitter:image', content: shareImg }),

      upsertJsonLd('page-jsonld', jsonLd),
    ].filter(Boolean);

    return () => {
      document.title = previousTitle;
      for (const undo of cleanups) undo();
    };
    // jsonLd is compared by identity, so callers should pass a module-level
    // constant or a memoised object rather than a fresh literal each render.
  }, [title, description, path, noindex, jsonLd, image, type]);
}

/* ── Reusable structured data ─────────────────────────────────────────── */

export const organisationJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  '@id': `${PUBLIC_APP_URL}/#organization`,
  name: brand.name,
  url: `${PUBLIC_APP_URL}/`,
  description: brand.description,
  // Absolute: Google ignores a relative logo URL in structured data.
  logo: `${PUBLIC_APP_URL}/icon-512.png`,
  email: brand.supportEmail,
};

// No offers or prices: AI4RECRUIT is licensed directly and publishes none.
export function softwareApplicationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: brand.name,
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    description: brand.description,
  };
}

export function faqJsonLd(items = []) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
}

/**
 * BreadcrumbList for a trail of { name, url } items, e.g. on a client domain
 * "Example Ltd > Campus Recruit", which Google can show in place of the raw path.
 */
export function breadcrumbJsonLd(items = []) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}
