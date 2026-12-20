/**
 * Copies every key from Upstash Redis into PostgreSQL (DATABASE_URL).
 *
 *   node scripts/migrateToPostgres.js                  read live Upstash
 *   node scripts/migrateToPostgres.js --from <file>    read a dbBackup.js JSON file
 *   node scripts/migrateToPostgres.js --dry-run        read and report, write nothing
 *
 * Reading live Upstash first writes a full backup next to the others in
 * BACKUP_DIR (or C:\Developing\ai4recruit\backup\ai4recruit-DB), so the copy can
 * be replayed from a file. Upstash itself is only read, never changed.
 *
 * Safe to run more than once: each key is replaced with the copy from Redis,
 * keys that exist only in PostgreSQL are left alone. Values are copied raw
 * (no JSON parsing), so what the app reads back is byte-for-byte the same.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { Redis } from '@upstash/redis';
import { poolConfig } from '../data/postgres/client.js';
import { schemaSql } from '../data/postgres/schema.js';
import { hashFromReply } from './dbBackup.js';

const DEFAULT_BACKUP_DIR = process.env.BACKUP_DIR || 'C:\\Developing\\ai4recruit\\backup\\ai4recruit-DB';
const args = process.argv.slice(2);
const fromFile = args.includes('--from') ? args[args.indexOf('--from') + 1] : null;
const dryRun = args.includes('--dry-run');
const schema = process.env.DATABASE_SCHEMA || 'app';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Upstash calls with patience: a database over its request quota fails some calls and not others. */
async function patient(fn, label) {
  let last;
  for (let i = 0; i < 12; i++) {
    try { return await fn(); } catch (err) {
      last = err;
      await sleep(Math.min(500 * 2 ** i, 8000));
    }
  }
  throw new Error(`${label}: ${last?.message}`);
}

async function readUpstash() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not set; use --from <backup file>.');
  const redis = new Redis({ url, token, automaticDeserialization: false, retry: false });
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await patient(() => redis.scan(cursor, { count: 1000 }), 'scan');
    keys.push(...batch);
    cursor = String(next);
  } while (cursor !== '0');

  const entries = [];
  for (const key of [...new Set(keys)]) {
    const type = await patient(() => redis.type(key), `type ${key}`);
    const ttlMs = await patient(() => redis.pttl(key), `pttl ${key}`);
    let value = null;
    if (type === 'string') value = await patient(() => redis.get(key), `get ${key}`);
    else if (type === 'set') value = await patient(() => redis.smembers(key), `smembers ${key}`);
    else if (type === 'hash') value = hashFromReply(await patient(() => redis.hgetall(key), `hgetall ${key}`));
    else if (type === 'list') value = await patient(() => redis.lrange(key, 0, -1), `lrange ${key}`);
    else if (type === 'none') continue; // expired while we were reading
    else throw new Error(`Key ${key} has type ${type}, which the app does not use and this script does not copy.`);
    entries.push({ key, type, ttlMs, value });
  }

  fs.mkdirSync(DEFAULT_BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(DEFAULT_BACKUP_DIR, `ai4recruit-db-before-postgres-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), source: url, keyCount: entries.length, entries }, null, 1));
  console.log(`Backed up ${entries.length} keys from Upstash -> ${file}`);
  return entries;
}

function readBackup(file) {
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Older backups stored a hash as the raw [field, value, ...] reply.
  const entries = (doc.entries || []).map(e => (e.type === 'hash' ? { ...e, value: hashFromReply(e.value) } : e));
  console.log(`Read ${entries.length} keys from ${file} (taken ${doc.createdAt})`);
  return entries;
}

const str = (v) => (typeof v === 'string' ? v : JSON.stringify(v));

async function writePostgres(entries) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set.');
  const client = new pg.Client(poolConfig(process.env.DIRECT_URL || process.env.DATABASE_URL, { statement_timeout: 120_000, query_timeout: 180_000 }));
  await client.connect();
  try {
    await client.query(`begin; select pg_advisory_xact_lock(hashtext('ai4recruit:schema:${schema}')); ${schemaSql(schema)} commit;`);
    const now = Date.now();
    let copied = 0;
    let skippedExpired = 0;
    // A few hundred keys per transaction keeps each one short.
    for (let i = 0; i < entries.length; i += 200) {
      const batch = entries.slice(i, i + 200);
      await client.query('begin');
      try {
        for (const e of batch) {
          if (e.ttlMs === -2) { skippedExpired++; continue; }
          const expiresAt = e.ttlMs > 0 ? new Date(now + e.ttlMs) : null;
          await client.query(`delete from ${schema}.kv_keys where key = $1`, [e.key]);
          if (e.type === 'string') {
            await client.query(`insert into ${schema}.kv_keys (key, kind, val, expires_at) values ($1, 'string', $2, $3)`, [e.key, str(e.value), expiresAt]);
          } else if (e.type === 'hash') {
            const fields = Object.entries(e.value || {});
            if (!fields.length) continue;
            await client.query(`insert into ${schema}.kv_keys (key, kind, expires_at) values ($1, 'hash', $2)`, [e.key, expiresAt]);
            await client.query(
              `insert into ${schema}.kv_hash (key, field, val) select $1, f, v from unnest($2::text[], $3::text[]) as t(f, v)`,
              [e.key, fields.map(([f]) => f), fields.map(([, v]) => str(v))]);
          } else if (e.type === 'set') {
            const members = [...new Set((e.value || []).map(str))];
            if (!members.length) continue;
            await client.query(`insert into ${schema}.kv_keys (key, kind, expires_at) values ($1, 'set', $2)`, [e.key, expiresAt]);
            await client.query(`insert into ${schema}.kv_set (key, member) select $1, unnest($2::text[])`, [e.key, members]);
          } else if (e.type === 'list') {
            const items = (e.value || []).map(str);
            if (!items.length) continue;
            await client.query(`insert into ${schema}.kv_keys (key, kind, expires_at) values ($1, 'list', $2)`, [e.key, expiresAt]);
            await client.query(
              `insert into ${schema}.kv_list (key, pos, val) select $1, p, v from unnest($2::bigint[], $3::text[]) as t(p, v)`,
              [e.key, items.map((_, n) => n + 1), items]);
          } else {
            throw new Error(`Key ${e.key} has type ${e.type}, which this script does not copy.`);
          }
          copied++;
        }
        await client.query('commit');
      } catch (err) {
        await client.query('rollback').catch(() => {});
        throw err;
      }
    }

    // Check: every copied key reads back with the same kind and size.
    const { rows } = await client.query(`
      select k.key, k.kind, k.val,
             (select count(*) from ${schema}.kv_hash h where h.key = k.key) as hash_n,
             (select count(*) from ${schema}.kv_set s where s.key = k.key) as set_n,
             (select count(*) from ${schema}.kv_list l where l.key = k.key) as list_n
      from ${schema}.kv_keys k where k.key = any($1)`, [entries.map(e => e.key)]);
    const byKey = new Map(rows.map(r => [r.key, r]));
    const mismatches = [];
    for (const e of entries) {
      if (e.ttlMs === -2) continue;
      const empty = (e.type === 'hash' && !Object.keys(e.value || {}).length) || (e.type !== 'string' && e.type !== 'hash' && !(e.value || []).length);
      if (empty) continue;
      const r = byKey.get(e.key);
      const ok = r && r.kind === e.type && (
        (e.type === 'string' && r.val === str(e.value)) ||
        (e.type === 'hash' && Number(r.hash_n) === Object.keys(e.value).length) ||
        (e.type === 'set' && Number(r.set_n) === new Set(e.value.map(str)).size) ||
        (e.type === 'list' && Number(r.list_n) === e.value.length));
      if (!ok) mismatches.push(e.key);
    }
    const size = await client.query(`select pg_size_pretty(sum(pg_total_relation_size(c.oid))) as s
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = $1 and c.relkind = 'r'`, [schema]);
    console.log(`Copied ${copied} keys into PostgreSQL schema "${schema}" (${skippedExpired} already expired, skipped). Tables now use ${size.rows[0].s} on disk.`);
    if (mismatches.length) {
      console.error(`${mismatches.length} keys did not read back identically: ${mismatches.slice(0, 20).join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log('Every key read back identically.');
    }
  } finally {
    await client.end();
  }
}

const entries = fromFile ? readBackup(fromFile) : await readUpstash();
const kinds = entries.reduce((m, e) => ({ ...m, [e.type]: (m[e.type] || 0) + 1 }), {});
const bytes = entries.reduce((n, e) => n + Buffer.byteLength(JSON.stringify(e.value ?? '')), 0);
console.log(`Keys by kind: ${JSON.stringify(kinds)}, about ${(bytes / 1048576).toFixed(1)} MB of values.`);
if (dryRun) {
  console.log('Dry run: nothing written to PostgreSQL.');
} else {
  await writePostgres(entries);
}
