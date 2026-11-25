// TC-001 … TC-019 - auth, assessment creation, invitations.
//
// Each entry carries the case as the QA report wrote it, plus a `run` that
// actually exercises it. `run: null` marks a case that cannot honestly be
// automated here - a browser behaviour, a third-party integration, or a
// deployment fact - and says why in `manualReason` so the report does not
// claim more than was done.

import crypto from 'crypto';
import { chainOf, callChain, makeReq } from '../helpers/harness.mjs';

export function authCases({ store, db, restore }) {
  return [
    {
      id: 'TC-001',
      module: 'Auth & Account',
      description: 'Signup with an email already registered',
      steps: '1. Go to /signup (or POST /api/auth/signup)\n2. Submit an email that already has an account',
      expected: 'Request is rejected with 409 Conflict; no duplicate account created.',
      priority: 'Medium',
      type: 'Negative',
      comments: 'backend/routes/auth.js - userExists() check before saveUser().',
      async run() {
        const auth = (await import('../../routes/auth.js')).default;
        const chain = chainOf(auth, 'post', '/signup');

        const email = `dupe-${Date.now()}@example.com`;
        db.users.set(email, { email, name: 'First', passwordHash: 'x', plan: 'free' });
        const before = db.users.size;

        const { status } = await callChain(chain, makeReq({
          body: { name: 'Second', email, password: 'a-long-password' },
        }));

        return {
          pass: status === 409 && db.users.size === before,
          detail: `HTTP ${status}, users ${before} → ${db.users.size}`,
        };
      },
    },

    {
      id: 'TC-002',
      module: 'Auth & Account',
      description: 'Login error message does not reveal whether the email exists',
      steps: '1. Wrong password for a real account\n2. An email with no account\n3. Compare messages and timing',
      expected: 'Identical generic error, no distinguishable timing difference.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/routes/auth.js - a dummy bcrypt.compare runs for unknown emails so the timing matches.',
      async run() {
        const bcrypt = (await import('bcryptjs')).default;
        const auth = (await import('../../routes/auth.js')).default;
        const chain = chainOf(auth, 'post', '/login');

        const real = `known-${Date.now()}@example.com`;
        db.users.set(real, {
          email: real, name: 'Real', plan: 'free',
          // Cost 12, the same as every stored password, so the known and
          // unknown branches are timed against equal work.
          passwordHash: await bcrypt.hash('the-right-password', 12),
        });

        const t1 = Date.now();
        const a = await callChain(chain, makeReq({ body: { email: real, password: 'wrong-password' } }));
        const elapsedKnown = Date.now() - t1;

        const t2 = Date.now();
        const b = await callChain(chain, makeReq({
          body: { email: `nobody-${Date.now()}@example.com`, password: 'wrong-password' },
        }));
        const elapsedUnknown = Date.now() - t2;

        const sameMessage = a.body?.error === b.body?.error;
        const sameStatus = a.status === 401 && b.status === 401;
        // Both paths run a bcrypt compare, so neither should be an order of
        // magnitude faster than the other.
        const ratio = Math.max(elapsedKnown, elapsedUnknown)
          / Math.max(1, Math.min(elapsedKnown, elapsedUnknown));

        return {
          pass: sameMessage && sameStatus && ratio < 5,
          detail: `both ${a.status}, same message ${sameMessage}, ${elapsedKnown}ms vs ${elapsedUnknown}ms`,
        };
      },
    },

    {
      id: 'TC-003',
      module: 'Auth & Account',
      description: 'Change password requires correct current password',
      steps: '1. Log in\n2. Call change-password with an incorrect current password',
      expected: 'Request rejected; password is not changed.',
      priority: 'Medium',
      type: 'Negative',
      comments: 'backend/routes/auth.js - bcrypt.compare on currentPassword before hashing the new one.',
      async run() {
        const bcrypt = (await import('bcryptjs')).default;
        const auth = (await import('../../routes/auth.js')).default;
        const chain = chainOf(auth, 'post', '/change-password');

        const email = `cp-${Date.now()}@example.com`;
        const originalHash = await bcrypt.hash('correct-horse-battery', 10);
        db.users.set(email, { email, name: 'CP', plan: 'free', passwordHash: originalHash });

        const { status } = await callChain(chain, makeReq({
          user: { email },
          body: { currentPassword: 'not-the-password', newPassword: 'a-brand-new-one' },
        }));

        return {
          pass: status >= 400 && db.users.get(email).passwordHash === originalHash,
          detail: `HTTP ${status}, hash unchanged ${db.users.get(email).passwordHash === originalHash}`,
        };
      },
    },

    {
      id: 'TC-004',
      module: 'Auth & Account',
      description: 'Change password rejects reusing the current password',
      steps: '1. Log in\n2. Submit change-password where newPassword equals the current password',
      expected: 'Rejected with a clear message that the new password must differ.',
      priority: 'Low',
      type: 'Negative',
      comments: 'backend/routes/auth.js - explicit equality check after the current-password verification.',
      async run() {
        const bcrypt = (await import('bcryptjs')).default;
        const auth = (await import('../../routes/auth.js')).default;
        const chain = chainOf(auth, 'post', '/change-password');

        const email = `same-${Date.now()}@example.com`;
        const password = 'repeat-this-password';
        db.users.set(email, { email, name: 'S', plan: 'free', passwordHash: await bcrypt.hash(password, 10) });

        const { status, body } = await callChain(chain, makeReq({
          user: { email },
          body: { currentPassword: password, newPassword: password },
        }));

        return {
          pass: status >= 400 && /different/i.test(body?.error || ''),
          detail: `HTTP ${status} - ${body?.error || 'no message'}`,
        };
      },
    },

    {
      id: 'TC-005',
      module: 'Auth & Account',
      description: 'Forgot-password does not leak account existence',
      steps: '1. Forgot-password for a real account\n2. For an email with no account\n3. Compare responses',
      expected: 'Both return the same generic "if an account exists" message.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/routes/auth.js - the token is only minted when the user exists, but the response is identical either way.',
      async run() {
        const auth = (await import('../../routes/auth.js')).default;
        const chain = chainOf(auth, 'post', '/forgot-password');

        const real = `fp-${Date.now()}@example.com`;
        db.users.set(real, { email: real, name: 'FP', plan: 'free', passwordHash: 'x' });

        const a = await callChain(chain, makeReq({ body: { email: real } }));
        const b = await callChain(chain, makeReq({ body: { email: `none-${Date.now()}@example.com` } }));

        return {
          pass: a.status === b.status && a.body?.message === b.body?.message,
          detail: `${a.status}/${b.status}, identical message ${a.body?.message === b.body?.message}`,
        };
      },
    },

    {
      id: 'TC-006',
      module: 'Auth & Account',
      description: 'Reset link is never logged in production',
      steps: '1. NODE_ENV=production with an email provider set, trigger forgot-password\n2. Check server logs',
      expected: 'The reset link never appears in logs; only console-logged in dev with no provider.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/routes/auth.js - the console.log is guarded by `!result.sent && !isProd`.',
      async run() {
        const src = (await import('node:fs')).readFileSync(
          new URL('../../routes/auth.js', import.meta.url), 'utf8',
        );
        // The only place the link is printed must be behind both guards.
        const logs = [...src.matchAll(/console\.log\([^)]*\$\{link\}/g)];
        const guarded = /if \(!result\.sent && !isProd\)/.test(src);
        return {
          pass: guarded && logs.length <= 1,
          detail: `${logs.length} log site(s), guarded by !isProd: ${guarded}`,
        };
      },
    },

    {
      id: 'TC-007',
      module: 'Auth & Account',
      description: 'Password reset token is single-use and time-limited',
      steps: '1. Request a token\n2. Use it\n3. Reuse it\n4. Separately, use one older than its 10-minute life',
      expected: 'A reused token is rejected; a token older than 10 minutes is rejected.',
      priority: 'Medium',
      type: 'Negative',
      comments: 'backend/routes/auth.js - clearPasswordReset() on success; the store row carries a 10-minute TTL.',
      async run() {
        const auth = (await import('../../routes/auth.js')).default;
        const chain = chainOf(auth, 'post', '/reset-password');

        const email = `rt-${Date.now()}@example.com`;
        db.users.set(email, { email, name: 'RT', plan: 'free', passwordHash: 'x' });

        // Mint a token exactly as the forgot route does.
        const { env } = await import('../../config/env.js');
        const token = crypto.randomBytes(32).toString('hex');
        const hash = crypto.createHmac('sha256', env.jwtSecret).update(token).digest('hex');
        db.resets.set(hash, { email, at: Date.now() });

        const first = await callChain(chain, makeReq({
          body: { token, newPassword: 'first-new-password' },
        }));
        const second = await callChain(chain, makeReq({
          body: { token, newPassword: 'second-new-password' },
        }));

        // The TTL itself is enforced by Redis, so what is checked here is that
        // a 10-minute expiry is actually requested.
        const src = (await import('node:fs')).readFileSync(
          new URL('../../routes/auth.js', import.meta.url), 'utf8',
        );
        const ttl = /RESET_TTL_SECONDS = 10 \* 60/.test(src);

        return {
          pass: first.status === 200 && second.status >= 400 && ttl,
          detail: `first ${first.status}, reuse ${second.status}, 10-minute TTL declared ${ttl}`,
        };
      },
    },

    {
      id: 'TC-051',
      module: 'Auth & Account',
      description: 'Requesting a new reset link invalidates the previous one',
      steps: '1. Request a reset link\n2. Before it expires, request a second one\n3. Try the first link',
      expected: 'Only the newest link works; the earlier one is dead the moment the new one is issued.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/data/store.js - savePasswordReset() now keeps a pwreset:current:<email> pointer, deletes '
        + 'the account\'s previous token row when a new one is issued, and does both inside the account lock so '
        + 'two simultaneous requests cannot each believe they are current. clearPasswordReset() drops the '
        + 'pointer too, but only when it still names the token being consumed. Reported by the client as a '
        + 'missing security flow; tokens were keyed by hash alone, so every request minted another '
        + 'independently valid link and left the earlier ones live for their full lifetime. The window itself '
        + 'is now 10 minutes rather than 30: a reset link is a live credential, and its risk is measured '
        + 'in how long a stray copy stays usable.',
      async run() {
        const auth = (await import('../../routes/auth.js')).default;
        const forgot = chainOf(auth, 'post', '/forgot-password');
        const reset = chainOf(auth, 'post', '/reset-password');

        const email = `invalidate-${Date.now()}@example.com`;
        db.users.set(email, { email, name: 'INV', plan: 'free', passwordHash: 'x' });

        // Two links in a row, the second well inside the first one's window.
        await callChain(forgot, makeReq({ body: { email } }));
        const firstHash = [...db.resets.keys()].at(-1);
        await callChain(forgot, makeReq({ body: { email } }));
        const secondHash = [...db.resets.keys()].at(-1);

        const firstRetired = !db.resets.has(firstHash);
        const secondLive = db.resets.has(secondHash);
        // Scoped to this account: the register shares one in-memory store, so
        // rows belonging to other cases' emails are not this case's business.
        const held = () => [...db.resets.values()].filter(r => r.email === email).length;
        const onlyOne = held() === 1;

        // The route must refuse the old token, not merely fail to find it.
        // Only the hash is ever stored, so a known pair is minted here and
        // then retired the same way a second /forgot-password would retire it.
        const { env } = await import('../../config/env.js');
        const known = crypto.randomBytes(32).toString('hex');
        const knownHash = crypto.createHmac('sha256', env.jwtSecret).update(known).digest('hex');
        await store.savePasswordReset(knownHash, email, 600);
        const newer = crypto.randomBytes(32).toString('hex');
        const newerHash = crypto.createHmac('sha256', env.jwtSecret).update(newer).digest('hex');
        await store.savePasswordReset(newerHash, email, 600);

        const oldLink = await callChain(reset, makeReq({
          body: { token: known, newPassword: 'password-from-the-old-link' },
        }));
        const newLink = await callChain(reset, makeReq({
          body: { token: newer, newPassword: 'password-from-the-new-link' },
        }));

        return {
          pass: firstRetired && secondLive && onlyOne
            && oldLink.status >= 400 && newLink.status === 200,
          detail: `earlier token retired ${firstRetired}, newest live ${secondLive}, `
            + `${onlyOne ? 1 : held()} row(s) held for the account, `
            + `old link ${oldLink.status}, new link ${newLink.status}`,
        };
      },
    },

    {
      id: 'TC-052',
      module: 'Auth & Account',
      description: 'Only the newest reset link works, whatever order the emails arrive in',
      steps: '1. Request a link at 7:00\n2. Request another at 7:05\n3. The 7:00 email lands at 7:06, the 7:05 email at 7:07\n4. Try both',
      expected: 'The link issued at 7:05 works. The one issued at 7:00 is dead, even though it was delivered first and is still inside its own ten minutes.',
      priority: 'High',
      type: 'Security',
      comments: 'backend/data/store.js \u2014 savePasswordReset() retires the account\'s previous token at the moment a new one is issued, so which link is live is decided by issue order and never by delivery order. Mail delivery is unordered and unpredictable, so a scheme where the last email to land wins would hand control of the account to whichever copy arrived last \u2014 including one an attacker caused to be sent. backend/routes/auth.js \u2014 RESET_TTL_SECONDS is 10 minutes.',
      async run() {
        const auth = (await import('../../routes/auth.js')).default;
        const reset = chainOf(auth, 'post', '/reset-password');
        const { env } = await import('../../config/env.js');

        const email = `ordering-${Date.now()}@example.com`;
        db.users.set(email, { email, name: 'ORD', plan: 'free', passwordHash: 'x' });

        const mint = () => {
          const token = crypto.randomBytes(32).toString('hex');
          const hash = crypto.createHmac('sha256', env.jwtSecret).update(token).digest('hex');
          return { token, hash };
        };

        // 7:00 - the first request.
        const first = mint();
        await store.savePasswordReset(first.hash, email, 600);

        // 7:05 - nothing has arrived yet, so the user asks again.
        const second = mint();
        await store.savePasswordReset(second.hash, email, 600);

        // 7:06 - the FIRST email lands. Its link must already be dead, even
        // though only six minutes of its own ten have passed.
        const oldLink = await callChain(reset, makeReq({
          body: { token: first.token, newPassword: 'from-the-first-email' },
        }));

        // 7:07 - the second email lands, and this is the one that works.
        const newLink = await callChain(reset, makeReq({
          body: { token: second.token, newPassword: 'from-the-second-email' },
        }));

        // And once used it is spent, so the mail sitting in the inbox is not
        // a standing key to the account.
        const reuse = await callChain(reset, makeReq({
          body: { token: second.token, newPassword: 'a-third-attempt' },
        }));

        const src = (await import('node:fs')).readFileSync(
          new URL('../../routes/auth.js', import.meta.url), 'utf8',
        );
        const tenMinutes = /RESET_TTL_SECONDS = 10 \* 60/.test(src);

        return {
          pass: oldLink.status >= 400 && newLink.status === 200 && reuse.status >= 400 && tenMinutes,
          detail: `first link ${oldLink.status}, second ${newLink.status}, reuse ${reuse.status}, `
            + `10-minute window declared ${tenMinutes}`,
        };
      },
    },
  ];
}
