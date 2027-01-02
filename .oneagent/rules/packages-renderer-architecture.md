---
name: "@repo/renderer architecture"
description: "Architecture and API docs for @repo/renderer"
globs: "packages/renderer/**"
applyTo: "packages/renderer/**"
paths:
  - "packages/renderer/**"
---

# @repo/renderer

Interaction, scene-projection, and render-core orchestration for the design canvas. The package owns the browser-side engine shell; `@repo/render-core` owns rasterization.

The renderer is dependency-inverted. It does not import application stores or a concrete render-core runtime. The host injects document state, presence, and a `RenderCoreHost` implementation.

## Runtime boundary

```text
apps/web state + presence
          │
          ▼
RenderCoreCanvasEngine
  ├─ systems and interactions
  ├─ DirtyTracker + RenderScheduler
  ├─ DeltaSerializerV2
  ├─ ChromeProducer
  ├─ PresenceModifierBridge
  └─ font / asset / program push channels
          │
          ▼
RenderCoreHost
  ├─ browser: WASM + WebGL
  └─ desktop: Tauri IPC + native Metal
```

`RenderCoreHost` is the only backend seam. It accepts binary scene deltas and chrome state, viewport and background updates, registered font and asset bytes, render requests, readbacks, and exports. This keeps orchestration and interaction logic independent from the transport and graphics backend.

The canvas has exactly as many pixels as the screen shows it on (`render-core/canvasPixelSize`). At a fractional density (Windows at 125%, a zoomed page) that is not `clientWidth × density`, and one pixel off makes the browser resample the whole canvas. Where the browser reports the number itself (`device-pixel-content-box`), that is the one used, also when the canvas has only moved by a fraction of a pixel. Safari does not report it, and nobody does before the first frame: there it is worked out from the box.

## Package layout

```text
src/
├── core/                 engine contracts, dirty tracking, scheduling, presence
├── systems/              viewport, spatial index, LOD, scene-geometry projection
├── interactions/         gesture sessions, hit testing, handlers, graph commits
├── render-core/          render-core integration boundary
│   ├── channels/         font, asset and program-definition registration/push channels
│   ├── chrome/           editor chrome collectors, projection, and encoding
│   ├── delta/            scene-delta collection, serialization, and recovery
│   ├── instrumentation/  flip gates, diagnostics
│   ├── preview/          LocalScene merge and presence modifier projection
│   ├── readback/         text layout, frame metrics, readback, and export
│   ├── generated/        shared wire-layout constants
│   └── *.ts              engine driver, host contract, wake/input/density wiring
├── rendering/helpers/    pure geometry shared by chrome production and hit tests
├── shapes/text/          deterministic text layout, caret/selection geometry,
│                         font registry, loading, persistence, and HarfBuzz access
├── text-metrics/         canonical text-sizing request, result, provider, and binding contracts
├── shortcuts/            keyboard shortcut matching and dispatch
├── config.ts             renderer constants
├── types.ts              injected state and engine-facing types
└── index.ts              supported public API
```

`rendering/helpers/` contains calculations only. Drawing commands are produced through the render-core delta and chrome protocols.

`__tests__/render-core/` mirrors these concern folders. Driver lifecycle tests stay at its root; concern-specific tests live beside the same relative boundary as their source modules.

## Frame lifecycle

`RenderCoreCanvasEngine` coordinates one render-on-demand loop:

1. State, presence, input, resize, font, and asset events wake the scheduler.
2. `DirtyTracker` classifies document, viewport, theme, selection, and presence changes.
3. Systems refresh derived state such as viewport transforms, world geometry, LOD flags, and the spatial index.
4. `DeltaSerializerV2` emits a bulk snapshot when the mirror must be seeded or an incremental delta for ordinary changes.
5. `ChromeProducer` encodes editor chrome; `PresenceModifierBridge` supplies local and collaborative preview modifiers.
6. The engine pushes changed channels to `RenderCoreHost` and requests a render.
7. Partial renders re-arm the loop until the render-core tile schedule is drained. An idle engine sleeps until the next wake source fires.

The host owns surface initialization and transport details. The engine owns lifecycle, invalidation, recovery, and ordering of updates.

## The camera

The host's state owns the camera; `getViewport()` answers it as shown. At rest its offset is a whole number of device pixels, so the canvas, chrome, hit testing, native gesture receipts and every DOM overlay stand on the same pixels and the tiles are copied, not blended. The owner keeps the exact camera to itself. A step relative to the current one (`NavigationHandler`: a scroll, a drag, a zoom around the pointer) passes `setViewport` a function, is given the exact camera, and so loses nothing to rounding, however small it is. A step that changes nothing on screen draws no frame. A scale that is still changing is marked `'zooming'` and shown exactly, which keeps the point under the pointer still; once the steps stop, the owner puts the view on whole pixels. A change of display density asks the owner to do so again.

## Scene delta protocol

`DeltaSerializerV2` mirrors the effective scene into render-core. The effective scene combines the committed `SceneGraph` with the active `LocalScene` overlay used by live edits.

The serializer emits:

- `UPSERT` records with a fixed core block and variable component sections;
- `REMOVE` records for nodes leaving the effective scene;
- `REORDER` records containing the authoritative child order for an affected parent;
- `FILLS` records, the whole record of a layer whose every change since the last frame was a new fill (a preview, its release or a commit). They hold only fills without an image or a program, and go to layers the mirror already has; a text with coloured words of its own and an instance go out whole.

A bulk delta resets the interned ID space and establishes a complete parent-before-child snapshot. Incremental deltas consume the graph's dirty-node and `nodeTouches` accumulators, so unchanged nodes are not re-encoded. Active overlays are diffed independently from the committed graph, keeping drag and preview frames proportional to the overlay rather than the full scene.

A large page streams in (`delta/sceneStream.ts`). Over a committed scene of more than `SCENE_STREAM_NODES_PER_FRAME` nodes, the bulk carries only the page roots whose subtrees reach the canvas (from the spatial index, widened by half a view) and every component set, whole, with the way down to it; the remaining roots follow as ordinary incremental arrivals. A subtree larger than one frame's worth is sent as its node alone, its children streaming as units of their own, so a page drawn as one tree (an imported web page) streams too rather than going out in one bulk; they arrive, about that many nodes per frame, nearest the current view first, and only on frames after render-core finished painting what it holds. A host that answers later (native) first answers the bulk itself: its resources and the frame of the first picture need this thread between calls, and the parts would hold it. A change inside a part still owed is dropped and arrives with it; a node that moved into one, or a preview overlay, completes the stream at once. Anything that reads the mirror beyond the view (an export, `settleToFull`) completes it first. `settleToFull` also keeps driving (within its frame cap) until Scene Geometry owes no text measured over later frames, so a capture right after opening a text-heavy page carries projected geometry. A native presentation receipt (`awaitPresentedScene`) does not: it drains only what the live loop already pushed, and measures, projects, admits or lands nothing of its own. Once the queue is empty the mirror is exactly what one whole bulk gives, which `sceneStream.invariants.test.ts` pins, edits included.

Before encoding, `projectWireAutoLayout` settles the batch's Flex islands (and resolved instance roots) for the wire without writing them to the document, re-solving only the containers whose geometry moved (one top-down allocation sweep, then dirty containers bottom-up) until nothing moves, within `FLEX_SOLVES_PER_CONTAINER` (16) solves per container. A layout still moving past that budget is reported as `converged: false` and a `delta-serializer.layout-unsettled` trace, and the batch carries its geometry from before any Flex solve, the same rule `SceneGeometrySystem` follows when it cannot settle, so one layout that never settles never takes the rest of the page off the wire.

The serializer sends each Flex container enclosing a change, up the chain of Flex ancestors. What the change moves inside them is found by the solve, not assumed: the encode appends an UPSERT for every node outside the batch the solve placed differently from the box the mirror holds (`DeltaWireRegistry.projectedTransform`, else the box it entered with), and a container whose solve gives a child Flex container another size pulls that child into the settlement (`settleNestedFlexLayout`'s `reach`). A node left in place is not sent, because render-core paints again every node it is sent: one row of a long list costs that row, the list and the rows it moves. An edit inside a page of Fill sections therefore costs its own containers, not the page (the `@repo/perf` `flex-edit` gate), and a reallocation reaches every descendant it moves (`flexReflow.invariants.test.ts` compares the mirror with a fresh bulk). Preview frames and the drag's departure projection follow the same rule, and a previewed node that reads as the mirror already holds it is not sent (a drag gives every child of a list a place in the order at each step). The containers are those a change leaves as well as those it enters: a node removed or moved away re-solves the layout the mirror last placed it in (`DeltaWireRegistry.parentOf`) unless that layout is departing (see below), and a container a preview placed elsewhere is laid out by its preview parent. A reached container may be hidden or absolute (a bulk solves every container), an instance a solve resizes is resolved again at that box as its parent places it, so its layers match it and the size its content takes there (a wrapping Hug height) is laid out by that parent in the next pass of the same settlement, and nothing staged or still streaming in is re-sent by a reflow.

A large arrival on the displayed page is a _landing_ (`core/arrivalStaging`): its new subtree is kept from the systems and from the canvas, prepared over several frames and revealed at once. A root its parent does not lay out is staged, so the subtree is self-contained, and so is a Flex flow child a peer or an agent added (the source the graph's causal facts report; this client's own copies, pastes and undos show at once) whose cross extent the parent fixes (its parent's cross size is fixed, nothing wraps or aligns to its baseline, and it does not fill the main axis): it is settled within that extent, taken from the parent's own solve, and the reveal re-lays the parent alone. Such an arrival is staged from 64 nodes, an instance weighing ten (anything else from 400); a component set that is new with the landing stages with it (and goes out before the instances drawing from it), unless something already shown draws from it, and an arrival inside an existing set is never staged, nor the new children of a parent whose own change in the same frame may replace what it draws (an instance detached in place shows its children at once). A writer's scope (`beginLanding`) stages only the roots it claims (`claim`); anything else arriving meanwhile, a user's or a peer's, takes the ordinary path. A settle (an export, a look) still stages those claims; other arrivals go in at once. Its geometry is prepared by `SceneGeometrySystem` through `stagedGeometry` (`systems/sceneGeometry/stagedGeometryRun.ts`): a projection over the landing's members alone that suspends at node boundaries when the frame's budget (`LANDING_GEOMETRY_BUDGET_MS`) runs out and reads a scene pinned at first read, again once its own sources were published when it holds instances. Fields that read an instance box resolved from a source, or a text measurement without an answer, stay private (derived background) as on the ordinary path; the rest is published in deadline-sized writes, only when every member's pending inputs hold live permits, and its echo is diverted rather than projected again. A diagnostic or an unowned published field hands the landing to the ordinary path. Preparers (`LandingPreparer`, the spatial index's boxes) do their share of the reveal ahead in the same bounded way, so the reveal flips the roots' visibility, re-encoding only them (and any member a bulk re-seed sent before its geometry was ready), and inserts boxes already derived. What a reveal costs follows from the landing, not from the page: geometry resumes only the nodes it solves (`resumeGeometryPatch`), and the container labels are listed again only when a node that would carry one starts or stops arriving. A preparer keeps its work through a change that moves nothing it derived (a rename), derives again only what a change can move (a member's box and those under it; the whole landing only when what places its roots changes), holds each box to what geometry settles after the change (a text takes its new size only then, and geometry may move the frame that holds the landing) and takes in a node staged under a member later, so the reveal holds the landing as it stands then (`arrivalStaging.invariants.test.ts` compares the spatial index with one built from the final graph, including edits made after the boxes were prepared). `stagedGeometry.invariants.test.ts` pins that a suspended landing settles exactly where the ordinary path settles the same arrival. An export first brings in every landing its writer is done with (once, not per exported id); a node a landing still holds off the canvas cannot be exported and fails as unavailable rather than drawing empty.

A _departure_ is the reverse: a writer about to remove large subtrees over several tasks (`beginDeparture` with their topmost nodes) takes them off the canvas at once. Their roots go on the wire invisible with the next push, every member reads as staged (no chrome, no export), and neither geometry nor the wire's Auto Layout solve lays out inside them (a removal climbs to no Flex island past a departing container), so removing them child by child costs each part only its own nodes. `end()` shows again whatever the writer did not remove. The realtime client opens one for a received update that removes many nodes (`@repo/workspace` `createWorkspaceUpdateParts`: children before parents, the original update last).

An instance's override records carry what the instance tree shows and render-core would not draw by itself (`delta/instanceOverrideWire.ts`). render-core draws a layer from its source, the record its own instance keeps, then the records of the instances around it from the nearest out, so a record holds its own instance's changes plus every box, border ring and contour that differs from the source or from what the records of the instances nested inside already say (`delta/nestedRecordReach.ts`). A nested instance that stands exactly as it does in its component adds nothing to the records around it. `nestedInstanceRecords.test.ts` compares the tree with the decoded records for any overrides, and render-core paints the `v2-nested-instances` fixture against the boxes of the same tree.

Wire constants live in `render-core/generated/deltaLayoutV2.ts` and must remain aligned with the Rust reader. Apply failures follow the recovery policy in `deltaApplyRecovery.ts`: recoverable mirror drift requests a fresh bulk; wire-version or magic mismatches stop further pushes and notify the host that a consistent bundle is required.

## Canvas clipboard

Clipboard capture and paste clone all copied subtrees as one forest, preserving
references between roots through the engine's canonical identity rewriter.
Capture normalizes the selection to unique top-level roots before classifying
standalone variants; ordinary variant-as-instance and external references retain
their existing semantics. Browser-imported supporting component definitions may
declare `companionOfRootId`: their earlier primary root owns the placement delta,
so definitions remain beside the website when paste centers it in the viewport.
They participate in atomic insertion, geometry and cleanup while only primary
roots are returned for selection. Invalid companion ordering/source space is
rejected before mutation. Resources stay document-owned in the transfer port.

Scene Geometry, the spatial index and the serializer resolve the same component instances. They share one `InstanceTreeMemo` (`SharedEngineContext.instanceTrees`, cleared when the binding rebinds its graph, disposed with the engine): each still resolves against its own view (pinned staged reads, the settled scene, the effective one) and reuses a tree only where its reads answer the same there. Instances of one component that cannot differ inside share their layers. Each operation reads through one `instanceTrees.pass()` with one text projection, and a loop over many instances runs inside `readStillInstances`, so a component is compared once per operation and not once per instance (see the engine README). `instanceOverrideWire` collects the records those layers share once per batch; an instance adds only its root's box and the hash.

A design another tool copied is the product's to recognise and place:
`ClipboardHandlerOptions.readDesign` is asked while the paste event is handled,
before anything else in the clipboard is considered, and answers how to place it
or `null`. Placing takes seconds, so it runs outside the command queue and holds
up no later command. The handler then selects the design if the selection is
still the one at the paste, and brings it into view if the view has not moved.

## Editor chrome

`ChromeProducer` builds a flat, binary chrome state from engine context and transient gesture state. Dedicated collectors cover:

- selection outlines and size labels;
- hover outlines and container labels;
- corner-radius and path-edit handles;
- measurement overlays (layout grids stay in the file but are not drawn);
- marquee, snap guides, and pen-creation previews.

The O(scene) container labels are cached and invalidate only for relevant dirty components. Bounded selection and gesture collectors can run per frame.

A label attached to a box asks ONE model where it goes. `rendering/helpers/boxLabelPlacement.ts` takes an oriented world box (position, size and the two angles that turn it) plus a semantic request: a visual side, an alignment along it, an outside gap in CSS pixels. It transforms the corners itself, through the canonical converter, and answers in WORLD space with the anchor on the chosen edge, the readable tangent, the outward normal, the normalized text angle and the chosen edge's length. `projectBoxLabelPlacement` carries that into screen space, and `boxLabelBounds` turns it plus a MEASURED content size into the oriented quad and its AABB: the size has to be measured first, which is why the layout pass owns that last step rather than the model. A container's name asks for the visual top, start-aligned; a selection's size badge asks for the edge OPPOSITE the one that same contest resolved, centred. Nothing else picks a corner: the painted pixels, the collision AABB, the ellipsis budget and the click quad are all read off that one result, which is what stops them agreeing only while boxes are upright. The PLACEMENT is what is shared; the label's measured extent is not, because TypeScript measures a canvas ink box and render-core measures the font's line box, a couple of pixels apart, which leaves the click quad a descent or so off the glyphs it stands for. MEASURED against the bundled Inter, that is 2.51 CSS px at an 11 px label and 2.74 at 12 px, and it varies by string: near zero for a name with descenders. `GRAB_HIT_PADDING` absorbs it for clicking; the collision pass has no padding and is narrowly exposed. It closes by stating the line box (`fontSize × 2478/2048` for the one typeface chrome labels use), not by the `measureLabel` readback, which returns an advance width and no height. The pair is derived from ONE contest deliberately: at an exact diagonal both a top contest and a bottom contest tie, and both keep the first edge in local order, which would leave the name and the badge adjacent rather than facing each other. Following an edge literally would also render text upside down for half of every turn, so the tangent is normalized into the readable half-plane and `start` / `end` reverse with it; a label may be slanted or vertical, but never mirrored and never inverted.

That result crosses the wire as the answer rather than as the question. A `FlatChromeLabel` carries a world anchor, the two unit directions, the CSS-pixel gap and an alignment, and render-core projects the anchor, keeps the directions (the viewport is a positive uniform scale, so it maps a direction to itself), applies the gap in screen pixels and paints. The gap and the font size ride the wire because they are placement. A box would not have been enough: it carried no shear, and it left the corner choice to be made a second time at the far end.

The size badge is one of those labels and nothing more. It is drawn exactly as a SELECTED container name is (plain glyphs in the theme's `selectionColor`, the outline's own accent, purple when the selection is component-family, no background of its own), so a turned frame reads as one annotation with its dimensions across from its name rather than a caption facing a chip. It resolves its own colour in `collectSelectionChrome`, from the same two palettes and the same active entry the names use, because the outline's `usesComponentAccent` flag does not reach a label record and the two would otherwise drift apart silently.

**There is consequently no presentation kind at all.** The badge used to be a second one (a filled accent pill with white glyphs, its padding and corner radius owned render-side), and with every producer now emitting plain text the `kind` byte carried no information, so it is gone from the wire, from both languages and from the tests that swept it. It left a `_pad1` where it sat, exactly as the flags byte before it did, so the record kept its 44 bytes and no offset moved; only the meaning of one byte disappeared. The wire therefore no longer separates a badge from a name: a caller that needs to tell them apart has the dimension text and nothing else, which is what the producer tests now key on.

The hover outline traces the hovered element's own SHAPE. `collectHoverChrome` asks the hit test's own gate (`nodeHitContour`) what contour it measures for that element and puts exactly that on the wire, in world space, as anchors plus absolute bezier handle endpoints grouped into rings; `resolvedTargetHoverChrome` does the same for a logical layer inside an instance, through that layer's own world affine. An element the hit test has no contour for (text, a slice, a group, an instance) hands over the four corners of its box through the same field, so there is one shape to draw rather than a box and a list of exceptions, and hover shows exactly what one click will select. The contour is the shape's own geometry: it is not widened by the stroke and not widened by the pointing allowance, which decides WHICH element is outlined rather than how far around it the outline sits. Curves are not flattened TypeScript-side: chrome is emitted in world space and projected at draw time, so a polyline resolved here would be resolved for a zoom this layer cannot see; render-core builds a Skia path from the same cubics. The selection frame is deliberately untouched and stays a rectangle with its handles: hover answers "what is under the pointer", selection answers "what can I now drag". Because those are two questions, SELECTING an element does not take its outline away: neither collector is told the selection, so there is no condition to re-gate on. The suppression that used to exist was sound while the two were the same rectangle and one simply covered the other; once the outline became the shape's own contour, dropping it on a selected element threw away the only thing on screen showing that shape. Every other condition on hover stands: the move tool, an existing node, measurable geometry, a visible layer, and hover's own silence during a marquee.

A MOVE gets out of its own way. For as long as one runs, `ChromeProducer` draws none of the chrome that describes the element being carried (the selection frame, its handles, the corner-radius knobs, the size badge, and the hover outline), because all of it says what is being held, which is under the pointer where the user can already see it. What says where the element is GOING is untouched: the snap guides draw exactly as they did, and so does the drop-target highlight, which `collectSelectionChrome` emits from `dropTargetFrameId` deliberately outside the visibility profile: the destination is not the selection. Measurements between elements belong to that same untouched half by rule, but nothing here changes their behaviour because there is nothing yet to change: no gesture computes `Measurement[]`, so `measureLines` / `measureLabels` are still never passed to `buildChromeState`. A resize, a rotate or a scale keeps everything, because each is performed by grabbing one of these very handles and a handle that vanished under the cursor holding it would be worse than the clutter.

The rule is one gesture-kind read of presence per frame rather than a latched flag, so a move that is cancelled restores the chrome by the same route a committed one does: the gesture releases its presence and the next frame finds nothing in flight. Two exhaustive records carry it, and they are duals: `MOVE_SELECTION_VISIBILITY` and `CREATION_SELECTION_VISIBILITY` are exhaustive over `SelectionControl`, so a new CONTROL cannot be added without DECLARING what each gesture shows of it; `SELECTION_VISIBILITY_BY_GESTURE` is exhaustive over `GestureKind`, so a new GESTURE cannot be added without declaring which controls it shows. Exhaustive means declared, not separately observable: under the move profile `outline: false` already removes the record its `resize` and `rotation` fields would have described, so those two are subsumed rather than independently read. `outline`, `cornerRadius` and `sizeBadge` are each read on their own path: the frame and the light outlines, the corner knobs, and the size badge respectively. An instance layer's frame reaches the wire through `resolvedTargetSelectionChrome`, which has no handles and no badge to speak of, so the producer gates it on that same profile's `outline` field rather than re-deciding from the gesture kind.

`SnapGuideStore` owns transient guide state. Interaction hit testing and chrome encoding share pure geometry from `rendering/helpers/`, keeping what the user can target aligned with what render-core displays.

Which element the pointer is on is the engine's answer, not the renderer's: both `hitTestGrab` (through `hitTest`) and `hitTestInstanceTree` resolve a body hit with `nodeShapeDistance`, and both fall back to the same `nodeBoxDistance` / `onNodeOutlineBand` where an element draws no contour, so a logical layer inside a component instance is targeted by the same rule as an ordinary node, contour or box. The renderer owns only what surrounds that answer: how much a near miss is forgiven, the spatial-index candidate pre-filter, the slice outline tolerance, and the drill from a raw hit to a click target. A LOCKED layer, or anything inside one, is left alone by the canvas, by the engine's one rule (`isLockedOnCanvas`, `isTargetLockedOnCanvas`, `instanceLayersLockedOnCanvas`): `hitTestGrab` asks `hitTest` to pass through it (click, hover, drag, text entry), `hitTestInstanceTree` does the same for a layer its main component locks, a container label is no grab surface, and the marquee's `getMarqueeSelectionMode` / `collectDeepestMarqueeHits` refuse it. Selected from the Layers panel, it still cannot be dragged (`NodeDragInteraction.canMoveSelection`), shows no resize, rotation or corner controls (`resolveSelectionAffordances`), and a canvas command refuses it (`resolveSelectionEditDecision`, which admits only the lock's own toggle). The properties panel still edits it.

The box those two fall back to is the box the element is DRAWN in: its own `width × height` carried by its complete affine, so a turned, skewed, mirrored or nested text block, group, slice band or instance is grabbed where it is drawn rather than in an upright rectangle beside it. An INSTANCE is the one element whose box its own transform does not describe, because the box follows the component it renders; `instanceEffectiveHitBox` projects that effective box (`EffectiveNodeBox`: a node for the size, an affine for the placement) and `SelectionHandler` passes it to `hitTestGrab`. It is the same pair `collectResolvedTargetChrome` draws the hover outline from, so click and hover cannot describe two different blocks. Its axis-aligned sibling `instanceAwareNodeBounds` remains what the spatial index and the marquee read: a pre-filter is allowed to be a rectangle, and the exact region is a small enough thing inside it.

Not quite a SUBSET of it, and the gap is worth stating rather than rounding off. Both the box rule and `nodeShapeDistance`'s floor widen a box PER SIDE in the element's own space and then map it, while the index inflates the mapped AABB UNIFORMLY by the widest side, so a turned element's widened corner can sit up to `(√2 − 1) ≈ 0.41` of its stroke outset outside the rectangle the index was asked for. `hitTestGrab` widens its query by the grab allowance on top, which covers the gap for any stroke narrower than about twice that allowance in world units; past that, a pointer in the sliver at the very corner of a very thick stroke on a turned element would not surface it as a candidate. This is not new and not the box rule's doing (the identical floor has been in `nodeShapeDistance` since contoured elements started being hit on their shape), but it belongs written down where the pre-filter's contract is.

Two consequences worth knowing, both toward the contoured rule rather than away from it: an instance's grabbable box no longer includes its EFFECT padding (no contoured element's ever has, and a shadow is not the element), and a layer inside an instance now credits its STROKE reach per side (every concrete node already did).

`GRAB_HIT_PADDING` is how much. It is screen px, converted to world units by the viewport scale so the reach is constant at any zoom, and it is a DISTANCE TO THE SHAPE rather than a box around it: the same allowance around a hairline, the tip of a star and the turned edge of a rectangle, with no type needing a rule of its own. `hitTestGrab` asks `nodeHitDistance` how near each candidate is, then probes `hitTest` at those distances in ascending order, so the nearest grabbable element wins, an exact tie goes to the topmost, and a nearer non-grabbable one (an inert component set, an invisible node) is skipped rather than blocking the grab. The distance and the probe are the same engine measurement, so what orders the candidates and what accepts one can never disagree.

**Inside a component instance the allowance is the same allowance**, and so is the ordering. `hitTestInstanceTree` measures each logical layer with `nodeShapeDistance` (or `nodeBoxDistance` where there is no contour) and keeps the nearest, walking topmost-first so an exact tie still goes to the topmost: the rule `hitTestGrab` states, restated for layers that have no id in the graph to be asked through. A user cannot see the boundary of an instance while pointing at it, so the boundary must not change what pointing costs. The one place the allowance stops short is a CLIP: an ancestor's clip is a gate rather than a distance, so a layer is not grabbable just outside the clip that hides it. `nodeClipContainsPoint` tests the ancestor's stroke-free fill contour through its own affine, so rotation, skew, rounded corners and smoothing match the hard clip render-core paints without letting stroke or grab tolerance widen it. Measuring distance to the clipped region would require intersecting the target contour with every ancestor clip, which this gate deliberately does not do.

The cursor over a resize handle is DRAWN rather than named. The platform offers four (`ns`, `nesw`, `ew`, `nwse`, at 0°, 45°, 90° and 135°), and a handle used to pick one by its own name, so the arrow sat on the screen's axes however the selection was turned and contradicted the handles underneath it. `interactions/cursors/` measures the axis instead: `resizeCursorAngleRad` reads the box's own horizontal out of its transformed corners (the top edge, `nw → ne`, from the same four points the handles are placed on and hit-tested against), and every handle is that direction plus a fixed eighth-turn offset. Deriving all eight from ONE measured direction is what keeps them consistent with each other; measuring each handle's own edge independently would let a degenerate box hand `n` and `s` different lines. `arrowPairGlyph` then draws that angle as an SVG data URI, which `CursorManager` takes unchanged because a data URI is already a CSS cursor string.

Corner handles sit at ±45° from the box rather than on its true corner-to-corner diagonal, and that is a decision rather than an approximation. The diagonal of a 120 × 80 box is 33.7°, so following it would make a wide frame's corner cursor nearly horizontal: arguably more informative, unlike every other design tool, and not what was asked for. ±45° is what the table this replaced produced and what `nwse-resize` itself draws; what changed is that it now turns with the box instead of being nailed to the screen. Two frames could have answered the question (a sheared element publishes a parallelogram for the chrome to draw, while `resizePolicyBox` bounds it in a rotation-only frame for the drag to run in), and it turns out not to matter, which is worth stating rather than relying on: a resize axis is fixed by ORIENTATION alone, a shear does not turn the top edge (MEASURED over rotations 0/25/40/−70 × shears 0/±20/30/55: the top edge reads exactly the rotation in all sixteen), and the policy box copies rotation through unchanged.

What it draws is the macOS resize pair (two solid triangles facing away from each other across a gap, with no shaft and no bar), and the proportions are MEASURED, not eyeballed: `resizeeastwest` in `HIServices.framework` is a vector PDF with a 24 × 18 pt MediaBox, and sampling its centre scanline puts the ink at x 3.15..8.92 and 15.07..20.77 about a hotspot at 12. The bar belongs to a different cursor (`col-resize` → `resizeleftright`), where it means "column divider"; a handle on a turned box divides nothing, so it is deliberately absent. Two things Apple has are deliberately absent too. The shadow cannot be had at all: the window server draws it for system cursors and not for a CSS one, so ours would be baked into the image where it responds to nothing. The ~1.12 pt white halo was dropped for simplicity, and the cost is bounded rather than nil: this cursor only appears over a resize handle, and those are white 8 px squares, so the middle of the glyph always has white under it, but the tips reach 8.8 px from the hotspot, hang off the handle, and can be lost against dark artwork. Reinstating it is one constant (`HALO_PT`).

The angle is quantised to 5° and the 36 resulting strings are cached. That buys nothing visually (the drawing would take any angle; it is a number in a path), but a pointer moving along a handle would otherwise mint a fresh data URI per event, and the residual 2.5° is what the platform's four keywords get wrong by 22.5°. The cache is only half of it: `style.cursor` reparses whatever it is assigned, identical string or not, so `CursorManager` now skips a write whose value has not changed. That guard was pointless while every cursor was a keyword (re-asserting `'ns-resize'` once a frame costs nothing) and became load-bearing the moment the value grew to ~560 characters of percent-encoded SVG, which `update()` was re-parsing every frame for as long as the pointer sat on a handle. One of the four keywords is still written after the URL as the fallback, and a test pins the drawing to it: at 45° the drawn arm and the named `nwse-resize` must lie on the same diagonal, which is the only place a sign error in the rotation would hide. Verified by flipping the sign and confirming that test, and only that test, goes red.

## Live edits and presence

Gestures publish ephemeral previews; graph mutations belong to explicit commit paths. `PresenceProvider` accepts optional typed collaborator, local view, authored gesture/scene preview, and text selection capabilities so existing local-only providers remain compatible. Remote collaborators are scoped to the active Page and identified by connection/view. Generic keyed records, AI/plugin-local owners, and per-user canvas preferences are never automatically broadcast.

`RenderCoreCanvasEngine.pendingMovePreview` shows where a large move lands before the write that lands it, for a write that blocks this thread (undoing a move of thousands of elements). It publishes the translation through the channel a drag previews with, for this view alone, and resolves once the canvas shows that frame without this thread: when the native render thread holds it (`RenderCoreHost.awaitSubmittedFrame`), or when the browser has composited it. The caller writes, then releases it, in the order a drag commits. It shows the exact outcome or nothing: elements that move apart, a position a preview would round, and a place decided by auto layout or a fitting group are left to the write.

`createAuthoredLocalScenePublisher` wraps explicitly opted-in authored owners and exports their overrides, ghosts, hides, reparents, and reorders. Node, scene, layout, duplicate, and staged path sessions publish complete preview frames; the optional `beginAuthoredCommit` scope identifies the actual terminal document action. Remote previews project into the shared `LocalScene` without changing the canonical graph. Body serialization, chrome, geometry, and pointing read its effective transforms and hierarchy; pointing excludes decorative ghost identities, local edits take precedence, and ordered collaborator snapshots resolve competing remote edits.

`createAuthoredDocumentPublisher` exposes complete page-addressed scene frames
for explicitly authored document operations. `subscribeLocalEditInvalidation`
lets their owning domain session release drafts when its view ends or loses edit
capability. Transport, token evaluation, page selection and receipt retirement
remain in the product; the renderer receives only its effective page scene.

`ChromeProducer` interpolates remote cursors and emits colored selection outlines, including affine edges for shear. Remote text carets and ranges use canonical render-core text-layout readbacks and the complete world affine. Unavailable or stale layout defers the overlay; snapshot availability wakes it once. Interpolation keeps the scheduler awake only until the cursors settle, and all subscriptions are released at renderer teardown.

## Text and fonts

`shapes/text/` owns deterministic layout and editor-facing geometry: wrapping, alignment, truncation, grapheme boundaries, caret positions, selections, and hit testing. It also owns font discovery, loading, persistence, and the HarfBuzz registry used to provide font data and layout information.

Font bytes travel through `fontPushChannel`; render-core performs canonical layout, glyph rasterization, and painting. Two seams expose different views of that one authority. The SIZING seam is a `TextLayoutMetricsProvider`, installed through `installTextLayoutMetricsProvider`, that synchronously measures the current encoded text payload for intrinsic boxes and first-line baselines. The POSITIONS seam is installed through `installTextLayoutSource` and reads the render-core layout snapshot for caret, selection and hit-testing; for a vector export it also answers a node's text as outlines (`getTextOutlinesForOccurrence`, the host's `textOutlines`): every glyph, list marker and decoration as a path, laid out from the occurrence's own text and box under the export bound (`EXPORT_TEXT_REQUEST_LIMITS`, 256 KiB) rather than the 4 KiB same-frame one. SVG export draws text only as these outlines, so a file never depends on the reader having its fonts. The seams remain separate because they are queried at different times, but the graph binding pins both to the same `RenderCoreHost` and `DeltaSerializerV2` font/id namespace.

Synchronous sizing is admitted under `MAX_SYNC_TEXT_MEASUREMENT_BYTES = 4096` per request. `TextLayoutMetricsChannel` rejects an oversized individual request with the typed `TextLayoutMetricsError` kind `measurement-limit-exceeded`, and Scene Geometry's ledger refuses one without charging it. The ledger also bounds the aggregate bytes of one projection, across every fixpoint pass, and publishes a `text-measurement-limit` diagnostic identifying the admitted bytes, the first rejected node, the `deferredIds` (text that fit the per-request limit but not what was left of the budget) and the `admittedIds` it measured. Re-reading a node's unchanged `text` value is answered from the measurement cache without flattening and is not charged, and a document already refused as oversized is reported again without re-flattening or exhausting the ledger.

An incremental (interactive) projection's aggregate budget is that same 4096 bytes. It commits the deterministic admitted prefix; `SceneGeometrySystem` then carries the deferred tail to the next frame, marks one of its nodes dirty so the loop stays awake, and reopens one bounded slice of the tail (128 nodes) per frame, so a large update (an agent writing hundreds of text nodes at once) settles over successive frames with at most one budget of new text measured per frame and planning work bounded by the slice rather than the tail. A frame whose only input is owed text (that tail, or the text of faces that just arrived, `fontOnlyNodes`) over a scene unchanged since the last projection does not project: it measures the owed text ahead, one budget per frame, into the measurement cache, and once all of it is measured one projection settles the whole tail, reading those answers back uncharged. Projected slice by slice instead, every slice re-solved each container above it, so a page of text in one layout tree (an imported web page, a face arriving for all of it) paid one whole layout per slice. Any other change in the meantime falls back to the slices, with the measurements already cached. A tail-only frame that settles no owed node drops the tail rather than spinning. A whole-scene projection (opening a document, switching to a page, a full resync) measures the page's text ahead the same way: one budget per frame while the page shows the geometry it was stored with, then one whole-scene projection that reads the answers back and owes at most one budget to what its layout moved (a tail as above). Text that changes while it is measured ahead (a peer typing) does not keep the page waiting: once the rest is measured, the changed text is measured with that projection's frame. A page whose whole text fits one budget projects at once with the raised `MAX_TEXT_MEASUREMENT_BYTES_PER_PASS` budget; one whose text is merely remembered from earlier frames does not, since its layout may move all of it. Measuring the whole page inside the projection had put all of it in one frame (a 4.3k-node captured web page: ~0.8 s of a 1 s first frame), and deferring it as a tail had re-projected the whole scene per slice (a large imported file, ~1.2k texts: ~25 frames of ~1.4 s). Text too large for any single request keeps its existing box. A settle (`settleToFull`, which an export and a look run first) measures owed text with that raised budget too, so a text-heavy page right after opening settles in a few frames instead of one 4 KiB budget per frame. A commit through `materializeSceneGeometry` that does not track its outputs cannot leave a tail for later frames, so it measures with that raised budget too; only a text no single request may measure still refuses it. Under the interactive ceiling, any commit reaching more than 4 KiB of text, a token Theme switch recolouring strokes across a page, failed as a whole. A layout edit (`LayoutLiveEditSession`: a properties-panel field, a spacing handle) previews and commits what one budget admits, its own writes invalidating the layout for `SceneGeometrySystem` to settle the rest, so the amount of text in a layout never refuses the edit.

LocalScene changes reach the frame through `RenderCoreCanvasEngine.invalidateLocalSceneChange`. Scene Geometry's own derived-background writes land inside a frame whose dirty flags it already refeeds with exact touches, so they are not forwarded again; forwarding them made each projection re-invalidate the previous one's output as unclassified full updates.

A change says which components it touched: `LocalSceneChange.touched` for overrides, `ComponentIndexChange.touched` for the layers of a component, both ending in `DirtyFlags.nodeTouches`. A change that touched fills alone (`core/nodeTouches.ts`) moves no box, so the spatial index, scene geometry and the container labels leave it alone. A change that names no components is a change of the whole layer.

The first update after a binding solves nothing on a page where nothing is laid
out: every node a box or a path of a fixed size, with no text, instance, Flex,
group or auto-fitting container. The sizes read at the binding are then already
final, so the update only builds the dependency index the first edit needs. Any
other page, a change since the binding or a live preview takes the full solve.

`SceneGeometrySystem` settles received, unknown, initial and resource-only
geometry in a private derived-background owner. Canonical publication admits
only changed fields whose exact contributors hold revocable owned-source
permits. Stage quantity scopes track text, allocation, placement and final
outputs, including wrap and affine cross-axis dependencies; node reachability
never grants whole-page authority. Completion consumes each input revision for
its output quantity, preserves deferred branches, and treats new resource
identity as unowned. Contributor sets are bounded to 256, completion sets to 16,
and partial permit references remain bounded; overflow or ambiguous contributors
fail closed while effective geometry still renders.

Text input normalization follows the measured `textCase` mark and numeric
`paragraphIndent` attribute, plus the consumed `listStyle`/`bulletStyle` list
attributes; unused `listSpacing` does not confer authority. Surviving containers
retain membership revisions
when children hide, become absolute, disappear or move to another parent;
Flex and AutoFit consume these revisions after private settlement. Current
parent and layout-stroke snapshots are bounded to live nodes, updated only for
changed nodes, and cleared on binding changes/disposal. Stroke collection
presence, sequence and item writes contribute only when the actual layout
insets change; Flex consumes those container reservation quantities.

Resolved instance-root inputs carry explicit unproved-provenance metadata.
Outer layout still uses their effective boxes, but canonical repairs that
consume them remain private, including source, variant and cross-page changes.
No exact cross-page author proof is inferred from node kind or equal boxes.
Fixed-text baseline measurement returns availability and resource identity;
unavailable answers can render a private fallback while retaining pending
owned work. A later resource-only baseline change cannot borrow a sibling's
owned layout input. Baseline and intrinsic measurements share one admission
budget; no counterfactual projection is added.

Background patches use sparse exact diffs and equality-aware replacement, retire
matching canonical fields, and settle without repeated idle writes. Direct
canonical transform replacements retire only their corresponding private fields
regardless of origin, without granting publication. Actual Hug/Fill-to-Fixed
transitions also retire same-number stale dimensions; four finite sizing flags
per private node follow the owned cache scope and prune/reset on rebind and
destroy. Runtime Fixed normalization of persisted Hug follows evaluated
zero-diff retirement. Constraints solve from canonical input history; coherent
complete catch-up can acknowledge a solved axis, while ambiguous partial
received fields preserve canonical authority and refuse historical replay.
The wire cannot universally distinguish repair from authored geometry.

`TransformInteraction` uses effective geometry for physical handles, pointerdown
snapshots, move/reflow and release sizing classification. Its own preview stays
in presence outside LocalScene; canonical transport decoding and commit metadata
remain intact. `projectCommitGeometry` accepts an optional `SceneGraphLike`
baseline, defaults to canonical, and only this gesture supplies the effective
reader. Explicit authored materialization, virtual-instance resolution,
fractional flex markers and established write quantization retain their existing
pipelines.

Instance occurrence text is measured while a delta is encoded, under one 4096-byte ledger per wire batch. An occurrence the batch cannot admit goes out with its source box instead of failing the encode; `DeltaSerializerV2` owes that instance a re-encode, includes it in the next incremental delta, and `RenderCoreGraphBinding` marks it dirty after each push so the loop wakes for it. Engine materialization returns the same text value for the same source text and override, so an occurrence already measured is recognised by the measurement cache without being charged again, even when a container's layout re-encodes every sibling. Instances that show one text in one box are measured once, and the answer is kept under the name of each (`rememberMeasuredAs`), so a reader that comes to a single instance by itself (a marquee, a click, a label) finds it too. The two boxes a text was last laid out in are remembered: one frame can read it as stored and as its container fitted it, and with one box kept the two readers would displace each other's answer and be charged again in every frame. A batch that re-encoded only owed instances and still owes as many drops the debt rather than spinning. Candidate rendering is stricter: the same typed failure becomes `text-measurement-unavailable` readiness evidence rather than a partially authoritative artifact.

Detached candidate rendering never borrows the ambient editor provider. Each host session registers its candidate resources first, then `prepareGeometry` measures through a provider owned by that same session and font store: the web session uses its in-process render-core, while the native session uses its own surfaceless measurement core alongside Metal. Geometry, snapshot application, settling, capture, and disposal therefore share one candidate lifetime and resource namespace.

## Readback, export, and diagnostics

- `ReadbackChannel` requests rendered pixel data through the injected host.
- `ExportChannel` exposes synchronous and asynchronous raster export variants.
- `FrameMetricsSnapshot` and `renderCoreFrameMetrics` feed the optional profiler sink.
- `renderInstrumentation` records lightweight development diagnostics.
- `flipGateMetrics` holds the pure reducers (latency percentiles, frame pacing, IME verdicts) the profiler and the flip-gate harness share.

`createSceneRasterizer(hostFactory)` draws a frozen scene in a detached session of the host's own and answers it two ways over one lifecycle (session, resources, canonical geometry, settle): `rasterize` composes the selected roots into one fitted PNG (an agent's look). Unless a root is a Slice, they are drawn together in one pass: over their whole surface while that is within the export size limit, and over the fitted window alone (`exportSelectionPng`'s `previewWindow`) when it is not. `exportFile` exports the one selected root as a file (PNG or JPG at the viewport's scale, or a vector PDF) framed at that scale so the session's surface covers it, and refused (`invalid-input`) rather than drawn smaller when the root does not fit `CANDIDATE_RENDER_LIMITS.maxDimension` there. A detached session's `exportChannel.exportNode` therefore takes PDF too: the web session through its own render-core's PDF export, the native one through `detached_renderer_export_node_pdf`, answered in the same `[status][report][pdf]` frame as the main canvas's `export_node_pdf` (`decodeNativePdfExportFrame`).

`ExportChannel.exportNode` accepts two further options for frame-by-frame video export: `time` (seconds; programs in the node draw at that time) and `format: 'rgba'`, which returns raw straight RGBA8 bytes. The size of a raw frame is in `geometry.deviceWidth` / `deviceHeight`. Raw bytes count against `limits.maxBytes` like any encoded output. A render-core build without `_export_node_at` answers `failed`, as the selection and region exports do; callers check capability up front. Native passes the same time through `NodeExportRequest.time_s`.

## Public API and dependencies

Consumers should prefer `@repo/renderer` exports. Explicit subpath exports exist only for narrow integration and test seams. When moving an exported module, update `package.json` and every consumer in the same change.

- `@repo/renderer/text-metrics` exposes the sizing request/result/provider contract, request builder, typed error, and active-provider binding used by Scene Geometry and host tests.
- `@repo/renderer/render-core/readback/TextLayoutMetricsChannel` exposes the host transport adapter, metrics wire decoder, render-core-backed provider factory, and the shared 4096-byte synchronous limit.
- `@repo/renderer/render-core/mirror` exposes `recordSceneMirror` / `replaySceneMirror`. The recorder wraps a `RenderCoreHost` and keeps what the host was handed that a fresh render-core needs to draw the same picture: the last bulk delta and the incremental deltas after it, registered fonts and assets and the background; not the camera, which whoever shows the picture chooses. A bulk restarts the log; a failed apply, a recording over its byte budget, or no bulk yet make `snapshot()` answer `null`. Replay feeds a fresh core in that order and returns the first non-zero status. The recording is the render-core wire, not the document, so it shows a file without the document loading, and is only ever a picture of it.
- `@repo/renderer/render-core/channels/scenePrograms` exposes `createScenePrograms(definitions)`: the program definitions of one frozen scene, numbered for its serializer, with each definition's registration payload (`registrations`) for a detached render-core to take before its delta (the candidate sessions behind `look`). A definition that core refuses (a compile error, a reserved knob), or every one on a core without program registration, is reported on the session's snapshot result as `programNotDrawnDiagnostic(programId, reason)`: a `lossy-rendering` diagnostic whose `feature` is `program-not-drawn:` followed by `JSON.stringify({ programId, reason })` (both may hold `:`), the reason bounded to 500 code units; `programNotDrawn(programId, reason)` states that one rule (trimmed, bounded, a generic reason when empty) for any host reporting a refusal outside a candidate diagnostic. Read it back with `parseProgramNotDrawn(feature)`, which answers `{ programId, reason }` or `null` for any other feature; that module is the one owner of the format. The live canvas follows the open document instead, through `programPushChannel`, owned by `RenderCoreGraphBinding`: every definition of the bound document is registered (`registerProgram`) before the binding's first delta, a changed one is re-registered under the same wire id, a removed one, or one the next document after a document switch lacks, is unregistered, and a restored context gets every definition again. A host without `registerProgram` draws no program usage. `SceneRasterizerHostFactoryV1.compilePrograms(registrations, signal)` (optional) is the compile check behind the on-device agent's `edit`: a host compiles those payloads in a render-core of its own that draws nothing (the web host a fresh 1×1 core, the native host a throwaway detached session, never the editor's canvas) and answers one `ProgramNotDrawn` per refused definition, rejecting when the check cannot run. Each check pays for that core: on web a WebGL context and a render-core WASM instance with its own Ganesh context, created and torn down per check, on native a detached Metal session created and destroyed: cheap next to a `look`, but not free, so call it once per edit with every definition, never per definition.
- `@repo/renderer/render-core/RenderCoreHost` exposes the type-only `RenderCoreHost` contract on its own, so a consumer that only implements or type-checks against the interface (a test double, a recording/instrumentation host, an alternate backend) never pulls in the root barrel's `RenderCoreCanvasEngine` VALUE export, and with it the concrete engine's own runtime dependencies (including its `import.meta.env` read, which an unrelated consumer's `tsc` program has no reason to need typed).
- `@repo/renderer/interactions/interactionCost` exposes per-event interaction-cost recording (`setInteractionCostRecording`, `noteInteractionOp`, `beginInteractionOps`/`drainInteractionOps`, `recordInteractionEventCost`/`drainInteractionEventCosts`, `INTERACTION_OPS`): the one counting path onto `effectiveSceneGraph`/`resolveSceneTarget`/`hitTestGrab` reachable outside the engine's own `setFrameMetricsSink` wiring. Unlike the two type-only exports above, this one is NOT type-only: it publishes MUTABLE MODULE-GLOBAL recording state, shared by every caller in the process, and `drainInteractionEventCosts()`/`drainInteractionOps()` are DESTRUCTIVE reads: each empties what it returns, so a second caller draining the same window gets nothing. A consumer must restore whatever recording state it found (never unconditionally disarm it) and must be the only drainer for its window.

The package may depend on engine data types, paint value types, and shared utilities. It must not depend on app stores, React, a concrete WASM loader, or native desktop bindings.

`SharedEngineContext` is the common contract passed to systems and interactions. Its name is intentional until a separate API decision changes it.

## Development rules

- Keep rendering backend calls behind `RenderCoreHost`.
- Keep graph mutations in explicit commit paths; previews belong to presence and `LocalScene`.
- Treat the binary delta layout as a cross-language protocol and test byte-level changes.
- Reuse shared geometry for chrome projection and hit testing.
- Preserve render-on-demand behavior: new asynchronous inputs must wake the scheduler and clean up their subscriptions.
- Add new public modules deliberately through the root barrel or a documented subpath export.

## Verification

```bash
pnpm --filter @repo/renderer test
pnpm --filter @repo/renderer check-types
pnpm --filter @repo/renderer lint
pnpm --filter web check-types
```
