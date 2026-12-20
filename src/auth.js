const crypto = require('crypto');

const SECRET = process.env.SESSION_SECRET || '';
if (!SECRET || SECRET.length < 24) {
  if (process.env.NODE_ENV === 'production') {
    console.error('SESSION_SECRET дор хаяж 24 тэмдэгттэй байх ёстой.');
    process.exit(1);
  }
  console.warn('Анхааруулга: SESSION_SECRET сул байна (зөвхөн хөгжүүлэлтэд).');
}
const KEY = SECRET || 'dev-only-secret-change-me-please';

const b64 = (buf) => Buffer.from(buf).toString('base64url');

// Энгийн HMAC токен: payload.signature
function sign(payload, ttlSeconds) {
  const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds }));
  const sig = b64(crypto.createHmac('sha256', KEY).update(body).digest());
  return `${body}.${sig}`;
}

function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = b64(crypto.createHmac('sha256', KEY).update(body).digest());
  const a = Buffer.from(sig || '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!data.exp || data.exp < Date.now() / 1000) return null;
    return data;
  } catch {
    return null;
  }
}

function hashOtp(code, phone) {
  return crypto.createHmac('sha256', KEY).update(`${phone}:${code}`).digest('hex');
}

function bearer(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7) : null;
}

// Middleware: зээлдэгч (kind 'b') эсвэл админ (kind 'a')
function requireAuth(kind) {
  return (req, res, next) => {
    const data = verify(bearer(req));
    if (!data || data.k !== kind) return res.status(401).json({ error: 'Нэвтрэх шаардлагатай' });
    if (req.tenant && data.tid !== req.tenant.id) return res.status(403).json({ error: 'Хандах эрхгүй' });
    req.auth = data;
    next();
  };
}

module.exports = { sign, verify, hashOtp, requireAuth };
