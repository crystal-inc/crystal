---
name: "@repo/crystal-format architecture"
description: "Architecture and API docs for @repo/crystal-format"
globs: "packages/crystal-format/**"
applyTo: "packages/crystal-format/**"
---

# @repo/crystal-format

The `.crystal` text format and the one bridge between it and a `WorkspaceDoc`. Agents, autocomplete, export and import all read and write the design through this package; nothing else serializes the document for them.

**Dependencies:** `@repo/engine`, `@repo/workspace`, `@repo/paint`, `@repo/shared`, `yjs`, `fflate`. No React, no state management, no network.

## The model in the middle

```
        print / parse              fromWorkspace / CrystalProjection
text  ◄──────────────►  CrystalDocument  ◄──────────────────────────  WorkspaceDoc (Yjs)
                          │  diff / merge3                                     ▲
                          └────────── CrystalPatch ──────────── applyPatch ────┘
```

`CrystalDocument` is `Map<id, CrystalNode>` + one sibling-order list per parent + tokens + pages. Line numbers do not exist in it: a `CrystalPatch` addresses nodes by id and attributes by name, and `merge3` merges disjoint attribute edits on the same node. `applyPatch` is the ONLY writer into Yjs: one `doc.atomic`, `canAcceptChildInGraph` before every add or move, and, for an agent, refusal to remove a page.

## Folder layout

```
src/
├── model/       types, document helpers, canonical numbers, canonical.ts (THE canonical-JSON helper),
│                tags, attrs.ts (THE attribute table), paintShape.ts (minimal fill/stroke/effect check),
│                inlineData.ts (data URLs shown as handles, and resolved back)
├── text/        values, tokenizer, parse (strict / lenient), print (canonical), richText, tokensSection
├── diff/        patch types, diff, applyPatchToModel (pure), merge3, reorder (sibling-order + fewest-moves)
├── scene/       fromWorkspace, nodeConversion, tokensConversion, applyPatch, CrystalProjection, assets
├── window/      readWindow(): focus + ancestors + nearest siblings expanded, the rest collapsed to one line
└── container/   pack / unpack of the .crystal zip (design.crystal + manifest.json + assets/)
```

## Format rules (v1)

- Sections in order: `<Tokens>` (one per set, one token per line), `<Themes>`, then `<Page>`s. Component sets stay inline on their page — there is no `<Components>` tag; `readWindow()` pulls a referenced set's page in when needed.
- Tags = engine `NodeType` (`Frame`, `Rect`, …) plus derived `ComponentSet` / `Variant` / `Instance` (frames carrying a marker component — `axes`/`defaultVariant`, `variant`, or `of`, in that priority order).
- Attributes are short names from `model/attrs.ts`, printed in `ATTR_SPECS` table order; `x y w h` always print, everything else only when it differs from the type default. Auto-layout follows the engine's `FlexLayout`: a container prints `layout` (`row`/`column`) plus its companions `justify`, `align`, `distribute`, `gap`, `padding`, `wSizing`, `hSizing`, `wrap`, `reverseZ`, `wrapAlign`, `wrapGap`, `strokeInLayout` — each omitted when it equals `DEFAULT_FLEX_LAYOUT`, and the whole group prints together the moment any member differs; a flex child prints `absolute`, `sizeW`, `sizeH`, `minW`, `maxW`, `minH`, `maxH`. `fill="#hex"` and `stroke="#hex" strokeWidth strokeAlign` are shorthands for one plain solid paint, printed only when the 4-decimal canonical color round-trips exactly through 8-bit hex; anything richer (multiple fills/strokes, a gradient, an image paint, a lossy color) prints as the JSON array. Bindings ride on `bind={…}` (raw `valueSources`) in v1.
- `behavior={[…]}` carries the node's behavior entries as one JSON array, printed after `bind` with every `<` as `\u003c`, and only when there is at least one entry; `behavior={[]}` is no attribute at all — strict and lenient parse both drop it silently (`AttrSpec.absentWhen`), leaving no component. Strict parse rejects the whole value when it is not an array, exceeds the engine's per-node cap, holds an entry the engine's validator refuses, or repeats an id; lenient parse repairs entry by entry — it drops each invalid entry (the diagnostic's `detail` names it, its message carries the engine's reason, and `loss: 'part'` with `partId` marks the dropped entry; a non-array value is `loss: 'value'`), generates a missing id, regenerates a duplicate one and keeps at most the cap. An entry's `description` and `params` ride inside its JSON (param numbers at the format's 4 decimals); strict parse also rejects the value when the engine's `repairBehaviorEntry` would change an entry (an invalid or untrimmed description, a dropped or clamped param), while lenient parse keeps the entry, drops that description or each invalid param on its own, clamps an out-of-range number and reports each change under the entry. A `Slice` refuses the attribute. A collapsed `readWindow` line prints `behaviors="<n>"` instead of the entries (`AttrSpec.collapsedSummary`); both parsers accept and ignore every summary name in `SUMMARY_ATTRS`, and a summary name may never collide with a real attribute (asserted when the table loads). A collapsed line is therefore a summary, not replace input: feeding it back as a replacement would not round-trip the behavior.
- Token lines are `path: type = json` with an optional trailing ` -- "description"`; a path may contain `:`. Every Token type the engine registry defines (`TOKEN_DOMAIN.types`) is accepted. Every `<` inside a line's JSON prints as `\u003c`, so no value or description can close its `<Tokens>` section.
- `<Text>` content is inline markup: `<b> <i> <u> <s> <span size= family= … sizeRef=…>`, blocks `<p align= spacing= indent=>`, lists `<ul style=> <ol start=> <li>`; `& < >` and newlines are escaped.
- Numbers: at most 4 decimals. Two-space indent. `parse(print(doc))` is `doc` and `print` is a fixed point — pinned by `__tests__/text/invariants`.
- `parse(…, { mode: 'lenient' })` never throws: it closes a truncated tail, generates missing ids, renames duplicates and drops invalid attributes, each with a diagnostic carrying the node id and attribute name. A `layout` / `stroke` companion (`gap`, `strokeWidth`, …) validates its own value and is reported — and dropped — under its own name, the primary keeping that companion's default; after each drop the node is re-validated (bounded by its attribute count), so a companion orphaned by a dropped primary goes too and each dropped attribute is reported once.
- `componentsFromAttrs` checks JSON fills / strokes / effects and `blend` with a MINIMAL shape check (`model/paintShape.ts`): a known paint type with its required fields, a known blend mode / effect type. Full component validation is engine-owned (see Known follow-ups).
- Canonical JSON — for equality and printing — goes through `model/canonical.ts` only: an explicit per-string budget sized to the engine's serialized-document bound (a data-URL image `src` or a long text run is an ordinary value), and `undefined` treated as absent.

## Patches

`diff(a, b)` emits ops in one fixed order: `baseFontSize`; token-set removes, then adds/updates, then `tokenSet reorder`; then, set by set (in the target's set order), that set's token removes followed by its token `set`s; `themes`; page adds/renames; removes of RE-ADDED TOPS (the top of every subtree whose own type changed — a type change re-adds the whole source-side subtree, a documented limitation); ONE placement pass in pre-order of the target document, interleaving `add` (absent from the source, or re-added) and `move` (parent changed, or a page root whose page changed) so a child's parent already exists — and already sits on the right page — by the time the child is placed; removes of GONE TOPS (top of each subtree missing from the target and not re-added); reorders; sets (`attrs` + `unset`); texts; page removes. Page reordering is not diffed in v1. `applyPatchToModel(a, diff(a, b))` equals `b` — pinned by `__tests__/diff/invariants`.

`merge3(base, ours, theirs, { sameAttr })` rebases `ours` onto `theirs`. Disjoint attribute edits on the same node merge (`behavior` is one attribute, so two sides editing different entries of it is a same-attribute edit); the same attribute edited on both sides resolves by `sameAttr` and is reported, except when both sides made the identical change, which is silent. Theirs' removal beats an edit ours made inside the removed subtree. Ours' own removal of a node is dropped (kept) when theirs added or moved nodes into that subtree, or kept an escaped descendant alive elsewhere — theirs' placement work is never silently destroyed — and is otherwise applied (reported) when theirs only edited inside it. A node whose type changed re-adds its whole subtree as one all-or-nothing group: a fixpoint pre-scan settles every group's and every new node's placement (against theirs' removals/moves and against ours' own adds and page adds) before anything is emitted, so a group is cancelled — theirs' state of that subtree is kept instead — the moment any non-excluded member's placement dies; a member theirs removed is individually excluded from the re-add rather than cancelling the whole group. Page and token-set removals mirror the same node rules. A move whose destination sits under the moved node on theirs' side is a `cycle` conflict, dropped, and never treated as an escape; the check walks the destination's ancestors as the patch meets them — theirs' tree plus the placements ours emitted before that move — so an inversion ours makes on its own (lift the child, then nest the old parent under it) is not a cycle. Pinned by `__tests__/diff/invariants/merge3.invariants.test.ts`: disjoint edits commute (x onto y equals y onto x, no conflicts), and a merge against an untouched side reproduces the other side.

## Applying a patch to the workspace

`applyPatch(workspace, patch, options)` is the only writer into Yjs. The whole patch runs inside one `workspace.atomic(options.label, …)`, so it lands as a single undo step. Every `add` or `move` is checked with `canAcceptChildInGraph` before it is written, and so is a `set` that adds or removes an `instance` / `componentSet` / `componentVariant` marker (against the node's parent and every existing child). With `options.authority = { kind: 'agent' }`, the agent may edit the whole document. An agent may not remove a page. Every rejected op is reported in `ApplyResult.rejected` with one of a closed set of reasons (`cannot-accept-child`, `missing-node`, `missing-parent`, `missing-page`, `invalid-attrs`, `id-collision`, `engine-error`, `not-allowed`); every other op in the patch still applies — each op validates before it writes, and runs under a per-op guard that turns an unexpected engine throw into that op's `engine-error` instead of rolling the whole patch back (a throw part-way through an op can leave that op's earlier writes; Yjs has no nested rollback). A theme group whose active theme is not one of its themes is rejected before the store is asked. A cross-page `move` builds the reparented subtree on the target page, adds it there in full, and only then removes it from the source page, rolling the target-side add back if any step fails. A `reorder` moves only the siblings outside the longest run already in order (moving one of 1000 siblings is one `moveNode`). A `page add` and a `tokenSet add` land at their `index`. Token-set status updates preserve active theme assignments. A token-set rename that would collide with another set's current name goes through a temporary, per-id-unique name first, so a name swap between two sets never rejects on the intermediate collision. `tokenSet reorder` maps directly to `TokenStore.reorderSets`.

## Reading the workspace

`CrystalProjection` is a live, incrementally updated `CrystalDocument` over a `WorkspaceDoc`: a change batch touching k nodes updates its index in O(k + affected sibling lists) — never a full re-projection — and it stays correct across a cross-page move by resolving each sibling-list key against the page that currently owns it. Publishing the batch is not O(k): `commit()` builds a fresh immutable snapshot, copying both the `nodes` and `childOrder` Maps, so each batch costs O(n) overall. `readWindow(doc, { pageId, focusIds, maxChars })` computes true marginal printed-text costs against one final render rather than re-rendering the whole document per candidate, expands the focus subtrees, their ancestors, and any component set they reference — together with that set's own ancestors, so a set inside a collapsed Section is actually printed — unconditionally, then grows the result by nearest-first candidate siblings that fit the remaining budget (a candidate is charged for every set it newly references and those sets' not-yet-expanded ancestors); it prints the focus page first, then every newly referenced component-set page in first-reference order (the printer's own `pageIds` option honors that exact order). Because only a newly pulled page's `<Page>` wrapper is charged against the budget — not the already-collapsed roots that page happens to carry — the returned text can exceed `maxChars` by those collapsed lines.

Inline data is shown as a handle, not as bytes. An Image node imported from the web stores its `src` as a `data:` URL, and one photo can be megabytes of base64 a reader can do nothing with. `readWindow(doc, { …, inlineData: 'elide' })` prints every data URL longer than `MAX_VERBATIM_DATA_URL_CHARS` (256) — in any string attribute, including inside JSON-valued ones — as `asset:<media type>;sha256=<24 hex>;bytes=<decoded size>`, and measures its budget on that text; the default `'keep'` prints values verbatim (canvas autocomplete keeps it). `model/inlineData.ts` owns both directions: `elideInlineData` / `elideDocumentInlineData` (memoized per immutable node in a `WeakMap`, so a node without a long data URL comes back as the same object), and `resolveInlineData(fragment, sources)`, which rewrites the handles in text a reader wrote back to the data URLs they name in the documents it was shown, and lists any handle that names nothing. The storage model is unchanged: only the printed text differs.

`pack` / `unpack` (in `container/`) round-trip a `CrystalBundle` (`.crystal` text + images + fonts) through a zip with a `manifest.json` that hashes and sizes every entry. `unpack` never throws: a hostile or malformed container is rejected as `{ ok: false, error }`. The manifest shape is validated structurally before anything in it is trusted, decompression is bounded per entry (`MAX_ENTRY_BYTES`, overridable per call via `unpack(bytes, { maxEntryBytes })`) as well as in total (`MAX_CONTAINER_BYTES`), and the manifest and the zip's actual entries must agree in both directions — an asset the zip carries but the manifest never listed is rejected, and so is one the manifest lists but the zip never carries.

## Known follow-ups

- Full component validation is engine-owned: `validateComponents` (the native-snapshot validator in `@repo/engine/serialization`) is not exported from any engine subpath, and this package adds no engine exports, so `componentsFromAttrs` runs only the minimal local paint / blend / effect shape check. Wiring the engine's total validator in is stage 3.
- `applyPatch` bypasses `WorkspaceActionRunner` (no action origin / commit listeners), and that is decided rather than open. It has two callers: `.crystal` import (`@repo/product` `features/crystal-file`), which runs it once to populate a new workspace before that workspace is registered, and the server's document runtime, which applies an agent's patch through its typed command path (`crystal-patch-v1`) and publishes the result as an ordinary authored update. The client never applies an agent patch itself.
- The engine rounds `x y w h` to whole pixels on write for every type without exact transform precision, so fractional geometry in a `.crystal` file does not survive `applyPatch` exactly. This package does not report it; the product's import counts those values up front and shows them as one `Geometry` warning (see the `@repo/product` README, File exchange).

## Verification

```bash
pnpm --filter @repo/crystal-format test
pnpm --filter @repo/crystal-format check-types
pnpm --filter @repo/crystal-format lint
```
