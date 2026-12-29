import { redis } from '../data/store.js';

/**
 * Metering for every AI call, so the admin can see what each provider has
 * used and how much of a prepaid balance is left.
 *
 * None of the providers expose a "remaining credit" figure to an ordinary API
 * key, so the balance is ours: the admin enters what they loaded onto the
 * provider's account, and every call's tokens are priced and subtracted from
 * it. That is an estimate - the provider's own dashboard is the bill - but it
 * moves with every generation and warns before a balance actually runs out.
 * When a provider does reject a call for lack of credit, that is recorded too
 * and shown as a hard "out of credit" state.
 *
 * There is one meter for our own keys (`ourUsage`) and one for each client
 * domain that has keys of its own (clientAi.js), so their panel and ours show
 * the same figures, each about its own keys only.
 */

const MONTH_TTL_SECONDS = 400 * 24 * 3600;
const MICROS = 1_000_000;

/* ── Prices ─────────────────────────────────────────────────────────────── */

// USD per million tokens. Matched against the model name, first hit wins.
// Claude prices are Anthropic's list prices; the others are published list
// prices at the time of writing and change more often - the admin page lets
// each one be overridden, and an override always wins.
const DEFAULT_PRICES = [
  [/claude-fable-5-2|claude-mythos-5-2/i, 8, 40],
  [/claude-fable-5|claude-mythos-5/i, 10, 50],
  [/claude-opus-5-5/i, 4, 20],
  [/claude-opus-(5|4-[678])/i, 5, 25],
  [/claude-sonnet-5/i, 2, 10],
  [/claude-sonnet-4/i, 3, 15],
  [/claude-haiku-5-5/i, 0.1, 0.5],
  [/claude-haiku-4/i, 1, 5],
  [/gpt-4o-mini/i, 0.15, 0.6],
  [/gpt-4o/i, 2.5, 10],
  [/gemini-2\.5-pro/i, 1.25, 10],
  [/gemini-2\.5-flash-lite/i, 0.1, 0.4],
  [/gemini-2\.5-flash/i, 0.3, 2.5],
  [/llama-3\.3-70b/i, 0.59, 0.79],
];

function defaultPrice(model) {
  const hit = DEFAULT_PRICES.find(([re]) => re.test(String(model || '')));
  return hit ? { inputPerM: hit[1], outputPerM: hit[2] } : null;
}

function effectivePrice(provider, model, settings) {
  const override = settings.prices?.[provider];
  if (override && Number.isFinite(override.inputPerM) && Number.isFinite(override.outputPerM)) {
    return { ...override, source: 'admin' };
  }
  // Copilot is paid for by the token owner's Copilot plan (premium requests),
  // not per token, so tokens through it add nothing to the estimated spend.
  if (provider === 'copilot') return { inputPerM: 0, outputPerM: 0, source: 'plan' };
  const d = defaultPrice(model);
  return d ? { ...d, source: 'default' } : null;
}

/* ── Numbers ────────────────────────────────────────────────────────────── */

function currentMonth(d = new Date()) {
  return d.toISOString().slice(0, 7);
}

function numbers(hash) {
  const h = hash || {};
  const n = (k) => Number(h[k]) || 0;
  return {
    calls: n('calls'),
    failures: n('failures'),
    inputTokens: n('inputTokens'),
    outputTokens: n('outputTokens'),
    costUsd: n('costMicros') / MICROS,
    costMicros: n('costMicros'),
    unpricedCalls: n('unpricedCalls'),
  };
}

const MAX_USD = 1_000_000;

/* ── Settings ───────────────────────────────────────────────────────────── */

// Settings of each meter, by its prefix.
const cache = new Map();
const CACHE_MS = 15_000;
const NO_SETTINGS = { defaultProvider: '', disabled: [], budgets: {}, prices: {} };

function parse(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

/**
 * @param {string} prefix  what its keys start with: `ai` or `client-ai:<deployment id>`
 * @param {(fn: Function) => Promise} run  runs a function against the database those keys are in
 */
export function aiMeter(prefix, run = (fn) => fn()) {
  const settingsKey = `${prefix}:settings`;
  const totalsKey = (p) => `${prefix}:usage:${p}`;
  const monthKey = (p, month) => `${prefix}:usage:${p}:${month}`;
  const statusKey = (p) => `${prefix}:status:${p}`;

  async function getSettings({ fresh = false } = {}) {
    const hit = cache.get(prefix);
    if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    let value;
    try {
      const raw = parse(await run(() => redis.get(settingsKey))) || {};
      value = {
        defaultProvider: raw.defaultProvider || '',
        disabled: Array.isArray(raw.disabled) ? raw.disabled : [],
        budgets: raw.budgets && typeof raw.budgets === 'object' ? raw.budgets : {},
        prices: raw.prices && typeof raw.prices === 'object' ? raw.prices : {},
      };
    } catch (err) {
      // A Redis hiccup must not stop question generation; fall back to defaults.
      console.error('[ai] settings read failed:', err.message);
      value = hit?.value || NO_SETTINGS;
    }
    cache.set(prefix, { value, at: Date.now() });
    return value;
  }

  async function saveSettings(next) {
    await run(() => redis.set(settingsKey, JSON.stringify(next)));
    cache.set(prefix, { value: next, at: Date.now() });
    return next;
  }

  /* ── Recording ──────────────────────────────────────────────────────────── */

  /**
   * Adds one successful call to the totals. Never throws: metering failing is
   * not a reason to throw away questions that were already generated.
   */
  async function recordUsage(provider, model, usage = {}) {
    try {
      const settings = await getSettings();
      const input = Math.max(0, Math.round(usage.inputTokens || 0));
      const output = Math.max(0, Math.round(usage.outputTokens || 0));
      const price = effectivePrice(provider, model, settings);
      const costMicros = price
        ? Math.round(input * price.inputPerM + output * price.outputPerM) // tokens × $/M = micro-dollars
        : 0;

      const month = monthKey(provider, currentMonth());
      const counts = {
        calls: 1, inputTokens: input, outputTokens: output, costMicros, ...(price ? {} : { unpricedCalls: 1 }),
      };
      await run(async () => {
        const prev = parse(await redis.get(statusKey(provider))) || {};
        // Sent together: the client groups them into one trip to the database.
        await Promise.all([
          ...[totalsKey(provider), month].flatMap(key => Object.entries(counts).map(([k, n]) => redis.hincrby(key, k, n))),
          redis.set(statusKey(provider), JSON.stringify({
            ...prev,
            lastOkAt: new Date().toISOString(),
            lastModel: model || null,
            outOfCredit: false,
          })),
        ]);
        await redis.expire(month, MONTH_TTL_SECONDS);
      });
    } catch (err) {
      console.error(`[ai] usage record failed for ${provider}:`, err.message);
    }
  }

  /** Remembers the last failure, and whether it was the balance running out. */
  async function recordFailure(provider, err) {
    try {
      await run(async () => {
        const prev = parse(await redis.get(statusKey(provider))) || {};
        await Promise.all([
          redis.hincrby(totalsKey(provider), 'failures', 1),
          redis.set(statusKey(provider), JSON.stringify({
            ...prev,
            lastErrorAt: new Date().toISOString(),
            lastError: String(err?.message || err).slice(0, 300),
            outOfCredit: !!err?.outOfCredit || prev.outOfCredit === true && !err?.status,
          })),
        ]);
      });
    } catch (e) {
      console.error(`[ai] failure record failed for ${provider}:`, e.message);
    }
  }

  /* ── Reading (admin) ────────────────────────────────────────────────────── */

  /**
   * One row per provider for the admin page.
   * @param {{id:string,label:string,configured:boolean,model:string}[]} providers
   * @param {string} defaultId the provider used when nobody picks one
   */
  async function overview(providers, defaultId) {
    const settings = await getSettings({ fresh: true });
    const month = currentMonth();

    return Promise.all(providers.map(async (p) => {
      const [totalsRaw, monthRaw, statusRaw] = await run(() => Promise.all([
        redis.hgetall(totalsKey(p.id)),
        redis.hgetall(monthKey(p.id, month)),
        redis.get(statusKey(p.id)),
      ]));
      const totals = numbers(totalsRaw);
      const budget = settings.budgets[p.id];
      let balance = null;
      if (budget && Number.isFinite(budget.amountUsd)) {
        const spent = Math.max(0, totals.costMicros - (budget.baselineMicros || 0)) / MICROS;
        const remaining = budget.amountUsd - spent;
        balance = {
          amountUsd: budget.amountUsd,
          setAt: budget.setAt,
          spentUsd: spent,
          remainingUsd: remaining,
          usedPct: budget.amountUsd > 0 ? Math.min(100, (spent / budget.amountUsd) * 100) : 100,
        };
      }
      return {
        ...p,
        enabled: !settings.disabled.includes(p.id),
        isDefault: p.id === defaultId,
        price: effectivePrice(p.id, p.model, settings),
        totals,
        thisMonth: { month, ...numbers(monthRaw) },
        balance,
        status: parse(statusRaw) || {},
      };
    }));
  }

  /* ── Writing (admin) ────────────────────────────────────────────────────── */

  /**
   * Applies an admin change. Each field is optional; only what is sent changes.
   * A new balance starts counting from now, so earlier spend does not eat into it.
   */
  async function update(change, knownIds) {
    const current = await getSettings({ fresh: true });
    const next = {
      ...current,
      disabled: [...current.disabled],
      budgets: { ...current.budgets },
      prices: { ...current.prices },
    };
    const known = new Set(knownIds);

    if (change.defaultProvider !== undefined) {
      const id = String(change.defaultProvider || '');
      if (id && !known.has(id)) throw Object.assign(new Error('Unknown provider.'), { status: 400 });
      next.defaultProvider = id;
    }

    if (change.provider !== undefined) {
      const id = String(change.provider);
      if (!known.has(id)) throw Object.assign(new Error('Unknown provider.'), { status: 400 });

      if (change.enabled !== undefined) {
        next.disabled = next.disabled.filter(x => x !== id);
        if (change.enabled === false) next.disabled.push(id);
      }

      if (change.balanceUsd !== undefined) {
        if (change.balanceUsd === null || change.balanceUsd === '') {
          delete next.budgets[id];
        } else {
          const amount = Number(change.balanceUsd);
          if (!Number.isFinite(amount) || amount < 0 || amount > MAX_USD) {
            throw Object.assign(new Error('Balance must be a dollar amount between 0 and 1,000,000.'), { status: 400 });
          }
          const totals = numbers(await run(() => redis.hgetall(totalsKey(id))));
          next.budgets[id] = {
            amountUsd: Math.round(amount * 100) / 100,
            setAt: new Date().toISOString(),
            baselineMicros: totals.costMicros,
          };
        }
      }

      if (change.price !== undefined) {
        if (change.price === null) {
          delete next.prices[id];
        } else {
          const inputPerM = Number(change.price?.inputPerM);
          const outputPerM = Number(change.price?.outputPerM);
          if (![inputPerM, outputPerM].every(v => Number.isFinite(v) && v >= 0 && v <= 1000)) {
            throw Object.assign(new Error('Prices must be dollars per million tokens, between 0 and 1000.'), { status: 400 });
          }
          next.prices[id] = { inputPerM, outputPerM };
        }
      }
    }

    return saveSettings(next);
  }

  return { getSettings, recordUsage, recordFailure, overview, update };
}

/** Our own keys: the environment's, used on our site and by clients without a key. */
export const ourUsage = aiMeter('ai');
