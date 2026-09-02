import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import PDFDocument from 'pdfkit';
import { store } from '../store.js';
import { requireAuth } from '../middleware/auth.js';
import { sendEmail, emailShell, button } from '../mailer.js';
import { primaryFrontendUrl } from '../lib/env.js';
import { smartLink } from '../lib/appLinks.js';

const router = Router();
const FRONTEND_URL = primaryFrontendUrl;

// ── Recruiter: list offers ──
router.get('/', requireAuth, async (req, res) => {
  try {
    const offers = await store.getOffers(req.user.email);
    res.json(offers);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch offers' });
  }
});

// ── Recruiter: create & send an offer ──
router.post('/', requireAuth, async (req, res) => {
  try {
    const {
      candidateName, candidateEmail, position,
      salary, startDate, location, employmentType, customMessage,
      assessmentId,
    } = req.body;

    if (!candidateName || !candidateEmail || !position) {
      return res.status(400).json({ error: 'candidateName, candidateEmail and position are required' });
    }

    const offer = {
      id: uuidv4(),
      recruiterId: req.user.email,
      recruiterName: req.user.name,
      companyName: req.body.companyName || req.user.name,
      candidateName: candidateName.trim(),
      candidateEmail: candidateEmail.trim().toLowerCase(),
      position,
      salary: salary || '',
      startDate: startDate || '',
      location: location || '',
      employmentType: employmentType || 'Full-time',
      customMessage: customMessage || '',
      assessmentId: assessmentId || null,
      status: 'sent', // sent | signed | declined
      createdAt: new Date().toISOString(),
      signature: null, // { type: 'draw'|'type', value, signedAt, ip }
    };

    await store.saveOffer(offer);

    // Offered through the smart link so a candidate on a phone gets the app if
    // they have it; identical to the plain URL when deep links are switched off.
    const webLink = `${FRONTEND_URL}/offer/${offer.id}`;
    const link = smartLink(`/offer/${offer.id}`);
    const emailResult = await sendEmail({
      to: offer.candidateEmail,
      subject: `Your job offer — ${offer.position}`,
      html: emailShell(`
        <h2 style="margin-top:0">🎉 You've received a job offer!</h2>
        <p>Hi ${offer.candidateName},</p>
        <p>Congratulations! <strong>${offer.recruiterName}</strong> has extended you an offer for the <strong>${offer.position}</strong> role.</p>
        <p>Review the full offer letter and sign it directly in your candidate portal:</p>
        ${button(link, 'Review & Sign Offer →')}
        <p style="color:#6b7280;font-size:13px">Or paste this link into your browser:<br>${webLink}</p>
      `),
    });

    res.status(201).json({
      id: offer.id,
      offerLink: webLink,
      emailSent: emailResult.sent,
      emailReason: emailResult.reason || null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create offer' });
  }
});

// ── Recruiter: single offer (for status polling) ──
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    if (offer.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });
    res.json(offer);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch offer' });
  }
});

export default router;

// ─────────────────────────────────────────────────────────────
// PUBLIC candidate-facing offer routes (no auth — token is the id)
// ─────────────────────────────────────────────────────────────
export const publicOfferRouter = Router();

function sanitizeForCandidate(offer) {
  return {
    id: offer.id,
    companyName: offer.companyName,
    recruiterName: offer.recruiterName,
    candidateName: offer.candidateName,
    candidateEmail: offer.candidateEmail,
    position: offer.position,
    salary: offer.salary,
    startDate: offer.startDate,
    location: offer.location,
    employmentType: offer.employmentType,
    customMessage: offer.customMessage,
    status: offer.status,
    createdAt: offer.createdAt,
    signature: offer.signature ? { signedAt: offer.signature.signedAt, type: offer.signature.type } : null,
  };
}

// Candidate: view offer
publicOfferRouter.get('/:id', async (req, res) => {
  try {
    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    res.json(sanitizeForCandidate(offer));
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch offer' });
  }
});

// Candidate: sign offer
publicOfferRouter.post('/:id/sign', async (req, res) => {
  try {
    const { signatureType, signatureValue, fullName } = req.body;
    if (!signatureValue || !fullName) {
      return res.status(400).json({ error: 'fullName and signatureValue are required' });
    }

    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    if (offer.status === 'signed') return res.status(409).json({ error: 'This offer has already been signed' });
    if (offer.status === 'declined') return res.status(409).json({ error: 'This offer was declined' });

    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';

    const updated = await store.updateOffer(req.params.id, (o) => {
      o.status = 'signed';
      o.signature = {
        type: signatureType === 'draw' ? 'draw' : 'type',
        value: signatureValue,   // typed name or data-URL of drawn signature
        fullName: fullName.trim(),
        signedAt: new Date().toISOString(),
        ip,
      };
    });

    // Notify recruiter
    await sendEmail({
      to: offer.recruiterId,
      subject: `✅ ${offer.candidateName} signed the offer — ${offer.position}`,
      html: emailShell(`
        <h2 style="margin-top:0">Offer signed</h2>
        <p><strong>${offer.candidateName}</strong> has accepted and signed the offer for <strong>${offer.position}</strong>.</p>
        <p style="color:#6b7280;font-size:13px">Signed at ${new Date(updated.signature.signedAt).toLocaleString()}.</p>
      `),
    });

    res.json({ status: 'signed', signedAt: updated.signature.signedAt });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to sign offer' });
  }
});

// Candidate: decline offer
publicOfferRouter.post('/:id/decline', async (req, res) => {
  try {
    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });
    if (offer.status === 'signed') return res.status(409).json({ error: 'This offer has already been signed' });

    const updated = await store.updateOffer(req.params.id, (o) => {
      o.status = 'declined';
      o.declinedAt = new Date().toISOString();
    });

    await sendEmail({
      to: offer.recruiterId,
      subject: `${offer.candidateName} declined the offer — ${offer.position}`,
      html: emailShell(`
        <h2 style="margin-top:0">Offer declined</h2>
        <p><strong>${offer.candidateName}</strong> has declined the offer for <strong>${offer.position}</strong>.</p>
      `),
    });

    res.json({ status: 'declined', declinedAt: updated.declinedAt });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to decline offer' });
  }
});

// Signed offer letter as PDF (accessible by candidate or recruiter via id)
publicOfferRouter.get('/:id/document.pdf', async (req, res) => {
  try {
    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });

    const doc = new PDFDocument({ margin: 60, size: 'A4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="offer-${offer.candidateName.replace(/\s+/g, '_')}.pdf"`);
    doc.pipe(res);

    doc.fontSize(22).font('Helvetica-Bold').fillColor('#111827').text(offer.companyName || 'AI4RECRUIT');
    doc.fontSize(10).font('Helvetica').fillColor('#6b7280').text('Offer of Employment');
    doc.moveTo(60, 105).lineTo(535, 105).stroke('#e5e7eb');
    doc.moveDown(2);

    doc.fontSize(11).fillColor('#111827').font('Helvetica')
      .text(new Date(offer.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));
    doc.moveDown(1);
    doc.text(`Dear ${offer.candidateName},`);
    doc.moveDown(0.8);
    doc.text(`We are delighted to offer you the position of ${offer.position} at ${offer.companyName}. The details of your offer are as follows:`);
    doc.moveDown(1);

    const rows = [
      ['Position', offer.position],
      ['Employment type', offer.employmentType],
      ['Compensation', offer.salary || '—'],
      ['Start date', offer.startDate || '—'],
      ['Location', offer.location || '—'],
    ];
    rows.forEach(([k, v]) => {
      doc.font('Helvetica-Bold').fillColor('#374151').text(`${k}:  `, { continued: true });
      doc.font('Helvetica').fillColor('#111827').text(String(v));
    });

    if (offer.customMessage) {
      doc.moveDown(1);
      doc.font('Helvetica').fillColor('#374151').text(offer.customMessage, { align: 'left' });
    }

    doc.moveDown(2);
    doc.font('Helvetica').fillColor('#111827').text('Sincerely,');
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').text(offer.recruiterName);
    doc.font('Helvetica').fillColor('#6b7280').fontSize(10).text(offer.companyName);

    // Signature block
    doc.moveDown(3);
    doc.moveTo(60, doc.y).lineTo(300, doc.y).stroke('#9ca3af');
    doc.moveDown(0.3);
    doc.fontSize(9).fillColor('#6b7280').text('Candidate signature');

    if (offer.status === 'signed' && offer.signature) {
      const sigY = doc.y - 55;
      if (offer.signature.type === 'draw' && String(offer.signature.value).startsWith('data:image')) {
        try {
          const b64 = offer.signature.value.split(',')[1];
          const imgBuf = Buffer.from(b64, 'base64');
          doc.image(imgBuf, 65, sigY - 5, { fit: [200, 45] });
        } catch { /* ignore image errors */ }
      } else {
        doc.fontSize(20).font('Helvetica-Oblique').fillColor('#111827')
          .text(offer.signature.value, 65, sigY);
      }
      doc.fontSize(9).font('Helvetica').fillColor('#16a34a')
        .text(`Signed by ${offer.signature.fullName} on ${new Date(offer.signature.signedAt).toLocaleString()}`, 60, doc.y + 6);
      doc.fillColor('#9ca3af').text(`Electronic signature recorded · IP ${offer.signature.ip}`);
    } else {
      doc.moveDown(1.5);
      doc.fontSize(9).fillColor('#9ca3af').text('(Awaiting candidate signature)');
    }

    doc.fontSize(8).fillColor('#9ca3af')
      .text(`Generated by AI4RECRUIT · ${new Date().toLocaleDateString()}`, 60, 790, { align: 'center' });

    doc.end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to generate offer PDF' });
  }
});
