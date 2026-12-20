// Гадны холболтууд: SMS ба QPay. Хөгжүүлэлтэд "mock/console" горимоор ажиллана.

// ---------- SMS ----------
async function sendSms(phone, text) {
  const provider = process.env.SMS_PROVIDER || 'console';
  if (provider === 'console') {
    console.log(`[SMS -> ${phone}] ${text}`);
    return;
  }
  // TODO: Монголын SMS үйлчилгээ үзүүлэгчийн API-г энд холбоно (Unitel, Mobicom, Skytel, эсвэл SMS gateway).
  throw new Error(`SMS_PROVIDER "${provider}" хараахан холбогдоогүй`);
}

// ---------- QPay ----------
// QPAY_MODE=mock: жинхэнэ мөнгө хөдлөхгүй, туршилтын QR үүсгэнэ.
// QPAY_MODE=live: QPay merchant v2 API. ББСБ өөрийн merchant гэрээ, нэвтрэх эрхээ өгнө.
// Анхаар: live горимыг QPay-ийн sandbox орчинд заавал туршиж байж ашиглана.
const QPAY_BASE = process.env.QPAY_BASE_URL || 'https://merchant-sandbox.qpay.mn';
let qpayToken = null;
let qpayTokenExp = 0;

async function qpayAuth() {
  if (qpayToken && Date.now() < qpayTokenExp) return qpayToken;
  const basic = Buffer.from(`${process.env.QPAY_USERNAME}:${process.env.QPAY_PASSWORD}`).toString('base64');
  const r = await fetch(`${QPAY_BASE}/v2/auth/token`, { method: 'POST', headers: { Authorization: `Basic ${basic}` } });
  if (!r.ok) throw new Error(`QPay auth алдаа ${r.status}`);
  const j = await r.json();
  qpayToken = j.access_token;
  qpayTokenExp = Date.now() + 50 * 60 * 1000;
  return qpayToken;
}

async function createInvoice({ paymentId, amount, description, callbackUrl }) {
  if ((process.env.QPAY_MODE || 'mock') === 'mock') {
    return { provider: 'mock', provider_ref: `MOCK-${paymentId}`, qr_text: `MOCKQR|${paymentId}|${amount}` };
  }
  const token = await qpayAuth();
  const r = await fetch(`${QPAY_BASE}/v2/invoice`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      invoice_code: process.env.QPAY_INVOICE_CODE,
      sender_invoice_no: String(paymentId),
      invoice_receiver_code: 'terminal',
      invoice_description: description,
      amount,
      callback_url: callbackUrl,
    }),
  });
  if (!r.ok) throw new Error(`QPay invoice алдаа ${r.status}`);
  const j = await r.json();
  return { provider: 'qpay', provider_ref: j.invoice_id, qr_text: j.qr_text, qr_image: j.qr_image, urls: j.urls || [] };
}

// Төлбөр төлөгдсөн эсэхийг QPay-ээс шалгана (callback-д найдахгүй, заавал шалгана)
async function isInvoicePaid(invoiceId) {
  const token = await qpayAuth();
  const r = await fetch(`${QPAY_BASE}/v2/payment/check`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ object_type: 'INVOICE', object_id: invoiceId, offset: { page_number: 1, page_limit: 100 } }),
  });
  if (!r.ok) throw new Error(`QPay check алдаа ${r.status}`);
  const j = await r.json();
  return (j.rows || []).some((p) => p.payment_status === 'PAID');
}

module.exports = { sendSms, createInvoice, isInvoicePaid };
