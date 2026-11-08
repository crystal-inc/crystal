# Analityka Crystal — obsługa i uruchomienie

Stan implementacji: 8 listopada 2026. Zmiany są w worktree `codex/production-analytics`, w repozytorium aplikacji i prywatnym repozytorium serwera. Nie zostały wdrożone na produkcję. Zapisanie kluczy nie włącza zbierania.

## Gdzie oglądamy dane

PostHog EU, projekt Crystal (`339913`), jest głównym panelem analityki produktu i agenta. Sentry (`crystal-wc/crystal-desktop`) służy do błędów. Własne dzienniki, IndexedDB i PostgreSQL obsługują źródłowe fakty, offline, ponowienia, zgody, usuwanie i wspólne limity; nie wymagają budowania drugiego panelu analitycznego.

Utworzony [dashboard Crystal — product and agent analytics](https://eu.posthog.com/project/339913/dashboard/1094915) zawiera siedem raportów: retencję aktywnych użytkowników, retencję wartościowej pracy, lejek start → gotowość → otwarcie dokumentu → zapisana wartość, wykonane zastosowania agenta, potrzeby użytkowników, brakujące możliwości i pokrycie klasyfikacji/eksportu. Definicje są w prywatnym `apps/server/scripts/posthog/`. Tryb bez `--apply` jest lokalnym podglądem; zapis do konta wymaga osobnego prywatnego klucza zarządzającego. Ponowne wykonanie uzgadnia te same zasoby po znacznikach, nie tworzy kolejnych dashboardów.

W PostHogu: Product analytics/Dashboards dla wyników, Activity dla `agent.task`, `agent.tool`, `agent.activity`, `agent.opportunity`, `activity.active_day`, `activity.value_day`; AI observability/Traces dla `$ai_trace` i `$ai_span`; Session replay dla dopuszczonych nagrań. Wszystkie siedem zapytań zostało przyjętych przez rzeczywiste API PostHoga (HTTP200) 8 listopada 2026. Puste wykresy przed aktywacją są oczekiwane. Utworzenie raportów nie oznacza dostarczenia danych.

## Agent i kategorie

Zwykłe wyniki tur i narzędzi pochodzą z istniejącego dziennika aplikacji. Przy osobnej fladze operatora `AGENT_ACTIVITY_REPORTS_ENABLED=true` i aktualnej zgodzie na produkt/kategorie ten sam pracujący agent dopisuje ogólne etykiety pracy, żądanych celów i brakujących możliwości. Nie ma drugiego modelu, klasyfikacji w tle ani płatnego LLM judge. Tokeny i ewentualna ograniczona kontynuacja należą do pracującego agenta; narzut na prawdziwych modelach nie był zmierzony.

Etykiety są dynamicznymi, ograniczonymi slugami, np. `code-to-design`; nie zamykamy ich do enumu. Obronne filtrowanie odrzuca niedozwolone formaty i oczywiste treści, ale poprawny slug nie jest matematyczną gwarancją anonimowości. Wymagamy ogólnych nazw czynności; nie wysyłamy promptów, odpowiedzi, kodu, wyników narzędzi, nazw klientów, ścieżek ani kluczy. PostHog otrzymuje wybrane `activity_items` z etykietami i haszowanymi identyfikatorami. Pełny własny fakt zachowuje kontrakt źródłowy.

Kontrolne raporty, schema wyjściowa i narzędzia kończące nie są elementami publicznego czatu. Zgoda jest przypisana do tury i dziedziczona przez podagentów. Hosted sprawdza aktualny stan serwera; lokalny helper sprawdza dopuszczone potwierdzenie, generację i trwałą lokalną blokadę bez żądania sieciowego przy każdym checkpointcie. Połączenie z SaaS nadal wymaga świeżego stanu online. Cofnięcie zgody nie może odsłonić wewnętrznego protokołu przy ponowieniu tury. Hosted zapis używa wspólnej blokady publikacji konta. Lokalny helper sprawdza lokalne potwierdzenie i jego trwałą blokadę; ten odczyt i późniejszy zapis SQLite nie są jedną rozproszoną transakcją. Oryginalna generacja w zdarzeniu uniemożliwia późniejszy eksport pod nową zgodą.

Liczymy odrębne cele, nie liczbę checkpointów. Raporty wybierają najnowszą obserwację etapu według czasu wystąpienia, a korekty wskazują checkpoint w obrębie tego samego użytkownika/celu. Rewizje instrukcji są lokalne dla tury, nie stanowią globalnego zegara. Nie uruchamiamy dodatkowego modelu do łączenia synonimów kategorii.

## Retencja i zużycie

Eksportuje się najwyżej jeden `activity.active_day` oraz jeden `activity.value_day` na konto i dzień UTC. Pierwszy pochodzi z rzeczywistej aktywności, drugi ze skutecznie zapisanej pracy. Zapis wielu operacji nie tworzy tylu samych sygnałów retencji. Deduplikacja jest trwała, obejmuje urządzenia, restart i ponowienia; zachowuje czas wystąpienia offline, nie datę późniejszego wysłania.

Pełna kolejka dostawcy nie gubi automatycznie oczekującego dnia po potwierdzeniu surowego faktu: dzienna kolejka oczekuje na miejsce. Granice przechowywania i wycofanie zgody nadal obowiązują. Widok `product_analytics_retention_coverage` pokazuje luki `queue_capacity`, `quota`, `billing_window`, `expired`. Dostawca nie może pokazać zdarzenia, którego nie przyjął; przed uznaniem brakujących powrotów za churn należy sprawdzić to pokrycie. Wyniki obejmują osoby, które wyraziły zgodę, a nie wszystkie zarejestrowane konta.

Samo tworzenie kohort i wykresów nie zużywa kolejnych zdarzeń. Dwa sygnały dziennie dla 5 000 osób aktywnych przez wszystkie 30 dni to 300 000 zdarzeń. To przykład budżetu retencji, nie prognoza całego ruchu Crystala. Błędy, onboarding i agent mają dodatkowy wolumen. Profile PostHoga używają rotowanego, niejawnego `subjectId` i wybranych zamkniętych ról; bez e-maila i imienia. Retencja użytkowników nie wymaga płatnego Group Analytics.

Stałe wspólne pule na zweryfikowany okres dostawcy: 1 000 000 prób produktu, 100 000 AI, 5 000 przyjęć replayu, 5 000 prób błędów Sentry łącznie JS/native. Ponowienia również zużywają próby. Usunięcie konta nie oddaje zużytego limitu. Natywne załączniki mają domyślnie **0 bajtów**. Przekroczenie puli nie uruchamia płatnego overage. Limity kont dostawców muszą nadal blokować płatności; publiczny klucz może zostać nadużyty poza naszą integracją.

## Zgody, offline i usuwanie

Nieznana lub wyłączona zgoda blokuje opcjonalny zapis przed utworzeniem tożsamości/analitycznego faktu. Nie przejmujemy starej anonimowej kolejki po logowaniu. Generacje konta/urządzenia i trwały stan IndexedDB odrzucają spóźnione zapisy także po re-opt-in i zmianie konta. Zwykłe zamknięcie aplikacji i chwilowo nieznana sesja wstrzymują wysyłkę, zachowując poprawne zaległe dane. Wycofanie zgody usuwa odpowiednie oczekujące dane; nie oznacza automatycznie usunięcia historii już u dostawców. Wcześniej zweryfikowane potwierdzenie może podtrzymać wyłącznie lokalne zbieranie przez siedem dni od ostatniej weryfikacji online, także po restarcie dla chronionej, zapamiętanej tożsamości konta. Potwierdzenie jest związane z API, urządzeniem, wyborem i trwałą generacją; samo nie wybiera konta ani nie zastępuje logowania. Użycie offline nie przedłuża terminu. Wygaśnięcie zatrzymuje nowe fakty i zachowuje prawidłową kolejkę. Po powrocie online aktualna zgoda dopuszcza synchronizację albo odrzuca dane ze starymi generacjami. HTTP401/403 i jawne wycofanie nie są traktowane jako brak internetu. Urządzenie offline nie dowie się natychmiast o wycofaniu na innym urządzeniu; oryginalna generacja nie pozwoli wyeksportować takich danych po ponownym udzieleniu zgody. Replay i raw-memory nie są uruchamiane z potwierdzenia offline.

Przy pierwszym użyciu zdalnej analityki pojawia się nieblokujące zaproszenie do wyboru prywatności. Wszystko jest domyślnie wyłączone. Kontynuacja bez udostępniania zapisuje lokalne odrzucenie i nie zmienia zgód innych urządzeń. Późniejsze ustawienia są w Profile/Privacy; jawne zmiany ustawień mogą zmienić uprawnienia konta i tego urządzenia. Edytor i agent działają bez zgody; brak internetu nie jest blokadą wejścia do aplikacji.

Replay i diagnostyka są osobnymi wyborami. Wysyłka natywnej pamięci wymaga oddzielnej zgody, `ANALYTICS_NATIVE_RAW_REPORTS_ENABLED=true`, zweryfikowanego okresu i dodatniego budżetu bajtów. Żaden budżet nie zastępuje zgody.

Replay odtwarza DOM WebView wokół edytora, bez pikseli natywnego Metala. Tekst, pola i obrazy są maskowane, console/network body/header capture wyłączone. Wycofanie zgody przerywa transport SDK przed shutdown; żądania mają własne terminy. Własne żądania produktu i diagnostyki mają wspólny, przenośny limit 60 sekund dla całej próby, obejmujący dopuszczenie oraz odpowiedź HTTP; wycofanie przerywa je natychmiast. Brak odpowiedzi zachowuje zdarzenie z tym samym identyfikatorem do ponowienia. Bajtów już odebranych przez dostawcę nie można odwołać.

Natywny reporter używa kontrolowanego adaptera silnika minidumper/crash-handler i typów protokołu Sentry, a nie stale zainstalowanego `MinidumpIntegration`. Handler jest dołączany po zweryfikowaniu tożsamości i odrębnej zgody. Wycofanie odłącza go i zatrzymuje proces reportera; ponowna zgoda może go uruchomić. Raport zachowuje zgodę z momentu przechwycenia. Start procesu przed odtworzeniem bieżącej tożsamości/zgody nie jest objęty raw capture. Zajęta blokada prywatności powoduje natychmiastowe pominięcie z licznikiem `captureBusy`, zamiast czekania na wątki zatrzymanego procesu. Utrata zasilania, OS kill, procesy WKWebView/GPU i osobne helpery nie są automatycznie pokryte.

Jawne żądanie usunięcia historii lub usunięcie konta tworzy trwałe zlecenia. Tożsamość dostawcy jest rotowana; zlecenie przeżywa usunięcie rekordu auth. Pierwsza próba czeka dziesięć minut na zakończenie dopuszczonych wcześniej żądań, później używa leasingu i ponowień. PostHog wymaga dowodu usunięcia zdarzeń, profilu i replayów; samo HTTP202 nie kończy zlecenia. Brak klucza/błąd/nieobsługiwany format nie oznacza sukcesu. Sentry może wymagać interwencji dla dokładnych zdarzeń/załączników i współdzielonych issue: automatycznie nie usuwamy issue innych użytkowników. Stan `needs_operator` pozostaje jawny. Ukończone zlecenia usuwają zachowane identyfikatory/dowody celu.

## Konfiguracja i uruchomienie

Publiczne klucze są w ignorowanym `apps/native/.env.local` oraz Variables repozytorium `crystal-inc/crystal-releases`. Prywatny `SENTRY_AUTH_TOKEN` istnieje wyłącznie jako release Secret. Lokalny launcher przekazuje `.env.local` również do Cargo; samo odczytanie przez Vite nie wystarcza. Flaga agenta jest przekazywana jako jawny parametr kompilacji do izolowanego helpera mimo `env_clear`.

Konfiguracja serwerowa jest w ignorowanym `.private/crystal-server/apps/server/.env.local`, a na OVH w `/etc/crystal/api.env`; code-only deploy jej nie nadpisuje. Klucz zarządzający PostHoga jest zapisany jako `ANALYTICS_POSTHOG_MANAGEMENT_TOKEN` w lokalnym ignorowanym pliku backendu (prawa `0600`) i w GitHub Environment `production` repozytorium `crystal-inc/crystal`. Host/projekt są tam Variables. GitHub nie kopiuje go automatycznie na OVH; szablon `deploy/ovh/api.env.example` przypomina wymagane ustawienia. Klucz nigdy nie należy do `VITE_*`, desktopu ani treści repozytorium. Potrzebne są host API `https://eu.posthog.com`, projekt `339913` i osobny token z minimalnymi zakresami. Klucz ingest (`phc_`) nie daje odczytu, dashboardów ani usuwania.

Migracje **077–081** są dodane do rzeczywistego runnera. Wydanie musi zawierać zarówno zmiany aplikacji, jak i właściwą wersję prywatnego backendu. Przygotowany PR konfiguracji wydań: https://github.com/crystal-inc/crystal-releases/pull/14 — nadal draft, bez uruchamiania wydania.

Kontrola konfiguracji, bez wysyłki i wyświetlania kluczy:

```sh
node --env-file=apps/native/hosted.env --env-file=apps/native/.env.local --env-file=.private/crystal-server/apps/server/.env.local --import tsx scripts/analytics-readiness.ts
```

`--require-remote` zwraca błąd przy brakujących ustawieniach. Raport sprawdza podane ustawienia dla hostowanego wydania, nie potwierdza zgodności prawnej, dostarczenia ani poprawności stack trace. `apps/native/hosted.env` dostarcza istniejący produkcyjny adres API; lokalny launcher może wstrzykiwać adres własnego dev stacka. Sekret do symboli istnieje w CI, więc jego brak w raporcie lokalnym jest oczekiwany. Okresy `ANALYTICS_POSTHOG_PERIOD_START/END` i `ANALYTICS_NATIVE_PERIOD_START/END` muszą pochodzić z rzeczywistych granic dostawcy; po końcu okresu wysyłka staje. Nie odnawiamy ich przez zgadywanie ani nie podnosimy puli automatycznie.

Przed aktywacją pozostały: właściwe dokumenty/umowy przetwarzania i informacja o zgodach, faktyczne okresy/zero-overage, backend/migracje i dopiero podpisana aplikacja testowa. Na niej trzeba potwierdzić dostarczenie, symbolikację JS/native, replay w WebView, offline/restart, zgody i usuwanie oraz jakość/narzut raportów prawdziwego agenta. Testy deterministyczne i lokalny minidump nie zastępują tego pilotażu. Subskrypcji/logowania providerów w tej zmianie nie modyfikujemy.

## Potwierdzona weryfikacja

Końcowy zestaw klienta: 110/110 testów w 21 plikach, pełna kontrola TypeScript i ESLint 23 plików — poprawne. Serwer: 95 testów analityki/konfiguracji/dostępu, dodatkowo osiem testów poprawki zapytań, pełny TypeScript oraz 30 testów integracyjnych na prawdziwym PostgreSQL. Natywny kod: pełne `cargo check --tests --locked`, 15 testów lekkiego zestawu z rzeczywistym źródłem i osobne próby procesów z awarią. Cały linkowany zestaw natywnej aplikacji został przerwany podczas kosztownej kompilacji renderera; nie jest oznaczony jako zaliczony. Operator/readiness/symbole: pięć testów; kontrakt wdrożenia: 30 testów; release CI: 75 testów Node, TypeScript i YAML. Siedem zapytań przyjętych przez PostHoga, dashboard ma siedem zapisanych kafelków. To nie zastępuje próby podpisanego wydania i realnego modelu.

## Przygotowanie dzisiejszego builda bez migracji

8 listopada 2026 sprawdzono GitHub: PR14 konfiguracji wydań nadal jest otwarty jako draft, a kod aplikacji i prywatnego helpera pozostaje w niezatwierdzonym worktree. Ustawienia następnego wydania w `crystal-inc/crystal-releases` przygotowano jako `VITE_ANALYTICS_MODE=remote` i `AGENT_ACTIVITY_REPORTS_ENABLED=true`; obecność publicznych ustawień SDK i sekretu do symboli została potwierdzona bez wyświetlania wartości. Nie uruchomiono builda, wdrożenia ani migracji. Zmienne zaczną być używane przez workflow po włączeniu przygotowanego PR-a. Domyślne wartości w kodzie i lokalne ustawienia deweloperskie pozostają bezpieczne.

Instalator można skompilować przed migracjami. Zdalna analityka nadal potrzebuje backendu obsługującego `privacyGet`, zgody, rezerwacje pul i ingest. Nowa instalacja bez takiego backendu nie ma zweryfikowanego potwierdzenia zgody, więc nie tworzy opcjonalnej kolejki na zapas. Późniejsze uruchomienie zgodnego backendu pozwoli aktywować przygotowaną paczkę przez zwykłe odświeżenie uprawnień; flagi zdalnego zbierania muszą być uwzględnione już w tej paczce.

Pozostałe kroki: opublikować sprawdzone źródła aplikacji/helpera i włączyć konfigurację CI; ustawić na serwerze rzeczywiste okresy i blokady płatnych przekroczeń; osobno zaplanować wdrożenie backendu z migracjami 077–081; po jego zatwierdzeniu potwierdzić działanie podpisanego wydania u dostawców. Produkcyjny start backendu uruchamia runner migracji, dlatego wdrożenie nowego backendu również należy odłożyć do zgody na ten etap.

Pełne natywne raporty mają nadal nasz limit 0 bajtów. [Aktualny research darmowego przydziału Sentry](research/2026-11-08-sentry-native-free-budget.pl.md) potwierdza 1 GB attachments w Developer i rozróżnia przetworzenie minidumpa od jego przechowywania. Konserwatywny kandydat do późniejszej aktywacji to 100 000 000 bajtów kopert na okres, po sprawdzeniu pozostałego przydziału organizacji i ustawień przechowywania. W tym kroku nie zmieniono limitu ani ustawień konta.
