import { fetchAdzuna } from "./sources/adzuna.js";
import { scoreJob } from "./score.js";
import { sendDigest } from "./digest.js";

const SCORE_CAP_PER_RUN = 50; // max Claude calls per run (cost guard)

export default {
  // Daily cron
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runPipeline(env));
  },

  async fetch(request, env) {
    const url = new URL(request.url);

    // Simple gate: every route requires ?key=ACCESS_KEY
    if (url.searchParams.get("key") !== env.ACCESS_KEY) {
      return new Response("Not found", { status: 404 });
    }

    if (url.pathname === "/run") {
      const summary = await runPipeline(env);
      return json(summary);
    }

    if (url.pathname === "/status" && request.method === "POST") {
      const { id, status } = await request.json();
      if (!["new", "seen", "applied", "rejected"].includes(status)) {
        return json({ error: "bad status" }, 400);
      }
      await env.DB.prepare("UPDATE jobs SET status = ? WHERE id = ?").bind(status, id).run();
      return json({ ok: true });
    }

    if (url.pathname === "/") {
      const view = url.searchParams.get("view") || "active";
      return dashboard(env, view, url.searchParams.get("key"));
    }

    return new Response("Not found", { status: 404 });
  },
};

// ---------- pipeline ----------

async function runPipeline(env) {
  const { results, errors } = await fetchAdzuna(env);

  // Dedupe + insert
  let inserted = 0;
  const newIds = [];
  for (const job of results) {
    const hash = await sha1(
      `${norm(job.employer)}|${norm(job.title)}|${norm(job.location)}`
    );
    const res = await env.DB.prepare(
      `INSERT OR IGNORE INTO jobs (hash, title, employer, location, url, source, posted_date, salary_min, salary_max, description)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(hash, job.title, job.employer, job.location, job.url, job.source,
            job.posted_date, job.salary_min, job.salary_max, job.description)
      .run();
    if (res.meta.changes > 0) {
      inserted++;
      newIds.push(res.meta.last_row_id);
    }
  }

  // Score unscored rows (new this run + any stragglers), capped
  const unscored = await env.DB.prepare(
    `SELECT * FROM jobs WHERE score IS NULL ORDER BY id DESC LIMIT ?`
  ).bind(SCORE_CAP_PER_RUN).all();

  let scored = 0;
  const digestJobs = [];
  const minScore = parseInt(env.MIN_SCORE || "6", 10);

  for (const row of unscored.results) {
    const s = await scoreJob(env, row);
    if (!s) continue;
    await env.DB.prepare(
      `UPDATE jobs SET score = ?, hours_countable = ?, setting = ?, why = ? WHERE id = ?`
    ).bind(s.score, s.hours_countable, s.setting, s.why, row.id).run();
    scored++;
    if (s.score >= minScore && newIds.includes(row.id)) {
      digestJobs.push({ ...row, ...s });
    }
  }

  digestJobs.sort((a, b) => b.score - a.score);
  await sendDigest(env, digestJobs);

  await env.DB.prepare(
    `INSERT INTO runs (source, fetched, inserted, scored, error) VALUES (?, ?, ?, ?, ?)`
  ).bind("adzuna", results.length, inserted, scored, errors.join("; ") || null).run();

  return { fetched: results.length, inserted, scored, surfaced: digestJobs.length, errors };
}

// ---------- dashboard ----------

async function dashboard(env, view, key) {
  const minScore = parseInt(env.MIN_SCORE || "6", 10);
  let where, order = "score DESC, posted_date DESC";
  if (view === "applied") where = `status = 'applied'`;
  else if (view === "all") where = `score IS NOT NULL`;
  else where = `status IN ('new','seen') AND score >= ${minScore}`; // active

  const { results: jobs } = await env.DB.prepare(
    `SELECT * FROM jobs WHERE ${where} ORDER BY ${order} LIMIT 100`
  ).all();

  const lastRun = (await env.DB.prepare(
    `SELECT ran_at, fetched, inserted, error FROM runs ORDER BY id DESC LIMIT 1`
  ).all()).results[0];

  const cards = jobs.map((j) => `
    <article class="card" data-id="${j.id}">
      <div class="score s${j.score >= 8 ? "hi" : j.score >= 6 ? "mid" : "lo"}">${j.score ?? "–"}</div>
      <div class="body">
        <h2><a href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.title)}</a></h2>
        <p class="meta">${esc(j.employer)} · ${esc(j.location)}${j.salary_min ? ` · $${fmt(j.salary_min)}–$${fmt(j.salary_max)}` : ""}</p>
        <p class="tags">
          <span class="tag ${j.hours_countable === "yes" ? "ok" : j.hours_countable === "no" ? "bad" : ""}">hours: ${esc(j.hours_countable ?? "?")}</span>
          <span class="tag">${esc(j.setting ?? "?")}</span>
          <span class="tag">${esc(j.posted_date ?? "")}</span>
        </p>
        <p class="why">${esc(j.why ?? "")}</p>
        <div class="actions">
          <button onclick="setStatus(${j.id},'applied')">Applied</button>
          <button class="ghost" onclick="setStatus(${j.id},'rejected')">Skip</button>
        </div>
      </div>
    </article>`).join("");

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PT Job Finder</title>
<style>
  :root { --ink:#14201f; --paper:#fbfaf7; --line:#e2e0d8; --teal:#0f6b62; --amber:#a86a12; --red:#9c3325; --mut:#5c665f; }
  * { box-sizing:border-box; margin:0; }
  body { font:16px/1.5 system-ui,-apple-system,sans-serif; background:var(--paper); color:var(--ink); padding:20px 16px 60px; max-width:680px; margin:0 auto; }
  header { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:6px; }
  h1 { font-size:22px; letter-spacing:-.02em; }
  h1 span { color:var(--teal); }
  .lastrun { font-size:12px; color:var(--mut); margin-bottom:16px; }
  nav a { font-size:13px; color:var(--mut); text-decoration:none; margin-left:12px; }
  nav a.on { color:var(--teal); font-weight:600; }
  .card { display:flex; gap:14px; background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px; margin-bottom:12px; }
  .score { flex:0 0 46px; height:46px; border-radius:9px; display:grid; place-items:center; font-size:22px; font-weight:700; color:#fff; }
  .shi { background:var(--teal); } .smid { background:var(--amber); } .slo { background:#8a8f8b; }
  h2 { font-size:16px; line-height:1.3; } h2 a { color:var(--ink); text-decoration:none; } h2 a:hover { text-decoration:underline; }
  .meta { font-size:13px; color:var(--mut); margin:2px 0 6px; }
  .tags { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:6px; }
  .tag { font-size:11.5px; padding:2px 8px; border-radius:99px; background:var(--paper); border:1px solid var(--line); color:var(--mut); }
  .tag.ok { border-color:var(--teal); color:var(--teal); } .tag.bad { border-color:var(--red); color:var(--red); }
  .why { font-size:13.5px; color:#3c463f; margin-bottom:10px; }
  .actions button { font:13px system-ui; padding:6px 14px; border-radius:7px; border:1px solid var(--teal); background:var(--teal); color:#fff; cursor:pointer; margin-right:8px; }
  .actions .ghost { background:transparent; color:var(--mut); border-color:var(--line); }
  .empty { text-align:center; color:var(--mut); padding:40px 0; }
  button:focus-visible, a:focus-visible { outline:2px solid var(--teal); outline-offset:2px; }
</style></head>
<body>
<header>
  <h1>PT Job Finder <span>· NY/NJ</span></h1>
  <nav>
    <a class="${view === "active" ? "on" : ""}" href="/?key=${esc(key)}">Active</a>
    <a class="${view === "applied" ? "on" : ""}" href="/?view=applied&key=${esc(key)}">Applied</a>
    <a class="${view === "all" ? "on" : ""}" href="/?view=all&key=${esc(key)}">All</a>
  </nav>
</header>
<p class="lastrun">${lastRun ? `Last run ${esc(lastRun.ran_at)} UTC · ${lastRun.fetched} fetched, ${lastRun.inserted} new${lastRun.error ? ` · ⚠ ${esc(lastRun.error)}` : ""}` : "No runs yet — hit /run?key=… to start."}</p>
${cards || `<p class="empty">Nothing here yet. New matches land every morning.</p>`}
<script>
  async function setStatus(id, status) {
    await fetch('/status?key=${esc(key)}', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ id, status }) });
    document.querySelector('[data-id="'+id+'"]').style.opacity = .35;
  }
</script>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html;charset=utf-8" } });
}

// ---------- utils ----------

function norm(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}
async function sha1(s) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmt(n) { return Math.round(n).toLocaleString("en-US"); }
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), { status, headers: { "content-type": "application/json" } });
}
