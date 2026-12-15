/**
 * Full snapshot of the database to a JSON file: PostgreSQL when DATABASE_URL
 * is set, otherwise the older Upstash Redis database.
 *
 *   node scripts/dbBackup.js [outputDir]
 *
 * Default output dir: BACKUP_DIR env, else ../../backup/ai4recruit-DB next to the repo.
 * Every key is stored raw (no JSON parsing) with its type and remaining TTL,
 * so scripts/dbRestore.js can put the database back exactly as it was.
 *
 * Run this BEFORE any bulk delete. scripts/dbPruneTestData.js calls it itself.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Redis } from '@upstash/redis';
import dotenv from 'dotenv';
import { createPostgresRequester } from '../data/postgres/client.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, '..', '.env') });

export const DEFAULT_BACKUP_DIR =
  process.env.BACKUP_DIR || path.resolve(here, '..', '..', '..', '..', 'backup', 'ai4recruit-DB');

/** Where rawRedis() reads from, for the backup file's `source` field. */
export const backupSource = () => (process.env.DATABASE_URL
  ? `postgres:${process.env.DATABASE_SCHEMA || 'app'}`
  : process.env.UPSTASH_REDIS_REST_URL);

/**
 * A hash as { field: value }. Raw HGETALL replies are a flat
 * [field, value, field, value] list; backups taken before this fix stored that
 * list as it was, so restore and migrate read both shapes through here.
 */
export function hashFromReply(value) {
  if (!Array.isArray(value)) return value || {};
  const out = {};
  for (let i = 0; i + 1 < value.length; i += 2) out[String(value[i])] = value[i + 1];
  return out;
}

export function rawRedis() {
  if (process.env.DATABASE_URL) {
    const client = new Redis(createPostgresRequester({
      url: process.env.DATABASE_URL,
      setupUrl: process.env.DIRECT_URL || process.env.DATABASE_URL,
      schema: process.env.DATABASE_SCHEMA || 'app',
      max: 4,
    }));
    // Values exactly as stored, without JSON parsing.
    client.opts = { automaticDeserialization: false };
    return client;
  }
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN missing in backend/.env');
  return new Redis({ url, token, automaticDeserialization: false });
}

async function scanAll(redis) {
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await redis.scan(cursor, { count: 1000 });
    keys.push(...batch);
    cursor = String(next);
  } while (cursor !== '0');
  return keys;
}

async function dumpKey(redis, key) {
  const type = await redis.type(key);
  const ttl = await redis.pttl(key); // -1 = no expiry, -2 = gone
  let value;
  switch (type) {
    case 'string': value = await redis.get(key); break;
    case 'set':    value = await redis.smembers(key); break;
    // Read raw, HGETALL comes back as a flat [field, value, ...] list.
    case 'hash':   value = hashFromReply(await redis.hgetall(key)); break;
    case 'list':   value = await redis.lrange(key, 0, -1); break;
    case 'zset':   value = await redis.zrange(key, 0, -1, { withScores: true }); break;
    default:       value = null;
  }
  return { key, type, ttlMs: ttl, value };
}

export async function backupDatabase(outDir = DEFAULT_BACKUP_DIR, label = 'full') {
  const redis = rawRedis();
  fs.mkdirSync(outDir, { recursive: true });
  const keys = await scanAll(redis);
  const entries = [];
  for (let i = 0; i < keys.length; i += 20) {
    entries.push(...await Promise.all(keys.slice(i, i + 20).map(k => dumpKey(redis, k))));
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(outDir, `ai4recruit-db-${label}-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({
    createdAt: new Date().toISOString(),
    source: backupSource(),
    keyCount: entries.length,
    entries,
  }, null, 1));
  return { file, keyCount: entries.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  backupDatabase(process.argv[2] || DEFAULT_BACKUP_DIR)
    .then(({ file, keyCount }) => console.log(`Backed up ${keyCount} keys -> ${file}`))
    .catch((e) => { console.error('Backup failed:', e.message); process.exit(1); });
}
