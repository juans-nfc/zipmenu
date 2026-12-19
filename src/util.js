const STATES = {
  al:'Alabama',ak:'Alaska',az:'Arizona',ar:'Arkansas',ca:'California',co:'Colorado',ct:'Connecticut',de:'Delaware',
  dc:'District of Columbia',fl:'Florida',ga:'Georgia',hi:'Hawaii',id:'Idaho',il:'Illinois',in:'Indiana',ia:'Iowa',
  ks:'Kansas',ky:'Kentucky',la:'Louisiana',me:'Maine',md:'Maryland',ma:'Massachusetts',mi:'Michigan',mn:'Minnesota',
  ms:'Mississippi',mo:'Missouri',mt:'Montana',ne:'Nebraska',nv:'Nevada',nh:'New Hampshire',nj:'New Jersey',
  nm:'New Mexico',ny:'New York',nc:'North Carolina',nd:'North Dakota',oh:'Ohio',ok:'Oklahoma',or:'Oregon',
  pa:'Pennsylvania',ri:'Rhode Island',sc:'South Carolina',sd:'South Dakota',tn:'Tennessee',tx:'Texas',ut:'Utah',
  vt:'Vermont',va:'Virginia',wa:'Washington',wv:'West Virginia',wi:'Wisconsin',wy:'Wyoming'
};

const TEMPLATES = [
  { id: 'classic', name: 'Classic', sub: 'Default · clean, any cuisine' },
  { id: 'cantina', name: 'Cantina', sub: 'Taquerías, Mexican' },
  { id: 'chalk',   name: 'Chalkboard', sub: 'Cafés, diners, food trucks' },
  { id: 'modern',  name: 'Modern', sub: 'Cards · photo-ready' }
];

function slugify(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'restaurant';
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function money(n) {
  return typeof n === 'number' && isFinite(n) ? '$' + n.toFixed(2) : '';
}

// Pick a language from a {en, es} object, falling back to whatever exists
function tr(v, lang) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  return v[lang] || v.en || v.es || Object.values(v)[0] || '';
}

function restaurantUrl(r) {
  return `/${r.state}/${r.city_slug}/${r.slug}`;
}

module.exports = { STATES, TEMPLATES, slugify, esc, money, tr, restaurantUrl };
