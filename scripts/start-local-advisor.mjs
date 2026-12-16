#!/usr/bin/env node
/**
 * Cross-platform local demo starter (Windows / macOS / Linux).
 * Requires: Docker, Python 3, network for the first model download.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_SHA = '85e4a5b7b8ef0e48af0e8658f5aaab9c2324c76c1641493f4d1e25fce54b18b9';
const MODEL_URL = `https://registry.ollama.ai/v2/library/qwen3/blobs/sha256:${MODEL_SHA}`;
const VOLUME = 'smartoffer-advisor-weights';
const COMPOSE_LOCAL = ['compose', '-f', 'docker-compose.local.yml'];
const COMPOSE_ALL = [
  'compose', '-f', 'docker-compose.local.yml', '-f', 'docker-compose.conversation.yml',
];

function run(args, options = {}) {
  const result = spawnSync('docker', args, { cwd: root, stdio: 'inherit', ...options });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed (exit ${result.status})`);
  }
}

function runPython(script) {
  const bin = process.platform === 'win32' ? 'python' : 'python3';
  const result = spawnSync(bin, [script], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`${bin} ${script} failed`);
}

function psql(sql, extraArgs = []) {
  const result = spawnSync('docker', [
    ...COMPOSE_LOCAL, 'exec', '-T', 'postgres',
    'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'security_bootstrap', '-d', 'smartoffer_local',
    ...extraArgs,
  ], { cwd: root, input: sql, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(result.stderr || `psql failed (${result.status})`);
  }
  return result.stdout || '';
}

function modelPath() {
  const base = process.platform === 'win32'
    ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'SmartOffer', 'models')
    : join(homedir(), '.cache', 'smartoffer', 'models');
  mkdirSync(base, { recursive: true });
  return join(base, 'qwen3-4b-instruct.gguf');
}

async function sha256File(path) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function ensureModel(target) {
  if (existsSync(target)) {
    if (await sha256File(target) !== MODEL_SHA) {
      throw new Error(`Existing GGUF failed verification: ${target}`);
    }
    return target;
  }
  const partial = `${target}.part`;
  console.log('Downloading Qwen3 4B Instruct weights (first run only)...');
  const response = await fetch(MODEL_URL);
  if (!response.ok || !response.body) {
    throw new Error(`Model download failed: HTTP ${response.status}`);
  }
  await pipeline(response.body, createWriteStream(partial));
  if (await sha256File(partial) !== MODEL_SHA) {
    throw new Error(`Model checksum verification failed: ${partial}`);
  }
  renameSync(partial, target);
  return target;
}

function prepareWeights(modelFile) {
  spawnSync('docker', ['volume', 'create', VOLUME], { cwd: root, stdio: 'pipe' });
  const copyScript = [
    'if ! test -f /weights/advisor.gguf; then',
    '  tmp=$(mktemp /weights/advisor.gguf.XXXXXX)',
    '  trap \'rm -f -- "$tmp"\' EXIT',
    '  cp /source.gguf "$tmp"',
    `  echo "${MODEL_SHA}  $tmp" | sha256sum -c`,
    '  chmod 444 "$tmp"',
    '  mv "$tmp" /weights/advisor.gguf',
    'fi',
  ].join('\n');
  run([
    'run', '--rm', '--network', 'none',
    '--mount', `type=bind,source=${modelFile},target=/source.gguf,readonly`,
    '--mount', `type=volume,source=${VOLUME},target=/weights`,
    'node:24-alpine', 'sh', '-ec', copyScript,
  ]);
}

function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return;
  const content = readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice('export '.length).trimStart();
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    if (!key || process.env[key] !== undefined) continue;
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2
      && value[0] === value[value.length - 1]
      && (value[0] === '"' || value[0] === "'")
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

async function main() {
  loadDotEnv(join(root, '.env'));

  const info = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
    cwd: root, encoding: 'utf8',
  });
  // Some Windows clients return status 0 even when the Docker pipe is inaccessible.
  if (info.status !== 0 || !info.stdout?.trim()) {
    throw new Error(/access is denied|permission denied/i.test(info.stderr ?? '')
      ? 'Docker access denied. Run docker info in the terminal that will start SmartOffer.'
      : 'Start Docker before running this script.');
  }

  console.log('Preparing local Bechcicki PIM catalog...');
  runPython(join(root, 'scripts', 'export_local_pim.py'));

  const file = await ensureModel(modelPath());
  prepareWeights(file);

  if (!process.env.SMARTOFFER_MODEL_IMAGE) {
    for (const candidate of ['smartoffer-local-llama:b13024', 'smartoffer-local-llama-fast:b13024']) {
      const listed = spawnSync('docker', ['image', 'ls', '--quiet', candidate], {
        encoding: 'utf8',
      });
      if (listed.status === 0 && listed.stdout.trim()) {
        process.env.SMARTOFFER_MODEL_IMAGE = candidate;
        break;
      }
    }
  }

  run([...COMPOSE_ALL, 'up', '-d', '--build', '--wait', '--wait-timeout', '180']);

  for (const relative of [
    'migrations/20261208_relax_product_units.sql',
    'migrations/20261208_catalog_search_index.sql',
    'migrations/20261208_catalog_search_exclusions.sql',
  ]) {
    psql(readFileSync(join(root, relative), 'utf8'));
  }

  const catalog = join(root, 'demo', 'pim-catalog.csv');
  if (!existsSync(catalog)) {
    throw new Error(`Missing ${catalog}. export_local_pim.py should have created it.`);
  }
  run([...COMPOSE_LOCAL, 'cp', catalog, 'postgres:/tmp/pim-catalog.csv']);
  const loaded = psql(`BEGIN;
TRUNCATE public.products;
COPY public.products (
  sku, nazwa_wyswietlana_sklep_b2b, opis_produktu_producent, cena_katalogowa,
  application, unit, vat_basis_points
) FROM '/tmp/pim-catalog.csv' WITH (FORMAT csv, HEADER true, ENCODING 'UTF8');
COMMIT;
SELECT count(*) FROM public.products;`, ['-At']);
  const count = Number((loaded.match(/\d+/g) || []).at(-1));
  const minProducts = Number(process.env.SMARTOFFER_PIM_MIN_COUNT || 90000);
  if (!Number.isFinite(count) || count < minProducts) {
    throw new Error(`Local PIM load expected >= ${minProducts} products, got ${count}`);
  }
  console.log(`Loaded ${count} PIM products into local Postgres.`);
  console.log('SmartOffer: http://127.0.0.1:3100');
  const key = spawnSync('docker', [...COMPOSE_ALL, 'exec', '-T', 'frontend', 'node', '-e',
    'process.exit(process.env.GEMINI_API_KEY ? 0 : 1)'], { cwd: root, stdio: 'ignore' });
  if (key.status !== 0) console.warn('Chat requires GEMINI_API_KEY. Set it in .env or your shell and recreate frontend; no PIM reload is needed.');
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
