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
 */

const SETTINGS_KEY = 'ai:settings';
const totalsKey = (p) => `ai:usage:${p}`;
const monthKey = (p, month) => `ai:usage:${p}:${month}`;
const statusKey = (p) => `ai:status:${p}`;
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

export function defaultPrice(model) {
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

/* ── Settings ───────────────────────────────────────────────────────────── */

let cached = null;
let cachedAt = 0;
const CACHE_MS = 15_000;

function parse(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

export async function getAiSettings({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < CACHE_MS) return cached;
  try {
    const raw = parse(await redis.get(SETTINGS_KEY)) || {};
    cached = {
      defaultProvider: raw.defaultProvider || '',
      disabled: Array.isArray(raw.disabled) ? raw.disabled : [],
      budgets: raw.budgets && typeof raw.budgets === 'object' ? raw.budgets : {},
      prices: raw.prices && typeof raw.prices === 'object' ? raw.prices : {},
    };
  } catch (err) {
    // A Redis hiccup must not stop question generation; fall back to defaults.
    console.error('[ai] settings read failed:', err.message);
    cached = cached || { defaultProvider: '', disabled: [], budgets: {}, prices: {} };
  }
  cachedAt = Date.now();
  return cached;
}

async function saveSettings(next) {
  await redis.set(SETTINGS_KEY, JSON.stringify(next));
  cached = next;
  cachedAt = Date.now();
  return next;
}

/* ── Recording ──────────────────────────────────────────────────────────── */

function currentMonth(d = new Date()) {
  return d.toISOString().slice(0, 7);
}

/**
 * Adds one successful call to the totals. Never throws: metering failing is
 * not a reason to throw away questions that were already generated.
 */
export async function recordUsage(provider, model, usage = {}) {
  try {
    const settings = await getAiSettings();
    const input = Math.max(0, Math.round(usage.inputTokens || 0));
    const output = Math.max(0, Math.round(usage.outputTokens || 0));
    const price = effectivePrice(provider, model, settings);
    const costMicros = price
      ? Math.round(input * price.inputPerM + output * price.outputPerM) // tokens × $/M = micro-dollars
      : 0;

    const month = monthKey(provider, currentMonth());
    const p = redis.pipeline();
    for (const key of [totalsKey(provider), month]) {
      p.hincrby(key, 'calls', 1);
      p.hincrby(key, 'inputTokens', input);
      p.hincrby(key, 'outputTokens', output);
      p.hincrby(key, 'costMicros', costMicros);
      if (!price) p.hincrby(key, 'unpricedCalls', 1);
    }
    p.expire(month, MONTH_TTL_SECONDS);
    p.set(statusKey(provider), JSON.stringify({
      ...(parse(await redis.get(statusKey(provider))) || {}),
      lastOkAt: new Date().toISOString(),
      lastModel: model || null,
      outOfCredit: false,
    }));
    await p.exec();
  } catch (err) {
    console.error(`[ai] usage record failed for ${provider}:`, err.message);
  }
}

/** Remembers the last failure, and whether it was the balance running out. */
export async function recordFailure(provider, err) {
  try {
    const prev = parse(await redis.get(statusKey(provider))) || {};
    const p = redis.pipeline();
    p.hincrby(totalsKey(provider), 'failures', 1);
    p.set(statusKey(provider), JSON.stringify({
      ...prev,
      lastErrorAt: new Date().toISOString(),
      lastError: String(err?.message || err).slice(0, 300),
      outOfCredit: !!err?.outOfCredit || prev.outOfCredit === true && !err?.status,
    }));
    await p.exec();
  } catch (e) {
    console.error(`[ai] failure record failed for ${provider}:`, e.message);
  }
}

/* ── Reading (admin) ────────────────────────────────────────────────────── */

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

/**
 * One row per provider for the admin page.
 * @param {{id:string,label:string,configured:boolean,model:string}[]} providers
 * @param {string} defaultId the provider used when nobody picks one
 */
export async function usageOverview(providers, defaultId) {
  const settings = await getAiSettings({ fresh: true });
  const month = currentMonth();

  return Promise.all(providers.map(async (p) => {
    const [totalsRaw, monthRaw, statusRaw] = await Promise.all([
      redis.hgetall(totalsKey(p.id)),
      redis.hgetall(monthKey(p.id, month)),
      redis.get(statusKey(p.id)),
    ]);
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

const MAX_USD = 1_000_000;

/**
 * Applies an admin change. Each field is optional; only what is sent changes.
 * A new balance starts counting from now, so earlier spend does not eat into it.
 */
export async function updateAiSettings(change, knownIds) {
  const current = await getAiSettings({ fresh: true });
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
        const totals = numbers(await redis.hgetall(totalsKey(id)));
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
