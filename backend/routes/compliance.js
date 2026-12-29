import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { store, databaseKind } from '../data/store.js';
import { env, primaryFrontendUrl } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { runBiasAudit } from '../domain/assessment/biasAudit.js';
import { questionModelLabel } from '../services/questionGenerator.js';
import { scoringModelLabel } from '../services/codeScorer.js';
import { ownModelLabel } from '../services/llm.js';

const router = Router();

// GET /api/recruiter/assessments/:id/fairness  - bias audit JSON
router.get('/:id/fairness', requireAuth, async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const audit = runBiasAudit(assessment.sessions || []);
    res.json({ assessmentId: assessment.id, position: assessment.position, ...audit });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to run bias audit' });
  }
});

// GET /api/recruiter/assessments/:id/disclosure.pdf - EU AI Act disclosure document
router.get('/:id/disclosure.pdf', requireAuth, async (req, res) => {
  try {
    const assessment = await store.getAssessment(req.params.id);
    if (!assessment) return res.status(404).json({ error: 'Assessment not found' });
    if (assessment.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const audit = runBiasAudit(assessment.sessions || []);
    const ownModel = await ownModelLabel();

    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="ai-disclosure-${assessment.id}.pdf"`);
    doc.pipe(res);

    // Cover
    doc.fontSize(20).font('Helvetica-Bold').text('AI System Disclosure Document', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(11).font('Helvetica').fillColor('#555555')
       .text('Prepared in accordance with EU AI Act (Regulation 2024/1689) and EEOC guidelines', { align: 'center' });
    doc.moveDown(1);

    const line = () => doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor('#DDDDDD').stroke().moveDown(0.5);

    const section = (title) => {
      doc.moveDown(0.5);
      doc.fontSize(13).font('Helvetica-Bold').fillColor('#1a1a1a').text(title);
      line();
    };

    const field = (label, value) => {
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#333333').text(`${label}: `, { continued: true });
      doc.font('Helvetica').fillColor('#555555').text(String(value));
    };

    section('1. Assessment Details');
    field('Assessment ID', assessment.id);
    field('Role', assessment.position);
    field('Created', new Date(assessment.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));
    field('Total Candidates', (assessment.sessions || []).length);
    field('Completed', (assessment.sessions || []).filter(s => s.status === 'completed').length);
    field('Topics', assessment.topics.map(t => `${t.name} (${t.type || 'mcq'})`).join(', '));

    section('2. AI System Description');
    doc.fontSize(10).font('Helvetica').fillColor('#555555').text(
      `This assessment uses ${ownModel || questionModelLabel(assessment.aiProvider)} to generate multiple-choice questions, and ` +
      `${ownModel || scoringModelLabel()} to score open-ended code submissions. ` +
      'The system does not access, store, or process any protected ' +
      'characteristics (race, gender, age, religion, national origin) in question generation. ' +
      'Questions are generated from topic names and job position titles only.',
      { lineGap: 3 }
    );
    doc.moveDown(0.3);
    doc.text(
      'Code submissions are scored by the same LLM against three dimensions: correctness (0-10), ' +
      'code quality (0-10), and efficiency (0-10). The rubric is applied uniformly to all candidates.',
      { lineGap: 3 }
    );

    section('3. Data Processing');
    doc.fontSize(10).font('Helvetica').fillColor('#555555').text(
      'Candidate data collected: name and email (from the invitation), answers and code, scores, ' +
      'timestamps and, on proctored assessments, webcam snapshots and integrity flags. Each candidate ' +
      'agrees to an itemised privacy notice and confirms they are 18 or older before starting; the ' +
      'consent is recorded with the attempt. ' +
      `Data is stored in ${databaseKind === 'postgres' ? 'a PostgreSQL database' : 'Upstash Redis'}, ` +
      'and images on Cloudinary. Written answers, case-study photos and code are sent to the configured ' +
      'AI provider for marking, and code to Judge0 for execution; the candidate\'s name and email are ' +
      'not sent with them. Question generation uses only topic and position inputs. Some of these ' +
      'providers process data outside India (DPDP Act s.16).',
      { lineGap: 3 }
    );

    section('4. Fairness Audit');
    field('Audit Date', new Date().toLocaleDateString());
    field('Threshold', '15% score deviation between demographic groups');
    field('Method', audit.methodology?.genderInference || 'name-suffix heuristic');
    field('Overall Mean Score', audit.overallMean != null ? `${(audit.overallMean * 100).toFixed(1)}%` : 'N/A');
    field('Status', audit.status === 'clean' ? 'No significant disparities detected' : audit.status === 'flags_found' ? 'Score disparities detected - manual review recommended' : 'Insufficient data');
    doc.moveDown(0.3);
    doc.fontSize(10).font('Helvetica').fillColor('#555555').text(
      'Disclaimer: ' + (audit.methodology?.disclaimer || ''),
      { lineGap: 3 }
    );

    if (audit.groups && audit.groups.length > 0) {
      doc.moveDown(0.5);
      doc.fontSize(10).font('Helvetica-Bold').fillColor('#333333').text('Group Results:');
      for (const g of audit.groups) {
        const pctStr = g.insufficientData ? 'insufficient data' : `${(g.mean * 100).toFixed(1)}% (n=${g.count})`;
        doc.font('Helvetica').fillColor(g.flagged ? '#cc0000' : '#555555')
           .text(`  • ${g.label}: ${pctStr}${g.flagged ? ' ⚠ FLAG' : ''}`, { lineGap: 2 });
      }
    }

    section('5. Human Oversight');
    doc.fontSize(10).font('Helvetica').fillColor('#555555').text(
      'Assessment results are advisory only. Final hiring decisions are made by a human recruiter. ' +
      'Candidates may request a manual review of AI-generated scores by contacting the hiring team. ' +
      'This system is classified as a "high-risk AI system" under EU AI Act Annex III (employment ' +
      'and workers management) and is operated in compliance with Article 13 (transparency) and ' +
      'Article 14 (human oversight) requirements.',
      { lineGap: 3 }
    );

    section('6. Contact & Rights');
    doc.fontSize(10).font('Helvetica').fillColor('#555555').text(
      'Under the Digital Personal Data Protection Act, 2023 (India), candidates can ask for a summary of ' +
      'their data, its correction or erasure, withdraw consent, nominate someone, and complain, through ' +
      `${primaryFrontendUrl.replace(/\/$/, '')}/privacy/request or ${env.privacyContactEmail}; requests are answered within ` +
      '90 days. A score can be reviewed by a person on request. Under GDPR Article 22, candidates ' +
      'have the right to not be subject to solely automated decisions with significant effects.',
      { lineGap: 3 }
    );

    doc.moveDown(2);
    doc.fontSize(9).fillColor('#aaaaaa').text(`Generated by AI4RECRUIT · ${new Date().toISOString()}`, { align: 'center' });

    doc.end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to generate disclosure document' });
  }
});

export default router;
