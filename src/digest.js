// Optional daily email digest via Resend (https://resend.com, free tier).
// Skipped silently if RESEND_API_KEY or DIGEST_TO is not set.

export async function sendDigest(env, jobs) {
  if (!env.RESEND_API_KEY || !env.DIGEST_TO || jobs.length === 0) return;

  const rows = jobs
    .map(
      (j) => `
      <tr>
        <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;">
          <div style="font-weight:600;">${esc(j.title)} — ${esc(j.employer)}</div>
          <div style="color:#4b5563;font-size:13px;">${esc(j.location)} · ${esc(j.setting)} · hours countable: ${esc(j.hours_countable)}</div>
          <div style="color:#4b5563;font-size:13px;">${esc(j.why)}</div>
          <a href="${esc(j.url)}" style="font-size:13px;">View & apply</a>
        </td>
        <td style="padding:10px 12px;border-bottom:1px solid #e5e7eb;font-size:20px;font-weight:700;text-align:right;vertical-align:top;">${j.score}</td>
      </tr>`
    )
    .join("");

  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from: "Job Finder <onboarding@resend.dev>", // replace with verified domain sender later
      to: env.DIGEST_TO.split(",").map((s) => s.trim()),
      subject: `${jobs.length} new PT job${jobs.length === 1 ? "" : "s"} worth a look`,
      html: `<div style="font-family:system-ui,sans-serif;max-width:640px;">
        <h2 style="margin:0 0 12px;">New listings scored ${jobs[0]?.score >= 8 ? "🔥" : ""}</h2>
        <table style="border-collapse:collapse;width:100%;">${rows}</table>
      </div>`,
    }),
  });
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
