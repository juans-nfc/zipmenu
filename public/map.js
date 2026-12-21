// Directory map: Leaflet + CARTO/OpenStreetMap tiles, list ⇄ map toggle, "Search this area", "Near me".
(() => {
  const boot = JSON.parse(document.getElementById('points').textContent);
  const $ = id => document.getElementById(id);
  const ES = document.documentElement.lang === 'es';
  const t = (en, es) => (ES ? es : en);
  const split = $('split'), list = $('list'), areaBtn = $('area');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hue = s => [...String(s).toLowerCase()].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
  const fmt = d => new Date(d).toLocaleDateString(ES ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const PIN = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 45s15-14.5 15-26a15 15 0 0 0-30 0c0 11.5 15 26 15 26z" fill="#f2a900" stroke="#fff" stroke-width="2.5"/><g fill="#1c1917"><rect x="17.5" y="8" width="6" height="2.6" rx="1.1"/><rect x="24.5" y="11.4" width="6" height="2.6" rx="1.1"/><rect x="17.5" y="14.8" width="6" height="2.6" rx="1.1"/><rect x="24.5" y="18.2" width="6" height="2.6" rx="1.1"/></g><rect x="20.5" y="22.2" width="7" height="9" rx="2.4" fill="#1c1917"/><circle cx="24" cy="27.8" r="1.7" fill="#f2a900"/></svg>';

  let map, layer, meDot = null, markers = new Map(), quiet = true, userTouched = false;

  // ----- list / map toggle (phones) -----
  function setView(v) {
    split.dataset.view = v;
    $('v-list').setAttribute('aria-pressed', v === 'list');
    $('v-map').setAttribute('aria-pressed', v === 'map');
    // keep the bottom tabs in step with the list/map switch
    document.querySelector('.tabbar [data-tab=find]')?.toggleAttribute('aria-current', v === 'list');
    document.querySelector('.tabbar [data-tab=map]')?.toggleAttribute('aria-current', v === 'map');
    for (const a of document.querySelectorAll('.tabbar [aria-current]')) a.setAttribute('aria-current', 'page');
    if (v === 'map') { initMap(); setTimeout(() => map && map.invalidateSize(), 50); }
  }
  $('v-list').addEventListener('click', () => setView('list'));
  $('v-map').addEventListener('click', () => setView('map'));

  // ----- map -----
  function initMap() {
    if (map || !window.L) return;
    // On a phone one finger scrolls the page and two fingers move or zoom the map, so the map can't trap the page
    const touch = matchMedia('(pointer: coarse)').matches;
    map = L.map('map', { scrollWheelZoom: false, zoomControl: true, dragging: !touch, tap: false });
    if (touch) {
      const wrap = document.querySelector('.mapwrap'), hint = document.createElement('div');
      hint.className = 'maphint'; hint.textContent = t('Use two fingers to move the map', 'Use dos dedos para mover el mapa');
      wrap.appendChild(hint);
      let timer;
      $('map').addEventListener('touchstart', e => { if (e.touches.length === 1) { hint.classList.add('on'); clearTimeout(timer); timer = setTimeout(() => hint.classList.remove('on'), 1600); } else hint.classList.remove('on'); }, { passive: true });
    }
    map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
    // CARTO basemap (needs a free key). If CARTO refuses the tiles (bad key, website restriction, quota),
    // switch to the standard OpenStreetMap tiles so the map is never blank.
    const carto = L.tileLayer('https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png' + (boot.cartoKey ? '?key=' + encodeURIComponent(boot.cartoKey) : ''), {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
    });
    let errors = 0, loaded = 0, switched = false;
    carto.on('tileload', () => { loaded++; });
    carto.on('tileerror', e => {
      if (switched || loaded > 0 || ++errors < 3) return;
      switched = true;
      console.warn('ZipMenu: CARTO map tiles were refused; using OpenStreetMap tiles instead. Check CARTO_KEY and its website restriction.', e.tile && e.tile.src);
      map.removeLayer(carto);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(map);
    });
    carto.addTo(map);
    layer = L.layerGroup().addTo(map);
    draw(boot.rows, true);
    // Fonts/CSS can change the container size after Leaflet measured it: re-measure and re-center once settled
    const refit = () => { if (userTouched) { map.invalidateSize(); return; } quiet = true; map.invalidateSize(); draw(boot.rows, true); setTimeout(() => { quiet = false; }, 400); };
    addEventListener('load', refit); setTimeout(refit, 600);
    map.on('dragstart zoomstart', () => { if (!quiet) userTouched = true; });
    setTimeout(() => { quiet = false; }, 800);
    // Show "Search this area" when the viewer pans or zooms (not when we move the map ourselves)
    map.on('dragstart', () => { areaBtn.hidden = false; });
    map.on('zoomstart', () => { if (!quiet) areaBtn.hidden = false; });
    map.on('click', () => map.scrollWheelZoom.enable());
  }

  function draw(rows, fit) {
    if (!map) return;
    layer.clearLayers(); markers.clear();
    const icon = L.divIcon({ className: 'zm-pin', html: PIN, iconSize: [34, 34], iconAnchor: [17, 33], popupAnchor: [0, -30] });
    const pts = rows.filter(r => r.lat != null);
    for (const r of pts) {
      const m = L.marker([r.lat, r.lng], { icon, title: r.name, riseOnHover: true })
        .bindPopup(`<b>${esc(r.name)}</b>${r.rating ? ` <span class="rt">★ ${r.rating}</span>` : ''}<br><span>${esc([r.cuisine, r.city + ', ' + r.state.toUpperCase()].filter(Boolean).join(' · '))}</span><br><a href="${esc(r.url)}">${r.hasMenu ? t('View menu →', 'Ver menú →') : t('No menu yet · add it →', 'Sin menú aún · agréguelo →')}</a>`);
      m.on('click', () => hot(r.id, true));
      m.addTo(layer); markers.set(String(r.id), m);
    }
    if (fit) {
      if (pts.length === 1) map.setView([pts[0].lat, pts[0].lng], 14);
      else if (pts.length) map.fitBounds(L.latLngBounds(pts.map(r => [r.lat, r.lng])).pad(0.15), { maxZoom: 14 });
      else map.setView(Array.isArray(boot.view) && boot.view.length === 3 ? [boot.view[0], boot.view[1]] : [46.9, -120.6], Array.isArray(boot.view) && boot.view[2] || 6);
    }
    const note = $('mapnote'); if (note) note.hidden = pts.length > 0;
  }

  // Highlight a card when its pin is tapped, and a pin when its card is hovered
  function hot(id, scroll) {
    for (const c of list.querySelectorAll('.card.hot')) c.classList.remove('hot');
    const c = list.querySelector(`.card[data-id="${id}"]`);
    if (c) { c.classList.add('hot'); if (scroll && split.dataset.view !== 'map') c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
  }
  list.addEventListener('mouseover', e => {
    const c = e.target.closest('.card'); if (!c) return;
    for (const [id, m] of markers) m.getElement()?.classList.toggle('hot', id === c.dataset.id);
  });

  function cards(rows) {
    list.innerHTML = rows.length ? rows.map(r => `<a class="card" href="${esc(r.url)}" data-id="${r.id}">
      <span class="mono" style="--h:${hue(r.cuisine || r.name)}">${esc((r.name.match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase())}</span>
      <span class="card-txt"><b>${esc(r.name)}</b>
        <span>${esc([r.cuisine, r.city + ', ' + r.state.toUpperCase()].filter(Boolean).join(' · '))}</span>
        <small>${r.rating ? `<i class="rt">★ ${r.rating}</i> (${r.reviews}) · ` : ''}${r.claimed ? `<i class="ok">✓ ${t('Owner', 'Dueño')}</i> · ` : ''}${r.hasMenu ? t('Updated ', 'Actualizado ') + fmt(r.updated) : `<i class="need">${t('Menu needed', 'Falta el menú')}</i>`}</small></span></a>`).join('')
      : `<div class="empty"><p>${t('No menus in this area yet.', 'Todavía no hay menús en esta zona.')}</p><a class="btn" href="/add">${t('Add the first one', 'Agregue el primero')}</a></div>`;
    $('count').textContent = `${rows.length}${rows.length === 300 ? '+' : ''} ` + (ES ? `restaurante${rows.length === 1 ? '' : 's'} en esta zona` : `restaurant${rows.length === 1 ? '' : 's'} in this area`);
  }

  // A message right on the map (the note at the bottom can be below the fold on a tall map)
  let toastTimer;
  function toast(msg) {
    const wrap = document.querySelector('.mapwrap'); let el = wrap.querySelector('.maptoast');
    if (!el) { el = document.createElement('div'); el.className = 'maptoast'; el.setAttribute('role', 'status'); wrap.appendChild(el); }
    el.textContent = msg; el.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 4500);
  }

  async function searchArea(widen = 0) {
    userTouched = true;                // a real search replaces the initial pins; don't let the startup re-centering undo it
    map.invalidateSize();
    const b = map.getBounds();
    const p = new URLSearchParams({ bbox: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map(n => n.toFixed(5)).join(','), q: boot.filters.q || '', cuisine: boot.filters.cuisine || '' });
    areaBtn.disabled = true; areaBtn.textContent = t('Searching…', 'Buscando…');
    try {
      const res = await fetch('/api/map?' + p);
      const out = await res.json();
      if (out.tooWide) {            // a window this big would list everything: ask for a closer look instead
        toast(t('Zoom in closer, to a town or neighborhood, then press Search this area.', 'Acérquese más, a un pueblo o colonia, y vuelva a presionar Buscar en esta zona.'));
        return;
      }
      // Nothing close by: zoom out a little and look again (up to twice)
      // (not animated: an animated zoom changes the map's bounds only after it finishes, so the next search would repeat the same area)
      if (!out.rows.length && widen < 2) { quiet = true; map.setZoom(map.getZoom() - 2, { animate: false }); setTimeout(() => { quiet = false; }, 400); return searchArea(widen + 1); }
      draw(out.rows, false); cards(out.rows);
      if (!out.rows.length) toast(t('No restaurants in this area yet. Try moving the map or zooming out.', 'Todavía no hay restaurantes en esta zona. Mueva el mapa o aleje la vista.'));
      const note = $('mapnote');
      if (note && !out.rows.length) { note.textContent = t('No menus in this area yet.', 'Todavía no hay menús en esta zona.'); note.hidden = false; }
      areaBtn.hidden = true;
    } catch { areaBtn.textContent = t('Try again', 'Reintentar'); toast(t('Could not search just now. Check your connection and try again.', 'No se pudo buscar ahora. Revise su conexión e intente de nuevo.')); }
    finally { areaBtn.disabled = false; if (areaBtn.textContent === t('Searching…', 'Buscando…')) areaBtn.textContent = t('Search this area', 'Buscar en esta zona'); }
  }
  areaBtn.addEventListener('click', () => searchArea(2));   // a hand-picked area is searched as is, without zooming out

  // ----- near me -----
  $('near').addEventListener('click', () => {
    const btn = $('near');
    if (!navigator.geolocation) { btn.textContent = t('Location unavailable', 'Ubicación no disponible'); return; }
    btn.textContent = t('Locating…', 'Ubicando…');
    navigator.geolocation.getCurrentPosition(pos => {
      btn.textContent = t('Near me', 'Cerca de mí');
      if (matchMedia('(max-width: 899px)').matches) setView('map');
      initMap();
      userTouched = true;
      requestAnimationFrame(() => {
        map.invalidateSize();
        quiet = true;
        map.once('moveend', () => { setTimeout(() => { quiet = false; }, 300); searchArea(); });
        map.setView([pos.coords.latitude, pos.coords.longitude], 13, { animate: false });
        if (meDot) meDot.remove();
        meDot = L.circleMarker([pos.coords.latitude, pos.coords.longitude], { radius: 7, color: '#fff', weight: 3, fillColor: '#2f6fed', fillOpacity: 1 }).addTo(map);
      });
    }, () => { btn.textContent = t('Location blocked', 'Ubicación bloqueada'); setTimeout(() => btn.textContent = t('Near me', 'Cerca de mí'), 2500); }, { timeout: 10000, maximumAge: 60000 });
  });

  // The bottom "Map" tab opens the home page straight on the map
  if (new URLSearchParams(location.search).get('view') === 'map') setView('map');

  // Desktop shows list and map side by side, so start the map right away
  const wide = matchMedia('(min-width: 900px)');
  const start = () => { if (wide.matches) { initMap(); map && map.invalidateSize(); } };
  wide.addEventListener('change', start);
  start();
})();
