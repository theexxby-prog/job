// Scores one job listing against the candidate profile via the Anthropic API.
// Returns { score, hours_countable, setting, why } or null on failure.

const MODEL = "claude-haiku-4-5"; // cheap + fast; bump to claude-sonnet-4-6 if scoring feels off

export async function scoreJob(env, job) {
  const prompt = `You are screening job listings for a specific candidate.

CANDIDATE PROFILE:
${env.PROFILE}

JOB LISTING:
Title: ${job.title}
Employer: ${job.employer}
Location: ${job.location}
Salary: ${job.salary_min ? `$${job.salary_min}-$${job.salary_max}` : "not listed"}
Description: ${job.description.slice(0, 3000)}

Evaluate this listing. Respond with ONLY a JSON object, no markdown fences, no preamble:
{
  "score": <integer 1-10, overall fit for this candidate>,
  "hours_countable": "<yes|no|unclear — will she work directly under licensed physical therapists, so hours count for PTCAS observation/experience?>",
  "setting": "<outpatient|inpatient|snf|pediatric|home_health|other>",
  "why": "<one sentence, max 20 words, why this score>"
}

Scoring guidance:
- 8-10: PT aide/rehab tech under licensed PTs, good NJ/NYC-metro location, hours clearly countable
- 5-7: relevant role but unclear supervision, awkward location, or part-time only
- 1-4: wrong role (gym trainer, front desk, requires PT/PTA license), or hours won't count`;

  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 300,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = (data.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("")
      .replace(/```json|```/g, "")
      .trim();
    const parsed = JSON.parse(text);
    if (typeof parsed.score !== "number") return null;
    return {
      score: Math.max(1, Math.min(10, Math.round(parsed.score))),
      hours_countable: ["yes", "no", "unclear"].includes(parsed.hours_countable)
        ? parsed.hours_countable
        : "unclear",
      setting: parsed.setting || "other",
      why: (parsed.why || "").slice(0, 200),
    };
  } catch {
    return null;
  }
}
