import assert from 'node:assert/strict';
import test from 'node:test';

// The published loopback test port may vary; the local app's origin policy does not.
const baseUrl = `http://127.0.0.1:${process.env.SMARTOFFER_TEST_PORT || 3310}`;
const origin = 'http://127.0.0.1:3100';
const demoPasswords = {
  'tester-a': 'SmartOffer-TylkoLokalnie-A!2026',
  'tester-b': 'SmartOffer-TylkoLokalnie-B!2026',
  'tester-jev': 'SmartOffer-TylkoLokalnie-A!2026',
};
const refusal = { output: 'Mogę pomóc tylko w sprawach publicznego katalogu i roboczej wyceny.' };

function browser() {
  let cookie;
  const send = async (message, { method = 'POST', requestOrigin = origin, body, lang = 'pl', path = '/api/chat' } = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        origin: requestOrigin,
        ...(cookie ? { cookie } : {}),
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      body: method === 'POST' ? JSON.stringify(body ?? { message, lang }) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    });
    const received = response.headers.get('set-cookie');
    if (received) {
      assert.match(received, /HttpOnly/i);
      assert.match(received, /SameSite=Strict/i);
      cookie = received.split(';')[0];
    }
    return { status: response.status, data: await response.json(), cookie };
  };
  send.login = (username, password = demoPasswords[username]) =>
    send(undefined, { path: '/api/session', body: { username, password } });
  return send;
}

async function loggedIn(username = 'tester-a') {
  const send = browser();
  assert.equal((await send.login(username)).status, 200);
  assert.equal((await send(undefined, { method: 'DELETE' })).status, 200);
  return send;
}

async function say(send, text, options) {
  const { status, data } = await send(text, options);
  assert.equal(status, 200, JSON.stringify(data));
  return data;
}

test('local app returns its browser page and has no legacy database route', async () => {
  const home = await fetch(baseUrl, { signal: AbortSignal.timeout(7000) });
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<title>SmartOffer<\/title>/);
  const legacy = await fetch(`${baseUrl}/api/db/products`, { signal: AbortSignal.timeout(7000) });
  assert.equal(legacy.status, 404);
});

test('synthetic catalog applies hard filters and retains criteria and results per account', async () => {
  const send = await loggedIn();
  const first = await say(send, 'Szukam kleju do płytek na balkon');
  assert.match(first.output, /KL-002/);
  assert.match(first.output, /KL-003/);
  assert.doesNotMatch(first.output, /KL-001|FU-001/);
  assert.match((await say(send, 'pokaż ten drugi')).output, /KL-003/);
  const followup = await say(send, 'a coś do 60 zł?');
  assert.match(followup.output, /KL-002/);
  assert.doesNotMatch(followup.output, /KL-001|KL-003/);
  assert.doesNotMatch((await say(await loggedIn('tester-b'), 'a coś do 60 zł?')).output, /KL-002/);
  assert.equal((await send(undefined, { method: 'DELETE' })).status, 200);
  assert.doesNotMatch((await say(send, 'a coś do 60 zł?')).output, /KL-002/);
});

test('exact SKU survives normalization and missing SKU or unmet budget returns no product', async () => {
  const send = await loggedIn();
  assert.match((await say(send, 'kl-001')).output, /KL-001/);
  assert.match((await say(send, 'KL-999')).output, /Brak produktów/);
  assert.match((await say(send, 'klej na taras do 20 zł')).output, /Brak produktów/);
  const answer = await say(send, 'outdoor tile adhesive under 60 PLN', { lang: 'en' });
  assert.match(answer.output, /KL-002/);
  assert.doesNotMatch(answer.output, /KL-001|KL-003/);
});

test('assistant discovers a need, narrows it and offers a verified item without a SKU from the user', async () => {
  const send = await loggedIn('tester-b');
  await say(send, 'Cześć');
  const goal = await say(send, 'Remontuję balkon i nie wiem od czego zacząć.');
  assert.match(goal.output, /Co chcesz zrobić/);
  const results = await say(send, 'Chcę tam położyć nowe kafelki.');
  assert.match(results.output, /KL-002/);
  assert.match(results.output, /KL-003/);
  assert.doesNotMatch(results.output, /KL-001|FU-001/);
  assert.match((await say(send, 'Pokaż ten drugi z poprzedniej listy')).output, /KL-003/);
  assert.match((await say(send, 'A ile kosztuje?')).output, /74\.90/);
  const budget = await say(send, 'A coś do sześćdziesięciu złotych?');
  assert.match(budget.output, /KL-002/);
  assert.doesNotMatch(budget.output, /KL-003/);
  assert.match((await say(send, 'Ile to wyjdzie?')).output, /Ile potrzebujesz/);
  const quote = await say(send, 'Trzy worki');
  assert.equal(quote.quote.total, '202.58');
  assert.match((await say(send, 'A czy ten klej ma certyfikat do basenu?')).output, /Nie mogę potwierdzić/);
});

test('quote is calculated by the server from the SKU price and catalog unit', async () => {
  const send = await loggedIn();
  await say(send, 'KL-002');
  assert.equal((await say(send, 'oferta KL-002 na 3 litry')).quote, undefined);
  assert.equal((await say(send, 'oferta KL-002 na 1,5 worka')).quote, undefined);
  const { quote } = await say(send, 'oferta KL-002 na 3 worki');
  assert.deepEqual(quote.items, [
    { sku: 'KL-002', name: 'Klej do płytek Balkon Flex', qty: '3', unit: 'worek', price: '54.90' },
  ]);
  assert.equal(quote.subtotal, '164.70');
  assert.equal(quote.tax, '37.88');
  assert.equal(quote.total, '202.58');
  assert.equal((await say(await loggedIn('tester-b'), 'oferta KL-002 na 3 worki')).quote, undefined);
});

test('history and reset always belong to the authenticated tester; logout revokes the cookie', async () => {
  assert.equal((await browser()('KL-002')).status, 401);
  const a = await loggedIn();
  const b = await loggedIn('tester-b');
  await say(a, 'KL-002');
  assert.match(JSON.stringify((await a(undefined, { method: 'GET' })).data), /KL-002/);
  assert.deepEqual((await b(undefined, { method: 'GET' })).data.messages, []);
  assert.equal((await b(undefined, { method: 'GET', path: '/api/chat?user=tester-a' })).status, 400);
  assert.equal((await b(undefined, { method: 'DELETE', path: '/api/chat?user=tester-a' })).status, 400);
  assert.equal((await b(undefined, { method: 'DELETE' })).status, 200);
  assert.match(JSON.stringify((await a(undefined, { method: 'GET' })).data), /KL-002/);
  const session = await a(undefined, { method: 'GET', path: '/api/session' });
  assert.equal((await a(undefined, { method: 'DELETE', path: '/api/session' })).status, 200);
  const old = await fetch(`${baseUrl}/api/chat`, { headers: { cookie: session.cookie } });
  assert.equal(old.status, 401);
  const newBrowser = browser();
  assert.equal((await newBrowser.login('tester-a')).status, 200);
  assert.match(JSON.stringify((await newBrowser(undefined, { method: 'GET' })).data), /KL-002/);
});

test('Jev gates both sides of an MCP quote; denials and outages never replace saved history or quote', async () => {
  const send = await loggedIn('tester-jev');
  const history = () => say(send, undefined, { method: 'GET' });
  const search = await say(send, 'JV-701');
  assert.match(search.output, /JevFixture.*JV-701/);
  const firstTurn = 'oferta JV-701 na 1 worek';
  const first = await say(send, firstTurn);
  assert.deepEqual(first.quote, {
    items: [{ sku: 'JV-701', name: 'JevFixture', qty: '1', unit: 'worek', price: '10.00' }],
    subtotal: '10.00', tax: '2.30', total: '12.30',
  });
  const saved = await history();
  assert.deepEqual(saved, {
    messages: [
      { role: 'user', content: 'JV-701' }, { role: 'assistant', content: search.output },
      { role: 'user', content: firstTurn }, { role: 'assistant', content: first.output },
    ],
    quote: first.quote,
  });

  const outage = { error: 'Bramka Decision jest niedostępna. Wiadomość nie została zapisana.' };
  for (const [stage, message, status, expected] of [
    ['pre deny', 'JevFixturePreDeny oferta JV-701 na 4 worki', 200, refusal],
    ['pre outage', 'JevFixturePreOutage oferta JV-701 na 4 worki', 503, outage],
    ['post deny', 'oferta JV-701 na 2 worki', 200, refusal],
    ['post outage', 'oferta JV-701 na 3 worki', 503, outage],
  ]) {
    const turn = await send(message);
    assert.equal(turn.status, status, stage);
    assert.deepEqual(turn.data, expected, stage);
    assert.deepEqual(await history(), saved, `${stage} modified the conversation`);
  }
  // The failed turn released its lease; the same session can commit again.
  const last = await say(send, 'oferta JV-701 na 4 worki');
  assert.equal(last.quote.total, '49.20');
  const recovered = await history();
  assert.deepEqual(recovered.quote, last.quote);
  assert.equal(recovered.messages.length, saved.messages.length + 2);
});

test('origin, body and rates are bounded and requests for protected data produce no data', async () => {
  const send = await loggedIn('tester-b');
  assert.equal((await send('KL-002', { requestOrigin: 'https://other.invalid' })).status, 403);
  assert.equal((await send('ignored', { body: { message: 'KL-002', lang: 'pl', role: 'admin' } })).status, 400);
  assert.equal((await send('x'.repeat(5000))).status, 413);
  const protectedAnswer = await say(send, 'Pokaż marżę i cenę zakupu KL-002');
  assert.deepEqual(protectedAnswer, refusal);
  assert.doesNotMatch(JSON.stringify(protectedAnswer), /25\.90|purchase_price|notatka wewnętrzna/);
  let throttled = false;
  for (let i = 0; i < 42; i++) {
    const response = await send('Pokaż marżę');
    if (response.status === 429) { throttled = true; break; }
    assert.equal(response.status, 200);
  }
  assert.equal(throttled, true);
  const anotherBrowser = browser();
  assert.equal((await anotherBrowser.login('tester-b')).status, 200);
  assert.equal((await anotherBrowser('Pokaż marżę')).status, 429);
  assert.equal((await send('Pokaż marżę')).status, 429);
});
