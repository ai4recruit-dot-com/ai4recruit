import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { compareDummyPassword } from '../domain/identity/password.js';
import crypto from 'crypto';
import { store } from '../data/store.js';
import { signRecruiterToken, requireAuth } from '../middleware/auth.js';
import { authLimiter, signupLimiter, rateLimit, compose } from '../middleware/rateLimit.js';
import { asyncRoute, requireEmail, requireString, badRequest, escapeHtml } from '../shared/validate.js';
import { sendEmail, emailShell, button, mailerConfigured } from '../services/mailer.js';
import { env, primaryFrontendUrl, isProd } from '../config/env.js';
import {
  readCompanyProfile, companyProfileOf, billingProfileOf, taxProfileOf,
  companyLabel, INDUSTRIES, COMPANY_SIZES,
} from '../domain/billing/customer.js';
import { accountState, subscriptionSnapshot, ACCOUNT_INACTIVE } from '../domain/billing/billingCycle.js';
import {
  signupSignals, claimKeys, isDisposableEmail, NETWORK_TRIAL_ALLOWANCE, REFUSAL_MESSAGE,
} from '../domain/identity/signupIdentity.js';
import { trialSnapshot } from '../domain/billing/trial.js';

const router = Router();

const MIN_PASSWORD = 8;
// Ten minutes.
//
// A reset link is a live credential for whatever it can still be used on,
// so its value is measured in how long a copy of it stays dangerous: a
// forwarded mail, a shared screen, a mailbox someone else has access to.
// Thirty minutes was longer than anyone needs to open an email and choose a
// password, and every extra minute was only ever an extra minute of risk.
// Asking again is one click, and doing so retires the previous link.
const RESET_TTL_SECONDS = 10 * 60;

const bodyEmail = (req) => String(req.body?.email || '').trim().toLowerCase() || null;

// Keyed by IP *and* by the address being targeted. IP alone lets a single
// address be hammered from a proxy pool - which both floods a real customer's
// inbox and grinds through reset tokens; email alone lets one machine work
// through a list. Neither figure is lower than it was, so nothing that used to
// pass now fails.
const forgotLimiter = compose(
  rateLimit({ name: 'pw-forgot', max: 5, windowSeconds: 15 * 60 }),
  rateLimit({
    name: 'pw-forgot-email',
    max: 5,
    windowSeconds: 15 * 60,
    keyFn: (req) => bodyEmail(req) || `ip:${req.ip || 'unknown'}`,
  }),
);

// The reset call carries a token rather than an email, so the second bucket is
// keyed on the token: a stolen or guessed token gets a handful of tries, not
// as many as the attacker's IP pool can supply.
const resetLimiter = compose(
  rateLimit({ name: 'pw-reset', max: 10, windowSeconds: 15 * 60 }),
  rateLimit({
    name: 'pw-reset-token',
    max: 10,
    windowSeconds: 15 * 60,
    keyFn: (req) => String(req.body?.token || '').slice(0, 64) || `ip:${req.ip || 'unknown'}`,
  }),
);

// The token travels in the URL; only its hash is ever stored, so a leaked
// database row cannot be turned back into a working reset link.
const hashResetToken = (token) =>
  crypto.createHmac('sha256', env.jwtSecret).update(String(token)).digest('hex');

function publicUser(user) {
  return {
    email: user.email,
    name: user.name,
    plan: user.plan || 'free',
    createdAt: user.createdAt,
    // The company block is what makes a signup a customer record rather than
    // just a login. All optional, so an account created before these fields
    // existed reads back with nulls instead of failing.
    ...companyProfileOf(user),
    // The billing identity, and PAN with it. This payload only ever goes to
    // the account owner (login, signup, GET/PATCH /me), which is why PAN is
    // here and absent from the admin serialiser.
    ...billingProfileOf(user),
    ...taxProfileOf(user),
    company: companyLabel(user),
    // The billing cycle, so the dashboard can warn about a renewal before it
    // becomes a lockout. Additive: every field above reads exactly as before.
    subscription: subscriptionSnapshot(user),
  };
}

// Deliberately no unauthenticated "does this user exist" endpoint. The previous
// POST /verify-user confirmed both account existence and password correctness
// without any credentials, which is a free enumeration and password-testing
// oracle. GET /me below covers the legitimate use with a token.

router.post('/signup', signupLimiter, asyncRoute(async (req, res) => {
  const name = requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const email = requireEmail(req.body.email, 'work email');
  const password = requireString(req.body.password, 'Password', { min: MIN_PASSWORD, max: 200 });
  // Optional at signup so the form stays short; the rest is filled in later
  // from Settings.
  const company = readCompanyProfile(req.body);

  if (await store.userExists(email)) {
    return res.status(409).json({ error: 'An account with this email already exists. Sign in instead.' });
  }

  // A throwaway inbox is refused outright rather than merely denied a trial.
  // The address is the only way we can ever reach this customer - every
  // invitation result, every reset link and every report goes there - so an
  // account on a mailbox that expires in ten minutes is not a customer, it is
  // a support ticket waiting to happen.
  if (isDisposableEmail(email)) {
    return res.status(400).json({
      error: 'Temporary email addresses are not accepted. Sign up with a work or personal address - '
        + 'assessment results and password resets are sent there.',
      code: 'DISPOSABLE_EMAIL',
    });
  }

  // Who this signup looks like: the inbox behind the address, the device, and
  // the network. See lib/signupIdentity.js for what each one is worth and for
  // what this deliberately does not claim to stop.
  const signals = signupSignals(req, {
    email,
    deviceFingerprint: req.body?.deviceFingerprint,
  });
  const keys = claimKeys(signals);

  const claim = await store.claimTrial(keys, { allowance: NETWORK_TRIAL_ALLOWANCE });

  const now = new Date().toISOString();
  let user;
  try {
    user = await store.saveUser({
      email,
      name,
      passwordHash: await bcrypt.hash(password, 12),
      plan: 'free',
      createdAt: now,
      // The trial clock starts at signup whether or not it was granted, so
      // "when did this account appear" and "when did its trial end" are the
      // same question for anyone reading the record later.
      trialStartedAt: now,
      trialGranted: claim.granted,
      trialRefusedOn: claim.refusedOn || null,
      trialRemindersSent: [],
      // Kept for support: enough to see why a trial was refused, and nothing
      // that could be turned back into an address or a person.
      signupSignals: {
        emailRoot: signals.emailRoot,
        ip: signals.ip,
        subnet: signals.subnet,
        device: signals.device,
        userAgent: signals.userAgent,
        at: now,
      },
      ...company,
    });
  } catch (err) {
    // The claim was taken before the account existed. If the account then
    // fails to save, give it back rather than burning this person's only
    // trial on a record nobody has.
    await store.releaseTrialClaim(keys).catch(() => {});
    throw err;
  }

  res.status(201).json({
    token: signRecruiterToken(user),
    user: publicUser(user),
    trial: trialSnapshot(user),
    // Said plainly at signup rather than discovered at the first refusal. The
    // account works either way; what differs is whether it has any days.
    ...(claim.granted
      ? {}
      : {
          trialRefused: true,
          trialMessage: REFUSAL_MESSAGE[claim.refusedOn]
            || 'A free trial has already been used. Your account is ready - choose a plan to begin.',
        }),
  });
}));

router.post('/login', authLimiter, asyncRoute(async (req, res) => {
  const email = requireEmail(req.body.email);
  const password = requireString(req.body.password, 'Password', { max: 200 });

  const user = await store.getUser(email);

  // Same message and comparable timing whether the account exists or the
  // password is wrong, so the response cannot be used to enumerate accounts.
  if (!user) {
    await compareDummyPassword(password);
    return res.status(401).json({ error: 'That email and password combination is not correct.' });
  }

  if (!(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: 'That email and password combination is not correct.' });
  }

  // The credentials are right; the account may still be switched off. Checked
  // only after the password, so this cannot be used to discover which accounts
  // are suspended without knowing their password first.
  //
  // Being switched off no longer refuses the sign-in. A deactivated account
  // signs in, reads everything it already has, and pays - paying is the whole
  // point of still letting it in, and a payment needs a session token. What it
  // cannot do is create anything, and that is enforced server-side by
  // middleware/accountStatus.js rather than by withholding the token, so the
  // rule holds for every client and not just this web app.
  //
  // A lapsed subscription is still evaluated live rather than read from a
  // flag, so an account whose grace window ended between two sweeps is
  // recorded here too.
  const state = accountState(user);

  if (!state.active && state.derived) {
    // Persist what the sweep has not caught up with yet, so the panel, the
    // dashboard and the write guard never disagree about why someone is
    // restricted.
    store.setAccountStatus(email, {
      status: ACCOUNT_INACTIVE,
      reason: state.reason,
      by: 'system',
      note: 'Grace period elapsed without a renewal payment.',
    }).catch(err => console.error(`[auth] could not suspend ${email}:`, err.message));
  }

  // The old hard lockout, kept behind INACTIVE_ALLOW_LOGIN=false for a
  // deployment that wants sign-in refused outright. Response shape unchanged.
  if (!state.active && !env.inactiveAllowLogin) {
    return res.status(403).json({
      error: state.message,
      code: 'ACCOUNT_INACTIVE',
      accountStatus: state.status,
      reason: state.reason,
      deactivatedAt: state.deactivatedAt,
      // Reactivation is an operator action by design, so the message points at
      // support rather than at a payment page that would not restore access.
      reactivation: 'admin-only',
      supportEmail: env.supportEmail,
    });
  }

  await store.updateUser(email, (u) => { u.lastLoginAt = new Date().toISOString(); });

  res.json({
    token: signRecruiterToken(user),
    user: publicUser(user),
    // Present only when the sign-in succeeded into a restricted account, so a
    // client that ignores it simply behaves as it always has. `user` already
    // carries the same facts under `subscription`; this is the flat, obvious
    // place for the screen that has to explain the restriction.
    ...(state.active ? {} : {
      account: {
        code: 'ACCOUNT_INACTIVE',
        accountStatus: state.status,
        reason: state.reason,
        message: state.message,
        deactivatedAt: state.deactivatedAt,
        // Read, and pay. Nothing else.
        readOnly: true,
        reactivation: 'admin-only',
        supportEmail: env.supportEmail,
      },
    }),
  });
}));

/** Confirms the caller's token is still good and returns fresh account state. */
router.get('/me', requireAuth, asyncRoute(async (req, res) => {
  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });
  res.json({ user: publicUser(user) });
}));

router.patch('/me', requireAuth, asyncRoute(async (req, res) => {
  // The name is the only required field; the company block is patched field by
  // field, so sending just `industry` does not blank out everything else.
  const name = req.body.name === undefined
    ? null
    : requireString(req.body.name, 'Name', { min: 2, max: 80 });
  const company = readCompanyProfile(req.body);

  if (name === null && !Object.keys(company).length) {
    throw badRequest('Send at least one field to update.');
  }

  const updated = await store.updateUser(req.user.email, (u) => {
    if (name !== null) u.name = name;
    Object.assign(u, company);
  });
  if (!updated) return res.status(404).json({ error: 'This account no longer exists.' });

  // The display name is inside the token, so a rename issues a fresh one.
  res.json({ token: signRecruiterToken(updated), user: publicUser(updated) });
}));

/** The option lists the profile form renders, so both sides agree on them. */
router.get('/profile-options', (req, res) => {
  res.json({ industries: INDUSTRIES, companySizes: COMPANY_SIZES });
});

router.post('/change-password', authLimiter, requireAuth, asyncRoute(async (req, res) => {
  const currentPassword = requireString(req.body.currentPassword, 'Current password', { max: 200 });
  const newPassword = requireString(req.body.newPassword, 'New password', { min: MIN_PASSWORD, max: 200 });

  const user = await store.getUser(req.user.email);
  if (!user) return res.status(401).json({ error: 'This account no longer exists.' });

  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw badRequest('Your current password is not correct.');
  }
  if (currentPassword === newPassword) {
    throw badRequest('Choose a password different from your current one.');
  }

  const hash = await bcrypt.hash(newPassword, 12);
  await store.updateUser(user.email, (u) => {
    u.passwordHash = hash;
    u.passwordChangedAt = new Date().toISOString();
  });

  res.json({ message: 'Password changed.' });
}));

router.post('/forgot-password', forgotLimiter, asyncRoute(async (req, res) => {
  const email = requireEmail(req.body.email);

  const user = await store.getUser(email);

  // Only do real work when the account exists, but always return the same
  // response either way. Telling the caller whether an email is registered
  // would reintroduce the account-enumeration oracle that login avoids.
  if (user) {
    const token = crypto.randomBytes(32).toString('hex');
    await store.savePasswordReset(hashResetToken(token), email, RESET_TTL_SECONDS);

    const link = `${primaryFrontendUrl}/reset-password?token=${token}`;
    const result = await sendEmail({
      to: email,
      subject: 'Reset your AI4RECRUIT password',
      html: emailShell(`
        <h2 style="margin-top:0">Reset your password</h2>
        <p>We received a request to reset the password for this account. This link is valid for 10 minutes and can be used once.</p>
        <p style="color:#6b7280;font-size:13px;margin:0 0 8px">If you ask for another link, this one stops working straight away - always use the most recent email.</p>
        ${button(link, 'Choose a new password')}
        <p style="color:#6b7280;font-size:13px;margin-top:16px">If you didn't request this, you can ignore this email - your password will not change.</p>
      `),
    });

    // Without an email provider the link is otherwise unrecoverable, so print
    // it to the server log in development. Never in the HTTP response, and
    // never in production.
    if (!result.sent && !isProd) {
      console.log(`\n[password-reset] Email is not configured. Reset link for ${email}:\n${link}\n`);
    }
  }

  res.json({
    message: 'If an account exists for that email, a reset link is on its way.',
    emailConfigured: mailerConfigured,
  });
}));

router.post('/reset-password', resetLimiter, asyncRoute(async (req, res) => {
  const token = requireString(req.body.token, 'Reset token', { max: 200 });
  const newPassword = requireString(req.body.newPassword, 'New password', { min: MIN_PASSWORD, max: 200 });

  const tokenHash = hashResetToken(token);
  const record = await store.getPasswordReset(tokenHash);
  if (!record) {
    throw badRequest('This reset link is invalid or has expired. Request a new one.');
  }

  const user = await store.getUser(record.email);
  if (!user) {
    await store.clearPasswordReset(tokenHash);
    throw badRequest('This reset link is no longer valid. Request a new one.');
  }

  const hash = await bcrypt.hash(newPassword, 12);
  await store.updateUser(user.email, (u) => {
    u.passwordHash = hash;
    u.passwordChangedAt = new Date().toISOString();
  });

  // Single use: the token is destroyed the moment it succeeds.
  await store.clearPasswordReset(tokenHash);

  // Sign the user straight in so they don't bounce back to a login form.
  res.json({ token: signRecruiterToken(user), user: publicUser(user) });
}));

export default router;
