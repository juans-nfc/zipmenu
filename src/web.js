// Finds and downloads a restaurant's menu from its own website: the menu page text,
// menu PDFs, and menu images. Respects robots.txt and stays on the restaurant's site.
const { prepareImage } = require('./extract');

const UA = `ZipMenuBot/1.0 (+${process.env.PUBLIC_URL || 'https://zipmenu.com'}; ${process.env.GEOCODE_CONTACT || ''})`;
const MAX_BYTES = 15 * 1024 * 1024;

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/pdf,image/*;q=0.9,*/*;q=0.5' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const len = +res.headers.get('content-length') || 0;
  if (len > MAX_BYTES) throw new Error(`Too large: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error(`Too large: ${url}`);
  return { url: res.url, type: (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), buf };
}

// ---- robots.txt (User-agent: * rules only; good enough for being polite) ----
const robotsCache = new Map();
async function allowed(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    let rules = [];
    try {
      const { buf } = await get(u.origin + '/robots.txt');
      let applies = false;
      for (const line of buf.toString('utf8').split(/\r?\n/)) {
        const [k, ...rest] = line.split(':'); const v = rest.join(':').trim();
        if (/^user-agent$/i.test(k.trim())) applies = v === '*' || /zipmenu/i.test(v);
        else if (applies && /^disallow$/i.test(k.trim()) && v) rules.push(v);
      }
    } catch { /* no robots.txt = allowed */ }
    robotsCache.set(u.origin, rules);
  }
  return !robotsCache.get(u.origin).some(p => u.pathname.startsWith(p.replace(/\*.*$/, '')));
}

// ---- HTML helpers ----
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', eacute: 'é', ntilde: 'ñ' };
const decode = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));

function htmlToText(html) {
  return decode(html
    .replace(/<(script|style|noscript|svg|iframe|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/li|\/h[1-6]|\/div|\/tr|\/section|\/article|\/dt|\/dd)[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>/gi, '\t')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function links(html, base) {
  const out = [];
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    try { out.push({ url: new URL(decode(m[1]), base).href, text: htmlToText(m[2]).toLowerCase() }); } catch {}
  }
  return out;
}

function images(html, base) {
  const out = [];
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const src = (tag.match(/\sdata-src\s*=\s*["']([^"']+)/i) || tag.match(/\ssrc\s*=\s*["']([^"']+)/i) || [])[1];
    const alt = (tag.match(/\salt\s*=\s*["']([^"']*)/i) || [])[1] || '';
    if (src && /menu/i.test(src + ' ' + alt)) { try { out.push(new URL(decode(src), base).href); } catch {} }
  }
  return out;
}

const sameSite = (a, b) => new URL(a).hostname.replace(/^www\./, '') === new URL(b).hostname.replace(/^www\./, '');
const MENUISH = /menu|food|dinner|lunch|breakfast|brunch|drinks|carta|eat\b/i;
const BADLINK = /facebook|instagram|twitter|tiktok|yelp|doordash|ubereats|grubhub|opentable|toasttab|google\.|mailto:|tel:|\.(jpg|png|gif|webp)$/i;

/**
 * Collects menu content for a restaurant.
 * @param {string} website  restaurant homepage
 * @param {string} [menuUrl] a known menu page or PDF (skips discovery)
 * @returns {{texts: {url,text}[], pdfs: {url,buf}[], images: {url,buf}[], sources: string[]}}
 */
async function collectMenu(website, menuUrl) {
  const out = { texts: [], pdfs: [], images: [], sources: [] };
  const seen = new Set();
  const queue = [];

  if (menuUrl) queue.push(menuUrl);
  else {
    if (!(await allowed(website))) throw new Error('robots.txt disallows the homepage');
    const home = await get(website);
    const html = home.buf.toString('utf8');
    const found = links(html, home.url).filter(l => sameSite(l.url, home.url) && !BADLINK.test(l.url));
    const score = l => (/\.pdf($|\?)/i.test(l.url) && /menu/i.test(l.url + l.text) ? 100 : 0)
      + (/menu/i.test(l.text) ? 50 : 0) + (/menu/i.test(l.url) ? 40 : 0) + (MENUISH.test(l.text + ' ' + l.url) ? 10 : 0);
    const ranked = found.filter(l => score(l) > 0).sort((a, b) => score(b) - score(a));
    for (const l of ranked) if (!queue.includes(l.url)) queue.push(l.url);
    if (!queue.length) queue.push(home.url); // single-page sites often have the menu on the homepage
  }

  for (const url of queue.slice(0, 5)) {
    if (seen.has(url) || !(await allowed(url))) continue;
    seen.add(url);
    let page;
    try { page = await get(url); } catch (e) { console.warn('  skip', url, e.message); continue; }
    if (page.type === 'application/pdf' || /\.pdf($|\?)/i.test(page.url)) {
      if (out.pdfs.length < 3) { out.pdfs.push({ url: page.url, buf: page.buf }); out.sources.push(page.url); }
      continue;
    }
    if (page.type.startsWith('image/')) {
      if (out.images.length < 6) { out.images.push({ url: page.url, buf: await prepareImage(page.buf) }); out.sources.push(page.url); }
      continue;
    }
    const html = page.buf.toString('utf8');
    const text = htmlToText(html);
    const priced = (text.match(/\$?\d{1,3}\.\d{2}\b|\$\d{1,3}\b/g) || []).length;
    if (priced >= 5) { out.texts.push({ url: page.url, text: text.slice(0, 60000) }); out.sources.push(page.url); }
    // Menus posted as PDFs or images on the menu page
    for (const l of links(html, page.url)) {
      if (/\.pdf($|\?)/i.test(l.url) && /menu|food|dinner|lunch/i.test(l.url + l.text) && !seen.has(l.url) && out.pdfs.length < 3) {
        seen.add(l.url);
        try { if (await allowed(l.url)) { const p = await get(l.url); out.pdfs.push({ url: p.url, buf: p.buf }); out.sources.push(p.url); } } catch (e) { console.warn('  skip', l.url, e.message); }
      }
    }
    if (priced < 5) {
      for (const src of images(html, page.url).slice(0, 6 - out.images.length)) {
        if (seen.has(src)) continue; seen.add(src);
        try { const p = await get(src); if (p.type.startsWith('image/')) { out.images.push({ url: p.url, buf: await prepareImage(p.buf) }); out.sources.push(p.url); } } catch (e) { console.warn('  skip', src, e.message); }
      }
    }
    if (out.texts.length + out.pdfs.length + out.images.length >= 3) break;
  }
  return out;
}

module.exports = { collectMenu, htmlToText };
