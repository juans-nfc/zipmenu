// Menu sharing: full-screen QR for someone nearby, native share, copy link
(() => {
  const card = document.querySelector('.share'); if (!card) return;
  const $ = id => document.getElementById(id);
  const full = $('qrFull');
  const url = card.dataset.url, title = card.dataset.title;
  let lastFocus = null;

  const open = () => { lastFocus = document.activeElement; full.hidden = false; document.body.style.overflow = 'hidden'; $('qrClose').focus(); };
  const close = () => { full.hidden = true; document.body.style.overflow = ''; lastFocus?.focus(); };
  $('qrOpen')?.addEventListener('click', open);
  $('qrBig')?.addEventListener('click', open);
  $('qrClose').addEventListener('click', close);
  full.addEventListener('click', e => { if (e.target === full) close(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !full.hidden) close(); });

  if (navigator.share) {
    $('shNative').hidden = false;
    $('shNative').addEventListener('click', () => navigator.share({ title, url }).catch(() => {}));
  }
  $('shCopy').addEventListener('click', async () => {
    const b = $('shCopy'), was = b.textContent;
    try { await navigator.clipboard.writeText(url); b.textContent = card.dataset.copied; }
    catch { prompt('Copy this link:', url); }
    setTimeout(() => { b.textContent = was; }, 2000);
  });
})();
