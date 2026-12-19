(() => {
  const $ = id => document.getElementById(id);
  const postJson = async (url, body) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Something went wrong.');
    return out;
  };

  // ---------- Step 1: verify phone ----------
  const vf = $('verifyForm');
  if (vf) {
    const show = (t, err) => { $('vStatus').textContent = t; $('vStatus').classList.toggle('err', !!err); };
    const send = async () => {
      $('vSend').disabled = true; show('Sending…');
      try {
        const out = await postJson('/api/verify/start', { phone: $('vPhone').value });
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
      $('vCheck').disabled = true; show('Checking…');
      try {
        await postJson('/api/verify/check', { phone: $('vPhone').value, code: $('vCode').value });
        show('Verified!');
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

  input.addEventListener('change', () => {
    thumbs.innerHTML = '';
    for (const f of input.files) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(f); img.alt = f.name;
      thumbs.appendChild(img);
    }
  });

  const msgs = ['Uploading photos…', 'Reading the menu…', 'Finding sections and prices…', 'Translating English ⇄ Español…', 'Almost done…'];
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!input.files.length) { show('Add at least one photo.', true); return; }
    go.disabled = true;
    let i = 0; show(msgs[0]);
    const timer = setInterval(() => show(msgs[Math.min(++i, msgs.length - 1)]), 7000);
    try {
      const res = await fetch('/api/extract', { method: 'POST', body: new FormData(form) });
      const out = await res.json().catch(() => ({}));
      if (out.needVerify) { location.reload(); return; }
      if (!res.ok) throw new Error(out.error || 'Something went wrong.');
      show('Done — opening the review…');
      location.href = out.review;
    } catch (err) { show(err.message, true); go.disabled = false; }
    finally { clearInterval(timer); }
  });
  function show(t, err) { status.textContent = t; status.classList.toggle('err', !!err); }
})();
