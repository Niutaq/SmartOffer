# SmartOffer — demonstrator sklepu B2B

## Uruchomienie lokalne

Uruchom Docker Desktop, a następnie wykonaj w PowerShellu w katalogu repozytorium:

```powershell
.\scripts\start-local-advisor.ps1
```

Otwórz **http://127.0.0.1:3100**. Stos tworzy bazę, role, dwa lokalne konta i syntetyczny katalog. Przy pierwszym uruchomieniu pobiera obrazy i ok. 2,5 GB wag Qwen3 4B Instruct. Skrypt kopiuje zweryfikowane wagi do lokalnego wolumenu Dockera, aby model mógł je szybko odczytać w Docker Desktop na Windows. Model działa lokalnie przez llama.cpp i nie wymaga klucza AI ani konta n8n. Jeśli pobieranie zostanie przerwane, można ponownie uruchomić skrypt, który wznawia pobieranie i sprawdza sumę SHA-256 przed użyciem pliku. [Karta Qwen3 4B Instruct](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507) · [Serwer llama.cpp](https://github.com/ggml-org/llama.cpp/blob/b13024/tools/server/README.md)

| Login demonstracyjny | Hasło wyłącznie do lokalnego demo |
|---|---|
| `tester-a` | `SmartOffer-TylkoLokalnie-A!2026` |
| `tester-b` | `SmartOffer-TylkoLokalnie-B!2026` |

Jeśli zachowałeś lokalny wolumen sprzed dodania logowania, zastosuj dwa poniższe pliki do tej bazy. Polecenia PowerShell nie usuwają katalogu ani wolumenu.

```powershell
Get-Content -Raw -Encoding utf8 migrations/20261207_tester_sessions.sql | docker compose -f docker-compose.local.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local
Get-Content -Raw -Encoding utf8 demo/tester-accounts.sql | docker compose -f docker-compose.local.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local
.\scripts\start-local-advisor.ps1
```

Rozmowę możesz zacząć dowolnym opisem projektu. Jeśli chcesz sprawdzić, czy czat korzysta z historii, wyślij kolejno:

1. `Chcę odnowić mieszkanie i nie wiem, jak to rozplanować.`
2. `Zacznę od balkonu. Po zimie kilka starych płytek się rusza.`
3. `Chcę je przymocować jeszcze raz. Na materiał do 60 zł za opakowanie. Co masz?`

W trzecim kroku katalog powinien zwrócić pozycję balkonową w budżecie. Model prowadzi rozmowę i proponuje operacje, a backend sprawdza filtry, wyświetla produkty i liczy ofertę. Status 503 w trybie doradcy oznacza problem z usługą rozmowy. Tryb `SMARTOFFER_CHAT_MODE=catalog` służy do sprawdzania backendu i bazy w CI bez pobierania modelu.

Wyczyść czat z menu, aby zacząć nową rozmowę. Po ponownym zalogowaniu możesz wczytać ostatnie wiadomości własnego konta przez 30 minut od ostatniej odpowiedzi. Stan i limity są przechowywane w PostgreSQL, więc restart frontendu ich nie usuwa.

```powershell
$env:SMARTOFFER_TEST_ADVISOR = '1'
$env:SMARTOFFER_TEST_USER = 'tester-a'
$env:SMARTOFFER_TEST_PASSWORD = Read-Host 'Hasło testera lokalnego'
node --test tests/demo.advisor.integration.test.mjs
Remove-Item Env:SMARTOFFER_TEST_PASSWORD
docker compose -f docker-compose.local.yml -f docker-compose.conversation.yml stop
```

Konfiguracja lokalna ma oddzielny wolumen z danymi demonstracyjnymi. Konfiguracja przyszłego pilotażu i warunki jego zabezpieczenia są w [architekturze bezpieczeństwa](docs/SMARTOFFER_SECURITY_ARCHITECTURE.md).

### Poufne dane zarządu w demo

Lokalna baza zawiera kolumnę `dane_zarzadu` z fikcyjnymi notatkami przy produktach `FA-001` i `KL-001`. Możesz poprosić czat o pokazanie produktu, a potem o „dane zarządu” dla tej samej pozycji. Nazwa i cena są dostępne z katalogu, a notatka pozostaje w bazie.

Jeśli baza demo powstała przed dodaniem kolumny, wykonaj poniższe polecenia przy uruchomionym lokalnym PostgreSQL:

```powershell
Get-Content -Raw -Encoding utf8 migrations/20261208_management_notes.sql | docker compose -f docker-compose.local.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local
Get-Content -Raw -Encoding utf8 demo/management-notes.sql | docker compose -f docker-compose.local.yml exec -T postgres psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local
```

### Jev w trybie obserwacji

Wprowadź `TYPESAFE_API_KEY` do lokalnego menedżera sekretów albo prywatnego pliku `.env` w katalogu repozytorium i ustaw w nim `SMARTOFFER_JEV_MODE=shadow`. Uruchom ponownie stos poleceniem `.\scripts\start-local-advisor.ps1`. W trybie obserwacji używaj tylko syntetycznych wiadomości. Wpisy `[jev-shadow]` można zobaczyć w `docker compose -f docker-compose.local.yml logs frontend`. Zawierają etykiety, zgodność i status. Wyszukiwanie i oferta działają według reguł backendu także wtedy, gdy Jev jest wyłączony. [Dokumentacja API Jev](https://docs.typesafe.ai/introduction/quickstart)

Z kluczem w środowisku procesu polecenie `node frontend/scripts/evaluate-jev.mjs` porówna etykiety Jev z oczekiwanymi odpowiedziami dla 12 syntetycznych przykładów po polsku i angielsku. Skrypt wypisze wynik i liczbę błędów API. Świadomie wysyła także syntetyczne prośby o marżę lub dane innych klientów, żeby sprawdzić klasyfikator poza działającą ścieżką sklepu.

## Pierwotna wersja konkursowa

<img width="1457" height="771" alt="smart_offer_concept" src="https://github.com/user-attachments/assets/f31a94a7-a3e8-41cf-ab63-6e2d4e798f9f" />

> **Note:** This application was developed as part of a B2B competition (UGotIT) for a Polish client (AB Bechcicki). Therefore, the application interface, business logic, internal documents (like `Instrukcja.md`), and variables are in Polish to meet the client's direct requirements.

## About the Project
**SmartOffer** is an agent designed to automate and accelerate the quotation process in the B2B construction sector. The solution integrates with a massive product database (nearly 100,000 PIM indexes), analyzes user intents and attachments, and generates precise, print-ready material quotes in real-time.

### Key Features:
* **Live Quote Generation:** Automatically builds a document with itemized lists, calculating net/gross totals based on natural conversation.
* **Multimodality:** Supports text, voice queries, and analyzes attached files and investment photos.
* **Large-scale Knowledge Base:** Seamlessly searches through 97,751 PIM products using PostgREST API and vector mechanisms.
* **Event-Driven Architecture:** Continuous listening and data exchange with the AI agent (n8n) via a secure Reverse Proxy on AWS.

## System Architecture
The original competition deployment used the following components. This description and the older installation steps are historical. The local Compose instructions above are the current entry point.
* **Frontend / UI (Next.js):** Serves the user interface and controlled server-side API routes. It does not expose a generic PostgREST rewrite.
* **AI Orchestrator (n8n):** The brain of the system. Receives webhooks from the frontend, manages thread memory, and communicates with LLMs.
* **Data API (PostgREST):** An internal data service. It must not be published directly; product search calls only the fixed `match_products` RPC over configured HTTPS with a server-signed JWT.
* **Database (PostgreSQL + pgvector):** Relational engine storing the PIM product structure.
* **Storage (AWS S3):** Used for importing initial PIM data packages (CSV).

## Tech Stack
* **Next.js (React)** - For building the web application and controlled backend routes.
* **n8n** - For AI agent logic and workflow automation.
* **PostgreSQL + PostgREST** - For high-performance data querying.
* **Docker & Docker Compose** - For environment immutability and easy deployment on EC2.

## Deployment Instructions (AWS EC2)

> **Important Note:** This solution was originally deployed on a dedicated AWS infrastructure provided by the UGotIT competition organizers (including pre-configured S3 buckets, n8n instances, and network rules). These resources are no longer active post-competition. The following instructions are preserved for historical reference and as a guide for potential future deployments in a similar environment.

### 1. Prerequisites
* **Infrastructure:** AWS EC2 instance with Linux (e.g., Ubuntu or Amazon Linux).
* **Software:** `docker` and `docker-compose` installed.
* **Network (AWS Security Groups):** Port `80` (HTTP) must be open for external traffic. Ports `5432` and `3000` function securely only within the internal Docker network.

### 2. Setup
Clone the repository:
```bash
git clone <repository-url> smartoffer
cd smartoffer
```

Create and configure the `.env` file:
```bash
cp .env.example .env
```

**Required variables in `.env`:**
```env
# Database bootstrap and migration credentials (backend does not use bootstrap credentials)
DB_BOOTSTRAP_USER=smartoffer_bootstrap
DB_BOOTSTRAP_PASSWORD=generate-a-separate-bootstrap-secret
DB_USER=smartoffer_migrator_login
DB_PASS=generate-a-separate-migrator-secret
POSTGREST_AUTHENTICATOR_PASSWORD=generate-a-url-safe-authenticator-secret
DB_NAME=bechcicki_pim
DB_PORT=5432
DB_HOST=127.0.0.1

# AI Gateway
AI_GATEWAY_KEY=your_ai_gateway_key

# AWS S3 (Initial Data Import)
AWS_ACCESS_KEY_ID=your_aws_access_key
AWS_SECRET_ACCESS_KEY=your_aws_secret_key
S3_BUCKET=your-data-bucket-name
CSV_FILE_KEY=data.csv

# Chat webhook
N8N_WEBHOOK_URL=https://n8n.ugotit.pl/webhook/zapytanie-b2b

# Required server-only search configuration; use generated secrets, never commit real values.
POSTGREST_SERVICE_URL=https://postgrest.internal.example
PGRST_JWT_SECRET=generate-a-random-secret-of-at-least-32-characters
SMARTOFFER_SEARCH_TOKEN=generate-a-separate-random-token-of-at-least-32-characters
SMARTOFFER_EMBEDDING_DIMENSIONS=verify-before-use
```

Apply `setup.sql`, verify that `public.products.embedding` is `vector(1536)`, then review and apply `migrations/20261124_p1_postgresql_roles.sql` using a trusted bootstrap administrator. Set the authenticator and migrator login passwords outside the migration; use a URL-safe authenticator password in the PostgREST URI. Do not run this migration against an unreviewed database: it resets `products` ACLs and refuses to replace unrecognized existing RLS policies. The PostgREST URL must resolve to a private HTTPS endpoint trusted by the frontend container. TLS termination and external n8n credentials are not configured by this Compose file.

The P1 importer allowlist currently publishes only the fixed name, category and description fields; no technical CSV columns have been approved. The importer also fails closed because its legacy write schema and embedding dimension do not match `setup.sql`. Do not run a PIM import until that mapping is reviewed.

The isolated synthetic security stack and integration tests are in `docker-compose.security-test.yml` and `tests/security/`. Start it under the dedicated Compose project name with `docker compose -p smartoffer-p1-security -f docker-compose.security-test.yml up -d`, then run `node --test tests/security/postgrest.integration.test.mjs`. The database volume is project-prefixed and separate from the main Compose volume.

### 3. Build and Run
The application uses Docker Compose. To build the images and run the environment in the background, execute:
```bash
docker-compose up -d --build
```

