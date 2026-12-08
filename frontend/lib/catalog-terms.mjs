// The search RPC accepts plain terms only. This list contains conversational
// words, so adding a product never requires adding it to a dictionary here.
const filler = new Set((
  'a albo and czy cos czegos daj dla do for i idioto in jest jakie jakies jaki jakiego je jeszcze juz lub ' +
  'macie masz mi mnie my na potrzebuje prosze przeciez sie sklep sklepie swoj szukam ' +
  'ta te tego ten tej to tylko u w waszym wewnatrz wewnetrzny z zewnatrz ' +
  'catalog from have me of please shop some the this you your'
).split(' '));
const budgetPhrase = /\b(?:(?:w budzecie|budzet(?: do)?|do|maks(?:ymalnie)?|max|najwyzej|under|up to)\s+\d+(?:[.,]\d+)?(?:\s*(?:zl|pln|zlot\w*))?|(?:\d+(?:[.,]\d+)?|[a-z]+)\s+(?:zl|pln|zlot\w*))\b/g;
const application = /\b(?:wewnatrz|zewnatrz|wewnetrzn\w*|zewnetrzn\w*|indoors?|outdoors?|inside|outside)\b/g;

export function checkedCatalogTerms(text) {
  if (typeof text !== 'string' || text.length > 500) return [];
  const normalized = text.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');
  const words = normalized.replace(budgetPhrase, '').replace(application, '').match(/[a-z0-9]+/g) ?? [];
  const terms = [...new Set(words.filter((word) => word.length >= 2 && !filler.has(word)))];
  return terms.length <= 10 && terms.every((term) => term.length <= 40) ? terms : [];
}

export function polishTermVariants(terms) {
  // Retry exact matches for simple nominal endings, never unbounded prefixes.
  return terms.map((term) => {
    if (/(?:ow|on|an|ast)ego$/.test(term)) return term.slice(0, -3) + 'y';
    if (/(?:ow|on|an|ast)[ae]$/.test(term)) return term.slice(0, -1) + 'y';
    if (/(?:ow|on|an|ast)y$/.test(term)) return term;
    return /^[a-z]{4,}[ayu]$/.test(term) ? term.slice(0, -1) : term;
  });
}
