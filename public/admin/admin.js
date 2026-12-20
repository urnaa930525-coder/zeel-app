// ББСБ-ын админ самбар
(() => {
  const root = document.getElementById('root');
  const dlg = document.getElementById('dlg');
  const body = document.getElementById('dlgBody');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US') + '₮';
  const date = (d) => (d ? new Date(d).toLocaleString('mn-MN', { dateStyle: 'short', timeStyle: 'short' }) : '');
  const ST = { pending: 'Хүлээгдэж буй', active: 'Идэвхтэй', declined: 'Татгалзсан', closed: 'Хаагдсан' };
  const KYC = { none: 'Илгээгээгүй', submitted: 'Шалгах', verified: 'Баталгаажсан', rejected: 'Татгалзсан' };
  let S = { slug: '', token: '', name: '', tab: 'loans', filter: 'pending' };
  try { Object.assign(S, JSON.parse(sessionStorage.getItem('zeel_admin') || '{}')); } catch {}
  const save = () => { try { sessionStorage.setItem('zeel_admin', JSON.stringify(S)); } catch {} };

  async function api(method, path, data) {
    const r = await fetch(`/api/t/${encodeURIComponent(S.slug)}${path}`, {
      method, headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (r.status === 401 && S.token) { S.token = ''; save(); login(); throw new Error('Дахин нэвтэрнэ үү'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Алдаа гарлаа');
    return j;
  }

  const logo = (color = '#0f766e') => `<svg class="logo" viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="128" fill="${esc(color)}"/><rect x="120" y="292" width="64" height="104" rx="32" fill="#fff" opacity=".55"/><rect x="224" y="228" width="64" height="168" rx="32" fill="#fff" opacity=".8"/><rect x="328" y="164" width="64" height="232" rx="32" fill="#fff"/><circle cx="360" cy="108" r="36" fill="#ffb648"/></svg>`;

  function login(msg) {
    root.innerHTML = `<form class="login" id="f">
      ${logo()}<h1>ББСБ админ</h1><p class="note">Зээлийн хүсэлт, зээлдэгч, тохиргоогоо нэг дороос удирдана.</p>
      <label>Байгууллагын код<input id="slug" value="${esc(S.slug)}" autocomplete="organization" required></label>
      <label>Имэйл<input id="em" type="email" autocomplete="username" required></label>
      <label>Нууц үг<input id="pw" type="password" autocomplete="current-password" required></label>
      <div id="err">${msg ? `<div class="err">${esc(msg)}</div>` : ''}</div>
      <button class="pri" type="submit">Нэвтрэх</button></form>`;
    document.getElementById('f').onsubmit = async (e) => {
      e.preventDefault();
      S.slug = document.getElementById('slug').value.trim();
      try {
        const r = await api('POST', '/admin/login', { email: document.getElementById('em').value, password: document.getElementById('pw').value });
        S.token = r.token; S.name = r.name; save(); shell();
      } catch (er) { document.getElementById('err').innerHTML = `<div class="err">${esc(er.message)}</div>`; }
    };
  }

  const TABS = [['loans', 'Зээлийн хүсэлтүүд'], ['borrowers', 'Зээлдэгчид, KYC'], ['settings', 'Тохиргоо'], ['audit', 'Үйлдлийн түүх']];
  async function shell() {
    const cfg = await api('GET', '/admin/settings').catch(() => null);
    if (!cfg) return;
    document.documentElement.style.setProperty('--br', cfg.color);
    root.innerHTML = `<div class="app">
      <aside><div class="brand">${logo(cfg.color)}<b>${esc(cfg.name)}</b></div>
        <nav>${TABS.map(([k, t]) => `<button data-tab="${k}" aria-pressed="${S.tab === k}">${t}<b data-badge="${k}" hidden></b></button>`).join('')}</nav>
        <div class="foot"><a href="/t/${esc(S.slug)}/" target="_blank" rel="noopener">Зээлдэгчийн апп ↗</a><button id="out">Гарах</button></div></aside>
      <main><h1>${TABS.find((t) => t[0] === S.tab)[1]}</h1>${S.tab === 'loans' ? '<div class="kp" id="kp"></div>' : ''}<section id="tab" class="panel"></section></main></div>`;
    document.getElementById('out').onclick = () => { S.token = ''; save(); login(); };
    root.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { S.tab = b.dataset.tab; save(); shell(); }));
    stats();
    ({ loans, borrowers, settings, audit })[S.tab](cfg);
  }

  async function stats() {
    const s = await api('GET', '/admin/stats');
    const badge = (k, n) => { const el = document.querySelector(`[data-badge=${k}]`); if (el) { el.textContent = n; el.hidden = !n; } };
    badge('loans', s.pending); badge('borrowers', s.kyc_pending);
    const kp = document.getElementById('kp');
    if (!kp) return;
    const K = [['Хүлээгдэж буй хүсэлт', s.pending, 'hl'], ['KYC шалгах', s.kyc_pending], ['Идэвхтэй зээл', s.active],
      ['Олгосон нийт дүн', fmt(s.disbursed)], ['Төлөгдөөгүй үлдэгдэл', fmt(s.outstanding)], ['Хугацаа хэтэрсэн', `${s.overdue_loans} · ${fmt(s.overdue_amount)}`, s.overdue_loans > 0 ? 'r' : '']];
    kp.innerHTML = K.map(([l, v, c]) => `<div class="${c === 'hl' ? 'hl' : ''}"><small>${l}</small><b class="${c === 'r' ? 'r' : ''}">${esc(v)}</b></div>`).join('');
  }

  async function loans() {
    const el = document.getElementById('tab');
    const F = [['pending', 'Хүлээгдэж буй'], ['active', 'Идэвхтэй'], ['closed', 'Хаагдсан'], ['declined', 'Татгалзсан'], ['', 'Бүгд']];
    el.innerHTML = `<div class="acts" style="justify-content:space-between;margin-bottom:10px">
      <select id="flt" style="max-width:220px" aria-label="Шүүлтүүр">${F.map(([v, t]) => `<option value="${v}" ${S.filter === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
      <button id="csv">CSV татах</button></div><div class="scroll" id="tbl"><p class="note">Ачаалж байна…</p></div>`;
    document.getElementById('flt').onchange = (e) => { S.filter = e.target.value; save(); loans(); };
    document.getElementById('csv').onclick = downloadCsv;
    const rows = await api('GET', `/admin/loans${S.filter ? `?status=${S.filter}` : ''}`);
    document.getElementById('tbl').innerHTML = rows.length ? `<table><thead><tr><th>#</th><th>Зээлдэгч</th><th>Дүн</th><th>Хугацаа</th><th>Өр/орлого</th><th>Оноо</th><th>KYC</th><th>Төлөв</th><th>Огноо</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="click" data-id="${r.id}"><td>${r.id}</td><td><b>${esc(r.name)}</b><div class="note">${esc(r.phone)} · ${esc(r.register_no)}</div></td>
        <td>${fmt(r.amount)}</td><td>${r.term} сар</td><td>${r.dti}%</td><td>${r.score}</td>
        <td><span class="pill k-${r.kyc_status}">${KYC[r.kyc_status]}</span></td>
        <td><span class="pill s-${r.status}">${ST[r.status]}</span>${r.overdue ? ' <span class="pill late">Хэтэрсэн</span>' : ''}</td><td>${date(r.created_at)}</td></tr>`).join('')}
      </tbody></table>` : '<p class="note">Энд харуулах зээл алга.</p>';
    document.querySelectorAll('tr[data-id]').forEach((tr) => (tr.onclick = () => loanDetail(tr.dataset.id)));
  }

  async function loanDetail(id) {
    const l = await api('GET', `/admin/loans/${id}`);
    const b = l.borrower;
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="margin:0">Зээл #${l.id}</h2><span class="pill s-${l.status}">${ST[l.status]}</span></div>
      <div class="grid">
        <div><div class="row"><span>Зээлдэгч</span><b>${esc(b.name)}</b></div><div class="row"><span>Утас</span>${esc(b.phone)}</div>
          <div class="row"><span>Регистр</span>${esc(b.register_no)}</div><div class="row"><span>Сарын орлого</span>${fmt(b.income)}</div>
          <div class="row"><span>Бусад зээлийн төлбөр</span>${fmt(b.other_debt)}</div>
          <div class="row"><span>KYC</span><span class="pill k-${b.kyc_status}">${KYC[b.kyc_status]}</span></div></div>
        <div><div class="row"><span>Дүн</span><b>${fmt(l.amount)}</b></div><div class="row"><span>Хугацаа</span>${l.term} сар</div>
          <div class="row"><span>Сарын хүү</span>${l.monthly_rate}%</div><div class="row"><span>Сарын төлбөр</span>${fmt(l.monthly_payment)}</div>
          <div class="row"><span>Өр/орлого</span>${l.dti}%</div><div class="row"><span>Оноо</span>${l.score}</div></div>
      </div>
      ${b.kyc_status !== 'verified' && b.has_id_image ? `<div class="acts"><button id="img">Үнэмлэхний зураг харах</button><button class="pri" id="kv">KYC баталгаажуулах</button><button class="no" id="kr">KYC татгалзах</button></div><div id="imgBox"></div>` : ''}
      <details><summary>Гэрээ (зээлдэгч ${date(l.created_at)}-нд зөвшөөрсөн)</summary><div class="contract">${esc(l.contract_text)}</div></details>
      ${l.installments.length ? `<div class="scroll"><table><tr><th>#</th><th>Огноо</th><th>Дүн</th><th>Төлсөн</th></tr>
        ${l.installments.map((i) => `<tr><td>${i.n}</td><td>${esc(i.due_date)} ${i.overdue ? '<span class="pill late">Хэтэрсэн</span>' : ''}</td><td>${fmt(i.amount)}</td><td>${fmt(i.paid_amount)}</td></tr>`).join('')}</table></div>
        <div class="row"><span>Үлдэгдэл</span><b>${fmt(l.remaining)}</b></div>` : ''}
      ${l.decline_reason ? `<p class="note">Татгалзсан шалтгаан: ${esc(l.decline_reason)}</p>` : ''}
      <div id="dErr"></div>
      <div class="acts">${l.status === 'pending' ? `<button class="pri" id="ap">Батлах</button><input id="rs" placeholder="Татгалзах шалтгаан (зээлдэгчид харагдана)" style="flex:1;min-width:200px"><button class="no" id="dc">Татгалзах</button>` : ''}<button id="cl">Хаах</button></div>`;
    dlg.showModal();
    const err = (e) => (document.getElementById('dErr').innerHTML = `<div class="err">${esc(e.message)}</div>`);
    document.getElementById('cl').onclick = () => dlg.close();
    const imgBtn = document.getElementById('img');
    if (imgBtn) {
      imgBtn.onclick = async () => { try { const r = await api('GET', `/admin/borrowers/${b.id}/id-image`); document.getElementById('imgBox').innerHTML = `<img class="id" alt="Иргэний үнэмлэх" src="${esc(r.dataUrl)}">`; } catch (e) { err(e); } };
      document.getElementById('kv').onclick = async () => { try { await api('POST', `/admin/borrowers/${b.id}/kyc`, { verified: true }); loanDetail(id); stats(); } catch (e) { err(e); } };
      document.getElementById('kr').onclick = async () => { try { await api('POST', `/admin/borrowers/${b.id}/kyc`, { verified: false }); loanDetail(id); stats(); } catch (e) { err(e); } };
    }
    if (l.status === 'pending') {
      document.getElementById('ap').onclick = async () => { try { await api('POST', `/admin/loans/${id}/decision`, { approve: true }); dlg.close(); shell(); } catch (e) { err(e); } };
      document.getElementById('dc').onclick = async () => { try { await api('POST', `/admin/loans/${id}/decision`, { approve: false, reason: document.getElementById('rs').value }); dlg.close(); shell(); } catch (e) { err(e); } };
    }
  }

  async function borrowers() {
    const el = document.getElementById('tab');
    const rows = await api('GET', '/admin/borrowers');
    el.innerHTML = rows.length ? `<div class="scroll"><table><thead><tr><th>Нэр</th><th>Утас</th><th>Регистр</th><th>Орлого</th><th>KYC</th><th></th></tr></thead><tbody>
      ${rows.map((b) => `<tr><td><b>${esc(b.name || '—')}</b></td><td>${esc(b.phone)}</td><td>${esc(b.register_no || '')}</td><td>${b.income ? fmt(b.income) : ''}</td>
        <td><span class="pill k-${b.kyc_status}">${KYC[b.kyc_status]}</span></td>
        <td>${b.has_id_image ? `<div class="acts"><button data-img="${b.id}">Зураг</button>${b.kyc_status !== 'verified' ? `<button class="pri" data-v="${b.id}">Батлах</button>` : ''}${b.kyc_status === 'submitted' ? `<button class="no" data-r="${b.id}">Татгалзах</button>` : ''}</div>` : ''}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="note">Зээлдэгч бүртгэгдээгүй байна.</p>';
    el.querySelectorAll('[data-img]').forEach((x) => (x.onclick = async () => {
      const r = await api('GET', `/admin/borrowers/${x.dataset.img}/id-image`);
      body.innerHTML = `<img class="id" alt="Иргэний үнэмлэх" src="${esc(r.dataUrl)}"><button id="cl">Хаах</button>`;
      dlg.showModal(); document.getElementById('cl').onclick = () => dlg.close();
    }));
    el.querySelectorAll('[data-v]').forEach((x) => (x.onclick = async () => { await api('POST', `/admin/borrowers/${x.dataset.v}/kyc`, { verified: true }); shell(); }));
    el.querySelectorAll('[data-r]').forEach((x) => (x.onclick = async () => { await api('POST', `/admin/borrowers/${x.dataset.r}/kyc`, { verified: false }); shell(); }));
  }

  function settings(cfg) {
    const el = document.getElementById('tab');
    el.innerHTML = `<form id="sf" class="grid" style="max-width:820px">
      <label>Байгууллагын нэр<input id="n" value="${esc(cfg.name)}" required></label>
      <label>Брэнд өнгө<input id="c" type="color" value="${esc(cfg.color)}"></label>
      <label>Сарын хүү (%)<input id="r" type="number" step="0.01" value="${cfg.monthly_rate}"></label>
      <label>Өр/орлогын дээд хязгаар (%)<input id="d" type="number" step="1" value="${cfg.max_dti}"></label>
      <label>Зээлийн доод дүн (₮)<input id="mi" type="number" step="10000" value="${cfg.min_amount}"></label>
      <label>Зээлийн дээд дүн (₮)<input id="ma" type="number" step="10000" value="${cfg.max_amount}"></label>
      <label>Хугацаанууд (сар, таслалаар)<input id="t" value="${esc(cfg.terms.join(', '))}"></label>
      <div style="align-self:end"><button class="pri" type="submit">Хадгалах</button></div>
    </form><p class="note" style="margin-top:10px">Өр/орлогын хязгаарыг СЗХ-ны мөрдөгдөж буй журмаар тохируулна. Өөрчлөлт шинэ хүсэлтүүдэд үйлчилнэ.</p><div id="sErr"></div>`;
    document.getElementById('sf').onsubmit = async (e) => {
      e.preventDefault();
      const v = (id) => document.getElementById(id).value;
      try {
        await api('PUT', '/admin/settings', { name: v('n'), color: v('c'), monthly_rate: Number(v('r')), max_dti: Number(v('d')), min_amount: Number(v('mi')), max_amount: Number(v('ma')), terms: v('t').split(/[,\s]+/).filter(Boolean).map(Number) });
        shell();
      } catch (er) { document.getElementById('sErr').innerHTML = `<div class="err">${esc(er.message)}</div>`; }
    };
  }

  async function audit() {
    const rows = await api('GET', '/admin/audit');
    document.getElementById('tab').innerHTML = `<div class="scroll"><table><thead><tr><th>Огноо</th><th>Хэн</th><th>Үйлдэл</th><th>Дэлгэрэнгүй</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${date(r.created_at)}</td><td>${esc(r.actor)}</td><td>${esc(r.action)}</td><td class="note">${esc(r.detail ? JSON.stringify(r.detail) : '')}</td></tr>`).join('')}</tbody></table></div>`;
  }

  async function downloadCsv() {
    const r = await fetch(`/api/t/${encodeURIComponent(S.slug)}/admin/export.csv`, { headers: { Authorization: `Bearer ${S.token}` } });
    if (!r.ok) return alert('CSV татаж чадсангүй');
    const url = URL.createObjectURL(await r.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: `zeel-${S.slug}.csv` });
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  S.token ? shell().catch(() => login()) : login();
})();
