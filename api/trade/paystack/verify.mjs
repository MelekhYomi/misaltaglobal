/* Misalta Trade X — Paystack: verify a transaction by reference.
   GET /api/trade/paystack/verify?reference=...
   Confirms real paid status with Paystack; never trusts client.
   Requires PAYSTACK_SECRET_KEY. */
import { kvSet, dbConfigured } from "../../lib/trade-db.mjs";

export default async function handler(req, res) {
  const key = process.env.PAYSTACK_SECRET_KEY || "";
  if (!key) { res.status(501).json({ ok: false, error: "PAYSTACK_SECRET_KEY not configured" }); return; }
  const url = new URL(req.url, "http://localhost");
  const reference = url.searchParams.get("reference");
  if (!reference) { res.status(400).json({ ok: false, error: "reference required" }); return; }
  try {
    const r = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, { headers: { Authorization: `Bearer ${key}` } });
    const j = await r.json();
    const data = j?.data || {};
    const paid = data.status === "success";
    if (paid) {
      await kvSet(`trade:payment:${reference}`, { reference, status: data.status, amount: data.amount, currency: data.currency, paidAt: data.paid_at || new Date().toISOString(), channel: data.channel, metadata: data.metadata || {}, verifiedAt: new Date().toISOString() });
    }
    res.status(200).json({ ok: true, paid, status: data.status || null, amount: data.amount ?? null, currency: data.currency || null, reference, dbPersisted: dbConfigured });
  } catch (e) { res.status(502).json({ ok: false, error: String(e?.message || e) }); }
}
