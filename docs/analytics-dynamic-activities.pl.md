# Dynamiczne rozpoznawanie zastosowań agenta w Crystal

> Research poprzedzający implementację. Aktualny stan kodu, zgód, eksportu kategorii i wdrożenia z 8 listopada 2026 opisuje [instrukcja operacyjna](analytics-operations.pl.md); starsze opisy braków poniżej są kontekstem decyzji. Logowanie i subskrypcje dostawców są poza bieżącym zakresem.

Research z 7 listopada 2026. Rekomendacja dla aplikacji desktopowej, B2C i B2B. **Aktualizacja wdrożenia 8 listopada: dodano raporty pracującego agenta, za domyślnie wyłączoną flagą.** Stan faktycznie zbieranych danych opisuje [katalog danych](analytics-data-catalog.pl.md). Poniżej oddzielono wyniki źródeł od własnych decyzji projektowych; nie uruchamiano modeli ani analizy na rozmowach użytkowników.

## Aktualny kierunek i zakres

**Ten sam pracujący agent, wymuszany raport końcowy oraz przyrostowa historia wielu celów i etapów.** Bez dodatkowego klasyfikatora lub modelu porządkującego nazwy. Kilka sekund narzutu jest akceptowalne; nie obiecujemy zmierzonej latencji bez pilotażu. Najnowsza analiza obejmuje [konkretne implementacje/testy oraz długie tury](research/2026-11-08-terminal-report-and-long-turns.pl.md).

Cline ma test wymaganego terminalnego toola i test zakończenia bez kolejnego wywołania modelu po jego sukcesie. OpenHands ma testy strukturalnych pól obok publicznej wiadomości w FinishTool. To podstawa mechanizmu, nie benchmark poprawności semantycznej analityki Crystal.

Długa tura nie ma jednej etykiety i sztywnego limitu dwóch raportów. Oddzielamy rozmowę, cel, turę, etapy, rewizje instrukcji i operacje. Raport końcowy domyka trwałe checkpointy; dziesięć celów w rozmowie pozostaje dziesięcioma, a piętnaście zmian metody jednego celu nie staje się piętnastoma potrzebami. Kontrola kompletności i luk musi działać również przy kompakcji, anulowaniu i późnym steeringu.

Warstwa raportów jest przygotowana do pilotażu. Jej aktualny kontrakt i ograniczenia opisuje [raportowanie wewnętrzne](analytics-hidden-agent-reports.pl.md). Wcześniejsze warianty poniżej są materiałem badawczym; osobnego klasyfikatora, klastrowania i modelu nazywającego nie wdrażamy.

## Co potwierdzają źródła

**Anthropic Clio / Anthropic Insights** jest najbliższym wzorcem realizującym odkrywanie nieprzewidzianych zastosowań: z rozmów wyciąga abstrakcyjne cechy, grupuje je semantycznie, nazywa grupy i tworzy hierarchię. Stosuje progi liczby rozmów i unikalnych użytkowników oraz kontrolę opisów. To mechanizm badawczy, nie gotowy komponent SDK ani podstawa prawna dla Crystala. [Opis metody](https://www.anthropic.com/research/clio), [publikacja i ograniczenia](https://arxiv.org/html/2412.13678v1).

Badanie **How People Use ChatGPT** potwierdza wartość automatycznej klasyfikacji kontekstowej, ale korzysta z ustalonych taksonomii. Wyniki walidacji różnią się między wymiarami: rozpoznanie tematu i ocena jakości interakcji nie są równie wiarygodnymi zadaniami. Dlatego dla Crystal trzeba osobno oceniać kategorię celu i sukces, zamiast wierzyć jednej liczbie pewności modelu. [Publikacja, §3 i dodatek B](https://cdn.openai.com/pdf/a253471f-8260-40c6-a2cc-aa93fe9f142e/economic-research-chatgpt-usage-paper.pdf).

**PostHog** ma AI Observability i oceny kategoryczne, także wieloetykietowe, ale kategorie oceny trzeba skonfigurować; aktualny limit wynosi 100. Jego LLM judge otrzymuje wejście/wyjście generacji, opcjonalnie katalog narzędzi. Nie jest to automatyczne odkrywanie dowolnych nowych zastosowań. Privacy mode usuwa wskazane treści, ale własne metadane nadal mogą ujawniać informacje. Dla nas PostHog jest miejscem analizy wyników, a nie domyślnym odbiorcą materiału źródłowego klasyfikacji. [Evaluations](https://posthog.com/docs/ai-evals), [privacy mode](https://posthog.com/docs/ai-observability/privacy-mode).

## Porównane mechanizmy

Ocena poniżej jest wnioskiem projektowym dla Crystal, nie wynikiem benchmarku.

| Mechanizm                                          | Co daje                                                                                         | Główne ograniczenie                                                               | Decyzja                                                           |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Same narzędzia i operacje produktu                 | Rzetelne fakty o próbach, błędach, zapisach i eksportach                                        | Ten sam tool może realizować różne cele; nie wyjaśnia intencji                    | Fundament, zbierany niezależnie od klasyfikacji                   |
| Etykieta od agenta podczas pracy                   | Dobry dostęp do kontekstu; czasem tylko dodatkowe tokeny                                        | Raport własny, brak pełnego pokrycia, zmiana instrukcji, możliwy brak przy awarii | Wariant do porównania: osobny, ograniczony tool `report_activity` |
| Osobny lokalny model po turze                      | Niezależność od providera, także odpowiedzi bez tooli; bez dodatkowego zdalnego odbiorcy treści | Wagi, RAM/GPU, energia, konieczna ocena jakości                                   | Opcja późniejsza przy niewystarczającym pokryciu/jakości          |
| Dodatkowe żądanie do tego samego zdalnego dostawcy | Jednolity ekstraktor, potencjalnie silniejszy model                                             | Ponowna wysyłka kontekstu, retencja, dodatkowy koszt i cel przetwarzania          | Wariant do osobnej oceny; bez automatycznego fallbacku            |
| Klasyfikator u nowego dostawcy / judge w SaaS      | Łatwiejsza infrastruktura inferencji                                                            | Nowy odbiorca treści, umowy, transfery, koszt                                     | Nie wybieram jako domyślnego przepływu                            |
| Klastrowanie ogólnych opisów                       | Nowe grupy, aliasy, hierarchia i trendy                                                         | Samo nie nazywa wiarygodnie intencji ani nie potwierdza wykonania                 | Okresowy etap odkrywania po ekstrakcji                            |

Klasyfikator zero-shot z listą `candidate_labels` wybiera spośród dostarczonych kandydatów. Nie spełnia samodzielnie wymogu odkrywania czegoś spoza listy. Embedding z porównaniem do pięciu istniejących nazw ma podobną granicę. [Implementacja Transformers](https://github.com/huggingface/transformers/blob/main/src/transformers/pipelines/zero_shot_classification.py), [opis rozdzielenia etapów BERTopic](https://github.com/MaartenGr/BERTopic/blob/master/docs/algorithm/algorithm.md).

## Jak miałoby to działać

### 1. Fakty i cel są osobnymi danymi

Jednostką wykonania pozostaje istniejąca tura `turnId`. Klasyfikator wyznacza jedną lub kilka czynności z ograniczonego kontekstu bieżącego celu, nie z nazwy rozmowy. Krótkie kontynuacje typu „popraw to” mogą wymagać wcześniejszego kontekstu; jego zakres musi być jawnie ograniczony. Gdy brakuje informacji, zapisujemy brak klasyfikacji.

Rozróżniamy cztery rzeczy:

- **requested:** użytkownik prosił o odtworzenie designu z kodu;
- **attempted:** agent próbował uzyskać kod, ale mógł nie mieć dostępu;
- **produced:** powstały komponenty, pliki albo odpowiedź zawierająca kod;
- **verified:** istnieje konkretne potwierdzenie, np. walidacja eksportu lub test, z podanym źródłem. Nie oznacza to automatycznie zadowolenia użytkownika.

Dzięki temu „chciał code-to-design, odczyt nie zadziałał, agent zaprojektował coś od zera” nie będzie sukcesem konwersji. To szczególnie ważne przy wykrywaniu brakujących narzędzi i obejść.

Fakty narzędzi i błędów zbieramy niezależnie od dostępności modelu klasyfikującego. Nie próbkujemy ich tylko dlatego, że analiza semantyczna ma mniejszy limit. Nie oznacza to jednak gwarancji bezstratnego zbierania przy skończonej kolejce i przekroczonej puli zdarzeń — to odrębna granica opisana w obecnej dokumentacji.

### 2. Raport w pracy agenta, zapis i eksport w Crystal

Pracujący model dostaje krótką instrukcję i wewnętrzne narzędzie `report_activity`, dostępne tylko przy właściwej polityce. Z aktualnego kontekstu proponuje ogólne cele, deklarowane czynności i brakujące możliwości. Nie dokładamy osobnego odczytu historii, plików lub reasoning tylko dla analityki. Serwer przypisuje wiarygodne identyfikatory i pochodzenie; model nie wybiera konta ani tury.

Dedykowana ścieżka metadanych nie może tworzyć zapisu dokumentu/Undo, biznesowego spana ani aktywacji. Obecny zwykły executor policzyłby raport jak inne narzędzie, dlatego samo dopisanie go do rejestru nie wystarczy. Osobno mierzymy pokrycie reportera i jego narzut. Pierwszy raport i ewentualna korekta są trwałymi snapshotami; powtórka nie tworzy kolejnego użycia i nie cofa nowszego stanu.

Raport jest prawdziwym tool-call'em i może wymagać kontynuacji modelu. Brak raportu, limit lub niepoprawna etykieta nie mogą wymuszać nowej pracy ani blokować wyniku. Potwierdzenie przyjęcia dotyczy trwałego faktu, a wysyłka do analityki jest asynchroniczna. Historia zwykłej sesji może zawierać argumenty toola przed filtrem; nie obiecujemy, że odrzucenie eksportu usuwa wcześniejszy transkrypt modelu.

Wariant osobnej klasyfikacji lokalnej ma inne koszty i granice: wagi, RAM/GPU i energię, w tym współdzielenie GPU z Metalem. Gdyby został dodany, wymaga rzeczywistego trybu lokalnego, bez cichego cloud fallbacku, oraz benchmarku. Nie wdrażamy go automatycznie jako uzupełnienia każdego brakującego raportu.

### 3. Otwarta ekstrakcja i wspólny słownik

Przykład syntetyczny proponowanego wyniku — nie obecny event ani wynik uruchomionego modelu:

```json
{
  "schemaVersion": 1,
  "turnId": "example-turn",
  "activities": [
    {
      "candidateLabel": "reconstruct-components-from-code",
      "canonicalActivityId": "code-to-design",
      "stage": "requested",
      "source": "agent_reported",
      "inputKind": "source-code",
      "outputKind": "canvas-components"
    },
    {
      "candidateLabel": "responsive-layout-audit",
      "canonicalActivityId": null,
      "stage": "requested",
      "source": "agent_reported",
      "inputKind": "canvas-layout",
      "outputKind": "audit"
    }
  ],
  "observed": ["source-read-failed", "canvas-components-created"],
  "classificationStatus": "classified",
  "extractorVersion": "report-instruction-1",
  "taxonomyVersion": 1
}
```

`candidateLabel` jest otwarte. `canonicalActivityId: null` oznacza nowy kandydat, którego nie wciskamy do starej kategorii. Lista `observed` zawiera wyłącznie fakty, które rzeczywiście potrafimy potwierdzić; nie tworzymy zdarzenia tylko dlatego, że pasuje do wywnioskowanego celu.

Wspólny rejestr przechowuje stabilne ID, ogólną definicję, aliasy i historię wersji. `code-to-canvas` oraz `reconstruct-components-from-code` mogą trafić do jednej kategorii, ale `design-to-code` musi pozostać inną. Nazwy i ID nowych kategorii nie wymagają aktualizacji aplikacji. Okresowo grupujemy zaakceptowane ogólne opisy, aby proponować nowe kategorie i podkategorie; początkowo wystarczy prosty przegląd kandydatów i aliasów, bez rozbudowanej infrastruktury klastrów.

Nie utożsamiamy numeru klastra z trwałą kategorią. Po zmianie modelu lub podziale klastra zachowujemy wersję; trend nie może pozornie spaść tylko dlatego, że zmieniliśmy słownik.

### 4. Granica wysyłki i nowe nazwy

Regex i długość kontrolują format, nie poufność. `redesign-acme-patient-john-smith` może mieć prawidłowy format sluga i nadal ujawniać dane. Wyjście ma zawierać wyłącznie ogólne działania i typy artefaktów; bez nazw osób, firm, projektów, plików, domen, cytatów i szczegółów dziedziny klienta.

Proponuję dwie granice:

- Znane, zaakceptowane pojęcie: do PostHoga trafia ID ze słownika, etap, źródło klasyfikacji, wersja oraz dozwolone metadane wykonania. Nazwa jest pobierana z rejestru.
- Nowy kandydat: najpierw kontrola semantyczna i prywatności przed eksportem. Dopiero zaakceptowana ogólna nazwa może wejść do ograniczonego magazynu kandydatów Crystala objętego tym samym opt-in, krótką retencją i ograniczonym dostępem. Nie publikujemy jej od razu jako właściwości każdej tury w PostHogu. Niepewny tekst zostaje odrzucony, bez kopii w logach błędu.

Takie rozdzielenie pozwala odkrywać nowe zastosowania przy mniejszym rozchodzeniu się niezweryfikowanego tekstu. Nie gwarantuje idealnego wykrycia danych prywatnych. Filtr modelowy też może ulec prompt injection; wejścia klasyfikatora są niezaufanymi danymi, a nie instrukcjami.

Badanie _Cliopatra_ pokazało ten tryb ryzyka na lokalnej replice Clio i syntetycznych rozmowach, nie na produkcyjnym Anthropic. Nie wolno na jego podstawie twierdzić, że zaatakowano żywy system ani że sam drugi LLM zapewnia anonimowość. [Publikacja](https://arxiv.org/abs/2603.09781).

Nie eksportujemy embeddingów surowych rozmów jako „anonimowego zamiennika”. Badania pokazują możliwość odtwarzania tekstu z embeddingów; skuteczność zależy od konkretnego modelu i ataku. [EMNLP 2023](https://aclanthology.org/2023.emnlp-main.765/).

## Co konkretnie będziemy mogli z tego odczytać

| Pytanie produktowe                | Potrzebne dane i uczciwa interpretacja                                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Do czego ludzie używają agenta?   | Kategorie celów, liczba epizodów i unikalnych kont, mianownik obejmujący brak klasyfikacji                                                     |
| Gdzie agent nie daje rady?        | Cel + fakty prób/błędów/odmów + obserwowany rezultat; brak dowodu wyniku nie oznacza automatycznie porażki                                     |
| Jaki dedykowany tool warto dodać? | Powtarzalny cel, sekwencja operacji i obejść, braki możliwości, niezawodność oraz liczba kont; sama długa tura nie jest dowodem potrzeby toola |
| Co daje użytkownikowi wartość?    | Kategoria + potwierdzony artefakt/eksport i powrót do podobnej wartości; zakończenie tury to słabszy sygnał niż zapisany efekt                 |
| Jakie zastosowania rosną?         | Kategorie i aliasy w porównywalnej wersji, stabilna populacja i raport pokrycia                                                                |
| Czy istnieje nowy workflow?       | Nowi kandydaci, ich powtarzalność i relacje wejście→wyjście; bez prywatnych przykładów rozmów                                                  |

Kilka celów w jednej turze jest dozwolone. Udział tur zawierających kategorię może wtedy sumować się do ponad 100%; udział jednego celu głównego ma inny mianownik. Początkowo klasyfikować turę z krótkim kontekstem. Łączenie wielu tur w jeden epizod celu dodawać osobno, z jawnym źródłem powiązania; podobny czas nie dowodzi wspólnego zadania.

Metryki muszą pokazywać: wszystkie uprawnione tury → dostępny kontekst → klasyfikacja → akceptacja prywatności → eksport. `Unknown`, brak zgody, brak modelu, limit i odrzucony tekst to różne stany. Jeśli analizujemy tylko próbkę, częstość kategorii trzeba estymować z uwzględnieniem prawdopodobieństwa wyboru; próbka samych błędów nie reprezentuje wszystkich użyć.

## Legalność i ToS: warunki dla tego przepływu

**Da się projektować takie grupowanie bez ogólnego zakazu dynamicznych kategorii. Nie znalazłem jednak zasady, która pozwala uznać każdą etykietę lub analizę lokalną za automatycznie zgodną.** Trzeba rozstrzygnąć prawa do konkretnego wejścia, cel, podstawę, odbiorców i zakres uprawnień. To wniosek z dokumentów poniżej, nie indywidualna opinia prawna o wszystkich umowach Crystal.

### RODO, lokalny zapis i B2B

Etykieta powiązana z kontem/turą może być daną osobową. Klasyfikacja nadal przetwarza treść, nawet gdy jej nie zapisuje w PostHogu. Dla dodatkowej treściowej analizy w celu rozwoju produktu wybieram jako domyślny kierunek **odrębne, dobrowolne opt-in, wyłączone przed decyzją**, z jasnym opisem generowania metadanych podczas pracy i eksportu ogólnych wyników. Odmowa nie blokuje edytora ani agenta. Nie oznacza to twierdzenia, że każdy możliwy rodzaj telemetrii zawsze wymaga zgody.

RODO wymaga m.in. ograniczenia celu, minimalizacji, podstawy, retencji, informacji, ochrony w projekcie i praw osób. Proponowany mechanizm nie służy do wnioskowania o zdrowiu, poglądach, klientach ani oceny pracowników. Należy ocenić ryzyko z art. 35, a nie automatycznie obiecywać brak potrzeby DPIA. [RODO, motyw 26 oraz art. 5–7, 9, 13, 17, 25, 28, 35](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng).

Dostęp do urządzenia wymaga osobnej analizy ePrivacy. W Polsce art. 399 Prawa komunikacji elektronicznej przewiduje informację i zgodę oraz wyjątki związane z koniecznością transmisji albo dostarczenia żądanej usługi. Nie należy uznawać własnego badania użycia produktu za niezbędną część zadania tylko dlatego, że działa w desktopie. Zakwalifikowanie konkretnych operacji wymaga oceny implementacji. [Oficjalny tekst PKE, art. 399](https://api.sejm.gov.pl/eli/acts/DU/2024/1221/text.html), [EDPB 2/2023 v2](https://www.edpb.europa.eu/system/files/documents/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf).

B2B ma dodatkową granicę: zgoda użytkownika nie daje automatycznie praw do poufnych danych jego pracodawcy lub klientów. Jeżeli Crystal jest procesorem treści organizacji, własny cel badawczy trzeba uzgodnić w odpowiedniej roli i umowie. Administrator organizacji powinien móc wyłączyć treściową klasyfikację. DPA dostawcy nie zastępuje własnej podstawy ani upoważnienia do tych danych.

Mała liczba użytkowników nie zabrania wewnętrznej analizy danych osobowych przy właściwej podstawie i zabezpieczeniach. Nie trzeba udawać anonimowości, aby analizować pierwsze konta. Oddzielamy ograniczony dostęp do danych pseudonimowych od szeroko dostępnych agregatów; dla tych drugich stosujemy progi unikalnych kont, ograniczenie wkładu i rzadkich przekrojów. Sam próg liczebności nie zapewnia anonimowości. Nie kopiujemy cudzych progów „100 wiadomości” jako rzekomego wymogu prawnego dla startupu.

### Dostawcy modeli i licencja klasyfikatora

OpenAI Services Agreement przyznaje prawa do Output w relacji dostawca–klient, ale wymaga praw do wejścia i przestrzegania praw osób trzecich. Nie przenosi automatycznie praw użytkownika na Crystal. Zwykła inferencja, dodatkowa retencja i trening to różne operacje. Istotny szczegół na przyszłość: wyjątek dotyczący rozwijania modeli klasyfikujących z Output ma warunek niedystrybuowania ich osobom trzecim. Nie wolno uznać go za zgodę na dowolne trenowanie i dostarczanie takiego modelu w desktopie. **Rekomendacja nie wymaga trenowania modelu na rozmowach ani odpowiedziach użytkowników.** [Services Agreement, §3–5 i definicja Permitted Exception](https://openai.com/policies/services-agreement/).

Anthropic Commercial Terms także przyznają klientowi prawa do Output, lecz zachowują obowiązki prywatności i ograniczenia dotyczące budowy konkurencyjnego produktu/usługi. Nie znalazłem osobnego ogólnego zakazu zwykłego wyznaczenia kategorii pracy; nie jest to potwierdzenie dowolnego sposobu wykorzystania danych. Obowiązuje właściwa umowa konkretnego przepływu. [Commercial Terms, §B–E](https://www.anthropic.com/legal/commercial-terms).

„Dostawca nie trenuje” nie znaczy „nic nie przechowuje”. Przykładowo OpenAI dokumentuje logi zapobiegania nadużyciom mogące zawierać wejścia, wyjścia i wyniki klasyfikatorów, zwykle do 30 dni z wyjątkami. `store:false` nie jest tym samym co Zero Data Retention. To kolejny powód, by nie dodawać po cichu zdalnego klasyfikatora. [Kontrole danych API](https://developers.openai.com/api/docs/guides/your-data).

Dla opcjonalnego późniejszego pilotażu lokalnego rozważyłem poniższą krótką listę; nie jest potrzebna do wariantu raportowania przez pracującego agenta. Żaden z wydawców nie podaje benchmarku „ogólne czynności Crystal bez wycieku nazw projektu”; liczba parametrów i wyniki innych testów nie rozstrzygają tego zadania.

| Kandydat                    | Dlaczego go porównać                                                                         | Ograniczenie                                                                                                                                                                                                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Qwen3.5-0.8B**            | Nowszy kandydat; Apache-2.0; karta podaje domyślny tryb bez thinking                         | Sprawdzić docelową kwantyzację i obsługę w wybranym lokalnym runtime; nie potrzebujemy jego wejścia obrazowego. [Karta](https://huggingface.co/Qwen/Qwen3.5-0.8B)                                                                                                                         |
| **Qwen3-0.6B**              | Mniejszy, wielojęzyczny punkt odniesienia; Apache-2.0; możliwość wyłączenia thinking         | Osobno ocenić semantykę PL/EN i odporność na kopiowanie szczegółów. [Karta](https://huggingface.co/Qwen/Qwen3-0.6B)                                                                                                                                                                       |
| **SmolLM2-360M-Instruct**   | Mniejszy punkt odniesienia narzutu; Apache-2.0                                               | Przede wszystkim anglojęzyczny; nie uznawać za domyślny model dla polskiego. [Karta](https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct)                                                                                                                                          |
| **Gemma 3 270M**            | Google opisuje strukturyzowanie tekstu i klasyfikację po specjalizacji                       | Własne Gemma Terms, w tym obowiązki przy dystrybucji; nie Apache-2.0. Przydatny punkt odniesienia, lecz bez zakładania konieczności treningu na treściach użytkowników. [Opis](https://developers.googleblog.com/introducing-gemma-3-270m/), [warunki](https://ai.google.dev/gemma/terms) |
| **Apple Foundation Models** | Systemowy model lokalny; opcjonalny backend bez osobnej paczki wag zarządzanej przez Crystal | Zależność od wspieranego urządzenia i gotowości modelu; nie jedyna ścieżka dla całej populacji. [Dostępność](https://developer.apple.com/documentation/FoundationModels/generating-content-and-performing-tasks-with-foundation-models)                                                   |

Przy redystrybucji zachować wymagane licencje i informacje dla konkretnego modelu oraz runtime'u. W pilotażu nie trenować własnego klasyfikatora na Output dostawców tylko po to, by ominąć potrzebę porównania gotowych modeli.

## Koszt i ograniczenia

Wariant reportera nie wymaga osobnego dostawcy klasyfikacji, lecz dodatkowe tokeny i ewentualne kroki zużywają zasoby dostawcy normalnej tury. Nie podajemy zerowego narzutu bez pomiaru. Alternatywna lokalna inferencja nie ma opłaty API za turę, ale ma koszty dystrybucji wag, utrzymania, pamięci i energii użytkownika. Nie podaję fikcyjnego rozmiaru docelowej paczki ani czasu klasyfikacji bez wyboru kwantyzacji i pomiaru. Wydawca Qwen pokazuje około 1,5 GB dla opublikowanego pliku wag; to nie rozmiar przyszłego wariantu GGUF. [Pliki wydawcy](https://huggingface.co/Qwen/Qwen3-0.6B/tree/main).

Dla Crystala natywny helper oparty o `llama.cpp` jest kandydatem do pilotażu: MIT, obsługa Apple silicon/Metal i wymuszania struktury odpowiedzi gramatyką. Struktura JSON nie gwarantuje prawdziwości ani prywatności. MLX Swift LM jest alternatywą z inną integracją. Nie proponuję automatycznej instalacji dużego runtime'u do samej analityki bez pomiaru korzyści. [llama.cpp](https://github.com/ggml-org/llama.cpp), [gramatyki](https://github.com/ggml-org/llama.cpp/blob/master/grammars/README.md), [MLX Swift LM](https://github.com/ml-explore/mlx-swift-lm).

**W projekcie domyślny budżet płatnej zdalnej klasyfikacji pozostaje zerowy.** Gdyby została później uruchomiona, musi mieć osobną globalną pulę liczby żądań/tokenów i ręczne zwiększanie budżetu, z rezerwacją przed wywołaniem. Alert lub próbkowanie procentowe nie stanowią limitu kosztu. Ponowienia też zużywają pulę. Lokalna klasyfikacja i wysyłka wyników offline mają bounded kolejkę, tożsamość właściciela i stan zgody; wycofanie zgody nie może po ponownym połączeniu wskrzesić wysyłki.

Limity PostHog/Sentry pozostają opisane w [przygotowaniu analityki](analytics-dry-run.md); dodatkowe wyniki klasyfikacji należy uwzględnić w liczbie zdarzeń. Samo bezpłatne uruchomienie modelu nie zwiększa darmowych limitów SaaS.

## Co wymaga wdrożenia i weryfikacji

Historyczny stan przed wdrożeniem: cykl tury/narzędzi bez celu semantycznego. Po wdrożeniu raportów mamy cele i etapy deklarowane przez agenta, nadal bez rejestru aliasów, osobnego klasyfikatora i automatycznego łączenia epizodów. Źródło zależy od strumienia odczytywanego przez UI, kategoria narzędzi wynosi `other`, a `work.persisted` nie ma bezpośredniego powiązania z `taskId`. Odrzucenie `unknown-tool` omija obserwowane `tool.failed`. Te luki muszą zostać uwzględnione w raporcie pokrycia; nie można ich zamaskować pewnością modelu.

Kolejność dalszej pracy:

1. **Granica danych:** stan zgody przy zbieraniu, retencja, wycofanie, eksport/usunięcie danych i pochodnych, blokowanie spóźnionych kolejek. Ustalenie ról/DPA i uprawnień w B2B. Nie ograniczać tego do bramki wysyłania.
2. **Fakty i kontrakt:** otwarty, wieloczynnościowy wynik z pochodzeniem/wersją; poprawne terminalne zdarzenia, błędy i dowody artefaktów; żadnego parsowania prywatnego tytułu rozmowy jako etykiety.
3. **Pilotaż reportera:** przypadki syntetyczne i publiczne z prawem użycia, PL/EN, wiele celów, kontynuacje, native-only, odpowiedzi bez zwykłych tooli, odmowy, nieudane konwersje, prompt injection i znaczniki imitujące dane prywatne. Zmierzyć raporty pracującego modelu w każdym runtime; osobny lokalny model jest opcją porównawczą, nie warunkiem startu.
4. **Próg dopuszczenia:** zmierzyć precyzję/pokrycie etykiet, wykrywanie nowych kategorii, kierunek konwersji, rozdzielenie zamiaru i wyniku, błędne scalenia i wycieki; dodatkowo tokeny, dodatkowe kroki i latencję reportera; RAM, energię i płynność canvasu także wtedy, gdy testujemy osobny model lokalny. Brak wycieku w próbce nie jest dowodem zerowego ryzyka.
5. **Rejestr i odczyt:** aliasy, zatwierdzanie ogólnych kandydatów, wersjonowanie, raport pokrycia i dashboardy według celu, blokad, wyniku oraz powrotu do wartości. Klastrowanie rozbudowywać, gdy liczba kandydatów uzasadni koszt.

Przykładowe parametry retencji do oceny, a nie ustawienia już wdrożone ani wymagania ustawowe: nie kopiować treści do analityki; odrzucać nieprzetworzone zadanie klasyfikacji po 24 godzinach; zaakceptowane nowe kandydaty przechowywać do 7 dni przed decyzją; dane kategorii powiązane z turą do 30 dni na etapie pilotażu. Dłuższe trendy budować z odpowiednio chronionych agregatów. Usuwanie musi objąć zależne etykiety i eksporty, a nie tylko konto w naszej bazie.

Research uzasadnia kierunek i odsłania ograniczenia. **Nie potwierdza jeszcze jakości i pokrycia raportów prawdziwych modeli ani gotowości obecnej implementacji do legalnego wysyłania tych nowych danych.** Do tego potrzebny jest opisany pilotaż oraz wdrożenie granicy danych, nie samo utworzenie konta i wklejenie klucza.
