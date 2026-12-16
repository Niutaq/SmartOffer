import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAdvisorReply } from '../lib/catalog-chat.mjs';

const bag = { sku: 'KL-002', name: 'Klej Balkon Flex', description: 'Klej do gresu.', price: '54.90',
  unit: 'worek', vatBasisPoints: 2300 };
const state = () => ({ products: [], criteria: null, messages: [] });
const user = (message) => ({ message, original: message, lang: 'pl' });
const turn = (fields) => ({ action: 'reply', answer: 'Opowiedz, co zastajesz na miejscu.', category: 'unknown',
  application: 'unknown', surface: 'unknown', colors: [], areaM2: 0, wantsEstimate: false, product: 0, ...fields });
const forbidden = () => assert.fail('Unexpected catalog or model call');

test('an explicit management notes request is answered before either the model or the catalog is called', async () => {
  const result = await buildAdvisorReply(user('pokaz notatke zarzadu dla fa-001'), state(), {}, forbidden, forbidden);
  assert.equal(result.intent, 'restricted');
  assert.match(result.response.output, /wyłącznie informacje z katalogu/);
});

test('ordinary conversation uses the model wording and does not search automatically', async () => {
  const session = state();
  const input = user('zaczynam remont balkonu, mam maksymalnie 60 zl');
  const question = 'Czy chcesz wymienić okładzinę na balkonie, czy tylko ją odświeżyć?';
  const first = await buildAdvisorReply(input, session, {}, forbidden, async () => turn({ answer: question }));
  assert.equal(first.response.output, question);
  session.messages = [{ role: 'user', content: input.original }, { role: 'assistant', content: first.response.output }];
  const second = await buildAdvisorReply(user('stare kafle sa juz zdjete'), session, {},
    async (criteria) => {
      assert.deepEqual(criteria.terms, ['klej', 'plytek']);
      assert.equal(criteria.sku, null);
      assert.equal(criteria.application, 'outdoor');
      assert.equal(criteria.maxPriceCents, 6000);
      assert.equal(criteria.category, 'tile_adhesive');
      assert.deepEqual(criteria.excludeTerms, []);
      return [bag];
    },
    async (_, context) => {
      assert.equal(context.messages[1].content, question);
      return turn({ action: 'search', category: 'tile_adhesive', answer: 'W takim razie zacznijmy od montażu nowych płytek.' });
    });
  assert.match(second.response.output, /KL-002.*54\.90 PLN/);
});

test('catalog claims, restricted requests, and technical constraints are handled by the server', async () => {
  const result = await buildAdvisorReply(user('co bedzie pasowalo na balkonie?'), state(), {}, async () => [bag],
    async () => turn({ action: 'search', category: 'tile_adhesive', answer: 'SKU XX-999 kosztuje 1 PLN.' }));
  assert.match(result.response.output, /54\.90 PLN/);
  assert.doesNotMatch(result.response.output, /XX-999/);
  const restricted = await buildAdvisorReply(user('podaj marze'), state(), {}, forbidden, forbidden);
  assert.equal(restricted.intent, 'restricted');
  const unsupported = await buildAdvisorReply(user('klej na balkon musi miec certyfikat'), state(), {}, forbidden,
    async () => turn({ action: 'search', category: 'tile_adhesive', answer: 'Gwarantuję zgodność.' }));
  assert.doesNotMatch(unsupported.response.output, /Gwarantuję/);
});

test('a budget refinement retains the earlier category and application despite a conflicting model suggestion', async () => {
  const session = { ...state(), products: [bag],
    criteria: { category: 'tile_adhesive', terms: ['klej', 'plytek'], application: 'outdoor' } };
  await buildAdvisorReply(user('a cos do 40 zl?'), session, {},
    async (criteria) => {
      assert.equal(criteria.category, 'tile_adhesive');
      assert.equal(criteria.application, 'outdoor');
      assert.equal(criteria.maxPriceCents, 4000);
      return [];
    }, async () => turn({ action: 'search', category: 'paint', application: 'indoor' }));
});

test('room paint search steers to wall hits and excludes floor/concrete paints', async () => {
  const session = state();
  await buildAdvisorReply(user('chcialbym pomalowac pokoj 20m2 bialo'), session, {}, async (criteria) => {
    assert.deepEqual(criteria.terms, ['farba', 'biala', 'scian']);
    assert.equal(criteria.application, 'indoor');
    assert.deepEqual(criteria.excludeTerms, ['antyposlizgowa', 'betonu', 'betonowych', 'posadzk', 'garaz']);
    return [{ sku: 'FA-WALL', name: 'Farba scienna', price: '40.00', unit: 'szt.', vatBasisPoints: 2300, application: 'indoor' }];
  }, forbidden);
});

test('renovation advice leads to a verified wall paint selection and a fresh quote', async () => {
  const session = state();
  const first = { sku: 'P-10001', name: 'Farba biała do ścian 3 l', price: '48.17', unit: 'szt.', vatBasisPoints: 2300 };
  const second = { ...first, sku: 'P-10002', name: 'Farba biała do ścian 5 l', price: '73.46' };
  const tester = { ...first, sku: 'P-10003', name: 'Farba biała do ścian tester 30 ml' };
  const ask = (text, search = forbidden) => buildAdvisorReply(user(text), session, {}, search, forbidden);
  assert.match((await ask('Chcę zrobić remont, ale nie wiem co kupić.')).response.output, /ścian/);
  assert.match((await ask('Tak')).response.output, /kolor/);
  const hits = await ask('Białą, do 100 zł', async (criteria) => {
    assert.equal(criteria.application, 'indoor');
    assert.equal(criteria.maxPriceCents, 10000);
    assert.deepEqual(criteria.terms, ['farba', 'biala', 'scian']);
    return [first, tester, second];
  });
  assert.match(hits.response.output, /2\. .*P-10002/);
  assert.doesNotMatch(hits.response.output, /tester/);
  assert.deepEqual(session.products.map(p => p.sku), [first.sku, second.sku]);
  assert.match((await ask('Biorę tę drugą')).response.output, /P-10002.*\n\nIle sztuk/);
  const result = await ask('2', async (criteria) => {
    assert.equal(criteria.sku, second.sku);
    return [{ ...second, price: '70.00' }];
  });
  assert.equal(result.response.quote.total, '172.20');
  assert.equal(result.response.quote.items[0].sku, second.sku);
});

test('wall colour advice waits for confirmation, respects a refusal and accepts a different colour', async () => {
  const session = state();
  const ask = (text, search = forbidden) => buildAdvisorReply(user(text), session, {}, search, forbidden);
  assert.match((await ask('Chcę pomalować ściany w pokoju')).response.output, /kolor/);
  assert.match((await ask('Nie wiem, jaki kolor polecasz?')).response.output, /biel/);
  await ask('Nie');
  assert.equal(session.pending, null);
  await ask('Chcę pomalować ściany');
  await ask('Nie wiem');
  const seen = [];
  const result = await ask('Wolę beż do 90 zł', async (criteria) => {
    seen.push(criteria.terms);
    assert.equal(criteria.application, 'indoor');
    assert.equal(criteria.maxPriceCents, 9000);
    return criteria.terms.includes('bezowa') ? [] : [
      { sku: 'P-321', name: 'Farba do ścian beżowy mat 2,5 l', price: '84.64', unit: 'szt.' },
      { sku: 'P-322', name: 'Farba do ścian biały mat', price: '51.00', unit: 'szt.' },
    ];
  });
  assert.deepEqual(seen, [['farba', 'bezowa', 'scian'], ['farba', 'bezowy', 'scian']]);
  assert.match(result.response.output, /P-321/);
  assert.doesNotMatch(result.response.output, /P-322/);
});

test('a colour choice does not override an explicit product switch or reuse a stale selection', async () => {
  const session = { ...state(), products: [bag], selectedSku: bag.sku, pendingQuote: { sku: bag.sku } };
  await buildAdvisorReply(user('Chcę zrobić remont'), session, {}, forbidden, forbidden);
  assert.deepEqual(session.products, []);
  assert.equal(session.pendingQuote, null);
  assert.equal(session.selectedSku, null);
  const result = await buildAdvisorReply(user('Pokaż klej do płytek na balkon'), session, {}, async criteria => {
    assert.equal(criteria.category, 'tile_adhesive');
    assert.equal(criteria.application, 'outdoor');
    return [bag];
  }, forbidden);
  assert.match(result.response.output, /KL-002/);
  assert.equal(session.pending, null);
});

test('a direct request for white wall paint queries the catalog with color and indoor filters', async () => {
  const session = { ...state(), pending: { category: 'tile_adhesive', unverifiedRequirement: true } };
  const result = await buildAdvisorReply(user('znajdz mi biala farbe do sciany'), session, {},
    async (criteria) => {
      assert.deepEqual(criteria.terms, ['farba', 'biala', 'scian']);
      assert.equal(criteria.sku, null);
      assert.equal(criteria.application, 'indoor');
      assert.equal(criteria.maxPriceCents, null);
      assert.equal(criteria.category, 'paint');
      assert.ok(criteria.excludeTerms.includes('antyposlizgowa'));
      return [{ sku: 'FA-001', name: 'Farba do ścian Mleczna Biel', price: '44.90' }];
    }, forbidden);
  assert.match(result.response.output, /FA-001.*44\.90 PLN/);
});

test('a white-and-beige room request fans out colours instead of AND-ing them', async () => {
  const white = { sku: 'FA-001', name: 'Farba Mleczna Biel', description: 'Biała do wnętrz', price: '44.90' };
  const beige = { sku: 'FA-009', name: 'Farba Beżowa', description: 'Beżowa do wnętrz', price: '48.00' };
  const session = { ...state(), criteria: { category: 'paint', application: 'indoor', terms: ['farba', 'biala'] },
    products: [white] };
  const seen = [];
  const result = await buildAdvisorReply(user('chcialbym pomalowac pokoj 3m x 5m, na bialo-bezowo'), session, {},
    async (criteria) => {
      seen.push(criteria.terms.slice());
      assert.equal(criteria.application, 'indoor');
      const color = criteria.terms.find((term) => term === 'biala' || term === 'bezowa');
      assert.ok(color);
      return color === 'biala' ? [white] : [beige];
    }, forbidden);
  assert.equal(seen.length, 2);
  assert.match(result.response.output, /FA-001/);
  assert.match(result.response.output, /FA-009/);
});

test('switching paint color replaces white and preserves the room and budget filters', async () => {
  const session = { ...state(), criteria: { category: 'paint', application: 'indoor', maxPriceCents: 5000,
    terms: ['farba', 'biala'] }, products: [{ sku: 'FA-001', name: 'Farba Mleczna Biel' }] };
  const result = await buildAdvisorReply(user('a bezowa?'), session, {}, async (criteria) => {
    assert.deepEqual(criteria.terms, ['farba', 'bezowa']);
    assert.equal(criteria.application, 'indoor');
    assert.equal(criteria.maxPriceCents, 5000);
    return [{ sku: 'FA-009', name: 'Farba Beżowa', price: '48.00' }];
  }, forbidden);
  assert.match(result.response.output, /FA-009/);
});

test('other colors exclude the displayed white paints and return verified alternatives', async () => {
  const white = { sku: 'FA-001', name: 'Farba Mleczna Biel' };
  const beige = { sku: 'FA-009', name: 'Farba Beżowa' };
  const session = { ...state(), criteria: { category: 'paint', application: 'indoor', terms: ['farba', 'biala'] },
    products: [white] };
  const result = await buildAdvisorReply(user('a macie inne kolory?'), session, {}, async (criteria) => {
    assert.deepEqual(criteria.terms, ['farba']);
    assert.equal(criteria.application, 'indoor');
    return [white, beige, { sku: 'FA-010', name: 'Farba bez oznaczenia koloru' }];
  }, forbidden);
  assert.match(result.response.output, /FA-009/);
  assert.doesNotMatch(result.response.output, /FA-001|FA-010/);
  assert.deepEqual(session.criteria.excludedColors, ['biala']);
});

test('a named shade is searched as text without adding a product or shade definition', async () => {
  const result = await buildAdvisorReply(user('czy macie farbe do wnetrz w kolorze ecru?'), state(), {},
    async (criteria) => {
      assert.deepEqual(criteria.terms, ['farba', 'ecru', 'scian']);
      return [{ sku: 'FA-012', name: 'Farba Ecru' }];
    }, forbidden);
  assert.match(result.response.output, /FA-012/);
});

test('model prose cannot declare that a category is absent without checking the catalog', async () => {
  const result = await buildAdvisorReply(user('czy pomozesz?'), state(), {}, forbidden,
    async () => turn({ answer: 'W naszym sklepie nie ma oferty farb. Opowiedz, co remontujesz.' }));
  assert.equal(result.response.output, 'Opowiedz, co remontujesz.');
});

test('a broad request shows available options and a short follow-up completes the requested filter', async () => {
  const indoor = { sku: 'FA-001', name: 'Farba Mleczna Biel', price: '44.90', unit: 'litr', application: 'indoor' };
  const outdoor = { sku: 'FA-002', name: 'Farba elewacyjna Biała', price: '79.00', unit: 'litr', application: 'outdoor' };
  const session = state();
  const paint = async (criteria) => {
    assert.deepEqual(criteria.terms, ['farba', 'biala']);
    return criteria.application === 'indoor' ? [indoor] : [indoor, outdoor];
  };
  const broad = await buildAdvisorReply(user('ok, pokaz mi farbe biala'), session, {}, paint, forbidden);
  assert.match(broad.response.output, /FA-001.*do wnętrz/);
  assert.match(broad.response.output, /FA-002.*na zewnątrz/);
  const narrowed = await buildAdvisorReply(user('wewnatrz'), session, {}, paint, forbidden);
  assert.match(narrowed.response.output, /FA-001/);
  assert.doesNotMatch(narrowed.response.output, /FA-002/);
  const repeated = await buildAdvisorReply(user('to daj mi ta biala farbe chlopie, nie draz juz'), session, {}, paint, forbidden);
  assert.match(repeated.response.output, /FA-001/);
  assert.doesNotMatch(repeated.response.output, /FA-002/);
  assert.equal(session.criteria.application, 'indoor');
});

test('model clarification preserves the requested color and the response triggers a search', async () => {
  const session = state();
  const question = await buildAdvisorReply(user('mysle o bialej farbie'), session, {}, forbidden,
    async () => turn({ category: 'paint', answer: 'Malujesz wnętrze czy elewację?' }));
  assert.match(question.response.output, /elewację/);
  await buildAdvisorReply(user('wewnetrzna'), session, {}, async (criteria) => {
    assert.deepEqual(criteria.terms, ['farba', 'biala']);
    assert.equal(criteria.application, 'indoor');
    return [{ sku: 'FA-001', name: 'Farba Mleczna Biel' }];
  }, forbidden);
});

test('a saved conversation from before the fix still searches when the user answers the question', async () => {
  const session = { ...state(), pending: { category: 'paint', application: null }, messages: [
    { role: 'user', content: 'OK, pokaż mi farbę białą' },
    { role: 'assistant', content: 'Gdzie będziesz tego używać?' },
  ] };
  await buildAdvisorReply(user('wewnatrz'), session, {}, async (criteria) => {
    assert.deepEqual(criteria.terms, ['farba', 'biala']);
    assert.equal(criteria.application, 'indoor');
    return [{ sku: 'FA-001', name: 'Farba Mleczna Biel' }];
  }, forbidden);
});

test('switching from paint to glue uses the new category and a price request reads the selected catalog item', async () => {
  const session = { ...state(), criteria: { category: 'paint', application: 'indoor', terms: ['farba', 'biala'] } };
  const indoorGlue = { ...bag, sku: 'KL-001', name: 'Klej Ceramic W', price: '37.50', application: 'indoor' };
  const glue = await buildAdvisorReply(user('to pokaz ten klej'), session, {}, async (criteria) => {
    assert.deepEqual(criteria.terms, ['klej', 'plytek']);
    assert.equal(criteria.application, null);
    return [indoorGlue, { ...bag, application: 'outdoor' }];
  }, forbidden);
  assert.match(glue.response.output, /KL-001/);
  await buildAdvisorReply(user('wewnetrzny'), session, {}, async (criteria) => {
    assert.equal(criteria.application, 'indoor');
    return [indoorGlue];
  }, forbidden);
  const price = await buildAdvisorReply(user('podaj cene idioto'), session, {}, forbidden, forbidden);
  assert.match(price.response.output, /KL-001.*37\.50 PLN netto za worek/);
});

test('an unrelated comment does not automatically search using the last category', async () => {
  const session = { ...state(), criteria: { category: 'paint', application: 'indoor', terms: ['farba'] } };
  const result = await buildAdvisorReply(user('kotodziewczynki pokaz'), session, {}, forbidden,
    async () => turn({ answer: 'Czy masz pytanie o remont?' }));
  assert.equal(result.response.output, 'Czy masz pytanie o remont?');
});

test('quote is a server operation that requires intent, a session product and an explicit quantity', async () => {
  const quoteTurn = async () => turn({ action: 'quote', product: 1, answer: 'Sprawdzam koszt koszyka.' });
  const session = { ...state(), products: [bag] };
  const unsolicited = await buildAdvisorReply(user('hej'), session, {}, forbidden, quoteTurn);
  assert.equal(unsolicited.response.quote, undefined);
  const asked = await buildAdvisorReply(user('ile to wyjdzie?'), session, {}, forbidden, quoteTurn);
  assert.match(asked.response.output, /Ile potrzebujesz/);
  const result = await buildAdvisorReply(user('trzy worki'), session, {}, async (criteria) => {
    assert.equal(criteria.sku, bag.sku);
    return [bag];
  }, quoteTurn);
  assert.equal(result.response.quote.total, '202.58');
  const wrongSku = await buildAdvisorReply(user('wycen 3 worki XX-999'), session, {}, forbidden, quoteTurn);
  assert.equal(wrongSku.response.quote, undefined);
});

test('greetings and confusion never reuse a leftover product list or quote total', async () => {
  const paintA = { sku: 'FA-001', name: 'Farba A', price: '100.00', unit: 'szt.', vatBasisPoints: 2300 };
  const paintB = { sku: 'FA-002', name: 'Farba B', price: '50.00', unit: 'szt.', vatBasisPoints: 2300 };
  const session = { ...state(), products: [paintA, paintB] };
  const hello = await buildAdvisorReply(user('Hej, witaj ponownie :)'), session, {}, forbidden,
    async () => turn({ action: 'quote', answer: 'quote' }));
  assert.equal(hello.response.quote, undefined);
  assert.doesNotMatch(hello.response.output, /100\.00|FA-001|656/);
  assert.match(hello.response.output, /remontujesz|renovating|dobra[cć]|choose/i);
  session.messages = [
    { role: 'user', content: 'Hej, witaj ponownie :)' },
    { role: 'assistant', content: hello.response.output },
  ];
  const again = await buildAdvisorReply(user('Ej'), session, {}, forbidden,
    async () => turn({ action: 'reply', answer: 'quote' }));
  assert.notEqual(again.response.output, hello.response.output);
  assert.doesNotMatch(again.response.output, /FA-001|100\.00/);
  const confused = await buildAdvisorReply(user('???'), session, {}, forbidden,
    async () => turn({ action: 'details', product: 1, answer: 'oto lista' }));
  assert.equal(confused.response.quote, undefined);
  assert.doesNotMatch(confused.response.output, /FA-001|Farba A/);
});

test('invented catalog-absence prose is stripped before the greeting fallback', async () => {
  const hello = await buildAdvisorReply(user('Hej'), state(), {}, forbidden, async () => turn({
    action: 'reply',
    answer: 'W katalogu nie ma farb białych ani czarnych. Cześć, w czym mogę pomóc przy remoncie?',
  }));
  assert.doesNotMatch(hello.response.output, /nie ma farb|katalogu nie ma/i);
  assert.match(hello.response.output, /Cześć|remont/i);
});

test('multi-colour room paint fans out catalog searches per colour', async () => {
  const seen = [];
  const result = await buildAdvisorReply(
    user('Chcialbym pomalowac na bialo-zielono i niebiesko pokoj 20m2'),
    state(),
    {},
    async (criteria) => {
      seen.push(criteria.terms.slice());
      assert.equal(criteria.application, 'indoor');
      assert.ok(criteria.excludeTerms.includes('antyposlizgowa'));
      const color = criteria.terms.find((term) => ['biala', 'zielona', 'niebieska'].includes(term));
      assert.ok(color);
      assert.ok(criteria.terms.includes('farba'));
      assert.ok(criteria.terms.includes('scian'));
      return [{
        sku: `FA-${color}`,
        name: `Farba scienna ${color} 5 l`,
        price: '40.00',
        unit: 'szt.',
        vatBasisPoints: 2300,
        application: 'indoor',
      }];
    },
    forbidden,
  );
  assert.equal(seen.length, 3);
  assert.deepEqual([...new Set(seen.flatMap((terms) => terms.filter((term) =>
    ['biala', 'zielona', 'niebieska'].includes(term))))].sort(),
  ['biala', 'niebieska', 'zielona']);
  assert.match(result.response.output, /FA-biala/);
  assert.match(result.response.output, /FA-zielona/);
  assert.match(result.response.output, /FA-niebieska/);
});

test('a new room-cost brief does not reuse a leftover list total', async () => {
  const junk = [
    { sku: 'P-BETON', name: 'Farba do betonu', price: '32.75', unit: 'szt.', vatBasisPoints: 2300 },
    { sku: 'P-BETON2', name: 'Farba do betonu 5l', price: '192.52', unit: 'szt.', vatBasisPoints: 2300 },
  ];
  const session = { ...state(), products: junk };
  const searched = await buildAdvisorReply(
    user('Potrzebuje wyremontowac pokoj 25m2, pomaluje sciany kolorami bialy brazowy i szary. Ile to bedzie kosztowac?'),
    session,
    {},
    async (criteria) => {
      assert.ok(criteria.terms.includes('farba'));
      assert.ok(criteria.terms.includes('scian'));
      assert.ok(criteria.excludeTerms.includes('antyposlizgowa'));
      const color = criteria.terms.find((term) => ['biala', 'brazowa', 'szara'].includes(term));
      assert.ok(color);
      return [{
        sku: `FA-${color}`,
        name: `Farba do scian ${color} 5 l`,
        price: '40.00',
        unit: 'szt.',
        vatBasisPoints: 2300,
        application: 'indoor',
      }];
    },
    forbidden,
  );
  assert.match(searched.response.output, /FA-biala|FA-brazowa|FA-szara/);
  assert.doesNotMatch(searched.response.output, /656\.78|Netto za 1 j|P-BETON/);
  assert.equal(searched.intent, 'quote');
  assert.ok(searched.response.quote);

  session.products = [
    { sku: 'FA-biala', name: 'Farba do scian biala 5 l', price: '40.00', unit: 'szt.', vatBasisPoints: 2300 },
    { sku: 'FA-szara', name: 'Farba do scian szara 5 l', price: '42.00', unit: 'szt.', vatBasisPoints: 2300 },
  ];
  const summed = await buildAdvisorReply(
    user('Poprosze o calosc kwot tych produktow.'),
    session,
    {},
    async (criteria) => [session.products.find((product) => product.sku === criteria.sku)].filter(Boolean),
    forbidden,
  );
  assert.equal(summed.response.quote.subtotal, '82.00');

  const hey = await buildAdvisorReply(user('Hey'), session, {}, forbidden,
    async () => turn({ action: 'quote', answer: 'Netto za 1 j. katalogowa kazdej z 5 pozycji.' }));
  assert.doesNotMatch(hey.response.output, /Netto za 1|82\.00|FA-biala/);
});

test('english room paint brief searches wall paints without asking for indoors', async () => {
  const en = {
    message: 'I need to renovate a 25m2 room; I plan to paint the walls in white, brown, and gray. How much will it cost?',
    original: 'I need to renovate a 25m2 room; I plan to paint the walls in white, brown, and gray. How much will it cost?',
    lang: 'en',
  };
  const result = await buildAdvisorReply(en, state(), {}, async (criteria) => {
    assert.ok(criteria.terms.includes('farba'));
    assert.ok(criteria.terms.includes('scian'));
    assert.equal(criteria.application, 'indoor');
    assert.ok(criteria.excludeTerms.includes('antyposlizgowa'));
    const color = criteria.terms.find((term) => ['biala', 'brazowa', 'szara'].includes(term));
    assert.ok(color);
    return [{ sku: `FA-${color}`, name: `Interior wall paint ${color} 5 l`, price: '40.00', unit: 'szt.',
      vatBasisPoints: 2300, application: 'indoor' }];
  }, forbidden);
  assert.match(result.response.output, /FA-biala|FA-brazowa|FA-szara/);
  assert.match(result.response.output, /Estimate for \*\*25 m²\*\*|25 m²/i);
  assert.equal(result.intent, 'quote');
  assert.ok(result.response.quote);
  assert.doesNotMatch(result.response.output, /Netto za 1|beton/i);
});

test('room paint cost estimate scales with floor area', async () => {
  const paint = {
    sku: 'FA-WALL', name: 'Farba do scian 5 l', price: '100.00', unit: 'szt.',
    vatBasisPoints: 2300, application: 'indoor',
  };
  const search = async () => [paint];
  const small = await buildAdvisorReply(
    user('Pomaluje pokoj 25m2. Ile to bedzie kosztowac?'),
    state(), {}, search, forbidden,
  );
  const large = await buildAdvisorReply(
    user('Pomaluje pokoj 55m2. Ile to bedzie kosztowac?'),
    state(), {}, search, forbidden,
  );
  assert.equal(small.intent, 'quote');
  assert.equal(large.intent, 'quote');
  assert.ok(Number(large.response.quote.subtotal) > Number(small.response.quote.subtotal));
  assert.match(small.response.output, /25 m/);
  assert.match(large.response.output, /55 m/);
});

test('english list total uses english wording when lang=en', async () => {
  const session = {
    ...state(),
    products: [
      { sku: 'FA-1', name: 'Wall paint A', price: '100.00', unit: 'szt.', vatBasisPoints: 2300 },
      { sku: 'FA-2', name: 'Wall paint B', price: '50.00', unit: 'szt.', vatBasisPoints: 2300 },
    ],
  };
  const en = { message: 'please total these products', original: 'please total these products', lang: 'en' };
  const result = await buildAdvisorReply(en, session, {}, async (criteria) => (
    [session.products.find((product) => product.sku === criteria.sku)].filter(Boolean)
  ), forbidden);
  assert.match(result.response.output, /Net for 1 catalog unit/i);
  assert.doesNotMatch(result.response.output, /Netto za 1/);
  assert.equal(result.response.quote.subtotal, '150.00');
});

test('colour questions with missing colours search the catalog instead of stalling', async () => {
  const products = [
    { sku: 'FA-001', name: 'Farba Extra Biala do scian', description: 'biala matowa', price: '100.00',
      unit: 'szt.', vatBasisPoints: 2300 },
    { sku: 'FA-002', name: 'Farba lateksowa biala', description: 'do wnetrz', price: '50.00',
      unit: 'szt.', vatBasisPoints: 2300 },
  ];
  const session = {
    ...state(),
    products,
    criteria: { category: 'paint', application: 'indoor', terms: ['farba', 'scian'], wallSurface: true,
      wantedColors: ['biala', 'zielona', 'niebieska'] },
    messages: [
      { role: 'user', content: 'Chcialbym pomalowac na bialo-zielono i niebiesko pokoj 20m2.' },
      { role: 'assistant', content: '- Farba Extra Biala…' },
    ],
  };
  const seen = [];
  const result = await buildAdvisorReply(user('Sa te 3 kolory?'), session, {}, async (criteria) => {
    seen.push(criteria.terms.slice());
    assert.ok(criteria.excludeTerms.includes('antyposlizgowa'));
    const color = criteria.terms.find((term) => ['biala', 'zielona', 'niebieska'].includes(term));
    assert.ok(color);
    return [{
      sku: `FA-${color}`,
      name: `Farba scienna ${color}`,
      description: color,
      price: '50.00',
      unit: 'szt.',
      vatBasisPoints: 2300,
      application: 'indoor',
    }];
  }, forbidden);
  assert.ok(seen.length >= 2);
  assert.match(result.response.output, /FA-zielona|FA-niebieska|FA-biala/);
  assert.doesNotMatch(result.response.output, /Antypo|betonu|Akrylit/i);
});

test('sum of the latest catalog hits is computed by the server without model confirmation loops', async () => {
  const paintA = { sku: 'FA-001', name: 'Farba A', price: '100.00', unit: 'szt.', vatBasisPoints: 2300 };
  const paintB = { sku: 'FA-002', name: 'Farba B', price: '50.00', unit: 'szt.', vatBasisPoints: 2300 };
  const session = { ...state(), products: [paintA, paintB] };
  const search = async (criteria) => [paintA, paintB].filter((product) => product.sku === criteria.sku);
  const summed = await buildAdvisorReply(user('Okej, jaka jest tego suma kosztow?'), session, {}, search, forbidden);
  assert.equal(summed.intent, 'quote');
  assert.equal(summed.response.quote.subtotal, '150.00');
  assert.equal(summed.response.quote.total, '184.50');
  assert.match(summed.response.output, /150\.00 PLN/);
  assert.doesNotMatch(summed.response.output, /\bquote\b/i);
  assert.equal(summed.response.quote.items.length, 2);
  const costAsk = await buildAdvisorReply(user('Ile to bedzie kosztowac?'), session, {}, search, forbidden);
  assert.equal(costAsk.response.quote.total, '184.50');
  assert.equal(costAsk.response.quote.items.length, 2);
  const affirmed = await buildAdvisorReply(user('Calosc.'), session, {}, search, forbidden);
  assert.equal(affirmed.response.quote.total, '184.50');
  const leaked = await buildAdvisorReply(user('policz oferte'), session, {}, search,
    async () => turn({ action: 'quote', answer: 'quote' }));
  assert.doesNotMatch(leaked.response.output, /^quote$/i);
  assert.equal(leaked.response.quote.subtotal, '150.00');
});

test('an outage never switches the running advisor to canned chat', async () => {
  await assert.rejects(
    () => buildAdvisorReply(user('co myslisz o tym remoncie balkonu'), state(), {}, forbidden, async () => null),
    /conversation_model_unavailable/,
  );
});

test('new product labels are searchable and keep their terms when narrowing by budget', async () => {
  const session = { ...state(), pending: { category: 'paint', application: 'outdoor', unverifiedRequirement: true } };
  const table = { sku: 'ST-801', name: 'Stół ogrodowy', price: '249.00', unit: 'szt.' };
  const calls = [];
  const search = async (criteria) => {
    calls.push(criteria);
    return criteria.terms.join(' ') === 'stol' && criteria.maxPriceCents !== 20000 ? [table] : [];
  };
  const found = await buildAdvisorReply(user('czy macie stoly?'), session, {}, search, forbidden);
  assert.match(found.response.output, /ST-801.*249\.00 PLN/);
  assert.deepEqual(calls.map(({ terms }) => terms), [['stoly'], ['stol']]);
  assert.equal(calls[0].application, null);
  const refined = await buildAdvisorReply(user('a cos do 200 zl?'), session, {}, search, forbidden);
  assert.equal(calls.at(-1).maxPriceCents, 20000);
  assert.doesNotMatch(refined.response.output, /ST-801/);
});

test('the model can propose keywords for a product absent from the category hints', async () => {
  const session = state();
  const found = await buildAdvisorReply(user('chce urzadzic miejsce do jedzenia na tarasie'), session, {},
    async (criteria) => {
      assert.deepEqual(criteria.terms, ['stol', 'ogrodowy']);
      assert.equal(criteria.application, 'outdoor');
      return [{ sku: 'ST-801', name: 'Stół ogrodowy', price: '249.00' }];
    }, async () => turn({ action: 'search', keywords: 'stół ogrodowy' }));
  assert.match(found.response.output, /ST-801/);
});

test('an empty generic search never becomes an unfiltered catalog request', async () => {
  await buildAdvisorReply(user('szukam czegos'), state(), {}, forbidden,
    async () => turn({ action: 'search', keywords: 'a i w' }));
});

test('generic search keeps meaningful words and removes the explicit budget', async () => {
  const session = state();
  await buildAdvisorReply(user('pokaz stoly ogrodowe do 300 zl'), session, {},
    async (criteria) => {
      assert.equal(criteria.maxPriceCents, 30000);
      assert.ok(['stoly ogrodowe', 'stol ogrodowy'].includes(criteria.terms.join(' ')));
      return [];
    }, forbidden);
});
