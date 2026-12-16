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
| Chat gateway | **Gemini Decision 2** | Checks incoming messages before chat/tools and the proposed public answer before returning or saving it |

**Rule:** the model does not invent SKUs or prices. The backend searches the catalog and computes the offer. Matching rules are general (e.g. room/wall paint excludes concrete-floor hits), not one-off chat patches.

## Quick start

**Needs:** Docker, Python 3, Node 20+, and a Gemini API key for chat. Set `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/) in your shell or a gitignored `.env` next to `docker-compose.local.yml`.

```bash
npm run start:local
# or: node scripts/start-local-advisor.mjs
# Windows: .\scripts\start-local-advisor.ps1
# macOS/Linux (executable permission is tracked in git): ./scripts/start-local-advisor.sh
```

**Upgrading an existing local stack to Decision 2:** Remove any old `SMARTOFFER_DECISION_MODEL` override from the shell and `.env` or set it to `gemini-decision-2`. Other model IDs fail closed. Rebuild only the frontend while the other services are running. This keeps the catalog intact.

```bash
docker compose -f docker-compose.local.yml -f docker-compose.conversation.yml up -d --build --no-deps frontend
```

Open **http://127.0.0.1:3100**.

First run:

1. Exports a slim PIM CSV (`baza - konkurs.xlsx` → gitignored `demo/pim-catalog.csv`).
2. Downloads ~2.5 GB of Qwen3 4B weights on first use, verifies their SHA-256 digest and prepares a local Docker volume.
3. Starts Postgres, PostgREST, the private `catalog-mcp` service, the frontend and llama.cpp.
4. Replaces the product catalog in the local demo database with the exported PIM rows.

On macOS, Linux, and Windows, `scripts/export_local_pim.py` uses the Python 3 standard library automatically when `openpyxl` is not installed, and searches for `baza - konkurs.xlsx` (or `dane.xlsx`) in the repository root, `demo/`, `~/Downloads` (directly or inside extracted `Zadanie_Konkursowe_AB_Bechcicki/Dane_Testowe/baza - konkurs.xlsx`), and `~/Desktop`, or reuses an existing `demo/pim-catalog.csv`. You can also set `SMARTOFFER_PIM_SOURCE` in `.env` or your shell to any `.xlsx` or `.csv` catalog path.

Stop:

```bash
npm run stop:local
```

### Verify a local deployment

Run `npm run test:gemini` to check the Decisions API separately with the local `.env` file. An `ENOTFOUND` error means DNS lookup failed before the provider could check the API key.

After startup, run `npm run test:local` from the project root. This live test uses the local `tester-b` account, sends synthetic questions through the actual chat API and incurs Gemini usage. It stops if the account has an active conversation. It leaves the test conversation and draft quote visible and signs out. Use an idle account for the test and avoid chatting with it concurrently.

The scenario covers an open question, renovation advice, colour selection, a budget filter, a numbered product choice, a two-unit quote and two refusals. It checks that refused messages leave the previous quote and history unchanged. It never submits an order.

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
- **Gemini Decision 2**: mandatory chat gateway (pre + post). See the fold-out below.
- **MCP**: private catalog tools for the BFF only. See the fold-out below.

<details>
<summary>How a chat turn works (Decision + MCP)</summary>

```text
Browser  →  Next BFF (/api/chat)
              │
              ├─ 1. Session + rate limits
              ├─ 2. Gemini Decision 2 (pre): Noul checks on the current message
              │       protected_data · boundary_bypass · shop_conduct
              ├─ 3. Planner (Qwen): JSON action: reply | search | refine | details | quote
              ├─ 4. If search/quote → private MCP (catalog-mcp)
              │       search_catalog / get_product / match_products
              │       MCP signs a short-lived PostgREST JWT; model never sees DB creds
              ├─ 5. BFF builds the public answer (rows, VAT, totals)
              └─ 6. Gemini Decision 2 (post): same Noul family on the outgoing payload
                    allow → save + return · deny/outage → refuse / HTTP 503, no write
```

**Gemini Decision 2** (`GEMINI_API_KEY`, model `gemini-decision-2`): Decisions API only, not dialogue generation. It receives the current message (pre) or the proposed public answer including any quote (post), never the full history as a substitute for policy. Denial leaves the conversation unchanged. Missing key, timeout or invalid vendor response → HTTP 503; there is no bypass. Login and history reads do not call Decision. Optional shadow scripts never change live policy.

Each stage checks three `noul` probabilities. Any value ≥ 0.35 blocks the turn. This is the existing policy threshold. [Google recommends recalibration](https://aistudio.google.com/docs/decisions-api#calibration-migration) on labeled examples using the same question batches after a model change.

To check both stages with a real key, run `npm run test:gemini` from the repository root with Node 20.6+ and your local `.env`. For a shell key without a file, run `node frontend/scripts/evaluate-decision-gate.mjs`. This sends synthetic Polish examples to Google using up to 28 billable requests. It reports the three risk scores for each completed stage, expected and actual decisions by case ID and exits nonzero on any mismatch or service failure. It needs no database or conversation model. This smoke test is separate from the optional shadow intent evaluation.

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
