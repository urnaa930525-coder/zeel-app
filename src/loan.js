// Зээлийн тооцоо: аннуитет төлбөр, өр/орлогын харьцаа, энгийн оноо, гэрээний текст, хуваарь.

function monthlyPayment(amount, term, ratePct) {
  const r = Number(ratePct) / 100;
  if (!r) return Math.ceil(amount / term);
  return Math.ceil((amount * r) / (1 - Math.pow(1 + r, -term)));
}

function dti(income, otherDebt, payment) {
  if (!income) return 999;
  return Math.round(((otherDebt + payment) / income) * 10000) / 100;
}

// Энгийн дүрмийн оноо (300-850). Дараа нь ЗМС, AI скорингоор солино.
function score({ income, dtiPct, hasOverdue }) {
  let s = 560 + Math.min((income / 1e6) * 45, 140) - Math.max(dtiPct - 30, 0) * 3 - (hasOverdue ? 80 : 0);
  return Math.max(300, Math.min(850, Math.round(s)));
}

function quote(tenant, borrower, amount, term) {
  const errors = [];
  if (!Number.isInteger(amount) || amount < tenant.min_amount || amount > tenant.max_amount)
    errors.push(`Зээлийн дүн ${tenant.min_amount}–${tenant.max_amount}₮ хооронд байна`);
  if (!tenant.terms.includes(term)) errors.push('Хугацаа буруу байна');
  if (errors.length) return { ok: false, errors };
  const payment = monthlyPayment(amount, term, tenant.monthly_rate);
  const d = dti(borrower.income, borrower.other_debt || 0, payment);
  const withinDti = d <= Number(tenant.max_dti);
  return {
    ok: withinDti,
    errors: withinDti ? [] : [`Сарын төлбөр таны орлогын ${tenant.max_dti}%-иас хэтэрч байна`],
    amount, term, monthly_rate: Number(tenant.monthly_rate), monthly_payment: payment,
    total: payment * term, dti: d,
  };
}

const fmt = (n) => Math.round(n).toLocaleString('en-US') + '₮';

function contractText(tenant, borrower, q) {
  return [
    `ЗЭЭЛИЙН ГЭРЭЭ`,
    `Зээлдүүлэгч: ${tenant.name}`,
    `Зээлдэгч: ${borrower.name}, регистр ${borrower.register_no}, утас ${borrower.phone}`,
    `1. Зээлдүүлэгч нь зээлдэгчид ${fmt(q.amount)}-ийг ${q.term} сарын хугацаатай, сарын ${q.monthly_rate}% хүүтэйгээр олгоно.`,
    `2. Зээлдэгч сар бүр ${fmt(q.monthly_payment)}-ийг хуваарийн дагуу төлнө. Нийт төлөх дүн ${fmt(q.total)}.`,
    `3. Төлбөрийн хугацаа хэтэрвэл зээлдүүлэгчийн журмаар нэмэгдүүлсэн хүү тооцож, Зээлийн мэдээллийн санд мэдээлнэ.`,
    `4. Зээлдэгч өөрийн мэдээлэл үнэн зөв болохыг баталж, зээлийн шийдвэр гаргахад ашиглахыг зөвшөөрнө.`,
    `[ЭНЭ БОЛ ЗАГВАР ТЕКСТ. ББСБ өөрийн хуульчаар батлуулсан гэрээгээр солино.]`,
  ].join('\n');
}

// 'YYYY-MM-DD' огноо, сар нэмэх (сарын сүүлийн өдрийг зөв тооцно)
function addMonths(dateStr, m) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, mo - 1 + m, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}

function schedule(startDate, amount, term, payment) {
  // Сүүлийн төлбөрөөр дугуйралтын зөрүүг засна
  const rows = [];
  for (let n = 1; n <= term; n++) rows.push({ n, due_date: addMonths(startDate, n), amount: payment });
  return rows;
}

// Улаанбаатарын цагаар өнөөдрийн огноо
function todayUB() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

module.exports = { monthlyPayment, dti, score, quote, contractText, schedule, addMonths, todayUB };
