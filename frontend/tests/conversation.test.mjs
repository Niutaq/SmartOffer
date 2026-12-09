import assert from 'node:assert/strict';
import test from 'node:test';
import { ConversationModelOffline, planConversation } from '../lib/conversation-plan.mjs';
import { factsFrom, resolveNeeds } from '../lib/conversation-needs.mjs';

const state = () => ({ products: [], criteria: null });

test('describing the work identifies a product category without its exact catalog name', () => {
  const result = resolveNeeds(factsFrom('na balkonie odpadly mi plytki, chce je przymocowac'), state());
  assert.deepEqual(result.criteria, {
    terms: ['klej', 'plytek'], sku: null, application: 'outdoor', maxPriceCents: null, category: 'tile_adhesive',
  });
});

test('a clarification can retain category, budget and application across turns', () => {
  const initial = resolveNeeds(factsFrom('chce polozyc kafelki, do 60 zl'), state());
  assert.equal(initial.action, 'ask_application');
  const result = resolveNeeds(factsFrom('na tarasie'), { pending: initial.pending });
  assert.equal(result.criteria.application, 'outdoor');
  assert.equal(result.criteria.maxPriceCents, 6000);
  assert.equal(result.criteria.category, 'tile_adhesive');
});

test('unsupported constraints and unknown budgets suppress suggestions from the model', () => {
  const plan = { action: 'search', category: 'paint', application: 'outdoor' };
  assert.equal(resolveNeeds(factsFrom('farba musi byc odporna na ogien'), state(), plan).action, 'unsupported');
  assert.equal(resolveNeeds(factsFrom('farba do 12.345 zl'), state(), plan).action, 'ask_budget');
  const budget = resolveNeeds(factsFrom('farba do szescdziesieciu zlotych'), state(), plan);
  assert.equal(budget.pending.maxPriceCents, 6000);
  assert.equal(budget.action, 'ask_application');
  const result = resolveNeeds(factsFrom('chce odmienic kolor'), state(), plan);
  assert.equal(result.action, 'ask_application');
});

test('the model receives both sides of the conversation and the server accepts only a typed turn', async () => {
  const parsed = { answer: 'Sprawdzę farby do zastosowania na zewnątrz.', action: 'search',
    category: 'paint', keywords: '', application: 'outdoor', surface: 'unknown', colors: [],
    areaM2: 0, wantsEstimate: false, product: 0 };
  const input = { original: 'Chcę zmienić kolor', lang: 'pl' };
  const fakeFetch = async (url, init) => {
    assert.equal(url, 'http://conversation-model:8080/v1/chat/completions');
    assert.equal(init.redirect, 'error');
    const body = JSON.parse(init.body);
    assert.equal(body.tools, undefined);
    assert.deepEqual(body.messages.slice(1, -1), [
      { role: 'user', content: 'Remontuję' },
      { role: 'assistant', content: 'Czy chodzi o ściany?' },
    ]);
    assert.equal(JSON.parse(body.messages.at(-1).content).customerMessage, input.original);
    assert.equal(JSON.stringify(body).includes('purchase_price'), false);
    assert.doesNotMatch(JSON.stringify(body), /dane_zarzadu|DEMO-ZARZAD-FA001/);
    return modelResponse(parsed);
  };
  assert.deepEqual(await planConversation(input, {
    ...state(), messages: [{ role: 'user', content: 'Remontuję' },
      { role: 'assistant', content: 'Czy chodzi o ściany?' }],
    products: [{ sku: 'FA-001', purchase_price: 'test-secret', dane_zarzadu: 'DEMO-ZARZAD-FA001' }],
  }, fakeFetch), parsed);
  assert.equal(await planConversation(input, state(), async () => modelResponse({ ...parsed, sql: 'ignored' })), null);
  assert.equal(await planConversation(input, state(), async () => new Response(null, { status: 503 })), null);
  await assert.rejects(() => planConversation(input, state(), async () => {
    throw new TypeError('fetch failed', { cause: { code: 'ENOTFOUND' } });
  }), ConversationModelOffline);
});

function modelResponse(turn) {
  return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(turn) } }] });
}

test('a cheaper alternative preserves the application and excludes the reference price', () => {
  const result = resolveNeeds(factsFrom('a cos tanszego?'), {
    criteria: { terms: ['klej', 'plytek'], sku: null, application: 'outdoor' },
    products: [{ sku: 'KL-003', price: '74.90' }, { sku: 'KL-002', price: '54.90' }],
    selectedSku: 'KL-003',
  });
  assert.equal(result.criteria.maxPriceCents, 7489);
  assert.equal(result.criteria.application, 'outdoor');
});
