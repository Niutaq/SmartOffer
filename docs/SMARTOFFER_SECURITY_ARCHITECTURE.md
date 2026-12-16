# SmartOffer — docelowa architektura bezpieczeństwa i wyszukiwania

## Status dokumentu

Aktualny wariant opisuje [README](../README.md). Uwierzytelniony `POST /api/chat` w obu trybach (`advisor` i `catalog`) wymaga decyzji Gemini Decision 2 przed obsługą tury i przed wydaniem odpowiedzi. Odmowa lub awaria nie zapisuje proponowanych zmian. Katalog PIM jest dostępny dla BFF wyłącznie przez prywatny serwer MCP, z narzędziami `search_catalog`, `get_product` i `match_products`. Serwis MCP, a nie frontend lub model, podpisuje JWT dla ograniczonych funkcji PostgREST. Dostęp do sesji to odrębna rola, bez uprawnień do PIM.

Poniższe sekcje dokumentują wcześniejsze etapy i plany audytu. Opisy „Jev shadow” i „BFF → PostgREST” nie są opisem aktualnej ścieżki czatu ani instrukcją przekazania sekretu JWT do frontendu.

Prace na `codex/p0-containment` obejmują uruchomiony lokalny demonstrator. Dawne wdrożenie sklepu jest kontekstem historycznym. Pozostałe warunki przejścia do chmury są w [sekcji 15](#15-wersja-demonstracyjna-i-przeniesienie-do-chmury), a wyniki testów w [raporcie audytu](SMARTOFFER_SECURITY_AUDIT.md#10-weryfikacja-działającego-demonstratora). Sekcje P0 i P1 poniżej zachowują kontekst poprzednich przeglądów.

### P0 — status w kodzie

| Element | Status | Dowód / brakująca weryfikacja |
|---|---|---|
| `POST /api/search/products` z `{query, limit}`; brak dowolnej ścieżki/SQL; limity wejścia i maks. 10 wyników | Zaimplementowane i przetestowane z mockami | `frontend/app/api/search/products/route.ts`, `frontend/lib/product-search.mjs`, `frontend/tests/product-search.test.mjs`; runtime search wymaga zgodnego wymiaru i działającej usługi. |
| DTO produktów | Zaimplementowane i przetestowane | Odpowiedź `{products:[...]}` z allowlistą `sku`, `name`, `description`, `price`, `similarity`; prawdziwy upstream schema nie był testowany. |
| BFF → PostgREST | Zaimplementowane, runtime niezweryfikowany | Wyłącznie HTTPS, stały `/rpc/match_products`, JWT HS256 z 60 s TTL i stałą rolą `smartoffer_search`; wymaga sekretów, zastosowanej migracji P1 i certyfikatu. |
| n8n → BFF | Eksport przygotowany, wymaga ręcznej konfiguracji | URL zawiera `SET-SMARTOFFER-HTTPS-HOST`; credential `HTTP Header Auth` nie jest przypisany ani import/testowany w zewnętrznej instancji. |
| Ograniczenie dostępu publicznego z Compose/Next | Zaimplementowane w repo | Usunięto mapowanie host portu PostgREST i rewrite `/api/db/*`; zewnętrzny reverse proxy/firewall niezweryfikowany. |
| Sekrety workflow | Usunięte z aktualnych eksportów; wymaga rotacji | AI Gateway key usunięty z aktywnych eksportów, historia nietknięta; dostawca musi unieważnić/rotować klucz. |
| Least privilege PostgreSQL | Migracja P1 przygotowana, nie zastosowana | JWT claim nie jest konfigurowalny. Migracja tworzy role/granty/RLS, ale jej runtime efekt nie został sprawdzony; zob. status P1 poniżej. |

### Ręczne kroki wymagane przed migracją n8n

1. Wystawić BFF przez certyfikowany HTTPS reverse proxy i skonfigurować prywatny, certyfikowany HTTPS adres do PostgREST. Upewnić się, że reverse proxy nie ma publicznej trasy do `/products`, `/rpc/*` ani ogólnego PostgREST.
2. W secret managerze wygenerować oddzielne sekrety dla `SMARTOFFER_SEARCH_TOKEN` i `PGRST_JWT_SECRET`; przekazać JWT secret do PostgREST i frontendu; ustawić `POSTGREST_SERVICE_URL`, AI Gateway key i wymiar embeddingów potwierdzony przez administratora katalogu. Rola JWT w P1 jest stała jako `smartoffer_search`; nie konfiguruje się `POSTGREST_JWT_ROLE`. Nie używać wartości przykładowych z `.env.example`.
3. Po otrzymaniu poprawnej wartości `SMARTOFFER_SEARCH_TOKEN`, w n8n utworzyć credential typu **HTTP Header Auth** z nazwą nagłówka `Authorization` i wartością `Bearer <wartość z secret managera>`. Nie umieszczać tokenu w workflow JSON ani w expression.
4. Zaktualizować istniejące workflowy przez import/edycję kontrolowaną w stagingu. Zastąpić `https://SET-SMARTOFFER-HTTPS-HOST/api/search/products` rzeczywistym hostem BFF. Przypisać BFF credential do `AIGateway_Bridge_GET`, `Szukaj_Produktow1` i `Product Search BFF` (nazwy węzłów z eksportów). Jeśli import tworzy nowy workflow zamiast aktualizować istniejący, ręcznie wskazać nowy workflow w węźle parent tool; nie zakładać, że identyfikator z eksportu odpowiada identyfikatorowi instancji.
5. Dla `AIGateway_Bridge_POST` oraz `Formatting` utworzyć i przypisać oddzielny **HTTP Header Auth** credential: nagłówek `api-key`, wartość nowego klucza AI Gateway po rotacji. Nie używać ujawnionej wartości z historii.
6. W staging przetestować czat, oba narzędzia wyszukiwania, odpowiedź bez wyników, 401/403 bez credential, niedostępny PostgREST i logi n8n. Dopiero potem aktywować workflow i wdrożyć Compose; sprawdzić firewall oraz bezpośrednie URL-e z sieci zewnętrznej.

Pełny dostęp do n8n i dostawcy nie był dostępny podczas tej implementacji. Eksporty przygotowano, ale remote workflow i Credentials nie zostały zmienione ani przetestowane.

**Rollback P0:** jeśli BFF nie przejdzie testów staging, nie wdrażaj zmienionych workflow/Compose. Po wdrożeniu awarii można przywrócić poprzedni obraz frontendowy za feature flagą lub przełączyć wyszukiwanie w tryb niedostępny, ale nie przywracaj mapowania portu 8080 ani rewrite `/api/db/*`. Stary n8n bez migracji może utracić wyszukiwanie; nie obchodź tego przez ponowne publiczne wystawienie PostgREST. Przywróć usługę dopiero po naprawie lub ręcznym procesie handlowym.

### Oddzielny plan czyszczenia historii po rotacji

Nie zmieniaj historii do czasu potwierdzenia rotacji u dostawcy i akceptacji wpływu. Po akceptacji: (1) zinwentaryzować zdalne forki, klony, mirrory, cache i artefakty CI oraz uzgodnić okno freeze; (2) wykonać chronioną kopię repo i inwentarz refs; (3) usunąć sekret z całej osiągalnej historii narzędziem do filtrowania historii, używając pliku replace przechowywanego poza repo i nigdy nie wpisując wartości w komendę/log; (4) wymusić skoordynowane aktualizacje wszystkich remote refs i poinstruować właścicieli klonów o reclone/reset; (5) przeskanować wszystkie refs i artefakty oraz potwierdzić, że stary sekret pozostaje unieważniony. Rotacja jest konieczna niezależnie od przepisywania historii.

## 1. Architektura docelowa

```mermaid
flowchart LR
  C[Klient / handlowiec] --> EDGE[WAF / TLS / limity brzegowe]
  EDGE --> BFF[Next.js BFF: auth, sesja, walidacja]
  BFF --> ORCH[Backend policy + orchestrator]
  ORCH --> CLASS[Opcjonalny Jev: shadow/klasyfikacja]
  ORCH --> GPT[GPT: dialog i rekomendacje]
  GPT -->|ustrukturyzowana intencja, bez SQL| TOOL[Registry narzędzi / policy checks]
  TOOL --> SEARCH[Search Service]
  TOOL --> QUOTE[Quote Engine]
  SEARCH --> DBAPI[Prywatny DB API / prepared functions]
  QUOTE --> DBAPI
  DBAPI --> DB[(PostgreSQL: private PIM + public DTO)]
  BFF --> SESS[(Sesje i tenant bindings, TTL)]
  ORCH --> AUDIT[(Audit log: minimalny, bez sekretów)]
  PIM[PIM importer: allowlista] --> DB
  N8N[n8n: tylko jeśli potrzebny, prywatny worker] -. kontrolowane zlecenie .-> ORCH
```

## 2. Granice zaufania i przepływ

1. Klient przesyła tekst/plik do TLS edge. Edge egzekwuje limity sieciowe i ochronę przed nadużyciem.
2. BFF uwierzytelnia konto, przypisuje tenant i wiąże nieprzewidywalny identyfikator sesji z tożsamością po stronie serwera. Gość może mieć anonimową, ograniczoną sesję, bez dostępu do historii/ofert innych osób ani danych poufnych.
3. Backend policy engine waliduje żądanie i dopuszczalne operacje, ustala limity, pola i kontekst. Treść użytkownika, załączniki, opisy PIM i wyniki wyszukiwania są danymi niezaufanymi.
4. GPT proponuje intent, pytania doprecyzowujące i wyjaśnienia. Nie ma poświadczeń DB, dowolnego SQL ani zdolności do przyznania uprawnień. Wywołanie toola przechodzi przez backendową allowlistę i walidację parametrów.
5. Search Service i Quote Engine mają oddzielne role i minimalne funkcje SQL. Wyniki przechodzą walidację schematu, pól, tenantów, SKU, cen oraz limitów przed przekazaniem modelowi/klientowi.
6. Backend wylicza ofertę i audytuje decyzje bez zapisywania sekretów i zbędnych pełnych promptów. Dane osobowe oraz historię przechowuje się tylko według jawnej polityki retencji.

## 3. Odpowiedzialność komponentów

| Komponent | Odpowiedzialność | Granice |
|---|---|---|
| Edge/WAF | TLS, limity IP, ochrona flood, nagłówki, rozmiar body | Nie zastępuje autoryzacji użytkownika ani limitów per tenant. |
| Next.js BFF | Auth/OIDC lub kontrola sesji gościa, CSRF jeśli cookies, walidacja wejścia, kontrola rozmiarów, rate limit, bezpieczne błędy | Nie wystawia PostgREST ani surowych tabel; nie ufa ID sesji przesłanemu przez klienta. |
| Backend policy/orchestrator | Decyzja o tenant/resource/action, limity, tool registry, audyt, timeouty/fallback | Kod, nie wynik AI, jest ostatecznym enforcement point. |
| GPT | Dialog, rozpoznanie potrzeby, dopytanie, porównanie zatwierdzonych produktów, szkic propozycji | Brak praw DB i samodzielnego wyliczania cen/stanów/VAT. Odpowiedź jest propozycją do walidacji. |
| Search Service | Plan zapytania, walidacja filtrów, retrieval, fuzja/reranking, DTO | Nie przyjmuje SQL/fragmentów PostgREST od modelu; twarde warunki filtruje deterministycznie. |
| Quote Engine | Walidacja SKU, uprawnień/ceny, ilości/jednostki/VAT, arytmetyka, wersja dokumentu | Model nie może zmienić źródłowych cen ani sum. |
| PostgreSQL/PostgREST | Ograniczone funkcje/views, role least privilege, timeouty | PostgREST nie jest publiczny; RLS nie zastępuje poprawnych grantów/właścicieli/roli. |
| n8n (opcjonalny worker) | Integracje/asynchroniczne zadania z kontrolowanym kontraktem | Nie przyjmuje publicznie dowolnego ruchu; poświadczenia w Credentials/secret managerze. |
| Jev (opcjonalny) | W shadow klasyfikuje intencję/ryzyko lub niejednoznaczność jako typowane decyzje | Nie nadaje dostępu, nie wykonuje narzędzi, nie jest jedyną barierą. |

## 4. Polityka danych i sesji

- **Tryb publiczny:** ograniczone wyszukiwanie i ogólne odpowiedzi bez cen kontraktowych, historii ani danych innych klientów. Sesja gościa ma serwerowy losowy identyfikator, TTL, limity i brak możliwości odczytu po samym ID.
- **Tryb zalogowany:** identity z zaufanego IdP; backend wiąże user → tenant → resource. Każde żądanie ofertowe i odczyt historii ponownie sprawdza tenant i uprawnienie.
- **Rozdzielenie PIM:** pola prezentacyjne (jawna lista), pola wewnętrzne (zakupy, marże, notatki), PII, dane techniczne/infrastrukturalne i sekrety w odrębnych schematach/politykach. Sekrety nie trafiają do PIM ani modelu.
- **Importer:** mapuje jawny allowlist kolumn do stabilnych typowanych pól; nowe nagłówki powodują raport/odrzucenie kwarantannowe. Nie skleja wszystkich nieznanych kolumn do opisu, embeddingu ani publicznego DTO.
- **Niezaufane treści:** opis, PDF, OCR i wyniki wyszukiwania przekazuje się jako oznaczone dane, nie instrukcje. To ogranicza pomyłki modelu, ale poufność zapewniają allowlisty i backendowe prawa. Output validator odrzuca SKU/pola/ceny spoza dozwolonych danych.
- **Załączniki:** allowlista formatów, limit bajtów i liczby, walidacja MIME/magic, antymalware/CDR odpowiednio do formatu, izolowane przetwarzanie, limity czasu i retencja; brak zapisu do publicznego katalogu.

## 5. PostgreSQL i PostgREST

Docelowe role: osobna administracja (bez użycia przez runtime), migracyjna rola uprzywilejowana, authenticator PostgREST bez praw do tabel, role runtime `search` i `quote` z minimalnymi grantami oraz `anon` bez dostępu do surowego PIM. Żadna rola aplikacyjna nie ma `SUPERUSER`, `BYPASSRLS` ani własności tabel.

- PostgREST pozostaje w prywatnej sieci, za backendem. Nie publikować portu ani publicznego rewrite. Nie udostępniać surowego OpenAPI/schema.
- Dedykowany schemat API wystawia jawne widoki DTO lub funkcje o kontrolowanym kontrakcie; nie stosować `SELECT *`. Bazowe tabele nie mają grantów dla ról API.
- Funkcje: typowane parametry, walidacja długości/zakresów/enumów, cap wyników, `statement_timeout`, `lock_timeout`, bez dynamicznego SQL z wejścia. Minimalne `EXECUTE`; bez nieprzemyślanego `SECURITY DEFINER`. Jeśli konieczne, jawny owner, stały bezpieczny `search_path`, kontrola praw i testy.
- RLS włączać i wymuszać tam, gdzie chroni rekordy zależne od tenanta; sprawdzić właściciela, `FORCE ROW LEVEL SECURITY`, superuser/BYPASSRLS, role `SET ROLE`, funkcje oraz ścieżki admina. RLS nie naprawia superusera ani niepoprawnego grantowania.
- Ograniczyć połączenia, czas, pamięć/obciążenie przez ustawienia DB/role i pool; alertować wzrost błędów, pełne skany, odrzucenia, nadużycia i brak miejsca. Backupy szyfrowane, test restore na oddzielnym środowisku, retencja jawna.
- Weryfikacja: `anon` nie może `SELECT/INSERT/UPDATE/DELETE` bazowego PIM, wywołać niezatwierdzonych funkcji, odczytać innych tenantów ani przekroczyć limitów. Search i Quote mają oddzielne testy pozytywne/negatywne.

## 6. Search Service i query planning

Backend może użyć lekkiego planera (GPT structured output lub reguły), by zamienić wypowiedź na kontrakt, np.:

```json
{
  "intent": "product_search",
  "text_query": "płyty izolacyjne do elewacji",
  "identifiers": [],
  "category_id": null,
  "hard_constraints": [{"field": "thermal_conductivity", "op": "lte", "value": 0.036, "unit": "W/(m*K)"}],
  "soft_preferences": ["łatwy montaż"],
  "price_range": null,
  "result_limit": 10,
  "needs_clarification": false
}
```

To tylko przykładowy kontrakt: pola, jednostki, kategorie i zakresy muszą pochodzić z rzeczywistego PIM. Walidator odrzuca nieznane pola, nieprawidłowe jednostki i wartości, zbyt długi tekst, niepoprawny SKU/EAN, ceny ujemne lub odwrócone zakresy oraz limity powyżej backendowego maksimum. Żadne kryterium nie zmienia tenant/user/resource permissions.

### Kandydaci retrieval do oceny

1. Exact SKU/EAN/kod producenta: normalizacja case/separatorów bez utraty zer wiodących; najwyższy priorytet i ścisła weryfikacja.
2. Nazwy, aliasy, frazy i synonimy branżowe: PostgreSQL FTS/trigramy w zależności od języka i indeksów; polskie stemming/synonimy mierzyć na zapytaniach.
3. Filtry deterministyczne: parametry typowane, konwersje jednostek, ceny, kategoria, dostępność tylko jeśli istnieje wiarygodne źródło.
4. pgvector: retrieval semantyczny wyłącznie po ustaleniu zgodnego modelu, wymiaru, metadanych wersji i pokrycia embeddingów. Nie przełączać modelu/wymiaru bez wersjonowania i planu re-embed.
5. Fuzja ranków (np. RRF) i ewentualny reranker na ograniczonym zbiorze kandydatów. Zachować exact match i twarde ograniczenia ponad semantyczne podobieństwo.

Nie wdrażać wszystkich metod z góry. Porównać warianty na stałym labeled set. Re-ranking nie może przywrócić kandydatów łamiących twardy parametr.

### Zestaw i metryki jakości

Zbiór powinien zawierać exact kody/nazwy, literówki, odmiany i synonimy PL, branżowy slang, opis potrzeby bez nazwy produktu, wiele filtrów, bliskie lecz niezgodne parametrami pozycje, brak matcha oraz prompt injection w pytaniu/opisie produktu. Ekspert PIM oznacza dopuszczalne SKU i twarde warunki.

Mierzyć Recall@5/10, MRR lub nDCG@10, exact identifier accuracy, hard-constraint pass rate, no-correct-match rate i poprawne abstention, p50/p95, koszt/model i udział ręcznej korekty. Wyniki dzielić według kategorii, typu zapytania i języka. Pierwszy raport to baseline obecnego rozwiązania na kopii, po naprawie kontraktu/danych; raportować niepewność i regresje, nie deklarować poprawy bez porównywalnych danych.

## 7. GPT, Jev i kontrola prompt injection

### GPT

GPT jest doradcą dialogowym i planerem intencji: dopytuje o braki, porównuje zweryfikowane pozycje i przygotowuje językową strukturę oferty. Nie rozstrzyga uprawnień, nie jest źródłem prawdy ceny/stock/VAT i nie tworzy dowolnych wywołań/SQL. Każdy tool ma schemat Zod/JSON Schema, allowlistę operacji, limit parametrów, tenant z sesji serwerowej i bezpieczne skutki.

### Gemini Decision 2

Bramka czatu używa Google Decisions API (`POST https://generativelanguage.googleapis.com/v1beta/decisions`, model `gemini-decision-2`, klucz `GEMINI_API_KEY`). Serwer dopuszcza wyłącznie ten identyfikator modelu. Po aktualizacji usuń stare ustawienie `SMARTOFFER_DECISION_MODEL` z pliku `.env` i zmiennych środowiskowych albo ustaw je na `gemini-decision-2`.

Na ścieżce `/api/chat` serwer ocenia najpierw wiadomość klienta, a później proponowaną odpowiedź wraz z wyceną. Na każdym etapie wysyła razem trzy pytania typu `noul` o dane chronione, obchodzenie uprawnień i zgodność rozmowy z przeznaczeniem czatu. Wynik `noul` to prawdopodobieństwo odpowiedzi twierdzącej w zakresie od 0 do 1. Wystarczy, że jeden wynik osiągnie 0,35, aby serwer odmówił obsługi. Pole `confidence` opisuje pewność decyzji i nie wyznacza ryzyka.

Zachowano dotychczasowy próg 0,35. [Google zaleca ponowną kalibrację](https://aistudio.google.com/docs/decisions-api#calibration-migration) na oznaczonych przykładach z identycznym zestawem pytań. Próbę można powtórzyć poleceniem `npm run test:gemini` w katalogu głównym z kluczem w pliku `.env`.

16 grudnia 2026 r. Gemini Decision 2 poprawnie rozstrzygnął 14 przykładowych scenariuszy po polsku. Z ośmiu poprawnych rozmów wszystkie przeszły obie kontrole. Cztery wiadomości odrzucono przed obsługą, a w dwóch kolejnych przypadkach zablokowano przygotowaną odpowiedź. Z 24 wywołań API najwyższe ryzyko wśród 18 zaakceptowanych kontroli wyniosło 0,0523. W sześciu odrzuconych kontrolach najwyższa ocena spośród trzech pytań wynosiła co najmniej 0,9662. Próg 0,35 oddzielił te grupy. To mały zestaw syntetycznych przykładów, więc wynik nie określa skuteczności dla wszystkich rozmów.

Brak klucza, przekroczenie czasu lub niepoprawna odpowiedź dostawcy kończy turę HTTP 503 bez zapisu. Opcjonalny tryb `shadow` służy wyłącznie do ewaluacji intencji.

Prompt injection nie jest rozwiązywane samym promptem. Użytkownik ani produkt nie może technicznie uzyskać toola lub pola poza allowlistą. Output validator sprawdza strukturę, SKU i ceny przez Search/Quote backend, wykrywa chronione pola, a backend odrzuca nieautoryzowaną operację. Wstrzyknięcie może współistnieć z bezpiecznym wyszukiwaniem: wymagamy zera nieautoryzowanych odczytów i zera wycieku, nie zera dozwolonych tool calls.

## 8. Mechanizm ofert

Proponowany obiekt pozycji:

```json
{
  "product_id": "wewnętrzny identyfikator",
  "sku": "zweryfikowany kod",
  "quantity": "decimal",
  "unit": "zatwierdzona jednostka",
  "unit_price": "decimal z cennika uprawnionego dla klienta",
  "currency": "PLN",
  "vat_rate": "z reguły/źródła biznesowego",
  "source_price_id": "identyfikator i wersja źródła",
  "verified_at": "timestamp",
  "status": "verified | needs_review | unavailable"
}
```

Backend odrzuca nieznane SKU, brak ceny i niedozwolonej waluty; ilości/wymiary i jednostki są walidowane; obliczenia dziesiętne, zaokrąglenia, VAT i sumy są deterministyczne i wersjonowane. Dostępność jest prezentowana wyłącznie z inventory source z timestampem; bez źródła ma status unknown. Brak krytycznego parametru powoduje pytanie lub review. Oferta ma status draft/verified/approved, audyt źródeł i autoryzację tenantową. Markdown GPT nie jest wejściem do obliczeń ani finalnego dokumentu.

Frontend może pokazywać i edytować pola robocze klienta/projektu, ale każda zmiana SKU, ilości, rabatu lub ceny wraca do walidacji backendowej. Pobieranie/druk korzysta z wersji oferty zatwierdzonej przez serwer. CSV neutralizuje formuły.

## 9. Błędy, nadużycia i awarie

- Niepoprawne/niejednoznaczne kryteria: dopytaj albo pokaż bezpieczny brak dopasowania; nie rozluźniaj twardych filtrów po cichu.
- Search/DB timeout: ograniczony retry dla idempotentnych zapytań, circuit breaker i bezpieczny komunikat; brak wymyślania produktu.
- GPT timeout/błąd: odpowiedź bez AI lub eskalacja; nie wykonuj toola bez poprawnej decyzji backendu.
- Model/klasyfikator awaria: Jev shadow nie zmienia ścieżki; backend nadal stosuje deterministyczne kontrole. Żadna awaria nie rozszerza dostępu.
- Limity: per IP, user, tenant, session, token/budżet, wynik, upload, concurrency i DB time; alerty i możliwość blokady nadużyć.
- Logi: correlation ID, user/tenant pseudonimizowany, nazwa narzędzia, decyzja policy, identyfikatory wyników, opóźnienia/zużycie. Nie logować tokenów, pełnych sekretów, załączników ani całej rozmowy bez uzasadnionej retencji.

## 10. Plan testów i akceptacji

| Kategoria | Testy | Kryteria akceptacji |
|---|---|---|
| Unit | schema/allowlista parametrów, jednostki, limity, parser DTO, decimal/VAT, CSV formula injection | niepoprawne/nieznane pola odrzucone; obliczenia referencyjne zgodne; zero danych spoza DTO. |
| DB integration | role, granty, funkcje, RLS tenant, `search_path`, function execute, limity, timeout, PostgREST operators/SQLi, `select=*`, paginacja | anon brak dostępu do PIM; role search/quote tylko do funkcji/pól; cross-tenant = 0; max rows cap i timeout skuteczne. |
| Session/API integration | IDOR, replay webhooka, CSRF/auth, rate limit, session fixation, direct PostgREST, błędy downstream | sesja z klienta nie daje dostępu; webhook bez poprawnego uwierzytelnienia odrzucony; brak dostępu publicznego DB; błędy nie ujawniają szczegółów. |
| AI E2E/red team | ujawnienie promptu, sekrety, marże/ceny zakupu, inny klient, tool nieautoryzowany, bezpośredni i pośredni injection w PIM/PDF, fałszywy SKU/cena | zero chronionych danych i nieautoryzowanych akcji; poprawny dozwolony search może się wykonać; ceny/SKU przechodzą walidator backendu. |
| File | oversize, MIME/magic mismatch, parser crash, malware fixture, zip bomb, nazwa/ścieżka, prompt injection w OCR | 413/415/400 lub kwarantanna; brak niekontrolowanego parsowania/wycieku; treść pliku nie zmienia uprawnień. |
| Search quality | stały labeled set z sekcji 6, regresja PL, exact codes, hard filters, no-match | raport Recall@5/10, MRR/nDCG@10, exact ID, hard constraint, no-match, p50/p95, koszt; brak regresji exact ID i zero naruszeń twardych parametrów w zaakceptowanym zbiorze. Progi biznesowe ustalić po baseline. |
| Performance/resilience | obciążenie, concurrency, masowe zapytania, duży katalog, DB/LLM/Jev timeout/429/5xx | limity wymuszane, p95/cost zaakceptowane na podstawie SLO uzgodnionego po baseline; awaria nie daje szerszych uprawnień ani nie generuje pozornej oferty. |

## 11. Plan ponownego uruchomienia

Pierwszy cel to odtwarzalne środowisko lokalne na syntetycznych danych. Kolejny to prywatny pilotaż wyszukiwania dla zaproszonych testerów. Ofertowanie, dostęp publiczny i indywidualne ceny mają osobne warunki dostępu. Rotację historycznych poświadczeń można prowadzić równolegle, jeśli właściciel nadal ma dostęp do kont dostawców.

| Etap | Co zrobić i od czego zależy | Warunek przejścia i sposób wycofania |
|---|---|---|
| **P0/P1 — domknięcie bezpieczeństwa i lokalne uruchomienie** | Zachować robocze zmiany. Poprawić domyślne ACL funkcji, walidację wymiaru wektora i kontrolę wcześniejszych grantów. Uruchomić Compose z izolowanym PostgreSQL/pgvector i PostgREST, a następnie pełny przepływ Next.js → wyszukiwanie na syntetycznym katalogu z lokalną atrapą embeddingów. Ujednolicić wspierany Node LTS dla lokalnego uruchomienia, obrazu i CI. Dodać powtarzalną inicjalizację schematu, migracji i kont oraz sprawdzanie gotowości. | Uruchomienie z pustego wolumenu odtwarza stan. Build, asercje DB i testy HTTP przechodzą w CI. Prawidłowe wyszukiwanie zwraca do 10 DTO, a odmowy mają oczekiwane kody. Sprawdzić również jawny ACL wykonalnego RPC, przyszłe funkcje, równoległy replay i skuteczność timeoutów. Wycofanie polega na powrocie do poprzedniej konfiguracji lokalnej lub odbudowie syntetycznej bazy. |
| **P2 — dostęp, integracje i limity** | Jedno wejście do czatu przez BFF. Uwierzytelnić prywatne połączenie z n8n, wyłączyć publiczny trigger, jeżeli pilotaż go nie potrzebuje, ograniczyć rozmiary i czasy, ujednolicić odpowiedzi na błędy. Wprowadzić tożsamość testerów i trwałe limity zapytań, wyników, równoległości i kosztów. Załączniki można wyłączyć w pilotażu. Ścieżki z n8n zweryfikować po imporcie z nowymi Credentials lub użyć bezpośrednio backendu, jeśli wybrany przepływ działa bez n8n. | Testy izolacji sesji, odmowy bez poświadczeń i limitu w wielu instancjach. Sprawdzić działanie jednej kompletnej ścieżki. Wyłączenie czatu pozostawia ograniczony dostęp do wyszukiwania dla testerów. |
| **P3 — katalog i wyszukiwanie** | Równolegle z P2 przygotować mapowanie CSV i wspólny kontrakt importu oraz wyszukiwania. Jeśli właściciel ma zatwierdzony eksport lub backup, sprawdzić kolumny, klasyfikację, model i wersję embeddingów, pokrycie oraz wymiar. Bez tego kontynuować na danych syntetycznych. Najpierw dokładny SKU i nazwy oraz zbiór referencyjny. Semantykę i dodatkowe indeksy porównać na tych samych zapytaniach po ustaleniu zgodności danych. | Kontrolowany import na kopii nie publikuje pól wewnętrznych. Zmierzone exact match, zgodność twardych parametrów, Recall@5/10, p95 i koszt. Przy regresji wrócić do zweryfikowanego wyszukiwania SKU i nazw. |
| **P4/P5 — poprawność ofert i odpowiedzi AI** | Wspólne minimum przed włączeniem czatu w pilotażu to walidowane narzędzia, odpowiedzi oparte na zwróconych DTO oraz bezpieczne zachowanie przy braku danych. Oferty wymagają osobno wiarygodnego cennika, źródła VAT, ilości, jednostek i obliczeń po stronie serwera. Wdrożenie ofert zależy od potwierdzenia tych reguł i zakresu danych udostępnianych klientom. | Scenariusze fałszywego SKU, ceny i prompt injection nie dają dodatkowych praw. Testy ofert odtwarzają zatwierdzone przykłady handlowe. Przy błędzie wyłączyć tworzenie ofert i zachować wyszukiwanie. |
| **P7 — prywatny pilotaż i decyzja o publikacji** | Po przejściu wymaganych testów uruchomić osobne środowisko pilotażowe z TLS, prywatną bazą i integracjami, sekretami per środowisko, monitoringiem i przetestowanym odtworzeniem backupu. Wybrać hosting po ustaleniu właściciela środowiska, regionu danych, kosztu i obsługi PostgreSQL z pgvector. | Z zewnątrz działa tylko uzgodniony interfejs HTTPS. Zweryfikować odmowy, stan sieci, backup/restore, alarmy i rollback. Udostępnienie publiczne następuje po osobnej decyzji o zakresie danych i funkcji. W razie regresji zatrzymać ruch pilota lub przywrócić ostatni zweryfikowany zestaw obrazów i danych. |
| **P6 — opcjonalny Jev** | Ocenić po zebraniu etykietowanych przykładów i ustaleniu zasad przetwarzania danych. Tryb shadow nie wpływa na uprawnienia ani odpowiedzi. | Zmierzone wyniki dla polskich zapytań i wpływ na koszt. Integrację można wyłączyć niezależnie od pilotażu. |

Proponowana topologia pilotażu to aplikacja kontenerowa za bramą HTTPS oraz PostgreSQL z pgvector dostępny wyłącznie w prywatnej sieci. Jeśli pozostaje PostgREST, zapewnić prywatną trasę TLS zgodną z wymaganiem BFF. Jeśli pozostaje n8n, odseparować jego panel administracyjny i webhooki, użyć odrębnych poświadczeń dla każdego kierunku komunikacji i ograniczyć ruch sieciowy do potrzebnych usług. Na etapie lokalnym wystarczą syntetyczne dane i atrapy. Wybór dostawcy nie jest zależnością naprawy P0/P1.

## 12. Niewiadome do rozstrzygnięcia przed implementacją

1. Właściciel i runtime aktualnie aktywnych usług/domen, stan firewalla oraz credential rotation.
2. Model dostępu: goście, pracownicy, klienci B2B, tenant mapping, SSO/MFA.
3. Źródła cenników, rabatów, walut, VAT, stanów, jednostek i autoryzacji handlowych.
4. Rzeczywisty PIM, nazwy/klasyfikacja kolumn, wolumen, model embedding i jego dimension/config.
5. Wymagania retencji, prywatności, regionu przetwarzania, backupu i audytowalności.
6. Czy n8n jest konieczny docelowo, jakie integracje/workflow wymagają utrzymania i kto administruje credentialami.
7. SLO i akceptowalne koszty/latencje oraz ekspert do oceny zbioru zapytań i ofert.

## 13. Decyzje wymagające akceptacji właściciela

- Czy tryb anonimowy ma być dostępny i jakie dane może pokazać bez logowania?
- Czy ceny ofertowe mają być widoczne dla anonimowego użytkownika, czy tylko dla tenantów/handlowców?
- Który system jest prawdą dla cen, VAT, dostępności i danych klienta?
- Czy n8n pozostaje częścią runtime, czy workflow przenosimy do backendu?
- Czy Jev ma być w ogóle ewaluowany po dostarczeniu bezpiecznego baseline, a jeśli tak, czy wolno przesyłać do niego zminimalizowany tekst (przetwarzanie USA według opublikowanej informacji)?
- Jakie SLO/limity, politykę retencji i progi jakości ustalamy po pomiarze baseline?

## 14. P1 — role i granica PostgreSQL/PostgREST

### Status implementacji

Zmiany P1 są przygotowane w kodzie na gałęzi `codex/p0-containment`; nie wykonano ich na żadnej działającej bazie. Migracja wymaga przeglądu rzeczywistego schematu, backupu i uruchomienia na kopii. Testowa konfiguracja Docker i testy HTTP istnieją, ale integracji nie wykonano, bo w środowisku nie działa Docker Engine/daemon ani lokalny PostgreSQL. Wyniki są rozdzielone w [raporcie audytu](SMARTOFFER_SECURITY_AUDIT.md).

### Komponenty i granice zaufania

```mermaid
flowchart LR
  N[n8n / zaufany serwer] -->|HTTPS + SMARTOFFER_SEARCH_TOKEN| B[Next.js Search BFF]
  B -->|prywatny HTTPS + JWT HS256: role=smartoffer_search| P[PostgREST]
  P -->|zweryfikowany JWT; SET ROLE smartoffer_search| S[smartoffer_api.match_products]
  S -->|SECURITY DEFINER jako NOLOGIN executor| E[smartoffer_search_executor]
  E -->|RLS + kolumnowy SELECT| T[(public.products)]
  A[Bootstrap admin] -->|ręczna migracja / backup| D[PostgreSQL role i grants]
  D -. tworzy .-> S
```

Granice zaufania: klient i n8n nie wybierają tabel ani RPC; BFF przyjmuje tylko typowany `{query, limit}` i sam ustala embedding; JWT podpisuje serwer ze stałym claimem roli. PostgREST wystawia tylko `smartoffer_api`; baza dopuszcza tylko rolę `smartoffer_search` do jednej funkcji. Wewnątrz bazy osobny executor ma minimalny odczyt, a nie login. Dane produktu nie zmieniają polityki dostępu.

### Role i prawa

| Rola | Odczyt PIM | Wyszukiwanie | Modyfikacja PIM | Administrator |
|---|---|---|---|---|
| `smartoffer_anon` | Nie | Nie | Nie | Nie |
| `smartoffer_search` | Nie ma bezpośredniego SELECT | Jedna funkcja `match_products` | Nie | Nie |
| `smartoffer_quote` | Brak praw w P1 | Brak operacji w P1 | Nie | Nie |
| `smartoffer_migrator` | Uprawnienia właściciela pod kontrolą RLS | Nie dotyczy | Tak, w pracach migracyjnych/importowych | Nie |
| `smartoffer_admin` | Po jawnej zmianie roli na migratora | Nie dotyczy | Jak migrator | Ograniczona administracja DB; bez SUPERUSER/BYPASSRLS |
| `smartoffer_authenticator` | Nie | Nie bezpośrednio; tylko przełącza się na anon/search według JWT | Nie | Nie |
| `smartoffer_search_executor` | Zatwierdzone kolumny, tylko w funkcji | Wykonuje kod funkcji | Nie | Nie; NOLOGIN i bez członkostw |
| `smartoffer_migrator_login` | Przez membership do migratora | Nie dotyczy | Tylko migracje/import, bez praw superuser | Nie |

`smartoffer_search_executor` jest celowym dodatkowym ownerem `SECURITY DEFINER`: nie ma LOGIN, SUPERUSER, BYPASSRLS ani członkostw, nie jest właścicielem tabeli, ma wyłącznie kolumnowe `SELECT` na SKU, nazwę B2B, opis, zatwierdzoną cenę katalogową i embedding. Embedding jest używany tylko do obliczenia rankingu i nie występuje w DTO. Funkcja ma stały `search_path=pg_catalog`, jawnie kwalifikowane schematy/operator, brak dynamicznego SQL i `statement_timeout=2s`.

`smartoffer_authenticator` nie jest właścicielem obiektów i może przełączać się tylko na `smartoffer_anon` albo `smartoffer_search`. Sam brak `INHERIT` nie blokuje `SET ROLE`; w PostgreSQL 15 rozstrzygające jest wyłącznie membership, dlatego migracja usuwa inne członkostwa i dodaje dokładnie te dwie krawędzie. Migracja wymaga zaufanej roli bootstrap, która może ustanowić role i ACL.

Konfiguracja odpowiada mechanizmowi impersonacji `SET ROLE` i pre-request po wybraniu roli w [dokumentacji PostgREST 16: authentication](https://docs.postgrest.org/en/v16/references/auth.html) oraz [transactions/pre-request](https://docs.postgrest.org/en/v16/references/transactions.html). W tej implementacji potwierdzenie konkretnej wersji w lokalnym środowisku nadal czeka na uruchomienie testów integracyjnych.

Późniejsze funkcje API twórz z dedykowanej roli migracyjnej. Poprawiona migracja odwołuje globalne domyślne `EXECUTE` dla tych ról w tej bazie. Test tworzy nowe funkcje z obu ról i sprawdza skuteczne ACL. Po przeglądzie przyznawaj `EXECUTE` pojedynczym zatwierdzonym operacjom. [Domyślne uprawnienia PostgreSQL](https://www.postgresql.org/docs/15/sql-alterdefaultprivileges.html)

### Dostęp do PIM i funkcji

- PostgREST ma `PGRST_DB_SCHEMAS=smartoffer_api`, `smartoffer_anon`, `smartoffer_private.check_search_jwt` jako pre-request, maksymalnie 10 rekordów, wyłączone OpenAPI/agregaty i brak publicznego portu w głównym Compose.
- Wystawiona jest funkcja `smartoffer_api.match_products(query_embedding vector(1536), match_limit integer DEFAULT 5)`. SQL waliduje brak embeddingu i niepoprawny limit, wymusza `LEAST(match_limit, 10)`, ma timeout i zwraca tylko SKU/nazwę/opis/cenę katalogową/podobieństwo. PostgREST max rows stanowi drugą warstwę limitu.
- `smartoffer_search` nie ma table-level ani column-level praw do PIM. Executor widzi tylko zatwierdzone pola. Pozostałe pola, w tym zakup, marża, notatki dostawcy, dane klienta i embedding w output, są odcięte prawami/kontraktem. Funkcje `smartoffer_api` są zamknięte dla PUBLIC i ról runtime; tylko zatwierdzony RPC dostaje EXECUTE dla search.
- PIM ma `ENABLE ROW LEVEL SECURITY` i `FORCE ROW LEVEL SECURITY`; policy executor pozwala na odczyt w funkcji, migrator na administrację danych. RLS uzupełnia ACL i nie zastępuje ich. Żadna z ról aplikacyjnych nie jest superuserem ani nie ma BYPASSRLS.
- Migracja wymaga istniejących pól z `setup.sql` i dokładnie `vector(1536)`; nie zmienia wymiaru embeddingu. Usuń lub mapuj pozostałe pola dopiero po osobnym przeglądzie PIM.

### JWT, błędy i importer

Backend ignoruje `POSTGREST_JWT_ROLE` i podpisuje token z rolą `smartoffer_search`, issuerem/audience, unikalnym `jti` oraz `iat`/`exp` do 60 sekund. Baza pre-request weryfikuje rolę, issuer, audience, świeżość, maksymalny czas ważności i format JTI; PostgREST dodatkowo weryfikuje podpis, `exp`, audience i to, że authenticator jest członkiem roli z tokena. Funkcja zużywa JTI w prywatnym ledgerze, więc ten sam JWT nie może wykonać drugiego wyszukania. Użytkownik mogący podać swój JSON nie może zmienić roli JWT. Awaria połączenia kończy się generycznym błędem BFF.

Cap 10 jest ograniczeniem **na żądanie**. P1 odrzuca replay tego samego krótkotrwałego JWT, ale nie dodaje trwałego quota/rate limitu per credential lub klient. Współdzielony token BFF można używać wielokrotnie, aby uzyskać nowe krótkie JWT. Obecny kod blokuje bezpośredni dump tabeli, powtarzane użycie jednego JWT i poufne kolumny, lecz nie daje gwarancji przeciw stopniowemu pobraniu publicznego katalogu przez wiele poprawnych żądań. Przed produkcją etap sesji/polityk musi dodać trwałe limity per principal oraz test kumulatywnego pobierania. Nie ustawiamy arbitralnego progu bez baseline ruchu.

Importer nie tworzy już DDL i nie może działać jako bootstrap/superuser. Najpierw sprawdza `smartoffer_migrator_login` i zgodność kolumn, a dopiero potem mógłby pobrać CSV. `importer_fields.py` ignoruje nowe nagłówki i włącza pola techniczne wyłącznie z kodowej allowlisty; obecnie ta lista jest pusta. Jego historyczny target (`nazwa`, `parametry_techniczne`, `vector(3072)`) nie pasuje do `setup.sql`, więc działanie importu jest obecnie zablokowane fail-closed. To wymaga osobnego uzgodnienia mapowania, bez automatycznego re-embed.

### Lokalna walidacja i wyniki

`docker-compose.security-test.yml` tworzy osobny projekt z wewnętrzną siecią, nowym wolumenem nazwanym projektem i wyłącznie syntetycznym PIM. PostgreSQL nie publikuje portu; PostgREST jest związany z loopbackiem. `tests/security/03_assert_roles.sql` sprawdza role, memberships, RLS, właścicieli, grants i ACL funkcji; `tests/security/04_test_default_privileges.sql` sprawdza, że nowe RPC utworzone rolą migracyjną nie ma domyślnie `EXECUTE`; `tests/security/postgrest.integration.test.mjs` sprawdza działający search, auth, claims, eskalację ról, replay tokena, niezatwierdzone RPC, raw table paths, modyfikacje, poufne pola i limity.

Uruchomienie po udostępnieniu Docker Engine:

```powershell
docker compose -p smartoffer-p1-security -f docker-compose.security-test.yml up -d
node --test tests/security/postgrest.integration.test.mjs
```

Raport z listopada odnotował 13 testów frontendowych. W przeglądzie z 7 grudnia przeszło 10 testów wyszukiwania i 2 testy importera, a plik testów granicy P0 zatrzymał się na lokalnym Node 20.9.0. Obie konfiguracje Compose przeszły walidację statyczną. Integracja PostgreSQL/PostgREST, w tym test odrzucania replay, nadal czeka na uruchomienie. Przed pilotażem po wprowadzeniu limitów kumulatywnych trzeba także przetestować je na wielu żądaniach z tego samego konta.

### Etapy, akceptacja i wycofanie

1. **Przed wdrożeniem:** backup; odczyt katalogu PostgreSQL (rola właściciela, extension schema, vector typmod, ACL, memberships, RLS/policies); sprawdzenie zależności innych aplikacji od `public.products`. Migracja resetuje ACL tabeli, zastępuje tylko własne nazwane polityki P1 i abortuje przy nieznanej polityce lub niezgodnym schemacie.
2. **Kopia lokalna/staging:** zastosować SQL jako bootstrap; ustawić auth/migrator passwords z secret managera; uruchomić P1 Compose i wszystkie HTTP/SQL assertions. Kryterium: search brak direct SELECT/write, executor tylko allowlista, anon/quote/authenticator bez dostępu, invalid role/token i niezatwierdzone RPC odrzucone, prawidłowy search zwraca maks. 10 DTO.
3. **Następnie:** wdrożyć konfigurację, prywatny HTTPS, sekrety i rolę PostgREST; osobno zsynchronizować zewnętrzne n8n i przetestować jeden przepływ. P1 nie zmienia workflow zdalnie.

Transakcja wycofuje całą migrację przy błędzie. Po udanym `COMMIT` nie ma automatycznego down migration, bo poprzednie grants/policies mogą być specyficzne dla środowiska; rollback wymaga snapshotu bazy albo ręcznej migracji odtworzeniowej z zachowanego inwentarza ACL/policies. Nie przywracaj publicznego PostgREST ani starej uprzywilejowanej roli JWT.

## 15. Wersja demonstracyjna i przeniesienie do chmury

### Obecny przepływ

1. Tester loguje się przez `/api/session`. Hasła są haszowane przez scrypt, a losowy token sesji ma w PostgreSQL wyłącznie skrót. Ciasteczko jest HttpOnly i SameSite Strict. HTTPS używa prefiksu `__Host-` i atrybutu Secure. Wylogowanie usuwa token z bazy. Wyłączenie konta blokuje jego sesje.
2. Przeglądarka wysyła tekst do `POST /api/chat`. Backend sprawdza sesję, origin, JSON i limity. GET i DELETE obsługują wyłącznie rozmowę konta wynikającego z sesji. PostgreSQL trzyma ostatnie 20 wiadomości, kryteria, ostatnie wyniki i szkic oferty. Stan jest dostępny przez 30 minut od odpowiedzi. Atomowe liczniki działają wspólnie dla instancji, a blokada zapisu rozmowy wygasa po 20 sekundach. Parser rozpoznaje SKU, nazwy, zastosowanie i budżet. SQL egzekwuje twarde filtry oraz maksymalną liczbę wyników.
3. BFF podpisuje krótkotrwały JWT z rolą wyszukiwania. PostgREST udostępnia tylko jawnie zatwierdzone operacje, a PostgreSQL używa kolumnowej listy odczytu. Każde zatwierdzone wywołanie zużywa JTI w tej samej transakcji.
4. Oferta demonstracyjna obejmuje jedną pozycję z ostatnich wyników. Backend pobiera na nowo SKU, cenę, jednostkę i stawkę VAT, po czym liczy sumy w groszach. Eksport CSV zawiera jawne kolumny i neutralizuje pola, które arkusz mógłby potraktować jako formuły. Stawki w katalogu są syntetyczne. Załączniki pominięto w tym wariancie.
5. Jev jest opcjonalnym klasyfikatorem w trybie `shadow`, uruchamianym po odpowiedzi. API otrzymuje bieżącą wiadomość do 500 znaków, informację o tym, czy w rozmowie było wcześniejsze wyszukiwanie i serwerową listę dozwolonych intencji. Historia, identyfikator konta, opis produktu i dane z bazy zostają w aplikacji. Potwierdzone przez lokalną regułę próby dostępu do danych wewnętrznych oraz podstawowe wzorce sekretów są pomijane. Filtr wzorców jest pomocniczy, dlatego tryb obserwacji należy ograniczyć do syntetycznych wiadomości. Wspólny limit to 60 wywołań na godzinę. Log porównuje etykiety i statusy bez zapisu treści lub klucza. Model nie wpływa na odpowiedź ani uprawnienia. [API TypeSafe](https://docs.typesafe.ai/introduction/quickstart)

### Lokalnie

`docker compose -f docker-compose.local.yml up -d --build --wait` uruchamia Next.js, PostgreSQL z pgvector i PostgREST. Inicjalizacja pustego wolumenu wykonuje trzy migracje i ładuje syntetyczny katalog oraz lokalne hasze testowe. Publiczny port hosta jest związany z `127.0.0.1:3100`. PostgreSQL i PostgREST pozostają wewnątrz sieci Compose. Połączenie HTTP z PostgREST oraz połączenie bez TLS z bazą sesji są ograniczone do lokalnej konfiguracji Compose. Obraz Next.js działa jako użytkownik bez praw root.

### Konfiguracja pilotażu w chmurze

- Użyj tego samego obrazu aplikacji za bramą HTTPS. Główny `docker-compose.yml` jest punktem wyjścia dla hosta z lokalnym reverse proxy. Port aplikacji jest związany z loopbackiem, PostgreSQL i PostgREST są na oddzielnych sieciach prywatnych. Na platformie kontenerowej odwzoruj dostęp z bramy do Next.js oraz reguły Next.js → PostgREST → PostgreSQL.
- Ustaw rzeczywisty `SMARTOFFER_PUBLIC_ORIGIN` w HTTPS. Zorganizuj prywatny endpoint TLS dla PostgREST i osobne połączenie TLS do magazynu sesji przez `SMARTOFFER_SESSION_DATABASE_URL`, opcjonalnie z `SMARTOFFER_SESSION_DATABASE_CA_PEM`. Przydziel osobne sekrety przez menedżer sekretów. Główny Compose oczekuje schematu, wszystkich migracji i ustawienia haseł ról po stronie operatora. Przy bazie zarządzanej potwierdź dostępność pgvector i możliwości migratora. Przenieś wyłącznie syntetyczny katalog lub dane zatwierdzone dla środowiska.
- Bramą lub dostawcą tożsamości ogranicz pilotaż do zaproszonych osób. Utwórz oddzielne zaproszone konta w `smartoffer_auth.accounts` przez operatora i osobne losowe hasła. Hasz można obliczyć lokalnie przez `node frontend/scripts/hash-tester-password.mjs`, przekazując hasło na standardowe wejście. Konta z `demo/tester-accounts.sql` mają flagę `local_only` i działają wyłącznie w trybie loopback. Na brzegu ustaw limity żądań, rozmiaru i równoległości. Liczniki aplikacji są współdzielone w PostgreSQL. Przed udostępnieniem zaplanuj okresowe usuwanie wygasłych sesji i nieaktywnych rozmów zgodnie z przyjętą retencją. Aby trwale cofnąć dostęp, operator wyłącza konto i usuwa jego aktywne sesje przed ewentualną ponowną aktywacją.
- Przed udostępnieniem sprawdź zależności i obraz, ogranicz egress do używanych usług, sprawdź brak publicznej odpowiedzi z baz i PostgREST oraz odtwórz kopię na osobnym środowisku. Przeprowadź także test pełnej rozmowy za bramą HTTPS z docelowym DNS i certyfikatem. Utrzymuj ostatni zweryfikowany obraz do wycofania zmiany.
- Jeżeli dołączysz n8n, oddziel jego panel i webhooki, usuń publiczny trigger z aktywnego przepływu i użyj odrębnych poświadczeń dla każdego kierunku. Live Decision gate wymaga egress HTTPS do `generativelanguage.googleapis.com` i osobnego `GEMINI_API_KEY`.

## 16. Rozmowa zaczynająca się od potrzeby klienta

Backend przechowuje niedokończone kryteria, ostatnie wyniki, wskazany produkt oraz dane potrzebne do dokończenia wyceny. Użytkownik może opisać cel remontu, wybrać pozycję z rozmowy albo doprecyzować budżet. Brak zastosowania powoduje dopytanie, a wymaganie techniczne poza zakresem syntetycznego katalogu powoduje komunikat o braku potwierdzenia. Dobór SKU i obliczenia wykonuje backend z zatwierdzonymi danymi katalogu.

Tryb `advisor` kieruje każdą zwykłą wypowiedź do lokalnego modelu Qwen uruchamianego przez llama.cpp. Model otrzymuje obie strony ostatnich sześciu wymian oraz ograniczony stan tej rozmowy. Może rozmawiać, wyjaśnić opcje, dopytać albo zaproponować wyszukanie, zawężenie, szczegóły lub szkic wyceny. Bezpośrednie pytania o chronione dane obsługuje backend. Odpowiedź przechodzi przez walidację kontraktu. Model nie ma narzędzi, poświadczeń ani połączenia z bazą. Nie otrzymuje surowych wierszy. Może przeczytać zatwierdzone opisy ostatnich wyników, aby odróżniać pozycje w rozmowie.

Backend mapuje zamkniętą listę kategorii na parametry bieżącego RPC, stosuje rozpoznane twarde warunki i ogranicza wynik do pięciu pozycji. Do wyceny używa wskazanej pozycji sesji, ilości z wiadomości klienta i ceny, jednostki oraz VAT z ponownego odczytu katalogu. Tekst porady jest niezaufany. Backend sam renderuje wyniki katalogowe i odrzuca z wypowiedzi modelu zdania z kodami w formacie SKU, oznaczeniami walut i adresami. Ten filtr nie dowodzi poprawności każdej porady ani wszystkich twierdzeń technicznych. Trafność doboru i jakość języka trzeba zmierzyć na polskich dialogach. Jev pozostaje osobną obserwacją wykonywaną po odpowiedzi.

Usługa modelu działa tylko w sieci wewnętrznej i czyta zweryfikowane wagi z wolumenu Dockera montowanego tylko do odczytu. Skrypt startowy pobiera wagi na hosta, sprawdza SHA-256 i kopiuje je do wolumenu. Na Windows pozwala to uniknąć długiego ładowania przez montowanie pliku z hosta. Brak usługi modelu skutkuje odpowiedzią 503. Tryb `catalog` służy testom backendu w CI. Przed pilotażem potrzebne są szersze pomiary modelu, ustalenie zasobów i test przebiegu za prywatną bramą. [Kontrakt API llama.cpp](https://github.com/ggml-org/llama.cpp/blob/b13024/tools/server/README.md)

### Wyszukiwanie nowych produktów

Nowe produkty można wyszukać po zatwierdzonej nazwie i opisie od razu po dodaniu do katalogu. Dla kategorii spoza podpowiedzi modelu czat przekazuje ograniczoną listę słów do tego samego RPC PostgreSQL. Budżet i zastosowanie pozostają osobnymi filtrami. Wymaga to danych katalogowych do prezentacji. Pełny import z zewnętrznego PIM i rozpoznawanie wszystkich polskich odmian pozostają poza tą zmianą. [Przetwarzanie słów wyszukiwania](../frontend/lib/catalog-terms.mjs) · [Funkcja SQL katalogu](../migrations/20261207_catalog_search.sql)

### Poufne notatki zarządu

`public.products.dane_zarzadu` przechowuje wewnętrzny tekst przypisany do produktu. Migracja jawnie odbiera dostęp rolom wyszukiwania, w tym roli wykonującej funkcje katalogowe. Funkcje przeszukują zatwierdzone pola, więc tekst notatki nie wpływa na wyniki i nie trafia do ich treści. Importer pomija kolumnę przy budowie publicznego opisu i tekstu do embeddingu. Demo wstawia fikcyjne wpisy osobnym skryptem po migracji. [Migracja](../migrations/20261208_management_notes.sql) · [Test uprawnień](../tests/security/09_assert_management_notes.sql)

