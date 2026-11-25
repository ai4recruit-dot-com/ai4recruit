// What is misconfigured, said out loud.
//
// Almost every "it is broken" in this product has turned out to be an
// environment value rather than a bug: the logo in emails pointed at a host
// that serves HTML instead of a PNG, the emailed links pointed at a site that
// serves a different app, the app chooser never appeared because a flag was
// false. Each one was invisible until somebody opened an inbox and noticed.
//
// The common shape is that .env is git-ignored, so what is committed is never
// what runs. A value fixed locally changes nothing on the server, and there is
// no signal either way.
//
// So: one place that checks the handful of settings whose failure is silent,
// and reports them as findings with the exact fix. Read on boot, and served to
// the admin panel so an operator can see the deployment's real state without
// shell access.

import {
  env, primaryFrontendUrl, brandLogoUrl, allowedOrigins, isProd, pastedEnvKeys,
} from './env.js';
import { appLinksReady } from './env.js';
import { mailerConfigured } from '../services/mailer.js';
import { logoStatus } from './brandAsset.js';

const ok = (id, title) => ({ id, level: 'ok', title });
const warn = (id, title, detail, fix) => ({ id, level: 'warn', title, detail, fix });
const fail = (id, title, detail, fix) => ({ id, level: 'fail', title, detail, fix });

/** Is this URL on a host that only ever serves one single-page app? */
function looksLikePathHosted(url) {
  try {
    const { pathname } = new URL(url);
    return pathname.replace(/\/$/, '') !== '';
  } catch {
    return false;
  }
}

/**
 * Every check, with its verdict.
 *
 * Pure and synchronous - it reads configuration, never the network. A doctor
 * that makes HTTP calls is a doctor that times out on boot.
 */
export function diagnose() {
  const findings = [];

  /* ── Email delivery ──────────────────────────────────────────────────── */
  if (!mailerConfigured) {
    findings.push(fail(
      'email.provider',
      'No email is being delivered',
      'RESEND_API_KEY is not set, so invoices, invitations and verification codes are all skipped.',
      'Set RESEND_API_KEY in the server environment.',
    ));
  } else {
    findings.push(ok('email.provider', 'Email provider configured'));

    // The single most common cause of "the invoice never arrived": Resend
    // refuses to send from a domain that has not been verified, and the
    // rejection is per-message rather than at boot, so nothing fails loudly.
    const fromDomain = (env.emailFrom.match(/@([^\s>]+)/) || [])[1];
    if (fromDomain) {
      findings.push(warn(
        'email.domain',
        `Sending as @${fromDomain} - is that domain verified?`,
        'Resend rejects mail from an unverified domain, one message at a time. '
        + 'Invoices and invitations then fail silently for everyone except your own address.',
        `Verify ${fromDomain} in the Resend dashboard (Domains → Add domain), or set EMAIL_FROM to a domain that is.`,
      ));
    }
  }

  /* ── The logo in emails ──────────────────────────────────────────────── */
  // It has to be an absolute URL that actually returns an image. Pointing it
  // at a single-page app's origin is what left it broken: the SPA's catch-all
  // answers every path with HTML, including the image path.
  if (!env.emailLogoUrl && !env.publicApiUrl) {
    findings.push(fail(
      'logo.url',
      'The logo in emails resolves to the web app, which may not serve it',
      `Neither EMAIL_LOGO_URL nor PUBLIC_API_URL is set, so it falls back to ${brandLogoUrl}. `
      + 'If that origin is a single-page app, it answers with HTML and the logo shows as broken.',
      'Set EMAIL_LOGO_URL to this API\'s own /logo.png, which is guaranteed to serve the file.',
    ));
  } else if (looksLikePathHosted(brandLogoUrl) && !env.publicApiUrl) {
    findings.push(warn(
      'logo.url',
      'The logo URL sits under a sub-path',
      `It is ${brandLogoUrl}. A site served from a sub-path is usually a single-page app with a `
      + 'catch-all route, which answers image requests with HTML.',
      'Open that URL. If it returns HTML rather than a PNG, point EMAIL_LOGO_URL at this API\'s /logo.png.',
    ));
  } else {
    findings.push(ok('logo.url', 'Email logo has a dedicated origin'));
  }

  // What the boot-time check actually found, which beats any guess made from
  // the shape of the URL alone.
  const logo = logoStatus();
  if (logo.checked && logo.corrected) {
    findings.push(fail(
      'logo.verified',
      'EMAIL_LOGO_URL does not return an image - a fallback is in use',
      `${logo.configured} did not return an image, so emails are using ${logo.active} instead.`,
      `Set EMAIL_LOGO_URL=${logo.active}`,
    ));
  } else if (logo.checked) {
    findings.push(ok('logo.verified', 'Email logo URL was checked and returns an image'));
  }

  /* ── Where emailed links land ────────────────────────────────────────── */
  // primaryFrontendUrl is the first FRONTEND_URL entry, and it is what every
  // invitation, interview link and offer link is built from. If it does not
  // serve this app, every link in every email is broken.
  if (looksLikePathHosted(primaryFrontendUrl)) {
    findings.push(warn(
      'links.frontend',
      'Emailed links point at a sub-path - does it serve this app?',
      `Every invitation, interview and offer link is built from ${primaryFrontendUrl}. `
      + 'If that path is handled by a different site\'s catch-all, recipients land on that site instead '
      + 'of the assessment.',
      `Open ${primaryFrontendUrl}/login. If it does not show the sign-in screen, either point that path `
      + 'at this app, or make FRONTEND_URL\'s FIRST entry the origin that does serve it.',
    ));
  } else {
    findings.push(ok('links.frontend', 'Emailed links point at a bare origin'));
  }

  if (allowedOrigins.length === 1 && isProd) {
    findings.push(warn(
      'links.origins',
      'Only one origin is allowed by CORS',
      `Just ${allowedOrigins[0]}. A second deployment (a preview, or the app's own host) will be refused.`,
      'Add it to FRONTEND_URL as a comma-separated entry. The FIRST entry is the one used in emails.',
    ));
  }

  /* ── Values pasted with their own key still attached ─────────────────── */
  // Its own finding because the symptom is never an error - the setting simply
  // does nothing, and the feature looks broken instead of misconfigured.
  const pasted = pastedEnvKeys();
  if (pasted.length) {
    findings.push(fail(
      'env.pasted',
      `${pasted.length} setting(s) had their own name inside the value`,
      `${pasted.join(', ')} were set to "KEY=value" instead of "value" - the whole .env line was `
      + 'pasted into a dashboard value box. They have been repaired in memory, but the stored '
      + 'values are still wrong.',
      'Edit each one in the host dashboard so the value contains only the value.',
    ));
  }

  /* ── Android App Links fingerprints ──────────────────────────────────── */
  if (env.androidFingerprintsRejected.length) {
    findings.push(fail(
      'applinks.fingerprint',
      'A signing fingerprint is malformed and was dropped',
      `Rejected: "${env.androidFingerprintsRejected[0].slice(0, 60)}". A fingerprint is 32 `
      + 'colon-separated hex pairs. assetlinks.json is served without it, so Android cannot '
      + 'verify the app and every https link opens the browser.',
      'keytool -list -v -keystore <your.keystore> -alias <alias>  - copy the SHA-256 line only.',
    ));
  } else if (env.appLinksEnabled && !env.androidSha256Fingerprints.length) {
    findings.push(warn(
      'applinks.fingerprint',
      'No Android signing fingerprint is configured',
      'Without one, assetlinks.json cannot be served and Android will not open https links in '
      + 'the app directly - the chooser page still works, but the seamless path does not.',
      'Set ANDROID_SHA256_FINGERPRINTS from your upload key.',
    ));
  }

  // assetlinks.json has to be served, as JSON, by the SAME host the links use.
  // Ours is served by this API and proxied by the web app - but if the links
  // point at a host neither of those covers, Android fetches HTML and the
  // verification fails permanently (it caches the failure).
  if (env.appLinksEnabled && env.androidSha256Fingerprints.length && looksLikePathHosted(primaryFrontendUrl)) {
    let host = primaryFrontendUrl;
    try { host = new URL(primaryFrontendUrl).origin; } catch { /* keep as-is */ }
    findings.push(warn(
      'applinks.assetlinks',
      'Android will look for assetlinks.json on a host that may not serve it',
      `Links are built from ${primaryFrontendUrl}, so Android fetches ${host}/.well-known/assetlinks.json `
      + '- always at the domain root, never under a sub-path. If that returns HTML, App Links '
      + 'verification fails and Android caches the failure.',
      `Check ${host}/.well-known/assetlinks.json returns application/json, or point links at a host that serves it.`,
    ));
  }

  /* ── The app / website chooser ───────────────────────────────────────── */
  if (!env.appLinksEnabled) {
    findings.push(warn(
      'applinks.enabled',
      'Emailed links never offer to open the mobile app',
      'APP_LINKS_ENABLED is not "true", so every link goes straight to the website with no choice offered.',
      'Set APP_LINKS_ENABLED=true. The scheme, package name and bundle id are already configured.',
    ));
  } else if (!appLinksReady) {
    findings.push(fail(
      'applinks.enabled',
      'App links are switched on but cannot address the app',
      'APP_LINKS_ENABLED is true, but neither APP_SCHEME nor APP_LINK_HOST is set, so the chooser has '
      + 'nothing to open and always falls through to the website.',
      'Set APP_SCHEME to the scheme the Flutter app registers, or APP_LINK_HOST for https App Links.',
    ));
  } else {
    findings.push(ok('applinks.enabled', 'App / website chooser is active'));
  }

  /* ── Store-review test accounts ──────────────────────────────────────── */
  // Loud in both directions. Off means the reviewer cannot get in; on means a
  // fixed code is live, which must not outlive the review.
  if (env.testModeEnabled && env.testEmails.length) {
    findings.push(warn(
      'testmode.on',
      `A fixed verification code is active for ${env.testEmails.length} address(es)`,
      `${env.testEmails.join(', ')} accept the code ${env.testOtp} instead of a random one. `
      + 'This is for a store review and should not be left on afterwards.',
      'Set TEST_MODE_ENABLED=false once the review has passed.',
    ));
  } else {
    findings.push(ok('testmode.on', 'No fixed verification codes are active'));
  }

  /* ── Invoicing ───────────────────────────────────────────────────────── */
  if (!env.invoiceSellerGstin) {
    findings.push(warn(
      'invoice.gstin',
      'Invoices carry no GST number',
      'INVOICE_SELLER_GSTIN is blank, so what we issue is a receipt rather than a tax invoice.',
      'Set INVOICE_SELLER_GSTIN (and INVOICE_SELLER_ADDRESS) in the server environment.',
    ));
  } else {
    findings.push(ok('invoice.gstin', 'Invoices carry our GST number'));
  }

  /* ── Running candidate code ──────────────────────────────────────────── */
  // A coding assessment that cannot execute anything fails in the worst
  // possible place: the candidate has already started, the questions are on
  // screen, and Run and Submit simply error. Nothing warned about it before,
  // because the key is only read at the moment somebody presses Run.
  if (!env.judge0Key) {
    findings.push(fail(
      'judge0.key',
      'Coding challenges cannot run any code',
      'JUDGE0_API_KEY is blank. Candidates can open a coding challenge and write an answer, but Run '
      + 'and Submit both fail - and they find that out mid-assessment. Multiple-choice topics are '
      + 'unaffected.',
      'Set JUDGE0_API_KEY (and JUDGE0_API_URL if you self-host Judge0) in the server environment. '
      + 'Until then, build assessments from multiple-choice topics only.',
    ));
  } else {
    findings.push(ok('judge0.key', 'Coding challenges can run candidate code'));
  }

  if (env.paymentNotifyAdmin && !env.adminNotifyEmail) {
    findings.push(warn(
      'notify.admin',
      'Nobody is told when a customer pays',
      'Paying does not reactivate an account - an operator does - so a payment nobody hears about '
      + 'leaves a paying customer read-only.',
      'Set ADMIN_NOTIFY_EMAIL (or SUPPORT_INBOX_EMAIL) in the server environment.',
    ));
  } else {
    findings.push(ok('notify.admin', 'Payment notifications have a recipient'));
  }

  return findings;
}

/** Counts, so a caller can decide whether to shout. */
export function summarise(findings = diagnose()) {
  return {
    ok: findings.filter(f => f.level === 'ok').length,
    warn: findings.filter(f => f.level === 'warn').length,
    fail: findings.filter(f => f.level === 'fail').length,
    findings,
  };
}

/**
 * Prints the problems on boot.
 *
 * Only the problems: a healthy deployment should stay quiet, or the noise
 * trains everyone to skip the block that matters.
 */
export function reportOnBoot() {
  const { warn: warnings, fail: failures, findings } = summarise();
  const problems = findings.filter(f => f.level !== 'ok');
  if (!problems.length) {
    console.log('[config] all checks passed');
    return;
  }

  console.log('');
  console.log('─'.repeat(72));
  console.log(`  CONFIGURATION - ${failures} problem(s), ${warnings} warning(s)`);
  console.log('─'.repeat(72));
  for (const f of problems) {
    console.log(`  ${f.level === 'fail' ? '✖' : '!'}  ${f.title}`);
    if (f.detail) console.log(`     ${f.detail}`);
    if (f.fix) console.log(`     FIX: ${f.fix}`);
    console.log('');
  }
  console.log('  Note: backend/.env is git-ignored, so editing it changes nothing');
  console.log('  on a deployed server. Set these in the host\'s dashboard.');
  console.log('─'.repeat(72));
  console.log('');
}
