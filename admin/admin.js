/* Admin dashboard logic (no inline handlers; CSP-safe). */
const COLLECTIONS = [
  ["commodities", "Commodities (what's traded)"],
  ["prices", "Prices (admin-entered)"],
  ["crawled", "Crawled cache"],
  ["sources", "Source toggles"],
  ["seed", "Seed structure"],
  ["countries", "Countries (Nigeria first)"],
  ["news", "News / blog additions"],
  ["board", "Board / team"],
  ["pages", "Page copy overrides"],
  ["enquiries", "Trade Cocoa enquiries"],
  ["paystack-events", "Paystack events"],
  ["settings", "General settings"],
  ["payment", "Payment / deposit settings"]
];

const $ = id => document.getElementById(id);
let token = sessionStorage.getItem("admToken") || "";
let current = { collection: null, key: null };

async function api(path, opts = {}) {
  const r = await fetch("/api/trade/admin" + path, { ...opts, headers: { "Content-Type": "application/json", "x-admin-token": token, ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, ...j };
}

function msg(t, cls = "") { $("admMsg").textContent = t; $("admMsg").className = "adm-msg " + cls; }

async function connect() {
  token = $("admToken").value.trim();
  sessionStorage.setItem("admToken", token);
  const r = await api("?collection=settings");
  if (r.status === 200) { $("admMain").hidden = false; $("admStatus").textContent = r.dbConfigured ? "Connected · KV store active" : "Connected · NO KV store (nothing will persist)"; renderCollections(); }
  else if (r.status === 501) { $("admStatus").textContent = "Server says ADMIN_TOKEN not configured."; }
  else { $("admStatus").textContent = "Unauthorized."; }
}

function renderCollections() {
  const el = $("admCollections"); el.innerHTML = "";
  for (const [id, label] of COLLECTIONS) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "adm-col-btn"; b.textContent = label; b.dataset.collection = id;
    b.addEventListener("click", () => load(id));
    el.appendChild(b);
  }
}

async function load(collection) {
  current.collection = collection;
  $("admKeyLabel").textContent = collection + (current.key ? " : " + current.key : "");
  const qs = "?collection=" + encodeURIComponent(collection) + "&commodity=" + encodeURIComponent($("admCommodity").value || "cocoa") + ($("admKey").value.trim() ? "&key=" + encodeURIComponent($("admKey").value.trim()) : "");
  const r = await api(qs);
  if (r.status !== 200) { msg("load failed: " + (r.error || r.status), "err"); return; }
  const value = r.key ? r.value : (r.items && r.items.length ? r.items.map(x => ({ key: x.key, value: x.value })) : (r.base ?? []));
  $("admJson").value = JSON.stringify(value, null, 2);
  msg(r.dbConfigured ? "" : "No KV store — edits won't persist.");
}

async function save() {
  if (!current.collection) { msg("pick a collection first", "err"); return; }
  let body; try { body = JSON.parse($("admJson").value || "null"); } catch { msg("invalid JSON", "err"); return; }
  const key = $("admKey").value.trim();
  const qs = "?collection=" + encodeURIComponent(current.collection) + "&commodity=" + encodeURIComponent($("admCommodity").value || "cocoa") + (key ? "&key=" + encodeURIComponent(key) : "");
  const r = await api(qs, { method: "PUT", body: JSON.stringify(body) });
  msg(r.persisted ? "Saved." : ("Not persisted: " + (r.error || "no store")), r.persisted ? "ok" : "err");
}

$("admConnect").addEventListener("click", connect);
$("admReload").addEventListener("click", () => current.collection && load(current.collection));
$("admSave").addEventListener("click", save);
if (token) { $("admToken").value = token; connect(); }
