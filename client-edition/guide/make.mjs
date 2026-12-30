// Makes overlay/SETUP-GUIDE.pdf, the setup in pictures that goes into every ZIP.
//
//   node client-edition/guide/make.mjs
//
// The pictures are in guide/pictures. To take them again: screens.mjs (the
// pages of a running copy) and drawings.mjs (folder, terminal, settings file).

import fs from 'node:fs';
import { renderDoc } from '../../backend/pdf/docPdf.js';

const picture = (name, caption, width = 1) => ({ type: 'image', data: fs.readFileSync(new URL(`pictures/${name}.png`, import.meta.url)), caption, width });
const h1 = (text) => ({ type: 'h1', text, keep: true });
const p = (text) => ({ type: 'p', text });
const steps = (...items) => ({ type: 'steps', items });

const blocks = [
  { type: 'callout', tone: 'good', label: 'Where do the licence key and the token go?', text: 'Both go into one place: the settings of the API. On your computer that is the file backend/.env. Online it is the Environment page of your hosting. They are already filled in in backend/.env.example, so for the first setup you only copy that file. They are never needed on the website, in brand.config.json or anywhere in the code.' },
  { type: 'table', labelWidth: 150, rows: [
    ['You need', 'Node.js 20 or newer (nodejs.org) and a PostgreSQL database, version 13 or newer, from any provider'],
    ['Good to have later', 'A key from one AI provider, and a Resend account for emails. You can try everything else without them'],
    ['Steps 1 to 6', 'Run it on your own computer'],
    ['Steps 7 to 9', 'Sign in, check the licence, add your team'],
    ['Steps 10 to 12', 'Go online, renew the licence, install a newer version'],
  ] },

  h1('1. Unpack the ZIP'),
  p('Right-click the ZIP and choose "Extract All". Do not work inside the ZIP. You get one folder:'),
  picture('folder', 'What is in the folder'),

  h1('2. Install the packages'),
  p('Open a terminal in that folder. On Windows, open the folder in Explorer, type cmd in the address bar and press Enter. The first line checks that Node.js is there and is version 20 or newer.'),
  picture('install', 'npm run setup installs the API and the website. It can take some minutes.', 0.82),

  h1('3. Make your settings file'),
  p('Copy the example, and make a long random text that will sign the logins.'),
  picture('env-create', 'Use the copy command for your system', 0.82),

  h1('4. Fill in the settings: database, secret, licence'),
  p('Open backend/.env in any editor. Two values are yours to fill in. The licence key and the token are already there: leave both lines exactly as they are.'),
  picture('env', 'backend/.env. The yellow lines are your licence'),
  { type: 'callout', tone: 'warn', text: 'If your database password contains @, # or /, write them as %40, %23 and %2F. Never send the .env file to anyone and never put it into Git: it holds your passwords and your licence.' },

  h1('5. Create the first admin'),
  p('Use your own email, a password of at least 8 characters and your name. The tables in the database are made at the same moment.'),
  picture('admin', 'The same command with an existing email sets a new password', 0.82),

  h1('6. Start it'),
  picture('start', 'The green line is your licence. Leave this window open while you use the site', 0.82),
  p('If a setting is missing, the API says which one and stops. Without an email account, one-time codes are printed in this window instead of being sent, so you can still try a whole assessment.'),

  h1('7. Sign in as admin'),
  p('Open http://localhost:3000/admin and use the login of step 5.'),
  picture('admin-login', 'The admin sign-in', 0.55),

  h1('8. Check the licence'),
  p('Open Licence in the menu. "Active" and your dates mean that the key and the token are right. Below you see the version of your code, and whether any file was changed.'),
  picture('licence', 'Admin, Licence'),

  h1('9. Add your team'),
  p('Open Team and create a login for every recruiter. They sign in at /login, not at /admin.'),
  picture('team', 'Admin, Team', 0.9),
  picture('recruiter', 'What a recruiter sees after signing in', 0.9),
  p('Candidates start on the home page. The Help button answers their questions, and what they leave as a message arrives under Support in the admin panel.'),
  picture('help', 'The home page with the Help chat open', 0.9),

  h1('10. Go online'),
  p('README.md, section 5, has every click for Render (the API) and Vercel (the website). Any other hosting for Node.js and static sites works the same way.'),
  steps(
    'Put your name, colour and logo into brand.config.json.',
    'Put the folder into a private Git repository. The .env files stay out of it by themselves.',
    'Create the API service. Enter the lines of backend/.env on its Environment page, the licence key and the token included.',
    'Create the website from the folder frontend, with VITE_API_URL set to the address of the API.',
    'Set FRONTEND_URL of the API to the address of the website, and restart the API.',
  ),
  picture('hosting', 'Online, the same licence lines go on the Environment page of the API service, not of the website'),

  h1('11. Renew the licence'),
  p('A reminder appears 30 days before the end. After you renew you get a small text file with a new key and a new token.'),
  steps(
    'Open backend/.env, or the Environment page of the API service.',
    'Replace both lines, LICENCE_KEY and LICENCE_TOKEN. They belong together: an old key with a new token does not work.',
    'Restart the API. The new dates are under Admin, Licence. The code stays the same.',
  ),
  picture('renew', 'Both lines, from the new file into the settings'),
  p('If the licence ends before that, nothing is deleted and nobody is locked out. The site turns read-only: everyone signs in, opens results and downloads reports, but nothing new can be created.'),
  picture('read-only', 'A recruiter after the end date', 0.9),
  picture('licence-ended', 'The admin sees the date, and the address to write to', 0.9),

  h1('12. New versions, and changing the code'),
  p('Your copy keeps working as it is. The version is the date it was made, and WHATS-NEW.md lists what each version added. When you are given a newer one:'),
  steps(
    'Make a backup: npm run db:backup',
    'Unpack the new ZIP next to the old folder.',
    'Copy these from the old folder: backend/.env, frontend/.env, brand.config.json, frontend/public/brand and frontend/src/lib/privacy.js',
    'Run npm run setup, try it, and put it online. The database stays as it is.',
  ),
  { type: 'callout', tone: 'warn', label: 'If you change the code', text: 'You may, and your licence goes on. But new versions with new features are supplied for the original code only. brand.config.json, the logo folder, the privacy text and the .env files are yours to change and do not count. Admin, Licence shows whether any other file was changed.' },

  h1('When something does not work'),
  { type: 'table', labelWidth: 190, rows: [
    ['"Missing required settings"', 'backend/.env is missing, or DATABASE_URL or JWT_SECRET is empty. Steps 3 and 4'],
    ['"could not prepare the database"', 'The database address is wrong, or the password has special characters. Step 4'],
    ['Everything is read-only', 'Copy LICENCE_KEY and LICENCE_TOKEN again, both from the same file, without spaces or line breaks, and restart the API'],
    ['"Cannot reach the server"', 'Is the API running? Online: is VITE_API_URL right, and was the website built after you set it?'],
    ['"This origin is not permitted"', 'FRONTEND_URL has to be the address in your browser, with www and https as they are there'],
    ['Port 3000 or 5000 is in use', 'Close the other program that uses it, then start again'],
  ] },
  p('README.md, section 10, has the full list.'),
];

const pdf = await renderDoc({
  title: 'Setup guide in pictures',
  subtitle: 'From the ZIP to your own running recruitment site',
  audience: 'For the person who installs it. "Example Company" stands for yours',
  blocks,
});
const file = new URL('../overlay/SETUP-GUIDE.pdf', import.meta.url);
fs.writeFileSync(file, pdf);
console.log(`SETUP-GUIDE.pdf: ${(pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length} pages, ${Math.round(pdf.length / 1024)} KB`);
