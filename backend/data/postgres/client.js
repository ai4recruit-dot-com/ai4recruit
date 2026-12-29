// Connects the app's existing Redis client (@upstash/redis) to PostgreSQL.
//
// @upstash/redis accepts a custom "requester": instead of POSTing each command
// to Upstash's REST API, it hands the command to us and we run it in Postgres
// (see schema.js). The client keeps doing what it always did - serialising
// values, parsing JSON on the way back, batching concurrent calls into one
// pipeline - so every caller in the app is unchanged.

import pg from 'pg';
import { schemaSql } from './schema.js';

const RETRYABLE = new Set([
  'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN',
  '57P01', // admin shutdown
  '57P02', // crash shutdown
  '57P03', // cannot connect now
  '08000', '08003', '08006', '08001', '08004', // connection exceptions
]);

const isRetryable = (err) =>
  RETRYABLE.has(err?.code) || /Connection terminated|connection timeout|timeout exceeded when trying to connect/i.test(err?.message || '');

// Command errors raised by our SQL (WRONGTYPE, ERR ...) are Redis replies, not
// failures of the database itself.
const isCommandError = (err) => err?.code === 'P0001';

/**
 * Builds pg pool settings from a postgres:// URL. Drops `pgbouncer=true`, which
 * only means something to Prisma, and turns TLS on for hosted databases.
 */
export function poolConfig(url, extra = {}) {
  const u = new URL(url);
  u.searchParams.delete('pgbouncer');
  const local = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
  const sslmode = u.searchParams.get('sslmode');
  u.searchParams.delete('sslmode');
  return {
    connectionString: u.toString(),
    ssl: local || sslmode === 'disable' ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 10_000,
    // Opening a connection takes eight or nine trips to the database, a command
    // one. Closed after 30 seconds, the next click paid over a second for it.
    idleTimeoutMillis: 10 * 60_000,
    keepAlive: true, // notices sooner that a connection died, for example while the computer slept
    keepAliveInitialDelayMillis: 30_000,
    statement_timeout: 20_000,
    query_timeout: 25_000,
    ...extra,
  };
}

// Connections kept open and in use between requests, so a page finds one ready.
const WARM_CONNECTIONS = 3;

const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

/**
 * @param {object} o
 * @param {string} o.url        runtime connection (Supabase transaction pooler)
 * @param {string} [o.setupUrl] connection for creating tables (session pooler); defaults to url
 * @param {string} [o.schema]   Postgres schema holding the tables
 * @param {number} [o.max]      pool size
 */
export function createPostgresRequester({ url, setupUrl, schema = 'app', max = 10 }) {
  // allowExitOnIdle: a script using the store can finish without closing it.
  const pool = new pg.Pool(poolConfig(url, { max, min: Math.min(WARM_CONNECTIONS, max), allowExitOnIdle: true }));
  // An idle client dropped by the pooler must not crash the process.
  pool.on('error', (err) => console.error('[db] idle connection error:', err.message));

  const exec = `select ${schema}.exec($1::text[]) as r`;
  const execMany = `select ${schema}.exec_many($1::jsonb) as r`;

  async function query(sql, params, attempts = 3) {
    let lastErr;
    for (let i = 0; i < attempts; i++) {
      try {
        return await pool.query(sql, params);
      } catch (err) {
        lastErr = err;
        if (!isRetryable(err) || i === attempts - 1) throw err;
        await new Promise(r => setTimeout(r, (i + 1) * 150));
      }
    }
    throw lastErr;
  }

  // Tables and functions are created (or updated) once per process, before the
  // first command. An advisory lock keeps two servers starting together from
  // racing each other.
  // A failed attempt is forgotten, so the next command tries again: one slow
  // connection at boot must not break every command until a restart.
  let preparing = null;
  const prepare = () => {
    preparing ??= (async () => {
      const setup = new pg.Client(poolConfig(setupUrl || url, { statement_timeout: 60_000, query_timeout: 90_000 }));
      await setup.connect();
      try {
        await setup.query(`begin; select pg_advisory_xact_lock(hashtext('ai4recruit:schema:${schema}')); ${schemaSql(schema)} commit;`);
      } finally {
        await setup.end().catch(() => {});
      }
    })().catch((err) => {
      preparing = null;
      console.error('[db] could not prepare the database:', err.message);
      throw err;
    });
    return preparing;
  };
  const keepWarm = () => prepare()
    .then(() => Promise.all(Array.from({ length: Math.min(WARM_CONNECTIONS, max) }, () => pool.query('select 1'))))
    .catch(() => {});
  keepWarm();
  const warm = setInterval(keepWarm, 60_000);
  warm.unref?.();

  // Expired keys already read as missing; this only frees their space.
  const sweep = setInterval(() => {
    prepare().then(() => pool.query(`select ${schema}.purge_expired()`)).catch(() => {});
  }, 10 * 60 * 1000);
  sweep.unref?.();

  return {
    pool,
    get ready() { return prepare(); },
    async request(req) {
      await prepare();
      const path = req.path || [];
      if (path[0] === 'pipeline' || path[0] === 'multi-exec') {
        const cmds = (req.body || []).map(cmd => cmd.map(text));
        const { rows } = await query(execMany, [JSON.stringify(cmds)]);
        return rows[0].r;
      }
      try {
        const { rows } = await query(exec, [(req.body || []).map(text)]);
        return { result: rows[0].r };
      } catch (err) {
        if (isCommandError(err)) return { error: err.message };
        throw err;
      }
    },
    async close() {
      clearInterval(sweep);
      clearInterval(warm);
      await pool.end();
    },
  };
}
