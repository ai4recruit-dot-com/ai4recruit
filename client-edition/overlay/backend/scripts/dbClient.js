import 'dotenv/config';
import { Redis } from '@upstash/redis';
import { env, assertEnv } from '../config/env.js';
import { createPostgresRequester } from '../data/postgres/client.js';

/** The database, with every value exactly as it is stored. */
export function rawDatabase() {
  assertEnv();
  const db = new Redis(createPostgresRequester({
    url: env.databaseUrl, setupUrl: env.directUrl || env.databaseUrl, schema: env.databaseSchema, max: 4,
  }));
  db.opts = { automaticDeserialization: false };
  return db;
}

/** A hash as { field: value }. It is read as a flat [field, value, ...] list. */
export function asObject(value) {
  if (!Array.isArray(value)) return value || {};
  const out = {};
  for (let i = 0; i + 1 < value.length; i += 2) out[String(value[i])] = value[i + 1];
  return out;
}
