/** Catalog units stay Polish in storage; localize only for customer-facing EN UI. */
const englishUnits = new Map(Object.entries({
  'szt.': 'pcs',
  szt: 'pcs',
  sztuki: 'pcs',
  sztuk: 'pcs',
  worek: 'bag',
  worki: 'bags',
  workow: 'bags',
  'opak.': 'pack',
  opak: 'pack',
  opakowanie: 'pack',
  opakowania: 'packs',
  litr: 'l',
  litry: 'l',
  litrow: 'l',
}));

export function displayUnit(unit, lang = 'pl') {
  if (typeof unit !== 'string' || !unit) return unit;
  if (lang !== 'en') return unit;
  return englishUnits.get(unit) ?? englishUnits.get(unit.toLowerCase()) ?? unit;
}
