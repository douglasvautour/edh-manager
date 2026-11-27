// Links to EDHREC pages for cards and commanders.
function slug(name) {
  return name.split(' // ')[0].toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['’,.!?:"]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
export function edhrecCardUrl(o) { return 'https://edhrec.com/cards/' + slug(o.n); }
export function edhrecCommanderUrl(cmdOracles) {
  return 'https://edhrec.com/commanders/' + cmdOracles.map(o => slug(o.n)).sort().join('-');
}
