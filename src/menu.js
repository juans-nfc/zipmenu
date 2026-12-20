// Cleans menu JSON coming back from the browser before it is stored.
const TAGS = new Set(['spicy', 'veg', 'vegan', 'gf', 'new', 'popular']);

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bi = (v, max) => {
  if (typeof v === 'string') return { en: str(v, max), es: '' };
  if (!v || typeof v !== 'object') return { en: '', es: '' };
  return { en: str(v.en, max), es: str(v.es, max) };
};
const num = v => {
  const n = typeof v === 'string' ? parseFloat(v.replace(/[$,]/g, '')) : v;
  return typeof n === 'number' && isFinite(n) && n >= 0 && n < 100000 ? Math.round(n * 100) / 100 : null;
};
const isEmpty = b => !b.en && !b.es;

function sanitizeMenu(m) {
  const out = { sections: [], source_language: str(m?.source_language, 8) || 'en', warnings: [] };
  for (const s of (Array.isArray(m?.sections) ? m.sections : []).slice(0, 60)) {
    const sec = { id: str(s.id, 20) || undefined, name: bi(s.name, 120), note: bi(s.note, 400), items: [] };
    for (const it of (Array.isArray(s.items) ? s.items : []).slice(0, 300)) {
      const item = {
        id: str(it.id, 20) || undefined,
        name: bi(it.name, 160),
        desc: bi(it.desc, 600),
        price: num(it.price),
        price_text: str(it.price_text, 80),
        options: bi(it.options, 400),
        tags: (Array.isArray(it.tags) ? it.tags : []).filter(t => TAGS.has(t)),
        ...(it.soldout === true ? { soldout: true } : {})
      };
      if (!isEmpty(item.name)) sec.items.push(item);
    }
    if (!isEmpty(sec.name) || sec.items.length) out.sections.push(sec);
  }
  return out;
}

function sanitizeRestaurant(r) {
  return {
    name: str(r?.name, 120),
    city: str(r?.city, 80),
    state: str(r?.state, 2).toLowerCase(),
    address: str(r?.address, 200),
    zip: (str(r?.zip, 10).match(/^\d{5}/) || [''])[0],
    phone: str(r?.phone, 40),
    website: str(r?.website, 200).replace(/^https?:\/\//i, '').replace(/\/$/, ''),
    cuisine: str(r?.cuisine, 40),
    hours: bi(r?.hours, 300),
    tagline: bi(r?.tagline, 200)
  };
}

module.exports = { sanitizeMenu, sanitizeRestaurant };
