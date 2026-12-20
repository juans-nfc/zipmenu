// Owner quick edit: change names, prices, descriptions, sold-out status and items right on the menu page.
(() => {
  const dataEl = document.getElementById('qeData');
  const toggle = document.getElementById('qeToggle');
  if (!dataEl || !toggle) return;
  const boot = JSON.parse(dataEl.textContent);
  const lang = boot.lang, other = lang === 'es' ? 'en' : 'es';
  const es = lang === 'es';
  const T = es
    ? { section: 'Sección', item: 'Platillo', price: 'Precio', desc: 'Descripción', soldout: 'Agotado', remove: 'Quitar', up: 'Subir', down: 'Bajar', addItem: '+ Agregar platillo', addSec: '+ Agregar sección', save: 'Guardar y publicar', cancel: 'Cancelar', saving: 'Guardando…', note: 'Cambios en español se traducen al inglés automáticamente.', newSec: 'Nueva sección', confirmLeave: '¿Descartar los cambios?', secNote: 'Nota bajo la sección', options: 'Opciones (p. ej. tipo de carne)', tags: { spicy: '🌶 Picante', veg: 'Vegetariano', vegan: 'Vegano', gf: 'Sin gluten', new: 'Nuevo', popular: '★ Popular' } }
    : { section: 'Section', item: 'Item', price: 'Price', desc: 'Description', soldout: 'Sold out', remove: 'Remove', up: 'Move up', down: 'Move down', addItem: '+ Add item', addSec: '+ Add section', save: 'Save & publish', cancel: 'Cancel', saving: 'Saving…', note: 'English changes are translated to Spanish automatically.', newSec: 'New section', confirmLeave: 'Discard your changes?', secNote: 'Note under the section', options: 'Options (e.g. choice of meat)', tags: { spicy: '🌶 Spicy', veg: 'Vegetarian', vegan: 'Vegan', gf: 'Gluten-free', new: 'New', popular: '★ Popular' } };

  const body = document.querySelector('.m-body');
  const original = body.innerHTML;
  let state = null, dirty = false, bar = null;
  const blank = () => ({ en: '', es: '' });
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const priceOf = it => it.price_text || (it.price != null ? it.price.toFixed(2) : '');

  function start() {
    state = JSON.parse(JSON.stringify(boot.sections));
    if (!state.length) state.push({ id: '', name: { en: 'Menu', es: 'Menú' }, note: blank(), items: [] });
    for (const s of state) { s.name ||= blank(); s.note ||= blank(); for (const it of s.items ||= []) { it.name ||= blank(); it.desc ||= blank(); it.options ||= blank(); it.tags ||= []; } }
    dirty = false;
    document.body.classList.add('qe-on');
    toggle.hidden = true;
    bar = document.createElement('div');
    bar.className = 'qe-bar';
    bar.innerHTML = `<div class="qe-bar-in"><span class="qe-note">${T.note}</span><span class="status" id="qeStatus" role="status"></span>
      <button type="button" class="chip" id="qeCancel">${T.cancel}</button><button type="button" class="btn" id="qeSave">${T.save}</button></div>`;
    document.body.appendChild(bar);
    bar.querySelector('#qeCancel').addEventListener('click', stop);
    bar.querySelector('#qeSave').addEventListener('click', save);
    draw();
    body.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function stop() {
    if (dirty && !confirm(T.confirmLeave)) return;
    body.innerHTML = original;
    document.body.classList.remove('qe-on');
    bar?.remove(); toggle.hidden = false; state = null;
  }

  function draw() {
    body.innerHTML = state.map((s, si) => `<div class="qe-sec">
      <label class="qe-l">${T.section}<input class="qe-in qe-secname" data-k="${si}.name" value="${esc(s.name[lang])}"></label>
      <label class="qe-l">${T.secNote}<input class="qe-in" data-k="${si}.note" value="${esc(s.note[lang])}"></label>
      ${s.items.map((it, ii) => `<div class="qe-item${it.soldout ? ' is-so' : ''}">
        <div class="qe-row">
          <label class="qe-l grow">${T.item}<input class="qe-in" data-k="${si}.${ii}.name" value="${esc(it.name[lang])}"></label>
          <label class="qe-l qe-price">${T.price}<input class="qe-in" data-k="${si}.${ii}.price" value="${esc(priceOf(it))}" inputmode="decimal" placeholder="9.50"></label>
        </div>
        <label class="qe-l">${T.desc}<textarea class="qe-in" rows="1" data-k="${si}.${ii}.desc">${esc(it.desc[lang])}</textarea></label>
        <label class="qe-l">${T.options}<textarea class="qe-in" rows="1" data-k="${si}.${ii}.options">${esc(it.options[lang])}</textarea></label>
        <div class="tagrow">${Object.entries(T.tags).map(([k, label]) => `<label class="qe-tg${it.tags.includes(k) ? ' on' : ''}"><input type="checkbox" data-k="${si}.${ii}.tag.${k}"${it.tags.includes(k) ? ' checked' : ''}>${label}</label>`).join('')}</div>
        <div class="qe-tools">
          <label class="qe-so"><input type="checkbox" data-k="${si}.${ii}.soldout"${it.soldout ? ' checked' : ''}> ${T.soldout}</label>
          <span class="qe-btns">
            <button type="button" class="qe-ic" data-act="up" data-s="${si}" data-i="${ii}" title="${T.up}" aria-label="${T.up}"${ii === 0 ? ' disabled' : ''}>↑</button>
            <button type="button" class="qe-ic" data-act="down" data-s="${si}" data-i="${ii}" title="${T.down}" aria-label="${T.down}"${ii === s.items.length - 1 ? ' disabled' : ''}>↓</button>
            <button type="button" class="qe-ic qe-del" data-act="del" data-s="${si}" data-i="${ii}" title="${T.remove}" aria-label="${T.remove}">✕</button>
          </span>
        </div>
      </div>`).join('')}
      <button type="button" class="qe-add" data-act="add" data-s="${si}">${T.addItem}</button>
    </div>`).join('') + `<button type="button" class="qe-add qe-addsec" data-act="addsec">${T.addSec}</button>`;
  }

  body.addEventListener('input', e => {
    const k = e.target.dataset.k; if (!k || !state) return;
    dirty = true;
    const p = k.split('.'), s = state[+p[0]];
    if (p.length === 2) { s[p[1]][lang] = e.target.value; return; }   // section name or note
    const it = s.items[+p[1]], f = p[2];
    if (f === 'tag') { it.tags = it.tags.filter(x => x !== p[3]); if (e.target.checked) it.tags.push(p[3]); e.target.closest('.qe-tg')?.classList.toggle('on', e.target.checked); return; }
    if (f === 'soldout') { it.soldout = e.target.checked; e.target.closest('.qe-item').classList.toggle('is-so', it.soldout); return; }
    if (f === 'price') {
      const v = e.target.value.trim(), n = parseFloat(v.replace(/[$,\s]/g, ''));
      const plain = /^\$?\s*\d+(\.\d{1,2})?$/.test(v);
      it.price = v && isFinite(n) ? n : null;
      it.price_text = plain || !v ? '' : v;
      return;
    }
    it[f][lang] = e.target.value;
  });

  body.addEventListener('click', e => {
    const b = e.target.closest('button[data-act]'); if (!b || !state) return;
    const s = +b.dataset.s, i = +b.dataset.i, items = state[s]?.items;
    switch (b.dataset.act) {
      case 'del': items.splice(i, 1); break;
      case 'up': [items[i - 1], items[i]] = [items[i], items[i - 1]]; break;
      case 'down': [items[i + 1], items[i]] = [items[i], items[i + 1]]; break;
      case 'add': items.push({ id: '', name: blank(), desc: blank(), options: blank(), price: null, price_text: '', tags: [] }); break;
      case 'addsec': state.push({ id: '', name: { ...blank(), [lang]: T.newSec }, note: blank(), items: [{ id: '', name: blank(), desc: blank(), options: blank(), price: null, price_text: '', tags: [] }] }); break;
    }
    dirty = true;
    draw();
    if (b.dataset.act === 'add' || b.dataset.act === 'addsec') {
      const ins = body.querySelectorAll('.qe-item input.qe-in[data-k$=".name"]');
      ins[b.dataset.act === 'add' ? [...ins].findIndex(x => x.dataset.k === `${s}.${state[s].items.length - 1}.name`) : ins.length - 1]?.focus();
    }
  });

  async function save() {
    const status = bar.querySelector('#qeStatus'), btn = bar.querySelector('#qeSave');
    btn.disabled = true; status.classList.remove('err'); status.textContent = T.saving;
    try {
      const res = await fetch(`/api/owner/${boot.id}/menu`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang, sections: state }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || 'Save failed.');
      dirty = false;
      location.reload();
    } catch (err) { status.textContent = err.message; status.classList.add('err'); btn.disabled = false; }
  }

  toggle.addEventListener('click', start);
  if (new URLSearchParams(location.search).get('edit') === '1') start();
  addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
})();
