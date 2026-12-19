(() => {
  const form = document.getElementById('addForm');
  const input = document.getElementById('photos');
  const thumbs = document.getElementById('thumbs');
  const status = document.getElementById('status');
  const go = document.getElementById('go');

  input.addEventListener('change', () => {
    thumbs.innerHTML = '';
    for (const f of input.files) {
      const img = document.createElement('img');
      img.src = URL.createObjectURL(f);
      img.alt = f.name;
      thumbs.appendChild(img);
    }
  });

  const msgs = ['Uploading photos…', 'Reading the menu…', 'Finding sections and prices…', 'Translating English ⇄ Español…', 'Almost done…'];

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!input.files.length) { show('Add at least one photo.', true); return; }
    go.disabled = true;
    let i = 0;
    show(msgs[0]);
    const timer = setInterval(() => show(msgs[Math.min(++i, msgs.length - 1)]), 7000);
    try {
      const res = await fetch('/api/extract', { method: 'POST', body: new FormData(form) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Something went wrong.');
      show('Done — opening the review…');
      location.href = out.review;
    } catch (err) {
      show(err.message, true);
      go.disabled = false;
    } finally { clearInterval(timer); }
  });

  function show(t, err) { status.textContent = t; status.classList.toggle('err', !!err); }
})();
