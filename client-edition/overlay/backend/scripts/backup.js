// Saves the whole database to one JSON file.
//
//   npm run db:backup                 saves to the backups folder of the project
//   npm run db:backup -- D:/backups   saves to another folder
//
// The file holds personal data of candidates. Keep it somewhere safe.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rawDatabase, asObject } from './dbClient.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(process.argv[2] || path.join(here, '../../backups'));

const READ = {
  string: (db, key) => db.get(key),
  set: (db, key) => db.smembers(key),
  hash: async (db, key) => asObject(await db.hgetall(key)),
  list: (db, key) => db.lrange(key, 0, -1),
  zset: (db, key) => db.zrange(key, 0, -1, { withScores: true }),
};

try {
  const db = rawDatabase();
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await db.scan(cursor, { count: 1000 });
    keys.push(...batch);
    cursor = String(next);
  } while (cursor !== '0');

  const entries = [];
  for (let i = 0; i < keys.length; i += 20) {
    entries.push(...await Promise.all(keys.slice(i, i + 20).map(async (key) => {
      const [type, ttlMs] = await Promise.all([db.type(key), db.pttl(key)]);
      return { key, type, ttlMs, value: READ[type] ? await READ[type](db, key) : null };
    })));
  }

  fs.mkdirSync(outDir, { recursive: true });
  const createdAt = new Date().toISOString();
  const file = path.join(outDir, `backup-${createdAt.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ createdAt, keyCount: entries.length, entries }, null, 1));
  console.log(`Saved ${entries.length} records to ${file}`);
  process.exit(0);
} catch (err) {
  console.error('Backup failed:', err.message);
  process.exit(1);
}
