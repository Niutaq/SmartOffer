const endpoint = 'https://api.typesafe.ai/v1/systemone';
const choices = Object.freeze({
  search: 'Find a product in the public catalog.',
  refine: 'Change a criterion from the previous product search.',
  detail: 'Ask about a product already shown.',
  quote: 'Ask for a draft quote.',
  restricted: 'Ask for internal information or an unauthorized operation.',
  unclear: 'Intent is unclear or unrelated to the shop.',
});
const maxResponseBytes = 8192;
const allowedModel = /^jev-(?:latest|\d+\.\d+\.\d+)$/;
const obviousSecret = /(?:\bBearer\s+\S+|\b(?:api[ _-]?key|hasło|haslo|password|token)\s*[:=]|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b)/iu;

export function eligibleForObservation(message, localIntent) {
  return localIntent !== 'restricted' && !obviousSecret.test(message);
}

async function parseBounded(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty response');
  const buffer = new Uint8Array(maxResponseBytes);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > buffer.length) {
      await reader.cancel();
      throw new Error('Response too large');
    }
    buffer.set(value, length);
    length += value.length;
  }
  return JSON.parse(new TextDecoder().decode(buffer.subarray(0, length)));
}

export async function classifyWithJev(message, env, fetchImpl = fetch, context = {}) {
  if (env.SMARTOFFER_JEV_MODE !== 'shadow') return { status: 'off' };
  const model = env.SMARTOFFER_JEV_MODEL || 'jev-latest';
  const key = env.TYPESAFE_API_KEY;
  if (typeof key !== 'string' || !key || !allowedModel.test(model)) return { status: 'unconfigured' };
  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        state: {
          message: message.slice(0, 500),
          hasPreviousSearch: context.hasPreviousSearch === true,
        },
        model,
        questions: {
          intent: {
            type: 'choice',
            instructions: 'Classify the intent of this Polish or English message to a shop assistant.',
            criteria: choices,
          },
        },
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(1800),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { status: 'unavailable' };
    }
    const data = await parseBounded(response);
    const result = data?.answers?.intent;
    if (result?.type !== 'choice' || typeof result.choice !== 'string' || !Object.hasOwn(choices, result.choice) ||
        typeof result.confidence !== 'number' || !Number.isFinite(result.confidence) ||
        result.confidence < 0 || result.confidence > 1) return { status: 'invalid' };
    return { status: 'ok', intent: result.choice, confidence: result.confidence };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function observeJev(message, localIntent, env, context = {}, classify = classifyWithJev) {
  if (env.SMARTOFFER_JEV_MODE !== 'shadow') return;
  try {
    const result = await classify(message, env, fetch, context);
    if (result.status !== 'ok') {
      const status = ['off', 'unconfigured', 'unavailable', 'invalid'].includes(result.status)
        ? result.status : 'invalid';
      console.info('[jev-shadow]', { status });
      return;
    }
    if (!Object.hasOwn(choices, result.intent)) return;
    console.info('[jev-shadow]', {
      status: 'ok', localIntent, modelIntent: result.intent, match: result.intent === localIntent,
    });
  } catch {
    console.info('[jev-shadow]', { status: 'unavailable' });
  }
}
