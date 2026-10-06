# Audyt SEO Crystal

Audyt z 3 października 2026 obejmuje publiczne `crystal.design` oraz nowy landing
w worktree `landing-page`, branch `feat/new-landing-page`. Celem jest pozyskiwanie
nowych zapisów na waitlistę z wyszukiwania. Zakładam anglojęzyczny rynek projektantów
UI i produktu; wielkość popytu na poszczególne frazy nie została zmierzona.

Największym problemem obecnej produkcji jest bardzo skąpa treść opisująca produkt
i brak części podstaw SEO. Nie ustalono jednak, dlaczego Google nie pokazuje strony:
do tego potrzebny jest raport konkretnego URL w Google Search Console. Zmiany
opisane jako poprawione są lokalne i wymagają wdrożenia.

## Ustalenia i priorytety

| Priorytet | Problem i dowód | Wpływ i działanie | Status |
| --- | --- | --- | --- |
| P0 | Brak danych z Search Console o wykryciu, ostatnim crawlu, wybranym canonical i indeksacji | To pierwszy krok diagnostyczny. Zweryfikować domenę i sprawdzić URL strony głównej; nie zgadywać powodu wykluczenia. | Wymaga dostępu do GSC |
| P1 | Produkcyjne `/sitemap.xml` zwraca 404; robots.txt zawiera tylko komentarze dodane przez Cloudflare, bez wskazania mapy | Ułatwić wykrywanie kanonicznych podstron. Brak sitemap sam w sobie nie oznacza blokady indeksowania. | Dodane sitemap.ts i robots.ts |
| P1 | Produkcyjne `/` oraz nowe `/`, `/privacy`, `/terms` nie miały canonical | Ujednolicić sygnały adresów, w tym wejścia z parametrami kampanii. | Każda z czterech podstron ma własny canonical HTTPS |
| P1 | `http://crystal.design/` odpowiada 200 zamiast przekierowania | Serwer udostępnia drugą wersję strony. Włączyć permanentne HTTP → HTTPS na brzegu Cloudflare i zachować ścieżkę oraz query string. | Pozostaje konfiguracja produkcji |
| P1 | Produkcja pokazuje głównie „Redefining the way you design” i przycisk; nowy opis był równie ogólny | Użytkownik i robot potrzebują jasnej kategorii, odbiorcy i sposobu działania produktu. | Nowy tytuł, description, opis hero i widoczne pytania o produkt |
| P1 | `product-tour.tsx` tworzy opis scen dopiero przy `state.expansion === 1`; początkowy HTML nie zawierał opisu agentów ani autocomplete | Istotnej treści nie można uzależniać wyłącznie od interakcji. | Opis agentów, autocomplete, współpracy i waitlisty jest też w statycznej sekcji pytań |
| P1 | Tło PNG ważyło 1 887 418 B i jest używane w hero, toolkit oraz waitliście | Zmniejszyć pobierane zasoby, szczególnie na telefonie. | WebP 58 120 B, około 97% mniej; PNG zachowane jako źródło |
| P2 | Brak JSON-LD potwierdzony w wyrenderowanym DOM produkcji | Pomóc Google rozpoznać nazwę witryny. Schema nie gwarantuje pozycji ani rozszerzonego wyniku. | WebSite z nazwą Crystal i alternatywą crystal.design |
| P2 | Nowa waitlista dziedziczyła tytuł Twittera ze strony głównej; strony prawne dziedziczyły social metadata homepage | Każdy udostępniony URL powinien opisywać własną stronę. | Wspólny helper generuje kompletne metadane per URL |
| P2 | Publiczne `editor-embed.html` i `editor-agent-embed.html` nie miały noindex | To demonstracyjne dokumenty edytora, nie strony pozyskujące ruch. | noindex, follow; brak w sitemap; robots nie blokuje odczytania noindex |
| P2 | Podgląd canvas w dolnej części strony ładował iframe jako eager | Nie konkurować z zasobami pierwszego ekranu. | Lazy loading tylko dla dolnego podglądu |
| P2 | Sukces analityczny był wysyłany zarówno dla nowego adresu (201), jak i ponownego zapisu (200) | Zawyżone wyniki utrudniają porównywanie kanałów i wariantów strony. | Oddzielone zdarzenia nowych i istniejących zapisów |
| P3 | `www.crystal.design` nie rozwiązuje się w DNS | Opcjonalnie obsłużyć wpisywanie adresu z www, dodać DNS i permanentne przekierowanie na domenę główną. Nie jest to warunek indeksacji domeny bez www. | Pozostaje konfiguracja domeny |

Nie znaleziono `noindex` ani nagłówka `X-Robots-Tag: noindex` blokującego produkcyjną
stronę główną. Przeglądarka i curl otrzymały 200. Klient Python dostał 403, co wymaga
ewentualnej korelacji z logami Cloudflare, ale nie dowodzi blokowania Googlebota.
Nieistniejący URL poprawnie zwraca 404. HTTPS działa. Dokument ma `lang="en"`,
viewport, pojedynczy H1 i serwerowo renderowaną treść.

## Przegląd treści i konwersji

**Hero:** pozostawiono główne hasło „Less repetition. More imagination.”. Opis teraz
wyjaśnia, że Crystal jest edytorem AI do interfejsów, oraz wymienia agentów,
autocomplete i współpracę. Tytuł wyszukiwania to „Crystal — AI UI Design Tool &
Collaborative Editor”. To robocze pozycjonowanie, nie wynik badania wolumenów.

**Product tour:** pokazuje produkt, co jest lepszym dowodem niż ogólne deklaracje.
Animacja pozostaje doświadczeniem użytkownika; kluczowe informacje są również
czytelne bez jej obsługi. Przed publikacją zweryfikować, że przedstawione integracje
i funkcje odpowiadają rzeczywistemu zakresowi zapraszanej wersji produktu.

**Współpraca i toolkit:** nagłówki i funkcje są w HTML, hierarchia H2 → H3 jest
spójna. Kolejny krok to prawdziwe przykłady: wspólny ekran, edycja komponentu,
zmiana tokenu i jej rezultat. Nie dodawać fikcyjnych opinii, liczby użytkowników
ani obietnic oszczędności czasu.

**Pytania o produkt:** nowa widoczna sekcja opisuje kategorię, odbiorców, agentów,
autocomplete, współpracę oraz warunki zapisu. Jest renderowana na serwerze i nie
dodaje JavaScriptu. Nie dodano FAQ rich-result markup ani fikcyjnych ocen produktu.

**CTA i waitlista:** trzy prawdziwe linki prowadzą do `/waitlist`. Formularz wymaga
tylko emaila, newsletter jest opcjonalny, błędy zachowują wprowadzone dane, a sukces
przenosi fokus na potwierdzenie. Testować później jeden wariant naraz: np. opis
korzyści nad formularzem lub krótszą ścieżkę zapisu. Nie zmieniać etykiety na
„Get instant access”, jeśli dostęp nadal wymaga zaproszenia.

**Zaufanie:** istnieją kontakt, privacy i terms. Można wzmocnić rozpoznawalność przez
widoczne informacje o twórcach i potwierdzone profile produktu. „Crystal design”
jest niejednoznaczne: wyniki obejmują inne firmy i inne znaczenia słowa crystal.
Spójnie używać nazwy Crystal, domeny i kategorii produktu w publicznych profilach.

## Co zrobić przy wdrożeniu

1. Wdrożyć nowy landing razem z plikami SEO; potwierdzić, że zmiany z worktree
   znalazły się w opublikowanym bundlu.
2. W Cloudflare skonfigurować permanentne HTTP → HTTPS. Sprawdzić brak pętli,
   poprawne przekierowanie podstrony i zachowanie parametrów kampanii.
3. Uruchomić `pnpm --filter landing verify:seo https://crystal.design` oraz ręcznie
   sprawdzić finalny robots.txt. Cloudflare może modyfikować go niezależnie od repo.
4. Zweryfikować własność domeny w Google Search Console. Dla `/` sprawdzić test
   aktywnego URL, dostępność dla robota, rendered HTML, canonical wybrany przez
   Google i dokładny powód ewentualnego wykluczenia.
5. Wysłać `https://crystal.design/sitemap.xml` w GSC i poprosić o indeksowanie
   strony głównej. Zgłosić mapę także w Bing Webmaster Tools po weryfikacji domeny.
6. Sprawdzić w logach Cloudflare żądania zweryfikowanych robotów oraz odpowiedzi
   403/429/5xx. Nie wyłączać całej ochrony na podstawie pojedynczego testu klienta.
7. Ustalić bazowy raport: organic impressions, clicks, CTR, zapytania brand/non-brand,
   wejścia organiczne, przejścia do formularza i nowe zapisy. GSC pokazuje zapytania,
   Umami ruch i zdarzenia; nie zakładać możliwości przypisania konkretnego emaila
   do konkretnego zapytania z Google.

## Rozwój ruchu poza marką

Poniższe grupy to hipotezy do weryfikacji przez wyniki wyszukiwania, GSC i rozmowy
z odbiorcami. Nie zmierzono wolumenów ani trudności, więc kolejność nie jest prognozą
ruchu. Strony tworzyć dopiero z konkretnym materiałem, nie przez powielanie landingu.

| Intencja | Kandydaci na zapytania | Właściwa treść |
| --- | --- | --- |
| Znalezienie produktu | crystal design, crystal AI design, crystal editor | Homepage z jasną kategorią i spójnymi odniesieniami do marki |
| Wybór narzędzia | AI UI design tool, AI design editor | Homepage oraz prawdziwe demo od pomysłu do edytowalnego interfejsu |
| Wykonanie zadania | AI design agent, AI interface design | Osobna strona pokazująca wejściowy prompt, wynik, poprawki i ograniczenia |
| Przyspieszenie pracy | design autocomplete, AI autocomplete for UI design | Strona z sugestiami w kontekście, akceptacją i przykładami użycia |
| Porównanie rozwiązań | AI design tools, Figma alternatives | Uczciwe porównanie oparte na sprawdzonych możliwościach; bez obiecywania nieistniejącej zgodności |

Każdy taki materiał powinien prowadzić do waitlisty i być podlinkowany z istniejących
stron. Dystrybucję oprzeć na prawdziwych materiałach produktowych, profilach twórców
i miejscach, gdzie pracują docelowi projektanci. Nie kupować masowych linków ani
nie tworzyć dziesiątek pustych stron pod warianty tej samej frazy.

## Weryfikacja i ograniczenia

- Test HTTP przed zmianami wykazał brak canonical, sitemap, robots, WebSite i
  noindex podglądów oraz błędne dziedziczenie metadanych; kontrolny 404 działał.
- Po zmianach ten sam zakres przechodzi na serwerze developerskim i lokalnym
  produkcyjnym Workerze Cloudflare. Weryfikator jest w `scripts/verify-seo.mjs`.
- Końcowa walidacja: 113 testów w 19 plikach, lint, check-types, build i
  verify:cloudflare:built zakończone powodzeniem. Test regresyjny ponownego zapisu
  najpierw wykazał błędnie naliczaną konwersję, a po poprawce przeszedł.
- Sprawdzono widoczność treści w przeglądarce i szerokość 390 px. To kontrola
  responsywności, nie wynik Core Web Vitals.
- Próba PageSpeed Insights zwróciła 429 z powodu limitu API. Nie ma wiarygodnego
  wyniku Lighthouse ani danych terenowych LCP, INP i CLS z tego audytu.
- Font Inter TTF ma około 844 KiB. Warto przygotować sprawdzony WOFF2 o potrzebnym
  zakresie znaków i porównać wygląd; nie zmieniono kroju ani glifów w tym pakiecie.
- Nie odczytano GSC, Bing Webmaster Tools, statystyk Umami ani logów produkcji.
  Nie zmieniono DNS, ustawień Cloudflare ani publicznego wdrożenia.
- Brak wyniku w wyszukiwaniu `site:` nie stanowi rozstrzygającego testu indeksacji.
  Samo wdrożenie technicznych poprawek nie gwarantuje indeksacji ani pozycji 1.

## Źródła

- [Google o treści ładowanej przez JavaScript](https://developers.google.com/search/docs/crawling-indexing/javascript/lazy-loading): robot nie obsługuje strony jak człowiek; ważna treść musi być dostępna do pobrania i renderowania.
- [Google o nazwie witryny i WebSite](https://developers.google.com/search/docs/appearance/site-names): spójne sygnały nazwy i dane na stronie głównej.
- [Ograniczenia operatora site](https://developers.google.com/search/docs/monitor-debug/search-operators/all-search-site): do diagnostyki konkretnego adresu używać URL Inspection.
- [Podstawy SEO według Google](https://developers.google.com/search/docs/fundamentals/seo-starter-guide): użyteczna treść, odkrywalność i brak gwarancji pierwszej pozycji.
