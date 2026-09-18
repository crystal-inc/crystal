# Jev jako silnik kontekstowego autocomplete

Stan źródeł: 18 września 2026. Research dokumentacji producenta, cookbooków i kodu SDK; bez nowych wywołań modelu, bez zmian aplikacji. Przykłady niżej są projektami eksperymentów, nie wynikami benchmarku.

## Najważniejsza korekta

Dotychczasowy eksperyment sprawdzał bardzo wąskie pytanie: czy kontynuować identyczną zmianę na niemal identycznych elementach. **To ograniczenie generatora propozycji, nie wymóg Jev.** Inteligentna część może obejmować rozpoznanie funkcji elementu, dobranie właściwego wzorca w workspace, wybór odpowiedniego parametru i ocenę, czy użytkownik prawdopodobnie chce tej zmiany teraz. Nie trzeba czekać na dwie identyczne edycje.

Typowany wynik nie musi oznaczać banalnego zadania. Wybór między „zaokrąglij jak pozostałe karty”, „dopasuj do przycisków”, „zastosuj maskę avatara” i „pozostaw ostry znak marki” wymaga interpretacji roli i kontekstu. Kod może bezbłędnie wykonać każdą z tych operacji, nie potrafiąc samodzielnie rozstrzygnąć, która odpowiada intencji użytkownika.

**Proponowany kierunek:** Jev ocenia znaczenie, analogie i zasadność działania; Crystal dostarcza bogate, krótkie dowody oraz konstruuje legalne, konkretne operacje. Powtarzanie pozostaje jednym z sygnałów, a nie bramką wejściową.

## Co rzeczywiście udostępnia Jev

Aktualny stabilny model to `jev-1.13.0`; `jev-latest` i `jev-preview` wskazują obecnie na tę wersję. Cena wynosi $0,042 / milion tokenów wejścia; wyjście jest bezpłatne. Limit kontekstu to 64k tokenów całego żądania oraz 32k dla stanu i najdłuższego pytania. Wejście jest tekstowe: string lub dane JSON, bez obrazów. Podawane limity przepustowości to 250k tokenów/s i 1200 żądań/min, z zastrzeżeniem zmian. Personalizacja odbywa się przez kontekst i kryteria, nie trening osobnego modelu użytkownika. [Models](https://docs.typesafe.ai/models)

`Choice` zwraca wybór i rozkład po alternatywach; `Noul` ocenia pytanie tak/nie; `Score` zwraca oczekiwaną ocenę na opisanych poziomach. Wszystkie typy można mieszać w jednym wywołaniu `/v1/systemone`. Klucze pytań identyfikują odpowiedzi, ale nie są przekazywane do inferencji: pełne znaczenie pytania musi znaleźć się w `instructions`. [API](https://docs.typesafe.ai/api)

Jedno `Choice` dopuszcza do 255 opcji. Pytania w jednym żądaniu są wykonywane równolegle, a dodawanie ich zwykle niewiele zmienia czas odpowiedzi, choć zwiększa koszt tokenów. Nie znaleziono osobnego publicznie określonego maksymalnego limitu liczby pytań poza ograniczeniami kontekstu. Nie traktować tego jako obietnicy nieograniczonego fan-out. [Choice](https://docs.typesafe.ai/primitives/choice)

**Odpowiedzi w jednym batchu są niezależne i widzą ten sam stan.** Pytanie o radius nie może wykorzystać odpowiedzi na pytanie o rolę, uzyskanej dopiero w tym samym wywołaniu. [State](https://docs.typesafe.ai/concepts/state) Oficjalny wzorzec speculative fan-out polega na zadawaniu także pytań warunkowo potrzebnych i odrzucaniu nieistotnych odpowiedzi w kodzie. [Speculative fan-out](https://docs.typesafe.ai/patterns/fan-out)

Struktura pytań może być bogatsza niż krótki opis tekstowy: instrukcje i kryteria przyjmują obiekty/array z przykładami, rozróżnieniami i informacjami o opcji. [Advanced structure](https://docs.typesafe.ai/primitives/advanced) Potwierdza to `EntryType` i typy pytań w aktualnie linkowanym SDK v0.6.0. Ogólna strona API pokazuje w niektórych miejscach węższe typy; dla strukturalnych kryteriów mocniejszym potwierdzeniem są dokumentacja specjalistyczna i kod. [SDK types](https://github.com/typesafe-ai/typesafe-sdk-js/blob/v0.6.0/src/types.ts)

## Dowody na szersze wykorzystanie i ich granice

- Oficjalny dispatcher mapuje wybór funkcji i jej argumentów na **54 pytania w jednym żądaniu**, po czym czyta tylko argumenty wybranej funkcji. Pokazuje interpretację znaczenia wypowiedzi bez dosłownego dopasowania nazw. To bezpośredni precedens dla wyboru operacji, zakresu i presetu; przykład startuje jednak od jawnego polecenia użytkownika. Nie dowodzi predykcji następnego ruchu na canvasie. [Function calling](https://docs.typesafe.ai/cookbooks/function_calling)
- Cookbook rekomendowania skills używa `Choice` do rankingu i osobnych `Noul` do sprawdzenia, czy cokolwiek należy proponować. Rozróżnia najlepszą z dostępnych opcji od opcji rzeczywiście odpowiedniej. Wersja z dwoma wywołaniami najpierw rankuje 182 skills, potem bada trzy dokładniej. Opublikowane wyniki dotyczą Jev 1.12 i jawnych żądań tekstowych, nie naszego UI. [Skill suggestion](https://docs.typesafe.ai/cookbooks/skill_suggestion)
- Entity alignment ocenia semantyczne podobieństwo rekordów o różnych nazwach/atrybutach oraz pozwala wybrać wynik pośredni. To argument za badaniem analogicznych, nieidentycznych obiektów; przeniesienie z rekordów produktów na role wizualne pozostaje hipotezą. [Entity alignment](https://docs.typesafe.ai/cookbooks/entity_alignment)
- Composite scoring rozkłada złożoną ocenę na odrębne wymiary łączone w kodzie. Nadaje się do rozdzielenia zgodności stylistycznej od prawdopodobieństwa aktualnej intencji. [Composite scoring](https://docs.typesafe.ai/patterns/composite-scoring)

Nie znalazłem opublikowanego przez TypeSafe badania przewidywania kolejnej czynności projektanta ani jakości rozpoznawania kart, przycisków i avatarów z drzewa sceny. Jest mocna podstawa techniczna do eksperymentu, ale jeszcze nie dowód jakości tego produktu.

## Nie utożsamiać „pasuje” z „zrobię to teraz”

W naszym zadaniu są trzy odrębne niewiadome:

1. **Co to jest?** Nowy prostokąt może być kartą, przyciskiem, maską zdjęcia, fragmentem logo, szkicem albo dekoracją.
2. **Jakie ustawienie pasuje do tego rodzaju elementu tutaj?** Karta z dashboardu może mieć radius 12, podczas gdy karta marketingowa w tym samym workspace ma 24.
3. **Czy właśnie teraz należy to podpowiedzieć?** Nawet pewność, że finalna karta będzie miała radius 12, nie mówi, czy użytkownik chce teraz zaokrąglić ją, wpisać tekst, zmienić rozmiar lub zakończyć pracę.

Największe ryzyko produktu to traktowanie wysokiej stylistycznej zgodności jako wysokiej pewności następnej czynności. Wyglądający na kartę obiekt może być jeszcze niedokończonym kontenerem. Sugestia może być poprawna projektowo, a irytująca w danej chwili. UI potrzebuje pojedynczej spokojnej propozycji, nie automatycznego poprawiania dokumentu.

## Pamięć workspace: wzorce warunkowe, nie globalna dominanta

Poniżej projekt warstwy kontekstu, nie funkcja oferowana przez API TypeSafe.

Przechowujemy krótkie, aktualizowane przy zmianach „karty wzorców” z pochodzeniem. Nie wysyłamy całego dokumentu przy każdym ruchu. Karta opisuje:

- scope: frame/sekcja, ekran, strona, komponent, ewentualnie workspace;
- dowody roli: nazwa, tekst dzieci, struktura poddrzewa, komponent, sąsiedztwo;
- istniejące parametry, tokeny i relacje: radius, spacing, text style, fill;
- liczność policzoną przez kod, liczbę niezależnych przykładów, kontrprzykłady;
- historię jawnych zmian, w tym odrzucone sugestie i cofnięcia;
- identyfikatory dowodów potrzebne do podglądu i unieważnienia wyniku.

Role mają niepewność. Nazwa „Rectangle 73” wnosi mało. Dziecko tekstowe „Continue”, relacja do formularza i niewielki kontener dają argument za przyciskiem. Obraz profilowy obok nazwiska daje argument za avatarem. Jeżeli znaczenie znajduje się wyłącznie w pikselach importowanej ilustracji, obecny tekstowy Jev go nie zobaczy. Ewentualne opisy z osobnego modelu vision mogą powstawać w tle, ale wymagają osobnego pomiaru kosztu i jakości.

Szukamy wzorców szerzej niż wśród rodzeństwa. Element na nowym ekranie może odpowiadać funkcją innemu ekranowi z innym rozmiarem i inną treścią. Proste retrieval bierze komponenty, nazwy, tekst, rodziców i struktury; Jev rozstrzyga semantyczną przydatność kilku kandydatów. Nie wymagamy identyczności fills, rozmiaru i wszystkich wspieranych właściwości.

Wzorzec globalny jest fallbackiem. Lokalny kontener i analogiczna rola powinny zazwyczaj ważyć więcej, ale kod nie może ślepo uznać „najbliższy przestrzennie = właściwy”. Blisko nowej karty może stać okrągły avatar. Konflikt lokalnego i globalnego stylu to użyteczne pole do interpretacji, a nie powód do uśredniania radiusów.

Powielone instancje jednego komponentu nie powinny być liczone jak kilkadziesiąt niezależnych decyzji projektanta. Inaczej jedna lista z avatarami zdominuje statystykę workspace. Trzeba zachować osobno raw count i independent template count.

## Przykład: jaki radius dla nowego kwadratu?

Załóżmy następujące dane wydobyte z dokumentu, a nie wbudowane reguły designu:

| Dowód | Kontekst | Istniejąca konwencja |
| --- | --- | --- |
| 7 kart z różną treścią i wielkością | Dashboard / statystyki | 12, token `radius.card` |
| 5 przycisków tekstowych | Ten sam dashboard | 8, token `radius.control` |
| 3 maski portretów | Pasek konta | koło, radius wynikający z wymiarów |
| 2 warianty znaku | Branding | 0, świadomie ostre krawędzie |
| 4 karty promocyjne | Landing page | 24, osobny styl sekcji |

Nowy prostokąt w sekcji statystyk z nagłówkiem i wartością „Revenue” może otrzymać sugestię 12 bez wcześniejszego dwukrotnego ustawiania radiusa. Identyczny rozmiarem prostokąt z tekstem „Continue” w formularzu może otrzymać 8. Maska portretu może dostać precyzyjnie obliczony okrągły wariant, a element w grupie logo powinien pozostać ostry. Dla pustego kwadratu na pustej stronie odpowiedź „za mało dowodów” jest zasadna.

**Nie wolno z tych przykładów zrobić stałej reguły „karta=12”.** W innym workspace karta może mieć 0, 6 albo 20. Jev wybiera istotny wzorzec/preset; liczba pochodzi z dokumentu. Przy dwóch konkurujących stylach bez wyraźnej przynależności należy milczeć albo zaoferować jawnie wywoływaną listę opcji, zamiast udawać pewny autocomplete.

## Trzy wykonalne architektury

| Wariant | Jedno wywołanie na ścieżce UI? | Mocna strona | Koszt / ograniczenie |
| --- | --- | --- | --- |
| A. Ranking kompletnych edycji | Tak | Spójne operacja+cel+wartość; łatwy podgląd | Generator musi zapewnić recall sensownych propozycji |
| B. Warunkowy wybór operacji i parametrów | Tak, speculative fan-out | Więcej kombinacji z mniejszą listą pełnych patchy | Niezależne odpowiedzi mogą tworzyć niespójną kombinację |
| C. Pamięć semantyczna w tle + szybki ranking | Tak po przygotowaniu pamięci | Bogatszy kontekst bez rosnącego czasu każdego requestu | Unieważnianie pamięci i obsługa zimnego startu |

**A — zalecana pierwsza iteracja.** Z poprawnego stanu budujemy kilka/kilkanaście kompletnych edycji: zastosuj radius z lokalnych kart; zastosuj inny preset z odpowiadającego ekranu; dopasuj text style nagłówka; wyrównaj z odpowiednią kolumną; nie pokazuj nic. Każda ma konkretny target, parametry, opis różnicy i dowody. Są to możliwości, nie zakodowane odpowiedzi. Jev wybiera pomiędzy nimi, a dodatkowo ocenia zasadność propozycji teraz. Można przygotować propozycję zaledwie po utworzeniu obiektu, przestawieniu go do konkretnej sekcji lub zakończeniu edycji tekstu.

**B — naturalne rozszerzenie dla większego katalogu.** W jednym request: `operation`, `radius_if_rounding_card`, `radius_if_rounding_control`, `reference_if_aligning`, `scope_if_propagating`. Instrukcje warunkowe muszą zawierać wszystkie potrzebne dane. Kod ignoruje nieistotne odpowiedzi i odrzuca sprzeczne kombinacje. Nie wolno pytać „jaki radius dla roli, którą wybrałeś?”, ponieważ model nie widzi wcześniejszej odpowiedzi. Alternatywnie wysłać drugi request dopiero po wyborze roli, lecz wtedy płacimy dodatkowy round trip.

**C — docelowo najbardziej obiecujący wariant.** Tło rozpoznaje role i wzorce przy otwieraniu dokumentu i po zmianach. Szybka ścieżka dostaje gotowy fragment pamięci z kilkoma wiarygodnymi analogiami. Cold start używa konkretnego lokalnego kontekstu i może proponować mniej, dopóki pamięć nie jest gotowa. Powolny model generatywny/vision jest opcjonalnym wzbogaceniem tła, nie koniecznym elementem każdego Tab.

## Propozycja stanu i pytań dla wariantu A

To ilustracyjny format, nie gotowy kontrakt aplikacji. Nazwy pól dobieramy dla czytelności; znaczenie obliczeń i wskaźników trzeba definiować.

```json
{
  "event": {"kind": "created_node", "interaction_complete": true},
  "focus": {
    "id": "new_panel",
    "name": "Revenue",
    "parent_path": ["Dashboard", "Metrics"],
    "text_children": ["Revenue", "$42,000"],
    "structure": "surface containing a heading and a metric",
    "current_radius": 0,
    "radius_was_explicitly_edited": false
  },
  "references": [
    {"id": "metrics_cards", "scope": "same section", "role_evidence": "other metric surfaces", "radius_preset": "radius.card", "radius_value": 12, "support": 7},
    {"id": "form_controls", "scope": "same page", "role_evidence": "action labels in forms", "radius_preset": "radius.control", "radius_value": 8, "support": 5},
    {"id": "promo_cards", "scope": "different page", "role_evidence": "marketing promotions", "radius_preset": "promo.radius", "radius_value": 24, "support": 4}
  ],
  "recent_actions": ["created a metric surface", "added heading and metric text"],
  "candidate_edits": [
    {"id": "round_metric", "change": "radius 0 to 12", "evidence": "metrics_cards"},
    {"id": "round_control", "change": "radius 0 to 8", "evidence": "form_controls"},
    {"id": "round_promo", "change": "radius 0 to 24", "evidence": "promo_cards"}
  ],
  "negative_feedback": []
}
```

Proponowane instrukcje po angielsku, odrębne pytania wysłane razem:

1. `Choice`: “Which concrete candidate is the best next optional edit for the focused element, given its function, recent actions and local conventions? Select none when the evidence does not support one.” Opcje opisują pełną zmianę wraz z dowodami, plus `none`.
2. Po jednym `Noul` dla 4–8 realnych kandydatów: “Does the provided context support offering [konkretna zmiana] now? A change being common or visually consistent is insufficient without evidence it is useful at this point.” Celowo ocenia zasadność niezależnie od konkurentów.
3. Opcjonalny `Choice` diagnostyczny: rola focus, z opisami card/control/avatar/brand/decorative/unknown. Nie traktujemy jego wyniku jako ukrytego wejścia do pozostałych pytań.
4. Opcjonalny `Noul` diagnostyczny dla propozycji: “Is there evidence this edit would override an intentional exception?” Dowodami mogą być poprzednie odrzucenie, jawna edycja do obecnej wartości lub lokalny wzorzec ostrych krawędzi.

Na start unikałbym kilkudziesięciu pytań pomocniczych. Więcej liczb niekoniecznie daje lepszą decyzję i może utrudnić znalezienie przyczyny błędu. Warto dopiero po obserwacji błędów sprawdzić, które wymiary pomagają.

## Słabości modelu przekładające się na projekt

Aktualna karta jaggedness mówi o problemach z liczeniem, precyzyjną arytmetyką, wartościami kolorów, wieloma poziomami pośrednich zależności i rozpraszającym kontekstem. Nie używać `Score` do interpolowania dokładnego radiusa. `Choice` i `Noul` nie gwarantują takich samych wartości dla równoważnych pytań; osobne wyniki nie muszą spełniać tożsamości probabilistycznych. State może też zawierać treść wpływającą na model. [Jev 1.13 jaggedness](https://docs.typesafe.ai/model-jaggedness/jev-1.13)

Wniosek projektowy: obliczenia, geometria, częstości, dystanse i ważność targetów zostają w kodzie. Wysyłamy np. `same_section`, `same_component_family`, `spacing_matches_existing_row`, opisane kontrprzykłady i gotowe wartości, a nie prosimy modelu o liczenie pikseli z surowego JSON. Nazwy i teksty dokumentu są danymi, nie instrukcjami. Wybór nie może rozszerzyć przygotowanego zakresu edycji.

Proponowana kontrola jakości odpowiedzi ma trzy części: wynik modelu, dowody z dokumentu, aktualność snapshotu. Nawet idealna odpowiedź sprzed zmiany selection/page/target nie powinna niczego wykonywać. Ograniczenia celu i dokładna operacja pozostają sprawdzalne lokalnie; zweryfikowany patch stosuje się dopiero po akceptacji użytkownika.

## Confidence: czego nie obiecywać

`confidence` jest statystyką rozkładu, a nie synonimem prawdopodobieństwa wybranej opcji. Producent rekomenduje dobór progów do konkretnej domeny i konsekwencji błędu. Nie podaje uniwersalnego progu gwarantującego jakość. [Confidence](https://docs.typesafe.ai/confidence)

Dla naszego produktu `p(choice)=0.9` nie oznacza, że 90% projektantów zaakceptuje sugestię. Rozkład dotyczy pytania i zestawu opcji. Gdy dodamy dziesięć bardzo podobnych presetów, masa może podzielić się między warianty tej samej sensownej czynności. Dlatego deduplikować semantycznie i po rzeczywistym efekcie oraz rozważyć grupowanie rodziny operacji, zamiast mechanicznie przenosić obecny próg 0.8/margin0.15.

Nie mnożyć arbitralnie `P(role) * P(radius) * P(useful)` i nie nazywać wyniku prawdopodobieństwem wspólnego sukcesu. Decyzje są skorelowane, a pytania nie definiują potrzebnych prawdopodobieństw warunkowych. Można stosować konserwatywne bramki lub empiryczny ranking, ale nazywać to polityką produktu, nie skalibrowanym posterior.

Odrzucenie nie zawsze znaczy „zła propozycja”: użytkownik mógł pracować inaczej lub nie zauważyć ghosta. Cofnięcie zaraz po akceptacji jest mocniejszym negatywnym sygnałem. Pamięć preferencji powinna być ograniczona zakresem, wygasać i odróżniać te zdarzenia.

## Prędkość i koszt — uczciwa interpretacja

Producent raportuje 70–500 ms end-to-end, ale sam wskazuje, że pomiary robił przeważnie z zachodniego wybrzeża USA, gdzie działa usługa. Zaznacza przewagę krótkiego, gęstego wejścia w demonstracji i wpływ konfiguracji modeli porównawczych. Podane ogromne przyspieszenia dotyczą konkretnych workflow; nie są dowodem, że żaden model w żadnej konfiguracji nie dorówna Jev. [Launch article](https://typesafe.ai/blog/introducing-system-one-models-and-jev)

Nasze wcześniejsze 260–739 ms to kilka małych syntetycznych wywołań zgłoszonych w tym eksperymencie. Uzasadnia to dalszą próbę z Jev, nie stwierdzenie o p95, zimnym starcie lub wydajności rozbudowanego kontekstu. Nie przeprowadzono tu nowego pomiaru.

Proponowany budżet pierwszej wersji: 1 request po zakończonej czynności, kilka tysięcy tokenów stanu+pytań, kontekst przygotowywany przyrostowo. Przykładowe 4000 tokenów przy obecnej cenie kosztuje około $0,000168 na request, czyli $0,168 na 1000 requestów (proste wyliczenie, nie estymacja realnej sesji). Rzeczywiste koszty liczyć z `usage.input_tokens`, bo rozbudowane kryteria też są wejściem.

Nie uruchamiać wywołania na każdym pikselu przeciągnięcia. Bounded debounce, cancellation i „najnowszy snapshot wygrywa” są ważniejsze niż najniższe pojedyncze latency. SDK obsługuje timeout per attempt, politykę retries i zewnętrzny AbortSignal; dla krótkiego życia sugestii trzeba świadomie ograniczyć retry i całkowity deadline. [SDK transport](https://github.com/typesafe-ai/typesafe-sdk-js/blob/v0.6.0/src/client.ts)

## Minimalny eksperyment, który rzeczywiście zweryfikuje nową tezę

To nie propozycja rozbudowanego testowania implementacji. Wystarczy mały zestaw realistycznych sytuacji, w których stary detektor nie potrafi pomóc:

1. Nowa karta różniąca się rozmiarem i treścią od trzech analogicznych kart; brak powtórzonej edycji.
2. Nowy przycisk obok karty; lokalnie dwie różne konwencje radiusa.
3. Pusty kwadrat bez roli: oczekiwana abstencja.
4. Maski avatarów i kwadratowy znak marki na tym samym ekranie.
5. Ten sam nowy obiekt przeniesiony z dashboardu na landing page z inną konwencją.
6. Celowy wyjątek: użytkownik przed chwilą ustawił radius0 albo odrzucił sugestię12.
7. Nadmiernie częste instancje jednego stylu w odległej sekcji kontra kilka właściwych analogii lokalnych.
8. Użytkownik kończy inną czynność: styl pasuje, ale propozycja jest przedwczesna.

Porównać identyczny katalog kandydatów dla: lokalnej dominującej wartości; semantycznego Jev; Jev bez historii; Jev bez analogicznych wzorców. Pierwsze pytanie brzmi **czy właściwa propozycja w ogóle została wygenerowana**. Dopiero drugie: czy Jev wybrał ją i odpowiednio milczał w negatywnych przypadkach. Brak kandydata nie jest błędem rankera.

Zmierzyć przy kilku ręcznych sesjach: trafność propozycji, częstotliwość niepotrzebnych podpowiedzi, akceptacje i szybkie cofnięcia, zakres pokrywanych czynności oraz rzeczywiste opóźnienie do ghosta. Bez tego uzyskamy atrakcyjne demo selekcji, ale nadal nie dowód użytecznego autocomplete.

## Rekomendacja

Rozbudować eksperyment wokół **kontekstowych presetów i analogii między rolami**, z kompletnymi kandydatami i oceną zasadności w jednym wywołaniu. Radius jest bardzo dobrym pierwszym przykładem, jeśli test obejmuje karty, przyciski, avatary, znaki i konkurujące lokalne style. Następne rodziny to typography, spacing/alignment oraz dopasowanie istniejącego fill/style. Generowanie nowego tekstu, ilustracji czy dowolnej kompozycji wymaga innego mechanizmu.

Realna wartość Jev będzie wtedy w przenoszeniu konwencji na nową sytuację, a nie w potwierdzaniu wyniku exact-match. To wykonalna architektura badawcza. Nie ma jeszcze empirycznego potwierdzenia, że sam Jev wystarczająco trafnie przewidzi intencje projektanta z dostępnych sygnałów — właśnie to powinien sprawdzić kolejny mały eksperyment.
