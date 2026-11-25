// Judge0 CE API wrapper for running candidate code
// Free tier: https://rapidapi.com/judge0-official/api/judge0-ce

const JUDGE0_URL = process.env.JUDGE0_API_URL || 'https://judge0-ce.p.rapidapi.com';
const JUDGE0_KEY = process.env.JUDGE0_API_KEY || '';

// Judge0 language IDs for common languages
export const LANGUAGE_IDS = {
  javascript: 63,   // Node.js 12
  python: 71,       // Python 3.8
  java: 62,         // Java 13
  cpp: 54,          // C++ 17
  typescript: 74,   // TypeScript 3.7
  go: 60,           // Go 1.13
  rust: 73,         // Rust 1.40
  sql: 82,          // SQL (SQLite 3.27)
};

export const SUPPORTED_LANGUAGES = Object.keys(LANGUAGE_IDS);

export async function runCode({ code, language, stdin = '' }) {
  const languageId = LANGUAGE_IDS[language];
  if (!languageId) throw new Error(`Unsupported language: ${language}`);

  // Submit
  const submitRes = await fetch(`${JUDGE0_URL}/submissions?base64_encoded=false&wait=false`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-RapidAPI-Key': JUDGE0_KEY,
      'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com',
    },
    body: JSON.stringify({
      source_code: code,
      language_id: languageId,
      stdin,
      cpu_time_limit: 5,
      memory_limit: 128000,
    }),
  });

  if (!submitRes.ok) {
    const text = await submitRes.text();
    throw new Error(`Judge0 submission failed: ${submitRes.status} ${text}`);
  }

  const { token } = await submitRes.json();

  // Poll for result (max 10s)
  for (let i = 0; i < 20; i++) {
    await new Promise(r => setTimeout(r, 500));
    const pollRes = await fetch(
      `${JUDGE0_URL}/submissions/${token}?base64_encoded=false&fields=stdout,stderr,status,time,memory,compile_output`,
      {
        headers: {
          'X-RapidAPI-Key': JUDGE0_KEY,
          'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com',
        },
      }
    );
    const result = await pollRes.json();
    if (result.status?.id > 2) {
      // status 3 = Accepted, others = error/TLE/WA
      return {
        stdout: result.stdout || '',
        stderr: result.stderr || result.compile_output || '',
        status: result.status?.description || 'Unknown',
        statusId: result.status?.id,
        time: result.time,
        memory: result.memory,
        accepted: result.status?.id === 3,
      };
    }
  }

  throw new Error('Code execution timed out');
}
