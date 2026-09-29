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
grep -lF 'https://api.example.com' apps/web/dist/assets/*.js || echo 'BRAK produkcyjnego VITE_API_URL w bundlu'
```

Ostatnie polecenie musi wypisać plik bundla. Komunikat `BRAK…` oznacza, że build nie dostał `VITE_API_URL` i frontend łączyłby się z `http://localhost:3001` — zbuduj ponownie.

Skopiuj zgodny checkout (wraz z prywatnym submodułem), `apps/server/dist`, `apps/web/dist` oraz `packages/render-core/dist/render_core.{js,wasm}` na VPS do `/opt/crystal/releases/<rewizja>` i wskaż go dowiązaniem `ln -sfn /opt/crystal/releases/<rewizja> /opt/crystal/current` (zob. „Aktualizacja i wycofanie”). Wystawiony plik `.wasm` i skompilowane pliki serwera muszą pochodzić z tej samej rewizji co źródła. Na VPS wykonaj `corepack enable` i `pnpm install --frozen-lockfile --filter server...`. Nie używaj developerskiego `apps/server/docker-compose.yml`: zawiera testowe hasła i Mailpit. Nie używaj `pnpm server:build` na VPS bez toolchainu renderera — jego `prebuild` uruchamia kontrolę WASM.

Jeżeli użytkownicy mają korzystać z lokalnych Codex/Claude Code, zbuduj też aplikację macOS na ich komputerach z tymi samymi `VITE_API_URL`, `VITE_LOCAL_DOCUMENT_CONNECTION=true` i `VITE_HOSTED_WORKSPACE_CATALOG=true`: `pnpm --filter native build:macos`. Build pakuje przenośny plik Node do lokalnego helpera; jeśli aktywny `node` pochodzi z Homebrew i zależy od bibliotek Homebrew, wskaż samodzielny plik Node 22+ o tej samej architekturze przez `CRYSTAL_LOCAL_AI_NODE_BINARY=/ścieżka/do/node`. Wydanie natywne używa `tauri://localhost` i `crystal-auth://callback`, które są wpisane w przykładową konfigurację API. Webowy frontend nie uruchamia lokalnych CLI.

## Pierwsze uruchomienie na VPS

1. Utwórz systemowego użytkownika `crystal` z katalogiem domowym poza `/home` (usługa działa z `ProtectHome=true`): `useradd --system --home-dir /var/lib/crystal --create-home --shell /usr/sbin/nologin crystal` i `chmod 700 /var/lib/crystal`. Zainstaluj Docker Compose, Node.js 22+ (`node` w `/usr/bin` lub `/usr/local/bin`), Corepack/pnpm i `restic`. Ogranicz SSH do kluczy; porty 5432/6379/9000/3001/8080 nie powinny być dostępne z Internetu.
2. Skopiuj `.env.example` do `deploy/ovh/.env`, ustaw `CRYSTAL_API_HOST` na host z `VITE_API_URL` (np. `api.example.com`, bez schematu — trafia do Content-Security-Policy frontendu) i wpisz pięć różnych losowych sekretów. Zastosuj `chmod 600`. Hasło PostgreSQL i Redis musi być takie samo w `api.env`; w URL hasła wymagają kodowania znaków specjalnych, dlatego losowy ciąg heksadecymalny jest najprostszy.
3. Skopiuj `api.env.example` do `/etc/crystal/api.env` (`root:root`, `0600`). Ustaw prawdziwe hosty, adresy e-mail, SMTP, projekt Vertex i politykę Crystal AI. `TRUSTED_PROXY_ADDRESSES=127.0.0.1` (lub `127.0.0.1,::1`, jeśli `cloudflared` łączy się przez IPv6) pozwala API odczytać adres klienta z nagłówków Tunnelu; wymaga commitu serwera `5662cac3` z gałęzi `fix/loopback-trust-behind-tunnel` (jeszcze nie ma go w `main` serwera) i nie może być łączone z `AUTH_OIDC_INSECURE_LOOPBACK_COOKIES` — serwer odmówi startu z tą kombinacją. Umieść poświadczenia konta usługi Google w `/etc/crystal/google-credentials.json` (`root:crystal`, `0640`), albo użyj innej metody ADC. `AUTH_REGISTRATION_ALLOWED_EMAILS` ogranicza tworzenie nowych kont do podanych adresów; lista może zawierać dowolną liczbę osób. Dodanie kolejnej osoby wymaga aktualizacji tej zmiennej i restartu API. Użyj pustej bazy przy pierwszym uruchomieniu. Kod produkcyjny odmówi startu, jeśli wymagana polityka lub konfiguracja providera jest nieobecna.
4. Z katalogu `deploy/ovh` wykonaj jako root i bez argumentów `node check-config.mjs` (czyta `./.env` i `/etc/crystal/api.env`, który ma `0600`) oraz `docker compose --env-file .env -f compose.yaml config --quiet`. Pierwsze polecenie odrzuca przykładowe wartości, porównuje sekrety po obu stronach i wymaga co najmniej jednego unikalnego adresu. Następnie uruchom `docker compose --env-file .env -f compose.yaml up -d postgres redis minio`, poczekaj na zdrowe usługi, `docker compose --env-file .env -f compose.yaml run --rm minio-init` i `docker compose --env-file .env -f compose.yaml up -d web`.
5. Zainstaluj Chromium do przechwytywania stron i sprawdź jego sandbox (zob. „Przechwytywanie stron (Chromium)”). Skopiuj `crystal-api.service` do `/etc/systemd/system/`, uruchom `systemctl daemon-reload`, `systemctl enable --now crystal-api`. Usługa uruchamia bezpośrednio `node --import tsx dist/main/api.js` w `apps/server` (to samo, co `pnpm server:start`), więc nie potrzebuje pnpm ani cache Corepacka. Przed startem sprawdź, że `cd /opt/crystal/current/apps/server && sudo -u crystal /usr/bin/env node --import tsx -e ''` działa i że `/opt/crystal/current` jest czytelny przez tę osobę. `curl -f http://127.0.0.1:3001/health` powinien zwrócić sukces po zakończeniu startu i migracji. `/ready` jest trasą administracyjną i anonimowo zwraca 401.
6. Aplikacja i API muszą być subdomenami tej samej domeny rejestrowalnej (np. `app.example.com` i `api.example.com`): ciasteczka sesji są `SameSite=Lax` i przypisane do hosta API, więc przy różnych domenach przeglądarka ich nie wyśle. W Cloudflare utwórz produkcyjny Tunnel i dwie trasy typu Published application: `app.example.com -> http://localhost:8080` oraz `api.example.com -> http://localhost:3001`. Zainstaluj `cloudflared` jako usługę systemową z tokenem tunelu; nie wpisuj tokenu do repo. [Instrukcja Cloudflare](https://developers.cloudflare.com/tunnel/get-started/). Dla sesji, uploadów i WebSocketów nie włączaj cache na API. Sprawdź też limity czasu/rozmiaru uploadu w używanym planie Cloudflare.
7. Załóż konta z dozwolonych adresów i potwierdź wiadomości. Na drugim urządzeniu zaloguj się na to samo konto: projekt utworzony na pierwszym powinien być widoczny. Dokument powinien otworzyć się z serwera. Różne konta mają osobne katalogi i nie dostają automatycznie dostępu do dokumentów innych osób.

## Przechwytywanie stron (Chromium)

Import strony WWW (`/rpc/capture/renderWebLayers`) renderuje adres podany przez użytkownika w headless Chromium uruchamianym przez API. Chromium działa **zawsze z włączonym sandboxem**; serwer nigdy nie przełącza się na `--no-sandbox`. Opisane tu zachowanie wymaga commitu serwera `42eebc6d` z gałęzi `fix/capture-ssrf-sandbox` (jeszcze nie ma go w `main` serwera) — starszy serwer uruchamia Chromium bez sandboxu i bez proxy. Jeśli sandbox nie wystartuje, każde przechwycenie kończy się błędem `CAPTURE_FAILED` (502), a w logu API pojawia się `No usable sandbox!` — reszta API działa normalnie. Przeglądarka dostaje tylko minimalne zmienne środowiskowe (bez `DATABASE_URL`, kluczy i sekretów z `api.env`) i łączy się z siecią wyłącznie przez wewnętrzne proxy API, które odrzuca adresy prywatne, loopback i metadane chmury. Jednocześnie działają najwyżej 2 przechwycenia na proces i 1 na konto; kolejne dostają `CAPTURE_BUSY` (429). Każde przechwycenie to osobny proces Chromium (rzędu kilkuset MB RAM) ograniczony do 30 s.

Wymagania hosta:

1. Nieuprzywilejowane przestrzenie nazw użytkownika. Na Debianie 11+ i Ubuntu są domyślnie włączone; sprawdź, że `sysctl user.max_user_namespaces` zwraca liczbę większą od zera, a na Debianie także `sysctl kernel.unprivileged_userns_clone` zwraca `1` (jeśli klucz istnieje). Jednostka `crystal-api.service` dopuszcza dokładnie przestrzenie `user`, `pid` i `net` (`RestrictNamespaces=user pid net`), których potrzebuje sandbox Chromium; bez którejkolwiek z nich Chromium nie wystartuje.
2. Ubuntu 23.10+ (w tym 24.04) domyślnie blokuje je przez AppArmor (`sysctl kernel.apparmor_restrict_unprivileged_userns` = `1`). Nie wyłączaj tego globalnie — dodaj profil tylko dla przeglądarki Playwright. Jako root utwórz `/etc/apparmor.d/crystal-chromium`:

   ```
   abi <abi/4.0>,
   include <tunables/global>

   profile crystal-chromium /var/lib/crystal/.cache/ms-playwright/chromium_headless_shell-*/chrome-linux/headless_shell flags=(unconfined) {
     userns,
     include if exists <local/crystal-chromium>
   }
   ```

   i wczytaj go: `apparmor_parser -r /etc/apparmor.d/crystal-chromium`. Ścieżka musi odpowiadać miejscu instalacji z punktu 3.
3. Przeglądarka Playwright w wersji zgodnej z zależnością `playwright` serwera. Po `pnpm install` przejdź do `apps/server` tego wydania (`/opt/crystal/current/apps/server` przy pierwszym uruchomieniu; przy aktualizacji — w nowym katalogu z `/opt/crystal/releases`, zanim przełączysz dowiązanie) i jako root zainstaluj biblioteki systemowe: `node_modules/.bin/playwright install-deps chromium`, a następnie samą przeglądarkę jako użytkownik usługi (trafi do `/var/lib/crystal/.cache/ms-playwright`, bo usługa ma `HOME=/var/lib/crystal`): `sudo -u crystal env HOME=/var/lib/crystal node_modules/.bin/playwright install --only-shell chromium`. Powtórz to po każdej aktualizacji wydania.

Sprawdzenie sandboxu z tymi samymi ograniczeniami co usługa (powinno wypisać `sandbox OK`):

```sh
cd /opt/crystal/current/apps/server
sudo systemd-run --quiet --wait --pipe --collect -p User=crystal -p Group=crystal \
  -p WorkingDirectory=/opt/crystal/current/apps/server -p Environment=HOME=/var/lib/crystal \
  -p NoNewPrivileges=true -p CapabilityBoundingSet= -p ProtectHome=true -p PrivateTmp=true \
  -p "RestrictNamespaces=user pid net" \
  /usr/bin/env node -e "import('playwright').then(({chromium}) => chromium.launch({chromiumSandbox: true})).then(b => { console.log('sandbox OK'); return b.close() })"
```

Błąd `No usable sandbox!` oznacza brak przestrzeni nazw użytkownika (punkt 1) albo blokadę AppArmor (punkt 2).

## Aktualizacja i wycofanie

Migracje bazy działają tylko do przodu i wykonują się przy starcie API. Każde wydanie trzymaj w osobnym katalogu `/opt/crystal/releases/<rewizja>`, a `/opt/crystal/current` niech będzie dowiązaniem do aktywnego. Nie usuwaj poprzedniego wydania, dopóki nowe nie przejdzie kontroli.

1. Zbuduj nowe wydanie jak w „Budowa artefaktów” (z kontrolą `VITE_API_URL`) i skopiuj je do nowego katalogu w `/opt/crystal/releases`. Skopiuj do niego `deploy/ovh/.env` z aktywnego wydania i wykonaj `pnpm install --frozen-lockfile --filter server...`, a potem ponownie instalację Chromium z „Przechwytywanie stron (Chromium)” — nowa wersja Playwright może wymagać innej rewizji przeglądarki.
2. Tuż przed przełączeniem wykonaj kopię: `systemctl start crystal-backup.service` i sprawdź nowy wpis w `restic snapshots`. Zawiera dump PostgreSQL i kopię obiektów MinIO; zanotuj jego identyfikator.
3. Przełącz: `ln -sfn /opt/crystal/releases/<nowa> /opt/crystal/current`, `systemctl restart crystal-api`, a z `/opt/crystal/current/deploy/ovh` wykonaj `docker compose --env-file .env -f compose.yaml up -d --force-recreate web`. Kontener Caddy wiąże `apps/web/dist` w chwili utworzenia, więc bez `--force-recreate` dalej serwuje stary frontend. Sprawdź `/health` i logowanie.
4. Wycofanie kodu bez zmiany schematu: wskaż dowiązaniem poprzednie wydanie i powtórz restart API oraz odtworzenie kontenera `web`.
5. Jeżeli nowe wydanie wykonało migrację, stary kod może nie działać z nowym schematem. Wtedy zatrzymaj API (`systemctl stop crystal-api`), przywróć dump z kroku 2 procedurą z „Próbne odtworzenie” (`pg_restore --clean --if-exists` do tej bazy; obiekty MinIO przez `mc mirror`, jeśli nowe wydanie je zmieniało), przełącz dowiązanie na poprzednie wydanie i dopiero wtedy uruchom API. Dane zapisane po kopii zostaną utracone.

## Backup i kontrola po wdrożeniu

Standardowy backup OVH przechowuje jedną kopię przez 24 godziny ([OVH](https://www.ovhcloud.com/pl/vps/options/)). Potrzebna jest dłuższa kopia poza VPS. Skopiuj `backup.env.example` do `/etc/crystal/backup.env` (`root:root`, `0600`), ustaw repozytorium S3 poza VPS i poświadczenia. Zapisz silne hasło repozytorium w `/etc/crystal/restic-password` (`root:root`, `0600`). Jako root wykonaj `set -a; source /etc/crystal/backup.env; set +a; restic init`. Skopiuj `crystal-backup.service` i `crystal-backup.timer` do systemd, `systemctl daemon-reload`, `systemctl enable --now crystal-backup.timer`. Wykonaj ręcznie `systemctl start crystal-backup.service` i `restic snapshots` w powłoce z wczytanym `backup.env`. Skrypt kopiuje logiczny dump PostgreSQL i obiekty MinIO; zapewnij wolne miejsce na kopię obiektów podczas wykonywania backupu. Odtworzenie przetestuj na osobnej instancji przed uznaniem danych za bezpieczne.

Próbne odtworzenie na **osobnym, pustym** VPS: skonfiguruj tę samą rewizję aplikacji i świeży stack Compose, uruchom `restic restore latest --target /var/backups/crystal/restore`, znajdź `postgres.dump` i katalog `objects` w odtworzonym `snapshot.*`, a następnie wgraj bazę przez `docker compose --env-file .env -f compose.yaml exec -T postgres pg_restore -U crystal -d crystal --clean --if-exists < postgres.dump`. Obiekty wgraj do utworzonego bucketa przez `mc mirror` z odtworzonego `objects`. Uruchom API dopiero po odtworzeniu obu magazynów i ponownie wykonaj test logowania oraz odczytu dokumentu. Nie odtwarzaj testowo do działającej produkcji.

Po starcie sprawdź: `/health` i logi lifecycle; rejestracja adresu spoza listy nie tworzy konta; logowanie do kont i reset hasła; utworzenie projektu oraz dokumentu; zapis, zamknięcie i ponowne otwarcie na drugim urządzeniu; odmowa dostępu do cudzego dokumentu; restart API i usług danych bez utraty stanu; upload większego dokumentu; działanie WebSocketów przez Tunnel; kopia i próbne przywrócenie. Przy pierwszym wdrożeniu API uruchamiaj w jednym procesie — obecny tus ma blokadę `singleInstance`. To ogranicza liczbę replik API, a nie liczbę użytkowników.

Znane ograniczenie: serwerowy agent AI trzyma katalogi robocze w katalogu tymczasowym systemu (`os.tmpdir()`), a usługa działa z `PrivateTmp=true`, więc restart API je usuwa. Serwer nie ma osobnej zmiennej dla tego katalogu.

Frontend wysyła `Content-Security-Policy` tylko z `frame-ancestors 'none'`; pełna polityka działa jako `Content-Security-Policy-Report-Only` i zgłasza naruszenia w konsoli przeglądarki. Interfejsy wtyczek to ramki `srcdoc`, które dziedziczą politykę strony i wykonują skrypty inline, a obrazy i instalacja wtyczek mogą pobierać dowolne adresy — egzekwowanie pełnej polityki zablokowałoby je.

Katalog projektów jest synchronizowany na serwerze w obrębie tego samego konta. Podglądy kart nadal są lokalnym cache na urządzeniu. Istniejące projekty z wcześniejszego lokalnego katalogu nie są automatycznie importowane do nowego konta. Współdzielenie projektu między różnymi kontami wymaga osobnego przepływu grantów; ta konfiguracja daje każdej osobie własne projekty.
