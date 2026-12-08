# SmartOffer

An AI sales assistant for B2B construction materials (**AB Bechcicki**). It turns a natural conversation into a working material quote: real SKUs, catalogue net/gross prices, live preview, CSV/print.

Built for the **UGotIT** competition. The local Compose stack below is the supported entry point. Production HTTPS belongs at the AWS edge — locally the app is `http://127.0.0.1:3100`.

<img width="1457" height="771" alt="SmartOffer concept" src="https://github.com/user-attachments/assets/f31a94a7-a3e8-41cf-ab63-6e2d4e798f9f" />

## What works today (local demo)

| Layer | Stack | Role |
|---|---|---|
| UI | Next.js | Chat + quote preview, tester sessions |
| BFF | Route Handlers | Authentication, rate limits, Jev decisions, MCP client, VAT/totals |
| Catalog tools | Private MCP server (Streamable HTTP) | Typed searches and SKU lookup; holds the short-lived search JWT signing credential |
| Catalog | PostgreSQL + PostgREST | ~97,750 Bechcicki PIM rows via `search_catalog` |
| Conversation plan | **Qwen3 4B Instruct** + **llama.cpp** | JSON actions only (`search` / `quote` / `reply`…) — **no DB credentials** |
| Chat gateway | **Jev** (TypeSafe) | Checks incoming messages before chat/tools and the proposed public answer before returning or saving it |

**Rule:** the model does not invent SKUs or prices. The backend searches the catalog and computes the offer. Matching rules are general (e.g. room/wall paint excludes concrete-floor hits), not one-off chat patches.

## Quick start

**Needs:** Docker, Python 3, Node 20+, and a TypeSafe API key for chat. Set `TYPESAFE_API_KEY` in your shell or a gitignored `.env` next to `docker-compose.local.yml`. After changing it on an existing stack, run `docker compose -f docker-compose.local.yml -f docker-compose.conversation.yml up -d frontend`.

```bash
npm run start:local
# or: node scripts/start-local-advisor.mjs
# Windows: .\scripts\start-local-advisor.ps1
# macOS/Linux: ./scripts/start-local-advisor.sh
```

Open **http://127.0.0.1:3100**.

First run:

1. Exports a slim PIM CSV (`baza - konkurs.xlsx` → gitignored `demo/pim-catalog.csv`).
2. Starts Postgres, PostgREST, the private `catalog-mcp` service, the frontend and llama.cpp.
3. Downloads ~2.5 GB Qwen3 4B weights (SHA-256) into a local Docker volume.
4. Loads the catalog into Postgres.

Default PIM source (override with `SMARTOFFER_PIM_SOURCE`):

`…/UGotIT_konkurs/…/Dane_Testowe/baza - konkurs.xlsx`

Stop:

```bash
npm run stop:local
```

### Demo accounts

| Login | Password (local only) |
|---|---|
| `tester-a` | `SmartOffer-TylkoLokalnie-A!2026` |
| `tester-b` | `SmartOffer-TylkoLokalnie-B!2026` |

## Security (current direction)

Details: [`docs/SMARTOFFER_SECURITY_ARCHITECTURE.md`](docs/SMARTOFFER_SECURITY_ARCHITECTURE.md) · audit notes: [`docs/SMARTOFFER_SECURITY_AUDIT.md`](docs/SMARTOFFER_SECURITY_AUDIT.md).

1. No public `/api/db/*` and no exposed PostgREST — private Docker network only.
2. For catalog data the BFF calls MCP, not PostgREST. `search_catalog` filters products and `get_product` reads one SKU. The legacy authenticated semantic search endpoint also uses MCP (`match_products`, requires its embedding provider). Only MCP can sign a catalog JWT. The separate session-store role is unchanged.
3. Split Postgres roles; search executor cannot write.
4. Catalogue field allowlist (no margins / purchase prices / management notes in responses).
5. HttpOnly sessions + rate limits; local model without DB credentials.
6. Totals and VAT are computed by the backend, not the LLM.

Local `http://` is intentional. Terminate TLS on AWS (ALB / CloudFront), not inside the demo container.

## Models and techniques

- **Qwen3 4B Instruct** ([HF](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507)) + [llama.cpp server](https://github.com/ggml-org/llama.cpp) — conversation planning with structured JSON.
- **Full-text search** (`tsvector` / GIN) on normalized PIM names/descriptions, with optional `exclude_terms` (e.g. `beton` when painting a room).
- **Jev** — mandatory for both `advisor` and `catalog` chat. After authentication and local checks, the BFF sends the current message (not the conversation history) to TypeSafe. If permitted, the BFF processes the turn, then checks the public answer, including any quote, before releasing it. A denial returns a refusal and leaves the conversation unchanged. A missing key, timeout or invalid vendor response returns HTTP 503; there is no fallback around the gate. Existing history and login do not require a Jev call. `SMARTOFFER_JEV_MODEL` selects the model (`jev-latest` by default). The standalone shadow evaluation script does not change live policy.
- **MCP** — `http://catalog-mcp:3002/mcp` is for service-to-service traffic only, with strict tool schemas and a bearer credential. Neither MCP nor PostgREST publishes a port. Non-demo deployments must supply their own `SMARTOFFER_MCP_TOKEN` (at least 32 characters). The model receives neither this token nor database credentials.

## Competition legacy (archive)

Not the start path. Kept for UGotIT / audit context:

| Artifact | Notes |
|---|---|
| `wegotit_workflow.json`, `Narzędzie_Szukaj_W_Bazie.json` | Historical n8n + AI Gateway |
| `Instrukcja.md`, `zalecenia.md` | Contest docs and post-audit recommendations |
| Root `docker-compose.yml` + embeddings / `match_products` | Older vector / AWS-oriented variant |

This demo is **local Compose + conversation model**. Do not treat multimodal/voice/n8n as live unless it is implemented again on purpose.

<details>
<summary>Historical AWS / n8n deploy (contest)</summary>

The contest path used organizer n8n, AI Gateway and S3. Those resources are inactive. Older docs are reference only — use `npm run start:local` for the current stack.

</details>

## Tests

```bash
npm run test:advisor
# CI / security fixtures: tests/security/, SMARTOFFER_CHAT_MODE=catalog
```
