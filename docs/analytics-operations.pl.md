# Analityka Crystal — obsługa i uruchomienie

Zakres pierwszego wdrożenia, 8 listopada 2026: PostHog, Sentry i analityka produktu. Raportowanie i dodatkowa analityka agenta zostały usunięte z aktywnego kodu. Pełna wcześniejsza wersja jest zachowana na gałęziach `codex/agent-analytics-saved`: aplikacja `8890fd843`, serwer `a62c5957`.

## Gdzie oglądamy dane

PostHog EU, projekt Crystal `339913`, jest głównym panelem produktu. [Dashboard Crystal](https://eu.posthog.com/project/339913/dashboard/1094915) ma przygotowane definicje retencji aktywności, retencji zapisanej wartości i lejka start → gotowość → otwarcie dokumentu → zapisana wartość. Aktualne definicje są w prywatnym `apps/server/scripts/posthog/`; stare puste raporty agenta nie oznaczają zbierania takich danych. Provisioning zapisuje tylko zarządzane zasoby, a tryb bez `--apply` pokazuje plan.

Sentry: organizacja `crystal-wc`, projekt `crystal-desktop`. Issues pokazują błędy JavaScript i dopuszczone natywne raporty; Releases i Debug Files służą do sprawdzenia symboli wydania. Utworzenie konta lub dashboardu nie potwierdza jeszcze odebrania danych z aplikacji.

## Zbieranie, zgody i offline

Wczesny dostęp: build `remote` udostępnia domyślnie, bez pytania przy starcie. Urządzenie, które jeszcze nie decydowało, zapisuje zgodę na produkt, replay i diagnostykę zwykłą ścieżką zgody (serwer ją rejestruje). W Settings → Privacy jest jeden przełącznik „Share usage data” (wszystko albo nic) i usuwanie wysłanych danych; wyłączenie zostaje zapamiętane. Natywna pamięć crasha nigdy nie jest włączana domyślnie. Przed szerszym udostępnieniem trzeba wrócić do zgody zgodnej z RODO. Edytor działa bez udostępniania danych. Nieznana zgoda blokuje zapis opcjonalnych faktów, zanim powstanie kolejka. Nie przypisujemy starej anonimowej kolejki do nowego konta.

Produkt i błędy używają trwałej lokalnej kolejki z pierwotnym czasem zdarzenia, ponowieniami i deduplikacją. Zwykłe zamknięcie i chwilowo nieznana sesja wstrzymują wysyłkę. Ważne potwierdzenie wcześniejszej zgody pozwala zbierać lokalnie przez siedem dni od weryfikacji online; użycie offline nie przedłuża terminu. Powrót online weryfikuje bieżące generacje zgody przed synchronizacją. HTTP401/403 i jawne wycofanie nie są traktowane jako brak internetu. Replay i pamięć crasha nie uruchamiają się z potwierdzenia offline.

Wycofanie usuwa odpowiednią kolejkę; historia już wysłana wymaga osobnego żądania usunięcia. Trwałe zlecenia przeżywają usunięcie konta. PostHog musi potwierdzić usunięcie zdarzeń, profilu i replayów; HTTP202 nie kończy zlecenia. Sentry może wymagać operatora dla dokładnych zdarzeń/załączników we współdzielonym issue. Nie kasujemy automatycznie issue innych osób.

## Limity i koszt

Konta dostawców działają na darmowych planach bez karty. To PostHog i Sentry
pilnują swoich pul; Crystal nie odtwarza ich rozliczeń, liczników miesięcznych ani
dat okresów. Nie ma ręcznego odnawiania env co miesiąc. Po osiągnięciu limitu
u dostawcy część danych może nie zostać przyjęta.

PostHog Free obejmuje obecnie 1 000 000 zdarzeń produktu i 5 000 replayów na
miesiąc; po wyczerpaniu puli zatrzymuje przyjmowanie kolejnych danych. Sentry
Developer nie przyjmuje kolejnych zdarzeń po wyczerpaniu limitu i nie ma płatnych
przekroczeń. Źródła: [PostHog pricing](https://posthog.com/pricing),
[Sentry quota](https://www.sentry.help/en/articles/13964891-i-ve-exhausted-my-quota-what-now).
Przed dodaniem karty lub zmianą planu należy ustawić limity wydatków u dostawcy.

Odpowiedź PostHoga HTTP200 może zawierać `quota_limited` i nie potwierdzać zapisu
zdarzenia. Eksporter traktuje odmowę limitową oddzielnie od dostarczenia i robi
przerwę przed ponowieniem; nie próbuje od razu wysłać całej oczekującej kolejki.
Przy błędach transportu i ograniczeniu API zachowuje zwykły backoff. Ograniczone rozmiarem
kolejki, limity rozmiaru raportu i fizycznej bazy nadal chronią zasoby aplikacji.

Retencja eksportuje najwyżej jeden `activity.active_day` i jeden `activity.value_day`
na konto i dzień UTC. Dwa sygnały dziennie dla 5 000 codziennie aktywnych osób
przez 30 dni to 300 000 zdarzeń; pozostałe akcje dochodzą do tej liczby. Same
wykresy i kohorty nie zużywają kolejnych zdarzeń. Luki w pokryciu są widoczne
w `product_analytics_retention_coverage`; odmowa dostawcy nie jest dowodem churnu.

## Replay i crashy

Replay rekonstruuje DOM WebView wokół edytora; nie nagrywa pikseli Metal ani całego ekranu. Tekst, pola i obrazy są maskowane; przechwytywanie console/network bodies i nagłówków jest wyłączone. Wycofanie od razu przerywa transport. Przyjęty replay ma dodatkowy limit czasu i rozmiaru po stronie aplikacji.

Natywny reporter dołącza handler dopiero po zweryfikowaniu konta i osobnej zgody na pamięć. Wycofanie odłącza handler i zatrzymuje reporter. Raporty zachowują zgodę z momentu przechwycenia. Nie obejmuje to automatycznie awarii przed odtworzeniem zgody, OS kill, utraty zasilania, WKWebView/GPU ani osobnych helperów. Nie da się zagwarantować przechwycenia każdej możliwej awarii procesu.

## Konfiguracja i wdrożenie

Publiczna konfiguracja SDK wydania jest w Actions Variables repozytorium `crystal-inc/crystal-releases`; DSN Sentry może być też istniejącym sekretem `VITE_SENTRY_DSN`. Prywatny `SENTRY_AUTH_TOKEN` jest wyłącznie sekretem kroku wysyłającego symbole, nigdy `VITE_*`. `VITE_ANALYTICS_MODE=remote` wymaga kompletu ustawień. Domyślny tryb lokalny nie ładuje dostawców.

Backend używa produkcyjnego `/etc/crystal/api.env`. Nie odczytujemy jego istniejącej zawartości podczas konfiguracji. [Procedura dopisywania](../deploy/ovh/analytics-env.md) pobiera nowy, zwalidowany zestaw z GitHub Environment `production` i pozwala administratorowi dopisać go raz, bez nowych stałych uprawnień. Klucz zarządzający PostHoga jest sekretem serwera, ograniczonym do projektu Crystal; klucz ingest nie daje odczytu ani usuwania danych.

Migracje 077–081 są zarejestrowane w runnerze; nie zmieniamy opublikowanych migracji przy wycofaniu raportowania agenta. Pozostawione nieużywane kolumny SQL nie uruchamiają zbierania. Wdrożenie musi zawierać dopasowaną aplikację i prywatny serwer. Standardowy deploy robi backup i kontrolę gotowości. Nie zmienia osobno istniejących flag katalogu zespołów.

## Weryfikacja

Przed pierwszym wydaniem należy uruchomić zgodny backend oraz podpisany build testowy. Następnie trzeba sprawdzić rzeczywiste odebranie zdarzenia/błędu, symbole JS/native, replay WebView, offline/restart, wycofanie i usuwanie. Testy kodu nie zastępują próby podpisanego wydania. Aktualny wynik wdrożenia i builda należy dopisać po ich zakończeniu.
