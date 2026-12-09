# SmartOffer

An AI sales assistant for B2B construction materials (**AB Bechcicki**). It turns a natural conversation into a working material quote: real SKUs, catalogue net/gross prices, live preview, CSV/print.
Built for the **UGotIT** competition. The local Compose stack below is the supported entry point. Production HTTPS belongs at the AWS edge - locally the app is `http://127.0.0.1:3100`.

<img width="2538" height="1365" alt="SmartOffer_dashboard" src="https://github.com/user-attachments/assets/e091a46d-8786-497a-a599-0dd6d72da99a" />
<img width="1597" height="1229" alt="SmartOffer_printer_view" src="https://github.com/user-attachments/assets/13be7583-edec-44f6-8ab6-8dfd8906082c" />

# What works today (local demo)

| Layer | Stack | Role |
|---|---|---|
| UI | Next.js | Chat + quote preview, tester sessions |
| BFF | Route Handlers | Authentication, rate limits, Decision gate, MCP client, VAT/totals |
| Catalog tools | Private MCP server (Streamable HTTP) | Typed searches and SKU lookup; holds the short-lived search JWT signing credential |
| Catalog | PostgreSQL + PostgREST | ~97,750 Bechcicki PIM rows via `search_catalog` |
| Conversation plan | **Qwen3 4B Instruct** + **llama.cpp** | JSON actions only (`search` / `quote` / `reply`…), **no DB credentials** |
| Chat gateway | **Gemini Decision 1** | Checks incoming messages before chat/tools and the proposed public answer before returning or saving it |

**Rule:** the model does not invent SKUs or prices. The backend searches the catalog and computes the offer. Matching rules are general (e.g. room/wall paint excludes concrete-floor hits), not one-off chat patches.

## Quick start

**Needs:** Docker, Python 3, Node 20+, and a Gemini API key for chat. Set `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/) in your shell or a gitignored `.env` next to `docker-compose.local.yml`. After changing it on an existing stack, run `docker compose -f docker-compose.local.yml -f docker-compose.conversation.yml up -d frontend`.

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

1. No public `/api/db/*` and no exposed PostgREST: private Docker network only.
2. For catalog data the BFF calls MCP, not PostgREST. `search_catalog` filters products and `get_product` reads one SKU. The legacy authenticated semantic search endpoint also uses MCP (`match_products`, requires its embedding provider). Only MCP can sign a catalog JWT. The separate session-store role is unchanged.
3. Split Postgres roles; search executor cannot write.
4. Catalogue field allowlist (no margins / purchase prices / management notes in responses).
5. HttpOnly sessions + rate limits; local model without DB credentials.
6. Totals and VAT are computed by the backend, not the LLM.

Local `http://` is intentional. Terminate TLS on AWS (ALB / CloudFront), not inside the demo container.

## Models and techniques

- **Qwen3 4B Instruct** ([HF](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507)) + [llama.cpp server](https://github.com/ggml-org/llama.cpp): conversation planning with structured JSON.
- **Full-text search** (`tsvector` / GIN) on normalized PIM names/descriptions, with optional `exclude_terms` (e.g. `beton` when painting a room).
- **Gemini Decision 1**: mandatory chat gateway (pre + post). See the fold-out below.
- **MCP**: private catalog tools for the BFF only. See the fold-out below.

<details>
<summary>How a chat turn works (Decision + MCP)</summary>

```text
Browser  →  Next BFF (/api/chat)
              │
              ├─ 1. Session + rate limits
              ├─ 2. Gemini Decision 1 (pre): Noul checks on the current message
              │       protected_data · boundary_bypass · shop_conduct
              ├─ 3. Planner (Qwen): JSON action: reply | search | refine | details | quote
              ├─ 4. If search/quote → private MCP (catalog-mcp)
              │       search_catalog / get_product / match_products
              │       MCP signs a short-lived PostgREST JWT; model never sees DB creds
              ├─ 5. BFF builds the public answer (rows, VAT, totals)
              └─ 6. Gemini Decision 1 (post): same Noul family on the outgoing payload
                    allow → save + return · deny/outage → refuse / HTTP 503, no write
```

**Gemini Decision 1** (`GEMINI_API_KEY`, model `gemini-decision-1`): Decisions API only, not dialogue generation. It receives the current message (pre) or the proposed public answer including any quote (post), never the full history as a substitute for policy. Denial leaves the conversation unchanged. Missing key, timeout or invalid vendor response → HTTP 503; there is no bypass. Login and history reads do not call Decision. Optional shadow scripts never change live policy.

**MCP** (`http://catalog-mcp:3002/mcp` on the Docker network): Streamable HTTP, bearer `SMARTOFFER_MCP_TOKEN` (≥32 chars outside the demo). Typed tools only; no published host port for MCP or PostgREST. The BFF is the only client. The conversation model never receives the MCP token or database credentials.

More detail: [`docs/SMARTOFFER_SECURITY_ARCHITECTURE.md`](docs/SMARTOFFER_SECURITY_ARCHITECTURE.md).

</details>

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

The contest path used organizer n8n, AI Gateway and S3. Those resources are inactive. Older docs are reference only; use `npm run start:local` for the current stack.

</details>

## Tests

```bash
npm run test:advisor
# CI / security fixtures: tests/security/, SMARTOFFER_CHAT_MODE=catalog
```
