// Бүтэн урсгалын тест: OTP -> KYC -> хүсэлт -> админ баталгаажуулалт -> бүх төлбөр -> зээл хаагдах.
// Сервер DEV_SHOW_OTP=true, QPAY_MODE=mock горимд ажиллаж байх ёстой.
// BASE_URL=http://localhost:3000 SLUG=demo ADMIN_EMAIL=... ADMIN_PASSWORD=... npm test
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const SLUG = process.env.SLUG || 'demo';
const api = `${BASE}/api/t/${SLUG}`;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } console.log('ok -', m); };

async function call(method, path, body, token) {
  const r = await fetch(api + path, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
}

(async () => {
  const phone = String(80000000 + Math.floor(Math.random() * 9999999));
  let r = await call('GET', '/config');
  assert(r.status === 200 && r.body.name, 'config');
  r = await call('POST', '/otp/request', { phone });
  assert(r.status === 200 && r.body.dev_code, 'otp request');
  const bad = await call('POST', '/otp/verify', { phone, code: '000000' === r.body.dev_code ? '111111' : '000000' });
  assert(bad.status === 400, 'wrong otp rejected');
  r = await call('POST', '/otp/verify', { phone, code: r.body.dev_code });
  assert(r.status === 200 && r.body.token, 'otp verify');
  const bt = r.body.token;

  r = await call('PUT', '/me', { name: 'Б.Тест', register_no: 'УБ90010112', income: 2000000, other_debt: 200000 }, bt);
  assert(r.status === 200 && r.body.income === 2000000, 'profile');
  r = await call('POST', '/loans', { amount: 1000000, term: 6, accept: true }, bt);
  assert(r.status === 400, 'loan blocked without ID image');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  r = await call('POST', '/me/id-image', { dataUrl: png }, bt);
  assert(r.status === 200, 'id image');
  r = await call('POST', '/loans/quote', { amount: 1000000, term: 6 }, bt);
  assert(r.body.ok && r.body.monthly_payment > 0, `quote ${r.body.monthly_payment}`);
  r = await call('POST', '/loans/quote', { amount: 5000000, term: 3 }, bt);
  assert(r.body.ok === false, 'quote over DTI rejected');
  r = await call('POST', '/loans', { amount: 1000000, term: 3, accept: true }, bt);
  assert(r.status === 201, 'loan applied');
  const loanId = r.body.id;
  r = await call('POST', '/loans', { amount: 500000, term: 3, accept: true }, bt);
  assert(r.status === 400, 'second open loan blocked');

  r = await call('POST', '/admin/login', { email: process.env.ADMIN_EMAIL, password: 'wrong-password' });
  assert(r.status === 401, 'admin wrong password');
  r = await call('POST', '/admin/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  assert(r.status === 200, 'admin login');
  const at = r.body.token;
  r = await call('GET', '/admin/loans', null, bt);
  assert(r.status === 401, 'borrower cannot use admin API');
  r = await call('POST', `/admin/loans/${loanId}/decision`, { approve: true }, at);
  assert(r.status === 400, 'approve blocked before KYC verified');
  const list = await call('GET', '/admin/borrowers', null, at);
  const me = list.body.find((b) => b.phone === phone);
  r = await call('GET', `/admin/borrowers/${me.id}/id-image`, null, at);
  assert(r.status === 200 && r.body.dataUrl.startsWith('data:image/png'), 'admin sees ID image');
  r = await call('POST', `/admin/borrowers/${me.id}/kyc`, { verified: true }, at);
  assert(r.body.kyc_status === 'verified', 'kyc verified');
  r = await call('POST', `/admin/loans/${loanId}/decision`, { approve: true }, at);
  assert(r.status === 200 && r.body.status === 'active' && r.body.installments.length === 3, 'loan approved with schedule');

  for (let i = 1; i <= 3; i++) {
    r = await call('POST', `/loans/${loanId}/pay`, null, bt);
    assert(r.status === 200 && r.body.qr_text, `invoice ${i}`);
    const pid = r.body.id;
    r = await call('POST', `/payments/${pid}/mock-pay`, null, bt);
    assert(r.status === 200, `paid ${i}`);
    r = await call('GET', `/payments/${pid}`, null, bt);
    assert(r.body.status === 'paid', `payment status ${i}`);
  }
  r = await call('GET', '/loans', null, bt);
  assert(r.body[0].status === 'closed' && r.body[0].remaining === 0, 'loan closed');
  r = await call('GET', '/admin/stats', null, at);
  assert(r.status === 200 && r.body.closed >= 1, 'stats');
  const csv = await fetch(`${api}/admin/export.csv`, { headers: { Authorization: `Bearer ${at}` } });
  assert(csv.status === 200 && (await csv.text()).includes('register_no'), 'csv export');
  console.log('\nБүх тест амжилттай.');
})().catch((e) => { console.error(e); process.exit(1); });
