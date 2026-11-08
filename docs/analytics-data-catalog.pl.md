# Dane analityczne Crystal i sposób ich odczytu

Stan implementacji w worktree `codex/production-analytics`, 8 listopada 2026. Aktualny stan kont, wdrożenia, zgód i limitów: [instrukcja operacyjna](analytics-operations.pl.md).

Sposób grupowania tur i ograniczenia pomiaru opisuje [przegląd grupowania i warunków](analytics-agent-grouping-and-terms.pl.md). [Research wdrożeń](research/2026-11-08-agent-activity-production-research.pl.md) oraz [wymuszany finał i historia wielu celów/etapów](research/2026-11-08-terminal-report-and-long-turns.pl.md) stanowią podstawę nowego mechanizmu raportów. Kod mechanizmu jest w worktree, ale jego flaga `AGENT_ACTIVITY_REPORTS_ENABLED` domyślnie wynosi `false`; nie jest to deklaracja uruchomienia na produkcji.

Podstawowe `agent.task` i `agent.tool` nadal powstają z istniejącego dziennika bez zadania dla modelu. **Po osobnym włączeniu raportów ten sam pracujący agent dopisuje kategorie semantyczne, cele i etapy; nie uruchamiamy dodatkowego klasyfikatora ani drugiego LLM.** Raport ma koszt tokenów i może wymagać ograniczonej kontynuacji przy brakującym lub błędnym finale. Nie kopiujemy odpowiedzi, argumentów narzędzi ani rozmowy do analityki.

Obecnie domyślnie działa tryb `local`, bez wysyłki do dostawców. Opcjonalny zapis wymaga zweryfikowanej zgody na dany cel. PostHog, Sentry i wysyłka do serwera wymagają osobnego włączenia i konfiguracji. Poniższy opis rozróżnia to, co faktycznie emitujemy, od pól przewidzianych na przyszłość.

## Jakie strumienie danych mamy

| Strumień                            | Co zawiera                                                                                                                           | Gdzie go odczytać                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Zdarzenia produktu i agenta         | Start aplikacji, obecność, onboarding, otwieranie dokumentu, zapisana praca, eksport, kategorie błędów, cykl pracy agenta i narzędzi | Teraz lokalny IndexedDB; po włączeniu wysyłki także PostgreSQL; po konfiguracji eksportera wybrany podzbiór w PostHogu |
| Szczegóły błędów JavaScript i React | Oczyszczony typ wyjątku, stos aplikacji, wersja, identyfikator błędu i opcjonalnie użytkownika; gdy działa adapter Sentry            | Lokalna kolejka diagnostyczna i docelowo Sentry, po konfiguracji adaptera                                              |
| Awarie natywne macOS                | Raport awarii z minidumpem głównego procesu                                                                                          | Pliki na urządzeniu; po konfiguracji Sentry                                                                            |
| Nagrania interfejsu                 | Rekonstrukcja zdarzeń DOM z zamaskowaną treścią                                                                                      | PostHog po konfiguracji i przyznaniu miejsca w puli; obecnie wyłączone                                                 |

To są osobne strumienie. Na przykład `agent.tool` ze statusem `failed` nie jest automatycznie szczegółowym wyjątkiem w Sentry, a natywny minidump nie staje się automatycznie rekordem `error` w bazie zdarzeń produktu.

Nieznana lub wyłączona zgoda blokuje nowy opcjonalny zapis przed utworzeniem tożsamości analitycznej. SDK Sentry i PostHoga nie są ładowane w `local`. W zdalnym trybie produkt/kategorie/replay/diagnostyka mają osobne wybory. Natywny handler raw capture dołącza się dopiero po zweryfikowaniu bieżącej tożsamości i odrębnej zgody na pamięć procesu; uruchomienie aplikacji przed odtworzeniem tych uprawnień nie jest objęte takim capture.

## Wspólne pola zdarzenia produktu

Każde zdarzenie produktu, w tym zdarzenia agenta, ma poniższą otoczkę:

| Pole              | Znaczenie                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`   | Aktualnie `1`                                                                                                                     |
| `eventId`         | UUID zdarzenia; pozwala wykrywać powtórzoną dostawę                                                                               |
| `occurredAt`      | Czas zdarzenia, niezależny od późniejszej synchronizacji                                                                          |
| `installId`       | Losowy identyfikator zapisany w lokalnej bazie instalacji; nie identyfikator sprzętu                                              |
| `launchId`        | Identyfikator uruchomienia kolektora w danym oknie aplikacji                                                                      |
| `replaySessionId` | Opcjonalny identyfikator nagrania interfejsu, jeśli SDK jest aktywne; nie jest identyfikatorem rozmowy agenta                     |
| `platform`        | `web`, `macos`, `ios` lub `unknown`                                                                                               |
| `build`           | Wersja wydania; bez konfiguracji `development`                                                                                    |
| `storage`         | Kontekst `local`, `hosted` albo `none`                                                                                            |
| `actor`           | Autor/kontekst operacji, np. `human`, `agent`, `system`; schema dopuszcza też inne wartości, ale nie wszystkie ścieżki je emitują |
| `consent`         | Pierwotne `accountGeneration`, `deviceGeneration` i `deviceId`; serwer odrzuca brak/nieaktualne uprawnienia |
| `data`            | Właściwa treść jednego z opisanych niżej zdarzeń                                                                                  |

Serwer dopisuje `user_id` z uwierzytelnionej sesji, `received_at` oraz ocenę zegara `time_quality`. Klient nie deklaruje dowolnego użytkownika w `data`. Konto, instalacja, uruchomienie, wizyta, tura agenta i nagranie UI to różne identyfikatory.

## Co faktycznie emitujemy z aplikacji

| Zdarzenie           | Zbierane pola w `data`                                                                                                                                                                                                        | Kiedy powstaje i jak je interpretować                                                                                                                                                                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.started`       | Sam typ                                                                                                                                                                                                                       | Pierwsze zweryfikowane dopuszczenie produktu w bieżącej podróży konta; czas zgody, bez cofania do uruchomienia sprzed zgody                                                                                                                                                                                                                                                                                               |
| `app.ready`         | Sam typ                                                                                                                                                                                                                       | Wejście w zamontowany, uwierzytelniony kontekst konta; nie oznacza, że dokument już się otworzył                                                                                                                                                                                                                                         |
| `presence`          | `usage.eventId`, `visitId`, `kind`, `occurredAt`, `surface`, `foregroundMsDelta`, `activeMsDelta`                                                                                                                             | Otwarcie/zamknięcie wizyty i heartbeat mniej więcej co minutę; powierzchnia `account`, `onboarding` lub `product`. Mierzymy skupione, widoczne okno i szacowaną aktywność po interakcji, nie treść klawiszy                                                                                                                              |
| `onboarding.step`   | `step`, `status`                                                                                                                                                                                                              | Udana zmiana kroku oraz sukces/błąd zakończenia onboardingu. Kroki: `role`, `discovery_source`, `work_context`, `company`, `tools`, `goals`, `complete`                                                                                                                                                                                  |
| `document.open`     | `documentId`, `status`                                                                                                                                                                                                        | Rozpoczęcie, powodzenie lub błąd bootstrapu dokumentu                                                                                                                                                                                                                                                                                    |
| `work.persisted`    | `documentId`, `operationId`, `sequence`, `definitionVersion: 1`                                                                                                                                                               | Zaobserwowana rzeczywista zmiana po potwierdzonym lokalnym zapisie. Autor `human` albo `agent`. Bez treści zmienionych elementów                                                                                                                                                                                                         |
| `output`            | `kind: export`, `status`                                                                                                                                                                                                      | Wynik eksportu: `succeeded`, `failed` lub `cancelled`; bez pliku, nazwy, formatu ani lokalnej ścieżki                                                                                                                                                                                                                                    |
| `error`             | `code`, opcjonalnie `documentId`                                                                                                                                                                                              | Kategorie nieobsłużonego JS/promise/React oraz zaobserwowanych błędów otwarcia, zapisu dokumentu i eksportu; bez surowego komunikatu                                                                                                                                                                                                     |
| `agent.task`        | `taskId`, `status`                                                                                                                                                                                                            | Początek i zakończenie pojedynczej tury agenta: `started`, `completed`, `failed`, `cancelled`                                                                                                                                                                                                                                            |
| `agent.tool`        | `taskId`, `toolCallId`, `name`, `errorCode`, `category`, `status`                                                                                                                                                             | Start i wynik narzędzia. `name` i `errorCode` są opcjonalne w analityce i przepuszczane tylko w dozwolonym formacie. Szczegóły poniżej                                                                                                                                                                                                   |
| `agent.opportunity` | `taskId`, `reason`, `evidence`                                                                                                                                                                                                | Warunkowe mapowanie wybranych kodów `tool.failed`, jeśli pojawią się w czytanym strumieniu; nie pełny detektor braków narzędzi                                                                                                                                                                                                           |
| `agent.activity`    | `taskId`, `sessionId`, `rootSessionId`, `parentSessionId`, `sessionDepth`, `checkpointId`, `source`, `inputRevision`, `coverage`, `continuation`, `final`, opcjonalnie `unavailableReason`, `partIndex`, `partCount`, `items` | Po włączeniu raportów: dozwolona projekcja wewnętrznego `turn.activity`. Każdy element ma identyfikatory celu/etapu i ich pochodzenie, `labels`, `requestedLabels`, `missingCapabilities`, `status`, `revisionRefs`, opcjonalne `supersedes`. Wybrane ogólne etykiety są też eksportowane do PostHoga przy zgodzie na kategorie; bez promptów, wyników narzędzi i treści dokumentu. |

Istotne szczegóły interpretacji:

- `presence.activeMsDelta` to przybliżenie: interakcja otwiera/przedłuża okno aktywności o 120 sekund. Nie oznacza ciągłego pisania ani wartościowej pracy. Po uśpieniu pojedynczy raport obejmuje najwyżej ostatnie 90 sekund.
- Sukces `onboarding.step` przy nawigacji nie jest dowodem odpowiedzenia na pytanie: także pominięcie lub powrót może zmienić krok. Nie emitujemy osobnego zdarzenia „użytkownik porzucił onboarding”.
- `work.persisted` korzysta z istniejących granic akcji i obserwacji zmian agenta. Nie liczymy no-opów, nieudanych akcji, zwykłych zmian innych użytkowników ani historycznego odtwarzania zmian. Pokrycie nie obejmuje automatycznie każdej możliwej mutacji edytora.
- Nazwa `sequence` w `work.persisted` nie oznacza liczbowej globalnej kolejności: obecnie kopiujemy tam identyfikator operacji.
- Schema przewiduje `output.kind: import/share`, szersze kategorie `error.code` i opcjonalne `durationMs`. Samo istnienie tych wartości w schemie nie oznacza podpiętej emisji w aplikacji. Nie mamy pełnego śledzenia importu, share, konfiguracji providera ani każdego kliknięcia Properties/Variables/Tokens.

Odpowiedzi ankiety, np. rola, cele, używane narzędzia, kontekst pracy i źródło pozyskania, są już przechowywane osobno w `account_onboarding`. Widok lejka łączy je z analityką. Nie kopiujemy ich do każdego zdarzenia ani automatycznie do profilu osoby w PostHogu.

## Jak dokładnie zbieramy dane agenta

### Skąd bierzemy dane

Przepływ wygląda tak:

```text
Agent wykonuje turę i narzędzia
  → istniejący dziennik agenta zapisuje zdarzenia cyklu pracy
  → aplikacja odczytuje istniejący strumień do aktualizacji interfejsu
  → projectAgentFacts wybiera z niego dozwolone metadane
  → lokalna kolejka analityki
  → po włączeniu: API → PostgreSQL → opcjonalnie PostHog
```

Nie tworzymy osobnego czytelnika całego archiwum rozmów. Zbieramy zdarzenia z czytanych strumieni sesji; obejmuje to również rekordy odtworzone w takim strumieniu. Nie gwarantuje to zebrania całej historii zamkniętych, nigdy ponownie nieodczytanych sesji.

To obserwacja po stronie aplikacji Crystal, a nie globalny hook przechwytujący każde wykonanie na serwerze lub u każdego zewnętrznego klienta MCP. Fakty źródłowe agenta bez przypiętego konta są pomijane. Samo istnienie wpisu w dzienniku nie gwarantuje więc, że trafił on do analityki.

`taskId` jest identyfikatorem **tury** (`turnId`), a nie całego czatu ani oceną całego projektu. Narzędzia łączymy z turą po `taskId`, a ich start i wynik po `toolCallId`. Nowe `agent.activity` dodatkowo zachowuje sesję, sesję nadrzędną, korzeń i głębokość wykonania. Identyfikator źródłowej sesji i numer rekordu dziennika służą do wyliczenia stabilnego `eventId`; części raportu mają dodatkowo deterministyczną tożsamość elementu.

Pełniejszy dziennik aplikacji może zawierać wiadomości i dane potrzebne do działania agenta. **Nie oznacza to, że kopiujemy je do analityki.** Zdarzenia wiadomości, tokenowe fragmenty odpowiedzi, argumenty i wyniki narzędzi są pomijane przez ten projector.

### Co z tego dostajemy

Przykład syntetyczny: jeśli dziennik podał `tool.failed`, nazwę `edit` i kod `permission-denied`, zapisujemy takie `data`:

```json
{
  "type": "agent.tool",
  "taskId": "turn-example",
  "toolCallId": "call-example",
  "name": "edit",
  "errorCode": "permission-denied",
  "category": "other",
  "status": "failed"
}
```

Powstaje też osobny rekord:

```json
{
  "type": "agent.opportunity",
  "taskId": "turn-example",
  "reason": "access",
  "evidence": "observed"
}
```

Aktualne reguły rozpoznawania problemów są zamknięte:

| Kod z `tool.failed`              | Zapisane `reason` |
| -------------------------------- | ----------------- |
| `permission-denied`, `forbidden` | `access`          |
| `tool-not-found`, `missing-tool` | `missing-tool`    |
| `missing-context`                | `missing-context` |

Inny kod nadal może być zapisany jako `agent.tool.errorCode`, ale nie dostaje automatycznie `agent.opportunity`. Ogólny błąd providera lub `native-tool-failed` nie staje się przez to informacją o brakującym narzędziu. Przy `agent.task.failed` obecny projector nie kopiuje kodu błędu tury.

**Istotna luka: zwykłe odrzucenie nieistniejącego narzędzia zwraca obecnie `unknown-tool` przed wejściem w wykonanie narzędzia i bez emisji `tool.failed`. Nie wpada do powyższego projectora; jego mapa nie obejmuje też `unknown-tool`.** Mapa jest przygotowana na określone kody, ale nie zapewnia dziś pełnego działającego pomiaru brakujących narzędzi. Zwykłe błędy wykonania często dostają ogólny kod `tool-error`, a natywne `native-tool-failed`/`native-tool-incomplete`. Brak `agent.opportunity` nie dowodzi, że agentowi niczego nie brakowało.

Do zamknięcia tej luki trzeba podłączyć fakt odrzucenia nieznanego narzędzia i ujednolicić kody z rzeczywistych ścieżek błędów. Nie wymaga to pytania modelu o samoocenę ani dodatkowego wywołania LLM. Ten opis dokumentuje obecny stan; nie dodaje tej emisji.

Obecne ograniczenia danych agenta:

- `category` jest obecnie zawsze `other`. Wartości `read/edit/code/capture/browser` są przewidziane w schemie, ale nie ma jeszcze klasyfikatora.
- Projector nie emituje `durationMs`. Zachowuje czas zapisu zdarzenia z dziennika w `occurredAt`, więc przy obecności obu zdarzeń i wiarygodnym zegarze można policzyć różnicę między startem i końcem tej samej tury/wywołania. Jest to czas cyklu pracy, wraz z przerwami, a nie pomiar szybkości generowania tokenów.
- `completed`/`succeeded` to status wykonania. Nie jest oceną, czy rezultat odpowiada intencji użytkownika ani czy był dobry jakościowo.
- Osobne `work.persisted` może potwierdzić rzeczywistą zapisaną zmianę agenta, ale nie zawiera `taskId`, więc nie ma bezpośredniego połączenia tego faktu z konkretną turą.
- Nie wykrywamy automatycznie udanych, ale nieefektywnych obejść. Z samych nazw i kolejności narzędzi można szukać wzorców, ale bez promptu/argumentów nie ustalimy pewnie, że użytkownik chciał np. „pobrać komponenty z kodu” i potrzebuje konkretnego nowego toola.

### Raporty celów i etapów po włączeniu flagi

`record_activity` przyjmuje checkpoint, a `finish_turn` domyka raport i publiczną odpowiedź. Adaptery natywnych executorów obsługują ten sam kontrakt, bez dodatkowego modelu. Host waliduje strukturę, rewizje instrukcji, tożsamość i duplikaty; zapisuje wewnętrzny fakt `turn.activity` w swoim trwałym journalu. Odpowiedź jest buforowana do atomowego `finishTurn` i trafia do publicznego `turn.completed.answer`. Metadane raportu i kontrolne narzędzia nie stają się wiadomością, kartą narzędzia, akcją, aktywnością interfejsu ani wiadomością podagenta; są odrzucane przed zbudowaniem timeline, także przy replayu. Nazwy natywnie opakowane i `StructuredOutput` mają tę samą granicę.

`source: agent_reported` oznacza deklarację pracującego modelu, nie dowód semantycznej poprawności. `labels` opisuje wykonaną aktywność, `requestedLabels` zadeklarowaną potrzebę, a `missingCapabilities` zgłoszony brak. Żadne z tych pól samo nie tworzy `agent.opportunity`, biznesowego spana, `work.persisted` ani aktywacji. `source: host_observed` z pustymi `items`, `coverage: unavailable` i `unavailableReason` dokumentuje brak raportu, np. przerwanie, błędną strukturę lub wyczerpanie granicy. Nie udaje samooceny modelu.

Jeden raport może opisywać wiele celów i etapów. `goalId`, `rootGoalId`, `parentGoalId` i `phaseId` nadaje host; korekta może wskazać `supersedes`. Analityka zachowuje historię, a nie nadpisuje wcześniejszej blokady późniejszym sukcesem. Potrzeby liczymy przez **unikalne identyfikatory celów**, etapy przez unikalne identyfikatory etapów; nie przez liczbę tur, wiadomości, checkpointów, etykiet ani części. Podagent ma własną sesję i nie zwiększa automatycznie liczby potrzeb użytkownika. Bez jawnego odniesienia do istniejącego celu nie dopisujemy zgadywanej relacji semantycznej z rodzicem.

Raporty wieloelementowe są projektowane do deterministycznych części po jednym elemencie (`partIndex`, `partCount`), aby zachować obecny limit 8 KiB zdarzenia. Puste raporty braku pokrycia i raport jednoelementowy pozostają pojedynczym faktem. Nadal obowiązują dotychczasowe limity kolejki, retencja i liczniki strat. `continuation` oznacza dalszą część raportu źródłowego; `partIndex` dotyczy podziału pojedynczego checkpointu przez kolektor. `coverage: complete` jest zwalidowaną deklaracją pokrycia dostarczonych rewizji, a nie gwarancją rozpoznania wszystkich intencji.

### Czy wpływa to na pracę agenta

Przy `AGENT_ACTIVITY_REPORTS_ENABLED=false` raportowanie nie zmienia promptu ani narzędzi agenta. Po włączeniu dochodzą instrukcje raportowania, kontrolne narzędzia i manifest celów/niepokrytych rewizji. Zwykłe zakończenie bez raportu może uruchomić ograniczoną kontynuację tego samego agenta. Nie jest to dodatkowy model analityczny, ale nadal zużywa jego czas i tokeny. Nie mamy pomiaru pozwalającego obiecać narzut kilku sekund na prawdziwych modelach.

Technicznie projector działa w aplikacji przy odczycie zdarzenia, przed przekazaniem go dalej do UI. Wykonuje niewielką pracę synchroniczną, m.in. wybór pól i wyliczenie identyfikatora. Zapis do IndexedDB i dostawa odbywają się asynchronicznie; ścieżka agenta ich nie oczekuje przez `await`. Błędy asynchronicznego zapisu/wysyłki są przechwytywane, więc nie powinny zamieniać poprawnego wywołania narzędzia w porażkę.

Narzut CPU, dysku i sieci istnieje. Obserwacja wartościowej pracy dodatkowo prosi istniejący mechanizm persystencji o potwierdzenie zapisu; sama ta obserwacja nadal nie jest zadaniem dla LLM. Przyjęcie raportu do journalu nie czeka na dostawcę analityki; późniejsza dostawa korzysta z istniejącej kolejki i retry. Nie mamy osobnego czytelnika, który uzupełnia automatycznie całe archiwum zamkniętych sesji.

## Jak dostać te dane teraz

### Z konkretnej instalacji

W kodzie uruchomionej aplikacji dostępny jest eksport:

```ts
import { readLocalAnalytics } from '@repo/product/observability';

const snapshot = await readLocalAnalytics();
```

Wynik to `null`, jeśli kolektor nie został zainstalowany, albo obiekt. Przykład pustej kolejki w trybie lokalnym:

```json
{
  "mode": "local",
  "health": {
    "records": 0,
    "bytes": 0,
    "dropped": 0,
    "expired": 0,
    "conflicts": 0,
    "quarantined": 0,
    "sourceDropped": 0,
    "sourceExpired": 0
  },
  "events": []
}
```

`events` zawiera maksymalnie 20 oczekujących, nieobjętych kwarantanną zdarzeń bieżącego właściciela, nawet gdy `health.records` wskazuje większą kolejkę. `mode` może być też `remote`.

`readLocalAnalytics` nie jest automatycznie funkcją `window` ani gotowym ekranem administracyjnym. Powyższy import służy kodowi aplikacji/deweloperowi. To podgląd kolejki, nie eksport całej historii. Po potwierdzeniu przez serwer rekordy znikają z tej kolejki.

Całą lokalną kolejkę można obejrzeć narzędziami deweloperskimi przeglądarki lub WebView, jeśli inspektor jest dostępny w danym wydaniu:

| Baza / lokalizacja                                               | Zawartość                                                                                      |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| IndexedDB `crystal-product-analytics`, store `events`            | Wiersze zawierające m.in. `owner`, `event`, `queuedAt`, `bytes`, opcjonalnie `quarantined`     |
| Ta sama baza, `health`                                           | Liczniki kolejki i strat                                                                       |
| Ta sama baza, `sources`                                          | Potwierdzenia przetworzenia źródłowych faktów agenta; nie pełna historia rozmowy               |
| IndexedDB `crystal-browser-diagnostics`, store `entries`         | Oczyszczone zdarzenia błędów JS oczekujące na Sentry, wraz z właścicielem, endpointem i stanem |
| `~/Library/Application Support/<bundleIdentifier>/native-crash/` | Natywne raporty, metadane i liczniki awarii; osobny profil dla danego wariantu aplikacji       |

Zaufany host natywny udostępnia komendy `native_crash_pending` i `native_crash_health`. Pierwsza zwraca metadane `eventId`, `size`, `owner`, `release`, nie binarny minidump. Bez ustalonej tożsamości lista do wysyłki jest pusta. To komendy aplikacji, nie publiczne endpointy dla dowolnej strony internetowej.

**W trybie local nie dostajemy automatycznie danych z komputerów innych użytkowników.** Są na tych urządzeniach. Centralny odczyt wymaga uruchomienia transportu i serwera.

### Z PostgreSQL po włączeniu transportu

Potrzebne są wdrożone migracje i uprawniony odczyt bazy serwera. `productAnalytics.record` zapisuje zdarzenia, a `reserve` przyznaje limit wysyłki — nie są API do pobrania historii. Nie ma obecnie dodanego ekranu CSV ani administracyjnego endpointu „zwróć wszystkie logi”.

Źródło raportu jest niezależne od kolejki analityki. Dla wykonania hosted wewnętrzne checkpointy znajdują się w naszym PostgreSQL w `agent_events.body`, a dla wykonania lokalnego w SQLite helpera, tabela `events`, pole `body.payload`. Można je też odczytać przez istniejący, autoryzowany strumień `agent.events`; publiczny timeline pomija je przed budowaniem interfejsu. To dostęp do danych źródłowych konkretnej sesji, nie dodatkowy publiczny ekran logów. Odczyt administracyjny PostgreSQL:

```sql
SELECT seq, turn_id, session_path, body AS activity
FROM agent_events
WHERE root_session_id = 'ROOT_SESSION_ID'
  AND kind = 'turn.activity'
ORDER BY seq;
```

Odpowiednik w SQLite właściwego lokalnego journalu:

```sql
SELECT seq, turn_id, json_extract(body, '$.payload') AS activity
FROM events
WHERE root_session_id = 'ROOT_SESSION_ID'
  AND kind = 'turn.activity'
ORDER BY seq;
```

Samo zapisanie `turn.activity` nie oznacza dostarczenia do analityki: kolektor nadal projektuje tylko odczytane strumienie przypisane do konta. W trybie `local` wynik jest w IndexedDB `crystal-product-analytics`, store `events`, w `event.data` typu `agent.activity`. `readLocalAnalytics()` pokazuje pierwsze 20 oczekujących faktów, więc duży raport może zajmować więcej niż jeden podgląd. Po włączeniu transportu pełne dozwolone metadane trafiają do naszej tabeli `product_analytics_events.payload`; wybrana projekcja etykiet i identyfikatorów trafia następnie do PostHoga.

Przykład odczytu potrzeb, wykonanych kategorii i etapów z naszej bazy:

```sql
SELECT e.occurred_at,
       e.payload->'data'->>'checkpointId' AS checkpoint_id,
       e.payload->'data'->>'source' AS source,
       e.payload->'data'->>'coverage' AS coverage,
       e.payload->'data'->>'partIndex' AS part_index,
       e.payload->'data'->>'partCount' AS part_count,
       item->>'goalId' AS goal_id,
       item->>'phaseId' AS phase_id,
       item->>'rootGoalId' AS root_goal_id,
       item->>'parentGoalId' AS parent_goal_id,
       item->'labels' AS performed,
       item->'requestedLabels' AS requested,
       item->'missingCapabilities' AS missing,
       item->>'status' AS status,
       item->>'supersedes' AS supersedes
FROM product_analytics_events e
CROSS JOIN LATERAL jsonb_array_elements(e.payload->'data'->'items') AS item
WHERE e.user_id = 'USER_ID'
  AND e.payload->'data'->>'type' = 'agent.activity'
  AND e.payload->'data'->>'rootSessionId' = 'ROOT_SESSION_ID'
ORDER BY e.occurred_at, e.event_id;
```

To historia deklaracji, także wcześniejszych blokad; przy wyborze bieżącego stanu należy uwzględnić korekty `supersedes`. Puste `items` oznaczające brak pokrycia nie pojawią się w powyższym rozwinięciu — trzeba odczytać także sam fakt z `coverage`/`unavailableReason`. Do liczenia potrzeb należy użyć `count(DISTINCT item->>'goalId')` dla wykonań korzenia (`sessionDepth = 0`), a etapów `count(DISTINCT item->>'phaseId')`. Sumowanie liczby zdarzeń albo `goal_count` z kolejnych checkpointów zawyża wynik. Zachowane są odrębne relacje podagentów; brak jawnego powiązania celu nie jest dowodem nowej potrzeby użytkownika.

Ostatnie zdarzenia danego użytkownika:

```sql
SELECT occurred_at, received_at, time_quality,
       payload->>'platform' AS platform,
       payload->>'actor' AS actor,
       payload->'data' AS data
FROM product_analytics_events
WHERE user_id = 'USER_ID'
ORDER BY occurred_at DESC, event_id
LIMIT 100;
```

Przebieg konkretnej tury agenta, z identyfikatorami pozwalającymi łączyć starty i wyniki:

```sql
SELECT occurred_at,
       payload->'data'->>'type' AS event_type,
       payload->'data'->>'status' AS status,
       payload->'data'->>'toolCallId' AS tool_call_id,
       payload->'data'->>'name' AS tool_name,
       payload->'data'->>'errorCode' AS error_code,
       payload->'data'->>'reason' AS opportunity
FROM product_analytics_events
WHERE user_id = 'USER_ID'
  AND payload->'data'->>'taskId' = 'TURN_ID'
ORDER BY occurred_at, event_id;
```

Przy identycznych timestampach sortowanie po `event_id` tylko stabilizuje wynik; nie odtwarza kolejności wykonania. Numer źródłowego rekordu dziennika nie jest osobnym polem JSON analityki.

Najczęstsze kody nieudanych narzędzi z ostatnich siedmiu dni:

```sql
SELECT payload->'data'->>'name' AS tool_name,
       payload->'data'->>'errorCode' AS error_code,
       count(*) AS failures
FROM product_analytics_events
WHERE occurred_at >= now() - interval '7 days'
  AND payload->'data'->>'type' = 'agent.tool'
  AND payload->'data'->>'status' = 'failed'
GROUP BY 1, 2
ORDER BY failures DESC;
```

Gotowe widoki dla lejka i retencji:

```sql
SELECT * FROM product_analytics_funnel WHERE user_id = 'USER_ID';
SELECT * FROM product_analytics_value_retention WHERE user_id = 'USER_ID';
```

Lejek przechowuje pierwsze osiągnięcie etapów przez konto: uruchomienie → gotowość → udane otwarcie dokumentu → zapisana praca. Daje m.in. `time_to_ready`, `time_to_value`, `activated_in_7d` i informację, czy siedmiodniowe okno już się zamknęło. To nie osobny lejek każdej wizyty.

Retencja wartości sprawdza powrót do zapisanej pracy w oknach W1: dni 7–13, W2: 14–20, W4: 28–34 od pierwszej wartości, według dat UTC. `retained = null` oznacza niezamknięte okno obserwacji, nie brak powrotu. Liczy również kwalifikującą się pracę agenta. Porzucenia wnioskujemy z braku kolejnego etapu po ustalonym czasie; nie mamy bezpośredniego zdarzenia „porzucił”.

### Z PostHoga i Sentry po konfiguracji kont

PostHog otrzymuje m.in. `app.started`, `document.open`, `agent.task`, `agent.tool`, `agent.opportunity`, opcjonalne `agent.activity` oraz dzienne `activity.active_day` i `activity.value_day`. **Eksport jest wyborem pól, nie kopią JSON-a z PostgreSQL.** `distinct_id` to rotowany, niejawny `subjectId`, a nie identyfikator auth. Profile osób zawierają wybrane zamknięte role; bez e-maila/imienia. Po usunięciu historii nowa zgoda używa nowej tożsamości. Wspólne właściwości to m.in. `platform`, `storage`, `actor` i opcjonalne `$session_id`; źródłowe `installId`, `launchId` i dokument pozostają do odczytu w naszej bazie.

W `agent.activity` wybrane właściwości obejmują źródło/pokrycie/status, rewizję, finał/kontynuację, części raportu, głębokość i przyczynę niedostępności. `activity_items` zawiera ogólne `labels`, `requested_labels`, `missing_capabilities`, status i haszowane identyfikatory celu/etapu/checkpointu/korekty wraz z pochodzeniem korzenia. Nie eksportujemy kluczy opisowych celu/etapu, promptu, odpowiedzi, kodu, ścieżek ani wyników narzędzi. Filtr obronny odrzuca niedozwolony format i oczywiste sekrety; poprawny slug nie gwarantuje anonimowości.

Raporty liczą unikalne cele/etapy, uwzględniają `supersedes` w zakresie osoby/celu/checkpointu i nie sumują części ani kolejnych obserwacji tego samego celu. Kolejność rewizji obowiązuje w jednej turze; pomiędzy turami pierwszeństwo ma czas obserwacji. Potrzeby użytkownika pochodzą z celów korzenia; podagent nie staje się automatycznie nową potrzebą. Raporty aktywności nie tworzą dodatkowych spanów AI.

Dzienne sygnały retencji są ograniczone do jednego aktywnego dnia i jednego dnia zapisanej wartości na konto/dzień UTC, z czasem wystąpienia offline i trwałą deduplikacją między urządzeniami. Kolejka oczekujących dni zachowuje sygnał przy chwilowym zapełnieniu kolejki eksportu. `product_analytics_retention_coverage` ujawnia luki pojemności/puli/okresu/wygaśnięcia. Brak obserwacji nie zawsze oznacza churn. Siedem raportów jest zarządzanych przez skrypt `apps/server/scripts/posthog/provision-dashboard.ts`; nowe wykresy nie zużywają osobnej puli zdarzeń.

Zakończona tura dodatkowo daje `$ai_trace`, a zakończone narzędzie `$ai_span`. Mają wyliczone `$ai_trace_id`, identyfikator spana i jego rodzica, nazwę, status oraz flagę błędu. Span może mieć `error_code`. Nazwa toola i jego kod błędu trafiają do tego eksportu AI; zwykły produktowy `agent.tool` nie zawiera wszystkich tych pól. Obecny projector nie podaje `durationMs`, więc nie powstaje `$ai_latency`. Nie ma `$ai_generation`, promptów, odpowiedzi, liczby tokenów, modelowych kosztów ani automatycznej oceny rezultatu.

Najpełniejszy odczyt pojedynczej tury jest dziś w PostgreSQL. PostHog nadaje się do zbiorczych analiz i oglądania wyeksportowanych trace/spanów oraz replayów. Dashboard PostHoga jest osobnym zarządzanym zasobem; definicje znajdują się w prywatnych skryptach serwera, a stan utworzenia opisuje instrukcja operacyjna.

Sentry służy szczegółom awarii: oczyszczone wyjątki JS/React i natywne minidumpy. W JS zachowujemy typ wyjątku, identyfikator, czas, wersję, opcjonalny identyfikator użytkownika, dozwolone pliki aplikacji z numerami linii/kolumn i debug ID. Komunikat to `[redacted]`; nie wysyłamy zmiennych, treści źródłowego dokumentu ani pełnych lokalnych ścieżek. Minidumpy są binarnymi raportami procesu i mogą zawierać fragmenty jego pamięci — nie mają takiej samej gwarancji usunięcia treści jak zdarzenia JSON.

Replay rekonstruuje UI wokół Metala, maskuje tekst i inputy, nie przechwytuje konsoli ani treści żądań i nie nagrywa natywnych pikseli Metala. Nie odczytamy z niego wpisanego promptu. Pełnego pokrycia awarii oddzielnych helperów i procesów Apple nie zapewnia reporter głównego procesu.

## Jak długo mamy dostęp i skąd mogą wynikać braki

- Główna kolejka lokalna: do 100 000 zdarzeń / 128 MiB / 90 dni. Lokalna kolejka JS dla Sentry: do 5 000 / 32 MiB / 30 dni. Natywna: do 20 raportów / 64 MiB / 30 dni, maksymalnie 16 MiB na raport.
- PostgreSQL zachowuje surowe fakty przez 90 dni od odbioru; dzienne agregaty pracy i informacje o osobach mają osobną retencję około 13 miesięcy. Widok kohort obejmuje pierwszą wartość z ostatnich 12 miesięcy. Sprzątanie odbywa się przy kolejnych zapisach, nie jest gwarancją usunięcia dokładnie w sekundzie upływu terminu.
- Błędy i podstawowe fakty nie mają losowego próbkowania, ale skończona kolejka może odrzucać dane po osiągnięciu limitu. `health` pokazuje straty, wygaśnięcia i konflikty. Nie jest to obietnica nieskończonej historii offline.
- Nie przejmujemy anonimowych kolejek po zalogowaniu. Fakty zachowują oryginalne generacje zgody. Zmiana konta, wycofanie i usunięcie historii odrzucają spóźnione zapisy także po ponownej zgodzie.
- PostHog/Sentry mają oddzielne pule. Ich wyczerpanie nie oznacza, że surowy fakt już zapisany w naszej bazie znika. Eksporter PostHoga ma limit 10 000 oczekujących projekcji. Dzienny outbox retencji oczekuje na miejsce; zwykły pominięty eksport i fakty sprzed włączenia eksportera nie mają automatycznego backfillu. Usunięcie danych nie zwraca zużytej puli.
- Retencja danych już przyjętych przez PostHog/Sentry zależy od konfiguracji danego konta. Kolejka SDK nagrania nie jest naszym trwałym archiwum offline.

Instrukcja aktywacji usług i limitów znajduje się w [dokumencie wdrożeniowym](analytics-dry-run.md).

Domyślne flagi nadal pozostają `AGENT_ACTIVITY_REPORTS_ENABLED=false` i `VITE_ANALYTICS_MODE=local`. Włączenie raportowania nie włącza transportu zdalnego. Gotowość prawna i wdrożeniowa nie wynika z testów ani samych kluczy dostawców: zgody/opt-in i trwałe zlecenia usuwania są zaimplementowane, lecz wymagają pilotażu i dokumentów operatora. PostHog wymaga dowodu usunięcia zdarzeń/profilu/replayów; Sentry pozostawia jawne `needs_operator`, gdy nie można bezpiecznie usunąć dokładnego celu. Logowanie/subskrypcje providerów są poza zakresem. Testy struktury i scripted runtime nie mierzą trafności etykiet, częstości pominięć ani opóźnienia prawdziwych modeli.

## Źródła w aktualnym worktree

- [Kontrakt wszystkich zdarzeń produktu](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/server/api-contracts/src/product-analytics/contract.ts)
- [Kontrakt wewnętrznych raportów](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/server/api-contracts/src/agent/activity-report.ts), [kontroler checkpointów](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/.private/crystal-server/apps/server/src/features/agent/application/activity/activity-controller.ts) i [granica publicznego timeline](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/agent/domain/agentTimeline.ts)
- [Projector danych agenta](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/product-analytics/core/agentFacts.ts) i [miejsce podłączenia do strumienia](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/agent/application/agentSessionService.ts)
- [Kolektor i publiczny podgląd lokalny](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/product-analytics/core/productAnalytics.ts)
- [Obserwacja zapisanej pracy](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/product-analytics/core/observeMeaningfulWork.ts)
- [Pomiar obecności](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/app-usage/core/usageTracker.ts)
- [Projekcja do PostHoga](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/.private/crystal-server/apps/server/src/features/product-analytics/application/project-analytics.ts)
- [Tabele i widoki SQL](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/.private/crystal-server/apps/server/src/platform/persistence/migrations/076_product_analytics.sql) oraz [zapis i retencja](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/.private/crystal-server/apps/server/src/features/product-analytics/adapters/outbound/postgres-analytics-store.adapter.ts)
- [Filtrowanie wyjątków JS](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/observability/redactDiagnostic.ts), [SDK i replay](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/observability/createBrowserObservability.ts), [natywne raporty](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/apps/native/src-tauri/src/native_crash.rs)
