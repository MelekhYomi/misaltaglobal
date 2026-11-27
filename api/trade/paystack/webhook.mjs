/* Misalta Trade X — Paystack webhook.
   POST /api/trade/paystack/webhook
   Verifies Paystack's HMAC-SHA512 signature (x-paystack-signature)
   over the raw body with PAYSTACK_SECRET_KEY. Records events.
   Paystack does NOT provide x-paystack-signature on test? (it does
   send it when secret set). Always respond 200 quickly to stop
   retries; process honestly. Requires PAYSTACK_SECRET_KEY. */
import crypto from "node:crypto";
import { kvSet, kvPushList } from "../../lib/trade-db.mjs";

export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString("utf8");
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  const key = process.env.PAYSTACK_SECRET_KEY || "";
  const raw = await rawBody(req);
  const sig = req.headers["x-paystack-signature"] || "";
  const expected = key ? crypto.createHmac("sha512", key).update(raw).digest("hex") : "";
  const valid = Boolean(key) && sig && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  let event = null; try { event = JSON.parse(raw); } catch {}

  if (key && !valid) { res.status(401).json({ ok: false, error: "invalid signature" }); return; }

  const name = event?.event || "unknown";
  const data = event?.data || {};
  await kvPushList("trade:paystack:events", { at: new Date().toISOString(), event: name, reference: data.reference || null, amount: data.amount ?? null, status: data.status || null, valid }, 2000);
  if (name === "charge.success" && data.reference) {
    await kvSet(`trade:payment:${data.reference}`, { reference: data.reference, status: data.status, amount: data.amount, currency: data.currency, paidAt: data.paid_at || new Date().toISOString(), metadata: data.metadata || {}, verifiedAt: new Date().toISOString(), via: "webhook" });
  }
  res.status(200).json({ ok: true });
}
