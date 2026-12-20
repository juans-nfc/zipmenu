// Reads menu photos with Claude vision and returns ZipMenu menu JSON.
const crypto = require('crypto');
const sharp = require('sharp');

const BI = { type: 'object', description: 'Same text in English and Spanish', properties: { en: { type: 'string' }, es: { type: 'string' } }, required: ['en', 'es'] };

const MENU_TOOL = {
  name: 'save_menu',
  description: 'Save the structured contents of the restaurant menu shown in the photos.',
  input_schema: {
    type: 'object',
    properties: {
      is_menu: { type: 'boolean', description: 'false if the photos are not a restaurant menu' },
      source_language: { type: 'string', description: 'ISO code of the language printed on the menu, e.g. en, es' },
      restaurant: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Restaurant name as printed (often the logo); empty if not shown' },
          phone: { type: 'string', description: 'Main phone, formatted (509) 555-0142' },
          address: { type: 'string', description: 'Street address only, e.g. "123 N Wenatchee Ave"' },
          city: { type: 'string' },
          state: { type: 'string', description: 'Two-letter US state code, e.g. WA' },
          zip: { type: 'string', description: '5-digit ZIP code' },
          website: { type: 'string' },
          cuisine: { type: 'string', description: 'One or two words, e.g. Mexican, Thai, Diner, Pizza, Coffee' },
          tagline: BI,
          hours: BI
        }
      },
      sections: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            name: BI,
            note: BI,
            items: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: BI,
                  desc: BI,
                  price: { type: ['number', 'null'], description: 'Single price as a number, or null' },
                  price_text: { type: 'string', description: 'Use when price is not one number: "S 8 / L 12", "Market price"' },
                  options: BI,
                  tags: { type: 'array', items: { type: 'string', enum: ['spicy', 'veg', 'vegan', 'gf', 'new', 'popular'] } }
                },
                required: ['name']
              }
            }
          },
          required: ['name', 'items']
        }
      },
      warnings: { type: 'array', items: { type: 'string' }, description: 'Anything unreadable or uncertain, in English' }
    },
    required: ['is_menu', 'sections']
  }
};

const PROMPT = `The content above is one restaurant's menu: photos, PDF pages and/or text copied from the restaurant's website. Transcribe the whole food and drink menu by calling the save_menu tool exactly once. Do not answer in text.
- Website text also contains navigation, events, reviews and other non-menu text: ignore all of that.
- If there are several menus (breakfast, lunch, dinner, drinks), keep them all, and start each section name with the menu name, e.g. "Dinner – Pasta".

Rules:
- Look everywhere (header, logo, footer, back page, stamps, stickers) for the restaurant's name, street address, city, state, ZIP, phone, website and hours, and put them in restaurant. Leave a field empty when it is not printed; never guess.
- Keep every section and item, in printed order. Do not invent items, prices or descriptions.
- Give every text field in both English ("en") and Spanish ("es"). Keep the printed wording in its own language and translate it into the other. Proper dish names (Al Pastor, Pad Thai, Pho) stay as printed in both.
- Leave a text field's "en" and "es" empty when the menu shows nothing for it. Do not write placeholder text.
- price is a number in dollars (8.5, not "$8.50"). If an item has sizes or several prices, put them in price_text and set price to the lowest one.
- Options/add-ons printed under an item (choice of meat, + cheese $1) go in that item's options.
- Tags only when the menu marks them (chili icon, "V", "GF", etc).
- List any part you could not read in warnings.`;

async function prepareImage(buf) {
  return sharp(buf, { failOn: 'none' })
    .rotate() // honor phone EXIF orientation
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 85 })
    .toBuffer();
}

function addIds(menu) {
  let n = 0;
  for (const s of menu.sections || []) {
    s.id = s.id || 's' + (++n);
    for (const it of s.items || []) it.id = it.id || crypto.randomBytes(4).toString('hex');
  }
  return menu;
}

// input: array of JPEG buffers (photo uploads), or { images: [buf], pdfs: [buf], texts: [{url, text}] } (web import)
async function extractMenu(input) {
  if (process.env.MOCK_EXTRACT === '1') return { menu: addIds(sampleMenu()), usage: { input_tokens: 0, output_tokens: 0 }, model: 'mock' };
  const src = Array.isArray(input) ? { images: input, pdfs: [], texts: [] } : input;

  const Anthropic = require('@anthropic-ai/sdk');
  const client = new Anthropic(); // reads ANTHROPIC_API_KEY
  const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

  const content = [
    ...(src.pdfs || []).map(b => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b.toString('base64') } })),
    ...(src.images || []).map(b => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b.toString('base64') } })),
    ...(src.texts || []).map(t => ({ type: 'text', text: `Text copied from ${t.url}:\n\n${t.text}` })),
    { type: 'text', text: PROMPT }
  ];

  // Streamed, because a long bilingual menu takes minutes and the SDK refuses long non-streamed requests.
  const ask = max_tokens => client.messages.stream({
    model,
    max_tokens,
    tools: [MENU_TOOL],
    // Some models refuse a forced tool_choice, so let the model choose; the prompt requires save_menu.
    tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content }]
  }).finalMessage();

  const FIRST = +process.env.EXTRACT_MAX_TOKENS || 32000;
  const RETRY = +process.env.EXTRACT_RETRY_MAX_TOKENS || 64000;
  let res = await ask(FIRST);
  const usage = { input_tokens: res.usage?.input_tokens || 0, output_tokens: res.usage?.output_tokens || 0 };
  // A tool call cut off at the limit is incomplete and must not be used: ask again with more room.
  if (res.stop_reason === 'max_tokens' && RETRY > FIRST) {
    try {
      res = await ask(RETRY);
      usage.input_tokens += res.usage?.input_tokens || 0; usage.output_tokens += res.usage?.output_tokens || 0;
    } catch (e) { console.warn('extract retry with more tokens failed:', e.status || '', e.message); }
  }
  if (res.stop_reason === 'max_tokens') throw new MenuTooLongError();

  const call = res.content.find(c => c.type === 'tool_use' && c.name === 'save_menu');
  const menu = call ? call.input : jsonFromText(res.content.filter(c => c.type === 'text').map(c => c.text).join('\n'));
  if (!menu) throw new Error('The AI did not return a menu (stop_reason: ' + res.stop_reason + ').');
  return { menu: addIds(menu), usage, model };
}

class MenuTooLongError extends Error { constructor() { super('The menu is too long to read in one pass.'); this.tooLong = true; } }

// Fallback when the model answers in text: take the largest {...} block that parses
function jsonFromText(t) {
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { const o = JSON.parse(t.slice(a, b + 1)); return Array.isArray(o.sections) ? o : null; } catch { return null; }
}

function sampleMenu() {
  return {
    is_menu: true, source_language: 'es',
    restaurant: {
      name: 'Taquería La Fogata', phone: '(509) 555-0142', address: '123 Example Ave', city: 'Wenatchee', state: 'WA', zip: '98801',
      website: 'lafogata.example.com', cuisine: 'Mexican',
      tagline: { en: 'Street tacos & family recipes', es: 'Tacos de la calle y recetas de familia' },
      hours: { en: 'Mon–Sat 10am–9pm', es: 'Lun–Sáb 10am–9pm' }
    },
    sections: [
      { name: { en: 'Tacos', es: 'Tacos' }, note: { en: 'Corn tortillas, onion, cilantro', es: 'Tortilla de maíz, cebolla, cilantro' }, items: [
        { name: { en: 'Al Pastor', es: 'Al Pastor' }, desc: { en: 'Marinated pork, pineapple', es: 'Cerdo adobado con piña' }, price: 2.75, tags: ['spicy'] },
        { name: { en: 'Carne Asada', es: 'Carne Asada' }, desc: { en: 'Grilled steak', es: 'Bistec a la parrilla' }, price: 3 },
        { name: { en: 'Nopales', es: 'Nopales' }, desc: { en: 'Grilled cactus, queso fresco', es: 'Nopal asado, queso fresco' }, price: 2.5, tags: ['veg'] }
      ] },
      { name: { en: 'Drinks', es: 'Bebidas' }, items: [
        { name: { en: 'Horchata', es: 'Horchata' }, price: null, price_text: 'M 3.50 / L 4.50' },
        { name: { en: 'Mexican Coke', es: 'Coca de Vidrio' }, price: 3.75 }
      ] }
    ],
    warnings: ['Sample data (MOCK_EXTRACT=1)']
  };
}

module.exports = { extractMenu, prepareImage, addIds, MenuTooLongError };
