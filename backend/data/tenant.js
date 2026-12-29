// Which client domain, if any, the code running now is working for - and so
// which database its hiring data lives in.
//
//   v1  DATABASE_URL          our own site (ai4recruit.com): every account,
//                             licence, client domain, support query, and the
//                             hiring data of companies using our own site.
//   v2  CLIENT_DATABASE_URL   the hiring data created on client domains:
//                             assessments, students, interviews, offers, jobs.
//
// Accounts stay in v1 for client domains too. The super admin sets the licence
// there, and the licence is what turns a client's panel read-only.
//
// The context follows a request through every await (AsyncLocalStorage), so
// the store picks the database by itself and no route passes it along.

import { AsyncLocalStorage } from 'node:async_hooks';
import { primaryFrontendUrl } from '../config/env.js';

const context = new AsyncLocalStorage();

/** Runs `fn` for a client domain; with no deployment, for our own site. */
export const runForDeployment = (deployment, fn) => context.run({ client: !!deployment, deployment: deployment || null }, fn);

/** Runs `fn` against the client database for no client in particular (sweeps, erasure). */
export const runInClientDatabase = (fn) => context.run({ client: true, deployment: null }, fn);
export const runInMainDatabase = (fn) => context.run({ client: false, deployment: null }, fn);

export const inClientDatabase = () => !!context.getStore()?.client;
export const currentDeployment = () => context.getStore()?.deployment || null;

/** Where links in emails point: the client's address, or our own site. */
export const siteUrl = () => (currentDeployment()?.publicUrl || primaryFrontendUrl).replace(/\/$/, '');

// Everything not listed is platform data and stays in v1, so a key added later
// without a thought never lands in the client database by accident.
const HIRING_KEY = /^(assessments_index$|(assessment|assessments|assessment-draft|answer-image|interview|interviews|room|offer|offers|opening|openings|otp|verified|client-logins|client-ai|hiring-copy):)/;

/** True when a key holds hiring data. A lock belongs with the key it guards. */
export function isHiringKey(key) {
  return HIRING_KEY.test(String(key ?? '').replace(/^lock:/, ''));
}

/** The key a store command is about, whatever shape its arguments take. */
export function keyOf(command, args) {
  if (command === 'exec') return args[0]?.[1];            // exec(['DELIFEQ', key, ...])
  if (command === 'eval' || command === 'evalsha') return args[1]?.[0]; // eval(script, [keys], [args])
  if (command === 'scan') return args[1]?.match;
  return Array.isArray(args[0]) ? args[0][0] : args[0];
}

/**
 * One client over two databases. A hiring key read or written for a client
 * domain goes to `client`; everything else goes to `main`.
 *
 * With no client database configured such a command fails. Falling back to
 * `main` would scatter a client's students into the wrong database, where they
 * would vanish the day the setting was added.
 */
export function routeByTenant(main, client) {
  return new Proxy(main, {
    get(target, command) {
      const own = target[command];
      if (typeof own !== 'function') return own;
      return (...args) => {
        if (!inClientDatabase() || !isHiringKey(keyOf(command, args))) return own.apply(target, args);
        if (!client) {
          return Promise.reject(Object.assign(new Error('CLIENT_DATABASE_URL is not set, so client domains have no database.'), { code: 'NO_CLIENT_DATABASE' }));
        }
        return client[command](...args);
      };
    },
  });
}
