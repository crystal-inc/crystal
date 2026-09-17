# Checklista regresji — prace nad wydajnością Crystal

Zakres: zmiany gałęzi `codex/native-performance` od `0e9caea99`, włącznie z pierwszym zbiorczym commitem `32d9e4423`, poprawką szerokości konturów `3826b6b63` i integracją z mainem `e7e7d6664`. Lista obejmuje cały ten etap, nie tylko ostatnią poprawkę etykiet. Powstała z historii commitów i zmienionych plików.

Pola są celowo nieodhaczone: to lista do ręcznej weryfikacji, a nie deklaracja wykonania wszystkich poniższych prób. Testy automatyczne i wcześniejsze pomiary nie zastępują tego przeglądu. Część przypadków sprawdza funkcje zależne od zmienionego wspólnego mechanizmu, choć ich własnego UI nie przebudowywaliśmy.

## Jak przejść checklistę

Zacznij od małego dokumentu, na którym łatwo zobaczyć błąd, następnie powtórz główne gesty na Modern 10k. Modern 100k traktuj jako dodatkową próbę obciążeniową. Po każdym geście sprawdź zarówno podgląd w trakcie, jak i wynik po puszczeniu, odczekaniu, undo i redo. Na początku nie włączaj profilera; osobno sprawdź działanie diagnostyki.

Główna weryfikacja: macOS/native. Na webie powtórz zaznaczanie, transformacje, komponenty, tekst, obrazy, etykiety i panel właściwości — te obszary korzystają ze wspólnego kodu. Porównuj tę samą scenę i czynność. Dłuższe przygotowanie dużej sceny zapisuj osobno od przycięć podczas pracy.

## 1. Sceny testowe i przygotowanie dokumentu

Dotykaliśmy: generatora edytowalnych scen Modern 1k/10k/100k, zasobów, tokenów, komponentów oraz uruchamiania benchmarku.

- [ ] Otwórz/resetuj Modern 1k i Modern 10k; poczekaj na obrazy i tekst. Nie powinny pozostawać brakujące elementy.
- [ ] Sprawdź przyciski First board, Middle, Last board i Components oraz wyjście z benchmarku.
- [ ] Edytuj zwykłą kartę i komponent, następnie zresetuj scenę. Reset powinien odtworzyć punkt wyjścia.
- [ ] Opcjonalnie otwórz 100k; oddziel czas tworzenia dokumentu od późniejszego pan/zoom.

## 2. Zoom, przesuwanie widoku i powrót pełnej jakości

Dotykaliśmy: progów LOD, zbędnego przeliczania dokumentu po zmianie skali, przygotowania widocznych zasobów i kończenia trybu uproszczonego renderowania.

- [ ] Wykonuj zoom touchpadem w obie strony, również szybko zmieniając kierunek.
- [ ] Przejdź przez skale około 70%,30%,22%,15%,8% i wróć; etykiety mają odpowiednio znikać/wracać.
- [ ] Przesuwaj widok do wcześniej niewidocznych obszarów, również po oddaleniu całej sceny.
- [ ] Puść gest i odczekaj. Tekst, krawędzie i efekty powinny odzyskać docelową jakość bez dodatkowego kliknięcia lub poruszenia myszą.
- [ ] Porównaj początkowy i końcowy obraz przy tej samej skali; sprawdź ostrość i brak trwale pustych fragmentów.

## 3. Zaznaczanie i hierarchia

Dotykaliśmy: wyszukiwania trafień ramką, odrzucania potomków zaznaczonego przodka oraz normalizacji zaznaczenia w aplikacji.

- [ ] Zaznacz ramką mały i duży obszar, poczekaj także po puszczeniu przycisku.
- [ ] Jeśli zaznaczony jest rodzic, jego dzieci nie powinny występować jako dodatkowe niezależne zaznaczenia.
- [ ] Zaznacz z Shiftem dwoje dzieci wewnątrz hierarchii, bez ich rodzica. Oba muszą pozostać zaznaczone.
- [ ] Dodaj/usuń element Shiftem; sprawdź mieszankę zwykłych elementów, komponentów i instancji.
- [ ] Zaznacz elementy z różnych rodziców. Usuń lub przepnij jednego z nich; pozostali i prawidłowy główny element zaznaczenia muszą się zachować.
- [ ] Sprawdź to samo przez panel warstw oraz po undo/redo, a nie wyłącznie przez ramkę na canvasie.

## 4. Obrys zaznaczenia, hover i uchwyty

Dotykaliśmy: wspólnej ramki multiselectu, zbiorczego rysowania konturów, trafiania w uchwyty i ich odwzorowania dla dostępności.

- [ ] Multiselect ma jedną wspólną ramkę z uchwytami; osobne zaznaczone elementy mają kontury bez własnych kompletów białych uchwytów.
- [ ] Kontury zaznaczonych elementów mają szerokość zaznaczenia (1 CSS px), a hover zachowuje swoją szerokość (1,5 CSS px), także po zoomie i przy różnym DPR.
- [ ] Potomkowie zaznaczonego rodzica nie dostają dodatkowych obrysów zaznaczenia.
- [ ] Komponenty i instancje zachowują fiolet przy hoverze i zaznaczeniu; sprawdź także dzieci komponentu.
- [ ] Sprawdź kontury obróconych figur, ścieżek, zaokrągleń i elementów przyciętych przez ramkę.
- [ ] Klikalne miejsca uchwytów odpowiadają temu, co narysowano; obszar hoveru nie przesuwa się po zoomie.
- [ ] Jeśli korzystasz ze sterowania dostępności: multiselect udostępnia uchwyty wspólnej ramki, bez dodatkowych zestawów dla każdego rodzica.

## 5. Przesuwanie, skalowanie i obracanie zaznaczenia

Dotykaliśmy: wyznaczania wspólnej geometrii zaznaczenia i rozdzielania transformacji między różne układy rodziców.

- [ ] Przesuń, przeskaluj i obróć pojedynczy element oraz multiselect.
- [ ] Powtórz dla elementów należących do różnych ramek, także obróconych, skalowanych i zagnieżdżonych.
- [ ] Sprawdź dziecko komponentu/instancji oraz odbicia i skosy, jeśli występują w dokumencie.
- [ ] Przenieś element do innego rodzica; podgląd i wynik po puszczeniu powinny być zgodne.
- [ ] Anuluj gest Esc, a po zatwierdzeniu użyj undo/redo. Nie mogą zostawać przesunięte obrysy ani tymczasowe kopie.

## 6. Panel właściwości i pamiętanie ustawień tworzenia

Dotykaliśmy: wspólnego ustalania dostępności właściwości, ponownego użycia decyzji panelu oraz zapamiętywania właściwości nowo tworzonych elementów przy zmianie zaznaczenia.

- [ ] Porównaj panel dla pojedynczego elementu, jednorodnego multiselectu i mieszanki typów.
- [ ] Sprawdź widoczność i dostępność transformacji, wypełnień, obrysu, efektów, narożników oraz appearance; niedostępna właściwość nie powinna stawać się edytowalna.
- [ ] Edytuj wspólną właściwość wielu elementów; sprawdź wartości mieszane i wynik na wszystkich celach.
- [ ] Wejdź w pole wartości kliknięciem i Tabem, wpisz szybko `24` i zatwierdź. Pierwsza cyfra nie może znikać. Przejdź od razu do innego pola/przycisku — poprzednie pole nie może odzyskiwać fokusu.
- [ ] Sprawdź właściwości zwykłego elementu, mastera, instancji i jej dziecka.
- [ ] Ustaw styl tworzenia, zmień zaznaczenie/usuwaj lub przepinaj elementy, a następnie utwórz nowy element. Pamiętane ustawienia nie powinny przypadkowo się zerować ani pochodzić z niewłaściwego celu.
- [ ] Undo/redo zaznaczenia i edycji nie powinno niezamierzenie nadpisywać ustawień tworzenia.

## 7. Dodawanie elementów i kolejność warstw

Dotykaliśmy: wyznaczania kolejności rodzeństwa podczas zbiorczych i zagnieżdżonych transakcji.

- [ ] Wklej lub zduplikuj zagnieżdżone ramki z wieloma dziećmi; sprawdź kolejność warstw i nakładanie elementów.
- [ ] Dodawaj elementy na początku, pomiędzy i na końcu rodzeństwa.
- [ ] Grupuj, rozgrupowuj, przepinaj oraz zmieniaj kolejność warstw, potem wykonaj undo/redo.
- [ ] Zaimportuj dokument z zagnieżdżeniami, jeśli używasz importu; sprawdź, czy kolejność wewnątrz poszczególnych rodziców jest zachowana.

## 8. Komponenty, instancje i zagnieżdżone zależności

Dotykaliśmy: współdzielonego przygotowania wariantów, aktualizacji ich zależności oraz unieważniania zachowanych obrazów instancji.

- [ ] Zmień tekst, geometrię, widoczność i wygląd mastera; wszystkie dziedziczące instancje powinny się zaktualizować.
- [ ] Sprawdź instancję z lokalnym nadpisaniem: właściwe nadpisanie zostaje, pozostałe pola nadal dziedziczą zmiany.
- [ ] Sprawdź komponent zawierający kolejną instancję i przynajmniej jeszcze jeden poziom zagnieżdżenia.
- [ ] Przełącz wariant/źródło instancji; nie może pozostać tekst lub obraz poprzedniego wariantu.
- [ ] Przesuwaj i skaluj element mastera w trakcie gestu, nie tylko przez końcową zmianę pola.
- [ ] Usuń/przenieś ostatnią instancję, zmień źródło, następnie przywróć instancję przez undo. Nie może wrócić stary cache.
- [ ] Sprawdź zmiany źródła także wtedy, gdy instancja była poza ekranem; po powrocie musi mieć aktualny wygląd.

## 9. Tekst i fonty

Dotykaliśmy: przygotowania i zachowywania layoutów tekstowych, tekstu nadpisanego w instancjach oraz współdzielenia zasobów z eksportem.

- [ ] Edytuj treść zwykłego tekstu oraz tekstu w instancji; sprawdź wynik w trakcie i po zakończeniu edycji.
- [ ] Zmieniaj font, rozmiar, szerokość pola i parametry wpływające na łamanie wierszy; layout nie może pozostać stary.
- [ ] Powtórz dla auto-layoutu, tekstu pod obróconym rodzicem i kilku instancji tego samego mastera.
- [ ] Wyjedź tekstem poza ekran, wróć, zmień skalę i użyj undo/redo; nie powinien znikać ani wracać w poprzedniej wersji.
- [ ] Jeżeli masz przypadek opóźnionego/brakującego fontu, sprawdź aktualizację po jego pojawieniu się, również w zagnieżdżonych instancjach.

## 10. Obrazy

Dotykaliśmy: wykrywania potrzebnych obrazów, zachowywania ich zależności podczas kolejnych etapów przygotowania i zwalniania pamięci.

- [ ] Sprawdź pierwszy wjazd na obraz oraz ponowny powrót po długim pan/zoom.
- [ ] Ten sam obraz użyty w wielu miejscach, także w instancjach, powinien być spójny i nie znikać wybiórczo.
- [ ] Podmień obraz i zmień jego sposób dopasowania/przycięcia; sprawdź master, instancje i undo/redo.
- [ ] Sprawdź obrazy w zagnieżdżonych komponentach i elementach z clippingiem/efektami.
- [ ] Przełącz stronę podczas ładowania wielu obrazów. Obrazy nowej strony muszą dokończyć ładowanie; kolejka nie może zatrzymać się na anulowanych zasobach poprzedniej strony.
- [ ] Na ciężkiej scenie wracaj do wcześniejszych obszarów; nie powinno być trwałych pustych pól ani ciągłego migania po zatrzymaniu.

## 11. Podglądy zmian — wspólny LocalScene

Dotykaliśmy: odczytów nakładek podglądu, ich priorytetu, zbiorczego odczytu sceny i uwzględniania elementów tymczasowych.

- [ ] Porównaj element w trakcie przeciągania/resize z wynikiem po zatwierdzeniu.
- [ ] Twórz tymczasowy element i anuluj go; jego etykieta, obrys i trafianie nie mogą pozostać na canvasie.
- [ ] Ukrywanie, zmiana wyglądu i przepięcie rodzica w podglądzie powinny być spójne z właściwym renderowaniem.
- [ ] Po zakończeniu/anulowaniu kolejnych gestów nie powinny zostawać stare przesunięcia ani nadpisania.
- [ ] Zmień stronę dokumentu i wróć: podglądy z poprzedniej strony nie mogą przeciekać do następnej.

## 12. Etykiety ramek i komponentów

Dotykaliśmy: oddzielenia przygotowania geometrii w świecie od zależnego od zoomu układu tekstu oraz wspólnego wyniku dla rysowania i hit-testu.

- [ ] Zmieniaj zoom i pan: nazwa pozostaje przy właściwej krawędzi, poprawnie się skraca i nie zajmuje nieaktualnego obszaru kliknięcia.
- [ ] Klikaj etykietę przed i po zoomie/pan; wybierany jest właściwy element.
- [ ] Zmień nazwę, rozmiar, obrót, skos i rodzica ramki; etykieta ma odświeżyć pozycję i treść.
- [ ] Sprawdź zderzające się etykiety dużych i małych ramek oraz ramki wewnątrz ramek/sekcji.
- [ ] Sprawdź hover, zaznaczenie, fiolet komponentów i zmianę motywu.
- [ ] Sprawdź nowe elementy podglądu, ukrywanie, przejście między stronami i zmianę mastera poza aktualną stroną, jeśli masz taki dokument.
- [ ] Po dograniu fontu nazwa powinna mieć aktualne skrócenie i obszar trafiania.

## 13. Tokeny i motywy w zmienionych ścieżkach renderowania

Dotykaliśmy: sceny testowej z tokenami oraz odświeżania geometrii/zasobów/chrome, które konsumują ich wynik. Nie przebudowywaliśmy całego systemu tokenów.

- [ ] Na Modern 10k zmień `size.base` i sprawdź alias `card.width`, następnie undo.
- [ ] Oddzielnie zmień `space.card` i `shadow.blur`; układ oraz efekty powinny się odświeżyć także w instancjach.
- [ ] Przełącz Benchmark scheme Light/Dark, oddal i ponownie przybliż scenę; nie mogą wracać stare kolory.
- [ ] Sprawdź te zmiany na wybranych elementach i bez zaznaczenia, wraz z etykietami i panelem właściwości.

## 14. Kafelki, cache, efekty i pamięć GPU

Dotykaliśmy: rozpoznawania aktualności kafelków, ich cyklu życia, harmonogramu rysowania, uwzględniania kosztu flush oraz zwalniania zasobów.

- [ ] Po edycji, przesunięciu, usunięciu i undo nie powinny zostawać stare piksele ani „duchy” elementów.
- [ ] Powtarzaj pan/zoom między odległymi częściami sceny; po ustaniu ruchu wszystkie widoczne fragmenty muszą się dorysować.
- [ ] Sprawdź cienie, rozmycia, clipping, przezroczystość, obrysy i zaokrąglenia przy różnych skalach.
- [ ] Dłużej popracuj na 10k, opcjonalnie 100k, a potem wróć do pierwszego obszaru. Utrata/zastąpienie cache nie może zmieniać końcowego obrazu.
- [ ] Rozróżnij wolniejsze dochodzenie do pełnego obrazu pod obciążeniem od trwałego braku fragmentów lub nieaktualnej treści.

## 15. Eksport

Dotykaliśmy: ponownego użycia layoutów tekstu, zasobów efektywnych instancji i eksportu realizowanego etapami z zachowaniem przyjętego stanu sceny.

- [ ] Eksportuj zwykłą ramkę i slice z tekstem, obrazami, efektami oraz instancją zawierającą nadpisania.
- [ ] Porównaj eksport z końcowym widokiem canvasa; sprawdź tekst, fonty, clipping i przezroczystość.
- [ ] Sprawdź co najmniej dwie skale eksportu dostępne w aplikacji.
- [ ] Podczas dłuższego eksportu przesuń/zbliż widok i wykonaj edycję. Przyjęty eksport nie powinien mieszać stanów sprzed i po zmianie.
- [ ] Jeśli UI udostępnia anulowanie, anuluj eksport i uruchom następny; edytor powinien nadal reagować.

## 16. Native, diagnostyka i build produkcyjny

Dotykaliśmy: komunikacji klatki JS ↔ native, odczytu metryk, profilera, kolejki wywołań i dodatkowych danych developerskich.

- [ ] Otwórz dokument, przełącz stronę i ponownie otwórz aplikację; nie powinien pojawiać się błąd inicjalizacji canvasa ani `invalid frame reply`.
- [ ] W buildzie developerskim uruchom record, wykonaj jedną czynność i stop; sprawdź, czy zapis powstał i da się odczytać.
- [ ] Porównaj zachowanie z wyłączonym i włączonym nagrywaniem. Sam odczyt metryk nie powinien wymuszać ukończenia renderowania sceny.
- [ ] Sprawdź inspector i panel warstw przy dużym zaznaczeniu, także z zamkniętymi devtools.
- [ ] W buildzie produkcyjnym dodatkowe developerskie sondy i interfejs benchmarku/profilera nie powinny wyciekać do zwykłej ścieżki użytkownika. Build e2e jest osobnym buildem testowym.

## Co zapisać przy znalezieniu błędu

Dla każdej nieudanej próby: punkt checklisty, commit/build, native albo web, dokument/scena, skala, konkretne elementy, kroki, oczekiwany i rzeczywisty wynik. Zapisz, czy błąd występuje w trakcie gestu, po puszczeniu, po odczekaniu czy po undo/redo. Przy wydajności zaznacz, czy profiler był włączony i czy był to pierwszy wjazd w obszar, czy powrót do już obejrzanej zawartości.

Przydatne uzupełnienia: [scena Modern](modern-scene.md) i [diagnostyka developerska](deep-diagnostics.md). Dotychczasowe pomiary nie dowodzą 16 ms dla całej klatki; nie traktuj samego czerwonego słupka ani wyniku JS jako kompletnej diagnozy regresji.
