import {
  collectRemoteTextChrome,
  remoteOutlineEdges,
} from './collectRemoteTextChrome';
import {
  subscribeTextLayoutSnapshots,
  resolveLayoutSnapshotFromSource,
} from '../readback/activeTextLayoutSource';
import { RemoteCursorInterpolator } from '../../core/RemoteCursorInterpolator';
import { EVALUATED_SCENE_PRESENCE } from '../../rendering/helpers/visibleSceneRead';
import { effectiveWorldBox } from '../../rendering/helpers/effectiveWorldBox';
import {
  createEffectiveTransformFrame,
  getEffectiveWorldCorners,
} from '../../core/effectiveTransform';
import { completeChromeCleanup } from './completeChromeCleanup';
import { connectCanonicalSelectionFold } from '../../core/CanonicalSelectionSpatialFold';
import { SelectionChromePreparation } from './SelectionChromePreparation';
import { collectAutoLayoutCanvasChrome } from './collectAutoLayoutCanvasChrome';
import type { AutoLayoutPointer } from './autoLayoutCanvasState';
import { ContainerLabelPreparation } from './ContainerLabelPreparation';
import { HoverContourCache } from './hoverContour';
// packages/renderer/src/render-core/chrome/ChromeProducer.ts
import { createCacheScope, type CacheSlot } from '@repo/shared';
import type { SnapLine } from '@repo/engine/snapping';
import type { NodeComponents } from '@repo/engine/nodes';
import { resolveSceneTarget, sceneTargetKey } from '@repo/engine/scene';
import type { SharedEngineContext } from '../../core/EnginePlugin';
import type { DirtyFlags } from '../../types';
import { ALL_SENTINEL } from '../../core/DirtyTracker';
import type {
  FlatChromeState,
  FlatSceneReveal,
  FlatChromeLabel,
  FlatChromeRect,
} from './encodeChrome';
import type { CanvasAnimationSnapshotInstance } from '../animations/types';
import { serializeChrome } from './encodeChrome';
import { buildChromeState, type MarqueeDragWorld } from './ChromeStateBuilder';
import { collectSelectionChrome } from './collectSelectionChrome';
import { collectHoverChrome } from './collectHoverChrome';
import { selectionUsesAggregateOutline } from './selectionOutlinePolicy';
import {
  resolvedTargetHoverChrome,
  resolvedTargetCornerHandlesChrome,
} from './collectResolvedTargetChrome';
import { collectCornerHandlesChrome } from './collectCornerHandlesChrome';
import {
  collectLayoutGridsChrome,
  type LayoutGridsChromeCollection,
} from './collectLayoutGridsChrome';
import {
  collectComponentSetOutlines,
  outlineRects,
  updateComponentSetOutlines,
  type ComponentSetOutlines,
} from './collectComponentSetOutlinesChrome';
import { collectPathEditChrome } from './collectPathEditChrome';
import { collectPenCreationChrome } from './collectPenCreationChrome';
import {
  restyledContainerLabels,
  containerLabelChrome,
  laidOutContainerLabels,
  createCanvasLabelMeasurer,
  type CollectContainerLabelsChromeInputs,
} from './collectContainerLabelsChrome';
import {
  hitTestLabel as pickLabelAt,
  labelHitDistance,
  type LabelHitInfo,
} from '../../interactions/helpers/chromeHitTest';
import type {
  LabelMeasure,
  LaidOutContainerLabel,
  PreparedContainerLabel,
} from '../../rendering/helpers/containerLabelLayout';
import {
  boxLabelBounds,
  labelQuadContains,
  projectBoxLabelPlacement,
} from '../../rendering/helpers/boxLabelPlacement';
import type {
  ContainerLabelPresentation,
  ContainerLabelStatus,
  ContainerWorkingIndicator,
} from '../../rendering/helpers/containerLabelPresentation';
import { CONTAINER_LABEL_HOVER_ALPHA } from '../../config';
import type { MarqueeState } from '../../interactions/gestures/MarqueeInteraction';
import type { PenPreviewState } from './penChromeTypes';
import { COMPONENT_SELECTION_COLOR } from '../../config';
import {
  hoveredNodeId,
  selectedNodeIds,
} from '../../selection/projectSceneSelection';
import {
  effectiveInstanceRootGraph,
  effectiveSceneGraph,
} from '../../rendering/helpers/effectiveSceneGraph';

function sameIds(
  current: ReadonlySet<string>,
  next: readonly string[],
): boolean {
  return current.size === next.length && next.every((id) => current.has(id));
}

/** Live interaction state exposed by the selection handler. */
interface SelectionInteractionSource {
  readonly autoLayoutPointer?: AutoLayoutPointer | null;
  readonly marquee: MarqueeState | null;
  readonly isHoverSuppressed: boolean;
}

/** The snap-guides getter exposed by the `'snap'` plugin (`SnapGuideStore`). */
interface SnapGuideSource {
  getGuides(): readonly SnapLine[];
}

/** The pen-state getter the `'pen-creation'` plugin (PenCreationHandler) exposes. */
interface PenPreviewSource {
  getPenPreviewState(): PenPreviewState | null;
}

/**
 * Components whose change can move, hide, or recolor a container label. The label
 * layout reads a node's world transform (`transform`), visibility (`appearance`),
 * and component-system roles (`componentVariant` / `componentSet` / `instance` → the
 * component-family label color) — plus name + parent-eligibility, which arrive as a
 * STRUCTURAL change (absent `nodeTouches`, handled below). A `nodeTouches` set
 * limited to OTHER keys (`fills` / `strokes` / `effects` / `cornerRadius` / …) is
 * NOT label-relevant — the same DENY-list discipline `decideShapeUpdate` uses for
 * geometry re-tessellation. (The component-system keys are defence-in-depth: in
 * practice they're always written alongside a structural add/reparent in the same
 * atomic, but listing them keeps the gate self-sufficient.)
 */
const LABEL_RELEVANT_KEYS: ReadonlySet<keyof NodeComponents> = new Set([
  'transform',
  'appearance',
  'componentVariant',
  'componentSet',
  'instance',
]);

/**
 * Does this frame's node-dirty set touch anything the container labels depend on?
 * A STRUCTURAL change (add / remove / recreate / RENAME / REPARENT) surfaces as a
 * dirty id with ABSENT or empty `nodeTouches` → always treated as relevant
 * (bias-safe: a missed input ships a stale label). A component edit is relevant
 * only when it touched `transform` (move / resize) or `appearance` (visibility).
 */
function nodeChangeTouches(
  dirty: DirtyFlags,
  relevantKeys: ReadonlySet<keyof NodeComponents>,
): boolean {
  if (dirty.nodes.has(ALL_SENTINEL)) return true;
  for (const id of dirty.nodes) {
    const touched = dirty.nodeTouches.get(id);
    if (touched === undefined || touched.size === 0) return true;
    for (const key of touched) if (relevantKeys.has(key)) return true;
  }
  return false;
}

// The label owner tracks its own committed and LocalScene changes, so only
// dirtiness with no equivalent source signal invalidates it explicitly.
function needsLabelPreparationInvalidation(dirty: DirtyFlags): boolean {
  return dirty.tokens || dirty.nodes.has(ALL_SENTINEL);
}

/**
 * Components whose change can move, reshape, recolor, or add/remove a layout-grid
 * overlay band. The band geometry reads a frame's world box (`transform`) and its
 * grid config (`layoutGrids`); nothing else feeds it. A `nodeTouches` set limited
 * to OTHER keys (`fills` / `strokes` / `effects` / `appearance` / …) is NOT
 * grid-relevant — the same DENY-list discipline the label gate uses.
 */
const GRID_RELEVANT_KEYS: ReadonlySet<keyof NodeComponents> = new Set([
  'transform',
  'layoutGrids',
]);
/** A grid-free scene can gain a visible source only through config or structure. */
const GRID_SOURCE_RELEVANT_KEYS: ReadonlySet<keyof NodeComponents> = new Set([
  'layoutGrids',
]);

/**
 * Does this frame's node-dirty set touch anything the layout-grid overlay depends
 * on? A STRUCTURAL change (add / remove / recreate — absent or empty `nodeTouches`)
 * is always relevant (a grid frame may have appeared / vanished). A component edit
 * is relevant only when it touched `transform` (the world box the bands ride) or
 * `layoutGrids` (the grid config / visibility). Grids carry NO scale-dependent
 * layout, so — unlike the labels — a scale change is NOT a grid input.
 */
const COMPONENT_SET_OUTLINE_RELEVANT_KEYS: ReadonlySet<keyof NodeComponents> =
  new Set(['transform', 'componentVariant', 'componentSet']);

/**
 * Gathers the per-frame chrome from a render-AGNOSTIC engine context and encodes
 * it for the render-core chrome channel (`set_chrome`). `RenderCoreCanvasEngine`
 * drives this production chrome producer each frame.
 *
 * The CONTEXT-DERIVABLE chrome lives here: selection boxes + size badge, the
 * hover outline, container labels, corner-radius handles, and the path-edit
 * vertex overlay — all pure transforms of `(graph, selection, presence,
 * worldTransformCache, viewport, theme, lodFlags)`.
 *
 * GESTURE-TRANSIENT chrome — the marquee rubber-band, snap guide lines, and the
 * pen creation preview — is ALSO gathered here. The producer reads live gesture
 * state through the engine plugins:
 *   - marquee → the `'selection'` plugin's `marquee` getter (SelectionHandler),
 *   - snap guides → the `'snap'` plugin's `getGuides()` (`SnapGuideStore`),
 *   - pen creation → the `'pen-creation'` handler's `getPenPreviewState()`, fed
 *     through `collectPenCreationChrome`.
 *
 * PERFORMANCE (#6). Every collector here is bounded by its gesture / selection
 * EXCEPT the THREE O(scene) collectors — `collectContainerLabelsChrome`
 * (`getAllNodes()` + per-label `measureText`) and `collectLayoutGridsChrome`
 * plus `collectComponentSetOutlinesChrome` (both are a `getAllNodes()` walk plus
 * a per-node component check). Re-running them on every awake
 * frame — including every Partial-settle drain frame — is a fixed O(scene) tax
 * so all three follow the same dirty-flag invalidation boundary as the scene delta.
 * Their results are CACHED and recomputed only on a relevant `DirtyFlags` change:
 * labels on a label-relevant change (transform / appearance / structure / scale /
 * selection), grids on a grid-relevant change (transform / layoutGrids / structure —
 * plus presence, but only when the scene actually HAS grids, since grids are pan-
 * AND zoom-invariant world rects so a pure pan / zoom / non-grid edit reuses the
 * cache). The bounded chrome stays per-frame (the marquee / pen rubber-band wakes
 * the loop with an EMPTY dirty, so it must not be gated off).
 *
 * Live-measurement chrome (`collectMeasurementChrome` + friends) has no live
 * gesture producer yet (no gesture computes `Measurement[]` today), so it is not
 * gathered here — it lands when a measurement gesture drives it.
 */
function createSelectionWorldSummaryReader(
  owner: CacheSlot<SelectionChromePreparation | null>,
): NonNullable<SharedEngineContext['readSelectionWorldSummary']> {
  // Capture only the nullable bridge. Its null fallback never captures the
  // producer/context; the existing producer scope resets it on disposal.
  return () => {
    const preparation = owner.current;
    if (preparation === null) throw new Error('Disposed selected chrome owner');
    return preparation.readWorldSummary();
  };
}

/** Ids as either a set or the keys of a map — what an id lookup needs. */
type IdLookup = ReadonlySet<string> | ReadonlyMap<string, unknown>;
const NO_PREVIEW_IDS: IdLookup = new Set<string>();

/** Only direct selection of a non-working label can change collision order. */
function labelPriorityChanged(
  candidates: readonly PreparedContainerLabel[],
  previous: ReadonlySet<string>,
  next: ReadonlySet<string>,
  working: ReadonlySet<string>,
): boolean {
  return (
    previous !== next &&
    (previous.size !== 0 || next.size !== 0) &&
    candidates.some(
      ({ id }) => previous.has(id) !== next.has(id) && !working.has(id),
    )
  );
}

interface LabelWindowOrigin {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class ChromeProducer {
  private readonly pendingRemoteTextLayouts = new Set<string>();
  private readonly disposeTextLayoutListener: () => void;
  private readonly remoteCursors = new RemoteCursorInterpolator();

  isAnimating(): boolean {
    return this.remoteCursors.isAnimating();
  }

  private readonly contourCache = new HoverContourCache();
  private readonly selectionPreparation: SelectionChromePreparation;
  private readonly cacheScope = createCacheScope();
  private disposed = false;
  private readonly worldSummaryReaderOwner =
    this.cacheScope.slot<SelectionChromePreparation | null>(null);
  private disconnectCanonicalFold: (() => void) | null = null;
  private readonly readWorldSummary = createSelectionWorldSummaryReader(
    this.worldSummaryReaderOwner,
  );
  private readonly utf8Encoder = new TextEncoder();
  private readonly textBytes = this.cacheScope.boundedMap<string, Uint8Array>(
    2048,
  );
  private readonly encodeText = (text: string): Uint8Array => {
    const cached = this.textBytes.get(text);
    if (cached) return cached;
    const bytes = this.utf8Encoder.encode(text);
    // One unusually long name must not pin an unbounded blob for this editor.
    if (bytes.length <= 512) this.textBytes.set(text, bytes);
    return bytes;
  };
  private readonly context: SharedEngineContext;
  private readonly measure: (text: string, fontSize: number) => LabelMeasure;
  /**
   * Cached output of the first O(scene) collector (`collectContainerLabelsChrome`).
   * Recomputed only when a label-relevant input changed (see `build`); reused by
   * reference otherwise, so a drain / pure-pan frame pays O(1) for it instead of a
   * full `getAllNodes()` walk + per-label `measureText`.
   */
  /** The ids the last outline pass saw previewed, so their sets settle back. */
  private readonly outlinePreviewIds = this.cacheScope.slot<IdLookup>(NO_PREVIEW_IDS);
  /** The camera pan the cached label layout's window is centred on. */
  private readonly labelsLaidAt = this.cacheScope.slot<LabelWindowOrigin | null>(null);
  // Selection used to prioritize candidates in the one cached layout.
  private readonly labelSelection = this.cacheScope.slot<ReadonlySet<string>>(
    new Set(),
  );
  private cachedLabels: readonly FlatChromeLabel[] | null = null;
  // Owner: this producer; one latest layout, invalidated with cachedLabels on
  // label-relevant inputs and cleared with its cache scope on disposal.
  /**
   * The label hit quads of the last hit test. Owner: this producer. A pointer
   * move asks where the labels are, and laying every container label out again
   * to answer it cost each hover the size of the document. Valid while the
   * prepared labels, scale, presence and collision priorities are unchanged.
   * A pan within the layout window translates the quads. Working-frame and
   * font changes clear the entry, as does disposing the producer.
   */
  private readonly labelHits = this.cacheScope.slot<{
    source: ReturnType<ContainerLabelPreparation['read']>;
    selectedIds: ReadonlySet<string>;
    scale: number;
    x: number;
    y: number;
    /** The pan its layout window is centred on; `x` / `y` follow later pans. */
    laidAt: LabelWindowOrigin | null;
    presence: ReturnType<SharedEngineContext['presence']['getLocalPresence']>;
    quads: readonly LabelHitInfo[];
  } | null>(null);
  private readonly laidOutLabels = this.cacheScope.slot<
    readonly LaidOutContainerLabel[]
  >([]);
  /** `laidOutLabels` by node id, for per-label reads. Same owner and lifetime. */
  private readonly laidOutLabelsById = this.cacheScope.map<
    string,
    LaidOutContainerLabel
  >();
  private readonly workingIndicators = this.cacheScope.map<
    string,
    ContainerWorkingIndicator
  >();
  private readonly labelPreparation: ContainerLabelPreparation;
  private workingFrameIds = new Set<string>();
  private cachedLabelSource: ReturnType<
    ContainerLabelPreparation['read']
  > | null = null;
  /**
   * The viewport scale the cached labels were laid out at. A SCALE change re-runs
   * the layout (ellipsis truncation + the fits-an-ellipsis gate + collision all scale
   * with zoom); a pure PAN does not — the emitted labels are pan-invariant world
   * boxes that render-core re-projects to the live pan at blit time.
   */
  private lastScale = Number.NaN;
  labelLayoutVersion = 0;
  private persistentStatusIds = new Set<string>();
  private statusIds = new Set<string>();
  private workingStatusIds = new Set<string>();
  private excludedLabelIds: ReadonlySet<string> = new Set();
  /**
   * Cached output of the SECOND O(scene) collector (`collectLayoutGridsChrome`).
   * Recomputed only when a grid-relevant input changed (see `build`); reused by
   * reference otherwise, so a pan / zoom / non-grid edit — and any drag in a
   * grid-free doc — pays O(1) for it instead of a full `getAllNodes()` walk.
   * Owner: this producer; capacity: one latest collection, no node references.
   * Validity: source config/structure always; presence/transform when a visible
   * source can emit bands after geometry changes. Degenerate metadata stays
   * geometry-independent. The existing cacheScope.own reset clears it on disposal.
   */
  private cachedGrids: LayoutGridsChromeCollection | null = null;
  /** Cached output of the Component Set scene-wide chrome collector. */
  private componentSetOutlinesVisible = true;
  private cachedComponentSetOutlines: readonly FlatChromeRect[] | null = null;
  /**
   * Every Component Set's outline by id, behind `cachedComponentSetOutlines`.
   * Owner: this producer; capacity: one entry per Component Set on the page.
   * Validity: a node edit refreshes only the sets at, above or below it; a
   * structural, presence or whole-scene change rebuilds it. Cleared with the
   * cache scope.
   */
  private componentSetOutlineMap: ComponentSetOutlines | null = null;
  /** Tear-down for the DOM font-load listener (FOUT invalidation); null off-DOM. */
  private disposeFontListener: (() => void) | null = null;

  constructor(
    context: SharedEngineContext,
    measure?: (text: string, fontSize: number) => LabelMeasure,
  ) {
    this.context = context;
    this.disposeTextLayoutListener = subscribeTextLayoutSnapshots(() => {
      for (const id of this.pendingRemoteTextLayouts) {
        if (resolveLayoutSnapshotFromSource(id)) {
          this.pendingRemoteTextLayouts.clear();
          context.requestRender();
          break;
        }
      }
    });
    this.selectionPreparation = new SelectionChromePreparation(
      context,
      this.contourCache,
    );
    this.worldSummaryReaderOwner.current = this.selectionPreparation;
    context.readSelectionWorldSummary = this.readWorldSummary;
    this.disconnectCanonicalFold = connectCanonicalSelectionFold(
      context,
      this.worldSummaryReaderOwner,
    );
    this.labelPreparation = new ContainerLabelPreparation(context);
    this.cacheScope.own(() => {
      this.cachedLabels = null;
      this.laidOutLabels.current = [];
      this.laidOutLabelsById.clear();
      this.cachedLabelSource = null;
      this.lastScale = Number.NaN;
      this.cachedGrids = null;
      this.cachedComponentSetOutlines = null;
      this.componentSetOutlineMap = null;
    });
    // The base measurer: an injected one (tests), else canvas-backed when a DOM is
    // available (production), else a font-size box (headless) so collision AABBs
    // still have a second axis. Wrap it in a (fontSize, text) cache — the family is
    // constant (`Inter`) — so a re-layout never re-`measureText`s an unchanged label.
    // The two parts are joined by NUL rather than a printable separator, so a
    // name that contains the separator can't collapse two pairs onto one key.
    const base =
      measure ??
      createCanvasLabelMeasurer() ??
      ((_text: string, fontSize: number) => ({ width: 0, height: fontSize }));
    const measureCache = this.cacheScope.map<string, LabelMeasure>();
    this.measure = (text, fontSize) => {
      const key = `${fontSize}\u0000${text}`;
      let m = measureCache.get(key);
      if (m === undefined) {
        m = base(text, fontSize);
        measureCache.set(key, m);
      }
      return m;
    };
    // FOUT: the DOM `Inter` webfont changes canvas `measureText` advance widths when
    // it loads → ellipsis drifts. Drop BOTH the measure cache and the label cache on
    // a font load (Excalidraw's `loadingdone`-clears-charWidth pattern). This is the
    // DOM FontFaceSet, distinct from render-core's `onFontRegistered` callback.
    if (typeof document !== 'undefined' && document.fonts) {
      const onFontLoad = () => {
        measureCache.clear();
        this.cachedLabels = null;
        this.labelHits.current = null;
      };
      document.fonts.addEventListener('loadingdone', onFontLoad);
      void document.fonts.ready.then(onFontLoad);
      this.disposeFontListener = () =>
        document.fonts.removeEventListener('loadingdone', onFontLoad);
    }
  }

  /**
   * Build the per-frame `FlatChromeState`. Pass the flushed `DirtyFlags` so the
   * container-label layout is recomputed on a label-relevant change. Selected
   * geometry has its own exact source lifetime; hover, destination and gesture
   * overlays are read live even when their wake carries an empty dirty set.
   */
  build(dirty?: DirtyFlags): FlatChromeState {
    const ctx = this.context;
    const sceneSelection = ctx.state.getSelection();
    const { dropTargetFrameId } = sceneSelection;
    const graph = ctx.state.getGraph();
    const preparedSelection = this.selectionPreparation.read();
    const resolvedGraph = preparedSelection.sceneRead.graph;
    const presence = ctx.presence;
    const wtc = ctx.worldTransformCache;
    const viewport = ctx.state.getViewport();
    const { theme, selectionColor } = ctx.state.getTheme();
    const { activeTool } = ctx.state.getActiveTool();
    const editingPathId = ctx.state.getEditingPathId();

    // A live transform gesture hides the corner-radius handles.
    const local = presence.getLocalPresence();
    // A staged landing is not on the canvas yet: nothing describes it.
    const staging = ctx.staging;
    const stagedHover =
      staging !== undefined &&
      staging.stagedRoots().length > 0 &&
      staging.isStaged(hoveredNodeId(sceneSelection) ?? '');
    const hoverSuppressed =
      local !== null ||
      stagedHover ||
      ctx.getPlugin<SelectionInteractionSource>('selection')
        ?.isHoverSuppressed === true;
    const hoveredId = hoverSuppressed ? null : hoveredNodeId(sceneSelection);
    const transformActive =
      local !== null &&
      (local.kind === 'resize' ||
        local.kind === 'rotate' ||
        local.kind === 'scale');
    /**
     * A MOVE gets out of its own way: for as long as one runs, the chrome that
     * describes the element being carried is not drawn — the selection frame,
     * its handles, the corner knobs, the size badge and the hover outline. All
     * of it says what is being held, which is under the pointer where the user
     * can already see it; hiding it leaves the screen to say the thing the user
     * is actually watching for, which is where the element will land.
     *
     * So the destination chrome is untouched by this: the snap guides, the
     * measurements between elements, and the drop-target highlight (which
     * `collectSelectionChrome` emits from `dropTargetFrameId`, outside the
     * visibility profile) all keep drawing exactly as they did.
     *
     * A resize, a rotate or a scale keeps its selection controls, because
     * each is performed by grabbing one of these very handles.
     *
     * It is read from presence every frame rather than latched, so both endings
     * of a move restore the chrome by the same route: committed or cancelled,
     * the gesture releases its presence (`NodeLiveEditSession.release`) and the
     * next frame simply finds nothing in flight.
     */
    const { selectedIds, visibility: selectionVisibility } = preparedSelection;
    const resolvedTargets =
      preparedSelection.projection?.resolvedInstances ?? [];
    const sceneRead = preparedSelection.sceneRead;
    // Source overlays and decoded local gestures now share the same evaluated
    // graph. Geometry collectors must not apply Presence to that graph again.
    // WorldTransformCache already keys by view identity as well as version.
    const chromeTransformCache = wtc;

    // The destination is transient and independent of the held geometry. A
    // pointer-only wake must not remeasure an unchanged large selection merely
    // because its hover or destination changed.
    const destination =
      dropTargetFrameId === null
        ? null
        : collectSelectionChrome({
            contourCache: this.contourCache,
            selectedIds: new Set<string>(),
            viewportScale: viewport.scale,
            dropTargetFrameId,
            graph: resolvedGraph,
            presence: EVALUATED_SCENE_PRESENCE,
            worldTransformCache: chromeTransformCache,
          });
    // Corner knobs have one target: hidden while that target is staged.
    const stagedCornerTarget =
      staging !== undefined &&
      staging.stagedRoots().length > 0 &&
      [...sceneSelection.targets.values()].some((target) =>
        staging.isStaged(
          target.kind === 'node' ? target.nodeId : target.instanceId,
        ),
      );
    const heldSelection = preparedSelection.selectionChrome;
    const hideSharedBox =
      sceneSelection.targets.size > 1 &&
      ctx.state.isMultiSelectionBoxVisible?.() === false;
    const heldOutlines = heldSelection?.selection ?? [];
    // A selection can mix a single concrete node with virtual instance layers.
    // In that case the primary outline surrounds just that node.
    const visibleOutlines = hideSharedBox
      ? selectedIds.size === 1
        ? heldOutlines.map((record) =>
            record.isPrimary
              ? { ...record, showHandles: false, handleMask: 0 }
              : record,
          )
        : heldOutlines.filter((record) => !record.isPrimary)
      : heldOutlines;
    const selection =
      heldSelection !== null || destination !== null
        ? {
            // Keep the destination before member/shared records, exactly as the
            // original combined collector emitted it.
            selection: [...(destination?.selection ?? []), ...visibleOutlines],
            sizeBadges: hideSharedBox ? [] : (heldSelection?.sizeBadges ?? []),
          }
        : null;

    const hoveredTarget = hoverSuppressed ? null : sceneSelection.hoveredTarget;
    // Idle hover sees LocalScene geometry, including instance previews. Active
    // edits are gated before resolving targets or building contours.
    // Hover cannot reintroduce a selected member's outline when the selection
    // policy has deliberately reduced those members to the shared box.
    const suppressHover =
      hoverSuppressed ||
      (selectionUsesAggregateOutline(selectedIds.size) &&
        hoveredTarget !== null &&
        sceneSelection.targets.has(sceneTargetKey(hoveredTarget)));
    const resolvedHover =
      !suppressHover && hoveredTarget
        ? resolveSceneTarget({ ...sceneRead, target: hoveredTarget })
        : undefined;
    const resolvedHoverUsesComponentGeometry =
      resolvedHover !== undefined &&
      (resolvedHover.target.kind === 'instance-layer' ||
        resolvedHover.rootInstance !== undefined);
    const hover = suppressHover
      ? null
      : resolvedHoverUsesComponentGeometry && activeTool === 'move'
        ? resolvedTargetHoverChrome(
            resolvedHover,
            this.contourCache,
            graph.getVersion(),
          )
        : collectHoverChrome({
            contourCache: this.contourCache,
            hoveredId,
            tool: activeTool,
            graph: resolvedGraph,
            presence: EVALUATED_SCENE_PRESENCE,
            worldTransformCache: chromeTransformCache,
          });

    const resolvedCornerTarget =
      sceneSelection.targets.size === 1 &&
      resolvedTargets.length === 1 &&
      (resolvedTargets[0]!.target.kind === 'instance-layer' ||
        resolvedTargets[0]!.rootInstance !== undefined)
        ? resolvedTargets[0]!
        : undefined;
    // The gestures that answer "no corner knobs" before the selection is
    // consulted at all are exactly the ones whose profile says so, so the answer
    // is READ from the profile rather than re-derived from the gesture kind
    // here. That is what keeps `cornerRadius` a load-bearing field rather than a
    // decorative one, and it is why creation and a move need no mention: both
    // profiles already declare it.
    //
    // This is only the half that short-circuits. A resize / rotate / scale hides
    // the knobs too, further down the chain through `transformActive`, which the
    // concrete collector also reads for itself.
    const readOnly = !ctx.state.isEditable();
    const cornerHandlesHiddenOutright =
      readOnly || stagedCornerTarget || selectionVisibility?.cornerRadius === false;
    const cornerHandle = cornerHandlesHiddenOutright
      ? null
      : !transformActive &&
          sceneSelection.targets.size === 1 &&
          resolvedCornerTarget !== undefined
        ? resolvedTargetCornerHandlesChrome(
            resolvedCornerTarget,
            viewport.scale,
          )
        : sceneSelection.targets.size === 1
          ? collectCornerHandlesChrome({
              selectedIds,
              transformActive,
              scale: viewport.scale,
              graph: resolvedGraph,
              presence: EVALUATED_SCENE_PRESENCE,
              worldTransformCache: chromeTransformCache,
            })
          : null;

    const pathEditVertices = readOnly
      ? []
      : collectPathEditChrome({
          editingPathId,
          graph: resolvedGraph,
          presence: EVALUATED_SCENE_PRESENCE,
          worldTransformCache: wtc,
        });

    // Layout-grid overlay bands (L2b) — the SECOND O(scene) collector (#6). EVERY
    // frame-with-grids in the scene, not just the selection (the reference tool
    // shows grids on unselected frames too). CACHED like the container labels:
    // recompute only on a grid-relevant change; grids are pan- AND zoom-invariant
    // world rects (no scale-dependent layout), so a pure pan / zoom / non-grid edit
    // reuses the cache. Presence/transform invalidate when visible source metadata
    // can emit bands after a geometry change, even if a collapsed frame emits none.
    // Missing/hidden grids and metadata-only empty definitions (count/size <= 0)
    // ignore those inputs. Config/structural changes still rebuild conservatively.
    const cachedGrids = this.cachedGrids;
    let rebuildGrids = cachedGrids === null || dirty === undefined;
    if (!rebuildGrids && cachedGrids !== null && dirty !== undefined) {
      rebuildGrids =
        (cachedGrids.hasGeometrySensitiveSources && dirty.presence) ||
        (nodeChangeTouches(
          dirty,
          cachedGrids.hasGeometrySensitiveSources
            ? GRID_RELEVANT_KEYS
            : GRID_SOURCE_RELEVANT_KEYS,
        ) &&
          // A page with no grid gains one only from a node that carries it:
          // walking the whole page to find none again made every structural
          // edit of a large page (a paste) pay for the page.
          (cachedGrids.sourceCount > 0 ||
            dirty.nodes.has(ALL_SENTINEL) ||
            [...dirty.nodes].some(
              (id) =>
                (resolvedGraph.getNode(id)?.components.layoutGrids?.grids
                  .length ?? 0) > 0,
            )));
    }
    if (rebuildGrids) {
      this.cachedGrids = collectLayoutGridsChrome(
        {
          graph: resolvedGraph,
          presence: EVALUATED_SCENE_PRESENCE,
          worldTransformCache: chromeTransformCache,
        },
        { includeSourceSummary: true },
      );
    }
    const layoutGrids = this.cachedGrids?.bands ?? [];

    const cachedComponentSetOutlines = this.cachedComponentSetOutlines;
    let rebuildComponentSetOutlines =
      this.componentSetOutlinesVisible &&
      (cachedComponentSetOutlines === null || dirty === undefined);
    if (
      !rebuildComponentSetOutlines &&
      cachedComponentSetOutlines !== null &&
      dirty !== undefined
    ) {
      rebuildComponentSetOutlines =
        (cachedComponentSetOutlines.length > 0 && dirty.presence) ||
        nodeChangeTouches(dirty, COMPONENT_SET_OUTLINE_RELEVANT_KEYS);
    }
    if (rebuildComponentSetOutlines) {
      const inputs = {
        graph: resolvedGraph,
        presence,
        transformFrame: createEffectiveTransformFrame(null),
        worldTransformCache: chromeTransformCache,
      };
      // A node edit moves only the sets at, above or below it, and so does a
      // gesture preview: the sets its carried nodes touch now, plus the ones
      // the previous frame's preview touched (they return to rest when the
      // gesture ends). Walking the page for every frame of a gesture cost each
      // of those frames the size of the document. Structural changes keep
      // walking the page, as before.
      const previous = this.componentSetOutlineMap;
      const classified =
        dirty !== undefined &&
        !dirty.nodes.has(ALL_SENTINEL) &&
        [...dirty.nodes].every(
          (id) => (dirty.nodeTouches.get(id)?.size ?? 0) > 0,
        );
      // The override map itself answers "is this node previewed"; copying its
      // keys would cost the size of the gesture on every frame.
      const previewIds: IdLookup =
        presence.getLocalPresence()?.overrides ?? NO_PREVIEW_IDS;
      let incremental: ComponentSetOutlines | null = null;
      if (previous !== null && dirty !== undefined && classified) {
        incremental = updateComponentSetOutlines(
          previous,
          dirty.nodes,
          inputs,
        );
        if (incremental !== null && dirty.presence) {
          for (const ids of new Set([previewIds, this.outlinePreviewIds.current])) {
            if (incremental === null || ids.size === 0) continue;
            incremental = updateComponentSetOutlines(incremental, ids, inputs, {
              previewOnly: true,
            });
          }
        }
      }
      this.outlinePreviewIds.current = previewIds;
      const next = incremental ?? collectComponentSetOutlines(inputs);
      if (next !== previous || this.cachedComponentSetOutlines === null)
        this.cachedComponentSetOutlines = outlineRects(next);
      this.componentSetOutlineMap = next;
    }
    const componentSetOutlines = this.cachedComponentSetOutlines ?? [];

    // ── Gesture-transient chrome (9b.13) ──────────────────────────────────────
    // Sourced from the shared backend-neutral plugins (see class doc). Each is
    // absent (null / empty) when its gesture isn't in flight.
    const marqueeState =
      ctx.getPlugin<SelectionInteractionSource>('selection')?.marquee ?? null;
    const marquee: MarqueeDragWorld | null = marqueeState
      ? {
          startX: marqueeState.startX,
          startY: marqueeState.startY,
          currentX: marqueeState.currentX,
          currentY: marqueeState.currentY,
        }
      : null;

    const snapLines = ctx.getPlugin<SnapGuideSource>('snap')?.getGuides() ?? [];

    const penState =
      ctx.getPlugin<PenPreviewSource>('pen-creation')?.getPenPreviewState() ??
      null;
    const penChrome = collectPenCreationChrome({ pen: penState, viewport });

    // Path-edit and pen-creation share the `pathVertices` slot (mutually exclusive
    // — you can't path-edit a committed node while drawing a new one). When a pen
    // gesture is live its vertices win; otherwise the path-edit overlay's.
    const pathVertices = penState ? penChrome.pathVertices : pathEditVertices;

    // ── Container labels — the ONE O(scene) collector (#6) ────────────────────
    // Recompute the label layout only on a label-relevant change; reuse the cache
    // otherwise. A pure pan keeps the cache (labels are pan-invariant world boxes);
    // a scale change re-runs it (ellipsis + the fits-an-ellipsis gate + collision).
    if (dirty && needsLabelPreparationInvalidation(dirty)) {
      this.labelPreparation.invalidate();
    }
    const labelSource = this.labelPreparation.read(this.persistentStatusIds);
    const labelSelectedIds = selectedNodeIds(sceneSelection);
    const scaleChanged = viewport.scale !== this.lastScale;
    let rebuildLabels =
      this.cachedLabels === null ||
      scaleChanged ||
      labelSource !== this.cachedLabelSource ||
      labelPriorityChanged(
        labelSource.labels,
        this.labelSelection.current,
        labelSelectedIds,
        this.workingFrameIds,
      ) ||
      // The layout covers a window around the view it was made at.
      !this.labelWindowCovers(this.labelsLaidAt.current);
    if (!rebuildLabels) {
      rebuildLabels =
        dirty === undefined ||
        dirty.background ||
        nodeChangeTouches(dirty, LABEL_RELEVANT_KEYS);
    }
    this.labelSelection.current = labelSelectedIds;
    if (!rebuildLabels && dirty?.selection) {
      // Priorities are unchanged, so only paint can differ.
      const restyled = restyledContainerLabels(
        this.laidOutLabels.current,
        this.labelInputs(labelSource.graph),
      );
      if (
        restyled.some(
          (label, index) => label !== this.laidOutLabels.current[index],
        )
      ) {
        this.storeLaidOutLabels(restyled);
      }
    }
    if (rebuildLabels) {
      this.storeLaidOutLabels(
        laidOutContainerLabels(
          this.labelInputs(labelSource.graph),
          labelSource.labels,
        ),
      );
      this.cachedLabelSource = labelSource;
      this.lastScale = viewport.scale;
      this.labelsLaidAt.current = this.labelWindowOrigin();
    }

    const spacingPointer =
      ctx.getPlugin<SelectionInteractionSource>('selection')?.autoLayoutPointer;
    const visualTarget = spacingPointer?.visualTarget;
    // The collector also reads the gesture's insertion decision. Gather it on
    // every build, including creation tools with no selection spacing pointer.
    const autoLayout = collectAutoLayoutCanvasChrome({
      context: ctx,
      sceneRead,
      readOnly,
      activeHit: spacingPointer?.activeHit,
      hoverHit:
        visualTarget === undefined ? spacingPointer?.target : visualTarget,
      pointer: spacingPointer?.worldPoint ?? null,
      occupiedLabels: [
        ...(selection?.sizeBadges ?? []),
        ...(this.cachedLabels ?? []),
      ],
    });

    const collaborators = (
      presence.getRemoteCollaborators?.(ctx.state.getActivePageId()) ?? []
    ).filter((peer) => peer.pageId === ctx.state.getActivePageId());
    this.remoteCursors.setTargets(
      new Map(
        collaborators.flatMap((peer) =>
          peer.cursor
            ? [
                [
                  peer.id,
                  { ...peer.cursor, color: peer.color, name: peer.name },
                ] as const,
              ]
            : [],
        ),
      ),
      performance.now(),
    );
    const remoteCursors = [
      ...this.remoteCursors.tick(performance.now()).values(),
    ];
    this.pendingRemoteTextLayouts.clear();
    const remoteFrame = createEffectiveTransformFrame(null);
    const remoteSelections = collaborators.flatMap((peer) =>
      peer.selectedNodeIds.flatMap((id) => {
        const box = effectiveWorldBox(
          resolvedGraph,
          wtc,
          EVALUATED_SCENE_PRESENCE,
          id,
          remoteFrame,
        );
        if (!box) return [];
        if (Math.abs(box.skew ?? 0) > 1e-7) {
          const corners = getEffectiveWorldCorners(
            resolvedGraph,
            wtc,
            EVALUATED_SCENE_PRESENCE,
            id,
            remoteFrame,
          );
          return corners ? remoteOutlineEdges(corners, peer.color) : [];
        }
        return [
          {
            x: box.x,
            y: box.y,
            w: box.width,
            h: box.height,
            rotation: (box.rotation * Math.PI) / 180,
            color: peer.color,
          },
        ];
      }),
    );
    for (const peer of collaborators) {
      const text = collectRemoteTextChrome(
        resolvedGraph,
        wtc,
        peer,
        remoteFrame,
      );
      remoteSelections.push(...text.outlines);
      if (text.pendingNodeId)
        this.pendingRemoteTextLayouts.add(text.pendingNodeId);
    }

    return buildChromeState({
      remoteCursors,
      remoteSelections,
      autoLayoutMarks: autoLayout.marks,
      autoLayoutLabels: autoLayout.labels,
      selection,
      hover,
      cornerHandles: cornerHandle ? [cornerHandle] : [],
      pathVertices,
      penGuides: penChrome.penGuides,
      layoutGrids,
      componentSetOutlines,
      containerLabels: this.cachedLabels ?? [],
      marquee,
      snapLines,
      theme,
      selectionColor,
      componentSelectionColor: COMPONENT_SELECTION_COLOR,
    });
  }

  private storeLaidOutLabels(laid: readonly LaidOutContainerLabel[]): void {
    this.labelLayoutVersion++;
    this.laidOutLabels.current = laid;
    this.laidOutLabelsById.clear();
    this.workingIndicators.clear();
    const labels: FlatChromeLabel[] = [];
    for (const label of laid) {
      this.laidOutLabelsById.set(label.nodeId, label);
      if (label.text) labels.push(containerLabelChrome(label));
      if (label.workingIndicator)
        this.workingIndicators.set(label.nodeId, label.workingIndicator);
    }
    this.cachedLabels = labels;
  }

  /**
   * The inputs the container-label layout needs, read from the LIVE context.
   * Shared by the per-frame draw (`build`) and the click-to-select hit test
   * (`hitTestLabel`) so both lay the labels out identically.
   */
  private labelInputs(
    preparedGraph?: CollectContainerLabelsChromeInputs['graph'],
  ): CollectContainerLabelsChromeInputs {
    const ctx = this.context;
    const selection = ctx.state.getSelection();
    const selectedIds = selectedNodeIds(selection);
    const hoveredId = hoveredNodeId(selection);
    const { theme } = ctx.state.getTheme();
    const labelWindow = this.labelWindow();
    const graph =
      preparedGraph ??
      effectiveInstanceRootGraph({
        pageId: ctx.state.getActivePageId(),
        graph: effectiveSceneGraph(ctx.state.getGraph(), ctx.localScene),
        components: ctx.state.getComponentIndex(),
      });
    return {
      graph,
      presence: ctx.presence,
      worldTransformCache: ctx.worldTransformCache,
      viewport: ctx.state.getViewport(),
      selectedIds,
      hoveredId,
      theme,
      workingFrameIds: this.workingFrameIds,
      statusIds: this.statusIds,
      persistentStatusIds: this.persistentStatusIds,
      workingStatusIds: this.workingStatusIds,
      excludedIds: this.excludedLabelIds,
      measure: this.measure,
      ...(labelWindow ? { labelWindow } : {}),
    };
  }

  /**
   * The canvas in CSS px, from its backing size (reading its layout box here
   * could force a reflow on every frame). `null` before it has a size.
   */
  private canvasCssSize(): { width: number; height: number } | null {
    // A context without a canvas (a detached projection) lays out the page.
    const canvas = this.context.canvas as HTMLCanvasElement | undefined;
    if (!canvas) return null;
    const ratio =
      (typeof window === 'undefined' ? 1 : window.devicePixelRatio) || 1;
    const width = canvas.width / ratio;
    const height = canvas.height / ratio;
    return width > 0 && height > 0 ? { width, height } : null;
  }

  /** Labels are laid out for the view and one more view on every side. */
  private labelWindow():
    | { x: number; y: number; width: number; height: number }
    | undefined {
    const size = this.canvasCssSize();
    return size
      ? {
          x: -size.width,
          y: -size.height,
          width: 3 * size.width,
          height: 3 * size.height,
        }
      : undefined;
  }

  private labelWindowOrigin(): LabelWindowOrigin | null {
    const size = this.canvasCssSize();
    if (!size) return null;
    const { x, y } = this.context.state.getViewport();
    return { x, y, ...size };
  }

  /** Does the new view fit inside the actual coverage of the previous layout? */
  private labelWindowCovers(laidAt: LabelWindowOrigin | null): boolean {
    if (!laidAt) return true; // A detached projection laid out the whole page.
    const size = this.canvasCssSize();
    if (!size) return false;
    const viewport = this.context.state.getViewport();
    const dx = laidAt.x - viewport.x;
    const dy = laidAt.y - viewport.y;
    return (
      dx >= -laidAt.width &&
      dx + size.width <= 2 * laidAt.width &&
      dy >= -laidAt.height &&
      dy + size.height <= 2 * laidAt.height
    );
  }

  /**
   * Screen-space hit test for click-to-select on a container's NAME label — the
   * render-core provider behind `getPlugin('containerLabels')` that
   * `SelectionHandler` resolves. The label-layout owner answers directly.
   * Re-lays out the labels at the live viewport, because labels are
   * screen-space chrome — a pan moves them, so the hit quads must track the
   * current viewport. Only the painted text is hittable — the label's own
   * oriented quad (`bounds.quad`, the rectangle the name is drawn into), never
   * the whole container width and never an upright box around a turned name.
   * Returns the node id under the point, or null.
   */
  private labelHitQuads(): readonly LabelHitInfo[] {
    const source = this.labelPreparation.read(this.persistentStatusIds);
    const viewport = this.context.state.getViewport();
    const presence = this.context.presence.getLocalPresence();
    const selectedIds = selectedNodeIds(this.context.state.getSelection());
    const cached = this.labelHits.current;
    if (
      cached !== null &&
      cached.source === source &&
      cached.scale === viewport.scale &&
      cached.presence === presence &&
      !labelPriorityChanged(
        source.labels,
        cached.selectedIds,
        selectedIds,
        this.workingFrameIds,
      ) &&
      this.labelWindowCovers(cached.laidAt)
    ) {
      cached.selectedIds = selectedIds;
      // With the same layout inputs, a pan
      // moves every quad by the same screen offset.
      const dx = viewport.x - cached.x;
      const dy = viewport.y - cached.y;
      if (dx !== 0 || dy !== 0) {
        cached.quads = cached.quads.map(({ nodeId, quad }) => ({
          nodeId,
          quad: quad.map((corner) => ({
            x: corner.x + dx,
            y: corner.y + dy,
          })) as unknown as LabelHitInfo['quad'],
        }));
        cached.x = viewport.x;
        cached.y = viewport.y;
      }
      return cached.quads;
    }
    const laid = laidOutContainerLabels(
      this.labelInputs(source?.graph),
      source?.labels,
    );
    // The last drawn label wins a hit; present the surviving names front-to-back.
    const quads: LabelHitInfo[] = [];
    for (let i = laid.length - 1; i >= 0; i--) {
      const l = laid[i]!;
      if (l.text) quads.push({ nodeId: l.nodeId, quad: l.bounds.quad });
    }
    this.labelHits.current = {
      source,
      selectedIds,
      scale: viewport.scale,
      x: viewport.x,
      y: viewport.y,
      laidAt: this.labelWindowOrigin(),
      presence,
      quads,
    };
    return quads;
  }

  readContainerLabel(nodeId: string): ContainerLabelPresentation | null {
    if (this.disposed) return null;
    const label = this.laidOutLabelsById.get(nodeId);
    if (!label?.text) return null;
    const quad = label.bounds.quad;
    const placement = projectBoxLabelPlacement(
      label.placement,
      this.context.state.getViewport(),
    );
    return {
      placement,
      worldPlacement: label.placement,
      bounds: boxLabelBounds(placement, {
        width: Math.hypot(quad[1].x - quad[0].x, quad[1].y - quad[0].y),
        height: Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y),
      }),
      opacity:
        label.hovered && !label.selected ? CONTAINER_LABEL_HOVER_ALPHA : 1,
    };
  }

  setWorkingFrames(nodeIds: readonly string[]): boolean {
    const next = new Set(nodeIds);
    if (
      next.size === this.workingFrameIds.size &&
      [...next].every((id) => this.workingFrameIds.has(id))
    )
      return false;
    this.workingFrameIds = next;
    this.labelHits.current = null;
    this.cachedLabels = null;
    return true;
  }

  setLabelControls(
    persistentStatusIds: readonly string[],
    statusIds: readonly string[],
    workingStatusIds: readonly string[] = [],
  ): boolean {
    const persistentStatusChanged = !sameIds(
      this.persistentStatusIds,
      persistentStatusIds,
    );
    const statusChanged = !sameIds(this.statusIds, statusIds);
    const workChanged = !sameIds(this.workingStatusIds, workingStatusIds);
    if (!persistentStatusChanged && !statusChanged && !workChanged)
      return false;
    if (persistentStatusChanged) {
      this.persistentStatusIds = new Set(persistentStatusIds);
      this.labelPreparation.invalidate();
    }
    if (statusChanged) this.statusIds = new Set(statusIds);
    if (workChanged) this.workingStatusIds = new Set(workingStatusIds);
    this.labelHits.current = null;
    this.cachedLabels = null;
    return true;
  }

  setComponentSetOutlinesVisible(visible: boolean): boolean {
    if (this.componentSetOutlinesVisible === visible) return false;
    this.componentSetOutlinesVisible = visible;
    this.cachedComponentSetOutlines = null;
    this.componentSetOutlineMap = null;
    return true;
  }

  setExcludedLabels(ids: ReadonlySet<string>): boolean {
    if (
      ids === this.excludedLabelIds ||
      (ids.size === this.excludedLabelIds.size &&
        [...ids].every((id) => this.excludedLabelIds.has(id)))
    )
      return false;
    this.excludedLabelIds = ids;
    this.labelHits.current = null;
    this.cachedLabels = null;
    return true;
  }

  readLabelStatus(nodeId: string): ContainerLabelStatus | null {
    return this.disposed
      ? null
      : (this.laidOutLabelsById.get(nodeId)?.statusControl ?? null);
  }

  readWorkingIndicator(nodeId: string): ContainerWorkingIndicator | null {
    if (this.disposed || !this.workingFrameIds.has(nodeId)) return null;
    return this.workingIndicators.get(nodeId) ?? null;
  }

  hitTestWorkingIndicator(screenX: number, screenY: number): string | null {
    if (this.disposed || !this.workingFrameIds.size) return null;
    const viewport = this.context.state.getViewport();
    if (viewport.scale !== this.lastScale) return null;
    for (const [id, indicator] of this.workingIndicators) {
      if (!this.workingFrameIds.has(id)) continue;
      // Use the same fixed offset and world anchor as render-core's animation.
      const origin = indicator.bounds.quad[0];
      const shiftX =
        indicator.worldAnchor.x * viewport.scale +
        viewport.x +
        indicator.offsetCssPx.x -
        origin.x;
      const shiftY =
        indicator.worldAnchor.y * viewport.scale +
        viewport.y +
        indicator.offsetCssPx.y -
        origin.y;
      if (
        labelQuadContains(
          indicator.bounds.quad,
          { x: screenX - shiftX, y: screenY - shiftY },
          0,
        )
      )
        return id;
    }
    return null;
  }

  hitTestLabel(screenX: number, screenY: number): string | null {
    return pickLabelAt(screenX, screenY, this.labelHitQuads());
  }

  hitTestLabelDistance(screenX: number, screenY: number): number | null {
    const quads = this.labelHitQuads();
    const id = pickLabelAt(screenX, screenY, quads);
    const label = quads.find((item) => item.nodeId === id);
    return label ? labelHitDistance(screenX, screenY, label.quad) : null;
  }

  /** Build + encode the per-frame chrome buffer for `core.setChrome(bytes)`. */
  serialize(
    dirty?: DirtyFlags,
    reveals: readonly FlatSceneReveal[] | (() => {
      sceneReveals: readonly FlatSceneReveal[];
      animations: readonly CanvasAnimationSnapshotInstance[];
    }) = [],
    afterLabels?: () => readonly CanvasAnimationSnapshotInstance[],
  ): Uint8Array {
    const chrome = this.build(dirty);
    const presentation = typeof reveals === 'function'
      ? reveals()
      : { sceneReveals: reveals, animations: afterLabels?.() ?? [] };
    return serializeChrome({ ...chrome, ...presentation }, this.encodeText);
  }

  /**
   * Release the DOM font-load listener. Called by the engine when it drops the
   * producer (`RenderCoreCanvasEngine` teardown), so the listener doesn't outlive
   * the engine.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const disconnectFold = this.disconnectCanonicalFold;
    const disposeFontListener = this.disposeFontListener;
    this.disconnectCanonicalFold = null;
    this.disposeFontListener = null;
    completeChromeCleanup([
      () => this.disposeTextLayoutListener(),
      () => this.pendingRemoteTextLayouts.clear(),
      () => this.remoteCursors.clear(),
      () => disconnectFold?.(),
      () => {
        if (this.context.readSelectionWorldSummary === this.readWorldSummary)
          delete this.context.readSelectionWorldSummary;
      },
      () => this.selectionPreparation.dispose(),
      () => this.labelPreparation.dispose(),
      () => disposeFontListener?.(),
      () => this.cacheScope.dispose(),
    ]);
  }
}
