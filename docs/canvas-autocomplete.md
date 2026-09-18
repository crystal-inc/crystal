# Contextual canvas autocomplete experiment

## Current experiment (2026-09-18)

Autocomplete now offers **complete subtrees, radius, smoothing, opacity, spacing, alignment, effects, fills, strokes, blend modes, clipping, image adjustments/fit, typography, text vertical alignment and arrowheads** from examples on the current page. Style recipes use canonical Engine edit intents and Engine capability validation rather than a primitive-only whitelist. A single authored radius, width, height or opacity edit can also propose applying that convention to another relevant sibling. It does not require two identical edits. Create a new rectangle/frame near related examples, finish the gesture, and return to the Move tool. Jev receives competing complete changes and can select one or abstain. Names, nearby text, ancestry, child structure, geometry, recent actions and rejected suggestions inform its choice; elements can differ in size and appearance.

To try it, run `pnpm native:dev`, set **Autocomplete → Jev**, and create a new card next to two differently sized cards that already share a radius. The new card can receive that radius or a spacing suggestion. **Suggest** explicitly asks about the selected element when automatic inference is quiet. **Tab** or **Apply** accepts; **Escape** or **Dismiss** suppresses that operation on this target for the page session; Undo restores the previous state in one step. Off disables requests; Local chooses the first grounded candidate and is only a deterministic comparison, not semantic inference.

New-element completions can continue an existing row/column after just one authored creation, use spacing demonstrated elsewhere on the page for a single new item, or fill an empty/partial frame using a relevant frame elsewhere on the page. Existing child positions help identify what is already present; an exact structural match is not required. The series may have different widths and styles. Missing children use the reference's content/style and adapt edge spacing to the destination; this does not generate new copy. Select the last series item or an empty/partial frame and press **Suggest** to try without replaying its creation history. Jev can still abstain.

An insertion appears as a translucent, locked preview through the renderer's existing LocalScene overlay. Tab adds the exact proposed subtree as one Undo item. For a row/column series, it immediately previews the next item: Tab → Tab → Tab extends the same accepted pattern without another Jev call each time. Each step recalculates placement against the current document and stops at occupied space or the frame edge; this reuses the selected pattern rather than claiming a fresh model decision. Escape discards the pending preview and stops the chain without another document edit. Other gestures, other overlay owners, page changes and stale document revisions revoke the preview. The generator offers up to six insertion alternatives of at most 128 nodes each, competing with property changes within the shared candidate budget; occupied space and overflow are rejected. Frames and groups with content, text, images, vector paths and other ordinary paintable node types are supported. Whole subtrees retain their hierarchy and internal rotated geometry; placement still requires an unrotated root and ancestry for reliable collision checks. Inserting into Auto Layout, component/instance editing, and transferring token-bound content between parents remain outside this experiment. An internal Auto Layout subtree can be copied into a manually laid-out destination.

Circular examples are converted to the target's dimensions. Token-backed radii use the target's token/theme resolution and retain the binding. Explicit radius, width, height and opacity changes are protected from subsequent completion on that target. A small outline shows the proposed radius or position, with a source label. Editing text/properties and gestures retain their keyboard priority.

The panel and canvas show a queue of compatible proposals together. In Jev mode, the selected candidate comes first; further ranked candidates must independently pass suitability ≥0.70 and rank above `none`. Alternative values for the same property, overlapping insertions and dependent structural changes are excluded from the shared batch. **Tab** accepts the first visible operation, regenerates the remaining operations against the committed document and retains only exact operation matches. **Shift+Tab** accepts the entire visible queue as one Undo item. It never pre-accepts future unseen changes. Typing fields and menus retain their keyboard priority, and Shift+Tab navigates normally when no suggestion is active.

Property changes and missing-child insertions continue after the queue is exhausted: the original activity context is preserved and Jev can choose a new set or abstain. Accepted properties are protected against reversal. Extending an accepted geometric series remains immediate. Extra Tabs while waiting do not navigate away or pre-accept unseen changes. Escape cancels the pending decision or dismisses the whole visible queue.

**Suggest** also works with multiple selected elements and group containers. Frames and groups offer both container-level changes and changes to members, including nested containers, without changing the selection or ungrouping anything. One shared Jev request compares up to 12 alternatives across at most 32 members; it includes the original selection context and keeps operations within that scope. A directly authored container edit can also propose transferring that specific property to a relevant peer; manually requesting suggestions otherwise stays within the selected scope. Rows can extend inside a group; its bounds grow with the content rather than acting as a fixed frame boundary.

Scope is deliberately limited: current page, up to 12 complete candidates with up to 16 referenced elements in the shared context, plain editable elements (no component-instance targets or layout-owned movement). Context is bounded to 12,000 characters and 18,000 UTF-8 bytes, with optional child and style detail trimmed first, then lower-priority alternatives removed if needed. Component definitions may provide reference evidence, but full effective-instance retrieval, cross-document memory and learned workflow probabilities are not implemented. Retrieval supplies role evidence; this is not a persistent AI classification system for the whole workspace. The older exact repetition proposer remains a fallback candidate source for supported scalar edits. Jev failures never silently become Local selections.

Styles use the same transient LocalScene owner as insertion previews: shadows, blur, fills, strokes and other supported styles render on the actual target before acceptance, including entire populated containers. Previewing never changes the document. Uniform typography copies font family, size, weight, line height and letter spacing while preserving the target’s text. Deliberately mixed typography is not flattened. Collection identities are regenerated for the target; a changed style is protected just like an explicitly chosen radius. Token/expression-driven style recipes are skipped rather than silently detaching their bindings. Radius-token reuse remains supported by its existing specialized path. This is broader autocomplete, not coverage of every editor operation: Auto Layout reflow/insertion, component-instance overrides, arbitrary vector geometry and cross-document generation still require specialized handling.

A synthetic live `--effects --live` check selected a shadow on a populated frame (Choice 0.59, suitability 0.84, 870 ms, 3339 input tokens). The same shadow on its text child scored suitability 0.29 and was not queued. This is one smoke check, not a general quality benchmark.

Contextual selection asks one Choice plus one candidate-specific Noul per candidate in the same provider request. Each Noul question explicitly identifies its candidate, because question IDs are not visible to Jev. Choice probabilities rank competing operations; several useful alternatives may divide this mass. Noul independently assesses whether each specific change helps the current activity. The **experimental**, uncalibrated policy respects a winning `none`, otherwise picks the highest-ranked candidate whose own suitability is ≥0.70 and whose Choice probability exceeds `none`. A low-suitability winner can yield to another independently suitable candidate. There is no contextual majority or margin requirement; the legacy repetition path retains 0.8/0.15. The response preserves the full ranking, `none` probability and provider confidence. Choice confidence describes the distribution's concentration, not human acceptance probability; neither the Choice mass nor Noul suitability is a calibrated acceptance forecast. Hovering the suggestion icon shows the selected model scores. Suggestions still need use in real design sessions to judge their quality. See the provider's [confidence explanation](https://docs.typesafe.ai/confidence), [Choice primitive](https://docs.typesafe.ai/primitives/choice), and [Noul primitive](https://docs.typesafe.ai/primitives/noul).

Small synthetic end-to-end check of the actual context generator and Jev adapter:

```sh
node --import tsx scripts/canvas-autocomplete/contextual-smoke.ts
node --env-file=apps/server/.env.local --import tsx scripts/canvas-autocomplete/contextual-smoke.ts --live
```

Only `--live` sends a request; both commands use a disposable synthetic document. The live check selected radius 16 from two alternatives (radius and computed spacing), with winning mass 0.74, margin 0.49, suitability 0.85, 1180 input tokens and 822 ms provider-call time. This is one smoke check, not a quality/latency benchmark or a test of the native UI's network path.

Provider capabilities and research limits: [Jev research](research/jev-contextual-capabilities.md) and [interaction literature](research/contextual-canvas-autocomplete-literature.md).

## Previous exact repetition baseline

Canvas continuation offers to finish a repetitive change you have already started. It is an opt-in experiment: **Off** disables it, **Local** uses deterministic repeat detection, and **Jev** asks the configured server selector whether to show the same locally prepared change. Jev can select or decline a candidate; it does not generate operations. This experiment has not established prediction quality for real design sessions.

## Native development

Run `pnpm native:dev` from the repository root. If the private server checkout provides its full native launcher, that launcher is used. Otherwise the command starts the standalone canvas experiment: the Jev backend on localhost:3011, the native Vite frontend on localhost:5172, and the existing Tauri development profile. This fallback uses local documents and does not enable sign-in, document sync, or server-run design generation. It reads `apps/server/.env.local` on the backend only. Ctrl+C stops the processes started by this command; occupied ports are reported rather than taking over another session.

Frontend changes reload through Vite. The standalone Jev backend does not watch source files: restart `pnpm native:dev` after changing the selector or server environment. This iteration changes that backend and therefore requires a restart.

## Using it

Choose Off, Local, or Jev in the editor's canvas continuation control. Make the same scalar change on two distinct, ordinary sibling elements. Supported properties are width, height, opacity, uniform corner radius, and corner smoothing. The original value, new value, shape/style signature, and other supported scalar properties must match. The candidate contains untouched matching siblings with the original value.

The preview identifies affected targets and the property change. **Tab** accepts a current suggestion; **Escape** dismisses it. An accepted continuation is one undo step. Acceptance rechecks the frozen candidate; a changed or stale document cannot silently receive an old suggestion. Typing and other editing contexts retain their normal keyboard behavior.

Locked or hidden elements and ancestors, component/instance content, driven property values, and layout-owned geometry are excluded. Width/height continuation also excludes containers with children. The bounded scan considers at most 64 siblings and proposes at most 32 targets. One edit, editing the same node twice, or different before/after values is insufficient. Repetition can still be misleading: two disabled buttons becoming translucent does not mean an enabled sibling should change.

Jev requires `TYPESAFE_API_KEY` in the **server environment** and authenticated access to the workspace. Never put that key in a browser/Vite variable or ship it with the native app. Missing provider configuration is reported as unavailable. The selector uses a fixed model and endpoint, a 1500 ms provider deadline (1800 ms in the client), and no retry; it may abstain. Jev mode sends the bounded edit summary and candidate description to TypeSafe. Local mode does not use the provider.

## Reproducing the synthetic comparison

From the repository root, with workspace dependencies installed:

```sh
node --import tsx scripts/canvas-autocomplete/evaluate.ts
node --import tsx --test scripts/canvas-autocomplete/metrics.test.ts
```

The default evaluation performs **no network requests**, regardless of whether an API key is present. It builds real Yjs-backed engine graphs, captures before/after checkpoints, detects edits, and calls the actual product candidate proposer. It checks exact candidate targets and compares labeled useful changes with insufficient, incompatible, locked/hidden, already-applied, and semantically misleading cases. It measures proposal behavior; editor recording, acceptance, and undo are covered by the feature integration tests.

For a deliberately enabled live comparison, make the key available through your usual server-side environment setup, then run:

```sh
node --import tsx scripts/canvas-autocomplete/evaluate.ts --live
```

This command requires the initialized server submodule and calls its actual Jev selector, using synthetic data only. It bypasses the authenticated HTTP router, so it does not test authorization or browser-to-server latency. It makes one sequential request for each generated candidate (currently six); checkpoints without a candidate produce no provider call. The application baseline and Jev receive exactly the same candidate. A missing or blank key fails before any request. The script does not load or print `.env` files.

Optionally append `--output /tmp/canvas-continuation-metrics.json` to save the same metrics emitted on stdout. Reports contain fixture IDs, labels, decisions/reasons, latency, token usage, and estimated known cost; no contexts, descriptions, raw responses, or credentials. Latency summaries include failed calls. Zero usage on a failed call means cost is unknown, not necessarily free. Cost arithmetic uses the research price of $0.042 per million input tokens; verify current pricing before budgeting a larger run.

The local baseline intentionally produces a false suggestion for the semantic-exception fixture. Its continued appearance is useful evidence about the candidate generator's limits. Do not tune that case away by changing its usefulness label. Jev's results should be compared with the baseline, not assumed better. A single small synthetic run, particularly its tail-latency percentiles, is not a production benchmark or calibration study. The [research note](research/jev-autocomplete-research.md) describes a broader evaluation with held-out sessions, coverage, abstention, and regional latency.

## First live smoke run

On 2026-09-18 (Europe/Warsaw), six synthetic requests to `jev-1.13.0` produced five correct selections and one correct abstention for the semantic exception. The local baseline selected that exception incorrectly. Observed provider-call latency ranged from 260 to 739 ms; reported input usage totaled 2729 tokens, approximately $0.000114618 at the research price. The [metrics](research/jev-canvas-autocomplete-smoke.json) include all 13 checkpoints; seven had no candidate and made no provider call.

An earlier six-request run with an 800 ms budget timed out three times. The experiment now allows 1500 ms at the provider and 1800 ms in the client, without retries. The repeated tiny corpus may benefit from warmed connections or provider caching; these timings are not a production latency guarantee. Credentials were supplied only to the temporary process environment, never saved in the repository.

## New-element smoke

`node --env-file=apps/server/.env.local --import tsx scripts/canvas-autocomplete/contextual-smoke.ts --insert` proposes a third gallery tile from two differently sized tiles. Append `--live` to send that synthetic proposal to the actual Jev adapter. The default makes no network request.

The current insertion fixture records only the most recent tile's creation; the first tile is existing workspace evidence. `--transfer` instead records one radius edit (16 → 24) and proposes following it on other metric cards. Two live checks of the revised policy selected the insertion (Choice 0.87, suitability 0.74, 849 ms, 1441 input tokens) and radius transfer (Choice 0.88, suitability 0.80, 703 ms, 1425 input tokens). These are synthetic adapter checks, not calibration or native UI network tests. Focused verification passed 43 client feature tests, 14 selector tests, four contract tests, client type checking and feature lint.

A single synthetic live insertion check on 2026-09-18 sent both a radius candidate and a third-tile candidate to Jev. It selected the insertion with probability 0.88, margin 0.78 and suitability 0.79; the adapter reported 860 ms and 1281 input tokens. This checks the real selector path, not native rendering or general recommendation quality.
