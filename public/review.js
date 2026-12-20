// Menu editor: used to check a new upload and by owners for the "full editor".
// Edit the menu JSON (names, prices, descriptions, options, tags, section notes, order), then publish.
// Changes are saved to the draft on their own a moment after you stop typing.
(() => {
  const boot = JSON.parse(document.getElementById('boot').textContent);
  const root = document.getElementById('review');
  const ES = document.documentElement.lang === 'es';
  const t = (en, es) => (ES ? es : en);
  const menu = boot.menu;
  const r = Object.assign({ name: '', city: '', state: '', address: '', zip: '', phone: '', website: '', cuisine: '', hours: { en: '', es: '' } }, boot.restaurant);
  const found = new Set(boot.found || []);
  const LABELS = { name: t('name', 'nombre'), address: t('address', 'dirección'), city: t('city', 'ciudad'), state: t('state', 'estado'), zip: 'ZIP', phone: t('phone', 'teléfono'), website: t('website', 'sitio web'), hours: t('hours', 'horario') };
  const TAGS = [['spicy', '🌶 ' + t('Spicy', 'Picante')], ['veg', t('Vegetarian', 'Vegetariano')], ['vegan', t('Vegan', 'Vegano')], ['gf', t('Gluten-free', 'Sin gluten')], ['new', t('New', 'Nuevo')], ['popular', '★ Popular']];
  if (typeof r.hours !== 'object' || !r.hours) r.hours = { en: r.hours || '', es: '' };
  const blank = () => ({ en: '', es: '' });
  const newItem = () => ({ id: '', name: blank(), desc: blank(), price: null, price_text: '', options: blank(), tags: [] });
  menu.sections ||= [];
  for (const s of menu.sections) {
    s.name ||= blank(); s.note ||= blank(); s.items ||= [];
    for (const it of s.items) { it.name ||= blank(); it.desc ||= blank(); it.options ||= blank(); it.tags ||= []; }
  }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // data-k is a path into state, e.g. "s.0.items.2.name.en" or "r.phone"
  const field = (label, k, v, attrs = '') => `<label><span>${label}</span><input data-k="${k}" value="${esc(v)}" ${attrs}></label>`;
  const area = (label, k, v, cls = 'wide') => `<label class="${cls}">${label}<textarea data-k="${k}" rows="1">${esc(v)}</textarea></label>`;
  // Restaurant fields get a "from photo" tag when the AI read them off the menu
  const rfield = (label, key, attrs = '') => {
    const k = key === 'hours.en' || key === 'hours.es' ? 'hours' : key;
    const v = key.startsWith('hours.') ? r.hours[key.slice(6)] : r[key];
    return field(`${label}${found.has(k) && v ? ` <em class="ai">${t('from photo', 'de la foto')}</em>` : ''}`, 'r.' + key, v, attrs);
  };

  function restaurantPanel() {
    const states = `<option value="">${t('Choose…', 'Elija…')}</option>` + Object.entries(boot.states).map(([k, v]) => `<option value="${k}"${r.state === k ? ' selected' : ''}>${esc(v)}</option>`).join('');
    const got = [...found].map(k => LABELS[k]), missing = Object.keys(LABELS).filter(k => !found.has(k)).map(k => LABELS[k]);
    const summary = `<p class="found">${got.length ? `${t('Read off the menu:', 'Leído del menú:')} <b>${esc(got.join(', '))}</b>.` : t('No restaurant details were printed on the menu.', 'El menú no traía datos del restaurante.')}${missing.length ? ` ${t('Not on the menu:', 'No estaba en el menú:')} ${esc(missing.join(', '))} — ${t('add them if you know them.', 'agréguelos si los sabe.')}` : ''}</p>`;
    if (r.claimed) return `<div class="panel"><h2>${t('Restaurant', 'Restaurante')}</h2><p><b>${esc(r.name)}</b> — ${esc(r.city)}, ${esc(String(r.state).toUpperCase())}</p><p class="muted">${t("The owner manages this restaurant's details. Your upload updates the menu only.", 'El dueño administra los datos de este restaurante. Su subida solo actualiza el menú.')}</p></div>`;
    const contact = `${rfield(t('Street address', 'Dirección'), 'address')}${rfield('ZIP', 'zip', 'inputmode="numeric" maxlength="10"')}
      ${rfield(t('Phone', 'Teléfono'), 'phone', 'inputmode="tel"')}${rfield(t('Website', 'Sitio web'), 'website', 'inputmode="url"')}
      ${field(t('Cuisine', 'Tipo de cocina'), 'r.cuisine', r.cuisine, `maxlength="40" placeholder="${t('Mexican', 'Mexicana')}"`)}
      ${rfield('Hours (English)', 'hours.en')}${rfield('Horario (Español)', 'hours.es')}`;
    return `<div class="panel"><h2>${t('Restaurant', 'Restaurante')}</h2>${summary}
      ${r.locked ? `<p><b>${esc(r.name)}</b> — ${esc(r.city)}, ${esc(String(r.state).toUpperCase())}</p>` : ''}
      <div class="fields">
        ${r.locked ? '' : `${rfield(t('Name *', 'Nombre *'), 'name', 'required maxlength="120"')}${rfield(t('City *', 'Ciudad *'), 'city', 'maxlength="80"')}
        <label><span>${t('State *', 'Estado *')}${found.has('state') && r.state ? ` <em class="ai">${t('from photo', 'de la foto')}</em>` : ''}</span><select data-k="r.state">${states}</select></label>`}
        ${contact}
      </div></div>`;
  }

  const mv = (act, s, i, dir) => `<button type="button" class="mv" data-act="${act}" data-s="${s}" ${i == null ? '' : `data-i="${i}"`} title="${dir < 0 ? t('Move up', 'Subir') : t('Move down', 'Bajar')}" aria-label="${dir < 0 ? t('Move up', 'Subir') : t('Move down', 'Bajar')}"${(dir < 0 ? (i == null ? s : i) === 0 : (i == null ? s === menu.sections.length - 1 : i === menu.sections[s].items.length - 1)) ? ' disabled' : ''}>${dir < 0 ? '↑' : '↓'}</button>`;

  function draw() {
    root.innerHTML = `<div class="rv"><div>
      ${boot.warnings.length ? `<div class="panel warn"><h2>${t("The AI wasn't sure about", 'La IA no estaba segura de')}</h2><ul>${boot.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      ${restaurantPanel()}
      ${menu.sections.map((s, si) => `<div class="panel sec-ed">
        <div class="sec-head">
          <div class="fields" style="flex:1">${field(t('Section', 'Sección') + ' (English)', `s.${si}.name.en`, s.name.en)}${field('Sección (Español)', `s.${si}.name.es`, s.name.es)}</div>
          <span class="mvs">${mv('secup', si, null, -1)}${mv('secdown', si, null, 1)}</span>
          <button class="x" data-act="delsec" data-s="${si}" title="${t('Delete section', 'Borrar sección')}" aria-label="${t('Delete section', 'Borrar sección')}">✕</button>
        </div>
        <div class="fields secnote">${field(t('Note under the section (optional)', 'Nota bajo la sección (opcional)'), `s.${si}.note.en`, s.note.en, `placeholder="${t('All plates come with rice and beans', 'Todos los platos incluyen arroz y frijoles')}"`)}${field('Nota (Español)', `s.${si}.note.es`, s.note.es)}</div>
        ${s.items.map((it, ii) => `<div class="it">
          ${field('Item (English)', `s.${si}.items.${ii}.name.en`, it.name.en)}
          ${field('Platillo (Español)', `s.${si}.items.${ii}.name.es`, it.name.es)}
          ${field(t('Price', 'Precio'), `s.${si}.items.${ii}.price_any`, it.price_text || (it.price ?? ''), 'inputmode="decimal" placeholder="9.50"')}
          <span class="mvs">${mv('up', si, ii, -1)}${mv('down', si, ii, 1)}<button class="x" data-act="delitem" data-s="${si}" data-i="${ii}" title="${t('Delete item', 'Borrar platillo')}" aria-label="${t('Delete item', 'Borrar platillo')}">✕</button></span>
          ${area('Description', `s.${si}.items.${ii}.desc.en`, it.desc.en)}
          ${area('Descripción', `s.${si}.items.${ii}.desc.es`, it.desc.es)}
          ${area(t('Options (e.g. choice of meat)', 'Opciones (p. ej. tipo de carne)'), `s.${si}.items.${ii}.options.en`, it.options.en)}
          ${area('Opciones', `s.${si}.items.${ii}.options.es`, it.options.es)}
          <div class="tagrow wide2" role="group" aria-label="${t('Labels', 'Etiquetas')}">${TAGS.map(([k, label]) => `<label class="tg${it.tags.includes(k) ? ' on' : ''}"><input type="checkbox" data-k="s.${si}.items.${ii}.tag.${k}"${it.tags.includes(k) ? ' checked' : ''}>${label}</label>`).join('')}</div>
        </div>`).join('')}
        <p><button class="ghost" data-act="additem" data-s="${si}">${t('+ Add item', '+ Agregar platillo')}</button></p>
      </div>`).join('')}
      <p><button class="ghost" data-act="addsec">${t('+ Add section', '+ Agregar sección')}</button></p>
      <div class="pubbar"><button class="btn" id="pub">${t('Publish menu', 'Publicar menú')}</button><span id="pmsg" class="status" role="status"></span><span id="saved" class="saved" role="status"></span></div>
    </div>
    <aside class="photos">${boot.source ? `<div class="panel"><h2>${t('Source', 'Fuente')}</h2><p>${t('Read from the restaurant’s website. Compare before publishing:', 'Leído del sitio web del restaurante. Compare antes de publicar:')}</p><p><a href="${esc(boot.source)}" target="_blank" rel="noopener">${esc(boot.source)}</a></p></div>` : ''}${boot.photos.map((p, i) => `<a href="${esc(p)}" target="_blank" rel="noopener"><img src="${esc(p)}" alt="${t('Menu photo', 'Foto del menú')} ${i + 1}"></a>`).join('')}</aside></div>`;
    showSaved();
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

  // ---------- autosave ----------
  // dirty = edits not yet on the server. The page warns before closing while there are any.
  let dirty = false, saving = false, timer = null, lastSaved = null, saveError = false;
  const fmtTime = d => d.toLocaleTimeString(ES ? 'es-US' : 'en-US', { hour: 'numeric', minute: '2-digit' });
  function showSaved() {
    const el = document.getElementById('saved'); if (!el) return;
    el.classList.toggle('err', saveError);
    el.textContent = saveError ? t('Not saved yet — will retry', 'Sin guardar — se reintentará')
      : saving ? t('Saving…', 'Guardando…')
      : dirty ? t('Unsaved changes', 'Cambios sin guardar')
      : lastSaved ? t('Draft saved ', 'Borrador guardado ') + fmtTime(lastSaved) : '';
  }
  function touch() { dirty = true; saveError = false; showSaved(); clearTimeout(timer); timer = setTimeout(save, 2500); }
  async function save() {
    clearTimeout(timer);
    if (saving) { timer = setTimeout(save, 800); return; }
    if (!dirty) return;
    saving = true; dirty = false; showSaved();
    try {
      const res = await fetch(`/api/review/${encodeURIComponent(boot.key)}/save`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ menu, restaurant: r }) });
      if (!res.ok) throw new Error('save');
      lastSaved = new Date(); saveError = false;
    } catch { dirty = true; saveError = true; timer = setTimeout(save, 8000); }
    finally { saving = false; showSaved(); }
  }
  addEventListener('beforeunload', e => { if (dirty || saving) { e.preventDefault(); e.returnValue = ''; } });
  addEventListener('pagehide', () => { if (dirty) navigator.sendBeacon?.(`/api/review/${encodeURIComponent(boot.key)}/save`, new Blob([JSON.stringify({ menu, restaurant: r })], { type: 'application/json' })); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && dirty) save(); });

  const toggleTag = (k, on) => {
    const m = /^s\.(\d+)\.items\.(\d+)\.tag\.(\w+)$/.exec(k); if (!m) return false;
    const it = menu.sections[+m[1]].items[+m[2]], tag = m[3];
    it.tags = (it.tags || []).filter(x => x !== tag);
    if (on) it.tags.push(tag);
    return true;
  };
  root.addEventListener('input', e => {
    const k = e.target.dataset.k; if (!k) return;
    if (e.target.type === 'checkbox') return;
    set(k, e.target.value); touch();
  });
  root.addEventListener('change', e => {
    const k = e.target.dataset.k; if (!k) return;
    if (e.target.type === 'checkbox') { if (toggleTag(k, e.target.checked)) { e.target.closest('.tg')?.classList.toggle('on', e.target.checked); touch(); } return; }
    set(k, e.target.value); touch();
  });
  const swap = (arr, a, b) => { [arr[a], arr[b]] = [arr[b], arr[a]]; };
  root.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const s = +b.dataset.s, i = +b.dataset.i;
    switch (b.dataset.act) {
      case 'delsec': if (confirmSafe(t('Delete this whole section?', '¿Borrar toda esta sección?'))) menu.sections.splice(s, 1); else return; break;
      case 'delitem': menu.sections[s].items.splice(i, 1); break;
      case 'additem': menu.sections[s].items.push(newItem()); break;
      case 'addsec': menu.sections.push({ id: '', name: blank(), note: blank(), items: [newItem()] }); break;
      case 'up': swap(menu.sections[s].items, i, i - 1); break;
      case 'down': swap(menu.sections[s].items, i, i + 1); break;
      case 'secup': swap(menu.sections, s, s - 1); break;
      case 'secdown': swap(menu.sections, s, s + 1); break;
      default: if (b.id === 'pub') return publish(b); return;
    }
    e.preventDefault();
    draw(); touch();
  });

  function confirmSafe(msg) { try { return window.confirm(msg); } catch { return true; } }

  // A restaurant with this name already exists in this city: is the upload for it, or for a different place?
  function askSamePlace(c, btn, msg) {
    msg.textContent = ''; btn.disabled = false;
    document.getElementById('sameAsk')?.remove();
    const box = document.createElement('div');
    box.id = 'sameAsk'; box.className = 'panel warn';
    box.innerHTML = `<h2>${t('Is this the same place?', '¿Es el mismo lugar?')}</h2>
      <p>${t(`<b>${esc(c.name)}</b> is already on ZipMenu${c.address ? ` at <b>${esc(c.address)}</b>` : ''}, ${esc(c.city)}, ${esc(c.state)}.`,
             `<b>${esc(c.name)}</b> ya está en ZipMenu${c.address ? `, en <b>${esc(c.address)}</b>` : ''}, ${esc(c.city)}, ${esc(c.state)}.`)} <a href="${esc(c.url)}" target="_blank" rel="noopener">${t('See it', 'Verlo')}</a></p>
      <div class="row-btns"><button class="btn" data-same="1">${t('Yes — update its menu', 'Sí: actualizar su menú')}</button><button class="ghost" data-same="0">${t("No — it's a different restaurant", 'No: es otro restaurante')}</button></div>`;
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
    if (!r.locked && (!String(r.name).trim() || !String(r.city).trim() || !r.state)) { msg.textContent = t('Add the restaurant name, city and state.', 'Agregue el nombre, la ciudad y el estado del restaurante.'); msg.classList.add('err'); return; }
    btn.disabled = true; msg.classList.remove('err'); msg.textContent = t('Publishing…', 'Publicando…');
    clearTimeout(timer);
    try {
      const res = await fetch(`/api/review/${encodeURIComponent(boot.key)}/publish`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menu, restaurant: r, ...(samePlace === undefined ? {} : { same_place: samePlace }) })
      });
      const out = await res.json().catch(() => ({}));
      if (out.needVerify) { location.href = '/add?next=' + encodeURIComponent(location.pathname); return; }
      if (res.status === 409 && out.conflict) { askSamePlace(out.conflict, btn, msg); return; }
      if (!res.ok) throw new Error(out.error || t('Publish failed.', 'No se pudo publicar.'));
      dirty = false; saving = false;           // published: nothing left to lose, so no leave-page warning
      location.href = out.url;
    } catch (err) { msg.textContent = err.message; msg.classList.add('err'); btn.disabled = false; }
  }

  draw();
})();
