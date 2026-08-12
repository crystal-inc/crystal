# Component instance property overrides — what these tests check

Plain-language companion to the specs in this folder. The code is the contract;
this file exists so you can tell what is covered, and what a failure means,
without reading five spec files.

## The behaviour under test

A component instance shows the appearance of its main component until someone
edits it. Each collection — **fills**, **strokes**, **effects** — is
independently either _inherited_ or _overridden_:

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
   captures _all_ of its fills at that moment. A later change to a fill you
   never touched no longer reaches it.

## The fixture

Every test starts from the `component-instance-property-overrides` scenario:

|                    |                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `Main Component`   | the component set; `Default` and `Compact` are corresponding variants with different sizes |
| `Instance A/B/C`   | three instances, all inheriting everything at the start                                    |
| `History Sentinel` | a plain rectangle, used when a test needs an unrelated document change to undo             |

The variant starts with two of each: fills (red, then white at 20%), strokes
(black 1px, gray 2px), effects (drop shadow, layer blur). Two items per
collection is deliberate — it is what lets a test prove that editing one item
captured the other one too.

Both variants also contain a `Content` frame with a nested `Caption`. Their
names and concrete node ids differ between variants, but their stable logical
layer identities match. That makes the fixture capable of proving that an
instance-descendant override follows the same logical layer through a variant
switch without teaching the test about internal ids.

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
always proven _indirectly_, by changing the main component afterwards and seeing
who follows. Descendant cases select through the visible canvas and assert the
Inspector/menu state exposed to a user.

## The contracts

Every case is listed with what it checks in the
[E2E catalogue](../../../README.md#editor--components--instance-property-overrides).
Kept there rather than here so there is one list to update, not two that can
disagree.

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
pnpm e2e:macos --spec specs/editor/components/instance-property-overrides/instance-descendant-editing.e2e.ts --profile embedded
```

Both targets run the same specs; platform differences live in the harness.

Native runs drive the **real cursor and scroll wheel** at screen coordinates, so
anything on top of the app window — a picture-in-picture video, a screenshot
tool — swallows the input and the run fails for reasons that have nothing to do
with the product. Leave the machine alone while one is going, and keep it
plugged in: a 15-minute Metal run on battery has put this laptop to sleep
mid-suite.
