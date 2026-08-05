# Component instance property overrides — what these tests check

Plain-language companion to the specs in this folder. The code is the contract;
this file exists so you can tell what is covered, and what a failure means,
without reading five spec files.

## The behaviour under test

A component instance shows the appearance of its main component until someone
edits it. Each collection — **fills**, **strokes**, **effects** — is
independently either *inherited* or *overridden*:

```
if the instance has its own collection:  show that
otherwise:                               show the main component's, live
```

Two rules make this harder than it looks, and most of the suite exists for them:

1. **Override presence is not value equality.** An instance whose fills happen
   to match the main component is not the same as one that never overrode them.
   The first keeps its own fills forever; the second keeps following the
   component. Nothing in the UI shows which is which — only later behaviour
   does, which is why so many tests end with "now change the main component".

2. **An edit overrides the whole collection.** Change one fill and the instance
   captures *all* of its fills at that moment. A later change to a fill you
   never touched no longer reaches it.

## The fixture

Every test starts from the `component-instance-property-overrides` scenario:

| | |
|---|---|
| `Main Component` | the component set; `Default` is the variant inside it, and the variant is what carries the appearance |
| `Instance A/B/C` | three instances, all inheriting everything at the start |
| `History Sentinel` | a plain rectangle, used when a test needs an unrelated document change to undo |

The variant starts with two of each: fills (red, then white at 20%), strokes
(black 1px, gray 2px), effects (drop shadow, layer blur). Two items per
collection is deliberate — it is what lets a test prove that editing one item
captured the other one too.

## How a test runs

Every `it(...)` is independent and resets the scenario first, so cases can be
read and run in any order:

1. reset the scenario, open the panels
2. set up the case through the UI — select a layer, edit inspector fields
3. do the thing under test
4. select each layer and read its **complete** collection back from the
   inspector

Reads compare the whole collection, not just the field that was edited. That is
the only way to catch "the override captured item 1 but let item 2 keep
updating".

Nothing reads scene state or an internal override flag. Override presence is
always proven *indirectly*, by changing the main component afterwards and seeing
who follows.

## The contracts

### Propagation — who follows the main component

| | |
|---|---|
| **CMP-OVR-001** | Change the main fills. All three inheriting instances show the new fills. |
| **CMP-OVR-002** | Override B's strokes, then change the main strokes. A and C follow, B keeps its own — and editing B did not alter the main component. |
| **CMP-OVR-003** | Give A and B different effects, then change the main effects. Only C, which never overrode, follows. |

### Presence — an override, once created, stays

| | |
|---|---|
| **CMP-OVR-004** | Set an inherited collection to the value it already shows. Nothing happens: no override, and Undo reverses the *earlier* unrelated change instead — proving the no-op never reached the document. Then a main change still propagates. |
| **CMP-OVR-005** | Override A's strokes, then manually type the main component's values back. It looks identical, but the override is still there: a later main change does not reach it. |
| **CMP-OVR-006** | Change the main effects to match A's override exactly, then change them again. The moment of equality did not dissolve the override. |

### Whole collections and independence

| | |
|---|---|
| **CMP-OVR-007** | Edit only fill 1 on A. A later main change to fill 2 does not reach it — the override captured both. |
| **CMP-OVR-008** | Add a stroke to the main component. The inheriting instance gains it; the overridden one does not. |
| **CMP-OVR-009** | Remove an effect from the main component. The inheriting instance loses it; the overridden one keeps its full collection. |
| **CMP-OVR-010** | Override only A's fills, then change all three main collections. A keeps its fills and still receives the new strokes and effects. |

### Lifecycle and history

| | |
|---|---|
| **CMP-OVR-011** | A new instance created after A was overridden starts clean: it takes the current main values and keeps following later ones. |
| **CMP-OVR-012** | Duplicating an overridden instance copies the override. Editing the duplicate afterwards leaves the original alone — they do not share state. |
| **CMP-OVR-013** | Undo removes the override itself, not just its value: the instance goes back to following the main component. Redo restores both. |

### Rendering — what is actually on the canvas

The cases above read the inspector, which describes the **model**. A renderer
can leave the model, the accessibility tree, the selection outline and every
inspector field correct while the node's pixels are missing entirely — and the
whole suite still passes. That happened: an instance carrying a background blur
rendered as an empty hole and thirteen green tests walked straight past it.

These cases sample the canvas itself. They compare rendered nodes against **each
other** rather than against fixed colours, so they survive antialiasing, colour
management and device pixel ratios — none of which are the contract.

| | |
|---|---|
| **CMP-OVR-R01** | An inheriting instance renders what the main component renders. Override it and the two visibly diverge, while the main component is untouched. |
| **CMP-OVR-R02** | Change the main component's fill: the component itself repaints, and its inheriting instances land on the same appearance. |
| **CMP-OVR-R03** | An instance whose effects override includes a background blur still renders its body. |
| **CMP-OVR-R04** | The same for the main component when its own effects include one. |
| **CMP-OVR-R05** | A main-component *effect* change reaches the canvas — sampled outside the node's box, where a drop shadow falls, because an opaque fill hides any change at the centre. |

## When one fails

- **A propagation or presence case** — the model rule broke. The failure names
  the layer, the collection, the row, the field, and both values.
- **A rendering case** — the model is probably fine and the renderer is not.
  `rendered nothing: got rgba(250,250,250,255), which is the bare canvas` means
  the node exists and paints no pixels.
- **A timeout** — the suite's ceiling is one shared constant
  (`E2E_TEST_TIMEOUT_MS`), sized well above the slowest real case. A test that
  hits it is stuck, not slow.

## Running them

```sh
pnpm e2e:web --suite components
pnpm e2e:macos --suite components --profile mac2
```

Both targets run the same specs; platform differences live in the harness.

Native runs drive the **real cursor and scroll wheel** at screen coordinates, so
anything on top of the app window — a picture-in-picture video, a screenshot
tool — swallows the input and the run fails for reasons that have nothing to do
with the product. Leave the machine alone while one is going, and keep it
plugged in: a 15-minute Metal run on battery has put this laptop to sleep
mid-suite.
