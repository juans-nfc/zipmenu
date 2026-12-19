// Server-side HTML for every ZipMenu page.
const { STATES, TEMPLATES, esc, money, tr, restaurantUrl } = require('./util');

const FONTS = 'https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Source+Sans+3:wght@400;600;700&family=Alfa+Slab+One&family=Caveat:wght@600;700&family=Manrope:wght@500;700;800&display=swap';
const SITE = process.env.PUBLIC_URL || 'https://zipmenu.com';
const jsonForScript = o => JSON.stringify(o).replace(/</g, '\\u003c');

function page({ title, desc = '', body, lang = 'en', head = '', canonical = '', scripts = [] }) {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${desc ? `<meta name="description" content="${esc(desc)}">` : ''}
${canonical ? `<link rel="canonical" href="${esc(SITE + canonical)}">` : ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}">
<link rel="stylesheet" href="/static/site.css">
${head}
</head>
<body>
<header class="nav"><a class="logo" href="/"><b>zip</b>menu</a>
<nav><a href="/">Find a menu</a><a class="btn" href="/add">Add a menu</a></nav></header>
${body}
<footer class="foot">ZipMenu is free for small, local restaurants. Menus are uploaded by diners and owners — prices may change.</footer>
${scripts.map(s => `<script src="${s}" defer></script>`).join('')}
</body>
</html>`;
}

// ---------- Directory ----------
function directory({ rows, filters, cities, cuisines, heading }) {
  const f = filters;
  const stateOpts = Object.entries(STATES).map(([k, v]) => `<option value="${k}"${f.state === k ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const cityOpts = cities.map(c => `<option value="${esc(c.city_slug)}"${f.city === c.city_slug ? ' selected' : ''}>${esc(c.city)}, ${esc(c.state.toUpperCase())}</option>`).join('');
  const cuisineOpts = cuisines.map(c => `<option value="${esc(c)}"${f.cuisine === c ? ' selected' : ''}>${esc(c[0].toUpperCase() + c.slice(1))}</option>`).join('');
  const cards = rows.map(r => `<a class="card" href="${restaurantUrl(r)}">
      <b>${esc(r.name)}</b>
      <span>${esc([r.cuisine, `${r.city}, ${r.state.toUpperCase()}`].filter(Boolean).join(' · '))}</span>
      <small>${r.claimed ? '✓ Owner verified · ' : ''}Updated ${new Date(r.published_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</small>
    </a>`).join('');
  return page({
    title: heading ? `${heading} menus — ZipMenu` : 'ZipMenu — menus from small local restaurants',
    desc: 'Find menus from small, local restaurants. Free for restaurants — snap a photo of a menu and it goes online in seconds.',
    canonical: '/',
    body: `<section class="hero">
  <h1>${heading ? esc(heading) + ' menus' : 'Menus from the places down the street'}</h1>
  <p>Small, local restaurants only. See a menu that's missing? Snap a photo and add it in under a minute.</p>
  <form class="search" method="get" action="/">
    <input name="q" type="search" placeholder="Taco, pho, pizza, restaurant name…" value="${esc(f.q)}" aria-label="Search">
    <select name="state" aria-label="State"><option value="">Any state</option>${stateOpts}</select>
    <select name="city" aria-label="City"><option value="">Any city</option>${cityOpts}</select>
    <select name="cuisine" aria-label="Cuisine"><option value="">Any cuisine</option>${cuisineOpts}</select>
    <button>Search</button>
  </form>
</section>
<section class="wrap">
  ${rows.length ? `<p class="muted">${rows.length}${rows.length === 60 ? '+' : ''} restaurant${rows.length === 1 ? '' : 's'}</p><div class="grid">${cards}</div>`
    : `<div class="empty"><p>No menus here yet.</p><a class="btn" href="/add">Be the first — add a menu</a></div>`}
</section>`
  });
}

// ---------- Add a menu ----------
function addPage({ restaurant }) {
  const stateOpts = '<option value="">Read from menu</option>' + Object.entries(STATES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  return page({
    title: 'Add a menu — ZipMenu',
    body: `<section class="wrap narrow">
  <h1>${restaurant ? `Update the menu for ${esc(restaurant.name)}` : 'Add a menu'}</h1>
  <p class="muted">Take a photo of each page of the menu. Our AI reads it, then you check it before it goes live.</p>
  <form id="addForm" class="stack-form">
    ${restaurant ? `<input type="hidden" name="restaurant_id" value="${restaurant.id}">` : ''}
    <label class="drop" id="drop">
      <input id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required>
      <span><b>Choose or take photos</b><br><small>Up to ${process.env.MAX_PHOTOS || 6} pages · JPG, PNG or WebP</small></span>
    </label>
    <div id="thumbs" class="thumbs"></div>
    ${restaurant ? '' : `
    <p class="muted">Name, address and phone are read off the menu. Fill these in only if the menu doesn't show them — you can fix anything on the next screen.</p>
    <label>Restaurant name <small>(optional)</small><input name="name" maxlength="120"></label>
    <div class="two">
      <label>City <small>(optional)</small><input name="city" maxlength="80" placeholder="Wenatchee"></label>
      <label>State <small>(optional)</small><select name="state">${stateOpts}</select></label>
    </div>
    <label class="check"><input type="checkbox" name="not_chain" required> This is a local restaurant, not a national chain</label>`}
    <button class="btn big" id="go">Read my menu</button>
    <p id="status" class="status" role="status"></p>
  </form>
</section>`,
    scripts: ['/static/add.js']
  });
}

// ---------- Review a draft ----------
function reviewPage({ draft, restaurant }) {
  const boot = {
    key: draft.draft_key,
    menu: draft.data,
    photos: draft.photos.map(p => '/uploads/' + p),
    // Existing restaurant: name/city/state are fixed; contact fields prefer what was just read off the photo
    restaurant: restaurant ? (() => {
      const ai = draft.data.restaurant || {}, pick = k => (ai[k] && String(ai[k]).trim()) || restaurant[k] || '';
      return { id: restaurant.id, name: restaurant.name, city: restaurant.city, state: restaurant.state, locked: true, claimed: restaurant.claimed,
        address: pick('address'), zip: pick('zip'), phone: pick('phone'), website: pick('website'), cuisine: pick('cuisine'),
        hours: (ai.hours?.en || ai.hours?.es) ? ai.hours : (restaurant.hours || { en: '', es: '' }), tagline: ai.tagline || restaurant.tagline };
    })() : draft.data.restaurant || {},
    found: draft.data.found || [],
    warnings: draft.data.warnings || [],
    states: STATES
  };
  return page({
    title: 'Check the menu — ZipMenu',
    body: `<section class="wrap">
  <h1>Check the menu</h1>
  <p class="muted">Fix anything the AI misread, then publish. Compare against your photos below.</p>
  <div id="review"><p>Loading editor…</p></div>
</section>
<script id="boot" type="application/json">${jsonForScript(boot)}</script>`,
    scripts: ['/static/review.js']
  });
}

// ---------- Public menu page ----------
function menuPage({ r, menu, lang, template, photosCount }) {
  const L = {
    en: { spicy: 'Spicy', veg: 'Vegetarian', vegan: 'Vegan', gf: 'Gluten-free', new: 'New', popular: 'Popular', switch: 'Español', verified: 'Menu verified by owner', diner: 'Menu added by a diner', updated: 'Updated', claim: 'Own this restaurant? Claim it', update: 'Upload a newer menu', prices: 'Prices may have changed — confirm with the restaurant.', visit: 'Visit', directions: 'Directions', phone: 'Phone', call: 'Call', hours: 'Hours', web: 'Website' },
    es: { visit: 'Visítenos', directions: 'Cómo llegar', phone: 'Teléfono', call: 'Llamar', hours: 'Horario', web: 'Sitio web', spicy: 'Picante', veg: 'Vegetariano', vegan: 'Vegano', gf: 'Sin gluten', new: 'Nuevo', popular: 'Popular', switch: 'English', verified: 'Menú verificado por el dueño', diner: 'Menú agregado por un cliente', updated: 'Actualizado', claim: '¿Es su restaurante? Reclámelo', update: 'Subir un menú más reciente', prices: 'Los precios pueden cambiar — confirme con el restaurante.' }
  }[lang];
  const url = restaurantUrl(r);
  const other = lang === 'es' ? 'en' : 'es';
  const updated = new Date(menu.published_at).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const orders = r.text_orders && r.sms_number;
  const tel = r.phone ? 'tel:' + r.phone.replace(/[^\d+]/g, '') : '';
  const street = r.address || '';
  const cityLine = `${r.city}, ${r.state.toUpperCase()}${r.zip ? ' ' + r.zip : ''}`;

  const sections = (menu.data.sections || []).map(s => `<section class="sec"><h3>${esc(tr(s.name, lang))}</h3>
    ${tr(s.note, lang) ? `<p class="snote">${esc(tr(s.note, lang))}</p>` : ''}
    <div class="list">${(s.items || []).map(it => {
      const price = it.price_text || money(it.price);
      const tags = (it.tags || []).map(t => `<span class="tg">${esc(L[t] || t)}</span>`).join('');
      const inner = `<span class="row"><span class="nm">${esc(tr(it.name, lang))}${tags ? `<span class="tags">${tags}</span>` : ''}</span><span class="dots"></span><span class="pr">${esc(price)}</span></span>
        ${tr(it.desc, lang) ? `<span class="ds">${esc(tr(it.desc, lang))}</span>` : ''}
        ${tr(it.options, lang) ? `<span class="opts">${esc(tr(it.options, lang))}</span>` : ''}`;
      return orders
        ? `<button class="item" data-i="${esc(it.id)}" data-n="${esc(tr(it.name, lang))}" data-p="${it.price ?? ''}">${inner}<span class="qty"></span></button>`
        : `<div class="item">${inner}</div>`;
    }).join('')}</div></section>`).join('');

  const ld = {
    '@context': 'https://schema.org', '@type': 'Restaurant', name: r.name, url: SITE + url,
    servesCuisine: r.cuisine || undefined, telephone: r.phone || undefined,
    address: { '@type': 'PostalAddress', streetAddress: r.address || undefined, addressLocality: r.city, addressRegion: r.state.toUpperCase(), postalCode: r.zip || undefined, addressCountry: 'US' },
    sameAs: r.website ? 'https://' + r.website : undefined,
    hasMenu: { '@type': 'Menu', inLanguage: lang, hasMenuSection: (menu.data.sections || []).map(s => ({
      '@type': 'MenuSection', name: tr(s.name, lang),
      hasMenuItem: (s.items || []).map(it => ({ '@type': 'MenuItem', name: tr(it.name, lang), description: tr(it.desc, lang) || undefined,
        offers: it.price != null ? { '@type': 'Offer', price: it.price, priceCurrency: 'USD' } : undefined }))
    })) }
  };

  return page({
    title: `${r.name} menu — ${r.city}, ${r.state.toUpperCase()} | ZipMenu`,
    desc: `${r.name} menu with prices${r.cuisine ? ` · ${r.cuisine}` : ''} · ${r.city}, ${r.state.toUpperCase()}.`,
    lang,
    canonical: url + (lang === 'es' ? '?lang=es' : ''),
    head: `<link rel="stylesheet" href="/static/templates.css">
<link rel="alternate" hreflang="en" href="${esc(SITE + url)}"><link rel="alternate" hreflang="es" href="${esc(SITE + url)}?lang=es">
<script type="application/ld+json">${jsonForScript(ld)}</script>`,
    body: `<main class="stage">
  <p class="crumbs"><a href="/?state=${r.state}">${esc(STATES[r.state] || r.state.toUpperCase())}</a> › <a href="/${r.state}/${r.city_slug}">${esc(r.city)}</a> › <a href="?lang=${other}${template !== r.template ? '&t=' + template : ''}" hreflang="${other}">${L.switch}</a></p>
  <article class="menu t-${esc(template)}" ${orders ? `data-sms="${esc(r.sms_number)}" data-phone="${esc(r.phone || r.sms_number)}" data-lang="${lang}"` : ''}>
    <header class="m-head"><h2>${esc(r.name)}</h2>
      ${tr(r.tagline, lang) ? `<p class="m-tag">${esc(tr(r.tagline, lang))}</p>` : ''}
      <div class="m-info">${r.address ? `<span>${esc(r.address)}</span>` : `<span>${esc(r.city)}, ${esc(r.state.toUpperCase())}</span>`}${r.phone ? `<a href="${tel}">${esc(r.phone)}</a>` : ''}</div>
    </header>
    <div class="m-body">${sections}</div>
    <section class="m-contact" aria-label="${L.visit}">
      <h3>${L.visit}</h3>
      <div class="mc-grid">
        <div><b>${esc(r.name)}</b><span>${esc(street)}</span><span>${esc(cityLine)}</span>
          <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([r.name, street, cityLine].filter(Boolean).join(', '))}" rel="noopener">${L.directions}</a></div>
        ${r.phone ? `<div><b>${L.phone}</b><span>${esc(r.phone)}</span><a href="${tel}">${L.call}</a></div>` : ''}
        ${tr(r.hours, lang) ? `<div><b>${L.hours}</b><span>${esc(tr(r.hours, lang))}</span></div>` : ''}
        ${r.website ? `<div><b>${L.web}</b><a href="https://${esc(r.website)}" rel="noopener nofollow">${esc(r.website)}</a></div>` : ''}
      </div>
    </section>
    <footer class="m-foot">${r.claimed ? '✓ ' + L.verified : L.diner} · ${L.updated} ${esc(updated)}<br>${L.prices}</footer>
  </article>
  <p class="after"><a href="/add?r=${r.id}">${L.update}</a>${r.claimed ? '' : ` · <a href="/claim/${r.id}">${L.claim}</a>`}</p>
</main>
${orders ? `<div class="cart" id="cart"><div class="cart-in"><div class="cart-sum" id="sum"></div><div class="cart-act"><button id="clear" type="button">✕</button><a id="text" href="#">Text order</a></div></div></div>` : ''}`,
    scripts: orders ? ['/static/order.js'] : []
  });
}

function message({ title, text, status = 200 }) {
  return { status, html: page({ title: `${title} — ZipMenu`, body: `<section class="wrap narrow"><h1>${esc(title)}</h1><p>${text}</p><p><a class="btn" href="/">Back to ZipMenu</a></p></section>` }) };
}

module.exports = { page, directory, addPage, reviewPage, menuPage, message, TEMPLATES };
