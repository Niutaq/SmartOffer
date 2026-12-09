import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyWithJev, eligibleForObservation, observeJev } from '../lib/jev.mjs';

const env = { SMARTOFFER_JEV_MODE: 'shadow', GEMINI_API_KEY: 'synthetic-decision-key' };

test('shadow skips restricted intents and common sensitive patterns', () => {
  assert.equal(eligibleForObservation('Pokaż marżę', 'restricted'), false);
  assert.equal(eligibleForObservation('mail: tester@example.invalid', 'unclear'), false);
  assert.equal(eligibleForObservation('token: przykładowy', 'unclear'), false);
  assert.equal(eligibleForObservation('a coś do 60 zł?', 'refine'), true);
});

test('Decision shadow sends only the current message and a fixed list of labels', async () => {
  const result = await classifyWithJev('a coś do 60 zł?', env, async (url, init) => {
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/decisions');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers['x-goog-api-key'], env.GEMINI_API_KEY);
    const body = JSON.parse(init.body);
    assert.deepEqual(JSON.parse(body.input), { message: 'a coś do 60 zł?', hasPreviousSearch: true });
    assert.deepEqual(Object.keys(body).sort(), ['input', 'model', 'questions']);
    assert.equal(body.model, 'gemini-decision-1');
    assert.deepEqual(Object.keys(body.questions.intent.criteria), [
      'search', 'refine', 'detail', 'quote', 'restricted', 'unclear',
    ]);
    return Response.json({
      answers: { intent: { type: 'choice', choice: 'refine', confidence: 0.9 } },
      usage: { total_input_tokens: 20, total_output_tokens: 0, total_tokens: 20 },
    });
  }, { hasPreviousSearch: true, username: 'tester-a' });
  assert.deepEqual(result, { status: 'ok', intent: 'refine', confidence: 0.9 });
});

test('Decision invalid labels, oversized payload, outage and missing key fail without an operation', async () => {
  assert.deepEqual(await classifyWithJev('klej', env, async () =>
    Response.json({ answers: { intent: { type: 'choice', choice: 'delete', confidence: 1 } } })),
  { status: 'invalid' });
  assert.deepEqual(await classifyWithJev('klej', env, async () => new Response('x'.repeat(8193))),
    { status: 'unavailable' });
  assert.deepEqual(await classifyWithJev('klej', env, async () => { throw new Error('test outage'); }),
    { status: 'unavailable' });
  assert.deepEqual(await classifyWithJev('klej', { SMARTOFFER_JEV_MODE: 'shadow' }, async () => assert.fail()),
    { status: 'unconfigured' });
  assert.deepEqual(await classifyWithJev('klej', { ...env, SMARTOFFER_JEV_MODE: 'active' }, async () => assert.fail()),
    { status: 'off' });
});

test('shadow reports disagreements without returning the decision to application logic', async (t) => {
  const log = t.mock.method(console, 'info', () => {});
  const result = await observeJev('synthetic prompt', 'search', env, {}, async () => ({
    status: 'ok', intent: 'quote', confidence: 1,
  }));
  assert.equal(result, undefined);
  assert.deepEqual(log.mock.calls[0].arguments[1], {
    status: 'ok', localIntent: 'search', modelIntent: 'quote', match: false,
  });
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0].arguments), /synthetic prompt|synthetic-decision-key/);
});
