# Workspace architecture

This package owns the canonical document mutation boundary. The rules below are
product invariants, not a migration plan: Glaze is pre-production and has one
current implementation only.

## Ownership model

- `WorkspaceActionRunner` is the only public entry point for a labeled logical
  document action. It serializes top-level actions and creates one callback-scoped
  `WorkspaceMutationContext`.
- `WorkspaceMutationContext` is the only public capability that can change the
  canonical `WorkspaceDoc`. It cannot be retained or used after its callback and
  cannot begin another user action.
- `LocalScene` is an effective read model. Every ephemeral writer receives an
  `OwnedLocalScene` from `forOwner(owner)`; an owner can release only its own
  projection. Root teardown may release all owners.
- `LiveEditSession` owns preview/commit/cancel for a single continuous edit.
  Preview writes only to its owned projection. Commit runs one final semantic
  command through `WorkspaceActionRunner`; cancel never touches the document.
- `SceneGeometryProjection` is the only production coordinator for derived
  geometry. Its stages are pure and ordered, and it applies one immutable patch
  plan to an owned projection. It never authors user state.
- Imports build and validate detached staging data, then commit once through the
  mutation context. Plugins submit neutral operations to the same boundary.

## Writer inventory and cutover

| Current writer family | Classification | Canonical owner / cutover |
| --- | --- | --- |
| `WorkspaceDoc.atomic` and `attachAtomic` | Existing command primitive | Encapsulate behind `WorkspaceActionRunner`; remove production call sites outside the runner. |
| Web operation modules, page hooks, variable hooks, layer drag, text editing, plugin operation commit | Command owners today | Route each logical command through `WorkspaceMutationContext` in Task 3.3/3.11. No compatibility facade remains. |
| Direct Yjs `set`/`delete` inside document, scene-graph, variable, text, and undo internals | Storage implementation | Keep private below the mutation capability; reject any UI, renderer, plugin, or import call site. |
| `LocalScene` public `addNode`, `override`, `reparent`, `reorder`, `hide`, `clear`, global enabled flag | Preview-only state with ambient authority | Replace with owner-bound mutation methods in Task 3.2; move every producer atomically and delete unowned/global mutation. |
| Generic `LiveEditSession` plus node and document-state projections | Lifecycle owner plus domain-specific preview/commit policies | Node edits use owner-bound `NodeLiveEditSession`; variable and text projections land in Tasks 3.6/3.7; document-state canvas preferences move to local state in Task 3.10. |
| `AutoLayoutSystem`, `BoundsFitSystem`, `ConstraintsSystem`, `TextAutoResizeSystem` | Competing derived-state writers | Turn into pure stages owned by `SceneGeometryProjection`, then delete production registration in Task 3.8. |
| Import parsing/building | External-import staging | Keep detached and side-effect-free; one validated final commit through the mutation context in Phase 5. |
| Canvas background and grid visibility in `WorkspaceDoc` | View preference incorrectly shared | Move to local `canvasPreferences` and delete shared fields in Task 3.10; no migration reader. |
| Spikes, benches, and explicit test harnesses | Non-production harness | May construct low-level state only when unreachable from product builds and clearly named as a harness. |

## Geometry projection order

The single projection evaluates a snapshot in this order:

1. bottom-up intrinsic measurement;
2. top-down arrangement;
3. auto-layout participation and sizing;
4. group bounds and constraints;
5. auto-fit policy;
6. text intrinsic size and auto-resize;
7. one diff/patch plan.

Repeated projection of an unchanged effective scene must be idempotent. Cycles or
non-convergence return bounded typed diagnostics; a previous frame is never used
as an undocumented fallback.

## Group and layout oracles

These fixtures are based on current upstream behavior checked on 2026-07-15:

- A Figma group is a collection/folder, always fitted to its children, with no
  owned fill, stroke, corner, or dimensions. Compatible appearance edits made to
  a selected group are child edits. Opacity, blend mode, and effects remain
  group-level compositing properties.
- Figma group constraints are represented on the children. A group in a regular
  frame therefore resolves resize behavior through its child constraints.
- A child participating in Figma auto layout uses Fixed, Fill, or (where the node
  supports intrinsic sizing) Hug. For a group treated as a transparent child
  container in Glaze, Fixed and Fill are supported; Hug is redundant because its
  natural group bounds already fit children. Fill scales child widths and gaps by
  the same ratio.
- `Ignore auto layout` removes the child from flow and makes it behave like a
  regular-frame child again, including constraints.
- Penpot converts a group/selection to a board when Flex Layout is added. Its
  model supports fixed/fit container sizing and static/absolute child positioning.
  This is an interoperability oracle, not a reason to add a second Glaze layout
  model.

Primary sources:

- [Figma GroupNode](https://developers.figma.com/docs/plugins/api/GroupNode/)
- [Figma groups and frames](https://help.figma.com/hc/en-us/articles/15297425105303-Explore-design-files)
- [Figma auto layout](https://help.figma.com/hc/en-us/articles/360040451373-Explore-auto-layout-properties)
- [Penpot flexible layouts](https://help.penpot.app/user-guide/designing/flexible-layouts/)
- [Penpot layers and constraints](https://help.penpot.app/user-guide/layer-basics/)

## Enforcement

Architecture tests enumerate the approved low-level writers and production
geometry registrations. Any new direct writer must fail the test and be routed
through the existing owner. After every task, review the complete diff for
compatibility readers, migrations, fallbacks, temporary adapters, duplicated
owners, stale vocabulary, and responsibilities in the wrong package.

// TODO: Add collaboration transport at the document-sync seam after its authenticated protocol and server are approved.
