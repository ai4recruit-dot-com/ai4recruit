// Versions of the code ZIP: "2026.12.30", and "2026.12.30-2" for the second one of a day.

const parts = (version) => String(version || '').split(/[.-]/).map(Number);

/** True when `a` came after `b`. Anything comes after an unknown version. */
export function isNewer(a, b) {
  if (!a) return false;
  if (!b) return true;
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

/**
 * Where a client's copy stands against the newest code.
 *
 * @param code        setup.code of the admin API: { version, changes: [{ version, text }] }
 * @param deployment  the client domain
 * @returns {{ state: 'none' | 'current' | 'older' | 'changed', have: string|null, news: string[] }}
 */
export function codeStanding(code, deployment) {
  const { codeDownload, codeChanged } = deployment;
  const have = codeDownload?.version || null;
  const older = !!codeDownload && isNewer(code?.version, have);
  const state = codeChanged ? 'changed' : !codeDownload ? 'none' : older ? 'older' : 'current';
  const news = older ? (code?.changes || []).filter(c => isNewer(c.version, have)).map(c => c.text) : [];
  return { state, have, news };
}
