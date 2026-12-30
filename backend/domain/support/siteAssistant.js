// The help chat on a company's own hiring site.
//
// Its visitors are that company's candidates and recruiters, so it answers
// their questions: the link in the invitation, the camera, one attempt, a
// forgotten password. Anything it does not know goes to a person.
//
// Scripted answers come first: they are right every time and need no AI key.
// The model only fills in what they do not cover, from the same facts.

import { chat, isLlmConfigured } from '../../services/llm.js';

const LEAVE = 'Leave a message';

export const SITE_CATEGORIES = ['assessment', 'interview', 'application', 'sign-in', 'technical', 'other'];

const TOPICS = [
  { id: 'link', label: 'My assessment link does not open' },
  { id: 'camera', label: 'Camera or microphone problem' },
  { id: 'attempts', label: 'How many attempts do I get?' },
  { id: 'password', label: 'Recruiter: I forgot my password' },
];

// The first pattern that matches wins, so the specific ones come first. Some
// Hinglish words are in them, because the scripted answers also work without AI.
const ANSWERS = [
  {
    id: 'read-only',
    pattern: /(read.?only|licen[cs]e|(create|invite|send|schedule).*(disabled|blocked|paused|not work)|(can.?t|cannot) (create|invite|schedule|send))/i,
    reply: 'When the site\'s licence is not running, it is read-only. Recruiters can still sign in, open every result '
      + 'and download reports, and nothing is deleted. Creating assessments, sending invitations and scheduling '
      + 'interviews start again as soon as the licence is renewed. Your administrator sees the dates on the Licence page.',
    suggestions: [LEAVE],
  },
  {
    id: 'password',
    pattern: /(password|log.?in|sign.?in).*(forgot|reset|lost|wrong|not work|problem|fail|bhul|bhool|nahi)|(forgot|reset|lost|change).*password|^(how|where|kaise|kahan)\b(?!.*\bcode\b).*(log.?in|sign.?in)/i,
    reply: 'Candidates do not need a password: open the link in your invitation email and enter the one-time code.\n\n'
      + 'Recruiters use "Forgot password?" on the sign-in page. The link in that email works once, for 10 minutes. If you ask '
      + 'again, only the newest email works. Your administrator can also set a new password for you.',
    suggestions: ['The one-time code does not arrive', LEAVE],
  },
  {
    id: 'code',
    pattern: /(otp|one.?time|verification|\bcode\b).*(arriv|receiv|get|got|come|wrong|invalid|expire|not work|email|mail|need|enter|sign.?in|log.?in|nahi|kahan)|(which|what|where).*(otp|one.?time|\bcode\b)|(not|didn.?t|never).*(receiv|get|got).*(otp|code|email|mail)/i,
    reply: 'The code goes to the same email address your invitation was sent to. It can take a minute, so check spam '
      + 'and promotions too. Then ask for a new code and use the newest one. If you typed another address, go back and enter the invited one.',
    suggestions: ['My assessment link does not open', LEAVE],
  },
  {
    id: 'camera',
    pattern: /(camera|webcam|microphone|\bmic\b|proctor|permission|face)/i,
    reply: 'Click the lock or camera icon beside the address, allow the camera and microphone for this site, then reload the page. '
      + 'Close other apps that use the camera, such as Teams or Zoom, and use an up-to-date Chrome, Edge or Firefox on a laptop or desktop.\n\n'
      + 'During the assessment the camera takes a picture now and then, and the microphone only measures how loud it is. Sound is never recorded. '
      + 'A person looks at the result, not a program.',
    suggestions: ['How many attempts do I get?', LEAVE],
  },
  {
    id: 'attempts',
    pattern: /(attempt|again|retake|re-?take|restart|second time|closed|crash|refresh|internet|disconnect|power|time.?r|time left|how long|pause)/i,
    reply: 'You have one attempt, and the timer keeps running once you begin. Keep the tab open until you have finished: '
      + 'the assessment cannot be started a second time from the link. If only the internet dropped, stay on the page and go on when it is back.\n\n'
      + 'If the tab closed or you could not finish because of a technical problem, leave a message with your name, your email and what happened. '
      + 'The hiring team decides about another attempt.',
    suggestions: [LEAVE],
  },
  {
    id: 'link',
    pattern: /(assessment|test|exam|invit|link).*(open|work|expire|invalid|start|find|receiv|get|email|mail|closed|nahi|kahan|khul)|(where|how).*(assessment|test|exam)/i,
    reply: 'Open the link from your invitation email on a laptop or desktop, and enter the email address the invitation was sent to. '
      + 'You then get a one-time code to confirm it is you.\n\n'
      + 'If the page says the assessment is not open, check the start and end time in the email. No invitation? '
      + 'It is sent only to shortlisted candidates. Check your spam folder first.',
    suggestions: ['The one-time code does not arrive', 'Camera or microphone problem', LEAVE],
  },
  {
    id: 'interview',
    pattern: /(interview|video call|join|meeting)/i,
    reply: 'Open the interview link from your email a few minutes early and allow the camera and microphone. It runs in the browser, with nothing to install. '
      + 'If the video does not connect, reload the page, or try another network such as a phone hotspot: some office networks block video calls.',
    suggestions: ['Camera or microphone problem', LEAVE],
  },
  {
    id: 'result',
    pattern: /(result|score|marks|status|selected|shortlist|rejected|feedback|when.*(hear|know))/i,
    reply: 'The hiring team reviews every assessment and writes to you by email. This chat cannot see results or the status of an application. '
      + 'You can leave a message for the team here.',
    suggestions: [LEAVE],
  },
  {
    id: 'offer',
    pattern: /(offer|sign(ing)? (the|my)|signature)/i,
    reply: 'Open the link in the offer email and confirm your email address with a one-time code. You can then read the letter, download it, and sign or decline it online.',
    suggestions: [LEAVE],
  },
  {
    id: 'data',
    pattern: /(my data|personal data|privacy|delete|erase|consent|gdpr|dpdp)/i,
    reply: 'The Privacy page says what is collected and why. To see, correct or erase your data, use "Your data" at the bottom of the home page. You get an answer by email within 90 days.',
    suggestions: [LEAVE],
  },
  {
    id: 'apply',
    pattern: /(apply|application|job|opening|vacanc|resume|\bcv\b)/i,
    reply: 'Apply through the link the company shared for the role and add your resume there. The hiring team reads every application and writes to shortlisted candidates by email.',
    suggestions: ['My assessment link does not open', LEAVE],
  },
];

const facts = (name) => `
${name} uses this site for hiring: job applications, online assessments, video interviews and offer letters.

${ANSWERS.map(a => `- ${a.reply.replace(/\s+/g, ' ')}`).join('\n')}
`.trim();

const instructions = (name, account) => `
You are the help assistant on the hiring site of ${name}. You answer candidates and recruiters.

Answer only from the FACTS below. If the answer is not there, say that you do not know and suggest leaving a message
for the team. Never guess, and never promise a result, a date, a job, a salary or another attempt.

Rules you must not break:
- Never give answers to assessment questions, or help with one that is running.
- Never ask for a password, a one-time code or bank details.
- You cannot see results, applications or accounts. Say so when asked.
- At most about 100 words, in plain sentences without headings.
- Write in the language the person wrote in. If they write Hinglish, reply in Hinglish.

${account ? `The person is signed in as a recruiter. The site is ${account.readOnly ? 'read-only at the moment' : 'fully working'}.` : 'The person is not signed in.'}

FACTS
${facts(name)}
`.trim();

/** The assistant for one company's site. */
export function siteAssistant({ name, model }) {
  return {
    categories: SITE_CATEGORIES,
    topics: TOPICS,
    greeting: `Hi! Do you need help with your assessment, an interview or signing in? Ask here, or leave a message for the ${name} team.`,
    placeholder: 'Ask about your assessment, interview…',

    scripted(question) {
      const text = String(question || '').trim();
      const hit = text && ANSWERS.find(a => a.pattern.test(text));
      return hit ? { id: hit.id, reply: hit.reply, suggestions: hit.suggestions, source: 'scripted' } : null;
    },

    async answer(messages, { account = null } = {}) {
      if (!isLlmConfigured()) return null;
      const reply = String(await chat({
        messages: [{ role: 'system', content: instructions(name, account) }, ...messages],
        model: model || undefined,
        temperature: 0.2,
        maxTokens: 400,
        timeoutMs: 25_000,
        retries: 1,
      }) || '').trim();
      return reply ? { reply, source: 'model' } : null;
    },

    fallback: () => ({
      reply: 'I do not have an answer to that. Leave a message with your email address and the team will reply.',
      suggestions: [LEAVE],
      source: 'fallback',
      escalate: true,
    }),
  };
}
