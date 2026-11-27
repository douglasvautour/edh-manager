// Turns a Scryfall card object into the app's compact records.
// Shared by the data worker (bulk download) and the app (single-card fetches).
//
// Oracle record (one per unique card, shared by every printing and language):
//   id oracle_id, n name, mc mana cost, mv mana value, t type line, x rules text,
//   c colours, ci colour identity, pm mana produced, lg commander legality,
//   cmd can be a commander (1/0), pk partner kind, bg Background, doc Time Lord Doctor,
//   bs basic land, an copies allowed (-1 = any number), pt, ly, df, fs faces
// Print record (one per printing):
//   id scryfall id, s set, cn collector number, r rarity, d release date,
//   l language (absent = English), pn printed name, a artist, f flavour text,
//   b has back-face image, ni no image, g gatherer path, pr promo

// Version of the stored card data format. 2: includes tokens, emblems and art cards.
export const DATA_VERSION = 2;

// Collection-only kinds: tracked for your collection and set completion, never offered for decks.
export const EXTRA_KINDS = { token: 'Token', emblem: 'Emblem', art: 'Art card', other: 'Other extra' };
function extraKind(c) {
  if (c.layout === 'emblem' || /\bEmblem\b/.test(c.type_line || '')) return 'emblem';
  if (c.layout === 'token' || c.layout === 'double_faced_token' || c.set_type === 'token') return 'token';
  if (c.layout === 'art_series') return 'art';
  if (['vanguard', 'scheme', 'planar'].includes(c.layout) || c.set_type === 'minigame') return 'other';
  return '';
}
const RARITY = { common: 'c', uncommon: 'u', rare: 'r', mythic: 'm', special: 's', bonus: 'b' };
const NUMBER_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const WUBRG = 'WUBRGC';

function ordered(list) {
  return (list || []).slice().sort((a, b) => WUBRG.indexOf(a) - WUBRG.indexOf(b)).join('');
}

function partnerKind(text) {
  let m;
  if ((m = /(?:^|\n)Partner with ([^\n(]+)/.exec(text))) return 'w:' + m[1].trim();
  if ((m = /(?:^|\n)Partner\s*[—-]\s*([^\n(]+)/.exec(text))) return 'p:' + m[1].trim();
  if (/(?:^|\n)Partner(?:\s*\(|\s*$|\n)/.test(text)) return 'p';
  if (/(?:^|\n)Friends forever/.test(text)) return 'ff';
  if (/(?:^|\n)Choose a Background/.test(text)) return 'cb';
  if (/(?:^|\n)Doctor's companion/.test(text)) return 'dc';
  return '';
}

export function convertCard(c) {
  if (!c || c.object !== 'card') return null;
  if (c.digital) return null;
  const kind = extraKind(c);
  const faces = Array.isArray(c.card_faces) && c.card_faces.length ? c.card_faces : null;
  const baseOid = c.oracle_id || (faces && faces[0].oracle_id);
  // Extras get their own id space so they can never merge with a real card of the same name.
  const oid = kind ? 'x:' + (baseOid || c.layout + ':' + c.name) : baseOid;
  if (!oid) return null;

  const joinFaces = (key, sep) => faces ? faces.map(f => f[key] || '').filter(Boolean).join(sep) : '';
  const manaCost = (c.mana_cost != null && c.mana_cost !== '') ? c.mana_cost : joinFaces('mana_cost', ' // ');
  const typeLine = c.type_line || joinFaces('type_line', ' // ');
  const text = c.oracle_text != null ? c.oracle_text : (faces ? faces.map(f => f.oracle_text || '').join('\n\n') : '');
  const colors = c.colors || (faces ? [...new Set(faces.flatMap(f => f.colors || []))] : []);
  const frontType = faces ? (faces[0].type_line || typeLine) : typeLine;

  const o = {
    id: oid,
    n: c.name,
    mc: manaCost || '',
    mv: c.cmc != null ? c.cmc : (faces && faces[0].cmc) || 0,
    t: typeLine || '',
    x: text || '',
    c: ordered(colors),
    ci: ordered(c.color_identity),
    pm: ordered(c.produced_mana),
    lg: (c.legalities && c.legalities.commander) || 'not_legal',
  };
  if (c.power != null) o.pt = c.power + '/' + c.toughness;
  if (c.loyalty != null) o.ly = c.loyalty;
  if (c.defense != null) o.df = c.defense;
  if (faces && faces.length > 1) {
    o.fs = faces.map(f => {
      const face = { n: f.name, mc: f.mana_cost || '', t: f.type_line || '', x: f.oracle_text || '' };
      if (f.power != null) face.pt = f.power + '/' + f.toughness;
      if (f.loyalty != null) face.ly = f.loyalty;
      if (f.defense != null) face.df = f.defense;
      return face;
    });
  }
  if (!kind && /\bBasic\b/.test(frontType) && /\bLand\b/.test(frontType)) o.bs = 1;
  if (/A deck can have any number of cards named/i.test(text)) o.an = -1;
  else {
    const m = /A deck can have up to (\w+) cards named/i.exec(text);
    if (m) o.an = NUMBER_WORDS[m[1].toLowerCase()] || parseInt(m[1], 10) || 1;
  }
  const legendary = /\bLegendary\b/.test(frontType);
  // Local rule; replaced by Scryfall's own "is:commander" list when it can be fetched.
  o.cmd = ((legendary && /\bCreature\b/.test(frontType)) || /can be your commander/i.test(text)) ? 1 : 0;
  if (kind) { o.xo = kind; o.cmd = 0; }
  const pk = kind ? '' : partnerKind(text);
  if (pk) o.pk = pk;
  if (/\bBackground\b/.test(frontType)) o.bg = 1;
  if (/Time Lord Doctor/.test(frontType)) o.doc = 1;

  const p = {
    id: c.id,
    s: c.set,
    cn: c.collector_number,
    r: RARITY[c.rarity] || 's',
    d: c.released_at || '',
  };
  if (c.lang && c.lang !== 'en') {
    p.l = c.lang;
    const pn = c.printed_name || (faces && faces.map(f => f.printed_name || f.name).join(' // '));
    if (pn && pn !== c.name) p.pn = pn;
  }
  const artist = c.artist || (faces && faces[0].artist);
  if (artist) p.a = artist;
  const flavor = c.flavor_text || joinFaces('flavor_text', '\n');
  if (flavor) p.f = flavor;
  if (!c.image_uris && faces && faces[1] && faces[1].image_uris) p.b = 1;
  if (c.image_status === 'missing' || (!c.image_uris && !(faces && faces[0].image_uris))) p.ni = 1;
  const g = c.related_uris && c.related_uris.gatherer;
  if (g) p.g = g.replace('https://gatherer.wizards.com/', '');
  if (c.promo) p.pr = 1;

  return { o, p, set: { code: c.set, n: c.set_name, d: c.released_at || '', t: c.set_type } };
}
