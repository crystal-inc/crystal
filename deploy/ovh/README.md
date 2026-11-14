# Crystal na jednym VPS OVH

Ten zestaw uruchamia wyłącznie serwer API: jeden proces API, PostgreSQL, Redis i Garage (magazyn obiektów zgodny z S3). Aplikacja webowa nie jest nigdzie hostowana i nie może być publiczna — jedynym klientem jest natywna aplikacja macOS (Tauri, origin `tauri://localhost`, sesja jako token bearer, powrót logowania przez `crystal-auth://callback`). API oraz usługi danych słuchają tylko na `127.0.0.1`. Jedyny publiczny host HTTPS prowadzi przez Cloudflare Tunnel: `api.example.com` do portu 3001. Zastąp tę nazwę własną domeną. Serwer nie uruchamia binariów Codex ani Claude Code; te modele działają na uwierzytelnionych komputerach użytkowników. Konfiguracja przykładowa uruchamia Crystal AI przez Google Vertex z poświadczeniami aplikacji i wybiera model Gemini dla serwerowego autora dokumentów.

## Przed zakupem / przekazaniem serwera

Potrzebne są: dostęp do repo i prywatnego submodułu, jedna domena/subdomena w Cloudflare (host API), adresy e-mail osób dopuszczonych do rejestracji, działający SMTP do potwierdzenia kont, projekt Google Cloud z dostępem do Vertex AI oraz miejsce na lokalne repozytorium kopii zapasowych (bez dodatkowej płatnej usługi). Bez tych danych nie da się wykonać prawdziwego uruchomienia ani próbnego odtworzenia. Na dysku VPS trzeba zostawić zapas na bazę, obiekty, logi i tymczasowy backup; 75 GB to pojemność współdzielona przez cały system.

## Budowa artefaktów

Zwykle robi to workflow z sekcji „Wdrażanie z GitHub Actions”. Ręcznie — na maszynie z wymaganym toolchainem (Rust z `packages/render-core/rust-toolchain.toml` z komponentem `rust-src`, emsdk 6.0.0) i Node.js 22+, w checkoucie z zainicjalizowanym prywatnym submodułem:

```sh
pnpm install --frozen-lockfile --ignore-scripts
node --test deploy/ovh/__tests__/*.test.mjs
node deploy/ovh/build-release.mjs
```

Production wymaga czystych, commitowanych źródeł obu repozytoriów, także bez nieśledzonych plików wejściowych, oraz dokładnego prywatnego gitlinka. Najpierw commit prywatnego backendu i zatwierdzony publiczny wskaźnik, potem build dopasowanej pary. Nie pakuj bieżącego WIP ani nie omijaj driftu. `build-release.mjs` usuwa poprzedni `apps/server/dist` i render JS/WASM, buduje je kontrolowanymi komendami pnpm, ponownie sprawdza źródła i zapisuje `packages/render-core/dist/release-provenance.json`: schema1, contract2, oba SHA i SHA256 wszystkich plików dist oraz migration CLI. Błąd builda pozostawia wydanie bez ważnego provenance. Packer sprawdza parę, pełny inwentarz, kopie SQL/assets/prompts względem źródeł i commitowany CLI; instalator powtarza sprawdzanie `RELEASE_PROVENANCE.json` przed podmianą katalogu. Samo `pnpm server:build`, stary dist lub deklaracja HEAD nie tworzą poprawnego wydania. To kontrakt zaufanego procesu budowy i integralności plików, nie podpis kryptograficzny ani dowód z niezaufanej maszyny.

Następnie `bash deploy/ovh/package-release.sh out` pakuje wydanie do `out/<sha>.tar.gz`: śledzone pliki rewizji `HEAD` (bez `node_modules`, `.git`, `target/`), źródła serwera z prywatnego submodułu jako zwykły katalog `apps/server` zamiast dowiązania, `apps/server/dist`, `packages/render-core/dist/render_core.{js,wasm}` i plik `RELEASE`. Archiwum zawiera też `RELEASE_PROVENANCE.json` i źródłowy `apps/server/scripts/migrate-resource-catalog.ts` z zależnościami (tsx i źródła workspace; instalacja celowo nie używa `--prod`). Serwer ładuje w czasie działania dokładnie te dwa pliki renderera (pomiar tekstu w układzie projektu), dlatego WASM buduje się także bez frontendu. Skrypt odmawia, jeśli submoduł nie jest na zapisanej rewizji — `.wasm` i skompilowany serwer muszą pochodzić z tej samej rewizji co źródła. Instalację na VPS wykonuje `crystal-deploy` (zob. „Wdrażanie z GitHub Actions”). Nie używaj developerskiego `apps/server/docker-compose.yml`: zawiera testowe hasła i Mailpit. Nie używaj `pnpm server:build` na VPS bez toolchainu renderera — jego `prebuild` uruchamia kontrolę WASM.

Klientem jest aplikacja macOS, budowana osobno (nie przez ten workflow) z adresem publicznego API: `pnpm native:build:hosted` (wartości z `apps/native/hosted.env`; przy innej domenie zmień w nim `VITE_API_URL`). Bez `VITE_API_URL` wydanie łączy się z lokalnym stosem deweloperskim zamiast z serwerem. Build pakuje przenośny plik Node do lokalnego helpera; jeśli aktywny `node` pochodzi z Homebrew i zależy od bibliotek Homebrew, wskaż samodzielny plik Node 22+ o tej samej architekturze przez `CRYSTAL_LOCAL_AI_NODE_BINARY=/ścieżka/do/node`. Wydanie natywne używa `tauri://localhost` i `crystal-auth://callback`, które są wpisane w przykładową konfigurację API (`AUTH_NATIVE_ORIGINS`, `AUTH_NATIVE_REDIRECT_URI`). Sesja natywna to token bearer (token odświeżania trzyma pęk kluczy macOS), a nie ciasteczko, więc nie obowiązują ograniczenia ciasteczek między domenami.

## Pierwsze uruchomienie na VPS

Pliki konfiguracyjne i usługi systemowe przygotowuje się ręcznie tylko raz. Sam kod — także przy pierwszym uruchomieniu — wgrywa `crystal-deploy` (workflow albo ręcznie), gdy istnieją już pliki z punktów 2–3, jednostki systemd z punktu 5 i `cloudflared`; przy pierwszym wdrożeniu skrypt sam uruchamia też PostgreSQL, Redis i Garage oraz przygotowuje magazyn obiektów (`garage-init.sh`, zob. „Magazyn obiektów (Garage)”).

1. Utwórz systemowego użytkownika `crystal` z katalogiem domowym poza `/home` (usługa działa z `ProtectHome=true`): `useradd --system --home-dir /var/lib/crystal --create-home --shell /usr/sbin/nologin crystal` i `chmod 700 /var/lib/crystal`. Zainstaluj Docker Compose (2.23.1+, wymagane przez `configs.content` w `compose.yaml`), Node.js 22+ (`node` w `/usr/bin` lub `/usr/local/bin`), Corepack/pnpm, `curl` i `restic`. Ogranicz SSH do kluczy; porty 5432/6379/9000/3001 nie powinny być dostępne z Internetu.
2. Skopiuj `compose.env.example` do `/etc/crystal/compose.env` (`root:root`, `0600`), wpisz sześć niezależnie wygenerowanych wartości: `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `GARAGE_RPC_SECRET`, `GARAGE_ADMIN_TOKEN` i `S3_APP_SECRET_ACCESS_KEY` — każda `openssl rand -hex 32` — oraz identyfikator klucza `S3_APP_ACCESS_KEY_ID` w formacie Garage: `echo "GK$(openssl rand -hex 12)"` (`GK` i 24 cyfry szesnastkowe). To jedyne miejsce tego pliku: każde polecenie `docker compose` dostaje go przez `--env-file`, więc leży obok `api.env` poza katalogami wydań, nie jest kopiowany przy aktualizacji i nie trafia do czytelnego drzewa kodu. Hasło PostgreSQL i Redis musi być takie samo w `api.env`, a `S3_APP_ACCESS_KEY_ID` / `S3_APP_SECRET_ACCESS_KEY` wpisz tam jako `DESIGN_ARTIFACT_ACCESS_KEY_ID` / `DESIGN_ARTIFACT_SECRET_ACCESS_KEY`; w URL hasła wymagają kodowania znaków specjalnych, dlatego losowy ciąg heksadecymalny jest najprostszy.
3. Skopiuj `api.env.example` do `/etc/crystal/api.env` (`root:root`, `0600`). Ustaw `API_PUBLIC_ORIGIN` na publiczny origin API (np. `https://api.crystal.design`), bez ścieżki i końcowego ukośnika. Z tego adresu powstają linki potwierdzenia e-maila, resetu hasła, operacji konta i pobierania assetów oraz dozwolony origin przeglądarkowy. Tryb hostowany wymaga publicznego HTTPS. Aplikacja natywna przechodzi osobno przez `AUTH_NATIVE_ORIGINS`. Strony auth są serwowane przez API i wysyłają formularze z tego samego originu; samo otwarcie linku nie zużywa tokenu. Token jest w adresie linku — nie włączaj logowania query stringów na proxy przed API. Ustaw też adresy e-mail, SMTP, projekt Vertex i politykę Crystal AI. `TRUSTED_PROXY_ADDRESSES=127.0.0.1` (lub `127.0.0.1,::1`, jeśli `cloudflared` łączy się przez IPv6) pozwala API odczytać adres klienta z nagłówków Tunnelu; wymaga serwera obsługującego tę zmienną i nie może być łączone z `AUTH_OIDC_INSECURE_LOOPBACK_COOKIES` — serwer odmówi startu z tą kombinacją. Umieść poświadczenia konta usługi Google w `/etc/crystal/google-credentials.json` (`root:crystal`, `0640`), albo użyj innej metody ADC. `AUTH_REGISTRATION_ALLOWED_EMAILS` ogranicza tworzenie nowych kont do podanych adresów; lista może zawierać dowolną liczbę osób, a wpis `@domena` (np. `@crystal.design`) dopuszcza każdy adres w dokładnie tej domenie, bez subdomen. Nowe konta dostają plan `free`; `pro` nadaje się osobno. Dodanie kolejnej osoby wymaga aktualizacji tej zmiennej i restartu API. Użyj pustej bazy przy pierwszym uruchomieniu. Kod produkcyjny odmówi startu, jeśli wymagana polityka lub konfiguracja providera jest nieobecna.
   Po aktualizacji do jednolitego agenta usuń z `api.env` ustawienia `DESIGN_AGENT_START_POLICY_JSON`, `DESIGN_AGENT_CANDIDATE_*`, stare klucze Anthropic/OpenAI oraz pozostałe wycofane ustawienia wskazane przez `check-config.mjs`. Agent wykonuje tury w procesie API (`AGENT_WORKER_ENABLED=true`). Zmiany dokumentu i cofnięcie tury są trwałe po ponownym otwarciu aplikacji.
4. `crystal-deploy` sprawdza konfigurację przed każdym przełączeniem: `node deploy/ovh/check-config.mjs` (bez argumentów czyta `/etc/crystal/compose.env` i `/etc/crystal/api.env`) odrzuca przykładowe wartości, sprawdza format sekretów Garage, porównuje sekrety po obu stronach i wymaga co najmniej jednego unikalnego adresu, a `docker compose --env-file /etc/crystal/compose.env -f compose.yaml config --quiet` sprawdza plik Compose. Oba polecenia możesz wykonać wcześniej jako root z katalogu `deploy/ovh` dowolnego checkoutu. Bez skryptu: `docker compose --env-file /etc/crystal/compose.env -f compose.yaml up -d --wait postgres redis garage`, a następnie `bash garage-init.sh`.
5. Przygotuj host do sandboxu Chromium (zob. „Przechwytywanie stron (Chromium)”, punkty 1–2; punkt 3 wykonuje `crystal-deploy`). Skopiuj `crystal-api.service` do `/etc/systemd/system/`, uruchom `systemctl daemon-reload` i `systemctl enable crystal-api` — pierwsze wdrożenie ją uruchomi. Usługa uruchamia bezpośrednio `node --import tsx dist/main/api.js` w `apps/server` (to samo, co `pnpm server:start`), więc nie potrzebuje pnpm ani cache Corepacka. `crystal-deploy` sprawdza przed przełączeniem, że `node --import tsx -e ''` działa jako `crystal` w `apps/server` wydania, i sprawdza `/health/deployment`: rzeczywiste writeReady=true oraz dokładną zgodność Teams mode z `api.env` po zakończeniu startu i migracji. `/ready` jest trasą administracyjną i anonimowo zwraca 401.
6. W Cloudflare utwórz produkcyjny Tunnel i jedną trasę typu Published application: `api.example.com -> http://localhost:3001`. Nie publikuj innych hostów — aplikacja webowa nie jest hostowana. Zainstaluj `cloudflared` jako usługę systemową z tokenem tunelu; nie wpisuj tokenu do repo. [Instrukcja Cloudflare](https://developers.cloudflare.com/tunnel/get-started/). Dla sesji, uploadów i WebSocketów nie włączaj cache na API. Sprawdź też limity czasu/rozmiaru uploadu w używanym planie Cloudflare.
7. W aplikacji macOS załóż konta z dozwolonych adresów i potwierdź wiadomości. Na drugim urządzeniu zaloguj się na to samo konto: projekt utworzony na pierwszym powinien być widoczny. Dokument powinien otworzyć się z serwera. Różne konta mają osobne katalogi i nie dostają automatycznie dostępu do dokumentów innych osób.

## Magazyn obiektów (Garage)

Obiekty (artefakty agenta, migawki dokumentów, uploady tus) trzyma [Garage](https://garagehq.deuxfleurs.fr) — magazyn zgodny z S3, tu jako jeden węzeł (`replication_factor = 1`) z obrazu `dxflrs/garage` przypiętego do wersji i skrótu (`compose.yaml`). MinIO przestał publikować obrazy Dockera, dlatego go zastąpił. Konfiguracja Garage jest wpisana w `compose.yaml` (sekcja `configs`), bez sekretów; `GARAGE_RPC_SECRET` i `GARAGE_ADMIN_TOKEN` trafiają do kontenera ze `/etc/crystal/compose.env`. Metadane i dane leżą w wolumenach `garage-meta` i `garage-data`. API S3 słucha na `127.0.0.1:9000` (`DESIGN_ARTIFACT_S3_ENDPOINT`), a jego region `us-east-1` musi być równy `DESIGN_ARTIFACT_REGION` — inny region Garage odrzuca (`AuthorizationHeaderMalformed`). Porty RPC (3901) i administracyjny (3903) nie są publikowane.

`garage-init.sh` (uruchamiany przez pierwsze `crystal-deploy`; można go powtarzać w dowolnym momencie) przydziela węzłowi rolę i stosuje układ klastra, importuje klucz aplikacji `S3_APP_ACCESS_KEY_ID` / `S3_APP_SECRET_ACCESS_KEY`, tworzy bucket `crystal-data` i nadaje kluczowi prawa odczytu, zapisu i właściciela. Klucz nie może tworzyć innych bucketów. Każdy krok najpierw sprawdza stan, więc ponowne uruchomienie niczego nie zmienia. Skrypt kończy się błędem, jeśli klucz o tym identyfikatorze już istnieje z innym sekretem: Garage nie pozwala zaimportować tego samego identyfikatora drugi raz, nawet po usunięciu klucza. Zmiana klucza to więc nowa para (nowy `GK…` i sekret) w `compose.env` i `api.env`, `bash garage-init.sh`, restart API, a na końcu usunięcie starego klucza: `docker compose --env-file /etc/crystal/compose.env -f compose.yaml exec garage /garage key delete --yes <stary GK…>`.

Stan magazynu: `… exec garage /garage status`, `… exec garage /garage bucket info crystal-data` (liczniki obiektów aktualizują się z opóźnieniem).

Serwer, na którym wcześniej próbowano uruchomić MinIO: usuń z `/etc/crystal/compose.env` zmienne `MINIO_*` (`check-config.mjs` odrzuca je z podpowiedzią), dopisz cztery wartości Garage jak w punkcie 2 „Pierwszego uruchomienia” i zaktualizuj `DESIGN_ARTIFACT_ACCESS_KEY_ID` / `DESIGN_ARTIFACT_SECRET_ACCESS_KEY` w `api.env`. Jeśli pozostał kontener lub wolumen MinIO: `docker rm -f crystal-hosted-minio-1`, `docker volume rm crystal-hosted_minio-data`.

## Przechwytywanie stron (Chromium)

Import strony WWW (`/rpc/capture/renderWebLayers`) renderuje adres podany przez użytkownika w headless Chromium uruchamianym przez API. Chromium działa **zawsze z włączonym sandboxem**; serwer nigdy nie przełącza się na `--no-sandbox`. Starsze wersje serwera uruchamiały Chromium bez sandboxu i bez proxy — nie wdrażaj ich. Jeśli sandbox nie wystartuje, każde przechwycenie kończy się błędem `CAPTURE_FAILED` (502), a w logu API pojawia się `No usable sandbox!` — reszta API działa normalnie. Przeglądarka dostaje tylko minimalne zmienne środowiskowe (bez `DATABASE_URL`, kluczy i sekretów z `api.env`) i łączy się z siecią wyłącznie przez wewnętrzne proxy API, które odrzuca adresy prywatne, loopback i metadane chmury. Jednocześnie działają najwyżej 2 przechwycenia na proces i 1 na konto; kolejne dostają `CAPTURE_BUSY` (429). Każde przechwycenie to osobny proces Chromium (rzędu kilkuset MB RAM) ograniczony do 30 s.

Wymagania hosta:

1. Nieuprzywilejowane przestrzenie nazw użytkownika. Na Debianie 11+ i Ubuntu są domyślnie włączone; sprawdź, że `sysctl user.max_user_namespaces` zwraca liczbę większą od zera, a na Debianie także `sysctl kernel.unprivileged_userns_clone` zwraca `1` (jeśli klucz istnieje). Jednostka `crystal-api.service` dopuszcza dokładnie przestrzenie `user`, `pid` i `net` (`RestrictNamespaces=user pid net`), których potrzebuje sandbox Chromium; bez którejkolwiek z nich Chromium nie wystartuje.
2. Ubuntu 23.10+ (w tym 24.04) domyślnie blokuje je przez AppArmor (`sysctl kernel.apparmor_restrict_unprivileged_userns` = `1`). Nie wyłączaj tego globalnie — dodaj profil tylko dla przeglądarki Playwright. Jako root utwórz `/etc/apparmor.d/crystal-chromium`:

   ```
   abi <abi/4.0>,
   include <tunables/global>

   profile crystal-chromium /var/lib/crystal/.cache/ms-playwright/chromium_headless_shell-*/chrome-*/{headless_shell,chrome-headless-shell} flags=(unconfined) {
     userns,
     include if exists <local/crystal-chromium>
   }
   ```

   i wczytaj go: `apparmor_parser -r /etc/apparmor.d/crystal-chromium`. Ścieżka musi odpowiadać miejscu instalacji z punktu 3.

3. Przeglądarka Playwright w wersji zgodnej z zależnością `playwright` serwera. `crystal-deploy` robi to przy każdym wdrożeniu dokładnie tak jak poniżej. Ręcznie: po `pnpm install` przejdź do `apps/server` tego wydania (`/opt/crystal/current/apps/server` przy pierwszym uruchomieniu; przy aktualizacji — w nowym katalogu z `/opt/crystal/releases`, zanim przełączysz dowiązanie) i jako root zainstaluj biblioteki systemowe: `node_modules/.bin/playwright install-deps chromium`, a następnie samą przeglądarkę jako użytkownik usługi (trafi do `/var/lib/crystal/.cache/ms-playwright`, bo usługa ma `HOME=/var/lib/crystal`): `sudo -u crystal env HOME=/var/lib/crystal node_modules/.bin/playwright install --only-shell chromium`. Powtórz to po każdej aktualizacji wydania.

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

## Wdrażanie z GitHub Actions

Workflow `.github/workflows/deploy-ovh.yml` („Deploy OVH”, uruchamiany ręcznie) buduje w CI WASM renderera i serwer, sprawdza typy serwera, pakuje jedno wydanie `<sha>.tar.gz` (`package-release.sh`), zapisuje je jako artefakt przebiegu (7 dni), wysyła przez SSH do `/var/lib/crystal-deploy/incoming/` i uruchamia na VPS `sudo /usr/local/sbin/crystal-deploy <sha>`. Log skryptu jest widoczny w przebiegu, a błąd skryptu kończy workflow błędem. Na VPS nic się nie kompiluje. Dwa wdrożenia nie mogą się nałożyć (`concurrency` w workflow i blokada `flock` w skrypcie).

`crystal-deploy <sha>` kolejno: rozpakowuje wydanie jako `crystal` do `/opt/crystal/releases/<sha>` (odmawia, jeśli to aktywne wydanie; niedokończony katalog zastępuje), instaluje zależności serwera (`pnpm install --frozen-lockfile --filter server...` jako `crystal`), biblioteki systemowe i przeglądarkę Chromium, oddaje kod na własność `root` (tylko do odczytu dla `crystal`), sprawdza konfigurację, wykonuje świeżą kopię przez zainstalowany `crystal-backup predeploy` i sprawdza potwierdzenie konkretnej migawki restic (błąd kopii przerywa wdrożenie przed przełączeniem), przełącza atomowo `/opt/crystal/current`, restartuje `crystal-api` i do 120 s sprawdza `/health/deployment` (writeReady=true i jawny Teams mode zgodny z `api.env`). Jeśli kontrola się nie powiedzie, sam przełącza **kod** z powrotem na poprzednie wydanie, restartuje API, sprawdza je ponownie i kończy się błędem. Po sukcesie usuwa paczkę i stare wydania — zostają aktywne, poprzednie i trzy najnowsze. Ostrzega, gdy wdrożona kopia `crystal-api.service`, `crystal-backup.*` lub reguły sudo różni się od tej w wydaniu; te pliki instaluje się ręcznie. Różnica samego helpera crystal-deploy blokuje deployment przed przełączeniem, a contract2 jest sprawdzany w CI przed uploadem.

### Jednorazowo na VPS

Najpierw wykonaj „Pierwsze uruchomienie” (bez wgrywania kodu). Następnie jako root, z katalogu `deploy/ovh` tej rewizji, którą wdrażasz:

```sh
useradd --create-home --shell /bin/bash deploy && passwd -l deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
install -m 600 -o deploy -g deploy /dev/null /home/deploy/.ssh/authorized_keys   # wklej klucz publiczny (niżej)
install -d -m 755 -o root -g root /var/lib/crystal-deploy
install -d -m 750 -o deploy -g deploy /var/lib/crystal-deploy/incoming
install -m 755 -o root -g root crystal-deploy.sh /usr/local/sbin/crystal-deploy
install -m 440 -o root -g root crystal-deploy.sudoers /etc/sudoers.d/crystal-deploy
visudo -cf /etc/sudoers.d/crystal-deploy
bash install-backups.sh
```

Klucz utwórz na zaufanym komputerze: `ssh-keygen -t ed25519 -N '' -C crystal-deploy -f crystal-deploy`; zawartość `crystal-deploy.pub` wpisz do `authorized_keys`, a `crystal-deploy` (prywatny) do sekretu `OVH_SSH_KEY` i usuń z dysku. Użytkownik `deploy` loguje się tylko kluczem (hasło zablokowane) i przez sudo może uruchomić wyłącznie `crystal-deploy`. Mimo to jest to uprawnienie równoważne rootowi: skrypt wykonuje jako root `docker compose` z plikiem z wgranego wydania. Chroń klucz jak hasło roota.

Linia `known_hosts`: `ssh-keyscan -t ed25519 <host> > known_hosts`, potem `ssh-keygen -lf known_hosts` i porównaj odcisk z wynikiem `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub` na VPS (konsola KVM OVH albo już zaufana sesja). Dopiero zgodną linię wpisz do sekretu `OVH_SSH_KNOWN_HOSTS`. Workflow nigdy nie wyłącza sprawdzania klucza hosta.

Serwer wdrożony wcześniej ręcznie ma plik Compose w `/opt/crystal/current/deploy/ovh/.env`. Przenieś go raz: `install -m 600 -o root -g root /opt/crystal/current/deploy/ovh/.env /etc/crystal/compose.env` (skrypt podpowiada to polecenie, jeśli pliku brak).

Serwer, na którym działał wcześniej statyczny frontend: usuń kontener, którego obecny plik Compose już nie zna (`docker rm -f crystal-hosted-web-1`), oraz trasę `app.…` z Tunnelu w Cloudflare — inaczej stara aplikacja webowa pozostanie publiczna.

### Jednorazowo w GitHub

W Settings → Environments użyj środowiska `production` (korzysta z niego też wdrożenie strony landing, więc wymagani recenzenci obejmą oba). Zalecane: „Required reviewers” i ograniczenie „Deployment branches and tags”. W tym środowisku ustaw:

- sekrety `OVH_SSH_KEY` i `OVH_SSH_KNOWN_HOSTS`;
- zmienne `OVH_SSH_HOST` (host lub adres VPS) i `OVH_SSH_USER` (`deploy`); zmienna `VITE_API_URL` nie jest już używana i można ją usunąć;
- sekrety aplikacji GitHub `GLAZE_SYNC_BOT_APP_ID` i `GLAZE_SYNC_BOT_APP_PRIVATE_KEY` — te same, których używają pozostałe workflow do odczytu `crystal-server`; jeśli są ustawione na poziomie repozytorium, nic nie trzeba dodawać.

### Wdrożenie i wycofanie

Actions → **Deploy OVH** → Run workflow, wybierz `ref` (gałąź, tag lub commit; domyślnie `main`) i zostaw `skip_backup` wyłączone. Po zatwierdzeniu przez recenzenta przebieg trwa kilkanaście–kilkadziesiąt minut (budowa WASM). Po sukcesie wykonaj kontrolę z „Backup i kontrola po wdrożeniu”.

Wycofanie kodu bez zmiany schematu: `ssh deploy@<host> sudo /usr/local/sbin/crystal-deploy --rollback` — przełącza na zapisane poprzednie wydanie (`/opt/crystal/previous-release`) z tym samym restartem i kontrolą zdrowia; ponowne `--rollback` wraca. Można też uruchomić workflow ze starszym `ref` — to zwykłe wdrożenie, z nową kopią. Ani automatyczne, ani ręczne wycofanie nie cofa migracji bazy — zob. niżej.

## Aktualizacja i wycofanie

Migracje bazy działają tylko do przodu i wykonują się przy starcie API. Każde wydanie leży w osobnym katalogu `/opt/crystal/releases/<sha>`, a `/opt/crystal/current` jest dowiązaniem do aktywnego.

1. Aktualizacja: workflow z poprzedniej sekcji. Bez GitHub Actions zbuduj i spakuj wydanie jak w „Budowa artefaktów”, skopiuj paczkę do `/var/lib/crystal-deploy/incoming/<sha>.tar.gz` i wykonaj `sudo crystal-deploy <sha>` — to te same kroki (kopia, przełączenie, kontrola, automatyczne wycofanie kodu).
2. Wycofanie kodu bez zmiany schematu: `sudo crystal-deploy --rollback`, tylko do zweryfikowanego celu contract2 kompatybilnego z obecną authority V2.
3. Odtworzenie produkcyjnej bazy to osobna, konkretnie zatwierdzona operacja, a nie krok wycofania kodu. Przed jakimkolwiek odtworzeniem zatrzymaj intake i API (`systemctl stop crystal-api`) oraz uzyskaj zgodę na dokładny backup, zakres i plan odtworzenia. Plan musi zachować aktualną authority i markery cutover, niezależne odwołania grantów, anulowania zaproszeń oraz ograniczenia dotyczące bajtów oczekujących ze starego originu; przed restartem zweryfikuj te warunki i zgodność odtworzonych danych. Zwykłe `pg_restore` nie gwarantuje ich zachowania. Jeśli plan nie potrafi ich zagwarantować lub weryfikacja się nie powiedzie, pozostaw API zatrzymane i nie wykonuj odtworzenia. Po zatwierdzonym odtworzeniu powrót kodu wykonaj osobno, zgodnie z punktem 2 i dopiero po wymaganej weryfikacji.

## Backup i kontrola po wdrożeniu

Backupy działają na tym VPS bez nowego abonamentu. Standard OVH nadal zapewnia osobną dzienną kopię całej maszyny przechowywaną przez 24 godziny ([OVH](https://www.ovhcloud.com/pl/vps/options/)). Lokalne repozytorium restic daje historię błędów logicznych i wdrożeń, ale nie chroni samodzielnie przed utratą dysku/VPS. Nie włączamy Premium ani płatnego Object Storage.

### Instalacja i pierwszy backup

Jako root z `deploy/ovh` zatwierdzonej rewizji uruchom `bash install-backups.sh`. Wymaga istniejących Node.js 22+, restic 0.16.4+, Docker Compose, openssl i flock. Instaluje program niezależnie od katalogów wydań: `/usr/local/sbin/crystal-backup` oraz moduły `/usr/local/lib/crystal-backup/`. Nie nadpisuje istniejącego `backup.env` ani hasła i nie zmienia uprawnień istniejącego `/etc/crystal`. Nowa konfiguracja wskazuje lokalne `/var/backups/crystal/restic`, stan `/var/lib/crystal-backup` i rezerwę 5 GiB wolnego miejsca dla produkcji. Klucz powstaje na serwerze w `/etc/crystal/restic-password`, `root:root 0600`; nie jest potrzebny sekret GitHub ani klucz w aplikacji desktopowej. Nie drukuj ani nie commituj wartości tych plików.

Inicjalizowany jest tylko pusty katalog repozytorium. Istniejące repozytorium wymaga poprawnego dotychczasowego hasła; błąd dostępu nie powoduje `init`. Stara konfiguracja zdalna nie zostaje po cichu zastąpiona — ten wariant wymaga lokalnej ścieżki. Właściciel repozytorium musi zachować możliwość odzyskania klucza poza samym działającym dyskiem; bez niego szyfrowanych kopii nie odczytamy.

Domyślna instalacja przygotowuje usługi bez zatrzymywania API i bez aktywacji harmonogramu. Na **nowym pustym serwerze** pierwszy normalny `crystal-deploy` po readiness wykonuje pierwszą świeżą kopię `daily` i włącza timer. Brak `/opt/crystal/current` przy istniejących tabelach lub obiektach blokuje standardową ścieżkę pierwszego wdrożenia: wymagany jest jawny plan adopcji/odtworzenia. Nie używaj `--skip-backup`, by ominąć tę ochronę.

Na **już działającym serwerze** najpierw musi działać backend obsługujący prywatną blokadę storage (patrz przejście poniżej). Następnie `bash install-backups.sh --activate` wykonuje świeży backup bez zatrzymywania API i aktywuje harmonogram. Przy zmianie helpera wdrożeniowego zainstaluj również zatwierdzony `crystal-deploy.sh` jako `/usr/local/sbin/crystal-deploy`, zgodnie z wcześniejszym runbookiem. Niezgodny kontrakt helpera backupowego blokuje wdrożenie. Po zmianach programu backupowego ponownie uruchom instalator zatwierdzonej rewizji; uruchomienia są serializowane z deployem i timerem.

### Harmonogram, spójność i limity

Timer uruchamia kopię codziennie o 03:30 UTC z opóźnieniem do 15 minut (04:30 zimą / 05:30 latem w Warszawie). `Persistent=true` nadrabia jedno wywołanie po wyłączeniu serwera, nie tworzy historycznych stanów za opuszczone dni. Po błędzie dzienna usługa ponawia próbę po 15 minutach, najwyżej raz w sześciogodzinnym oknie. Potem wymaga ręcznego ponowienia albo kolejnego dziennego wywołania timera; nie wywołuje pauzy co 15 minut bez końca. Restart samego API nie tworzy dodatkowych kopii.

Dwa rodzaje kopii: `daily` i `predeploy`. Zachowujemy **dzisiaj oraz sześć poprzednich dat UTC**, najwyżej ostatnią zdrową kopię każdego rodzaju na datę: do 7 dziennych i 7 przeddeployowych, **maksymalnie 14 po udanej rotacji**. To siedem dat, nie pełne 168 godzin. Każdy deploy wykonuje nową kopię, a kolejne wdrożenie tego samego dnia zastępuje poprzedni `predeploy` dopiero po sprawdzeniu nowej. Dzienny ponowny run jest idempotentny; bootstrap jawnie tworzy świeżą kopię. Wybór retencji jest po ID i datach, niezależnie od ścieżek stagingu oraz nazwy hosta. Domyślne restic `host,paths` z losowymi katalogami nie jest używane do rotacji.

**Eksport nie zatrzymuje ani nie restartuje `crystal-api.service`.** Backend udostępnia prywatny Unix socket `BACKUP_CONTROL_SOCKET=/var/lib/crystal/backup.sock`, z prawami 0600 w katalogu użytkownika `crystal` o prawach 0700. Dostęp ma konto usługi i root; nie ma endpointu HTTP dostępnego przez Tunnel. Ta sama blokada obejmuje głównego klienta S3 oraz osobnego klienta biblioteki tus. Kończy już rozpoczęte komendy zmieniające obiekty, a następne czekają na zwolnienie blokady. Odczyty S3 oraz operacje bazy niewymagające zmiany obiektów mogą działać dalej; uploady, publikacje wymagające PUT i fizyczne kasowanie mogą się opóźnić. Zapis migawki może przy tym trzymać blokadę wiersza PostgreSQL lub połączenie ze wspólnej puli, więc także inne zapisy i odczyty API mogą czekać. Limit 30 sekund dotyczy samej blokady magazynu, nie pełnego czasu każdego żądania. To wariant z dopuszczoną krótką przerwą części operacji, bez wyłączania procesu API.

Przy zamrożonym magazynie kopiowany jest logiczny dump online `pg_dump -Fc` oraz cały bucket `crystal-data` przez `rclone sync --metadata`. PostgreSQL może nadal przyjmować zwykłe zapisy; publikacja referencji do nowego obiektu musi następować dopiero po ukończonym PUT, a wszystkie zmiany obiektów muszą przechodzić przez chronionych klientów. Nie uruchamiaj równolegle skryptów operatora zmieniających S3 i nie włączaj niezależnego bucket lifecycle usuwającego obiekty. Nadal obowiązuje kontrakt jednego API przyjmującego uploady; ten wariant nie obsługuje wielu replik. Zachowujemy Content-Type i metadane S3 jako atrybuty rozszerzone; staging i restore wymagają systemu plików z `user.*` (ext4/xfs na serwerze). Odtwarzaj bezpośrednio na Linuxie z obsługą tych atrybutów. Katalog współdzielony Docker–macOS nie zachował metadanych w teście; nie używaj go jako pośredniego stagingu do odtworzenia.

Backend zamyka blokadę najpóźniej po **30 sekundach**, liczonych od otrzymania polecenia, łącznie z opróżnianiem aktywnych komend. To limit pauzy, nie zmierzony czas wykonania kopii. Jeśli eksport się nie zmieści, połączenie zostaje zerwane, zmiany plików ruszają dalej, a niepełna kopia nie jest promowana. Zerwanie połączenia, restart API, anulowanie, brak socketu lub niezgodny protokół także unieważniają eksport — nie ma fallbacku do wyłączenia API. Potwierdzenie zwolnienia jest wymagane przed sukcesem eksportu. `restic check --read-data`, promocja i rotacja odbywają się już po zwolnieniu blokady. Trwały `capture.json` służy wyłącznie sprzątaniu własnego kontenera kopiującego po awarii; recovery nigdy nie uruchamia ani nie zatrzymuje API.

Kopia obejmuje opublikowane trwałe dane i pliki. Nie obiecuje wznowienia niezakończonych transferów tus z dokładnego offsetu: rclone nie kopiuje niezatwierdzonych części multipart Garage. Przy izolowanym odtwarzaniu wygaszaj niezużyte bilety uploadu (`staged_uploads`: `consumed_at IS NULL`) i pozwól klientom rozpocząć transfer ponownie z lokalnych danych; nie kasuj plików ani biletów już opublikowanych. Taki reset jest operacją odtwarzania, nie codziennego backupu; produkcyjne odtworzenie nadal wymaga osobnego planu i zgody opisanych wyżej.

### Pierwsze przejście ze starego backendu

Dodaj `BACKUP_CONTROL_SOCKET=/var/lib/crystal/backup.sock` do serwerowego `api.env` bez wypisywania jego zawartości; katalog `/var/lib/crystal` pozostaje `crystal:crystal` 0700. Najpierw wdróż zatwierdzony backend z obsługą socketu, potem instaluj/aktywuj nowy helper backupowy. Nie kopiuj nowego helpera przed tym wdrożeniem: predeploy backup starego API odmówi pracy bez socketu. Stary helper może zatrzymywać API i również nie jest sposobem przejścia bez pauzy backupowej.

Jeżeli stare API nie potrafi jeszcze wykonać kopii online, pierwsze wdrożenie wymaga jawnego wyboru właściciela: istniejąca zweryfikowana metoda kopii albo świadome jednorazowe wdrożenie bez nowej kopii aplikacyjnej. Dostępny `--skip-backup` nie jest automatycznym fallbackiem ani zgodą na tę decyzję. Sam restart API podczas wdrożenia pozostaje dotychczasowy; ta zmiana usuwa wyłącznie zatrzymanie API na potrzeby backupu. Merge nie wykonuje deployu ani nie włącza harmonogramu.

Repozytorium i staging muszą być na tym samym systemie plików. Rezerwa miejsca jest sprawdzana przed eksportem oraz po zmierzeniu stagingu, z zapasem na nową kopię i pracę prune. Podczas zapisu kontrola wolnego miejsca co 250 ms przerywa proces przy osiągnięciu progu; to monitorowanie z ograniczonym opóźnieniem reakcji, nie kwota narzucona przez system plików. Liczba punktów nie stanowi limitu GB; dane użytkowników mogą rosnąć. Chwilowo potrzebujemy dodatkowego snapshotu, stagingu i miejsca roboczego. Przy nieudanym backupie nie usuwamy zdrowej historii tylko dlatego, że przekroczyła siedem dni. Niepełny snapshot nie jest uznawany za zdrowy. Dziennik niedokończonego cyklu wymusza jego rozliczenie przed kolejnym zapisem — awaria czyszczenia nie może mnożyć kolejnych snapshotów. Brak miejsca lub błąd backupu kończy deploy błędem. Nie następuje zakup ani automatyczne powiększenie dysku.

### Sprawdzanie i odtwarzanie

```sh
sudo crystal-backup status
sudo crystal-backup plan        # tylko wybór ID do zachowania/usunięcia; nic nie usuwa
systemctl list-timers crystal-backup.timer --no-pager
systemctl status crystal-backup.service --no-pager
journalctl -u crystal-backup.service --since yesterday --no-pager
```

Status zawiera ostatnią poprawną kopię, ostatni błąd, niedokończony cykl, marker sprzątania eksportu i rozmiar repozytorium. Nie ma skonfigurowanych zewnętrznych powiadomień e-mail/SMS — błędy są widoczne w systemd, statusie oraz w CI dla deployu. Stare ręczne katalogi `predeploy*` nie należą do nowej retencji: obejrzyj je osobno i usuń dopiero po potwierdzeniu nowej kopii oraz próbnym odtworzeniu. Instalator ich nie usuwa.

Przed uznaniem backupu za gotowy przetestuj odtworzenie na **osobnym pustym środowisku**, bez kierowania komend do działającej produkcji. Z protected root config wczytanym bez drukowania wartości odtwórz wybrane ID (`restic restore SNAPSHOT_ID --target /var/backups/crystal/restore --verify`). Format manifestu 2 zawiera `var/lib/crystal-backup/staging/postgres.dump`, `postgres-roles.sql`, `objects/` i `manifest.json`; przy niestandardowym `BACKUP_STATE_DIR` ścieżka odpowiada tej konfiguracji. Stare kopie mogą mieć inną ścieżkę lub nie zawierać definicji ról — sprawdź konkretny manifest, nie zakładaj `latest` ani losowego `snapshot.*`.

`pg_dump` zachowuje uprawnienia bazy, lecz nie definicje ról klastra. Każdy eksport dołącza więc `pg_dumpall --roles-only --no-role-passwords` do pliku `postgres-roles.sql`, jeszcze pod blokadą capture. Błąd lub pusty plik unieważnia kopię. Zmiany administracyjne ról, grantów i schematu serializuj z backupem przez `/run/lock/crystal-deploy.lock`; aplikacyjne role użytkowników są zwykłymi danymi bazy. Hasła kont PostgreSQL nie są eksportowane: loginy odtworzonych ról wymagają ustawienia haseł z konfiguracji infrastruktury. Nie dotyczy to haseł użytkowników aplikacji, których dane pozostają w dumpie bazy. [PostgreSQL 17](https://www.postgresql.org/docs/17/app-pg-dumpall.html)

Świeży klaster uruchom pod osobnym, jednorazowym kontem superusera o nazwie nieobecnej w źródłowym klastrze. Najpierw zaimportuj `postgres-roles.sql` przez `psql -X -v ON_ERROR_STOP=1`, potem utwórz docelową bazę z właściwym właścicielem i odtwórz `postgres.dump` przez `pg_restore --exit-on-error`. Nie inicjalizuj nowego klastra od razu jako `crystal`: dump ról odtwarza także tę rolę, a zdublowany `CREATE ROLE` nie jest błędem do przemilczenia. W istniejącym klastrze potrzebny jest osobny plan pogodzenia istniejących ról; nie odtwarzaj SQL ról w działającej produkcji. Przy starszej kopii bez pliku ról operator musi odtworzyć wymagane role w infrastrukturze przed importem. Zachowaj wymagania sekcji „Aktualizacja i wycofanie”.

Przygotuj świeży Garage/bucket oraz **osobny plik konfiguracji i projekt Compose środowiska odtwarzania**. Poniższe `RESTORE_COMPOSE_ENV` i `RESTORE_COMPOSE_FILE` muszą wskazywać to odizolowane środowisko, nigdy działającą produkcję. Odtwórz obiekty z metadanymi:

```sh
docker compose --env-file "$RESTORE_COMPOSE_ENV" -f "$RESTORE_COMPOSE_FILE" run --rm --no-deps \
  -v /var/backups/crystal/restore/var/lib/crystal-backup/staging/objects:/restore:ro \
  object-backup copy --metadata /restore garage:crystal-data
```

Uruchom dopasowane API, sprawdź logowanie, dokument i wskazywane obrazy/pliki. `check --read-data` potwierdza integralność archiwum, ale nie zastępuje takiego testu. Pełne odtworzenie produkcji nadal wymaga osobnej zgody na konkretny zakres i zachowania aktualnych authority/cutover/odwołań uprawnień; nie jest częścią automatycznego wycofania kodu.

Po starcie sprawdź: `/health/deployment`, admin `/ready` i logi lifecycle; rejestracja adresu spoza listy nie tworzy konta; logowanie do kont i reset hasła; utworzenie projektu oraz dokumentu; zapis, zamknięcie i ponowne otwarcie na drugim urządzeniu; odmowa dostępu do cudzego dokumentu; restart API i usług danych bez utraty stanu; upload większego dokumentu; działanie WebSocketów przez Tunnel z aplikacji macOS; kopia i próbne przywrócenie. Przy pierwszym wdrożeniu API uruchamiaj w jednym procesie — obecny tus ma blokadę `singleInstance`. To ogranicza liczbę replik API, a nie liczbę użytkowników.

Jawny etap legacy `TEAMS_CATALOG_V2=false` zachowuje katalog istniejących kont; trwały marker cutover nadal wybiera V2. Pełne V2 umożliwia współpracę między kontami przez zwykły przepływ Teams invitations, membership i aktualne resource capabilities. Istniejące projekty z lokalnego katalogu nie są automatycznie importowane do nowego konta; migrację legacy wykonuje się wyłącznie dla zatwierdzonego zakresu według prywatnego runbooka.

## Teams między aplikacjami macOS: kontrolowany odbiór

Prywatny `apps/server/deploy/README.md` i checklist wydania backendu pozostają autorytatywne dla zakresu verify/apply, cutover, authority i rollbacku. Ten runbook przygotowuje API-only OVH; nie stanowi zgody na wdrożenie, migrację, zmianę sekretów ani publikację klienta. `VITE_PUBLIC_APP_URL` pozostaje nieustawione: API nie jest edytorem webowym, więc przenośne kopiowane linki są niedostępne. Nie wpisuj tam domeny API.

Konfiguracja nowego pełnego wdrożenia jawnie ustawia `TEAMS_CATALOG_V2=true`; istniejąca instalacja zaczyna od jawnego `false`. Brak flagi jest błędem. Zachowaj kanoniczny `HOSTED_DOCUMENT_PROVISIONING_TENANT_ID` (przykład `crystal-hosted`), bez lokalnego tenanta. `INVITATION_DELIVERY_KEY` generuj osobno przez `openssl rand -hex 32`; dokładnie64 hex, niezależnie od `AUTH_OIDC_STATE_SIGNING_KEY` (min32 znaków). Klucz zaproszeń pozostaje stabilny między wydaniami. Przed rotacją opróżnij szyfrowaną kolejkę albo ponów zaproszenia wspieranym mechanizmem; monitoruj wiek, próby i błędy terminalne. Nie drukuj kluczy, bearerów ani tokenów zaproszeń.

Ustaw prawdziwy SMTP (`smtp://` lub `smtps://`) i `EMAIL_FROM`. Dla własnej domeny ustaw jeden adres: `API_PUBLIC_ORIGIN=https://API_DOMAIN`. Ścieżki auth i dozwolony origin są wyprowadzane w kodzie. Dokładne ustawienia klienta to `AUTH_NATIVE_ORIGINS=tauri://localhost`, `AUTH_NATIVE_REDIRECT_URI=crystal-auth://callback`, `INVITATION_NATIVE_REDIRECT_URI=crystal-auth://invitations`. Produkcyjny klient ma `VITE_API_URL=https://API_DOMAIN`, `VITE_NATIVE_AUTH_SCHEME=crystal-auth` i hosted catalog; inne schematy slotów developerskich nie są kompatybilnym wydaniem OVH. Hosted używa bezpiecznych cookies. Logowanie przez Google, GitHub i Apple jest opcjonalne: dostawca jest albo skonfigurowany w całości (`AUTH_GOOGLE_*`, `AUTH_GITHUB_*`, `AUTH_APPLE_*`, callback `API_PUBLIC_ORIGIN/auth/oidc/<dostawca>/callback`), albo wcale — `check-config.mjs` odrzuca połowiczną konfigurację. Konto zakładane przez dostawcę podlega tej samej liście `AUTH_REGISTRATION_ALLOWED_EMAILS` co rejestracja hasłem; istniejące konto z tym samym zweryfikowanym adresem jest łączone. `AUTH_OIDC_PROVIDERS_JSON` nie jest wspierane na OVH. Jeżeli członkowie nie mają jeszcze kont, operator musi wcześniej dodać ich adresy do `AUTH_REGISTRATION_ALLOWED_EMAILS`, aby zwykła rejestracja z potwierdzeniem mailowym była dozwolona.

Mail otwiera `https://API_DOMAIN/invitations?token=...`; publiczna strona oczyszcza query do fragmentu i dopiero kliknięcie Open Crystal przekazuje fragment do aplikacji. GET i otwarcie URI niczego nie przyjmują. Po logowaniu aplikacja pokazuje istniejący InvitationLanding z oddzielnym Accept. Matching release API i macOS musi zawierać obie części handoff, obsługę cold/warm deep link i capability1/2 katalogu. Sam deployment API nie aktualizuje klienta. Dystrybucja macOS jest osobnym zatwierdzonym etapem: Developer ID/notarization i podpis updatera (odpowiednie Apple credentials oraz TAURI signing key), jawna wersja wydania; zwykły `native:build:hosted` nie jest opublikowaną podpisaną dystrybucją.

### Wymagany upgrade helpera hosta

Przed pierwszym wdrożeniem tego kontraktu operator przegląda i instaluje `deploy/ovh/crystal-deploy.sh` z dokładnego zatwierdzonego wydania jako `/usr/local/sbin/crystal-deploy` (`sudo install -m 0755 -o root -g root deploy/ovh/crystal-deploy.sh /usr/local/sbin/crystal-deploy`). Sprawdza `sudo /usr/local/sbin/crystal-deploy --contract-version` → `2` oraz istniejące unit/sudoers według wcześniejszych instrukcji. Workflow odmawia przed uploadem, jeśli stary helper nie obsługuje tego zapytania. Nowy helper odmawia przed backupem/przełączeniem, jeśli jego kopia różni się od skryptu w paczce; kolejne zmiany helpera też wymagają jawnej instalacji. Nie aktualizuje automatycznie usług danych, unitów ani sudoers.

### Nowa baza i istniejące konta

1. Nowa baza: przygotuj infra/Garage/bucket, domenę/tunel i zatwierdzone wartości env; po odrębnym zatwierdzeniu uruchom dopasowane wydanie z `true`. Startup stosuje normalne migracje SQL i sprawdza zależności przed workerami. Dla rzeczywiście nowych kont nie wykonuj migracji legacy; rejestracja V2 ustanawia trwałe markery transakcyjnie. Konta utworzone wcześniej z `false` są istniejącymi kontami legacy.
2. Istniejąca instalacja: najpierw deploy kompatybilnych migracji/API z `TEAMS_CATALOG_V2=false`, potem dostarcz klienta rozumiejącego capability1 i2. Po startupie schematów, w katalogu `RELEASE/apps/server`, wykonaj wyłącznie read-only sprawdzenie dokładnego zakresu:

```sh
node --env-file=/etc/crystal/api.env --import tsx scripts/migrate-resource-catalog.ts --verify --principal-id EXACT_PRINCIPAL --tenant-id EXACT_TENANT
```

Sprawdź IDs, ownership/grants, historię/bytes dokumentów i diagnostykę. Kod2 oznacza blocked, kod1 failure. `status=migrated` w verify nie oznacza zapisanego cutover. Foreign/ambiguous references blokują dalsze kroki. CLI nie stosuje migracji SQL. Wymagane bieżące SQL (w tym066 i067) muszą istnieć z właściwymi checksumami, kolumnami i indeksami; sama liczba tabel nie wystarcza.

3. Wykonaj backup i odtworzenie na izolowanym środowisku. Uzyskaj oddzielną zgodę dla dokładnego principal/tenant, dopiero wtedy wykonaj tę samą komendę z `--apply` zamiast `--verify`. Nie zgaduj principalów, nie uruchamiaj bulk apply i nie zmieniaj markerów/grants/CRDT. Sprawdź `CLIENT_UPGRADE_REQUIRED` dla starych raw mutation routes bez zmiany authority. Trwały cutover wybiera V2 także przy fladze `false`.
4. Dopiero po oddzielnym odbiorze i zgodzie włącz `true`. Przed przełączeniem kodu aktualizacja nadal wymaga udanego pre-switch backupu (wyjątek `--skip-backup` pozostaje świadomym wyborem operatora). First deploy bez poprzedniego wydania nie ma danych do takiego backupu. Sprawdź uwierzytelnione admin `/ready`, schemat i całą macierz funkcjonalną.

### Readiness, powrót kodu i odbiór

`GET /health/deployment` publicznie zwraca wyłącznie `{writeReady:boolean,teamsCatalogV2:boolean}`;503 gdy writeReady=false,200 gdy true, również w jawnym etapie false. Instalator wymaga boolean true dla readiness i dokładnej zgodności flagi z `api.env`; samo `/health` nigdy nie zatwierdza nowego deploymentu. Szczegółowe `/ready` nadal wymaga administratora (401 bez sesji,403 zwykły użytkownik). Wynik publiczny nie dowodzi SMTP, current migrations ani pełnej współpracy.

Nieudany deploy przywraca poprzedni kod i kończy się błędem. Gdy poprzednie wydanie nie ma kontraktu deployment-health, helper może osobno zgłosić odzyskaną legacy liveness, lecz readiness Teams pozostaje niezweryfikowane. Manual `--rollback` wymaga sprawdzonego wydania contract2 i ponownego preflight konfiguracji; nie akceptuje starych, niekompatybilnych celów. Powrót kodu nie cofa SQL, markerów cutover, odwołanych grantów ani anulowanych zaproszeń. Wydanie powrotne musi umieć czytać aktualną authority V2. Odtworzenie danych to osobna zatwierdzona operacja przy zatrzymanym intake/API, z możliwą utratą zapisów po backupie — wcześniejsza sekcja backup/restore pozostaje obowiązująca.

Operator dokumentuje odbiór na prawdziwej domenie i dwóch podpisanych aplikacjach macOS: rejestracja/confirm, faktyczny mail zaproszenia, Open Crystal zarówno cold jak warm, zachowany cel po logowaniu i osobny Accept; uprawnienia Edit/View i odmowa zapisu dla View; równoczesne zmiany dokumentu z obu Maców, restart/reconnect i trwałość; odebranie członkostwa/grantu ze skuteczną odmową po reconnect. Cloudflare Tunnel musi przekazywać WebSocket upgrade `/realtime/workspace` i obsługiwać długie połączenia; sprawdź realne wss, nie tylko curl. Monitoruj osobne notification/invitation/trash/preview workers i backlog. Zmierz reprezentatywne latency/storage/DB pool/reconnect; testy izolowane nie ustanawiają throughput produkcji. Zapisz dowody admin readiness bez ujawniania bearerów, migrowane zakresy i ID backupu wraz z próbą odtworzenia.

## Zaproszenia Crystal Invites na iOS

1. W `/etc/crystal/api.env` ustaw `PRODUCT_INVITES_TOKEN_KEY` i `LANDING_API_KEY`. Jeśli klucze są już skonfigurowane dla tego środowiska, zachowaj ich wartości. Jeśli współdzielony klucz zapisałeś pod poprzednią nazwą `PRODUCT_INVITES_LANDING_KEY`, przenieś go do `LANDING_API_KEY` na OVH i w Cloudflare. W nowych środowiskach wygeneruj każdy osobno przez `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Zachowaj klucz tokenów w kolejnych wdrożeniach. `LANDING_PUBLIC_ORIGIN` ustaw tylko wtedy, gdy landing działa poza `https://crystal.design`. Wdróż API z migracją zaproszeń. API po włączeniu zaproszeń automatycznie dopuszcza origin natywnej aplikacji iOS.
2. Ustaw ten sam `LANDING_API_KEY` jako sekret Workera `crystal-landing` w Cloudflare. Adres API (`API_PUBLIC_ORIGIN`) jest już w konfiguracji Workera. Wdróż landing z `/invite` i `/download`. Aplikacja korzysta z istniejącego transportu SMTP Crystal.
3. Przyznaj wybranym aktywnym, zweryfikowanym kontom role organizatorów. Przykład dla jednego adresu w konsoli `psql` z połączeniem operatora:

   ```sql
   INSERT INTO product_access_invite_organizers (user_id)
   SELECT user_id FROM auth_users
   WHERE normalized_email = 'organizer@example.com' AND account_state = 'active' AND email_verified
   ON CONFLICT (user_id) DO NOTHING;
   ```

   Usunięcie wpisu odbiera danemu kontu dostęp do panelu organizatora. Uprawnienia przyznane odbiorcom są przypisane do ich kont.
4. Zainstaluj lokalny build Release z repo [Crystal Invites](https://github.com/crystal-inc/crystal-invites-mobile) na urządzeniach organizatorów. Z konta z uprawnieniami sprawdź skan, wysyłkę wpisanego e-maila, historię i działanie linku do pobrania.

Ustaw `PRODUCT_INVITES_EMISSIONS_ENABLED=false`, aby wstrzymać wystawianie kodów i zaproszenia wysyłane ręcznie. `PRODUCT_INVITES_RESERVATIONS_ENABLED=false` wstrzymuje nowe otwarcia. Przy obu przełącznikach API obsługuje rozpoczęte rezerwacje oraz kolejkę poczty.
