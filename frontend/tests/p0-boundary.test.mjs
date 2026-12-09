import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const migratedUrl = 'https://SET-SMARTOFFER-HTTPS-HOST/api/search/products';

test('the local frontend keeps its private model network when restarted with the base Compose file', async () => {
  const compose = await readFile(resolve(repo, 'docker-compose.local.yml'), 'utf8');
  const frontend = compose.match(/^ {2}frontend:\s*\r?\n([\s\S]*?)(?=^networks:)/mu)?.[1];
  assert.ok(frontend);
  assert.match(frontend, /^ {4}networks: \[[^\r\n\]]*\bconversation\b/mu);
  assert.match(compose, /^ {2}conversation:\r?\n {4}internal: true$/mu);
});

async function readJson(relativePath) {
  return JSON.parse(await readFile(resolve(repo, relativePath), 'utf8'));
}

test('n8n workflow search requests use the authenticated BFF and no table/RPC URLs', async () => {
  const workflows = [
    ['wegotit_workflow.json', await readJson('wegotit_workflow.json')],
    ['Narzędzie_Szukaj_W_Bazie.json', await readJson('Narzędzie_Szukaj_W_Bazie.json')],
  ];
  for (const [name, workflow] of workflows) {
    const serialized = JSON.stringify(workflow);
    assert.equal(serialized.includes('/api/db/'), false, `${name} contains a generic database proxy`);
    assert.equal(serialized.includes('wegotit.team.ugotit.pl/products'), false, `${name} calls /products directly`);
    assert.equal(serialized.includes('/rpc/match_products'), false, `${name} calls PostgREST directly`);
    assert.equal(serialized.includes('eyJ'), false, `${name} contains a JWT-like credential`);
    for (const node of workflow.nodes) {
      const headers = node.parameters?.headerParameters?.parameters ?? [];
      assert.equal(
        headers.some((header) => header.name?.toLowerCase() === 'api-key'),
        false,
        `${name} contains a hard-coded AI Gateway API-key header`,
      );
    }
    const searchNodes = workflow.nodes.filter((node) =>
      node.parameters?.url === migratedUrl,
    );
    assert.ok(searchNodes.length > 0, `${name} has no migrated product search node`);
    for (const node of searchNodes) {
      assert.equal(node.parameters.method, 'POST');
      assert.equal(node.parameters.authentication, 'genericCredentialType');
      assert.equal(node.parameters.genericAuthType, 'httpHeaderAuth');
      assert.equal(Boolean(node.credentials?.httpHeaderAuth?.id), false);
    }
  }
});

test('Compose does not publish PostgREST and Next does not expose a generic DB rewrite', async () => {
  const compose = await readFile(resolve(repo, 'docker-compose.yml'), 'utf8');
  const apiSection = compose.match(/^ {2}api:\s*\r?\n([\s\S]*?)(?=^ {2}frontend:)/mu)?.[1];
  assert.ok(apiSection);
  assert.equal(/^ {4}ports:/mu.test(apiSection), false);
  assert.match(apiSection, /PGRST_JWT_SECRET:/u);

  const nextConfig = await readFile(resolve(repo, 'frontend/next.config.mjs'), 'utf8');
  assert.equal(nextConfig.includes('/api/db'), false);
  assert.equal(nextConfig.includes('rewrites'), false);
});

test('PostgREST runtime uses only the authenticator role and the private API schema', async () => {
  const compose = await readFile(resolve(repo, 'docker-compose.yml'), 'utf8');
  const apiSection = compose.match(/^ {2}api:\s*\r?\n([\s\S]*?)(?=^ {2}frontend:)/mu)?.[1];
  assert.ok(apiSection);
  assert.match(apiSection, /PGRST_DB_URI:\s*postgres:\/\/smartoffer_authenticator:/u);
  assert.match(apiSection, /PGRST_DB_SCHEMAS:\s*smartoffer_api\s*$/mu);
  assert.match(apiSection, /PGRST_DB_ANON_ROLE:\s*smartoffer_anon\s*$/mu);
  assert.match(apiSection, /PGRST_DB_PRE_REQUEST:\s*smartoffer_private\.check_search_jwt/u);
  assert.match(apiSection, /PGRST_DB_MAX_ROWS:\s*["']?10["']?/u);
  assert.equal(apiSection.includes('POSTGREST_JWT_ROLE'), false);
  assert.equal(apiSection.includes('PGRST_DB_SCHEMAS: public'), false);
});
