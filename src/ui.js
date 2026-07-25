// Shared UI shell: design tokens, icons, bottom tab bar, and the page wrapper.
// Mobile-first — sized for a phone in one hand, degrades fine on desktop.

export const ICON_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAALQAAAC0CAYAAAA9zQYyAAACkklEQVR42u3asQ0CMRBFQXdAj6T0HxtRABmc1u/mpFfAfk94aw3/Hq/n1pyWD1jgARbgEAtukAU2yLoFbI+kDGwPowRqj6EMbA+gDGrDK4Pa4MqgNrQyqA2sDGrDKoPaoMqgNqRSqI2oDGgDKoPacEqhNpoyoA2mFGpjKQPaUEqhNpIyoA2kFGrjCGhpImjDKIXaKAJaAlr6M2iDKIXaGAJaAloCWgJaQEtAS6NAG0Ip1EYQ0BLQ0kGga99VD+DbQANta6CBBhpooIE2MtBAAw000EDbGmiggQYaaKCNDDTQQAMNNNC2BhpooH//MJP/2nLP9rcdAO4BGgD3AA0A0EC7B2gA3AM0AO4BGgD3AA0A0EC7B2gA3AM0AO4BGgD3AA0A0EC7B2gA3AM0AO4BGgD3AA0A0EC7B2gA3AM0AO4BGgD3AO0eoA3mHqABcA/Qx3wnPibQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADDTTQQAMNNNBAAw000EADHUUDNNACGmh5H6CBBtpgQAMNNNBAC2ig5X2ABhpogwENNNBAAy2ggZb3ARpooA0GNNBAAw20gAZa3gdooIEGGmiggQYaaAENtIA2GNBAAw000EADDbS8D9AC2mBAAw000EADDTTQ8j5AC2iDAQ000EADDRrQQMv7AC2gDQb0rUFLQEtAS0ALaOlA0J/PEMpgBlpAS0BLQEtAC2iDCGhpJGiolcIMtICWgJYuAg21UpiBFtDSZNBQK4UZaOVAQ60UZqCVAw21UpiBVg401Ephhlo5zEArBxpqpTBDrRxmqJXDDLVymKFWDjPUymGGWjnMUCuHGWzlIEOtJGawlYMMtpKQwVYSMtxad/s8OsDAC9gv3xt04kzXyfB//AAAAABJRU5ErkJggg==";

// Bottom tab bar: [view id, label, href template, icon path(s)]
const TABS = [
  ["active", "Jobs", "/?key=%KEY%", `<path d="M4 6h16M4 12h16M4 18h10"/>`],
  ["saved", "Saved", "/?view=saved&key=%KEY%", `<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>`],
  ["map", "Map", "/?view=map&key=%KEY%", `<path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/>`],
  ["applied", "Applied", "/?view=applied&key=%KEY%", `<path d="M20 6.5L9.5 17 4 11.5"/>`],
  ["all", "All", "/?view=all&key=%KEY%", `<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>`],
];

export function tabBar(view, key, counts = {}) {
  const items = TABS.map(([v, label, href, icon]) => {
    const n = counts[v];
    return `<a class="tab${view === v ? " on" : ""}" href="${href.replace("%KEY%", esc(key))}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>
      <span>${label}</span>
      ${n ? `<b class="badge">${n > 99 ? "99+" : n}</b>` : ""}
    </a>`;
  }).join("");
  return `<nav class="tabbar">${items}</nav>`;
}

export const CSS = `
:root {
  --paper:#f7f6f2; --card:#fff; --ink:#16211f; --mut:#5f6a63; --line:#e4e2da;
  --teal:#0f6b62; --teal-soft:#e6f0ee; --amber:#a2670f; --amber-soft:#fbf0dd;
  --red:#9c3325; --shadow:0 1px 2px rgba(20,32,31,.06), 0 4px 12px rgba(20,32,31,.05);
  --tabh:60px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper:#111614; --card:#1a211f; --ink:#e9ece9; --mut:#98a49d; --line:#2a332f;
    --teal:#3fae9f; --teal-soft:#16302c; --amber:#d69a45; --amber-soft:#33261288;
    --red:#e0705d; --shadow:0 1px 2px rgba(0,0,0,.4), 0 4px 14px rgba(0,0,0,.3);
  }
}
* { box-sizing:border-box; margin:0; -webkit-tap-highlight-color:transparent; }
html { -webkit-text-size-adjust:100%; }
body {
  font:16px/1.5 -apple-system,BlinkMacSystemFont,system-ui,"Segoe UI",sans-serif;
  background:var(--paper); color:var(--ink);
  padding:0 0 calc(var(--tabh) + env(safe-area-inset-bottom));
  max-width:620px; margin:0 auto; overflow-wrap:anywhere;
}
.wrap { padding:0 14px; }

/* header */
header {
  position:sticky; top:0; z-index:20; background:var(--paper);
  padding:calc(env(safe-area-inset-top) + 12px) 14px 8px;
  border-bottom:1px solid transparent; transition:border-color .2s;
}
header.stuck { border-bottom-color:var(--line); }
.htop { display:flex; align-items:center; justify-content:space-between; gap:10px; }
h1 { font-size:19px; font-weight:680; letter-spacing:-.02em; }
h1 em { font-style:normal; color:var(--teal); font-weight:600; }
.count { font-size:13px; color:var(--mut); white-space:nowrap; }
.lastrun { font-size:11.5px; color:var(--mut); margin-top:3px; }
.lastrun.warn { color:var(--red); }

/* filter chips */
.filters { display:flex; gap:7px; overflow-x:auto; padding:10px 14px 4px; scrollbar-width:none; }
.filters::-webkit-scrollbar { display:none; }
.chip {
  flex:0 0 auto; font:13px/1 inherit; font-weight:550; padding:9px 14px; border-radius:99px;
  border:1px solid var(--line); background:var(--card); color:var(--mut); cursor:pointer;
}
.chip.on { background:var(--teal); border-color:var(--teal); color:#fff; }

/* cards */
.card {
  background:var(--card); border:1px solid var(--line); border-radius:14px;
  margin-bottom:9px; box-shadow:var(--shadow); overflow:hidden;
  transition:opacity .25s, transform .25s;
}
.card.gone { opacity:0; transform:translateX(-16px); }
.card.hide { display:none; }
summary { display:flex; gap:11px; align-items:flex-start; padding:12px 13px; cursor:pointer; list-style:none; min-height:64px; }
summary::-webkit-details-marker { display:none; }
.score {
  flex:0 0 40px; height:40px; border-radius:11px; display:grid; place-items:center;
  font-size:18px; font-weight:720; color:#fff; letter-spacing:-.03em;
}
.shi { background:var(--teal); } .smid { background:var(--amber); } .slo { background:#8a918c; }
.sum { flex:1; min-width:0; }
.ttl {
  display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;
  font-size:15px; font-weight:620; line-height:1.28; letter-spacing:-.01em;
}
.sub {
  display:-webkit-box; -webkit-line-clamp:1; -webkit-box-orient:vertical; overflow:hidden;
  font-size:12.5px; color:var(--mut); margin-top:2px;
}
.chips { display:flex; flex-wrap:wrap; gap:5px; margin-top:6px; }
.pill {
  font-size:11px; font-weight:550; padding:2.5px 8px; border-radius:99px;
  background:var(--paper); border:1px solid var(--line); color:var(--mut);
}
.pill.ok { background:var(--teal-soft); border-color:transparent; color:var(--teal); }
.pill.no { border-color:var(--red); color:var(--red); }
.pill.sv { background:var(--amber-soft); border-color:transparent; color:var(--amber); }
.pill.loc { font-weight:600; color:var(--ink); }
.chev { flex:0 0 auto; align-self:center; color:var(--mut); transition:transform .2s; }
details[open] .chev { transform:rotate(90deg); }

/* expanded detail */
.detail { padding:0 13px 13px; border-top:1px solid var(--line); margin-top:2px; padding-top:11px; }
.why { font-size:13.5px; color:var(--ink); background:var(--teal-soft); padding:9px 11px; border-radius:9px; margin-bottom:10px; }
.desc {
  font-size:13px; color:var(--mut); line-height:1.55; margin:12px 0 0;
  display:-webkit-box; -webkit-line-clamp:6; -webkit-box-orient:vertical; overflow:hidden;
}
.desc.open { -webkit-line-clamp:unset; }
.more { font:600 12.5px/1 inherit; background:none; border:none; color:var(--teal); cursor:pointer; padding:8px 0 0; }
.kv { display:flex; flex-wrap:wrap; gap:5px; margin-bottom:12px; }
.actions { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
.btn {
  font:14px/1 inherit; font-weight:600; padding:0 12px; height:44px; border-radius:10px;
  border:1px solid var(--line); background:var(--card); color:var(--ink);
  display:inline-flex; align-items:center; justify-content:center; gap:6px;
  cursor:pointer; text-decoration:none;
}
.btn.primary { grid-column:1 / -1; background:var(--teal); border-color:var(--teal); color:#fff; }
.btn.star.on { background:var(--amber); border-color:var(--amber); color:#fff; }
.btn.ghost { color:var(--mut); }
.btn:active { transform:scale(.985); }

.empty { text-align:center; color:var(--mut); padding:56px 20px; font-size:14.5px; }
.empty b { display:block; font-size:34px; margin-bottom:10px; opacity:.5; }

/* bottom tab bar */
.tabbar {
  position:fixed; left:0; right:0; bottom:0; z-index:30; display:flex;
  background:color-mix(in srgb, var(--card) 88%, transparent);
  -webkit-backdrop-filter:saturate(180%) blur(14px); backdrop-filter:saturate(180%) blur(14px);
  border-top:1px solid var(--line); padding-bottom:env(safe-area-inset-bottom);
}
.tab {
  flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:3px;
  height:var(--tabh); text-decoration:none; color:var(--mut); font-size:10.5px; font-weight:560;
  position:relative;
}
.tab svg { width:22px; height:22px; fill:none; stroke:currentColor; stroke-width:1.7; stroke-linecap:round; stroke-linejoin:round; }
.tab.on { color:var(--teal); }
.tab.on svg { stroke-width:2.1; }
.badge {
  position:absolute; top:6px; left:calc(50% + 7px); min-width:16px; height:16px; padding:0 4px;
  border-radius:99px; background:var(--teal); color:#fff; font-size:9.5px; font-weight:700;
  display:grid; place-items:center; font-style:normal;
}
.tab.on .badge { background:var(--teal); }

/* toast */
.toast {
  position:fixed; left:50%; bottom:calc(var(--tabh) + env(safe-area-inset-bottom) + 12px);
  transform:translate(-50%,16px); opacity:0; visibility:hidden;
  z-index:40; background:var(--ink); color:var(--paper); border-radius:12px;
  padding:11px 12px 11px 16px; display:flex; align-items:center; gap:14px; font-size:14px;
  box-shadow:0 6px 24px rgba(0,0,0,.25); max-width:calc(100% - 28px);
  transition:transform .28s cubic-bezier(.2,.9,.3,1.2), opacity .2s, visibility .28s;
}
.toast.up { transform:translate(-50%,0); opacity:1; visibility:visible; }
.toast button { font:600 14px/1 inherit; background:none; border:none; color:#6fd3c4; cursor:pointer; padding:4px 6px; }
:focus-visible { outline:2px solid var(--teal); outline-offset:2px; }
`;

export function page({ title, view, key, head = "", body, script = "", counts = {} }) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0f6b62" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#111614" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="PT Jobs">
<meta name="mobile-web-app-capable" content="yes">
<meta name="robots" content="noindex,nofollow">
<link rel="apple-touch-icon" href="data:image/png;base64,${ICON_B64}">
<link rel="icon" href="data:image/png;base64,${ICON_B64}">
<link rel="manifest" href="/manifest.json?key=${esc(key)}">
<title>${esc(title)}</title>
${head}
<style>${CSS}</style>
</head>
<body>
${body}
${tabBar(view, key, counts)}
<div class="toast" id="toast"><span id="toastmsg"></span><button id="toastundo">Undo</button></div>
<script>
const KEY = ${JSON.stringify(key ?? "")};
function post(payload) {
  return fetch('/status?key=' + encodeURIComponent(KEY), {
    method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(payload)
  });
}
let toastTimer, undoFn;
function toast(msg, onUndo) {
  const t = document.getElementById('toast');
  document.getElementById('toastmsg').textContent = msg;
  undoFn = onUndo;
  document.getElementById('toastundo').style.display = onUndo ? '' : 'none';
  t.classList.add('up');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('up'), 4500);
}
document.getElementById('toastundo').onclick = () => {
  if (undoFn) undoFn();
  document.getElementById('toast').classList.remove('up');
};
${script}
</script>
</body></html>`;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
