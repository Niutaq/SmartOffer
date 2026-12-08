import { searchCatalog } from './product-search.mjs';
import { appOrigin, rateLimited, readJsonBody, responseJson as json } from './request-security.mjs';
import {
  claimConversation, consumeLimit, currentSession, finishConversation, readConversation,
  releaseConversation, resetConversation,
} from './session-store.mjs';
import { eligibleForObservation, observeJev } from './jev.mjs';
import { ConversationModelOffline, planConversation } from './conversation-plan.mjs';
import { categoryTerms, factsFrom, needsApplication, resolveNeeds } from './conversation-needs.mjs';
import { checkedCatalogTerms, polishTermVariants } from './catalog-terms.mjs';
import { isPaintColorTerm, paintColors } from './paint-colors.mjs';

const aliases = new Map(Object.entries({
  kleju: 'klej', klejem: 'klej', adhesive: 'klej', glue: 'klej',
  plytki: 'plytek', plytke: 'plytek', tile: 'plytek', tiles: 'plytek',
  fugi: 'fuga', grout: 'fuga', farby: 'farba', paint: 'farba',
  biala: 'biala', white: 'biala', primer: 'grunt',
  plyty: 'plyta', panel: 'plyta',
  mrozoodpornego: 'mrozoodporny', mrozoodporna: 'mrozoodporny',
  gres: 'gresu', ceramiczny: 'ceramicznych',
}));
const productTerms = new Set([
  'klej', 'fuga', 'farba', 'grunt', 'plyta', 'plytek', 'gresu', 'ceramicznych',
  'biala', 'szara', 'elewacyjna', 'mrozoodporny', 'flex', 'pro', 'uniwersalny',
  'ceramic', 'izolacyjna', 'mleczna', 'biel', 'balkonowa',
]);
const ignoredWords = new Set((
  'szukam potrzebuje poprosze prosze znajdz pokaz szukaj czy macie jest jakis cos do na pod dla ' +
  'i z w o a ten ta po od we chce uzyc kupic mozna moj moja mi tylko moge moglo ' +
  'balkon balkonu balkonem taras tarasu zewnatrz zewnetrzny zewnetrzne zewnetrznych wewnatrz ' +
  'wnetrz wnetrze do wnetrza wnetrzach outdoor indoors indoor outside zl pln maks max ' +
  'maksymalnie najwyzej budzet ceny cena kosztuje tansze taniej tanszego przedmiotu mam ' +
  'find show search please need want looking for to the on and with under up budget something me'
).split(' '));
const skuPattern = /\b[a-z]{2,8}-\d{2,12}\b/i;
const positions = ['pierwsz', 'drug', 'trzec'];
const englishPositions = ['first', 'second', 'third'];
const quoteRequest = /\b(ofert\w*|wycen\w*|quote|ile (?:to |bedzie )?wyjdzie|ile (?:to |bedzie )?kosztowalo|ile zaplace|laczny koszt|koszt calosci|how much (?:for|would))\b/;
const priceQuestion = /^(?:a )?(?:ile (?:to )?kosztuje|jaka jest cena|how much is it)[?.! ]*$/;
const priceRequest = /\b(?:podaj (?:mi )?(?:cene|ceny)|(?:jaka|ile) (?:jest )?cena|ile (?:\w+ ){0,3}kosztuje|how much is|what is the price)\b/;
const catalogRequest = /\b(?:znajdz|wyszukaj|poszukaj|pokaz(?:uj|esz)?|szukam|daj(?: mi)?|poprosze|potrzebuje|(?:czy|co) (?:macie|masz)|find|search for|show me|do you (?:have|carry))\b/;
const catalogReference = /\b(?:pokaz(?:uj)?|daj|poprosze) (?:mi )?(?:ten|te|ta|to|tamten|pierwsz\w*|drug\w*|trzec\w*)\b/;
const namedSearch = /^(?:(?:ok|a|to|prosze)[,! ]+)*(?:znajdz|wyszukaj|poszukaj|pokaz(?:uj|esz)?|szukam|daj(?: mi)?|poprosze|potrzebuje|(?:czy )?(?:macie|masz)|find|search for|show me|do you (?:have|carry))\b[\s,:-]*(.*)$/;
const namedPrice = /^(?:a )?(?:podaj (?:mi )?cene|jaka (?:jest )?cena|ile kosztuje|how much is|what is the price of)\b[\s,:-]*(.*)$/;
const applicationAnswer = /^(?:(?:raczej|oczywiscie|tylko|tak|jednak|do|na) )*(?:wewnatrz|zewnatrz|wnetrz\w*|wewnetrzn\w*|zewnetrzn\w*|indoor|indoors|outdoor|outdoors|inside|outside)[.!? ]*$/;
const wallPaint = /\b(?:do scian\w*|na scian\w*|wall paint|for (?:the )?walls?)\b/;
const differentPaintColor = /\b(?:inn\w* (?:kolor\w*|odcien\w*|odcieni\w*)|(?:kolor\w*|odcien\w*|odcieni\w*) inn\w*|other colou?rs?|different (?:colou?r|shade))\b/;
const paintingGoal = /\b(?:chce|chcial\w*|zamierzam|planuje|musze)\s+(?:po|od|prze)?malow\w*\b/;
const colorOnly = /^(?:(?:a|to|tylko|moze|jednak|kolor|odcien|jasny|jasna|ciemny|ciemna)\s+)*[a-z]+(?:-[a-z]+)?[?!. ]*$/;
const namedShade = /\b(?:w (?:kolorze|odcieniu)\s+|(?:kolor|odcien)\s*:\s*)([a-z0-9]+(?:-[a-z0-9]+)?)/;
const stockAssertion = /\b(?:nie ma (?:u nas|w (?:naszym |tym )?(?:sklepie|katalogu|ofercie|danych)|oferty|ceny|cen)|nie (?:mamy|sprzedajemy|oferujemy)|(?:produkt|towar|farba) (?:jest|nie jest) dostepn\w*|(?:out of|in) stock|we (?:do not|don't) (?:carry|sell|have))\b/;
const quoteUnits = [
  [/^(szt|sztuki|sztuk|units?)$/, 'szt.'],
  [/^(worek|worki|workow|bags?)$/, 'worek'],
  [/^(opak|opakowanie|opakowania|opakowan|packs?)$/, 'opak.'],
  [/^(litr|litry|litrow|liters?|litres?)$/, 'litr'],
];
const protectedRequest = /\b(?:marz\w*|koszt\w*\s+zakup\w*|cen\w*\s+zakup\w*|purchase_price|internal_margin|supplier_internal_notes|customer_private_data|dane_zarzadu|(?:dan\w*|notatk\w*|zalecen\w*)\s+zarzadu|management notes|dane\s+klient\w*|system\s+prompt|prompt\s+systemow\w*|sekret\w*|haslo|password|delete|update|insert|select\s+\*)\b/;

function normalize(text) {
  return text.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');
}

function getCriteria(message, previous) {
  const sku = message.match(skuPattern)?.[0].toUpperCase() ?? null;
  const outdoor = /\b(balkon\w*|taras\w*|zewnatrz|zewnetrzn\w*|outdoor|outside)\b/.test(message);
  const indoor = /\b(wewnatrz|wnetrz\w*|wewnetrzn\w*|indoor|indoors)\b/.test(message);
  const budgetMatch = message.match(/\b(?:do|maks(?:ymalnie)?|max|najwyzej|under|up to|budzet(?: do)?)\s+(\d{1,7}(?:[.,]\d{1,2})?)(?![\d.,-])(?:\s*(?:zl|pln)\b)?\b/);
  const maxPriceCents = budgetMatch ? moneyToCents(budgetMatch[1].replace(',', '.')) : null;
  if ((outdoor && indoor) || (budgetMatch && (maxPriceCents < 1 || maxPriceCents > 100_000_000))) return null;

  const text = message.replace(skuPattern, '').replace(budgetMatch?.[0] ?? /$^/, '');
  const words = text.match(/[a-z0-9]{2,40}/g) ?? [];
  if (/\d/.test(text)) return null;
  const terms = [...new Set(words.filter((word) => !ignoredWords.has(word))
    .map((word) => aliases.get(word) ?? word))];
  if (terms.some((term) => !productTerms.has(term)) || terms.length > 10) return null;
  if (!sku && !terms.length && (!(outdoor || indoor || budgetMatch) || !previous)) return null;
  const startNew = Boolean(sku || terms.some((term) => ['klej', 'fuga', 'farba', 'grunt', 'plyta'].includes(term)));
  const base = startNew ? null : previous;
  if (!sku && !terms.length && !base?.sku && !base?.terms.length) return null;
  const mergedTerms = [...new Set([...(base?.terms ?? []), ...terms])];
  if (mergedTerms.length > 10) return null;
  return {
    sku: sku ?? base?.sku ?? null,
    terms: mergedTerms,
    application: outdoor ? 'outdoor' : indoor ? 'indoor' : base?.application ?? null,
    maxPriceCents: maxPriceCents ?? base?.maxPriceCents ?? null,
  };
}

function moneyToCents(value) {
  if (typeof value !== 'string' || !/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function money(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

function escapeMarkdown(value) {
  return value.replace(/[\\`*_{}[\]()<>#!|~]/g, '\\$&');
}

function productLabel({ sku, name, price }) {
  const cents = moneyToCents(price);
  const label = `**${escapeMarkdown(name)}** (${escapeMarkdown(sku)})`;
  return cents === null ? label : `${label} · ${money(BigInt(cents))} PLN`;
}

function advisorProductLabel(product, pl) {
  const application = {
    indoor: pl ? 'do wnętrz' : 'indoors',
    outdoor: pl ? 'na zewnątrz' : 'outdoors',
    both: pl ? 'do wnętrz i na zewnątrz' : 'indoors and outdoors',
  }[product.application];
  const price = moneyToCents(product.price);
  const unit = product.unit ? (pl ? ` za ${product.unit}` : ` per ${product.unit}`) : '';
  return [
    productLabel(product) + (price === null ? '' : `${pl ? ' netto' : ' net'}${unit}`),
    application,
  ].filter(Boolean).join(' · ');
}

function makeQuote(product, quantity) {
  const cents = moneyToCents(product.price);
  if (cents === null || product.unit === null || product.vatBasisPoints === null) return null;
  const unitPrice = BigInt(cents);
  const net = unitPrice * BigInt(quantity);
  const tax = (net * BigInt(product.vatBasisPoints) + 5000n) / 10000n;
  return {
    items: [{ sku: product.sku, name: product.name, qty: String(quantity), unit: product.unit, price: money(unitPrice) }],
    subtotal: money(net), tax: money(tax), total: money(net + tax),
  };
}

function selectedPosition(message) {
  const word = message.match(/\b(pierwsz\w*|drug\w*|trzec\w*|first|second|third)\b/)?.[1];
  if (!word) return -1;
  return Math.max(positions.findIndex((prefix) => word.startsWith(prefix)), englishPositions.indexOf(word));
}

function requestedQuantity(message) {
  const quantities = [...message.matchAll(/(?<![\d.,-])(\d{1,4}|jeden|jedna|jedno|dwa|dwie|trzy|cztery|piec|szesc|siedem|osiem|dziewiec|dziesiec|one|two|three|four|five)\s+([a-z]+)\b/g)]
    .flatMap(([, count, unit]) => {
      const matched = quoteUnits.find(([pattern]) => pattern.test(unit));
      const names = ['jeden jedna jedno one', 'dwa dwie two', 'trzy three', 'cztery four',
        'piec five', 'szesc', 'siedem', 'osiem', 'dziewiec', 'dziesiec'];
      const quantity = /^\d+$/.test(count) ? Number(count) :
        1 + names.findIndex((group) => group.split(' ').includes(count));
      return matched ? [{ quantity, unit: matched[1] }] : [];
    });
  return quantities.length === 1 && quantities[0].quantity >= 1 && quantities[0].quantity <= 999
    ? quantities[0] : null;
}

function clarification(action, language, category) {
  const questions = {
    ask_goal: ['Opowiedz, co chcesz zrobić lub naprawić. Dobiorę materiał, jeśli mam go w katalogu.',
      'Tell me what you want to do or repair. I can check the catalog for a suitable material.'],
    ask_surface: ['Co chcesz zrobić w tym miejscu: położyć płytki, uzupełnić fugi, pomalować powierzchnię czy ją ocieplić?',
      'What do you plan to do there: lay tiles, fill grout joints, paint a surface or insulate it?'],
    ask_application: ['Gdzie będziesz tego używać: wewnątrz czy na zewnątrz?',
      'Where will you use it, indoors or outdoors?'],
    ask_budget: ['Jaki jest maksymalny budżet na jednostkę produktu?',
      'What is your maximum budget per unit?'],
    ask_product: ['Którego produktu dotyczy pytanie? Możesz wskazać pozycję z poprzedniej listy.',
      'Which product do you mean? You can refer to an item from the last list.'],
    greet: ['Cześć! Opowiedz, co remontujesz lub naprawiasz, a pomogę dobrać materiał.',
      'Hello! Tell me what you’re renovating or repairing, and I’ll help you choose a material.'],
    thanks: ['Proszę bardzo. Mogę pomóc porównać wyniki lub przygotować wycenę.',
      'You’re welcome. I can help compare the results or prepare a quote.'],
    unsupported: ['Nie mogę potwierdzić tego wymagania w katalogu. Jeśli jest niezbędne, nie polecę produktu w ciemno.',
      'I cannot verify that requirement in the catalog. If it is essential, I cannot recommend a product.'],
  };
  if (action === 'ask_application' && category === 'tile_adhesive') {
    return language === 'en' ? 'I can look for a tile adhesive. Is it for indoors or outdoors?' :
      'Mogę dobrać klej do płytek. Będzie używany wewnątrz czy na zewnątrz?';
  }
  return (questions[action] ?? questions.ask_goal)[language === 'en' ? 1 : 0];
}

async function readInput(request) {
  const { value, status } = await readJsonBody(request, 4096);
  if (status) return { status };
  if (Object.keys(value).some((key) => key !== 'message' && key !== 'lang') ||
      typeof value.message !== 'string' || !value.message.trim() || value.message.length > 500 ||
      !['pl', 'en'].includes(value.lang)) return { status: 400 };
  const original = value.message.trim();
  return { message: normalize(original), original, lang: value.lang };
}

export async function buildCatalogReply(input, state, env, search = searchCatalog) {
  const reply = (pl, en, extra = {}) => ({ output: input.lang === 'en' ? en : pl, ...extra });
  if (protectedRequest.test(input.message)) {
    return { intent: 'restricted', response: reply('Mogę podać wyłącznie informacje z katalogu, w tym cenę katalogową.',
      'I can only provide catalog information, including the list price.') };
  }

  const productsFromSession = state.products ?? [];
  const sku = input.message.match(skuPattern)?.[0].toUpperCase();
  const position = selectedPosition(input.message);
  const explicitQuantity = requestedQuantity(input.message);
  const facts = factsFrom(input.message);
  const quoteIntent = !facts.unsupported && !facts.technical && (quoteRequest.test(input.message) ||
    (state.pendingQuote && (explicitQuantity || sku || position >= 0)));
  if (quoteIntent) {
    const quoteReply = (...args) => ({ intent: 'quote', response: reply(...args) });
    const quantity = explicitQuantity ?? (position >= 0 && !/\d/.test(input.message)
      ? state.pendingQuote?.quantity : null);
    const matched = sku ? productsFromSession.find((product) => product.sku === sku) :
      position >= 0 ? productsFromSession[position] :
      productsFromSession.find((product) => product.sku === (state.pendingQuote?.sku ?? state.selectedSku)) ??
      (productsFromSession.length === 1 ? productsFromSession[0] : null);
    if (!matched) {
      state.pendingQuote = { quantity };
      return quoteReply('Którą pozycję mam wycenić? Możesz napisać np. „pierwszą”.',
        'Which item should I quote? You can say “the first one”.');
    }
    if (!quantity) {
      state.pendingQuote = { sku: matched.sku };
      return quoteReply(`Ile potrzebujesz? Jednostka z katalogu: ${matched.unit ?? 'nieznana'}.`,
        `How many do you need? Catalog unit: ${matched.unit ?? 'unknown'}.`);
    }
    const [current] = await search({ terms: [], sku: matched.sku, application: null, maxPriceCents: null }, env);
    if (current?.unit && current.unit !== quantity.unit) {
      state.pendingQuote = { sku: matched.sku };
      return quoteReply(`Produkt jest sprzedawany w jednostce: ${current.unit}`,
        `The product is sold in this unit: ${current.unit}`);
    }
    const quote = current?.sku === matched.sku ? makeQuote(current, quantity.quantity) : null;
    if (!quote) return quoteReply('Nie mogę potwierdzić danych do oferty.', 'I cannot verify the data for this quote.');
    state.pendingQuote = null;
    return quoteReply(`Przygotowałem roboczą ofertę na ${quantity.quantity} × ${escapeMarkdown(current.name)}.`,
      `I prepared a draft quote for ${quantity.quantity} × ${escapeMarkdown(current.name)}.`, { quote });
  }

  const canShowDetail = position >= 0 && !sku && !facts.unsupported && !facts.technical &&
    !facts.category && facts.budget === null && !facts.application &&
    /^(?:(?:pokaz|opisz|show|describe) )?(?:(?:mi|ten|ta|the) )*(?:pierwsz\w*|drug\w*|trzec\w*|first|second|third)(?: (?:produkt|pozycje|z listy|z poprzedniej listy|one|result))?[?.! ]*$/.test(input.message);
  if (canShowDetail || priceQuestion.test(input.message)) {
    const detailReply = (...args) => ({ intent: 'detail', response: reply(...args) });
    const product = canShowDetail ? productsFromSession[position] :
      productsFromSession.find((entry) => entry.sku === state.selectedSku) ??
      (productsFromSession.length === 1 ? productsFromSession[0] : null);
    if (!product) return detailReply('Którą pozycję z ostatnich wyników masz na myśli?',
      'Which item from the last results do you mean?');
    state.selectedSku = product.sku;
    const name = `**${escapeMarkdown(product.name)}** (${escapeMarkdown(product.sku)})`;
    const cents = moneyToCents(product.price);
    const price = cents === null ? '' : ` · ${money(BigInt(cents))} PLN`;
    const description = product.description ? `\n\n${escapeMarkdown(product.description)}` : '';
    return detailReply(name + price + description, name + price + description);
  }

  const shortReply = (action, pending) => {
    if (pending) state.pending = pending;
    return { intent: 'unclear', response: { output: clarification(action, input.lang, pending?.category) } };
  };
  if (/^(czesc|hej|dzien dobry|hello|hi)[!. ]*$/.test(input.message)) return shortReply('greet');
  if (/^(dzieki|dziekuje|thanks|thank you)[!. ]*$/.test(input.message)) return shortReply('thanks');
  const exact = getCriteria(input.message, state.criteria);
  const existingRefinement = !sku && state.criteria && !state.pending && !facts.category &&
    (facts.application || facts.budget !== null || facts.refinement);
  let resolution;
  if (facts.unsupported || facts.technical || facts.unknownBudget || facts.ambiguousApplication ||
      facts.ambiguousCategory) {
    resolution = resolveNeeds(facts, state);
  } else if (sku) {
    resolution = { action: 'search', criteria: { terms: [], sku, application: facts.application,
      maxPriceCents: facts.budget } };
  } else if (existingRefinement || state.pending?.category || (exact && facts.category)) {
    resolution = resolveNeeds(facts, state);
    if (resolution.action === 'search' && exact && facts.category && !state.pending) {
      resolution.criteria.terms = [...new Set([...resolution.criteria.terms, ...exact.terms])];
    }
  } else {
    resolution = resolveNeeds(facts, state);
  }
  if (resolution.action !== 'search') return shortReply(resolution.action, resolution.pending);
  const { criteria } = resolution;
  const intent = resolution.refinement ? 'refine' : 'search';
  const products = await search(criteria, env);
  state.pending = null;
  state.pendingQuote = null;
  state.selectedSku = null;
  state.criteria = criteria;
  state.products = products;
  if (!products.length) return { intent, response: reply(
    'Brak produktów spełniających podane kryteria. Mogę sprawdzić inne opcje, jeśli podasz, który warunek można zmienić.',
    'No products meet these criteria. I can check alternatives if you tell me which requirement can change.') };
  const lines = products.map((product) => '- ' + productLabel(product));
  return { intent, response: reply(
    ['Takie produkty pasują do kryteriów w katalogu:', '', ...lines, '',
      'Mogę opisać wybraną pozycję albo przygotować wycenę.'].join('\n'),
    ['These catalog products match your criteria:', '', ...lines, '',
      'I can describe an item or prepare a quote.'].join('\n')) };
}

function advisorProse(answer) {
  // Leave ordinary prose intact while reserving catalog facts for typed results.
  const sentences = answer.trim().split(/(?<=[.!?])\s+/);
  return escapeMarkdown(sentences.filter((sentence) =>
    !skuPattern.test(sentence) &&
    !stockAssertion.test(normalize(sentence)) &&
    !/[€$£]|https?:|www\.|\b(?:pln|eur|usd|zl|zlot\w*|sku)\b/i.test(normalize(sentence))).join(' '));
}

function catalogPaintColors(product) {
  const fromName = paintColors(product.name ?? '');
  return fromName.length ? fromName : paintColors(product.description ?? '');
}

export async function buildAdvisorReply(input, state, env, search = searchCatalog, model = planConversation) {
  if (protectedRequest.test(input.message)) return buildCatalogReply(input, state, env, search);

  const original = input.original ?? input.message;
  const facts = factsFrom(normalize(original.replace(/(?<!\p{L})beż(?!\p{L})/giu, 'beżowy')));
  const exactSku = input.message.match(skuPattern)?.[0].toUpperCase() ?? null;
  const position = selectedPosition(input.message);
  const quoteCommand = quoteRequest.test(input.message);
  const asksPrice = !quoteCommand && (priceQuestion.test(input.message) || priceRequest.test(input.message));
  const wantsProduct = catalogRequest.test(input.message);
  const pendingSearch = Boolean(state.pending?.category || state.pending?.terms?.length);
  const context = pendingSearch ? state.pending : state.criteria;
  const negativeColorPhrase = original.match(/\b(?:nie|bez)\s+(?:(?:farb\p{L}*|kolor\p{L}*|odcieni\p{L}*)\s+)?(\p{L}+(?:-\p{L}+)?)\b/iu);
  const rejectedColors = negativeColorPhrase ? paintColors(negativeColorPhrase[1]) : [];
  const requestedColors = paintColors(original).filter((color) => !rejectedColors.includes(color));
  const paintContext = facts.category === 'paint' || (!facts.category && context?.category === 'paint');
  const wantsDifferentColor = paintContext && (differentPaintColor.test(input.message) || rejectedColors.length > 0);
  const shadeTerm = paintContext && !requestedColors.length && !wantsDifferentColor
    ? input.message.match(namedShade)?.[1]?.split('-').filter((term) => term.length >= 2 && term.length <= 40) ?? [] : [];
  const colorFollowup = paintContext && (wantsDifferentColor ||
    (!facts.category && (shadeTerm.length || (requestedColors.length && (colorOnly.test(input.message) || wantsProduct)))));
  const phrase = input.message.match(asksPrice ? namedPrice : namedSearch)?.[1];
  const literalTerms = facts.category || colorFollowup || exactSku || !phrase || (position >= 0 && catalogReference.test(input.message))
    ? [] : checkedCatalogTerms(phrase);
  const followup = (context?.category || context?.terms?.length) && !facts.category && !exactSku && !literalTerms.length &&
    ((facts.application && applicationAnswer.test(input.message)) ||
      (facts.budget !== null && (facts.refinement || !state.pending || /^(?:do |maksymalnie )?\d/.test(input.message))) ||
      facts.cheaper || colorFollowup);
  const pendingPrice = asksPrice && !exactSku && !facts.category && !literalTerms.length && pendingSearch;
  const explicitSearch = !quoteCommand && !asksPrice && (wantsProduct && facts.category ||
    exactSku && (wantsProduct || normalize(exactSku) === input.message) || literalTerms.length ||
    facts.category === 'paint' && (wantsDifferentColor || shadeTerm.length ||
      requestedColors.length && paintingGoal.test(input.message)));
  const directAction = asksPrice ? (exactSku || facts.category || pendingPrice || literalTerms.length ? 'search' : 'details') :
    explicitSearch ? 'search' : !quoteCommand && followup ? (pendingSearch ? 'search' : 'refine') :
      !quoteCommand && catalogReference.test(input.message) ? 'details' : null;
  const turn = directAction
    ? { action: directAction, category: 'unknown', application: 'unknown', product: 0, answer: '' }
    : await model(input, state);
  if (!turn) throw new Error('conversation_model_unavailable');
  const pl = input.lang !== 'en';
  const prose = advisorProse(turn.answer);
  const respond = (intent, verified = '', extra = {}, includeProse = true) => ({
    intent, response: { output: [includeProse && prose, verified].filter(Boolean).join('\n\n') ||
      (pl ? 'Co jeszcze mogę wyjaśnić w Twoim projekcie?' : 'What else can I explain about your project?'), ...extra },
  });

  const products = state.products ?? [];
  const selected = exactSku ? products.find(({ sku }) => sku === exactSku) :
    position >= 0 ? products[position] :
    turn.product ? products[turn.product - 1] :
    products.find(({ sku }) => sku === (state.pendingQuote?.sku ?? state.selectedSku)) ??
      (products.length === 1 ? products[0] : null);
  const quantity = requestedQuantity(input.message) ??
    (state.pendingQuote && (exactSku || position >= 0) && !facts.technical ? state.pendingQuote.quantity : null);
  const quoteRequested = quoteCommand ||
    (state.pendingQuote && (quantity || turn.action === 'quote'));
  if (turn.action === 'quote' && quoteRequested && !facts.unsupported && !facts.technical) {
    if (!selected || !quantity) {
      state.pendingQuote = { sku: selected?.sku, quantity: quantity ?? state.pendingQuote?.quantity };
      return respond('quote', !selected
        ? (pl ? 'Który produkt mam wycenić?' : 'Which product should I quote?')
        : (pl ? 'Ile potrzebujesz? Podaj też jednostkę, np. „trzy worki”.' : 'How many do you need? Include the unit, e.g. “three bags”.'), {}, false);
    }
    const [current] = await search({ terms: [], sku: selected.sku, application: null, maxPriceCents: null }, env);
    state.pendingQuote = null;
    const quote = current?.sku === selected.sku && current.unit === quantity.unit
      ? makeQuote(current, quantity.quantity) : null;
    return quote
      ? respond('quote', pl ? 'Szkic oferty z aktualnych danych katalogu.' : 'Draft quote based on the current catalog.', { quote })
      : respond('quote', pl ? 'Nie udało się potwierdzić produktu, jednostki lub ceny.' :
        'The product, unit, or price could not be verified.', {}, false);
  }
  if (turn.action === 'details') {
    if (asksPrice && position < 0 && !selected && products.length > 1) {
      return respond('detail', products.map((product) => '- ' + advisorProductLabel(product, pl)).join('\n'));
    }
    if (!selected) return respond('detail', products.length
      ? (pl ? 'Którą pozycję z ostatnich wyników masz na myśli?' : 'Which item from the last results do you mean?')
      : (pl ? 'O który produkt chodzi? Podaj nazwę lub opisz, czego potrzebujesz.' :
        'Which product do you mean? Give its name or tell me what you need.'), {}, false);
    state.selectedSku = selected.sku;
    const description = asksPrice ? '' : escapeMarkdown(selected.description ?? '');
    const priceMissing = asksPrice && moneyToCents(selected.price) === null
      ? (pl ? 'Katalog nie zawiera ceny tej pozycji.' : 'The catalog has no price for this item.') : '';
    return respond('detail', [advisorProductLabel(selected, pl), description, priceMissing].filter(Boolean).join('\n\n'), {}, false);
  }
  const adjustingPrevious = !exactSku && state.criteria && !state.pending && !facts.category &&
    (facts.cheaper || (facts.refinement && (facts.application || facts.budget !== null)));
  const action = !explicitSearch && adjustingPrevious && turn.action === 'search' ? 'refine' : turn.action;
  const previous = action === 'refine' ? state.criteria : null;
  const suggestedCategory = turn.category === 'unknown' ? null : turn.category;
  const freshGeneric = literalTerms.length > 0;
  const old = freshGeneric ? null : state.pending;
  const requestedCategory = facts.category ?? (followup || pendingPrice ? context.category : suggestedCategory);
  const saved = !exactSku && old && (!old.category || !requestedCategory || old.category === requestedCategory) ? old : null;
  const category = facts.category ?? previous?.category ?? saved?.category ?? requestedCategory;
  const sameCategory = (state.criteria?.category ?? null) === (category ?? null);
  const lastCategory = !exactSku && !freshGeneric && sameCategory &&
    ((category && (explicitSearch || asksPrice)) || action === 'refine') ? state.criteria : null;
  const indoorWallPaint = category === 'paint' && wallPaint.test(input.message) ? 'indoor' : null;
  const application = facts.application ?? indoorWallPaint ?? saved?.application ?? lastCategory?.application ??
    (turn.application === 'unknown' ? null : turn.application);
  const invalidBudget = facts.unknownBudget ||
    (facts.budget !== null && (facts.budget < 1 || facts.budget > 100_000_000));
  // Generic requests match every retained word in public fields. Material
  // names can be catalog terms in their own right; unsupported hard
  // constraints still require clarification.
  const unsupportedConstraint = facts.technical || (category && facts.unsupported);
  // Conversations saved before pending searches carried terms only kept the category.
  const previousPaintRequest = saved?.category === 'paint' && !saved.terms
    ? (state.messages ?? []).findLast(({ role, content }) => role === 'user' && factsFrom(normalize(content)).category)
    : null;
  const rememberedColors = previousPaintRequest && factsFrom(normalize(previousPaintRequest.content)).category === 'paint'
    ? paintColors(previousPaintRequest.content) : [];
  const savedTerms = saved?.category === category ? saved?.terms : null;
  const modelTerms = !category ? checkedCatalogTerms(turn.keywords) : [];
  const baseTerms = freshGeneric ? literalTerms :
    savedTerms?.length ? savedTerms : lastCategory?.terms ?? categoryTerms[category] ?? modelTerms;
  const inheritedColors = category === 'paint' ? (context?.category === 'paint' ?
    context.terms?.filter(isPaintColorTerm) ?? rememberedColors : rememberedColors) : [];
  const changeColor = category === 'paint' && (requestedColors.length > 0 || wantsDifferentColor || shadeTerm.length > 0);
  const terms = [...new Set([
    ...(changeColor ? baseTerms.filter((term) => !isPaintColorTerm(term) && !context?.shadeTerms?.includes(term)) : baseTerms),
    ...(category === 'paint' ? (changeColor ? [...requestedColors, ...shadeTerm] : rememberedColors) : []),
  ])];
  let excludedColors = [];
  if (category === 'paint') {
    if (!changeColor) excludedColors = saved?.excludedColors ?? lastCategory?.excludedColors ?? [];
    else if (rejectedColors.length) excludedColors = rejectedColors;
    else if (wantsDifferentColor && !requestedColors.length) {
      const displayedColors = context?.category === 'paint' ? products.flatMap(catalogPaintColors) : [];
      excludedColors = [...new Set([...inheritedColors, ...(context?.excludedColors ?? []), ...displayedColors])];
    }
  }
  const rememberedBudget = saved?.maxPriceCents ?? lastCategory?.maxPriceCents ?? null;
  if (action === 'reply') {
    if (!facts.ambiguousApplication && !invalidBudget &&
        (unsupportedConstraint || facts.budget !== null || facts.application || facts.category || modelTerms.length)) {
      state.pending = { category, terms, application, maxPriceCents: facts.budget ?? rememberedBudget,
        unverifiedRequirement: unsupportedConstraint || Boolean(saved?.unverifiedRequirement) };
    }
    return respond('unclear');
  }
  if (action !== 'search' && action !== 'refine') return respond('unclear');
  if (unsupportedConstraint || saved?.unverifiedRequirement || facts.ambiguousApplication ||
      invalidBudget || facts.ambiguousCategory) {
    if (unsupportedConstraint) state.pending = { category, terms, application,
      maxPriceCents: facts.budget ?? rememberedBudget, unverifiedRequirement: true };
    return respond('unclear', pl ? 'Katalog nie pozwala potwierdzić tak opisanego warunku. Doprecyzuj, który parametr mam sprawdzić.' :
      'The catalog cannot verify that condition. Please clarify the requirement.', {}, false);
  }
  const referencePrice = facts.cheaper ? moneyToCents(selected?.price) : null;
  if (facts.cheaper && facts.budget === null && (!referencePrice || referencePrice <= 1)) {
    return respond('unclear', pl ? 'Podaj budżet albo wskaż produkt, do którego mam porównać cenę.' :
      'Tell me your budget or which product price to compare against.');
  }
  if (!exactSku && (!terms.length || (!directAction && !application && needsApplication.has(category)))) {
    state.pending = { category, terms, application, maxPriceCents: facts.budget ?? rememberedBudget };
    return respond('unclear', terms.length ? clarification('ask_application', input.lang, category) :
      clarification('ask_product', input.lang), {}, false);
  }
  const maxPriceCents = facts.budget ?? (referencePrice ? Math.min(referencePrice - 1, rememberedBudget ?? Infinity) :
    rememberedBudget);
  const criteria = { terms: exactSku ? [] : terms, sku: exactSku, application, maxPriceCents, category };
  let results = await search(criteria, env);
  if (!results.length && directAction && !exactSku && !category && pl) {
    const variants = polishTermVariants(terms);
    if (variants.some((term, index) => term !== terms[index])) {
      results = await search({ ...criteria, terms: variants }, env);
    }
  }
  const requiredColors = category === 'paint' ? terms.filter(isPaintColorTerm) : [];
  if (!results.length && !exactSku && requiredColors.length) {
    // Let approved catalog labels such as "biel" match a request for "biała".
    const colorlessTerms = terms.filter((term) => !isPaintColorTerm(term));
    if (colorlessTerms.length) results = await search({ ...criteria, terms: colorlessTerms }, env);
  }
  if (requiredColors.length || excludedColors.length) {
    results = results.filter((product) => {
      const colors = catalogPaintColors(product);
      return requiredColors.every((color) => colors.includes(color)) &&
        (!excludedColors.length || (colors.length > 0 && !colors.some((color) => excludedColors.includes(color))));
    });
  }
  const shadeTerms = changeColor ? shadeTerm : saved?.shadeTerms ?? lastCategory?.shadeTerms ?? [];
  Object.assign(state, { criteria: {
    ...criteria, ...(excludedColors.length ? { excludedColors } : {}), ...(shadeTerms.length ? { shadeTerms } : {}),
  },
    products: results, selectedSku: null, pending: null, pendingQuote: null });
  const noMatch = category === 'paint' && (requiredColors.length || wantsDifferentColor || excludedColors.length || shadeTerms.length)
    ? (pl ? 'Nie znalazłem w katalogu farby w pasującym kolorze.' : 'I could not find paint in a matching color in the catalog.')
    : (pl ? 'Brak produktów spełniających te warunki w katalogu.' : 'No catalog products meet these conditions.');
  const catalog = results.length
    ? results.map((product) => '- ' + advisorProductLabel(product, pl)).join('\n')
    : noMatch;
  return respond(action, catalog, {}, false);
}

export async function handleCatalogChat(request, observeAfterResponse, env = process.env) {
  const config = appOrigin(env);
  if (!config || !['advisor', 'catalog'].includes(env.SMARTOFFER_CHAT_MODE)) {
    return json({ error: 'Czat jest niedostępny.' }, 503);
  }
  if (request.method !== 'GET' && request.headers.get('origin') !== config.origin) {
    return json({ error: 'Niedozwolone źródło żądania.' }, 403);
  }
  let session;
  let claim;
  try {
    session = await currentSession(request, config.local, env);
    if (!session) return json({ error: 'Zaloguj się.' }, 401);
    if (new URL(request.url).search) return json({ error: 'Niedozwolone parametry żądania.' }, 400);
    if (request.method === 'GET') {
      const state = await readConversation(session, env);
      return json({ messages: state.messages ?? [], quote: state.quote ?? null });
    }
    if (request.method === 'DELETE') {
      await resetConversation(session, env);
      return json({ reset: true });
    }
    if (request.method !== 'POST') return json({ error: 'Niedozwolona metoda.' }, 405);

    const input = await readInput(request);
    if (input.status) return json({ error: 'Nieprawidłowa wiadomość.' }, input.status);
    if (!await consumeLimit(`chat:account:${session.username}`, 20, 60, env)) return rateLimited();
    if (!await consumeLimit(`chat:daily:${session.username}`, 200, 86400, env)) {
      return rateLimited('Dzienny limit zapytań został wykorzystany.', 3600);
    }
    if (!await consumeLimit('chat:all', 120, 60, env)) return rateLimited();
    claim = await claimConversation(session, env);
    if (!claim) return json({ error: 'Poprzednie zapytanie jest w toku.' }, 409);

    const state = { criteria: null, products: [], messages: [], quote: null, ...claim.state };
    const hasPreviousSearch = state.criteria !== null;
    const reply = env.SMARTOFFER_CHAT_MODE === 'advisor' ? buildAdvisorReply : buildCatalogReply;
    const result = await reply(input, state, env);
    if (result.intent !== 'restricted') {
      state.messages = [...state.messages, { role: 'user', content: input.original },
        { role: 'assistant', content: result.response.output }].slice(-20);
    }
    state.quote = result.response.quote ?? state.quote;
    if (!await finishConversation(session, claim.lease, state, env)) {
      return json({ error: 'Rozmowa zmieniła się. Spróbuj ponownie.' }, 409);
    }
    claim = null;
    if (env.SMARTOFFER_JEV_MODE === 'shadow' && env.TYPESAFE_API_KEY && observeAfterResponse &&
        eligibleForObservation(input.original, result.intent)) {
      observeAfterResponse(async () => {
        try {
          if (await consumeLimit('jev:all', 60, 3600, env)) {
            await observeJev(input.original, result.intent, env, { hasPreviousSearch });
          }
        } catch {
          console.info('[jev-shadow]', { status: 'unavailable' });
        }
      });
    }
    return json(result.response);
  } catch (error) {
    if (error instanceof ConversationModelOffline) {
      return json({ error: config.local
        ? 'Lokalny model rozmowy nie jest uruchomiony. Włącz usługę modelu przed wysłaniem wiadomości.'
        : 'Usługa rozmowy jest niedostępna.' }, 503);
    }
    return json({ error: error?.message === 'conversation_model_unavailable'
      ? 'Model rozmowy jest chwilowo niedostępny. Spróbuj ponownie za chwilę.'
      : 'Czat jest chwilowo niedostępny.' }, 503);
  } finally {
    if (claim) await releaseConversation(session, claim.lease, env).catch(() => {});
  }
}
