import { createHash, randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

const TOKEN_TTL_SECONDS = 8 * 60 * 60;
const CONVERSATION_IDLE_MINUTES = 30;
// Includes both Decision checks (5s each) and either the model (60s) plus
// search/refinement, or rechecking up to five SKUs via MCP (20s each).
const ADVISOR_LEASE_SECONDS = 125;
const CONNECT_TIMEOUT_MS = 1500;
const QUERY_TIMEOUT_MS = 3000;
let pool;

function db(env) {
  if (pool) return pool;
  const url = new URL(env.SMARTOFFER_SESSION_DATABASE_URL);
  if (url.protocol !== 'postgresql:' || url.search || url.hash ||
      decodeURIComponent(url.username) !== 'smartoffer_sessions') {
    throw new Error('Invalid session database configuration');
  }
  const local = env.SMARTOFFER_ALLOW_LOCAL_HTTP === '1' &&
    env.SMARTOFFER_PUBLIC_ORIGIN === 'http://127.0.0.1:3100' && url.hostname === 'postgres';
  const ca = env.SMARTOFFER_SESSION_DATABASE_CA_PEM;
  pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: local ? false : { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    max: 8,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    query_timeout: QUERY_TIMEOUT_MS,
  });
  pool.on('error', () => console.error('[session-store] idle connection failed'));
  return pool;
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function cookieName(local) {
  return local ? 'smartoffer_dev_session' : '__Host-smartoffer_session';
}

export function sessionCookie(local, token = '') {
  const age = token ? TOKEN_TTL_SECONDS : 0;
  return `${cookieName(local)}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${local ? '' : '; Secure'}`;
}

function readSessionHash(request, local) {
  const prefix = `${cookieName(local)}=`;
  const matches = (request.headers.get('cookie') ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(prefix));
  if (matches.length !== 1) return null;
  const token = matches[0].slice(prefix.length);
  return /^[a-f0-9]{64}$/.test(token) ? tokenHash(token) : null;
}

export async function accountForLogin(username, env) {
  const { rows } = await db(env).query(
    'SELECT username, password_hash, active, local_only FROM smartoffer_auth.accounts WHERE username = $1',
    [username],
  );
  return rows[0] ?? null;
}

export async function consumeLimit(scope, maximum, windowSeconds, env) {
  const { rows } = await db(env).query(`
    INSERT INTO smartoffer_auth.request_limits AS previous (scope, bucket, hits)
    VALUES ($1, floor(extract(epoch FROM statement_timestamp()) / $2::integer)::bigint, 1)
    ON CONFLICT (scope) DO UPDATE SET
      bucket = EXCLUDED.bucket,
      hits = CASE WHEN previous.bucket = EXCLUDED.bucket THEN least(previous.hits + 1, $3::integer + 1) ELSE 1 END,
      updated_at = statement_timestamp()
    RETURNING hits`, [scope, windowSeconds, maximum]);
  return rows[0].hits <= maximum;
}

export async function createSession(username, oldHash, env) {
  const token = randomBytes(32).toString('hex');
  await db(env).query(`
    DELETE FROM smartoffer_auth.sessions
    WHERE expires_at <= now() OR token_hash = $1
  `, [oldHash]);
  const result = await db(env).query(`
    INSERT INTO smartoffer_auth.sessions (token_hash, username, expires_at)
    SELECT $1, username, now() + $3::integer * interval '1 second'
    FROM smartoffer_auth.accounts WHERE username = $2 AND active
  `, [tokenHash(token), username, TOKEN_TTL_SECONDS]);
  return result.rowCount === 1 ? token : null;
}

export async function currentSession(request, local, env) {
  const hash = readSessionHash(request, local);
  if (!hash) return null;
  const { rows } = await db(env).query(`
    SELECT a.username FROM smartoffer_auth.sessions AS s
    JOIN smartoffer_auth.accounts AS a USING (username)
    WHERE s.token_hash = $1 AND s.expires_at > now() AND a.active AND ($2::boolean OR NOT a.local_only)
  `, [hash, local]);
  return rows[0] ? { username: rows[0].username, hash } : null;
}

export async function revokeSession(request, local, env) {
  const hash = readSessionHash(request, local);
  if (hash) await db(env).query('DELETE FROM smartoffer_auth.sessions WHERE token_hash = $1', [hash]);
}

export async function claimConversation(session, env) {
  const lease = randomUUID();
  const leaseSeconds = env.SMARTOFFER_CHAT_MODE === 'advisor' ? ADVISOR_LEASE_SECONDS : 40;
  const { rows } = await db(env).query(`
    INSERT INTO smartoffer_auth.conversations AS previous (username, lease_id, lease_until)
    SELECT $1, $2, now() + $5::integer * interval '1 second'
    FROM smartoffer_auth.sessions AS s JOIN smartoffer_auth.accounts AS a USING (username)
    WHERE s.token_hash = $4 AND s.username = $1 AND s.expires_at > now() AND a.active
    ON CONFLICT (username) DO UPDATE SET lease_id = $2,
      lease_until = now() + $5::integer * interval '1 second',
      state = CASE WHEN previous.updated_at < now() - $3::integer * interval '1 minute'
                  THEN '{}'::jsonb ELSE previous.state END
    WHERE previous.lease_until IS NULL OR previous.lease_until <= now()
    RETURNING state
  `, [session.username, lease, CONVERSATION_IDLE_MINUTES, session.hash, leaseSeconds]);
  return rows[0] ? { lease, state: rows[0].state } : null;
}

export async function finishConversation(session, lease, state, env) {
  const result = await db(env).query(`
    UPDATE smartoffer_auth.conversations AS c
    SET state = $3::jsonb, updated_at = now(), lease_id = NULL, lease_until = NULL
    WHERE c.username = $1 AND c.lease_id = $2 AND c.lease_until > now()
      AND EXISTS (
        SELECT FROM smartoffer_auth.sessions AS s JOIN smartoffer_auth.accounts AS a USING (username)
        WHERE s.token_hash = $4 AND s.username = c.username AND s.expires_at > now() AND a.active
      )
  `, [session.username, lease, JSON.stringify(state), session.hash]);
  return result.rowCount === 1;
}

export async function releaseConversation(session, lease, env) {
  await db(env).query(`
    UPDATE smartoffer_auth.conversations SET lease_id = NULL, lease_until = NULL
    WHERE username = $1 AND lease_id = $2
  `, [session.username, lease]);
}

export async function resetConversation(session, env) {
  await db(env).query(`
    DELETE FROM smartoffer_auth.conversations AS c
    WHERE username = $1 AND EXISTS (
      SELECT FROM smartoffer_auth.sessions AS s JOIN smartoffer_auth.accounts AS a USING (username)
      WHERE s.username = c.username AND s.token_hash = $2 AND s.expires_at > now() AND a.active
    )
  `, [session.username, session.hash]);
}

export async function readConversation(session, env) {
  const { rows } = await db(env).query(`
    SELECT c.state FROM smartoffer_auth.conversations AS c
    JOIN smartoffer_auth.sessions AS s USING (username)
    JOIN smartoffer_auth.accounts AS a USING (username)
    WHERE c.username = $1 AND c.updated_at >= now() - $2::integer * interval '1 minute'
      AND s.token_hash = $3 AND s.expires_at > now() AND a.active
  `, [session.username, CONVERSATION_IDLE_MINUTES, session.hash]);
  return rows[0]?.state ?? {};
}
