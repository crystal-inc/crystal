# `.crystal` jako środowisko autocomplete

Data: 2026-09-28. Kierunek produktu wskazany przez właściciela: `.crystal` ma być dla projektowania tym, czym JSX jest dla edycji interfejsu w kodzie. Status tego dokumentu: konkretny kontrakt architektury do realizacji; nie opis wdrożonej funkcji. [Wartości i scenariusze](./canvas-autocomplete-value-contract.md) określają pożądane rezultaty, a [audyt](../audits/2026-09-27-canvas-autocomplete.md) opisuje stan implementacji.

## Decyzja i miara sukcesu

Autocomplete pracuje **wewnątrz bieżącego języka projektu**, a nie na opisie sceny tworzonym ad hoc dla modelu. Canvas jest wizualnym edytorem `.crystal`: wskazanie elementu, ukończenie gestu i Tab mają odpowiedniki w jednym, wersjonowanym wirtualnym pliku. Model dostaje prefix/suffix lub region następnej edycji w tym pliku i zwraca fragment tego samego języka. Ghost i zapisany projekt przedstawiają tę samą zmianę.

Pełny projekt ma jedną kanoniczną reprezentację tekstową na daną wersję: strony, hierarchię, kolejność, tekst, Auto Layout, instancje, tokeny i Themes. Binarny kontener eksportu niesie ten tekst oraz osobne zasoby obrazów i fontów. „1:1” oznacza wierną semantycznie reprezentację wszystkich funkcji wspieranych przez format i jawną diagnostykę tego, czego format lub silnik nie umie zachować. Nie oznacza wysyłania każdego bajtu całego projektu przy każdej podpowiedzi. Duży projekt wymaga kontekstu ograniczonego budżetem, z jednoznacznym odniesieniem do wersji i pozycji w pełnym pliku.

Istniejący `WorkspaceDoc` może pozostać trwałym modelem i źródłem zdarzeń. Wymóg dotyczy tego, aby **model-facing** warstwa `.crystal` była aktualna, kanoniczna i traktowana jako główne środowisko predykcji. Zmiana całej persystencji na tekst nie jest warunkiem tej decyzji.

## Co już istnieje, a czego brakuje

[`@repo/crystal-format`](../../packages/crystal-format/README.md) jest jedynym mostem między tekstem `.crystal` i `WorkspaceDoc`; ma `print`, `parse`, `diff`, `CrystalProjection` oraz `applyPatch`. Projekcja utrzymuje strukturę całego otwartego projektu. Provider obsługuje FIM i next-edit na tekście tej składni. To jest właściwy fundament, więc nie projektujemy konkurencyjnego JSON-owego języka sugestii.

Brakuje przede wszystkim **tożsamości pliku i kursora** w runtime. [`readWindow`](../../packages/crystal-format/src/window/window.ts) wydrukowuje ograniczony kontekst, czasem zwijając całe poddrzewa; inne strony zwykle pomija. [`buildInsertRequest`](../../packages/client/product/src/features/canvas-autocomplete/window/buildInsertRequest.ts) otwiera FIM po ostatnim dziecku wybranego parenta, bez względu na pozycję wskazanego dziecka. Dwa różne zaznaczenia mogą więc dać identyczny request. Next-edit bierze ostatnią edycję z tej samej strony, nawet po przejściu do niezależnego fragmentu projektu. Historia atrybutów używa ścieżki `design.crystal`, ale jej unidiff ma sztuczną linię `@@ -1 +1 @@`. Poprawna składnia i głosowanie modeli nie naprawiają zgubionego kursora.

## Wspólny model edycji

```mermaid
flowchart LR
    A[WorkspaceDoc i gest na canvasie] --> B[Wersjonowany obraz .crystal]
    B --> C[Pozycja lub region w pełnym pliku]
    C --> D[Ograniczony kontekst FIM / next-edit]
    D --> E[Propozycja w .crystal]
    E --> F[Parse + diff + walidacja]
    F --> G[Resolved preview]
    G --> H[Jedna spójna akceptacja w WorkspaceDoc]
    H --> B
```

Moduł **obrazu języka** bierze aktualną `CrystalProjection`, zwraca niezmienny kanoniczny tekst wraz z rewizją oraz mapę `pageId`/`nodeId`/zakresu tekstu na pozycje w tym tekście. Budowa tekstu może być leniwa i cache'owana dla rewizji; nie wolno uaktualnić samej mapy bez tekstu albo odwrotnie. Wszystkie strony są w logicznym obrazie, nawet jeśli request wybierze tylko część. Specyfikacja nie wymaga utrzymywania drugiej, niezależnej kopii tekstu po każdym ruchu myszy.

Moduł **pozycji edycji** przekształca stan canvasu w jedno miejsce insercji albo region edycji: strona, focus, zakończona akcja, odpowiedni parent i sąsiedzi w języku. Jego mały interfejs zwraca `editSite` powiązane z rewizją albo świadomą abstencję z przyczyną. Zaznaczenie wcześniejszego rodzeństwa musi umieć umieścić FIM przed późniejszym rodzeństwem. Dla pustego rodzica jest miejsce między jego tagami. Wskazanie kilku parentów albo niejednoznacznej luki nie jest domyślnie równoznaczne z dopisaniem na końcu; bez rozstrzygnięcia nie ma podpowiedzi. Nie trzeba narzucać modelowi nazwy wzorca, żeby wiedział, **gdzie** ma pisać.

Moduł **kontekstu modelu** buduje prefix/suffix lub region z tej samej rewizji, w tym rzeczywistej pozycji edycji. Dla małych projektów można wysłać dosłowny tekst całego `design.crystal`. Dla dużych projektów moduł ogranicza budżet i zachowuje niezbędne otoczenie, tokeny oraz źródła instancji. Zwijane fragmenty mają jawne oznaczenie i mapowanie do oryginału; model nie dostaje zwiniętej kopii jako rzekomo pełnego pliku. Nie wolno zastosować zmian do zakresów, których model nie widział albo których pozycja nie jest określona. Plik i historia next-edit odnoszą się do tego samego wirtualnego `design.crystal`; diff odzwierciedla rzeczywistą zmianę, bez fikcyjnych numerów linii.

Moduł **transakcji sugestii** interpretuje odpowiedź `.crystal` w ramach widocznego regionu, wyznacza patch względem zamrożonej rewizji, odrzuca niepoprawne referencje oraz sprawdza reguły dokumentu. Po ochronie świadomych edycji użytkownika buduje dokładnie ten wynik, który zobaczy ghost. Akceptacja ma wykonać całą logiczną sugestię albo nic. Rozwiązany układ, tekst, token bindings i instancje po Tab odpowiadają preview. Format języka pozostaje wspólnym wejściem i wynikiem; patch jest wewnętrznym sposobem zastosowania tekstowej edycji do `WorkspaceDoc`.

## Warunki sprawdzające ideę

1. Dla każdego wspieranego dokumentu `parse(print(projection.current()))` daje ten sam kanoniczny model. Zmiana w `WorkspaceDoc` podnosi rewizję; nowy obraz i mapa pozycji powstają razem. Znane zaokrąglenie geometrii przez silnik oraz niewspierane dane są jawne.
2. W tej samej sekwencji trzech kart zaznaczenie pierwszej i ostatniej daje **różne** pozycje FIM, z zachowaniem suffixu istniejących dzieci. Model nie może niepostrzeżenie nadpisać suffixu. Pusta grupa i rzeczywista luka mają własne przykłady.
3. Model widzi ten sam aktualny plik w kolejnych edycjach. Next-edit po zmianie w A, a następnie wyborze B, nie edytuje A. Historia ma rzeczywisty zasięg i pokazuje add/duplicate/move wtedy, gdy te gesty wyznaczają następny krok.
4. Mały i duży projekt używają tego samego pojęcia `editSite`. Okno może być różne, ale pominięte strony i poddrzewa są rozpoznawalne. Źródła komponentów oraz tokeny potrzebne do sugestii nie giną po ograniczeniu budżetu.
5. Wygenerowany fragment daje poprawną składnię i poprawny rezultat: dokładny spacing, rodzic, liczba nowych elementów, bindings, warianty i bezpieczny scope. Prawidłowa karta z dziećmi jest jednym Tab i jednym Undo. Błąd dowolnego dziecka zostawia zero zmian.
6. Preview i zapisany wynik mają tę samą geometrię po solverze i te same relacje. Spóźniona odpowiedź z dawnej rewizji nie trafia do aktualnego projektu.
7. Sprawdzamy te warunki na autentycznych gestach w web i native oraz na syntetycznych scenach modelu. Oddzielnie mierzymy trafność pokazanych, pokrycie dodatnich scenariuszy i koszt uwagi. Zielony parser albo 3/3 zgodnych próbek nie zastępują takiego pomiaru.

## Wybór drogi implementacji

Rozważone warianty:

| Wariant                                                             | Korzyść                                                                                                   | Ograniczenie                                                                                                    |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Dopisać markery do obecnego window-printingu                        | Mała zmiana i szybki eksperyment.                                                                         | Brak trwałej tożsamości pełnego pliku i słabe mapowanie zmian po zwinięciu; utrwali źródło dzisiejszych błędów. |
| **Wersjonowany wirtualny `design.crystal` nad `CrystalProjection`** | Jeden język, określone miejsce edycji, spójny zakres, zgodność z istniejącym grafem, parserem i exportem. | Wymaga mapy zakresów z drukarki, nowych przypadków insercji między rodzeństwem i dokładnego preview/commit.     |
| Uczynić tekst `.crystal` trwałym magazynem zamiast `WorkspaceDoc`   | Fizyczny plik jako źródło prawdy.                                                                         | Przebudowuje współpracę, silnik, undo, zasoby i synchronizację; nie wykazano, że to potrzebne autocomplete.     |

Wybór: drugi wariant. Zaczyna się od istniejącej projekcji i drukarki, bez równoległego, ręcznie aktualizowanego stringa. Jeżeli pomiary pokażą zbyt drogie drukowanie pełnego tekstu, optymalizować cache i indeks inkrementalnie za tym samym interfejsem, bez zmiany semantyki. To głębszy moduł niż zestaw niezależnych helperów od prompta, cursorów i preview: jedno miejsce odpowiada za spójność rewizji, tekstu, pozycji oraz zakresu edycji.

## Kolejność wdrożenia

1. Dodać testy i diagnostykę wersjonowanego obrazu całego projektu oraz mapy node↔tekst. Najpierw prosty dokument, potem nested text, Auto Layout, instancje, tokeny, wiele stron i asset references. Porównać pełny wirtualny tekst z tekstem exportu tej samej rewizji.
2. Zmienić tworzenie FIM tak, by kursor wynikał z `editSite`. Obsłużyć insert przed suffixem bez dopuszczenia ucieczki do innego parenta; zweryfikować preview i Tab dla początku, środka, końca i pustego parenta. Przy niejednoznaczności nie wysyłać requestu.
3. Oprzeć next-edit o rzeczywistą lokalizację i historię działań w tym samym pliku; ograniczyć region według sensu edycji, nie arbitralnej liczby sąsiednich wierszy. Zmiana zaznaczenia lub przyjęcie podpowiedzi nie może odtworzyć starej lokalizacji.
4. Doprowadzić walidację referencji, semantycznego zakresu, preview i akceptacji do warunków z [audytu](../audits/2026-09-27-canvas-autocomplete.md). Zabezpieczenia wykonania są potrzebne niezależnie od jakości modelu.
5. Zmierzyć realny FIM/next-edit na scenariuszach oraz w web/native. Nie uznawać implementacji wirtualnego pliku za poprawę wartości bez porównania wyniku pracy projektanta.

W pierwszym wdrażanym wycinku istniejące `CrystalProjection`, `print`/`parse` i `WorkspaceDoc` pozostają. Nowa odpowiedzialność to wierna, wersjonowana pozycja edycji w `.crystal`. Wszelkie dalsze uproszczenia modelu intencji i optymalizacje druku mają podporządkować się temu kontraktowi.
