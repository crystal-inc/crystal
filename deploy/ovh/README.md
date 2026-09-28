# Crystal na jednym VPS OVH

Ten zestaw uruchamia jeden proces API, PostgreSQL, Redis, MinIO i statyczny frontend. API oraz usługi danych słuchają tylko na `127.0.0.1`. Dwa publiczne hosty HTTPS prowadzą przez Cloudflare Tunnel: `app.example.com` do portu 8080 i `api.example.com` do portu 3001. Zastąp obie nazwy własnymi domenami. Serwer nie uruchamia binariów Codex ani Claude Code; te modele działają na uwierzytelnionych komputerach użytkowników. Konfiguracja przykładowa uruchamia Crystal AI przez Google Vertex z poświadczeniami aplikacji i wybiera model Gemini dla serwerowego autora dokumentów.

## Przed zakupem / przekazaniem serwera

Potrzebne są: dostęp do repo i prywatnego submodułu, dwie domeny/subdomeny w Cloudflare, adresy e-mail osób dopuszczonych do rejestracji, działający SMTP do potwierdzenia kont, projekt Google Cloud z dostępem do Vertex AI oraz odrębny magazyn S3 na kopie zapasowe. Bez tych danych nie da się wykonać prawdziwego uruchomienia ani próbnego odtworzenia. Na dysku VPS trzeba zostawić zapas na bazę, obiekty, logi i tymczasowy backup; 75 GB to pojemność współdzielona przez cały system.

## Budowa artefaktów

Na maszynie z wymaganym toolchainem Rust/emsdk i Node.js 22+:

```sh
pnpm install --frozen-lockfile
pnpm --filter @repo/render-core ensure:wasm
pnpm server:build
VITE_API_URL=https://api.example.com VITE_LOCAL_DOCUMENT_CONNECTION=true VITE_HOSTED_WORKSPACE_CATALOG=true pnpm --filter web build
```

Skopiuj zgodny checkout (wraz z prywatnym submodułem), `apps/server/dist`, `apps/web/dist` oraz `packages/render-core/dist/render_core.{js,wasm}` na VPS do `/opt/crystal/current`. Wystawiony plik `.wasm` i skompilowane pliki serwera muszą pochodzić z tej samej rewizji co źródła. Na VPS wykonaj `corepack enable` i `pnpm install --frozen-lockfile --filter server...`. Nie używaj developerskiego `apps/server/docker-compose.yml`: zawiera testowe hasła i Mailpit. Nie używaj `pnpm server:build` na VPS bez toolchainu renderera — jego `prebuild` uruchamia kontrolę WASM.

Jeżeli użytkownicy mają korzystać z lokalnych Codex/Claude Code, zbuduj też aplikację macOS na ich komputerach z tymi samymi `VITE_API_URL`, `VITE_LOCAL_DOCUMENT_CONNECTION=true` i `VITE_HOSTED_WORKSPACE_CATALOG=true`: `pnpm --filter native build:macos`. Build pakuje przenośny plik Node do lokalnego helpera; jeśli aktywny `node` pochodzi z Homebrew i zależy od bibliotek Homebrew, wskaż samodzielny plik Node 22+ o tej samej architekturze przez `CRYSTAL_LOCAL_AI_NODE_BINARY=/ścieżka/do/node`. Wydanie natywne używa `tauri://localhost` i `crystal-auth://callback`, które są wpisane w przykładową konfigurację API. Webowy frontend nie uruchamia lokalnych CLI.

## Pierwsze uruchomienie na VPS

1. Utwórz systemowego użytkownika `crystal`, zainstaluj Docker Compose, Node.js 22+, Corepack/pnpm i `restic`. Utwórz `/var/lib/crystal` dla użytkownika `crystal`. Ogranicz SSH do kluczy; porty 5432/6379/9000/3001/8080 nie powinny być dostępne z Internetu.
2. Skopiuj `.env.example` do `deploy/ovh/.env` i wpisz pięć różnych losowych sekretów. Zastosuj `chmod 600`. Hasło PostgreSQL i Redis musi być takie samo w `api.env`; w URL hasła wymagają kodowania znaków specjalnych, dlatego losowy ciąg heksadecymalny jest najprostszy.
3. Skopiuj `api.env.example` do `/etc/crystal/api.env` (`root:root`, `0600`). Ustaw prawdziwe hosty, adresy e-mail, SMTP, projekt Vertex i politykę Crystal AI. Umieść poświadczenia konta usługi Google w `/etc/crystal/google-credentials.json` (`root:crystal`, `0640`), albo użyj innej metody ADC. `AUTH_REGISTRATION_ALLOWED_EMAILS` ogranicza tworzenie nowych kont do podanych adresów; lista może zawierać dowolną liczbę osób. Dodanie kolejnej osoby wymaga aktualizacji tej zmiennej i restartu API. Użyj pustej bazy przy pierwszym uruchomieniu. Kod produkcyjny odmówi startu, jeśli wymagana polityka lub konfiguracja providera jest nieobecna.
4. Z katalogu `deploy/ovh` wykonaj `node check-config.mjs` oraz `docker compose --env-file .env -f compose.yaml config --quiet`. Pierwsze polecenie odrzuca przykładowe wartości, porównuje sekrety po obu stronach i wymaga co najmniej jednego unikalnego adresu. Następnie uruchom `docker compose --env-file .env -f compose.yaml up -d postgres redis minio`, poczekaj na zdrowe usługi, `docker compose --env-file .env -f compose.yaml run --rm minio-init` i `docker compose --env-file .env -f compose.yaml up -d web`.
5. Skopiuj `crystal-api.service` do `/etc/systemd/system/`, uruchom `systemctl daemon-reload`, `systemctl enable --now crystal-api`. Przed tym sprawdź, że `sudo -u crystal /usr/bin/env pnpm --version` działa i że `/opt/crystal/current` jest czytelny przez tę osobę. `curl -f http://127.0.0.1:3001/health` powinien zwrócić sukces po zakończeniu startu i migracji. `/ready` jest trasą administracyjną i anonimowo zwraca 401.
6. W Cloudflare utwórz produkcyjny Tunnel i dwie trasy typu Published application: `app.example.com -> http://localhost:8080` oraz `api.example.com -> http://localhost:3001`. Zainstaluj `cloudflared` jako usługę systemową z tokenem tunelu; nie wpisuj tokenu do repo. [Instrukcja Cloudflare](https://developers.cloudflare.com/tunnel/get-started/). Dla sesji, uploadów i WebSocketów nie włączaj cache na API. Sprawdź też limity czasu/rozmiaru uploadu w używanym planie Cloudflare.
7. Załóż konta z dozwolonych adresów i potwierdź wiadomości. Na drugim urządzeniu zaloguj się na to samo konto: projekt utworzony na pierwszym powinien być widoczny. Dokument powinien otworzyć się z serwera. Różne konta mają osobne katalogi i nie dostają automatycznie dostępu do dokumentów innych osób.

## Backup i kontrola po wdrożeniu

Standardowy backup OVH przechowuje jedną kopię przez 24 godziny ([OVH](https://www.ovhcloud.com/pl/vps/options/)). Potrzebna jest dłuższa kopia poza VPS. Skopiuj `backup.env.example` do `/etc/crystal/backup.env` (`root:root`, `0600`), ustaw repozytorium S3 poza VPS i poświadczenia. Zapisz silne hasło repozytorium w `/etc/crystal/restic-password` (`root:root`, `0600`). Jako root wykonaj `set -a; source /etc/crystal/backup.env; set +a; restic init`. Skopiuj `crystal-backup.service` i `crystal-backup.timer` do systemd, `systemctl daemon-reload`, `systemctl enable --now crystal-backup.timer`. Wykonaj ręcznie `systemctl start crystal-backup.service` i `restic snapshots` w powłoce z wczytanym `backup.env`. Skrypt kopiuje logiczny dump PostgreSQL i obiekty MinIO; zapewnij wolne miejsce na kopię obiektów podczas wykonywania backupu. Odtworzenie przetestuj na osobnej instancji przed uznaniem danych za bezpieczne.

Próbne odtworzenie na **osobnym, pustym** VPS: skonfiguruj tę samą rewizję aplikacji i świeży stack Compose, uruchom `restic restore latest --target /var/backups/crystal/restore`, znajdź `postgres.dump` i katalog `objects` w odtworzonym `snapshot.*`, a następnie wgraj bazę przez `docker compose --env-file .env -f compose.yaml exec -T postgres pg_restore -U crystal -d crystal --clean --if-exists < postgres.dump`. Obiekty wgraj do utworzonego bucketa przez `mc mirror` z odtworzonego `objects`. Uruchom API dopiero po odtworzeniu obu magazynów i ponownie wykonaj test logowania oraz odczytu dokumentu. Nie odtwarzaj testowo do działającej produkcji.

Po starcie sprawdź: `/health` i logi lifecycle; rejestracja adresu spoza listy nie tworzy konta; logowanie do kont i reset hasła; utworzenie projektu oraz dokumentu; zapis, zamknięcie i ponowne otwarcie na drugim urządzeniu; odmowa dostępu do cudzego dokumentu; restart API i usług danych bez utraty stanu; upload większego dokumentu; działanie WebSocketów przez Tunnel; kopia i próbne przywrócenie. Przy pierwszym wdrożeniu API uruchamiaj w jednym procesie — obecny tus ma blokadę `singleInstance`. To ogranicza liczbę replik API, a nie liczbę użytkowników.

Katalog projektów jest synchronizowany na serwerze w obrębie tego samego konta. Podglądy kart nadal są lokalnym cache na urządzeniu. Istniejące projekty z wcześniejszego lokalnego katalogu nie są automatycznie importowane do nowego konta. Współdzielenie projektu między różnymi kontami wymaga osobnego przepływu grantów; ta konfiguracja daje każdej osobie własne projekty.
