# SmartOffer — audyt bezpieczeństwa i wyszukiwania

**Data audytu:** 2026-11-24
**Repozytorium:** `SmartOffer`, gałąź `main`
**Analizowany commit:** `f234f9a2b4becd5574921b7d068369a8688432bd`
**Stan roboczy przy rozpoczęciu:** `main...origin/main`; istnieje nieśledzony `zalecenia.md`, pozostawiony bez zmian.

## 1. Zakres i metoda

Przejrzano dostępne źródła: `frontend/` (Next.js), `docker-compose.yml`, `setup.sql`, `import_db.py`, oba eksporty workflow n8n, `README.md`, `Instrukcja.md`, manifesty i Dockerfile frontendu oraz istniejący nieśledzony `zalecenia.md` jako źródło hipotez. Sprawdzono dostępny przebieg historii Git dla eksportu workflow. Sekrety wyszukiwano bez umieszczania ich wartości w tym raporcie.

Nie łączono się z usługami ani bazą, nie uruchamiano workflow, migracji, aplikacji ani testów. Nie instalowano zależności i nie modyfikowano kodu ani konfiguracji. `README.md` i `Instrukcja.md` opisują wdrożenie konkursowe jako historyczne; nie są dowodem stanu działającej infrastruktury.

## 2. Architektura widoczna w repozytorium

```mermaid
flowchart LR
  U[Przeglądarka] -->|HTTP/HTTPS, POST /api/chat| NX[Next.js: frontend i BFF]
  U -->|dowolna ścieżka /api/db/*| RW[Next rewrite]
  RW -->|HTTP :3000| PGR[PostgREST]
  PGR -->|PGRST_DB_URI: DB_USER| PG[(PostgreSQL + pgvector)]
  NX -->|N8N_WEBHOOK_URL, multipart| N8N[Webhook n8n]
  N8N --> AG[AI Gateway / Azure OpenAI]
  N8N -->|HTTP PostgREST /products, /rpc/match_products| PGR
  IMP[import_db.py] -->|S3 CSV, embedding API, DB_USER| S3[S3]
  IMP --> PG
```

Diagram opisuje deklaracje i adresy zapisane w repozytorium, a nie potwierdzony działający runtime. Compose publikuje frontend na `80:3000`, PostgREST na `8080:3000`, a PostgreSQL na `127.0.0.1:${DB_PORT}:5432`. Rewrite Next.js kieruje `/api/db/:path*` do usługi `api` i nie ogranicza ścieżek do RPC wyszukiwania. n8n jest poza compose.

Frontend wysyła treść i opcjonalny plik do `/api/chat`; route przekazuje je do webhooka i zwraca odpowiedź. UI próbuje parsować Markdown modelu jako pozycje oferty. Workflow ma publiczny chat trigger, webhook z `allowedOrigins: "*"`, narzędzia AI i pamięć opartą na `sessionId`. Oddzielny workflow embeduje tekst zapytania i wywołuje RPC `match_products`.

## 3. Rejestr ustaleń

Poziom ryzyka opisuje potencjalny wpływ w docelowym wdrożeniu. Ekspozycja runtime zależy od środowiska i musi zostać potwierdzona w bezpiecznym środowisku administracyjnym.

### Potwierdzone w kodzie

| ID / ryzyko | Dowód i lokalizacja | Scenariusz i skutek | Naprawa i kryteria akceptacji |
|---|---|---|---|
| **C-01 — Critical: PostgREST używa roli DB jako roli anonimowej** | `docker-compose.yml:5-7,20-28`: `POSTGRES_USER=${DB_USER}`, URI PostgREST używa tych samych poświadczeń, `PGRST_DB_ANON_ROLE=${DB_USER}`, schemat `public`. Świeża inicjalizacja oficjalnego obrazu PostgreSQL tworzy wskazanego `POSTGRES_USER` jako właściciela/superusera; stan istniejącego wolumenu nie jest znany. `setup.sql` nie definiuje ról, grantów, RLS ani polityk. | Żądanie anon do PostgREST może wykonywać operacje dostępne roli, potencjalnie pełne CRUD i funkcje, a w świeżej bazie uprawnienia superusera. Ekspozycja tabeli PIM i informacji handlowych, modyfikacja/usunięcie danych, obciążenie bazy. | Oddzielić LOGIN authenticator, role backend/search i rolę anon bez praw; żadna aplikacyjna rola nie jest superuserem/ownerem. Schemat prywatny, jawne granty na DTO i kontrolowane funkcje. Testy połączenia jako anon potwierdzają odrzucenie tabel, system catalogs w zakresie niedostępnym oraz niedozwolonych funkcji; backend/search widzi wyłącznie dozwolony kontrakt. Potwierdzić stan rzeczywistych ról w runtime. |
| **C-02 — Critical: publiczna ścieżka do całego PostgREST** | `docker-compose.yml:23-24` publikuje `8080:3000` bez bindu loopback; `frontend/next.config.mjs:3-8` proxyfikuje wszystkie `/api/db/:path*`; brak uwierzytelnienia i allowlisty ścieżek w rewrite. Historyczna instrukcja `Instrukcja.md` opisuje `/api/db/rpc/match_products` jako endpoint dostępny z zewnątrz. | Klient lub bot może ominąć UI i korzystać bezpośrednio z API tabel, funkcji i filtrów PostgREST; może masowo pobierać katalog lub dane ujawnione przez rolę. | Usługa DB API wyłącznie w prywatnej sieci i osiągalna tylko przez backend; usunąć publiczny rewrite. Test z sieci klienta: PostgreSQL/PostgREST nieosiągalne, dozwolone akcje dostępne wyłącznie przez autoryzowany backend. Sprawdzić security groups, DNS, reverse proxy i zewnętrzne hosty. |
| **H-01 — High: poświadczenie AI Gateway zapisane w eksporcie n8n i historii Git** | Pole `headerParameters` z `api-key` w `wegotit_workflow.json` w węzłach gateway oraz w `Narzędzie_Szukaj_W_Bazie.json`. Wartość pominięta. Skan wzorców JWT w tekstowych plikach Git wykrył tę samą klasę poświadczenia w 9 z 25 commitów; nazwy plików/commitów nie są potrzebne do reprodukcji, a wartość jest celowo pominięta. Wartość wygląda na token/JWT; aktywności i uprawnień nie da się potwierdzić statycznie. | Osoba z dostępem do repozytorium lub kopii eksportu może użyć poświadczenia, generować koszt, wykorzystać limity lub uzyskać dostęp do gateway. Usunięcie tylko z najnowszej wersji nie usuwa ekspozycji w historii. | Unieważnić ujawniony klucz u wystawcy i wydać nowy; zweryfikować logi i zakres dostępu. Przechowywać w n8n Credentials / zewnętrznym secret managerze, nie w eksportach. Po zatwierdzeniu osobnego planu repo hygiene usunąć credential z historii wszystkich opublikowanych klonów/artefaktów, koordynując force-update, bez traktowania tego jako substytutu rotacji. Kryterium: skan aktualnego repo/historii nie znajduje poświadczeń; stary klucz odrzucony. Historia Git nie została przepisana. |
| **H-02 — High: aktywny eksport workflow pokazuje publiczne wejścia i szeroki CORS** | `wegotit_workflow.json`: top-level `active: true`; węzeł Webhook `zapytanie-b2b`, `allowedOrigins: "*"`; chat trigger `public: true`; pamięć `sessionIdType: customKey`, `sessionKey: $json.sessionId`. Eksport nie potwierdza bieżącego stanu n8n. | Bezpośrednie wywołanie n8n omija BFF, limity i walidacje frontendowe. Jeśli `sessionId` można dostarczyć przez wejście triggera, próby przewidywania/podmiany mogą łączyć lub odczytywać konteksty rozmów. CORS sam nie jest uwierzytelnieniem. | Wymagać uwierzytelnienia usługa-usługa (np. HMAC z timestampem, nonce i ochroną replay), limitów i walidacji w BFF; identyfikator rozmowy ustala backend, jest nieprzewidywalny i mapowany do tożsamości/tenanta. Testować bezpośredni webhook, replay, obce origin i izolację dwóch sesji. Stan runtime: do weryfikacji. |
| **H-03 — High: embeddingi i schematy są niespójne, baseline wyszukiwania nie jest wiarygodny** | `setup.sql:3-14` tworzy `products` z nazwami `nazwa_wyswietlana_sklep_b2b`, `opis_produktu_producent`, `cena_katalogowa`, `attributes` oraz `vector(1536)`. `import_db.py:65-74,158-164` oczekuje kolumn `nazwa`, `kategoria`, `opis`, `cena`, `parametry_techniczne`, `vector(3072)`. Importer używa deploymentu `text-embedding-3-large`; subworkflow przekazuje wektor do funkcji `vector(1536)`. PIM ~97 tys. jest deklaracją README, nie zmierzonym stanem bazy. | Na czystej bazie importer i `setup.sql` definiują różne tabele. Przy faktycznym embeddingu 3072 wywołanie funkcji wymagającej 1536 nie przejdzie. `CREATE TABLE IF NOT EXISTS` nie zmienia istniejącej tabeli. Wyszukiwanie może kończyć się błędem albo bazować na niezgodnej strukturze; jakości nie da się wnioskować z dokumentacji. | Przed zmianą sprawdzić w kopii danych rzeczywisty `vector_dims`, model/deployment/parametry generacji, schemat i pokrycie embeddingów. Wybrać i jawnie wersjonować jeden zgodny pipeline. Nie zmieniać wymiaru/modelu bez planu ponownego embedowania/migracji. Kryteria: walidacja wymiaru ingest/query, test RPC na fixture i kopii danych, żadnych założeń o aktualnym katalogu bez pomiaru. |
| **H-04 — High: dane wyszukiwarki i kontrakt wyników są niespójne** | Funkcja `setup.sql:14-33` zwraca `sku,nazwa,opis,cena,podobienstwo`. `Narzędzie_Szukaj_W_Bazie.json`, węzeł `Formatowanie Tekstu`, odczytuje `data.dane_produktu` i `data.cena`; nazwa/opis zwrócone przez funkcję nie są mapowane. URL RPC wskazuje publiczny host `wegotit.team.ugotit.pl`. Workflow wyszukiwania ma `active: true`. | Odpowiedź może zawierać brak nazwy/opisu, niepełny kontekst dla modelu lub błąd/utrzymanie starego API. Twarde identyfikatory i cena nie są wiarygodnie prezentowane. Host może być nieaktualny; runtime nie sprawdzono. | Ustanowić wersjonowany DTO (SKU, nazwa, zatwierdzony opis, a cena tylko gdy dozwolona i z właściwego źródła), kontraktowe testy wejścia/wyjścia oraz health check wdrożenia. Kryterium: wszystkie wyniki spełniają schemat; brak rekordów o niewypełnionym SKU/nazwie; klient nie dostaje nadmiarowych kolumn. |
| **H-05 — High: importer kopiuje wszystkie pozostałe kolumny CSV do tekstu parametrów** | `import_db.py:217-231`: iteracja po `row.items()` po odfiltrowaniu kilku znanych pól, skleja resztę do `parametry_str`. Tekst produktu i parametrów jest wstawiany do DB (`:158-164,240-244`). | Nowe lub poufne kolumny PIM mogą trafić do pola parametrów, które jest kandydatem do zwracania agentowi; dane o zakupie/marży, osobowe lub wewnętrzne mogą być indeksowane/udostępniane. Faktyczne dotarcie do modelu zależy od schematu i mappera, które są niespójne, więc wyciek w runtime nie jest potwierdzony. | Import przez allowlistę zatwierdzonych kolumn, osobne pola/schematy dla publicznych i wewnętrznych danych; embedding tworzony z zatwierdzonego tekstu, z kontrolą zmian nagłówków. Test canary dla kolumny poufnej potwierdza brak w indeksie, DTO, promptach i odpowiedzi. |
| **H-06 — High: odpowiedź asystenta jest parsowana jako oferta, a ilość i VAT liczone błędnie** | `frontend/components/chat-panel.tsx:66-111` parsuje Markdown i ceny z dowolnej odpowiedzi; suma to tylko suma cen jednostkowych, bez mnożenia przez ilość; VAT twardo `0.23`. `frontend/components/quote-preview.tsx` prezentuje subtotal/tax/total dostarczone przez stan UI i pozwala edytować dane oferty lokalnie. Brak endpointu/Quote Engine w repo. | Model może wymyślić SKU/cenę/ilość lub odpowiedź tabelaryczna utworzy ofertę. Kwota i podatek będą niepoprawne; oferta nie ma serwerowego źródła prawdy i nie potwierdza istnienia produktu. | Czat nie jest źródłem danych oferty. Backend przyjmuje wyłącznie SKU/ID produktu, ilość i jednostkę, pobiera cenę oraz regułę VAT z autorytatywnego źródła i wylicza kwoty `decimal`; zwraca zweryfikowany dokument z wersją/czasem/ceną. Testy ilości, zaokrągleń, stawek i nieistniejącego SKU. |
| **H-07 — High: `/api/chat` nie ogranicza ani nie waliduje żądania i ujawnia błędy downstream** | `frontend/app/api/chat/route.ts:3-45`: POST bez auth/rate limitu; parsuje multipart bez limitów jawnych; rzutuje `message` bez sprawdzenia typu/długości; dowolna długość/pliki; brak timeoutu fetch; przekazuje plik/nazwę; błąd z tekstem n8n zwracany klientowi. Frontend `chat-panel.tsx` przyjmuje wiele plików i przesyła pierwszy. | Flooding i koszt LLM, DoS zasobów multipart, nadużycie/niebezpieczny plik, ujawnienie błędów wewnętrznych i ewentualnych danych w odpowiedzi n8n. | Walidacja schematu, limity request/body/plików/MIME/magicznych bajtów, timeout i abort, rate/budget limit per IP/tożsamość, bezpieczne błędy z correlation ID; malware/CDR i retencja w zależności od obsługiwanych formatów. Kryteria: 413/415/429/408, brak stack trace/payloadu n8n w odpowiedzi. |
| **M-01 — Medium: limit RPC kontrolowany przez caller, brak indeksu wektorowego** | `setup.sql:14,21-33`: `match_limit` bez zakresu; `LIMIT match_limit`; brak indeksu wektorowego (jest tylko GIN dla attributes, `:12`). | Duży limit i częste żądania mogą zwiększyć czas, odczyt i koszt; bez indeksu wektorowego top-k może sortować dużą część katalogu. Nie wykonano `EXPLAIN` ani obciążenia. | Limit maksymalny wymuszony w funkcji i warstwie API, statement/lock timeout, budżet żądań i paginacja z limitem. Oceniać HNSW/IVFFlat tylko po sprawdzeniu wersji pgvector, rozkładu, pamięci i jakości. Kryteria: próba limitu ponad maksimum zwraca maksymalnie cap; p95 i zasoby mierzone na kopii. |
| **M-02 — Medium: ekspozycja danych przez kolumny PostgREST zależy od grantów, których repo nie ogranicza** | `PGRST_DB_SCHEMA=public`; brak `select`/widoku w adresach `/products`, użycie `/products?categories=ilike...`; `setup.sql` nie ustanawia grantów ani widoków. | Przy roli z prawem SELECT PostgREST może udostępnić każdą dozwoloną kolumnę tabeli; filtrowanie `limit=15` nie ogranicza kolumn ani totalnej liczby stron. Zakres faktyczny zależy od uprawnień runtime. | Publiczny widok z jawną listą kolumn i funkcje RPC o wąskim DTO; odebrać SELECT bazowej tabeli i `EXECUTE` niezatwierdzonych funkcji. Test `select=*`, filtrów, OpenAPI oraz paginacji jako każda rola. |
| **M-03 — Medium: CSV oferty nie neutralizuje formuł** | `frontend/components/quote-preview.tsx` składa nazwy i wartości do CSV bez quoting/neutralizacji. | Nazwa produktu lub pola wpisane przez użytkownika zaczynające się od `=`, `+`, `-`, `@` mogą zostać zinterpretowane jako formuła w arkuszu. | CSV quoting, neutralizacja formuł, test wartości z separatorami, cudzysłowami i prefiksami formuł. |
| **M-04 — Medium: importer loguje treść błędu z zewnętrznego API** | `import_db.py:140-142` drukuje `response.text`; brak jawnego timeoutu na `requests.post` (`:127-129`). | Log może zawierać treść żądania/diagnostykę dostawcy; wiszące żądanie blokuje pipeline. Zakres danych w odpowiedziach nieznany. | Logować kod, correlation ID i scrubbed metadata; timeout/connect-read, backoff z jitterem; nigdy klucza ani payloadu. Sprawdzić retencję i dostępność logów runtime. |

### Potencjalne podatności i elementy wymagające runtime

- **Dostępność portu 8080 oraz publicznego hosta:** potwierdzona deklaracja Compose i historyczna konfiguracja URL, nie faktyczny firewall, DNS ani bieżący deployment. Potrzebny przegląd security groups, reverse proxy, listenerów i skan konfiguracji w uzgodnionym środowisku.
- **Superuser w działającej bazie:** świeża inicjalizacja obrazu z `POSTGRES_USER` tworzy uprzywilejowaną rolę, ale istniejący wolumen lub ręcznie zmieniona baza może mieć inny stan. Sprawdzić `pg_roles`, właścicieli, `BYPASSRLS`, granty, `search_path`, polityki oraz role używane w PGRST_DB_URI.
- **Aktywność webhooków/chat triggera i rzeczywiste uwierzytelnienie:** eksport n8n ma aktywny workflow i jawne publiczne ustawienia, lecz nie dowodzi wdrożenia/aktywności w instancji. Wymagany test w testowym n8n.
- **Stan/wymiar istniejących embeddingów, liczba produktów, kompletność danych i jakość wyników:** nie podłączano się do bazy. Wymaga read-only raportu na kopii i uzgodnionego zbioru trafności.
- **Retencja i dostęp do wykonania/pamięci n8n, PostgreSQL backup/restore, logi, alerty, szyfrowanie, TLS, rate limiting na edge, CSP/HSTS, CORS reverse proxy, WAF, skanowanie plików:** nie można potwierdzić w repo. Eksport zawiera `saveManualExecutions: true`, ale retencji i ustawień serwera nie znamy.
- **Tajemnice AWS/DB:** repo opisuje ENV i `load_dotenv`; nie znaleziono w przeglądanych plikach aktywnych wartości tych sekretów. Brak `.env` w indeksie nie dowodzi, że nigdy nie został opublikowany. Pełny skan historii całego repo i zewnętrznych kopii/artefaktów należy wykonać narzędziem secret scanning; nie wypisano żadnych wartości.
- **SQL injection:** nie potwierdzono konkatenacji SQL z wejściem użytkownika w pokazanym RPC ani importerze; PostgREST operuje parametrami filtrów. To nie łagodzi ryzyka nadmiarowych praw i kosztownych operatorów.
- **Dane innych klientów / PII:** w repo nie widać systemu logowania, tenantów ani serwerowej historii czatu; nie znaleziono implementacji, którą można przetestować. Nie można stwierdzić, jakie dane rzeczywiste są w PIM lub pamięci n8n.

### Problemy niepotwierdzone / nieobecne w dostępnym kodzie

- Nie znaleziono kodu Jev ani integracji z jego API.
- Nie znaleziono endpointu tworzenia/persistencji oferty, źródła stanów magazynowych, tabeli VAT ani autorytatywnego cennika transakcyjnego.
- Nie znaleziono ról, grantów, RLS, polityk tenantowych, funkcji `SECURITY DEFINER`, reverse proxy poza Next rewrite, konfiguracji logowania/backupów, CI/testów ani konfiguracji produkcyjnej.
- Nie potwierdzono, że n8n rzeczywiście przełącza rolę PostgREST lub jakiego połączenia PostgreSQL używa jego pamięć; eksport zawiera tylko referencję do credential, bez wartości.

## 4. Stan bazowy wyszukiwania

**Pomiary jakości i wydajności: niewykonane — brak bezpiecznego dostępu do runtime, danych i ocenionych zapytań.** Nie należy traktować istniejącego README ani wcześniejszego `zalecenia.md` jako wyniku testów.

Wyniki przeglądu statycznego:

1. W repo są dwa odmienne przepływy: zwykłe `/products` filtrowane `categories=ilike` i wektorowe `/rpc/match_products`.
2. Wektorowy RPC ma deklarowane 1536 wymiarów, importer tworzy 3072, a wybierany deployment to `text-embedding-3-large`; bez potwierdzenia konkretnej konfiguracji odpowiedzi embedding endpointu nie da się wykazać działającej zgodności.
3. RPC zwraca `nazwa/opis/cena`, formatter odwołuje się do `dane_produktu/cena`; jawne mapowanie nazw/opisu nie występuje.
4. Wektorowy indeks ANN nie jest zdefiniowany. Brak danych do stwierdzenia, czy pełny skan jest obecnie problemem przy faktycznym rozmiarze.
5. Zapytanie modelowe dla klasyfikatora jest wstawiane do filtra `ilike`; walidacja kategorii/znaków, twarde filtry parametrów i niezależne ponowne sortowanie nie są widoczne.

Przed poprawą należy zapisać zbiór testowy z query → oczekiwane SKU/cechy i wynikami eksperta. Raport bazowy ma obejmować Recall@5/10, MRR lub nDCG@10, exact SKU/EAN, spełnienie twardych parametrów, no-match, p50/p95 i koszt. Nie deklarować ulepszenia bez porównania na tym samym zbiorze.

## 5. Zalecana kolejność działań

Poniższa kolejność pochodzi z pierwszego audytu. Aktualny plan dla projektu bez działającej infrastruktury jest w [architekturze, sekcja 11](SMARTOFFER_SECURITY_ARCHITECTURE.md#11-plan-ponownego-uruchomienia).

1. **Natychmiastowe ograniczenie ekspozycji i poświadczeń:** unieważnić/rotować klucz z eksportów; sprawdzić scope i logi wystawcy; na edge odciąć bezpośredni PostgREST i `/api/db`; ograniczyć role PostgREST. Najpierw przygotować i zweryfikować zmianę na testowym wdrożeniu, potem wdrożenie awaryjne zgodnie z procedurą właściciela systemu.
2. **Sesja, webhook, limity i pliki:** BFF jako jedyny klient n8n, uwierzytelnienie usługa-usługa, server-side session/tenant, rate/budget limit, limity multipart, bezpieczne błędy i timeouty.
3. **DB i PIM:** audyt rzeczywistego schematu/roli; stabilny kontrakt public DTO; allowlista pól importera; role least privilege, funkcje z limitami/timeoutami, granty, testy negatywne.
4. **Search Service:** baseline na kopii; naprawa zgodności embedding/schema; równoległe exact identifier, lexical/full-text, filtry techniczne i semantic candidates zależnie od wyników; fuzja i reranking testowane offline.
5. **Quote Engine:** deterministyczna oferta z ceną/walutą/VAT z autorytatywnego źródła, SKU, ilością, jednostką, sumami, statusem weryfikacji i audytem; wycofać generowanie finansowych sum z Markdown.
6. **AI policy i odpowiedzi:** kontrakty tooli, niezaufane dane jako dane, walidator wyjścia względem katalogu/uprawnień, brak autonomicznego SQL, testy injection obejmujące dozwolone odczyty bez nieautoryzowanego dostępu.
7. **Jev opcjonalnie:** shadow po zbudowaniu polskiego zbioru ewaluacyjnego. Nie blokować żądań na podstawie arbitralnego progu; porównać jakość, false positive/negative i niezawodność z regułami oraz bez Jev.

Szczegółowa architektura, etapy, testy i wycofanie: [SMARTOFFER_SECURITY_ARCHITECTURE.md](SMARTOFFER_SECURITY_ARCHITECTURE.md).

## 6. Ograniczenia i pytania do właściciela systemu

- Jaki katalog i środowisko są aktywne? Czy `wegotit.team.ugotit.pl`, n8n i gateway nadal istnieją?
- Czy SmartOffer jest publicznym asystentem, narzędziem handlowców, portalem zalogowanych klientów, czy ma kilka trybów? Jakie są granice tenantów i źródło identity?
- Które ceny są dozwolone klientowi: katalogowe, kontraktowe, rabatowane? Gdzie znajduje się źródło prawdy cen, VAT, waluty i dostępności?
- Czy stare dane/oferty/załączniki są nadal przechowywane i jaka retencja/podstawa dostępu obowiązuje?
- Jaka jest realna struktura PIM, model i wymiar embeddings, sposób synchronizacji oraz czy importer był uruchamiany?
- Jakie uprawnienia ma ujawnione poświadczenie gateway i czy zostało już unieważnione? Czy repozytorium/forki/eksporty były publiczne?
- Jakie logowanie, backupy, monitoring, firewall i procedury odzyskiwania działają poza repo?

## 7. Aktualizacja po implementacji P0

**Gałąź:** `codex/p0-containment`. **Data aktualizacji:** 2026-11-24. Pierwotny audyt powyżej opisuje stan bazowy commita; poniższe punkty opisują zmiany kodu na gałęzi, nie deployment.

### Zaimplementowane w repozytorium

- Dodano `frontend/app/api/search/products` i helper `frontend/lib/product-search.mjs`: tylko `POST` z `{query, limit}`, bearer auth, walidacja rozmiaru/wejścia, cap 10, embedding serwerowy, stałe `/rpc/match_products`, krótkożyjący JWT dla PostgREST, HTTPS wymagane dla skonfigurowanego upstreamu i jawny DTO `{products:[{sku,name,description,price,similarity}]}`. Nie ma wejściowej ścieżki, nazwy tabeli/kolumny ani SQL.
- Compose nie publikuje portu PostgREST na hoście; usunięto rewrite `/api/db/*`. `docker-compose.yml` wymaga konfiguracji URL HTTPS i sekretów po stronie serwera.
- Eksporty n8n kierują odczyty produktów do BFF. Usunięto z bieżących eksportów wartość AI Gateway API key oraz niepodłączony węzeł PostgreSQL Chat Memory z referencją credential. Węzły HTTP wymagające credential są celowo nieprzypisane; identyfikatorów ani sekretów nie dopisano.
- Dodano testy jednostkowe/integracyjne z mockami upstream i statyczne kontrole granicy PostgREST.
- README, instrukcja uruchomieniowa i ten raport rozróżniają kod od wdrożenia.

### Nadal wymagane / niezweryfikowane

- **P0 nie jest gotowe do produkcji ani zweryfikowane end-to-end.** Dostęp do działającego n8n, secret managera, dostawcy gateway, bazy i infrastruktury HTTPS nie był dostępny. Zmiana eksportów nie zmienia zewnętrznej instancji n8n.
- Operator musi podać prawdziwy HTTPS URL do BFF w obu eksportach i credential `HTTP Header Auth` o nagłówku `Authorization` z bearer tokenem utworzonym poza repo; sprawdzić certyfikat i routing.
- Operator musi utworzyć w secret managerze odrębne losowe wartości dla `SMARTOFFER_SEARCH_TOKEN` i `PGRST_JWT_SECRET`, użyć identycznego JWT secret w PostgREST i backendzie oraz ustawić `POSTGREST_SERVICE_URL` na prywatny HTTPS endpoint PostgREST. P1 ustala claim roli w backendzie na `smartoffer_search`; nie należy konfigurować `POSTGREST_JWT_ROLE`.
- Hipoteza eskalacji przez `POSTGREST_JWT_ROLE` została potwierdzona dla wcześniejszego P0 i jest naprawiana w kodzie P1: claim jest stały, a membership authenticatora ograniczony migracją do `anon` i `search`. Migracja nie została wykonana na działającej bazie, więc runtime grants/role switching pozostają niezweryfikowane.
- `setup.sql` deklaruje `vector(1536)`; importer historycznie deklarował 3072. Migracja P1 wymaga dokładnie `vector(1536)` i przerwie się przy innym typie. Nie zmieniano istniejących danych ani wymiaru; zgodność wdrożonej bazy i modelu nadal wymaga sprawdzenia. `SMARTOFFER_EMBEDDING_DIMENSIONS` pozostaje `verify-before-use` do tej weryfikacji.
- Operator musi utworzyć n8n `HTTP Header Auth` credential dla BFF, a oddzielny dla AI Gateway (`api-key`) i przypisać je do wszystkich węzłów wskazanych w dokumentacji architektury. Żaden Credential ID nie został wymyślony.
- U dostawcy AI Gateway trzeba unieważnić/rotować ujawnione historycznie poświadczenie i skontrolować użycie. Nie twierdzimy, że zostało unieważnione. Historia Git pozostaje bez zmian.
- U właściciela reverse proxy/security groups należy potwierdzić, że żaden publiczny host nie kieruje do PostgREST `/products`, `/rpc/*` ani portu 8080 poza BFF. Testu sieciowego nie wykonano.
- Pozostają inne ryzyka poza P0: publiczny trigger n8n/chat, auth i izolacja sesji czatu, limity i upload `/api/chat`, Quote Engine oraz ewentualne dane handlowe. Nie zmieniano logiki ofert ani modelu PIM.

### Testy wykonane

`frontend/npm.cmd test` — **12/12 testów zaliczonych** na mockach. Obejmują brak/nieprawidłowe auth, ścisłe pola wejścia, limit request body, cap wyników, stałą ścieżkę RPC, HTTPS, DTO allowlist, sanitację błędów i limit rozmiaru odpowiedzi upstream, działającą odpowiedź kontrolowanego search i statyczny brak publicznego Compose port/rewrite oraz bezpośrednich endpointów/kluczy w eksportach n8n.

`npm.cmd run build` podjęto, ale nie uruchomił się, bo zależności nie są zainstalowane (`next` nie znaleziono). Lint, test rzeczywistego PostgREST, n8n, HTTPS, TLS, firewall/security groups, embedding dimension na katalogu ani test u dostawcy nie zostały wykonane. Test statyczny Compose nie dowodzi stanu produkcyjnej infrastruktury.

## 8. Implementacja P1 — role PostgreSQL/PostgREST

Ta sekcja opisuje rezultat prac z listopada. Błędy i ograniczenia wykryte po ponownym sprawdzeniu są w [sekcji 9](#9-ponowny-przegląd--2026-12-07).

**Gałąź:** `codex/p0-containment`. **Aktualizacja P1:** 2026-11-25 (prace rozpoczęto 2026-11-24). **Bazowy commit:** `f234f9a2b4becd5574921b7d068369a8688432bd`; P1 jest niezcommittetą zmianą roboczą. Nic nie wdrożono i nie wykonano migracji na istniejącej bazie.

### Potwierdzone wcześniej w kodzie P0 i naprawione w roboczym P1

- P0 akceptował `POSTGREST_JWT_ROLE` z konfiguracji, a Compose przekazywał PostgREST połączenie utworzone z `DB_USER`. Jeśli były to role uprzywilejowane, poprawnie podpisany token BFF mógł przenieść nadmierną rolę. To potwierdzenie wynika z poprzedniego kodu `frontend/lib/product-search.mjs` i `docker-compose.yml`, nie z testu runtime.
- JWT BFF ma teraz stały `role=smartoffer_search`, `iss=smartoffer-search-bff`, `aud=smartoffer-postgrest`, `iat` i maksymalny 60-sekundowy `exp`; ustawienie `POSTGREST_JWT_ROLE` jest ignorowane. Konfiguracja PostgREST łączy się jako `smartoffer_authenticator`, wystawia wyłącznie schemat `smartoffer_api`, ma cap 10 wierszy, wyłączone OpenAPI/agregaty i pre-request walidujący claims.
- Każdy JWT BFF ma unikalny `jti`; zatwierdzona funkcja zapisuje go w prywatnym ledgerze transakcyjnie, więc ponowne użycie tego samego JWT jest odrzucane. Ledger zawiera tylko JTI i expiry; executor ma minimalne prawa do tej tabeli poza PIM.
- `setup.sql` nie tworzy już publicznego RPC. Migracja P1 zamyka granty tabeli `public.products`, włącza i wymusza RLS, tworzy jedną dozwoloną funkcję `smartoffer_api.match_products` oraz dedykowaną rolę `NOLOGIN smartoffer_search_executor`. Rola JWT `smartoffer_search` nie ma bezpośrednich praw do tabeli; wykonuje tylko kontrolowaną funkcję. Executor ma wyłącznie kolumnowy odczyt SKU, nazwy B2B, opisu producenta, ceny katalogowej i embeddingu; SQL zwraca jawny DTO bez poufnych kolumn, a embedding nie opuszcza funkcji.
- Funkcja wymaga `vector(1536)`, ma stałe `search_path=pg_catalog`, jawne schematy/tabelę/operator, walidację wejścia, cap `LEAST(match_limit,10)` i `statement_timeout=2s`. Nie używa dynamicznego SQL ani `SECURITY DEFINER` z rolą właściciela PIM; jej właścicielem jest osobna rola `NOLOGIN` bez `BYPASSRLS`.
- Importer nie wykonuje już `CREATE EXTENSION`/`CREATE TABLE`, wymaga loginu `smartoffer_migrator_login` bez superuser/createdb/createrole/BYPASSRLS i odrzuca niezgodny schemat przed pobraniem CSV. Tekst embeddingu powstaje z ustalonych pól prezentacyjnych, a allowlista pól technicznych jest obecnie pusta. To świadomie fail-closed, ponieważ importer nadal zapisuje do historycznego układu kolumn i 3072 wymiarów, niezgodnego z `setup.sql`.

### Macierz ról zaproponowana w migracji

| Rola | Odczyt PIM | Wyszukiwanie | Modyfikacja PIM | Administrator |
|---|---|---|---|---|
| `smartoffer_anon` | Nie | Nie | Nie | Nie |
| `smartoffer_search` | Brak bezpośredniego odczytu | Tak, wyłącznie `smartoffer_api.match_products` | Nie | Nie |
| `smartoffer_quote` | Nie przyznano praw w P1 | Nie przyznano operacji w P1 | Nie | Nie |
| `smartoffer_migrator` | Tak, zgodnie z polityką właściciela | Nie dotyczy | Tak, migracyjnie | Nie; NOLOGIN, bez SUPERUSER/BYPASSRLS |
| `smartoffer_admin` | Przez jawne `SET ROLE smartoffer_migrator` | Nie dotyczy | Jak migrator | Ograniczona administracja DB, nie superuser |
| `smartoffer_authenticator` | Nie bezpośrednio | Tylko przełącza się na `anon`/`search` na podstawie JWT | Nie | Nie |
| `smartoffer_search_executor` | Tylko kolumny zatwierdzone, w funkcji | Tylko jako właściciel funkcji | Nie | Nie; NOLOGIN, brak członkostw |
| `smartoffer_migrator_login` | Przez członkostwo migracyjne | Nie dotyczy | Tylko dla importu/migracji | Nie; osobny LOGIN bez praw superuser |

`smartoffer_search_executor` jest dodatkową rolą techniczną potrzebną do bezpiecznego `SECURITY DEFINER`: nie należy do authenticatora ani do żadnej roli JWT. `smartoffer_admin` nie jest rolą PostgreSQL SUPERUSER.

### Zmiany w repozytorium P1

- Zmieniono `migrations/20261124_p1_postgresql_roles.sql`, `setup.sql`, `docker-compose.yml`, `.env.example`, `import_db.py`, `importer_fields.py`, `frontend/lib/product-search.mjs`, `frontend/tests/product-search.test.mjs`, `README.md`, `Instrukcja.md` oraz oba eksporty n8n (te dwa ostatnie zostały zmienione już w P0 i nie były ponownie modyfikowane w P1).
- Dodano `docker-compose.security-test.yml`, syntetyczne fixture SQL i role assertions w `tests/security/`, test HTTP `tests/security/postgrest.integration.test.mjs` oraz syntetyczne testy allowlisty `tests/test_importer_fields.py`.
- Migracja sprawdza jawne pola oraz `public.products.embedding = vector(1536)` i kończy się błędem, jeśli schemat odbiega od przeglądanego `setup.sql`. Hasła nie są zapisane w migracji. Authenticator i login migracyjny wymagają ręcznego ustawienia haseł przez secret manager/administratorów.

### Testy i niewiadome runtime

- `node --test frontend/tests/*.test.mjs` — **13/13 zaliczone** (mocki oraz kontrole kodu/eksportów; dodano kontrolę stałej roli PostgREST i allowlisty schematu).
- `python -m unittest discover -s tests -p 'test_*.py' -v` — **2/2 zaliczone**, syntetyczne poufne i nieznane nagłówki CSV nie trafiają do tekstu embeddingu/parametrów.
- `docker compose -p smartoffer-p1-security -f docker-compose.security-test.yml config --quiet` — konfiguracja YAML poprawna.
- `node --check tests/security/postgrest.integration.test.mjs` i `python -m py_compile importer_fields.py import_db.py` — poprawna składnia.
- Skan wzorców credentiali w obu aktualnych eksportach workflow — **0 dopasowań** dla rozpoznawanych postaci bearer/API key; to heurystyka, nie skan historii Git ani zewnętrznego n8n.
- **Nie wykonano integracji PostgreSQL/PostgREST.** Dostępny Docker CLI nie ma działającego serwera/daemonu; brak lokalnego PostgreSQL/psql. Plik Compose i testy integracyjne są przygotowane, ale przypadki JWT, RLS, grantów, PostgREST, limitów i odpowiedzi SQL mają status `NIEURUCHOMIONE`, nie `zaliczone`.
- Nie sprawdzono realnego schematu, istniejących ról, właścicieli, grantów, polityk, importerów ani n8n poza repozytorium. Nie rotowano credentiali, nie dotykano prawdziwych danych ani usług.

### Pozostałe ryzyko: wielokrotne dozwolone wyszukiwania

Limit SQL/PostgREST wynosi 10 wyników **na jedno żądanie**. Krótkotrwały JWT jest single-use w bazie, ale posiadacz długowiecznego `SMARTOFFER_SEARCH_TOKEN` może wielokrotnie wywoływać dozwolony BFF i otrzymywać nowe JWT. To nie daje bezpośredniego `SELECT` całej tabeli ani pól wewnętrznych, ale może umożliwić stopniowe pobranie dużej części publicznego katalogu. W repo nie ma trwałego limitu wolumenu/zapytań per principal. Nie deklarujemy więc bezwzględnej ochrony przed kumulatywnym scrapingiem. Przed produkcją wymagane są tożsamości/quota per principal oraz trwałe limity backendowe i DB, z progami wybranymi po pomiarze legalnego ruchu.

### Wymagane ręcznie przed zastosowaniem

1. Na bezpiecznej kopii potwierdzić kolumny, typ wektora, extension schema, role/membership, ACL, właścicieli i polityki RLS. Migracja resetuje ACL tabeli `public.products`, a przy nieznanej polityce RLS przerwie się; inne aplikacje korzystające z poprzednich grantów mogą utracić dostęp.
2. Utworzyć backup i zachować eksport poprzednich ACL/polityk/role przed migracją. Migracja resetuje ACL tabeli `products`, zastępuje wyłącznie własne nazwane polityki P1 i przerywa się przy nieznanych istniejących politykach RLS. Jest transakcyjna przy błędzie, ale po zatwierdzeniu nie ma automatycznego rollbacku: wycofanie wymaga przywrócenia backupu lub osobnej, opartej na zapisanym stanie migracji korygującej.
3. Wykonać migrację z zaufanej roli bootstrap na kopii, ustawić hasło authenticatora i migratora poza repozytorium, skonfigurować bezpieczne URL-safe hasło w `PGRST_DB_URI`, uruchomić Compose testowy i `node --test tests/security/postgrest.integration.test.mjs`.
4. Sprawdzić, że aktywne runtime używa oddzielnego PostgREST URL HTTPS, poprawnego secret managera i że żaden reverse proxy ani publiczny DNS nie wystawia PostgREST. Zewnętrzne n8n nie zostało dotknięte.

P1 jest przygotowane do przeglądu kodu, ale kryterium rzeczywistych testów integracyjnych nie jest spełnione w tym środowisku. Nie oznaczamy migracji ani runtime jako wdrożonych.

## 9. Ponowny przegląd — 2026-12-07

Właściciel potwierdził, że SmartOffer był hostowany w przeszłości i obecnie do dyspozycji jest kopia repozytorium. Przegląd dotyczy gałęzi `codex/p0-containment`, bazowego commita `f234f9a2b4becd5574921b7d068369a8688432bd` oraz niezapisanych w historii zmian P0/P1. Wśród sprawdzonych plików nie znaleziono eksportu CSV PIM ani zrzutu bazy. Dostęp do dawnych kont i danych jest niewiadomą. Pierwsze uruchomienie powinno użyć nowej bazy syntetycznej.

| Ustalenie | Dowód i wpływ | Warunek zamknięcia |
|---|---|---|
| **P1, High — kolejne funkcje mogą domyślnie otrzymać `PUBLIC EXECUTE`** | `migrations/20261124_p1_postgresql_roles.sql:403` odwołuje uprawnienie domyślne tylko w konkretnym schemacie. PostgreSQL domyślnie nadaje je globalnie, a odwołanie per schemat go nie usuwa. Istniejące funkcje mają jawne odwołania. Problem dotyczy przyszłych funkcji i podważa założenie o domyślnym zamknięciu API. [Dokumentacja PostgreSQL 15](https://www.postgresql.org/docs/15/sql-alterdefaultprivileges.html). | Ustawić globalne default ACL dla dedykowanych ról tworzących funkcje w tej bazie. Zachować jawne granty pojedynczych zatwierdzonych RPC i uruchomić `tests/security/04_test_default_privileges.sql` dla obu ról. |
| **P1, Medium — SQL nie waliduje wymiaru argumentu RPC** | `migrations/20261124_p1_postgresql_roles.sql:250` deklaruje argument `vector(1536)`, a ciało sprawdza jego brak. PostgreSQL pomija modyfikator typu przy deklaracji funkcji. BFF sprawdza wymiar odpowiedzi embeddingowej i dopuszcza konfigurację 1536 lub 3072. [CREATE FUNCTION](https://www.postgresql.org/docs/15/sql-createfunction.html), [funkcje pgvector](https://github.com/pgvector/pgvector#vector-functions). | Dodać kontrolę wymiaru przed rankingiem, wyrównać konfigurację BFF z kontraktem katalogu i sprawdzić odmowę dla wektora o innym wymiarze także przy pustej tabeli. |
| **P1, High dla bazy z odzysku — audyt uprawnień jest niepełny** | Pętla odwołań ACL w `migrations/20261124_p1_postgresql_roles.sql:155` enumeruje granty tabelowe z `pg_class.relacl`. Jawny revoke obejmuje wymienione role. Osobne granty kolumnowe nieznanych historycznych ról mogą nie zostać wykryte przez tę pętlę. Efekt zależy także od RLS i innych obiektów w odzyskanej bazie. [REVOKE w PostgreSQL 15](https://www.postgresql.org/docs/15/sql-revoke.html). | Uruchomić migrację na czystej bazie. Zanim zostanie użyta z odzyskanymi danymi, sprawdzić ACL tabel i kolumn, widoki, procedury, właścicieli, role oraz skuteczne uprawnienia. Testy odmowy muszą rozróżniać odmowę od awarii 5xx i osobno sprawdzać limit SQL oraz limit HTTP. |
| **High — brak uruchomienia od czystej instalacji** | Główny `docker-compose.yml` oczekuje konta authenticatora i prywatnego adresu HTTPS, których sam nie przygotowuje. `setup.sql` i importer mają inne kolumny. Importer kończy się przed pobraniem danych przy schemacie z repozytorium. | Skrypt lub instrukcja odtwarza bazę, role i usługi od zera. Jeden przepływ od API przez wyszukiwanie do DTO działa z syntetycznym katalogiem i kontrolowanym źródłem embeddingów. |
| **High przed publikacją — czat i n8n mają osobne drogi dostępu** | `frontend/app/api/chat/route.ts:14` parsuje multipart bez własnego limitu rozmiaru, wysyła żądanie do n8n bez poświadczenia usługi i zwraca szczegóły jego błędów. W `wegotit_workflow.json:390` webhook nie ma ustawionej autoryzacji, a drugi trigger czatu ma `public: true`. W roboczych eksportach trzy węzły wyszukiwania mają adres zastępczy i wymagają przypisania Credentials. | Przepływ w pilotażu ma jedno wejście, uwierzytelniony backend, limity, izolację sesji i bezpieczne błędy. Zweryfikować konfigurację po imporcie w docelowej instancji, jeśli n8n zostanie wybrany. |
| **High przed ofertowaniem — wartości handlowe wynikają z tekstu modelu** | `frontend/components/chat-panel.tsx:96` parsuje ofertę z tekstu, sumuje odczytane ceny i nalicza stałe 23% w wierszach 131–132. Brakuje serwerowego potwierdzenia wartości. | Pilotaż zaczyna się od wyszukiwania. Oferty można udostępnić po wdrożeniu weryfikacji SKU, ceny, ilości, jednostki i reguły VAT po stronie serwera. |
| **Medium przed wydaniem — bieżące środowisko nie odtwarza wyniku testów** | Na lokalnym Node 20.9.0 przechodzi 10 testów wyszukiwania, a plik `p0-boundary.test.mjs` zatrzymuje się przed wykonaniem trzech testów, ponieważ `import.meta.dirname` jest niedostępne. CI i obraz używają linii Node 20, która zakończyła wsparcie. [Cykl wydań Node.js](https://nodejs.org/en/about/previous-releases). | Wybrać wspieraną linię LTS i ujednolicić lokalne uruchomienie, obraz oraz CI. Przy czystej instalacji wykonać testy i build. |

W tej sesji dwa testy allowlisty importera przeszły. Oba pliki Compose przeszły walidację konfiguracji z przykładowym środowiskiem. Usługa Docker na hoście jest zatrzymana, a klient nie łączy się z daemonem, więc migracji i testów PostgreSQL/PostgREST nadal nie wykonano. Testy wyszukiwania działają na atrapach usług. Szczegóły hostingu, odtworzenie backupu, użycie prawdziwego PIM, n8n i gateway wymagają weryfikacji w późniejszym środowisku.

Do kolejnego etapu potrzebna będzie decyzja, czy odnaleziony eksport PIM jest dostępny i dopuszczony do testów oraz czy pilotaż obejmuje czat. Te decyzje można podjąć po starcie syntetycznego stosu. Jeśli właściciel nadal kontroluje historyczne konta, należy sprawdzić odwołanie ujawnionego klucza i użyć osobnych nowych poświadczeń dla przyszłych środowisk.

## 10. Weryfikacja działającego demonstratora

Docker Desktop uruchomiono lokalnie. P1 sprawdzono na wyizolowanym PostgreSQL 15.20 z pgvector i PostgREST 16.5. Zmiany odwołują globalne domyślne `EXECUTE` dla dedykowanych ról migracyjnych w tej bazie, obejmują istniejące granty kolumnowe katalogu i sprawdzają wymiar wektora jawnie w SQL. Reguła pojedynczego użycia JWT obejmuje zarówno wyszukiwanie tekstowe, jak i wektorowe.

| Sprawdzenie | Wynik |
|---|---|
| Czysty start syntetycznego katalogu przez Compose oraz build Next.js 16.5.0 na Node 24 | Przeszły. Uruchomiono bazę z 8 produktami, PostgREST i aplikację pod `127.0.0.1:3100`. |
| SQL i HTTP PostgREST | Asercje SQL przeszły. **10/10** testów HTTP przeszło, w tym brak dostępu do tabel, sprawdzanie JWT, limit i równoległy replay. Osobny test SQL potwierdził cap 10 przed limitem PostgREST. |
| Przepływ aplikacji na żywym katalogu | **5/5**. Wyszukiwanie i twarde filtry, ponowne użycie kryteriów w rozmowie, wybór wyniku, reset i izolacja sesji, oferta z ceną i VAT katalogu, odmowa ujawnienia marży, odrzucanie obcego originu oraz limity. |
| Jednostkowe i statyczne | **13/13** JS i **2/2** Python. Usunięto zależność testów P0 od `import.meta.dirname`. |
| Kontrola stylu | ESLint przeszedł na Node 24. Prettier zgłosił różnice w 83 plikach w kopii roboczej. W CI raportuje je bez blokowania builda oraz testów integracyjnych. |
| Audyt zależności npm po aktualizacji Next.js | W zależnościach sklasyfikowanych jako produkcyjne pozostało 5 zgłoszeń, w tym 4 wysokie. Przed pilotażem sprawdzić ich zakres w obrazie runtime, zaktualizować zależności i ponowić audyt. |

Wariant demonstracyjny używa reguł i słownika dopasowanego do małego syntetycznego katalogu. Nie zmierzono jakości dla dużego katalogu ani skuteczności Jev. Sesje przetrwają kolejne żądania tej samej przeglądarki do wygaśnięcia, a restart procesu je usuwa. Limity są lokalne dla procesu. Pozostaje weryfikacja HTTPS, tożsamości testerów i wspólnych limitów dla wielu replik oraz odzyskiwania danych w docelowym środowisku. [Konfiguracja pilotażu i kryteria](SMARTOFFER_SECURITY_ARCHITECTURE.md#15-wersja-demonstracyjna-i-przeniesienie-do-chmury)

## 11. Logowanie testerów i Jev

Dodano logowanie z ograniczeniem prób, ciasteczkiem HttpOnly i sesjami w PostgreSQL. Backend wybiera rozmowę na podstawie aktywnej sesji konta. Próba wskazania innego konta w parametrach jest odrzucana. Wygasłe tokeny są niedostępne, a wylogowanie usuwa token z magazynu. Dane rozmowy i liczniki mają niezależną rolę SQL bez dostępu do katalogu. Osobne asercje sprawdzają oba kierunki izolacji uprawnień. Konta demonstracyjne mają flagę `local_only`.

Przeszło **17 testów JS** i **2 testy importera**, **6 testów HTTP demonstratora**, **10 testów HTTP PostgREST** oraz osobny test restartu frontendu i dezaktywacji konta. Ten ostatni sprawdził historię po restarcie i odmowę dostępu po dezaktywacji. Asercje SQL potwierdziły rozdział ról magazynu sesji i wyszukiwarki. Build obrazu Next.js przeszedł na Node 24.

Jev został podłączony przez HTTP API w trybie obserwacji. Serwer sprawdza poprawność etykiety, rozmiar odpowiedzi i limit czasu. Porównanie następuje po odpowiedzi aplikacji i zwraca jedynie metryki w logu. Cztery testy z atrapą API przeszły. Nie wykonano wywołań rzeczywistego API bez klucza TypeSafe, więc skuteczność modelu i połączenie z dostawcą pozostają do sprawdzenia. Przygotowano skrypt z 12 syntetycznymi przykładami.

Audyt npm dla zależności produkcyjnych po aktualizacji zgłosił **0 podatności** w aktualnym zestawie danych npm. Kontrola została dodana do CI. Wynik nie obejmuje obrazu systemu operacyjnego, konfiguracji chmury ani pakietów deweloperskich.

## 12. Rozmowa na podstawie potrzeby klienta

Wersja lokalna przyjmuje opis zadania, zapamiętuje uzgodnione filtry i obsługuje odwołania do wyników poprzedniej odpowiedzi. W teście HTTP scenariusz remontu balkonu przeszedł od pytania uzupełniającego przez zawężenie budżetu do obliczenia szkicu oferty z bazy. Czat odmówił potwierdzenia certyfikatu, którego brakowało w danych katalogowych. Przeszło 22 testy JS i 7 testów integracyjnych lokalnego demo oraz build frontendu. Wyniki dotyczą syntetycznego katalogu.

W kolejnym przeglądzie potwierdzono regresję funkcjonalną. Parser reguł sam decydował o brzmieniu odpowiedzi, a opcjonalny model tylko klasyfikował wybrane wiadomości. Tryb `advisor` przekazuje bieżącą wypowiedź i obie strony historii do lokalnego modelu. Sugestie operacji są ograniczone kontraktem i wykonywane wyłącznie po walidacji backendu. Przeszło 27 testów JS, 7 testów demo z regułami i 10 testów izolowanego PostgREST. Test HTTP nowej ścieżki z atrapą modelu i rzeczywistą bazą potwierdził przekazanie obu stron rozmowy i użycie filtra budżetu. Sprawdzono też HTTP 503 bez modelu. Test dialogu z rzeczywistym Qwen pozostaje niewykonany. Pobieranie wag i obrazu zwracało przekroczenia czasu lub ponawiało segmenty. [Konfiguracja i granice zaufania](SMARTOFFER_SECURITY_ARCHITECTURE.md#16-rozmowa-zaczynająca-się-od-potrzeby-klienta)

**Weryfikacja runtime 2026-12-07.** Po sprawdzeniu SHA-256 wagi Qwen3 4B Instruct skopiowano do wolumenu Docker montowanego tylko do odczytu. Do uruchomienia użyto lokalnego obrazu z oficjalnym, zweryfikowanym pakietem llama.cpp b13024 na Debianie po przerwanym pobieraniu gotowego obrazu. Test `tests/demo.advisor.integration.test.mjs` z rzeczywistym modelem i syntetyczną bazą przeszedł. Trzy wiadomości po polsku trwały łącznie około 102 s. Rozmowa zaczęła się od celu remontu, a ostatnie zapytanie odwołało się do wcześniejszego opisu i zwróciło właściwy produkt w granicy budżetu. Test potwierdził zapis obu stron rozmowy. Szersze pomiary trafności i czasu odpowiedzi pozostają do wykonania.

**Weryfikacja 2026-12-08.** W testowym PostgreSQL zasiano poufną notatkę zarządu. Próba odczytu wykonana jako rola obsługująca funkcje katalogu dostała odmowę. PostgREST odrzucił wskazanie kolumny w wyniku. Wyszukanie słowa obecnego wyłącznie w notatce zwróciło pustą listę. Test adaptera modelu i testy importera potwierdziły pominięcie pola. [Asercje SQL](../tests/security/09_assert_management_notes.sql) · [Test PostgREST](../tests/security/postgrest.integration.test.mjs)

