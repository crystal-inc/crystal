# Dane analityczne Crystal

Pierwsze wdrożenie obejmuje produkt, replay i błędy. Z agenta zbieramy tylko przebieg tury (start, wynik, silnik, model, zamknięty kod błędu, czas) wysłanej z bieżącej sesji aplikacji. Nie zbieramy raportów agenta, jego celów, kategorii, wywołań narzędzi, promptów ani odpowiedzi. Pełna poprzednia implementacja raportowania agenta jest zachowana w Git, poza aktywnym kodem.

## Fakty produktu

| Fakt                       | Co zapisujemy                                                 | Znaczenie                                                                  |
| -------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `app.started`, `app.ready` | typ zdarzenia, przy `app.ready` czas od startu strony         | start i osiągnięcie gotowości po zgodzie                                   |
| `agent.turn`               | status, silnik (`crystal`/`device`), id modelu, kod błędu, czas | tury wysłane w tej sesji; odtwarzana historia się nie liczy               |
| `feature.used`             | zamknięta nazwa funkcji                                       | pierwsze użycie narzędzia/panelu w sesji aplikacji (adopcja, nie aktywność); `comments` — pierwszy komentarz, `comments.agent` — pierwsze przekazanie wątku agentowi |
| `onboarding.step`          | zamknięta nazwa kroku i status                                | lejek onboardingu; nawigacja/pominięcie nie dowodzi odpowiedzi             |
| `document.open`            | lokalny identyfikator dokumentu, status, opcjonalny czas      | udane/nieudane wejście do dokumentu                                        |
| `work.persisted`           | dokument, operacja, identyfikator sekwencji, wersja definicji | skutecznie zapisana zmiana; bez treści dokumentu                           |
| `output`                   | zamknięty rodzaj i status                                     | eksport i import nowych plików; share nie jest jeszcze emitowany          |
| `presence`                 | ograniczony sygnał aktywności i przyrost czasu                | przybliżone użycie aplikacji, nie ciągła praca                             |
| `error`                    | zamknięty kod i opcjonalny dokument                           | wybrane granice błędów operacji; bez testowania każdego przycisku          |

Każdy fakt ma wersję schemy, UUID zdarzenia/instalacji/uruchomienia, pierwotny czas, platformę, build, tryb storage i pochodzenie zmiany. Opcjonalnie ma identyfikator dopuszczonego replayu oraz generacje zgody konta i urządzenia. Tożsamość PostHoga jest rotowanym, niejawnym `subjectId`; nie wysyłamy imienia ani e-maila. Do profilu trafia wybrana zamknięta rola. Odpowiedzi ankiety pozostają osobno w `account_onboarding`.

Zapisana zmiana dokumentu może pochodzić od człowieka, normalnego działania agenta lub MCP. Samo oznaczenie pochodzenia zmiany nie analizuje rozmowy ani działania agenta. Nie ma dodatkowych narzędzi, schem odpowiedzi ani kontynuacji modelu dla analityki.

## Co dostaje PostHog

Serwer przepuszcza tylko wybrane metadane: platformę, storage, pochodzenie, środowisko (`environment`), status, rodzaj operacji, krok onboardingu, zamknięty kod błędu, silnik i model agenta, nazwę funkcji oraz czas (`duration_ms`). Nie eksportuje treści dokumentu ani surowych identyfikatorów jego operacji. `presence` z rzeczywistą aktywnością staje się `activity.active_day`; zapis pracy staje się `activity.value_day`. Każdy sygnał najwyżej raz na konto/dzień UTC, także między urządzeniami i po ponowieniu offline.

Panel: [Crystal product analytics](https://eu.posthog.com/project/339913/dashboard/1094915). Events/Activity pokazują przyjęte zdarzenia; Insights/Dashboards pokazują retencję i lejki; Session replay pokazuje wyłącznie dopuszczone, maskowane sesje. Stare puste raporty agenta nie oznaczają aktywnej integracji.

## Co dostaje Sentry

Oczyszczone błędy JavaScript i wybrane odrzucone Promise/React errors oraz dopuszczone natywne raporty crasha. JS przechodzi przez redakcję i wspólną rezerwację limitu. Minidump może zawierać wrażliwą pamięć i dlatego ma osobną, domyślnie wyłączoną zgodę i limit bajtów. Replay nie jest przechowywany w Sentry.

## Jak dostać dane

- Na co dzień: PostHog do produktu, retencji i replayu; Sentry Issues/Releases do błędów i symboli.
- API PostHoga: osobny, serwerowy klucz zarządzający i projekt `339913`. Publiczny klucz aplikacji pozwala wysyłać, nie odczytywać danych.
- PostgreSQL operatora: `product_analytics_events` zawiera przyjęte fakty, `product_analytics_export` stan wysyłki, a `product_analytics_retention_coverage` luki pokrycia. Kontrola zgód, pul i usuwania ma osobne tabele z prefiksem `product_analytics_`.
- Offline na urządzeniu: trwała kolejka IndexedDB czeka na uwierzytelnione API i aktualną zgodę. To nie osobny panel ani kopia całej rozmowy.

Fakt w kolejce nie oznacza dostarczenia dostawcy. Pula, utrata zgody, czas retencji lub brak sieci mogą ograniczyć pokrycie. Szczegóły uruchomienia i ograniczeń: [instrukcja operacyjna](analytics-operations.pl.md).
