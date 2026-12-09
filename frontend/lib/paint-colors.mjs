// These are language variants of colors, independent of the products stocked.
const suffix = '(?:a|e|y|o|ej|ym|ego|ych|ymi)?';
const colors = Object.entries({
  biala: 'bial' + suffix + '|biel|white',
  bezowa: 'bezow' + suffix + '|beige',
  szara: 'szar' + suffix + '|szarosc|gr[ae]y',
  czarna: 'czarn' + suffix + '|czern|black',
  kremowa: 'kremow' + suffix + '|cream',
  czerwona: 'czerwon' + suffix + '|czerwien|red',
  zielona: 'zielon' + suffix + '|zielen|green',
  niebieska: 'niebiesk(?:a|i|ie|o|iej|im|iego|ich|imi)?|blue',
  zolta: 'zolt' + suffix + '|zolc|yellow',
  brazowa: 'brazow' + suffix + '|braz|brown',
  rozowa: 'rozow' + suffix + '|pink',
  fioletowa: 'fioletow' + suffix + '|purple|violet',
  pomaranczowa: 'pomaranczow' + suffix + '|orange',
  granatowa: 'granatow' + suffix + '|navy',
  turkusowa: 'turkusow' + suffix + '|turkus|turquoise',
  oliwkowa: 'oliwkow' + suffix + '|olive',
  grafitowa: 'grafitow' + suffix + '|grafit|charcoal',
  fuksjowa: 'fuksjow' + suffix + '|fuksja|fuchsia',
  jasnobezowa: 'jasnobezow' + suffix + '|jasn[ayoe] bezow' + suffix,
  ciemnobezowa: 'ciemnobezow' + suffix + '|ciemn[ayoe] bezow' + suffix,
}).map(([name, variants]) => [name, new RegExp(`\\b(?:${variants})\\b`)]);

export function paintColors(text) {
  const normalized = text.toLowerCase().replace(/(?<!\p{L})beż(?!\p{L})/gu, 'bezowy').replaceAll('ł', 'l')
    .normalize('NFD').replace(/\p{M}/gu, '');
  const found = colors.filter(([, pattern]) => pattern.test(normalized)).map(([name]) => name);
  return found.includes('jasnobezowa') || found.includes('ciemnobezowa')
    ? found.filter((name) => name !== 'bezowa') : found;
}

export function isPaintColorTerm(term) {
  return colors.some(([name]) => name === term);
}
