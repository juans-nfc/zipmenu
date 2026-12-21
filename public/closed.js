(() => {
  const box = document.getElementById('closedBox'), btn = document.getElementById('closedBtn'), msg = document.getElementById('closedMsg');
  if (!box || !btn) return;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const res = await fetch('/api/closed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restaurant_id: box.dataset.rid }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Something went wrong.');
      btn.remove(); msg.textContent = ' ' + (out.hidden ? box.dataset.hidden : box.dataset.thanks);
    } catch (err) { msg.textContent = ' ' + err.message; btn.disabled = false; }
  });
})();
