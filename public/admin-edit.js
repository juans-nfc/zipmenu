// Admin: save a listing's details, then go back to its page
(() => {
  const form = document.getElementById('aeForm'); if (!form) return;
  const status = document.getElementById('aeStatus'), go = document.getElementById('aeGo');
  form.addEventListener('submit', async e => {
    e.preventDefault(); go.disabled = true; status.classList.remove('err'); status.textContent = 'Saving…';
    const body = Object.fromEntries(new FormData(form).entries()); body.fix_url = form.elements.fix_url.checked;
    try {
      const res = await fetch('/api/admin/edit/' + form.dataset.id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'That didn’t work.');
      location.href = out.url;
    } catch (err) { status.textContent = err.message; status.classList.add('err'); go.disabled = false; }
  });
})();
