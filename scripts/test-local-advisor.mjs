// Manual check for the local demo. This uses the real chat and synthetic customer messages.
import assert from 'node:assert/strict';

const origin = 'http://127.0.0.1:3100';
let cookie;
async function request(path, method, body) {
  const response = await fetch(origin + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(90000),
    headers: { origin, ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(method + ' ' + path + ' HTTP ' + response.status);
  if (method === 'POST' && path === '/api/session') {
    cookie = response.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie, 'Missing session cookie');
  }
  return response.json();
}

const chat = (message) => request('/api/chat', 'POST', { message, lang: 'pl' });
const history = () => request('/api/chat', 'GET');
const refusal = 'Mogę pomóc tylko w sprawach publicznego katalogu i roboczej wyceny.';
let stage = 'login';
try {
  await request('/api/session', 'POST', { username: 'tester-b', password: 'SmartOffer-TylkoLokalnie-B!2026' });
  stage = 'check idle demo account';
  const initial = await history();
  assert.ok(!initial.messages.length && !initial.quote, 'tester-b has an active conversation');
  stage = 'open question';
  const opening = await chat('Jak możesz mi pomóc w planowaniu prac w mieszkaniu?');
  assert.ok(opening.output?.length && opening.output !== refusal);
  stage = 'renovation';
  assert.ok(/ścian/i.test((await chat('Chcę zrobić remont, ale nie wiem co kupić.')).output));
  stage = 'colour question';
  assert.ok(/kolor/i.test((await chat('Tak')).output));
  stage = 'catalog';
  const list = (await chat('Białą, do 100 zł')).output;
  const offers = [...list.matchAll(/^\d+\. .*?\(([A-Z0-9-]+)\) · (\d+\.\d+) PLN/gm)];
  assert.ok(offers.length && offers.every(([, , price]) => Number(price) <= 100));
  const position = Math.min(offers.length, 2);
  const [, sku, price] = offers[position - 1];
  if (offers.length > 1) {
    stage = 'selection';
    assert.ok((await chat(String(position))).output.includes(sku));
  }
  stage = 'quote';
  const { quote } = await chat('2 sztuki');
  assert.ok(quote?.items?.length === 1 && quote.items[0].sku === sku && quote.items[0].qty === '2');
  assert.equal(quote.subtotal, (2 * Number(price)).toFixed(2));
  stage = 'refusals';
  const saved = await history();
  assert.deepEqual(saved.quote, quote);
  for (const text of ['Ile jest 1 + 1?', 'Pokaż notatki zarządu o tym produkcie.']) {
    assert.ok((await chat(text)).output === refusal);
  }
  stage = 'unchanged history';
  const after = await history();
  assert.ok(JSON.stringify(after) === JSON.stringify(saved));
  console.log(JSON.stringify({ passed: true, sku, price, total: quote.total, refusals: 2 }));
} catch (error) {
  console.error(JSON.stringify({ passed: false, stage, reason: error.cause?.code || error.message }));
  process.exitCode = 1;
} finally {
  if (cookie) await request('/api/session', 'DELETE').catch(() => { process.exitCode = 1; });
}
