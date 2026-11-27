/* Misalta Trade X — Paystack: create a deposit transaction.
   POST /api/trade/paystack/create  { enquiryId, email, orderValueNGN, name }
   Deposit = orderValue * depositPercent (admin setting, default 10,
   honest flag: needs your legal/finance confirmation) OR a fixed
   minimum proof-of-intent fee when order value is unknown.
   Requires PAYSTACK_SECRET_KEY; otherwise 501. No payment taken
   until Paystack itself processes it; we never claim success here. */
import { kvGet, dbConfigured } from "../../lib/trade-db.mjs";

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  const key = process.env.PAYSTACK_SECRET_KEY || "";
  if (!key) { res.status(501).json({ ok: false, error: "PAYSTACK_SECRET_KEY not configured; payment not active" }); return; }

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  const email = body?.email;
  if (!email) { res.status(400).json({ ok: false, error: "email required" }); return; }

  const settings = (await kvGet("trade:settings:payment")) || {};
  const depositPercent = Number(settings.depositPercent ?? process.env.TRADE_DEPOSIT_PERCENT ?? 10);
  const currency = settings.currency || "NGN";
  const minDepositKobo = Number(settings.minDepositKobo ?? process.env.TRADE_MIN_DEPOSIT_KOBO ?? 0);
  const fixedFeeKobo = Number(settings.fixedProofOfIntentKobo ?? process.env.TRADE_PROOF_FEE_KOBO ?? 0);

  const orderValueMinor = Number(body?.orderValueMinor ?? body?.orderValueNGN != null ? (Number(body.orderValueNGN) * 100) : 0);
  let amountKobo = Math.round(orderValueMinor * (depositPercent / 100));
  if (fixedFeeKobo > 0 && (!orderValueMinor || amountKobo < fixedFeeKobo)) amountKobo = fixedFeeKobo; // proof-of-intent fee
  if (amountKobo < minDepositKobo) amountKobo = minDepositKobo;
  if (!(amountKobo > 0)) { res.status(400).json({ ok: false, error: "cannot determine deposit amount; need orderValue or a configured proof-of-intent fee" }); return; }

  const callbackUrl = body?.callbackUrl || `${new URL(req.url, "http://localhost").origin}/trade-x.html#trade-cocoa`;
  const reference = body?.reference || `txc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  try {
    const r = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email, amount: amountKobo, currency, reference, callback_url: callbackUrl,
        metadata: { kind: "Misalta Trade X deposit", enquiryId: body?.enquiryId || null, depositPercent, orderValueMinor, dbConfigured }
      })
    });
    const j = await r.json();
    if (!j?.status || !j?.data?.authorization_url) { res.status(502).json({ ok: false, error: "Paystack init failed", paystack: j }); return; }
    res.status(200).json({
      ok: true, reference, amountKobo, currency, depositPercent,
      authorizationUrl: j.data.authorization_url, accessCode: j.data.access_code,
      note: "Redirect the customer to authorizationUrl. Confirm with /api/trade/paystack/verify or the webhook; we do not mark paid here."
    });
  } catch (e) { res.status(502).json({ ok: false, error: String(e?.message || e) }); }
}
