import { searchCatalogMcp as searchCatalog } from './catalog-mcp-client.mjs';
import { appOrigin, rateLimited, readJsonBody, responseJson as json } from './request-security.mjs';
import {
  claimConversation, consumeLimit, currentSession, finishConversation, readConversation,
  releaseConversation, resetConversation,
} from './session-store.mjs';
import { runGatedChat } from './jev.mjs';
import { ConversationModelOffline, planConversation } from './conversation-plan.mjs';
import {
  catalogExclusions, catalogPreferTerms, categoryTerms, factsFrom, needsApplication, resolveNeeds,
} from './conversation-needs.mjs';
import { checkedCatalogTerms, polishTermVariants } from './catalog-terms.mjs';
import { isPaintColorTerm, paintColors } from './paint-colors.mjs';
import { displayUnit } from './units.mjs';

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
const skuPattern = /\b[a-z]{1,8}-\d{2,12}\b/i;
const positions = ['pierwsz', 'drug', 'trzec'];
const englishPositions = ['first', 'second', 'third'];
const quoteRequest = /\b(ofert\w*|wycen\w*|quote|ile (?:to |bedzie )?wyjdzie|ile (?:to |bedzie )?kosztowa\w*|ile zaplace|laczny koszt|koszt calosci|how much (?:for|would|will|does|is))\b/;
const listTotalRequest = /\b(?:suma(?:\s+(?:tych\s+)?koszt\w*)?|sume(?:\s+(?:tych\s+)?koszt\w*)?|podsumuj\w*|lacznie|razem|calosc|cala\s+sum\w*|calkowit\w*\s+(?:sum\w*|koszt\w*)|wszystk(?:ich|ie|o)?(?:\s+wybran\w*)?|total(?:\s+cost)?|grand\s+total|altogether|all\s+(?:of\s+)?(?:them|these|those))\b/;
const listCostQuestion = /\b(?:ile(?:\s+\w+){0,5}\s+(?:kosztowa\w*|wyjdzie|zaplace)|(?:jaka|jaki|jakie)\s+(?:bedzie\s+)?(?:cena|koszt|suma)|(?:cena|koszt|kwot\w*)\s+(?:za\s+)?(?:to|te|ta|tych|wszystk\w*|liste|calosc)|how much(?:\s+\w+){0,4}\s+(?:cost|be)|what(?:'| i)?s\s+the\s+(?:total|cost|price))\b/;
const listReference = /\b(?:tych(?:\s+produkt\w*)?|tej\s+listy|powyzsz\w*|powyzej|these|those|the\s+list|these\s+products)\b/;
const priceQuestion = /^(?:a )?(?:ile (?:to )?kosztuje|jaka jest cena|how much is it)[?.! ]*$/;
const priceRequest = /\b(?:podaj (?:mi )?(?:cene|ceny)|(?:jaka|ile) (?:jest )?cena|ile (?:\w+ ){0,3}kosztuje|how much is|what is the price)\b/;
const catalogRequest = /\b(?:znajdz|wyszukaj|poszukaj|pokaz(?:uj|esz)?|szukam|daj(?: mi)?|poprosze|potrzebuje|(?:czy|co) (?:macie|masz)|find|search for|show me|do you (?:have|carry)|wybierzesz|dobierz|polec)\b/;
const catalogReference = /\b(?:pokaz(?:uj)?|daj|poprosze) (?:mi )?(?:ten|te|ta|to|tamten|pierwsz\w*|drug\w*|trzec\w*)\b/;
const namedSearch = /^(?:(?:ok|a|to|prosze)[,! ]+)*(?:znajdz|wyszukaj|poszukaj|pokaz(?:uj|esz)?|szukam|daj(?: mi)?|poprosze|potrzebuje|(?:czy )?(?:macie|masz)|find|search for|show me|do you (?:have|carry))\b[\s,:-]*(.*)$/;
const namedPrice = /^(?:a )?(?:podaj (?:mi )?cene|jaka (?:jest )?cena|ile kosztuje|how much is|what is the price of)\b[\s,:-]*(.*)$/;
const applicationAnswer = /^(?:(?:raczej|oczywiscie|tylko|tak|jednak|do|na) )*(?:wewnatrz|zewnatrz|wnetrz\w*|wewnetrzn\w*|zewnetrzn\w*|indoor|indoors|outdoor|outdoors|inside|outside)[.!? ]*$/;
const wallPaint = /\b(?:do scian\w*|na scian\w*|scian\w*|pokoj\w*|wall paint|for (?:the )?walls?)\b/;
const differentPaintColor = /\b(?:inn\w* (?:kolor\w*|odcien\w*|odcieni\w*)|(?:kolor\w*|odcien\w*|odcieni\w*) inn\w*|other colou?rs?|different (?:colou?r|shade))\b/;
const paintingGoal = /\b(?:chce|chcial\w*|zamierzam|planuje|musze)\s+(?:po|od|prze)?malow\w*\b/;
const colorOnly = /^(?:(?:a|to|tylko|moze|jednak|kolor|odcien|jasny|jasna|ciemny|ciemna)\s+)*[a-z]+(?:-[a-z]+)?[?!. ]*$/;
const namedShade = /\b(?:w (?:kolorze|odcieniu)\s+|(?:kolor|odcien)\s*:\s*)([a-z0-9]+(?:-[a-z0-9]+)?)/;
const assentOrPrior = /\b(?:tak|ok|okej|dobrze|pewnie|jasne|poprosze|prosze|dawaj|chce|biore|bieremy|zamawiam|tego|tej|tym|tą|tę|o ktorej|o ktorym|o tym|wspomnian\w*|mowil\w*|mowiles|powiedzial\w*|ta sama|ten sam|calosc|wszystk\w*)\b/;
const shortPriorRef = /^(?:te|ta|to|ten)[.!? ]*$/;
const stockAssertion = /\b(?:nie ma (?:u nas|w (?:naszym |tym )?(?:sklepie|katalogu|ofercie|danych)|oferty|ceny|cen)|(?:w (?:naszym |tym )?(?:sklepie|katalogu|ofercie|danych) nie ma)|nie (?:mamy|sprzedajemy|oferujemy)|(?:produkt|towar|farba) (?:jest|nie jest) dostepn\w*|(?:out of|in) stock|we (?:do not|don't) (?:carry|sell|have))\b/;
const leakedActionAnswer = /^(?:reply|search|refine|details|quote|unclear|restricted)[.!?]*$/i;
const socialOnly = /^(?:(?:hej|ej|czesc|witaj|dzien dobry|hello|hi|hey|yo)\b[\s,.]*)+(?:ponownie|znowu|again)?[\s!:).]*$/;
const confusedOnly = /^(?:\?+|h+m+|eee+|uu+m+|co\??|what\??|sorry|nie rozumiem)[.!\s?]*$/;
const listMetaQuestion = /\b(?:sa|jest|czy|kolor\w*|dostepn\w*|macie|masz|ktore|ktora|ktory|pasuj\w*|tez|z\s*tych|na\s+liscie|among\s+them|available|in\s+stock)\b/;
const colorStems = ['bial', 'czarn', 'szar', 'czerwon', 'zielon', 'niebies', 'zolt', 'braz', 'bezow', 'kremow', 'green', 'blue', 'white', 'black', 'grey', 'gray', 'red', 'yellow'];
const quoteUnits = [
  [/^(szt|sztuka|sztuke|sztuki|sztuk|units?)$/, 'szt.'],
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
  const unitLabel = displayUnit(product.unit, pl ? 'pl' : 'en');
  const unit = unitLabel ? (pl ? ` za ${unitLabel}` : ` per ${unitLabel}`) : '';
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

function makeQuotes(products, quantity = 1) {
  if (!products.length || quantity < 1 || quantity > 999) return null;
  const items = [];
  let net = 0n;
  let tax = 0n;
  for (const product of products) {
    const cents = moneyToCents(product.price);
    if (cents === null || product.unit === null || product.vatBasisPoints === null) return null;
    const unitPrice = BigInt(cents);
    const lineNet = unitPrice * BigInt(quantity);
    const lineTax = (lineNet * BigInt(product.vatBasisPoints) + 5000n) / 10000n;
    items.push({
      sku: product.sku,
      name: product.name,
      qty: String(quantity),
      unit: product.unit,
      price: money(unitPrice),
    });
    net += lineNet;
    tax += lineTax;
  }
  return { items, subtotal: money(net), tax: money(tax), total: money(net + tax) };
}

function roomFloorM2(text) {
  const match = text.match(/\b(\d{1,4}(?:[.,]\d{1,2})?)\s*m(?:\s*[2²]|2\b)/);
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  return Number.isFinite(value) && value >= 1 && value <= 5000 ? value : null;
}

function packLiters(product) {
  const match = `${product.name ?? ''} ${product.description ?? ''}`.match(/\b(\d+(?:[.,]\d+)?)\s*l\b/i);
  if (!match) return null;
  const value = Number(match[1].replace(',', '.'));
  return Number.isFinite(value) && value > 0 && value <= 200 ? value : null;
}

/** Indicative wall-paint volume from floor area (2.5× walls, 2 coats, ~10 m²/L). */
function estimatePaintJob(products, floorM2, colorSlots, pl) {
  const usable = products
    .map((product) => {
      const liters = packLiters(product);
      const cents = moneyToCents(product.price);
      if (!liters || cents === null || product.unit === null || product.vatBasisPoints === null) return null;
      return { product, liters, perLiter: cents / liters };
    })
    .filter(Boolean)
    .sort((a, b) => a.perLiter - b.perLiter);
  if (!usable.length) return null;
  const wallM2 = floorM2 * 2.5;
  const litersNeeded = Math.max(1, Math.ceil((wallM2 * 2) / 10));
  const slots = Math.max(1, Math.min(colorSlots || 1, usable.length, 3));
  const litersPerColor = Math.max(1, Math.ceil(litersNeeded / slots));
  const picks = usable.slice(0, slots).map(({ product, liters }) => ({
    product,
    liters,
    packs: Math.min(999, Math.max(1, Math.ceil(litersPerColor / liters))),
  }));
  const items = [];
  let net = 0n;
  let tax = 0n;
  for (const { product, packs } of picks) {
    const unitPrice = BigInt(moneyToCents(product.price));
    const lineNet = unitPrice * BigInt(packs);
    const lineTax = (lineNet * BigInt(product.vatBasisPoints) + 5000n) / 10000n;
    items.push({
      sku: product.sku,
      name: product.name,
      qty: String(packs),
      unit: product.unit,
      price: money(unitPrice),
    });
    net += lineNet;
    tax += lineTax;
  }
  const quote = { items, subtotal: money(net), tax: money(tax), total: money(net + tax) };
  const packSummary = picks.map(({ packs, liters }) => `${packs}×${liters} l`).join(', ');
  const note = pl
    ? `Szacunek dla **${floorM2} m²** podłogi (~**${Math.round(wallM2)} m²** ścian, 2 warstwy, ~10 m²/l): ok. **${litersNeeded} l** → ${packSummary}. Netto **${quote.subtotal} PLN**, brutto **${quote.total} PLN** (orientacyjnie).`
    : `Estimate for **${floorM2} m²** floor (~**${Math.round(wallM2)} m²** walls, 2 coats, ~10 m²/L): about **${litersNeeded} L** → ${packSummary}. Net **${quote.subtotal} PLN**, gross **${quote.total} PLN** (indicative).`;
  return { quote, note };
}

async function verifyCatalogProducts(products, search, env) {
  const verified = [];
  for (const product of products) {
    const [current] = await search({
      terms: [], sku: product.sku, application: null, maxPriceCents: null,
    }, env);
    if (!current || current.sku !== product.sku) return null;
    verified.push(current);
  }
  return verified;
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
        `How many do you need? Catalog unit: ${displayUnit(matched.unit, 'en') ?? 'unknown'}.`);
    }
    const [current] = await search({ terms: [], sku: matched.sku, application: null, maxPriceCents: null }, env);
    if (current?.unit && current.unit !== quantity.unit) {
      state.pendingQuote = { sku: matched.sku };
      return quoteReply(`Produkt jest sprzedawany w jednostce: ${current.unit}`,
        `The product is sold in this unit: ${displayUnit(current.unit, 'en')}`);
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
  const text = typeof answer === 'string' ? answer.trim() : '';
  if (!text || leakedActionAnswer.test(text)) return '';
  const sentences = text.split(/(?<=[.!?…])\s+/).map((part) => part.trim()).filter(Boolean);
  return escapeMarkdown(sentences.filter((sentence) => {
    const normalized = normalize(sentence);
    return !leakedActionAnswer.test(sentence) &&
      !skuPattern.test(sentence) &&
      !stockAssertion.test(normalized) &&
      !/\b(?:netto|brutto|subtotal|vat)\b/i.test(normalized) &&
      !/[€$£]|https?:|www\.|\b(?:pln|eur|usd|zl|zlot\w*|sku)\b/i.test(normalized) &&
      !/\b(?:kosztuje|cena|wartosc|ok\.|okolo|katalogow\w*)\b/i.test(normalized) &&
      !/\b\d+(?:[.,]\d+)?\s*(?:l|litrow|kg|szt|opak)\b/i.test(normalized);
  }).join(' '));
}

/** Sum leftover hits only when the user clearly means the current list — not a new job. */
function wantsExistingListTotal(text, facts, products, extras) {
  const { position, exactSku, costIntent, quantity } = extras;
  if (!costIntent || products.length < 2 || position >= 0 || exactSku || quantity) return false;
  if (facts.unsupported || facts.technical) return false;
  // New material / room job must search (or clarify), never re-quote stale hits.
  if (facts.category || facts.wallSurface || facts.floorOrIndustrial) return false;
  // Prefer explicit “these / suma / całość” cues (incl. “poproszę o całość kwot tych…”).
  if (listReference.test(text) || listTotalRequest.test(text)) return true;
  // Bare cost asks without a new product brief may total the current hits.
  if (catalogRequest.test(text)) return false;
  return listCostQuestion.test(text) || quoteRequest.test(text);
}

function colorStemsIn(text) {
  return colorStems.filter((stem) => new RegExp(`\\b${stem}\\w*`).test(text));
}

function recentUserBlob(state) {
  return (state.messages ?? [])
    .filter(({ role, content }) => role === 'user' && typeof content === 'string')
    .slice(-6)
    .map(({ content }) => normalize(content))
    .join(' ');
}

function lastAssistantText(state) {
  return [...(state.messages ?? [])].reverse()
    .find(({ role, content }) => role === 'assistant' && typeof content === 'string')?.content ?? '';
}

function emptyTurn(action = 'reply') {
  return { action, category: 'unknown', application: 'unknown', product: 0, answer: '' };
}

function inferFallbackTurn(input, state, facts) {
  const products = state.products ?? [];
  const referring = assentOrPrior.test(input.message);
  if (products.length && referring) return { ...emptyTurn('details'), product: 1 };
  if ((state.criteria || state.pending) && referring) return emptyTurn('search');
  if (facts.category && (facts.application || !needsApplication.has(facts.category))) {
    return emptyTurn('search');
  }
  if (facts.category) return emptyTurn('reply');
  return null;
}

function catalogPaintColors(product) {
  const fromName = paintColors(product.name ?? '');
  return fromName.length ? fromName : paintColors(product.description ?? '');
}

function normalizeAdvisorTurn(turn) {
  if (!turn || typeof turn !== 'object') return turn;
  const colors = Array.isArray(turn.colors)
    ? turn.colors.filter((color) => typeof color === 'string').map((color) => color.toLowerCase()).slice(0, 5)
    : [];
  const areaM2 = Number.isFinite(turn.areaM2) ? turn.areaM2 : 0;
  return {
    ...turn,
    colors,
    surface: ['wall', 'floor', 'unknown'].includes(turn.surface) ? turn.surface : 'unknown',
    areaM2: areaM2 > 0 && areaM2 <= 5000 ? areaM2 : 0,
    wantsEstimate: turn.wantsEstimate === true,
  };
}

/** Attribute fan-out for multi-value filters (e.g. several colours) — not dialogue-specific. */
async function searchByAttributeValues(criteria, baseTerms, values, search, env) {
  if (!values.length) {
    return search({ ...criteria, terms: baseTerms }, env);
  }
  const bySku = new Map();
  for (const value of values.slice(0, 5)) {
    const hits = await search({
      ...criteria,
      terms: [...new Set([...baseTerms, value])],
    }, env);
    const matched = hits.filter((product) => catalogPaintColors(product).includes(value));
    for (const product of (matched.length ? matched : hits).slice(0, 2)) {
      bySku.set(product.sku, product);
    }
  }
  return [...bySku.values()].slice(0, 5);
}

function plannedColors(...groups) {
  return [...new Set(groups.flatMap((group) => group ?? [])
    .filter((color) => typeof color === 'string' && color.length >= 2 && color.length <= 40))].slice(0, 5);
}

function askPaintQuantity(state, product, pl) {
  const askedForPieces = product.unit === 'szt.';
  state.selectedSku = product.sku;
  state.pendingQuote = { sku: product.sku, askedForPieces };
  return askedForPieces
    ? (pl ? 'Ile sztuk uwzględnić w wycenie?' : 'How many units should I quote?')
    : (pl ? 'Podaj ilość i jednostkę do wyceny.' : 'Specify the quantity and unit for a quote.');
}

// Keep a proposed job separate from a confirmed catalog search. A short answer
// can then select a colour without repeating the job, surface and budget.
function guideWallPaint(text, facts, state, pl, colors) {
  const step = state.pending?.paintStep;
  if (facts.ambiguousCategory || facts.ambiguousApplication || facts.technical || facts.unsupported ||
      facts.unknownBudget || facts.budget === 0 || facts.budget > 100_000_000 ||
      facts.floorOrIndustrial || facts.application === 'outdoor' ||
      (facts.category && facts.category !== 'paint') || colors.length || namedShade.test(text)) return null;

  const short = text.replace(/[,.!?]+/g, ' ').trim().replace(/\s+/g, ' ');
  const yes = /^(?:tak|ok|okej|jasne|dobrze|chetnie|poprosze|yes|sure)(?: (?:poprosze|prosze|pokaz|chce|please))?$/.test(short);
  if (step && /^(?:nie|nie dziekuje|jednak nie|no|no thanks)$/.test(short)) {
    state.pending = null;
    return pl ? 'Co innego chcesz odnowić? Możesz opisać pomieszczenie lub rodzaj pracy.'
      : 'What else would you like to renovate? Tell me about the room or the job.';
  }
  if (step === 'white' && yes) {
    colors.push('biala');
    return null;
  }
  const undecided = /\b(?:nie wiem|nie mam pomyslu|od czego zaczac|co kupic|not sure|where to start)\b/.test(text);
  const renovation = !facts.category && !facts.productMention &&
    /\b(?:remont\w*|wyremont\w*|renovat\w*)\b/.test(text) &&
    (undecided || /\b(?:remont|remontuje|wyremontowac|renovate)(?: (?:pokoj\w*|salon\w*|mieszkan\w*|dom\w*|the room))?$/.test(short));
  const painting = facts.category === 'paint' && (facts.wallSurface || step) &&
    /\b(?:(?:po|od|prze)?mal(?:ow|uj)\w*|odswiez\w*|paint(?:ing)?)\b/.test(text);
  const advice = (step || facts.wallSurface || facts.category === 'paint') &&
    /\b(?:jak\w* (?:kolor\w*|odcien\w*)|(?:which|what) colou?r)\b/.test(text);
  if (!renovation && !advice && !(step && undecided) && !(step && yes) &&
      !(painting && !catalogRequest.test(text) && !/\bnie\b/.test(text))) return null;

  const next = renovation ? 'offer' : advice || undecided ? 'white' : 'color';
  state.pending = {
    paintStep: next, category: 'paint', application: 'indoor', wallSurface: true, terms: ['farba'],
    maxPriceCents: facts.budget ?? (step ? state.pending.maxPriceCents : null),
  };
  state.products = [];
  state.criteria = null;
  state.selectedSku = null;
  state.pendingQuote = null;
  if (next === 'offer') return pl
    ? 'Możemy zacząć od odświeżenia ścian. Czy chcesz, żebym pomógł dobrać farbę do wnętrza?'
    : 'We could start by refreshing the walls. Would you like help choosing an interior paint?';
  if (next === 'white') return pl
    ? 'Proponuję biel, jeśli chcesz rozjaśnić wnętrze. Pokazać białe farby do ścian?'
    : 'I suggest white to brighten the room. Would you like to see white wall paints?';
  return pl ? 'Biel rozjaśni pokój, a beż nada mu cieplejszy odcień. Jaki kolor ścian wybierasz?'
    : 'White will brighten the room and beige will give it a warmer feel. Which wall colour would you like?';
}

export async function buildAdvisorReply(input, state, env, search = searchCatalog, model = planConversation) {
  if (protectedRequest.test(input.message)) return buildCatalogReply(input, state, env, search);

  const original = input.original ?? input.message;
  const text = normalize(original.replace(/(?<!\p{L})beż(?!\p{L})/giu, 'beżowy'));
  const pl = input.lang !== 'en';
  const products = state.products ?? [];
  // Greetings / confusion: no catalog side effects, and do not repeat the same line forever.
  if (socialOnly.test(text) || confusedOnly.test(text)) {
    const previous = lastAssistantText(state);
    const greet = clarification('greet', input.lang);
    const ask = clarification('ask_goal', input.lang);
    let turn = null;
    try {
      turn = normalizeAdvisorTurn(await model(input, state));
    } catch {
      turn = null;
    }
    let output = advisorProse(turn?.answer);
    if (!output) {
      output = confusedOnly.test(text) ? ask
        : (previous.includes('remontujesz') || previous.includes('renovating') || previous === greet ? ask : greet);
    }
    if (output === previous.trim()) output = ask;
    return { intent: 'unclear', response: { output } };
  }
  // Missing colours on the current list → search. Present colours → fall through to the planner
  // (no canned “coverage” lines that invent a dialogue style).
  let forceColorSearch = false;
  if (products.length && listMetaQuestion.test(text) && !catalogRequest.test(text) &&
      !differentPaintColor.test(text) &&
      !quoteRequest.test(text) && !listCostQuestion.test(text) && !listTotalRequest.test(text)) {
    const stems = [...new Set([
      ...colorStemsIn(text),
      ...colorStemsIn(recentUserBlob(state)),
    ])];
    const historyColors = plannedColors(
      state.criteria?.wantedColors,
      paintColors(recentUserBlob(state)),
    );
    if (stems.length || /\bkolor\w*\b/.test(text) || historyColors.length) {
      const missing = historyColors.filter((color) =>
        !products.some((product) => catalogPaintColors(product).includes(color)));
      if (missing.length > 0) forceColorSearch = true;
    }
  }
  const facts = factsFrom(text);
  const exactSku = text.match(skuPattern)?.[0].toUpperCase() ?? null;
  const pickingNumber = state.criteria?.guidedPaint && !state.pendingQuote && /^[1-3][.]?$/.test(text);
  const position = pickingNumber ? Number(text[0]) - 1 : selectedPosition(text);
  const quoteCommand = quoteRequest.test(text);
  const costIntent = listTotalRequest.test(text) || listCostQuestion.test(text) || quoteCommand ||
    (/^(?:calosc|wszystk\w*|cala sume|all(?: of them)?)[.!? ]*$/.test(text));
  const wantsListTotal = wantsExistingListTotal(text, facts, products, {
    position, exactSku, costIntent, quantity: requestedQuantity(text),
  });
  if (wantsListTotal) {
    const verified = await verifyCatalogProducts(products.slice(0, 5), search, env);
    const quote = verified ? makeQuotes(verified, 1) : null;
    state.pendingQuote = null;
    if (!quote) {
      return {
        intent: 'quote',
        response: {
          output: pl
            ? 'Nie udało się potwierdzić cen wszystkich pozycji z listy.'
            : 'Could not verify prices for every item on the list.',
        },
      };
    }
    return {
      intent: 'quote',
      response: {
        output: pl
          ? `Netto za 1 j. katalogową każdej z ${quote.items.length} pozycji: **${quote.subtotal} PLN** (brutto **${quote.total} PLN**).`
          : `Net for 1 catalog unit of each of ${quote.items.length} items: **${quote.subtotal} PLN** (gross **${quote.total} PLN**).`,
        quote,
      },
    };
  }
  const asksPrice = !quoteCommand && !listCostQuestion.test(text) &&
    (priceQuestion.test(text) || priceRequest.test(text));
  const wantsProduct = catalogRequest.test(text);
  const pendingSearch = Boolean(state.pending?.category || state.pending?.terms?.length);
  const context = pendingSearch ? state.pending : state.criteria;
  const negativeColorPhrase = original.match(/\b(?:nie|bez)\s+(?:(?:farb\p{L}*|kolor\p{L}*|odcieni\p{L}*)\s+)?(\p{L}+(?:-\p{L}+)?)\b/iu);
  const rejectedColors = negativeColorPhrase ? paintColors(negativeColorPhrase[1]) : [];
  const requestedColors = paintColors(original).filter((color) => !rejectedColors.includes(color));
  if (!costIntent && !asksPrice && !exactSku && !rejectedColors.length && !forceColorSearch) {
    const question = guideWallPaint(text, facts, state, pl, requestedColors);
    if (question) return { intent: 'unclear', response: { output: question } };
  }
  const guidedColor = state.pending?.paintStep && requestedColors.length > 0 &&
    (!facts.category || facts.category === 'paint') && !exactSku;
  const paintContext = facts.category === 'paint' || (!facts.category && context?.category === 'paint');
  const historyColors = plannedColors(context?.wantedColors, paintColors(recentUserBlob(state)));
  const wantsDifferentColor = paintContext && (differentPaintColor.test(text) || rejectedColors.length > 0);
  const shadeTerm = paintContext && !requestedColors.length && !wantsDifferentColor
    ? text.match(namedShade)?.[1]?.split('-').filter((term) => term.length >= 2 && term.length <= 40) ?? [] : [];
  const colorFollowup = paintContext && (guidedColor || forceColorSearch || wantsDifferentColor ||
    (!facts.category && (shadeTerm.length ||
      ((requestedColors.length || historyColors.length) && (colorOnly.test(text) || wantsProduct || forceColorSearch)))));
  const phrase = text.match(asksPrice ? namedPrice : namedSearch)?.[1];
  const literalTerms = facts.category || colorFollowup || exactSku || !phrase || (position >= 0 && catalogReference.test(text))
    ? [] : checkedCatalogTerms(phrase);
  const followup = (context?.category || context?.terms?.length) && !facts.category && !exactSku && !literalTerms.length &&
    ((facts.application && applicationAnswer.test(text)) ||
      (facts.budget !== null && (facts.refinement || !state.pending || /^(?:do |maksymalnie )?\d/.test(text))) ||
      facts.cheaper || colorFollowup);
  const pendingPrice = asksPrice && !exactSku && !facts.category && !literalTerms.length && pendingSearch;
  const referringPrior = !quoteCommand && !wantsListTotal && !listCostQuestion.test(text) &&
    (assentOrPrior.test(text) || shortPriorRef.test(text)) &&
    !facts.category && !exactSku && !literalTerms.length;
  // Cost wording must not block a new material search (“pomaluję pokój… ile to będzie kosztować?”).
  const explicitSearch = !asksPrice && (
    forceColorSearch ||
    (wantsProduct && facts.category) ||
    (wantsProduct && paintContext && historyColors.length > 0) ||
    (facts.category && (facts.application || !needsApplication.has(facts.category))) ||
    (facts.category && facts.application) ||
    (exactSku && (wantsProduct || normalize(exactSku) === text)) ||
    literalTerms.length > 0 ||
    (facts.category === 'paint' && (wantsDifferentColor || shadeTerm.length ||
      (requestedColors.length && paintingGoal.test(text))))
  ) && (!quoteCommand || Boolean(facts.category) || literalTerms.length > 0 || Boolean(exactSku) ||
    forceColorSearch ||
    (facts.category === 'paint' && (requestedColors.length || wantsDifferentColor || shadeTerm.length)));
  const pickingPaint = pickingNumber || state.criteria?.guidedPaint && position >= 0 && !facts.category && !exactSku &&
    /^(?:(?:biore|wybieram|wezme|poprosze|te|ta|the|take|i choose)\s+)*(?:pierwsz\w*|drug\w*|trzec\w*|first|second|third)(?:\s+(?:z listy|one))?[.! ]*$/.test(text);
  if (pickingPaint && !products[position]) {
    return { intent: 'unclear', response: { output: pl ? 'Wskaż pozycję z ostatniej listy.' : 'Please choose an item from the last list.' } };
  }
  const quantityAnswer = state.pendingQuote?.askedForPieces && /^[1-9]\d{0,2}$/.test(text)
    ? { quantity: Number(text), unit: 'szt.' } : requestedQuantity(text);
  const explicitQuote = (quoteCommand || state.pendingQuote?.sku) && quantityAnswer && products.length &&
    (exactSku || position >= 0 || state.selectedSku || products.length === 1) && !facts.category;
  const directAction = asksPrice
    ? (exactSku || facts.category || pendingPrice || literalTerms.length || products.length ? (exactSku || facts.category || pendingPrice || literalTerms.length ? 'search' : 'details') : null)
    : forceColorSearch ? 'search'
      : referringPrior && products.length ? 'details'
        : referringPrior && (state.criteria || state.pending) ? 'search'
          : explicitSearch ? 'search'
            : !quoteCommand && followup ? (pendingSearch ? 'search' : 'refine')
              : !quoteCommand && catalogReference.test(text) ? 'details' : null;
  const actionHint = explicitQuote ? 'quote' : pickingPaint ? 'details' : guidedColor ? 'search' : directAction;
  let turn = normalizeAdvisorTurn(actionHint ? emptyTurn(actionHint) : await model(input, state));
  if (!turn) {
    turn = normalizeAdvisorTurn(inferFallbackTurn(input, state, facts));
    if (!turn) throw new Error('conversation_model_unavailable');
  }
  if (forceColorSearch) turn = { ...turn, action: 'search', category: turn.category === 'unknown' ? 'paint' : turn.category };
  // Model often replies with invented picks; prefer catalog when the need is already clear.
  if (turn.action === 'reply' && (
    (facts.category && (facts.application || !needsApplication.has(facts.category))) ||
    (state.criteria && referringPrior) ||
    (products.length && referringPrior)
  )) {
    turn = {
      ...emptyTurn(products.length && referringPrior ? 'details' : 'search'),
      product: products.length && referringPrior ? 1 : 0,
    };
  }
  if (turn.action === 'details' && !turn.product && products.length && referringPrior) {
    turn = { ...turn, product: 1 };
  }
  // Second chance only for clear “sum these” asks — never for a new renovation brief.
  if (wantsExistingListTotal(text, facts, products, {
    position, exactSku, costIntent, quantity: requestedQuantity(text),
  }) && (turn.action === 'quote' || turn.action === 'reply' || turn.action === 'details')) {
    const verified = await verifyCatalogProducts(products.slice(0, 5), search, env);
    const quote = verified ? makeQuotes(verified, 1) : null;
    state.pendingQuote = null;
    if (quote) {
      return {
        intent: 'quote',
        response: {
          output: pl
            ? `Netto za 1 j. katalogową każdej z ${quote.items.length} pozycji: **${quote.subtotal} PLN** (brutto **${quote.total} PLN**).`
            : `Net for 1 catalog unit of each of ${quote.items.length} items: **${quote.subtotal} PLN** (gross **${quote.total} PLN**).`,
          quote,
        },
      };
    }
  }
  const prose = advisorProse(turn.answer);
  const respond = (intent, verified = '', extra = {}, includeProse = true) => ({
    intent, response: { output: [includeProse && prose, verified].filter(Boolean).join('\n\n') ||
      (pl ? 'Co jeszcze mogę wyjaśnić w Twoim projekcie?' : 'What else can I explain about your project?'), ...extra },
  });
  // Model chose quote without a user cost ask or an in-progress quote — clarify, don't dump totals.
  if (turn.action === 'quote' && !costIntent && !state.pendingQuote && !requestedQuantity(text)) {
    return respond('unclear',
      pl ? 'Chodzi o sumę ostatnich pozycji z katalogu, czy o wycenę jednej z nich?'
        : 'Do you want the total of the latest catalog hits, or a quote for one item?',
      {}, false);
  }

  const selected = exactSku ? products.find(({ sku }) => sku === exactSku) :
    position >= 0 ? products[position] :
    turn.product ? products[turn.product - 1] :
    products.find(({ sku }) => sku === (state.pendingQuote?.sku ?? state.selectedSku)) ??
      (products.length === 1 || (products.length && referringPrior) ? products[0] : null);
  const quantity = quantityAnswer ??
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
    if (!selected) {
      if (state.criteria || state.pending || facts.category) {
        turn = emptyTurn('search');
      } else {
        return respond('detail', products.length
          ? (pl ? 'Którą pozycję z ostatnich wyników masz na myśli?' : 'Which item from the last results do you mean?')
          : (pl ? 'O który produkt chodzi? Podaj nazwę lub opisz, czego potrzebujesz.' :
            'Which product do you mean? Give its name or tell me what you need.'), {}, false);
      }
    } else {
      if (pickingPaint) {
        const prompt = askPaintQuantity(state, selected, pl);
        return respond('detail', [advisorProductLabel(selected, pl), prompt].join('\n\n'), {}, false);
      }
      state.selectedSku = selected.sku;
      const description = asksPrice ? '' : escapeMarkdown(selected.description ?? '');
      const priceMissing = asksPrice && moneyToCents(selected.price) === null
        ? (pl ? 'Katalog nie zawiera ceny tej pozycji.' : 'The catalog has no price for this item.') : '';
      return respond('detail', [advisorProductLabel(selected, pl), description, priceMissing].filter(Boolean).join('\n\n'), {}, false);
    }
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
  const indoorWallPaint = category === 'paint' && (wallPaint.test(text) || turn.surface === 'wall') ? 'indoor' : null;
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
  const preferSurface = {
    wallSurface: turn.surface === 'wall' || facts.wallSurface || Boolean(saved?.wallSurface)
      || Boolean(lastCategory?.wallSurface),
    floorOrIndustrial: turn.surface === 'floor' || facts.floorOrIndustrial
      || Boolean(saved?.floorOrIndustrial) || Boolean(lastCategory?.floorOrIndustrial),
  };
  const preferTerms = catalogPreferTerms(category, preferSurface);
  const inheritedColors = category === 'paint' ? (context?.category === 'paint'
    ? plannedColors(context.wantedColors, context.terms?.filter(isPaintColorTerm), rememberedColors)
    : rememberedColors) : [];
  const changeColor = category === 'paint' && (requestedColors.length > 0 || turn.colors.length > 0 ||
    wantsDifferentColor || shadeTerm.length > 0 || forceColorSearch);
  const wantedColors = category === 'paint'
    ? plannedColors(
      changeColor ? [...requestedColors, ...turn.colors.filter(isPaintColorTerm), ...shadeTerm] : [],
      changeColor && !requestedColors.length && !turn.colors.length && !shadeTerm.length ? historyColors : [],
      !changeColor ? inheritedColors : [],
    )
    : [];
  const materialTerms = [...new Set([
    ...(changeColor
      ? baseTerms.filter((term) => !isPaintColorTerm(term) && !context?.shadeTerms?.includes(term))
      : baseTerms.filter((term) => !isPaintColorTerm(term))),
  ])];
  const terms = [...new Set([
    ...materialTerms,
    ...(wantedColors.length === 1 ? wantedColors : []),
    ...preferTerms,
  ])];
  let excludedColors = [];
  if (category === 'paint') {
    if (!changeColor) excludedColors = saved?.excludedColors ?? lastCategory?.excludedColors ?? [];
    else if (rejectedColors.length) excludedColors = rejectedColors;
    else if (wantsDifferentColor && !requestedColors.length && !turn.colors.length) {
      const displayedColors = context?.category === 'paint' ? products.flatMap(catalogPaintColors) : [];
      excludedColors = [...new Set([...inheritedColors, ...(context?.excludedColors ?? []), ...displayedColors])];
    }
  }
  const rememberedBudget = saved?.maxPriceCents ?? lastCategory?.maxPriceCents ?? null;
  if (action === 'reply') {
    // If we already know enough to search, never leave the user with free-form model advice.
    if (!unsupportedConstraint && !invalidBudget && !facts.ambiguousApplication && !facts.ambiguousCategory &&
        category && terms.length && (application || !needsApplication.has(category))) {
      // fall through to search below
    } else {
      if (!facts.ambiguousApplication && !invalidBudget &&
          (unsupportedConstraint || facts.budget !== null || facts.application || facts.category || modelTerms.length)) {
        state.pending = { category, terms, application, maxPriceCents: facts.budget ?? rememberedBudget,
          wallSurface: facts.wallSurface || Boolean(saved?.wallSurface),
          floorOrIndustrial: facts.floorOrIndustrial || Boolean(saved?.floorOrIndustrial),
          unverifiedRequirement: unsupportedConstraint || Boolean(saved?.unverifiedRequirement) };
      }
      return respond('unclear', '', {}, true);
    }
  }
  const effectiveAction = action === 'reply' ? 'search' : action;
  if (effectiveAction !== 'search' && effectiveAction !== 'refine') return respond('unclear');
  if (unsupportedConstraint || saved?.unverifiedRequirement || facts.ambiguousApplication ||
      invalidBudget || facts.ambiguousCategory) {
    if (unsupportedConstraint) state.pending = { category, terms, application,
      maxPriceCents: facts.budget ?? rememberedBudget,
      wallSurface: facts.wallSurface || Boolean(saved?.wallSurface),
      floorOrIndustrial: facts.floorOrIndustrial || Boolean(saved?.floorOrIndustrial),
      unverifiedRequirement: true };
    return respond('unclear', pl ? 'Katalog nie pozwala potwierdzić tak opisanego warunku. Doprecyzuj, który parametr mam sprawdzić.' :
      'The catalog cannot verify that condition. Please clarify the requirement.', {}, false);
  }
  const referencePrice = facts.cheaper ? moneyToCents(selected?.price) : null;
  if (facts.cheaper && facts.budget === null && (!referencePrice || referencePrice <= 1)) {
    return respond('unclear', pl ? 'Podaj budżet albo wskaż produkt, do którego mam porównać cenę.' :
      'Tell me your budget or which product price to compare against.');
  }
  if (!exactSku && (!terms.length || (!actionHint && !application && needsApplication.has(category) && effectiveAction === 'search'))) {
    state.pending = {
      category, terms, application, maxPriceCents: facts.budget ?? rememberedBudget,
      wallSurface: facts.wallSurface || Boolean(saved?.wallSurface),
      floorOrIndustrial: facts.floorOrIndustrial || Boolean(saved?.floorOrIndustrial),
    };
    return respond('unclear', terms.length ? clarification('ask_application', input.lang, category) :
      clarification('ask_product', input.lang), {}, false);
  }
  const maxPriceCents = facts.budget ?? (referencePrice ? Math.min(referencePrice - 1, rememberedBudget ?? Infinity) :
    rememberedBudget);
  const surfaceFacts = {
    ...facts,
    wallSurface: preferSurface.wallSurface,
    floorOrIndustrial: preferSurface.floorOrIndustrial,
  };
  const excludeTerms = catalogExclusions(category, surfaceFacts);
  const criteria = {
    terms: exactSku ? [] : terms,
    sku: exactSku,
    application,
    maxPriceCents,
    category,
    excludeTerms,
    wallSurface: surfaceFacts.wallSurface,
    floorOrIndustrial: surfaceFacts.floorOrIndustrial,
  };
  let results;
  if (exactSku) {
    results = await search(criteria, env);
  } else if (wantedColors.length > 1) {
    results = await searchByAttributeValues(
      criteria,
      [...new Set([...(materialTerms.length ? materialTerms : ['farba']), ...preferTerms])],
      wantedColors,
      search,
      env,
    );
  } else {
    results = await search(criteria, env);
  }
  if (!results.length && !exactSku && !category && pl) {
    const variants = polishTermVariants(materialTerms.length ? materialTerms : terms);
    if (variants.some((term, index) => term !== (materialTerms[index] ?? terms[index]))) {
      results = await search({ ...criteria, terms: variants }, env);
    }
  }
  const knownWanted = wantedColors.filter(isPaintColorTerm);
  if ((knownWanted.length === 1 && wantedColors.length === 1) || excludedColors.length) {
    results = results.filter((product) => {
      const colors = catalogPaintColors(product);
      return (!knownWanted.length || knownWanted.every((color) => colors.includes(color))) &&
        (!excludedColors.length || (colors.length > 0 && !colors.some((color) => excludedColors.includes(color))));
    });
  } else if (knownWanted.length > 1) {
    const matched = results.filter((product) =>
      catalogPaintColors(product).some((color) => knownWanted.includes(color)));
    if (matched.length) results = matched;
  }
  const guidedPaint = category === 'paint' && !exactSku && application === 'indoor' &&
    Boolean(guidedColor || lastCategory?.guidedPaint);
  if (guidedPaint && wantedColors.length === 1 && knownWanted.length === 1) {
    const color = knownWanted[0];
    const isWallPaint = ({ name, price }) => moneyToCents(price) > 0 &&
      /\b(?:scian\w*|wall\w*)\b/.test(normalize(name)) &&
      !/\b(?:tester\w*|probk\w*|samples?)\b/.test(normalize(name));
    const paints = results.filter(isWallPaint);
    // The full-text index uses exact words. Try one other adjective form
    // (e.g. "beżowa farba" vs "beżowy mat"), preserving every other filter.
    if (!paints.length && color.endsWith('a') && !excludedColors.length) {
      const variant = color.slice(0, -1) + (color.endsWith('ka') ? 'i' : 'y');
      const alternate = await search({ ...criteria, terms: terms.map(t => t === color ? variant : t) }, env);
      paints.push(...alternate.filter(product => isWallPaint(product) && catalogPaintColors(product).includes(color)));
    }
    results = paints.slice(0, 3);
  }
  const shadeTerms = changeColor ? shadeTerm : saved?.shadeTerms ?? lastCategory?.shadeTerms ?? [];
  Object.assign(state, {
    criteria: {
      ...criteria,
      ...(guidedPaint ? { guidedPaint: true } : {}),
      ...(wantedColors.length ? { wantedColors } : {}),
      ...(excludedColors.length ? { excludedColors } : {}),
      ...(shadeTerms.length ? { shadeTerms } : {}),
    },
    products: results, selectedSku: null, pending: null, pendingQuote: null,
  });
  const noMatch = category === 'paint' && (wantedColors.length || wantsDifferentColor || excludedColors.length || shadeTerms.length)
    ? (pl ? 'Nie znalazłem w katalogu farby w pasującym kolorze.' : 'I could not find paint in a matching color in the catalog.')
    : (pl ? 'Brak produktów spełniających te warunki w katalogu.' : 'No catalog products meet these conditions.');
  const catalog = results.length
    ? results.map((product, index) => (guidedPaint ? (index + 1) + '. ' : '- ') + advisorProductLabel(product, pl)).join('\n')
    : noMatch;
  // Cost / m² estimate from the planner or explicit cost wording — still computed by the backend.
  const estimateRequested = turn.wantsEstimate || costIntent;
  if (estimateRequested && results.length && category === 'paint') {
    const floorM2 = turn.areaM2 || roomFloorM2(text);
    if (floorM2) {
      const colorSlots = Math.max(1, Math.min(3, wantedColors.length || 1));
      const estimated = estimatePaintJob(results, floorM2, colorSlots, pl);
      if (estimated) {
        state.selectedSku = estimated.quote.items[0]?.sku ?? null;
        return {
          intent: 'quote',
          response: { output: [catalog, estimated.note].filter(Boolean).join('\n\n'), quote: estimated.quote },
        };
      }
    }
    if (!floorM2) {
      const hint = pl
        ? 'Podaj powierzchnię pokoju w m², żebym mógł oszacować litraż i kwotę.'
        : 'Give the room area in m² so I can estimate litres and a total.';
      return respond(effectiveAction, [catalog, hint].join('\n\n'), {}, false);
    }
  }
  if (guidedPaint) {
    const next = !results.length
      ? (pl ? 'Sprawdzić inny kolor lub zmienić budżet?' : 'Try a different colour or budget?')
      : results.length === 1 ? askPaintQuantity(state, results[0], pl)
        : (pl ? 'Którą farbę wycenimy? Podaj numer z listy.' : 'Which paint should I quote? Choose a number from the list.');
    return respond(effectiveAction, [catalog, next].join('\n\n'), {}, false);
  }
  return respond(effectiveAction, catalog, {}, false);
}

export async function handleCatalogChat(request, env = process.env) {
  const config = appOrigin(env);
  if (!config || !['advisor', 'catalog'].includes(env.SMARTOFFER_CHAT_MODE)) {
    return json({ error: 'Czat jest niedostępny.' }, 503);
  }
  if (request.method !== 'GET' && request.headers.get('origin') !== config.origin) {
    return json({ error: 'Niedozwolone źródło żądania.' }, 403);
  }
  let session;
  let claim;
  let lang = 'pl';
  try {
    session = await currentSession(request, config.local, env);
    if (!session) return json({ error: 'Please sign in.' }, 401);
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
    lang = input.lang;
    if (!await consumeLimit(`chat:account:${session.username}`, 20, 60, env)) return rateLimited();
    if (!await consumeLimit(`chat:daily:${session.username}`, 200, 86400, env)) {
      return rateLimited('Daily request limit reached.', 3600);
    }
    if (!await consumeLimit('chat:all', 120, 60, env)) return rateLimited();
    claim = await claimConversation(session, env);
    if (!claim) return json({ error: 'Poprzednie zapytanie jest w toku.' }, 409);

    const state = { criteria: null, products: [], messages: [], quote: null, ...claim.state };
    const reply = env.SMARTOFFER_CHAT_MODE === 'advisor' ? buildAdvisorReply : buildCatalogReply;
    const result = await runGatedChat(input, state, env, reply);
    // Builders may have provisionally updated products/criteria. A denied turn
    // releases the lease in finally and never writes those changes (or the quote).
    if (result.intent === 'restricted') return json(result.response);
    state.messages = [...state.messages, { role: 'user', content: input.original },
      { role: 'assistant', content: result.response.output }].slice(-20);
    state.quote = result.response.quote ?? state.quote;
    if (!await finishConversation(session, claim.lease, state, env)) {
      return json({ error: 'Rozmowa zmieniła się. Spróbuj ponownie.' }, 409);
    }
    claim = null;
    return json(result.response);
  } catch (error) {
    if (error?.message === 'decision_gate_unavailable') {
      return json({ error: lang === 'en'
        ? 'The Decision gateway is unavailable. This message was not saved.'
        : 'Bramka Decision jest niedostępna. Wiadomość nie została zapisana.' }, 503);
    }
    console.error('[catalog-chat]', error?.message || error, error?.stack);
    if (error instanceof ConversationModelOffline) {
      return json({ error: config.local
        ? 'Lokalny model rozmowy nie jest uruchomiony. Włącz usługę modelu przed wysłaniem wiadomości.'
        : 'Usługa rozmowy jest niedostępna.' }, 503);
    }
    if (error?.message === 'conversation_model_unavailable') {
      return json({ error: 'Model rozmowy jest chwilowo niedostępny. Spróbuj ponownie za chwilę.' }, 503);
    }
    if (error?.message === 'Catalog MCP unavailable') {
      return json({ error: lang === 'en' ? 'Catalog search is temporarily unavailable.'
        : 'Nie udało się przeszukać katalogu. Spróbuj ponownie za chwilę.' }, 503);
    }
    return json({ error: 'Czat jest chwilowo niedostępny.' }, 503);
  } finally {
    if (claim) await releaseConversation(session, claim.lease, env).catch(() => {});
  }
}
