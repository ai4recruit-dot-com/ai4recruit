/**
 * One-off repair for hashes copied from Upstash before migrateToPostgres.js
 * handled raw HGETALL replies: those were stored with fields "0", "1", "2"...
 * holding field, value, field, value. This turns them back into real fields.
 *
 *   node scripts/repairIndexedHashes.js --dry-run
 *   node scripts/repairIndexedHashes.js
 *
 * Only hashes whose numbered fields form a complete 0..2n-1 run are touched.
 * A real field written since (by the running app) is kept over the copied one.
 * Everything happens in one transaction. Run scripts/dbBackup.js first.
 */
import 'dotenv/config';
import pg from 'pg';
import { poolConfig } from '../data/postgres/client.js';

const schema = process.env.DATABASE_SCHEMA || 'app';
const dryRun = process.argv.includes('--dry-run');
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set.'); process.exit(1); }

const client = new pg.Client(poolConfig(process.env.DIRECT_URL || process.env.DATABASE_URL));
await client.connect();
try {
  await client.query('begin');
  const { rows: keys } = await client.query(
    `select key from ${schema}.kv_hash group by key having count(*) filter (where field ~ '^[0-9]+$') > 0`);
  let repaired = 0;
  for (const { key } of keys) {
    await client.query(`select 1 from ${schema}.kv_keys where key = $1 for update`, [key]);
    const { rows } = await client.query(
      `select field, val from ${schema}.kv_hash where key = $1 and field ~ '^[0-9]+$' order by field::int`, [key]);
    const complete = rows.length % 2 === 0 && rows.every((r, i) => Number(r.field) === i);
    if (!complete) { console.log(`skipped ${key}: numbered fields are not a complete pair list`); continue; }
    const fields = [];
    const values = [];
    for (let i = 0; i < rows.length; i += 2) { fields.push(rows[i].val); values.push(rows[i + 1].val); }
    if (!dryRun) {
      await client.query(`delete from ${schema}.kv_hash where key = $1 and field ~ '^[0-9]+$'`, [key]);
      await client.query(
        `insert into ${schema}.kv_hash (key, field, val) select $1, f, v from unnest($2::text[], $3::text[]) t(f, v)
         on conflict (key, field) do nothing`, [key, fields, values]);
    }
    repaired += 1;
    console.log(`${dryRun ? 'would repair' : 'repaired'} ${key.replace(/[^:]+@[^:]+/, '<email>')}: ${fields.length} fields`);
  }
  await client.query(dryRun ? 'rollback' : 'commit');
  console.log(`${dryRun ? 'Would repair' : 'Repaired'} ${repaired} hashes.`);
} catch (err) {
  await client.query('rollback').catch(() => {});
  throw err;
} finally {
  await client.end();
}
