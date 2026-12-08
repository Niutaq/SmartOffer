import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'http://127.0.0.1:3100';
const project = 'smartoffer-local';
const compose = ['compose', '-p', project, '-f', 'docker-compose.local.yml'];

test('conversation survives a frontend restart and deactivating an account revokes access', async () => {
  const command = (...args) => execFileSync('docker', [...compose, ...args], { encoding: 'utf8' });
  const sql = (statement) => execFileSync('docker', [...compose, 'exec', '-T', 'postgres',
    'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'security_bootstrap', '-d', 'smartoffer_local'], {
    encoding: 'utf8', input: statement,
  });
  assert.equal(sql('SELECT current_database();').includes('smartoffer_local'), true);
  assert.equal(sql("SELECT local_only FROM smartoffer_auth.accounts WHERE username = 'tester-a';").includes(' t'), true);
  const login = await fetch(`${origin}/api/session`, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ username: 'tester-a', password: 'SmartOffer-TylkoLokalnie-A!2026' }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const hash = createHash('sha256').update(cookie.split('=')[1]).digest('hex');
  const chat = (method, body) => fetch(`${origin}/api/chat`, {
    method,
    headers: { origin, cookie, 'content-type': 'application/json', connection: 'close' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  await chat('DELETE');
  const searched = await chat('POST', { message: 'KL-002', lang: 'pl' });
  assert.match((await searched.json()).output, /KL-002/);
  command('restart', 'frontend');
  command('up', '-d', '--no-build', '--wait', '--wait-timeout', '90');
  let history;
  for (let attempt = 0; attempt < 12 && !history; attempt++) {
    try {
      history = await chat('GET');
    } catch (error) {
      if (attempt === 11) throw error;
      await delay(500);
    }
  }
  assert.equal(history.status, 200);
  assert.match(JSON.stringify(await history.json()), /KL-002/);

  try {
    sql("UPDATE smartoffer_auth.accounts SET active = false WHERE username = 'tester-a';");
    assert.equal((await chat('GET')).status, 401);
    assert.equal((await chat('POST', { message: 'KL-002', lang: 'pl' })).status, 401);
  } finally {
    sql(`DELETE FROM smartoffer_auth.sessions WHERE token_hash = '${hash}';
      UPDATE smartoffer_auth.accounts SET active = true WHERE username = 'tester-a';`);
  }
  assert.equal((await chat('GET')).status, 401);
});
