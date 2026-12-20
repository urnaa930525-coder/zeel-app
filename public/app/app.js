// Зээлдэгчийн PWA. URL: /t/<slug>/
(() => {
  const slug = location.pathname.split('/')[2];
  const API = `/api/t/${slug}`;
  const KEY = `zeel_token_${slug}`;
  const $ = (s) => document.querySelector(s);
  const view = $('#view');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-US') + '₮';
  const ST = { pending: 'Хянагдаж байна', active: 'Идэвхтэй', declined: 'Татгалзсан', closed: 'Хаагдсан' };
  let cfg = null, me = null, token = null, phone = '', pollTimer = null;
  try { token = localStorage.getItem(KEY); } catch {}

  async function api(method, path, body) {
    const r = await fetch(API + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { logout(); throw new Error('Дахин нэвтэрнэ үү'); }
    if (!r.ok) throw new Error(j.error || 'Алдаа гарлаа');
    return j;
  }
  function toast(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; setTimeout(() => (el.hidden = true), 2600); }
  function showErr(e) { const el = $('#err'); if (el) el.innerHTML = `<div class="err">${esc(e.message || e)}</div>`; else toast(e.message || e); }
  function busy(btn, on) { if (btn) { btn.disabled = on; } }
  function setTag(t) { $('#tag').textContent = t; }
  function logout() { token = null; me = null; try { localStorage.removeItem(KEY); } catch {} screens.login(); }

  const screens = {
    login(step = 'phone') {
      setTag('Нэвтрэх');
      view.innerHTML = `
        <div class="steps"><i class="on"></i><i class="${step === 'code' ? 'on' : ''}"></i></div>
        <h2>${step === 'code' ? 'Кодоо оруулна уу' : 'Зээлээ хэдхэн минутад'}</h2>
        <p class="note">${step === 'code' ? `${esc(phone)} дугаарт SMS код илгээлээ.` : 'Утасны дугаараараа нэвтэрч, зээлийн хүсэлтээ утаснаасаа шууд илгээнэ.'}</p>
        <label>Утасны дугаар<input id="ph" type="tel" inputmode="numeric" maxlength="8" autocomplete="tel" value="${esc(phone)}"></label>
        ${step === 'code' ? `<label>SMS-ээр ирсэн код<input id="code" type="tel" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label><p class="note" id="dev"></p>` : ''}
        <div id="err"></div>
        <button class="pri" id="go">${step === 'code' ? 'Нэвтрэх' : 'Код авах'}</button>
        ${step === 'code' ? '<button class="sec" id="again">Дахин код авах</button>' : ''}`;
      const send = async (btn) => {
        phone = $('#ph').value.replace(/\D/g, '');
        busy(btn, true);
        try {
          const r = await api('POST', '/otp/request', { phone });
          screens.login('code');
          if (r.dev_code) $('#dev').textContent = `Туршилтын горим: код ${r.dev_code}`;
        } catch (e) { showErr(e); } finally { busy(btn, false); }
      };
      $('#go').onclick = async (e) => {
        if (step === 'phone') return send(e.target);
        busy(e.target, true);
        try {
          const r = await api('POST', '/otp/verify', { phone: $('#ph').value.replace(/\D/g, ''), code: $('#code').value.trim() });
          token = r.token; try { localStorage.setItem(KEY, token); } catch {}
          await home();
        } catch (er) { showErr(er); busy(e.target, false); }
      };
      if (step === 'code') $('#again').onclick = (e) => send(e.target);
    },

    profile() {
      setTag('Хувийн мэдээлэл');
      const locked = me.kyc_status === 'verified';
      view.innerHTML = `
        <h2>Хувийн мэдээлэл</h2>
        <p class="note">Таны мэдээллийг зөвхөн ${esc(cfg.name)} зээлийн шийдвэр гаргахад ашиглана.</p>
        <label>Овог нэр<input id="nm" value="${esc(me.name)}" ${locked ? 'disabled' : ''} autocomplete="name"></label>
        <label>Регистрийн дугаар<input id="rg" value="${esc(me.register_no)}" ${locked ? 'disabled' : ''} placeholder="УБ90010112"></label>
        <label>Сарын цалин, орлого (₮)<input id="ic" type="number" inputmode="numeric" value="${esc(me.income || '')}"></label>
        <label>Бусад зээлийн сарын төлбөр (₮)<input id="db" type="number" inputmode="numeric" value="${esc(me.other_debt || 0)}"></label>
        <label>Иргэний үнэмлэхний зураг (нүүр тал)<input id="img" type="file" accept="image/*" ${locked ? 'disabled' : ''}></label>
        <p class="note">${me.has_id_image ? (locked ? 'Таны мэдээлэл баталгаажсан.' : 'Зураг илгээгдсэн, ББСБ шалгана.') : 'Зураг хараахан илгээгээгүй.'}</p>
        <div id="err"></div>
        <button class="pri" id="save">Хадгалах</button>
        ${me.income ? '<button class="ghost" id="back">Буцах</button>' : ''}`;
      if (me.income) $('#back').onclick = home;
      $('#save').onclick = async (e) => {
        busy(e.target, true);
        try {
          me = await api('PUT', '/me', { name: $('#nm').value, register_no: $('#rg').value, income: Number($('#ic').value), other_debt: Number($('#db').value || 0) });
          const f = $('#img').files && $('#img').files[0];
          if (f) await api('POST', '/me/id-image', { dataUrl: await shrink(f) });
          toast('Хадгалагдлаа');
          await home();
        } catch (er) { showErr(er); busy(e.target, false); }
      };
    },

    async calc() {
      setTag('Зээлийн тооцоолуур');
      const mid = Math.min(cfg.max_amount, Math.max(cfg.min_amount, 1000000));
      view.innerHTML = `
        <h2>Хэдэн төгрөг хэрэгтэй вэ?</h2>
        <div class="card"><div class="big" id="am"></div>
        <input type="range" id="rg" min="${cfg.min_amount}" max="${cfg.max_amount}" step="50000" value="${mid}" aria-label="Зээлийн дүн">
        <div class="row" style="padding:0;border:0"><span class="note">${fmt(cfg.min_amount)}</span><span class="note">${fmt(cfg.max_amount)}</span></div></div>
        <label>Хугацаа</label>
        <div class="chips" role="group" aria-label="Хугацаа">${cfg.terms.map((t, i) => `<button data-t="${t}" aria-pressed="${i === Math.min(1, cfg.terms.length - 1)}">${t} сар</button>`).join('')}</div>
        <div class="card" style="gap:0"><div class="row"><span>Сарын хүү</span><b>${cfg.monthly_rate}%</b></div>
        <div class="row"><span>Сарын төлбөр</span><b id="mp">…</b></div>
        <div class="row"><span>Нийт төлөх</span><b id="tt">…</b></div>
        <div class="row"><span>Өр/орлогын харьцаа</span><b id="dt">…</b></div></div>
        <div id="msg"></div>
        <button class="pri" id="go" disabled>Гэрээ үзэх</button>
        <button class="ghost" id="back">Буцах</button>`;
      $('#back').onclick = home;
      let last = null, seq = 0;
      let term = Number(view.querySelector('.chips [aria-pressed=true]').dataset.t);
      const upd = async () => {
        const amount = Number($('#rg').value), my = ++seq;
        $('#am').textContent = fmt(amount);
        try {
          const q = await api('POST', '/loans/quote', { amount, term });
          if (my !== seq) return;
          last = q;
          $('#mp').textContent = fmt(q.monthly_payment); $('#tt').textContent = fmt(q.total); $('#dt').textContent = `${q.dti}%`;
          $('#msg').innerHTML = q.ok ? '<div class="ok">Таны орлогод тохирсон дүн байна.</div>' : `<div class="err">${esc(q.errors.join('. '))}</div>`;
          $('#go').disabled = !q.ok;
        } catch (e) { $('#msg').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
      };
      let t; $('#rg').oninput = () => { $('#am').textContent = fmt($('#rg').value); clearTimeout(t); t = setTimeout(upd, 250); };
      view.querySelectorAll('.chips button').forEach((b) => (b.onclick = () => {
        view.querySelectorAll('.chips button').forEach((x) => x.setAttribute('aria-pressed', x === b));
        term = Number(b.dataset.t); upd();
      }));
      $('#go').onclick = () => screens.contract(last);
      upd();
    },

    contract(q) {
      setTag('Гэрээ');
      view.innerHTML = `
        <h2>Зээлийн гэрээ</h2>
        <div class="contract">${esc(q.contract)}</div>
        <label class="chk"><input type="checkbox" id="ag"> Гэрээг уншиж танилцаад, нөхцөлийг зөвшөөрч байна</label>
        <div id="err"></div>
        <button class="pri" id="go">Гарын үсэг зурж илгээх</button>
        <button class="ghost" id="back">Буцах</button>`;
      $('#back').onclick = screens.calc;
      $('#go').onclick = async (e) => {
        if (!$('#ag').checked) return showErr('Гэрээг зөвшөөрнө үү');
        busy(e.target, true);
        try { await api('POST', '/loans', { amount: q.amount, term: q.term, accept: true }); toast('Хүсэлт илгээгдлээ'); await home(); }
        catch (er) { showErr(er); busy(e.target, false); }
      };
    },

    async pay(loan) {
      setTag('Төлбөр');
      view.innerHTML = '<p class="note">Нэхэмжлэх үүсгэж байна…</p>';
      let p;
      try { p = await api('POST', `/loans/${loan.id}/pay`); } catch (e) { view.innerHTML = `<div class="err">${esc(e.message)}</div><button class="ghost" id="back">Буцах</button>`; $('#back').onclick = home; return; }
      const mock = p.provider === 'mock';
      view.innerHTML = `
        <h2>QPay-ээр төлөх</h2>
        <p class="note">${fmt(p.amount)} · ${esc(cfg.name)}</p>
        ${p.qr_image ? `<img class="qr" alt="QPay QR код" src="data:image/png;base64,${esc(p.qr_image)}">` : `<div class="mockqr">Туршилтын горим: жинхэнэ QR биш. QPay холбогдсоны дараа энд QR гарна.</div>`}
        ${p.urls.length ? `<p class="note">Эсвэл банкны апп-аа сонгоно уу:</p><div class="banks">${p.urls.map((u) => `<a href="${esc(u.link)}">${esc(u.name)}</a>`).join('')}</div>` : ''}
        <div id="st" class="note">Төлбөр хүлээж байна…</div>
        ${mock ? '<button class="pri" id="mock">Төлсөн болгох (туршилт)</button>' : ''}
        <button class="ghost" id="back">Буцах</button>`;
      $('#back').onclick = () => { clearInterval(pollTimer); home(); };
      if (mock) $('#mock').onclick = async (e) => { busy(e.target, true); try { await api('POST', `/payments/${p.id}/mock-pay`); } catch (er) { toast(er.message); } };
      clearInterval(pollTimer);
      pollTimer = setInterval(async () => {
        try {
          const s = await api('GET', `/payments/${p.id}`);
          if (s.status === 'paid') { clearInterval(pollTimer); toast('Төлбөр амжилттай'); home(); }
        } catch {}
      }, 3000);
    },
  };

  const pct = (l) => Math.round((l.installments.filter((i) => i.paid_amount >= i.amount).length / l.term) * 100);

  // Идэвхтэй зээлийн гол карт
  function heroCard(l) {
    const next = l.installments.find((i) => i.paid_amount < i.amount);
    const late = l.installments.some((i) => i.overdue);
    const paid = l.installments.filter((i) => i.paid_amount >= i.amount).length;
    return `<section class="hero">
      <div style="display:flex;justify-content:space-between;align-items:center"><small>Төлөх үлдэгдэл</small><span class="pill">${late ? 'Хугацаа хэтэрсэн' : 'Идэвхтэй'}</span></div>
      <div class="amt">${fmt(l.remaining)}</div>
      <div class="prog" aria-label="Төлсөн хувь"><i style="width:${pct(l)}%"></i></div>
      <small>${paid}/${l.term} төлбөр төлсөн${next ? ` · дараагийнх ${esc(next.due_date)}` : ''}</small>
      ${next ? `<button class="pri" data-pay="${l.id}">${fmt(next.amount - next.paid_amount)} төлөх</button>` : ''}
    </section>
    <details class="card"><summary>Төлбөрийн хуваарь</summary><table><tr><th>#</th><th>Огноо</th><th>Дүн</th><th></th></tr>
      ${l.installments.map((i) => `<tr><td>${i.n}</td><td class="${i.overdue ? 'late' : ''}">${esc(i.due_date)}</td><td>${fmt(i.amount)}</td><td class="done">${i.paid_amount >= i.amount ? '✓' : ''}</td></tr>`).join('')}</table></details>`;
  }

  function loanCard(l) {
    return `<div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b style="font-size:20px">${fmt(l.amount)}</b><span class="pill s-${l.status}">${ST[l.status]}</span></div>
      <p class="note">${l.term} сар · сард ${fmt(l.monthly_payment)} · ${new Date(l.created_at).toLocaleDateString('mn-MN')}</p>
      ${l.status === 'pending' ? '<div class="ok">ББСБ таны хүсэлтийг хянаж байна. Шийдвэр гармагц энд харагдана.</div>' : ''}
      ${l.status === 'declined' ? `<p class="note">${esc(l.decline_reason || 'Хүсэлт татгалзсан.')}</p>` : ''}
    </div>`;
  }

  async function home() {
    clearInterval(pollTimer);
    try {
      me = await api('GET', '/me');
      if (!me.income || !me.register_no || !me.has_id_image) return screens.profile();
      const loans = await api('GET', '/loans');
      const active = loans.find((l) => l.status === 'active');
      const open = loans.some((l) => ['pending', 'active'].includes(l.status));
      const others = loans.filter((l) => l !== active);
      setTag('Миний зээл');
      view.innerHTML = `
        <h2>Сайн байна уу, ${esc(me.name)}</h2>
        ${me.kyc_status === 'rejected' ? '<div class="err">Таны баримт баталгаажаагүй. Хувийн мэдээллээ шинэчилнэ үү.</div>' : ''}
        ${active ? heroCard(active) : ''}
        ${open ? '' : `<section class="hero"><small>Таны авах боломжтой зээл</small><div class="amt">${fmt(cfg.max_amount)} хүртэл</div>
          <small>Сарын ${cfg.monthly_rate}% хүү · ${cfg.terms[0]}–${cfg.terms[cfg.terms.length - 1]} сар</small>
          <button class="pri" id="new">Зээл авах</button></section>`}
        ${others.length ? `<p class="note" style="font-weight:700">Зээлийн түүх</p>${others.map(loanCard).join('')}` : ''}
        <button class="sec" id="prof">Хувийн мэдээлэл</button>
        <button class="ghost" id="out">Гарах</button>`;
      if (!open) $('#new').onclick = screens.calc;
      $('#prof').onclick = screens.profile;
      $('#out').onclick = logout;
      view.querySelectorAll('[data-pay]').forEach((b) => (b.onclick = () => screens.pay(loans.find((l) => l.id == b.dataset.pay))));
    } catch (e) { if (token) view.innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  }

  // Зургийг 1600px хүртэл багасгаж JPEG болгоно
  function shrink(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = () => reject(new Error('Зургийг уншиж чадсангүй'));
      img.src = URL.createObjectURL(file);
    });
  }

  (async () => {
    try {
      cfg = await api('GET', '/config');
      $('#brand').textContent = cfg.name;
      document.title = cfg.name;
      document.documentElement.style.setProperty('--br', cfg.color);
      document.querySelector('meta[name=theme-color]').content = cfg.color;
    } catch (e) { view.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
    if ('serviceWorker' in navigator) navigator.serviceWorker.register(`/t/${slug}/sw.js`, { scope: `/t/${slug}/` }).catch(() => {});
    token ? home() : screens.login();
  })();
})();
