import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { Resend } from 'resend';
import { store } from '../store.js';
import { requireAuth } from '../middleware/auth.js';
import { sendEmail } from '../mailer.js';

const router = Router();
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';

// Create interview room
router.post('/', requireAuth, async (req, res) => {
  try {
    const { candidateEmail, candidateName, assessmentId, scheduledAt, notes } = req.body;
    if (!candidateEmail || !candidateName) {
      return res.status(400).json({ error: 'candidateEmail and candidateName are required' });
    }

    const interview = {
      id: uuidv4(),
      roomId: uuidv4(),
      recruiterId: req.user.email,
      recruiterName: req.user.name,
      candidateEmail,
      candidateName,
      assessmentId: assessmentId || null,
      scheduledAt: scheduledAt || null,
      notes: notes || '',
      status: 'scheduled',
      createdAt: new Date(),
    };

    await store.saveInterview(interview);

    // Send email invite if Resend is configured
    if (scheduledAt) {
      const candidateLink = `${FRONTEND_URL}/interview/${interview.roomId}?role=candidate&name=${encodeURIComponent(candidateName)}`;
      const interviewerLink = `${FRONTEND_URL}/interview/${interview.roomId}?role=interviewer&name=${encodeURIComponent(req.user.name)}`;
      const scheduledDate = new Date(scheduledAt).toLocaleString('en-US', {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
        hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
      });

      await sendEmail({
        to: candidateEmail,
        subject: `You've been invited to a live interview — ${scheduledDate}`,
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:auto">
            <h2>Live Interview Invitation</h2>
            <p>Hi ${candidateName},</p>
            <p><strong>${req.user.name}</strong> has invited you to a live technical interview on <strong>${scheduledDate}</strong>.</p>
            <p>Click the button below to join the interview room at the scheduled time:</p>
            <a href="${candidateLink}" style="display:inline-block;background:#2563eb;color:white;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;margin:16px 0">
              Join Interview →
            </a>
            <p style="color:#6b7280;font-size:13px">This link is unique to you. Please don't share it.</p>
            <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">
            <p style="color:#9ca3af;font-size:12px">Powered by AI4RECRUIT</p>
          </div>
        `,
      }).catch(e => console.error('Email send failed:', e.message));

      // Also send interviewer link to recruiter
      await sendEmail({
        to: req.user.email,
        subject: `Interview scheduled with ${candidateName} — ${scheduledDate}`,
        html: `
          <div style="font-family:sans-serif;max-width:560px;margin:auto">
            <h2>Interview Confirmed</h2>
            <p>Your interview with <strong>${candidateName}</strong> is scheduled for <strong>${scheduledDate}</strong>.</p>
            <a href="${interviewerLink}" style="display:inline-block;background:#2563eb;color:white;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold;margin:16px 0">
              Open Interview Room →
            </a>
            <p style="color:#6b7280;font-size:13px">Candidate invite has been sent to ${candidateEmail}.</p>
          </div>
        `,
      }).catch(e => console.error('Email send failed:', e.message));
    }

    res.status(201).json({
      id: interview.id,
      roomId: interview.roomId,
      candidateLink: `${FRONTEND_URL}/interview/${interview.roomId}?role=candidate&name=${encodeURIComponent(candidateName)}`,
      interviewerLink: `${FRONTEND_URL}/interview/${interview.roomId}?role=interviewer&name=${encodeURIComponent(req.user.name)}`,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to create interview' });
  }
});

// List interviews for this recruiter
router.get('/', requireAuth, async (req, res) => {
  try {
    const all = await store.getInterviews(req.user.email);
    res.json(all);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch interviews' });
  }
});

// Get single interview
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const interview = await store.getInterview(req.params.id);
    if (!interview) return res.status(404).json({ error: 'Interview not found' });
    if (interview.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });
    res.json(interview);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to fetch interview' });
  }
});

// Update status (complete / cancel)
router.patch('/:id', requireAuth, async (req, res) => {
  try {
    const interview = await store.getInterview(req.params.id);
    if (!interview) return res.status(404).json({ error: 'Interview not found' });
    if (interview.recruiterId !== req.user.email) return res.status(403).json({ error: 'Forbidden' });

    const { status, notes } = req.body;
    if (status) interview.status = status;
    if (notes !== undefined) interview.notes = notes;
    await store.saveInterview(interview);
    res.json(interview);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to update interview' });
  }
});

export default router;
