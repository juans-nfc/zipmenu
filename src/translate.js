// Keeps English and Spanish in step when an owner edits one language: translates just the changed strings.
const MODEL = process.env.TRANSLATE_MODEL || 'claude-haiku-5-5';

async function translate(strings, from, to) {
  if (!strings.length) return [];
  if (process.env.MOCK_EXTRACT === '1') return strings.map(s => `[${to}] ${s}`);
  try {
    const Anthropic = require('@anthropic-ai/sdk');
    const client = new Anthropic();
    const names = { en: 'English', es: 'Spanish' };
    const res = await client.messages.create({
      model: MODEL, max_tokens: 4000,
      messages: [{ role: 'user', content:
        `Translate each restaurant-menu string from ${names[from]} to ${names[to]}. Keep proper dish names (Al Pastor, Pad Thai, Torta Cubana) as they are. ` +
        `Reply with only a JSON array of translated strings, same order and length.\n\n${JSON.stringify(strings)}` }]
    });
    const text = res.content.filter(c => c.type === 'text').map(c => c.text).join('');
    const out = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1));
    if (Array.isArray(out) && out.length === strings.length) return out.map(String);
    throw new Error('wrong length');
  } catch (e) {
    console.warn('translate failed, keeping original text:', e.message);
    return strings; // better the same words than a blank or stale translation
  }
}

// Compare the new menu with the old one; where `lang` text changed (or is new) and the other language
// wasn't edited, fill the other language with a fresh translation.
async function syncLanguages(newMenu, oldMenu, lang) {
  const other = lang === 'es' ? 'en' : 'es';
  const oldSec = new Map((oldMenu?.sections || []).map(s => [s.id, s]));
  const oldItem = new Map((oldMenu?.sections || []).flatMap(s => s.items || []).map(i => [i.id, i]));
  const jobs = [];
  const check = (obj, prev, field) => {
    const v = obj[field], p = prev?.[field];
    if (!v) return;
    if (!v[lang]) { if (p?.[lang] && (v[other] || '') === (p[other] || '')) v[other] = ''; return; } // cleared in one language → clear both
    const changed = !p || v[lang] !== p[lang];
    const otherUntouched = !p || (v[other] || '') === (p[other] || '');
    if (changed && otherUntouched) jobs.push({ obj: v, text: v[lang] });
  };
  for (const s of newMenu.sections) {
    const ps = oldSec.get(s.id);
    check(s, ps, 'name'); check(s, ps, 'note');
    for (const it of s.items) {
      const pi = oldItem.get(it.id);
      check(it, pi, 'name'); check(it, pi, 'desc'); check(it, pi, 'options');
    }
  }
  const out = await translate(jobs.map(j => j.text), lang, other);
  jobs.forEach((j, i) => { j.obj[other] = out[i]; });
  return jobs.length;
}

module.exports = { syncLanguages };
