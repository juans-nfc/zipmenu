// Review editor: edit the AI's menu JSON, then publish.
(() => {
  const boot = JSON.parse(document.getElementById('boot').textContent);
  const root = document.getElementById('review');
  const menu = boot.menu;
  const r = Object.assign({ name: '', city: '', state: '', address: '', zip: '', phone: '', website: '', cuisine: '', hours: { en: '', es: '' } }, boot.restaurant);
  const found = new Set(boot.found || []);
  const LABELS = { name: 'name', address: 'address', city: 'city', state: 'state', zip: 'ZIP', phone: 'phone', website: 'website', hours: 'hours' };
  if (typeof r.hours !== 'object' || !r.hours) r.hours = { en: r.hours || '', es: '' };
  const blank = () => ({ en: '', es: '' });
  const newItem = () => ({ id: '', name: blank(), desc: blank(), price: null, price_text: '', options: blank(), tags: [] });
  menu.sections ||= [];
  for (const s of menu.sections) { s.name ||= blank(); s.note ||= blank(); s.items ||= []; for (const it of s.items) { it.name ||= blank(); it.desc ||= blank(); it.options ||= blank(); } }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // data-k is a path into state, e.g. "s.0.items.2.name.en" or "r.phone"
  const field = (label, k, v, attrs = '') => `<label><span>${label}</span><input data-k="${k}" value="${esc(v)}" ${attrs}></label>`;
  // Restaurant fields get a "from photo" tag when the AI read them off the menu
  const rfield = (label, key, attrs = '') => {
    const k = key === 'hours.en' || key === 'hours.es' ? 'hours' : key;
    const v = key.startsWith('hours.') ? r.hours[key.slice(6)] : r[key];
    return field(`${label}${found.has(k) && v ? ' <em class="ai">from photo</em>' : ''}`, 'r.' + key, v, attrs);
  };

  function restaurantPanel() {
    const states = '<option value="">Choose…</option>' + Object.entries(boot.states).map(([k, v]) => `<option value="${k}"${r.state === k ? ' selected' : ''}>${esc(v)}</option>`).join('');
    const got = [...found].map(k => LABELS[k]), missing = Object.keys(LABELS).filter(k => !found.has(k)).map(k => LABELS[k]);
    const summary = `<p class="found">${got.length ? `Read off the menu: <b>${esc(got.join(', '))}</b>.` : 'No restaurant details were printed on the menu.'}${missing.length ? ` Not on the menu: ${esc(missing.join(', '))} — add them if you know them.` : ''}</p>`;
    if (r.claimed) return `<div class="panel"><h2>Restaurant</h2><p><b>${esc(r.name)}</b> — ${esc(r.city)}, ${esc(String(r.state).toUpperCase())}</p><p class="muted">The owner manages this restaurant's details. Your upload updates the menu only.</p></div>`;
    const contact = `${rfield('Street address', 'address')}${rfield('ZIP', 'zip', 'inputmode="numeric" maxlength="10"')}
      ${rfield('Phone', 'phone', 'inputmode="tel"')}${rfield('Website', 'website', 'inputmode="url"')}
      ${field('Cuisine', 'r.cuisine', r.cuisine, 'maxlength="40" placeholder="Mexican"')}
      ${rfield('Hours (English)', 'hours.en')}${rfield('Horario (Español)', 'hours.es')}`;
    return `<div class="panel"><h2>Restaurant</h2>${summary}
      ${r.locked ? `<p><b>${esc(r.name)}</b> — ${esc(r.city)}, ${esc(String(r.state).toUpperCase())}</p>` : ''}
      <div class="fields">
        ${r.locked ? '' : `${rfield('Name *', 'name', 'required maxlength="120"')}${rfield('City *', 'city', 'maxlength="80"')}
        <label><span>State *${found.has('state') && r.state ? ' <em class="ai">from photo</em>' : ''}</span><select data-k="r.state">${states}</select></label>`}
        ${contact}
      </div></div>`;
  }

  function draw() {
    root.innerHTML = `<div class="rv"><div>
      ${boot.warnings.length ? `<div class="panel warn"><h2>The AI wasn't sure about</h2><ul>${boot.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      ${restaurantPanel()}
      ${menu.sections.map((s, si) => `<div class="panel sec-ed">
        <div class="sec-head">
          <div class="fields" style="flex:1">${field('Section', `s.${si}.name.en`, s.name.en)}${field('Sección', `s.${si}.name.es`, s.name.es)}</div>
          <button class="x" data-act="delsec" data-s="${si}" title="Delete section" aria-label="Delete section">✕</button>
        </div>
        ${s.items.map((it, ii) => `<div class="it">
          ${field('Item', `s.${si}.items.${ii}.name.en`, it.name.en)}
          ${field('Platillo', `s.${si}.items.${ii}.name.es`, it.name.es)}
          ${field('Price', `s.${si}.items.${ii}.price_any`, it.price_text || (it.price ?? ''), 'inputmode="decimal" placeholder="9.50"')}
          <button class="x" data-act="delitem" data-s="${si}" data-i="${ii}" title="Delete item" aria-label="Delete item">✕</button>
          <label class="wide">Description<textarea data-k="s.${si}.items.${ii}.desc.en" rows="1">${esc(it.desc.en)}</textarea></label>
          <label class="wide">Descripción<textarea data-k="s.${si}.items.${ii}.desc.es" rows="1">${esc(it.desc.es)}</textarea></label>
        </div>`).join('')}
        <p><button class="ghost" data-act="additem" data-s="${si}">+ Add item</button></p>
      </div>`).join('')}
      <p><button class="ghost" data-act="addsec">+ Add section</button></p>
      <div class="pubbar"><button class="btn" id="pub">Publish menu</button><span id="pmsg" class="status" role="status"></span></div>
    </div>
    <aside class="photos">${boot.source ? `<div class="panel"><h2>Source</h2><p>Read from the restaurant’s website. Compare before publishing:</p><p><a href="${esc(boot.source)}" target="_blank" rel="noopener">${esc(boot.source)}</a></p></div>` : ''}${boot.photos.map((p, i) => `<a href="${esc(p)}" target="_blank" rel="noopener"><img src="${esc(p)}" alt="Menu photo ${i + 1}"></a>`).join('')}</aside></div>`;
  }

  function set(k, v) {
    const parts = k.split('.');
    if (parts[0] === 'r') {
      let o = r; for (const p of parts.slice(1, -1)) o = o[p]; o[parts.at(-1)] = v; return;
    }
    let o = menu.sections; const path = parts.slice(1);
    const last = path.pop();
    for (const p of path) o = o[p];
    if (last === 'price_any') {
      const n = parseFloat(String(v).replace(/[$,\s]/g, ''));
      const plain = /^\s*\$?\s*\d+(\.\d{1,2})?\s*$/.test(v);
      o.price = isFinite(n) ? n : null;
      o.price_text = plain || !v.trim() ? '' : v.trim();
      if (!v.trim()) o.price = null;
    } else o[last] = v;
  }

  root.addEventListener('input', e => { const k = e.target.dataset.k; if (k) set(k, e.target.value); });
  root.addEventListener('change', e => { const k = e.target.dataset.k; if (k) set(k, e.target.value); });
  root.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const s = +b.dataset.s, i = +b.dataset.i;
    switch (b.dataset.act) {
      case 'delsec': if (confirmSafe('Delete this whole section?')) menu.sections.splice(s, 1); break;
      case 'delitem': menu.sections[s].items.splice(i, 1); break;
      case 'additem': menu.sections[s].items.push(newItem()); break;
      case 'addsec': menu.sections.push({ id: '', name: blank(), note: blank(), items: [newItem()] }); break;
      default: if (b.id === 'pub') return publish(b); return;
    }
    e.preventDefault();
    draw();
  });

  function confirmSafe(msg) { try { return window.confirm(msg); } catch { return true; } }

  // A restaurant with this name already exists in this city: is the upload for it, or for a different place?
  function askSamePlace(c, btn, msg) {
    msg.textContent = ''; btn.disabled = false;
    document.getElementById('sameAsk')?.remove();
    const box = document.createElement('div');
    box.id = 'sameAsk'; box.className = 'panel warn';
    box.innerHTML = `<h2>Is this the same place?</h2>
      <p><b>${esc(c.name)}</b> is already on ZipMenu${c.address ? ` at <b>${esc(c.address)}</b>` : ''}, ${esc(c.city)}, ${esc(c.state)}. <a href="${esc(c.url)}" target="_blank" rel="noopener">See it</a></p>
      <div class="row-btns"><button class="btn" data-same="1">Yes — update its menu</button><button class="ghost" data-same="0">No — it's a different restaurant</button></div>`;
    btn.closest('.pubbar').before(box);
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    box.addEventListener('click', e => {
      const b = e.target.closest('button[data-same]'); if (!b) return;
      e.stopPropagation();
      box.remove();
      publish(btn, b.dataset.same === '1');
    });
  }

  async function publish(btn, samePlace) {
    const msg = document.getElementById('pmsg');
    if (!r.locked && (!String(r.name).trim() || !String(r.city).trim() || !r.state)) { msg.textContent = 'Add the restaurant name, city and state.'; msg.classList.add('err'); return; }
    btn.disabled = true; msg.classList.remove('err'); msg.textContent = 'Publishing…';
    try {
      const res = await fetch(`/api/review/${encodeURIComponent(boot.key)}/publish`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menu, restaurant: r, ...(samePlace === undefined ? {} : { same_place: samePlace }) })
      });
      const out = await res.json().catch(() => ({}));
      if (out.needVerify) { location.href = '/add?next=' + encodeURIComponent(location.pathname); return; }
      if (res.status === 409 && out.conflict) { askSamePlace(out.conflict, btn, msg); return; }
      if (!res.ok) throw new Error(out.error || 'Publish failed.');
      location.href = out.url;
    } catch (err) { msg.textContent = err.message; msg.classList.add('err'); btn.disabled = false; }
  }

  draw();
})();
