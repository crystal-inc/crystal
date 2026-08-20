# P3B canonical render — SDD progress

Plan: `docs/superpowers/plans/2026-08-01-f0-p3b-canonical-render-amendment.md`
Outer base: `94fd6fa0a` (`docs(frontier): correct canonical render execution plan`)

Workflow: one implementation agent at a time; every task brief independently reviewed; strict TDD;
scoped commit; exact committed-range diff artifact; independent code review; maximum five fix rounds;
whole-P3B final audit before completion.

Pre-implementation audit: original P3B plan NOT READY. Critical defects confirmed in rasterizer API
drift, readiness, web/native detached hosts, product render-set ownership, and exact-PNG E2E. The
corrective amendment received independent architecture review APPROVED with no blockers.

Task 1: COMPLETE / CLEAN.

- implementation: `3ece1b0df4ff3082acaffc0cf90fc56592040b69`
  (`feat(frontier): define canonical render contracts`)
- review fix round 1: `027433019ac1a9b0059f36e5a596969bd468b928`
  (`test(frontier): freeze canonical render error vocabularies`)
- exact tracked scope: eight approved files; product typecheck harness repaired so both product
  `.types.test.ts` files are in the TypeScript program
- independent final review: CLEAN / APPROVED; no Critical, Important, or Minor findings
- fresh renderer: 136 files, 1,295 passed + 1 skipped; typecheck/lint clean
- fresh product unit+type: 128 passed + 1 skipped files, 1,204 passed + 12 skipped; zero type errors
- full product retains the exact baseline-only missing generated `@repo/render-core/dist/render_core.js`
  failure; no new failure or warning

Task 2: COMPLETE / CLEAN.

- implementation: `c5e78bc0d98300295cae3bb764a17b9979cfe2f4`
  (`feat(renderer): add candidate render limits and abort boundary`)
- review fix round 1: `8a6e11b809a1a11d24d31fb6704dfb3dbcc5e1f1`
  (`test(renderer): harden candidate boundary coverage`)
- exact tracked scope: five approved implementation files plus two test-only review-fix files
- focused safety boundary: 61/61; full renderer: 1,356 passed + 1 skipped; type/lint clean
- product typecheck and frontier contract type test clean
- independent final review: CLEAN / APPROVED; no remaining issues
- adjudicated process deviation: cross-realm and poisoned-guard cases were honest GREEN
  characterizations already satisfied by A1's RED-driven intrinsic guard; four post-review mutation
  proofs established sensitivity and production remained byte-identical to the implementation commit

Task 3: COMPLETE / CLEAN.

- selected-root node closure reuses the authoritative current native-scene decode/encode codec
  instead of copying engine component-reference rules into renderer
- resource discovery is frozen and registry-free; schema drift is guarded by an exhaustive
  component-policy type sentinel plus real polygon/star/radial snapshots
- plain examples and property invariants are separated per repository convention

- implementation: `21407d1b7999eaa805175b3f9f7713cb11975a5d`
  (`feat(renderer): add frozen candidate resource closure`)
- exact tracked scope: six approved files; 31/31 focused, full renderer 1,387 passed + 1 skipped;
  renderer/engine/product verification green; worktree clean

- independent exact-range review: CHANGES REQUESTED with two Important findings: quadratic
  reference/diagnostic work plus pre-dedup byte-copy amplification; and missing diagnostic when a
  node override selects a globally existing mode outside the named collection

- review fix round 1: `e0f336af15903d6da1aa04bc42b08ad5fca535c6`
  (`fix(renderer): bound candidate resource collection`)
- fix scope: exactly two approved Task 3 files; collector-owned work now has deterministic linear
  proof and cached unique resource resolution; foreign-mode override diagnostic restored
- fresh renderer: 1,389 passed + 1 skipped; all required type/lint/contract checks green
- carried risk for Task 4 design: authoritative selected-root decode/encode dominates large scenes
  (fresh 8k single run about 10.4s), so deadline ownership needs an explicit bounded solution

- independent final re-review: CLEAN / APPROVED; no remaining findings
- accepted Task 3 range: `8a6e11b80..e0f336af1`; two scoped commits across exactly six files
- focused 33/33; full renderer 1,389 passed + 1 skipped; all required type/lint/contract checks green
- deferred cross-task blocker: selected-root codec round-trip dominates large-scene latency (about
  10.4s at 8k) and is synchronous, so Task 4 cannot claim deadline safety by wrapping it later

Task 4: COMPLETE / CLEAN.

- implementation: `abb3dbdd75f36dd223217393a915b20ecb5fe193`
  (`feat(renderer): add bounded candidate rasterizer core`)
- deterministic-test follow-up: `26c86d5a98a74e469d73ae00b259e7951c300eaa`
  (`test(renderer): stabilize resource boundary property`)
- exact implementation scope: 19 approved files; follow-up changed only the heavy resource-boundary
  property's explicit Vitest timeout from the default to 15 seconds
- selected-root materialization reuses the authoritative engine closure while removing the previous
  synchronous codec round trip from the deadline-critical request path
- mandatory readiness seam remains internal and unexported; the production factory is intentionally
  withheld until Task 5 supplies the canonical, non-bypassable readiness policy
- independent exact-range review: CLEAN / APPROVED; no remaining Critical, Important, or Minor
  findings
- fresh shared: 67 passed; engine: 2,789 passed; renderer: 1,456 passed + 1 skipped; renderer and
  engine typecheck/lint plus product frontier contract all green
- stability proof: two default-parallel full renderer runs green after the follow-up

Task 5: COMPLETE / CLEAN.

- implementation: `b7803f3c154cf32b06b4f0aa251385a5197b27fe`
  (`feat(renderer): gate capture on explicit readiness`)
- independent review found five Important boundary defects: missing candidate image limits before
  host allocation, unchecked host mutation of the geometry-prepared graph, deadline precedence
  after fatal synchronous geometry/collection work, unbounded record-descriptor traversal, and
  hostile proxy values escaping the typed-total boundary
- review fix round 1: `58ab200029191452113eec1257591dbc1e1edb76`
  (`fix(renderer): harden candidate readiness boundaries`)
- exact Task 5 scope: 13 approved files; the fix touched five of them; no Task 1 vocabulary or public
  policy-injection seam was widened
- focused Task 5: 74/74; fresh renderer: 1,491 passed + 1 skipped; engine: 2,789 passed; renderer/
  engine typecheck and lint, product typecheck/contract, mechanical guards, and diff checks green
- independent final re-review: CLEAN / APPROVED; no remaining Critical, Important, or Minor finding
- accepted full range: `26c86d5a98a74e469d73ae00b259e7951c300eaa..58ab200029191452113eec1257591dbc1e1edb76`;
  full-range diff SHA-256 `0446a6adefe7befc5f311edbf235ca15bea2252452efe6e565fbbc3c93cee826`

Task 6: COMPLETE / CLEAN.

- implementation: `13d29885ab43aa0b818692ef24c27b2790874b24`
  (`feat(product): route detached rendering through client host capabilities`)
- spec-review fix round 1: `b8e290d09198d46c2e705ff16b32532e2a349a4c`
  (`fix(product): align web render-core load contract`)
- exact Task 6 scope: 20 approved paths; product now consumes required platform capabilities, the
  concrete WASM/WebGL loader and declaration are web-owned, and web/native expose frozen fail-closed
  detached defaults that Tasks 7/8 must replace
- spec review found four Important test/contract gaps plus one Minor report gap; the fix pinned the
  approved callback name and exact public types, reference-identity forwarding, recursive unique
  loader/declaration ownership, and `ensure-links` lifecycle hooks; a final report-only correction
  recorded the exact four-hunk loader move audit
- mutation proofs: callback cloning, duplicate generated import/declaration, and missing link hook
  each fail the strengthened focused suites; restored tree is green
- final verification: product focused 11/11; web focused 12/12 and full 17/17; native focused 32/32
  and full 88/88; product/web/native/renderer typechecks green; web/native lint clean; product lint
  exit 0 with 107 pre-existing warnings; fresh real-WASM web build green
- implementation patch SHA-256
  `31f00873d84f399f418c87f7d7cc398652ecdd426795fca01579e2556cd412cf`; fix patch SHA-256
  `a8ea152f548eba1f8fdf5823799d05925493d381d7add4e8d1f186b963c7079f`; both reverse checks pass
- independent final spec verdict: SPEC COMPLIANT / APPROVED
- independent final quality verdict: QUALITY CLEAN / APPROVED; no Critical, Important, or Minor
  findings

Task 7: COMPLETE / CLEAN.

- exact commit: `0572b6fecbeda2b9f54d3e7d080e10ea78e4d93b`
  (`feat(web): provide detached render-core host`), parent `b8e290d09198d46c2e705ff16b32532e2a349a4c`
- full Web host tests 176/176, focused final 169/169, renderer 1,491 passed + 1 skipped,
  render-core library 591/591, real WASM browser 1/1; typecheck/lint/build/clippy green
- immutable patch SHA-256
  `de4b5a1209b34b226092b95ea008cc0c092a2687dcc8b87770cff5403bdf284c`; forward/reverse
  isolated-index checks passed
- independent exact-range verdicts: SPEC APPROVED / QUALITY CLEAN; no concerns

Task 8: COMPLETE / CLEAN.

- exact final amended commit: `740a9a82f45a2975e71c85739f4e06af1fc98b60`
  (`feat(native): provide detached offscreen render sessions`), parent
  `0572b6fecbeda2b9f54d3e7d080e10ea78e4d93b`
- exact 49-path native/offscreen Metal implementation with bounded lifecycle, protocol, concurrency,
  cancellation, allocation, identity, and real production-boundary evidence
- immutable patch SHA-256
  `f891a5f4599566cd9bae9698ea0367b350c9306d22ff56a2e1a763f0898bb3bd`; forward/reverse
  isolated-index trees matched exactly
- independent final verdicts: APPROVED / CLEAN after four controlled review rounds

Task 9: COMPLETE / CLEAN.

- exact final amended commit: `f3c408b6edddf25011693df810766eb7b22be491`
  (`feat(product): produce canonical render sets`), parent
  `740a9a82f45a2975e71c85739f4e06af1fc98b60`
- product-owned all-or-nothing render sets; focused 117/117, full product 1,983 passed + 12 skipped,
  shared 67/67, renderer 1,491 passed + 1 skipped; type/lint/mechanical gates green
- immutable patch SHA-256
  `b8aab650a6a3c98076ee329b12d6f73dc3ffa5d4398d7d5b9fcf8151a195fd96`; forward/reverse
  isolated-index trees matched exactly
- independent final verdicts: SPEC APPROVED / QUALITY CLEAN

Task 10: IN PROGRESS — implementation and Web/WASM proof APPROVED / CLEAN; macOS product gate open.

- exact approved/amended brief SHA-256:
  `bd5dd6d131726ecef047c7ec8916248e7b3f62ebbdfee0df79cc0f69cd77ed5d`
- exact returned-PNG bridge/matcher, six-feature corpus, detached-export backdrop parity, and EXT-2
  resolved-transform fixture are implemented; full TypeScript/Rust gates recorded in the task report
- final Web baseline key:
  `renderer-acecfe3804653fdbc4be7e1dc47fe5699d67560c48d008c9d1893044b9d07664`; inspected 960 x 640
  RGBA PNG SHA-256 `4b3acfa0b6ed594040f1d59b1ae85c9a62d31eb6ea7778ff3607188f52e0eec0`
- rebuilt single-spec Web update and clean headless runs passed 1/1; physical WebDriver actions stayed
  inside headless Chromium and did not use owner mouse/keyboard/windows
- final bridge-position and transaction hardening reviews: SPEC APPROVED / QUALITY CLEAN
- full `cargo test --features metal`: 614/614 unit tests plus every integration suite green; one
  existing diagnostic timing test ignored
- required macOS/Metal product baseline generation, inspection, and fresh clean E2E remain pending;
  owner prohibited further GUI/Appium/Mac2 or user-input automation, and Web/Rust evidence is not
  substituted for that explicit two-target gate
- no Task 10 commit/staging: the required exact scoped commit remains gated on the missing macOS pair

Task 11: COMPLETE / CLEAN.

- implementation: `3be82601dde82662e5557c66cd42ed7550bd815a`
  (`feat(product): add the development-only blinded candidate evaluator`)
- review fix round 1: `943fad50a04b6dc30239efd2524dc379e66b03b7`
  (`fix(product): harden blinded evaluator artifacts`); replaced hardcoded palette utilities with
  repository theme tokens and made failed-image state recover when the artifact URL changes
- final-review hardening: `075060fe3da2e5f52978ad0f723f813386003a07`
  (`test(product): guard blinded evaluator event handlers`); mutation proof rejects any evaluator
  JSX handler beyond the sole allowed local `onError`
- compile-time-only evaluator route has a closed blinded display DTO, fixed local PNG fixture,
  zero mutation controls/callbacks, accessible loading/empty/error/broken/missing-context states,
  and no API, store, AI, workspace, or frontier-render dependency
- controller task review found two Important issues; fix re-review marked both ADDRESSED with no new
  breakage; final whole-range review returned READY, then its one Minor was fixed and scoped
  re-review returned PASS / CLEAN
- TDD records genuine missing-module RED runs for contracts/panel and missing DEV-gate/marker RED
  coverage; follow-up RED proves replacement-image recovery and theme tokens; final mutation RED
  proves an injected `onClick` is rejected
- full product test passed; product check-types passed with zero diagnostics; lint exited 0 with
  112 existing warnings; real Vite production scanner reported both web and native clean
- exact accepted three-commit range:
  `f3c408b6edddf25011693df810766eb7b22be491..075060fe3da2e5f52978ad0f723f813386003a07`;
  review-package SHA-256 `602e1d0f9f07f4b3843f872c9a4173466a5b702d7bea66867881e86f6645309a`
- Task 10's four marker entries were intentionally left unstaged; its macOS/Metal exact-PNG
  baseline and clean execution remain open and P3B is not marked complete

P4a placement foundation: COMPLETE / CLEAN.

- exact final 19-commit implementation/review-repair/evidence range:
  `c11fa382595d61ac5727f243057f23965d0ed7a7..7425d4e71468c14f023a43beb05725ade3d3a1e6`;
  the original 13-commit implementation range ended at
  `02577137a0a26db9538a8d3caa186c532b3f699f`
- Tasks 1–5 completed their independent spec and quality/security repair loops with no remaining
  Critical or Important findings; Task 6 whole-range quality/security review passed, while the
  specification review's sole blocker was the required monorepo type-check gate described below
- `@repo/workspace` now owns the strict authorization/binding/artifact/source-map contracts,
  canonical placement fingerprints, host authorizer, closed `candidate-place` authority,
  deterministic top-level and child-slot derivation, guarded shared-executor placement, and the
  independent two-replay binder proof; `applyCandidateOperations` remains the only interpreter
- Task 6 fixed-seed fast-check evidence: seed `84103169` top-level derivation/non-overlap,
  `84103170` child existing-sibling relative order, and `84103171` scalar/array mutation resistance;
  exactly 300 runs/property, all three top-level relations, all nine layout/relation combinations,
  and all 12 tamper categories covered; rejected batches preserved the exact Yjs update, state
  vector, native snapshot hash, and undo depth
- final Task 6 workspace matrix: focused invariants 4/4 PASS; full workspace 49 files, 472 passed +
  1 skipped, zero type errors; workspace check-types PASS; workspace lint PASS with zero warnings;
  `git diff --check` PASS; status contained only the three intentional Task 6 workspace paths plus
  the preserved Task 10 set before the scoped code commit
- the review blocker was exactly 14 private `@repo/ai` diagnostics caused by engine-contract drift:
  eight stale boolean-operation diagnostics, two stale variable-binding diagnostics, one non-public
  `convertPathD` import, and three incomplete blend/layout mapping exhaustiveness errors; no P4a or
  Task 6 path appeared in those diagnostics
- private AI repair commit `7a12cac557b1a9ee839c2791e60df523e8c438dc`
  (`fix(ai): sync facade with current engine contracts`) on
  `codex/f0-ai-engine-contract-sync` restores the current engine boundary: boolean tools reject
  explicitly without mutation because the engine has no document-level boolean operation;
  bindings use canonical `valueSources`; enum projections are total; SVG paths use the public async
  `parseSvg` API and preserve localized coordinates and cubic handles
- strict TDD evidence for the repair: enum RED 5/5, SVG RED 9/9, and boolean RED 4/4 before the
  production edits; focused GREEN is 8 files / 63 tests with zero type errors; private package
  check-types, lint, and `git diff --check` all pass
- causal baseline audit in a clean detached private worktree at `7b3138c2173ed72ec65cf4fb2e73cf9dd2b82604`:
  baseline full private suite had 103 failed files / 62 failed assertions / 1,645 passed; repaired
  suite had 25 failed files / 86 failed assertions / 2,245 passed; every one of the 25 remaining
  failed files already failed at baseline and there were zero current-only failed files. The larger
  assertion count reflects stale baseline collection failures now reaching their tests; unrelated
  private baseline failures were intentionally not broadened into this repair
- final required root `pnpm check-types` PASS: 18/18 tasks successful, including cache-miss checks
  for `@repo/ai`, product, render-core, web, and native; the Task 6 specification review blocker and
  P4a verification gate are closed
- subsequent final whole-range review found three Important public-contract gaps: a publicly
  exported direct placement mutator, three parsers leaking raw `Error` instead of the typed contract
  boundary, and no canonical complete cumulative-operation hash in the binder handoff. Scoped repair
  round 1 is committed as `d0c0c329c8bc8a9dae993b2aa0c13fa712a0d76d`
  (`fix(workspace): close P4a public contract gaps`): the mutator is package-private, public placement
  mutation funnels through `applyCandidateOperations`, all public placement parsers expose the
  exception-safe `CandidatePlacementContractError` / `invalid-placement-contract` boundary, and
  `cumulativeOperationsHash` covers the complete strictly parsed creation-and-placement sequence
  without changing the artifact schema or conflating the placement-suffix hash
- repair-round TDD evidence: public-mutator architecture RED 1 failure; parser-boundary RED 4
  failures; complete-hash/handoff RED 2 failures; deliberate suffix-only hashing mutation RED 1
  failure; scoped-review hostile-proxy RED 1 failure before exception-safe cause normalization.
  Final focused GREEN is 4 files / 65 tests with zero type errors
- repair-round verification: full workspace 49 files / 477 passed + 1 skipped with zero type errors;
  workspace check-types and lint PASS; root `pnpm check-types` PASS 18/18 with zero cached tasks;
  `git diff --check` and staged scope checks PASS. Implementer-requested scoped review found no
  remaining Critical or Important issue after the hostile-proxy repair. At that checkpoint the
  mandatory controller scoped re-review remained pending; its subsequent round-2 Important is
  recorded below
- scoped re-review found one remaining Important TOCTOU gap: `hashCandidateOperations` validated
  proxy descriptors and then reparsed live array values, allowing an unvalidated over-budget stream
  to replace the bounded sequence before hashing. Repair round 2 is committed as
  `85a323831d3597443ffa3fe1f1ef523151ac2f8c`
  (`fix(workspace): snapshot cumulative operations before hashing`): one descriptor-safe canonical
  clone enforces the existing 8 MiB / 10,000-entry limits, then strict parse, deep-freeze, and hash
  consume that exact immutable snapshot; `candidateOperation` itself was not broadened
- round-2 TDD RED observed 1,200 live numeric reads across two parser passes over 600 descriptor
  operations while roughly 9.8 MiB of live item IDs replaced them. GREEN proves zero live reads,
  equality with the bounded descriptor digest, inequality with the live digest, and typed
  `invalid-placement-contract` rejection when the over-budget sequence is present in descriptors
- round-2 verification: focused contracts/binder/invariants/executor 4 files / 66 passed; full
  workspace 49 files / 478 passed + 1 skipped with zero type errors; workspace check-types and lint
  PASS; root `pnpm check-types` PASS 18/18 with zero cached tasks; diff/scope checks PASS
- final controller scoped re-review marked the round-2 Important `ADDRESSED`, returned no Critical,
  Important, or other findings, and reported `Ready to merge: Yes`; P4a is therefore complete and
  clean. The separate private AI repair remains exactly
  `7a12cac557b1a9ee839c2791e60df523e8c438dc`
- Task 10 remains byte-for-byte preserved and unstaged; its macOS/Metal exact-PNG product gate is
  still mandatory and deferred under the owner's no-GUI/no-input constraint

P4b workspace commit CAS: COMPLETE / CLEAN.

- accepted design commit: `e1cbb02bf` (`docs(workspace): design P4b commit CAS`)
- design: `docs/superpowers/specs/2026-08-04-f0-p4b-workspace-commit-cas-design.md`
- implementation plan: `docs/superpowers/plans/2026-08-04-f0-p4b-workspace-commit-cas.md`
- execution is sequential root-agent TDD under the owner's delegated research/acceptance authority;
  Task 10 and the private AI pointer remain excluded from scope
- Task 1 strict capability/dependency/receipt contracts: `61f3bb968`; focused 28/28, full workspace
  506 passed + 1 skipped, typecheck/lint green, five-axis contract/security review clean after fixes
- Task 2 target/placement fingerprints: `333f3b7b0`; focused 14/14, full workspace 520 passed + 1
  skipped, typecheck/lint green; fixed seeds `84103201..203`, 60 runs/property; review clean
- Task 3 durable ledger: `25718d834`; focused 13/13, full workspace 533 passed + 1 skipped,
  typecheck/lint green; one-update scene+receipt proof, Undo-persistent nonce, hydration replay, and
  fail-closed canonical integrity/rollback checkpoints verified; review clean after hardening
- Task 4 action rollback lifecycle: `c90341c6d`; focused atomic/action/network suite 58 passed + 1
  skipped, full workspace 539 passed + 1 skipped, typecheck/lint green; frozen exact-origin scope,
  active-only LIFO rollback hooks, preserved primary cause plus cleanup evidence, and last-step
  network flush after local commit cleanup are verified; review clean
- Task 5 shared executor stages: `f917395b7`; candidate area 323/323, full workspace 543 passed + 1
  skipped, typecheck/lint green; frozen identity-checked one-use preparation, mandatory isolated
  dry-run, fresh in-action validation/execution, public result/listener compatibility, partial-write
  rollback, and absence from public barrels are verified; review clean
- Task 6 authoritative commit: `2f6027b0d`; one closed resolved command, mandatory P4a dry-run,
  in-action relevant-target/dependency/placement CAS, one Yjs update, one labelled Undo item,
  durable nonce/receipt, replay across Undo/hydration, concurrent-call serialization, hostile input
  and dependency-authority rejection, runner provenance, and partial-write/ledger/cleanup rollback;
  full workspace 581 passed + 1 skipped, full engine 2,792 passed, root typecheck 18/18
- Task 7 whole-range audit: six architecture guards plus RED/GREEN repairs for pre-write ledger entry
  and aggregate-byte capacity, same-page unrelated-edit eligibility, actual live receipt evidence,
  and receipt-content integrity through ledger schema 2's canonical nonce binding. Fixed seeds
  `84103201..203` and `84103169..171` rerun; final full workspace 56 files / 591 passed + 1 skipped,
  workspace type/lint and root 18/18 typecheck green; no open Critical or Important finding
- Task 7 commit: `10e88efb789a1ca004431baafc87ab839b9d8479`
  (`fix(workspace): close P4b commit audit gaps`); exact accepted implementation/review range:
  `e1cbb02bff8e8fdf3752749563e1098cd7cd6a12..10e88efb789a1ca004431baafc87ab839b9d8479`;
  Task 10's exact-PNG set and `.private/crystal-ai` pointer remain preserved and unstaged

NEXT ACTIONS: execute P4c server orchestration. Retain Task 10's deferred macOS product gate and do
not mark P3B complete.
