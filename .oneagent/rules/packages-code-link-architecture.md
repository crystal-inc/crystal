---
name: "@repo/code-link architecture"
description: "Architecture and API docs for @repo/code-link"
globs: "packages/code-link/**"
applyTo: "packages/code-link/**"
paths:
  - "packages/code-link/**"
---

# @repo/code-link

Crystal reads web project sources through `@repo/code-link/source-web`.
`readWebScreens` discovers routes in HTML, React/Next, Vue/Nuxt,
Angular and Svelte/SvelteKit projects. Each screen includes a tree of
elements, local styles and UTF-16 source ranges. The readers use parse5,
Babel and the framework parsers to resolve authored UI, local components
and supported constant expressions. They report dependencies on runtime
state. The product supplies layout and converts the result to canvas layers.

The live contract engine accepts a host that can run the project and capture
its output. It identifies the literals that control visible properties, derives
components, tokens and bindings, and compares changes in either direction.

## Model

```
sources (path → text) ── probe ──▶ ProvenanceMap ── derive ──▶ Derivation
        ▲                   │                                 ├─ emitCrystal → .crystal text
        │              Execution (host)                       └─ buildContract → Contract
   applyEdits ◀── verifyPlan ◀── planDesignToCode ◀── check(contract, designState, frame, sources)
```

- **Frame** (`frame.ts`): what a program shows, captured at a system boundary
  (the browser's layout tree, Core Animation layers). Boxes plus resolved paint,
  and what a box is GIVEN (`stated`): its sizes and spaces, its link, id, `data-*`
  and `aria-*`. A box that moved says little; what it is given moves only when a
  constant does, so that is how a constant shared with another box is seen
  (`stated.ts`).
- **Literals** (`literals.ts`): one scanner for C-family languages, CSS and
  markup. It reads numbers, colours (`#rrggbb`, `0xRRGGBB`), strings, copy
  between tags, and **symbols**: each token of a class list. Every literal
  carries its language region (`js`, `css` or `markup`), and a colour the alpha
  its spelling has. It reads a file in one pass, whatever is in it.
- **Sites** (`sites.ts`): where the grammar of a JS, TS, JSON, Svelte or Vue
  file has a value (a string, a number, a JSX attribute or text). What only
  looks like one (a type, a key, a module name) has no site: it is never put on
  the channel and never written. A site names the function its value is an
  argument of.
- **Probe** (`probe.ts`): nudges literals in groups through an `Execution` and
  splits the groups that change something. Each literal is `visual` (with its
  effects), `structural` (the output changes shape; confirmed three times) or
  `inert`; a literal whose run got no answer is `unmeasured`, which is no
  verdict. Before probing, it measures the program's noise floor by running
  it unmodified again; properties that move on their own are reported in
  `unstable` and never attributed to a literal. An effect includes a property
  that appears or disappears.
- **Derive** (`derive.ts`): turns the evidence into design structure:
  - a binding is a literal that equals a property, or the only number that
    moves it when the property is a multiple of that number (`rem`). A computed
    property (a width made of text and paddings), a share of something (`50%`,
    `vh`) and one of several numbers of a corner radius stay unbound;
  - a reference lists what else its literal decides that no binding says
    (`alsoDecides`), in words: a padding of a box the design does not state, a
    link made of a text;
  - a token is a NAMED constant;
  - a component is a set of siblings driven by the same literals, and its props
    are the texts that differ per instance, named after their field. Siblings
    that differ in anything else are no component: it would state one value for
    all of them;
  - auto layout is confirmed by a gap or padding literal.
- **Layout and radius** (`layout.ts`, `radius.ts`): the one way gap, padding and
  corners are read, when a design is derived and in every comparison after it.
  A radius is a number, or `"tl tr br bl"` when the corners differ.
- **Contract** (`contract.ts`): the last state design and code agreed on, with
  every binding, the lines of the bound files as they were agreed on (`lines`),
  what moves on the page by itself (`unstable`) and the live-channel tier it was
  mapped at (`channelTier`). `layers` and `tokenSets` are how every layer and
  token was, for the changes nothing compares (`look.ts`). It is stored next to
  the code as
  `.crystal/contract.json` and may be committed: `lines` holds hashes, so none of
  the user's source is in it. `retargetContract`
  holds the same contract over a copy of its design with other layer ids (a
  variant of a page); a layer that exists only inside an instance moves with
  its instance and master. `reagree` moves what is agreed only to what both
  show; a value the design does not state now (its layer or token was deleted)
  stays as it was, or it would pass for a change of the design once it is back.
  A size inside a component that only follows from other values is agreed by the
  code alone; one that a constant is (`equals`) stays listed.
  Read the file with `readContract`: it refuses a
  contract of another `CONTRACT_VERSION` with a message for people. Raise the
  version whenever what a contract remembers changes shape or meaning.
- **Emit** (`emit.ts`): the derived design as canonical `.crystal` text — the
  spelling every later write of the file produces, so a sync changes only what
  moved.
- **Check** (`check.ts`): three-way verdicts per attribute and token:
  `code-ahead`, `design-ahead`, `agreed` or `conflict` (`differs` for the ones
  somebody has to act on). Each comes with the literal that decides it, relocated
  in today's sources. A gap or padding no constant decides is what the content
  leaves free: it is reported only when the design moved it. Design and code
  agree only when `notCarried` is empty too. Only the layers of the contract are
  looked at: an element that exists in the code alone is not mentioned, and one
  that the code alone took out of a row makes the next ones pass for it.
- **Not carried** (`look.ts`, `details.ts`): what the design changed and nothing
  compares, in words, by layer or token. No list says what to look at: every
  attribute the format has is noticed, by its own name where it has no nicer one,
  unless `NOT_THE_DESIGN` gives the reason why it is no part of the design. A
  change that `check` speaks of is not said twice. What an instance says
  otherwise than its component (`overrides`) is listed by the layer it is said of;
  it is never carried to the code. Whatever Crystal itself does to a page
  (placing, copying, following the code, saving and opening) must leave the list
  empty: a value is brought to the form the canvas keeps, one taken from a token
  is known by the token, a size or place the layout computes is not compared, and
  the ids a value names are translated for a copy. An attribute that is new in the
  format needs a value in `__tests__/details.test.ts`, which fails until it has
  one.
- **Met** (`met.ts`, `elements.ts`): a change of the design that nothing compares
  is agreed on once the page shows it as well, as an `agreed` item: a layer that
  is hidden or gone, an opacity, a border that is one plain line all round (its
  width and colour, not how it lies on the edge), a font, a place, a first fill.
  Every card of a component has to show it. Layers taken out on both sides move
  the ones after them to other places (`Report.nodes`), which is believed only
  when each shows what it is known by there. What the page tells nothing of (an
  alignment, an order, a value of one instance, a layer that was added) is
  `unseen`: only linking again agrees on it.
- **Instances** (`instance.ts`): a layer inside an instance has the component's
  values only while the design still shows it there. Once the instance is
  deleted, detached or shows another component it claims nothing: no value of it
  is written into the code, and no change of the code is written through it into
  the component. `notCarried` says what became of the instance.
- **Follow** (`follow.ts`): what the code changed, carried into the design. What
  an instance shows belongs to its component, except the size of the instance and
  a text that is a property. A layer that speaks for several takes a change only
  when the code shows it wherever that layer is shown; the change of one card
  stays `code-ahead`.
- **Anchor** (`anchor.ts`): finds a literal again by matching the agreed lines to
  today's as a tree: a block by the names in it, a line by its block and by the
  lines beside it, a value by the name it is written under. It answers the
  literal itself or nothing: where a twin fits as well, there is no answer and
  nothing is written. A reference that is not found stays as it was last seen, so
  it is found when its text comes back.
- **Sync** (`sync.ts`): carries design moves into the code. The design diff
  decides the reach of a change: when every attribute a constant decides
  moved, the constant changes; otherwise the change becomes an agent task
  with the reason. An attribute the check does not compare counts as not moved.
  A constant is changed only while its record says what the layers bound to it
  show: in a list whose entries moved, a layer shows another entry than it did.
  A layer that let go of its token never changes the token's constant. A text is
  written only where it is nothing but a text: not as the argument of a call, and
  not while the same string stands elsewhere in the sources. Rules of a style
  sheet that use the constant and that the page does not show do not stop an edit;
  they are listed on it (`alsoUsedBy`, `usedBy.ts`).
- **Verify** (`verify.ts`): the last step before a write. The plan was worked out
  from a program that ran earlier, so it is tried on a private copy first.
  `verifyPlan` accepts an edit when the layers it is for (`intends`) show the
  design's value and nothing else on the page moved. A change that lays nothing
  out (a colour, a corner) is tried without the ones that do: beside them, a box
  it moved would pass for their doing. The accepted edits have run together; each
  refused one becomes an agent task that says what else moved.
  When a look is not clean it looks at the same programs again: what differs
  between two looks at ONE program moves by itself (time, random, data) and
  counts for nothing. A host writes only what this returns, and nothing when it
  rejects (`CaptureBusyError`, `CaptureCancelledError`).
- **Spelling** (`spell.ts`): the source text that makes a literal hold a value,
  escaped for its place and read back through the grammar. A value the place
  cannot surely hold (a token reference, a colour still to be mixed, a line break
  in JSX text) has no spelling and becomes an agent task, never a write.
- **Colour** (`color.ts`): both sides are compared as sRGB hex, whatever colour
  space they are spelled in: the stock Tailwind v4 palette is `oklch()`, and a
  browser answers with it. What sRGB cannot show is cut off channel by channel,
  as the browser paints it.
- **Channel** (`channel.ts`): rewrites literals once into lookups with their
  value as fallback (a JS table, CSS `var()`), so a running program takes new
  values with no rebuild. `channelSafe` marks literals (CSS declaration
  values) that can go on the channel without a prior probe; what Sass computes
  with while it compiles is not one of them.
- **Design** (`design.ts`, `designTree.ts`): what a `.crystal` text claims,
  read with Crystal's parser, with instances resolved. `designLayer.ts` reads a
  fill (its opacity is part of the colour) and a text (a paragraph is a line; a
  size or a weight only some of it has is not stated). A token is followed to
  the constant value it ends at (`designTokens.ts`); an expression or a modifier
  is not a value a constant can hold.
- **Web boundary** (`web.ts`): code a host runs in a page. `pageScript`
  freezes the clock (`Date`, `performance.now`, frame timestamps) and hands
  the program its overrides. `captureFrameInPage` pins animations and reads
  boxes and computed paint once the document holds still. Corners are in pixels
  as they are drawn: shares of the box resolved, overlapping ones shrunk. Stated
  sizes come from the typed style map, which keeps `auto` and shares apart from
  what they came to; without it only paddings and gaps are stated.
- **Link** (`link.ts`): maps a project through the channel behind a
  `LinkHost`, which runs private copies of the project and captures them.
  It measures a reference copy and its noise floor, then puts literals on the
  channel at the widest `CHANNEL_TIERS` tier (`code` → `values` → `styles`)
  whose instrumented copy, with no override, shows exactly the reference. A
  tier that changes the program, or fails while it is looked at, is narrowed,
  never trusted. Literals left
  off the channel, or never measured, are reported as `unmapped`. A host's
  `capture` rejects with `CaptureBusyError` when it gave up waiting for a free
  capture (no verdict on any literal, no narrower tier) and with
  `CaptureCancelledError` when the run is called off (the whole run ends, with
  no partial map). `instrumentAtTier` puts a
  project on the channel at a contract's tier again, so every later
  comparison runs the copy a live view follows.
- **Live** (`live.ts`): an instrumented web document carries a prelude that
  reads the override table from the page address (`#crystal-live=…`):
  style values apply in place, values in code reload the page.
  `liveOverrides` turns the design as it is now into that table. Without a
  table in the address the prelude leaves the page's own alone.
- **Connect** (`connect.ts`): design first. `matchDesign` finds every layer
  of an existing design in what a program shows (text, colour, box) and lists
  what it does not show yet; `connectBrief` is that list as a brief for
  whoever writes the code; `bindDesign` binds the design as it is — its ids and
  token names — to the literals a probe found. The tolerances of the match are
  for finding a layer, not for agreeing on it: the contract holds what the
  program shows, so a weight, a size or a place that is a little off stays a
  change of the design. A bound attribute is held to its token's value
  (`designTree`), as the canvas draws it.
- **Project files** (`projectFiles.ts`): which files of a project are sources —
  the one rule every host reads a project by; a lock file is not one. Crystal's own `.crystal/` state
  is read but never scanned for literals (`isCrystalState`).

## Hosts

A host supplies the `Execution`:

- by rebuilding: run the project from a copy with `nudgedSources(...)`;
- or through the channel: start it once with `instrument(...)`, then pass
  `pageScript(...)` per run (`mapThroughChannel` does all of this).

It also supplies the capture. `apps/cli` is the reference host for the web
(Playwright).

## Testing

```bash
pnpm --filter @repo/code-link test
pnpm --filter @repo/code-link check-types
pnpm --filter @repo/code-link lint
```

Tests drive a small in-memory program (`__tests__/_program.ts`) whose
renderer reads its sources by value through a theme object, records and a
style, so the probe has to find the mapping exactly as on real code.
`__tests__/_viteProject.ts` is a React and TypeScript project that is really
compiled and run through the channel, and `__tests__/_records.ts` a page of
records on it. The properties in `__tests__/invariants` hold every write to one
rule: the file still parses and only the intended literal changed, or nothing
did, whatever ordinary edits the code went through since it was agreed.
