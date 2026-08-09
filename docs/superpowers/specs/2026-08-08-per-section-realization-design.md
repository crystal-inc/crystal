# Per-section realization — design

**Date:** 2026-08-08  
**Depends on:** `2026-08-08-product-generation-path-design.md` and the completed
`2026-08-08-direction-planner.md` plan.  
**Produces for:** `2026-08-08-gate-repair-edge.md` and `2026-08-08-layout-solver.md`.

---

## 1. Scope

This slice turns one member of a sealed `DirectionSetV1` into one canonical `DesignProgramV1` and a
successful compiler result by realizing small section fragments under one frozen plan and one shared
design-language contract.

The slice owns:

- an explicit one-screen section plan paired with every direction;
- one strict model-authored section-fragment contract;
- deterministic per-section token and additive program-bound allocations;
- a bounded section-generation fan-out;
- local parse, integrity, bound, capability, and compiler validation before a section is accepted;
- deterministic composition in plan order and one final compile;
- detailed, section-attributed failures that the next repair plan can consume.

It does not own:

- a source-repair or gate-repair retry;
- layout solving or geometry correction;
- Tier A, Tier B, copy-risk, render, placement, candidate presentation, or workspace mutation;
- multi-screen flows;
- any aesthetic score or claim about quality;
- changes to the frozen A0/A1 research arms.

The product representation remains `design-program-v1`. No second representation or conversion path
is introduced.

---

## 2. Reconciliation of the two section constraints

The product spec says to generate and validate each section before the next. The still-authoritative
engineering spec rejects “one model call per section in a sequential loop.” Both constraints are
kept.

The server freezes the full section plan first, then runs a bounded worker pool. One work item owns a
complete `generate -> parse -> validate -> compile` sequence, and a worker does not take another item
until that sequence settles. Independent workers may run concurrently. Therefore no unvalidated
fragment enters composition and no section observes or extends a sibling's model output, while wall
latency does not become the sum of every section call.

All scheduled sections settle and are recorded. A failure prevents the program outcome but does not
cancel already budgeted siblings. This gives the next repair stage complete local diagnostics without
an unbounded retry or an incoherent partial program.

---

## 3. Alternatives considered

### 3.1 Chosen: extend the direction member with a small section plan

Each direction already owns the structure-first planning result and its one design-language contract.
Pairing a `SectionPlanV1` there freezes section order and responsibility before any realization is
paid for. The direction-set hash binds the direction, language, and section plan together.

### 3.2 Rejected: a second model call that decomposes the selected direction

This creates a second structure authority, another provider policy, another failure boundary, and
another paid call. It provides no information the structure-first planner should not already produce.

### 3.3 Rejected: derive sections from `informationArchitecture`

`informationArchitecture` is a list of bounded design principles, not a section manifest. Existing
valid fixtures contain statements such as “One primary column,” and the contract permits an empty
list. Reinterpreting it would silently change a public contract and still fail to produce stable
section identities.

### 3.4 Rejected: monolithic screen output or a sequential section loop

A monolithic output preserves the structured-output field-count cliff this slice exists to avoid. A
single sequential loop avoids the cliff but needlessly sums provider latency and is explicitly listed
among the engineering ideas not to recover.

---

## 4. Planning contract

`DirectionSetMemberV1` gains a required `sectionPlan`:

```ts
interface SectionPlanV1 {
  readonly schemaVersion: 1
  readonly screen: {
    readonly id: string
    readonly name: string
    readonly intent: string
  }
  readonly sharedRequirementRefs: readonly string[]
  readonly sections: readonly SectionPlanEntryV1[]
}

interface SectionPlanEntryV1 {
  readonly id: string
  readonly role: string
  readonly intent: string
  readonly requirementRefs: readonly string[]
}
```

Screen and section ids use `StableCodeSchema`. A plan contains 1–12 sections, section ids are unique,
and no section id equals the screen id. Names, roles, and intents are bounded prose, not serialized
trees. The plan contains no viewport, coordinate, node, paint, type, spacing, or effect field.

The direction planner request gains normalized `GenerationRequirementV1[]`. Requirement prose travels
in the user-data message, never in the system-instruction channel. Before a set is sealed:

- every requirement ref in the plan must name a supplied requirement;
- refs within one list must be unique;
- every `required: true` requirement must occur in `sharedRequirementRefs` or at least one section;
- a requirement may occur in more than one section when it genuinely crosses section boundaries.

Shared refs are sent to every section call. Section refs are sent only to that section. The validator
checks reference coverage, not whether model prose semantically satisfies a requirement.

`SectionPlanV1` has no second hash. It is already inside the canonical body covered by
`DirectionSetV1.setHash`; a per-plan digest would create two integrity authorities for the same bytes.

---

## 5. Section-fragment contract

The model returns only the bytes it owns:

```ts
interface DesignProgramSectionV1 {
  readonly schemaVersion: 1
  readonly root: DesignContainerNodeV1
  readonly declaredStates: readonly DesignDeclaredStateV1[]
  readonly decisions: readonly DesignDecisionRecordV1[]
}
```

It does not echo task, direction, set, plan, screen, language, viewport, policy, or usage identity.
Those values are server-owned and attached to the recorded outcome after validation.

The section boundary adds these rules above the ordinary `DesignProgramV1` rules:

- `root.base.id` equals the planned section id and the root has at least one child;
- every descendant node id starts with `<section-id>/`;
- every declared-state and decision id starts with `<section-id>/`;
- every declared state is scoped inside the section subtree;
- every decision has `scope.kind === 'subtree'` inside the section; a section may not redefine the
  shared language;
- every decision requirement ref is authorized by the section's shared plus local refs;
- every decision evidence ref names supplied evidence;
- interactions and references resolve inside the section or to the one planned screen.

The adapter's first traversal of provider `response.object` is `parseBoundedArtifact` with the strict
section schema. No raw-provider object is handed to zod or an ad-hoc walker first.

---

## 6. Server-owned screen shell

The model never emits the composition root. The server creates one neutral root whose id is
`<screen-id>/root`, whose children are the validated section roots in plan order, and whose only
structural assertion is vertical flow. It uses:

- fill width, hug height, flow placement;
- visible opacity 1;
- no fills, strokes, effects, radii, interactions, or decision refs;
- zero pixel gap and padding;
- `main` accessibility role;
- no clipping.

This wrapper adds no content or decorative treatment. It is necessary to represent one screen with
several section subtrees and is not the layout solver. The later solver owns resolved geometry; this
slice only preserves the plan's grouping and order.

The viewport is host-authored input. It is neither inferred from task prose nor chosen by the model.
Responsive variants are empty in this single-screen milestone.

The composer concatenates local states and decisions in section-plan order, inserts the shared
language contract once, and validates the complete result with `parseDesignProgram` before compiling
it.

---

## 7. Local validation and budgets

Each section is wrapped in the exact same neutral screen shell it will occupy, then checked with the
existing design-program validator and `compileDesignProgram`. This reuses the canonical integrity,
capability, design-discipline, authorized-material, and lowering boundaries rather than creating a
weaker fragment compiler.

Before provider calls, the orchestrator resolves the capability profile and allocates the additive
program ceilings by section ordinal:

- nodes: the lower of `total-nodes` and `nodes-per-screen`, after reserving one screen root;
- total text bytes;
- declared states;
- decision records;
- output tokens.

For a ceiling `C` and `N` sections, every section receives `floor(C / N)` plus one for the first
`C mod N` ordinals. Output-token allocations are additionally capped by the per-section ceiling.
This makes the sum of allocations no greater than the frozen whole-program budget. Non-additive
bounds remain the existing resolved bounds and are checked by the canonical validator.

The plan's section count must also fit the root's `children-per-container` ceiling and the node budget
after the reserved wrapper. A zero allocation is a typed local budget exhaustion, not permission to
skip validation.

---

## 8. Realization policy and provider boundary

`SectionRealizationPolicyV1` freezes:

- provider and measured model identity;
- optional temperature, absent by default;
- prompt version;
- maximum section count;
- maximum parallel section calls;
- per-section and total output-token ceilings;
- per-section and total wall-deadline ceilings;
- a canonical derived policy hash.

Token counts are positive safe integers. Deadline values are positive safe integers no greater than
`2_147_483_647`, the JavaScript timer ceiling. Parallelism is between 1 and the maximum section count.
The generation policy, provider port, measured catalogue entry, and section policy must agree before
the first paid call.

The LLM adapter performs one `generateObject` call for one section. It uses the existing frozen
instruction registry and `assembleGenerationRequest`; trusted context and the section assignment are
serialized into the user message, while untrusted evidence remains wrapped. It classifies structured
output failures using the closed `failureKind` family and never retries.

A catalogue preflight is performed once per batch, not once per section.

---

## 9. Outcomes and failure handling

Every section result records:

- section id and ordinal;
- server-derived fragment hash when parsing succeeded;
- exact usage and structured-output mode when supplied;
- either the validated fragment or a closed failure reason plus detailed diagnostics.

Failure reasons distinguish policy mismatch, unavailable model/capability, budget exhaustion,
deadline, provider failure, structured-output failure, invalid section shape, local program
validation, and local compiler failure.

The batch returns a program only if every planned section is locally valid and the composed program
parses and compiles. Otherwise it returns all section outcomes in plan order and a batch failure. It
never returns a partial `DesignProgramV1`, never mutates the workspace, and never retries. Compiler
diagnostics remain structured and complete; they are not reduced to pass/fail text because the next
plan wires detailed findings into repair.

Completion order is observational only. Composition, traces, hashes, and failure arrays are always in
section-plan order.

---

## 10. Testing

The test suite is offline and provider-injected.

Contract and property tests cover strictness, bounds, uniqueness, requirement coverage, namespace
isolation, hash binding, deterministic allocation, and plan-order composition. Mutations must prove
that removing each boundary breaks the intended assertion.

Adapter tests cover one provider call per section, one catalogue read per batch, instruction/data
separation, raw-response bounded parsing, catalogue and policy mismatch, timer ceilings, all closed
structured-output failure kinds, and no retry.

The integration test starts with a sealed direction set plus a provider double, realizes at least
three sections with deliberately reversed completion order, and proves that:

- no more than the policy's concurrency limit is in flight;
- every section is locally compiled before its worker accepts another item;
- the final program and compiler operations follow plan order, not completion order;
- a malformed one-section response yields section-attributed detailed diagnostics and no partial
  program;
- full token allocations never exceed the total ceiling;
- a valid batch produces one canonical `DesignProgramV1` and a successful compiler result without
  network or workspace mutation.

The live Moonshot smoke remains one manual gate after the offline slice is closed. It is one batch,
no retries, with temperature omitted and credentials kept outside every repository.

---

## 11. Exit condition

This slice is complete when one selected, hashed direction member can be realized through an injected
provider into a canonical one-screen `DesignProgramV1` and compiler result, with section-local
diagnostics and bounded concurrency, while the full server test suite, explicit typecheck, and lint
are clean.

