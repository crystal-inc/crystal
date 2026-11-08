# Wewnętrzne raporty pracy agenta

Stan wdrożenia: 8 listopada 2026. Mechanizm jest domyślnie wyłączony (`AGENT_ACTIVITY_REPORTS_ENABLED=false`). Konta SaaS i klucze są przygotowane; zbieranie pozostaje wyłączone do pilotażu. Nie ma dodatkowego klasyfikatora ani zmiany logowania dostawców. Aktualny stan: [instrukcja operacyjna](analytics-operations.pl.md). Włączenie tej flagi nie włącza zdalnej analityki.

## Kto tworzy dane i kiedy

Kategorie wymyśla **ten sam agent, który wykonuje zadanie**, na podstawie kontekstu, który już ma. Nazwy są otwartymi, krótkimi etykietami, np. `code-to-design`, a nie zamkniętym enumem. Aplikacja sprawdza strukturę, powiązania i pokrycie, nadaje własne identyfikatory i trwale zapisuje wynik. Nie pyta drugiego LLM-a i nie grupuje automatycznie podobnych słów. `create-code` i `code-generation` mogą początkowo być odrębnymi nazwami.

Agent może zapisać checkpoint po istotnym etapie przez `record_activity`. Zakończenie jest kontrolowane przez hosta: w pętli serwerowej wymagany jest `finish_turn({answer, activity})`; natywne adaptery Codexa i Claude wymagają strukturalnego wyniku `{answer, activity}`. Poprawny terminalny raport w pętli serwerowej nie wymaga kolejnego wywołania modelu. Brak lub odrzucony wynik powoduje najwyżej jedną prywatną próbę poprawienia przez tego samego agenta. Nie jest to osobna klasyfikacja w tle; dodatkowa próba i tokeny korzystają ze zwykłego budżetu tury. Czasu i jakości prawdziwych modeli jeszcze nie zmierzono. Gdy po poprawce nadal nie ma bezpiecznego pola odpowiedzi, tura kończy się zwykłym błędem modelu; nie publikujemy surowego raportu jako odpowiedzi. Natywna ścieżka może zachować poprawne pole odpowiedzi i osobno oznaczyć brak metadanych.

## Co dokładnie zapisujemy

Dziennik zawiera zdarzenie `turn.activity`:

- `checkpointId`, `batchKey`, wersję 1, czas `recordedAt`, flagę `final` oraz `continuation`;
- `inputRevision`, `coverage` (`complete`, `partial`, `unavailable`), źródło `agent_reported` lub `host_observed`; dla braku raportu powód `missing`, `malformed`, `interrupted` lub `overflow`;
- pozycje celu/etapu: `goalKey`, `phaseKey`, opcjonalny `goalRef`, identyfikatory nadane przez hosta `goalId`, `phaseId`, `rootGoalId`, `parentGoalId`;
- `requestedLabels` — o co proszono, `labels` — co agent deklaruje jako wykonaną pracę, `missingCapabilities` — zadeklarowane braki;
- status `completed`, `blocked`, `abandoned`, `in_progress` lub `unknown`, objęte rewizje `revisionRefs`, opcjonalne `supersedes` wskazujące checkpoint korygowany.

Raport nie zawiera promptu, odpowiedzi użytkownika, argumentów/wyników zwykłych narzędzi ani wewnętrznego rozumowania. Publiczna odpowiedź jest osobnym polem `answer` zwykłego wyniku tury, a nie polem analityki. Etykiety są deklaracjami modelu; wykonanie narzędzi, błędy i zapisane operacje pozostają osobnymi faktami hosta. `completed` w raporcie nie oznacza potwierdzonej satysfakcji użytkownika.

## Wiele celów, zmiany podejścia i awarie

Jeden cel zachowuje `goalKey`/`goalId`; zmiana podejścia dostaje nowy etap. Niezależny cel ma osobny identyfikator. Kontynuację znanego celu agent wskazuje jawnie przez `goalRef`; host sprawdza, czy należy on do tej samej rozmowy głównej. Nie łączymy celów przez podobny tekst lub czas. Rodzica celu nie zgadujemy — brak dowodu oznacza `null`.

Paczka mieści do 32 pozycji, każda do 16 etykiet w każdym polu. To ograniczenie jednej paczki, a nie całej rozmowy. Można zapisywać kolejne checkpointy. Manifest jest ograniczony do 64 celów oraz 128 niepokrytych rewizji naraz; podaje liczniki i informację o dalszych pozycjach. Potwierdzenie checkpointu zwraca następny manifest. Raport kompletny musi objąć rzeczywiście dostarczone wiadomości i zamknąć rozpoczęte etapy. Nieznany/niepełny kontekst należy oznaczyć jako częściowy lub niedostępny.

Początkowa prośba ma rewizję 0, dopiski mają stabilne kolejne numery. Dopiero potwierdzone dostarczenie agentowi zwiększa pokrycie wymagane na końcu. Nowy dopisek wygrywający wyścig z zakończeniem blokuje publikację starej odpowiedzi. Dziennik odtwarza checkpointy po restarcie; ponowienie tej samej paczki jest idempotentne. Przerwanie może pozostawić checkpointy i jawny brak końcowego raportu.

## Widoczność w aplikacji

Metadane, narzędzia kontrolne, ich wyniki i prywatne poprawki nie tworzą wiadomości, działań, artefaktów ani zmian dokumentu. Przy włączonym protokole surowy tekst modelu jest buforowany; aplikacja publikuje wyłącznie pole odpowiedzi wraz z atomowym zakończeniem tury. To oznacza brak stopniowego wyświetlania tekstu odpowiedzi w tym trybie. Zwykłe działania na dokumencie pozostają widoczne.

Instrukcja zabrania agentowi wspominania o raportach i telemetrii. Kod odrzuca rozpoznane nazwy protokołu i znaczniki raportu w odpowiedzi. To kontrola konkretnego kanału i formatu, nie dowód, że dowolny model nigdy nie napisze luźnej parafrazy. Surowa historia dostawcy/CLI może nadal zawierać wygenerowane metadane; ukrycie w interfejsie Crystal nie usuwa historii źródłowej dostawcy.

## Odczyt i granice eksportu

Źródło to trwały dziennik agenta: `journal.readEvents(rootSessionId, afterSeq, limit)`; filtr `payload.kind === 'turn.activity'`. Uprawnienia sesji obowiązują jak dla pozostałego dziennika. Własna analityka otrzymuje `agent.activity` z projekcji klienta, gdy aplikacja odczytuje strumień sesji; nie jest to niezależny serwerowy skaner wszystkich rozmów. Kolejka klienta wspiera zapis offline i ponowienia. Długie raporty są dzielone na stabilne części; do odtworzenia używamy identyfikatora checkpointu oraz `partIndex`/`partCount`.

Przy zweryfikowanej zgodzie na produkt i kategorie do PostHoga projektujemy wybrane ogólne etykiety `labels`, `requested_labels`, `missing_capabilities` w `activity_items`, haszowane identyfikatory i liczniki. Nie eksportujemy promptów, odpowiedzi, nazw/kluczy opisowych celów ani wyników narzędzi. Regex i modelowa instrukcja nie gwarantują anonimowości. Do analizy częstości należy liczyć unikalne `goalId`/`phaseId`, nie sumować pozycji wszystkich checkpointów. Dokładne tabele i przykłady odczytu zawiera [katalog danych](analytics-data-catalog.pl.md).

Zbieranie jest wyłączone do świadomego pilotażu. Niewidoczność technicznego raportowania nie zastępuje informacji o przetwarzaniu, podstawy prawnej, uprawnień do danych B2B, retencji i usunięcia danych pochodnych. Regex nie zapewnia, że modelowa etykieta jest anonimowa. Rozstrzygnięcia prawne i granice zgody opisuje [research](analytics-dynamic-activities.pl.md); konfiguracja klucza nie zamyka tych zadań.

## Weryfikacja implementacji

Przeszły 222 testy orkiestracji agenta w 21 zestawach, 168 testów projekcji i domeny interfejsu oraz osobny test renderowania czatu z technicznym znacznikiem. Dodatkowe testy obejmują adaptery natywne, dzienniki i eksport do dostawców. Przeszły lint, kontrola typów serwera i kontrola semantyczna pięciu zmienionych modułów klienta z rzeczywistą konfiguracją TypeScript. To dowody wcześniejszego etapu. Bieżąca implementacja zgód została dodatkowo sprawdzona na prawdziwym PostgreSQL, zainstalowanych SDK i w natywnych procesach fatal-crash; wyniki końcowej weryfikacji znajdują się w instrukcji operacyjnej. Nie uruchamiano prawdziwych płatnych modeli.
