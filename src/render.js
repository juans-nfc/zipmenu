// Server-side HTML for every ZipMenu page.
const { STATES, TEMPLATES, esc, money, tr, restaurantUrl } = require('./util');
const { t, tt, tn, lang: curLang, here: hereUrl, locale } = require('./i18n');

const FONTS = 'https://fonts.googleapis.com/css2?family=DM+Serif+Display&family=Source+Sans+3:wght@400;600;700&family=Alfa+Slab+One&family=Caveat:wght@600;700&family=Manrope:wght@500;700;800&display=swap';
const SITE = process.env.PUBLIC_URL || 'https://zipmenu.com';
// Changes on every deploy/restart, so browsers fetch fresh CSS/JS after an update
const V = Date.now().toString(36);
const TURNSTILE_SITE_KEY = process.env.TURNSTILE_SITE_KEY || '';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@zipmenu.com';
const jsonForScript = o => JSON.stringify(o).replace(/</g, '\\u003c');

const PIN = `<svg class="pin" viewBox="0 0 48 48" aria-hidden="true"><path d="M24 45s15-14.5 15-26a15 15 0 0 0-30 0c0 11.5 15 26 15 26z" fill="#f2a900"/><g fill="#1c1917"><rect x="17.5" y="8" width="6" height="2.6" rx="1.1"/><rect x="24.5" y="11.4" width="6" height="2.6" rx="1.1"/><rect x="17.5" y="14.8" width="6" height="2.6" rx="1.1"/><rect x="24.5" y="18.2" width="6" height="2.6" rx="1.1"/></g><rect x="20.5" y="22.2" width="7" height="9" rx="2.4" fill="#1c1917"/><circle cx="24" cy="27.8" r="1.7" fill="#f2a900"/></svg>`;
// Bottom navigation for phones (shown by CSS under 720px wide)
const ICON = {
  find: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>',
  map: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/></svg>',
  add: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  owners: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10l1.5-5h13L20 10M4 10v9h16v-9M4 10c0 1.7 1.3 2.5 2.7 2.5S9.3 11.7 9.3 10c0 1.7 1.3 2.5 2.7 2.5s2.7-.8 2.7-2.5c0 1.7 1.3 2.5 2.7 2.5S20 11.7 20 10"/></svg>',
  account: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.5" r="3.7"/><path d="M4.5 20c.8-3.6 3.7-5.5 7.5-5.5s6.7 1.9 7.5 5.5"/></svg>'
};
function tabBar() {
  const cur = hereUrl(), path = cur.split('?')[0], mapView = /[?&]view=map\b/.test(cur);
  const active = path === '/' ? (mapView ? 'map' : 'find') : /^\/[a-z]{2}\/[a-z0-9-]+$/.test(path) ? 'find'
    : /^\/(add|review)(\/|$)/.test(path) ? 'add' : /^\/(owners|owner|claim)(\/|$)/.test(path) ? 'owners' : path === '/account' ? 'account' : '';
  const tab = (id, href, label, cls = '') => `<a class="tab${cls}" href="${href}"${active === id ? ' aria-current="page"' : ''} data-tab="${id}">${ICON[id]}<span>${label}</span></a>`;
  return `<nav class="tabbar" aria-label="${t('Main menu')}">${tab('find', '/', t('Find'))}${tab('map', '/?view=map', t('Map'))}${tab('add', '/add', t('Add'), ' tab-add')}${tab('owners', '/owners', t('Owners'))}${tab('account', '/account', t('Account'))}</nav>`;
}

const LOGO = `<a class="logo" href="/" aria-label="ZipMenu home">${PIN}<span><b>zip</b>menu</span></a>`;

function page({ title, desc = '', body, lang = curLang(), head = '', canonical = '', scripts = [], bodyClass = '', noindex = false, robots = '', ogType = 'website', ld = [] }) {
  const other = lang === 'es' ? 'en' : 'es';
  const sw = hereUrl() + (hereUrl().includes('?') ? '&' : '?') + 'lang=' + other;
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${desc ? `<meta name="description" content="${esc(desc)}">` : ''}
${canonical ? `<link rel="canonical" href="${esc(SITE + canonical)}">` : ''}
${noindex ? '<meta name="robots" content="noindex, nofollow">' : robots ? `<meta name="robots" content="${esc(robots)}">` : '<meta name="robots" content="index, follow, max-image-preview:large">'}<meta name="theme-color" content="#17110e">
<meta property="og:site_name" content="ZipMenu"><meta property="og:type" content="${ogType}"><meta property="og:title" content="${esc(title)}">
${canonical ? `<meta property="og:url" content="${esc(SITE + canonical)}">` : ''}<meta name="twitter:card" content="summary"><meta name="twitter:title" content="${esc(title)}">
${desc ? `<meta name="twitter:description" content="${esc(desc)}">` : ''}
${desc ? `<meta property="og:description" content="${esc(desc)}">` : ''}<meta property="og:image" content="${esc(SITE)}/static/icon-512.png">
<link rel="icon" href="/static/favicon.svg" type="image/svg+xml"><link rel="icon" href="/static/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/static/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}">
<link rel="stylesheet" href="/static/site.css?v=${V}">
${head}
${ld.map(o => `<script type="application/ld+json">${jsonForScript(o)}</script>`).join('\n')}
</head>
<body class="${bodyClass}">
<header class="nav"><div class="nav-in">${LOGO}
<nav><a href="/#results">${t('Find a menu')}</a><a class="langsw" href="${esc(sw)}" hreflang="${other}" lang="${other}" title="${other === 'es' ? 'Español' : 'English'}">${other === 'es' ? 'Español' : 'English'}</a><a class="btn" href="/add">${t('Add a menu')}</a></nav></div></header>
${body}
<footer class="foot"><div class="foot-in">
  <div>${LOGO}<p>${t('Free menus for small, local restaurants. Uploaded by diners and owners — prices may change.')}</p></div>
  <nav><a href="/">${t('Directory')}</a><a href="/add">${t('Add a menu')}</a><a href="/owners">${t('For restaurant owners')}</a>
    <a href="/terms">${t('Terms')}</a><a href="/privacy">${t('Privacy')}</a><a href="/content-policy">${t('Content policy')}</a><a href="/data-sources">${t('Data sources')}</a><a href="/account">${t('Your data')}</a></nav>
</div></footer>
${tabBar()}
${scripts.map(s => `<script src="${s}${s.includes('?') ? '' : '?v=' + V}" defer></script>`).join('')}
</body>
</html>`;
}

// ---------- Directory ----------
const fmtDate = d => new Date(d).toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });

function card(r) {
  return `<a class="card" href="${esc(r.url)}" data-id="${r.id}">
    <span class="mono" style="--h:${hue(r.cuisine || r.name)}">${esc((r.name.match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase())}</span>
    <span class="card-txt"><b>${esc(r.name)}</b>
      <span>${esc([r.cuisine, `${r.city}, ${r.state.toUpperCase()}`].filter(Boolean).join(' · '))}</span>
      <small>${r.rating ? `<i class="rt">★ ${r.rating}</i> (${r.reviews}) · ` : ''}${r.claimed ? `<i class="ok">✓ ${t('Owner')}</i> · ` : ''}${r.hasMenu ? `${t('Updated')} ${fmtDate(r.updated)}` : `<i class="need">${t('Menu needed')}</i>`}</small></span>
  </a>`;
}
const hue = s => [...String(s).toLowerCase()].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);

const cap = c => c ? c[0].toUpperCase() + c.slice(1) : c;
function browseBlock(title, links) {
  if (!links || !links.length) return '';
  return `<nav class="browse" aria-label="${esc(title)}"><h2>${esc(title)}</h2><div class="chips">${links.map(l => `<a class="chip" href="${esc(l.href)}">${esc(l.label)}${l.n ? ` <small>${l.n}</small>` : ''}</a>`).join('')}</div></nav>`;
}

function directory({ rows, total = rows.length, pageNo = 1, pages = 1, pageUrl = () => '#', filters, cities, cuisines, heading, popular = [], searched = true, kind = 'home', stateName = '', cuisineName = '', robots = '', browse = {}, canonical = '' }) {
  const f = filters;
  const stateOpts = Object.entries(STATES).map(([k, v]) => `<option value="${k}"${f.state === k ? ' selected' : ''}>${esc(v)}</option>`).join('');
  const cityOpts = cities.map(c => `<option value="${esc(c.state + '/' + c.city_slug)}"${f.city === c.city_slug && (!f.state || f.state === c.state) ? ' selected' : ''}>${esc(c.city)}, ${esc(c.state.toUpperCase())}</option>`).join('');
  const cuisineOpts = cuisines.map(c => `<option value="${esc(c)}"${f.cuisine === c ? ' selected' : ''}>${esc(c[0].toUpperCase() + c.slice(1))}</option>`).join('');
  const points = rows.filter(r => r.lat != null);
  const filtered = f.q || f.state || f.city || f.cuisine;
  const place = kind === 'state' ? stateName : heading;
  const cn = cap(cuisineName);
  const T = {
    home: [tt('ZipMenu — restaurant menus and prices from small local restaurants'),
           t('Find menus, prices and phone numbers for small, local restaurants near you, on a map. Free for restaurants — snap a photo of a menu and it goes online in seconds.')],
    state: [tt('Restaurant menus in {place} | ZipMenu', { place }), tt('Browse restaurant menus, prices and phone numbers for small, local restaurants in {place}. Find your next meal on the map.', { place })],
    city: [tt('Restaurant menus in {place} | ZipMenu', { place }), tt('Browse restaurant menus, prices and phone numbers for small, local restaurants in {place}. Find your next meal on the map.', { place })],
    cuisine: [tt('{cuisine} restaurants in {place}: menus and prices | ZipMenu', { cuisine: cn, place }), tt('See menus, prices and phone numbers for {cuisine} restaurants in {place}, from small, local places.', { cuisine: cn, place })]
  }[kind];
  const h1 = kind === 'cuisine' ? t('{cuisine} restaurants in {place}', { cuisine: cn, place })
    : kind === 'home' ? t('Menus from the places <em>down the street</em>') : t('Restaurant menus in {place}', { place });
  const lede = kind === 'home' ? t("Find a menu, see it on the map, order by text. See one that's missing? Snap a photo — it's online in under a minute.")
    : t('Menus, prices and phone numbers from small, local restaurants in {place}. Menus are added by diners and owners, so prices may change.', { place });
  const crumbs = [['ZipMenu', '/']];
  if (kind !== 'home') crumbs.push([stateName, `/${f.state}`]);
  if (kind === 'city' || kind === 'cuisine') crumbs.push([heading, `/${f.state}/${f.city}`]);
  if (kind === 'cuisine') crumbs.push([cn, canonical]);
  const ld = kind === 'home' ? [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'ZipMenu', url: SITE + '/', description: T[1] },
      { '@context': 'https://schema.org', '@type': 'Organization', name: 'ZipMenu', url: SITE + '/', logo: SITE + '/static/icon-512.png' }]
    : [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map(([name, href], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE + href })) },
       { '@context': 'https://schema.org', '@type': 'ItemList', name: h1.replace(/<[^>]+>/g, ''), itemListElement: rows.slice(0, 100).map((r, i) => ({ '@type': 'ListItem', position: i + 1, url: SITE + r.url, name: r.name })) }];
  const crumbHtml = kind === 'home' ? '' : `<nav class="crumbs hero-crumbs" aria-label="Breadcrumb">${crumbs.map(([n, h], i) => i === crumbs.length - 1 ? `<span>${esc(n)}</span>` : `<a href="${esc(h)}">${esc(n)}</a>`).join(' › ')}</nav>`;
  return page({
    title: T[0], desc: T[1], robots,
    canonical: canonical || '/', ld,
    bodyClass: 'home',
    head: `<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css" crossorigin>
<script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js" crossorigin defer></script>`,
    body: `<section class="hero"><div class="hero-in">
  ${crumbHtml}<p class="kicker">${PIN} ${kind !== 'home' ? t('Local menus') : t('Free · local · no chains')}</p>
  <h1>${h1}</h1>
  <p class="lede">${lede}</p>
  <form class="search" method="get" action="/#results">
    <input name="q" type="search" placeholder="${t('Tacos, pho, pizza, restaurant name…')}" value="${esc(f.q)}" aria-label="${t('Search')}">
    <select name="state" aria-label="${t('State')}"><option value="">${t('Any state')}</option>${stateOpts}</select>
    <select name="city" aria-label="${t('City')}"><option value="">${t('Any city')}</option>${cityOpts}</select>
    <select name="cuisine" aria-label="${t('Cuisine')}"><option value="">${t('Any cuisine')}</option>${cuisineOpts}</select>
    <button>${t('Search')}</button>
  </form>
</div></section>
<section class="results" id="results">
  <div class="bar">
    <p id="count" class="count">${!searched ? '' : rows.length ? `${total.toLocaleString('en-US')} ${t(total === 1 ? 'restaurant' : 'restaurants')}${filtered ? ' ' + t(total === 1 ? 'matches' : 'match') : ''}` : ''}</p>
    <div class="bar-act">
      <button type="button" class="chip" id="near">${t('Near me')}</button>
      <div class="seg" role="group" aria-label="${t('View')}"><button type="button" id="v-list" aria-pressed="true">${t('List')}</button><button type="button" id="v-map" aria-pressed="false">${t('Map')}</button></div>
    </div>
  </div>
  <div class="split" id="split" data-view="list">
    <div class="list" id="list">${!searched ? `<div class="start"><div class="recent" id="recent" hidden><p class="start-h">${t('Your recent places')} <button type="button" class="linklike" id="recentClear">${t('Clear')}</button></p><div class="recent-list" id="recentList"></div></div><h2>${t('Search to find menus')}</h2>
      <p>${t('Type a dish or restaurant name, pick a state, city or cuisine, or tap Near me. Menus appear once you search.')}</p>
      ${popular.length ? `<p class="start-h">${t('Popular searches')}</p><div class="chips">${popular.map(c => `<a class="chip" href="/?cuisine=${encodeURIComponent(c)}#results">${esc(c[0].toUpperCase() + c.slice(1))}</a>`).join('')}</div>` : ''}</div>`
      : rows.length ? rows.map(card).join('') + (pages > 1 ? `<nav class="pager" aria-label="${t('Pages')}">${pageNo > 1 ? `<a class="chip" rel="prev" href="${esc(pageUrl(pageNo - 1))}">← ${t('Previous')}</a>` : '<span></span>'}<span class="muted">${t('Page {n} of {m}', { n: pageNo, m: pages })}</span>${pageNo < pages ? `<a class="chip" rel="next" href="${esc(pageUrl(pageNo + 1))}">${t('Next')} →</a>` : '<span></span>'}</nav>` : '') :
      `<div class="empty"><p>${t('No menus match that search.')}</p><p class="muted">${t('Try fewer words or another city, or add the menu yourself.')}</p><a class="btn" href="/add">${t('Be the first — add a menu')}</a></div>`}</div>
    <div class="mapwrap"><div id="map" role="region" aria-label="${t('Map of restaurants')}"></div>
      <button type="button" id="area" class="area"${searched ? ' hidden' : ''}>${t('Search this area')}</button>
      <p class="mapnote" id="mapnote"${points.length ? ' hidden' : ''}>${searched ? t('Restaurants appear on the map once their address is located.') : t('Pan and zoom to your town, then press Search this area, or tap Near me.')}</p></div>
  </div>
</section>
${browse.blocks && browse.blocks.length ? `<section class="wrap browse-wrap">${browse.blocks.map(b => browseBlock(b.title, b.links)).join('')}</section>` : ''}
<script id="points" type="application/json">${jsonForScript({ rows: points, filters: f, cartoKey: process.env.CARTO_KEY || '', view: (process.env.MAP_HOME || '46.9,-120.6,6').split(',').map(Number) })}</script>`,
    scripts: ['/static/map.js', '/static/recent.js']
  });
}

// ---------- Add a menu ----------
function addPage({ restaurant, phone, next = '' }) {
  const stateOpts = `<option value="">${t('From menu')}</option>` + Object.entries(STATES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  const verify = `<form id="verifyForm" class="stack-form verify" data-next="${esc(next)}">
    <h2>${t('First, verify your mobile number')}</h2>
    <p class="muted">${t('To keep ZipMenu free of spam, everyone who adds a menu confirms a mobile number once. We never show it or share it.')}</p>
    <div id="vStep1">
      <label><span>${t('Mobile number')}</span><input id="vPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="(509) 555-0142" maxlength="20" required></label>
      ${TURNSTILE_SITE_KEY ? `<div id="vHuman" data-sitekey="${esc(TURNSTILE_SITE_KEY)}"></div>` : ''}
      <button class="btn big" id="vSend" type="submit">${t('Text me a code')}</button>
      <p class="fine">${t("We'll send one text with a 6-digit code. Message and data rates may apply. Reply STOP to opt out. By continuing you agree to the <a href=\"/terms\">Terms</a> and <a href=\"/privacy\">Privacy Policy</a>.")}</p>
    </div>
    <div id="vStep2" hidden>
      <p>${t('We texted a code to')} <b id="vMasked"></b>. <button type="button" class="link" id="vChange">${t('Change number')}</button></p>
      <label><span>${t('6-digit code')}</span><input id="vCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="8" placeholder="123456"></label>
      <button class="btn big" id="vCheck" type="button">${t('Verify')}</button>
      <p><button type="button" class="link" id="vResend">${t('Send a new code')}</button></p>
    </div>
    <p id="vStatus" class="status" role="status"></p>
  </form>`;
  const upload = `<p class="verified">✓ ${t('Verified')} ${esc(phone?.masked || '')} · <button type="button" class="link" id="vForget">${t('Use a different number')}</button></p>
  <form id="addForm" class="stack-form">
    ${restaurant ? `<input type="hidden" name="restaurant_id" value="${restaurant.id}">` : ''}
    <label class="drop" id="drop">
      <input id="photos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple data-max="${process.env.MAX_PHOTOS || 6}">
      <span><b id="dropMain">${t('Choose or take photos')}</b><br><small>${t('Up to {n} pages · JPG, PNG or WebP', { n: process.env.MAX_PHOTOS || 6 })}</small></span>
    </label>
    <div id="thumbs" class="thumbs"></div>
    ${restaurant ? '' : `
    <p class="muted">${t("Name, address and phone are read off the menu. Fill these in only if the menu doesn't show them — you can fix anything on the next screen.")}</p>
    <label><span>${t('Restaurant name')} <small>(${t('optional')})</small></span><input name="name" maxlength="120"></label>
    <div id="dupes" class="dupes" hidden aria-live="polite"></div>
    <div class="two">
      <label><span>${t('City')} <small>(${t('optional')})</small></span><input name="city" maxlength="80" placeholder="Wenatchee"></label>
      <label><span>${t('State')} <small>(${t('optional')})</small></span><select name="state">${stateOpts}</select></label>
    </div>
    <label class="check"><input type="checkbox" name="not_chain" required> ${t('This is a local restaurant, not a national chain')}</label>`}
    <button class="btn big" id="go">${t('Read my menu')}</button>
    <p id="status" class="status" role="status"></p>
  </form>`;
  return page({
    title: t('Add a menu') + ' — ZipMenu',
    noindex: !!next,
    body: `<section class="wrap narrow">
  ${next && !phone ? `<h1>${t('Verify your mobile number')}</h1><p class="muted">${t('Reviews, publishing and claiming a restaurant need a verified number. It takes a minute and you stay verified for 30 days.')}</p>${verify}` : `
  <h1>${restaurant ? t('Update the menu for {name}', { name: restaurant.name }) : t('Add a menu')}</h1>
  <p class="muted">${t('Take a photo of each page of the menu. Our AI reads it, then you check it before it goes live.')}</p>
  ${phone ? upload : verify}`}
</section>`,
    scripts: [...(TURNSTILE_SITE_KEY ? ['https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'] : []), '/static/add.js']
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
    source: draft.source_url || '',
    warnings: draft.data.warnings || [],
    states: STATES
  };
  return page({
    title: t('Check the menu') + ' — ZipMenu',
    noindex: true,
    body: `<section class="wrap">
  <h1>${t('Check the menu')}</h1>
  <p class="muted">${t('Fix anything the AI misread, then publish. Compare against your photos below.')}</p>
  <div id="review"><p>${t('Loading editor…')}</p></div>
</section>
<script id="boot" type="application/json">${jsonForScript(boot)}</script>`,
    scripts: ['/static/review.js']
  });
}

// ---------- Public menu page ----------
function menuPage({ r, menu, lang, template, qr = '', reviews = { rows: [], count: 0, avg: null }, me = null }) {
  const L = {
    en: { spicy: 'Spicy', veg: 'Vegetarian', vegan: 'Vegan', gf: 'Gluten-free', new: 'New', popular: 'Popular', switch: 'Español', verified: 'Menu verified by owner', diner: 'Menu added by a diner', updated: 'Updated', claim: 'Own this restaurant? Claim it', update: 'Upload a newer menu', prices: 'Prices may have changed — confirm with the restaurant.', share: 'Share', shareTitle: 'Share this menu', sections: 'Menu sections', findMenu: 'Search this menu', fullscreen: 'Full screen', exitFs: 'Exit full screen', scanPhone: 'Scan to open on your phone', scanNear: 'Show this to someone nearby — they scan it with their camera', copy: 'Copy link', copied: 'Link copied', dlqr: 'Download QR', poster: 'Print a QR poster', close: 'Close', soldout: 'Sold out', quickEdit: 'Quick edit', noMenu: 'No menu here yet', noMenuText: 'Be the first to add it — snap a photo of the menu and it’s online in a minute.', addMenu: 'Add this menu', reviewsTitle: 'Reviews', write: 'Write a review', edit: 'Edit your review', yourName: 'Name to show', yourReview: 'What did you order? How was it?', post: 'Post review', del: 'Delete my review', report: 'Report a problem', reportReview: 'Report', openData: 'This listing comes from open data and may be out of date.', closedQ: 'Has it closed?', closedBtn: 'Mark permanently closed', closedVerify: 'Verify your phone to report it closed', closedThanks: 'Thank you. We’ll review it.', closedHidden: 'Thank you. This listing has been removed.', unclaimed: 'Unclaimed listing — details come from diners and public sources.', removal: 'Own this place and want it changed or removed?', removalLink: 'Tell us', remove: 'Remove one', add: 'Add one', verifiedPhone: 'Verified phone', ownerReply: 'Reply from the owner', reply: 'Reply', saveReply: 'Save reply', noReviews: 'No reviews yet.', verifyToReview: 'Verify your phone to write a review', ownerBar: 'You manage this restaurant.', manage: 'Owner tools', ownerNoReview: 'Owners can reply to reviews below.', rateLabel: 'Your rating', visit: 'Visit', web_src: 'Menu from the restaurant’s website:', directions: 'Directions', phone: 'Phone', call: 'Call', hours: 'Hours', web: 'Website' },
    es: { soldout: 'Agotado', quickEdit: 'Edición rápida', noMenu: 'Todavía no hay menú', noMenuText: 'Sea el primero en agregarlo: tome una foto del menú y estará en línea en un minuto.', addMenu: 'Agregar este menú', reviewsTitle: 'Reseñas', write: 'Escribir una reseña', edit: 'Editar su reseña', yourName: 'Nombre a mostrar', yourReview: '¿Qué pidió? ¿Cómo estuvo?', post: 'Publicar reseña', del: 'Borrar mi reseña', report: 'Reportar un problema', reportReview: 'Reportar', openData: 'Este listado viene de datos abiertos y puede estar desactualizado.', closedQ: '¿Ya cerró?', closedBtn: 'Marcar como cerrado definitivamente', closedVerify: 'Verifique su teléfono para reportarlo cerrado', closedThanks: 'Gracias. Lo revisaremos.', closedHidden: 'Gracias. Este listado fue retirado.', unclaimed: 'Listado sin reclamar: los datos vienen de clientes y fuentes públicas.', removal: '¿Es su negocio y quiere cambiarlo o quitarlo?', removalLink: 'Avísenos', remove: 'Quitar uno', add: 'Agregar uno', verifiedPhone: 'Teléfono verificado', ownerReply: 'Respuesta del dueño', reply: 'Responder', saveReply: 'Guardar respuesta', noReviews: 'Todavía no hay reseñas.', verifyToReview: 'Verifique su teléfono para escribir una reseña', ownerBar: 'Usted administra este restaurante.', manage: 'Herramientas del dueño', ownerNoReview: 'Los dueños pueden responder a las reseñas abajo.', rateLabel: 'Su calificación', share: 'Compartir', shareTitle: 'Compartir este menú', sections: 'Secciones del menú', findMenu: 'Buscar en este menú', fullscreen: 'Pantalla completa', exitFs: 'Salir de pantalla completa', scanPhone: 'Escanee para abrirlo en su teléfono', scanNear: 'Muéstrelo a alguien cerca: lo escanea con su cámara', copy: 'Copiar enlace', copied: 'Enlace copiado', dlqr: 'Descargar QR', poster: 'Imprimir póster QR', close: 'Cerrar', visit: 'Visítenos', web_src: 'Menú del sitio web del restaurante:', directions: 'Cómo llegar', phone: 'Teléfono', call: 'Llamar', hours: 'Horario', web: 'Sitio web', spicy: 'Picante', veg: 'Vegetariano', vegan: 'Vegano', gf: 'Sin gluten', new: 'Nuevo', popular: 'Popular', switch: 'English', verified: 'Menú verificado por el dueño', diner: 'Menú agregado por un cliente', updated: 'Actualizado', claim: '¿Es su restaurante? Reclámelo', update: 'Subir un menú más reciente', prices: 'Los precios pueden cambiar — confirme con el restaurante.' }
  }[lang];
  const url = restaurantUrl(r);
  const other = lang === 'es' ? 'en' : 'es';
  const updated = menu && new Date(menu.published_at).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const orders = r.text_orders && r.sms_number;
  const tel = r.phone ? 'tel:' + r.phone.replace(/[^\d+]/g, '') : '';
  const street = r.address || '';
  const cityLine = `${r.city}, ${r.state.toUpperCase()}${r.zip ? ' ' + r.zip : ''}`;

  const sections = !menu ? '' : (menu.data.sections || []).map((s, si) => `<section class="sec" id="s-${si}"><h3>${esc(tr(s.name, lang))}</h3>
    ${tr(s.note, lang) ? `<p class="snote">${esc(tr(s.note, lang))}</p>` : ''}
    <div class="list">${(s.items || []).map(it => {
      const price = it.price_text || money(it.price);
      const tags = (it.tags || []).map(t => `<span class="tg">${esc(L[t] || t)}</span>`).join('');
      const inner = `<span class="row"><span class="nm">${esc(tr(it.name, lang))}${tags ? `<span class="tags">${tags}</span>` : ''}</span><span class="dots"></span><span class="pr">${esc(price)}</span></span>
        ${tr(it.desc, lang) ? `<span class="ds">${esc(tr(it.desc, lang))}</span>` : ''}
        ${tr(it.options, lang) ? `<span class="opts">${esc(tr(it.options, lang))}</span>` : ''}`;
      if (it.soldout) return `<div class="item soldout">${inner.replace('<span class="dots">', `<span class="tg so">${L.soldout}</span><span class="dots">`)}</div>`;
      return orders
        ? `<button class="item" data-i="${esc(it.id)}" data-n="${esc(tr(it.name, lang))}" data-p="${it.price ?? ''}">${inner}<span class="qty"></span></button>`
        : `<div class="item">${inner}</div>`;
    }).join('')}</div></section>`).join('');

  const secNames = (menu?.data.sections || []).map(s => tr(s.name, 'en')).filter(Boolean);
  const dishes = (menu?.data.sections || []).flatMap(s => (s.items || []).map(i => tr(i.name, 'en'))).filter(Boolean);
  const bits = [`${r.name} menu with prices in ${r.city}, ${r.state.toUpperCase()}`];
  if (r.cuisine) bits.push(r.cuisine);
  if (reviews.count) bits.push(`${reviews.avg}★ from ${reviews.count} review${reviews.count === 1 ? '' : 's'}`);
  let seoDesc = bits.join(' · ') + '.';
  const extra = dishes.slice(0, 5).join(', ') || secNames.slice(0, 4).join(', ');
  if (menu && extra) seoDesc += ` Includes ${extra}${dishes.length > 5 ? ' and more' : ''}.`;
  if (seoDesc.length > 158) seoDesc = seoDesc.slice(0, 155).replace(/[,\s]+\S*$/, '') + '…';
  if (!menu) seoDesc = `${r.name} in ${r.city}, ${r.state.toUpperCase()}${r.cuisine ? ` · ${r.cuisine}` : ''}. No menu online yet: add it in a minute with a photo.`;
  const crumbLd = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'ZipMenu', item: SITE + '/' },
    { '@type': 'ListItem', position: 2, name: STATES[r.state] || r.state.toUpperCase(), item: SITE + '/' + r.state },
    { '@type': 'ListItem', position: 3, name: r.city, item: SITE + '/' + r.state + '/' + r.city_slug },
    { '@type': 'ListItem', position: 4, name: r.name, item: SITE + url }] };
  // Long menus get a sticky row of section buttons to jump around
  const secList = (menu?.data.sections || []).map((s, i) => [i, tr(s.name, lang)]).filter(x => x[1]);
  // Long menus (many dishes or many sections) also get a search box inside the same sticky bar
  const nItems = (menu?.data.sections || []).reduce((n, s) => n + (s.items || []).length, 0);
  const searchable = !!menu && (nItems >= 12 || secList.length >= 4);
  const jump = searchable ? `<nav class="jump" id="jump" aria-label="${L.sections}">${secList.length >= 4 ? `<div class="jump-in">${secList.map(([i, n]) => `<a href="#s-${i}" data-s="s-${i}">${esc(n)}</a>`).join('')}</div>` : ''}
    <button type="button" class="jsb" id="jsb" aria-label="${L.findMenu}" title="${L.findMenu}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.5 15.5 21 21" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg></button>
    <form class="jsearch" id="jsearch" role="search" onsubmit="return false"><input type="search" id="jq" aria-label="${L.findMenu}" placeholder="${L.findMenu}…" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search"><span class="jcount" id="jcount" aria-live="polite"></span><button type="button" id="jprev" aria-label="Previous match">↑</button><button type="button" id="jnext" aria-label="Next match">↓</button><button type="button" id="jclose" aria-label="Close search">✕</button></form></nav>` : '';
  const ld = {
    '@context': 'https://schema.org', '@type': 'Restaurant', name: r.name, url: SITE + url,
    geo: r.lat != null && r.lng != null ? { '@type': 'GeoCoordinates', latitude: r.lat, longitude: r.lng } : undefined,
    servesCuisine: r.cuisine || undefined, telephone: r.phone || undefined,
    address: { '@type': 'PostalAddress', streetAddress: r.address || undefined, addressLocality: r.city, addressRegion: r.state.toUpperCase(), postalCode: r.zip || undefined, addressCountry: 'US' },
    sameAs: r.website ? 'https://' + r.website : undefined,
    aggregateRating: reviews.count ? { '@type': 'AggregateRating', ratingValue: reviews.avg, reviewCount: reviews.count, bestRating: 5, worstRating: 1 } : undefined,
    hasMenu: !menu ? undefined : { '@type': 'Menu', inLanguage: lang, hasMenuSection: (menu.data.sections || []).map(s => ({
      '@type': 'MenuSection', name: tr(s.name, lang),
      hasMenuItem: (s.items || []).map(it => ({ '@type': 'MenuItem', name: tr(it.name, lang), description: tr(it.desc, lang) || undefined,
        offers: it.price != null ? { '@type': 'Offer', price: it.price, priceCurrency: 'USD' } : undefined }))
    })) }
  };

  return page({
    title: menu ? `${r.name} Menu & Prices — ${r.city}, ${r.state.toUpperCase()} | ZipMenu` : `${r.name} — ${r.city}, ${r.state.toUpperCase()} | ZipMenu`,
    desc: seoDesc,
    robots: menu ? '' : 'noindex, follow',   // a listing with no menu yet is thin: keep it out of Google until it has one
    ogType: 'restaurant.restaurant',
    lang,
    canonical: url + (lang === 'es' ? '?lang=es' : ''),
    head: `<link rel="stylesheet" href="/static/templates.css?v=${V}">
<link rel="alternate" hreflang="en" href="${esc(SITE + url)}"><link rel="alternate" hreflang="es" href="${esc(SITE + url)}?lang=es"><link rel="alternate" hreflang="x-default" href="${esc(SITE + url)}">`,
    ld: [ld, crumbLd],
    body: `<main class="stage">
  <p class="crumbs"><a href="/?state=${r.state}">${esc(STATES[r.state] || r.state.toUpperCase())}</a> › <a href="/${r.state}/${r.city_slug}">${esc(r.city)}</a> › <a href="?lang=${other}${template !== r.template ? '&t=' + template : ''}" hreflang="${other}">${L.switch}</a>
    ${menu ? `<button type="button" class="qr-btn fs-btn" id="fsOpen" data-exit="${L.exitFs}" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>${L.fullscreen}</button>` : ''}
    <button type="button" class="qr-btn" id="qrOpen" aria-haspopup="dialog"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM18 18h3v3h-3zM18 14h3v2M14 18h2v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>${L.share}</button></p>
  ${me?.isAdmin ? `<div class="owner-bar admin-bar"><span>Admin</span><span class="ob-act"><a class="chip" href="/admin/edit/${r.id}">✏️ Edit listing</a></span></div>` : ''}
  ${me?.isOwner ? `<div class="owner-bar"><span>✓ ${L.ownerBar}</span><span class="ob-act"><button type="button" class="btn" id="qeToggle">✏️ ${L.quickEdit}</button><a class="chip" href="/owner/${r.id}">${L.manage}</a></span></div>
  <script id="qeData" type="application/json">${jsonForScript({ id: r.id, lang, sections: menu?.data.sections || [] })}</script>` : ''}
  <span id="recRec" hidden data-u="${esc(url)}" data-n="${esc(r.name)}" data-c="${esc([r.city, String(r.state).toUpperCase()].filter(Boolean).join(', '))}"></span>
  <article class="menu t-${esc(template)}" ${orders ? `data-sms="${esc(r.sms_number)}" data-phone="${esc(r.phone || r.sms_number)}" data-lang="${lang}"` : ''}>
    <header class="m-head"><h2>${esc(r.name)}</h2>
      ${tr(r.tagline, lang) ? `<p class="m-tag">${esc(tr(r.tagline, lang))}</p>` : ''}
      <div class="m-info">${r.address ? `<span>${esc(r.address)}</span>` : `<span>${esc(r.city)}, ${esc(r.state.toUpperCase())}</span>`}${r.phone ? `<a href="${tel}">${esc(r.phone)}</a>` : ''}</div>
    </header>
    ${jump}
    <div class="m-body">${menu ? sections : `<div class="no-menu"><h3>${L.noMenu}</h3><p>${L.noMenuText}</p><a class="btn" href="/add?r=${r.id}">${L.addMenu}</a></div>`}</div>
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
    ${!menu ? '' : `<footer class="m-foot">${menu.source === 'owner' && r.claimed ? '✓ ' + L.verified : menu.source === 'web' && menu.source_url ? `${L.web_src} <a href="${esc(menu.source_url)}" rel="nofollow noopener">${esc(hostOf(menu.source_url))}</a>` : L.diner} · ${L.updated} ${esc(updated)}<br>${L.prices} · <a href="/report?r=${r.id}" rel="nofollow">${L.report}</a></footer>`}
  </article>
  <p class="after">${menu && (!r.menu_locked || me?.isOwner) ? `<a href="/add?r=${r.id}">${L.update}</a>` : ''}${r.claimed ? '' : `${menu ? ' · ' : ''}<a href="/claim/${r.id}">${L.claim}</a>`}</p>
  ${r.claimed ? '' : `<p class="after fine-note" id="closedBox" data-rid="${r.id}" data-thanks="${esc(L.closedThanks)}" data-hidden="${esc(L.closedHidden)}">${r.data_source ? L.openData + ' ' : ''}${L.closedQ} ${me ? `<button type="button" class="linklike" id="closedBtn">${L.closedBtn}</button>` : `<a href="/add?next=${encodeURIComponent(url)}">${L.closedVerify}</a>`}<span id="closedMsg" role="status"></span></p>`}
  ${r.claimed ? '' : `<p class="after fine-note">${L.unclaimed} ${L.removal} <a href="/report?r=${r.id}&kind=removal" rel="nofollow">${L.removalLink}</a>.</p>`}
  ${reviewsBlock({ r, reviews, me, L, lang, url })}
  <aside class="share" aria-label="${L.shareTitle}" data-url="${esc(SITE + url)}" data-title="${esc(r.name)}" data-copied="${L.copied}">
    <h3>${L.shareTitle}</h3>
    <button type="button" class="qr-box" id="qrBig" aria-label="${L.shareTitle}">${qr}</button>
    <p class="qr-cap"><span class="wide-only">${L.scanPhone}</span><span class="narrow-only">${L.scanNear}</span></p>
    <div class="share-act">
      <button type="button" class="chip" id="shNative" hidden>${L.share}</button>
      <button type="button" class="chip" id="shCopy">${L.copy}</button>
      <a class="chip" href="${url}/qr.png" download>${L.dlqr}</a>
      <a class="chip" href="${url}/poster" target="_blank" rel="noopener">${L.poster}</a>
    </div>
  </aside>
</main>
<div class="qr-full" id="qrFull" role="dialog" aria-modal="true" aria-label="${L.shareTitle}" hidden>
  <div class="qr-full-in"><b>${esc(r.name)}</b><div class="qr-full-code">${qr}</div><p>${L.scanNear}</p>
  <button type="button" class="btn" id="qrClose">${L.close}</button></div>
</div>
${orders ? `<div class="cart" id="cart" data-remove="${L.remove}" data-add="${L.add}"><div class="cart-in"><div class="cart-lines" id="lines"></div><div class="cart-sum" id="sum"></div><div class="cart-act"><button id="clear" type="button">✕</button><a id="text" href="#">Text order</a></div></div></div>` : ''}`,
    scripts: ['/static/share.js', '/static/recent.js', '/static/reviews.js', ...(!r.claimed && me ? ['/static/closed.js'] : []), ...(jump ? ['/static/jump.js', '/static/msearch.js'] : []), ...(menu ? ['/static/fullscreen.js'] : []), ...(orders ? ['/static/order.js'] : []), ...(me?.isOwner ? ['/static/owner-edit.js'] : [])]
  });
}

const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'website'; } };
const stars = n => `<span class="stars" aria-label="${n} of 5 stars">${'★'.repeat(Math.round(n))}<span class="off">${'★'.repeat(5 - Math.round(n))}</span></span>`;

function reviewsBlock({ r, reviews, me, L, lang, url }) {
  const mine = me && reviews.rows.find(x => x.phone_id === me.id);
  const fmt = d => new Date(d).toLocaleDateString(lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const form = !me ? `<p><a class="chip" href="/add?next=${encodeURIComponent(url)}">${L.verifyToReview}</a></p>`
    : me.isOwner ? `<p class="muted">${L.ownerNoReview}</p>`
    : `<form class="rv-form" id="rvForm">
        <h3>${mine ? L.edit : L.write}</h3>
        <fieldset class="star-pick"><legend>${L.rateLabel}</legend><div class="star-row">
          ${[5, 4, 3, 2, 1].map(n => `<input type="radio" name="rating" id="st${n}" value="${n}"${mine?.rating === n ? ' checked' : ''}><label for="st${n}" title="${n}">★</label>`).join('')}
        </div></fieldset>
        <label><span>${L.yourName}</span><input name="name" maxlength="40" required value="${esc(mine?.display_name || '')}" placeholder="Maria G."></label>
        <label><span>${L.yourReview}</span><textarea name="body" maxlength="1500" rows="3">${esc(mine?.body || '')}</textarea></label>
        <div class="rv-act"><button class="btn">${L.post}</button>${mine ? `<button type="button" class="link" id="rvDelete">${L.del}</button>` : ''}<span class="status" id="rvStatus" role="status"></span></div>
      </form>`;
  const list = reviews.rows.map(x => `<article class="rv">
      <header>${stars(x.rating)} <b>${esc(x.display_name)}</b> <span class="ok">✓ ${L.verifiedPhone}</span> <time>${fmt(x.created_at)}</time> <a class="rv-report" href="/report?r=${r.id}&review=${x.id}" rel="nofollow">${L.reportReview}</a></header>
      ${x.body ? `<p>${esc(x.body)}</p>` : ''}
      ${x.owner_reply ? `<div class="rv-reply"><b>${L.ownerReply}</b><p>${esc(x.owner_reply)}</p></div>` : ''}
      ${me?.isOwner ? `<form class="rv-replyform" data-rid="${x.id}"><textarea maxlength="1000" rows="2" placeholder="${L.reply}…">${esc(x.owner_reply || '')}</textarea><button class="chip">${L.saveReply}</button></form>` : ''}
    </article>`).join('');
  return `<section class="reviews" id="reviews" data-rid="${r.id}">
    <h2>${L.reviewsTitle} ${reviews.count ? `<span class="rv-sum">${stars(reviews.avg)} ${reviews.avg} · ${reviews.count}</span>` : ''}</h2>
    ${form}
    ${list || `<p class="muted">${L.noReviews}</p>`}
  </section>`;
}

function posterPage({ r, svg, url }) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(r.name)} — QR menu poster</title>
<link rel="stylesheet" href="${FONTS}">
<style>
@page{size:letter;margin:0.5in}
*{box-sizing:border-box}body{margin:0;font-family:"Source Sans 3",sans-serif;color:#17110e;background:#eee}
.sheet{width:7.5in;min-height:10in;margin:20px auto;background:#fff;padding:.6in .5in;display:flex;flex-direction:column;align-items:center;text-align:center;box-shadow:0 4px 20px rgba(0,0,0,.15)}
h1{font:800 44px/1.05 Manrope,sans-serif;letter-spacing:-1px;margin:0 0 6px}
.sub{font-size:20px;margin:0 0 24px;color:#555}
.code{width:4.6in;height:4.6in;padding:.15in;border:6px solid #f2a900;border-radius:28px}.code svg{width:100%;height:100%;display:block}
.cta{font:800 34px Manrope,sans-serif;margin:24px 0 2px}.cta-es{font:700 24px Manrope,sans-serif;color:#8a5a00;margin:0 0 18px}
.url{font-size:15px;color:#555;word-break:break-all}
.brand{margin-top:auto;display:flex;align-items:center;gap:6px;font:800 22px Manrope,sans-serif;letter-spacing:-.6px}.brand b{color:#b87a00}.brand svg{width:26px;height:26px}
.bar{text-align:center;margin:16px}.bar button{font:700 16px sans-serif;padding:12px 24px;border:0;border-radius:99px;background:#f2a900;color:#1c1917;cursor:pointer}
@media print{body{background:#fff}.sheet{margin:0;box-shadow:none;width:auto;min-height:auto}.bar{display:none}}
</style></head><body>
<div class="bar"><button id="printBtn">Print this poster</button></div>
<div class="sheet">
  <h1>${esc(r.name)}</h1>
  <p class="sub">${esc([r.address, r.city].filter(Boolean).join(', '))}</p>
  <div class="code">${svg}</div>
  <p class="cta">Scan for our menu</p>
  <p class="cta-es">Escanea para ver el menú</p>
  <p class="url">${esc(url.replace(/^https?:\/\//, ''))}</p>
  <div class="brand">${PIN}<span><b>zip</b>menu</span></div>
</div><script src="/static/poster.js?v=${V}" defer></script></body></html>`;
}

// ---------- For restaurant owners ----------
function ownersPage({ q, rows }) {
  const perks = [
    [t('Your menu, online free'), t('Snap a photo of your menu. AI turns it into a clean web menu in English and Spanish. No cost, no contract.')],
    [t('Pick a look'), t('Choose a template that fits your place: Classic, Cantina, Chalkboard or Modern.')],
    [t('Orders by text'), t('Diners tap dishes and send the order to your phone as a text. No apps, no fees.')],
    [t('QR codes and posters'), t('Print a QR poster for tables and windows. It always opens your latest menu.')],
    [t('Lock your menu'), t('Only you can change it. Diners can still suggest updates by uploading photos while it’s unlocked.')],
    [t('Reply to reviews'), t('Reviewers verify their phone, so reviews come from real people. Thank them or answer questions.')]
  ];
  const results = q ? (rows.length ? rows.map(r => `<a class="card" href="/claim/${r.id}">
      <span class="mono" style="--h:${hue(r.cuisine || r.name)}">${esc((r.name.match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase())}</span>
      <span class="card-txt"><b>${esc(r.name)}</b><span>${esc([r.cuisine, `${r.city}, ${r.state.toUpperCase()}`].filter(Boolean).join(' · '))}</span>
      <small>${r.claimed ? `<i class="ok">${t('Already claimed')}</i>` : `<i class="need">${t('Claim this restaurant →')}</i>`}</small></span></a>`).join('')
    : `<div class="empty"><p>${t("We couldn't find “{q}”.", { q })}</p><a class="btn" href="/add">${t('Add your menu, then claim it')}</a></div>`) : '';
  return page({
    title: t('For restaurant owners') + ' — ZipMenu',
    desc: t('Claim your restaurant on ZipMenu: a free online menu in English and Spanish, text ordering, QR posters and verified reviews.'),
    canonical: '/owners',
    body: `<section class="hero"><div class="hero-in">
  <p class="kicker">${PIN} ${t('For restaurant owners')}</p>
  <h1>${t('Your menu online. <em>Free.</em>')}</h1>
  <p class="lede">${t("ZipMenu is free for small, local restaurants. Find your restaurant, prove it's yours with a quick phone call, and take over your page.")}</p>
  <form class="search owners-search" method="get" action="/owners#find">
    <input name="q" type="search" placeholder="${t("Your restaurant's name")}" value="${esc(q)}" aria-label="${t('Restaurant name')}" required>
    <button>${t('Find my restaurant')}</button>
  </form>
</div></section>
<section class="wrap" id="find">
  ${q ? `<h2 class="sec-title">${t('Results')}</h2><div class="grid">${results}</div>` : ''}
  <h2 class="sec-title">${t('What you get')}</h2>
  <div class="perks">${perks.map(([t, d]) => `<div class="perk"><b>${t}</b><p>${d}</p></div>`).join('')}</div>
  <h2 class="sec-title">${t('How claiming works')}</h2>
  <ol class="steps">
    <li>${t('<b>Find your restaurant</b> above. Not listed? <a href="/add">Add your menu</a> first; it takes a minute.')}</li>
    <li>${t('<b>Verify your mobile number</b> with a text code, so we know who you are.')}</li>
    <li>${t("<b>We call your restaurant's listed phone</b> (or text it, if it's a mobile) with a 6-digit code. Enter it and the page is yours. If you added the restaurant yourself, or we have no phone on file, you send a short request instead and we confirm it by hand, usually within a day.")}</li>
  </ol>
  <p class="muted">${t("Phone number on the listing wrong, or can't take a call at the restaurant? Use the claim request on the restaurant's claim page, or email <b>{!mail}</b>.", { mail: esc(ADMIN_EMAIL) })}</p>
</section>`
  });
}

// ---------- Claim ----------
// mode: instant (code to the listing's phone) | request (an admin approves) | pending | claimed
function claimPage({ r, mode, maskedPhone, admin }) {
  const intro = `<p class="muted">${t('Owners can edit the menu, pick a look, turn on text orders, reply to reviews and lock the menu so only they can change it. Free.')}</p>`;
  const requestForm = (lead) => `<form class="stack-form" id="claimRequest" data-id="${r.id}">
    <h2>${t('Send a claim request')}</h2>
    <p>${lead}</p>
    <label><span>${t('Your role and how we can confirm it')}</span><textarea id="crNote" name="note" rows="4" maxlength="600" required placeholder="${t("I'm the owner. Call the restaurant weekdays after 2pm and ask for Maria, or see our Facebook page.")}"></textarea></label>
    <button class="btn big">${t('Send request')}</button>
    <p id="crStatus" class="status" role="status"></p>
    <p class="fine">${t('We check each request by hand, usually within a day, and may call the restaurant. Questions: {a}.', { a: admin })}</p>
  </form>`;
  const bodies = {
    claimed: `<div class="panel warn"><p>${t('This restaurant has already been claimed by its owner.')}</p><p>${t("If that's wrong, email <b>{a}</b> and we'll look into it.", { a: admin })}</p></div>`,
    pending: `<div class="panel"><h2>${t('Request received')}</h2><p>${t("Your claim request for <b>{name}</b> is waiting for a quick manual check, usually within a day. This page will take you to your owner tools once it's approved.", { name: r.name })}</p><p class="fine">${t('Questions: {a}.', { a: admin })}</p></div>`,
    request: requestForm(t("We can't verify <b>{name}</b> automatically, because we have no independently sourced phone number for it. Tell us who you are and we'll confirm it ourselves.", { name: r.name })),
    instant: `<form class="stack-form" id="claimForm" data-id="${r.id}">
    <h2>${t("Prove it's yours")}</h2>
    <p>${t("We'll send a 6-digit code to the restaurant's public phone number <b>{phone}</b>, the one listed for {name}. Have someone at the restaurant read it to you.", { phone: maskedPhone, name: r.name })}</p>
    <div id="cStep1" class="claim-choice">
      <button class="btn big" type="button" data-ch="call">📞 ${t('Call the restaurant with a code')}</button>
      <button class="ghost" type="button" data-ch="sms">${t('Text the code instead (mobile numbers only)')}</button>
    </div>
    <div id="cStep2" hidden>
      <label><span>${t('Code')}</span><input id="cCode" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="123456"></label>
      <button class="btn big" type="button" id="cCheck">${t('Verify and claim')}</button>
      <p><button type="button" class="link" id="cAgain">${t('Send another code')}</button></p>
    </div>
    <p id="cStatus" class="status" role="status"></p>
  </form>
  <details class="alt-claim"><summary>${t('That number is wrong, or nobody can answer it')}</summary>
  ${requestForm(t('Tell us who you are and how to confirm it, and we will check by hand.'))}</details>`
  };
  return page({
    title: `${tt('Claim {name}', { name: r.name })} — ZipMenu`,
    noindex: true,
    body: `<section class="wrap narrow">
  <h1>${t('Claim {name}', { name: r.name })}</h1>
  ${intro}
  ${bodies[mode] || bodies.request}
</section>`,
    scripts: ['/static/owner.js']
  });
}

// ---------- Owner dashboard ----------
function ownerPage({ r, stats }) {
  const h = r.hours || {}, tg = r.tagline || {};
  const f = (label, name, v, attrs = '') => `<label><span>${label}</span><input name="${name}" value="${esc(v || '')}" ${attrs}></label>`;
  return page({
    title: `${t('Owner tools')} — ${r.name}`,
    noindex: true,
    body: `<section class="wrap narrow owner" data-id="${r.id}">
  <p class="muted"><a href="${restaurantUrl(r)}">← ${esc(r.name)}</a></p>
  <h1>${t('Owner tools')}</h1>
  <div class="stats">
    <div><b>${stats.avg || '–'}</b><span>★ ${t('rating')}</span></div><div><b>${stats.n}</b><span>${t('reviews')}</span></div>
    <div><b>${stats.unanswered}</b><span>${t('to reply')}</span></div>
  </div>

  <div class="panel"><h2>${t('Menu')}</h2>
    <p class="muted">${t('<b>Quick edit</b> changes prices, names, descriptions and sold-out dishes right on your menu page. Use the full editor for bigger changes, or upload new photos to start fresh.')}</p>
    <div class="row-btns"><a class="btn" href="${restaurantUrl(r)}?edit=1">✏️ ${t('Quick edit')}</a><button class="ghost" id="editMenu">${t('Full editor')}</button><a class="ghost" href="/add?r=${r.id}">${t('Upload new photos')}</a><a class="ghost" href="${restaurantUrl(r)}/poster" target="_blank">${t('Print QR poster')}</a></div>
  </div>

  <form class="panel" id="settings"><h2>${t('Look &amp; ordering')}</h2>
    <fieldset class="tpl-pick"><legend>${t('Menu template')}</legend>
      ${TEMPLATES.map(tp => `<label class="tpl"><input type="radio" name="template" value="${tp.id}"${r.template === tp.id ? ' checked' : ''}><span><b>${t(tp.name)}</b><small>${t(tp.sub)}</small><a href="${restaurantUrl(r)}?t=${tp.id}" target="_blank">${t('Preview')}</a></span></label>`).join('')}
    </fieldset>
    <label class="check"><input type="checkbox" name="text_orders"${r.text_orders ? ' checked' : ''}> ${t('Let diners text their order to the restaurant')}</label>
    <label><span>${t('Mobile number that receives text orders')}</span><input name="sms_number" type="tel" value="${esc(r.sms_number ? r.sms_number.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : '')}" placeholder="(509) 555-0142"></label>
    <label class="check"><input type="checkbox" name="menu_locked"${r.menu_locked ? ' checked' : ''}> ${t("Lock the menu: only I can change it (diners can't upload new versions)")}</label>
    <div class="rv-act"><button class="btn">${t('Save')}</button><span class="status" id="setStatus" role="status"></span></div>
  </form>

  <form class="panel" id="details"><h2>${t('Restaurant details')}</h2>
    <div class="fields">
      ${f(t('Street address'), 'address', r.address)}${f('ZIP', 'zip', r.zip, 'inputmode="numeric" maxlength="10"')}
      ${f(t('Phone'), 'phone', r.phone, 'type="tel"')}${f(t('Website'), 'website', r.website)}
      ${f(t('Cuisine'), 'cuisine', r.cuisine)}
      ${f('Hours (English)', 'hours_en', h.en)}${f('Horario (Español)', 'hours_es', h.es)}
      ${f('Tagline (English)', 'tagline_en', tg.en)}${f('Lema (Español)', 'tagline_es', tg.es)}
    </div>
    <div class="rv-act"><button class="btn">${t('Save details')}</button><span class="status" id="detStatus" role="status"></span></div>
  </form>

  <div class="panel"><h2>${t('Reviews')}</h2><p class="muted">${t('Reply to reviews right on your <a href="{!u}#reviews">restaurant page</a>.', { u: restaurantUrl(r) })}</p></div>
  <p class="fine"><button class="link" id="release" type="button">${t('Give up ownership of this listing')}</button></p>
</section>`,
    scripts: ['/static/owner.js']
  });
}

// ---------- Report a problem / removal request ----------
function reportPage({ r, review, kind }) {
  const kinds = [['menu', t('The menu is wrong or out of date')], ['listing', t('The restaurant details are wrong, or it has closed')], ['removal', t('I represent this restaurant and want it changed or removed')]];
  return page({
    title: `${t('Report a problem')} — ${r.name}`,
    noindex: true,
    body: `<section class="wrap narrow">
  <p class="muted"><a href="${restaurantUrl(r)}">← ${esc(r.name)}</a></p>
  <h1>${t('Report a problem')}</h1>
  <form class="stack-form" id="reportForm" data-rid="${r.id}" ${review ? `data-review="${review.id}"` : ''}>
    ${review ? `<input type="hidden" name="kind" value="review"><div class="panel"><b>${t('Review by {n}', { n: review.display_name })}</b><p>${esc(review.body || t('(no text)'))}</p></div>`
      : `<fieldset class="tpl-pick"><legend>${t('What is this about?')}</legend>${kinds.map(([k, t]) => `<label class="check"><input type="radio" name="kind" value="${k}"${kind === k ? ' checked' : ''}> ${t}</label>`).join('')}</fieldset>`}
    <label><span>${t("What's wrong?")}</span><textarea name="body" rows="4" maxlength="2000" required></textarea></label>
    <label><span>${t('Phone or email')} <small>(${t('needed for removal requests, so we can confirm with the restaurant')})</small></span><input name="contact" maxlength="200"></label>
    <button class="btn big">${t('Send report')}</button>
    <p id="rpStatus" class="status" role="status"></p>
    <p class="fine">${t('Reports are read by a person. See the <a href="/content-policy">content policy</a> for what we remove.')}</p>
  </form>
</section>`,
    scripts: ['/static/report.js']
  });
}

// ---------- Your data ----------
function accountPage({ phone, counts, owned }) {
  return page({
    title: t('Your data') + ' — ZipMenu',
    noindex: true,
    body: `<section class="wrap narrow">
  <h1>${t('Your data')}</h1>
  <div class="panel"><p>${t('You are verified as <b>{p}</b>.', { p: phone.masked })}</p>
    <p class="muted">${t('Tied to this number:')} ${tn(+counts.reviews, 'review', 'reviews')}, ${tn(+counts.uploads, 'menu upload', 'menu uploads')}${owned.length ? `, ${t('and ownership of')} ${owned.map(o => esc(o.name)).join(', ')}` : ''}.</p>
    ${phone.isAdmin ? `<p><a class="btn" href="/admin">${t('Admin screen')}</a></p>` : ''}
    <p><button class="chip" id="acSignOut" type="button">${t('Sign out on this device')}</button></p></div>
  <div class="panel warn"><h2>${t('Delete my data')}</h2>
    <p>${t("This removes your phone number, your reviews and any claim requests, and gives up ownership of restaurants you manage. Menus you uploaded stay online, since they describe the restaurant, but are no longer linked to you. This can't be undone.")}</p>
    <p><button class="btn" id="acDelete" type="button">${t('Delete my number and reviews')}</button> <span id="acStatus" class="status" role="status"></span></p></div>
</section>`,
    scripts: ['/static/account.js']
  });
}

// ---------- Admin ----------
// Admin: fix a listing's details (admin pages are English only)
function adminEditPage({ r }) {
  const f = (label, name, v, attrs = '') => `<label><span>${label}</span><input name="${name}" value="${esc(v || '')}" ${attrs}></label>`;
  return page({
    title: `Edit listing — ${r.name}`, noindex: true,
    body: `<section class="wrap narrow">
  <p class="muted"><a href="${restaurantUrl(r)}">← ${esc(r.name)}</a> · <a href="/admin">Admin</a></p>
  <h1>Edit listing</h1>
  <form id="aeForm" class="stack-form" data-id="${r.id}">
    ${f('Name', 'name', r.name, 'maxlength="120" required')}
    ${f('Address', 'address', r.address, 'maxlength="200"')}
    <div class="two">${f('ZIP', 'zip', r.zip, 'maxlength="10"')}${f('Phone', 'phone', r.phone, 'maxlength="40"')}</div>
    ${f('Website', 'website', r.website, 'maxlength="200"')}
    ${f('Cuisine', 'cuisine', r.cuisine, 'maxlength="40"')}
    <label class="check"><input type="checkbox" name="fix_url"> Also change the web address to match the name (<code>${esc(restaurantUrl(r))}</code> stops working)</label>
    <p class="muted">${esc(r.city)}, ${esc(String(r.state).toUpperCase())} · ${esc(r.data_source || 'diner')}${r.claimed ? ' · claimed by an owner' : ''}</p>
    <button class="btn big" id="aeGo">Save</button>
    <p id="aeStatus" class="status" role="status"></p>
  </form>
</section>`,
    scripts: ['/static/admin-edit.js']
  });
}

function adminPage({ claims, reports, uploads, changes, spend, hidden, budgets }) {
  const when = d => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const link = x => x.rid ? `<a href="/${x.state}/${x.city_slug}/${x.slug}" target="_blank">${esc(x.name)}</a> <small>${esc(x.city)}, ${esc(x.state.toUpperCase())}</small>` : '<i>(not published)</i>';
  const btn = (label, url, body, cls = 'chip') => `<button type="button" class="${cls}" data-url="${url}" data-body="${esc(JSON.stringify(body))}">${label}</button>`;
  const diff = (b, a) => Object.keys({ ...b, ...a }).filter(k => JSON.stringify(b[k] ?? null) !== JSON.stringify(a[k] ?? null))
    .map(k => `<div><b>${esc(k)}</b>: ${esc(typeof b[k] === 'object' && b[k] ? JSON.stringify(b[k]) : b[k] ?? '—')} → ${esc(typeof a[k] === 'object' && a[k] ? JSON.stringify(a[k]) : a[k] ?? '—')}</div>`).join('');
  const empty = t => `<p class="muted">${t}</p>`;
  return page({
    title: 'Admin — ZipMenu',
    noindex: true,
    body: `<section class="wrap admin" id="admin">
  <h1>Admin</h1>
  <p><a class="btn" href="/admin/metrics">Metrics and claim texts →</a></p>
  <div class="stats">
    <div><b>${+spend.texts}${budgets.sms ? ` / ${budgets.sms}` : ''}</b><span>codes sent, 24 h</span></div>
    <div><b>${+spend.reads}${budgets.ai ? ` / ${budgets.ai}` : ''}</b><span>menu reads, 24 h</span></div>
    <div><b>${Math.round(+spend.tin / 1000)}k / ${Math.round(+spend.tout / 1000)}k</b><span>AI tokens in / out</span></div>
  </div>
  <p id="adStatus" class="status" role="status"></p>

  <div class="panel"><h2>Claim requests (${claims.length})</h2>
    ${claims.length ? claims.map(c => `<div class="ad-row"><div>${link(c)}<br><small>Listing phone: ${esc(c.phone || 'none')} (${esc(c.phone_source || 'no source')}) · Claimant: <b>${esc(c.e164)}</b> · ${+c.uploads} upload(s) · ${when(c.created_at)}</small><p>${esc(c.note)}</p></div>
      <div class="ad-act">${btn('Approve', `/api/admin/claim/${c.id}`, { action: 'approve' }, 'btn')}${btn('Reject', `/api/admin/claim/${c.id}`, { action: 'reject' })}</div></div>`).join('') : empty('No open requests.')}
  </div>

  <div class="panel"><h2>Reports (${reports.length})</h2>
    ${reports.length ? reports.map(x => `<div class="ad-row"><div><b>${esc(x.kind)}</b> · ${link(x)} · <small>${when(x.created_at)}${x.contact ? ' · ' + esc(x.contact) : ''}</small><p>${esc(x.body)}</p>
      ${x.review_id ? `<p class="muted">Review by ${esc(x.display_name || '')} (${x.rating}★)${x.review_hidden ? ' — hidden' : ''}: ${esc(x.review_body || '')}</p>` : ''}</div>
      <div class="ad-act">${x.review_id && !x.review_hidden ? btn('Hide review', `/api/admin/review/${x.review_id}`, { hidden: true }) : ''}${x.rid && !x.is_hidden ? btn('Hide listing', `/api/admin/restaurant/${x.rid}`, { hidden: true }) : ''}${btn('Close', `/api/admin/report/${x.id}/close`, {}, 'btn')}</div></div>`).join('') : empty('No open reports.')}
  </div>

  <div class="panel"><h2>Listing changes</h2>
    ${changes.length ? changes.map(c => `<div class="ad-row"><div><b>${c.kind === 'phone_suggestion' ? 'Phone suggested (not applied)' : esc(c.kind)}</b> · ${link(c)} · <small>${when(c.created_at)} · by ${esc(c.e164 || 'import/admin')}</small>${diff(c.before, c.after)}</div>
      <div class="ad-act">${c.kind === 'phone_suggestion' ? btn('Use this phone', `/api/admin/change/${c.id}`, { action: 'apply' }) : c.kind === 'details' ? btn('Put back', `/api/admin/change/${c.id}`, { action: 'revert' }) : ''}</div></div>`).join('') : empty('No changes yet.')}
  </div>

  <div class="panel"><h2>Recent uploads</h2>
    ${uploads.length ? uploads.map(u => `<div class="ad-row"><div>${link(u)} · <small>${esc(u.status)} · ${esc(u.source)} · ${when(u.created_at)} · ${esc(u.e164 || 'no number on file')}${u.blocked ? ' (blocked)' : ''}${u.claimed ? ' · claimed' : ''}</small></div>
      <div class="ad-act">${u.rid && !u.is_hidden ? btn('Hide listing', `/api/admin/restaurant/${u.rid}`, { hidden: true }) : ''}${u.rid && u.claimed ? btn('Remove owner', `/api/admin/restaurant/${u.rid}`, { unclaim: true }) : ''}${u.pid && !u.blocked ? btn('Block number + hide its uploads', `/api/admin/phone/${u.pid}`, { blocked: true, hide_uploads: true }) : ''}${u.pid && u.blocked ? btn('Unblock', `/api/admin/phone/${u.pid}`, { blocked: false }) : ''}</div></div>`).join('') : empty('No uploads yet.')}
  </div>

  <div class="panel"><h2>Hidden listings (${hidden.length})</h2>
    ${hidden.length ? hidden.map(h => `<div class="ad-row"><div>${esc(h.name)} <small>${esc(h.city)}, ${esc(h.state.toUpperCase())}</small></div><div class="ad-act">${btn('Show again', `/api/admin/restaurant/${h.id}`, { hidden: false })}</div></div>`).join('') : empty('Nothing is hidden.')}
  </div>
</section>`,
    scripts: ['/static/admin.js']
  });
}

// ---------- Metrics ----------
function metricsPage({ totals: t, sitemapUrls, weeks, cities, invites: iv, recent, claimTexts, perDay }) {
  const pct = (a, b) => (b ? Math.round((100 * a) / b) + '%' : '—');
  const num = n => Number(n).toLocaleString('en-US');
  const when = d => new Date(d).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const card = (v, label) => `<div><b>${v}</b><span>${label}</span></div>`;
  const max = Math.max(1, ...weeks.map(w => Math.max(+w.added, +w.menus, +w.claimed)));
  const bar = (n, cls) => `<i class="mt-bar ${cls}" style="width:${Math.round((60 * n) / max)}%"></i><em>${n}</em>`;
  const link = x => `<a href="/${x.state}/${x.city_slug}/${x.slug}" target="_blank">${esc(x.name)}</a> <small>${esc(x.city)}, ${esc(x.state.toUpperCase())}</small>`;
  const optBtn = i => `<button type="button" class="chip" data-url="/api/admin/invite/${i.id}/optout" data-body="{}">Never text again</button>`;
  return page({
    title: 'Metrics — ZipMenu', noindex: true,
    body: `<section class="wrap admin" id="admin">
  <h1>Metrics</h1>
  <p class="muted"><a href="/admin">← Admin</a> · <a href="/api/admin/metrics" target="_blank">Download as JSON</a> (for a buyer's data room). Traffic isn't here: use Google Search Console for impressions and clicks.</p>
  <p id="adStatus" class="status" role="status"></p>

  <div class="stats">
    ${card(num(t.with_menu), 'restaurants with a menu')}
    ${card(pct(t.claimed_with_menu, t.with_menu), `of menus owner-claimed (${num(t.claimed_with_menu)})`)}
    ${card(pct(t.fresh90, t.with_menu), 'menus updated in 90 days')}
  </div>
  <div class="stats">
    ${card(num(sitemapUrls), 'pages in the sitemap')}
    ${card(num(t.cities), `${t.cities === 1 ? 'city' : 'cities'} in ${num(t.states)} state${t.states === 1 ? '' : 's'}`)}
    ${card(num(t.owners), 'owner accounts')}
  </div>

  <div class="panel"><h2>Quality of the data</h2>
    <table class="mt"><tbody>
      <tr><td>Menus read from websites</td><td>${num(t.web_menus)}</td><td>${num(t.web_waiting)} waiting to be tried · ${num(t.web_failed)} tried with no usable menu</td></tr>
      <tr><td>Listings (visible)</td><td>${num(t.listings)}</td><td>${num(t.listings - t.with_menu)} without a menu yet · ${num(t.from_dataset)} from the open dataset</td></tr>
      <tr><td>Menus by who added them</td><td>${num(t.owner_menus)} owner · ${num(t.diner_menus)} diner · ${num(t.web_menus)} from the web</td><td>${pct(t.owner_menus, t.with_menu)} owner-verified</td></tr>
      <tr><td>Freshness</td><td>${num(t.fresh30)} in 30 days · ${num(t.fresh90)} in 90 days</td><td>${num(t.stale365)} over a year old</td></tr>
      <tr><td>Complete listings</td><td>${pct(t.with_phone, t.with_menu)} have a phone · ${pct(t.with_address, t.with_menu)} an address</td><td>${pct(t.located, t.with_menu)} on the map</td></tr>
      <tr><td>Contributions</td><td>${num(t.menu_versions)} menu versions · ${num(t.reviews)} reviews</td><td>${num(t.contributors)} contributors</td></tr>
      <tr><td>Cuisine pages (2+ places)</td><td>${num(t.cuisine_pages)}</td><td></td></tr>
    </tbody></table></div>

  <div class="panel"><h2>Last 12 weeks</h2>
    <table class="mt"><thead><tr><th>Week of</th><th>New listings</th><th>Menus published</th><th>Claimed</th></tr></thead><tbody>
    ${weeks.map(w => `<tr><td>${esc(w.label)}</td><td>${bar(+w.added, 'a')}</td><td>${bar(+w.menus, 'b')}</td><td>${bar(+w.claimed, 'c')}</td></tr>`).join('')}
    </tbody></table></div>

  <div class="panel"><h2>Top cities</h2>
    ${cities.length ? `<table class="mt"><thead><tr><th>City</th><th>Listings</th><th>With menu</th><th>Claimed</th></tr></thead><tbody>${cities.map(c =>
      `<tr><td>${esc(c.city)}, ${esc(c.state.toUpperCase())}</td><td>${c.listings}</td><td>${c.with_menu}</td><td>${c.claimed} (${pct(+c.claimed, +c.listings)})</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No listings yet.</p>'}</div>

  <div class="panel"><h2>Claim texts ${claimTexts ? '<small class="muted">· on</small>' : '<small class="muted">· off</small>'}</h2>
    ${claimTexts ? `<p class="muted">One text per restaurant, sent when a diner publishes a menu for an unclaimed listing. Ceiling ${perDay} a day.</p>`
      : `<p class="muted">Turned off. Set <code>CLAIM_TEXTS=1</code> in <code>.env</code> to start (read the README note on Twilio first).</p>`}
    <div class="stats">
      ${card(num(iv.total), 'texts sent')}
      ${card(`${num(iv.opened)} (${pct(iv.opened, iv.sent)})`, 'opened the link')}
      ${card(`${num(iv.claimed)} (${pct(iv.claimed, iv.sent)})`, 'claimed after')}
    </div>
    <p class="muted">${num(iv.today)} in the last 24 h · ${num(iv.failed)} failed to send · ${num(iv.opted_out)} opted out. “Opened” can include link previews, so treat it as an upper bound.</p>
    ${recent.map(i => `<div class="ad-row"><div>${link(i)}<br><small>${when(i.created_at)} · ${esc(i.status)}${i.error ? ' (' + esc(i.error) + ')' : ''} · ${i.opened_at ? 'opened' : 'not opened'}${i.claimed ? ' · <b>claimed</b>' : ''}${i.opted_out ? ' · opted out' : ''}</small></div>
      <div class="ad-act">${i.opted_out ? '' : optBtn(i)}</div></div>`).join('')}
  </div>
</section>`,
    scripts: ['/static/admin.js']
  });
}

// ---------- Terms, privacy, content policy ----------
// Starter text. Have a lawyer read these before launch; they are written to match what the code actually does.
function legalPage(which) {
  const mail = `<a href="mailto:${esc(ADMIN_EMAIL)}">${esc(ADMIN_EMAIL)}</a>`;
  const pages = {
    terms: ['Terms of Use', `
<p class="muted">Last updated ${LEGAL_DATE}</p>
<h2>What ZipMenu is</h2><p>ZipMenu is a free directory of menus from small, local restaurants. Menus are added by diners, by restaurant owners and from restaurants' own websites. ZipMenu is not the restaurant and does not sell food.</p>
<h2>Menus and prices may be wrong</h2><p>Menus are read from photos by software and checked by the person who uploaded them. Items, prices, hours and allergen information can be out of date or misread. Always confirm with the restaurant, especially for allergies. The service is provided "as is", without warranties, and to the extent the law allows ZipMenu is not liable for losses that come from relying on a listing.</p>
<h2>What you may post</h2><p>You may upload menus and write reviews only if you follow the <a href="/content-policy">content policy</a>. You keep ownership of what you post and give ZipMenu permission to display, translate, format and share it as part of the service. You confirm you have the right to post it.</p>
<h2>Phone verification</h2><p>Adding a menu, writing a review or claiming a restaurant needs a verified US mobile number. We send one text with a code each time you verify. Message and data rates may apply. You must be 18 or older to verify a number.</p>
<h2>Restaurant owners</h2><p>Owners can claim their listing for free and then control its details and menu. Claiming requires proof of a connection to the restaurant. We may remove an owner who claimed a listing that is not theirs. Text orders are sent from the diner's phone straight to the number the owner sets; ZipMenu does not process orders or payments.</p>
<h2>Removal</h2><p>A restaurant can ask for its listing to be corrected or removed with the "Report a problem" link on its page or by email to ${mail}. We may remove any content or block any number at our discretion.</p>
<h2>Changes and contact</h2><p>We may change these terms; the date above shows the latest version. Questions: ${mail}.</p>`],
    privacy: ['Privacy Policy', `
<p class="muted">Last updated ${LEGAL_DATE}</p>
<h2>What we collect</h2>
<ul><li><b>Your mobile number</b>, when you verify. It is used to stop spam, to tie your uploads and reviews to one person and to prove restaurant ownership. It is never shown publicly and never sold or used for marketing.</li>
<li><b>What you post</b>: menu photos, the menu text, reviews and the display name you choose. These are public.</li>
<li><b>Technical data</b>: your IP address with uploads, code requests and reports, used for rate limits and abuse prevention; one cookie that keeps you verified for 30 days; and one cookie that remembers the restaurants you recently opened, kept on your device so the home page can show them to you (you can clear it there). We do not use it for tracking or advertising.</li>
<li><b>Your location</b>, only if you press "Near me". It stays in your browser and is not stored.</li></ul>
<h2>Who we share it with</h2><p>Companies that run the service for us: our text-message provider receives your number to deliver the code; Anthropic's Claude API receives menu photos and text to read and translate them; map tiles and fonts load from CARTO, OpenStreetMap, Cloudflare and Google, which see your IP address; restaurant addresses (not your data) go to the US Census and OpenStreetMap geocoders.</p>
<h2>How long we keep it</h2><p>Verification codes are deleted after 7 days. Unpublished drafts and their photos are deleted after ${process.env.DRAFT_DAYS || 7} days. Your number, reviews and uploads are kept until you delete them.</p>
<h2>Texts to restaurants</h2><p>When someone adds a menu for a restaurant that has no owner on ZipMenu yet, we may send one text to that restaurant's public business phone number with a link to claim the listing. We send at most one, and reply STOP to opt out, or contact us and we will never text that number again.</p>
<h2>Your choices</h2><p>You can delete your number, reviews and claim requests at any time on the <a href="/account">Your data</a> page. Menus you uploaded stay online but are no longer linked to you. For anything else, email ${mail}.</p>
<h2>Children</h2><p>ZipMenu is not directed to children under 13 and phone verification is for adults.</p>`],
    data: ['Data sources', `
<p class="muted">Last updated ${LEGAL_DATE}</p>
<h2>Menus come from people, not from a dataset</h2><p>Every menu on ZipMenu is added by a diner, a restaurant owner or from the restaurant's own website. Prices and items can be out of date; use the "Report a problem" link on any page to tell us.</p>
<h2>Where restaurant listings come from</h2><p>Many listings that have no menu yet (name, address, phone number, website, map location and a cuisine label) come from the open <a href="https://overturemaps.org" rel="noopener">Overture Maps Foundation</a> Places dataset. That dataset is published under the CDLA Permissive 2.0 and Apache 2.0 licenses, depending on the source of each record, and it includes data from Foursquare Open Source Places, which is copyright Foursquare Labs, Inc. and licensed under the <a href="https://www.apache.org/licenses/LICENSE-2.0" rel="noopener">Apache License, Version 2.0</a>. Other listings were added by diners, owners or from restaurants' own websites.</p>
<h2>What we changed</h2><p>We changed the data: we kept restaurants and cafés, removed chains, closed places and low-confidence records, tidied names, phone numbers, websites and cuisine labels, and attached menus where people added them. These changes were made in December 2026 and are repeated whenever we refresh the listings. We are not affiliated with Overture Maps Foundation or Foursquare.</p>
<h2>Is a listing wrong?</h2><p>A restaurant can ask for its listing to be corrected, claimed or removed with the "Report a problem" link on its page or by email to ${mail}. Phone numbers from a dataset are never used to approve a claim automatically.</p>`],
    content: ['Content Policy', `
<p class="muted">Last updated ${LEGAL_DATE}</p>
<h2>Menus</h2><ul><li>Upload real menus of real, locally owned restaurants. No national chains.</li><li>Check what the software read before you publish. Do not change items or prices to something the menu does not say.</li><li>Do not upload photos that show people, or anything that is not a menu.</li></ul>
<h2>Reviews</h2><ul><li>Review places you have actually eaten at, once per restaurant.</li><li>No reviews of your own restaurant or a competitor's, and no reviews in exchange for payment or free food.</li><li>No hate speech, threats, harassment, private information about staff or other guests, or accusations of crimes.</li></ul>
<h2>What we do about it</h2><p>Anyone can use "Report" on a menu, review or listing. A person reads every report. We hide content that breaks these rules and block numbers that repeat it. Owners cannot remove reviews; they can reply to them and report ones that break the rules.</p>
<h2>Restaurants</h2><p>If you represent a restaurant and want a listing corrected or removed, use "Report a problem" on its page or email ${mail}.</p>`]
  };
  const [title, html] = pages[which];
  return page({ title: `${title} — ZipMenu`, canonical: which === 'content' ? '/content-policy' : which === 'data' ? '/data-sources' : '/' + which,
    body: `<section class="wrap narrow legal">${curLang() === 'es' ? `<p class="panel warn">${t('The legal pages are only available in English for now.')}</p>` : ''}<h1>${title}</h1>${html}</section>` });
}
const LEGAL_DATE = 'December 20, 2026';

function message({ title, text, status = 200 }) {
  return { status, html: page({ title: `${tt(title)} — ZipMenu`, body: `<section class="wrap narrow"><h1>${t(title)}</h1><p>${t(text)}</p><p><a class="btn" href="/">${t('Back to ZipMenu')}</a></p></section>` }) };
}

module.exports = { page, directory, addPage, reviewPage, menuPage, posterPage, ownersPage, claimPage, ownerPage, adminPage, adminEditPage, metricsPage, reportPage, accountPage, legalPage, message, esc, TEMPLATES };
