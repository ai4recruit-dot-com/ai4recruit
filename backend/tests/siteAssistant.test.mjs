/*
 * The help chat on a company's own hiring site: which question gets which
 * answer, and that it never talks about our own business.
 *
 *   npm run test:site-assistant
 *
 * No network, no database, no AI key.
 */
import { siteAssistant, SITE_CATEGORIES } from '../domain/support/siteAssistant.js';

const results = [];
const check = (label, pass, detail = '') => results.push({ label, pass: !!pass, detail });
const help = siteAssistant({ name: 'Example Company' });

for (const [question, expected] of [
  ['Which code do I need to sign in?', 'code'],
  ['The one-time code does not arrive', 'code'],
  ['I did not get the email', 'code'],
  ['OTP nahi aaya', 'code'],
  ['How do I sign in?', 'password'],
  ['Recruiter: I forgot my password', 'password'],
  ['password bhul gaya', 'password'],
  ['My assessment link does not open', 'link'],
  ['link nahi khul raha hai', 'link'],
  ['Where is my test?', 'link'],
  ['Camera or microphone problem', 'camera'],
  ['How many attempts do I get?', 'attempts'],
  ['my internet disconnected during the test', 'attempts'],
  ['How do I join the interview?', 'interview'],
  ['When will I get my result?', 'result'],
  ['How do I sign the offer?', 'offer'],
  ['Delete my data', 'data'],
  ['How can I apply for a job?', 'apply'],
  ['Why is the site read-only?', 'read-only'],
  ['I cannot create an assessment', 'read-only'],
  ['What is the capital of France?', null],
  ['', null],
]) {
  const got = help.scripted(question)?.id ?? null;
  check(`"${question}" -> ${expected || 'no scripted answer'}`, got === expected, `got ${got}`);
}

check('every suggested topic has an answer', help.topics.every(t => help.scripted(t.label)?.id), help.topics.filter(t => !help.scripted(t.label)).map(t => t.label).join());
const all = JSON.stringify([help.greeting, help.placeholder, help.fallback(), ...help.topics.map(t => help.scripted(t.label))]);
check('it speaks for the company, not for us', all.includes('Example Company') && !/ai4recruit|trial|price|₹|buy/i.test(all));
check('an unknown question goes to a person', help.fallback().escalate === true && SITE_CATEGORIES.includes('other'));

const failed = results.filter(r => !r.pass);
for (const r of results) console.log(`${r.pass ? '  ok  ' : ' FAIL '} ${r.label}${r.pass || !r.detail ? '' : `  (${r.detail})`}`);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
