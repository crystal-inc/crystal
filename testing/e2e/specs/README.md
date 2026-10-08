# E2E catalogue — every test and what it checks

One line per test, in plain language, describing the **product rule** it holds —
not how it is driven. Read it as logic: if a description sounds wrong, the test
is wrong, and that is the point of keeping this list.

Keep it current. A new `it(...)` without a line here is a rule nobody can review
without reading the code.

Deeper background for a group lives in a README beside its specs — currently
[`editor/components/instance-property-overrides`](editor/components/instance-property-overrides/README.md).

---

## editor / design-agent — real provider to native canvas (explicit-only)

The [live native gate](editor/design-agent/README.md) uses isolated local services,
a real test account and the deployed provider. It is excluded from ordinary suites.

| test                                                                                                | what it checks                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `LIVE-AI-001 — create rect delegates and persists a native design through reload`                   | the normal Full-mode AI composer delegates to a real provider; a completed LIVE application has visible canonical layers and native presentation before and after reload |
| `LIVE-AI-002 — a Netflix-like app delegates and persists a complete composed design through reload` | the same real path creates a composed design with at least ten layers; a saved partial result cannot pass                                                                |
| `LIVE-AI-003 — cancelling real delegated work records cancellation without claiming completion`     | normal cancellation produces either an uncommitted cancellation or an honestly cancelled LIVE application retaining earlier saved work                                   |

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

### Two workspace Pages beside one another (macOS embedded native)

| test                                                                                                                    | what it checks                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uses real native output geometry/pixels/input, independent cameras and selections, shared creation and safe side text` | two Pages of one workspace have correctly placed and clipped native images, independently addressed input/cameras/selection, shared creation tools, and one safely owned text editor; closing Side preserves its Page and Main                            |
| `records matched actual native hosting/resource lifecycle controls for one versus two copies of the text scene`         | matched one-view and two-view text scenes retain actual presentation and record bounded opening, interaction, closing and process-footprint observations over three cycles; observations remain diagnostics rather than final performance budgets         |
| `restores native split cards, partition and independent cameras through current-session reload and Dashboard return`    | current-session reload and Dashboard return retain Side cards, active view, maximize state, split partition and independent cameras; restored edits use the current canonical Page. Production process restart with a persistent profile remains deferred |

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

| test                                                                                      | what it checks                                                                                                                                                 |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CMP-ENTER-001 — a completed double click enters a logical child that fills its instance` | the positive half of the contract: two complete press/release pairs hand over the layer that covers its instance                                               |
| `CMP-ENTER-002 — an open instance still does not give up its covering layer to one click` | the half an ordinary drill gets wrong, and the one that tells the guard apart: with the instance already open, a single click must leave the instance selected |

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
shared selection frame with one-step undo/redo. Both use only public node names,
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

## editor / tokens — every Token type, every reachable property

The suite a designer's own hands would run: found a Set, write a Token, choose a
shape, click the Token, look at the canvas.

Eleven files, one question each. `authoring` is where a Set is founded and a
Token of every registered type is written through the real editor — it opens on
the `tokens` scenario, which seeds four subject nodes and no vocabulary at all.
Most other files open on `tokens-library`, the same four nodes with a Token of
each type, a reference, a modifier, an expression and three Sets — one per
status — already in the document. That split is why a spec about applying can
fail about applying: when each of them wrote its own vocabulary first, a broken
form failed five files at a step none of them was about.

`apply-targets` proves every property a Token can reach is reachable BY NAME
through the right-click menu. `apply-defaults` proves a plain click lands on the
right property without asking. `type-scope` proves the opposite of a reach —
that a narrow type REFUSES what its umbrella would offer, which is the only
thing that makes a narrow type worth having. `sets` proves a Set's status
decides what its Tokens may do, holding the cascade still. `cascade` moves it:
which Set a path resolves in when several hold it, what an active Token Theme
does to the statuses a hand set, and what a deleted Set leaves behind.
`selection` proves the act belongs to the selection, not to one shape. `table`
proves the Table view authors the same document the List shows: a cell edit, a
Theme column's edit landing in the Set that supplies it, and the question asked
before a hand-set status switches the active Themes off. `edges`
holds the fifteen places the model can bend; six of its cases are themselves
about writing or editing a Token, so they keep driving the real editor, and one —
switching Theme — needs two Sets sharing one path, which the library
deliberately has none of, so it founds its own.

`inspector` proves a property can be bound from the property itself: the Token
trigger beside its label (the label itself stays the scrub handle) opens the
picker, typing `{` opens the same picker, a right-click makes a
Token out of the value that is already there, a colour binds from its colour
picker's Tokens tab, and the Text section's Style slot takes a whole Typography
Token. The binding readout every other file reads (`Token binding: <field>`) is
the same control a designer clicks, so these cases read back through it too.

Four of `cascade`'s five cases found their own Sets for the same reason, and
that reason is why the library has no shadowed path: a path answered by two Sets
makes every OTHER spec's readings ambiguous, and is exactly the condition those
cases are about.

Composites (`typography`, `shadow`, `stroke`) and `border.width` appear only in
`apply-defaults`: the right-click menu is built from `collectAvailableTargets`,
which never emits a composite or a `border` target, so those four travel the
left-click road exclusively. A lane, not a gap.

- `TOK-AUTH-001` — Founding a Token Set in the **Table** view's Sets column puts it on the list and leaves it switched on: a Set nobody has turned off is one whose Tokens can be used.
- `TOK-AUTH-002` — A Color Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a colour, typed as hex into the picker the swatch opens, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-003` — A Number Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a plain count, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-004` — A Dimension Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a length, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-005` — A Opacity Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a ratio, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-006` — A Sizing Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a size, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-007` — A Spacing Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a gap, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-008` — A Border radius Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a corner, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-009` — A Stroke width Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts an outline thickness, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-010` — A Font size Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a type size, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-011` — A Letter spacing Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a tracking, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-012` — A Font family Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a family name, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-013` — A Font weight Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a weight, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-014` — A Text case Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a case, chosen from the enumerated list the registry declares, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-015` — A Text decoration Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a decoration, chosen the same way, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-016` — A Typography Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a whole text style, one control per registry field, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-017` — A Shadow Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a whole shadow, including its eight-digit colour, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-018` — A Stroke Token can be written through the editor: **Add token** opens the editor, the type is picked in its type grid, and the form accepts a whole border — colour, width and style together, creating puts a pill in the list at the dotted path that was typed, and the pill reports the value it was given.
- `TOK-AUTH-019` — A Token cannot be written onto a path its Set already holds: the form will not commit a name that is taken, and it is the name it is refusing — a free path makes the same draft commit-able — so the path keeps the one Token it had.
- `TOK-AUTH-020` — A Token cannot be written without a name: a complete value is not enough to commit one, and typing a name is what makes the same draft commit-able.
- `TOK-AUTH-021` — A Token cannot be written without a value: a new Token opens holding nothing at all — no zero standing in for a number nobody chose — so a name alone will not commit it, and giving it a value is what makes the same draft commit-able.
- `TOK-AUTH-022` — Renaming a Token something points at asks before it rewrites what points at it: the form offers to carry the usages, by count, and that offer is real — declined, the Token moves and the layer is left asking for the name that is no longer there, visibly, rather than being silently rewritten.
- `TOK-TARGET-001` — A colour Token chosen for the first fill paints that fill, and the second fill keeps its own colour.
- `TOK-TARGET-002` — An opacity Token chosen for the first fill's opacity binds that fill's opacity and no other fill's.
- `TOK-TARGET-003` — A stroke-width Token chosen for the stroke width binds the stroke's own width.
- `TOK-TARGET-004` — A colour Token chosen for the stroke paints the outline and leaves the fill untouched.
- `TOK-TARGET-005` — An opacity Token chosen for the stroke's opacity binds the stroke's opacity.
- `TOK-TARGET-006` — A dimension Token chosen for every corner rounds all four of them on the canvas.
- `TOK-TARGET-007` — A dimension Token chosen for the top-left corner binds that corner and not its neighbour.
- `TOK-TARGET-008` — A number Token chosen for the top-right corner binds that corner and leaves the dimension Token on the top-left corner where it was.
- `TOK-TARGET-009` — A dimension Token chosen for the bottom-right corner binds that corner and not its neighbour.
- `TOK-TARGET-010` — A number Token chosen for the bottom-left corner binds that corner and leaves the dimension Token on the bottom-right corner where it was.
- `TOK-TARGET-011` — A dimension Token chosen under Sizing → Width binds the width and leaves the height unbound.
- `TOK-TARGET-012` — A number Token chosen under Sizing → Height binds the height and leaves the dimension Token on the width where it was.
- `TOK-TARGET-013` — Position is never a Token target: a dimension Token's menu on a rectangle offers its lengths (Width among them) but no X, and X publishes no Token binding.
- `TOK-TARGET-014` — The same boundary for the other umbrella and axis: a number Token's menu offers Rotation but no Y, and Y publishes no Token binding.
- `TOK-TARGET-015` — A number Token chosen for Rotation turns the rectangle to the Token's angle.
- `TOK-TARGET-016` — An opacity Token chosen for the layer opacity binds the layer itself, and the fill opacity bound earlier stays bound.
- `TOK-TARGET-017` — A dimension Token chosen under Spacing → Gap binds the gap between children.
- `TOK-TARGET-018` — A dimension Token chosen under Spacing → Top binds the top padding alone.
- `TOK-TARGET-019` — A number Token chosen under Spacing → Right binds the right padding alone.
- `TOK-TARGET-020` — A number Token chosen under Spacing → Bottom binds the bottom padding and leaves the dimension Token on the top padding where it was.
- `TOK-TARGET-021` — A dimension Token chosen under Spacing → Left binds the left padding and leaves the right padding's Token in place.
- `TOK-TARGET-022` — A dimension Token chosen for Minimum Width clamps that child's minimum width and nothing else.
- `TOK-TARGET-023` — A sizing Token chosen for Maximum Width clamps that child's maximum width and leaves its minimum where the dimension Token put it.
- `TOK-TARGET-024` — A dimension Token chosen for Minimum Height clamps that child's minimum height and nothing else.
- `TOK-TARGET-025` — A sizing Token chosen for Maximum Height clamps that child's maximum height and leaves its minimum where the dimension Token put it.
- `TOK-TARGET-026` — A font-size Token chosen for Font Size binds the text's size.
- `TOK-TARGET-027` — A dimension Token chosen for Line Height binds the line height and not the tracking.
- `TOK-TARGET-028` — A letter-spacing Token chosen for Letter Spacing binds the tracking and leaves the dimension Token on the line height where it was.
- `TOK-TARGET-029` — A dimension Token chosen for Paragraph Spacing binds the gap between paragraphs.
- `TOK-TARGET-030` — A dimension Token chosen for Paragraph Indent disturbs no other text property: the size and the tracking still name the Tokens they were given.
- `TOK-TARGET-031` — A font-weight Token chosen for Font Weight binds the weight.
- `TOK-TARGET-032` — A font-family Token chosen for Font Family binds the family and leaves the weight's Token in place.
- `TOK-TARGET-033` — A text-case Token chosen for Text Case binds the casing and not the decoration.
- `TOK-TARGET-034` — A text-decoration Token chosen for Text Decoration binds the decoration and leaves the casing's Token in place.
- `TOK-TARGET-035` — A dimension Token chosen for the shadow's blur binds the blur and not the spread.
- `TOK-TARGET-036` — A number Token chosen for Shadow Spread binds the spread and leaves the dimension Token on the blur where it was.
- `TOK-TARGET-037` — A dimension Token chosen for Shadow Offset X binds the horizontal offset and not the vertical one.
- `TOK-TARGET-038` — A number Token chosen for Shadow Offset Y binds the vertical offset and leaves the dimension Token on the horizontal one where it was.
- `TOK-TARGET-039` — A colour Token chosen for Shadow Color colours the shadow.
- `TOK-DEF-001` — Clicking a colour Token paints the layer's FIRST fill; the second fill and the stroke keep the colours they had, and the canvas shows the Token's colour composited under the 20% white fill above it.
- `TOK-DEF-002` — Clicking a border-radius Token rounds all four corners at once and does not touch the layer's size; the rounded corner really repaints on canvas.
- `TOK-DEF-003` — Clicking a sizing Token sets BOTH width and height from the one Token, and does not move the layer — X keeps its value and, being no Token target, publishes no binding; the seeded size is smaller than the shape, so the box the renderer reports really shrinks and the shape is still painted inside it.
- `TOK-DEF-004` — Clicking a stroke-width Token sets the width of EVERY stroke on the layer, not just the first, and leaves stroke opacity alone.
- `TOK-DEF-005` — Clicking a stroke Token writes the whole border — its colour and its width together — and leaves stroke opacity alone.
- `TOK-DEF-006` — Clicking an opacity Token dims the whole layer, not one of its fills.
- `TOK-DEF-007` — Clicking a number Token sets the layer's width, and never its position: Y keeps its value and publishes no Token binding.
- `TOK-DEF-008` — Clicking a dimension Token sets the layer's width, and never its position: Y keeps its value and publishes no Token binding.
- `TOK-DEF-009` — Clicking a spacing Token on an auto-layout frame sets the gap between its children, not the frame's own size, and the frame's X keeps its value with no Token binding.
- `TOK-DEF-010` — Clicking a shadow Token writes the whole drop shadow — colour, both offsets, blur and spread — and does not touch the layer's size.
- `TOK-DEF-011` — Clicking a font-size Token sets the text size, not its line height.
- `TOK-DEF-012` — Clicking a letter-spacing Token sets the space between glyphs, not the space between lines.
- `TOK-DEF-013` — Clicking a font-family Token sets the family, not the weight.
- `TOK-DEF-014` — Clicking a font-weight Token sets the weight, not the line height.
- `TOK-DEF-015` — Clicking a text-case Token sets the case, and leaves decoration as it was.
- `TOK-DEF-016` — Clicking a text-decoration Token sets the decoration, and does not reach the line height.
- `TOK-DEF-017` — Clicking a typography Token writes every text field at once, taking over even the fields that already named a Token of their own.
- `TOK-DEF-018` — Clicking a spacing Token on a layer with NO auto-layout applies nothing: there is no distance between children to set, so the layer does not move — X and Y keep their values and publish no Token binding.

Every `TOK-SCOPE` case also holds that the offer contains no X and no Y: position is never a Token target.

- `TOK-SCOPE-001` — A colour Token offers every paint slot the shape has — each of its two fills separately, and its stroke — and never an opacity.
- `TOK-SCOPE-002` — A number Token offers every numeric property of an auto-layout frame — its size, its gap and paddings, its corners, its rotation and the opacities, but never its position — grouped under Sizing / Spacing / Border radius so the entries stay readable.
- `TOK-SCOPE-003` — A dimension Token offers the same lengths on that frame but neither its rotation nor any opacity: an angle and a ratio are not lengths, and position is no Token target at all.
- `TOK-SCOPE-004` — An opacity Token offers the layer's own opacity and one per paint slot, and refuses the width the same shape offers a dimension Token.
- `TOK-SCOPE-005` — A sizing Token offers a laid-out item's width, height and its four min/max bounds, and refuses the corner radius the same item offers a dimension Token.
- `TOK-SCOPE-006` — A spacing Token offers a frame's gaps and its four paddings, and refuses the width the same frame offers a dimension Token.
- `TOK-SCOPE-007` — A border-radius Token offers the shared corner plus the four individual ones, and refuses the width the same shape offers a dimension Token.
- `TOK-SCOPE-008` — A stroke-width Token offers the stroke's own width, and refuses the shape's width — two lengths on one shape, and the type means only one of them.
- `TOK-SCOPE-009` — A font-size Token offers the font size alone, and refuses the line height the same text offers a dimension Token.
- `TOK-SCOPE-010` — A letter-spacing Token offers the letter spacing alone, and refuses the font size the same text offers a dimension Token.
- `TOK-SCOPE-011` — A font-family Token offers the font family alone.
- `TOK-SCOPE-012` — A font-weight Token offers the font weight alone, and refuses the font size the same text offers a number Token.
- `TOK-SCOPE-013` — A text-case Token offers the text case alone.
- `TOK-SCOPE-014` — A text-decoration Token offers the text decoration alone.
- `TOK-SCOPE-015` — A typography Token offers no single property to choose between: it is the whole text style, applied by one left click.
- `TOK-SCOPE-016` — A shadow Token offers no single property to choose between: it is the whole shadow, applied by one left click.
- `TOK-SCOPE-017` — A stroke Token offers no single property to choose between: it is the whole border, applied by one left click.
- `TOK-SET-001` — A Token in an enabled Set can be put on a property: clicking it with a rectangle chosen paints the rectangle's fill in the Token's colour, in the fill row and on the canvas.
- `TOK-SET-002` — A Token in a disabled Set can go nowhere: narrowed to its Set the pill is listed, dimmed and inert, and clicking it leaves the chosen layer's fill exactly as it was.
- `TOK-SET-003` — A Token in a reference-only Set cannot be put on a property directly, for the same reason and with the same outcome: the fill does not change.
- `TOK-SET-004` — But a reference-only Set still lends its Tokens to other Tokens: an enabled colour Token whose whole value is a reference into that Set applies, the fill reports the referenced colour, and the canvas shows it — which is what makes reference-only a different thing from disabled rather than a broken version of it.
- `TOK-CASCADE-001` — With one path held by two enabled Sets, a layer gets the LATER Set's Token: a chip names a path and never a Set, so clicking the earlier Set's chip still lands the later Set's colour, in the fill row and on the canvas.
- `TOK-CASCADE-002` — Reordering the Sets changes what the same untouched binding is worth: nothing is applied again and nothing is edited — the two Sets swap places and the layer repaints, because the last Set in the cascade is the one the path resolves in.
- `TOK-CASCADE-003` — Deleting a Set leaves the layers it drove showing what it last gave them: the binding stays visible, naming a Token that is no longer there, and the shape keeps the paint and the size it was given — a break a designer can see and repair, not a silent revert.
- `TOK-CASCADE-004` — An active Token Theme overrides the Set statuses set by hand: a Set switched off by hand refuses its Tokens, and a Theme that includes that Set puts them back in use — the Set's status in the Table now reads Enabled, though nobody touched it.
- `TOK-CASCADE-005` — Two Token Theme Groups are active at once, each deciding its own Sets: with one Group active the Set no active Theme speaks for is off, and switching the second Group on adds its Set without taking the first Group's away.
- `TOK-SEL-001` — Choosing two layers and clicking a Token once applies it to both: each shows the Token's colour in its fill row and on the canvas, and neither has anything else bound as a side effect.
- `TOK-SEL-002` — Choosing two layers where the Token fits only one and clicking it once applies it where it fits and passes silently over the rest: the text layer takes the font size, and the rectangle keeps its size with nothing newly bound.
- `TOK-INSP-001` — Clicking the Token trigger beside a field's label opens its Token picker, and a Token chosen there binds that field and sets its value; the label itself stays the scrub handle.
- `TOK-INSP-002` — Detach in the picker unbinds the field and leaves its value where the Token put it.
- `TOK-INSP-003` — Typing `{` into a field opens the same picker, and a Token found through its search is the one that is then bound.
- `TOK-INSP-004` — Right-click → "Create token from value" opens the Token editor holding the field's value; creating the Token binds the field to it without changing the value.
- `TOK-INSP-005` — A colour binds from the Tokens tab that its value opens in the colour picker.
- `TOK-INSP-006` — The Text section's Style slot binds a whole Typography Token, and the text fields it drives report that same Token.
- `TOK-EDGE-001` — applying the same Token to the same property a second time leaves it bound, and the pill's ✕ unbinds it: the chosen fill moves while its sibling fill and the stroke do not; the second click changes nothing; ✕ releases the property while leaving the colour it last wrote.
- `TOK-EDGE-002` — a partly bound fan-out binds what is missing instead of unbinding what is there: a type that fans out to two properties, with one already bound, completes the pair rather than reading it as "already applied" and undoing it.
- `TOK-EDGE-003` — a second Token applied to the same property replaces the first: a property answers to one Token at a time, and the newer one wins.
- `TOK-EDGE-004` — typing a value by hand releases the property from its Token: writing a number is how a designer says "not this Token any more"; the Token itself is untouched.
- `TOK-EDGE-005` — applying a Token is one step in history, and undo puts the property back: one gesture is one entry: undo restores both the value and the absence of the binding, and redo restores both again.
- `TOK-EDGE-006` — a Token that references another resolves through the chain: a property bound to an alias reports the alias and carries the value the chain ends on.
- `TOK-EDGE-007` — a Token written as arithmetic resolves to the computed value: `{primitives.spacing.base} * 2` is a value, not a label.
- `TOK-EDGE-008` — a colour Token carrying a modifier renders the modified colour: two Tokens sharing one base differ on the canvas by the modifier alone, and the modified one is the lighter.
- `TOK-EDGE-009` — editing a Token value updates every property bound to it: changing a Token is one decision that reaches every shape that took it, with no re-apply and without deselecting — on the canvas as well as in the panel, including the shape that was not selected while the edit was made.
- `TOK-EDGE-010` — switching Theme gives a different value on the same untouched binding: the active Theme decides which Set a path resolves in; the binding never changes. The one case here that founds its own two Sets, because the claim needs two Sets holding one path.
- `TOK-EDGE-011` — renaming a used Token carries its bindings to the new name: tidying names is not an edit to the design.
- `TOK-EDGE-012` — deleting a used Token leaves the binding visible rather than failing silently: the Token leaves the Tokens panel's list, and each binding to it becomes an unresolved pill (`<path> — unresolved`) the designer can see and repair, not a property that quietly kept an untraceable value — and the shape stays on the canvas wearing the paint that Token last gave it.
- `TOK-EDGE-013` — a Token applies to a shape that has only just been drawn: a shape nobody has touched is a legal target: the fill is really repainted, not merely reported bound.
- `TOK-EDGE-014` — a gradient fill is not a colour target, so the colour falls through to the next solid paint: a colour Token offers itself only to solid paints, and takes the first one in order: the second fill while it is solid, the stroke once it is not.
- `TOK-EDGE-015` — two Tokens that name each other resolve to nothing, visibly: a loop is reported as unresolved on both ends rather than as a number nobody chose; putting one on a layer is allowed and leaves a visible binding to repair, exactly as a deleted Token does, but invents no value for the property; and the editor keeps answering.
- `TOK-TABLE-001` — Editing a Token's Value cell in the Table writes it: Enter commits the cell, the Resolved value follows, and the List's pill for the same path reports the new source.
- `TOK-TABLE-002` — With Columns set to a Theme group, each Theme has its own column showing what the path resolves to under it; editing the Dark cell writes to the Set that supplies it under Dark and leaves Light's value where it was.
- `TOK-TABLE-003` — Changing a Set's status by hand while a Theme is active asks first; confirming writes the status and switches the active Theme off.

---

## auth — the application's session against the real server (web and macOS)

Once per run the harness starts an isolated API server, creates an account the real
way (register, confirmation mail, confirm with a password), and each worker signs the
application in once, before any spec: the web page with its own cookie request, the
packaged macOS app through the product's own sign-in, which keeps the session in the
Keychain. Design-agent specs bring their own stack and are not signed in.

| test                                                                     | what it checks                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `survives the cheap scenario reset`                                      | the session the application signed in with is still valid after a cold boot and a cheap scenario reset, so resetting between tests never signs the user out. The product itself proves it by refreshing the session from what it kept — the cookie jar on web, the Keychain behind the packaged macOS app — and the server answering with a session                                                            |
| `takes a new account from sign-up to sign-out through the UI` (web only) | a visitor with no session signs up with an address and a name, opens the link the server actually mailed, chooses a password and lands in the product as that account; a display name changed on the profile is still there after a reload; signing out draws the sign-in screen and the chosen password opens the product again. Afterwards the run's own account is signed back in for the specs that follow |

## design-agent — a prompt reaching the document, and everything that can stop it

The Design Agent suite covers one vertical — a request becomes candidates, a
candidate becomes an approved transaction, and that transaction becomes the
document — plus every way that vertical is allowed to end short of a commit:
refusal, abstention, failure, conflict, cancellation and rollback. Each case
activates a named scenario on a fixture control plane, drives the real Design run
panel through the same accessible names a designer would click, and then reads
the server's own account of what happened.

Twenty `it(...)` declarations expand to the 39 cases below, one per id in
`DESIGN_AGENT_FIXTURE_SCENARIOS` — the parameterized declarations report one case
per scenario, and the scenario list is what a reviewer sees named in a run.

The suite is registered for `web-chromium` only (`testing/e2e/config/suites.ts:79-86`),
and runs isolated rather than resettable: each case opens its own launch URL
rather than sharing a boot.

Two facts about its current state belong in the catalogue rather than in a review
comment. **It does not execute today**: no implementation of the
`/v1/design-agent/scenarios` control plane exists in this repository, and neither
`CRYSTAL_DESIGN_AGENT_E2E_CONTROL_URL` nor
`CRYSTAL_DESIGN_AGENT_E2E_CONTROL_TOKEN` is configured anywhere, so the fixture
client throws before the first case reaches a browser. And **several assertions
are already enforced by the observation parser** in
`testing/e2e/harness/design-agent/fixtureControl.ts` before any test sees the payload —
the gap-free durable history, the 750 ms heartbeat spacing, the sub-second
presence gaps, a presence tick's telemetry class, checkpoint-id uniqueness, the
disabled-worker settlement values, and the canonical evidence's
actor/workspace/document fields. For those the test restates the schema the
parser has already imposed, so it has no discriminating power over them until an
independent observation replaces it.

The lines below therefore state what each case is FOR. A line marked
`(audit marker only)` has no oracle beyond a string the fixture reports about
itself.

### The vertical, and who is allowed to start one

- `DA-E2E-001 — happy-vertical` — A request carrying verified evidence runs all the way to one atomic commit: the run says it is working within a second, reaches a stable checkpoint, advertises exactly one candidate, refuses to write anything until the exact transaction is approved, and then lands as a single transaction the document, the collaboration stream and the browser all agree on — whose run and commit ids the panel shows, with the candidate chooser gone.
- `DA-E2E-PROFILE — selection` — A selection request that does not say enough about what to act on is refused before any provider is asked to work: no provider effect, no candidate, no document change, one `NEEDS_CONTEXT` outcome.
- `DA-E2E-PROFILE — edit` — The same for an edit request whose target is underspecified.
- `DA-E2E-PROFILE — repair` — The same for a repair request.
- `DA-E2E-PROFILE — redesign` — The same for a redesign request.
- `DA-E2E-PROFILE — migration` — The same for a migration request.
- `DA-E2E-SEC-001 — disabled-integrations` — Memory and the two code bridges, when switched off, settle as disabled rather than queueing: the run still reaches its stable checkpoint, nothing is dispatched to them, and no backlog is left behind (zero-dispatch and zero-backlog: audit marker only).
- `DA-E2E-SEC — cross-user-access-denied` — A request made as the wrong user is refused at every surface a run exposes — stream, artifacts, acknowledgement, approval, commit and rollback — and the legitimate run is left exactly as it was (audit marker only).
- `DA-E2E-SEC — cross-run-access-denied` — The same for a request naming a different run (audit marker only).
- `DA-E2E-SEC — cross-workspace-access-denied` — The same for a request from a different workspace (audit marker only).

### How a run is allowed to end without committing

Each of these reads one terminal outcome in the panel, confirms the server
recorded exactly that one, and confirms no canonical transaction exists.

- `DA-E2E-DECISION — validator-timeout` — A validator that does not answer in time fails the run outright; silence is not a pass.
- `DA-E2E-DECISION — validator-missing` — A validator result that never arrives fails the run; an absent verdict is not a favourable one.
- `DA-E2E-DECISION — validator-error` — A validator that errors fails the run and the error is recorded rather than swallowed.
- `DA-E2E-DECISION — repair-ineligible` — A candidate that does not qualify for repair is not repaired into acceptability; the run fails without committing.
- `DA-E2E-DECISION — repair-exhausted` — Once the repair budget is spent the run stops trying rather than retrying indefinitely.
- `DA-E2E-DECISION — portfolio-zero` — With no valid candidate the run abstains and says so, rather than offering an invalid one.
- `DA-E2E-DECISION — portfolio-one` — One valid candidate is offered for preview, and offering is not committing.
- `DA-E2E-DECISION — portfolio-many` — Several valid candidates are all offered, and the choice stays the designer's.
- `DA-E2E-DECISION-009 — partial-acceptance` — Accepting only some of a candidate's operations pulls in everything they depend on, and the approval that follows is bound to the reduced patch rather than the one that was offered (dependency closure and patch binding: audit marker only).

### Approval is a binding, not a button press

- `DA-E2E-APPROVAL — approval-expired` — An approval that has timed out cannot be spent: pressing Approve acquires no commit permit, the run stays waiting for approval, and nothing is written (expiry as the reason: audit marker only).
- `DA-E2E-APPROVAL — approval-revoked` — The same for an approval that was withdrawn (audit marker only).
- `DA-E2E-APPROVAL — approval-changed` — The same when the transaction the approval was bound to is no longer the transaction being committed: what authorises a commit is the binding, not the click that made it (audit marker only).

### Concurrent human edits

- `DA-E2E-REBASE-001 — safe-rebase-rereview` — A human edit that touches nothing the run touched is rebased under it, but an approval given before that edit is void: the run returns to candidate selection and the whole review is required again before it may commit (rebase applied, approval invalidated, rereview required: audit marker only).
- `DA-E2E-REBASE-002 — semantic-conflict` — A human edit that overlaps the run's own changes opens a conflict the designer can read on screen, and nothing is committed while it stands.

### One commit, however the infrastructure fails

Each of these reaches "Committed and synced", confirms exactly one canonical
transaction and one terminal outcome, and confirms the panel names that commit.

- `DA-E2E-DURABILITY — lost-commit-response` — A commit whose response never came back is reconciled from its receipt rather than attempted a second time (the recovery route itself: audit marker only).
- `DA-E2E-DURABILITY — crash-after-commit-before-projection` — A crash between persisting a commit and projecting it likewise resolves to the one transaction that persisted (audit marker only).
- `DA-E2E-DURABILITY — outbox-recovery` — An undelivered outbox message is redelivered rather than duplicating the commit it describes (audit marker only).

### Undoing a committed run

- `DA-E2E-ROLLBACK-001 — rollback-preserve-human-edits` — Rolling back a committed run undoes what the run did and leaves the human edits that landed after it in place; both the commit and the rollback stand as canonical transactions (preservation of the later edit: audit marker only).
- `DA-E2E-ROLLBACK-002 — rollback-conflict` — A rollback that cannot proceed without discarding a later human edit stops and shows the conflict instead: the later edit is untouched and no second transaction is written (the edit's survival: audit marker only).

### What the run says while it is working

- `DA-E2E-STREAM-001 — slow-first-token` — A provider slow to produce its first meaningful output does not make the run go quiet or lie: the run acknowledges the request within a second, paints presence that is telemetry rather than durable progress, and claims no checkpoint before there is one. (The heartbeat cadence it also asserts is pre-enforced by the parser.)
- `DA-E2E-STREAM-002 — semantic-checkpoint-cadence` — Checkpoints mark meaning rather than time: three distinct checkpoints arrive on an irregular cadence, each closed over what it depends on (cadence and closure: audit marker only).
- `DA-E2E-STREAM — stream-disconnect-replay` — A dropped connection is reported as degraded and then resumes from the last acknowledged event: the durable history has no hole in it, and the provider is not asked to start the work again.
- `DA-E2E-STREAM — duplicate-event` — An event delivered twice counts once, and does not re-run the work it describes.
- `DA-E2E-STREAM — sequence-gap` — A missing event is recovered from a snapshot rather than leaving a gap in the history the run is read from.

### Controlling a run in flight

- `DA-E2E-CONTROL-001 — pause-resume` — Pause and Resume are commands the server applies rather than local UI state: the run stops where it was told to and continues to its next checkpoint when released (durability of both commands: audit marker only).
- `DA-E2E-CONTROL-002 — steer-quarantine-late-result` — A steering instruction supersedes the direction in flight: work produced against the old direction is quarantined when it arrives late and never reaches the design (audit marker only).
- `DA-E2E-CONTROL-003 — take-over` — Taking over a run transfers control without restarting it: what has already been produced stands, the work is not repeated, and the run settles at `PREVIEW_READY` (non-duplication: audit marker only).
- `DA-E2E-CONTROL-004 — cancel-before-permit` — Cancelling before a commit permit is acquired leaves the document exactly as it was: one `CANCELLED_NO_COMMIT` outcome and no canonical transaction at all.
- `DA-E2E-CONTROL-005 — cancel-after-persisted-commit` — Cancelling after the commit has persisted cannot rewrite terminal truth: the run reports that the cancellation arrived too late, the commit remains the single canonical transaction, and there is still exactly one terminal outcome.
