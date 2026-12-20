// Click-to-text ordering: builds an SMS on the diner's own phone. No texting service needed.
// Tap a dish to add it; the order bar lists each dish with − and + buttons, so it works without right-click.
(() => {
  const menu = document.querySelector('.menu[data-sms]');
  if (!menu) return;
  const lang = menu.dataset.lang;
  const cart = new Map(); // id -> {n, name, price}
  const $ = id => document.getElementById(id);
  const money = n => '$' + n.toFixed(2);
  const KEY = 'zm_cart:' + location.pathname;
  const box = $('cart'), lines = $('lines');

  try { for (const [id, c] of JSON.parse(sessionStorage.getItem(KEY) || '[]')) if (menu.querySelector(`button.item[data-i="${CSS.escape(id)}"]`)) cart.set(id, c); } catch {}

  const change = (id, by, b) => {
    const c = cart.get(id) || (b ? { n: 0, name: b.dataset.n, price: parseFloat(b.dataset.p) || 0 } : null);
    if (!c) return;
    c.n += by;
    if (c.n <= 0) cart.delete(id); else cart.set(id, c);
    update();
  };
  menu.addEventListener('click', e => { const b = e.target.closest('button.item'); if (b) change(b.dataset.i, 1, b); });
  menu.addEventListener('contextmenu', e => {
    const b = e.target.closest('button.item'); if (!b || !cart.has(b.dataset.i)) return;
    e.preventDefault(); change(b.dataset.i, -1);
  });
  lines.addEventListener('click', e => { const b = e.target.closest('button[data-id]'); if (b) change(b.dataset.id, +b.dataset.by); });
  $('clear').addEventListener('click', () => { cart.clear(); update(); });

  function update() {
    for (const b of menu.querySelectorAll('button.item')) {
      const c = cart.get(b.dataset.i);
      b.classList.toggle('on', !!c);
      b.querySelector('.qty').textContent = c ? c.n : '';
    }
    const list = [...cart.values()];
    const n = list.reduce((a, c) => a + c.n, 0), tot = list.reduce((a, c) => a + c.n * c.price, 0);
    box.classList.toggle('show', n > 0);
    lines.textContent = '';
    for (const [id, c] of cart) {
      const row = document.createElement('div'); row.className = 'cart-line';
      const name = document.createElement('span'); name.textContent = c.name;
      const ctl = document.createElement('span'); ctl.className = 'cart-step';
      for (const [by, label, sym] of [[-1, box.dataset.remove, '−'], [1, box.dataset.add, '+']]) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.dataset.id = id; btn.dataset.by = by; btn.textContent = sym; btn.setAttribute('aria-label', `${label}: ${c.name}`);
        if (by === 1) { const q = document.createElement('b'); q.textContent = c.n; ctl.append(q); }
        ctl.append(btn);
      }
      row.append(name, ctl); lines.append(row);
    }
    $('sum').textContent = `${n} ${lang === 'es' ? (n === 1 ? 'artículo' : 'artículos') : (n === 1 ? 'item' : 'items')} · ~${money(tot)}`;
    const body = (lang === 'es' ? 'Pedido (ZipMenu):\n' : 'Order (ZipMenu):\n') + list.map(c => `${c.n} x ${c.name}`).join('\n') + `\nTotal ~${money(tot)}`;
    $('text').href = `sms:${menu.dataset.sms}?&body=${encodeURIComponent(body)}`;
    $('text').textContent = (lang === 'es' ? 'Enviar pedido → ' : 'Text order → ') + menu.dataset.phone;
    try { sessionStorage.setItem(KEY, JSON.stringify([...cart])); } catch {}
  }
  if (cart.size) update();
})();
