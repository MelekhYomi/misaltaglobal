/* Misalta Trade X — Trade Cocoa enquiry intake.
   POST /api/trade/enquiry
   Tight validation, stores the enquiry (Vercel KV when provisioned),
   optionally forwards a notification email via Web3Forms, and tells
   the client the truth about what happened. If no backend is
   provisioned it returns 501 so the browser can fall back.
   NOTHING here takes a payment — payment happens via /paystack/*,
   and "deposit before meeting" is only real once Paystack keys
   are configured. */
import { kvSet, kvPushList, dbConfigured } from "../../lib/trade-db.mjs";

const REQUIRED = ["Name", "Email"];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function validate(b) {
  const errs = [];
  if (!b || typeof b !== "object") return ["body must be an object"];
  for (const k of REQUIRED) if (!String(b[k] || "").trim()) errs.push(`${k} is required`);
  if (b.Email && !EMAIL.test(String(b.Email).trim())) errs.push("Email is not valid");
  if (b.Quantity != null && b.Quantity !== "" && !(Number(b.Quantity) > 0)) errs.push("Quantity must be a positive number");
  if (b.Country && String(b.Country).trim().length < 2) errs.push("Country is required (use ISO code or full name)");
  return errs;
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.status(405).json({ error: "POST only" }); return; }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
  const errs = validate(body);
  if (errs.length) { res.status(400).json({ ok: false, errors: errs }); return; }

  const id = `txc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const enquiry = {
    id, kind: "Misalta Trade X - Trade Cocoa", receivedAt: new Date().toISOString(),
    commodity: body.Commodity || "Cocoa", country: body.Country || null,
    priceBasis: body.PriceBasis || null, priceBasisValue: body.PriceBasisValue ?? null,
    priceSource: body.PriceSource || null, quantity: body.Quantity ?? null, unit: body.Unit || null,
    paymentMode: body.PaymentMode || null, transportMode: body.TransportMode || null,
    meetingPreference: body.MeetingPreference || null, // call | virtual | physical | (after payment, manual)
    statedOrderValue: body.StatedOrderValue ?? null,
    identity: {
      name: body.Name || null, role: body.Role || null, email: body.Email || null,
      phone: body.Phone || null, whatsapp: body.WhatsApp || null
    },
    organisation: {
      name: body.Organisation || null, type: body.OrganisationType || null,
      country: body.OrganisationCountry || body.Country || null,
      registeredAddress: body.RegisteredAddress || null,
      registrationNumber: body.RegistrationNumber || null, taxId: body.TaxId || null,
      website: body.Website || null
    },
    consent: body.Consent === "Yes" || body.Consent === true,
    raw: body
  };

  // store
  const stored = dbConfigured ? await kvPushList("trade:enquiries", enquiry, 5000) : null;
  const kvResult = dbConfigured ? await kvSet(`trade:enquiry:${id}`, enquiry) : null;

  // optional notification email (Web3Forms, same pattern as the site)
  let notified = false;
  const w3f = process.env.WEB3FORMS_TRADEX || process.env.WEB3FORMS_DEFAULT || "";
  if (w3f) {
    try {
      const r = await fetch("https://api.web3forms.com/submit", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ access_key: w3f, subject: `Misalta Trade X - Trade Cocoa enquiry ${id}`, from_name: enquiry.identity.name || "Misalta Trade X", replyto: enquiry.identity.email || "", ...enquiry })
      });
      notified = (await r.json())?.success === true;
    } catch { notified = false; }
  }

  const persisted = dbConfigured && kvResult?.persisted !== false;
  res.status(persisted || notified ? 200 : 501).json({
    ok: persisted || notified, id,
    persisted, notified,
    dbConfigured,
    message: persisted || notified
      ? "Enquiry received. Deposit (if configured) then a call / virtual / physical meeting follows; scheduling is manual."
      : "Enquiry validated, but no backend is provisioned yet (no KV database, no notification key). Configure Vercel KV and/or WEB3FORMS_TRADEX to activate. Fall back to email.",
    honestyNote: "No payment taken here. Deposit-before-meeting requires Paystack keys + backend; amount/percentage needs your confirmation."
  });
}
