// The leak check has to catch what it is there for.   node checks/leaks.test.mjs
import { findLeaks, secretsIn } from '../lib/leaks.mjs';

const secrets = secretsIn('DATABASE_URL=postgresql://u:pa%24sword9@h:5432/d\nRESEND_API_KEY=re_abcdefgh123\nPORT=5000');
const caught = {
  'a word in a comment': { 'backend/a.js': '// the super admin sets this' },
  'a header': { 'frontend/src/api.js': "h['X-Client-Domain'] = 1" },
  'a setting': { 'backend/config/env.js': 'CLIENT_DATABASE_URL' },
  'our name in code': { 'backend/a.js': "from: 'AI4RECRUIT'" },
  'our host': { 'frontend/vercel.json': 'https://api-ai4recruit.onrender.com' },
  'customer wording': { 'README.md': 'Each customer has' },
  'a file name': { 'backend/domain/deployments/x.js': 'ok' },
  'an .env file': { 'backend/.env': 'A=1' },
  'a git folder': { '.git/config': 'x' },
  'a key from .env': { 'backend/a.js': 're_abcdefgh123' },
  'a password from a connection string': { 'backend/a.js': 'pa$sword9' },
  'a private key': { 'x.txt': '-----BEGIN PRIVATE KEY-----' },
};
let failed = 0;
const say = (label, ok) => { console.log(`${ok ? '  ok  ' : ' FAIL '} ${label}`); if (!ok) failed += 1; };
for (const [label, files] of Object.entries(caught)) say(`caught: ${label}`, findLeaks(new Map(Object.entries(files)), secrets).length > 0);
say('clean code passes', !findLeaks(new Map([['backend/a.js', 'const port = 5000;'], ['backend/.env.example', 'PORT=5000']]), secrets).length);
process.exit(failed ? 1 : 0);
