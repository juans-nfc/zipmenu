(() => {
  const $ = id => document.getElementById(id);
  const post = url => fetch(url, { method: 'POST' }).then(async r => { const o = await r.json().catch(() => ({})); if (!r.ok) throw new Error(o.error || 'Something went wrong.'); return o; });
  $('acSignOut')?.addEventListener('click', async () => { await post('/api/verify/forget'); location.href = '/'; });
  $('acDelete')?.addEventListener('click', async () => {
    if (!confirm('Delete your number, reviews and claim requests? This can’t be undone.')) return;
    const s = $('acStatus');
    try { await post('/api/account/delete'); location.href = '/'; }
    catch (e) { s.textContent = e.message; s.classList.add('err'); }
  });
})();
