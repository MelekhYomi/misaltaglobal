/* Misalta Trade X — commodity price sources + crawler adapters.
   HONESTY RULES:
   - Never invent a price. If a source can't be reached, isn't
     licensed, or its terms forbid scraping, return ok:false and
     no rows.
   - Bloomberg/Reuters-style licensed terminals require a paid
     licence and are NOT scraped. Use their official APIs with your
     own credentials if you license them.
   - Every stored row records source, sourceUrl, period, currency,
     unit, fetchedAt and license note.

   Source registry (admin can enable/disable; "use all, switch off
   any from admin"). */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const SOURCES = {
  worldbank_pinksheet: {
    id: "worldbank_pinksheet",
    name: "World Bank Pink Sheet (commodity prices, monthly)",
    homepage: "https://www.worldbank.org/en/research/commodity-markets",
    dataUrl: "https://thedocs.worldbank.org/en/doc/5d903e848db1d1b83e0ec8f744e55570-0350012021/related/CMO-Historical-Data-Monthly.xlsx",
    scope: "international",
    license: "World Bank: freely reusable with attribution; check current terms",
    licensed: false,
    requiresKey: false,
    defaultEnabled: true
  },
  ngx: {
    id: "ngx",
    name: "Nigerian Exchange (NGX) — commodity market data",
    homepage: "https://ngxgroup.com/",
    dataUrl: "https://ngxgroup.com/", // no documented free public API; adapter does not scrape
    scope: "nigeria",
    license: "Check NGX terms; use official NGX data licence / NAFEM feed where available",
    licensed: true,                 // treat as licensed until you confirm otherwise
    requiresKey: true,              // e.g. NGX API key / NAFEM feed credentials
    defaultEnabled: true,           // you chose to include it; still no-op without key/endpoint
    envKey: "NGX_API_URL",          // optional: point at a licensed NGX/NAFEM endpoint
    envToken: "NGX_API_TOKEN"
  },
  ice: {
    id: "ice",
    name: "ICE Futures / cocoa exchange prices (licensed)",
    homepage: "https://www.ice.com/",
    dataUrl: "",                    // paid market data; official API only
    scope: "international",
    license: "Licensed market data — requires ICE subscription; NOT scraped",
    licensed: true,
    requiresKey: true,
    defaultEnabled: false,          // off until you add licensed keys
    envKey: "ICE_API_URL",
    envToken: "ICE_API_TOKEN"
  },
  admin: {
    id: "admin",
    name: "Misalta admin-entered prices",
    homepage: "",
    scope: "both",
    license: "Your own data; you vouch for source accuracy",
    licensed: false,
    requiresKey: false,
    defaultEnabled: true
  }
};

const COMMODITIES = {
  cocoa: { name: "Cocoa", pinkSheetColumn: "Cocoa", unit: "kg" },
  cassava: { name: "Cassava", pinkSheetColumn: null, unit: "tonne" } // no international benchmark in Pink Sheet; admin/NGX
};

export function commodities() { return Object.entries(COMMODITIES).map(([id, v]) => ({ id, ...v })); }

/* ---------- World Bank Pink Sheet adapter (REAL, tested offline) ---------- */
export async function crawlWorldBankPinkSheet(commodity = "cocoa") {
  const src = SOURCES.worldbank_pinksheet;
  const spec = COMMODITIES[commodity];
  if (!spec || !spec.pinkSheetColumn) return { ok: false, source: src.id, error: `no Pink Sheet column for ${commodity}`, rows: [] };
  try {
    const r = await fetch(src.dataUrl, { headers: { "User-Agent": "MisaltaSite/1.0" } });
    if (!r.ok) return { ok: false, source: src.id, error: `HTTP ${r.status}`, rows: [] };
    const buf = Buffer.from(await r.arrayBuffer());
    const { default: XLSX } = await import("xlsx");
    const wb = XLSX.read(buf, { type: "buffer" });
    const wsName = wb.SheetNames.find(n => /monthly prices/i.test(n)) || wb.SheetNames[0];
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wsName], { header: 1, raw: true });
    // locate header row + target column by name
    let headerRow = -1, col = -1;
    for (let i = 0; i < Math.min(rows.length, 20); i++) {
      const idx = (rows[i] || []).findIndex(h => String(h || "").trim().toLowerCase() === spec.pinkSheetColumn.toLowerCase());
      if (idx >= 0) { headerRow = i; col = idx; break; }
    }
    if (col < 0) return { ok: false, source: src.id, error: `column "${spec.pinkSheetColumn}" not found`, rows: [] };
    const unit = String((rows[headerRow + 1] || [])[col] || "").replace(/[()]/g, "") || spec.unit;
    const series = [];
    for (const row of rows) {
      const period = String(row?.[0] || "");
      if (!/^\d{4}M\d{2}$/.test(period)) continue;
      const v = row[col];
      if (typeof v === "number" && Number.isFinite(v)) series.push({ period, value: v });
    }
    const latest = series[series.length - 1] || null;
    const fetchedAt = new Date().toISOString();
    const out = latest ? [{
      commodity, name: spec.name,
      price: latest.value, currency: "USD", unit, period: latest.period,
      country: null, countryCode: null, scope: "international",
      source: src.id, sourceName: src.name, sourceUrl: src.dataUrl,
      license: src.license, fetchedAt
    }] : [];
    return { ok: Boolean(latest), source: src.id, rows: out, seriesCount: series.length, error: latest ? null : "no numeric series found" };
  } catch (e) { return { ok: false, source: src.id, error: String(e?.message || e), rows: [] }; }
}

/* ---------- NGX adapter (honest: no public scraping; uses licensed endpoint if provided) ---------- */
export async function crawlNGX(commodity = "cocoa") {
  const src = SOURCES.ngx;
  const url = process.env.NGX_API_URL || "";
  const token = process.env.NGX_API_TOKEN || "";
  if (!url) return { ok: false, source: src.id, error: "NGX_API_URL not configured; no licensed NGX/NAFEM feed; not scraping", rows: [] };
  try {
    const r = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {}, });
    if (!r.ok) return { ok: false, source: src.id, error: `HTTP ${r.status}`, rows: [] };
    const j = await r.json();
    // Licensed feed shape is provider-specific; store raw + map obvious fields, never invent.
    const rawRows = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
    const fetchedAt = new Date().toISOString();
    const rows = rawRows.map(x => ({
      commodity, name: COMMODITIES[commodity]?.name || commodity,
      price: Number(x.price ?? x.value ?? x.last) || null,
      currency: x.currency || "NGN", unit: x.unit || COMMODITIES[commodity]?.unit || null,
      period: x.period || x.date || null, country: "Nigeria", countryCode: "NG", scope: "nigeria",
      source: src.id, sourceName: src.name, sourceUrl: url, license: src.license, fetchedAt, raw: x
    })).filter(r => r.price != null);
    return { ok: true, source: src.id, rows, error: null, rawCount: rawRows.length };
  } catch (e) { return { ok: false, source: src.id, error: String(e?.message || e), rows: [] }; }
}

/* ---------- ICE adapter (honest: licensed only) ---------- */
export async function crawlICE(commodity = "cocoa") {
  const src = SOURCES.ice;
  const url = process.env.ICE_API_URL || "";
  const token = process.env.ICE_API_TOKEN || "";
  if (!url || !token) return { ok: false, source: src.id, error: "ICE licensed API not configured; not scraping", rows: [] };
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) return { ok: false, source: src.id, error: `HTTP ${r.status}`, rows: [] };
    const j = await r.json();
    const rawRows = Array.isArray(j) ? j : (Array.isArray(j?.data) ? j.data : []);
    const fetchedAt = new Date().toISOString();
    const rows = rawRows.map(x => ({
      commodity, name: COMMODITIES[commodity]?.name || commodity,
      price: Number(x.price ?? x.settle ?? x.value) || null, currency: x.currency || "USD",
      unit: x.unit || "kg", period: x.period || x.date || null, scope: "international",
      source: src.id, sourceName: src.name, sourceUrl: url, license: src.license, fetchedAt, raw: x
    })).filter(r => r.price != null);
    return { ok: true, source: src.id, rows, error: null, rawCount: rawRows.length };
  } catch (e) { return { ok: false, source: src.id, error: String(e?.message || e), rows: [] }; }
}

export async function crawlSource(id, commodity = "cocoa") {
  switch (id) {
    case "worldbank_pinksheet": return crawlWorldBankPinkSheet(commodity);
    case "ngx": return crawlNGX(commodity);
    case "ice": return crawlICE(commodity);
    case "admin": return { ok: true, source: "admin", rows: [], note: "admin-entered; see admin dashboard" };
    default: return { ok: false, source: id, error: "unknown source", rows: [] };
  }
}

/* ---------- repo snapshot (used when no DB is provisioned) ---------- */
export function readSeedPrices() {
  try {
    const p = join(ROOT, "data", "trade", "prices.json");
    return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
  } catch { return null; }
}
