(() => {
  const f = document.getElementById('reportForm'); if (!f) return;
  const status = document.getElementById('rpStatus');
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(f), btn = f.querySelector('button.btn');
    btn.disabled = true; status.classList.remove('err'); status.textContent = 'Sending…';
    try {
      const res = await fetch('/api/report', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restaurant_id: f.dataset.rid, review_id: f.dataset.review || null, kind: fd.get('kind') || 'menu', body: fd.get('body'), contact: fd.get('contact') }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Something went wrong.');
      f.innerHTML = '<h2>Thank you</h2><p>Your report was sent. A person will read it.</p>';
    } catch (err) { status.textContent = err.message; status.classList.add('err'); btn.disabled = false; }
  });
})();
