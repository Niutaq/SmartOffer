export const categoryTerms = Object.freeze({
  tile_adhesive: ['klej', 'plytek'],
  grout: ['fuga'],
  paint: ['farba'],
  primer: ['grunt'],
  insulation: ['plyta', 'izolacyjna'],
});

const locationPatterns = {
  outdoor: /\b(balkon\w*|taras\w*|elewacj\w*|zewnatrz|zewnetrzn\w*|ogrod\w*|outdoor|outside|balcony|patio)\b/,
  indoor: /\b(wewnatrz|wnetrz\w*|wewnetrzn\w*|lazien\w*|kuchn\w*|salon\w*|pokoj\w*|pokoju|rooms?|indoor|indoors|bathroom|kitchen|bedroom|hallway)\b/,
};
export const needsApplication = new Set(['tile_adhesive', 'grout', 'paint']);
const categoryPatterns = {
  grout: /\b(fug\w*|spoin\w*|szczelin\w*|grout)\b/,
  primer: /\b(grunt\w*|primer|przygotow\w+.{0,70}(?:malow\w*|farb\w*))\b/,
  paint: /\b(farb\w*|(?:po|od|prze)?mal(?:ow|uj)\w*|odswiez\w*\s+(?:kolor|scian\w*)|paint\w*)\b/,
  tile_adhesive: /\b(klej\w*|przykle\w*|wykle\w*|odpad\w*|odkle\w*|poloz\w*|uloz\w*|uklad\w*|lay|attach|fix)\b/,
  insulation: /\b(ociepl\w*|izolacj\w*|izolacyjn\w*|insulat\w*)\b/,
};
const tileCue = /\b(plyt(?:k|e)[a-z]*|gres\w*|kafel\w*|kafl\w*|tiles?)\b/;
const budgetPattern = /\b(?:do|maks(?:ymalnie)?|max|najwyzej|under|up to|budzet(?: do)?)\s+(\d{1,7}(?:[.,]\d{1,2})?)(?![\d.,-])(?:\s*(?:zl|pln)\b)?\b/;
const unsupported = /\b(hydroizol\w*|membran\w*|uszczeln\w*|certyfikat\w*|atest\w*|wodoodporn\w*|wodoszczeln\w*|drewno|drewnian\w*|metal\w*|siliko\w*|cement\w*|bruzd\w*|szpachl\w*|tapet\w*|waterproof\w*)\b/;
// Room area like "3m x 5m" / "15 m2" is project context, not a hard product constraint.
const tooSpecific = /\b\d+(?:[.,]\d+)?\s*(?:mm|cm|kg|%)\b/;
const requiredFeature = /\b(?:musi|musza|koniecznie|obowiazkowo|wymagam|must|mandatory)\b/;
const exclusion = /\b(?:bez|without|nie chce|nie potrzebuje|nie do|not for)\b/;
const refinement = /\b(taniej|tansz\w*|jednak|zamiast|za to|moze do|a cos|under|instead|cheaper|less expensive)\b/;
const cheaper = /\b(taniej|tansz\w*|cheaper|less expensive)\b/;
const wallSurface = /\b(pokoj\w*|scian\w*|sufit\w*|salon\w*|kuchn\w*|lazien\w*|wnetrz\w*|room|wall\w*|ceiling)\b/;
const floorOrIndustrial = /\b(beton\w*|garaz\w*|hala\w*|podlog\w*|posadzk\w*|antypo\w*|podjazd\w*|warehouse|garage|concrete|floor\w*)\b/;
const writtenPrices = {
  dwudziestu: 20, dwadziescia: 20, trzydziestu: 30, trzydziesci: 30,
  czterdziestu: 40, czterdziesci: 40, piecdziesieciu: 50, piecdziesiat: 50,
  szescdziesieciu: 60, szescdziesiat: 60, siedemdziesieciu: 70, siedemdziesiat: 70,
  osiemdziesieciu: 80, osiemdziesiat: 80, dziewiecdziesieciu: 90, dziewiecdziesiat: 90,
  stu: 100, sto: 100,
};

function priceFor(message) {
  const numeric = message.match(budgetPattern) ??
    message.match(/^(\d{1,7}(?:[.,]\d{1,2})?)\s*(?:zl|pln|zlot\w*)[?.! ]*$/);
  if (numeric) return Math.round(Number(numeric[1].replace(',', '.')) * 100);
  const written = message.match(/\b(?:do|maksymalnie|najwyzej) ([a-z]+) (?:zl|zlot\w*)\b/)?.[1];
  return written && Object.hasOwn(writtenPrices, written) ? writtenPrices[written] * 100 : null;
}

export function factsFrom(message) {
  const outside = locationPatterns.outdoor.test(message);
  const inside = locationPatterns.indoor.test(message);
  let mentioned = Object.entries(categoryPatterns).filter(([category, pattern]) =>
    pattern.test(message) && (category !== 'tile_adhesive' || tileCue.test(message) ||
      /\b(klej\w*|adhesive|glue)\b/.test(message)));
  if (/\bprzygotow\w+.{0,70}(?:malow\w*|farb\w*)\b/.test(message) &&
      mentioned.some(([category]) => category === 'primer')) {
    mentioned = mentioned.filter(([category]) => category !== 'paint');
  }
  const category = mentioned.length === 1 ? mentioned[0][0] : null;
  const budget = priceFor(message);
  return {
    application: outside === inside ? null : outside ? 'outdoor' : 'indoor',
    ambiguousApplication: inside && outside,
    category,
    ambiguousCategory: mentioned.length > 1,
    budget,
    unknownBudget: budget === null && /\b(?:do|maks(?:ymalnie)?|max|najwyzej|under|up to|budzet(?: do)?)\s+[-\d]|\b(?:zl|pln|zlot\w*)\b/.test(message),
    unsupported: unsupported.test(message),
    technical: tooSpecific.test(message) || requiredFeature.test(message) || exclusion.test(message),
    productMention: tileCue.test(message),
    refinement: refinement.test(message),
    cheaper: cheaper.test(message),
    wallSurface: wallSurface.test(message),
    floorOrIndustrial: floorOrIndustrial.test(message),
  };
}

/** Catalog tokens to drop for mismatched surfaces (general, not SKU-specific). */
export function catalogExclusions(category, facts) {
  // Prefer exact floor/industrial tokens. Prefix "beton" would also kill wall paints
  // whose descriptions mention concrete substrates (betonowe/beton).
  if (category === 'paint' && facts.wallSurface && !facts.floorOrIndustrial) {
    return ['antyposlizgowa', 'betonu', 'betonowych', 'posadzk', 'garaz'];
  }
  return [];
}

/** Extra FTS terms that steer wall-paint searches toward ścian/sufit hits. */
export function catalogPreferTerms(category, facts) {
  if (category === 'paint' && facts.wallSurface && !facts.floorOrIndustrial) return ['scian'];
  return [];
}

export function resolveNeeds(facts, state, modelPlan = null) {
  if (facts.unsupported || facts.technical) return { action: 'unsupported' };
  if (facts.ambiguousCategory) return { action: 'ask_surface' };
  if (facts.unknownBudget || (facts.budget !== null && (facts.budget < 1 || facts.budget > 100_000_000))) {
    return { action: 'ask_budget' };
  }
  const pending = state.pending ?? {};
  const previous = state.criteria;
  const canContinuePending = !facts.category || !pending.category || facts.category === pending.category;
  const saved = canContinuePending ? pending : {};
  const modelCategory = modelPlan?.category && Object.hasOwn(categoryTerms, modelPlan.category)
    ? modelPlan.category : null;
  const reusing = !facts.category && !state.pending && previous &&
    (facts.application || facts.budget !== null || facts.refinement);
  const category = facts.category ?? saved.category ?? (reusing ? previous.category ?? null : modelCategory);
  const application = facts.ambiguousApplication ? null : facts.application ??
    saved.application ?? (reusing ? previous.application : null);
  let maxPriceCents = facts.budget ?? saved.maxPriceCents ?? (reusing ? previous.maxPriceCents : null);
  if (reusing && facts.cheaper && facts.budget === null) {
    const products = state.products ?? [];
    const reference = products.find((product) => product.sku === state.selectedSku) ??
      (products.length === 1 ? products[0] : null);
    const price = reference?.price;
    if (typeof price !== 'string' || !/^\d{1,8}(?:\.\d{1,2})?$/.test(price)) return { action: 'ask_budget' };
    const ceiling = Math.round(Number(price) * 100) - 1;
    if (ceiling < 1) return { action: 'ask_budget' };
    maxPriceCents = Math.min(maxPriceCents ?? ceiling, ceiling);
  }
  const next = { category, application, maxPriceCents };
  if (modelPlan?.action === 'unsupported') return { action: 'unsupported' };
  if (facts.ambiguousApplication) return { action: 'ask_application', pending: next };
  if (modelPlan && ['ask_goal', 'ask_surface', 'ask_product', 'greet', 'thanks'].includes(modelPlan.action) &&
      !facts.category && !saved.category && !reusing) {
    return { action: modelPlan.action, pending: ['greet', 'thanks'].includes(modelPlan.action) ? undefined : next };
  }
  if (reusing) {
    if (!facts.application && facts.budget === null && !facts.cheaper) return { action: 'ask_budget' };
    return { action: 'search', criteria: { ...previous, application, maxPriceCents }, refinement: true };
  }
  if (category) {
    if (!application && needsApplication.has(category)) return { action: 'ask_application', pending: next };
    return {
      action: 'search',
      criteria: { terms: categoryTerms[category], sku: null, application, maxPriceCents, category },
    };
  }
  const action = modelPlan && modelPlan.action !== 'search' ? modelPlan.action :
    application || facts.productMention ? 'ask_surface' : 'ask_goal';
  return { action, pending: next };
}
