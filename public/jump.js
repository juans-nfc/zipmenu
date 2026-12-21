// Section buttons on long menus: tap to jump, and the current section stays highlighted while scrolling.
(function () {
  const bar = document.getElementById('jump');
  if (!bar) return;
  const links = [...bar.querySelectorAll('a[data-s]')];
  const secs = links.map(a => document.getElementById(a.dataset.s)).filter(Boolean);
  const nav = document.querySelector('.nav');
  const root = document.documentElement;
  const measure = () => {
    const top = document.querySelector('.fs-top') || nav;   // in full-screen mode the slim exit bar replaces the site header
    const n = top ? top.getBoundingClientRect().height : 60;
    root.style.setProperty('--navh', n + 'px');
    root.style.setProperty('--jumph', (n + bar.getBoundingClientRect().height + 10) + 'px');
  };
  measure(); addEventListener('resize', measure); addEventListener('load', measure);

  let current = null;
  function mark(id) {
    if (id === current) return; current = id;
    links.forEach(a => { const on = a.dataset.s === id; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    const a = links.find(x => x.dataset.s === id), inner = bar.firstElementChild;
    if (a && inner) inner.scrollTo({ left: a.offsetLeft - (inner.clientWidth - a.offsetWidth) / 2, behavior: 'smooth' });
  }
  let ticking = false;
  function update() {
    ticking = false;
    const line = parseFloat(getComputedStyle(root).getPropertyValue('--jumph')) + 4 || 120;
    let id = secs[0] && secs[0].id;
    for (const s of secs) { if (s.getBoundingClientRect().top <= line) id = s.id; else break; }
    // At the very bottom, the last section counts even if it is short
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4 && secs.length) id = secs[secs.length - 1].id;
    mark(id);
  }
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  update();

  bar.addEventListener('click', e => {
    const a = e.target.closest('a[data-s]'); if (!a) return;
    const s = document.getElementById(a.dataset.s); if (!s) return;
    e.preventDefault();
    measure();
    const off = parseFloat(getComputedStyle(root).getPropertyValue('--jumph')) || 120;
    scrollTo({ top: scrollY + s.getBoundingClientRect().top - off - 6, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    history.replaceState(history.state, '', '#' + s.id);
  });
})();
