# E2E catalogue — every test and what it checks

One line per test, in plain language, describing the **product rule** it holds —
not how it is driven. Read it as logic: if a description sounds wrong, the test
is wrong, and that is the point of keeping this list.

Keep it current. A new `it(...)` without a line here is a rule nobody can review
without reading the code.

Deeper background for a group lives in a README beside its specs — currently
[`editor/components/instance-property-overrides`](editor/components/instance-property-overrides/README.md).

---

## editor / agent — durable design turns (web)

The auth stack serves a deterministic agent model on loopback. The test drives the real session,
event stream, document writes and realtime canvas without an external model.

| test                                                                                      | what it checks                                                                                                                          |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENT-TURN-001 — streams a design and undoes its layers after reload and in another tab` | the turn writes editable layers; after reload, Undo removes the turn's writes in both open tabs and the other tab loses the Undo action |

## editor / creation — making a shape

The shared runner defines a 12-case creation matrix for ordinary shapes and
containers: click and drag creation, resulting geometry, selection, naming,
tool reset, and undo. Each matching spec runs its assigned cases from
`creation.contracts.ts`. Frame is separate because its click size is
session-sticky rather than responsive.

| test                              | what it checks                                                             |
| --------------------------------- | -------------------------------------------------------------------------- |
| `CMN-CREATE-001 — Rectangle`      | the full creation contract for a rectangle                                 |
| `CMN-CREATE-002 — Ellipse`        | the same contract for an ellipse                                           |
| `CMN-CREATE-002 — Arrow — <case>` | the linear-segment contract for an arrow, one case per label               |
| `CMN-CREATE-002 — Line — <case>`  | the same for a line                                                        |
| `CMN-CREATE-003 — Polygon`        | the contract for a polygon                                                 |
| `CMN-CREATE-004 — Star`           | the contract for a star                                                    |
| `CMN-CREATE-006 — Section`        | the contract for a section, whose discrete click does not capture siblings |
| `CMN-CREATE-007 — Slice`          | the contract for a slice, whose interior is click-through                  |

Frame has its own sticky-size creation contract:

| test                                                                                         | what it checks                                                         |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `CMN-CREATE-005 — a fresh click creates the baseline 100 × 100 frame`                        | a frame click starts at the session baseline size                      |
| `FRAME-DEF-001 — a preset size survives deselection and becomes the next click-created size` | a chosen frame size remains the click default after clearing selection |

Frame also has a held-pointer capture journey, on the two profiles that observe
the document itself — web and macOS embedded:

| test                                                                                  | what it checks                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FRAME-CAPTURE-001 — held pixels reveal content before one-step hierarchy settlement` | a held frame stays transparent over visible content, then reveals its fill, captures the child in Layers, and restores the exact hierarchy through undo and redo                                    |
| `FRAME-CAPTURE-002 — <target> paints identically in the first settled frame`          | run once for a component and once for an instance: what the held frame covered is still painted the frame after release, and stays painted through opening the inspector and selecting it in Layers |

### Native pointer gates (explicit-only, not part of `full`)

These verify the test infrastructure itself — that a real macOS pointer reaches
the app — rather than product behaviour.

| test                                                                                   | what it checks                                                |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `delivers a trusted primary pointer stream to WKWebView`                               | native pointer events arrive in the web view as trusted input |
| `delivers a trusted click to the shapes toolbar control`                               | such a click actually operates a real control                 |
| `delivers trusted captured drag events while Shift is held`                            | modifier state survives a captured drag                       |
| `creates one rectangle by trusted captured native click`                               | the delivery path produces exactly one node, not zero or two  |
| `cheap-resets the same boot and creates one rectangle by trusted captured native drag` | the cheap reset leaves a state clean enough to create again   |

---

## editor / auto-layout — current Flex contract

Twelve independently reset flows cover the current Auto Layout contract on both
`web-chromium` and `macos-embedded`. Each flow groups related transitions so the
suite keeps runtime short while every normative row still owns one executable
`evidence(...)` observation. Row spacing, canvas stacking, stroke inclusion and
text-baseline alignment are hidden from the panel for now; their rows are held
by engine and renderer tests instead.

| test                                                              | what it checks                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `F1 — create, wrap, and insert`                                   | creating and toggling Auto Layout, inserting a freshly drawn child, visibility and absolute participation preserve the expected hierarchy and geometry                                                                                                                                                                                                |
| `F2 — structure, clipboard, and persistence`                      | structural edits, copy/paste, undo/redo and reload retain canonical Flex state without duplicating or reordering children                                                                                                                                                                                                                             |
| `F3 — axes, alignment, and spacing`                               | direction, physical alignment, a Fixed gap or Auto spacing (Between / Around / Evenly), padding and gap controls produce the same settled positions before and after axis changes                                                                                                                                                                     |
| `F4 — sizing and layout box`                                      | Fixed, Hug, Fill, min/max bounds, asymmetric padding and stroke inclusion resolve to finite deterministic layout boxes                                                                                                                                                                                                                                |
| `F5 — responsive canvas behavior`                                 | resizing, wrapping, overflow, absolute children and live insertion update paint, hit testing and child placement together                                                                                                                                                                                                                             |
| `F5b — responsive paint, transform, stacking, and reparenting`    | transforms, default last-on-top stacking, clipping and reparenting preserve paint and semantic geometry through undo and reload                                                                                                                                                                                                                       |
| `F5b scale — the Scale tool scales Auto Layout lengths` (skipped) | with the Scale tool (K), a corner drag halves the frame, its gap, padding and subtree in one undo step, and survives reload — skipped until the tool exists                                                                                                                                                                                           |
| `F6 — text and nested reflow`                                     | auto-width, auto-height and fixed text edits remeasure nested Hug/Fill layouts and settle identically on web and native                                                                                                                                                                                                                               |
| `F7 — component and instance authority`                           | components and instances participate in Auto Layout while main-component authority and occurrence geometry remain intact                                                                                                                                                                                                                              |
| `F8 — tokens and modes`                                           | binding, editing, switching and removing layout Tokens reflow once and remain one coherent history operation                                                                                                                                                                                                                                          |
| `F9 — atomic multi-selection`                                     | mixed selections expose honest mixed values and apply shared container and child edits atomically to every compatible target                                                                                                                                                                                                                          |
| `F10 — canvas spacing handles`                                    | dragging a padding or gap knob on the canvas edits that spacing live (Shift snaps to tens, Alt mirrors the opposite side, Alt+Shift edits all four), Escape restores, one drag is one undo, clicking a knob opens a value field that Enter or a canvas press commits and Escape cancels, Auto gaps offer no knob, and hovering a gap reveals its band |
| `F11 — panel spacing, alignment, sizing and live reflow`          | typing Auto in Gap spreads children and Fixed restores them (also for several frames at once), Auto alignment offers only cross-axis choices and keeps the main axis, Hug and Fill show and fit, Fill is withheld where it cannot apply, and resizing a wrapping frame or a grouped child reflows its siblings while the pointer is still held        |

---

## editor / creation / text — typography defaults

Text carries typography from one creation to the next. The suite is large
because "what should the next text look like" has many sources: the last thing
you selected, the last thing you typed, a variable, a paste, another session.

### Creation

| test                                                                                     | what it checks                                                                                    |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `CMN-CREATE-TEXT + TXT-DEF-001 — creates baseline auto-sized text from a top-left click` | a click makes auto-sized text with the baseline typography                                        |
| `TXT-DEF-034 — click and drag share typography but retain independent geometry modes`    | drag-created text is fixed-size and click-created auto-sized, while both inherit the same styling |

### What gets captured as the next default

| test                                                                                                  | what it checks                                                                                      |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `TXT-DEF-003 + TXT-DEF-036 — captures unchanged text and preserves it across a direct page switch`    | selecting text captures its style even without editing, and switching pages does not lose it        |
| `TXT-DEF-002 range + TXT-DEF-017 — a backward uniform range survives a later mixed whole-node source` | a uniform selection made backwards captures normally, and a later ambiguous one cannot overwrite it |
| `TXT-DEF-002 — a collapsed cursor in the middle resolves the character to its left`                   | a caret with no selection takes the style of the character before it                                |
| `TXT-DEF-002 — text offset zero resolves the first character to its right`                            | at the very start there is nothing to the left, so it takes the character after                     |
| `TXT-DEF-002 — the beginning of a later logical line resolves that line, not the previous newline`    | a caret at a line start takes that line's style, not the line break before it                       |
| `TXT-DEF-005 — an empty new text captures its current stored typing style`                            | empty text still has a style — what you would type — and that is what is captured                   |
| `TXT-DEF-005 — deleting all content keeps the current stored marks as the next default`               | emptying text does not reset typography to the baseline                                             |
| `TXT-DEF-007 — a local style edit and typing are captured before a tool switch`                       | leaving the text tool captures what you just did, rather than the state on entry                    |
| `TXT-DEF-008 + TXT-DEF-021 — direct A-to-B editing replaces the complete snapshot instead of merging` | moving between two differently styled texts takes the second wholesale; fields are not mixed        |

### Selections that must NOT become the default

| test                                                                                 | what it checks                                                               |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `TXT-DEF-004 + TXT-DEF-037 — selection is captured before its source is deleted`     | deleting the text you captured from does not take the captured style with it |
| `TXT-DEF-006 — equal text nodes in a multi-selection capture one common snapshot`    | selecting several identical texts captures once, not repeatedly              |
| `TXT-DEF-010 — a mixed editor range cannot overwrite a seeded snapshot`              | a selection spanning two styles is ambiguous, so it captures nothing         |
| `TXT-DEF-011 — a mixed whole-editor selection cannot overwrite a seeded snapshot`    | the same when the ambiguous selection is the entire editor                   |
| `TXT-DEF-012 — a mixed whole text node on canvas cannot overwrite a seeded snapshot` | the same when the node is selected on canvas rather than in the editor       |
| `TXT-DEF-013 + TXT-DEF-014 — a valid source survives a later mixed select-all`       | a good capture is not undone by a later ambiguous one                        |
| `TXT-DEF-024 — one mixed field rejects the complete snapshot`                        | ambiguity in a single field rejects the whole capture — no partial merge     |
| `TXT-DEF-016 — a non-text-only selection leaves text properties unchanged`           | selecting shapes does not disturb text defaults                              |
| `TXT-DEF-038 — a text plus non-text selection ignores the non-text node`             | a mixed selection still captures from the text in it                         |

### Values and units

| test                                                                         | what it checks                                              |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `TXT-DEF-022 — preserves <property> <input> with its unit`                   | a value keeps the unit it was entered in, per property      |
| `TXT-DEF-022 — captures horizontal center and vertical middle independently` | the two alignment axes are captured separately              |
| `TXT-DEF-022 — captures horizontal right and vertical top independently`     | the same for the opposite pair                              |
| `TXT-DEF-023 — canonicalizes font size <input> to <expected>`                | equivalent font-size spellings settle to one canonical form |

### Tokens

| test                                                                                 | what it checks                                                                                                       |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `TXT-DEF-025 — resolves one uniform token source and creates raw properties`         | text bound to a Token creates from the Token's resolved value                                                        |
| `TXT-DEF-026 — treats a fixture as mixed provenance even when resolved values match` | two runs whose numbers agree but whose sources differ are still mixed, so creation does not adopt a value nobody set |
| `TXT-DEF-027 — an unresolvable token preserves the previous complete snapshot`       | a broken binding falls back to the last good snapshot rather than the baseline                                       |
| `TXT-DEF-028 — resolves a typography token to the seven raw creation fields`         | a composite typography token expands into every field it defines                                                     |
| `TXT-DEF-029 — properties outside the seven-field snapshot do not propagate`         | fields the snapshot does not cover are left alone                                                                    |

### Context and history

| test                                                                                | what it checks                                                          |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `TXT-DEF-030 — <source> selected through Layers captures normally`                  | selecting via the Layers panel captures the same as selecting on canvas |
| `TXT-DEF-031 — text inside an instance captures like ordinary text`                 | being inside a component instance changes nothing about capture         |
| `TXT-DEF-018 — undo while text editing is active captures the restored style`       | undo inside the editor updates the default to what you undid to         |
| `TXT-DEF-018 — redo while text editing is active captures the redone style`         | redo does the same in the other direction                               |
| `TXT-DEF-019 — undo after leaving text editing cannot rewind the captured snapshot` | once captured, the default is not part of document history              |

### Duplication, paste, sessions

| test                                                                                            | what it checks                                                                 |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `TXT-DEF-032 — duplicate preserves the source typography instead of applying sticky properties` | a duplicate looks like its original, not like the current defaults             |
| `TXT-DEF-032 — internal copy and paste preserves the source typography`                         | the same for copy and paste inside the app                                     |
| `TXT-DEF-036 — external rich paste on canvas creates plain text with global properties`         | styled text from outside arrives plain, styled by the current defaults         |
| `TXT-DEF-036 — external rich paste in active editing uses and captures the local typing style`  | pasted into an open editor it takes that editor's typing style                 |
| `TXT-DEF-039 — an in-place reload preserves the captured session snapshot`                      | reloading the app keeps the defaults you built up                              |
| `TXT-DEF-042 — a genuinely fresh application context uses the baseline`                         | a brand-new context starts from the baseline, not a leaked snapshot            |
| `TXT-DEF-043 — simultaneous web contexts keep independent snapshots`                            | two windows do not overwrite each other's defaults                             |
| `TXT-DEF-040 — unavailable reads fall back atomically to the baseline`                          | with storage unreadable, the fallback is all-or-nothing, never half a snapshot |
| `TXT-DEF-040 — unavailable writes keep the captured snapshot in memory until reload`            | with storage unwritable, the session still works and only forgets on reload    |
| `TXT-DEF-040 — <payload> falls back as one invalid payload`                                     | corrupt stored data is rejected whole, not partially trusted                   |

### Fonts

| test                                                                      | what it checks                                                                                                           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `TXT-FONT-001 — cold-loads and paints the selected family as real glyphs` | choosing a family the app has never loaded ends with that family's glyphs on the canvas, not a fallback wearing its name |

### Live editing

| test                                                                              | what it checks                                                                                              |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `captures the caret and selection after entering an existing text node`           | entering text exposes a visible caret and a visible range selection                                         |
| `keeps editing active after choosing a font family and types with the new family` | choosing a font does not end editing, and text typed afterwards inherits the chosen family                  |
| `zooms over selected text while the live editor is active`                        | modifier-wheel zoom works over the text overlay without dropping the active editor or its current selection |

---

## editor / components — instance property overrides

An instance shows its main component's appearance until someone edits it. Each
collection — fills, strokes, effects — is independently inherited or overridden.
Background and failure-reading:
[README](editor/components/instance-property-overrides/README.md).

### Propagation — who follows the main component

| test                                                                     | what it checks                                                                                                         |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `CMP-OVR-001 — main fill changes propagate only to inheriting instances` | changing the component's fills reaches every instance that never overrode them                                         |
| `CMP-OVR-002 — a stroke override affects only one instance`              | an overridden instance stops following, its siblings keep following, and the component itself is unchanged by the edit |
| `CMP-OVR-003 — instances retain different effect overrides`              | two instances hold different overrides at once, and only the untouched third follows the component                     |

### Presence — an override, once created, stays

| test                                                                       | what it checks                                                                                                               |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `CMP-OVR-004 — setting an inherited fill to its visible value is a no-op`  | assigning the value already shown creates no override and no undo entry — Undo reverses the earlier unrelated change instead |
| `CMP-OVR-005 — manually restoring main stroke values retains the override` | typing the component's values back looks identical but does not restore inheritance                                          |
| `CMP-OVR-006 — temporary equality with main effects retains the override`  | the component becoming equal to an override does not dissolve it                                                             |

### Whole collections and independence

| test                                                                    | what it checks                                                                               |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `CMP-OVR-007 — editing one fill overrides the complete fill collection` | editing one item captures the others, so a later change to an untouched item does not arrive |
| `CMP-OVR-008 — adding a main stroke skips an overridden instance`       | a new item reaches inheriting instances only                                                 |
| `CMP-OVR-009 — removing a main effect skips an overridden instance`     | a removal likewise, and the overridden instance keeps its full collection                    |
| `CMP-OVR-010 — appearance property families inherit independently`      | overriding fills does not stop strokes and effects from following                            |

### Lifecycle and history

| test                                                                                                | what it checks                                                                                                                       |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `CMP-OVR-011 — a new instance inherits the current main collection`                                 | an instance created after a sibling was overridden starts clean and keeps following                                                  |
| `CMP-OVR-012 — duplicating an overridden instance copies an independent override`                   | the copy carries the override, and editing either one leaves the other alone                                                         |
| `CMP-OVR-013 — undo and redo restore fill override presence`                                        | undo restores inheritance itself, not just the old value; redo restores the override                                                 |
| `CMP-OVR-014 — resetting an instance restores all appearance inheritance`                           | Reset instance removes every appearance override, so later component edits reach the instance again                                  |
| `CMP-OVR-015 — resetting one change preserves the instance other overrides`                         | Reset specific changes restores inheritance for the chosen family and leaves unrelated overrides attached to the instance            |
| `CMP-OVR-016 — resetting one change applies across two selected instances`                          | one specific reset clears the chosen family on both selected instances while each keeps its unrelated overrides                      |
| `CMP-OVR-017 — deleting a used variant detaches its instances and one undo restores the relation`   | removing the active variant keeps each instance visibly intact as a detached node; one Undo restores both the variant and connection |
| `CMP-OVR-018 — deleting a used component detaches its instances and one undo restores the relation` | removing the whole source keeps each instance visibly intact as a detached node; one Undo restores both the component and connection |

### Descendant editing

| test                                                                                                    | what it checks                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CMP-EDIT-001 — instance descendants keep allowed overrides across variants and reset by exact subtree` | instance menus appear only on instance roots and descendants; a descendant's transform and its source-owned layout structure — direction and distribution — are disabled, while the spacing scalars it owns as an occurrence (gap, padding) and clip content remain editable; a descendant name override follows the same logical path across a variant switch; exact, subtree, and root resets clear only their documented scopes |

### Entry — how far one click goes

Selecting a container keeps its descendants closed. A completed double click
enters one direct child; siblings in the entered branch remain available with
one click. Cmd/Ctrl deep selection and explicit Layers selection bypass that
scope. This is an intentional canvas interaction rule, not a harness fallback:
`click()` still delivers one click and never retries as a double click.

| test                                                                                      | what it checks                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CMP-ENTER-001 — a completed double click enters a logical child that fills its instance` | the positive half of the contract: two complete press/release pairs hand over the layer that covers its instance                                               |
| `CMP-ENTER-002 — a selected instance does not give up its covering layer to one click` | selection alone does not enter a container: a single click on its covering child leaves the instance selected |

### Rendering — what is actually on the canvas

Everything above reads the inspector, which describes the model. These sample
pixels, because a node can be entirely correct in the model and absent on screen.

| test                                                                                           | what it checks                                                                                                |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `CMP-OVR-R01 — an inheriting instance renders what the main component renders`                 | an instance looks like its component, stops looking like it once overridden, and never repaints the component |
| `CMP-OVR-R02 — the main component repaints when its own appearance changes`                    | the component and its inheriting instances land on the same new appearance                                    |
| `CMP-OVR-R03 — an instance keeps rendering under a background-blur override`                   | an effects override containing a background blur does not erase the instance                                  |
| `CMP-OVR-R04 — the main component keeps rendering when its effects include a background blur`  | the same for the component itself                                                                             |
| `CMP-OVR-R05 — a main-component effect change reaches the canvas`                              | an effect edit is visible outside the node's box, where its shadow falls                                      |
| `CMP-OVR-R06 — an inheriting instance renders the component effects that fall outside its box` | an instance casts the component's shadow, and not only the fills a centre sample would see                    |
| `CMP-OVR-R07 — an instance renders the text inside the component`                              | a component's caption survives the path an instance takes once three of them share it                         |

---

## editor / transforms — public transform lifecycles

`selection-transforms` owns two public lifecycle journeys: modifier resize from
one exact baseline with undo/redo, and multi-parent horizontal flip around one
shared selection frame with one-step undo/redo. The cross-parent fixture is
selected explicitly through Layers: Shift-click on the canvas does not enter
another closed branch. Both use only public node names,
published handle accessibility names, panel fields, and final document bounds.

These journeys run unchanged on `web-chromium` and `macos-embedded`. Embedded
reads the same public document bounds while delivering native pointer events
and keyboard modifiers; no native dialogs, file imports, or pixel comparisons
are involved.

`option-drag-duplication` owns a third: carrying a copy out from under the
pointer with Option held.

Exact radial live-vs-commit geometry belongs to render-core. Transform E2E owns
only these public lifecycle journeys.

| test                                                                                                          | what it checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DUP-DRAG-001 — Option-drag copies an ordinary node and an existing instance, and one Undo removes each copy` | a held Option turns one drag into a copy that is VISIBLE at the destination while the pointer is still down — sampled from the canvas mid-gesture, because every other observation here reads the committed document and so stayed true through a regression that left the copy invisible for the whole drag — and that then lands at the requested delta and ends up selected; an existing instance copies as an instance of the same variant; and each copy leaves in ONE Undo, which only holds if the gesture wrote one history entry |

---

## editor / file — a design leaving and re-entering as .crystal

Web only: the journey crosses the browser's file transport — a hidden upload
input on the way in and a download on the way out. The committed input is
`fixtures/documents/round-trip.crystal`, written by
`scripts/writeCrystalFixture.ts`.

| test                                                                                                                                             | what it checks                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FILE-CRYSTAL-001 — a committed .crystal imports as a new workspace whose layers are selectable, and Export .crystal writes a file of that name` | importing the file from the project page opens it as a new workspace named after the file, a layer inside it can be selected, and Export .crystal from the editor's crumbs downloads a `.crystal` container under the workspace's name |

---

## editor / autocomplete — a suggestion becoming a layer

Web only: the provider is replaced through the E2E bridge's hidden controls with
one that answers every request with a staged reply, so the suggestion is
deterministic and no model is called.

| test                                                                                | what it checks                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTO-001 — a staged completion appears as a ghost and Tab commits it as a sibling` | a staged provider reply is previewed as a ghost after creating a rectangle, and Tab commits it as the next sibling with its own name, selected and listed above the rectangle in the layers panel |

---

## editor / tokens — core journeys

Seven independent journeys exercise token behavior through ordinary editor UI,
on web-chromium and macos-embedded. Each owns an independent browser worker and
starts with a fresh scenario. The suite uses representative numeric, color, and
composite values; exhaustive type and property compatibility belongs in the
engine and product unit tests.

| Spec                                             | Journey            | Contract                                                                                                                                                                                                        |
| ------------------------------------------------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `editor/tokens/tokens.authoring.e2e.ts`          | `TOK-AUTH-001`     | Create an enabled Set, reject a missing value and duplicate path, recover the draft, cancel without writing, create and apply a dimension Token, and rename it with consent while its binding and value follow. |
| `editor/tokens/tokens.inspector.e2e.ts`          | `TOK-INSP-001`     | Bind Width from its picker; Undo and Redo; detach while retaining its value; create a Token from that value; apply a color Token once to two selected layers without binding opacity.                           |
| `editor/tokens/tokens.references.e2e.ts`         | `TOK-RESOLVE-001`  | Hide disabled and reference-only Tokens from direct application, resolve an alias into a reference-only Set, verify the resulting canvas paint, and resolve arithmetic on an auto-layout gap.                   |
| `editor/tokens/tokens.cascade.e2e.ts`            | `TOK-RESOLVE-002`  | Apply a path supplied by two Sets, reorder them, activate a Theme, and return to manual Set statuses without replacing the binding.                                                                             |
| `editor/tokens/tokens.effects.e2e.ts`            | `TOK-EFFECT-001`   | Author one Effect Token, apply its shadow fields, switch it to Blur, and verify radius propagation and removal of shadow-only controls.                                                                         |
| `editor/tokens/tokens.persistence.e2e.ts`        | `TOK-PERSIST-001`  | Retain a binding and its value across a session reload, then edit its table value and observe propagation.                                                                                                      |
| `editor/tokens/tokens.instance-ownership.e2e.ts` | `TOK-INSTANCE-001` | Apply and update a Token on an instance descendant without changing the component source or a sibling instance.                                                                                                 |

Run only these journeys with `pnpm e2e:web --suite tokens` or
`pnpm e2e:macos --suite tokens`. The runner builds once per target; `--no-build`
uses an already validated E2E artifact. Scenarios seed supporting data through
the public fixture lifecycle; actions and assertions use the normal editor,
accessible controls, and rendered canvas.

## auth — the application's session against the real server (web and macOS)

Once per run the harness starts an isolated API server, creates an account the real
way (register, confirmation mail, confirm with a password), and each worker signs the
application in once, before any spec: the web page with its own cookie request, the
packaged macOS app through the product's own sign-in, which keeps the session in the
Keychain.

| test                                                                     | what it checks                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `survives the cheap scenario reset`                                      | the session the application signed in with is still valid after a cold boot and a cheap scenario reset, so resetting between tests never signs the user out. The product itself proves it by refreshing the session from what it kept — the cookie jar on web, the Keychain behind the packaged macOS app — and the server answering with a session                                                            |
| `takes a new account from sign-up to sign-out through the UI` (web only) | a visitor with no session signs up with an address and a name, opens the link the server actually mailed, chooses a password and lands in the product as that account; a display name changed on the profile is still there after a reload; signing out draws the sign-in screen and the chosen password opens the product again. Afterwards the run's own account is signed back in for the specs that follow |

## teams — current server authority across real accounts

The maintained `teams` suite is included in `full`. Membership, file guests,
private projects, transfers and trash use the real isolated API and Mailpit.
Scenario actors register, confirm a delivered email, choose a password and
accept delivered invitations through product UI. Concurrent actors own separate
Chrome profiles; the primary UI runs on web-chromium and macos-embedded.

| Spec                                     | Contract                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `teams/live-collaboration.e2e.ts`        | COLLAB-001 (web): two real accounts share one document; the peer canvas paints two held drag positions and coloured cursor/selection while canonical bytes/history stay unchanged; release settles without snapback; author Undo retains the peer's independent fill; held Option duplication paints both original and translated copy before settlement, and one Undo removes only the copy.                                                           |
| `teams/live-collaboration-tools.e2e.ts`  | COLLAB-002 (web): actual Width drag label acquires pointer lock; two held authored scrubs paint on the peer without durable writes, followed by commit, Undo, Escape cancellation and no-op. COLLAB-003 exercises two held resize-handle poses and one Undo.                                                                                                                                                                                            |
| `teams/live-collaboration-tokens.e2e.ts` | COLLAB-004 (web): a global sizing token edited on one page paints a bound shape on another page in an independent account, before commit-on-close; one Undo and invalid-name abandonment settle without stray writes.                                                                                                                                                                                                                                   |
| `teams/live-collaboration-text.e2e.ts`   | COLLAB-005 (web): actual text entry paints peer glyphs; moving carets and selection ranges leave durable bytes unchanged; two held font-size edits paint before release; SHA-verified snapshots and each contiguous history row classify one semantic font edit plus bounded derived geometry; one Undo restores font, full geometry and raster.                                                                                                        |
| `teams/live-collaboration-native.e2e.ts` | COLLAB-NATIVE-001 (macos-embedded): packaged native bearer author and independent web peer exchange held previews, settlement and Undo; incoming native paint is sampled from Metal RGBA rather than the WebView snapshot. Sharing is prepared and reopened through the same owner's ordinary web UI because embedded OPTION.click does not perform the native select default action; native creation, physical held input and Cmd+Z remain under test. |
| `teams/membership-journey.e2e.ts`        | A member opens the shared file, a file guest sees only that file, live revoke closes the open editor, and Drafts remain personal.                                                                                                                                                                                                                                                                                                                       |
| `teams/guest-file-access.e2e.ts`         | Editor Share and nested invite keyboard focus; a real edit link creates exactly the returned child while a view link cannot create.                                                                                                                                                                                                                                                                                                                     |
| `teams/private-projects.e2e.ts`          | Private project discovery, automatic admin editing and ordinary member privacy.                                                                                                                                                                                                                                                                                                                                                                      |
| `teams/transfer-and-revoke.e2e.ts`       | Stable actual file ID, canonical content/history, inherited-access loss and surviving independent grants.                                                                                                                                                                                                                                                                                                                                               |
| `teams/trash-recovery.e2e.ts`            | Actual original 720-hour UTC expiry, owner recovery, admin limits and no renewal of revoked grants/canceled invitations.                                                                                                                                                                                                                                                                                                                                |
| `teams/native-links.e2e.ts`              | macos-mac2 only: actual native account/Share/clipboard and authenticated paired browser entry.                                                                                                                                                                                                                                                                                                                                                          |

Ordinary route setup uses the product history subscription. Email, invitation,
shared/copied URL and provider entry use actual browser navigation. These are
separate from assertions that a user clicked a particular route control. Tests
retain intentional same-profile account/session and pending-data transitions;
observers do not write authority or repair canonical data.

`teams/provider-login.e2e.ts` is web-only: real loopback provider consent preserves exact shared-file and invitation targets in fresh immutable COOP modes. The provider actor is the actually SMTP-confirmed per-run setup identity; other Teams actors retain UI signup proof.

`teams/pending-origins.e2e.ts` is web-only: a selected run-owned loopback transport proxy must prove failed delivery and original frozen outbox identity/bytes/FIFO before real Draft transfer or same-account logout/new SID. Fresh opening/publication cannot adopt or discard old pending authority. Native transport proof remains separate.

The pending-origin proxy keeps the public API/Host/callback/upload namespace and forwards real protocol bytes unchanged. It retires both ends of the positively acquired actor writer, refuses that credential's reconnects, and blocks only its document publication HTTP. Other actors/new credentials, auth, catalog and transfer stay online. Selection uses a per-run HMAC of the actual cookie or native opaque second protocol credential matched to HTTP Bearer; it does not infer a SID. A separate runner-only loopback capability owns exact fault leases/cleanup; no page hooks or IDB/authority mutations. Native transport support alone is not native UI/outbox evidence.

Runtime acceptance is deferred by explicit user instruction. The macos-mac2 file
currently maintains the native login/Share/clipboard/paired-browser case; native
picker/plugin and native provider-return bodies still need implementation after
E2E resumes. E2E-only provider capture and safe handoff transport are implemented
and independently tested, but are not proof of native UI or OS callback delivery.
No suite eligibility, Node check or skipped profile is reported as a runtime pass.

`editor/perf/canvas-perf.gate.e2e.ts` is an explicit-only measurement rig on `macos-embedded`, not a product rule: it loads a huge scene (`modern-100k`, `mixed-100k`) into the E2E workspace, drives pan, zoom, hover, single and multi-select drag, Option-drag, copy/paste, delete/undo and select-all with the real native pointer and keyboard, and writes what the in-page probe measured (frame gaps, TS engine stage time, render-core time, input dispatch time) to `CRYSTAL_PERF_OUT`. It asserts nothing about speed. `CRYSTAL_E2E_ACCOUNT_EDITION=free` runs it on a local-library document. Read a report with `node scripts/summarizeCanvasPerf.mjs`.

For desktop gestures during agent mutations, use `CRYSTAL_PERF_SCENES=modern-1k` with `CRYSTAL_PERF_STAGED_EDIT=1` (resize and recolor 20 visible elements) or `CRYSTAL_PERF_STAGED_INSERT=1` (insert and extend visible cards). This runs the ABBA protocol in one packaged binary (the run refuses anything but `tauri:`): each block runs the `plain` arm (the same canonical writes, no agent activity or geometry) and the `agent` arm in ABBA or BAAB order drawn from `CRYSTAL_PERF_SEED`, for every `CRYSTAL_PERF_WRITE_PERIODS_MS` (default `750`; plan values `750,250,100`) and `CRYSTAL_PERF_GESTURES` (default `pan`). Writes follow an open-loop clock — write k is due at start + k·T whether or not the previous one finished, and runs FIFO — so a slow editor shows up as write lateness and backlog instead of a lower write rate. The write clock starts after Metal confirms movement; a gesture at a constant 16 ms tick, reversing every 30 ticks, must outlast all `CRYSTAL_PERF_WRITES` (default 16) writes and show a separate Metal receipt after them. One unrecorded agent turn warms up each process; `CRYSTAL_PERF_FRESH_PROCESS=1` replaces the web process before every block after the first. A block waits until the 1-minute load average is below `CRYSTAL_PERF_MAX_LOAD` (default 4) and records `pmset -g therm`, power and load; the report names the app executable's SHA-256 and the source revision. The plain arm must show no agent presentation and the agent arm must show it. `node scripts/summarizeCanvasPerf.mjs report.json` prints both arms with type-7 percentiles, Δp95 with 95% cluster-bootstrap intervals by turn for the lower and upper clock bounds, and the A/A control, and exits 0 (pass), 1 (a threshold failed) or 2 (sample too small, A/A drift, a failed load gate or a failed turn: verdict withheld). Thresholds await owner approval. Set `CRYSTAL_PERF_VERIFY_METAL=1` to read the final color of every changed object and the initial color of objects about to be edited.

For per-function diagnostics, set `CRYSTAL_PERF_FUNCTIONS=1` when building and running the native E2E bundle. During the agent turn it records call counts, inclusive time, maximum time and synchronous self time, keyed by source file, line and function. The instrumented packages include the editor, renderer, document model and Yjs. Async invocation intervals include explicit awaits. Use the ordinary E2E bundle for frame and latency measurements; the diagnostic hooks add work to every instrumented call.
