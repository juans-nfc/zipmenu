// Search inside a long menu: type a dish and pause (or press Enter) ("carne asada"), matches are highlighted and the page scrolls to the first one;
// ↑ ↓ (or Enter) step through the others. Forgiving: ignores accents and capitals, matches the start of words as you type,
// and tolerates a typo or a Spanish spelling slip ("carne azada" finds Carne Asada).
(() => {
  const bar = document.getElementById('jump'), btn = document.getElementById('jsb'), form = document.getElementById('jsearch'), inp = document.getElementById('jq');
  if (!bar || !btn || !form || !inp) return;
  const ES = document.documentElement.lang === 'es', t = (en, es) => (ES ? es : en);
  const count = document.getElementById('jcount'), root = document.documentElement;

  // Plain, comparable form of a word: no accents, lowercase, and the letters Spanish and English speakers mix up made the same
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/ll/g, 'y').replace(/qu/g, 'k').replace(/[zc](?=[eiy])/g, 's').replace(/z/g, 's').replace(/v/g, 'b').replace(/h/g, '').replace(/(.)\1+/g, '$1');
  const words = s => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
  const near = (a, b) => {                       // edit distance <= 1 (one letter changed, missing, added or two swapped)
    if (a === b) return true;
    const d = a.length - b.length; if (Math.abs(d) > 1) return false;
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    if (!d) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
    return d > 0 ? a.slice(i + 1) === b.slice(i) : b.slice(i + 1) === a.slice(i);
  };
  const tokenHits = (q, w) => w.startsWith(q) || (q.length >= 4 && (near(q, w) || near(q, w.slice(0, q.length))));

  const items = [...document.querySelectorAll('.menu .item')].map(el => {
    const nm = el.querySelector('.nm'); let name = '';
    if (nm) { const c = nm.cloneNode(true); c.querySelectorAll('.tags,.tg').forEach(x => x.remove()); name = c.textContent; }
    const sec = el.closest('.sec');
    return { el, name: words(name), desc: words((el.querySelector('.ds')?.textContent || '') + ' ' + (el.querySelector('.opts')?.textContent || '')), sec: sec?.querySelector('h3') };
  });
  const heads = [...document.querySelectorAll('.menu .sec > h3')].map(h => ({ el: h, name: words(h.textContent) }));

  let hits = [], cur = -1;
  const all = () => hits.forEach(h => h.classList.remove('hit', 'cur'));

  function run(qText) {
    all(); hits = []; cur = -1; inp.dataset.q = qText;
    const q = words(qText);
    if (!q.length) { count.textContent = ''; return; }
    const every = pool => q.every(tok => pool.some(w => tokenHits(tok, w)));
    // dish names first; then descriptions too ("pork" finds al pastor); then section titles ("desserts")
    let found = items.filter(i => every(i.name)).map(i => i.el);
    if (!found.length) found = items.filter(i => every(i.name.concat(i.desc))).map(i => i.el);
    if (!found.length) found = heads.filter(h => every(h.name)).map(h => h.el);
    hits = found;
    hits.forEach(h => h.classList.add('hit'));
    if (!hits.length) { count.textContent = t('No match', 'Sin resultados'); return; }
    go(0);
  }

  function go(n) {
    if (!hits.length) return;
    cur = (n + hits.length) % hits.length;
    hits.forEach((h, i) => h.classList.toggle('cur', i === cur));
    const el = hits[cur];
    const off = (parseFloat(getComputedStyle(root).getPropertyValue('--jumph')) || bar.getBoundingClientRect().bottom + 10) + 16;
    scrollTo({ top: scrollY + el.getBoundingClientRect().top - off, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    count.textContent = hits.length > 1 ? `${cur + 1} / ${hits.length}` : t('1 match', '1 resultado');
  }

  function open() { bar.classList.add('searching'); btn.setAttribute('aria-expanded', 'true'); inp.focus(); }
  function close() { bar.classList.remove('searching'); btn.setAttribute('aria-expanded', 'false'); inp.value = ''; run(''); }
  btn.addEventListener('click', open);
  document.getElementById('jclose').addEventListener('click', close);
  document.getElementById('jnext').addEventListener('click', () => go(cur + 1));
  document.getElementById('jprev').addEventListener('click', () => go(cur - 1));
  let timer; inp.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => run(inp.value), 900); });   // wait for a pause in typing; Enter searches right away
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); if (inp.dataset.q !== inp.value) { inp.dataset.q = inp.value; run(inp.value); } else go(cur + (e.shiftKey ? -1 : 1)); }
    else if (e.key === 'Escape') close();
  });
  // /menu?find=carne+asada opens the search with that word already looked up (links from search results can use it)
  const pre = new URLSearchParams(location.search).get('find');
  if (pre) { open(); inp.value = pre.slice(0, 60); inp.dataset.q = inp.value; setTimeout(() => run(inp.value), 300); }
})();
