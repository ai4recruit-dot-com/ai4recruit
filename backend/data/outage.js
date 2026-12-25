// What the background jobs say while the database cannot be reached: after the
// computer wakes from sleep, when the internet drops, or during a restart of
// the database. One line when it starts, a reminder every five minutes, and one
// line when it is back, instead of the same error every few seconds.

const REMIND_MS = 5 * 60 * 1000;
const CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE',
  'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', '57P01', '57P02', '57P03']);

let since = 0;
let lastSaid = 0;

export const isUnreachable = (err) => CODES.has(err?.code)
  || /getaddrinfo|ENOTFOUND|Connection terminated|connection timeout|timeout exceeded when trying to connect|Query read timeout/i.test(err?.message || '');

/** Logs a failed background read. Returns true when the database was out of reach. */
export function reportBackgroundError(label, err, now = Date.now()) {
  if (!isUnreachable(err)) {
    console.error(`${label}:`, err.message);
    return false;
  }
  if (!since) since = now;
  if (!lastSaid || now - lastSaid >= REMIND_MS) {
    lastSaid = now;
    console.warn(`[db] The database cannot be reached (${err.message}). Check the internet connection. Trying again on its own.`);
  }
  return true;
}

/** Called after a background read that worked. */
export function reportDatabaseBack(now = Date.now()) {
  if (!since) return;
  console.log(`[db] Connected again after ${Math.max(1, Math.round((now - since) / 1000))} seconds.`);
  since = 0;
  lastSaid = 0;
}
