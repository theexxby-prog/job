import { fetchAdzuna } from "./sources/adzuna.js";
import { scoreJob } from "./score.js";
import { sendDigest } from "./digest.js";
import { page, esc, ICON_B64 } from "./ui.js";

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
    const key = url.searchParams.get("key");

    if (url.pathname === "/run") {
      // ?days=N overrides MAX_DAYS_OLD for one-off backfills
      const summary = await runPipeline(env, url.searchParams.get("days"));
      return json(summary);
    }

    if (url.pathname === "/manifest.json") {
      return json({
        name: "PT Job Finder",
        short_name: "PT Jobs",
        start_url: `/?key=${key}`,
        scope: "/",
        display: "standalone",
        background_color: "#f7f6f2",
        theme_color: "#0f6b62",
        icons: [
          { src: `data:image/png;base64,${ICON_B64}`, sizes: "180x180", type: "image/png", purpose: "any" },
        ],
      });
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

// ---------- shared queries ----------

async function tabCounts(env, minScore) {
  const r = (await env.DB.prepare(
    `SELECT
       sum(status IN ('new','seen') AND score >= ?) AS active,
       sum(saved = 1) AS saved,
       sum(status = 'applied') AS applied
     FROM jobs`
  ).bind(minScore).all()).results[0];
  return { active: r.active || 0, saved: r.saved || 0, applied: r.applied || 0 };
}

async function lastRunLine(env) {
  const r = (await env.DB.prepare(
    `SELECT ran_at, fetched, inserted, error FROM runs ORDER BY id DESC LIMIT 1`
  ).all()).results[0];
  if (!r) return `<p class="lastrun">No runs yet — open /run?key=… to start.</p>`;
  const when = String(r.ran_at || "").replace("T", " ").slice(0, 16);
  return `<p class="lastrun${r.error ? " warn" : ""}">Updated ${esc(when)} UTC · ${r.fetched} seen, ${r.inserted} new${r.error ? ` · ⚠ ${esc(r.error)}` : ""}</p>`;
}

// ---------- dashboard ----------

const VIEW_META = {
  active: { title: "New matches", empty: ["🌱", "All caught up", "Fresh listings land every morning at 6am."] },
  saved: { title: "Saved", empty: ["☆", "Nothing saved yet", "Tap ☆ Save on a job to keep it here for later."] },
  applied: { title: "Applied", empty: ["✓", "No applications yet", "Mark a job Applied and it shows up here."] },
  all: { title: "Everything", empty: ["📋", "Nothing scored yet", "Run the pipeline to pull in listings."] },
};

async function dashboard(env, view, key) {
  const minScore = parseInt(env.MIN_SCORE || "6", 10);
  let where;
  if (view === "applied") where = `status = 'applied'`;
  else if (view === "saved") where = `saved = 1`;
  else if (view === "all") where = `score IS NOT NULL`;
  else where = `status IN ('new','seen') AND score >= ${minScore}`; // active

  const { results: jobs } = await env.DB.prepare(
    `SELECT * FROM jobs WHERE ${where} ORDER BY score DESC, posted_date DESC LIMIT 100`
  ).all();

  const counts = await tabCounts(env, minScore);
  const meta = VIEW_META[view] || VIEW_META.active;

  const cards = jobs.map((j) => {
    const cls = j.score >= 8 ? "shi" : j.score >= 6 ? "smid" : "slo";
    const hours = j.hours_countable ?? "?";
    const pay = money(j.salary_min, j.salary_max);
    const full = String(j.description || "").replace(/\s+/g, " ").trim();
    const desc = full.slice(0, 900);
    return `
    <article class="card" data-id="${j.id}" data-score="${j.score ?? 0}" data-hours="${esc(hours)}">
      <details>
        <summary>
          <span class="score ${cls}">${j.score ?? "–"}</span>
          <span class="sum">
            <span class="ttl">${esc(j.title)}</span>
            <span class="sub">${esc(j.employer)}</span>
            <span class="chips">
              <span class="pill loc">📍 ${esc(shortLoc(j.location))}</span>
              <span class="pill ${hours === "yes" ? "ok" : hours === "no" ? "no" : ""}">${hours === "yes" ? "✓ hours count" : hours === "no" ? "hours won't count" : "hours unclear"}</span>
              <span class="pill">${esc(j.setting ?? "other")}</span>
              ${pay ? `<span class="pill">${pay}</span>` : ""}
              ${j.saved ? `<span class="pill sv js-savedpill">★ saved</span>` : ""}
            </span>
          </span>
          <svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>
        </summary>
        <div class="detail">
          ${j.why ? `<p class="why">${esc(j.why)}</p>` : ""}
          <div class="kv">
            <span class="pill">📍 ${esc(j.location)}</span>
            <span class="pill">posted ${esc(j.posted_date || "?")}</span>
            ${j.status && j.status !== "new" ? `<span class="pill">${esc(j.status)}</span>` : ""}
          </div>
          <div class="actions">
            <a class="btn primary" href="${esc(j.url)}" target="_blank" rel="noopener">View &amp; apply ↗</a>
            <button class="btn star${j.saved ? " on" : ""}" data-saved="${j.saved ? 1 : 0}" onclick="toggleSave(${j.id},this)">${j.saved ? "★ Saved" : "☆ Save"}</button>
            <button class="btn" onclick="act(${j.id},'applied','Marked applied')">✓ Applied</button>
            <button class="btn ghost" style="grid-column:1 / -1" onclick="act(${j.id},'rejected','Skipped')">Not for me</button>
          </div>
          ${desc ? `<p class="desc">${esc(desc)}${full.length > 900 ? "…" : ""}</p><button class="more" onclick="this.previousElementSibling.classList.toggle('open');this.textContent=this.previousElementSibling.classList.contains('open')?'Show less':'Read full description'">Read full description</button>` : ""}
        </div>
      </details>
    </article>`;
  }).join("");

  const showFilters = view === "active" || view === "all";
  const body = `
<header id="hdr">
  <div class="htop">
    <h1>PT Jobs <em>· ${esc(meta.title)}</em></h1>
    <span class="count" id="cnt">${jobs.length} job${jobs.length === 1 ? "" : "s"}</span>
  </div>
  ${await lastRunLine(env)}
</header>
${showFilters ? `<div class="filters">
  <button class="chip on" data-f="all">All</button>
  <button class="chip" data-f="hours">✓ Hours count</button>
  <button class="chip" data-f="top">Score 8+</button>
</div>` : ""}
<main class="wrap">
${cards || `<p class="empty"><b>${meta.empty[0]}</b>${esc(meta.empty[1])}<br><span style="font-size:13px">${esc(meta.empty[2])}</span></p>`}
</main>`;

  const script = `
async function toggleSave(id, btn) {
  const next = btn.dataset.saved === "1" ? 0 : 1;
  btn.dataset.saved = String(next);
  btn.classList.toggle('on', next === 1);
  btn.textContent = next ? '★ Saved' : '☆ Save';
  const card = btn.closest('.card');
  let pill = card.querySelector('.js-savedpill');
  if (next && !pill) {
    pill = document.createElement('span');
    pill.className = 'pill sv js-savedpill';
    pill.textContent = '★ saved';
    card.querySelector('.chips').appendChild(pill);
  } else if (!next && pill) { pill.remove(); }
  await post({ id, saved: next });
  toast(next ? 'Saved for later' : 'Removed from saved');
}
function act(id, status, msg) {
  const card = document.querySelector('.card[data-id="' + id + '"]');
  card.classList.add('gone');
  setTimeout(() => card.classList.add('hide'), 260);
  post({ id, status });
  recount();
  toast(msg, () => {
    post({ id, status: 'new' });
    card.classList.remove('hide');
    requestAnimationFrame(() => card.classList.remove('gone'));
    recount();
  });
}
function recount() {
  const n = [...document.querySelectorAll('.card')].filter(c => !c.classList.contains('hide') && !c.classList.contains('filtered')).length;
  document.getElementById('cnt').textContent = n + (n === 1 ? ' job' : ' jobs');
}
document.querySelectorAll('.chip').forEach(chip => chip.onclick = () => {
  document.querySelectorAll('.chip').forEach(c => c.classList.remove('on'));
  chip.classList.add('on');
  const f = chip.dataset.f;
  document.querySelectorAll('.card').forEach(c => {
    const ok = f === 'all' || (f === 'hours' && c.dataset.hours === 'yes') || (f === 'top' && +c.dataset.score >= 8);
    c.classList.toggle('filtered', !ok);
    c.classList.toggle('hide', !ok);
  });
  recount();
});
const hdr = document.getElementById('hdr');
addEventListener('scroll', () => hdr.classList.toggle('stuck', scrollY > 4), { passive:true });
`;

  return html(page({ title: `PT Jobs · ${meta.title}`, view, key, body, script, counts }));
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

  const counts = await tabCounts(env, minScore);
  const data = jobs.map((j) => ({
    id: j.id, t: j.title, e: j.employer, l: j.location,
    u: j.url, s: j.score, sv: j.saved ? 1 : 0, lat: j.lat, lng: j.lng,
  }));

  const head = `<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
<style>
  body { max-width:none; }
  .maphead { padding:calc(env(safe-area-inset-top) + 12px) 14px 8px; }
  #map { height:calc(100dvh - var(--tabh) - env(safe-area-inset-bottom) - 92px); min-height:320px; margin:0 10px; border:1px solid var(--line); border-radius:14px; z-index:1; }
  .note { font-size:11.5px; color:var(--mut); padding:7px 16px 0; }
  .leaflet-popup-content-wrapper { border-radius:12px; }
  .leaflet-popup-content { margin:11px 13px; width:210px !important; }
  .pop h3 { font-size:14px; line-height:1.3; margin:0 0 3px; color:#16211f; }
  .pop p { font-size:12px; color:#5f6a63; margin:0 0 9px; }
  .pop .row { display:flex; gap:6px; }
  .pop a.go, .pop button.sv {
    font:600 12.5px/1 -apple-system,system-ui,sans-serif; padding:9px 10px; border-radius:8px;
    text-decoration:none; display:inline-flex; align-items:center; justify-content:center; cursor:pointer;
  }
  .pop a.go { background:#0f6b62; color:#fff; flex:1; }
  .pop button.sv { background:#fff; border:1px solid #d8d6ce; color:#a2670f; }
  .pop button.sv.on { background:#a2670f; border-color:#a2670f; color:#fff; }
</style>`;

  const body = `
<header class="maphead">
  <div class="htop">
    <h1>PT Jobs <em>· Map</em></h1>
    <span class="count">${jobs.length} pinned</span>
  </div>
</header>
<div id="map"></div>
<p class="note">Teal = score 8+, amber = 6–7${missing > 0 ? ` · ${missing} without map data` : ""} · tap a pin for details</p>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>`;

  const script = `
const JOBS = ${JSON.stringify(data).replace(/</g, "\\u003c")};
const map = L.map('map', { zoomControl:false });
L.control.zoom({ position:'bottomright' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom:19, attribution:'&copy; OpenStreetMap'
}).addTo(map);
function e(s){ const d=document.createElement('div'); d.textContent=s==null?'':s; return d.innerHTML; }
const seen = {}, pts = [];
for (const j of JOBS) {
  const k = j.lat.toFixed(4) + ',' + j.lng.toFixed(4);
  const n = seen[k] = (seen[k] || 0) + 1;         // fan out pins stacked on one clinic
  const lat = j.lat + (n-1)*0.0007, lng = j.lng + (n-1)*0.0007;
  pts.push([lat, lng]);
  const col = j.s >= 8 ? '#0f6b62' : '#a2670f';
  L.circleMarker([lat, lng], { radius:10, fillColor:col, color:'#fff', weight:2.5, fillOpacity:.96 })
    .addTo(map)
    .bindPopup('<div class="pop"><h3>' + e(j.t) + '</h3><p>' + e(j.e) + ' · ' + e(j.l) + ' · score ' + j.s + '</p>' +
      '<div class="row"><a class="go" href="' + e(j.u) + '" target="_blank" rel="noopener">View &amp; apply</a>' +
      '<button class="sv' + (j.sv ? ' on' : '') + '" data-saved="' + j.sv + '" onclick="mapSave(' + j.id + ',this)">' + (j.sv ? '★' : '☆') + '</button></div></div>');
}
if (pts.length) map.fitBounds(pts, { padding:[34,34] }); else map.setView([40.72,-74.05], 9);
async function mapSave(id, btn) {
  const next = btn.dataset.saved === "1" ? 0 : 1;
  btn.dataset.saved = String(next);
  btn.classList.toggle('on', next === 1);
  btn.textContent = next ? '★' : '☆';
  await post({ id, saved: next });
  toast(next ? 'Saved for later' : 'Removed from saved');
}
// recenter on her location when permission is granted
map.locate({ setView:false });
map.on('locationfound', (ev) => {
  L.circleMarker(ev.latlng, { radius:7, fillColor:'#2563eb', color:'#fff', weight:2.5, fillOpacity:1 })
    .addTo(map).bindPopup('You are here');
});
`;

  return html(page({ title: "PT Jobs · Map", view: "map", key, head, body, script, counts }));
}

// ---------- utils ----------

function norm(s) {
  return String(s ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}
async function sha1(s) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Adzuna locations read "East Rutherford, Bergen County" — keep the most
// recognizable part so it fits a phone-width chip.
function shortLoc(s) {
  const parts = String(s ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return "";
  if (parts[0].length > 18 && parts.length > 1) return parts[parts.length - 1];
  return parts[0];
}

// Compact pay label: Adzuna gives annual figures, often as a single estimate.
function money(min, max) {
  if (!min) return null;
  const k = (n) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${Math.round(n)}`);
  const suffix = min >= 1000 ? "/yr" : "/hr";
  if (max && Math.round(max) !== Math.round(min)) return `${k(min)}–${k(max)}${suffix}`;
  return `~${k(min)}${suffix}`;
}
function html(body) {
  // never cache: a bookmarked phone should always see the current job list
  return new Response(body, {
    headers: { "content-type": "text/html;charset=utf-8", "cache-control": "no-store" },
  });
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), { status, headers: { "content-type": "application/json" } });
}
