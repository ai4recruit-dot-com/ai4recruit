# AI4RECRUIT: DPDP Act Compliance Statement

**Data collected only for competency-based hiring**

AI4RECRUIT · www.ai4recruit.com · Version of 20 December 2026

Applies to: the Digital Personal Data Protection Act, 2023 (DPDP Act) and the Digital Personal Data Protection Rules, 2025.

---

## 1. Summary

AI4RECRUIT helps hiring companies decide whether a candidate has the skills a role needs, using role-specific assessments, interviews and offer letters. Every item of personal data the platform collects serves one of these purposes:

1. **Assessing competency:** what the candidate knows and can do for the role.
2. **Showing the assessment was fair:** that the attempt was the candidate's own work, done under the stated conditions.
3. **Completing the hiring step:** inviting, informing, interviewing and making an offer.

AI4RECRUIT does not collect personal data for any other purpose. It does not record audio, video or interviews. It does not collect location, does not sell personal data and does not use it for advertising. A person at the hiring company makes every hiring decision.

## 2. Who is responsible

| Activity | Data Fiduciary (decides why and how) | Data Processor |
| --- | --- | --- |
| Assessments, job applications, interviews, offers | The hiring company that invited the candidate | AI4RECRUIT |
| Recruiter accounts, billing, help-desk messages | AI4RECRUIT | — |

Candidates see the hiring company's name on the invitation and on the assessment page, before they give consent.

## 3. What we collect, and why each item is necessary

### 3.1 Candidates taking an assessment

| Data | Why it is necessary for competency-based hiring | Kept until |
| --- | --- | --- |
| Name and email (from the recruiter's invitation) | Identifies whose result it is. Only invited emails can start. | The hiring company deletes the assessment, the candidate asks for erasure, or the retention period ends |
| One-time email code | Proves the person starting is the person invited | Expires in 10 minutes |
| Answers, code, photos of written work, scores, AI feedback | The competency evidence itself: what the role is assessed on | As above |
| Webcam snapshot every 20 seconds, and when something is flagged (camera-proctored assessments only) | Shows the attempt was taken by the candidate, alone, under fair conditions | As above. Snapshots can be deleted earlier than the attempt (see section 6). |
| Integrity flags: tab switches, copy and paste, no face or more than one face in view, fullscreen exits, sound-level warnings | Same: evidence that the result reflects the candidate's own ability | As above |
| Consent record: time, notice version, 18+ confirmation | Proves consent was given before processing began | With the attempt |

**Processed on the candidate's device only, never stored:**

- **Camera video.** It is used live in the browser to detect whether a face is present. Only snapshots, described above, are uploaded. Face detection runs entirely in the browser, and no face template or biometric identifier is created or stored.
- **Microphone.** The browser reads sound *levels* a few times a second to detect sustained talking. The samples are discarded at once. Audio is never recorded, encoded or uploaded; only the name of an event, such as "talking detected", is sent.

### 3.2 Job applicants

| Data | Why it is necessary | Kept until |
| --- | --- | --- |
| Name, email, phone | To contact the applicant about the role applied for | The hiring company deletes the opening, the applicant asks for erasure, or the retention period ends |
| Resume text, and what an AI model reads from it (education, roles, skills) with a screening score | To compare the applicant's skills with the role's requirements | As above |

### 3.3 Interview and offer recipients

| Data | Why it is necessary | Kept until |
| --- | --- | --- |
| Name and email on an interview invitation | To run the interview | Listed in data summaries. The record holds no answers or recordings. |
| Live interview video and audio | Lets the interviewer and candidate talk in real time | **Not stored.** Interviews are not recorded. |
| Offer terms, signature (typed or drawn), IP address of signing | A valid, verifiable offer letter | Kept: a signed contract both parties may rely on |

### 3.4 Recruiters (account holders)

| Data | Why it is necessary | Kept until |
| --- | --- | --- |
| Name, work email, password (as a one-way hash only), company, contact person, mobile, address | To run the account and contact the company about its licence | The account is closed |
| Licence dates (from - to, active or paused) | To know whether the account may create new assessments | With the account |
| Hashed device, network and browser signals at sign-up | To stop repeated free trials. Stored only as one-way hashes. | With the account |

### 3.5 Help widget

| Data | Why it is necessary | Kept until |
| --- | --- | --- |
| Name, email, message | To answer the question | 90 days |

## 4. Consent (DPDP Act s.5, s.6; Rules r.3)

- Before an assessment starts, the candidate sees an itemised notice built from that assessment's own settings. An assessment without a camera does not mention snapshots. The notice names the hiring company, what is collected, why, who it is shared with, and how to use their rights.
- The candidate must tick two boxes: one to agree to the processing described, and one to confirm they are 18 or older.
- **The server refuses to start an attempt without both.** This is enforced on the server, not only in the page.
- Each consent is stored with the attempt: the time, the notice version, the 18+ confirmation, and whether proctoring applied.
- Job applicants give consent on the application form, and recruiters at sign-up.
- Consent can be withdrawn at any time through the request form. Withdrawing ends a running attempt; processing already done stays lawful.

## 5. AI and human decision-making

AI models mark written answers and code, and read and score resumes. Multiple-choice answers are marked against a fixed key. Scores are advice to the hiring company: a person there makes every hiring decision. A candidate can ask for a score to be reviewed by a person through the request form.

## 6. Retention and erasure (s.8(7), s.12)

- **Erasure on request** removes a person's assessment attempts and invitations (with their webcam snapshots and answer photos), job applications (row, resume text, AI profile and marks), and help-desk messages.
- Signed offer letters are kept, as contracts. A recruiter account is closed as a separate step, done by an operator. No payment or invoice data is held.
- **Automatic retention:** a daily sweep erases assessment attempts and applications a set number of days after they end (`CANDIDATE_RETENTION_DAYS`). It can also delete webcam snapshots earlier than the attempt itself (`PROCTORING_RETENTION_DAYS`).
- When a hiring company deletes an assessment or opening, its candidate data is deleted with it.

## 7. Sharing and processors (s.8(2), s.16)

Personal data is shared only with the hiring company concerned and with these service providers, only to run the platform:

| Provider | What for | Where |
| --- | --- | --- |
| Supabase (PostgreSQL) | Database hosting | Sweden (EU), `eu-north-1` |
| Render | API hosting | Outside India |
| Vercel | Website hosting | Outside India |
| Cloudinary | Storage of webcam snapshots, answer photos, signatures and logos | Outside India |
| Resend | Email delivery (codes, invitations, reports) | Japan, `ap-northeast-1` |
| AI model providers (Azure OpenAI, OpenAI, Anthropic, Google, Groq) | Marking written answers and code; reading and scoring resumes | United States / other |
| Judge0 (RapidAPI) | Running submitted code | Outside India |

None is in a country the Central Government has restricted under s.16. Data is disclosed to authorities only when the law requires it.

## 8. Data Principal rights (s.11 to s.14)

Through the request form at **www.ai4recruit.com/privacy/request**, a person can ask for:

- a summary of their data and who it was shared with (s.11);
- correction, completion or erasure (s.12);
- withdrawal of consent;
- redress of a grievance (s.13);
- a nominee to act for them (s.14).

The requester proves they own the email address with a one-time code. Requests are queued for an administrator with a due date, and answered within 90 days at the latest. If a complaint is not resolved, the person can take it to the Data Protection Board of India.

## 9. Children (s.9)

The platform is for adults. Candidates confirm they are 18 or older before an assessment starts, and children are never monitored by camera. If AI4RECRUIT learns it holds a child's data without verifiable parental consent, it erases that data.

## 10. Security (s.8(5)) and breach notification (s.8(6))

- All traffic uses HTTPS. The database is encrypted at rest by its provider.
- Passwords and verification codes are stored only as one-way hashes.
- Access is limited by role: a recruiter sees only their own candidates.
- Backups are kept for recovery.
- If a breach affects personal data, AI4RECRUIT informs the affected people and the Data Protection Board of India without delay, with what happened, its likely impact and the steps taken.

## 11. Grievance Officer

**Email:** ai4recruit@ai4recruit.com
**Phone:** 8867583329
**Address:** No. 30, 2nd Floor, 1st Main Bannerghatta Main Road, Opp. Gopalan Innovation Mall, BHCS Layout, BTM 2nd Stage, Bengaluru 560076

---

*This statement describes how the AI4RECRUIT platform works as built. The public privacy notice is at www.ai4recruit.com/privacy.*
