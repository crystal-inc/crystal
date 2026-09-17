# Design Agent v0.2 Native Completion Handoff

Copy the delegation block below into a fresh Codex task. The implementation
plan it references is the execution source of truth.

```xml
<codex_delegation>
  <input>
Kontynuuj implementację Design Agent v0.2 dla projektu crystal aż do kompletnego, ręcznie testowalnego flow w aplikacji macOS native: prompt → agent loop i równoległe workery → typed JSON/ograniczony JSX-like DSL → compiler → truthful streaming/presence/checkpointy → validation/repair/decision/review/approval → pojedynczy atomowy canonical WorkspaceDoc commit → authenticated collaboration handoff → recovery/reconnect → linked rollback zachowujący późniejsze human edits.

To jest kontynuacja istniejącej pracy, nie nowa implementacja. Pracuj w:
- superprojekt: /Users/filipwnek/.codex/worktrees/901c/crystal
- serwer: /Users/filipwnek/.codex/worktrees/901c/crystal/.private/crystal-server
- anchor kontynuacji superprojektu: fcc98a856; bieżący HEAD musi być jego potomkiem
- aktualny server HEAD: abfbdada051bf0e044b8cc4e04cf501a7d6232fc
- zapisany stary gitlink: 7621d5faba09f7d001c0048e2f43a9b3191d1d00

Nie resetuj ani nie odtwarzaj worktree. Zachowaj wszystkie istniejące commity. Serwer ma trzy celowo niezatwierdzone pliki integratora:
- apps/server/__tests__/integration/design-agent/production-composition.test.ts
- apps/server/src/main/compose.ts
- apps/server/src/main/design-agent-production.ts

Ich test jest czerwony na brakującym designArtifactTenantAuthorityV2. Nie usuwaj asercji i nie wprowadzaj fake/memory fallbacku. Commituj te pliki dopiero, gdy pełna produkcyjna kompozycja rozwiązuje M/A/B/C/RB z realnymi adapterami.

Przed zmianami przeczytaj w całości:
- docs/superpowers/plans/2026-09-01-design-agent-v0.2-native-completion.md
- .superpowers/sdd/43-design-agent-server-core-plan/frozen-contract-conflicts.md
- docs/research/design-frontier/41-design-agent-v0.2-implementation-master-plan.md
- docs/research/design-frontier/42-design-agent-contracts-runtime-coverage-plan.md
- docs/research/design-frontier/43-design-agent-server-core-plan.md
- docs/research/design-frontier/44-design-agent-decision-durability-rollback-plan.md
- docs/research/design-frontier/45-design-agent-client-integration-cutover-plan.md
- wszystkie frozen inputs wskazane w planie completion.

Nie kopiuj żadnych plików z brudnego checkoutu /Users/filipwnek/Projects/crystal. Nie zmieniaj oryginalnego freeze po cichu. Pierwszym checkpointem jest utworzenie dokładnego completion addendum rozwiązującego wszystkie FC-* i uzyskanie jego jawnego zatwierdzenia przez użytkownika. Dopiero potem zamroź hash addendum i zmieniaj wspólne kontrakty.

Wykonuj plan 2026-09-01-design-agent-v0.2-native-completion.md dokładnie w kolejności Task 1–12. Użyj superpowers:executing-plans oraz subagent-driven-development/dispatching-parallel-agents. Zachowaj ownership z tabeli planu: integrator ma wyłączność nad shared contracts, frontier-run/v2, generated catalog/coverage, compose/router i gitlinkiem. Agenci nie są sami w codebase, nie cofają cudzych zmian i nie edytują wspólnych ścieżek poza ownership.

Krytyczne niezmienne:
- DesignRunCore ma dokładnie cztery metody; delivery/recovery jest osobnym seamem.
- M jest jedynym właścicielem RunOutcome i terminalizacji.
- A/B/C/RB nie konstruują finalnego RunOutcome; runtime egzekwuje allowedResultKinds.
- Model nigdy nie zapisuje LocalScene ani WorkspaceDoc.
- Canonical write to jedna serwerowa transakcja obejmująca permit/cancel/grant fences, WorkspaceDoc mutation, ledger, audit i outbox.
- protected roots są client-readable/server-write-only, a naruszający raw Yjs update jest odrzucany przed persistence/publication.
- PresenceTick zachowuje frozen EventHeader, durable:false, TELEMETRY i nie przesuwa ACK/replay; heartbeat 750 ms, degraded <=900 ms.
- Klient ACKuje checkpoint dopiero po udanej projekcji; retry/remount odzyskuje last-good checkpoint.
- Native używa uwierzytelnionej synchronizacji serwerowego WorkspaceDoc; IndexedDB jest tylko cache.
- Authoritative receipt projector dopisuje wyłącznie AUTHORITATIVE_COMMIT_OBSERVED; M emituje dokładnie jeden outcome.
- TARGETED_REPAIR jest odpowiedzią wyłącznie na mierzalną dyrektywę C.
- Nie przywracaj legacy tras, client writerów ani produkcyjnych adapterów in-process.

Stan dowodowy na wejściu:
- freeze 6 hashy, 1313 nodes, 3253 edges;
- frozen validator 514/514;
- server 4494 pass i jeden celowo czerwony production-composition test;
- frontier-authoring 723/723;
- workspace 980/980;
- renderer 2195/2195;
- E2E harness 791/791;
- coverage inventory 4784 rows, 1650 braków; C 34/352, RB 2/707;
- strict legacy/client-writer scans są czyste.

Co musi zostać domknięte, aby flow działał:
1. Zatwierdzone completion addendum dla wszystkich FC-*.
2. Server-resolved tenant/document authority, evidence scope, atomic auth fences i pełny auth refresh/discovery.
3. Pełny native RunRequest i rzeczywisty DesignRunProductRuntimeV2 w nativeProductComposition.
4. PostgreSQL provider journal z providerId/requestHash/frameSequence/frameBody.
5. Zamknięty canonical-safety artifact i jeden transaction-bearing canonical commit authority.
6. Pełna produkcyjna kompozycja C/RB, M receipt projection i rollback jako linked run.
7. Exact collaboration update identity, checkpoint resources/expectations, review artifacts i native projection-before-ACK.
8. Naprawa native build/typecheck oraz root lint bez castów i wyłączania reguł.
9. Rzeczywisty native E2E control plane i wszystkie 39 scenariuszy bez marker-only oracle.
10. Truthful physical coverage 4784/4784 i pełna końcowa macierz.

Pracuj TDD. Po każdym checkpointcie uruchamiaj focused tests i coverage slice. Docker-backed tests muszą rzeczywiście wykonać PostgreSQL/Redis/MinIO. Nie omijaj czerwonych testów, nie osłabiaj schematów i nie dopisuj coverage bez wykonawczego dowodu.

Przed zakończeniem użyj verification-before-completion, uruchom pełną macierz z Task 12, wykonaj ręczny native walkthrough, dwa niezależne audyty i przegląd diffów obu repozytoriów. Zaktualizuj gitlink dopiero po całkowicie zielonym serwerze. Nie merge'uj i nie pushuj bez osobnego polecenia użytkownika.

Pracuj autonomicznie do kompletnego wyniku albo do jednego konkretnego blockera wymagającego nowej decyzji. W przypadku blockera zapisz dokładny kontrakt, brakujące dane, dowód z kodu i najmniejszą bezpieczną decyzję; kontynuuj niezależne slice'y.
  </input>
</codex_delegation>
```
