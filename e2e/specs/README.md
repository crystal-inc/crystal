# E2E catalogue — every test and what it checks

One line per test, in plain language, describing the **product rule** it holds —
not how it is driven. Read it as logic: if a description sounds wrong, the test
is wrong, and that is the point of keeping this list.

Keep it current. A new `it(...)` without a line here is a rule nobody can review
without reading the code.

Deeper background for a group lives in a README beside its specs — currently
[`editor/components/instance-property-overrides`](editor/components/instance-property-overrides/README.md).

---

## editor / creation — making a shape

The shared runner defines a 12-case creation matrix for ordinary shapes and
containers: click and drag creation, resulting geometry, selection, naming,
tool reset, and undo. Each matching spec runs its assigned cases from
`creation.contracts.ts`. Frame is separate because its click size is
session-sticky rather than responsive.

| test                              | what it checks                                                              |
| --------------------------------- | --------------------------------------------------------------------------- |
| `CMN-CREATE-001 — Rectangle`      | the full creation contract for a rectangle                                  |
| `CMN-CREATE-002 — Ellipse`        | the same contract for an ellipse                                            |
| `CMN-CREATE-002 — Arrow — <case>` | the linear-segment contract for an arrow, one case per label                |
| `CMN-CREATE-002 — Line — <case>`  | the same for a line                                                         |
| `CMN-CREATE-003 — Polygon`        | the contract for a polygon                                                  |
| `CMN-CREATE-004 — Star`           | the contract for a star                                                     |
| `CMN-CREATE-006 — Section`        | the contract for a section, whose discrete click does not capture siblings   |
| `CMN-CREATE-007 — Slice`          | the contract for a slice, whose interior is click-through                   |

Frame has its own sticky-size creation contract:

| test                                                                                         | what it checks                                                         |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `CMN-CREATE-005 — a fresh click creates the baseline 100 × 100 frame`                        | a frame click starts at the session baseline size                      |
| `FRAME-DEF-001 — a preset size survives deselection and becomes the next click-created size` | a chosen frame size remains the click default after clearing selection |

Frame also has a held-pointer capture journey, on the two profiles that observe
the document itself — web and macOS embedded:

| test                                                                                  | what it checks                                                                                                                                                   |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FRAME-CAPTURE-001 — held pixels reveal content before one-step hierarchy settlement` | a held frame stays transparent over visible content, then reveals its fill, captures the child in Layers, and restores the exact hierarchy through undo and redo |
| `FRAME-CAPTURE-002 — <target> paints identically in the first settled frame` | run once for a component and once for an instance: what the held frame covered is still painted the frame after release, and stays painted through opening the inspector and selecting it in Layers |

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

### Variables

| test                                                                                 | what it checks                                                                                                       |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `TXT-DEF-025 — resolves one uniform variable source and creates raw properties`      | text bound to a variable creates from the variable's resolved value                                                  |
| `TXT-DEF-026 — treats a fixture as mixed provenance even when resolved values match` | two runs whose numbers agree but whose sources differ are still mixed, so creation does not adopt a value nobody set |
| `TXT-DEF-027 — an unresolvable variable preserves the previous complete snapshot`    | a broken binding falls back to the last good snapshot rather than the baseline                                       |
| `TXT-DEF-028 — resolves a typography variable to the seven raw creation fields`      | a composite typography token expands into every field it defines                                                     |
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

| test                                                                                                    | what it checks                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CMP-EDIT-001 — instance descendants keep allowed overrides across variants and reset by exact subtree` | instance menus appear only on instance roots and descendants; descendant transform and auto-layout fields are disabled while clip content remains editable; a descendant name override follows the same logical path across a variant switch; exact, subtree, and root resets clear only their documented scopes |

### Entry — how far one click goes

| test                                                                                                    | what it checks                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CMP-ENTER-001 — a completed double click enters a logical child that fills its instance`               | the positive half of the contract: two complete press/release pairs hand over the layer that covers its instance                                                     |
| `CMP-ENTER-002 — an open instance still does not give up its covering layer to one click`               | the half an ordinary drill gets wrong, and the one that tells the guard apart: with the instance already open, a single click must leave the instance selected        |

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
one exact baseline with undo/redo, and multi-parent horizontal flip with
one-step undo/redo. Both use only public node names, published handle
accessibility names, panel fields, and final document bounds.

Exact radial live-vs-commit geometry belongs to render-core. Transform E2E owns
only these two public lifecycle journeys.
