// Claim flow + owner dashboard
(() => {
  const $ = id => document.getElementById(id);
  const t = (en, es) => (document.documentElement.lang === 'es' ? es : en);
  const post = async (url, body) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || t('Something went wrong.', 'Algo salió mal.'));
    return out;
  };
  const sayer = el => (t, err) => { el.textContent = t; el.classList.toggle('err', !!err); };

  // ---------- Claim request (checked by a person) ----------
  const request = $('claimRequest');
  if (request) {
    const say = sayer($('crStatus'));
    request.addEventListener('submit', async e => {
      e.preventDefault();
      say(t('Sending…', 'Enviando…'));
      try { await post(`/api/claim/${request.dataset.id}/request`, { note: $('crNote').value }); location.reload(); }
      catch (err) { say(err.message, true); }
    });
  }

  // ---------- Claim ----------
  const claim = $('claimForm');
  if (claim) {
    const id = claim.dataset.id, say = sayer($('cStatus'));
    let channel = 'call';
    const start = async ch => {
      channel = ch || channel;
      say(channel === 'call' ? t('Calling the restaurant…', 'Llamando al restaurante…') : t('Texting the code…', 'Enviando el código por texto…'));
      try {
        const out = await post(`/api/claim/${id}/start`, { channel });
        $('cStep1').hidden = true; $('cStep2').hidden = false;
        say(channel === 'call' ? t(`Calling ${out.phone} now. Answer and note the code.`, `Llamando ahora al ${out.phone}. Conteste y anote el código.`) : t(`Code sent to ${out.phone}.`, `Código enviado al ${out.phone}.`));
        $('cCode').focus();
      } catch (e) { say(e.message, true); }
    };
    claim.querySelectorAll('[data-ch]').forEach(b => b.addEventListener('click', () => start(b.dataset.ch)));
    $('cAgain').addEventListener('click', () => { $('cStep2').hidden = true; $('cStep1').hidden = false; say(''); });
    $('cCheck').addEventListener('click', async () => {
      say(t('Checking…', 'Verificando…'));
      try { const out = await post(`/api/claim/${id}/check`, { code: $('cCode').value }); location.href = out.next; }
      catch (e) { say(e.message, true); }
    });
    return;
  }

  // ---------- Dashboard ----------
  const root = document.querySelector('.owner'); if (!root) return;
  const id = root.dataset.id;

  $('editMenu').addEventListener('click', async () => {
    try { const out = await post(`/api/owner/${id}/edit-menu`); location.href = out.review; } catch (e) { alert(e.message); }
  });

  $('settings').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, say = sayer($('setStatus'));
    try {
      await post(`/api/owner/${id}/settings`, {
        template: (f.querySelector('[name=template]:checked') || {}).value,
        text_orders: f.text_orders.checked, sms_number: f.sms_number.value, menu_locked: f.menu_locked.checked
      });
      say(t('Saved ✓', 'Guardado ✓'));
    } catch (err) { say(err.message, true); }
  });

  $('details').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, say = sayer($('detStatus')), v = n => f[n].value;
    try {
      await post(`/api/owner/${id}/details`, {
        address: v('address'), zip: v('zip'), phone: v('phone'), website: v('website'), cuisine: v('cuisine'),
        hours: { en: v('hours_en'), es: v('hours_es') }, tagline: { en: v('tagline_en'), es: v('tagline_es') }
      });
      say(t('Saved ✓', 'Guardado ✓'));
    } catch (err) { say(err.message, true); }
  });

  $('release').addEventListener('click', async () => {
    if (!confirm(t('Give up ownership? Anyone could claim this listing again.', '¿Renunciar a la propiedad? Cualquiera podría reclamar este listado otra vez.'))) return;
    try { const out = await post(`/api/owner/${id}/release`); location.href = out.next; } catch (e) { alert(e.message); }
  });
})();
