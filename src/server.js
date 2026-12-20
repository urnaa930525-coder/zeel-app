const path = require('path');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { q, tx, migrate } = require('./db');
const { sign, hashOtp, requireAuth } = require('./auth');
const L = require('./loan');
const { sendSms, createInvoice, isInvoicePaid } = require('./integrations');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '6mb' }));
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'",
  });
  next();
});

const PHONE = /^[0-9]{8}$/;
const REGISTER = /^[А-ЯЁӨҮ]{2}[0-9]{8}$/;
const QPAY_MODE = process.env.QPAY_MODE || 'mock';
const DEV_SHOW_OTP = process.env.DEV_SHOW_OTP === 'true';

// async алдааг барих
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const audit = (tid, actor, action, detail) =>
  q('INSERT INTO audit_log (tenant_id, actor, action, detail) VALUES ($1,$2,$3,$4)', [tid, actor, action, detail || null]);

// Энгийн санах ойн хурд хязгаарлагч
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  return arr.length > max;
}

// ---------- Tenant ----------
const tenantRouter = express.Router({ mergeParams: true });
app.use('/api/t/:slug', h(async (req, res, next) => {
  const { rows } = await q('SELECT * FROM tenants WHERE slug=$1', [req.params.slug]);
  if (!rows[0]) return bad(res, 'Байгууллага олдсонгүй', 404);
  req.tenant = rows[0];
  next();
}), tenantRouter);

const publicTenant = (t) => ({
  slug: t.slug, name: t.name, color: t.color, monthly_rate: Number(t.monthly_rate), max_dti: Number(t.max_dti),
  min_amount: t.min_amount, max_amount: t.max_amount, terms: t.terms,
});
tenantRouter.get('/config', (req, res) => res.json({ ...publicTenant(req.tenant), qpay_mode: QPAY_MODE }));

// ---------- Зээлдэгч: OTP нэвтрэх ----------
tenantRouter.post('/otp/request', h(async (req, res) => {
  const phone = String(req.body.phone || '');
  if (!PHONE.test(phone)) return bad(res, '8 оронтой утасны дугаар оруулна уу');
  if (limited(`otp:${req.tenant.id}:${phone}`, 3, 10 * 60 * 1000) || limited(`otpip:${req.ip}`, 20, 60 * 60 * 1000))
    return bad(res, 'Хэт олон оролдлого. Түр хүлээгээд дахин оролдоно уу', 429);
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  await q('INSERT INTO otp_codes (tenant_id, phone, code_hash, expires_at) VALUES ($1,$2,$3, now() + interval \'5 minutes\')',
    [req.tenant.id, phone, hashOtp(code, phone)]);
  await sendSms(phone, `${req.tenant.name}: таны нэвтрэх код ${code}`);
  res.json({ ok: true, ...(DEV_SHOW_OTP ? { dev_code: code } : {}) });
}));

tenantRouter.post('/otp/verify', h(async (req, res) => {
  const phone = String(req.body.phone || '');
  const code = String(req.body.code || '');
  const { rows } = await q(
    'SELECT * FROM otp_codes WHERE tenant_id=$1 AND phone=$2 AND used=false AND expires_at>now() ORDER BY created_at DESC LIMIT 1',
    [req.tenant.id, phone]);
  const otp = rows[0];
  if (!otp) return bad(res, 'Код хүчингүй болсон. Дахин код авна уу');
  if (otp.attempts >= 5) return bad(res, 'Хэт олон буруу оролдлого. Дахин код авна уу', 429);
  if (otp.code_hash !== hashOtp(code, phone)) {
    await q('UPDATE otp_codes SET attempts=attempts+1 WHERE id=$1', [otp.id]);
    return bad(res, 'Код буруу байна');
  }
  await q('UPDATE otp_codes SET used=true WHERE id=$1', [otp.id]);
  const b = await q(
    `INSERT INTO borrowers (tenant_id, phone) VALUES ($1,$2)
     ON CONFLICT (tenant_id, phone) DO UPDATE SET phone=EXCLUDED.phone RETURNING id`, [req.tenant.id, phone]);
  res.json({ token: sign({ k: 'b', id: b.rows[0].id, tid: req.tenant.id }, 30 * 24 * 3600) });
}));

// ---------- Зээлдэгч: профайл, KYC ----------
const B = requireAuth('b');
const borrowerOut = (b) => ({
  phone: b.phone, name: b.name, register_no: b.register_no, income: b.income, other_debt: b.other_debt,
  kyc_status: b.kyc_status, has_id_image: !!b.id_image_type,
});
async function getBorrower(req) {
  const { rows } = await q('SELECT * FROM borrowers WHERE id=$1 AND tenant_id=$2', [req.auth.id, req.tenant.id]);
  return rows[0];
}

tenantRouter.get('/me', B, h(async (req, res) => res.json(borrowerOut(await getBorrower(req)))));

tenantRouter.put('/me', B, h(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80);
  const reg = String(req.body.register_no || '').trim().toUpperCase();
  const income = Math.round(Number(req.body.income));
  const debt = Math.round(Number(req.body.other_debt || 0));
  if (name.length < 2) return bad(res, 'Овог нэрээ оруулна уу');
  if (!REGISTER.test(reg)) return bad(res, 'Регистрийн дугаар буруу (жишээ: УБ90010112)');
  if (!Number.isFinite(income) || income < 100000) return bad(res, 'Сарын орлогоо зөв оруулна уу');
  if (!Number.isFinite(debt) || debt < 0) return bad(res, 'Бусад зээлийн төлбөрөө зөв оруулна уу');
  const cur = await getBorrower(req);
  if (cur.kyc_status === 'verified' && (cur.register_no !== reg || cur.name !== name))
    return bad(res, 'Баталгаажсан нэр, регистрийг өөрчлөх боломжгүй. ББСБ-тэй холбогдоно уу');
  await q('UPDATE borrowers SET name=$1, register_no=$2, income=$3, other_debt=$4 WHERE id=$5',
    [name, reg, income, debt, cur.id]);
  res.json(borrowerOut(await getBorrower(req)));
}));

tenantRouter.post('/me/id-image', B, h(async (req, res) => {
  const m = /^data:(image\/(jpeg|png|webp));base64,(.+)$/.exec(String(req.body.dataUrl || ''));
  if (!m) return bad(res, 'Зураг JPG, PNG эсвэл WEBP байна');
  const buf = Buffer.from(m[3], 'base64');
  if (buf.length > 4 * 1024 * 1024) return bad(res, 'Зураг 4MB-аас бага байна');
  const cur = await getBorrower(req);
  if (cur.kyc_status === 'verified') return bad(res, 'Таны мэдээлэл аль хэдийн баталгаажсан');
  await q('UPDATE borrowers SET id_image=$1, id_image_type=$2, kyc_status=$3 WHERE id=$4',
    [buf, m[1], 'submitted', cur.id]);
  res.json({ ok: true });
}));

// ---------- Зээлдэгч: зээл ----------
async function hasOverdue(borrowerId) {
  const { rows } = await q(
    `SELECT 1 FROM installments i JOIN loans l ON l.id=i.loan_id
     WHERE l.borrower_id=$1 AND i.paid_amount < i.amount AND i.due_date < $2 LIMIT 1`, [borrowerId, L.todayUB()]);
  return rows.length > 0;
}

tenantRouter.post('/loans/quote', B, h(async (req, res) => {
  const b = await getBorrower(req);
  if (!b.income) return bad(res, 'Эхлээд хувийн мэдээллээ бөглөнө үү');
  const qt = L.quote(req.tenant, b, Math.round(Number(req.body.amount)), Number(req.body.term));
  // Зээлдэгч илгээхээсээ өмнө яг хадгалагдах гэрээний текстийг харна
  res.json({ ...qt, contract: qt.ok && b.register_no ? L.contractText(req.tenant, b, qt) : null });
}));

tenantRouter.post('/loans', B, h(async (req, res) => {
  const b = await getBorrower(req);
  if (!b.income || !b.register_no) return bad(res, 'Эхлээд хувийн мэдээллээ бөглөнө үү');
  if (!['submitted', 'verified'].includes(b.kyc_status)) return bad(res, 'Иргэний үнэмлэхний зургаа оруулна уу');
  if (req.body.accept !== true) return bad(res, 'Гэрээг зөвшөөрнө үү');
  const open = await q("SELECT 1 FROM loans WHERE borrower_id=$1 AND status IN ('pending','active')", [b.id]);
  if (open.rows.length) return bad(res, 'Танд хүлээгдэж буй эсвэл идэвхтэй зээл байна');
  const qt = L.quote(req.tenant, b, Math.round(Number(req.body.amount)), Number(req.body.term));
  if (!qt.ok) return bad(res, qt.errors.join('. '));
  const sc = L.score({ income: b.income, dtiPct: qt.dti, hasOverdue: await hasOverdue(b.id) });
  const text = L.contractText(req.tenant, b, qt);
  const { rows } = await q(
    `INSERT INTO loans (tenant_id, borrower_id, amount, term, monthly_rate, monthly_payment, dti, score, contract_text, contract_accepted_at, contract_ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),$10) RETURNING id`,
    [req.tenant.id, b.id, qt.amount, qt.term, qt.monthly_rate, qt.monthly_payment, qt.dti, sc, text, req.ip]);
  await audit(req.tenant.id, `borrower:${b.id}`, 'loan.apply', { loan_id: rows[0].id, amount: qt.amount });
  res.status(201).json({ id: rows[0].id });
}));

async function loanWithSchedule(loanId) {
  const l = (await q('SELECT * FROM loans WHERE id=$1', [loanId])).rows[0];
  const inst = (await q('SELECT id, n, due_date, amount, paid_amount, paid_at FROM installments WHERE loan_id=$1 ORDER BY n', [loanId])).rows;
  const today = L.todayUB();
  return {
    id: l.id, amount: l.amount, term: l.term, monthly_rate: l.monthly_rate, monthly_payment: l.monthly_payment,
    dti: l.dti, score: l.score, status: l.status, created_at: l.created_at, decided_at: l.decided_at,
    decline_reason: l.decline_reason, contract_text: l.contract_text,
    installments: inst.map((i) => ({ ...i, overdue: i.paid_amount < i.amount && i.due_date < today })),
    remaining: inst.reduce((s, i) => s + (i.amount - i.paid_amount), 0),
  };
}

tenantRouter.get('/loans', B, h(async (req, res) => {
  const { rows } = await q('SELECT id FROM loans WHERE borrower_id=$1 AND tenant_id=$2 ORDER BY created_at DESC', [req.auth.id, req.tenant.id]);
  res.json(await Promise.all(rows.map((r) => loanWithSchedule(r.id))));
}));

// Дараагийн төлөгдөөгүй хуваарийн төлбөрийн нэхэмжлэх үүсгэх
tenantRouter.post('/loans/:id/pay', B, h(async (req, res) => {
  const l = (await q("SELECT * FROM loans WHERE id=$1 AND borrower_id=$2 AND tenant_id=$3", [req.params.id, req.auth.id, req.tenant.id])).rows[0];
  if (!l || l.status !== 'active') return bad(res, 'Идэвхтэй зээл олдсонгүй', 404);
  const inst = (await q('SELECT * FROM installments WHERE loan_id=$1 AND paid_amount < amount ORDER BY n LIMIT 1', [l.id])).rows[0];
  if (!inst) return bad(res, 'Төлөх үлдэгдэл алга');
  const pending = (await q("SELECT * FROM payments WHERE installment_id=$1 AND status='pending' AND created_at > now() - interval '30 minutes' ORDER BY id DESC LIMIT 1", [inst.id])).rows[0];
  if (pending) return res.json(payOut(pending));
  const amount = inst.amount - inst.paid_amount;
  const p = (await q('INSERT INTO payments (tenant_id, loan_id, installment_id, amount, provider) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [req.tenant.id, l.id, inst.id, amount, QPAY_MODE === 'mock' ? 'mock' : 'qpay'])).rows[0];
  const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
  const inv = await createInvoice({
    paymentId: p.id, amount, description: `${req.tenant.name} зээл #${l.id}, ${inst.n}-р төлбөр`,
    callbackUrl: `${base}/api/qpay/callback/${p.id}`,
  });
  const up = (await q('UPDATE payments SET provider_ref=$1, qr_text=$2, qr_image=$3, urls=$4 WHERE id=$5 RETURNING *',
    [inv.provider_ref, inv.qr_text, inv.qr_image || null, JSON.stringify(inv.urls || []), p.id])).rows[0];
  res.json(payOut(up));
}));

const payOut = (p) => ({ id: p.id, amount: p.amount, status: p.status, provider: p.provider, qr_text: p.qr_text, qr_image: p.qr_image || null, urls: p.urls || [] });

async function markPaid(paymentId) {
  return tx(async (c) => {
    const p = (await c.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId])).rows[0];
    if (!p || p.status === 'paid') return p;
    await c.query("UPDATE payments SET status='paid', paid_at=now() WHERE id=$1", [p.id]);
    await c.query('UPDATE installments SET paid_amount=LEAST(amount, paid_amount+$1), paid_at=now() WHERE id=$2', [p.amount, p.installment_id]);
    const left = (await c.query('SELECT count(*)::int AS n FROM installments WHERE loan_id=$1 AND paid_amount < amount', [p.loan_id])).rows[0].n;
    if (left === 0) await c.query("UPDATE loans SET status='closed' WHERE id=$1", [p.loan_id]);
    await c.query('INSERT INTO audit_log (tenant_id, actor, action, detail) VALUES ($1,$2,$3,$4)',
      [p.tenant_id, `payment:${p.provider}`, 'payment.paid', { payment_id: p.id, amount: p.amount }]);
    return p;
  });
}

tenantRouter.get('/payments/:id', B, h(async (req, res) => {
  const p = (await q('SELECT p.* FROM payments p JOIN loans l ON l.id=p.loan_id WHERE p.id=$1 AND l.borrower_id=$2', [req.params.id, req.auth.id])).rows[0];
  if (!p) return bad(res, 'Олдсонгүй', 404);
  if (p.status === 'pending' && p.provider === 'qpay' && (await isInvoicePaid(p.provider_ref))) await markPaid(p.id);
  res.json(payOut((await q('SELECT * FROM payments WHERE id=$1', [p.id])).rows[0]));
}));

// Зөвхөн mock горимд: төлбөр төлсөн мэт болгох
tenantRouter.post('/payments/:id/mock-pay', B, h(async (req, res) => {
  if (QPAY_MODE !== 'mock') return bad(res, 'Mock горим идэвхгүй', 404);
  const p = (await q("SELECT p.* FROM payments p JOIN loans l ON l.id=p.loan_id WHERE p.id=$1 AND l.borrower_id=$2 AND p.provider='mock'", [req.params.id, req.auth.id])).rows[0];
  if (!p) return bad(res, 'Олдсонгүй', 404);
  await markPaid(p.id);
  res.json({ ok: true });
}));

// QPay callback: зөвхөн дохио. Төлөгдсөн эсэхийг QPay-ээс дахин шалгана.
app.all('/api/qpay/callback/:id', h(async (req, res) => {
  const p = (await q("SELECT * FROM payments WHERE id=$1 AND provider='qpay'", [req.params.id])).rows[0];
  if (p && p.status === 'pending' && (await isInvoicePaid(p.provider_ref))) await markPaid(p.id);
  res.send('SUCCESS');
}));

// ---------- Админ ----------
const A = requireAuth('a');
tenantRouter.post('/admin/login', h(async (req, res) => {
  if (limited(`login:${req.ip}`, 10, 15 * 60 * 1000)) return bad(res, 'Хэт олон оролдлого', 429);
  const email = String(req.body.email || '').trim().toLowerCase();
  const a = (await q('SELECT * FROM admins WHERE tenant_id=$1 AND email=$2', [req.tenant.id, email])).rows[0];
  if (!a || !(await bcrypt.compare(String(req.body.password || ''), a.password_hash))) return bad(res, 'Имэйл эсвэл нууц үг буруу', 401);
  await audit(req.tenant.id, `admin:${a.id}`, 'admin.login');
  res.json({ token: sign({ k: 'a', id: a.id, tid: req.tenant.id }, 12 * 3600), name: a.name });
}));

tenantRouter.get('/admin/stats', A, h(async (req, res) => {
  const t = req.tenant.id;
  const today = L.todayUB();
  const s = (await q(`SELECT
      count(*) FILTER (WHERE status='pending')::int AS pending,
      count(*) FILTER (WHERE status='active')::int AS active,
      count(*) FILTER (WHERE status='closed')::int AS closed,
      count(*)::int AS total,
      COALESCE(sum(amount) FILTER (WHERE status IN ('active','closed')),0) AS disbursed
    FROM loans WHERE tenant_id=$1`, [t])).rows[0];
  const o = (await q(`SELECT COALESCE(sum(i.amount-i.paid_amount),0) AS outstanding,
      COALESCE(sum(i.amount-i.paid_amount) FILTER (WHERE i.due_date < $2),0) AS overdue_amount,
      count(DISTINCT l.id) FILTER (WHERE i.due_date < $2 AND i.paid_amount < i.amount)::int AS overdue_loans
    FROM installments i JOIN loans l ON l.id=i.loan_id WHERE l.tenant_id=$1 AND l.status='active'`, [t, today])).rows[0];
  const kyc = (await q("SELECT count(*)::int AS n FROM borrowers WHERE tenant_id=$1 AND kyc_status='submitted'", [t])).rows[0].n;
  res.json({ ...s, ...o, kyc_pending: kyc });
}));

tenantRouter.get('/admin/loans', A, h(async (req, res) => {
  const status = req.query.status;
  const { rows } = await q(
    `SELECT l.id, l.amount, l.term, l.monthly_payment, l.dti, l.score, l.status, l.created_at,
            b.id AS borrower_id, b.name, b.phone, b.register_no, b.income, b.kyc_status,
            EXISTS (SELECT 1 FROM installments i WHERE i.loan_id=l.id AND i.paid_amount<i.amount AND i.due_date<$3) AS overdue
     FROM loans l JOIN borrowers b ON b.id=l.borrower_id
     WHERE l.tenant_id=$1 AND ($2::text IS NULL OR l.status=$2) ORDER BY l.created_at DESC LIMIT 500`,
    [req.tenant.id, status || null, L.todayUB()]);
  res.json(rows);
}));

tenantRouter.get('/admin/loans/:id', A, h(async (req, res) => {
  const l = (await q('SELECT borrower_id FROM loans WHERE id=$1 AND tenant_id=$2', [req.params.id, req.tenant.id])).rows[0];
  if (!l) return bad(res, 'Олдсонгүй', 404);
  const b = (await q('SELECT * FROM borrowers WHERE id=$1', [l.borrower_id])).rows[0];
  res.json({ ...(await loanWithSchedule(req.params.id)), borrower: { id: b.id, ...borrowerOut(b) } });
}));

tenantRouter.post('/admin/loans/:id/decision', A, h(async (req, res) => {
  const approve = req.body.approve === true;
  const reason = String(req.body.reason || '').slice(0, 300) || null;
  const out = await tx(async (c) => {
    const l = (await c.query('SELECT * FROM loans WHERE id=$1 AND tenant_id=$2 FOR UPDATE', [req.params.id, req.tenant.id])).rows[0];
    if (!l) return { err: 'Олдсонгүй', code: 404 };
    if (l.status !== 'pending') return { err: 'Энэ хүсэлтийг аль хэдийн шийдвэрлэсэн' };
    if (approve) {
      const b = (await c.query('SELECT kyc_status FROM borrowers WHERE id=$1', [l.borrower_id])).rows[0];
      if (b.kyc_status !== 'verified') return { err: 'Эхлээд зээлдэгчийн KYC-г баталгаажуулна уу' };
      for (const r of L.schedule(L.todayUB(), l.amount, l.term, l.monthly_payment))
        await c.query('INSERT INTO installments (loan_id, n, due_date, amount) VALUES ($1,$2,$3,$4)', [l.id, r.n, r.due_date, r.amount]);
    }
    await c.query('UPDATE loans SET status=$1, decided_by=$2, decided_at=now(), decline_reason=$3 WHERE id=$4',
      [approve ? 'active' : 'declined', req.auth.id, approve ? null : reason, l.id]);
    await c.query('INSERT INTO audit_log (tenant_id, actor, action, detail) VALUES ($1,$2,$3,$4)',
      [req.tenant.id, `admin:${req.auth.id}`, approve ? 'loan.approve' : 'loan.decline', { loan_id: l.id, reason }]);
    return {};
  });
  if (out.err) return bad(res, out.err, out.code || 400);
  res.json(await loanWithSchedule(req.params.id));
}));

tenantRouter.get('/admin/borrowers', A, h(async (req, res) => {
  const { rows } = await q(
    `SELECT id, phone, name, register_no, income, other_debt, kyc_status, (id_image_type IS NOT NULL) AS has_id_image, created_at
     FROM borrowers WHERE tenant_id=$1 ORDER BY (kyc_status='submitted') DESC, created_at DESC LIMIT 500`, [req.tenant.id]);
  res.json(rows);
}));

// Зургийг токеноор (query) авах нь img tag-д хэрэгтэй тул POST-оор dataURL болгож буцаана
tenantRouter.get('/admin/borrowers/:id/id-image', A, h(async (req, res) => {
  const b = (await q('SELECT id_image, id_image_type FROM borrowers WHERE id=$1 AND tenant_id=$2', [req.params.id, req.tenant.id])).rows[0];
  if (!b || !b.id_image) return bad(res, 'Зураг алга', 404);
  await audit(req.tenant.id, `admin:${req.auth.id}`, 'kyc.view_image', { borrower_id: Number(req.params.id) });
  res.json({ dataUrl: `data:${b.id_image_type};base64,${b.id_image.toString('base64')}` });
}));

tenantRouter.post('/admin/borrowers/:id/kyc', A, h(async (req, res) => {
  const status = req.body.verified === true ? 'verified' : 'rejected';
  const r = await q("UPDATE borrowers SET kyc_status=$1 WHERE id=$2 AND tenant_id=$3 AND kyc_status IN ('submitted','rejected','verified') RETURNING id",
    [status, req.params.id, req.tenant.id]);
  if (!r.rows[0]) return bad(res, 'Олдсонгүй', 404);
  await audit(req.tenant.id, `admin:${req.auth.id}`, `kyc.${status}`, { borrower_id: Number(req.params.id) });
  res.json({ ok: true, kyc_status: status });
}));

tenantRouter.get('/admin/settings', A, (req, res) => res.json(publicTenant(req.tenant)));
tenantRouter.put('/admin/settings', A, h(async (req, res) => {
  const b = req.body;
  const name = String(b.name || '').trim().slice(0, 80);
  const color = /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : null;
  const rate = Number(b.monthly_rate), dti = Number(b.max_dti), min = Math.round(Number(b.min_amount)), max = Math.round(Number(b.max_amount));
  const terms = Array.isArray(b.terms) ? [...new Set(b.terms.map(Number).filter((x) => Number.isInteger(x) && x >= 1 && x <= 60))].sort((x, y) => x - y) : [];
  if (!name || !color || !(rate > 0 && rate < 20) || !(dti >= 10 && dti <= 100) || !(min >= 10000 && max >= min) || !terms.length)
    return bad(res, 'Тохиргооны утга буруу байна');
  const { rows } = await q('UPDATE tenants SET name=$1,color=$2,monthly_rate=$3,max_dti=$4,min_amount=$5,max_amount=$6,terms=$7 WHERE id=$8 RETURNING *',
    [name, color, rate, dti, min, max, terms, req.tenant.id]);
  await audit(req.tenant.id, `admin:${req.auth.id}`, 'settings.update', publicTenant(rows[0]));
  res.json(publicTenant(rows[0]));
}));

tenantRouter.get('/admin/export.csv', A, h(async (req, res) => {
  const { rows } = await q(
    `SELECT l.id, b.name, b.phone, b.register_no, l.amount, l.term, l.monthly_rate, l.monthly_payment, l.dti, l.score, l.status, l.created_at
     FROM loans l JOIN borrowers b ON b.id=l.borrower_id WHERE l.tenant_id=$1 ORDER BY l.id`, [req.tenant.id]);
  const cols = ['id', 'name', 'phone', 'register_no', 'amount', 'term', 'monthly_rate', 'monthly_payment', 'dti', 'score', 'status', 'created_at'];
  const cell = (v) => {
    let s = v instanceof Date ? v.toISOString() : String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // CSV injection-оос хамгаална
    return `"${s.replace(/"/g, '""')}"`;
  };
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', 'attachment; filename="loans.csv"');
  res.send('\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n'));
}));

tenantRouter.get('/admin/audit', A, h(async (req, res) => {
  const { rows } = await q('SELECT actor, action, detail, created_at FROM audit_log WHERE tenant_id=$1 ORDER BY id DESC LIMIT 200', [req.tenant.id]);
  res.json(rows);
}));

// ---------- PWA, статик файлууд ----------
const pub = path.join(__dirname, '..', 'public');
app.get('/t/:slug/manifest.json', h(async (req, res) => {
  const t = (await q('SELECT name, color FROM tenants WHERE slug=$1', [req.params.slug])).rows[0];
  if (!t) return res.sendStatus(404);
  res.json({
    name: t.name, short_name: t.name.slice(0, 12), start_url: `/t/${req.params.slug}/`, scope: `/t/${req.params.slug}/`,
    display: 'standalone', background_color: '#ffffff', theme_color: t.color,
    icons: [{ src: '/app/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  });
}));
app.get('/t/:slug/sw.js', (req, res) => res.sendFile(path.join(pub, 'app', 'sw.js')));
app.get('/t/:slug', (req, res) => {
  // manifest.json зэрэг харьцангуй замууд зөв ажиллахын тулд төгсгөлд "/" байх ёстой
  if (!req.path.endsWith('/')) return res.redirect(301, `/t/${encodeURIComponent(req.params.slug)}/`);
  res.sendFile(path.join(pub, 'app', 'index.html'));
});
app.use('/app', express.static(path.join(pub, 'app')));
app.use('/admin', express.static(path.join(pub, 'admin')));
app.use('/fonts', express.static(path.join(pub, 'fonts'), { maxAge: '30d' }));
app.get('/', (req, res) => res.redirect('/admin/'));
app.get('/healthz', (req, res) => res.send('ok'));

app.use((err, req, res, next) => {
  console.error(err);
  if (err.type === 'entity.too.large') return bad(res, 'Файл хэт том байна', 413);
  res.status(500).json({ error: 'Серверийн алдаа' });
});

const port = Number(process.env.PORT || 3000);
// Render-ийн Environment хуудсанд SEED_* утгуудыг тохируулбал эхний ББСБ, админ автоматаар үүснэ.
async function autoSeed() {
  const { SEED_SLUG: slug, SEED_NAME: name, SEED_ADMIN_EMAIL: em, SEED_ADMIN_PASSWORD: pw } = process.env;
  if (!slug || !em || !pw) return;
  if (!/^[a-z0-9-]{3,40}$/.test(slug) || pw.length < 10) return console.warn('SEED_* утга буруу: slug латин жижиг үсэг, нууц үг 10+ тэмдэгт');
  const t = await q('INSERT INTO tenants (slug, name) VALUES ($1,$2) ON CONFLICT (slug) DO UPDATE SET slug=EXCLUDED.slug RETURNING id', [slug, name || slug]);
  await q(`INSERT INTO admins (tenant_id, email, name, password_hash) VALUES ($1,$2,'Админ',$3)
    ON CONFLICT (tenant_id, email) DO UPDATE SET password_hash=EXCLUDED.password_hash`, [t.rows[0].id, em.toLowerCase(), await bcrypt.hash(pw, 12)]);
  console.log(`Seed: /t/${slug}/ ба админ бэлэн`);
}

migrate().then(autoSeed).then(() => app.listen(port, () => console.log(`Сервер ${port} порт дээр ажиллаж байна`)))
  .catch((e) => { console.error('Migration алдаа:', e); process.exit(1); });

module.exports = app;
