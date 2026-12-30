// Draws the pictures for SETUP-GUIDE.pdf that are not pages of the site: the
// folder, the terminal, the settings file. Every value in them is made up.
//
//   GUIDE_PICTURES=<folder> node <browser tool>/browser.mjs about:blank --script client-edition/guide/drawings.mjs

const OUT = process.env.GUIDE_PICTURES;

const CSS = `
  * { box-sizing: border-box; margin: 0; }
  body { background: #fff; font-family: "Segoe UI", system-ui, sans-serif; color: #111827; }
  #pic { width: 1200px; padding: 0; }
  .win { border-radius: 14px; overflow: hidden; border: 1px solid #d1d5db; }
  .bar { display: flex; align-items: center; gap: 9px; padding: 13px 20px; background: #eef1f5; border-bottom: 1px solid #d1d5db; font-size: 19px; color: #4b5563; }
  .bar i { width: 13px; height: 13px; border-radius: 50%; background: #c4cad4; }
  .bar b { font-weight: 600; margin-left: 10px; color: #1f2937; }
  .term { background: #0f172a; color: #cbd5e1; padding: 24px 28px; font: 21px/1.62 Consolas, monospace; white-space: pre-wrap; }
  .term u { text-decoration: none; color: #7dd3fc; } .term b { color: #fff; font-weight: 400; } .term s { text-decoration: none; color: #86efac; }
  .row { display: grid; grid-template-columns: 340px 1fr; padding: 13px 26px; font-size: 21px; border-top: 1px solid #eef0f3; }
  .row:first-child { border-top: 0; } .row span { color: #4b5563; } .row b { font-weight: 600; } .row.hot { background: #fff7d6; }
  .edit { display: grid; grid-template-columns: 58px 1fr 330px; font: 20px/1.5 Consolas, monospace; background: #fff; }
  .edit > * { padding: 5px 12px; min-height: 40px; } .edit .n { color: #9ca3af; text-align: right; background: #f8fafc; }
  .edit .c { color: #6b7280; } .edit .v { color: #0f766e; } .edit .hot { background: #fff1b8; }
  .edit .t { font: 600 18px/1.6 "Segoe UI", sans-serif; color: #92400e; } .edit .t.g { color: #166534; }
  .env { display: grid; grid-template-columns: 330px 1fr; } .env > * { padding: 12px 22px; font: 20px/1.4 Consolas, monospace; border-top: 1px solid #eef0f3; }
  .env .h { font: 600 18px "Segoe UI", sans-serif; color: #6b7280; background: #f8fafc; border-top: 0; } .env .hot { background: #fff1b8; }
  .two { display: grid; grid-template-columns: 1fr 90px 1fr; align-items: center; } .arrow { text-align: center; font-size: 54px; color: #1f3ae0; }
  .small { font: 18px/1.65 Consolas, monospace; padding: 18px 20px; white-space: pre; } .small mark { background: #fff1b8; }
`;
const win = (title, body) => `<div class="win"><div class="bar"><i></i><i></i><i></i><b>${title}</b></div>${body}</div>`;
const term = (title, text) => win(title, `<div class="term">${text}</div>`);
const KEY = '7K2M-Q9XD-4TRP-....-....-....-....-....';
const TOKEN = 'eyJjb21wYW55IjoiRXhhbXBsZSBDb21wYW55....';

const line = (n, code, note = '', cls = '') => `<div class="n">${n}</div><div class="${cls}">${code}</div><div class="t ${cls}">${note}</div>`;

const PICTURES = {
  folder: win('example-company-recruitment', [
    ['SETUP-GUIDE.pdf', 'this guide', 1], ['README.md', 'every setting, going online, problems and answers'],
    ['brand.config.json', 'your name, colour, logo and texts'], ['backend', 'the API. Your settings and licence go in here, in the file .env', 1],
    ['frontend', 'the website'], ['LICENSE.txt', 'what you may do with the code'], ['WHATS-NEW.md', 'what each version added'],
    ['package.json, scripts', 'the commands used below'],
  ].map(([name, what, hot]) => `<div class="row ${hot ? 'hot' : ''}"><b>${name}</b><span>${what}</span></div>`).join('')),

  install: term('Terminal, in the unpacked folder', `<u>&gt;</u> <b>node -v</b>
v22.12.0

<u>&gt;</u> <b>npm run setup</b>
added 268 packages
added 180 packages`),

  'env-create': term('Terminal', `<u>Windows</u>
<u>&gt;</u> <b>copy backend\\.env.example backend\\.env</b>
        1 file(s) copied.

<u>Mac or Linux</u>
<u>$</u> <b>cp backend/.env.example backend/.env</b>

<u>A long random text for JWT_SECRET</u>
<u>&gt;</u> <b>node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"</b>
<s>c41f0e8a2b....  copy the whole line</s>`),

  env: win('backend / .env', `<div class="edit">
    ${line(14, '<span class="c"># PostgreSQL</span>')}
    ${line(15, 'DATABASE_URL=<span class="v">postgresql://user:password@host:5432/postgres</span>', '1. Paste your database address')}
    ${line(18, '<span class="c"># A long random text that signs logins</span>')}
    ${line(20, 'JWT_SECRET=<span class="v">c41f0e8a2b....</span>', '2. Paste the random text')}
    ${line(22, '<span class="c"># Your licence</span>')}
    ${line(24, `LICENCE_KEY=<span class="v">${KEY}</span>`, 'Licence key: already filled in', 'hot g')}
    ${line(25, `LICENCE_TOKEN=<span class="v">${TOKEN}</span>`, 'Token: already filled in', 'hot g')}
    ${line(29, 'FRONTEND_URL=<span class="v">http://localhost:3000</span>', 'Fine as it is for a first try')}
  </div>`),

  admin: term('Terminal', `<u>&gt;</u> <b>npm run create-admin -- admin@example.com "a strong password" "Asha Mehta"</b>
<s>Admin admin@example.com created. Sign in at /admin/login on your website.</s>`),

  start: term('Terminal', `<u>&gt;</u> <b>npm run dev</b>
[start] Example Company API is running on port 5000 (development)
<s>[start] Licence: active until 2027-12-29</s>
[start] Website: http://localhost:3000

  VITE ready
  Local:   http://localhost:3000/`),

  hosting: win('Your hosting, API service, Environment', `<div class="env">
    <div class="h">Key</div><div class="h">Value</div>
    <div>NODE_ENV</div><div>production</div>
    <div>DATABASE_URL</div><div>postgresql://user:password@host:5432/postgres</div>
    <div>JWT_SECRET</div><div>c41f0e8a2b....</div>
    <div class="hot">LICENCE_KEY</div><div class="hot">${KEY}</div>
    <div class="hot">LICENCE_TOKEN</div><div class="hot">${TOKEN}</div>
    <div>FRONTEND_URL</div><div>https://careers.example.com</div>
    <div>PUBLIC_API_URL</div><div>https://api.example.com</div>
  </div>`),

  renew: `<div class="two">
    ${win('The file you get when you renew', `<div class="small"><mark>LICENCE_KEY=M4TW-8HZC-....-....</mark>
<mark>LICENCE_TOKEN=eyJjb21wYW55Ij....</mark></div>`)}
    <div class="arrow">&rarr;</div>
    ${win('backend / .env', `<div class="small">JWT_SECRET=c41f0e8a2b....
<mark>LICENCE_KEY=M4TW-8HZC-....-....</mark>
<mark>LICENCE_TOKEN=eyJjb21wYW55Ij....</mark>
FRONTEND_URL=https://careers....</div>`)}
  </div>`,
};

export default async function run(page) {
  await page.setViewportSize({ width: 1240, height: 900 });
  for (const [name, html] of Object.entries(PICTURES)) {
    await page.setContent(`<style>${CSS}</style><div id="pic">${html}</div>`);
    await page.locator('#pic').screenshot({ path: `${OUT}/${name}.png` });
  }
  return Object.keys(PICTURES);
}
