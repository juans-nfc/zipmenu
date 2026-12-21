// Finds and downloads a restaurant's menu from its own website: the menu page text,
// menu PDFs, and menu images. Respects robots.txt and stays on the restaurant's site.
const { prepareImage } = require('./extract');

const UA = `Mozilla/5.0 (compatible; ZipMenuBot/1.0; +${process.env.PUBLIC_URL || 'https://zipmenu.com'})`;
const MAX_BYTES = 15 * 1024 * 1024;

async function get(url) {
  let res;
  try { res = await rawFetch(url); }
  catch (e) { throw new Error(`can't connect to ${new URL(url).host} (${e.cause?.code || e.cause?.message || e.message})`); }
  return read(res, url);
}
// Never let a restaurant's website address point this server at its own network: addresses come from public datasets,
// so every hop (including redirects) must resolve to a public IP. Tests set ALLOW_PRIVATE_FETCH=1 to read a local fixture server.
const net = require('net'), dns = require('dns').promises;
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80') || (l.startsWith('::ffff:') && isPrivateIp(l.slice(7)));
}
async function assertPublic(url) {
  if (process.env.ALLOW_PRIVATE_FETCH === '1') return;
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http and https links are read');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('refusing to read a private address: ' + host);
}
async function rawFetch(url) {
  for (let hop = 0; hop < 6; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/pdf,image/*;q=0.9,*/*;q=0.5' }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url).href; continue; }
    return res;
  }
  throw new Error('too many redirects');
}
async function read(res, url) {
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const len = +res.headers.get('content-length') || 0;
  if (len > MAX_BYTES) throw new Error(`Too large: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error(`Too large: ${url}`);
  return { url: res.url, type: (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), buf };
}

// ---- robots.txt: groups for "*" or ZipMenuBot, Allow/Disallow with * and $, longest match wins ----
const robotsCache = new Map();
function parseRobots(txt) {
  const groups = []; let cur = null, lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(); if (!line) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    if (k === 'user-agent') {
      if (!lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(v.toLowerCase()); lastWasAgent = true;
    } else {
      lastWasAgent = false;
      if (cur && (k === 'allow' || k === 'disallow') && v) cur.rules.push({ allow: k === 'allow', path: v });
    }
  }
  const mine = groups.filter(g => g.agents.some(a => a.includes('zipmenu')));
  return (mine.length ? mine : groups.filter(g => g.agents.includes('*'))).flatMap(g => g.rules);
}
const ruleRe = p => new RegExp('^' + p.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$|\$$/, '$'));
async function allowed(url) {
  const u = new URL(url);
  if (!robotsCache.has(u.origin)) {
    let rules = [];
    try { const res = await rawFetch(u.origin + '/robots.txt'); if (res.ok) rules = parseRobots(await res.text()); } catch { /* none = allowed */ }
    robotsCache.set(u.origin, rules);
  }
  const target = u.pathname + u.search;
  let best = null;
  for (const r of robotsCache.get(u.origin)) {
    if (ruleRe(r.path).test(target) && (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow))) best = r;
  }
  return !best || best.allow;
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

// A menu photographed page by page can run to a dozen images
const MAX_IMPORT_IMAGES = +process.env.MAX_IMPORT_IMAGES || 12;

function images(html, base) {
  const named = [], other = [];
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = m[0];
    const srcset = (tag.match(/\s(?:data-)?srcset\s*=\s*["']([^"']+)/i) || [])[1];
    const big = srcset ? srcset.split(',').map(x => x.trim().split(/\s+/)).sort((a, b) => parseInt(b[1]) - parseInt(a[1]))[0]?.[0] : null;
    const src = big || (tag.match(/\sdata-src\s*=\s*["']([^"']+)/i) || tag.match(/\ssrc\s*=\s*["']([^"']+)/i) || [])[1];
    const alt = (tag.match(/\salt\s*=\s*["']([^"']*)/i) || [])[1] || '';
    if (!src || /^data:|\.svg|\.gif|logo|icon|sprite|favicon|avatar|badge|button/i.test(src + ' ' + alt)) continue;
    try { (/menu/i.test(src + ' ' + alt) ? named : other).push(new URL(decode(src), base).href); } catch {}
  }
  return { named, other };
}

function variants(site) {
  const u = new URL(site), host = u.hostname.replace(/^www\./, '');
  return [...new Set([site, `https://www.${host}/`, `https://${host}/`, `http://www.${host}/`, `http://${host}/`])];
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
    let home, lastErr;
    for (const v of variants(website)) {
      try {
        if (!(await allowed(v))) { lastErr = new Error('robots.txt disallows the homepage'); continue; }
        home = await get(v); break;
      } catch (e) { lastErr = e; }
    }
    if (!home) throw lastErr;
    const html = home.buf.toString('utf8');
    const found = links(html, home.url).filter(l => sameSite(l.url, home.url) && !BADLINK.test(l.url));
    const score = l => (/\.pdf($|\?)/i.test(l.url) && /menu/i.test(l.url + l.text) ? 100 : 0)
      + (/menu/i.test(l.text) ? 50 : 0) + (/menu/i.test(l.url) ? 40 : 0) + (MENUISH.test(l.text + ' ' + l.url) ? 10 : 0);
    const ranked = found.filter(l => score(l) > 0).sort((a, b) => score(b) - score(a));
    for (const l of ranked) if (!queue.includes(l.url)) queue.push(l.url);
    // Common menu paths, then the homepage itself (single-page sites)
    for (const p of ['/menu', '/menus', '/our-menu', '/food-menu', '/food', '/dinner-menu']) {
      const u = new URL(p, home.url).href; if (!queue.includes(u)) queue.push(u);
    }
    queue.push(home.url);
  }

  for (const url of queue.slice(0, 10)) {
    if (seen.has(url) || !(await allowed(url))) continue;
    seen.add(url);
    let page;
    try { page = await get(url); } catch (e) { if (!/HTTP 404/.test(e.message)) console.warn('  skip', url, e.message); continue; }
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
    out.seenText = (out.seenText || '') + `\n\n===== ${page.url} =====\n` + text.slice(0, 20000);
    const priced = (text.match(/\$?\d{1,3}\.\d{2}\b|\$\d{1,3}\b/g) || []).length;
    // Read a page when it has prices, or when it is clearly the menu page (given as menu_url, or /menu in the address)
    // even without prices, since some restaurants list dishes with no prices online
    const menuPage = url === menuUrl || /menu/i.test(new URL(page.url).pathname);
    if (priced >= 5 || (menuPage && text.length > 500)) { out.texts.push({ url: page.url, text: text.slice(0, 60000) }); out.sources.push(page.url); }
    // Menus posted as PDFs or images on the menu page
    for (const l of links(html, page.url)) {
      if (/\.pdf($|\?)/i.test(l.url) && /menu|food|dinner|lunch/i.test(l.url + l.text) && !seen.has(l.url) && out.pdfs.length < 3) {
        seen.add(l.url);
        try { if (await allowed(l.url)) { const p = await get(l.url); out.pdfs.push({ url: p.url, buf: p.buf }); out.sources.push(p.url); } } catch (e) { console.warn('  skip', l.url, e.message); }
      }
    }
    if (priced < 5 && !(menuPage && text.length > 500)) {
      // Menu posted as photos: take images named "menu" first, then large images on a menu-ish page
      const imgs = images(html, page.url);
      const pool = [...imgs.named, ...(MENUISH.test(page.url) ? imgs.other : [])];
      for (const src of pool) {
        if (out.images.length >= MAX_IMPORT_IMAGES) break;
        if (seen.has(src)) continue; seen.add(src);
        try {
          const p = await get(src);
          if (p.type.startsWith('image/') && (imgs.named.includes(src) || p.buf.length > 60000)) { out.images.push({ url: p.url, buf: await prepareImage(p.buf) }); out.sources.push(p.url); }
        } catch (e) { console.warn('  skip', src, e.message); }
      }
    }
    if (out.texts.length + out.pdfs.length + out.images.length >= 3) break;
    if (out.images.length >= 4 || out.texts.length >= 2) break;
  }
  return out;
}

module.exports = { collectMenu, htmlToText, isPrivateIp, _robots: { parseRobots, ruleRe } };
