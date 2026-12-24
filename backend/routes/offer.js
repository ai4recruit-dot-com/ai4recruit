import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import PDFDocument from 'pdfkit';
import { store } from '../data/store.js';
import { requireAuth } from '../middleware/auth.js';
import { isOwningRecruiter } from '../domain/identity/viewerRole.js';
import { pdfSafe } from '../pdf/pdfText.js';
import { sendEmail, emailShell, button } from '../services/mailer.js';
import { escapeHtml } from '../shared/validate.js';
import { rateLimit } from '../middleware/rateLimit.js';
import {
  offerScope, hashOtp, generateOtp, hashesMatch, deliverableAddress, isOfferVerified,
  OTP_TTL_SECONDS, VERIFIED_TTL_SECONDS, MAX_OTP_ATTEMPTS,
} from '../domain/identity/offerIdentity.js';
import { env } from '../config/env.js';
import { currentDeployment, siteUrl } from '../data/tenant.js';
import { smartLink } from '../config/appLinks.js';
import { pageOf, wantsPage, textFilter } from '../shared/paging.js';
import { currentLogo, currentLogoMarker } from '../domain/branding/currentLogo.js';
import { inspectLogo, fitWithin } from '../domain/branding/logo.js';
import { storeImage, readImage } from '../services/media.js';

const router = Router();

// Served when an offer's logo has since been removed. An old email pointing
// at the logo URL then shows nothing, rather than a broken-image icon.
const BLANK_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/**
 * The company logo for the top of the offer email, or '' when there is none.
 *
 * Gmail and most webmail strip data: images, so the email points at the public
 * logo URL (GET /api/offers/:id/logo), which needs an absolute API origin.
 * Without PUBLIC_API_URL no mail client could reach it, so the email goes out
 * exactly as it did before logos existed.
 */
function emailLogoHtml(offer, marker) {
  const origin = (env.publicApiUrl || '').replace(/\/$/, '');
  if (!marker || !origin) return '';
  // An image cannot say which client domain it belongs to in a header.
  const client = currentDeployment();
  const src = `${origin}/api/offers/${encodeURIComponent(offer.id)}/logo?v=${encodeURIComponent(marker.version || '')}`
    + (client ? `&cd=${encodeURIComponent(client.id)}` : '');
  // Height is an attribute too, for Outlook, which ignores CSS sizing. Width is
  // left to the image, so a later replacement of another shape is not stretched.
  return `
    <img src="${escapeHtml(src)}" alt="${escapeHtml(offer.companyName || '')}" height="40"
         style="display:block;height:auto;width:auto;max-height:40px;max-width:200px;margin:0 0 20px;border:0;outline:none;text-decoration:none">`;
}

// ── Recruiter: list offers ──
router.get('/', requireAuth, async (req, res) => {
  try {
    const offers = await store.getOffers(req.user.email);
    if (!wantsPage(req.query)) return res.json(offers);
    // A page of one status (?status=sent|signed|declined), searched by
    // candidate, email or position, with the count of every status for the tabs.
    const counts = { all: offers.length, sent: 0, signed: 0, declined: 0 };
    for (const o of offers) if (counts[o.status] !== undefined) counts[o.status] += 1;
    const status = ['sent', 'signed', 'declined'].includes(req.query.status) ? req.query.status : null;
    const keep = textFilter(req.query.q);
    const list = offers.filter(o => (!status || o.status === status) && keep(o.candidateName, o.candidateEmail, o.position));
    res.json({ ...pageOf(list, req.query), counts });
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
    const webLink = `${siteUrl()}/offer/${offer.id}`;
    const link = smartLink(`/offer/${offer.id}`);
    const logoMarker = await currentLogoMarker(req.user.email);
    const emailResult = await sendEmail({
      to: offer.candidateEmail,
      subject: `Your job offer - ${offer.position}`,
      // Every interpolated value here is typed by a recruiter and none of it
      // was escaped, so a candidate name of `<script>…</script>` - or simply a
      // company called "Smith & Sons" - went into the HTML raw. The first is an
      // injection path into an inbox, the second silently mangles the layout.
      // escapeHtml is used for exactly this everywhere else in the codebase;
      // these three routes were the ones that missed it.
      html: emailShell(`${emailLogoHtml(offer, logoMarker)}
        <h2 style="margin-top:0">🎉 You've received a job offer!</h2>
        <p>Hi ${escapeHtml(offer.candidateName)},</p>
        <p>Congratulations! <strong>${escapeHtml(offer.recruiterName)}</strong> has extended you an offer for the <strong>${escapeHtml(offer.position)}</strong> role.</p>
        <p>Review the full offer letter and sign it directly in your candidate portal:</p>
        ${button(link, 'Review & Sign Offer →')}
        <p style="color:#6b7280;font-size:13px">Or paste this link into your browser:<br>${escapeHtml(webLink)}</p>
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
// PUBLIC candidate-facing offer routes (no auth - token is the id)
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
    // Only the version, never the image: the page loads it from /:id/logo,
    // and the version in that URL is what lets the browser cache it for good.
    const marker = await currentLogoMarker(offer.recruiterId);
    res.json({ ...sanitizeForCandidate(offer), logo: marker ? { version: marker.version } : null });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch offer' });
  }
});

// Candidate (and their mail client): the company logo for this offer.
//
// Public on the same terms as the offer itself - the id is the credential.
// Always the recruiter's current logo; see domain/branding/currentLogo.js.
publicOfferRouter.get('/:id/logo', async (req, res) => {
  try {
    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });

    const logo = await currentLogo(offer.recruiterId);
    if (!logo) {
      res.setHeader('Content-Type', 'image/gif');
      res.setHeader('Cache-Control', 'public, max-age=300');
      return res.send(BLANK_GIF);
    }

    // A URL naming the current version can be cached for good, since a new
    // logo gets a new version and so a new URL. Any other URL - an old email's
    // - is rechecked every few minutes so it picks up a replacement.
    const etag = `"${logo.version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', req.query.v === logo.version
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=300');
    if (req.headers['if-none-match'] === etag) return res.status(304).end();

    res.setHeader('Content-Type', logo.mime);
    res.send(Buffer.from(logo.data, 'base64'));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to fetch logo' });
  }
});

// Codes are cheap to request and expensive to receive, so both the asking and
// the guessing are capped. Keyed by offer id as well as IP: one candidate on a
// shared corporate NAT must not lock out another.
const offerOtpRequestLimiter = rateLimit({
  name: 'offer-otp-req',
  max: 5,
  windowSeconds: 15 * 60,
  keyFn: (req) => `${req.params.id}:${req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown'}`,
});
const offerOtpVerifyLimiter = rateLimit({
  name: 'offer-otp-verify',
  max: 10,
  windowSeconds: 15 * 60,
  keyFn: (req) => `${req.params.id}:${req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown'}`,
});

/**
 * Candidate: ask for a code.
 *
 * The code is always delivered to the address stored on the offer, never to
 * one supplied here - otherwise this endpoint would forward an offer to any
 * address a stranger typed. The response is identical whether the claimed
 * address matched or not, so it cannot be used to discover who an offer
 * belongs to.
 */
publicOfferRouter.post('/:id/otp/request', offerOtpRequestLimiter, async (req, res) => {
  try {
    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });

    const to = deliverableAddress(offer, req.body?.candidateEmail);

    // Only do real work on a match, but answer the same either way.
    if (to) {
      const code = generateOtp();
      await store.saveOtp(to, offerScope(offer.id), hashOtp(offer.id, to, code), OTP_TTL_SECONDS);

      await sendEmail({
        to,
        subject: `Your verification code - ${offer.position}`,
        html: emailShell(`
          <h2 style="margin-top:0">Verify it is you</h2>
          <p>Use this code to sign your offer for <strong>${escapeHtml(offer.position)}</strong>:</p>
          <p style="font-size:30px;font-weight:700;letter-spacing:6px;margin:18px 0">${code}</p>
          <p style="color:#6b7280;font-size:13px">
            It expires in 10 minutes and can be used once. If you did not ask for it, ignore this email -
            nothing has been signed.
          </p>
        `),
      }).catch(err => console.error('[offer] code email failed:', err.message));
    }

    res.json({
      sent: true,
      message: 'If that address matches this offer, a code is on its way.',
      expiresInSeconds: OTP_TTL_SECONDS,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not send a verification code' });
  }
});

/** Candidate: present the code. */
publicOfferRouter.post('/:id/otp/verify', offerOtpVerifyLimiter, async (req, res) => {
  try {
    const { candidateEmail, code } = req.body || {};
    if (!candidateEmail || !code) {
      return res.status(400).json({ error: 'candidateEmail and code are required' });
    }

    const offer = await store.getOffer(req.params.id);
    if (!offer) return res.status(404).json({ error: 'Offer not found' });

    const email = deliverableAddress(offer, candidateEmail);
    // A wrong address gets the same answer as a wrong code, so neither reveals
    // which of the two was wrong.
    if (!email) {
      return res.status(400).json({ verified: false, error: 'That code is not valid. Request a new one.' });
    }

    const record = await store.getOtp(email, offerScope(offer.id));
    if (!record) {
      return res.status(400).json({ verified: false, error: 'That code has expired. Request a new one.' });
    }

    // A six-digit code with unlimited guesses falls in seconds, so the attempts
    // on one issued code are capped on top of the per-IP limit above.
    if ((record.attempts || 0) >= MAX_OTP_ATTEMPTS) {
      await store.clearOtp(email, offerScope(offer.id));
      return res.status(429).json({
        verified: false,
        error: 'Too many incorrect attempts. Request a new code.',
      });
    }

    if (!hashesMatch(record.codeHash, hashOtp(offer.id, email, String(code).trim()))) {
      await store.bumpOtpAttempts(email, offerScope(offer.id));
      return res.status(401).json({ verified: false, error: 'That code is not correct.' });
    }

    await store.clearOtp(email, offerScope(offer.id));
    await store.markVerified(email, offerScope(offer.id), VERIFIED_TTL_SECONDS);

    res.json({ verified: true, expiresInSeconds: VERIFIED_TTL_SECONDS });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Could not verify that code' });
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

    // The recruiter holds this link too - they created it - and nothing here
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


    // Knowing the link is not the same as being the candidate.
    //
    // The link is a fine credential for READING an offer - that is the bargain
    // every e-signature product makes, and the candidate has no account. It is
    // not enough to sign one: the record stamps a name, a timestamp and an
    // IP, so a forwarded or guessed link could produce a signature nobody could
    // tell from the real thing.
    //
    // The proof is the same one the assessment flow already asks for - a code
    // sent to the address the offer was issued to. See lib/offerIdentity.js.
    if (!(await isOfferVerified(offer))) {
      return res.status(403).json({
        error: 'Verify your email before you sign this offer. '
          + 'Request a code and enter it to confirm it is you.',
        code: 'IDENTITY_NOT_VERIFIED',
        verifyEndpoint: `/api/offers/${offer.id}/otp/request`,
      });
    }

    if (offer.status === 'signed') return res.status(409).json({ error: 'This offer has already been signed' });
    if (offer.status === 'declined') return res.status(409).json({ error: 'This offer was declined' });

    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    // A drawn signature is an image: it goes to Cloudinary and the offer keeps the URL.
    const value = signatureType === 'draw'
      ? await storeImage(String(signatureValue), `offers/${offer.id}`)
      : signatureValue;

    const updated = await store.updateOffer(req.params.id, (o) => {
      o.status = 'signed';
      o.signature = {
        type: signatureType === 'draw' ? 'draw' : 'type',
        value,   // typed name, or the drawn signature's image URL (data URL if Cloudinary was unavailable)
        fullName: fullName.trim(),
        signedAt: new Date().toISOString(),
        ip,
      };
    });

    // Notify recruiter
    await sendEmail({
      to: offer.recruiterId,
      subject: `✅ ${offer.candidateName} signed the offer - ${offer.position}`,
      html: emailShell(`
        <h2 style="margin-top:0">Offer signed</h2>
        <p><strong>${escapeHtml(offer.candidateName)}</strong> has accepted and signed the offer for <strong>${escapeHtml(offer.position)}</strong>.</p>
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


    // Knowing the link is not the same as being the candidate.
    //
    // The link is a fine credential for READING an offer - that is the bargain
    // every e-signature product makes, and the candidate has no account. It is
    // not enough to decline one: the record stamps a name, a timestamp and an
    // IP, so a forwarded or guessed link could produce a signature nobody could
    // tell from the real thing.
    //
    // The proof is the same one the assessment flow already asks for - a code
    // sent to the address the offer was issued to. See lib/offerIdentity.js.
    if (!(await isOfferVerified(offer))) {
      return res.status(403).json({
        error: 'Verify your email before you decline this offer. '
          + 'Request a code and enter it to confirm it is you.',
        code: 'IDENTITY_NOT_VERIFIED',
        verifyEndpoint: `/api/offers/${offer.id}/otp/request`,
      });
    }

    if (offer.status === 'signed') return res.status(409).json({ error: 'This offer has already been signed' });

    // TC-046: declining twice used to succeed silently, overwriting the first
    // timestamp. A terminal state is terminal in both directions.
    if (offer.status === 'declined') {
      return res.status(409).json({ error: 'This offer was already declined' });
    }

    const updated = await store.updateOffer(req.params.id, (o) => {
      o.status = 'declined';
      o.declinedAt = new Date().toISOString();
    });

    await sendEmail({
      to: offer.recruiterId,
      subject: `${offer.candidateName} declined the offer - ${offer.position}`,
      html: emailShell(`
        <h2 style="margin-top:0">Offer declined</h2>
        <p><strong>${escapeHtml(offer.candidateName)}</strong> has declined the offer for <strong>${escapeHtml(offer.position)}</strong>.</p>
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

    // Checked again here, not only at upload: PDFKit fails on bad PNG data
    // outside any try/catch, so nothing unverified reaches it.
    const storedLogo = await currentLogo(offer.recruiterId);
    const logoBytes = storedLogo ? Buffer.from(storedLogo.data, 'base64') : null;
    const logo = logoBytes && !inspectLogo(logoBytes, storedLogo.mime).error ? logoBytes : null;
    // A drawn signature, as a data URL whether it is stored inline or on Cloudinary.
    const drawnSignature = offer.signature?.type === 'draw' ? await readImage(String(offer.signature.value)) : null;

    /*
     * Laid out with an explicit cursor.
     *
     * The previous version had the same three faults as the candidate report,
     * and they produced exactly the overlap in the signature block:
     *
     *   · `const sigY = doc.y - 55` - a shape does not move the cursor, so the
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

    /* ── Masthead ──
       The recruiter's logo, when there is one, sits above the company name
       rather than beside it, where a long name would run into it. Both sides
       come from one scale factor, so it is never distorted, and it is never
       enlarged past its own pixel size, so a small logo does not blur. */
    if (logo) {
      try {
        const image = doc.openImage(logo);
        const { width, height } = fitWithin(image.width, image.height, 180, 60);
        doc.image(image, M, y, { width, height });
        y += height + 14;
      } catch (err) {
        // A logo that will not draw must not cost the candidate their letter.
        console.error('[offer] logo not drawn:', err.message);
      }
    }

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

      if (offer.signature.type === 'draw') {
        // An image that cannot be read leaves the line blank; the "Signed by"
        // text below still records who signed and when.
        if (drawnSignature?.startsWith('data:image')) {
          try {
            const b64 = drawnSignature.split(',')[1];
            doc.image(Buffer.from(b64, 'base64'), M + 5, sigTop, { fit: [200, 44] });
          } catch { /* a corrupt data URL must not cost the whole letter */ }
        }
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
