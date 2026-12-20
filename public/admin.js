// Admin screen: every button posts its data-url with its data-body, then reloads
(() => {
  const root = document.getElementById('admin'); if (!root) return;
  const status = document.getElementById('adStatus');
  root.addEventListener('click', async e => {
    const b = e.target.closest('button[data-url]'); if (!b) return;
    if (!confirm(b.textContent.trim() + '?')) return;
    b.disabled = true; status.classList.remove('err'); status.textContent = 'Working…';
    try {
      const res = await fetch(b.dataset.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: b.dataset.body || '{}' });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'That didn’t work.');
      location.reload();
    } catch (err) { status.textContent = err.message; status.classList.add('err'); b.disabled = false; }
  });
})();
