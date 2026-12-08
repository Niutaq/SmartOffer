# Aktualne uruchomienie demonstratora

Wymagany jest Docker z Compose. Z katalogu projektu wykonaj:

```powershell
docker compose -f docker-compose.local.yml up -d --build --wait
```

Interfejs działa pod adresem `http://127.0.0.1:3100`. Przebieg rozmowy i polecenie testowe są w [README](README.md). Poniższe instrukcje opisują wcześniejszą wersję i są zachowane jako materiał historyczny.

# Raport Techniczny i Instrukcja Uruchomieniowa - SmartOffer

**Zespół:** wegotit (AB Bechcicki Team)
**Nazwa zadania:** Inteligentny Asystent Sprzedaży B2B (SmartOffer) ze zintegrowanym systemem PIM
**Konkurs:** UGotIT (UNIVIO Sp. z o.o.)

---

## CZĘŚĆ I: RAPORT TECHNICZNY

### 1. Krótki opis rozwiązania
Nasz projekt to zaawansowany agent AI klasy Enterprise, który automatyzuje i przyspiesza proces ofertowania w sektorze budowlanym B2B. Rozwiązanie integruje się z potężną bazą produktową (prawie 100 tysięcy indeksów PIM), analizuje intencje oraz załączniki użytkownika i w czasie rzeczywistym generuje precyzyjne, gotowe do wydruku wyceny materiałowe.

**Kluczowe cechy rozwiązania:**
* **Generowanie ofert na żywo:** Automatyczne budowanie dokumentu z podziałem na pozycje, wyliczanie sum netto/brutto na podstawie naturalnej konwersacji.
* **Wielomodalność (Multimodality):** Obsługa zapytań tekstowych, głosowych oraz analiza załączanych plików i zdjęć inwestycji.
* **Baza wiedzy o dużej skali:** Płynne przeszukiwanie 97 751 produktów PIM przy użyciu PostgREST API i mechanizmów wektorowych.
* **Architektura Event-Driven:** Ciągły nasłuch i wymiana danych z agentem AI (n8n) przez bezpieczny Reverse Proxy na AWS.

### 2. Spełnienie wymagań projektu

| Wymaganie | Jak zrealizowane (Rozwiązanie) |
| :--- | :--- |
| **Inteligentny Asystent AI** | Zbudowano agenta w środowisku **n8n**, podłączonego do modelu LLM. |
| **Integracja z bazą PIM** | Zaimplementowano skrypty importujące dane z S3 do bazy **PostgreSQL** z wystawionym interfejsem **PostgREST**. |
| **Dynamiczny Interfejs (UX)** | Aplikacja webowa **Next.js** z responsywnym panelem czatu i interaktywnym podglądem oferty (z opcją eksportu CSV/PDF). |
| **Wymogi Infrastrukturalne** | System działa na udostępnionej Infrastrukturze AWS przy użyciu **AWS EC2 (z zainstalowanym Dockerem)**. |

### 3. Architektura Systemu

Nasz system opiera się na nowoczesnej, modułowej architekturze mikroserwisów:

* **Frontend / UI (Next.js 14+):** Serwuje interfejs użytkownika i działa jako Reverse Proxy dla wewnętrznego API (omijając restrykcje sieciowe AWS na portach).
* **Orkiestrator AI (n8n):** Mózg systemu. Odbiera webhooki z frontendu, zarządza pamięcią wątku i komunikuje się z modelami językowymi.
* **Data API (PostgREST):** Wydajny serwer w kontenerze, który automatycznie tłumaczy zapytania REST na zapytania SQL.
* **Baza Danych (PostgreSQL + pgvector):** Silnik relacyjny przechowujący strukturę produktów PIM (~100 tys. wierszy).
* **Storage (AWS S3):** Używane do importu początkowych paczek danych PIM (CSV).

### 4. Przepływ procesu (UX)
1. **Wgranie Paczki / Zapytanie:** Użytkownik opisuje projekt lub załącza plik przedmiaru.
2. **Konfiguracja i Generowanie:** Agent AI weryfikuje bazę produktów (PIM), dobiera materiały i zwraca ustrukturyzowane dane.
3. **Pobranie:** W prawym panelu asystenta buduje się widok oferty, gotowy do pobrania jako CSV lub do wydruku.

### 5. Technologie i uzasadnienie wyboru
* **Next.js (React):** Pozwala na stworzenie bramy (Reverse Proxy) omijającej blokady portów, serwując UI i API na jednym dozwolonym porcie 80.
* **n8n:** Graficzny interfejs pozwala na błyskawiczne prototypowanie logiki agentowej bez pisania kodu od zera.
* **PostgreSQL + PostgREST:** Dostarcza gotowe API bezpośrednio ze schematu bazy, co jest niezwykle wydajne przy 100 000 produktów.
* **Docker Compose:** Gwarantuje niezmienność środowiska i proste wdrożenie na maszynie EC2.

---

## CZĘŚĆ II: INSTRUKCJA URUCHOMIENIOWA (AWS EC2)

Niniejsza instrukcja określa kroki niezbędne do wdrożenia rozwiązania SmartOffer na Infrastrukturze AWS, zgodnie z wymogami konkursu UGotIT.

### 1. Wymagania wstępne
* **Infrastruktura:** Instancja AWS EC2 z systemem Linux (np. Ubuntu lub Amazon Linux).
* **Oprogramowanie:** Zainstalowany `docker` oraz wtyczka `docker-compose`.
* **Sieć (AWS Security Groups):** Należy otworzyć port `80` (HTTP) dla ruchu z zewnątrz. Porty `5432` oraz `3000` funkcjonują bezpiecznie wyłącznie w wewnętrznej sieci Dockera.

### 2. Pobranie kodu i konfiguracja zmiennych środowiskowych

Zaloguj się na instancję AWS EC2 i sklonuj repozytorium projektu z udostępnionego środowiska GitLab:

    git clone <adres-repozytorium-gitlab> smartoffer
    cd smartoffer

Utwórz plik konfiguracyjny .env na podstawie wzoru:

    cp .env.example .env
    nano .env

**Wymagane zmienne w pliku .env:**

    # Bootstrap bazy; dane nie trafiają do backendu aplikacji
    DB_BOOTSTRAP_USER=smartoffer_bootstrap
    DB_BOOTSTRAP_PASSWORD=losowy_odrebny_sekret_bootstrap
    # Login migracyjny/importera po utworzeniu ról P1
    DB_USER=smartoffer_migrator_login
    DB_PASS=losowy_odrebny_sekret_migracyjny
    POSTGREST_AUTHENTICATOR_PASSWORD=losowy_sekret_url_safe_authenticatora
    DB_NAME=bechcicki_pim
    DB_PORT=5432
    DB_HOST=127.0.0.1
    
    # AI Gateway
    AI_GATEWAY_KEY=twoj_klucz_ai_gateway
    
    # AWS S3 (Import danych początkowych)
    AWS_ACCESS_KEY_ID=twoj_klucz_dostepu_aws
    AWS_SECRET_ACCESS_KEY=twoj_tajny_klucz_aws
    S3_BUCKET=nazwa-bucketa-z-danymi
    CSV_FILE_KEY=dane.csv
    
    # Konfiguracja Frontendu / API
    N8N_WEBHOOK_URL=https://n8n.ugotit.pl/webhook/zapytanie-b2b
    POSTGREST_SERVICE_URL=https://postgrest.internal.example
    PGRST_JWT_SECRET=losowy_sekret_co_najmniej_32_znaki
    SMARTOFFER_SEARCH_TOKEN=odrebny_token_co_najmniej_32_znaki
    SMARTOFFER_EMBEDDING_DIMENSIONS=verify-before-use

Przed uruchomieniem usługi zastosuj `setup.sql`, sprawdź, że `public.products.embedding` ma typ `vector(1536)`, a następnie przejrzyj i zastosuj `migrations/20261124_p1_postgresql_roles.sql` z zaufanej roli bootstrap. Migracja usuwa wcześniejsze granty i polityki RLS tabeli `products`, dlatego przed użyciem na istniejącej bazie wymagane są kopia zapasowa oraz weryfikacja, czy inne aplikacje nie korzystają z tych praw. Hasła ról ustaw poza repozytorium i migracją. Hasło authenticatora w URI PostgREST ma być URL-safe.

Importer nie wykonuje już DDL i dopuszcza tylko jawnie wybrane pola tekstowe. Techniczne kolumny CSV nie są jeszcze zatwierdzone. Import zatrzyma się przed pobraniem danych, ponieważ obecne zapytanie importera i wymiar embeddingu nie odpowiadają schematowi `setup.sql`; nie uruchamiaj importu, dopóki mapowanie nie zostanie osobno uzgodnione.

### 3. Budowanie i uruchamianie kontenerów

Aplikacja wykorzystuje narzędzie Docker Compose. Aby zbudować obrazy (w tym przekazać zmienne środowiskowe do Frontendu) i uruchomić środowisko w tle, wykonaj komendę:

    docker-compose up -d --build

### 4. Weryfikacja działania i logi

Sprawdź status kontenerów (oczekiwany status to Up dla wegotit-db, wegotit-api oraz wegotit-frontend):

    docker ps

Nie zakładaj liczby rekordów PIM ani nie wykonuj importu przed weryfikacją schematu i roli migracyjnej.

Jeśli wystąpią problemy, przejrzyj logi systemowe:

    docker-compose logs -f

### 5. Dostęp do systemu i Endpointy

Dzięki mechanizmowi Reverse Proxy we frontendzie Next.js, system komunikuje się ze światem poprzez standardowy port 80, omijając ograniczenia środowiskowe.

* **Interfejs Użytkownika:** http://[Zewnętrzny-Adres-IP-lub-Domena-EC2]/
* **Endpoint webhooków czatu (wewnętrzny proxy):** http://[Zewnętrzny-Adres-IP-lub-Domena-EC2]/api/chat
* **Product search:** `POST https://[SmartOffer-domain]/api/search/products` - this endpoint requires service-to-service credentials configured in n8n. PostgREST is not public; do not expose `/api/db/*`, `/products` or `/rpc/match_products`.

The legacy `/api/db/rpc/match_products` address is retired. Configure HTTPS, server-side environment values and HTTP Header Auth credentials in the workflow exports before deployment.

P1 lokalne testy bezpieczeństwa używają wyłącznie syntetycznych danych i osobnego wolumenu. Uruchom je jako osobny projekt Compose:

    docker compose -p smartoffer-p1-security -f docker-compose.security-test.yml up -d
    node --test tests/security/postgrest.integration.test.mjs

PostgreSQL nie publikuje portu hosta, a PostgREST nasłuchuje wyłącznie na `127.0.0.1:3301`. Nie używaj wolumenu produkcyjnego ani `.env` z innego środowiska.
