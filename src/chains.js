// National and regional chains: ZipMenu is for small, local restaurants, so the dataset importer skips these.
// Matching is on whole leading words, case and punctuation ignored: "Domino's Pizza #1234" matches "dominos".
// Add names here (one per line) and re-run the importer with --dry-run to see what changes.
const CHAINS = `
mcdonalds|burger king|wendys|taco bell|kfc|kentucky fried chicken|subway|jack in the box|carls jr|hardees|sonic drive in|sonic
in n out|five guys|whataburger|culvers|a and w|a&w|dairy queen|arbys|popeyes|chick fil a|raising canes|wingstop|buffalo wild wings
zaxbys|bojangles|el pollo loco|del taco|chipotle|qdoba|moes southwest|panda express|pei wei|p f changs|panera|jimmy johns
jersey mikes|firehouse subs|quiznos|potbelly|which wich|blimpie|schlotzskys|dominos|pizza hut|papa johns|papa murphys|little caesars
round table pizza|mod pizza|blaze pizza|cicis|marcos pizza|hungry howies|jets pizza|godfathers pizza|pietros pizza|straw hat pizza
starbucks|dutch bros|dunkin|tim hortons|peets coffee|caribou coffee|biggby|scooters coffee|human bean|7 brew|black rock coffee
krispy kreme|tropical smoothie|jamba|smoothie king|baskin robbins|cold stone|menchies|yogurtland|orange julius|cinnabon|auntie annes
dennys|ihop|perkins|shoneys|waffle house|cracker barrel|bob evans|village inn|shari's|sharis|elmers|black bear diner|biscuitville
applebees|chilis|tgi fridays|ruby tuesday|outback steakhouse|longhorn steakhouse|texas roadhouse|red robin|olive garden|red lobster
bjs restaurant|cheesecake factory|buffalo wild|hooters|twin peaks|famous daves|logans roadhouse|lone star steakhouse|golden corral|hometown buffet
old country buffet|sizzler|ponderosa|fire mountain|claim jumper|marie callenders|coco's|cocos|chuck e cheese|dave and busters
benihana|yard house|hibachi grill|mongolian grill|genghis grill|noodles and company|noodles & company|cafe rio|costa vida|taco time
taco johns|taco bueno|rubios|baja fresh|wahoos|el torito|chevys|on the border|abuelos|garcias|ivars|ivar's|skippers|captain d|long john silvers
arthur treachers|dairy freeze|freddys frozen custard|shake shack|smashburger|habit burger|burgerville|fatburger|steak n shake|checkers|rallys
krystal|white castle|church's chicken|churchs chicken|pollo campero|golden chick|slim chickens|dave's hot chicken|daves hot chicken
nothing bundt cakes|crumbl|insomnia cookies|great american cookies|mrs fields|pretzelmaker|wetzels pretzels|rocky mountain chocolate|see's candies
sweetgreen|cava|mod super fast|chopt|salad and go|panda inn|teriyaki madness|yoshinoya|sarku japan|hot dog on a stick|nathans famous
`.split(/\n|\|/).map(s => s.trim()).filter(Boolean);

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '');
const words = CHAINS.map(norm).filter(Boolean).map(c => c.split(' '));
const byFirst = new Map();
for (const w of words) { const k = w[0]; (byFirst.get(k) || byFirst.set(k, []).get(k)).push(w); }

// true when the name starts with a known chain's words
function isChain(name) {
  const n = norm(name).split(' ');
  return (byFirst.get(n[0]) || []).some(c => c.every((w, i) => n[i] === w));
}

module.exports = { isChain, norm, CHAINS };
