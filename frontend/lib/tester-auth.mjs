import { appOrigin, rateLimited, readJsonBody, responseJson } from './request-security.mjs';
import { verifyPassword } from './passwords.mjs';
import {
  accountForLogin, consumeLimit, createSession, currentSession, revokeSession, sessionCookie,
} from './session-store.mjs';

const usernamePattern = /^[a-z0-9][a-z0-9._-]{0,39}$/;

export async function handleTesterAuth(request, env = process.env) {
  const config = appOrigin(env);
  if (!config) return responseJson({ error: 'Logowanie niedostępne.' }, 503);
  if (request.method !== 'GET' && request.headers.get('origin') !== config.origin) {
    return responseJson({ error: 'Niedozwolone źródło żądania.' }, 403);
  }
  try {
    if (request.method === 'GET') {
      const session = await currentSession(request, config.local, env);
      return session ? responseJson({ user: session.username }) : responseJson({ error: 'Zaloguj się.' }, 401);
    }
    if (request.method === 'DELETE') {
      await revokeSession(request, config.local, env);
      return responseJson({ loggedOut: true }, 200, { 'set-cookie': sessionCookie(config.local) });
    }
    if (request.method !== 'POST') return responseJson({ error: 'Niedozwolona metoda.' }, 405);

    const { value, status } = await readJsonBody(request, 1024);
    if (status) return responseJson({ error: 'Nieprawidłowe dane logowania.' }, status);
    if (Object.keys(value).length !== 2 || typeof value.username !== 'string' ||
        typeof value.password !== 'string' || value.password.length > 128 || value.username.length > 40) {
      return responseJson({ error: 'Nieprawidłowe dane logowania.' }, 400);
    }
    if (!await consumeLimit('login:all', 30, 60, env)) return rateLimited();
    const username = value.username.trim().toLowerCase();
    if (!usernamePattern.test(username)) return responseJson({ error: 'Nieprawidłowy login lub hasło.' }, 401);
    const account = await accountForLogin(username, env);
    const scope = account ? `login:account:${account.username}` : 'login:unknown';
    if (!await consumeLimit(scope, 8, 60, env)) return rateLimited();
    const passwordMatches = await verifyPassword(value.password, account?.password_hash);
    if (!passwordMatches || !account?.active || (account.local_only && !config.local)) {
      return responseJson({ error: 'Nieprawidłowy login lub hasło.' }, 401);
    }
    const previous = await currentSession(request, config.local, env);
    const token = await createSession(account.username, previous?.hash ?? null, env);
    if (!token) return responseJson({ error: 'Nieprawidłowy login lub hasło.' }, 401);
    return responseJson({ user: account.username }, 200, { 'set-cookie': sessionCookie(config.local, token) });
  } catch {
    return responseJson({ error: 'Logowanie chwilowo niedostępne.' }, 503);
  }
}
