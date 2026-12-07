// Which skills can be tested with a code challenge.
//
// A code challenge is a programming exercise whose answer runs against test
// cases. That suits "Python" or "SQL"; it means nothing for "CRM leadership" or
// "Vehicle finance", and handing a marketing candidate an algorithm puzzle only
// tells the recruiter the form let them do something silly. So the Code
// challenge option is offered per skill, only where it fits.
//
// Three sources, cheapest first:
//   1. Word lists. Programming languages and frameworks are obviously codeable;
//      sales, finance, leadership and the like obviously are not.
//   2. Earlier answers, kept in Redis, so a skill is asked about once.
//   3. The AI, for whatever the lists do not settle, all unknown skills of a
//      request in one call.
// With no AI available, an unsettled skill counts as not codeable: offering a
// code challenge for a skill nobody could vouch for is the mistake this guards
// against.

import { redis } from '../../data/store.js';
import { chat, parseJsonResponse, isLlmConfigured } from '../../services/llm.js';

const CACHE_KEY = 'skill:codeable';
const CACHE_TTL_SECONDS = 180 * 24 * 3600;
const MAX_NAME = 60;
export const MAX_SKILLS_PER_CHECK = 12;

// Matched against the lowercased skill name. Word boundaries are hand-rolled
// because names carry symbols (C++, C#, .NET, Node.js).
const CODE_PATTERNS = [
  /(^|[^a-z])(javascript|typescript|ecmascript|js|ts|node(\.?js)?|deno|react(\.?js)?|react native|angular(js)?|vue(\.?js)?|next(\.?js)?|nuxt|svelte|express(\.?js)?|nest(\.?js)?|jquery)([^a-z]|$)/,
  /(^|[^a-z])(python|django|flask|fastapi|pandas|numpy|pyspark|java|spring( boot)?|kotlin|scala|groovy|golang|rust|ruby( on rails)?|rails|php|laravel|symfony|perl|swift|swiftui|objective-c|dart|flutter|elixir|erlang|haskell|clojure|lua|matlab|julia|fortran|cobol|solidity|assembly language|verilog|vhdl)([^a-z]|$)/,
  /(^|[^a-z0-9])(c\+\+|c#|\.net|asp\.net|dotnet|f#|vb\.net)([^a-z0-9]|$)/,
  /(^|[^a-z])c( programming| language)?$/,
  /(^|[^a-z])(sql|mysql|postgres(ql)?|t-sql|pl\/sql|sqlite|nosql|mongodb|database\w*)([^a-z]|$)/,
  /(^|[^a-z])(bash|shell scripting|powershell scripting|unix scripting)([^a-z]|$)/,
  /\b(data structures?|algorithms?|dsa|competitive programming|coding|programming|software (development|engineering)|backend development|frontend development|full[- ]?stack development|web development|api development|oop|object[- ]oriented)\b/,
];

// Code words used in a sense that has nothing to do with writing software.
const NOT_CODE_EXCEPTIONS = [
  /\b(medical|clinical|icd|cpt|billing|diagnosis) coding\b/,
  /\bswift (payments?|messag\w*|transfers?|code)\b/,
  /\b(tv|radio|event|program(me)?) programming\b/,
];

const NOT_CODE_PATTERNS = [
  /\b(marketing|seo|sem|branding|advertis\w*|social media|content writing|copywriting|public relations|pr)\b/,
  /\b(sales|business development|account management|customer (service|success|support|relationship\w*|experience)|crm|client relations?|retention)\b/,
  /\b(finance|financial|accounting|audit\w*|tax\w*|banking|loans?|lending|credit|insurance|treasury|budget\w*|payroll|vehicle\w*|automobile|underwriting|collections?)\b/,
  /\b(leadership|stakeholder\w*|team building|people management|team management|supervision|coaching|mentoring)\b/,
  /\b(communication\w*|negotiation|presentation skills|interpersonal|soft skills|teamwork|time management|english|hindi|language proficiency)\b/,
  /\b(compliance|regulatory|legal|governance|risk management|polic(y|ies)|labou?r laws?|kyc|aml)\b/,
  /\b(human resources|hr|recruit\w*|talent acquisition|hiring|onboarding)\b/,
  /\b(procurement|supply chain|logistics|inventory|warehous\w*|purchasing|vendor\w*)\b/,
  /\b(graphic design|ui\/ux design|ux design|ui design|visual design|illustration|photography|video editing|figma|photoshop|canva)\b/,
  /\b(ms office|microsoft office|excel|ms word|powerpoint|tally|data entry|typing)\b/,
  /\b(digital transformation|change management|project management|product management|agile coaching|scrum master)\b/,
];

export function normaliseSkill(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, MAX_NAME);
}

/** true / false when the word lists decide it, null when they do not. */
export function keywordVerdict(name) {
  const n = normaliseSkill(name);
  if (!n) return false;
  if (NOT_CODE_EXCEPTIONS.some(re => re.test(n))) return false;
  // Programming wins over a business word: "SQL for finance" is still SQL.
  if (CODE_PATTERNS.some(re => re.test(n))) return true;
  if (NOT_CODE_PATTERNS.some(re => re.test(n))) return false;
  return null;
}

async function readCache(names) {
  if (!names.length) return {};
  try {
    const values = await redis.hmget(CACHE_KEY, ...names);
    // Upstash returns an object keyed by field, or an array, depending on version.
    const out = {};
    names.forEach((n, i) => {
      const v = Array.isArray(values) ? values[i] : values?.[n];
      if (v === '1' || v === 1 || v === true) out[n] = true;
      else if (v === '0' || v === 0 || v === false) out[n] = false;
    });
    return out;
  } catch {
    return {};
  }
}

export async function rememberVerdicts(verdicts) {
  const entries = Object.entries(verdicts).filter(([n]) => n);
  if (!entries.length) return;
  try {
    await redis.hset(CACHE_KEY, Object.fromEntries(entries.map(([n, v]) => [n, v ? '1' : '0'])));
    await redis.expire(CACHE_KEY, CACHE_TTL_SECONDS);
  } catch { /* a cache miss next time is all this costs */ }
}

async function askAi(names) {
  const raw = await chat({
    messages: [
      {
        role: 'system',
        content: [
          'You decide which job skills can be assessed with a hands-on coding exercise:',
          'the candidate writes a program or query that is run against test cases.',
          'codeable = true for programming languages, frameworks, libraries, SQL and',
          'databases, data structures and algorithms, scripting, and software engineering',
          'skills whose work product is code.',
          'codeable = false for everything else: business, sales, marketing, finance,',
          'management, leadership, operations, communication, compliance, HR, design,',
          'and tools used without writing code (Excel, CRM software, Figma).',
          'Reply with JSON only: {"skills":[{"name":"<as given>","codeable":true}]}',
        ].join('\n'),
      },
      { role: 'user', content: `Skills:\n${names.map(n => `- ${n}`).join('\n')}` },
    ],
    temperature: 0,
    maxTokens: 400,
    jsonMode: true,
    retries: 1,
    timeoutMs: 30_000,
  });
  const parsed = parseJsonResponse(raw, 'object');
  const out = {};
  for (const item of Array.isArray(parsed?.skills) ? parsed.skills : []) {
    const n = normaliseSkill(item?.name);
    if (names.includes(n)) out[n] = item.codeable === true;
  }
  return out;
}

/**
 * Decides, for each skill name, whether a code challenge fits it.
 *
 * @param {string[]} skillNames
 * @returns {Promise<Record<string, boolean>>} keyed by the normalised name
 */
export async function classifySkills(skillNames) {
  const names = [...new Set((skillNames || []).map(normaliseSkill).filter(Boolean))].slice(0, MAX_SKILLS_PER_CHECK);
  const result = {};
  const unknown = [];

  for (const n of names) {
    const v = keywordVerdict(n);
    if (v === null) unknown.push(n);
    else result[n] = v;
  }
  if (!unknown.length) return result;

  const cached = await readCache(unknown);
  Object.assign(result, cached);
  const ask = unknown.filter(n => !(n in cached));
  if (!ask.length) return result;

  let answered = {};
  if (isLlmConfigured()) {
    try {
      answered = await askAi(ask);
      await rememberVerdicts(answered);
    } catch (err) {
      console.warn('[skill-codeable] AI check failed:', err.message);
    }
  }
  for (const n of ask) result[n] = answered[n] === true;
  return result;
}

/** One skill. */
export async function isCodeable(name) {
  const n = normaliseSkill(name);
  return (await classifySkills([n]))[n] === true;
}
