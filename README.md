# SmartOffer

An AI agent that automates quoting in the B2B construction sector. It turns a natural conversation into an itemized, print-ready material offer, searching a catalog of ~100,000 PIM products.

<img width="1457" height="771" alt="SmartOffer concept" src="https://github.com/user-attachments/assets/f31a94a7-a3e8-41cf-ab63-6e2d4e798f9f" />

> **Note:** Originally built for the **UGotIT** B2B competition for a Polish client (**AB Bechcicki**), so the UI, business logic and internal docs (e.g. `Instrukcja.md`) are in Polish.

## Features

- **Live quotes:** builds an itemized document with net/gross totals as the conversation goes on.
- **Multimodal:** handles text, voice queries, attached files and investment photos.
- **Large catalog:** searches 97,751 PIM products via PostgREST and vector search.
- **Local LLM:** the demo runs Qwen3 4B Instruct through llama.cpp, with no AI key required.

## Quick start

**Requirements:** Docker Desktop and PowerShell (Windows).

From the repository root:

```powershell
.\scripts\start-local-advisor.ps1
```

Then open **http://127.0.0.1:3100**.

On the first run the script:

- creates the database, roles, two local accounts and a synthetic catalog,
- downloads the Docker images and ~2.5 GB of Qwen3 4B Instruct weights,
- verifies the weights with SHA-256 and copies them to a local Docker volume for fast reads on Windows.

If a download is interrupted, just run the script again. It resumes and re-checks the checksum. No AI key or n8n account is needed.

Model sources: [Qwen3 4B Instruct](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) · [llama.cpp server](https://github.com/ggml-org/llama.cpp/blob/b13024/tools/server/README.md)

### Demo accounts

| Login | Password (local demo only) |
|---|---|
| `tester-a` | `SmartOffer-TylkoLokalnie-A!2026` |
| `tester-b` | `SmartOffer-TylkoLokalnie-B!2026` |

### Try the chat

Start with any project description. To check that the chat uses conversation history, send these three messages in order (the demo is in Polish):

1. `Chcę odnowić mieszkanie i nie wiem, jak to rozplanować.`
   *I want to renovate my flat and don't know how to plan it.*
2. `Zacznę od balkonu. Po zimie kilka starych płytek się rusza.`
   *I'll start with the balcony. After winter, a few old tiles are loose.*
3. `Chcę je przymocować jeszcze raz. Na materiał do 60 zł za opakowanie. Co masz?`
   *I want to fix them again. Material up to 60 PLN per pack. What do you have?*

After the third message the catalog should return a balcony item within the budget.

### How it works

- The model leads the conversation and proposes operations. The **backend** checks the filters, displays the products and calculates the offer.
- A `503` in advisor mode means the conversation service has a problem.
- `SMARTOFFER_CHAT_MODE=catalog` checks the backend and database in CI without downloading the model.

### Chat sessions

- Clear the chat from the menu to start a new conversation.
- After logging in again you can restore your own latest messages for 30 minutes after the last reply.
- State and rate limits live in PostgreSQL, so restarting the frontend does not reset them.

### Tests and shutdown

```powershell
$env:SMARTOFFER_TEST_ADVISOR = '1'
$env:SMARTOFFER_TEST_USER = 'tester-a'
$env:SMARTOFFER_TEST_PASSWORD = Read-Host 'Local tester password'
node --test tests/demo.advisor.integration.test.mjs
Remove-Item Env:SMARTOFFER_TEST_PASSWORD
```

```powershell
docker compose -f docker-compose.local.yml -f docker-compose.conversation.yml stop
```

### Upgrading an older local volume

If you kept a local volume from before login was added, apply the two files below, then start the stack again. These commands do not delete any directory or volume.

```powershell
Get-Content -Raw -Encoding utf8 migrations/20261207_tester_sessions.sql | docker compose -f docker-compose.local.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local
Get-Content -Raw -Encoding utf8 demo/tester-accounts.sql | docker compose -f docker-compose.local.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local
.\scripts\start-local-advisor.ps1
```

The local setup uses its own volume with demo data. The configuration of a future pilot and its security conditions are described in the [security architecture](docs/SMARTOFFER_SECURITY_ARCHITECTURE.md).

## Optional: Jev shadow mode

Jev is a classifier that runs alongside the chat in observation-only mode.

1. Put `TYPESAFE_API_KEY` in your local secret manager or a private `.env` in the repository root.
2. Set `SMARTOFFER_JEV_MODE=shadow` there.
3. Restart with `.\scripts\start-local-advisor.ps1`.

Use **synthetic messages only** in this mode. Results show up in the frontend logs as `[jev-shadow]` entries (labels, agreement, status):

```powershell
docker compose -f docker-compose.local.yml logs frontend
```

Search and offers follow backend rules even when Jev is off. API docs: [Jev quickstart](https://docs.typesafe.ai/introduction/quickstart).

To evaluate the classifier, run this with the key in the process environment:

```powershell
node frontend/scripts/evaluate-jev.mjs
```

It compares Jev labels with the expected answers for 12 synthetic examples (Polish and English) and prints the score and the number of API errors. It deliberately includes synthetic requests for margins or other customers' data, to test the classifier outside the live shop path.

## Architecture (competition version)

> Historical description. The local Compose setup above is the current entry point.

- **Frontend / UI (Next.js):** user interface and controlled server-side API routes. It does not expose a generic PostgREST rewrite.
- **AI orchestrator (n8n):** receives webhooks from the frontend, manages thread memory and talks to the LLMs, through a secure reverse proxy on AWS.
- **Data API (PostgREST):** internal service, never published directly. Product search calls only the fixed `match_products` RPC over configured HTTPS with a server-signed JWT.
- **Database (PostgreSQL + pgvector):** the PIM product structure.
- **Storage (AWS S3):** initial PIM data import (CSV).
- **Docker & Docker Compose:** reproducible environment and easy deployment on EC2.

<details>
<summary><strong>Historical: AWS EC2 deployment</strong></summary>

&nbsp;

> The solution was originally deployed on infrastructure provided by the UGotIT organizers (S3 buckets, n8n instances, network rules). Those resources are no longer active. These steps are kept for reference and as a guide for a similar environment.

### 1. Prerequisites

- AWS EC2 instance running Linux (e.g. Ubuntu or Amazon Linux)
- `docker` and `docker-compose` installed
- Security group: port `80` open to external traffic. Ports `5432` and `3000` are used only inside the internal Docker network.

### 2. Configure

```bash
git clone <repository-url> smartoffer
cd smartoffer
cp .env.example .env
```

Required `.env` variables:

```env
# Database bootstrap and migration credentials (the backend does not use bootstrap credentials)
DB_BOOTSTRAP_USER=smartoffer_bootstrap
DB_BOOTSTRAP_PASSWORD=generate-a-separate-bootstrap-secret
DB_USER=smartoffer_migrator_login
DB_PASS=generate-a-separate-migrator-secret
POSTGREST_AUTHENTICATOR_PASSWORD=generate-a-url-safe-authenticator-secret
DB_NAME=bechcicki_pim
DB_PORT=5432
DB_HOST=127.0.0.1

# AI gateway
AI_GATEWAY_KEY=your_ai_gateway_key

# AWS S3 (initial data import)
AWS_ACCESS_KEY_ID=your_aws_access_key
AWS_SECRET_ACCESS_KEY=your_aws_secret_key
S3_BUCKET=your-data-bucket-name
CSV_FILE_KEY=data.csv

# Chat webhook
N8N_WEBHOOK_URL=https://n8n.ugotit.pl/webhook/zapytanie-b2b

# Server-only search configuration (use generated secrets, never commit real values)
POSTGREST_SERVICE_URL=https://postgrest.internal.example
PGRST_JWT_SECRET=generate-a-random-secret-of-at-least-32-characters
SMARTOFFER_SEARCH_TOKEN=generate-a-separate-random-token-of-at-least-32-characters
SMARTOFFER_EMBEDDING_DIMENSIONS=verify-before-use
```

### 3. Prepare the database

1. Apply `setup.sql` and verify that `public.products.embedding` is `vector(1536)`.
2. Review and apply `migrations/20261124_p1_postgresql_roles.sql` as a trusted bootstrap administrator.
3. Set the authenticator and migrator login passwords outside the migration. Use a URL-safe authenticator password in the PostgREST URI.

> **Warning:** do not run this migration on an unreviewed database. It resets `products` ACLs and refuses to replace unrecognized existing RLS policies.

Also keep in mind:

- The PostgREST URL must resolve to a private HTTPS endpoint trusted by the frontend container.
- This Compose file does not configure TLS termination or external n8n credentials.
- The importer currently publishes only the fixed name, category and description fields. It fails closed because its legacy write schema and embedding dimension do not match `setup.sql`. **Do not run a PIM import** until that mapping is reviewed.

### 4. Security test stack (optional)

An isolated synthetic stack lives in `docker-compose.security-test.yml`, with tests in `tests/security/`. Its database volume is project-prefixed and separate from the main one.

```bash
docker compose -p smartoffer-p1-security -f docker-compose.security-test.yml up -d
node --test tests/security/postgrest.integration.test.mjs
```

### 5. Build and run

```bash
docker-compose up -d --build
```

</details>
