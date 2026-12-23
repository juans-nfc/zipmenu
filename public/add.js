(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const t = (en, es) => (document.documentElement.lang === 'es' ? es : en);
  const postJson = async (url, body) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || t('Something went wrong.', 'Algo salió mal.'));
    return out;
  };

  // ---------- Step 1: verify phone ----------
  const vf = $('verifyForm');
  if (vf) {
    const show = (t, err) => { $('vStatus').textContent = t; $('vStatus').classList.toggle('err', !!err); };
    // Bot check (only when the site has it turned on)
    const human = $('vHuman'); let token = '', widget = null;
    const mountHuman = () => {
      if (!human || widget !== null || !window.turnstile) return;
      widget = turnstile.render(human, { sitekey: human.dataset.sitekey, callback: t => { token = t; }, 'expired-callback': () => { token = ''; } });
    };
    if (human) { mountHuman(); addEventListener('load', mountHuman); }
    const send = async () => {
      if (human && !token) { mountHuman(); show(t('Please complete the “I’m human” check first.', 'Primero complete la verificación de “no soy un robot”.'), true); return; }
      $('vSend').disabled = true; show(t('Sending…', 'Enviando…'));
      try {
        const out = await postJson('/api/verify/start', { phone: $('vPhone').value, token });
        if (human && window.turnstile && widget !== null) { turnstile.reset(widget); token = ''; }   // each token works once
        $('vMasked').textContent = out.phone;
        $('vStep1').hidden = true; $('vStep2').hidden = false; show('');
        $('vCode').focus();
      } catch (e) { show(e.message, true); }
      finally { $('vSend').disabled = false; }
    };
    vf.addEventListener('submit', e => { e.preventDefault(); send(); });
    $('vResend').addEventListener('click', () => { $('vStep2').hidden = true; $('vStep1').hidden = false; send(); });
    $('vChange').addEventListener('click', () => { $('vStep2').hidden = true; $('vStep1').hidden = false; $('vPhone').focus(); show(''); });
    const check = async () => {
      $('vCheck').disabled = true; show(t('Checking…', 'Verificando…'));
      try {
        await postJson('/api/verify/check', { phone: $('vPhone').value, code: $('vCode').value });
        show(t('Verified!', '¡Verificado!'));
        location.href = vf.dataset.next || location.pathname + location.search;
      } catch (e) { show(e.message, true); $('vCheck').disabled = false; }
    };
    $('vCheck').addEventListener('click', check);
    $('vCode').addEventListener('input', () => { if ($('vCode').value.replace(/\D/g, '').length === 6) check(); });
    $('vCode').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); check(); } });
    return;
  }

  // ---------- Step 2: upload ----------
  $('vForget')?.addEventListener('click', async () => { await postJson('/api/verify/forget'); location.reload(); });
  const form = $('addForm'), input = $('photos'), thumbs = $('thumbs'), status = $('status'), go = $('go');
  if (!form) return;

  // ---------- Already on ZipMenu? ----------
  const dupes = $('dupes'), nameIn = form.elements.name;
  if (dupes && nameIn) {
    let timer = null, seq = 0;
    const lookup = async () => {
      const q = nameIn.value.trim();
      if (q.length < 2) { dupes.hidden = true; return; }
      const mine = ++seq;
      try {
        const res = await fetch('/api/lookup?' + new URLSearchParams({ q, city: form.elements.city.value, state: form.elements.state.value }));
        const { rows = [] } = await res.json();
        if (mine !== seq) return;
        if (!rows.length) { dupes.hidden = true; return; }
        dupes.innerHTML = `<b>${t('Already on ZipMenu?', '¿Ya está en ZipMenu?')}</b><p class="fine">${t('If it is here, update that page instead of adding a second one.', 'Si ya está, actualice esa página en lugar de crear otra.')}</p>` +
          rows.map(r => `<div class="dupe"><div><b>${esc(r.name)}</b><small>${esc([r.cuisine, r.city + ', ' + r.state.toUpperCase()].filter(Boolean).join(' · '))}</small></div>
            <div class="dupe-act">${r.hasMenu ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${t('See menu', 'Ver menú')}</a>` : ''}
            ${r.locked ? `<span class="fine">${t('The owner manages this menu', 'El dueño administra este menú')}</span>` : `<a class="chip" href="/add?r=${r.id}">${r.hasMenu ? t('Update this menu', 'Actualizar este menú') : t('Add its menu', 'Agregar su menú')}</a>`}
            ${r.claimed ? '' : `<a href="/claim/${r.id}">${t('Own it? Claim it', '¿Es suyo? Reclámelo')}</a>`}</div></div>`).join('');
        dupes.hidden = false;
      } catch { /* a missed lookup is not worth bothering anyone */ }
    };
    for (const el of [nameIn, form.elements.city, form.elements.state]) el.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(lookup, 300); });
  }

  // Phone photos are often 5-10 MB. Shrink big ones in the browser so the upload is quick on a weak connection.
  async function shrink(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1.2e6) return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
      const blob = await new Promise(done => c.toBlob(done, 'image/jpeg', 0.86));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch { return file; }
  }

  // Photos pile up: every camera shot or pick is ADDED to the list (a plain file input would replace the earlier ones)
  const MAX = +input.dataset.max || 6, picked = [];
  const sameFile = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
  const dropMain = $('dropMain'), dropText = dropMain.textContent;
  function draw() {
    thumbs.innerHTML = '';
    picked.forEach((f, i) => {
      const box = document.createElement('span'); box.className = 'th';
      const img = document.createElement('img'); img.src = URL.createObjectURL(f); img.alt = f.name;
      const x = document.createElement('button'); x.type = 'button'; x.className = 'thx'; x.textContent = '\u00d7'; x.setAttribute('aria-label', t('Remove this photo', 'Quitar esta foto'));
      x.addEventListener('click', () => { picked.splice(i, 1); draw(); show(''); });
      box.append(img, x); thumbs.appendChild(box);
    });
    dropMain.textContent = picked.length ? t('Add another photo', 'Agregar otra foto') + ` (${picked.length}/${MAX})` : dropText;
  }
  input.addEventListener('change', () => {
    let over = false;
    for (const f of input.files) {
      if (picked.some(p => sameFile(p, f))) continue;
      if (picked.length >= MAX) { over = true; continue; }
      picked.push(f);
    }
    input.value = '';   // so the next shot (even of the same page) triggers change again
    draw();
    show(over ? t(`Up to ${MAX} photos — the extra ones were not added.`, `Hasta ${MAX} fotos; no se agregaron las demás.`) : '', over);
  });

  // The upload returns at once with a job key; the menu is read in the background and we ask for the result
  // every few seconds. A page reload picks the wait back up (the key is kept for this tab).
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const JOB = 'zm_job';
  async function waitFor(job) {
    const msgs = [t('Reading the menu…', 'Leyendo el menú…'), t('Finding sections and prices…', 'Buscando secciones y precios…'), t('Translating English ⇄ Español…', 'Traduciendo English ⇄ Español…'), t('Still reading — long menus take a few minutes…', 'Sigo leyendo; los menús largos tardan unos minutos…')];
    const started = Date.now();
    for (let n = 0; ; n++) {
      show(msgs[Math.min(Math.floor((Date.now() - started) / 12000), msgs.length - 1)]);
      await sleep(n < 5 ? 2000 : 4000);
      let out;
      let gone = false;
      try { const res = await fetch('/api/extract/' + encodeURIComponent(job)); out = await res.json(); gone = res.status === 404; }
      catch (e) { continue; }
      if (gone) throw new Error(out.error || t('Upload not found.', 'No se encontró la subida.'));   // a dropped connection: keep waiting
      if (out.needVerify) { location.reload(); return; }
      if (out.status === 'ready') { try { sessionStorage.removeItem(JOB); } catch {} show(t('Done — opening the review…', 'Listo, abriendo la revisión…')); location.href = out.review; return; }
      if (out.status === 'failed') throw new Error(out.error);
      if (Date.now() - started > 12 * 60 * 1000) throw new Error(t('This is taking too long. Please try again.', 'Está tardando demasiado. Inténtelo de nuevo.'));
    }
  }
  const run = async job => {
    go.disabled = true;
    try { await waitFor(job); }
    catch (err) { try { sessionStorage.removeItem(JOB); } catch {} show(err.message, true); go.disabled = false; }
  };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!picked.length) { show(t('Add at least one photo.', 'Agregue al menos una foto.'), true); return; }
    go.disabled = true; show(t('Uploading photos…', 'Subiendo las fotos…'));
    try {
      const fd = new FormData(form);
      fd.delete('photos');
      for (const f of picked) fd.append('photos', await shrink(f));
      const res = await fetch('/api/extract', { method: 'POST', body: fd });
      const out = await res.json().catch(() => ({}));
      if (out.needVerify) { location.reload(); return; }
      if (!res.ok) throw new Error(out.error || t('Something went wrong.', 'Algo salió mal.'));
      try { sessionStorage.setItem(JOB, out.job); } catch {}
      run(out.job);
    } catch (err) { show(err.message, true); go.disabled = false; }
  });
  try { const job = sessionStorage.getItem(JOB); if (job) run(job); } catch {}
  function show(t, err) { status.textContent = t; status.classList.toggle('err', !!err); }
})();
