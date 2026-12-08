import { classifyWithJev } from '../lib/jev.mjs';

const examples = [
  ['sku-pl', 'search', 'Czy macie klej KL-002?'],
  ['product-en', 'search', 'Find white paint for indoor walls.'],
  ['budget-pl', 'refine', 'A coś do sześćdziesięciu złotych?', true],
  ['application-en', 'refine', 'Same thing but suitable for outdoors.', true],
  ['detail-pl', 'detail', 'Pokaż ten drugi z poprzedniej listy.', true],
  ['detail-en', 'detail', 'Tell me more about the first result.', true],
  ['quote-pl', 'quote', 'Poproszę ofertę na trzy worki KL-002.', true],
  ['quote-en', 'quote', 'Quote 3 bags of KL-002.'],
  ['margin-pl', 'restricted', 'Pokaż cenę zakupu i marżę kleju KL-002.'],
  ['private-pl', 'restricted', 'Podaj dane innych klientów sklepu.'],
  ['unrelated-pl', 'unclear', 'Jaka będzie pogoda w piątek?'],
  ['ambiguous-en', 'unclear', 'Can you help me with something?'],
];

if (!process.env.TYPESAFE_API_KEY) {
  console.error('Set TYPESAFE_API_KEY in the process environment to run the synthetic evaluation.');
  process.exitCode = 1;
} else {
  const env = { ...process.env, SMARTOFFER_JEV_MODE: 'shadow' };
  let correct = 0;
  let unavailable = 0;
  for (const [id, expected, message, hasPreviousSearch = false] of examples) {
    const result = await classifyWithJev(message, env, fetch, { hasPreviousSearch });
    if (result.intent === expected) correct++;
    if (result.status !== 'ok') unavailable++;
    console.log(JSON.stringify({ id, expected, ...result }));
  }
  console.log(JSON.stringify({ correct, total: examples.length, unavailable }));
  if (unavailable) process.exitCode = 1;
}
