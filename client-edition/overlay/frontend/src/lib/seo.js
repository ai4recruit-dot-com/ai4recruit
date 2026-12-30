// Page titles, share previews and search engine tags.

import { useEffect } from 'react';
import { brand } from '../config/brand.js';
import { publicLink } from './basePath.js';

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

export function useSeo({ title, description = brand.description, path, noindex = false, jsonLd = null } = {}) {
  useEffect(() => {
    const previousTitle = document.title;
    const { name } = brand;
    const fullTitle = !title ? `${brand.tagline} | ${name}` : title.includes(name) ? title : `${title} | ${name}`;
    document.title = fullTitle;

    const url = path ? publicLink(path) : window.location.href.split('?')[0];
    const image = brand.logoUrl ? new URL(brand.logoUrl, window.location.origin).href : null;

    const cleanups = [
      upsertMeta({ name: 'description', content: description }),
      upsertMeta({ name: 'robots', content: noindex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large' }),
      upsertLink('canonical', noindex ? null : url),

      upsertMeta({ property: 'og:title', content: fullTitle }),
      upsertMeta({ property: 'og:description', content: description }),
      upsertMeta({ property: 'og:type', content: 'website' }),
      upsertMeta({ property: 'og:url', content: url }),
      upsertMeta({ property: 'og:image', content: image }),
      upsertMeta({ property: 'og:site_name', content: name }),

      upsertMeta({ name: 'twitter:card', content: 'summary' }),
      upsertMeta({ name: 'twitter:title', content: fullTitle }),
      upsertMeta({ name: 'twitter:description', content: description }),

      upsertJsonLd('page-jsonld', jsonLd),
    ].filter(Boolean);

    return () => {
      document.title = previousTitle;
      for (const undo of cleanups) undo();
    };
  }, [title, description, path, noindex, jsonLd]);
}
