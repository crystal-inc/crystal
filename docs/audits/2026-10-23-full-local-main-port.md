# Full i Local na aktualnym main

Status: implementacja, świeży przegląd, poprawki i końcowa weryfikacja zakończone. Gałąź jest gotowa do przeglądu; jawne ograniczenia opisano poniżej.

## Zakres

Jedna aplikacja obsługuje Full oraz Local. Full zachowuje chmurę, współpracę i Crystal AI. Local zapisuje w natywnej bibliotece; serwer służy do uwierzytelniania i aktualizacji. Pliki lokalne są też dostępne dla Full, ze swoją odrębną tożsamością. Płatności i automatyczny transfer między biblioteką a chmurą nie należą do tej zmiany.

Bazą jest `435801719077ffb749aecdbc1691b8f6b7baabd3`. Ponowne pobranie main z GitHuba 23 października potwierdziło ten sam commit. Stary branch i worktree zachowano. Bieżąca praca: `codex/full-local-main`; serwer ma oddzielny lokalny commit. Niczego nie wypchnięto ani nie scalono, a publiczny wskaźnik submodułu nie został podniesiony.

## Zachowanie danych

Biblioteka mieści się w katalogu danych aplikacji macOS, poza cache webview. Natywny zapis używa uporządkowanego dziennika SQLite WAL, pełnej synchronizacji, kontroli integralności i potwierdzeń trwałego zapisu. Przy awarii pozostają dane do ponowienia oraz zweryfikowane kopie odzyskiwania. Zamknięcie aplikacji, wylogowanie i zmiana trybu opróżniają przyjęte zapisy przed zwolnieniem zasobów. Zwykła edycja zapisuje się automatycznie; interfejs reaguje na rzeczywisty błąd zapisu.

Import staje się widoczny dopiero po zapisaniu treści i wymaganych zasobów. Fonty zachowują podzbiory, zakresy znaków, osie i metadane fallback. Obrazy, miniatury, schowek i eksport korzystają z właściwego konta i biblioteki, także przy identycznych identyfikatorach dokumentów. Archiwum odzyskiwania zawiera potrzebne obrazy, a nie same odnośniki do zewnętrznego magazynu. Migracja pozostawia źródło; nieobsługiwany compact, przyszły schemat i brakujące zasoby są odrzucane przed zapisem do celu.

## Pierwszeństwo main

Całe `packages/renderer` i `packages/render-core` pozostały bez zmian względem main. HistoryManager, magazyn i dostęp do per-node text bodies oraz cache skanowania fontów mają identyczne źródła. Zachowano negocjację formatu Full, protocol v4/compact, lazy loading, ponowne użycie skanu fontów oraz dotychczasową kolejkę i harmonogram miniatur. Natywny dziennik deklaruje Yjs; nie przełącza globalnego backendu Full.

## Dotychczasowe wyniki

- API contracts: 186; identyfikacja pochodzenia dokumentu: 13 testów.
- Serwer: 2583 testy przechodzące, 1 odtworzony błąd z main, 3 pominięte; 94 testy integracyjne z izolowaną bazą i transportami przechodzą.
- Zapis na prawdziwym tymczasowym dysku: 53 różne kontrakty przechodzą, w tym awaria procesu, pełny dysk, utracona odpowiedź, odzyskiwanie i tożsamość.
- Kompletny wcześniejszy przebieg produktu obejmował istniejące błędy main; nie zaliczono ich jako przechodzących. Zestaw zasobów, importu, odzyskiwania, miniatur i schowka po zakończeniu tego etapu: 356 różnych testów przechodzących. Dodatkowo workspace 68 i cały crystal-format 280.
- Harness: 1102 testy przechodzące i 3 pominięte po złożeniu pełnego przebiegu z dwoma pełnymi poprawionymi plikami. Faktyczny MCP relay uruchomiony na losowym porcie, w katalogu tymczasowym, z wyłączonym zapisem konfiguracji klientów.
- Headless Chromium, prawdziwe logowanie i izolowany serwer: 3/3 — Full zachowuje wynik AI i synchronizację po odświeżeniu; Local nie wysyła żądań projektowych; grant i downgrade działają.

Błędy odziedziczone z main pozostają jawne: pięć przypadków workspace (w tym historia i budżet surowych aktualizacji); osiem przypadków produktu dotyczących importów architektury, inspektora, rozmiaru aktualizacji i selekcji klawiaturą; natywna makieta ABI oraz nieobsłużone odrzucenie w teście normalizacji fontów; serwerowy test adnotacji źródeł promptów. Lint produktu ma istniejące ostrzeżenie w `hydrate-probe.ts`. Każdą kwalifikację błędu jako odziedziczonego potwierdzono na źródłach main; nie zmieniano tych asercji, aby uzyskać zielony wynik.

- Natywna paczka ARM64 `0.0.0` zbudowana i zweryfikowana: podpis ad hoc, bez podpisu aktualizacji; poprawna suma DMG. Nie była instalowana ani uruchamiana.
- Porównanie ze źródłami main: idle, pan i drag-one na tych samych scenach 1506 i 4506 węzłów, osobno Yjs i compact. Wszystkie 612 wierszy liczników są identyczne. Niedostępne miary geometrii pozostają niedostępne, nie są traktowane jako zero. To porównanie pracy silnika, nie czasu prezentacji na macOS.
- Oryginalne testy ładowania: main 16/16 i port 16/16, łącznie z pojedynczym skanem fontów i jego ponownym użyciem. Kontrakty compact: 16/16. Przeglądarkowe mosty położenia kart i dostępności: 4/4 w ukrytym Chromium.
- Bieżące typy produktu i harnessu, pełny lint native, lint zmienionego produktu, granice platform oraz pełne testy MCP 16/16 przechodzą. Faktyczne pakiety produkcyjne web i native mają wymagane ścieżki produktu i nie zawierają zabronionych znaczników DEV/E2E.

## Granice weryfikacji

Nie uruchamiano natywnej aplikacji Crystal, systemowych okien wyboru plików ani automatyzacji pulpitu w tym porcie. Jeden szeroki, wcześniejszy zestaw JS objął istniejącą próbę AppKit bez okna; nie używała fokusu, wejścia ani uprawnień i została wykluczona z dalszych przebiegów. Pozostałe natywne testy zapisu działają na katalogach tymczasowych, a tożsamość chroniona używa wstrzykniętej pamięci. Wyników headless nie przedstawia się jako dowodu poprawności natywnych pikseli, systemowych paneli ani opóźnienia prezentacji na macOS.

Paczka testowa ma podpis ad hoc i nie jest publikowaną aktualizacją. Dystrybucja nowych kont Local wymaga osobno opublikowanych i zweryfikowanych instalatorów, podpisów i manifestu. Nie wykonano publikacji ani zmian produkcyjnych.

## Decyzje podjęte podczas przenoszenia

Pełny zapis decyzji i ich kosztów, w kolejności z dziennika prac:

1. Ruling: Continue the already-approved product/spec and inline execution while creating a refreshed implementation order for the user's approved main-first port — repeated permission gates would re-ask an action the user explicitly authorized — cost if wrong: clarify scope if a genuinely new product requirement arises; no release/merge/push authority is inferred.

2. Ruling: Native durable libraries retain their explicit Yjs journal format and open current main's Yjs backend explicitly, including current HistoryManager and per-node carriers; Full hosted format negotiation/compact/v4 remain untouched — main's configurable hosted default cannot reinterpret a native resource-only Y.Doc as a complete compact file, and the approved library format is full Yjs — cost if wrong: native compact files require their own versioned storage implementation/migration later; no existing compact source may be silently converted, deleted or accepted as an incomplete native file.

3. Task1: Ruling: Preserve and report the five current-main workspace failures while porting the authorized feature; do not revert main or repair unrelated behavior speculatively — all five occurred on untouched435801719, and exact assertions/seed are retained — cost if wrong: a repository-wide green gate remains unavailable until those baseline defects are resolved; final comparisons must disclose them, and no new failure is accepted automatically.

4. Task3: Ruling: Keep the unchanged prompt annotation test as an explicit private-main baseline failure — all154 missing annotations are byte-for-byte present in fefb4bca6 Markdown, with unchanged validator, and adding invented source annotations would expand this feature into unrelated agent prompt maintenance — cost if wrong: private all-green release gate remains blocked; exact prompt blobs/errors and validator hash are retained and never counted as passed.

5. Task5: Ruling: A supplied WorkspaceStorageBinding is a Yjs-specific adapter (its factory receives a Y.Doc), so it selects current main's Yjs backend independently of the hosted process default; an explicitly incompatible compact option rejects before IO. Full/default opens still negotiate main's own backend — cost if wrong: a future compact-native adapter must introduce its own explicit contract, rather than reinterpret this Yjs binding.

6. Task5: Ruling: Durable prepare/commit waits run only for disk-bound documents; browser/compact atomics retain main's synchronous commit phase after the original body await — avoid introducing extra wait windows or old UndoManager behavior into Full — cost if wrong: a future browser durability feature must explicitly opt into its own appropriate lifecycle.

7. Task6: Ruling: Ordinary native reopen trusts its previously acknowledged resource prefix and uses main's lazy image/font bootstrap; full existing-node scans require explicit prepareExisting for import/repair, while added populated pages still scan their newly introduced nodes — retain main loading work and avoid re-running the old whole-file audit on every open — cost if wrong: imported legacy/exchange paths must opt into complete preparation before publication (Tasks7/9); damaged preexisting resources surface on lazy read rather than make unrelated frame edits scan the file.

8. Task6: Ruling: Carry the LocalLibraryHost/Handle pure type contract and fixture support in Task6 so native resource adapter tests and later services share one exact typed IO boundary — they contain no runtime admission/UI changes and otherwise only defer a necessary dependency toTask7 — cost if wrong: consumers still require Task8 capability wiring; no partially ported app may be launched.

9. Task6: Ruling: Carry the unchanged hydrate-probe.ts lint warning as a main baseline diagnostic; bind the exact source blob and assert the full diagnostic list has no other entry — user gave main priority and feature code did not introduce it — cost if wrong: product universal zero-warning gate remains unavailable until the original probe is typed separately; never call the full lint clean.

10. Task7: Ruling: Keep Task7 as the independently testable acquisition/format owner and move shared route/catalog/runtime presentation, preview/export/clipboard and editor storage wiring plus their original origin/consumer tests into Task8 with product capability/session composition — those modules directly import ProductAccess/AuthTransitions and recovery presentation owned by the later composition; forcing a nominal Task7 UI build would require temporary internal mocks or prematurely port its whole dependency graph. The final product scope and every original acceptance gate remain required; plan order is updated locally — cost if wrong: Task8 is larger and cannot claim completion without those consumer tests, while Task7 alone is explicitly not a runnable Local product. Task9 still owns complete recovery/import lifecycle verification, including the new warm image handoff prerequisite.

11. Task8: Ruling: Existing unscoped scene-mirror pictures cannot prove their account/library origin and are not migrated into scoped keys — cost: one cold picture-cache miss on upgrade, never a project file or resource deletion. Full and Local retain main picture preparation/paint milestones thereafter.

12. Task8: Ruling: Carry the two known resource-exchange expectations into Task9, which owns full file exchange and main lazy font adaptation; the required complete product run has been performed and all edition/origin/runtime-specific assertions pass. This is a phase checkpoint, not an all-green or completed Local product claim — cost if wrong: Task9 remains a required release gate, and neither case may be silently accepted as main baseline.

13. Task9: Ruling: Add a neutral acquireDocument lease seam to durable imports and a catalog-owned factory for independent native document IO leases — image-store choice must precede WorkspaceDoc construction and resource IO must outlive its initiating catalog. Product openLocalWorkspaceDocument shares one WeakMap-owned preparation/image owner until the exact pooled Doc is destroyed, while each caller closes one idempotent borrower. Ordinary opens retain incremental preparation; full graph audit is explicit before import publication and resume — cost if wrong: import failure keeps its reservation/held lease for retry, never substitutes cloud or ephemeral storage. Native handoff/catalog-close and resumed-resource cases2/2 then all five native image/recovery cases5/5 pass.

14. Task9: Ruling: Portable capture is a deliberate async WorkspaceDoc operation on a cloned snapshot, not a schema switch or edit-path serialization. It embeds referenced external SHA bodies and legacy image markers while preserving live state, text carriers and unknown roots. Missing bodies reject; document and pending recovery use it, without a format-v2 migration — cost if wrong: emergency export fails explicitly instead of emitting an incomplete-looking valid file. Property test found an async legacy-alias race (captured old marker loaded the live replacement [0] instead of [2]); resolve the captured immutable store key directly. Complete affected workspace resource/snapshot/import suites20/20 pass, including40 random portable image bundles and20 alias schedules.

15. Task10: Ruling: Port the distribution/auth/CAS and headless browser harness, but do not reintroduce the old Mac2/system file-dialog automation, desktop restart helpers or native takeover specs — the user explicitly rejected that testing method, and the approved plan limits this phase to headless/non-UI verification — cost if wrong: native pixels and OS file panels stay an explicit acceptance gap; disk/runtime policies are covered through Rust and pure JS, not claimed as GUI acceptance.

16. Final: Ruling: Same-ID cross-origin leakage was not established beyond explicitly copied clipboard content — retain exact account/library/origin fences and tested scoped readers — cost if wrong: an untested interleaving could expose another origin's resources; no exhaustive isolation proof is claimed.

17. Final: Ruling: Compact/native routing and Full v4 source tracing found no additional regression — retain explicit native Yjs admission and main server-authoritative negotiation — cost if wrong: an untested protocol interleaving can still fail and needs a focused reproduction.

18. Final: Ruling: Text edits, undo/redo and async rollback retain main's owners and coherent finalization — preserve those mechanisms without speculative rewrites — cost if wrong: an uncovered rollback schedule can lose an edit; existing baseline failures remain visible.

19. Final: Ruling: Ordinary image preparation/import ordering and inline data URLs remain accepted, with concrete exceptions fixed in findings1/2/4 — inline bytes are already self-contained — cost if wrong: another missed resource path may produce an incomplete export.

20. Final: Ruling: Global font-registry lifetime has no separately established new account leak — preserve main's registry and fix only proven coverage conversion — cost if wrong: pixel selection or cross-document residency could still be incorrect; no blanket pixel claim.

21. Final: Ruling: Migration/reservation/recovery identity flows retain inspected source-preservation and origin checks — no additional ownership defect was established — cost if wrong: an uncovered reservation schedule can block retry; initialization finding5 is separately fixed.

22. Final: Ruling: Private HTTP/realtime/worker/AI/downgrade review found no concrete bypass — keep current policy, without claiming an exhaustive security/deployment audit — cost if wrong: an untested endpoint or race could bypass edition policy.

23. Final: Ruling: Main/port source preservation and headless counters establish only their measured work — no native frame-time, universal memory or OS-responsiveness claim — cost if wrong: a native workload may regress despite equal counters.

24. Final: Ruling: Native pixels/dialogs/Keychain/install/launch/update delivery remain unverified under the user's desktop restrictions — packaging is build evidence only — cost if wrong: platform acceptance may expose issues before release.

25. Final: Ruling: Inherited failures stay explicitly unresolved rather than green — no new review finding is classified as inherited — cost if wrong: baseline attribution can conceal a regression; exact control evidence remains retained.

26. Final: Ruling: Payments, automatic origin transfer, publication and merge remain excluded — finish a reviewable local branch only — cost if wrong: distribution still requires separately authorized deployment and acceptance.

27. Final: Ruling: Publish only a fully committed, checkpointed, closed and synchronized initial library by directory rename; retry only a genuinely empty version-zero index, and preserve/ignore empty legacy library orphans rather than adopting unknown metadata — this makes the first-use crash state retryable without deleting unrecognized databases — cost if wrong: abandoned staging directories can retain small initialization files after process death, and a nonempty unknown version-zero schema remains a recovery error rather than being rewritten.

28. Final: Ruling: Retain this plan's evidence and both worktrees at handoff, and keep the integration on its local branch — the approved plan requires a reviewable result with preserved original/main-control evidence and excludes push, merge, publication and gitlink staging; deleting the ignored workspace would remove the raw control evidence — cost if wrong: preserved artifacts and caches occupy disk until a later explicit cleanup, and the change still needs a separately authorized integration/release.

29. Final: Ruling: Repair the stale partial mock by retaining actual module exports and overriding only the intended capture spy — this restores execution of the post-commit text-property ordering regression file, which matters to durable authoring; no production implementation or assertion changes — cost if wrong: the real module may expose another fixture dependency; it must be verified by the complete file and types, with the raw full-run suite error retained.

## Wynik końcowego przeglądu

Świeży, niezależny przegląd publicznej gałęzi i prywatnego serwera zakończył się pięcioma ustaleniami. Wszystkie weszły do jednej rundy poprawek autora, bez kolejnego przeglądu:

- Eksport po błędzie katalogu materializuje zewnętrzne i oczekujące obrazy; brak zasobu zatrzymuje zapis archiwum. Test odrzucał wcześniej niepełny dokument po zapisaniu kopii.
- Natywny CAS przesyła duże wartości w częściach, zachowując właściciela, klucz, oczekiwaną wersję i atomowy commit. Obrazy do64MiB pozostają obsługiwane, również z narzutem kodowania. Sprawdzono konflikt wersji, przerwany transfer, pełny dysk, utratę odpowiedzi, ponowienie, ponowne otwarcie i obcy uchwyt.
- Duży `getMany` zachowuje jeden snapshot SQLite. Metadane wersji i treść są strumieniowane;6000 wartości z duplikatem i brakującym kluczem pozostało spójnych mimo zapisu w trakcie odczytu. Małe odczyty zachowują dotychczasową szybką ścieżkę.
- Wspólny konwerter przekazuje zapisane zakresy fontów jako prawidłowy `unicodeRange`. Rzeczywisty rejestr HarfBuzz i deskryptor konstruktora FontFace zachowują zakresy; binaria, osie i podzbiory pozostają bez zmian.
- Inicjalizacja pustego indeksu może być ponowiona. Nowa biblioteka jest tworzona poza katalogiem odkrywania i publikowana dopiero po zatwierdzeniu, synchronizacji i zamknięciu SQLite. Niedokończone puste katalogi starej ścieżki pozostają zachowane; nieznany schemat wersji0 jest odrzucany bez usuwania danych.

Każda poprawka miała obserwowany RED→GREEN. Pierwsza kontrola po poprawkach:81/81 przypadków produktu w16 pełnych plikach,23/23 adaptera w5 plikach oraz15/15 natywnych kontraktów komend/granic/inicjalizacji. Aktualne typy produktu/native, lint i granice platform przechodzą; cały natywny zestaw biblioteki przechodzi60/60. Pełny przebieg i jego uzupełnienia opisano w końcowej sekcji.

Odroczony drobiazg: produktowy README i wygenerowana reguła architektury nadal zawierają starsze stwierdzenie o braku osadzonych fontów. Obecne zachowanie opisano powyżej; ten fragment dokumentacji wymaga osobnej korekty. Nie jest to deklaracja braku osadzania fontów w implementacji.

## Końcowy przebieg po poprawkach

Pełny przebieg produktu:6911 przechodzących,9 nieprzechodzących asercji,14 pominiętych oraz jeden plik bez zebranych testów z błędem mocka. Wcześniejsze podsumowanie pominęło ten błąd uruchomienia; oba surowe JSON-y zachowano i skorygowano opis.

Siedem asercji odtwarza znane wyniki main: reguła importów, pięć przypadków inspektora i budżet surowej aktualizacji. Wcześniej nieprzechodzący selektor klawiaturowy w tym biegu przeszedł. Dwa dodatkowe timeouty sprawdzono kompletnymi plikami z tymi samymi limitami: benchmark8/8 na main i porcie (100tys. węzłów31,0s i29,6s przy limicie120s), sesje paneli81/81 na obu wersjach (limit20s na przypadek). Nie zmieniano limitów ani asercji.

Brak eksportu w mocku `textCreationPropertiesCapture` odtworzono także na niezmienionym main. Mock zachowuje teraz rzeczywiste eksporty modułu, a komplet6/6 testów kolejności i odrzucenia operacji przechodzi. To korekta testu; kod produkcyjny pozostał bez zmian. Po niej ponownie przeszły typy produktu i lint pliku.

Po złożeniu pełnego przebiegu z tymi trzema kompletnymi plikami:6919 przechodzących przypadków,7 jawnych rozbieżności main i14 pominiętych. To wynik złożony; surowego pełnego biegu nie przedstawia się jako zielonego. Cała natywna biblioteka60/60, adapter23/23 i komplet81/81 przypadków zasobów/odzyskiwania przechodzą. Typy produktu/native, lint zmienionego produktu, pełny lint native i granice platform przechodzą.

## Artefakt końcowy i przekazanie

Paczka ARM64 `0.0.0` została ponownie zbudowana z commitu `518017b84842faa2b3db70fca4ab261ed10ddc3b`, z podpisem ad hoc i bez podpisu aktualizacji. Weryfikacja pakowania, podpisu, dołączonego Node24 i sumy DMG przeszła. Późniejszy commit dokumentacji nie zmienia źródeł produkcyjnych. Paczki nie instalowano ani nie uruchamiano.

Aktualny build web przechodzi; rzeczywiste wynikowe pakiety web/native mają komplet wymaganych ścieżek produktu i przechodzą skan zabronionych znaczników DEV/E2E. Ostrzeżenia kompilatora dotyczą m.in. pól używanych przez testy i dużych chunków; nie ukryto ich w zachowanych logach.

Praca pozostaje lokalnie na `codex/full-local-main`. Prywatny serwer: `f6133427b3bbb4d83081ccf5c944b87e53bb14f4`; publiczny gitlink pozostaje `fefb4bca650e350d542096a4bc7b6a63a4a3ca64`. Stary worktree i dowody porównań zachowano. Publikacja serwera/klienta, automatyczne podniesienie wskaźnika, podpisane instalatory i manifest oraz natywna akceptacja UI stanowią osobny etap dystrybucji.
