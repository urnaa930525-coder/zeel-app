// Шинэ ББСБ (tenant) ба түүний админыг үүсгэнэ.
// Хэрэглээ:
//   SEED_SLUG=mongon-shuvuu SEED_NAME="Мөнгөн Шувуу ББСБ" SEED_ADMIN_EMAIL=admin@example.mn SEED_ADMIN_PASSWORD='...' npm run seed
const bcrypt = require('bcryptjs');
const { q, migrate, pool } = require('../src/db');

(async () => {
  const slug = process.env.SEED_SLUG;
  const name = process.env.SEED_NAME;
  const email = (process.env.SEED_ADMIN_EMAIL || '').toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD || '';
  if (!/^[a-z0-9-]{3,40}$/.test(slug || '') || !name || !email || password.length < 10) {
    console.error('SEED_SLUG (латин жижиг үсэг, тоо, зураас), SEED_NAME, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD (10+ тэмдэгт) шаардлагатай');
    process.exit(1);
  }
  await migrate();
  const t = await q(
    'INSERT INTO tenants (slug, name) VALUES ($1,$2) ON CONFLICT (slug) DO UPDATE SET name=EXCLUDED.name RETURNING id', [slug, name]);
  await q(
    `INSERT INTO admins (tenant_id, email, name, password_hash) VALUES ($1,$2,$3,$4)
     ON CONFLICT (tenant_id, email) DO UPDATE SET password_hash=EXCLUDED.password_hash`,
    [t.rows[0].id, email, 'Админ', await bcrypt.hash(password, 12)]);
  console.log(`Бэлэн: зээлдэгчийн апп /t/${slug}/ , админ /admin/ (байгууллагын код: ${slug})`);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
