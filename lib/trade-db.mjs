/* Misalta Trade X — storage abstraction.
   Uses Vercel KV (REST-compatible Redis, e.g. Upstash) when the
   environment provides KV_REST_API_URL + KV_REST_API_TOKEN
   (or UPSTASH_REDIS_REST_URL/TOKEN). With no store configured it
   falls back to per-instance memory + repo seed data and reports
   dbConfigured=false so callers can answer honestly. No secrets in
   code; nothing is persisted silently. */

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

export const dbConfigured = Boolean(KV_URL && KV_TOKEN);

const mem = new Map();

async function kv(command, ...args) {
  const path = [command, ...args.map(a => encodeURIComponent(String(a)))].join("/");
  const r = await fetch(`${KV_URL}/${path}`, {
    method: command === "GET" || command === "KEYS" ? "GET" : "POST",
    headers: { Authorization: `Bearer ${KV_TOKEN}` }
  });
  if (!r.ok) throw new Error(`KV ${command} failed: ${r.status}`);
  return r.json();
}

export async function kvGet(key) {
  if (!dbConfigured) return mem.has(key) ? mem.get(key) : null;
  try {
    const j = await kv("GET", key);
    if (j == null || j.result == null) return null;
    try { return JSON.parse(j.result); } catch { return j.result; }
  } catch { return null; }
}

export async function kvSet(key, value) {
  mem.set(key, value);
  if (!dbConfigured) return { ok: true, persisted: false };
  try { await kv("SET", key, JSON.stringify(value)); return { ok: true, persisted: true }; }
  catch (e) { return { ok: false, persisted: false, error: String(e) }; }
}

export async function kvKeys(prefix) {
  if (!dbConfigured) return [...mem.keys()].filter(k => k.startsWith(prefix));
  try { const j = await kv("KEYS", prefix + "*"); return Array.isArray(j.result) ? j.result : []; }
  catch { return []; }
}

export async function kvPushList(key, value, cap = 5000) {
  const list = (await kvGet(key)) || [];
  list.push(value);
  const trimmed = list.slice(-cap);
  await kvSet(key, trimmed);
  return trimmed;
}
