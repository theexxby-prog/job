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
      // ?days=N overrides MAX_DAYS_OLD for one-off backfills
      const summary = await runPipeline(env, url.searchParams.get("days"));
      return json(summary);
    }

    if (url.pathname === "/status" && request.method === "POST") {
      const { id, status, saved } = await request.json();
      if (saved !== undefined) {
        await env.DB.prepare("UPDATE jobs SET saved = ? WHERE id = ?").bind(saved ? 1 : 0, id).run();
        return json({ ok: true });
      }
      if (!["new", "seen", "applied", "rejected"].includes(status)) {
        return json({ error: "bad status" }, 400);
      }
      await env.DB.prepare("UPDATE jobs SET status = ? WHERE id = ?").bind(status, id).run();
      return json({ ok: true });
    }

    if (url.pathname === "/") {
      const view = url.searchParams.get("view") || "active";
      const key = url.searchParams.get("key");
      if (view === "map") return mapView(env, key);
      return dashboard(env, view, key);
    }

    return new Response("Not found", { status: 404 });
  },
};

// ---------- pipeline ----------

async function runPipeline(env, daysOverride) {
  const { results, errors } = await fetchAdzuna(env, daysOverride);

  // Dedupe + insert
  let inserted = 0;
  const newIds = [];
  for (const job of results) {
    const hash = await sha1(
      `${norm(job.employer)}|${norm(job.title)}|${norm(job.location)}`
    );
    const res = await env.DB.prepare(
      `INSERT OR IGNORE INTO jobs (hash, title, employer, location, url, source, posted_date, salary_min, salary_max, description, lat, lng)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(hash, job.title, job.employer, job.location, job.url, job.source,
            job.posted_date, job.salary_min, job.salary_max, job.description,
            job.lat, job.lng)
      .run();
    if (res.meta.changes > 0) {
      inserted++;
      newIds.push(res.meta.last_row_id);
    } else if (job.lat != null) {
      // Duplicate listing: heal missing coordinates on rows from before geo support
      await env.DB.prepare(
        `UPDATE jobs SET lat = ?, lng = ? WHERE hash = ? AND lat IS NULL`
      ).bind(job.lat, job.lng, hash).run();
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

// ---------- shared page bits ----------

const NAV_VIEWS = [
  ["active", "Active", "/?key=%KEY%"],
  ["saved", "Saved", "/?view=saved&key=%KEY%"],
  ["map", "Map", "/?view=map&key=%KEY%"],
  ["applied", "Applied", "/?view=applied&key=%KEY%"],
  ["all", "All", "/?view=all&key=%KEY%"],
];

function navHtml(view, key) {
  return NAV_VIEWS.map(
    ([v, label, href]) =>
      `<a class="${view === v ? "on" : ""}" href="${href.replace("%KEY%", esc(key))}">${label}</a>`
  ).join("");
}

const BASE_CSS = `
  :root { --ink:#14201f; --paper:#fbfaf7; --line:#e2e0d8; --teal:#0f6b62; --amber:#a86a12; --red:#9c3325; --mut:#5c665f; }
  * { box-sizing:border-box; margin:0; }
  body { font:16px/1.5 system-ui,-apple-system,sans-serif; background:var(--paper); color:var(--ink); padding:20px 16px 60px; max-width:680px; margin:0 auto; }
  header { display:flex; justify-content:space-between; align-items:baseline; margin-bottom:6px; flex-wrap:wrap; gap:4px; }
  h1 { font-size:22px; letter-spacing:-.02em; }
  h1 span { color:var(--teal); }
  .lastrun { font-size:12px; color:var(--mut); margin-bottom:16px; }
  nav a { font-size:13px; color:var(--mut); text-decoration:none; margin-left:10px; }
  nav a.on { color:var(--teal); font-weight:600; }
  button:focus-visible, a:focus-visible { outline:2px solid var(--teal); outline-offset:2px; }`;

// ---------- dashboard ----------

async function dashboard(env, view, key) {
  const minScore = parseInt(env.MIN_SCORE || "6", 10);
  let where, order = "score DESC, posted_date DESC";
  if (view === "applied") where = `status = 'applied'`;
  else if (view === "saved") where = `saved = 1`;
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
          <button class="star ${j.saved ? "on" : ""}" data-saved="${j.saved ? 1 : 0}" onclick="toggleSave(${j.id},this)">${j.saved ? "★ Saved" : "☆ Save"}</button>
        </div>
      </div>
    </article>`).join("");

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PT Job Finder</title>
<style>
${BASE_CSS}
  .card { display:flex; gap:14px; background:#fff; border:1px solid var(--line); border-radius:10px; padding:14px; margin-bottom:12px; }
  .score { flex:0 0 46px; height:46px; border-radius:9px; display:grid; place-items:center; font-size:22px; font-weight:700; color:#fff; }
  .shi { background:var(--teal); } .smid { background:var(--amber); } .slo { background:#8a8f8b; }
  h2 { font-size:16px; line-height:1.3; } h2 a { color:var(--ink); text-decoration:none; } h2 a:hover { text-decoration:underline; }
  .meta { font-size:13px; color:var(--mut); margin:2px 0 6px; }
  .tags { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:6px; }
  .tag { font-size:11.5px; padding:2px 8px; border-radius:99px; background:var(--paper); border:1px solid var(--line); color:var(--mut); }
  .tag.ok { border-color:var(--teal); color:var(--teal); } .tag.bad { border-color:var(--red); color:var(--red); }
  .why { font-size:13.5px; color:#3c463f; margin-bottom:10px; }
  .actions { display:flex; flex-wrap:wrap; gap:8px; }
  .actions button { font:13px system-ui; padding:6px 14px; border-radius:7px; border:1px solid var(--teal); background:var(--teal); color:#fff; cursor:pointer; }
  .actions .ghost { background:transparent; color:var(--mut); border-color:var(--line); }
  .actions .star { background:transparent; color:var(--amber); border-color:var(--amber); }
  .actions .star.on { background:var(--amber); color:#fff; }
  .empty { text-align:center; color:var(--mut); padding:40px 0; }
</style></head>
<body>
<header>
  <h1>PT Job Finder <span>· NY/NJ</span></h1>
  <nav>${navHtml(view, key)}</nav>
</header>
<p class="lastrun">${lastRun ? `Last run ${esc(lastRun.ran_at)} UTC · ${lastRun.fetched} fetched, ${lastRun.inserted} new${lastRun.error ? ` · ⚠ ${esc(lastRun.error)}` : ""}` : "No runs yet — hit /run?key=… to start."}</p>
${cards || `<p class="empty">${view === "saved" ? "No saved jobs yet — tap ☆ Save on any listing to keep it here." : "Nothing here yet. New matches land every morning."}</p>`}
<script>
  async function setStatus(id, status) {
    await fetch('/status?key=${esc(key)}', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ id, status }) });
    document.querySelector('[data-id="'+id+'"]').style.opacity = .35;
  }
  async function toggleSave(id, btn) {
    const next = btn.dataset.saved === "1" ? 0 : 1;
    await fetch('/status?key=${esc(key)}', { method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify({ id, saved: next }) });
    btn.dataset.saved = String(next);
    btn.classList.toggle('on', next === 1);
    btn.textContent = next ? '★ Saved' : '☆ Save';
  }
</script>
</body></html>`;
  return new Response(html, { headers: { "content-type": "text/html;charset=utf-8" } });
}

// ---------- map view ----------

async function mapView(env, key) {
  const minScore = parseInt(env.MIN_SCORE || "6", 10);
  const { results: jobs } = await env.DB.prepare(
    `SELECT id, title, employer, location, url, score, saved, lat, lng
     FROM jobs
     WHERE status IN ('new','seen') AND score >= ? AND lat IS NOT NULL AND lng IS NOT NULL
     ORDER BY score DESC LIMIT 200`
  ).bind(minScore).all();

  const missing = (await env.DB.prepare(
    `SELECT count(*) AS n FROM jobs WHERE status IN ('new','seen') AND score >= ? AND lat IS NULL`
  ).bind(minScore).all()).results[0].n;

  const data = jobs.map((j) => ({
    id: j.id,
    t: esc(j.title),
    e: esc(j.employer),
    l: esc(j.location),
    u: esc(j.url),
    s: j.score,
    lat: j.lat,
    lng: j.lng,
  }));

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PT Job Finder · Map</title>
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
<style>
${BASE_CSS}
  body { max-width:none; padding:16px 12px 12px; display:flex; flex-direction:column; height:100dvh; }
  #map { flex:1; border:1px solid var(--line); border-radius:12px; min-height:300px; }
  .note { font-size:12px; color:var(--mut); margin:8px 2px 0; }
  .pop h3 { font-size:14px; margin:0 0 2px; } .pop p { font-size:12.5px; color:#444; margin:0 0 6px; }
  .pop .sc { display:inline-block; min-width:26px; text-align:center; border-radius:6px; color:#fff; font-weight:700; padding:1px 5px; margin-right:6px; }
  .pop a.btn { display:inline-block; font-size:13px; background:#0f6b62; color:#fff; text-decoration:none; padding:5px 12px; border-radius:7px; }
</style></head>
<body>
<header>
  <h1>PT Job Finder <span>· Map</span></h1>
  <nav>${navHtml("map", key)}</nav>
</header>
<div id="map"></div>
<p class="note">${jobs.length} active matches with locations${missing > 0 ? ` · ${missing} more without map data (see list view)` : ""} · teal = score 8+, amber = 6–7</p>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
<script>
  const JOBS = ${JSON.stringify(data).replace(/</g, "\\u003c")};
  const map = L.map('map');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);
  const seen = {};
  const pts = [];
  for (const j of JOBS) {
    // nudge exact-duplicate coordinates apart so stacked pins stay tappable
    const k = j.lat.toFixed(4) + ',' + j.lng.toFixed(4);
    const n = seen[k] = (seen[k] || 0) + 1;
    const lat = j.lat + (n - 1) * 0.0006, lng = j.lng + (n - 1) * 0.0006;
    pts.push([lat, lng]);
    const col = j.s >= 8 ? '#0f6b62' : '#a86a12';
    L.circleMarker([lat, lng], { radius: 9, fillColor: col, color: '#fff', weight: 2, fillOpacity: .95 })
      .addTo(map)
      .bindPopup('<div class="pop"><h3>' + j.t + '</h3><p>' + j.e + ' · ' + j.l + '</p>' +
        '<span class="sc" style="background:' + col + '">' + j.s + '</span>' +
        '<a class="btn" href="' + j.u + '" target="_blank" rel="noopener">View &amp; apply</a></div>');
  }
  if (pts.length) map.fitBounds(pts, { padding: [30, 30] });
  else map.setView([40.72, -74.05], 9);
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
