// Click-to-text ordering: builds an SMS on the diner's own phone. No texting service needed.
(() => {
  const menu = document.querySelector('.menu[data-sms]');
  if (!menu) return;
  const lang = menu.dataset.lang;
  const cart = new Map(); // id -> {n, name, price}
  const $ = id => document.getElementById(id);
  const money = n => '$' + n.toFixed(2);

  menu.addEventListener('click', e => {
    const b = e.target.closest('button.item'); if (!b) return;
    const c = cart.get(b.dataset.i) || { n: 0, name: b.dataset.n, price: parseFloat(b.dataset.p) || 0 };
    c.n++; cart.set(b.dataset.i, c); update();
  });
  menu.addEventListener('contextmenu', e => {
    const b = e.target.closest('button.item'); if (!b || !cart.has(b.dataset.i)) return;
    e.preventDefault();
    const c = cart.get(b.dataset.i); if (--c.n <= 0) cart.delete(b.dataset.i); update();
  });
  $('clear').addEventListener('click', () => { cart.clear(); update(); });

  function update() {
    for (const b of menu.querySelectorAll('button.item')) {
      const c = cart.get(b.dataset.i);
      b.classList.toggle('on', !!c);
      b.querySelector('.qty').textContent = c ? c.n : '';
    }
    const list = [...cart.values()];
    const n = list.reduce((a, c) => a + c.n, 0), tot = list.reduce((a, c) => a + c.n * c.price, 0);
    $('cart').classList.toggle('show', n > 0);
    $('sum').innerHTML = '';
    $('sum').append(`${n} ${lang === 'es' ? 'artículos' : 'items'} · ${money(tot)}`);
    const sm = document.createElement('small'); sm.textContent = list.map(c => `${c.n}× ${c.name}`).join(', '); $('sum').append(sm);
    const body = (lang === 'es' ? 'Pedido (ZipMenu):\n' : 'Order (ZipMenu):\n') + list.map(c => `${c.n} x ${c.name}`).join('\n') + `\nTotal ~${money(tot)}`;
    $('text').href = `sms:${menu.dataset.sms}?&body=${encodeURIComponent(body)}`;
    $('text').textContent = (lang === 'es' ? 'Enviar pedido → ' : 'Text order → ') + menu.dataset.phone;
  }
})();
