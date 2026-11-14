# Dane analityczne Crystal

Analityka obejmuje produkt, replay, błędy i metadane wykonania agenta. Trwały dziennik dostarcza zdarzenia tur, narzędzi i ponowień, jeśli przy rozpoczęciu tury była dostępna zgoda. Prompty, argumenty, odpowiedzi i zawartość dokumentu są dostępne w osobno włączanym prywatnym zapisie reprodukcji.

## Fakty produktu

| Fakt                       | Co zapisujemy                                                 | Znaczenie                                                                  |
| -------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `app.started`, `app.ready` | typ zdarzenia, przy `app.ready` czas od startu strony         | start i osiągnięcie gotowości po zgodzie                                   |
| `agent.turn`               | status, silnik, model, kod błędu, czas, próba, liczniki narzędzi i tokenów | tury główne i potomne, z powiązaniem `trace_id` |
| `agent.tool`, `agent.retry` | status, nazwa narzędzia, kod, czas, próba, kolejność, kategoria i etap ponowienia | także udane narzędzia, odmowy i operacje przerwane |
| `feature.used`             | zamknięta nazwa funkcji                                       | pierwsze użycie narzędzia/panelu w sesji aplikacji (adopcja, nie aktywność); `comments` — pierwszy komentarz, `comments.agent` — pierwsze przekazanie wątku agentowi |
| `onboarding.step`          | zamknięta nazwa kroku i status                                | lejek onboardingu; nawigacja/pominięcie nie dowodzi odpowiedzi             |
| `document.open`            | lokalny identyfikator dokumentu, status, opcjonalny czas      | udane/nieudane wejście do dokumentu                                        |
| `work.persisted`           | dokument, operacja, identyfikator sekwencji, wersja definicji | skutecznie zapisana zmiana; bez treści dokumentu                           |
| `output`                   | zamknięty rodzaj i status                                     | eksport i import nowych plików; share nie jest jeszcze emitowany          |
| `presence`                 | ograniczony sygnał aktywności i przyrost czasu                | przybliżone użycie aplikacji, nie ciągła praca                             |
| `error`                    | zamknięty kod i opcjonalny dokument                           | wybrane granice błędów operacji; bez testowania każdego przycisku          |

Każdy fakt ma wersję schemy, UUID zdarzenia/instalacji/uruchomienia, pierwotny czas, platformę, build, tryb storage i pochodzenie zmiany. Opcjonalnie ma identyfikator dopuszczonego replayu oraz generacje zgody konta i urządzenia. Tożsamość PostHoga to rotowany `subjectId`. Podczas dostawy zdarzenia objętego zgodą na analitykę produktu serwer aktualizuje profil o zweryfikowany e-mail i wybraną rolę, kiedy są dostępne. Odpowiedzi ankiety pozostają w `account_onboarding`.

Zapisana zmiana dokumentu może pochodzić od człowieka, normalnego działania agenta lub MCP. Samo oznaczenie pochodzenia zmiany nie analizuje rozmowy ani działania agenta. Nie ma dodatkowych narzędzi, schem odpowiedzi ani kontynuacji modelu dla analityki.

## Co dostaje PostHog

Do PostHoga trafiają metadane produktu z tabeli, w tym platforma, tryb zapisu, środowisko, pochodzenie operacji i czas. Zdarzenia agenta mają też identyfikator śladu, powiązania między turami i narzędziami oraz wersję aplikacji. Surowe identyfikatory dokumentów i operacji pozostają w Crystal. `presence` z rzeczywistą aktywnością staje się `activity.active_day`, a zapis pracy staje się `activity.value_day`. Każdy sygnał trafia najwyżej raz na konto i dzień UTC, także między urządzeniami i po ponowieniu offline.

Definicje panelu obejmują retencję, lejek i DAU, WAU oraz MAU. `activity.active_platform_day` mierzy aktywność w rozbiciu na platformy. macOS wysyła `$screen` z nazwą `Crystal` lub `Editor` po gotowości aplikacji albo otwarciu dokumentu. Zdarzenia desktopowe mają `$session_id` tylko podczas dopuszczonego replayu, więc raporty sesji mogą obejmować mniej osób niż raporty aktywności. [Crystal product analytics](https://eu.posthog.com/project/339913/dashboard/1094915)

## Co dostaje Sentry

Oczyszczone błędy JavaScript i wybrane odrzucone Promise/React errors oraz dopuszczone natywne raporty crasha. JS przechodzi przez redakcję i wspólną rezerwację limitu. Minidump może zawierać wrażliwą pamięć i dlatego ma osobną, domyślnie wyłączoną zgodę i limit bajtów. Replay nie jest przechowywany w Sentry.

## Jak dostać dane

- Na co dzień: PostHog do produktu, retencji i replayu; Sentry Issues/Releases do błędów i symboli.
- API PostHoga: osobny, serwerowy klucz zarządzający i projekt `339913`. Publiczny klucz aplikacji pozwala wysyłać, nie odczytywać danych.
- PostgreSQL operatora: `product_analytics_events` zawiera przyjęte fakty, `product_analytics_export` stan wysyłki, a `product_analytics_retention_coverage` luki pokrycia. Kontrola zgód, pul i usuwania ma osobne tabele z prefiksem `product_analytics_`.
- Offline na urządzeniu: trwała kolejka IndexedDB czeka na uwierzytelnione API i aktualną zgodę. To nie osobny panel ani kopia całej rozmowy.

Fakt w kolejce nie oznacza dostarczenia dostawcy. Pula, utrata zgody, czas retencji lub brak sieci mogą ograniczyć pokrycie. Szczegóły uruchomienia i ograniczeń: [instrukcja operacyjna](analytics-operations.pl.md).
