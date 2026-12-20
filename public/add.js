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
    // Bot check (only when the site has it turned on)
    const human = $('vHuman'); let token = '', widget = null;
    const mountHuman = () => {
      if (!human || widget !== null || !window.turnstile) return;
      widget = turnstile.render(human, { sitekey: human.dataset.sitekey, callback: t => { token = t; }, 'expired-callback': () => { token = ''; } });
    };
    if (human) { mountHuman(); addEventListener('load', mountHuman); }
    const send = async () => {
      if (human && !token) { mountHuman(); show('Please complete the “I’m human” check first.', true); return; }
      $('vSend').disabled = true; show('Sending…');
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

  // The upload returns at once with a job key; the menu is read in the background and we ask for the result
  // every few seconds. A page reload picks the wait back up (the key is kept for this tab).
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const JOB = 'zm_job';
  async function waitFor(job) {
    const msgs = ['Reading the menu…', 'Finding sections and prices…', 'Translating English ⇄ Español…', 'Still reading — long menus take a few minutes…'];
    const started = Date.now();
    for (let n = 0; ; n++) {
      show(msgs[Math.min(Math.floor((Date.now() - started) / 12000), msgs.length - 1)]);
      await sleep(n < 5 ? 2000 : 4000);
      let out;
      try { const res = await fetch('/api/extract/' + encodeURIComponent(job)); out = await res.json(); if (res.status === 404) throw new Error(out.error); }
      catch (e) { if (e.message === 'Upload not found.') throw e; continue; }   // a dropped connection: keep waiting
      if (out.needVerify) { location.reload(); return; }
      if (out.status === 'ready') { try { sessionStorage.removeItem(JOB); } catch {} show('Done — opening the review…'); location.href = out.review; return; }
      if (out.status === 'failed') throw new Error(out.error);
      if (Date.now() - started > 12 * 60 * 1000) throw new Error('This is taking too long. Please try again.');
    }
  }
  const run = async job => {
    go.disabled = true;
    try { await waitFor(job); }
    catch (err) { try { sessionStorage.removeItem(JOB); } catch {} show(err.message, true); go.disabled = false; }
  };
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!input.files.length) { show('Add at least one photo.', true); return; }
    go.disabled = true; show('Uploading photos…');
    try {
      const res = await fetch('/api/extract', { method: 'POST', body: new FormData(form) });
      const out = await res.json().catch(() => ({}));
      if (out.needVerify) { location.reload(); return; }
      if (!res.ok) throw new Error(out.error || 'Something went wrong.');
      try { sessionStorage.setItem(JOB, out.job); } catch {}
      run(out.job);
    } catch (err) { show(err.message, true); go.disabled = false; }
  });
  try { const job = sessionStorage.getItem(JOB); if (job) run(job); } catch {}
  function show(t, err) { status.textContent = t; status.classList.toggle('err', !!err); }
})();
