/*
 * Sample job-description PDFs, for trying the autofill on /recruiter/new.
 *
 *   npm run jd:samples                 -> writes to your Downloads folder
 *   node backend/scripts/sampleJds.mjs "D:/somewhere/else"
 *
 * These are real text-layer PDFs, not pictures of text. The uploader reads a
 * JD with pdfjs in the browser, which can only extract characters a PDF
 * actually contains - a scan or a design export with the text converted to
 * outlines gives nothing back, which is the case the "paste the text instead"
 * fallback exists for. PDFKit writes genuine text, so these exercise the real
 * path.
 *
 * The set is chosen to show different behaviours, not just to be four JDs:
 * one states the experience and one deliberately does not, one is junior and
 * one senior, and the last has almost no technical content at all. Between
 * them a demo can show the draft filling in, the "we guessed this" flag, the
 * difficulty leaning with seniority, and the graceful failure.
 */
import PDFDocument from 'pdfkit';
import { createWriteStream, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pdfSafe } from '../domain/billing/invoice.js';

const JDS = [
  {
    file: 'JD_Senior_Frontend_Engineer.pdf',
    shows: 'the ordinary case - everything stated, nothing to guess',
    company: 'Northwind Retail Technology',
    title: 'Senior Frontend Engineer',
    location: 'Bengaluru · Hybrid, 3 days in office',
    body: [
      ['About the role',
        'We are looking for a Senior Frontend Engineer to own the customer-facing web application used by '
        + 'over two million shoppers a month. You will work alongside two other frontend engineers, a '
        + 'designer and a product manager, and you will be the person the team looks to on questions of '
        + 'frontend architecture.'],
      ['Experience',
        'We are looking for 6 to 8 years of professional frontend experience, including at least three '
        + 'years working on a single large React codebase. Candidates who have led a migration or a major '
        + 'refactor will be at an advantage.'],
      ['What you will work with', null],
      ['· React',
        'Our application is a large single-page React app. You should be comfortable with hooks, context, '
        + 'state management at scale, and know why a component re-renders when it does.'],
      ['· TypeScript',
        'The whole codebase is TypeScript in strict mode. Generics, discriminated unions and sensible API '
        + 'typing are day-to-day work, not occasional.'],
      ['· CSS and responsive layout',
        'Modern CSS - flexbox, grid, container queries. We support everything from a 320px phone to a wide '
        + 'desktop, and the layout is expected to hold at every size.'],
      ['· Testing',
        'React Testing Library and Playwright. We expect the engineer who writes a feature to write the '
        + 'tests that hold it in place.'],
      ['· Web performance',
        'Core Web Vitals are a product metric here, not an engineering one. Bundle budgets, lazy loading '
        + 'and measuring before optimising.'],
      ['Responsibilities',
        'Design and build features end to end. Review your colleagues\' work. Keep the design system '
        + 'honest. Take part in the on-call rotation for frontend incidents, roughly one week in six.'],
      ['Nice to have',
        'Experience with Next.js, with accessibility to WCAG 2.1 AA, or with running A/B tests in '
        + 'production.'],
    ],
  },

  {
    file: 'JD_Backend_Node_Developer.pdf',
    shows: 'a mid-level backend role, several skills including SQL',
    company: 'Meridian Health Systems',
    title: 'Backend Developer (Node.js)',
    location: 'Pune · Remote-first',
    body: [
      ['About the role',
        'Meridian builds scheduling and records software used by hospital groups across India. We are '
        + 'hiring a backend developer to work on the appointments service - the part of the platform that '
        + 'decides who can be seen, when, and by whom.'],
      ['Experience',
        'Around 3 years of backend development experience. This is a mid-level role: you will own features '
        + 'and be trusted with them, but you will not be expected to set the architecture on your own.'],
      ['Core requirements', null],
      ['· Node.js and Express',
        'Our services are Node with Express. You should understand the event loop well enough to know why '
        + 'a slow synchronous call in a request handler hurts everybody, not just that caller.'],
      ['· PostgreSQL',
        'Schema design, indexing, and writing queries you can explain the plan of. A good deal of our '
        + 'correctness lives in the database rather than in application code, deliberately.'],
      ['· REST API design',
        'Versioning, idempotency, sensible status codes, and errors a client can actually act on.'],
      ['· Redis',
        'Caching and distributed locks. We use Redis to make concurrent writes safe, so understanding what '
        + 'is and is not atomic matters.'],
      ['· AWS',
        'ECS, S3 and CloudWatch. You do not need to be an infrastructure specialist, but you should be '
        + 'able to read a dashboard and find your own service in it.'],
      ['Responsibilities',
        'Build and maintain services in the appointments domain. Write integration tests. Take part in '
        + 'design reviews. Investigate production issues in your own area.'],
      ['About us',
        'We are forty people, about half of them engineers. Healthcare software fails in ways that matter, '
        + 'so we move carefully and we write things down.'],
    ],
  },

  {
    file: 'JD_Data_Analyst_no_experience_stated.pdf',
    shows: 'no years anywhere - watch the draft flag yearsOfExperience as guessed',
    company: 'Lumen Consumer Insights',
    title: 'Data Analyst',
    location: 'Mumbai · On-site',
    body: [
      ['The role',
        'Lumen runs consumer research for FMCG brands. Our analysts turn survey data, panel data and point '
        + 'of sale extracts into the answer a client actually asked for. You will sit with the research '
        + 'team and work directly with the people who commissioned the study.'],
      ['What the job involves',
        'Pulling and cleaning data, building the analysis, and presenting it. Roughly a third of the week '
        + 'is writing SQL, a third is analysis, and a third is explaining the result to someone who does '
        + 'not work in data.'],
      ['Skills we need', null],
      ['· SQL',
        'This is the centre of the job. Joins, window functions, aggregation, and enough care to know when '
        + 'a join has quietly duplicated your rows.'],
      ['· Python',
        'pandas for analysis, and enough scripting to automate the parts of a study that repeat every '
        + 'wave.'],
      ['· Excel',
        'Clients receive Excel. Pivot tables, lookups and models that someone else can open and follow.'],
      ['· Data visualisation',
        'Tableau or Power BI. A chart that answers the question rather than showing off the data.'],
      ['· Statistics',
        'Significance testing, sampling and weighting. You should be able to say out loud why a difference '
        + 'between two segments is or is not real.'],
      ['Who we are looking for',
        'Someone careful, who checks their own numbers before anyone else has to, and who can be told '
        + 'their analysis is wrong without taking it personally. Prior FMCG or market research exposure is '
        + 'welcome but not required.'],
      ['Why this is a good job',
        'Small team, real clients, and your work is read by people who make decisions with it.'],
    ],
  },

  {
    file: 'JD_Junior_QA_Engineer.pdf',
    shows: 'an entry-level role - the difficulty split should lean easy',
    company: 'Cobalt Logistics Software',
    title: 'Junior QA Engineer',
    location: 'Hyderabad · On-site',
    body: [
      ['About the role',
        'This is a first or second job in testing. You will join a QA team of five and work on the freight '
        + 'tracking product. You will be paired with a senior tester for your first three months and we do '
        + 'not expect you to arrive knowing everything.'],
      ['Experience',
        '0 to 2 years. Fresh graduates with a genuine interest in testing are welcome to apply.'],
      ['What you will need', null],
      ['· Manual testing',
        'Writing test cases from a requirement, running them, and raising a defect report somebody can act '
        + 'on without coming back to ask you what you meant.'],
      ['· SQL basics',
        'SELECT, JOIN and WHERE, enough to check that what the screen shows is what the database holds.'],
      ['· API testing',
        'Postman. Sending a request, reading the response, and telling the difference between a bug in the '
        + 'API and a bug in your request.'],
      ['· Test automation',
        'Some exposure to Selenium or Cypress. You will be taught properly once you are here; we are '
        + 'looking for interest rather than depth.'],
      ['Responsibilities',
        'Test new features before release. Maintain the regression suite. Reproduce and document customer '
        + 'issues. Join the release sign-off call.'],
      ['What we offer',
        'Structured onboarding, a mentor, and a training budget. Freight software is unglamorous and '
        + 'enormous, and there is a great deal to learn in it.'],
    ],
  },

  {
    file: 'JD_Edge_Case_Company_Overview_Only.pdf',
    shows: 'almost no technical content - the draft should refuse gracefully, not crash',
    company: 'Harbourline Group',
    title: 'Join Our Growing Team',
    location: 'Multiple locations',
    body: [
      ['Who we are',
        'Harbourline Group has been a trusted name for over twenty-five years. Founded on the belief that '
        + 'people come first, we have grown from a small family business into a respected organisation '
        + 'with a presence across the region.'],
      ['Our values',
        'Integrity. Excellence. Teamwork. Innovation. These are not words on a wall for us - they are how '
        + 'we do business every single day, with every single client.'],
      ['Why work with us',
        'We offer a competitive package, a supportive environment and genuine opportunities for growth. '
        + 'Our people stay with us because they are valued, and because the work is meaningful.'],
      ['What we are looking for',
        'A motivated self-starter with excellent communication skills and a positive attitude. You should '
        + 'be a team player who thrives in a fast-paced environment and is passionate about delivering '
        + 'results.'],
      ['How to apply',
        'Send us your CV and a short note about yourself. We review every application and aim to respond '
        + 'within two weeks.'],
    ],
  },
];

/* ── Layout ──────────────────────────────────────────────────────────── */

const PAGE_M = 56;
const CONTENT_W = 595 - PAGE_M * 2;

function render(jd, path) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: PAGE_M, size: 'A4' });
    const stream = createWriteStream(path);
    doc.pipe(stream);

    let chars = 0;
    const write = (text, opts = {}) => {
      const { size = 10, font = 'Helvetica', colour = '#1f2937', gap = 8 } = opts;
      const safe = pdfSafe(text);
      chars += safe.length;
      doc.fontSize(size).font(font).fillColor(colour).text(safe, { width: CONTENT_W });
      doc.moveDown(gap / 10);
    };

    doc.fontSize(9).font('Helvetica-Bold').fillColor('#6b7280')
      .text(pdfSafe(jd.company.toUpperCase()), { width: CONTENT_W });
    doc.moveDown(0.3);

    doc.fontSize(19).font('Helvetica-Bold').fillColor('#111827')
      .text(pdfSafe(jd.title), { width: CONTENT_W });
    doc.moveDown(0.2);

    doc.fontSize(9.5).font('Helvetica').fillColor('#6b7280')
      .text(pdfSafe(jd.location), { width: CONTENT_W });
    doc.moveDown(1);

    const y = doc.y;
    doc.moveTo(PAGE_M, y).lineTo(PAGE_M + CONTENT_W, y).stroke('#e5e7eb');
    doc.moveDown(0.8);

    for (const [heading, text] of jd.body) {
      // A heading with no body is a section label for the bullets under it.
      write(heading, {
        size: heading.startsWith('·') ? 10.5 : 11,
        font: 'Helvetica-Bold',
        colour: '#111827',
        gap: text ? 3 : 6,
      });
      if (text) write(text, { gap: 9 });
    }

    doc.end();
    stream.on('finish', () => resolve(chars));
    stream.on('error', reject);
  });
}

/* ── Run ─────────────────────────────────────────────────────────────── */

const outDir = process.argv[2] || join(homedir(), 'Downloads');
mkdirSync(outDir, { recursive: true });

console.log(`\nWriting sample job descriptions to ${outDir}\n`);

for (const jd of JDS) {
  const path = join(outDir, jd.file);
  // eslint-disable-next-line no-await-in-loop
  const chars = await render(jd, path);
  console.log(`  ${jd.file}`);
  console.log(`      ${chars.toLocaleString()} characters of extractable text`);
  console.log(`      shows: ${jd.shows}\n`);
}

console.log('Upload any of these on /recruiter/new to see the form fill itself in.\n');
