import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import PDFDocument from 'pdfkit';
import { store } from '../store.js';
import { requireAuth } from '../middleware/auth.js';
import { isOwningRecruiter } from '../lib/viewerRole.js';
import { pdfSafe } from '../lib/invoice.js';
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

    // The recruiter holds this link too — they created it — and nothing here
    // stopped them signing on the candidate's behalf. The signature record
    // stamps a name, a timestamp and an IP, so a recruiter-signed offer was
    // indistinguishable from a real one.
    //
    // A candidate cannot be identified positively (they have no account, which
    // is the point of a public link), but the recruiter can, because they
    // carry a session token. So the check runs the only way round that works:
    // recognise the recruiter and refuse them.
    if (isOwningRecruiter(req, offer.recruiterId)) {
      return res.status(403).json({
        error: 'An offer can only be signed by the candidate it was sent to. '
          + 'You are signed in as the recruiter who created it.',
        code: 'RECRUITER_CANNOT_SIGN',
      });
    }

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

    // Declining is the candidate's decision too. A recruiter who wants to
    // withdraw an offer should do that from their own side, not by recording a
    // refusal the candidate never made.
    if (isOwningRecruiter(req, offer.recruiterId)) {
      return res.status(403).json({
        error: 'Only the candidate can decline this offer. '
          + 'You are signed in as the recruiter who created it.',
        code: 'RECRUITER_CANNOT_DECLINE',
      });
    }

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

    /*
     * Laid out with an explicit cursor.
     *
     * The previous version had the same three faults as the candidate report,
     * and they produced exactly the overlap in the signature block:
     *
     *   · `const sigY = doc.y - 55` — a shape does not move the cursor, so the
     *     signature was drawn 55 points ABOVE the line it belonged on, printing
     *     over "Candidate signature".
     *   · after positioning that text absolutely, `doc.y + 6` read the cursor
     *     from wherever the signature ended, so "Signed by …" landed on top of
     *     "Electronic signature recorded".
     *   · the footer at y=790 sat past the bottom margin (842 − 60 = 782),
     *     which made PDFKit open a second page carrying nothing but that line.
     */
    const M = 60;                              // margin
    const RIGHT = 595 - M;                     // 535
    const WIDTH = RIGHT - M;                   // 475
    const FOOT_Y = 842 - M - 14;               // inside the margin, not past it
    const CONTENT_BOTTOM = FOOT_Y - 12;

    const doc = new PDFDocument({ margin: M, size: 'A4', bufferPages: true });
    res.setHeader('Content-Type', 'application/pdf');
    // A missing candidate name used to throw here rather than 500 politely.
    const fileName = String(offer.candidateName || 'candidate').replace(/\s+/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="offer-${fileName}.pdf"`);
    doc.pipe(res);

    let y = M;

    /* ── Masthead ── */
    doc.fontSize(22).font('Helvetica-Bold').fillColor('#111827')
      .text(pdfSafe(offer.companyName || 'AI4RECRUIT'), M, y, { width: WIDTH, lineBreak: false });
    y += 28;
    doc.fontSize(10).font('Helvetica').fillColor('#6b7280')
      .text('Offer of Employment', M, y, { width: WIDTH, lineBreak: false });
    y += 20;
    doc.moveTo(M, y).lineTo(RIGHT, y).stroke('#e5e7eb');
    y += 26;

    /** Draws a wrapping paragraph and advances the cursor past it. */
    const para = (text, opts = {}) => {
      const {
        size = 11, font = 'Helvetica', colour = '#111827', indent = 0, gap = 0,
      } = opts;
      const content = pdfSafe(text);
      const width = WIDTH - indent;
      doc.fontSize(size).font(font).fillColor(colour);
      const h = doc.heightOfString(content, { width });
      if (y + h > CONTENT_BOTTOM) { doc.addPage(); y = M; }
      doc.text(content, M + indent, y, { width });
      y += h + gap;
    };

    /* ── Letter ── */
    para(new Date(offer.createdAt).toLocaleDateString('en-GB', {
      year: 'numeric', month: 'long', day: 'numeric',
    }), { gap: 16 });

    para(`Dear ${offer.candidateName || 'Candidate'},`, { gap: 10 });

    para(
      `We are delighted to offer you the position of ${offer.position} at ${offer.companyName}. `
      + 'The details of your offer are as follows:',
      { gap: 16 },
    );

    /* ── Terms ──
       Two aligned columns rather than `continued: true`, which leaves the
       cursor mid-line and made the value run into the next label. */
    const LABEL_W = 130;
    for (const [label, value] of [
      ['Position', offer.position],
      ['Employment type', offer.employmentType],
      ['Compensation', offer.salary],
      ['Start date', offer.startDate],
      ['Location', offer.location],
    ]) {
      const text = pdfSafe(String(value ?? '-') || '-');
      doc.fontSize(11).font('Helvetica');
      const h = Math.max(16, doc.heightOfString(text, { width: WIDTH - LABEL_W }));
      if (y + h > CONTENT_BOTTOM) { doc.addPage(); y = M; }

      doc.font('Helvetica-Bold').fillColor('#374151')
        .text(`${label}`, M, y, { width: LABEL_W - 10, lineBreak: false });
      doc.font('Helvetica').fillColor('#111827')
        .text(text, M + LABEL_W, y, { width: WIDTH - LABEL_W });
      y += h + 4;
    }

    if (offer.customMessage) {
      y += 12;
      para(offer.customMessage, { colour: '#374151' });
    }

    /* ── Sign-off ── */
    y += 24;
    para('Sincerely,', { gap: 6 });
    para(offer.recruiterName || '', { font: 'Helvetica-Bold', gap: 2 });
    para(offer.companyName || '', { size: 10, colour: '#6b7280' });

    /* ── Signature block ──
       Reserved as a fixed-height box with a known top, so nothing inside it
       depends on where the previous text happened to end. */
    const SIG_H = 96;
    y += 30;
    if (y + SIG_H > CONTENT_BOTTOM) { doc.addPage(); y = M; }
    const sigTop = y;

    if (offer.status === 'signed' && offer.signature) {
      // The mark sits above the rule; the rule is at a fixed offset from the
      // block's top rather than from the cursor.
      const ruleY = sigTop + 48;

      if (offer.signature.type === 'draw' && String(offer.signature.value).startsWith('data:image')) {
        try {
          const b64 = String(offer.signature.value).split(',')[1];
          doc.image(Buffer.from(b64, 'base64'), M + 5, sigTop, { fit: [200, 44] });
        } catch { /* a corrupt data URL must not cost the whole letter */ }
      } else {
        doc.fontSize(20).font('Helvetica-Oblique').fillColor('#111827')
          .text(pdfSafe(offer.signature.value || ''), M + 5, sigTop + 14, {
            width: 235, lineBreak: false,
          });
      }

      doc.moveTo(M, ruleY).lineTo(M + 240, ruleY).stroke('#9ca3af');

      doc.fontSize(9).font('Helvetica').fillColor('#6b7280')
        .text('Candidate signature', M, ruleY + 6, { width: 240, lineBreak: false });

      doc.fontSize(9).font('Helvetica').fillColor('#16a34a')
        .text(
          pdfSafe(`Signed by ${offer.signature.fullName} on `
            + `${new Date(offer.signature.signedAt).toLocaleString('en-GB')}`),
          M, ruleY + 22, { width: WIDTH, lineBreak: false },
        );

      doc.fillColor('#9ca3af')
        .text(
          pdfSafe(`Electronic signature recorded  ·  IP ${offer.signature.ip || 'unknown'}`),
          M, ruleY + 36, { width: WIDTH, lineBreak: false },
        );
    } else {
      const ruleY = sigTop + 48;
      doc.moveTo(M, ruleY).lineTo(M + 240, ruleY).stroke('#9ca3af');
      doc.fontSize(9).font('Helvetica').fillColor('#6b7280')
        .text('Candidate signature', M, ruleY + 6, { width: 240, lineBreak: false });
      doc.fillColor('#9ca3af')
        .text('(Awaiting candidate signature)', M, ruleY + 22, { width: WIDTH, lineBreak: false });
    }

    /* ── Footer, on every page, inside the margin ── */
    const footer = `Generated by AI4RECRUIT  ·  ${new Date().toLocaleDateString('en-GB')}`;
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      doc.fontSize(8).font('Helvetica').fillColor('#9ca3af')
        .text(footer, M, FOOT_Y, { width: WIDTH, align: 'center', lineBreak: false });
    }

    doc.end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to generate offer PDF' });
  }
});
