// The constant-time arm of the login path.
//
// Login answers unknown emails and wrong passwords identically, which keeps
// the *message* from enumerating accounts. But the work behind the two answers
// has to match as well, or the clock leaks what the wording hides.
//
// The dummy compare used to run against a hand-written placeholder that only
// looked like a bcrypt hash. bcrypt could not parse it, so it returned false
// without hashing anything: an unknown email answered in about 5ms while a
// real account with a wrong password took about 180ms. That is a reliable
// oracle — anyone can classify an address as registered or not from response
// time alone, at whatever rate the limiter allows, and no message change would
// have closed it.
//
// So the placeholder is a real hash at the real cost factor now, and the
// unknown-email path does the same amount of work as the known one.
import bcrypt from 'bcryptjs';

/** Cost factor for every password this app stores. */
export const BCRYPT_COST = 12;

// Hashed once at import, of a value nobody can present: the compare against it
// always fails, and always takes as long as a genuine one. Generated at boot
// rather than hard-coded so the cost factor above is the single source of
// truth for how much work a login does.
const DUMMY_HASH = bcrypt.hashSync(
  `no-such-password:${Math.random().toString(36)}`,
  BCRYPT_COST,
);

/**
 * Burns the same time a real password check would, and always fails.
 *
 * Call this on the no-such-account branch so that branch is
 * indistinguishable from a wrong password by timing.
 */
export async function compareDummyPassword(password) {
  return bcrypt.compare(typeof password === 'string' ? password : '', DUMMY_HASH);
}
