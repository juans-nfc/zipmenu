// Site language (English / Español).
//
// Pages are written with their English text in place and wrapped in t('...'). Spanish comes from the table in
// es.js, keyed by the English text. A missing entry falls back to English, so a new string never shows up blank.
//
// Which language: ?lang=es|en wins and is remembered in a cookie for a year; otherwise the cookie; otherwise the
// browser's first language. The language travels with the request in AsyncLocalStorage so page code can call t()
// without being handed the request.
const { AsyncLocalStorage } = require('async_hooks');
const ES = require('./es');

const als = new AsyncLocalStorage();
const COOKIE = 'zm_lang';
const SECURE = /^https:/i.test(process.env.PUBLIC_URL || '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function readCookie(req) {
  const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + COOKIE + '=(en|es)(?:;|$)'));
  return m ? m[1] : '';
}

function pick(req) {
  const asked = req.query && (req.query.lang === 'es' || req.query.lang === 'en') ? req.query.lang : '';
  if (asked) return { lang: asked, set: true };
  const saved = readCookie(req);
  if (saved) return { lang: saved, set: false };
  const first = String(req.headers['accept-language'] || '').split(',')[0].trim().toLowerCase();
  return { lang: /^es(\b|-)/.test(first) ? 'es' : 'en', set: false };
}

// Express middleware. Mount it after the static files so images and scripts don't carry cookies or Vary.
function middleware(req, res, next) {
  const { lang, set } = pick(req);
  if (set) res.cookie(COOKIE, lang, { maxAge: 365 * 24 * 3600 * 1000, path: '/', sameSite: 'lax', secure: SECURE });
  res.vary('Cookie'); res.vary('Accept-Language');
  req.lang = lang;
  // URL for the language switch: this page without ?lang=
  const u = new URL(req.originalUrl, 'http://x');
  u.searchParams.delete('lang');
  const here = u.pathname + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '');
  // Errors from the API arrive in the visitor's language too
  const json = res.json.bind(res);
  res.json = body => {
    if (lang === 'es' && body && typeof body.error === 'string') body = { ...body, error: say(body.error, lang) };
    return json(body);
  };
  als.run({ lang, here }, next);
}

const store = () => als.getStore() || { lang: 'en', here: '/' };
const lang = () => store().lang;
const here = () => store().here;

const missing = new Set();
function say(text, l) {
  if (l !== 'es') return text;
  const out = ES[text];
  if (out === undefined) {
    if (!missing.has(text) && process.env.I18N_REPORT === '1') console.log('[i18n] no Spanish for: ' + text.slice(0, 160));
    missing.add(text); return text;
  }
  return out;
}

// t('Hello {name}', { name }) escapes values; {!name} inserts one as-is (for markup we built ourselves).
function t(text, vars) {
  let s = say(text, lang());
  if (vars) s = s.replace(/\{(!?)(\w+)\}/g, (m, raw, k) => (k in vars ? (raw ? String(vars[k]) : esc(vars[k])) : m));
  return s;
}

// Same as t() but leaves values as-is: for <title> and other places where page() escapes the text afterwards.
const tt = (text, vars) => { let s = say(text, lang()); if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)); return s; };

// Plural helper: tn(n, 'restaurant', 'restaurants') → picks by number; Spanish forms come from the table.
const tn = (n, one, many) => `${n} ${t(n === 1 ? one : many)}`;

const locale = () => (lang() === 'es' ? 'es-US' : 'en-US');

module.exports = { middleware, t, tt, tn, lang, here, locale, say, missing, ES, run: (l, fn) => als.run({ lang: l, here: '/' }, fn) };
