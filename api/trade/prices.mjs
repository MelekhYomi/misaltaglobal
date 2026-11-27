/* Misalta Trade X — commodity prices API.
   GET /api/trade/prices?commodity=cocoa&country=NG
   Merges: repo seed + crawled cache + admin-entered rows, applying
   admin source toggles. Nigeria first. NEVER returns invented
   prices; rows:[] + awaitingFeed:true when nothing genuine exists. */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { kvGet } from "../../lib/trade-db.mjs";
import { readSeedPrices } from "../../lib/trade-sources.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const K = {
  prices: c => `trade:prices:${c}`,
  crawled: c => `trade:crawled:${c}`,
  sources: c => `trade:sources:${c}`,
  seed: c => `trade:seed:${c}`,
  countries: c => `trade:countries:${c}`
};

export default async function handler(req, res) {
  if (req.method !== "GET") { res.status(405).json({ error: "GET only" }); return; }
  const url = new URL(req.url, "http://localhost");
  const commodity = (url.searchParams.get("commodity") || "cocoa").toLowerCase();
  const country = (url.searchParams.get("country") || "").toUpperCase();

  const seed = readSeedPrices() || {};
  const adminSeed = (await kvGet(K.seed(commodity))) || null;

  // source toggles: start from seed defaults, admin overrides in KV
  const baseSources = { ...((seed.sources) || {}) };
  const adminSources = (await kvGet(K.sources(commodity))) || {};
  const sources = {};
  for (const id of ["worldbank_pinksheet", "ngx", "ice", "admin"]) {
    const seedOn = baseSources[id]?.enabled ?? true;
    sources[id] = { enabled: adminSources[id]?.enabled ?? seedOn };
  }

  const adminRows = ((await kvGet(K.prices(commodity))) || []).filter(r => r && r.price != null);
  let crawledAll = await kvGet(K.crawled(commodity));
  if (!Array.isArray(crawledAll) || !crawledAll.length) {
    // committed snapshot fallback (real crawl; no KV provisioned yet)
    try {
      const p = join(ROOT, "data", "trade", `crawled-${commodity}.json`);
      const snap = JSON.parse(readFileSync(p, "utf8"));
      crawledAll = Array.isArray(snap?.results) ? snap.results : (Array.isArray(snap) ? snap : []);
    } catch { crawledAll = []; }
  }
  const crawledRows = (crawledAll || []).filter(r => r && r.price != null);

  let rows = [];
  if (sources.admin?.enabled) rows.push(...adminRows.map(r => ({ ...r, source: r.source || "admin" })));
  if (sources.worldbank_pinksheet?.enabled) rows.push(...crawledRows.filter(r => r.source === "worldbank_pinksheet" || r.scope === "international" && r.source !== "ngx"));
  if (sources.ngx?.enabled) rows.push(...crawledRows.filter(r => r.source === "ngx" || r.scope === "nigeria"));
  if (sources.ice?.enabled) rows.push(...crawledRows.filter(r => r.source === "ice"));

  // admin-seeded structure can carry countries
  let countries = (await kvGet(K.countries(commodity))) || seed.countries || [];
  if (adminSeed?.countries) countries = adminSeed.countries;

  // Nigeria first, then alphabetical; then international
  countries = [...countries].sort((a, b) => {
    if (a.code === "NG") return -1; if (b.code === "NG") return 1; return a.name.localeCompare(b.name);
  });

  if (country) rows = rows.filter(r => (r.countryCode || "").toUpperCase() === country || (r.scope === "international" && !r.countryCode));

  res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
  res.status(200).json({
    commodity,
    homeCountry: "NG",
    nigeriaFirst: true,
    countries,
    sources,
    rows,
    awaitingFeed: rows.length === 0,
    note: rows.length === 0 ? "No genuine price available yet — nothing shown; awaiting live feed or admin entry." : null,
    updatedAt: new Date().toISOString()
  });
}
