# Grupowanie pracy agenta i warunki zbierania danych

> Research poprzedzający implementację. Aktualny stan kodu, zgód, eksportu kategorii i wdrożenia z 8 listopada 2026 opisuje [instrukcja operacyjna](analytics-operations.pl.md); starsze opisy braków poniżej są kontekstem decyzji. Logowanie i subskrypcje dostawców są poza bieżącym zakresem.

Sprawdzone 7 listopada 2026 na aktualnym kodzie i oficjalnych źródłach. Opis oddziela obecną implementację, propozycję jej rozwinięcia i kwestie wymagające rozstrzygnięcia przed udostępnieniem analityki użytkownikom. To nie jest potwierdzenie zgodności całego produktu ani indywidualnych umów Crystal.

**Aktualizacja kierunku:** [terminalny raport i wiele celów w długiej turze](research/2026-11-08-terminal-report-and-long-turns.pl.md) opisuje obecny projekt bez dodatkowych modeli: wymuszane domknięcie i trwałe checkpointy pracującego agenta. Wcześniejsze uproszczenie do dwóch raportów/trzech etykiet na turę nie obejmuje tego wymagania. Mechanizm został dodany za domyślnie wyłączoną flagą; [aktualna implementacja](analytics-hidden-agent-reports.pl.md) opisuje granice danych i widoczności.

## Fundament grupowania przed raportami

Jednostką jest **tura wykonania agenta**, a nie pojedyncze zapytanie do modelu ani cała rozmowa. Tura może obejmować wiele kroków i wywołań narzędzi.

```text
Konto użytkownika
  └─ Tura: taskId = turnId
       ├─ Narzędzie: toolCallId A → start → sukces / błąd
       ├─ Narzędzie: toolCallId B → start → sukces / błąd
       └─ Wynik tury: completed / failed / cancelled
```

W PostgreSQL grupujemy po `(user_id, taskId)`, a pojedyncze wywołanie po dodatkowym `toolCallId`. Czas pochodzi z dziennika. W PostHogu zakończona tura tworzy `$ai_trace`; zakończone narzędzia tworzą `$ai_span` z identyfikatorem tej samej trace i rodzicem wskazującym turę. Haszowane identyfikatory są stabilne, nie zależą od tekstu promptu. Powtórna dostawa źródłowego zdarzenia nie powinna tworzyć nowej aktywności.

Poniższe granice dotyczą starszych faktów narzędziowych. Nowe raporty dodają identyfikatory celów i etapów oraz hierarchię źródła; nie przepisują historycznych zdarzeń.

- Do analityki nie przenosimy identyfikatora rozmowy ani hierarchii podagentów. Surowy `sessionId` źródła uczestniczy w wyliczeniu `eventId`, ale nie jest osobnym polem do grupowania rozmów.
- Nie łączymy kilku tur w jeden cel użytkownika. „Zrób header”, „popraw odstępy” i „spróbuj jeszcze raz” mogą być osobnymi turami, bez wspólnego identyfikatora zamierzenia.
- Nie mamy osobnego modelu prób/ponowień w analityce. Stan wykonania nie jest oceną jakości rezultatu.
- Nie ma jeszcze `durationMs` i gotowej latencji spanów; obecna kategoria narzędzia to zawsze `other`. Czas można wyliczać z poprawnie sparowanych startów i końców.
- Fakt `work.persisted` potwierdza zapisaną zmianę, ale nie ma `taskId`, więc nie łączy się bezpośrednio z turą.
- Pokrycie zależy od strumieni odczytywanych przez aplikację. Nie jest to globalny rejestr każdego wykonania na serwerze i we wszystkich klientach MCP.

Źródła implementacji: [projector klienta](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/packages/client/product/src/features/product-analytics/core/agentFacts.ts), [eksport trace/span](/Users/kamilmoskala/.codex/worktrees/crystal-production-analytics/crystal/.private/crystal-server/apps/server/src/features/product-analytics/application/project-analytics.ts). Pełny katalog pól i odczytu jest w [opisie danych](analytics-data-catalog.pl.md).

## Jak sensownie rozwinąć grupowanie

Rekomenduję zachować obecną turę jako podstawową jednostkę, a dołożyć powiązania z aplikacji:

| Poziom                         | Co ma grupować                            | Skąd brać powiązanie                                                                                                |
| ------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Rozmowa                        | Kontekst kilku tur                        | Losowy identyfikator rozmowy do analityki, bez nazwy/treści                                                         |
| Zadanie użytkownika / workflow | Kilka tur dotyczących jednego zamierzenia | Jawna akcja, ponowienie albo inne jednoznaczne powiązanie w aplikacji; przy braku pewności nie łączyć automatycznie |
| Wykonanie / run                | Jedna istniejąca tura                     | Obecne `taskId = turnId`                                                                                            |
| Próba i podagent               | Ponowienia oraz zlecona praca             | Informacja od orkiestratora, z jawnym rodzicem; nie zgadywanie po czasie                                            |
| Wywołanie narzędzia            | Konkretna akcja techniczna                | Obecne `toolCallId`                                                                                                 |
| Rezultat produktu              | Zapisana zmiana lub inny mierzalny efekt  | Powiązanie autora operacji z run, jeśli jest faktycznie dostępne                                                    |

To propozycja, nie opis już dodanych pól.

Osobno potrzebujemy grupowania **rodzaju pracy**, również dla nowych zastosowań spoza dzisiejszego katalogu. Typy narzędzi są dowodem obserwowalnych operacji, lecz nie wystarczają do rozpoznania intencji. Generyczne `edit` nie mówi, że ktoś odtwarzał komponenty z kodu.

Rozważano raport od pracującego agenta przez dedykowany tool, ale dobrowolne wywołanie nie zapewnia kompletności. Wdrożono wymuszany, walidowany raport końcowy pracującego agenta; analiza uruchamiana przez osobny model po turze pozostaje odrzuconym wariantem porównawczym, na podstawie [wdrożeń i mechanizmów opisanych w nowym researchu](research/2026-11-08-agent-activity-production-research.pl.md). Wspólny rejestr, otwarte nazwy, pochodzenie i fakty hosta pozostają niezależnymi warstwami.

**Ważna istniejąca luka:** odrzucenie nieznanego narzędzia `unknown-tool` omija obserwowany `tool.failed`. Przed analizą „czego agentowi brakuje” trzeba uzupełnić tę emisję i mapowanie realnych błędów. Bez tego brak opportunity nie oznacza braku problemu.

## Warunki klasyfikowania pracy agenta

Właściwe umowy dostawców nie dają automatycznie Crystal praw do użycia treści użytkowników w własnym celu badawczym. Zwykłe wyznaczenie kategorii, retencja i trenowanie modelu są osobnymi operacjami. Pogłębione sprawdzenie warunków dotyczących danych i Output jest w [researchu dynamicznych kategorii](analytics-dynamic-activities.pl.md). Zakres tego dokumentu obejmuje analitykę i klasyfikację treści.

Dzisiaj nie prosimy agenta o raport, nie zbieramy jego reasoning ani treści modelowych na potrzeby tej analityki i nie trenujemy na tych danych modelu. To opis obecnego kodu; rekomendowany raport od modelu byłby dodatkowym, jawnym przetwarzaniem wymagającym osobnej granicy danych.

## PostHog Sentry i prywatność użytkownika

Identyfikatory konta/instalacji/tury pozwalają powiązać działania z osobą. To dane pseudonimowe, a nie automatycznie anonimowe. Brak imienia, promptu czy haszowanie nie wyłącza RODO. Potrzebne są określony cel, właściwa podstawa, minimalizacja, retencja, informacja dla użytkownika i realizacja jego praw. [RODO, m.in. motyw 26 oraz art. 5, 6, 13, 17, 28](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng).

Przechowywanie/odczyt informacji na urządzeniu wymaga również oceny ePrivacy i krajowych przepisów. Lokalny zapis sam nie daje zwolnienia; zakres i wyjątek ścisłej niezbędności trzeba oceniać oddzielnie. [Wytyczne EDPB 2/2023](https://www.edpb.europa.eu/system/files/documents/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf).

PostHog wymaga prawidłowego zebrania danych i potrzebnych uprawnień oraz konfiguracji ochrony treści. DPA trzeba zawrzeć dla właściwej organizacji; jednoosobowa obsługa nie wymaga z tego powodu dokupienia miejsc, ale nie zwalnia firmy z umowy. [Terms](https://posthog.com/terms), [DPA](https://posthog.com/dpa).

Sentry ma obowiązki klienta oraz ograniczenia przyjmowanych danych wrażliwych. Natywnego minidumpa nie oczyszcza nasz filtr JSON błędów JS. Przed automatycznym uploadem trzeba ocenić zawartość i warunki; zgoda użytkownika nie uchyla zakazów kontraktowych dostawcy. Nie oznacza to, że każdy minidump jest zabroniony. [Sentry Terms](https://sentry.io/terms/), [Sentry DPA](https://sentry.io/legal/dpa/).

Również nazwa własnego MCP/toola może zawierać identyfikator klienta lub projektu. Regex w obecnym kodzie sprawdza format, nie usuwa takiej informacji. Do eksportu proponuję zamknięte aliasy/kategorie znanych narzędzi, a dla pozostałych `unknown`, bez arbitralnych nazw, ścieżek i parametrów.

## Konkretne rzeczy do zamknięcia przed remote

1. **Oddzielić decyzję o nagrywaniu od logowania i limitu kosztowego.** Dzisiaj `reconcile()` uruchamia replay po authenticated; nie ma osobnego stanu opt-in. Proponuję replay domyślnie wyłączony, włączany świadomie przed rejestracją i łatwy do wycofania, bez blokowania edytora lub agenta. Niezbędną diagnostykę ocenić osobno, zamiast automatycznie uznawać całą analitykę za konieczną.
2. **Uwzględnić lokalny etap zbierania.** Tryb `local` wyłącza wysyłkę, nie zapis. Potrzebna polityka obejmująca również kolejki i identyfikatory przed wysyłką.
3. **Dokończyć usuwanie i dostęp do danych.** FK w naszej bazie pomagają przy usunięciu konta, lecz nie czyszczą już wyeksportowanych danych PostHog/Sentry ani kolejek na urządzeniach. Podgląd 20 rekordów nie jest pełnym eksportem danych osoby. Dostęp i usuwanie mogą mieć procedurę operacyjną, ale muszą obejmować cały przepływ.
4. **Oddzielić raporty pamięci od oczyszczonych metadanych.** Byte-pool natywnych załączników pozostaje domyślnie zerowy. Samo maskowanie replayu lub zgodna konfiguracja JS nie zatwierdza uploadu minidumpów.
5. **Ustalić właściwe umowy i uprawniony dostęp.** Firma/DPA, region i ewentualne transfery oraz ograniczenie dostępu do pojedynczych przebiegów; wybór EU sam nie potwierdza całej zgodności.

Nie jest potrzebne kolejne wywołanie LLM do podstawowego grupowania tur i narzędzi. Semantyczna klasyfikacja celu jest odrębnym etapem opisanym w nowym researchu. W tym przeglądzie nie zmieniano kodu produktu, logowania, kont ani ustawień wysyłki. Tryb domyślny pozostaje lokalny. Weryfikacja techniczna SDK nie oznacza jeszcze gotowości prawnej do uruchomienia remote.
