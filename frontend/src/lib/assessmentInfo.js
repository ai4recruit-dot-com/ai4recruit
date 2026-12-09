/**
 * Everything the candidate-facing screens need to *describe* an assessment.
 *
 * The candidate pages used to hard-code their copy: a fixed bullet list that
 * talked about a webcam whether or not one was used, said "questions" even for
 * a coding round, and never mentioned the role or the instructions the
 * recruiter had typed in. This module derives all of that from the assessment
 * itself, so one assessment reads as an electrician trade test and another
 * reads as a senior backend coding round without either being special-cased.
 */

const EXPERIENCE_LABELS = {
  junior: 'Entry level',
  mid: 'Mid level',
  senior: 'Senior level',
  lead: 'Lead / principal level',
};

/* Words that should stay lower-case in the middle of a job title. */
const MINOR_WORDS = new Set(['a', 'an', 'and', 'at', 'de', 'for', 'in', 'of', 'or', 'the', 'to', 'with']);

/**
 * Present a job title the way a person would write it. Recruiters type
 * "electrician", "senior QA engineer", "iOS developer" - we capitalise the
 * plain words and leave anything that already carries capitals alone, so
 * "QA" and "iOS" survive intact.
 */
export function formatRole(role) {
  const text = String(role || '').trim();
  if (!text) return 'Assessment';
  return text
    .split(/\s+/)
    .map((word, i) => {
      if (/[A-Z]/.test(word)) return word;                       // QA, iOS, .NET
      if (i > 0 && MINOR_WORDS.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

/** "Senior level · 7 yrs experience" - whichever parts the recruiter supplied. */
export function experienceLabel(assessment) {
  const level = EXPERIENCE_LABELS[assessment?.experienceLevel] || null;
  const years =
    typeof assessment?.yearsOfExperience === 'number' && assessment.yearsOfExperience >= 0
      ? assessment.yearsOfExperience
      : null;
  if (level && years !== null) {
    return `${level} · ${years} ${years === 1 ? 'yr' : 'yrs'} experience`;
  }
  if (level) return level;
  if (years !== null) return `${years} ${years === 1 ? 'yr' : 'yrs'} experience`;
  return null;
}

/** Seconds → the shortest phrasing that is still unambiguous. */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${total} sec`;
  const mins = Math.round(total / 60);
  if (mins < 60) return `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem ? `${hrs} hr ${rem} min` : `${hrs} hr`;
}

/** How long a single topic is allowed to take, in seconds. */
export function topicSeconds(topic) {
  if (!topic) return 0;
  if (topic.type === 'code' || topic.type === 'case') return topic.timeLimit || 0;
  return (topic.timePerQuestion || 0) * (topic.questionCount || 0);
}

/** The per-topic line shown on the topic chips: "60s per question" / "45 min". */
export function topicPace(topic) {
  if (topic?.type === 'code' || topic?.type === 'case') return formatDuration(topic.timeLimit || 0);
  if (topic?.type === 'written') return `${formatDuration(topic.timePerQuestion || 0)} per answer`;
  return `${topic?.timePerQuestion || 0}s per question`;
}

/** What a topic's items are called: "3 questions", "1 case study". */
export function topicItemsLabel(topic) {
  const n = topic?.questionCount || 0;
  if (topic?.type === 'code') return `${n} ${pluralize(n, 'challenge')}`;
  if (topic?.type === 'case') return `${n} case ${n === 1 ? 'study' : 'studies'}`;
  if (topic?.type === 'written') return `${n} written ${pluralize(n, 'answer')}`;
  return `${n} Q`;
}

/**
 * The page that runs a topic. Each test type has its own screen; when one
 * finishes it hands the next topic to whichever page runs that type.
 */
export function topicRoute(assessmentId, topic) {
  if (topic?.type === 'code') return `/assess/${assessmentId}/code`;
  if (topic?.type === 'case' || topic?.type === 'written') return `/assess/${assessmentId}/answer`;
  return `/assess/${assessmentId}/take`;
}

export function pluralize(count, singular, plural) {
  return count === 1 ? singular : (plural || `${singular}s`);
}

/**
 * One pass over the topics, producing every number and flag the candidate
 * screens display. Counts come from the topics themselves rather than an
 * assumed fixed size, because recruiters set the count per skill.
 */
export function summarizeAssessment(assessment) {
  const topics = Array.isArray(assessment?.topics) ? assessment.topics : [];
  const mcqTopics = topics.filter(t => (t.type || 'mcq') === 'mcq');
  const codeTopics = topics.filter(t => t.type === 'code');
  const openTopics = topics.filter(t => t.type === 'case' || t.type === 'written');

  const mcqCount = mcqTopics.reduce((sum, t) => sum + (t.questionCount || 0), 0);
  const codeCount = codeTopics.reduce((sum, t) => sum + (t.questionCount || 0), 0);
  const caseCount = openTopics.filter(t => t.type === 'case').reduce((sum, t) => sum + (t.questionCount || 0), 0);
  const writtenCount = openTopics.filter(t => t.type === 'written').reduce((sum, t) => sum + (t.questionCount || 0), 0);
  const totalSeconds = topics.reduce((sum, t) => sum + topicSeconds(t), 0);

  // Per-question time only reads as a single figure when every MCQ topic
  // agrees on it; otherwise the instructions describe it per topic instead.
  const paces = [...new Set(mcqTopics.map(t => t.timePerQuestion).filter(Boolean))];

  return {
    topics,
    topicCount: topics.length,
    mcqTopics,
    codeTopics,
    hasMcq: mcqCount > 0,
    hasCode: codeCount > 0,
    hasOpen: caseCount + writtenCount > 0,
    isMixed: mcqCount > 0 && codeCount > 0,
    mcqCount,
    codeCount,
    caseCount,
    writtenCount,
    totalItems: mcqCount + codeCount + caseCount + writtenCount,
    totalSeconds,
    totalMinutes: Math.ceil(totalSeconds / 60),
    uniformPace: paces.length === 1 ? paces[0] : null,
    cameraOn: assessment?.cameraEnabled !== false,
    role: formatRole(assessment?.position),
    experience: experienceLabel(assessment),
    recruiterNote: (assessment?.instructions || '').trim() || null,
    expiresAt: assessment?.expiresAt || null,
  };
}

/** A short, human sentence naming what the candidate is about to sit. */
export function assessmentKindLabel(summary) {
  if (summary.hasOpen) return 'Competency assessment';
  if (summary.isMixed) return 'Skills & coding assessment';
  if (summary.hasCode) return 'Coding assessment';
  return 'Technical skills assessment';
}

/**
 * The instruction list, assembled from this assessment's actual shape.
 * Each entry is { id, icon, title, body } - `icon` names a glyph the page maps
 * to a real SVG, so no copy here depends on emoji rendering.
 */
export function buildInstructions(assessment) {
  const s = summarizeAssessment(assessment);
  const items = [];

  items.push({
    id: 'single-attempt',
    icon: 'alert',
    title: 'One attempt only',
    body: 'Once you begin you cannot restart, pause, or re-take this assessment. Start only when you are ready.',
  });

  items.push({
    id: 'verify',
    icon: 'shield',
    title: 'Email verification',
    body: 'We send a 6-digit code to the address your invitation was sent to. Enter it to unlock the assessment.',
  });

  // What you will actually be asked - the part that differs most between a
  // trade-skills test and a coding round.
  if (s.hasOpen) {
    const parts = [
      s.mcqCount ? `${s.mcqCount} multiple-choice ${pluralize(s.mcqCount, 'question')}` : null,
      s.codeCount ? `${s.codeCount} coding ${pluralize(s.codeCount, 'challenge')}` : null,
      s.caseCount ? `${s.caseCount} case ${s.caseCount === 1 ? 'study' : 'studies'}` : null,
      s.writtenCount ? `${s.writtenCount} written ${pluralize(s.writtenCount, 'question')}` : null,
    ].filter(Boolean);
    items.push({
      id: 'format',
      icon: 'list',
      title: parts.join(', ').replace(/, ([^,]*)$/, ' and $1'),
      body: `Across ${s.topicCount} ${pluralize(s.topicCount, 'skill')}, in about ${formatDuration(s.totalSeconds)} in total. Case studies and written questions are answered in your own words; for a case study you can also attach photos of a plan or diagram you draw on paper.`,
    });
  } else if (s.isMixed) {
    items.push({
      id: 'format',
      icon: 'list',
      title: `${s.mcqCount} ${pluralize(s.mcqCount, 'question')} and ${s.codeCount} coding ${pluralize(s.codeCount, 'challenge')}`,
      body: `Across ${s.topicCount} ${pluralize(s.topicCount, 'topic')}, in about ${formatDuration(s.totalSeconds)} in total. Multiple-choice sections come with a per-question timer; coding sections are timed as a whole.`,
    });
  } else if (s.hasCode) {
    items.push({
      id: 'format',
      icon: 'code',
      title: `${s.codeCount} coding ${pluralize(s.codeCount, 'challenge')}`,
      body: `You get ${formatDuration(s.totalSeconds)} in total. Write and run your solution in the built-in editor, then submit - you can move between challenges freely until you do.`,
    });
  } else {
    items.push({
      id: 'format',
      icon: 'list',
      title: `${s.mcqCount} multiple-choice ${pluralize(s.mcqCount, 'question')}`,
      body: s.uniformPace
        ? `Across ${s.topicCount} ${pluralize(s.topicCount, 'topic')}, ${s.uniformPace} seconds per question - about ${formatDuration(s.totalSeconds)} in total.`
        : `Across ${s.topicCount} ${pluralize(s.topicCount, 'topic')}, about ${formatDuration(s.totalSeconds)} in total. The time allowed per question varies by topic.`,
    });
  }

  // Timing rules read differently for a per-question timer than for a
  // whole-section budget, so only state the rule that applies.
  if (s.hasMcq) {
    items.push({
      id: 'timing',
      icon: 'clock',
      title: 'Each question is timed',
      body: 'A question auto-submits when its timer runs out and the assessment moves on. You cannot go back to a previous question, so answer before moving forward.',
    });
  }
  if (s.hasCode) {
    items.push({
      id: 'code-timing',
      icon: 'clock',
      title: 'The coding section is timed as a whole',
      body: 'Your work is submitted automatically when the countdown ends. Run your code against the sample tests as you go - only your latest code counts.',
    });
  }

  if (s.hasOpen) {
    items.push({
      id: 'open-timing',
      icon: 'clock',
      title: 'Written sections are timed as a whole',
      body: 'Each case study or set of written questions has one countdown. You can move between its questions freely, and your answers are submitted automatically when the time runs out.',
    });
  }

  // Proctoring: exactly what is monitored, and nothing that isn't.
  items.push(
    s.cameraOn
      ? {
          id: 'proctoring',
          icon: 'camera',
          title: 'Camera and microphone proctoring is on',
          body: 'Your camera and microphone stay on for the whole assessment. We capture periodic snapshots, check that one person - you - stays in frame and facing the screen, and listen for talking or other voices. Audio is never recorded; only sound levels are checked. Tab-switching, copying and pasting are recorded too, and every flag is shared with the recruiter.',
        }
      : {
          id: 'proctoring',
          icon: 'shield',
          title: 'No webcam needed',
          body: 'This assessment is not camera-proctored. Tab-switching, copying and pasting are still recorded and shared with the recruiter.',
        }
  );

  items.push({
    id: 'environment',
    icon: 'wifi',
    title: 'Before you start',
    body: s.cameraOn
      ? 'Sit alone in a completely quiet, well-lit room with a stable internet connection, with your face clearly visible to the camera. Nobody else may be in the room or in view, and you should not speak during the assessment.'
      : 'Find a quiet place with a stable internet connection.',
  });

  items.push({
    id: 'stay',
    icon: 'window',
    title: 'Stay on this page',
    body: 'Do not refresh, close, or navigate away once you have begun - leaving is recorded as an integrity event and you may lose the time remaining.',
  });

  return items;
}
