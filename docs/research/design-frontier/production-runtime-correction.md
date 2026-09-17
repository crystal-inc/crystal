# Production runtime correction

This document records corrections to the executable implementation. The frozen
research artifacts remain historical inputs; their hashes are not rewritten to
make a later implementation appear compliant.

## Audit of the original algorithm

The starting points were [36: generation and streaming flow](36-algorithm-generation-streaming-flow.md),
[40: greenfield implementation design](40-greenfield-no-context-implementation-design.md),
[43: server core plan](43-design-agent-server-core-plan.md),
[44: decision durability](44-design-agent-decision-durability-rollback-plan.md),
the completion addendum, graph manifest and executable Excalidraw diagram.

The original controller's ordered CT-06/07/08 rules already support small tasks.
The later server plan weakened portfolio selection into an OR condition, and
made a full direction contract mandatory even for DIRECT. Those changes produced
unnecessary model calls. Separately, the classifier treated unspecified optional
dimensions or styling as ambiguity. Missing optional parameters may use explicit,
reversible defaults; ambiguity means competing interpretations of the requested
result. The correction is shared classification and strategy semantics, not a
literal prompt parser for “create rect”.

The audit also found missing B→C materialization, mismatched durable command
envelopes, incomplete failure settlement, preview terminalization incompatible
with later approval, and independently owned client submission/stream/projection
lifetimes. Existing isolated unit tests did not prove the production composition.

## One lifecycle and explicit ownership

```mermaid
flowchart TD
  UI[Document-owned composer] --> M[M: authenticated durable run]
  M --> A[A: context and permissions]
  A --> B[B: shared scope and risk classifier]
  B --> D[DIRECT: minimal PlanGraph]
  B --> H[HIERARCHICAL: direction and composition planning]
  D --> E[Isolated authoring and real checkpoint]
  H --> E
  E --> C[C: native proposal and measured validators]
  C --> R[Verified review and explicit approval]
  R --> W[Atomic authorized native commit]
  W --> O[Durable commit receipt observation]
  O --> T[M: terminal outcome and delivery]
  T --> V[Correct document and page displayed]
```

M owns admission, epochs, the durable command journal, outbox transitions and the
single terminal outcome. One capability policy drives both published commands
and admission. Unsupported commands are rejected before an accepted receipt.
Projection and the next execution obligation are persisted in one transaction.
Retries preserve command identity and exact approval bindings. Terminal status
and the last nonterminal phase are distinct; clients render the outcome first.

All model phases use the same durable provider lifecycle, including accounting,
schema and frame-identity checks, deadlines and cancellation. An authoring
envelope explicitly supplies every required identity, including runId. A model
must never infer identity from an opaque branch identifier. Invalid frames remain
quarantined and settle without canonical writes.

B owns an isolated draft and a real operation graph. DIRECT removes the separate
direction model call; it still uses the same compiler, graph, authority and native
validation. Complex composition retains hierarchical planning. Resume restores
the original request, graph, completed work, authoring lineage and exact semantic
checkpoint; it does not resample classification. STEER gets a fresh intent/branch
identity. Checkpoint bytes bind their authoritative logical page.

C materializes actual native operations, placement, measured validators and
review artifacts from B's verified authoring chain. Review publication is not an
approval. The authenticated approval command captures current permissions and
the exact candidate/evaluation/transaction/review. Manual requirements require
explicit evidence. A native commit rechecks authority and fences, then persists
the full receipt. COMMITTED requires durable comparison against that actual
receipt, not an optimistic UI response or fabricated validation evidence.

## Durable measured repair

C may issue a bounded repair only from an independently measured validator
diagnostic. The production contrast repair binds the original checkpoint,
authoring lineage, full measured program and exact text target. B creates a new
branch from those verified bytes and permits one uniform opaque text-color
change. C independently replays the full authoring chain and native checkpoint,
measures the change and re-runs the complete validator DAG before review.

Repair admission belongs to the durable journal and original run budget. Each
parent has one immutable attempt identity; concurrent retries restore it. The
original accepted deadline, generated-candidate count, provider attempts, output
bytes and cumulative known USD plus unresolved bounded liability constrain new
dispatch. Planning refreshes the remaining allowance after paid direction
planning; each provider work unit's reservation and permit use the same immutable
share. Unknown cost is not zero, and releasing a reservation does not erase spend.
Execution cancellation follows the outbox owner through C into B.

The earlier `runRepairPolicy` in-memory trace loop had no production callers and
has been removed. Its synthetic elapsed/cost totals were not execution authority.
`canRepair` and `assessRepairAttempt` retain the semantic rules for strict
improvement, measured target satisfaction, unchanged scope, no regression and no
oscillation. Budget/replay/cancellation evidence comes from actual durable
admission and PostgreSQL journal tests, replacing the historical offline-loop
example without changing the frozen research plans.

## Resource cost without weaker validation

The native proposal still performs independent replays. A private weak ownership
set recognizes only resource bundles produced by the validating codec after a
defensive copy and deep freeze. Reusing that immutable owner avoids repeated
cloning and hashing of the same font/image bytes. Unknown inputs and caller
copies are fully validated; tighter caller limits are still enforced. Hashes are
cached only for the verified immutable owner and do not retain unused bundles.

## Client, UI and visible completion

Sessions, transport and command delivery belong to the authenticated application
and the document. Closing a panel releases its view, not durable execution.
Background reconciliation cannot acquire view ownership. A projection target
requires the matching document, logical page and live graph; legacy checkpoints
without page authority stay off-scene.

The Agent dashboard creates a real draft and transfers its prompt through an
authenticated, document-bound launch owner. The editor uses its existing composer
and waits for actual restoration, policy and document readiness. Duplicate
submissions, late workspace creation after unmount/sign-out and failed starts
preserve truthful state. Example history, inactive model/source selectors and
auto-approve placeholders are removed.

Review UI verifies artifact identity, schema, length and digest before presenting
the proposal or enabling approval. The commit event and snapshot carry matching
page authority. The canonical handoff distinguishes persistence from display:
the latter requires the correct native document/page/head, loaded referenced
resources and an actual presented full frame. An IPC acknowledgement or offscreen
render is not proof that the user saw the result.

## Composed scope and verification

The production policy exposes the capabilities actually composed: greenfield
SUGGEST/DRAFT, one candidate and no external-reference copying. Complex prompts
may use hierarchical planning for that one candidate. Portfolio, delegated writes,
partial acceptance and rollback are not advertised without their corresponding
production executors and presentation authority.

Required verification covers controller rules and model-call count; invalid frame
identity; real compiler/materializer and native authority; grant revocation;
approval replay and atomic outbox failure; pause/resume/cancel; disconnected and
terminal delivery; cross-document/page projection; launch ownership; verified
review; and actual native presented completion. Build, lint, types and full tests
are separate gates. This architecture document is not a substitute for recorded
live end-to-end results.
