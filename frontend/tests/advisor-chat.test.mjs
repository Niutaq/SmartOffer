import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAdvisorReply } from '../lib/catalog-chat.mjs';

const bag = { sku: 'KL-002', name: 'Klej Balkon Flex', description: 'Klej do gresu.', price: '54.90',
  unit: 'worek', vatBasisPoints: 2300 };
const state = () => ({ products: [], criteria: null, messages: [] });
const user = (message) => ({ message, original: message, lang: 'pl' });
const turn = (fields) => ({ action: 'reply', answer: 'Opowiedz, co zastajesz na miejscu.', category: 'unknown',
  application: 'unknown', product: 0, ...fields });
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
      assert.deepEqual(criteria, {
        terms: ['klej', 'plytek'], sku: null, application: 'outdoor', maxPriceCents: 6000, category: 'tile_adhesive',
      });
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

test('a direct request for white wall paint queries the catalog with color and indoor filters', async () => {
  const session = { ...state(), pending: { category: 'tile_adhesive', unverifiedRequirement: true } };
  const result = await buildAdvisorReply(user('znajdz mi biala farbe do sciany'), session, {},
    async (criteria) => {
      assert.deepEqual(criteria, {
        terms: ['farba', 'biala'], sku: null, application: 'indoor', maxPriceCents: null, category: 'paint',
      });
      return [{ sku: 'FA-001', name: 'Farba do ścian Mleczna Biel', price: '44.90' }];
    }, forbidden);
  assert.match(result.response.output, /FA-001.*44\.90 PLN/);
});

test('a white-and-beige room request cannot return plain white paint', async () => {
  const white = { sku: 'FA-001', name: 'Farba Mleczna Biel', description: 'Biała do wnętrz', price: '44.90' };
  const session = { ...state(), criteria: { category: 'paint', application: 'indoor', terms: ['farba', 'biala'] },
    products: [white] };
  const result = await buildAdvisorReply(user('chcialbym pomalowac pokoj 3m x 5m, na bialo-bezowo'), session, {},
    async (criteria) => {
      assert.deepEqual(criteria.terms, ['farba', 'biala', 'bezowa']);
      assert.equal(criteria.application, 'indoor');
      return [white];
    }, forbidden);
  assert.match(result.response.output, /brak|nie znalazłem/i);
  assert.doesNotMatch(result.response.output, /FA-001/);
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
      assert.deepEqual(criteria.terms, ['farba', 'ecru']);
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

test('an outage never switches the running advisor to canned chat', async () => {
  await assert.rejects(() => buildAdvisorReply(user('czesc'), state(), {}, forbidden, async () => null),
    /conversation_model_unavailable/);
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
