# Jak publiczne projekty wykorzystują Jev

Stan: 18 września 2026. Research kodu i dokumentacji autorów; bez uruchamiania projektów i bez nowych wywołań modelu. Poniższe projekty są niezależne od TypeSafe. Publiczny kod potwierdza sposób integracji, nie jakość produkcyjną ani skuteczność przewidywania ruchów projektanta.

## 1. Browser Use: Jev Ultrafast

Najmocniejszy przykład dla architektury Crystal. `choose()` buduje z aktualnie widocznych kontrolek indeks elementów i zbiór legalnych operacji. W **jednym żądaniu** wysyła `Choice` operacji oraz oddzielne, warunkowe `Choice` celu dla kliknięcia, wpisania tekstu i wyboru opcji. Stan zawiera URL, tytuł, tekst strony, opis elementów i dziesięć ostatnich akcji. Dopiero odpowiedź określa konkretną parę operacja–element; kod czyta wyłącznie pytanie o cel odpowiadające wybranej operacji. Osobny mały LLM pisze treść, gdy wybrano wpisanie tekstu. [Kod `model.py`](https://github.com/browser-use/jev-ultrafast/blob/main/jev_ultrafast/model.py)

Instrukcje pytania o cel jawnie zakładają daną operację. Nie udają, że równoległe pytanie zna wynik wyboru operacji. Uwzględniają aktualne wartości i historię, aby unikać powtarzania zakończonych kroków. [Kod `questions.py`](https://github.com/browser-use/jev-ultrafast/blob/main/jev_ultrafast/questions.py)

Autorzy publikują pomiary kilku zadań, ale sami ograniczają porównanie wydajności do trzech powtórzeń jednego zadania na jednym profilu. Wybór `DONE` wymaga osobnej weryfikacji. To uruchamialny eksperyment z opisanymi wynikami, nie dowód uniwersalnej niezawodności. [README i granice pomiarów](https://github.com/browser-use/jev-ultrafast/blob/main/README.md)

**Wniosek dla Crystal (interpretacja):** model może wybierać rodzinę działania oraz źródło/cel/parametr z obserwowanego dokumentu, zanim powstanie gotowy patch. Nie musi wyłącznie porównywać kilkunastu kompletnych patchy ułożonych wcześniej przez heurystyki. Istotna różnica: Browser Use dostaje jawny cel tekstowy; autocomplete musi dopiero oszacować intencję z czynności.

## 2. Home Assistant: typesafe-assist

Autor opisuje pojedyncze żądanie ze spekulacyjnym zestawem pytań o intencję, cel, urządzenie, pokój, jasność i inne parametry. Wejściem jest wypowiedź oraz encje udostępnione Assist. Wyniki trafiają do istniejących intencji Home Assistant, np. `HassTurnOn` i `HassLightSet`. Potwierdzenia są szablonowe. Niepewne, konwersacyjne lub wieloczęściowe żądania oraz operacje wymagające swobodnego tekstu przejmuje opcjonalny model zapasowy. [README autora](https://github.com/JanOstrowka/typesafe-assist)

**Poziom dowodu:** sprawdzony opis repozytorium; narzędzie przeglądarkowe nie udostępniło pliku implementacji. W chwili odczytu repozytorium miało jeden commit. Nie przedstawiam tego jako niezależnie zweryfikowanego wdrożenia produkcyjnego.

**Wniosek dla Crystal (interpretacja):** operacja i jej argumenty mogą być oddzielnymi zamkniętymi pytaniami, a wykonanie pozostać w istniejącym silniku. To podobny kierunek do Browser Use, ponownie z jawnym poleceniem zamiast przewidywania intencji.

## 3. Unclutter: klasyfikacja elementów przed zapisaniem reguł

`evaluationRequest()` wysyła zwięzłe opisy kandydatów DOM i osobne `Choice` dla każdego: zachowaj, reklama, cookie, promocja, newsletter, social albo niepewne. Nie wybiera tylko jednego zwycięzcy. `rulesFromAnswers()` pomija zachowaj/niepewne i stosuje progi 0,9 dla dostępnego prawdopodobieństwa wybranej opcji oraz confidence. Z odpowiedzi powstaje reguła z selektorem przygotowanym przez kod, nie przez model. [Kod `lib/jev.ts`](https://github.com/kitze/unclutter/blob/main/lib/jev.ts)

Rozszerzenie zapisuje reguły lokalnie według szablonu strony i ponownie stosuje je bez żądań modelu; selektory waliduje na bieżącym DOM. Autor zaznacza, że rozpoznawanie szablonów jest heurystyczne, a progi nie są deklaracją skalibrowanej trafności. [README autora](https://github.com/kitze/unclutter)

**Wniosek dla Crystal (interpretacja):** przydatny precedens dla klasyfikacji ról wielu elementów i pamięci wzorców. Jednocześnie dowodzi, że model jako ostatni klasyfikator jest prawidłowym zastosowaniem — samo miejsce na końcu przepływu nie oznacza bezsensownej integracji.

## 4. pg-jev: semantyczne zapytania do danych

Rozszerzenie Postgresa tworzy pytanie `Noul`, `Choice` albo `Score` dla każdego wiersza i wysyła wiele pytań ze wspólnym stanem. `Noul` sprawdza, czy konkretny rekord spełnia opisany warunek; `Choice` wybiera kategorię; `Score` ocenia według uporządkowanych poziomów. Wyniki są buforowane po treści rekordu i definicji pytania. Kod obsługuje grupowanie zapytań i współbieżność. [Implementacja SQL/PL-Python](https://github.com/realZachi/pg-jev/blob/master/sql/jev--0.1.0.sql)

To przykład rozszerzenia, które umożliwia filtrowanie i ranking po znaczeniu bez embeddingów. Autor podaje własny pomiar na 129 wierszach; nie odtwarzaliśmy go. Projekt wymaga wysyłania ocenianych rekordów do API i opisuje ograniczenia pełnego skanu oraz cache per sesja. [README autora](https://github.com/realZachi/pg-jev)

**Wniosek dla Crystal (interpretacja):** Jev może pomagać już przy doborze analogicznych elementów i wzorców, nie tylko przy ostatecznej selekcji gotowych sugestii. Rozsądny eksperyment to semantyczna ocena referencji po tanim, szerokim filtrowaniu legalności i zakresu.

## 5. Jevthoven: sekwencja decyzji tworząca muzykę

Autor opisuje przejście od planu, instrumentów, harmonii i intencji frazy do wyboru kolejnych taktów. Każdą wybraną jednostkę kod rozwija w konkretne nuty. Ostatnie takty, motyw i plan harmonii stanowią kontekst następnego kroku. [README autora](https://github.com/cocktailpeanut/jevthoven)

Dokument kontraktu pokazuje `Choice` spośród pełnych legalnych taktów i zaznacza, że dołączone przykładowe odpowiedzi są wymyślonymi fixture'ami, nie wynikami modelu. Niezależne parametry mogą być pytane razem; zależne kroki trzeba rozwiązać sekwencyjnie albo zaoferować kompletne zgodne kombinacje. [Kontrakt integracji](https://github.com/cocktailpeanut/jevthoven/blob/main/docs/03_JEV_API.md)

**Poziom dowodu:** opis i kontrakt, bez uruchomienia oraz bez niezależnego badania jakości muzyki. **Wniosek dla Crystal (interpretacja):** skończony repertuar operacji może dawać złożone rezultaty przez kompozycję; zwiększanie liczby pytań samo w sobie nie usuwa ograniczeń repertuaru ani zależności między decyzjami.

## Co z tego wynika, a czego nie

Te przykłady uzasadniają eksperyment z Jev wcześniejszym w przepływie: rozpoznawanie intencji, wybór analogii, operacji i argumentów. Nie uzasadniają oddania modelowi dowolnych współrzędnych, kodu czy mutacji. We wszystkich sprawdzonych implementacjach przestrzeń odpowiedzi i wykonanie pozostają kontrolowane przez aplikację.

Żaden z powyższych projektów nie stanowi dowodu, że Jev trafnie przewiduje następny ruch projektanta bez polecenia. Browser Use i Home Assistant rozwiązują zadania o znanym celu; Unclutter ma stałą politykę; pg-jev otrzymuje jawny warunek; Jevthoven dostaje prompt muzyczny. Dla Crystal osobno trzeba zbadać rozpoznawanie intencji z historii interakcji i dobór właściwego wzorca z dokumentu.

Do odkrywania repozytoriów użyto wyszukiwarki oraz katalogów społecznościowych. Liczby wpisów, gwiazd ani opisów katalogowych nie traktowano jako dowodu produkcyjnego zastosowania.
