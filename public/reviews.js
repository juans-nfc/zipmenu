// Reviews: post/edit/delete your review; owners reply
(() => {
  const box = document.getElementById('reviews'); if (!box) return;
  const rid = box.dataset.rid;
  const post = async (url, body) => {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Something went wrong.');
    return out;
  };
  const reload = () => { location.hash = 'reviews'; location.reload(); };

  const form = document.getElementById('rvForm');
  if (form) {
    const status = document.getElementById('rvStatus');
    const say = (t, err) => { status.textContent = t; status.classList.toggle('err', !!err); };
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(form);
      if (!fd.get('rating')) return say('Pick 1 to 5 stars.', true);
      say('Posting…');
      try { await post(`/api/r/${rid}/review`, { rating: fd.get('rating'), name: fd.get('name'), body: fd.get('body') }); reload(); }
      catch (err) { say(err.message, true); }
    });
    document.getElementById('rvDelete')?.addEventListener('click', async () => {
      try { await post(`/api/r/${rid}/review/delete`); reload(); } catch (err) { say(err.message, true); }
    });
  }

  for (const f of box.querySelectorAll('.rv-replyform')) {
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const b = f.querySelector('button'); b.disabled = true;
      try { await post(`/api/reviews/${f.dataset.rid}/reply`, { text: f.querySelector('textarea').value }); reload(); }
      catch (err) { b.disabled = false; alert(err.message); }
    });
  }
})();
