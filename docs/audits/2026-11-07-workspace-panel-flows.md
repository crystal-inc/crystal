# Panel chatu i Tokens — flow do przeglądu

Stan: 7 listopada 2026, roboczy branch `codex/code-mode-mvp`.

Zakres: lewy panel edytora, który pokazuje chat albo Tokens. „Dokument/workspace” oznacza plik Crystal. „Space” oznacza układ widoków wewnątrz pliku.

**Uzgodnione:** wybrany widok wraca per dokument, również pusty chat i puste Tokens. Nowy dokument zaczyna od pustego chatu. Szerokości paneli mogą być wspólne między dokumentami.

## 1. Co jest zapamiętywane i gdzie

| Ustawienie | Obecny zakres | Uwagi |
| --- | --- | --- |
| Wybrany widok: Tokens / pusty chat / konkretna rozmowa | Per dokument i jego pochodzenie | Zapis lokalny na tym urządzeniu. Wybór jest wspólny dla Design i Code w tym dokumencie. |
| Wybrana rozmowa | ID sesji w zapisanym widoku dokumentu | Samo przywrócenie widoku nie tworzy nowej sesji. |
| Model wybrany dla pustego chatu | Razem z widokiem dokumentu | Zmiana modelu w pustym chacie zapisuje wybór. Niedostępny model zastępuje dostępny wybór w UI. |
| Tekst niewysłanej wiadomości | Osobny mechanizm: konto + dokument + chat | Tekst jest przechowywany do 24 godzin od ostatniego zapisu. Wygaśnięcie tekstu nie zmienia wyboru panelu. |
| Załączniki do niewysłanej wiadomości | Pamięć działającej aplikacji | Uchwyty plików nie są odtwarzane po pełnym restarcie. |
| Szerokość panelu | Wspólna między dokumentami, osobno Design i Code | **Uzgodnione.** |
| Panel otwarty / zamknięty | Obecnie wspólny między dokumentami, osobno Design i Code | **Do decyzji D1:** zapis widoku per dokument nie obejmuje jeszcze tego ustawienia. |
| Aktywny tryb Design / Code | Stan działającego edytora | Po ponownym utworzeniu edytora startuje Design. **Do decyzji D5.** |

Klucz dokumentu uwzględnia też konto i pochodzenie pliku. Dla lokalnych plików obejmuje bibliotekę i ID pliku; dla hosted również endpoint, sesję i ewentualny link dostępu. Kopia w innej bibliotece może więc mieć osobne preferencje nawet przy takim samym ID pliku.

## 2. Jak wybieramy widok przy otwarciu

1. Przy pierwszym utworzeniu edytora link do konkretnego chatu ma pierwszeństwo przed zapisaną preferencją. Otwiera też panel.
2. Jeśli usługa chatu nie jest dostępna, wybierane są Tokens.
3. W pozostałych przypadkach odczytujemy zapisany widok tego dokumentu.
4. Jeśli zapis jest poprawny, przywracamy go dokładnie: Tokens, pusty chat albo konkretną rozmowę.
5. Jeśli zapisu nie ma albo jest uszkodzony, wybieramy **pusty chat**. Nie tworzymy sesji i nie wysyłamy wiadomości.

Wybrany widok i otwarcie panelu to osobne rzeczy. Można mieć zapamiętany pusty chat, ale zamknięty panel. Samo przywrócenie wyboru nie wymusza otwarcia panelu, z wyjątkiem wejścia linkiem do rozmowy.

Liczba tokenów, wiadomości ani podłączonych projektów nie wybiera rodzaju panelu.

## 3. Zwykłe flow

| Sytuacja użytkownika | Obecne zachowanie |
| --- | --- |
| Tworzysz pierwszy raz plik A | Wybrany jest pusty chat. Widoczność panelu wynika z ustawienia otwarcia panelu. |
| W A wybierasz Tokens, nawet gdy są puste; zamykasz i otwierasz A | Wracają Tokens. |
| W A masz pusty chat, nic nie wysyłasz; otwierasz A ponownie | Wraca pusty chat. Nie powstaje sesja ani zadanie agenta. |
| W A wybierasz rozmowę X; otwierasz A ponownie | Wraca rozmowa X. |
| W A wybierasz Tokens; tworzysz nowy plik B | B zaczyna od pustego chatu. Wybór Tokens w A nie ustawia widoku B. |
| Przełączasz A → B → A | Każdy dokument odtwarza własny wybrany widok. Szerokość jest wspólna. Otwarcie panelu jest obecnie wspólne w obrębie trybu. |
| Zmieniasz Page w tym samym pliku | Pozostaje ten sam panel i chat. Page nie jest osobną jednostką zapisu tej preferencji. |
| Zmieniasz Space w tym samym pliku | Wybrany panel/chat nadal należy do tego samego dokumentu. W Design wejście do Space może zamknąć panel — szczegóły poniżej. |
| Oglądasz zwykły Page z kolumną Layers | Historia rozmów jest nad Layers. Nagłówek chatu nie dubluje ikonki historii. |
| Oglądasz Space lub Code z ukrytą kolumną canvasa | Historia jest dostępna w nagłówku chatu; oba miejsca korzystają ze wspólnej listy rozmów. |
| Zwijasz i rozwijasz panel | Zachowujesz wybrany widok i rozmowę. |
| Klikasz Tokens, kiedy Tokens są już otwarte | Panel się zamyka. Zapamiętany wybór pozostaje Tokens. |
| Klikasz „New chat” | Wybierany jest draft dokumentu. Sesja powstaje dopiero po wysłaniu pierwszej wiadomości. |
| Wracasz do „New chat”, mając niewysłaną wiadomość | Draft dokumentu może nadal zawierać tę wiadomość. Nie tworzymy wielu pustych sesji. |
| Po Tokens otwierasz chat zwykłym przyciskiem | Obecnie wybierany jest pusty chat. Wcześniej otwarta rozmowa X nie jest osobno pamiętana pod wyborem Tokens. **D2.** |
| Otwierasz ten sam plik po pełnym przeładowaniu | Odtwarzany jest zapisany widok dokumentu. Osobno odtwarzane są ustawienia panelu i tekst draftu. |
| Duplikujesz plik lub otwierasz kopię w innej bibliotece | Nowy klucz dokumentu daje własną preferencję; bez zapisu zaczyna się pusty chat. |

„New chat” oznacza jeden roboczy draft bez sesji dla danego dokumentu. Napisana, ale niewysłana wiadomość korzysta z tego samego draftu przy kolejnych wejściach do pustego chatu.

## 4. Design, Code, Space i PiP

| Sytuacja | Obecne zachowanie |
| --- | --- |
| Jesteś w rozmowie X i wchodzisz do Code | Rozmowa X pozostaje wybrana. Code używa własnej zapamiętanej szerokości i stanu otwarcia panelu. |
| Jesteś w Tokens i wchodzisz do Code | Wybierany jest pusty chat. Ten wybór zapisuje się dla dokumentu. |
| Wracasz z Code do Design | Wybrany chat pozostaje ten sam. Poprzedni widok Tokens z Design nie jest automatycznie przywracany. **D3.** |
| W Design wchodzisz w inny Space | Istniejące zachowanie Space zamyka panel. Wybrany chat/Tokens pozostaje zapamiętany, więc można go ponownie rozwinąć. |
| W Code zmieniasz Page albo Space | Nie wybierasz przez to nowego chatu. Zmienia się powierzchnia Design; projekt i jego podgląd zostają. Zamknięcie panelu przy wejściu do Space jest wyłączone dla Code. |
| Zamieniasz appkę i canvas kliknięciem PiP | Wybrany panel i chat pozostają bez zmian. |
| Przesuwasz lub chowasz PiP | Wybrany panel i chat pozostają bez zmian. |
| Space nie ma odpowiedniego canvasa dla Tokens | Tokens mogą być niedostępne w tym układzie i panel nie jest pokazywany. Sam zapis wyboru nie jest z tego powodu zamieniany na chat. |
| Uruchamiasz ponownie edytor, będąc wcześniej w Code | Odtwarzanie rodzaju panelu nie przywraca trybu Code. Nowy właściciel edytora zaczyna od Design. **D5.** |

Wybrany rodzaj panelu jest obecnie **wspólny dla obu trybów w danym dokumencie**. Rozdzielone są szerokości i stan otwarcia panelu.

## 5. Pierwsza wiadomość i odpowiedzi w tle

| Sytuacja | Obecne zachowanie |
| --- | --- |
| Pusty chat, jeszcze bez wiadomości | Zapisany jest wybór pustego chatu; brak sesji agenta. |
| Wysyłasz pierwszą wiadomość i czekasz w tym samym otwartym panelu | Po utworzeniu sesji panel przechodzi do tej rozmowy i zapisuje jej ID. |
| Wysyłasz wiadomość, po czym wybierasz Tokens albo inną rozmowę | Spóźnione zakończenie tworzenia sesji nie nadpisuje nowszego wyboru panelu. |
| Wysyłasz wiadomość, po czym zamykasz i ponownie otwierasz panel | Zamknięcie unieważnia poprzednią publikację widoku. Zadanie może powstać, ale nie przejmie automatycznie aktualnego panelu. Sesja może być dostępna w historii. |
| Pierwsza wiadomość nie została przyjęta | Gdy jej draft nadal jest aktywny, zostaje przywrócony tekst i informacja o błędzie. |
| Przeładowujesz aplikację dokładnie podczas tworzenia pierwszej sesji | Ostatnim zapisanym widokiem może nadal być pusty chat, mimo że sesja zdążyła już powstać. Nie ma automatycznego wyszukiwania i przejęcia takiej sesji po restarcie. **Luka do rozważenia.** |
| Agent kończy pracę w istniejącej rozmowie, gdy oglądasz Tokens | Wynik należy do rozmowy. Samo zakończenie zadania nie jest poleceniem przełączenia panelu. |

## 6. Przypadki brzegowe, które trzeba świadomie ustalić

Poniżej jest zachowanie wynikające z kodu oraz luki. Nie wszystkie te scenariusze mają osobny test całego UI.

| Przypadek | Obecny stan / ryzyko | Co wymaga decyzji |
| --- | --- | --- |
| **D1. Otwarcie panelu między dokumentami** | Zamknięcie panelu w A wpływa na ustawienie używane przy otwieraniu B, w tym samym trybie. | Czy otwarcie/zamknięcie też zapisywać per dokument? Szerokość pozostaje wspólna zgodnie z ustaleniem. |
| **D2. Rozmowa X → Tokens → przycisk chatu** | Wraca pusty chat, bo osobno nie pamiętamy ostatniej rozmowy pod widokiem Tokens. | Czy przycisk chatu ma wracać do X, a dopiero „New chat” otwierać pusty chat? |
| **D3. Tokens w Design → Code → Design** | Wejście w Code zmienia zapis wyboru na chat; powrót do Design nie przywraca Tokens. | Czy rodzaj panelu też ma być osobny dla Design i Code, przy zachowaniu wspólnej rozmowy? |
| **D4. Link do rozmowy** | Link ma pierwszeństwo przy utworzeniu edytora. Sam początkowy wybór nie zapisuje się, dopóki nie nastąpi zmiana widoku. Zapisana wcześniejsza preferencja może więc nadal wskazywać Tokens. | Czy wejście linkiem ma od razu zastępować zapamiętany wybór dokumentu? Zmiana linku do chatu w już otwartym edytorze wymaga też osobnego testu. |
| **D5. Powrót po zamknięciu w Code** | Wybrany panel jest odtwarzany, a tryb edytora zaczyna od Design. | Czy aktywny tryb też zapisywać per dokument? |
| Zapisana rozmowa już nie istnieje lub utracono do niej dostęp | Przywracanie preferencji nie waliduje sesji przez API. Pozostaje wybrany jej ID, a mechanizm odczytu rozmowy obsługuje problem. Nie ma dedykowanego automatycznego przejścia do pustego chatu. | Ustalić fallback i komunikat dla niedostępnej rozmowy. |
| Brak usługi chatu w chwili otwierania | Odczyt wybiera Tokens. Samo późniejsze pojawienie się usługi nie uruchamia ponownie odtwarzania preferencji dla tego samego dokumentu. | Czy czekać na zakończenie inicjalizacji zamiast przejściowo wybierać Tokens? |
| Usługa istnieje, ale modele/lista rozmów jeszcze się ładują | Wybór panelu można odtworzyć bez tych danych. Pusty chat może pokazać ładowanie lub informację o modelach. | Nie utożsamiać ładowania danych z brakiem wybranego widoku. |
| Ten sam dokument otwarty w dwóch oknach | Każde okno ma własny bieżący stan. Wspólną lokalną preferencję nadpisuje ostatnia zmiana; nie ma synchronizacji aktywnego widoku między oknami. | Czy ostatni zapis wystarczy, czy preferencja ma być osobna per okno? |
| Uszkodzony zapis albo brak dostępu do lokalnego storage | Bez poprawnego zapisu wybierany jest pusty chat, jeśli usługa chatu jest dostępna. Przy niedostępnym storage wybór może nie przetrwać restartu. | Obecny bezpieczny fallback; nie jest zależny od liczby tokenów. |
| Ponowne logowanie / zmiana pochodzenia hosted | Klucz zawiera identyfikatory pochodzenia, w tym sesji hosted. Zmiana klucza oznacza osobną preferencję. | Sprawdzić, czy przy kolejnym logowaniu na to samo konto chcemy zachować tę preferencję. |
| Niewysłana wiadomość ma ponad 24 godziny | Tekst draftu wygasa. Wybrany widok nadal może być pustym chatem. | To obecna polityka draftów, niezależna od zapamiętywania panelu. |
| Restart z niewysłanymi załącznikami | Tekst może wrócić, a uchwyty plików nie wracają. | Czy UI powinien wyraźniej informować o konieczności ponownego dodania plików? |
| Jawny reset stanu testowego E2E | Reset wybiera Tokens i resetuje parametry paneli. Wywołanie jest dostępne przez mechanizm testowy. | Oddzielić ten przypadek od normalnego otwierania dokumentu w ocenianiu flow. |

## 7. Co jest potwierdzone testami

- Nowy dokument zaczyna od pustego chatu bez tworzenia sesji.
- Pliki A i B odtwarzają różne wybory: Tokens w A i pusty chat w B.
- Odtwarzają się pusty chat, Tokens i konkretna rozmowa po ponownym zamontowaniu panelu.
- Późne zakończenie tworzenia sesji respektuje zmianę panelu i jego zamknięcie.
- Inna biblioteka z takim samym fizycznym ID dokumentu nie przejmuje poprzedniego chatu.
- Design i Code zachowują osobne szerokości i stan zwinięcia.
- Wejście w Code z wybraną rozmową zachowuje tę rozmowę.
- Wejście do Space w Design zamyka panel, a ponowne otwarcie może pokazać ten sam task.

Ostatnia weryfikacja tej poprawki: 44 testy w `WorkSpaceContext`, `EditorWorkSpace` i `AgentChatPanel`; lint zmienionych modułów przeszedł.

## Źródła w kodzie

- [Wybór, zapis i przywracanie widoku](../../packages/client/product/src/features/editor/core/workspace/workSpacePresentation.ts)
- [Akcje panelu i ochrona przed spóźnionymi wynikami](../../packages/client/product/src/features/editor/templates/primary/WorkSpaceContext.ts)
- [Wejście do Code i złożenie panelu](../../packages/client/product/src/features/editor/templates/primary/Layout.tsx)
- [Wspólne szerokości i stan otwarcia dla obu trybów](../../packages/client/product/src/features/editor/core/hooks/useEditorWorkSpacePanels.ts)
- [Zamykanie panelu przy wejściu w Space](../../packages/client/product/src/features/editor/templates/primary/shell/useWorkSpaceExitOnSpaceEntry.ts)
- [Zapis i wygasanie tekstu draftu](../../packages/client/product/src/features/agent/application/agentComposerDraftStorage.ts)
- [Klucz pochodzenia dokumentu](../../packages/workspace/src/doc/WorkspaceRef.ts)
