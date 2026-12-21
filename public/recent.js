// Remembers the restaurants you opened, in a cookie on this device (name, city and page address only), and lists them on the home page.
(() => {
  const NAME = 'zm_recent', MAX = 8, OK = /^\/[a-z]{2}\/[a-z0-9-]+\/[a-z0-9-]+$/;
  const read = () => {
    try {
      const m = document.cookie.split('; ').find(c => c.startsWith(NAME + '='));
      const v = m ? JSON.parse(decodeURIComponent(m.slice(NAME.length + 1))) : [];
      return Array.isArray(v) ? v.filter(x => Array.isArray(x) && OK.test(String(x[0])) && x[1]).slice(0, MAX) : [];
    } catch { return []; }
  };
  const write = list => {
    try { document.cookie = `${NAME}=${encodeURIComponent(JSON.stringify(list))}; path=/; max-age=31536000; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`; } catch {}
  };

  const rec = document.getElementById('recRec');
  if (rec && OK.test(rec.dataset.u || '')) {
    const e = [rec.dataset.u, String(rec.dataset.n || '').slice(0, 60), String(rec.dataset.c || '').slice(0, 40)];
    write([e, ...read().filter(x => x[0] !== e[0])].slice(0, MAX));
  }

  const box = document.getElementById('recent'), listEl = document.getElementById('recentList');
  if (box && listEl) {
    const paint = () => {
      const list = read();
      box.hidden = !list.length;
      listEl.textContent = '';
      for (const [u, n, c] of list) {
        const a = document.createElement('a'); a.href = u;
        const b = document.createElement('b'); b.textContent = n;
        const s = document.createElement('span'); s.textContent = c || '';
        a.append(b, s); listEl.appendChild(a);
      }
    };
    document.getElementById('recentClear')?.addEventListener('click', () => { write([]); paint(); });
    paint();
  }
})();
