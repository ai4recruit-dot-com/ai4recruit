// The code of a client's own site, as a ZIP: careers page, student tests,
// recruiter panel and admin panel, for one company with one database.
//
// backend/client-edition/template.zip is that code. /client-edition/build.mjs
// makes and checks it from this repo, with every commit that changes the app,
// and writes its version next to it. Here only the client's details are filled
// in: name, colour, logo, texts and a licence. Nothing about our own set-up may
// get in, so the finished files are checked once more before they are sent.
//
// A client that changed its copy gets no newer code: a new version cannot be
// put over changed files. Its licence, and new licence keys, go on as before.

import fs from 'node:fs/promises';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';
import { HttpError } from '../../shared/validate.js';
import { publicView } from '../deployments/deployments.js';
import { licencePeriod, issueLicence } from './licenceKey.js';
import { fetchImage } from './fetchImage.js';

const TEMPLATE = new URL('../../client-edition/template.zip', import.meta.url);
const VERSION = new URL('../../client-edition/version.json', import.meta.url);
const BRAND_DIR = 'frontend/public/brand';
const PLACEHOLDER = /__(CLIENT_NAME|LICENCE_KEY|LICENCE_TOKEN|LICENCE_FROM|LICENCE_TO)__/g;

const longDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
const oneLine = (s) => String(s || '').replace(/[\s|<>`]+/g, ' ').trim();

export function folderName(clientName) {
  const slug = String(clientName || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  return `${slug || 'client'}-recruitment`;
}

/**
 * The version of the code that a download hands out now:
 * { version, date, changes: [{ version, date, text }], behind: { since, problems } | null }.
 * `behind` is set when the app has gone on but the ZIP could not follow.
 */
export async function codeInfo() {
  try {
    const { version, date, changes, behind } = JSON.parse(await fs.readFile(VERSION, 'utf8'));
    return { version, date, changes: changes || [], behind: behind || null };
  } catch (err) {
    console.error('[client-edition] version.json could not be read:', err.message);
    return null;
  }
}

/** The first letter of the name on the client's colour, for a client without an icon. */
function letterIcon(name, color) {
  const letter = ([...name][0] || 'C').toUpperCase().replace(/[&<>]/g, '');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    + `<rect width="64" height="64" rx="14" fill="${color}"/>`
    + `<text x="32" y="45" font-family="Arial,sans-serif" font-size="38" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>\n`;
}

/** Values of this server's own secrets, passwords inside connection strings included. */
function ownSecrets() {
  const values = Object.entries(process.env)
    .filter(([k]) => /(KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|DIRECT_URL|CLOUDINARY_URL)$/.test(k))
    .flatMap(([, v]) => {
      const value = String(v || '').trim();
      const password = /^[a-z]+:\/\/[^:/]*:([^@]+)@/i.exec(value)?.[1];
      return password ? [value, password] : [value];
    });
  return [...new Set(values)].filter(v => v.length >= 8);
}

/** Refuses a ZIP with one of our secrets, a settings file or an unfilled place in it. */
export function assertClean(files) {
  const secrets = ownSecrets();
  for (const [name, data] of Object.entries(files)) {
    const text = Buffer.from(data).toString('latin1');
    const problem = (/(^|\/)(\.env(?!\.example$)[^/]*|\.git)(\/|$)/.test(name) && 'a settings file')
      || (secrets.some(s => text.includes(s)) && 'a secret')
      || (/-----BEGIN [A-Z ]*PRIVATE KEY/.test(text) && 'a private key')
      || (text.search(PLACEHOLDER) >= 0 && 'a place that was not filled in');
    if (problem) {
      console.error(`[client-edition] refused: ${problem} in ${name}`);
      throw new HttpError(500, 'The code was not sent: a safety check on the files failed. See the server log.', { code: 'UNSAFE_PACKAGE' });
    }
  }
}

/**
 * @param {object} deployment the client domain
 * @param {object|null} owner the account its licence is on
 * @returns {Promise<{ filename: string, zip: Buffer, logo: boolean }>}
 */
export async function buildClientPackage(deployment, owner) {
  if (deployment.codeChanged) {
    throw new HttpError(409, `${deployment.clientName} changed the code, so no newer code is supplied. The licence key can still be downloaded.`, { code: 'CODE_CHANGED' });
  }
  const period = licencePeriod(owner);
  const licence = issueLicence({ company: deployment.clientName, ...period });
  const { brand, seo, landing, sectionName } = publicView(deployment);
  const name = oneLine(brand.name);
  const color = brand.primaryColor || '#1F3AE0';
  const values = {
    CLIENT_NAME: oneLine(deployment.clientName),
    LICENCE_FROM: longDate(period.startsAt),
    LICENCE_TO: longDate(period.endsAt),
    LICENCE_KEY: licence.key,
    LICENCE_TOKEN: licence.token,
  };

  const [template, logo, icon] = await Promise.all([
    fs.readFile(TEMPLATE), fetchImage(brand.logoUrl), fetchImage(brand.faviconUrl),
  ]);
  const files = unzipSync(new Uint8Array(template));
  for (const file of ['README.md', 'LICENSE.txt', 'backend/.env.example']) {
    files[file] = strToU8(strFromU8(files[file]).replace(PLACEHOLDER, (_, key) => values[key]));
  }

  if (logo) files[`${BRAND_DIR}/logo.${logo.type}`] = new Uint8Array(logo.data);
  if (icon) {
    files[`${BRAND_DIR}/favicon.${icon.type}`] = new Uint8Array(icon.data);
    if (icon.type !== 'svg') delete files[`${BRAND_DIR}/favicon.svg`];
  } else files[`${BRAND_DIR}/favicon.svg`] = strToU8(letterIcon(name, color));

  files['brand.config.json'] = strToU8(`${JSON.stringify({
    name,
    sectionName,
    tagline: '',
    supportEmail: owner?.email || '',
    primaryColor: color,
    logo: logo ? `/brand/logo.${logo.type}` : '',
    favicon: `/brand/favicon.${icon ? icon.type : 'svg'}`,
    headline: landing.headline || '',
    intro: landing.intro || '',
    seoTitle: seo.title || '',
    seoDescription: seo.description || '',
  }, null, 2)}\n`);

  assertClean(files);
  const folder = folderName(deployment.clientName);
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([f, data]) => [`${folder}/${f}`, data])), { level: 6 });
  return { filename: `${folder}.zip`, zip: Buffer.from(zip), logo: !!logo };
}
